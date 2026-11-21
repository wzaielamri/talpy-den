// The worlds a session test runs in: a window's host and ports as a test drives them, "in-process" (the session
// on the fakes themselves, as VS Code runs it in release 1) and, from Task 8, "connected" (the session in a core
// reached through a socket, the fakes served from this side). In each, fake and fakes are what a test drives and
// reads, host and ports what startSession is given; settle() lets what's on its way arrive. Every world is a window
// of its own (its own session id), in the test environment (testEnvironment), made with the first world.

import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { spawnSync } from "node:child_process";
import { after } from "node:test";
import type { HostServices } from "../../src/host";
import type { SessionPorts } from "../../src/session";
import { FakeHost } from "../fakeHost";
import { type FakePorts, fakePorts } from "./fakePorts";
import { repoPath } from "./repo";

export type Mode = "in-process" | "connected";
export const MODES: readonly Mode[] = ["in-process"]; // ("connected": Task 8)

// (real time, also while a test mocks the timers)
const realSetTimeout = setTimeout;
export const sleep = (ms: number) => new Promise<void>((done) => realSetTimeout(done, ms));
const turn = () => new Promise<void>((done) => setImmediate(done));

// The helpers this process started that still run (Python, ssh): its children, by pid. A chat's wait for news
// (pane.py --conversation … --wait, which runs till its chat changes) doesn't count unless asked for.
export function helpers(waits = false): number[] {
  if (!fs.existsSync("/proc")) return [];
  return fs.readdirSync("/proc").filter((p) => /^\d+$/.test(p)).map(Number).filter((pid) => {
    try {
      const stat = fs.readFileSync(`/proc/${pid}/stat`, "utf8");
      const [state, ppid] = stat.slice(stat.lastIndexOf(")") + 2).split(" ");
      if (Number(ppid) !== process.pid || state === "Z") return false;
      return waits || !fs.readFileSync(`/proc/${pid}/cmdline`, "utf8").split("\0").includes("--wait");
    } catch {
      return false; // (gone meanwhile)
    }
  });
}

// Until what is true, in real time (at most ms): false if it never was
export async function until(what: () => boolean, ms = 20000): Promise<boolean> {
  const end = Date.now() + ms;
  while (!what()) {
    if (Date.now() > end) return false;
    await sleep(20);
  }
  return true;
}

// The helpers still running, ended: those that answer, on their own; a chat's wait for news (a disposed pane's)
// or one that hung, by pid. So nothing a test started is still on its way in the next (whose mocked timers
// wouldn't clear a real one), nor writes into the test environment once it's removed.
export async function helpersEnded(): Promise<void> {
  await until(() => !helpers().length, 10000);
  for (const pid of helpers(true)) {
    try {
      process.kill(pid, "SIGKILL");
    } catch {
      // (gone meanwhile)
    }
  }
  await until(() => !helpers(true).length, 5000);
  for (let i = 0; i < 20; i++) await turn(); // (their answers handled)
}

// The test environment (the plan's Global Constraints), once per test file: a made-up HOME with made-up chats
// (tools/bench/fake_chats.py: three chats of one account, ~/.claude, a fixed seed), its own cache, data, config,
// state and runtime folders (the runtime one private, 0700, as a real one is), no CLAUDE_CONFIG_DIR, and first on
// PATH a claude that fails and notes it ran (as tests/claude_guard.py does for Python; SHELL a login shell that
// knows only that one). Set in process.env, since core code still calls os.homedir() in places, so every FakeHost
// made after it carries the same. Nothing reaches the owner's ~/.claude*, cache or runtime folder, and no real
// claude runs. Removed once the file's tests are done, after the helpers they started (ended by pid, if they
// don't on their own); a test that ran the guard's claude fails the file then.
export interface TestEnvironment {
  root: string; // (the folder all of it is in)
  home: string;
  cache: string; // Talpy Den's cache folder ($XDG_CACHE_HOME/talpy-den)
  ran(): string[]; // what the guard's claude was asked, a line per run
}

let environment: TestEnvironment | undefined;

export function testEnvironment(): TestEnvironment {
  if (environment) return environment;
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "talpy-den-session-"));
  const home = path.join(root, "home");
  const bin = path.join(root, "bin");
  const runtime = path.join(root, "run");
  const ranLog = path.join(root, "claude-ran.log");
  fs.mkdirSync(bin);
  fs.mkdirSync(runtime, { mode: 0o700 });
  fs.writeFileSync(ranLog, "");
  fs.writeFileSync(path.join(bin, "claude"), [
    "#!/bin/sh",
    `printf '%s\\n' "$*" >> '${ranLog}'`,
    'echo "a test ran claude (core/test/support/modes.ts)" >&2',
    "exit 97",
  ].join("\n") + "\n", { mode: 0o755 });
  // (asked for its PATH as find_claude asks, it knows only the guard's claude; anything else gets a plain sh)
  fs.writeFileSync(path.join(root, "login-shell"),
    `#!/bin/sh\n[ "$*" = "-l -i -c env" ] && exec echo "PATH=${bin}:/usr/bin:/bin"\nexec /bin/sh "$@"\n`, { mode: 0o755 });
  const made = spawnSync("python3", ["-I", repoPath("tools", "bench", "fake_chats.py"), home], { encoding: "utf8" });
  if (made.status !== 0) throw new Error(`fake_chats.py: ${made.stderr}`);
  Object.assign(process.env, {
    HOME: home,
    XDG_CACHE_HOME: path.join(home, ".cache"),
    XDG_DATA_HOME: path.join(home, ".local", "share"),
    XDG_STATE_HOME: path.join(home, ".local", "state"),
    XDG_CONFIG_HOME: path.join(home, ".config"),
    XDG_RUNTIME_DIR: runtime,
    PATH: [bin, process.env.PATH ?? ""].join(path.delimiter),
    SHELL: path.join(root, "login-shell"),
  });
  delete process.env.CLAUDE_CONFIG_DIR;
  const ran = () => fs.readFileSync(ranLog, "utf8").split("\n").filter(Boolean);
  return (environment = { root, home, cache: path.join(home, ".cache", "talpy-den"), ran });
}

after(async () => {
  if (!environment) return;
  await helpersEnded();
  const ran = environment.ran();
  fs.rmSync(environment.root, { recursive: true, force: true });
  if (ran.length) throw new Error(`a test ran claude: ${ran.join("; ")}`);
});

let worlds = 0;

export interface SessionWorld {
  host: HostServices;
  ports: SessionPorts;
  fake: FakeHost;
  fakes: FakePorts;
  settle(): Promise<void>;
  dispose(): void;
}

export function sessionWorld(mode: Mode): SessionWorld {
  if (mode !== "in-process") throw new Error(`no ${mode} world yet`);
  testEnvironment();
  const fake = new FakeHost();
  fake.environment.sessionId = `window-${++worlds}`;
  const fakes = fakePorts();
  return {
    host: fake,
    ports: fakes,
    fake,
    fakes,
    // (in-process: the helpers the sessions asked have answered, a chat's wait for news aside, and what their
    // answers started has run)
    settle: async () => {
      await until(() => !helpers().length, 30000);
      for (let i = 0; i < 20; i++) await turn();
    },
    dispose: () => undefined,
  };
}
