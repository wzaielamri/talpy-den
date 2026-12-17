// The stand-in ssh of the Python tests (tests/test_remote.py's FAKE_SSH), for the core's tests of an agent on an SSH
// host: it skips ssh's options, logs the host and the command, and runs the command here with bash, in a home of its
// own (the host's), on FAKE_PATH. Its "drop" mode (on by default here) exits 255 on SIGUSR1, as ssh does when the
// connection goes, and closes the input of what runs there, as sshd does then, but ends nothing: what runs there runs
// on unless that ends it; on SIGUSR2 it exits 255 the same but keeps that input open and takes its output, as sshd does
// until it notices a connection that went without a word: what runs there runs on as if nothing happened; on SIGTERM
// (the core ending it) as on SIGUSR1, exit 255 as ssh's. remote.py (the real one) gives the lines it runs: env is what
// the core's helpers and the agents' processes run with (its PATH has the stand-in first; HOME and the XDG folders the
// test's own).

import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { repoPath } from "./repo";

export interface FakeSsh {
  bin: string;
  home: string; // the host's home folder
  env: NodeJS.ProcessEnv;
  calls(): [host: string, command: string][];
  pid(): number; // the last ssh's
}

export function fakeSsh(root: string, mode = "drop"): FakeSsh {
  const source = readFileSync(repoPath("tests", "test_remote.py"), "utf8");
  const script = /^FAKE_SSH = r'''([\s\S]*?)'''$/m.exec(source)?.[1];
  if (!script) throw new Error("tests/test_remote.py has no FAKE_SSH");
  const bin = join(root, "bin");
  const home = join(root, "remote-home");
  const mine = join(root, "home");
  for (const d of [bin, home, mine, join(root, "runtime"), join(root, "cache"), join(root, "config"), join(root, "state")]) mkdirSync(d, { recursive: true });
  writeFileSync(join(bin, "ssh"), script);
  chmodSync(join(bin, "ssh"), 0o755);
  const log = join(root, "ssh.log");
  const pidFile = join(root, "ssh.pid");
  const env: NodeJS.ProcessEnv = {
    PATH: `${bin}:${process.env.PATH ?? "/usr/bin:/bin"}`,
    HOME: mine,
    XDG_RUNTIME_DIR: join(root, "runtime"),
    XDG_CACHE_HOME: join(root, "cache"),
    XDG_CONFIG_HOME: join(root, "config"),
    XDG_STATE_HOME: join(root, "state"),
    FAKE_HOME: home,
    FAKE_PATH: `${dirname(process.execPath)}:/usr/bin:/bin`,
    FAKE_SSH_LOG: log,
    FAKE_SSH_PIDFILE: pidFile,
    FAKE_SSH_MODE: mode,
  };
  return {
    bin,
    home,
    env,
    calls: () => (existsSync(log) ? readFileSync(log, "utf8").split("\n").filter(Boolean).map((l) => l.split("\t", 2) as [string, string]) : []),
    pid: () => Number(readFileSync(pidFile, "utf8").trim()),
  };
}
