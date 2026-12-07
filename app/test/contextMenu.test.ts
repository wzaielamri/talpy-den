// The shared context menu (vscode/webview/components/ContextMenu.tsx), drawn alone on a page of real Electron
// (vscode/dev/menuHarness.tsx, bundled by vscode/esbuild.mjs --harness) with every kind of row it has: an entry, a
// checked and an unchecked one (the unchecked keeps the menu open), a disabled one, a palette row, a line between
// groups. Checked: each row's role and ARIA, the keys (it opens with no row having the keyboard, ↓ the first and ↑ the
// last; ↑ ↓ wrap, ← → along the palette row, Home End PageUp PageDown, Enter and Space run, Escape closes, Tab does
// nothing, the page sees none of them, Ctrl+Shift+P and a letter it does), where the keyboard goes back to, its look
// (the row under the pointer or the keyboard in list.hoverBackground, one at a time; its shadow; over the dialogs), and
// where it opens: at a point (2 px under it, flipped to the other side of the pointer at the window's edges), under a
// button (touching it, above it where it doesn't fit below, never past the window's edge), as VS Code 1.147 does.
// The window is never shown; it needs no display (Chromium's headless platform).

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { pathToFileURL } from "node:url";
import { after, before, test } from "node:test";
import { _electron, type ElectronApplication, type Page } from "playwright-core";

const APP = path.resolve(__dirname, "..", "..");
const VSCODE = path.resolve(APP, "..", "vscode");
const ELECTRON: string = require("electron");
const skip = { skip: fs.existsSync(ELECTRON) ? false : "no Electron binary (run node node_modules/electron/install.js)" };

interface Seen { ran: string[]; closed: number; keys: string[] }
type Win = { seen: Seen; openMenu(at: unknown): void };

let root = "";
let app: ElectronApplication;
let page: Page;

before(async () => {
  if (skip.skip) return;
  const built = spawnSync(process.execPath, [path.join(VSCODE, "esbuild.mjs"), "--harness"], { cwd: VSCODE, encoding: "utf8" });
  assert.equal(built.status, 0, built.stderr);
  root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "talpy-den-menu-")));
  fs.writeFileSync(path.join(root, "package.json"), JSON.stringify({ name: "menu-harness", main: "main.js" }));
  fs.writeFileSync(path.join(root, "main.js"), [
    'const { app, BrowserWindow } = require("electron");',
    "app.whenReady().then(() => {",
    '  const w = new BrowserWindow({ show: false, width: 900, height: 700, webPreferences: { sandbox: true } });',
    '  w.loadFile(process.env.HARNESS);',
    "});",
  ].join("\n"));
  const env = {
    PATH: "/usr/local/bin:/usr/bin:/bin", HOME: root, XDG_CONFIG_HOME: path.join(root, "config"), XDG_RUNTIME_DIR: root, TMPDIR: root,
    DBUS_SESSION_BUS_ADDRESS: `unix:path=${path.join(root, "no-bus")}`, LANG: "C.UTF-8",
    HARNESS: path.join(VSCODE, "dev", "menuHarness.html"),
  };
  app = await _electron.launch({ executablePath: ELECTRON, args: [root, "--ozone-platform=headless", "--disable-gpu"], env, cwd: root, timeout: 60000, chromiumSandbox: true });
  page = await app.firstWindow();
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(900, 700)); // (a window never shown is 1 x 1)
  await page.waitForFunction(() => innerWidth === 900 && innerHeight === 700);
  await page.locator("#before").waitFor({ timeout: 20000 });
}, { timeout: 120000 });

after(async () => {
  await app?.close();
  if (root) fs.rmSync(root, { recursive: true, force: true });
});

const seen = () => page.evaluate(() => (window as unknown as Win).seen);
const menu = () => page.locator(".toolbar-menu");
const open = async (at: unknown) => {
  await page.evaluate((a) => (window as unknown as Win).openMenu(a), at);
  await menu().waitFor({ timeout: 10000 });
  await page.waitForFunction(() => document.querySelector(".toolbar-menu")?.contains(document.activeElement)); // (it takes the keyboard as it opens)
  await page.evaluate(() => { (window as unknown as Win).seen.keys.length = 0; });
};
const on = () => page.evaluate(() => {
  const at = document.activeElement;
  return !at || at === document.body ? "(the page)" : at.getAttribute("aria-label") ?? at.querySelector(".toolbar-menu-label")?.textContent ?? at.textContent ?? at.tagName;
});
const gone = async () => { await menu().waitFor({ state: "detached", timeout: 5000 }); };

