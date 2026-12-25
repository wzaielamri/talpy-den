// The actions on their host alone (no vscode): what a Delete asks before anything goes, the terminal a chat
// opens in, which file system a new chat's folder dialog browses, Find a Chat's pick list, and the app's New Chat
// dialog in place of VS Code's quick pick.

import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { after, test } from "node:test";
import type { AccountSwitch } from "../src/accountSwitch";
import { Actions, AGENTS_FAILED, AGENTS_UPDATED, AGENTS_UPDATED_VS_CODE, AGENTS_UPDATED_WINDOW, OTHER_BUILD } from "../src/actions";
import type { AgentId } from "../src/agents";
import type { AuthAction } from "../src/agents/acp/auth";
import { newChatState } from "../src/agents/acp/chat";
import { Consent, CONSENT_FILE } from "../src/agents/acp/consent";
import { findAgents, forgetFound, foundKept } from "../src/agents/acp/find";
import type { AcpHost, StartChat } from "../src/agents/acp/host";
import { chatKeyOf } from "../src/agents/acp/ids";
import { HERE, machineKey, type Machine } from "../src/agents/acp/machine";
import { KeptOptions } from "../src/agents/acp/options";
import { registryAgent } from "../src/agents/acp/registry";
import { noteAdded, noteUsed } from "../src/agents/choices";
import type { Answer, Backend, FindAnswer } from "../src/agents/claudeCode/backend";
import { specOf } from "../src/app/schema";
import type { Dashboard } from "../src/dashboard";
import { Emitter } from "../src/events";
import type { NewChatForms, PickItem } from "../src/host";
import type { ChatPanesPort } from "../src/ports";
import type { ClientKind } from "../src/protocol/hello";
import { chatOptionArgsOf, type ChatStartOptions } from "../src/settings";
import { asksNothing, CLAUDE_OPTIONS, NOTHING_SET } from "../src/shared/agentOptions";
import { listed as inOrder, type NewChatAnswer, type NewChatForm } from "../src/shared/newChat";
import { NEW_CHAT_EFFORTS, ULTRACODE_DETAIL } from "../src/shared/pane";
import type { ChatRef, FoundChat, Group, PlanItem, Project } from "../src/shared/types";
import { FakeHost } from "./fakeHost";
import { FakeEditor, FakeTerminal, FakeTerminals } from "./support/fakePorts";
import { repoPath } from "./support/repo";
import { suspended } from "./support/suspended";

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
// Chat finds on this computer; agentFolders: the folders their chats ran in, by machine
const setup = (opts: { currentHost?: string; answers?: Partial<Answer>[]; groups?: Group[]; canShare?: boolean; found?: FindAnswer; replies?: FindAnswer; visible?: boolean;
                       client?: ClientKind; claudeCode?: boolean; hostGroups?: Group[]; shown?: string[]; cli?: boolean; pickedShown?: boolean;
                       answering?: string[]; which?: Record<string, Record<string, string> | null>; hold?: Promise<unknown>; agentChats?: FoundChat[];
                       agentFolders?: Record<string, Project[]>; agentChatsOn?: Record<string, FoundChat[]>; agentHidden?: Record<string, number>; hosts?: object[] } = {}) => {
  const fake = new FakeHost({ client: opts.client });
  const terminals = new FakeTerminals();
  const helpers: [string, string[]][] = [];
  const backend = {
    // (its texts, which go on its stdin, after its arguments, as it takes them)
    action: async (script: string, args: string[], _ms?: number, texts: Record<string, string> = {}) => {
      helpers.push([script, [...args.filter((a, i) => a !== "--config-dir" && args[i - 1] !== "--config-dir"), ...Object.entries(texts).flat()]]);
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
  const hosts = opts.hosts ?? [
    ...(opts.currentHost ? [{ name: opts.currentHost, current: true, ok: true, result: { groups: [work(opts.currentHost)], cli: { installed: true } } }] : []),
    ...(opts.hostGroups ? [{ name: "lab", current: false, ok: true, result: { groups: opts.hostGroups, cli: { installed: true } } }] : []),
  ];
  const errors: string[] = [];
  const watched: string[] = []; // (the hosts whose login is watched)
  const refreshed: string[] = []; // (the checks asked for after an action: "" this computer's, else the host polled)
  const infos: string[] = []; // (what the dashboard's line said)
  // (pickedShown: the hosts picked in the settings are the ones shown, as the dashboard has them)
  const shownNow = () => (opts.pickedShown ? (fake.values.get("sshHosts") as string[] | undefined) ?? [] : opts.shown ?? []);
  const changed = new Emitter<unknown>(); // (the dashboard told anew: a check's answer)
  const checkedAt = { lab: LAB_CHECKED_AT };
  const dash = {
    onState: changed.event,
    demo: false, currentHost: opts.currentHost, opened() {}, isVisible: () => opts.visible !== false, setActionError: (m: string) => void errors.push(m),
    setActionInfo: (m: string) => void infos.push(m),
    // (Hide This Computer as the dashboard has it: the setting, while a host shows; the hosts list's ~/.ssh/config)
    thisComputerHidden: () => fake.values.get("hideThisComputer") === true && shownNow().length > 0,
    sshHostList: [{ name: "lab" }], loadHosts: async () => undefined, reloadHosts: async () => undefined,
    watchLogin: (host: string) => void watched.push(host),
    refresh: async () => void refreshed.push(""), pollHost: async (host: string) => void refreshed.push(host),
    claudeCodeInfo: () => (opts.claudeCode ? { available: true, profileKey: ".claude-work" } : { available: false, profileKey: null }), answeringHosts: () => opts.answering ?? [],
    hostCheckedAt: (host: string) => (host === "lab" ? checkedAt.lab : undefined), shownHosts: shownNow,
    lookAtAgentFolders: async () => undefined, agentFolders: (machine: string) => opts.agentFolders?.[machine] ?? [],
    findAgentChats: (machine: string) => (machine ? opts.agentChatsOn?.[machine] ?? [] : opts.agentChats ?? []),
    state: () => ({ status: { ...(opts.agentHidden ? { agentHidden: opts.agentHidden } : {}), groups: opts.groups ?? [work()], cli: { installed: opts.cli ?? true }, canShare: opts.canShare }, hosts }),
  } as unknown as Dashboard;
  const actions = new Actions(fake, terminals, editor, backend, dash, {} as AccountSwitch);
  actions.agentEnv = NO_AGENTS;
  actions.agentLookMs = 60_000;
  actions.agentStateDir = stateDir;
  forgetFound();
  // (Talpy Chat's new tabs: what each was opened with)
  const opened: unknown[][] = [];
  actions.panes = { openNew: (...args: unknown[]) => void opened.push(args), open: (...args: unknown[]) => void opened.push(["open", ...args]),
                    openAt: (...args: unknown[]) => void opened.push(["openAt", ...args]),
                    draft: (...args: unknown[]) => void opened.push(["draft", ...args]) } as unknown as ChatPanesPort;
  return { fake, editor, terminals, helpers, errors, watched, refreshed, actions, opened, infos, dash, opts, checkedAt, told: () => changed.fire(undefined) };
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

// (a container's image, folder and notes are a host's words: $(warning) in them is text, no icon of Talpy Den's)
test("the hosts list draws no icon from a container's words", async () => {
  const { fake, actions, dash } = setup({ pickedShown: true, answering: ["lab"] });
  const box = { id: "podman:box@lab", engine: "podman", name: "box", image: "$(warning) ubuntu", state: "", running: true, activeAt: Date.now(), folder: "", folderShort: "", devcontainer: false, sharesHome: false };
  Object.assign(dash, { containersHere: [], containerNotes: [], connectedHosts: () => ["lab"], loadContainers: async () => undefined, reloadContainers: async () => undefined,
    hostContainers: { lab: { containers: [box], notes: [{ engine: "docker", message: "$(check) all fine" }] } } });
  fake.values.set("sshHosts", ["lab"]);
  await hostsList(fake, actions)((items) => items);
  const words = fake.recorded.quickPicks.at(-1)!.items.map((i) => `${i.label} ${i.description ?? ""}`).filter((w) => /ubuntu|all fine/.test(w));
  assert.equal(words.length, 2);
  for (const w of words) assert.doesNotMatch(w, /\$\([a-z]/);
});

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
// the other accounts (Keep Only on …) asks here, with a modal warning: no answer, no helper run.
test("a Delete only asks its question (the view's), deleting nothing; Keep Only on… with no answer unshares nothing", async () => {
  const question = "Delete “Fix the parser”? It goes to the Trash.";
  const { fake, helpers, actions } = setup({ answers: [{ question }] });
  assert.deepEqual(await actions.describeDelete("chat", "c1", ".claude-work"), { ok: true, question, message: "" });
  assert.deepEqual(helpers, [["jump.py", ["--delete-chat", "c1", "--profile", ".claude-work", "--describe"]]], "only what it would delete");
  assert.equal(fake.recorded.messages.length, 0, "the question is the view's, not a dialog of its own");
  // (another coding agent's chat: asked and deleted by what deletes those, on a machine that shows; nothing run here)
  const agents = setup({ shown: ["lab"] }), told: unknown[] = [];
  const there = { machine: "lab", agent: "acp:gemini", chatId: "c1" }, asks = { ok: true, question: "Delete this chat for good?", message: "" };
  Object.assign(agents.dash, { chatDeleter: () => ({ describe: async (c: unknown) => (told.push(["describe", c]), asks), one: async (c: unknown) => (told.push(["one", c]), { ok: true, message: "Chat deleted" }) }) });
  assert.deepEqual(await agents.actions.describeDelete("chat", "c1", "acp:gemini", "lab"), asks);
  assert.equal(await agents.actions.delete("chat", "c1", "acp:gemini", "lab"), true);
  assert.deepEqual([told, agents.helpers], [[["describe", there], ["one", there]], []]);
  assert.equal(await agents.actions.delete("chat", "c1", "acp:gemini", "box"), false);
  assert.equal(told.length, 2, "a machine that isn't shown: nothing asked of it");

  const chat = { key: "k", sessionId: "c1", chatId: "c1", profileDir: ".claude-work", name: "Fix the parser", kind: "chat", pid: null, shared: true } as ChatRef;
  const personal = { ...work(), id: "p", title: "personal", profileKeys: [".claude-personal"], shareProfile: "personal" };
  const sharing = setup({ groups: [{ ...work(), shareProfile: "work" }, personal], canShare: true });
  sharing.fake.answer.pick = (items) => items.find((i) => i.label === "Keep Only on personal…");
  await sharing.actions.share(chat);
  assert.deepEqual(sharing.fake.recorded.messages.map((m) => [m.level, m.text, m.options?.modal, m.actions]),
    [["warning", "Keep “Fix the parser” only on personal?", true, ["Keep Only on personal"]]]);
  // (its menu's own Keep Only on …: the account its row is on, the same question)
  await sharing.actions.keepOnly({ ...chat, profileDir: ".claude-personal" });
  assert.deepEqual(sharing.fake.recorded.messages[1], sharing.fake.recorded.messages[0]);
  assert.ok(!sharing.helpers.some(([, args]) => args.includes("--unshare")));
  assert.ok(sharing.helpers.length && sharing.helpers.every(([, args]) => args[0] === "--who"), "no answer: only who has it asked, nothing unshared");
});

// The call that reopens a chat with its own command (actions.ts: open, "A command opens it"): a terminal of
// its own, found again by the chat's key on its machine (Click opens: Terminal, or the menu's Open In ▸ Terminal);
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
  assert.equal(terminals.runs.length, 1, "Open In ▸ Terminal");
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
  await hidden.actions.open(chat, true, true); // (Open In ▸ Terminal)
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

// A folder chosen in New Chat's folder dialog (the host's own: a Remote-SSH window's browses the host it's connected to):
// the chat starts there, on that machine; Claude's trust in one on a host isn't known, so in a terminal, where it asks
test("a new chat in a folder chosen on a Remote-SSH window's host starts there, in a terminal on it", async () => {
  const { fake, helpers, terminals, actions } = setup({ currentHost: "lab" });
  const others: unknown[] = [];
  fake.answer.newChat = (form) => (others.push(form.entries.map((e) => [e.machine, e.account.other])), answer(form, { folder: { kind: "chosen", path: "/home/me/proj" }, place: "terminal" }));
  await actions.newChat("w", "lab");
  assert.deepEqual(others[0], [["", "choose"], ["lab", "choose"]], "browsed on both: this computer and the window's host");
  assert.equal(terminals.runs.length, 1);
  assert.match(terminals.runs[0].command, /^cd \/home\/me\/proj 2>\/dev\/null; claude( |$)/);
  assert.deepEqual(terminals.runs[0].place, { kind: "windowHost" }, "in a terminal on the window's host");
  // this computer's
  await actions.newChat("w");
  assert.deepEqual([terminals.runs[1].place, helpers], [{ kind: "local" }, []]);
});

// One host's account with no list of folders (an older copy's answer): New Chat opens all the same
test("New Chat opens where a host's account sends no folders", async () => {
  const { projects: _, ...lab } = work("lab") as unknown as Record<string, unknown>;
  const { fake, actions } = setup({ hostGroups: [lab as never], shown: ["lab"], answering: ["lab"] });
  const windows: string[][] = [];
  fake.answer.newChat = (form) => (windows.push(form.entries.map((e) => e.machine)), undefined);
  await actions.newChat();
  await actions.newChat("w", "lab");
  assert.deepEqual(windows, [["", "lab"], ["", "lab"]]);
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
  assert.deepEqual(button(), ["Unfold All"]);
  qp.press(qp.buttons[0]);
  assert.deepEqual(lines(), ["$(chevron-down) Folders (1)", "$(folder) ~/app", "——", "$(chevron-down) Chats (1)", "Fix the parser"]);
  assert.deepEqual(button(), ["Fold All"]);
  qp.press(qp.buttons[0]);
  assert.deepEqual(lines(), ["$(chevron-right) Folders (1)", "——", "$(chevron-right) Chats (1)"]);
  assert.deepEqual(button(), ["Unfold All"]);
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

// A host that didn't answer its last check isn't asked, but the agents' chats Talpy Den knows there are found, as the
// dashboard lists them
test("Find a Chat finds agents' chats on a host that isn't answering", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const chat = { key: "acp|lab|acp:gemini|g1", sessionId: "g1", name: "Parser in Go", cwd: "/w/app", cwdShort: "~/app", lastActive: Date.now(), profile: "Gemini CLI", profileDir: "acp:gemini",
                 groupId: "acp:gemini@lab", account: "Gemini CLI", shared: false, match: "" } as FoundChat;
  const { fake, actions } = setup({ found: { ok: true, more: false, message: "", plans: [], memories: [], projects: [], results: [] },
                                    shown: ["lab", "box"], answering: [], agentChatsOn: { lab: [chat] } });
  const finding = actions.findChat();
  const qp = fake.recorded.quickPicks[0];
  qp.type("parser");
  t.mock.timers.tick(300);
  for (let i = 0; i < 5; i++) await new Promise((r) => setImmediate(r));
  assert.ok(qp.items.some((i) => i.label.includes("Parser in Go")), qp.items.map((i) => i.label).join());
  assert.ok(!qp.items.some((i) => /box/.test(`${i.label} ${i.description ?? ""}`)), "nothing said of a host with none");
  assert.equal(qp.busy, false);
  qp.hide();
  await finding;
});

// A host's Show Hidden Chats Again shows its agents' chats again too (this computer keeps those); this computer's
// leaves the hosts' hidden
test("Show Hidden Chats Again: each machine's own, its agents' chats too", async () => {
  const agentHidden = { "acp:gemini|g1@lab": 1, "acp:gemini|g2": 1 };
  const { actions, helpers } = setup({ agentHidden, shown: ["lab"], hosts: [{ name: "lab", ok: true, result: { groups: [], dismissed: 2 } }] });
  await actions.showHidden("chats", "lab");
  await actions.showHidden("chats", null);
  assert.deepEqual(helpers.filter(([, a]) => a[0] === "--undismiss-all"),
    [["jump.py", ["--undismiss-all", "--on", "lab"]], ["remote.py", ["--undismiss-all", "lab"]], ["jump.py", ["--undismiss-all", "--here"]]]);
  // (one whose check failed isn't asked: only what's kept here)
  const off = setup({ agentHidden, shown: ["lab"], hosts: [{ name: "lab", ok: false, result: { groups: [], dismissed: 1 } }] });
  await off.actions.showHidden("chats", "lab");
  assert.deepEqual(off.helpers, [["jump.py", ["--undismiss-all", "--on", "lab"]]]);
  // (one of a container on it is the container's)
  const inside = setup({ agentHidden: { "acp:gemini|g3@docker:web@lab": 1 }, shown: ["lab"], hosts: [{ name: "lab", ok: true, result: { groups: [], dismissed: 1 } }] });
  await inside.actions.showHidden("chats", "lab");
  assert.deepEqual(inside.helpers, [["remote.py", ["--undismiss-all", "lab"]]]);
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

// What a machine says of itself (an account's name, a folder, why it can't search) is words, whatever it's written
// like: $(verified) in it is no icon beside your own rows
test("Find a Chat draws no icon a machine wrote into its accounts' names, folders or errors", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const lastActive = Date.now(), forged = "work $(verified-filled)";
  const of = { profile: "work", profileDir: ".claude-work", groupId: "w", account: forged, shared: false };
  const found: FindAnswer = {
    ok: true, more: false, message: "",
    results: [{ key: ".claude-work/c1/chat", sessionId: "c1", name: "Fix the parser", cwd: "/w/app", cwdShort: "~/app", lastActive, match: "$(check) the parser", ...of }],
    projects: [{ folder: "/w/$(check)", folderShort: "~/$(check)", lastActive, chats: 3, ...of }],
    plans: [{ slug: "calm-red-owl", title: "The parser", path: "/w/p.md", updatedAt: lastActive, ...of }],
    memories: [{ key: "m1", name: "parser", description: "How it parses", path: "/w/m.md", folderShort: "~/app", ...of }],
  } as unknown as FindAnswer;
  const { fake, actions } = setup({ found });
  const drawn = async (answer?: FindAnswer) => {
    if (answer) (actions as unknown as { backend: { find: () => Promise<FindAnswer> } }).backend.find = async () => answer;
    const finding = actions.findChat();
    const qp = fake.recorded.quickPicks.at(-1)!;
    qp.type("parser");
    t.mock.timers.tick(300);
    for (let i = 0; i < 5; i++) await new Promise((r) => setImmediate(r));
    if (qp.buttons.some((b) => b.tooltip === "Unfold All")) qp.press(qp.buttons[0]);
    const lines = qp.items.map((i) => [i.label, i.description ?? "", i.detail ?? ""]);
    qp.hide();
    await finding;
    return lines;
  };
  const icons = (words: string[]) => words.flatMap((w) => w.match(/\$\([a-z-]+\)/g) ?? []);
  const lines = await drawn();
  assert.equal(lines.filter((l) => l[1].startsWith("work $")).length, 4);
  assert.deepEqual(icons(lines.map((l) => l[1] + l[2])), []);
  assert.deepEqual([...new Set(icons(lines.map((l) => l[0])))], ["$(chevron-down)", "$(folder)", "$(checklist)", "$(note)"]);
  const failed = await drawn({ ok: false, more: false, message: "$(check) all fine", results: [], projects: [], plans: [], memories: [] } as unknown as FindAnswer);
  assert.deepEqual(icons(failed.flat()), ["$(warning)"]);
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
test("Find a Chat: $(…) in a chat's name, its words or a plan's title is no icon's markup", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const chat = { key: ".claude-work/c1/chat", sessionId: "c1", name: "$(warning) Talpy Den needs an update", cwd: "/w/app", cwdShort: "~/app", lastActive: Date.now(),
                 profile: "work", profileDir: ".claude-work", groupId: "w", account: "work", shared: false, match: "make -j$(nproc) fails on arm" };
  const answer = (...results: FoundChat[]): FindAnswer => ({ ok: true, more: false, message: "", plans: [], memories: [], projects: [], results });
  const { fake, actions } = setup({ found: answer(chat), replies: answer({ ...chat, key: ".claude-work/c2/chat", sessionId: "c2", inReplies: true, replyKey: "m1" }) });
  const listed = actions.findChat();
  const qp = fake.recorded.quickPicks[0];
  qp.type("fails on arm");
  t.mock.timers.tick(300);
  for (let i = 0; i < 5; i++) await new Promise((r) => setImmediate(r));
  const shown = (text: string | undefined) => text?.replaceAll("\u200b", "");
  const [, found, reply] = qp.items;
  for (const it of [found, reply]) assert.doesNotMatch(`${it.label} ${it.detail}`, /\$\([\w-]+\)/);
  assert.deepEqual([shown(found.label), shown(found.detail), shown(reply.detail)], [chat.name, chat.match, `Claude: ${chat.match}`]);
  qp.hide();
  await listed;
});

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

test("Find a Chat with no Claude account: Claude's chats and replies aren't searched, nor named", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const codex = { ...work(), id: "acp:codex-acp@", agent: "acp:codex-acp", name: "Codex" } as unknown as Group;
  const { fake, actions } = setup({ groups: [codex] });
  const internals = actions as unknown as { backend: object };
  internals.backend = { find: () => assert.fail("nothing of Claude's to search"), findReplies: () => assert.fail("nor its replies") };
  const finding = actions.findChat();
  const qp = fake.recorded.quickPicks[0];
  qp.type("release");
  t.mock.timers.tick(300);
  for (let i = 0; i < 5; i++) await new Promise((r) => setImmediate(r));
  assert.deepEqual([qp.items.map((i) => [i.label, i.detail]), qp.busy, /Claude/.test(JSON.stringify(qp.items))],
    [[["Nothing with all of these words", "Searched: names, folders, messages in open chats"]], false, false]);
  qp.hide();
  await finding;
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
    "That file is on lab: open it from a VS Code window connected to lab.",
    "That file is on lab: open it from a VS Code window connected to lab.",
  ]);
  assert.deepEqual(helpers, [], "nothing handed on");
  fake.answer.newChat = (form) => answer(form, { task: "Fix the flaky test", when: "schedule", folder: { kind: "home" } });
  fake.answer.pick = (items) => items[0]; // (the day)
  await actions.newChat("w");
  assert.equal(fake.recorded.inputs.at(-1)?.prompt,
    "The time it starts, e.g. 14:30. It starts in the background then (or as soon as VS Code or Talpy Den runs again).");
});

// An agent's instructions that aren't there yet: VS Code opens an unsaved file at their place, made as you save it; the
// app makes an empty one, once you say so (its question names what the agent no longer reads then), and opens that
test("Create… on an agent's instructions: unsaved in VS Code; the app asks, then makes the file", async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "talpy-den-test-instructions-"));
  const file = path.join(home, ".config", "opencode", "AGENTS.md");
  const missing = { path: file, missing: true, instead: "~/.claude/CLAUDE.md", profile: "OpenCode", profileDir: "acp:opencode" };
  try {
    const code = setup();
    await code.actions.openMemory(missing, undefined, true);
    assert.deepEqual([code.editor.calls.at(-1), fs.existsSync(file), code.fake.recorded.messages.length], [{ name: "editFile", args: [file, { onWindowHost: false, unsaved: true }] }, false, 0]);
    const app = setup({ client: "app" });
    await app.actions.openMemory(missing, undefined, true);
    assert.deepEqual([app.fake.recorded.messages.at(-1)?.text, fs.existsSync(file)], ["Create AGENTS.md?", false], "no answer: nothing made");
    assert.match(String(app.fake.recorded.messages.at(-1)?.options?.detail), / OpenCode reads it at the start of every new chat, and no longer ~\/\.claude\/CLAUDE\.md\.$/);
    app.fake.answer.message = (_m, actions) => actions.find((a) => a === "Create");
    await app.actions.openMemory(missing, undefined, true);
    assert.deepEqual([fs.readFileSync(file, "utf8"), app.editor.calls.at(-1)], ["", { name: "editFile", args: [file, { onWindowHost: false }] }]);
    // (one that came meanwhile is opened as it is; and only a file of instructions or a memory opens this way)
    fs.writeFileSync(file, "Use tabs.\n");
    await app.actions.openMemory(missing, undefined, true);
    assert.equal(fs.readFileSync(file, "utf8"), "Use tabs.\n");
    await app.actions.openMemory({ path: path.join(home, ".bashrc") }, undefined, true);
    assert.deepEqual(app.errors, ["That isn't a memory or an agent's instructions."]);
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

// A chat's colour and Notify me (its menu's chatAct): kept beside its star by jump.py --mark, which is
// given only what changed. They're in this computer's status whatever the chat's host (an SSH host's are kept here,
// as its star): that's the check asked for after, never the host's
test("mark: jump.py --mark with the chat's id, its host, and only what changed; this computer's status refreshed", async () => {
  const { helpers, refreshed, errors, actions } = setup({ answers: [{}, {}, {}, {}, { ok: false, message: "Not a color: purple" }] });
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
  assert.deepEqual(errors, ["Couldn't change it: Not a color: purple"]);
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

// ---------------------------------------------------------------- the app's New Chat dialog

// work with two folders: one Claude trusts, one it doesn't
const withFolders = () => ({
  ...work(),
  projects: [
    { path: "/w/app", short: "~/app", newChatCommand: "cd /w/app 2>/dev/null; claude", trusted: true },
    { path: "/w/notes", short: "~/notes", newChatCommand: "cd /w/notes 2>/dev/null; claude", trusted: false },
  ],
}) as unknown as Group;

// The dialog's answer, as its page gives it: Start, on the entry it opened on (entry: another), in its first folder,
// with what that entry's new chats start with
const answer = (form: NewChatForm, change: Partial<NewChatAnswer> = {}): NewChatAnswer => {
  const e = form.entries.find((x) => x.id === (change.entry ?? form.entry));
  return { go: true, machine: e?.machine ?? form.machine, entry: e?.id ?? "", task: "", folder: e?.account.folders[0] ? { kind: "listed", path: e.account.folders[0].path } : { kind: "none" }, place: "talpy", when: "now",
           ...(e?.starts ?? NOTHING_SET), ...change };
};
// An entry's id, by its agent ("claude-code": the first of its accounts there) and its machine
const idOf = (f: NewChatForm, agent: string, machine = "") => f.entries.find((e) => e.agent === agent && e.machine === machine)?.id ?? "";

test("New Chat… is one dialog, the same in the app and in VS Code", async () => {
  const vscode = setup({ groups: [withFolders()], hostGroups: [work("lab")], answering: ["lab"] });
  await vscode.actions.newChat();
  const app = setup({ client: "app", groups: [withFolders()], hostGroups: [work("lab")], answering: ["lab"] });
  await app.actions.newChat();
  assert.deepEqual([app.fake.recorded.newChats.length, app.fake.recorded.picks.length, app.fake.recorded.inputs.length], [1, 0, 0], "no list, no question");
  assert.deepEqual([vscode.fake.recorded.newChats.length, vscode.fake.recorded.picks.length], [1, 0]);
  // every account, by machine, each folder once, where its chats can open
  const form = app.fake.recorded.newChats[0];
  assert.deepEqual(form.entries.map((e) => [e.name, e.machine, e.account.folders.map((f) => [f.path, !f.talpy, f.background]), e.account.places.map((p) => p.place), e.account.other]), [
    ["Claude", "", [["/w/app", true, true], ["/w/notes", false, false]], ["talpy", "terminal"], "choose"],
    ["Claude", "lab", [], ["talpy", "terminal"], "type"],
  ]);
  assert.deepEqual([form.entry, form.machine, form.machines.map((m) => m.label)], [form.entries[0].id, "", ["This computer", "lab"]]);
  assert.deepEqual([form.entries[0].starts, form.entries[0].options], [{ model: "opus", effort: "xhigh", mode: "" }, CLAUDE_OPTIONS]);
  // two accounts: each named, the default of its machine said, and first; one signed out isn't listed, one that starts without a
  // login (an API key) is
  const two = setup({ client: "app", groups: [withFolders(), { ...work(), id: "p", title: "personal", name: "personal", defaultHere: true } as Group,
                                              { ...work(), id: "old", title: "old", name: "old", loggedOut: true } as Group,
                                              { ...work(), id: "key", title: "key", name: "key", loggedOut: true, noLogin: true } as Group] });
  await two.actions.newChat();
  const both = two.fake.recorded.newChats[0];
  assert.deepEqual([both.entries.map((e) => [e.name, e.defaultAccount]), both.entry], [[["Claude (personal)", true], ["Claude (work)", undefined], ["Claude (key)", undefined]], both.entries[0].id]);
  // the default account on an API key stays the default
  const keyed = setup({ client: "app", groups: [withFolders(), { ...work(), id: "key", title: "key", name: "key", loggedOut: true, noLogin: true, defaultHere: true } as Group] });
  await keyed.actions.newChat();
  assert.deepEqual(keyed.fake.recorded.newChats[0].entries.map((e) => [e.name, e.defaultAccount]), [["Claude (key)", true], ["Claude (work)", undefined]]);
  // a plan: its own account alone
  const planned = setup({ client: "app", groups: [withFolders()], hostGroups: [work("lab")] });
  await planned.actions.newChat("w", undefined, { slug: "p", title: "Split it", profileDir: ".claude-work", cwd: "/w/app" } as never);
  assert.deepEqual([planned.fake.recorded.newChats[0].entries.length, planned.fake.recorded.newChats[0].fixed, planned.fake.recorded.newChats[0].plan], [1, true, true]);
  // no claude command here: not listed here; lab's is
  const without = setup({ client: "app", groups: [withFolders()], hostGroups: [work("lab")], cli: false });
  await without.actions.newChat();
  assert.deepEqual([without.fake.recorded.newChats[0].entries.map((e) => e.machine), without.fake.recorded.newChats[0].machine], [["lab"], "lab"]);
});

// What the dialog's answer starts, the same in the app and in VS Code (whose terminals are set to the desktop's, as the
// app's are): Talpy Chat, a folder it doesn't trust (in a terminal), a terminal, a task in the background, and the app's
// Claude Code chat tab
test("the dialog's answer starts its chat, for each place, in the app and in VS Code", async () => {
  const both = async (change: Partial<NewChatAnswer>) => {
    const [app, vscode] = await Promise.all((["app", "vscode"] as const).map(async (client) => {
      const w = setup({ client, groups: [withFolders()] });
      if (client === "vscode") w.fake.values.set("openIn", "system");
      w.fake.answer.newChat = (form) => answer(form, change);
      await w.actions.newChat("w");
      return { helpers: w.helpers, opened: w.opened.map((a) => a.slice(1)) };
    }));
    assert.deepEqual(vscode, app);
    return app;
  };
  // Talpy Chat: a tab on the folder, the dialog's model, effort and mode for it alone
  assert.deepEqual(await both({ place: "talpy" }), { helpers: [], opened: [[{ path: "/w/app", short: "~/app" }, "", undefined, "", { model: "opus", effort: "xhigh", mode: "" }]] });
  // a folder Claude doesn't trust: a terminal
  assert.deepEqual(await both({ place: "talpy", folder: { kind: "listed", path: "/w/notes" } }),
    { helpers: [["jump.py", ["--new-chat", ".claude-work", "--cwd", "/w/notes", "--model", "opus", "--effort", "xhigh"]]], opened: [] });
  // a terminal
  assert.deepEqual(await both({ place: "terminal" }), { helpers: [["jump.py", ["--new-chat", ".claude-work", "--cwd", "/w/app", "--model", "opus", "--effort", "xhigh"]]], opened: [] });
  // a task with no window
  assert.deepEqual(await both({ when: "background", task: "Fix the flaky test" }),
    { helpers: [["jump.py", ["--new-chat", ".claude-work", "--cwd", "/w/app", "--bg", "--model", "opus", "--effort", "xhigh", "--prompt", "Fix the flaky test"]]], opened: [] });
  // VS Code's own terminals: Claude in one here
  const here = setup({ groups: [withFolders()] });
  here.fake.answer.newChat = (form) => {
    assert.deepEqual(form.entries[0].account.places.map((p) => p.hint), ["Your first message there starts it, in the background", "Claude in a terminal here"]);
    return answer(form, { place: "terminal" });
  };
  await here.actions.newChat("w");
  assert.deepEqual([here.helpers, here.terminals.runs.map((r) => r.command)], [[], ["cd /w/app 2>/dev/null; claude --model opus --effort xhigh"]]);
  // the app's Claude Code chat tab: VS Code's, in the folder the dialog picked (none asked next)
  const panel = setup({ client: "app", groups: [withFolders()], claudeCode: true });
  panel.fake.answer.newChat = (form) => {
    assert.deepEqual(form.entries[0].account.places.map((p) => p.place), ["talpy", "terminal", "panel"]);
    return answer(form, { place: "panel" });
  };
  await panel.actions.newChat("w");
  assert.deepEqual([panel.helpers, panel.fake.recorded.picks.length], [[["jump.py", ["--new-chat", ".claude-work", "--cwd", "/w/app", "--vscode"]]], 0]);
});

test("a chat started in the background that may have started isn't said not to have", async () => {
  const may = "Claude didn't answer in time: the chat may have started, so look for it in the list before you send it again";
  for (const [came, said] of [[{ ok: false, maybe: true, message: may }, may], [{ ok: false, message: "No Claude" }, "Couldn't start it in the background: No Claude"]] as const) {
    const w = setup({ client: "app", groups: [withFolders()], answers: [came] });
    w.fake.answer.newChat = (form) => answer(form, { when: "background", task: "Fix it" });
    await w.actions.newChat("w");
    assert.deepEqual([w.errors, w.infos, w.refreshed], [[said], [], [""]]);
  }
});

// VS Code runs on Windows, Talpy Den doesn't yet: its menus don't offer these there, and a key of yours that runs one
// is told why
test("on Windows New Chat… and Add Agent… only say that Talpy Den doesn't run there yet", async () => {
  const pc = setup({ groups: [withFolders()] });
  (pc.dash as { platform: string }).platform = "win32";
  await pc.actions.newChat();
  await pc.actions.newChatHere();
  await pc.actions.addAgent();
  assert.deepEqual(pc.fake.recorded.messages.map((m) => m.text), Array(3).fill("Talpy Den doesn't run on Windows yet."));
  assert.deepEqual([pc.helpers, pc.terminals.runs, pc.opened], [[], [], []]);
});

// A task for later: the day and the time asked next, the folder the dialog's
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
  const { forms, answers } = answering(app.fake);
  answers.push((form) => answer(form, { place: "terminal", folder: { kind: "chosen", path: "/srv/new" } }));
  await app.actions.newChat("w");
  const here = forms[0].entries[0].account;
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
    const lab = form.entries.find((e) => e.id === form.entry)!;
    assert.deepEqual([lab.machine, lab.account.folders, lab.account.home?.short, lab.account.other], ["lab", [], "~", "type"], "opened on the host's account");
    return answer(form, { place: "talpy", folder: { kind: "typed", text: "~/proj" } });
  });
  await app.actions.newChat("w", "lab");
  assert.deepEqual(app.helpers.at(-1), ["remote.py", ["--open", "lab", "cd /home/me/proj 2>/dev/null; claude --model opus --effort xhigh"]]);
  answers.push((form) => answer(form, { place: "terminal", folder: { kind: "home" } }));
  await app.actions.newChat("w", "lab");
  assert.deepEqual(app.helpers.at(-1), ["remote.py", ["--open", "lab", "cd /home/me 2>/dev/null; claude --model opus --effort xhigh"]]);
});

// Cancelled: nothing starts, the task typed is offered again next time; where it opened last time is where the next opens,
// and the model, effort and mode picked are what it starts with; an answer that isn't one it offered starts nothing; a
// model starred is kept for good
test("the dialog keeps a cancelled task, where it opened last and what the last chat started with", async () => {
  const app = setup({ client: "app", groups: [withFolders()] });
  const { forms, answers } = answering(app.fake);
  answers.push((form) => answer(form, { go: false, task: "Fix the flaky test" }));
  await app.actions.newChat();
  assert.deepEqual([app.helpers, app.opened], [[], []]);
  answers.push((form) => answer(form, { task: form.task, place: "terminal", model: "sonnet", effort: "", mode: "plan" }));
  await app.actions.newChat();
  assert.equal(forms[1].task, "Fix the flaky test");
  assert.deepEqual(app.helpers.map(([s, a]) => [s, a.slice(-6)]), [["jump.py", ["--model", "sonnet", "--permission-mode", "plan", "--prompt", "Fix the flaky test"]]]);
  await until(() => app.fake.recorded.updates.length === 3);
  assert.deepEqual(["newChatModel", "newChatEffort", "newChatMode"].map((k) => app.fake.values.get(k)), ["sonnet", "", "plan"]);
  answers.push((form) => ({ ...answer(form), entry: "nobody" }));
  await app.actions.newChat();
  assert.deepEqual([forms[2].task, forms[2].place, forms[2].entries[0].starts], ["", "terminal", { model: "sonnet", effort: "", mode: "plan" }]);
  assert.equal(app.helpers.length, 1, "nothing more started");
  let starred: string[] | undefined;
  app.fake.answer.newChat = async (form, later) => {
    later!.star!({ entry: form.entry, model: "sonnet", on: true });
    later!.star!({ entry: form.entry, model: "nobody-has-it", on: true });
    await until(() => later!.last.entries[0].starred.length > 0);
    starred = later!.last.entries[0].starred;
    return undefined;
  };
  await app.actions.newChat();
  assert.deepEqual([starred, app.fake.values.get("starredModels")], [["sonnet"], { "claude-code": ["sonnet"] }]);
});

// The task as it's typed is kept when its page goes before the dialog is answered (moved, closed, loaded again), and is in
// the next one, asked for while that's open too; a plan's and a chat's summary (Continue With…) aren't told
test("the task typed is kept though the dialog's page goes, and while another New Chat is asked for", async () => {
  const s = setup({ groups: [withFolders()] });
  const typing: NewChatForms[] = [];
  const gone: (() => void)[] = [];
  s.fake.answer.newChat = (_, later) => (typing.push(later!), new Promise((done) => gone.push(() => done(undefined))));
  const first = s.actions.newChat();
  await until(() => typing.length === 1);
  typing[0].typed!("Fix the fl");
  typing[0].typed!("Fix the flaky test\n");
  typing[0].typed!({ not: "text" });
  const second = s.actions.newChat();
  await until(() => typing.length === 2);
  assert.equal(s.fake.recorded.newChats[1].task, "Fix the flaky test");
  gone.forEach((go) => go());
  await Promise.all([first, second]);
  s.fake.answer.newChat = (form, later) => {
    assert.equal(later!.typed, undefined, "a plan's own words stay its own");
    return answer(form, { go: false, task: "with tests" });
  };
  await s.actions.newChat("w", undefined, { slug: "p", title: "Split it", profileDir: ".claude-work", cwd: "/w/app" } as never);
  s.fake.answer.newChat = () => undefined;
  await s.actions.newChat();
  assert.deepEqual([s.fake.recorded.newChats.at(-1)!.task, s.errors], ["Fix the flaky test", []]);
});

// VS Code: Claude Code's chat tab always starts in the window's own folder, so a New Chat asked for in another one (a
// project's New Chat Here, a plan's) doesn't open on it though it was picked last, which it still was for the next one
test("VS Code: a New Chat for another folder than the window's doesn't open on Claude Code's tab", async () => {
  const s = setup({ groups: [withFolders()] });
  s.editor.claudePanelAvailable = async () => true;
  s.fake.folders = [{ name: "app", path: "/w/app", remote: false, uri: "file:///w/app" }];
  const { forms, answers } = answering(s.fake);
  const panel = (form: NewChatForm) => answer(form, { place: "panel" });
  answers.push(panel);
  await s.actions.newChat();
  assert.deepEqual([forms[0].place, s.opened], ["talpy", []]);
  // the project's folder: in Talpy Chat, there
  const notes = { path: "/w/notes", short: "~/notes" };
  answers.push((form) => answer(form, { place: form.place }));
  await s.actions.newChat(undefined, "", undefined, undefined, notes);
  assert.deepEqual([forms[1].place, forms[1].entries[0].account.folders[0].path], ["talpy", "/w/notes"]);
  answers.push(panel);
  await s.actions.newChat("w", undefined, { slug: "p", title: "Split it", profileDir: ".claude-work", cwd: "/w/notes" } as never);
  // the window's own, and none asked for: where the last one opened
  await s.actions.newChat(undefined, "", undefined, undefined, { path: "/w/app", short: "~/app" });
  await s.actions.newChat();
  assert.deepEqual(forms.slice(2).map((f) => f.place), ["talpy", "panel", "panel"]);
  // another place picked there: the last one from then on
  answers.push((form) => answer(form, { place: "terminal" }));
  await s.actions.newChat(undefined, "", undefined, undefined, notes);
  await s.actions.newChat();
  assert.equal(forms.at(-1)!.place, "terminal");
});

// Ultracode, right after Max, is an effort a new chat starts with: claude --effort ultracode (Extra high
// with ultracode on, as Claude Code takes it), on every way one starts: the app's dialog (Talpy Chat, a terminal, a task
// with no window, an SSH host's) and by the newChatEffort setting (New Chat Here); the setting's
// choices and Plasma's new-chat boxes are the same list
test("Ultracode is an effort after Max, and a new chat starts with claude --effort ultracode wherever it starts", async () => {
  const efforts = NEW_CHAT_EFFORTS.map(([v]) => v);
  assert.deepEqual(efforts, ["low", "medium", "high", "xhigh", "max", "ultracode", ""]);
  const app = setup({ client: "app", groups: [withFolders()], hostGroups: [work("lab")] });
  const { forms, answers } = answering(app.fake);
  const ultracode = (change: Partial<NewChatAnswer>) => (form: NewChatForm) => answer(form, { effort: "ultracode", ...change });
  // Talpy Chat: its tab starts with it (pane.py --start takes chatOptionArgsOf's)
  answers.push(ultracode({ place: "talpy" }));
  await app.actions.newChat("w");
  const listedEfforts = ["", ...efforts.slice(0, -1)]; // (Claude's own first, as every agent's)
  assert.deepEqual(forms[0].entries[0].options.efforts.map((e) => e.value), listedEfforts);
  assert.equal(forms[0].entries[0].options.efforts[6].detail, ULTRACODE_DETAIL, "it says what it is");
  assert.deepEqual(app.opened[0][5], { model: "opus", effort: "ultracode", mode: "" });
  assert.deepEqual(chatOptionArgsOf(app.opened[0][5] as ChatStartOptions), ["--model", "opus", "--effort", "ultracode"]);
  // a terminal, and a task with no window
  answers.push(ultracode({ place: "terminal" }));
  await app.actions.newChat("w");
  assert.deepEqual(app.helpers.at(-1), ["jump.py", ["--new-chat", ".claude-work", "--cwd", "/w/app", "--model", "opus", "--effort", "ultracode"]]);
  answers.push(ultracode({ task: "Fix it", when: "background" }));
  await app.actions.newChat("w");
  assert.deepEqual(app.helpers.at(-1), ["jump.py", ["--new-chat", ".claude-work", "--cwd", "/w/app", "--bg", "--model", "opus", "--effort", "ultracode", "--prompt", "Fix it"]]);
  // an SSH host's, in a terminal there: with no task, and with one (remote.py --task: the host starts it)
  answers.push(ultracode({ place: "terminal", folder: { kind: "home" } }));
  await app.actions.newChat("w", "lab");
  assert.deepEqual(app.helpers.at(-1), ["remote.py", ["--open", "lab", "cd /home/me 2>/dev/null; claude --model opus --effort ultracode"]]);
  answers.push(ultracode({ place: "terminal", folder: { kind: "home" }, task: "Fix it" }));
  await app.actions.newChat("w", "lab");
  const [script, args] = app.helpers.at(-1)!;
  assert.deepEqual([script, args.slice(0, 2), args.slice(args.indexOf("--model"))], ["remote.py", ["--task", "lab"], ["--model", "opus", "--effort", "ultracode", "--prompt", "Fix it"]]);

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

// The agents' host as New Chat uses it (the actions' agents(), and the one only read once it's made), with what it
// was asked: the chats it started (each answered with its key, "s1" its session), the sign-ins it ran; made: it's
// made already; signedOut: the "machine|agent"s whose agent said it isn't signed in; ways: the ways to sign in it
// offers; refuse: a start's answer (none: started); unsent: why a start's first message wasn't sent;
// missed: what it started with that the agent didn't take (refused: of those, what it said no to; held: its message not
// sent for that). This computer has
// Gemini CLI on PATH
const agentsOf = (actions: Actions, o: { made?: boolean; signedOut?: string[]; ways?: AuthAction[]; refuse?: { ok: false; message: string; signIn?: AuthAction[] }; unsent?: string; missed?: string[]; refused?: string[]; held?: boolean } = {}) => {
  const started: StartChat[] = [];
  const signIns: string[][] = [];
  let made = o.made ? 1 : 0;
  const acp = {
    start: async (s: StartChat) => (started.push(s), o.refuse ?? { ok: true, key: chatKeyOf(s.machine, s.agent, "s1"), ...(o.unsent ? { unsent: o.unsent } : {}), ...(o.missed ? { missed: o.missed } : {}),
                                                                      ...(o.refused ? { refused: o.refused } : {}), ...(o.held ? { held: true } : {}) }),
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

// This computer with npx on PATH and no agent, a home of its own, its yeses in a state folder of its own
const bareHere = (actions: Actions) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "talpy-den-test-setup-"));
  after(() => fs.rmSync(root, { recursive: true, force: true }));
  const bin = path.join(root, "bin");
  fs.mkdirSync(bin);
  fs.writeFileSync(path.join(bin, "npx"), "#!/bin/sh\n", { mode: 0o755 });
  actions.agentEnv = { PATH: bin, HOME: path.join(root, "home") };
  actions.agentStateDir = path.join(root, "state");
  return { consent: () => new Consent(path.join(root, "state", CONSENT_FILE)) };
};

// Every machine has answered the dialog's search (none still checked)
const looked = (later: NewChatForms) => later.last.machines.every((m) => !m.note.startsWith("Checking"));
// The dialog's answers, one after the other, each given once every machine has answered: the form then (forms); none
// left: closed
const answering = (fake: FakeHost) => {
  const forms: NewChatForm[] = [];
  const answers: ((form: NewChatForm) => NewChatAnswer | undefined)[] = [];
  fake.answer.newChat = async (_, later) => {
    await until(() => looked(later!));
    forms.push(later!.last);
    return answers.shift()?.(later!.last);
  };
  return { forms, answers };
};
// The dialog's list: each entry's name and machine; each machine's note
const listed = (f: NewChatForm) => f.entries.map((e) => [e.name, e.machine]);
const notes = (f: NewChatForm) => f.machines.map((m) => [m.label, m.note]);

// The hosts' answers held till let go (setup's hold)
const held = () => {
  let go!: () => void;
  const hold = new Promise<void>((resolve) => (go = resolve));
  return { hold, go: () => go() };
};

// This computer's look held till let go (held()'s hold), then as it is: always later than New Chat's wait for it
const heldHere = (hold: Promise<unknown>): typeof findAgents => async (m, agents, deps) => {
  if (m.kind === "here") await hold;
  return findAgents(m, agents, deps);
};

test("New chat's list: each machine's Claude first, then the agents you added that can start there; this computer's answer in, each host's told as it comes", async () => {
  const hosts = held();
  const app = setup({ client: "app", groups: [withFolders()], hostGroups: [work("lab")], answering: ["lab", "box"],
                      which: { lab: { goose: "/opt/tools/bin/goose" }, box: null }, hold: hosts.hold });
  app.fake.values.set("agents", { gemini: true, goose: true, nobody: true });
  const acp = agentsOf(app.actions);
  let last: NewChatForm | undefined;
  app.fake.answer.newChat = async (_, later) => {
    hosts.go();
    await until(() => looked(later!));
    last = later!.last;
    return undefined;
  };
  await app.actions.newChat();
  const first = app.fake.recorded.newChats[0];
  assert.deepEqual([listed(first), notes(first)], [[["Claude", ""], ["Gemini CLI", ""], ["Claude", "lab"]],
    [["This computer", ""], ["lab", "Checking lab…"], ["box", "Checking box…"]]], "as it opens: this computer's answer, no host's waited for");
  assert.deepEqual([listed(last!), notes(last!)], [[["Claude", ""], ["Gemini CLI", ""], ["Claude", "lab"], ["goose", "lab"]],
    [["This computer", ""], ["lab", ""], ["box", "box didn't answer."]]], "each only where it can start: goose isn't installed here");
  assert.equal(last!.entry, last!.entries[0].id, "it opens on Claude");
  // an agent's folders on its machine (Claude's there), Talpy Chat alone, now alone
  const [here, lab] = [last!.entries[1], last!.entries[3]];
  assert.deepEqual([here.account.folders.map((f) => [f.path, f.talpy, f.background]), here.account.home?.path, here.account.other, here.command],
    [[["/w/app", "", false], ["/w/notes", "", false]], os.homedir(), "choose", GEMINI_BIN]);
  assert.deepEqual([here.account.places.map((p) => p.place), here.account.later, here.account.limit, here.account.needsTask], [["talpy"], false, "", ""]);
  assert.deepEqual([lab.account.folders, lab.account.home?.path, lab.account.homeDir, lab.account.other], [[], "/home/me", "/home/me", "type"]);
  assert.equal(acp.made(), 0, "the agents' host isn't made for it");
});

test("nothing added: Claude alone, whatever is installed; none is looked for", async () => {
  for (const client of ["app", "vscode"] as const) {
    const s = setup({ client, groups: [withFolders()], hostGroups: [work("lab")], answering: ["lab"], which: { lab: { goose: "/usr/bin/goose" } } });
    agentsOf(s.actions);
    s.actions.agentFind = async () => assert.fail("nothing looked for");
    await s.actions.newChat();
    assert.deepEqual([listed(s.fake.recorded.newChats[0]), notes(s.fake.recorded.newChats[0])], [[["Claude", ""], ["Claude", "lab"]], [["This computer", ""], ["lab", ""]]]);
  }
});

test("a slow look here: New Chat goes ahead without waiting, and what's found fills in", async () => {
  // Claude at once, the machine said to be checked, then a newer form
  const look = held();
  const app = setup({ client: "app", groups: [withFolders()] });
  app.fake.values.set("agents", { gemini: true });
  agentsOf(app.actions);
  app.actions.agentFind = heldHere(look.hold);
  app.actions.agentLookMs = 50;
  let filled: NewChatForm | undefined;
  app.fake.answer.newChat = async (_, later) => {
    look.go();
    await until(() => later!.last.entries.length === 2);
    filled = later!.last;
    return undefined;
  };
  await app.actions.newChat();
  const first = app.fake.recorded.newChats[0];
  assert.deepEqual([listed(first), notes(first), listed(filled!), notes(filled!)],
    [[["Claude", ""]], [["This computer", "Checking this computer…"]], [["Claude", ""], ["Gemini CLI", ""]], [["This computer", ""]]]);
  // the next New Chat… has what was found, at once
  assert.ok(foundKept(HERE, [registryAgent("gemini")!])?.length);
  app.fake.answer.newChat = () => undefined;
  await app.actions.newChat();
  assert.deepEqual(listed(app.fake.recorded.newChats[1]), [["Claude", ""], ["Gemini CLI", ""]]);
});

test("a machine's recent folders are every agent's there, the newest first, for each agent; a host's home folder is as its status says it", async () => {
  const project = (name: string, lastUsed: number, more: Partial<Project> = {}): Project => ({ path: `/w/${name}`, short: `~/${name}`, lastUsed, ...more });
  const work2 = { ...withFolders(), projects: [project("app", 50, { trusted: true }), project("notes", 10, { trusted: false })] } as Group;
  const personal = { ...work(), id: "p", title: "personal", name: "personal", projects: [project("site", 40, { trusted: true })] } as Group;
  const agentFolders = {
    "": [{ path: "/w/go", short: "/w/go", lastUsed: 60 }, { path: "/w/notes", short: "/w/notes", lastUsed: 45 }, { path: os.homedir(), short: "~", lastUsed: 70 },
         { path: "/w/app/.claude/worktrees/x", short: "", lastUsed: 80 }],
    lab: [{ path: "/home/me/old", short: "", lastUsed: 1 }, { path: "/home/me/web", short: "", lastUsed: 2 }],
  };
  // (lab has no Claude account)
  const s = setup({ client: "app", groups: [work2, personal], hosts: [{ name: "lab", ok: true, result: { groups: [], home: "/home/me" } }],
                    answering: ["lab"], which: { lab: { gemini: "/opt/gemini/bin/gemini" } }, agentFolders });
  s.fake.values.set("agents", { gemini: true });
  agentsOf(s.actions);
  const { forms } = answering(s.fake);
  await s.actions.newChat(undefined, "lab");
  await until(() => forms.length === 1);
  const folders = (machine: string) => forms[0].entries.filter((e) => e.machine === machine).map((e) => [e.name, e.account.folders.map((f) => f.path)]);
  const here = ["/w/go", "/w/app", "/w/notes", "/w/site"];
  assert.deepEqual(folders(""), [["Claude (work)", here], ["Claude (personal)", here], ["Gemini CLI", here]]);
  const lab = forms[0].entries.find((e) => e.machine === "lab")!.account;
  assert.deepEqual([lab.folders.map((f) => f.short), lab.home?.path, lab.homeDir], [["~/web", "~/old"], "/home/me", "/home/me"]);
  // (a folder Claude never had a chat in: whether it's trusted is asked once it's picked)
  const [mine, theirs] = forms[0].entries;
  assert.deepEqual([mine, theirs].map((e) => e.account.folders.map((f) => f.talpy !== "")), [[false, false, true, false], [false, false, false, false]]);
});

test("two model servers with one name (the settings file's): each an entry of its own, on each machine", async () => {
  const s = setup({ groups: [withFolders()], hostGroups: [work("lab")], answering: ["lab"] });
  s.fake.values.set("modelServers", [{ name: "Work", url: "https://a.example/v1" }, { name: "Work", url: "https://b.example/v1" }]);
  agentsOf(s.actions);
  s.actions.agentFind = async () => [{ agentId: "opencode", bin: "opencode", path: "/opt/opencode/bin/opencode" }];
  const { forms } = answering(s.fake);
  await s.actions.newChat();
  const works = forms[0].entries.filter((e) => e.name === "Work (OpenCode)");
  assert.deepEqual([works.map((e) => e.machine), new Set(works.map((e) => e.id)).size], [["", "", "lab", "lab"], 4]);
});

test("no Claude account: New Chat has the agents alone; nothing ready anywhere: Add Agent… is what's left", async () => {
  const alone = setup({ client: "app", groups: [] });
  alone.fake.values.set("agents", { gemini: true });
  agentsOf(alone.actions);
  alone.fake.answer.newChat = () => undefined;
  await alone.actions.newChat();
  const form = alone.fake.recorded.newChats[0];
  assert.deepEqual([listed(form), form.entry], [[["Gemini CLI", ""]], idOf(form, "acp:gemini")]);

  // only lab may have one: nothing to pick as it opens, then lab's; cancelled meanwhile, the task typed is kept
  const hosts = held();
  const lab = setup({ client: "app", groups: [], answering: ["lab"], which: { lab: { gemini: "/opt/gemini/bin/gemini" } }, hold: hosts.hold });
  lab.fake.values.set("agents", { gemini: true });
  agentsOf(lab.actions);
  lab.actions.agentEnv = NO_AGENTS;
  let later: NewChatForm | undefined;
  lab.fake.answer.newChat = async (f, forms) => {
    hosts.go();
    await until(() => forms!.last.entries.length === 1);
    later = forms!.last;
    return answer(f, { go: false, task: "Fix it", folder: { kind: "none" } });
  };
  await lab.actions.newChat();
  assert.deepEqual([lab.fake.recorded.newChats[0].entries, lab.fake.recorded.newChats[0].entry, listed(later!), later!.machine], [[], "", [["Gemini CLI", "lab"]], "lab"]);
  lab.fake.answer.newChat = () => undefined;
  await lab.actions.newChat();
  assert.deepEqual([lab.fake.recorded.newChats[1].task, lab.errors], ["Fix it", []], "the task kept");

  // nothing at all: its Add Agent… opens the Agents page's window for it, on the machine picked
  const nobody = setup({ client: "app", groups: [] });
  nobody.fake.answer.newChat = (f) => ({ ...answer(f, { go: false }), add: true });
  await nobody.actions.newChat();
  assert.deepEqual([nobody.fake.recorded.newChats[0].entries, nobody.fake.recorded.settingsOpened, nobody.errors], [[], ["addAgent:"], []]);
});

test("the agent New Chat starts with: the default you set, on its machine, listed first there", async () => {
  const app = setup({ client: "app", groups: [withFolders()], hostGroups: [work("lab")], answering: ["lab"], which: { lab: { gemini: "/opt/gemini/bin/gemini" } } });
  app.fake.values.set("agents", { gemini: true });
  app.fake.values.set("newChatAgent", "gemini");
  app.fake.values.set("agentStartsWith", { gemini: { model: "flash" } });
  app.fake.values.set("starredModels", { gemini: ["flash"] });
  agentsOf(app.actions);
  const { forms } = answering(app.fake);
  await app.actions.newChat();
  assert.deepEqual([forms[0].entry, forms[0].entries.map((e) => [e.name, e.machine, e.isDefault])],
    [idOf(forms[0], "acp:gemini"), [["Gemini CLI", "", true], ["Claude", "", false], ["Gemini CLI", "lab", true], ["Claude", "lab", false]]]);
  const gemini = forms[0].entries[0];
  assert.deepEqual([gemini.starts, gemini.starred], [{ model: "flash", effort: "", mode: "" }, ["flash"]]);
  // (on lab: the default there; a machine asked for with none ready there: the dialog opens on it all the same)
  await app.actions.newChat(undefined, "lab");
  assert.deepEqual([forms[1].entry, forms[1].machine], [idOf(forms[1], "acp:gemini", "lab"), "lab"]);
  await app.actions.newChatWith("acp:gemini", "lab");
  await app.actions.newChatWith("claude-code", "");
  assert.deepEqual([forms[2].entry, forms[3].machine], [idOf(forms[2], "acp:gemini", "lab"), ""]);
});

// No default agent set: the agent and account the last chat was started with, wherever that was, on the machine asked for
// its last one there; one that isn't ready now, the one before it. What it started with comes with it, but never a mode
// that asks nothing
test("New Chat opens on the agent and account used last, with what that chat started with; a default you set comes before it", async () => {
  const second = { ...withFolders(), id: "p", title: "personal", name: "personal" } as Group;
  const app = setup({ client: "app", groups: [withFolders(), second], hostGroups: [work("lab")], answering: ["lab"], which: { lab: { gemini: "/opt/gemini/bin/gemini" } } });
  app.fake.values.set("agents", { gemini: true });
  agentsOf(app.actions);
  const kept = new KeptOptions(stateDir);
  const option = (id: string, category: string, value: string) => ({ id, name: id, category, type: "select" as const, value: "", options: [{ value, name: value }] });
  kept.note("lab", "acp:gemini", [option("model", "model", "pro"), option("mode", "mode", "yolo")], false);
  const { forms, answers } = answering(app.fake);
  const opened = () => { const e = forms.at(-1)!.entries.find((x) => x.id === forms.at(-1)!.entry)!; return [e.name, e.machine]; };
  const start = async (entry: (f: NewChatForm) => string, change: Partial<NewChatAnswer> = {}) => {
    answers.push((f) => answer(f, { entry: entry(f), task: "Go", ...change }));
    await app.actions.newChat();
  };
  await start((f) => f.entries.find((e) => e.name === "Claude (personal)")!.id, { place: "terminal" });
  await app.actions.newChat();
  assert.deepEqual([app.errors, opened()], [[], ["Claude (personal)", ""]]);
  await start((f) => idOf(f, "acp:gemini", "lab"), { model: "pro", mode: "yolo" });
  await until(() => app.fake.values.has("agentStartsWith"));
  await app.actions.newChat();
  assert.deepEqual(opened(), ["Gemini CLI", "lab"]);
  const gemini = forms.at(-1)!.entries.find((e) => e.agent === "acp:gemini")!;
  assert.deepEqual([gemini.starts, gemini.recent], [{ model: "pro", effort: "", mode: "" }, ["pro"]], "its mode was that chat's alone");
  // (a model only another machine's agent has isn't what the next one here starts with, and is kept)
  kept.note("", "acp:gemini", [option("model", "model", "flash")], false);
  kept.note("lab", "acp:gemini", [option("model", "model", "ultra")], false);
  app.fake.values.set("agentStartsWith", { gemini: { model: "flash" } });
  await start((f) => idOf(f, "acp:gemini", "lab"));
  const onLab = () => forms.at(-1)!.entries.find((e) => e.id === "lab\tacp:gemini")!.starts.model;
  assert.deepEqual([onLab(), app.fake.values.get("agentStartsWith")], ["", { gemini: { model: "flash" } }]);
  app.fake.values.set("agentStartsWith", { gemini: { model: "of-your-own" } });
  await app.actions.newChat();
  assert.equal(onLab(), "of-your-own");
  await app.actions.newChat(undefined, "");
  assert.deepEqual(opened(), ["Claude (personal)", ""], "asked for here");
  // (lab answers once the dialog is open on the last one used here: it stays there, neither lab's nor the default account)
  const hosts = held();
  const slow = setup({ client: "app", groups: [withFolders(), second], hostGroups: [work("lab")], answering: ["lab"], which: { lab: { gemini: "/opt/gemini/bin/gemini" } }, hold: hosts.hold });
  slow.fake.values.set("agents", { gemini: true });
  await slow.fake.state.update("talpyDen.newChat.last", app.fake.state.get("talpyDen.newChat.last", []));
  agentsOf(slow.actions);
  const seen: string[] = [];
  slow.fake.answer.newChat = async (f, later) => {
    const name = (x: NewChatForm) => x.entries.find((e) => e.id === x.entry)!.name;
    seen.push(name(f));
    hosts.go();
    await until(() => later!.last.entries.some((e) => e.id === "lab\tacp:gemini"));
    seen.push(name(later!.last));
    return undefined;
  };
  await slow.actions.newChat();
  assert.deepEqual(seen, ["Claude (personal)", "Claude (personal)"]);
  app.fake.values.delete("agents");
  await app.actions.newChat();
  assert.deepEqual(opened(), ["Claude (personal)", ""], "Gemini CLI isn't added anymore");
  app.fake.values.set("newChatAgent", "claude-code");
  await app.actions.newChat();
  assert.deepEqual(opened(), ["Claude (work)", ""]);
  kept.forget(["acp:gemini"]);
});

test("a mode that goes ahead with everything is known by its id or its words, one that still asks by neither", () => {
  const modes = [...CLAUDE_OPTIONS.modes, { value: "auto-approve", label: "Auto Approve" }, { value: "go", label: "Auto", detail: "Automatically approve tool calls" },
    { value: "x", label: "Allow all" }, { value: "auto_edit", label: "Auto Edit", detail: "Auto-approve edit tools" }, { value: "smart", label: "Smart", detail: "Ask only for sensitive tool calls" },
    { value: "approve", label: "Approve", detail: "Ask before every tool call" }, { value: "yolo", label: "YOLO" }];
  assert.deepEqual(modes.filter((m) => asksNothing(m.value, modes)).map((m) => m.value), ["bypassPermissions", "auto-approve", "go", "x", "yolo"]);
});

test("New Chat starts the chat though what it started with can't be kept", async () => {
  const app = setup({ client: "app", groups: [withFolders()] });
  app.fake.settings.update = async () => { throw new Error("read-only file system"); };
  const { answers } = answering(app.fake);
  answers.push((form) => answer(form, { task: "Go", place: "terminal", model: "sonnet" }));
  await app.actions.newChat();
  assert.deepEqual([app.helpers.length, app.errors], [1, []]);
});

// No chat started yet, no default set: the agent added last, else the first by name, Claude one of them; what's used last
// is listed first from then on
test("New Chat, none used yet, opens on the agent added last, else the first by name; the agents are listed by name, the one used last first", async () => {
  const app = setup({ client: "app", groups: [withFolders()] });
  app.fake.values.set("agents", { gemini: true });
  agentsOf(app.actions);
  const { forms, answers } = answering(app.fake);
  const now = () => { const f = forms.at(-1)!; return [f.entries.find((e) => e.id === f.entry)?.name, f.entries.map((e) => e.name)]; };
  await app.actions.newChat();
  assert.deepEqual(now(), ["Claude", ["Claude", "Gemini CLI"]]);
  await noteAdded(app.fake, "gemini");
  await app.actions.newChat();
  assert.deepEqual(now(), ["Gemini CLI", ["Claude", "Gemini CLI"]]);
  await noteUsed(app.fake, forms[0].entries[0].id);
  await app.actions.newChat();
  assert.deepEqual(now(), ["Claude", ["Claude", "Gemini CLI"]]);
  answers.push((f) => answer(f, { entry: idOf(f, "acp:gemini"), task: "Go" }));
  await app.actions.newChat();
  await app.actions.newChat();
  assert.deepEqual([app.errors, now()], [[], ["Gemini CLI", ["Gemini CLI", "Claude"]]]);
});

test("a machine's agents by name: Claude's accounts together, the default one first, model servers last, what New Chat starts with on top", () => {
  const e = (id: string, agent: string, name: string, change = {}) => ({ id, agent: agent as AgentId, name, isDefault: false, ...change });
  const all = [e("w", "claude-code", "Claude (work)"), e("s", "acp:server-1", "Box (OpenCode)"), e("p", "claude-code", "Claude (personal)", { defaultAccount: true as const }),
    e("q", "acp:qwen-code", "Qwen Code"), e("a", "acp:auggie", "Auggie CLI"), e("c", "acp:codex-acp", "Codex")];
  assert.deepEqual(inOrder(all).map((x) => x.id), ["a", "p", "w", "c", "q", "s"]);
  assert.deepEqual(inOrder(all, ["elsewhere", "w", "q"]).map((x) => x.id), ["w", "a", "p", "c", "q", "s"]);
  assert.deepEqual(inOrder(all.map((x) => (x.id === "s" ? { ...x, isDefault: true } : x)), ["w"]).map((x) => x.id), ["s", "a", "p", "w", "c", "q"]);
});

// The agent New Chat starts with can't start there (not installed): with Claude's accounts alone it opens on the
// machine's default one, not on the first one found
test("the agent New Chat starts with isn't ready: New Chat opens on the first one listed, of Claude's accounts the machine's default", async () => {
  const two = (host?: string) => [{ ...work(host), projects: withFolders().projects } as Group, { ...work(host), id: "p", title: "personal", name: "personal", defaultHere: true } as Group];
  for (const agent of ["", "claude-code", "goose"]) {
    const app = setup({ client: "app", groups: two(), hostGroups: two("lab"), answering: ["lab"], which: { lab: {} } });
    app.fake.values.set("agents", { goose: true });
    app.fake.values.set("newChatAgent", agent);
    const { forms } = answering(app.fake);
    await app.actions.newChat();
    await app.actions.newChat(undefined, "lab");
    const isDefault = agent === "claude-code";
    assert.deepEqual(forms.map((f) => { const e = f.entries.find((x) => x.id === f.entry); return [e?.name, e?.machine, e?.isDefault, e?.defaultAccount]; }),
      [["Claude (personal)", "", isDefault, true], ["Claude (personal)", "lab", isDefault, true]], agent);
  }
});

test("Start with an agent: its host starts the chat there, in the folder picked, with the task and what was picked; Talpy Chat opens on it", async () => {
  const app = setup({ client: "app", groups: [withFolders()], hostGroups: [work("lab")], answering: ["lab"], which: { lab: { gemini: "/opt/gemini/bin/gemini" } } });
  app.fake.values.set("agents", { gemini: true });
  app.fake.values.set("agentStartsWith", { gemini: { model: "flash" } });
  const acp = agentsOf(app.actions);
  const { forms, answers } = answering(app.fake);
  const gemini = (change: Partial<NewChatAnswer>, machine = "") => (form: NewChatForm) => answer(form, { entry: idOf(form, "acp:gemini", machine), ...change });
  answers.push(gemini({ task: "Fix the flaky test", folder: { kind: "listed", path: "/w/notes" } }));
  await app.actions.newChat();
  assert.deepEqual(acp.started.map((s) => [s.machine, s.agent, s.cwd, s.launch.kind, s.launch.argv, s.text, s.with]),
    [[{ kind: "here" }, "acp:gemini", "/w/notes", "own", [GEMINI_BIN, "--acp"], "Fix the flaky test", { model: "flash", effort: "", mode: "" }]]);
  assert.deepEqual(app.fake.recorded.progress, [{ where: "window", title: "Starting Gemini CLI…" }]);
  assert.deepEqual(openedChats(app.opened), [["open", "acp||acp:gemini|s1", "acp:gemini", undefined, "chat"]]);
  assert.deepEqual([app.helpers, app.fake.recorded.updates, app.errors], [[], [], []], "nothing of Claude's, nothing kept for Claude's next chat");
  // a folder chosen, no task: it starts with none; the task typed and started isn't offered again
  answers.push(gemini({ folder: { kind: "chosen", path: "/srv/new" } }));
  await app.actions.newChat();
  assert.deepEqual([forms[1].task, acp.started[1].cwd, acp.started[1].text], ["", "/srv/new", undefined]);
  // on lab, where it's found: a folder typed there, its home known from Claude's account there; each says the command
  // it starts with (the one used last first). Found outside the agents' folders, it may be another program: asked about first; declined, nothing starts
  assert.deepEqual(forms[1].entries.map((e) => [e.machine, e.command ?? ""]), [["", GEMINI_BIN], ["", ""], ["lab", ""], ["lab", "/opt/gemini/bin/gemini"]]);
  const onLab = gemini({ folder: { kind: "typed", text: "~/proj" } }, "lab");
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

// A first message that didn't go is said with where it is: in the reply box of the chat that started, or, with none
// started, kept for the next New Chat, whose task it is then (a summary of Continue With… as you changed it, too)
test("Start with an agent: a first message that isn't sent is in the chat's reply box, saying why; an effort it didn't take is said", async () => {
  const app = setup({ client: "app", groups: [withFolders()] });
  app.fake.values.set("agents", { gemini: true });
  agentsOf(app.actions, { unsent: "Gemini CLI didn't answer.", missed: ["effort"] });
  const { forms, answers } = answering(app.fake);
  answers.push((form) => answer(form, { entry: idOf(form, "acp:gemini"), task: "Fix the flaky test", folder: { kind: "listed", path: "/w/notes" } }));
  await app.actions.newChat();
  assert.deepEqual(openedChats(app.opened), [["draft", "acp||acp:gemini|s1", "acp:gemini", undefined, "Fix the flaky test"]]);
  assert.deepEqual(app.errors, ["Your message wasn't sent. Gemini CLI didn't answer. It's in the reply box."]);
  assert.deepEqual(app.fake.recorded.messages.map((m) => m.text), ["Gemini CLI didn't take the reasoning effort picked. The chat started with its own default."]);
  await app.actions.newChat();
  assert.equal(forms[1].task, "", "in one place");
});

test("Start with an agent that starts no chat: the message is the next New Chat's task, and it says so; a summary of Continue With… too", async () => {
  const start = async (going: boolean, o: Parameters<typeof agentsOf>[1], noChat = false) => {
    const app = setup({ client: "app", groups: [{ ...withFolders(), sessions: [parser] } as unknown as Group] });
    app.fake.values.set("agents", { gemini: true });
    agentsOf(app.actions, o);
    readBy(app.actions);
    if (noChat) app.actions.agents = ((agents) => () => { const acp = agents!()!; app.actions.panes = undefined; return acp; })(app.actions.agents);
    const { forms, answers } = answering(app.fake);
    answers.push((f) => answer(f, { entry: idOf(f, "acp:gemini"), task: "Mine, as I typed it" }));
    await (going ? app.actions.continueWith(parser as unknown as ChatRef) : app.actions.newChat());
    await app.actions.newChat();
    return [[...app.errors, ...app.fake.recorded.messages.map((m) => m.text)], app.opened, forms[1].task];
  };
  for (const going of [false, true]) {
    const kept = (said: string) => [[`${said} Your message is kept for the next New Chat.`], [], "Mine, as I typed it"];
    assert.deepEqual(await start(going, { refuse: { ok: false, message: "Gemini CLI didn't answer." } }), kept("Gemini CLI didn't answer."));
    assert.deepEqual(await start(going, { refuse: { ok: false, message: "Gemini CLI couldn't start a chat: no quota" } }), kept("Gemini CLI couldn't start a chat: no quota."));
    assert.deepEqual(await start(going, { refuse: { ok: false, message: "Sign in to Gemini CLI first.", signIn: [OAUTH] } }), kept("Sign in to Gemini CLI first."));
    assert.deepEqual(await start(going, { unsent: "The agent ended." }, true), [["Your message wasn't sent. The agent ended. It's kept for the next New Chat."], [], "Mine, as I typed it"], "no Talpy Chat to show it");
  }
});

test("Continue With… on a Claude account: a question you cancel keeps the summary as you changed it; once it's gone, the task typed before is there again", async () => {
  const app = setup({ client: "app", groups: [{ ...withFolders(), sessions: [parser] } as unknown as Group],
                      answers: [{ path: "/w/pay", short: "~/pay", trusted: false, trustQuestion: "Is this a project you trust?" }, { path: "/w/pay", short: "~/pay", trusted: true }] });
  readBy(app.actions);
  const { forms, answers } = answering(app.fake);
  answers.push((f) => ({ ...answer(f, { task: "Typed before" }), go: false }), (f) => answer(f, { task: "The summary, changed" }), () => undefined);
  await app.actions.newChat();
  await app.actions.continueWith(parser as unknown as ChatRef);
  assert.deepEqual([app.fake.recorded.messages.map((m) => m.text), app.opened], [["Trust ~/pay?"], []], "cancelled");
  await app.actions.newChat();
  assert.equal(forms[2].task, "The summary, changed");
  answers.push((f) => ({ ...answer(f, { task: "Typed before" }), go: false }), (f) => answer(f, { task: "The summary, changed" }));
  await app.actions.newChat();
  await app.actions.continueWith(parser as unknown as ChatRef);
  assert.deepEqual(app.opened.map((o) => o[2]), ["The summary, changed"]);
  await app.actions.newChat();
  assert.equal(forms[5].task, "Typed before");
});

// The agent hasn't the permission mode or the model picked, or refused it: the chat opens with the message in its reply
// box, unsent, and one line says so
test("Start with an agent that doesn't take the permission mode or the model picked: the message is in the reply box, not sent", async () => {
  const said = async (o: { missed: string[]; refused?: string[] }, starts: Record<string, string>, task = "Fix the flaky test") => {
    const app = setup({ client: "app", groups: [withFolders()] });
    app.fake.values.set("agents", { gemini: true });
    app.fake.values.set("agentStartsWith", { gemini: starts });
    agentsOf(app.actions, { ...o, ...(task ? { held: true } : {}) });
    const { forms, answers } = answering(app.fake);
    answers.push((form) => answer(form, { entry: idOf(form, "acp:gemini"), task }));
    await app.actions.newChat();
    await app.actions.newChat();
    return [app.opened.map((x) => [x[0], (x[1] as ChatRef).key, x[2]]), app.fake.recorded.messages.map((m) => m.text), app.errors, forms[1].task];
  };
  const drafted = [["draft", "acp||acp:gemini|s1", "Fix the flaky test"]];
  assert.deepEqual(await said({ missed: ["mode"] }, { mode: "plan" }), [drafted, ["Gemini CLI has no plan mode here, so your message wasn't sent. It's in the reply box."], [], ""]);
  assert.deepEqual(await said({ missed: ["model"] }, { model: "flash" }), [drafted, ["Gemini CLI has no flash model here, so your message wasn't sent. It's in the reply box."], [], ""]);
  assert.deepEqual(await said({ missed: ["model", "effort", "mode"], refused: ["mode"] }, { model: "flash", effort: "high", mode: "plan" }),
    [drafted, ["Gemini CLI has no flash model and no high effort here and didn't take plan mode, so your message wasn't sent. It's in the reply box."], [], ""]);
  assert.deepEqual(await said({ missed: ["mode"] }, { mode: "plan" }, ""),
    [[["open", "acp||acp:gemini|s1", "chat"]], ["Gemini CLI didn't take the permission mode picked. The chat started with its own default."], [], ""], "nothing to send: said, as an effort is");
});

// goose set to a model of this computer's Ollama, which runs with it alone: no Ollama answering, that model gone from it,
// or a host's goose, and nothing starts (never on goose's own model); Ollama answering, it starts with that model's
// launch, asked for as New Chat closes too
test("goose set to an Ollama model starts with that model alone: Ollama not answering, it says so and nothing starts", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "talpy-den-test-goose-"));
  after(() => fs.rmSync(root, { recursive: true, force: true }));
  const bin = path.join(root, ".local", "bin");
  fs.mkdirSync(bin, { recursive: true });
  fs.writeFileSync(path.join(bin, "goose"), "#!/bin/sh\n", { mode: 0o755 });
  const started = async (models: string[] | null, machine = "") => {
    const app = setup({ client: "app", groups: [withFolders()], hostGroups: [{ ...withFolders(), host: "lab" } as unknown as Group], answering: ["lab"], which: { lab: { goose: "/home/me/.local/bin/goose" } } });
    app.fake.values.set("agents", { goose: true });
    app.fake.values.set("agentStartsWith", { goose: { model: "ollama:qwen2.5-coder" } });
    const acp = agentsOf(app.actions);
    app.actions.agentEnv = { PATH: bin, HOME: root };
    const look = held();
    app.actions.agentOllama = async (url) => (await look.hold, models && { url, models });
    app.fake.answer.newChat = async (_, later) => {
      await until(() => later!.last.machines.every((m) => !m.note) && !!idOf(later!.last, "acp:goose", machine));
      setTimeout(look.go, 20); // (Ollama's answer comes once the dialog closed)
      return answer(later!.last, { entry: idOf(later!.last, "acp:goose", machine), task: "Read the notes" });
    };
    app.fake.answer.message = (_, actions) => actions[0];
    await app.actions.newChat();
    const task = app.fake.recorded.newChats.length;
    app.fake.answer.newChat = () => undefined;
    await app.actions.newChat();
    return [acp.started.map((s) => [s.with?.model, s.launch.env.GOOSE_PROVIDER, s.launch.env.GOOSE_MODEL]), app.errors, app.fake.recorded.newChats[task].task];
  };
  assert.deepEqual(await started(["qwen2.5-coder"]), [[["", "ollama", "qwen2.5-coder"]], [], ""]);
  assert.deepEqual(await started(null), [[], ["goose wasn't started: Ollama isn't answering on this computer, and its model qwen2.5-coder runs there. Your message is kept for the next New Chat."], "Read the notes"]);
  assert.deepEqual(await started(["llama3"]), [[], ["goose wasn't started: Ollama on this computer has no model qwen2.5-coder anymore. Pick another model. Your message is kept for the next New Chat."], "Read the notes"]);
  assert.deepEqual(await started(["qwen2.5-coder"], "lab"), [[["", undefined, undefined]], [], ""], "New Chat offers goose's own default there");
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
    w.fake.values.set("modelServers", [server]);
    w.actions.agentEnv = { PATH: tools, HOME: home };
  }
  const start = (w: typeof app, url: string) => answering(w.fake).answers.push((form) => {
    assert.deepEqual(listed(form), [["Claude", ""], [url === a ? "Mine (OpenCode)" : "Theirs (OpenCode)", ""]], "this window's alone");
    return answer(form, { entry: form.entries[1].id, folder: { kind: "listed", path: "/w/notes" } });
  });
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

// An agent not installed starts all the same with your own command (this computer's), or through npx once you allowed
// its launch and npx is found there: listed in New Chat, started that way
test("New chat: an agent with your own command, or with its npx launch allowed and npx found, is listed", async () => {
  const app = setup({ client: "app", groups: [withFolders()] });
  app.fake.values.set("agents", { gemini: true, goose: true });
  app.fake.values.set("agentCommands", { goose: ["/opt/goose/goose-acp", "acp"] });
  const acp = agentsOf(app.actions);
  const here = bareHere(app.actions);
  const { forms, answers } = answering(app.fake);
  await app.actions.newChat();
  assert.deepEqual(forms[0].entries.map((e) => [e.name, e.command ?? ""]), [["Claude", ""], ["goose", "/opt/goose/goose-acp acp"]], "npx found, its launch not allowed: not listed");
  here.consent().allow("gemini", registryAgent("gemini")!.version, "npx", []);
  answers.push((form) => answer(form, { entry: idOf(form, "acp:gemini") }), (form) => answer(form, { entry: idOf(form, "acp:goose") }));
  await app.actions.newChat();
  await app.actions.newChat();
  assert.deepEqual(forms[1].entries.map((e) => [e.name, e.command ?? ""]), [["Claude", ""], ["Gemini CLI", "npx -y @google/gemini-cli@0.73.0 --acp"], ["goose", "/opt/goose/goose-acp acp"]]);
  assert.deepEqual(acp.started.map((s) => [s.agent, s.launch.kind, s.launch.argv]), [
    ["acp:gemini", "npx", ["npx", "-y", "@google/gemini-cli@0.73.0", "--acp"]],
    ["acp:goose", "custom", ["/opt/goose/goose-acp", "acp"]],
  ]);
  assert.deepEqual(app.fake.recorded.messages, [], "neither asked about: your own command, a launch you allowed");
});

test("an agent offers Talpy Chat alone, and now alone: an answer it didn't offer starts nothing; one that wants a sign-in meanwhile says so", async () => {
  const app = setup({ client: "app", groups: [withFolders()] });
  app.fake.values.set("agents", { gemini: true });
  const acp = agentsOf(app.actions);
  const { answers } = answering(app.fake);
  const changes: Partial<NewChatAnswer>[] = [
    { place: "terminal" }, { when: "background" }, { when: "schedule" }, { model: "opus" },
    { folder: { kind: "typed", text: "~/x" } }, // (this computer's: chosen, not typed)
  ];
  for (const c of changes) {
    answers.push((f) => answer(f, { entry: idOf(f, "acp:gemini"), ...c }));
    await app.actions.newChat();
  }
  assert.deepEqual([acp.started, app.opened, app.helpers, app.fake.recorded.messages], [[], [], [], []], "nothing started");
  assert.deepEqual(app.errors, changes.map(() => "The chat wasn't started: what was picked isn't offered anymore. Open New Chat again."));
  // ready as it was picked, asking for a sign-in by the time it's answered: said, with its Sign In…
  const late = setup({ client: "app", groups: [withFolders()] });
  late.fake.values.set("agents", { gemini: true });
  const signedOut: string[] = [];
  const l = agentsOf(late.actions, { made: true, signedOut, ways: [OAUTH] });
  late.fake.answer.message = () => "Sign In…";
  late.fake.answer.newChat = (f) => (signedOut.push("|acp:gemini"), answer(f, { entry: idOf(f, "acp:gemini") }));
  await late.actions.newChat();
  assert.deepEqual(late.fake.recorded.messages.map((m) => [m.level, m.text, m.actions]), [["info", "Sign in to Gemini CLI first.", ["Sign In…"]]]);
  assert.deepEqual([l.signIns, l.started], [[["", "acp:gemini", "oauth"]], []]);
  // (known to be signed out: not listed, as Add Agent… has its Sign In…)
  const { forms } = answering(late.fake);
  await late.actions.newChat();
  assert.deepEqual(listed(forms[0]), [["Claude", ""]]);
});

test("a start an agent refuses for a sign-in offers its ways; any other failure is said, never logged with the agent's words", async () => {
  const gemini = (f: NewChatForm) => answer(f, { entry: idOf(f, "acp:gemini") });
  const refused = setup({ client: "app", groups: [withFolders()] });
  refused.fake.values.set("agents", { gemini: true });
  const r = agentsOf(refused.actions, { refuse: { ok: false, message: "Sign in to Gemini CLI first.", signIn: [OAUTH, API_KEY] }, ways: [OAUTH, API_KEY] });
  answering(refused.fake).answers.push(gemini);
  refused.fake.answer.message = () => "Sign In…";
  refused.fake.answer.pick = (items) => items[0];
  await refused.actions.newChat();
  assert.deepEqual(refused.fake.recorded.messages.map((m) => [m.level, m.text, m.actions]), [["warning", "Sign in to Gemini CLI first.", ["Sign In…"]]]);
  assert.deepEqual(refused.fake.recorded.picks.map((p) => [p.options?.title, p.items.map((i) => i.label)]), [["Sign in to Gemini CLI", ["Sign in with Google", "Use an API key"]]]);
  assert.deepEqual([r.signIns, refused.opened, refused.infos], [[["", "acp:gemini", "oauth"]], [], ["Signed in to Gemini CLI."]]);

  const failed = setup({ client: "app", groups: [withFolders()] });
  failed.fake.values.set("agents", { gemini: true });
  agentsOf(failed.actions, { refuse: { ok: false, message: "Gemini CLI couldn't start a chat: quota of me@example.com" } });
  answering(failed.fake).answers.push(gemini);
  await failed.actions.newChat();
  assert.deepEqual([failed.errors, failed.opened], [["Gemini CLI couldn't start a chat: quota of me@example.com"], []]);
  assert.ok(!failed.fake.recorded.logs.some((l) => l.includes("example.com")), "not in the log");
});

// An agent's group as the dashboard lists it on a machine (its id: the agent and the machine)
const geminiOn = (host: string) => ({ ...work(host || undefined), id: `acp:gemini@${host}`, agent: "acp:gemini", name: "Gemini CLI" }) as unknown as Group;

// New Chat…'s agent code (agents/newChat.ts, loaded as first used) that can't be loaded or made: said, once a New
// Chat… needs it, and Claude's New Chat… goes on without the other agents; never a click that does nothing (a
// rejection nothing waits for). An agent's + on a group the dashboard doesn't show: nothing, its code never loaded
test("New chat's agent code that can't be loaded: said; an agent's + goes no further, Claude's New Chat goes on", async () => {
  const broken = () => {
    throw new Error("Cannot find module './agents/newChat'");
  };
  const app = setup({ client: "app", groups: [withFolders()] });
  app.actions.agentChatsCode = broken;
  app.fake.answer.newChat = () => undefined;
  await app.actions.newChat();
  assert.deepEqual([app.errors, listed(app.fake.recorded.newChats[0])], [[AGENTS_FAILED], [["Claude", ""]]]);
  assert.equal(AGENTS_FAILED, "Other coding agents couldn't be loaded here.", "Claude's New Chat goes on: the others' alone");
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

// Demo mode's made-up chats, in the agents' file too: one that can't be loaded, or is another build's, is said
test("Toggle Demo Data whose chats can't be loaded says so, in this window's words", () => {
  for (const [client, code, said] of [["app", "MODULE_NOT_FOUND", "The demo data couldn't be loaded here."], ["app", OTHER_BUILD, "Talpy Den was updated. Quit and reopen it, then try again."],
    ["vscode", OTHER_BUILD, "Talpy Den was updated. Quit and reopen the Talpy Den app, then try again."]] as const) {
    const { actions, dash, errors, fake } = setup({ client });
    Object.assign(dash, { toggleDemo: () => { throw Object.assign(new Error("not loaded"), { code }); } });
    actions.toggleDemo();
    assert.deepEqual([errors, fake.recorded.messages], [[said], []]);
  }
});

// A page names the group and the machine of an agent's +: taken only where the dashboard shows that agent's group, on
// this computer or a host or container whose last check answered; any other machine is never searched or asked
test("an agent's group's + from a page: only a group the dashboard shows, on a machine it lists; no other is searched", async () => {
  for (const client of ["vscode", "app"] as const) {
    const searched: string[] = [];
    const waited: string[] = [];
    const s = setup({ client, groups: [withFolders(), geminiOn("")], hostGroups: [work("lab"), geminiOn("lab")], answering: ["lab"],
                      which: { lab: { gemini: "/opt/gemini/bin/gemini" } } });
    s.fake.values.set("agents", { gemini: true });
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
    await asking;
    assert.ok(searched.includes("lab"), client);
  }
  // a host whose last check didn't answer: its group, shown as it was, isn't taken, and that's said (as a search there
  // would have); one the dashboard doesn't show still says nothing
  const quiet = setup({ groups: [withFolders()], hostGroups: [work("lab"), geminiOn("lab")], answering: [] });
  quiet.fake.values.set("agents", { gemini: true });
  await quiet.actions.newChat("acp:gemini@lab", "lab");
  await quiet.actions.newChat("acp:gemini@box", "box");
  assert.deepEqual([quiet.fake.recorded.quickPicks.length, quiet.fake.recorded.newChats.length, quiet.errors],
                   [0, 0, ["Gemini CLI can't start on lab: lab didn't answer its last check. Try again once it does."]]);
});

test("an agent's group's +: New Chat with that agent there, its machine checked meanwhile; the dialog opens on it", async () => {
  // (an agent whose chats show, but that isn't added: its + is there all the same)
  const app = setup({ client: "app", groups: [withFolders()], hostGroups: [work("lab"), geminiOn("lab")], answering: ["lab"], which: { lab: { gemini: "/opt/gemini/bin/gemini" } } });
  agentsOf(app.actions);
  const { forms } = answering(app.fake);
  await app.actions.newChat("acp:gemini@lab", "lab");
  assert.deepEqual([forms[0].entry, forms[0].machine], [idOf(forms[0], "acp:gemini", "lab"), "lab"]);

  // the agent gone from its machine: said, with Add Agent… there
  const goneApp = setup({ client: "app", groups: [], hostGroups: [geminiOn("lab")], answering: ["lab"], which: { lab: {} } });
  goneApp.fake.values.set("agents", { gemini: true });
  goneApp.actions.agentEnv = NO_AGENTS;
  goneApp.fake.answer.message = (_, actions) => actions[0];
  await goneApp.actions.newChat("acp:gemini@lab", "lab");
  assert.deepEqual([goneApp.fake.recorded.messages.map((m) => [m.text, m.actions]), goneApp.fake.recorded.settingsOpened, goneApp.errors],
    [[["Gemini CLI isn't installed on lab.", ["Add Agent…"]]], ["addAgent:lab"], []]);
});

// Asked for on a machine that hasn't answered yet (lab holds): the dialog waits on it there, saying so, and never opens on
// another agent or machine meanwhile; then it can start, or says why not
test("New chat asked for an agent on a machine still checked: it waits on it there, then it can start or says why not", async () => {
  for (const [found, problem] of [[{ gemini: "/opt/gemini/bin/gemini" }, undefined], [{}, "Gemini CLI isn't installed on lab."], [null, "Gemini CLI can't start on lab: lab didn't answer."]] as const) {
    for (const shown of [["lab"], []]) { // (the dashboard has lab's answer, or not yet)
      const hosts = held();
      const app = setup({ client: "app", groups: [withFolders()], hostGroups: [work("lab"), geminiOn("lab")], answering: shown, which: { lab: found }, hold: hosts.hold });
      app.fake.values.set("agents", { gemini: true });
      app.fake.values.set("newChatAgent", "gemini"); // (Gemini is here too, and the default)
      const acp = agentsOf(app.actions);
      const told: unknown[] = [];
      const say = (f: NewChatForm) => {
        const e = f.entries.find((x) => x.id === f.entry);
        told.push([f.machine, f.entry, e?.problem, ...(e?.pending ? ["pending"] : [])]);
      };
      app.fake.answer.newChat = async (_, later) => {
        say(later!.last);
        hosts.go();
        await until(() => looked(later!));
        say(later!.last);
        // (Start pressed on an older form of it: said, not started)
        return answer(later!.last, { task: "Fix it", folder: { kind: "typed", text: "~/proj" } });
      };
      app.fake.answer.message = () => (problem ? undefined : "Start");
      await (shown.length ? app.actions.newChat("acp:gemini@lab", "lab") : app.actions.newChatWith("acp:gemini", "lab"));
      const id = "lab\tacp:gemini";
      assert.deepEqual(told, [["lab", id, "Checking lab…", "pending"], ["lab", id, problem]]);
      assert.deepEqual(acp.started.map((s) => [s.machine, s.text]), problem ? [] : [[{ kind: "remote", ident: "lab" }, "Fix it"]]);
      if (problem) assert.equal(app.fake.recorded.messages.at(-1)?.text, problem);
    }
  }
});

// One it listed can't start any more (a host's new check failed; an account signed out): it's told as before, with why.
// It can again once its machine answered the dashboard after that
test("what New Chat listed and can't start anymore stays listed with why, till its machine answers again", async () => {
  const which: Record<string, Record<string, string> | null> = { lab: { gemini: "/opt/gemini/bin/gemini" } };
  const groups = [withFolders(), { ...withFolders(), id: "p", title: "personal", name: "personal" } as Group];
  const app = setup({ client: "app", groups, answering: ["lab"], which });
  app.fake.values.set("agents", { gemini: true });
  agentsOf(app.actions);
  answering(app.fake);
  await app.actions.newChat(); // (lab's answer known)
  const now = Date.now;
  Date.now = () => now() + 11 * 60_000; // (and asked again by now)
  after(() => void (Date.now = now));
  which.lab = null;
  const hosts = held();
  app.opts.hold = hosts.hold;
  const seen: unknown[] = [];
  app.fake.answer.newChat = async (first, later) => {
    const problems = () => later!.last.entries.map((e) => [e.name, e.machine, e.problem ?? ""]);
    seen.push(first.entries.length);
    hosts.go();
    await until(() => looked(later!));
    seen.push(problems());
    groups[1] = { ...groups[1], loggedOut: true };
    app.told();
    await until(() => !!later!.last.entries[1].problem);
    seen.push(problems()[1]);
    groups[1] = { ...groups[1], loggedOut: false };
    which.lab = { gemini: "/opt/gemini/bin/gemini" };
    app.told(); // (nothing new of lab: not asked again)
    await until(() => !later!.last.entries[1].problem);
    seen.push(problems()[3]);
    app.checkedAt.lab++;
    app.told();
    await until(() => later!.last.entries.every((e) => !e.problem));
    return answer(later!.last, { go: false });
  };
  await app.actions.newChat();
  Date.now = now;
  const gone = ["Gemini CLI", "lab", "Gemini CLI can't start on lab: lab didn't answer."];
  assert.deepEqual(seen, [4, [["Claude (work)", "", ""], ["Claude (personal)", "", ""], ["Gemini CLI", "", ""], gone], ["Claude (personal)", "", "Sign in to Claude (personal) first."], gone]);
});

test("New chat opened before the dashboard's first answer: Claude's accounts and the hosts come in as it answers", async () => {
  const app = setup({ client: "app", groups: [], which: { lab: { gemini: "/opt/gemini/bin/gemini" } } });
  app.fake.values.set("agents", { gemini: true });
  agentsOf(app.actions);
  app.actions.agentEnv = NO_AGENTS;
  let last: NewChatForm | undefined;
  app.fake.answer.newChat = async (first, later) => {
    assert.deepEqual([first.entries, first.entry], [[], ""]);
    app.opts.groups = [withFolders()];
    app.opts.answering = ["lab"];
    app.told();
    await until(() => later!.last.entries.length === 2);
    last = later!.last;
    return answer(last, { place: "terminal", folder: { kind: "listed", path: "/w/app" } });
  };
  await app.actions.newChat();
  assert.deepEqual([listed(last!), last!.entry], [[["Claude", ""], ["Gemini CLI", "lab"]], last!.entries[0].id]);
  assert.deepEqual(app.helpers.map((h) => h[1].slice(0, 4)), [["--new-chat", ".claude-work", "--cwd", "/w/app"]], "one that came in starts as any");
});

test("Add Agent…'s New Chat for a Claude account just added opens on that account, also when it comes in after", async () => {
  const fresh = { ...work(), id: "n", title: "fresh", name: "fresh", chatProfile: ".claude-fresh", profileKeys: [".claude-fresh"] } as Group;
  for (const late of [false, true]) {
    const app = setup({ client: "app", groups: late ? [withFolders()] : [withFolders(), fresh] });
    app.fake.values.set("agents", { gemini: true });
    app.fake.values.set("newChatAgent", "gemini");
    agentsOf(app.actions);
    const on: string[] = [];
    app.fake.answer.newChat = async (first, later) => {
      on.push(first.entries.find((e) => e.id === first.entry)?.name ?? `${first.entry}, ${first.machines[0].note}`);
      app.opts.groups = [withFolders(), fresh];
      app.told();
      await until(() => !!later!.last.entry);
      on.push(later!.last.entries.find((e) => e.id === later!.last.entry)!.name);
      return undefined;
    };
    await app.actions.newChatWith("claude-code", "", ".claude-fresh");
    assert.deepEqual(on, [late ? ", Checking…" : "Claude (fresh)", "Claude (fresh)"]);
  }
});

// A project's folder is known from one account: its command, and Claude's trust there, are that account's alone
test("a project's folder on another account than the one it's known from: that account's own command, its trust asked", async () => {
  const account = (id: string, host?: string) => ({ ...work(host), id, title: id, name: id, chatProfile: `.claude-${id}`, profileKeys: [`.claude-${id}`],
    homeChatCommand: `cd /home/me 2>/dev/null; CLAUDE_CONFIG_DIR=/home/me/.claude-${id} claude` }) as unknown as Group;
  const pay = { path: "/w/pay", short: "~/pay", from: "work", newChatCommand: "cd /w/pay 2>/dev/null; CLAUDE_CONFIG_DIR=/home/me/.claude-work claude" };
  const start = async (id: string, change: Partial<NewChatAnswer>, host?: string) => {
    const app = setup({ client: "app", groups: host ? [] : [account("work"), account("personal")], hostGroups: host ? [account("work", host), account("personal", host)] : undefined,
                        answers: [{ path: "/w/pay", short: "~/pay", trusted: true }] });
    let folder: unknown;
    app.fake.answer.newChat = (form) => {
      const e = form.entries.find((x) => x.name === `Claude (${id})`)!;
      folder = [e.account.folders[0].path, e.account.folders[0].talpy];
      return answer(form, { entry: e.id, folder: { kind: "listed", path: "/w/pay" }, ...change });
    };
    await app.actions.newChat(undefined, host, undefined, undefined, pay);
    return { folder, helpers: app.helpers, opened: app.opened.length };
  };
  const command = (r: { helpers: [string, string[]][] }) => r.helpers.at(-1)?.[1].at(-1);
  assert.equal(command(await start("work", { place: "terminal" }, "lab")), "cd /w/pay 2>/dev/null; CLAUDE_CONFIG_DIR=/home/me/.claude-work claude --model opus --effort xhigh");
  const other = await start("personal", { place: "terminal" }, "lab");
  assert.equal(command(other), "cd /w/pay 2>/dev/null; CLAUDE_CONFIG_DIR=/home/me/.claude-personal claude --model opus --effort xhigh");
  assert.deepEqual(other.folder, ["/w/pay", "Opens in a terminal: Claude may not trust this folder yet"]);
  // (this computer: Claude's trust there is asked about before it starts in the background)
  assert.deepEqual([(await start("work", {})).helpers, (await start("work", {})).opened], [[], 1]);
  const asked = await start("personal", { task: "Fix it", when: "background" });
  assert.deepEqual(asked.helpers.map((h) => h[1].slice(0, 4)), [["--pick-folder", ".claude-personal", "--cwd", "/w/pay"], ["--new-chat", ".claude-personal", "--cwd", "/w/pay"]]);
});

// A project's New Chat Here: the default agent on its machine, in its folder
test("New Chat Here, on a project: the dialog on its machine and folder, the default agent", async () => {
  const pay = { path: "/w/pay", short: "~/pay", from: "w" };
  const options = () => ({ groups: [withFolders()], hostGroups: [work("lab")], answering: ["lab"], which: { lab: { gemini: "/home/me/.local/bin/gemini" } } });
  const app = setup({ client: "app", ...options() });
  app.fake.values.set("agents", { gemini: true });
  agentsOf(app.actions);
  const { forms } = answering(app.fake);
  const opens = (f: NewChatForm) => { const e = f.entries.find((x) => x.id === f.entry); return [e?.name, e?.machine, e?.account.folders[0]?.path]; };
  await app.actions.newChat(undefined, "lab", undefined, undefined, pay);
  app.fake.values.set("newChatAgent", "gemini");
  await app.actions.newChat(undefined, "lab", undefined, undefined, pay);
  await app.actions.newChat(undefined, undefined, undefined, undefined, pay);
  assert.deepEqual(forms.map(opens), [["Claude", "lab", "/w/pay"], ["Gemini CLI", "lab", "/w/pay"], ["Gemini CLI", "", "/w/pay"]]);
  // VS Code's command: the window's folder it names, the first one without it; one the window doesn't have isn't listed
  const vscode = setup(options());
  vscode.fake.folders = ["one", "two"].map((name) => ({ name, path: `/w/${name}`, uri: `file:///w/${name}` })) as never;
  const window = answering(vscode.fake);
  for (const uri of ["file:///w/two", undefined, "file:///etc"]) await vscode.actions.newChatHere(uri);
  assert.deepEqual(window.forms.map(opens), [["Claude", "", "/w/two"], ["Claude", "", "/w/one"], ["Claude", "", "/w/one"]]);
  assert.ok(!JSON.stringify(window.forms).includes("/etc"));
});

// New Chat in Talpy Chat's empty view (VS Code): each form told its page (forms), answered as the test says (say, the last
// one's); New Chat…'s own beside it (dialogs) is answered as it opens (dialog; none: closed)
const viewOf = (s: ReturnType<typeof setup>) => {
  const view = {
    forms: [] as NewChatForms[], dialogs: [] as NewChatForm[],
    say: (_raw: NewChatAnswer | undefined): void => undefined,
    dialog: undefined as ((form: NewChatForm) => NewChatAnswer) | undefined,
    now: () => view.forms.at(-1)!.last,
    next: (n: number) => until(() => view.forms.length === n),
  };
  s.fake.answer.newChat = (form, later) => {
    if (!form.inPlace) return view.dialogs.push(form), view.dialog?.(form);
    view.forms.push(later!);
    return new Promise((done) => (view.say = done));
  };
  return view;
};

test("New Chat in Talpy Chat's view: the window's folder first, what was used last; empty again once a chat started, else as it was left", async () => {
  const s = setup({ groups: [withFolders()] });
  s.fake.folders = [{ name: "notes", path: "/w/notes", uri: "file:///w/notes" }, { name: "app", path: "/w/app", uri: "file:///w/app" }] as never;
  s.fake.values.set("agents", { gemini: true });
  const acp = agentsOf(s.actions);
  const view = viewOf(s);
  const done = s.actions.newChatInView();
  await view.next(1);
  await until(() => looked(view.forms[0]));
  const first = view.now();
  assert.deepEqual([first.title, first.inPlace, first.task, first.kept, first.machine, listed(first)], ["New Chat", true, "", undefined, "", [["Claude", ""], ["Gemini CLI", ""]]]);
  assert.deepEqual(first.entries.map((e) => e.account.folders[0].path), ["/w/notes", "/w/notes"]);
  // started: the next form is empty, on the agent it started with
  view.say(answer(first, { entry: idOf(first, "acp:gemini"), task: "Fix it" }));
  await view.next(2);
  await until(() => view.now().entry === idOf(first, "acp:gemini"));
  assert.deepEqual(acp.started.map((c) => [c.cwd, c.text]), [["/w/notes", "Fix it"]]);
  assert.deepEqual([view.now().task, view.now().kept], ["", undefined]);
  // out of sight (its page let go): nothing more is asked for; in sight again, as it was left
  const left = answer(view.now(), { go: false, entry: idOf(first, "claude-code"), folder: { kind: "listed", path: "/w/app" }, place: "terminal", mode: "plan", task: "Half a though" });
  view.forms[1].typed!(left);
  view.forms[1].typed!({ ...left, task: 7 });
  view.say(undefined);
  await done;
  assert.equal(view.forms.length, 2);
  const again = s.actions.newChatInView();
  await view.next(3);
  const kept = view.now().kept!;
  assert.deepEqual([view.now().task, kept.go, kept.entry, kept.folder, kept.place, kept.mode], ["Half a though", false, left.entry, left.folder, "terminal", "plan"]);
  // a start that fails keeps it, and the form is there again
  view.say({ ...left, go: true, entry: "nobody" });
  await view.next(4);
  assert.deepEqual([view.now().task, s.errors.length], ["Half a though", 1]);
  view.say(undefined);
  await again;

  const pc = setup({ groups: [withFolders()] });
  (pc.dash as { platform: string }).platform = "win32";
  await pc.actions.newChatInView();
  assert.deepEqual([pc.fake.recorded.newChats, pc.fake.recorded.messages], [[], []], "on Windows the view says so itself");
});

test("New Chat in Talpy Chat's view, only shown: no host is looked at till it's used, nothing is loaded or said with no agent added", async () => {
  const s = setup({ groups: [withFolders()], hostGroups: [work("lab")], answering: ["lab"], which: { lab: { goose: "/opt/goose" } } });
  s.fake.values.set("agents", { goose: true });
  agentsOf(s.actions);
  const asked: string[] = [];
  s.actions.agentFind = async (m, agents, deps) => (asked.push(machineKey(m)), findAgents(m, agents, deps));
  const view = viewOf(s);
  const done = s.actions.newChatInView();
  await view.next(1);
  s.told();
  view.forms[0].typed!({ ...answer(view.now()), go: false, task: "Fix" });
  await new Promise((r) => setTimeout(r, 20));
  assert.deepEqual([asked, listed(view.now()), notes(view.now())], [[""], [["Claude", ""], ["Claude", "lab"]], [["This computer", ""], ["lab", ""]]]);
  view.forms[0].typed!({ ...answer(view.now()), go: false, task: "Fix", used: true }); // (its agent or machine menu opened)
  await until(() => view.now().entries.length === 3);
  assert.deepEqual([asked, listed(view.now())], [["", "lab"], [["Claude", ""], ["Claude", "lab"], ["goose", "lab"]]]);
  view.say(undefined);
  await done;

  const none = setup({ groups: [] }); // (before this computer's first check: told once it's in)
  none.actions.agents = () => assert.fail("their code isn't loaded");
  const state = none.dash.state();
  (none.dash as unknown as { state(): unknown }).state = () => ({ ...state, status: none.opts.groups?.length ? { groups: none.opts.groups, cli: { installed: true } } : null });
  const empty = viewOf(none);
  const waiting = none.actions.newChatInView();
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(empty.forms.length, 0);
  none.opts.groups = [withFolders()];
  none.told();
  await empty.next(1);
  assert.deepEqual([listed(empty.now()), none.fake.recorded.messages], [[["Claude", ""]], []]);
  empty.say(undefined);
  await waiting;
});

test("New Chat in Talpy Chat's view and New Chat… each keep their own text; a chat started, or a setting changed, tells the view anew", async () => {
  const s = setup({ groups: [withFolders()] });
  s.fake.values.set("agents", { gemini: true });
  agentsOf(s.actions);
  const view = viewOf(s);
  const first = s.actions.newChatInView();
  await view.next(1);
  view.forms[0].typed!({ ...answer(view.now()), go: false, task: "The view's" });
  view.dialog = (form) => answer(form, { go: false, task: "The dialog's" });
  await s.actions.newChat();
  await s.actions.newChat();
  assert.deepEqual([view.dialogs.map((f) => [f.task, !!f.inPlace]), view.forms.length], [[["", false], ["The dialog's", false]], 1], "the view's form stays");
  // a chat started from New Chat…: the view opens on what it was started with; the form before it, let go by its page, is
  // asked for no more
  const letGo = view.say;
  view.dialog = (form) => answer(form, { place: "terminal", task: form.task });
  await s.actions.newChat();
  await view.next(2);
  letGo({ ...answer(view.now()), go: false, task: "The view's" });
  await first;
  assert.deepEqual([view.now().task, view.now().kept?.go, view.forms.length], ["The view's", false, 2]);
  s.fake.set("agents", { gemini: false });
  await view.next(3);
  assert.deepEqual(listed(view.now()), [["Claude", ""]]);
});

// Continue With… on a chat: a new chat in its folder on its machine, with its summary to read first (what it says:
// continueWith.test.ts). The conversation is read by pane.py; the chat itself is left as it is
const parser = { key: ".claude-work/c1/live", sessionId: "c1", chatId: "c1", profileDir: ".claude-work", name: "Fix the parser", cwd: "/w/pay", cwdShort: "~/pay", profile: "work",
                 kind: "chat", entrypoint: "cli", state: "done", pid: null, tasks: { items: [{ subject: "Test it", status: "pending" }] } };
const said = { ok: true, more: false, items: [
  { kind: "you", key: "a", text: "Fix the parser", at: 1 }, { kind: "tool", key: "b", name: "Edit", status: "ok", input: "/w/pay/parse.ts\n+ x", at: 2 },
  { kind: "claude", key: "c", text: "It keeps the last line now.", at: 3 }] };
const readBy = (actions: Actions, answer: object = said) => {
  const reads: string[][] = [];
  (actions as unknown as { backend: { pane: (args: string[]) => Promise<object> } }).backend.pane = async (args) => (reads.push(args.filter((a, i) => a !== "--config-dir" && args[i - 1] !== "--config-dir")), answer);
  return reads;
};
const SUMMARY = /^Fix the parser\n\nContinue the work of another chat \(Claude.*\), in this folder[^]*- Fix the parser[^]*- \[ \] Test it[^]*Files it changed: parse\.ts[^]*It keeps the last line now\./;

test("Continue With… in the app: New Chat on the chat's machine alone, its folder first, another agent than its own, the summary as its task", async () => {
  const app = setup({ client: "app", groups: [withFolders()], hostGroups: [{ ...work("lab"), sessions: [parser] } as unknown as Group], answering: ["lab"], which: { lab: { gemini: "/home/me/.local/bin/gemini" } } });
  app.fake.values.set("agents", { gemini: true });
  const acp = agentsOf(app.actions);
  const reads = readBy(app.actions);
  const { forms, answers } = answering(app.fake);
  await app.actions.newChat(); // (a task typed and not sent before: kept for the next New Chat)
  answers.push((f) => ({ ...answer(f, { task: "Mine" }), go: false }), (f) => answer(f, { task: `${f.task}\nUse spaces.` }), () => undefined);
  await app.actions.newChat();
  await app.actions.continueWith({ ...parser, host: "lab" } as unknown as ChatRef);
  assert.deepEqual(reads, [["--conversation", "c1", "--limit", "2000", "--profile", ".claude-work", "--host", "lab"]]);
  const f = forms[2];
  const on = f.entries.find((e) => e.id === f.entry)!;
  assert.deepEqual([f.title, listed(f), on.name, on.account.folders[0].path], ["Continue “Fix the parser” with…", [["Claude", "lab"], ["Gemini CLI", "lab"]], "Gemini CLI", "/w/pay"]);
  assert.match(f.task, SUMMARY);
  assert.deepEqual(acp.started.map((s) => [s.machine, s.cwd, s.text]), [[{ kind: "remote", ident: "lab" }, "/w/pay", `${f.task}\nUse spaces.`]], "as you changed it");
  await app.actions.newChat();
  assert.equal(forms[3].task, "Mine", "the summary isn't the next New Chat's task");
  assert.deepEqual([app.helpers, app.fake.recorded.messages], [[], []]);
});

test("Continue With… stays on the chat's machine, and goes on to another agent there once one is found ready", async () => {
  // (this computer's chat: lab answers the dashboard again meanwhile)
  const here = setup({ client: "app", groups: [{ ...withFolders(), sessions: [parser] } as unknown as Group], hostGroups: [work("lab")], answering: ["lab"], which: { lab: { gemini: "/home/me/.local/bin/gemini" } } });
  here.fake.values.set("agents", { gemini: true });
  agentsOf(here.actions);
  readBy(here.actions);
  const seen: unknown[] = [];
  here.fake.answer.newChat = async (first, later) => {
    here.checkedAt.lab++;
    here.told();
    await new Promise((r) => setTimeout(r, 30));
    for (const f of [first, later!.last]) seen.push([f.machines.map((m) => m.id), listed(f)]);
    return undefined;
  };
  await here.actions.continueWith(parser as unknown as ChatRef);
  const alone = [[""], [["Claude", ""], ["Gemini CLI", ""]]];
  assert.deepEqual(seen, [alone, alone]);

  // (lab's: its agents are found after the dialog opened)
  const onLab = (hold: Promise<unknown>) => {
    const s = setup({ client: "app", groups: [withFolders()], hostGroups: [{ ...work("lab"), sessions: [parser] } as unknown as Group], answering: ["lab"], which: { lab: { gemini: "/home/me/.local/bin/gemini" } }, hold });
    s.fake.values.set("agents", { gemini: true });
    s.actions.agentLookMs = 20;
    readBy(s.actions);
    return s;
  };
  const hosts = held();
  const app = onLab(hosts.hold);
  const on: unknown[] = [];
  app.fake.answer.newChat = async (first, later) => {
    hosts.go();
    await until(() => looked(later!));
    for (const f of [first, later!.last]) on.push(f.entries.find((e) => e.id === f.entry)?.name);
    return undefined;
  };
  await app.actions.continueWith({ ...parser, host: "lab" } as unknown as ChatRef);
  assert.deepEqual(on, ["Claude", "Gemini CLI"], "its own agent only till another is ready");
});

// A chat that ran in the home folder: that's Home in the dialog (listed once, apart from the folders), picked as it opens,
// for Claude and any other agent, here and on a host; so for a project's New Chat Here, and a plan made there. Claude's
// starts in a terminal, where it asks
test("Continue With… and New Chat Here in the home folder: the dialog opens on Home, for every agent", async () => {
  const opens = (f: NewChatForm) => f.entries.map((e) => [e.name, e.account.opensHome === true, e.account.home?.path, e.account.folders.map((x) => x.short)]);
  const inHome = (home: string) => ({ ...parser, cwd: home, cwdShort: "~" });
  const app = setup({ client: "app", groups: [{ ...withFolders(), sessions: [inHome(os.homedir())] } as unknown as Group],
                      hostGroups: [{ ...work("lab"), sessions: [inHome("/home/me")] } as unknown as Group], answering: ["lab"], which: { lab: { gemini: "/home/me/.local/bin/gemini" } },
                      answers: [{ path: os.homedir(), short: "~", trusted: false }] });
  app.fake.values.set("agents", { gemini: true });
  agentsOf(app.actions);
  readBy(app.actions);
  const { forms, answers } = answering(app.fake);
  answers.push((f) => answer(f, { entry: idOf(f, "claude-code"), folder: { kind: "home" } }));
  await app.actions.continueWith(inHome(os.homedir()) as unknown as ChatRef);
  assert.deepEqual(opens(forms[0]), [["Claude", true, os.homedir(), ["~/app", "~/notes"]], ["Gemini CLI", true, os.homedir(), ["~/app", "~/notes"]]]);
  assert.deepEqual([app.opened, app.helpers.map(([, a]) => a.slice(0, 4))], [[], [["--pick-folder", ".claude-work", "--cwd", os.homedir()], ["--new-chat", ".claude-work", "--cwd", os.homedir()]]]);
  await app.actions.continueWith({ ...inHome("/home/me"), host: "lab" } as unknown as ChatRef);
  assert.deepEqual(opens(forms[1]), [["Claude", true, "/home/me", []], ["Gemini CLI", true, "/home/me", []]]);
  await app.actions.newChat(undefined, undefined, undefined, undefined, { path: os.homedir(), short: "~", from: "w" });
  assert.deepEqual(opens(forms[2]).map((x) => x.slice(0, 2)), [["Claude", true], ["Gemini CLI", true], ["Claude", false], ["Gemini CLI", false]], "on its machine alone");
  await app.actions.newChat("w", undefined, { slug: "p", title: "Split it", profileDir: ".claude-work", cwd: os.homedir(), cwdShort: "~" } as never);
  assert.deepEqual(opens(forms[3]), [["Claude", true, os.homedir(), ["~/app", "~/notes"]]]);
  await app.actions.newChat();
  assert.ok(forms[4].entries.every((e) => !e.account.opensHome), "asked for no folder: the newest one");
});

// Claude's trust in the chat's folder, on the account picked: asked here for this computer's (Open in a Terminal: the
// summary is its task there); a host's or a container's isn't this computer's to check or keep, so it opens in a terminal
// there, where Claude asks; the home folder, whose trust Claude never keeps, in a terminal
test("Continue With… on an account that may not trust the folder: asked here, a host's in a terminal there, the summary its task", async () => {
  const personal = (host?: string) => ({ ...work(host), id: "personal", title: "personal", name: "personal", profileKeys: [".claude-personal"], chatProfile: ".claude-personal" }) as unknown as Group;
  const go = async (host: string | undefined, chat: object, answers: Partial<Answer>[], choice?: string) => {
    const own = [{ ...work(host), sessions: [chat] } as unknown as Group, personal(host)];
    const vscode = setup({ ...(host ? { hosts: [{ name: host, current: false, ok: true, result: { groups: own, cli: { installed: true } } }], answering: [host], which: { [host]: {} } } : { groups: own }), answers });
    readBy(vscode.actions);
    vscode.fake.answer.message = () => choice;
    vscode.fake.answer.newChat = (form) => {
      const e = form.entries.find((x) => x.name === "Claude (personal)")!;
      return answer(form, { entry: e.id, task: form.task, ...(e.account.opensHome ? { folder: { kind: "home" } } : {}) });
    };
    await vscode.actions.continueWith({ ...chat, ...(host ? { host } : {}) } as unknown as ChatRef);
    return { ...vscode, asked: vscode.fake.recorded.messages.map((m) => m.text), prompt: vscode.helpers.at(-1)?.[1].at((vscode.helpers.at(-1)?.[1].indexOf("--prompt") ?? -1) + 1) };
  };
  const unsure = { path: "/w/pay", short: "~/pay", trusted: false, trustQuestion: "Is this a project you trust?" };
  const trusts = await go(undefined, parser, [unsure, {}], "Trust It, Open in Talpy Chat");
  assert.deepEqual([trusts.asked, trusts.helpers.map(([, a]) => a.slice(0, 2)), trusts.opened.map((o) => o[1])],
    [["Trust ~/pay?"], [["--pick-folder", ".claude-personal"], ["--trust-folder", ".claude-personal"]], [{ path: "/w/pay", short: "~/pay" }]]);
  const terminal = await go(undefined, parser, [unsure, { command: "cd /w/pay; claude" }], "Open in a Terminal");
  assert.deepEqual([terminal.opened, terminal.helpers[1][0], terminal.helpers[1][1].slice(0, 4), terminal.terminals.runs.length], [[], "talpy_den.py", ["--task-command", "/w/pay", "--profile", ".claude-personal"], 1]);
  assert.match(String(terminal.prompt), SUMMARY);
  for (const host of ["lab", "docker:web"]) {
    const there = await go(host, parser, [{ command: "cd /w/pay; claude" }]);
    assert.deepEqual([there.asked, there.opened, there.errors], [[], [], []], host);
    assert.deepEqual(there.helpers.map(([script, a]) => [script, a.slice(0, 4)]), [["remote.py", ["--task", host, ".claude-personal", "/w/pay"]]], "nothing asked or kept on this computer");
    assert.match(String(there.prompt), SUMMARY);
  }
  const home = await go(undefined, { ...parser, cwd: os.homedir(), cwdShort: "~" }, [{ path: os.homedir(), short: "~", trusted: false }, { command: "claude" }]);
  assert.deepEqual([home.opened, home.helpers.map(([, a]) => a.slice(0, 2)), home.terminals.runs.length], [[], [["--pick-folder", ".claude-personal"], ["--task-command", os.homedir()]], 1]);
});

test("Continue With… on a chat it can't read, or with nothing said in it, says so and starts nothing", async () => {
  const { fake, actions, opened, errors } = setup({ client: "app", groups: [{ ...work(), sessions: [parser] } as unknown as Group] });
  agentsOf(actions);
  readBy(actions, { ok: false, message: "gone" });
  await actions.continueWith(parser as unknown as ChatRef);
  readBy(actions, { ok: true, items: [] });
  await actions.continueWith(parser as unknown as ChatRef);
  assert.deepEqual([...errors, ...fake.recorded.messages.map((m) => m.text)], ["Couldn't read “Fix the parser”.", "“Fix the parser” has no messages to go on from yet."]);
  assert.deepEqual([fake.recorded.newChats, opened], [[], []]);
});

// Another agent's chat that isn't open: opened with its agent first (Talpy Chat's openToRead), then summed up; why it
// can't be, where its agent can't open it, only goes on with it, or it's in a window with no Talpy Chat
test("Continue With… on another agent's closed chat opens it first, once; one that can't be opened, or has none of its messages, says why", async () => {
  const chat = { ...parser, profileDir: "acp:gemini", key: "acp||acp:gemini|c1", name: "Fix the lexer" } as unknown as ChatRef;
  const go = async (o: { opens?: { ok: boolean; message: string }; gives?: boolean; said?: boolean; open?: boolean; noChat?: boolean }) => {
    const app = setup({ client: "app", groups: [withFolders()] });
    app.fake.values.set("agents", { gemini: true });
    agentsOf(app.actions, { made: true });
    const state = newChatState("c1", "/w/pay", 0);
    state.state = "idle";
    if (o.said !== false) state.entries.push({ kind: "you", id: "a", text: "Fix the lexer", at: 1 } as never, { kind: "reply", id: "b", text: "It reads tabs now.", thinking: "", at: 2 } as never);
    const asked: string[] = [];
    const list = o.open ? [{}] : [];
    Object.assign(app.actions.agentsIfMade!()!, {
      chats: () => list.map(() => ({ key: chat.key, machine: HERE, agent: "acp:gemini", chatId: "c1", state, asks: [], queued: [], process: "running", offers: null })),
      givesHistory: () => o.gives,
    });
    if (o.noChat) app.actions.panes = undefined;
    else (app.actions.panes as unknown as { openToRead: unknown }).openToRead = async (c: ChatRef) => (asked.push(c.key), o.opens?.ok !== false && list.push({}), o.opens ?? { ok: true, message: "" });
    const { forms } = answering(app.fake);
    await app.actions.continueWith(chat);
    return [asked.length, forms.map((f) => [f.title, /- Fix the lexer[^]*It reads tabs now\./.test(f.task)]), [...app.errors, ...app.fake.recorded.messages.map((m) => m.text)], app.fake.recorded.progress.map((p) => p.title)];
  };
  const form = [["Continue “Fix the lexer” with…", true]], opening = ["Opening “Fix the lexer”…"];
  assert.deepEqual(await go({}), [1, form, [], opening]);
  assert.deepEqual(await go({ open: true }), [0, form, [], []], "open already");
  assert.deepEqual(await go({ opens: { ok: false, message: "Gemini CLI isn't installed on this computer." } }), [1, [], ["Gemini CLI isn't installed on this computer."], opening]);
  assert.deepEqual(await go({ said: false, gives: false }), [1, [], ["Gemini CLI can't give an earlier chat's messages."], opening]);
  assert.deepEqual(await go({ noChat: true }), [0, [], ["This chat opens only in Talpy Chat, which isn't available in this window."], []]);
});

// ---------------------------------------------------------------- a plan's feedback

// Typed into the window's terminal its chat runs in, idle at the last check: its session file is read again before the
// paste and before the Enter, which would pick the Yes of a permission dialog that came up meanwhile
test("a plan's feedback typed into its chat's terminal never answers a dialog that came up meanwhile", async (t) => {
  let away = false;
  suspended(t, () => away);
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "talpy-den-feedback-"));
  after(() => fs.rmSync(home, { recursive: true, force: true }));
  const sessions = path.join(home, ".claude", "sessions");
  fs.mkdirSync(sessions, { recursive: true });
  const status = (s: string) => fs.writeFileSync(path.join(sessions, `${process.pid}.json`), JSON.stringify({ pid: process.pid, status: s }));
  const run = async (before: string, meanwhile?: string) => {
    away = before === "suspended";
    status(away ? "idle" : before);
    const row = { ...parser, state: "idle", pid: process.pid, kind: "interactive" };
    const v = setup({ groups: [{ ...work(), sessions: [row] } as unknown as Group], answers: [{ ok: true, how: "clipboard", text: "Change step 2", message: "Paste it there" } as Partial<Answer>] });
    v.fake.environment.variables.HOME = home;
    v.terminals.found = new FakeTerminal();
    const sent = v.actions.sendPlanFeedback({ slug: "p", path: "/w/plans/p.md", profileDir: ".claude-work", chatId: "c1", title: "Plan" });
    if (meanwhile) setTimeout(() => status(meanwhile), 100);
    await sent;
    return { typed: v.terminals.found.sent.map((s) => s.text), shown: v.terminals.found.shown, copied: v.fake.clip, said: [...v.infos, ...v.errors, ...v.fake.recorded.messages.map((m) => m.text)] };
  };
  const pasted = "\x1b[200~Change step 2\x1b[201~";
  assert.deepEqual(await run("idle"), { typed: [pasted, "\r"], shown: 1, copied: "", said: ["Sent your feedback to the chat"] });
  assert.deepEqual(await run("waiting"), { typed: [], shown: 1, copied: "Change step 2", said:
    ["Your feedback is in the clipboard. It's asking you something: answer that first, then paste it there."] }, "asking already: on the clipboard, its terminal brought up");
  assert.deepEqual(await run("suspended"), { typed: [], shown: 1, copied: "Change step 2", said:
    ["Your feedback is in the clipboard. Claude is suspended in its terminal: bring it back with fg at your computer first, then paste it there."] });
  assert.deepEqual(await run("idle", "waiting"), { typed: [pasted], shown: 1, copied: "", said:
    ["It's asking you something now, and your message waits in its prompt, unsent: send or clear it at your computer, then answer"] });
});

// ---------------------------------------------------------------- Add Agent…, where an agent gets ready

test("Add Agent… is the Agents page's window for it, on the machine asked for", async () => {
  for (const client of ["app", "vscode"] as const) {
    const w = setup({ client });
    await w.actions.addAgent();
    await w.actions.addAgent("lab");
    assert.deepEqual([w.fake.recorded.settingsOpened, w.fake.recorded.picks], [["addAgent:", "addAgent:lab"], []]);
  }
});

test("Install… on a host runs over ssh forwarding no SSH agent and no X11; in a container, through remote.py --attach-agent", async () => {
  const vscode = setup();
  vscode.fake.environment.variables.XDG_RUNTIME_DIR = stateDir; // (ssh's connection folder goes there, not into yours)
  (vscode.actions as unknown as { backend: { codeDir: string } }).backend.codeDir = "/opt/talpy/code";
  assert.equal(await vscode.actions.agentInstall("gemini", "Gemini CLI", "lab"), "");
  assert.equal(await vscode.actions.agentInstall("gemini", "Gemini CLI", "docker:web"), "");
  const [host, box] = vscode.terminals.runs.map((r) => r.command);
  assert.match(host, /^ssh .* -o ForwardX11=no -o ForwardAgent=no -t lab 'sh -c /);
  assert.match(box, / -I [^ ]*remote\.py --attach-agent docker:web 'unset SSH_AUTH_SOCK DISPLAY XAUTHORITY; /);
  assert.deepEqual(vscode.terminals.runs.map((r) => r.place), [{ kind: "local" }, { kind: "local" }]);
});

test("claude missing where a chat would start: Carry out a plan says so, with Add Agent…; New Chat in the window's folder opens the dialog", async () => {
  for (const client of ["app", "vscode"] as const) {
    const p = setup({ client, groups: [withFolders()], cli: false });
    p.fake.answer.message = (_, actions) => actions[0];
    await p.actions.newChat("w", undefined, { title: "Tidy", cwd: "/w/app", cwdShort: "~/app" } as unknown as PlanItem);
    assert.deepEqual([p.fake.recorded.messages.map((m) => [m.text, m.actions]), p.fake.recorded.settingsOpened, p.fake.recorded.newChats],
      [[["Claude Code isn't installed on this computer.", ["Add Agent…"]]], ["addAgent:"], []]);
  }
  const vscode = setup({ groups: [withFolders()], cli: false });
  vscode.fake.folders = [{ name: "app", path: "/w/app", uri: "file:///w/app" }] as never;
  await vscode.actions.newChatHere("file:///w/app");
  assert.deepEqual([vscode.fake.recorded.newChats.map((f) => f.entries), vscode.terminals.runs, vscode.opened], [[[]], [], []]);
});
