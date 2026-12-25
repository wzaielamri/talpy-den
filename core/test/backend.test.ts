// The backend on a stock machine: just ~/.claude (no ~/.claude-*
// profiles, no profile-switching tools), and with a custom CLAUDE_CONFIG_DIR.
// Runs the real Python against made-up files.

import assert from "node:assert/strict";
import childProcess, { spawn, type ChildProcess } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { after, mock, test } from "node:test";
import { repoPath } from "./support/repo";
import { Backend, helperEnv, runProcess } from "../src/agents/claudeCode/backend";
import { underCoreService } from "../src/platform/linux/agentUmask";
import { WorkerPool } from "../src/agents/claudeCode/worker";
import { absolutePath, FALLBACK_PATH } from "../src/platform/linux/searchPath";
import { applePython } from "../src/platform/mac/tools";

// (the repository's own backend)
const CODE = repoPath("package", "contents", "code");

const children: ChildProcess[] = [];
after(() => children.forEach((c) => c.kill()));

// A folder of a test's own (a made-up home, a backend's), removed once the file's tests are done
const temps: string[] = [];
after(() => {
  for (const dir of temps.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});
function tempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  temps.push(dir);
  return dir;
}

function fakeHome(): string {
  const home = tempDir("talpy-den-test-");
  process.env.HOME = home;
  process.env.XDG_CACHE_HOME = path.join(home, ".cache");
  for (const name of ["XDG_CONFIG_HOME", "XDG_DATA_HOME", "XDG_STATE_HOME", "CLAUDE_CONFIG_DIR"]) delete process.env[name];
  return home;
}

// A process standing in for a running claude: its environment says which
// config dir it uses, like a real session's.
function liveSession(configDir: string, env: NodeJS.ProcessEnv, entry: Record<string, unknown>) {
  const child = spawn("sleep", ["60"], { env: { PATH: process.env.PATH, ...env }, stdio: "ignore" });
  children.push(child);
  const stat = fs.readFileSync(`/proc/${child.pid}/stat`, "utf8");
  const procStart = stat.slice(stat.lastIndexOf(")") + 2).split(" ")[19];
  fs.mkdirSync(path.join(configDir, "sessions"), { recursive: true });
  fs.mkdirSync(path.join(configDir, "projects"), { recursive: true });
  const now = Date.now();
  fs.writeFileSync(
    path.join(configDir, "sessions", `${child.pid}.json`),
    JSON.stringify({ pid: child.pid, procStart, kind: "interactive", entrypoint: "cli", startedAt: now - 60000, statusUpdatedAt: now - 30000, ...entry }),
  );
}

const linux = process.platform === "linux";

// (the view's question shows all of these: with none of them, it asked to move “undefined” and listed no projects)
test("where a plan would go, with the projects to pick from", async () => {
  const home = fakeHome();
  const app = path.join(home, "work/app");
  fs.mkdirSync(path.join(home, ".claude/plans"), { recursive: true });
  fs.mkdirSync(path.join(app, ".claude"), { recursive: true });
  fs.writeFileSync(path.join(home, ".claude/plans/calm-owl.md"), "# Calm plan\n");
  fs.mkdirSync(path.join(home, ".claude/projects/-work-app"), { recursive: true });
  fs.writeFileSync(path.join(home, ".claude/projects/-work-app/11111111-1111-4111-8111-111111111111.jsonl"),
                   JSON.stringify({ type: "user", cwd: app, timestamp: new Date().toISOString(), message: { role: "user", content: "hello" } }) + "\n");
  const backend = new Backend(CODE, () => "python3");
  const { answer, message } = await backend.describeMove("jump.py", ["--move-plan", "calm-owl", "--profile", ".claude", "--describe"]);
  assert.equal(message, "");
  assert.deepEqual([answer!.title, answer!.back, answer!.choices], ["Calm plan", false, [{ path: app, short: "~/work/app" }]]);
  const into = await backend.describeMove("jump.py", ["--move-plan", "calm-owl", "--profile", ".claude", "--into", app, "--describe"]);
  assert.deepEqual([into.answer!.projectShort, into.answer!.targetShort, into.answer!.settingsFile, into.answer!.exists],
                   ["~/work/app", "~/work/app/.claude/plans/calm-owl.md", "~/work/app/.claude/settings.local.json", false]);
  assert.deepEqual(await backend.describeMove("jump.py", ["--move-plan", "no-such-plan", "--describe"]), { answer: null, message: "That plan isn't there anymore" });
});

