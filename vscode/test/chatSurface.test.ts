// Talpy Chat in the secondary side bar (talpyDen.chatPlace: sideBar): its
// view holds one chat at a time, the next one opened takes its place, and a
// chat's tab stays a tab where the setting says so or VS Code has no such bar.
// And what a chat's page says that's VS Code's alone (its paste), done once.

import assert from "node:assert/strict";
import { test } from "node:test";
import * as vscode from "vscode";
import { host } from "./useHost";
import { ChatPanes, picturesDir, videosDir } from "../../core/src/chatPanes";
import type { HostServices } from "../../core/src/host";
import type { ChatPage } from "../../core/src/ports";
import { settingsOf } from "../../core/src/settings";
import { windowView } from "../../core/src/windowView";
import { ChatSurfaces } from "../src/chatPane";
import { VsCodeEditor } from "../src/vscodeEditor";
import { ViewHost } from "../src/view";
import { VsCodeWindow } from "../src/vscodeWindow";
import { emptyHtml, emptyView, sideBarSupported, ViewSurface } from "../src/chatSurface";
import { demoState } from "../../core/src/shared/demo";
import { chatRefOf, placeKeyOf } from "../../core/src/shared/model";
import { answers, calls, changeSettings, overrides, recorded, setVersion } from "./vscode-stub";

const NOW = 1_800_000_000_000;

// A view as VS Code hands it to its provider: what was set on it, and a way to show, hide and close it
function fakeView() {
  const visibility = new Set<() => void>();
  const closed = new Set<() => void>();
  const sent: unknown[] = [];
  let receive: (m: unknown) => void = () => undefined;
  const view = {
    description: undefined as string | undefined,
    visible: true,
    shown: 0,
    webview: {
      options: {} as { enableScripts?: boolean; localResourceRoots?: { path: string }[] },
      html: "",
      cspSource: "vscode-webview:",
      asWebviewUri: (u: unknown) => u,
      postMessage: async (m: unknown) => (sent.push(m), true),
      onDidReceiveMessage: (l: (m: unknown) => void) => ((receive = l), { dispose: () => void (receive === l && (receive = () => undefined)) }),
    },
    onDidChangeVisibility: (l: () => void) => (visibility.add(l), { dispose: () => void visibility.delete(l) }),
    onDidDispose: (l: () => void) => (closed.add(l), { dispose: () => void closed.delete(l) }),
    show: () => void view.shown++,
  };
  return {
    view,
    sent,
    page: (m: unknown) => receive(m),
    setVisible: (on: boolean) => ((view.visible = on), visibility.forEach((l) => l())),
    close: () => closed.forEach((l) => l()),
  };
}

test("VS Code 1.106 and later has a secondary side bar for a view", () => {
  assert.equal(sideBarSupported("1.105.3"), false);
  assert.equal(sideBarSupported("1.106.0"), true);
  assert.equal(sideBarSupported("1.145.2"), true);
  assert.equal(sideBarSupported("2.0.0"), true);
  assert.equal(sideBarSupported("0.9"), false);
});

test("the view is a chat's place until the chat closes: its name beside the view's, its keys while its page has the focus", () => {
  const { view, setVisible } = fakeView();
  const surface = new ViewSurface(view as never, { enableScripts: true });
  assert.equal(view.webview.options.enableScripts, true);
  surface.title = "fix the tests";
  assert.equal(view.description, "fix the tests");
  assert.equal(surface.visible, true);
  assert.equal(surface.active, false, "VS Code doesn't say which view has the focus: the page does");
  surface.focus(true);
  assert.equal(surface.active, true);
  setVisible(false);
  assert.deepEqual([surface.visible, surface.active], [false, false]);
  setVisible(true);
  let gone = 0;
  surface.onDidDispose(() => gone++);
  surface.reveal();
  assert.equal(view.shown, 1);
  surface.dispose();
  surface.dispose();
  assert.equal(gone, 1, "said once");
  surface.title = "another chat's";
  surface.reveal();
  assert.deepEqual([view.description, view.shown, surface.visible], ["fix the tests", 1, false], "given back: nothing of it changes the view anymore");
  emptyView(view as never);
  assert.equal(view.description, undefined);
  assert.equal(view.webview.options.enableScripts, false);
  assert.match(view.webview.html, /No chat here yet/);
});

