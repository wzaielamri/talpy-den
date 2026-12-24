// The app's terminals and hand-offs (core/src/platform/linux/terminals.ts, handoff.ts): a chat's terminal is one of
// the desktop's terminal app, and what VS Code shows in its own UI (a plan, a chat's changes) goes to the desktop's
// apps, all through jump.py, as the Plasma widget does. Here the backend is a stand-in jump.py that notes its argv
// and answers what the test says (ok, unless told): no terminal, viewer or VS Code ever opens.

import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as path from "node:path";
import { test } from "node:test";
import { spawnSync } from "node:child_process";
import { attachCommandLine, Backend } from "../src/agents/claudeCode/backend";
import { type Comparison, inside, isComparison } from "../src/comparisons";
import { DesktopEditor } from "../src/platform/linux/handoff";
import { DesktopTerminals } from "../src/platform/linux/terminals";
import { cacheDir } from "../src/settings";
import { sshCommand } from "../src/terminal";
import { FakeHost } from "./fakeHost";
import { testEnvironment, until } from "./support/modes";
import { repoPath } from "./support/repo";

const STAND_IN = `import json, os, sys
here = os.path.dirname(os.path.abspath(__file__))
args = sys.argv[1:]
if args[-1:] == ["--stdin-texts"]:
    args = args[:-1] + [x for pair in json.load(sys.stdin).items() for x in pair]
with open(os.path.join(here, "ran.jsonl"), "a") as f:
    f.write(json.dumps(args) + "\\n")
try:
    with open(os.path.join(here, "answer.json")) as f:
        answer = json.load(f)
except OSError:
    answer = {"ok": True, "message": ""}
print(json.dumps(answer))
`;

interface World {
  host: FakeHost; // (the app's window)
  backend: Backend;
  codeDir: string;
  ran(): string[][]; // jump.py's argvs, in order
  answer(a: { ok: boolean; message: string }): void; // what jump.py answers from now on
}

// A backend folder of its own (a stand-in jump.py), in the test environment
function world(): World {
  const env = testEnvironment();
  const codeDir = fs.mkdtempSync(path.join(env.root, "code-"));
  fs.writeFileSync(path.join(codeDir, "jump.py"), STAND_IN);
  const host = new FakeHost({ client: "app" });
  const backend = new Backend(codeDir, () => "python3", host.environment.variables);
  const log = path.join(codeDir, "ran.jsonl");
  return {
    host, backend, codeDir,
    ran: () => (fs.existsSync(log) ? fs.readFileSync(log, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l) as string[]) : []),
    answer: (a) => fs.writeFileSync(path.join(codeDir, "answer.json"), JSON.stringify(a)),
  };
}

const COMMAND = "claude --resume 9a8b7c6d-0000-4000-8000-000000000001";

test("run opens the line for its place in the desktop's terminal", async () => {
  const w = world();
  const terminals = new DesktopTerminals(w.host, w.backend, w.codeDir);
  await terminals.run("|a", "Fix the parser", COMMAND, { kind: "local" });
  await terminals.run("lab|a", "Fix the parser", COMMAND, { kind: "ssh", host: "lab" });
  await terminals.run("docker:web@lab|a", "Fix the parser", COMMAND, { kind: "ssh", host: "docker:web@lab" });
  assert.deepEqual(w.ran(), [
    ["--run-in-terminal", COMMAND],
    ["--run-in-terminal", sshCommand("lab", COMMAND, w.host.environment.variables)],
    ["--run-in-terminal", attachCommandLine("python3", w.codeDir, "docker:web@lab", COMMAND)],
  ]);
  // (the Python the settings name runs a container's remote.py --attach)
  w.host.set("pythonPath", "/opt/python3");
  await terminals.run("docker:web|a", "Fix the parser", COMMAND, { kind: "ssh", host: "docker:web" });
  assert.deepEqual(w.ran()[3], ["--run-in-terminal", attachCommandLine("/opt/python3", w.codeDir, "docker:web", COMMAND)]);
  // no terminal app: jump.py's message
  w.answer({ ok: false, message: "No terminal found to run it in" });
  await assert.rejects(terminals.run("new|1", "new chat", "claude", { kind: "local" }), { message: "No terminal found to run it in" });
  terminals.dispose();
});