test("the rows' roles and ARIA", skip, async () => {
  await open("under");
  const m = menu();
  assert.equal(await m.getAttribute("role"), "menu");
  assert.equal(await m.getAttribute("aria-label"), "Chat menu");
  assert.deepEqual(await m.locator(".action-label.toolbar-menu-label").allInnerTexts(), ["Rename", "Pinned", "Notify me", "Disabled one", "Delete"]);
  assert.equal(await m.getByRole("menuitem", { name: "Rename" }).count(), 1);
  assert.equal(await m.getByRole("menuitemcheckbox", { name: "Pinned" }).getAttribute("aria-checked"), "true");
  assert.equal(await m.getByRole("menuitemcheckbox", { name: "Notify me" }).getAttribute("aria-checked"), "false");
  assert.equal(await m.getByRole("menuitemcheckbox", { name: "Pinned" }).locator(".menu-item-check svg").count(), 1, "the check");
  assert.equal(await m.getByRole("menuitemcheckbox", { name: "Notify me" }).locator(".menu-item-check svg").count(), 0, "no check");
  assert.equal(await m.locator("button", { hasText: "Disabled one" }).isDisabled(), true);
  assert.equal(await m.locator(".toolbar-menu-keybinding").allInnerTexts().then((k) => k.join()), "F2");
  assert.equal(await m.locator("[role=separator]").count(), 2, "a line between groups");
  const swatches = m.getByRole("group").getByRole("menuitemradio");
  assert.equal(await swatches.count(), 3);
  assert.deepEqual(await swatches.evaluateAll((all) => all.map((s) => [s.getAttribute("aria-label"), s.getAttribute("title"), s.getAttribute("aria-checked")])),
    [["No colour", "No colour", "true"], ["Red", "Red", "false"], ["Blue", "Blue", "false"]]);
  // (VS Code's circle-filled in its colour; none: an empty ring)
  assert.deepEqual(await swatches.evaluateAll((all) => all.map((s) => {
    const dot = s.querySelector<HTMLElement>("[data-chat-color]");
    return dot ? [dot.dataset.chatColor, getComputedStyle(dot.querySelector("circle")!).fill] : ["", s.querySelector("circle")?.getAttribute("fill")];
  })), [["", "none"], ["red", "rgb(241, 76, 76)"], ["blue", "rgb(55, 148, 255)"]]);
  assert.equal(await on(), "Chat menu", "no row has the keyboard: the menu has it, as VS Code's (menu.focus(false))");
  await page.keyboard.press("Escape");
  await gone();
});

test("its keys: ↑ ↓ wrap, ← → along the palette row, Home and End; the page sees none, Ctrl+Shift+P and a letter it does", skip, async () => {
  await open("under");
  const press = async (k: string, expect: string) => {
    await page.keyboard.press(k);
    assert.equal(await on(), expect, k);
  };
  await press("ArrowDown", "Rename"); // (from none: the first)
  await press("ArrowDown", "Pinned");
  await press("ArrowDown", "Notify me");
  await press("ArrowDown", "No colour"); // (the disabled row has no keyboard; the palette row's checked swatch)
  await press("ArrowRight", "Red");
  await press("ArrowRight", "Blue");
  await press("ArrowRight", "No colour");
  await press("ArrowLeft", "Blue");
  await press("ArrowDown", "Delete");
  await press("ArrowDown", "Rename");
  await press("ArrowUp", "Delete");
  await press("Home", "Rename");
  await press("End", "Delete");
  await page.keyboard.press("p");
  await page.keyboard.press("Control+Shift+P");
  assert.deepEqual((await seen()).keys.filter((k) => !["Control", "Shift"].includes(k)), ["p", "P"], "only what the menu doesn't take reached the page");
  await page.keyboard.press("Escape");
  await gone();
});