// The empty view's buttons as its page has them: each one's look, its command and what it says
const buttonsOf = (page: string) => [...page.matchAll(/<a class="button([^"]*)" href="command:([^"]+)"[^>]*>([^<]+)<\/a>/g)]
  .map((m) => [m[3], m[1].trim(), decodeURIComponent(m[2].replace(/&#38;/g, "&"))]);

test("the empty view starts any agent in the window's folder: command links, no script", () => {
  const den = { uri: "file:///home/me/repos/talpy-den", name: "talpy-den", path: "/home/me/repos/talpy-den" };
  const odd = { uri: "file:///home/me/a&b", name: "<a&b>", path: "/home/me/a&b" };
  const claude = { id: "\twork", name: "Claude (work)" }, server = { id: "\tacp:server-1", name: "<Lab> (OpenCode)" };
  const here = (uri: string, entry?: string) => `talpyDen.newChatHere?${JSON.stringify([uri, ...(entry ? [entry] : [])])}`;
  const more = ["More…", "more", "talpyDen.newChat"];
  // one folder: each agent and account by its name, the first the main one
  const one = emptyHtml({ folders: [den], starts: [claude, server] }, false);
  assert.deepEqual(buttonsOf(one), [["Claude (work)", "", here(den.uri, claude.id)], ["&#60;Lab&#62; (OpenCode)", "secondary", here(den.uri, server.id)], more]);
  assert.match(one, /New chat in talpy-den</);
  assert.match(one, /title="New chat with Claude \(work\) in \/home\/me\/repos\/talpy-den"/);
  // several: New Chat… in the one picked
  assert.deepEqual(buttonsOf(emptyHtml({ folders: [den, odd], starts: [claude, server] }, false)),
    [["New Chat in talpy-den…", "", here(den.uri)], ["New Chat in &#60;a&#38;b&#62;…", "", here(odd.uri)], more]);
  // one agent in all: it, whichever it is
  assert.deepEqual(buttonsOf(emptyHtml({ folders: [den], starts: [server] }, false)), [["New Chat in talpy-den", "", here(den.uri, server.id)], more]);
  // none known yet, or no folder open: New Chat… only
  for (const shown of [{ folders: [den] }, { folders: [], starts: [claude, server] }]) assert.deepEqual(buttonsOf(emptyHtml(shown, false)), [["New Chat…", "", "talpyDen.newChat"]]);
  assert.doesNotMatch(one, /<script/);
  const windows = emptyHtml({ folders: [den], starts: [claude] }, true);
  assert.match(windows, /No chat here yet.*\n.*Talpy Den doesn&#39;t run on Windows yet\./);
  assert.doesNotMatch(windows, /<a |command:/, "on Windows: nothing to start");

  const { view } = fakeView();
  emptyView(view as never, { folders: [den], starts: [claude] });
  const set = view.webview.options as { enableScripts?: boolean; enableCommandUris?: unknown };
  assert.deepEqual([set.enableScripts, set.enableCommandUris], [false, ["talpyDen.newChatHere", "talpyDen.newChat"]], "only its own two commands");
  emptyView(view as never, { folders: [den], starts: [claude] });
  assert.equal(view.webview.options, set, "the same page isn't set again (it would reload)");
});

test("a chat opens in Talpy Chat's view in the side bar, one at a time; with Chat Place on tab, in a tab of its own", async () => {
  const state = demoState(NOW);
  const rows = state.status!.groups.flatMap((g) => g.sessions);
  const dash = {
    opened() {}, state: () => state, refresh: async () => undefined, pollHost: async () => undefined, setActionError() {}, setActionInfo() {},
    onState: () => ({ dispose() {} }), onLive: () => ({ dispose() {} }),
  };
  const noWindow = { emptyChat: { folders: [] }, onDidChangeEmptyChat: () => ({ dispose() {} }) }; // (its empty view: New Chat… only)
  const surfaces = new ChatSurfaces(vscode.Uri.file("/ext") as never, host, noWindow);
  const panes = new ChatPanes(host, { pane: async () => ({ ok: true, message: "" }) } as never, dash as never, surfaces, {} as never,
                              { find: async () => undefined } as never, new VsCodeEditor(host));
  const side = surfaces.sideBar();
  const provider = recorded.viewProviders.get("talpyDen.chatView") as { resolveWebviewView(view: unknown): void };
  assert.ok(provider, "its view has a provider");
  const tabs = () => recorded.panels.length;
  const before = tabs();

  try {
    // (a VS Code without that bar: a tab, whatever the setting says)
    panes.open(chatRefOf(rows[0]));
    assert.equal(tabs(), before + 1);
    recorded.panels.at(-1)!.dispose();
    setVersion("1.110.0");
    changeSettings("talpyDen.chatPlace");

    // (set to tab: an editor tab for each chat, as it was)
    overrides.set("chatPlace", "tab");
    changeSettings("talpyDen.chatPlace");
    panes.open(chatRefOf(rows[0]));
    assert.equal(tabs(), before + 2);

    // the setting's default: the side bar
    overrides.delete("chatPlace");
    changeSettings("talpyDen.chatPlace");
    // the view isn't made yet: VS Code makes it (its focus command), and the chat shows once it has
    panes.open(chatRefOf(rows[1]));
    assert.equal(tabs(), before + 2, "no tab for it");
    const made = fakeView();
    provider.resolveWebviewView(made.view);
    assert.equal(made.view.description, rows[1].name);
    assert.match(made.view.webview.html, /chat\.js/);
    assert.equal(made.view.webview.options.enableScripts, true);
    assert.equal(made.view.shown, 1);

    // its keys go to it only while its page has the focus (a tab can be the editor in front all the while)
    assert.equal(panes.key("allow"), false);
    made.page({ type: "focus", on: true });
    made.page({ type: "ready" });
    await new Promise((r) => setTimeout(r, 0));
    assert.equal(panes.key("allow"), true);
    assert.deepEqual(made.sent.filter((m) => (m as { type: string }).type === "key"), [{ type: "key", key: "allow" }]);
    made.page({ type: "focus", on: false });
    assert.equal(panes.key("allow"), false);

    // the next chat takes its place; the same one again only comes to the front
    panes.open(chatRefOf(rows[2]));
    assert.equal(made.view.description, rows[2].name);
    assert.equal(made.view.shown, 2);
    panes.open(chatRefOf(rows[2]));
    assert.deepEqual([made.view.description, made.view.shown, tabs()], [rows[2].name, 3, before + 2]);

    // tabs the default: the view and its chat stay (it's still there, for Open In ▸ Side Bar), the next one opens in a tab
    overrides.set("chatPlace", "tab");
    changeSettings("talpyDen.chatPlace");
    assert.equal(made.view.description, rows[2].name);
    panes.open(chatRefOf(rows[1]));
    assert.equal(tabs(), before + 3);
    // Open In ▸ Side Bar: moved there, the same pane (its tab closed), the view's chat closing as when another opens there
    const tab = recorded.panels.at(-1)!;
    panes.openInSideBar(chatRefOf(rows[1]));
    assert.deepEqual([made.view.description, tabs(), tab.disposed], [rows[1].name, before + 3, true]);
    // the first one's tab (opened with tabs the default, above) too
    panes.openInSideBar(chatRefOf(rows[0]));
    assert.deepEqual([made.view.description, tabs()], [rows[0].name, before + 3]);
  } finally {
    overrides.delete("chatPlace");
    setVersion("1.90.0");
    side.dispose();
    panes.dispose();
  }
});

// What VS Code's own word for its addresses (cspSource) allows is the whole of vscode-cdn.net, the web's names there too:
// a page's videos play from Talpy Den's folder of them alone. And of this computer's files it can load the page's own, the
// pictures of your messages and those videos. No frame and no worker: the sealed frame that draws an SVG
// (webview/sealed/) needs neither, and its policy can allow no more than its page's
test("a chat's page plays videos from Talpy Den's folder of them, loads nothing from the web and no other file", () => {
  const surfaces = new ChatSurfaces(vscode.Uri.file("/ext") as never, host, { emptyChat: { folders: [] }, onDidChangeEmptyChat: () => ({ dispose() {} }) });
  setVersion("1.110.0");
  changeSettings("talpyDen.chatPlace");
  const side = surfaces.sideBar();
  try {
    const { view } = fakeView();
    view.webview.cspSource = "https://*.vscode-cdn.net";
    view.webview.asWebviewUri = (u) => ({ toString: () => `https://file%2B.vscode-resource.vscode-cdn.net${encodeURI((u as vscode.Uri).path)}` });
    (recorded.viewProviders.get("talpyDen.chatView") as { resolveWebviewView(view: unknown): void }).resolveWebviewView(view);
    surfaces.open("lab|a", "Report", {} as ChatPage);
    const env = host.environment.variables, own = "https://*.vscode-cdn.net";
    assert.deepEqual(/Content-Security-Policy" content="([^"]*)"/.exec(view.webview.html)![1].replace(/'nonce-[^']+'/, "'nonce-'").split("; "), [
      "default-src 'none'", "base-uri 'none'", "form-action 'none'", `img-src ${own} data:`,
      `media-src https://*.vscode-resource.vscode-cdn.net${encodeURI(videosDir(env))}/`,
      `style-src ${own} 'unsafe-inline'`, `font-src ${own}`, "script-src 'nonce-'"]);
    assert.deepEqual(view.webview.options.localResourceRoots?.map((u) => u.path), ["/ext/dist", picturesDir(env), videosDir(env)]);
  } finally {
    side.dispose();
    setVersion("1.90.0");
  }
});

// Open in Editor Tab (the view's title bar; a chat's menu, through the core) and Move to Side Bar (a tab's title bar):
// the chat's surface moves, the same one, so the core's pane, its read and its queue stay; its page loads in the other
// place where it was (what it last said of its box, its tab, its place), and the place it was in is let go: the view's
// empty page, the tab closed. One place at a time: the side bar's chat, if another, closes as when a chat opens there
test("Open in Editor Tab and Move to Side Bar move a chat between the view and a tab: the same pane, one place at a time, its page where it was", async () => {
  const state = demoState(NOW);
  const rows = state.status!.groups.flatMap((g) => g.sessions).filter((s) => s.state !== "waiting");
  const dash = {
    opened() {}, state: () => state, refresh: async () => undefined, pollHost: async () => undefined, setActionError() {}, setActionInfo() {},
    onState: () => ({ dispose() {} }), onLive: () => ({ dispose() {} }), liveHook: false,
  };
  const reads: string[][] = [];
  const backend = {
    pane: async (args: string[]) => {
      if (args[0] === "--conversation" && !args.includes("--wait")) reads.push(args);
      return args.includes("--wait") ? { ok: true, unchanged: true } : { ok: true, items: [{ kind: "you", key: "k1", text: "Fix the parser" }], more: false, stamp: "s1" };
    },
  };
  const noWindow = { emptyChat: { folders: [] }, onDidChangeEmptyChat: () => ({ dispose() {} }) };
  const surfaces = new ChatSurfaces(vscode.Uri.file("/ext") as never, host, noWindow);
  const panes = new ChatPanes(host, backend as never, dash as never, surfaces, { canMoveToClaudeCode: () => false } as never,
                              { find: async () => undefined } as never, new VsCodeEditor(host));
  const handed: string[] = [];
  panes.sendHeld = (_chat, text) => void handed.push(text);
  setVersion("1.110.0");
  const side = surfaces.sideBar();
  const provider = recorded.viewProviders.get("talpyDen.chatView") as { resolveWebviewView(view: unknown): void };
  const command = (id: string) => recorded.commands.get(id)!();
  const hasChat = () => calls.filter((c) => c.method === "executeCommand" && c.args[0] === "setContext" && c.args[1] === "talpyDen.chatViewHasChat").at(-1)?.args[2];
  const settle = () => new Promise((r) => setTimeout(r, 10));
  const configOf = (html: string) => JSON.parse(/window\.CLAUDE_CHAT = (.*?);<\/script>/.exec(html)![1].replace(/\\u003c/g, "<"));
  const sentOf = (sent: unknown[], type: string) => sent.filter((m) => (m as { type: string }).type === type);
  const made = fakeView();
  provider.resolveWebviewView(made.view);
  const before = recorded.panels.length;
  try {
    panes.open(chatRefOf(rows[0]));
    assert.deepEqual([made.view.description, hasChat()], [rows[0].name, true]);
    made.page({ type: "ready" });
    await settle();
    assert.equal(sentOf(made.sent, "conversation").length, 1);
    // where its page is, as it says it (kept, never the core's), and a message it holds a moment
    made.page({ type: "keep", place: { draft: "and the docs", tab: "steps", top: { key: "k1", at: 12 } } });
    made.page({ type: "hold", id: 1, text: "wait for it", how: "auto" });

    // Open in Editor Tab: a tab of its own with its page where it was; the view's empty page
    await command("talpyDen.chatOpenInEditor");
    assert.equal(recorded.panels.length, before + 1, "a tab of its own");
    const tab = recorded.panels.at(-1)! as unknown as { webview: { html: string }; title: string } & (typeof recorded.panels)[number];
    assert.deepEqual(configOf(tab.webview.html).kept, { draft: "and the docs", tab: "steps", top: { key: "k1", at: 12 } });
    assert.equal(configOf(tab.webview.html).chat, placeKeyOf("", rows[0].profileDir, rows[0].chatId), "and whose page it is: another chat's place is never taken (keptPlace.test.ts)");
    assert.equal(tab.title, rows[0].name);
    assert.match(made.view.webview.html, /No chat here yet/);
    assert.deepEqual([made.view.description, hasChat()], [undefined, false]);
    // (VS Code shows a new tab at once, in front; the stub's starts hidden)
    tab.activate(true);
    await settle();
    const read = reads.length;
    // the same pane: its new page gets the conversation as read, and what the old one held goes on
    tab.receive({ type: "ready" });
    await settle();
    assert.equal(sentOf(tab.sent, "conversation").length, 1, "its conversation");
    assert.equal(reads.length, read, "not read again");
    assert.deepEqual(handed, ["wait for it"]);
    // one place at a time: the view's old page says nothing to it now; a click on it brings its tab up
    const heard = tab.sent.length;
    made.page({ type: "more" });
    panes.open(chatRefOf(rows[0]));
    await settle();
    assert.equal(recorded.panels.length, before + 1);
    assert.match(made.view.webview.html, /No chat here yet/);
    assert.equal(reads.length, read, "the old page's Show Earlier didn't reach it");
    assert.equal(tab.sent.length, heard + 2, "brought up: its Chat tab and its box (tab:chat, focusReply)");

    // another chat in the view meanwhile; Move to Side Bar puts the tab in front back there, in its place
    panes.open(chatRefOf(rows[1]));
    assert.equal(made.view.description, rows[1].name);
    tab.receive({ type: "keep", place: { draft: "", tab: "chat", top: null } });
    await command("talpyDen.chatMoveToSideBar");
    assert.equal(tab.disposed, true, "its tab closed");
    assert.deepEqual([made.view.description, hasChat(), recorded.panels.length], [rows[0].name, true, before + 1]);
    assert.deepEqual(configOf(made.view.webview.html).kept, { draft: "", tab: "chat", top: null });
    made.page({ type: "ready" });
    await settle();
    assert.equal(reads.length, read, "the same pane: nothing read again");
    assert.equal(panes.key("allow"), false, "its keys: once its page in the view has the focus");
    made.page({ type: "focus", on: true });
    assert.equal(panes.key("allow"), true);

    // the chat menu's Open in Editor Tab, through the core: moved again; a chat that isn't open: a tab at once
    panes.openInTab(chatRefOf(rows[0]));
    assert.equal(recorded.panels.length, before + 2);
    assert.match(made.view.webview.html, /No chat here yet/);
    panes.openInTab(chatRefOf(rows[1]));
    assert.equal(recorded.panels.length, before + 3, "several chats in tabs");
    assert.match(made.view.webview.html, /No chat here yet/, "the view left as it was");

    // Move to Side Bar with the view gone: VS Code makes it first, then the chat moves there
    const focusing = () => calls.filter((c) => c.method === "executeCommand" && c.args[0] === "talpyDen.chatView.focus").length;
    const shown = focusing();
    await command("talpyDen.openTalpyChat");
    assert.equal(focusing(), shown + 1, "Talpy's button in an editor's title bar: the view, as it is");
    made.close();
    const asked = focusing();
    const second = recorded.panels.at(-1)!;
    second.activate(true);
    await command("talpyDen.chatMoveToSideBar");
    assert.deepEqual([focusing(), second.disposed], [asked + 1, false], "it waits for the view");
    const again = fakeView();
    provider.resolveWebviewView(again.view);
    assert.deepEqual([second.disposed, again.view.description], [true, rows[1].name]);
  } finally {
    setVersion("1.90.0");
    side.dispose();
    panes.dispose();
  }
});

// The empty view offers what the window shows (the core's windowView: the folders this window has open, the agents to
// start there), shown again when that changes, and not over a chat the view holds
test("Talpy Chat's empty view offers what the window shows, again when that changes", () => {
  const window = new VsCodeWindow(new ViewHost(vscode.Uri.file("/ext") as never));
  const surfaces = new ChatSurfaces(vscode.Uri.file("/ext") as never, host, window);
  setVersion("1.110.0");
  const side = surfaces.sideBar();
  const provider = recorded.viewProviders.get("talpyDen.chatView") as { resolveWebviewView(view: unknown): void };
  const folders = [{ name: "talpy-den", path: "/home/me/repos/talpy-den", remote: false, uri: "file:///home/me/repos/talpy-den" }];
  const state = demoState(NOW);
  try {
    const made = fakeView();
    provider.resolveWebviewView(made.view);
    assert.match(made.view.webview.html, /<a class="button" href="command:talpyDen.newChat">New Chat…<\/a>/, "nothing shown yet: New Chat… only");
    const shown = (starts: { id: string; name: string }[]) => window.show(windowView(state, { finished: 0, waiting: 0 }, null, settingsOf(host), new Set(), folders, undefined, starts));
    shown([{ id: "\tacp:goose", name: "goose" }]);
    assert.match(made.view.webview.html, />New Chat in talpy-den<.*\n.*>More…</);
    shown([{ id: "\twork", name: "Claude (work)" }, { id: "\tacp:goose", name: "goose" }]);
    assert.match(made.view.webview.html, />Claude \(work\)<.*\n.*>goose<.*\n.*>More…</);
    // (a chat in the view: what the window shows next doesn't take its place)
    const page: ChatPage = { tab: "chat", local: true, scale: 1, split: false, font: "", suggest: true, side: { open: false, pick: "" }, fresh: false };
    surfaces.open("|c1", "fix the tests", page);
    window.show(windowView(state, { finished: 0, waiting: 0 }, null, settingsOf(host), new Set(), []));
    assert.match(made.view.webview.html, /chat\.js/);
  } finally {
    setVersion("1.90.0");
    side.dispose();
    window.dispose();
  }
});

// Whether a chat would wait for its place (openLater), read without making it, and told each time it may have
// changed (a window across the connection tells its core: servePorts); made, it's told before what waited opens
test("whether a chat waits for Talpy Chat's view is read without making it, and told as the view comes and goes", () => {
  const surfaces = new ChatSurfaces(vscode.Uri.file("/ext") as never, host, { emptyChat: { folders: [] }, onDidChangeEmptyChat: () => ({ dispose() {} }) });
  setVersion("1.110.0");
  const side = surfaces.sideBar();
  const provider = recorded.viewProviders.get("talpyDen.chatView") as { resolveWebviewView(view: unknown): void };
  const told: boolean[] = [];
  const telling = surfaces.onDidChangePlace(() => told.push(surfaces.opensLater));
  const focused = () => calls.filter((c) => c.method === "executeCommand" && c.args[0] === "talpyDen.chatView.focus").length;
  const before = focused();
  try {
    assert.equal(surfaces.opensLater, true, "the side bar, its view not made yet");
    assert.equal(focused(), before, "read: nothing made");
    const order: string[] = [];
    surfaces.onDidChangePlace(() => order.push(`told ${surfaces.opensLater}`));
    assert.equal(surfaces.openLater(() => order.push("went on")), true);
    const made = fakeView();
    provider.resolveWebviewView(made.view);
    assert.deepEqual(order, ["told false", "went on"], "made: told before what waited goes on");
    assert.equal(surfaces.opensLater, false);
    made.close();
    assert.equal(surfaces.opensLater, true, "gone: it waits again");
    overrides.set("chatPlace", "tab");
    changeSettings("talpyDen.chatPlace");
    assert.equal(surfaces.opensLater, false, "a tab of its own: now");
    assert.deepEqual(told, [false, true, false]);
    // the side bar asked with tabs the default (Open In ▸ Side Bar): the view made first; a tab asked waits for nothing
    assert.equal(surfaces.openLater(() => undefined, "tab"), false);
    assert.equal(surfaces.openLater(() => undefined, "sideBar"), true);
    assert.equal(focused(), before + 2, "its focus command again");
  } finally {
    telling.dispose();
    overrides.delete("chatPlace");
    setVersion("1.90.0");
    side.dispose();
  }
});

// Where a chat opens now, read and told each time it changes (a window across the connection tells its core, so
// the core's surface starts as this one does): the side bar's view, shown or hidden, else a tab of its own
test("where a chat opens is read, and told as Talpy Chat's view shows, hides and goes, and as its place changes", () => {
  const surfaces = new ChatSurfaces(vscode.Uri.file("/ext") as never, host, { emptyChat: { folders: [] }, onDidChangeEmptyChat: () => ({ dispose() {} }) });
  setVersion("1.110.0");
  const side = surfaces.sideBar();
  const provider = recorded.viewProviders.get("talpyDen.chatView") as { resolveWebviewView(view: unknown): void };
  const told: unknown[] = [];
  const telling = surfaces.onDidChangePlace(() => told.push(surfaces.place));
  try {
    assert.deepEqual(surfaces.place, { sideBar: true, sideShown: false, sideMade: false, sideCan: true }, "the side bar, its view not made yet");
    const made = fakeView();
    provider.resolveWebviewView(made.view);
    made.setVisible(false); // (the secondary side bar closed)
    made.setVisible(true);
    made.close();
    overrides.set("chatPlace", "tab");
    changeSettings("talpyDen.chatPlace");
    assert.deepEqual(told, [
      { sideBar: true, sideShown: true, sideMade: true, sideCan: true }, { sideBar: true, sideShown: false, sideMade: true, sideCan: true },
      { sideBar: true, sideShown: true, sideMade: true, sideCan: true }, { sideBar: true, sideShown: false, sideMade: false, sideCan: true },
      { sideBar: false, sideShown: false, sideMade: false, sideCan: true },
    ], "tabs the default: the view's still there (sideCan)");
  } finally {
    telling.dispose();
    overrides.delete("chatPlace");
    setVersion("1.90.0");
    side.dispose();
  }
});

// The reply box's right-click Paste: what Ctrl+V runs there (a picture on the clipboard comes in as a pasted
// one), run once by the chat's surface however many listen to it, never passed on to the core; one that
// fails is logged. The rest of what the page says is passed on, to each listener, until the chat closes
test("a chat page's paste runs VS Code's paste once and isn't passed on; the rest of what it says is", async () => {
  const warned: string[] = [];
  // (the window's settings and environment, useHost's; its log, this test's)
  const logged = { settings: host.settings, environment: host.environment, log: { info() {}, warn: (m: string) => void warned.push(m), error() {} } } as unknown as HostServices;
  const surfaces = new ChatSurfaces(vscode.Uri.file("/ext") as never, logged, {} as never);
  const page: ChatPage = { tab: "chat", local: true, scale: 1, split: false, font: "", suggest: true, side: { open: false, pick: "" }, fresh: false };
  const surface = surfaces.open("|c1", "fix the tests", page);
  const panel = recorded.panels.at(-1)!;
  const heard: unknown[][] = [[], []];
  surface.onDidReceive((m) => heard[0].push(m));
  surface.onDidReceive((m) => heard[1].push(m));
  const pasting = () => calls.filter((c) => c.method === "executeCommand" && c.args[0] === "editor.action.clipboardPasteAction").length;
  const before = pasting();
  const pastes = () => pasting() - before;
  const settle = () => new Promise((r) => setImmediate(r));
  try {
    panel.receive({ type: "paste" });
    await settle();
    assert.equal(pastes(), 1, "once");
    panel.receive({ type: "focus", on: true });
    panel.receive({ type: "ready" });
    panel.receive({ type: "dialogAnswer", id: 1, newChat: null }); // (New Chat's dialog drawn on it: the window's)
    const passed = [{ type: "focus", on: true }, { type: "ready" }];
    assert.deepEqual(heard, [passed, passed]);
    answers.set("executeCommand", (id: string) => (id === "editor.action.clipboardPasteAction" ? Promise.reject(new Error("no editor")) : undefined));
    panel.receive({ type: "paste" });
    await settle();
    assert.deepEqual([pastes(), warned], [2, ["Talpy Chat's request failed: no editor"]]);
  } finally {
    answers.delete("executeCommand");
    surface.dispose();
  }
  panel.receive({ type: "paste" });
  panel.receive({ type: "ready" });
  await settle();
  assert.deepEqual([pastes(), heard[0].length, heard[1].length], [2, 2, 2], "closed: nothing more");
});
