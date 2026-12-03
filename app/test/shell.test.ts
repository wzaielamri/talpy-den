// The app's shell (src/main/shell.ts ElectronShell) under the app's host (core/src/app/appHost.ts AppHost), on the
// Electron stub: where the host's dialogs go is the host's decision; what the shell must say is which page has the
// focus, the dashboard's or a Talpy Chat window's. A window of the app focused while its page isn't ready (one still
// loading) has no page: a toast then waits in the dashboard, not brought up, and a modal dialog brings the dashboard up
// (appShell.ts).

import assert from "node:assert/strict";
import { test } from "node:test";
import { AppHost } from "../../core/src/app/appHost";
import { AreaKeeper } from "../../core/src/app/areaState";
import { Emitter } from "../../core/src/events";
import type { AppHostMessage } from "../../core/src/shared/app";
import type { AppPages } from "../src/main/dashboard";
import { Log } from "../src/main/log";
import { type ChatWindows, ElectronShell } from "../src/main/shell";
import type { AppPage } from "../src/main/pageWindow";
import { dialog } from "./electron-stub";

// The dashboard as AppPages has it: focused or not, its page ready or not, and what was asked of it
function dashboard() {
  const posts: AppHostMessage[] = [];
  const closed = new Emitter<void>();
  const page: AppPage = { post: (m) => void posts.push(m), onDidReceive: () => ({ dispose: () => undefined }), onDidClose: closed.event };
  const focus = new Emitter<void>();
  const loaded = new Emitter<AppPage>();
  const state = { focused: false, ready: false, shown: 0 };
  const pages = {
    onDidLoadPage: loaded.event,
    get focused() {
      return state.focused;
    },
    get target() {
      return state.ready ? page : undefined;
    },
    window: { name: "the dashboard's window", isDestroyed: () => false },
    onDidChangeFocus: focus.event,
    visible: true,
    onDidChangeVisible: new Emitter<void>().event,
    show: async () => void state.shown++,
    ready: async () => page,
  };
  return { pages: pages as unknown as AppPages, page, posts, state, focus, loaded };
}

// Talpy Chat's windows as AppChats has them: which one has the focus, and its page (ready or not)
function chatWindows() {
  const posts: AppHostMessage[] = [];
  const page: AppPage = { post: (m) => void posts.push(m), onDidReceive: () => ({ dispose: () => undefined }), onDidClose: new Emitter<void>().event };
  const focus = new Emitter<void>();
  const loaded = new Emitter<AppPage>();
  const state = { focused: false, ready: false };
  const window = { name: "a chat's window", isDestroyed: () => false };
  const chats: ChatWindows = {
    onDidLoadPage: loaded.event,
    get focused() {
      return state.focused;
    },
    get targets() {
      return state.ready ? [page] : [];
    },
    focusedTarget: () => (state.focused && state.ready ? page : undefined),
    get focusedWindow() {
      return state.focused ? (window as never) : undefined;
    },
    onDidChangeFocus: focus.event,
  };
  return { chats, page, posts, state, focus, window, loaded };
}

function appHost() {
  const d = dashboard();
  const c = chatWindows();
  const shell = new ElectronShell(d.pages, c.chats, new Log());
  const unshown: string[] = [];
  // (the settings as a file with none set: its defaults)
  const never = () => ({ dispose: () => undefined });
  const settings = { get: <T>(_key: string, fallback: T) => fallback, inspect: () => undefined, broken: null, onDidChange: never, onDidChangeFile: never };
  const host = new AppHost(shell, {
    // (the state as a file with nothing kept: a Memento's get gives the fallback)
    settings: settings as never, state: { get: <T>(_key: string, fallback: T) => fallback, update: async () => undefined } as never, variables: process.env,
    notifications: { show: async (n) => (unshown.push(n.body), "unshown"), close: () => undefined, inlineReply: async () => false, dispose: () => undefined },
    lock: { locked: false, onDidChange: () => ({ dispose: () => undefined }) },
    area: new AreaKeeper({ get: <T>(_key: string, fallback: T) => fallback, update: async () => undefined } as never, () => undefined),
  });
  return { ...d, chat: c, shell, host, unshown };
}

const dialogs = (posts: AppHostMessage[]) => posts.flatMap((m) => (m.type === "dialog" ? [m.dialog] : []));
const turns = async () => {
  for (let i = 0; i < 5; i++) await new Promise<void>((done) => setImmediate(done));
};