test("Enter and Space run the row, a keepOpen one without closing; the keyboard goes back; Enter with no row focused is held", skip, async () => {
  await page.locator("#before").focus();
  await open("under");
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Enter"); // Pinned: runs, closes
  await gone();
  assert.equal(await on(), "before", "the keyboard back where it was");
  assert.deepEqual((await seen()).ran.slice(-1), ["on"]);
  await open("under");
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("ArrowDown");
  const closed = (await seen()).closed;
  await page.keyboard.press(" "); // Notify me: keepOpen
  assert.deepEqual((await seen()).ran.slice(-1), ["off"]);
  assert.equal((await seen()).closed, closed, "still open");
  assert.equal(await menu().count(), 1);
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("Enter"); // Red: runs, closes
  await gone();
  assert.deepEqual((await seen()).ran.slice(-1), ["red"]);
  await open("under");
  assert.equal(await menu().getByRole("menuitemradio", { name: "Red" }).getAttribute("aria-checked"), "true", "the choice marked");
  await page.evaluate(() => document.querySelector<HTMLElement>(".toolbar-menu")!.focus()); // (no row has the keyboard)
  const ran = (await seen()).ran.length;
  await page.evaluate(() => { (window as unknown as Win).seen.keys.length = 0; });
  await page.keyboard.press("Enter");
  await page.keyboard.press(" ");
  assert.deepEqual((await seen()).keys, [], "held: they reach nothing");
  assert.equal((await seen()).ran.length, ran);
  assert.equal(await menu().count(), 1);
  await page.mouse.click(5, 650); // a press elsewhere
  await gone();
});

test("at a point it opens after the pointer (2 px under it), flipped above and to its left at the window's edges", skip, async () => {
  const where = async (x: number, y: number) => {
    await open({ x, y });
    const r = await menu().evaluate((m) => { const b = m.getBoundingClientRect(); return { left: b.left, top: b.top, right: b.right, bottom: b.bottom }; });
    await page.keyboard.press("Escape");
    await gone();
    return r;
  };
  const size = await page.evaluate(() => [innerWidth, innerHeight]);
  // (VS Code's context view takes a point as an anchor 1 px wide and 2 px high: contextview kEt, { width || 1, height || 2 })
  const middle = await where(50, 60);
  assert.deepEqual([Math.round(middle.left), Math.round(middle.top)], [50, 62], "its top 2 px under the pointer");
  const corner = await where(size[0] - 10, size[1] - 10);
  assert.deepEqual([Math.round(corner.right), Math.round(corner.bottom)], [size[0] - 9, size[1] - 10], "above the pointer, its end after the anchor's 1 px");
});

test("Tab and Shift+Tab do nothing, PageDown and PageUp go to the last and the first row, as VS Code's menu on Linux", skip, async () => {
  await open("under");
  const press = async (k: string, expect: string) => {
    await page.keyboard.press(k);
    assert.equal(await on(), expect, k);
    assert.equal(await menu().count(), 1, `${k}: still open`);
  };
  await press("Tab", "Chat menu"); // (VS Code's Menu stops Tab: keydown, preventDefault)
  await press("ArrowDown", "Rename");
  await press("Tab", "Rename");
  await press("Shift+Tab", "Rename");
  await press("PageDown", "Delete");
  await press("PageUp", "Rename");
  await press("End", "Delete");
  await press("PageDown", "Delete");
  assert.deepEqual((await seen()).keys.filter((k) => k !== "Shift"), [], "the page sees none of them");
  await page.keyboard.press("Escape");
  await gone();
});

// What the menu's rows look like, as VS Code 1.147 draws its context menu in Dark+ and Light+ (theme.css's palettes)
const theme = (key: string) => page.evaluate((k) => { document.documentElement.dataset.theme = k; }, key);
const looks = () => page.evaluate(() => [...document.querySelectorAll<HTMLElement>(".toolbar-menu [data-row] button, .toolbar-menu button[data-row]")]
  .map((b) => ({ name: b.getAttribute("aria-label") ?? b.querySelector(".toolbar-menu-label")?.textContent ?? "", bg: getComputedStyle(b).backgroundColor,
    color: getComputedStyle(b.querySelector(".toolbar-menu-label") ?? b).color })));
