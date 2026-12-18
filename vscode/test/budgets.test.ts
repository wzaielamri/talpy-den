// The .vsix's bundles, each within its budget: its size as esbuild.mjs --production --sizes says it (the files it would
// write, nothing written), measured when the other coding agents came, plus 10 %. The agents' code is a file of its
// own (dist/extension-agents.js, loaded when a window first uses an agent: core/build/agentsSplit.mjs, whose build stops
// at any of it in dist/extension.js). For comparison, 1.32.0's .vsix was 1,241,089 bytes, its dist/extension.js 483,340
// and its pages' dist/webview.js 793,213 and dist/chat.js 344,198. A file with no budget here fails too: give it one.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { test } from "node:test";

const VSCODE = path.resolve(__dirname, "..", "..");
const BUDGETS: Record<string, number> = {
  "dist/extension.js": 585_000, // (532,236)
  "dist/extension-agents.js": 412_000, // (375,029)
  "dist/webview.js": 926_000, // (842,034)
  "dist/chat.js": 402_000, // (366,102)
  "dist/doc.js": 32_500, // (29,576)
  "dist/webview-style.css": 172_000, // (157,072)
};

test("each of the .vsix's bundles stays within its budget", { timeout: 120000 }, (t) => {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), "talpy-den-budgets-"));
  t.after(() => fs.rmSync(temp, { recursive: true, force: true }));
  const file = path.join(temp, "sizes.json");
  const built = spawnSync(process.execPath, ["esbuild.mjs", "--production", "--sizes", file], { cwd: VSCODE, encoding: "utf8" });
  assert.equal(built.status, 0, built.stderr);
  const sizes = JSON.parse(fs.readFileSync(file, "utf8")) as Record<string, number>;
  assert.deepEqual(Object.keys(sizes).sort(), Object.keys(BUDGETS).sort(), "a budget for each file");
  for (const [name, bytes] of Object.entries(sizes)) {
    t.diagnostic(`${name}: ${bytes} bytes (budget ${BUDGETS[name]})`);
    assert.ok(bytes <= BUDGETS[name], `${name}: ${bytes} bytes, over its budget of ${BUDGETS[name]}`);
  }
});
