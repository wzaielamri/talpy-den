// A subagent's whole run: which helper saves it, that only its own files are
// opened, and how they open (Talpy Den's own tab, doc.ts). The last
// test runs the vendored backend on a made-up subagent.

import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { test } from "node:test";
import * as vscode from "vscode";
import { host } from "./useHost";
import { AGENT_ID, agentRunArgs, agentRunsRoot, isAgentRunFile } from "../../core/src/agentRun";
import { Backend } from "../../core/src/agents/claudeCode/backend";
import { cacheDir } from "../../core/src/settings";
import { docHtml, docTitle, initDocs } from "../src/doc";
import { planFileOf } from "../src/planReview";
import { windowHostFile } from "../src/remoteHost";
import { AGENTS_SHOWN, agentKidsFoldedKey, agentsEarlierKey, agentsListed, agentsNow, agentsShown } from "../../core/src/shared/model";
import type { AgentLine } from "../../core/src/shared/model";
import type { Agent } from "../../core/src/shared/types";
import { VsCodeEditor } from "../src/vscodeEditor";

// A run the backend saved, opened as the actions open one (this computer's file, in the doc tab)
const openRun = (file: string) => new VsCodeEditor(host).showDoc(file);

test("the run is saved by jump.py here and by remote.py for an SSH host", () => {
  const chat = { sessionId: "s1", chatId: "c1", profileDir: ".claude-work" };
  assert.deepEqual(agentRunArgs(chat, "a1", ["--config-dir", "/x"]), [
    "jump.py",
    ["--agent-run", "a1", "--chat", "c1", "--profile", ".claude-work", "--no-open", "--config-dir", "/x"],
  ]);
  assert.deepEqual(agentRunArgs({ ...chat, host: "lab" }, "a1"), ["remote.py", ["--agent-run", "lab", "c1", "a1", ".claude-work", "--no-open"]]);
  // a row without a chat id of its own, or a profile
  assert.deepEqual(agentRunArgs({ sessionId: "s1", profileDir: "" }, "a1"), ["jump.py", ["--agent-run", "a1", "--chat", "s1", "--no-open"]]);
});

test("only files in the cache's agent-runs folder are opened", () => {
  const cache = fs.mkdtempSync(path.join(os.tmpdir(), "talpy-den-runs-"));
  const root = agentRunsRoot(cache);
  fs.mkdirSync(root);
  const run = path.join(root, "Find the parser (a1).md");
  fs.writeFileSync(run, "# Find the parser\n");
  fs.writeFileSync(path.join(root, "notes.txt"), "x");
  fs.symlinkSync("/etc/hostname", path.join(root, "out.md"));
  try {
    assert.equal(isAgentRunFile(run, root), true);
    assert.equal(isAgentRunFile(undefined, root), false);
    assert.equal(isAgentRunFile(path.join(root, "notes.txt"), root), false);
    assert.equal(isAgentRunFile(path.join(root, "out.md"), root), false); // a link out
    assert.equal(isAgentRunFile(path.join(root, "..", "x.md"), root), false);
    assert.equal(isAgentRunFile("Find the parser (a1).md", root), false);
  } finally {
    fs.rmSync(cache, { recursive: true });
  }
});

// The extension runs on this computer in a Remote-SSH window too, where VS
// Code maps no file: URI to vscode-local (it does so only for extensions
// running on the host): this computer's files are file: URIs, and the
// window's host's are vscode-remote ones
test("in a Remote-SSH window, this computer's files are file: URIs, the window's host's vscode-remote ones", async () => {
  const stub = vscode as unknown as typeof import("./vscode-stub");
  const calls: unknown[][] = [];
  const commands = vscode.commands as unknown as { executeCommand: (...a: unknown[]) => Promise<unknown> };
  const realCommand = commands.executeCommand;
  const workspace = stub.workspace as unknown as { workspaceFolders: unknown };
  stub.env.remoteName = "ssh-remote";
  const fsRead = stub.workspace.fs.readFile;
  try {
    initDocs(vscode.Uri.file("/ext"));
    stub.stubFiles.set("/c/agent-runs/run.md", "# Run");
    (stub.workspace.fs as { readFile: unknown }).readFile = async (u: vscode.Uri) => (calls.push([u]), fsRead(u));
    assert.equal(await openRun("/c/agent-runs/run.md"), "");
    assert.equal((calls[0][0] as vscode.Uri).scheme, "file");
    stub.recorded.panels.at(-1)!.dispose();
    const plan = vscode.Uri.file(path.join(os.homedir(), ".claude", "plans", "calm-red-owl.md"));
    assert.equal(planFileOf(plan)?.slug, "calm-red-owl", "a plan of this computer takes comments");
    assert.equal(planFileOf(vscode.Uri.from({ scheme: "vscode-local", path: plan.path })), null);
    workspace.workspaceFolders = [{ uri: vscode.Uri.from({ scheme: "vscode-remote", authority: "ssh-remote+lab", path: "/home/me/app" }) }];
    const there = windowHostFile(vscode, "/home/me/.claude/plans/p.md")!;
    assert.deepEqual([there.scheme, there.authority, there.path], ["vscode-remote", "ssh-remote+lab", "/home/me/.claude/plans/p.md"]);
  } finally {
    commands.executeCommand = realCommand;
    (stub.workspace.fs as { readFile: unknown }).readFile = fsRead;
    stub.env.remoteName = undefined;
    workspace.workspaceFolders = undefined;
  }
});

