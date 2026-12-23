// The app's Electron data from before 2.0, in ~/.cache: removed once, only it (a link in it or on the way to it never
// followed), and never while an app from before may run on it

import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { after, test } from "node:test";
import { removeOldData } from "../src/main/oldData";

const root = fs.mkdtempSync(path.join(os.tmpdir(), "talpy-den-old-data-"));
after(() => fs.rmSync(root, { recursive: true, force: true }));
let made = 0;

// A home of its own: the old data in its cache, and a folder of yours
function world() {
  const home = path.join(root, `h${++made}`);
  const cache = path.join(home, ".cache", "talpy-den"), old = path.join(cache, "electron"), mine = path.join(home, "Documents");
  fs.mkdirSync(path.join(old, "GPUCache", "a"), { recursive: true });
  fs.mkdirSync(path.join(mine, "electron"), { recursive: true });
  for (const f of [path.join(old, "Preferences"), path.join(old, "GPUCache", "a", "data_0"), path.join(mine, "letter.txt"), path.join(mine, "electron", "notes.txt"), path.join(cache, "status.json")])
    fs.writeFileSync(f, "x");
  const yours = () => fs.readdirSync(mine, { recursive: true }).sort();
  return { home, cache, old, mine, yours };
}
const YOURS = ["electron", "electron/notes.txt", "letter.txt"];

test("the old data goes, a link in it alone, never what it leads to; the rest of the cache stays", async () => {
  const w = world();
  fs.symlinkSync(w.mine, path.join(w.old, "GPUCache", "link"));
  fs.symlinkSync(`${os.hostname()}-999999999`, path.join(w.old, "SingletonLock")); // (an app that's over)
  assert.equal(await removeOldData(w.cache), true);
  assert.deepEqual([fs.readdirSync(w.cache), w.yours()], [["status.json"], YOURS]);
  assert.equal(await removeOldData(w.cache), false, "none any more");
});

test("a link in the old folder's place, or in its folder's: nothing removed", async () => {
  const w = world();
  fs.rmSync(w.old, { recursive: true });
  fs.symlinkSync(w.mine, w.old);
  assert.equal(await removeOldData(w.cache), false);
  assert.deepEqual([fs.readlinkSync(w.old), w.yours()], [w.mine, YOURS]);
  fs.rmSync(w.cache, { recursive: true });
  fs.symlinkSync(w.mine, w.cache);
  assert.equal(await removeOldData(w.cache), false);
  assert.deepEqual(w.yours(), YOURS);
});

test("an app from before that runs on it, here or on another computer with the same home: left", async () => {
  for (const lock of [`${os.hostname()}-${process.pid}`, "another-computer-12"]) {
    const w = world();
    fs.symlinkSync(lock, path.join(w.old, "SingletonLock"));
    assert.equal(await removeOldData(w.cache), false);
    assert.ok(fs.existsSync(path.join(w.old, "GPUCache", "a", "data_0")));
  }
});