const lit = async () => (await looks()).filter((r) => r.bg !== "rgba(0, 0, 0, 0)");

test("the row under the pointer has the keyboard, in list.hoverBackground: one row at a time; the shadow and the layer are VS Code's", skip, async () => {
  for (const [key, bg, fg] of [["dark-plus", "rgb(42, 45, 46)", "rgb(204, 204, 204)"], ["light-plus", "rgb(232, 232, 232)", "rgb(97, 97, 97)"]]) {
    await theme(key);
    await page.mouse.move(5, 650);
    await open("under");
    assert.deepEqual(await lit(), [], `${key}: none lit as it opens`);
    await page.keyboard.press("ArrowDown");
    assert.deepEqual(await lit(), [{ name: "Rename", bg, color: fg }], `${key}: the row with the keyboard: VS Code's list.hoverBackground and list.hoverForeground (unset: the menu's)`);
    // the pointer on another row: the keyboard goes with it (VS Code's menu focuses the item the mouse moves over)
    const box = (await menu().getByRole("menuitemcheckbox", { name: "Pinned" }).boundingBox())!;
    await page.mouse.move(box.x + 20, box.y + 8);
    await page.mouse.move(box.x + 24, box.y + 10);
    assert.equal(await on(), "Pinned", `${key}: the row under the pointer has the keyboard`);
    assert.deepEqual(await lit(), [{ name: "Pinned", bg, color: fg }], `${key}: one row lit, not two`);
    // ↓ from there: the next one, alone lit
    await page.keyboard.press("ArrowDown");
    assert.deepEqual((await lit()).map((r) => r.name), ["Notify me"]);
    // over the disabled row: none has it (VS Code focuses only enabled items); out of the menu: none either
    const dead = (await menu().locator("button", { hasText: "Disabled one" }).boundingBox())!;
    await page.mouse.move(dead.x + 20, dead.y + 8);
    await page.mouse.move(dead.x + 24, dead.y + 10);
    assert.deepEqual(await lit(), [], `${key}: over a disabled row, none lit`);
    await page.mouse.move(box.x + 24, box.y + 10);
    await page.mouse.move(5, 650);
    assert.deepEqual(await lit(), [], `${key}: the pointer gone out of it, none lit`);
    assert.equal(await on(), "Chat menu");
    await page.keyboard.press("ArrowDown");
    assert.equal(await on(), "Rename", "↓ then: the first, as from none");
    await page.keyboard.press("Escape");
    await gone();
  }
  await open("under");
  // VS Code's context menu's shadow (menu.ts: box-shadow var(--vscode-shadow-lg), .monaco-workbench's 0 0 12px rgba(0, 0, 0, .14));
  // the menu over the dialogs' layer (the context view at 2575, over the toasts' 2545 and the quick input's 2550)
  assert.equal(await menu().evaluate((m) => getComputedStyle(m).boxShadow), "rgba(0, 0, 0, 0.14) 0px 0px 12px 0px");
  assert.equal(await menu().evaluate((m) => getComputedStyle(m).zIndex), "2575");
  const layer = await page.evaluate(() => {
    const d = document.createElement("div");
    d.className = "dialog-layer";
    document.body.append(d);
    const z = getComputedStyle(d).zIndex;
    d.remove();
    return Number(z);
  });
  assert.ok(layer < 2575, `the dialogs' layer (${layer}) is under the menu`);
  await page.keyboard.press("Escape");
  await gone();
  await page.evaluate(() => { delete document.documentElement.dataset.theme; });
});

