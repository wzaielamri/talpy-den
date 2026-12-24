// The app's session (src/main/session.ts startAppSession), with no Electron: a client of kind "app" of the real core
// when its socket is there, else run in the app; and when the core of the app's own unit refuses it (an rpm upgrade
// leaves the old core running), that core restarted once (systemctl --user try-restart) and joined.
//
// - The core is the app's own bundle (dist/core/talpy-den-core.js, of the app's build), or one of another build
//   (out/test/other-core), under core/test/support/activate.py (a stand-in for systemd's socket activation) on a
//   runtime folder (0700) of the test's own, in the core's test environment (a made-up home with three made-up chats,
//   its own XDG folders, no session bus, a claude that fails and a gdbus of the tests' own first on PATH).
// - systemctl is a stub first on PATH (each test's own, by TALPY_TEST_SYSTEMCTL in the app's environment): it notes
//   what it was asked; `show -p FragmentPath` answers the unit file the test says; `try-restart` points the
//   activation's command at the next core (core-path, which the command reads as it starts) and ends the core running
//   now (SIGTERM, by the pid activate.py said it started), waiting till it's gone, as systemd's try-restart waits.
// - Nothing reaches your own systemd, session bus, runtime folder or ~/.claude*. Cores are ended by pid only.
// Last, the desktop's fonts the session follows (followDesktopFonts), with a stand-in Python for pane.py.

import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as path from "node:path";
import { test, type TestContext } from "node:test";
import { SettingsFile } from "../../core/src/app/settingsFile";
import type { HostSettings } from "../../core/src/host";
import { BUILD } from "../../core/src/protocol/version";
import type { LockState } from "../../core/src/platform/linux/lock";
import type { HostMessage, RecentChat } from "../../core/src/shared/types";
import { FakeHost } from "../../core/test/fakeHost";
import { coreEnv, coreTestEnvironment, newRuntime, skip, startCore } from "../../core/test/support/coreProcess";
import { fakePorts } from "../../core/test/support/fakePorts";
import { until } from "../../core/test/support/modes";
import { Emitter } from "../../core/src/events";
import { type AppSessionOptions, followDesktopFonts, joinCoreWhenFree, startAppSession } from "../src/main/session";

const environment = coreTestEnvironment();
delete process.env.TALPY_DEN_CORE; // (each app's environment says what it wants)

const CORE = path.resolve(__dirname, "..", "..", "dist", "core", "talpy-den-core.js"); // (the app's: npm test builds it first)
const OTHER = path.join(__dirname, "other-core", "talpy-den-core.js"); // (of another build: it refuses the app)
const CODE = path.join(path.dirname(CORE), "code");
const OWN = "Runs Talpy Den's core in this window: ";
const CONNECTED = `Connected to Talpy Den's core (build ${BUILD})`;
const SHOW = "--user show -p FragmentPath talpy-den-core.service";
const RESTART = "--user try-restart talpy-den-core.service";
const APP_UNIT = "/usr/lib/systemd/user/talpy-den-core.service";
const UNLOCKED: LockState = { locked: false, onDidChange: () => ({ dispose: () => undefined }) };
const GRACE = { TALPY_DEN_CORE_IDLE_GRACE_MS: "300" };

// ---------------------------------------------------------------- systemctl

const stubs = path.join(environment.root, "app-bin");
fs.mkdirSync(stubs, { recursive: true });
fs.writeFileSync(path.join(stubs, "systemctl"), [
  "#!/bin/sh",
  'dir="$TALPY_TEST_SYSTEMCTL"',
  '[ -n "$dir" ] || exit 1',
  'printf \'%s\\n\' "$*" >> "$dir/asked"',
  'case "$*" in',
  `  "${SHOW}") printf 'FragmentPath=%s\\n' "$(cat "$dir/fragment")" ;;`,
  `  "${RESTART}")`,
  '    cp "$dir/next-core" "$dir/core-path"',
  '    i=0; while [ ! -s "$dir/core-pid" ] && [ $i -lt 100 ]; do sleep 0.05; i=$((i + 1)); done',
  '    pid="$(cat "$dir/core-pid")"',
  '    [ -n "$pid" ] && kill -TERM "$pid" 2>/dev/null',
  '    i=0; while [ -n "$pid" ] && kill -0 "$pid" 2>/dev/null && [ $i -lt 200 ]; do sleep 0.05; i=$((i + 1)); done ;;',
  "  *) exit 1 ;;",
  "esac",
].join("\n") + "\n", { mode: 0o755 });
process.env.PATH = [stubs, process.env.PATH ?? ""].join(path.delimiter);

