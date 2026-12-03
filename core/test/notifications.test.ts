// The desktop's notifications (core/src/platform/linux/notifications.ts): org.freedesktop.Notifications through
// gdbus, as the app shows a notification while none of its windows has the focus. A gdbus of the test's own is first
// on PATH: its call logs its arguments and answers with an id, and its monitor prints what gdbus monitor prints, then
// each line a test writes into a file it follows. Nothing here reaches the session bus (the test environment's points
// nowhere) or shows anything on the desktop.

import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as path from "node:path";
import { mock, test } from "node:test";
import { appIcon, DesktopNotifications, gvariantString, type Notice } from "../src/platform/linux/notifications";
import { helpers, sleep, testEnvironment, until } from "./support/modes";

const linuxOnly = { skip: process.platform !== "linux" && "the desktop's notifications are Linux's" };

const SIGNALS = "/org/freedesktop/Notifications: org.freedesktop.Notifications";
const invoked = (id: number, key: string) => `${SIGNALS}.ActionInvoked (uint32 ${id}, '${key}')\n`;
const closed = (id: number, reason: number) => `${SIGNALS}.NotificationClosed (uint32 ${id}, uint32 ${reason})\n`;

interface Stub { bin: string; signals: string; calls(): string[][]; env: NodeJS.ProcessEnv }

// A gdbus that notes each run's arguments (one line each, \x1f between them); its calls answer ids 7, 8, 9…, unless
// the test wrote a failure (half a second late while the test wrote slow, and id n's only once it removed hold-n); its
// monitor notes its pid, says what gdbus monitor says first, then follows signals (and
// ends with its parent). env: the test environment with this bin first on PATH. One run at a time notes its arguments
// and takes its id (flock), so the calls' ids follow their order, as a server never gives two calls one id: two Notify
// calls on their way at once, under load, once read the same id, and every id the test named after them was off by one
function stubGdbus(): Stub {
  const bin = fs.mkdtempSync(path.join(testEnvironment().root, "gdbus-"));
  const signals = path.join(bin, "signals");
  const argv = path.join(bin, "argv");
  fs.writeFileSync(signals, "");
  fs.writeFileSync(argv, "");
  fs.writeFileSync(path.join(bin, "gdbus"), [
    "#!/bin/sh",
    `exec 9>> '${bin}/lock'; flock 9`,
    `{ for a in "$@"; do printf '%s\\037' "$a"; done; printf '\\n'; } >> '${argv}'`,
    'case "$1" in',
    `  call) if [ -f '${bin}/fail' ]; then echo 'Error: GDBus.Error:org.freedesktop.DBus.Error.ServiceUnknown: The name is not activatable' >&2; exit 1; fi`,
    `        n=$(cat '${bin}/id' 2>/dev/null || echo 6); n=$((n + 1)); echo "$n" > '${bin}/id'; exec 9>&-`,
    `        if [ -f '${bin}/slow' ]; then sleep 0.5; fi`,
    `        while [ -f '${bin}/hold-'$n ]; do sleep 0.02; done`, // (the answer of id n held while the test holds it)
    `        echo "(uint32 $n,)" ;;`,
    `  monitor) exec 9>&-; echo $$ > '${bin}/monitor-pid'`,
    "           echo 'Monitoring signals on object /org/freedesktop/Notifications owned by org.freedesktop.Notifications'",
    "           echo 'The name org.freedesktop.Notifications is owned by :1.42'",
    `           exec tail --pid="$PPID" -n +1 -f '${signals}' ;;`,
    "  *) exit 1 ;;",
    "esac",
  ].join("\n") + "\n", { mode: 0o755 });
  const calls = () => fs.readFileSync(argv, "utf8").split("\n").filter(Boolean).map((line) => line.split("\x1f").slice(0, -1));
  return { bin, signals, calls, env: { ...process.env, PATH: `${bin}${path.delimiter}${process.env.PATH}` } };
}

const notice = (o: Partial<Notice> = {}): Notice => ({ summary: "fix-auth", body: "needs your input", actions: ["Allow once", "Deny", "Open"], expireMs: 18000, ...o });
const notifyCalls = (stub: Stub) => stub.calls().filter((args) => args[0] === "call");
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

