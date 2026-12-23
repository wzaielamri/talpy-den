// The desktop's notifications (core/src/platform/linux/notifications.ts): org.freedesktop.Notifications, as the app
// shows a notification while none of its windows has the focus, on the app's own connection to the session bus (a
// FakeBus) or, where there's none to connect to, through gdbus. A gdbus of the test's own is first on PATH: its call
// logs its arguments and answers with an id, and its monitor prints what gdbus monitor prints, then each line a test
// writes into a file it follows. Nothing here reaches the session bus (the test environment's points nowhere) or shows
// anything on the desktop.

import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as path from "node:path";
import { mock, test } from "node:test";
import { Emitter } from "../src/events";
import { type BusMessage, type BusVariant, type SignalMatch, SessionBus, type WireValue } from "../src/platform/linux/dbus";
import { appIcon, DesktopNotifications, gvariantString, type Notice, type NoticeShown } from "../src/platform/linux/notifications";
import { callsOf, closeCalls, closesDone, invoked, notifyCalls, plainKeys, type Stub, stubGdbus } from "./support/gdbusStub";
import { helpers, sleep, testEnvironment, until } from "./support/modes";
import { noDbusDaemon, privateBus } from "./support/privateBus";

const linuxOnly = { skip: process.platform !== "linux" && "the desktop's notifications are Linux's" };

const SIGNALS = "/org/freedesktop/Notifications: org.freedesktop.Notifications";
const closed = (id: number, reason: number) => `${SIGNALS}.NotificationClosed (uint32 ${id}, uint32 ${reason})\n`;

// (open: the Notifier's own Open, a click on the notification itself)
const notice = (o: Partial<Notice> = {}): Notice => ({ summary: "fix-auth", body: "needs your input", actions: ["Allow Once", "Deny", "Open"], open: 2, expireMs: 18000, ...o });
const alive = (pid: number): boolean => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};
const monitorPid = (stub: Stub): number => Number(fs.readFileSync(path.join(stub.bin, "monitor-pid"), "utf8"));
// What a notification answered, waited for (at most 10 s, never a hang: "none" if it didn't come; no timer left
// behind). A short window is only for one that must stay open: while other suites load the machine, an answer can
// take longer than any window
async function awaited(p: Promise<unknown>): Promise<unknown> {
  let answer: { is: unknown } | undefined;
  void p.then((is) => void (answer = { is }));
  return (await until(() => answer !== undefined, 10000)) ? answer!.is : "none";
}
// What the notifications hold: those open (Notify answered), and whether the server's been heard. A test waits for
// these, not for a time, before it moves the mocked clock
const inside = (notes: DesktopNotifications) => notes as unknown as { open: Map<number, { expired: number }>; serverHeard: boolean };
// An open notification's place among the expired ones (0: not open, or not expired): set once Notify answered and its
// expiry was heard, in either order
const expiredOf = (notes: DesktopNotifications, id: number): number => inside(notes).open.get(id)?.expired ?? 0;

// (no session bus to connect to, not said, as SessionBus.connect says it: for a test of what else is said)
const noBus = async () => null;

test("a notification's action comes back as its index", linuxOnly, async () => {
  const stub = stubGdbus();
  const logs: string[] = [];
  const notes = new DesktopNotifications(stub.env, (m) => void logs.push(m), "gdbus", noBus);
  try {
    const answer = notes.show(notice());
    assert.ok(await until(() => notifyCalls(stub).length === 1, 10000), "Notify called");
    assert.deepEqual(stub.calls().map((args) => args[0]), ["monitor", "call"], "the monitor first, then Notify");
    // (the click can come before Notify's answer is read: it still counts)
    fs.appendFileSync(stub.signals, invoked(stub, 7, "1") + closed(7, 2));
    assert.equal(await answer, 1, "Deny");
    assert.deepEqual(logs, []);
  } finally {
    notes.dispose();
  }
});

// The default action (a click on the notification itself): the action the notice says is Talpy Den's own Open (open),
// never one that's only called Open: an agent's option of that name, its words as the agent gives them, is a button
test("the default action is the notice's own Open, never a label's", linuxOnly, async () => {
  const stub = stubGdbus();
  const notes = new DesktopNotifications(stub.env, () => undefined);
  try {
    const answer = notes.show(notice({ actions: ["Reply…", "Open"], open: 1 }));
    assert.ok(await until(() => notifyCalls(stub).length === 1, 10000));
    assert.equal(plainKeys(notifyCalls(stub)[0][13]), "['0', 'Reply…', '1', 'Open', 'default', '']", "Open is also the notification's own click");
    fs.appendFileSync(stub.signals, invoked(stub, 7, "default") + closed(7, 2));
    assert.equal(await answer, 1, "Open");
    // with no own Open, no default action: not even for a button called Open
    const other = notes.show(notice({ actions: ["Show Chats", "Open"], open: undefined }));
    assert.ok(await until(() => notifyCalls(stub).length === 2, 10000));
    assert.equal(plainKeys(notifyCalls(stub)[1][13]), "['0', 'Show Chats', '1', 'Open']");
    fs.appendFileSync(stub.signals, invoked(stub, 8, "default"));
    assert.equal(await awaited(other), null, "a click on it (a server that sends one all the same) answers nothing");
    // a question with an option named Open: the click on the notification is the Notifier's own Open, wherever it is
    const question = notes.show(notice({ actions: ["Open", "Draft", "Other…", "Open"], open: 3 }));
    assert.ok(await until(() => notifyCalls(stub).length === 3, 10000));
    fs.appendFileSync(stub.signals, invoked(stub, 9, "default"));
    assert.equal(await question, 3);
    // an own Open the actions don't have: none
    const beyond = notes.show(notice({ actions: ["Allow Once"], open: 4 }));
    assert.ok(await until(() => notifyCalls(stub).length === 4, 10000));
    assert.equal(plainKeys(notifyCalls(stub)[3][13]), "['0', 'Allow Once']");
    fs.appendFileSync(stub.signals, invoked(stub, 10, "default"));
    assert.equal(await awaited(beyond), null);
  } finally {
    notes.dispose();
  }
});

// Data folders of a test's own (XDG_DATA_HOME, XDG_DATA_DIRS), the app's icon installed in hicolor or not: the
// machine's own /usr/share is never looked in
function dataFolders(icon: boolean): NodeJS.ProcessEnv {
  const root = fs.mkdtempSync(path.join(testEnvironment().root, "data-"));
  const env = { XDG_DATA_HOME: path.join(root, "home"), XDG_DATA_DIRS: [path.join(root, "local"), path.join(root, "usr")].join(":") };
  fs.mkdirSync(path.join(root, "usr", "icons", "hicolor", "48x48", "apps"), { recursive: true });
  if (icon) {
    fs.mkdirSync(path.join(root, "usr", "icons", "hicolor", "256x256", "apps"), { recursive: true });
    fs.writeFileSync(path.join(root, "usr", "icons", "hicolor", "256x256", "apps", "talpy-den.png"), "");
  }
  return env;
}

