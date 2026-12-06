// The chat menu (shared/chatMenu.ts): what a chat's ⋯ offers in each state, by its row's facts (chatMenuFacts), in
// the order and with the words the menu draws (chatMenu), for the app and for VS Code; a chat is its id, never its name.

import assert from "node:assert/strict";
import { test } from "node:test";
import { bareMenuFacts, chatMenu, chatMenuFacts, isChatAct, type ChatMenuItem, type ChatMenuView } from "../src/shared/chatMenu";
import { chatRefOf, keptTitle, startText } from "../src/shared/model";
import type { Group, KeptChat, RecentChat, Session, Status } from "../src/shared/types";

const NOW = 1_800_000_000_000;

const row = (p: Partial<Session> = {}): Session => ({
  key: ".claude/c1/live", profileDir: ".claude", sessionId: "c1", chatId: "c1", pid: 100, name: "Fix the parser", cwd: "/w/app", cwdShort: "~/app",
  profile: "personal", kind: "interactive", entrypoint: "cli", state: "idle", reason: "", waitingFor: "", detail: "", since: NOW - 60_000,
  startedAt: NOW - 600_000, context: null, model: null, costUsd: null, agents: null, shared: null, jobId: null, jobSessionId: null, ...p,
});
const recent = (p: Partial<RecentChat> = {}): RecentChat => ({
  key: ".claude/r1/recent", sessionId: "r1", name: "Old chat", cwd: "/w/app", cwdShort: "~/app", lastActive: NOW - 3_600_000, profile: "personal",
  profileDir: ".claude", shared: false, openCommand: "cd /w/app; claude --resume r1", ...p,
});
const account = (id: string, profile: string, five: number | null, p: Partial<Group> = {}): Group => ({
  id, name: id, plan: "Max", title: `${id} · Max`, profiles: [id], profileKeys: [profile], sessions: [], chatProfile: profile, shareProfile: id,
  limits: five === null ? null : { updatedAt: NOW, windows: [{ key: "five_hour", label: "5-hour", pct: five, resetsAt: NOW + 3_600_000, reset: false }] },
  projects: [], sharedHere: [], recent: [], ...p,
}) as Group;
const personal = account("personal", ".claude", 40);
const work = account("work", ".claude-work", 10);

// The view a menu is reckoned from: this computer's status (its accounts, whether they share, what's queued and kept,
// the colours), no SSH host, chats reopening in a terminal
const view = (status: Partial<Status> = {}): ChatMenuView => ({
  status: { ok: true, generatedAt: NOW, overall: "idle", counts: { waiting: 0, working: 0, idle: 0, done: 0, limit: 0 }, groups: [personal],
            dismissed: 0, canShare: false, errors: [], cli: { installed: true }, ...status } as Status,
  hosts: [],
  settings: { showPet: true, chatPets: 3, recentChats: 5, reopenIn: "terminal", clickOpensPane: true },
  claudeCode: { available: false, profileKey: null },
  now: NOW,
});

const ids = (groups: ChatMenuItem[][]) => groups.map((g) => g.map((i) => i.id));
const item = (groups: ChatMenuItem[][], id: ChatMenuItem["id"]) => groups.flat().find((i) => i.id === id);
const labels = (groups: ChatMenuItem[][]) => groups.flat().filter((i) => i.id !== "color").map((i) => i.label);
const limit = (resetsAt: number) => ({ kind: "limit" as const, window: "five_hour", text: "You've hit your session limit", at: NOW - 60_000, resetsAt });

