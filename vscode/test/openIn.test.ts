// Stopping idle chats, where chats reopen: a terminal or a Claude Code panel,
// whichever is there (no claude command, Claude Code missing or on another
// account), and moving a running chat from its terminal to a Claude Code panel.

import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { test } from "node:test";
import {
  bundledClaudeNote,
  canEndChat,
  canMoveToClaudeCode,
  claudeCodeHere,
  claudeCommandHint,
  hasTurn,
  claudeCodeReopenHint,
  cliInstalled,
  openChatsIn,
  opensInTalpyChat,
  reopensInClaudeCode,
  talpyChatHere,
  talpyChatHint,
  talpyChatOff,
  talpyChatTitle,
  talpyPlace,
  terminalReopenHint,
  thisWindowFirst,
} from "../../core/src/shared/model";
import type { NewChatAnswer, NewChatForm } from "../../core/src/shared/newChat";
import type { Group, PlanItem } from "../../core/src/shared/types";
import * as vscode from "vscode";
import { host } from "./useHost";
import type { AccountSwitch } from "../../core/src/accountSwitch";
import { Actions } from "../../core/src/actions";
import { typedFolder } from "../../core/src/folders";
import type { Backend } from "../../core/src/agents/claudeCode/backend";
import type { Dashboard } from "../../core/src/dashboard";
import type { Terminals } from "../src/terminals";
import { VsCodeEditor } from "../src/vscodeEditor";

const chat = { kind: "interactive", entrypoint: "cli", state: "idle", pid: 42 };

// New Chat…'s dialog answered (its page: newChatDialog.test.ts) while run() goes: the forms it was shown with
async function newChats(answer: (form: NewChatForm) => Partial<NewChatAnswer> | undefined, run: (forms: NewChatForm[]) => Promise<void>): Promise<void> {
  const forms: NewChatForm[] = [];
  const own = host.newChatDialog;
  host.newChatDialog = async (form) => {
    forms.push(form);
    const a = answer(form);
    return a && { go: true, machine: form.machine, entry: form.entry, task: "", folder: { kind: "none" }, place: "talpy", when: "now", ...form.entries.find((e) => e.id === form.entry)!.starts, ...a };
  };
  try {
    await run(forms);
  } finally {
    host.newChatDialog = own;
  }
}
const accountIn = (form: NewChatForm) => form.entries.find((e) => e.id === form.entry)!.account;

test("a chat with a process can be stopped, whatever it's doing; a working one interrupted", () => {
  assert.equal(canEndChat(chat), true);
  assert.equal(canEndChat({ ...chat, state: "working" }), true, "it asks first");
  assert.equal(canEndChat({ ...chat, entrypoint: "claude-vscode" }), true, "its Claude Code panel goes on");
  assert.equal(canEndChat({ ...chat, kind: "bg" }), false, "background sessions: claude stop");
  assert.equal(canEndChat({ ...chat, pid: null }), false, "no process");
  assert.equal(canEndChat({ kind: "chat", pid: null }), false, "a recent chat's reference");
  assert.deepEqual(["working", "waiting", "idle", "done"].map((state) => hasTurn({ state })), [true, true, false, false]);
});

test("the claude command counts as there unless the backend says it isn't", () => {
  assert.equal(cliInstalled(null), true);
  assert.equal(cliInstalled({}), true, "an older backend");
  assert.equal(cliInstalled({ cli: { installed: true } }), true);
  assert.equal(cliInstalled({ cli: { installed: false } }), false);
});

const work = { title: "work · Team", profileKeys: [".claude-work"] } as Pick<Group, "title" | "profileKeys"> as Group;
const personal = { title: "personal · Pro", profileKeys: [".claude-personal"] } as Group;
const onWork = { available: true, profileKey: ".claude-work" };

test("Claude Code reopens the chats of the account it runs on (a host's: the host's ~/.claude)", () => {
  assert.equal(claudeCodeHere(work, onWork), true);
  assert.equal(claudeCodeHere(personal, onWork), false);
  assert.equal(claudeCodeHere(work, { available: false, profileKey: null }), false, "not installed");
  assert.equal(claudeCodeHere({ ...personal, host: "lab", vscodeHere: true }, onWork), true);
  assert.equal(claudeCodeHere({ ...work, host: "lab", vscodeHere: false }, onWork), false);
});

test("recent chats reopen where you picked, or in Claude Code without a claude command", () => {
  assert.equal(reopensInClaudeCode("terminal", true, true), false);
  assert.equal(reopensInClaudeCode("claudeCode", true, true), true);
  assert.equal(reopensInClaudeCode("terminal", false, true), true, "no claude command");
  assert.equal(reopensInClaudeCode("claudeCode", true, false), false, "Claude Code isn't on this account");
});