// The icon is the app's by the name it's installed under in hicolor (talpy-den, as the rpm has it); where no icon has
// that name (the app run from a checkout, no rpm installed), none: a name no icon has shows a blank page (as the
// app's id once did, which no icon is named)
test("the notification's icon is the app's installed one, or none", linuxOnly, async () => {
  assert.equal(await appIcon(dataFolders(true)), "talpy-den");
  assert.equal(await appIcon(dataFolders(false)), "");
  // in the user's own data folder (a local install) too
  const local = dataFolders(false);
  fs.mkdirSync(path.join(local.XDG_DATA_HOME!, "icons", "hicolor", "scalable", "apps"), { recursive: true });
  fs.writeFileSync(path.join(local.XDG_DATA_HOME!, "icons", "hicolor", "scalable", "apps", "talpy-den.svg"), "");
  assert.equal(await appIcon(local), "talpy-den");
  // none: Notify's icon is empty, its desktop entry named all the same
  const stub = stubGdbus();
  const notes = new DesktopNotifications({ ...stub.env, ...dataFolders(false) }, () => undefined);
  try {
    const answer = notes.show(notice({}));
    assert.ok(await until(() => notifyCalls(stub).length === 1, 10000));
    assert.deepEqual(notifyCalls(stub)[0].slice(10, 11), ["''"]);
    assert.match(notifyCalls(stub)[0][14], /'desktop-entry': <'org\.wzaielamri\.talpyden\.app'>/);
    fs.appendFileSync(stub.signals, closed(7, 2));
    assert.equal(await answer, null);
  } finally {
    notes.dispose();
  }
});

test("the body is escaped and the strings quoted for gdbus", linuxOnly, async () => {
  assert.equal(gvariantString("it's <b>\\x"), "'it\\'s <b>\\\\x'");
  const stub = stubGdbus();
  const notes = new DesktopNotifications({ ...stub.env, ...dataFolders(true) }, () => undefined);
  try {
    const answer = notes.show({ summary: "it's <b>\\x", body: "it's <b>\\x & more", actions: [], expireMs: 15000 });
    assert.ok(await until(() => notifyCalls(stub).length === 1, 10000));
    assert.deepEqual(notifyCalls(stub)[0], [
      "call", "--session", "--dest", "org.freedesktop.Notifications", "--object-path", "/org/freedesktop/Notifications",
      "--method", "org.freedesktop.Notifications.Notify",
      "'Talpy Den'", "uint32 0", "'talpy-den'", // (the app's icon, as the rpm installs it)
      "'it\\'s <b>\\\\x'", // (the summary is plain text)
      "'it\\'s &lt;b&gt;\\\\x &amp; more'", // (the body is markup)
      "@as []",
      "{'desktop-entry': <'org.wzaielamri.talpyden.app'>, 'urgency': <byte 1>}", // (normal, as the widget's: never over Do Not Disturb)
      "int32 15000",
    ]);
    fs.appendFileSync(stub.signals, closed(7, 2));
    assert.equal(await answer, null);
    // one that stays till it's answered (an error with actions: sticky): no expiry, the same urgency
    const sticky = notes.show(notice({ expireMs: 0 }));
    assert.ok(await until(() => notifyCalls(stub).length === 2, 10000));
    assert.deepEqual(notifyCalls(stub)[1].slice(14), ["{'desktop-entry': <'org.wzaielamri.talpyden.app'>, 'urgency': <byte 1>}", "int32 0"]);
    fs.appendFileSync(stub.signals, closed(8, 2));
    await sticky;
  } finally {
    notes.dispose();
  }
});

// A NUL in a chat's name or a command: no program's argument can hold one (gdbus never
// ran: show() threw), nor a D-Bus string (the app's own connection refused it). Control characters show as spaces, as
// the phone's texts have them (phone.ts plain), but a new line (which this gdbus's log can't hold: not tried here)
test("control characters in a notification's words show as spaces, and it shows", linuxOnly, async () => {
  const stub = stubGdbus();
  const notes = new DesktopNotifications({ ...stub.env, ...dataFolders(true) }, () => undefined);
  try {
    const answer = notes.show({ summary: "fix\0parser\x1b[31m", body: "rm\0-rf\tbuild\rnext\u009bline", actions: ["Allow\0once", "Deny\x07"], expireMs: 0 });
    assert.ok(await until(() => notifyCalls(stub).length === 1, 10000), "shown");
    assert.deepEqual(notifyCalls(stub)[0].slice(11, 14).map(plainKeys), ["'fix parser [31m'", "'rm -rf build next line'", "['0', 'Allow once', '1', 'Deny ']"]);
    fs.appendFileSync(stub.signals, invoked(stub, 7, "0"));
    assert.equal(await answer, 0);
  } finally {
    notes.dispose();
  }
});

// Expired isn't dismissed: it stays open, as VS Code's toast goes into its notification
// centre, and its action still answers (the desktop's history); closed by the user or by a program: null
test("closed: null; expired: still open, and its action still answers", linuxOnly, async () => {
  const stub = stubGdbus();
  const notes = new DesktopNotifications(stub.env, () => undefined);
  const pending = Symbol("pending");
  const settled = (p: Promise<unknown>) => Promise.race([p, sleep(300).then(() => pending)]);
  try {
    const expiring = notes.show(notice());
    assert.ok(await until(() => notifyCalls(stub).length === 1, 10000));
    // (another program's notification, and a signal that isn't an answer: not this one's answer)
    fs.appendFileSync(stub.signals, invoked(stub, 3, "0") + closed(3, 2) + `${SIGNALS}.ActivationToken (uint32 7, 'x')\n`);
    fs.appendFileSync(stub.signals, closed(7, 1));
    assert.equal(await settled(expiring), pending, "expired: still open");
    fs.appendFileSync(stub.signals, invoked(stub, 7, "1"));
    assert.equal(await expiring, 1, "its action, from the desktop's history");
    for (const [id, reason] of [[8, 2], [9, 3]]) {
      const closing = notes.show(notice());
      assert.ok(await until(() => notifyCalls(stub).length === id - 6, 10000));
      fs.appendFileSync(stub.signals, closed(id, reason));
      assert.equal(await closing, null, `closed (reason ${reason})`);
    }
  } finally {
    notes.dispose();
  }
});

// A notification server that sends no signal (one that sends them only to the program that called Notify): its
// notifications would never answer; after 10 minutes with none they answer null, it's said once, and the monitor ends
test("a server that sends nothing back: null after 10 minutes, said once, and the monitor ends", linuxOnly, async () => {
  const stub = stubGdbus();
  const logs: string[] = [];
  const notes = new DesktopNotifications(stub.env, (m) => void logs.push(m), "gdbus", noBus);
  mock.timers.enable({ apis: ["setTimeout"] });
  try {
    const answer = notes.show(notice());
    assert.ok(await until(() => notifyCalls(stub).length === 1, 10000));
    const monitor = monitorPid(stub);
    assert.ok(await until(() => inside(notes).open.size === 1, 10000), "Notify answered: its 10 minutes begin");
    mock.timers.tick(9 * 60000);
    assert.equal(await Promise.race([answer, sleep(200).then(() => "pending")]), "pending");
    mock.timers.tick(60000);
    assert.equal(await answer, null);
    assert.equal(logs.length, 1);
    assert.doesNotMatch(logs[0], /fix-auth|needs your input|Deny/, "never what it said");
    assert.ok(await until(() => !alive(monitor), 5000), "nothing open: the monitor ends");
  } finally {
    mock.timers.reset();
    notes.dispose();
  }
});

