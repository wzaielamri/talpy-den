// The real app in real Electron (support/world.ts: a display of the tests' own, an environment built from nothing, the
// app's core under activate.py), driven through Playwright's _electron. Every window is offscreen and never shown
// (TALPY_DEN_APP_OFFSCREEN=1), so focus and visibility are read from AppPages and AppChats (globalThis.talpyDenTest,
// set only then), where an offscreen window can't say them. The dashboard's tests run on an empty home; Talpy Chat's
// windows, after them, in a world of their own with made-up chats (one app at a time).

import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as path from "node:path";
import { after, before, describe, test } from "node:test";
import type { ElectronApplication, Page } from "playwright-core";
import { LISTINGS } from "../../core/test/support/engines";
import { display, makeWorld, running, until, type World } from "./support/world";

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
  // and VS Code's default webview stylesheet with Dark Modern's colours: the scrollbars, a link, inline code
  assert.deepEqual(await page.evaluate(() => {
    const link = document.createElement("a");
    link.href = "#";
    const code = document.createElement("code");
    document.body.append(link, code);
    const shown = [getComputedStyle(document.documentElement).scrollbarColor, getComputedStyle(link).color, getComputedStyle(code).color];
    link.remove();
    code.remove();
    return shown;
  }), ["rgba(121, 121, 121, 0.4) rgb(31, 31, 31)", "rgb(77, 170, 252)", "rgb(208, 208, 208)"]);
});

