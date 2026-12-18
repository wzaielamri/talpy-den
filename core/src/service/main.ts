// Talpy Den's core as a process, bundled as talpy-den-core.js: talpy-den-core.service runs it when its socket
// (talpy-den-core.socket, Accept=no) gets its first connection, and hands it the listening socket on fd 3
// (LISTEN_FDS=1, LISTEN_PID=its pid). It serves every window that connects (core.ts) until it's stopped.
//
// - Never without systemd's socket (saying how to start it by hand), nor where the socket's folder isn't private
//   ($XDG_RUNTIME_DIR unset or relative, or it or its talpy-den folder open to others: naming the folder and its
//   mode, which it never changes), nor on any socket but the Unix one bound at $XDG_RUNTIME_DIR/talpy-den/core.sock
//   (one elsewhere, an abstract one or a TCP one), which only this user can reach. Each of these refusals exits 78
//   (EX_CONFIG), which the service never restarts (RestartPreventExitStatus=78: starting again changes nothing);
//   a crash exits 1, which it restarts, as long as systemd's start limit allows.
// - It never binds or removes the socket's path: systemd owns it, so two cores can't race for it, and systemd
//   replaces one a crashed process left.
// - SIGTERM or SIGINT: it stops accepting, disposes the sessions, the pool and the lock watch, and exits 0 (a part
//   that throws as it stops is noted by its kind: core.ts stopService) once the replies its windows' chat tabs
//   held a moment are on their way and its agents' processes ended, 2 s at most (core.ts HELD_WAIT_MS); one still
//   running then gets SIGKILL as it exits.
// - A request to a window that fails with nothing waiting for its answer (a message shown and forgotten, its window
//   gone or its handler failed) is counted for that window, said once as it leaves, and the core goes on: under
//   Node's default it would end the core for every window. Any other promise nothing waited for is said at once. An exception nothing caught (a bug) still ends it, its Python worker and gdbus first (exit 1:
//   systemd starts it again).
// - The journal (stderr) gets lifecycle lines only: started, a window came or left (by number), a refusal and its
//   reason, a worker's start or restart, an error by its kind. Never a chat's words, a chat's path or a setting's
//   value: an error's message can carry those, so it's never written, and neither is what the core's code writes
//   to the console beyond its own words.

import * as fs from "node:fs";
import * as net from "node:net";
import * as path from "node:path";
import { underCoreService } from "../platform/linux/agentUmask";
import { coreFolderPrivate, coreSocketPath, privateDir, socketBoundAt } from "../platform/linux/runtime";
import { BUILD } from "../protocol/version";
import { CoreService, crashed, kindOf, stopService } from "./core";

export const HOW_TO_START = "talpy-den-core runs under systemd socket activation (talpy-den-core.socket); to run it by hand: "
  + "systemd-socket-activate -l $XDG_RUNTIME_DIR/talpy-den/core.sock node talpy-den-core.js";

// What's wrong with the first of dirs that isn't private
function notPrivate(dirs: string[]): string {
  const dir = dirs.find((d) => !privateDir(d)) ?? dirs[0];
  let st: fs.Stats;
  try {
    st = fs.lstatSync(dir);
  } catch {
    return `${dir} isn't there`;
  }
  if (!st.isDirectory()) return `${dir} isn't a folder`;
  if (st.uid !== process.getuid?.()) return `${dir} isn't yours (its owner is uid ${st.uid})`;
  return `${dir} has mode ${(st.mode & 0o7777).toString(8).padStart(4, "0")}`;
}

// A refusal to start that starting again wouldn't change (sysexits.h's EX_CONFIG): the service doesn't restart it
export const REFUSED = 78;

export function main(env: NodeJS.ProcessEnv): Promise<number> {
  const log = (m: string) => void process.stderr.write(`${m}\n`);
  if (env.LISTEN_FDS !== "1" || env.LISTEN_PID !== String(process.pid)) {
    log(HOW_TO_START);
    return Promise.resolve(REFUSED);
  }
  const socket = coreSocketPath(env);
  if (socket === null) {
    log("talpy-den-core: no XDG_RUNTIME_DIR (unset, or not an absolute path), so the core doesn't start");
    return Promise.resolve(REFUSED);
  }
  if (!coreFolderPrivate(env)) {
    log(`talpy-den-core: ${notPrivate([path.dirname(path.dirname(socket)), path.dirname(socket)])}; it must be a folder of yours with no group or `
      + "other bits (0700), so the core doesn't start (its mode is left as it is)");
    return Promise.resolve(REFUSED);
  }
  if (!socketBoundAt(3, socket)) {
    log(`talpy-den-core: systemd's socket (fd 3) isn't the Unix socket at ${socket}, so the core doesn't start`);
    return Promise.resolve(REFUSED);
  }
  // (systemd's variables are this process's: its helpers don't get them)
  delete env.LISTEN_FDS;
  delete env.LISTEN_PID;
  delete env.LISTEN_FDNAMES;
  underCoreService(); // (its agents here: your user manager's umask, not the unit's 0077)
  let core: CoreService | undefined;
  // (a window's request: counted for its window, said as it leaves; anything else, said now, by its kind)
  process.on("unhandledRejection", (err) => {
    if (!core?.unhandled(err)) log(`A promise failed with nothing waiting for it (${kindOf(err)})`);
  });
  // (a bug's throw: the core still stops, as by Node's default, and systemd starts it again, but Node's default
  // would print the error's message and stack, and leave the worker and gdbus running)
  process.on("uncaughtException", (err) => process.exit(crashed(err, core, log)));
  // (an event listener that threw, as events.ts reports it: its words, and only the kind of what it gave)
  const toJournal = (first?: unknown, ...rest: unknown[]) =>
    log([typeof first === "string" ? first : `(${kindOf(first)})`, ...rest.map((r) => `(${kindOf(r)})`)].join(" "));
  console.error = console.warn = console.log = console.info = console.debug = toJournal;

  // (TALPY_DEN_CORE_IDLE_GRACE_MS: the tests' shorter grace; core.ts IDLE_GRACE_MS otherwise)
  const grace = Number(env.TALPY_DEN_CORE_IDLE_GRACE_MS || NaN);
  core = new CoreService({ codeDir: path.join(__dirname, "code"), build: BUILD, log, idleGraceMs: Number.isInteger(grace) && grace >= 0 ? grace : undefined });
  const service = core;
  const server = net.createServer((s) => service.accept(s));
  return new Promise<number>((resolve) => {
    let done = false;
    // (once the replies its windows held a moment are on their way and its agents ended, HELD_WAIT_MS at most: stopService)
    const stop = (code: number) => {
      if (done) return;
      done = true;
      void stopService(server, service, log).then(() => resolve(code));
    };
    server.on("error", (err: NodeJS.ErrnoException) => {
      log(`talpy-den-core: can't listen on systemd's socket (${err.code ?? kindOf(err)})`);
      stop(1);
    });
    server.listen({ fd: 3 }, () => log(`Talpy Den's core started (build ${BUILD}, pid ${process.pid})`));
    for (const signal of ["SIGTERM", "SIGINT"] as const) {
      process.once(signal, () => {
        const open = service.sessions;
        log(`Stopping (${signal}): ${open} window${open === 1 ? "" : "s"} open`);
        stop(0);
      });
    }
  });
}

// Its name in process lists (ps, top, a system monitor) is talpy-den-core, its unit's: Node writes it over its command
// line and its process name, which would read as the app's (Electron's) or node otherwise
if (require.main === module) {
  process.title = "talpy-den-core";
  void main(process.env).then((c) => process.exit(c));
}
