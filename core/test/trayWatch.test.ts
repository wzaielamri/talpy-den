// Whether the desktop has a tray the app's icon shows in (core/src/platform/linux/trayWatch.ts), and what closing the
// dashboard does then (core/src/app/trayHost.ts). A tray is a StatusNotifierItem host, whose watcher owns
// org.kde.StatusNotifierWatcher on the session bus: asked through gdbus (NameHasOwner), and followed through the bus's
// NameOwnerChanged. A gdbus of the test's own is first on PATH (its NameHasOwner answers as the test says; its monitor
// follows a file the test writes the signals into), so nothing here reaches the session bus.

import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { after, test } from "node:test";
import { dashboardCloses, lastWindowCloses, startsHidden } from "../src/app/trayHost";
import { TrayWatch, trayMenuIcons, trayShown, WATCHER } from "../src/platform/linux/trayWatch";
import { sleep, until } from "./support/modes";

const linuxOnly = { skip: process.platform !== "linux" && "the tray is the Linux desktop's" };

const root = fs.mkdtempSync(path.join(os.tmpdir(), "talpy-den-tray-"));
after(() => fs.rmSync(root, { recursive: true, force: true }));

// A gdbus whose NameHasOwner answers what answer holds ("(true,)", "(false,)", anything; "fail": as gdbus does with no
// bus), and whose monitor prints what gdbus monitor prints, then each line written to signals (it ends with its parent)
function fakeGdbus(answer: string): { bin: string; env: NodeJS.ProcessEnv; signals: string; asked: string; answer(a: string): void } {
  const bin = fs.mkdtempSync(path.join(root, "bin-"));
  const signals = path.join(bin, "signals");
  const asked = path.join(bin, "asked");
  const answers = path.join(bin, "answer");
  fs.writeFileSync(signals, "");
  fs.writeFileSync(answers, answer);
  fs.writeFileSync(path.join(bin, "gdbus"), [
    "#!/bin/sh",
    `printf '%s\\n' "$*" >> '${asked}'`,
    'case "$1" in',
    `  call) a=$(cat '${answers}'); [ "$a" = fail ] && { echo 'Error connecting: Could not connect: No such file or directory' >&2; exit 1; }; echo "$a" ;;`,
    "  monitor) echo 'Monitoring signals on object /org/freedesktop/DBus owned by org.freedesktop.DBus'",
    `           exec tail --pid="$PPID" -n +1 -f '${signals}' ;;`,
    "  *) exit 1 ;;",
    "esac",
  ].join("\n") + "\n", { mode: 0o755 });
  return { bin, env: { ...process.env, PATH: `${bin}:${process.env.PATH}` }, signals, asked, answer: (a) => fs.writeFileSync(answers, a) };
}

const ownerChanged = (name: string, from: string, to: string) =>
  `/org/freedesktop/DBus: org.freedesktop.DBus.NameOwnerChanged ('${name}', '${from}', '${to}')\n`;

const HAS_OWNER = `call --session --dest org.freedesktop.DBus --object-path /org/freedesktop/DBus --method org.freedesktop.DBus.NameHasOwner ${WATCHER}`;

test("a tray is shown when the watcher's name has an owner; no bus, no gdbus or an odd answer: none", linuxOnly, async () => {
  const g = fakeGdbus("(true,)");
  assert.equal(await trayShown(g.env), true);
  g.answer("(false,)");
  assert.equal(await trayShown(g.env), false);
  g.answer("fail");
  assert.equal(await trayShown(g.env), false, "the bus check failing: no tray");
  g.answer("yes");
  assert.equal(await trayShown(g.env), false, "an answer that isn't one");
  assert.equal(await trayShown({ ...process.env, PATH: fs.mkdtempSync(path.join(root, "empty-")) }), false, "no gdbus");
  assert.deepEqual(fs.readFileSync(g.asked, "utf8").split("\n").filter(Boolean), [HAS_OWNER, HAS_OWNER, HAS_OWNER, HAS_OWNER]);
});

// Closing the dashboard: hidden while a tray shows the app's icon (it comes back from there, and Quit is there); with
// none, it closes (a second start makes it again), the other windows staying, and the app quits when its last window
// closes, as there'd be nothing to quit it from otherwise
test("closing the dashboard hides it with a tray and closes it without one; the last window closed quits the app only without one", linuxOnly, async () => {
  const g = fakeGdbus("(true,)");
  assert.deepEqual([await dashboardCloses(g.env), await lastWindowCloses(g.env)], ["hide", "stay"]);
  g.answer("(false,)");
  assert.deepEqual([await dashboardCloses(g.env), await lastWindowCloses(g.env)], ["close", "quit"]);
  g.answer("fail");
  assert.deepEqual([await dashboardCloses(g.env), await lastWindowCloses(g.env)], ["close", "quit"], "the check failing: no tray");
});

// Started with --hidden (the autostart entry's, core/src/app/firstStart.ts): no window only while the desktop has a
// tray for the app's icon; with none, the dashboard shows as at a plain start (an app with no window and no icon would
// run unseen). A plain start doesn't ask the bus
test("--hidden starts the app with no window only where the desktop has a tray", linuxOnly, async () => {
  const g = fakeGdbus("(true,)");
  const app = "/opt/talpy-den/talpy-den";
  assert.equal(await startsHidden([app, "--hidden"], g.env), true);
  assert.equal(fs.existsSync(g.asked), true, "the bus asked");
  fs.rmSync(g.asked);
  assert.equal(await startsHidden([app], g.env), false, "a plain start");
  assert.equal(fs.existsSync(g.asked), false, "and the bus not asked");
  g.answer("(false,)");
  assert.equal(await startsHidden([app, "--hidden"], g.env), false, "no tray: the dashboard shows");
  g.answer("fail");
  assert.equal(await startsHidden([app, "--hidden"], g.env), false, "the check failing: as no tray");
  assert.equal(await startsHidden([app, "--hidden"], { ...process.env, PATH: fs.mkdtempSync(path.join(root, "empty-")) }), false, "no gdbus");
});

