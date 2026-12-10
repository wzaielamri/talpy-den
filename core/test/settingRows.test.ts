// The app's settings page's rows the core fills in (core/src/settingRows.ts), with the repository's own jump.py and
// pane.py: KDE Connect's kdeconnect-cli and gdbus (pane.py's calls to Plasma's KGlobalAccel) are stand-ins first on a
// PATH of the test's own, which has nothing else but python3, in a made-up home. Nothing reaches a phone, a bus or
// the desktop the tests run on.

import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { after, test } from "node:test";
import { Backend } from "../src/agents/claudeCode/backend";
import { ANY_PHONE, PHONE_TEST_TEXT, SettingRows } from "../src/settingRows";
import type { SessionCall } from "../src/session";
import type { HostMessage } from "../src/shared/types";
import { FakeHost } from "./fakeHost";
import { repoPath } from "./support/repo";

const CODE = repoPath("package", "contents", "code");

const temps: string[] = [];
after(() => {
  for (const dir of temps.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});

// (the python3 the test runs with, found on its own PATH: the helpers' PATH has only the stand-ins and it)
const PYTHON = (process.env.PATH ?? "").split(":").map((d) => path.join(d, "python3")).find((p) => fs.existsSync(p)) ?? "/usr/bin/python3";

type Told = Extract<HostMessage, { type: "settingRow" }>;

// A made-up home with kdeconnect-cli (paired: "ID NAME" lines; reachable: ids; each ping logged) and gdbus (each call
// logged; no key of Plasma's taken) stand-ins, and the rows over them; desktop: XDG_CURRENT_DESKTOP
function world(o: { kdeconnect?: boolean; desktop?: string; paired?: string; reachable?: string } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "talpy-rows-"));
  temps.push(root);
  const bin = path.join(root, "bin");
  fs.mkdirSync(bin);
  fs.symlinkSync(PYTHON, path.join(bin, "python3"));
  fs.writeFileSync(path.join(root, "paired"), o.paired ?? "aaa Pixel 8\nbbb Old tablet\n");
  fs.writeFileSync(path.join(root, "reachable"), o.reachable ?? "aaa\n");
  // (the shell's builtins only: nothing else is on the PATH)
  if (o.kdeconnect !== false)
    fs.writeFileSync(path.join(bin, "kdeconnect-cli"), `#!/bin/sh
list() { while IFS= read -r line; do printf '%s\\n' "$line"; done < "$1"; }
case "$1" in
  -l) list '${root}/paired' ;;
  -a) list '${root}/reachable' ;;
  -d) printf '%s|%s\\n' "$2" "$4" >> '${root}/pings' ;;
esac
`, { mode: 0o755 });
  fs.writeFileSync(path.join(bin, "gdbus"), `#!/bin/sh
echo "$*" >> '${root}/gdbus'
case "$*" in *getGlobalShortcutsByKey*) echo '([],)' ;; *) echo '()' ;; esac
`, { mode: 0o755 });
  const host = new FakeHost({ client: "app" });
  const home = path.join(root, "home");
  fs.mkdirSync(home);
  host.environment.variables = {
    PATH: bin, HOME: home, LANG: "C.UTF-8", XDG_DATA_HOME: path.join(home, ".local", "share"), XDG_CACHE_HOME: path.join(home, ".cache"),
    XDG_CONFIG_HOME: path.join(home, ".config"), XDG_STATE_HOME: path.join(home, ".local", "state"), XDG_CURRENT_DESKTOP: o.desktop ?? "KDE",
  };
  const backend = new Backend(CODE, () => PYTHON, host.environment.variables);
  const posts: Told[] = [];
  const runs: SessionCall[] = [];
  const rows = new SettingRows(host, backend, (m) => void (m.type === "settingRow" && posts.push(m)), async (call) => void runs.push(call));
  const read = (name: string) => (fs.existsSync(path.join(root, name)) ? fs.readFileSync(path.join(root, name), "utf8") : "");
  const last = (key: string) => posts.filter((p) => p.key === key).at(-1);
  return { root, host, rows, posts, runs, read, last, home };
}

