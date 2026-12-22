// The actions on their host alone (no vscode): what a Delete asks before anything goes, the terminal a chat
// opens in, which file system a new chat's folder dialog browses, Find a Chat's pick list, and the app's New chat
// dialog in place of VS Code's quick pick.

import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { after, test } from "node:test";
import type { AccountSwitch } from "../src/accountSwitch";
import { Actions, AGENTS_FAILED, AGENTS_UPDATED, AGENTS_UPDATED_VS_CODE, AGENTS_UPDATED_WINDOW, CLAUDE_ONLY_DELETE, OTHER_BUILD } from "../src/actions";
import { CLAUDE_CODE } from "../src/agents";
import type { AuthAction } from "../src/agents/acp/auth";
import { newChatState } from "../src/agents/acp/chat";
import { Consent, CONSENT_FILE } from "../src/agents/acp/consent";
import { findAgents, forgetFound, foundKept } from "../src/agents/acp/find";
import type { AcpHost, StartChat } from "../src/agents/acp/host";
import { chatKeyOf } from "../src/agents/acp/ids";
import { HERE, machineKey, type Machine } from "../src/agents/acp/machine";
import { registryAgent } from "../src/agents/acp/registry";
import type { Answer, Backend, FindAnswer } from "../src/agents/claudeCode/backend";
import { specOf } from "../src/app/schema";
import type { Dashboard } from "../src/dashboard";
import type { NewChatForms, PickItem } from "../src/host";
import type { ChatPanesPort } from "../src/ports";
import type { ClientKind } from "../src/protocol/hello";
import { chatOptionArgsOf, type ChatStartOptions } from "../src/settings";
import { claudeCommandHint } from "../src/shared/model";
import { answerOf, NO_ACCOUNT, type NewChatAnswer, type NewChatForm } from "../src/shared/newChat";
import { NEW_CHAT_EFFORTS, ULTRACODE_DETAIL } from "../src/shared/pane";
import type { ChatRef, FoundChat, Group, PlanItem } from "../src/shared/types";
import { FakeHost, type FakeQuickPick } from "./fakeHost";
import { FakeEditor, FakeTerminals } from "./support/fakePorts";
import { repoPath } from "./support/repo";

const work = (host?: string) => ({
  id: "w", title: "work", name: "work", chatProfile: ".claude-work", profileKeys: [".claude-work"], sessions: [], projects: [],
  homeChatCommand: "cd /home/me 2>/dev/null; claude", ...(host ? { host } : {}),
}) as unknown as Group;

// (this computer as no agent is found on it: nothing on PATH, a home folder with nothing in it)
const NO_AGENTS = { PATH: "", HOME: path.join(os.tmpdir(), "talpy-den-test-no-home") };
// (Talpy Den's state folder: where your yeses to agent commands are kept; none kept, unless a test keeps one)
const stateDir = fs.mkdtempSync(path.join(os.tmpdir(), "talpy-den-test-state-"));
after(() => fs.rmSync(stateDir, { recursive: true, force: true }));

// (when lab's last check that answered started)
const LAB_CHECKED_AT = 1_800_000_000_000;

// Actions over a FakeHost, with what they ran: the backend's helpers (without the --config-dir of the machine
// the tests run on) and the terminals. currentHost: the host a Remote-SSH window is connected to; groups: this
// computer's accounts (work alone, by default), canShare: they can share chats; found: what this computer's
// search finds (Find a Chat; no SSH host answers), replies: what its search of Claude's replies finds (nothing, unless
// said); visible: the dashboard is in view (by default); client: the kind
// of window (VS Code's, unless said); claudeCode: VS Code's Claude Code is on this computer's account (the app's Claude
// Code chat tab); hostGroups: the accounts of the SSH host lab, which answered its last check (another than the
// window's); shown: the hosts and containers the dashboard shows (what a check reads); pickedShown: those picked;
// answering: the hosts shown whose last check answered; which: the agents' commands found on each of them (remote.py
// --agent-which: command -> path; a host not in it answers with none found, one null doesn't answer), told once hold
// is (none: at once). No agent is found on this computer (an empty PATH) unless a test says (agentsOf), nothing
// found before is known, and New Chat… waits for this computer's answer however long it takes, unless a test says
// (agentLookMs): a test never depends on how quickly its machine answers; agentChats: the other agents' chats Find a
// Chat finds on this computer
const setup = (opts: { currentHost?: string; answers?: Partial<Answer>[]; groups?: Group[]; canShare?: boolean; found?: FindAnswer; replies?: FindAnswer; visible?: boolean;
                       client?: ClientKind; claudeCode?: boolean; hostGroups?: Group[]; shown?: string[]; cli?: boolean; pickedShown?: boolean;
                       answering?: string[]; which?: Record<string, Record<string, string> | null>; hold?: Promise<unknown>; agentChats?: FoundChat[] } = {}) => {
  const fake = new FakeHost({ client: opts.client });
  const terminals = new FakeTerminals();
  const helpers: [string, string[]][] = [];
  const backend = {
    action: async (script: string, args: string[]) => {
      helpers.push([script, args.filter((a, i) => a !== "--config-dir" && args[i - 1] !== "--config-dir")]);
      return { ok: true, message: "", ...opts.answers?.shift() };
    },
    find: async () => opts.found,
    helperJson: async (argv: string[]) => {
      if (argv[1] !== "--agent-which") return null;
      await opts.hold;
      if (opts.which?.[argv[2]] === null) throw new Error(`${argv[2]} can't be reached`);
      return { found: opts.which?.[argv[2]] ?? {} };
    },
    findReplies: async () => opts.replies ?? { ok: true, more: false, message: "", results: [], projects: [], plans: [], memories: [] },
  } as unknown as Backend;
  const editor = new FakeEditor(); // (no Claude Code panel)
  const hosts = [
    ...(opts.currentHost ? [{ name: opts.currentHost, current: true, ok: true, result: { groups: [work(opts.currentHost)], cli: { installed: true } } }] : []),
    ...(opts.hostGroups ? [{ name: "lab", current: false, ok: true, result: { groups: opts.hostGroups, cli: { installed: true } } }] : []),
  ];
  const errors: string[] = [];
  const watched: string[] = []; // (the hosts whose login is watched)
  const refreshed: string[] = []; // (the checks asked for after an action: "" this computer's, else the host polled)
  const infos: string[] = []; // (what the dashboard's line said)
  // (pickedShown: the hosts picked in the settings are the ones shown, as the dashboard has them)
  const shownNow = () => (opts.pickedShown ? (fake.values.get("sshHosts") as string[] | undefined) ?? [] : opts.shown ?? []);
  const dash = {
    demo: false, currentHost: opts.currentHost, opened() {}, isVisible: () => opts.visible !== false, setActionError: (m: string) => void errors.push(m),
    setActionInfo: (m: string) => void infos.push(m),
    // (Hide This Computer as the dashboard has it: the setting, while a host shows; the hosts list's ~/.ssh/config)
    thisComputerHidden: () => fake.values.get("hideThisComputer") === true && shownNow().length > 0,
    sshHostList: [{ name: "lab" }], loadHosts: async () => undefined, reloadHosts: async () => undefined,
    watchLogin: (host: string) => void watched.push(host),
    refresh: async () => void refreshed.push(""), pollHost: async (host: string) => void refreshed.push(host),
    claudeCodeInfo: () => (opts.claudeCode ? { available: true, profileKey: ".claude-work" } : { available: false, profileKey: null }), answeringHosts: () => opts.answering ?? [],
    hostCheckedAt: (host: string) => (host === "lab" ? LAB_CHECKED_AT : undefined), shownHosts: shownNow,
    findAgentChats: (machine: string) => (machine ? [] : opts.agentChats ?? []),
    state: () => ({ status: { groups: opts.groups ?? [work()], cli: { installed: opts.cli ?? true }, canShare: opts.canShare }, hosts }),
  } as unknown as Dashboard;
  const actions = new Actions(fake, terminals, editor, backend, dash, {} as AccountSwitch);
  actions.agentEnv = NO_AGENTS;
  actions.agentLookMs = 60_000;
  actions.agentStateDir = stateDir;
  forgetFound();
  // (Talpy Chat's new tabs: what each was opened with)
  const opened: unknown[][] = [];
  actions.panes = { openNew: (...args: unknown[]) => void opened.push(args), open: (...args: unknown[]) => void opened.push(["open", ...args]),
                    openAt: (...args: unknown[]) => void opened.push(["openAt", ...args]) } as unknown as ChatPanesPort;
  return { fake, terminals, helpers, errors, watched, refreshed, actions, opened, infos, dash };
};

// Hide This Computer: only while an SSH host or a container shows (else the dashboard's line says why, nothing set);
// the hosts list has This computer first, ticked while it shows: unticked, it's hidden, ticked again, shown. Taking the
// last host off yourself shows it again (the hosts list, its Disconnect); nothing else turns the choice off
test("Hide This Computer only with a host shown; This computer in the hosts list hides it and shows it again", async () => {
  const alone = setup();
  await alone.actions.hideThisComputer();
  assert.deepEqual([alone.fake.values.get("hideThisComputer"), alone.infos],
    [undefined, ["This computer can only be hidden while an SSH host or a container is shown."]]);

  const { fake, actions, infos } = setup({ pickedShown: true });
  fake.values.set("sshHosts", ["lab"]);
  fake.values.set("showContainers", false);
  await actions.hideThisComputer();
  assert.deepEqual([fake.values.get("hideThisComputer"), infos], [true, []]);
  await actions.showThisComputer();
  assert.equal(fake.values.has("hideThisComputer"), false, "shown: the setting's default again");

  // the hosts list: This computer, then the SSH hosts
  const pick = hostsList(fake, actions);
  const listed = await pick((items) => items.filter((i) => i.label === "lab"));
  assert.deepEqual(listed, [["This computer", false, true], ["SSH hosts", true, false], ["lab", false, true]]);
  assert.equal(fake.values.get("hideThisComputer"), true, "unticked: hidden");
  assert.deepEqual((await pick((items) => items.filter((i) => !i.separator)))[0], ["This computer", false, false]);
  assert.equal(fake.values.has("hideThisComputer"), false, "ticked again: shown");
  await pick((items) => items.filter((i) => i.label === "lab"));
  assert.equal(fake.values.get("hideThisComputer"), true);
  await pick(() => []);
  assert.deepEqual([fake.values.get("hideThisComputer"), fake.values.get("sshHosts"), infos], [undefined, [], []], "the last host taken off: shown");
});

// The hosts list's pick (actions.pickHosts) as you'd make it: the lines and whether each is ticked, then your choice and OK
const hostsList = (fake: FakeHost, actions: Actions) => async (choose: (items: readonly PickItem[]) => readonly PickItem[]) => {
  const done = actions.pickHosts();
  await new Promise((r) => setTimeout(r, 0));
  const qp = fake.recorded.quickPicks.at(-1)!;
  const listed = qp.items.map((i) => [i.label, !!i.separator, qp.selectedItems.includes(i)]);
  qp.select(choose(qp.items));
  qp.accept();
  await done;
  return listed;
};

// The choice is one for every window: only your own action takes it back, and only where it acts. OK in
// a window with no host shown, This computer left as it was, leaves another window's choice alone; unticked there it
// says why; a host's Disconnect taking the last one off shows it again, not in a Remote-SSH window (its own host shows)
test("Hide This Computer: the hosts list and Disconnect turn it off only when you take the last host off", async () => {
  const other = setup({ pickedShown: true }); // (no host picked here; another window hid this computer)
  other.fake.values.set("showContainers", false);
  other.fake.values.set("hideThisComputer", true);
  await hostsList(other.fake, other.actions)((items) => items.filter((i) => i.label === "This computer"));
  assert.deepEqual([other.fake.values.get("hideThisComputer"), other.infos], [true, []], "untouched: left as it was");
  await hostsList(other.fake, other.actions)(() => []);
  assert.deepEqual([other.fake.values.get("hideThisComputer"), other.infos],
    [true, ["This computer can only be hidden while an SSH host or a container is shown."]], "unticked with none shown: said why");

  const { fake, actions } = setup({ pickedShown: true });
  fake.values.set("sshHosts", ["lab", "gpu"]);
  fake.values.set("hideThisComputer", true);
  await actions.hideHost("gpu");
  assert.equal(fake.values.get("hideThisComputer"), true, "lab still shown");
  await actions.hideHost("lab");
  assert.equal(fake.values.has("hideThisComputer"), false, "the last one taken off: shown");

  const remote = setup({ pickedShown: true, currentHost: "box" });
  remote.fake.values.set("sshHosts", ["lab"]);
  remote.fake.values.set("includeCurrentRemote", false);
  remote.fake.values.set("hideThisComputer", true);
  await remote.actions.hideHost("lab");
  assert.equal(remote.fake.values.get("hideThisComputer"), true, "a Remote-SSH window leaves it");
});

// A Delete is asked on its line, in the view: describeDelete gives it the question (the backend's
// --describe, which deletes nothing), and only an answer there runs delete. Removing a shared chat from
// the other accounts (Keep only on …) asks here, with a modal warning: no answer, no helper run.
test("a Delete only asks its question (the view's), deleting nothing; Keep Only on… with no answer unshares nothing", async () => {
  const question = "Delete “Fix the parser”? It goes to the Trash.";
  const { fake, helpers, actions } = setup({ answers: [{ question }] });
  assert.deepEqual(await actions.describeDelete("chat", "c1", ".claude-work"), { ok: true, question, message: "" });
  assert.deepEqual(helpers, [["jump.py", ["--delete-chat", "c1", "--profile", ".claude-work", "--describe"]]], "only what it would delete");
  assert.equal(fake.recorded.messages.length, 0, "the question is the view's, not a dialog of its own");
  // (another coding agent's chat: never deleted from here, nothing run)
  assert.deepEqual(await actions.describeDelete("chat", "c1", "acp:claude-acp"), { ok: false, question: "", message: CLAUDE_ONLY_DELETE });
  assert.equal(await actions.delete("chat", "c1", "acp:gemini", "lab"), false);
  assert.equal(helpers.length, 1);

  const chat = { key: "k", sessionId: "c1", chatId: "c1", profileDir: ".claude-work", name: "Fix the parser", kind: "chat", pid: null, shared: true } as ChatRef;
  const personal = { ...work(), id: "p", title: "personal", profileKeys: [".claude-personal"], shareProfile: "personal" };
  const sharing = setup({ groups: [{ ...work(), shareProfile: "work" }, personal], canShare: true });
  sharing.fake.answer.pick = (items) => items.find((i) => i.label === "Keep only on personal…");
  await sharing.actions.share(chat);
  assert.deepEqual(sharing.fake.recorded.messages.map((m) => [m.level, m.text, m.options?.modal, m.actions]),
    [["warning", "Keep “Fix the parser” only on personal?", true, ["Keep Only on personal"]]]);
  assert.ok(sharing.helpers.length && sharing.helpers.every(([, args]) => args[0] === "--who"), "no answer: only who has it asked, nothing unshared");
});

// The call that reopens a chat with its own command (actions.ts: open, "A command opens it"): a terminal of
// its own, found again by the chat's key on its machine (Click opens: Terminal, or the menu's Open in ▸ Terminal);
// by default (Click opens: Talpy Chat), its Talpy Chat
test("opening a terminal chat on this machine runs its open command in a terminal keyed host|chat", async () => {
  const chat = {
    key: ".claude-work/c1/recent", sessionId: "c1", chatId: "c1", profileDir: ".claude-work", name: "Fix the parser", cwd: "/w/app",
    kind: "chat", pid: null, openCommand: "cd /w/app 2>/dev/null; claude --resume c1",
  } as ChatRef;
  const { fake, terminals, helpers, errors, actions, opened } = setup();
  await actions.open(chat);
  assert.deepEqual([opened, terminals.runs], [[["open", chat, "chat"]], []], "by default: its Talpy Chat");
  await actions.open(chat, true, true);
  assert.equal(terminals.runs.length, 1, "Open in ▸ Terminal");
  terminals.runs.length = 0;
  fake.values.set("clickOpens", "terminal");
  await actions.open(chat);
  assert.deepEqual(terminals.runs, [{ key: "|.claude-work/c1/recent", name: "Fix the parser", command: chat.openCommand, place: { kind: "local" },
                                     opts: { chatOn: undefined, chatOnCheckedAt: undefined } }]);
  assert.deepEqual([helpers, errors], [[], []]);
  // an SSH host's: keyed by the host, in a terminal running ssh there (with when its last check that answered
  // started: on the window's host, the terminal counts as running the chat until a check lists it)
  await actions.open({ ...chat, host: "lab" });
  assert.deepEqual(terminals.runs[1], { key: "lab|.claude-work/c1/recent", name: "Fix the parser", command: chat.openCommand, place: { kind: "ssh", host: "lab" },
                                        opts: { chatOn: "lab", chatOnCheckedAt: LAB_CHECKED_AT } });
});

// A terminal that doesn't open (the app's desktop with no terminal app: jump.py's words; a window gone across the
// connection) is said as any action that failed is: in the dashboard's line, and as an error message when the
// dashboard isn't in view. VS Code's own terminals always open, so it never said one before.
test("a terminal that doesn't open is said, as an action that failed", async () => {
  const chat = {
    key: ".claude-work/c1/recent", sessionId: "c1", chatId: "c1", profileDir: ".claude-work", name: "Fix the parser", cwd: "/w/app",
    kind: "chat", pid: null, openCommand: "cd /w/app 2>/dev/null; claude --resume c1",
  } as ChatRef;
  const { fake, terminals, errors, actions } = setup({ groups: [{ ...work(), loginCommand: "claude auth login" } as Group] });
  fake.values.set("clickOpens", "terminal");
  terminals.refused = "No terminal found to run it in";
  await actions.open(chat);
  await actions.login("w");
  assert.equal(terminals.runs.length, 2, "both asked for one");
  assert.deepEqual(errors, ["Couldn't open a terminal: No terminal found to run it in", "Couldn't open a terminal: No terminal found to run it in"]);
  assert.deepEqual(fake.recorded.logs, ["warn Couldn't open a terminal: No terminal found to run it in", "warn Couldn't open a terminal: No terminal found to run it in"]);
  assert.equal(fake.recorded.messages.length, 0, "the dashboard in view shows it");
  // the dashboard out of view: an error message
  const hidden = setup({ visible: false });
  hidden.terminals.refused = "No terminal found to run it in";
  await hidden.actions.open(chat, true, true); // (Open in ▸ Terminal)
  assert.deepEqual(hidden.fake.recorded.messages.map((m) => [m.level, m.text]), [["error", "Couldn't open a terminal: No terminal found to run it in"]]);
});

