import { test, afterEach, beforeEach } from "node:test";
import * as assert from "node:assert/strict";
import * as vscode from "vscode";
import * as stub from "./vscode-stub";
import * as fs from "node:fs";
import * as os from "node:os";
import type { PickItem } from "../../core/src/host";
import type { DialogHostMessage } from "../../core/src/shared/dialogs";
import type { NewChatForm } from "../../core/src/shared/newChat";
import { comingBack } from "../../core/test/comingBack";
import { settingNames } from "../src/legacySettings";
import { PageDialogs } from "../src/pageDialogs";
import { VsCodeHost } from "../src/vscodeHost";

const logLines: string[] = [];
const channel = { info: (m: string) => logLines.push(`info ${m}`), warn: (m: string) => logLines.push(`warn ${m}`), error: (m: string) => logLines.push(`error ${m}`) };
const keys = settingNames(JSON.parse(fs.readFileSync("package.json", "utf8")));
// (each host a test makes is disposed after it: none keeps listening to the stub's events)
const made: VsCodeHost[] = [];
const make = (kept?: vscode.Memento) => {
  const host = new VsCodeHost(channel as unknown as vscode.LogOutputChannel, keys, kept);
  made.push(host);
  return host;
};
const last = () => stub.calls[stub.calls.length - 1];

beforeEach(() => {
  stub.calls.length = 0;
  stub.answers.clear();
  stub.sectionValues.clear();
  stub.overrides.clear();
  stub.setWorkspaceFolders(undefined);
  stub.window.state = { focused: false };
  stub.env.remoteName = undefined;
  stub.env.sessionId = undefined;
  stub.env.uiKind = stub.UIKind.Desktop;
  logLines.length = 0;
});

afterEach(() => {
  for (const host of made.splice(0)) host.dispose();
});

test("message passes level, text, modal and detail, and returns the chosen action", async () => {
  const host = make();
  stub.answers.set("showWarningMessage", "Delete");
  const got = await host.message("warning", "Sure?", { modal: true, detail: "It can't be undone" }, "Delete", "Keep");
  assert.equal(got, "Delete");
  assert.deepEqual(last(), { method: "showWarningMessage", args: ["Sure?", { modal: true, detail: "It can't be undone" }, "Delete", "Keep"] });
  await host.message("info", "Hi");
  assert.equal(last().method, "showInformationMessage");
  assert.deepEqual(last().args, ["Hi", {}]);
  await host.message("error", "Oops");
  assert.equal(last().method, "showErrorMessage");
});

test("a cancelled message returns undefined", async () => {
  assert.equal(await make().message("info", "Hi", undefined, "Ok"), undefined);
});

test("pick maps separators and icons and returns the caller's item", async () => {
  const mine = { label: "Home", icon: "folder", id: 7 };
  let shown: Record<string, unknown>[] = [];
  stub.answers.set("showQuickPick", (items: Record<string, unknown>[]) => ((shown = items), items[1]));
  const got = await make().pick([{ label: "Recent", separator: true }, mine], { title: "Where", placeHolder: "a folder", matchOnDescription: true });
  assert.equal(got, mine);
  assert.equal(shown[0].kind, vscode.QuickPickItemKind.Separator);
  assert.deepEqual(shown[1].iconPath, new vscode.ThemeIcon("folder"));
  assert.deepEqual(last().args[1], { title: "Where", placeHolder: "a folder", matchOnDescription: true });
  stub.answers.set("showQuickPick", undefined);
  assert.equal(await make().pick([mine]), undefined);
});

test("pickMany passes canPickMany and the items picked to start with, and returns the caller's items", async () => {
  const a = { label: "a" };
  const b = { label: "b", picked: true };
  let shown: { label: string; picked?: boolean }[] = [];
  stub.answers.set("showQuickPick", (items: { label: string; picked?: boolean }[]) => ((shown = items), items));
  const got = await make().pickMany([a, b], { title: "Which" });
  assert.equal((last().args[1] as { canPickMany: boolean }).canPickMany, true);
  assert.deepEqual(shown.map((i) => [i.label, i.picked]), [["a", undefined], ["b", true]]);
  assert.equal(got?.length, 2);
  assert.equal(got?.[0], a);
  assert.equal(got?.[1], b);
  stub.answers.set("showQuickPick", undefined);
  assert.equal(await make().pickMany([a]), undefined);
});