test("Talpy Chat is one more choice: a machine that answers, a new chat where a hook given to one chat runs", () => {
  const here = { cli: { installed: true } };
  const managed = { cli: { installed: true, hooks: false } };
  assert.equal(talpyChatHere(here, undefined, false), true);
  assert.equal(talpyChatHere(null, undefined, false), true, "not known yet: there");
  assert.equal(talpyChatHere(here, "lab", true), true, "an SSH host that answered");
  assert.equal(talpyChatHere(null, "lab", true), false, "a host not checked yet");
  assert.equal(talpyChatHere({ ...here, reach: "connect" }, "lab", true), false, "its last check didn't answer");
  assert.equal(talpyChatHere({ cli: { installed: false } }, undefined, true), false);
  assert.equal(talpyChatHere(managed, undefined, false), false, "managed settings: only their own hooks");
  assert.equal(talpyChatHere(managed, undefined, true), true, "a chat that isn't running still opens there");
  // where chats open: Claude Code as before, Talpy Chat only where you picked it and it works
  assert.equal(openChatsIn("terminal", here, undefined, true, true), "terminal", "nobody's choice changes");
  assert.equal(openChatsIn("claudeCode", here, undefined, true, true), "claudeCode");
  assert.equal(openChatsIn("talpyChat", here, undefined, true, true), "talpyChat");
  assert.equal(openChatsIn("talpyChat", here, "lab", true, true), "talpyChat");
  assert.equal(openChatsIn("talpyChat", { reach: "connect" }, "lab", true, true), "terminal");
  assert.equal(openChatsIn("talpyChat", { cli: { installed: false } }, undefined, true, true), "claudeCode", "no claude command");
  assert.equal(openChatsIn("talpyChat", managed, undefined, false, false), "terminal");
  // its window: a chat that isn't running, or a background one no terminal shows
  assert.equal(opensInTalpyChat({ kind: "chat", pid: null }, "talpyChat", here, undefined, false), true);
  // a background chat no terminal shows: Talpy Chat whatever Open in says (here, on a host that answers)
  assert.equal(opensInTalpyChat({ kind: "bg", pid: 7, attached: null }, "terminal", here, undefined, false), true);
  assert.equal(opensInTalpyChat({ kind: "bg", pid: 7, attached: null }, "claudeCode", here, undefined, true), true);
  assert.equal(opensInTalpyChat({ kind: "bg", pid: 7, attached: null }, "terminal", here, "gpu", false), true);
  assert.equal(opensInTalpyChat({ kind: "bg", pid: 7, attached: null }, "talpyChat", { reach: "connect" }, "gpu", false), false);
  assert.equal(opensInTalpyChat({ kind: "bg", pid: 7, attached: null }, "talpyChat", here, undefined, false), true);
  assert.equal(opensInTalpyChat({ kind: "bg", pid: 7, attached: { in: "terminal", app: "Konsole" } }, "talpyChat", here, undefined, false), false,
               "the terminal it's shown in");
  assert.equal(opensInTalpyChat({ kind: "interactive", pid: 7 }, "talpyChat", here, undefined, false), false, "running chats stay where they run");
  assert.equal(opensInTalpyChat({ kind: "chat", pid: null }, "terminal", here, undefined, false), false);
  // the same words as Plasma's
  assert.equal(talpyChatTitle(here, undefined, false), "New chats in Talpy Chat");
  assert.equal(talpyChatHint(here, undefined, false),
               "New chats run in the background and open here: reply, answer Claude's prompts, see what changed. Open one in a terminal any time.");
  assert.equal(talpyChatTitle(here, "lab", true), "Reopen chats in Talpy Chat");
  assert.match(talpyChatHint(here, "lab", false), /^New chats on lab run in the background there and open here: .*its permission hook there/);
  assert.equal(talpyChatTitle({ reach: "connect" }, "lab", true), "Not connected");
  assert.equal(talpyChatTitle({ reach: "stopped" }, "podman:web", false), "Stopped");
  assert.equal(talpyChatTitle({ ...here, reach: "home" }, "podman:web", false), "Shares this computer's home");
  assert.match(talpyChatHint(managed, undefined, false), /allowManagedHooksOnly/);
  assert.match(talpyChatHint(managed, "lab", false), /^Managed settings on lab let only their own hooks run/);
  // New Chat…'s line where its Talpy Chat section isn't offered: the switch's title and why
  assert.deepEqual(talpyChatOff({ reach: "connect" }, "lab"), { title: "Not connected", why: "lab hasn't answered its last check" });
  assert.deepEqual(talpyChatOff({ ...here, reach: "home" }, "podman:web"),
                   { title: "Shares this computer's home", why: "web shares this computer's home folder" });
  assert.deepEqual(talpyChatOff(managed, undefined), { title: "Hooks are off here", why: "managed settings here let only their own hooks run" });
  assert.equal(talpyChatOff(here, undefined), null, "offered");
  assert.equal(talpyChatOff(here, "lab"), null, "offered on a host that answers");
  assert.equal(talpyChatOff({ cli: { installed: false } }, "lab"), null, "no claude command: the terminal's section says so");
});

