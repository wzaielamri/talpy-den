// The app's windows take the app's theme (src/main/windows.ts setAppTheme, Task 23: your VS Code theme, as the core's
// ThemeFollower chooses it): each window's background is its page's in that theme's palette (theme.css: the side bar's
// behind the dashboard, an editor's behind Talpy Chat), and its page is told the theme (talpy:theme, which its preload
// sets as VS Code's webview sets its theme), at once and without a reload; a window made after starts in it. On the
// Electron stub.

import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as path from "node:path";
import { test } from "node:test";
import { BUILT_IN_THEMES } from "../../core/src/app/followTheme";
import type { PageTheme } from "../../core/src/shared/theme";
import { makeWindow, type PageStart, setAppTheme, themeBackgrounds, useTheme } from "../src/main/windows";
import { BrowserWindow } from "./electron-stub";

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
