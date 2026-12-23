// Your model servers' keys in the desktop keyring (the Secret Service: KWallet or GNOME Keyring), through libsecret's
// secret-tool, each kept under the attributes {service: "talpy-den", server: <the server's id>}:
// - store: `secret-tool store --label "Talpy Den: <name>" service talpy-den server <id>`, the key on its standard input,
//   never an argument (`ps` shows every process's arguments to every user); an item with the same attributes is
//   replaced, as libsecret does
// - lookup: `secret-tool lookup service talpy-den server <id>`: what it prints, one final newline taken off (it adds
//   one only on a terminal); exit 1 with nothing on stderr is none found, any other end a failure (secret-tool says
//   why on stderr when it couldn't look: no keyring, a D-Bus error). None found isn't proof there's no key: with GNOME
//   Keyring, an unlock prompt you dismiss ends the same way (exit 1, nothing said), the key still there, locked
// - clear: lookup first (libsecret's lookup asks to unlock a locked keyring; its clear removes only unlocked items, and
//   ends as for none, exit 1 with nothing said, when the key is locked), then `secret-tool clear service talpy-den
//   server <id>` once a key was found; any end but 0 then is a failure (the key is still there). None found (a server
//   added with no key, or a keyring left locked) removes nothing and says so: NO_KEY_FOUND, never removed
// - list: whose keys the keyring holds, never a key: the Secret Service's own search for {service: "talpy-den"}, then
//   each item's attributes, through gdbus (secret-tool's search prints every secret it finds). Items found locked, or
//   an answer that isn't one, or gdbus missing: null, whose keys they are can't be told; nothing is unlocked for it
// - available: secret-tool on PATH and a session bus to reach the keyring through, looked for without running anything.
//   secret-tool reaches the bus as GLib does: DBUS_SESSION_BUS_ADDRESS, else $XDG_RUNTIME_DIR/bus when it's there
//   (the core's service has both from the user's systemd; a window's environment has them from the desktop). With
//   neither, nothing runs: GLib would start a bus of its own on X11, which holds no keyring.
// The key is only ever on secret-tool's stdin (store) and in what lookup gives back: never in an argument, an error, a
// log. Nothing here logs; an error says what failed and secret-tool's exit code, never what it printed: of its stderr
// only whether it said anything is known, its words never kept.
// One environment for both: where secret-tool and the bus are looked for is the environment it runs in.

import { type ChildProcess, spawn } from "node:child_process";
import { access, constants, stat } from "node:fs/promises";
import { constants as osConstants } from "node:os";
import { isAbsolute, join } from "node:path";
import { absolutePath } from "../../platform/linux/searchPath";

export const SERVICE = "talpy-den";
// What a caller says when lookup or clear found no key: none found isn't proof there's none (a locked keyring whose
// unlock prompt was dismissed finds none too), so never that none is stored, nor that one was removed
export const NO_KEY_FOUND = "No key found in the keyring (it may be locked).";
// What a caller says where there's no keyring to reach at all (available() false): a server's key isn't known, nor kept
export const KEYRING_GONE = "The desktop keyring can't be reached: it takes a session bus and secret-tool (the package libsecret-tools on Ubuntu and " +
  "Debian, libsecret on Fedora).";
export const SECRET_TOOL = "secret-tool";
export const GDBUS = "gdbus";
export const NOT_RUN = 127; // run's code for a program that couldn't start (the shell's)
export const TIMED_OUT = 124; // run's code for one that took too long (timeout(1)'s); one ended by a signal: 128 + its number
const RUN_MS = 120_000; // (a keyring that's locked asks you to unlock it first: time to type a password)
const KILL_MS = 2000; // (after SIGTERM, SIGKILL if it's still there)
const LIST_MAX = 500; // (items looked at, at most)
// The Secret Service's search answer: its unlocked items, then its locked ones (gdbus: an array of object paths, its type
// before its first, or @ao [] for none); an object path's characters
const SEARCHED = /^\((?:@ao )?\[([^\]]*)\], (?:@ao )?\[([^\]]*)\]\)$/;
const ITEM = /'(\/[A-Za-z0-9_/]*)'/g;