test("a stock ~/.claude is all it takes", { skip: !linux && "sessions are detected through /proc" }, async () => {
  const home = fakeHome();
  fs.writeFileSync(
    path.join(home, ".claude.json"),
    JSON.stringify({ oauthAccount: { accountUuid: "00000000-0000-4000-8000-000000000001", displayName: "Alice", organizationType: "claude_max" } }),
  );
  liveSession(path.join(home, ".claude"), { HOME: home }, {
    sessionId: "11111111-1111-4111-8111-111111111111",
    cwd: path.join(home, "project"),
    status: "busy",
    name: "Fix the parser",
  });
  const backend = new Backend(CODE, () => "python3");
  assert.equal(await backend.checkPython(), "");
  const { status, error } = await backend.status(["--done-hours", "24", "--recent", "5"]);
  assert.equal(error, undefined);
  assert.ok(status);
  assert.equal(status.canShare, true, "sharing is built in; the view offers it with two or more accounts");
  assert.equal(status.groups.length, 1);
  const g = status.groups[0];
  assert.equal(g.profiles.length, 1);
  assert.match(g.title, /Alice/);
  assert.equal(g.sessions.length, 1);
  assert.equal(g.sessions[0].state, "working");
  assert.equal(g.sessions[0].name, "Fix the parser");
  assert.ok(g.homeChatCommand, "--remote mode gives the command that starts a chat");
});

test("a chat that mentions the answer's marker can't break the answer", { skip: !linux && "sessions are detected through /proc" }, async () => {
  const home = fakeHome();
  liveSession(path.join(home, ".claude"), { HOME: home }, {
    sessionId: "33333333-3333-4333-8333-333333333333",
    cwd: home,
    status: "idle",
    name: "Why does @@talpy-den@@ break the view?",
  });
  const backend = new Backend(CODE, () => "python3");
  const { status, error } = await backend.status([]);
  assert.equal(error, undefined);
  assert.equal(status?.groups[0].sessions[0].name, "Why does @@talpy-den@@ break the view?");
});

test("a custom CLAUDE_CONFIG_DIR is found when passed along", { skip: !linux && "sessions are detected through /proc" }, async () => {
  const home = fakeHome();
  const custom = path.join(home, "config", "claude");
  liveSession(custom, { HOME: home, CLAUDE_CONFIG_DIR: custom }, {
    sessionId: "22222222-2222-4222-8222-222222222222",
    cwd: home,
    status: "waiting",
    waitingFor: "permission prompt",
    name: "Release notes",
  });
  const backend = new Backend(CODE, () => "python3");
  const without = await backend.status([]);
  assert.equal(without.status?.groups.flatMap((g) => g.sessions).length ?? 0, 0);
  const { status } = await backend.status(["--config-dir", custom]);
  const sessions = status!.groups.flatMap((g) => g.sessions);
  assert.equal(sessions.length, 1);
  assert.equal(sessions[0].state, "waiting");
  assert.equal(sessions[0].reason, "permission");
});