test("the watcher followed: asked once, then its owner's changes", linuxOnly, async () => {
  const g = fakeGdbus("(false,)");
  const logs: string[] = [];
  const told: boolean[] = [];
  const watch = new TrayWatch((m) => void logs.push(m), g.env);
  watch.onDidChange((shown) => void told.push(shown));
  try {
    assert.equal(watch.shown, false);
    assert.ok(await until(() => fs.existsSync(g.asked) && fs.readFileSync(g.asked, "utf8").includes("call "), 10000), "asked");
    await sleep(200);
    assert.deepEqual(told, [], "none at start: nothing told");
    fs.appendFileSync(g.signals, ownerChanged("org.example.Other", "", ":1.7")); // (another name: nothing)
    fs.appendFileSync(g.signals, ownerChanged(WATCHER, "", ":1.42"));
    assert.ok(await until(() => watch.shown, 10000), "the watcher came");
    fs.appendFileSync(g.signals, ownerChanged(WATCHER, ":1.42", ""));
    assert.ok(await until(() => !watch.shown, 10000), "and went");
    fs.appendFileSync(g.signals, ownerChanged(WATCHER, "", ":1.50"));
    assert.ok(await until(() => watch.shown, 10000), "and came again");
    assert.deepEqual(told, [true, false, true]);
    assert.deepEqual(fs.readFileSync(g.asked, "utf8").split("\n").filter(Boolean).sort(), [
      HAS_OWNER,
      "monitor --session --dest org.freedesktop.DBus --object-path /org/freedesktop/DBus",
    ]);
    assert.deepEqual(logs, []);
  } finally {
    watch.dispose();
  }
  fs.appendFileSync(g.signals, ownerChanged(WATCHER, ":1.50", ""));
  await sleep(300);
  assert.equal(watch.shown, true, "disposed: no longer followed");
});

// The other names' owners it hears change (KWin's: the app's KWin script follows it, windowPlaces.ts), from the same
// monitor; never a connection's own name (":1.42"), nor the watcher's
test("the other well-known names' new owners are told", linuxOnly, async () => {
  const g = fakeGdbus("(false,)");
  const owners: { name: string; owner: string }[] = [];
  const watch = new TrayWatch(() => undefined, g.env);
  watch.onDidChangeOwner((change) => void owners.push(change));
  try {
    assert.ok(await until(() => fs.existsSync(g.asked) && fs.readFileSync(g.asked, "utf8").includes("monitor "), 10000));
    fs.appendFileSync(g.signals, ownerChanged(":1.42", "", ":1.42"));
    fs.appendFileSync(g.signals, ownerChanged(WATCHER, "", ":1.43"));
    fs.appendFileSync(g.signals, ownerChanged("org.kde.KWin", ":1.5", ""));
    fs.appendFileSync(g.signals, ownerChanged("org.kde.KWin", "", ":1.77"));
    assert.ok(await until(() => owners.length === 2, 10000));
    await sleep(200);
    assert.deepEqual(owners, [{ name: "org.kde.KWin", owner: "" }, { name: "org.kde.KWin", owner: ":1.77" }]);
    assert.equal(watch.shown, true);
    assert.equal(fs.readFileSync(g.asked, "utf8").split("\n").filter((l) => l.startsWith("monitor")).length, 1, "one monitor");
  } finally {
    watch.dispose();
  }
});

test("a watcher there at start: shown", linuxOnly, async () => {
  const g = fakeGdbus("(true,)");
  const told: boolean[] = [];
  const watch = new TrayWatch(() => undefined, g.env);
  watch.onDidChange((shown) => void told.push(shown));
  try {
    assert.ok(await until(() => watch.shown, 10000));
    assert.deepEqual(told, [true]);
  } finally {
    watch.dispose();
  }
});

test("no gdbus: no tray, said once", linuxOnly, async () => {
  const logs: string[] = [];
  const watch = new TrayWatch((m) => void logs.push(m), { ...process.env, PATH: fs.mkdtempSync(path.join(root, "empty-")) });
  try {
    assert.ok(await until(() => logs.length > 0, 5000), "said");
    await sleep(300);
    assert.deepEqual(logs, ["The desktop's tray isn't followed (no gdbus): one that comes after the app started gets no icon"]);
    assert.equal(watch.shown, false);
  } finally {
    watch.dispose();
  }
});

// Plasma's panel draws the icon of a menu item; GNOME's AppIndicator and the others' don't
test("trayMenuIcons: KDE draws them, GNOME and others don't", () => {
  const icons = (desktop?: string) => trayMenuIcons(desktop === undefined ? {} : { XDG_CURRENT_DESKTOP: desktop });
  assert.deepEqual([icons("KDE"), icons("GNOME"), icons("ubuntu:GNOME"), icons(undefined), icons("")], [true, false, false, false, false]);
  assert.equal(icons("kde"), true, "any case");
  assert.equal(icons("KDE:Plasma"), true);
});