export interface Keyring {
  available(): Promise<boolean>;
  store(serverId: string, label: string, key: string): Promise<void>;
  /** The key, or null when none was found: not proof there's none (a locked keyring whose unlock prompt was dismissed
   * gives null too), so a caller says NO_KEY_FOUND, never that none is stored */
  lookup(serverId: string): Promise<string | null>;
  /** Whether the key was removed: true once it was; false when lookup found none (nothing removed: a caller says
   * NO_KEY_FOUND, never that it was removed); a failure, a key found and not removed included, rejects */
  clear(serverId: string): Promise<boolean>;
  /** The servers' ids whose keys the keyring holds (its items {service: talpy-den} with a server's id), never a key;
   * null when that can't be told (an item locked, the Secret Service not answering) */
  list(): Promise<string[] | null>;
}

/** A run's end: its exit code (NOT_RUN, TIMED_OUT, 128 + a signal's number), its stdout, and whether it said anything
 * on stderr (its words never kept) */
export interface RunResult { code: number; stdout: string; said?: boolean }

export interface KeyringDeps {
  /** Runs file with args, stdin written and closed. Logs nothing (none: secretToolRun(env), the real one) */
  run?(file: string, args: string[], stdin?: string): Promise<RunResult>;
  /** Where secret-tool and the session bus are looked for, and what it runs in (none: this process's environment) */
  env?: Readonly<NodeJS.ProcessEnv>;
}

const ID = /^[0-9a-f]{64}$/; // (servers.ts serverId: only that is ever an attribute, so never an option to secret-tool)

export function secretToolKeyring(deps: KeyringDeps = {}): Keyring {
  const env = deps.env ?? process.env;
  const exec = deps.run ?? secretToolRun(env);
  // secret-tool's run with the server's attributes, once its id is one and there's a bus to reach the keyring on
  const run = async (action: string, serverId: string, before: string[] = [], stdin?: string) => {
    if (!ID.test(serverId)) throw new Error("That isn't a model server's id.");
    if (!(await hasSessionBus(env))) throw new Error("The desktop keyring can't be reached: there's no session bus.");
    return exec(SECRET_TOOL, [action, ...before, "service", SERVICE, "server", serverId], stdin);
  };
  const keyring: Keyring = {
    async available() {
      return (await hasSessionBus(env)) && (await onPath(SECRET_TOOL, env));
    },
    async store(serverId, label, key) {
      if (!key) throw new Error("No key to keep.");
      if (/[\0\r\n]/.test(key)) throw new Error("A key is one line of text.");
      const r = await run("store", serverId, ["--label", `Talpy Den: ${label.replace(/[\0-\x1f\x7f]+/g, " ").trim()}`], key);
      if (r.code !== 0) throw new Error(failed("didn't keep the key", r.code));
    },
    async lookup(serverId) {
      const r = await run("lookup", serverId);
      if (r.code === 1 && !r.said) return null;
      if (r.code !== 0) throw new Error(failed("couldn't be read", r.code));
      const key = r.stdout.endsWith("\n") ? r.stdout.slice(0, -1) : r.stdout;
      return key || null;
    },
    async clear(serverId) {
      // (looked up first: libsecret's lookup asks to unlock a locked keyring. Cleared whatever it said: none found may be
      // a keyring left locked, whose key clear may still reach; false then, NO_KEY_FOUND, and its clear's failure too)
      const had = (await keyring.lookup(serverId)) !== null;
      const r = await run("clear", serverId);
      if (r.code !== 0 && had) throw new Error(failed("didn't remove the key", r.code));
      return had;
    },
    async list() {
      if (!(await hasSessionBus(env))) return null;
      const call = (path: string, ...method: string[]) =>
        exec(GDBUS, ["call", "--session", "--timeout", "10", "--dest", "org.freedesktop.secrets", "--object-path", path, "--method", ...method]);
      const found = await call("/org/freedesktop/secrets", "org.freedesktop.Secret.Service.SearchItems", `{'service': '${SERVICE}'}`);
      const items = found.code === 0 ? SEARCHED.exec(found.stdout.trim()) : null;
      if (!items) return null;
      const paths = (text: string) => [...text.matchAll(ITEM)].map((m) => m[1]);
      if (paths(items[2]).length) return null; // (one locked: whose it is can't be told till it's unlocked)
      const ids: string[] = [];
      for (const path of paths(items[1]).slice(0, LIST_MAX)) {
        const r = await call(path, "org.freedesktop.DBus.Properties.Get", "org.freedesktop.Secret.Item", "Attributes");
        if (r.code !== 0) return null;
        const id = /'server': '([0-9a-f]{64})'/.exec(r.stdout)?.[1];
        if (id && !ids.includes(id)) ids.push(id);
      }
      return ids;
    },
  };
  return keyring;
}

