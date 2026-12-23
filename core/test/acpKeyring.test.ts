// The desktop keyring through secret-tool. Never the real one: every test gives its own run (a spy), or runs a stand-in
// secret-tool script with PATH set to a temporary folder alone; the real runner's tests run cat, sh and a program
// that isn't there.
import { afterEach, beforeEach, test } from "node:test";
import * as assert from "node:assert/strict";
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { readFileSync } from "node:fs";
import { constants } from "node:os";
import { type KeyringDeps, NO_KEY_FOUND, NOT_RUN, secretToolKeyring, secretToolRun, TIMED_OUT } from "../src/agents/acp/keyring";

const KEY = "sk-test-not-a-key";
const ID = "0123456789abcdef".repeat(4); // (servers.ts serverId: the address's whole sha256)

let tmp = "";
let env: NodeJS.ProcessEnv = {};
beforeEach(() => {
  tmp = mkdtempSync(join(tmpdir(), "acp-keyring-"));
  // (a folder on PATH with a secret-tool that's never run, and a session bus where GLib looks: $XDG_RUNTIME_DIR/bus)
  writeFileSync(join(tmp, "secret-tool"), "#!/bin/sh\nexit 99\n");
  chmodSync(join(tmp, "secret-tool"), 0o755);
  writeFileSync(join(tmp, "bus"), "");
  env = { PATH: tmp, XDG_RUNTIME_DIR: tmp };
});
afterEach(() => rmSync(tmp, { recursive: true, force: true }));

type Call = { file: string; args: string[]; stdin?: string };
type Answer = { code: number; stdout: string; said?: boolean };
function spy(answer: (c: Call) => Answer = () => ({ code: 0, stdout: "" })) {
  const calls: Call[] = [];
  const run: NonNullable<KeyringDeps["run"]> = async (file, args, stdin) => {
    const c = { file, args: [...args], stdin };
    calls.push(c);
    return answer(c);
  };
  return { run, calls };
}

test("store: the key on secret-tool's stdin, never in its arguments; the item's label and attributes", async () => {
  const { run, calls } = spy();
  await secretToolKeyring({ run, env }).store(ID, "Lab server", KEY);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].file, "secret-tool");
  assert.deepEqual(calls[0].args, ["store", "--label", "Talpy Den: Lab server", "service", "talpy-den", "server", ID]);
  assert.equal(calls[0].stdin, KEY, "the key exactly, with no newline after it");
  assert.ok(!calls[0].args.some((a) => a.includes(KEY)), "no argument holds the key");
});

test("store: a label on one line; a refusal says the exit code and never the key", async () => {
  const { run, calls } = spy(() => ({ code: 1, stdout: KEY }));
  const keyring = secretToolKeyring({ run, env });
  await assert.rejects(keyring.store(ID, "Lab\nserver", KEY), (e: Error) => {
    assert.match(e.message, /\(secret-tool exit 1\)/);
    assert.ok(!e.message.includes(KEY) && !String(e.stack).includes(KEY), "no key text in the error");
    return true;
  });
  assert.equal(calls[0].args[2], "Talpy Den: Lab server");
});

test("store: no key, or one over more than a line, is refused before anything runs", async () => {
  const { run, calls } = spy();
  const keyring = secretToolKeyring({ run, env });
  await assert.rejects(keyring.store(ID, "Lab", ""), /No key/);
  for (const bad of [`${KEY}\n`, `${KEY}\rmore`, `a\0b`]) {
    await assert.rejects(keyring.store(ID, "Lab", bad), (e: Error) => !e.message.includes(KEY));
  }
  assert.equal(calls.length, 0);
});

test("only a server's id is an attribute: anything else (an option, a space) runs nothing", async () => {
  const { run, calls } = spy();
  const keyring = secretToolKeyring({ run, env });
  for (const id of ["--label=x", ID.toUpperCase(), ID.slice(1), `${ID}0`, `${ID.slice(1)} `, "0123456789ab", ""]) {
    await assert.rejects(keyring.store(id, "Lab", KEY));
    await assert.rejects(keyring.lookup(id));
    await assert.rejects(keyring.clear(id));
  }
  assert.equal(calls.length, 0);
});

