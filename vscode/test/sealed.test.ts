// What anyone may have made, drawn in a sealed frame in Talpy Chat (webview/sealed/): what's taken of what a frame says, a
// frame's page, and its script as VS Code's pages get it. The frame itself, and that what runs in it reaches nothing, in a
// real window: app/test/sealed.test.ts.

import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import * as fs from "node:fs";
import * as path from "node:path";
import { test } from "node:test";
import { written } from "../webview/sealed/make";
import { heard, SAYS } from "../webview/sealed/sheets";

const VSCODE = path.resolve(__dirname, "..", "..");

test("of what a frame says only its messages count, each as long as it is and its numbers in their ranges", () => {
  const messages: [number[], object][] = [[[SAYS.ready], { is: "ready" }], [[SAYS.drawn], { is: "drawn" }], [[SAYS.cant], { is: "cant" }], [[SAYS.here], { is: "here" }],
    [[SAYS.picture, 300, 150.5, 1], { is: "picture", width: 300, height: 150.5, moves: 1 }]];
  for (const [m, is] of messages) {
    assert.deepEqual(heard(m), is);
    // (one number more or less, or anything but a number in the place of one)
    for (const odd of [[...m, 0], [...m, undefined], m.slice(0, -1), { ...m, length: m.length }, m.join(), new Float64Array(m)]) assert.equal(heard(odd), null, JSON.stringify(odd));
    for (let i = 0; i < m.length; i++) for (const other of ["1", "<img src=x>", null, {}, [m[i]], NaN, Infinity, -1, 1e9]) assert.equal(heard(m.map((n, j) => (j === i ? other : n))), null, `${m} with ${JSON.stringify(other)} in place ${i}`);
  }
  for (const odd of [[8, 0, 1, 0], [8, 1, 0, 0], [8, 1, 1, 2], [0], [2], [9], [1.5], [], null, undefined, 1, "ready", {}, { type: "answer", allow: true }]) assert.equal(heard(odd), null, JSON.stringify(odd));
});

test("a frame's page: its own policies, nothing allowed but its script and a picture that's data", () => {
  const policy = (text: string) => `<meta http-equiv="Content-Security-Policy" content="${text}">`;
  const page = (policies: string, script: string) => `<!DOCTYPE html><html><head><meta charset="utf-8">${policies}</head><body><img alt=""><canvas width="1" height="1"></canvas>${script}</body></html>`;
  const only = (from: string) => policy(`default-src 'none'; connect-src 'none'; script-src ${from}; worker-src 'none'; img-src data:; form-action 'none'; base-uri 'none'`);
  assert.equal(written({ from: "talpy://ui/frame.js" }), page(only("talpy://ui/frame.js"), '<script src="talpy://ui/frame.js"></script>'));
  assert.equal(written({ code: "run()", sha256: "aGFzaA==", nonce: "bm9uY2U=" }), page(only("'sha256-aGFzaA=='") + policy("script-src 'unsafe-inline'"), '<script nonce="bm9uY2U=">run()</script>'));
});

// (built by the tests' build's own esbuild.mjs run: dist/frameText.js as the .vsix has it)
const frameText = path.join(VSCODE, "dist", "frameText.js");
test("a frame's script is written into its page as it is: nothing in it ends the script, and its hash is its own", { skip: !fs.existsSync(frameText) }, () => {
  const page: { TALPY_FRAME?: { code: string; sha256: string } } = {};
  new Function("self", fs.readFileSync(frameText, "utf8"))(page);
  const { code, sha256 } = page.TALPY_FRAME!;
  assert.doesNotMatch(code, /<\/script|<!--/i);
  assert.equal(createHash("sha256").update(code).digest("base64"), sha256);
});
