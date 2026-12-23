// What Talpy Den reads and writes below ~/.cache (core/src/cacheFile.ts), where another program may have put a link, a
// pipe or a huge file under one of its names: nothing is read or written through one, waited for or read whole
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { after, test } from "node:test";
import { AwayWatch } from "../src/away";
import { readBytes, readNote, readPlain, writeOver } from "../src/cacheFile";
import { Notifier } from "../src/notify";
import { FakeHost } from "./fakeHost";

const root = fs.mkdtempSync(path.join(os.tmpdir(), "talpy-den-cache-file-"));
after(() => fs.rmSync(root, { recursive: true, force: true }));
let made = 0;
const folder = () => {
  const dir = path.join(root, String(made++), "talpy-den");
  fs.mkdirSync(dir, { recursive: true });
  return dir;
};
const fifo = (file: string) => assert.equal(spawnSync("mkfifo", [file]).status, 0);

test("only a plain file of a bounded size is read: no link, no pipe, no device, nothing bigger", async () => {
  const dir = folder();
  const at = (name: string) => path.join(dir, name);
  fs.writeFileSync(at("plain"), "Grüße");
  fs.symlinkSync(at("plain"), at("link"));
  fs.symlinkSync("/dev/zero", at("device"));
  fifo(at("pipe"));
  fs.mkdirSync(at("folder"));
  assert.equal(readPlain(at("plain"), 7), "Grüße", "as long as it may be");
  assert.equal((await readBytes(at("plain"), 7))?.toString(), "Grüße");
  assert.equal(readPlain(at("plain"), 6), null, "a byte too many");
  assert.equal(await readBytes(at("plain"), 6), null);
  for (const name of ["link", "device", "pipe", "folder", "none"]) {
    assert.equal(readPlain(at(name), 1000), null, name);
    assert.equal(await readBytes(at(name), 1000), null, name);
    assert.throws(() => readNote(at(name)), name);
  }
});

test("a file is written whole over what's there, never through a link under its name", () => {
  const dir = folder();
  const mine = path.join(dir, "mine"), file = path.join(dir, "note.json");
  fs.writeFileSync(mine, "mine");
  fs.symlinkSync(mine, file);
  writeOver(file, "{}");
  assert.equal(fs.readFileSync(mine, "utf8"), "mine");
  assert.ok(fs.lstatSync(file).isFile());
  assert.equal(fs.statSync(file).mode & 0o777, 0o600);
  assert.equal(fs.readFileSync(file, "utf8"), "{}");
  fs.rmSync(file);
  fs.mkdirSync(path.join(file, "full"), { recursive: true });
  assert.throws(() => writeOver(file, "{}"));
  assert.deepEqual(fs.readdirSync(dir).sort(), ["mine", "note.json"], "nothing left aside");
});

test("a window's mark of use never goes to the file a link in its place names, nor is one read through it", () => {
  const dir = folder();
  const mark = path.join(dir, "vscode-active.json"), mine = path.join(dir, "mine");
  const fake = new FakeHost();
  fake.environment.variables.XDG_CACHE_HOME = path.dirname(dir);
  fs.writeFileSync(mine, JSON.stringify({ pid: 1, at: Date.now() }));
  fs.symlinkSync(mine, mark);
  const before = fs.readFileSync(mine, "utf8");
  const watch = new AwayWatch(fake, () => undefined);
  watch.tracker.leave(1);
  assert.equal(watch.holding(Date.now(), 1000), true, "away since then, whatever the link says");
  watch.dispose();
  fake.setActive(true);
  new AwayWatch(fake, () => undefined).dispose();
  assert.equal(fs.readFileSync(mine, "utf8"), before);
  assert.equal(JSON.parse(fs.readFileSync(mark, "utf8")).pid, process.pid, "its own file, there now");
});

test("a pipe in the place of the notes on who notifies stops no window", () => {
  const dir = folder();
  const lead = path.join(dir, "vscode-notify.json");
  const fake = new FakeHost();
  fake.environment.variables.XDG_CACHE_HOME = path.dirname(dir);
  const notifier = new Notifier(fake, { sound() {} } as never, () => undefined);
  fifo(lead);
  fifo(path.join(dir, "app-notify.json"));
  assert.equal(notifier.isLeader(), true);
  assert.equal(JSON.parse(fs.readFileSync(lead, "utf8")).pid, process.pid);
  notifier.dispose();
});