test("greyed out for want of a claude command: what it brings and where to get it, on hover; the extension's claude says so", () => {
  const none = { cli: { installed: false } };
  assert.match(claudeCommandHint(), /^The claude command runs background chats, new chats in Talpy Chat, Keep Going and the usage numbers: install Claude Code from https:\/\/code\.claude\.com\/docs\/en\/setup\.$/);
  assert.match(claudeCommandHint("lab"), /: install Claude Code on lab from /);
  assert.equal(talpyChatHint(none, undefined, true), `${terminalReopenHint(undefined, false)}\n${claudeCommandHint()}`);
  assert.equal(talpyChatHint(none, "lab", false), `${terminalReopenHint("lab", false)}\n${claudeCommandHint("lab")}`);
  assert.match(terminalReopenHint(undefined, false), /, on the login shell's PATH, nor in VS Code's Claude Code extension\.$/);
  for (const place of [{ cli: { installed: true } }, { cli: { installed: true, bundled: true } }, { reach: "connect" as const }])
    assert.ok(!talpyChatHint(place, "lab", true).includes(claudeCommandHint("lab")), JSON.stringify(place));
  // the claude found is the Claude Code extension's: one quiet line for the switch's tooltips
  assert.equal(bundledClaudeNote({ cli: { installed: true, bundled: true } }), "Using the claude that comes with the Claude Code extension.");
  assert.equal(bundledClaudeNote({ cli: { installed: true, bundled: true } }, "lab"), "Using the claude that comes with the Claude Code extension on lab.");
  assert.equal(bundledClaudeNote({ cli: { installed: true, bundled: false } }), "");
  assert.equal(bundledClaudeNote({ cli: { installed: true } }), "", "an older backend");
  assert.equal(bundledClaudeNote(null), "");
});

test("a host's place: answered, not yet, stopped, or sharing this computer's home", () => {
  const status = { groups: [], cli: { installed: true }, homeId: "aaaaaaaaaaaa" } as never;
  const host = (name: string, more: Record<string, unknown>) =>
    ({ name, ok: true, loading: false, error: "", updatedAt: 0, current: false, result: { groups: [], cli: { installed: true }, homeId: "bbbbbbbbbbbb" }, ...more });
  const state = { status, hosts: [host("lab", {}), host("gpu", { ok: false }), host("box", { cached: true }),
                                   host("podman:web", { ok: false, stopped: true }),
                                   host("podman:teleop", { result: { groups: [], cli: { installed: true }, homeId: "aaaaaaaaaaaa" } })] } as never;
  assert.equal(talpyPlace(state, undefined), status);
  assert.deepEqual(talpyPlace(state, "lab"), { groups: [], cli: { installed: true }, homeId: "bbbbbbbbbbbb" });
  assert.equal(talpyPlace(state, "gpu")?.reach, "connect", "its last check failed");
  assert.equal(talpyPlace(state, "box")?.reach, "connect", "only what it said last time, not checked since this start");
  assert.equal(talpyPlace(state, "podman:web")?.reach, "stopped");
  assert.equal(talpyPlace(state, "podman:teleop")?.reach, "home", "its home is this computer's");
  assert.equal(talpyPlace(state, "nowhere")?.reach, "connect");
});

test("in a Remote-SSH window, the section of its host comes first, then this computer's, then the other hosts", () => {
  const h = (name: string, current = false) => ({ name, current });
  assert.deepEqual(thisWindowFirst([h("lab"), h("build-server", true), h("podman:web")]), { first: [h("build-server", true)], rest: [h("lab"), h("podman:web")] });
  assert.deepEqual(thisWindowFirst([h("lab"), h("podman:web")]), { first: [], rest: [h("lab"), h("podman:web")] }, "a local window: as before");
});

test("New Chat… on an SSH host offers Talpy Chat in its folders, or says why not", async () => {
  const workspace = (vscode as unknown as typeof import("./vscode-stub")).workspace as unknown as Record<string, unknown>;
  const group = (host: string) => ({
    id: host || "w", title: "work", chatProfile: ".claude", profileKeys: [".claude"], sessions: [], homeChatCommand: "cd ~ 2>/dev/null; claude", host: host || undefined,
    projects: [{ path: "/srv/app", short: "~/app", newChatCommand: "cd /srv/app 2>/dev/null; claude", trusted: true },
               { path: "/srv/web", short: "~/web", newChatCommand: "cd /srv/web 2>/dev/null; claude", trusted: true }],
  } as unknown as Group);
  let answered = true;
  const dash = { opened() {}, demo: false, currentHost: "build-server", answeringHosts: () => (answered ? ["build-server"] : []), hostCheckedAt: () => undefined, agentFolders: () => [], lookAtAgentFolders: async () => undefined, onState: () => ({ dispose() {} }),
    state: () => ({ status: { groups: [group("")], cli: { installed: true } },
                    hosts: [{ name: "build-server", current: true, ok: answered, result: { groups: [group("build-server")], cli: { installed: true } } }] }),
    setActionError: () => undefined, isVisible: () => true };
  const actions = new Actions(host, {} as unknown as Terminals, new VsCodeEditor(host),
    { action: async () => ({ ok: true, message: "" }) } as unknown as Backend, dash as unknown as Dashboard, {} as AccountSwitch);
  await newChats(() => undefined, async (forms) => {
    workspace.workspaceFolders = [{ uri: { path: "/srv/web" } }];   // (this Remote-SSH window has ~/web open)
    try {
      await actions.newChat("build-server", "build-server");
    } finally {
      workspace.workspaceFolders = undefined;
    }
    const there = accountIn(forms[0]);
    assert.deepEqual([forms[0].machine, there.folders.map((f) => [f.short, f.talpy, f.note ?? ""])], ["build-server", [["~/web", "", "open here"], ["~/app", "", ""]]], "its own folders, the window's first");
    assert.deepEqual([there.places.map((p) => p.place), there.off], [["talpy", "terminal"], []]);
    answered = false;   // (its last check didn't answer)
    await actions.newChat("build-server", "build-server");
    assert.deepEqual([accountIn(forms[1]).places.map((p) => p.place), accountIn(forms[1]).off],
      [["terminal"], ["Talpy Chat isn't offered: build-server hasn't answered its last check"]]);
    await actions.newChat("w");
    assert.deepEqual([forms[2].machine, accountIn(forms[2]).places.map((p) => p.place), accountIn(forms[2]).off, accountIn(forms[2]).folders[0].short],
      ["", ["talpy", "terminal"], [], "~/app"], "offered on this computer");
  });
});