// A double click that doesn't open a terminal: one run, said once (the second click is the first one's)
test("a failed double click asks for one terminal and says so once", async () => {
  const chat = {
    key: ".claude-work/c1/recent", sessionId: "c1", chatId: "c1", profileDir: ".claude-work", name: "Fix the parser", cwd: "/w/app",
    kind: "chat", pid: null, openCommand: "cd /w/app 2>/dev/null; claude --resume c1",
  } as ChatRef;
  const { fake, terminals, errors, actions } = setup();
  fake.values.set("clickOpens", "terminal");
  terminals.refused = "No terminal found to run it in";
  await Promise.all([actions.open(chat), actions.open(chat)]);
  assert.equal(terminals.runs.length, 1);
  assert.deepEqual(errors, ["Couldn't open a terminal: No terminal found to run it in"]);
  // once it's over, a click again tries again
  await actions.open(chat);
  assert.equal(terminals.runs.length, 2);
  assert.equal(errors.length, 2);
});

// An SSH host's login in a terminal here: its login is watched only once the terminal is there
test("an SSH host's login is watched only once its terminal opened", async () => {
  const opened = setup();
  await opened.actions.loginHost("lab");
  assert.deepEqual([opened.terminals.runs.length, opened.watched, opened.errors], [1, ["lab"], []]);
  const refused = setup();
  refused.terminals.refused = "No terminal found to run it in";
  await refused.actions.loginHost("lab");
  assert.deepEqual([refused.terminals.runs.length, refused.watched, refused.errors],
    [1, [], ["Couldn't open a terminal: No terminal found to run it in"]]);
});

// New Chat…'s Choose a Folder…: a Remote-SSH window's dialog browses the host it's connected to, starting in
// the host's home folder, and the chat starts in the folder picked there; this computer's starts in its home
test("a new chat's folder dialog on a Remote-SSH window asks the remote file system", async () => {
  const { fake, terminals, actions } = setup({ currentHost: "lab" });
  const chooseFolder = (start: string) => (items: readonly { label: string }[]) =>
    items.find((i) => (i as { start?: string; choose?: string }).start === start && (i as { choose?: string }).choose === "dialog");
  fake.answer.pick = chooseFolder("terminal");
  fake.answer.choose = () => ["/home/me/proj"];
  await actions.newChat("w", "lab");
  assert.deepEqual(fake.recorded.choices, [{ kind: "folder", onRemote: true, defaultPath: "/home/me", openLabel: "Start Chat Here" }]);
  assert.equal(terminals.runs.length, 1);
  assert.match(terminals.runs[0].command, /^cd \/home\/me\/proj 2>\/dev\/null; claude( |$)/);
  assert.deepEqual(terminals.runs[0].place, { kind: "windowHost" }, "in a terminal on the window's host");
  // this computer's
  await actions.newChat("w");
  assert.deepEqual(fake.recorded.choices[1], { kind: "folder", onRemote: false, defaultPath: os.homedir(), openLabel: "Start Chat Here" });
  assert.deepEqual(terminals.runs[1].place, { kind: "local" });
});

// Find a Chat through the host's pick list (host.quickPick): the words typed search, each kind found folds under
// its heading, and its title bar button folds or unfolds them all. The button pressed comes back as the very
// one findChat set (as FakeQuickPick and VsCodeQuickPick hand it back): that's how it knows which it was
test("Find a Chat folds its headings: a heading picked folds or unfolds it, the title bar button all of them", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const now = Date.now();
  const found: FindAnswer = {
    ok: true, more: false, message: "", plans: [], memories: [],
    results: [{ key: ".claude-work/c1/chat", sessionId: "c1", name: "Fix the parser", cwd: "/w/app", cwdShort: "~/app", lastActive: now, profile: "work",
                profileDir: ".claude-work", groupId: "w", account: "work", shared: false, match: "the parser" }],
    projects: [{ folder: "/w/app", folderShort: "~/app", lastActive: now, chats: 3, profile: "work", profileDir: ".claude-work", groupId: "w", account: "work" }],
  };
  const { fake, actions } = setup({ found });
  const settle = async () => {
    for (let i = 0; i < 5; i++) await new Promise((r) => setImmediate(r));
  };
  const finding = actions.findChat();
  const qp = fake.recorded.quickPicks[0];
  assert.deepEqual([qp.shown, qp.options.title, qp.options.sortByLabel, qp.options.inTitleBar], [true, "Find a Chat", false, true]);
  qp.type("parser");
  t.mock.timers.tick(300);
  await settle();
  const lines = () => qp.items.map((i) => (i.separator ? "——" : i.label)); // (a separator: a line over the heading under it, ——)
  const button = () => qp.buttons.map((b) => b.tooltip);
  // (the chats show; the folders, with chats found, fold)
  assert.deepEqual(lines(), ["$(chevron-right) Folders (1)", "——", "$(chevron-down) Chats (1)", "Fix the parser"]);
  assert.deepEqual(button(), ["Unfold all"]);
  qp.press(qp.buttons[0]);
  assert.deepEqual(lines(), ["$(chevron-down) Folders (1)", "$(folder) ~/app", "——", "$(chevron-down) Chats (1)", "Fix the parser"]);
  assert.deepEqual(button(), ["Fold all"]);
  qp.press(qp.buttons[0]);
  assert.deepEqual(lines(), ["$(chevron-right) Folders (1)", "——", "$(chevron-right) Chats (1)"]);
  assert.deepEqual(button(), ["Unfold all"]);
  // a heading picked unfolds, and stays where it is
  qp.accept(qp.items[2]);
  assert.deepEqual(lines(), ["$(chevron-right) Folders (1)", "——", "$(chevron-down) Chats (1)", "Fix the parser"]);
  assert.deepEqual([qp.activeItems.map((i) => i.label), qp.keepScrollPosition], [["$(chevron-down) Chats (1)"], true]);
  // closed: nothing opens
  qp.hide();
  await finding;
  assert.equal(qp.disposed, true);
  assert.deepEqual(fake.recorded.messages, []);
});

// The other agents' chats beside Claude's, by when each was last used; a Claude chat run as an agent once, as Claude's
test("Find a Chat lists the other agents' chats too", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const now = Date.now();
  const chat = (sessionId: string, name: string, ago: number, profileDir: string): FoundChat =>
    ({ key: `${profileDir}/${sessionId}/chat`, sessionId, name, cwd: "/w/app", cwdShort: "~/app", lastActive: now - ago, profile: "work", profileDir,
       groupId: profileDir, account: profileDir, shared: false, match: "" });
  const { fake, actions } = setup({
    found: { ok: true, more: false, message: "", plans: [], memories: [], projects: [],
             results: [chat("c1", "Fix the parser", 1000, ".claude-work"), chat("c2", "Parser tests", 9000, ".claude-work")] },
    agentChats: [chat("g1", "Parser in Go", 5000, "acp:gemini"), chat("c1", "Fix the parser", 1000, "acp:claude-acp")],
  });
  const finding = actions.findChat();
  const qp = fake.recorded.quickPicks[0];
  qp.type("parser");
  t.mock.timers.tick(300);
  for (let i = 0; i < 5; i++) await new Promise((r) => setImmediate(r));
  assert.deepEqual(qp.items.map((i) => i.label), ["$(chevron-down) Chats (3)", "Fix the parser", "Parser in Go", "Parser tests"]);
  qp.hide();
  await finding;
});

// Enter on words the list isn't for yet
// searches now, and Find a Chat stays open; Enter on a line that opens nothing (a note), or on none, keeps it open too;
// Enter on a chat opens it
test("Find a Chat: Enter on words not searched yet searches now and stays open; on a note too; on a chat it opens it", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const now = Date.now();
  const chat = { key: ".claude-work/c1/chat", sessionId: "c1", name: "Fix the parser", cwd: "/w/app", cwdShort: "~/app", lastActive: now, profile: "work",
                 profileDir: ".claude-work", groupId: "w", account: "work", shared: false, match: "the parser" };
  const answer = (q: string): FindAnswer => ({ ok: true, more: false, message: "", plans: [], memories: [], projects: [], results: q.includes("parser") ? [chat] : [] });
  const { fake, actions, opened } = setup();
  const asked: string[] = [];
  (actions as unknown as { backend: { find: (q: string) => Promise<FindAnswer> } }).backend.find = async (q) => (asked.push(q), answer(q));
  const settle = async () => {
    for (let i = 0; i < 5; i++) await new Promise((r) => setImmediate(r));
  };
  const finding = actions.findChat();
  const qp = fake.recorded.quickPicks[0];
  const lines = () => qp.items.map((i) => i.label);
  // Enter before the pause is over: the search, now; open still, nothing opened
  qp.type("zz");
  qp.accept();
  await settle();
  assert.deepEqual([asked, qp.shown, opened], [["zz"], true, []]);
  assert.match(lines()[0], /^Nothing with all of these words/);
  t.mock.timers.tick(300);
  await settle();
  assert.deepEqual(asked, ["zz"], "not searched again after the pause");
  // Enter on its note: still open, not searched again
  qp.accept(qp.items[0]);
  await settle();
  assert.deepEqual([asked, qp.shown], [["zz"], true]);
  // typed on, Enter at once on the old list's line: the new words searched, nothing opened
  qp.type("parser");
  qp.accept(qp.items[0]);
  await settle();
  assert.deepEqual([asked, qp.shown], [["zz", "parser"], true]);
  assert.deepEqual(lines(), ["$(chevron-down) Chats (1)", "Fix the parser"]);
  // Enter on the chat: it opens (in Talpy Chat, Click opens' default, at its match), and Find a Chat closes
  qp.accept(qp.items[1]);
  await finding;
  assert.equal(qp.shown, false);
  assert.deepEqual(opened.map((o) => [o[0], (o[1] as { sessionId: string }).sessionId, o[2]]), [["openAt", "c1", { words: "parser" }]]);
});

// Claude's replies are searched too, a second pass whose
// chats come after the ones found directly: 3 of them, the rest behind a line; a chat picked opens in Talpy Chat with its
// find bar on the words, at the reply they're in (its key); where Click opens a terminal, as before
test("Find a Chat lists chats found in Claude's replies after the others, and opens one at the reply", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const now = Date.now();
  const chat = (id: string, name: string, match: string, replyKey?: string) => ({
    key: `.claude-work/${id}/chat`, sessionId: id, name, cwd: "/w/app", cwdShort: "~/app", lastActive: now, profile: "work",
    profileDir: ".claude-work", groupId: "w", account: "work", shared: false, match, ...(replyKey ? { inReplies: true, replyKey } : {}) });
  const answer = (...results: ReturnType<typeof chat>[]): FindAnswer => ({ ok: true, more: false, message: "", plans: [], memories: [], projects: [], results });
  const found = answer(chat("c1", "Fix the linker", ""), chat("c2", "Ship it", "the release build is slow"));
  const replies = answer(...["r1", "r2", "r3", "r4", "r5"].map((id, i) => chat(id, `Chat ${i + 1}`, `…the release build broke…`, `m-${id}`)));
  const { fake, actions, opened } = setup({ found, replies });
  const settle = async () => {
    for (let i = 0; i < 5; i++) await new Promise((r) => setImmediate(r));
  };
  const finding = actions.findChat();
  const qp = fake.recorded.quickPicks[0];
  const lines = () => qp.items.map((i) => i.label);
  qp.type("release build");
  t.mock.timers.tick(300);
  await settle();
  assert.deepEqual(lines(), ["$(chevron-down) Chats (7)", "Fix the linker", "Ship it", "Chat 1", "Chat 2", "Chat 3", "$(chevron-right) 2 more in Claude's replies"]);
  assert.equal(qp.items[3].detail, "Claude: …the release build broke…");
  assert.equal(qp.busy, false);
  // a chat found in a reply: at that reply
  qp.accept(qp.items[4]);
  await finding;
  assert.deepEqual(opened.map((o) => [o[0], (o[1] as ChatRef).sessionId, o[2]]), [["openAt", "r2", { words: "release build", key: "m-r2" }]]);
  // one found by your prompt: at its newest match; by its name: as before; Click opens a terminal: no find bar
  for (const [at, want] of [[2, ["openAt", "c2", { words: "release build" }]], [1, ["open", "c1", "chat"]]] as const) {
    opened.length = 0;
    const again = actions.findChat();
    const qp2 = fake.recorded.quickPicks.at(-1)!;
    qp2.type("release build");
    t.mock.timers.tick(300);
    await settle();
    qp2.accept(qp2.items[at]);
    await again;
    assert.deepEqual(opened.map((o) => [o[0], (o[1] as ChatRef).sessionId, o[2]]), [want]);
  }
  fake.values.set("clickOpens", "terminal");
  opened.length = 0;
  const last = actions.findChat();
  const qp3 = fake.recorded.quickPicks.at(-1)!;
  qp3.type("release build");
  t.mock.timers.tick(300);
  await settle();
  qp3.accept(qp3.items[4]);
  await last;
  assert.deepEqual(opened, [], "not in Talpy Chat");
});

// The search of Claude's replies stops as you type other words or close Find a Chat, and
// its answer coming after is dropped; one coming before its source's chats waits for them; the busy bar stays till it
// ends; the same words but for spaces or case search nothing again and stop nothing
test("Find a Chat's search of Claude's replies: stopped as you type on or close, after the chats, busy till it ends", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const now = Date.now();
  const chat = (id: string, name: string, match: string, replyKey?: string) => ({
    key: `.claude-work/${id}/chat`, sessionId: id, name, cwd: "/w/app", cwdShort: "~/app", lastActive: now, profile: "work",
    profileDir: ".claude-work", groupId: "w", account: "work", shared: false, match, ...(replyKey ? { inReplies: true, replyKey } : {}) });
  const answer = (...results: ReturnType<typeof chat>[]): FindAnswer => ({ ok: true, more: false, message: "", plans: [], memories: [], projects: [], results });
  const { fake, actions } = setup();
  const direct: { q: string; done: (a: FindAnswer) => void }[] = [];
  const asked: { q: string; signal?: AbortSignal; done: (a: FindAnswer) => void }[] = [];
  const internals = actions as unknown as { backend: { find: (q: string) => Promise<FindAnswer>;
                                                       findReplies: (q: string, h?: string, e?: string[], s?: AbortSignal) => Promise<FindAnswer> } };
  internals.backend.find = (q) => new Promise((done) => direct.push({ q, done }));
  internals.backend.findReplies = (q, _h, _e, signal) => new Promise((done) => asked.push({ q, signal, done }));
  const settle = async () => {
    for (let i = 0; i < 5; i++) await new Promise((r) => setImmediate(r));
  };
  const finding = actions.findChat();
  const qp = fake.recorded.quickPicks[0];
  const lines = () => qp.items.map((i) => i.label);
  const typeIn = async (words: string) => {
    qp.type(words);
    t.mock.timers.tick(300);
    await settle();
  };
  await typeIn("release");
  assert.deepEqual([direct.map((d) => d.q), asked.map((a) => a.q)], [["release"], ["release"]]);
  // Claude's replies answer first: they wait for the chats found directly
  asked[0].done(answer(chat("r1", "In a reply", "…the release…", "m1")));
  await settle();
  assert.ok(!lines().includes("In a reply"), lines().join(" | "));
  direct[0].done(answer(chat("c1", "Release notes", "")));
  await settle();
  assert.deepEqual([lines(), qp.busy], [["$(chevron-down) Chats (2)", "Release notes", "In a reply"], false]);
  // the chats first: the busy bar stays, a line says Claude's replies are still searched
  await typeIn("release build");
  direct[1].done(answer(chat("c1", "Release notes", "the release build")));
  await settle();
  assert.deepEqual([lines(), qp.busy], [["$(chevron-down) Chats (1)", "Release notes", "Searching Claude's replies…"], true]);
  // the same words but for case and a space: nothing searched again, nothing stopped
  await typeIn("Release build ");
  assert.deepEqual([direct.length, asked.length, asked[1].signal?.aborted], [2, 2, false]);
  // other words: the search out for the last ones stops, and its answer, coming after, is dropped
  await typeIn("release builds");
  assert.equal(asked[1].signal?.aborted, true);
  asked[1].done(answer(chat("r9", "Too late", "…", "m9")));
  direct[2].done(answer());
  await settle();
  assert.ok(!lines().includes("Too late"), lines().join(" | "));
  // closed: the one out stops
  qp.hide();
  await finding;
  assert.equal(asked[2].signal?.aborted, true);
});

// A running chat Find a Chat or the Recap found opens as a click on its row does: in Talpy Chat (Click opens' default),
// else where it runs
test("a running chat found opens where Click opens says, as its row's click does", async () => {
  const running = { key: "r1", sessionId: "c1", chatId: "c1", name: "Fix the parser", cwd: "/w/app", pid: 4242, state: "working", kind: "chat" };
  const groups = [{ ...work(), sessions: [running] }] as unknown as Group[];
  const { fake, actions, opened } = setup({ groups });
  await actions.openWeekChat("c1", ".claude-work", "Fix the parser", "/w/app");
  assert.deepEqual(opened.map((o) => [o[0], (o[1] as ChatRef).key, o[2]]), [["open", "r1", "chat"]], "Talpy Chat");
  fake.values.set("clickOpens", "terminal");
  await actions.openWeekChat("c1", ".claude-work", "Fix the parser", "/w/app");
  assert.equal(opened.length, 1, "Terminal: the chat itself, not Talpy Chat");
});

// The Recap's open of another coding agent's chat: Talpy Chat alone, as its row's click, never a Claude Code panel (Open
// chats in a Claude Code panel, its account's: none is an agent's)
test("an agent's chat the Recap opens goes to Talpy Chat alone", async () => {
  const { fake, actions, opened, helpers, terminals } = setup({ claudeCode: true });
  fake.values.set("clickOpens", "claudeCode");
  await actions.openWeekChat("g1", "acp:gemini", "Fix it", "/w/app");
  assert.deepEqual(opened.map((o) => [o[0], (o[1] as ChatRef).profileDir, (o[1] as ChatRef).chatId, o[2]]), [["open", "acp:gemini", "g1", "chat"]]);
  assert.deepEqual([helpers, terminals.runs], [[], []], "nothing of Claude's");
});

