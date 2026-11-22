// The tray (src/main/tray.ts AppTray) on the Electron stub: the app's part of VS Code's status bar item. Its icon is
// Talpy in the overall state's pose (build/tray, drawn by build/trayIcons.mjs from VS Code's own glyphs), for the
// system's light or dark theme; its tooltip the item's label and lines; a click brings the dashboard up, or hides it;
// its menu the commands VS Code has for the same things, by their words. Closing the dashboard only hides it; Quit
// ends the session, then the app.

import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as path from "node:path";
import { test } from "node:test";
import type { AccountShown } from "../../core/src/accountSwitch";
import type { WindowView } from "../../core/src/ports";
import type { SessionCall } from "../../core/src/session";
import { demoState } from "../../core/src/shared/demo";
import { OVERALLS, type Overall, type ViewState } from "../../core/src/shared/types";
import { statusBarView } from "../../core/src/windowView";
import { AppPages } from "../src/main/dashboard";
import { Log } from "../src/main/log";
import { ElectronShell } from "../src/main/shell";
import { AppTray, quitApp } from "../src/main/tray";
import { app, BrowserWindow, nativeTheme, Tray } from "./electron-stub";

const APP = path.join(__dirname, "..", ".."); // (app/out/test: the app's folder)
const ICONS = path.join(APP, "build", "tray");
const NOW = 1_800_000_000_000;

function stateFile() {
  return { get: <T>(_key: string, fallback: T): T => fallback, update: async () => undefined };
}

function dashboard(): AppPages {
  return new AppPages(stateFile() as never, () => undefined);
}

// The window's view, as the core makes it: the status bar item's for state (an account named or none)
function view(state: ViewState, o: { needsYou?: boolean; account?: AccountShown | null } = {}): WindowView {
  return {
    status: statusBarView(state, o.account ?? null, true),
    badge: { waiting: 0, finished: 0 },
    context: { "talpyDen.needsYou": !!o.needsYou },
    planFiles: [],
    emptyChat: { folders: [] },
  };
}

// The demo's state with each chat in these states (none: no chat)
function withStates(...to: ("waiting" | "working" | "idle" | "done")[]): ViewState {
  const state: ViewState = structuredClone(demoState(NOW));
  let i = 0;
  for (const g of state.status?.groups ?? []) {
    const n = Math.max(0, Math.min(g.sessions.length, to.length - i));
    g.sessions = g.sessions.slice(0, n).map((s) => ({ ...s, state: to[i++] }));
  }
  state.hosts = [];
  return state;
}

function tray(o: { pages?: AppPages; quit?: () => void; iconDir?: string } = {}) {
  const ran: SessionCall[] = [];
  const asked = { quit: 0, settings: 0, usageBars: 0 };
  const pages = o.pages ?? dashboard();
  const made = new AppTray({
    pages, run: (call) => void ran.push(call), quit: o.quit ?? (() => void asked.quit++), setUpUsageBars: () => void asked.usageBars++,
    openSettings: () => void asked.settings++, iconDir: o.iconDir ?? ICONS,
  });
  return { tray: made, icon: Tray.made.at(-1)!, ran, asked, pages };
}

test("the icon follows the overall state, light or dark", () => {
  nativeTheme.shouldUseDarkColors = false;
  try {
    const t = tray();
    const icon = () => path.relative(ICONS, t.icon.image.path);
    assert.equal(icon(), "none-light.png", "before the first view: Talpy asleep");
    assert.equal(t.icon.image.isEmpty(), false);
    // (for a screen at twice the scale: the 44 px one beside it)
    const double = () => t.icon.image.representations.map((r) => `${r.scaleFactor} ${path.relative(ICONS, r.from)}`);
    assert.deepEqual(double(), ["2 none-light-2x.png"]);
    t.tray.show(view(withStates("working", "idle")));
    assert.equal(icon(), "working-light.png");
    t.tray.show(view(withStates("waiting", "working")));
    assert.equal(icon(), "waiting-light.png");
    nativeTheme.shouldUseDarkColors = true;
    nativeTheme.emit("updated");
    assert.equal(icon(), "waiting-dark.png", "the panel's text colour of a dark theme");
    assert.deepEqual(double(), ["2 waiting-dark-2x.png"]);
    t.tray.show(view(withStates("idle")));
    assert.equal(icon(), "idle-dark.png");
    // (the same pose again: the icon isn't set again)
    const set = t.icon.images;
    t.tray.show(view(withStates("idle")));
    nativeTheme.emit("updated");
    assert.equal(t.icon.images, set);
    // disposed: the icon is gone from the panel, and a change of theme reaches it no more
    t.tray.dispose();
    assert.equal(t.icon.isDestroyed(), true);
    nativeTheme.shouldUseDarkColors = false;
    nativeTheme.emit("updated");
    assert.equal(icon(), "idle-dark.png");
  } finally {
    nativeTheme.shouldUseDarkColors = false;
  }
});

