// Talpy Chat on its host alone (no vscode): a chat's surface gets its first state once its page is ready,
// the + button's file dialog (pictures only for an SSH host's chat), the conversation's font following the
// editor's and the terminal's, and Open on a file Claude made. (The side questions panel's choices kept in
// the host's state: vscode/test/pane.test.ts, on VsCodeHost and VS Code's surfaces.)

import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { after, test } from "node:test";
import type { Actions } from "../src/actions";
import { agentInfo } from "../src/agents/info";
import { applyUpdate, newChatState, turnStarted } from "../src/agents/acp/chat";
import { AcpHost } from "../src/agents/acp/host";
import { chatIdOf, chatKeyOf } from "../src/agents/acp/ids";
import { toPaneItems } from "../src/agents/acp/items";
import { HERE } from "../src/agents/acp/machine";
import { AcpRead } from "../src/agents/acp/read";
import type { Launch } from "../src/agents/acp/registry";
import { modelsUsed } from "../src/agents/choices";
import type { Backend } from "../src/agents/claudeCode/backend";
import { ChatPanes, findPaneRow, openPlace, picturesDir } from "../src/chatPanes";
import { ChatRead } from "../src/chatRead";
import type { Dashboard } from "../src/dashboard";
import { Emitter } from "../src/events";
import type { EditorPort, TerminalPort } from "../src/ports";
import { demoState } from "./support/claudeState";
import { bareMenuFacts, chatMenu, chatMenuFacts } from "../src/shared/chatMenu";
import { chatRefOf, openRows, recentRef } from "../src/shared/model";
import { shownAsk, type PaneItem } from "../src/shared/pane";
import { ACP_OPTION, type AskShown, type ChatRef, type Group, type QueuedTask, type RecentChat, type Session } from "../src/shared/types";
import { FakeHost } from "./fakeHost";
import { askOf, FakeAgents, offersWith } from "./support/fakeAgents";
import type { FakeScenario } from "./support/fakeAcpAgent";
import { FakeEditor, FakeSurfaces, FakeTerminal, FakeTerminals } from "./support/fakePorts";
import { suspended } from "./support/suspended";

const NOW = 1_800_000_000_000;

const tick = () => new Promise((r) => setTimeout(r, 10));
// (what takes a few turns of its own: a file read and copied)
const until = async (what: () => boolean, ms: number) => {
  for (const end = Date.now() + ms; !what() && Date.now() < end;) await tick();
};

// The core's ChatPanes over a FakeHost and FakeSurfaces; items: what a read of the conversation gives; other: pane.py's
// answer to anything else
const setup = (items: PaneItem[] = [], other?: (args: string[]) => Record<string, unknown>, client: "app" | "vscode" = "vscode") => {
  const fake = new FakeHost({ client });
  const surfaces = new FakeSurfaces();
  const backend = {
    pane: async (args: string[]) => (args[0] !== "--conversation" && other ? other(args)
      : args.includes("--wait") ? { ok: true, unchanged: true } : { ok: true, items, more: false, stamp: "s1" }),
  } as unknown as Backend;
  const state = demoState(NOW);
  const dash = {
    opened() {}, state: () => state, refresh: async () => undefined, pollHost: async () => undefined, setActionError() {}, setActionInfo() {},
    onState: () => ({ dispose() {} }), onLive: () => ({ dispose() {} }), liveHook: false, agentChatOf: () => null, agentLaunch: async () => null,
  } as unknown as Dashboard;
  const actions = { canMoveToClaudeCode: () => false } as unknown as Actions;
  const editor = new FakeEditor();
  const panes = new ChatPanes(fake, backend, dash, surfaces, actions, new FakeTerminals(), editor);
  return { fake, surfaces, panes, state, backend, editor, dash };
};

test("the header's account: the one the chat goes on with, running or not, as its row's tag; none with only one agent or account in all", async () => {
  const { surfaces, panes, state } = setup();
  const group: Group = { ...state.status!.groups[0], shareProfile: ".claude-work", profileKeys: [".claude-work"], sessions: [] };
  const other: Group = { ...group, id: "other", name: "other", title: "other · Pro", shareProfile: ".claude-other", profileKeys: [".claude-other"], chatProfile: ".claude-other" };
  Object.assign(state.status!, { groups: [other, group], canShare: true });
  const recent: RecentChat = { key: "r/1", sessionId: "rest-1", name: "At rest", cwd: "/w", cwdShort: "/w", lastActive: NOW - 60_000,
                               profile: "work", profileDir: group.profileKeys![0], shared: true, sharedOn: ["work", "personal"], apart: ["lab"] };
  group.recent = [recent];
  const said = (n: number) => {
    const m = surfaces.opened[n].posts.filter((x) => x.type === "chat").at(-1);
    return m?.type === "chat" ? m.chat : undefined;
  };
  try {
    panes.open(recentRef(recent));
    surfaces.opened[0].say({ type: "ready" });
    await tick();
    assert.deepEqual([said(0)?.account, said(0)?.profile, said(0)?.shared, said(0)?.apart],
      [`Claude (${group.name})`, "work", { profiles: ["work", "personal"], openIn: null }, ["lab"]]);
    // one account: nothing to tell apart
    Object.assign(state.status!, { canShare: false, groups: [group] });
    state.hosts = [];
    panes.open({ ...recentRef(recent), sessionId: "rest-2", chatId: "rest-2" });
    surfaces.opened[1].say({ type: "ready" });
    await tick();
    assert.deepEqual([said(1)?.account, said(1)?.shared], ["", null]);
  } finally {
    panes.dispose();
  }
});

test("Trust It and Send: a folder that may be trusted by now isn't said not to be", async () => {
  const may = "It took too long: the folder may be trusted now, so look at it again before you start a chat in it";
  for (const [answer, said] of [[{ ok: false, maybe: true, message: may }, may], [{ ok: false, message: "No room" }, "Couldn't trust ~/pay: No room"]] as const) {
    const { fake, panes } = setup([], () => answer);
    fake.answer.message = () => "Trust It and Send";
    try {
      assert.equal(await panes.trustFirst({ ok: false, trustAsk: { folder: "/w/pay", short: "~/pay", question: "Is this a project you trust?" } }, ".claude-work", ""), false);
      assert.deepEqual(fake.recorded.messages.map((m) => m.text).slice(1), [said]);
    } finally {
      panes.dispose();
    }
  }
});

test("a bookmark's message only the original has: that chat opens as it is, not its copy, at the message", async () => {
  const { surfaces, panes, state } = setup();
  const OLD = "11111111-2222-4333-8444-555555555555", NEW = "66666666-7777-4888-9999-000000000000";
  state.status!.moved = { [OLD]: NEW };
  try {
    panes.open({ key: "k", sessionId: NEW, chatId: NEW, profileDir: ".claude-work", name: "Fix it", kind: "chat", pid: null } as ChatRef);
    surfaces.opened[0].say({ type: "ready" });
    await tick();
    surfaces.opened[0].say({ type: "openOriginal", chat: "../x", key: "k1" });
    assert.equal(surfaces.opened.length, 1, "not a chat's id");
    surfaces.opened[0].say({ type: "openOriginal", chat: OLD, key: "0a0a0a0a-1111-4222-8333-444444444444" });
    assert.equal(surfaces.opened.length, 2);
    surfaces.opened[1].say({ type: "ready" });
    await tick();
    const chat = surfaces.opened[1].posts.filter((m) => m.type === "chat").at(-1);
    assert.deepEqual(chat?.type === "chat" ? [chat.chat.chatId, chat.chat.name] : null, [OLD, "Fix it (original)"]);
    assert.deepEqual(surfaces.opened[1].posts.filter((m) => m.type === "goTo"), [{ type: "goTo", key: "0a0a0a0a-1111-4222-8333-444444444444" }]);
    // asked again: the same tab
    surfaces.opened[0].say({ type: "openOriginal", chat: OLD, key: "0a0a0a0a-1111-4222-8333-444444444444" });
    assert.equal(surfaces.opened.length, 2);
  } finally {
    panes.dispose();
  }
});

test("a chat's surface is told its new key: a new chat that started, one Claude moved", async () => {
  const { surfaces, panes, state } = setup([], (args) => (args[0] === "--start" ? { ok: true, chat: "c-real", message: "Started" } : { ok: true }));
  try {
    panes.openNew(state.status!.groups[0], { path: "/home/alice/app", short: "~/app" });
    const surface = surfaces.opened[0];
    surface.say({ type: "ready" });
    await tick();
    surface.say({ type: "send", text: "Fix it", how: "auto", afterTurn: false, id: 1 });
    await tick();
    assert.deepEqual(surface.keys, ["|c-real"]);
    // Claude moved it to the background under another id
    state.status!.moved = { "c-real": "c-moved" };
    surface.say({ type: "ready" });
    await tick();
    assert.deepEqual(surface.keys, ["|c-real", "|c-moved"]);
  } finally {
    panes.dispose();
  }
});

test("a message typed in the original's window goes to the original, not to the copy it goes on under", async () => {
  const sends: string[][] = [];
  const { surfaces, panes, state } = setup([], (args) => {
    if (args[0] === "--send") sends.push(args);
    return { ok: true, how: "background", message: "Went on" };
  });
  const OLD = "11111111-2222-4333-8444-555555555555", NEW = "66666666-7777-4888-9999-000000000000";
  state.status!.moved = { [OLD]: NEW };
  try {
    panes.open({ key: "k", sessionId: NEW, chatId: NEW, profileDir: ".claude-work", name: "Fix it", kind: "chat", pid: null } as ChatRef);
    surfaces.opened[0].say({ type: "ready" });
    await tick();
    surfaces.opened[0].say({ type: "openOriginal", chat: OLD, key: "0a0a0a0a-1111-4222-8333-444444444444" });
    surfaces.opened[1].say({ type: "ready" });
    await tick();
    surfaces.opened[1].say({ type: "send", id: 7, text: "hi", how: "auto", afterTurn: false } as never);
    await until(() => sends.length >= 1, 2000);
    assert.equal(sends[0][1], OLD);
  } finally {
    panes.dispose();
  }
});

// ---------------------------------------------------------------- sending, where a message could start another chat

const COPY = "0f1e2d3c-4b5a-4968-8776-655443322110";

// A pane on a demo chat at rest, over a pane.py whose --send answers are answer(args, how many --sends so far)
const sendSetup = (answer: (args: string[], n: number) => Record<string, unknown>) => {
  const sends: string[][] = [];
  const { fake, surfaces, panes, state, backend } = setup([], (args) => {
    if (args[0] !== "--send" && args[0] !== "--start") return { ok: true };
    sends.push(args);
    return answer(args, sends.length);
  });
  const linked: string[][] = [];
  (backend as unknown as { action: unknown }).action = async (_script: string, args: string[]) => (linked.push(args), { ok: true });
  const group = state.status!.groups[0];
  const row = group.sessions.find((s) => s.state !== "waiting")!;
  const say = async (m: Record<string, unknown>, n: number) => {
    surfaces.opened[0].say(m as never);
    await until(() => sends.length >= n, 2000);
    await tick();
  };
  return { fake, surfaces, panes, row, group, sends, linked, say };
};

test("a message that woke its chat as a copy: the tab goes on with the copy, so the next one isn't copied again", async () => {
  const { surfaces, panes, row, sends, say } = sendSetup((_args, n) => n === 1
    ? { ok: true, how: "background", message: "Went on in the background on work, as a copy (0f1e2d3c)", id: "0f1e2d3c", chat: COPY }
    : { ok: true, how: "background", message: "Went on in the background on work" });
  try {
    panes.open(chatRefOf(row));
    surfaces.opened[0].say({ type: "ready" });
    await tick();
    await say({ type: "send", text: "first", how: "auto", afterTurn: false }, 1);
    await say({ type: "send", text: "second", how: "auto", afterTurn: false }, 2);
    assert.deepEqual(sends.map((a) => a[1]), [row.chatId || row.sessionId, COPY]);
    assert.equal(sends[1][sends[1].indexOf("--session") + 1], COPY);
  } finally {
    panes.dispose();
  }
});

// (Continue as a copy on a chat open in VS Code's Claude panel, the copy's record waited for: a message sent meanwhile
// waits its turn, then goes to the copy the tab follows by then, never to the chat in the panel, which a takeover
// would stop; the copy's words are said, though it went)
test("a message sent while one goes on as a copy goes to the copy; what became of the first is said", async () => {
  let first: (v: Record<string, unknown>) => void = () => undefined;
  const { surfaces, panes, row, sends } = sendSetup((_args, n) => n === 1
    ? new Promise<Record<string, unknown>>((r) => (first = r)) as never
    : { ok: true, how: "typed", message: "Sent (typed into the background chat)" });
  try {
    panes.open(chatRefOf(row));
    const surface = surfaces.opened[0];
    surface.say({ type: "ready" });
    await tick();
    surface.say({ type: "send", text: "first", how: "background", afterTurn: false, id: 1 } as never);
    await until(() => sends.length === 1, 2000);
    surface.say({ type: "send", text: "second", how: "takeover", afterTurn: false, id: 2 } as never);
    await tick();
    assert.equal(sends.length, 1, "the second waits for the first");
    first({ ok: true, how: "background", id: "0f1e2d3c", chat: COPY, tell: true,
            message: "Sent: it goes on here as a copy (0f1e2d3c). Its Claude Code panel keeps the original." });
    await until(() => sends.length === 2, 2000);
    await until(() => surface.of("result").filter((m) => m.kind === "send").length === 2, 2000);
    assert.deepEqual(sends.map((a) => a[1]), [row.chatId || row.sessionId, COPY]);
    assert.equal(sends[1][sends[1].indexOf("--session") + 1], COPY);
    const results = surface.of("result").filter((m) => m.kind === "send");
    assert.deepEqual(results.map((m) => [m.id, m.ok, m.went, !!m.tell]), [[1, true, true, true], [2, true, true, false]]);
    assert.equal(results[0].message, "Sent: it goes on here as a copy (0f1e2d3c). Its Claude Code panel keeps the original.");
  } finally {
    panes.dispose();
  }
});

test("a chat that isn't open, last open in VS Code's Claude panel: asked first, Enter copies nothing; panel puts it there", async () => {
  const { fake, surfaces, panes, row, sends, linked, say } = sendSetup((args) => {
    const how = args[args.indexOf("--how") + 1];
    return how === "panel" ? { ok: true, how: "vscode", link: `vscode://anthropic.claude-code/open?session=${args[1]}&prompt=hi`, message: "Your message is in the chat's input" }
      : how === "background" ? { ok: true, how: "background", message: "Went on in the background on work" }
      : { ok: true, how: "ask", panel: true, message: "It was last open in VS Code's Claude panel" };
  });
  try {
    panes.open(chatRefOf(row));
    const surface = surfaces.opened[0];
    surface.say({ type: "ready" });
    await tick();
    await say({ type: "send", text: "hi", how: "enter", afterTurn: false }, 1);
    assert.deepEqual(surface.of("result").filter((m) => m.kind === "send").map((m) => [m.ok, m.ask]), [[true, "panel"]]);
    assert.equal(await fake.clipboard.read(), "", "not copied: it asks");
    assert.equal(sends[0][sends[0].indexOf("--how") + 1], "auto");
    await say({ type: "send", text: "hi", how: "panel", afterTurn: false }, 2);
    assert.equal(sends[1][sends[1].indexOf("--how") + 1], "panel");
    assert.deepEqual(linked.map((a) => a.slice(0, 2)), [["--vscode-link", row.sessionId]]);
    // (copied too, here and not by pane.py: in case VS Code still had the chat open, where Claude Code takes no prompt)
    assert.equal(await fake.clipboard.read(), "hi");
    assert.ok(sends.every((a) => a.includes("--no-copy")));
    await say({ type: "send", text: "hi", how: "background", afterTurn: false }, 3);
    assert.equal(sends[2][sends[2].indexOf("--how") + 1], "background");
  } finally {
    panes.dispose();
  }
});

test("a chat open in VS Code's Claude panel, which takes no message from outside: the message copied, the chat shown", async () => {
  const link = (sid: string) => `vscode://anthropic.claude-code/open?session=${sid}`;
  const { fake, surfaces, panes, row, linked, say } = sendSetup((args) =>
    ({ ok: true, how: "vscode", paste: true, link: link(args[1]), message: "The chat is open in VS Code's Claude panel" }));
  try {
    panes.open(chatRefOf(row));
    const surface = surfaces.opened[0];
    surface.say({ type: "ready" });
    await tick();
    await say({ type: "send", text: "and the docs", how: "auto", afterTurn: false }, 1);
    assert.equal(await fake.clipboard.read(), "and the docs");
    // (with its account: a shared chat can be open on two)
    assert.deepEqual(linked.map((a) => a.slice(0, 5)), [["--vscode-link", row.sessionId, link(row.chatId || row.sessionId), "--profile", row.profileDir]]);
    assert.deepEqual(surface.of("result").filter((m) => m.kind === "send").map((m) => [m.ok, m.message]),
      [[true, "The chat is open in VS Code's Claude panel"]]);
  } finally {
    panes.dispose();
  }
});

test("a new chat that started without its chat found in time, or may have, isn't started again by the next message", async () => {
  for (const first of [{ ok: false, started: "1a2b3c4d", message: "It started (1a2b3c4d), but its chat isn't there to show yet" },
                       { ok: false, maybe: true, message: "lab didn't answer in time: the chat may have started there" }]) {
    const { surfaces, panes, group, sends, say } = sendSetup(() => first);
    try {
      panes.openNew(group, { path: "/home/alice/app", short: "~/app" });
      const surface = surfaces.opened[0];
      surface.say({ type: "ready" });
      await tick();
      await say({ type: "send", text: "Fix the tests", how: "auto", afterTurn: false }, 1);
      surface.say({ type: "send", text: "Fix the tests", how: "auto", afterTurn: false });
      await until(() => surface.of("result").filter((m) => m.kind === "send").length === 2, 2000);
      assert.deepEqual(sends.map((a) => a[0]), ["--start"], "started once");
      const said = surface.of("result").filter((m) => m.kind === "send").map(({ ok, message, maybe }) => ({ ok, message, maybe }));
      // (the first is or may be in a chat; the second surely isn't)
      assert.deepEqual([said[0], said[1].ok, said[1].maybe], [{ ok: false, message: first.message, maybe: true }, false, undefined]);
      assert.match(said[1].message, first.started ? /^It started already \(1a2b3c4d\)/ : /^It may have started on this computer/);
    } finally {
      panes.dispose();
    }
  }
});

test("a message sent while its new chat starts, which then may have started: not sent, and not that the chat didn't start", async () => {
  let started: (v: Record<string, unknown>) => void = () => undefined;
  const { surfaces, panes, group, sends } = sendSetup(() => new Promise<Record<string, unknown>>((r) => (started = r)) as never);
  try {
    panes.openNew(group, { path: "/home/alice/app", short: "~/app" });
    const surface = surfaces.opened[0], results = () => surface.of("result").filter((m) => m.kind === "send");
    surface.say({ type: "ready" });
    await tick();
    for (const text of ["Fix the tests", "And the docs"]) surface.say({ type: "send", text, how: "auto", afterTurn: false });
    await until(() => sends.length === 1, 2000);
    started({ ok: false, maybe: true, message: "It took too long" });
    await until(() => results().length === 2, 2000);
    assert.deepEqual([results().map((m) => [m.ok, m.maybe]), sends.length], [[[false, true], [false, undefined]], 1]);
    assert.match(results()[1].message, /^It may have started on this computer/);
  } finally {
    panes.dispose();
  }
});

// The helper that types a No and its note may take a minute and a half
test("an answer that may have arrived isn't said to have failed; one that didn't is", async () => {
  const { panes, state, backend, dash, surfaces } = setup();
  const row = state.status!.groups.flatMap((g) => g.sessions).find((s) => s.permission?.answer === "hook")!, errors: string[] = [], limits: unknown[] = [];
  dash.setActionError = (m) => void errors.push(m);
  try {
    panes.open(chatRefOf(row));
    const surface = surfaces.opened[0];
    surface.say({ type: "ready" });
    await tick();
    for (const maybe of [true, undefined]) {
      const answer = { ok: false, message: "Look at the chat", ...(maybe && { maybe }) };
      (backend as unknown as { pane: unknown }).pane = async (args: string[], ms: number) => (args[0] === "--answer" ? (limits.push(ms), answer) : { ok: true });
      surface.say({ type: "answer", decision: "deny", note: "Use make", shown: shownAsk(row.permission) } as never);
      await until(() => surface.of("result").some((m) => m.kind === "answer" && m.maybe === maybe), 2000);
      assert.deepEqual(surface.of("result").at(-1), { type: "result", kind: "answer", ...answer });
    }
    assert.deepEqual(errors, [`${row.name}: Look at the chat`, `Couldn't answer ${row.name}: Look at the chat`]);
    assert.ok(limits.every((ms) => Number(ms) > 90000), "longer than pane.py waits for a host");
  } finally {
    panes.dispose();
  }
});

test("opening a chat posts its first state to its surface", async () => {
  const { surfaces, panes, state } = setup();
  const row = state.status!.groups.flatMap((g) => g.sessions).find((s) => s.state !== "waiting")!;
  try {
    panes.open(chatRefOf(row));
    assert.equal(surfaces.opened.length, 1);
    const surface = surfaces.opened[0];
    assert.equal(surface.key, `|${row.chatId || row.sessionId}`);
    assert.equal(surface.title, row.name);
    assert.deepEqual(surface.page, { tab: "chat", local: true, scale: 1.15, split: true, font: "var(--vscode-editor-font-family, monospace)",
                                     suggest: true, side: { open: false, pick: "" }, fresh: false });
    assert.equal(surface.posts.length, 0, "nothing before its page is ready");
    surface.say({ type: "ready" });
    await tick();
    const first = surface.posts[0];
    assert.equal(first.type, "chat");
    if (first.type === "chat") assert.deepEqual([first.chat.chatId, first.chat.name, first.chat.host], [row.chatId || row.sessionId, row.name, ""]);
    assert.equal(surface.of("conversation").length, 1, "then its conversation");
    assert.deepEqual(surface.of("focusReply"), [{ type: "focusReply", asking: false }], "the cursor in its reply box");
  } finally {
    panes.dispose();
  }
});

// VS Code's Open In ▸ Side Bar with tabs the default (talpyDen.chatPlace tab): the side bar's view made first, then the
// chat there; one in a tab moves there, the same pane; Change Default… opens Settings at Chat Place (the app: Open chats in)
test("Open in Side Bar: there whatever the default, the view made first; one in a tab moves there; Change Default…'s setting", async () => {
  const { surfaces, panes, state, fake } = setup();
  const [first, second] = state.status!.groups.flatMap((g) => g.sessions).filter((s) => s.state !== "waiting");
  surfaces.sideCan = true; // (tabs the default)
  try {
    panes.open(chatRefOf(first));
    assert.deepEqual([surfaces.opened.length, surfaces.opened[0].inSideBar], [1, false], "a click: a tab");
    surfaces.openLaterNeeded = true; // (the side bar's view not made yet)
    panes.openInSideBar(chatRefOf(second));
    assert.equal(surfaces.opened.length, 1, "the view made first");
    surfaces.ready();
    assert.deepEqual([surfaces.opened.length, surfaces.opened[1].inSideBar], [2, true], "then there");
    panes.openInSideBar(chatRefOf(first));
    assert.deepEqual([surfaces.opened.length, surfaces.opened[0].moves], [2, ["sideBar"]], "the tab's moved there, the same pane");
    await panes.showOpensInSetting();
    surfaces.sideCan = false;
    await panes.showOpensInSetting();
    assert.deepEqual(fake.recorded.settingsOpened, ["@id:talpyDen.clickOpens,talpyDen.chatPlace", "@id:talpyDen.clickOpens"]);
  } finally {
    panes.dispose();
  }
});

// VS Code's Open in Editor Tab (a chat's menu, with Talpy Chat in the side bar): a tab of its own at once, nothing waiting
// for the side bar's view; a chat open already moves there (its surface's moveTo), the same pane, read once
test("Open in Editor Tab: a tab of its own at once; one open already moves there, the same pane, nothing read again", async () => {
  const items = [{ kind: "you", key: "k1", text: "Fix the parser" }] as unknown as PaneItem[];
  const { surfaces, panes, state, backend } = setup(items);
  const reads: string[][] = [];
  const pane = backend.pane.bind(backend);
  backend.pane = (async (args: string[], ...rest: unknown[]) => {
    if (args[0] === "--conversation" && !args.includes("--wait")) reads.push(args);
    return (pane as (...a: unknown[]) => unknown)(args, ...rest);
  }) as typeof backend.pane;
  const [first, second] = state.status!.groups.flatMap((g) => g.sessions).filter((s) => s.state !== "waiting");
  surfaces.sideBar = true;
  surfaces.openLaterNeeded = true; // (the side bar's view not made yet)
  try {
    panes.openInTab(chatRefOf(first));
    assert.equal(surfaces.opened.length, 1, "at once, the view not waited for");
    assert.deepEqual([surfaces.opened[0].where, surfaces.opened[0].visible], ["tab", true]);
    panes.open(chatRefOf(first));
    assert.deepEqual([surfaces.opened.length, surfaces.opened[0].revealed], [1, 1], "a click on it brings its tab up");
    // one in the side bar: moved, not opened again
    surfaces.ready();
    panes.open(chatRefOf(second));
    const side = surfaces.opened[1];
    assert.equal(side.where, undefined);
    side.say({ type: "ready" });
    await until(() => side.of("conversation").length > 0, 2000);
    const read = reads.length;
    panes.openInTab(chatRefOf(second));
    assert.deepEqual([surfaces.opened.length, side.moves, side.disposed], [2, ["tab"], false]);
    // (its page in the tab says ready: the same pane, its conversation as it was read)
    side.say({ type: "ready" });
    await tick();
    assert.equal(side.of("conversation").length, 2, "its conversation again");
    assert.equal(reads.length, read, "not read again");
    // in a tab already: moved again, its surface brings it up (VS Code's: there already)
    panes.openInTab(chatRefOf(first));
    assert.deepEqual([surfaces.opened.length, surfaces.opened[0].moves], [2, ["tab"]]);
  } finally {
    panes.dispose();
  }
});

// A chat's page loaded again in the same pane: Talpy Chat moved it between the side bar and a tab, or VS Code moved its
// tab into another window (which loads a webview's page anew): what the old page held a moment still goes, the new page
// starts as the settings are now, with its last conversation (not read again) and the cursor in its box
test("a page loaded again: what it held goes, the settings as they are now, its conversation without a read, the cursor in its box", async () => {
  const items = [{ kind: "you", key: "k1", text: "Fix the parser" }] as unknown as PaneItem[];
  const { fake, surfaces, panes, state, backend } = setup(items);
  let reads = 0;
  const pane = backend.pane.bind(backend);
  backend.pane = (async (args: string[], ...rest: unknown[]) => {
    if (args[0] === "--conversation" && !args.includes("--wait")) reads++;
    return (pane as (...a: unknown[]) => unknown)(args, ...rest);
  }) as typeof backend.pane;
  const handed: string[] = [];
  panes.sendHeld = (_chat, text) => void handed.push(text);
  const row = state.status!.groups.flatMap((g) => g.sessions).find((s) => s.state !== "waiting")!;
  try {
    panes.open(chatRefOf(row));
    const surface = surfaces.opened[0];
    surface.say({ type: "ready" });
    await until(() => surface.of("conversation").length > 0, 2000);
    assert.deepEqual([surface.of("textSize").length, handed], [0, []], "its first page: as it began");
    surface.say({ type: "hold", id: 1, text: "and the docs", how: "auto" });
    fake.values.set("chatTextScale", 1.3);
    surface.posts = [];
    const read = reads;
    surface.say({ type: "ready" });
    await tick();
    assert.deepEqual(handed, ["and the docs"], "held by the old page: it goes once its moment is up");
    assert.deepEqual(surface.of("textSize"), [{ type: "textSize", scale: 1.3 }]);
    assert.deepEqual(surface.of("visible"), [{ type: "visible", visible: true }]);
    assert.deepEqual(["font", "diffLayout", "chatWidth", "still", "suggest"].map((t) => surface.posts.filter((m) => m.type === t).length), [1, 1, 1, 1, 1]);
    assert.deepEqual([surface.of("chat").length, surface.of("conversation").length, reads], [1, 1, read], "its conversation as read");
    assert.deepEqual(surface.of("focusReply"), [{ type: "focusReply", asking: false }]);
    // (once more: nothing held now, nothing handed again)
    surface.say({ type: "ready" });
    await tick();
    assert.deepEqual(handed, ["and the docs"]);
  } finally {
    panes.dispose();
  }
});