test("a second run of one key at once opens no second terminal, as VS Code's shows the first", async () => {
  const w = world();
  const terminals = new DesktopTerminals(w.host, w.backend, w.codeDir);
  // (a double click: the second comes while the first is on its way)
  const [first, second] = await Promise.all([
    terminals.run("|a", "Fix the parser", COMMAND, { kind: "local" }),
    terminals.run("|a", "Fix the parser", COMMAND, { kind: "local" }),
  ]);
  assert.equal(second, first);
  assert.equal(await terminals.run("|a", "Fix the parser", COMMAND, { kind: "local" }), first);
  assert.equal(w.ran().length, 1);
  await terminals.run("|b", "Other chat", COMMAND, { kind: "local" });
  assert.equal(w.ran().length, 2, "another key: its own terminal");
  // one that didn't open is tried again
  w.answer({ ok: false, message: "No terminal found to run it in" });
  await assert.rejects(terminals.run("|c", "Third", COMMAND, { kind: "local" }));
  w.answer({ ok: true, message: "" });
  await terminals.run("|c", "Third", COMMAND, { kind: "local" });
  assert.equal(w.ran().length, 4);
  terminals.dispose();
});

test("a chat's on a host keeps its first terminal until a check of the host lists it, as VS Code's", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: 1_800_000_000_000 });
  const w = world();
  const terminals = new DesktopTerminals(w.host, w.backend, w.codeDir);
  const lab = { kind: "ssh", host: "lab" } as const;
  const start = Date.now();
  const run = (checkedAt?: number) => terminals.run("lab|a", "Fix the parser", COMMAND, lab, { chatOn: "lab", chatOnCheckedAt: checkedAt });
  const first = await run(start - 5000);
  // a minute on, no check of lab since: the same terminal (a second claude --resume would run beside the first)
  t.mock.timers.tick(60_000);
  assert.equal(await run(start - 5000), first);
  // a check that started before the chat had its time to start: it can't have listed it yet
  assert.equal(await run(start + 9_000), first);
  assert.equal(w.ran().length, 1);
  // one that started once it had: the chat isn't listed, so it isn't running: a new terminal
  const second = await run(start + 10_000);
  assert.notEqual(second, first);
  assert.equal(w.ran().length, 2);
  // with no check that answers, two minutes at most
  t.mock.timers.tick(119_999);
  assert.equal(await run(), second);
  t.mock.timers.tick(1);
  assert.notEqual(await run(), second);
  assert.equal(w.ran().length, 3);
  // a run of no chat on a host: ten seconds
  const plain = await terminals.run("|b", "Other chat", COMMAND, { kind: "local" });
  t.mock.timers.tick(9_999);
  assert.equal(await terminals.run("|b", "Other chat", COMMAND, { kind: "local" }), plain);
  t.mock.timers.tick(1);
  assert.notEqual(await terminals.run("|b", "Other chat", COMMAND, { kind: "local" }), plain);
  terminals.dispose();
});

// The real jump.py, with a stand-in konsole (noting its argv) alone on the window's PATH, on Plasma: an SSH host's line,
// quotes and all, is what the terminal's sh runs, between the trap and your shell
test("a line with quotes reaches the desktop's terminal as it is", async () => {
  const env = testEnvironment();
  const python = spawnSync("python3", ["-c", "import sys; print(sys.executable)"], { encoding: "utf8" }).stdout.trim();
  const bin = fs.mkdtempSync(path.join(env.root, "bin-"));
  const log = path.join(bin, "konsole.jsonl");
  for (const name of ["konsole", "systemd-run", "xdg-open"]) {
    fs.writeFileSync(path.join(bin, name),
      `#!${python} -I\nimport json, sys\nwith open(${JSON.stringify(path.join(bin, `${name}.jsonl`))}, "a") as f:\n    f.write(json.dumps(sys.argv[1:]) + "\\n")\n`,
      { mode: 0o755 });
  }
  const host = new FakeHost({ client: "app" });
  Object.assign(host.environment.variables, { PATH: bin, XDG_CURRENT_DESKTOP: "KDE", SHELL: "/bin/bash" });
  const codeDir = repoPath("package", "contents", "code");
  const terminals = new DesktopTerminals(host, new Backend(codeDir, () => python, host.environment.variables), codeDir);
  const command = `cd '/home/me/my app' 2>/dev/null; claude --resume abc -p "it's \"done\"?"`;
  await terminals.run("lab|a", "Fix the parser", command, { kind: "ssh", host: "lab" });
  // (its whole line, not only its file: that is there a moment before)
  assert.ok(await until(() => fs.existsSync(log) && fs.readFileSync(log, "utf8").endsWith("\n"), 10000), "konsole ran");
  const line = sshCommand("lab", command, host.environment.variables);
  assert.deepEqual(fs.readFileSync(log, "utf8").trim().split("\n").map((l) => JSON.parse(l)),
    [["--workdir", env.home, "-e", "/bin/sh", "-c", `trap : INT; ${line}; exec /bin/bash`]]);
  assert.ok(!fs.existsSync(path.join(bin, "systemd-run.jsonl")) && !fs.existsSync(path.join(bin, "xdg-open.jsonl")));
  terminals.dispose();
});