test("a notification's action comes back as its index", linuxOnly, async () => {
  const stub = stubGdbus();
  const logs: string[] = [];
  const notes = new DesktopNotifications(stub.env, (m) => void logs.push(m));
  try {
    const answer = notes.show(notice());
    assert.ok(await until(() => notifyCalls(stub).length === 1, 10000), "Notify called");
    assert.deepEqual(stub.calls().map((args) => args[0]), ["monitor", "call"], "the monitor first, then Notify");
    // (the click can come before Notify's answer is read: it still counts)
    fs.appendFileSync(stub.signals, invoked(7, "1") + closed(7, 2));
    assert.equal(await answer, 1, "Deny");
    assert.deepEqual(logs, []);
  } finally {
    notes.dispose();
  }
});

test("the default action is Open's", linuxOnly, async () => {
  const stub = stubGdbus();
  const notes = new DesktopNotifications(stub.env, () => undefined);
  try {
    const answer = notes.show(notice({ actions: ["Reply…", "Open"] }));
    assert.ok(await until(() => notifyCalls(stub).length === 1, 10000));
    assert.equal(notifyCalls(stub)[0][13], "['0', 'Reply…', '1', 'Open', 'default', '']", "Open is also the notification's own click");
    fs.appendFileSync(stub.signals, invoked(7, "default") + closed(7, 2));
    assert.equal(await answer, 1, "Open");
    // with no action called Open, no default action
    const other = notes.show(notice({ actions: ["Show Chats"] }));
    assert.ok(await until(() => notifyCalls(stub).length === 2, 10000));
    assert.equal(notifyCalls(stub)[1][13], "['0', 'Show Chats']");
    fs.appendFileSync(stub.signals, invoked(8, "0"));
    assert.equal(await other, 0);
    // a question with an option named Open: the click on the notification is the Notifier's own Open, which comes last
    const question = notes.show(notice({ actions: ["Open", "Draft", "Other…", "Open"] }));
    assert.ok(await until(() => notifyCalls(stub).length === 3, 10000));
    fs.appendFileSync(stub.signals, invoked(9, "default"));
    assert.equal(await question, 3);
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
// that name (the app run from a checkout, no rpm installed), none: a name no icon has shows a blank page (release 4: the
// app's id was given, which no icon is named)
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

// Expired isn't dismissed (the Task 4 review's ruling 2): it stays open, as VS Code's toast goes into its notification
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
    fs.appendFileSync(stub.signals, invoked(3, "0") + closed(3, 2) + `${SIGNALS}.ActivationToken (uint32 7, 'x')\n`);
    fs.appendFileSync(stub.signals, closed(7, 1));
    assert.equal(await settled(expiring), pending, "expired: still open");
    fs.appendFileSync(stub.signals, invoked(7, "1"));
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
  const notes = new DesktopNotifications(stub.env, (m) => void logs.push(m));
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
    fs.appendFileSync(stub.signals, invoked(8, "2"));
    assert.equal(await next, 2);
    assert.deepEqual(stub.calls().map((args) => args[0]), ["monitor", "call", "monitor", "call"]);
  } finally {
    notes.dispose();
  }
});

test('no gdbus: "unshown", said once', linuxOnly, async () => {
  const empty = fs.mkdtempSync(path.join(testEnvironment().root, "no-gdbus-"));
  const logs: string[] = [];
  const notes = new DesktopNotifications({ ...process.env, PATH: empty }, (m) => void logs.push(m));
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
  const failing = new DesktopNotifications(stub.env, (m) => void logs.push(m));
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
    fs.appendFileSync(stub.signals, invoked(7, "0"));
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
    fs.appendFileSync(stub.signals, invoked(7, "0"));
    assert.equal(await first, 0, "Allow once, from the history after lunch");
    // 51 expired: the oldest answers null, the newest 50 stay
    const shown: Promise<number | null | "unshown">[] = [];
    for (let n = 1; n <= 51; n++) {
      shown.push(notes.show(notice()));
      assert.ok(await until(() => notifyCalls(stub).length === n + 1, 10000));
      fs.appendFileSync(stub.signals, closed(7 + n, 1));
      assert.ok(await until(() => expiredOf(notes, 7 + n) > 0, 10000), `the ${n}th: Notify answered, its expiry heard`);
    }
    assert.equal(await awaited(shown[0]), null, "the oldest of 51 expired");
    assert.equal(await settled(shown[1]), pending);
    fs.appendFileSync(stub.signals, invoked(9, "1"));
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
    fs.appendFileSync(stub.signals, invoked(7, "1"));
    assert.equal(await newer, 1);
  } finally {
    mock.timers.reset();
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
    fs.appendFileSync(stub.signals, invoked(7, "0"));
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
    fs.appendFileSync(stub.signals, invoked(8, "1"));
    assert.equal(await awaited(second), 1);
  } finally {
    notes.dispose();
  }
});