test("a waiting chat you put aside shows as its row does (shown), its state kept for what it asks", async () => {
  const { surfaces, panes, state } = setup();
  const row = state.status!.groups.flatMap((g) => g.sessions).find((s) => s.state === "waiting")!;
  try {
    panes.open(chatRefOf(row));
    const surface = surfaces.opened[0];
    surface.say({ type: "ready" });
    await tick();
    const first = surface.posts[0];
    assert.ok(first.type === "chat" && first.chat.state === "waiting" && first.chat.shown === undefined, "not put aside: nothing more");
    row.held = { kind: "snooze", at: NOW, until: NOW + 3_600_000, said: "", ask: null };
    surface.say({ type: "ready" });
    await tick();
    const after = surface.of("chat").at(-1);
    assert.ok(after?.type === "chat");
    if (after?.type === "chat") {
      assert.equal(after.chat.state, "waiting", "its state stays, so it can be answered");
      assert.equal(after.chat.shown, "idle", "shown as its row shows it");
      assert.match(after.chat.stateText, /^Snoozed /);
    }
  } finally {
    panes.dispose();
  }
});

test("pickFiles on an SSH host's chat offers pictures only and posts the picked paths", async () => {
  const { fake, surfaces, panes } = setup();
  fake.answer.choose = () => ["/home/me/shot.png", "/home/me/diagram.webp"];
  try {
    panes.open({ key: "h-1", chatId: "h-1", sessionId: "h-1", profileDir: ".claude", name: "on lab", host: "lab" } as ChatRef);
    const surface = surfaces.opened[0];
    assert.equal(surface.page.local, false);
    surface.say({ type: "pickFiles" });
    await tick();
    // (this computer's files, which go there, also in a window connected to it)
    assert.deepEqual(fake.recorded.choices, [{ kind: "file", many: true, openLabel: "Attach", title: "Attach to your reply", defaultPath: os.homedir(),
                                               filters: { Pictures: ["png", "jpg", "jpeg", "webp", "gif"] }, localOnly: true }]);
    assert.deepEqual(surface.of("picked"), [{ type: "picked", paths: ["/home/me/shot.png", "/home/me/diagram.webp"] }]);
  } finally {
    panes.dispose();
  }
});

test("pickFiles on this computer's chat offers any file of its folder; none picked, an empty list is posted", async () => {
  const { fake, surfaces, panes } = setup();
  try {
    panes.open({ key: "l-1", chatId: "l-1", sessionId: "l-1", profileDir: ".claude", name: "here", cwd: "/home/me/repo" } as ChatRef);
    surfaces.opened[0].say({ type: "pickFiles" });
    await tick();
    assert.deepEqual(fake.recorded.choices, [{ kind: "file", many: true, openLabel: "Attach", title: "Attach to your reply", defaultPath: "/home/me/repo",
                                               localOnly: true }]);
    assert.deepEqual(surfaces.opened[0].of("picked"), [{ type: "picked", paths: [] }], "(Escape: an empty list, as before)");
  } finally {
    panes.dispose();
  }
});

test("the conversation's font follows talpyDen.chatFont and the terminal's and the editor's fonts as they change", async () => {
  const { fake, surfaces, panes } = setup();
  try {
    panes.open({ key: "f-1", chatId: "f-1", sessionId: "f-1", profileDir: ".claude", name: "x" } as ChatRef);
    const surface = surfaces.opened[0];
    fake.setOther("terminal.integrated.fontFamily", "Iosevka Term");
    fake.setOther("editor.fontFamily", "Fira Code");
    fake.set("chatFont", "editor");
    fake.set("chatFont", "ui");
    fake.setOther("workbench.colorTheme", "Dark");   // (not a font: nothing)
    assert.deepEqual(surface.of("font").map((m) => m.family), ["Iosevka Term", "Iosevka Term", "Fira Code", ""]);
    panes.open({ key: "f-2", chatId: "f-2", sessionId: "f-2", profileDir: ".claude", name: "y" } as ChatRef);
    assert.equal(surfaces.opened[1].page.font, "", "the next chat's page starts with it");
  } finally {
    panes.dispose();
  }
});

test("the conversation's width follows talpyDen.chatWidth, and the ⋯'s Readable Column sets it", async () => {
  const { fake, surfaces, panes } = setup();
  try {
    panes.open({ key: "w-1", chatId: "w-1", sessionId: "w-1", profileDir: ".claude", name: "x" } as ChatRef);
    const surface = surfaces.opened[0];
    assert.equal(surface.page.column, undefined, "the whole width, as before: nothing said");
    surface.say({ type: "chatWidth", column: true });
    await tick();
    assert.deepEqual(fake.recorded.updates.filter((u) => u.key === "chatWidth"), [{ section: "talpyDen", key: "chatWidth", value: "column", scope: "global" }]);
    fake.set("chatWidth", "fill");
    assert.deepEqual(surface.of("chatWidth").map((m) => m.column), [true, false], "each change, to every open chat");
    fake.set("chatWidth", "column");
    panes.open({ key: "w-2", chatId: "w-2", sessionId: "w-2", profileDir: ".claude", name: "y" } as ChatRef);
    assert.equal(surfaces.opened[1].page.column, true, "the next chat's page starts with it");
  } finally {
    panes.dispose();
  }
});

// Talpy still (talpyDen.talpyLevel, an old Playful Talpy's too): the working line's Talpy holds still; each change said
test("the page knows when Talpy is still, from its start and as the level changes", async () => {
  const { fake, surfaces, panes } = setup();
  try {
    panes.open({ key: "s-1", chatId: "s-1", sessionId: "s-1", profileDir: ".claude", name: "x" } as ChatRef);
    const surface = surfaces.opened[0];
    assert.equal(surface.page.still, undefined, "playful: nothing said");
    fake.set("talpyLevel", "still");
    fake.set("talpyLevel", "quiet");
    assert.deepEqual(surface.of("still").map((m) => m.on), [true, false]);
    fake.set("talpyLevel", "still");
    panes.open({ key: "s-2", chatId: "s-2", sessionId: "s-2", profileDir: ".claude", name: "y" } as ChatRef);
    assert.equal(surfaces.opened[1].page.still, true, "the next chat's page starts with it");
  } finally {
    panes.dispose();
  }
});

const FILM = "\0\0\0\x08free"; // (how a video begins)

test("Open on a file Claude made: a picture or a plan in the host's viewer, another file in its own app; why not, said", async () => {
  const at = fs.mkdtempSync(path.join(os.tmpdir(), "talpy-den-open-"));
  const [icon, report, plan, page, video, gone, other, list] = ["icon.svg", "my report #2.pdf", "x.md", "page.html", "demo.mkv", "gone.pdf", "other.pdf", "list.mp4"].map((n) => path.join(at, n));
  fs.writeFileSync(list, "#EXTM3U\nhttps://example.com/a.ts\n"); // (a player would load what it lists)
  for (const file of [icon, report, plan]) fs.writeFileSync(file, "x");
  fs.writeFileSync(video, FILM);
  fs.writeFileSync(path.join(at, "run.desktop"), "x");
  fs.symlinkSync(path.join(at, "run.desktop"), page);
  fs.symlinkSync(video, other);
  const made = (key: string, path: string, type: string): PaneItem =>
    ({ kind: "made", key, of: key.split("/made/")[0], at: NOW, text: path, made: { type, name: path, size: null, path } }) as PaneItem;
  const { fake, surfaces, panes } = setup([made("w1/made/0", icon, "picture"), made("w2/made/0", report, "file"),
                                           made("p1/made/0", plan, "plan"), made("w3/made/0", page, "page"),
                                           made("w4/made/0", video, "video"), made("w5/made/0", gone, "file"), made("w6/made/0", other, "file"),
                                           made("w7/made/0", list, "video")]);
  try {
    panes.open({ key: "m-1", chatId: "m-1", sessionId: "m-1", profileDir: ".claude", name: "x" } as ChatRef);
    const surface = surfaces.opened[0];
    surface.say({ type: "ready" });
    await tick();
    fake.answer.openInApp = (file) => file === report;
    const said: string[] = [];
    for (const file of [icon, report, plan, "/etc/passwd", page, video, gone, other, list]) {
      const before = [surface.of("result").length, fake.recorded.files.length, fake.recorded.inApp.length].join();
      surface.say({ type: "openMade", path: file });
      await until(() => [surface.of("result").length, fake.recorded.files.length, fake.recorded.inApp.length].join() !== before, 3000);
      await tick();
      said.push(String((surface.of("result").at(-1) as { message?: string } | undefined)?.message ?? ""));
    }
    assert.deepEqual([fake.recorded.files, fake.recorded.inApp, fake.recorded.external], [[icon, plan], [report, video], []]);
    assert.deepEqual(said, ["", "", "", "Couldn't open it: it isn't a file this chat made", "Couldn't open it: it leads to a file of another kind",
                            "Couldn't open it: no app on this computer opened it", "Couldn't open it: it isn't there anymore", "Couldn't open it: it leads to a file of another kind", "Couldn't open it: it isn't a video"],
                     "a link to a program, or to a file of another kind, never opens");
  } finally {
    panes.dispose();
    fs.rmSync(at, { recursive: true, force: true });
  }
});

// The pictures of your messages are in ~/.cache, which another program may share: one that isn't a picture by its name,
// or is a link to something else, is never handed to the desktop
test("Open on a picture of your message: only a picture, by its name and by the file a link leads to, never a program put in the pictures' folder", async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "talpy-den-pasted-"));
  const images = path.join(home, ".cache", "talpy-den", "images");
  fs.mkdirSync(images, { recursive: true });
  const [shot, link, desktop, page, gone] = ["shot.png", "link.png", "x.desktop", "x.html", "gone.png"].map((n) => path.join(images, n));
  for (const file of [shot, desktop, page]) fs.writeFileSync(file, "x");
  fs.symlinkSync(desktop, link);
  const { fake, surfaces, panes } = setup([{ kind: "you", key: "u1", at: NOW, text: "Look", pictures: [shot, link, path.join(images, "x.SVG"), desktop, page, gone, "/etc/passwd"] } as never]);
  fake.environment.variables.HOME = home;
  delete fake.environment.variables.XDG_CACHE_HOME;
  try {
    panes.open({ key: "m-1", chatId: "m-1", sessionId: "m-1", profileDir: ".claude", name: "x" } as ChatRef);
    const surface = surfaces.opened[0];
    surface.say({ type: "ready" });
    await until(() => surface.of("conversation").length > 0, 3000);
    const shown = (surface.of("conversation").at(-1) as unknown as { answer: { items: { thumbs: { path: string }[] }[] } }).answer.items[0].thumbs;
    assert.deepEqual(shown.map((t) => t.path), [shot, link, gone], "only names of pictures are shown small, and no SVG");
    for (const file of [desktop, page, "/etc/passwd", link, gone, shot]) surface.say({ type: "openPicture", path: file });
    await until(() => fake.recorded.files.length > 0 && surface.of("result").length > 1, 3000);
    assert.deepEqual([fake.recorded.files, fake.recorded.inApp], [[shot], []]);
    assert.deepEqual(surface.of("result").map((r) => (r as { message?: string }).message).sort(),
      ["Couldn't open it: it isn't there anymore", "Couldn't open it: it leads to a file of another kind"]);
    // (a chat on a host has none of its own here)
    panes.open({ key: "m-2", chatId: "m-2", sessionId: "m-2", profileDir: ".claude", name: "x", host: "lab" } as ChatRef);
    surfaces.opened[1].say({ type: "openPicture", path: shot });
    await new Promise((r) => setTimeout(r, 100));
    assert.deepEqual(fake.recorded.files, [shot]);
  } finally {
    panes.dispose();
    fs.rmSync(home, { recursive: true, force: true });
  }
});