test("lookup: what secret-tool prints, one final newline taken off; exit 1 is none", async () => {
  let answer: Answer = { code: 0, stdout: `${KEY}\n` };
  const { run, calls } = spy(() => answer);
  const keyring = secretToolKeyring({ run, env });
  assert.equal(await keyring.lookup(ID), KEY);
  assert.deepEqual(calls[0].args, ["lookup", "service", "talpy-den", "server", ID]);
  assert.ok(!calls[0].stdin, "nothing on its stdin");
  answer = { code: 0, stdout: KEY };
  assert.equal(await keyring.lookup(ID), KEY, "no newline (stdout isn't a terminal): as it is");
  answer = { code: 0, stdout: "two\n\n" };
  assert.equal(await keyring.lookup(ID), "two\n", "only one newline taken off");
  answer = { code: 1, stdout: "" };
  assert.equal(await keyring.lookup(ID), null);
  answer = { code: 1, stdout: "", said: false };
  assert.equal(await keyring.lookup(ID), null, "exit 1 saying nothing: none found (a locked keyring too)");
  answer = { code: 0, stdout: "" };
  assert.equal(await keyring.lookup(ID), null, "an empty secret is none");
});

test("lookup: another exit code fails, saying the code and never what was printed", async () => {
  for (const code of [2, NOT_RUN]) {
    const { run } = spy(() => ({ code, stdout: `${KEY}\n` }));
    await assert.rejects(secretToolKeyring({ run, env }).lookup(ID), (e: Error) => {
      assert.ok(!e.message.includes(KEY) && !String(e.stack).includes(KEY), "no key text in the error");
      return true;
    });
  }
});

