// Talpy Chat's conversation on a page of its own (vscode/dev/chat.html: the chat page's view, VS Code's and the app's,
// with the made-up chat chatHarness.tsx sends as chatPanes.ts would), in real Electron on Chromium's headless platform,
// in a window never shown: what needs Chromium's own layout and scrolling, which no stub has. Show earlier keeps what
// you read where it is on the screen.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { pathToFileURL } from "node:url";
import { after, before, describe, test } from "node:test";
import { _electron, type ElectronApplication, type Page } from "playwright-core";
import { APP, ELECTRON, until } from "./support/world";

const VSCODE = path.resolve(APP, "..", "vscode");
const skip = { skip: fs.existsSync(ELECTRON) ? false : "no Electron binary (run node node_modules/electron/install.js)" };
let root = "";
let app: ElectronApplication;
let page: Page;

before(async () => {
  if (skip.skip) return;
  root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "talpy-den-chat-page-")));
  // (its bundles in a folder of their own: another test reads vscode/dev/out and vscode/dist meanwhile)
  for (const args of [["--harness", "--outdir", path.join(root, "dev", "out")], ["--webview", "--outdir", path.join(root, "dist")]]) {
    const built = spawnSync(process.execPath, [path.join(VSCODE, "esbuild.mjs"), ...args], { cwd: VSCODE, encoding: "utf8" });
    assert.equal(built.status, 0, built.stderr);
  }
  fs.writeFileSync(path.join(root, "dev", "chat.html"), fs.readFileSync(path.join(VSCODE, "dev", "chat.html"), "utf8")
    .replace('href="../webview/theme.css"', `href="${pathToFileURL(path.join(VSCODE, "webview", "theme.css")).href}"`));
  fs.writeFileSync(path.join(root, "package.json"), JSON.stringify({ name: "chat-page", main: "main.js" }));
  fs.writeFileSync(path.join(root, "main.js"), [
    'const { app, BrowserWindow } = require("electron");',
    "app.whenReady().then(() => {",
    '  const w = new BrowserWindow({ show: false, width: 720, height: 800, useContentSize: true, webPreferences: { sandbox: true, offscreen: true } });',
    '  w.loadURL("about:blank");',
    "});",
  ].join("\n"));
  const env = {
    PATH: "/usr/local/bin:/usr/bin:/bin", HOME: root, XDG_CONFIG_HOME: path.join(root, "config"), XDG_RUNTIME_DIR: root, TMPDIR: root,
    DBUS_SESSION_BUS_ADDRESS: `unix:path=${path.join(root, "no-bus")}`, LANG: "C.UTF-8",
  };
  app = await _electron.launch({ executablePath: ELECTRON, args: [root, "--ozone-platform=headless", "--disable-gpu"], env, cwd: root, timeout: 60000, chromiumSandbox: true });
  page = await app.firstWindow();
}, { timeout: 120000 });

after(async () => {
  await app?.close();
  if (root) fs.rmSync(root, { recursive: true, force: true });
});

// The page anew with these parameters (chat.html's and chatHarness.tsx's), at a size (a window never shown is 1 × 1
// till it's given one); the conversation drawn
async function show(query: string, width = 720, height = 800): Promise<void> {
  await app.evaluate(({ BrowserWindow }, s) => BrowserWindow.getAllWindows()[0].setContentSize(s.width, s.height), { width, height });
  await page.goto(`${pathToFileURL(path.join(root, "dev", "chat.html")).href}?width=${width - 20}&agents=0&tasks=0&${query}`);
  await page.waitForFunction((s) => innerWidth === s.width && innerHeight === s.height, { width, height });
  await page.locator(".pane-list [data-key]").first().waitFor({ timeout: 20000 });
}
const awhile = (ms: number) => page.evaluate((t) => new Promise<void>((done) => setTimeout(done, t)), ms);

