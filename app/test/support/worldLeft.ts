// A test world its process leaves without dispose(), for smoke.test.ts (bundled as out/test/world-left.js). Run as
//
//   node world-left.js <xvfb|headless> <exit|killed|orphaned>
//
// with its stdin a pipe from its parent, it makes a world and starts its core (a connection to its socket, closed once
// the core started, as an app that quit would). In it:
// - exit: a live chat (its sleep), and a process of the world's that nothing ties to this one (a sleep with its HOME,
//   as a check the core started that outlived it): only the world's exit hook ends that one;
// - killed: a live chat where its sleep ends with this process even when that's killed (endWithParent), else none;
// - orphaned: a process of the world's that nothing ties to this one, as exit's.
// Once the core has said all it has to say about that connection (a second with no line from it or activate.py: what
// they write after this process is gone goes to a closed pipe, which would end them), it says on stdout, as a JSON line,
// the world's HOME, its socket and its processes, each its pid and when it started (itself; its children: the sleeps,
// Xvfb and activate.py; and the core). Then exit: process.exit(0), with the world's processes still running; killed and
// orphaned: it waits, to be killed (killed) or for its parent to be (orphaned). Whenever its stdin ends (its parent
// gone, as a test's process killed before it killed this one), it exits: process.exit(0), so the world's exit hook ends
// the world's processes.

import { spawn } from "node:child_process";
import * as fs from "node:fs";
import * as net from "node:net";
import * as path from "node:path";
import { endWithParent, makeWorld, startOf, until } from "./world";

// The processes whose parent is this one, by pid
const children = (): number[] => fs.readdirSync("/proc").filter((p) => /^\d+$/.test(p)).map(Number).filter((pid) => {
  try {
    const stat = fs.readFileSync(`/proc/${pid}/stat`, "utf8");
    return Number(stat.slice(stat.lastIndexOf(")") + 2).split(" ")[1]) === process.pid;
  } catch {
    return false; // (gone meanwhile)
  }
});

async function main(): Promise<void> {
  const [kind, end] = process.argv.slice(2);
  if ((kind !== "xvfb" && kind !== "headless") || (end !== "exit" && end !== "killed" && end !== "orphaned")) {
    throw new Error("usage: world-left.js <xvfb|headless> <exit|killed|orphaned>");
  }
  // (its parent gone: its stdin ends, whenever that was, even before this one started)
  process.stdin.on("end", () => process.exit(0)).on("error", () => process.exit(0)).resume();
  const live = end === "exit" || (end === "killed" && endWithParent());
  const world = await makeWorld(kind, live ? { chats: true, live: [{ id: "b0000000-0000-4000-8000-000000000003", state: "working" }] } : {});
  // (one of the world's that nothing ties to this process: only the world's exit hook ends it)
  if (end !== "killed") spawn("sleep", ["3600"], { env: { PATH: "/usr/local/bin:/usr/bin:/bin", HOME: world.env.HOME }, stdio: "ignore" });
  const socket = path.join(world.env.XDG_RUNTIME_DIR!, "talpy-den", "core.sock");
  const window = net.connect(socket);
  window.on("error", () => undefined);
  const started = () => world.core.out.find((l) => l.startsWith("started "));
  if (!(await until(() => started() !== undefined, 20000))) throw new Error(`no core started: ${world.core.out.join(" | ")} ${world.core.journal.join(" | ")}`);
  const core = Number(started()!.slice("started ".length));
  window.destroy();
  let lines = -1;
  let quiet = Date.now();
  await until(() => {
    const now = world.core.out.length + world.core.journal.length;
    if (now !== lines) [lines, quiet] = [now, Date.now()];
    return Date.now() - quiet >= 1000;
  }, 20000);
  const pids = [process.pid, ...children(), core].map((pid) => [pid, startOf(pid)]);
  process.stdout.write(JSON.stringify({ home: world.env.HOME, socket, pids }) + "\n");
  if (end === "exit") process.exit(0);
  setInterval(() => undefined, 60000); // (till it's killed, or its stdin ends)
}

main().catch((error: unknown) => {
  process.stderr.write(`${error instanceof Error ? error.stack : String(error)}\n`);
  process.exit(1);
});
