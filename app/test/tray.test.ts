// The tray (src/main/tray.ts AppTray) on the Electron stub: the app's part of VS Code's status bar item. Its icon is
// Talpy in the overall state's pose (build/tray, drawn by build/trayIcons.mjs from VS Code's own glyphs), for the
// system's light or dark theme; its tooltip the item's label and lines; a click brings the dashboard up, or hides it;
// its menu the commands VS Code has for the same things, by their words. Closing the dashboard only hides it; Quit
// ends the session, then the app.

import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as path from "node:path";
import { mock, test } from "node:test";
import * as zlib from "node:zlib";
import type { AccountShown } from "../../core/src/accountSwitch";
import { type DashboardClose, KEEP_RUNNING, type LastWindowClose, quitWithAgents, restartArgs, STOP_AND_QUIT, STOP_AND_RESTART } from "../../core/src/app/trayHost";
import type { AcpHost } from "../../core/src/agents/acp/host";
import type { MessageLevel, MessageOptions } from "../../core/src/host";
import { Emitter } from "../../core/src/events";
import type { TrayChat, TrayMenuView, WindowView } from "../../core/src/ports";
import { agentsBusyOf, stopAgentsOf } from "../../core/src/agents/acp/atWork";
import type { SessionCall } from "../../core/src/session";
import { demoState } from "../../core/src/shared/demo";
import { CHAT_COLORS, type ChatColor, type ChatRef, OVERALLS, type Overall, type ViewState } from "../../core/src/shared/types";
import { statusBarView } from "../../core/src/windowView";
import { AppPages } from "../src/main/dashboard";
import { Log } from "../src/main/log";
import { ElectronShell } from "../src/main/shell";
import type { PanelColors } from "../../core/src/platform/linux/panelColors";
import { AppTray, BREEZE_STATE, clicksGiveActivation, GLANCE, GLANCE_MS, menuName, quitApp, startOrExit, stateColor, tintBitmap, trayIconOf, type TrayIconStyle } from "../src/main/tray";
import { badgeFill, badgeFile, BREEZE_BADGE, dimmed, trayBadge, withBadge } from "../src/main/trayBadge";
import { appFocused, useActivation } from "../src/main/pageWindow";
import { setAppTheme } from "../src/main/windows";
import { app, BrowserWindow, nativeImage, nativeTheme, type StubImage, StubMenu, type StubMenuItem, Tray } from "./electron-stub";

const APP = path.join(__dirname, "..", ".."); // (app/out/test: the app's folder)
const ICONS = path.join(APP, "build", "tray");
const NOW = 1_800_000_000_000;

function stateFile() {
  return { get: <T>(_key: string, fallback: T): T => fallback, update: async () => undefined };
}

function dashboard(): AppPages {
  return new AppPages(stateFile() as never, () => undefined);
}

// The tray menu's rest with nothing in it (no pets, nothing hidden, one account)
const NO_MENU: TrayMenuView = { hidden: [], games: [], level: null, accounts: [] };

// The window's view, as the core makes it: the status bar item's for state (an account named or none)
function view(state: ViewState, o: { needsYou?: boolean; account?: AccountShown | null; chats?: TrayChat[]; badge?: WindowView["badge"]; blink?: WindowView["blink"];
                                     menu?: TrayMenuView; level?: string } = {}): WindowView {
  return {
    status: statusBarView(state, o.account ?? null, true),
    badge: o.badge ?? { waiting: 0, finished: 0 },
    blink: o.blink ?? { unseen: 0, finishes: 0, on: true },
    context: { "talpyDen.needsYou": !!o.needsYou, ...(o.level ? { "talpyDen.talpyLevel": o.level } : {}) },
    planFiles: [],
    emptyChat: { folders: [] },
    chats: o.chats ?? [],
    menu: o.menu ?? NO_MENU,
  };
}

// A submenu of a menu, by its item's label (the stub keeps an item's submenu as its template)
function submenu(menu: StubMenu, label: string): StubMenu {
  const item = menu.items.find((i) => i.label === label);
  if (!Array.isArray(item?.submenu)) throw new Error(`no submenu ${label}`);
  return new StubMenu(item.submenu as StubMenuItem[]);
}

// (one turn of the event loop: what a click left for after it is done)
const turn = () => new Promise<void>((done) => setImmediate(done));

