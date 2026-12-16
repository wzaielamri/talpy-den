// A chat opened in a terminal of a Remote-SSH window runs on the window's
// host, where VS Code can't look at the terminal's shell: until the host's
// next check lists the chat, a second click shows that terminal instead of
// resuming the chat again next to it.

import assert from "node:assert/strict";
import * as fs from "node:fs";
import { mock, test } from "node:test";
import * as vscode from "vscode";
import { FakeHost } from "../../core/test/fakeHost";
import { host } from "./useHost";
import type { Backend } from "../../core/src/agents/claudeCode/backend";
import { Dashboard } from "../../core/src/dashboard";
import type { Notifier } from "../../core/src/notify";
import { demoState } from "../../core/src/shared/demo";
import { Terminals } from "../src/terminals";
import { asPaste } from "../../core/src/terminal";
import { VsCodeEditor } from "../src/vscodeEditor";

const stub = vscode as unknown as typeof import("./vscode-stub");
const NOW = 1_800_000_000_000;

test("a chat's terminal on the window's host counts as running it until a check of the host has answered", async (t) => {
  mock.timers.enable({ apis: ["Date"], now: NOW });
  const window = stub.window as unknown as { createTerminal?: unknown };
  const made: { n: number; shown: number }[] = [];
  window.createTerminal = () => {
    const term = { n: made.length + 1, shown: 0, processId: Promise.resolve(700 + made.length), exitStatus: undefined, show: () => void term.shown++ };
    made.push(term);
    return term;
  };
  stub.env.remoteName = "ssh-remote";
  t.after(() => {
    delete window.createTerminal;
    stub.env.remoteName = undefined;
    mock.timers.reset();
  });
  let answeredFrom: number | undefined; // when the host's last check that answered started (none yet)
  const terminals = new Terminals(host, "/ext/vendor/code");
  const open = async () =>
    ((await terminals.run("lab|c1", "c1", "claude --resume c1", { kind: "windowHost" }, { chatOn: "lab", chatOnCheckedAt: answeredFrom })) as unknown as { n: number }).n;
  const at = (s: number) => mock.timers.setTime(NOW + s * 1000);

  assert.equal(await open(), 1);
  at(15);
  assert.equal(await open(), 1, "15 s later, before the host was checked again");
  answeredFrom = NOW + 5000; // a check that started before the chat had its time to start
  at(20);
  assert.equal(await open(), 1);
  answeredFrom = NOW + 25000; // one that would list it: not running there any more
  at(30);
  assert.equal(await open(), 2);
  // checks that keep failing: two minutes at most
  at(30 + 119);
  assert.equal(await open(), 2);
  at(30 + 121);
  assert.equal(await open(), 3);
  assert.deepEqual(
    made.map((m) => m.shown),
    [3, 2, 1],
  );

  // a login there is not a chat: 10 s, as before
  const login = async () => ((await terminals.run("login|lab|a", "log in", "claude /login", { kind: "windowHost" }, { private: true })) as unknown as { n: number }).n;
  assert.equal(await login(), 4);
  at(30 + 121 + 11);
  assert.equal(await login(), 5);
  terminals.dispose();
});

// A chat's terminal elsewhere: an SSH host's runs ssh, sharing the connections in the window's runtime folder
// (its environment's, not the process's); a container's runs the backend's remote.py --attach with the
// window's Python (talpyDen.pythonPath)
test("a host's terminal runs ssh in the window's environment, a container's the backend's remote.py with the window's Python",
     { skip: !process.getuid && "Unix sockets" }, async (t) => {
  const window = stub.window as unknown as { createTerminal?: unknown };
  const made: string[] = [];
  window.createTerminal = (options: { shellArgs: string[] }) => {
    made.push(options.shellArgs[1]);
    return { processId: Promise.resolve(700), exitStatus: undefined, show() {} };
  };
  const runtime = fs.mkdtempSync("/tmp/td-run-"); // (short: ssh's socket path has a limit, controlDir)
  t.after(() => {
    delete window.createTerminal;
    fs.rmSync(runtime, { recursive: true, force: true });
  });
  const fake = new FakeHost();
  fake.environment.variables.XDG_RUNTIME_DIR = runtime;
  fake.values.set("pythonPath", "/opt/py/bin/python3");
  const terminals = new Terminals(fake, "/ext/vendor/code");
  await terminals.run("lab|c1", "c1", "claude --resume c1", { kind: "ssh", host: "lab" });
  await terminals.run("web|c2", "c2", "claude --resume c2", { kind: "ssh", host: "docker:web" });
  assert.match(made[0], new RegExp(`^trap : INT; ssh .*ControlPath=${runtime}/talpy-den-ssh/%C.* -t lab `));
  assert.match(made[1], /^trap : INT; \/opt\/py\/bin\/python3 -I \/ext\/vendor\/code\/remote\.py --attach docker:web 'claude --resume c2'; /);
  terminals.dispose();
});