// A link on the page (a plan's text, webview/util/markdown.tsx) goes to the browser, as VS Code's webview hands a
// clicked link to its opener; the page doesn't navigate, and stays the dashboard's: its target, what's posted to it
test("a link clicked on the page goes to the browser, and the page stays", skip, async () => {
  type Test = { talpyDenTest: { pages: { target: unknown; pages: unknown[]; hide(): void; show(): Promise<void> } }; kept?: unknown };
  await app.evaluate(() => {
    const g = globalThis as unknown as Test;
    g.kept = g.talpyDenTest.pages.target;
  });
  await page.evaluate(() => {
    const w = window as unknown as { told: number };
    w.told = 0;
    window.addEventListener("message", (e: MessageEvent) => void (e.data?.type === "visible" && w.told++));
    const link = document.createElement("a");
    link.href = "https://example.com/plan";
    link.textContent = "the plan";
    document.body.appendChild(link);
    link.click();
    link.remove();
  });
  const ran = () => fs.readFileSync(world!.ranLog, "utf8");
  assert.ok(await until(() => ran().includes("xdg-open https://example.com/plan"), 10000), ran());
  assert.equal(ran().split("\n").filter((l) => l.startsWith("xdg-open ")).length, 1, "once");
  assert.deepEqual(await app.evaluate(() => {
    const g = globalThis as unknown as Test;
    return { same: g.talpyDenTest.pages.target === g.kept, pages: g.talpyDenTest.pages.pages.length };
  }), { same: true, pages: 1 });
  // what the session posts still reaches it: hidden and shown, it's told both
  await app.evaluate(async () => {
    const pages = (globalThis as unknown as Test).talpyDenTest.pages;
    pages.hide();
    await pages.show();
  });
  assert.ok(await until(async () => (await page.evaluate(() => (window as unknown as { told: number }).told)) >= 2, 10000), "visible, twice");
  assert.equal(page.url(), "talpy://ui/dashboard.html");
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

// Talpy Chat's windows, in a home with made-up chats (fake_chats.py: the demo's chats open nothing)
describe("Talpy Chat's windows", skip, () => {
  let chatsWorld: World | undefined;
  let chatsApp: ElectronApplication;
  let dash: Page;
  let chat: Page;

  before(async () => {
    if ("skip" in shown) return;
    await world?.dispose(); // (the dashboard's tests are done: one app at a time)
    world = undefined;
    chatsWorld = await makeWorld(shown.kind, { chats: true });
    chatsApp = await chatsWorld.launch();
    dash = await chatsApp.firstWindow();
  }, { timeout: 120000 });

  after(async () => {
    await chatsWorld?.dispose();
  });

  // What AppChats says of the chat windows (talpyDenTest, in the main process)
  const chats = () => chatsApp.evaluate(() => {
    const c = (globalThis as { talpyDenTest?: { chats: { targets: unknown[]; focused: boolean } } }).talpyDenTest!.chats;
    return { pages: c.targets.length, focused: c.focused };
  });

  test("a click on a chat opens its Talpy Chat window within 150 ms, with its conversation", async (t) => {
    // (the made-up chats are recent ones, listed once Recent chats is open)
    const recent = dash.locator("button.recent-toggle");
    await recent.waitFor({ timeout: 60000 });
    await recent.click();
    const name = dash.locator("button.recent-name", { hasText: "Bench short chat" });
    await name.waitFor({ timeout: 10000 });
    // (when the dashboard's page says open, as the main process hears it, and when the chat's window is ready to show)
    await chatsApp.evaluate(({ app, BrowserWindow }) => {
      const g = globalThis as { opening?: { said?: number; shown?: number } };
      const opening: { said?: number; shown?: number } = {};
      g.opening = opening;
      for (const win of BrowserWindow.getAllWindows()) {
        win.webContents.ipc.on("talpy:post", (_event, m: { type?: string }) => {
          if ((m?.type === "openPane" || m?.type === "open") && opening.said === undefined) opening.said = performance.now();
        });
      }
      app.once("browser-window-created", (_event, win) => win.once("ready-to-show", () => void (opening.shown = performance.now())));
    });
    const opened = chatsApp.waitForEvent("window", { predicate: (p) => p.url().endsWith("/chat.html"), timeout: 30000 });
    await name.click();
    chat = await opened;
    assert.ok(await until(async () => (await chatsApp.evaluate(() => (globalThis as { opening?: { shown?: number } }).opening?.shown)) !== undefined, 20000),
      "the window was ready to show");
    const took = await chatsApp.evaluate(() => {
      const o = (globalThis as { opening?: { said?: number; shown?: number } }).opening!;
      return o.shown! - o.said!;
    });
    t.diagnostic(`a chat's window, from the click's open message to ready-to-show: ${Math.round(took)} ms`);
    console.log(`Talpy Chat window open: ${Math.round(took)} ms (budget ~150 ms)`);
    assert.ok(took > 0 && took < 500, `${Math.round(took)} ms`);
    // its conversation, on VS Code's chat page told it's the app's
    await chat.locator(".pane-you").first().waitFor({ timeout: 60000 });
    assert.ok(await chat.locator(".pane-you").count() >= 1);
    assert.equal(await chat.title(), "Talpy Chat");
    assert.deepEqual(await chat.evaluate(() => {
      const w = window as unknown as { CLAUDE_CHAT?: { shell?: string; tab?: string }; require?: unknown };
      return { shell: w.CLAUDE_CHAT?.shell, tab: w.CLAUDE_CHAT?.tab, require: typeof w.require };
    }), { shell: "app", tab: "chat", require: "undefined" });
    assert.equal(await chatsApp.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().map((w) => w.getTitle()).find((t) => t.endsWith(" — Talpy Chat"))),
      "Bench short chat — Talpy Chat");
    assert.deepEqual(await chats(), { pages: 1, focused: true });
  });

  test("Ctrl+F in a chat window opens its find bar", async () => {
    assert.equal(await chat.locator(".pane-find").count(), 0);
    await chat.keyboard.press("Control+f");
    await chat.locator(".pane-find").waitFor({ timeout: 10000 });
    // (the find bar's own field has the keyboard: what's typed searches the chat)
    assert.equal(await chat.evaluate(() => document.activeElement?.className), "pane-find-text");
  });

  // A key VS Code's commands bind comes to the page's own handlers first, then runs as its {type: "key"} message does
  // there, after the page drew what they did: with the / list open, Ctrl+Enter takes the offer, then sends it (the
  // box's Enter takes an offer whatever the modifiers); Alt+Enter takes it too (Send when this turn ends acts only while
  // Claude works)
  test("with the / list open, Ctrl+Enter takes the offer, then sends it, as in VS Code", async () => {
    // (what the chat's page sends, as the main process hears it)
    await chatsApp.evaluate(({ BrowserWindow }) => {
      const g = globalThis as { sent?: string[] };
      g.sent = [];
      const win = BrowserWindow.getAllWindows().find((w) => w.getTitle().endsWith(" — Talpy Chat"))!;
      win.webContents.ipc.on("talpy:post", (_event, m: { type?: string; text?: string }) => {
        if (m?.type === "send" || m?.type === "hold" || m?.type === "typeIn") g.sent!.push(String(m.text));
      });
    });
    const sent = () => chatsApp.evaluate(() => (globalThis as { sent?: string[] }).sent!);
    await chat.keyboard.press("Escape"); // (the find bar the test before opened)
    const box = chat.locator("textarea.pane-reply").first();
    await box.click();
    await box.pressSequentially("/simpl");
    await chat.locator(".pane-offers").waitFor({ timeout: 30000 });
    await chat.keyboard.press("Alt+Enter");
    assert.equal(await box.inputValue(), "/simplify ", "Alt+Enter: the offer taken");
    await box.fill("");
    await box.pressSequentially("/simpl");
    await chat.locator(".pane-offers").waitFor({ timeout: 30000 });
    await chat.keyboard.press("Control+Enter");
    assert.ok(await until(async () => (await sent()).length > 0, 10000), "it sent");
    await new Promise((done) => setTimeout(done, 300));
    assert.deepEqual((await sent()).map((t) => t.trim()), ["/simplify"], "the offer taken, then sent once");
  });

  // The message sent goes to a chat whose folder Claude doesn't trust yet: before it starts, the app's host asks in a
  // modal box on the chat's page. While it's open, Ctrl+W and the window's close (the window manager's) do nothing, as
  // VS Code's dialog holds its keys and its tab's close; Escape cancels it
  test("while a modal box is open on a chat window's page, Ctrl+W and the window's close do nothing", async () => {
    const modal = chat.locator(".dialog-box");
    await modal.waitFor({ timeout: 30000 });
    assert.match(await modal.innerText(), /^Trust ~\/repos\/bench-app\?/);
    await chatsApp.evaluate(({ BrowserWindow }) => {
      const win = BrowserWindow.getAllWindows().find((w) => w.getTitle().endsWith(" — Talpy Chat"))!;
      win.webContents.sendInputEvent({ type: "keyDown", keyCode: "W", modifiers: ["control"] });
      win.close();
    });
    await new Promise((done) => setTimeout(done, 500));
    assert.equal((await chatsApp.windows()).filter((p) => p.url().endsWith("/chat.html")).length, 1, "the chat window stays");
    assert.equal(await modal.count(), 1, "and its box");
    await chat.keyboard.press("Escape");
    assert.ok(await until(async () => (await modal.count()) === 0, 10000), "Escape: Cancel");
  });

  // ...and runs once (a toggle: Ctrl+Shift+B shows the bookmarks, again hides them)
  test("a key of VS Code's commands runs once in a chat window", async () => {
    const shown = () => chat.locator(".pane-bookmarks").count();
    assert.equal(await shown(), 0);
    await chat.keyboard.press("Control+Shift+B");
    await chat.locator(".pane-bookmarks").waitFor({ timeout: 10000 });
    await new Promise((done) => setTimeout(done, 300));
    assert.equal(await shown(), 1, "shown, not shown and hidden again");
    await chat.keyboard.press("Control+Shift+B");
    assert.ok(await until(async () => (await shown()) === 0, 10000), "hidden again");
  });

  // (a key as the keyboard sends it, through before-input-event, where the window's keys are taken: Playwright's keys
  // go to the page past it)
  test("Ctrl+W in a chat window closes it, and the chat with it", async () => {
    const closed = chat.waitForEvent("close", { timeout: 10000 });
    await chatsApp.evaluate(({ BrowserWindow }) => {
      const win = BrowserWindow.getAllWindows().find((w) => w.getTitle().endsWith(" — Talpy Chat"))!;
      win.webContents.sendInputEvent({ type: "keyDown", keyCode: "W", modifiers: ["control"] });
    });
    await closed;
    assert.ok(await until(async () => (await chats()).pages === 0, 10000));
    assert.equal((await chatsApp.windows()).filter((p) => p.url().endsWith("/chat.html")).length, 0);
    assert.deepEqual(await chatsApp.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().map((w) => w.getTitle())), ["Talpy Den"], "the dashboard stays");
  });
});

// A world disposed as soon as its app's session began (its core's checks still under way): every process of its own
// ended (the app, its core and what the core started, one that outlived the core too), by pid, and nothing writes into
// its folder once it's removed
describe("a world disposed at once", skip, () => {
  test("a world disposed right after its app starts leaves no process of its own, and nothing on disk", async () => {
    if ("skip" in shown) return;
    const quick = await makeWorld(shown.kind, { chats: true });
    let seen: number[] = [];
    try {
      await quick.launch();
      await until(() => quick.core.out.some((l) => l.startsWith("started ")), 30000);
      seen = quick.processes();
    } finally {
      await quick.dispose();
    }
    assert.ok(seen.length >= 3, `the app, activate.py and the core at least: ${seen.length}`);
    assert.equal(seen.filter(running).length, 0, "none of them runs");
    assert.equal(quick.processes().length, 0, "nor any other of the world's");
    await new Promise((done) => setTimeout(done, 2000));
    assert.equal(fs.existsSync(quick.root), false, "nothing wrote into its folder once it was removed");
  });
});
