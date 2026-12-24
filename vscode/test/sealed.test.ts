// What anyone may have made, drawn in a sealed frame in Talpy Chat (webview/sealed/): where a PDF's pages go, what's
// taken of what a frame says, a frame's page, and its script as VS Code's pages get it. The frame itself, and that what
// runs in it reaches nothing, in a real window: app/test/sealed.test.ts.

import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import * as fs from "node:fs";
import * as path from "node:path";
import { test } from "node:test";
import { written } from "../webview/sealed/make";
import { between, heard, PAGES_MAX, SAYS, sheets, type Size } from "../webview/sealed/sheets";

const VSCODE = path.resolve(__dirname, "..", "..");
const A4: Size = [595, 842];

test("a PDF's pages lie under each other, the ground around each, as wide as there's room, to a page's widest; a long one narrower", () => {
  assert.deepEqual(sheets(416, [A4, [842, 595]]), {
    at: [{ left: 8, top: 8, width: 400, height: 566 }, { left: 8, top: 582, width: 400, height: 283 }], height: 873 });
  assert.deepEqual(sheets(1000, [A4]).at[0], { left: 100, top: 8, width: 800, height: 1132 });
  // (a strip, a line: never nothing, never without end)
  assert.deepEqual(sheets(416, [[1, 14400], [14400, 0.01]]).at.map((s) => [s.width, s.height]), [[1, 14400], [400, 1]]);
  assert.deepEqual(sheets(416, [[100, 5000]]).at[0], { left: 168, top: 8, width: 80, height: 4000 });
  assert.deepEqual(sheets(0, []), { at: [], height: 0 });
});

test("the pages between two heights, never none", () => {
  const { at } = sheets(416, Array.from({ length: 5 }, () => A4));   // (574 apart)
  assert.deepEqual([between(at, -300, 200), between(at, 300, 1300), between(at, 576, 580), between(at, 9000, 9900)], [[0, 0], [0, 2], [1, 1], [4, 4]]);
});

test("of what a frame says only its messages count, each as long as it is and its numbers in their ranges", () => {
  const messages: [number[], object][] = [
    [[SAYS.ready], { is: "ready" }], [[SAYS.pages, 2000], { is: "pages", count: 2000 }], [[SAYS.size, 3, 595.3, 842], { is: "size", page: 3, width: 595.3, height: 842 }],
    [[SAYS.drawn, PAGES_MAX - 1, 760, 1], { is: "drawn", page: PAGES_MAX - 1, width: 760, lacks: 1 }], [[SAYS.cant, 1], { is: "cant", why: 1 }], [[SAYS.cant, 2], { is: "cant", why: 2 }],
    [[SAYS.stopped, 0], { is: "stopped", why: 0 }], [[SAYS.here], { is: "here" }], [[SAYS.picture, 300, 150.5, 1], { is: "picture", width: 300, height: 150.5, moves: 1 }]];
  for (const [m, is] of messages) {
    assert.deepEqual(heard(m), is);
    // (one number more or less, or anything but a number in the place of one)
    for (const odd of [[...m, 0], [...m, undefined], m.slice(0, -1), { ...m, length: m.length }, m.join(), new Float64Array(m)]) assert.equal(heard(odd), null, JSON.stringify(odd));
    for (let i = 0; i < m.length; i++) for (const other of ["1", "<img src=x>", null, {}, [m[i]], NaN, Infinity, -1, 1e9]) assert.equal(heard(m.map((n, j) => (j === i ? other : n))), null, `${m} with ${JSON.stringify(other)} in place ${i}`);
  }
  for (const odd of [[2, 0], [2, 1.5], [3, PAGES_MAX, 1, 1], [3, 0.5, 1, 1], [3, 0, 0, 1], [3, 0, 1, 0], [4, PAGES_MAX, 1, 0], [4, 0, 1.5, 0], [4, 0, 1, 2], [5, 0], [5, 3], [6, 2], [8, 0, 1, 0], [8, 1, 0, 0], [8, 1, 1, 2],
    [0], [9], [1.5], [], null, undefined, 1, "ready", {}, { type: "answer", allow: true }]) assert.equal(heard(odd), null, JSON.stringify(odd));
});

