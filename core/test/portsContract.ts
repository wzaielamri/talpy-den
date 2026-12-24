// What every window's ports do as the core relies on them (ports.ts), and its session as the window runs it
// (session.ts run), on the worlds a test file makes: in-process (the fakes themselves) and
// connected (remotePorts in the core, servePorts(fakePorts()) in the window, over connectionPair:
// remotePorts.test.ts). fakes are what a test drives as the user would, and read what the window was asked; ports
// are what the core is given; settle() lets what's on its way arrive; serve(session) is the session as the window
// reaches it. prepare sets the window up before the ports are made from it (a connected window's hello carries
// its pages, its editor's answers and whether a chat opens later, as they are then).

import assert from "node:assert/strict";
import { describe, test } from "node:test";
import type { Actions } from "../src/actions";
import type { Backend } from "../src/agents/claudeCode/backend";
import { ChatPanes } from "../src/chatPanes";
import type { Comparison } from "../src/comparisons";
import type { Dashboard } from "../src/dashboard";
import type { ChatPage, TerminalHandle, ViewPage, WindowView } from "../src/ports";
import type { Session, SessionCall, SessionPorts } from "../src/session";
import { demoState } from "../src/shared/demo";
import { chatRefOf } from "../src/shared/model";
import type { QueuedTask } from "../src/shared/types";
import { FakeHost } from "./fakeHost";
import { type FakePage, type FakePorts, FakeTerminal } from "./support/fakePorts";
import { until } from "./support/modes";

export interface PortsWorld { ports: SessionPorts; fakes: FakePorts; settle(): Promise<void>; serve(session: Session): Session }
export type MakePortsWorld = (prepare?: (fakes: FakePorts) => void) => PortsWorld;

// A chat's page as ChatPanes makes it
export const PAGE: ChatPage = {
  tab: "chat", local: true, scale: 1, split: false, font: "", suggest: true, side: { open: false, pick: "haiku" }, fresh: false,
};

// What a window shows outside its pages, as windowView.ts makes it
const VIEW: WindowView = {
  status: {
    overall: "waiting", count: 1, tail: "work 42%", warning: true, usageHigh: false, demo: false,
    lines: ["Fix the parser waits for you"], account: { tip: "VS Code's Claude runs on work", link: "Change the Default Account…" },
    label: "Talpy Den: 1 chat needs you",
  },
  badge: { waiting: 1, finished: 0 },
  blink: { unseen: 1, finishes: 0, on: true },
  context: { "talpyDen.needsYou": true, "talpyDen.planFolders": ["/home/u/.claude/plans"] },
  planFiles: ["/home/u/.claude/plans/fix-the-parser.md"],
  currentHost: "lab",
  emptyChat: { folders: [{ uri: "file:///home/u/den", name: "den", path: "~/den" }], starts: [{ id: "\tacp:gemini", name: "Gemini CLI" }] },
  chats: [],
  menu: { hidden: [{ kind: "plans", count: 2 }], games: ["peekaboo", "run", "dig"], level: "playful",
          accounts: [{ profile: ".claude", title: "personal · Max", isDefault: false }, { profile: ".claude-work", title: "work · Team", isDefault: true }] },
};

const info = (p: ViewPage) => ({ id: p.id, editorTab: p.editorTab, visible: p.visible, ready: p.ready });