test("a chat is shared between a stock ~/.claude and ~/.claude-work", async () => {
  const home = fakeHome();
  process.env.XDG_DATA_HOME = path.join(home, ".local", "share");
  const id = "33333333-3333-4333-8333-333333333333";
  const folder = path.join(home, "project");
  const key = folder.replace(/[^A-Za-z0-9]/g, "-");
  const chat = path.join(home, ".claude", "projects", key, `${id}.jsonl`);
  fs.mkdirSync(path.dirname(chat), { recursive: true });
  fs.writeFileSync(chat, JSON.stringify({ type: "user", cwd: folder, sessionId: id }) + "\n");
  fs.writeFileSync(path.join(home, ".claude.json"), JSON.stringify({ oauthAccount: { accountUuid: "00000000-0000-4000-8000-000000000001" } }));
  fs.mkdirSync(path.join(home, ".claude-work", "sessions"), { recursive: true });
  fs.writeFileSync(
    path.join(home, ".claude-work", ".claude.json"),
    JSON.stringify({ oauthAccount: { accountUuid: "00000000-0000-4000-8000-000000000002" } }),
  );
  const backend = new Backend(CODE, () => "python3");
  const answer = await backend.action("jump.py", ["--share", id, "--profile", ".claude"]);
  assert.equal(answer.ok, true, answer.message);
  const there = path.join(home, ".claude-work", "projects", key, `${id}.jsonl`);
  assert.equal(fs.statSync(there).ino, fs.statSync(chat).ino, "one file in both profiles");
  // (what the menu's Keep Only on … asks and names them by)
  const who = await backend.action("jump.py", ["--who", id]);
  assert.deepEqual(who.on?.map((h) => [h.profile, h.hidden, h.copy]), [[".claude", false, 0], [".claude-work", false, 0]]);
  const { status } = await backend.status(["--recent", "5"]);
  assert.ok(status);
  assert.equal(status.canShare, true);
  assert.deepEqual(status.groups.map((g) => g.shareProfile).sort(), [".claude", ".claude-work"]);
  assert.ok(status.groups.flatMap((g) => g.recent).some((r) => r.sessionId === id && r.shared));
  const back = await backend.action("jump.py", ["--unshare", id, "--profile", ".claude"]);
  assert.equal(back.ok, true, back.message);
  assert.equal(fs.existsSync(there), false);
  assert.equal(fs.statSync(chat).nlink, 1);
});

test("an action's answer keeps how plan feedback reaches the chat", async () => {
  // jump.py --plan-feedback --print-command: the command that reopens the
  // chat, or the text to type in or paste; without them nothing is sent
  const code = tempDir("talpy-den-code-");
  fs.writeFileSync(
    path.join(code, "jump.py"),
    'import json, sys\nprint(json.dumps({"ok": True, "message": "m", "how": sys.argv[1], "command": "claude --resume x", "text": "feedback"}))\n',
  );
  const backend = new Backend(code, () => "python3");
  const resumed = await backend.action("jump.py", ["resumed"]);
  assert.deepEqual(resumed, { ok: true, message: "m", command: "claude --resume x", how: "resumed", text: "feedback" });
  assert.equal((await backend.action("jump.py", ["clipboard"])).how, "clipboard");
  assert.equal((await backend.action("jump.py", ["something else"])).how, undefined);
});

// Your words (a message, a note, a question's answers, a commit's message, a new chat's task) go to
// the helpers on their stdin, never in their command lines, which every user of the computer can read (/proc/<pid>/cmdline)
test("the helpers get your words on their stdin, never in their command lines", async () => {
  const code = tempDir("talpy-den-code-");
  fs.writeFileSync(path.join(code, "pane.py"), 'import json, sys\nprint(json.dumps({"ok": True, "argv": sys.argv[1:], "stdin": sys.stdin.read()}))\n');
  const backend = new Backend(code, () => "python3");
  const r = await backend.pane(["--answer", "1-a", "--decision", "deny"], 10000, undefined, { "--note": "use make", "--answers": "{}" });
  assert.deepEqual(r.argv, ["--answer", "1-a", "--decision", "deny", "--stdin-texts"]);
  assert.deepEqual(JSON.parse(r.stdin), { "--note": "use make", "--answers": "{}" });
  // (jump.py's, remote.py's and talpy_den.py's too: a new chat's task)
  fs.writeFileSync(path.join(code, "jump.py"), 'import json, sys\nprint(json.dumps({"ok": True, "text": json.dumps([sys.argv[1:], sys.stdin.read()])}))\n');
  const given = async (texts?: Record<string, string>) => JSON.parse((await backend.action("jump.py", ["--queue", ".claude"], 10000, texts)).text!);
  assert.deepEqual(await given({ "--prompt": "Write to Ann" }), [["--queue", ".claude", "--stdin-texts"], '{"--prompt":"Write to Ann"}']);
  assert.deepEqual(await given(), [["--queue", ".claude"], ""]);
  const plain = await backend.pane(["--conversation", "c"], 10000);
  assert.deepEqual([plain.argv, plain.stdin], [["--conversation", "c"], ""]);
});

