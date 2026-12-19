// A test world its process leaves without dispose(), for smoke.test.ts (bundled as out/test/world-left.js). Run as
//
//   node world-left.js <xvfb|headless> <exit|killed>
//
// it makes a world (to exit, one with a live chat: its sleep, which nothing but the world's exit hook ends) and starts its
// core (a connection to its socket, closed once the core started, as an app that quit would); once the core has said
// all it has to say about that (a second with no line from it or activate.py: what they write after this process is
// gone goes to a closed pipe, which would end them), it says on stdout, as a JSON line, the world's HOME, its socket and
// its processes by pid (its own children: the sleep, Xvfb and activate.py; and the core); then exit: process.exit(0),
// with the world's processes still running; killed: it waits to be killed.

import * as fs from "node:fs";
import * as net from "node:net";
import * as path from "node:path";
import { makeWorld, until } from "./world";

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
  if ((kind !== "xvfb" && kind !== "headless") || (end !== "exit" && end !== "killed")) throw new Error("usage: world-left.js <xvfb|headless> <exit|killed>");
  const world = await makeWorld(kind, end === "exit" ? { chats: true, live: [{ id: "b0000000-0000-4000-8000-000000000003", state: "working" }] } : {});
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
  process.stdout.write(JSON.stringify({ home: world.env.HOME, socket, pids: [...children(), core] }) + "\n");
  if (end === "exit") process.exit(0);
  setInterval(() => undefined, 60000); // (till it's killed)
}

main().catch((error: unknown) => {
  process.stderr.write(`${error instanceof Error ? error.stack : String(error)}\n`);
  process.exit(1);
});