test("New Chat… lists the folder this window has open first, also one no chat ran in yet; its button starts a chat there at once", async () => {
  const stub = vscode as unknown as typeof import("./vscode-stub");
  const window = stub.window as unknown as Record<string, unknown>;
  const workspace = stub.workspace as unknown as Record<string, unknown>;
  const saved = { warn: window.showWarningMessage, folders: workspace.workspaceFolders };
  const asked: string[] = [];
  let answer: string | undefined;
  window.showWarningMessage = async (m: string) => (asked.push(m), answer);
  const fresh = path.join(os.homedir(), "repos", "fresh");   // (no chat ran there yet: not the account's)
  const uri = { scheme: "file", path: fresh, fsPath: fresh, toString: () => `file://${fresh}` };
  workspace.workspaceFolders = [{ uri, name: "fresh", index: 0 }, { uri: { scheme: "vscode-remote", path: "/srv/x" }, name: "x", index: 1 }];
  try {
    const group = (id: string, more: Record<string, unknown> = {}) => ({
      id, title: id, chatProfile: `.claude-${id}`, profileKeys: [`.claude-${id}`], sessions: [], homeChatCommand: "cd ~ 2>/dev/null; claude",
      projects: [{ path: "/srv/app", short: "/srv/app", newChatCommand: "cd /srv/app 2>/dev/null; claude", trusted: true }], ...more,
    } as unknown as Group);
    const helpers: string[][] = [];
    let trusted = false;
    const backend = { action: async (_script: string, args: string[]) => (helpers.push(args), args[0] === "--pick-folder"
      ? { ok: true, message: "", path: fresh, short: "~/repos/fresh", trusted, ...(trusted ? {} : { trustQuestion: "Do you trust it?" }) }
      : { ok: true, message: "" }) };
    const dash = { opened() {}, demo: false, currentHost: undefined, answeringHosts: () => [], hostCheckedAt: () => undefined, agentFolders: () => [], lookAtAgentFolders: async () => undefined, onState: () => ({ dispose() {} }), setActionError: () => undefined, setActionInfo: () => undefined, isVisible: () => true,
      state: () => ({ status: { groups: [group("personal"), group("work", { defaultHere: true })], cli: { installed: true } }, hosts: [] }) };
    const runs: string[] = [];
    const actions = new Actions(host, { run: async (_k: string, _n: string, command: string) => void runs.push(command) } as unknown as Terminals,
      new VsCodeEditor(host), backend as unknown as Backend, dash as unknown as Dashboard, {} as AccountSwitch);
    const opened: [string, string][] = [];
    actions.panes = { openNew: (g: Group, where: { path: string }) => void opened.push([g.id, where.path]) } as never;

    let start: Partial<NewChatAnswer> | undefined;
    await newChats(() => start, async (forms) => {
      // New Chat…: first in its list, marked; this computer's folders only (not the remote one)
      await actions.newChat("work");
      assert.deepEqual(accountIn(forms[0]).folders.map((f) => [f.path, f.short, f.note ?? ""]), [[fresh, "~/repos/fresh", "open here"], ["/srv/app", "/srv/app", ""]]);
      assert.equal(helpers.length, 0, "nothing asked before it's picked");

      // picked in Talpy Chat: whether Claude trusts it is asked first, as for Choose a Folder…
      start = { folder: { kind: "listed", path: fresh } };
      answer = "Trust It, Open in Talpy Chat";
      await actions.newChat("work");
      assert.deepEqual(asked, ["Trust ~/repos/fresh?"]);
      assert.deepEqual(helpers.map((a) => a.slice(0, 4)), [["--pick-folder", ".claude-work", "--cwd", fresh], ["--trust-folder", ".claude-work", "--cwd", fresh]]);
      assert.deepEqual(opened, [["work", fresh]]);
      // ... Open in a Terminal: in a terminal there, where Claude asks
      answer = "Open in a Terminal";
      await actions.newChat("work");
      assert.deepEqual([opened.length, runs], [1, [`cd ${fresh} 2>/dev/null; claude --model opus --effort xhigh`]]);

      // the empty view's button: on the default account, at once, no dialog
      trusted = true;
      helpers.length = 0;
      const shown = forms.length;
      await actions.newChatHere(uri.toString());
      assert.equal(forms.length, shown, "nothing to pick from");
      assert.deepEqual(helpers.map((a) => a.slice(0, 2)), [["--pick-folder", ".claude-work"]], "work: the default account");
      assert.deepEqual(opened.at(-1), ["work", fresh]);
    });
  } finally {
    window.showWarningMessage = saved.warn;
    workspace.workspaceFolders = saved.folders;
  }
});

