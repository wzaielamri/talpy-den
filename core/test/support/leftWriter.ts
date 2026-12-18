// A core of the tests' that writes down the agents a connection left (left.ts) while another does the same, as two
// cores whose lines to one host end at once (core/esbuild.mjs --tests bundles it as out/test/left-writer.js;
// acpRemote.test.ts runs two): argv: the folder, who ("a" or "b"), how many rounds, the machines. Each round it begins
// a token on the next machine, then marks it lost on the same boundary as the other (every 20 ms, "b" 3 ms later for
// the begin); it prints its tokens and their machines.

import { randomBytes } from "node:crypto";
import { LeftThere } from "../../src/agents/acp/left";

const [dir, who, rounds, machines] = process.argv.slice(2);
const left = new LeftThere(dir, (m) => process.stderr.write(m + "\n"));
const spinTo = (t: number): void => {
  while (Date.now() < t) { /* (on the boundary, not a timer's later) */ }
};
const written: [string, string][] = [];
for (let i = 0; i < Number(rounds); i++) {
  const machine = `lab-${i % Number(machines)}`;
  const token = randomBytes(16).toString("hex");
  spinTo(Math.ceil((Date.now() + 1) / 20) * 20 + (who === "a" ? 0 : 3));
  left.begin(machine, token);
  spinTo(Math.ceil((Date.now() + 1) / 20) * 20 + 10);
  left.lost(machine, token);
  written.push([machine, token]);
}
process.stdout.write(JSON.stringify(written) + "\n");