test("the monitor ending (the session bus gone): what's open answers null, and the next one starts it again", linuxOnly, async () => {
  const stub = stubGdbus();
  const notes = new DesktopNotifications(stub.env, () => undefined);
  try {
    const answer = notes.show(notice());
    assert.ok(await until(() => notifyCalls(stub).length === 1, 10000));
    process.kill(monitorPid(stub), "SIGTERM");
    assert.equal(await answer, null);
    const next = notes.show(notice());
    assert.ok(await until(() => notifyCalls(stub).length === 2, 10000));
    fs.appendFileSync(stub.signals, invoked(stub, 8, "2"));
    assert.equal(await next, 2);
    assert.deepEqual(stub.calls().map((args) => args[0]), ["monitor", "call", "monitor", "call"]);
  } finally {
    notes.dispose();
  }
});

test('no session bus and no gdbus: "unshown", said once', linuxOnly, async () => {
  const empty = fs.mkdtempSync(path.join(testEnvironment().root, "no-gdbus-"));
  const logs: string[] = [];
  const notes = new DesktopNotifications({ ...process.env, PATH: empty }, (m) => void logs.push(m), "gdbus", noBus);
  try {
    assert.equal(await notes.show(notice()), "unshown");
    assert.equal(await notes.show(notice()), "unshown");
    assert.equal(logs.length, 1, logs.join("\n"));
    assert.match(logs[0], /gdbus/);
  } finally {
    notes.dispose();
  }
  // a call that fails (no notification server): "unshown" too
  const stub = stubGdbus();
  fs.writeFileSync(path.join(stub.bin, "fail"), "");
  const failing = new DesktopNotifications(stub.env, (m) => void logs.push(m), "gdbus", noBus);
  try {
    assert.equal(await failing.show(notice()), "unshown");
    assert.equal(logs.length, 2, "said once for this one");
    assert.doesNotMatch(logs[1], /fix-auth|needs your input/, "never what it would have said");
  } finally {
    failing.dispose();
  }
});

test("the monitor ends when nothing is open, and dispose leaves no child", linuxOnly, async () => {
  const kinds = ["ProcessWrap", "PipeWrap", "Timeout"];
  const resources = () => kinds.map((kind) => process.getActiveResourcesInfo().filter((r) => r === kind).length);
  // (counted once the earlier tests' monitors have gone)
  assert.ok(await until(() => !helpers(true).length, 5000));
  await sleep(50);
  const before = resources();
  const stub = stubGdbus();
  const notes = new DesktopNotifications(stub.env, () => undefined);
  mock.timers.enable({ apis: ["setTimeout"] });
  try {
    const first = notes.show(notice());
    assert.ok(await until(() => notifyCalls(stub).length === 1, 10000));
    const monitor = monitorPid(stub);
    fs.appendFileSync(stub.signals, invoked(stub, 7, "0"));
    assert.equal(await first, 0);
    mock.timers.tick(59000);
    await sleep(200);
    assert.equal(alive(monitor), true, "it stays a while, for the next one");
    mock.timers.tick(1000);
    assert.ok(await until(() => !alive(monitor), 5000), "a minute after the last one closed, it ends");
    // the next one starts it again; dispose with one open: it ends, the open one answers null
    const second = notes.show(notice());
    assert.ok(await until(() => notifyCalls(stub).length === 2, 10000));
    assert.deepEqual(stub.calls().map((args) => args[0]), ["monitor", "call", "monitor", "call"]);
    const again = monitorPid(stub);
    assert.notEqual(again, monitor);
    notes.dispose();
    assert.equal(await second, null);
    assert.ok(await until(() => !alive(again) && !helpers(true).length, 5000), "no child left");
  } finally {
    mock.timers.reset();
    notes.dispose();
  }
  await sleep(50);
  assert.deepEqual(resources(), before, "no process, pipe or timer of its own left");
});

// Once the server has been heard sending its signals to every listener, an expired notification stays answerable from
// the desktop's history (as VS Code's notification centre keeps its buttons working), the last EXPIRED_KEPT of them
test("expired, with the server heard: its buttons answer after 10 minutes too, the last 50 kept", linuxOnly, async () => {
  const stub = stubGdbus();
  const notes = new DesktopNotifications(stub.env, () => undefined);
  mock.timers.enable({ apis: ["setTimeout"] });
  const pending = Symbol("pending");
  const settled = (p: Promise<unknown>) => Promise.race([p, sleep(200).then(() => pending)]);
  try {
    const first = notes.show(notice());
    assert.ok(await until(() => notifyCalls(stub).length === 1, 10000));
    fs.appendFileSync(stub.signals, closed(7, 1)); // (expired: in the desktop's history)
    // (Notify answered too: the server can be heard while it's on its way, and the hour below would fire its call's
    // timer, mocked as well)
    assert.ok(await until(() => expiredOf(notes, 7) > 0, 10000), "Notify answered, its expiry heard");
    mock.timers.tick(60 * 60000);
    assert.equal(await settled(first), pending, "an hour on: still answerable");
    fs.appendFileSync(stub.signals, invoked(stub, 7, "0"));
    assert.equal(await first, 0, "Allow Once, from the history after lunch");
    // 51 expired: the oldest answers null, the newest 50 stay
    const shown: Promise<NoticeShown>[] = [];
    for (let n = 1; n <= 51; n++) {
      shown.push(notes.show(notice()));
      assert.ok(await until(() => notifyCalls(stub).length === n + 1, 10000));
      fs.appendFileSync(stub.signals, closed(7 + n, 1));
      assert.ok(await until(() => expiredOf(notes, 7 + n) > 0, 10000), `the ${n}th: Notify answered, its expiry heard`);
    }
    assert.equal(await awaited(shown[0]), null, "the oldest of 51 expired");
    assert.equal(await settled(shown[1]), pending);
    fs.appendFileSync(stub.signals, invoked(stub, 9, "1"));
    assert.equal(await awaited(shown[1]), 1);
  } finally {
    mock.timers.reset();
    notes.dispose();
  }
});

// The server gives an id again while one of that id is still open (plasmashell restarted: its ids start over): the
// older answers null at once (it's gone from the desktop), and its timer never answers the newer one
test("an id given again: the older one answers null, the newer one keeps its own answer", linuxOnly, async () => {
  const stub = stubGdbus();
  const notes = new DesktopNotifications(stub.env, () => undefined);
  mock.timers.enable({ apis: ["setTimeout"] });
  const pending = Symbol("pending");
  const settled = (p: Promise<unknown>) => Promise.race([p, sleep(200).then(() => pending)]);
  try {
    const older = notes.show(notice({ expireMs: 0 }));
    assert.ok(await until(() => inside(notes).open.size === 1, 10000), "Notify answered: the older's 10 minutes begin");
    mock.timers.tick(5 * 60000);
    fs.writeFileSync(path.join(stub.bin, "id"), "6"); // (the server starts its ids again: 7 next)
    const newer = notes.show(notice({ expireMs: 0 }));
    assert.ok(await until(() => notifyCalls(stub).length === 2, 10000));
    assert.equal(await awaited(older), null, "the older answers null");
    mock.timers.tick(5 * 60000 + 1000); // (the older's 10 minutes over)
    assert.equal(await settled(newer), pending, "the older's timer doesn't answer the newer");
    fs.appendFileSync(stub.signals, invoked(stub, 7, "1", 1));
    assert.equal(await newer, 1);
  } finally {
    mock.timers.reset();
    notes.dispose();
  }
});

