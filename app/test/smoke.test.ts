// The real app in real Electron (support/world.ts: a display of the tests' own, an environment built from nothing, the
// app's core under activate.py), driven through Playwright's _electron. Every window is offscreen and never shown
// (TALPY_DEN_APP_OFFSCREEN=1), so focus and visibility are read from AppPages (globalThis.talpyDenTest, set only
// then), where an offscreen window can't say them.

import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as path from "node:path";
import { after, before, test } from "node:test";
import type { ElectronApplication, Page } from "playwright-core";
import { LISTINGS } from "../../core/test/support/engines";
import { display, makeWorld, until, type World } from "./support/world";

const shown = display();
const skip = { skip: "skip" in shown ? shown.skip : false };

let world: World | undefined;
let app: ElectronApplication;
let page: Page;
const consoleLines: string[] = [];

before(async () => {
  if ("skip" in shown) return;
  world = await makeWorld(shown.kind);
  app = await world.launch();
  page = await app.firstWindow();
  page.on("console", (m) => void consoleLines.push(m.text()));
}, { timeout: 120000 });

after(async () => {
  await world?.dispose();
});

// What AppPages says of the dashboard (talpyDenTest, in the main process)
const dashboard = () => app.evaluate(() => {
  const pages = (globalThis as { talpyDenTest?: { pages: { visible: boolean; focused: boolean; target: unknown } } }).talpyDenTest!.pages;
  return { visible: pages.visible, focused: pages.focused, ready: pages.target !== undefined };
});

test("the dashboard window opens and draws the state", skip, async () => {
  assert.equal(page.url(), "talpy://ui/dashboard.html");
  assert.equal(await page.title(), "Talpy Den");
  await page.waitForSelector("#root", { timeout: 30000 });
  // (an empty home: the empty dashboard's words, which show only once the first state came)
  const empty = page.locator(".empty-title");
  await empty.waitFor({ timeout: 60000 });
  assert.equal(await empty.textContent(), "No Claude Code chats yet");
  assert.deepEqual(await dashboard(), { visible: true, focused: true, ready: true });
  assert.equal(await app.evaluate(() => (globalThis as { talpyDenTest?: { session: { connected: boolean } } }).talpyDenTest!.session.connected), true,
    "a client of the world's core");
  assert.equal(world!.core.out.filter((l) => l.startsWith("started ")).length, 1);
  // sandboxed: nothing turned Chromium's sandbox off (Playwright adds --no-sandbox unless told not to; Electron's
  // app.commandLine doesn't show it, its argv does)
  assert.deepEqual(await app.evaluate(() => process.argv.filter((a) => /sandbox/.test(a))), []);
  // the page is VS Code's, told it's the app's (shell "app"), with no Node and no way to it but the preload's API
  assert.deepEqual(await page.evaluate(() => {
    const w = window as unknown as Record<string, unknown>;
    return { config: w.TALPY_DEN, api: typeof w.acquireVsCodeApi, require: typeof w.require, process: typeof w.process };
  }), { config: { editorTab: false, shell: "app" }, api: "function", require: "undefined", process: "undefined" });
  // the content security policy is the page's: an inline script doesn't run (a script the page adds, as an injection
  // would), and the refusal is said
  assert.equal(await page.evaluate(() => {
    const inline = document.createElement("script");
    inline.textContent = "document.documentElement.dataset.inlineRan = 'yes'";
    document.body.appendChild(inline);
    inline.remove();
    return document.documentElement.dataset.inlineRan ?? "refused";
  }), "refused");
  assert.ok(await until(() => consoleLines.some((l) => l.includes("Content Security Policy") && l.includes("script-src")), 5000), consoleLines.join("\n"));
});

test("a second start brings up the first one's dashboard", skip, async () => {
  await app.evaluate(() => (globalThis as { talpyDenTest?: { pages: { hide(): void } } }).talpyDenTest!.pages.hide());
  assert.deepEqual(await dashboard(), { visible: false, focused: false, ready: true });
  const second = world!.start();
  const code = await new Promise<number | null | "running">((done) => {
    const timer = setTimeout(() => done("running"), 5000);
    second.once("exit", (exitCode) => {
      clearTimeout(timer);
      done(exitCode);
    });
  });
  assert.equal(code, 0, "the second start quits at once");
  assert.ok(await until(async () => (await dashboard()).visible, 10000), "the first one's dashboard is shown");
  assert.deepEqual(await dashboard(), { visible: true, focused: true, ready: true });
});

