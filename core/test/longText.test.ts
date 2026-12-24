// Long text of one thing over and over (40,000 spaces, backticks, line breaks, …) in a reply, a command or a plan: what
// reads it goes through it once. A pattern that can start anywhere in it and never ends takes seconds over each, in
// the page or the core that everything else waits for. By the processor's own time: a busy computer fails none

import assert from "node:assert/strict";
import { test } from "node:test";
import { foldedLine, foldOf, planLeavesOut, plainOf, replyKey, shellFold } from "../src/shared/pane";

const LONG = 40_000;
const UNITS = [" ", "\n", "\t", "`", "`a ", "[", "[a](", "![", "<", "/a", "0", ":0", "**a ", "_a", "> ", "| ", "- a\n", "a? ", "…", '"', "```\n"];

test("a text of one thing over and over is read once", () => {
  const reads: [string, (s: string) => unknown][] = [
    ["a reply's words", plainOf], ["a folded reply", foldOf], ["a plan's lines", planLeavesOut],
    ["a background shell's command", shellFold], ["a suggested reply", replyKey], ["a folded side question", foldedLine],
  ];
  const late: string[] = [];
  for (const [name, read] of reads) {
    for (const unit of UNITS) {
      for (const [before, after] of [["a", "b"], ["|a", "b|"]]) {
        const text = before + unit.repeat(LONG / unit.length) + after;
        const slow = () => {
          const from = process.cpuUsage();
          read(text);
          return process.cpuUsage(from).user > 400_000;
        };
        if (slow() && slow() && slow()) late.push(`${name}: ${JSON.stringify(before + unit)}`); // (a processor slowed down for a moment isn't the text's doing)
      }
    }
  }
  assert.deepEqual(late, []);
});

test("and reads as before", () => {
  assert.equal(plainOf("| a  |  | b |\n|---|---|---|\n| `c` | d|e |"), "a  b\n\nc d e");
  assert.equal(replyKey(' "Yes, please!!" '), "yes, please");
  assert.equal(replyKey("“Go  on…”"), "go on");
  assert.equal(replyKey('"!"'), "");
  assert.equal(foldedLine("> what it said\n>\n\n  > more\nWhy?"), "what it said more Why?");
  assert.deepEqual(shellFold(Array.from({ length: 12 }, (_, i) => `line ${i}`).join("\n") + "\n\n \n")?.more, 6);
});