test("a window of the app focused with no page ready: no focused page, a toast waits in the dashboard, not brought up", async () => {
  const { shell, host, state, page, posts, unshown } = appHost();
  state.focused = true; // (its page still loading)
  assert.deepEqual([shell.focused, shell.focusedTarget()], [true, undefined]);
  void host.message("info", "fix-auth finished");
  await turns();
  assert.deepEqual(dialogs(posts).map((d) => d.kind === "message" && [d.text, d.modal]), [["fix-auth finished", false]]);
  assert.deepEqual([state.shown, unshown], [0, []], "not brought up, and no desktop notification: a window of the app has the focus");
  // a modal one brings the dashboard up
  void host.message("warning", "Allow it?", { modal: true }, "Allow", "Deny");
  await turns();
  assert.equal(state.shown, 1);
  // its page ready: it's the focused page, where a toast shows
  state.ready = true;
  assert.equal(shell.focusedTarget(), page);
  host.dispose();
});

test("no window of the app focused: no focused page, whatever is ready", () => {
  const { shell, state, host } = appHost();
  state.ready = true;
  assert.deepEqual([shell.focused, shell.focusedTarget()], [false, undefined]);
  host.dispose();
});

test("a Talpy Chat window focused: its page is the focused one, where a toast shows; every page gets the app's messages", async () => {
  const { shell, host, state, page, posts, chat, unshown } = appHost();
  let changes = 0;
  shell.onDidChangeFocus(() => void changes++);
  state.ready = true;
  chat.state.focused = true; // (its page still loading)
  chat.focus.fire(undefined);
  assert.deepEqual([shell.focused, shell.focusedTarget(), changes], [true, undefined, 1]);
  chat.state.ready = true;
  assert.equal(shell.focusedTarget(), chat.page);
  void host.message("info", "fix-auth finished");
  await turns();
  assert.deepEqual(dialogs(chat.posts).map((d) => d.kind === "message" && d.text), ["fix-auth finished"]);
  assert.deepEqual([dialogs(posts), state.shown, unshown], [[], 0, []], "not in the dashboard, nor on the desktop");
  // the dashboard focused instead: its page
  chat.state.focused = false;
  chat.focus.fire(undefined);
  state.focused = true;
  assert.equal(shell.focusedTarget(), page);
  // the app's own messages: to the dashboard's page and each chat window's
  shell.post({ type: "appShow", what: "log" });
  assert.deepEqual([posts.at(-1), chat.posts.at(-1)], [{ type: "appShow", what: "log" }, { type: "appShow", what: "log" }]);
  host.dispose();
});

// The file dialog (a chat's attach, New Chat's folder) over the window you're in: a chat's, else the dashboard's
test("the file dialog opens over the focused chat window, else over the dashboard", async () => {
  const { shell, chat, host } = appHost();
  chat.state.focused = true;
  await shell.choose({ kind: "file" });
  chat.state.focused = false;
  await shell.choose({ kind: "folder" });
  assert.deepEqual(dialog.parents.slice(-2).map((p) => (p as { name?: string } | undefined)?.name), ["a chat's window", "the dashboard's window"]);
  host.dispose();
});

// The save dialog (a picture's Save as) the same: over the chat window you're in; its path, or none on Escape
test("the save dialog opens over the focused chat window, with the path and name it starts at; its answer back", async () => {
  const { shell, chat, host } = appHost();
  chat.state.focused = true;
  dialog.saveAnswer = "/home/me/Pictures/plot.png";
  const asked = { defaultPath: "/home/me/Downloads/plot.png", title: "Save Picture As", filters: { "PNG picture": ["png"] } };
  assert.equal(await host.saveTo(asked), "/home/me/Pictures/plot.png");
  assert.equal((dialog.parents.at(-1) as { name?: string } | undefined)?.name, "a chat's window");
  assert.deepEqual(dialog.saves.at(-1), { title: "Save Picture As", buttonLabel: undefined, defaultPath: "/home/me/Downloads/plot.png",
                                          filters: [{ name: "PNG picture", extensions: ["png"] }], properties: ["createDirectory", "showOverwriteConfirmation"] });
  dialog.saveAnswer = undefined;
  assert.equal(await shell.saveTo({ defaultPath: "/home/me/a.png" }), undefined, "Escape");
  host.dispose();
});

// A page that opens, the dashboard's or a chat window's, is told the settings page's rows (AppHost, through the shell's
// onDidOpenPage): what's posted to it waits till it's ready (pageWindow.ts)
// (the dashboard's, then its chat area: Task 19b; a chat window's, none)
// (and its commands: the fake state of before had no get, so their post threw, which the test then took as none)
test("each page that opens, the dashboard's or a chat window's, is told the app's settings and commands", () => {
  const { host, page, posts, chat, loaded } = appHost();
  loaded.fire(page);
  chat.loaded.fire(chat.page);
  assert.deepEqual([posts.map((m) => m.type), chat.posts.map((m) => m.type)], [["appSettings", "appCommands", "appArea"], ["appSettings", "appCommands"]]);
  host.dispose();
  loaded.fire(page);
  assert.equal(posts.length, 3, "not once the host is gone");
});