test("each half says what it does, or why it's greyed out", () => {
  assert.equal(terminalReopenHint(undefined, true), "Reopens the chat in a terminal (claude --resume).");
  assert.match(terminalReopenHint("lab", false), /^Claude Code's claude command isn't installed on lab/);
  assert.match(claudeCodeReopenHint(personal, onWork, [work, personal]), /^Claude Code runs on work · Team, not personal · Pro/);
  assert.match(claudeCodeReopenHint(work, { available: false, profileKey: null }, []), /isn't installed or enabled/);
  assert.match(claudeCodeReopenHint(work, onWork, [work]), /^Opens the chat in a Claude Code panel/);
});

test("a plan's chat reopens in a Claude Code panel only when Claude Code is on the chat's account", async () => {
  // (the plan is shared with work, Claude Code's account; the chat that made it is personal's)
  const stub = vscode as unknown as typeof import("./vscode-stub");
  const getConfiguration = stub.workspace.getConfiguration;
  stub.workspace.getConfiguration = () => ({
    get: <T>(key: string, fallback: T) => (key === "clickOpens" ? "claudeCode" : fallback) as T,
    update: async () => undefined,
    inspect: (key: string) => (key === "clickOpens" ? { globalValue: "claudeCode" } : undefined),
  });
  try {
    const work = { id: "w", title: "work", profileKeys: ["work"], sessions: [], vscodeHere: true } as unknown as Group;
    const personal = { id: "p", title: "personal", profileKeys: ["personal"], sessions: [] } as unknown as Group;
    const plan = {
      slug: "s", title: "Plan", path: "/p.md", updatedAt: 0, key: "work/s", profileDir: "work", profile: "work", shared: true,
      chatId: "c1", chatProfileDir: "personal", cwd: "/proj", cwdShort: "~/proj", openCommand: "cd /proj 2>/dev/null; claude --resume c1",
    } as PlanItem;
    const helpers: string[][] = [];
    const runs: string[] = [];
    const dash = { opened() {},
      demo: false,
      state: () => ({ status: { groups: [work, personal], cli: { installed: true } }, hosts: [] }),
      claudeCodeInfo: () => ({ available: true, profileKey: "work" }),
      setActionError: () => undefined,
      isVisible: () => true,
    };
    const actions = new Actions(
      host,
      { run: async (_key: string, _name: string, command: string) => void runs.push(command) } as unknown as Terminals,
      new VsCodeEditor(host),
      { action: async (_script: string, args: string[]) => (helpers.push(args), { ok: false, message: "Claude Code isn't on personal" }) } as unknown as Backend,
      dash as unknown as Dashboard,
      {} as AccountSwitch,
    );
    await actions.continuePlanChat(plan, work);
    assert.deepEqual(helpers, [], "not jump.py --resume --vscode on an account Claude Code isn't on");
    assert.deepEqual(runs, [plan.openCommand], "in a terminal, on personal");
  } finally {
    stub.workspace.getConfiguration = getConfiguration;
  }
});

test("a folder typed for an SSH host: its full path, or one in its home folder", () => {
  assert.equal(typedFolder(" /srv/app ", "/home/me"), "/srv/app");
  assert.equal(typedFolder("~/project", "/home/me"), "/home/me/project", "not the home folder itself");
  assert.equal(typedFolder("~", "/home/me/"), "/home/me");
  assert.equal(typedFolder("project", "/home/me"), null, "it would start in the home folder");
  assert.equal(typedFolder("~other/x", "/home/me"), null);
  assert.equal(typedFolder("~/project", null), null, "the host's home isn't known");
});

test("a recent chat reopens in this window when it has the chat's project open", async () => {
  // (Claude's `cd`s move a chat's folder into subfolders, or out of the
  // folder it started in, which Claude Code files it under)
  const stub = vscode as unknown as typeof import("./vscode-stub");
  const config = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "talpy-den-test-")), ".claude-work"); // (removed after)
  fs.mkdirSync(path.join(config, "projects", "-proj"), { recursive: true });
  fs.writeFileSync(path.join(config, "projects", "-proj", "c2.jsonl"), "");
  const saved = { env: process.env.CLAUDE_CONFIG_DIR, openExternal: stub.env.openExternal, folders: stub.workspace.workspaceFolders };
  process.env.CLAUDE_CONFIG_DIR = config; // Claude Code's account here
  const links: string[] = [];
  (stub.env as { openExternal: unknown }).openExternal = async (uri: { path: string }) => (links.push(uri.path), true);
  const setFolders = (...paths: string[]) =>
    void ((stub.workspace as { workspaceFolders: unknown }).workspaceFolders = paths.map((p) => ({ uri: stub.Uri.file(p) })));
  try {
    const helpers: string[][] = [];
    const actions = new Actions(
      host,
      {} as Terminals,
      new VsCodeEditor(host),
      { action: async (_script: string, args: string[]) => (helpers.push(args), { ok: true, message: "" }) } as unknown as Backend,
      { demo: false, currentHost: undefined } as unknown as Dashboard,
      {} as AccountSwitch,
    );
    const reopen = (id: string, cwd: string) => actions.openInClaudeCode({ key: id, sessionId: id, profileDir: ".claude-work", name: id, cwd });
    setFolders("/proj/");
    await reopen("c1", "/proj/source"); // went into a subfolder
    await reopen("c2", "/home/me"); // started in /proj, then went out of it
    await reopen("c3", "/projector"); // another folder, that only starts the same
    setFolders("/proj/source");
    await reopen("c4", "/proj"); // this window has only a part of it
    assert.deepEqual(links, ["vscode://anthropic.claude-code/open?session=c1", "vscode://anthropic.claude-code/open?session=c2"]);
    assert.deepEqual(helpers.map((args) => args[1]), ["c3", "c4"], "VS Code opens the others' folders (jump.py)");
  } finally {
    if (saved.env === undefined) delete process.env.CLAUDE_CONFIG_DIR;
    else process.env.CLAUDE_CONFIG_DIR = saved.env;
    stub.env.openExternal = saved.openExternal;
    (stub.workspace as { workspaceFolders: unknown }).workspaceFolders = saved.folders;
    fs.rmSync(path.dirname(config), { recursive: true, force: true });
  }
});