// What a helper sends or starts may be done by the time nobody waits for it any more, or once it ended without a word:
// never said to have failed, or it's sent again, a second time. One that never ran did nothing
test("a message, a new chat or an answer whose helper took too long, or gave no answer, isn't said to have failed", async () => {
  const code = tempDir("talpy-den-code-");
  const script = "import sys, time\nif 'slow' in sys.argv: time.sleep(30)\nif 'full' in sys.argv: sys.exit('No space left')\n";
  for (const name of ["pane.py", "jump.py", "remote.py"]) fs.writeFileSync(path.join(code, name), script);
  const backend = new Backend(code, () => "python3");
  const message = "your message may have been sent, so look at the chat before you send it again", answer = "your answer may have arrived, so look at the chat before you answer again";
  for (const [flag, may] of [["--send", message], ["--start", "the chat may have started, so look for it in the list before you send it again"], ["--answer", answer], ["--keys", answer], ["--oldest", answer]]) {
    assert.deepEqual(await backend.pane([flag, "slow"], 300), { ok: false, maybe: true, message: `It took too long: ${may}` });
    assert.deepEqual(await backend.pane([flag, "full"], 10000), { ok: false, maybe: true, message: `No space left: ${may}` });
    assert.deepEqual(await backend.pane([flag, "x"], 10000), { ok: false, maybe: true, message: `Talpy Den's helper gave no answer: ${may}` });
  }
  // (New Chat in the background, here and on a host; in a terminal it's as any other action)
  const started = "the chat may have started, so look for it in the list before you send it again";
  for (const [script, args] of [["jump.py", ["--new-chat", "w", "--cwd", "/w"]], ["remote.py", ["--task", "lab", "w", "/w"]]] as const) {
    assert.deepEqual(await backend.action(script, [...args, "slow", "--bg"], 300), { ok: false, maybe: true, message: `It took too long: ${started}` });
    assert.deepEqual(await backend.action(script, [...args, "x", "--bg"], 10000), { ok: false, maybe: true, message: `Talpy Den's helper gave no answer: ${started}` });
    assert.deepEqual(await backend.action(script, [...args, "slow"], 300), { ok: false, message: "timed out" });
  }
  // (a queued task: what it is, a reply, a chat's go-on or a new chat)
  for (const [as, may] of [["--send", message], ["--continue-chat", "it may have gone on, so look at the chat before you start it again"], ["--start", started]] as const)
    assert.deepEqual(await backend.action("jump.py", ["--start-queued", "slow"], 300, undefined, as), { ok: false, maybe: true, message: `It took too long: ${may}` });
  // (a folder's trust, as a chat's message needs it and as New Chat… does)
  const trusted = { ok: false, maybe: true, message: "It took too long: the folder may be trusted now, so look at it again before you start a chat in it" };
  assert.deepEqual([await backend.pane(["--trust-folder", "slow"], 300), await backend.action("jump.py", ["--trust-folder", "slow"], 300)], [trusted, trusted]);
  assert.deepEqual([await backend.pane(["--undo", "slow"], 300), await backend.pane(["--undo", "full"], 10000)], [{ ok: false, message: "timed out" }, { ok: false, message: "No space left" }]);
  const none = await new Backend(code, () => "/not/there/python3").pane(["--send", "c"], 10000);
  assert.deepEqual([none.ok, none.maybe], [false, undefined]);
});