test("find never finds a terminal, and a handle takes no text", async () => {
  const w = world();
  const terminals = new DesktopTerminals(w.host, w.backend, w.codeDir);
  terminals.onDidClose(() => assert.fail("the desktop's terminals are never told closed"));
  assert.equal(await terminals.find(new Set([process.pid]), false), undefined);
  assert.equal(await terminals.find(new Set([process.pid]), true), undefined);
  const handle = await terminals.run("|a", "Fix the parser", COMMAND, { kind: "local" });
  handle.show();
  handle.sendText("Go on\n", false);
  handle.sendText("\r", false);
  assert.equal(w.ran().length, 1, "nothing but the run reached jump.py");
  const said = w.host.recorded.logs.filter((l) => l.includes("takes no text"));
  assert.equal(said.length, 1, "said once for the handle");
  assert.match(said[0], /Fix the parser/);
  const other = await terminals.run("|b", "Other chat", COMMAND, { kind: "local" });
  other.sendText("x", true);
  assert.equal(w.host.recorded.logs.filter((l) => l.includes("takes no text")).length, 2, "and once for each other one");
  terminals.dispose();
});

test("showDoc and editFile open with the markdownApp setting", async () => {
  const w = world();
  const editor = new DesktopEditor(w.host, w.backend);
  const plan = "/home/me/.claude/plans/fix-the-parser.md";
  assert.equal(await editor.showDoc(plan), "");
  w.host.set("markdownApp", "browser");
  await editor.editFile(plan);
  assert.equal(await editor.showDoc(plan, { onWindowHost: false }), "");
  assert.deepEqual(w.ran(), [
    ["--show-markdown", plan, "--markdown-app", "auto"],
    ["--edit-markdown", plan, "--markdown-app", "browser"],
    ["--show-markdown", plan, "--markdown-app", "browser"],
  ]);
  w.answer({ ok: false, message: `Saved it as ${plan}, but there's no xdg-open to show it with` });
  assert.equal(await editor.showDoc(plan), `Saved it as ${plan}, but there's no xdg-open to show it with`);
});

// A comparison as the backend gives it (jump.py --changes --list): its copies of the files from before in a folder of
// its own under the cache's changes folder, one subfolder a file
function comparisonIn(cache: string): { comparison: Comparison; folder: string } {
  const folder = path.join(cache, "changes", "20261122-101500-abc");
  const items = ["parser.py", "notes.md"].map((name, i) => {
    const original = path.join(folder, String(i), name);
    fs.mkdirSync(path.dirname(original), { recursive: true });
    fs.writeFileSync(original, "before\n");
    return { label: name, path: `/home/me/repos/app/${name}`, original, created: false, deleted: i === 1 };
  });
  return { comparison: { title: "Fix the parser: all changes", folder: "/home/me/repos/app", items }, folder };
}