// (an agents' group Claude Code's profile is listed under too: a Claude chat it found would reopen in a Claude Code panel)
test("an agent's chat Find a Chat found opens in Talpy Chat at its match, where chats reopen in Claude Code", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const chat = { key: "acp||acp:gemini|g1", sessionId: "g1", name: "Fix the parser", cwd: "/w/app", cwdShort: "~/app", lastActive: Date.now(),
                 profile: "Gemini CLI", profileDir: "acp:gemini", groupId: "", account: "", shared: false, match: "the parser" };
  const agents = { ...work(), id: "acp:gemini", chatProfile: "acp:gemini", profileKeys: ["acp:gemini", ".claude-work"] } as unknown as Group;
  const { fake, actions, opened, helpers, terminals } = setup({ claudeCode: true, groups: [work(), agents] });
  fake.values.set("clickOpens", "claudeCode");
  (actions as unknown as { backend: { find: () => Promise<FindAnswer> } }).backend.find = async () =>
    ({ ok: true, more: false, message: "", plans: [], memories: [], projects: [], results: [chat] });
  const settle = async () => {
    for (let i = 0; i < 5; i++) await new Promise((r) => setImmediate(r));
  };
  const finding = actions.findChat();
  const qp = fake.recorded.quickPicks[0];
  qp.type("parser");
  qp.accept();
  await settle();
  qp.accept(qp.items.find((i) => i.label === "Fix the parser"));
  await finding;
  assert.deepEqual(opened.map((o) => [o[0], (o[1] as ChatRef).profileDir, o[2]]), [["openAt", "acp:gemini", { words: "parser" }]]);
  assert.deepEqual([helpers, fake.recorded.external, terminals.runs], [[], [], []], "nothing of Claude's");
});

// This computer's answer shows as soon as it comes; each SSH host's after it,
// as it answers, a line saying it's searching till then; the line with the cursor stays the one it's on
test("Find a Chat shows this computer's answer at once and each host's as it comes", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const now = Date.now();
  const chat = (id: string, name: string) => ({ key: `.claude-work/${id}/chat`, sessionId: id, name, cwd: "/w/app", cwdShort: "~/app", lastActive: now,
                                               profile: "work", profileDir: ".claude-work", groupId: "w", account: "work", shared: false, match: "" });
  const answer = (...results: ReturnType<typeof chat>[]): FindAnswer => ({ ok: true, more: false, message: "", plans: [], memories: [], projects: [], results });
  const { fake, actions } = setup();
  let labAnswers: (a: FindAnswer) => void = () => undefined;
  const internals = actions as unknown as { backend: { find: (q: string, host?: string) => Promise<FindAnswer> }; dash: { answeringHosts: () => string[] } };
  internals.dash.answeringHosts = () => ["lab"];
  internals.backend.find = (_q, host) => (host ? new Promise<FindAnswer>((r) => (labAnswers = r)) : Promise.resolve(answer(chat("c1", "Here one"), chat("c2", "Here two"))));
  const settle = async () => {
    for (let i = 0; i < 5; i++) await new Promise((r) => setImmediate(r));
  };
  const finding = actions.findChat();
  const qp = fake.recorded.quickPicks[0];
  // (a heading: its level, its label and what it found; a separator: a line, ——; > each step it's indented)
  const lines = () => qp.items.map((i) => (i.separator ? "——"
    : ">".repeat(i.indent ?? 0) + (i.heading ? `${i.heading} ${[i.label, i.description].filter(Boolean).join(" · ")}` : i.label)));
  qp.type("here");
  t.mock.timers.tick(150);
  await settle();
  assert.deepEqual(lines(), ["1 $(chevron-down) $(device-desktop) This computer · 2 chats", "——", ">2 $(chevron-down) Chats (2)", ">>Here one", ">>Here two",
                             "lab · searching…"]);
  assert.equal(qp.busy, true, "lab still searching");
  qp.activeItems = [qp.items[4]]; // (the cursor on Here two)
  labAnswers(answer(chat("c9", "On lab")));
  await settle();
  assert.deepEqual(lines(), ["1 $(chevron-down) $(device-desktop) This computer · 2 chats", "——", ">2 $(chevron-down) Chats (2)", ">>Here one", ">>Here two",
                             "——", "1 $(chevron-down) $(server) lab · 1 chat", "——", ">2 $(chevron-down) Chats (1)", ">>On lab"]);
  assert.deepEqual([qp.busy, qp.activeItems.map((i) => i.label), qp.keepScrollPosition], [false, ["Here two"], true]);
  // new words, both machines answering at once: the old list's line isn't held (the cursor isn't on the new list yet:
  // its first line, as the list is new)
  internals.backend.find = (_q, host) => Promise.resolve(host ? answer(chat("c8", "Lab two")) : answer(chat("c3", "Here three"), chat("c2", "Here two")));
  qp.type("here t");
  t.mock.timers.tick(150);
  await settle();
  assert.deepEqual(lines(), ["1 $(chevron-down) $(device-desktop) This computer · 2 chats", "——", ">2 $(chevron-down) Chats (2)", ">>Here three", ">>Here two",
                             "——", "1 $(chevron-down) $(server) lab · 1 chat", "——", ">2 $(chevron-down) Chats (1)", ">>Lab two"]);
  assert.equal(qp.keepScrollPosition, false);
  assert.ok(!qp.activeItems.some((i) => qp.items.includes(i)), "no line of the new list held");
  qp.hide();
  await finding;
});

// Where the app has words of its own (clientWords.ts), VS Code's stay as they were, word for word: a host's plan or
// memory opens from a VS Code window connected to it, and a task queued for later starts as soon as VS Code or Talpy
// Den runs again
test("VS Code still says a host's plan or memory opens from a window connected to it, and who starts a task later", async () => {
  const { fake, helpers, errors, actions } = setup();
  await actions.openPlan({ slug: "p", path: "/home/me/.claude/plans/p.md", profileDir: ".claude" }, "lab", true);
  await actions.openMemory({ path: "/home/me/.claude/projects/-home-me-app/memory/m.md" }, "lab");
  await actions.openMemory({ path: "/home/me/.claude/projects/-home-me-app/memory/m.md" }, "lab", true);
  assert.deepEqual(errors, [
    "That plan is on lab: change it from a VS Code window connected to lab.",
    "That memory is on lab: open it from a VS Code window connected to lab.",
    "That memory is on lab: open it from a VS Code window connected to lab.",
  ]);
  assert.deepEqual(helpers, [], "nothing handed on");
  fake.answer.pick = (items) => items.find((i) => i.label.includes("Later, at a Time")) ?? items[0];
  await actions.newChat("w", undefined, undefined, "Fix the flaky test");
  assert.equal(fake.recorded.inputs.at(-1)?.prompt,
    "The time it starts, e.g. 14:30. It starts in the background then (or as soon as VS Code or Talpy Den runs again).");
});

// A chat's colour and Notify me (its menu's chatAct): kept beside its star by jump.py --mark, which is
// given only what changed. They're in this computer's status whatever the chat's host (an SSH host's are kept here,
// as its star): that's the check asked for after, never the host's
test("mark: jump.py --mark with the chat's id, its host, and only what changed; this computer's status refreshed", async () => {
  const { helpers, refreshed, errors, actions } = setup({ answers: [{}, {}, {}, {}, { ok: false, message: "Not a colour: purple" }] });
  const chat = { key: "k", sessionId: "s1", chatId: "c1", profileDir: ".claude-work", name: "Fix the parser", kind: "chat", pid: null } as ChatRef;
  await actions.mark(chat, { color: "red" });
  await actions.mark({ ...chat, host: "box" }, { color: null });
  await actions.mark(chat, { notify: false });
  await actions.mark({ ...chat, host: "box" }, { color: "blue", notify: true });
  await actions.mark(chat, { color: "purple" as never });
  assert.deepEqual(helpers, [
    ["jump.py", ["--mark", "c1", "--color", "red"]],
    ["jump.py", ["--mark", "c1", "--color", "none", "--host", "box"]],
    ["jump.py", ["--mark", "c1", "--notify", "off"]],
    ["jump.py", ["--mark", "c1", "--color", "blue", "--notify", "on", "--host", "box"]],
    ["jump.py", ["--mark", "c1", "--color", "purple"]],
  ]);
  assert.deepEqual(refreshed, ["", "", "", "", ""]);
  assert.deepEqual(errors, ["Couldn't change it: Not a colour: purple"]);
});

// A host's or a container's Disconnect (hideHost, on the page): no longer shown, and the connection it went through
// closed unless this window's host, that host or a container still shown goes through it; this computer's
// containers have none
test("a host or container no longer shown has its connection closed, unless something shown still goes through it", async () => {
  const closes = async (host: string, opts: Parameters<typeof setup>[0] = {}) => {
    const { helpers, actions } = setup(opts);
    await actions.hideHost(host);
    return helpers.filter(([script]) => script === "remote.py");
  };
  assert.deepEqual(await closes("box"), [["remote.py", ["--disconnect", "box"]]]);
  assert.deepEqual(await closes("box", { shown: ["lab", "docker:web@lab"] }), [["remote.py", ["--disconnect", "box"]]]);
  assert.deepEqual(await closes("box", { shown: ["docker:web@box"] }), []);
  assert.deepEqual(await closes("box", { currentHost: "box" }), []);
  assert.deepEqual(await closes("docker:web@box"), [["remote.py", ["--disconnect", "box"]]]);
  assert.deepEqual(await closes("docker:web@box", { shown: ["box"] }), []);
  assert.deepEqual(await closes("docker:web@box", { shown: ["podman:db@box"] }), []);
  assert.deepEqual(await closes("docker:web@box", { currentHost: "box" }), []);
  assert.deepEqual(await closes("podman:db"), []);
});

// ---------------------------------------------------------------- the app's New chat dialog

// work with two folders: one Claude trusts, one it doesn't
const withFolders = () => ({
  ...work(),
  projects: [
    { path: "/w/app", short: "~/app", newChatCommand: "cd /w/app 2>/dev/null; claude", trusted: true },
    { path: "/w/notes", short: "~/notes", newChatCommand: "cd /w/notes 2>/dev/null; claude", trusted: false },
  ],
}) as unknown as Group;

// The dialog's answer, as its page gives it: Start, on its first account, in its first folder, with new chats' defaults
const answer = (form: NewChatForm, change: Partial<NewChatAnswer> = {}): NewChatAnswer => ({
  go: true, account: form.account, task: "", folder: { kind: "listed", index: 0 }, place: "talpy", when: "now",
  model: form.model, effort: form.effort, mode: form.mode, ...change,
});

// The quick pick's item that starts there, as VS Code's user picks it
const item = (start: string, folder?: string) => (items: readonly PickItem[]) =>
  items.find((i) => (i as { start?: string }).start === start && (folder === undefined || (i as { folder?: { path: string } }).folder?.path === folder));

test("New Chat… is one dialog in the app, VS Code's quick pick in VS Code", async () => {
  const vscode = setup({ groups: [withFolders()] });
  await vscode.actions.newChat();
  assert.deepEqual([vscode.fake.recorded.picks.length, vscode.fake.recorded.newChats.length], [1, 0]);
  const app = setup({ client: "app", groups: [withFolders()], hostGroups: [work("lab")] });
  await app.actions.newChat();
  assert.deepEqual([app.fake.recorded.newChats.length, app.fake.recorded.picks.length, app.fake.recorded.inputs.length], [1, 0, 0], "no list, no question");
  // every account, each folder once, where its chats can open
  const form = app.fake.recorded.newChats[0];
  assert.deepEqual(form.accounts.map((a) => [a.where === "", a.folders.map((f) => [f.path, !f.talpy, f.background]), a.places.map((p) => p.place), a.other]), [
    [true, [["/w/app", true, true], ["/w/notes", false, false]], ["talpy", "terminal"], "choose"],
    [false, [], ["talpy", "terminal"], "type"],
  ]);
  assert.equal(form.account, 0);
  // a plan: its own account alone
  const planned = setup({ client: "app", groups: [withFolders()], hostGroups: [work("lab")] });
  await planned.actions.newChat("w", undefined, { slug: "p", title: "Split it", profileDir: ".claude-work", cwd: "/w/app" } as never);
  assert.deepEqual([planned.fake.recorded.newChats[0].accounts.length, planned.fake.recorded.newChats[0].fixed, planned.fake.recorded.newChats[0].plan], [1, true, true]);
  assert.deepEqual(form.accounts.map((a) => a.cliHint), [undefined, undefined], "a claude command on both");
  // no claude command here: no Talpy Chat, no terminal, nothing later; what it brings and where to get it, for hovering
  // the line that says so (the last of off's) and a Start that can't go for it
  const without = setup({ client: "app", groups: [withFolders()], hostGroups: [work("lab")], cli: false });
  await without.actions.newChat();
  const [here, lab] = without.fake.recorded.newChats[0].accounts;
  assert.deepEqual([here.places.map((p) => p.place), here.later, here.off.at(-1), here.cliHint],
    [[], false, "No terminal: there's no claude command on this computer", claudeCommandHint()]);
  assert.match(here.blocked, /^Can't start a chat in a terminal: .* nor in VS Code's Claude Code extension\.$/);
  assert.equal(lab.cliHint, undefined, "lab has one");
});

// What the dialog's answer starts is what VS Code's quick pick starts for the same choice (the app's terminal is the
// desktop's: VS Code's set to it, to compare): Talpy Chat, a folder it doesn't trust (in a terminal), a terminal, a task
// in the background, and the app's Claude Code chat tab
test("the dialog's answer starts what the quick pick's item starts, for each place", async () => {
  const both = async (pick: (items: readonly PickItem[]) => PickItem | undefined, change: Partial<NewChatAnswer>, task?: string) => {
    const vscode = setup({ groups: [withFolders()] });
    vscode.fake.values.set("openIn", "system");
    vscode.fake.answer.pick = pick;
    await vscode.actions.newChat("w", undefined, undefined, task);
    const app = setup({ client: "app", groups: [withFolders()] });
    app.fake.answer.newChat = (form) => answer(form, { task: task ?? "", ...change });
    await app.actions.newChat("w");
    return { vscode, app };
  };
  // Talpy Chat: a tab on the folder, the dialog's model, effort and mode for it alone
  let { vscode, app } = await both(item("talpy", "/w/app"), { place: "talpy" });
  assert.deepEqual(app.opened.map((a) => a.slice(1, 5)), vscode.opened.map((a) => a.slice(1, 5)));
  assert.deepEqual(app.opened[0][1], { path: "/w/app", short: "~/app" });
  assert.deepEqual([vscode.opened[0][5], app.opened[0][5]], [undefined, { model: "opus", effort: "xhigh", mode: "" }]);
  // a folder Claude doesn't trust: a terminal, in both
  ({ vscode, app } = await both(item("terminal", "/w/notes"), { place: "talpy", folder: { kind: "listed", index: 1 } }));
  assert.deepEqual([app.helpers, app.opened], [vscode.helpers, []]);
  assert.deepEqual(app.helpers, [["jump.py", ["--new-chat", ".claude-work", "--cwd", "/w/notes", "--model", "opus", "--effort", "xhigh"]]]);
  // a terminal
  ({ vscode, app } = await both(item("terminal", "/w/app"), { place: "terminal" }));
  assert.deepEqual(app.helpers, vscode.helpers);
  assert.equal(app.helpers.length, 1);
  // a task with no window
  ({ vscode, app } = await both(item("background", "/w/app"), { when: "background" }, "Fix the flaky test"));
  assert.deepEqual(app.helpers, vscode.helpers);
  assert.deepEqual(app.helpers, [["jump.py", ["--new-chat", ".claude-work", "--cwd", "/w/app", "--bg", "--prompt", "Fix the flaky test", "--model", "opus", "--effort", "xhigh"]]]);
  // the app's Claude Code chat tab: VS Code's, in the folder the dialog picked (none asked next)
  const panel = setup({ client: "app", groups: [withFolders()], claudeCode: true });
  panel.fake.answer.newChat = (form) => {
    assert.deepEqual(form.accounts[0].places.map((p) => p.place), ["talpy", "terminal", "panel"]);
    return answer(form, { place: "panel" });
  };
  await panel.actions.newChat("w");
  assert.deepEqual([panel.helpers, panel.fake.recorded.picks.length], [[["jump.py", ["--new-chat", ".claude-work", "--cwd", "/w/app", "--vscode"]]], 0]);
});

// A task for later: the day and the time asked next, as the quick pick's Later… asks them, the folder the dialog's
test("a task for later asks its day and time next, in the dialog's folder", async () => {
  const app = setup({ client: "app", groups: [withFolders()] });
  app.fake.answer.newChat = (form) => answer(form, { task: "Fix the flaky test", when: "schedule" });
  app.fake.answer.pick = (items) => items[1]; // (tomorrow)
  app.fake.answer.input = () => "09:00";
  await app.actions.newChat();
  assert.equal(app.fake.recorded.picks.length, 1, "the day, no folder asked");
  const [script, args] = app.helpers[0];
  assert.deepEqual([script, args.slice(0, 4), args.includes("--scheduled"), args.slice(args.indexOf("--prompt"), args.indexOf("--prompt") + 2)],
    ["jump.py", ["--queue", ".claude-work", "--cwd", "/w/app"], true, ["--prompt", "Fix the flaky test"]]);
  // with no task, nothing starts with no window: refused, said
  const none = setup({ client: "app", groups: [withFolders()] });
  none.fake.answer.newChat = (form) => answer(form, { when: "background" });
  await none.actions.newChat();
  assert.deepEqual([none.helpers, none.errors.length], [[], 1]);
});

// No folder known yet (an SSH host with no project folder): the dialog offers its home folder and a folder of
// your own: chosen in the folder dialog on this computer, typed on a host, where it starts in a terminal there
test("with no folder known, the dialog offers Home and Choose a Folder… (Type a Folder… on a host)", async () => {
  const app = setup({ client: "app", hostGroups: [work("lab")] });
  const forms: NewChatForm[] = [];
  const answers: ((form: NewChatForm) => NewChatAnswer)[] = [];
  app.fake.answer.newChat = (form) => (forms.push(form), answers.shift()?.(form));
  answers.push((form) => answer(form, { place: "terminal", folder: { kind: "chosen", path: "/srv/new" } }));
  await app.actions.newChat("w");
  const here = forms[0].accounts[0];
  assert.deepEqual([here.folders, here.home?.path, here.home?.short, here.other], [[], os.homedir(), "~", "choose"]);
  assert.deepEqual(app.helpers.at(-1), ["jump.py", ["--new-chat", ".claude-work", "--cwd", "/srv/new", "--model", "opus", "--effort", "xhigh"]]);
  // its home folder
  answers.push((form) => answer(form, { place: "terminal", folder: { kind: "home" } }));
  await app.actions.newChat("w");
  assert.deepEqual(app.helpers.at(-1), ["jump.py", ["--new-chat", ".claude-work", "--cwd", os.homedir(), "--model", "opus", "--effort", "xhigh"]]);
  // a folder chosen for Talpy Chat: whether Claude trusts it is asked first, as for the quick pick's Choose a Folder…
  const trusting = setup({ client: "app", answers: [{ path: "/srv/new", short: "/srv/new", trusted: true }] });
  trusting.fake.answer.newChat = (form) => answer(form, { place: "talpy", folder: { kind: "chosen", path: "/srv/new" } });
  await trusting.actions.newChat("w");
  assert.deepEqual(trusting.helpers, [["jump.py", ["--pick-folder", ".claude-work", "--cwd", "/srv/new"]]]);
  assert.deepEqual(trusting.opened[0][1], { path: "/srv/new", short: "/srv/new" });
  // the host's: its home, or a folder typed there; in a terminal there
  answers.push((form) => {
    const lab = form.accounts.findIndex((a) => a.where !== "");
    assert.deepEqual([form.accounts[lab].folders, form.accounts[lab].home?.short, form.accounts[lab].other], [[], "~", "type"]);
    return answer(form, { account: lab, place: "talpy", folder: { kind: "typed", text: "~/proj" } });
  });
  await app.actions.newChat("w", "lab");
  assert.deepEqual(app.helpers.at(-1), ["remote.py", ["--open", "lab", "cd /home/me/proj 2>/dev/null; claude --model opus --effort xhigh"]]);
  answers.push((form) => answer(form, { place: "terminal", folder: { kind: "home" } }));
  await app.actions.newChat("w", "lab");
  assert.deepEqual(app.helpers.at(-1), ["remote.py", ["--open", "lab", "cd /home/me 2>/dev/null; claude --model opus --effort xhigh"]]);
  assert.equal(forms[3].accounts[forms[3].account].where, "on lab", "opened on the host's account");
});