describe("Show earlier", () => {
  // (the first row in the list's view, and a row's top from the list's top, to the hundredth of a pixel)
  const firstInView = () => page.evaluate(() => {
    const l = document.querySelector<HTMLElement>(".pane-list")!, top = l.getBoundingClientRect().top;
    return [...l.children].find((m) => (m as HTMLElement).dataset.key !== undefined && m.getBoundingClientRect().bottom > top + 1)
      ?.getAttribute("data-key") ?? "";
  });
  const topOf = (key: string) => page.evaluate((k) => {
    const l = document.querySelector<HTMLElement>(".pane-list")!, r = [...l.children].find((m) => m.getAttribute("data-key") === k);
    return r ? r.getBoundingClientRect().top - l.getBoundingClientRect().top : NaN;
  }, key);
  const scrollTo = (top: number) => page.evaluate((t) => { document.querySelector<HTMLElement>(".pane-list")!.scrollTop = t; }, top);

  test("reads the older part in above what you read, which stays where it is on the screen, click after click", skip, async () => {
    // (older messages with pictures of yours and code blocks: their heights settle after they're drawn)
    await show("theme=dark&long=30&earlier=20&earlierPics=1&earlierCode=1&earlierAll=3");
    for (const [click, at] of [[1, 0], [2, 30], [3, 0]]) {
      await scrollTo(at);   // (scrolled up to the button: at the list's top, or just under it)
      await awhile(100);
      const key = await firstInView(), was = await topOf(key);
      const earliest = await page.evaluate(() => document.querySelector(".pane-list [data-key]")!.getAttribute("data-key"));
      await page.evaluate(() => document.querySelector<HTMLButtonElement>(".pane-more")!.click());   // (no scroll to it first, as Playwright's click would)
      assert.ok(await until(async () => (await page.evaluate(() => document.querySelector(".pane-list [data-key]")!.getAttribute("data-key"))) !== earliest, 5000),
        `click ${click}: the older part is read in`);
      // (as it's drawn, and while what's in it settles: a picture decoded, a code block laid out)
      for (let i = 0; i < 8; i++) {
        const now = await topOf(key);
        assert.ok(Math.abs(now - was) < 1, `click ${click}: ${key} stays where it was (${was.toFixed(2)} px from the list's top, now ${now.toFixed(2)})`);
        await awhile(60);
      }
      // the older part is above it, to scroll up into
      assert.ok(await page.evaluate(() => document.querySelector<HTMLElement>(".pane-list")!.scrollTop) > 500, `click ${click}: the older part is above`);
    }
    // (three reads: no Show earlier now)
    assert.equal(await page.locator(".pane-more").count(), 0);
  });

  test("↓ Latest still goes to the newest after it, and a bookmark is gone to as before", skip, async () => {
    await show("theme=light&long=30&earlier=20&bookmarks=L5");
    await scrollTo(0);
    await awhile(100);
    const key = await firstInView(), was = await topOf(key);
    await page.evaluate(() => document.querySelector<HTMLButtonElement>(".pane-more")!.click());
    assert.ok(await until(async () => (await page.locator('.pane-list > [data-key="E1-0"]').count()) === 1, 5000));
    assert.ok(Math.abs((await topOf(key)) - was) < 1, "the place kept");
    await page.locator(".pane-below").click();
    const atEnd = () => page.evaluate(() => {
      const l = document.querySelector<HTMLElement>(".pane-list")!;
      return l.scrollHeight - l.scrollTop - l.clientHeight < 2;
    });
    assert.ok(await until(atEnd, 3000), "↓ Latest: at the end");
    // Alt+↑ (the bookmark before what you read): the message L5, at the list's top
    await page.evaluate(() => window.postMessage({ type: "key", key: "bookmarkUp" }, "*"));
    assert.ok(await until(async () => Math.abs((await topOf("L5")) - 8) < 2, 3000), "the bookmark gone to, at the list's top");
  });
});

