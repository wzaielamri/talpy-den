// The chat menu (shared/chatMenu.ts): what a chat's ⋯ offers in each state, by its row's facts (chatMenuFacts), in
// the order and with the words the menu draws (chatMenu), for the app and for VS Code; a chat is its id, never its name.

import assert from "node:assert/strict";
import { test } from "node:test";
import { ACP_CAPABILITIES } from "../src/agents";
import { bareMenuFacts, chatMenu, chatMenuFacts, isChatAct, type ChatMenuItem, type ChatMenuView } from "../src/shared/chatMenu";
import { chatRefOf, keptTitle, startText } from "../src/shared/model";
import type { ChatRef, Group, KeptChat, RecentChat, Session, Status } from "../src/shared/types";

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
// (an item of the menu or of a submenu: Open In's)
const item = (groups: ChatMenuItem[][], id: ChatMenuItem["id"]) => groups.flat().flatMap((i) => [i, ...(i.items ?? [])]).find((i) => i.id === id);
const labels = (groups: ChatMenuItem[][]) => groups.flat().filter((i) => i.id !== "color").map((i) => i.label);
const limit = (resetsAt: number) => ({ kind: "limit" as const, window: "five_hour", text: "You've hit your session limit", at: NOW - 60_000, resetsAt });

test("a shared chat: Keep Only on its row's account, running or not; none for a fork, or with one account", () => {
  const shared = { with: ["work"] } as unknown as NonNullable<Session["shared"]>;
  const two = view({ canShare: true, groups: [personal, work] });
  const kept = (s: Session, v = two) => item(chatMenu(chatMenuFacts({ session: s }, personal, undefined, v), "row", "app", NOW), "keepOnly");
  assert.deepEqual([kept(row({ shared }))?.label, kept(row({ shared }))?.act], ["Keep Only on personal · Max…", { act: "keepOnly" }]);
  assert.ok(kept(row({ shared, state: "working" })), "at work too");
  assert.deepEqual([kept(row()), kept(row({ shared: { ...shared, forkOf: "s2" } })), kept(row({ shared }), view({ canShare: true }))], [undefined, undefined, undefined]);
});

test("a working chat: Stop and Keep Going After Limits in the menu", () => {
  const s = row({ state: "working" });
  const menu = chatMenu(chatMenuFacts({ session: s }, personal, undefined, view()), "row", "app", NOW);
  assert.deepEqual(item(menu, "stop")?.label, "Interrupt or Stop This Chat…");
  assert.deepEqual(item(menu, "stop")?.act, { act: "stop" });
  const keep = item(menu, "keepGoing");
  assert.deepEqual([keep?.label, keep?.toggle, keep?.on, keep?.act], ["Keep Going After Limits", true, false, { act: "keepGoing", on: true }]);
  // the palette first (the eight colours, then Reset to Default), the switches, where it opens, the rest
  assert.deepEqual(menu[0].map((i) => i.label), ["Red", "Orange", "Yellow", "Green", "Teal", "Blue", "Purple", "Pink", "Reset to Default"]);
  assert.deepEqual(ids(menu).slice(1), [["star", "keepGoing", "notify"], ["openIn"], ["rename", "continueWith"], ["stop"]]);
  assert.deepEqual([item(menu, "terminal")?.label, item(menu, "terminal")?.title], ["Terminal", "Terminal\nSwitch to the terminal running this chat"]);
  // one that keeps going: its switch is on, and a click switches it off
  const kept = view({ keep: [{ chat: "c1", profile: ".claude", name: "Fix the parser", since: NOW, wentOnAt: null, tries: 0, note: "", error: "" }] });
  const on = item(chatMenu(chatMenuFacts({ session: s }, personal, undefined, kept), "row", "app", NOW), "keepGoing");
  assert.deepEqual([on?.on, on?.act], [true, { act: "keepGoing", on: false }]);
  // an idle chat in a terminal can be stopped, from its menu only
  const idle = chatMenuFacts({ session: row() }, personal, undefined, view());
  assert.deepEqual([idle.stop, idle.working, idle.keep], ["Stop This Chat…", false, "none"]);
  // a background job with no chat of its own (its id is the job's) can't be renamed; one with its chat can
  const job = (p: Partial<Session>) => chatMenuFacts({ session: row({ kind: "bg", pid: null, state: "done", jobId: "j1", ...p }) }, personal, undefined, view());
  assert.deepEqual([job({ jobSessionId: null }).rename, job({ jobSessionId: "c1" }).rename], [false, true]);
});