test("under a button it touches the button, opens above it where it doesn't fit below, and stays inside the window", skip, async () => {
  const place = (style: string) => page.evaluate((s) => { document.getElementById("before")!.setAttribute("style", s); }, style);
  const rects = async () => {
    await open("under");
    const r = await page.evaluate(() => {
      const m = document.querySelector<HTMLElement>(".toolbar-menu")!;
      const b = document.getElementById("before")!.getBoundingClientRect();
      const a = m.getBoundingClientRect();
      return { menu: { left: a.left, top: a.top, right: a.right, bottom: a.bottom }, button: { left: b.left, top: b.top, right: b.right, bottom: b.bottom },
        scrolls: m.scrollHeight > m.clientHeight, w: innerWidth, h: innerHeight };
    });
    await page.keyboard.press("Escape");
    await gone();
    return r;
  };
  try {
    // at the top: right under it, its top the button's bottom (VS Code's context view: no gap), its end at the button's end
    await place("position: fixed; top: 10px; right: 40px");
    let r = await rects();
    assert.equal(r.menu.top, r.button.bottom, "its top touches the button");
    assert.equal(Math.round(r.menu.right), Math.round(r.button.right), "its end at the button's");
    // at the bottom: above it, its bottom the button's top, nothing scrolls
    await place("position: fixed; bottom: 30px; right: 40px");
    r = await rects();
    assert.equal(r.menu.bottom, r.button.top, "above the button, touching it");
    assert.equal(r.scrolls, false, "it fits: nothing scrolls");
    // a window too short for it either way: VS Code's height at the most (the window's, less 35 px), kept inside, its
    // scrollbar inside its width too, at the window's right edge
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(900, 150));
    await page.waitForFunction(() => innerHeight === 150);
    await place("position: fixed; top: 60px; right: 0");
    r = await rects();
    assert.equal(r.scrolls, true, "it scrolls");
    assert.ok(r.menu.top >= 0 && r.menu.bottom <= r.h, `inside the window's height (${r.menu.top}..${r.menu.bottom} of ${r.h})`);
    assert.equal(Math.round(r.menu.bottom - r.menu.top), 150 - 35, "VS Code's menu's max-height: the window's, less 35 px");
    assert.ok(r.menu.right <= r.w && r.menu.left >= 0, `inside the window's width (${r.menu.left}..${r.menu.right} of ${r.w})`);
  } finally {
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(900, 700));
    await page.waitForFunction(() => innerHeight === 700);
    await place("");
  }
});

// The final review's 4b Minor 2: the window losing the focus closes it, as VS Code's context menu hides on the
// window's blur (contextMenuHandler: `$(u, re.BLUR, () => this.contextViewService.hideContextView(!0))`)
test("the window's blur closes it", skip, async () => {
  const closed = (await seen()).closed;
  await open({ x: 120, y: 120 });
  await page.evaluate(() => window.dispatchEvent(new FocusEvent("blur")));
  await gone();
  assert.equal((await seen()).closed, closed + 1);
});

// 4b Minor 9: its colour row has a name (its group of swatches, aria-label)
test("its colour row is named", skip, async () => {
  await open({ x: 120, y: 120 });
  assert.equal(await menu().locator("[role=group]").getAttribute("aria-label"), "Color");
  await page.keyboard.press("Escape");
  await gone();
});

// Release 4: a row's letters are whole: its label's box (which cuts what's longer than the row with an ellipsis) holds
// the font's descenders, the g of "going" and the y of "Notify" (it cut them, at a line height of one em)
test("a row's label holds its letters, descenders too", skip, async () => {
  await open({ x: 120, y: 120 });
  const labels = await menu().locator(".toolbar-menu-label").evaluateAll((all) => all.map((l) => [l.textContent, l.scrollHeight <= l.clientHeight]));
  assert.deepEqual(labels.filter(([, whole]) => !whole), [], "labels cut");
  await page.keyboard.press("Escape");
  await gone();
});

// Release 4: an entry may show a colour's dot before its name (the dashboard's Filter by Color): the dot a chat's row
// shows (.chat-dot, 8 px, VS Code's circle-filled in its colour, its edge for Black and White), hidden from a reader
test("an entry's colour dot: before its name, in its colour, the size of a chat's", skip, async () => {
  await open({ x: 120, y: 120 });
  const pinned = menu().getByRole("menuitemcheckbox", { name: "Pinned" });
  const dot = pinned.locator(".chat-dot");
  assert.equal(await dot.getAttribute("data-chat-color"), "red");
  assert.equal(await dot.getAttribute("aria-hidden"), "true");
  assert.equal(await dot.evaluate((d) => getComputedStyle(d.querySelector("circle")!).fill), "rgb(241, 76, 76)");
  const [d, row] = [(await dot.boundingBox())!, (await pinned.boundingBox())!];
  const nameAt = await pinned.locator(".toolbar-menu-label").evaluate((l) => l.getBoundingClientRect().left + parseFloat(getComputedStyle(l).paddingLeft));
  assert.equal(Math.round(d.width), 8, "8 px across");
  assert.ok(Math.abs(d.x - nameAt) <= 0.5, "where the name would start, the name after it");
  const mid = d.y + d.height / 2;
  assert.ok(Math.abs(mid - (row.y + row.height / 2)) <= 0.5, `centred in its row, in any font: ${mid} in ${row.y}..${row.y + row.height}`);
  assert.equal(await menu().locator(".chat-dot").count(), 1, "only the entry given one");
  await page.keyboard.press("Escape");
  await gone();
});