test("userData follows XDG_CACHE_HOME", skip, async () => {
  const userData = await app.evaluate(({ app: electron }) => electron.getPath("userData"));
  assert.equal(userData, path.join(world!.env.XDG_CACHE_HOME!, "talpy-den", "electron"));
  assert.equal((fs.statSync(userData).mode & 0o777).toString(8), "700");
});

test("no request leaves for the network", skip, async () => {
  // a page's fetch: refused by the content security policy (connect-src 'none')
  const fetched = await page.evaluate(() => fetch("https://example.com/").then(() => "fetched", (e: unknown) => String(e)));
  assert.match(fetched, /TypeError/);
  assert.ok(await until(() => consoleLines.some((l) => l.includes("Content Security Policy") && l.includes("connect-src")), 5000), consoleLines.join("\n"));
  // the main process's own load of a web page: cancelled by the session, and counted
  const loaded = await app.evaluate(async ({ BrowserWindow }) => {
    const cancelled = (globalThis as { talpyDenTest?: { cancelled(): number } }).talpyDenTest!.cancelled;
    const before = cancelled();
    const win = new BrowserWindow({ show: false, webPreferences: { offscreen: true, sandbox: true, contextIsolation: true } });
    let failed = "";
    try {
      await win.webContents.loadURL("https://example.com/");
    } catch (e) {
      failed = String(e);
    }
    win.destroy();
    return { more: cancelled() - before, failed };
  });
  assert.ok(loaded.more >= 1, `cancelled ${loaded.more}`);
  assert.match(loaded.failed, /ERR_BLOCKED_BY_CLIENT/);
  // and no tool that reaches the network ran
  assert.equal(fs.readFileSync(world!.networkLog, "utf8"), "");
  // the container engines the dashboard lists (as it starts) were the stand-ins, asked only to list
  const engines = () => fs.readFileSync(world!.enginesLog, "utf8").split("\n").filter(Boolean);
  assert.ok(await until(() => engines().length > 0, 10000), "the dashboard listed containers");
  assert.deepEqual(engines().filter((l) => !LISTINGS.includes(l)), []);
});

test("the theme follows the system", skip, async () => {
  await app.evaluate(({ nativeTheme }) => {
    nativeTheme.themeSource = "light";
  });
  await page.waitForFunction(() => document.body.classList.contains("vscode-light") && document.documentElement.dataset.theme === "light", undefined, { timeout: 10000 });
  await app.evaluate(({ nativeTheme }) => {
    nativeTheme.themeSource = "dark";
  });
  await page.waitForFunction(() => document.body.classList.contains("vscode-dark") && !document.body.classList.contains("vscode-light")
    && document.documentElement.dataset.theme === "dark", undefined, { timeout: 10000 });
  // VS Code's Dark Modern, from theme.css: the side bar's background behind the page, its foreground on it
  assert.deepEqual(await page.evaluate(() => [getComputedStyle(document.documentElement).backgroundColor, getComputedStyle(document.body).color]),
    ["rgb(24, 24, 24)", "rgb(204, 204, 204)"]);
});

// A page that loads again (a reload) is a new page: the old one's target closes (its dialogs answer as Escape: the
// app's host hears onDidClose), and the new one is the dashboard's target once it's ready, the state sent to it again
test("a reload closes the page's target, and the page that loads is the dashboard's once it's ready", skip, async () => {
  const told = await app.evaluate(async () => {
    const pages = (globalThis as { talpyDenTest?: { pages: { target?: { onDidClose(l: () => void): unknown }; window?: { webContents: { reload(): void } } } } })
      .talpyDenTest!.pages;
    const first = pages.target!;
    let closed = false;
    first.onDidClose(() => void (closed = true));
    pages.window!.webContents.reload();
    for (let i = 0; i < 300 && (pages.target === first || pages.target === undefined); i++) await new Promise((r) => setTimeout(r, 50));
    return { closed, another: pages.target !== undefined && pages.target !== first };
  });
  assert.deepEqual(told, { closed: true, another: true });
  await page.locator(".empty-title").waitFor({ timeout: 30000 });
});