describe("a message's hover tools", () => {
  // (the row's first line of text: the first text node's first box, as Chromium lays it out)
  const firstLine = (key: string) => page.evaluate((k) => {
    const row = document.querySelector(`.pane-list > [data-key="${k}"]`)!;
    const walk = document.createTreeWalker(row, NodeFilter.SHOW_TEXT, {
      acceptNode: (n) => (n.textContent!.trim() && !n.parentElement!.closest(".pane-gutter") ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_SKIP) });
    const range = document.createRange();
    range.selectNodeContents(walk.nextNode()!);
    const r = range.getClientRects()[0], box = row.getBoundingClientRect();
    return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, rowTop: box.top, rowRight: box.right };
  }, key);
  const bar = () => page.evaluate(() => document.querySelector(".pane-hoverbar")?.getBoundingClientRect().toJSON() ?? null);

  for (const [theme, width] of [["dark", 720], ["light", 400]] as const) {
    test(`never cover the text, and a selection under where they show works (${theme}, ${width} px)`, skip, async () => {
      await show(`theme=${theme}&long=8`, width);
      for (const key of ["L1", "L2"]) {   // (a reply of Claude's, a message of yours)
        await page.evaluate((k) => document.querySelector(`.pane-list > [data-key="${k}"]`)!.scrollIntoView({ block: "center" }), key);
        const line = await firstLine(key);
        const y = (line.top + line.bottom) / 2;
        await page.mouse.move(line.left + 20, y);
        assert.ok(await until(async () => !!(await bar()), 2000), `${key}: its tools show`);
        const b = (await bar())!;
        assert.ok(b.bottom <= line.rowTop + 0.5, `${key}: above the message (the tools' bottom ${b.bottom}, the message's top ${line.rowTop})`);
        assert.ok(Math.abs(b.right - (line.rowRight - 4)) < 1, `${key}: at its right`);
        // what's under the first line's end is its text, and a drag from there selects it
        const at = Math.min(line.right, line.rowRight) - 30;
        assert.equal(await page.evaluate((p) => !!document.elementFromPoint(p.x, p.y)?.closest(".pane-hoverbar"), { x: at, y }), false);
        await page.mouse.move(at, y);
        await page.mouse.down();
        await page.mouse.move(at - 60, y, { steps: 4 });
        await page.mouse.move(line.left + 2, y, { steps: 6 });
        assert.ok(await until(async () => (await page.locator(".pane-hoverbar").count()) === 0, 1000), `${key}: out of the way while a selection is dragged`);
        await page.mouse.up();
        const chosen = await page.evaluate(() => getSelection()!.toString().trim());
        const text = await page.evaluate((k) => document.querySelector(`.pane-list > [data-key="${k}"]`)!.textContent!, key);
        assert.ok(chosen.length > 20 && text.includes(chosen), `${key}: its first line selected ("${chosen}")`);
        await page.mouse.move(line.left + 22, y + 1);
        assert.ok(await until(async () => !!(await bar()), 2000), `${key}: back once the button is up`);
        await page.evaluate(() => getSelection()!.removeAllRanges());
      }
    });
  }

  test("stay while the pointer goes up to them, and Copy copies the message", skip, async () => {
    await show("theme=dark&long=8");
    await page.evaluate(() => document.querySelector('.pane-list > [data-key="L3"]')!.scrollIntoView({ block: "center" }));
    const line = await firstLine("L3");
    await page.mouse.move(line.rowRight - 40, (line.top + line.bottom) / 2);
    assert.ok(await until(async () => !!(await bar()), 2000));
    const b = (await bar())!;
    // (up through the room above the message, onto Copy)
    await page.mouse.move(line.rowRight - 40, line.rowTop - 1, { steps: 3 });
    await page.mouse.move(b.right - 20, (b.top + b.bottom) / 2, { steps: 3 });
    assert.ok(!!(await bar()), "still there");
    await page.locator(".pane-hoverbar .md-copy").click();
    assert.ok(await until(async () => (await page.locator(".pane-hoverbar .md-copy.copied").count()) === 1, 3000), "Copied");
  });
});