// What ended before the helper itself ran did nothing: told as that, not as "it may have gone". Its last words name a file,
// never where it is, however far it came
test("a helper that never ran did nothing; what it says last holds no path", async () => {
  const code = tempDir("talpy-den code "), backend = new Backend(code, () => "python3");
  const run = async (script: string | null) => {
    if (script === null) fs.rmSync(path.join(code, "pane.py"), { force: true });
    else fs.writeFileSync(path.join(code, "pane.py"), script);
    return backend.pane(["--send", "c"], 10000);
  };
  const may = "your message may have been sent, so look at the chat before you send it again";
  assert.deepEqual(await run(null), { ok: false, message: "python3: can't open file 'pane.py': [Errno 2] No such file or directory" });
  // (half an update: the file cut off, or one it needs not there)
  const cut = await run("def main(:\n");
  assert.deepEqual([cut.ok, cut.maybe], [false, undefined]);
  assert.match(cut.message, /^SyntaxError: /);
  assert.deepEqual(await run("import not_there_at_all\n"), { ok: false, message: "ModuleNotFoundError: No module named 'not_there_at_all'" });
  // (it ran: nobody knows how far it came)
  assert.deepEqual(await run("def main():\n    open('/no/such folder/of mine/queue.json')\nmain()\n"),
    { ok: false, maybe: true, message: `FileNotFoundError: [Errno 2] No such file or directory: 'queue.json': ${may}` });
  assert.deepEqual(await run("import sys\nsys.exit('No room in /var/lib/talpy: see https://example.com/a/b')\n"),
    { ok: false, maybe: true, message: `No room in talpy: see https://example.com/a/b: ${may}` });
  assert.deepEqual(await new Backend(code, () => "/not/there/python3").pane(["--send", "c"], 10000), { ok: false, message: "spawn python3 ENOENT" });
  // (a search says what went wrong with it, too)
  assert.equal((await backend.find("words")).message, "python3: can't open file 'talpy_den.py': [Errno 2] No such file or directory");
  assert.equal((await new Backend(code, () => "/not/there/python3").find("words")).message, "spawn python3 ENOENT");
});

test("an action's answer keeps a folder's trust, what to ask first, and a go-on that waits", async () => {
  // (--pick-folder: a new chat in Talpy Chat in a folder Claude doesn't trust yet asks before it opens there,
  // instead of always going to a terminal; --remote-vscode's question; --start-queued's waits/ended/notify)
  const code = tempDir("talpy-den-code-");
  fs.writeFileSync(
    path.join(code, "jump.py"),
    "import json, sys\nprint(json.dumps({\"ok\": True, \"message\": \"\", **json.loads(sys.argv[1])}))\n",
  );
  const backend = new Backend(code, () => "python3");
  const answer = (out: object) => backend.action("jump.py", [JSON.stringify(out)]);
  assert.deepEqual(await answer({ path: "/p/x", short: "~/x", trusted: false, trustQuestion: "Trust it?" }),
                   { ok: true, message: "", path: "/p/x", short: "~/x", trusted: false, trustQuestion: "Trust it?" });
  assert.deepEqual(await answer({ ask: "vscode", waits: "Waits for npm test", ended: ["npm test", 3], notify: true }),
                   { ok: true, message: "", ask: "vscode", waits: "Waits for npm test", ended: ["npm test"], notify: true });
  assert.deepEqual(await answer({ ask: "other", trusted: "yes", path: 3 }), { ok: true, message: "" }, "only what each field can be");
});

// jump.py --phone-devices: the phones KDE Connect paired come through (the settings page's phone list), each with only
// what a phone has; one that isn't a phone is left out
test("an action's answer keeps the phones KDE Connect paired", async () => {
  const code = tempDir("talpy-den-code-");
  fs.writeFileSync(path.join(code, "jump.py"), "import json, sys\nprint(sys.argv[1])\n");
  const backend = new Backend(code, () => "python3");
  const answer = (out: object) => backend.action("jump.py", [JSON.stringify(out)]);
  assert.deepEqual(await answer({ ok: true, message: "2 paired devices", devices: [
    { id: "aaa", name: "Pixel 8", reachable: true, battery: 80 },
    { id: "bbb", name: "Old tablet", reachable: false },
    { id: "", name: "no id", reachable: true }, { id: "ccc", name: 3, reachable: true }, "ddd", null,
  ] }), { ok: true, message: "2 paired devices", devices: [{ id: "aaa", name: "Pixel 8", reachable: true }, { id: "bbb", name: "Old tablet", reachable: false }] });
  assert.deepEqual(await answer({ ok: false, message: "KDE Connect isn't installed (kdeconnect-cli)", devices: [] }),
                   { ok: false, message: "KDE Connect isn't installed (kdeconnect-cli)", devices: [] });
  assert.equal((await answer({ ok: true, message: "", devices: "aaa" })).devices, undefined);
});