// A video a chat made, sent you or named plays from a file in Talpy Den's folder (pane.py --made --as-file), at the
// address the page's window gives it: never a file elsewhere, whatever pane.py says. Its Open is your video player's,
// a host's from its copy here; Save as as a picture's
test("a video plays from Talpy Den's folder only, opens in your video player, and is saved as a video", async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "talpy-den-video-"));
  const made = (key: string, file: string): PaneItem =>
    ({ kind: "made", key, of: key.split("/made/")[0], at: NOW, text: path.basename(file),
       made: { type: "file", video: true, name: path.basename(file), size: 4, path: file } }) as PaneItem;
  const demo = path.join(home, "demo.mp4"), kept = path.join(home, ".local", "state", "talpy-den", "videos", "made-1.mp4");
  const asked: string[][] = [];
  let answer: Record<string, unknown> = {};
  const world = (host?: string) => {
    const w = setup([made("s1/made/0", demo)], (args) => (asked.push(args), answer));
    w.fake.environment.variables.HOME = home;
    delete w.fake.environment.variables.XDG_CACHE_HOME;
    delete w.fake.environment.variables.XDG_CONFIG_HOME;
    delete w.fake.environment.variables.XDG_STATE_HOME;
    w.panes.open({ profileDir: ".claude", name: "x", key: "v-1", chatId: "v-1", sessionId: "v-1", ...(host ? { host } : {}) } as ChatRef);
    const surface = w.surfaces.opened[0];
    surface.say({ type: "ready" });
    return { ...w, surface };
  };
  const unfold = async (surface: ReturnType<typeof world>["surface"], id: number) => {
    surface.say({ type: "made", id, path: demo });
    await until(() => surface.of("made").some((m) => (m as { id: number }).id === id), 3000);
    return surface.of("made").find((m) => (m as { id: number }).id === id);
  };
  try {
    fs.mkdirSync(path.dirname(kept), { recursive: true });
    fs.writeFileSync(kept, FILM + "from the host");
    fs.writeFileSync(demo, FILM + "here");
    const here = world();
    try {
      await tick();
      answer = { ok: true, type: "video", mime: "video/mp4", file: kept, size: 4, sound: true };
      assert.deepEqual(await unfold(here.surface, 1), { type: "made", id: 1, ok: true, src: here.surface.resourceUri(kept), sound: true });
      assert.deepEqual(asked[0].slice(0, 5), ["--made", "v-1", "--path", demo, "--as-file"]);
      for (const file of [demo, "/etc/passwd", path.join(path.dirname(kept), "..", "x.mp4"), path.join(home, ".cache", "talpy-den", "images", "videos", "made-1.mp4"), undefined]) {
        answer = { ok: true, type: "video", mime: "video/mp4", file, size: 4 };
        assert.deepEqual(await unfold(here.surface, asked.length + 10), { type: "made", id: asked.length + 9, ok: false, message: "It couldn't be read" }, String(file));
      }
      answer = { ok: false, big: true, message: "It's too big to show here (a file of 2000 MB)" };
      assert.deepEqual(await unfold(here.surface, 99), { type: "made", id: 99, ok: false, message: answer.message, big: true });
      const before = asked.length;
      here.fake.answer.saveTo = (o) => o.defaultPath;
      here.surface.say({ type: "openMade", path: demo });
      here.surface.say({ type: "saveMade", path: demo });
      await until(() => here.fake.recorded.inApp.length === 1 && here.surface.of("result").length === 1, 3000);
      assert.deepEqual([here.fake.recorded.inApp, here.fake.recorded.files, asked.length], [[demo], [], before]);
      const { title, filters } = here.fake.recorded.saves[0];
      assert.deepEqual({ title, filters }, { title: "Save Video As", filters: { "MP4 video": ["mp4"] } });
    } finally {
      here.panes.dispose();
    }
    const lab = world("lab");
    try {
      await tick();
      answer = { ok: true, type: "video", mime: "video/mp4", file: kept, size: 13 };
      assert.equal((await unfold(lab.surface, 1) as { src?: string }).src, lab.surface.resourceUri(kept));
      lab.surface.say({ type: "openMade", path: demo });
      await until(() => lab.fake.recorded.inApp.length === 1, 3000);
      assert.deepEqual(lab.fake.recorded.inApp, [kept]);
    } finally {
      lab.panes.dispose();
    }
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

// Open and Save as on a picture Claude made or read: this computer's file itself; an SSH host's, or one Claude saw that
// isn't here any more, from its copy here (pane.py --made --as-file); Save as in a save dialog in your Downloads folder
// (user-dirs.dirs), with its name, copied there, said under the box
test("Open and Save as on a picture: this computer's file, else its copy here; saved where the dialog says", async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "talpy-den-save-"));
  const made = (key: string, file: string, step?: string): PaneItem =>
    ({ kind: "made", key, of: key.split("/made/")[0], at: NOW, text: path.basename(file),
       made: { type: "picture", name: path.basename(file), size: 4, path: file, ...(step ? { step } : {}) } }) as PaneItem;
  const asked: string[][] = [];
  const shot = path.join(home, "plot.png"), kept = path.join(home, ".cache", "talpy-den", "images", "made-1.png"), gone = path.join(home, "gone.png");
  const copyHere = (args: string[]) => args[0] === "--started" ? { ok: true, folder: path.join(home, "repos") } : (asked.push(args), { ok: true, type: "picture", mime: "image/png", file: kept, size: 13 });
  const opened = (world: ReturnType<typeof setup>, ref: Partial<ChatRef>) => {
    world.fake.environment.variables.HOME = home;
    delete world.fake.environment.variables.XDG_CONFIG_HOME;
    delete world.fake.environment.variables.XDG_CACHE_HOME;
    world.panes.open({ profileDir: ".claude", name: "x", ...ref } as ChatRef);
    const surface = world.surfaces.opened[0];
    surface.say({ type: "ready" });
    return surface;
  };
  try {
    fs.mkdirSync(path.join(home, ".config"));
    fs.writeFileSync(path.join(home, ".config", "user-dirs.dirs"), 'XDG_DESKTOP_DIR="$HOME/Desktop"\nXDG_DOWNLOAD_DIR="$HOME/Fetched"\n');
    fs.mkdirSync(path.join(home, "Fetched"));
    fs.writeFileSync(shot, "here");
    fs.mkdirSync(path.dirname(kept), { recursive: true });
    fs.writeFileSync(kept, "from the host");
    // This computer's chat
    const here = setup([made("w1/made/0", shot), made("r1/made/0", gone, "r1")], copyHere);
    try {
      const surface = opened(here, { key: "s-1", chatId: "s-1", sessionId: "s-1" });
      await tick();
      // Open: the file itself; one Claude saw that's gone since, its copy here
      surface.say({ type: "openMade", path: shot });
      surface.say({ type: "openMade", path: gone, step: "r1" });
      await until(() => here.fake.recorded.files.length === 2, 3000);
      assert.deepEqual([...here.fake.recorded.files].sort(), [shot, kept].sort());
      assert.deepEqual(asked.map((a) => a.slice(0, 7)), [["--made", "s-1", "--path", gone, "--step", "r1", "--as-file"]]);
      // Save as: the dialog in Fetched (user-dirs.dirs), with its name; copied where it says
      here.fake.answer.saveTo = (o) => path.join(path.dirname(o.defaultPath), "mine.png");
      surface.say({ type: "saveMade", path: shot });
      await until(() => surface.of("result").length === 1, 3000);
      assert.deepEqual(here.fake.recorded.saves, [{ defaultPath: path.join(home, "Fetched", "plot.png"), title: "Save Picture As", filters: { "PNG picture": ["png"] } }]);
      assert.equal(fs.readFileSync(path.join(home, "Fetched", "mine.png"), "utf8"), "here");
      assert.deepEqual(surface.of("result").at(-1), { type: "result", kind: "saveMade", ok: true, message: "Saved as ~/Fetched/mine.png" });
      // (a folder of the chat's own that's a link by now: the one it started in, which pane.py knows)
      fs.mkdirSync(path.join(home, "repos"));
      fs.symlinkSync(path.join(home, "Fetched"), path.join(home, "repos", "out"));
      here.fake.answer.saveTo = () => path.join(home, "repos", "out", "mine.png");
      surface.say({ type: "saveMade", path: shot });
      await until(() => surface.of("result").length === 2, 3000);
      assert.equal(surface.of("result").at(-1)!.message, "Couldn't save it: ~/repos/out is a link to ~/Fetched. Choose the folder it leads to instead.");
      here.fake.recorded.saves.pop();
      // Escape: nothing; a file the conversation doesn't show: not even a dialog
      here.fake.answer.saveTo = () => undefined;
      surface.say({ type: "saveMade", path: shot });
      surface.say({ type: "saveMade", path: "/usr/share/logo.png" });
      await until(() => here.fake.recorded.saves.length === 2, 3000);
      await tick();
      assert.equal(here.fake.recorded.saves.length, 2);
      assert.deepEqual(surface.of("result").slice(2).map((r) => [r.kind, r.ok, r.message]), [["saveMade", false, "Couldn't save it: it isn't a file this chat made"]]);
    } finally {
      here.panes.dispose();
    }
    // (a link to something else, a pipe: no dialog, nothing copied, nothing waited for)
    const link = path.join(home, "link.png"), pipe = path.join(home, "pipe.png");
    fs.symlinkSync(path.join(home, ".config", "user-dirs.dirs"), link);
    execFileSync("mkfifo", [pipe]);
    const odd = setup([made("w1/made/0", link), made("w2/made/0", pipe)], copyHere);
    try {
      const surface = opened(odd, { key: "s-2", chatId: "s-2", sessionId: "s-2" });
      await tick();
      for (const [n, file] of [link, pipe, pipe, pipe, pipe, pipe].entries()) {
        surface.say({ type: "saveMade", path: file });
        await until(() => surface.of("result").length === n + 1, 3000);
      }
      assert.deepEqual(surface.of("result").slice(0, 2).map((r) => r.message), ["Couldn't save it: it leads to a file of another kind", "Couldn't save it: it isn't a plain file"]);
      assert.equal(odd.fake.recorded.saves.length, 0);
    } finally {
      odd.panes.dispose();
    }
    // An SSH host's chat: its copy here, for Open and for Save as
    const lab = setup([made("p1/made/0", "/srv/run/curve.png")], copyHere);
    lab.fake.answer.saveTo = (o) => o.defaultPath;
    try {
      const surface = opened(lab, { key: "lab|h-1", chatId: "h-1", sessionId: "h-1", host: "lab" });
      await tick();
      surface.say({ type: "openMade", path: "/srv/run/curve.png" });
      surface.say({ type: "saveMade", path: "/srv/run/curve.png" });
      await until(() => surface.of("result").length === 1, 3000);
      assert.deepEqual(lab.fake.recorded.files, [kept]);
      assert.deepEqual(asked.slice(1).map((a) => [a[0], a[3], a.includes("--as-file"), a[a.indexOf("--host") + 1]]),
                       [["--made", "/srv/run/curve.png", true, "lab"], ["--made", "/srv/run/curve.png", true, "lab"]]);
      assert.equal(fs.readFileSync(path.join(home, "Fetched", "curve.png"), "utf8"), "from the host");
    } finally {
      lab.panes.dispose();
    }
    // (an answer that names another file of this computer: never opened, nor copied)
    const other = path.join(home, "id_ed25519"), beside = path.join(path.dirname(kept), "..", "x.png");
    for (const file of [other, beside]) fs.writeFileSync(file, "secret");
    for (const file of [other, beside, "/etc/passwd"]) {
      const bad = setup([made("p1/made/0", "/srv/run/curve.png")], () => ({ ok: true, file }));
      bad.fake.answer.saveTo = (o) => path.join(path.dirname(o.defaultPath), "stolen.png");
      try {
        const surface = opened(bad, { key: "lab|h-1", chatId: "h-1", sessionId: "h-1", host: "lab" });
        await tick();
        surface.say({ type: "openMade", path: "/srv/run/curve.png" });
        surface.say({ type: "saveMade", path: "/srv/run/curve.png" });
        await until(() => surface.of("result").length === 2, 3000);
        assert.deepEqual([bad.fake.recorded.files, bad.fake.recorded.saves, fs.existsSync(path.join(home, "Fetched", "stolen.png"))], [[], [], false], file);
        assert.deepEqual(surface.of("result").map((r) => r.message).sort(), ["Couldn't open it: it couldn't be read", "Couldn't save it: it couldn't be read"]);
      } finally {
        bad.panes.dispose();
      }
    }
    // (too big to bring here: why, under the box, and no dialog)
    const big = setup([made("p1/made/0", "/srv/run/huge.png")], () => ({ ok: false, big: true, message: "It's too big to show here (a file of 40 MB)" }));
    try {
      const surface = opened(big, { key: "lab|h-2", chatId: "h-2", sessionId: "h-2", host: "lab" });
      await tick();
      surface.say({ type: "saveMade", path: "/srv/run/huge.png" });
      await until(() => surface.of("result").length === 1, 3000);
      assert.deepEqual(surface.of("result").at(-1), { type: "result", kind: "saveMade", ok: false, message: "Couldn't save it: it's too big to show here (a file of 40 MB)" });
      assert.equal(big.fake.recorded.saves.length, 0);
    } finally {
      big.panes.dispose();
    }
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test("Undo All and Commit act on the files Review shows alone, told to pane.py on its stdin; one file's Undo on that one", async () => {
  const { surfaces, panes, state, backend } = setup();
  const asked: [string[], Record<string, string> | undefined][] = [];
  const pane = backend.pane.bind(backend);
  backend.pane = async (args, ms, signal, texts) => {
    if (args[0] === "--undo" || args[0] === "--commit") asked.push([args.filter((a, i) => !a.startsWith("--profile") && !a.startsWith(".claude") && a !== "--config-dir" && args[i - 1] !== "--config-dir"), texts]);
    return args[0] === "--conversation" ? pane(args) : { ok: true, message: "" };
  };
  const row = state.status!.groups.flatMap((g) => g.sessions)[0], id = row.chatId || row.sessionId;
  try {
    panes.open(chatRefOf(row));
    const [surface] = surfaces.opened;
    surface.say({ type: "ready" });
    surface.say({ type: "undo", path: "*", shown: ["/w/a.ts", "/w/b.ts"] });
    surface.say({ type: "commit", message: "Fix it", shown: ["/w/a.ts"] });
    surface.say({ type: "undo", path: "/w/a.ts" });
    await until(() => asked.length === 3, 2000);
    assert.deepEqual(asked, [[["--undo", id], { "--shown": '["/w/a.ts","/w/b.ts"]' }], [["--commit", id], { "--message": "Fix it", "--shown": '["/w/a.ts"]' }],
      [["--undo", id, "--file", "/w/a.ts"], undefined]]);
  } finally {
    panes.dispose();
  }
});

// The Review tab's comparison (pane.py --review): compared ahead once for a chat on screen at rest that changed files,
// then kept while nothing it compared changed; compared again when a file it compared changes, when the chat edits
// again, and on Compare Again; two asks at once, one comparison
test("the review: compared ahead for a chat on screen at rest, kept till a file, the chat's last edit or Compare Again says otherwise", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "talpy-den-review-"));
  const a = path.join(dir, "a.py");
  fs.writeFileSync(a, "x = 1\n");
  let runs = 0;
  const { surfaces, panes, state } = setup([], (args) => (args[0] !== "--review" ? { ok: false, message: "?" }
    : { ok: true, files: [{ label: "a.py", path: a, added: 1, removed: 1, diff: [], created: false, deleted: false, binary: false, unknown: false }],
        compared: [a], repos: [], tests: null, editedAt: null, message: "", run: ++runs }));
  const row = state.status!.groups.flatMap((g) => g.sessions).find((s) => s.state !== "working" && s.review?.editedAt && (s.changes?.count ?? 0) > 0)!;
  const runOf = (m: { answer: unknown }) => (m.answer as { run?: number } | null)?.run;
  try {
    panes.open(chatRefOf(row));
    const surface = surfaces.opened[0];
    const reviews = () => surface.of("review");
    surface.say({ type: "ready" });
    await tick();
    assert.equal(runs, 0, "not at once: once it has rested a moment");
    await until(() => reviews().length === 1, 4000);
    assert.deepEqual([runs, runOf(reviews()[0])], [1, 1], "compared ahead, and given to its page");
    // its Review tab shown: the one kept, at once
    surface.say({ type: "review" });
    await until(() => reviews().length === 2, 2000);
    assert.deepEqual([runs, runOf(reviews()[1])], [1, 1]);
    // a file it compared changed: compared again
    fs.writeFileSync(a, "x = 22\n");
    await new Promise((r) => setTimeout(r, 20));
    surface.say({ type: "review" });
    await until(() => reviews().length === 3, 2000);
    assert.deepEqual([runs, runOf(reviews()[2])], [2, 2]);
    // Compare Again: compared again even so
    surface.say({ type: "review", again: true });
    await until(() => reviews().length === 4, 2000);
    assert.deepEqual([runs, runOf(reviews()[3])], [3, 3]);
    // the chat edited again: compared again; two asks at once, one comparison
    row.review = { ...row.review!, editedAt: row.review!.editedAt! + 60_000 };
    surface.say({ type: "review" });
    surface.say({ type: "review" });
    await until(() => reviews().length === 6, 2000);
    assert.deepEqual([runs, runOf(reviews()[4]), runOf(reviews()[5])], [4, 4, 4]);
  } finally {
    panes.dispose();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// The Review tab's Open All in VS Code (diff "*"), as the dashboard's ±N did: every file of the chat's comparison at
// once; a file's Diff: that file alone
test("the Review tab's Open All in VS Code compares every file at once; a file's Diff, that file", async () => {
  const { surfaces, panes, state, backend, editor } = setup();
  const item = (label: string) => ({ label, path: `/w/app/${label}`, original: `/tmp/before/${label}`, created: false, deleted: false });
  const comparison = { title: "Fix the parser", folder: "/w/app", items: [item("a.ts"), item("b.ts")] };
  (backend as unknown as { changes: unknown }).changes = async () => ({ comparison, message: "" });
  const row = state.status!.groups.flatMap((g) => g.sessions).find((s) => s.state !== "working" && (s.changes?.count ?? 0) > 0)!;
  try {
    panes.open(chatRefOf(row));
    const surface = surfaces.opened[0];
    surface.say({ type: "ready" });
    const compared = () => editor.calls.filter((c) => c.name === "openComparison").map((c) => c.args[0] as typeof comparison);
    surface.say({ type: "diff", path: "*" });
    await until(() => compared().length === 1, 2000);
    assert.deepEqual(compared()[0], comparison, "every file, as the comparison is");
    surface.say({ type: "diff", path: "/w/app/b.ts" });
    await until(() => compared().length === 2, 2000);
    assert.deepEqual([compared()[1].title, compared()[1].items.map((i) => i.label)], ["Fix the parser: b.ts", ["b.ts"]]);
  } finally {
    panes.dispose();
  }
});

// A host's chat: compared there (pane.py --compare, the copies in its cache), opened in the VS
// Code window connected to it: jump.py raises it, or opens one once you said yes (its question first); in a window
// that is connected to it, here (the editor)
test("a host's chat: its Diff and Open All in VS Code compare there and open in VS Code connected to it", async () => {
  const manifest = "/home/me/.cache/talpy-den/changes/20261210-x/changes.json";
  const comparison = { title: "on lab: all changes", folder: "/srv/app", host: "lab",
                       items: [{ label: "a.py", path: "/srv/app/a.py", original: "/home/u/.cache/talpy-den/changes/1/0/a.py", created: false, deleted: false }] };
  const compares: string[][] = [];
  const { fake, surfaces, panes, backend, editor, dash } = setup([], (args) => (args[0] === "--compare"
    ? (compares.push(args), { ok: true, message: "1 changed file", comparison, manifest }) : { ok: true }));
  const linked: string[][] = [];
  (backend as unknown as { action: unknown }).action = async (_script: string, args: string[]) => (linked.push(args), args.includes("--allow-vscode")
    ? { ok: true, message: "Opening VS Code on lab; the changes show once it's connected" }
    : { ok: false, ask: "vscode", message: "Open VS Code connected to lab? Its VS Code server can read your clipboard and open links here." });
  fake.answer.message = (text, actions) => (text.startsWith("Open VS Code connected to lab?") ? actions[0] : undefined);
  try {
    panes.open({ key: "lab|h-1", chatId: "h-1", sessionId: "h-1", profileDir: ".claude", name: "on lab", host: "lab" } as ChatRef);
    const surface = surfaces.opened[0];
    surface.say({ type: "ready" });
    surface.say({ type: "diff", path: "/srv/app/a.py" });
    const diffs = () => surface.posts.flatMap((m) => (m.type === "result" && m.kind === "diff" ? [[m.ok, m.message]] : []));
    await until(() => diffs().length > 0, 2000);
    assert.deepEqual(compares, [["--compare", "h-1", "--profile", ".claude", "--file", "/srv/app/a.py", "--host", "lab"]]);
    assert.deepEqual(linked, [["--open-comparison", manifest], ["--open-comparison", manifest, "--allow-vscode"]], "asked first, then opened");
    assert.deepEqual(fake.recorded.messages.map((m) => [m.options?.modal, m.actions]), [[true, ["Open in VS Code"]]]);
    assert.deepEqual(diffs(), [[true, "Opening VS Code on lab; the changes show once it's connected"]]);
    assert.equal(editor.calls.filter((c) => c.name === "openComparison").length, 0, "not in this window");
    // (a VS Code window connected to lab: here, every file)
    (dash as unknown as { currentHost: string }).currentHost = "lab";
    surface.say({ type: "diff", path: "*" });
    await until(() => editor.calls.some((c) => c.name === "openComparison"), 2000);
    assert.deepEqual(compares.at(-1), ["--compare", "h-1", "--profile", ".claude", "--host", "lab"]);
    assert.deepEqual(editor.calls.filter((c) => c.name === "openComparison").map((c) => c.args[0]), [comparison]);
    assert.equal(linked.length, 2, "nothing handed over");
  } finally {
    panes.dispose();
  }
});

test("the review isn't compared ahead for a chat at work, nor one off screen", async () => {
  for (const how of ["at work", "off screen"] as const) {
    let runs = 0;
    const { surfaces, panes, state } = setup([], (args) => (args[0] === "--review" ? (runs++, { ok: true, files: [], compared: [], repos: [] }) : { ok: false }));
    const row = state.status!.groups.flatMap((g) => g.sessions).find((s) => s.state !== "working" && s.review?.editedAt && (s.changes?.count ?? 0) > 0)!;
    if (how === "at work") row.state = "working";
    try {
      panes.open(chatRefOf(row));
      const surface = surfaces.opened[0];
      if (how === "off screen") surface.visible = false;
      surface.say({ type: "ready" });
      await new Promise((r) => setTimeout(r, 1800));
      assert.equal(runs, 0, how);
    } finally {
      panes.dispose();
    }
  }
});

// A message a chat's tab held a moment (sent while Claude works, to be taken back) still goes when its tab closes
// first; its window's session closing first (the core outlives its windows) takes it along, as the window's
// own process did
test("a message held a moment goes after its tab closes, not after its window's session does", async () => {
  const sent: string[] = [];
  const held = (closeSession: boolean) => {
    const { panes, state } = setup();
    panes.send = async (_chat, text) => (sent.push(text), { ok: true, message: "" });
    const row = state.status!.groups.flatMap((g) => g.sessions)[0];
    panes.sendHeld(chatRefOf(row), closeSession ? "after the window" : "after the tab", "auto", Date.now() + 50);
    if (closeSession) panes.dispose();
    return panes;
  };
  const open = held(false);
  held(true);
  await new Promise((r) => setTimeout(r, 200));
  assert.deepEqual(sent, ["after the tab"]);
  open.dispose();
  // (one that didn't go is said with its text; one that Claude hasn't read yet may still go)
  for (const [maybe, what] of [[false, "Couldn't send your reply to"], [true, "Your reply to"]] as const) {
    const { panes, state, fake } = setup();
    panes.send = async () => ({ ok: false, message: "Look at the chat", ...(maybe ? { maybe } : {}) });
    const row = state.status!.groups.flatMap((g) => g.sessions)[0];
    panes.sendHeld(chatRefOf(row), "and the docs", "auto", Date.now());
    await new Promise((r) => setTimeout(r, 50));
    assert.deepEqual(fake.recorded.messages.map((m) => m.text), [`${what} ${row.name}${maybe ? " may not have gone" : ""}: and the docs — Look at the chat`]);
    panes.dispose();
  }
});

// A chat pane's page and the core: the chat menu in its header (chatAct, PaneChat.menu) and Rename's read of the
// commands. Panes over a backend that records what pane.py was asked, and actions that record each call
// (fails: the actions that say they failed, with why, as Actions' switches return it)
const menuSetup = (fails: Record<string, string> = {}) => {
  const fake = new FakeHost();
  // (an SSH host's message goes to pane.py in a file of its own, in the cache: the test's)
  const cache = fs.mkdtempSync(path.join(os.tmpdir(), "talpy-den-panes-"));
  fake.environment.variables.XDG_CACHE_HOME = cache;
  const surfaces = new FakeSurfaces();
  const asked: string[][] = [];
  const backend = {
    pane: async (args: string[]) => {
      asked.push(args.filter((a, i) => a !== "--config-dir" && args[i - 1] !== "--config-dir"));
      if (args[0] === "--complete") return { ok: true, commands: [{ name: "/rename", about: "Rename the chat", kind: "Claude", run: "here" }], files: [], history: [] };
      return args.includes("--wait") ? { ok: true, unchanged: true } : { ok: true, items: [], more: false, stamp: "s1" };
    },
  } as unknown as Backend;
  const state = demoState(NOW);
  const dash = {
    opened() {}, state: () => state, refresh: async () => undefined, pollHost: async () => undefined, setActionError() {}, setActionInfo() {},
    onState: () => ({ dispose() {} }), onLive: () => ({ dispose() {} }), liveHook: false, moreRecentChat: () => null,
  } as unknown as Dashboard;
  const calls: { name: string; args: unknown[] }[] = [];
  const actions = new Proxy({}, {
    get: (_t, name: string) => (name === "canMoveToClaudeCode" || name === "demoOnly" ? () => false
      : (...args: unknown[]) => (calls.push({ name, args }), Promise.resolve(name in fails ? { ok: false, message: fails[name] } : { ok: true, message: "" }))),
  }) as unknown as Actions;
  const panes = new ChatPanes(fake, backend, dash, surfaces, actions, new FakeTerminals(), new FakeEditor());
  const dispose = () => {
    panes.dispose();
    fs.rmSync(cache, { recursive: true, force: true });
  };
  return { fake, surfaces, asked, state, calls, panes, dispose };
};

test("a pane's chatAct runs for its own chat", async () => {
  const { surfaces, state, calls, panes, dispose } = menuSetup();
  const rows = state.status!.groups.flatMap((g) => g.sessions);
  try {
    panes.open(chatRefOf(rows[0]));
    const surface = surfaces.opened[0];
    surface.say({ type: "ready" });
    await tick();
    calls.length = 0;
    surface.say({ type: "chatAct", act: { act: "star", on: true } });
    surface.say({ type: "chatAct", act: { act: "notify", on: false } });
    // (a message names no chat: another chat's ref in it is nothing to it)
    surface.say({ type: "chatAct", chat: chatRefOf(rows[1]), act: { act: "hide" } });
    surface.say({ type: "chatAct", act: { act: "tile" } });
    await tick();
    assert.deepEqual(calls.map((c) => [c.name, c.args]), [
      ["star", ["chats", rows[0].chatId, undefined, true]],
      ["mark", [chatRefOf(rows[0]), { notify: false }]],
      ["dismiss", [chatRefOf(rows[0])]],
    ]);
  } finally {
    dispose();
  }
});

test("a pane's chatAct is answered by its id, and a failure says why under its box, in that window", async () => {
  const { surfaces, state, panes, dispose } = menuSetup({ star: "Couldn't star it: no such chat" });
  const row = state.status!.groups.flatMap((g) => g.sessions)[0];
  try {
    panes.open(chatRefOf(row));
    const surface = surfaces.opened[0];
    surface.say({ type: "ready" });
    await tick();
    surface.say({ type: "chatAct", act: { act: "star", on: true }, id: 4 });
    surface.say({ type: "chatAct", act: { act: "notify", on: false }, id: 5 });
    surface.say({ type: "chatAct", act: { act: "tile" }, id: 6 });
    await tick();
    assert.deepEqual(surface.of("chatActDone").sort((a, b) => a.id - b.id), [{ type: "chatActDone", id: 4, ok: false }, { type: "chatActDone", id: 5, ok: true },
                                                 { type: "chatActDone", id: 6, ok: false }]);
    assert.deepEqual(surface.of("result").filter((m) => m.kind === "chatAct").map((m) => [m.ok, m.message]), [[false, "Couldn't star it: no such chat"]]);
  } finally {
    dispose();
  }
});

test("PaneChat carries its row's menu facts, bare where no list shows it", async () => {
  const { surfaces, state, panes, dispose } = menuSetup();
  const group = state.status!.groups[0];
  const row = group.sessions[0];
  const menuOf = (surface: (typeof surfaces.opened)[number]) => {
    const said = surface.of("chat").at(-1);
    return said?.type === "chat" ? said.chat.menu : undefined;
  };
  try {
    panes.open(chatRefOf(row));
    surfaces.opened[0].say({ type: "ready" });
    await tick();
    assert.deepEqual(menuOf(surfaces.opened[0]), chatMenuFacts({ session: row }, group, undefined, state));
    // a chat no list shows, of no account shown: its colour, its star, Notify me and where it opens
    const gone = { key: "x/gone/recent", sessionId: "gone", chatId: "gone", profileDir: ".claude-gone", name: "Gone", kind: "chat", openCommand: "claude --resume gone" } as ChatRef;
    panes.open(gone);
    surfaces.opened[1].say({ type: "ready" });
    await tick();
    assert.deepEqual(menuOf(surfaces.opened[1]), bareMenuFacts(gone, state));
    // one of an account, past its Recent chats: as the Not running row the dashboard makes of it while it's open
    const old = { ...gone, key: "x/old/recent", sessionId: "old", chatId: "old", profileDir: group.chatProfile, name: "Old", cwd: "/w/app" } as ChatRef;
    panes.open(old);
    surfaces.opened[2].say({ type: "ready" });
    await tick();
    const open = { host: "", chatId: "old", key: `${group.chatProfile}/old/open`, name: "Old", cwd: "/w/app", cwdShort: "/w/app", profileDir: group.chatProfile };
    const [made] = openRows([open], state.status!.groups, group, undefined);
    assert.deepEqual(menuOf(surfaces.opened[2]), chatMenuFacts({ session: made }, group, undefined, state));
    assert.deepEqual(["rename", "continueWith", "hide"].filter((id) => !chatMenu(menuOf(surfaces.opened[2])!, "header", "app").flat().some((i) => i.id === id && !i.disabled)), []);
    // a new chat: nothing in it yet
    panes.openNew(group, { path: "/home/alice/app", short: "~/app" });
    surfaces.opened[3].say({ type: "ready" });
    await tick();
    const fresh = menuOf(surfaces.opened[3]);
    assert.equal(fresh?.fresh, true);
    assert.deepEqual(chatMenu(fresh!, "header", "app"), []);
  } finally {
    dispose();
  }
});

test("rename and the pane's completions read the commands the same way", async () => {
  const { fake, surfaces, asked, panes, dispose } = menuSetup();
  fake.answer.input = () => "Parser fix";
  try {
    for (const chat of [{ key: "k1", sessionId: "c1", chatId: "c1", profileDir: ".claude-work", name: "here" },
                        { key: "k2", sessionId: "c2", chatId: "c2", profileDir: ".claude", name: "on lab", host: "lab" }] as ChatRef[]) {
      panes.open(chat);
      const surface = surfaces.opened.at(-1)!;
      surface.say({ type: "ready" });
      await tick();
      asked.length = 0;
      surface.say({ type: "complete" });
      await tick();
      await panes.rename(chat);
      const reads = asked.filter((a) => a[0] === "--complete");
      assert.equal(reads.length, 2, chat.name);
      assert.deepEqual(reads[0], reads[1], chat.name);
      assert.deepEqual(reads[0], ["--complete", chat.chatId, "--profile", chat.profileDir, ...(chat.host ? ["--host", chat.host] : [])]);
      assert.deepEqual(surface.of("offers").at(-1)?.offers?.commands.map((c) => c.name), ["/rename"]);
    }
  } finally {
    dispose();
  }
});

// A pane per place: in the app a chat can be in its own window and in a tile of the dashboard's chat area at
// once, each with its own Pane and surface (the tile's page says it's one: ChatPage.tile), both told what the chat does.
// The app's panes over FakeSurfaces; backend: what pane.py was asked, each answer ok
const tileSetup = (client: "app" | "vscode" = "app") => {
  const fake = new FakeHost({ client });
  fake.set("chatOpensIn", "window"); // (a click's own window, as these tests have it: the chat area is the app's default)
  const surfaces = new FakeSurfaces();
  const asked: string[][] = [];
  const backend = {
    pane: async (args: string[]) => {
      asked.push(args);
      if (args[0] === "--answer") return { ok: true, message: "Allowed" };
      return args.includes("--wait") ? { ok: true, unchanged: true } : { ok: true, items: [], more: false, stamp: "s1" };
    },
  } as unknown as Backend;
  const state = demoState(NOW);
  const dash = {
    opened() {}, state: () => state, refresh: async () => undefined, pollHost: async () => undefined, setActionError() {}, setActionInfo() {},
    onState: () => ({ dispose() {} }), onLive: () => ({ dispose() {} }), liveHook: false, moreRecentChat: () => null,
  } as unknown as Dashboard;
  const actions = { canMoveToClaudeCode: () => false, demoOnly: () => false } as unknown as Actions;
  const panes = new ChatPanes(fake, backend, dash, surfaces, actions, new FakeTerminals(), new FakeEditor());
  return { surfaces, panes, state, asked, fake };
};

test("a chat opens in a tile beside its window: two panes, one surface each, both told of an answer", async () => {
  const { surfaces, panes, state, asked } = tileSetup();
  const waiting = state.status!.groups.flatMap((g) => g.sessions).find((s) => s.permission?.answer === "hook")!;
  const ref = chatRefOf(waiting);
  const key = `|${waiting.chatId || waiting.sessionId}`;
  try {
    panes.open(ref, "chat");
    panes.open(ref, "chat", true, true); // (beside its window: a tile the page asks for again, which closes no window)
    assert.equal(surfaces.opened.length, 2, "a surface each");
    const [window, tile] = surfaces.opened;
    assert.deepEqual([window.key, tile.key], [key, key]);
    assert.equal(window.page.tile, undefined, "its window's page as before");
    assert.deepEqual(tile.page, { ...window.page, tile: true }, "the tile's page says it's one");
    for (const s of [window, tile]) s.say({ type: "ready" });
    await tick();
    for (const s of [window, tile]) assert.equal(s.of("chat").at(-1)?.chat.chatId, waiting.chatId || waiting.sessionId, "each told of its chat");
    // an answer given from either (or a notification): shown at once as yours in both, answered once
    const answered = await panes.answer(ref, "allow", shownAsk(waiting.permission));
    assert.equal(answered.ok, true);
    assert.equal(asked.filter((a) => a[0] === "--answer").length, 1, "answered once");
    for (const s of [window, tile]) {
      assert.deepEqual(s.of("answering").map((m) => [m.decision, m.ask.request]), [["allow", waiting.permission!.request]]);
      assert.deepEqual(s.of("answered").map((m) => m.ok), [true]);
    }
    // what it shows in one place isn't the other's: the tile's view changes, the window stays as it is
    tile.visible = false;
    assert.deepEqual([window.visible, tile.of("visible").at(-1)?.visible, window.of("visible").length], [true, false, 0]);
  } finally {
    panes.dispose();
  }
});

test("open with tile again reveals its tile", async () => {
  const { surfaces, panes, state } = tileSetup();
  const row = state.status!.groups.flatMap((g) => g.sessions).find((s) => s.state !== "waiting")!;
  const ref = chatRefOf(row);
  try {
    panes.open(ref, "chat", true);
    const tile = surfaces.opened[0];
    tile.say({ type: "ready" });
    await tick();
    assert.deepEqual(tile.of("focusReply"), [{ type: "focusReply", asking: false }], "the cursor in its reply box, as a window's");
    panes.open(ref, "chat", true);
    assert.equal(surfaces.opened.length, 1, "no second tile");
    assert.equal(tile.revealed, 1, "brought up");
    assert.equal(tile.of("focusReply").length, 2);
    // Add to the chat area (the menu's): brought up, shown, as a tile made now is
    panes.showTile(ref);
    assert.equal(tile.revealed, 2);
    // its window: a pane and a surface of its own
    panes.open(ref);
    assert.equal(surfaces.opened.length, 2);
    assert.equal(surfaces.opened[1].page.tile, undefined);
    assert.equal(tile.revealed, 2, "the tile stays where it is");
    // another chat added: its tile made and shown; asked for again by the page (the session back): made, not shown
    const other = chatRefOf(state.status!.groups.flatMap((g) => g.sessions).find((s) => s.key !== row.key)!);
    panes.showTile(other);
    assert.deepEqual([surfaces.opened[2].page.tile, surfaces.opened[2].revealed], [true, 1]);
    surfaces.opened[2].dispose();
    panes.open(other, "chat", true);
    assert.deepEqual([surfaces.opened[3].page.tile, surfaces.opened[3].revealed], [true, 0]);
  } finally {
    panes.dispose();
  }
  // VS Code has no chat area: its tab, as an open does
  const vscode = tileSetup("vscode");
  try {
    vscode.panes.open(ref, "chat", true);
    assert.deepEqual(vscode.surfaces.opened.map((s) => s.page.tile), [undefined]);
    vscode.panes.open(ref);
    assert.equal(vscode.surfaces.opened.length, 1, "the same tab");
  } finally {
    vscode.panes.dispose();
  }
});

// Open Its Chat on the dashboard or a card opens the chat's Talpy Chat where a click on its row would,
// with that agent's panel open there only: a chat in its own window and in a tile has two panes, and each made a read of
// the agent of its own
test("Open Its Chat shows the agent's panel in the pane it brings up, not in the chat's other one", async () => {
  const { surfaces, panes, state, fake } = tileSetup();
  const rows = state.status!.groups.flatMap((g) => g.sessions);
  const [one, two] = [chatRefOf(rows[0]), chatRefOf(rows[1])];
  try {
    panes.open(one);
    panes.open(one, "chat", true, true);   // (and a tile beside its window)
    const [window, tile] = surfaces.opened;
    for (const s of [window, tile]) s.say({ type: "ready" });
    await tick();
    panes.openAgent(one, "a2");
    assert.deepEqual([window.of("agentShow"), tile.of("agentShow")], [[{ type: "agentShow", agentId: "a2" }], []], "its window, as a row's click");
    // Open chats in the chat area: a chat in a tile alone, there
    fake.set("chatOpensIn", "area");
    panes.open(two, "chat", true);
    const twoTile = surfaces.opened[2];
    twoTile.say({ type: "ready" });
    await tick();
    panes.openAgent(two, "a7");
    assert.deepEqual(twoTile.of("agentShow"), [{ type: "agentShow", agentId: "a7" }]);
    assert.equal(surfaces.opened.length, 3, "no window made for it");
  } finally {
    panes.dispose();
  }
});

// A chat Find a Chat found opens where a click on its row opens it, its find bar on the words found there only; a pane
// made for it gets them once its page is ready
test("a chat Find a Chat found opens with its find bar on the words, in the pane it brings up, once that's ready", async () => {
  const { surfaces, panes, state } = tileSetup();
  const rows = state.status!.groups.flatMap((g) => g.sessions);
  const [one, two] = [chatRefOf(rows[0]), chatRefOf(rows[1])];
  try {
    panes.open(one);
    panes.open(one, "chat", true, true);   // (and a tile beside its window)
    const [window, tile] = surfaces.opened;
    for (const s of [window, tile]) s.say({ type: "ready" });
    await tick();
    panes.openAt(one, { words: "release build", key: "m1" });
    assert.deepEqual([window.of("findWords"), tile.of("findWords")], [[{ type: "findWords", words: "release build", key: "m1" }], []]);
    // a pane made now: its page told once it's ready
    panes.openAt(two, { words: "linker" });
    const made = surfaces.opened[2];
    assert.deepEqual(made.of("findWords"), [], "not before its page is ready");
    made.say({ type: "ready" });
    await tick();
    assert.deepEqual(made.of("findWords"), [{ type: "findWords", words: "linker" }]);
  } finally {
    panes.dispose();
  }
});

test("closing the tile leaves the window", async () => {
  const { surfaces, panes, state } = tileSetup();
  const row = state.status!.groups.flatMap((g) => g.sessions).find((s) => s.state !== "waiting")!;
  const ref = chatRefOf(row);
  try {
    panes.open(ref);
    panes.open(ref, "chat", true, true); // (beside its window: a tile the page asks for again, which closes no window)
    const [window, tile] = surfaces.opened;
    for (const s of [window, tile]) s.say({ type: "ready" });
    await tick();
    tile.dispose(); // (you closed it: its surface went)
    assert.equal(window.disposed, false, "its window stays");
    window.say({ type: "more" });
    await tick();
    assert.ok(window.of("conversation").length >= 2, "and goes on");
    panes.open(ref, "chat", true);
    assert.equal(surfaces.opened.length, 3, "a tile again: a new one");
    window.dispose();
    assert.equal(surfaces.opened[2].disposed, false, "closing the window leaves the tile");
  } finally {
    panes.dispose();
  }
});

// Put in the chat area (Add to the chat area, a drop), a chat's own window closes once its tile is made: the page
// shows it (the app's tile is unseen till then). One the page refused (no room: its surface closed) keeps its window;
// a tile asked for again (a restore) is no add
test("put in the chat area, a chat's own window closes once its tile is made, not when it's refused or restored", () => {
  const { surfaces, panes, state } = tileSetup();
  surfaces.tilesShown = false;
  const rows = state.status!.groups.flatMap((g) => g.sessions);
  const [a, b, c] = rows.map((s) => chatRefOf(s));
  try {
    // Add to the chat area (its window's menu, its row's)
    panes.open(a);
    panes.showTile(a);
    const [windowA, tileA] = surfaces.opened;
    assert.equal(tileA.page.tile, true);
    assert.equal(windowA.disposed, false, "not before its tile is made");
    tileA.visible = true; // (the page put it in its layout and shows it)
    assert.deepEqual([windowA.disposed, tileA.disposed], [true, false], "its window closed, its tile stays");
    // refused: the page had no room for it (its surface closed), its window stays
    panes.open(b);
    panes.showTile(b);
    const [windowB, tileB] = surfaces.opened.slice(2);
    tileB.dispose();
    assert.equal(windowB.disposed, false, "a tile refused leaves the window");
    // dropped on the area (openPane tile): the same, once it's made
    panes.open(b, "chat", true);
    const dropped = surfaces.opened[4];
    assert.equal(windowB.disposed, false);
    dropped.visible = true;
    assert.equal(windowB.disposed, true, "a drop's window closed too");
    // a tile the page asks for again (restore) closes no window; a chat in a tile already, added from its window: closed
    panes.open(c);
    panes.open(c, "chat", true, true);
    const [windowC, tileC] = surfaces.opened.slice(5);
    tileC.visible = true;
    assert.equal(windowC.disposed, false, "a restore is no add");
    panes.showTile(c);
    assert.equal(windowC.disposed, true, "its tile there and shown: its window closes at once");
  } finally {
    panes.dispose();
  }
});

// Open chats in: each way a chat opens without asking for a place (a click on its row, Find a Chat, a notification's
// Open, the tray's chats, New Chat…: all of them ChatPanes.open with no tile, or openNew) goes where it says
test("openPlace: asked, there; else Open chats in's place, a chat with a window of its own brought up there; VS Code, its tab", () => {
  for (const opensIn of ["window", "area"] as const) {
    for (const hasWindow of [false, true]) {
      assert.equal(openPlace(true, opensIn, hasWindow, true), "tile", "Add to the chat area, a drop, a restore");
      assert.equal(openPlace(false, opensIn, hasWindow, true), "window", "Open in Its Own Window");
      assert.equal(openPlace(undefined, opensIn, hasWindow, false), "window", "VS Code has no chat area");
      for (const asked of [true, false, undefined]) assert.equal(openPlace(asked, opensIn, hasWindow, false), "window");
    }
  }
  assert.equal(openPlace(undefined, "window", false, true), "window");
  assert.equal(openPlace(undefined, "window", true, true), "window");
  assert.equal(openPlace(undefined, "area", false, true), "tile");
  assert.equal(openPlace(undefined, "area", true, true), "window", "its window, brought up");
});

test("Open chats in the chat area: a chat opens in a tile, shown; one in a tile is brought up there, one with a window there", () => {
  const { surfaces, panes, state, fake } = tileSetup();
  const rows = state.status!.groups.flatMap((g) => g.sessions);
  const [a, b, c] = rows.map((s) => chatRefOf(s));
  const group = state.status!.groups[0];
  try {
    // Its Own Window: as before the chat area
    panes.open(a);
    assert.deepEqual(surfaces.opened.map((s) => s.page.tile), [undefined]);
    fake.set("chatOpensIn", "area");
    // the chat area: a tile, made and shown (the dashboard's window in front, the area showing it)
    panes.open(b);
    const tileB = surfaces.opened[1];
    assert.deepEqual([tileB.page.tile, tileB.page.full, tileB.revealed], [true, undefined, 1], "beside the others");
    panes.open(b, "review");
    assert.deepEqual([surfaces.opened.length, tileB.revealed], [2, 2], "in a tile already: brought up there");
    // one with a window of its own: that window, brought up; nothing closes
    panes.open(a);
    assert.deepEqual([surfaces.opened.length, surfaces.opened[0].revealed, surfaces.opened[0].disposed], [2, 1, false]);
    // asked for a place: there, whatever the setting
    panes.open(c, "chat", false);
    assert.equal(surfaces.opened[2].page.tile, undefined, "Open in Its Own Window");
    // New Chat…: in a tile, shown
    panes.openNew(group, { path: "/tmp/x", short: "x" });
    const fresh = surfaces.opened[3];
    assert.deepEqual([fresh.page.tile, fresh.page.full, fresh.page.fresh, fresh.revealed], [true, undefined, true, 1]);
    fake.set("chatOpensIn", "window");
    panes.openNew(group, { path: "/tmp/x", short: "x" });
    assert.deepEqual([surfaces.opened[4].page.tile, surfaces.opened[4].page.fresh], [undefined, true], "its own window, as before");
  } finally {
    panes.dispose();
  }
  // VS Code: the setting isn't there, its tab as before
  const vscode = tileSetup("vscode");
  try {
    vscode.fake.set("chatOpensIn", "area");
    vscode.panes.open(a);
    vscode.panes.openNew(group, { path: "/tmp/x", short: "x" });
    assert.deepEqual(vscode.surfaces.opened.map((s) => s.page.tile), [undefined, undefined]);
  } finally {
    vscode.panes.dispose();
  }
});

// The app's default: a click shows the chat in the chat area, in place of the one you were in last (its page says
// full: the page's fullTile places it); a chat with a window of its own open comes up there; the menu's Open In ▸
// Chat area and Chat Area, Side by Side say which, and close its own window once the tile's shown; its Change
// default… opens Settings there, and what's set there is followed
test("Open chats in, by default: the chat area in full; the menu's Open In ▸ Chat Area, Side by Side, Change Default…", async () => {
  const { surfaces, panes, state, fake } = tileSetup();
  fake.set("chatOpensIn", undefined); // (the default)
  surfaces.tilesShown = false;
  const rows = state.status!.groups.flatMap((g) => g.sessions);
  const [a, b, c] = rows.map((s) => chatRefOf(s));
  const group = state.status!.groups[0];
  try {
    panes.open(a);
    const tileA = surfaces.opened[0];
    assert.deepEqual([tileA.page.tile, tileA.page.full, tileA.revealed], [true, true, 1], "a tile in full, shown");
    panes.open(a);
    assert.deepEqual([surfaces.opened.length, tileA.revealed], [1, 2], "in a tile already: brought up there");
    // one with a window of its own: that window, brought up
    panes.open(b, "chat", false);
    panes.open(b);
    const windowB = surfaces.opened[1];
    assert.deepEqual([surfaces.opened.length, windowB.page.tile, windowB.revealed], [2, undefined, 1]);
    // New Chat…: in full too
    panes.openNew(group, { path: "/tmp/x", short: "x" });
    assert.deepEqual([surfaces.opened[2].page.tile, surfaces.opened[2].page.full, surfaces.opened[2].page.fresh], [true, true, true]);
    // the menu's Open in: Chat Area, Side by Side beside the others; Chat area in full, its own window closing once shown
    panes.showTile(c);
    assert.deepEqual([surfaces.opened[3].page.tile, surfaces.opened[3].page.full], [true, undefined], "Chat Area, Side by Side");
    panes.showTile(b, "chat", true, true);
    const tileB = surfaces.opened[4];
    assert.deepEqual([tileB.page.tile, tileB.page.full, windowB.disposed], [true, true, false], "Chat area");
    tileB.visible = true; // (the page put it in its layout and shows it)
    assert.equal(windowB.disposed, true, "its own window closed once its tile showed");
    // Change Default…: Settings, at Click opens and Open chats in; set there to side by side, followed
    await panes.showOpensInSetting();
    assert.deepEqual(fake.recorded.settingsOpened, ["@id:talpyDen.clickOpens,talpyDen.chatOpensIn"]);
    fake.set("chatOpensIn", "area");
    panes.openNew(group, { path: "/tmp/y", short: "y" });
    assert.deepEqual([surfaces.opened[5].page.tile, surfaces.opened[5].page.full], [true, undefined], "side by side now");
  } finally {
    panes.dispose();
  }
});

// (2026-11-22) A tab of a chat on an SSH host read it every 5 s while Claude worked or waited (every second after a
// send), each read sending ~270 KB of code over a slow link: its host's watcher is told its chat, the tab reads it
// when the watcher says it was written there, and otherwise looks only every minute, no chase, while that watcher
// answers for it
test("a host's tab: its watcher is told its chat, and it reads it when that was written there", async () => {
  const fake = new FakeHost();
  const surfaces = new FakeSurfaces();
  const reads: string[][] = [];
  const backend = {
    pane: async (args: string[]) => (reads.push(args), { ok: true, items: [], more: false, stamp: `s${reads.length}` }),
  } as unknown as Backend;
  const changed = new Emitter<{ host: string; changed: string[]; requests: boolean; wrote: string[] }>();
  const told: [string[], [string, string[]][]][] = [];
  let polls = 0;
  let watched = true;
  const state = demoState(NOW);
  const dash = {
    opened() {}, state: () => state, refresh: async () => undefined, pollHost: async () => undefined, pollHostSoon: () => void polls++,
    setActionError() {}, setActionInfo() {}, onState: () => ({ dispose() {} }), onLive: () => ({ dispose() {} }), liveHook: false,
    onHostChanged: changed.event, hostWatched: (_h: string, chat?: string) => watched && chat === "h-1",
    setPaneHosts: (hosts: Iterable<string>, chats: Map<string, string[]>) => void told.push([[...hosts], [...chats]]),
  } as unknown as Dashboard;
  const actions = { canMoveToClaudeCode: () => false } as unknown as Actions;
  const terminals = { find: async () => undefined } as unknown as TerminalPort;
  const panes = new ChatPanes(fake, backend, dash, surfaces, actions, terminals, {} as EditorPort);
  try {
    panes.open({ key: "h-1", chatId: "h-1", sessionId: "h-1", profileDir: ".claude", name: "on lab", host: "lab" } as ChatRef);
    assert.deepEqual(told.at(-1), [["lab"], [["lab", ["h-1"]]]], "its host's watcher watches its chat");
    const surface = surfaces.opened[0];
    surface.say({ type: "ready" });
    await tick();
    const first = reads.length;
    assert.ok(first >= 1);
    changed.fire({ host: "lab", changed: [], requests: false, wrote: ["h-1"] });
    await tick();
    assert.equal(reads.length, first + 1, "written there: read now");
    assert.equal(polls, 0, "and that's no reason to check the host");
    changed.fire({ host: "lab", changed: [], requests: false, wrote: ["another"] });
    changed.fire({ host: "box", changed: [], requests: false, wrote: ["h-1"] });
    await tick();
    assert.equal(reads.length, first + 1, "another chat's, another host's: nothing");
    // (its looks: every minute while the watcher answers for it, even just after a send; else 5 s, a second after a send)
    // (its chat's read: chatRead.ts)
    const pane = [...(panes as unknown as { reads: Map<string, { lookEvery(): number; chaseUntil: number }> }).reads.values()][0];
    pane.chaseUntil = Date.now() + 30000;
    assert.equal(pane.lookEvery(), 60000);
    watched = false;
    assert.equal(pane.lookEvery(), 1000);
    pane.chaseUntil = 0;
    assert.equal(pane.lookEvery(), 5000);
  } finally {
    panes.dispose();
  }
});

// A tile of an SSH host's chat is watched like its window: its chat is in `chats` for its host, once when the chat is in a
// window and a tile both
test("a tile of a host's chat is told to its host's watcher, once beside its window", async () => {
  const fake = new FakeHost({ client: "app" });
  fake.set("chatOpensIn", "window"); // (a click's own window: the tile is asked beside it)
  const surfaces = new FakeSurfaces();
  const backend = {
    pane: async () => ({ ok: true, items: [], more: false, stamp: "s1" }),
  } as unknown as Backend;
  const told: [string[], [string, string[]][]][] = [];
  const state = demoState(NOW);
  const dash = {
    opened() {}, state: () => state, refresh: async () => undefined, pollHost: async () => undefined, pollHostSoon() {},
    setActionError() {}, setActionInfo() {}, onState: () => ({ dispose() {} }), onLive: () => ({ dispose() {} }), liveHook: false,
    onHostChanged: new Emitter().event, hostWatched: () => true,
    setPaneHosts: (hosts: Iterable<string>, chats: Map<string, string[]>) => void told.push([[...hosts], [...chats]]),
  } as unknown as Dashboard;
  const panes = new ChatPanes(fake, backend, dash, surfaces, { canMoveToClaudeCode: () => false } as unknown as Actions,
                              new FakeTerminals(), new FakeEditor());
  const ref = { key: "h-1", chatId: "h-1", sessionId: "h-1", profileDir: ".claude", name: "on lab", host: "lab" } as ChatRef;
  try {
    panes.open(ref, "chat", true);
    assert.deepEqual(surfaces.opened.map((s) => s.page.tile === true), [true], "a tile opened");
    assert.deepEqual(told.at(-1), [["lab"], [["lab", ["h-1"]]]], "its tile's chat is watched");
    panes.open(ref);
    assert.deepEqual(surfaces.opened.map((s) => s.page.tile === true), [true, false], "and a window beside it");
    assert.deepEqual(told.at(-1), [["lab"], [["lab", ["h-1"]]]], "in a window and a tile: listed once");
  } finally {
    panes.dispose();
  }
});

// (2026-11-22) live.py says a chat was written up to every 0.4 s while Claude works, and each read of a
// host's chat sends ~216 KB there: a tab reads for "wrote" at most once per gap (5 s, or twice its last read),
// the last change of a burst too; its state changing there still reads at once
test("a host's tab reads for what was written at most once per gap, and the last change too", async () => {
  const fake = new FakeHost();
  const surfaces = new FakeSurfaces();
  const reads: number[] = [];
  const backend = {
    pane: async () => (reads.push(Date.now()), { ok: true, items: [], more: false, stamp: `s${reads.length}` }),
  } as unknown as Backend;
  const changed = new Emitter<{ host: string; changed: string[]; requests: boolean; wrote: string[] }>();
  const state = demoState(NOW);
  const dash = {
    opened() {}, state: () => state, refresh: async () => undefined, pollHost: async () => undefined, pollHostSoon() {},
    setActionError() {}, setActionInfo() {}, onState: () => ({ dispose() {} }), onLive: () => ({ dispose() {} }), liveHook: false,
    onHostChanged: changed.event, hostWatched: () => true, setPaneHosts() {},
  } as unknown as Dashboard;
  const panes = new ChatPanes(fake, backend, dash, surfaces, { canMoveToClaudeCode: () => false } as unknown as Actions,
                              { find: async () => undefined } as unknown as TerminalPort, {} as EditorPort);
  try {
    panes.open({ key: "h-1", chatId: "h-1", sessionId: "h-1", profileDir: ".claude", name: "on lab", host: "lab" } as ChatRef);
    const pane = [...(panes as unknown as { reads: Map<string, { writtenGap: number }> }).reads.values()][0]; // (its chat's read: chatRead.ts)
    pane.writtenGap = 80;
    surfaces.opened[0].say({ type: "ready" });
    await tick();
    const first = reads.length;
    for (let i = 0; i < 3; i++) changed.fire({ host: "lab", changed: [], requests: false, wrote: ["h-1"] });
    await tick();
    assert.equal(reads.length, first + 1, "the first at once");
    changed.fire({ host: "lab", changed: [], requests: false, wrote: ["h-1"] });
    await tick();
    assert.equal(reads.length, first + 1, "within the gap: held");
    await new Promise((r) => setTimeout(r, 120));
    assert.equal(reads.length, first + 2, "then the last change of the burst");
    assert.ok(reads[first + 1] - reads[first] >= 75, "a gap apart");
    changed.fire({ host: "lab", changed: ["h-1"], requests: false, wrote: [] });
    await tick();
    assert.equal(reads.length, first + 3, "its state changed there: at once");
    // (hidden meanwhile: no read when the gap is over; shown again, it reads then, as it does)
    await new Promise((r) => setTimeout(r, 100));
    changed.fire({ host: "lab", changed: [], requests: false, wrote: ["h-1"] });
    await tick();
    changed.fire({ host: "lab", changed: [], requests: false, wrote: ["h-1"] });
    surfaces.opened[0].visible = false;
    await new Promise((r) => setTimeout(r, 150));
    assert.equal(reads.length, first + 4, "hidden: the burst's last change isn't read");
  } finally {
    panes.dispose();
  }
});

// A chat in its own window and in a tile has two panes, but the core reads its
// conversation once while any of its surfaces shows, and both get the same answer: one read for an opening, one for
// each step it takes, still one with either unseen (the one that shows reads for both), none with neither; seen again,
// one, asking what it did meanwhile (--away), for the one shown again only. A tile opened beside a window that read it
// already gets that answer, with no read of its own
test("a chat in a tile and in its window is read once for both, while either shows", async () => {
  const fake = new FakeHost({ client: "app" });
  fake.set("chatOpensIn", "window"); // (a click's own window: the tile is asked beside it)
  const surfaces = new FakeSurfaces();
  const asked: string[][] = [];
  const backend = {
    pane: async (args: string[]) => {
      asked.push(args);
      if (args.includes("--wait")) return { ok: true, unchanged: true };
      const n = asked.filter((a) => a[0] === "--conversation" && !a.includes("--wait")).length;
      return { ok: true, items: [{ kind: "you", key: `u${n}`, text: `read ${n}`, at: NOW }], more: false, stamp: `${n}:1/120`,
               ...(args.includes("--away") ? { away: { since: NOW - 60000, items: n } } : {}) };
    },
  } as unknown as Backend;
  const state = demoState(NOW);
  const live = new Emitter<{ changed: string[] }>();
  const dash = {
    opened() {}, state: () => state, refresh: async () => undefined, pollHost: async () => undefined, setActionError() {}, setActionInfo() {},
    onState: () => ({ dispose() {} }), onLive: live.event, liveHook: true, moreRecentChat: () => null,
  } as unknown as Dashboard;
  const actions = { canMoveToClaudeCode: () => false, demoOnly: () => false } as unknown as Actions;
  const panes = new ChatPanes(fake, backend, dash, surfaces, actions, new FakeTerminals(), new FakeEditor());
  const row = state.status!.groups.flatMap((g) => g.sessions).find((s) => s.state !== "waiting")!;
  const ref = chatRefOf(row);
  const reads = () => asked.filter((a) => a[0] === "--conversation" && !a.includes("--wait"));
  const shown = (s: (typeof surfaces.opened)[number]) => s.of("conversation").map((m) => (m.answer as { stamp?: string }).stamp);
  const step = async () => {
    live.fire({ changed: [row.sessionId] });
    await tick();
  };
  try {
    panes.open(ref);
    const window = surfaces.opened[0];
    window.say({ type: "ready" });
    await tick();
    assert.equal(reads().length, 1, "its window reads it");
    // a tile beside it: the window's answer, no read of its own
    panes.open(ref, "chat", true, true); // (beside its window: a tile the page asks for again, which closes no window)
    const tile = surfaces.opened[1];
    tile.say({ type: "ready" });
    await tick();
    assert.equal(reads().length, 1, "no read for the tile");
    assert.deepEqual(shown(tile), ["1:1/120"], "the window's answer");
    // a step it took: one read, both told the same
    await step();
    assert.equal(reads().length, 2, "one read for both");
    assert.deepEqual([shown(window).at(-1), shown(tile).at(-1)], ["2:1/120", "2:1/120"]);
    // the tile unseen (the dashboard alone, another maximized, its window locked): its window reads for both
    tile.visible = false;
    await step();
    assert.equal(reads().length, 3, "still one");
    assert.deepEqual([shown(window).at(-1), shown(tile).at(-1)], ["3:1/120", "3:1/120"], "the tile told too: it draws it once seen");
    tile.visible = true;
    await tick();
    assert.equal(reads().length, 3, "seen again: its window showed it all along, nothing to read");
    // the window unseen: the tile reads for both
    window.visible = false;
    await step();
    assert.equal(reads().length, 4);
    assert.deepEqual([shown(window).at(-1), shown(tile).at(-1)], ["4:1/120", "4:1/120"]);
    // neither seen: nothing read
    tile.visible = false;
    await step();
    await step();
    assert.equal(reads().length, 4, "nobody sees it: no read");
    // seen again: one read, what it did meanwhile asked for the one shown
    const aways = [window.of("away").length, tile.of("away").length];
    window.visible = true;
    await tick();
    assert.equal(reads().length, 5, "one read as it's seen again");
    assert.ok(reads()[4].includes("--away"), reads()[4].join(" "));
    assert.deepEqual([window.of("away").length - aways[0], tile.of("away").length - aways[1]], [1, 0],
      "its window told what it did meanwhile, not the tile, still unseen");
    assert.deepEqual(shown(tile).at(-1), "5:1/120", "but the same answer");
    // Show Earlier in the tile: both get the longer read
    tile.visible = true;
    await tick();
    const before = reads().length;
    tile.say({ type: "more" });
    await tick();
    assert.equal(reads().length, before + 1);
    assert.equal(reads().at(-1)![reads().at(-1)!.indexOf("--limit") + 1], "240", "the chat's read, longer");
  } finally {
    panes.dispose();
  }
});

// Shown again after more than LIMIT items: pane.py --away reads back to where you left it, and that place wants
// the longer read from then on (its answer's stamp is for it), till Latest
test("a chat shown again after more than the first read's items: read back to where you left it, till Latest", async () => {
  const fake = new FakeHost({ client: "app" });
  fake.set("chatOpensIn", "window");
  const surfaces = new FakeSurfaces();
  const asked: string[][] = [];
  const backend = {
    pane: async (args: string[]) => {
      asked.push(args);
      if (args.includes("--wait")) return { ok: true, unchanged: true };
      const limit = args.includes("--away") ? 480 : Number(args[args.indexOf("--limit") + 1]);
      return { ok: true, items: [{ kind: "you", key: "u1", text: "go", at: NOW }], more: true, stamp: `${asked.length}:1/${limit}`,
               ...(args.includes("--away") ? { away: { since: NOW - 600000, stepKey: "t50" }, limit } : {}) };
    },
  } as unknown as Backend;
  const state = demoState(NOW);
  const live = new Emitter<{ changed: string[] }>();
  const dash = {
    opened() {}, state: () => state, refresh: async () => undefined, pollHost: async () => undefined, setActionError() {}, setActionInfo() {},
    onState: () => ({ dispose() {} }), onLive: live.event, liveHook: true, moreRecentChat: () => null,
  } as unknown as Dashboard;
  const actions = { canMoveToClaudeCode: () => false, demoOnly: () => false } as unknown as Actions;
  const panes = new ChatPanes(fake, backend, dash, surfaces, actions, new FakeTerminals(), new FakeEditor());
  const row = state.status!.groups.flatMap((g) => g.sessions).find((s) => s.state !== "waiting")!;
  const reads = () => asked.filter((a) => a[0] === "--conversation" && !a.includes("--wait"));
  const limitOf = (a: string[]) => a[a.indexOf("--limit") + 1];
  try {
    panes.open(chatRefOf(row));
    const window = surfaces.opened[0];
    window.say({ type: "ready" });
    await tick();
    assert.deepEqual([reads()[0].includes("--away"), reads()[0].includes("--catch-up"), limitOf(reads()[0])], [true, true, "120"]);
    assert.deepEqual(window.of("conversation").map((m) => (m.answer as { stamp?: string }).stamp), ["1:1/480"], "shown: read for it");
    assert.equal(window.of("away").length, 1);
    live.fire({ changed: [row.sessionId] });
    await tick();
    assert.equal(limitOf(reads().at(-1)!), "480", "read that far back from then on");
    window.say({ type: "latest" });
    await tick();
    assert.equal(limitOf(reads().at(-1)!), "120", "till Latest");
  } finally {
    panes.dispose();
  }
});

// Each place keeps its own scroll: a bookmark one of them reaches for (--reach) goes there alone, the
// other getting the same conversation without where to go, and so does a place that opens after it; Show Earlier is
// read for both, but Latest in one leaves the history the other still shows (each place wants its own length, read at
// the longest); what a chat did meanwhile (--away) is asked only for a place that shows it
const twoPlaces = () => {
  const fake = new FakeHost({ client: "app" });
  fake.set("chatOpensIn", "window"); // (a click's own window: the tile is asked beside it)
  const surfaces = new FakeSurfaces();
  const asked: string[][] = [];
  const backend = {
    pane: async (args: string[]) => {
      asked.push(args);
      if (args.includes("--wait")) return { ok: true, unchanged: true };
      const n = asked.filter((a) => a[0] === "--conversation" && !a.includes("--wait")).length;
      const limit = Number(args[args.indexOf("--limit") + 1]);
      const at = args.indexOf("--reach");
      return { ok: true, items: [{ kind: "you", key: `u${n}`, text: `read ${n}`, at: NOW }], more: true, stamp: `${n}:1/${at >= 0 ? 480 : limit}`,
               ...(at >= 0 ? { reach: args[at + 1], reached: "here", limit: 480 } : {}),
               ...(args.includes("--away") ? { away: { since: NOW - 60000, items: n } } : {}) };
    },
  } as unknown as Backend;
  const state = demoState(NOW);
  const live = new Emitter<{ changed: string[] }>();
  const dash = {
    opened() {}, state: () => state, refresh: async () => undefined, pollHost: async () => undefined, setActionError() {}, setActionInfo() {},
    onState: () => ({ dispose() {} }), onLive: live.event, liveHook: true, moreRecentChat: () => null,
  } as unknown as Dashboard;
  const actions = { canMoveToClaudeCode: () => false, demoOnly: () => false } as unknown as Actions;
  const panes = new ChatPanes(fake, backend, dash, surfaces, actions, new FakeTerminals(), new FakeEditor());
  const row = state.status!.groups.flatMap((g) => g.sessions).find((s) => s.state !== "waiting")!;
  const reads = () => asked.filter((a) => a[0] === "--conversation" && !a.includes("--wait"));
  const limitOf = (a: string[]) => a[a.indexOf("--limit") + 1];
  const step = async () => {
    live.fire({ changed: [row.sessionId] });
    await tick();
  };
  return { surfaces, panes, ref: chatRefOf(row), reads, limitOf, step };
};

test("a bookmark reached in one place is that place's alone; the other, and one opened after, get the conversation", async () => {
  const { surfaces, panes, ref, reads } = twoPlaces();
  try {
    panes.open(ref);
    panes.open(ref, "chat", true, true); // (beside its window: a tile the page asks for again, which closes no window)
    const [window, tile] = surfaces.opened;
    for (const s of [window, tile]) s.say({ type: "ready" });
    await tick();
    tile.say({ type: "reach", key: "u0" });
    await tick();
    assert.ok(reads().at(-1)!.includes("--reach"), reads().at(-1)!.join(" "));
    const last = (s: (typeof surfaces.opened)[number]) => s.of("conversation").at(-1)!.answer as unknown as Record<string, unknown>;
    assert.deepEqual([last(tile).reach, last(tile).reached], ["u0", "here"], "where to go, in the place that asked");
    assert.deepEqual([last(window).stamp, "reach" in last(window), "reached" in last(window)], [last(tile).stamp, false, false], "the same conversation, nowhere to go");
    // a tile opened after it: the conversation, without the reach
    tile.dispose();
    panes.open(ref, "chat", true);
    const again = surfaces.opened.at(-1)!;
    again.say({ type: "ready" });
    await tick();
    assert.equal("reach" in last(again), false);
  } finally {
    panes.dispose();
  }
});

test("Show Earlier is read for both places; Latest in one leaves the other's history", async () => {
  const { surfaces, panes, ref, reads, limitOf } = twoPlaces();
  try {
    panes.open(ref);
    panes.open(ref, "chat", true, true); // (beside its window: a tile the page asks for again, which closes no window)
    const [window, tile] = surfaces.opened;
    for (const s of [window, tile]) s.say({ type: "ready" });
    await tick();
    window.say({ type: "more" });
    await tick();
    assert.equal(limitOf(reads().at(-1)!), "240", "Show Earlier in the window");
    tile.say({ type: "more" });
    await tick();
    assert.equal(limitOf(reads().at(-1)!), "480", "then in the tile: further than both see");
    const count = reads().length;
    tile.say({ type: "latest" });
    await tick();
    assert.equal(limitOf(reads().at(-1)!), "240", "Latest in the tile: read as far as the window wants, not shorter");
    assert.equal(reads().length, count + 1);
    window.say({ type: "latest" });
    await tick();
    assert.equal(limitOf(reads().at(-1)!), "120", "Latest in the window too: as at first");
    window.say({ type: "latest" });
    await tick();
    assert.equal(reads().length, count + 2, "Latest at the first length already: nothing to read");
  } finally {
    panes.dispose();
  }
});

// The past view (chatRead.ts): a bookmark further back than the newest part (pane.py's reach says "far"), or Show
// earlier past LIMIT_MAX, shows the items around a message (pane.py --slice) in the place that asked alone, the rest of
// each answer the newest part's; Show Later and earlier go on from its ends; Latest, or a bookmark in the newest part,
// ends it. sliced: what --slice answers (args: its own)
const pastPlaces = (sliced: (args: string[]) => Promise<Record<string, unknown>> | Record<string, unknown>) => {
  const fake = new FakeHost({ client: "app" });
  fake.set("chatOpensIn", "window"); // (a click's own window: the tile is asked beside it)
  const surfaces = new FakeSurfaces();
  const asked: string[][] = [];
  const backend = {
    pane: async (args: string[]) => {
      asked.push(args);
      if (args.includes("--wait")) return { ok: true, unchanged: true };
      if (args.includes("--slice")) return sliced(args);
      const n = asked.filter((a) => a[0] === "--conversation" && !a.includes("--wait") && !a.includes("--slice")).length;
      const limit = Number(args[args.indexOf("--limit") + 1]);
      const at = args.indexOf("--reach"), key = at >= 0 ? args[at + 1] : "";
      return { ok: true, items: [{ kind: "you", key: `u${n}`, text: `read ${n}`, at: NOW }], more: true, stamp: `${n}:1/${limit}`,
               ...(at >= 0 ? { reach: key, reached: key.startsWith("old") ? "far" : "here", limit } : {}) };
    },
  } as unknown as Backend;
  const state = demoState(NOW);
  const live = new Emitter<{ changed: string[] }>();
  const dash = {
    opened() {}, state: () => state, refresh: async () => undefined, pollHost: async () => undefined, setActionError() {}, setActionInfo() {},
    onState: () => ({ dispose() {} }), onLive: live.event, liveHook: true, moreRecentChat: () => null,
  } as unknown as Dashboard;
  const actions = { canMoveToClaudeCode: () => false, demoOnly: () => false } as unknown as Actions;
  const panes = new ChatPanes(fake, backend, dash, surfaces, actions, new FakeTerminals(), new FakeEditor());
  const row = state.status!.groups.flatMap((g) => g.sessions).find((s) => s.state !== "waiting")!;
  const slices = () => asked.filter((a) => a.includes("--slice")).map((a) => [a[a.indexOf("--slice") + 1], a[a.indexOf("--above") + 1], a[a.indexOf("--below") + 1]]);
  const reads = () => asked.filter((a) => a[0] === "--conversation" && !a.includes("--wait") && !a.includes("--slice"));
  const step = async () => {
    live.fire({ changed: [row.sessionId] });
    await tick();
  };
  const last = (s: (typeof surfaces.opened)[number]) => s.of("conversation").at(-1)!.answer as unknown as Record<string, any>;
  const keys = (s: (typeof surfaces.opened)[number]) => (last(s).items as { key: string }[]).map((it) => it.key);
  return { fake, surfaces, panes, ref: chatRefOf(row), slices, reads, step, last, keys };
};
const pastItems = (from: number, to: number) => Array.from({ length: to - from }, (_, i) => ({ kind: "you", key: `old${from + i}`, text: "x", at: NOW }));

test("a bookmark further back than the newest part: the past view around it, in the place that asked alone", async () => {
  const { surfaces, panes, ref, slices, step, last, keys } = pastPlaces((args) => {
    const key = args[args.indexOf("--slice") + 1];
    const n = Number(key.slice(3));
    return { ok: true, key, found: true, items: [...pastItems(n - 2, n + 3), { kind: "made", key: `old${n + 2}/made/0`, at: NOW }], earlier: true, later: true };
  });
  try {
    panes.open(ref);
    panes.open(ref, "chat", true, true);
    const [window, tile] = surfaces.opened;
    for (const s of [window, tile]) s.say({ type: "ready" });
    await tick();
    tile.say({ type: "reach", key: "old5000" });
    await tick();
    await tick();
    assert.deepEqual(slices(), [["old5000", "40", "460"]], "around it: PAST_ABOVE above, the rest of PAST_PAGE below");
    assert.deepEqual([keys(tile), last(tile).more, last(tile).past, last(tile).reach, last(tile).reached],
                     [["old4998", "old4999", "old5000", "old5001", "old5002", "old5002/made/0"], true, { key: "old5000", later: true }, "old5000", "here"]);
    assert.deepEqual([keys(window), "past" in last(window)], [[last(window).items[0].key], false], "the other place: the newest part");
    // the newest part read again: the past view stays, the rest of the answer the newest part's
    await step();
    assert.deepEqual([keys(tile)[2], last(tile).stamp, "reach" in last(tile)], ["old5000", last(window).stamp, false]);
    // Show Later: from its last item pane.py finds (not a made one); Show Earlier: from its first
    tile.say({ type: "later" });
    await tick();
    tile.say({ type: "more" });
    await tick();
    assert.deepEqual(slices().slice(1), [["old5002", "4", "500"], ["old5000", "500", "5"]], "(the fake's slice: two each side)");
    // Latest: the newest part again, and a slice answered after it is dropped
    tile.say({ type: "later" });
    tile.say({ type: "latest" });
    await tick();
    await tick();
    assert.deepEqual(["past" in last(tile), keys(tile)], [false, keys(window)]);
    await step();
    assert.equal("past" in last(tile), false);
  } finally {
    panes.dispose();
  }
});

// What Claude made in the past view unfolds, opens and is saved as in the newest part; a file neither shows: said so
test("a picture in the past view opens and is saved; back at the newest part, it isn't one the chat shows anymore", async () => {
  const at = fs.mkdtempSync(path.join(os.tmpdir(), "talpy-den-past-")), chart = path.join(at, "chart.png");
  fs.writeFileSync(chart, "x");
  const { surfaces, panes, ref, fake } = pastPlaces(() => ({
    ok: true, found: true, earlier: true, later: true,
    items: [...pastItems(4998, 5003), { kind: "made", key: "old5000/made/0", of: "old5000", at: NOW, text: "chart.png", made: { type: "picture", name: "chart.png", size: 4, path: chart } }],
  }));
  const said = () => surface.of("result").map((r) => [r.kind, r.ok, r.message]);
  panes.open(ref);
  const [surface] = surfaces.opened;
  try {
    surface.say({ type: "ready" });
    await tick();
    surface.say({ type: "reach", key: "old5000" });
    await until(() => surface.of("conversation").some((c) => "past" in (c.answer as object)), 2000);
    surface.say({ type: "made", id: 1, path: chart });
    surface.say({ type: "openMade", path: chart });
    surface.say({ type: "saveMade", path: chart });
    await until(() => surface.of("made").length > 0 && fake.recorded.files.length > 0 && fake.recorded.saves.length > 0, 2000);
    assert.deepEqual([surface.of("made").map((m) => m.ok), fake.recorded.files, fake.recorded.saves.length, said()], [[true], [chart], 1, []]);
    surface.say({ type: "latest" });
    await tick();
    surface.say({ type: "openMade", path: chart });
    await tick();
    assert.deepEqual([fake.recorded.files.length, said()], [1, [["openMade", false, "Couldn't open it: it isn't a file this chat made"]]]);
  } finally {
    panes.dispose();
    fs.rmSync(at, { recursive: true, force: true });
  }
});

test("Show Earlier past the newest part's LIMIT_MAX goes on in the past view; a bookmark in the newest part ends it", async () => {
  const { surfaces, panes, ref, slices, reads, last } = pastPlaces((args) => {
    const key = args[args.indexOf("--slice") + 1];
    return { ok: true, key, found: true, items: pastItems(1, 4), earlier: true, later: true };
  });
  try {
    panes.open(ref);
    const [window] = surfaces.opened;
    window.say({ type: "ready" });
    await tick();
    for (let i = 0; i < 5; i++) {
      window.say({ type: "more" });
      await tick();
    }
    const limits = reads().map((a) => a[a.indexOf("--limit") + 1]);
    assert.deepEqual(limits.slice(-5), ["240", "480", "960", "1920", "2000"]);
    const shown = last(window).items[0].key;
    window.say({ type: "more" });
    await tick();
    await tick();
    assert.deepEqual(slices(), [[shown, "500", "0"]], "from the first item it showed");
    assert.ok(last(window).past);
    // its newest part read as at first again: it shows none of it
    assert.equal(reads().at(-1)![reads().at(-1)!.indexOf("--limit") + 1], "120");
    // a bookmark in the newest part: there, no slice read
    const newest = `u${reads().length}`;
    window.say({ type: "reach", key: newest });
    await tick();
    assert.deepEqual(["past" in last(window), last(window).reach, last(window).reached, last(window).items[0].key, slices().length],
                     [false, newest, "here", newest, 1]);
  } finally {
    panes.dispose();
  }
});

test("a bookmark the past view can't find, or can't read: said, the view as it was", async () => {
  let answer: Record<string, unknown> = { ok: true, found: false };
  const { surfaces, panes, ref, reads, last, keys } = pastPlaces(() => answer);
  try {
    panes.open(ref);
    const [window] = surfaces.opened;
    window.say({ type: "ready" });
    await tick();
    window.say({ type: "reach", key: "old7" });
    await tick();
    await tick();
    // (the newest part, as its reach read it)
    assert.deepEqual([last(window).reach, last(window).reached, keys(window), "past" in last(window)], ["old7", "gone", [`u${reads().length}`], false]);
    answer = { ok: false, message: "Couldn't reach gpu" };
    window.say({ type: "reach", key: "old8" });
    await tick();
    await tick();
    assert.deepEqual([last(window).reached, last(window).reachError, keys(window)], ["failed", "Couldn't reach gpu", [`u${reads().length}`]]);
  } finally {
    panes.dispose();
  }
});

test("what a chat did meanwhile is asked only for a place that shows it", async () => {
  const { surfaces, panes, ref, reads, step } = twoPlaces();
  try {
    // its tile opened where nobody sees it (another maximized, the dashboard alone): no read for it
    panes.open(ref, "chat", true);
    const tile = surfaces.opened[0];
    tile.visible = false;
    tile.say({ type: "ready" });
    await tick();
    assert.equal(reads().length, 0, "nobody sees it: no read");
    // its window opened, shown: its first read asks what it did meanwhile, for the window alone
    panes.open(ref);
    const window = surfaces.opened[1];
    window.say({ type: "ready" });
    await tick();
    assert.equal(reads().length, 1);
    assert.ok(reads()[0].includes("--away"));
    assert.deepEqual([window.of("away").length, tile.of("away").length], [1, 0], "the window told, not the tile nobody sees");
    await step();
    assert.equal(reads().at(-1)!.includes("--away"), false, "not asked again for the tile nobody sees");
    // the tile seen while its window shows it: nothing to catch up on, no read
    const count = reads().length;
    tile.visible = true;
    await tick();
    assert.deepEqual([reads().length, tile.of("away").length], [count, 0]);
  } finally {
    panes.dispose();
  }
});

// A tile the page asks for again (restore: after a lost core, or a page loaded again) is opened if it
// isn't there and left as it is if it is: an ask that crossed the core's loss can come twice, and the second mustn't
// bring the dashboard's window up or take the keyboard; one you ask for (a drop, Add to the chat area) is brought up
test("a tile asked for again as a restore isn't brought up when it's there", async () => {
  const { surfaces, panes, state } = tileSetup();
  const ref = chatRefOf(state.status!.groups.flatMap((g) => g.sessions).find((s) => s.state !== "waiting")!);
  try {
    panes.open(ref, "chat", true, true);
    assert.equal(surfaces.opened.length, 1, "not there: opened");
    const tile = surfaces.opened[0];
    tile.say({ type: "ready" });
    await tick();
    const focused = tile.of("focusReply").length;
    panes.open(ref, "chat", true, true);
    assert.deepEqual([surfaces.opened.length, tile.revealed, tile.of("focusReply").length], [1, 0, focused], "there: as it is");
    panes.open(ref, "chat", true);
    assert.deepEqual([surfaces.opened.length, tile.revealed], [1, 1], "asked for by you: brought up");
  } finally {
    panes.dispose();
  }
});

// A star from a pane's header (a chat window's, a tile frame's ⋯) reads the Projects tab again, as
// one from the dashboard's menu does: ChatPanes tells its hook (DashboardPages sets it), with the chat's host
test("a pane's Star tells the panes' starred hook, with its chat's host; other acts don't", async () => {
  const { surfaces, state, panes, dispose } = menuSetup();
  const row = state.status!.groups.flatMap((g) => g.sessions)[0];
  const starred: (string | undefined)[] = [];
  panes.starred = (host) => void starred.push(host);
  try {
    panes.open(chatRefOf(row));
    const surface = surfaces.opened[0];
    surface.say({ type: "ready" });
    await tick();
    surface.say({ type: "chatAct", act: { act: "notify", on: false } });
    await tick();
    assert.deepEqual(starred, []);
    surface.say({ type: "chatAct", act: { act: "star", on: true } });
    await tick();
    assert.deepEqual(starred, [undefined], "this computer's chat");
  } finally {
    dispose();
  }
});

// A restore (the page asks for a tile it keeps: a reload while the area is hidden, the core back) is
// no look at the chat: its Finished line stays and the tile doesn't ask for the keyboard
test("a tile opened as a restore doesn't mark its chat looked at, nor take the keyboard", async () => {
  const { surfaces, panes, state } = tileSetup();
  const ref = chatRefOf(state.status!.groups.flatMap((g) => g.sessions).find((s) => s.state !== "waiting")!);
  const looked: string[] = [];
  (panes as unknown as { dash: { opened: (c: ChatRef) => void } }).dash.opened = (c) => void looked.push(c.chatId || c.sessionId);
  try {
    panes.open(ref, "chat", true, true);
    const tile = surfaces.opened[0];
    tile.say({ type: "ready" });
    await tick();
    assert.deepEqual([looked.length, tile.of("focusReply").length], [0, 0]);
    panes.open(ref, "chat", true); // (asked for by you: looked at)
    assert.equal(looked.length, 1);
  } finally {
    panes.dispose();
  }
});

// Rename when the chat's commands can't be read (an SSH host slow, --complete timed out): it says
// that, not that the chat's route can't take /rename, and nothing goes
test("Rename with the commands unread says they couldn't be read, and sends nothing", async () => {
  const { fake, surfaces, asked, panes, dispose } = menuSetup();
  const backend = (panes as unknown as { backend: { pane: (args: string[]) => Promise<unknown> } }).backend;
  const real = backend.pane;
  backend.pane = async (args: string[]) => (args[0] === "--complete" ? { ok: false, message: "the host didn't answer in time" } : real(args));
  fake.answer.input = () => "Parser fix";
  const chat = { key: "k1", sessionId: "c1", chatId: "c1", profileDir: ".claude-work", name: "here" } as ChatRef;
  try {
    await panes.rename(chat);
    assert.deepEqual(fake.recorded.messages.map((m) => m.text), ["Couldn't rename here: its commands couldn't be read where it runs. Try again in a moment."]);
    assert.ok(!asked.some((a) => a.includes("/rename Parser fix")), JSON.stringify(asked));
    assert.equal(surfaces.opened.length, 0);
    // (read, but it isn't known whether Claude got it)
    backend.pane = async (args: string[]) => (args[0] === "--send" ? { ok: false, maybe: true, message: "Look at the chat" } : real(args));
    await panes.rename(chat);
    assert.equal(fake.recorded.messages.at(-1)?.text, "here may not have been renamed: Look at the chat");
  } finally {
    dispose();
  }
});

// A message typed into one of the window's terminals that runs the chat (VS Code's): the
// chat's state was the last check's, then the paste, 300 ms, and "\r". Claude's permission dialog that came up in
// between took the "\r" as its Yes. Its session file is read again right before each: nothing typed into a chat
// that asks now, and no "\r" once it asks, the message left in its prompt
test("a message typed into a chat's terminal never presses Enter on a dialog that came up meanwhile, nor in a shell", async (t) => {
  let away = false;
  suspended(t, () => away);
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "talpy-den-enter-"));
  const sessions = path.join(home, ".claude", "sessions");
  fs.mkdirSync(sessions, { recursive: true });
  const status = (s: string) => fs.writeFileSync(path.join(sessions, `${process.pid}.json`), JSON.stringify({ pid: process.pid, status: s }));
  const pasted = "\x1b[200~also update the changelog\x1b[201~";   // (as a paste: asPaste)
  const run = async (meanwhile: string | null, before = "busy", text = "also update the changelog") => {
    away = before === "suspended";
    status(away ? "busy" : before);
    const { panes, state, fake } = tileSetup();
    fake.environment.variables.HOME = home;
    const terminals = (panes as unknown as { terminals: FakeTerminals }).terminals;
    terminals.found = new FakeTerminal();
    const row = state.status!.groups.filter((g) => !g.host).flatMap((g) => g.sessions).find((s) => s.state !== "waiting")!;
    Object.assign(row, { state: "working", pid: process.pid, kind: "interactive", entrypoint: "cli", tmux: undefined, profileDir: ".claude" });
    try {
      const sent = panes.send(chatRefOf(row), text, "auto", false);
      if (meanwhile === "suspended") setTimeout(() => (away = true), 100);
      else if (meanwhile) setTimeout(() => status(meanwhile), 100);   // (its dialog comes up while the paste is taken in)
      return { r: await sent, typed: terminals.found.sent.map((s) => s.text) };
    } finally {
      panes.dispose();
    }
  };
  try {
    assert.deepEqual(await run(null), { r: { ok: true, message: "Sent (typed into its terminal)", went: true },
                                        typed: [pasted, "\r"] });
    const r = await run("waiting");
    assert.deepEqual([r.r.ok, r.typed], [false, [pasted]], "no Enter: the message waits in its prompt");
    assert.equal(r.r.message, "It's asking you something now, and your message waits in its prompt, unsent: send or clear it at your computer, then answer");
    // Claude suspended there (Ctrl+Z): the shell would run the message, line by line
    const fg = "Claude is suspended in its terminal: bring it back with fg at your computer first";
    assert.deepEqual(await run(null, "suspended"), { r: { ok: false, message: fg }, typed: [] });
    assert.deepEqual(await run("suspended"), { r: { ok: false, message: `${fg}. Your message waits in its prompt, unsent` }, typed: [pasted] });
    assert.deepEqual(await run(null, "busy", " !\n"), { r: { ok: false, message: "Write the command behind the !" }, typed: [] }, "alone it leaves the prompt in shell mode");
    assert.deepEqual(await run(null, "waiting"), { r: { ok: false, message: "It's asking you something: answer that first" }, typed: [] },
                     "asking already (the last check didn't know yet): nothing typed into its dialog");
    assert.deepEqual((await run(null, "busy", "/log")).typed, ["\x1b[200~/log \x1b[201~\x1b\r\x1b\r", "\r"], "a command's name alone: nothing marked in Claude's list");
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

// A command for your Enter there: on the clipboard while Claude is suspended, as the shell would get it
test("a command put into a chat's terminal isn't typed into its shell", async (t) => {
  let away = false;
  suspended(t, () => away);
  const { panes, state, fake } = tileSetup();
  const terminal = (panes as unknown as { terminals: FakeTerminals }).terminals.found = new FakeTerminal();
  const row = state.status!.groups.filter((g) => !g.host).flatMap((g) => g.sessions).find((s) => s.state !== "waiting")!;
  Object.assign(row, { state: "idle", pid: process.pid, kind: "interactive", entrypoint: "cli", tmux: undefined });
  try {
    assert.deepEqual(await panes.typeIn(chatRefOf(row), "/config"), { ok: true, message: "It's typed into its terminal: press Enter there" });
    assert.deepEqual([terminal.sent.map((s) => s.text), terminal.shown, fake.clip], [["\x1b[200~/config \x1b[201~\x1b\r\x1b\r"], 1, ""]);
    away = true;
    assert.deepEqual(await panes.typeIn(chatRefOf(row), "/model"), { ok: true, message:
      "It's in the clipboard. Claude is suspended in its terminal: bring it back with fg at your computer first, then paste it there" });
    assert.deepEqual([terminal.sent.length, terminal.shown, fake.clip], [1, 2, "/model"]);
  } finally {
    panes.dispose();
  }
});

// A prompt the hook relays has no tool use id, one read from the transcript no request:
// shown one way and asked now the other, only their one line could be compared, and two calls share one ("Edit:
// config.py"). An answer shown for A pressed B's keys, or allowed B's request (with "always"). The key is the exact
// call (talpy_den.ask_key): an answer goes on only when it's the same; keys only for the tool use shown (--expect).
// (VS Code's toasts can't be withdrawn: one for A, answered after the chat asked B, is such an answer)
test("an answer shown for one prompt never reaches another of the same line asked the other way", async () => {
  const edit = { tool: "Edit", line: "Edit: config.py", command: "", file: "config.py", diff: ["-B old", "+B new"], always: "" };
  const shownHook: AskShown = { request: "1700000000000-aaaaaaaa", toolUse: null, line: "Edit: config.py", key: "kA" };
  const shownKeys: AskShown = { request: null, toolUse: "toolu_A", line: "Edit: config.py", key: "kA" };
  const cases: { now: object; shown: AskShown; decision: "allow" | "always"; args: string[] | null }[] = [
    // A shown through its hook, B asked now in the transcript (keys): B was pressed
    { now: { ...edit, key: "kB", request: null, toolUse: "toolu_B", answer: "keys" }, shown: shownHook, decision: "allow", args: null },
    // A shown from the transcript (keys), B asked now through its hook: B's request was allowed, from now on
    { now: { ...edit, key: "kB", request: "1700000000999-bbbbbbbb", toolUse: null, answer: "hook" }, shown: shownKeys, decision: "always", args: null },
    // the same call, its hook's request come after its transcript was shown: answered through that request
    { now: { ...edit, key: "kA", request: "1700000000999-bbbbbbbb", toolUse: null, answer: "hook" }, shown: shownKeys, decision: "allow",
      args: ["--answer", "1700000000999-bbbbbbbb"] },
    // the same call shown through its hook, asked now with keys: no tool use shown to press keys for (--expect)
    { now: { ...edit, key: "kA", request: null, toolUse: "toolu_A", answer: "keys" }, shown: shownHook, decision: "allow", args: null },
    // the tool use shown, asked with keys: pressed only while it still asks about that one
    { now: { ...edit, key: "kA", request: null, toolUse: "toolu_A", answer: "keys" }, shown: shownKeys, decision: "allow",
      args: ["--keys", "--expect", "toolu_A"] },
  ];
  for (const c of cases) {
    const { panes, state, asked } = tileSetup();
    const row = state.status!.groups.flatMap((g) => g.sessions).find((s) => s.state === "waiting" && s.permission)!;
    (row as unknown as Record<string, unknown>).tmux = "%3";
    row.permission = c.now as typeof row.permission;
    try {
      const r = await panes.answer(chatRefOf(row), c.decision, c.shown);
      const sent = asked.filter((a) => a[0] === "--answer" || a[0] === "--keys");
      if (c.args === null) {
        assert.deepEqual([r.ok, r.changed, sent], [false, true, []], JSON.stringify(c));
      } else {
        assert.equal(sent.length, 1, JSON.stringify(c));
        assert.deepEqual(c.args[0] === "--keys" ? [sent[0][0], ...sent[0].slice(sent[0].indexOf("--expect"), sent[0].indexOf("--expect") + 2)]
          : sent[0].slice(0, 2), c.args);
      }
    } finally {
      panes.dispose();
    }
  }
  // (with no key, a backend older than the key: nothing tells them apart, so it isn't answered, never by the line)
  const { panes, state, asked } = tileSetup();
  const row = state.status!.groups.flatMap((g) => g.sessions).find((s) => s.state === "waiting" && s.permission)!;
  row.permission = { ...edit, request: "1700000000999-bbbbbbbb", toolUse: null, answer: "hook" } as typeof row.permission;
  try {
    const r = await panes.answer(chatRefOf(row), "allow", { request: null, toolUse: "toolu_A", line: "Edit: config.py" });
    assert.deepEqual([r.ok, r.changed, asked.filter((a) => a[0] === "--answer")], [false, true, []]);
  } finally {
    panes.dispose();
  }
});

// ---------------------------------------------------------------- another coding agent's chat

// Another coding agent's chat is read from the agents' host (agents/acp/read.ts: its chat in memory), never pane.py, and
// its Review tab from its changes; a Claude chat's read stays ChatRead's. Its read shared by its window and its tile,
// as a Claude chat's; the host told the chat shows while a pane has it
test("an agent's chat reads from the agents' host, its review too; a Claude chat's still from pane.py", async () => {
  const state = newChatState("g1", "/w/app", NOW);
  turnStarted(state, "Fix it", NOW + 1);
  applyUpdate(state, { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "Fixed." } }, NOW + 2);
  applyUpdate(state, { sessionUpdate: "tool_call", toolCallId: "e1", title: "Edit", kind: "edit", status: "completed",
                       content: [{ type: "diff", path: "/w/app/a.ts", oldText: "a\n", newText: "b\n" }] }, NOW + 3);
  state.state = "idle";
  const key = chatKeyOf(HERE, "acp:gemini", "g1");
  const shows: string[] = [];
  const events = new Emitter<unknown>();
  const view = { key, machine: HERE, agent: "acp:gemini", chatId: "g1", state, asks: [], queued: [], process: "running", offers: null };
  const host = {
    events: events.event, chat: (k: string) => (k === key ? view : undefined), chats: () => [view],
    showing: (k: string) => (shows.push(k), { dispose: () => void shows.push(`-${k}`) }),
  };
  const { surfaces, panes, state: demo, backend } = setup([{ kind: "claude", key: "c1", text: "Claude's", at: NOW }]);
  const asked: string[][] = [];
  const pane = (backend as unknown as { pane: (args: string[]) => Promise<unknown> }).pane;
  (backend as unknown as { pane: unknown }).pane = (args: string[]) => (asked.push(args), pane(args));
  let made = 0;
  panes.agents = () => (made++, host as never);
  const reads = () => [...(panes as unknown as { reads: Map<string, unknown> }).reads.values()];
  try {
    const claude = demo.status!.groups[0].sessions[0];
    panes.open(chatRefOf(claude));
    assert.equal(made, 0, "a Claude chat makes no agents' host");
    const agentChat: ChatRef = { key, sessionId: "g1", chatId: "g1", profileDir: "acp:gemini", name: "Fix it", cwd: "/w/app", kind: "chat", pid: null };
    panes.open(agentChat);
    assert.deepEqual(reads().map((r) => [r instanceof ChatRead, r instanceof AcpRead]), [[true, false], [false, true]]);
    assert.deepEqual(shows, [key]);
    const [claudePage, agentPage] = surfaces.opened;
    const { name, icon } = agentInfo("acp:gemini");
    assert.deepEqual([claudePage.page.agent, agentPage.page.agent], [undefined, { agent: "acp:gemini", agentName: name, agentIcon: icon }], "whose chat it is, from its page's start");
    claudePage.say({ type: "ready" });
    const window = { key: "premium_interactions", label: "AI credits", unit: "AI credits", pct: 35, used: 1, total: 2, resetsAt: null, reset: false };
    demo.status!.groups.push({ ...demo.status!.groups[0], id: "acp:gemini@", agent: "acp:gemini", sessions: [], recent: [], limits: { updatedAt: NOW, windows: [window] }, limitsLogin: "octocat" });
    agentPage.say({ type: "ready" });
    await tick();
    assert.deepEqual(agentPage.of("conversation").map((m) => m.answer.items), [toPaneItems(state, "Gemini CLI")]);
    assert.equal(agentPage.of("conversation")[0].answer.agentName, "Gemini CLI");
    assert.deepEqual([agentPage.of("chat").at(-1)!.chat.usage, claudePage.of("chat").at(-1)!.chat.usage], [{ window, login: "octocat", updatedAt: NOW }, undefined],
      "how much of its plan is used, as its machine's group says it: on its own chats alone");
    assert.deepEqual(claudePage.of("conversation")[0].answer.items, [{ kind: "claude", key: "c1", text: "Claude's", at: NOW }]);
    assert.ok(asked.length > 0 && asked.every((a) => !a.includes("g1")), "pane.py: the Claude chat's alone");
    // its Review tab: its changes, not pane.py's comparison
    agentPage.say({ type: "review" });
    await tick();
    assert.deepEqual(agentPage.of("review").map((m) => [m.error, m.answer?.files.map((f) => [f.label, f.diff])]),
                     [["", [["a.ts", ["@@ -1,1 +1,1 @@", "-a", "+b"]]]]]);
    assert.ok(!asked.some((a) => a[0] === "--review"));
    // what works on Claude's own backups and marks: refused, pane.py never asked (it would find a Claude chat of that id)
    for (const m of [{ type: "diff", path: "/w/app/a.ts" }, { type: "undo", path: "*" }, { type: "commit", message: "Fix it" }, { type: "reviewed", on: true }])
      agentPage.say(m);
    await tick();
    const refused = "Diff, Undo, Commit and Mark Reviewed are available for Claude Code chats only.";
    assert.deepEqual(agentPage.of("result").map((r) => [r.kind, r.ok, r.message]),
                     ["diff", "undo", "commit", "reviewed"].map((kind) => [kind, false, refused]));
    assert.ok(asked.every((a) => !a.includes("g1")), "nothing of it asked of pane.py");
    // closed: the host let go of it
    agentPage.dispose();
    assert.deepEqual(shows, [key, `-${key}`]);
  } finally {
    panes.dispose();
  }
});

test("an agent's chat with a Claude chat's id (claude-acp) has its own pane; an SSH host's isn't watched as Claude's", () => {
  const { surfaces, panes, state: demo, dash } = setup();
  const told: string[][] = [];
  (dash as unknown as { setPaneHosts: (hosts: Iterable<string>) => void }).setPaneHosts = (hosts) => void told.push([...hosts]);
  try {
    const claude = chatRefOf(demo.status!.groups[0].sessions[0]);
    const id = claude.chatId || claude.sessionId;
    const agent: ChatRef = { key: `acp||acp:claude-acp|${id}`, sessionId: id, chatId: id, profileDir: "acp:claude-acp", name: "Same id", cwd: "/w", kind: "chat", pid: null };
    panes.open(claude);
    panes.open(agent);
    assert.equal(surfaces.opened.length, 2, "each its own pane");
    // (each its own window, its place and state, tile and draft, as its surface's key says: Claude's as it always was)
    assert.deepEqual(surfaces.opened.map((s) => s.key), [`|${id}`, `|acp:claude-acp|${id}`]);
    panes.open(agent);
    panes.open(claude);
    assert.equal(surfaces.opened.length, 2, "each brought up again, not the other's");
    panes.close(agent);
    assert.deepEqual(surfaces.opened.map((s) => s.disposed), [false, true], "closing the agent's leaves Claude's");
    // (on an SSH host: no host watcher, which reads Claude's chats there)
    panes.open({ ...agent, key: `acp|lab|acp:claude-acp|${id}`, host: "lab" });
    assert.equal(surfaces.opened.length, 3);
    assert.equal(surfaces.opened[2].key, `lab|acp:claude-acp|${id}`);
    assert.deepEqual(told.at(-1), []);
  } finally {
    panes.dispose();
  }
});

// VS Code's Open In ▸ Editor Tab: a claude-acp chat and the Claude chat of its id each in a tab of its own, by its own key
// (VS Code keeps a tab's page state by it); the one asked again brought up, never the other's
test("Open in Editor Tab: a claude-acp chat and the Claude chat of its id each in a tab of its own", () => {
  const { surfaces, panes, state: demo } = setup();
  try {
    const claude = chatRefOf(demo.status!.groups[0].sessions[0]);
    const id = claude.chatId || claude.sessionId;
    const agent: ChatRef = { key: `acp||acp:claude-acp|${id}`, sessionId: id, chatId: id, profileDir: "acp:claude-acp", name: "Same id", cwd: "/w", kind: "chat", pid: null };
    panes.openInTab(claude);
    panes.openInTab(agent);
    assert.deepEqual(surfaces.opened.map((s) => [s.key, s.where]), [[`|${id}`, "tab"], [`|acp:claude-acp|${id}`, "tab"]]);
    panes.openInTab(agent);
    assert.deepEqual([surfaces.opened.length, surfaces.opened.map((s) => s.moves)], [2, [[], ["tab"]]], "its own tab, not the other's");
  } finally {
    panes.dispose();
  }
});

// ---------------------------------------------------------------- another coding agent's chat opened again

// The fake agent (test/support/fakeAcpAgent.ts) and a temp folder of these tests' own: its scenarios, what it recorded,
// the hosts' state (their records), a home with nothing of yours in it
const FAKE = path.join(__dirname, "fake-acp-agent.js");
const acpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "talpy-den-chat-panes-acp-"));
const acpHosts: AcpHost[] = [];
after(() => {
  for (const h of acpHosts) h.dispose();
  fs.rmSync(acpRoot, { recursive: true, force: true });
});
let acpMade = 0;