// Release 4: an entry with a submenu (the chat menu's Snooze), as VS Code's Menu has them: its chevron; the pointer over
// it opens its submenu beside the menu, its first row level with it, over another row closes it; → Enter Space open it
// with its first row having the keyboard, ↑ ↓ Home End go round it, ← and Escape close it (the keyboard back on its
// entry, the menu still open); a row of it runs and closes the menu; where there's no room to the right, to the left
test("a submenu opens beside its entry, by the pointer and by the keys, and closes back to it", skip, async () => {
  const sub = () => menu().locator(".toolbar-submenu");
  await page.evaluate(() => { (window as unknown as Win).seen.ran.length = 0; (window as unknown as Win).seen.keys.length = 0; });
  const openSnooze = async (at: { x: number; y: number }) => {
    await page.evaluate((a) => (window as unknown as { openMenu(at: unknown, kind: string): void }).openMenu(a, "snooze"), at);
    await menu().first().waitFor({ timeout: 10000 });
    await page.waitForFunction(() => document.querySelector(".toolbar-menu")?.contains(document.activeElement));
  };
  await openSnooze({ x: 120, y: 120 });
  const entry = menu().first().locator("button[data-sub=snooze]");
  assert.deepEqual([await entry.getAttribute("aria-haspopup"), await entry.getAttribute("aria-expanded")], ["menu", "false"]);
  assert.equal(await entry.locator(".menu-submenu-indicator svg").count(), 1, "its chevron");
  assert.equal(await sub().count(), 0);
  // the pointer: over it opens, beside the menu, its first row level with it
  await entry.hover();
  await sub().waitFor({ timeout: 5000 });
  assert.equal(await entry.getAttribute("aria-expanded"), "true");
  assert.equal(await sub().getAttribute("role"), "menu");
  assert.equal(await sub().getAttribute("aria-label"), "Snooze");
  assert.deepEqual(await sub().locator("[role=menuitem]").allInnerTexts(), ["For 1 hour", "For 3 hours", "Until tomorrow, 09:00", "Until it changes"]);
  const [m, e, first] = [(await menu().first().boundingBox())!, (await entry.boundingBox())!, (await sub().locator("button").first().boundingBox())!];
  const s = (await sub().boundingBox())!;
  assert.ok(Math.abs(s.x - (m.x + m.width)) <= 1, "to the menu's right");
  assert.ok(Math.abs(first.y - e.y) <= 1, "its first row level with its entry");
  assert.ok(await page.evaluate(() => getComputedStyle(document.querySelector(".toolbar-submenu")!).boxShadow !== "none"), "a menu's shadow");
  await menu().first().getByRole("menuitem", { name: "Mark as done" }).hover();
  await sub().waitFor({ state: "detached", timeout: 5000 });
  // the keys
  const press = async (k: string, expect: string) => {
    await page.keyboard.press(k);
    assert.equal(await on(), expect, k);
  };
  await press("ArrowDown", "Snooze");
  await press("ArrowRight", "For 1 hour");
  assert.equal(await sub().count(), 1);
  await press("ArrowDown", "For 3 hours");
  await press("End", "Until it changes");
  await press("ArrowDown", "For 1 hour"); // (round)
  await press("ArrowLeft", "Snooze");
  assert.equal(await sub().count(), 0, "← closed it");
  await press("Enter", "For 1 hour");
  await press("Escape", "Snooze");
  assert.equal(await sub().count(), 0, "Escape closed it, the menu stays");
  assert.equal(await menu().count(), 1);
  await press(" ", "For 1 hour");
  await press("ArrowUp", "Until it changes");
  assert.deepEqual((await seen()).ran, [], "nothing ran yet");
  await page.keyboard.press("Enter");
  await gone();
  assert.deepEqual((await seen()).ran, ["change"]);
  assert.deepEqual((await seen()).keys.filter((k) => !["Control", "Shift"].includes(k)), [], "the page saw none of its keys");
  // a click on a row of it runs it and closes the menu
  await openSnooze({ x: 120, y: 120 });
  await menu().first().locator("button[data-sub=snooze]").click();
  await sub().locator("button", { hasText: "For 3 hours" }).click();
  await gone();
  assert.deepEqual((await seen()).ran, ["change", "3h"]);
  // no room to the right: to the menu's left
  await openSnooze({ x: 760, y: 120 });
  await menu().first().locator("button[data-sub=snooze]").hover();
  await sub().waitFor({ timeout: 5000 });
  const [m2, s2] = [(await menu().first().boundingBox())!, (await sub().boundingBox())!];
  assert.ok(Math.abs(s2.x + s2.width - m2.x) <= 1, `to its left: ${JSON.stringify([m2, s2])}`);
  assert.ok(s2.x >= 0 && s2.x + s2.width <= 900);
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  await gone();
  // no room on either side (a window as narrow as the menu): over the menu, but under its entry, which stays uncovered
  // (level with it, a click on the entry ran the submenu's first row)
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(260, 700));
  await page.waitForFunction(() => innerWidth === 260);
  try {
    await openSnooze({ x: 10, y: 120 });
    const entry = menu().first().locator("button[data-sub=snooze]");
    await entry.hover();
    await sub().waitFor({ timeout: 5000 });
    const [e3, s3] = [(await entry.boundingBox())!, (await sub().boundingBox())!];
    assert.ok(s3.y >= e3.y + e3.height - 1, `under its entry: ${JSON.stringify([e3, s3])}`);
    await entry.click();
    assert.equal(await sub().count(), 1, "a click on the entry keeps its submenu, nothing run");
    assert.deepEqual((await seen()).ran, ["change", "3h"]);
    await page.keyboard.press("Escape");
    await page.keyboard.press("Escape");
    await gone();
  } finally {
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(900, 700));
    await page.waitForFunction(() => innerWidth === 900);
  }
});