test("a missing Python is explained", async () => {
  const backend = new Backend(CODE, () => "python3-that-does-not-exist");
  assert.match(await backend.checkPython(), /Install Python 3\.7 or newer/);
});

test("Apple's stand-in for Python is never started", async () => {
  const none = () => false, no = () => [];
  assert.equal(applePython("/usr/bin/python3", none, {}, no), true);
  for (const there of ["/Library/Developer/CommandLineTools", "/var/db/xcode_select_link"])
    assert.equal(applePython("/usr/bin/python3", (p) => p === there, {}, no), false, there);
  assert.equal(applePython("/usr/bin/python3", none, {}, () => ["Notes.app", "Xcode-beta.app"]), false);
  assert.equal(applePython("/usr/bin/python3", none, { DEVELOPER_DIR: "/opt/xcode" }, no), false);
  assert.equal(applePython("/opt/homebrew/bin/python3", none, {}, no), false);
  // (this computer as a Mac whose first python3 is the stand-in: nothing of the backend's starts it, by its name or its
  // path, in a worker or not; a Python of your own is)
  const spawned = mock.method(childProcess, "spawn", () => {
    throw new Error("started");
  });
  const workers = new WorkerPool();
  try {
    for (const python of ["python3", "/usr/bin/python3"])
      for (const pool of [undefined, workers]) {
        const backend = new Backend(CODE, () => python, { PATH: "/usr/bin:/bin", HOME: "/nonexistent" }, pool);
        backend.platform = "darwin";
        assert.equal(await backend.checkPython(), "This Mac has no Python yet. Run xcode-select --install in a terminal, or install Python 3.7 or newer " +
                                                  "and set talpyDen.pythonPath.");
        assert.match((await backend.status([])).error!, /This Mac has no Python yet/);
        assert.match((await backend.action("jump.py", [])).message!, /This Mac has no Python yet/);
        await backend.findReplies("words");
        backend.sound("done", 50);
      }
    assert.equal(spawned.mock.callCount(), 0);
    const own = new Backend(CODE, () => "/opt/homebrew/bin/python3", { PATH: "/usr/bin:/bin", HOME: "/nonexistent" });
    own.platform = "darwin";
    await assert.rejects(own.checkPython(), /started/);
  } finally {
    spawned.mock.restore();
    workers.dispose();
  }
});

// What Find a Chat finds on an SSH host whose clock is 2 minutes behind:
// its chats', folders', plans' and memories' times on this computer's clock
test("an SSH host's search results come onto this computer's clock", async () => {
  const backend = new Backend(CODE, () => "python3");
  const t = Date.now() - 3600000;
  (backend as unknown as { json: unknown }).json = async () => ({
    ok: true, generatedAt: Date.now() - 120000, more: false,
    results: [{ sessionId: "a", lastActive: t }], projects: [{ folder: "/srv", lastActive: t }],
    plans: [{ slug: "p", updatedAt: t }], memories: [{ name: "m", updatedAt: t }],
  });
  const r = await backend.find("parser", "lab");
  const shifted = [r.results[0].lastActive, r.projects[0].lastActive, r.plans[0].updatedAt, r.memories[0].updatedAt];
  for (const at of shifted) assert.ok(Math.abs(at - (t + 120000)) < 1000, `${at - t} ms later`);
});

// A helper that answered and exited is done, even when something it left
// behind still holds its output; and that isn't a timeout
test("a helper's answer comes when it exits, whatever it left running", async () => {
  const started = Date.now();
  const r = await runProcess("sh", ["-c", "echo '{\"ok\": true}'; sleep 5 & exit 0"], { timeoutMs: 3000 });
  assert.deepEqual([r.code, r.timedOut, r.stdout], [0, false, '{"ok": true}\n']);
  assert.ok(Date.now() - started < 2500, `settled after ${Date.now() - started} ms`);
});