test("at a limit with nothing queued: Go On at …, and Keep Going After Limits off", () => {
  const resets = NOW + 3_600_000;
  const s = row({ pid: null, kind: "chat", state: "done", stopped: limit(resets) });
  const facts = chatMenuFacts({ session: s }, personal, undefined, view());
  assert.deepEqual([facts.goOnAt, facts.keep], [resets + 60_000, "off"]);
  const menu = chatMenu(facts, "row", "app", NOW);
  assert.equal(item(menu, "goOn")?.label, `Go On at ${startText(resets + 60_000, NOW)}`);
  assert.deepEqual(item(menu, "goOn")?.act, { act: "goOn" });
  assert.match(item(menu, "goOn")!.title!, /^Continue Once When the Limit Resets\n/);
  assert.deepEqual([item(menu, "keepGoing")?.on, item(menu, "keepGoing")?.act], [false, { act: "keepGoing", on: true }]);
  // its go-on queued: no Go On at (the row says Goes on at …), and nothing to keep going from
  const queued = view({ queue: [{ id: "q1", host: "", profile: ".claude", account: "personal", folder: "/w/app", folderShort: "~/app", prompt: "", plan: null,
                                   planProfile: null, planTitle: "", startAt: resets + 60_000, createdAt: NOW, error: "", due: false, chat: "c1" }] });
  const later = chatMenuFacts({ session: s }, personal, undefined, queued);
  assert.deepEqual([later.goOnAt, later.keep], [null, "none"]);
  // a recent chat at a limit: the same
  const line = chatMenuFacts({ recent: recent({ stopped: limit(resets) }) }, personal, undefined, view());
  assert.deepEqual([line.goOnAt, line.keep], [resets + 60_000, "off"]);
});