// Cancelled: nothing starts, the task typed is offered again next time; where it opened last time is where the next opens;
// the model, effort and mode picked are this chat's alone; an answer that isn't one it offered starts nothing
test("the dialog keeps a cancelled task and where it opened last; its options are the chat's alone", async () => {
  const app = setup({ client: "app", groups: [withFolders()] });
  const forms: NewChatForm[] = [];
  const answers: ((form: NewChatForm) => NewChatAnswer)[] = [];
  app.fake.answer.newChat = (form) => (forms.push(form), answers.shift()?.(form));
  answers.push((form) => answer(form, { go: false, task: "Fix the flaky test" }));
  await app.actions.newChat();
  assert.deepEqual([app.helpers, app.opened], [[], []]);
  answers.push((form) => answer(form, { task: form.task, place: "terminal", model: "sonnet", effort: "", mode: "plan" }));
  await app.actions.newChat();
  assert.equal(forms[1].task, "Fix the flaky test");
  assert.deepEqual(app.helpers.map(([s, a]) => [s, a.slice(-6)]), [["jump.py", ["--prompt", "Fix the flaky test", "--model", "sonnet", "--permission-mode", "plan"]]]);
  assert.deepEqual(app.fake.recorded.updates, [], "new chats' settings unchanged");
  answers.push((form) => answer(form, { account: 3 }));
  await app.actions.newChat();
  assert.deepEqual([forms[2].task, forms[2].place], ["", "terminal"]);
  assert.equal(app.helpers.length, 1, "nothing more started");
});

// Ultracode, right after Max, is an effort a new chat starts with: claude --effort ultracode (Extra high
// with ultracode on, as Claude Code takes it), on every way one starts: the app's dialog (Talpy Chat, a terminal, a task
// with no window, an SSH host's), VS Code's quick pick (its ⚙ line, then the newChatEffort setting); the setting's
// choices and Plasma's new-chat boxes are the same list
test("Ultracode is an effort after Max, and a new chat starts with claude --effort ultracode wherever it starts", async () => {
  const efforts = NEW_CHAT_EFFORTS.map(([v]) => v);
  assert.deepEqual(efforts, ["low", "medium", "high", "xhigh", "max", "ultracode", ""]);
  const app = setup({ client: "app", groups: [withFolders()], hostGroups: [work("lab")] });
  const forms: NewChatForm[] = [];
  const answers: ((form: NewChatForm) => NewChatAnswer)[] = [];
  app.fake.answer.newChat = (form) => (forms.push(form), answers.shift()?.(form));
  const ultracode = (change: Partial<NewChatAnswer>) => (form: NewChatForm) => answer(form, { effort: "ultracode", ...change });
  // Talpy Chat: its tab starts with it (pane.py --start takes chatOptionArgsOf's)
  answers.push(ultracode({ place: "talpy" }));
  await app.actions.newChat("w");
  assert.deepEqual(forms[0].efforts.map((e) => e.value), efforts);
  assert.ok(forms[0].efforts[5].detail, "it says what it is");
  assert.deepEqual(app.opened[0][5], { model: "opus", effort: "ultracode", mode: "" });
  assert.deepEqual(chatOptionArgsOf(app.opened[0][5] as ChatStartOptions), ["--model", "opus", "--effort", "ultracode"]);
  // a terminal, and a task with no window
  answers.push(ultracode({ place: "terminal" }));
  await app.actions.newChat("w");
  assert.deepEqual(app.helpers.at(-1), ["jump.py", ["--new-chat", ".claude-work", "--cwd", "/w/app", "--model", "opus", "--effort", "ultracode"]]);
  answers.push(ultracode({ task: "Fix it", when: "background" }));
  await app.actions.newChat("w");
  assert.deepEqual(app.helpers.at(-1), ["jump.py", ["--new-chat", ".claude-work", "--cwd", "/w/app", "--bg", "--prompt", "Fix it", "--model", "opus", "--effort", "ultracode"]]);
  // an SSH host's, in a terminal there: with no task, and with one (remote.py --task: the host starts it)
  answers.push(ultracode({ place: "terminal", folder: { kind: "home" } }));
  await app.actions.newChat("w", "lab");
  assert.deepEqual(app.helpers.at(-1), ["remote.py", ["--open", "lab", "cd /home/me 2>/dev/null; claude --model opus --effort ultracode"]]);
  answers.push(ultracode({ place: "terminal", folder: { kind: "home" }, task: "Fix it" }));
  await app.actions.newChat("w", "lab");
  const [script, args] = app.helpers.at(-1)!;
  assert.deepEqual([script, args.slice(0, 2), args.slice(args.indexOf("--model"))], ["remote.py", ["--task", "lab"], ["--model", "opus", "--effort", "ultracode"]]);

  // VS Code: its ⚙ line lists it after Max and keeps it for new chats, and the next one starts with it
  const vscode = setup({ groups: [withFolders()] });
  const listed: (readonly PickItem[])[] = [];
  const value = (v: string) => (items: readonly PickItem[]) => (listed.push(items), items.find((i) => (i as { value?: string }).value === v));
  const steps = [item("options"), value("opus"), value("ultracode"), value(""), item("terminal", "/w/app")];
  vscode.fake.answer.pick = (items) => steps.shift()?.(items);
  await vscode.actions.newChat("w");
  assert.deepEqual(listed[1].map((i) => (i as { value?: string }).value), efforts);
  assert.equal(listed[1][5].detail, ULTRACODE_DETAIL, "it says what it is");
  assert.ok(vscode.fake.recorded.picks.some((p) => p.options?.title === "…Opus and ultracode, in the permission mode…"), "the mode's pick says it as it is");
  assert.equal(vscode.fake.recorded.updates.find((u) => u.key === "newChatEffort")?.value, "ultracode");
  assert.equal(vscode.terminals.runs.at(-1)?.command, "cd /w/app 2>/dev/null; claude --model opus --effort ultracode");

  // the setting offers the same choices, and so do Plasma's new-chat box and its Talpy Chat's ⚙ line
  assert.deepEqual(specOf("newChatEffort")?.enum, efforts);
  for (const qml of ["NewChatOptions.qml", "NewChatBox.qml"]) {
    const text = fs.readFileSync(repoPath("package", "contents", "ui", qml), "utf8");
    assert.ok(text.includes(`values: ${JSON.stringify(efforts).replace(/,/g, ", ")}`), `${qml}'s efforts`);
  }
});

// Another coding agent's chat opens in Talpy Chat alone: never a Claude Code panel or a terminal of Claude's; a window
// without Talpy Chat says why nothing opens
test("an agent's chat opens in Talpy Chat alone, Open in Claude Code too; without Talpy Chat, said why", async () => {
  const agentChat = { key: "acp||acp:gemini|g1", sessionId: "g1", chatId: "g1", profileDir: "acp:gemini", name: "Fix it", cwd: "/w/app", pid: null,
                      state: "idle", kind: "chat" } as unknown as ChatRef;
  const { fake, actions, opened, helpers, terminals, dash } = setup();
  const looked: string[] = [];
  (dash as unknown as { opened(chat: ChatRef): void }).opened = (chat) => void looked.push(chat.key);
  await actions.open(agentChat);
  await actions.openInClaudeCode(agentChat);
  assert.deepEqual(opened.map((o) => [o[0], (o[1] as ChatRef).key, o[2]]), [["open", agentChat.key, "chat"], ["open", agentChat.key, "chat"]]);
  assert.deepEqual([helpers, fake.recorded.external, terminals.runs, terminals.finds], [[], [], [], []], "nothing of Claude's");
  assert.deepEqual(looked, [agentChat.key, agentChat.key], "opened: looked at");
  actions.panes = undefined;
  await actions.open(agentChat);
  assert.deepEqual(fake.recorded.messages.map((m) => m.text), ["This chat opens only in Talpy Chat, which isn't available in this window."]);
  assert.equal(looked.length, 2, "nothing opened: not looked at");
});

// ---------------------------------------------------------------- New chat with another coding agent

// This computer as the agents are looked for on it: gemini (Gemini CLI's own command) in ~/.local/bin, on PATH,
// nothing else (a folder agents get installed in: it starts without being asked about first)
const agentRoot = fs.mkdtempSync(path.join(os.tmpdir(), "talpy-den-new-chat-agents-"));
const GEMINI_BIN = path.join(agentRoot, "home", ".local", "bin", "gemini");
fs.mkdirSync(path.dirname(GEMINI_BIN), { recursive: true });
fs.writeFileSync(GEMINI_BIN, "#!/bin/sh\n", { mode: 0o755 });
const AGENT_ENV = { PATH: path.dirname(GEMINI_BIN), HOME: path.join(agentRoot, "home") };
after(() => fs.rmSync(agentRoot, { recursive: true, force: true }));

const OAUTH: AuthAction = { kind: "agent", methodId: "oauth", label: "Sign in with Google" };
const API_KEY: AuthAction = { kind: "env", methodId: "key", label: "Use an API key", vars: ["GEMINI_API_KEY"] };

// The agents' host as New chat uses it (the actions' agents(), and the one only read once it's made), with what it
// was asked: the chats it started (each answered with its key, "s1" its session), the sign-ins it ran; made: it's
// made already; signedOut: the "machine|agent"s whose agent said it isn't signed in; ways: the ways to sign in it
// offers; refuse: a start's answer (none: started); unsent: why a start's first message wasn't sent. This computer has
// Gemini CLI on PATH
const agentsOf = (actions: Actions, o: { made?: boolean; signedOut?: string[]; ways?: AuthAction[]; refuse?: { ok: false; message: string; signIn?: AuthAction[] }; unsent?: string } = {}) => {
  const started: StartChat[] = [];
  const signIns: string[][] = [];
  let made = o.made ? 1 : 0;
  const acp = {
    start: async (s: StartChat) => (started.push(s), o.refuse ?? { ok: true, key: chatKeyOf(s.machine, s.agent, "s1"), ...(o.unsent ? { unsent: o.unsent } : {}) }),
    chat: (key: string) => {
      const s = started.at(-1)!;
      return { key, machine: s.machine, agent: s.agent, chatId: "s1", state: newChatState("s1", s.cwd, 0), asks: [], queued: [], process: "running", offers: null };
    },
    authState: (m: Machine, agent: string) => ({ signedIn: o.signedOut?.includes(`${machineKey(m)}|${agent}`) ? false : null, label: null }),
    signInActions: () => structuredClone(o.ways ?? []),
    signIn: async (m: Machine, agent: string, a: AuthAction) => (signIns.push([machineKey(m), agent, a.methodId]), { ok: true, message: "" }),
  } as unknown as AcpHost;
  actions.agents = () => (made++, acp);
  actions.agentsIfMade = () => (made ? acp : undefined);
  actions.agentEnv = AGENT_ENV;
  return { started, signIns, made: () => made };
};

// The chats Talpy Chat was asked to open: how, the chat's key, its agent, its machine, the tab
const openedChats = (opened: unknown[][]) => opened.map((o) => [o[0], (o[1] as ChatRef).key, (o[1] as ChatRef).profileDir, (o[1] as ChatRef).host, o[2]]);