// The notification server restarting (plasmashell restarted) sends no NotificationClosed
// for what it showed: Talpy Den's sticky notifications stayed open, the new server gave their ids again, and another
// program's notification clicked ("0", as notify-send -A gives its first) answered Talpy Den's "Allow Once". gdbus
// monitor says when the name's owner changes: what's open through gdbus answers null then, and a signal kept for a
// Notify on its way is the old server's
test("the server restarting: what it showed answers null, never another program's click on a reused id", linuxOnly, async () => {
  const stub = stubGdbus();
  const notes = new DesktopNotifications(stub.env, () => undefined);
  const owner = (who: string | null) => `The name org.freedesktop.Notifications ${who ? `is owned by ${who}` : "does not have an owner"}\n`;
  try {
    const shown = notes.show(notice({ expireMs: 0 }));
    assert.ok(await until(() => inside(notes).open.size === 1, 10000), "Notify answered: 7");
    fs.appendFileSync(stub.signals, owner(null) + owner(":1.43") + invoked(stub, 7, "0"));
    assert.equal(await awaited(shown), null, "the server went: null, not the other program's click");
    // a new owner straight away (no line for none in between): the same
    const again = notes.show(notice({ expireMs: 0 }));
    assert.ok(await until(() => inside(notes).open.size === 1, 10000), "Notify answered: 8");
    fs.appendFileSync(stub.signals, owner(":1.44") + invoked(stub, 8, "0"));
    assert.equal(await awaited(again), null);
    // a click heard while a Notify was on its way, then the server went: the old server's, not the new notification's
    fs.writeFileSync(path.join(stub.bin, "hold-9"), "");
    const late = notes.show(notice({ expireMs: 0 }));
    assert.ok(await until(() => notifyCalls(stub).length === 3, 10000));
    fs.appendFileSync(stub.signals, invoked(stub, 9, "0") + owner(":1.45"));
    await sleep(300);   // (the monitor's lines read)
    fs.rmSync(path.join(stub.bin, "hold-9"));
    assert.ok(await until(() => inside(notes).open.size === 1, 10000), "open: no answer taken for it");
    // the same owner said again isn't a restart; the new server's click on its own notification answers
    fs.appendFileSync(stub.signals, owner(":1.45") + invoked(stub, 9, "1"));
    assert.equal(await awaited(late), 1);
  } finally {
    notes.dispose();
  }
});

// Its monitor as lock.ts's and trayWatch.ts's: under setpriv --pdeathsig TERM (it ends with the app even when that's
// killed), in the helpers' environment (no VSCODE_ or ELECTRON_ variable)
test("the monitor runs under setpriv --pdeathsig, in the helpers' environment", linuxOnly, async () => {
  const stub = stubGdbus();
  const ran = path.join(stub.bin, "setpriv.log");
  fs.writeFileSync(path.join(stub.bin, "setpriv"),
    `#!/bin/sh\nprintf '%s|%s\\n' "$*" "\${ELECTRON_RUN_AS_NODE:-none}" >> '${ran}'\nshift 2\nexec "$@"\n`, { mode: 0o755 });
  const notes = new DesktopNotifications({ ...stub.env, ELECTRON_RUN_AS_NODE: "1" }, () => undefined);
  try {
    const answer = notes.show(notice());
    assert.ok(await until(() => notifyCalls(stub).length === 1, 10000));
    fs.appendFileSync(stub.signals, invoked(stub, 7, "0"));
    assert.equal(await answer, 0);
    const lines = fs.readFileSync(ran, "utf8").split("\n").filter((l) => l.includes(" monitor "));
    assert.equal(lines.length, 1, fs.readFileSync(ran, "utf8"));
    assert.match(lines[0], /^--pdeathsig TERM \S*gdbus monitor --session --dest org\.freedesktop\.Notifications/);
    assert.match(lines[0], /\|none$/, "no ELECTRON_ variable");
  } finally {
    notes.dispose();
  }
});

// (under load) The server's expiry heard before Notify's answer gave the id: kept for it, as a click is, so it counts
// among the expired ones (the oldest of 51 answers null)
test("an expiry heard before Notify's answer counts for the notification it names", linuxOnly, async () => {
  const stub = stubGdbus();
  const notes = new DesktopNotifications(stub.env, () => undefined);
  try {
    fs.writeFileSync(path.join(stub.bin, "slow"), "");
    const first = notes.show(notice());
    assert.ok(await until(() => notifyCalls(stub).length === 1, 10000));
    fs.appendFileSync(stub.signals, closed(7, 1)); // (while Notify is on its way: its id not known yet)
    assert.ok(await until(() => inside(notes).open.size === 1, 10000), "Notify answered");
    fs.rmSync(path.join(stub.bin, "slow"));
    for (let n = 1; n <= 50; n++) {
      void notes.show(notice());
      assert.ok(await until(() => notifyCalls(stub).length === n + 1, 10000));
      fs.appendFileSync(stub.signals, closed(7 + n, 1));
    }
    assert.equal(await awaited(first), null, "the oldest of 51 expired");
  } finally {
    notes.dispose();
  }
});

// Notify's answers come back in any order: an expiry heard before its notification's answer takes its place among the
// expired ones as it's heard, not as the answer comes, so the oldest is the one that expired first
test("expired ones keep the order their expiries came in, Notify's answers in another order", linuxOnly, async () => {
  const stub = stubGdbus();
  const notes = new DesktopNotifications(stub.env, () => undefined);
  try {
    const hold = path.join(stub.bin, "hold-7");
    fs.writeFileSync(hold, "");
    const first = notes.show(notice());
    assert.ok(await until(() => notifyCalls(stub).length === 1, 10000));
    fs.appendFileSync(stub.signals, closed(7, 1)); // (while its Notify is held: its id not known yet)
    assert.ok(await until(() => inside(notes).serverHeard, 10000), "the first expiry heard");
    const second = notes.show(notice());
    assert.ok(await until(() => notifyCalls(stub).length === 2, 10000));
    fs.appendFileSync(stub.signals, closed(8, 1));
    assert.ok(await until(() => expiredOf(notes, 8) > 0, 10000), "the second answered and expired, the first still on its way");
    fs.rmSync(hold);
    assert.ok(await until(() => expiredOf(notes, 7) > 0, 10000), "the first answered");
    for (let n = 2; n <= 50; n++) {
      void notes.show(notice());
      assert.ok(await until(() => notifyCalls(stub).length === n + 1, 10000));
      fs.appendFileSync(stub.signals, closed(7 + n, 1));
      assert.ok(await until(() => expiredOf(notes, 7 + n) > 0, 10000), `the ${n + 1}th expired`);
    }
    assert.equal(await awaited(first), null, "the first to expire is the oldest of 51");
    assert.equal(expiredOf(notes, 8) > 0, true, "the second still answerable");
    fs.appendFileSync(stub.signals, invoked(stub, 8, "1"));
    assert.equal(await awaited(second), 1);
  } finally {
    notes.dispose();
  }
});

