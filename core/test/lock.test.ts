// Whether the screen is locked (core/src/platform/linux/lock.ts), as the core tells its pages: asked once, then
// followed through org.freedesktop.ScreenSaver's ActiveChanged, through gdbus. A gdbus of the test's own is first
// on PATH (its GetActive answers locked; its monitor follows a file the test writes the signals into), so nothing
// here reaches the session bus.

import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { after, test } from "node:test";
import { LockWatch } from "../src/platform/linux/lock";
import { sleep, until } from "./support/modes";

const linuxOnly = { skip: process.platform !== "linux" && "the lock is the Linux desktop's" };

const root = fs.mkdtempSync(path.join(os.tmpdir(), "talpy-den-lock-"));
after(() => fs.rmSync(root, { recursive: true, force: true }));

// A gdbus whose GetActive answers active (locked), and whose monitor prints what gdbus monitor prints, then each
// line written to signals (it ends with its parent)
function fakeGdbus(): { bin: string; signals: string; asked: string } {
  const bin = fs.mkdtempSync(path.join(root, "bin-"));
  const signals = path.join(bin, "signals");
  const asked = path.join(bin, "asked");
  fs.writeFileSync(signals, "");
  fs.writeFileSync(path.join(bin, "gdbus"), [
    "#!/bin/sh",
    `printf '%s\\n' "$*" >> '${asked}'`,
    'case "$1" in',
    '  call) echo "(true,)" ;;',
    "  monitor) echo 'Monitoring signals on object /ScreenSaver owned by org.freedesktop.ScreenSaver'",
    "           echo 'The name org.freedesktop.ScreenSaver is owned by :1.42'",
    `           exec tail --pid="$PPID" -n +1 -f '${signals}' ;;`,
    "  *) exit 1 ;;",
    "esac",
  ].join("\n") + "\n", { mode: 0o755 });
  return { bin, signals, asked };
}

const activeChanged = (active: boolean) => `/ScreenSaver: org.freedesktop.ScreenSaver.ActiveChanged (${active},)\n`;

// (made with only bin on PATH; PATH as it was after)
function watchWith(bin: string, log: (m: string) => void): LockWatch {
  const was = process.env.PATH;
  process.env.PATH = bin;
  try {
    return new LockWatch(log);
  } finally {
    process.env.PATH = was;
  }
}

test("the state at start, then ActiveChanged true and false: locked follows", linuxOnly, async () => {
  const { bin, signals, asked } = fakeGdbus();
  const logs: string[] = [];
  const told: boolean[] = [];
  const watch = watchWith(`${bin}:${process.env.PATH}`, (m) => void logs.push(m));
  watch.onDidChange((locked) => void told.push(locked));
  try {
    assert.equal(watch.locked, false, "not known yet: not locked");
    assert.ok(await until(() => watch.locked, 10000), "GetActive's answer: locked");
    assert.deepEqual(told, [true]);
    fs.appendFileSync(signals, activeChanged(false));
    assert.ok(await until(() => !watch.locked, 10000), "unlocked");
    fs.appendFileSync(signals, activeChanged(true));
    assert.ok(await until(() => watch.locked, 10000), "locked again");
    fs.appendFileSync(signals, "/ScreenSaver: org.freedesktop.ScreenSaver.WakeUpScreen ()\n"); // (another signal: nothing)
    fs.appendFileSync(signals, activeChanged(false));
    assert.ok(await until(() => !watch.locked, 10000), "and unlocked");
    assert.deepEqual(told, [true, false, true, false]);
    const runs = fs.readFileSync(asked, "utf8").split("\n").filter(Boolean).sort();
    assert.deepEqual(runs, [
      "call --session --dest org.freedesktop.ScreenSaver --object-path /ScreenSaver --method org.freedesktop.ScreenSaver.GetActive",
      "monitor --session --dest org.freedesktop.ScreenSaver --object-path /ScreenSaver",
    ]);
    assert.deepEqual(logs, []);
  } finally {
    watch.dispose();
  }
  fs.appendFileSync(signals, activeChanged(true));
  await sleep(300);
  assert.equal(watch.locked, false, "disposed: no longer followed");
  assert.deepEqual(told, [true, false, true, false]);
});

test("no gdbus: never locked, said once", linuxOnly, async () => {
  const empty = fs.mkdtempSync(path.join(root, "empty-"));
  const logs: string[] = [];
  const told: boolean[] = [];
  const watch = watchWith(empty, (m) => void logs.push(m));
  watch.onDidChange((locked) => void told.push(locked));
  try {
    assert.ok(await until(() => logs.length > 0, 5000), "said");
    await sleep(300); // (the other gdbus that didn't start says nothing more)
    assert.equal(logs.length, 1, logs.join(" | "));
    assert.match(logs[0], /gdbus/);
    assert.equal(watch.locked, false);
    assert.deepEqual(told, []);
  } finally {
    watch.dispose();
  }
});
