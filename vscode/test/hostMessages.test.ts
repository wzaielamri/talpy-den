// What a page of Talpy Den's takes a message from (webview/util/hostMessages.ts): its host alone, on every page

import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as path from "node:path";
import { test } from "node:test";
import { fromHost, onHostMessage } from "../webview/util/hostMessages";

test("a page takes messages of its own origin, or from its own window (the app's preload), and no others", () => {
  const was = (globalThis as { window?: unknown }).window;
  const around = {}, other = {}, page = "vscode-webview://0abc", other0 = "vscode-webview://0def";
  const listeners = new Set<(e: unknown) => void>();
  // (VS Code sets a webview's window.parent to the webview itself: what its host posts comes from another window)
  const win = { parent: undefined as unknown, origin: page, addEventListener: (_: string, fn: (e: unknown) => void) => listeners.add(fn), removeEventListener: (_: string, fn: (e: unknown) => void) => listeners.delete(fn) };
  win.parent = win;
  (globalThis as { window?: unknown }).window = win;
  try {
    const from = (source: unknown, origin: string) => fromHost({ source, origin } as MessageEvent);
    assert.deepEqual([from(around, page), from(other, other0), from(other, "null"), from(null, ""), from(win, page)], [true, false, false, false, true]);
    win.origin = "null"; // (a page with no origin of its own: a frame with none isn't its host)
    assert.deepEqual([from(other, "null"), from(win, "null")], [false, true]);
    win.origin = page;
    const heard: unknown[] = [];
    const deaf = onHostMessage((m) => heard.push(m));
    const say = (source: unknown, origin: string, data: unknown) => listeners.forEach((fn) => fn({ source, origin, data }));
    say(other, other0, "another extension's page");
    say(around, page, "the host");
    deaf();
    say(around, page, "later");
    assert.deepEqual([heard, listeners.size], [["the host"], 0]);
  } finally {
    (globalThis as { window?: unknown }).window = was;
  }
});

// (but for a sealed frame, sealed/: ownFrame.ts, whose page isn't Talpy Den's, takes a port from the page around it alone,
// and make.ts is told by the other end of that; its worker, draw.ts and ownWorker.ts, by the frame that started it)
test("no page listens for messages but through it", () => {
  const root = path.join(__dirname, "..", "..", "webview");
  const alone = fs.readdirSync(root, { recursive: true, encoding: "utf8" }).filter((f) => /\.(tsx?|mjs|js)$/.test(f))
    .filter((f) => /addEventListener\(\s*["'`]message["'`]|\bonmessage\b/.test(fs.readFileSync(path.join(root, f), "utf8")));
  assert.deepEqual(alone.sort(), [...["draw.ts", "make.ts", "ownFrame.ts", "ownWorker.ts"].map((f) => path.join("sealed", f)), path.join("util", "hostMessages.ts")]);
});
