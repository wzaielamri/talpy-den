// A window's host across the connection (core/src/remote): RemoteHost in the core, serveHost in the window. The
// contract (hostContract.ts) runs twice: on FakeHost itself, and on RemoteHost <-> serveHost(FakeHost) over
// connectionPair. Then what only a connection has: a drop with dialogs open, a selection crossing new items on
// the way, the kind of window the hello names, the state VS Code's windows share, the keys of other sections a
// hello must carry, the order at connect, and the desktop's fonts the app's window finds reaching the core's chats.

import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, test } from "node:test";
import type { Actions } from "../src/actions";
import type { Backend } from "../src/agents/claudeCode/backend";
import { SettingsFile } from "../src/app/settingsFile";
import { ChatPanes } from "../src/chatPanes";
import type { Dashboard } from "../src/dashboard";
import { Emitter, type Disposable } from "../src/events";
import { type HostSettings, OTHER_SETTINGS, type PickButton, type PickItem } from "../src/host";
import type { DesktopFontKey } from "../src/platform/linux/fonts";
import type { Connection } from "../src/protocol/connection";
import { clientHello, coreHello, welcome, type WindowHello } from "../src/protocol/hello";
import { tellCore } from "../src/remote/methods";
import { RemoteHost, SharedState } from "../src/remote/remoteHost";
import { serveHost, type ServedHost } from "../src/remote/serveHost";
import { CHAT_FONT_KEYS } from "../src/settings";
import { demoState } from "../src/shared/demo";
import type { ChatRef } from "../src/shared/types";
import { FakeHost } from "./fakeHost";
import { CONTRACT_KEYS, hostContract } from "./hostContract";
import { FakeEditor, FakeSurfaces, FakeTerminals } from "./support/fakePorts";
import { connectionPair } from "./support/pair";
import { repoPath } from "./support/repo";

// The hello's parts that aren't the host's (the ports', Task 8)
const PORTS_PART: Pick<WindowHello, "editor" | "chats" | "pages"> = {
  editor: { claudeCodeInstalled: false, localPanelConfigDir: "", localPanelProfileKey: "" }, chats: { openLater: false, sideBar: false, sideShown: false, sideMade: false }, pages: [],
};

// (each test's connections closed, its hosts disposed, after it)
const made: Disposable[] = [];
afterEach(() => {
  for (const d of made.splice(0).reverse()) d.dispose();
});

const turns = async (n = 10) => {
  for (let i = 0; i < n; i++) await new Promise<void>((done) => setImmediate(done));
};

interface Connected { host: RemoteHost; fake: FakeHost; served: ServedHost; win: Connection; core: Connection; settle(): Promise<void> }

// One round trip from the core: what either end sent before it has arrived
function settler(win: Connection, core: Connection): () => Promise<void> {
  made.push(win.handle("test.settle", () => null));
  return async () => {
    await core.request("test.settle");
  };
}

// A window (FakeHost, served) and the core's host of it, joined in the order a VS Code window and the core join
// (Task 11): serveHost first, the hello from its snapshot, RemoteHost from the hello, then start() (started:
// false leaves that to the test)
function connect(options: { prepare?: (fake: FakeHost) => void; shared?: SharedState; started?: boolean; client?: "app" } = {}): Connected {
  const fake = options.client === "app" ? new FakeHost({ client: "app", notices: true }) : new FakeHost();
  options.prepare?.(fake);
  const [win, core] = connectionPair();
  made.push(win, core);
  const settle = settler(win, core);
  const served = serveHost(win, fake, CONTRACT_KEYS);
  const host = new RemoteHost(core, { ...served.snapshot(), ...PORTS_PART }, options.shared ?? new SharedState(), fake.environment.client);
  made.push(served, host);
  if (options.started !== false) served.start();
  return { host, fake, served, win, core, settle };
}

hostContract("in-process", (prepare) => {
  const fake = new FakeHost();
  prepare?.(fake);
  return { host: fake, fake, settle: () => turns(1) };
});