test("input passes its options, validateInput included", async () => {
  const validateInput = (v: string) => (v ? undefined : "empty");
  stub.answers.set("showInputBox", "typed");
  const got = await make().input({ title: "T", prompt: "P", placeHolder: "H", value: "V", password: true, ignoreFocusOut: true, validateInput });
  assert.equal(got, "typed");
  const { validateInput: check, ...rest } = last().args[0] as vscode.InputBoxOptions;
  assert.deepEqual(rest, { title: "T", prompt: "P", placeHolder: "H", value: "V", password: true, ignoreFocusOut: true });
  assert.deepEqual([await check!("x"), await check!("")], [undefined, "empty"]);
  await make().input({ title: "T" });
  assert.deepEqual(last().args[0], { title: "T" });
});

// VS Code draws the line under an input box as a notification's text: a chat's question there (Other…, Answer…), or
// what's wrong with what you typed, never becomes a link that runs a command
test("a chat's words in an input box's prompt are no link", async () => {
  const words = "Which one? See [the notes](command:workbench.action.terminal.sendSequence?x)";
  await make().input({ prompt: words, validateInput: async () => words });
  const { prompt, validateInput } = last().args[0] as vscode.InputBoxOptions;
  for (const said of [prompt, await validateInput!("x")]) {
    assert.ok(!String(said).includes("]("), String(said));
    assert.equal(String(said).replaceAll("\u200b", ""), words, "it reads the same");
  }
});

test("choose a folder: canSelectFolders, the default path and the open label", async () => {
  stub.answers.set("showOpenDialog", [vscode.Uri.file("/home/me/proj")]);
  const got = await make().choose({ kind: "folder", title: "Where", openLabel: "Start Chat Here", defaultPath: "/home/me" });
  assert.deepEqual(got, ["/home/me/proj"]);
  const o = last().args[0] as { canSelectFolders: boolean; canSelectFiles: boolean; canSelectMany: boolean; defaultUri: vscode.Uri; openLabel: string; title: string };
  assert.equal(o.canSelectFolders, true);
  assert.equal(o.canSelectFiles, false);
  assert.equal(o.canSelectMany, false);
  assert.equal(o.defaultUri.fsPath, "/home/me");
  assert.equal(o.openLabel, "Start Chat Here");
  assert.equal(o.title, "Where");
  stub.answers.set("showOpenDialog", undefined);
  assert.equal(await make().choose({ kind: "folder" }), undefined);
  stub.answers.set("showOpenDialog", []);
  assert.equal(await make().choose({ kind: "folder" }), undefined);
});

test("saveTo: the save dialog at this computer's default path, its label and filters; only this computer's path back", async () => {
  stub.answers.set("showSaveDialog", vscode.Uri.file("/home/me/Pictures/plot.png"));
  const filters = { "PNG picture": ["png"] };
  assert.equal(await make().saveTo({ defaultPath: "/home/me/Downloads/plot.png", title: "Save Picture As", filters }), "/home/me/Pictures/plot.png");
  const o = last().args[0] as { defaultUri: vscode.Uri; title: string; filters: unknown; saveLabel?: string };
  assert.equal(o.defaultUri.scheme, "file");
  assert.equal(o.defaultUri.fsPath, "/home/me/Downloads/plot.png");
  assert.equal(o.title, "Save Picture As");
  assert.deepEqual(o.filters, filters);
  assert.equal("saveLabel" in o, false);
  stub.answers.set("showSaveDialog", undefined);
  assert.equal(await make().saveTo({ defaultPath: "/home/me/a.png" }), undefined, "Escape");
  // (a Remote window's dialog can pick the remote's: not this computer's file, so none)
  stub.answers.set("showSaveDialog", vscode.Uri.from({ scheme: "vscode-remote", authority: "ssh-remote+box", path: "/srv/a.png" }));
  assert.equal(await make().saveTo({ defaultPath: "/home/me/a.png" }), undefined);
});