test("a chat running in a terminal can move to a Claude Code panel, when Claude Code is on its account", () => {
  assert.equal(canMoveToClaudeCode(chat, true), true);
  assert.equal(canMoveToClaudeCode({ ...chat, state: "working" }, true), true, "it asks to stop it first");
  assert.equal(canMoveToClaudeCode(chat, false), false, "Claude Code isn't on its account");
  assert.equal(canMoveToClaudeCode({ ...chat, entrypoint: "claude-vscode" }, true), false, "it's in one already");
  assert.equal(canMoveToClaudeCode({ ...chat, kind: "bg" }, true), false, "a background session attaches");
  assert.equal(canMoveToClaudeCode({ kind: "chat", pid: null }, true), false, "not running: it reopens");
});

// Actions for this computer's chats on the work account (Claude Code's), with
// what they ran: helpers (jump.py, without the --config-dir of the machine
// the tests run on), terminals, and what failed
// (claudeCode: false, Claude Code isn't here; recent, starred: what the account lists)
function actionsHere(answers: { ok: boolean; message: string; command?: string }[] = [], opts: { claudeCode?: boolean; recent?: unknown[]; starred?: unknown[]; keep?: unknown[] } = {}) {
  const work = { id: "w", title: "work", profileKeys: ["work"], sessions: [], recent: opts.recent ?? [], starred: opts.starred ?? [] } as unknown as Group;
  const helpers: string[][] = [];
  const runs: string[] = [];
  const failures: string[] = [];
  const dash = { opened() {},
    demo: false,
    currentHost: undefined,
    state: () => ({ status: { groups: [work], cli: { installed: true }, keep: opts.keep ?? [] }, hosts: [] }),
    claudeCodeInfo: () => (opts.claudeCode === false ? { available: false, profileKey: null } : { available: true, profileKey: "work" }),
    setActionError: (m: string) => void failures.push(m),
    setActionInfo: () => undefined,
    isVisible: () => true,
    refresh: async () => undefined,
  };
  const actions = new Actions(
    host,
    { run: async (_key: string, _name: string, command: string) => void runs.push(command), find: async () => undefined } as unknown as Terminals,
    new VsCodeEditor(host),
    {
      action: async (_script: string, args: string[]) => (
        helpers.push(args.filter((a, i) => a !== "--config-dir" && args[i - 1] !== "--config-dir")), answers.shift() ?? { ok: true, message: "" }
      ),
    } as unknown as Backend,
    dash as unknown as Dashboard,
    {} as AccountSwitch,
  );
  return { actions, helpers, runs, failures };
}

test("stopping a chat that keeps going asks whether Keep going goes off too", async () => {
  const fix = { key: "k", sessionId: "s1", chatId: "c1", profileDir: "work", name: "Fix", state: "idle", kind: "interactive", entrypoint: "cli", pid: 42 };
  const window = vscode.window as unknown as { showWarningMessage: (...a: unknown[]) => Promise<unknown> };
  const was = window.showWarningMessage;
  const asked: unknown[][] = [];
  try {
    for (const [keep, choice, flags] of [
      [[{ chat: "c1" }], "Stop and Turn Keep Going Off", ["--and-keep-off", "c1"]],
      [[{ chat: "c1" }], "Stop", ["--kept", "c1"]], // (you took over: it goes on after its next limit only)
      [[], "Stop", []],
    ] as [unknown[], string, string[]][]) {
      const { actions, helpers } = actionsHere([], { keep });
      asked.length = 0;
      window.showWarningMessage = async (...a: unknown[]) => (asked.push(a), choice);
      await actions.stop(fix as never);
      const detail = (asked[0][1] as { detail: string }).detail;
      assert.equal(/It keeps going after usage limits\. Stop alone leaves that on: it goes on again only after its next usage limit\./.test(detail), keep.length > 0);
      assert.equal(asked[0].includes("Stop and Turn Keep Going Off"), keep.length > 0);
      assert.deepEqual(helpers.at(-1), ["--stop", "s1", "--profile", "work", ...flags]);
    }
  } finally {
    window.showWarningMessage = was;
  }
});