// A real agents' host over the fake agent playing s (its launch: how the dashboard says it starts), and what it got
const fakeAgentHost = (s: Omit<FakeScenario, "record">, home = acpRoot) => {
  const n = ++acpMade;
  const file = path.join(acpRoot, `scenario-${n}.json`), record = path.join(acpRoot, `record-${n}.jsonl`);
  fs.writeFileSync(file, JSON.stringify({ ...s, record }));
  const launch = { kind: "custom", argv: [process.execPath, FAKE], env: { FAKE_ACP_SCENARIO: file }, needsYes: false, shown: "fake" } as Launch;
  const host = new AcpHost({ env: { PATH: process.env.PATH ?? "", HOME: home }, backendJson: async () => null, stateDir: path.join(acpRoot, `state-${n}`),
                             log: () => undefined, openExternal: async () => true });
  acpHosts.push(host);
  const got = (): Record<string, any>[] => (fs.existsSync(record) ? fs.readFileSync(record, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l))
    .filter((l) => "got" in l).map((l) => l.got) : []);
  return { host, launch, got };
};

// A pane opened on an agent's chat over the fake agent's host (the dashboard: how it starts, the chats it knows), its page ready
const reopenSetup = (s: Omit<FakeScenario, "record">, known: Record<string, { sessionId: string; cwd: string; title: string | null; lastAt?: number }> = {}, home = acpRoot) => {
  const agent = fakeAgentHost(s, home);
  const { surfaces, panes, dash, fake } = setup();
  const launches: string[] = [];
  Object.assign(dash, {
    agentLaunch: async (machine: string, id: string) => (launches.push(`${machine}|${id}`), agent.launch),
    agentChatOf: (_machine: string, _agent: string, id: string) => known[id] ?? null,
  });
  panes.agents = () => agent.host;
  const conversation = (): any => surfaces.opened[0]?.of("conversation").at(-1)?.answer;
  return { ...agent, surfaces, panes, fake, dash, launches, conversation };
};