// The item's label (what it says: the chats' summary, and with two accounts or more the one Claude runs on), then
// the hover's lines after the summary the label begins with (each account's usage, by name; a host not reachable);
// "(demo data)" as VS Code's hover says it
test("the tooltip has the status label and lines", () => {
  const t = tray();
  assert.equal(t.icon.tooltip, "Talpy Den");
  const state = { ...withStates("waiting", "working", "working"), demo: false };
  const group = state.status!.groups.find((g) => g.limits?.windows.length)!;
  const account: AccountShown = { name: group.name, group, tip: `Plain claude runs on ${group.title} (~/.claude), the default account.`, link: "Change the default account…" };
  const shown = view(state, { account });
  t.tray.show(shown);
  const { label, lines } = shown.status;
  assert.equal(label, `Talpy Den: 1 needs input · 2 working. ${account.tip}`);
  assert.ok(lines.length >= 2 && lines.slice(1).every((l) => !label.includes(l)), "lines past the summary");
  assert.equal(t.icon.tooltip, [label, ...lines.slice(1)].join("\n"));
  // the demo's: said
  const demo = view(withStates("working"));
  t.tray.show(demo);
  assert.equal(t.icon.tooltip, [demo.status.label, ...demo.status.lines.slice(1), "(demo data)"].join("\n"));
  // no state, its reason: the label says it all
  const none = view({ ...demoState(NOW), status: null, hosts: [], demo: false, errorText: "Couldn't read the chats: no python3" });
  t.tray.show(none);
  assert.equal(t.icon.tooltip, "Talpy Den: Couldn't read the chats: no python3");
});

test("the menu offers the chat that needs you only when one does", async () => {
  const t = tray();
  const labels = () => t.icon.menu!.labels();
  const plain = ["Open Talpy Den", "New Chat…", "Find a Chat…", "-", "Open Settings", "Quit Talpy Den"];
  assert.deepEqual(labels(), plain);
  t.tray.show(view(withStates("working")));
  assert.deepEqual(labels(), plain);
  const built = t.icon.menus;
  t.tray.show(view(withStates("waiting"), { needsYou: true }));
  assert.deepEqual(labels(), ["Open Talpy Den", "Go to the Chat That Needs You", "New Chat…", "Find a Chat…", "-", "Open Settings", "Quit Talpy Den"]);
  assert.equal(t.icon.menus, built + 1, "rebuilt as its items changed");
  t.tray.show(view(withStates("waiting", "working"), { needsYou: true }));
  assert.equal(t.icon.menus, built + 1, "not rebuilt while they stay");
  // each item does what VS Code's command of that name does (Open Talpy Den: its status item's click)
  for (const item of ["Go to the Chat That Needs You", "New Chat…", "Find a Chat…"]) t.icon.menu!.click(item);
  assert.deepEqual(t.ran, [{ call: "nextChat" }, { call: "newChat" }, { call: "findChat" }]);
  t.icon.menu!.click("Open Talpy Den");
  assert.equal(t.pages.visible && t.pages.focused, true);
  t.icon.menu!.click("Open Settings");
  t.icon.menu!.click("Quit Talpy Den");
  assert.deepEqual(t.asked, { quit: 1, settings: 1, usageBars: 0 });
  t.tray.show(view(withStates("working")));
  assert.deepEqual(labels(), plain);
  t.tray.dispose();
  t.pages.dispose();
});

test("a click shows the dashboard, or hides it when it has the focus", async () => {
  const t = tray();
  const now = () => ({ visible: t.pages.visible, focused: t.pages.focused });
  t.icon.emit("click");
  assert.deepEqual(now(), { visible: true, focused: true }, "made, shown and focused");
  t.icon.emit("click");
  assert.equal(t.pages.visible, false, "hidden");
  t.icon.emit("click");
  assert.deepEqual(now(), { visible: true, focused: true });
  // shown under another window (not focused), or minimized: brought up
  const win = t.pages.window as unknown as BrowserWindow;
  new BrowserWindow().focus();
  assert.deepEqual(now(), { visible: true, focused: false });
  t.icon.emit("click");
  assert.deepEqual(now(), { visible: true, focused: true });
  win.minimize();
  t.icon.emit("click");
  assert.deepEqual([now(), win.isMinimized()], [{ visible: true, focused: true }, false]);
  t.tray.dispose();
  t.pages.dispose();
});

