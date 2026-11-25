// The world the smoke tests run the real app in (the plan's Global Constraints), so nothing reaches the owner's
// session:
// - a display of the tests' own: a private Xvfb (-displayfd, no TCP) when one is installed, with --ozone-platform=x11;
//   else Chromium's headless Ozone platform (--ozone-platform=headless: Electron 45.4.1 has it, checked with this
//   pinned version); never the owner's X server or Wayland compositor (DISPLAY, WAYLAND_DISPLAY and XAUTHORITY are
//   never passed on: a tray icon there would show in the real panel, and the clipboard would be the owner's);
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
//   work), which a click opens (the demo's chats open nothing);
// - the app's state saying its first start ran (app.setUp), so its first message doesn't ask over the dashboard;
//   setUp: false, a state with none;
// - no tray (gdbus says no StatusNotifierWatcher has the bus's name); tray: true, one (the app makes no icon on the
//   headless platform all the same: tray.ts).
// The app, the second one a test starts, Xvfb, activate.py and its core are ended by pid (or app.quit()); then what's
// left of the world's own processes (every one with its HOME: the app's, its core's and what the core started, one that
// outlived the core too, as a check under way when it ended) is waited for a moment and ended by pid; then the folder is
// removed, so nothing writes into it once it's gone.

import { type ChildProcess, spawn, spawnSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { _electron, type ElectronApplication } from "playwright-core";
import { engineStubs } from "../../../core/test/support/engines";

export const APP = path.resolve(__dirname, "..", ".."); // (app/: the tests' bundle is app/out/test)
export const ELECTRON: string = require("electron"); // (the npm module: the binary's path)
const ACTIVATE = path.resolve(APP, "..", "core", "test", "support", "activate.py");
const FAKE_CHATS = path.resolve(APP, "..", "tools", "bench", "fake_chats.py");
const CORE = path.join(APP, "dist", "core", "talpy-den-core.js");
const NETWORK_TOOLS = ["curl", "wget", "ssh", "scp", "sftp", "nc", "ncat", "telnet", "ftp", "rsync", "git", "ping", "dig", "host", "nslookup"];
const OTHER_TOOLS = ["kdeconnect-cli", "code", "okular", "xdg-open", "konsole", "gnome-terminal", "notify-send", "gsettings", "qdbus", "kioclient5", "kioclient"];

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

// Whether pid is a process that runs (not gone, not a zombie waiting to be reaped)
export function running(pid: number): boolean {
  try {
    const stat = fs.readFileSync(`/proc/${pid}/stat`, "utf8");
    return stat.slice(stat.lastIndexOf(")") + 2, stat.lastIndexOf(")") + 3) !== "Z";
  } catch {
    return false;
  }
}

// The processes that run with home as their HOME, by pid (this user's, as /proc shows them)
function processesOf(home: string): number[] {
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

// A private Xvfb: its display (":<n>", as -displayfd says once it's ready), listening on no TCP port
async function startXvfb(): Promise<{ display: string; process: ChildProcess }> {
  const xvfb = spawn("Xvfb", ["-displayfd", "3", "-nolisten", "tcp", "-screen", "0", "1280x1024x24"], { stdio: ["ignore", "ignore", "pipe", "pipe"] });
  const number = await new Promise<string>((resolve, reject) => {
    let said = "";
    const timer = setTimeout(() => reject(new Error("Xvfb didn't say its display in 10 s")), 10000);
    (xvfb.stdio[3] as NodeJS.ReadableStream).on("data", (chunk: Buffer) => {
      said += chunk.toString("utf8");
      if (said.includes("\n")) {
        clearTimeout(timer);
        resolve(said.trim());
      }
    });
    xvfb.once("exit", (code) => reject(new Error(`Xvfb exited (${code})`)));
  });
  return { display: `:${number}`, process: xvfb };
}

export interface World {
  kind: "xvfb" | "headless";
  root: string;
  env: NodeJS.ProcessEnv; // the app's environment (and its core's)
  args: string[]; // the app's command line after Electron: the app's folder and the display's switches
  networkLog: string; // what the network tools were asked (nothing, ever)
  enginesLog: string; // what the container engines' stand-ins were asked (only to list)
  ranLog: string; // what claude and the desktop's tools were asked
  core: { out: string[]; journal: string[] };
  processes(): number[]; // the world's own processes that run now, by pid (every one with its HOME)
  lock(locked: boolean): void; // the screen locked or unlocked: the screen saver's ActiveChanged, as gdbus monitor prints it
  launch(extra?: string[]): Promise<ElectronApplication>; // the app, through Playwright (ended at dispose); extra: more args
  start(): ChildProcess; // the app, started plainly (ended at dispose if it's still there)
  dispose(): Promise<void>;
}

export async function makeWorld(kind: "xvfb" | "headless", o: { chats?: boolean; setUp?: boolean; tray?: boolean } = {}): Promise<World> {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "talpy-den-app-smoke-")));
  const home = path.join(root, "home");
  const bin = path.join(root, "bin");
  const runtime = path.join(root, "run");
  const tmp = path.join(root, "tmp");
  const networkLog = path.join(root, "network.log");
  const ranLog = path.join(root, "ran.log");
  const enginesLog = path.join(root, "engines.log");
  const screenSaver = path.join(root, "screensaver.signals");
  for (const dir of [home, bin, tmp]) fs.mkdirSync(dir, { recursive: true });
  if (o.chats) {
    const made = spawnSync("python3", ["-I", FAKE_CHATS, home], { encoding: "utf8", env: { PATH: "/usr/local/bin:/usr/bin:/bin", LANG: "C.UTF-8" } });
    if (made.status !== 0) {
      fs.rmSync(root, { recursive: true, force: true });
      throw new Error(`fake_chats.py: ${made.stderr}`);
    }
  }
  fs.mkdirSync(runtime, { mode: 0o700 });
  if (o.setUp !== false) {
    const state = path.join(home, ".local", "state", "talpy-den");
    fs.mkdirSync(state, { recursive: true, mode: 0o700 });
    fs.writeFileSync(path.join(state, "app-state.json"), JSON.stringify({ "app.setUp": "smoke" }) + "\n", { mode: 0o600 });
  }
  fs.writeFileSync(networkLog, "");
  fs.writeFileSync(ranLog, "");
  const stub = (name: string, lines: string[]) => fs.writeFileSync(path.join(bin, name), ["#!/bin/sh", ...lines].join("\n") + "\n", { mode: 0o755 });
  stub("claude", [`printf 'claude %s\\n' "$*" >> '${ranLog}'`, "exit 97"]);
  for (const tool of NETWORK_TOOLS) stub(tool, [`printf '${tool} %s\\n' "$*" >> '${networkLog}'`, "exit 1"]);
  for (const tool of OTHER_TOOLS) stub(tool, [`printf '${tool} %s\\n' "$*" >> '${ranLog}'`, "exit 1"]);
  engineStubs(bin, enginesLog);
  stub("systemctl", [`printf 'systemctl %s\\n' "$*" >> '${ranLog}'`, 'case "$*" in *"show -p FragmentPath"*) echo "FragmentPath=" ;; *) exit 1 ;; esac']);
  // (the screen saver's signals: what lock() wrote, from the start, as each LockWatch's monitor (the app's, its
  // core's) hears them)
  fs.writeFileSync(screenSaver, "");
  stub("gdbus", [
    'case "$1" in',
    ...(o.tray ? ['  call) case "$*" in *NameHasOwner*org.kde.StatusNotifierWatcher*) echo "(true,)" ;; *) echo "(false,)" ;; esac ;;']
      : ['  call) echo "(false,)" ;;']),
    "  monitor) echo 'Monitoring signals on object /ScreenSaver owned by org.freedesktop.ScreenSaver'",
    `           exec tail --pid="$PPID" -n +1 -f '${screenSaver}' ;;`,
    "  *) exit 1 ;;",
    "esac",
  ]);
  const env: NodeJS.ProcessEnv = {
    PATH: [bin, "/usr/local/bin", "/usr/bin", "/bin"].join(path.delimiter),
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
  let xvfb: { display: string; process: ChildProcess } | undefined;
  if (kind === "xvfb") {
    xvfb = await startXvfb();
    env.DISPLAY = xvfb.display;
    const x = xvfb.process;
    ended.push(() => endByPid(x));
  }
  const args = [APP, kind === "xvfb" ? "--ozone-platform=x11" : "--ozone-platform=headless", "--disable-gpu"];

  // the app's core, under activate.py
  const out: string[] = [];
  const journal: string[] = [];
  const activate = spawn("python3", ["-I", ACTIVATE, path.join(runtime, "talpy-den", "core.sock"), "--", process.execPath, CORE],
    { env, stdio: ["ignore", "pipe", "pipe"] });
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
    for (const end of ended) await end();
    throw new Error(`activate.py: ${journal.join(" | ")}`);
  }

  const apps: ElectronApplication[] = [];
  const started: ChildProcess[] = [];
  return {
    kind, root, env, args, networkLog, ranLog, enginesLog, core: { out, journal },
    processes: () => processesOf(home),
    lock: (locked) => fs.appendFileSync(screenSaver, `/ScreenSaver: org.freedesktop.ScreenSaver.ActiveChanged (${locked},)\n`),
    async launch(extra = []) {
      // (chromiumSandbox: Playwright otherwise adds --no-sandbox on Linux; the app runs sandboxed, its tests too)
      const app = await _electron.launch({ executablePath: ELECTRON, args: [...args, ...extra], env: env as Record<string, string>, cwd: APP, timeout: 60000,
        chromiumSandbox: true });
      apps.push(app);
      return app;
    },
    start() {
      const child = spawn(ELECTRON, args, { env, cwd: APP, stdio: "ignore" });
      started.push(child);
      return child;
    },
    async dispose() {
      for (const child of started) await endByPid(child);
      for (const app of apps) {
        let pid: number | undefined;
        try {
          pid = app.process().pid;
        } catch {
          continue; // (closed already: a test that started the app again closed it)
        }
        const closed = app.close().catch(() => undefined); // (app.quit() in its main process)
        const done = await Promise.race([closed.then(() => true), new Promise<boolean>((r) => setTimeout(() => r(false), 15000))]);
        if (!done && pid) {
          try {
            process.kill(pid, "SIGKILL");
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
      fs.rmSync(root, { recursive: true, force: true });
    },
  };
}