// One notification per key (a chat's): the next takes the last one's place, whose buttons then answer nothing. Still
// showing, it's replaced where it is (replaces_id); expired into the desktop's history, it's closed and the next shows
// anew (Plasma would replace it in its history, with no popup). A click on the replaced one heard while its replacement
// is on its way is the old one's
test("a chat's next notification replaces its last: the last answers null", linuxOnly, async () => {
  const stub = stubGdbus();
  const notes = new DesktopNotifications(stub.env, () => undefined);
  const pending = Symbol("pending");
  const settled = (p: Promise<unknown>) => Promise.race([p, sleep(300).then(() => pending)]);
  try {
    const last = notes.show(notice({ key: "fix-auth" }));
    assert.ok(await until(() => inside(notes).open.has(7), 10000), "Notify answered");
    fs.writeFileSync(path.join(stub.bin, "hold-7"), ""); // (the replacement's answer held)
    const next = notes.show(notice({ key: "fix-auth", summary: "fix-auth asks for a permission" }));
    assert.equal(await awaited(last), null, "the last answers null at once");
    assert.ok(await until(() => notifyCalls(stub).length === 2, 10000));
    assert.equal(notifyCalls(stub)[1][9], "uint32 7", "replaced where it shows");
    fs.appendFileSync(stub.signals, invoked(stub, 7, "1")); // (a click on the old one, as the new one comes)
    assert.ok(await until(() => inside(notes).serverHeard, 10000), "the click heard");
    fs.rmSync(path.join(stub.bin, "hold-7"));
    assert.ok(await until(() => inside(notes).open.has(7), 10000), "the new one's Notify answered: id 7 again");
    assert.equal(await settled(next), pending, "the old one's click isn't the new one's");
    fs.appendFileSync(stub.signals, invoked(stub, 7, "0"));
    assert.equal(await awaited(next), 0, "the new one's buttons answer");
    // another key: a notification of its own
    const other = notes.show(notice({ key: "fix-tests" }));
    assert.ok(await until(() => inside(notes).open.has(8), 10000));
    assert.equal(notifyCalls(stub)[2][9], "uint32 0");
    // expired into the history: closed, and the next one shows anew
    fs.appendFileSync(stub.signals, closed(8, 1));
    assert.ok(await until(() => expiredOf(notes, 8) > 0, 10000));
    const anew = notes.show(notice({ key: "fix-tests" }));
    assert.equal(await awaited(other), null);
    assert.ok(await until(() => inside(notes).open.has(9), 10000));
    assert.equal(notifyCalls(stub)[3][9], "uint32 0", "not replaced in the history, where it wouldn't show");
    assert.ok(await until(() => closeCalls(stub).length === 1, 10000));
    assert.deepEqual(closeCalls(stub), ["uint32 8"]);
    fs.appendFileSync(stub.signals, closed(8, 3) + invoked(stub, 9, "2"));
    assert.equal(await awaited(anew), 2);
  } finally {
    notes.dispose();
  }
});

test("close(key) closes it, and it answers null", linuxOnly, async () => {
  const stub = stubGdbus();
  const notes = new DesktopNotifications(stub.env, () => undefined);
  try {
    const shown = notes.show(notice({ key: "fix-auth" }));
    assert.ok(await until(() => inside(notes).open.has(7), 10000));
    notes.close("fix-auth");
    assert.equal(await awaited(shown), null);
    notes.close("fix-auth"); // (closed already: nothing more)
    notes.close("fix-tests"); // (none of that key)
    assert.ok(await until(() => closeCalls(stub).length === 1, 10000));
    // one closed while it's on its way: closed as its id comes
    fs.writeFileSync(path.join(stub.bin, "hold-8"), "");
    const onItsWay = notes.show(notice({ key: "fix-docs" }));
    assert.ok(await until(() => notifyCalls(stub).length === 2, 10000));
    notes.close("fix-docs");
    fs.rmSync(path.join(stub.bin, "hold-8"));
    assert.equal(await awaited(onItsWay), null);
    assert.ok(await until(() => closeCalls(stub).length === 2, 10000));
    assert.deepEqual(closeCalls(stub), ["uint32 7", "uint32 8"]);
    assert.equal(inside(notes).open.size, 0);
  } finally {
    notes.dispose();
  }
});

// The notifications' end (a window coming for the core's own, the app quitting) cuts off nothing of a close: an expired
// one closed as its key's next comes, just then, still goes from the desktop's history; a waiting one closed while its
// Notify was on its way is closed once its id comes, after the end too
test("the end cuts off no close: an expired one its next replaces, one closed on its way", linuxOnly, async () => {
  const stub = stubGdbus();
  const notes = new DesktopNotifications(stub.env, () => undefined);
  let ended = false;
  try {
    const expired = notes.show(notice({ key: "fix-auth" }));
    assert.ok(await until(() => inside(notes).open.has(7), 10000));
    fs.appendFileSync(stub.signals, closed(7, 1));
    assert.ok(await until(() => expiredOf(notes, 7) > 0, 10000), "expired into the history");
    fs.writeFileSync(path.join(stub.bin, "slow-close"), "");
    fs.writeFileSync(path.join(stub.bin, "hold-8"), ""); // (the next one's Notify on its way)
    void notes.show(notice({ key: "fix-auth", summary: "fix-auth failed" }));
    assert.equal(await awaited(expired), null);
    assert.ok(await until(() => closeCalls(stub).length === 1 && notifyCalls(stub).length === 2, 10000), "its close on its way, the next one's Notify too");
    // a waiting one closed on its way (AgentNotices.dispose), then the end, both Notify calls still on their way
    fs.writeFileSync(path.join(stub.bin, "hold-9"), "");
    const waiting = notes.show(notice({ key: "fix-tests" }));
    assert.ok(await until(() => notifyCalls(stub).length === 3, 10000));
    notes.close("fix-tests", true);
    notes.dispose();
    ended = true;
    assert.ok(await until(() => closesDone(stub).includes("uint32 7"), 10000), "the expired one's close went to its end");
    for (const id of [8, 9]) fs.rmSync(path.join(stub.bin, `hold-${id}`));
    assert.equal(await awaited(waiting), null);
    assert.ok(await until(() => closesDone(stub).includes("uint32 9"), 10000), "the waiting one, closed once its id came");
    await sleep(300);
    assert.deepEqual(closesDone(stub).sort(), ["uint32 7", "uint32 9"], "nothing else closed: the next one of fix-auth stays");
  } finally {
    if (!ended) notes.dispose();
    for (const id of [8, 9]) fs.rmSync(path.join(stub.bin, `hold-${id}`), { force: true });
  }
});

// (the reply field's words, standing in for Reply…, the first action)
const replyNotice = (o: Partial<Notice> = {}): Notice =>
  notice({ summary: "fix-auth finished", body: "Took 2m", actions: ["Reply…", "Open"], open: 1, reply: { placeholder: "Reply to fix-auth…", submit: "Send", instead: 0 }, ...o });