test("a working chat: Stop and Keep going after limits in the menu", () => {
  const s = row({ state: "working" });
  const menu = chatMenu(chatMenuFacts({ session: s }, personal, undefined, view()), "row", "app", NOW);
  assert.deepEqual(item(menu, "stop")?.label, "Interrupt or stop this chat…");
  assert.deepEqual(item(menu, "stop")?.act, { act: "stop" });
  const keep = item(menu, "keepGoing");
  assert.deepEqual([keep?.label, keep?.toggle, keep?.on, keep?.act], ["Keep going after limits", true, false, { act: "keepGoing", on: true }]);
  // the palette first (VS Code's eight colours, then Reset to default), the switches, where it opens, the rest
  assert.deepEqual(menu[0].map((i) => i.label), ["Black", "Red", "Green", "Yellow", "Blue", "Magenta", "Cyan", "White", "Reset to default"]);
  assert.deepEqual(ids(menu).slice(1), [["star", "keepGoing", "notify"], ["full", "tile", "window", "place"], ["rename"], ["stop"]]);
  assert.equal(item(menu, "place")?.label, "Switch to the terminal running this chat");
  // one that keeps going: its switch is on, and a click switches it off
  const kept = view({ keep: [{ chat: "c1", profile: ".claude", name: "Fix the parser", since: NOW, wentOnAt: null, tries: 0, note: "", error: "" }] });
  const on = item(chatMenu(chatMenuFacts({ session: s }, personal, undefined, kept), "row", "app", NOW), "keepGoing");
  assert.deepEqual([on?.on, on?.act], [true, { act: "keepGoing", on: false }]);
  // an idle chat in a terminal can be stopped, from its menu only
  const idle = chatMenuFacts({ session: row() }, personal, undefined, view());
  assert.deepEqual([idle.stop, idle.working, idle.keep], ["Stop this chat…", false, "none"]);
  // a background job with no chat of its own (its id is the job's) can't be renamed; one with its chat can
  const job = (p: Partial<Session>) => chatMenuFacts({ session: row({ kind: "bg", pid: null, state: "done", jobId: "j1", ...p }) }, personal, undefined, view());
  assert.deepEqual([job({ jobSessionId: null }).rename, job({ jobSessionId: "c1" }).rename], [false, true]);
});

test("at a limit with nothing queued: Go on at …, and Keep going after limits off", () => {
  const resets = NOW + 3_600_000;
  const s = row({ pid: null, kind: "chat", state: "done", stopped: limit(resets) });
  const facts = chatMenuFacts({ session: s }, personal, undefined, view());
  assert.deepEqual([facts.goOnAt, facts.keep], [resets + 60_000, "off"]);
  const menu = chatMenu(facts, "row", "app", NOW);
  assert.equal(item(menu, "goOn")?.label, `Go on at ${startText(resets + 60_000, NOW)}`);
  assert.deepEqual(item(menu, "goOn")?.act, { act: "goOn" });
  assert.match(item(menu, "goOn")!.title!, /^Continue once when the limit resets\n/);
  assert.deepEqual([item(menu, "keepGoing")?.on, item(menu, "keepGoing")?.act], [false, { act: "keepGoing", on: true }]);
  // its go-on queued: no Go on at (the row says Goes on at …), and nothing to keep going from
  const queued = view({ queue: [{ id: "q1", host: "", profile: ".claude", account: "personal", folder: "/w/app", folderShort: "~/app", prompt: "", plan: null,
                                   planProfile: null, planTitle: "", startAt: resets + 60_000, createdAt: NOW, error: "", due: false, chat: "c1" }] });
  const later = chatMenuFacts({ session: s }, personal, undefined, queued);
  assert.deepEqual([later.goOnAt, later.keep], [null, "none"]);
  // a recent chat at a limit: the same
  const line = chatMenuFacts({ recent: recent({ stopped: limit(resets) }) }, personal, undefined, view());
  assert.deepEqual([line.goOnAt, line.keep], [resets + 60_000, "off"]);
});

