// The world the smoke tests run the real app in, so nothing reaches your own session:
// - a display of the tests' own: a private Xvfb (-displayfd, no TCP) when one is installed, with --ozone-platform=x11;
//   else Chromium's headless Ozone platform (--ozone-platform=headless: Electron 45.4.1 has it, checked with this
//   pinned version); never your own X server or Wayland compositor (DISPLAY, WAYLAND_DISPLAY and XAUTHORITY are
//   never passed on: a tray icon there would show in the real panel, and the clipboard would be yours); xvfbWait: how
//   long the world waits for Xvfb to say its display (10 s unless said), else it can't be made;
// - an environment of its own, built from nothing (none of the test runner's variables): an empty HOME (so the
//   dashboard is the empty one), its own XDG folders and TMPDIR, a runtime folder (0700), a session bus that isn't
//   there, no CLAUDE_CONFIG_DIR, TALPY_DEN_APP_OFFSCREEN=1 (every window offscreen and never shown), and first on PATH
//   stubs that note what they're asked: a claude that fails, a gdbus that answers "not locked" (its monitor prints the
//   screen saver's signals lock() writes) and never shows a notification, a systemctl that knows no unit, each network
//   tool (all of which append to network.log), and the container engines (podman, docker, nerdctl:
//   core/test/support/engines.ts, which list nothing; engines.log);
// - the app's core under core/test/support/activate.py (a stand-in for systemd's socket activation) on that runtime
//   folder, the app's own bundle (dist/core/talpy-den-core.js);
// - with chats: true, a home with made-up chats in it (tools/bench/fake_chats.py: one account, three chats of made-up
//   work), which a click opens (the demo's chats open nothing); extra: n more short ones (fake_chats.py --extra:
//   "Bench tile chat 1" on, ids b0000000-0000-4000-8000-0000000001NN, older than the three; ten in budgets.test.ts);
// - settings: the app's settings.json, as you'd have set them (showPet: false, so the dashboard's pets don't move);
// - live: some of them running (fake_chats.py --live): each a sessions/<pid>.json in the made-up account for a sleep
//   the world starts (and ends by pid), working or waiting for a permission; one waiting with ask: true has the
//   permission hook's request in $XDG_STATE_HOME/talpy-den/permissions, as permission_hook.py writes it (its hook's
//   pid the sleep's), so Talpy Den can answer it there (pane.py --answer writes <id>.answer.json beside it: answers());
//   end(id) and work(id) turn one idle, or working again; ask(id) turns one waiting for a permission its hook asks
//   (the request first, then its state, as the hook writes it before Claude says it waits);
// - the app's state saying its first start ran (app.setUp) and that keeping every chat was asked (cleanup.json), so
//   neither message lies over the dashboard; setUp: false, a state with none;
// - no tray (gdbus says no StatusNotifierWatcher has the bus's name); tray: true, one (the app makes no icon on the
//   headless platform all the same: tray.ts);
// - agent: a gemini command on PATH that's the fake coding agent (core/test/support/fakeAcpAgent.ts, bundled as
//   out/test/fake-acp-agent.js) playing that scenario, in ~/.local/bin (a folder agents are installed in, so New chat
//   starts it without asking), what it got recorded in agentRecord (none: no gemini at all);
// - no notification server (gdbus's Notify gets no id); notifications: true, one: each Notify is noted
//   (notices(): its summary, body and actions, as notifications.ts calls it) and answered with the next id, and the
//   server's signals are what invoke(id, key) writes (its ActionInvoked, as gdbus monitor prints it), which the app's
//   monitor of org.freedesktop.Notifications hears from the start.
// The app, the second one a test starts, Xvfb, activate.py and its core are ended by pid (or app.quit()); then what's
// left of the world's own processes (every one with its HOME: the app's, its core's and what the core started, one that
// outlived the core too, as a check under way when it ended) is waited for a moment and ended by pid; then the folder is
// removed, so nothing writes into it once it's gone. A world its process leaves without dispose() ends with it all the
// same: as the process exits (a script's process.exit, Playwright's on SIGINT), each of its processes gets SIGTERM by
// pid; killed, activate.py ends with it (its --parent), and its core with it, and so do Xvfb and the live chats' sleeps
// where setpriv ties them to it (endWithParent).