// A window's helpers run with that window's environment (HostServices.environment.variables), not the
// process's: a core process that serves several windows gives each its own. VS Code's own variables stay out.
test("helpers run with the host's environment", async (t) => {
  const saved = process.env.TALPY_PROBE;
  t.after(() => {
    if (saved === undefined) delete process.env.TALPY_PROBE;
    else process.env.TALPY_PROBE = saved;
  });
  process.env.TALPY_PROBE = "process";
  const dir = tempDir("talpy-den-probe-");
  // (Backend's python: a script that answers with what it was given)
  const probe = (name: string, message: string) => {
    const file = path.join(dir, name);
    fs.writeFileSync(file, `#!/bin/sh\nprintf '{"ok": true, "message": "%s"}\\n' "${message}"\n`, { mode: 0o755 });
    return file;
  };
  const env = { ...process.env, TALPY_PROBE: "window", VSCODE_X: "leak" };
  const one = new Backend(dir, () => probe("one", "$TALPY_PROBE"), env);
  assert.equal((await one.action("jump.py", [])).message, "window");
  const both = new Backend(dir, () => probe("both", "$TALPY_PROBE|$VSCODE_X"), env);
  assert.equal((await both.action("jump.py", [])).message, "window|", "VS Code's own variables stay out");
});

// VS Code's own variables stay out of the helpers, but the two that say where its extensions are (the backend's
// vscode_extension_folders reads them, as VS Code's environment service does: VSCODE_EXTENSIONS, VSCODE_PORTABLE)
test("helperEnv keeps VSCODE_EXTENSIONS and VSCODE_PORTABLE, and drops VS Code's and Electron's other variables", () => {
  const env = helperEnv({ HOME: "/h", VSCODE_EXTENSIONS: "/x/ext", VSCODE_PORTABLE: "/x/portable", VSCODE_IPC_HOOK_CLI: "/run/x.sock", VSCODE_PID: "1", ELECTRON_RUN_AS_NODE: "1" });
  assert.deepEqual(env, { HOME: "/h", VSCODE_EXTENSIONS: "/x/ext", VSCODE_PORTABLE: "/x/portable", PATH: "/usr/bin:/bin" });
});

// An empty PATH entry (a trailing ":") or a relative one is the working folder: a program of the name there would run
// instead of PATH's (python3, gdbus, and what the Python helpers start by name: claude, git)
test("helperEnv's PATH is PATH's absolute folders alone; a helper started by name never runs one in its working folder", { skip: !linux && "POSIX sh" }, async () => {
  assert.equal(helperEnv({ PATH: ":/usr/local/bin::bin:./x:/usr/bin:" }).PATH, "/usr/local/bin:/usr/bin");
  assert.equal(helperEnv({ PATH: ":rel" }).PATH, "/usr/bin:/bin", "none absolute: the C library's own default, never \"\"");
  // (a leading ~ as bash reads it as it looks a command up: HOME's; ~user and a ~ elsewhere are relative, left out)
  assert.equal(helperEnv({ PATH: "~/tools:~:~other/bin:a/~/b:/usr/bin", HOME: "/h" }).PATH, "/h/tools:/h:/usr/bin");
  assert.equal(helperEnv({ PATH: "~/tools:/usr/bin", HOME: "rel" }).PATH!.split(":")[0], path.join(os.userInfo().homedir, "tools"), "a HOME that isn't one: the user's");
  // (the user's home folder from the user database, never $HOME again: one that isn't absolute, or none, and the ~
  // entry is left out, never a relative folder put back)
  assert.equal(absolutePath("~/tools:/usr/bin", "rel", () => "/u"), "/u/tools:/usr/bin");
  assert.equal(absolutePath("~/tools:~:/usr/bin", "rel", () => "rel2"), "/usr/bin");
  assert.equal(absolutePath("~/tools", undefined, () => { throw new Error("no such user"); }), FALLBACK_PATH);
  assert.equal(absolutePath("~/tools", "/h", () => { throw new Error("not asked"); }), "/h/tools");
  const bin = tempDir("talpy-den-path-bin-");
  const work = tempDir("talpy-den-path-work-");
  const program = (file: string, says: string) => {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, `#!/bin/sh\necho ${says}\n`);
    fs.chmodSync(file, 0o755);
  };
  program(path.join(bin, "td-helper"), "on-path");
  program(path.join(work, "td-helper"), "planted");
  program(path.join(work, "rel", "td-helper"), "planted");
  for (const PATH of [`:${bin}`, `rel:${bin}`, `${bin}:`]) {
    const r = await runProcess("td-helper", [], { cwd: work, env: { PATH } });
    assert.equal(r.stdout.trim(), "on-path", PATH);
  }
});