test("a frame's page: its own policies, nothing allowed but its script, and a PDF's worker or an SVG's picture", () => {
  const policy = (text: string) => `<meta http-equiv="Content-Security-Policy" content="${text}">`;
  const page = (policies: string, sheets: string, script: string) => `<!DOCTYPE html><html><head><meta charset="utf-8">${policies}</head><body>${sheets}${script}</body></html>`;
  const canvas = '<canvas width="1" height="1"></canvas>', none = "default-src 'none'; connect-src 'none'; ", ends = "; form-action 'none'; base-uri 'none'";
  const app = { from: "talpy://ui/frame.js" }, code = { code: "run()", sha256: "aGFzaA==", nonce: "bm9uY2U=" };
  assert.equal(written("pdf", app), page(policy(`${none}script-src talpy://ui/frame.js; worker-src blob:${ends}`), canvas.repeat(PAGES_MAX), '<script src="talpy://ui/frame.js"></script>'));
  assert.equal(written("picture", app), page(policy(`${none}script-src talpy://ui/frame.js; worker-src 'none'; img-src data:${ends}`), `<img alt="">${canvas}`, '<script src="talpy://ui/frame.js"></script>'));
  const both = (more: string) => policy(`${none}script-src 'sha256-aGFzaA=='; ${more}${ends}`) + policy("script-src 'unsafe-inline'");
  assert.equal(written("pdf", code), page(both("worker-src blob:"), canvas.repeat(PAGES_MAX), '<script nonce="bm9uY2U=">run()</script>'));
  assert.equal(written("picture", code), page(both("worker-src 'none'; img-src data:"), `<img alt="">${canvas}`, '<script nonce="bm9uY2U=">run()</script>'));
});

// (built by the tests' build's own esbuild.mjs run: dist/frameText.js as the .vsix has it)
const frameText = path.join(VSCODE, "dist", "frameText.js");
test("a frame's script is written into its page as it is: nothing in it ends the script, and its hash is its own", { skip: !fs.existsSync(frameText) }, () => {
  const page: { TALPY_FRAME?: { code: string; sha256: string } } = {};
  new Function("self", fs.readFileSync(frameText, "utf8"))(page);
  const { code, sha256 } = page.TALPY_FRAME!;
  assert.doesNotMatch(code, /<\/script|<!--/i);
  assert.equal(createHash("sha256").update(code).digest("base64"), sha256);
  // (none of pdf.js runs in the frame: that's its worker's)
  assert.ok(code.length < 20_000, `${code.length} characters`);
});

// What draws a PDF comes as the one version that was looked at, without the canvas it has for Node, and its new ones are
// asked after
test("pdf.js: one version, nothing more of its own, and its new ones are heard of", () => {
  const json = (name: string) => JSON.parse(fs.readFileSync(path.join(VSCODE, name), "utf8")) as Record<string, Record<string, any>>;
  const { devDependencies } = json("package.json"), { packages } = json("package-lock.json");
  assert.match(devDependencies["pdfjs-dist"], /^\d+\.\d+\.\d+$/);
  assert.equal(packages["node_modules/pdfjs-dist"].version, devDependencies["pdfjs-dist"]);
  assert.deepEqual(Object.entries(packages).filter(([name]) => name.includes("napi-rs/canvas")).map(([, of]) => of.name), ["pend"], "no canvas for Node");
  assert.match(fs.readFileSync(path.join(VSCODE, "..", ".github", "dependabot.yml"), "utf8"), /directory: \/vscode\n[^#]*dependency-name: pdfjs-dist\n/);
});