test("openComparison writes its manifest in the comparison's own folder and hands it to jump.py", async () => {
  const w = world();
  const editor = new DesktopEditor(w.host, w.backend);
  const cache = cacheDir(w.host.environment.variables);
  const { comparison, folder } = comparisonIn(cache);
  assert.equal(await editor.openComparison(comparison), "");
  const manifest = path.join(folder, "changes.json");
  assert.deepEqual(w.ran(), [["--open-comparison", manifest]]);
  // what --changes writes and VS Code's changes view reads (vscode/src/changes.ts: a comparison, in the changes folder)
  const written: unknown = JSON.parse(fs.readFileSync(manifest, "utf8"));
  assert.deepEqual(written, comparison);
  assert.ok(isComparison(written) && inside(manifest, path.join(cache, "changes")));
  // nothing else left: the folder goes with the comparison (jump.py removes them after a day)
  assert.deepEqual(fs.readdirSync(path.join(cache, "changes")), ["20261122-101500-abc"]);
  assert.deepEqual(fs.readdirSync(folder).sort(), ["0", "1", "changes.json"]);
  // one file of it (Talpy Chat's review): the same folder's manifest, now of that file
  const one = { ...comparison, title: "Fix the parser: all changes: notes.md", items: [comparison.items[1]] };
  assert.equal(await editor.openComparison(one), "");
  assert.deepEqual(JSON.parse(fs.readFileSync(manifest, "utf8")), one);
  // jump.py's message when it can't
  w.answer({ ok: false, message: "VS Code isn't installed: a chat's changes open in VS Code's changes view" });
  assert.equal(await editor.openComparison(comparison), "VS Code isn't installed: a chat's changes open in VS Code's changes view");
  // copies that aren't Talpy Den's: nothing written, jump.py not asked
  const elsewhere = { ...comparison, items: [{ ...comparison.items[0], original: "/home/me/repos/app/parser.py.orig" }] };
  assert.equal(await editor.openComparison(elsewhere), "that isn't one of Talpy Den's comparisons");
  assert.equal(w.ran().length, 3);
});

// (the cache may be shared with another program, which can see the comparison's folder appear and the app's pid)
test("openComparison writes nothing through a link put beside its copies", async () => {
  const w = world();
  const editor = new DesktopEditor(w.host, w.backend);
  const cache = cacheDir(w.host.environment.variables);
  const { comparison, folder } = comparisonIn(cache);
  const mine = path.join(cache, "mine");
  fs.writeFileSync(mine, "mine");
  for (const name of ["changes.json", `.changes.json.${process.pid}.tmp`]) {
    fs.rmSync(path.join(folder, name), { force: true });
    fs.symlinkSync(mine, path.join(folder, name));
  }
  assert.equal(await editor.openComparison(comparison), "");
  assert.equal(fs.readFileSync(mine, "utf8"), "mine");
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(folder, "changes.json"), "utf8")), comparison);
});

test("editFile rejects when jump.py fails", async () => {
  const w = world();
  const editor = new DesktopEditor(w.host, w.backend);
  const memory = "/home/me/.claude/projects/-home-me-repos-app/memory/notes.md";
  await editor.editFile(memory);
  w.answer({ ok: false, message: `There's no xdg-open to open ${memory} with` });
  await assert.rejects(editor.editFile(memory), { message: `There's no xdg-open to open ${memory} with` });
  assert.deepEqual(w.ran().map((argv) => argv[0]), ["--edit-markdown", "--edit-markdown"]);
});

test("there is never a Claude Code panel", async () => {
  const w = world();
  const editor = new DesktopEditor(w.host, w.backend);
  editor.onDidChangeClaudePanel(() => assert.fail("no panel comes or goes"));
  assert.equal(await editor.claudePanelAvailable(), false);
  assert.equal(editor.claudeCodeInstalled(), false);
  assert.equal(editor.localPanelConfigDir(), "");
  assert.equal(editor.localPanelProfileKey(), "");
  await editor.openPanelChat("Fix the parser");
  assert.ok(w.host.recorded.logs.some((l) => l.includes("Claude Code panel")), "asked for anyway: said in the log");
  // (and no editor of the app holds a plan's text or your comments on it)
  await editor.saveEdits("/home/me/.claude/plans/fix-the-parser.md");
  assert.deepEqual(await editor.planComments("/home/me/.claude/plans/fix-the-parser.md"), []);
  editor.clearPlanComments("/home/me/.claude/plans/fix-the-parser.md");
  assert.deepEqual(w.ran(), [], "jump.py never asked");
});