test("no inline-reply capability: no reply field, the buttons as given", linuxOnly, async () => {
  const stub = stubGdbus();
  const notes = new DesktopNotifications({ ...stub.env, ...dataFolders(true) }, () => undefined);
  try {
    const answer = notes.show(replyNotice());
    assert.ok(await until(() => notifyCalls(stub).length === 1, 10000));
    assert.deepEqual(notifyCalls(stub)[0].slice(13).map(plainKeys), ["['0', 'Reply…', '1', 'Open', 'default', '']",
      "{'desktop-entry': <'org.wzaielamri.talpyden.app'>, 'urgency': <byte 1>}", "int32 18000"]);
    fs.appendFileSync(stub.signals, invoked(stub, 7, "0"));
    assert.equal(await answer, 0, "Reply…, which asks in a box");
    const next = notes.show(replyNotice());
    assert.ok(await until(() => inside(notes).open.has(8), 10000));
    fs.appendFileSync(stub.signals, invoked(stub, 8, "1"));
    assert.equal(await next, 1);
  } finally {
    notes.dispose();
  }
  assert.equal(callsOf(stub, "GetCapabilities").length, 1, "asked once");
  // the server has it, but there's no session bus to show it through (the app's own connection): the same, said once
  fs.writeFileSync(path.join(stub.bin, "inline"), "");
  const logs: string[] = [];
  const busless = new DesktopNotifications({ ...stub.env, DBUS_SESSION_BUS_ADDRESS: "unix:path=/nonexistent/bus" }, (m) => void logs.push(m));
  try {
    for (const id of [9, 10]) {
      const answer = busless.show(replyNotice());
      assert.ok(await until(() => inside(busless).open.has(id), 10000));
      assert.equal(plainKeys(notifyCalls(stub).at(-1)![13]), "['0', 'Reply…', '1', 'Open', 'default', '']");
      fs.appendFileSync(stub.signals, invoked(stub, id, "1"));
      assert.equal(await answer, 1);
    }
    assert.equal(logs.filter((l) => /session bus/.test(l)).length, 1, logs.join("\n"));
  } finally {
    busless.dispose();
  }
});

test("a pose's picture is the notification's icon; with none, the app's", linuxOnly, async () => {
  const stub = stubGdbus();
  const notes = new DesktopNotifications({ ...stub.env, ...dataFolders(true) }, () => undefined);
  try {
    const posed = notes.show(notice({ icon: "/opt/talpy den/resources/core/pets/notify-oncall.svg" }));
    assert.ok(await until(() => notifyCalls(stub).length === 1, 10000));
    assert.equal(notifyCalls(stub)[0][10], "'file:///opt/talpy%20den/resources/core/pets/notify-oncall.svg'", "a file:// URI");
    assert.match(notifyCalls(stub)[0][14], /'desktop-entry': <'org\.wzaielamri\.talpyden\.app'>/, "the desktop entry kept: the app's name and small icon");
    const plain = notes.show(notice());
    assert.ok(await until(() => notifyCalls(stub).length === 2, 10000));
    assert.equal(notifyCalls(stub)[1][10], "'talpy-den'", "the app's");
    fs.appendFileSync(stub.signals, closed(7, 2) + closed(8, 2));
    assert.deepEqual([await posed, await plain], [null, null]);
  } finally {
    notes.dispose();
  }
});

// The app's own connection, as a test sees it: the calls made on it (Notify's values as written), and the server's
// signals sent to it (to all its match rules take, or to it alone)
class FakeBus {
  readonly uniqueName = ":1.7";
  readonly calls: { member: string; signature: string; body: readonly WireValue[] }[] = [];
  private readonly matches = new Set<{ match: SignalMatch; fn: (m: BusMessage) => void }>();
  private readonly closed = new Emitter<void>();
  readonly onDidClose = this.closed.event;
  disposed = false;
  private id = 40;

  // (server: there from the start, started by the bus as it's asked to, or none)
  constructor(private server: "there" | "startable" | "none" = "there") {}

  async nameOwner(name: string): Promise<string | null> {
    return name === "org.freedesktop.Notifications" && this.server === "there" ? ":1.2" : null;
  }

  onSignal(match: SignalMatch, fn: (m: BusMessage) => void) {
    const entry = { match, fn };
    this.matches.add(entry);
    return { dispose: () => void this.matches.delete(entry) };
  }

  // (heardWith: the signals that come in the same read as Notify's return, heard before its await goes on, as
  // SessionBus reads them)
  heardWith?: (id: number) => void;

  async call(_dest: string, _path: string, _iface: string, member: string, signature: string, body: readonly WireValue[]): Promise<BusMessage> {
    this.calls.push({ member, signature, body });
    if (member === "StartServiceByName") {
      if (this.server === "none") return { type: "error", serial: 1, errorName: "org.freedesktop.DBus.Error.ServiceUnknown", signature: "s", body: ["none"] };
      this.server = "there";
      return { type: "return", serial: 1, signature: "u", body: [1] };
    }
    const id = ++this.id;
    this.heardWith?.(id);
    return { type: "return", serial: 1, signature: "u", body: [id] };
  }

  // The server's signal (sender :1.2, or the bus's own NameOwnerChanged), to destination alone or to all
  signal(member: string, signature: string, body: BusMessage["body"], destination?: string): void {
    const iface = member === "NameOwnerChanged" ? "org.freedesktop.DBus" : "org.freedesktop.Notifications";
    const sender = member === "NameOwnerChanged" ? "org.freedesktop.DBus" : ":1.2";
    for (const { match, fn } of [...this.matches]) {
      if (match.sender === sender && match.member === member && (match.destination === undefined || match.destination === destination)) {
        fn({ type: "signal", serial: 1, sender, iface, member, signature, body, ...(destination ? { destination } : {}) });
      }
    }
  }

  dispose(): void {
    this.disposed = true;
  }
}

// (the app's own connections a test's notifications open, each to such a server)
function fakeBuses(server?: "there" | "startable" | "none") {
  const buses: FakeBus[] = [];
  const connect = async () => {
    buses.push(new FakeBus(server));
    return buses.at(-1)! as unknown as SessionBus;
  };
  return { buses, connect, notifies: () => buses.flatMap((b) => b.calls.filter((c) => c.member === "Notify")) };
}

// A chat's name, the command it asks about, its folder: what a program's command line says can be read by every user
// of the computer while it runs, so none is run for them where the app can connect to the session bus itself
test("a notification goes over the app's own connection, its words on no program's command line", linuxOnly, async () => {
  const stub = stubGdbus();
  const { buses, connect, notifies } = fakeBuses();
  const notes = new DesktopNotifications({ ...stub.env, ...dataFolders(true) }, () => undefined, "gdbus", connect);
  try {
    const asked = notes.show(notice({ summary: "Payroll needs your permission", body: "Bash: psql -c 'select 1 < 2'", key: "pay" }));
    assert.ok(await until(() => inside(notes).open.has(41), 10000), "shown");
    const [app, replaces, icon, summary, text, actions, hints, expire] = notifies()[0].body;
    assert.deepEqual([app, replaces, icon, summary, text, expire], ["Talpy Den", 0, "talpy-den", "Payroll needs your permission", "Bash: psql -c 'select 1 &lt; 2'", 18000]);
    const keys = actions as string[];
    assert.deepEqual(keys.map(plainKeys), ["0", "Allow Once", "1", "Deny", "2", "Open", "default", ""]);
    assert.deepEqual([...(hints as Map<string, BusVariant>).keys()], ["desktop-entry", "urgency"], "no reply field asked for");
    // its chat's next one in its place, and its answer
    const next = notes.show(notice({ summary: "Payroll finished", key: "pay" }));
    assert.equal(await awaited(asked), null);
    assert.ok(await until(() => inside(notes).open.has(42), 10000));
    assert.equal(notifies()[1].body[1], 41, "replaces it where it is");
    buses[0].signal("ActionInvoked", "us", [42, (notifies()[1].body[5] as string[])[2]]);
    assert.equal(await awaited(next), 1);
    assert.equal(buses.length, 1, "one connection");
    assert.deepEqual(stub.calls(), [], "nothing through gdbus");
  } finally {
    notes.dispose();
  }
});