// What went wrong, by secret-tool's exit code alone (what it printed may hold the key)
function failed(what: string, code: number): string {
  if (code === NOT_RUN) return `The desktop keyring ${what}: secret-tool couldn't start. It's in the package libsecret-tools (Ubuntu, Debian) or libsecret (Fedora).`;
  if (code === TIMED_OUT) return `The desktop keyring ${what}: it didn't answer in time.`;
  if (code > 128) return `The desktop keyring ${what}: secret-tool was stopped (signal ${code - 128}).`;
  return `The desktop keyring ${what} (secret-tool exit ${code}).`;
}

/** Whether a session bus is there for secret-tool to reach, as GLib finds one: DBUS_SESSION_BUS_ADDRESS set, else a
 * socket at $XDG_RUNTIME_DIR/bus */
export async function hasSessionBus(env: Readonly<NodeJS.ProcessEnv>): Promise<boolean> {
  if (env.DBUS_SESSION_BUS_ADDRESS) return true;
  const runtime = env.XDG_RUNTIME_DIR;
  if (!runtime || !isAbsolute(runtime)) return false;
  return stat(join(runtime, "bus")).then(() => true, () => false);
}

// Whether name is a program that can run on env's PATH as the run gets it (absolutePath: its absolute folders, a ~
// one in HOME; secretToolRun)
async function onPath(name: string, env: Readonly<NodeJS.ProcessEnv>): Promise<boolean> {
  for (const dir of absolutePath(env.PATH, env.HOME).split(":")) {
    const file = join(dir, name);
    const runs = await stat(file).then((s) => s.isFile() && access(file, constants.X_OK).then(() => true, () => false), () => false);
    if (runs) return true;
  }
  return false;
}

/** The real run, a process of its own rather than the Claude backend's runProcess, which keeps stderr's words and
 * says no signal: the program in env as given, its stdin written and closed, its stdout read, of its stderr only
 * whether it said anything (its words never kept: secret-tool's may hold what it was asked), ended after timeoutMs
 * (SIGTERM, then SIGKILL). A program that couldn't start is NOT_RUN, one too slow TIMED_OUT at once, one ended by a
 * signal 128 + its number. Logs nothing */
export function secretToolRun(env: Readonly<NodeJS.ProcessEnv>, timeoutMs = RUN_MS): (file: string, args: string[], stdin?: string) => Promise<RunResult> {
  return (file, args, stdin) => new Promise<RunResult>((resolve) => {
    let child: ChildProcess;
    try {
      child = spawn(file, args, { env: { ...env, PATH: absolutePath(env.PATH, env.HOME) }, stdio: ["pipe", "pipe", "pipe"] }); // (never the working folder's)
    } catch {
      return resolve({ code: NOT_RUN, stdout: "" });
    }
    let stdout = "";
    let said = false;
    let settled = false;
    const done = (r: RunResult) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(r);
    };
    const running = () => child.exitCode === null && child.signalCode === null;
    const timer = setTimeout(() => {
      child.kill("SIGTERM");
      setTimeout(() => running() && child.kill("SIGKILL"), KILL_MS).unref();
      done({ code: TIMED_OUT, stdout: "" });
    }, timeoutMs);
    child.stdout!.setEncoding("utf8").on("data", (d: string) => void (stdout += d));
    child.stderr!.on("data", (d: Buffer) => void (said ||= d.length > 0));
    child.on("error", () => done({ code: NOT_RUN, stdout: "" }));
    child.on("close", (code, signal) => done({ code: signal ? 128 + (osConstants.signals[signal] ?? 0) : code ?? 1, stdout, said }));
    child.stdin!.on("error", () => undefined); // (it may end before it reads)
    child.stdin!.end(stdin ?? "");
  });
}