test("the phone list: every reachable one first, each paired one, one no longer paired", async () => {
  const w = world();
  w.host.set("phoneDevice", "zzz");
  await w.rows.hear({ type: "settingRow", key: "phoneDevice", act: "load" });
  assert.deepEqual(w.posts[0], { type: "settingRow", key: "phoneDevice", busy: true, said: "", choices: [
    { value: "", label: ANY_PHONE }, { value: "zzz", label: "The phone picked" },
  ] }, "at once, the one set kept while they come");
  assert.deepEqual(w.last("phoneDevice"), { type: "settingRow", key: "phoneDevice", busy: false, said: "", choices: [
    { value: "", label: "Every paired phone that's reachable" },
    { value: "aaa", label: "Pixel 8" },
    { value: "bbb", label: "Old tablet (not reachable now)" },
    { value: "zzz", label: "A phone no longer paired" },
  ] });
  // the one set paired: listed once; asked again, the list as it was while the new one comes
  w.host.set("phoneDevice", "bbb");
  w.posts.length = 0;
  await w.rows.hear({ type: "settingRow", key: "phoneDevice", act: "load" });
  assert.equal(w.posts[0].choices?.length, 4, "the last list while they come");
  assert.deepEqual(w.last("phoneDevice")!.choices!.map((c) => c.value), ["", "aaa", "bbb"]);
  assert.equal(w.read("pings"), "", "listing pings nothing");
});

test("Send a Test pings the phone picked, or says why not", async () => {
  const w = world();
  w.host.set("phoneDevice", "aaa");
  await w.rows.hear({ type: "settingRow", key: "phoneDevice", act: "run", id: "phoneTest" });
  assert.equal(w.read("pings"), `aaa|${PHONE_TEST_TEXT}\n`);
  assert.deepEqual(w.posts.map((p) => [p.busy, p.said]), [[true, "Sending…"], [false, "Sent to Pixel 8"]]);
  // none picked: every paired one that's reachable
  w.host.set("phoneDevice", "");
  await w.rows.hear({ type: "settingRow", key: "phoneDevice", act: "run", id: "phoneTest" });
  assert.equal(w.read("pings").split("\n").filter(Boolean).length, 2);
  // one not reachable, one no longer paired, none reachable: why, and no ping
  for (const [device, why] of [["bbb", "Old tablet isn't reachable (is it on the same network?)"], ["zzz", "That phone isn't paired with KDE Connect any more"]]) {
    w.host.set("phoneDevice", device);
    await w.rows.hear({ type: "settingRow", key: "phoneDevice", act: "run", id: "phoneTest" });
    assert.equal(w.last("phoneDevice")!.said, why);
  }
  fs.writeFileSync(path.join(w.root, "reachable"), "");
  w.host.set("phoneDevice", "");
  await w.rows.hear({ type: "settingRow", key: "phoneDevice", act: "run", id: "phoneTest" });
  assert.equal(w.last("phoneDevice")!.said, "No paired phone is reachable through KDE Connect right now");
  assert.equal(w.read("pings").split("\n").filter(Boolean).length, 2, "no ping since");
  // a button the row hasn't: nothing runs
  w.posts.length = 0;
  await w.rows.hear({ type: "settingRow", key: "phoneDevice", act: "run", id: "pickHosts" });
  assert.deepEqual([w.posts, w.runs], [[], []]);
});

test("no kdeconnect-cli: the list says KDE Connect isn't installed", async () => {
  const w = world({ kdeconnect: false });
  w.host.set("phoneDevice", "aaa");
  await w.rows.hear({ type: "settingRow", key: "phoneDevice", act: "load" });
  assert.deepEqual(w.last("phoneDevice"), { type: "settingRow", key: "phoneDevice", busy: false, said: "KDE Connect isn't installed (kdeconnect-cli)",
    choices: [{ value: "", label: ANY_PHONE }, { value: "aaa", label: "The phone picked" }] });
  await w.rows.hear({ type: "settingRow", key: "phoneDevice", act: "run", id: "phoneTest" });
  assert.equal(w.last("phoneDevice")!.said, "KDE Connect isn't installed (kdeconnect-cli)");
});