test("choose on the remote uses the remote scheme", async () => {
  stub.env.remoteName = "ssh-remote";
  stub.setWorkspaceFolders([{ name: "proj", uri: vscode.Uri.from({ scheme: "vscode-remote", authority: "ssh-remote+box", path: "/srv/proj" }) }]);
  stub.answers.set("showOpenDialog", [vscode.Uri.from({ scheme: "vscode-remote", authority: "ssh-remote+box", path: "/srv/other" })]);
  const got = await make().choose({ kind: "folder", onRemote: true, defaultPath: "/home/you" });
  assert.deepEqual(got, ["/srv/other"]);
  const uri = (last().args[0] as { defaultUri: vscode.Uri }).defaultUri;
  assert.equal(uri.scheme, "vscode-remote");
  assert.equal(uri.authority, "ssh-remote+box");
  assert.equal(uri.path, "/home/you");
  // no folder open to borrow a scheme from: VS Code picks the start
  stub.setWorkspaceFolders(undefined);
  await make().choose({ kind: "folder", onRemote: true, defaultPath: "/home/you" });
  assert.equal((last().args[0] as { defaultUri?: unknown }).defaultUri, undefined);
});

test("choose files with filters and many", async () => {
  stub.answers.set("showOpenDialog", [vscode.Uri.file("/a.png"), vscode.Uri.file("/b.jpg")]);
  const filters = { Pictures: ["png", "jpg"] };
  const got = await make().choose({ kind: "file", many: true, filters });
  assert.deepEqual(got, ["/a.png", "/b.jpg"]);
  const o = last().args[0] as { canSelectFiles: boolean; canSelectFolders: boolean; canSelectMany: boolean; filters: unknown };
  assert.equal(o.canSelectFiles, true);
  assert.equal(o.canSelectFolders, false);
  assert.equal(o.canSelectMany, true);
  assert.deepEqual(o.filters, filters);
});

test("progress uses the window or a notification", async () => {
  const host = make();
  assert.equal(await host.progress({ where: "window", title: "Working" }, async () => 5), 5);
  assert.deepEqual(last().args[0], { location: vscode.ProgressLocation.Window, title: "Working" });
  assert.equal(await host.progress({ where: "notification", title: "Installing" }, async () => "done"), "done");
  assert.deepEqual(last().args[0], { location: vscode.ProgressLocation.Notification, title: "Installing" });
});

// (the stub reads overrides only through getConfiguration("talpyDen"): another section would give the fallback)
test("settings get reads talpyDen.<key>, update writes the global scope, inspect reads talpyDen's", async () => {
  const host = make();
  stub.overrides.set("chatTextScale", 1.5);
  stub.sectionValues.set("editor.chatTextScale", 9);
  assert.equal(host.settings.get("chatTextScale", 1), 1.5);
  assert.equal(host.settings.get("nothingSet", "dflt"), "dflt");
  await host.settings.update("chatTextScale", 2);
  assert.deepEqual(last(), { method: "config.update", args: ["talpyDen", "chatTextScale", 2, vscode.ConfigurationTarget.Global] });
  stub.answers.set("config.inspect", { globalValue: 1, workspaceValue: 2, workspaceFolderValue: 3, defaultValue: 0 });
  assert.deepEqual(host.settings.inspect("chatTextScale"), { global: 1, workspace: 2, workspaceFolder: 3 });
  assert.deepEqual(last(), { method: "config.inspect", args: ["talpyDen", "chatTextScale"] });
  // a declared setting set nowhere: VS Code says its default only
  stub.answers.set("config.inspect", { key: "talpyDen.chatTextScale", defaultValue: 1 });
  assert.deepEqual(host.settings.inspect("chatTextScale"), { global: undefined, workspace: undefined, workspaceFolder: undefined });
  stub.answers.set("config.inspect", undefined);
  assert.equal(host.settings.inspect("chatTextScale"), undefined);
});

test("settings onDidChange fires with the changed talpyDen keys", () => {
  const host = make();
  const got: string[][] = [];
  const sub = host.settings.onDidChange((keys) => got.push(keys));
  stub.changeSettings("talpyDen.chatTextScale");
  assert.deepEqual(got, [["chatTextScale"]]);
  stub.changeSettings("editor.fontSize");
  assert.equal(got.length, 1);
  stub.changeSettings("talpyDen.chatTextScale", "talpyDen.diffSideBySide", "files.exclude");
  assert.deepEqual(got[1].sort(), ["chatTextScale", "diffSideBySide"]);
  sub.dispose();
  stub.changeSettings("talpyDen.chatTextScale");
  assert.equal(got.length, 2);
});

test("settings other reads another section", () => {
  const host = make();
  stub.sectionValues.set("terminal.integrated.fontFamily", "Fira");
  assert.equal(host.settings.other("terminal.integrated", "fontFamily", ""), "Fira");
  assert.equal(host.settings.other("editor", "fontFamily", "mono"), "mono");
});