test("Quit ends the app and its session; closing the dashboard only hides it", async () => {
  const pages = dashboard();
  const order: string[] = [];
  const session = { dispose: () => void order.push(`session disposed (quits: ${app.quits})`) };
  const t = tray({ pages, quit: () => quitApp(session) });
  app.once("before-quit", () => pages.quitting()); // (as main.ts has it, with the chat windows')
  await pages.show();
  const win = pages.window as unknown as BrowserWindow;
  win.webContents.fromPage("talpy:config"); // (its page)
  win.close();
  assert.deepEqual({ destroyed: win.isDestroyed(), visible: pages.visible, shown: win.shown, pages: pages.pages.length },
    { destroyed: false, visible: false, shown: false, pages: 1 }, "hidden, its page kept");
  await pages.show();
  assert.equal(pages.visible, true, "and shown again");
  const quits = app.quits;
  t.icon.menu!.click("Quit Talpy Den");
  assert.deepEqual(order, [`session disposed (quits: ${quits})`], "the session ended first");
  assert.equal(app.quits, quits + 1);
  assert.deepEqual({ destroyed: win.isDestroyed(), pages: pages.pages.length }, { destroyed: true, pages: 0 }, "the window closed as the app quit");
  t.tray.dispose();
  pages.dispose();
});

// What the shell (and the command menu's `when`, Task 12) reads as the window's view is the tray's last; Set Up Usage
// Bars is the flow given (core/src/usageBars.ts, as main.ts gives it)
test("the view is the last the tray showed, and Set Up Usage Bars is the given flow", () => {
  const t = tray();
  const shell = new ElectronShell(t.pages, { targets: [], focused: false, focusedTarget: () => undefined, focusedWindow: undefined, onDidChangeFocus: () => ({ dispose: () => undefined }) }, new Log());
  let told = 0;
  shell.onDidChangeView(() => void told++);
  shell.followView(t.tray);
  assert.equal(shell.view, undefined);
  const shown = view(withStates("waiting"), { needsYou: true });
  t.tray.show(shown);
  assert.equal(shell.view, shown);
  assert.equal(told, 2, "on following, and on the view");
  t.tray.setUpUsageBars();
  assert.equal(t.asked.usageBars, 1);
  shell.dispose();
  t.tray.dispose();
});

// Chromium's headless platform (the smoke tests') has no display and no panel; GTK, Electron's fallback where no
// StatusNotifierItem host answers, can't start there and would end the app: no icon is made, and the view is kept
test("on the headless platform no icon is made, and the view is kept", () => {
  app.commandLine.switches.set("ozone-platform", "headless");
  try {
    const before = Tray.made.length;
    const shell = new AppTray({ pages: dashboard(), run: () => undefined, quit: () => undefined, setUpUsageBars: () => undefined, openSettings: () => undefined, iconDir: ICONS });
    let told = 0;
    shell.onDidChangeView(() => void told++);
    const shown = view(withStates("working"));
    shell.show(shown);
    nativeTheme.emit("updated");
    assert.deepEqual([Tray.made.length - before, shell.view === shown, told], [0, true, 1]);
    shell.dispose();
  } finally {
    app.commandLine.switches.delete("ozone-platform");
  }
});

// Each pose has its four icons (light and dark, 22 px and the 44 px "-2x" one for a screen at twice the scale: not
// nativeImage's "@2x", which the public check reads as an email address), in build/tray and in the built app
// (dist/tray, where main.ts reads them), and nothing else is there
test("every Overall state has its icons", () => {
  const size = (file: string) => {
    const png = fs.readFileSync(file);
    assert.equal(png.subarray(1, 4).toString("latin1"), "PNG", file);
    return [png.readUInt32BE(16), png.readUInt32BE(20)];
  };
  const names = (OVERALLS as readonly Overall[]).flatMap((o) => ["light", "dark"].flatMap((t) => [`${o}-${t}.png`, `${o}-${t}-2x.png`])).sort();
  for (const dir of [ICONS, path.join(APP, "dist", "tray")]) {
    assert.deepEqual(fs.existsSync(dir) ? fs.readdirSync(dir).sort() : [], names, dir);
    for (const name of names) {
      assert.deepEqual(size(path.join(dir, name)), name.endsWith("-2x.png") ? [44, 44] : [22, 22], name);
      assert.ok(fs.readFileSync(path.join(dir, name)).equals(fs.readFileSync(path.join(ICONS, name))), `${name}: the drawn one`);
    }
  }
});