import { type ChildProcess, spawn, spawnSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { _electron, type ElectronApplication } from "playwright-core";
import { underPdeathsig } from "../../../core/src/platform/linux/pdeathsig";
import { engineStubs } from "../../../core/test/support/engines";

export const APP = path.resolve(__dirname, "..", ".."); // (app/: the tests' bundle is app/out/test)
export const ELECTRON: string = require("electron"); // (the npm module: the binary's path)
const ACTIVATE = path.resolve(APP, "..", "core", "test", "support", "activate.py");
const FAKE_CHATS = path.resolve(APP, "..", "tools", "bench", "fake_chats.py");
const CORE = path.join(APP, "dist", "core", "talpy-den-core.js");
const NETWORK_TOOLS = ["curl", "wget", "ssh", "scp", "sftp", "nc", "ncat", "telnet", "ftp", "rsync", "git", "ping", "dig", "host", "nslookup"];
const OTHER_TOOLS = ["kdeconnect-cli", "code", "okular", "xdg-open", "kde-open", "kde-open5", "gio", "konsole", "gnome-terminal", "notify-send", "gsettings", "qdbus", "kioclient5", "kioclient"];

// Until what is true (polled), at most ms: false if it never was
export async function until(what: () => boolean | Promise<boolean>, ms = 20000): Promise<boolean> {
  const end = Date.now() + ms;
  while (!(await what())) {
    if (Date.now() > end) return false;
    await new Promise((done) => setTimeout(done, 50));
  }
  return true;
}

const has = (command: string) => spawnSync("sh", ["-c", `command -v ${command}`], { stdio: "ignore" }).status === 0;

// (the live chats' sleeps' PATH)
const SYSTEM_PATH = "/usr/local/bin:/usr/bin:/bin";

// Whether a world's Xvfb and live chats' sleeps end with the process that made the world, even when that's killed: they
// run under util-linux's setpriv --pdeathsig TERM where there's one that takes it, as the core runs gdbus (else
// themselves, and only the world's exit hook ends them: as that process exits, not when it's killed)
export const endWithParent = (): boolean => underPdeathsig(["sleep"], SYSTEM_PATH)[0] !== "sleep";

// Whether pid is a process that runs (not gone, not a zombie waiting to be reaped)
export function running(pid: number): boolean {
  try {
    const stat = fs.readFileSync(`/proc/${pid}/stat`, "utf8");
    return stat.slice(stat.lastIndexOf(")") + 2, stat.lastIndexOf(")") + 3) !== "Z";
  } catch {
    return false;
  }
}

// When pid's process started (in clock ticks since boot; undefined: no process has that pid): with its pid, it names that
// process and no later one
export function startOf(pid: number): string | undefined {
  try {
    const stat = fs.readFileSync(`/proc/${pid}/stat`, "utf8");
    return stat.slice(stat.lastIndexOf(")") + 2).split(" ")[19];
  } catch {
    return undefined;
  }
}

// The processes that run with home as their HOME, by pid (this user's, as /proc shows them)
export function processesOf(home: string): number[] {
  const mark = `HOME=${home}`;
  return fs.readdirSync("/proc").filter((p) => /^\d+$/.test(p)).map(Number).filter((pid) => {
    if (pid === process.pid || !running(pid)) return false;
    try {
      return fs.readFileSync(`/proc/${pid}/environ`, "utf8").split("\0").includes(mark);
    } catch {
      return false; // (gone meanwhile, or not this user's)
    }
  });
}

// The display the smoke tests use: "xvfb" (a private Xvfb), "headless" (Chromium's headless Ozone platform), or why
// they skip
export function display(): { kind: "xvfb" | "headless" } | { skip: string } {
  if (process.platform !== "linux") return { skip: "the app's smoke tests run on Linux" };
  if (!fs.existsSync(ELECTRON)) return { skip: "no Electron binary (run node node_modules/electron/install.js)" };
  if (!has("python3")) return { skip: "no python3 (activate.py)" };
  return { kind: has("Xvfb") ? "xvfb" : "headless" };
}

// A private Xvfb: its display (":<n>", as -displayfd says once it's ready), listening on no TCP port; its screen as big
// as the biggest window a test asks for (budgets.test.ts's 2440 × 1000: Chromium keeps a window to its screen). Its
// process comes at once, its display once it's said, so the world ends it from its start, one that never says it too
function startXvfb(wait: number): { display: Promise<string>; process: ChildProcess } {
  const argv = underPdeathsig(["Xvfb", "-displayfd", "3", "-nolisten", "tcp", "-screen", "0", "2560x1600x24"], process.env.PATH ?? "");
  const xvfb = spawn(argv[0], argv.slice(1), { stdio: ["ignore", "ignore", "pipe", "pipe"] });
  const display = new Promise<string>((resolve, reject) => {
    let said = "";
    const timer = setTimeout(() => reject(new Error(`Xvfb didn't say its display in ${wait / 1000} s`)), wait);
    (xvfb.stdio[3] as NodeJS.ReadableStream).on("data", (chunk: Buffer) => {
      said += chunk.toString("utf8");
      if (said.includes("\n")) {
        clearTimeout(timer);
        resolve(`:${said.trim()}`);
      }
    });
    xvfb.once("exit", (code) => {
      clearTimeout(timer);
      reject(new Error(`Xvfb exited (${code})`));
    });
  });
  return { display, process: xvfb };
}

// The worlds not disposed yet, each with what ends its processes there and then: run as this process exits, they get
// SIGTERM by pid (activate.py's ends its core), nothing waited for and nothing thrown
const undisposed = new Set<() => void>();
let hooked = false;
function endAtExit(end: () => void): () => void {
  if (!hooked) {
    hooked = true;
    process.once("exit", () => {
      for (const each of undisposed) {
        try {
          each();
        } catch {
          // (the others all the same)
        }
      }
    });
  }
  undisposed.add(end);
  return () => void undisposed.delete(end);
}

// A made-up chat running (fake_chats.py's id), working or waiting for a permission; ask: its permission hook's request
export interface LiveChat { id: string; state: "working" | "waiting"; ask?: boolean }

// An answer pane.py wrote for one of the hook's requests: the request's id, its chat, and what it says
export interface Answer { request: string; chat: string; decision: unknown }

// A desktop notification the app asked for (notifications: true): the id the server gave it, its summary and body, and
// its actions (each its key and title, in order: its buttons, then "default", a click on the notification itself)
export interface Notice { id: number; summary: string; body: string; actions: { key: string; title: string }[] }

// (GVariant's text format, as notifications.ts writes it: each '…' string, \ and ' unescaped)
const gvariantStrings = (text: string): string[] => [...text.matchAll(/'((?:[^'\\]|\\.)*)'/g)].map((m) => m[1].replace(/\\(.)/g, "$1"));