hostContract("connected", (prepare) => connect({ prepare }));

test("a dialog open when the connection drops resolves as cancelled", async () => {
  const unhandled: unknown[] = [];
  const onUnhandled = (err: unknown) => void unhandled.push(err);
  process.on("unhandledRejection", onUnhandled);
  try {
    const { host, fake, win, settle } = connect();
    // the window's dialogs stay open: nobody answers them
    const never = () => new Promise<never>(() => undefined);
    fake.message = never;
    fake.pick = never;
    fake.pickMany = never;
    fake.input = never;
    fake.choose = never;
    fake.clipboard.read = never;
    fake.openExternal = never;
    fake.settings.update = never;
    let windowProgress = "not started";
    fake.progress = <R>(_o: unknown, task: () => Promise<R>) => {
      windowProgress = "shown";
      return task().then((v) => {
        windowProgress = "ended";
        return v;
      });
    };
    let release = () => undefined as void;
    const released = new Promise<void>((done) => (release = done));
    const progress = host.progress({ where: "notification", title: "Switching accounts" }, async () => {
      await released;
      return "done";
    });
    const qp = host.quickPick({ title: "Find a Chat" });
    let hidden = 0;
    qp.onDidHide(() => hidden++);
    qp.show();
    const dialogs = [
      host.message("info", "Open it?", undefined, "Open"), host.pick([{ label: "a" }]), host.pickMany([{ label: "a" }]),
      host.input({ prompt: "Name", validateInput: () => null }), host.choose({ kind: "folder" }),
    ];
    const clip = host.clipboard.read();
    const external = assert.rejects(host.openExternal("https://claude.ai"), { message: "closed: the other end closed" });
    const update = assert.rejects(host.settings.update("chatPets", 3), { message: "closed: the other end closed" });
    await settle();
    assert.deepEqual([windowProgress, fake.recorded.quickPicks.length], ["shown", 1]);
    win.close("the window went away");
    assert.deepEqual(await Promise.all(dialogs), [undefined, undefined, undefined, undefined, undefined], "as Escape");
    assert.equal(await clip, "");
    await external;
    await update;
    assert.equal(hidden, 1, "the pick list, as Escape closes it");
    assert.equal(fake.recorded.quickPicks[0].disposed, true, "and gone from the window");
    assert.equal(windowProgress, "ended", "the window's progress ended");
    // the task goes on in the core
    release();
    assert.equal(await progress, "done");
    // asked after the drop: cancelled at once
    assert.equal(await host.message("info", "Again?", undefined, "Yes"), undefined);
    assert.equal(await host.clipboard.read(), "");
    qp.dispose();
    assert.equal(hidden, 1);
    await turns();
    assert.deepEqual(unhandled, []);
  } finally {
    process.off("unhandledRejection", onUnhandled);
  }
});