// 4b Minor 6: rows added while it's open place it again, inside the window; the row with the keyboard gone, the menu
// keeps it (↑ ↓ and Escape still its own)
test("rows added place it again inside the window; the focused row gone, the menu keeps the keyboard", skip, async () => {
  await page.reload();
  await page.locator("#before").waitFor({ timeout: 20000 });
  await open({ x: 120, y: 520 });
  await page.evaluate(() => (window as unknown as { menuChange(k: string): void }).menuChange("more"));
  await page.evaluate(() => new Promise<void>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done()))));
  const b = (await menu().boundingBox())!;
  assert.ok(b.y + b.height <= 700, `inside the window: ${JSON.stringify(b)}`);
  await page.keyboard.press("ArrowDown");
  assert.equal(await on(), "Rename");
  await page.evaluate(() => (window as unknown as { menuChange(k: string): void }).menuChange("drop"));
  await page.evaluate(() => new Promise<void>((done) => requestAnimationFrame(() => done())));
  assert.equal(await page.evaluate(() => !!document.querySelector(".toolbar-menu")?.contains(document.activeElement)), true, "the menu has the keyboard");
  await page.keyboard.press("ArrowDown");
  assert.notEqual(await on(), "(the page)");
  await page.keyboard.press("Escape");
  await gone();
  await page.reload();
  await page.locator("#before").waitFor({ timeout: 20000 });
});