test("focus mirrors window state and fires on change", () => {
  const host = make();
  stub.setWindowFocused(false);
  assert.equal(host.focus.focused, false);
  const got: boolean[] = [];
  host.focus.onDidChange((f) => got.push(f));
  stub.setWindowFocused(true);
  assert.equal(host.focus.focused, true);
  stub.setWindowFocused(false);
  assert.deepEqual(got, [true, false]);
});

test("inUse is the window's `active` when VS Code says it, else its focus, and fires on every window state", () => {
  const host = make();
  const got: boolean[] = [];
  host.focus.onDidChangeUse((u) => got.push(u));
  assert.equal(host.focus.inUse, false);
  stub.setWindowFocused(true);
  assert.equal(host.focus.inUse, true, "no `active`: the focus");
  stub.setWindowState({ focused: true, active: false });
  assert.equal(host.focus.inUse, false, "focused but not used lately");
  stub.setWindowState({ focused: false, active: true });
  assert.equal(host.focus.inUse, true, "used lately, the focus elsewhere");
  stub.setWindowState({ focused: false, active: true });
  assert.deepEqual(got, [true, false, true, true], "each window state told, the same one too");
});

// (dispose(): the extension's deactivate; a test's host, after it. make's: disposed after the test also when it
// fails before its own dispose(); a second dispose() takes nothing more off)
test("dispose takes the host off VS Code's events, and its listeners hear nothing more", () => {
  const before = stub.listening();
  const host = make();
  assert.deepEqual(stub.listening(), { settings: before.settings + 1, windowState: before.windowState + 1, folders: before.folders + 1 });
  const heard: string[] = [];
  host.settings.onDidChange(() => heard.push("settings"));
  host.focus.onDidChange(() => heard.push("focus"));
  host.focus.onDidChangeUse(() => heard.push("use"));
  host.onDidChangeWorkspaceFolders(() => heard.push("folders"));
  stub.setWindowFocused(true);
  assert.deepEqual(heard, ["focus", "use"]);
  host.dispose();
  assert.deepEqual(stub.listening(), before);
  stub.changeSettings("talpyDen.chatTextScale");
  stub.setWindowFocused(false);
  stub.setWorkspaceFolders([{ name: "proj", uri: vscode.Uri.file("/home/me/proj") }]);
  assert.deepEqual(heard, ["focus", "use"]);
});

// One change of the window's state: the focus is told before the use, whichever was listened to first (host.ts)
test("for one window state change, onDidChange fires before onDidChangeUse", () => {
  const host = make();
  const heard: string[] = [];
  host.focus.onDidChangeUse((u) => heard.push(`use ${u}`));
  host.focus.onDidChange((f) => heard.push(`focus ${f}`));
  stub.setWindowFocused(true);
  stub.setWindowFocused(false);
  assert.deepEqual(heard, ["focus true", "use true", "focus false", "use false"]);
});

// (comingBack.ts: a real Notifier and Dashboard on this host)
test("coming back to the window: it claims the lead, away's digest shows, then what finished unseen is cleared", () => {
  const host = make();
  const { order, digest, unseen } = comingBack(host, (focused) => stub.setWindowFocused(focused));
  assert.deepEqual(order, ["claim", "back", "digest", "unseen cleared"]);
  assert.match(digest, /^While you were away \(10m\): Needs you: /);
  assert.deepEqual(unseen, [1, 0]);
});

test("message gives back the very item clicked, or the string clicked", async () => {
  const host = make();
  const same = [{ title: "Open", n: 1 }, { title: "Draft", n: 2 }, { title: "Open", n: 3 }];
  stub.answers.set("showWarningMessage", (_t: string, _o: unknown, ...items: unknown[]) => items[2]);
  assert.equal(await host.message("warning", "Which?", undefined, ...same), same[2], "the last Open, not the first");
  stub.answers.set("showInformationMessage", (_t: string, _o: unknown, ...items: unknown[]) => items[1]);
  assert.equal(await host.message("info", "Which?", undefined, "A", "B"), "B");
});

