// Whether the screen is locked (core/src/platform/linux/lock.ts), as the core tells its pages: asked once, then
// followed through org.freedesktop.ScreenSaver's ActiveChanged, through gdbus. A gdbus of the test's own is first
// on PATH (its GetActive answers locked; its monitor follows a file the test writes the signals into), so nothing
// here reaches the session bus.

import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { after, test } from "node:test";
import { LockWatch, monitorCommand } from "../src/platform/linux/lock";
import { sleep, until } from "./support/modes";

const linuxOnly = { skip: process.platform !== "linux" && "the lock is the Linux desktop's" };

const root = fs.mkdtempSync(path.join(os.tmpdir(), "talpy-den-lock-"));
after(() => fs.rmSync(root, { recursive: true, force: true }));

// A gdbus whose GetActive answers active (locked), and whose monitor prints what gdbus monitor prints, then each
// line written to signals (it ends with its parent). Without a screen locker (missing): GetActive fails as gdbus
// does when nothing owns the name, and the monitor says so and waits
function fakeGdbus(missing = false): { bin: string; signals: string; asked: string } {
  const bin = fs.mkdtempSync(path.join(root, "bin-"));
  const signals = path.join(bin, "signals");
  const asked = path.join(bin, "asked");
  fs.writeFileSync(signals, "");
  const owner = missing ? "The name org.freedesktop.ScreenSaver does not have an owner" : "The name org.freedesktop.ScreenSaver is owned by :1.42";
  fs.writeFileSync(path.join(bin, "gdbus"), [
    "#!/bin/sh",
    `printf '%s\\n' "$*" >> '${asked}'`,
    'case "$1" in',
    missing
      ? "  call) echo 'Error: GDBus.Error:org.freedesktop.DBus.Error.ServiceUnknown: The name is not activatable' >&2; exit 1 ;;"
      : '  call) echo "(true,)" ;;',
    "  monitor) echo 'Monitoring signals on object /ScreenSaver owned by org.freedesktop.ScreenSaver'",
    `           echo '${owner}'`,
    `           exec tail --pid="$PPID" -n +1 -f '${signals}' ;;`,
    "  *) exit 1 ;;",
    "esac",
  ].join("\n") + "\n", { mode: 0o755 });
  return { bin, signals, asked };
}