const until = async (what: () => boolean, ms = 5000) => {
  const end = Date.now() + ms;
  while (!what()) {
    if (Date.now() > end) throw new Error("timed out");
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
};

// Every machine has answered the dialog's search (its agents, as newChat.ts DialogAgents holds them: none still checked)
const looked = (later: NewChatForms) => !(later as unknown as { search: { busy: boolean } }).search.busy;
// The dialog answered (answer) once looked: the form then, as it shows it
const onceLooked = (answer: (form: NewChatForm) => NewChatAnswer | undefined) => async (_: NewChatForm, later?: NewChatForms) => {
  await until(() => looked(later!));
  return answer(later!.last);
};
const rows = (f: NewChatForm) => f.agents.map((a) => [a.agent, a.machine, a.ready, a.why]);
// (those that can start, or ask for a sign-in: each agent not installed on a machine that answered is listed too)
const startRows = (f: NewChatForm) => rows({ ...f, agents: f.agents.filter((a, i) => !i || a.ready || a.signIn) });
// The account an agent is offered on there, in a form (its entry's place: Claude's is 0; each machine's offers are
// listed as it answers, so another's may come first)
const entryOf = (f: NewChatForm, agent: string, machine: string) => f.agents.findIndex((a) => a.agent === agent && a.machine === machine);

// The n-th pick list New Chat… showed (host.quickPick), once nothing more is on its way (not busy)
const pickList = async (fake: FakeHost, n: number): Promise<FakeQuickPick<PickItem>> => {
  await until(() => fake.recorded.quickPicks.length > n && fake.recorded.quickPicks[n].shown && !fake.recorded.quickPicks[n].busy);
  return fake.recorded.quickPicks[n];
};
const labelled = (qp: FakeQuickPick<PickItem>, label: string) => qp.items.find((i) => i.label === label);
const described = (qp: FakeQuickPick<PickItem>) => qp.items.map((i) => [i.label, i.description ?? ""]);

// The hosts' answers held till let go (setup's hold)
const held = () => {
  let go!: () => void;
  const hold = new Promise<void>((resolve) => (go = resolve));
  return { hold, go: () => go() };
};

// This computer searched as it is, after ms (longer than New Chat… waits for it: Actions.agentFind)
// This computer's look held till let go (held()'s hold), then as it is: always later than New chat's wait for it
const heldHere = (hold: Promise<unknown>): typeof findAgents => async (m, agents, deps) => {
  if (m.kind === "here") await hold;
  return findAgents(m, agents, deps);
};

test("New chat's agents: Claude first, then each offered on the machines where it can start; this computer's answer in, each host's told as it comes", async () => {
  const hosts = held();
  const app = setup({ client: "app", groups: [withFolders()], hostGroups: [work("lab")], answering: ["lab", "box"],
                      which: { lab: { goose: "/opt/tools/bin/goose" }, box: null }, hold: hosts.hold });
  app.fake.values.set("agents", { "*": false, gemini: true, goose: true, nobody: true });
  const acp = agentsOf(app.actions);
  let last: NewChatForm | undefined;
  app.fake.answer.newChat = async (_, later) => {
    hosts.go();
    await until(() => later!.last.agents.length === 5);
    last = later!.last;
    return undefined;
  };
  await app.actions.newChat();
  assert.deepEqual(rows(app.fake.recorded.newChats[0]), [["claude-code", "", true, ""], ["acp:gemini", "", true, ""], ["acp:goose", "", false, "Not installed on this computer"]],
    "as it opens: this computer's answer, no host's waited for; one not installed here, with its ways in");
  assert.deepEqual(rows(last!), [["claude-code", "", true, ""], ["acp:gemini", "", true, ""], ["acp:goose", "", false, "Not installed on this computer"],
    ["acp:gemini", "lab", false, "Not installed on lab"], ["acp:goose", "lab", true, ""]],
    "lab's once it answered, after those listed before; box didn't answer: nothing there");
  assert.deepEqual([last!.agents[0].icon, last!.agents[0].account, last!.agents[1].icon], [null, undefined, null], "(no agent's logo is shipped)");
  assert.deepEqual(last!.agents.map((a) => a.signIn), [false, false, false, false, false]);
  assert.equal(last!.agent, undefined, "it opens on Claude");
  // an agent's machine, as the account list offers it: its folders (Claude's there), Talpy Chat alone, now alone; why
  // not, where it isn't ready
  const [here, lab] = [last!.agents[1].account!, last!.agents[4].account!];
  assert.deepEqual([here.label, here.where, here.folders.map((f) => [f.path, f.talpy, f.background]), here.home?.path, here.other],
    ["This computer", "", [["/w/app", "", false], ["/w/notes", "", false]], os.homedir(), "choose"]);
  assert.deepEqual([here.places.map((p) => p.place), here.later, here.limit, here.blocked, here.needsTask], [["talpy"], false, "", "", ""]);
  assert.deepEqual([lab.label, lab.where, lab.folders, lab.home?.path, lab.homeDir, lab.other, lab.blocked],
    ["lab", "on lab", [], "/home/me", "/home/me", "type", ""]);
  assert.equal(acp.made(), 0, "the agents' host isn't made for it");
});

test("none added: the featured agents found show as New chat first opens, each where it's found; a slow look here fills in later", async () => {
  const hosts = held();
  const app = setup({ client: "app", groups: [withFolders()], hostGroups: [work("lab")], answering: ["lab"], which: { lab: { goose: "/usr/bin/goose" } }, hold: hosts.hold });
  const acp = agentsOf(app.actions);
  let last: NewChatForm | undefined;
  app.fake.answer.newChat = async (_, later) => {
    hosts.go();
    await until(() => startRows(later!.last).length === 3);
    last = later!.last;
    return undefined;
  };
  await app.actions.newChat();
  assert.deepEqual(startRows(app.fake.recorded.newChats[0]), [["claude-code", "", true, ""], ["acp:gemini", "", true, ""]], "the first time: what's here");
  assert.deepEqual(startRows(last!), [["claude-code", "", true, ""], ["acp:gemini", "", true, ""], ["acp:goose", "lab", true, ""]], "lab's, once it answered");
  assert.equal(rows(last!).length, 1 + 9 * 2, "each featured agent on each machine: the others not installed there");
  assert.equal(acp.made(), 0);

  // VS Code: the Agent step the first time, then Claude's steps once it's picked
  const vscode = setup({ groups: [withFolders()] });
  agentsOf(vscode.actions);
  vscode.fake.answer.pick = item("terminal", "/w/app");
  const asking = vscode.actions.newChat();
  const agents = await pickList(vscode.fake, 0);
  assert.deepEqual([agents.options.placeHolder, agents.items.slice(0, 4).map((i) => i.label)], ["New chat with which agent?", ["Claude", "Gemini CLI", "Not installed", "Codex"]]);
  agents.accept(labelled(agents, "Claude"));
  await asking;
  assert.deepEqual([vscode.fake.recorded.picks.map((p) => p.options?.placeHolder), vscode.terminals.runs.length], [["New chat on work in…"], 1], "Claude's chat, as it starts");

  // this computer slower than New chat waits for it: Claude goes ahead (VS Code: no Agent step; the app: Claude
  // alone), and what it finds fills in later (the app: a newer form; VS Code: the next New Chat…)
  const look = held();
  const slow = setup({ groups: [withFolders()] });
  agentsOf(slow.actions);
  slow.actions.agentFind = heldHere(look.hold);
  slow.actions.agentLookMs = 50;
  slow.fake.answer.pick = item("terminal", "/w/app");
  await slow.actions.newChat();
  assert.deepEqual([slow.fake.recorded.quickPicks.length, slow.fake.recorded.picks.map((p) => p.options?.placeHolder)], [0, ["New chat on work in…"]]);
  look.go();
  await until(() => !!foundKept(HERE, [registryAgent("gemini")!])?.length);
  const again = slow.actions.newChat();
  const next = await pickList(slow.fake, 0);
  assert.deepEqual(next.items.slice(0, 3).map((i) => i.label), ["Claude", "Gemini CLI", "Not installed"], "the next time, at once");
  next.hide();
  await again;
  forgetFound();
  const appLook = held();
  const slowApp = setup({ client: "app", groups: [withFolders()] });
  agentsOf(slowApp.actions);
  slowApp.actions.agentFind = heldHere(appLook.hold);
  slowApp.actions.agentLookMs = 50;
  let filled: NewChatForm | undefined;
  slowApp.fake.answer.newChat = async (_, later) => {
    appLook.go();
    await until(() => startRows(later!.last).length === 2);
    filled = later!.last;
    return undefined;
  };
  await slowApp.actions.newChat();
  assert.deepEqual([rows(slowApp.fake.recorded.newChats[0]), startRows(filled!)],
    [[["claude-code", "", true, ""]], [["claude-code", "", true, ""], ["acp:gemini", "", true, ""]]]);
});

test("no Claude account: New chat opens at once all the same, Claude greyed; what's found fills in, it moves there; nothing at all: said", async () => {
  // found here: it opens on it
  const alone = setup({ client: "app", groups: [] });
  agentsOf(alone.actions);
  alone.fake.answer.newChat = () => undefined;
  await alone.actions.newChat();
  const form = alone.fake.recorded.newChats[0];
  assert.deepEqual([alone.fake.recorded.progress, startRows(form), form.agent],
    [[], [["claude-code", "", false, "No Claude Code account found yet"], ["acp:gemini", "", true, ""]], 1]);

  // only lab may have one: no host waited for (Claude's why says it's checked), its answer told; the form names the
  // first that can start. Cancelled on Claude's row (no account to answer for): the task typed is kept all the same
  const hosts = held();
  const lab = setup({ client: "app", groups: [], answering: ["lab"], which: { lab: { gemini: "/opt/gemini/bin/gemini" } }, hold: hosts.hold });
  agentsOf(lab.actions);
  lab.actions.agentEnv = NO_AGENTS;
  let later: NewChatForm | undefined;
  lab.fake.answer.newChat = async (f, forms) => {
    hosts.go();
    await until(() => startRows(forms!.last).length === 2);
    later = forms!.last;
    return answer(f, { go: false, account: 0, task: "Fix it", folder: { kind: "none" } });
  };
  await lab.actions.newChat();
  const first = lab.fake.recorded.newChats[0];
  assert.deepEqual([lab.fake.recorded.progress, startRows(first), first.agent, first.checking, first.taskHint],
    [[], [["claude-code", "", false, "No Claude Code account found yet"]], undefined, "Checking lab for other coding agents…", "What should the agent do? (optional)"]);
  assert.equal(later!.checking, undefined, "one can start: no more said of the check");
  assert.deepEqual([startRows(later!), rows(later!)[later!.agent!]], [[["claude-code", "", false, "No Claude Code account found yet"], ["acp:gemini", "lab", true, ""]],
    ["acp:gemini", "lab", true, ""]]);
  lab.fake.answer.newChat = () => undefined;
  await lab.actions.newChat();
  assert.deepEqual([lab.fake.recorded.newChats[1].task, lab.errors], ["Fix it", []], "the task kept");

  // VS Code: the Agent step at once, Claude in it saying why (picked: said)
  const quick = setup({ groups: [] });
  agentsOf(quick.actions);
  const asking = quick.actions.newChat();
  const step = await pickList(quick.fake, 0);
  assert.deepEqual([described(step).slice(0, 3), step.activeItems.map((i) => i.label)],
    [[["Claude", "no Claude Code account found yet"], ["Gemini CLI", ""], ["Not installed", ""]], ["Gemini CLI"]],
    "the cursor on the agent that can start");
  step.accept(labelled(step, "Claude"));
  await asking;
  assert.deepEqual([quick.errors, quick.fake.recorded.picks], [["No Claude Code account found yet: run `claude` once in a terminal."], []]);

  // nothing found anywhere: each agent offered, with its ways in (the dialog on Claude's why; VS Code's Agent step)
  const nobody = setup({ client: "app", groups: [] });
  nobody.fake.answer.newChat = () => undefined;
  await nobody.actions.newChat();
  const shown = nobody.fake.recorded.newChats[0];
  assert.deepEqual([startRows(shown), shown.agents.length, shown.agents.slice(1).every((a) => !!a.account?.setup), shown.agent, nobody.errors],
    [[["claude-code", "", false, "No Claude Code account found yet"]], 10, true, undefined, []]);
  const none = setup({ groups: [] });
  none.fake.values.set("agents", { "*": false, goose: true });
  const listing = none.actions.newChat();
  const offered = await pickList(none.fake, 0);
  assert.deepEqual(described(offered), [["Claude", "no Claude Code account found yet"], ["Not installed", ""], ["goose", ""]]);
  offered.hide();
  await listing;
  assert.deepEqual(none.errors, []);
  // talpyDen.agents "*": false, none set true: no other agent offered, none looked for
  const empty = setup({ client: "app", groups: [] });
  empty.fake.values.set("agents", { "*": false });
  empty.actions.agentFind = async () => assert.fail("nothing looked for");
  await empty.actions.newChat();
  assert.deepEqual([empty.fake.recorded.newChats, empty.errors],
    [[], ["No Claude Code account found yet: run `claude` once in a terminal. New chat is set to offer no other coding agents (talpyDen.agents)."]]);
});

// No Claude account and no agent installed anywhere: whether the machines answer before New chat shows or after, the
// agents offered are listed on each machine that answered, with their ways in; the dialog stays, the task kept
test("no Claude account, no agent installed anywhere: the same whenever the machines answer, each agent with its ways in", async () => {
  // a host still checked as it opens: Claude's why says so; once it answered, its own ways in there too
  const hosts = held();
  const lab = setup({ client: "app", groups: [], answering: ["lab"], hold: hosts.hold });
  lab.fake.values.set("agents", { "*": false, goose: true });
  const forms: NewChatForm[] = [];
  lab.fake.answer.newChat = async (f, later) => {
    forms.push(f);
    hosts.go();
    await until(() => looked(later!));
    forms.push(later!.last);
    return answer(later!.last, { go: false, account: 0, task: "Fix it", folder: { kind: "none" } });
  };
  await lab.actions.newChat();
  const claudeRow = ["claude-code", "", false, "No Claude Code account found yet"];
  const gooseHere = ["acp:goose", "", false, "Not installed on this computer"];
  assert.deepEqual(forms.map((f) => [rows(f), f.checking, f.over, f.agents.slice(1).map((a) => a.account?.setup?.install)]), [
    [[claudeRow, gooseHere], "Checking lab for other coding agents…", undefined, ["command"]],
    [[claudeRow, gooseHere, ["acp:goose", "lab", false, "Not installed on lab"]], undefined, undefined, ["command", "command"]],
  ]);
  assert.deepEqual(lab.errors, []);
  lab.fake.answer.newChat = () => undefined;
  await lab.actions.newChat();
  assert.equal(lab.fake.recorded.newChats[1].task, "Fix it", "the task kept");

  // this computer answers after New chat waits for it: the dialog says this computer is checked, then lists the
  // agents with their ways in; VS Code's Agent step the same
  const lateLook = held();
  const late = setup({ client: "app", groups: [] });
  late.fake.values.set("agents", { "*": false, goose: true });
  late.actions.agentFind = heldHere(lateLook.hold);
  late.actions.agentLookMs = 50;
  let lateLast: NewChatForm | undefined;
  late.fake.answer.newChat = async (_, later) => {
    lateLook.go();
    await until(() => looked(later!));
    lateLast = later!.last;
    return undefined;
  };
  await late.actions.newChat();
  assert.deepEqual([rows(late.fake.recorded.newChats[0]), late.fake.recorded.newChats[0].checking, rows(lateLast!), late.errors],
    [[claudeRow], "Checking this computer for other coding agents…", [claudeRow, gooseHere], []]);
  const quickLook = held();
  const quick = setup({ groups: [] });
  quick.fake.values.set("agents", { "*": false, goose: true });
  quick.actions.agentFind = heldHere(quickLook.hold);
  quick.actions.agentLookMs = 50;
  const asking = quick.actions.newChat();
  await until(() => !!quick.fake.recorded.quickPicks[0]?.shown);
  const step = quick.fake.recorded.quickPicks[0];
  assert.deepEqual([step.busy, described(step)],
    [true, [["Claude", "no Claude Code account found yet"], ["Checking this computer for other coding agents…", ""]]],
    "Claude's row alone: which machines are still checked, on a line that can't be picked");
  step.accept(step.items[1]);
  assert.equal(step.shown, true);
  quickLook.go();
  await until(() => !step.busy);
  assert.deepEqual(described(step), [["Claude", "no Claude Code account found yet"], ["Not installed", ""], ["goose", ""]]);
  step.hide();
  await asking;
  assert.deepEqual(quick.errors, []);
});

test("with no agent found, New chat opens on Claude as it was, the agents offered listed with their ways in; no Agent step in the quick pick", async () => {
  const app = setup({ client: "app", groups: [withFolders()], hostGroups: [work("lab")], answering: ["lab"] });
  let last: NewChatForm | undefined;
  app.fake.answer.newChat = async (_, later) => {
    await new Promise((resolve) => setTimeout(resolve, 50));
    last = later!.last;
    return undefined;
  };
  await app.actions.newChat();
  const claude = { agent: "claude-code", name: "Claude", icon: null, machine: "", ready: true, signIn: false, why: "" };
  const first = app.fake.recorded.newChats[0];
  assert.deepEqual([first.agents[0], first.agent, last!.agents[0], last!.agent], [claude, undefined, claude, undefined]);
  assert.deepEqual([last!.agents.length, last!.agents.slice(1).every((a) => !a.ready && !!a.account?.setup)], [19, true],
    "each featured agent on each machine, with its ways in");
  const vscode = setup({ groups: [withFolders()] });
  const quick = agentsOf(vscode.actions);
  vscode.actions.agentEnv = NO_AGENTS;
  await vscode.actions.newChat();
  assert.deepEqual([vscode.fake.recorded.quickPicks.length, vscode.fake.recorded.picks.length, vscode.fake.recorded.picks[0].options?.placeHolder],
    [0, 1, "New chat on work in…"]);
  assert.equal(quick.made(), 0);
});

test("Start with an agent: its host starts the chat there, in the folder picked, with the task; Talpy Chat opens on it", async () => {
  const app = setup({ client: "app", groups: [withFolders()], hostGroups: [work("lab")], answering: ["lab"], which: { lab: { gemini: "/opt/gemini/bin/gemini" } } });
  app.fake.values.set("agents", { "*": false, gemini: true });
  const acp = agentsOf(app.actions);
  const forms: NewChatForm[] = [];
  const answers: ((form: NewChatForm) => NewChatAnswer)[] = [];
  app.fake.answer.newChat = onceLooked((form) => (forms.push(form), answers.shift()?.(form)));
  answers.push((form) => answer(form, { agent: "acp:gemini", account: entryOf(form, "acp:gemini", ""), task: "Fix the flaky test", folder: { kind: "listed", index: 1 } }));
  await app.actions.newChat();
  assert.deepEqual(acp.started.map((s) => [s.machine, s.agent, s.cwd, s.launch.kind, s.launch.argv, s.text]),
    [[{ kind: "here" }, "acp:gemini", "/w/notes", "own", [GEMINI_BIN, "--acp"], "Fix the flaky test"]]);
  assert.deepEqual(app.fake.recorded.progress, [{ where: "window", title: "Starting Gemini CLI…" }]);
  assert.deepEqual(openedChats(app.opened), [["open", "acp||acp:gemini|s1", "acp:gemini", undefined, "chat"]]);
  assert.deepEqual([app.helpers, app.fake.recorded.updates, app.errors], [[], [], []], "nothing of Claude's, nothing kept for Claude's next chat");
  // a folder chosen, no task: it starts with none; the task typed and started isn't offered again
  answers.push((form) => answer(form, { agent: "acp:gemini", account: entryOf(form, "acp:gemini", ""), folder: { kind: "chosen", path: "/srv/new" } }));
  await app.actions.newChat();
  assert.deepEqual([forms[1].task, acp.started[1].cwd, acp.started[1].text], ["", "/srv/new", undefined]);
  // on lab, where it's found: a folder typed there, its home known from Claude's account there; each machine's row
  // says the command it starts with (this computer's first, whichever answered first)
  assert.deepEqual(forms[1].agents.map((a) => [a.machine, a.ready, a.command ?? ""]),
    [["", true, ""], ["", true, GEMINI_BIN], ["lab", true, "/opt/gemini/bin/gemini"]]);
  // found outside the agents' folders, it may be another program: asked about first; declined, nothing starts
  const onLab = (form: NewChatForm) => answer(form, { agent: "acp:gemini", account: entryOf(form, "acp:gemini", "lab"), folder: { kind: "typed", text: "~/proj" } });
  const asked: string[] = [];
  app.fake.answer.message = (text) => void asked.push(text);
  answers.push(onLab);
  await app.actions.newChat();
  const question = "Start Gemini CLI with /opt/gemini/bin/gemini on lab?";
  assert.deepEqual([acp.started.length, asked, app.fake.recorded.messages.at(-1)?.options?.detail],
    [2, [question], "It isn't in a folder coding agents are installed in. Start it only if it's Gemini CLI. Talpy Den doesn't ask again for this command."]);
  app.fake.answer.message = (text) => (asked.push(text), "Start");
  answers.push(onLab);
  await app.actions.newChat();
  assert.deepEqual([acp.started[2].machine, acp.started[2].cwd, acp.started[2].launch.argv], [{ kind: "remote", ident: "lab" }, "/home/me/proj", ["/opt/gemini/bin/gemini", "--acp"]]);
  assert.deepEqual(openedChats(app.opened)[2], ["open", "acp|lab|acp:gemini|s1", "acp:gemini", "lab", "chat"]);
  // the yes kept for that path: not asked again
  answers.push(onLab);
  await app.actions.newChat();
  assert.deepEqual([acp.started.length, asked.length], [4, 2]);
  assert.equal(acp.made(), 4, "made as each starts");
});

test("Start with an agent whose first message isn't sent: the chat opens, the task kept for the next New chat, saying why", async () => {
  const app = setup({ client: "app", groups: [withFolders()] });
  app.fake.values.set("agents", { "*": false, gemini: true });
  agentsOf(app.actions, { unsent: "Gemini CLI didn't answer." });
  const forms: NewChatForm[] = [];
  const answers: ((form: NewChatForm) => NewChatAnswer)[] = [];
  app.fake.answer.newChat = onceLooked((form) => (forms.push(form), answers.shift()?.(form)));
  answers.push((form) => answer(form, { agent: "acp:gemini", account: entryOf(form, "acp:gemini", ""), task: "Fix the flaky test", folder: { kind: "listed", index: 1 } }));
  await app.actions.newChat();
  assert.deepEqual(openedChats(app.opened), [["open", "acp||acp:gemini|s1", "acp:gemini", undefined, "chat"]]);
  assert.deepEqual(app.errors, ["Your message wasn't sent. Gemini CLI didn't answer. It's kept for the next New chat."]);
  await app.actions.newChat();
  assert.equal(forms[1].task, "Fix the flaky test");
});

// The app and a VS Code window may share one core (one agents' host), each with its own talpyDen.modelServers: a model
// server's chat starts with the servers of the window it's started from, as that window offered it. OpenCode found
// outside the agents' folders is asked about first, as OpenCode
test("New chat with a model server: two windows sharing the agents' host, each starting with its own servers", async () => {
  const home = path.join(agentRoot, "servers-home");
  const tools = path.join(agentRoot, "servers-tools");
  fs.mkdirSync(tools, { recursive: true });
  fs.writeFileSync(path.join(tools, "opencode"), "#!/bin/sh\n", { mode: 0o755 });
  const a = "https://a.example.org/v1";
  const b = "https://b.example.org/v1";
  const { serverAgentId } = await import("../src/agents/acp/opencode");
  const { serverId } = await import("../src/agents/acp/servers");
  const app = setup({ client: "app", groups: [withFolders()] });
  const other = setup({ client: "app", groups: [withFolders()] });
  const acp = agentsOf(app.actions);
  other.actions.agents = app.actions.agents;
  other.actions.agentsIfMade = app.actions.agentsIfMade;
  for (const [w, server] of [[app, { name: "Mine", url: a }], [other, { name: "Theirs", url: b }]] as const) {
    w.fake.values.set("agents", { "*": false });
    w.fake.values.set("modelServers", [server]);
    w.actions.agentEnv = { PATH: tools, HOME: home };
  }
  const start = (w: typeof app, url: string) => {
    const agent = serverAgentId(serverId(url));
    w.fake.answer.newChat = onceLooked((form) => {
      assert.deepEqual(form.agents.filter((x) => x.agent !== "claude-code").map((x) => x.name), [url === a ? "Mine (OpenCode)" : "Theirs (OpenCode)"], "this window's alone");
      return answer(form, { agent, account: entryOf(form, agent, ""), folder: { kind: "listed", index: 1 } });
    });
  };
  const asked: string[] = [];
  app.fake.answer.message = (text) => (asked.push(text), "Start");
  start(app, a);
  await app.actions.newChat();
  start(other, b);
  await other.actions.newChat();
  assert.deepEqual(acp.started.map((x) => [x.agent, x.servers]), [
    [serverAgentId(serverId(a)), [{ id: serverId(a), name: "Mine", url: a }]],
    [serverAgentId(serverId(b)), [{ id: serverId(b), name: "Theirs", url: b }]],
  ]);
  assert.deepEqual([asked, app.fake.recorded.messages.at(-1)?.options?.detail], [[`Start Mine (OpenCode) with ${path.join(tools, "opencode")}?`],
    "It isn't in a folder coding agents are installed in. Start it only if it's OpenCode. Talpy Den doesn't ask again for this command."]);
});

// A model server at an address on this computer is that host's own address there: VS Code's where list shows it under
// the host, why it can't start there, on a line that can't be picked
test("VS Code's New Chat…: a model server on this computer is listed on a host with OpenCode, dimmed, why on a line of its own", async () => {
  const tools = path.join(agentRoot, "local-server-tools");
  fs.mkdirSync(tools, { recursive: true });
  fs.writeFileSync(path.join(tools, "opencode"), "#!/bin/sh\n", { mode: 0o755 });
  const url = "http://127.0.0.1:4000/v1";
  const vscode = setup({ groups: [withFolders()], hostGroups: [work("lab")], answering: ["lab"], which: { lab: { opencode: "/usr/bin/opencode" } } });
  vscode.fake.values.set("agents", { "*": false, opencode: true });
  vscode.fake.values.set("modelServers", [{ name: "Proxy", url }]);
  agentsOf(vscode.actions);
  vscode.actions.agentEnv = { PATH: tools, HOME: path.join(agentRoot, "empty-home") };
  const asking = vscode.actions.newChat();
  const agents = await pickList(vscode.fake, 0);
  await until(() => !agents.busy && described(agents).some(([l]) => l === "Proxy (OpenCode)"));
  agents.accept(labelled(agents, "Proxy (OpenCode)"));
  const where = await pickList(vscode.fake, 1);
  await until(() => !where.busy);
  const lines = where.items.map((i) => [i.label, !!i.separator]);
  assert.deepEqual(lines.slice(lines.findIndex(([l]) => l === "lab")), [["lab", true], ["Its address is on this computer.", false]]);
  where.accept(labelled(where, "Its address is on this computer."));
  assert.equal(where.shown, true, "it can't be picked");
  where.hide();
  await asking;
});

// An agent not installed starts all the same with your own command (this computer's), or through npx once you allowed
// its launch and npx is found there: ready in New chat, started that way
test("New chat: an agent with your own command, or with its npx launch allowed and npx found, is ready", async () => {
  const runners = path.join(agentRoot, "runners");
  fs.mkdirSync(runners, { recursive: true });
  fs.writeFileSync(path.join(runners, "npx"), "#!/bin/sh\n", { mode: 0o755 });
  const app = setup({ client: "app", groups: [withFolders()] });
  app.fake.values.set("agents", { "*": false, gemini: true, goose: true });
  app.fake.values.set("agentCommands", { goose: ["/opt/goose/goose-acp", "acp"] });
  const acp = agentsOf(app.actions);
  app.actions.agentEnv = { PATH: runners, HOME: path.join(agentRoot, "empty-home") };
  app.actions.agentStateDir = fs.mkdtempSync(path.join(os.tmpdir(), "talpy-den-test-state-"));
  after(() => fs.rmSync(app.actions.agentStateDir!, { recursive: true, force: true }));
  const forms: NewChatForm[] = [];
  const answers: ((form: NewChatForm) => NewChatAnswer | undefined)[] = [() => undefined];
  app.fake.answer.newChat = onceLooked((form) => (forms.push(form), answers.shift()?.(form)));
  await app.actions.newChat();
  const npx = "npx -y @google/gemini-cli@0.73.0 --acp";
  assert.deepEqual(forms[0].agents.map((a) => [a.agent, a.ready, a.why, a.command ?? "", a.account?.setup?.runner]), [
    ["claude-code", true, "", "", undefined], ["acp:gemini", false, "Not installed on this computer", "", "npx"], ["acp:goose", true, "", "/opt/goose/goose-acp acp", undefined],
  ], "npx found, its launch not allowed: not installed, Run with npx offered");
  new Consent(path.join(app.actions.agentStateDir!, CONSENT_FILE)).allow("gemini", registryAgent("gemini")!.version, "npx", []);
  answers.push((form) => answer(form, { agent: "acp:gemini", account: 1, folder: { kind: "listed", index: 0 } }),
               (form) => answer(form, { agent: "acp:goose", account: 2, folder: { kind: "listed", index: 0 } }));
  await app.actions.newChat();
  await app.actions.newChat();
  assert.deepEqual(forms[1].agents.map((a) => [a.agent, a.ready, a.command ?? ""]),
    [["claude-code", true, ""], ["acp:gemini", true, npx], ["acp:goose", true, "/opt/goose/goose-acp acp"]]);
  assert.deepEqual(acp.started.map((s) => [s.agent, s.launch.kind, s.launch.argv]), [
    ["acp:gemini", "npx", ["npx", "-y", "@google/gemini-cli@0.73.0", "--acp"]],
    ["acp:goose", "custom", ["/opt/goose/goose-acp", "acp"]],
  ]);
  assert.deepEqual(app.fake.recorded.messages, [], "neither asked about: your own command, a launch you allowed");
});

test("an agent offers Talpy Chat alone, and now alone; an answer it didn't offer starts nothing; one that can't start now, said why", async () => {
  const app = setup({ client: "app", groups: [withFolders()] });
  app.fake.values.set("agents", { "*": false, gemini: true, goose: true });
  const acp = agentsOf(app.actions);
  const changes: Partial<NewChatAnswer>[] = [
    { place: "terminal" }, { when: "background" }, { when: "schedule" }, { agent: "acp:goose" }, { agent: "claude-code" as never },
    { signIn: true, go: false }, // (no sign-in it asked for)
    { folder: { kind: "typed", text: "~/x" } }, // (this computer's: chosen, not typed)
  ];
  let form: NewChatForm | undefined;
  app.fake.answer.newChat = onceLooked((f) => ((form = f), answer(f, { agent: "acp:gemini", account: 1, ...changes.shift() })));
  for (let i = changes.length; i > 0; i--) await app.actions.newChat();
  assert.deepEqual([acp.started, app.opened, app.helpers, app.errors, app.fake.recorded.messages], [[], [], [], [], []], "nothing started, nothing said");
  const ok = answer(form!, { agent: "acp:gemini", account: 1 });
  assert.deepEqual(answerOf(ok, form!), ok);
  assert.equal("agent" in answerOf({ ...ok, agent: undefined, account: 0 }, form!)!, false, "without one: Claude's, on its account");
  // not installed here: listed with its ways in, so an answer that starts it starts nothing, and why is said
  app.fake.answer.newChat = onceLooked((f) => ((form = f), answer(f, { agent: "acp:goose", account: 2 })));
  await app.actions.newChat();
  assert.deepEqual([form!.agents.map((a) => a.agent), acp.started, app.errors, app.fake.recorded.messages.map((m) => m.text)],
    [["claude-code", "acp:gemini", "acp:goose"], [], [], ["goose isn't installed on this computer."]]);
  // its group's + on a machine still checked: listed there as it opens, but it can't start yet: its answer starts nothing
  const hosts = held();
  const early = setup({ client: "app", groups: [withFolders()], hostGroups: [work("lab"), geminiOn("lab")], answering: ["lab"],
                        which: { lab: { gemini: "/opt/gemini/bin/gemini" } }, hold: hosts.hold });
  early.fake.values.set("agents", { "*": false, gemini: true });
  const e = agentsOf(early.actions);
  early.fake.answer.newChat = (f) => answer(f, { agent: "acp:gemini", account: entryOf(f, "acp:gemini", "lab") });
  await early.actions.newChat("acp:gemini@lab", "lab");
  hosts.go();
  const opened = early.fake.recorded.newChats[0];
  assert.deepEqual([rows(opened)[entryOf(opened, "acp:gemini", "lab")], e.started, early.fake.recorded.messages.map((m) => m.text)],
    [["acp:gemini", "lab", false, "Checking lab…"], [], ["Gemini CLI can't start on lab yet: lab hasn't answered."]]);
  // ready as it was picked, asking for a sign-in by the time it's answered: said, with its Sign In…
  const lateHosts = held();
  const late = setup({ client: "app", groups: [withFolders()], hostGroups: [work("lab")], answering: ["lab"], hold: lateHosts.hold });
  late.fake.values.set("agents", { "*": false, gemini: true });
  const signedOut: string[] = [];
  const l = agentsOf(late.actions, { made: true, signedOut, ways: [OAUTH] });
  late.fake.answer.message = () => "Sign In…";
  late.fake.answer.newChat = async (f, later) => {
    signedOut.push("|acp:gemini");
    lateHosts.go();
    await until(() => later!.last.agents[1].signIn);
    return answer(f, { agent: "acp:gemini", account: 1 });
  };
  await late.actions.newChat();
  assert.deepEqual([late.fake.recorded.newChats[0].agents[1].ready, late.fake.recorded.messages.map((m) => [m.level, m.text, m.actions])],
    [true, [["info", "Sign in to Gemini CLI first.", ["Sign In…"]]]]);
  assert.deepEqual([l.signIns, l.started], [[["", "acp:gemini", "oauth"]], []]);
});

test("an agent that wants a sign-in: its Sign In… runs one of its ways; a start it refuses for one offers it too", async () => {
  const app = setup({ client: "app", groups: [withFolders()] });
  app.fake.values.set("agents", { "*": false, gemini: true });
  const acp = agentsOf(app.actions, { made: true, signedOut: ["|acp:gemini"], ways: [OAUTH, API_KEY] });
  let form: NewChatForm | undefined;
  app.fake.answer.newChat = onceLooked((f) => ((form = f), answer(f, { go: false, signIn: true, agent: "acp:gemini", account: 1, task: "Fix it" })));
  app.fake.answer.pick = (items) => items[0];
  await app.actions.newChat();
  assert.deepEqual([form!.agents[1].ready, form!.agents[1].why, form!.agents[1].account?.blocked], [false, "Sign in first", "Sign in first"]);
  assert.deepEqual(app.fake.recorded.picks.map((p) => [p.options?.title, p.items.map((i) => i.label)]), [["Sign in to Gemini CLI", ["Sign in with Google", "Use an API key"]]]);
  assert.deepEqual([acp.signIns, acp.started, app.infos], [[["", "acp:gemini", "oauth"]], [], ["Signed in to Gemini CLI."]]);
  app.fake.answer.newChat = (f) => ((form = f), undefined);
  await app.actions.newChat();
  assert.equal(form!.task, "Fix it", "the task kept for next time");

  // not known to need one till it starts: its start says so, with its ways (one: no list), and Sign In… runs it
  const refused = setup({ client: "app", groups: [withFolders()] });
  refused.fake.values.set("agents", { "*": false, gemini: true });
  const r = agentsOf(refused.actions, { refuse: { ok: false, message: "Sign in to Gemini CLI first.", signIn: [OAUTH] }, ways: [OAUTH] });
  refused.fake.answer.newChat = onceLooked((f) => answer(f, { agent: "acp:gemini", account: 1 }));
  refused.fake.answer.message = () => "Sign In…";
  await refused.actions.newChat();
  assert.deepEqual(refused.fake.recorded.messages.map((m) => [m.level, m.text, m.actions]), [["warning", "Sign in to Gemini CLI first.", ["Sign In…"]]]);
  assert.deepEqual([r.signIns, refused.fake.recorded.picks, refused.opened], [[["", "acp:gemini", "oauth"]], [], []]);

  // any other failure: said, never logged with the agent's words
  const failed = setup({ client: "app", groups: [withFolders()] });
  failed.fake.values.set("agents", { "*": false, gemini: true });
  agentsOf(failed.actions, { refuse: { ok: false, message: "Gemini CLI couldn't start a chat: quota of me@example.com" } });
  failed.fake.answer.newChat = onceLooked((f) => answer(f, { agent: "acp:gemini", account: 1 }));
  await failed.actions.newChat();
  assert.deepEqual([failed.errors, failed.opened], [["Gemini CLI couldn't start a chat: quota of me@example.com"], []]);
  assert.ok(!failed.fake.recorded.logs.some((l) => l.includes("example.com")), "not in the log");
});

test("VS Code's New Chat… asks the agent first once there's one, then where, both filled in as the hosts answer", async () => {
  const hosts = held();
  const vscode = setup({ groups: [withFolders()], hostGroups: [work("lab")], answering: ["lab"], which: { lab: { goose: "/opt/tools/bin/goose" } }, hold: hosts.hold });
  vscode.fake.values.set("agents", { "*": false, gemini: true, goose: true });
  const acp = agentsOf(vscode.actions);
  const asking = vscode.actions.newChat();
  await until(() => vscode.fake.recorded.quickPicks[0]?.shown);
  const at = vscode.fake.recorded.quickPicks[0];
  assert.deepEqual([at.busy, described(at)], [true, [["Claude", ""], ["Gemini CLI", ""], ["goose", "checking…"]]], "this computer's answer in, lab's to come");
  hosts.go();
  const agents = await pickList(vscode.fake, 0);
  assert.deepEqual([agents.options.placeHolder, described(agents)],
    ["New chat with which agent?", [["Claude", ""], ["Gemini CLI", ""], ["goose", ""]]], "goose, found on lab");
  agents.accept(labelled(agents, "Gemini CLI"));
  const where = await pickList(vscode.fake, 1);
  assert.deepEqual([where.options.placeHolder, where.items.map((i) => [i.label, i.description ?? "", !!i.separator])], ["New chat with Gemini CLI in…", [
    ["$(sparkle) Start with a Task…", "say what it should do: it starts right away", false],
    ["This computer", "", true],
    ["$(folder) ~/app", "", false],
    ["$(folder) ~/notes", "", false],
    ["$(folder-opened) Choose a Folder…", "", false],
    [`$(terminal) ${GEMINI_BIN}`, "starts with this command", false],
    ["lab", "", true],
    ["Gemini CLI isn't installed on lab.", "", false],
    ["$(terminal) Install…", "Opens a terminal with its maker's install command, which runs when you press Enter.", false],
    ["$(refresh) Check Again", "", false],
  ]]);
  where.accept(labelled(where, `$(terminal) ${GEMINI_BIN}`));
  assert.equal(where.shown, true, "the command's line can't be picked");
  where.accept(labelled(where, "$(folder) ~/app"));
  await asking;
  assert.deepEqual(acp.started.map((s) => [s.machine, s.agent, s.cwd, s.text]), [[{ kind: "here" }, "acp:gemini", "/w/app", undefined]]);
  assert.deepEqual(openedChats(vscode.opened), [["open", "acp||acp:gemini|s1", "acp:gemini", undefined, "chat"]]);
  assert.deepEqual([vscode.fake.recorded.picks, vscode.fake.recorded.progress], [[], [{ where: "window", title: "Starting Gemini CLI…" }]],
    "nothing of Claude's asked, nothing waited for but its start");

  // with a task first; then a folder chosen
  const tasked = setup({ groups: [withFolders()] });
  tasked.fake.values.set("agents", { "*": false, gemini: true });
  const t = agentsOf(tasked.actions);
  tasked.fake.answer.input = () => "Fix the flaky test";
  tasked.fake.answer.choose = () => ["/srv/new"];
  const withTask = tasked.actions.newChat();
  const first = await pickList(tasked.fake, 0);
  first.accept(labelled(first, "Gemini CLI"));
  const where1 = await pickList(tasked.fake, 1);
  where1.accept(where1.items[0]);
  const where2 = await pickList(tasked.fake, 2);
  assert.equal(where2.items.some((i) => i.label.includes("Start with a Task")), false, "asked once");
  where2.accept(labelled(where2, "$(folder-opened) Choose a Folder…"));
  await withTask;
  assert.deepEqual(tasked.fake.recorded.inputs.map((i) => [i.title, i.prompt]), [["New chat with Gemini CLI", "What should Gemini CLI do? The chat starts with it."]]);
  assert.deepEqual(t.started.map((s) => [s.cwd, s.text]), [["/srv/new", "Fix the flaky test"]]);

  // Claude picked: its own steps, as before
  const claude = setup({ groups: [withFolders()] });
  claude.fake.values.set("agents", { "*": false, gemini: true });
  agentsOf(claude.actions);
  claude.fake.answer.pick = item("terminal", "/w/app");
  const toClaude = claude.actions.newChat();
  const pickClaude = await pickList(claude.fake, 0);
  pickClaude.accept(labelled(pickClaude, "Claude"));
  await toClaude;
  assert.equal(claude.fake.recorded.picks[0].options?.placeHolder, "New chat on work in…");
  assert.equal(claude.terminals.runs.at(-1)?.command, "cd /w/app 2>/dev/null; claude --model opus --effort xhigh");
});

test("VS Code's quick pick: none that can start, no Agent step; Sign In… where one wants it; one gone meanwhile, its ways in", async () => {
  // goose, installed nowhere (box didn't answer): none can start, so no Agent step: Claude's steps as they are
  const missing = setup({ groups: [withFolders()], answering: ["box"], which: { box: null } });
  missing.fake.values.set("agents", { "*": false, goose: true });
  const g = agentsOf(missing.actions);
  await missing.actions.newChat();
  assert.deepEqual([missing.fake.recorded.quickPicks.length, missing.fake.recorded.picks.map((p) => p.options?.placeHolder), missing.fake.recorded.messages, g.started, missing.errors],
    [0, ["New chat on work in…"], [], [], []]);

  // signed out here, nowhere else: Sign in first, and its Sign In… runs its way
  const out = setup({ groups: [withFolders()] });
  out.fake.values.set("agents", { "*": false, gemini: true });
  const o = agentsOf(out.actions, { made: true, signedOut: ["|acp:gemini"], ways: [OAUTH] });
  out.fake.answer.message = () => "Sign In…";
  const signing = out.actions.newChat();
  const outAgents = await pickList(out.fake, 0);
  assert.deepEqual(described(outAgents), [["Claude", ""], ["Gemini CLI", "sign in first"]]);
  outAgents.accept(labelled(outAgents, "Gemini CLI"));
  await signing;
  assert.deepEqual(out.fake.recorded.messages.map((m) => [m.level, m.text, m.actions]), [["info", "Sign in to Gemini CLI first.", ["Sign In…"]]]);
  assert.deepEqual([o.signIns, out.fake.recorded.quickPicks.length], [[["", "acp:gemini", "oauth"]], 1]);

  // signed out here, ready on lab: the list has lab's folders, and here a Sign In…
  const both = setup({ groups: [withFolders()], hostGroups: [work("lab")], answering: ["lab"], which: { lab: { gemini: "/opt/gemini/bin/gemini" } } });
  both.fake.values.set("agents", { "*": false, gemini: true });
  const b = agentsOf(both.actions, { made: true, signedOut: ["|acp:gemini"], ways: [OAUTH] });
  const picking = both.actions.newChat();
  const bothAgents = await pickList(both.fake, 0);
  bothAgents.accept(labelled(bothAgents, "Gemini CLI"));
  const where = await pickList(both.fake, 1);
  assert.deepEqual(where.items.map((i) => i.label), [
    "$(sparkle) Start with a Task…", "This computer", "$(sign-in) Sign In to Gemini CLI…", `$(terminal) ${GEMINI_BIN}`,
    "lab", "$(home) Home (~)", "$(edit) Type a Folder…", "$(terminal) /opt/gemini/bin/gemini",
  ]);
  where.accept(labelled(where, "$(sign-in) Sign In to Gemini CLI…"));
  await picking;
  assert.deepEqual([b.signIns, b.started], [[["", "acp:gemini", "oauth"]], []]);

  // ready here as last found, not installed by this answer: the list it was in shows its ways in instead
  const gone = held();
  const kept = setup({ groups: [withFolders()] });
  kept.fake.values.set("agents", { "*": false, gemini: true });
  const k = agentsOf(kept.actions);
  await findAgents(HERE, [registryAgent("gemini")!], { env: AGENT_ENV, backendJson: async () => null });
  kept.actions.agentFind = async () => (await gone.hold, []);
  kept.actions.agentLookMs = 50;
  const listing = kept.actions.newChat();
  await until(() => !!kept.fake.recorded.quickPicks[0]?.shown);
  const keptAgents = kept.fake.recorded.quickPicks[0];
  assert.deepEqual(described(keptAgents), [["Claude", ""], ["Gemini CLI", ""]], "as last found");
  keptAgents.accept(labelled(keptAgents, "Gemini CLI"));
  await until(() => !!kept.fake.recorded.quickPicks[1]?.shown);
  const keptWhere = kept.fake.recorded.quickPicks[1];
  assert.equal(labelled(keptWhere, "$(folder) ~/app")?.label, "$(folder) ~/app");
  gone.go();
  await until(() => !!labelled(keptWhere, "$(terminal) Install…"));
  assert.deepEqual([keptWhere.shown, labelled(keptWhere, "Gemini CLI isn't installed on this computer.")?.label, labelled(keptWhere, "$(folder) ~/app")],
    [true, "Gemini CLI isn't installed on this computer.", undefined]);
  keptWhere.hide();
  await listing;
  assert.deepEqual([kept.fake.recorded.messages, k.started], [[], []]);
});

// An agent's group as the dashboard lists it on a machine (its id: the agent and the machine)
const geminiOn = (host: string) => ({ ...work(host || undefined), id: `acp:gemini@${host}`, agent: "acp:gemini", name: "Gemini CLI" }) as unknown as Group;

// New Chat…'s agent code (agents/newChat.ts, loaded as first used) that can't be loaded or made: said, once a New
// Chat… needs it, and Claude's New Chat… goes on without the other agents; never a click that does nothing (a
// rejection nothing waits for). An agent's + on a group the dashboard doesn't show: nothing, its code never loaded
test("New chat's agent code that can't be loaded: said; an agent's + goes no further, Claude's New chat goes on", async () => {
  const broken = () => {
    throw new Error("Cannot find module './agents/newChat'");
  };
  const { actions, errors, fake } = setup({ groups: [withFolders()], hostGroups: [geminiOn("lab")], answering: ["lab"] });
  actions.agentChatsCode = broken;
  await actions.newChat("acp:gemini@lab", "lab");
  assert.deepEqual([errors, fake.recorded.quickPicks.length], [[AGENTS_FAILED], 0]);
  await actions.newChat();
  assert.deepEqual([errors, fake.recorded.picks.length], [[AGENTS_FAILED, AGENTS_FAILED], 1], "Claude's list, as with no agent");
  const app = setup({ client: "app", groups: [withFolders()] });
  app.actions.agentChatsCode = broken;
  app.fake.answer.newChat = () => undefined;
  await app.actions.newChat();
  assert.deepEqual([app.errors, app.fake.recorded.newChats[0].agents.map((a) => a.agent)], [[AGENTS_FAILED], [CLAUDE_CODE.id]]);
  assert.equal(AGENTS_FAILED, "Other coding agents couldn't be loaded here.", "Claude's New chat goes on: the others' alone");
  // no Claude account either: 1.32.0's why, never a dialog with nothing to start
  const none = setup({ client: "app", groups: [] });
  none.actions.agentChatsCode = broken;
  none.fake.answer.newChat = () => undefined;
  await none.actions.newChat();
  assert.deepEqual([none.errors, none.fake.recorded.newChats.length], [[AGENTS_FAILED, NO_ACCOUNT], 0]);
  // an agent's group's + there: that agent's why alone, in both (never Claude's, said over it)
  for (const client of ["app", "vscode"] as const) {
    const plus = setup({ client, groups: [], hostGroups: [geminiOn("lab")], answering: ["lab"] });
    plus.actions.agentChatsCode = broken;
    plus.fake.answer.newChat = () => undefined;
    await plus.actions.newChat("acp:gemini@lab", "lab");
    assert.deepEqual([plus.errors, plus.fake.recorded.newChats.length, plus.fake.recorded.quickPicks.length], [[AGENTS_FAILED], 0, 0], client);
    // a group the dashboard doesn't show (another host's, a host never added): nothing said, nothing opened or loaded
    const unshown = setup({ client, groups: [withFolders()], hostGroups: [geminiOn("lab")], answering: ["lab"] });
    let loads = 0;
    unshown.actions.agentChatsCode = () => (loads++, broken());
    unshown.fake.answer.newChat = () => undefined;
    await unshown.actions.newChat("acp:gemini@box", "box");
    await unshown.actions.newChat("acp:gemini@user@evil.example", "user@evil.example");
    assert.deepEqual([unshown.errors, unshown.fake.recorded.newChats.length, unshown.fake.recorded.quickPicks.length, loads], [[], 0, 0, 0], client);
    // the agents' file of another build (Talpy Den updated as this core ran): what to do, in this window's words
    const updated = setup({ client, groups: [withFolders()] });
    updated.actions.agentChatsCode = () => {
      throw Object.assign(new Error("talpy-den-core-agents.js is of another build"), { code: OTHER_BUILD });
    };
    updated.fake.answer.newChat = () => undefined;
    await updated.actions.newChat();
    assert.deepEqual(updated.errors, [client === "app" ? AGENTS_UPDATED : AGENTS_UPDATED_VS_CODE], client);
  }
  // (a VS Code window that runs the core itself: its own agents' file, which a reload reads again)
  const own = setup({ client: "vscode", groups: [withFolders()] });
  own.actions.ownCore = true;
  own.actions.agentChatsCode = () => {
    throw Object.assign(new Error("extension-agents.js is of another build"), { code: OTHER_BUILD });
  };
  own.fake.answer.newChat = () => undefined;
  await own.actions.newChat();
  assert.deepEqual(own.errors, [AGENTS_UPDATED_WINDOW]);
  assert.deepEqual([AGENTS_UPDATED, AGENTS_UPDATED_VS_CODE], ["Talpy Den was updated. Quit and reopen it to use other coding agents.",
    "Talpy Den was updated. Quit and reopen the Talpy Den app to use other coding agents here."]);
});

// A page names the group and the machine of an agent's +: taken only where the dashboard shows that agent's group, on
// this computer or a host or container whose last check answered; any other machine is never searched or asked
test("an agent's group's + from a page: only a group the dashboard shows, on a machine it lists; no other is searched", async () => {
  for (const client of ["vscode", "app"] as const) {
    const searched: string[] = [];
    const waited: string[] = [];
    const s = setup({ client, groups: [withFolders(), geminiOn("")], hostGroups: [work("lab"), geminiOn("lab")], answering: ["lab"],
                      which: { lab: { gemini: "/opt/gemini/bin/gemini" } } });
    s.fake.values.set("agents", { "*": false, gemini: true });
    agentsOf(s.actions);
    s.actions.agentFind = async (m, agents, deps) => (searched.push(machineKey(m)), findAgents(m, agents, deps));
    s.fake.answer.newChat = () => undefined;
    for (const [groupId, host] of [
      ["acp:gemini@user@evil.example", "user@evil.example"], // (an SSH host you never added)
      ["acp:gemini@docker:hidden", "docker:hidden"], // (a container that isn't shown)
      ["acp:gemini@lab", "box"], // (a group of another machine)
      ["acp:goose@lab", "lab"], // (an agent with no group there)
      ["acp:gemini@lab", ""],
    ]) {
      // (done at once: nothing opened to wait on; anything that did is closed, so the test goes on to say so)
      const done = await Promise.race([s.actions.newChat(groupId, host).then(() => true), new Promise((r) => setTimeout(() => r(false), 200))]);
      for (const qp of s.fake.recorded.quickPicks) if (qp.shown) qp.hide();
      if (!done) waited.push(host);
    }
    assert.deepEqual([searched, waited, s.fake.recorded.quickPicks.length, s.fake.recorded.newChats.length, s.errors, s.fake.recorded.messages],
                     [[], [], 0, 0, [], []], client);
    // (lab's group, lab answering: taken)
    const asking = s.actions.newChat("acp:gemini@lab", "lab");
    if (client === "vscode") {
      const where = await pickList(s.fake, 0);
      where.hide();
    }
    await asking;
    assert.ok(searched.includes("lab"), client);
  }
  // a host whose last check didn't answer: its group, shown as it was, isn't taken, and that's said (as a search there
  // would have); one the dashboard doesn't show still says nothing
  const quiet = setup({ groups: [withFolders()], hostGroups: [work("lab"), geminiOn("lab")], answering: [] });
  quiet.fake.values.set("agents", { "*": false, gemini: true });
  await quiet.actions.newChat("acp:gemini@lab", "lab");
  await quiet.actions.newChat("acp:gemini@box", "box");
  assert.deepEqual([quiet.fake.recorded.quickPicks.length, quiet.fake.recorded.newChats.length, quiet.errors],
                   [0, 0, ["Gemini CLI can't start on lab: lab didn't answer its last check. Try again once it does."]]);
});

test("an agent's group's +: New chat with that agent there, its machine checked meanwhile; the dialog opens on it", async () => {
  const hosts = held();
  const group = setup({ groups: [withFolders()], hostGroups: [work("lab"), geminiOn("lab")], answering: ["lab"], which: { lab: { gemini: "/opt/gemini/bin/gemini" } }, hold: hosts.hold });
  group.fake.values.set("agents", { "*": false, gemini: true });
  const g = agentsOf(group.actions);
  const asking = group.actions.newChat("acp:gemini@lab", "lab");
  await until(() => !!group.fake.recorded.quickPicks[0]?.shown);
  const at = group.fake.recorded.quickPicks[0];
  assert.deepEqual([at.busy, at.items.map((i) => i.label)], [true, ["lab", "Checking lab…"]], "at once: nothing waited for");
  at.accept(labelled(at, "Checking lab…"));
  assert.equal(at.shown, true, "nothing to pick there yet");
  hosts.go();
  const where = await pickList(group.fake, 0);
  assert.deepEqual(where.items.map((i) => i.label),
    ["$(sparkle) Start with a Task…", "lab", "$(home) Home (~)", "$(edit) Type a Folder…", "$(terminal) /opt/gemini/bin/gemini"]);
  assert.deepEqual(group.fake.recorded.progress, []);
  where.accept(labelled(where, "$(home) Home (~)"));
  await asking;
  assert.deepEqual(g.started.map((s) => [s.machine, s.cwd]), [[{ kind: "remote", ident: "lab" }, "/home/me"]]);
  // the app's dialog opens on it there
  const app = setup({ client: "app", groups: [withFolders()], hostGroups: [work("lab"), geminiOn("lab")], answering: ["lab"], which: { lab: { gemini: "/opt/gemini/bin/gemini" } } });
  agentsOf(app.actions);
  app.fake.answer.newChat = () => undefined;
  await app.actions.newChat("acp:gemini@lab", "lab");
  const form = app.fake.recorded.newChats[0];
  assert.deepEqual([form.agent, form.agents[form.agent!].agent, form.agents[form.agent!].machine], [entryOf(form, "acp:gemini", "lab"), "acp:gemini", "lab"]);

  // no Claude account, the agent gone from its machine: both show its ways in there
  const goneVs = setup({ groups: [], hostGroups: [geminiOn("lab")], answering: ["lab"], which: { lab: {} } });
  goneVs.fake.values.set("agents", { "*": false, gemini: true });
  goneVs.actions.agentEnv = NO_AGENTS;
  const goneAsking = goneVs.actions.newChat("acp:gemini@lab", "lab");
  const goneWhere = await pickList(goneVs.fake, 0);
  assert.deepEqual(goneWhere.items.map((i) => i.label), ["lab", "Gemini CLI isn't installed on lab.", "$(terminal) Install…", "$(refresh) Check Again"]);
  goneWhere.hide();
  await goneAsking;
  const goneApp = setup({ client: "app", groups: [], hostGroups: [geminiOn("lab")], answering: ["lab"], which: { lab: {} } });
  goneApp.fake.values.set("agents", { "*": false, gemini: true });
  goneApp.actions.agentEnv = NO_AGENTS;
  goneApp.fake.answer.newChat = onceLooked(() => undefined);
  await goneApp.actions.newChat("acp:gemini@lab", "lab");
  const goneForm = goneApp.fake.recorded.newChats[0];
  assert.deepEqual([rows(goneForm)[goneForm.agent!], goneForm.agents[goneForm.agent!].account?.setup?.text, goneVs.errors, goneApp.errors],
    [["acp:gemini", "lab", false, "Not installed on lab"], "Gemini CLI isn't installed on lab.", [], []]);
});

// ---------------------------------------------------------------- a missing agent, set up where you meet it

// This computer with npx on PATH (or not) and no agent, a home of its own, its yeses in a state folder of its own
const bareHere = (actions: Actions, npx: boolean) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "talpy-den-test-setup-"));
  after(() => fs.rmSync(root, { recursive: true, force: true }));
  const bin = path.join(root, "bin");
  fs.mkdirSync(bin);
  if (npx) fs.writeFileSync(path.join(bin, "npx"), "#!/bin/sh\n", { mode: 0o755 });
  actions.agentEnv = { PATH: bin, HOME: path.join(root, "home") };
  actions.agentStateDir = path.join(root, "state");
  return { home: path.join(root, "home"), consent: () => new Consent(path.join(root, "state", CONSENT_FILE)) };
};

