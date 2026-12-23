// VsCodeEditor, the EditorPort on VS Code: each part of VS Code's own UI the core asks for (the changes
// view, Talpy Den's doc tab, an editor tab, the plan review's comments, Claude Code's panel), shown as the
// extension shows it today.

import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";
import * as vscode from "vscode";
import * as stub from "./vscode-stub";
import { host } from "./useHost";
import type { AccountSwitch } from "../../core/src/accountSwitch";
import { initDocs } from "../src/doc";
import { PlanReview } from "../src/planReview";
import { VsCodeEditor } from "../src/vscodeEditor";
import { Actions } from "../../core/src/actions";
import type { Backend } from "../../core/src/agents/claudeCode/backend";
import type { Comparison } from "../../core/src/comparisons";
import type { Dashboard } from "../../core/src/dashboard";
import type { TerminalPort } from "../../core/src/ports";

const last = () => stub.calls[stub.calls.length - 1];
const named = (u: vscode.Uri) => `${u.scheme}:${u.authority}:${u.path}`;

beforeEach(() => {
  stub.calls.length = 0;
  stub.answers.clear();
  stub.sectionValues.clear();
  stub.workspace.textDocuments = [];
  stub.env.remoteName = undefined;
  stub.setWorkspaceFolders(undefined);
  initDocs(vscode.Uri.file("/ext"));
});

// (the extensions a test installs are gone after it, whether it passed or not)
afterEach(() => stub.installedExtensions.clear());

test("openComparison opens VS Code's changes view", async () => {
  const c: Comparison = {
    title: "Fix the parser: all changes",
    folder: "/home/me/app",
    items: [{ label: "parse.ts", path: "/home/me/app/parse.ts", original: "/cache/changes/1/0/parse.ts", created: false, deleted: false }],
  };
  assert.equal(await new VsCodeEditor(host).openComparison(c), "");
  const { method, args } = last();
  assert.equal(method, "executeCommand");
  assert.equal(args[0], "vscode.changes");
  assert.equal(args[1], "Fix the parser: all changes");
  assert.deepEqual((args[2] as (vscode.Uri | undefined)[][]).map((r) => r.map((u) => u?.path)), [
    ["/home/me/app/parse.ts", "/cache/changes/1/0/parse.ts", "/home/me/app/parse.ts"],
  ]);
});

test("showDoc opens Talpy Den's doc tab", async () => {
  stub.stubFiles.set("/home/me/.claude/plans/calm-red-owl.md", "# Ship the parser");
  const before = stub.recorded.panels.length;
  const editor = new VsCodeEditor(host);
  assert.equal(await editor.showDoc("/home/me/.claude/plans/calm-red-owl.md"), "");
  assert.equal(stub.recorded.panels.length, before + 1);
  const panel = stub.recorded.panels.at(-1)! as unknown as { title: string } & (typeof stub.recorded.panels)[number];
  assert.equal(panel.title, "Ship the parser");
  // a file it can't read: the error, to report
  assert.match(await editor.showDoc("/home/me/.claude/plans/gone.md"), /no file/);
  panel.dispose();
});

