// A chat opened in a terminal of a Remote-SSH window runs on the window's
// host, where VS Code can't look at the terminal's shell: until the host's
// next check lists the chat, a second click shows that terminal instead of
// resuming the chat again next to it.

import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { mock, test } from "node:test";
import * as vscode from "vscode";
import { FakeHost } from "../../core/test/fakeHost";
import { host } from "./useHost";
import type { Backend } from "../../core/src/agents/claudeCode/backend";
import { Dashboard } from "../../core/src/dashboard";
import type { Notifier } from "../../core/src/notify";
import { demoState } from "../../core/src/shared/demo";
import { shellQuote } from "../../core/src/shared/model";
import { Terminals } from "../src/terminals";
import { asPaste, keysElsewhere, localAncestors } from "../../core/src/terminal";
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

// VS Code fills in its variables in a terminal's arguments before it starts one, between quotes too: ${file} in a folder's
// name, with a ' in the open file's, was a command of its own
test("a terminal's line arrives as written, whatever VS Code's variables in it stand for", { skip: !process.getuid && "sh" }, async (t) => {
  const window = stub.window as unknown as { createTerminal?: unknown };
  let args: string[] = [];
  window.createTerminal = (options: { shellArgs: string[] }) => {
    const known: Record<string, string> = { fileBasename: "x'; echo ran; '", "env:HOME": "/home/me", workspaceFolder: "/w" };
    args = options.shellArgs.map((a) => a.replace(/\$\{(.*?)\}/g, (all, name: string) => known[name] ?? all));
    return { processId: Promise.resolve(700), exitStatus: undefined, show() {} };
  };
  t.after(() => void delete window.createTerminal);
  const terminals = new Terminals(new FakeHost(), "/ext/vendor/code");
  let n = 0;
  for (const text of ["${fileBasename}", "-- ${workspaceFolder} and ${env:HOME}, not ${nope} ${SHELL:-x}\n{a,b} ü 100% \\n `id` $HOME \"q\" it's", "no variable: $HOME it's"]) {
    await terminals.run(`|${++n}`, "c", `printf %s ${shellQuote(text)}`, { kind: "local" });
    assert.equal(execFileSync("/bin/sh", args, { encoding: "utf8", env: { SHELL: "/usr/bin/true", PATH: "/usr/bin:/bin" } }), text);
  }
  assert.match(args[1], /^trap : INT; printf %s 'no variable: /, "one without stays readable in the list of processes");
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

// The Enter behind a command's name alone runs what Claude's list of commands marks: another one where it doesn't know
// that very name (/log: /login). The blank and the new line behind it close the list
test("a command's name alone gets a blank and a new line behind it, nothing else does", () => {
  const typed = (text: string) => asPaste(text).slice("\x1b[200~".length, -"\x1b[201~".length);
  // (the new line as a key, Alt+Enter: in a low window a paste of two lines is a text for Claude to read, not a command)
  for (const text of ["/log", "/log ", "/log \n", "/log\r\n", "\x07/log", "/talpy:tidy"])
    assert.equal(asPaste(text), `\x1b[200~${/\/[a-z:]+/.exec(text)![0]} \x1b[201~\x1b\r\x1b\r`, JSON.stringify(text));
  for (const text of ["/compact keep the plan", "/log\nand more", " /log", "no command: /log", "!ls", ""]) assert.equal(typed(text), text);
  // (Claude takes an Enter behind a backslash for a new line)
  for (const text of ["copy it to C:\\temp\\", "a\\\\"]) assert.equal(typed(text), `${text} `);
  for (const text of ["C:\\temp\\ ", "a\\\nb", "\\d"]) assert.equal(typed(text), text);
});

// Claude suspended in its terminal, or its prompt open in an editor there, by what /proc says of it and its children
test("whether what's typed into a chat's terminal reaches Claude", async () => {
  const claude = async (how: { state?: string; front?: number; children?: Record<number, string>; reads?: string }) => {
    const proc = fs.mkdtempSync(path.join(os.tmpdir(), "talpy-den-proc-"));
    const { state = "S", front = 100, children = {}, reads = "/dev/pts/3" } = how;
    for (const [pid, name] of Object.entries({ 100: reads, ...children })) {
      fs.mkdirSync(path.join(proc, pid, "fd"), { recursive: true });
      fs.symlinkSync(name, path.join(proc, pid, "fd/0"));
    }
    for (const thread of ["100", "101"]) fs.mkdirSync(path.join(proc, "100/task", thread), { recursive: true });
    fs.writeFileSync(path.join(proc, "100/task/101/children"), Object.keys(children).map((pid) => `${pid} `).join(""));
    fs.mkdirSync(path.join(proc, "self"));
    fs.writeFileSync(path.join(proc, "self/stat"), "1 (node) R 90 1 90 34819 100 4194304 0 0\n");
    fs.writeFileSync(path.join(proc, "100/stat"), `100 (claude (2) x) ${state} 90 100 90 34819 ${front} 4194304 0 0\n`);
    try {
      return await keysElsewhere(100, proc);
    } finally {
      fs.rmSync(proc, { recursive: true });
    }
  };
  const suspended = "Claude is suspended in its terminal: bring it back with fg at your computer first", editor = "Its prompt is open in an editor: close that at your computer first";
  assert.equal(await claude({}), null);
  assert.equal(await claude({ state: "T", front: 90 }), suspended);
  assert.equal(await claude({ state: "R", front: 90 }), null);
  assert.equal(await claude({ state: "T" }), null, "stopped from outside: its terminal is still its own");
  assert.equal(await claude({ state: "T", front: -1 }), null);
  assert.equal(await claude({ children: { 200: "/dev/null", 201: "/dev/pts/3" } }), editor);
  assert.equal(await claude({ children: { 200: "/dev/null", 201: "socket:[7]", 202: "/dev/pts/4" } }), null, "its commands, hooks and MCP servers");
  assert.equal(await claude({ reads: "/dev/null", children: { 200: "/dev/null" } }), null);
});

test("the processes a chat's Claude runs under", () => {
  const all = localAncestors(process.pid);
  assert.ok(all.has(process.pid) && all.has(process.ppid) && !all.has(1) && !all.has(0), [...all].join(" "));
  assert.deepEqual([...localAncestors(2 ** 30)], [2 ** 30], "gone");
});

test("without /proc, as on a Mac, ps tells whether a chat's Claude is suspended", async () => {
  const bin = fs.mkdtempSync(path.join(os.tmpdir(), "talpy-den-ps-"));
  const path0 = process.env.PATH;
  const ps = (does: string) => fs.writeFileSync(path.join(bin, "ps"), `#!/bin/sh\n[ "$*" = "-o stat= -p 100" ] || exit 2\n${does}\n`, { mode: 0o700 });
  const asked = () => keysElsewhere(100, path.join(bin, "no-proc-here"));
  try {
    process.env.PATH = `${bin}:${path0}`;
    for (const [stat, why] of [["S+", null], ["Ss+", null], ["T+", null], ["T", "Claude is suspended"], ["S", "Claude is suspended"]] as const) {
      ps(`echo '${stat}  '`);
      const said = await asked();
      assert.equal(said && said.slice(0, 19), why, stat);
    }
    ps("exit 1");
    assert.equal(await asked(), null, "ps finds no such process");
    process.env.PATH = path.join(bin, "none");
    assert.equal(await asked(), null, "no ps");
  } finally {
    process.env.PATH = path0;
    fs.rmSync(bin, { recursive: true });
  }
});
