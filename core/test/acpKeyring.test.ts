// The desktop keyring through secret-tool. Never the real one: every test gives its own run (a spy), and the one test
// of the real runner runs cat and a program that isn't there, never secret-tool.
import { afterEach, beforeEach, test } from "node:test";
import * as assert from "node:assert/strict";
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type KeyringDeps, NOT_RUN, secretToolKeyring, secretToolRun } from "../src/agents/acp/keyring";

const KEY = "sk-test-not-a-key";
const ID = "0123456789ab";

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
function spy(answer: (c: Call) => { code: number; stdout: string } = () => ({ code: 0, stdout: "" })) {
  const calls: Call[] = [];
  const run: KeyringDeps["run"] = async (file, args, stdin) => {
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
  for (const id of ["--label=x", "0123456789AB", "0123456789a", "0123456789abc", "0123456789a ", ""]) {
    await assert.rejects(keyring.store(id, "Lab", KEY));
    await assert.rejects(keyring.lookup(id));
    await assert.rejects(keyring.clear(id));
  }
  assert.equal(calls.length, 0);
});

test("lookup: what secret-tool prints, one final newline taken off; exit 1 is none", async () => {
  let answer = { code: 0, stdout: `${KEY}\n` };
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

test("clear: secret-tool clear with the server's attributes; a failure says its exit code", async () => {
  let code = 0;
  const { run, calls } = spy(() => ({ code, stdout: "" }));
  const keyring = secretToolKeyring({ run, env });
  await keyring.clear(ID);
  assert.deepEqual(calls[0].args, ["clear", "service", "talpy-den", "server", ID]);
  code = 1;
  await assert.rejects(keyring.clear(ID), /\(secret-tool exit 1\)/);
});

test("available: secret-tool on PATH and a session bus, found without running anything", async () => {
  const { run, calls } = spy();
  assert.equal(await secretToolKeyring({ run, env }).available(), true, "PATH's secret-tool, $XDG_RUNTIME_DIR/bus");
  assert.equal(await secretToolKeyring({ run, env: { PATH: tmp, DBUS_SESSION_BUS_ADDRESS: "unix:path=/run/user/1000/bus" } }).available(), true,
    "the bus's address set: GLib's to reach");
  assert.equal(await secretToolKeyring({ run, env: { ...env, PATH: join(tmp, "nowhere") } }).available(), false, "no secret-tool");
  assert.equal(await secretToolKeyring({ run, env: { ...env, PATH: "relative/dir" } }).available(), false, "a relative PATH entry isn't looked in");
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

test("the real runner: stdin written and closed, stdout read, a program that isn't there is NOT_RUN; nothing logged", async () => {
  const logged: unknown[] = [];
  const saved = { log: console.log, error: console.error, warn: console.warn, info: console.info, write: process.stderr.write };
  console.log = console.error = console.warn = console.info = (...a: unknown[]) => void logged.push(a);
  process.stderr.write = ((chunk: unknown) => (logged.push(chunk), true)) as typeof process.stderr.write;
  try {
    const run = secretToolRun({ PATH: process.env.PATH ?? "/usr/bin:/bin" });
    assert.deepEqual(await run("cat", [], KEY), { code: 0, stdout: KEY });
    assert.deepEqual(await run("sh", ["-c", "exit 3"]), { code: 3, stdout: "" });
    assert.equal((await run(join(tmp, "not-there"), ["lookup"])).code, NOT_RUN);
  } finally {
    Object.assign(console, { log: saved.log, error: saved.error, warn: saved.warn, info: saved.info });
    process.stderr.write = saved.write;
  }
  assert.deepEqual(logged, []);
});