let systemctls = 0;
interface Systemctl { env: NodeJS.ProcessEnv; corePath: string; asked(): string[]; notePid(pid: number | undefined): void }

// A systemctl of the test's own: fragment, the unit file show answers (""): none); core, the bundle the activation
// starts first, and next, the one after a try-restart
function systemctl(fragment: string, cores: { core?: string; next?: string } = {}): Systemctl {
  const dir = path.join(environment.root, `systemctl-${++systemctls}`);
  fs.mkdirSync(dir);
  fs.writeFileSync(path.join(dir, "asked"), "");
  fs.writeFileSync(path.join(dir, "fragment"), fragment);
  fs.writeFileSync(path.join(dir, "core-path"), cores.core ?? CORE);
  fs.writeFileSync(path.join(dir, "next-core"), cores.next ?? CORE);
  return {
    env: { TALPY_TEST_SYSTEMCTL: dir },
    corePath: path.join(dir, "core-path"),
    asked: () => fs.readFileSync(path.join(dir, "asked"), "utf8").split("\n").filter(Boolean),
    // (moved into place: the stub reads it at any moment, and one just being written is empty: no core ended)
    notePid: (pid) => {
      if (pid === undefined) return;
      fs.writeFileSync(path.join(dir, "core-pid.new"), String(pid));
      fs.renameSync(path.join(dir, "core-pid.new"), path.join(dir, "core-pid"));
    },
  };
}

// ---------------------------------------------------------------- the app's window

let windows = 0;

// The app's window as startAppSession is given it (a FakeHost of kind "app", fake ports whose dashboard holds its
// messages as AppPages does), its environment naming runtime and what's given; held: what keepSession said of waiting,
// and when
function appWindow(runtime: string, more: NodeJS.ProcessEnv, options: Pick<AppSessionOptions, "updated" | "replaced"> = {}) {
  const fake = new FakeHost({ client: "app" });
  fake.environment.sessionId = `app-${++windows}`;
  fake.environment.variables.XDG_RUNTIME_DIR = runtime;
  const fakes = fakePorts();
  const held: { on: boolean; at: number }[] = [];
  const pages = Object.assign(fakes.pages, { holdMessages: (on: boolean) => void held.push({ on, at: Date.now() }) });
  const log: string[] = [];
  const env = { ...process.env, XDG_RUNTIME_DIR: runtime, ...more };
  const start = () => startAppSession({ env, host: fake, ports: { ...fakes, pages }, codeDir: CODE, lock: UNLOCKED, log: (m) => void log.push(m), ...options });
  return { fake, fakes, log, held, start };
}

const states = (posts: HostMessage[]) => posts.filter((m): m is Extract<HostMessage, { type: "state" }> => m.type === "state");

// The made-up home's chats as the last state a page was sent lists them (none yet: [])
function listed(posts: HostMessage[]): RecentChat[] {
  return states(posts).at(-1)?.state.status?.groups.flatMap((g) => g.recent ?? []) ?? [];
}

// Where a session took a ready page in what the page was sent, from index from on: all a ready page gets (the state,
// how it shows, the games' bests); -1 if none did
function sendAllAt(posts: HostMessage[], from: number): number {
  const kinds = posts.map((m) => m.type);
  for (let i = kinds.length - 4; i >= from; i--) if (kinds.slice(i, i + 4).join(" ") === "state visible gameBest gameBest") return i;
  return -1;
}

// The real core (the app's bundle, unless command says another) under activate.py on runtime's socket
const realCore = (t: TestContext, runtime: string, command?: string[]) =>
  startCore(t, { runtime, env: coreEnv(runtime, GRACE), command: command ?? [process.execPath, CORE] });

// ---------------------------------------------------------------- the tests

// The core service turned on by the first start: joined at once with none of the app's own agents' chats at work; else
// once none is (joining ends the app's own session, and its agents with it), asked once however often it's called
test("the core turned on: joined at once, or once the app's own agents' chats aren't at work", async () => {
  const changed = new Emitter<void>();
  const source: { view: { agentsAtWork?: true } | undefined; onDidChangeView: typeof changed.event } = { view: {}, onDidChangeView: changed.event };
  let retries = 0;
  const log: string[] = [];
  const joining = joinCoreWhenFree({ view: source, retry: async () => void retries++, log: (m) => void log.push(m) });
  await joining.join();
  assert.equal(retries, 1, "none at work: at once");
  source.view = { agentsAtWork: true };
  await joining.join();
  await joining.join();
  changed.fire();
  assert.equal(retries, 1, "one at work: not yet");
  assert.deepEqual(log, ["Talpy Den's core is on: the app joins it once its own agents' chats aren't working or waiting for you"]);
  source.view = {};
  changed.fire();
  changed.fire();
  assert.equal(retries, 2, "none at work anymore: joined, once");
  // (the app quitting meanwhile: nothing joined)
  source.view = { agentsAtWork: true };
  await joining.join();
  joining.dispose();
  source.view = {};
  changed.fire();
  assert.equal(retries, 2);
});