// actions' findChat (it searches as you type, its headings fold, its title bar button folds or unfolds them all)
// and pickHosts (several picked, Reload)
test("quickPick shows the caller's items and title bar buttons as VS Code's, and hands back the caller's own", () => {
  const host = make();
  const qp = host.quickPick<PickItem & { id?: number }>({ title: "Find a Chat", placeHolder: "Words", many: true, matchOnDescription: true, matchOnDetail: true, sortByLabel: false });
  const shown = stub.recorded.quickPicks.at(-1)!;
  assert.deepEqual([shown.title, shown.placeholder, shown.canSelectMany, shown.matchOnDescription, shown.matchOnDetail, shown.sortByLabel],
    ["Find a Chat", "Words", true, true, true, false]);
  const heading = { label: "SSH hosts", separator: true };
  const lab = { label: "lab", icon: "server", description: "me@lab", id: 1 };
  const box = { label: "box", alwaysShow: true, id: 2 };
  qp.items = [heading, lab, box];
  assert.deepEqual(shown.items.map((i) => [i.label, i.kind, i.iconPath, i.description, i.alwaysShow]), [
    ["SSH hosts", vscode.QuickPickItemKind.Separator, undefined, undefined, undefined],
    ["lab", undefined, new vscode.ThemeIcon("server"), "me@lab", undefined],
    ["box", undefined, undefined, undefined, true],
  ]);
  assert.equal(qp.items[1], lab, "the caller's own");
  qp.selectedItems = [box];
  qp.activeItems = [lab];
  assert.deepEqual([shown.selectedItems, shown.activeItems], [[shown.items[2]], [shown.items[1]]]);
  assert.equal(qp.selectedItems[0], box);
  // a title bar button: VS Code's, the same one each time it's set; pressed: the caller's own
  const reload = { icon: "refresh", tooltip: "Reload" };
  qp.buttons = [reload];
  const button = shown.buttons[0];
  assert.deepEqual(button, { iconPath: new vscode.ThemeIcon("refresh"), tooltip: "Reload" });
  qp.buttons = [];
  qp.buttons = [reload];
  assert.equal(shown.buttons[0], button);
  const pressed: unknown[] = [];
  qp.onDidTriggerButton((b) => pressed.push(b));
  shown.press(button);
  assert.equal(pressed[0], reload);
  // typed, ticked, accepted, closed
  const typed: string[] = [];
  const ticked: unknown[][] = [];
  let accepted = 0;
  let hidden = 0;
  qp.onDidChangeValue((v) => typed.push(v));
  qp.onDidChangeSelection((items) => ticked.push([...items]));
  qp.onDidAccept(() => accepted++);
  qp.onDidHide(() => hidden++);
  shown.type("la");
  shown.select([shown.items[1], shown.items[2]]);
  assert.deepEqual(typed, ["la"]);
  assert.equal(ticked[0][0], lab);
  assert.equal(ticked[0][1], box);
  // what VS Code hands back of an earlier set (the list or the buttons changed meanwhile): still the caller's
  const earlier = shown.items[1];
  qp.items = [box];
  qp.buttons = [];
  shown.select([earlier]);
  shown.press(button);
  assert.equal(ticked[1][0], lab);
  assert.equal(pressed[1], reload);
  qp.busy = true;
  qp.keepScrollPosition = true;
  assert.deepEqual([shown.busy, shown.keepScrollPosition, qp.busy, qp.keepScrollPosition], [true, true, true, true]);
  qp.show();
  assert.equal(shown.visible, true);
  shown.accept();
  qp.hide();
  qp.dispose();
  assert.deepEqual([accepted, hidden, shown.disposed], [1, 1, true]);
});

// (actions' newChat lists this computer's folders, or in a Remote-SSH window its host's, and newChatHere
// finds one by the URI Talpy Chat's empty view hands back)
test("workspaceFolders lists names, paths, whether each is the window's host's, and URIs, and tells of changes", () => {
  const host = make();
  assert.deepEqual(host.workspaceFolders(), []);
  let changes = 0;
  host.onDidChangeWorkspaceFolders(() => changes++);
  const remote = vscode.Uri.from({ scheme: "vscode-remote", authority: "ssh-remote+lab", path: "/srv/app" });
  stub.setWorkspaceFolders([{ name: "proj", uri: vscode.Uri.file("/home/me/proj") }, { name: "app", uri: remote }]);
  assert.deepEqual(host.workspaceFolders(), [
    { name: "proj", path: "/home/me/proj", remote: false, uri: vscode.Uri.file("/home/me/proj").toString() },
    { name: "app", path: "/srv/app", remote: true, uri: remote.toString() },
  ]);
  assert.equal(changes, 1);
});