// (the rows a test clicks are taken before the core's new items are set: a PassThrough may hand those to the
// window as they're written, and a row taken after would be of the new items)
test("a selection made just before the items changed comes back as the item clicked", async () => {
  const { host, fake, win, settle } = connect();
  type Item = PickItem & { n: number };
  let id = 0;
  made.push(win.on("qp.create", (p) => (id = (p as { id: number }).id)));
  const qp = host.quickPick<Item>({ title: "Find a Chat" });
  const first: Item[] = [{ label: "Fix the parser", n: 1 }, { label: "Write the docs", n: 2 }];
  qp.items = first;
  const ticked: (readonly Item[])[] = [];
  let accepted: Item | undefined;
  qp.onDidChangeSelection((items) => ticked.push(items));
  qp.onDidAccept(() => (accepted = qp.selectedItems[0]));
  qp.show();
  await settle();
  const shown = fake.recorded.quickPicks[0];
  // the search answers with new items as the user presses Enter on the second row: each crosses the other
  const clicked = shown.items[1];
  qp.items = [{ label: "Write the docs again", n: 3 }, { label: "Fix the parser", n: 4 }];
  shown.accept(clicked);
  await settle();
  assert.equal(ticked.length, 1);
  assert.equal(ticked[0][0], first[1], "the item clicked, of the items it was clicked in");
  assert.equal(accepted, first[1]);
  // two sets of items later, a row is too old to name anything: the window doesn't tell it, and the core drops
  // indices of a version it no longer keeps
  const old = shown.items[0];
  qp.items = [{ label: "a", n: 5 }];
  qp.items = [{ label: "b", n: 6 }];
  shown.select([old]);
  tellCore(win, "qp.selection", { id, version: 2, indices: [0] });
  await settle();
  assert.equal(ticked.length, 1, "dropped");
  assert.equal(qp.selectedItems[0], first[1]);
  // the one before the one shown is still kept
  tellCore(win, "qp.selection", { id, version: 3, indices: [0] });
  await settle();
  assert.equal(ticked.length, 2);
  assert.equal(ticked[1][0], qp.selectedItems[0]);
  assert.equal(qp.selectedItems[0].n, 5);
});

// (findChat swaps Unfold all for Fold all as its results come in: a press of the old one, crossing the swap on its
// way, is still the old one. The old button is taken before the swap: a PassThrough may hand the new buttons to the
// window as they're written)
test("a button pressed just as the buttons change comes back as the button pressed", async () => {
  const { host, fake, settle } = connect();
  const unfold: PickButton = { icon: "unfold", tooltip: "Unfold all" };
  const fold: PickButton = { icon: "fold", tooltip: "Fold all" };
  const qp = host.quickPick({ title: "Find a Chat" });
  const pressed: PickButton[] = [];
  qp.onDidTriggerButton((b) => pressed.push(b));
  qp.buttons = [unfold];
  qp.show();
  await settle();
  const shown = fake.recorded.quickPicks[0];
  const old = shown.buttons[0];
  qp.buttons = [fold];
  shown.press(old);
  await settle();
  assert.deepEqual(shown.buttons, [{ icon: "fold", tooltip: "Fold all" }], "the window shows the new one");
  assert.equal(pressed.length, 1);
  assert.equal(pressed[0], unfold, "the one pressed, the caller's own");
  shown.press(shown.buttons[0]);
  await settle();
  assert.equal(pressed[1], fold);
});

test("a value one window keeps is read by another", async () => {
  const shared = new SharedState();
  const one = connect({ shared, prepare: (f) => f.kept.set("talpyDen.sideQuestions.open", true) });
  const two = connect({ shared });
  assert.equal(two.host.state.get("talpyDen.sideQuestions.open", false), true, "the first window's hello");
  await one.host.state.update("talpyDen.sideQuestions.pick", "haiku");
  assert.equal(two.host.state.get("talpyDen.sideQuestions.pick", ""), "haiku");
  assert.deepEqual([...two.host.state.keys()].sort(), ["talpyDen.sideQuestions.open", "talpyDen.sideQuestions.pick"]);
  assert.equal(one.fake.kept.get("talpyDen.sideQuestions.pick"), "haiku", "written through the window that changed it");
  assert.equal(two.fake.kept.has("talpyDen.sideQuestions.pick"), false, "(VS Code shares globalState among its windows itself)");
  // a later hello wins
  connect({ shared, prepare: (f) => f.kept.set("talpyDen.sideQuestions.pick", "opus") });
  assert.equal(one.host.state.get("talpyDen.sideQuestions.pick", ""), "opus");
  assert.equal(two.host.state.get("talpyDen.sideQuestions.open", false), true);
});