test("with the core running, the app connects as an app client", skip, async (t) => {
  const runtime = newRuntime();
  const core = await realCore(t, runtime);
  const sys = systemctl("");
  const w = appWindow(runtime, sys.env);
  const page = w.fakes.pages.open({ ready: true });
  const kept = w.start();
  t.after(() => kept.dispose());
  await kept.run({ call: "refresh" });
  assert.equal(kept.connected, true, w.log.join("\n"));
  assert.deepEqual(w.log, ["Connecting to Talpy Den's core", CONNECTED]);
  assert.deepEqual(sys.asked(), [], "no systemctl: nothing missed");
  // the core's session is an app's: it notes the app is there (app-notify.json), with the core's pid
  const note = path.join(environment.cache, "app-notify.json");
  const notedBy = () => {
    try {
      return JSON.parse(fs.readFileSync(note, "utf8")).pid as number;
    } catch {
      return undefined;
    }
  };
  assert.ok(await until(() => notedBy() === core.core(), 10000), `the note names ${notedBy()}, the core is ${core.core()}`);
  assert.ok(await until(() => listed(page.posts).length === 3, 30000), "the dashboard gets the state from the core");
  assert.deepEqual(w.held.map((h) => h.on), [true, false], "the page's messages waited for the session");
});

test("no core: in-process within 3 s, the reason logged", skip, async (t) => {
  const runtime = newRuntime();
  const sys = systemctl(""); // (no unit of the app's)
  const w = appWindow(runtime, sys.env);
  const started = Date.now();
  const kept = w.start();
  t.after(() => kept.dispose());
  assert.ok(await until(() => w.held.some((h) => !h.on), 10000), "a session came");
  const took = w.held.find((h) => !h.on)!.at - started;
  assert.ok(took < 3000, `the app's own session after ${took} ms`);
  await kept.run({ call: "refresh" });
  assert.equal(kept.connected, false);
  assert.deepEqual(w.log, ["Connecting to Talpy Den's core", `${OWN}no core socket (${path.join(runtime, "talpy-den")} isn't there)`]);
  assert.deepEqual(sys.asked(), [], "no core refused it: nothing to restart, systemctl not asked");
});

// The app's unit installed, its socket not started (no socket folder): a restart of the service wouldn't start the
// socket, so none is made, and the once-a-run restart is kept for a core that refuses the app
test("the app's own unit with its socket not started: no restart, in-process", skip, async (t) => {
  const runtime = newRuntime();
  const sys = systemctl(APP_UNIT);
  const w = appWindow(runtime, sys.env);
  const kept = w.start();
  t.after(() => kept.dispose());
  await kept.run({ call: "refresh" });
  assert.equal(kept.connected, false);
  assert.deepEqual(sys.asked(), []);
  assert.deepEqual(w.log, ["Connecting to Talpy Den's core", `${OWN}no core socket (${path.join(runtime, "talpy-den")} isn't there)`]);
});

test("the app's own core refused it: restarted once, then connected", skip, async (t) => {
  const runtime = newRuntime();
  const sys = systemctl(APP_UNIT, { core: OTHER, next: CORE });
  const core = await realCore(t, runtime, ["sh", "-c", `exec "${process.execPath}" "$(cat '${sys.corePath}')"`]);
  const pids = setInterval(() => sys.notePid(core.core()), 20);
  t.after(() => clearInterval(pids));
  const w = appWindow(runtime, sys.env);
  const page = w.fakes.pages.open({ ready: true });
  const kept = w.start();
  t.after(() => kept.dispose());
  await kept.run({ call: "refresh" });
  assert.equal(kept.connected, true, w.log.join("\n"));
  assert.deepEqual(sys.asked(), [SHOW, RESTART]);
  assert.equal(w.log.length, 4, w.log.join("\n"));
  assert.deepEqual([w.log[0], w.log[3]], ["Connecting to Talpy Den's core", CONNECTED]);
  assert.equal(w.log[1], "Restarting talpy-den-core.service, the app's own core (an upgrade can leave the old one running)");
  assert.equal(w.log[2], `Couldn't join Talpy Den's core (the core refused: another build (the core's another build, the client's ${BUILD})): trying once more`);
  assert.equal(core.out.filter((l) => l.startsWith("started ")).length, 2, core.out.join(" | "));
  assert.ok(await until(() => listed(page.posts).length === 3, 30000), "the dashboard gets the state from the restarted core");
});