const GEMINI_ID = "acp:gemini";
const recentAgentChat = (sessionId: string, o: Partial<ChatRef> = {}): ChatRef =>
  ({ key: chatKeyOf(HERE, GEMINI_ID, sessionId), sessionId: chatIdOf(sessionId), chatId: chatIdOf(sessionId), profileDir: GEMINI_ID, name: "Older",
     cwd: acpRoot, kind: "chat", ...o });
const HISTORY: FakeScenario["history"] = [{ you: "Fix the tests" }, { say: "Fixed them." }];

// A chat in an agent's Recent chats opened (its row's click): the agent's host opens it (session/load), its history
// replayed into Talpy Chat as for a chat open all along; opened again, it stays as it is
test("an agent's recent chat opened: loaded by its agent, its replayed messages shown in Talpy Chat", async () => {
  const { host, got, surfaces, panes, launches, conversation } = reopenSetup({ loadSession: true, history: HISTORY, turns: [[{ say: "Done." }]] });
  try {
    const older = recentAgentChat("older-1");
    panes.open(older);
    surfaces.opened[0].say({ type: "ready" });
    await until(() => conversation()?.items?.length === 2, 15000);
    assert.deepEqual(conversation().items.map((i: PaneItem) => [i.kind, i.text]), [["you", "Fix the tests"], ["claude", "Fixed them."]]);
    assert.deepEqual(got().filter((m) => m.method === "session/load").map((m) => m.params.sessionId), ["older-1"]);
    assert.deepEqual(launches, ["|acp:gemini"]);
    assert.equal(host.chat(older.key)?.state.state, "idle");
    // (clicked again: open already, not loaded again)
    panes.open(older);
    await tick();
    assert.equal(got().filter((m) => m.method === "session/load").length, 1);
    // a message to it goes to the agent
    surfaces.opened[0].say({ type: "send", text: "And the docs", how: "enter", afterTurn: false, id: 1 });
    await until(() => conversation()?.items?.some((i: PaneItem) => i.text === "Done.") === true, 15000);
    assert.deepEqual(got().filter((m) => m.method === "session/prompt").map((m) => m.params.sessionId), ["older-1"]);
  } finally {
    panes.dispose();
  }
});