// Which kind of window it is (VS Code's, or the app's) is the hello's client, not part of the window's snapshot
test("environment.client crosses from the hello", async () => {
  for (const client of ["app", "vscode"] as const) {
    const fake = new FakeHost({ client });
    const [win, core] = connectionPair();
    made.push(win, core);
    const served = serveHost(win, fake, CONTRACT_KEYS);
    made.push(served);
    const answered = clientHello(win, { client, settingsQuery: "@ext:talpy-den.talpy-den", window: { ...served.snapshot(), ...PORTS_PART } }, "b1", 5000);
    const heard = await coreHello(core, "b1", 5000);
    const host = new RemoteHost(core, heard.window, new SharedState(), heard.client);
    made.push(host);
    welcome(core, "b1", "session-1");
    await answered;
    assert.equal(host.environment.client, client);
  }
});

// A chat's notification with the desktop's touches crosses for the app's window alone: the core's host of a VS Code
// window has no notice (its toasts stay message's), an app's has, and withdraw; an answer that isn't one is null
test("notice and withdraw cross the connection for the app's window only", async () => {
  const code = connect();
  assert.deepEqual([code.host.notice, code.host.withdraw], [undefined, undefined], "VS Code's window: none");
  const app = connect({ prepare: undefined, client: "app" });
  assert.ok(app.host.notice && app.host.withdraw);
  const request = {
    key: "/fix-auth", kind: "waiting" as const, level: "warning" as const, title: "fix-auth needs your input", text: "fix-auth needs your input — Asks you",
    actions: ["Reply…", "Open"], icon: "/opt/talpy-den/resources/core/pets/notify-oncall.svg", reply: { placeholder: "Reply to fix-auth…", submit: "Send" },
  };
  app.fake.answer.notice = () => ({ reply: "go on" });
  assert.deepEqual(await app.host.notice(request), { reply: "go on" });
  assert.deepEqual(app.fake.notices, [request], "as the core asked it");
  app.fake.answer.notice = () => ({ action: 1 });
  assert.deepEqual(await app.host.notice(request), { action: 1 });
  app.fake.answer.notice = () => ({ action: 2 }); // (an index it has no action for)
  assert.equal(await app.host.notice(request), null);
  app.host.withdraw("/fix-auth");
  await app.settle();
  assert.deepEqual(app.fake.withdrawn, ["/fix-auth"]);
  // the connection closed with one open: null, as a closed dialog
  app.fake.answer.notice = () => new Promise(() => undefined);
  const open = app.host.notice(request);
  await app.settle();
  app.win.close("the window went away");
  assert.equal(await open, null);
});

// A value written that the window refuses to keep (its handler failed, or the connection closed first): the shared
// state holds what it held before, unless another write changed it since
test("a value the window couldn't keep is put back as it was", async () => {
  const shared = new SharedState();
  const one = connect({ shared, prepare: (f) => f.kept.set("talpyDen.sideQuestions.pick", "haiku") });
  one.fake.state.update = async () => {
    throw new Error("globalState refused it");
  };
  await assert.rejects(one.host.state.update("talpyDen.sideQuestions.pick", "opus"), /globalState refused it/);
  assert.equal(one.host.state.get("talpyDen.sideQuestions.pick", ""), "haiku", "the value before");
  await assert.rejects(one.host.state.update("talpyDen.sideQuestions.open", true));
  assert.equal(one.host.state.keys().includes("talpyDen.sideQuestions.open"), false, "a key it didn't have: gone again");
  // (another window wrote the key meanwhile: its value stays)
  const two = connect({ shared });
  let refuse!: (err: Error) => void;
  one.fake.state.update = () => new Promise<undefined>((_, reject) => (refuse = reject));
  const writing = one.host.state.update("talpyDen.sideQuestions.pick", "sonnet");
  await one.settle();
  await two.host.state.update("talpyDen.sideQuestions.pick", "fable");
  refuse(new Error("no"));
  await assert.rejects(writing);
  assert.equal(two.host.state.get("talpyDen.sideQuestions.pick", ""), "fable");
});