test("environment mirrors remoteName and web", () => {
  const host = make();
  assert.equal(host.environment.remoteName, undefined);
  assert.equal(host.environment.web, false);
  stub.env.remoteName = "ssh-remote";
  stub.env.uiKind = stub.UIKind.Web;
  assert.equal(host.environment.remoteName, "ssh-remote");
  assert.equal(host.environment.web, true);
  assert.equal(host.environment.variables, process.env, "its helpers' environment: the extension host process's own");
});

test("environment's sessionId is this window's own (VS Code's env.sessionId)", () => {
  const host = make();
  stub.env.sessionId = "5c0d1a2b-window";
  assert.equal(host.environment.sessionId, "5c0d1a2b-window");
  stub.env.sessionId = undefined;
  assert.equal(host.environment.sessionId, "", "none: empty, as the dashboard took it");
});

test("environment's remoteAuthority is the remote the window has open, read anew each time", () => {
  const host = make();
  const remoteFolder = (authority: string) => [{ name: "app", uri: vscode.Uri.from({ scheme: "vscode-remote", authority, path: "/home/me/app" }) }];
  assert.equal(host.environment.remoteAuthority, undefined);
  stub.env.remoteName = "ssh-remote";
  stub.setWorkspaceFolders(remoteFolder("ssh-remote+lab"));
  assert.equal(host.environment.remoteAuthority, "ssh-remote+lab");
  stub.setWorkspaceFolders(remoteFolder("ssh-remote+other"));
  assert.equal(host.environment.remoteAuthority, "ssh-remote+other");
  // (a Dev Containers window: its container's)
  stub.env.remoteName = "dev-container";
  stub.setWorkspaceFolders(remoteFolder("dev-container+6170"));
  assert.equal(host.environment.remoteAuthority, "dev-container+6170");
  // a remote window with nothing of the remote open, and a remote it doesn't know (WSL)
  stub.setWorkspaceFolders([{ name: "here", uri: vscode.Uri.file("/home/me/here") }]);
  assert.equal(host.environment.remoteAuthority, undefined);
  stub.env.remoteName = "wsl";
  stub.setWorkspaceFolders(remoteFolder("wsl+Ubuntu"));
  assert.equal(host.environment.remoteAuthority, undefined);
});

test("openFile, revealFile, openSettings and showView run their VS Code commands", async () => {
  const host = make();
  await host.openFile("/home/me/a.md");
  assert.equal(last().args[0], "vscode.open");
  assert.equal((last().args[1] as vscode.Uri).fsPath, "/home/me/a.md");
  await host.revealFile("/home/me/a.md");
  assert.equal(last().args[0], "revealFileInOS");
  assert.equal((last().args[1] as vscode.Uri).fsPath, "/home/me/a.md");
  await host.openSettings("talpyDen.chatTextScale");
  assert.deepEqual(last().args, ["workbench.action.openSettings", "talpyDen.chatTextScale"]);
  await host.showView();
  assert.deepEqual(last().args, ["talpyDen.view.focus"]);
  // the Agents page: Talpy Den's own, in a tab
  const asked: unknown[] = [];
  host.shows({ dialogPage: async () => undefined, showAgents: (at) => void asked.push(at), showOldChats: () => void asked.push("old chats") });
  const calls = stub.calls.length;
  await host.openSettings("agents:");
  await host.openSettings("addAgent:lab");
  await host.openSettings("oldChats:"); // (and Old Chats)
  assert.deepEqual([asked, stub.calls.length], [[{}, { add: "lab" }, "old chats"], calls]);
});