export interface World {
  kind: "xvfb" | "headless";
  root: string;
  env: NodeJS.ProcessEnv; // the app's environment (and its core's)
  args: string[]; // the app's command line after Electron: the app's folder and the display's switches
  networkLog: string; // what the network tools were asked (nothing, ever)
  agentRecord: string; // what the fake agent got (agent: its scenario's record: a JSON line per message, {got})
  enginesLog: string; // what the container engines' stand-ins were asked (only to list)
  ranLog: string; // what claude and the desktop's tools were asked
  core: { out: string[]; journal: string[] };
  processes(): number[]; // the world's own processes that run now, by pid (every one with its HOME)
  lock(locked: boolean): void; // the screen locked or unlocked: the screen saver's ActiveChanged, as gdbus monitor prints it
  answers(): Answer[]; // the answers to the live chats' requests, as pane.py wrote them
  end(id: string): void; // a live chat's turn over: idle
  work(id: string): void; // a live chat at work again
  ask(id: string): void; // a live chat waiting for a permission its hook asks: its request, then its state
  notices(): Notice[]; // the desktop notifications the app asked for (notifications: true), in order
  invoke(id: number, key: string): void; // an action of notification id clicked: the server's ActionInvoked
  launch(extra?: string[]): Promise<ElectronApplication>; // the app, through Playwright (ended at dispose); extra: more args
  start(extra?: string[]): ChildProcess; // the app, started plainly, with extra (ended at dispose if it's still there)
  dispose(): Promise<void>;
}