// An upgrade while the app ran: the package restarted the core, the new build, which refuses the old app. Restarting
// the core again wouldn't help: the app is told it was updated (it offers to restart itself), and runs the core itself
test("the app's own core refused it, the app updated on disk as it ran: no restart, told once, in-process", skip, async (t) => {
  const runtime = newRuntime();
  const sys = systemctl(APP_UNIT, { core: OTHER });
  const core = await realCore(t, runtime, [process.execPath, OTHER]);
  let told = 0;
  const w = appWindow(runtime, sys.env, { replaced: () => true, updated: () => void told++ });
  const kept = w.start();
  t.after(() => kept.dispose());
  await kept.run({ call: "refresh" });
  assert.equal(kept.connected, false);
  assert.deepEqual(sys.asked(), [], "no restart");
  assert.equal(told, 1);
  assert.equal(w.log[1], "The app was updated on disk as it ran: the core is the new build, so it isn't restarted", w.log.join("\n"));
  assert.equal(core.out.filter((l) => l.startsWith("started ")).length, 1);
});

test("install.sh's core refused it: no restart, in-process", skip, async (t) => {
  const runtime = newRuntime();
  const unit = path.join(environment.home, ".config", "systemd", "user", "talpy-den-core.service");
  const sys = systemctl(unit, { core: OTHER });
  const core = await realCore(t, runtime, [process.execPath, OTHER]);
  const w = appWindow(runtime, sys.env);
  const kept = w.start();
  t.after(() => kept.dispose());
  await kept.run({ call: "refresh" });
  assert.equal(kept.connected, false);
  assert.deepEqual(sys.asked(), [SHOW]);
  assert.deepEqual(w.log, [
    "Connecting to Talpy Den's core",
    `talpy-den-core.service isn't the app's own (${unit}): not restarted`,
    `${OWN}the core refused: another build (the core's another build, the client's ${BUILD})`,
  ]);
  assert.equal(core.out.filter((l) => l.startsWith("started ")).length, 1);
});

test("TALPY_DEN_CORE=off: in-process without trying", skip, async (t) => {
  const runtime = newRuntime();
  const core = await realCore(t, runtime);
  const sys = systemctl(APP_UNIT);
  const w = appWindow(runtime, { ...sys.env, TALPY_DEN_CORE: "off" });
  const kept = w.start();
  t.after(() => kept.dispose());
  await kept.run({ call: "refresh" });
  assert.equal(kept.connected, false);
  assert.deepEqual(w.log, [`${OWN}TALPY_DEN_CORE=off`]);
  assert.deepEqual(sys.asked(), []);
  assert.deepEqual(core.out.filter((l) => l.startsWith("started ")), [], "no connection: the core never started");
});

test("the core killed mid-session: reconnects and the dashboard gets the state again", skip, async (t) => {
  const runtime = newRuntime();
  const core = await realCore(t, runtime);
  const sys = systemctl(APP_UNIT);
  const w = appWindow(runtime, sys.env);
  const page = w.fakes.pages.open({ ready: true });
  const kept = w.start();
  t.after(() => kept.dispose());
  assert.ok(await until(() => listed(page.posts).length === 3, 30000), "the state from the first core");
  const before = page.posts.length;
  const first = core.kill("SIGKILL"); // (a crash: activate.py starts it again, Restart=on-failure)
  assert.ok(await until(() => core.core() !== undefined && core.core() !== first, 20000), core.out.join(" | "));
  assert.ok(await until(() => {
    const taken = sendAllAt(page.posts, before);
    return kept.connected && taken >= 0 && listed(page.posts.slice(taken)).length === 3;
  }, 30000), w.log.join("\n"));
  assert.equal(w.log.filter((l) => l === CONNECTED).length, 2, w.log.join("\n"));
  assert.ok(w.log.some((l) => l.startsWith("Lost Talpy Den's core (") && l.endsWith("): connecting again")), w.log.join("\n"));
  assert.deepEqual(sys.asked(), [], "joined again at once: nothing to restart");
});