// New Chat… on one of the window's pages (which one: pageDialogs.test.ts). Its Choose a Folder…: VS Code's folder dialog,
// on the machine of the agent picked: a Remote-SSH window's host's own files for it, this computer's for this one
test("New Chat… is drawn on a page; its folder dialog is on the machine picked, and keeps no other machine's folder", async () => {
  const host = make();
  const page = new PageDialogs("dashboard", { tab: () => false, visible: () => true, show() {}, send: (m) => void sent.push(m) });
  const sent: DialogHostMessage[] = [];
  page.take({ type: "ready" });
  host.shows({ dialogPage: async () => page, showAgents() {}, showOldChats() {} });
  const entry = (id: string, machine: string, homeDir: string) => ({ id, machine, account: { other: "choose", homeDir } });
  const form = { title: "New Chat", entries: [entry("a", "", "/home/me"), entry("b", "box", "/home/you")] } as unknown as NewChatForm;
  const remote = (p: string) => vscode.Uri.from({ scheme: "vscode-remote", authority: "ssh-remote+box", path: p });
  stub.setWorkspaceFolders([{ name: "proj", uri: remote("/srv/proj") }]);
  const asking = host.newChatDialog(form);
  await new Promise((r) => setTimeout(r, 0));
  const id = sent.flatMap((m) => (m.type === "dialog" ? [m.dialog.id] : []))[0];
  const chosen = async (from: string, picked: vscode.Uri) => {
    stub.answers.set("showOpenDialog", [picked]);
    const before = sent.length;
    page.take({ type: "dialogChoose", id, entry: from });
    await new Promise((r) => setTimeout(r, 0));
    const at = (last().args[0] as { defaultUri: vscode.Uri }).defaultUri;
    return [at.scheme, at.path, ...sent.slice(before).flatMap((m) => (m.type === "dialogUpdate" ? [m.chosen] : []))];
  };
  assert.deepEqual(await chosen("a", vscode.Uri.file("/home/me/app")), ["file", os.homedir(), { machine: "", path: "/home/me/app" }]);
  assert.deepEqual(await chosen("a", remote("/srv/app")), ["file", os.homedir()], "a folder of the host isn't this computer's");
  assert.deepEqual(await chosen("b", remote("/srv/app")), ["vscode-remote", "/home/you", { machine: "box", path: "/srv/app" }]);
  assert.deepEqual(await chosen("b", vscode.Uri.file("/home/me/app")), ["vscode-remote", "/home/you"], "nor this computer's (Show Local) the host's");
  // its core gone: dismissed, and the page's dialog closed; the next session's shows
  host.closeDialogs();
  assert.equal(await asking, undefined);
  assert.equal(sent.at(-1)?.type, "dialogClose");
  void host.newChatDialog(form);
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(sent.filter((m) => m.type === "dialog").length, 2);
});

// (accountSwitch: Claude Code's panel takes the account it was switched to when the window starts again)
test("reloadWindow runs VS Code's reload command", async () => {
  const host = make();
  await host.reloadWindow();
  assert.deepEqual(last(), { method: "executeCommand", args: ["workbench.action.reloadWindow"] });
});

test("clipboard reads and writes", async () => {
  const host = make();
  await host.clipboard.write("copied");
  assert.equal(await host.clipboard.read(), "copied");
});

// A Uri's query is decoded, and VS Code opens it with its &, + and # bare: a sign-in's state or return address would
// arrive changed. A string VS Code opens as it's written
test("openExternal opens a web link as it was shown, its escapes kept", async () => {
  const link = "https://login.example/authorize?state=a%2Bb&return=https%3A%2F%2Fx.example%2F%3Fp%3D1%26q%3D2";
  assert.equal(await make().openExternal(link), true);
  assert.equal(last().args[0], link);
});

// What the app opens outside (safeExternal: a web link as written, as the URL parser writes it), and VS Code's own two:
// Claude Code's link to a chat in its panel; nothing else. A file here (a page or PDF Claude made) is openInApp's
test("openExternal opens a web link as the app does, and VS Code's own link; a file is openInApp's", async () => {
  const host = make();
  const opened = () => stub.calls.filter((c) => c.method === "openExternal").map((c) => (typeof c.args[0] === "string" ? c.args[0] : (c.args[0] as { path: string }).path));
  const before = opened().length;
  for (const url of ["HTTPS://Example.com/a", "vscode://anthropic.claude-code/open?session=c1"]) assert.equal(await host.openExternal(url), true, url);
  for (const url of ["javascript:alert(1)", "http:/example.com", " https://example.com", "vscode://other.ext/run", "file://lab/share/x", "file:///home/me/report.pdf", "command:workbench.action.terminal.new", "data:text/html,x"])
    assert.equal(await host.openExternal(url), false, url);
  assert.deepEqual(opened().slice(before), ["https://example.com/a", "vscode://anthropic.claude-code/open?session=c1"]);
  assert.equal(await host.openInApp("/home/me/my report #2.pdf"), true);
  assert.deepEqual([stub.calls.filter((c) => c.method === "openExternal").at(-1)?.args[0]].map((u) => [(u as vscode.Uri).scheme, (u as vscode.Uri).fsPath]),
                   [["file", "/home/me/my report #2.pdf"]]);
});