// A terminal Talpy Den opens runs its command, and your shell after it, on your own PATH, as you'd type it there:
// helperEnv keeps that PATH as it was, where the helpers' isn't the same, for them to give back to such a terminal
// alone (jump.py user_env). A helper's environment given again keeps the first one's. (TALPY_…: never an agent's,
// sessionEnv)
test("helperEnv keeps your own PATH, as it was, in TALPY_DEN_USER_PATH", () => {
  const env = helperEnv({ PATH: "~/bin::/usr/bin:.", HOME: "/h" });
  assert.deepEqual([env.PATH, env.TALPY_DEN_USER_PATH], ["/h/bin:/usr/bin", "~/bin::/usr/bin:."]);
  assert.deepEqual(helperEnv(env), env, "a helper's environment again: the same");
  for (const base of [{ HOME: "/h" }, { PATH: "/h/bin:/usr/bin", HOME: "/h" }])
    assert.deepEqual(helperEnv(helperEnv(base)), helperEnv(base), "no PATH, or one the helpers' is already: none");
  assert.equal("TALPY_DEN_USER_PATH" in helperEnv({ PATH: "/h/bin:/usr/bin" }), false);
});

// Under the core service, whose umask is 0077, the helpers are told yours (your user manager's), for what they start
// for you: Claude Code, a terminal (talpy_den.py your_umask); any other core's helpers have it already
test("helperEnv tells the helpers your umask under the core service", () => {
  try {
    underCoreService(true, () => 0o022);
    assert.equal(helperEnv({ PATH: "/usr/bin" }).TALPY_DEN_USER_UMASK, "0022");
    underCoreService(true, () => 0o002);
    assert.equal(helperEnv(helperEnv({ PATH: "/usr/bin" })).TALPY_DEN_USER_UMASK, "0002");
  } finally {
    underCoreService(false);
  }
  assert.equal("TALPY_DEN_USER_UMASK" in helperEnv({ PATH: "/usr/bin" }), false);
});

// Ended by whoever asked (an AbortSignal: HostWatch's run ended for a new one): SIGTERM, then SIGKILL after the grace
// for a helper that stays, and its answer is what it gave by then (never an AbortError while the
// helper still runs)
test("an aborted helper that ignores SIGTERM is killed after the grace, and answers with what it gave", { skip: !linux && "signals are POSIX" }, async () => {
  const dir = tempDir("talpy-den-abort-");
  const pidFile = path.join(dir, "pid");
  const script = path.join(dir, "stays.sh");
  fs.writeFileSync(script, `#!/bin/sh\ntrap '' TERM\necho $$ > '${pidFile}'\necho partial\nwhile :; do sleep 0.05; done\n`, { mode: 0o755 });
  const abort = new AbortController();
  const started = Date.now();
  const running = runProcess(script, [], { signal: abort.signal, timeoutMs: 60000 });
  for (let i = 0; i < 100 && !fs.existsSync(pidFile); i++) await new Promise((r) => setTimeout(r, 20));
  await new Promise((r) => setTimeout(r, 100));
  abort.abort();
  const r = await running;
  const pid = Number(fs.readFileSync(pidFile, "utf8"));
  const alive = (() => { try { process.kill(pid, 0); return true; } catch { return false; } })();
  if (alive) process.kill(pid, "SIGKILL"); // (never left running by the test)
  assert.equal(r.spawnError, undefined, `no AbortError: ${r.spawnError?.name}`);
  assert.equal(alive, false, "the helper is gone");
  assert.equal(r.stdout, "partial\n");
  assert.ok(Date.now() - started >= 3000, "SIGKILL after the grace");
});
