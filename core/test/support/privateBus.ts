// A session bus of the test's own: a dbus-daemon with a config written into the test's folder, never the owner's
// bus (the plan's Global Constraints, "A private bus"). Its config is a session bus's: <type>session</type>, a socket
// in that folder, EXTERNAL logins, and the session bus's policy (with no policy, dbus-daemon 1.16 refuses every
// message). It has no <servicedir> and no <standard_session_servicedirs/>, so nothing can be started through it (no
// portal, no kdeconnect), and it logs nothing to the journal (--nosyslog). It runs in the test's environment (iso's).
// noDbusDaemon: why a test that needs one is skipped (no dbus-daemon on PATH), or false.

import { type ChildProcess, spawn } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

// An executable named name on PATH, or undefined
export function onPath(name: string): string | undefined {
  for (const dir of (process.env.PATH ?? "").split(path.delimiter)) {
    if (!path.isAbsolute(dir)) continue;
    const file = path.join(dir, name);
    try {
      fs.accessSync(file, fs.constants.X_OK);
      if (fs.statSync(file).isFile()) return file;
    } catch {
      // (not there)
    }
  }
  return undefined;
}

export const noDbusDaemon: string | false = process.platform !== "linux" ? "the session bus is Linux's" : !onPath("dbus-daemon") && "dbus-daemon isn't installed";

export interface PrivateBus {
  address: string; // (as dbus-daemon prints it: unix:path=…,guid=…)
  env: NodeJS.ProcessEnv; // (the test's environment, with this bus as the session bus)
  stop(): Promise<void>;
}

export async function privateBus(): Promise<PrivateBus> {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "td-bus-")); // (short: a socket's path holds 108 bytes)
  const config = path.join(dir, "bus.conf");
  fs.writeFileSync(config, `<!DOCTYPE busconfig PUBLIC "-//freedesktop//DTD D-Bus Bus Configuration 1.0//EN"
 "http://www.freedesktop.org/standards/dbus/1.0/busconfig.dtd">
<busconfig>
  <type>session</type>
  <listen>unix:dir=${dir}</listen>
  <auth>EXTERNAL</auth>
  <policy context="default">
    <allow send_destination="*" eavesdrop="true"/>
    <allow eavesdrop="true"/>
    <allow own="*"/>
  </policy>
</busconfig>
`);
  const daemon = spawn("dbus-daemon", [`--config-file=${config}`, "--print-address=1", "--nofork", "--nopidfile", "--nosyslog"], { stdio: ["ignore", "pipe", "pipe"] });
  let said = "";
  daemon.stderr!.on("data", (d) => (said += d));
  const stop = () => stopped(daemon, dir);
  try {
    const address = await new Promise<string>((done, fail) => {
      let out = "";
      const timer = setTimeout(() => fail(new Error(`dbus-daemon gave no address: ${said}`)), 10000);
      daemon.stdout!.on("data", (d) => {
        out += d;
        if (!out.includes("\n")) return;
        clearTimeout(timer);
        done(out.split("\n")[0].trim());
      });
      daemon.on("exit", (code) => fail(new Error(`dbus-daemon ended (${code}): ${said}`)));
    });
    return { address, env: { ...process.env, DBUS_SESSION_BUS_ADDRESS: address }, stop };
  } catch (err) {
    await stop();
    throw err;
  }
}

async function stopped(daemon: ChildProcess, dir: string): Promise<void> {
  if (daemon.exitCode === null && daemon.signalCode === null) {
    const gone = new Promise((done) => daemon.once("exit", done));
    daemon.kill("SIGTERM");
    await gone;
  }
  fs.rmSync(dir, { recursive: true, force: true });
}