test("stopping a chat whose turn a limit ended, a command it started running on, says that ends with it", async () => {
  const window = vscode.window as unknown as { showWarningMessage: (...a: unknown[]) => Promise<unknown> };
  const was = window.showWarningMessage;
  try {
    for (const entrypoint of ["cli", "claude-vscode"]) for (const [reason, says, not] of [
      ["background shell", /^Its turn is over, but a command it started still runs in the background, and stops with it: /, /nothing is interrupted/],
      ["", /^It's idle, so nothing is interrupted: /, /stops with it/],
    ] as [string, RegExp, RegExp][]) {
      const { actions } = actionsHere([]);
      let detail = "";
      window.showWarningMessage = async (_text: unknown, options: unknown) => void (detail = (options as { detail: string }).detail);
      await actions.stop({ key: "k", sessionId: "s1", chatId: "c1", profileDir: "work", name: "Fix", state: "idle", reason, kind: "interactive", entrypoint, pid: 42 } as never);
      assert.match(detail, says);
      assert.doesNotMatch(detail, not);
    }
  } finally {
    window.showWarningMessage = was;
  }
});

test("a chat that isn't running reopens where Click opens says, from its tab or its row too", async () => {
  const { overrides } = await import("./vscode-stub");
  const finished = { key: "k", sessionId: "c1", chatId: "c1", profileDir: "work", name: "c1", cwd: "/proj", kind: "chat", pid: null, openCommand: "cd /proj 2>/dev/null; claude --resume c1" };
  try {
    let t = actionsHere();
    await t.actions.open(finished);
    assert.deepEqual(t.runs, [finished.openCommand], "in a terminal by default");
    assert.deepEqual(t.helpers, []);

    overrides.set("clickOpens", "claudeCode");
    t = actionsHere();
    await t.actions.open(finished);
    assert.deepEqual(t.runs, [], "not in a terminal");
    assert.deepEqual(t.helpers, [["--resume", "c1", "--profile", "work", "--vscode"]], "in a Claude Code panel");
    // Open In ▸ Terminal: a terminal all the same
    t = actionsHere();
    await t.actions.open(finished, true, true);
    assert.deepEqual([t.runs, t.helpers], [[finished.openCommand], []]);
    // the settings before Click opens, where it isn't set: a click opening the chat itself, and where it reopened
    overrides.clear();
    overrides.set("clickOpensPane", false);
    overrides.set("reopenIn", "claudeCode");
    t = actionsHere();
    await t.actions.open(finished);
    assert.deepEqual(t.helpers, [["--resume", "c1", "--profile", "work", "--vscode"]], "still a Claude Code panel");
    overrides.set("clickOpens", "terminal");
    t = actionsHere();
    await t.actions.open(finished);
    assert.deepEqual([t.runs, t.helpers], [[finished.openCommand], []], "Click opens, once set, first");
    overrides.clear();
    overrides.set("clickOpens", "claudeCode");

    t = actionsHere();
    await t.actions.open({ ...finished, profileDir: "personal" });
    assert.deepEqual(t.runs, [finished.openCommand], "Claude Code isn't on that account: a terminal");

    t = actionsHere();
    await t.actions.open({ ...finished, kind: "interactive", pid: 42, openCommand: null, state: "idle" });
    assert.deepEqual(t.helpers.filter((a) => a.includes("--vscode")), [], "a running chat opens where it runs");
  } finally {
    overrides.clear();
  }
});

test("moving a chat to a Claude Code panel stops it first, a working one only once you say so", async () => {
  const stub = vscode as unknown as typeof import("./vscode-stub");
  const ask = stub.window.showWarningMessage;
  const asked: { title: string; buttons: string[] }[] = [];
  let pick: (buttons: string[]) => string | undefined = (buttons) => buttons[0];
  (stub.window as { showWarningMessage: unknown }).showWarningMessage = async (title: string, _opts: unknown, ...buttons: string[]) =>
    (asked.push({ title, buttons }), pick(buttons));
  const running = { key: "k", sessionId: "s1", chatId: "c1", profileDir: "work", name: "Fix it", cwd: "/proj", kind: "interactive", entrypoint: "cli", pid: 42, state: "idle" as const };
  try {
    let t = actionsHere();
    await t.actions.moveToClaudeCode(running);
    assert.deepEqual(asked.pop()?.buttons, ["Move"]);
    assert.deepEqual(t.helpers, [["--stop", "s1", "--profile", "work"], ["--resume", "c1", "--profile", "work", "--vscode"]], "an idle one: only while it's idle");

    t = actionsHere();
    await t.actions.moveToClaudeCode({ ...running, state: "working" });
    assert.deepEqual(asked.pop()?.buttons, ["Stop and Move"]);
    assert.deepEqual(t.helpers[0], ["--stop", "s1", "--profile", "work", "--busy"]);
    assert.equal(t.helpers.length, 2);

    pick = () => undefined; // Cancel
    t = actionsHere();
    await t.actions.moveToClaudeCode({ ...running, state: "waiting" });
    assert.deepEqual(t.helpers, [], "nothing stopped");

    pick = (buttons) => buttons[0];
    t = actionsHere([{ ok: false, message: "It's working again, so it wasn't stopped" }]);
    await t.actions.moveToClaudeCode(running);
    assert.equal(t.helpers.length, 1, "not reopened while it still runs");
    assert.match(t.failures[0], /working again/);

    asked.length = 0;
    t = actionsHere();
    await t.actions.moveToClaudeCode({ ...running, entrypoint: "claude-vscode" });
    await t.actions.moveToClaudeCode({ ...running, profileDir: "personal" });
    assert.deepEqual(asked, [], "in a Claude Code panel already, or Claude Code isn't on its account: not asked");
    assert.deepEqual(t.helpers, []);
  } finally {
    (stub.window as { showWarningMessage: unknown }).showWarningMessage = ask;
  }
});

test("a chat the Recap names that isn't running reopens: with the command its account lists, else the one jump.py has for it", async () => {
  const { overrides } = await import("./vscode-stub");
  const desktop = process.env.XDG_CURRENT_DESKTOP;
  process.env.XDG_CURRENT_DESKTOP = "XFCE"; // (nothing here brings other windows up)
  const id = "c76cd817-da30";
  const listed = { key: `work/${id}/recent`, sessionId: id, name: "Ports", cwd: "/w/app", profileDir: "work", lastActive: 0,
                   openCommand: `cd /w/app 2>/dev/null; claude --resume ${id}` };
  try {
    // not listed anywhere (older than the recent chats): the command jump.py has for it, in VS Code's
    // terminal too; it isn't "in a terminal outside this window"
    const resumed = `cd /w/app 2>/dev/null; claude --resume ${id}`;
    let t = actionsHere([{ ok: true, message: "", command: resumed }], { claudeCode: false });
    await t.actions.openWeekChat(id, "work", "Ports", "/w/app");
    assert.deepEqual(t.helpers, [["--resume", id, "--profile", "work", "--print-command"]]);
    assert.deepEqual(t.runs, [resumed]);
    assert.deepEqual(t.failures, []);
    // one jump.py can't reopen (gone from that account): said
    t = actionsHere([{ ok: false, message: "That chat isn't on this account" }], { claudeCode: false });
    await t.actions.openWeekChat(id, "work", "Ports", "/w/app");
    assert.deepEqual(t.runs, []);
    assert.deepEqual(t.failures, ["Couldn't reopen Ports: That chat isn't on this account"]);
    // one of its account's recent or starred chats: their command, in VS Code's terminal
    for (const where of [{ recent: [listed] }, { starred: [listed] }]) {
      t = actionsHere([], { claudeCode: false, ...where });
      await t.actions.openWeekChat(id, "work", "Ports", "/w/app");
      assert.deepEqual(t.runs, [listed.openCommand]);
      assert.deepEqual(t.helpers, []);
    }
    // where Click opens says: a Claude Code panel
    overrides.set("clickOpens", "claudeCode");
    t = actionsHere();
    await t.actions.openWeekChat(id, "work", "Ports", "/w/app");
    assert.deepEqual(t.helpers, [["--resume", id, "--profile", "work", "--vscode"]]);
    assert.deepEqual(t.runs, []);
    overrides.delete("clickOpens");
    // talpyDen.openIn "system": the widget's way, also for one that's listed
    overrides.set("openIn", "system");
    t = actionsHere([], { claudeCode: false, recent: [listed] });
    await t.actions.openWeekChat(id, "work", "Ports", "/w/app");
    assert.deepEqual(t.helpers, [[id, "--profile", "work"]]);
    assert.deepEqual(t.runs, []);
    overrides.delete("openIn");
    // an SSH host's chat with no command to reopen it: said as it is
    t = actionsHere([], { claudeCode: false });
    await t.actions.open({ host: "lab", key: "k", sessionId: "c1", chatId: "c1", profileDir: ".claude", name: "Ports", cwd: "", kind: "chat", pid: null, openCommand: null });
    assert.deepEqual(t.helpers, []);
    assert.match(t.failures[0], /^Ports isn't running on lab, and there's no command here to reopen it/);
  } finally {
    overrides.clear();
    if (desktop === undefined) delete process.env.XDG_CURRENT_DESKTOP;
    else process.env.XDG_CURRENT_DESKTOP = desktop;
  }
});

// talpyDen.openIn = system: a new chat on an SSH host opens in your
// desktop's terminal (remote.py), as its other chats do
test("with openIn system, a new chat on an SSH host opens in the desktop's terminal", async () => {
  const stub = vscode as unknown as typeof import("./vscode-stub");
  stub.overrides.set("openIn", "system");
  try {
    const lab = {
      id: "l", title: "work", chatProfile: ".claude", profileKeys: [".claude"], sessions: [], homeChatCommand: "cd /home/me 2>/dev/null; claude",
      projects: [{ path: "/srv/app", short: "~/app", newChatCommand: "cd /srv/app 2>/dev/null; claude", trusted: true }],
    } as unknown as Group;
    const helpers: [string, string[]][] = [];
    const runs: string[] = [];
    const dash = { opened() {},
      demo: false,
      state: () => ({ status: { groups: [], cli: { installed: true } }, hosts: [{ name: "lab", result: { groups: [lab], cli: { installed: true } } }] }),
      setActionError: () => undefined,
      isVisible: () => true, answeringHosts: () => ["lab"], hostCheckedAt: () => undefined, agentFolders: () => [], lookAtAgentFolders: async () => undefined, onState: () => ({ dispose() {} }),
    };
    const actions = new Actions(
      host,
      { run: async (_key: string, _name: string, command: string) => void runs.push(command) } as unknown as Terminals,
      new VsCodeEditor(host),
      { action: async (script: string, args: string[]) => (helpers.push([script, args]), { ok: true, message: "" }) } as unknown as Backend,
      dash as unknown as Dashboard,
      {} as AccountSwitch,
    );
    await newChats(() => ({ place: "terminal", folder: { kind: "listed", path: "/srv/app" } }), () => actions.newChat("l", "lab"));
    assert.deepEqual(runs, [], "not in a VS Code terminal");
    assert.equal(helpers.length, 1);
    const [script, args] = helpers[0];
    assert.deepEqual([script, args.slice(0, 2)], ["remote.py", ["--open", "lab"]]);
    assert.match(args[2], /^cd \/srv\/app 2>\/dev\/null; claude/);
  } finally {
    stub.overrides.delete("openIn");
  }
});