// A key of another section outside OTHER_SETTINGS, written: the window writes it, but this core never reads it back
// (other() reads its fallback), so it's said in the window's log, once, as other() says it
test("a key outside OTHER_SETTINGS written through updateOther is said in the log", async () => {
  const { host, fake, settle } = connect();
  await host.settings.updateOther("workbench", "colorTheme", "Dark");
  await host.settings.updateOther("workbench", "colorTheme", "Light");
  await settle();
  assert.deepEqual(fake.recorded.logs, [
    "warn workbench.colorTheme isn't in OTHER_SETTINGS (host.ts): a window across the connection doesn't tell it, so it reads as its fallback",
  ]);
});

function tsFiles(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? tsFiles(path.join(dir, e.name)) : e.name.endsWith(".ts") ? [path.join(dir, e.name)] : []);
}

// A connected window tells the core only OTHER_SETTINGS (its hello, window.other): a key read but not in it would
// read as its fallback there. The calls are generic (.other<string>("editor", "fontFamily", …)), so a bare
// `.other(` would find none; watchOther's keys come in as CHAT_FONT_KEYS, which chatPanes passes, not literals.
test("every key core reads through other() is in OTHER_SETTINGS", async () => {
  const read = new Set<string>();
  const written = new Set<string>();
  for (const file of tsFiles(repoPath("core/src"))) {
    const text = fs.readFileSync(file, "utf8");
    for (const m of text.matchAll(/\.other(?:<[^>]*>)?\(\s*"([^"]+)"\s*,\s*"([^"]+)"/g)) read.add(`${m[1]}.${m[2]}`);
    for (const m of text.matchAll(/updateOther\(\s*"([^"]+)"\s*,\s*"([^"]+)"/g)) written.add(`${m[1]}.${m[2]}`);
  }
  assert.ok(read.size > 0 && written.size > 0, `the scan finds the calls (read: ${[...read]}; written: ${[...written]})`);
  const found = new Set([...read, ...written, ...CHAT_FONT_KEYS]);
  const known: readonly string[] = OTHER_SETTINGS;
  assert.deepEqual([...found].filter((k) => !known.includes(k)), [], `found: ${[...found].sort().join(", ")}`);
  // (what one outside it would read as, connected: its fallback, and a warning in the window's log, once)
  const { host, fake, settle } = connect({ prepare: (f) => f.others.set("workbench.colorTheme", "Dark") });
  assert.equal(host.settings.other("workbench", "colorTheme", "fallback"), "fallback");
  assert.equal(host.settings.other("workbench", "colorTheme", "fallback"), "fallback");
  await settle();
  assert.deepEqual(fake.recorded.logs, [
    "warn workbench.colorTheme isn't in OTHER_SETTINGS (host.ts): a window across the connection doesn't tell it, so it reads as its fallback",
  ]);
});

test("a setting changed between the snapshot and the welcome still arrives", async () => {
  const fake = new FakeHost();
  fake.values.set("reopenIn", "terminal");
  const [win, core] = connectionPair();
  made.push(win, core);
  const settle = settler(win, core);
  // the window: serveHost first, the hello from its snapshot, start() on the welcome
  const served = serveHost(win, fake, CONTRACT_KEYS);
  made.push(served);
  const hello = { client: "vscode" as const, settingsQuery: "@ext:talpy-den.talpy-den", window: { ...served.snapshot(), ...PORTS_PART } };
  const started = clientHello(win, hello, "b1", 5000).then(() => served.start());
  // changed after the snapshot, before the welcome
  fake.set("reopenIn", "talpyChat");
  fake.setFocused(true);
  // the core: RemoteHost from the hello, then the welcome
  const heard = await coreHello(core, "b1", 5000);
  const host = new RemoteHost(core, heard.window, new SharedState(), heard.client);
  made.push(host);
  assert.deepEqual([host.settings.get("reopenIn", ""), host.focus.focused], ["terminal", false], "as the hello had it");
  const changed: string[][] = [];
  host.settings.onDidChange((keys) => changed.push(keys));
  // a request before the welcome is answered at once, and read after it's written (the window's events wait)
  await host.settings.update("chatPets", 4);
  assert.equal(host.settings.get("chatPets", 5), 4);
  assert.deepEqual(changed, []);
  welcome(core, "b1", "session-1");
  await started;
  await settle();
  assert.deepEqual([host.settings.get("reopenIn", ""), host.focus.focused], ["talpyChat", true]);
  assert.deepEqual(changed, [["reopenIn"], ["chatPets"]], "each change, in order");
});

// The app's window across the connection: the desktop's fonts its settings file answers (fonts.ts, found in the app's
// process) reach the core's ChatPanes as other settings do (window.other), and an open chat is told its new font, the
// terminal's and, with Chat font set to Interface font, the desktop's
test("a found font reaches the core and the open chats", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "talpy-den-fonts-connected-"));
  made.push({ dispose: () => fs.rmSync(dir, { recursive: true, force: true }) });
  const file = new SettingsFile(path.join(dir, "talpy-den", "settings.json"), "app", () => undefined);
  made.push(file);
  const changed = new Emitter<DesktopFontKey[]>();
  const fonts = { now: { terminal: "", ui: "" }, terminal: () => fonts.now.terminal, ui: () => fonts.now.ui, onDidChange: changed.event };
  made.push(file.useDesktopFonts(fonts));
  const fake = new FakeHost();
  (fake as { settings: HostSettings }).settings = file; // (the app's window: AppHost's settings are its settings file)
  const [win, core] = connectionPair();
  made.push(win, core);
  const settle = settler(win, core);
  const served = serveHost(win, fake, ["chatFont"]);
  const host = new RemoteHost(core, { ...served.snapshot(), ...PORTS_PART }, new SharedState(), "app");
  made.push(served, host);
  served.start();
  const surfaces = new FakeSurfaces();
  const state = demoState(Date.now());
  // (the chat test's stand-ins: chatPanes.core.test.ts setup)
  const dash = {
    opened() {}, state: () => state, refresh: async () => undefined, pollHost: async () => undefined, setActionError() {}, setActionInfo() {},
    onState: () => ({ dispose() {} }), onLive: () => ({ dispose() {} }), liveHook: false,
  } as unknown as Dashboard;
  const backend = { pane: async () => ({ ok: true, unchanged: true }) } as unknown as Backend;
  const actions = { canMoveToClaudeCode: () => false } as unknown as Actions;
  const panes = new ChatPanes(host, backend, dash, surfaces, actions, new FakeTerminals(), new FakeEditor());
  made.push(panes);
  panes.open({ key: "f-1", chatId: "f-1", sessionId: "f-1", profileDir: ".claude", name: "x" } as ChatRef);
  const surface = surfaces.opened[0];
  assert.equal(surface.page.font, "var(--vscode-editor-font-family, monospace)", "none found yet: the page's monospace");
  fonts.now.terminal = '"DejaVu Sans Mono", monospace';
  changed.fire(["terminal.integrated.fontFamily"]);
  await settle();
  assert.deepEqual(surface.of("font"), [{ type: "font", family: '"DejaVu Sans Mono", monospace' }]);
  // Interface font: none found yet, the page's own; then the desktop's, once found
  await host.settings.update("chatFont", "ui");
  await settle();
  fonts.now.ui = '"Noto Sans", sans-serif';
  changed.fire(["talpyDen.app.uiFontFamily"]);
  await settle();
  assert.deepEqual(surface.of("font").map((m) => m.family), ['"DejaVu Sans Mono", monospace', "", '"Noto Sans", sans-serif']);
  panes.open({ key: "f-2", chatId: "f-2", sessionId: "f-2", profileDir: ".claude", name: "y" } as ChatRef);
  assert.equal(surfaces.opened[1].page.font, '"Noto Sans", sans-serif', "the next chat's page starts with it");
});
