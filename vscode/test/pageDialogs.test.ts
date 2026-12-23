// The dialogs Talpy Den's pages draw in VS Code (src/pageDialogs.ts, over core/src/app/dialogs.ts): which page New Chat…
// shows on, what becomes of it when its page loads anew, moves or closes, and that nothing of it reaches the session. And
// the Agents page in its tab (src/view.ts)

import assert from "node:assert/strict";
import { test } from "node:test";
import * as vscode from "vscode";
import { Dialogs } from "../../core/src/app/dialogs";
import type { DialogHostMessage } from "../../core/src/shared/dialogs";
import type { NewChatForm } from "../../core/src/shared/newChat";
import { dialogPage, PageDialogs } from "../src/pageDialogs";
import { ViewHost } from "../src/view";
import { recorded } from "./vscode-stub";

const FORM = { title: "New Chat", entries: [] } as unknown as NewChatForm;
const turns = () => new Promise((r) => setTimeout(r, 0));

// A page as its view has it: what it was sent, how often it was brought up, in sight or not
function pageOf(kind: "dashboard" | "agents" | "chat", o: { tab?: boolean; visible?: boolean; ready?: boolean } = {}) {
  const seen = { visible: o.visible ?? true, shown: 0, sent: [] as DialogHostMessage[] };
  const page = new PageDialogs(kind, { tab: () => o.tab ?? false, visible: () => seen.visible, show: () => void (seen.shown++, (seen.visible = true)), send: (m) => void seen.sent.push(m) });
  if (o.ready !== false) page.take({ type: "ready" });
  return Object.assign(page, { seen });
}
const none = async () => undefined;

test("a dialog shows on the page you look at: of those in sight, the last one that had the keyboard; else the dashboard's; none in sight, the side bar's view is brought up", async () => {
  const view = pageOf("dashboard"), tab = pageOf("dashboard", { tab: true }), agents = pageOf("agents", { tab: true }), chat = pageOf("chat", { tab: true });
  const all = [view, tab, agents, chat];
  assert.equal(await dialogPage(all, none), tab, "the dashboard's tab before its view, till one had the keyboard");
  assert.equal(await dialogPage([chat, view], none), view);
  assert.equal(await dialogPage([chat], none), chat);
  for (const page of [chat, view, agents]) {
    page.take({ type: "focus", on: true });
    assert.equal(await dialogPage(all, none), page);
  }
  agents.seen.visible = false;
  view.take({ type: "focus", on: false }); // (the title bar's + took it)
  assert.equal(await dialogPage(all, none), view, "the last of those in sight");
  for (const page of all) page.seen.visible = false;
  let asked = 0;
  const before = view.seen.shown;
  assert.equal(await dialogPage(all, async () => (asked++, view)), view);
  assert.deepEqual([asked, view.seen.shown - before], [1, 1], "brought up");
  view.seen.visible = false;
  assert.equal(await dialogPage(all, none), undefined, "no page at all: nowhere to ask");
});

test("a page still loading has the dialog once it's ready; one that closes first, never", async () => {
  const slow = pageOf("dashboard", { ready: false });
  const at = dialogPage([slow], none);
  await turns();
  slow.take({ type: "ready" });
  assert.equal(await at, slow);
  const gone = pageOf("dashboard", { ready: false });
  const never = dialogPage([gone], none);
  await turns();
  gone.close();
  assert.equal(await never, undefined);
});

test("New Chat… on a page that loads anew, moves or closes is dismissed; the next one shows again", async () => {
  for (const leave of [(p: PageDialogs) => void p.take({ type: "ready" }), (p: PageDialogs) => p.moved(), (p: PageDialogs) => p.close()]) {
    const page = pageOf("chat");
    const dialogs = new Dialogs(() => dialogPage([page], none));
    const asking = dialogs.newChat(FORM, none);
    await turns();
    assert.equal(page.seen.sent.filter((m) => m.type === "dialog").length, 1);
    leave(page);
    assert.equal(await asking, undefined);
    dialogs.dispose();
  }
  const page = pageOf("dashboard");
  const dialogs = new Dialogs(() => dialogPage([page], none));
  for (const n of [1, 2]) {
    const asking = dialogs.newChat(FORM, none);
    await turns();
    const shown = page.seen.sent.flatMap((m) => (m.type === "dialog" ? [m.dialog.id] : []));
    assert.equal(shown.length, n);
    page.take({ type: "ready" });
    assert.equal(await asking, undefined);
  }
  dialogs.dispose();
});

test("what a page says of a dialog, and of the keyboard, never reaches the session, held or not", () => {
  const host = new ViewHost(vscode.Uri.file("/ext") as never);
  host.openInEditor();
  const panel = recorded.panels.at(-1)!;
  const heard: unknown[] = [];
  host.pages[0].onDidReceive((m) => heard.push(m));
  const dialogs: unknown[] = [];
  host.dialogPages[0].onDidReceive((m) => dialogs.push(m));
  const say = () => {
    panel.receive({ type: "dialogAnswer", id: 1, newChat: { go: true } });
    panel.receive({ type: "dialogChoose", id: 1, entry: "e" });
    panel.receive({ type: "focus", on: true });
    panel.receive({ type: "refresh" });
  };
  say();
  assert.deepEqual([heard, dialogs.length], [[{ type: "refresh" }], 2]);
  host.holdMessages(true);
  say();
  assert.deepEqual([heard.length, dialogs.length], [1, 4], "a dialog's answer doesn't wait for a session");
  host.holdMessages(false);
  assert.deepEqual(heard, [{ type: "refresh" }, { type: "refresh" }]);
  host.dispose();
});

// Agents… and Add Agent…: one tab, its page the dashboard's script told to draw the Agents page
test("the Agents page has a tab of its own, one at a time, told where to add an agent once it's loaded", async () => {
  const host = new ViewHost(vscode.Uri.file("/ext") as never);
  const from = recorded.panels.length;
  host.showAgents({});
  const panel = recorded.panels.at(-1)! as (typeof recorded.panels)[number] & { title: string; webview: { html: string } };
  assert.deepEqual([panel.title, host.pages.map((p) => [p.editorTab, p.agents])], ["Talpy Den: Agents", [[true, true]]]);
  assert.match(panel.webview.html, /window\.TALPY_DEN = \{"editorTab":true,"page":"agents"\};/);
  host.showAgents({ add: "lab" });
  await turns();
  assert.deepEqual(panel.sent, [], "nothing told before its script runs");
  panel.receive({ type: "ready" });
  await turns();
  assert.deepEqual(panel.sent, [{ type: "showAgents", add: "lab" }]);
  host.showAgents({ add: "" });
  await turns();
  assert.deepEqual([panel.sent.at(-1), recorded.panels.length - from], [{ type: "showAgents", add: "" }, 1], "the same tab");
  panel.dispose();
  host.showAgents({});
  assert.equal(recorded.panels.length - from, 2, "closed: a new one");
  // (and Old Chats has one beside it)
  host.showOldChats();
  host.showOldChats();
  const old = recorded.panels.at(-1)! as typeof panel;
  assert.deepEqual([old.title, recorded.panels.length - from], ["Talpy Den: Old Chats", 3]);
  assert.match(old.webview.html, /"page":"oldChats"\};/);
  host.dispose();
});