test("keyboard answers: status, on, then status again", async () => {
  const w = world();
  await w.rows.hear({ type: "settingRow", key: "keyboardAnswers", act: "load" });
  assert.deepEqual(w.posts.map(({ busy, said, value }) => ({ busy, said, value })), [{ busy: true, said: "", value: undefined }, { busy: false, said: "", value: false }]);
  assert.equal(w.read("gdbus"), "", "status asks Plasma nothing");
  await w.rows.hear({ type: "settingRow", key: "keyboardAnswers", act: "set", value: true });
  assert.deepEqual(w.last("keyboardAnswers"), { type: "settingRow", key: "keyboardAnswers", busy: false, value: true,
    said: "Keyboard answers are on: Meta+Alt+Y allows the oldest prompt, Meta+Alt+N denies it" });
  assert.ok(fs.existsSync(path.join(w.home, ".local", "share", "kglobalaccel", "org.wzaielamri.talpyden.answers.desktop")), "the shortcuts' file");
  assert.match(w.read("gdbus"), /org\.kde\.KGlobalAccel\.doRegister/);
  await w.rows.hear({ type: "settingRow", key: "keyboardAnswers", act: "set", value: false });
  assert.deepEqual([w.last("keyboardAnswers")!.value, w.last("keyboardAnswers")!.said], [false, "Keyboard answers are off"]);
  assert.match(w.read("gdbus"), /org\.kde\.KGlobalAccel\.unregister/);
  // off KDE: the row isn't the app's there (appHost.ts lists it on KDE only), and an ask does nothing
  const off = world({ desktop: "GNOME" });
  await off.rows.hear({ type: "settingRow", key: "keyboardAnswers", act: "load" });
  await off.rows.hear({ type: "settingRow", key: "keyboardAnswers", act: "set", value: true });
  assert.deepEqual([off.posts, off.read("gdbus")], [[], ""]);
  assert.equal(fs.existsSync(path.join(off.home, ".local", "share", "kglobalaccel")), false);
});

test("Pick SSH Hosts and Containers… runs pickHosts", async () => {
  const w = world();
  await w.rows.hear({ type: "settingRow", key: "sshHosts", act: "run", id: "pickHosts" });
  assert.deepEqual(w.runs, [{ call: "pickHosts" }]);
  assert.deepEqual(w.posts, [{ type: "settingRow", key: "sshHosts", busy: true }, { type: "settingRow", key: "sshHosts", busy: false }]);
  // one at a time: asked again while the picker is open, nothing more runs
  let close = () => undefined as void;
  const host = new FakeHost({ client: "app" });
  const runs: SessionCall[] = [];
  const rows = new SettingRows(host, new Backend(CODE, () => PYTHON), () => undefined, (call) => {
    runs.push(call);
    return new Promise<void>((done) => { close = done; });
  });
  const first = rows.hear({ type: "settingRow", key: "sshHosts", act: "run", id: "pickHosts" });
  await rows.hear({ type: "settingRow", key: "sshHosts", act: "run", id: "pickHosts" });
  close();
  await first;
  assert.equal(runs.length, 1);
});

// A page's rows outlive a session (the core restarted, or lost): as the hosts' row comes into view again, the page asks
// it, and is told whether the picker runs, which a page told busy by a session gone since needs; nothing runs
test("the hosts' row asked as it shows: told whether its picker runs, even while it does", async () => {
  const posts: unknown[] = [];
  let close = () => undefined as void;
  const runs: SessionCall[] = [];
  const rows = new SettingRows(new FakeHost({ client: "app" }), new Backend(CODE, () => PYTHON), (m) => void posts.push(m), (call) => {
    runs.push(call);
    return new Promise<void>((done) => { close = done; });
  });
  await rows.hear({ type: "settingRow", key: "sshHosts", act: "load" });
  assert.deepEqual(posts, [{ type: "settingRow", key: "sshHosts", busy: false }]);
  const picking = rows.hear({ type: "settingRow", key: "sshHosts", act: "run", id: "pickHosts" });
  await rows.hear({ type: "settingRow", key: "sshHosts", act: "load" });
  assert.deepEqual(posts.at(-1), { type: "settingRow", key: "sshHosts", busy: true }, "while the picker is open");
  close();
  await picking;
  assert.deepEqual(posts.at(-1), { type: "settingRow", key: "sshHosts", busy: false });
  assert.equal(runs.length, 1, "a load runs nothing");
  // a row with nothing the core fills in: nothing told
  const before = posts.length;
  await rows.hear({ type: "settingRow", key: "showUsageInStatusBar", act: "load" });
  assert.equal(posts.length, before);
});