// Any program on the bus, a sandboxed one that may only show notifications too, can put one of its own in place of a
// chat's prompt (Notify takes any id to replace, and they count up): a click on its first button isn't an Allow Once.
// Nor is another program's text, in a signal of its own, taken for the server's word
test("a notification another program put in place of a prompt's never answers it: its buttons have the prompt's own keys", linuxOnly, async () => {
  const { buses, connect, notifies } = fakeBuses();
  const notes = new DesktopNotifications(stubGdbus().env, () => undefined, "gdbus", connect);
  try {
    for (const [i, key] of ["0", "-0", "made-up-0"].entries()) {
      const asked = notes.show(notice());
      assert.ok(await until(() => inside(notes).open.has(41 + i), 10000));
      buses[0].signal("ActionInvoked", "us", [41 + i, key]);
      assert.equal(await awaited(asked), null, key);
    }
    const words = notifies().map((c) => (c.body[5] as string[])[0]);
    assert.equal(new Set(words).size, 3, "a word of its own each time");
    assert.ok(words.every((w) => /^[0-9a-f]{16}-0$/.test(w)), String(words));
  } finally {
    notes.dispose();
  }
  const stub = stubGdbus();
  const old = new DesktopNotifications(stub.env, () => undefined, "gdbus", noBus);
  try {
    const asked = old.show(notice({ expireMs: 0 }));
    assert.ok(await until(() => inside(old).open.size === 1, 10000));
    const line = invoked(stub, 7, "0").trimEnd();
    fs.appendFileSync(stub.signals, `/org/made/up: org.made.Up.Said ("${line}",)\n/org/made/up: ${line}\n${line} \n${invoked(stub, 7, "1")}`);
    assert.equal(await awaited(asked), 1, "only the server's own line, whole");
  } finally {
    old.dispose();
  }
});

// A server the bus starts as it's first called (D-Bus activation) isn't on it yet: started, then shown the same way.
// None at all: said so, with no gdbus call that would fail the same, its words on its command line
test("a notification server the bus can start is started; with none, a notification isn't shown", linuxOnly, async () => {
  const stub = stubGdbus();
  const startable = fakeBuses("startable");
  const notes = new DesktopNotifications(stub.env, () => undefined, "gdbus", startable.connect);
  const logs: string[] = [];
  const none = fakeBuses("none");
  const unshown = new DesktopNotifications(stub.env, (m) => void logs.push(m), "gdbus", none.connect);
  try {
    void notes.show(notice());
    assert.ok(await until(() => inside(notes).open.has(41), 10000), "shown");
    assert.deepEqual(startable.buses[0].calls[0].body, ["org.freedesktop.Notifications", 0]);
    assert.equal(await awaited(unshown.show(notice())), "unshown");
    assert.equal(await awaited(unshown.show(notice())), "unshown");
    assert.deepEqual(logs, ["Desktop notifications can't be shown (no notification server answered): they show in the dashboard instead"]);
    assert.deepEqual(stub.calls(), []);
  } finally {
    notes.dispose();
    unshown.dispose();
  }
});

// The end just as one is told (the app quits, a window comes for the core's own, the core lets its last chat's host go):
// it still shows, its connection closed after it; a waiting one closed as they end doesn't
test("the end cuts off no notification told just before, but one closed then", linuxOnly, async () => {
  const { buses, connect, notifies } = fakeBuses();
  const notes = new DesktopNotifications(stubGdbus().env, () => undefined, "gdbus", connect);
  const told = [notes.show(notice({ summary: "fix-auth finished", key: "fix-auth" })), notes.show(notice({ key: "fix-tests" }))];
  notes.close("fix-tests", true);
  notes.dispose();
  assert.deepEqual(await awaited(Promise.all(told)), [null, null]);
  assert.deepEqual(notifies().map((c) => c.body[3]), ["fix-auth finished"]);
  assert.deepEqual(buses.map((b) => b.disposed), [true], "its connection closed once it's through");
});

// KDE's reply field, where the server has it: the inline-reply action ("Reply") and its hints in place of Reply…,
// shown through the app's own connection (the server sends the reply to the connection that showed it alone), and
// every answer of it from there: what's typed, an action, the server gone
test("the reply field in place of Reply…, through the app's own connection, whose answers it takes", linuxOnly, async () => {
  const stub = stubGdbus();
  fs.writeFileSync(path.join(stub.bin, "inline"), "");
  const buses: FakeBus[] = [];
  const connect = async () => {
    buses.push(new FakeBus());
    return buses.at(-1)! as unknown as SessionBus;
  };
  const notes = new DesktopNotifications({ ...stub.env, ...dataFolders(true) }, () => undefined, "gdbus", connect);
  const notifies = () => buses.flatMap((b) => b.calls.filter((c) => c.member === "Notify"));
  try {
    const replied = notes.show(replyNotice({ key: "fix-auth", icon: "/opt/td/pets/notify-trophy.svg" }));
    assert.ok(await until(() => notifies().length === 1, 10000));
    const [{ signature, body }] = notifies();
    assert.equal(signature, "susssasa{sv}i");
    const [app, replaces, icon, summary, text, actions, hints, expire] = body;
    assert.deepEqual([app, replaces, icon, summary, text, expire], ["Talpy Den", 0, "file:///opt/td/pets/notify-trophy.svg", "fix-auth finished", "Took 2m", 18000]);
    assert.deepEqual((actions as string[]).map(plainKeys), ["1", "Open", "inline-reply", "Reply", "default", ""], "the field in place of Reply…");
    assert.deepEqual([...(hints as Map<string, BusVariant>)].map(([k, v]) => [k, v.signature, v.value]), [
      ["desktop-entry", "s", "org.wzaielamri.talpyden.app"], ["urgency", "y", 1],
      ["x-kde-reply-placeholder-text", "s", "Reply to fix-auth…"], ["x-kde-reply-submit-button-text", "s", "Send"],
      ["x-kde-reply-submit-button-icon-name", "s", "document-send"],
    ]);
    assert.deepEqual(stub.calls().map((args) => args[7] ?? args[0]), ["org.freedesktop.Notifications.GetCapabilities"], "no gdbus Notify, no monitor");
    const [bus] = buses;
    bus.signal("NotificationReplied", "us", [41, "go on"], bus.uniqueName); // (Plasma's: to this connection alone)
    bus.signal("NotificationClosed", "uu", [41, 3]); // (the server closes it after the reply: the reply came first)
    assert.deepEqual(await awaited(replied), { reply: "go on" });
    // a server that sends the reply to all (swaync's): taken for one open through this connection
    const toAll = notes.show(replyNotice({ key: "fix-sway" }));
    assert.ok(await until(() => inside(notes).open.has(42), 10000));
    bus.signal("NotificationReplied", "us", [42, "sent to all"]);
    assert.deepEqual(await awaited(toAll), { reply: "sent to all" });
    // a reply read in one go with Notify's return (heard before its await goes on): kept for it; one sent to all then
    // isn't (it may be another program's)
    bus.heardWith = (id) => {
      bus.signal("NotificationReplied", "us", [id, "to all, before the id"]);
      bus.signal("NotificationReplied", "us", [id, "at once"], bus.uniqueName);
      bus.signal("NotificationClosed", "uu", [id, 3]);
    };
    assert.deepEqual(await awaited(notes.show(replyNotice({ key: "fix-lint" }))), { reply: "at once" });
    bus.heardWith = undefined;
    // an action of one shown so, from the same connection
    const opened = notes.show(replyNotice({ key: "fix-tests" }));
    assert.ok(await until(() => inside(notes).open.has(44), 10000));
    bus.signal("ActionInvoked", "us", [44, "default"]);
    assert.equal(await awaited(opened), 1, "Open");
    const kept = notes.show(replyNotice({ key: "fix-docs" }));
    assert.ok(await until(() => inside(notes).open.has(45), 10000));
    // the server left the bus (a new owner of its name): what's open through it answers null; the next opens anew
    bus.signal("NameOwnerChanged", "sss", ["org.freedesktop.Notifications", ":1.2", ""]);
    assert.equal(await awaited(kept), null);
    assert.equal(bus.disposed, true);
    void notes.show(replyNotice());
    assert.ok(await until(() => buses.length === 2 && notifies().length === 6, 10000), "a new connection");
    assert.equal(callsOf(stub, "GetCapabilities").length, 1, "the capability asked once");
  } finally {
    notes.dispose();
  }
  assert.equal(buses.every((b) => b.disposed), true, "dispose closes the connection");
});

