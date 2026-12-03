// The app's windows take the app's theme (src/main/windows.ts setAppTheme, Task 23: your VS Code theme, as the core's
// ThemeFollower chooses it): each window's background is its page's in that theme's palette (theme.css: the side bar's
// behind the dashboard, an editor's behind Talpy Chat), and its page is told the theme (talpy:theme, which its preload
// sets as VS Code's webview sets its theme), at once and without a reload; a window made after starts in it. And a
// window KWin says nobody sees (release 3b, Task 33: src/main/kwin.ts) is told so as a hidden one is. On the Electron
// stub.

import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as path from "node:path";
import { test } from "node:test";
import { BUILT_IN_THEMES } from "../../core/src/app/followTheme";
import { Emitter } from "../../core/src/events";
import type { ChatPage, ViewPage } from "../../core/src/ports";
import type { PageTheme } from "../../core/src/shared/theme";
import { AppChats } from "../src/main/chats";
import { AppPages } from "../src/main/dashboard";
import { AppKWin, type KWinBus } from "../src/main/kwin";
import { makeWindow, type PageStart, setAppTheme, themeBackgrounds, useTheme } from "../src/main/windows";
import { BrowserWindow } from "./electron-stub";

// (the stand-in's windows are X11's, windows.ts onWayland, whatever session runs the tests)
delete process.env.WAYLAND_DISPLAY;

const THEME = path.join(__dirname, "..", "..", "..", "vscode", "webview", "theme.css"); // (app/out/test: the repository's)

// What theme.css's palette for key says of a variable
function themeValue(key: string, name: string): string {
  const css = fs.readFileSync(THEME, "utf8");
  const block = new RegExp(`html\\[data-theme="${key}"\\] \\{([^}]*)\\}`).exec(css)?.[1];
  assert.ok(block, `no ${key} palette in theme.css`);
  return new RegExp(`--vscode-${name}: ([^;]+);`).exec(block)![1];
}

const DARK_PLUS: PageTheme = { id: "Dark+", key: "dark-plus", kind: "dark", name: "Dark+" };
const LIGHT_HC: PageTheme = { id: "Default High Contrast Light", key: "hc-light", kind: "hc-light", name: "Light High Contrast" };
const DARK_MODERN: PageTheme = { id: "Dark Modern", key: "dark", kind: "dark", name: "Dark Modern" };

const open = (page: "dashboard" | "chat") =>
  makeWindow({ page, title: "Talpy Den", bounds: { width: 800, height: 600 }, config: { page }, state: undefined }) as unknown as BrowserWindow;
// (what the page's preload is given as it begins)
const started = (win: BrowserWindow) => win.webContents.fromPage("talpy:config") as PageStart;

test("theme.css has a palette for each of VS Code's own themes, and each window's background in it", () => {
  const backgrounds = themeBackgrounds(fs.readFileSync(THEME, "utf8"));
  for (const key of Object.values(BUILT_IN_THEMES)) {
    assert.deepEqual(backgrounds[key], { sideBar: themeValue(key, "sideBar-background"), editor: themeValue(key, "editor-background") }, key);
  }
});

test("setAppTheme re-themes every open window, its background and its page; a window made after starts in it", () => {
  useTheme(THEME);
  setAppTheme(DARK_MODERN);
  try {
    const dash = open("dashboard");
    const chat = open("chat");
    assert.equal(dash.options.backgroundColor, themeValue("dark", "sideBar-background"), "before the page paints: no flash of another colour");
    assert.equal(chat.options.backgroundColor, themeValue("dark", "editor-background"));
    assert.deepEqual(started(dash).theme, DARK_MODERN);
    // VS Code's Dark+: every window at once, nothing reloaded
    setAppTheme(DARK_PLUS);
    assert.deepEqual([dash.background, chat.background], [themeValue("dark-plus", "sideBar-background"), themeValue("dark-plus", "editor-background")]);
    assert.deepEqual([dash.webContents.of("talpy:theme"), chat.webContents.of("talpy:theme")], [[DARK_PLUS], [DARK_PLUS]]);
    assert.deepEqual([dash.webContents.reloads, chat.webContents.reloads], [0, 0]);
    // a page that loads again starts in it
    assert.deepEqual(started(chat).theme, DARK_PLUS);
    // a window closed is told nothing; one made after starts in the theme
    chat.destroy();
    setAppTheme(LIGHT_HC);
    assert.deepEqual(chat.webContents.of("talpy:theme"), [DARK_PLUS]);
    assert.deepEqual(dash.webContents.of("talpy:theme"), [DARK_PLUS, LIGHT_HC]);
    assert.equal(dash.background, themeValue("hc-light", "sideBar-background"));
    const later = open("chat");
    assert.equal(later.options.backgroundColor, themeValue("hc-light", "editor-background"));
    assert.deepEqual(started(later).theme, LIGHT_HC);
    // the same theme again: nothing sent
    setAppTheme({ ...LIGHT_HC });
    assert.deepEqual(dash.webContents.of("talpy:theme"), [DARK_PLUS, LIGHT_HC]);
    dash.destroy();
    later.destroy();
  } finally {
    setAppTheme(DARK_MODERN);
  }
});