// actions' openPlan and openMemory: a plan or memory of the host a Remote-SSH window is connected to opens as
// the window names it (vscode-remote), one of this computer as file: (windowHostFile)
test("a file of the window's host opens as the window names it, in the doc tab or an editor tab", async () => {
  const fsRead = stub.workspace.fs.readFile;
  const window = vscode.window as unknown as { showTextDocument: (...a: unknown[]) => Promise<unknown> };
  const realShow = window.showTextDocument;
  const read: vscode.Uri[] = [];
  const shown: unknown[][] = [];
  const file = "/home/me/.claude/plans/p.md";
  try {
    stub.stubFiles.set(file, "# P");
    (stub.workspace.fs as { readFile: unknown }).readFile = async (u: vscode.Uri) => (read.push(u), fsRead(u));
    window.showTextDocument = async (...a: unknown[]) => void shown.push(a);
    const editor = new VsCodeEditor(host);
    stub.env.remoteName = "ssh-remote";
    stub.setWorkspaceFolders([{ name: "app", uri: vscode.Uri.from({ scheme: "vscode-remote", authority: "ssh-remote+lab", path: "/home/me/app" }) }]);
    assert.equal(await editor.showDoc(file, { onWindowHost: true }), "");
    await editor.editFile(file, { onWindowHost: true });
    // (this computer's: file:, in a Remote-SSH window too)
    assert.equal(await editor.showDoc(file), "");
    await editor.editFile(file);
    // (the host's, in a window that has nothing of it open: refused, never the file of that path here)
    stub.env.remoteName = undefined;
    stub.setWorkspaceFolders(undefined);
    assert.match(await editor.showDoc(file, { onWindowHost: true }), /folder of that host/);
    await assert.rejects(editor.editFile(file, { onWindowHost: true }), /folder of that host/);
    const there = `vscode-remote:ssh-remote+lab:${file}`;
    const here = `file::${file}`;
    assert.deepEqual(read.map(named), [there, here]);
    assert.deepEqual(shown.map(([u, o]) => [named(u as vscode.Uri), o]), [[there, { preview: false }], [here, { preview: false }]]);
    // (one that isn't there yet: unsaved, VS Code makes it as you save it)
    await editor.editFile("/home/me/.codex/AGENTS.md", { unsaved: true });
    assert.equal(named(shown.at(-1)![0] as vscode.Uri), "untitled::/home/me/.codex/AGENTS.md");
    // one that can't open: the error is thrown, for the caller to report
    window.showTextDocument = async () => {
      throw new Error("cannot open file:///nowhere");
    };
    await assert.rejects(editor.editFile("/nowhere"), /cannot open/);
  } finally {
    (stub.workspace.fs as { readFile: unknown }).readFile = fsRead;
    window.showTextDocument = realShow;
    stub.recorded.panels.at(-1)?.dispose();
  }
});

// actions' sendPlanFeedback: what you changed and didn't save yet counts, then your comments on the plan's lines
test("plan feedback: an editor's unsaved changes are saved, the plan review's comments read and cleared", async () => {
  const editor = new VsCodeEditor(host);
  const saved: string[] = [];
  const doc = (path: string, isDirty: boolean) => ({ uri: vscode.Uri.file(path), isDirty, save: async () => (saved.push(path), true) });
  stub.workspace.textDocuments = [doc("/p/a.md", true), doc("/p/b.md", false)];
  await editor.saveEdits("/p/a.md");
  await editor.saveEdits("/p/b.md"); // (nothing unsaved)
  await editor.saveEdits("/p/c.md"); // (not open)
  assert.deepEqual(saved, ["/p/a.md"]);
  // no plan review yet: no comments, nothing to clear
  assert.deepEqual(await editor.planComments("/p/a.md"), []);
  editor.clearPlanComments("/p/a.md");
  // with the plan review it's given (extension.ts's)
  const comment = { from: 3, to: 4, quote: "- step two", text: "Do this first" };
  const cleared: string[] = [];
  const reviewing = new VsCodeEditor(host, { comments: async (f: string) => (f === "/p/a.md" ? [comment] : []), clear: (f: string) => void cleared.push(f) } as unknown as PlanReview);
  assert.deepEqual(await reviewing.planComments("/p/a.md"), [comment]);
  reviewing.clearPlanComments("/p/a.md");
  assert.deepEqual(cleared, ["/p/a.md"]);
});