// Continue With… on a chat that isn't open: opened once, no Talpy Chat with it, its messages there as it's done; one
// being opened already is waited for
test("an agent's chat opened to be read: loaded by its agent, no window shown, done once its messages are here", async () => {
  const { host, got, surfaces, panes } = reopenSetup({ loadSession: true, history: HISTORY, turns: [[]] });
  try {
    const older = recentAgentChat("older-1");
    assert.deepEqual(await Promise.all([panes.openToRead(older), panes.openToRead(older)]), [{ ok: true, message: "" }, { ok: true, message: "" }]);
    assert.deepEqual([host.chat(older.key)?.state.state, host.chat(older.key)?.state.entries.map((e) => (e as { text: string }).text)], ["idle", ["Fix the tests", "Fixed them."]]);
    assert.deepEqual([surfaces.opened.length, got().filter((m) => m.method === "session/load").length], [0, 1]);
    assert.deepEqual(await panes.openToRead(older), { ok: true, message: "" }, "open already");
    panes.agents = undefined;
    assert.deepEqual(await panes.openToRead(older), { ok: false, message: "Coding agents aren't available here." });
  } finally {
    panes.dispose();
  }
});

// An agent that offers neither session/load nor session/resume (nor its own list): its group lists only Talpy Den's
// records, and one opened says it can't be reopened, nothing kept of it in the host
test("an agent that can't reopen chats: its own list is empty, and opening one says so in Talpy Chat", async () => {
  const { host, launch, got, surfaces, panes, conversation } = reopenSetup({ turns: [[]] });
  try {
    assert.deepEqual(await host.listSessions(HERE, GEMINI_ID, launch), []);
    const older = recentAgentChat("older-1");
    panes.open(older);
    surfaces.opened[0].say({ type: "ready" });
    await until(() => conversation() !== undefined, 15000);
    assert.deepEqual([conversation().ok, conversation().message, !!conversation().missing, !!conversation().reopen], [false, "This agent can't reopen chats.", false, false],
                     "said alone: no Reopen, trying again can't help");
    assert.equal(host.chat(older.key), undefined);
    assert.ok(!got().some((m) => m.method === "session/load" || m.method === "session/resume"));
    // a message to it: refused with the same words, back in the box
    surfaces.opened[0].say({ type: "send", text: "Hello", how: "enter", afterTurn: false, id: 1 });
    await until(() => surfaces.opened[0].of("result").length > 0, 15000);
    assert.deepEqual(surfaces.opened[0].of("result").map((r) => [r.ok, r.message]), [[false, "This agent can't reopen chats."]]);
  } finally {
    panes.dispose();
  }
});

// A kept tile's or the Recap's chat names it by Talpy Den's route-safe id, which isn't its session id when that has
// characters a route can't (agents/acp/ids.ts chatIdOf): opened by the session its record names, and read by that
// chat's key, so the conversation shows
test("an agent's chat named by its route-safe id (a kept tile, the Recap): opened by its session, its conversation shown", async () => {
  const sessionId = "kept/1";
  const id = chatIdOf(sessionId);
  assert.notEqual(id, sessionId);
  const lastAt = Date.now() - 86400000;
  const { host, got, surfaces, panes, conversation } = reopenSetup({ loadSession: true, history: HISTORY, turns: [[]] },
                                                                   { [id]: { sessionId, cwd: acpRoot, title: "Kept", lastAt } });
  try {
    panes.open({ key: id, sessionId: id, chatId: id, profileDir: GEMINI_ID, name: "Kept", kind: "chat" }, "chat", true);
    surfaces.opened[0].say({ type: "ready" });
    await until(() => conversation()?.items?.length === 2, 15000);
    assert.deepEqual(conversation().items.map((i: PaneItem) => i.text), ["Fix the tests", "Fixed them."]);
    assert.deepEqual(got().filter((m) => m.method === "session/load").map((m) => m.params.sessionId), [sessionId]);
    assert.equal(host.chats()[0].state.lastAt, lastAt, "as last used as before");
    // one Talpy Den doesn't know: nothing opened
    panes.open({ key: "x0", sessionId: "x0", chatId: "x0", profileDir: GEMINI_ID, name: "Unknown", kind: "chat" }, "chat", true);
    await tick();
    assert.equal(got().filter((m) => m.method === "session/load").length, 1);
  } finally {
    panes.dispose();
  }
});

// A Copilot CLI chat VS Code started, opened while VS Code runs (its marker in Copilot's store, a VS Code agent host entry
// whose pid runs: agents/acp/vscodeCopilot.ts): asked first in a dialog, Open Here Anyway or Cancel; Cancel opens
// nothing, its Talpy Chat says why; opened again and allowed, its history shows
test("a Copilot CLI chat VS Code started, opened while VS Code runs: a dialog asks first; Cancel opens nothing", async () => {
  const home = path.join(acpRoot, "copilot-home");
  fs.mkdirSync(path.join(home, ".copilot", "session-state", "vs-1"), { recursive: true });
  fs.writeFileSync(path.join(home, ".copilot", "session-state", "vs-1", "vscode.metadata.json"), "{}");
  const entries = path.join(home, ".config", "Code", "agent-host", "local-endpoint", "entries");
  fs.mkdirSync(entries, { recursive: true });
  fs.writeFileSync(path.join(entries, "1.json"), JSON.stringify({ pid: process.pid }));
  const { got, surfaces, panes, fake, conversation } = reopenSetup({ loadSession: true, history: HISTORY, turns: [[]] }, {}, home);
  const COPILOT = "acp:github-copilot-cli";
  const chat: ChatRef = { key: chatKeyOf(HERE, COPILOT, "vs-1"), sessionId: "vs-1", chatId: "vs-1", profileDir: COPILOT, name: "From VS Code", cwd: acpRoot, kind: "chat" };
  try {
    fake.answer.message = () => undefined; // (Cancel)
    panes.open(chat);
    surfaces.opened[0].say({ type: "ready" });
    // (its page is told the chat is starting as soon as the host lists it, before the dialog's answer: the answer
    // waited for)
    await until(() => conversation()?.ok === false, 15000);
    assert.deepEqual(fake.recorded.messages.map((m) => [m.level, m.text, m.options, m.actions]), [[
      "warning", "This chat was started in VS Code, and VS Code is open.",
      { modal: true, detail: "If you open it here as well, VS Code and Talpy Den would both write to it, which can damage the chat. Open it here only if it isn't open in VS Code." },
      ["Open Here Anyway"],
    ]]);
    assert.deepEqual([conversation().ok, conversation().message, conversation().reopen], [false, "Not opened: VS Code may have this chat open.", true],
                     "why, beside its Reopen");
    assert.deepEqual(got(), [], "its agent never started");
    // its Reopen asks again
    fake.answer.message = () => "Open Here Anyway";
    surfaces.opened[0].say({ type: "reopen" });
    await until(() => conversation()?.items?.length === 2, 15000);
    assert.deepEqual(got().filter((m) => m.method === "session/load").map((m) => m.params.sessionId), ["vs-1"]);
    assert.equal(fake.recorded.messages.length, 2);
  } finally {
    panes.dispose();
  }
});

// A restore (the page asking again for a tile it keeps) opens nothing: only your own open does. Its page says the chat
// is closed (never that it's gone), with its title as Talpy Den knows it, and its Reopen opens it as Recent chats does
test("an agent's chat in a kept tile asked for again: not opened for that; said closed, and Reopen opens it", async () => {
  const { got, surfaces, panes, launches, conversation } = reopenSetup({ loadSession: true, history: HISTORY, turns: [[]] },
                                                                      { [chatIdOf("older-1")]: { sessionId: "older-1", cwd: acpRoot, title: "Fix the tests" } });
  try {
    panes.open(recentAgentChat("older-1"), "chat", true, true);
    await tick();
    assert.deepEqual([launches, got()], [[], []]);
    surfaces.opened[0].say({ type: "ready" });
    await until(() => conversation() !== undefined, 15000);
    assert.deepEqual(conversation(), { ok: false, reopen: true, message: "This chat is closed.", name: "Fix the tests" });
    assert.deepEqual([launches, got()], [[], []], "still nothing opened");
    surfaces.opened[0].say({ type: "reopen" });
    await until(() => conversation()?.items?.length === 2, 15000);
    assert.deepEqual(conversation().items.map((i: PaneItem) => i.text), ["Fix the tests", "Fixed them."]);
    assert.deepEqual(got().filter((m) => m.method === "session/load").map((m) => m.params.sessionId), ["older-1"]);
    assert.deepEqual(surfaces.opened[0].of("result"), [], "nothing to say under its box");
  } finally {
    panes.dispose();
  }
});

// A message to an agent's chat in a kept tile reopens it first (its history replayed), then goes to it
test("an agent's chat in a kept tile: a message reopens it, then goes", async () => {
  const { got, surfaces, panes, conversation } = reopenSetup({ loadSession: true, history: HISTORY, turns: [[{ say: "Done." }]] },
                                                             { [chatIdOf("older-1")]: { sessionId: "older-1", cwd: acpRoot, title: "Fix the tests" } });
  try {
    panes.open(recentAgentChat("older-1"), "chat", true, true);
    surfaces.opened[0].say({ type: "ready" });
    await until(() => conversation()?.reopen === true, 15000);
    surfaces.opened[0].say({ type: "send", text: "And the docs", how: "enter", afterTurn: false, id: 1 });
    await until(() => conversation()?.items?.some((i: PaneItem) => i.text === "Done.") === true, 15000);
    assert.deepEqual(got().filter((m) => m.method === "session/load" || m.method === "session/prompt").map((m) => [m.method, m.params.sessionId]),
                     [["session/load", "older-1"], ["session/prompt", "older-1"]]);
  } finally {
    panes.dispose();
  }
});

// Reopen while its agent isn't installed: why, beside its Reopen; installed since, its Reopen opens it
test("Reopen on an agent's chat whose agent isn't installed: why, its Reopen still there; installed, it opens", async () => {
  const known = { [chatIdOf("older-1")]: { sessionId: "older-1", cwd: acpRoot, title: "Fix the tests" } };
  const { got, surfaces, panes, dash, conversation, launch } = reopenSetup({ loadSession: true, history: HISTORY, turns: [[]] }, known);
  let installed = false;
  Object.assign(dash, { agentLaunch: async () => (installed ? launch : null) });
  try {
    panes.open(recentAgentChat("older-1"), "chat", true, true);
    surfaces.opened[0].say({ type: "ready" });
    await until(() => conversation()?.reopen === true, 15000);
    surfaces.opened[0].say({ type: "reopen" });
    await until(() => conversation()?.message !== "This chat is closed.", 15000);
    assert.deepEqual(conversation(), { ok: false, reopen: true, message: "Gemini CLI isn't installed on this computer.", name: "Fix the tests" });
    assert.deepEqual(got(), []);
    installed = true;
    surfaces.opened[0].say({ type: "reopen" });
    await until(() => conversation()?.items?.length === 2, 15000);
    assert.deepEqual(got().filter((m) => m.method === "session/load").map((m) => m.params.sessionId), ["older-1"]);
  } finally {
    panes.dispose();
  }
});

// A kept tile's chat Talpy Den knew only by its route-safe id when its read was made (no record of it, its agent's list
// not here yet): its agent's list comes, Reopen opens the chat by its session, and the tile shows it
test("a kept tile's chat known only by its route-safe id at first: its agent's list comes, Reopen shows the chat", async () => {
  const sessionId = "late/1";
  const id = chatIdOf(sessionId);
  assert.notEqual(id, sessionId);
  const known: Record<string, { sessionId: string; cwd: string; title: string | null }> = {};
  const { got, surfaces, panes, conversation } = reopenSetup({ loadSession: true, history: HISTORY, turns: [[]] }, known);
  try {
    panes.open({ key: id, sessionId: id, chatId: id, profileDir: GEMINI_ID, name: "Late", kind: "chat" }, "chat", true, true);
    surfaces.opened[0].say({ type: "ready" });
    await until(() => conversation()?.reopen === true, 15000);
    assert.deepEqual(conversation(), { ok: false, reopen: true, message: "This chat is closed." });
    known[id] = { sessionId, cwd: acpRoot, title: "Late" }; // (its agent's list came)
    const before = surfaces.opened[0].of("conversation").length;
    surfaces.opened[0].say({ type: "reopen" });
    await until(() => conversation()?.items?.length === 2, 15000);
    assert.deepEqual(conversation().items.map((i: PaneItem) => i.text), ["Fix the tests", "Fixed them."]);
    assert.deepEqual(got().filter((m) => m.method === "session/load").map((m) => m.params.sessionId), [sessionId]);
    // (its read made again knew of the open: never said closed meanwhile, the page went on saying it's opening)
    assert.deepEqual(surfaces.opened[0].of("conversation").slice(before).filter((c) => !c.answer.ok).map((c) => c.answer), [], "closed again meanwhile");
  } finally {
    panes.dispose();
  }
});

// Two windows on one core: their Talpy Chat panes (a ChatPanes each) share one agents' host. A tile in one knew its chat
// only by its route-safe id; the other window opens the chat once its agent listed it; Reopen in the first shows it
// (its read made again, though nothing opens there), and a message from it shows there
test("another window opened the chat a kept tile knew only by its route-safe id: its Reopen shows it, a message from it too", async () => {
  const sessionId = "late/2";
  const id = chatIdOf(sessionId);
  const known: Record<string, { sessionId: string; cwd: string; title: string | null }> = {};
  const a = reopenSetup({ loadSession: true, history: HISTORY, turns: [[{ say: "Done." }]] }, known);
  const b = setup();
  Object.assign(b.dash, { agentLaunch: async () => a.launch, agentChatOf: (_machine: string, _agent: string, chatId: string) => known[chatId] ?? null });
  b.panes.agents = () => a.host;
  const tile = { key: id, sessionId: id, chatId: id, profileDir: GEMINI_ID, name: "Late", kind: "chat" } as ChatRef;
  try {
    a.panes.open(tile, "chat", true, true);
    a.surfaces.opened[0].say({ type: "ready" });
    await until(() => a.conversation()?.reopen === true, 15000);
    known[id] = { sessionId, cwd: acpRoot, title: "Late" }; // (its agent's list came)
    b.panes.open(tile);
    b.surfaces.opened[0].say({ type: "ready" });
    const bShows = (): any => b.surfaces.opened[0]?.of("conversation").at(-1)?.answer;
    await until(() => bShows()?.items?.length === 2, 15000);
    assert.equal(a.conversation().reopen, true, "the first window still says closed");
    a.surfaces.opened[0].say({ type: "reopen" });
    await until(() => a.conversation()?.items?.length === 2, 15000);
    assert.deepEqual(a.conversation().items.map((i: PaneItem) => i.text), ["Fix the tests", "Fixed them."]);
    assert.equal(a.got().filter((m) => m.method === "session/load").length, 1, "opened once, by the other window");
    a.surfaces.opened[0].say({ type: "send", text: "And the docs", how: "enter", afterTurn: false, id: 1 });
    await until(() => a.conversation()?.items?.some((i: PaneItem) => i.text === "Done.") === true, 15000);
    assert.deepEqual(a.conversation().items.slice(-2).map((i: PaneItem) => i.text), ["And the docs", "Done."]);
  } finally {
    b.panes.dispose();
    a.panes.dispose();
  }
});

// Reopen on a chat Talpy Den has no record of (nor its agent listed, nor its row names): nothing opened, why under its box
test("Reopen on an agent's chat Talpy Den doesn't know: nothing opened, said why", async () => {
  const { got, surfaces, panes, launches, conversation } = reopenSetup({ loadSession: true, history: HISTORY, turns: [[]] });
  try {
    panes.open({ key: "x0", sessionId: "x0", chatId: "x0", profileDir: GEMINI_ID, name: "Unknown", kind: "chat" }, "chat", true, true);
    surfaces.opened[0].say({ type: "ready" });
    await until(() => conversation() !== undefined, 15000);
    assert.deepEqual(conversation(), { ok: false, reopen: true, message: "This chat is closed." }, "no title known");
    surfaces.opened[0].say({ type: "reopen" });
    await until(() => surfaces.opened[0].of("result").length > 0, 15000);
    assert.deepEqual(surfaces.opened[0].of("result").map((r) => [r.kind, r.ok, r.message]), [["reopen", false, "Talpy Den has no record of this chat."]]);
    assert.deepEqual([launches, got()], [[], []]);
  } finally {
    panes.dispose();
  }
});

// ---------------------------------------------------------------- another coding agent's chat: sending, Stop, answers

const agentRef = (agents: FakeAgents, o: Partial<ChatRef> = {}): ChatRef =>
  ({ key: agents.key, sessionId: agents.view.chatId, chatId: agents.view.chatId, profileDir: agents.view.agent, name: "Fix it", cwd: "/w/app",
     kind: "chat", pid: null, ...o });
const agentShown = (request: string) => ({ request, toolUse: "tool/t1", line: "Run npm test" });

// Talpy Chat drives another agent's chat through its driver (agents/acp/driver.ts, over the agents' host): a message,
// Stop and an answer go to the host, never to pane.py; a Claude chat's message still goes as pane.py --send does
test("an agent's chat: a send, Stop and an answer go to the agents' host; a Claude chat's send still runs pane.py once", async () => {
  const agents = new FakeAgents();
  const { surfaces, panes, state: demo, backend } = setup();
  const asked: string[][] = [];
  const pane = (backend as unknown as { pane: (args: string[]) => Promise<unknown> }).pane;
  (backend as unknown as { pane: unknown }).pane = (args: string[]) => (asked.push(args), args[0] === "--send" ? { ok: true, how: "background" } : pane(args));
  let made = 0;
  panes.agents = () => (made++, agents.host);
  try {
    const claude = demo.status!.groups[0].sessions.find((s) => s.state !== "waiting")!;
    panes.open(chatRefOf(claude));
    const [claudePage] = surfaces.opened;
    claudePage.say({ type: "ready" });
    claudePage.say({ type: "send", text: "Go on", how: "auto", afterTurn: false, id: 1 });
    await until(() => claudePage.of("result").some((r) => r.kind === "send"), 2000);
    assert.equal(asked.filter((a) => a[0] === "--send").length, 1, "Claude's: pane.py --send, once");
    assert.equal(made, 0, "a Claude chat makes no agents' host");

    panes.open(agentRef(agents));
    const agentPage = surfaces.opened[1];
    agentPage.say({ type: "ready" });
    agentPage.say({ type: "send", text: "Fix the tests", how: "enter", afterTurn: false, id: 2 });
    await until(() => agentPage.of("result").length > 0, 2000);
    assert.deepEqual(agents.asked, [["send", agents.key, "Fix the tests", []]]);
    assert.deepEqual(agentPage.of("result").map((r) => [r.kind, r.ok, r.went, r.id]), [["send", true, true, 2]]);
    // Stop: its turn cancelled
    turnStarted(agents.state, "Fix the tests", NOW + 1);
    agentPage.say({ type: "stop" });
    await tick();
    assert.deepEqual(agents.asked.at(-1), ["cancel", agents.key]);
    // an answer: the agent's own choice by its id; Allow (a key, an older button) its first allow_once
    agents.view.asks = [askOf("a1", agents.key)];
    agentPage.say({ type: "answer", decision: "pick", note: "", answers: { [ACP_OPTION]: ["no"] }, shown: agentShown("a1") });
    await tick();
    agents.view.asks = [askOf("a2", agents.key)];
    agentPage.say({ type: "answer", decision: "allow", note: "", shown: agentShown("a2") });
    await tick();
    assert.deepEqual(agents.asked.slice(-2), [["answer", "a1", "no"], ["answer", "a2", "yes"]]);
    // (the prompt shown was answered meanwhile: refused, the host not asked)
    agentPage.say({ type: "answer", decision: "allow", note: "", shown: agentShown("a2") });
    await tick();
    assert.equal(agents.asked.length, 4);
    assert.deepEqual(agentPage.of("result").filter((r) => r.kind === "answer").map((r) => [r.ok, r.message]),
                     [[true, ""], [true, ""], [false, "That prompt was already answered."]]);
    assert.equal(asked.filter((a) => a[0] === "--send").length, 1);
    assert.ok(asked.every((a) => !a.includes("g1")), "nothing of the agent's chat asked of pane.py");
  } finally {
    panes.dispose();
  }
});