test("a finished chat with two accounts: one item, Share or Move to Another Account…", () => {
  // (Share… and Move to Another Account… were two items, and both moved it: one list now)
  const shares = view({ groups: [personal, work], canShare: true });
  const s = row({ pid: null, kind: "chat", state: "done" });
  const facts = chatMenuFacts({ session: s }, personal, undefined, shares);
  assert.deepEqual([facts.share, facts.moveAccount, facts.remove, facts.hide], [true, true, true, true]);
  const menu = chatMenu(facts, "row", "app", NOW);
  assert.deepEqual(ids(menu).slice(1), [["star", "notify"], ["openIn"], ["rename", "continueWith", "moveAccount"], ["hide", "delete"]]);
  assert.deepEqual(labels(menu).slice(-5), ["Rename…", "Continue With…", "Share or Move to Another Account…", "Hide This Chat", "Delete This Chat…"], "its words");
  assert.deepEqual(item(menu, "moveAccount")!.act, { act: "moveAccount" });
  assert.equal(item(menu, "moveAccount")!.title!, "Reopens the chat on another account, or shares it with all accounts");
  // running, idle in its terminal: Move alone (a chat Claude has open isn't shared or kept on one), Claude quitting first
  const idle = chatMenu(chatMenuFacts({ session: row({}) }, personal, undefined, shares), "row", "app", NOW);
  assert.equal(item(idle, "moveAccount")!.label, "Move to Another Account…");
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

test("Move to Another Account isn't offered for a waiting chat, nor one in a Claude Code panel: greyed, with why", () => {
  const shares = view({ groups: [personal, work], canShare: true });
  const facts = (p: Partial<Session>) => chatMenuFacts({ session: row(p) }, personal, undefined, shares);
  const can = (p: Partial<Session>) => facts(p).moveAccount;
  assert.equal(can({}), true, "idle in its terminal: Claude there quits first");
  assert.equal(can({ state: "waiting" }), false, "it waits for you");
  assert.equal(can({ state: "working" }), false, "it's at work");
  // a background chat whose turn is over: finished, its process still up, or Needs input with nothing asked in a prompt
  assert.equal(can({ kind: "bg", state: "done" }), true, "finished");
  assert.equal(can({ kind: "bg", state: "waiting", detail: "Merge it?" }), true, "its turn ended with something for you");
  assert.equal(can({ kind: "bg", state: "waiting", waitingFor: "permission prompt" }), false, "it asks a permission");
  assert.equal(can({ kind: "bg", state: "waiting", permission: { tool: "Bash" } as unknown as Session["permission"] }), false);
  assert.equal(facts({ kind: "bg", state: "waiting", pid: null }).share, true, "and shared, with no process");
  assert.equal(can({ entrypoint: "claude-vscode" }), false, "in a Claude Code panel");
  assert.equal(can({ sessionId: "s2" }), false, "its session goes on another chat");
  assert.equal(can({ pid: null, kind: "chat", state: "done" }), true, "no process");
  // the item stays, greyed, its tooltip why
  const greyed = (p: Partial<Session>) => {
    const it = item(chatMenu(facts(p), "row", "app", NOW), "moveAccount");
    return it && [it.label, it.disabled, it.title, it.act];
  };
  assert.deepEqual(greyed({ state: "working" }), ["Move to Another Account…", true, "Available when the chat is idle", undefined]);
  assert.deepEqual(greyed({ state: "waiting" }), ["Move to Another Account…", true, "Available after you answer the chat", undefined]);
  assert.deepEqual(greyed({ entrypoint: "claude-vscode" }), ["Move to Another Account…", true, "Close its Claude Code tab first", undefined]);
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
  assert.deepEqual([rc?.label, rc?.disabled, rc?.act], ["Turn On Remote Control", true, { act: "remoteControl", on: true }]);
  assert.match(rc!.title!, /Once its prompt is answered: Claude's dialog takes every key till then\.$/);
  const on = chatMenuFacts({ session: { ...s, state: "working", waitingFor: "", remoteControl: "https://claude.ai/code/session_1" } }, personal, undefined, view());
  const off = item(chatMenu(on, "row", "app", NOW), "remoteControl");
  assert.deepEqual([off?.label, off?.disabled, off?.act], ["Turn Off Remote Control", false, { act: "remoteControl", on: false }]);
  // none for a chat Talpy Den can't switch
  assert.equal(chatMenuFacts({ session: row() }, personal, undefined, view()).remote, null);
});

// A click on a chat, its name or its Talpy, opens Talpy Chat; the other places it can open in, a terminal or Claude
// Code's panel, are one submenu of the ⋯ menu, with a separator within. An
// older VS Code, with tabs only: Open In ▸ Talpy Chat (not in its header, which is it), where it runs, Change Default…
test("VS Code without the side bar's view: Open In ▸ Talpy Chat, where it runs, then Change Default…", () => {
  const facts = chatMenuFacts({ session: row() }, personal, undefined, view());
  const openIn = (where: "row" | "header") => item(chatMenu(facts, where, "vscode", NOW), "openIn")!.items!.map((i) => [i.label, i.act, i.key ?? "", !!i.line]);
  assert.deepEqual(openIn("row"), [
    ["Talpy Chat", { act: "window" }, "Default", false],
    ["Terminal", { act: "terminal" }, "", true],
    ["Change Default…", { act: "defaultSetting" }, "", true],
  ]);
  assert.deepEqual(openIn("header"), [["Terminal", { act: "terminal" }, "", false], ["Change Default…", { act: "defaultSetting" }, "", true]],
                   "Talpy Chat's header: no Talpy Chat, and no line above the first group there is");
  assert.match(item(chatMenu(facts, "row", "vscode", NOW), "defaultSetting")!.title!, /^Change Default…\nOpens Settings at Click Opens: what a click on a chat opens/);
  assert.deepEqual(labels(chatMenu(facts, "row", "app", NOW)), labels(chatMenu(facts, "row", "vscode", NOW)), "the rest the same");
});

// Open In ▸ in VS Code: with Talpy Chat's view in the side bar (the view's settings say where chats open by default:
// chatPlace, from the window's place), Side Bar and Editor Tab, the default marked Default, then Change Default…; on a
// row, a card and Talpy Chat's own header (where it moves the chat); an older VS Code, with tabs only: Open in Talpy Chat
test("VS Code's Open In ▸: Side Bar and Editor Tab, the default one marked, then Change Default…", () => {
  for (const place of ["sideBar", "tab"] as const) {
    const placed = view();
    placed.settings = { ...placed.settings, chatPlace: place };
    const facts = chatMenuFacts({ session: row() }, personal, undefined, placed);
    assert.equal(facts.chatPlace, place);
    for (const where of ["row", "card", "header"] as const) {
      const openIn = item(chatMenu(facts, where, "vscode", NOW), "openIn");
      assert.deepEqual(openIn?.items?.map((i) => [i.label, i.act, i.key ?? "", !!i.line]), [
        ["Side Bar", { act: "sideBar" }, place === "sideBar" ? "Default" : "", false],
        ["Editor Tab", { act: "tab" }, place === "tab" ? "Default" : "", false],
        ["Terminal", { act: "terminal" }, "", true],
        ["Change Default…", { act: "defaultSetting" }, "", true],
      ], `${place}, ${where}`);
      assert.equal(item(chatMenu(facts, where, "vscode", NOW), "window"), undefined, "no Open in Talpy Chat beside it");
    }
    assert.match(item(chatMenu(facts, "row", "vscode", NOW), "openIn")!.items![3].title!, /Settings at Click Opens and Chat Place/);
    // a recent chat's line too
    assert.ok(item(chatMenu(chatMenuFacts({ recent: recent() }, personal, undefined, placed), "row", "vscode", NOW), "openIn"));
  }
  assert.equal(chatMenuFacts({ session: row() }, personal, undefined, view()).chatPlace, null, "an older VS Code's (above)");
  assert.deepEqual([isChatAct({ act: "tab" }), isChatAct({ act: "sideBar" })], [true, true]);
});

// The app's places are one submenu,
// Open In ▸: Chat Area (in place of the chat you were in last), Chat Area, Side by Side, and Its
// own window, the one a chat opens in by default (Open chats in) marked Default, then, a line above it, Change Default…,
// which opens Settings there (so the setting is in one place); then, on its own, where it
// runs. A tile's own menu and its card's (in the chat area already) have
// just Open in Its Own Window; Talpy Chat's header has no Its Own Window (it's in it); VS Code has no chat area
test("the app's Open In: the places, the default one marked Default, then Change Default…", () => {
  const appView = (chatOpensIn: "full" | "area" | "window", clickOpensPane = true) => {
    const v = view();
    return { ...v, settings: { ...v.settings, chatOpensIn, clickOpensPane } };
  };
  const facts = (where: "full" | "area" | "window", clicks = true) => chatMenuFacts({ session: row() }, personal, undefined, appView(where, clicks));
  const menu = chatMenu(facts("area"), "row", "app", NOW);
  const open = item(menu, "openIn")!;
  assert.deepEqual([open.label, open.act, open.title], ["Open In", undefined, undefined], "a submenu, no tooltip over it");
  assert.deepEqual(menu.find((g) => g.includes(open))!.map((i) => i.id), ["openIn"], "where it runs in it too");
  assert.deepEqual(open.items!.map((i) => [i.label, i.act, i.key, i.line]), [
    ["Chat Area", { act: "full" }, undefined, undefined],
    ["Chat Area, Side by Side", { act: "tile" }, "Default", undefined],
    ["Its Own Window", { act: "window" }, undefined, undefined],
    ["Terminal", { act: "terminal" }, undefined, true],
    ["Change Default…", { act: "defaultSetting" }, undefined, true],
  ]);
  assert.match(open.items![0].title!, /^Chat Area\n.*in place of the chat you were in last there/);
  assert.match(open.items![1].title!, /^Chat Area, Side by Side\n.*beside the chats already there/);
  assert.match(open.items![4].title!, /^Change Default…\nOpens Settings at Click opens and Open chats in: what a click on a chat opens/);
  const marked = (where: "full" | "area" | "window", clicks = true) =>
    item(chatMenu(facts(where, clicks), "row", "app", NOW), "openIn")!.items!.filter((i) => i.key).map((i) => [i.id, i.key]);
  assert.deepEqual([marked("full"), marked("window")], [[["full", "Default"]], [["window", "Default"]]]);
  // a click opening the chat itself (an older core's Click opens pane off): where it runs is the default
  assert.deepEqual([marked("full", false), !!item(chatMenu(facts("full", false), "row", "app", NOW), "defaultSetting")], [[["terminal", "Default"]], true]);
  // Talpy Chat's header: the chat area's two, where it runs and Change Default…; a tile's and a card's: Open in its own
  // window and where it runs, items of their own
  assert.deepEqual(item(chatMenu(facts("full"), "header", "app", NOW), "openIn")!.items!.map((i) => i.id), ["full", "tile", "terminal", "defaultSetting"]);
  assert.deepEqual(ids(chatMenu(facts("full"), "header", "app", NOW))[2], ["openIn"]);
  for (const where of ["tile", "card"] as const) {
    const m = chatMenu(facts("full"), where, "app", NOW);
    assert.deepEqual([item(m, "openIn"), item(m, "window")?.label, item(m, "window")?.act], [undefined, "Open in Its Own Window", { act: "window" }], where);
    assert.deepEqual([item(m, "terminal")?.label, item(m, "terminal")?.key], ["Open in a Terminal", undefined], where);
  }
  // a recent chat's line too
  assert.equal(item(chatMenu(chatMenuFacts({ recent: recent() }, personal, undefined, appView("full")), "row", "app", NOW), "full")?.key, "Default");
  // VS Code: no chat area, nothing of it (its facts say nothing of Open chats in)
  const code = chatMenuFacts({ session: row() }, personal, undefined, view());
  assert.equal(code.opensIn, undefined);
  assert.deepEqual(["full", "tile"].map((id) => item(chatMenu(code, "row", "vscode", NOW), id as ChatMenuItem["id"])), [undefined, undefined]);
});

// Open In ▸'s second group: where the chat runs (its one place), or where one that isn't running can reopen (a terminal,
// greyed with why on a machine with no claude command; a Claude Code panel, where Claude Code is); what a click opens
// (Click opens) marked Default; an older core's facts (no go): their place, an item of its own
test("Open In ▸ has where a chat runs, or where it can reopen, and marks what a click opens", () => {
  const code = { ...view(), claudeCode: { available: true, profileKey: ".claude" } };
  const clicking = (v: ChatMenuView, clickOpens: "talpyChat" | "terminal" | "claudeCode") => ({ ...v, settings: { ...v.settings, chatPlace: "sideBar" as const, clickOpens } });
  const second = (s: Session, v: ChatMenuView) =>
    item(chatMenu(chatMenuFacts({ session: s }, personal, undefined, v), "row", "vscode", NOW), "openIn")!.items!.filter((i) => i.act?.act === "terminal" || i.act?.act === "claudeCode")
      .map((i) => [i.label, i.key ?? "", !!i.disabled]);
  const stopped = row({ pid: null, kind: "chat", state: "done" });
  // running: its one place; in a Claude Code panel, that
  assert.deepEqual(second(row(), clicking(code, "talpyChat")), [["Terminal", "", false]]);
  assert.deepEqual(second(row({ entrypoint: "claude-vscode" }), clicking(code, "terminal")), [["Claude Code Panel", "Default", false]], "a click goes where it runs");
  // not running: a terminal and a Claude Code panel, the one Click opens names marked
  assert.deepEqual(second(stopped, clicking(code, "talpyChat")), [["Terminal", "", false], ["Claude Code Panel", "", false]]);
  assert.deepEqual(second(stopped, clicking(code, "claudeCode")), [["Terminal", "", false], ["Claude Code Panel", "Default", false]]);
  assert.deepEqual(second(stopped, clicking(view(), "claudeCode")), [["Terminal", "Default", false]], "no Claude Code here: not there; a click reopens in a terminal");
  // no claude command: Terminal greyed, with why; a click reopens in Claude Code
  const noCli = clicking({ ...code, status: { ...code.status!, cli: { installed: false } } }, "terminal");
  assert.deepEqual(second(stopped, noCli), [["Terminal", "", true], ["Claude Code Panel", "Default", false]]);
  const greyed = item(chatMenu(chatMenuFacts({ session: stopped }, personal, undefined, noCli), "row", "vscode", NOW), "terminal")!;
  assert.match(greyed.title!, /^Terminal\nClaude Code's claude command isn't installed here/);
  // an SSH host's with no command here to reopen it (a chat only its Talpy Chat lists): Terminal greyed, with why
  const hostView = { ...view(), hosts: [{ name: "lab", ok: true, result: { groups: [personal], cli: { installed: true } } }] } as unknown as ChatMenuView;
  const onLab = (openCommand: string | null) =>
    item(chatMenu(chatMenuFacts({ session: row({ pid: null, kind: "chat", state: "idle", openCommand, notRunning: true }) }, personal, "lab", hostView), "row", "vscode", NOW), "terminal")!;
  assert.equal(onLab("ssh -t lab claude --resume c1").disabled ?? false, false);
  assert.equal(onLab(null).disabled, true);
  assert.match(onLab(null).title!, /^Terminal\nThere's no command here to reopen it on lab: find it with Find a Chat\.$/);
  // the header's menu of a chat no list shows: the same
  assert.equal(item(chatMenu(bareMenuFacts({ key: "k", sessionId: "c1", chatId: "c1", name: "x", kind: "chat", pid: null, host: "lab" } as ChatRef, hostView), "header", "vscode", NOW), "terminal")!.disabled, true);
  // Talpy Chat's places aren't the default while a click opens the chat itself
  const places = item(chatMenu(chatMenuFacts({ session: row() }, personal, undefined, clicking(code, "terminal")), "row", "vscode", NOW), "openIn")!.items!;
  assert.deepEqual(places.filter((i) => i.key).map((i) => i.id), ["terminal"]);
  // an older core's facts: their place, an item of its own
  const older = { ...chatMenuFacts({ session: row() }, personal, undefined, view()), go: undefined, clicks: undefined };
  assert.deepEqual(ids(chatMenu(older, "row", "vscode", NOW))[2], ["openIn", "place"]);
  assert.deepEqual([isChatAct({ act: "terminal" }), isChatAct({ act: "claudeCode" })], [true, true]);
});

// Another agent's chat and a background one no terminal shows open in Talpy Chat whatever Click opens says: its place is
// marked Default, and another agent's chat, one no list shows too, has nowhere else
test("Open In ▸ marks Talpy Chat's place on a chat that opens there whatever Click opens says", () => {
  const v = view();
  const terminal = { ...v, settings: { ...v.settings, clickOpens: "terminal" as const, clickOpensPane: false, chatOpensIn: "area" as const } };
  const inTab = { ...v, settings: { ...v.settings, clickOpens: "terminal" as const, clickOpensPane: false, chatPlace: "sideBar" as const } };
  const codex = account("Codex", "acp:codex-acp", null, { agent: "acp:codex-acp", agentName: "Codex" });
  const theirs = row({ profileDir: "acp:codex-acp", agent: "acp:codex-acp", agentName: "Codex", pid: null, entrypoint: "acp", kind: "chat" });
  const opens = (f: ReturnType<typeof chatMenuFacts>, client: "app" | "vscode") => item(chatMenu(f, "row", client, NOW), "openIn")!.items!.map((i) => i.id + (i.key ? "*" : ""));
  const both = (of: (view: ChatMenuView) => ReturnType<typeof chatMenuFacts>) => [opens(of(terminal), "app"), opens(of(inTab), "vscode")];
  assert.deepEqual(both((at) => chatMenuFacts({ session: row({ kind: "bg", attached: null }) }, personal, undefined, at)),
                   [["full", "tile*", "window", "terminal", "defaultSetting"], ["sideBar*", "tab", "terminal", "defaultSetting"]]);
  const alone = [["full", "tile*", "window", "defaultSetting"], ["sideBar*", "tab", "defaultSetting"]];
  assert.deepEqual(both((at) => chatMenuFacts({ session: theirs }, codex, undefined, at)), alone);
  assert.deepEqual(both((at) => chatMenuFacts({ recent: recent({ profileDir: "acp:codex-acp", openCommand: null }) }, codex, undefined, at)), alone);
  assert.deepEqual(both((at) => bareMenuFacts({ key: "k", sessionId: "s1", chatId: "s1", profileDir: "acp:codex-acp", name: "x", kind: "chat" } as ChatRef, at)), alone);
});

test("the header's menu has no Its Own Window; only the row's and the card's have Delete This Chat…", () => {
  const facts = chatMenuFacts({ session: row({ pid: null, kind: "chat", state: "done" }) }, personal, undefined, view());
  const has = (where: "row" | "card" | "tile" | "header", id: ChatMenuItem["id"]) => !!item(chatMenu(facts, where, "app", NOW), id);
  assert.deepEqual([has("row", "window"), has("card", "window"), has("tile", "window"), has("header", "window")], [true, true, true, false]);
  assert.deepEqual([has("row", "delete"), has("card", "delete"), has("tile", "delete"), has("header", "delete")], [true, true, false, false]);
  assert.equal(item(chatMenu(facts, "row", "app", NOW), "delete")?.act, undefined, "the page asks on the row (DeleteAsk)");
});

test("every action the row had is in its menu", () => {
  // the old row's buttons, by the act each is now: Open its window / Open in Talpy Chat, Move to a Claude Code Panel…,
  // Star, Keep going, Continue on another account… (Share or Move to Another Account…: moveAccount), Delete, Hide, Remote
  // Control, Stop; its handover line's Continue on … (moveAccount) and Go On at …; a recent line's Reopen (place), Star,
  // Continue on another account… (moveAccount), Delete
  const shares = view({ groups: [personal, work], canShare: true });
  const code = { ...shares, claudeCode: { available: true, profileKey: ".claude" } };
  const every = (groups: ChatMenuItem[][]) => groups.flat().flatMap((i) => [i, ...(i.items ?? [])]).map((i) => i.id);
  const at = (s: Session, v: ChatMenuView) => every(chatMenu(chatMenuFacts({ session: s }, personal, undefined, v), "row", "vscode", NOW));
  const all = new Set<string>([
    ...at(row({ state: "working", kind: "bg", remoteSwitch: true }), shares),
    ...at(row(), code),
    ...at(row({ pid: null, kind: "chat", state: "done" }), shares),
    ...at(row({ pid: null, kind: "chat", state: "done", stopped: limit(NOW + 3_600_000) }), shares),
  ]);
  // (Open its window / Reopen: Open In ▸ Terminal)
  for (const was of ["window", "terminal", "moveToClaudeCode", "star", "keepGoing", "delete", "hide", "remoteControl", "stop", "moveAccount", "goOn"])
    assert.ok(all.has(was), was);
  const line = new Set<string>(every(chatMenu(chatMenuFacts({ recent: recent() }, personal, undefined, shares), "row", "vscode", NOW)));
  for (const was of ["terminal", "star", "moveAccount", "delete"]) assert.ok(line.has(was), `a recent line's ${was}`);
  assert.equal(item(chatMenu(chatMenuFacts({ recent: recent() }, personal, undefined, shares), "row", "app", NOW), "terminal")?.title,
               "Terminal\nReopen this chat in a terminal (claude --resume)");
});

test("a fresh chat's menu is empty", () => {
  const ref = { key: "new-1", sessionId: "", chatId: "new-1", profileDir: ".claude", name: "New chat in ~/app" };
  assert.deepEqual(chatMenu({ ...bareMenuFacts(ref, view()), fresh: true }, "header", "app", NOW), []);
  // a chat no list shows: its colour, star and Notify me, and where it opens, what a click opens marked Default as on
  // its row; its machine's claude command and Claude Code as they are
  const gone = { ...ref, chatId: "gone", sessionId: "gone", kind: "chat", openCommand: "claude --resume gone" } as ChatRef;
  const settled = (v: ChatMenuView, s: Partial<ChatMenuView["settings"]>) => ({ ...v, settings: { ...v.settings, ...s } });
  const bare = chatMenu(bareMenuFacts(gone, settled(view(), { chatOpensIn: "full" })), "header", "app", NOW);
  assert.deepEqual(ids(bare).slice(1), [["star", "notify"], ["openIn"]]);
  assert.deepEqual(item(bare, "openIn")!.items!.map((i) => [i.id, i.key ?? ""]), [["full", "Default"], ["tile", ""], ["terminal", ""], ["defaultSetting", ""]]);
  const byTerminal = chatMenu(bareMenuFacts(gone, settled(view(), { clickOpens: "terminal", chatOpensIn: "full" })), "header", "app", NOW);
  assert.deepEqual(item(byTerminal, "openIn")!.items!.filter((i) => i.key).map((i) => i.id), ["terminal"]);
  const code = settled({ ...view(), claudeCode: { available: true, profileKey: ".claude" } }, { chatPlace: "sideBar" });
  const inCode = chatMenu(bareMenuFacts({ ...gone, profileDir: ".claude" }, code), "header", "vscode", NOW);
  assert.deepEqual(item(inCode, "openIn")!.items!.filter((i) => i.id !== "defaultSetting" && i.act).map((i) => [i.id, i.key ?? ""]),
                   [["sideBar", "Default"], ["tab", ""], ["terminal", ""], ["claudeCode", ""]]);
  const noCli = { ...view(), status: { ...view().status!, cli: { installed: false } } };
  assert.equal(item(chatMenu(bareMenuFacts(gone, noCli), "header", "app", NOW), "terminal")!.disabled, true);
});

test("two chats with one name keep their own colour, star and menu", () => {
  const a = row({ key: ".claude/a/live", sessionId: "a", chatId: "a", starred: true });
  const b = row({ key: ".claude/b/live", sessionId: "b", chatId: "b", state: "working" });
  const marks = view({ marks: [{ chat: "a", color: "red" }, { chat: "b", notify: false }] });
  const fa = chatMenuFacts({ session: a }, personal, undefined, marks);
  const fb = chatMenuFacts({ session: b }, personal, undefined, marks);
  assert.deepEqual([fa.ref.chatId, fa.color, fa.notify, fa.starred, fa.stop], ["a", "red", true, true, "Stop This Chat…"]);
  assert.deepEqual([fb.ref.chatId, fb.color, fb.notify, fb.starred, fb.stop], ["b", null, false, false, "Interrupt or Stop This Chat…"]);
  assert.deepEqual(fa.ref, chatRefOf(a), "by its id: the ref its row's own buttons send");
  const red = chatMenu(fa, "row", "app", NOW)[0];
  assert.deepEqual(red.filter((i) => i.on).map((i) => i.act), [{ act: "color", color: "red" }]);
  assert.deepEqual(chatMenu(fb, "row", "app", NOW)[0].filter((i) => i.on), []);
  // another host's chat of that id is another chat
  const there = chatMenuFacts({ session: a }, personal, "lab", marks);
  assert.deepEqual([there.ref.host, there.color], ["lab", null]);
});

test("Reset to Default is always there, as VS Code's; with no colour it does nothing", () => {
  const none = chatMenu(chatMenuFacts({ session: row() }, personal, undefined, view()), "row", "app", NOW)[0].at(-1)!;
  assert.deepEqual([none.label, none.disabled, none.act], ["Reset to Default", undefined, undefined]);
  const red = chatMenu(chatMenuFacts({ session: row() }, personal, undefined, view({ marks: [{ chat: "c1", color: "red" }] })), "row", "app", NOW)[0].at(-1)!;
  assert.deepEqual([red.label, red.disabled, red.act], ["Reset to Default", undefined, { act: "color", color: null }]);
  // (one given Black or White, not offered anymore: none is checked, and it can be reset)
  const black = chatMenu(chatMenuFacts({ session: row() }, personal, undefined, view({ marks: [{ chat: "c1", color: "black" }] })), "row", "app", NOW)[0];
  assert.deepEqual([black.filter((i) => i.on), black.at(-1)!.act], [[], { act: "color", color: null }]);
});

test("Keep Going After Limits says what the row's switch and Keep going said", () => {
  const title = (s: Session, v = view()) => item(chatMenu(chatMenuFacts({ session: s }, personal, undefined, v), "row", "app", NOW), "keepGoing")?.title;
  // at work: the row's switch, Claude here quitting first then
  assert.equal(title(row({ state: "working" })), "Keep Going After Limits\nWhen a usage limit stops this chat, it continues in the background a minute after the limit resets, in the same permission mode, until you turn this off. Claude quits in its terminal first; the terminal stays open.");
  // at a limit: the row's Keep Going beside Go On at
  const resets = NOW + 3_600_000;
  assert.equal(title(row({ pid: null, kind: "chat", state: "done", stopped: limit(resets) })),
    `Keep Going After Limits\nContinues the chat in the background at ${startText(resets + 60_000, NOW)}, a minute after the limit resets, and after every later limit, until you turn this off. It continues in the same permission mode.`);
  // on: what keptTitle says, its error or note, and that a go-on queued already stays
  const kept: KeptChat = { chat: "c1", profile: ".claude", name: "Fix the parser", since: NOW, wentOnAt: null, tries: 5, note: "", error: "Gave up after 5 tries: it didn't go on" };
  const on = title(row({ state: "working" }), view({ keep: [kept] }));
  assert.equal(on, keptTitle(kept));
  assert.match(on!, /Gave up after 5 tries/);
  assert.match(on!, /a go-on that's queued already stays/);
});

test("isChatAct takes only the menu's acts, each with what it needs", () => {
  for (const ok of [{ act: "color", color: "red" }, { act: "color", color: "purple" }, { act: "color", color: null }, { act: "star", on: true }, { act: "keepGoing", on: false },
                    { act: "notify", on: false }, { act: "window" }, { act: "place" }, { act: "goOn" }, { act: "rename" }, { act: "share" },
                    { act: "moveAccount" }, { act: "moveToClaudeCode" }, { act: "remoteControl", on: true }, { act: "stop" }, { act: "hide" }, { act: "tile" }, { act: "full" },
                    { act: "defaultSetting" }])
    assert.equal(isChatAct(ok), true, JSON.stringify(ok));
  for (const bad of [null, "star", {}, { act: "color", color: "black" }, { act: "color", color: "gray" }, { act: "color" }, { act: "star" }, { act: "notify", on: "off" },
                     { act: "delete" }, { act: "tiles" }, { act: "__proto__" }, { act: "clickOpens", where: "full" }])
    assert.equal(isChatAct(bad), false, JSON.stringify(bad));
});

// Another coding agent's chat (its group's, an "acp:" profile): none of Claude Code's own items (Keep Going After Limits,
// Go On at …, another account, a Claude Code panel, Remote Control, Claude's terminal to reopen in);
// its Stop while it works, through Talpy Chat; Rename… and Delete This Chat… in words of their own (Talpy Den keeps the
// name; the agent's chat goes for good), a recent one's the same; greyed with why where its agent's chats can't be deleted
test("another agent's chat: none of Claude Code's own items; its Stop while it works", () => {
  const gemini = account("Gemini CLI", "acp:gemini", null, { agent: "acp:gemini", agentName: "Gemini CLI" });
  const v = view({ groups: [personal, work, gemini] });
  const s = row({ profileDir: "acp:gemini", agent: "acp:gemini", agentName: "Gemini CLI", pid: null, entrypoint: "acp", kind: "chat", state: "working",
                  stopped: limit(NOW + 3_600_000) });
  const facts = chatMenuFacts({ session: s }, gemini, undefined, v);
  const menu = chatMenu(facts, "row", "app", NOW);
  for (const id of ["keepGoing", "goOn", "moveAccount", "moveToClaudeCode", "remoteControl", "terminal", "claudeCode", "place"] as const)
    assert.equal(item(menu, id), undefined, id);
  assert.deepEqual([item(menu, "rename")?.act, item(menu, "rename")?.title],
                   [{ act: "rename" }, "Rename…\nTalpy Den keeps the name and shows it in every list. Gemini CLI's own list doesn't change."]);
  // (one that keeps the name you give it, while it runs: said so)
  const keeps = chatMenuFacts({ session: s }, { ...gemini, capabilities: { ...ACP_CAPABILITIES, names: true } }, undefined, v);
  assert.equal(item(chatMenu(keeps, "row", "app", NOW), "rename")?.title, "Rename…\nGemini CLI keeps the name: its own list shows it too.");
  assert.deepEqual(item(menu, "stop")?.act, { act: "stop" });
  assert.deepEqual([facts.keep, facts.goOnAt, facts.go], ["none", null, []]);
  const idle = chatMenu(chatMenuFacts({ session: { ...s, state: "idle" } }, gemini, undefined, v), "row", "vscode", NOW);
  assert.equal(item(idle, "stop"), undefined);
  // (waiting for you, on a prompt that may have no No of its own: Stop cancels its turn, and what it asks with it)
  const waiting = chatMenu(chatMenuFacts({ session: { ...s, state: "waiting" } }, gemini, undefined, v), "row", "app", NOW);
  assert.deepEqual([item(waiting, "stop")?.act, item(waiting, "stop")?.title],
                   [{ act: "stop" }, "Stop Gemini CLI's turn: what it asks is canceled, and the chat takes your next message."]);
  const old = chatMenu(chatMenuFacts({ recent: recent({ profileDir: "acp:gemini", openCommand: null }) }, gemini, undefined, v), "row", "app", NOW);
  assert.deepEqual(item(old, "rename")?.act, { act: "rename" });
  for (const id of ["keepGoing", "goOn", "moveAccount", "terminal", "claudeCode", "place"] as const)
    assert.equal(item(old, id), undefined, `recent: ${id}`);
  const notRunning = chatMenu(chatMenuFacts({ session: { ...s, state: "idle", notRunning: true } }, gemini, undefined, v), "row", "app", NOW);
  for (const m of [menu, old, notRunning]) assert.match(item(m, "delete")!.title!, /^Delete This Chat…\nAsks first\. Deletes the chat for good, from Gemini CLI's own chats too, /);
  const why = "Talpy Den can't delete GitHub Copilot's chats. To delete one, enter /session delete in Copilot.";
  const kept = item(chatMenu(chatMenuFacts({ session: s }, { ...gemini, cantDelete: why }, undefined, v), "row", "app", NOW), "delete")!;
  assert.deepEqual([kept.disabled, kept.title], [true, `Delete This Chat…\n${why}`]);
  // (Continue With… is every agent's; one that isn't open is opened for it, but by an agent that gives no earlier messages:
  // greyed, and why)
  const goesOn = (row: Parameters<typeof chatMenuFacts>[0], group = gemini) => {
    const i = item(chatMenu(chatMenuFacts(row, group, undefined, v), "row", "app", NOW), "continueWith")!;
    return [i.act, !!i.disabled, i.title!.split("\n")[1].slice(0, 58)];
  };
  const none = { ...gemini, noHistory: true as const }, closed = { recent: recent({ profileDir: "acp:gemini", openCommand: null }) };
  const offered = [{ act: "continueWith" }, false, "Starts a new chat in the same folder, with the agent you p"];
  const greyed = [{ act: "continueWith" }, true, "Gemini CLI can't give an earlier chat's messages."];
  assert.deepEqual([goesOn({ session: { ...s, state: "idle" } }), goesOn(closed), goesOn({ session: { ...s, state: "idle", closed: true } })], [offered, offered, offered]);
  assert.deepEqual([goesOn({ session: { ...s, state: "idle" } }, none), goesOn(closed, none), goesOn({ session: { ...s, state: "idle", closed: true } }, none)], [offered, greyed, greyed]);
});

// A claude-acp chat has the id of the Claude chat it is: its colour and Notify me are its own (marked under its profile
// and id, "acp:claude-acp|c1"), its row's and its recent line's, a chat no list shows too; the Claude chat's by its id
test("an agent's chat and its Claude twin of one id: each its own colour and Notify me", () => {
  const agents = account("Claude Agent", "", null, { agent: "acp:claude-acp" } as Partial<Group>);
  const agentRow = row({ key: "acp||acp:claude-acp|c1", profileDir: "acp:claude-acp", agent: "acp:claude-acp", entrypoint: "acp", pid: null });
  const agentRecent = recent({ key: "acp||acp:claude-acp|r1/recent", sessionId: "r1", profileDir: "acp:claude-acp" });
  const v = view({ marks: [{ chat: "c1", color: "red" }, { chat: "acp:claude-acp|c1", color: "blue", notify: false },
                           { chat: "r1", color: "green" }, { chat: "acp:claude-acp|r1", color: "cyan" }] });
  const facts = (r: { session: Session } | { recent: RecentChat }, g: Group) => {
    const f = chatMenuFacts(r, g, undefined, v);
    return [f.color, f.notify];
  };
  assert.deepEqual(facts({ session: row() }, personal), ["red", true]);
  assert.deepEqual(facts({ session: agentRow }, agents), ["blue", false]);
  assert.deepEqual(facts({ recent: recent() }, personal), ["green", true]);
  assert.deepEqual(facts({ recent: agentRecent }, agents), ["cyan", true]);
  const bare = (profileDir: string) => { const f = bareMenuFacts({ ...chatRefOf(row()), profileDir }, v); return [f.color, f.notify]; };
  assert.deepEqual(bare(".claude"), ["red", true]);
  assert.deepEqual(bare("acp:claude-acp"), ["blue", false]);
});