test("a finished chat with two accounts: one item, Share or move to another account…", () => {
  // (Share… and Move to another account… were two items, and both moved it: one list now)
  const shares = view({ groups: [personal, work], canShare: true });
  const s = row({ pid: null, kind: "chat", state: "done" });
  const facts = chatMenuFacts({ session: s }, personal, undefined, shares);
  assert.deepEqual([facts.share, facts.moveAccount, facts.remove, facts.hide], [true, true, true, true]);
  const menu = chatMenu(facts, "row", "app", NOW);
  assert.deepEqual(ids(menu).slice(1), [["star", "notify"], ["full", "tile", "window", "place"], ["rename", "moveAccount"], ["hide", "delete"]]);
  assert.deepEqual(labels(menu).slice(-4), ["Rename…", "Share or move to another account…", "Hide this chat", "Delete this chat…"], "its words");
  assert.deepEqual(item(menu, "moveAccount")!.act, { act: "moveAccount" });
  assert.equal(item(menu, "moveAccount")!.title!, "Reopens the chat on another account, or shares it with all accounts");
  // running, idle in its terminal: Move alone (a chat Claude has open isn't shared or kept on one), Claude quitting first
  const idle = chatMenu(chatMenuFacts({ session: row({}) }, personal, undefined, shares), "row", "app", NOW);
  assert.equal(item(idle, "moveAccount")!.label, "Move to another account…");
  assert.equal(item(idle, "moveAccount")!.title!, "Quits Claude here and reopens the chat on another account");
  // an SSH host's background chat: stopped first; with Remote Control on, that goes off first
  const lab = { ...shares, hosts: [{ name: "lab", result: shares.status }] } as unknown as ChatMenuView;
  const bg = chatMenu(chatMenuFacts({ session: row({ kind: "bg" }) }, personal, "lab", lab), "row", "app", NOW);
  assert.equal(item(bg, "moveAccount")?.title, "Stops the chat and reopens it on another account");
  const rc = chatMenu(chatMenuFacts({ session: row({ kind: "bg", remoteSwitch: true, remoteControl: "https://claude.ai/code/session_1" }) }, personal, "lab", lab), "row", "app", NOW);
  assert.equal(item(rc, "moveAccount")?.title, "Stops the chat and reopens it on another account\nTurns off Remote Control first");
  // one account: neither
  const alone = chatMenuFacts({ session: s }, personal, undefined, view({ canShare: true }));
  assert.deepEqual([alone.share, alone.moveAccount], [false, false]);
  // a recent chat with two accounts: both too
  const line = chatMenuFacts({ recent: recent() }, personal, undefined, shares);
  assert.deepEqual([line.share, line.moveAccount, line.remove, line.hide, line.stop], [true, true, true, false, null]);
});

test("Move to another account isn't offered for a waiting chat, nor one in a Claude Code panel: greyed, with why", () => {
  const shares = view({ groups: [personal, work], canShare: true });
  const facts = (p: Partial<Session>) => chatMenuFacts({ session: row(p) }, personal, undefined, shares);
  const can = (p: Partial<Session>) => facts(p).moveAccount;
  assert.equal(can({}), true, "idle in its terminal: Claude there quits first");
  assert.equal(can({ state: "waiting" }), false, "it waits for you");
  assert.equal(can({ state: "working" }), false, "it's at work");
  assert.equal(can({ entrypoint: "claude-vscode" }), false, "in a Claude Code panel");
  assert.equal(can({ sessionId: "s2" }), false, "its session goes on another chat");
  assert.equal(can({ pid: null, kind: "chat", state: "done" }), true, "no process");
  // the item stays, greyed, its tooltip why
  const greyed = (p: Partial<Session>) => {
    const it = item(chatMenu(facts(p), "row", "app", NOW), "moveAccount");
    return it && [it.label, it.disabled, it.title, it.act];
  };
  assert.deepEqual(greyed({ state: "working" }), ["Move to another account…", true, "Available when the chat is idle", undefined]);
  assert.deepEqual(greyed({ state: "waiting" }), ["Move to another account…", true, "Available after you answer the chat", undefined]);
  assert.deepEqual(greyed({ entrypoint: "claude-vscode" }), ["Move to another account…", true, "Close its Claude Code tab first", undefined]);
  assert.equal(greyed({})?.[1], undefined, "idle: it can move");
  assert.deepEqual([facts({}).moveWhy, facts({ pid: null, kind: "chat", state: "done" }).moveWhy], [null, null]);
  // one account: not there at all
  assert.equal(item(chatMenu(chatMenuFacts({ session: row({ state: "working" }) }, personal, undefined, view({ canShare: true })), "row", "app", NOW), "moveAccount"), undefined);
});