export async function makeWorld(kind: "xvfb" | "headless", o: { chats?: boolean; extra?: number; settings?: Record<string, unknown>; setUp?: boolean; tray?: boolean;
                                                                 notifications?: boolean; live?: LiveChat[]; agent?: Record<string, unknown>;
                                                                 xvfbWait?: number } = {}): Promise<World> {
  if (o.extra && !o.chats) throw new Error("extra chats are more of the made-up ones: chats: true"); // (before its folder is made)
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "talpy-den-app-smoke-")));
  const home = path.join(root, "home");
  const bin = path.join(root, "bin");
  const agentBin = path.join(home, ".local", "bin");
  const runtime = path.join(root, "run");
  const tmp = path.join(root, "tmp");
  const networkLog = path.join(root, "network.log");
  const ranLog = path.join(root, "ran.log");
  const enginesLog = path.join(root, "engines.log");
  const screenSaver = path.join(root, "screensaver.signals");
  const notifyLog = path.join(root, "notify.log");
  const notifySignals = path.join(root, "notifications.signals");
  for (const dir of [home, bin, tmp]) fs.mkdirSync(dir, { recursive: true });
  if (o.chats) {
    const made = spawnSync("python3", ["-I", FAKE_CHATS, home, ...(o.extra ? ["--extra", String(o.extra)] : [])], { encoding: "utf8", env: { PATH: "/usr/local/bin:/usr/bin:/bin", LANG: "C.UTF-8" } });
    if (made.status !== 0) {
      fs.rmSync(root, { recursive: true, force: true });
      throw new Error(`fake_chats.py: ${made.stderr}`);
    }
  }
  // the live chats: a sleep each (its HOME the world's, as a claude it started would have), its session file, and a
  // waiting one's request (the hook's pid: the sleep's, alive as long as it is)
  const lives = new Map<string, ChildProcess>();
  const permissions = path.join(home, ".local", "state", "talpy-den", "permissions");
  const liveState = (id: string, state: string) => {
    const pid = lives.get(id)?.pid;
    if (pid === undefined) throw new Error(`no live chat ${id}`);
    const made = spawnSync("python3", ["-I", FAKE_CHATS, "--live", home, id, String(pid), state], { encoding: "utf8", env: { PATH: "/usr/local/bin:/usr/bin:/bin", LANG: "C.UTF-8" } });
    if (made.status !== 0) throw new Error(`fake_chats.py --live: ${made.stderr}`);
  };
  // a live chat's permission request, as permission_hook.py writes it (its hook's pid: the chat's sleep, alive as long
  // as it is), numbered for its id and command
  let requests = 0;
  const request = (id: string) => {
    const pid = lives.get(id)?.pid;
    if (pid === undefined) throw new Error(`no live chat ${id}`);
    const n = requests++;
    fs.mkdirSync(permissions, { recursive: true, mode: 0o700 });
    const rid = `${Date.now()}-${(0xb0000000 + n).toString(16)}`;
    const cwd = path.join(home, "repos", "bench-app");
    fs.writeFileSync(path.join(permissions, `${rid}.json`), JSON.stringify({
      id: rid, at: Date.now(), pid, hookPid: pid, sessionId: id,
      transcript: path.join(home, ".claude", "projects", cwd.replace(/\//g, "-"), `${id}.jsonl`), cwd, mode: "default",
      tool: "Bash", input: { command: `npm test -- --grep live-${n + 1}`, description: `Run the tests (${n + 1})` }, suggestions: [], toolUse: null,
    }), { mode: 0o600 });
  };
  // (should this process exit without dispose(): the world's processes ended there and then, its own by pid, then every
  // other one with its HOME, each once)
  const own: ChildProcess[] = []; // (Xvfb and activate.py)
  const apps: ElectronApplication[] = [];
  const started: ChildProcess[] = [];
  const forget = endAtExit(() => {
    const ended = new Set<number>();
    const end = (pid: number | undefined) => {
      if (pid === undefined || ended.has(pid)) return;
      ended.add(pid);
      try {
        process.kill(pid, "SIGTERM");
      } catch {
        // (gone)
      }
    };
    // (a child by its pid only while it's this one's still, not reaped: that pid may be another process's since)
    const children: ChildProcess[] = [...own, ...lives.values(), ...started];
    for (const app of apps) {
      try {
        children.push(app.process());
      } catch {
        // (closed already)
      }
    }
    for (const child of children) if (child.exitCode === null && child.signalCode === null) end(child.pid);
    for (const pid of processesOf(home)) end(pid);
  });
  try {
    for (const chat of o.live ?? []) {
      if (!o.chats) throw new Error("live chats are some of the made-up ones: chats: true");
      const argv = underPdeathsig(["sleep", "3600"], SYSTEM_PATH);
      const sleep = spawn(argv[0], argv.slice(1), { env: { PATH: SYSTEM_PATH, HOME: home }, stdio: "ignore" });
      lives.set(chat.id, sleep);
      // (Popen returns before exec has set the new environment: /proc/<pid>/environ reads empty till it has)
      await until(() => {
        try {
          return fs.readFileSync(`/proc/${sleep.pid}/environ`, "utf8").includes(`HOME=${home}`);
        } catch {
          return false;
        }
      }, 5000);
      liveState(chat.id, chat.state);
      if (chat.state === "waiting" && chat.ask) request(chat.id);
    }
  } catch (error) {
    // (nothing left of it: its sleeps ended by pid, its folder gone)
    for (const sleep of lives.values()) sleep.kill("SIGKILL");
    forget();
    fs.rmSync(root, { recursive: true, force: true });
    throw error;
  }
  const answers = (): Answer[] => fs.existsSync(permissions) ? fs.readdirSync(permissions).filter((f) => f.endsWith(".answer.json")).sort().map((f) => {
    const request = f.slice(0, -".answer.json".length);
    let chat = "";
    try {
      chat = String((JSON.parse(fs.readFileSync(path.join(permissions, `${request}.json`), "utf8")) as { sessionId?: unknown }).sessionId ?? "");
    } catch {
      // (its request gone: its hook took the answer)
    }
    return { request, chat, decision: JSON.parse(fs.readFileSync(path.join(permissions, f), "utf8")) as unknown };
  }) : [];
  fs.mkdirSync(runtime, { mode: 0o700 });
  if (o.setUp !== false) {
    const state = path.join(home, ".local", "state", "talpy-den");
    fs.mkdirSync(state, { recursive: true, mode: 0o700 });
    fs.writeFileSync(path.join(state, "app-state.json"), JSON.stringify({ "app.setUp": "smoke" }) + "\n", { mode: 0o600 });
    fs.writeFileSync(path.join(state, "cleanup.json"), JSON.stringify({ asked: true }) + "\n", { mode: 0o600 });
  }
  if (o.settings) {
    const config = path.join(home, ".config", "talpy-den");
    fs.mkdirSync(config, { recursive: true, mode: 0o700 });
    fs.writeFileSync(path.join(config, "settings.json"), JSON.stringify(o.settings) + "\n", { mode: 0o600 });
  }
  fs.writeFileSync(networkLog, "");
  fs.writeFileSync(ranLog, "");
  const stub = (name: string, lines: string[], dir = bin) => fs.writeFileSync(path.join(dir, name), ["#!/bin/sh", ...lines].join("\n") + "\n", { mode: 0o755 });
  stub("claude", [`printf 'claude %s\\n' "$*" >> '${ranLog}'`, "exit 97"]);
  for (const tool of NETWORK_TOOLS) stub(tool, [`printf '${tool} %s\\n' "$*" >> '${networkLog}'`, "exit 1"]);
  for (const tool of OTHER_TOOLS) stub(tool, [`printf '${tool} %s\\n' "$*" >> '${ranLog}'`, "exit 1"]);
  engineStubs(bin, enginesLog);
  // (the fake agent as gemini: its scenario beside the world's logs, its record there too)
  const agentRecord = path.join(root, "agent.jsonl");
  if (o.agent) {
    const scenario = path.join(root, "agent-scenario.json");
    fs.writeFileSync(scenario, JSON.stringify({ ...o.agent, record: agentRecord }));
    fs.mkdirSync(agentBin, { recursive: true });
    stub("gemini", [`FAKE_ACP_SCENARIO='${scenario}' exec '${process.execPath}' '${path.join(APP, "out", "test", "fake-acp-agent.js")}' "$@"`], agentBin);
  }
  stub("systemctl", [`printf 'systemctl %s\\n' "$*" >> '${ranLog}'`, 'case "$*" in *"show -p FragmentPath"*) echo "FragmentPath=" ;; *) exit 1 ;; esac']);
  // (the screen saver's signals: what lock() wrote, from the start, as each LockWatch's monitor (the app's, its
  // core's) hears them)
  fs.writeFileSync(screenSaver, "");
  // (the notification server's, with notifications: each Notify's arguments a JSON line, its id the line's number,
  // counted under a lock; its signals, as the app's monitor of the server hears them)
  fs.writeFileSync(notifyLog, "");
  fs.writeFileSync(notifySignals, "");
  const notifyServer = [
    '    *org.freedesktop.Notifications.Notify*) exec python3 -I -c "',
    "import fcntl, json, sys",
    "with open(sys.argv[1], 'a+') as f:",
    "    fcntl.flock(f, fcntl.LOCK_EX)",
    "    f.seek(0)",
    "    n = sum(1 for _ in f) + 1",
    "    f.write(json.dumps(sys.argv[2:]) + '\\n')",
    `print('(uint32 %d,)' % n)" '${notifyLog}' "$@" ;;`,
  ];
  stub("gdbus", [
    'case "$1" in',
    '  call) case "$*" in',
    ...(o.notifications ? notifyServer : []),
    ...(o.tray ? ['    *NameHasOwner*org.kde.StatusNotifierWatcher*) echo "(true,)" ;;'] : []),
    '    *) echo "(false,)" ;;',
    "  esac ;;",
    '  monitor) case "$*" in',
    ...(o.notifications ? [
      "    *org.freedesktop.Notifications*) echo 'Monitoring signals on object /org/freedesktop/Notifications owned by :1.7'",
      `      exec tail --pid="$PPID" -n +1 -f '${notifySignals}' ;;`,
    ] : []),
    "    *) echo 'Monitoring signals on object /ScreenSaver owned by org.freedesktop.ScreenSaver'",
    `      exec tail --pid="$PPID" -n +1 -f '${screenSaver}' ;;`,
    "  esac ;;",
    "  *) exit 1 ;;",
    "esac",
  ]);
  const env: NodeJS.ProcessEnv = {
    PATH: [bin, agentBin, "/usr/local/bin", "/usr/bin", "/bin"].join(path.delimiter),
    HOME: home,
    XDG_CONFIG_HOME: path.join(home, ".config"),
    XDG_CACHE_HOME: path.join(home, ".cache"),
    XDG_DATA_HOME: path.join(home, ".local", "share"),
    XDG_STATE_HOME: path.join(home, ".local", "state"),
    XDG_RUNTIME_DIR: runtime,
    DBUS_SESSION_BUS_ADDRESS: `unix:path=${path.join(root, "no-bus")}`,
    TMPDIR: tmp,
    LANG: "C.UTF-8",
    SHELL: "/bin/sh",
    TALPY_DEN_APP_OFFSCREEN: "1",
    TALPY_DEN_CORE_IDLE_GRACE_MS: "300",
  };
  const ended: (() => Promise<void>)[] = [];
  const endByPid = async (child: ChildProcess, signal: NodeJS.Signals = "SIGTERM") => {
    if (child.exitCode !== null || child.signalCode !== null) return;
    const exited = new Promise<void>((done) => child.once("exit", () => done()));
    child.kill(signal);
    const timer = setTimeout(() => child.kill("SIGKILL"), 10000);
    await exited;
    clearTimeout(timer);
  };
  // (a world that can't be made: nothing left of it, its sleeps, Xvfb and activate.py ended by pid, its folder gone)
  const failed = async (error: unknown): Promise<never> => {
    for (const sleep of lives.values()) await endByPid(sleep, "SIGKILL");
    for (const end of ended) await end();
    forget();
    fs.rmSync(root, { recursive: true, force: true });
    throw error;
  };
  if (kind === "xvfb") {
    const xvfb = startXvfb(o.xvfbWait ?? 10000);
    const x = xvfb.process;
    own.push(x);
    ended.push(() => endByPid(x));
    env.DISPLAY = await xvfb.display.catch(failed);
  }
  const args = [APP, kind === "xvfb" ? "--ozone-platform=x11" : "--ozone-platform=headless", "--disable-gpu"];

  // the app's core, under activate.py
  const out: string[] = [];
  const journal: string[] = [];
  // (--parent: it ends with this process, should that be killed)
  const activate = spawn("python3", ["-I", ACTIVATE, path.join(runtime, "talpy-den", "core.sock"), "--parent", String(process.pid), "--", process.execPath, CORE],
    { env, stdio: ["ignore", "pipe", "pipe"] });
  own.push(activate);
  const lines = (into: string[]) => {
    let rest = "";
    return (chunk: Buffer) => {
      rest += chunk.toString("utf8");
      const all = rest.split("\n");
      rest = all.pop()!;
      into.push(...all);
    };
  };
  activate.stdout!.on("data", lines(out));
  activate.stderr!.on("data", lines(journal));
  ended.unshift(() => endByPid(activate)); // (once the apps are gone, before Xvfb: SIGTERM ends its core too)
  if (!(await until(() => out.includes("listening") || activate.exitCode !== null, 10000)) || !out.includes("listening")) {
    await failed(new Error(`activate.py: ${journal.join(" | ")}`));
  }

  return {
    kind, root, env, args, networkLog, agentRecord, ranLog, enginesLog, core: { out, journal },
    processes: () => processesOf(home),
    answers,
    end: (id) => liveState(id, "idle"),
    work: (id) => liveState(id, "working"),
    ask: (id) => {
      request(id);
      liveState(id, "waiting");
    },
    // (Notify's arguments after its method: app name, replaces id, icon, summary, body, actions, hints, timeout)
    notices: () => fs.readFileSync(notifyLog, "utf8").split("\n").filter(Boolean).map((line, i): Notice => {
      const args = JSON.parse(line) as string[];
      const [summary = "", body = ""] = [args.at(-5), args.at(-4)].map((a) => gvariantStrings(a ?? "")[0]);
      const keys = gvariantStrings(args.at(-3) ?? "");
      const actions = keys.flatMap((key, k) => (k % 2 === 0 ? [{ key, title: keys[k + 1] ?? "" }] : []));
      return { id: i + 1, summary, body, actions };
    }),
    invoke: (id, key) => fs.appendFileSync(notifySignals,
      `/org/freedesktop/Notifications: org.freedesktop.Notifications.ActionInvoked (uint32 ${id}, '${key.replace(/\\/g, "\\\\").replace(/'/g, "\\'")}')\n`),
    lock: (locked) => fs.appendFileSync(screenSaver, `/ScreenSaver: org.freedesktop.ScreenSaver.ActiveChanged (${locked},)\n`),
    async launch(extra = []) {
      // (chromiumSandbox: Playwright otherwise adds --no-sandbox on Linux; the app runs sandboxed, its tests too)
      const app = await _electron.launch({ executablePath: ELECTRON, args: [...args, ...extra], env: env as Record<string, string>, cwd: APP, timeout: 60000,
        chromiumSandbox: true });
      apps.push(app);
      return app;
    },
    start(extra: string[] = []) {
      const child = spawn(ELECTRON, [...args, ...extra], { env, cwd: APP, stdio: "ignore" });
      started.push(child);
      return child;
    },
    async dispose() {
      for (const child of started) await endByPid(child);
      for (const sleep of lives.values()) await endByPid(sleep);
      for (const app of apps) {
        let child: ChildProcess;
        try {
          child = app.process();
        } catch {
          continue; // (closed already: a test that started the app again closed it)
        }
        const closed = app.close().catch(() => undefined); // (app.quit() in its main process)
        const done = await Promise.race([closed.then(() => true), new Promise<boolean>((r) => setTimeout(() => r(false), 15000))]);
        // (by its pid only while it's the app's still, not reaped: that pid may be another process's since)
        if (!done && child.pid !== undefined && child.exitCode === null && child.signalCode === null) {
          try {
            process.kill(child.pid, "SIGKILL");
          } catch {
            // (gone)
          }
        }
      }
      for (const end of ended) await end(); // (activate.py, then Xvfb)
      // (what's left of the world's: the core's helpers end on their own a moment after it, else by pid)
      await until(() => !processesOf(home).length, 10000);
      for (const pid of processesOf(home)) {
        try {
          process.kill(pid, "SIGKILL");
        } catch {
          // (gone meanwhile)
        }
      }
      await until(() => !processesOf(home).length, 5000);
      forget();
      fs.rmSync(root, { recursive: true, force: true });
    },
  };
}