// Rename… on another agent's chat: the name asked, then kept by the agents' host in Talpy Den's record of it, open here or
// not; empty: the agent's again; Escape: nothing; one Talpy Den doesn't know: said so. No /rename, nothing of pane.py
test("rename on an agent's chat: Talpy Den keeps the name; nothing is sent to the chat", async () => {
  const agents = new FakeAgents();
  const { fake, panes, backend } = setup();
  const asked: string[][] = [];
  (backend as unknown as { pane: unknown }).pane = (args: string[]) => (asked.push(args), Promise.resolve({ ok: true }));
  const renamed: unknown[][] = [];
  (agents.host as unknown as { rename: unknown }).rename = (chat: { machine: string; agent: string; sessionId: string; cwd: string }, name: string) =>
    void renamed.push([chat.machine, chat.agent, chat.sessionId, chat.cwd, name]);
  panes.agents = () => agents.host;
  const again: unknown[] = [];
  panes.starred = (host) => void again.push(host);
  try {
    for (const typed of ["  Parser   fix ", "", undefined]) {
      fake.answer.input = () => typed;
      await panes.rename(agentRef(agents));
    }
    const chat = ["", agents.view.agent, agents.state.sessionId, "/w/app"];
    assert.deepEqual(renamed, [[...chat, "Parser fix"], [...chat, ""]]);
    assert.equal(fake.recorded.inputs[0].title, "Rename “Fix it”");
    assert.match(fake.recorded.inputs[0].prompt!, /^Talpy Den keeps the name: every list here shows it, .*'s own doesn't\. Empty: .*'s name again$/);
    assert.deepEqual([asked, again.length], [[], 2]);
    (agents.host as unknown as { keepsNames: unknown }).keepsNames = () => true;
    fake.answer.input = () => undefined;
    await panes.rename(agentRef(agents));
    assert.match(fake.recorded.inputs.at(-1)!.prompt!, /^(.*) keeps the name: its own list shows it too\. Empty: \1's name again$/);
    fake.answer.input = () => "Mine";
    await panes.rename(agentRef(agents, { key: "x", sessionId: "gone", chatId: "gone" }));
    assert.deepEqual([renamed.length, fake.recorded.messages.at(-1)?.text], [2, "Couldn't rename Fix it: Talpy Den has no record of this chat."]);
  } finally {
    panes.dispose();
  }
});

// Continue With… is offered on another agent's chat no list shows, open or not, unless its agent gives no earlier messages
test("an agent's chat open in Talpy Chat that no list shows: its header has its row's menu, Continue With… there too", async () => {
  const agents = new FakeAgents();
  agents.closed = true;
  const { surfaces, panes, state } = setup();
  state.status!.groups = [...state.status!.groups, { ...state.status!.groups[0], id: "acp:gemini", agent: "acp:gemini", agentName: "Gemini CLI", chatProfile: "acp:gemini",
                                                     profileKeys: ["acp:gemini"], sessions: [], recent: [], starred: [] } as Group];
  panes.agents = () => agents.host;
  const menuNow = () => {
    surfaces.opened.at(-1)!.say({ type: "ready" });
    return until(() => surfaces.opened.at(-1)!.of("chat").length > 0, 2000)
      .then(() => chatMenu(surfaces.opened.at(-1)!.of("chat").at(-1)!.chat.menu, "header", "app", NOW).flat());
  };
  const said = (items: Awaited<ReturnType<typeof menuNow>>, id: string) => {
    const i = items.find((x) => x.id === id);
    return i && [!!i.disabled, i.title!.split("\n")[1]];
  };
  try {
    panes.open(agentRef(agents), "chat", true, true);
    const closed = await menuNow();
    assert.deepEqual([said(closed, "rename")?.[0], said(closed, "continueWith")?.[0]], [false, false]);
    state.status!.groups.at(-1)!.noHistory = true;
    assert.deepEqual(said(await menuNow(), "continueWith"), [true, "Gemini CLI can't give an earlier chat's messages."]);
    agents.closed = false;
    assert.equal(said(await menuNow(), "continueWith")?.[0], false, "open: what was said here is here");
  } finally {
    panes.dispose();
  }
});

// Suggest replies on an agent's chat: the question its reply ends with is worked out by pane.py, the reply on its stdin,
// no chat named; its chips go to the page as Claude's do. Off: nothing asked
test("an agent's reply that ends with a question: its chips worked out from its words alone, none with Suggest replies off", async () => {
  const agents = new FakeAgents();
  applyUpdate(agents.state, { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "Fixed. Shall I commit it?" } }, NOW + 1);
  agents.state.state = "idle";
  const { surfaces, panes, fake, backend } = setup();
  const YES = { kind: "yesno", choices: [{ label: "Yes", send: "Yes", recommended: false }] };
  const asked: unknown[] = [];
  (backend as unknown as { pane: unknown }).pane = async (args: string[], _ms: number, _signal: unknown, texts: unknown) => (args[0] === "--asks" && asked.push([args, texts]), { ok: true, asks: YES });
  panes.agents = () => agents.host;
  try {
    panes.open(agentRef(agents));
    const page = surfaces.opened[0];
    page.say({ type: "ready" });
    const last = () => page.of("conversation").at(-1)?.answer as { ended?: string; asks?: unknown };
    await until(() => last()?.ended === "asked", 2000);
    assert.deepEqual([last().asks, asked], [YES, [[["--asks", "-"], { "--text": "Fixed. Shall I commit it?" }]]]);
    fake.set("suggestReplies", false);
    await until(() => last()?.ended === undefined, 2000);
    assert.deepEqual([last().ended, asked.length], [undefined, 1]);
  } finally {
    panes.dispose();
  }
});

// The files an agent's chat names, unfolded, opened and saved as Claude's are: only one its conversation shows (else no
// process at all), asked for by its path alone, where the chat runs. A picture it sent as its bytes: from memory. A PDF's
// bytes go to the app's pages alone: VS Code opens it
test("an agent's chat: a file it names unfolds and opens, one it doesn't isn't asked for; a picture it sent shows from memory", async () => {
  const at = fs.mkdtempSync(path.join(os.tmpdir(), "talpy-den-agent-made-"));
  const [paper, secret, fifo] = ["paper.pdf", "secret.pdf", "pipe.pdf"].map((n) => path.join(at, n));
  const kept = path.join(at, "kept.png");
  for (const f of [paper, secret, kept]) fs.writeFileSync(f, "%PDF-");
  execFileSync("mkfifo", [fifo]);
  const PNG = "iVBORw0KGgoAAAA=";
  for (const [host, client] of [["", "app"], ["lab", "app"], ["", "vscode"], ["lab", "vscode"]] as const) {
    const agents = new FakeAgents(host ? { machine: { kind: "remote", ident: host } } : {});
    applyUpdate(agents.state, { sessionUpdate: "agent_message_chunk", messageId: "m1", content: { type: "text", text: `In ${paper} and ${fifo}` } }, NOW + 1);
    applyUpdate(agents.state, { sessionUpdate: "agent_message_chunk", messageId: "m1", content: { type: "image", mimeType: "image/png", data: PNG } }, NOW + 1);
    const { surfaces, panes, fake, backend, dash } = setup([], undefined, client);
    const asked: string[][] = [], saved: string[][] = [];
    Object.assign(backend, {
      pane: async (args: string[]) => {
        asked.push(args);
        if (args[0] !== "--named") return { ok: true, type: "file", mime: "application/pdf", size: 5, stamp: "1", data: "JVBERi0=" };
        const of = agents.state.entries[0].id;
        return { ok: true, lines: [paper, fifo].map((f, n) => ({ kind: "made", key: `${of}/made/${n}`, of, made: { path: f, type: "file", size: 5 } })) };
      },
      saveImage: async (mime: string, data: string) => (saved.push([mime, data]), { path: kept, message: "" }),
    });
    panes.agents = () => agents.host;
    try {
      panes.open(agentRef(agents, host ? { host } : {}));
      const page = surfaces.opened[0];
      page.say({ type: "ready" });
      const lines = () => ((page.of("conversation").at(-1)?.answer as { items?: PaneItem[] })?.items ?? []).filter((i) => i.kind === "made");
      await until(() => lines().length === 3, 3000);
      const where = host ? ["--host", host] : [];
      assert.deepEqual(asked.splice(0), [["--named", "-", ...where]]);
      const [sent] = lines().filter((i) => i.made!.path === "");
      // (what it doesn't show: refused here)
      for (const m of [{ path: secret }, { path: `${at}/x/../secret.pdf` }, { path: "" }, { path: paper, step: "nothing" }, { path: secret, step: sent.made!.step + "0" }])
        page.say({ type: "made", id: 1, ...m });
      page.say({ type: "openMade", path: secret });
      page.say({ type: "openMade", path: "", step: "nothing" });
      page.say({ type: "saveMade", path: secret });
      await until(() => page.of("made").length === 5 && page.of("result").length >= 2, 3000);
      assert.ok(page.of("made").every((m) => m.ok === false && m.message === "Not a file this chat made"));
      assert.deepEqual([asked, fake.recorded.inApp, fake.recorded.files, saved], [[], [], [], []]);
      page.say({ type: "made", id: 9, path: paper });
      page.say({ type: "made", id: 10, path: "", step: sent.made!.step });
      await until(() => page.of("made").length === 7, 3000);
      assert.deepEqual(asked.splice(0).map((a) => (host ? a : a.slice(0, 6))), client === "app" ? [["--made", "-", "--path", paper, "--offset", "0", ...where]] : []);
      assert.deepEqual(page.of("made").find((m) => m.id === 9), client === "app" ? { type: "made", id: 9, ok: true, data: "JVBERi0=", at: 0, size: 5 }
        : { type: "made", id: 9, ok: false, message: "It can't be shown here" });
      assert.deepEqual(page.of("made").find((m) => m.id === 10), { type: "made", id: 10, ok: true, src: `data:image/png;base64,${PNG}` });
      page.say({ type: "openMade", path: "", step: sent.made!.step });
      await until(() => fake.recorded.files.length === 1, 3000);
      assert.deepEqual([fake.recorded.files, saved], [[kept], [["image/png", PNG]]]);
      const before = page.of("result").length;
      page.say({ type: "openMade", path: fifo });
      await until(() => page.of("result").length > before, 3000);
      assert.equal(page.of("result").at(-1)!.message, host ? "Couldn't open it: it's on lab" : "Couldn't open it: it isn't a plain file");
      page.say({ type: "openMade", path: paper });
      await until(() => (host ? page.of("result").length > before + 1 : fake.recorded.inApp.length === 1), 3000);
      assert.deepEqual([fake.recorded.inApp, asked], [host ? [] : [paper], []]);
      if (host || client !== "app") continue;
      // (saved in your Pictures, a link: the folder the chat started in counts only where Talpy Den started it, never as
      // its agent says it)
      fake.environment.variables.HOME = at;
      fs.mkdirSync(path.join(at, "disk"));
      fs.symlinkSync("disk", path.join(at, "Pictures"));
      fake.answer.saveTo = () => path.join(at, "Pictures/sent.png");
      for (const [started, said] of [[undefined, "Couldn't save it: ~/Pictures is a link to ~/disk. Choose the folder it leads to instead."],
                                     [path.join(at, "app"), "Saved as ~/Pictures/sent.png"]] as const) {
        Object.assign(dash, { agentChatOf: () => ({ sessionId: "s", cwd: path.join(at, "app"), title: null, lastAt: 0, started }) });
        const n = page.of("result").length;
        page.say({ type: "saveMade", path: "", step: sent.made!.step });
        await until(() => page.of("result").length > n, 3000);
        assert.equal(page.of("result").at(-1)!.message, said);
      }
    } finally {
      panes.dispose();
    }
  }
  fs.rmSync(at, { recursive: true, force: true });
});

// A PDF comes a part after the other, till all of it is there; one that changes meanwhile, whose parts don't add up, that
// isn't one, is larger than one may be, or takes too long, stops with why, whatever the machine it's on answers; and one
// folded stops asking
test("an unfolded PDF's bytes come in parts, checked as they come, for so long, and no more once it's folded", async (t) => {
  const paper = "/w/paper.pdf", MB = 1 << 20, PART = 4 * MB;
  const made = fs.readFileSync(path.join(__dirname, "../../../package/contents/code/made.py"), "utf8");
  for (const said of ["PDF_SHOW_MAX = 50 << 20", "PDF_BRING_MAX = 20 << 20", "PDF_PART = 4 << 20"]) assert.ok(made.includes(`\n${said} `), `made.py: ${said}`);
  for (const host of ["", "lab"]) {
    const agents = new FakeAgents(host ? { machine: { kind: "remote", ident: host } } : {});
    applyUpdate(agents.state, { sessionUpdate: "agent_message_chunk", messageId: "m1", content: { type: "text", text: `In ${paper}` } }, NOW + 1);
    const { surfaces, panes, backend } = setup([], undefined, "app");
    const asked: string[] = [], times: number[] = [];
    let part: (at: number) => Record<string, unknown> | Promise<Record<string, unknown>> = () => ({});
    Object.assign(backend, {
      pane: async (args: string[], ms: number) => {
        if (args[0] === "--named") return { ok: true, lines: [{ kind: "made", key: `${agents.state.entries[0].id}/made/0`, of: agents.state.entries[0].id, made: { path: paper, type: "file", size: 5 } }] };
        asked.push(args[args.indexOf("--offset") + 1]);
        times.push(ms);
        return part(Number(asked.at(-1)));
      },
    });
    panes.agents = () => agents.host;
    try {
      panes.open(agentRef(agents, host ? { host } : {}));
      const page = surfaces.opened[0];
      page.say({ type: "ready" });
      await until(() => ((page.of("conversation").at(-1)?.answer as { items?: PaneItem[] })?.items ?? []).some((i) => i.kind === "made"), 3000);
      const whole = Buffer.alloc(2 * PART + 7, "%PDF-1.7 all of it");
      const piece = (at: number, more = {}) => ({ ok: true, type: "file", size: whole.length, stamp: "1", data: whole.subarray(at, at + PART).toString("base64"), ...more });
      const told = async (id: number, n: number) => {
        page.say({ type: "made", id, path: paper });
        await until(() => page.of("made").filter((m) => m.id === id).length === n, 3000);
        return page.of("made").filter((m) => m.id === id).map(({ type, id: _, ...m }) => m);
      };
      part = (at) => piece(at);
      assert.deepEqual(await told(1, 3), [
        { ok: true, data: whole.subarray(0, PART).toString("base64"), at: 0, size: whole.length, more: true },
        { ok: true, data: whole.subarray(PART, 2 * PART).toString("base64"), at: PART, size: whole.length, more: true },
        { ok: true, data: whole.subarray(2 * PART).toString("base64"), at: 2 * PART, size: whole.length }]);
      assert.deepEqual(asked.splice(0), ["0", `${PART}`, `${2 * PART}`]);
      const later = (at: number, more: object) => piece(at, at ? more : {});
      const cut = (length: number) => ({ data: whole.subarray(0, length).toString("base64") });
      const real = Date.now;
      const slow = t.mock.method(Date, "now", real);
      for (const [answer, why, asks] of [
        [(at) => later(at, { stamp: "2" }), "It was written again while it was read: unfold it again", 2],
        [(at) => later(at, { size: 40 }), "It was written again while it was read: unfold it again", 2],
        [(at) => (at ? { ok: false, message: "It isn't there anymore", gone: true } : piece(at)), "It isn't there anymore", 2],
        [(at) => later(at, { data: "" }), "It couldn't be read", 2],
        [(at) => later(at, cut(PART - 1)), "It couldn't be read", 2],
        [(at) => later(at, cut(PART + 1)), "It couldn't be read", 2],
        [(at) => piece(at, cut(1)), "It couldn't be read", 1],
        [(at) => piece(at, { size: 5 }), "It couldn't be read", 1],
        [(at) => piece(at, { data: Buffer.alloc(PART).toString("base64") }), "It couldn't be read", 1],
        [(at) => piece(at, { size: ((host ? 20 : 50) << 20) + 1 }), "It couldn't be read", 1],
        [(at) => piece(at), host ? "It took too long to bring here" : "It took too long to read", 2],
      ] as [typeof part, string, number][]) {
        slow.mock.mockImplementation(/too long/.test(why) ? () => real() + (asked.length > 1 ? 200_000 : 0) : real);
        part = answer;
        const [last, came] = [(await told(2, asks)).at(-1)!.message, asked.splice(0)];
        assert.deepEqual([last, came.length], [why, asks], why);
        page.posts.length = 0;
      }
      // (the largest there is: every part of it; the last ones asked for only what time is left)
      slow.mock.mockImplementation(() => real() + asked.length * (host ? 35_000 : 4_000));
      const parts = host ? 5 : 13, size = (host ? 20 : 50) << 20;
      times.length = 0;
      part = (at) => piece(at, { size, data: whole.subarray(0, Math.min(PART, size - at)).toString("base64") });
      assert.deepEqual([(await told(4, parts)).map((m) => m.ok), asked.splice(0).length], [Array(parts).fill(true), parts]);
      assert.ok(times[0] === (host ? 60_000 : 20_000) && times.at(-1)! <= (host ? 40_000 : 12_000), `${times}`);
      slow.mock.restore();
      page.posts.length = 0;
      let answer = (_: Record<string, unknown>) => {};
      part = () => new Promise((resolve) => (answer = resolve));
      page.say({ type: "made", id: 3, path: paper });
      await until(() => asked.length === 1, 3000);
      page.say({ type: "madeOff", id: 3 });
      answer(piece(0));
      await new Promise((r) => setTimeout(r, 50));
      assert.deepEqual([asked.splice(0), page.of("made")], [["0"], []]);
      // (nor once its page is loaded again, nor for what isn't an ask)
      page.say({ type: "made", id: 5, path: paper });
      await until(() => asked.length === 1, 3000);
      page.say({ type: "ready" });
      answer(piece(0));
      for (const odd of [{ id: "6", path: paper }, { id: 6, path: [paper] }, { path: paper }]) page.say({ type: "made", ...odd } as never);
      await new Promise((r) => setTimeout(r, 50));
      assert.deepEqual([asked.splice(0), page.of("made")], [["0"], []]);
      page.say({ type: "made", id: 7, path: paper });
      await until(() => asked.length === 1, 3000);
      page.dispose();
      answer(piece(0));
      await new Promise((r) => setTimeout(r, 50));
      assert.deepEqual([asked, page.of("made")], [["0"], []]);
    } finally {
      panes.dispose();
    }
  }
});

// A claude-acp chat has the id of the Claude chat it is, and pane.py finds a Claude chat by its id whatever profile it's
// told: no action of an agent's Talpy Chat runs pane.py. Each goes to its driver, is answered from the agents' host, or
// is refused, saying so (this one names no file: none is looked for)
test("an agent's Talpy Chat never runs pane.py with its chat's id: each action is driven, answered here or refused", async () => {
  const fake = new FakeHost();
  fake.environment.variables.XDG_CACHE_HOME = "/nonexistent-cache";
  const surfaces = new FakeSurfaces();
  const asked: string[][] = [];
  const backend = {
    pane: async (args: string[]) => (asked.push(args), { ok: true, items: [], more: false, stamp: "s1" }),
    saveImage: async () => ({ path: path.join(picturesDir(fake.environment.variables), "p.png"), message: "" }),
    putImage: async (host: string, file: string) => (asked.push(["--put-image", host, file]), { path: `/remote/${path.basename(file)}`, message: "" }),
  } as unknown as Backend;
  const demo = demoState(NOW);
  const id = (demo.status!.groups[0].sessions[0].chatId || demo.status!.groups[0].sessions[0].sessionId);
  const dash = {
    opened() {}, state: () => demo, refresh: async () => undefined, pollHost: async () => undefined, setActionError() {}, setActionInfo() {},
    onState: () => ({ dispose() {} }), onLive: () => ({ dispose() {} }), liveHook: false,
  } as unknown as Dashboard;
  const acted: string[] = [];
  const actions = new Proxy({}, { get: (_, k) => (k === "canMoveToClaudeCode" ? () => false : (...args: unknown[]) => void acted.push(`${String(k)}:${args.length}`)) }) as unknown as Actions;
  const panes = new ChatPanes(fake, backend, dash, surfaces, actions, new FakeTerminals(), new FakeEditor());
  const agents = new FakeAgents({ agent: "acp:claude-acp", sessionId: id, machine: { kind: "remote", ident: "lab" } });
  const long = "x".repeat(30_000) + " the end";
  applyUpdate(agents.state, { sessionUpdate: "agent_message_chunk", content: { type: "text", text: long } }, NOW + 1);
  const reply = toPaneItems(agents.state, "Claude Agent").find((it) => it.kind === "claude")!;
  panes.agents = () => agents.host;
  try {
    panes.open(agentRef(agents, { host: "lab" }));
    const page = surfaces.opened[0];
    page.say({ type: "ready" });
    await tick();
    const results = () => page.of("result").map((r) => [r.kind, r.ok, r.message]);
    const said = [
      { type: "bookmark", id: 1, key: reply.key, on: true, kind: "claude", at: 0, text: "x" },
      { type: "sideAsk", id: 2, text: "Why?", pick: "" },
      { type: "sideFold", id: 3, side: "all", on: true },
      { type: "sideRemove", id: 4, side: "all" },
      { type: "sidePart", id: 5, key: reply.key },
      { type: "made", id: 6, path: "/w/app/shot.png" },
      { type: "openMade", path: "/w/app/shot.png" },
      { type: "saveMade", path: "/w/app/shot.png" },
      { type: "copyItem", id: 7, key: reply.key, text: "x\n…" },
      { type: "setOptions", model: "sonnet" },
      { type: "replies" },
      { type: "typeIn", text: "/config" },
      { type: "openPlan" },
      { type: "openAgentRun", agentId: "a1" },
      { type: "agentOpen", agentId: "a1" },
      { type: "agentRelay", agentId: "a1", text: "Go on", id: 8 },
      { type: "handoff", text: "Where we are" },
      { type: "remoteControl", on: true },
      { type: "openRemoteControl" },
      { type: "moveToClaudeCode" },
      { type: "unqueue" },
      { type: "diff", path: "*" }, { type: "undo", path: "*" }, { type: "commit", message: "Fix it" }, { type: "reviewed", on: true },
      { type: "send", text: "Copy it", how: "copy", afterTurn: false },
      { type: "hideReply", text: "Thanks" },
      { type: "picture", id: "p0", mime: "image/bmp", data: "Qk0=" },
      { type: "picture", id: "p1", mime: "image/png", data: "iVBORw0KGgo=" },
    ];
    for (const m of said) {
      page.say(m);
      await tick();
    }
    await until(() => page.of("picture").length > 1, 2000);
    assert.deepEqual(asked, [], "pane.py never asked, nor the picture copied to its host");
    assert.deepEqual(acted, [], "no action of Claude's ran");
    assert.deepEqual(page.of("bookmarks").map((b) => [b.ok, b.message]), [[false, "Bookmarks are available for Claude Code chats only."]]);
    const side = "Side questions are available for Claude Code chats only.";
    assert.deepEqual(page.of("side").map((s) => [s.kind, s.ok, s.message]), [["ask", false, side], ["fold", false, side], ["remove", false, side], ["part", false, side]]);
    assert.deepEqual(page.of("made").map((m) => [m.ok, m.message]), [[false, "Not a file this chat made"]]);
    // (Copy on a reply shown cut: all of it, from the agents' host)
    assert.deepEqual(page.of("copied").map((c) => [c.id, c.ok]), [[7, true]]);
    assert.equal(fake.clip, long);
    assert.deepEqual(page.of("replies").map((r) => r.replies), [null]);
    const subagents = "Subagents are available for Claude Code chats only.";
    const review = "Diff, Undo, Commit and Mark Reviewed are available for Claude Code chats only.";
    assert.deepEqual(results(), [
      ["openMade", false, "Couldn't open it: it isn't a file this chat made"],
      ["saveMade", false, "Couldn't save it: it isn't a file this chat made"],
      ["options", false, "Claude Agent has no such setting."],
      ["typein", false, "/config is available for Claude Code chats only."],
      ["openPlan", false, "Opening the plan this chat made is available for Claude Code chats only."],
      ["openAgentRun", false, subagents],
      ["agentOpen", false, subagents],
      ["agentRelay", false, subagents],
      ["handoff", false, "Continue in a New Chat is available for Claude Code chats only."],
      ["remoteControl", false, "Remote Control is available for Claude Code chats only."],
      ["openRemoteControl", false, "Remote Control is available for Claude Code chats only."],
      ["moveToClaudeCode", false, "Move to a Claude Code Panel is available for Claude Code chats only."],
      ["diff", false, review], ["undo", false, review], ["commit", false, review], ["reviewed", false, review],
      ["send", false, "Not available for Claude Agent."],
    ]);
    // (a picture for an SSH host's agent chat stays here: it goes to the agent in the message itself)
    assert.deepEqual(page.of("picture").map((p) => [p.path, p.error]), [["", "Talpy Chat takes PNG, JPEG, WebP and GIF pictures."],
                                                                       [path.join(picturesDir(fake.environment.variables), "p.png"), ""]]);
    // (nothing taken back: none waits)
    assert.deepEqual(page.of("putBack"), []);
  } finally {
    panes.dispose();
  }
});

// A picture in your message goes to an agent that takes them in the message itself, read from Talpy Den's pictures
// folder ([Image #1] where it was); a path elsewhere stays text
test("an agent's chat: a picture of yours goes in the message, its place in the text marked", async () => {
  const agents = new FakeAgents({ offers: offersWith({ image: true }) });
  const { fake, panes } = setup();
  const cache = fs.mkdtempSync(path.join(os.tmpdir(), "talpy-den-agent-picture-"));
  fake.environment.variables.XDG_CACHE_HOME = cache;
  const dir = picturesDir(fake.environment.variables);
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, "shot.png");
  fs.writeFileSync(file, Buffer.from("iVBORw0KGgo=", "base64"));
  panes.agents = () => agents.host;
  try {
    const r = await panes.send(agentRef(agents), `Look at [Image: ${file}] and [Image: /elsewhere/b.png]`, "auto", false);
    assert.equal(r.ok, true, r.message);
    // (what you wrote goes with it: the box gets it back, picture and all, should it not go)
    assert.deepEqual(agents.asked, [["send", agents.key, "Look at [Image #1] and [Image: /elsewhere/b.png]", [{ mime: "image/png", data: "iVBORw0KGgo=" }],
                                     `Look at [Image: ${file}] and [Image: /elsewhere/b.png]`]]);
  } finally {
    panes.dispose();
    fs.rmSync(cache, { recursive: true, force: true });
  }
});

// What its box offers: its own / commands and your messages in it at once, then its folder's files and your prompts there
// (pane.py --complete for the folder, on its machine), as a Claude chat's
test("an agent's chat: @ offers its folder's files, / its own commands before those are read; one that can't be, as it was", async () => {
  const agents = new FakeAgents({ machine: { kind: "remote", ident: "lab" } });
  agents.state.commands = [{ name: "review", description: "Review the changes" }];
  turnStarted(agents.state, "Fix the tests", NOW);
  const { surfaces, panes, backend } = setup();
  const asked: string[][] = [];
  const answers: ((r: unknown) => void)[] = [];
  const pane = (backend as unknown as { pane: (args: string[]) => Promise<unknown> }).pane;
  (backend as unknown as { pane: unknown }).pane = (args: string[]) =>
    args[0] === "--complete" ? (asked.push(args), new Promise((done) => answers.push(done))) : pane(args);
  panes.agents = () => agents.host;
  const commands = [{ name: "/review", about: "Review the changes", kind: "Gemini CLI" }];
  const there = { commands, files: ["src/app.ts", "a b.md", "out.md"], history: ["Fix the tests", "Run them"] };
  try {
    panes.open(agentRef(agents, { host: "lab" }));
    const page = surfaces.opened[0];
    page.say({ type: "ready" });
    page.say({ type: "complete" });
    await until(() => answers.length === 1, 2000);
    assert.deepEqual(asked, [["--complete", "-", "--cwd", "/w/app", "--host", "lab"]]);
    assert.deepEqual(page.of("offers").map((o) => o.offers), [{ commands, files: [], history: ["Fix the tests"] }]);
    answers[0]({ ok: true, commands: [{ name: "/config" }], files: there.files, noLink: ["out.md"], history: ["Run them", "Fix the tests"] });
    await until(() => page.of("offers").length === 2, 2000);
    assert.deepEqual(page.of("offers")[1].offers, there);
    page.say({ type: "complete" });
    await until(() => answers.length === 2, 2000);
    answers[1]({ ok: false, message: "lab didn't answer" });
    await until(() => page.of("offers").length === 3, 2000);
    assert.deepEqual(page.of("offers")[2].offers, there);
    // (a message that names one goes with its link; one that gets none there, or of a name that isn't there, without)
    await panes.send(agentRef(agents, { host: "lab" }), 'See @src/app.ts, @"a b.md", @out.md and @types/node', "auto", false);
    assert.deepEqual(agents.files, ["file:///w/app/src/app.ts", "file:///w/app/a%20b.md"]);
    assert.equal(agents.asked.at(-1)![2], 'See @src/app.ts, @"a b.md", @out.md and @types/node');
    // (which get one isn't known, from an answer that doesn't say: none)
    page.say({ type: "complete" });
    await until(() => answers.length === 3, 2000);
    answers[2]({ ok: true, commands: [], files: there.files, history: [] });
    await until(() => page.of("offers").length === 4, 2000);
    agents.files.length = 0;
    await panes.send(agentRef(agents, { host: "lab" }), "See @src/app.ts", "auto", false);
    assert.deepEqual(agents.files, []);
  } finally {
    panes.dispose();
  }
});

// A reply from a notification, or a held one sent as its window's session is cut off: through the driver too
test("an agent's chat: a notification's reply and a held reply go through the agents' host", async () => {
  const agents = new FakeAgents();
  const { panes, backend } = setup();
  const asked: string[][] = [];
  (backend as unknown as { pane: unknown }).pane = async (args: string[]) => (asked.push(args), { ok: true });
  panes.agents = () => agents.host;
  assert.deepEqual(await panes.reply(agentRef(agents), "Thanks, go on"), { ok: true, message: "", went: true });
  panes.sendHeld(agentRef(agents), "One more thing", "auto", Date.now() + 60_000);
  await panes.dispose("cut off");
  assert.deepEqual(agents.asked, [["send", agents.key, "Thanks, go on", []], ["send", agents.key, "One more thing", []]]);
  assert.deepEqual(asked, []);
});

// A claude-acp chat and the Claude chat it is share an id: each pane finds its own row, by its profile too
test("findPaneRow: an agent's chat finds its own row, never a Claude chat's of the same id, nor Claude's an agent's", () => {
  const demo = demoState(NOW);
  const claude = demo.status!.groups[0].sessions[0];
  const id = claude.chatId || claude.sessionId;
  const agent = { ...claude, key: `acp||acp:claude-acp|${id}`, profileDir: "acp:claude-acp", entrypoint: "acp", state: "waiting" as const };
  const state = { ...demo, status: { ...demo.status!, groups: [{ ...demo.status!.groups[0], sessions: [agent] }, ...demo.status!.groups] } };
  assert.equal(findPaneRow(state, "", id).session, agent, "by its id alone: the first row of it");
  assert.equal(findPaneRow(state, "", id, true, "acp:claude-acp").session, agent);
  assert.equal(findPaneRow(state, "", id, true, claude.profileDir).session, claude);
  assert.equal(findPaneRow(state, "", id, true, "acp:gemini").session, undefined);
});

// Claude has one chat open on two accounts (its question is asked on one): each row's own answer goes to its own Claude,
// and Talpy Chat shows the account whose row you opened it from
test("a chat open on two accounts: a row's answer is its own, and its tab shows its account", async () => {
  const demo = demoState(NOW);
  const [first] = demo.status!.groups;
  const idle = { ...first.sessions[0], key: "main/c1", sessionId: "c1", chatId: "c1", profileDir: ".claude", profile: "main", pid: 11, state: "idle" as const, permission: null };
  const ask = { id: "r1", tool: "Bash", request: "r1", answer: "hook" as const, toolUse: "t1", text: "npm run deploy" } as unknown as NonNullable<Session["permission"]>;
  const asks = { ...idle, key: "work/c1", profileDir: ".claude-work", profile: "work", pid: 12, state: "waiting" as const, permission: ask };
  const groups = [{ ...first, id: "a", name: "main", title: "main · Max", chatProfile: ".claude", shareProfile: ".claude", sessions: [idle] },
                  { ...first, id: "b", name: "work", title: "work · Team", chatProfile: ".claude-work", shareProfile: ".claude-work", sessions: [asks] }];
  const state = { ...demo, status: { ...demo.status!, canShare: true, groups } };
  const rows = (dir?: string) => findPaneRow(state, "", "c1", true, dir).session;
  assert.deepEqual([rows(".claude"), rows(".claude-work"), rows(), rows(".claude-lab")], [idle, asks, idle, idle]);
  const over = { ...state, status: { ...state.status, groups: [{ ...groups[0], sessions: [{ ...idle, pid: null }] }, groups[1]] } };
  assert.equal(findPaneRow(over, "", "c1", true, ".claude").session, asks, "one that runs before one that doesn't");
  const sent: string[][] = [];
  const { surfaces, panes, dash } = setup([], (args) => (sent.push(args), { ok: true }));
  dash.state = () => state as unknown as ReturnType<Dashboard["state"]>;
  try {
    assert.equal((await panes.answer(chatRefOf(asks), "allow", { request: "r1", toolUse: "t1" } as unknown as AskShown)).ok, true);
    assert.deepEqual(sent[0].slice(0, 2), ["--answer", "r1"]);
    panes.open(chatRefOf(idle));
    const page = surfaces.opened[0];
    page.say({ type: "ready" });
    await tick();
    panes.open(chatRefOf(asks));
    await tick();
    assert.equal(surfaces.opened.length, 1);
    const shown = page.posts.flatMap((m) => (m.type === "chat" ? [[m.chat.profileDir, m.chat.account]] : []));
    assert.deepEqual([shown[0], shown.at(-1)], [[".claude", "Claude (main)"], [".claude-work", "Claude (work)"]]);
  } finally {
    panes.dispose();
  }
});