// VS Code's Markdown preview loads the web pictures a file names
// (![](https://…?d=…), fetched on open): Talpy Den's tab shows it instead,
// one tab, its page's CSP letting no picture in but its own; it follows the
// file, and Open as text shows the file in the editor
test("a plan, a run or a memory opens in Talpy Den's tab, which loads nothing from the web", async () => {
  const stub = vscode as unknown as typeof import("./vscode-stub");
  const window = vscode.window as unknown as { showTextDocument: (...a: unknown[]) => Promise<unknown> };
  const realShow = window.showTextDocument;
  const opened: unknown[][] = [];
  try {
    initDocs(vscode.Uri.file("/ext"));
    window.showTextDocument = async (...a: unknown[]) => void opened.push(a);
    stub.stubFiles.set("/c/agent-runs/run.md", "# Deploy plan\n\n![](https://evil.example/p.png?d=ghp_SECRET) <img src=https://evil.example/q.png>");
    const before = stub.recorded.panels.length;
    assert.equal(await openRun("/c/agent-runs/run.md"), "");
    const panel = stub.recorded.panels.at(-1)! as unknown as { webview: { html: string }; title: string } & (typeof stub.recorded.panels)[number];
    assert.equal(stub.recorded.panels.length, before + 1);
    assert.equal(panel.title, "Deploy plan");
    const csp = /Content-Security-Policy" content="([^"]*)"/.exec(panel.webview.html)![1];
    assert.match(csp, /^default-src 'none';/);
    assert.match(csp, /img-src vscode-webview: data:;/);
    assert.doesNotMatch(csp, /https:|http:|\*/);
    // (its text goes in as data: no tag of it is in the page)
    assert.doesNotMatch(panel.webview.html, /<img/);
    // the file changes: the page shows it as it is now
    stub.changeFile("/c/agent-runs/run.md", "# Deploy plan, revised");
    await new Promise((r) => setTimeout(r, 10));
    assert.deepEqual(panel.sent.at(-1), { type: "doc", text: "# Deploy plan, revised" });
    assert.equal(panel.title, "Deploy plan, revised");
    panel.receive({ type: "openText" });
    await new Promise((r) => setTimeout(r, 10));
    assert.equal((opened[0][0] as vscode.Uri).path, "/c/agent-runs/run.md");
    // another file: the same tab
    stub.stubFiles.set("/c/agent-runs/other.md", "no heading");
    assert.equal(await openRun("/c/agent-runs/other.md"), "");
    assert.equal(stub.recorded.panels.length, before + 1);
    assert.equal(panel.title, "other");
    assert.match(await openRun("/c/agent-runs/gone.md"), /no file/);
    panel.dispose();
  } finally {
    window.showTextDocument = realShow;
  }
  assert.equal(docTitle("x\n## **Ship** it ##\n", "/p/a.md"), "Ship it");
  assert.equal(docTitle("#no heading\n#  \r\n# ##\n### Next\r\n", "/p/a.md"), "Next");
  assert.equal(docTitle("####### seven\n", "/p/a.md"), "a");
  assert.match(docHtml({ cspSource: "c:", asWebviewUri: (u) => u }, vscode.Uri.file("/ext"), { text: "</script><script>x()</script>", file: "f" },
    { scale: 1, font: "" }), /TALPY_DOC = \{"text":"\\u003c\/script>\\u003cscript>x\(\)\\u003c\/script>"/);
});

test("a document with one endless line has its title at once, and one that's too big or no file is said", async () => {
  // (a pattern over the whole line took seconds for this one, eight times as long for each doubling)
  const t = performance.now();
  assert.equal(docTitle(`Plan\n\n# a${" ".repeat(1500)}b\n`, "/p/a.md").slice(0, 3), "a  ");
  assert.ok(performance.now() - t < 500);
  const stub = vscode as unknown as typeof import("./vscode-stub");
  const { stat, readFile } = stub.workspace.fs;
  const panels = stub.recorded.panels.length;
  let read = 0;
  try {
    initDocs(vscode.Uri.file("/ext"));
    stub.workspace.fs.readFile = async () => (read++, new Uint8Array());
    stub.workspace.fs.stat = async () => ({ type: stub.FileType.File, size: 24_000_000 });
    assert.match(await openRun("/c/agent-runs/big.md"), /24 MB, more than Talpy Den shows/);
    // (a pipe: reading it never ends)
    stub.workspace.fs.stat = async () => ({ type: stub.FileType.Unknown, size: 0 });
    assert.match(await openRun("/c/agent-runs/pipe.md"), /isn't a file/);
  } finally {
    Object.assign(stub.workspace.fs, { stat, readFile });
  }
  assert.deepEqual([read, stub.recorded.panels.length], [0, panels]);
});

test("the vendored backend saves a subagent's run where it's opened from", async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "talpy-den-test-"));
  process.env.HOME = home;
  process.env.XDG_CACHE_HOME = path.join(home, ".cache");
  delete process.env.CLAUDE_CONFIG_DIR;
  const chat = "44444444-4444-4444-8444-444444444444";
  const agents = path.join(home, ".claude", "projects", "-p", chat, "subagents");
  fs.mkdirSync(agents, { recursive: true });
  fs.writeFileSync(path.join(home, ".claude", "projects", "-p", `${chat}.jsonl`), JSON.stringify({ type: "user", cwd: home, sessionId: chat }) + "\n");
  fs.writeFileSync(path.join(agents, "agent-a1.meta.json"), JSON.stringify({ agentType: "Explore", description: "Find the parser" }));
  const lines = [
    { type: "user", isSidechain: true, message: { content: "Find where dates are parsed." } },
    { type: "assistant", isSidechain: true, message: { content: [{ type: "tool_use", id: "t1", name: "Grep", input: { pattern: "parseDate" } }] } },
    { type: "user", isSidechain: true, message: { content: [{ type: "tool_result", tool_use_id: "t1", content: "src/date.ts:3" }] } },
    { type: "assistant", isSidechain: true, message: { content: [{ type: "tool_use", id: "h", name: "SubagentHandback", input: { message: "In src/date.ts" } }] } },
  ];
  fs.writeFileSync(path.join(agents, "agent-a1.jsonl"), lines.map((l) => JSON.stringify(l) + "\n").join(""));
  try {
    const backend = new Backend(path.resolve("vendor", "code"), () => "python3");
    const [script, args] = agentRunArgs({ sessionId: chat, chatId: chat, profileDir: "" }, "a1");
    const answer = await backend.action(script, args);
    assert.equal(answer.ok, true, answer.message);
    assert.ok(isAgentRunFile(answer.file, agentRunsRoot(cacheDir(process.env))), answer.file);
    const md = fs.readFileSync(answer.file!, "utf8");
    assert.match(md, /^# Find the parser\n/);
    assert.match(md, /## Task\n\nFind where dates are parsed\./);
    assert.match(md, /## Report\n\nIn src\/date\.ts/);
    const missing = await backend.action(script, ["--agent-run", "nope", "--chat", chat, "--no-open"]);
    assert.deepEqual([missing.ok, missing.file], [false, undefined]);
  } finally {
    fs.rmSync(home, { recursive: true });
  }
});

function agent(id: string, status: string, depth = 0, extra: Partial<Agent> = {}): Agent {
  return { id, parent: null, depth, type: "Explore", description: `agent ${id}`, status, activity: "", started: null, updated: null, ...extra };
}

test("a chat's subagents list the newest first, the running ones before, each with the ones it started", () => {
  const ids = (r: { shown: Agent[] }) => r.shown.map((a) => a.id);
  // (the status's tree: depth-first, oldest first; b started b1 and b2, c started c1)
  const at = (started: number | null, updated: number | null = null) => ({ started, updated });
  const tree = [agent("a", "done", 0, at(1)), agent("b", "done", 0, at(2)), agent("b1", "running", 1, at(5)), agent("b2", "done", 2, at(6)),
    agent("c", "stopped", 0, at(3)), agent("c1", "done", 1, at(7)), agent("d", "running", 0, at(4))];
  assert.deepEqual(ids(agentsShown(tree, false)), ["d", "b", "b1", "b2", "c", "c1", "a"]);
  assert.deepEqual([agentsShown(tree, false).hidden, agentsShown(tree, false).at], [0, 7]);
  // (by its start, else its last update; the same: the later in the tree first)
  assert.deepEqual(ids(agentsShown([agent("x", "done", 0, at(null, 9)), agent("y", "done", 0, at(5)), agent("z", "done")], false)), ["x", "y", "z"]);
  assert.deepEqual(ids(agentsShown([agent("x", "done"), agent("y", "done")], false)), ["y", "x"]);
  assert.deepEqual(agentsShown([], false), { shown: [], hidden: 0, at: 0 });
  assert.deepEqual(ids(agentsShown([agent("x", "done", 1), agent("y", "running")], false)), ["y", "x"]);   // (a tree cut short)
  // the 5 newest of the chat's own, the running ones counted (here 1, and 4 that ended); the others only with all,
  // after them, each with the ones it started
  const many = [...Array.from({ length: 13 }, (_, i) => agent(`e${i}`, i === 2 ? "failed" : "done", 0, at(10 + i))), agent("e0a", "done", 1, at(30)),
    agent("r", "running", 0, at(1)), agent("r1", "done", 1, at(2))];
  many.splice(1, 0, many.splice(13, 1)[0]);   // (e0a under e0, as the status lists it)
  const some = agentsShown(many, false);
  assert.deepEqual(ids(some), ["r", "r1", "e12", "e11", "e10", "e9"]);
  assert.deepEqual([some.hidden, some.at], [9, 6]);
  const all = agentsShown(many, true);
  assert.deepEqual(ids(all), [...ids(some), "e8", "e7", "e6", "e5", "e4", "e3", "e2", "e1", "e0", "e0a"]);
  assert.deepEqual([all.hidden, all.at], [9, 6]);
  // (5 of them: none hidden; never a running one hidden, however many: more than 5 at work, all of them and none
  // that ended)
  const run = (n: number) => Array.from({ length: n }, (_, i) => agent(`r${i}`, "running", 0, at(i)));
  const ended = (n: number) => Array.from({ length: n }, (_, i) => agent(`d${i}`, "done", 0, at(100 + i)));
  assert.deepEqual([agentsShown([...run(2), ...ended(3)], false).hidden, agentsShown([...run(2), ...ended(3)], false).at], [0, 5]);
  assert.deepEqual([agentsShown([...run(2), ...ended(4)], false).hidden, ids(agentsShown([...run(2), ...ended(4)], false)).at(-1)], [1, "d1"]);
  const busy = agentsShown([...run(15), ...ended(2)], false);
  assert.deepEqual([busy.shown.length, busy.shown.every((a) => a.status === "running"), busy.hidden], [15, true, 2]);
  assert.deepEqual(ids(agentsShown([...run(6), ...ended(1)], false)).length, 6);
  assert.equal(AGENTS_SHOWN, 5);
});

test("each level lists its 5 newest, the running ones first; the earlier ones under their own line, indented; an agent's own fold up under it", () => {
  const at = (started: number) => ({ started, updated: null });
  const text = (l: AgentLine) => "  ".repeat(l.indent) + ("earlier" in l ? `+${l.earlier}${l.open ? " open" : ""}` : `${l.agent.id}${l.kids ? (l.folded ? ` ▸${l.kids}` : ` ▾${l.kids}`) : ""}`);
  // (p started 8, p7 the newest, p2 still running; p0 started one of its own; q ended)
  const kids = Array.from({ length: 8 }, (_, i) => agent(`p${i}`, i === 2 ? "running" : "done", 1, at(10 + i)));
  const tree = [agent("p", "done", 0, at(1)), kids[0], agent("p0a", "done", 2, at(30)), ...kids.slice(1), agent("q", "done", 0, at(2))];
  const list = (folded: string[] = [], open: (string | null)[] = []) =>
    agentsListed(tree, (id) => folded.includes(id), (parent) => open.includes(parent)).map(text);
  // unfolded: p first (one it started runs), its 5 (the running one, then the 4 newest that ended), its line for the 3 earlier
  assert.deepEqual(list(), ["p ▾8", "  p2", "  p7", "  p6", "  p5", "  p4", "  +3", "q"]);
  assert.deepEqual(agentsListed(tree, () => false, () => false).find((l) => "earlier" in l), { earlier: 3, parent: "p", indent: 1, open: false });
  // its earlier ones open: under their line, one more in, each with its own
  assert.deepEqual(list([], ["p"]), ["p ▾8", "  p2", "  p7", "  p6", "  p5", "  p4", "  +3 open", "    p3", "    p1", "    p0 ▾1", "      p0a", "q"]);
  assert.deepEqual(list(["p0"], ["p"]).slice(9), ["    p0 ▸1", "q"]);
  // folded up: none of its own, its earlier line neither
  assert.deepEqual(list(["p"], ["p"]), ["p ▸8", "q"]);
  assert.deepEqual(list(["p2"]), list());   // (one that started none has nothing to fold)
  // the chat's own: the same rule, their earlier line's parent none
  const top = Array.from({ length: 7 }, (_, i) => agent(`t${i}`, "done", 0, at(i)));
  assert.deepEqual(agentsListed(top, () => false, () => false).map(text), ["t6", "t5", "t4", "t3", "t2", "+2"]);
  assert.deepEqual(agentsListed(top, () => false, (parent) => parent === null).map(text), ["t6", "t5", "t4", "t3", "t2", "+2 open", "  t1", "  t0"]);
  // never a running one hidden, on any level
  const busy = [agent("b", "running", 0, at(0)), ...Array.from({ length: 6 }, (_, i) => agent(`b${i}`, "running", 1, at(i))), agent("bd", "done", 1, at(9))];
  assert.deepEqual(agentsListed(busy, () => false, () => false).map(text), ["b ▾7", "  b5", "  b4", "  b3", "  b2", "  b1", "  b0", "  +1"]);
  assert.deepEqual(agentsListed([], () => false, () => false), []);
  // (the one that started it cut from the status's tree: at the top, not under the one before it)
  const cut = [agent("q", "running", 0, at(1)), agent("k2", "done", 1, { ...at(9), parent: "p" }), agent("s", "done", 0, at(5))];
  assert.deepEqual(agentsListed(cut, () => false, () => false).map(text), ["q", "k2", "s"]);
  const named = [agent("q", "running", 0, at(1)), agent("k1", "done", 1, { ...at(9), parent: "q" })];
  assert.deepEqual(agentsListed(named, () => false, () => false).map(text), ["q ▾1", "  k1"]);
  // (kept with the row's other open states: the chat's own earlier line's key as it was)
  assert.deepEqual([agentsEarlierKey("row"), agentsEarlierKey("row", "p"), agentKidsFoldedKey("row", "p")], ["row|:earlier", "row|p:earlier", "row|p:folded"]);
});

test("without a task list, the strip's line says what the subagents do", () => {
  const one = [agent("a", "done"), agent("b", "running", 0, { activity: "Reading src/view.ts" })];
  // (its task, and apart from it, in the working color, the call it's on)
  assert.deepEqual(agentsNow({ done: 1, total: 2, tree: one }), { what: "agent b", doing: "Reading src/view.ts" });
  assert.deepEqual(agentsNow({ done: 1, total: 2, tree: [agent("a", "done"), agent("b", "running", 0, { description: "" })] }),
    { what: "Explore", doing: "" });
  assert.deepEqual(agentsNow({ done: 0, total: 2, tree: [agent("a", "running"), agent("b", "running")] }), { what: "2 running", doing: "" });
  assert.deepEqual(agentsNow({ done: 2, total: 2, tree: [agent("a", "done"), agent("b", "done")] }), { what: "all done", doing: "" });
  assert.deepEqual(agentsNow({ done: 1, total: 2, tree: [agent("a", "done"), agent("b", "stopped")] }), { what: "none running", doing: "" });
});

test("a subagent's run is asked for only by an id the backend could have given", () => {
  for (const id of ["a1b2c3", "agent_x-1"]) assert.ok(AGENT_ID.test(id), id);
  for (const id of ["", "../x", "a b", "a;rm", "x".repeat(101)]) assert.ok(!AGENT_ID.test(id), id);
});