test("New chat: a missing agent picked offers Install…, Run with npx and Check Again in plain words; Run with npx keeps the Agents page's yes and it starts at once", async () => {
  const app = setup({ client: "app", groups: [withFolders()] });
  app.fake.values.set("agents", { "*": false, gemini: true });
  const acp = agentsOf(app.actions);
  const here = bareHere(app.actions, true);
  const forms: NewChatForm[] = [];
  app.fake.answer.newChat = async (_, later) => {
    await until(() => looked(later!));
    const at = entryOf(later!.last, "acp:gemini", "");
    forms.push(later!.last);
    later!.setup!({ agent: at, account: -1, act: "runner" });
    await until(() => later!.last.agents[at].ready);
    forms.push(later!.last);
    return answer(later!.last, { agent: "acp:gemini", account: at, folder: { kind: "listed", index: 0 } });
  };
  await app.actions.newChat();
  const text = "Gemini CLI isn't installed on this computer.";
  const e = forms[0].agents[1];
  assert.deepEqual([e.agent, e.ready, e.why, e.account?.blocked, e.account?.setup], ["acp:gemini", false, "Not installed on this computer", text, {
    text, install: "command", runner: "npx", runNote: "Run with npx starts Gemini CLI 0.73.0 from the npm registry when a chat starts. npx keeps a copy in its cache; nothing else is installed.",
  }]);
  assert.deepEqual([e.account?.folders.map((f) => f.short), e.account?.home?.short], [["~/app", "~/notes"], "~"], "not installed there: its machine's folders all the same");
  assert.equal(here.consent().allowed("gemini", registryAgent("gemini")!.version, "npx", []), true, "the yes the Agents page keeps");
  assert.deepEqual([forms[1].agents[1].ready, forms[1].agents[1].account?.setup, forms[1].agents[1].command], [true, undefined, "npx -y @google/gemini-cli@0.73.0 --acp"]);
  assert.ok(forms[1].agents[1].account!.folders.length > 0, "allowed: its folders, the newest of which the page picks");
  assert.deepEqual(acp.started.map((s) => [s.agent, s.launch.kind]), [["acp:gemini", "npx"]]);
  assert.deepEqual([app.terminals.runs, app.errors, app.fake.recorded.messages], [[], [], []]);
});

