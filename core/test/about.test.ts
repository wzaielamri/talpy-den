// About Talpy Den (core/src/app/about.ts): VS Code's Help → About, the app's: its version and what it runs on, Copy
// puts them on the clipboard, OK closes it.

import assert from "node:assert/strict";
import { test } from "node:test";
import { aboutDetail, showAbout } from "../src/app/about";

const FACTS = { electron: "39.2.7", chromium: "142.0.7444.235", node: "22.21.1", os: "Linux x64 7.3.6-300.fc45.x86_64" };

test("About's lines: the version, the commit, the core's build, and what it runs on, as VS Code's About lists them", () => {
  assert.equal(aboutDetail("1.27.0+0123456789ab", FACTS, "21614cf4a1b2"), [
    "Version: 1.27.0", "Commit: 21614cf4a1b2", "Core build: 0123456789ab", "Electron: 39.2.7", "Chromium: 142.0.7444.235",
    "Node.js: 22.21.1", "OS: Linux x64 7.3.6-300.fc45.x86_64"].join("\n"));
  // (the core's build is a hash over what the core runs only: the commit tells two builds of the app apart; a build
  // that didn't know it leaves it out)
  assert.equal(aboutDetail("1.27.0+0123456789ab", { os: "Linux x64 7" }), "Version: 1.27.0\nCore build: 0123456789ab\nOS: Linux x64 7");
  // (a build from a checkout that names none: its version alone; facts it lacks left out)
  assert.equal(aboutDetail("dev", { os: "Linux x64 7" }), "Version: dev\nOS: Linux x64 7");
});

test("About is a modal message, Copy putting its lines on the clipboard and OK closing it", async () => {
  const shown: unknown[][] = [];
  const copied: string[] = [];
  let pick = 0;
  const host = {
    message: async (...args: unknown[]) => {
      shown.push(args);
      return args[3 + pick] as never;
    },
    clipboard: { read: async () => "", write: async (text: string) => void copied.push(text) },
  };
  await showAbout(host as never, FACTS, "1.27.0+0123456789ab");
  const [level, text, options, copy, ok] = shown[0];
  assert.deepEqual([level, text, options, copy, ok], ["info", "Talpy Den", { modal: true, detail: aboutDetail("1.27.0+0123456789ab", FACTS) },
    { title: "Copy" }, { title: "OK", isCloseAffordance: true }]);
  assert.deepEqual(copied, [aboutDetail("1.27.0+0123456789ab", FACTS)]);
  pick = 1;
  await showAbout(host as never, FACTS, "1.27.0+0123456789ab");
  assert.equal(copied.length, 1, "OK copies nothing");
});