// Plasma draws a button's words and the reply field's placeholder as rich text where they look like it: a chat's name or
// a question's option shows as written (each < followed by a zero-width space, as the Plasma widget's plainLabel), so
// "fix <div> layout" keeps its tag and an <img> fetches nothing
test("a button's words and the reply field's placeholder show as written, never as markup", linuxOnly, async () => {
  const stub = stubGdbus();
  const notes = new DesktopNotifications(stub.env, () => undefined);
  try {
    const asked = notes.show(notice({ actions: ['<img src="https://example.invalid/x">Yes', "No", "Open"] }));
    assert.ok(await until(() => notifyCalls(stub).length === 1, 10000));
    assert.equal(plainKeys(notifyCalls(stub)[0][13]), "['0', '<\u200bimg src=\"https://example.invalid/x\">Yes', '1', 'No', '2', 'Open', 'default', '']");
    fs.appendFileSync(stub.signals, invoked(stub, 7, "0"));
    assert.equal(await asked, 0, "its answer as before");
  } finally {
    notes.dispose();
  }
  fs.writeFileSync(path.join(stub.bin, "inline"), "");
  const buses: FakeBus[] = [];
  const connect = async () => {
    buses.push(new FakeBus());
    return buses.at(-1)! as unknown as SessionBus;
  };
  const inline = new DesktopNotifications(stub.env, () => undefined, "gdbus", connect);
  try {
    void inline.show(replyNotice({ key: "fix-div", reply: { placeholder: "Reply to fix <div> layout…", submit: "Send", instead: 0 } }));
    assert.ok(await until(() => buses[0]?.calls.some((c) => c.member === "Notify") ?? false, 10000));
    const hints = buses[0].calls.find((c) => c.member === "Notify")!.body[6] as Map<string, BusVariant>;
    assert.equal(hints.get("x-kde-reply-placeholder-text")?.value, "Reply to fix <\u200bdiv> layout…");
  } finally {
    inline.dispose();
  }
});

// The two ways a notification is shown (the app's own connection, or gdbus and its monitor where there's none: here one
// that closed as it opened) each end a minute after the last notification shown that way closed, whichever way the next
// one goes: a show one way doesn't keep the other up
test("each way ends a minute after its last notification, a show the other way not keeping it up", linuxOnly, async () => {
  const stub = stubGdbus();
  const { buses, connect } = fakeBuses();
  const closing = async () => {
    const bus = await connect();
    if (buses.length === 1) Object.assign(bus, { onDidClose: (fn: () => void) => (fn(), { dispose: () => undefined }) });
    return bus;
  };
  const notes = new DesktopNotifications(stub.env, () => undefined, "gdbus", closing);
  mock.timers.enable({ apis: ["setTimeout"] });
  try {
    // through gdbus: answered, its monitor lingers
    const plain = notes.show(notice());
    assert.ok(await until(() => notifyCalls(stub).length === 1, 10000));
    const monitor = monitorPid(stub);
    fs.appendFileSync(stub.signals, invoked(stub, 7, "0"));
    assert.equal(await plain, 0);
    // then one through the app's own connection, still open
    const next = notes.show(notice({ key: "fix-auth" }));
    assert.ok(await until(() => inside(notes).open.has(41), 10000));
    mock.timers.tick(60000);
    assert.ok(await until(() => !alive(monitor), 5000), "the monitor ends a minute after its last one, the other open");
    assert.equal(buses[1].disposed, false, "the connection stays while one is open through it");
    buses[1].signal("NotificationClosed", "uu", [41, 2]);
    assert.equal(await awaited(next), null);
    mock.timers.tick(60000);
    assert.equal(buses[1].disposed, true, "and a minute after its last one");
  } finally {
    mock.timers.reset();
    notes.dispose();
  }
});

// On a private bus (never the real one): a notification server of the test's own, which sends a reply as Plasma does,
// to the connection that called Notify alone. Its text comes back whole, quotes, backslashes and a new line too; and
// one a server sends to all (swaync's) is taken too, for the notification open through that connection
test("an inline reply comes back as its text, whole, from the server to the connection that showed it", { skip: linuxOnly.skip || noDbusDaemon }, async () => {
  const bus = await privateBus();
  const server = await SessionBus.connect(bus.env, () => undefined);
  const stub = stubGdbus();
  fs.writeFileSync(path.join(stub.bin, "inline"), "");
  const notes = new DesktopNotifications({ ...stub.env, DBUS_SESSION_BUS_ADDRESS: bus.address }, () => undefined);
  try {
    assert.ok(server);
    assert.equal(await server.requestName("org.freedesktop.Notifications"), "owner");
    const callers: string[] = [];
    let next = 7;
    server.serve("/org/freedesktop/Notifications", "org.freedesktop.Notifications", async (m) => {
      callers.push(`${m.member} ${m.signature} ${m.sender}`);
      return { signature: "u", body: [next++] };
    });
    const answer = notes.show(replyNotice({ key: "fix-auth" }));
    assert.ok(await until(() => callers.length === 1, 10000), "Notify called on the app's own connection");
    const [member, signature, caller] = callers[0].split(" ");
    assert.deepEqual([member, signature], ["Notify", "susssasa{sv}i"]);
    const text = `it's "fine" \\ ok\nand ☕ — sent`;
    const PATH = "/org/freedesktop/Notifications", IFACE = "org.freedesktop.Notifications";
    server.emit(PATH, IFACE, "NotificationReplied", "us", [7, text], caller);
    server.emit(PATH, IFACE, "NotificationClosed", "uu", [7, 3]);
    assert.deepEqual(await awaited(answer), { reply: text });
    const toAll = notes.show(replyNotice({ key: "fix-sway" }));
    assert.ok(await until(() => inside(notes).open.has(8), 10000), "open: a reply sent to all is never kept before the id");
    server.emit(PATH, IFACE, "NotificationReplied", "us", [8, "sent to all"]); // (no destination: to every listener)
    assert.deepEqual(await awaited(toAll), { reply: "sent to all" });
    assert.deepEqual(notifyCalls(stub), [], "not through gdbus");
  } finally {
    notes.dispose();
    server?.dispose();
    await bus.stop();
  }
});