// What waits for an agent's turn to end shows as Claude's queued reply does, Cancel puts it back in the box (never sent
// later unasked); what the host hands back (a Stop, a failed turn, the agent's end) goes back in the box, once
test("an agent's chat: what waits is shown, Cancel puts it back in the box, and what's handed back goes there once", async () => {
  const agents = new FakeAgents();
  const { surfaces, panes } = setup();
  panes.agents = () => agents.host;
  try {
    panes.open(agentRef(agents));
    const page = surfaces.opened[0];
    page.say({ type: "ready" });
    await tick();
    const queuedNow = () => page.of("chat").at(-1)?.chat.queued;
    assert.equal(queuedNow(), null);
    turnStarted(agents.state, "Fix the tests", NOW + 1);
    agents.sendAnswer = { ok: true, queued: true, message: "Queued: it goes when the agent's turn ends." };
    page.say({ type: "send", text: "And the docs", how: "auto", afterTurn: false, id: 1 });
    await until(() => !!queuedNow(), 2000);
    assert.deepEqual(queuedNow(), { id: `${agents.key}#1`, prompt: "And the docs", error: "", back: true });
    page.say({ type: "send", text: "Then commit\nwith a message", how: "auto", afterTurn: false, id: 2 });
    await until(() => queuedNow()?.prompt === "And the docs (and 1 more)", 2000);
    assert.equal(queuedNow()?.count, 2, "(Cancel's question says how many)");
    // Stop and Send, for the line as its page showed it: not once the message it named went (its turn would be stopped)
    page.say({ type: "stopAndSend", prompt: "And the docs" });
    page.say({ type: "stopAndSend", prompt: "And the docs (and 1 more)" });
    await tick();
    assert.deepEqual([agents.asked.filter((a) => a[0] === "stopAndSend"), agents.queue.length], [[["stopAndSend", agents.key]], 2]);
    // Cancel: each one waiting back in the box, oldest first; the line goes
    page.say({ type: "unqueue" });
    await until(() => page.of("putBack").length > 0, 2000);
    assert.deepEqual(page.of("putBack").map((b) => [b.text, b.message]), [["And the docs\nThen commit\nwith a message", ""]]);
    await until(() => queuedNow() === null, 2000);
    // a Stop: what waited handed back, back in the box once, with why
    agents.queues("Run them again");
    await until(() => !!queuedNow(), 2000);
    agents.handsBack();
    await until(() => page.of("putBack").length > 1, 2000);
    assert.deepEqual(page.of("putBack").at(-1), { type: "putBack", text: "Run them again", message: "Your queued message wasn't sent. It's back in the box." });
    assert.deepEqual(agents.back, []);
    agents.queues("One");
    agents.queues("Two");
    agents.handsBack();
    await until(() => page.of("putBack").length > 2, 2000);
    assert.deepEqual(page.of("putBack").at(-1), { type: "putBack", text: "One\nTwo", message: "Your queued messages weren't sent. They're back in the box." });
    await tick();
    assert.equal(page.of("putBack").length, 3, "each once");
  } finally {
    panes.dispose();
  }
});

// Claude's, the same: the line says how many wait, Cancel takes them all back in one go, into the box in their order; one
// that went meanwhile (the helper gives the text of those it took) doesn't come back, nor another chat's or a task
test("a Claude chat's messages for the turn's end: all are counted, and Cancel puts them back in the box", async () => {
  const { surfaces, panes, state, dash } = setup();
  const row = state.status!.groups.flatMap((g) => g.sessions).find((s) => s.state === "working")!;
  const task = (id: string, prompt: string, more = {}) => ({ id, prompt, chat: row.chatId, host: "", afterTurn: true, error: "", startAt: 1, ...more }) as unknown as QueuedTask;
  state.status!.queue = [task("q1", "A long\nreply"), task("q2", "a task", { afterTurn: false }), task("q3", "/compact"), task("q4", "elsewhere", { host: "lab" })];
  const asked: string[][] = [];
  const errors: string[] = [];
  let answer: Record<string, unknown> = { ok: true, message: "Canceled your messages", text: "A long\nreply\n/compact" };
  Object.assign(panes.ext.backend, { action: async (_: string, args: string[]) => (asked.push(args), answer) });
  Object.assign(panes.ext.actions, { demoOnly: () => false });
  dash.setActionError = (m: string) => void errors.push(m);
  try {
    panes.open(chatRefOf(row));
    const page = surfaces.opened[0];
    page.say({ type: "ready" });
    await tick();
    const queued = () => page.of("chat").at(-1)!.chat.queued!;
    assert.deepEqual([queued().id, queued().prompt, queued().count, queued().back], ["q1", "A long reply (and 1 more)", 2, true]);
    page.say({ type: "unqueue" });
    await until(() => page.of("putBack").length > 0, 2000);
    assert.deepEqual(asked.map((a) => a.slice(0, 2)), [["--unqueue", "q1,q3"]]);
    assert.deepEqual(page.of("putBack").map((b) => [b.text, b.message]), [["A long\nreply\n/compact", ""]]);
    // (all gone meanwhile; then one that couldn't be cancelled, which says so)
    answer = { ok: true, message: "It isn't queued anymore" };
    page.say({ type: "unqueue" });
    await until(() => asked.length > 1, 2000);
    answer = { ok: false, message: "the helper gave no answer" };
    page.say({ type: "unqueue" });
    await until(() => errors.length > 0, 2000);
    assert.deepEqual([page.of("putBack").length, errors], [1, ["Couldn't cancel it: the helper gave no answer"]]);
  } finally {
    panes.dispose();
  }
});

// A send that waits for its chat's open (its agent ended: started again) and doesn't go (Stop and Quit meanwhile): the
// page that sent it puts it back in its box; its window gone by then (the app quit), the host keeps it for the box
// (handedBack, a closed chat's leftBack), once: the text is never lost
test("an agent's send that doesn't go after its window went: its text is kept for the box by the agents' host", async () => {
  const agents = new FakeAgents();
  let release!: () => void;
  const opened = new Promise<void>((done) => (release = done));
  const send = agents.send.bind(agents);
  agents.send = async (...a: Parameters<FakeAgents["send"]>) => (await opened, send(...a));
  agents.sendAnswer = { ok: false, queued: false, message: "Stopped before it was sent." };
  const { surfaces, panes } = setup();
  panes.agents = () => agents.host;
  panes.open(agentRef(agents));
  const page = surfaces.opened[0];
  page.say({ type: "ready" });
  page.say({ type: "send", text: "Fix the tests", how: "auto", afterTurn: false, id: 1 });
  await tick();
  await panes.dispose(); // (the app quits)
  release();
  await until(() => agents.back.length > 0, 2000);
  assert.deepEqual(agents.back, ["Fix the tests"]);
  agents.back.length = 0;
  // (its window still there: the page puts it back itself, the host keeps nothing)
  const again = setup();
  again.panes.agents = () => agents.host;
  try {
    again.panes.open(agentRef(agents));
    const live = again.surfaces.opened[0];
    live.say({ type: "ready" });
    live.say({ type: "send", text: "Run them", how: "auto", afterTurn: false, id: 2 });
    await until(() => live.of("result").some((r) => r.kind === "send"), 2000);
    assert.deepEqual(live.of("result").filter((r) => r.kind === "send").map((r) => [r.ok, r.message]), [[false, "Stopped before it was sent."]]);
    await tick();
    assert.deepEqual(agents.back, []);
  } finally {
    again.panes.dispose();
  }
});

// A No with a note (Deny, or a reject choice of the agent's own): the note goes as your next message; one that waits for
// the turn's end is said; one that doesn't go is said as a warning, and back in a box: the page that answered keeps it,
// a notification's goes to the chat's Talpy Chat, opened for it where none is. A Yes takes no note
test("an agent's chat: a No's note is sent, said when it waits, and back in the box when it doesn't go", async () => {
  const agents = new FakeAgents();
  const { surfaces, panes } = setup();
  panes.agents = () => agents.host;
  const answerWith = async (id: string, decision: "deny" | "allow" | "pick", option?: string) => {
    agents.view.asks = [askOf(id, agents.key)];
    page().say({ type: "answer", decision, note: "Use the staging database", shown: agentShown(id), ...(option ? { answers: { [ACP_OPTION]: [option] } } : {}) });
    await until(() => page().of("result").filter((r) => r.kind === "answer").length === answered + 1, 2000);
    answered++;
    return page().of("result").filter((r) => r.kind === "answer").at(-1);
  };
  let answered = 0;
  const page = () => surfaces.opened.at(-1)!;
  try {
    panes.open(agentRef(agents));
    page().say({ type: "ready" });
    await tick();
    assert.deepEqual([(await answerWith("a1", "deny"))?.message], [""]);
    assert.deepEqual(agents.asked.slice(-2), [["answer", "a1", "no"], ["send", agents.key, "Use the staging database", []]]);
    // (a reject choice of its own, picked: the note goes too; a Yes of its own: no note)
    await answerWith("a2", "pick", "never");
    assert.deepEqual(agents.asked.slice(-2), [["answer", "a2", "never"], ["send", agents.key, "Use the staging database", []]]);
    await answerWith("a3", "pick", "always");
    await answerWith("a4", "allow");
    assert.deepEqual(agents.asked.slice(-2), [["answer", "a3", "always"], ["answer", "a4", "yes"]]);
    // (the agent works on: it waits for the turn's end, said)
    agents.sendAnswer = { ok: true, queued: true, message: "Queued: it goes when the agent's turn ends." };
    const waits = await answerWith("a5", "deny");
    assert.deepEqual([waits?.ok, waits?.message], [true, "Answered. Your note goes when the agent's turn ends."]);
    // (it doesn't go, answered from the page: said as a warning; the page keeps the note, nothing put back from here)
    agents.sendAnswer = { ok: false, queued: false, message: "Allow this command first" };
    const failed = await answerWith("a6", "deny");
    const notSent = "Answered, but your note wasn't sent: Allow this command first. It's back in the box.";
    assert.deepEqual([failed?.ok, failed?.warn, failed?.message], [true, true, notSent]);
    assert.deepEqual(page().of("putBack"), []);
    // (a notification's No, its Talpy Chat open: back in that box, trimmed, with why)
    agents.view.asks = [askOf("a7", agents.key)];
    assert.deepEqual(await panes.answer(agentRef(agents), "deny", agentShown("a7"), "  Use the staging database \n"), { ok: true, message: notSent, warn: true });
    assert.deepEqual(page().of("putBack").map((b) => [b.text, b.message]), [["Use the staging database", notSent]]);
    // (none open: its Talpy Chat opens with it in the box)
    page().dispose();
    agents.view.asks = [askOf("a8", agents.key)];
    await panes.answer(agentRef(agents), "deny", agentShown("a8"), "Use the staging database");
    assert.equal(surfaces.opened.length, 2);
    page().say({ type: "ready" });
    await tick();
    assert.deepEqual(page().of("putBack").map((b) => [b.text, b.message]), [["Use the staging database", notSent]]);
  } finally {
    panes.dispose();
  }
});

// Your words back in a chat's box when its Talpy Chat isn't open and the place it opens in isn't made yet (VS Code's side
// bar before its view is): they wait for it, and are in its box once it's there; a Claude chat's draft (a reply its
// terminal takes no text for) too
test("words back in a box whose Talpy Chat opens once its place is made: an agent's note, a Claude chat's draft", async () => {
  const agents = new FakeAgents();
  const { surfaces, panes, state } = setup();
  panes.agents = () => agents.host;
  const page = () => surfaces.opened.at(-1)!;
  try {
    agents.sendAnswer = { ok: false, queued: false, message: "Allow this command first" };
    agents.view.asks = [askOf("a1", agents.key)];
    surfaces.openLaterNeeded = true;
    const r = await panes.answer(agentRef(agents), "deny", agentShown("a1"), "Use the staging database");
    assert.equal(r.warn, true);
    assert.equal(surfaces.opened.length, 0, "waits for its place");
    surfaces.ready();
    assert.equal(surfaces.opened.length, 1);
    page().say({ type: "ready" });
    await tick();
    assert.deepEqual(page().of("putBack").map((b) => b.text), ["Use the staging database"]);
    // (a Claude chat's)
    const claude = state.status!.groups.flatMap((g) => g.sessions).find((s) => s.state !== "waiting")!;
    surfaces.openLaterNeeded = true;
    panes.draft(chatRefOf(claude), "Run the tests again");
    assert.equal(surfaces.opened.length, 1, "waits for its place");
    surfaces.ready();
    assert.equal(surfaces.opened.length, 2);
    page().say({ type: "ready" });
    await tick();
    assert.deepEqual(page().of("result").filter((m) => m.kind === "draft").map((m) => m.message), ["Run the tests again"]);
  } finally {
    panes.dispose();
  }
});

// (from a notification's Reply…, whose Open brings it here)
test("a message that may have gone is put in its chat's box with what's said about it, not as an unsent one", async () => {
  const { surfaces, panes, state } = tileSetup();
  const claude = chatRefOf(state.status!.groups.flatMap((g) => g.sessions).find((s) => s.state !== "waiting")!);
  const page = () => surfaces.opened.at(-1)!;
  const back = { type: "putBack", text: "Run the tests", message: "It may have been sent", maybe: true };
  try {
    surfaces.openLaterNeeded = true; // (the place it opens in isn't made yet)
    panes.draft(claude, "Run the tests", "It may have been sent");
    assert.equal(surfaces.opened.length, 0);
    surfaces.ready();
    page().say({ type: "ready" });
    await tick();
    assert.deepEqual(page().of("putBack"), [back]);
    panes.draft(claude, "Run the tests", "It may have been sent");
    assert.deepEqual(page().of("putBack"), [back, back], "its page there already");
    assert.deepEqual(page().of("result").filter((m) => m.kind === "draft"), []);
    assert.equal(surfaces.opened.length, 1);
  } finally {
    panes.dispose();
  }
});

// In the app a chat opens in the chat area: what's promised in its reply box is in its tile's, a Claude chat's and
// another agent's, before its page is ready and with the tile open; a chat that went on under a new id: its own box
test("a draft is in the reply box of the tile the app opens the chat in", async () => {
  const agents = new FakeAgents();
  const { surfaces, panes, state, fake } = tileSetup();
  fake.set("chatOpensIn", "full");
  panes.agents = () => agents.host;
  const claude = chatRefOf(state.status!.groups.flatMap((g) => g.sessions).find((s) => s.state !== "waiting")!);
  const drafts = () => surfaces.opened.at(-1)!.of("result").filter((m) => m.kind === "draft").map((m) => m.message);
  try {
    for (const [n, chat] of [claude, agentRef(agents)].entries()) {
      panes.draft(chat, "Run the tests");
      assert.deepEqual([surfaces.opened.length, surfaces.opened.at(-1)!.page.tile], [n + 1, true]);
      surfaces.opened.at(-1)!.say({ type: "ready" });
      await tick();
      panes.draft(chat, "Then commit");
      assert.deepEqual([surfaces.opened.length, drafts()], [n + 1, ["Run the tests", "Then commit"]]);
    }
    const NEW = "66666666-7777-4888-9999-000000000000";
    state.status!.moved = { old: NEW };
    const old = { ...claude, key: "k", sessionId: "old", chatId: "old", name: "Moved" };
    panes.open({ ...old, sessionId: NEW, chatId: NEW });
    surfaces.opened.at(-1)!.say({ type: "ready" });
    panes.draft(old, "Go on");
    assert.deepEqual([surfaces.opened.length, drafts()], [3, ["Go on"]]);
  } finally {
    panes.dispose();
  }
});

// Your pictures to an agent: refused before any is read when the agent takes none, one is gone or too big, or all of
// them together are
test("an agent's chat: a picture gone, too big, too many together, or to an agent that takes none: refused, nothing sent", async () => {
  const agents = new FakeAgents({ offers: offersWith({ image: true }) });
  const { fake, panes } = setup();
  const cache = fs.mkdtempSync(path.join(os.tmpdir(), "talpy-den-agent-pictures-"));
  fake.environment.variables.XDG_CACHE_HOME = cache;
  const dir = picturesDir(fake.environment.variables);
  fs.mkdirSync(dir, { recursive: true });
  const sized = (name: string, mb: number) => {
    const file = path.join(dir, name);
    fs.writeFileSync(file, "");
    fs.truncateSync(file, mb * 2 ** 20);   // (sparse: nothing written)
    return `[Image: ${file}]`;
  };
  panes.agents = () => agents.host;
  try {
    const send = (text: string) => panes.send(agentRef(agents), text, "auto", false);
    assert.deepEqual(await send(`Look [Image: ${path.join(dir, "gone.png")}]`), { ok: false, message: "That picture isn't there anymore: gone.png" });
    fs.writeFileSync(path.join(cache, "mine"), "mine");
    fs.symlinkSync(path.join(cache, "mine"), path.join(dir, "link.png"));
    assert.deepEqual(await send(`Look [Image: ${path.join(dir, "link.png")}]`), { ok: false, message: "That picture isn't there anymore: link.png" },
                     "(a link another program put there may lead to any file of yours)");
    assert.deepEqual(await send(`Look ${sized("big.png", 21)}`), { ok: false, message: "That picture is too big (over 20 MB)." });
    assert.deepEqual(await send(`Look ${sized("a.png", 15)} ${sized("b.png", 15)} ${sized("c.png", 15)}`),
                     { ok: false, message: "Those pictures are too big together (over 40 MB)." });
    const blind = new FakeAgents();
    const other = setup();
    other.fake.environment.variables.XDG_CACHE_HOME = cache;
    other.panes.agents = () => blind.host;
    assert.deepEqual(await other.panes.send(agentRef(blind), `Look ${sized("d.png", 1)}`, "auto", false), { ok: false, message: "Gemini CLI doesn't take pictures." });
    other.panes.dispose();
    assert.deepEqual(agents.asked, []);
    assert.deepEqual(blind.asked, []);
  } finally {
    panes.dispose();
    fs.rmSync(cache, { recursive: true, force: true });
  }
});

// A held reply its agent didn't take: one line in the journal, never what it said
test("an agent's chat: a held reply its agent didn't take is said in the journal", async () => {
  const agents = new FakeAgents();
  const { panes } = setup();
  const journal: string[] = [];
  panes.journal = (m) => void journal.push(m);
  panes.agents = () => agents.host;
  agents.sendAnswer = { ok: false, queued: false, message: "Allow this command first" };
  panes.sendHeld(agentRef(agents), "Secret plans", "auto", Date.now() + 60_000);
  await panes.dispose("cut off");
  assert.deepEqual(journal, ["A held reply couldn't be sent: its agent didn't take it"]);
});

// The models its settings' menu puts on top: those starred and those its chats used last, the same ones New Chat has. A
// model server's go by its own names there, and with its provider's before them in its chats
test("a chat's page has its agent's starred models and those used last; one starred or picked there is New Chat's too", async () => {
  const id = "a".repeat(64);
  for (const [agent, key, own] of [["acp:gemini", "gemini", (m: string) => m], [`acp:server-${id}`, `server-${id}`, (m: string) => `talpy-${id}/${m}`]] as const) {
    const agents = new FakeAgents({ agent });
    agents.state.config = [{ id: "model", name: "Model", category: "model", type: "select", value: own("flash"), options: ["flash", "pro", "ultra"].map((m) => ({ value: own(m), name: m })) }];
    const { surfaces, panes, fake } = setup();
    fake.values.set("starredModels", { [key]: ["pro"], "claude-code": ["opus"] });
    panes.agents = () => agents.host;
    try {
      panes.open(agentRef(agents));
      const page = surfaces.opened[0];
      page.say({ type: "ready" });
      const models = () => page.of("chat").at(-1)?.chat.models;
      await until(() => !!models(), 2000);
      assert.deepEqual(models(), { starred: [own("pro")], recent: [] });
      page.say({ type: "setOption", id: "model", value: own("ultra"), seq: 1, model: true });
      await until(() => models()!.recent.length > 0, 2000);
      assert.deepEqual([models()!.recent, modelsUsed(fake, key)], [[own("ultra")], ["ultra"]]);
      page.say({ type: "starModel", model: own("flash"), on: true });
      page.say({ type: "starModel", model: own("pro"), on: false });
      page.say({ type: "starModel", model: 5, on: true } as never);
      await until(() => models()!.starred.join() === own("flash"), 2000);
      assert.deepEqual(fake.values.get("starredModels"), { [key]: ["flash"], "claude-code": ["opus"] });
    } finally {
      panes.dispose();
    }
  }
});

// A setting from the page: an agent's through its driver; a Claude chat has none (its /model and /effort), said
test("setOption: an agent's setting through its driver; a Claude chat's refused, saying how", async () => {
  const agents = new FakeAgents();
  agents.state.config = [{ id: "model_id", name: "Model", category: "model", type: "select", value: "flash", options: [{ value: "flash", name: "Flash" }, { value: "pro", name: "Pro" }] }];
  const { surfaces, panes, state: demo, backend } = setup();
  const asked: string[][] = [];
  const pane = (backend as unknown as { pane: (args: string[]) => Promise<unknown> }).pane;
  (backend as unknown as { pane: unknown }).pane = (args: string[]) => (asked.push(args), pane(args));
  panes.agents = () => agents.host;
  try {
    panes.open(agentRef(agents));
    panes.open(chatRefOf(demo.status!.groups[0].sessions[0]));
    const [agentPage, claudePage] = surfaces.opened;
    for (const p of [agentPage, claudePage]) p.say({ type: "ready" });
    agentPage.say({ type: "setOption", id: "model_id", value: "pro", seq: 7 });
    claudePage.say({ type: "setOption", id: "model", value: "opus" });
    await until(() => agentPage.of("result").length > 0 && claudePage.of("result").length > 0, 2000);
    assert.deepEqual(agents.asked, [["setConfig", agents.key, "model_id", "pro"]]);
    // (the pick it answers, by the page's number for it: each of its settings picked has its own)
    assert.deepEqual(agentPage.of("result").map((r) => [r.kind, r.ok, r.message, r.id]), [["options", true, "", 7]]);
    assert.deepEqual(claudePage.of("result").map((r) => [r.kind, r.ok, r.message]),
                     [["options", false, "A Claude Code chat's model and effort are set with /model and /effort."]]);
    assert.ok(asked.every((a) => a[0] !== "--set-options"));
  } finally {
    panes.dispose();
  }
});

// A new chat's pane of another agent's account (none is offered: an agent's chat starts from New Chat) never runs
// pane.py --start; "pick" on a Claude chat is refused before pane.py is asked
test("an agent's new chat pane never starts a Claude chat; a pick on a Claude chat's prompt is refused here", async () => {
  const { surfaces, panes, state: demo, backend } = setup();
  const asked: string[][] = [];
  (backend as unknown as { pane: unknown }).pane = async (args: string[]) => (asked.push(args), { ok: true, items: [], more: false, stamp: "s1" });
  panes.agents = () => new FakeAgents().host;
  try {
    panes.openNew({ ...demo.status!.groups[0], chatProfile: "acp:gemini" }, { path: "/w/app", short: "~/app" });
    const page = surfaces.opened[0];
    page.say({ type: "ready" });
    page.say({ type: "send", text: "Hello", how: "auto", afterTurn: false, id: 1 });
    await until(() => page.of("result").some((r) => r.kind === "send"), 2000);
    assert.deepEqual(page.of("result").filter((r) => r.kind === "send").map((r) => [r.ok, r.message]), [[false, "Start a chat with another agent from New Chat."]]);
    const waiting = demo.status!.groups[0].sessions.find((s) => s.state === "waiting" && s.permission)!;
    assert.deepEqual(await panes.answer(chatRefOf(waiting), "pick", shownAsk(waiting.permission!), "", { [ACP_OPTION]: ["yes"] }),
                     { ok: false, message: "That isn't one of this prompt's choices." });
    assert.ok(asked.every((a) => a[0] !== "--start" && !a.includes("--decision")), JSON.stringify(asked));
  } finally {
    panes.dispose();
  }
});

// A Claude chat's read looks at its own row's state for a turn's start and end (a read then), never at a claude-acp
// chat's of the same id
test("a Claude chat's read follows its own row's state, not a claude-acp chat's of its id", () => {
  const demo = demoState(NOW);
  const groups = demo.status!.groups;
  const claude = groups[0].sessions.find((s) => s.state !== "waiting")!;
  const id = claude.chatId || claude.sessionId;
  const agent = { ...claude, key: `acp||acp:claude-acp|${id}`, profileDir: "acp:claude-acp", entrypoint: "acp", state: "waiting" as const };
  const state = { ...demo, status: { ...demo.status!, groups: [{ ...groups[0], id: "acp:claude-acp", sessions: [agent], recent: [], starred: [] }, ...groups] } };
  const read = new ChatRead("", id, {
    backend: { pane: async () => ({ ok: true }) } as never, suggest: () => false, configDirArgs: () => [],
    dash: { state: () => state, onState: () => ({ dispose() {} }), liveHook: false } as never,
  });
  try {
    assert.equal((read as unknown as { stateNow(): string }).stateNow(), claude.state);
  } finally {
    read.dispose();
  }
});

// A read that failed (an SSH host that didn't answer for a moment): its error goes with the next read that goes well,
// even one that says nothing changed; a place that opens meanwhile gets the conversation too, not the error alone; and
// what the chat did meanwhile is asked for till it's answered
test("a read's error goes with the next good one; a place opened meanwhile gets the conversation too", async () => {
  const good = { ok: true, items: [{ key: "a", kind: "you", at: NOW, text: "hi" }], more: false, stamp: "1:10", away: null };
  let down = false;
  const asked: string[][] = [];
  const read = new ChatRead("lab", "c-1", {
    backend: { pane: async (args: string[]) => (asked.push(args), down ? { ok: false, message: "Connection timed out" }
      : args.includes("--if-changed") ? { ok: true, unchanged: true } : good) } as never,
    dash: { state: () => demoState(NOW), onState: () => ({ dispose() {} }), liveHook: false } as never, suggest: () => false, configDirArgs: () => [],
  });
  const place = (to: string[]) => ({ reading: true, visible: true, startedAt: 0, profileDir: ".claude", away: () => {},
                                     show: (r: Record<string, any>) => void to.push(r.ok ? `${r.items.length} item` : r.message) });
  const first: string[] = [], second: string[] = [], third: string[] = [];
  try {
    down = true;
    read.join(place(first));
    await tick();
    down = false;
    await read.load();
    assert.deepEqual(first, ["Connection timed out", "1 item"]);
    assert.deepEqual(asked.map((a) => a.includes("--away")), [true, true], "what it did meanwhile: asked again after a failure");
    down = true;
    await read.load();
    read.join(place(second));
    assert.deepEqual([first.slice(2), second], [["Connection timed out"], ["1 item", "Connection timed out"]]);
    down = false;
    await read.load();
    await read.load();
    read.join(place(third));
    assert.deepEqual([first.slice(3), second.slice(2), third], [["1 item"], ["1 item"], ["1 item"]], "its error gone, though nothing changed; said once");
  } finally {
    read.dispose();
  }
});

test("the ⚙ line of a new chat: what you pick is kept for the next one, but never a mode that asks nothing", async () => {
  const { fake, surfaces, panes, state } = setup();
  for (const [key, value] of [["newChatEffort", ""], ["newChatMode", "plan"]]) fake.values.set(key, value);
  const kept = () => fake.recorded.updates.splice(0).map((u) => [u.key, u.value]);
  const page = (n: number) => surfaces.opened[n];
  const shown = (n: number) => { const f = (page(n).of("chat").at(-1) as any).chat.fresh; return [f.model, f.effort, f.mode]; };
  const pick = async (n: number, model: string, effort: string, mode: string) => { page(n).say({ type: "chatOptions", model, effort, mode } as never); await tick(); };
  const ready = async (n: number) => { page(n).say({ type: "ready" }); await until(() => page(n).of("chat").length > 0, 2000); };
  try {
    // Bypass permissions picked in New Chat, for that chat alone: another model picked on its line brings it to no other
    panes.openNew(state.status!.groups[0], { path: "/home/alice/app", short: "~/app" }, "", undefined, "", { model: "opus", effort: "", mode: "bypassPermissions" });
    await ready(0);
    kept();
    await pick(0, "sonnet", "", "bypassPermissions");
    assert.deepEqual([kept(), shown(0)], [[["newChatModel", "sonnet"]], ["sonnet", "", "bypassPermissions"]]);
    // picked on the line itself: this chat's from then on
    panes.openNew(state.status!.groups[0], { path: "/home/alice/b", short: "~/b" });
    await ready(1);
    kept();
    await pick(1, "sonnet", "", "bypassPermissions");
    assert.deepEqual([kept(), shown(1)], [[], ["sonnet", "", "bypassPermissions"]]);
    await pick(1, "sonnet", "high", "acceptEdits");
    assert.deepEqual([kept(), shown(1)], [[["newChatEffort", "high"], ["newChatMode", "acceptEdits"]], ["sonnet", "high", "acceptEdits"]]);
  } finally {
    panes.dispose();
  }
});