// secret-tool says nothing when it found no key, which may also be a locked keyring whose unlock prompt was dismissed,
// and why on stderr when it couldn't look (no keyring, a D-Bus error): only whether it said anything is known, never what
test("lookup: exit 1 with words on stderr is a failure, not 'no key'; a signal too", async () => {
  for (const answer of [{ code: 1, stdout: "", said: true }, { code: 128 + constants.signals.SIGTERM, stdout: "" }, { code: TIMED_OUT, stdout: "" }]) {
    const { run } = spy(() => answer);
    await assert.rejects(secretToolKeyring({ run, env }).lookup(ID), /The desktop keyring couldn't be read/, JSON.stringify(answer));
  }
});

// Looked up first (libsecret's lookup asks to unlock a locked keyring; its clear passes locked items by, exits 1 and
// says nothing, the same as for none), then cleared whatever it said: removed (true); none found (a server you added
// with no key, or a keyring left locked): false, never said to be removed, its clear run all the same (a key it can
// reach goes); a clear that fails after a key was found: a failure
test("clear: looked up first, then secret-tool clear with the server's attributes; none found is false, a failure says its exit code", async () => {
  let answers: Answer[] = [];
  const { run, calls } = spy(() => answers.shift() ?? { code: 0, stdout: "" });
  const keyring = secretToolKeyring({ run, env });
  answers = [{ code: 0, stdout: `${KEY}\n` }, { code: 0, stdout: "" }];
  assert.equal(await keyring.clear(ID), true);
  assert.deepEqual(calls.map((c) => c.args), [["lookup", "service", "talpy-den", "server", ID], ["clear", "service", "talpy-den", "server", ID]]);
  for (const nothing of [{ code: 1, stdout: "" }, { code: 1, stdout: "", said: false }, { code: 0, stdout: "" }]) {
    for (const cleared of [{ code: 0, stdout: "" }, { code: 1, stdout: "" }]) {
      calls.length = 0;
      answers = [nothing, cleared];
      assert.equal(await keyring.clear(ID), false);
      assert.deepEqual(calls.map((c) => c.args), [["lookup", "service", "talpy-den", "server", ID], ["clear", "service", "talpy-den", "server", ID]],
        "cleared all the same");
    }
  }
  answers = [{ code: 0, stdout: KEY }, { code: 1, stdout: "" }];
  await assert.rejects(keyring.clear(ID), /The desktop keyring didn't remove the key \(secret-tool exit 1\)/, "found, then not removed");
  answers = [{ code: 0, stdout: KEY }, { code: 1, stdout: "", said: true }];
  await assert.rejects(keyring.clear(ID), /\(secret-tool exit 1\)/);
  for (const code of [2, NOT_RUN, TIMED_OUT, 128 + constants.signals.SIGTERM]) {
    answers = [{ code: 0, stdout: KEY }, { code, stdout: "" }];
    await assert.rejects(keyring.clear(ID), /The desktop keyring didn't remove the key/, String(code));
  }
  answers = [{ code: 2, stdout: "" }];
  await assert.rejects(keyring.clear(ID), /The desktop keyring couldn't be read/, "a lookup that failed");
  assert.match(NO_KEY_FOUND, /^No key found in the keyring \(it may be locked\)\.$/);
});

// list: the Secret Service's own search (gdbus: SearchItems on {service: talpy-den}), then each item's attributes
// (Properties.Get Attributes), never its secret; gdbus prints an array of object paths with its type first, or @ao [] for
// none. An item locked, an answer that isn't one, gdbus missing or failing: null, whose keys can't be told
test("list: the servers whose keys the keyring holds, from its search and each item's attributes, never a secret; a locked item or a failure is null", async () => {
  const ID2 = "fedcba9876543210".repeat(4);
  const [P1, P2, P3] = ["12", "13", "14"].map((n) => `/org/freedesktop/secrets/collection/login/${n}`);
  let search = `([objectpath '${P1}', '${P2}', '${P3}'], @ao [])\n`;
  let attributes: Record<string, Answer> = {
    [P1]: { code: 0, stdout: `(<{'server': '${ID}', 'service': 'talpy-den', 'xdg:schema': 'org.freedesktop.Secret.Generic'}>,)\n` },
    [P2]: { code: 0, stdout: `(<{'service': 'talpy-den', 'server': '${ID2}'}>,)\n` },
    [P3]: { code: 0, stdout: `(<{'service': 'talpy-den', 'server': 'not-an-id'}>,)\n` }, // (not one of Talpy Den's: left out)
  };
  const { run, calls } = spy((c) => (c.args.includes("org.freedesktop.Secret.Service.SearchItems") ? { code: 0, stdout: search }
    : attributes[c.args[c.args.indexOf("--object-path") + 1]] ?? { code: 1, stdout: "" }));
  const keyring = secretToolKeyring({ run, env });
  assert.deepEqual(await keyring.list(), [ID, ID2]);
  const call = ["call", "--session", "--timeout", "10", "--dest", "org.freedesktop.secrets", "--object-path"];
  assert.deepEqual(calls.map((c) => [c.file, ...c.args]), [
    ["gdbus", ...call, "/org/freedesktop/secrets", "--method", "org.freedesktop.Secret.Service.SearchItems", "{'service': 'talpy-den'}"],
    ...[P1, P2, P3].map((p) => ["gdbus", ...call, p, "--method", "org.freedesktop.DBus.Properties.Get", "org.freedesktop.Secret.Item", "Attributes"]),
  ]);
  assert.ok(!calls.some((c) => c.args.some((a) => /GetSecret|Unlock|Prompt/i.test(a))), "no secret read, nothing unlocked");
  search = "(@ao [], @ao [])\n";
  assert.deepEqual(await keyring.list(), [], "none");
  search = `(@ao [], [objectpath '${P1}'])\n`;
  assert.equal(await keyring.list(), null, "one locked: whose it is can't be told");
  search = `([objectpath '${P1}'], @ao [])\n`;
  attributes = {};
  assert.equal(await keyring.list(), null, "an item's attributes that couldn't be read");
  for (const answer of [{ code: NOT_RUN, stdout: "" }, { code: 1, stdout: "", said: true }, { code: 0, stdout: "not an answer" }]) {
    const other = spy(() => answer);
    assert.equal(await secretToolKeyring({ run: other.run, env }).list(), null, JSON.stringify(answer));
  }
  const noBus = spy();
  assert.equal(await secretToolKeyring({ run: noBus.run, env: { PATH: tmp } }).list(), null);
  assert.equal(noBus.calls.length, 0, "no bus: nothing runs");
});

// A stand-in secret-tool that does what libsecret does with a locked keyring (the real one is never on this PATH):
// lookup asks to unlock it (unlocked if this test says the password is typed, else dismissed: exit 1, nothing said);
// clear removes only unlocked items (a locked one stays: exit 1, nothing said)
test("clear on a locked keyring: never removed while the key stays; removed once its lookup unlocked it", async () => {
  const [locked, key, typed] = ["locked", "key", "typed"].map((f) => join(tmp, f));
  writeFileSync(join(tmp, "secret-tool"), [
    "#!/bin/sh",
    "PATH=/usr/bin:/bin", // (its own commands: rm, cat)
    `case "$1" in`,
    `  lookup) if [ -e "${locked}" ]; then [ -e "${typed}" ] || exit 1; rm -f "${locked}"; fi`,
    `          [ -e "${key}" ] || exit 1; cat "${key}"; exit 0 ;;`,
    `  clear) [ -e "${locked}" ] && exit 1; [ -e "${key}" ] || exit 1; rm -f "${key}"; exit 0 ;;`,
    "esac",
    "exit 2",
  ].join("\n"));
  chmodSync(join(tmp, "secret-tool"), 0o755);
  const keyring = secretToolKeyring({ env });
  writeFileSync(key, `${KEY}\n`);
  writeFileSync(locked, "");
  assert.equal(await keyring.clear(ID), false, "unlock dismissed: not said to be removed");
  assert.equal(readFileSync(key, "utf8"), `${KEY}\n`, "(the key still there, locked)");
  writeFileSync(typed, "");
  assert.equal(await keyring.clear(ID), true, "unlocked at its lookup: removed");
  assert.throws(() => readFileSync(key), "gone");
  assert.equal(await keyring.clear(ID), false, "none there now");
});

test("available: secret-tool on PATH and a session bus, found without running anything", async () => {
  const { run, calls } = spy();
  assert.equal(await secretToolKeyring({ run, env }).available(), true, "PATH's secret-tool, $XDG_RUNTIME_DIR/bus");
  assert.equal(await secretToolKeyring({ run, env: { PATH: tmp, DBUS_SESSION_BUS_ADDRESS: "unix:path=/run/user/1000/bus" } }).available(), true,
    "the bus's address set: GLib's to reach");
  assert.equal(await secretToolKeyring({ run, env: { ...env, PATH: join(tmp, "nowhere") } }).available(), false, "no secret-tool");
  assert.equal(await secretToolKeyring({ run, env: { ...env, PATH: `relative/dir:${join(tmp, "nowhere")}` } }).available(), false, "a relative PATH entry isn't looked in");
  // (a ~ entry in HOME, as the run's own PATH has it: absolutePath, the one rule for both)
  mkdirSync(join(tmp, "bin"));
  writeFileSync(join(tmp, "bin", "secret-tool"), "#!/bin/sh\nexit 99\n");
  chmodSync(join(tmp, "bin", "secret-tool"), 0o755);
  assert.equal(await secretToolKeyring({ run, env: { ...env, PATH: "~/bin", HOME: tmp } }).available(), true, "a ~ entry: HOME's");
  rmSync(join(tmp, "bus"));
  assert.equal(await secretToolKeyring({ run, env }).available(), false, "no bus: no address, and none at $XDG_RUNTIME_DIR/bus");
  assert.equal(await secretToolKeyring({ run, env: { PATH: tmp } }).available(), false, "no bus: nothing says where");
  writeFileSync(join(tmp, "bus"), "");
  chmodSync(join(tmp, "secret-tool"), 0o644);
  assert.equal(await secretToolKeyring({ run, env }).available(), false, "a secret-tool that can't run");
  assert.equal(calls.length, 0, "nothing ran");
});

test("with no session bus, nothing runs: GLib would start a bus of its own on X11", async () => {
  const { run, calls } = spy(() => ({ code: 0, stdout: KEY }));
  const keyring = secretToolKeyring({ run, env: { PATH: tmp } });
  await assert.rejects(keyring.store(ID, "Lab", KEY), (e: Error) => /keyring/i.test(e.message) && !e.message.includes(KEY));
  await assert.rejects(keyring.lookup(ID), /keyring/i);
  await assert.rejects(keyring.clear(ID), /keyring/i);
  assert.equal(calls.length, 0);
});

// One environment: where secret-tool and the bus are looked for is where it runs (no run given: the real one, on env)
test("with no run given, the real runner runs on the same environment available() looked in", async () => {
  // (a stand-in secret-tool: it notes its arguments and stdin, and prints a key that isn't one; the real one is
  // never on this PATH)
  writeFileSync(join(tmp, "secret-tool"), [
    "#!/bin/sh",
    `printf '%s\\n' "$@" > "${join(tmp, "args")}"`,
    `IFS= read -r line; printf '%s' "$line" > "${join(tmp, "stdin")}"`,
    `[ "$1" = lookup ] && printf '%s\\n' '${KEY}'`,
    "exit 0",
  ].join("\n"));
  chmodSync(join(tmp, "secret-tool"), 0o755);
  const keyring = secretToolKeyring({ env });
  assert.equal(await keyring.available(), true);
  assert.equal(await keyring.lookup(ID), KEY);
  assert.equal(readFileSync(join(tmp, "args"), "utf8"), ["lookup", "service", "talpy-den", "server", ID, ""].join("\n"));
  await keyring.store(ID, "Lab", KEY);
  assert.equal(readFileSync(join(tmp, "stdin"), "utf8"), KEY);
  assert.ok(!readFileSync(join(tmp, "args"), "utf8").includes(KEY), "never an argument");
  // (another PATH: no secret-tool there, so none runs)
  await assert.rejects(secretToolKeyring({ env: { ...env, PATH: join(tmp, "nowhere") } }).lookup(ID), /couldn't start\. It's in the package libsecret-tools \(Ubuntu, Debian\) or libsecret \(Fedora\)\.$/);
});

test("the real runner: stdin written and closed, stdout read, a program that isn't there is NOT_RUN; nothing logged", async () => {
  const logged: unknown[] = [];
  const saved = { log: console.log, error: console.error, warn: console.warn, info: console.info, write: process.stderr.write };
  console.log = console.error = console.warn = console.info = (...a: unknown[]) => void logged.push(a);
  process.stderr.write = ((chunk: unknown) => (logged.push(chunk), true)) as typeof process.stderr.write;
  try {
    const run = secretToolRun({ PATH: process.env.PATH ?? "/usr/bin:/bin" });
    assert.deepEqual(await run("cat", [], KEY), { code: 0, stdout: KEY, said: false });
    assert.deepEqual(await run("sh", ["-c", "exit 3"]), { code: 3, stdout: "", said: false });
    assert.equal((await run(join(tmp, "not-there"), ["lookup"])).code, NOT_RUN);
    // (stderr: only whether it said anything, never its words)
    const said = await run("sh", ["-c", "echo oops words >&2; exit 1"]);
    assert.deepEqual(said, { code: 1, stdout: "", said: true });
    assert.ok(!JSON.stringify(said).includes("oops"));
    assert.equal((await run("sh", ["-c", "exit 1"])).said, false);
  } finally {
    Object.assign(console, { log: saved.log, error: saved.error, warn: saved.warn, info: saved.info });
    process.stderr.write = saved.write;
  }
  assert.deepEqual(logged, []);
});

test("the real runner: a signal is 128 + its number; one too slow is TIMED_OUT, at once", async () => {
  const run = secretToolRun({ PATH: process.env.PATH ?? "/usr/bin:/bin" }, 100);
  assert.equal((await run("sh", ["-c", "kill -TERM $$"])).code, 128 + constants.signals.SIGTERM);
  const started = Date.now();
  assert.deepEqual(await run("sh", ["-c", "sleep 5"]), { code: TIMED_OUT, stdout: "" });
  assert.ok(Date.now() - started < 2000, "not after the sleep");
});

// An empty PATH entry (a trailing ":") or a relative one is the working folder: available() looks in absolute folders
// only, and so does what runs, so the key never goes to a secret-tool there
test("the real runner never runs a secret-tool in the working folder (PATH's empty or relative entry)", async () => {
  writeFileSync(join(tmp, "secret-tool"), `#!/bin/sh\n[ "$1" = lookup ] && printf '%s\\n' '${KEY}'\nexit 0\n`);
  chmodSync(join(tmp, "secret-tool"), 0o755);
  const work = mkdtempSync(join(tmpdir(), "acp-keyring-work-"));
  const planted = "#!/bin/sh\necho planted-key\nexit 0\n";
  for (const file of [join(work, "secret-tool"), join(work, "rel", "secret-tool")]) {
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, planted);
    chmodSync(file, 0o755);
  }
  const was = process.cwd();
  process.chdir(work);
  try {
    for (const PATH of [`:${tmp}`, `rel:${tmp}`]) {
      const keyring = secretToolKeyring({ env: { ...env, PATH } });
      assert.equal(await keyring.available(), true, PATH);
      assert.equal(await keyring.lookup(ID), KEY, PATH);
    }
  } finally {
    process.chdir(was);
    rmSync(work, { recursive: true, force: true });
  }
});