test("Remote Control is shown disabled with why while it can't switch", () => {
  const s = row({ kind: "bg", remoteSwitch: true, remoteControl: null, state: "waiting", waitingFor: "permission prompt" });
  const facts = chatMenuFacts({ session: s }, personal, undefined, view());
  assert.deepEqual([facts.remote, facts.remoteCan], ["off", false]);
  const rc = item(chatMenu(facts, "row", "app", NOW), "remoteControl");
  assert.deepEqual([rc?.label, rc?.disabled, rc?.act], ["Turn on Remote Control", true, { act: "remoteControl", on: true }]);
  assert.match(rc!.title!, /Once its prompt is answered: Claude's dialog takes every key till then\.$/);
  const on = chatMenuFacts({ session: { ...s, state: "working", waitingFor: "", remoteControl: "https://claude.ai/code/session_1" } }, personal, undefined, view());
  const off = item(chatMenu(on, "row", "app", NOW), "remoteControl");
  assert.deepEqual([off?.label, off?.disabled, off?.act], ["Turn off Remote Control", false, { act: "remoteControl", on: false }]);
  // none for a chat Talpy Den can't switch
  assert.equal(chatMenuFacts({ session: row() }, personal, undefined, view()).remote, null);
});

test("VS Code: Open in Talpy Chat in place of Open in its own window", () => {
  const facts = chatMenuFacts({ session: row() }, personal, undefined, view());
  const app = item(chatMenu(facts, "row", "app", NOW), "window");
  const vscode = item(chatMenu(facts, "row", "vscode", NOW), "window");
  assert.deepEqual([app?.label, app?.act], ["Open in its own window", { act: "window" }]);
  assert.deepEqual([vscode?.label, vscode?.act], ["Open in Talpy Chat", { act: "window" }]);
  assert.deepEqual(labels(chatMenu(facts, "row", "app", NOW)).filter((l) => !["Open in its own window", "Open in the chat area", "Open side by side"].includes(l)),
                   labels(chatMenu(facts, "row", "vscode", NOW)).filter((l) => l !== "Open in Talpy Chat"), "the rest the same (the chat area: the app's)");
});

// Open in Editor Tab: VS Code's, while its chats open in Talpy Chat's side bar view (the view's settings say so: chatTabs,
// from the window's place), on a row and a card, after Open in Talpy Chat; not in Talpy Chat's own header (its view's
// title bar has it), nor in the app, nor with chats in tabs already
test("Open in Editor Tab: VS Code's, with Talpy Chat in the side bar, after Open in Talpy Chat", () => {
  const tabs = view();
  tabs.settings = { ...tabs.settings, chatTabs: true };
  const facts = chatMenuFacts({ session: row() }, personal, undefined, tabs);
  assert.equal(facts.tab, true);
  const tab = item(chatMenu(facts, "row", "vscode", NOW), "tab");
  assert.deepEqual([tab?.label, tab?.act], ["Open in Editor Tab", { act: "tab" }]);
  assert.match(tab!.title!, /^Open in Editor Tab\n/);
  const opens = ids(chatMenu(facts, "row", "vscode", NOW)).find((g) => g.includes("tab"));
  assert.deepEqual(opens?.slice(0, 2), ["window", "tab"]);
  const has = (f: typeof facts, where: "row" | "card" | "header", client: "app" | "vscode") => !!item(chatMenu(f, where, client, NOW), "tab");
  assert.deepEqual([has(facts, "row", "vscode"), has(facts, "card", "vscode"), has(facts, "header", "vscode"), has(facts, "row", "app")],
                   [true, true, false, false]);
  // chats in tabs already (talpyDen.chatPlace tab, or no side bar): none
  const none = chatMenuFacts({ session: row() }, personal, undefined, view());
  assert.deepEqual([none.tab, has(none, "row", "vscode")], [false, false]);
  // a recent chat's line too
  assert.equal(item(chatMenu(chatMenuFacts({ recent: recent() }, personal, undefined, tabs), "row", "vscode", NOW), "tab")?.label, "Open in Editor Tab");
  assert.equal(isChatAct({ act: "tab" }), true);
});

// Add to the chat area (Task 19c): the app's only (VS Code has no chat area), first among where it opens, everywhere
// but a tile's own frame and its card's row (Task 21: it's there already); a new chat has none, as it has no menu
test("Open in the chat area, Open side by side: the app's, first where it opens, not in a tile's own menu", () => {
  const facts = chatMenuFacts({ session: row() }, personal, undefined, view());
  const full = item(chatMenu(facts, "row", "app", NOW), "full");
  const tile = item(chatMenu(facts, "row", "app", NOW), "tile");
  assert.deepEqual([full?.label, full?.act, tile?.label, tile?.act], ["Open in the chat area", { act: "full" }, "Open side by side", { act: "tile" }]);
  assert.match(full!.title!, /^Open in the chat area\n.*in place of the chat you were in last there/);
  assert.match(tile!.title!, /^Open side by side\n.*beside the chats already there/);
  for (const id of ["full", "tile"] as const) {
    const has = (where: "row" | "card" | "tile" | "header", client: "app" | "vscode") => !!item(chatMenu(facts, where, client, NOW), id);
    assert.deepEqual([has("row", "app"), has("card", "app"), has("header", "app"), has("tile", "app")], [true, false, true, false], id);
    assert.deepEqual([has("row", "vscode"), has("card", "vscode"), has("header", "vscode"), has("tile", "vscode")], [false, false, false, false], id);
  }
  assert.deepEqual(ids(chatMenu(facts, "header", "app", NOW))[2], ["full", "tile", "place"], "a chat window's header: they, then where it runs");
  // a recent chat's line too
  assert.equal(item(chatMenu(chatMenuFacts({ recent: recent() }, personal, undefined, view()), "row", "app", NOW), "full")?.label, "Open in the chat area");
});

// (2026-12-06, the owner: "doesnt it make sense for user to see that option directly when right clicking? so in case
// they miss it?") Where a click opens a chat (the app's Open chats in) shows in its menu: that item says Click at its
// right, and a row's Click opens in picks it, as Settings does
test("the app's menu says where a click opens the chat, and a row's Click opens in picks it", () => {
  const appView = (chatOpensIn: "full" | "area" | "window", clickOpensPane = true) => {
    const v = view();
    return { ...v, settings: { ...v.settings, chatOpensIn, clickOpensPane } };
  };
  const keyed = (menu: ChatMenuItem[][]) => menu.flat().filter((i) => i.key).map((i) => [i.id, i.key]);
  const facts = (where: "full" | "area" | "window", clicks = true) => chatMenuFacts({ session: row() }, personal, undefined, appView(where, clicks));
  assert.deepEqual(keyed(chatMenu(facts("full"), "row", "app", NOW)), [["full", "Click"]]);
  assert.deepEqual(keyed(chatMenu(facts("area"), "row", "app", NOW)), [["tile", "Click"]]);
  assert.deepEqual(keyed(chatMenu(facts("window"), "row", "app", NOW)), [["window", "Click"]]);
  assert.deepEqual(keyed(chatMenu(facts("full", false), "row", "app", NOW)), [], "a click opens the chat itself: none");
  // Click opens in: on a row (a recent chat's line too), after the places, the three as radios, the one set checked
  const menu = chatMenu(facts("area"), "row", "app", NOW);
  assert.deepEqual(menu.find((g) => g.some((i) => i.id === "full"))!.map((i) => i.id), ["full", "tile", "window", "place", "clickOpensIn"]);
  const sub = item(menu, "clickOpensIn")!;
  assert.equal(sub.label, "Click opens in");
  assert.deepEqual(sub.items!.map((i) => [i.label, i.radio, i.on, i.act]), [
    ["The chat area", true, false, { act: "clickOpens", where: "full" }],
    ["The chat area, side by side", true, true, { act: "clickOpens", where: "area" }],
    ["Its own window", true, false, { act: "clickOpens", where: "window" }],
  ]);
  assert.match(sub.items![0].title!, /Settings: App, Open chats in\.$/);
  const recentFacts = chatMenuFacts({ recent: recent() }, personal, undefined, appView("full"));
  assert.equal(item(chatMenu(recentFacts, "row", "app", NOW), "clickOpensIn")?.items?.[0].on, true);
  for (const where of ["card", "tile", "header"] as const)
    assert.equal(item(chatMenu(facts("full"), where, "app", NOW), "clickOpensIn"), undefined, `not in the ${where}'s menu`);
  assert.equal(item(chatMenu(facts("full", false), "row", "app", NOW), "clickOpensIn"), undefined, "a click opens the chat itself");
  // VS Code: no chat area, nothing of it (its facts say nothing of Open chats in)
  const code = chatMenuFacts({ session: row() }, personal, undefined, view());
  assert.equal(code.click, undefined);
  assert.deepEqual([keyed(chatMenu(code, "row", "vscode", NOW)), item(chatMenu(code, "row", "vscode", NOW), "clickOpensIn")], [[], undefined]);
});

test("the header's menu has no Open in its own window; only the row's and the card's have Delete this chat…", () => {
  const facts = chatMenuFacts({ session: row({ pid: null, kind: "chat", state: "done" }) }, personal, undefined, view());
  const has = (where: "row" | "card" | "tile" | "header", id: ChatMenuItem["id"]) => !!item(chatMenu(facts, where, "app", NOW), id);
  assert.deepEqual([has("row", "window"), has("card", "window"), has("tile", "window"), has("header", "window")], [true, true, true, false]);
  assert.deepEqual([has("row", "delete"), has("card", "delete"), has("tile", "delete"), has("header", "delete")], [true, true, false, false]);
  assert.equal(item(chatMenu(facts, "row", "app", NOW), "delete")?.act, undefined, "the page asks on the row (DeleteAsk)");
});

test("every action the row had is in its menu", () => {
  // the old row's buttons, by the act each is now: Open its window / Open in Talpy Chat, Move to a Claude Code panel…,
  // Star, Keep going, Continue on another account… (Share or move to another account…: moveAccount), Delete, Hide, Remote
  // Control, Stop; its handover line's Continue on … (moveAccount) and Go on at …; a recent line's Reopen (place), Star,
  // Continue on another account… (moveAccount), Delete
  const shares = view({ groups: [personal, work], canShare: true });
  const code = { ...shares, claudeCode: { available: true, profileKey: ".claude" } };
  const at = (s: Session, v: ChatMenuView) => chatMenu(chatMenuFacts({ session: s }, personal, undefined, v), "row", "vscode", NOW).flat().map((i) => i.id);
  const all = new Set<string>([
    ...at(row({ state: "working", kind: "bg", remoteSwitch: true }), shares),
    ...at(row(), code),
    ...at(row({ pid: null, kind: "chat", state: "done" }), shares),
    ...at(row({ pid: null, kind: "chat", state: "done", stopped: limit(NOW + 3_600_000) }), shares),
  ]);
  for (const was of ["window", "place", "moveToClaudeCode", "star", "keepGoing", "delete", "hide", "remoteControl", "stop", "moveAccount", "goOn"])
    assert.ok(all.has(was), was);
  const line = new Set<string>(chatMenu(chatMenuFacts({ recent: recent() }, personal, undefined, shares), "row", "vscode", NOW).flat().map((i) => i.id));
  for (const was of ["place", "star", "moveAccount", "delete"]) assert.ok(line.has(was), `a recent line's ${was}`);
  assert.equal(item(chatMenu(chatMenuFacts({ recent: recent() }, personal, undefined, shares), "row", "app", NOW), "place")?.label,
               "Reopen this chat in a terminal (claude --resume)");
});

test("a fresh chat's menu is empty", () => {
  const ref = { key: "new-1", sessionId: "", chatId: "new-1", profileDir: ".claude", name: "New chat in ~/app" };
  assert.deepEqual(chatMenu({ ...bareMenuFacts(ref, view().status), fresh: true }, "header", "app", NOW), []);
  // a chat no list shows: its colour, star and Notify me, and where it opens
  const bare = chatMenu(bareMenuFacts({ ...ref, chatId: "gone", sessionId: "gone", kind: "chat", openCommand: "claude --resume gone" }, view().status), "header", "app", NOW);
  assert.deepEqual(ids(bare).slice(1), [["star", "notify"], ["full", "tile", "place"]]);
});

test("two chats with one name keep their own colour, star and menu", () => {
  const a = row({ key: ".claude/a/live", sessionId: "a", chatId: "a", starred: true });
  const b = row({ key: ".claude/b/live", sessionId: "b", chatId: "b", state: "working" });
  const marks = view({ marks: [{ chat: "a", color: "red" }, { chat: "b", notify: false }] });
  const fa = chatMenuFacts({ session: a }, personal, undefined, marks);
  const fb = chatMenuFacts({ session: b }, personal, undefined, marks);
  assert.deepEqual([fa.ref.chatId, fa.color, fa.notify, fa.starred, fa.stop], ["a", "red", true, true, "Stop this chat…"]);
  assert.deepEqual([fb.ref.chatId, fb.color, fb.notify, fb.starred, fb.stop], ["b", null, false, false, "Interrupt or stop this chat…"]);
  assert.deepEqual(fa.ref, chatRefOf(a), "by its id: the ref its row's own buttons send");
  const red = chatMenu(fa, "row", "app", NOW)[0];
  assert.deepEqual(red.filter((i) => i.on).map((i) => i.act), [{ act: "color", color: "red" }]);
  assert.deepEqual(chatMenu(fb, "row", "app", NOW)[0].filter((i) => i.on), []);
  // another host's chat of that id is another chat
  const there = chatMenuFacts({ session: a }, personal, "lab", marks);
  assert.deepEqual([there.ref.host, there.color], ["lab", null]);
});

test("Reset to default is always there, as VS Code's; with no colour it does nothing", () => {
  const none = chatMenu(chatMenuFacts({ session: row() }, personal, undefined, view()), "row", "app", NOW)[0].at(-1)!;
  assert.deepEqual([none.label, none.disabled, none.act], ["Reset to default", undefined, undefined]);
  const red = chatMenu(chatMenuFacts({ session: row() }, personal, undefined, view({ marks: [{ chat: "c1", color: "red" }] })), "row", "app", NOW)[0].at(-1)!;
  assert.deepEqual([red.label, red.disabled, red.act], ["Reset to default", undefined, { act: "color", color: null }]);
});

test("Keep going after limits says what the row's switch and Keep going said", () => {
  const title = (s: Session, v = view()) => item(chatMenu(chatMenuFacts({ session: s }, personal, undefined, v), "row", "app", NOW), "keepGoing")?.title;
  // at work: the row's switch, Claude here quitting first then
  assert.equal(title(row({ state: "working" })), "Keep going after limits\nWhen a usage limit stops this chat, it continues in the background a minute after the limit resets, in the same permission mode, until you turn this off. Claude quits in its terminal first; the terminal stays open.");
  // at a limit: the row's Keep going beside Go on at
  const resets = NOW + 3_600_000;
  assert.equal(title(row({ pid: null, kind: "chat", state: "done", stopped: limit(resets) })),
    `Keep going after limits\nContinues the chat in the background at ${startText(resets + 60_000, NOW)}, a minute after the limit resets, and after every later limit, until you turn this off. It continues in the same permission mode.`);
  // on: what keptTitle says, its error or note, and that a go-on queued already stays
  const kept: KeptChat = { chat: "c1", profile: ".claude", name: "Fix the parser", since: NOW, wentOnAt: null, tries: 5, note: "", error: "Gave up after 5 tries: it didn't go on" };
  const on = title(row({ state: "working" }), view({ keep: [kept] }));
  assert.equal(on, keptTitle(kept));
  assert.match(on!, /Gave up after 5 tries/);
  assert.match(on!, /a go-on that's queued already stays/);
});

test("isChatAct takes only the menu's acts, each with what it needs", () => {
  for (const ok of [{ act: "color", color: "red" }, { act: "color", color: null }, { act: "star", on: true }, { act: "keepGoing", on: false },
                    { act: "notify", on: false }, { act: "window" }, { act: "place" }, { act: "goOn" }, { act: "rename" }, { act: "share" },
                    { act: "moveAccount" }, { act: "moveToClaudeCode" }, { act: "remoteControl", on: true }, { act: "stop" }, { act: "hide" }, { act: "tile" }, { act: "full" },
                    { act: "clickOpens", where: "full" }, { act: "clickOpens", where: "area" }, { act: "clickOpens", where: "window" }])
    assert.equal(isChatAct(ok), true, JSON.stringify(ok));
  for (const bad of [null, "star", {}, { act: "color", color: "purple" }, { act: "color" }, { act: "star" }, { act: "notify", on: "off" },
                     { act: "delete" }, { act: "tiles" }, { act: "__proto__" }, { act: "clickOpens" }, { act: "clickOpens", where: "tab" }])
    assert.equal(isChatAct(bad), false, JSON.stringify(bad));
});
