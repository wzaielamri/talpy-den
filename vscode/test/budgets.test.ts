// The .vsix's bundles, each within its budget: its size as esbuild.mjs --production --sizes says it (the files it would
// write, nothing written), measured with every agent one way in all of it, plus 10 %; dist/extension.js, which every window
// loads with Claude Code alone, plus 3 %. The agents' code is a file of its own (dist/extension-agents.js, loaded when
// a window first uses an agent: core/build/agentsSplit.mjs, whose build stops at any of it in dist/extension.js). For
// comparison, 1.32.0's .vsix was 1,241,089 bytes, its dist/extension.js 483,340 and its pages' dist/webview.js 793,213
// and dist/chat.js 344,198. A file with no budget here fails too: give it one.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { before, test } from "node:test";

const VSCODE = path.resolve(__dirname, "..", "..");
const BUDGETS: Record<string, number> = {
  "dist/extension.js": 594_900, // (577,583)
  "dist/extension-agents.js": 602_500, // (547,680)
  "dist/webview.js": 972_500, // (884,047)
  "dist/chat.js": 458_800, // (417,130)
  "dist/frameText.js": 8_100, // (7,474: a script a page loads only as an SVG is unfolded)
  "dist/doc.js": 32_500, // (29,576)
  "dist/newChat.js": 86_000, // (78,219)
  "dist/webview-style.css": 183_700, // (167,025)
};

const sizes: Record<string, number> = {};
before(() => {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), "talpy-den-budgets-"));
  const file = path.join(temp, "sizes.json");
  const built = spawnSync(process.execPath, ["esbuild.mjs", "--production", "--sizes", file], { cwd: VSCODE, encoding: "utf8" });
  if (!built.status) Object.assign(sizes, JSON.parse(fs.readFileSync(file, "utf8")));
  fs.rmSync(temp, { recursive: true, force: true });
  assert.equal(built.status, 0, built.stderr);
}, { timeout: 120000 });

test("each of the .vsix's bundles has a budget", () => assert.deepEqual(Object.keys(sizes).sort(), Object.keys(BUDGETS).sort()));

// (each a test of its own: one that's over hides no other)
for (const [name, budget] of Object.entries(BUDGETS)) test(`${name} stays within its budget`, (t) => {
  t.diagnostic(`${name}: ${sizes[name]} bytes (budget ${budget})`);
  assert.ok(sizes[name] <= budget, `${name}: ${sizes[name]} bytes, over its budget of ${budget}`);
});

// The .vsix as a whole, as `npm run package` packs it (esbuild.mjs --production --stage lays its files out in a folder
// of the test's own, vsce packs them there with the script's own options), within its budget: its size measured
// then, plus 10 %. For comparison, 1.32.0's was 1,241,089 bytes
const VSIX_BUDGET = 1_854_200; // (1,685,640)

test("the .vsix stays within its budget", { timeout: 180000 }, (t) => {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), "talpy-den-vsix-"));
  t.after(() => fs.rmSync(temp, { recursive: true, force: true }));
  const stage = path.join(temp, "extension");
  const staged = spawnSync(process.execPath, ["esbuild.mjs", "--production", "--stage", stage], { cwd: VSCODE, encoding: "utf8" });
  assert.equal(staged.status, 0, staged.stderr);
  // (VS Code draws no PDF: pdf.js is in the app's pages alone)
  assert.doesNotMatch(fs.readFileSync(path.join(stage, "THIRD-PARTY-NOTICES.txt"), "utf8"), /pdf\.?js/i);
  const script = (JSON.parse(fs.readFileSync(path.join(VSCODE, "package.json"), "utf8")) as { scripts: Record<string, string> }).scripts.package;
  const options = script.slice(script.indexOf("vsce package") + "vsce package".length).trim().split(/\s+/);
  const vsix = path.join(temp, "talpy-den.vsix");
  const packed = spawnSync(process.execPath, [path.join(VSCODE, "node_modules", "@vscode", "vsce", "vsce"), "package", ...options, "-o", vsix],
                           { cwd: stage, encoding: "utf8" });
  assert.equal(packed.status, 0, packed.stderr + packed.stdout);
  const bytes = fs.statSync(vsix).size;
  t.diagnostic(`the .vsix: ${bytes} bytes (budget ${VSIX_BUDGET})`);
  assert.ok(bytes <= VSIX_BUDGET, `the .vsix: ${bytes} bytes, over its budget of ${VSIX_BUDGET}`);
});