// A chat of the tray's menu
function chat(name: string, state: "waiting" | "working", color: ChatColor | null = null): TrayChat {
  return { ref: { key: name, sessionId: name, chatId: name, name } as ChatRef, name, state, color };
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

// Until what is true (polled), at most ms: false if it never was
async function until(what: () => boolean, ms: number): Promise<boolean> {
  const end = Date.now() + ms;
  while (!what()) {
    if (Date.now() > end) return false;
    await new Promise((done) => setTimeout(done, 10));
  }
  return true;
}

// The desktop's tray, as the core's TrayWatch follows it (shown: a StatusNotifierItem watcher owns its name)
function trayWatcher(shown = true) {
  const changes = new Emitter<boolean>();
  const watcher = {
    shown,
    onDidChange: changes.event,
    set(now: boolean) {
      watcher.shown = now;
      changes.fire(now);
    },
  };
  return watcher;
}

// The panel's colours, as the core's PanelWatch follows them (undefined: not known)
function panelState(colors?: PanelColors) {
  const changes = new Emitter<PanelColors | undefined>();
  const panel = {
    colors,
    onDidChange: changes.event,
    set(now: PanelColors | undefined) {
      panel.colors = now;
      changes.fire(now);
    },
  };
  return panel;
}

// The screen's lock, as the app's LockWatch follows it
function lockState(locked = false) {
  const changes = new Emitter<boolean>();
  const lock = {
    locked,
    onDidChange: changes.event,
    set(now: boolean) {
      lock.locked = now;
      changes.fire(now);
    },
  };
  return lock;
}

function tray(o: { env?: NodeJS.ProcessEnv; pages?: AppPages; quit?: () => void; lastQuit?: () => void; iconDir?: string; watcher?: ReturnType<typeof trayWatcher>; closes?: DashboardClose; lastCloses?: LastWindowClose;
                   lastClosing?: () => Promise<LastWindowClose>; panel?: ReturnType<typeof panelState>; lock?: ReturnType<typeof lockState>;
                   style?: () => TrayIconStyle } = {}) {
  const ran: SessionCall[] = [];
  const labels: string[] = [];
  const asked = { quit: 0, settings: 0, usageBars: 0, closing: 0, lastClosing: 0 };
  const pages = o.pages ?? dashboard();
  const watcher = o.watcher ?? trayWatcher();
  const before = Tray.made.length;
  const made = new AppTray({
    pages, run: (call, label) => void (ran.push(call), labels.push(label)), quit: o.quit ?? (() => void asked.quit++), lastQuit: o.lastQuit,
    setUpUsageBars: () => void asked.usageBars++,
    openSettings: () => void asked.settings++, iconDir: o.iconDir ?? ICONS, watcher, env: o.env ?? {}, panel: o.panel, lock: o.lock, style: o.style,
    closing: async () => {
      asked.closing++;
      return o.closes ?? "hide";
    },
    lastClosing: async () => {
      asked.lastClosing++;
      return o.lastClosing ? o.lastClosing() : o.lastCloses ?? "stay";
    },
  });
  return { tray: made, icon: Tray.made.at(-1)!, icons: () => Tray.made.slice(before), ran, labels, asked, pages, watcher };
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

// VS Code's hover (vscode/src/statusBar.ts), as plain text: "Talpy Den" ("(demo data)" after it in the demo), each of
// the item's lines (the summary; each account's usage, by name; a host not reachable), then the account Claude runs
// on, with two accounts or more. A tooltip has no bold title, no rule and no link (Change the Default Account…)
test("the tooltip has the status label and lines", () => {
  const t = tray();
  assert.equal(t.icon.tooltip, "Talpy Den");
  const state = { ...withStates("waiting", "working", "working"), demo: false };
  const group = state.status!.groups.find((g) => g.limits?.windows.length)!;
  const account: AccountShown = { name: group.name, group, tip: `Plain claude runs on ${group.title} (~/.claude), the default account.`, link: "Change the Default Account…" };
  const shown = view(state, { account });
  t.tray.show(shown);
  const { lines } = shown.status;
  assert.equal(lines[0], "1 needs input · 2 working");
  assert.ok(lines.length >= 2, "and each account's usage");
  assert.equal(t.icon.tooltip, ["Talpy Den", ...lines, account.tip].join("\n"));
  // (what a screen reader says of VS Code's item says the same: the summary, and the account)
  assert.equal(shown.status.label, `Talpy Den: ${lines[0]}. ${account.tip}`);
  // the demo's: said as VS Code's hover says it
  const demo = view(withStates("working"));
  t.tray.show(demo);
  assert.equal(t.icon.tooltip, ["Talpy Den (demo data)", ...demo.status.lines].join("\n"));
  // no state: why
  const none = view({ ...demoState(NOW), status: null, hosts: [], demo: false, errorText: "Couldn't read the chats: no python3" });
  t.tray.show(none);
  assert.equal(t.icon.tooltip, "Talpy Den\nCouldn't read the chats: no python3");
});

test("the menu offers the chat that needs you only when one does", async () => {
  const t = tray();
  const labels = () => t.icon.menu!.labels();
  const plain = ["Open Talpy Den", "New Chat…", "Find a Chat…", "-", "Refresh", "-", "More", "-", "Open Settings", "Quit Talpy Den"];
  assert.deepEqual(labels(), plain);
  // (its items, as the menu is built from them: the smoke test clicks Open Settings there, where no icon is made)
  assert.deepEqual(t.tray.menuTemplate().map((i) => (i.type === "separator" ? "-" : i.label)), plain);
  t.tray.show(view(withStates("working")));
  assert.deepEqual(labels(), plain);
  const built = t.icon.menus;
  t.tray.show(view(withStates("waiting"), { needsYou: true }));
  assert.deepEqual(labels(), ["Open Talpy Den", "Go to the Chat That Needs You", ...plain.slice(1)]);
  assert.equal(t.icon.menus, built + 1, "rebuilt as its items changed");
  t.tray.show(view(withStates("waiting", "working"), { needsYou: true }));
  assert.equal(t.icon.menus, built + 1, "not rebuilt while they stay");
  // each item does what VS Code's command of that name does (Open Talpy Den: its status item's click)
  for (const item of ["Go to the Chat That Needs You", "New Chat…", "Find a Chat…"]) t.icon.menu!.click(item);
  assert.deepEqual(t.ran, [{ call: "nextChat" }, { call: "newChat" }, { call: "findChat" }]);
  assert.deepEqual(t.labels, ["Go to the Chat That Needs You", "New Chat…", "Find a Chat…"], "each with its label (a failure names its command, else it)");
  t.icon.menu!.click("Open Talpy Den");
  assert.equal(t.pages.visible && t.pages.focused, true);
  t.icon.menu!.click("Open Settings");
  t.icon.menu!.click("Quit Talpy Den");
  assert.deepEqual(t.asked, { quit: 1, settings: 1, usageBars: 0, closing: 0, lastClosing: 0 });
  t.tray.show(view(withStates("working")));
  assert.deepEqual(labels(), plain);
  t.tray.dispose();
  t.pages.dispose();
});

// The Plasma widget's right-click items (main.qml contextualActions), in its order, but with the games, Talpy's
// level and the usage page under More, each running what its command does: Refresh; Show
// Hidden … Again (n) for each kind with some hidden; the games in a Games submenu, as the … menu has them (play: the
// dashboard shown first); Talpy's levels, radio items under a heading; Open Usage Page on claude.ai
test("the menu has the widget's items in its order, each running its call; the games, Talpy's level and the usage page under More", async () => {
  const t = tray();
  const menu: TrayMenuView = { hidden: [{ kind: "chats", count: 3 }, { kind: "projects", count: 1 }], games: ["peekaboo", "run", "dig"], level: "playful", accounts: [] };
  t.tray.show(view(withStates("waiting", "working"), { needsYou: true, chats: [chat("Fix", "waiting")], menu }));
  assert.deepEqual(t.icon.menu!.labels(), ["Open Talpy Den", "Go to the Chat That Needs You", "-", "Fix — waiting", "-", "New Chat…", "Find a Chat…", "-",
    "Refresh", "Show Hidden Chats Again (3)", "Show Hidden Projects Again (1)", "-", "More", "-", "Open Settings", "Quit Talpy Den"]);
  const more = submenu(t.icon.menu!, "More");
  assert.deepEqual(more.labels(), ["Games", "-", "Talpy", "Playful", "Quiet", "Still", "-", "Open Usage Page on claude.ai"]);
  const games = submenu(more, "Games");
  assert.deepEqual(games.labels(), ["Play Peekaboo with Talpy", "Run with Talpy", "Dig with Talpy"]);
  assert.equal(more.items[2].enabled, false, "Talpy: a heading");
  assert.deepEqual(more.items.slice(3, 6).map((i) => [i.type, i.checked]), [["radio", true], ["radio", false], ["radio", false]], "Playful checked");
  for (const label of ["Refresh", "Show Hidden Chats Again (3)", "Show Hidden Projects Again (1)"]) t.icon.menu!.click(label);
  for (const label of ["Play Peekaboo with Talpy", "Run with Talpy", "Dig with Talpy"]) games.click(label);
  for (const label of ["Still", "Open Usage Page on claude.ai"]) more.click(label);
  assert.deepEqual(t.ran, [{ call: "refresh" }, { call: "showHidden", kind: "chats" }, { call: "showHidden", kind: "projects" },
    { call: "play", game: "peekaboo" }, { call: "play", game: "run" }, { call: "play", game: "dig" }, { call: "setTalpyLevel", level: "still" },
    { call: "openUsagePage" }]);
  assert.deepEqual(t.labels, ["Refresh", "Show Hidden Chats Again (3)", "Show Hidden Projects Again (1)", "Play Peekaboo with Talpy", "Run with Talpy", "Dig with Talpy",
    "Still", "Open Usage Page on claude.ai"], "each with its label (a failure names it)");
  // (Talpy quiet: no Games, Quiet checked, and a click on Playful makes him playful)
  t.tray.show(view(withStates("working"), { menu: { ...menu, games: [], level: "quiet" } }));
  const off = submenu(t.icon.menu!, "More");
  assert.deepEqual(off.labels(), ["Talpy", "Playful", "Quiet", "Still", "-", "Open Usage Page on claude.ai"]);
  assert.deepEqual(off.items.slice(1, 4).map((i) => i.checked), [false, true, false]);
  off.click("Playful");
  assert.deepEqual(t.ran.at(-1), { call: "setTalpyLevel", level: "playful" });
  // (made again only when the menu's items change: not for the same ones)
  const made = t.icon.menus;
  await turn(); // (the check's click: the menu made again, once)
  assert.equal(t.icon.menus, made + 1);
  t.tray.show(view(withStates("working"), { menu: { ...menu, games: [], level: "quiet" } }));
  assert.equal(t.icon.menus, made + 1, "not while they stay");
  t.tray.show(view(withStates("working"), { menu: { ...menu, games: [], level: "quiet", hidden: [{ kind: "chats", count: 4 }] } }));
  assert.equal(t.icon.menus, made + 2, "a count changed");
  assert.deepEqual(t.icon.menu!.labels().filter((l) => l.startsWith("Show Hidden")), ["Show Hidden Chats Again (4)"]);
  t.tray.dispose();
  t.pages.dispose();
});

// The Default Claude Account radios (the widget's defaultChoices), under their heading, the default one checked; a click on
// another makes it the default (makeDefault: the core asks first, and accounts.py says no while a chat would be cut off),
// and the menu is made again from the view after it (Electron marks a radio as it's clicked): it shows the default the
// core says, never a switch refused or cancelled
test("the default account is the checked radio, a click on another switches", async () => {
  const t = tray();
  const accounts = [{ profile: ".claude", title: "personal · Max", isDefault: true }, { profile: ".claude-work", title: "R&D · Team", isDefault: false }];
  t.tray.show(view(withStates("working"), { menu: { ...NO_MENU, accounts } }));
  assert.deepEqual(t.icon.menu!.labels(), ["Open Talpy Den", "New Chat…", "Find a Chat…", "-", "Refresh", "-", "More", "-",
    "Default Claude Account", "personal · Max", "R&&D · Team", "-", "Open Settings", "Quit Talpy Den"]);
  const item = (label: string) => t.icon.menu!.items.find((i) => i.label === label)!;
  assert.deepEqual([item("Default Claude Account").enabled, item("Default Claude Account").click], [false, undefined], "a heading: nothing to click");
  assert.deepEqual([item("personal · Max").type, item("personal · Max").checked, item("R&&D · Team").type, item("R&&D · Team").checked], ["radio", true, "radio", false]);
  const made = t.icon.menus;
  t.icon.menu!.click("R&&D · Team");
  assert.deepEqual(t.ran, [{ call: "makeDefault", profile: ".claude-work" }]);
  assert.deepEqual(t.labels, ["R&D · Team"], "a failure names it as it reads");
  assert.equal(t.icon.menus, made, "not from inside the click");
  await turn();
  assert.equal(t.icon.menus, made + 1, "made again after it");
  assert.equal(item("personal · Max").checked, true, "the default the core says, till it says another");
  // (the core says work is the default now)
  t.tray.show(view(withStates("working"), { menu: { ...NO_MENU, accounts: accounts.map((a) => ({ ...a, isDefault: !a.isDefault })) } }));
  assert.deepEqual([item("personal · Max").checked, item("R&&D · Team").checked], [false, true]);
  // (one account left to pick: no radios, no heading)
  t.tray.show(view(withStates("working")));
  assert.ok(!t.icon.menu!.labels().includes("Default Claude Account"));
  // (a click whose menu is made again after the tray is gone: nothing)
  t.tray.show(view(withStates("working"), { menu: { ...NO_MENU, accounts } }));
  t.icon.menu!.click("R&&D · Team");
  t.tray.dispose();
  const left = t.icon.menus;
  await turn();
  assert.equal(t.icon.menus, left);
  t.pages.dispose();
});

// With no pets (showPet off) More holds the usage page alone, as the widget's menu has only that; empty, it isn't there
test("with no pets: More holds only the usage page", () => {
  const t = tray();
  // (no view yet: no pets known)
  assert.deepEqual(submenu(t.icon.menu!, "More").labels(), ["Open Usage Page on claude.ai"]);
  t.tray.show(view(withStates("working"), { menu: { ...NO_MENU, games: ["peekaboo", "run", "dig"], level: "playful" } }));
  assert.deepEqual(submenu(t.icon.menu!, "More").labels().slice(0, 2), ["Games", "-"]);
  assert.equal(submenu(t.icon.menu!, "More").labels().length, 8);
  t.tray.show(view(withStates("working"), { menu: NO_MENU }));
  assert.deepEqual(submenu(t.icon.menu!, "More").labels(), ["Open Usage Page on claude.ai"]);
  t.icon.menu!.click("Refresh");
  submenu(t.icon.menu!, "More").click("Open Usage Page on claude.ai");
  assert.deepEqual(t.ran, [{ call: "refresh" }, { call: "openUsagePage" }]);
  // no Claude on any machine shown: no usage page of claude.ai's, and no More with nothing in it
  const none = { context: { "talpyDen.noClaude": true } };
  t.tray.show({ ...view(withStates("working"), { menu: { ...NO_MENU, level: "quiet" } }), ...none });
  assert.deepEqual(submenu(t.icon.menu!, "More").labels(), ["Talpy", "Playful", "Quiet", "Still"]);
  t.tray.show({ ...view(withStates("working"), { menu: NO_MENU }), ...none });
  assert.deepEqual(t.icon.menu!.labels(), ["Open Talpy Den", "New Chat…", "Find a Chat…", "-", "Refresh", "-", "Open Settings", "Quit Talpy Den"]);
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
  const quitsBefore = app.quits;
  await pages.show();
  const win = pages.window as unknown as BrowserWindow;
  win.webContents.fromPage("talpy:config"); // (its page)
  win.close();
  assert.deepEqual({ destroyed: win.isDestroyed(), visible: pages.visible, shown: win.shown, pages: pages.pages.length },
    { destroyed: false, visible: false, shown: false, pages: 1 }, "hidden, its page kept");
  await new Promise((done) => setImmediate(done));
  assert.deepEqual([t.asked.closing, app.quits], [1, quitsBefore], "the core asked: a tray, so only hidden");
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

// Quit (the tray's, the command menu's) while other agents' chats work or wait for you: asked first, in the app's own
// modal box as its other questions (a warning; the default button Keep Running, then Cancel, then Stop and Quit, in
// VS Code's order). Keep Running: the app quits alone (the core keeps the chats: coreService.test.ts, "no window: an agent
// at work keeps the agents' host"); Stop and Quit:
// each one at work stopped first (a waiting one's ask answered cancelled with it), then the app quits; Cancel, or the
// box closed: nothing. None at work, as the window's view says (a Claude-only Quit): no question, nothing asked of the
// core; the core says none (they ended meanwhile), or doesn't answer: Quit as before. One question at a time. The app
// running the core itself (no core service): its agents end with it, so Stop and Quit or Cancel, no Keep Running
test("Quit with agents' chats at work asks first: Keep Running, Stop and Quit, Cancel; with none, Quit as before", async () => {
  const cancelled: string[] = [];
  const views: { key: string; state: { state: string }; asks: { id: string }[] }[] = [["w1", "working"], ["w2", "working"], ["a1", "waiting"], ["i1", "idle"]]
    .map(([key, state]) => ({ key, state: { state }, asks: state === "waiting" ? [{ id: `ask-${key}` }] : [] }));
  const agents = { chats: () => views, cancel: async (key: string) => void cancelled.push(key) } as unknown as AcpHost;
  const shown: { level: MessageLevel; text: string; options?: MessageOptions; actions: string[] }[] = [];
  let answer: string | undefined;
  let answered: (() => void) | undefined;
  const host = {
    message: async <A extends string | { title: string }>(level: MessageLevel, text: string, options?: MessageOptions, ...actions: A[]) => {
      shown.push({ level, text, options, actions: actions.map((a) => (typeof a === "string" ? a : a.title)) });
      await new Promise<void>((done) => (answered = done));
      return actions.find((a) => a === answer);
    },
  };
  let atWork = false;
  let busyAsked = 0;
  let busy: () => Promise<{ working: number; waiting: number }> = async () => agentsBusyOf(agents);
  let quits = 0;
  let kept = true; // (the session is the core service's)
  const quit = quitWithAgents({
    host, atWork: () => atWork, busy: () => (busyAsked++, busy()), kept: () => kept, stop: () => stopAgentsOf(agents), quit: () => void quits++, waitMs: 200,
  });
  const ask = async (choice: string | undefined) => {
    const asked = shown.length;
    const done = quit();
    assert.ok(await until(() => shown.length === asked + 1, 2000), "asked");
    answer = choice;
    answered!();
    await done;
  };
  // none at work: Quit as before, nothing asked of the core
  await quit();
  assert.deepEqual([quits, busyAsked, shown.length], [1, 0, 0]);
  // at work: asked, in the app's modal box
  atWork = true;
  await ask(undefined); // (closed: as Cancel)
  assert.deepEqual(shown[0], { level: "warning", text: "2 agent chats are working and 1 is waiting for you. Stop them, or keep them running in the background?",
                               options: { modal: true }, actions: [KEEP_RUNNING, STOP_AND_QUIT] });
  // (drawn by the box as Stop and Quit, Cancel, Keep Running, the default: vscode/test/dialogs.test.ts)
  assert.deepEqual([quits, cancelled], [1, []], "Cancel: nothing");
  await ask(KEEP_RUNNING);
  assert.deepEqual([quits, cancelled], [2, []], "Keep Running: the app quits alone, none stopped");
  // (one question at a time: a Quit while it's open does nothing)
  const first = quit();
  assert.ok(await until(() => shown.length === 3, 2000));
  await quit();
  assert.equal(shown.length, 3, "no second question");
  answer = STOP_AND_QUIT;
  answered!();
  await first;
  assert.deepEqual([quits, cancelled.sort()], [3, ["a1", "w1", "w2"]], "Stop and Quit: each at work stopped, then the app quits");
  // the words for one chat, and for chats that wait alone
  views.splice(0, views.length, { key: "w1", state: { state: "working" }, asks: [] });
  await ask(KEEP_RUNNING);
  assert.equal(shown.at(-1)!.text, "1 agent chat is working. Stop it, or keep it running in the background?");
  views.splice(0, views.length, { key: "a1", state: { state: "waiting" }, asks: [{ id: "ask-a1" }] }, { key: "a2", state: { state: "waiting" }, asks: [{ id: "ask-a2" }] });
  await ask(KEEP_RUNNING);
  assert.equal(shown.at(-1)!.text, "2 agent chats are waiting for you. Stop them, or keep them running in the background?");
  // the app runs the core itself (no core service): its agents end with it, so no Keep Running; Stop and Quit or Cancel
  kept = false;
  const stopped = cancelled.length;
  await ask(undefined);
  assert.deepEqual(shown.at(-1), { level: "warning", text: "2 agent chats are waiting for you. Stop them and quit?", options: { modal: true }, actions: [STOP_AND_QUIT] });
  assert.equal(cancelled.length, stopped, "Cancel: nothing");
  const quitsBefore = quits;
  await ask(STOP_AND_QUIT);
  assert.deepEqual([quits, cancelled.slice(stopped).sort()], [quitsBefore + 1, ["a1", "a2"]], "Stop and Quit: each stopped, then the app quits");
  views.splice(0, views.length, { key: "w1", state: { state: "working" }, asks: [] });
  await ask(undefined);
  assert.equal(shown.at(-1)!.text, "1 agent chat is working. Stop it and quit?");
  // a restart (after an update) there stops them as well: asked the same, in its own words, begun only once you say so
  let restarts = 0;
  const restart = async (choice: string | undefined) => {
    const asked = shown.length;
    const done = quit(() => void restarts++);
    assert.ok(await until(() => shown.length === asked + 1, 2000), "asked");
    answer = choice;
    answered!();
    await done;
  };
  const [quitsNow, cancelledNow] = [quits, cancelled.length];
  await restart(undefined);
  assert.deepEqual(shown.at(-1), { level: "warning", text: "1 agent chat is working. Stop it and restart?", options: { modal: true }, actions: [STOP_AND_RESTART] });
  assert.deepEqual([restarts, quits, cancelled.length], [0, quitsNow, cancelledNow], "Cancel: nothing");
  await restart(STOP_AND_RESTART);
  assert.deepEqual([restarts, quits, cancelled.slice(cancelledNow)], [1, quitsNow, ["w1"]], "stopped, then restarted, in place of the quit");
  // (where they outlive the app, the one that starts again finds them at work: nothing asked)
  kept = true;
  const told = shown.length;
  await quit(() => void restarts++);
  assert.deepEqual([restarts, quits, shown.length], [2, quitsNow, told]);
  // the core says none at work now, or doesn't answer in time: Quit as before, no question
  const before = [quits, shown.length];
  views.splice(0, views.length);
  await quit();
  busy = () => new Promise(() => undefined);
  await quit();
  assert.deepEqual([quits, shown.length], [before[0] + 2, before[1]]);
});

test("a restart comes back with its window, also when the app was started hidden at login", () => {
  assert.deepEqual(restartArgs(["/opt/Talpy Den/talpy-den", "--hidden"]), []);
  assert.deepEqual(restartArgs(["/opt/Talpy Den/talpy-den", "--ozone-platform=x11", "--hidden"]), ["--ozone-platform=x11"]);
});

// GNOME with Wayland: the tray's Quit Talpy Den came with an activation token (the AppIndicator extension gives one with
// each click), which no window shows with, and GNOME shows its loading cursor for it, 15 s after the app is gone, unless
// a window takes it: the app's focused window does (focus(), which Chromium does with the token), before the app quits.
// The focus the shell's menu took comes back as it closes, and can come just after the click: a window of the app's
// focused then, within a moment, takes it as well; none (another app's window focused), the app quits after that
// moment. No click (the command menu's Quit), or KDE: nothing more
test("on GNOME with Wayland, the tray's Quit hands its click's token to the app's focused window, then quits", async () => {
  const run = async (o: { gnome: boolean; focused: "before" | "after" | "never"; viaTray: boolean }) => {
    useActivation(o.gnome);
    const seen: string[] = [];
    const session = { dispose: () => void seen.push("session disposed") };
    const pages = dashboard();
    const t = tray({ pages, quit: () => quitApp(session) });
    try {
      await pages.show();
      const win = pages.window as unknown as BrowserWindow;
      if (o.focused === "before") win.focus(); // (as the window manager focuses it)
      else new BrowserWindow().focus(); // (another app's, or the shell's menu)
      win.on("focus", () => void seen.push("focus"));
      app.once("before-quit", () => {
        seen.push("quit");
        pages.quitting(); // (as main.ts has it)
      });
      if (o.viaTray) t.icon.menu!.click("Quit Talpy Den");
      else quitApp(session);
      if (o.focused === "after") {
        seen.push("the menu closed");
        win.focus(); // (the window manager gives the focus back)
      }
      if (o.focused === "never") await new Promise((resolve) => setTimeout(resolve, 200)); // (past the moment it waits)
      return seen;
    } finally {
      useActivation(false);
      t.tray.dispose();
      pages.dispose();
      for (const win of BrowserWindow.made) if (!win.isDestroyed()) win.destroy();
    }
  };
  assert.deepEqual(await run({ gnome: true, focused: "before", viaTray: true }), ["focus", "session disposed", "quit"], "the token handed over first");
  assert.deepEqual(await run({ gnome: true, focused: "after", viaTray: true }),
                   ["the menu closed", "focus", "focus", "session disposed", "quit"], "focused just after the click: handed over then");
  assert.deepEqual(await run({ gnome: true, focused: "never", viaTray: true }), ["session disposed", "quit"], "no window of the app's focused");
  assert.deepEqual(await run({ gnome: true, focused: "before", viaTray: false }), ["session disposed", "quit"], "the command menu's Quit");
  assert.deepEqual(await run({ gnome: false, focused: "before", viaTray: true }), ["session disposed", "quit"], "KDE");
});

// The same for the tray's clicks that bring up no window (Refresh, Show Hidden … Again, a level, an account that asks
// nothing, the usage page, the icon's click that hides the dashboard): the app's focused window takes the click's
// token, so GNOME's loading cursor ends at once. With none of the app's windows open, none is shown for it: the token
// stays for the next show (the dashboard's first, activated with it, so focused). KDE: nothing more
test("on GNOME with Wayland, a tray click that shows no window hands its token to the app's focused window", async () => {
  const run = async (gnome: boolean) => {
    // (no window of an earlier test left with the focus: it would take the first show's token itself)
    assert.equal(appFocused(), false);
    useActivation(gnome);
    const pages = dashboard();
    const t = tray({ pages });
    try {
      const accounts = [{ profile: ".claude", title: "personal · Max", isDefault: true }, { profile: ".claude-work", title: "work · Team", isDefault: false }];
      t.tray.show(view(withStates("working"), { menu: { ...NO_MENU, hidden: [{ kind: "chats", count: 2 }], level: "playful", accounts } }));
      // none of the app's windows open: nothing shown, the token kept for the dashboard's first show
      t.icon.menu!.click("Refresh");
      const win = () => pages.window as unknown as BrowserWindow | undefined;
      const unopened = win() === undefined;
      await pages.show();
      const first = { unopened, focused: !!win()?.isFocused() };
      // the dashboard focused: each item's click focuses it again (Chromium activates it with the token)
      const focuses: string[] = [];
      win()!.on("focus", () => void focuses.push("focus"));
      win()!.on("hide", () => void focuses.push("hidden"));
      for (const label of ["Refresh", "Show Hidden Chats Again (2)", "work · Team", "Open Usage Page on claude.ai", "Quiet"]) {
        const menu = label === "Open Usage Page on claude.ai" || label === "Quiet" ? submenu(t.icon.menu!, "More") : t.icon.menu!;
        menu.click(label);
        focuses.push(label);
        await turn();
      }
      // the icon's click hides the focused dashboard: its token taken first
      t.icon.emit("click");
      focuses.push("icon");
      return { first, focuses, ran: t.ran.map((c) => c.call) };
    } finally {
      useActivation(false);
      t.tray.dispose();
      pages.dispose();
      for (const win of BrowserWindow.made) if (!win.isDestroyed()) win.destroy();
    }
  };
  const ran = ["refresh", "refresh", "showHidden", "makeDefault", "openUsagePage", "setTalpyLevel"];
  const items = ["Refresh", "Show Hidden Chats Again (2)", "work · Team", "Open Usage Page on claude.ai", "Quiet"];
  assert.deepEqual(await run(true), {
    first: { unopened: true, focused: true }, focuses: [...items.flatMap((label) => ["focus", label]), "focus", "hidden", "icon"], ran });
  assert.deepEqual(await run(false), { first: { unopened: true, focused: true }, focuses: [...items, "hidden", "icon"], ran }, "KDE");
});

// A click's token waiting for the focus to come back (the shell's menu has it) that a show takes meanwhile: the focus
// that comes then is the show's, activated with the token, and the click asks for no second activation
test("on GNOME with Wayland, a show that takes a waiting click's token is the only activation", async () => {
  app.commandLine.switches.set("ozone-platform", "wayland");
  useActivation(true);
  const pages = dashboard();
  const t = tray({ pages });
  try {
    t.tray.show(view(withStates("working"), { menu: NO_MENU }));
    await pages.show();
    const win = pages.window as unknown as BrowserWindow;
    new BrowserWindow().focus(); // (the shell's menu)
    const focuses: string[] = [];
    win.on("focus", () => void focuses.push("focus"));
    t.icon.menu!.click("Refresh");
    win.once("show", () => win.focus()); // (Mutter activates it with the token)
    await pages.show(); // (a show that comes meanwhile, as a notification's click: it takes the token)
    await new Promise((resolve) => setTimeout(resolve, 500)); // (past the moments the click and the show wait)
    assert.deepEqual({ focuses, ran: t.ran.map((c) => c.call) }, { focuses: ["focus"], ran: ["refresh"] });
  } finally {
    app.commandLine.switches.delete("ozone-platform");
    useActivation(false);
    t.tray.dispose();
    pages.dispose();
    for (const win of BrowserWindow.made) if (!win.isDestroyed()) win.destroy();
  }
});

// With no tray on the desktop (the core says so as a window closes: no StatusNotifierItem watcher, or the bus couldn't be
// asked), closing the dashboard closes it, as closing any window closes only that one: a chat window open stays, and
// so does the app; starting the app again makes the dashboard again (second-instance: pages.show()). The last window
// closed, the app quits, the session first. With a tray, no window left quits nothing: the app stays in the tray
test("with no tray, closing the dashboard closes it alone, and the app quits with its last window", async () => {
  for (const win of BrowserWindow.made) win.destroy(); // (the tests' before)
  const pages = dashboard();
  const order: string[] = [];
  const session = { dispose: () => void order.push(`session disposed (quits: ${app.quits})`) };
  // (the app quitting with its last window asks nothing: Quit's question about agents' chats at work isn't asked then,
  // and they keep running in the core, as with Keep Running)
  const t = tray({ pages, quit: () => assert.fail("Quit's question asked"), lastQuit: () => quitApp(session), closes: "close", lastCloses: "quit",
                   watcher: trayWatcher(false) });
  app.once("before-quit", () => pages.quitting());
  await pages.show();
  const chat = new BrowserWindow({ title: "Bench short chat — Talpy Chat" }); // (a chat's window, open)
  const first = pages.window as unknown as BrowserWindow;
  const quits = app.quits;
  first.close();
  assert.equal(pages.visible, false, "hidden at once");
  assert.ok(await until(() => first.isDestroyed(), 2000), "then closed");
  assert.deepEqual({ dashboard: pages.pages.length, chat: chat.isDestroyed(), quits: app.quits - quits, session: order },
    { dashboard: 0, chat: false, quits: 0, session: [] }, "the chat window and the app stay");
  // started again: the dashboard made again; closed again, closed again
  await pages.show();
  const again = pages.window as unknown as BrowserWindow;
  assert.ok(again !== first && pages.visible, "made again and shown");
  again.close();
  assert.ok(await until(() => again.isDestroyed(), 2000));
  assert.deepEqual([chat.isDestroyed(), app.quits - quits, t.asked.lastClosing], [false, 0, 0]);
  // the last window closed: the app quits, the session first
  chat.close();
  assert.ok(await until(() => app.quits === quits + 1, 2000), "the app quits with its last window");
  assert.deepEqual([t.asked.closing, t.asked.lastClosing, order], [2, 1, [`session disposed (quits: ${quits})`]]);
  t.tray.dispose();
  pages.dispose();
});

// The bus asked as the last window closed (up to 5 s): the app started again meanwhile (second-instance: the dashboard
// made again) has a window again, and quits nothing
test("with no tray, a window opened while the bus is asked keeps the app running", async () => {
  for (const win of BrowserWindow.made) win.destroy();
  let answer: (a: LastWindowClose) => void = () => undefined;
  const t = tray({ lastClosing: () => new Promise((resolve) => void (answer = resolve)) });
  const chat = new BrowserWindow();
  chat.close();
  assert.ok(await until(() => t.asked.lastClosing === 1, 2000), "the bus asked");
  await t.pages.show(); // (started again meanwhile)
  answer("quit");
  await new Promise((done) => setImmediate(done));
  assert.deepEqual([t.asked.quit, t.pages.visible], [0, true]);
  t.tray.dispose();
  t.pages.dispose();
});

test("with a tray, no window left quits nothing: the app stays in the tray", async () => {
  for (const win of BrowserWindow.made) win.destroy();
  const t = tray({ lastCloses: "stay" });
  const chat = new BrowserWindow(); // (the dashboard never made: the autostart's --hidden; a chat's window open)
  const quits = app.quits;
  chat.close();
  await until(() => t.asked.lastClosing === 1, 2000);
  await new Promise((done) => setImmediate(done));
  assert.deepEqual([t.asked.lastClosing, app.quits - quits, t.asked.quit], [1, 0, 0]);
  t.tray.dispose();
  t.pages.dispose();
});

// Electron's tray registers with the desktop's StatusNotifierItem watcher; with none it falls back to GTK's XEmbed
// icon, which no Wayland desktop shows: the icon is made once there's a watcher, also one that comes after the app
// started (the panel started after it), and kept when it goes (Chromium registers it with the next one by itself)
test("the icon is made once the desktop has a tray, one that comes later too, and kept as it goes", () => {
  const watcher = trayWatcher(false);
  const t = tray({ watcher });
  assert.equal(t.icons().length, 0, "no tray: no icon");
  const shown = view(withStates("waiting"), { needsYou: true });
  t.tray.show(shown);
  assert.equal(t.tray.view, shown, "the view kept all the same");
  watcher.set(true);
  assert.equal(t.icons().length, 1, "the tray came: the icon made");
  const icon = t.icons()[0];
  assert.deepEqual([path.basename(icon.image.path), icon.tooltip.split("\n")[0], icon.menu!.labels()[1]],
    ["waiting-light.png", "Talpy Den (demo data)", "Go to the Chat That Needs You"], "as the last view has it");
  watcher.set(false);
  watcher.set(true);
  assert.deepEqual([t.icons().length, icon.isDestroyed()], [1, false], "kept as the tray went and came back");
  icon.emit("click");
  assert.equal(t.pages.visible, true);
  t.tray.dispose();
  assert.equal(icon.isDestroyed(), true);
  watcher.set(false);
  watcher.set(true);
  assert.equal(t.icons().length, 1, "disposed: no other made");
  t.pages.dispose();
});

// What the shell (and the command menu's `when`) reads as the window's view is the tray's last; Set Up Usage
// Bars is the flow given (core/src/usageBars.ts, as main.ts gives it)
test("the view is the last the tray showed, and Set Up Usage Bars is the given flow", () => {
  const t = tray();
  const shell = new ElectronShell(t.pages, { targets: [], focused: false, focusedTarget: () => undefined, focusedWindow: undefined, onDidChangeFocus: () => ({ dispose: () => undefined }), onDidLoadPage: () => ({ dispose: () => undefined }) }, new Log());
  let told = 0;
  shell.onDidChangeView(() => void told++);
  shell.followView(t.tray);
  assert.equal(shell.view, undefined);
  const shown = view(withStates("waiting"), { needsYou: true });
  t.tray.show(shown);
  assert.equal(shell.view, shown);
  assert.equal(told, 2, "on following, and on the view");
  assert.throws(() => void ((t.tray as unknown as { view: unknown }).view = undefined), TypeError, "read-only from outside");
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
    const shell = new AppTray({ pages: dashboard(), run: () => undefined, quit: () => undefined, setUpUsageBars: () => undefined, openSettings: () => undefined,
      iconDir: ICONS, watcher: trayWatcher(), closing: async () => "hide", lastClosing: async () => "stay" });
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

// A PNG's alpha, row by row (8-bit RGBA, as trayIcons.mjs's canvas writes them)
function alphaRows(file: string): number[][] {
  const png = fs.readFileSync(file);
  const [width, height] = [png.readUInt32BE(16), png.readUInt32BE(20)];
  assert.deepEqual([png[24], png[25]], [8, 6], `${file}: 8-bit RGBA`);
  const chunks: Buffer[] = [];
  for (let at = 8; at < png.length;) {
    const length = png.readUInt32BE(at);
    if (png.toString("latin1", at + 4, at + 8) === "IDAT") chunks.push(png.subarray(at + 8, at + 8 + length));
    at += 12 + length;
  }
  const raw = zlib.inflateSync(Buffer.concat(chunks));
  const stride = width * 4;
  const rows: number[][] = [];
  let before = Buffer.alloc(stride);
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)];
    const row = Buffer.from(raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1)));
    for (let x = 0; x < stride; x++) {
      const left = x >= 4 ? row[x - 4] : 0;
      const up = before[x];
      const corner = x >= 4 ? before[x - 4] : 0;
      const p = left + up - corner;
      const nearest = Math.abs(p - left) <= Math.abs(p - up) && Math.abs(p - left) <= Math.abs(p - corner) ? left
        : Math.abs(p - up) <= Math.abs(p - corner) ? up : corner;
      row[x] = (row[x] + [0, left, up, (left + up) >> 1, nearest][filter]) & 255;
    }
    rows.push([...row].filter((_, i) => i % 4 === 3));
    before = row;
  }
  return rows;
}

// Each pose has its four icons (light and dark, 22 px and the 44 px "-2x" one for a screen at twice the scale: not
// nativeImage's "@2x", which the public check reads as an email address), in build/tray and in the built app
// (dist/tray, where main.ts reads them), and nothing else is there: each Overall state's, and the glance's at work
test("every Overall state has its icons, and the glance its poses", () => {
  const size = (file: string) => {
    const png = fs.readFileSync(file);
    assert.equal(png.subarray(1, 4).toString("latin1"), "PNG", file);
    return [png.readUInt32BE(16), png.readUInt32BE(20)];
  };
  const poses: string[] = [...OVERALLS, ...GLANCE.filter((p) => p !== "working")];
  const names = poses.flatMap((o) => ["light", "dark"].flatMap((t) => [`${o}-${t}.png`, `${o}-${t}-2x.png`])).sort();
  for (const dir of [ICONS, path.join(APP, "dist", "tray")]) {
    assert.deepEqual(fs.existsSync(dir) ? fs.readdirSync(dir).filter((f) => !f.startsWith("dot-") && !f.startsWith("badge-")).sort() : [], names, dir); // (the chats' dots, the badges: their own tests)
    for (const name of names) {
      assert.deepEqual(size(path.join(dir, name)), name.endsWith("-2x.png") ? [44, 44] : [22, 22], name);
      // (the ground Talpy sits on, its ink's lowest row, is a sharp line: a whole pixel, at both sizes)
      const rows = alphaRows(path.join(dir, name));
      const lowest = rows.reduce((last, row, y) => (row.some((a) => a > 0) ? y : last), -1);
      assert.equal(Math.max(...rows[lowest]), 255, `${name}: its lowest row of ink, ${lowest}, is all there`);
      assert.ok(fs.readFileSync(path.join(dir, name)).equals(fs.readFileSync(path.join(ICONS, name))), `${name}: the drawn one`);
    }
  }
});

// After "Go to the Chat That Needs You", the chats that need you and those at work: "name — waiting", "name — working",
// each with its colour: where the panel draws a menu item's icon (KDE), as that, else as a ● before the name
test("a coloured chat in the tray menu has its dot icon on KDE, and ● before its name elsewhere", () => {
  nativeTheme.shouldUseDarkColors = false;
  try {
    const chats = [chat("Fix", "waiting", "red"), chat("Build", "working", "white"), chat("Plain", "working")];
    const kde = tray({ env: { XDG_CURRENT_DESKTOP: "KDE" } });
    kde.tray.show(view(withStates("waiting", "working"), { needsYou: true, chats }));
    assert.deepEqual(kde.icon.menu!.labels(), ["Open Talpy Den", "Go to the Chat That Needs You", "-", "Fix — waiting", "Build — working", "Plain — working", "-",
      "New Chat…", "Find a Chat…", "-", "Refresh", "-", "More", "-", "Open Settings", "Quit Talpy Den"]);
    const item = (t: typeof kde, label: string) => t.icon.menu!.items.find((i) => i.label === label)! as { icon?: { path: string; representations: { scaleFactor: number; from: string }[] } };
    assert.equal(path.basename(item(kde, "Fix — waiting").icon!.path), "dot-red-light.png");
    assert.deepEqual(item(kde, "Fix — waiting").icon!.representations.map((r) => [r.scaleFactor, path.basename(r.from)]), [[2, "dot-red-light-2x.png"]]);
    assert.equal(path.basename(item(kde, "Build — working").icon!.path), "dot-white-light.png");
    assert.equal(item(kde, "Plain — working").icon, undefined, "no colour: no icon");
    // (the desktop's dark: the dots follow it, so the menu is made again)
    const before = kde.icon.menus;
    nativeTheme.shouldUseDarkColors = true;
    nativeTheme.emit("updated");
    assert.equal(kde.icon.menus, before + 1);
    assert.equal(path.basename(item(kde, "Fix — waiting").icon!.path), "dot-red-dark.png");
    kde.tray.dispose();
    for (const env of [{ XDG_CURRENT_DESKTOP: "GNOME" }, {}]) {
      const other = tray({ env });
      other.tray.show(view(withStates("waiting", "working"), { needsYou: true, chats }));
      assert.deepEqual(other.icon.menu!.labels().slice(3, 6), ["● Fix — waiting", "● Build — working", "Plain — working"]);
      assert.ok(other.icon.menu!.items.every((i) => i.icon === undefined), "no icons");
      other.tray.dispose();
    }
  } finally {
    nativeTheme.shouldUseDarkColors = false;
  }
});

// The pages take your VS Code theme's colours (setAppTheme), but the tray's icon and its menu's dots sit in the
// desktop's panel: they stay the desktop's dark or light
test("the tray's icons follow the desktop's dark or light, not VS Code's theme", () => {
  nativeTheme.shouldUseDarkColors = true;
  try {
    const t = tray({ env: { XDG_CURRENT_DESKTOP: "KDE" } });
    t.tray.show(view(withStates("waiting"), { needsYou: true, chats: [chat("Fix", "waiting", "red")] }));
    const icon = () => path.basename(t.icon.image.path);
    const dot = () => path.basename((t.icon.menu!.items.find((i) => i.label === "Fix — waiting") as { icon: { path: string } }).icon.path);
    assert.deepEqual([icon(), dot()], ["waiting-dark.png", "dot-red-dark.png"]);
    const [images, menus] = [t.icon.images, t.icon.menus];
    setAppTheme({ id: "Light+", key: "light-plus", kind: "light", name: "Light+" });
    assert.deepEqual([icon(), dot(), t.icon.images, t.icon.menus], ["waiting-dark.png", "dot-red-dark.png", images, menus], "VS Code's light theme: the desktop's dark");
    nativeTheme.shouldUseDarkColors = false;
    nativeTheme.emit("updated");
    setAppTheme({ id: "Dark+", key: "dark-plus", kind: "dark", name: "Dark+" });
    assert.deepEqual([icon(), dot()], ["waiting-light.png", "dot-red-light.png"], "the desktop's light, whatever VS Code's theme");
    t.tray.dispose();
  } finally {
    nativeTheme.shouldUseDarkColors = false;
    setAppTheme({ id: "Dark Modern", key: "dark", kind: "dark", name: "Dark Modern" });
  }
});

// A panel can be dark (Breeze Dark's Plasma style) over light apps (Breeze Light's colour scheme): the
// icon follows the panel (the core's PanelWatch), not the apps; it's painted in the panel's own text colour where that
// isn't the one it's drawn in, as the Plasma widget's panel icon is. The menu's dots stay the apps' (the menu is drawn in
// the colour scheme)
test("the icon is the panel's colours, not the apps': a dark panel over light apps gets the light glyph", () => {
  nativeTheme.shouldUseDarkColors = false;
  const panel = panelState({ dark: true, text: "#fcfcfc" });
  try {
    const t = tray({ env: { XDG_CURRENT_DESKTOP: "KDE" }, panel });
    t.tray.show(view(withStates("waiting"), { chats: [chat("Fix", "waiting", "red")] }));
    const icon = () => path.basename(t.icon.image.path);
    const dot = () => path.basename((t.icon.menu!.items.find((i) => i.label === "Fix — waiting") as { icon: { path: string } }).icon.path);
    assert.deepEqual([icon(), dot()], ["waiting-dark.png", "dot-red-light.png"], "Breeze Dark's text, as drawn: the file itself");
    assert.deepEqual(t.icon.image.representations.map((r) => path.basename(r.from)), ["waiting-dark-2x.png"]);
    // another style's text colour: the glyph painted in it, its 2x too
    const images = t.icon.images;
    panel.set({ dark: true, text: "#D0E0F0" });
    assert.equal(t.icon.images, images + 1);
    assert.equal(icon(), "waiting-dark.png #d0e0f0");
    assert.deepEqual(t.icon.image.representations.map((r) => path.basename(r.from)), ["waiting-dark-2x.png #d0e0f0"]);
    // the same again: not set again
    panel.set({ dark: true, text: "#d0e0f0" });
    assert.equal(t.icon.images, images + 1);
    // a light panel; then one known only to be dark (GNOME's top bar)
    panel.set({ dark: false, text: "#232629" });
    assert.equal(icon(), "waiting-light.png");
    panel.set({ dark: true });
    assert.equal(icon(), "waiting-dark.png");
    // the apps' theme changing moves the dots, not the icon
    nativeTheme.shouldUseDarkColors = true;
    nativeTheme.emit("updated");
    assert.deepEqual([icon(), dot()], ["waiting-dark.png", "dot-red-dark.png"]);
    nativeTheme.shouldUseDarkColors = false;
    nativeTheme.emit("updated");
    assert.deepEqual([icon(), dot()], ["waiting-dark.png", "dot-red-light.png"]);
    // not known: the apps', as before
    panel.set(undefined);
    assert.equal(icon(), "waiting-light.png");
    t.tray.dispose();
    panel.set({ dark: true });
    assert.equal(icon(), "waiting-light.png", "disposed: no more");
  } finally {
    nativeTheme.shouldUseDarkColors = false;
  }
});

// Electron's bitmap is BGRA with each colour premultiplied by its alpha (checked in Electron 45: a pixel of the #fcfcfc
// glyph at alpha 90 reads 89, 89, 89), so a pixel painted keeps its alpha and takes the colour times it
test("a glyph painted in a colour keeps its shape", () => {
  const bitmap = Buffer.from([89, 89, 89, 90, 0, 0, 0, 0, 252, 252, 252, 255]);
  assert.deepEqual([...tintBitmap(bitmap, [208, 224, 240])], [85, 79, 73, 90, 0, 0, 0, 0, 240, 224, 208, 255]);
  assert.deepEqual([...bitmap.subarray(0, 4)], [89, 89, 89, 90], "the bitmap given is left as it is");
});

test("a chat item opens its chat", () => {
  const t = tray();
  const chats = [chat("Fix", "waiting", "red"), chat("Build", "working")];
  t.tray.show(view(withStates("waiting", "working"), { needsYou: true, chats }));
  t.icon.menu!.click("Build — working");
  assert.deepEqual(t.ran, [{ call: "openChat", chat: chats[1].ref }]);
  assert.deepEqual(t.labels, ["Build — working"], "a failure names the item");
  t.tray.dispose();
});

test("the menu is made again when a chat's name, state or colour changes", () => {
  const t = tray();
  const show = (...chats: TrayChat[]) => t.tray.show(view(withStates("working"), { chats }));
  show(chat("Fix", "working"));
  const made = t.icon.menus;
  show(chat("Fix", "working"));
  assert.equal(t.icon.menus, made, "not while they stay");
  show(chat("Fix 2", "working"));
  assert.equal(t.icon.menus, made + 1, "the name");
  show(chat("Fix 2", "waiting"));
  assert.equal(t.icon.menus, made + 2, "the state");
  show(chat("Fix 2", "waiting", "blue"));
  assert.equal(t.icon.menus, made + 3, "the colour");
  show();
  assert.equal(t.icon.menus, made + 4, "none left");
  assert.deepEqual(t.icon.menu!.labels(), ["Open Talpy Den", "New Chat…", "Find a Chat…", "-", "Refresh", "-", "More", "-", "Open Settings", "Quit Talpy Den"]);
  t.tray.dispose();
});

test("every colour has its dot icons, light and dark, and their 2x", () => {
  for (const color of CHAT_COLORS) {
    for (const theme of ["light", "dark"]) {
      for (const suffix of ["", "-2x"]) {
        for (const dir of [ICONS, path.join(APP, "dist", "tray")]) {
          const file = path.join(dir, `dot-${color}-${theme}${suffix}.png`);
          const png = fs.readFileSync(file);
          assert.equal(png.subarray(1, 4).toString("latin1"), "PNG", file);
          assert.deepEqual([png.readUInt32BE(16), png.readUInt32BE(20)], suffix ? [32, 32] : [16, 16], file);
        }
      }
    }
  }
});

test("a chat's name in the menu has its & doubled and is capped at 60 characters", () => {
  assert.equal(menuName("R&D plan"), "R&&D plan");
  assert.equal(menuName("short"), "short");
  assert.equal(menuName("x".repeat(60)), "x".repeat(60));
  assert.equal(menuName("y".repeat(80)), "y".repeat(59) + "…");
  const t = tray();
  t.tray.show(view(withStates("working"), { chats: [chat("R&D " + "z".repeat(70), "working")] }));
  assert.deepEqual(t.icon.menu!.labels()[2], "R&&D " + "z".repeat(55) + "… — working");
  t.icon.menu!.click(t.icon.menu!.labels()[2]);
  assert.equal((t.ran[0] as { chat: { name: string } }).chat.name, "R&D " + "z".repeat(70), "the click carries the chat's own name");
  // (a chat whose ids change: the menu is made again, so a click carries the new ref)
  const made = t.icon.menus;
  const other = chat("Same", "working");
  t.tray.show(view(withStates("working"), { chats: [other] }));
  t.tray.show(view(withStates("working"), { chats: [{ ...other, ref: { ...other.ref, sessionId: "new" } }] }));
  assert.equal(t.icon.menus, made + 2);
  t.tray.dispose();
});

// The label a failure names the item by is the chat's name as it reads ("R&D — working"), not the
// menu's escaped one ("R&&D")
test("a chat item's failure names it as it reads, not with its & doubled", () => {
  const t = tray();
  t.tray.show(view(withStates("working"), { chats: [chat("R&D plan", "working")] }));
  t.icon.menu!.click("R&&D plan — working");
  assert.deepEqual(t.labels, ["R&D plan — working"]);
  t.tray.dispose();
});

// The app's start that throws (a disk error in the import's writes, say): said, shown in an error box,
// and the app exits, so the single-instance lock goes with it and the next start starts
test("a start that throws is said, shown, and the app exits", () => {
  const said: string[] = [];
  const boxes: string[][] = [];
  const exits: number[] = [];
  const deps = { log: (m: string) => void said.push(m), errorBox: (title: string, text: string) => void boxes.push([title, text]), exit: (code: number) => void exits.push(code) };
  startOrExit(() => undefined, deps);
  assert.deepEqual([said, boxes, exits], [[], [], []]);
  startOrExit(() => {
    throw new Error("EIO: i/o error, write");
  }, deps);
  assert.equal(said.length, 1);
  assert.match(said[0], /couldn't start.*EIO/);
  assert.deepEqual(boxes, [["Talpy Den couldn't start", "Error: EIO: i/o error, write"]]);
  assert.deepEqual(exits, [1]);
});

// ---------------------------------------------------------------- the badge and the blink (trayBadge.ts)

// A pixel of an image made with its pixels (BGRA, premultiplied, as Electron's), as [r, g, b, a]
function pixel(image: StubImage, x: number, y: number): number[] {
  const { bitmap, width } = image.pixels!;
  const at = (y * width + x) * 4;
  return [bitmap[at + 2], bitmap[at + 1], bitmap[at], bitmap[at + 3]];
}

// A pixel of Talpy's, whole (opaque), away from the badge (the icon's bottom left quarter)
function talpyAt(image: StubImage): [number, number] {
  for (let y = 21; y > 11; y--) for (let x = 0; x < 10; x++) if (pixel(image, x, y)[3] === 255) return [x, y];
  throw new Error("no ink in the bottom left quarter");
}

const rgba = (hex: string) => [...[1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)), 255];

// The widget's rule (CompactRepresentation.qml): one count, the most urgent: the chats that need you, red, else those
// that finished since you last looked, green; the panel's colours where they're known, else Breeze's
test("the badge counts the chats that need you, red, else those that finished unseen, green: 1 to 9, then 9+", () => {
  assert.equal(trayBadge({ waiting: 0, finished: 0 }), undefined);
  assert.deepEqual(trayBadge({ waiting: 3, finished: 5 }), { label: "3", urgent: true });
  assert.deepEqual(trayBadge({ waiting: 0, finished: 2 }), { label: "2", urgent: false });
  assert.deepEqual(trayBadge({ waiting: 9, finished: 0 }), { label: "9", urgent: true });
  assert.deepEqual(trayBadge({ waiting: 0, finished: 12 }), { label: "9+", urgent: false });
  assert.deepEqual([badgeFill(true), badgeFill(false)], [BREEZE_BADGE.negative, BREEZE_BADGE.positive]);
  assert.deepEqual([badgeFill(true, { negative: "#FF0000", positive: "#00aa00" }), badgeFill(false, { negative: "#ff0000", positive: "#00aa00" })], ["#ff0000", "#00aa00"]);
  assert.equal(badgeFill(false, { negative: "#ff0000" }), BREEZE_BADGE.positive, "the panel's green not known: Breeze's");
  assert.equal(badgeFill(true, { negative: "red" }), BREEZE_BADGE.negative, "not a colour it takes");
  assert.deepEqual([badgeFile("3"), badgeFile("9+", true)], ["badge-3.png", "badge-9plus-2x.png"]);
});

// build/trayIcons.mjs's labels: each white, as big as its badge (12 px tall at 22 px, 23 at 44; a circle for a digit,
// wider for 9+, never wider than the icon), in build/tray and in the built app
test("every badge label has its pictures, white, as big as its badge, at 22 px and 44 px", () => {
  nativeImage.realPixels = true;
  try {
    for (const dir of [ICONS, path.join(APP, "dist", "tray")]) {
      for (const label of ["1", "2", "3", "4", "5", "6", "7", "8", "9", "9+"]) {
        for (const double of [false, true]) {
          const file = path.join(dir, badgeFile(label, double));
          const image = nativeImage.createFromPath(file);
          const { width, height } = image.getSize();
          assert.equal(height, double ? 23 : 12, file);
          assert.ok(label === "9+" ? width > height && width <= (double ? 44 : 22) : width === height, `${file}: ${width}`);
          const { bitmap } = image.pixels!;
          let ink = 0;
          for (let i = 0; i < bitmap.length; i += 4) {
            assert.deepEqual([bitmap[i], bitmap[i + 1], bitmap[i + 2]], [bitmap[i + 3], bitmap[i + 3], bitmap[i + 3]], `${file}: white`);
            if (bitmap[i + 3] >= 200) ink++;
          }
          assert.ok(ink >= (double ? 20 : 4), `${file}: its label is there (${ink})`);
          assert.ok(fs.readFileSync(file).equals(fs.readFileSync(path.join(ICONS, badgeFile(label, double)))), `${file}: the drawn one`);
        }
      }
    }
  } finally {
    nativeImage.realPixels = false;
  }
});

// The badge on the icon: at its top right corner, in the panel's red or green (Breeze's where they aren't known), its
// label white, parted from Talpy by a ring the panel shows through; Talpy as he is elsewhere; at 22 px and 44 px
test("the icon shows its badge: the chats that need you in red, else those that finished in green, in the panel's colours", () => {
  nativeImage.realPixels = true;
  const panel = panelState({ dark: true, text: "#fcfcfc" });
  try {
    const t = tray({ env: { XDG_CURRENT_DESKTOP: "KDE" }, panel });
    const plain = nativeImage.createFromPath(path.join(ICONS, "waiting-dark.png"));
    t.tray.show(view(withStates("waiting"), { badge: { waiting: 3, finished: 1 } }));
    const image = t.icon.image;
    const double = image.representations.find((r) => r.scaleFactor === 2)!.image!;
    assert.deepEqual([image.getSize(), double.getSize()], [{ width: 22, height: 22 }, { width: 44, height: 44 }]);
    assert.deepEqual([pixel(image, 16, 1), pixel(double, 32, 2)], [rgba(BREEZE_BADGE.negative), rgba(BREEZE_BADGE.negative)], "Breeze's red: the panel's isn't known");
    assert.equal(pixel(image, 9, 6)[3], 0, "the ring: the panel shows through");
    const [x, y] = talpyAt(plain);
    assert.deepEqual(pixel(image, x, y), pixel(plain, x, y), "Talpy as he is");
    // the label white where its ink is whole
    const label = nativeImage.createFromPath(path.join(ICONS, "badge-3.png"));
    const ink = [...Array(12 * 12).keys()].find((i) => pixel(label, i % 12, Math.floor(i / 12))[3] === 255)!;
    assert.deepEqual(pixel(image, 10 + (ink % 12), Math.floor(ink / 12)), [255, 255, 255, 255]);
    // none needs you, twelve finished: 9+, in the panel's own green
    panel.set({ dark: true, text: "#fcfcfc", negative: "#ff0000", positive: "#00aa00" });
    t.tray.show(view(withStates("idle"), { badge: { waiting: 0, finished: 12 } }));
    assert.deepEqual(t.icon.image.getSize(), { width: 22, height: 22 });
    assert.deepEqual(pixel(t.icon.image, 12, 1), rgba("#00aa00"));
    // a badge's picture is made once: shown again, the same one
    t.tray.show(view(withStates("waiting"), { badge: { waiting: 3, finished: 0 } }));
    const red = t.icon.image;
    assert.deepEqual(pixel(red, 16, 1), rgba("#ff0000"));
    t.tray.show(view(withStates("waiting"), { badge: { waiting: 4, finished: 0 } }));
    t.tray.show(view(withStates("waiting"), { badge: { waiting: 3, finished: 0 } }));
    assert.equal(t.icon.image, red);
    // none: the pose's own file again
    const images = t.icon.images;
    t.tray.show(view(withStates("waiting")));
    assert.deepEqual([path.basename(t.icon.image.path), t.icon.images], ["waiting-dark.png", images + 1]);
    t.tray.dispose();
  } finally {
    nativeImage.realPixels = false;
  }
});

// The composing itself (Electron's bitmaps: BGRA, premultiplied): the badge's pixels over the icon's, the ring cleared,
// what's away from it left as it was; dimmed, every channel at a fifth
test("a badge is drawn into the icon's bitmap, and a dimmed bitmap is at a fifth", () => {
  const px = 22;
  const icon = Buffer.alloc(px * px * 4, 200); // (all of it ink)
  const label = Buffer.alloc(12 * 12 * 4); // (no ink: the badge alone)
  const out = withBadge(icon, px, label, 12, 12, [218, 68, 83], 1);
  assert.equal(out.length, icon.length);
  const at = (x: number, y: number) => [...out.subarray((y * px + x) * 4, (y * px + x) * 4 + 4)];
  assert.deepEqual(at(16, 6), [83, 68, 218, 255], "the badge, BGRA");
  assert.deepEqual(at(9, 6), [0, 0, 0, 0], "the ring");
  assert.deepEqual(at(2, 20), [200, 200, 200, 200], "away from it");
  assert.ok(at(20, 1)[3] > 0 && at(20, 1)[3] < 255, "its round edge: part of the pixel");
  assert.ok(icon.every((v) => v === 200), "the icon given is left as it is");
  assert.deepEqual(withBadge(icon, px, label, 30, 12, [0, 0, 0], 1), icon, "a badge wider than the icon: the icon as it is");
  assert.deepEqual([...dimmed(Buffer.from([255, 100, 10, 255]))], [51, 20, 2, 51]);
});

// The widget's blink: every 450 ms Talpy at a fifth, then whole, the badge as it is, while a chat that began to need
// you hasn't been seen (the core's view.blink.unseen); each step one picture set, each picture made once; seen, it stops
// whole and no timer runs
test("the icon blinks while a chat that needs you hasn't been seen, a picture each 450 ms, and stops whole once it's seen", () => {
  mock.timers.enable({ apis: ["setInterval"] });
  nativeImage.realPixels = true;
  try {
    const t = tray();
    const waits = (unseen: number) => view(withStates("waiting"), { badge: { waiting: 1, finished: 0 }, blink: { unseen, finishes: 0, on: true } });
    t.tray.show(waits(1));
    const [whole, images] = [t.icon.image, t.icon.images];
    mock.timers.tick(449);
    assert.equal(t.icon.images, images, "not before 450 ms");
    mock.timers.tick(1);
    const dim = t.icon.image;
    assert.equal(t.icon.images, images + 1);
    assert.notEqual(dim, whole);
    const [x, y] = talpyAt(whole);
    assert.deepEqual(pixel(dim, x, y), pixel(whole, x, y).map((v) => Math.round(v * 0.2)), "Talpy at a fifth");
    assert.deepEqual(pixel(dim, 16, 1), pixel(whole, 16, 1), "the badge as it is");
    mock.timers.tick(450);
    assert.equal(t.icon.image, whole, "whole again: the picture kept");
    mock.timers.tick(450 * 5);
    assert.deepEqual([t.icon.images, t.icon.image], [images + 7, dim], "one picture a step");
    // the same view again: it goes on
    t.tray.show(waits(1));
    mock.timers.tick(450);
    assert.deepEqual([t.icon.images, t.icon.image], [images + 8, whole]);
    // seen: whole at once, then nothing
    mock.timers.tick(450);
    assert.equal(t.icon.image, dim);
    t.tray.show(waits(0));
    assert.deepEqual([t.icon.image, t.icon.images], [whole, images + 10]);
    mock.timers.tick(5000);
    assert.equal(t.icon.images, images + 10, "no timer");
    t.tray.dispose();
  } finally {
    mock.timers.reset();
    nativeImage.realPixels = false;
  }
});

// A chat that finished unseen (the core's count of the turns that did, view.blink.finishes, grows): three blinks, six
// steps, then whole; one more: three again, also when it comes on a dimmed step (its third shows); the badge's count
// going down and up (a host's check failed, then it answered) pulses nothing, and neither does one finishing while
// another goes back to work grow it; each step one picture at most; none left unseen (you looked): they stop
test("a chat that finished unseen pulses the icon three times; looking stops it", () => {
  mock.timers.enable({ apis: ["setInterval"] });
  try {
    const t = tray();
    const finished = (n: number, finishes: number) => view(withStates("idle"), { badge: { waiting: 0, finished: n }, blink: { unseen: 0, finishes, on: true } });
    t.tray.show(finished(0, 0));
    t.tray.show(finished(1, 1));
    const [whole, images] = [t.icon.image, t.icon.images];
    // (the pictures each step shows, and how many were set in it)
    const steps = (n: number) => [...Array(n).keys()].map(() => {
      const was = t.icon.images;
      mock.timers.tick(450);
      return [t.icon.image === whole ? "whole" : "dim", t.icon.images - was].join(" ");
    });
    assert.deepEqual(steps(8), ["dim 1", "whole 1", "dim 1", "whole 1", "dim 1", "whole 1", "whole 0", "whole 0"], "six steps, whole at the end");
    t.tray.show(finished(1, 1));
    mock.timers.tick(450 * 3);
    assert.equal(t.icon.images, images + 6, "the same count: nothing");
    // its host's check failed (the badge's count down), then it answered (up again): nothing finished, nothing
    t.tray.show(finished(0, 1));
    t.tray.show(finished(1, 1));
    const back = t.icon.images;
    mock.timers.tick(450 * 3);
    assert.deepEqual([t.icon.images, t.icon.image], [back, whole], "no pulse");
    // one finishes as another goes back to work (the badge's count stays): three blinks
    t.tray.show(finished(1, 2));
    assert.deepEqual(steps(7), ["dim 1", "whole 1", "dim 1", "whole 1", "dim 1", "whole 1", "whole 0"], "another: three blinks again");
    // one more on a dimmed step: three blinks still, whole at the end, one picture a step
    t.tray.show(finished(1, 3));
    assert.deepEqual(steps(1), ["dim 1"]);
    t.tray.show(finished(1, 4));
    assert.deepEqual(steps(8), ["whole 1", "dim 1", "whole 1", "dim 1", "whole 1", "dim 1", "whole 1", "whole 0"], "its third blink shows");
    t.tray.show(finished(1, 5));
    mock.timers.tick(450);
    const dim = t.icon.image;
    t.tray.show(finished(0, 5));
    assert.notEqual(t.icon.image, dim);
    assert.equal(path.basename(t.icon.image.path), "idle-light.png", "seen: whole, no badge");
    const after = t.icon.images;
    mock.timers.tick(5000);
    assert.equal(t.icon.images, after, "no timer");
    t.tray.dispose();
  } finally {
    mock.timers.reset();
  }
});

// The setting trayBlink off (view.blink.on false): no blink and no pulses; turned off mid-blink, whole at once. No tray
// the desktop shows: no timer. Disposed (the app quits): none
test("no blink with the setting off, without a tray to show it in, or once the tray is gone", () => {
  mock.timers.enable({ apis: ["setInterval"] });
  try {
    const t = tray();
    const icon = (unseen: number, on: boolean, finished = 0) => view(withStates("waiting"), { badge: { waiting: 1, finished }, blink: { unseen, finishes: finished, on } });
    t.tray.show(icon(1, false));
    const [whole, images] = [t.icon.image, t.icon.images];
    mock.timers.tick(5000);
    assert.equal(t.icon.images, images, "off: no timer");
    t.tray.show(icon(1, false, 1));
    mock.timers.tick(5000);
    assert.equal(t.icon.images, images, "off: no pulses either");
    t.tray.show(icon(1, true, 1));
    mock.timers.tick(450);
    assert.equal(t.icon.images, images + 1);
    t.tray.show(icon(1, false, 1));
    assert.deepEqual([t.icon.image, t.icon.images], [whole, images + 2], "turned off: whole at once");
    mock.timers.tick(5000);
    assert.equal(t.icon.images, images + 2);
    // the desktop's tray gone: stops; back: blinks again
    t.tray.show(icon(1, true, 1));
    mock.timers.tick(450);
    t.watcher.set(false);
    assert.equal(t.icon.image, whole);
    const gone = t.icon.images;
    mock.timers.tick(5000);
    assert.equal(t.icon.images, gone, "no tray: no timer");
    t.watcher.set(true);
    mock.timers.tick(450);
    assert.equal(t.icon.images, gone + 1);
    t.tray.dispose();
    const disposed = t.icon.images;
    mock.timers.tick(5000);
    assert.equal(t.icon.images, disposed, "disposed: no timer");
  } finally {
    mock.timers.reset();
  }
});

// Colored (the setting trayIcon), Talpy in his state's colour, as the widget's stateColor: at work the Plasma style's
// focus colour, a chat that needs you its neutral one, your turn its positive one, none running its inactive text;
// Breeze's where the style gives none (Breeze Dark's style has no DecorationFocus), GNOME's and elsewhere. Plain (the
// default, and any other value): the panel's text colour, as before. The badge stays as it is
test("the icon's colour: Plain, the panel's text colour; Colored, the state's, the Plasma style's or Breeze's", () => {
  assert.deepEqual([trayIconOf("colored"), trayIconOf("plain"), trayIconOf(undefined), trayIconOf("coloured")], ["colored", "plain", "colored", "colored"]);
  const style = { dark: true, text: "#fcfcfc", focus: "#1d99f3", neutral: "#ff8800", positive: "#00aa00", negative: "#ff0000", disabled: "#888888" };
  assert.deepEqual((OVERALLS as readonly Overall[]).map((o) => stateColor(o, style, true)), ["#ff8800", "#1d99f3", "#00aa00", "#888888"], "waiting, working, idle, none");
  assert.deepEqual((OVERALLS as readonly Overall[]).map((o) => stateColor(o, { dark: true }, true)),
    [BREEZE_STATE.neutral, BREEZE_STATE.focus, BREEZE_STATE.positive, BREEZE_STATE.disabled.dark], "GNOME's top bar: Breeze's");
  assert.equal(stateColor("none", undefined, false), BREEZE_STATE.disabled.light, "not known, a light panel: Breeze's");
  assert.equal(stateColor("working", { dark: false, focus: "blue" }, false), BREEZE_STATE.focus, "not a colour it takes");
  let setting: TrayIconStyle = "plain";
  const panel = panelState({ dark: true, text: "#fcfcfc", positive: "#00aa00" });
  const t = tray({ env: { XDG_CURRENT_DESKTOP: "KDE" }, panel, style: () => setting });
  const icon = () => path.basename(t.icon.image.path);
  t.tray.show(view(withStates("idle")));
  assert.equal(icon(), "idle-dark.png", "Plain: Breeze Dark's text, as drawn");
  setting = "colored";
  t.tray.restyle();
  assert.equal(icon(), "idle-dark.png #00aa00", "Colored: your turn, the style's green");
  assert.deepEqual(t.icon.image.representations.map((r) => path.basename(r.from)), ["idle-dark-2x.png #00aa00"], "its 2x too");
  t.tray.show(view(withStates("waiting")));
  assert.equal(icon(), `waiting-dark.png ${BREEZE_STATE.neutral}`, "a chat needs you: the style gives no orange, Breeze's");
  t.tray.show(view(withStates()));
  assert.equal(icon(), `none-dark.png ${BREEZE_STATE.disabled.dark}`);
  setting = "plain";
  t.tray.restyle();
  assert.equal(icon(), "none-dark.png", "Plain again");
  t.tray.dispose();
});

// The glance (the widget's working Talpy, slowly): while the overall state is working, a pose every 1.5 s (never faster
// than one a second), ahead, left, right, one picture set a step; its timer only while it glances: not while the state
// is another, the screen is locked or the desktop has no tray; back at work it starts ahead
// Talpy still: the state's look, never a glance (ahead at work, the timer off); playful or quiet, as before
test("with Talpy still the icon shows the state's look without glancing", () => {
  mock.timers.enable({ apis: ["setInterval"] });
  try {
    const t = tray();
    const pose = () => path.basename(t.icon.image.path).replace(/-light\.png$/, "");
    t.tray.show(view(withStates("working"), { level: "quiet" }));
    mock.timers.tick(GLANCE_MS);
    assert.equal(pose(), "working-glance-1", "quiet: he glances");
    t.tray.show(view(withStates("working"), { level: "still" }));
    assert.equal(pose(), "working", "still: ahead at once");
    const still = t.icon.images;
    mock.timers.tick(GLANCE_MS * 10);
    assert.equal(t.icon.images, still, "still: no glance");
    t.tray.show(view(withStates("waiting", "working"), { level: "still" }));
    assert.equal(pose(), "waiting", "the state's look");
    t.tray.show(view(withStates("working"), { level: "playful" }));
    mock.timers.tick(GLANCE_MS);
    assert.equal(pose(), "working-glance-1", "playful: on again");
    t.tray.dispose();
  } finally {
    mock.timers.reset();
  }
});

test("Talpy glances while a chat works, a pose every 1.5 s, and holds still otherwise or while the screen is locked", () => {
  assert.ok(GLANCE_MS >= 1000 && GLANCE_MS <= 2000, `about 1.5 s, never faster than 1 a second: ${GLANCE_MS}`);
  mock.timers.enable({ apis: ["setInterval"] });
  try {
    const lock = lockState();
    const t = tray({ lock });
    const pose = () => path.basename(t.icon.image.path).replace(/-light\.png$/, "");
    t.tray.show(view(withStates("working")));
    const images = t.icon.images;
    assert.equal(pose(), "working", "ahead");
    mock.timers.tick(GLANCE_MS - 1);
    assert.equal(t.icon.images, images, "not before 1.5 s");
    const steps = (n: number) => [...Array(n).keys()].map(() => {
      const was = t.icon.images;
      mock.timers.tick(GLANCE_MS);
      return `${pose()} ${t.icon.images - was}`;
    });
    mock.timers.tick(1);
    assert.equal(pose(), "working-glance-1", "to the left");
    assert.deepEqual(steps(4), ["working-glance-2 1", "working 1", "working-glance-1 1", "working-glance-2 1"], "right, ahead, … one picture a step");
    // your turn: the idle pose, and no timer
    t.tray.show(view(withStates("idle")));
    assert.equal(pose(), "idle");
    const idle = t.icon.images;
    mock.timers.tick(GLANCE_MS * 10);
    assert.equal(t.icon.images, idle, "not at work: nothing");
    // at work again: ahead first
    t.tray.show(view(withStates("working")));
    assert.equal(pose(), "working");
    assert.deepEqual(steps(1), ["working-glance-1 1"]);
    // the screen locked: the pose he's at, nothing set; unlocked, on from there
    lock.set(true);
    const locked = t.icon.images;
    mock.timers.tick(GLANCE_MS * 10);
    assert.deepEqual([t.icon.images, pose()], [locked, "working-glance-1"], "locked: no timer");
    lock.set(false);
    assert.deepEqual(steps(1), ["working-glance-2 1"]);
    // a chat that needs you: its pose (waiting), no glance
    t.tray.show(view(withStates("waiting", "working")));
    assert.equal(pose(), "waiting");
    const waiting = t.icon.images;
    mock.timers.tick(GLANCE_MS * 10);
    assert.equal(t.icon.images, waiting, "overall waiting: no glance");
    // no tray the desktop shows: none; disposed: none
    t.tray.show(view(withStates("working")));
    t.watcher.set(false);
    const gone = t.icon.images;
    mock.timers.tick(GLANCE_MS * 10);
    assert.equal(t.icon.images, gone, "no tray: no timer");
    t.watcher.set(true);
    assert.match(steps(1)[0], / 1$/, "back: on again");
    t.tray.dispose();
    const disposed = t.icon.images;
    mock.timers.tick(GLANCE_MS * 10);
    assert.equal(t.icon.images, disposed, "disposed: no timer");
  } finally {
    mock.timers.reset();
  }
});

// Each picture is made once (a pose, in its colour, with its badge, dimmed or not, at both scales) and kept: after the
// glance's first loop no file is read and nothing is composed again; a change of the look (the setting, the panel's
// colours) makes them anew, once
test("the glance's pictures are made once: nothing read or composed after its first loop", () => {
  mock.timers.enable({ apis: ["setInterval"] });
  const reads = mock.method(nativeImage, "createFromPath");
  const composed = mock.method(nativeImage, "createFromBitmap");
  try {
    let setting: TrayIconStyle = "colored";
    const t = tray({ style: () => setting });
    t.tray.show(view(withStates("working"), { badge: { waiting: 0, finished: 2 } }));
    mock.timers.tick(GLANCE_MS * GLANCE.length);
    // (each pose at 22 px and 44 px: its glyph and the badge's label read, then painted with the badge on it)
    assert.deepEqual([reads.mock.callCount(), composed.mock.callCount()] , [GLANCE.length * 4 + 2, GLANCE.length * 2 + 2], "the first loop: each pose made once (and Talpy asleep, as the icon starts)");
    const [read, made, images] = [reads.mock.callCount(), composed.mock.callCount(), t.icon.images];
    mock.timers.tick(GLANCE_MS * GLANCE.length * 20);
    assert.deepEqual([reads.mock.callCount() - read, composed.mock.callCount() - made, t.icon.images - images], [0, 0, GLANCE.length * 20], "twenty loops more: nothing made, a picture set a step");
    // Plain, Breeze's panel: the files' own images, read once each
    setting = "plain";
    t.tray.restyle();
    t.tray.show(view(withStates("working")));
    mock.timers.tick(GLANCE_MS * GLANCE.length);
    const [read2, made2] = [reads.mock.callCount(), composed.mock.callCount()];
    mock.timers.tick(GLANCE_MS * GLANCE.length * 20);
    assert.deepEqual([reads.mock.callCount() - read2, composed.mock.callCount() - made2], [0, 0]);
    t.tray.dispose();
  } finally {
    reads.mock.restore();
    composed.mock.restore();
    mock.timers.reset();
  }
});

// The blink and the glance together: a chat finishes unseen while another works; its three blinks keep their rhythm
// (450 ms, dimmed and whole) on the pose Talpy is at, the glance waits, and goes on 1.5 s after the last blink
test("while the icon blinks, the glance waits, and goes on after", () => {
  mock.timers.enable({ apis: ["setInterval"] });
  try {
    const t = tray();
    const shown = () => `${path.basename(t.icon.image.path).replace(/-light\.png.*$/, "")}${t.icon.image.path.includes(" #") ? " dim" : ""}`;
    // (its badge left out here: the stub names a picture with a badge after the badge's label)
    const working = (finishes: number) => view(withStates("working", "idle"), { blink: { unseen: 0, finishes, on: true } });
    t.tray.show(working(0));
    mock.timers.tick(GLANCE_MS);
    assert.equal(shown().split(" ")[0], "working-glance-1");
    // a chat finished: six steps of 450 ms on the left pose, one picture each, no glance meanwhile
    t.tray.show(working(1));
    const steps = [...Array(7).keys()].map(() => {
      const was = t.icon.images;
      mock.timers.tick(450);
      return `${shown()} ${t.icon.images - was}`;
    });
    const left = "working-glance-1";
    assert.deepEqual(steps, [`${left} dim 1`, `${left} 1`, `${left} dim 1`, `${left} 1`, `${left} dim 1`, `${left} 1`, `${left} 0`],
      "the blink's six steps on the pose he's at, then whole");
    // then the glance again: 1.5 s on, the next pose
    const after = t.icon.images;
    mock.timers.tick(GLANCE_MS - 450 - 1);
    assert.equal(t.icon.images, after);
    mock.timers.tick(451);
    assert.deepEqual([shown().split(" ")[0], t.icon.images - after], ["working-glance-2", 1]);
    t.tray.dispose();
  } finally {
    mock.timers.reset();
  }
});

// The tray's menu as it's shown: each click (a submenu's too) notes the activation token the tray's host gives with it
// (pageWindow.ts activationGiven, whose effect is dashboard.test.ts's), then does what it did
test("the menu shown: each item's click, a submenu's too, does what it did, nothing else changed", () => {
  const clicked: unknown[][] = [];
  const items = clicksGiveActivation([
    { label: "Open Talpy Den", click: (...args: unknown[]) => void clicked.push(["open", ...args]) },
    { type: "separator" },
    { label: "More", submenu: [{ label: "Refresh", click: () => void clicked.push(["refresh"]) }, { label: "Talpy", enabled: false }] },
  ]);
  assert.deepEqual(items.map((i) => [i.label, i.type, i.enabled]), [["Open Talpy Den", undefined, undefined], [undefined, "separator", undefined], ["More", undefined, undefined]]);
  (items[0].click as (...a: unknown[]) => void)("item", "window", "event");
  const more = items[2].submenu as { label?: string; click?: () => void; enabled?: boolean }[];
  more[0].click!();
  assert.deepEqual(clicked, [["open", "item", "window", "event"], ["refresh"]]);
  assert.deepEqual([more[1].label, more[1].enabled, "click" in more[1]], ["Talpy", false, false]);
});