// A window KWin says nobody sees (covered all over, minimized by KWin, another desktop, Show Desktop: the script's
// word, through AppKWin) isn't visible: the dashboard's page is told so, as when it's hidden (its beat stops and what
// it's sent waits: heldView.ts, so it draws nothing), and a chat's surface isn't visible, so the core reads nothing
// for it (chatPanes.ts); KWin's word that it's seen again: told at once. That a page told hidden draws nothing is
// chatPage.test.ts's; the real paints are counted in a nested KWin (tools/kwin/nested.sh).
test("a window KWin says nobody sees is told it's hidden and isn't read for, and is told it's seen again once KWin says so", async () => {
  const tells = new Emitter<unknown>();
  let answer: ((word: unknown) => Promise<unknown>) | undefined;
  const bus: KWinBus = {
    onTell: tells.event, onDidLose: new Emitter<void>().event, onDidChangeKWin: new Emitter<void>().event,
    answer: (fn) => {
      answer = fn;
      return { dispose: () => undefined };
    },
  };
  const kwin = new AppKWin({ bus, log: () => undefined });
  const state = { get: <T>(_key: string, fallback: T): T => fallback, update: async () => undefined };
  // the dashboard, shown, its page ready
  const pages = new AppPages(state as never, () => undefined, () => undefined);
  const opened: ViewPage[] = [];
  pages.onDidOpen((page) => void opened.push(page));
  await pages.show();
  const dash = BrowserWindow.made.at(-1)!;
  dash.webContents.fromPage("talpy:config");
  dash.webContents.fromPage("talpy:post", { type: "ready" });
  const told: boolean[] = [];
  opened[0].onDidChangeVisible((v) => void told.push(v));
  // a chat's window, shown once it's drawn
  const lock = { locked: false, onDidChange: new Emitter<boolean>().event };
  const chats = new AppChats(state as never, () => undefined, lock, { modal: () => false, log: () => undefined });
  const page = { tab: "chat", local: true, scale: 1, split: true, font: "", suggest: true, side: { open: false, pick: "" }, fresh: false } as unknown as ChatPage;
  const surface = chats.open("|k-1", "Fix the tray", page);
  BrowserWindow.made.at(-1)!.emit("ready-to-show");
  let views = 0;
  surface.onDidChangeView(() => void views++);
  // KWin gets them, then covers both
  await answer!({ kind: "added", id: "{d}", caption: "Talpy Den" });
  await answer!({ kind: "added", id: "{c}", caption: "Fix the tray — Talpy Chat" });
  assert.deepEqual([pages.visible, surface.visible], [true, true]);
  tells.fire({ kind: "seen", id: "{d}", seen: false });
  tells.fire({ kind: "seen", id: "{c}", seen: false });
  assert.deepEqual([pages.visible, opened[0].visible, told, surface.visible, views], [false, false, [false], false, 1]);
  // seen again
  tells.fire({ kind: "seen", id: "{d}", seen: true });
  tells.fire({ kind: "seen", id: "{c}", seen: true });
  assert.deepEqual([pages.visible, told, surface.visible, views], [true, [false, true], true, 2]);
  surface.dispose();
  pages.quitting();
  dash.close();
  kwin.dispose();
});