// The fake gdbus's monitor this process runs (the tail that follows signals)
function monitorOf(signals: string): number | undefined {
  return fs.readdirSync("/proc").filter((p) => /^\d+$/.test(p)).map(Number).find((pid) => {
    try {
      const stat = fs.readFileSync(`/proc/${pid}/stat`, "utf8");
      return Number(stat.slice(stat.lastIndexOf(")") + 2).split(" ")[1]) === process.pid
        && fs.readFileSync(`/proc/${pid}/cmdline`, "utf8").split("\0").includes(signals);
    } catch {
      return false;
    }
  });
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

test("the name missing: never locked, said once", linuxOnly, async () => {
  const { bin } = fakeGdbus(true);
  const logs: string[] = [];
  const told: boolean[] = [];
  const watch = watchWith(`${bin}:${process.env.PATH}`, (m) => void logs.push(m));
  watch.onDidChange((locked) => void told.push(locked));
  try {
    assert.ok(await until(() => logs.length > 0, 10000), "said");
    await sleep(300);
    assert.deepEqual(logs, ["The screen's lock isn't followed (org.freedesktop.ScreenSaver didn't answer): the pages move as if it weren't locked"]);
    assert.equal(watch.locked, false);
    assert.deepEqual(told, []);
  } finally {
    watch.dispose();
  }
});

// The monitor gone (the session bus restarted, gdbus killed): what it would have told can't come, so the pages
// aren't left hidden
test("the monitor ended: unlocked from then on, said once", linuxOnly, async () => {
  const { bin, signals } = fakeGdbus();
  const logs: string[] = [];
  const told: boolean[] = [];
  const watch = watchWith(`${bin}:${process.env.PATH}`, (m) => void logs.push(m));
  watch.onDidChange((locked) => void told.push(locked));
  try {
    assert.ok(await until(() => watch.locked && monitorOf(signals) !== undefined, 10000), "locked, and followed");
    process.kill(monitorOf(signals)!, "SIGTERM");
    assert.ok(await until(() => !watch.locked, 10000), "unlocked");
    await sleep(300);
    assert.deepEqual(told, [true, false]);
    assert.deepEqual(logs, ["The screen's lock isn't followed (gdbus monitor ended): the pages move as if it weren't locked"]);
  } finally {
    watch.dispose();
  }
});

// The monitor runs under util-linux's setpriv --pdeathsig TERM when it's on PATH (with gdbus): it then ends with the
// core even when the core is killed by a signal, as KillMode=process leaves it be; without setpriv, gdbus itself
test("the monitor runs under setpriv --pdeathsig when there's one, else gdbus itself", linuxOnly, async () => {
  const { bin, signals } = fakeGdbus();
  const withSetpriv = fs.mkdtempSync(path.join(root, "setpriv-"));
  const ran = path.join(withSetpriv, "ran");
  fs.writeFileSync(path.join(withSetpriv, "setpriv"), `#!/bin/sh\nprintf '%s\\n' "$*" >> '${ran}'\nshift 2\nexec "$@"\n`, { mode: 0o755 });
  const watched = ["monitor", "--session", "--dest", "org.freedesktop.ScreenSaver", "--object-path", "/ScreenSaver"];
  assert.deepEqual(monitorCommand("gdbus", `${withSetpriv}:${bin}`), [path.join(withSetpriv, "setpriv"), "--pdeathsig", "TERM", path.join(bin, "gdbus"), ...watched]);
  assert.deepEqual(monitorCommand("gdbus", bin), ["gdbus", ...watched], "no setpriv: gdbus itself");
  assert.deepEqual(monitorCommand("gdbus", withSetpriv), ["gdbus", ...watched], "no gdbus: as before (its spawn fails, said)");
  // (and it runs so: the stub setpriv ran with gdbus's monitor, which followed the signals)
  const watch = watchWith(`${withSetpriv}:${bin}:${process.env.PATH}`, () => undefined);
  try {
    assert.ok(await until(() => watch.locked, 10000));
    fs.appendFileSync(signals, activeChanged(false));
    assert.ok(await until(() => !watch.locked, 10000), "the monitor under setpriv follows");
    // (its check, once: whether it takes --pdeathsig, with true by its path, never by name; then the monitor)
    const [check, ...rest] = fs.readFileSync(ran, "utf8").split("\n").filter(Boolean);
    assert.match(check, /^--pdeathsig TERM \/\S*\/true$/);
    assert.deepEqual(rest, [`--pdeathsig TERM ${path.join(bin, "gdbus")} ${watched.join(" ")}`]);
  } finally {
    watch.dispose();
  }
});

// util-linux before 2.33 has a setpriv without --pdeathsig: it's tried once (setpriv --pdeathsig TERM true), and
// one that can't is never used
test("a setpriv without --pdeathsig isn't used", linuxOnly, () => {
  const { bin } = fakeGdbus();
  const old = fs.mkdtempSync(path.join(root, "old-setpriv-"));
  fs.writeFileSync(path.join(old, "setpriv"), "#!/bin/sh\necho \"setpriv: unrecognized option '--pdeathsig'\" >&2\nexit 1\n", { mode: 0o755 });
  const watched = ["monitor", "--session", "--dest", "org.freedesktop.ScreenSaver", "--object-path", "/ScreenSaver"];
  assert.deepEqual(monitorCommand("gdbus", `${old}:${bin}`), ["gdbus", ...watched]);
});

// A monitor under setpriv that ends before it said anything (setpriv couldn't run it so): gdbus itself instead, so the
// lock is still followed, and an unlock is seen
test("a monitor under setpriv that ends before a word: gdbus itself instead", linuxOnly, async () => {
  const { bin, signals } = fakeGdbus();
  const odd = fs.mkdtempSync(path.join(root, "odd-setpriv-"));
  // (its own check passes: "true" runs; anything else it refuses at once, saying nothing on stdout)
  fs.writeFileSync(path.join(odd, "setpriv"), '#!/bin/sh\nfor last; do :; done\n[ "$last" = true ] && exit 0\necho "setpriv: refused" >&2\nexit 1\n', { mode: 0o755 });
  const logs: string[] = [];
  const watch = watchWith(`${odd}:${bin}:${process.env.PATH}`, (m) => void logs.push(m));
  try {
    assert.ok(await until(() => watch.locked, 10000), "GetActive: locked");
    await sleep(300); // (the wrapped monitor has ended by now, and gdbus itself took its place)
    fs.appendFileSync(signals, activeChanged(false));
    assert.ok(await until(() => !watch.locked, 10000), "the unlock is seen");
    assert.deepEqual(logs, [], "nothing to say: the lock is followed");
  } finally {
    watch.dispose();
  }
});