// The chat menu's ⋯ (webview/components/ChatMenu.tsx) on a page of its own (vscode/dev/chatMenuHarness.tsx): one chat
// listed twice, its line under Recent chats and its line under ★ Starred chats (the same chat, two keys), both lines'
// ⋯ made. With the menu open, what the page draws holds still: no ⋯ is drawn again and again, frame after frame.
// A switch flips at once and back only when its own act failed (the core's chatActDone for its id): not on another
// act's failure, nor on its own success; each failure flips it back
type ChatWin = { chatMenu: { renders: number; posted: { act: { act: string; on?: boolean }; id: number }[]; answer(id: number, ok: boolean): void;
                            setFacts(patch: Record<string, unknown>): void } };
const chatPage = async () => {
  if (!page.url().endsWith("/chatMenuHarness.html")) {
    await page.goto(pathToFileURL(path.join(VSCODE, "dev", "chatMenuHarness.html")).href);
    await page.locator("#starred").waitFor({ timeout: 20000 });
  }
};
const openFrom = async (line: string) => {
  await page.locator(`#${line}`).getByRole("button", { name: "More Actions...", exact: true }).click();
  await menu().waitFor({ timeout: 10000 });
};
// (a while: the page's timers run, its renders too; a window never shown gets few animation frames)
const awhile = (ms: number) => page.evaluate((t) => new Promise<void>((done) => setTimeout(done, t)), ms);

test("a chat listed twice, its menu open: nothing is drawn again and again", skip, async () => {
  await chatPage();
  await openFrom("recent");
  await awhile(200);
  const first = await page.evaluate(() => (window as unknown as ChatWin).chatMenu.renders);
  await awhile(1000);
  const later = await page.evaluate(() => (window as unknown as ChatWin).chatMenu.renders);
  assert.equal(later - first, 0, `the ⋯ drawn ${later - first} more times in a second`);
  // (VS Code's words: this page isn't the app's)
  assert.deepEqual(await menu().locator(".toolbar-menu-label").allInnerTexts(),
    ["Reset to default", "Star", "Notify me for this chat", "Open in Talpy Chat", "Reopen this chat in a terminal (claude --resume)", "Rename…", "Delete this chat…"]);
  await page.keyboard.press("Escape");
  await gone();
});

test("a switch flips at once and back only when its own act failed", skip, async () => {
  await chatPage();
  await openFrom("starred");
  const star = () => menu().getByRole("menuitemcheckbox", { name: "Star" });
  const posted = () => page.evaluate(() => (window as unknown as ChatWin).chatMenu.posted.slice());
  const answer = (id: number, ok: boolean) => page.evaluate(([i, o]) => (window as unknown as ChatWin).chatMenu.answer(i as number, o as boolean), [id, ok] as const);
  const checked = async () => (await star().getAttribute("aria-checked")) === "true";
  assert.equal(await checked(), true, "starred");
  await star().click();
  assert.equal(await checked(), false, "switched at once");
  assert.equal(await menu().count(), 1, "the menu stays open");
  const { act, id } = (await posted()).at(-1)!;
  assert.deepEqual(act, { act: "star", on: false });
  await answer(id + 1000, false); // (another act's failure)
  await awhile(100);
  assert.equal(await checked(), false, "another act's failure flips nothing");
  await answer(id, true); // (its own: it took; the status is still to come)
  await awhile(100);
  assert.equal(await checked(), false, "its success keeps it");
  await page.evaluate(() => (window as unknown as ChatWin).chatMenu.setFacts({ starred: false })); // (the status says so)
  await awhile(100);
  assert.equal(await checked(), false);
  for (let round = 0; round < 2; round++) {
    await star().click();
    assert.equal(await checked(), true, `again, ${round}`);
    const again = (await posted()).at(-1)!;
    assert.deepEqual(again.act, { act: "star", on: true });
    await answer(again.id, false); // (it failed: the same failure, each time)
    await awhile(100);
    assert.equal(await checked(), false, `its failure flips it back, ${round}`);
  }
  await page.keyboard.press("Escape");
  await gone();
});

// 4b Minor 6: the row (or ⋯) that opened the chat menu gone (its chat moved to another list, a filter hiding it): the
// menu closes, rather than showing the old facts
test("the chat menu closes when the line that opened it is gone", skip, async () => {
  await chatPage();
  await openFrom("recent");
  await page.evaluate(() => (window as unknown as ChatWin & { chatMenu: { dropLine(id: string): void } }).chatMenu.dropLine("recent"));
  await gone();
});