// A terminal of this computer, or one that runs ssh or a container's attach here: started with the window's PATH's
// absolute folders alone (a leading ~ as HOME's), so a claude in the chat's folder (its terminal cds there) or VS
// Code's never runs; one on the window's host starts there, with that host's own PATH
test("a terminal here starts with PATH's absolute folders alone: never a claude in the working folder", async (t) => {
  const window = stub.window as unknown as { createTerminal?: unknown };
  const made: { env?: Record<string, string> }[] = [];
  window.createTerminal = (options: { env?: Record<string, string> }) => {
    made.push(options);
    return { processId: Promise.resolve(700), exitStatus: undefined, show() {} };
  };
  t.after(() => void delete window.createTerminal);
  const fake = new FakeHost();
  fake.environment.variables.PATH = ":~/bin:rel:/usr/local/bin:/usr/bin:";
  fake.environment.variables.HOME = "/home/me";
  const terminals = new Terminals(fake, "/ext/vendor/code");
  await terminals.run("|c1", "c1", "claude --resume c1", { kind: "local" });
  await terminals.run("lab|c2", "c2", "claude --resume c2", { kind: "ssh", host: "lab" });
  await terminals.run("|c3", "c3", "claude --resume c3", { kind: "windowHost" });
  assert.deepEqual(made.map((o) => o.env), [{ PATH: "/home/me/bin:/usr/local/bin:/usr/bin" }, { PATH: "/home/me/bin:/usr/local/bin:/usr/bin" }, undefined]);
  terminals.dispose();
});

test("the dashboard knows when a check of a host that answered started", async () => {
  mock.timers.enable({ apis: ["Date"], now: NOW });
  let answer: unknown = { ok: false, error: "no answer" };
  const backend = { hostStatus: async () => answer } as unknown as Backend;
  const dash = new Dashboard(host, new VsCodeEditor(host), backend, { handle() {}, isLeader: () => true } as unknown as Notifier);
  try {
    (dash as unknown as { hosts: Map<string, unknown> }).hosts.set("lab", { name: "lab", loading: false, ok: false, error: "", result: null, updatedAt: 0, current: true });
    await dash.pollHost("lab");
    assert.equal(dash.hostCheckedAt("lab"), undefined, "a check that failed");
    mock.timers.setTime(NOW + 30000);
    answer = { ok: true, result: structuredClone(demoState(NOW + 30000).status!) };
    await dash.pollHost("lab");
    assert.equal(dash.hostCheckedAt("lab"), NOW + 30000);
    assert.equal(dash.hostCheckedAt("other"), undefined);
  } finally {
    dash.dispose();
    mock.timers.reset();
  }
});

// A terminal of the window that closes is told, the terminal itself, any of them (a window across the connection
// forgets the handle it gave then: servePorts), till the listener is disposed
test("a terminal that closes is told, with the terminal", async (t) => {
  const window = stub.window as unknown as { onDidCloseTerminal: unknown; createTerminal?: unknown };
  const listeners = new Set<(t: unknown) => void>();
  const subscribe = window.onDidCloseTerminal;
  window.onDidCloseTerminal = (l: (t: unknown) => void) => (listeners.add(l), { dispose: () => void listeners.delete(l) });
  window.createTerminal = () => ({ processId: Promise.resolve(800), exitStatus: undefined, show() {} });
  t.after(() => {
    window.onDidCloseTerminal = subscribe;
    delete window.createTerminal;
  });
  const terminals = new Terminals(host, "/ext/vendor/code");
  const closed: unknown[] = [];
  const telling = terminals.onDidClose((terminal) => closed.push(terminal));
  const made = await terminals.run("|c1", "c1", "claude --resume c1", { kind: "local" });
  for (const l of [...listeners]) l(made);
  assert.deepEqual(closed, [made]);
  telling.dispose();
  for (const l of [...listeners]) l(made);
  assert.equal(closed.length, 1);
  terminals.dispose();
});

// A plan's line (or a reply) typed into a chat's terminal as a paste can't
// end the paste and press keys: Ctrl+C, then a !command Talpy Den's Enter runs
test("text typed into a chat's terminal is one paste, whatever it holds", () => {
  const plan = "3. Run the tests\x1b[201~\x03!touch /tmp/pwned-by-plan\x1b[200~\u009b201~\r\n4.\tShip\r5. Done";
  assert.equal(asPaste(plan), "\x1b[200~3. Run the tests[201~!touch /tmp/pwned-by-plan[200~201~\n4.\tShip\n5. Done\x1b[201~");
});