test("statusMessage sets the status bar message", () => {
  make().statusMessage("Copied", 2500);
  assert.deepEqual(last(), { method: "setStatusBarMessage", args: ["Copied", 2500] });
});

test("settings update writes the scope it's given, global by default", async () => {
  const host = make();
  await host.settings.update("reopenIn", "talpy");
  assert.equal(last().args[3], vscode.ConfigurationTarget.Global);
  await host.settings.update("reopenIn", "talpy", "global");
  assert.equal(last().args[3], vscode.ConfigurationTarget.Global);
  await host.settings.update("reopenIn", "talpy", "workspace");
  assert.deepEqual(last().args, ["talpyDen", "reopenIn", "talpy", vscode.ConfigurationTarget.Workspace]);
  await host.settings.update("reopenIn", "talpy", "workspaceFolder");
  assert.equal(last().args[3], vscode.ConfigurationTarget.WorkspaceFolder);
});

test("settings updateOther writes another section's key globally", async () => {
  await make().settings.updateOther("claudeCode", "environmentVariables", [{ name: "A", value: "b" }]);
  assert.deepEqual(last(), { method: "config.update", args: ["claudeCode", "environmentVariables", [{ name: "A", value: "b" }], vscode.ConfigurationTarget.Global] });
});

test("settings watchOther fires with the touched keys only", () => {
  const host = make();
  const got: string[][] = [];
  const sub = host.settings.watchOther(["editor.fontFamily", "terminal.integrated.fontFamily"])((keys) => got.push(keys));
  stub.changeSettings("files.exclude");
  assert.equal(got.length, 0);
  stub.changeSettings("terminal.integrated.fontFamily");
  assert.deepEqual(got, [["terminal.integrated.fontFamily"]]);
  stub.changeSettings("editor.fontFamily", "terminal.integrated.fontFamily");
  assert.deepEqual(got[1], ["editor.fontFamily", "terminal.integrated.fontFamily"]);
  sub.dispose();
  stub.changeSettings("editor.fontFamily");
  assert.equal(got.length, 2);
});

test("choose with localOnly keeps only this computer's files", async () => {
  const remote = vscode.Uri.from({ scheme: "vscode-remote", authority: "ssh-remote+box", path: "/srv/a.png" });
  stub.answers.set("showOpenDialog", [vscode.Uri.file("/home/me/b.png"), remote]);
  assert.deepEqual(await make().choose({ kind: "file", many: true, localOnly: true }), ["/home/me/b.png"]);
  assert.deepEqual(await make().choose({ kind: "file", many: true }), ["/home/me/b.png", "/srv/a.png"]);
  stub.answers.set("showOpenDialog", [remote]);
  assert.equal(await make().choose({ kind: "file", localOnly: true }), undefined);
});

test("state reads and writes the Memento it's given (the extension's globalState), by key; none: nothing is kept", async () => {
  const kept = new Map<string, unknown>([["talpyDen.sideQuestions.pick", "haiku"]]);
  const memento = {
    keys: () => [...kept.keys()],
    get: (key: string, fallback?: unknown) => (kept.has(key) ? kept.get(key) : fallback),
    update: async (key: string, value: unknown) => void kept.set(key, value),
  };
  const host = make(memento as unknown as vscode.Memento);
  assert.equal(host.state.get("talpyDen.sideQuestions.pick", ""), "haiku");
  assert.equal(host.state.get<boolean | undefined>("talpyDen.sideQuestions.open", undefined), undefined);
  await host.state.update("talpyDen.sideQuestions.open", true);
  assert.equal(kept.get("talpyDen.sideQuestions.open"), true);
  assert.equal(host.state.get("talpyDen.sideQuestions.open", false), true);
  assert.deepEqual(host.state.keys(), ["talpyDen.sideQuestions.pick", "talpyDen.sideQuestions.open"], "the Memento's keys");
  const none = make();
  await none.state.update("talpyDen.sideQuestions.open", true);
  assert.equal(none.state.get("talpyDen.sideQuestions.open", false), false);
  assert.deepEqual(none.state.keys(), []);
});

test("log writes to the output channel", () => {
  const host = make();
  host.log.info("a");
  host.log.warn("b");
  host.log.error("c");
  assert.deepEqual(logLines, ["info a", "warn b", "error c"]);
});
