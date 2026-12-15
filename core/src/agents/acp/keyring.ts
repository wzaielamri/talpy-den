// Your model servers' keys in the desktop keyring (the Secret Service: KWallet or GNOME Keyring), through libsecret's
// secret-tool, each kept under the attributes {service: "talpy-den", server: <the server's id>}:
// - store: `secret-tool store --label "Talpy Den: <name>" service talpy-den server <id>`, the key on its standard input,
//   never an argument (`ps` shows every process's arguments to every user); an item with the same attributes is
//   replaced, as libsecret does
// - lookup: `secret-tool lookup service talpy-den server <id>`: what it prints, one final newline taken off (it adds
//   one only on a terminal); exit 1 (none there) is none
// - clear: `secret-tool clear service talpy-den server <id>`
// - available: secret-tool on PATH and a session bus to reach the keyring through, looked for without running anything.
//   secret-tool reaches the bus as GLib does: DBUS_SESSION_BUS_ADDRESS, else $XDG_RUNTIME_DIR/bus when it's there
//   (the core's service has both from the user's systemd; a window's environment has them from the desktop). With
//   neither, nothing runs: GLib would start a bus of its own on X11, which holds no keyring.
// The key is only ever on secret-tool's stdin (store) and in what lookup gives back: never in an argument, an error, a
// log. Nothing here logs; an error says what failed and secret-tool's exit code, never what it printed.

import { access, constants, stat } from "node:fs/promises";
import { isAbsolute, join } from "node:path";
import { runProcess } from "../claudeCode/backend";

export const SERVICE = "talpy-den";
export const SECRET_TOOL = "secret-tool";
export const NOT_RUN = 127; // run's code for a program that couldn't start (the shell's)
export const TIMED_OUT = 124; // run's code for one that took too long (timeout(1)'s)
const RUN_MS = 120_000; // (a keyring that's locked asks you to unlock it first: time to type a password)

export interface Keyring {
  available(): Promise<boolean>;
  store(serverId: string, label: string, key: string): Promise<void>;
  lookup(serverId: string): Promise<string | null>;
  clear(serverId: string): Promise<void>;
}

export interface KeyringDeps {
  /** Runs file with args, stdin written and closed: its exit code (NOT_RUN, TIMED_OUT) and stdout. Logs nothing */
  run(file: string, args: string[], stdin?: string): Promise<{ code: number; stdout: string }>;
  /** Where secret-tool and the session bus are looked for (none: this process's environment) */
  env?: Readonly<NodeJS.ProcessEnv>;
}

const ID = /^[0-9a-f]{12}$/; // (servers.ts serverId: only that is ever an attribute, so never an option to secret-tool)

export function secretToolKeyring(deps: KeyringDeps): Keyring {
  const env = () => deps.env ?? process.env;
  // secret-tool's run with the server's attributes, once its id is one and there's a bus to reach the keyring on
  const run = async (action: string, serverId: string, before: string[] = [], stdin?: string) => {
    if (!ID.test(serverId)) throw new Error("That isn't a model server's id.");
    if (!(await hasSessionBus(env()))) throw new Error("The desktop keyring can't be reached: there's no session bus.");
    return deps.run(SECRET_TOOL, [action, ...before, "service", SERVICE, "server", serverId], stdin);
  };
  return {
    async available() {
      const e = env();
      return (await hasSessionBus(e)) && (await onPath(SECRET_TOOL, e));
    },
    async store(serverId, label, key) {
      if (!key) throw new Error("No key to keep.");
      if (/[\0\r\n]/.test(key)) throw new Error("A key is one line of text.");
      const r = await run("store", serverId, ["--label", `Talpy Den: ${label.replace(/[\0-\x1f\x7f]+/g, " ").trim()}`], key);
      if (r.code !== 0) throw new Error(failed("didn't keep the key", r.code));
    },
    async lookup(serverId) {
      const r = await run("lookup", serverId);
      if (r.code === 1) return null;
      if (r.code !== 0) throw new Error(failed("couldn't be read", r.code));
      const key = r.stdout.endsWith("\n") ? r.stdout.slice(0, -1) : r.stdout;
      return key || null;
    },
    async clear(serverId) {
      const r = await run("clear", serverId);
      if (r.code !== 0) throw new Error(failed("didn't remove the key", r.code));
    },
  };
}

// What went wrong, by secret-tool's exit code alone (what it printed may hold the key)
function failed(what: string, code: number): string {
  if (code === NOT_RUN) return `The desktop keyring ${what}: secret-tool couldn't start.`;
  if (code === TIMED_OUT) return `The desktop keyring ${what}: it didn't answer in time.`;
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

// Whether name is a program on env's PATH (its absolute folders) that can run
async function onPath(name: string, env: Readonly<NodeJS.ProcessEnv>): Promise<boolean> {
  for (const dir of (env.PATH ?? "").split(":")) {
    if (!dir || !isAbsolute(dir)) continue;
    const file = join(dir, name);
    const runs = await stat(file).then((s) => s.isFile() && access(file, constants.X_OK).then(() => true, () => false), () => false);
    if (runs) return true;
  }
  return false;
}

/** The real run: the program in env (VS Code's and Electron's own variables left out, as for every helper), its
 * stdin written and closed, its stdout read and its stderr dropped, ended after RUN_MS. A program that couldn't start
 * is NOT_RUN, one too slow TIMED_OUT, one ended by a signal 1. Logs nothing */
export function secretToolRun(env: Readonly<NodeJS.ProcessEnv>, timeoutMs = RUN_MS): KeyringDeps["run"] {
  return async (file, args, stdin) => {
    const r = await runProcess(file, args, { input: stdin ?? "", timeoutMs, env });
    if (r.spawnError) return { code: NOT_RUN, stdout: "" };
    if (r.timedOut) return { code: TIMED_OUT, stdout: "" };
    return { code: r.code ?? 1, stdout: r.stdout };
  };
}
