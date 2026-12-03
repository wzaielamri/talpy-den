// Whether the page's theme is a light one (webview/util/lightTheme.ts), followed as the body's classes change (VS
// Code's theme, or the app's, switched live: Task 23), so a command's output already on screen in Talpy Chat takes the
// other palette (chat/ItemRow.tsx CommandOutput, a row of the conversation). On a stand-in body and MutationObserver: one observer for the page,
// on the body's class alone; a change told once, and only when it goes from light to dark or back.

import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as path from "node:path";
import { test } from "node:test";

const classes = new Set(["vscode-dark"]);
const observers: { changed: () => void; target: unknown; options: unknown }[] = [];
(globalThis as { document?: unknown }).document = { body: { classList: { contains: (name: string) => classes.has(name) } } };
(globalThis as { MutationObserver?: unknown }).MutationObserver = class {
  constructor(private readonly changed: () => void) {}
  observe(target: unknown, options: unknown) {
    observers.push({ changed: this.changed, target, options });
  }
};

test("the page's light or dark is followed as its body's classes change, told once a change", async () => {
  const { lightTheme } = await import("../webview/util/lightTheme");
  const store = lightTheme();
  assert.equal(store.get(), false, "vscode-dark");
  assert.equal(lightTheme(), store, "one store");
  assert.equal(observers.length, 1, "one observer for the page");
  assert.deepEqual(observers[0].options, { attributes: true, attributeFilter: ["class"] });
  let told = 0;
  store.subscribe(() => void told++);
  const set = (...names: string[]) => {
    classes.clear();
    for (const name of names) classes.add(name);
    observers[0].changed();
  };
  set("vscode-light");
  assert.deepEqual([store.get(), told], [true, 1], "to light");
  set("vscode-light", "vscode-reduce-motion");
  assert.equal(told, 1, "another class: nothing told");
  set("vscode-high-contrast");
  assert.deepEqual([store.get(), told], [false, 2], "high contrast: a dark one");
  set("vscode-high-contrast-light", "vscode-high-contrast");
  assert.deepEqual([store.get(), told], [true, 3], "light high contrast: a light one");
});

// (Talpy Chat's command output takes it, not the body's class as it's drawn)
test("a command's output in Talpy Chat draws with the followed light or dark", () => {
  const view = fs.readFileSync(path.join(__dirname, "..", "..", "webview", "chat", "ItemRow.tsx"), "utf8");
  const output = /function CommandOutput\([^]*?\n\}\n/.exec(view)?.[0];
  assert.ok(output, "CommandOutput");
  assert.match(output, /const light = useLightTheme\(\);/);
  assert.doesNotMatch(output, /document\.body\.classList/);
});