export function portsContract(label: string, make: MakePortsWorld): void {
  describe(label, () => {
    test("terminals: find and run give handles that show and type", async () => {
      const { ports, fakes, settle } = make();
      const { terminals } = ports;
      assert.equal(await terminals.find(new Set([700, 701]), false), undefined, "no terminal of the window runs it");
      const shell = new FakeTerminal();
      fakes.terminals.found = shell;
      const found = await terminals.find(new Set([702]), true);
      assert.ok(found);
      found.show();
      found.sendText("y", false);
      found.sendText("\r", false);
      const chat = await terminals.run("lab|abc", "Fix the parser", "claude --resume abc", { kind: "ssh", host: "lab" },
                                       { chatOn: "lab", chatOnCheckedAt: 1_800_000_000_000 });
      const login = await terminals.run("login", "Log in", "claude /login", { kind: "local" }, { private: true });
      const plain = await terminals.run("|def", "Write the docs", "claude", { kind: "windowHost" });
      chat.show();
      chat.sendText("Go on", true);
      login.sendText("\x03", false);
      await settle();
      assert.deepEqual(fakes.terminals.finds, [{ ancestors: [700, 701], onWindowHost: false }, { ancestors: [702], onWindowHost: true }]);
      assert.deepEqual([shell.shown, shell.sent], [1, [{ text: "y", addNewLine: false }, { text: "\r", addNewLine: false }]]);
      assert.deepEqual(fakes.terminals.runs, [
        { key: "lab|abc", name: "Fix the parser", command: "claude --resume abc", place: { kind: "ssh", host: "lab" },
          opts: { chatOn: "lab", chatOnCheckedAt: 1_800_000_000_000 } },
        { key: "login", name: "Log in", command: "claude /login", place: { kind: "local" }, opts: { private: true } },
        { key: "|def", name: "Write the docs", command: "claude", place: { kind: "windowHost" }, opts: undefined },
      ]);
      const [one, two, three] = fakes.terminals.handles;
      assert.deepEqual([one.shown, one.sent], [1, [{ text: "Go on", addNewLine: true }]]);
      assert.deepEqual([two.shown, two.sent], [0, [{ text: "\x03", addNewLine: false }]]);
      assert.deepEqual([three.shown, three.sent], [0, []]);
      assert.notEqual(chat, plain);
      // the same terminal found again: the same handle
      assert.equal(await terminals.find(new Set([702]), true), found);
      // one closed: told, with the handle the caller has
      const closed: TerminalHandle[] = [];
      terminals.onDidClose((t) => closed.push(t));
      fakes.terminals.close(two);
      await settle();
      assert.equal(closed.length, 1);
      assert.equal(closed[0], login);
    });

    test("editor: each member answers as the port does, a throw as a rejection", async () => {
      const { ports, fakes, settle } = make((f) => {
        Object.assign(f.editor.answers, { codeInstalled: true, panelConfigDir: "/home/u/.claude-work", panelProfileKey: "~/.claude-work" });
      });
      const { editor } = ports;
      const plan = "/home/u/.claude/plans/fix-the-parser.md";
      const comments = [{ from: 3, to: 4, quote: "Step 2", text: "Split it in two" }];
      Object.assign(fakes.editor.answers, { comparison: "No changes to show", doc: "", comments, panelAvailable: true });
      const comparison: Comparison = {
        title: "Fix the parser: its changes", folder: "/home/u/den",
        items: [{ label: "parser.ts", path: "/home/u/den/parser.ts", original: "/home/u/.cache/talpy-den/before/parser.ts", created: false, deleted: false }],
      };
      assert.equal(await editor.openComparison(comparison), "No changes to show");
      assert.equal(await editor.showDoc(plan, { onWindowHost: true }), "");
      await editor.editFile(plan);
      await editor.saveEdits(plan);
      assert.deepEqual(await editor.planComments(plan), comments);
      editor.clearPlanComments(plan);
      assert.equal(await editor.claudePanelAvailable(), true);
      await editor.openPanelChat("Review the plan");
      await editor.openPanelChat();
      assert.deepEqual([editor.claudeCodeInstalled(), editor.localPanelConfigDir(), editor.localPanelProfileKey()],
                       [true, "/home/u/.claude-work", "~/.claude-work"]);
      await settle();
      assert.deepEqual(fakes.editor.calls, [
        { name: "openComparison", args: [comparison] },
        { name: "showDoc", args: [plan, { onWindowHost: true }] },
        { name: "editFile", args: [plan, undefined] },
        { name: "saveEdits", args: [plan] },
        { name: "planComments", args: [plan] },
        { name: "clearPlanComments", args: [plan] },
        { name: "openPanelChat", args: ["Review the plan"] },
        { name: "openPanelChat", args: [undefined] },
      ]);
      fakes.editor.answers.panelAvailable = false;
      assert.equal(await editor.claudePanelAvailable(), false);
      // one that can't: the caller's promise rejects with its message
      fakes.editor.editFile = async (path: string) => {
        throw new Error(`Can't open ${path}`);
      };
      await assert.rejects(editor.editFile("/home/u/gone.md", { onWindowHost: true }), { message: "Can't open /home/u/gone.md" });
    });

    test("editor: the Claude panel's change fires", async () => {
      const { ports, fakes, settle } = make();
      const { editor } = ports;
      assert.deepEqual([editor.claudeCodeInstalled(), editor.localPanelConfigDir(), editor.localPanelProfileKey()], [false, "", ""]);
      const seen: unknown[][] = [];
      editor.onDidChangeClaudePanel(() => seen.push([editor.claudeCodeInstalled(), editor.localPanelConfigDir(), editor.localPanelProfileKey()]));
      Object.assign(fakes.editor.answers, { codeInstalled: true, panelConfigDir: "/home/u/.claude-work", panelProfileKey: "~/.claude-work" });
      fakes.editor.panelChanged();
      await settle();
      assert.deepEqual(seen, [[true, "/home/u/.claude-work", "~/.claude-work"]], "once, the members as they are when it fires");
      // it came or went with nothing else changed: told all the same
      fakes.editor.panelChanged();
      await settle();
      assert.equal(seen.length, 2);
    });

    // (a tab VS Code made where a chat was dropped, named by the chat's id then: the window takes it by that, chatTab)
    test("chats: a dropped tab's key reaches the window, as a chat opens in a tab and as one open moves there", async () => {
      const { ports, fakes, settle } = make();
      const surface = ports.chats.open("|new", "Fix the parser", PAGE, "tab", "|old");
      await settle();
      surface.moveTo?.("tab", "|older");
      surface.moveTo?.("sideBar");
      await settle();
      assert.deepEqual(fakes.chats.opened[0].droppedOn, ["|old", "|older", undefined]);
    });

    test("chats: a chat that goes on under a new id: its surface is told its key from then on", async () => {
      const { ports, fakes, settle } = make();
      const surface = ports.chats.open("|new-1", "New chat in ~/app", PAGE);
      await settle();
      surface.rekeyed?.("|abc");
      await settle();
      assert.deepEqual(fakes.chats.opened[0].keys, ["|abc"]);
    });

    test("chats: open, post, reveal, title, receive, view changes, closed by the user, disposed by the core", async () => {
      const { ports, fakes, settle } = make();
      const surface = ports.chats.open("|abc", "Fix the parser", PAGE);
      const heard: unknown[] = [];
      let views = 0;
      let gone = 0;
      surface.onDidReceive((m) => heard.push(m));
      surface.onDidChangeView(() => views++);
      surface.onDidDispose(() => gone++);
      await settle();
      assert.equal(fakes.chats.opened.length, 1);
      const shown = fakes.chats.opened[0];
      assert.deepEqual([shown.key, shown.title, shown.page], ["|abc", "Fix the parser", PAGE]);
      assert.deepEqual([surface.visible, surface.active], [true, false], "as the window's: shown, not in front");
      views = 0;
      // what the core does with it
      surface.post({ type: "key", key: "find" });
      surface.post({ type: "visible", visible: true });
      surface.reveal();
      surface.title = "Fix the parser, part 2";
      assert.equal(surface.title, "Fix the parser, part 2");
      await settle();
      assert.deepEqual(shown.posts, [{ type: "key", key: "find" }, { type: "visible", visible: true }]);
      assert.equal(shown.revealed, 1);
      assert.equal(shown.title, "Fix the parser, part 2");
      // what its page says, and the view's changes
      shown.say({ type: "ready" });
      shown.say({ type: "send", text: "Go on", how: "auto", afterTurn: false, id: 4 });
      shown.active = true;
      await settle();
      assert.deepEqual(heard, [{ type: "ready" }, { type: "send", text: "Go on", how: "auto", afterTurn: false, id: 4 }]);
      assert.deepEqual([views, surface.visible, surface.active], [1, true, true]);
      shown.visible = false;
      await settle();
      assert.deepEqual([views, surface.visible, surface.active], [2, false, true]);
      // closed by the user: told, and nothing more goes to it
      shown.dispose();
      await settle();
      assert.equal(gone, 1);
      surface.post({ type: "key", key: "find" });
      await settle();
      assert.equal(shown.posts.length, 2);
      // disposed by the core: gone at once, and from the window
      const other = ports.chats.open("|def", "Write the docs", PAGE);
      let otherGone = 0;
      other.onDidDispose(() => otherGone++);
      await settle();
      other.dispose();
      assert.equal(otherGone, 1, "at once");
      await settle();
      assert.equal(fakes.chats.opened[1].disposed, true);
      other.dispose();
      assert.equal(otherGone, 1, "once");
    });

    test("chats: openLater runs once the place is made", async () => {
      const { ports, fakes, settle } = make((f) => { f.chats.openLaterNeeded = true; });
      const { chats } = ports;
      assert.equal(chats.opensLater, true);
      let changes = 0;
      chats.onDidChangePlace(() => changes++);
      // as ChatPanes.open does: asked again once the place is made, it opens then
      let opened = 0;
      const open = () => {
        if (chats.openLater(open)) return;
        opened++;
      };
      open();
      await settle();
      assert.equal(opened, 0, "it waits");
      fakes.chats.ready();
      await settle();
      assert.deepEqual([opened, changes, chats.opensLater], [1, 1, false], "once the place is made");
      assert.equal(chats.openLater(() => opened++), false, "made: now");
      await settle();
      assert.equal(opened, 1);
      // gone again (VS Code: the view closed): it waits again
      fakes.chats.openLaterNeeded = true;
      await settle();
      assert.deepEqual([chats.opensLater, changes], [true, 2]);
      open();
      await settle();
      assert.equal(opened, 1);
      fakes.chats.ready();
      await settle();
      assert.equal(opened, 2);
    });

    // (Talpy Chat's view in VS Code's side bar, the side bar closed: a chat opened there isn't on screen, so it
    // must not say it is, not even for a moment, nor read its conversation as a shown one would)
    test("chats: one opened in the side bar while it's hidden starts hidden, and its view changes only when the window shows it", async () => {
      const { ports, fakes, settle } = make((f) => {
        f.chats.sideBar = true;
        f.chats.sideShown = false;
      });
      const { chats } = ports;
      assert.deepEqual(chats.place, { sideBar: true, sideShown: false, sideMade: true, sideCan: true }, "as the window's");
      let places = 0;
      chats.onDidChangePlace(() => places++);
      const surface = chats.open("|abc", "Fix the parser", PAGE);
      let views = 0;
      surface.onDidChangeView(() => views++);
      assert.deepEqual([surface.visible, surface.active], [false, false], "hidden, not in front, as it opens");
      await settle();
      assert.equal(fakes.chats.opened.length, 1);
      assert.deepEqual([views, surface.visible, surface.active], [0, false, false], "nothing changed: nothing told");
      // the window shows its side bar: the chat with it
      fakes.chats.sideShown = true;
      await settle();
      assert.deepEqual([views, surface.visible, surface.active, places], [1, true, false, 1]);
      assert.deepEqual(chats.place, { sideBar: true, sideShown: true, sideMade: true, sideCan: true });
      // shown: the next chat there starts shown, and takes the first one's place
      const next = chats.open("|def", "Write the docs", PAGE);
      assert.equal(next.visible, true);
      await settle();
      assert.deepEqual([fakes.chats.opened[0].disposed, next.visible], [true, true]);
      // tabs again (talpyDen.chatPlace): shown as it opens, and in front once the window says so
      fakes.chats.sideBar = false;
      fakes.chats.sideShown = false;
      await settle();
      assert.equal(places, 3);
      assert.equal(chats.open("|ghi", "Read the logs", PAGE).visible, true);
    });

    // (the side bar its place but its view not made yet, as a chat opens without waiting for it: the window opens a
    // tab of its own, shown, and the core's surface starts so too, not hidden as the side bar's would)
    test("chats: one opened for the side bar before its view is made starts as a shown tab", async () => {
      const { ports, fakes, settle } = make((f) => {
        f.chats.sideBar = true;
        f.chats.sideShown = false;
        f.chats.openLaterNeeded = true;
      });
      const { chats } = ports;
      assert.deepEqual(chats.place, { sideBar: true, sideShown: false, sideMade: false, sideCan: true }, "as the window's");
      const surface = chats.open("|abc", "Fix the parser", PAGE);
      assert.equal(surface.visible, true, "shown as it opens");
      await settle();
      assert.deepEqual([fakes.chats.opened.length, fakes.chats.opened[0].visible], [1, true], "the window's: a tab, shown");
      assert.equal(surface.visible, true);
      // (made now: the next chat goes to the side bar, hidden with it)
      fakes.chats.ready();
      await settle();
      assert.deepEqual(chats.place, { sideBar: true, sideShown: false, sideMade: true, sideCan: true });
      assert.equal(chats.open("|def", "Write the docs", PAGE).visible, false);
    });

    // (VS Code's Open in Editor Tab and Move to Side Bar: a chat opened in a tab when asked, whatever the place, and one
    // moved to the other place, the same surface, as the window says it shows then)
    test("chats: one opened in a tab when asked starts as a shown tab; one moved is the same surface, told as it shows", async () => {
      const { ports, fakes, settle } = make((f) => {
        f.chats.sideBar = true;
        f.chats.sideShown = false;
      });
      const { chats } = ports;
      const tab = chats.open("|abc", "Fix the parser", PAGE, "tab");
      assert.equal(tab.visible, true, "a tab of its own, shown, the side bar hidden or not");
      const side = chats.open("|def", "Write the docs", PAGE);
      assert.equal(side.visible, false, "the side bar's, hidden with it");
      let views = 0;
      let gone = 0;
      side.onDidChangeView(() => views++);
      side.onDidDispose(() => gone++);
      await settle();
      assert.deepEqual(fakes.chats.opened.map((s) => s.where), ["tab", undefined]);
      assert.equal(fakes.chats.opened[0].disposed, false, "a tab doesn't take the side bar's place");
      side.moveTo?.("tab");
      await settle();
      assert.deepEqual(fakes.chats.opened[1].moves, ["tab"]);
      assert.deepEqual([views, side.visible, gone], [1, true, 0], "the same surface, shown now");
      assert.equal(fakes.chats.opened.length, 2, "nothing opened for it");
    });

    // (VS Code's Open In ▸ Side Bar with tabs the default, talpyDen.chatPlace tab: the side bar's view made first, waited
    // for, then the chat there, as the side bar's starts, whatever the default)
    test("chats: the side bar asked with tabs the default: its view made first, then the chat there, as its own starts", async () => {
      const { ports, fakes, settle } = make((f) => {
        f.chats.sideCan = true;
        f.chats.sideShown = false;
        f.chats.openLaterNeeded = true;
      });
      const { chats } = ports;
      assert.deepEqual(chats.place, { sideBar: false, sideShown: false, sideMade: false, sideCan: true }, "as the window's");
      assert.equal(chats.openLater(() => undefined, "tab"), false, "a tab waits for nothing");
      const ran: string[] = [];
      assert.equal(chats.openLater(() => ran.push("side"), "sideBar"), true, "the view first");
      await settle();
      fakes.chats.ready();
      await settle();
      assert.deepEqual(ran, ["side"]);
      const side = chats.open("|abc", "Fix the parser", PAGE, "sideBar");
      assert.deepEqual([side.visible, side.inSideBar], [false, true], "the side bar's, hidden with it");
      await settle();
      assert.deepEqual([fakes.chats.opened[0].where, fakes.chats.opened[0].inSideBar, side.inSideBar], ["sideBar", true, true]);
      assert.equal(chats.open("|def", "Write the docs", PAGE).visible, true, "the default: a tab, shown");
    });

    test("pages: open, receive, visible, post, close", async () => {
      let first!: FakePage;
      const { ports, fakes, settle } = make((f) => { first = f.pages.open({ ready: true }); });
      assert.deepEqual(ports.pages.pages.map(info), [{ id: first.id, editorTab: false, visible: true, ready: true }], "open before");
      const opened: ViewPage[] = [];
      ports.pages.onDidOpen((p) => opened.push(p));
      const tab = fakes.pages.open({ editorTab: true, visible: false });
      await settle();
      assert.deepEqual(opened.map(info), [{ id: tab.id, editorTab: true, visible: false, ready: false }]);
      assert.deepEqual(ports.pages.pages.map((p) => p.id), [first.id, tab.id]);
      const agents = fakes.pages.open({ agents: true });
      await settle();
      assert.deepEqual(ports.pages.pages.map((p) => !!p.agents), [false, false, true], "the Agents page is said to be one");
      agents.close();
      opened.length = 1;
      const page = opened[0];
      const heard: unknown[] = [];
      const visibility: boolean[] = [];
      let closed = 0;
      page.onDidReceive((m) => heard.push(m));
      page.onDidChangeVisible((v) => visibility.push(v));
      page.onDidClose(() => closed++);
      tab.say({ type: "ready" });
      tab.say({ type: "open", chat: { key: "|abc" } });
      tab.show(true);
      await settle();
      assert.deepEqual(heard, [{ type: "ready" }, { type: "open", chat: { key: "|abc" } }]);
      assert.equal(page.ready, true, "its script said so");
      assert.deepEqual([visibility, page.visible], [[true], true]);
      page.post({ type: "showTab", tab: "week" });
      page.post({ type: "gameBest", game: "run", best: 120 });
      await settle();
      assert.deepEqual(tab.posts, [{ type: "showTab", tab: "week" }, { type: "gameBest", game: "run", best: 120 }]);
      assert.deepEqual(first.posts, []);
      tab.close();
      await settle();
      assert.equal(closed, 1);
      assert.deepEqual(ports.pages.pages.map((p) => p.id), [first.id]);
      page.post({ type: "showTab", tab: "chats" });
      await settle();
      assert.equal(tab.posts.length, 2, "nothing once it's closed");
    });

    // What the core's Talpy Chat and dashboard tell the window, with what the after-turn replies and Keep going
    // added: a reply for when the turn ends that its chat's service refused, with why and when it's
    // tried again (PaneChat.queued's refused and retryAt, worked out in the core: queuedRetryAt); in the view's state,
    // the queue's refused and refusals, a row whose turn is over while its background work runs (turnOver) and an
    // account's held cap. Only the few fields are compared (never the whole state: a failing diff of it is large)
    test("chats and pages: a refused reply's retry, a turn that's over and a held cap reach the window as the core made them", async () => {
      let first!: FakePage;
      const { ports, fakes, settle } = make((f) => { first = f.pages.open({ ready: true }); });
      const now = Date.now();
      const state = demoState(now);
      const group = state.status!.groups[0];
      const row = group.sessions.find((s) => s.state === "working") ?? group.sessions[0];
      row.turnOver = true;
      group.cap = { pct: 85, label: "5h", key: "five_hour", resetsAt: now + 3_600_000, held: true };
      const retryAt = now + 600_000;
      const reply: QueuedTask = {
        id: "q-after-turn", host: "", profile: (group.profileKeys ?? [""])[0], account: group.name, folder: row.cwd, folderShort: row.cwd,
        prompt: "/compact", plan: null, planProfile: null, planTitle: "", startAt: retryAt, createdAt: now - 60_000, error: "", due: false,
        chat: row.chatId || row.sessionId, name: row.name, afterTurn: true, how: "auto", session: row.sessionId,
        refused: "its background service is busy with the chat's tasks", refusals: 3,
      };
      state.status!.queue = [...(state.status!.queue ?? []), reply];
      // the chat's tab: the core's ChatPanes on these ports (the conversation read as empty)
      const backend = {
        pane: async (args: string[]) => (args.includes("--wait") ? { ok: true, unchanged: true } : { ok: true, items: [], more: false, stamp: "s1" }),
      } as unknown as Backend;
      const dash = {
        opened() {}, state: () => state, refresh: async () => undefined, pollHost: async () => undefined, setActionError() {}, setActionInfo() {},
        onState: () => ({ dispose() {} }), onLive: () => ({ dispose() {} }), liveHook: false,
      } as unknown as Dashboard;
      const actions = { canMoveToClaudeCode: () => false } as unknown as Actions;
      const panes = new ChatPanes(new FakeHost(), backend, dash, ports.chats, actions, ports.terminals, ports.editor);
      try {
        panes.open(chatRefOf(row));
        await settle();
        const tab = fakes.chats.opened[0];
        assert.ok(tab, "the chat's tab opened in the window");
        tab.say({ type: "ready" });
        // (its state comes once the conversation's first read has answered)
        assert.ok(await until(() => tab.of("chat").length > 0, 10000), "its state came");
        const told = tab.of("chat")[0].chat;
        assert.deepEqual(told.queued, { id: "q-after-turn", prompt: "/compact", error: "", refused: "its background service is busy with the chat's tasks", retryAt, back: true });
      } finally {
        panes.dispose();
      }
      // the dashboard's page: the view's state as the core posts it
      ports.pages.pages[0].post({ type: "state", state });
      await settle();
      const posted = first.of("state")[0]?.state;
      assert.ok(posted, "the state came");
      const queued = posted.status?.queue?.find((t) => t.id === "q-after-turn");
      assert.deepEqual([queued?.afterTurn, queued?.refused, queued?.refusals, queued?.startAt], [true, reply.refused, 3, retryAt]);
      const shownRow = posted.status?.groups[0].sessions.find((s) => s.key === row.key);
      assert.equal(shownRow?.turnOver, true);
      assert.deepEqual(posted.status?.groups[0].cap, { pct: 85, label: "5h", key: "five_hour", resetsAt: now + 3_600_000, held: true });
    });

    test("window: show and setUpUsageBars", async () => {
      const { ports, fakes, settle } = make();
      ports.window.show(VIEW);
      ports.window.show({ ...VIEW, badge: { waiting: 0, finished: 2 } });
      ports.window.setUpUsageBars();
      await settle();
      assert.deepEqual(fakes.window.shown, [VIEW, { ...VIEW, badge: { waiting: 0, finished: 2 } }]);
      assert.equal(fakes.window.usageBars, 1);
    });

    test("session: run reaches the session", async () => {
      const { serve, settle } = make();
      const ran: SessionCall[] = [];
      let disposed = false;
      let finish = () => undefined as void;
      const inner: Session = {
        async run(call) {
          if (disposed) return;
          ran.push(call);
          if (call.call === "refresh") await new Promise<void>((done) => (finish = done));
          if (call.call === "addAccount") throw new Error("Couldn't add it");
        },
        agentsBusy: async () => ({ working: 2, waiting: 1 }),
        dispose: () => void (disposed = true),
      };
      const session = serve(inner);
      await session.run({ call: "chatKey", key: "find" });
      await session.run({ call: "sendPlanFeedback", file: "/home/u/.claude/plans/fix-the-parser.md", slug: "fix-the-parser" });
      assert.deepEqual(ran, [{ call: "chatKey", key: "find" }, { call: "sendPlanFeedback", file: "/home/u/.claude/plans/fix-the-parser.md", slug: "fix-the-parser" }]);
      // done once the session's run is
      let done = false;
      const refreshing = session.run({ call: "refresh" }).then(() => void (done = true));
      await settle();
      assert.deepEqual([ran.length, done], [3, false]);
      finish();
      await refreshing;
      assert.equal(done, true);
      await assert.rejects(session.run({ call: "addAccount" }), { message: "Couldn't add it" });
      assert.deepEqual(await session.agentsBusy(), { working: 2, waiting: 1 }, "the agents' chats at work, as the session counts them");
      // disposed: a call does nothing
      session.dispose();
      assert.equal(disposed, true);
      await session.run({ call: "nextChat" });
      await settle();
      assert.equal(ran.length, 4);
    });
  });
}
