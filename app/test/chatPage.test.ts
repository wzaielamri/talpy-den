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