// Send Feedback (actions' sendPlanFeedback in the core) reads your comments through the editor, which has the plan
// review: they go to Claude with the feedback (jump.py --comments), and once sent they're gone. (The extension's
// own editor and review, as it's activated: activate.test.ts.)
test("plan feedback through the actions carries your comments on the plan's lines to Claude, then clears them", async () => {
  const plan = "/home/me/.claude/plans/calm-red-owl.md";
  stub.stubFiles.set(plan, "# Plan\n\n1. Parse the file\n2. Ship it\n");
  const review = new PlanReview(() => []);
  let disposed = 0;
  const thread = { uri: vscode.Uri.file(plan), range: new vscode.Range(2, 0, 3, 0), comments: [] as vscode.Comment[], dispose: () => void disposed++ };
  review.add({ thread, text: "Run the tests before shipping" } as unknown as vscode.CommentReply);
  const helpers: [string[], Record<string, string> | undefined][] = [];
  const backend = { action: async (_script: string, args: string[], _ms?: number, texts?: Record<string, string>) => (helpers.push([args, texts]), { ok: true, message: "Sent your feedback" }) };
  const dash = { demo: false, setActionInfo() {}, refresh: async () => undefined };
  const actions = new Actions(host, {} as TerminalPort, new VsCodeEditor(host, review), backend as unknown as Backend, dash as unknown as Dashboard, {} as AccountSwitch);
  try {
    await actions.sendPlanFeedback({ slug: "calm-red-owl", path: plan, profileDir: ".claude", chatId: "c1", title: "Plan" });
    const [args, texts] = helpers[0];
    assert.deepEqual(args.slice(0, 6), ["--plan-feedback", "calm-red-owl", "--profile", ".claude", "--chat", "c1"]);
    assert.deepEqual(JSON.parse(texts?.["--comments"] ?? ""), [{ from: 3, to: 4, quote: "1. Parse the file\n2. Ship it", text: "Run the tests before shipping" }]);
    assert.equal(disposed, 1, "sent: the comment is gone");
    assert.deepEqual(await review.comments(plan), []);
  } finally {
    stub.stubFiles.delete(plan);
    review.dispose();
  }
});

test("Claude Code's panel: whether it's here, the account it runs on, a new chat in it, a change of extensions", async () => {
  const editor = new VsCodeEditor(host);
  const commands = vscode.commands as unknown as { getCommands: () => Promise<string[]> };
  const realCommands = commands.getCommands;
  try {
    assert.equal(await editor.claudePanelAvailable(), false);
    commands.getCommands = async () => ["workbench.action.reloadWindow", "claude-vscode.editor.open"];
    assert.equal(await editor.claudePanelAvailable(), true);
  } finally {
    commands.getCommands = realCommands;
  }
  stub.sectionValues.set("claudeCode.environmentVariables", [{ name: "CLAUDE_CONFIG_DIR", value: "/nowhere/.claude-work" }]);
  assert.equal(editor.localPanelConfigDir(), "/nowhere/.claude-work");
  assert.equal(editor.localPanelProfileKey(), ".claude-work");
  await editor.openPanelChat("Fix the parser");
  assert.deepEqual(last(), { method: "executeCommand", args: ["claude-vscode.editor.open", undefined, "Fix the parser"] });
  await editor.openPanelChat();
  assert.deepEqual(last(), { method: "executeCommand", args: ["claude-vscode.editor.open"] });
  let changes = 0;
  const subscription = editor.onDidChangeClaudePanel(() => changes++);
  stub.changeExtensions();
  subscription.dispose();
  stub.changeExtensions();
  assert.equal(changes, 1);
});

// accountSwitch's switch: no Claude Code extension, no VS Code Claude to switch. Installed is not the same as
// its panel being available: in an untrusted folder it's there, its commands not registered
test("claudeCodeInstalled: whether the Claude Code extension is installed, even where its panel can't open chats", async () => {
  const editor = new VsCodeEditor(host);
  assert.equal(editor.claudeCodeInstalled(), false);
  stub.installedExtensions.add("anthropic.claude-code");
  assert.equal(editor.claudeCodeInstalled(), true);
  assert.equal(await editor.claudePanelAvailable(), false);
  stub.installedExtensions.clear();
  stub.installedExtensions.add("someone.else");
  assert.equal(editor.claudeCodeInstalled(), false);
});