// The desktop's fonts (Talpy Chat's Terminal font and Interface font): found as the session starts, answered by the
// app's settings file, and found again as a window of the app gains the focus (at most once a minute: againMs, 0 here);
// none for a window whose settings aren't the settings file
test("the desktop's fonts: found at the start, answered by the settings file, found again as a window gains the focus", async (t) => {
  const dir = fs.mkdtempSync(path.join(environment.root, "fonts-"));
  const ran = path.join(dir, "ran");
  const python = path.join(dir, "python");
  fs.writeFileSync(python, `#!/bin/sh\necho "$*" >> '${ran}'\necho '{"ok": true, "family": "DejaVu Sans Mono", "terminal": "konsole"}'\n`, { mode: 0o755 });
  const runs = () => (fs.existsSync(ran) ? fs.readFileSync(ran, "utf8").split("\n").filter(Boolean).length : 0);
  const file = new SettingsFile(path.join(dir, "talpy-den", "settings.json"), "app", () => undefined);
  t.after(() => file.dispose());
  await file.update("pythonPath", python);
  const fake = new FakeHost({ client: "app" });
  (fake as { settings: HostSettings }).settings = file;
  const heard: string[][] = [];
  file.watchOther(["terminal.integrated.fontFamily"])((keys) => void heard.push(keys));
  const log: string[] = [];
  const fonts = followDesktopFonts({ env: { ...process.env, XDG_CURRENT_DESKTOP: "" }, host: fake, codeDir: CODE, log: (m) => void log.push(m) }, 0);
  t.after(() => fonts.dispose());
  assert.ok(await until(() => heard.length === 1, 10000), log.join("\n"));
  assert.equal(file.other("terminal.integrated", "fontFamily", ""), '"DejaVu Sans Mono", monospace');
  assert.equal(runs(), 1);
  fake.setFocused(true);
  assert.ok(await until(() => runs() === 2, 10000), "found again as a window gains the focus");
  fake.setFocused(false);
  await new Promise((done) => setTimeout(done, 200));
  assert.deepEqual([runs(), heard.length, log], [2, 1, []], "(the focus lost: nothing; the same font: nothing told)");
  fonts.dispose();
  assert.equal(file.other("terminal.integrated", "fontFamily", ""), "", "let go");
  // a window whose settings aren't the settings file (a test's): nothing
  const other = new FakeHost({ client: "app" });
  followDesktopFonts({ env: process.env, host: other, codeDir: CODE, log: (m) => void log.push(m) }, 0).dispose();
  other.setFocused(true);
  assert.equal(runs(), 2);
});

// Only the font Chat font picks is looked for: with Editor font, nothing (no pane.py, at the start or on the focus);
// picked Interface font, the desktop's alone (no pane.py); Terminal font, the terminal's, looked for at once
test("the desktop's fonts: only the one Chat font picks, looked for at once when it's picked", async (t) => {
  const dir = fs.mkdtempSync(path.join(environment.root, "fonts-"));
  const ran = path.join(dir, "ran");
  const python = path.join(dir, "python");
  fs.writeFileSync(python, `#!/bin/sh\necho "$*" >> '${ran}'\necho '{"ok": true, "family": "DejaVu Sans Mono", "terminal": "konsole"}'\n`, { mode: 0o755 });
  const runs = () => (fs.existsSync(ran) ? fs.readFileSync(ran, "utf8").split("\n").filter(Boolean).length : 0);
  const file = new SettingsFile(path.join(dir, "talpy-den", "settings.json"), "app", () => undefined);
  t.after(() => file.dispose());
  await file.update("pythonPath", python);
  await file.update("chatFont", "editor");
  const fake = new FakeHost({ client: "app" });
  (fake as { settings: HostSettings }).settings = file;
  const fonts = followDesktopFonts({ env: { ...process.env, XDG_CURRENT_DESKTOP: "" }, host: fake, codeDir: CODE, log: () => undefined }, 0);
  t.after(() => fonts.dispose());
  fake.setFocused(true);
  await new Promise((done) => setTimeout(done, 300));
  assert.equal(runs(), 0, "Editor font: nothing looked for");
  await file.update("chatFont", "ui");
  await new Promise((done) => setTimeout(done, 300));
  assert.equal(runs(), 0, "Interface font: no pane.py");
  await file.update("chatFont", "terminal");
  assert.ok(await until(() => runs() === 1, 10000), "Terminal font: at once");
  assert.ok(await until(() => file.other<string>("terminal.integrated", "fontFamily", "") === '"DejaVu Sans Mono", monospace', 10000));
});