test("New chat: Install… opens a terminal with the maker's command; no npx, no Run with npx; Install Page where no command is confirmed; once found (focus back), it starts, kept picked", async () => {
  const app = setup({ client: "app", groups: [withFolders()] });
  app.fake.values.set("agents", { "*": false, gemini: true, cursor: true });
  const acp = agentsOf(app.actions);
  const here = bareHere(app.actions, false);
  let first: NewChatForm | undefined;
  let found: NewChatForm | undefined;
  app.fake.answer.newChat = async (_, later) => {
    await until(() => looked(later!));
    first = later!.last;
    const at = entryOf(first, "acp:gemini", "");
    const cursor = entryOf(first, "acp:cursor", "");
    later!.setup!({ agent: at, account: -1, act: "runner" }); // (not offered: no npx here)
    later!.setup!({ agent: at, account: -1, act: "page" }); // (not offered: it has a command)
    later!.setup!({ agent: cursor, account: -1, act: "install" }); // (not offered: no command)
    later!.setup!({ agent: at, account: -1, act: "install" });
    later!.setup!({ agent: cursor, account: -1, act: "page" });
    await until(() => app.terminals.runs.length === 1 && app.fake.recorded.external.length === 1);
    const bin = path.join(here.home, ".local", "bin");
    fs.mkdirSync(bin, { recursive: true });
    fs.writeFileSync(path.join(bin, "gemini"), "#!/bin/sh\n", { mode: 0o755 });
    later!.setup!({ agent: at, account: -1, act: "check", auto: true });
    await until(() => later!.last.agents[at].ready);
    found = later!.last;
    return answer(found, { agent: "acp:gemini", account: at, folder: { kind: "listed", index: 0 } });
  };
  await app.actions.newChat();
  const setups = first!.agents.slice(1).map((a) => [a.agent, a.account?.setup?.install, a.account?.setup?.runner]);
  assert.deepEqual(setups, [["acp:gemini", "command", undefined], ["acp:cursor", "page", undefined]]);
  assert.deepEqual(app.terminals.runs.map((r) => [r.key, r.place, r.opts]), [["agent-install||gemini", { kind: "local" }, { private: true, agent: "Gemini CLI" }]]);
  assert.match(app.terminals.runs[0].command, /IFS= read -r td_go && \[ -z "\$td_go" \]; then \{ .*else npm install -g @google\/gemini-cli; fi; \}; td_s=\$\?;/);
  assert.deepEqual(app.fake.recorded.external, [registryAgent("cursor")!.website]);
  assert.equal(entryOf(found!, "acp:gemini", ""), entryOf(first!, "acp:gemini", ""), "in its place: the dialog keeps it picked");
  assert.deepEqual([first!.agents[entryOf(first!, "acp:gemini", "")].account!.folders.length > 0, found!.agents[entryOf(found!, "acp:gemini", "")].account!.folders.length > 0],
    [true, true], "its folders, missing or found: the newest of which the page picks");
  assert.deepEqual(acp.started.map((s) => [s.agent, s.launch.kind, s.launch.argv[0]]), [["acp:gemini", "own", path.join(here.home, ".local", "bin", "gemini")]]);
  assert.equal(here.consent().allowed("gemini", registryAgent("gemini")!.version, "npx", []), false);
});

test("New chat: claude not installed here and no account: Claude's entry offers Install… (Anthropic's installer, never npx) and Check Again, this computer's check", async () => {
  const app = setup({ client: "app", groups: [], cli: false });
  app.fake.values.set("agents", { "*": false, gemini: true });
  agentsOf(app.actions);
  bareHere(app.actions, true);
  let claude: NewChatForm["agents"][number] | undefined;
  let checked: NewChatForm["agents"][number] | undefined;
  app.fake.answer.newChat = async (_, later) => {
    await until(() => looked(later!));
    claude = later!.last.agents[0];
    later!.setup!({ agent: 0, account: -1, act: "runner" }); // (never offered for Claude)
    later!.setup!({ agent: 0, account: -1, act: "install" });
    await until(() => app.terminals.runs.length === 1);
    // (the window's focus back: claude looked for the cheap way first; not there, no dashboard check)
    later!.setup!({ agent: 0, account: -1, act: "check", auto: true });
    await new Promise((r) => setTimeout(r, 50));
    assert.deepEqual(app.refreshed, [], "no check of the dashboard's while claude isn't there");
    later!.setup!({ agent: 0, account: -1, act: "check" });
    await until(() => !!later!.last.agents[0].setup?.looked);
    checked = later!.last.agents[0];
    return undefined;
  };
  await app.actions.newChat();
  const text = "Claude Code isn't installed on this computer.";
  assert.deepEqual([claude?.ready, claude?.why, claude?.setup], [false, text, { text, install: "command" }]);
  assert.deepEqual(app.terminals.runs.map((r) => [r.key, r.opts?.agent]), [["agent-install||claude-code", "Claude Code"]]);
  assert.match(app.terminals.runs[0].command, /IFS= read -r td_go && \[ -z "\$td_go" \]; then \{ curl -fsSL https:\/\/claude\.ai\/install\.sh \| bash; \}; td_s=\$\?;/);
  assert.deepEqual(app.refreshed, [""], "this computer's check");
  assert.match(checked?.setup?.looked ?? "", /^Not found: Talpy Den looked for claude on PATH, in ~\/\.local\/bin/);
});

// The same with the other agents' code not loaded: the dialog with Claude alone, its ways in all the same (never
// NO_ACCOUNT's "run claude once" where there's no claude to run)
test("New chat with no account, no claude and the agents' code not loaded: Claude Code isn't installed, with Install… and Check Again", async () => {
  const app = setup({ client: "app", groups: [], cli: false });
  app.actions.agentChatsCode = () => {
    throw new Error("Cannot find module './agents/newChat'");
  };
  let claude: NewChatForm["agents"][number] | undefined;
  let checked: NewChatForm["agents"][number] | undefined;
  app.fake.answer.newChat = async (form, later) => {
    claude = form.agents[0];
    later!.setup!({ agent: 0, account: -1, act: "install" });
    await until(() => app.terminals.runs.length === 1);
    later!.setup!({ agent: 0, account: -1, act: "check" });
    await until(() => !!later!.last.agents[0].setup?.looked);
    checked = later!.last.agents[0];
    return undefined;
  };
  await app.actions.newChat();
  const text = "Claude Code isn't installed on this computer.";
  assert.deepEqual([app.errors, app.fake.recorded.newChats.length, claude?.why, claude?.setup], [[AGENTS_FAILED], 1, text, { text, install: "command" }]);
  assert.deepEqual(app.terminals.runs.map((r) => [r.key, r.opts?.agent]), [["agent-install||claude-code", "Claude Code"]]);
  assert.match(checked?.setup?.looked ?? "", /^Not found: Talpy Den looked for claude on PATH/);
});

test("New chat: claude not installed where an account is: the account says so with Install…, Start still held back; installed: as it was", async () => {
  const app = setup({ client: "app", groups: [withFolders()], cli: false });
  app.fake.values.set("agents", { "*": false });
  agentsOf(app.actions);
  let form: NewChatForm | undefined;
  app.fake.answer.newChat = async (_, later) => {
    await until(() => looked(later!));
    form = later!.last;
    later!.setup!({ agent: 0, account: 0, act: "install" });
    await until(() => app.terminals.runs.length === 1);
    return undefined;
  };
  await app.actions.newChat();
  assert.deepEqual(form!.accounts[0].setup, { text: "Claude Code isn't installed on this computer.", install: "command" });
  assert.match(form!.accounts[0].blocked, /^Can't start a chat in a terminal: Claude Code's claude command isn't installed on this computer/);
  assert.equal(app.terminals.runs[0].key, "agent-install||claude-code");

  const ok = setup({ client: "app", groups: [withFolders()] });
  ok.fake.values.set("agents", { "*": false });
  agentsOf(ok.actions);
  ok.fake.answer.newChat = onceLooked((f) => ((form = f), undefined));
  await ok.actions.newChat();
  assert.deepEqual([form!.accounts[0].setup, form!.accounts[0].blocked, form!.agents[0].setup], [undefined, "", undefined]);
});

test("VS Code's New chat: claude not installed where the account is: Install… (Anthropic's installer) or Check Again; not found, it says where it looked; found, Claude's steps as they were", async () => {
  const o = { groups: [withFolders()], cli: false };
  const vscode = setup(o);
  vscode.fake.values.set("agents", { "*": false });
  agentsOf(vscode.actions);
  const choose = (label: string, then?: () => void) => (items: readonly PickItem[]) => (then?.(), items.find((i) => i.label === label));
  vscode.fake.answer.pick = choose("$(terminal) Install…");
  await vscode.actions.newChat();
  const ways = vscode.fake.recorded.picks[0];
  assert.deepEqual([ways.options?.title, ways.items.map((i) => [i.label, i.description ?? ""])], ["Claude Code isn't installed on this computer.", [
    ["$(terminal) Install…", "Opens a terminal with its maker's install command, which runs when you press Enter."],
    ["$(refresh) Check Again", ""],
  ]]);
  assert.deepEqual(vscode.terminals.runs.map((r) => [r.key, r.place, r.opts?.agent]), [["agent-install||claude-code", { kind: "local" }, "Claude Code"]]);
  assert.match(vscode.terminals.runs[0].command, /IFS= read -r td_go && \[ -z "\$td_go" \]; then \{ curl -fsSL https:\/\/claude\.ai\/install\.sh \| bash; \}; td_s=\$\?;/);

  vscode.fake.answer.pick = choose("$(refresh) Check Again");
  await vscode.actions.newChat();
  assert.deepEqual(vscode.refreshed, [""], "this computer's check");
  assert.deepEqual(vscode.errors, [], "a plain state, not an error");
  assert.deepEqual(vscode.fake.recorded.messages.map((m) => [m.level, m.text]), [["info",
    "Claude Code isn't installed on this computer. Not found: Talpy Den looked for claude on PATH, in ~/.local/bin, npm's and nvm's folders, on the login shell's PATH and in VS Code's Claude Code extension."]]);

  vscode.fake.answer.pick = choose("$(refresh) Check Again", () => (o.cli = true));
  vscode.fake.recorded.picks.length = 0;
  await vscode.actions.newChat();
  const steps = vscode.fake.recorded.picks.map((p) => p.items[0]?.label);
  assert.deepEqual(steps, ["$(terminal) Install…", "$(sparkle) Start with a Task…"], "Claude's steps, once found");
  assert.equal(vscode.terminals.runs.length, 1);
});

test("VS Code's New chat: an agent offered and none can start: Claude's first pick ends with Set Up Another Agent…, set apart, which lists them with their ways in", async () => {
  const vscode = setup({ groups: [withFolders()] });
  vscode.fake.values.set("agents", { "*": false, gemini: true, goose: true });
  agentsOf(vscode.actions);
  bareHere(vscode.actions, true);
  vscode.fake.answer.pick = (items) => items.at(-1);
  const asking = vscode.actions.newChat();
  const agents = await pickList(vscode.fake, 0);
  const claudes = vscode.fake.recorded.picks[0].items;
  assert.deepEqual([claudes[0].label, claudes.at(-2), claudes.at(-1)?.label, claudes.at(-1)?.description],
                   ["$(sparkle) Start with a Task…", { label: "", separator: true }, "$(code) Set Up Another Agent…", "Gemini CLI and goose"],
                   "Claude's own items as they were, then the one item, apart, in their Title Case");
  assert.deepEqual(described(agents), [["Gemini CLI", ""], ["goose", ""]]);
  agents.accept(labelled(agents, "Gemini CLI"));
  const where = await pickList(vscode.fake, 1);
  assert.deepEqual(described(where).slice(2).map(([l]) => l), ["$(terminal) Install…", "$(play) Run with npx", "$(refresh) Check Again"]);
  assert.deepEqual(where.activeItems.map((i) => i.label), ["$(terminal) Install…"], "it opens on its first way in, not the line saying why");
  where.hide();
  await asking;
  assert.deepEqual([vscode.terminals.runs.length, vscode.errors], [0, []]);
  // claude not installed where the account is: Claude Code's Install… and Check Again, then the item in their Title Case
  const bare = setup({ groups: [withFolders()], cli: false });
  bare.fake.values.set("agents", { "*": false, gemini: true });
  agentsOf(bare.actions);
  bareHere(bare.actions, false);
  await bare.actions.newChat();
  assert.deepEqual(bare.fake.recorded.picks[0].items.map((i) => i.label), ["$(terminal) Install…", "$(refresh) Check Again", "", "$(code) Set Up Another Agent…"]);
});

test("VS Code's New chat: no Set Up Another Agent… where an agent can start (the Agent step has them) or none is offered", async () => {
  const one = setup({ groups: [withFolders()] });
  one.fake.values.set("agents", { "*": false, gemini: true, goose: true });
  agentsOf(one.actions);
  const here = bareHere(one.actions, false);
  fs.mkdirSync(path.join(here.home, ".local", "bin"), { recursive: true });
  fs.writeFileSync(path.join(here.home, ".local", "bin", "gemini"), "#!/bin/sh\n", { mode: 0o755 });
  const asking = one.actions.newChat();
  const agents = await pickList(one.fake, 0);
  assert.deepEqual(described(agents), [["Claude", ""], ["Gemini CLI", ""], ["Not installed", ""], ["goose", ""]]);
  agents.accept(labelled(agents, "Claude"));
  await asking;
  assert.ok(!one.fake.recorded.picks[0].items.some((i) => i.label.includes("another agent")));

  const none = setup({ groups: [withFolders()] });
  none.fake.values.set("agents", { "*": false });
  agentsOf(none.actions);
  await none.actions.newChat();
  assert.ok(!none.fake.recorded.picks[0].items.some((i) => i.label.includes("another agent") || i.separator && !i.label));
  assert.equal(none.fake.recorded.quickPicks.length, 0);
});

test("VS Code's New chat with no Claude account and no claude: Claude's row says it isn't installed, and offers Install… and Check Again", async () => {
  const vscode = setup({ groups: [], cli: false });
  vscode.fake.values.set("agents", { "*": false, gemini: true });
  agentsOf(vscode.actions);
  bareHere(vscode.actions, false);
  vscode.fake.answer.pick = (items) => items.find((i) => i.label === "$(terminal) Install…");
  const asking = vscode.actions.newChat();
  const agents = await pickList(vscode.fake, 0);
  assert.deepEqual(described(agents)[0], ["Claude", "Claude Code isn't installed on this computer"]);
  agents.accept(labelled(agents, "Claude"));
  await asking;
  assert.equal(vscode.fake.recorded.picks[0].options?.title, "Claude Code isn't installed on this computer.");
  assert.deepEqual(vscode.terminals.runs.map((r) => r.key), ["agent-install||claude-code"]);
  assert.deepEqual(vscode.errors, [], "not the account's words");
});

test("Install… on a host runs over ssh forwarding no SSH agent and no X11; in a container, through remote.py --attach-agent", async () => {
  const vscode = setup();
  (vscode.actions as unknown as { backend: { codeDir: string } }).backend.codeDir = "/opt/talpy/code";
  assert.equal(await vscode.actions.agentInstall("gemini", "Gemini CLI", "lab"), "");
  assert.equal(await vscode.actions.agentInstall("gemini", "Gemini CLI", "docker:web"), "");
  const [host, box] = vscode.terminals.runs.map((r) => r.command);
  assert.match(host, /^ssh .* -o ForwardX11=no -o ForwardAgent=no -t lab 'sh -c /);
  assert.match(box, / -I [^ ]*remote\.py --attach-agent docker:web 'unset SSH_AUTH_SOCK DISPLAY XAUTHORITY; /);
  assert.deepEqual(vscode.terminals.runs.map((r) => r.place), [{ kind: "local" }, { kind: "local" }]);
});

test("the open-folder path and Carry out a plan in the app: claude missing, Install… and Check Again; found, it starts in the window's folder", async () => {
  const o = { client: "app" as const, groups: [withFolders()], cli: false };
  const app = setup(o);
  app.fake.values.set("agents", { "*": false });
  agentsOf(app.actions);
  const g = withFolders();
  app.fake.answer.pick = (items) => ((o.cli = true), items.find((i) => i.label === "$(refresh) Check Again"));
  await app.actions.newChat(g.id, undefined, undefined, undefined, undefined, "/w/app");
  assert.deepEqual(app.fake.recorded.picks.map((p) => p.options?.title), ["Claude Code isn't installed on this computer."], "no folder list after: the window's folder");
  assert.equal(app.opened.length + app.terminals.runs.length, 1, "started there");

  const p = setup({ client: "app", groups: [withFolders()], cli: false });
  let form: NewChatForm | undefined;
  p.fake.answer.newChat = async (f, later) => {
    form = f;
    later!.setup!({ agent: 0, account: 0, act: "install" });
    await until(() => p.terminals.runs.length === 1);
    return undefined;
  };
  await p.actions.newChat(g.id, undefined, { title: "Tidy", cwd: "/w/app", cwdShort: "~/app" } as unknown as PlanItem);
  assert.deepEqual(form!.accounts[0].setup, { text: "Claude Code isn't installed on this computer.", install: "command" });
  assert.equal(p.terminals.runs[0].key, "agent-install||claude-code");
});

test("VS Code's where list: Check Again runs in place, Checking… while the host is asked, then where it looked; the not-installed line can't be picked", async () => {
  const o: { groups: Group[]; shown: string[]; answering: string[]; which: Record<string, Record<string, string>>; hold?: Promise<unknown> } =
    { groups: [], shown: ["lab"], answering: ["lab"], which: { lab: {} } };
  const vscode = setup(o);
  vscode.fake.values.set("agents", { "*": false, gemini: true });
  agentsOf(vscode.actions);
  bareHere(vscode.actions, false);
  const asking = vscode.actions.newChat();
  const agents = await pickList(vscode.fake, 0);
  agents.accept(labelled(agents, "Gemini CLI"));
  const where = await pickList(vscode.fake, 1);
  await until(() => where.items.filter((i) => i.label === "$(refresh) Check Again").length === 2);
  where.accept(labelled(where, "Gemini CLI isn't installed on lab."));
  await new Promise((r) => setTimeout(r, 20));
  const { hold, go } = held();
  o.hold = hold;
  where.accept(where.items.filter((i) => i.label === "$(refresh) Check Again")[1]);
  await until(() => where.items.some((i) => i.label === "$(sync~spin) Checking…"));
  go();
  await until(() => where.items.some((i) => (i.description ?? "").startsWith("Not found on lab: Talpy Den looked for gemini")));
  assert.deepEqual([vscode.fake.recorded.quickPicks.length, where.shown], [2, true], "the same list, open all along");
  where.hide();
  await asking;
});

test("VS Code's New chat: a missing agent under Not installed; picked, each machine's ways in; Run with npx, then its folders in the same list", async () => {
  const vscode = setup({ groups: [] });
  vscode.fake.values.set("agents", { "*": false, gemini: true });
  const acp = agentsOf(vscode.actions);
  bareHere(vscode.actions, true);
  const asking = vscode.actions.newChat();
  const agents = await pickList(vscode.fake, 0);
  assert.deepEqual(described(agents), [["Claude", "no Claude Code account found yet"], ["Not installed", ""], ["Gemini CLI", ""]]);
  agents.accept(labelled(agents, "Gemini CLI"));
  const where = await pickList(vscode.fake, 1);
  assert.deepEqual(described(where), [
    ["This computer", ""],
    ["Gemini CLI isn't installed on this computer.", ""],
    ["$(terminal) Install…", "Opens a terminal with its maker's install command, which runs when you press Enter."],
    ["$(play) Run with npx", "Run with npx starts Gemini CLI 0.73.0 from the npm registry when a chat starts. npx keeps a copy in its cache; nothing else is installed."],
    ["$(refresh) Check Again", ""],
  ]);
  where.accept(labelled(where, "$(play) Run with npx"));
  await until(() => !!labelled(where, "$(sparkle) Start with a Task…"));
  assert.deepEqual([described(where).slice(0, 2), vscode.fake.recorded.quickPicks.length],
    [[["$(sparkle) Start with a Task…", "say what it should do: it starts right away"], ["This computer", ""]], 2], "the same list, its folders now");
  assert.deepEqual(where.activeItems.map((i) => i.label), ["$(sparkle) Start with a Task…"], "its ways in gone: the first that does something");
  where.hide();
  await asking;
  assert.deepEqual([acp.started.length, vscode.terminals.runs.length], [0, 0]);
});
