// Talpy Chat's conversation on a page of its own (vscode/dev/chat.html: the chat page's view, VS Code's and the app's,
// with the made-up chat chatHarness.tsx sends as chatPanes.ts would), in real Electron on Chromium's headless platform,
// in a window never shown: what needs Chromium's own layout and scrolling, which no stub has. Show Earlier keeps what
// you read where it is on the screen. What a working chat draws: its window's frames, counted as the offscreen
// window's paints (each a frame the page drew). And the dashboard's page (vscode/dev/harness.html), built beside it: what
// its spinners draw; and the settings page's (vscode/dev/settings.html): its Agents section's dialog and keyboard.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { pathToFileURL } from "node:url";
import { after, before, describe, test } from "node:test";
import { _electron, type ElectronApplication, type Page } from "playwright-core";
import { ASK_SETTLE_MS } from "../../core/src/shared/pane";
import { clip } from "./support/clip";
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
  for (const html of ["chat.html", "harness.html", "settings.html", "tileHarness.html"])
    fs.copyFileSync(path.join(VSCODE, "dev", html), path.join(root, "dev", html));
  fs.cpSync(path.join(VSCODE, "webview", "theme.css"), path.join(root, "webview", "theme.css"));
  fs.cpSync(path.join(VSCODE, "media", "icon.png"), path.join(root, "media", "icon.png"));   // (the pictures its chats made)
  fs.writeFileSync(path.join(root, "package.json"), JSON.stringify({ name: "chat-page", main: "main.js" }));
  fs.writeFileSync(path.join(root, "main.js"), [
    'const { app, BrowserWindow, net, protocol } = require("electron");',
    // (the app's pages have an address of the app's, whose scripts a sealed frame loads: it can't load a file)
    'protocol.registerSchemesAsPrivileged([{ scheme: "served", privileges: { standard: true, secure: true } }]);',
    "app.whenReady().then(() => {",
    '  protocol.handle("served", (r) => net.fetch(require("node:url").pathToFileURL(__dirname + new URL(r.url).pathname).href));',
    '  const w = new BrowserWindow({ show: false, width: 720, height: 800, useContentSize: true, webPreferences: { sandbox: true, offscreen: true } });',
    "  globalThis.paints = 0;",
    '  w.webContents.on("paint", () => void globalThis.paints++);',
    '  w.loadURL("about:blank");',
    "});",
  ].join("\n"));
  const env = {
    // (iso's stand-ins first, as a run puts them on its PATH)
    PATH: [process.env.PATH, "/usr/local/bin:/usr/bin:/bin"].filter(Boolean).join(":"), HOME: root, XDG_CONFIG_HOME: path.join(root, "config"), XDG_RUNTIME_DIR: root, TMPDIR: root,
    DBUS_SESSION_BUS_ADDRESS: `unix:path=${path.join(root, "no-bus")}`, LANG: "C.UTF-8",
  };
  app = await _electron.launch({ executablePath: ELECTRON, args: [root, "--ozone-platform=headless", "--disable-gpu"], env, cwd: root, timeout: 60000, chromiumSandbox: true });
  page = await app.firstWindow();
  // (the last message of each type a page is sent, for a test to send again changed)
  await page.addInitScript(() => {
    const told: Record<string, unknown> = ((window as unknown as { told: Record<string, unknown> }).told = {});
    addEventListener("message", (e: MessageEvent<{ type?: string } | null>) => void (e.data?.type && (told[e.data.type] = e.data)));
  });
}, { timeout: 120000 });

after(async () => {
  await app?.close();
  if (root) fs.rmSync(root, { recursive: true, force: true });
});

// The page anew with these parameters (chat.html's and chatHarness.tsx's; without subagents or tasks unless the query
// gives them), at a size (a window never shown is 1 × 1 till it's given one); the conversation drawn
async function show(query: string, width = 720, height = 800, ready = ".pane-list [data-key]"): Promise<void> {
  await app.evaluate(({ BrowserWindow }, s) => BrowserWindow.getAllWindows()[0].setContentSize(s.width, s.height), { width, height });
  const params = new URLSearchParams(`width=${width - 20}&agents=0&tasks=0`);
  for (const [k, v] of new URLSearchParams(query)) params.set(k, v);
  await page.goto(`${params.get("shell") === "app" ? "served://ui/dev/chat.html" : pathToFileURL(path.join(root, "dev", "chat.html")).href}?${params}`);
  await page.waitForFunction((s) => innerWidth === s.width && innerHeight === s.height, { width, height });
  await page.locator(ready).first().waitFor({ timeout: 20000 });
}
const awhile = (ms: number) => page.evaluate((t) => new Promise<void>((done) => setTimeout(done, t)), ms);
// Its frames counted from here on are its own: Chromium draws every page once more about four seconds after it's loaded,
// an empty one too
const atRest = () => page.waitForFunction(() => performance.now() > 5500, null, { timeout: 20000 });
// A chat's page grows into its place as it opens: places are measured once that's over
const grown = () => page.evaluate(async () => {
  await Promise.all(document.getAnimations().filter((a) => a.effect?.getComputedTiming().endTime !== Infinity).map((a) => a.finished));
});

describe("Show Earlier", () => {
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
    // (three reads: no Show Earlier now)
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

// What you type goes where the keyboard is, and a key answers only what's in sight. VS Code (and the app) hand a chat
// tab's keys on once the page is done with them, as a message: Ctrl+Enter's here from a listener on the window
describe("a key does what you'd mean by it", () => {
  type Posted = { type: string; text?: string; question?: string; message?: string; decision?: string };
  const hostKeys = () => page.evaluate(() => {
    const posts: unknown[] = ((window as unknown as { posts: unknown[] }).posts = []);
    addEventListener("harness-post", (e) => posts.push((e as CustomEvent).detail));
    addEventListener("keydown", (e) => {
      const key = e.ctrlKey && e.key === "Enter" ? "sendNow" : e.ctrlKey && e.key === "l" ? "clear" : e.altKey && e.key === "y" ? "allow" : "";
      if (key) setTimeout(() => window.postMessage({ type: "key", key }, "*"), 0);
    });
  });
  const posted = (...types: string[]) => page.evaluate((t) => (window as unknown as { posts: Posted[] }).posts.filter((p) => t.includes(p.type)), types);
  const reply = () => page.locator("textarea.pane-reply:not(:is(.pane-side, .pane-agent, .commit-box) *)");
  const key = (k: string) => page.evaluate((name) => window.postMessage({ type: "key", key: name }, "*"), k);

  test("Ctrl+Enter in another box of the chat is that box's own send; the reply box's draft stays, and Ctrl+L clears only it", skip, async () => {
    await show("idle=1&where=background&sides=1&side=open", 900);
    await hostKeys();
    const side = page.locator(".pane-side textarea.pane-reply");
    await reply().fill("delete the old branch and");
    await side.fill("What does week 53 mean?");
    await side.press("Control+l");
    await awhile(60);
    assert.deepEqual([await reply().inputValue(), await side.inputValue()], ["delete the old branch and", "What does week 53 mean?"]);
    await side.press("Control+Enter");
    assert.ok(await until(async () => (await posted("sideAsk")).length === 1, 3000), "the side question asked");
    await awhile(60);
    assert.deepEqual(await posted("send"), []);
    assert.equal(await reply().inputValue(), "delete the old branch and");
    // (in the reply box: its own, as ever)
    await reply().press("Control+Enter");
    assert.ok(await until(async () => (await posted("send")).length === 1, 3000));
    assert.equal((await posted("send"))[0].text, "delete the old branch and");
  });

  test("on Review the reply box isn't shown: no key sends it; in the commit box Ctrl+Enter commits", skip, async () => {
    await show("idle=1&where=background&review=1", 720, 800, ".review-file");
    await hostKeys();
    await page.locator(".pane-tabs [role=tab]", { hasText: "Chat" }).click();
    await reply().fill("delete the old branch and");
    await page.locator(".pane-tabs [role=tab]", { hasText: "Review" }).click();
    await page.locator("button", { hasText: "Commit These Files" }).click();
    for (const k of ["sendNow", "sendLater", "sendBackground", "clear"]) await key(k);
    const box = page.locator(".commit-box textarea");
    await box.fill("Fix week 53");
    await box.press("Control+Enter");
    assert.ok(await until(async () => (await posted("commit")).length === 1, 3000));
    assert.equal((await posted("commit"))[0].message, "Fix week 53");
    // (one at a time: another waits till it's answered)
    const button = page.locator(".commit-box button.btn").last();
    await box.press("Control+Enter");
    await awhile(60);
    assert.deepEqual([(await posted("commit")).length, await button.innerText(), await button.isDisabled()], [1, "Committing…", true]);
    await page.evaluate(() => window.postMessage({ type: "result", kind: "commit", ok: false, message: "No name is set" }, "*"));
    assert.ok(await until(async () => (await button.innerText()) === "Commit" && !(await button.isDisabled()), 2000));
    assert.deepEqual(await posted("send"), []);
    await page.locator(".pane-tabs [role=tab]", { hasText: "Chat" }).click();
    assert.equal(await reply().inputValue(), "delete the old branch and");
  });

  test("a /command sent before the chat's commands are read is sent as it was typed, whatever's typed since; put back if they can't be read", skip, async () => {
    await show("idle=1&where=background&offers=wait");
    await hostKeys();
    const offers = (commands: unknown) => page.evaluate((c) => window.postMessage({ type: "offers", offers: c && { commands: c, files: [], history: [] } }, "*"), commands);
    const line = () => page.locator(".pane-hint", { hasText: "Reading the chat's commands" });
    await reply().fill("/compact");
    await reply().press("Enter");
    await line().waitFor({ timeout: 2000 });
    assert.equal(await reply().inputValue(), "");
    await reply().pressSequentially("keep the notes ab");
    await reply().press("Enter");   // (another before they're read: it doesn't go ahead of the first, and stays in the box)
    await offers([{ name: "/compact", about: "", kind: "Claude", run: "here" }]);
    assert.ok(await until(async () => (await posted("send", "hold")).length === 1, 3000));
    assert.equal((await posted("send", "hold"))[0].text, "/compact");
    assert.equal(await reply().inputValue(), "keep the notes ab");
    assert.equal(await line().count(), 0);
    // (not read: back before what's typed since, with why; Enter again sends it)
    await show("idle=1&where=background&offers=wait");
    await hostKeys();
    await reply().fill("/compact");
    await reply().press("Enter");
    await line().waitFor({ timeout: 2000 });
    await reply().pressSequentially("later");
    await offers(null);
    assert.ok(await until(async () => (await reply().inputValue()) === "/compact\nlater", 2000));
    assert.match(await page.locator(".pane-info").first().innerText(), /^Couldn't read the chat's commands, so \/compact wasn't sent/);
    assert.deepEqual(await posted("send", "hold"), []);
  });

  test("a /command that waits for the chat's commands stays in the draft its other places have", skip, async () => {
    await show("idle=1&where=background&offers=wait&shell=app");
    await hostKeys();
    await reply().fill("/compact keep the notes");
    assert.ok(await until(async () => (await posted("draftChanged")).at(-1)?.text === "/compact keep the notes", 2000));
    await reply().press("Enter");
    await page.locator(".pane-hint", { hasText: "Reading the chat's commands" }).waitFor({ timeout: 2000 });
    await awhile(250);
    assert.equal((await posted("draftChanged")).at(-1)?.text, "/compact keep the notes");
    await page.evaluate(() => window.postMessage({ type: "offers", offers: { commands: [{ name: "/compact", about: "", kind: "Claude", run: "here" }], files: [], history: [] } }, "*"));
    assert.ok(await until(async () => (await posted("draftChanged")).at(-1)?.text === "", 2000), "it went: out of the draft");
  });

  test("the find bar is inside the list at any width, its × in sight", skip, async () => {
    for (const width of [300, 380, 700]) {
      await show(`idle=1&where=background&width=${width}`, width, 460);
      await key("find");
      await page.locator(".pane-find").waitFor();
      const [bar, list, close] = await page.evaluate(() => [".pane-find", ".pane-list", ".pane-find button:last-of-type"].map((s) => {
        const r = [...document.querySelectorAll(s)].at(-1)!.getBoundingClientRect();
        return { left: r.left, right: r.right };
      }));
      assert.ok(bar.left >= list.left - 0.5 && bar.right <= list.right + 0.5 && close.right <= bar.right, `${width}: ${JSON.stringify({ bar, list, close })}`);
    }
  });

  test("with something over the chat, no key answers what it asks under it: the keys list, the find bar", skip, async () => {
    await show("agent=acp:gemini&ask=keys");
    await hostKeys();
    await page.locator(".ask-choices button").first().waitFor({ timeout: 10000 });
    await reply().focus();
    await key("help");
    await page.locator(".pane-keys").waitFor();
    await awhile(ASK_SETTLE_MS + 200);
    // (the list has the keyboard, on its Close; a click in it takes that away; Enter then does nothing)
    assert.equal(await page.evaluate(() => document.activeElement?.closest(".pane-keys") !== null), true);
    await page.locator(".pane-keys dl").click();
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
    await page.keyboard.press("Enter");
    await key("allow");
    await awhile(300);   // (the next Alt+Y is a press of its own, not this one held down)
    assert.deepEqual(await posted("answer"), []);
    await page.keyboard.press("Escape");
    assert.ok(await until(async () => (await page.locator(".pane-keys").count()) === 0, 2000));
    assert.deepEqual(await posted("answer"), []);
    // the find bar over it: Alt+Y answers nothing and says why
    await key("find");
    await page.locator(".pane-find").waitFor();
    await key("allow");
    assert.ok(await until(async () => /then answer/.test(await page.locator(".pane-info").first().innerText()), 2000));
    assert.deepEqual(await posted("answer"), []);
    await page.keyboard.press("Escape");
    assert.ok(await until(async () => (await page.locator(".pane-find").count()) === 0, 2000));
    await awhile(60);
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
    await page.keyboard.press("Enter");
    assert.ok(await until(async () => (await posted("answer")).length === 1, 3000), "nothing over it: Enter answers");
  });
});

test("a picture left unfolded near the list's end: Review and back, the list is at its end still, and follows what comes", skip, async () => {
  await show("made=1&theme=dark", 700, 520);
  const fromEnd = () => page.evaluate(() => { const l = document.querySelector(".pane-list")!; return Math.round(l.scrollHeight - l.scrollTop - l.clientHeight); });
  await page.locator(".pane-made-line", { hasText: "week53.png" }).click();
  await page.locator(".pane-made-pic").waitFor({ timeout: 3000 });
  await page.evaluate(() => { const l = document.querySelector(".pane-list")!; l.scrollTop = l.scrollHeight; });
  await awhile(100);
  for (const tab of ["Review", "Chat"]) await page.locator(".pane-tabs [role=tab]", { hasText: tab }).click();
  await page.locator(".pane-made-pic").waitFor({ timeout: 3000 });
  await awhile(300);
  assert.ok((await fromEnd()) <= 1, `${await fromEnd()} px from the end`);
  await page.evaluate(() => {
    const c = (window as unknown as { told: { conversation: { answer: { items: object[] } } } }).told.conversation;
    const items = [...c.answer.items, { kind: "claude", key: "z1", text: "A new reply", at: Date.now() }];
    window.postMessage({ ...c, answer: { ...c.answer, items, stamp: "z" } }, "*");
  });
  await page.locator(".pane-list", { hasText: "A new reply" }).waitFor({ timeout: 3000 });
  await awhile(100);
  assert.ok((await fromEnd()) <= 1, `${await fromEnd()} px from the end after a new reply`);
});

test("a prompt to answer and a new message at the same moment: a list at its end stays there, one you scrolled up stays where you read", skip, async () => {
  for (const up of [0, 300]) {
    await show("long=30&idle=1&where=background&theme=dark", 700, 640);
    await page.evaluate((px) => { const l = document.querySelector(".pane-list")!; l.scrollTop = l.scrollHeight - l.clientHeight - px; }, up);
    await awhile(150);
    const was = await page.evaluate(() => document.querySelector(".pane-list")!.scrollTop);
    // (the message comes as soon as the prompt is drawn under the list, before anything is laid out again)
    await page.evaluate(() => {
      const told = (window as unknown as { told: { chat: { chat: object }; conversation: { answer: { items: object[] } } } }).told, c = told.conversation;
      const say = (data: unknown) => window.dispatchEvent(new MessageEvent("message", { data, source: window }));
      const permission = { tool: "Bash", line: "Bash: git push", command: "git push", file: "", diff: [], request: "r1", key: "k1", answer: "hook", toolUse: null };
      new MutationObserver((_, drawn) => {
        if (!document.querySelector(".ask-box")) return;
        drawn.disconnect();
        say({ ...c, answer: { ...c.answer, items: [...c.answer.items, { kind: "claude", key: "z1", text: "One more thing before that", at: Date.now() }], stamp: "z" } });
      }).observe(document.body, { childList: true, subtree: true });
      say({ type: "chat", chat: { ...told.chat.chat, state: "waiting", stateText: "Needs input", stateShort: "Needs input", atWork: false, permission } });
    });
    await page.locator('.pane-list > [data-key="z1"]').waitFor({ timeout: 3000 });
    await awhile(200);
    const [end, top] = await page.evaluate(() => { const l = document.querySelector(".pane-list")!; return [Math.round(l.scrollHeight - l.scrollTop - l.clientHeight), l.scrollTop]; });
    if (up) assert.ok(Math.abs(top - was) < 1, `where you read: ${was}, now ${top}`);
    else assert.ok(end <= 1, `${end} px from the end`);
    assert.equal(await page.locator(".pane-below").count(), up ? 1 : 0, "Latest");
  }
});

describe("what you attach to your reply", () => {
  type Posted = { type: string; id: string; text?: string; path?: string };
  const reply = () => page.locator("textarea.pane-reply:not(:is(.pane-side, .pane-agent, .commit-box) *)");
  const say = (m: object) => page.evaluate((x) => window.postMessage(x, "*"), m);
  const listen = () => page.evaluate(() => {
    const posts: unknown[] = ((window as unknown as { posts: unknown[] }).posts = []);
    addEventListener("harness-post", (e) => posts.push((e as CustomEvent).detail));
  });
  const posted = (...types: string[]) => page.evaluate((t) => (window as unknown as { posts: Posted[] }).posts.filter((p) => t.includes(p.type)), types);
  // (files made in the page, pasted or dropped on the box, the event's own clipboard or drag data put on it)
  const give = (how: "paste" | "drop", names: string[]) => page.evaluate(([kind, all]) => {
    const box = document.querySelector<HTMLTextAreaElement>("textarea.pane-reply")!, data = new DataTransfer();
    for (const n of all) data.items.add(new File([n], n, { type: n.endsWith(".png") ? "image/png" : "text/plain" }));
    box.focus();
    const event = kind === "paste" ? new Event("paste", { bubbles: true, cancelable: true }) : new DragEvent("drop", { bubbles: true, cancelable: true, dataTransfer: data });
    if (kind === "paste") Object.defineProperty(event, "clipboardData", { value: data });
    box.dispatchEvent(event);
  }, [how, names] as const);

  test("Enter while a picture is being copied waits for it, and says so; another word typed, and it doesn't go by itself", skip, async () => {
    await show("idle=1&where=background&picture=wait&host=lab");
    await listen();
    await reply().fill("What is wrong here?");
    await give("paste", ["shot.png"]);
    await page.locator(".pane-offer button", { hasText: "Copy" }).click();
    assert.ok(await until(async () => (await posted("picture")).length === 1, 3000));
    await reply().press("Enter");
    await page.locator(".pane-hint", { hasText: "Your message is sent once it's in" }).waitFor({ timeout: 2000 });
    assert.deepEqual(await posted("send"), []);
    await say({ type: "picture", id: (await posted("picture"))[0].id, path: "/x/shot.png", error: "" });
    assert.ok(await until(async () => (await posted("send")).length === 1, 3000));
    assert.equal((await posted("send"))[0].text, "What is wrong here? [Image: /x/shot.png] ");
    assert.equal(await reply().inputValue(), "");
    // (typed on after Enter: it's in the box, to send with Enter)
    await give("paste", ["two.png"]);
    await page.locator(".pane-offer button", { hasText: "Copy" }).click();
    assert.ok(await until(async () => (await posted("picture")).length === 2, 3000));
    await reply().press("Enter");
    await reply().pressSequentially("and ");
    await say({ type: "picture", id: (await posted("picture"))[1].id, path: "/x/two.png", error: "" });
    assert.ok(await until(async () => (await reply().inputValue()).includes("/x/two.png"), 3000));
    await awhile(60);
    assert.deepEqual((await posted("send")).slice(1).map((m) => m.text), []);
  });

  test("a message that waits for its picture doesn't answer what the chat asks meanwhile", skip, async () => {
    await show("where=background&picture=wait");
    const chat = await page.evaluate(() => (window as unknown as { told: { chat: { chat: object } } }).told.chat.chat);
    await listen();
    await reply().fill("Also look at this");
    await give("paste", ["shot.png"]);
    assert.ok(await until(async () => (await posted("picture")).length === 1, 3000));
    await reply().press("Enter");
    await page.locator(".pane-hint", { hasText: "Your message is sent once it's in" }).waitFor({ timeout: 2000 });
    const permission = { tool: "Bash", line: "Bash: git push", command: "git push", file: "", diff: [], request: "r1", key: "k1", answer: "hook", toolUse: null };
    await say({ type: "chat", chat: { ...chat, state: "waiting", stateText: "Needs input", stateShort: "Needs input", atWork: false, permission } });
    await say({ type: "picture", id: (await posted("picture"))[0].id, path: "/x/shot.png", error: "" });
    await page.locator(".pane-info", { hasText: "Claude asks you something now, so your message wasn't sent" }).waitFor({ timeout: 3000 });
    assert.deepEqual(await posted("send", "hold", "answer"), []);
    assert.equal(await reply().inputValue(), "Also look at this [Image: /x/shot.png] ");
  });

  test("every picture of a drop goes in, in its order; the others are named as left out; on a host each paste is asked about", skip, async () => {
    await show("idle=1&where=background&picture=wait");
    await listen();
    await give("drop", ["red.png", "notes.txt", "blue.png"]);
    assert.ok(await until(async () => (await posted("picture")).length === 2, 3000));
    assert.match(await page.locator(".pane-info").first().innerText(), /^Not added: notes\.txt\. /);
    const [red, blue] = await posted("picture");
    await say({ type: "picture", id: blue.id, path: "/x/blue.png", error: "" });
    await say({ type: "picture", id: red.id, path: "/x/red.png", error: "" });
    assert.ok(await until(async () => (await reply().inputValue()) === "[Image: /x/red.png] [Image: /x/blue.png] ", 3000), await reply().inputValue());
    await show("idle=1&where=background&picture=wait&host=lab");
    await listen();
    await give("paste", ["one.png"]);
    await give("paste", ["two.png"]);
    await page.locator(".pane-offer", { hasText: "Copy these 2 pictures to lab?" }).waitFor({ timeout: 2000 });
    await page.locator(".pane-offer button", { hasText: "Copy" }).click();
    assert.ok(await until(async () => (await posted("picture")).length === 2, 3000));
  });

  test("a file dropped in the app is named by its path, in its place among the pictures", skip, async () => {
    await show("idle=1&where=background&picture=wait");
    await page.evaluate(() => {
      (window as unknown as { TALPY_FILES: object }).TALPY_FILES = { pathOf: (f: File) => (f.name === "made.txt" ? "" : `/home/alice/${f.name}`) };
    });
    await listen();
    await give("drop", ["notes.txt", "red.png", "spec.md", "made.txt"]);
    assert.ok(await until(async () => (await posted("picture")).length === 1, 3000));
    const [notes, spec] = await posted("attach"), [red] = await posted("picture");
    assert.deepEqual([notes.path, spec.path, (await posted("attach")).length], ["/home/alice/notes.txt", "/home/alice/spec.md", 2]);
    assert.match(await page.locator(".pane-info").first().innerText(), /^Not added: made\.txt\. /);
    for (const [m, type, at] of [[spec, "file", "/home/alice/spec.md"], [red, "picture", "/x/red.png"], [notes, "file", "/home/alice/notes.txt"]] as const)
      await say({ type, id: m.id, path: at, error: "" });
    assert.ok(await until(async () => (await reply().inputValue()).includes("notes.txt"), 3000));
    assert.equal(await reply().inputValue(), "@/home/alice/notes.txt [Image: /x/red.png] @/home/alice/spec.md ");
  });

  test("words dragged onto the box are the text box's own: no drop frame, nothing taken from it", skip, async () => {
    await show("idle=1&where=background&picture=wait");
    assert.deepEqual(await page.evaluate(() => {
      const box = document.querySelector<HTMLTextAreaElement>("textarea.pane-reply")!, data = new DataTransfer();
      data.setData("text/plain", "week 53");
      return ["dragover", "drop"].map((kind) => {
        const e = new DragEvent(kind, { bubbles: true, cancelable: true, dataTransfer: data });
        box.dispatchEvent(e);
        return e.defaultPrevented;
      });
    }), [false, false]);
    assert.equal(await page.locator(".pane-replybox.dropping").count(), 0);
  });
});

describe("the chat's own menus are the dashboard's: their keys, the keyboard back where it was", () => {
  const menu = () => page.locator(".toolbar-menu");
  const on = () => page.evaluate(() => {
    const at = document.activeElement as HTMLElement | null;
    return at?.getAttribute("aria-label") || at?.querySelector(".toolbar-menu-label")?.textContent || at?.className || "";
  });
  const press = async (...keys: string[]) => { for (const k of keys) await page.keyboard.press(k); };
  const gone = () => menu().waitFor({ state: "detached", timeout: 3000 });

  test("the context tag's: ↓ to its field and its items, Esc back on the tag, Enter in the field compacts", skip, async () => {
    await show("idle=1&where=background&agents=0&tasks=0");
    await page.evaluate(() => {
      const posts: unknown[] = ((window as unknown as { posts: unknown[] }).posts = []);
      addEventListener("harness-post", (e) => posts.push((e as CustomEvent).detail));
    });
    const tag = page.locator("button.pane-ctx");
    await tag.focus();
    await press("Enter");
    await menu().waitFor({ timeout: 3000 });
    await press("ArrowDown");
    const field = menu().locator("input");
    assert.equal(await field.evaluate((f) => f === document.activeElement), true, "its field first");
    await page.keyboard.type("week numbers");
    await press("Home");
    await page.keyboard.type("the ");
    // (the pointer over an item: the field keeps the keyboard)
    await menu().getByRole("menuitem").first().hover();
    await page.keyboard.type("5");
    assert.equal(await field.inputValue(), "the 5week numbers", "its keys are its own");
    await press("ArrowDown");
    assert.match(await on(), /^Compact/);
    await press("Escape");
    await gone();
    assert.equal(await tag.evaluate((t) => t === document.activeElement), true, "back on the tag");
    // (a click on the tag opens it, another closes it)
    await tag.click();
    await menu().waitFor({ timeout: 3000 });
    await tag.click();
    await gone();
    await tag.click();
    await field.click();
    await press("Enter");
    await gone();
    // (it goes once the chat's commands are read)
    const sent = () => page.evaluate(() => (window as unknown as { posts: { type: string; text?: string }[] }).posts.filter((p) => p.type === "send").map((p) => p.text));
    for (let i = 0; i < 50 && !(await sent()).length; i++) await page.waitForTimeout(50);
    assert.deepEqual(await sent(), ["/compact the 5week numbers"]);
    assert.equal(await tag.evaluate((t) => t === document.activeElement), true);
  });

  test("a suggested reply's by Shift+F10, the side questions' model by Enter", skip, async () => {
    await show("theme=dark&chips=yesno&sides=1&side=open", 1000);
    const chip = page.locator(".pane-chip").first();
    const words = (await chip.innerText()).trim();
    await chip.focus();
    await press("Shift+F10");
    await menu().waitFor({ timeout: 3000 });
    await press("ArrowDown");
    assert.equal(await on(), "Edit Before Sending");
    await press("Enter");
    await gone();
    assert.equal(await page.locator("textarea.pane-reply:not(.pane-side *)").inputValue(), words);
    await page.locator(".pane-side-pick").focus();
    await press("Enter");
    await menu().waitFor({ timeout: 3000 });
    await press("ArrowDown", "ArrowDown", "Enter");
    await gone();
    assert.equal((await page.locator(".pane-side-pick").innerText()).trim(), "Sonnet");
    assert.equal(await page.evaluate(() => !!document.activeElement?.closest(".pane-side textarea, .pane-side-box")), true, "back in its box");
  });

  test("the right-click menu's: what you selected stays selected, in the conversation and in the reply box", skip, async () => {
    await show("idle=1&where=background");
    const said = page.locator(".pane-claude .md").first();
    await said.scrollIntoViewIfNeeded();
    const picked = await said.evaluate((m) => { getSelection()!.selectAllChildren(m); return getSelection()!.toString(); });
    await said.click({ button: "right", position: { x: 10, y: 8 } });
    await menu().waitFor({ timeout: 3000 });
    await press("ArrowDown", "ArrowDown");
    assert.equal(await on(), "Quote in Reply");
    assert.equal(await page.evaluate(() => getSelection()!.toString()), picked);
    await menu().getByRole("menuitem", { name: /^Copy ?Ctrl\+C$/ }).click();
    await gone();
    await page.locator(".pane-info", { hasText: "Copied" }).waitFor({ timeout: 2000 });
    assert.equal(await page.evaluate(() => getSelection()!.toString()), picked, "as you picked Copy too");
    const reply = page.locator("textarea.pane-reply");
    await reply.fill("Fix week 53 today");
    await reply.evaluate((b) => (b as HTMLTextAreaElement).setSelectionRange(11, 17));
    await reply.click({ button: "right", position: { x: 4, y: 6 } });
    await menu().waitFor({ timeout: 3000 });
    const chosen = await reply.evaluate((b) => { const t = b as HTMLTextAreaElement; return t.value.slice(t.selectionStart, t.selectionEnd); });
    await press("Home", "ArrowDown", "ArrowDown");
    assert.equal(await on(), chosen ? "Cut" : "Paste");
    await press("Escape");
    await gone();
    assert.equal(await reply.evaluate((b) => b === document.activeElement), true, "back in the box");
  });
});

describe("a long reply that comes while you read", () => {
  test("stays open on a host whose clock is behind or ahead; those that were there fold, but the last", skip, async () => {
    for (const minutes of [-5, 5]) {
      await show(`idle=1&where=background&host=lab&fold=1&more=1&clock=${minutes}`);
      await page.locator('.pane-list > [data-key="f6"]').waitFor({ timeout: 5000 });
      const open = await page.locator(".pane-list > [data-key] .pane-fold-more").evaluateAll((all) =>
        Object.fromEntries(all.map((b) => [(b as HTMLElement).dataset.fold, b.getAttribute("aria-expanded")])));
      assert.deepEqual([open.f1, open.f2, open.f5, open.f6], ["false", "false", "true", "true"], `${minutes} minutes: ${JSON.stringify(open)}`);
    }
  });
});

describe("dictating", () => {
  test("at the five minutes the recorder keeps, it stops by itself, writes down what there is and says so", skip, async () => {
    // (the recorder's own limit, and the page's)
    const [recorder, chat] = [path.join(VSCODE, "..", "package", "contents", "code", "dictate.py"), path.join(VSCODE, "webview", "chat", "ChatView.tsx")]
      .map((f) => fs.readFileSync(f, "utf8"));
    assert.equal(/^LONGEST_S = (\d+)$/m.exec(recorder)?.[1], /^const DICTATE_MAX_S = (\d+);$/m.exec(chat)?.[1]);
    await show("idle=1&where=background");
    const asked = () => page.evaluate(() => (window as unknown as { asked: string[] }).asked);
    await page.evaluate(() => {
      const all: string[] = ((window as unknown as { asked: string[] }).asked = []);
      addEventListener("harness-post", (e) => {
        const m = (e as CustomEvent<{ type: string; action?: string }>).detail;
        if (m.type === "dictate") all.push(m.action ?? "");
      });
      window.postMessage({ type: "dictation", state: "recording" }, "*");
    });
    await page.locator(".pane-mic.on", { hasText: /Stop: Write It Down · [12]s/ }).waitFor({ timeout: 4000 });
    assert.deepEqual(await asked(), []);
    await page.evaluate(() => {
      const now = Date.now.bind(Date);
      Date.now = () => now() + 299_000;
    });
    assert.ok(await until(async () => (await asked()).length === 1, 4000));
    await awhile(1500);
    assert.deepEqual(await asked(), ["toggle"], "once");
    await page.evaluate(() => window.postMessage({ type: "dictation", state: "", text: "Fix week 53", message: "" }, "*"));
    await page.locator(".pane-info", { hasText: "Stopped at five minutes" }).waitFor({ timeout: 2000 });
    assert.equal(await page.locator("textarea.pane-reply").inputValue(), "Fix week 53 ");
  });
});

describe("a message nobody knows the end of", () => {
  type Posted = { type: string; id?: number; text?: string; how?: string; may?: { text: string; message: string; known?: string[] } };
  const MAYBE = "It may have been sent: look in the chat before you send it again";
  const listen = () => page.evaluate(() => {
    const posts: unknown[] = ((window as unknown as { posts: unknown[] }).posts = []);
    addEventListener("harness-post", (e) => posts.push((e as CustomEvent).detail));
    // (what waits ten seconds or more, a line that goes by itself: up at once, a minuteOn)
    const w = window as unknown as { setTimeout: unknown; clearTimeout: unknown; minuteOn: () => void };
    const real = window.setTimeout, clear = window.clearTimeout, long = new Map<number, () => void>();
    let n = 0;
    w.setTimeout = (fn: () => void, ms = 0) => (ms >= 10_000 ? (long.set(--n, fn), n) : real(fn, ms));
    w.clearTimeout = (id: number) => void (long.delete(id) || clear(id));
    w.minuteOn = () => {
      const up = [...long.values()];
      long.clear();
      for (const fn of up) fn();
    };
  });
  const minuteOn = async () => {
    await awhile(60);   // (its waits begin once it's drawn)
    await page.evaluate(() => (window as unknown as { minuteOn: () => void }).minuteOn());
    await awhile(60);
  };
  const posted = (type: string) => page.evaluate((t) => (window as unknown as { posts: Posted[] }).posts.filter((p) => p.type === t), type);
  const told = (m: object) => page.evaluate((x) => window.postMessage(x, "*"), m);
  const reply = () => page.locator("textarea.pane-reply:not(:is(.pane-side, .pane-agent, .commit-box) *)");
  const line = async () => (await page.locator(".pane-info").allInnerTexts()).join("|");
  // (tried again: on a busy computer a line's wait may begin later than that)
  const nowSays = (words: string) => until(async () => (await minuteOn(), (await line()) === words), 3000);
  // (the conversation as it's shown, with these after it, or before it)
  const come = (item: object, at: "after" | "before" = "after") => page.evaluate(([it, where]) => {
    const c = (window as unknown as { told: { conversation: { answer: { items: object[]; stamp?: string } } } }).told.conversation, old = c.answer.items;
    window.postMessage({ ...c, answer: { ...c.answer, items: where === "after" ? [...old, it] : [it, ...old] } }, "*");
  }, [item, at] as const);
  const you = (key: string, text: string) => ({ kind: "you", key, text, at: Date.now() });
  // Sent, and answered so: its words are back in the box
  const sent = async (text: string) => {
    await reply().fill(text);
    await reply().press("Enter");
    assert.ok(await until(async () => (await posted("send")).length > 0, 3000));
    const { id } = (await posted("send")).at(-1)!;
    assert.equal(await reply().inputValue(), "");
    await told({ type: "result", kind: "send", id, ok: false, maybe: true, message: MAYBE });
    assert.ok(await until(async () => (await reply().inputValue()).startsWith(text), 2000));
    assert.equal(await line(), MAYBE);
  };

  test("the line over the box stays while its words are in it, whatever else is said; another word in the box and it goes", skip, async () => {
    await show("idle=1&where=background");
    await listen();
    await sent("Run the tests");
    await minuteOn();
    assert.equal(await line(), MAYBE);
    await told({ type: "result", kind: "options", ok: false, message: "Couldn't set it" });
    assert.ok(await until(async () => (await line()) === `Couldn't set it|${MAYBE}`, 2000));
    assert.ok(await nowSays(MAYBE), "alone again once that's read");
    for (const tab of ["Review", "Chat"]) {   // (without the box too)
      await page.locator(".pane-tabs [role=tab]", { hasText: tab }).click();
      await awhile(60);
      assert.deepEqual([await line(), await reply().count()], [MAYBE, tab === "Chat" ? 1 : 0], tab);
    }
    await reply().press("End");
    await reply().pressSequentially("!");
    await awhile(60);
    assert.deepEqual([await line(), await reply().inputValue()], ["", "Run the tests!"]);
  });

  test("chats side by side, narrow: the box stays level with the others, whatever is said over it", skip, async () => {
    const long = "The connection to workstation-12 broke: your message may have been sent there, so look at the chat before you send it again";
    const box = async () => (await grown(), page.evaluate(() => {
      const reply = document.querySelector(".pane-reply")!.getBoundingClientRect(), said = document.querySelector(".pane-info");
      return { under: Math.round(innerHeight - reply.bottom), over: said && reply.top - said.getBoundingClientRect().bottom, cut: !!said && said.scrollWidth > said.clientWidth };
    }));
    for (const width of [340, 460]) {
      await show("ask=none&agent=acp:gemini", width);
      const { under } = await box();
      for (const query of ["route=tmux", "where=background", "agent=acp:gemini"]) {
        await show(`ask=none&${query}`, width);
        await told({ type: "putBack", text: "Run the tests", message: long, maybe: true });
        assert.ok(await until(async () => (await line()) === long, 2000));
        const now = await box();
        assert.deepEqual([now.under, now.cut], [under, false], `${query} at ${width} px`);
        assert.ok(now.over! >= 0 && now.over! < 20, `right over the box: ${now.over} px, ${query} at ${width} px`);
      }
    }
  });

  test("Enter sends it again at once, and the line goes with it", skip, async () => {
    await show("idle=1&where=background");
    await listen();
    await sent("Run the tests");
    await reply().press("Enter");
    assert.ok(await until(async () => (await posted("send")).length === 2, 3000));
    assert.deepEqual((await posted("send")).map((m) => m.text), ["Run the tests", "Run the tests"]);
    await awhile(60);
    assert.deepEqual([await line(), await reply().inputValue()], ["", ""]);
  });

  test("once the conversation has it, its words leave the box with the line; an older one like it isn't it", skip, async () => {
    await show("idle=1&where=background");
    await listen();
    await sent("Run the tests");
    await come(you("older", "Run the tests"), "before");
    await awhile(100);
    assert.deepEqual([await line(), await reply().inputValue()], [MAYBE, "Run the tests"]);
    await come(you("came", "Run the tests"));
    assert.ok(await until(async () => (await reply().inputValue()) === "", 2000));
    assert.equal(await line(), "");
    // (there before the answer came: nothing back in the box, and nothing to look for)
    await reply().fill("Then commit");
    await reply().press("Enter");
    assert.ok(await until(async () => (await posted("send")).length === 2, 3000));
    await come(you("came2", "Then commit"));
    await awhile(100);
    await told({ type: "result", kind: "send", id: (await posted("send")).at(-1)!.id, ok: false, maybe: true, message: MAYBE });
    await awhile(100);
    assert.deepEqual([await line(), await reply().inputValue()], ["", ""]);
  });

  test("words typed meanwhile stay, with its own before them and the line, whatever the conversation has", skip, async () => {
    await show("idle=1&where=background");
    await listen();
    await reply().fill("Run the tests");
    await reply().press("Enter");
    assert.ok(await until(async () => (await posted("send")).length === 1, 3000));
    await reply().fill("and the docs");
    await told({ type: "result", kind: "send", id: (await posted("send"))[0].id, ok: false, maybe: true, message: MAYBE });
    assert.ok(await until(async () => (await line()) === MAYBE, 2000));
    await come(you("came", "Run the tests"));
    await awhile(100);
    assert.deepEqual([await line(), await reply().inputValue()], [MAYBE, "Run the tests\nand the docs"]);
  });

  test("words typed as the conversation gets it stay in the box and in the draft, and the line goes", skip, async () => {
    for (const shell of ["", "&shell=app"]) {
      await show("idle=1&where=background" + shell);
      await listen();
      await sent("Run the tests");
      // (typed right after the page has drawn the message, before it does anything else)
      await page.evaluate(() => {
        const box = document.querySelector<HTMLTextAreaElement>("textarea.pane-reply")!;
        const drawn = new MutationObserver(() => {
          if ([...document.querySelectorAll("[data-key]")].every((el) => (el as HTMLElement).dataset.key !== "came")) return;
          drawn.disconnect();
          Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(box, box.value + " and commit");
          box.dispatchEvent(new Event("input", { bubbles: true }));
        });
        drawn.observe(document.body, { childList: true, subtree: true });
      });
      await come(you("came", "Run the tests"));
      assert.ok(await until(async () => (await line()) === "", 2000));
      await awhile(250);
      assert.equal(await reply().inputValue(), "Run the tests and commit");
      const { draft, may } = shell ? { ...(await posted("draftChanged")).at(-1), draft: (await posted("draftChanged")).at(-1)?.text }
        : ((await posted("keep")) as unknown as { place: { draft: string; may?: object } }[]).at(-1)!.place;
      assert.deepEqual([draft, may], ["Run the tests and commit", undefined]);
    }
  });

  test("one the box keeps till it went, a reply that answers, and words put back from elsewhere: the same", skip, async () => {
    // (for when the turn ends)
    await show("where=background");
    await listen();
    await reply().fill("Run the tests");
    for (const n of [1, 2]) {
      await page.locator(".pane-buttons .btn", { hasText: "Send When This Turn Ends" }).click();
      assert.ok(await until(async () => (await posted("send")).length === n, 3000));
      assert.equal((await posted("send"))[0].id, undefined);
      assert.deepEqual([await line(), await reply().inputValue()], ["", "Run the tests"], "on its way");
      // (anything else said meanwhile goes for it)
      await told({ type: "result", kind: "options", ok: false, message: "Couldn't set it" });
      assert.ok(await until(async () => (await line()) === "Couldn't set it", 2000));
      await told({ type: "result", kind: "later", ok: false, maybe: true, message: MAYBE });
      assert.ok(await until(async () => (await line()) === MAYBE, 2000));
      await minuteOn();
      assert.equal(await line(), MAYBE);
    }
    await come(you("came", "Run the tests"));
    assert.ok(await until(async () => (await reply().inputValue()) === "" && (await line()) === "", 2000));
    // (a new chat's first message, a notification's)
    await show("idle=1&where=background");
    await listen();
    await told({ type: "putBack", text: "Run the tests", message: MAYBE, maybe: true });
    assert.ok(await until(async () => (await line()) === MAYBE, 2000));
    await minuteOn();
    assert.equal(await line(), MAYBE);
    await come(you("came", "Run the tests"));
    assert.ok(await until(async () => (await reply().inputValue()) === "" && (await line()) === "", 2000));
    // (its words the answer to what it asks)
    await show("ask=question&where=background");
    await listen();
    await reply().fill("Teal");
    for (const n of [1, 2]) {
      await reply().press("Enter");
      assert.ok(await until(async () => (await posted("answer")).length === n, 3000));
      assert.deepEqual([await line(), await reply().inputValue()], ["", "Teal"], "on its way");
      await told({ type: "result", kind: "answer", ok: false, maybe: true, message: MAYBE });
      assert.ok(await until(async () => (await line()) === MAYBE, 2000));
      await minuteOn();
      assert.deepEqual([await line(), await reply().inputValue()], [MAYBE, "Teal"]);
    }
    await come({ ...you("came/answer", "Teal"), answered: "question" });
    assert.ok(await until(async () => (await reply().inputValue()) === "" && (await line()) === "", 2000));
  });

  test("one that didn't go is said for a moment, as before", skip, async () => {
    await show("idle=1&where=background");
    await listen();
    await reply().fill("Run the tests");
    await reply().press("Enter");
    assert.ok(await until(async () => (await posted("send")).length === 1, 3000));
    await told({ type: "result", kind: "send", id: (await posted("send"))[0].id, ok: false, message: "Couldn't send it" });
    assert.ok(await until(async () => (await line()) === "Couldn't send it", 2000));
    assert.ok(await nowSays(""));
    assert.equal(await reply().inputValue(), "Run the tests");
    // (nor does one stay whose words aren't in the box: sent by the page before this one was loaded, a suggested reply's)
    await told({ type: "result", kind: "send", id: 99, ok: false, maybe: true, message: MAYBE });
    assert.ok(await until(async () => (await line()) === MAYBE, 2000));
    assert.ok(await nowSays(""));
    await told({ type: "draftChanged", text: "Run the tests", may: { text: "Yes, go on", message: MAYBE } });
    assert.ok(await until(async () => (await line()) === MAYBE, 2000));
    assert.ok(await nowSays(""));
    assert.equal(await reply().inputValue(), "Run the tests");
  });

  test("a page loaded anew says it still, and lets the words go once the conversation has them", skip, async () => {
    await show("idle=1&where=background");
    await listen();
    await sent("Run the tests");
    type Kept = { type: string; place: { draft: string; may?: object } };
    const kept = async () => ((await posted("keep")) as unknown as Kept[]).at(-1)?.place;
    assert.ok(await until(async () => !!(await kept())?.may, 2000));
    const place = (await kept())!;
    assert.equal(place.draft, "Run the tests");
    await show(`idle=1&where=background&kept=${encodeURIComponent(JSON.stringify(place))}`);
    await listen();
    await awhile(250);
    assert.deepEqual([await line(), await reply().inputValue()], [MAYBE, "Run the tests"]);
    await reply().press("End");
    await reply().pressSequentially("!");
    assert.ok(await until(async () => (await kept())?.draft === "Run the tests!", 2000));
    assert.equal((await kept())!.may, undefined);
    await show(`idle=1&where=background&kept=${encodeURIComponent(JSON.stringify(place))}`);
    await come(you("came", "Run the tests"));
    assert.ok(await until(async () => (await reply().inputValue()) === "" && (await line()) === "", 2000));
  });

  test("the chat's other place, its window or its tile, says it too, till either has other words", skip, async () => {
    await show("idle=1&where=background&shell=app");
    await listen();
    await sent("Run the tests");
    assert.ok(await until(async () => !!(await posted("draftChanged")).at(-1)?.may, 2000));
    const said = (await posted("draftChanged")).at(-1)!;
    assert.deepEqual([said.text, said.may!.text, said.may!.message], ["Run the tests", "Run the tests", MAYBE]);
    await reply().pressSequentially("!");
    assert.ok(await until(async () => !(await posted("draftChanged")).at(-1)!.may, 2000));
    // (from there, here)
    await show("idle=1&where=background&shell=app");
    await listen();
    await told({ type: "draftChanged", text: "Run the tests", may: said.may });
    assert.ok(await until(async () => (await line()) === MAYBE, 2000));
    await awhile(250);
    assert.deepEqual(await posted("draftChanged"), [], "not said back");
    await told({ type: "draftChanged", text: "Run the tests" });
    assert.ok(await until(async () => (await line()) === "", 2000), "sent there");
    await told({ type: "draftChanged", text: "Run the tests", may: said.may });
    assert.ok(await until(async () => (await line()) === MAYBE, 2000));
    await come(you("came", "Run the tests"));
    assert.ok(await until(async () => (await reply().inputValue()) === "" && (await line()) === "", 2000));
    // (said by a place that hadn't read the conversation yet: as it is here now)
    await told({ type: "draftChanged", text: "Run the tests", may: { text: "Run the tests", message: MAYBE } });
    assert.ok(await until(async () => (await line()) === MAYBE, 2000));
    await awhile(100);
    assert.equal(await reply().inputValue(), "Run the tests");
    await come(you("again", "Run the tests"));
    assert.ok(await until(async () => (await reply().inputValue()) === "" && (await line()) === "", 2000));
  });
});

describe("what a screen reader is told", () => {
  test("whose each message is, what the chat asks as it comes, and what couldn't be sent", skip, async () => {
    await show("idle=1&where=background");
    assert.ok(await page.getByRole("article", { name: "You", exact: true }).count() > 0);
    assert.ok(await page.getByRole("article", { name: "Claude", exact: true }).count() > 0);
    assert.equal(await page.locator(".pane-asks[aria-live=polite]").textContent(), "", "there before a prompt comes");
    await page.evaluate(() => window.postMessage({ type: "result", kind: "send", ok: false, message: "Couldn't send it: the chat is gone" }, "*"));
    await page.getByRole("alert").filter({ hasText: "Couldn't send it" }).waitFor({ timeout: 2000 });
    await show("ask=question");
    assert.match((await page.locator(".pane-asks").textContent()) ?? "", /^Claude asks you: .+\?$/);
    assert.equal(await page.getByRole("group", { name: /^Claude asks you/ }).count(), 1);
  });

  test("a question's options are one set of radio buttons: ↓ goes to the next and picks it", skip, async () => {
    await show("ask=question");
    const question = page.locator(".ask-question").filter({ has: page.locator("input[type=radio]") }).first();
    const radios = question.locator("input[type=radio]");
    await radios.first().focus();
    await page.keyboard.press("Space");
    await page.keyboard.press("ArrowDown");
    assert.deepEqual(await radios.evaluateAll((all) => all.slice(0, 2).map((r) => [(r as HTMLInputElement).checked, r === document.activeElement])), [[false, false], [true, true]]);
  });
});

describe("where you read stays put", () => {
  // (a list of the test's own: a message, its reply and four steps to each turn, and the last step's output long)
  const turns = (n: number) => page.evaluate((count) => {
    const items: object[] = [], now = Date.now();
    for (let i = 0; i < count; i++) {
      items.push({ kind: i % 2 ? "claude" : "you", key: `k${i}`, text: `Message ${i} about the parser.\n\nMore words here.`, at: now - 900_000 + i * 1000 });
      for (let j = 0; j < 4; j++) items.push({ kind: "tool", key: `t${i}_${j}`, name: "Bash", line: `Bash: step ${i}.${j}`, status: "ok", summary: "80 lines", input: "$ npm test",
                                               output: Array.from({ length: 80 }, (_, l) => `line ${l}`).join("\n"), at: now - 900_000 + i * 1000 + j });
    }
    window.postMessage({ type: "conversation", answer: { ok: true, items, more: false, stamp: "turns" } }, "*");
  }, n);
  const tab = (name: string) => page.locator(".pane-tabs [role=tab]", { hasText: name }).click();
  const topRow = () => page.evaluate(() => {
    const l = document.querySelector<HTMLElement>(".pane-list")!, top = l.getBoundingClientRect().top;
    return [...l.children].find((m) => (m as HTMLElement).dataset.key !== undefined && m.getBoundingClientRect().bottom > top + 1)?.getAttribute("data-key") ?? "";
  });

  test("a step unfolded at the end of a working chat stays where you clicked it as the chat goes on", skip, async () => {
    await show("where=background&tab=steps");
    // (the chat as the harness has it, said again)
    const chat = await page.evaluate(() => new Promise<unknown>((done) => {
      addEventListener("message", (e) => { if ((e.data as { type?: string }).type === "chat") done((e.data as { chat: unknown }).chat); });
      dispatchEvent(new CustomEvent("harness-post", { detail: { type: "ready" } }));
    }));
    await awhile(100);
    await turns(8);
    await page.locator('.pane-list > [data-key="t7_3"]').waitFor();
    await awhile(80);
    const line = page.locator('.pane-list > [data-key="t7_3"] .pane-tool-line').first();
    const topOf = () => line.evaluate((e) => Math.round(e.getBoundingClientRect().top));
    const was = await topOf();
    // (as Enter on it does; Playwright's click may scroll the list first, away from its end)
    await line.evaluate((e) => ((e as HTMLElement).focus({ preventScroll: true }), (e as HTMLElement).click()));
    assert.ok(await until(() => page.evaluate(() => {
      const l = document.querySelector(".pane-list")!;
      return l.scrollHeight - l.scrollTop - l.clientHeight > 100;
    }), 3000), "unfolded under it");
    // (its next step: the list isn't at its end any more)
    await page.evaluate((c) => window.postMessage({ type: "chat", chat: { ...(c as object), activity: "Editing src/parse.ts" } }, "*"), chat);
    await page.getByText("Editing src/parse.ts").first().waitFor({ timeout: 3000 });   // (its working line)
    await awhile(150);
    assert.ok(Math.abs((await topOf()) - was) < 2, `the line stays (${was}, now ${await topOf()})`);
    await page.locator(".pane-below").waitFor({ timeout: 2000 });
  });

  test("from Steps to Chat, by Review or not, and back: the same part of the conversation", skip, async () => {
    await show("idle=1&where=background&review=1", 720, 800, ".review-file");
    await tab("Steps");
    await turns(30);
    await page.locator('.pane-list > [data-key="t29_3"]').waitFor();
    await page.locator('.pane-list > [data-key="t6_2"]').evaluate((e) => { e.parentElement!.scrollTop = (e as HTMLElement).offsetTop + 4; });
    await awhile(80);
    assert.equal(await topRow(), "t6_2");
    await tab("Chat");
    await awhile(80);
    assert.equal(await topRow(), "k7", "the message after it");
    await page.locator('.pane-list > [data-key="k11"]').evaluate((e) => { e.parentElement!.scrollTop = (e as HTMLElement).offsetTop + 10; });
    await awhile(80);
    const message = await topRow();
    await tab("Review");
    await tab("Steps");
    await awhile(80);
    assert.equal(await topRow(), message, "by Review");
    await tab("Review");
    await tab("Steps");
    await awhile(80);
    assert.equal(await topRow(), message, "the same tab again");
  });
});

describe("a picture's Open and Save As…", () => {
  // (what the page asked the core for: Open and Save as)
  const listen = () => page.evaluate(() => {
    (window as unknown as { posts: unknown[] }).posts = [];
    addEventListener("harness-post", (e) => (window as unknown as { posts: unknown[] }).posts.push((e as CustomEvent).detail));
  });
  const asked = () => page.evaluate(() => (window as unknown as { posts: { type: string }[] }).posts.filter((p) => /^(open|save)Made$/.test(p.type)));
  const acts = (key: string) => page.locator(`.pane-list > [data-key="${key}"] .pane-made-acts`);
  // (?made=open: every line unfolded by the harness a moment after it's drawn, and their pictures shown)
  const unfolded = async () => assert.ok(await until(async () => (await page.locator(".pane-made-pic").count()) >= 2
    && !(await page.locator(".pane-made-line[aria-expanded=false]").count()), 10000), "unfolded");
  // (the pointer on its line, its tools shown, then one clicked)
  const act = async (key: string, name: string) => {
    const line = page.locator(`.pane-list > [data-key="${key}"] .pane-made-line`);
    await line.scrollIntoViewIfNeeded();
    await line.hover();
    assert.ok(await until(async () => (await acts(key).evaluate((a) => getComputedStyle(a).opacity)) === "1", 3000), `${key}: its tools shown`);
    await acts(key).getByRole("button", { name }).click();
  };

  test("on its line, shown on hover, and in its right-click menu: they ask the core, and Save as says where it went", skip, async () => {
    await show("theme=light&made=open");
    await unfolded();
    await listen();
    await page.mouse.move(1, 1);
    assert.equal(await acts("w1/made/0").evaluate((a) => getComputedStyle(a).opacity), "0", "not shown till the pointer is on it");
    await act("w1/made/0", "Open");
    await act("w1/made/0", "Save As…");
    // (a picture Claude read: with its step, so one gone since comes from what Claude saw)
    await act("r1/made/0", "Open");
    const path = "/home/alice/projects/webapp/media/badge.svg";
    assert.ok(await until(async () => (await asked()).length === 3, 2000));
    assert.deepEqual(await asked(), [{ type: "openMade", path }, { type: "saveMade", path }, { type: "openMade", path: "/tmp/shots/week53.png", step: "r1" }]);
    assert.ok(await until(async () => (await page.locator(".pane-info").textContent()) === "Saved as ~/Downloads/badge.svg", 2000), "said under the box");
    // the right-click menu on the picture itself
    const pic = page.locator('.pane-list > [data-key="w1/made/0"] .pane-made-pic');
    await pic.scrollIntoViewIfNeeded();
    await pic.click({ button: "right", position: { x: 20, y: 20 } });
    await page.locator(".toolbar-menu").getByRole("menuitem", { name: "Save Picture As…" }).click();
    assert.ok(await until(async () => (await asked()).length === 4, 2000));
    assert.deepEqual((await asked())[3], { type: "saveMade", path });
    // a picture gone, that Claude didn't read: nothing to open or save, and they say why
    const gone = acts("m1/made/0").getByRole("button", { name: "Save As…" });
    assert.equal(await gone.getAttribute("aria-disabled"), "true");
    assert.equal(await gone.getAttribute("title"), "It isn't there anymore");
  });

  test("a video's: on its line and in its menu, in its words; one no player here can show says so", skip, async () => {
    await show(`theme=dark&made=video&video=${encodeURIComponent(`data:video/mp4;base64,${clip().toString("base64")}`)}`);
    await listen();
    const path = "/home/alice/projects/webapp/media/weeks.mp4";
    await act("v1/made/0", "Open");
    await act("v1/made/0", "Save As…");
    const row = (n: number) => page.locator(`.pane-list > [data-key="v1/made/${n}"]`);
    for (const n of [0, 1]) await row(n).locator(".pane-made-line").click();
    const player = row(0).locator("video");
    assert.ok(await until(() => player.evaluate((v) => (v as HTMLVideoElement).videoWidth === 96 && (v as HTMLVideoElement).paused), 10000), "a player, still");
    await player.click({ button: "right", position: { x: 20, y: 10 } });
    const menu = page.locator(".toolbar-menu");
    assert.equal(await menu.getByRole("menuitem", { name: "Open Video" }).count(), 1);
    await menu.getByRole("menuitem", { name: "Save Video As…" }).click();
    assert.ok(await until(async () => (await asked()).length === 3, 2000));
    assert.deepEqual(await asked(), [{ type: "openMade", path }, { type: "saveMade", path }, { type: "saveMade", path }]);
    // (VS Code's page: its player has no sound for most; the app's says nothing of it)
    assert.match((await row(0).locator(".pane-made-note").textContent()) ?? "", /^VS Code plays most videos without their sound/);
    assert.ok(await until(async () => (await row(1).locator(".pane-made-note").textContent()) === "It can't be played here: Open plays it in your video player.", 10000));
    assert.equal(await row(1).locator("video").count(), 0);
    // (it fits the list's height with its controls; VS Code gives its pages no full screen: it fills the chat instead)
    const fits = () => player.evaluate((v) => { const l = document.querySelector(".pane-list")!; return v.getBoundingClientRect().height < l.getBoundingClientRect().height; });
    const filled = () => row(0).locator(".pane-made-player").evaluate((e) => {
      const [r, all] = [e, e.closest(".chat-view")!].map((x) => x.getBoundingClientRect());
      return r.width === all.width && r.height === all.height;
    });
    assert.deepEqual([await fits(), await filled()], [true, false]);
    const fill = row(0).getByRole("button", { name: "Fill the Chat" });
    await fill.click();
    assert.equal(await filled(), true);
    await page.keyboard.press("Escape");
    assert.deepEqual([await filled(), (await asked()).length], [false, 3]);
    // (the chat opened again from the dashboard meanwhile: not in the box under it; and Esc closes it from there too)
    const inBox = () => page.evaluate(() => document.activeElement?.classList.contains("pane-reply") ?? false);
    await fill.click();
    await page.evaluate(() => window.postMessage({ type: "focusReply" }, "*"));
    await awhile(100);
    assert.deepEqual([await filled(), await inBox()], [true, false]);
    await page.locator(".pane-reply").focus();
    await page.keyboard.press("Escape");
    assert.deepEqual([await filled(), (await asked()).length], [false, 3]);
    await page.evaluate(() => window.postMessage({ type: "focusReply" }, "*"));
    assert.ok(await until(inBox, 2000));
  });

  test("an SSH host's picture too big to bring here: they say why, and ask nothing", skip, async () => {
    await show("theme=dark&made=open&host=lab", 400);
    await unfolded();
    await listen();
    const line = page.locator('.pane-list > [data-key="w1/made/1"] .pane-made-line');
    await line.scrollIntoViewIfNeeded();
    await line.hover();
    const save = acts("w1/made/1").getByRole("button", { name: "Save As…" });
    assert.ok(await until(async () => (await save.getAttribute("aria-disabled")) === "true", 3000), "once its unfolding says it's too big");
    assert.equal(await save.getAttribute("title"), "It's too big to bring here from lab");
    await save.dispatchEvent("click");   // (Playwright clicks no aria-disabled button: as a click would come)
    await act("w1/made/0", "Open");   // (a small one of the host's: brought here, then opened)
    assert.ok(await until(async () => (await asked()).length === 1, 2000));
    assert.deepEqual(await asked(), [{ type: "openMade", path: "/home/alice/projects/webapp/media/badge.svg" }]);
  });
});

// Any agent's chat has the same lines. A click on one, or on its path in the reply, unfolds it, a PDF's in the app to its
// pages (what draws them: pdf.test.ts), its Open beside it. VS Code draws no PDF: there a click opens it, as its Open
// does, and none of it is asked for. One of an SSH host's chat says where it is. A picture an agent sent as its bytes is
// asked for by its id alone
describe("an agent's chat with files", () => {
  const listen = () => page.evaluate(() => {
    (window as unknown as { posts: unknown[] }).posts = [];
    addEventListener("harness-post", (e) => (window as unknown as { posts: unknown[] }).posts.push((e as CustomEvent).detail));
  });
  const asked = () => page.evaluate(() => (window as unknown as { posts: { type: string; id?: number }[] }).posts
    .filter((p) => /^(openMade|saveMade|made|madeOff)$/.test(p.type)).map(({ id: _, ...p }) => p));
  const row = (key: string) => page.locator(`.pane-list > [data-key="${key}"]`);
  const pdf = "/home/alice/projects/webapp/out/report.pdf";
  const pages = () => row("m2/made/1").locator(".pane-made-pdf:not(.waiting)");

  test("in VS Code a PDF's line, its path and its Open open it: it never unfolds, and none of it is asked for", skip, async () => {
    await show("theme=dark&agent=acp:gemini&ask=none&made=1");
    await listen();
    const line = row("m2/made/1").locator(".pane-made-line"), code = row("m2").locator("code", { hasText: "out/report.pdf" });
    assert.deepEqual([await line.getAttribute("title"), await line.getAttribute("aria-expanded")], [`${pdf}\nClick to open it in your PDF viewer`, null]);
    assert.equal(await line.locator(".chevron").evaluate((c) => getComputedStyle(c).visibility), "hidden");
    await line.click();
    await row("m2/made/1").hover();
    await row("m2/made/1").getByRole("button", { name: "Open", exact: true }).click();
    await code.hover();
    assert.equal(await code.getAttribute("title"), `${pdf}\nClick to open it in your PDF viewer`);
    await code.click();
    assert.ok(await until(async () => (await asked()).length === 3, 2000));
    assert.deepEqual(await asked(), Array(3).fill({ type: "openMade", path: pdf }));
    assert.equal(await row("m2/made/1").locator(".pane-made-shown, iframe").count(), 0);
  });

  test("in VS Code an SSH host's PDF: where it is, nothing asked", skip, async () => {
    await show("theme=light&agent=acp:gemini&ask=none&made=1&host=lab", 400);
    await listen();
    await row("m2").locator("code", { hasText: "out/report.pdf" }).click();
    assert.ok(await until(async () => (await row("m2/made/1").locator(".pane-made-note").count()) === 1, 3000));
    assert.equal(await row("m2/made/1").locator(".pane-made-note").textContent(), `On lab: ${pdf}`);
    assert.deepEqual([await asked(), await row("m2/made/1").getByRole("button").count(), await page.locator("iframe").count()], [[], 1, 0]);
  });

  test("a file's path unfolds it as its line does, a PDF in the app to its pages; a sent picture unfolds from what the core keeps", skip, async () => {
    await show("theme=dark&agent=acp:gemini&ask=none&made=1&shell=app");
    await listen();
    const line = row("m2/made/1").locator(".pane-made-line");
    assert.deepEqual([await line.getAttribute("title"), await line.getAttribute("aria-expanded")], [`${pdf}\nClick to see it`, "false"]);
    const code = (text: string) => row("m2").locator("code", { hasText: text });
    await code("out/report.pdf").hover();
    assert.equal(await code("out/report.pdf").getAttribute("title"), `${pdf}\nClick to see it`);
    await code("out/report.pdf").click();
    await pages().waitFor({ timeout: 15000 });
    assert.equal(await pages().getAttribute("aria-label"), "report.pdf, 3 pages");
    // (its frame has the sandbox and nothing else, and no way in: not for a click, a key or a screen reader)
    assert.deepEqual(await pages().locator("iframe").evaluate((f: HTMLIFrameElement) => [f.getAttribute("sandbox"), f.inert, f.tabIndex, f.getAttribute("aria-hidden"), f.src]),
                     ["allow-scripts", true, -1, "true", ""]);
    // (no higher than most of the chat, and scrolled with the keyboard as with the wheel: it's one stop for Tab)
    const { box, room } = await pages().evaluate((el) => ({ box: el.clientHeight, room: el.scrollHeight }));
    assert.ok(box < 600 && room > 2000, `${box} of ${room}`);
    await pages().focus();
    await page.keyboard.press("End");
    assert.ok(await until(() => pages().evaluate((el) => el.scrollTop > 1000), 3000), "scrolled to its end");
    await row("m2/made/1").getByRole("button", { name: "Open", exact: true }).click();
    await line.click();
    assert.equal(await page.locator("iframe").count(), 0);
    assert.deepEqual(await asked(), [{ type: "made", path: pdf }, { type: "openMade", path: pdf }]);
    await code("docs/week-53.md").click();
    assert.ok(await until(async () => (await row("m2/made/0").locator(".pane-made-text table").count()) === 1, 3000), "unfolded");
    const sent = row("m1/picture/0").locator(".pane-made-line");
    assert.equal(await sent.getAttribute("title"), "Click to see it");
    await sent.click();
    await row("m1/picture/0").locator(".pane-made-pic").waitFor({ timeout: 3000 });
    await row("m1/picture/0").getByRole("button", { name: "Save As…" }).click();
    assert.deepEqual((await asked()).slice(2), [{ type: "made", path: "/home/alice/projects/webapp/docs/week-53.md" }, { type: "made", path: "", step: "acp-9" }, { type: "saveMade", path: "", step: "acp-9" }]);
  });

  test("a name that opens a file is marked at rest, by a look at the reply that came alone; one that has no line gets it as it's clicked, and loses it folded", skip, async () => {
    await show("theme=hc&agent=acp:gemini&ask=none&made=1");
    await listen();
    const code = (key: string, text: string) => row(key).locator("code", { hasText: text }), path = "/home/alice/projects/webapp/docs/badge.md", line = row(`m3/name/${path}`);
    const marks = () => page.locator(".pane-claude code").evaluateAll((all) => all.map((c) => (getComputedStyle(c).textDecorationStyle === "dotted" ? c.textContent : null)));
    assert.deepEqual(await marks(), ["docs/week-53.md", "out/report.pdf", "out/weeks.html"]);
    await page.evaluate((path) => {
      const w = window as unknown as { told: { conversation: { answer: { items: { key: string; text: string }[] } } }; read: string[] }, c = w.told.conversation, all = Element.prototype.querySelectorAll;
      w.read = [];
      Element.prototype.querySelectorAll = function (this: HTMLElement, of: string) {
        if (of === "code") w.read.push(this.dataset.key!);
        return all.call(this, of);
      } as typeof all;
      const names = [{ path, size: 90, short: ["docs/badge.md"] }];
      postMessage({ ...c, answer: { ...c.answer, items: c.answer.items.map((it) => (it.key === "m3" ? { ...it, text: "Shall I, as `docs/badge.md` says? Not `a.md`.", names } : it)) } }, "*");
    }, path);
    await code("m3", "docs/badge.md").waitFor({ timeout: 3000 });
    assert.deepEqual([await marks(), await page.evaluate(() => (window as unknown as { read: string[] }).read)],
                     [["docs/week-53.md", "out/report.pdf", "out/weeks.html", "docs/badge.md", null], ["m3"]]);
    assert.equal(await line.count(), 0);
    await code("m3", "docs/badge.md").click();
    await line.locator(".pane-made-shown").waitFor({ timeout: 3000 });
    assert.equal(await row("m3").evaluate((el) => (el.nextElementSibling as HTMLElement).dataset.key), `m3/name/${path}`);
    assert.deepEqual(await asked(), [{ type: "made", path }]);
    await code("m3", "docs/badge.md").hover();
    assert.equal(await code("m3", "docs/badge.md").getAttribute("title"), `${path}\nFold it`);
    await line.locator(".pane-made-line").click();
    assert.ok(await until(async () => (await line.count()) === 0, 3000), "folded: no line");
  });

  test("an SSH host's PDF in the app: its pages too, and where it is, with nothing to open it with here; folded early, no more of it is asked for", skip, async () => {
    await show("theme=light&agent=acp:gemini&ask=none&made=1&host=lab&shell=app", 400);
    await listen();
    await row("m2").locator("code", { hasText: "out/report.pdf" }).click();
    await pages().waitFor({ timeout: 15000 });
    assert.deepEqual(await row("m2/made/1").locator(".pane-made-note").allTextContents(), [`On lab: ${pdf}`]);
    assert.equal(await row("m2/made/1").getByRole("button").count(), 1);
    const line = row("m2/made/1").locator(".pane-made-line");
    await line.click();
    await line.evaluate((b: HTMLButtonElement) => (b.click(), setTimeout(() => b.click(), 60)));
    assert.ok(await until(async () => (await asked()).length === 3, 3000), JSON.stringify(await asked()));
    assert.deepEqual(await asked(), [{ type: "made", path: pdf }, { type: "made", path: pdf }, { type: "madeOff" }]);
  });

  test("an answer to the page as it was before it was loaded again is no file's here; a name with characters nobody sees shows them", skip, async () => {
    const line = row("m2/made/0").locator(".pane-made-line");
    const asks = async () => {
      await show("theme=dark&agent=acp:gemini&ask=none&made=1");
      // (the one before had asked as often: its first answer, late, comes before this one's own)
      await page.evaluate((id) => addEventListener("harness-post", (e) => {
        const m = (e as CustomEvent<{ type: string; id: number }>).detail;
        if (m.type !== "made") return;
        (window as unknown as { id: number }).id = m.id;
        if (id !== null) window.postMessage({ type: "made", id, ok: true, text: "Another file, asked for before" }, "*");
      }), before);
      await line.click();
      await row("m2/made/0").locator(".pane-made-text").waitFor({ timeout: 3000 });
      return page.evaluate(() => (window as unknown as { id: number }).id);
    };
    let before: number | null = null;
    before = await asks();
    await asks();
    assert.match(await row("m2/made/0").locator(".pane-made-text").innerText(), /isoWeek counted 52 weeks/);
    await page.evaluate(() => {
      const c = (window as unknown as { told: { conversation: { answer: { items: { key: string; text: string; made?: object }[] } } } }).told.conversation;
      const items = c.answer.items.map((it) => (it.key === "m2/made/2" ? { ...it, text: "weeks\u202elmth.exe", made: { ...it.made, name: "weeks\u202elmth.exe" } } : it));
      window.postMessage({ ...c, answer: { ...c.answer, items, stamp: "2" } }, "*");
    });
    assert.ok(await until(async () => /^weeks\\u202elmth\.exe/.test(await row("m2/made/2").locator(".pane-made-name").innerText()), 3000), await row("m2/made/2").innerText());
  });
});

// A click on a file's path in a reply, the last thing in the chat: its line unfolds and its start is in view, there still
// as the file is read, as replies come in and as the list gets shorter, till you scroll or go elsewhere yourself
describe("a click on a file's path in a reply", () => {
  const design = "/home/alice/notes/design.md", weeks = "/home/alice/projects/webapp/report/weeks.html";
  // (a long document, read a moment after it's asked for: before the page's own listener, which has no such file)
  before(() => page?.addInitScript((doc) => addEventListener("harness-post", (e) => {
    const m = (e as CustomEvent<{ type: string; id: number; path: string }>).detail;
    if (m.type !== "made" || m.path !== doc) return;
    e.stopImmediatePropagation();
    setTimeout(() => window.postMessage({ type: "made", id: m.id, ok: true, text: `# The design\n\n${"One more line.\n\n".repeat(60)}` }, "*"), 300);
  }), design));
  const add = (items: object[], anew = false) => page.evaluate(([more, fresh]) => {
    const c = (window as unknown as { told: { conversation: { answer: { items: object[] } } } }).told.conversation;
    window.postMessage({ ...c, answer: { ...c.answer, items: [...(fresh ? [] : c.answer.items), ...more], stamp: String(Math.random()) } }, "*");
  }, [items, anew] as const);
  const reply = (key: string, text: string) => ({ kind: "claude", key, text, at: Date.now() });
  const come = async (key: string, text: string) => {
    await add([reply(key, text)]);
    await page.locator(`.pane-list > [data-key="${key}"]`).waitFor({ timeout: 3000 });
    await awhile(100);
  };
  // (a chat that ends with a reply naming file, its list at its end)
  const open = async (chat: string, file: string, type: string, w: number, h: number) => {
    const [agent, idle] = [chat.startsWith("another"), chat.endsWith("idle")];
    await show(`theme=dark${agent ? "&agent=acp:gemini&ask=none" : idle ? "&idle=1" : ""}`, w, h);
    if (agent && idle) await page.evaluate(() => {
      const said = (window as unknown as { told: { chat: { chat: object } } }).told.chat;
      window.postMessage({ ...said, chat: { ...said.chat, state: "idle", stateText: "Idle", stateShort: "Idle", busy: false, atWork: false } }, "*");
    });
    await add([...Array.from({ length: 20 }, (_, i) => (i % 2 ? reply(`L${i}`, `Reply ${i}.\n\n- one\n- two`) : { kind: "you", key: `L${i}`, text: `Message ${i}`, at: Date.now() })),
               reply("R", `It's all in \`${file}\`.`), { kind: "made", key: "R/made/0", of: "R", at: Date.now(), text: path.basename(file), made: { path: file, type, name: path.basename(file), size: 1872 } }], true);
    await page.locator('.pane-list > [data-key="R/made/0"]').waitFor({ timeout: 3000 });
    assert.equal(await page.locator(".pane-working").count(), idle ? 0 : 1);
    await page.evaluate(() => { const l = document.querySelector(".pane-list")!; l.scrollTop = l.scrollHeight; });
    await awhile(100);
    await page.locator('.pane-list > [data-key="R"] code').click();
  };
  // (its row's top from the list's, how far its buttons' end is under the list's, and how far the list is from its end)
  const at = () => page.evaluate(() => {
    const l = document.querySelector<HTMLElement>(".pane-list")!, list = l.getBoundingClientRect(), row = l.querySelector('[data-key="R/made/0"]')!;
    return { top: Math.round(row.getBoundingClientRect().top - list.top), under: Math.round(row.querySelector(".pane-made-tools")!.getBoundingClientRect().bottom - list.top - l.clientHeight),
             below: Math.round(l.scrollHeight - l.scrollTop - l.clientHeight), latest: document.querySelector(".pane-below")?.textContent ?? "" };
  });
  const text = () => page.locator('.pane-list > [data-key="R/made/0"] .pane-made-text');

  for (const [chat, w, h] of [["Claude's at work", 380, 760], ["Claude's, idle", 1000, 900], ["another agent's at work", 1000, 860], ["another agent's, idle", 380, 760]] as const)
    test(`${chat}, ${w} px: a document's start is in view and stays there till you scroll`, skip, async () => {
      for (const meanwhile of [0, 1]) {
        await open(chat, design, "plan", w, h);
        for (let i = 0; i < meanwhile; i++) await add([reply(`M${i}`, "Next, the parser's tests.\n\nThat takes a moment.")]);
        await text().waitFor({ timeout: 3000 });
        await awhile(200);
        assert.equal((await at()).top, 8, `${meanwhile} replies as it's read`);
        for (let i = 0; i < 3; i++) await come(`N${i}`, "The tests pass.");
        const now = await at();
        assert.equal(now.top, 8, "three replies later");
        assert.match(now.latest, /^↓ [34] new$/);   // (the one that came as it was read showed, or was below by then)
      }
      // (you read on in the document, the list where it is: it stays as a reply comes and as the reply box grows)
      const [x, y] = await text().evaluate((e) => { const r = e.getBoundingClientRect(); return [r.left + 60, r.top + 30]; });
      await page.mouse.move(x, y);
      await page.mouse.wheel(0, 200);
      assert.ok(await until(() => text().evaluate((e) => e.scrollTop > 150), 3000), "the document scrolled");
      await come("O0", "And the last ones.");
      await page.locator("textarea.pane-reply").first().fill("one\ntwo\nthree\nfour\nfive\nsix");
      await awhile(200);
      await come("O1", "All of them.");
      assert.equal((await at()).top, 8, "read on");
      // (you scroll the list: what comes after moves nothing)
      await page.locator('.pane-list > [data-key="R/made/0"] .pane-made-head').hover();
      await page.mouse.wheel(0, 60);
      assert.ok(await until(async () => (await at()).top === 8 - 60, 3000), `${(await at()).top}`);
      await come("P0", "One more.");
      assert.equal((await at()).top, 8 - 60, "scrolled");
      // (↓ Latest: at the end, and following it)
      await page.locator(".pane-below").click();
      await come("P1", "Done.");
      assert.ok((await at()).below <= 1, `${(await at()).below} px from the end`);
    });

  // (a reply that streams in: pushes a few ms apart, as the core sends them)
  for (const how of ["the wheel", "the scroll bar", "the keyboard"])
    test(`while a reply streams in, the document stays there; ${how} moves the list, and it stays where you leave it`, skip, async () => {
      await open("another agent's at work", design, "plan", 1000, 700);
      await text().waitFor({ timeout: 3000 });
      await page.evaluate(() => {
        const w = window as unknown as { told: { conversation: { answer: { items: object[] } } }; streams: number }, c = w.told.conversation;
        let n = 0;
        w.streams = window.setInterval(() => {
          const said = { kind: "claude", key: "S", text: "And so on. ".repeat(++n), at: Date.now() };
          window.postMessage({ ...c, answer: { ...c.answer, items: [...c.answer.items.slice(0, 22), said], stamp: String(n) } }, "*");
        }, 16);
      });
      await page.locator('.pane-list > [data-key="S"]').waitFor({ timeout: 3000 });
      await awhile(400);
      assert.equal((await at()).top, 8, "as it streams");
      const top = () => page.evaluate(() => document.querySelector(".pane-list")!.scrollTop);
      const was = await top();
      if (how === "the wheel") {
        await page.locator('.pane-list > [data-key="R/made/0"] .pane-made-head').hover();
        await page.mouse.wheel(0, -300);
      } else if (how === "the keyboard") {
        await page.evaluate(() => { const l = document.querySelector<HTMLElement>(".pane-list")!; l.tabIndex = -1; l.focus({ preventScroll: true }); });
        await page.keyboard.press("ArrowUp");
      } else {
        const bar = await page.evaluate(() => {
          const l = document.querySelector<HTMLElement>(".pane-list")!, r = l.getBoundingClientRect(), of = l.clientHeight / l.scrollHeight;
          return { x: r.right - (l.offsetWidth - l.clientWidth) / 2, y: r.top + (l.scrollTop + l.clientHeight / 2) * of };
        });
        await page.mouse.move(bar.x, bar.y);
        await page.mouse.down();
        for (let i = 1; i <= 8; i++) {
          await page.mouse.move(bar.x, bar.y - i * 12);
          await awhile(30);
        }
        await page.mouse.up();
      }
      const least = how === "the keyboard" ? 20 : 200;
      assert.ok(await until(async () => (await top()) < was - least, 2000), `moved from ${was} to ${await top()}`);
      await awhile(200);
      const left = await top();
      await awhile(500);
      assert.equal(await top(), left, "where you left it");
      await page.evaluate(() => clearInterval((window as unknown as { streams: number }).streams));
    });

  test("a page's buttons, all there is to see of it, are in view, and it stays as replies come; folded, or with a message of yours, the list is at its end again", skip, async () => {
    const nine = async () => {
      for (let i = 0; i < 9; i++) await add([reply(`N${i}`, "The tests pass.\n\nAll of them.\n\nThe page too.")]);
      await come("N9", "Done.");
    };
    for (const [chat, w, h] of [["Claude's at work", 1000, 680], ["Claude's, idle", 380, 760]] as const) {
      await open(chat, weeks, "page", w, h);
      await awhile(200);
      assert.ok((await at()).under <= 0, `${chat}, ${w} px: ${(await at()).under} px under the list's end`);
      await nine();
      assert.equal((await at()).top, 8, `${chat}, ${w} px: ten replies later`);
      assert.match((await at()).latest, /^↓ \d+ new$/);
    }
    await page.locator("textarea.pane-reply").first().fill("Thanks");
    await page.keyboard.press("Enter");
    const atEnd = () => page.evaluate(() => { const l = document.querySelector(".pane-list")!; return l.scrollHeight - l.scrollTop - l.clientHeight <= 1; });
    assert.ok(await until(atEnd, 3000), "at your message");
    await open("Claude's at work", weeks, "page", 380, 760);
    await page.locator('.pane-list > [data-key="R/made/0"] .pane-made-line').click();
    await page.locator('.pane-list > [data-key="R/made/0"] .pane-made-shown').waitFor({ state: "detached", timeout: 3000 });
    await nine();
    assert.ok(await atEnd(), "folded: following the end");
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
        // (the list at rest first: just after the page is drawn its rows still settle by a pixel or so, and a drag begun
        // meanwhile at times selected nothing, about one run in two, in a full run of this file)
        let line = await firstLine(key);
        for (let i = 0; i < 20; i++) {
          await awhile(100);
          const now = await firstLine(key);
          if (now.top === line.top && now.right === line.right) break;
          line = now;
        }
        const y = (line.top + line.bottom) / 2;
        await page.mouse.move(line.left + 20, y);
        // (its own: the page may still be telling of the row that was under the pointer as the list scrolled)
        const its = async () => {
          const b = await bar();
          return !!b && Math.abs(b.bottom - line.rowTop) < 6 && Math.abs(b.right - (line.rowRight - 4)) < 1;
        };
        assert.ok(await until(its, 3000), `${key}: its tools show at its top right (${JSON.stringify(await bar())}, the message's top ${line.rowTop}, right ${line.rowRight})`);
        const b = (await bar())!;
        assert.ok(b.bottom <= line.rowTop + 0.5, `${key}: above the message (the tools' bottom ${b.bottom}, the message's top ${line.rowTop})`);
        // what's under the first line's end is its text, and a drag from there selects it
        const at = Math.min(line.right, line.rowRight) - 30;
        assert.equal(await page.evaluate((p) => !!document.elementFromPoint(p.x, p.y)?.closest(".pane-hoverbar"), { x: at, y }), false);
        await page.mouse.move(at, y);
        await page.mouse.down();
        await page.mouse.move(at - 60, y, { steps: 4 });
        await page.mouse.move(line.left + 2, y, { steps: 6 });
        assert.ok(await until(async () => (await page.locator(".pane-hoverbar").count()) === 0, 3000),
          `${key}: out of the way while a selection is dragged (selected so far: "${await page.evaluate(() => getSelection()!.toString())}")`);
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

  // (the read is the newest 120 items, steps counted: on the Chat tab, which shows none, a turn's steps take the oldest
  // messages out at the top and add nothing below, while the pointer rests on a message near the bottom)
  test("go with their message as the messages above it leave: the list stays at its end, never on empty room", skip, async () => {
    await show("theme=dark");
    const now = Date.now();
    let messages = Array.from({ length: 60 }, (_, i) => ({ kind: i % 2 ? "claude" : "you", key: `j${i}`, at: now - 3_600_000 + i * 1000,
      text: i % 2 ? `Reply ${i}: the parser reads each date's week again and checks it.\n\n- one\n- two` : `Message ${i}: look at the weeks once more.` }));
    const steps: Record<string, unknown>[] = [];
    const read = (items: unknown[]) => page.evaluate((its) => window.postMessage({ type: "conversation", answer: { ok: true, items: its, more: true, stamp: `j${its.length}-${Math.random()}` } }, "*"), items);
    await read(messages);
    assert.ok(await until(async () => (await page.locator('.pane-list > [data-key="j59"]').count()) === 1, 5000));
    await awhile(200);
    const list = await page.evaluate(() => document.querySelector(".pane-list")!.getBoundingClientRect().toJSON());
    await page.mouse.move(list.left + 200, list.bottom - 60);
    assert.ok(await until(async () => !!(await bar()), 2000), "its tools shown");
    for (let n = 1; n <= 4; n++) {
      for (let s = 0; s < 6; s++) steps.push({ kind: "tool", key: `js${steps.length}`, name: "Bash", line: `Bash: step ${steps.length}`, status: "ok", summary: "", at: now + steps.length });
      messages = messages.slice(6);
      await read([...messages, ...steps]);
      assert.ok(await until(async () => (await page.locator('.pane-list > [data-key="j' + (6 * n - 1) + '"]').count()) === 0, 3000), `read ${n} drawn`);
      await awhile(150);
      const seen = await page.evaluate(() => {
        const el = document.querySelector<HTMLElement>(".pane-list")!, v = el.getBoundingClientRect();
        const rows = [...el.querySelectorAll<HTMLElement>(":scope > .pane-you[data-key], :scope > .pane-claude[data-key]")];
        const working = el.querySelector(".pane-working")!.getBoundingClientRect();
        const b = el.querySelector(".pane-hoverbar")?.getBoundingClientRect();
        return { inView: rows.filter((r) => { const x = r.getBoundingClientRect(); return x.bottom > v.top && x.top < v.bottom; }).length,
                 working: working.top >= v.top && working.bottom <= v.bottom, past: el.scrollHeight - (working.bottom - v.top + el.scrollTop),
                 onItsMessage: !b || rows.some((r) => Math.abs(b.bottom - r.getBoundingClientRect().top) < 6) };
      });
      assert.ok(seen.inView > 0 && seen.working, `read ${n}: messages and the working line in view (${JSON.stringify(seen)})`);
      assert.ok(seen.past < 20, `read ${n}: the list ends where its content does, ${seen.past} px past the working line`);
      assert.ok(seen.onItsMessage, `read ${n}: the tools on their message's top`);
    }
  });
});

// A chat in a colour (Black shows gray): the page framed in it, round the whole page, over the page, so nothing moves; the
// bar's buttons sit as far in as the frame reaches, or further, so their focus ring and hover ground show whole
describe("A chat's colour round its page", () => {
  test("leaves the bar's buttons clear of its frame", skip, async () => {
    for (const [theme, colour, value] of [["dark", "red", "rgb(229, 83, 75)"], ["light", "black", "rgb(139, 145, 154)"]] as const) {
      await show(`theme=${theme}&color=${colour}`);
      const { shadow, widest, right, top } = await page.evaluate(() => {
        const view = document.querySelector(".chat-view")!.getBoundingClientRect();
        const shadow = getComputedStyle(document.querySelector(".chat-view > .chat-frame-edge")!).boxShadow;
        const last = [...document.querySelectorAll(".chat-view > .chat-bar button")].at(-1)!.getBoundingClientRect();
        return { shadow, widest: Math.max(...[...shadow.matchAll(/([\d.]+)px inset/g)].map((m) => Number(m[1]))), right: view.right - last.right,
                 top: Math.round(last.top - view.top) };
      });
      assert.equal(shadow, `${value} 0px 0px 0px 3px inset`, `${theme}, ${colour}`);
      assert.ok(right >= widest && top >= widest, `${theme}, ${colour}: the last button ${right} px from the right, ${top} from the top`);
    }
  });
});

describe("a chat's workflows", () => {
  // (each figure's right edge; the first line's parts that show, in order)
  const rights = () => page.evaluate(() => [".wf-figures", ".wf-phase-count", ".wf-tree .agent-status"]
    .flatMap((s) => [...document.querySelectorAll(s)].map((e) => Math.round(e.getBoundingClientRect().right))));
  const firstLine = () => page.evaluate(() => [...document.querySelector(".wf-line")!.children]
    .filter((e) => getComputedStyle(e).display !== "none" && e.textContent).map((e) => (e as HTMLElement).innerText.trim()));

  test("a line each, as Claude Code's own: its count, time and tokens; a click unfolds its phases, the one it's on with its agents", skip, async () => {
    await show("theme=dark&wf=all");
    assert.equal(await page.locator(".pane-workflows > .wf-run > .wf-line").count(), 2, "the one at work and the one that just ended");
    assert.deepEqual(await firstLine(), ["week-53-sweep", "Review", "· 2/3", "1h 17m · 911.5k tokens"]);
    assert.equal(await page.locator(".wf-tree").count(), 0, "folded: nothing more is drawn");
    await page.locator(".wf-line").first().click();
    assert.equal(await page.locator(".wf-tree .wf-phase").count(), 3);
    assert.equal(await page.locator(".wf-tree .agent").count(), 1, "the phase it's on shows its agent; the one done folds them up");
    await page.locator(".wfp-done .wf-phase-line").click();
    assert.equal(await page.locator(".wf-tree .agent").count(), 3, "till it's clicked");
    const edges = await rights();
    assert.equal(new Set(edges).size, 1, `one figures column: ${edges}`);
    // the two that ended long ago, under one line
    await page.locator(".wf-earlier").click();
    assert.equal(await page.locator(".wf-line").count(), 4);
  });

  test("narrow: the bar and the tokens give way first, its count stays, nothing runs out of its line", skip, async () => {
    await show("theme=light&wf=open", 400);
    assert.deepEqual(await firstLine(), ["week-53-sweep", "Review", "· 2/3", "1h 17m"]);
    assert.ok(await until(async () => (await page.locator(".wf-tree").count()) === 1, 3000));
    const over = await page.evaluate(() => [...document.querySelectorAll(".wf-line, .wf-phase-line")].map((e) => e.scrollWidth - e.clientWidth));
    assert.ok(over.every((n) => n <= 0), `${over}`);
    const edges = await rights();
    assert.equal(new Set(edges).size, 1, `one figures column: ${edges}`);
  });
});

describe("the strip under a chat's header", () => {
  // (its lines in the page's order)
  const lines = () => page.evaluate(() => [...document.querySelectorAll(".pane-tasks, .pane-workflows")]
    .map((e) => (e.classList.contains("pane-agents") ? "agents" : e.classList.contains("pane-workflows") ? "workflows" : "tasks")));
  const agentsLine = ".pane-agents > .pane-tasks-line";

  // One line under another (the tasks' and the agents' progress bars): 4 px apart, not the view's 8 px between its
  // parts and more (to the pixel: the runner's fonts put a line's box at fractions of one, 3.9 there)
  test("its lines sit closer to each other than the view's parts, still apart", skip, async () => {
    await show("theme=dark&tasks=1&agents=1&wf=1");
    const gaps = await page.evaluate(() => {
      const strip = [...document.querySelectorAll(".pane-tasks, .pane-workflows")].map((e) => e.getBoundingClientRect());
      const head = document.querySelector(".pane-folder")!.getBoundingClientRect();
      return { lines: strip.slice(1).map((r, i) => Math.round(r.top - strip[i].bottom)), head: Math.round(strip[0].top - head.bottom) };
    });
    assert.deepEqual(gaps.lines, [4, 4], "tasks → workflows → agents");
    assert.equal(gaps.head, 10, "under the header as before");
  });

  test("its tasks, its workflows, then its subagents, each a line of its own when it has them", skip, async () => {
    for (const [query, want] of [["tasks=1&agents=1&wf=1", ["tasks", "workflows", "agents"]], ["tasks=1&agents=1", ["tasks", "agents"]],
      ["agents=1&wf=1", ["workflows", "agents"]], ["tasks=1&wf=1", ["tasks", "workflows"]], ["agents=1", ["agents"]]] as const) {
      await show(`theme=dark&${query}`);
      assert.deepEqual(await lines(), want, query);
    }
  });

  test("the subagents' line counts them beside a task list, one row high, and unfolds them (no tag in the header: the line says it)", skip, async () => {
    await show("theme=dark&tasks=1&agents=1&wf=1");
    assert.equal(await page.locator(".pane-tasks:not(.pane-agents) .pane-tasks-now").innerText(), "2/4 · Running the parser tests");
    assert.equal(await page.locator(".pane-agents .pane-tasks-now").innerText(), "Subagents 2/4 · 2 running");
    assert.equal(await page.locator(".pane-tasks-sub").count(), 0, "no heading");
    assert.equal(await page.locator(".agents").count(), 0, "folded: no tree is made");
    // (one row high, as the tasks' line; its fold arrow where a workflow's is: to a tenth of a pixel, past layout's rounding)
    const geometry = () => page.evaluate(() => {
      const box = (sel: string) => {
        const r = document.querySelector(sel)!.getBoundingClientRect();
        return { height: Math.round(r.height * 10) / 10, left: Math.round(r.left * 10) / 10 };
      };
      return { heights: [box(".pane-tasks:not(.pane-agents) > .pane-tasks-line").height, box(".pane-agents > .pane-tasks-line").height],
               arrows: [box(".pane-agents > .pane-tasks-line .chevron").left, box(".wf-line .chevron").left] };
    });
    const folded = await geometry();
    assert.equal(folded.heights[0], folded.heights[1], `${folded.heights}`);
    assert.equal(folded.arrows[0], folded.arrows[1], `${folded.arrows}`);
    // no Agents tag in the header; the line's tooltip says how many did what
    assert.equal(await page.locator(".pane-folder .tag", { hasText: /^Agents/ }).count(), 0, "no Agents tag in the header");
    assert.match((await page.locator(agentsLine).getAttribute("title")) ?? "", /^Subagents: 2 done, 2 running, 0 stopped\n/);
    // the line unfolds them, and only them; again: folds them
    await page.locator(agentsLine).click();
    await page.locator(".pane-agents .pane-tasks-list .agents").waitFor({ timeout: 3000 });
    assert.equal(await page.locator(agentsLine).getAttribute("aria-expanded"), "true");
    assert.equal(await page.locator(".pane-agents .agent").first().getAttribute("class"), "agent ag-running", "the running ones first");
    assert.equal(await page.locator(".pane-tasks-items").count(), 0, "the tasks stay folded");
    // (its tree in as far as an unfolded workflow's)
    await page.locator(".wf-line").first().click();
    await page.locator(".wf-run .pane-tasks-list").waitFor({ timeout: 3000 });
    const lefts = await page.evaluate(() => [".wf-run .pane-tasks-list", ".pane-agents .pane-tasks-list"]
      .map((s) => document.querySelector(s)!.getBoundingClientRect().left));
    assert.equal(lefts[0], lefts[1], `${lefts}`);
    await page.locator(agentsLine).click();
    assert.ok(await until(async () => (await page.locator(".pane-agents .agents").count()) === 0, 3000), "folded again");
    assert.equal(await page.locator(agentsLine).getAttribute("aria-expanded"), "false");
  });

  test("its subagents: the newest first, the running ones before; past the 5 newest, Show N Earlier Subagents", skip, async () => {
    await show("theme=dark&agents=many");
    await page.locator(agentsLine).click();
    await page.locator(".pane-agents .agents").waitFor({ timeout: 3000 });
    const descs = () => page.locator(".pane-agents .agent-desc").allInnerTexts();
    const first = await descs();
    assert.deepEqual(first.slice(0, 5), ["Check the other date helpers", "Read the calendar module", "Look for week tests", "Find where weeks are computed",
      "Check module-14"]);
    // (the 5 newest of the chat's own: the running one, with the one it started, and 4 that ended; nothing more is made)
    assert.equal(first.length, 2 + 4);
    const more = page.locator(".pane-agents .agents-earlier");
    assert.equal(await more.innerText(), "Show 12 Earlier Subagents");
    await more.click();
    assert.ok(await until(async () => (await descs()).length === 6 + 13, 3000), "the 12 earlier ones, one with the one it started");
    assert.deepEqual((await descs()).slice(6), ["Check module-12", "Check module-11", "Check module-10", "Check module-9", "Check module-8",
      "Check module-7", "Check module-6", "Read module-6's tests", "Check module-5", "Check module-4", "Check module-3", "Check module-2", "Check module-1"]);
    assert.equal(await more.innerText(), "12 earlier subagents");   // (over them, as a group of their own)
    assert.ok(await page.evaluate(() => {
      const [line, under] = [".pane-agents .agents-earlier-line", ".pane-agents .agents-earlier-line + .agent"].map((s) => document.querySelector(s)!);
      return under.getBoundingClientRect().left === line.getBoundingClientRect().left && parseFloat(getComputedStyle(under).paddingLeft) > parseFloat(getComputedStyle(line).paddingLeft);
    }), "the earlier ones indented under their line");
    await more.click();
    assert.ok(await until(async () => (await descs()).length === 6, 3000), "folded up again");
  });

  test("its lines start their words in one column, wide and narrow (where their bars give way together)", skip, async () => {
    for (const width of [720, 400]) {
      await show("theme=light&tasks=1&agents=1&wf=1", width);
      const starts = await page.evaluate(() => [".pane-tasks:not(.pane-agents) .pane-tasks-now", ".wf-line .wf-dot", ".pane-agents .pane-tasks-now"]
        .map((s) => Math.round(document.querySelector(s)!.getBoundingClientRect().left)));
      assert.equal(new Set(starts).size, 1, `${width} px: ${starts}`);
      const over = await page.evaluate(() => [...document.querySelectorAll(".pane-tasks-line, .wf-line")].map((e) => e.scrollWidth - e.clientWidth));
      assert.ok(over.every((n) => n <= 0), `${width} px: ${over}`);
    }
  });
});

describe("a short window", () => {
  // (which of these can be pressed: in sight as the page is drawn, or once scrolled to; to half a pixel, as it opens with a slight zoom)
  const reach = (scroll: boolean) => page.evaluate((scrolled) => [...document.querySelectorAll<HTMLElement>(".ask-buttons .btn, .pane-buttons .btn:last-of-type")].filter((b) => {
    if (scrolled) b.scrollIntoView({ block: "nearest" });
    const r = b.getBoundingClientRect(), hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    return r.left >= -0.5 && r.right <= innerWidth + 0.5 && r.top >= -0.5 && r.bottom <= innerHeight + 0.5 && !!hit && (b === hit || b.contains(hit) || hit.contains(b));
  }).map((b) => b.textContent!.trim()), scroll);
  const all = ["Allow Once", "Always Allow", "Deny…", "Send"];

  test("what's unfolded under the header never takes a prompt's answers or Send out of reach", skip, async () => {
    await show("theme=dark&tasks=open&agents=open&ask=hook", 440, 700, ".ask-buttons");
    assert.deepEqual(await reach(false), all, "in sight");
    for (const [w, h] of [[440, 500], [300, 420], [280, 240]]) {
      await show("theme=dark&tasks=open&agents=open&ask=hook", w, h, ".ask-buttons");
      assert.deepEqual(await reach(true), all, `${w} × ${h}`);
    }
  });
});

describe("the prompt's box", () => {
  // (its height, the conversation's and the view's; the conversation's distance from its end; whether each of its
  // buttons is in sight; whether it says there's more below)
  const sizes = () => page.evaluate(() => {
    const at = (q: string) => document.querySelector(q)!.getBoundingClientRect(), l = document.querySelector(".pane-list")!, box = document.querySelector(".ask-box")!, view = at(".chat-view");
    return { box: Math.round(at(".ask-hold").height), list: Math.round(at(".pane-list").height), view: view.height, end: Math.round(l.scrollHeight - l.scrollTop - l.clientHeight), top: l.scrollTop,
             more: document.querySelector<HTMLElement>(".ask-cut")!.offsetHeight > 0, cut: box.scrollHeight > box.clientHeight + 1,
             buttons: [...document.querySelectorAll(".ask-buttons .btn")].map((b) => {
               const r = b.getBoundingClientRect(), hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
               return r.bottom <= Math.min(at(".ask-hold").bottom, view.bottom) && !!hit && b.contains(hit);
             }) };
  });
  const listen = () => page.evaluate(() => {
    const posts: unknown[] = ((window as unknown as { posts: unknown[] }).posts = []);
    addEventListener("harness-post", (e) => posts.push((e as CustomEvent).detail));
  });
  const kept = () => page.evaluate(() => (window as unknown as { posts: { type: string; height?: number }[] }).posts.filter((p) => p.type === "askHeight").map((p) => p.height));
  const ask = (command: string) => page.evaluate((c) => {
    const { chat } = (window as unknown as { told: { chat: { chat: { permission: object } } } }).told.chat;
    window.postMessage({ type: "chat", chat: { ...chat, permission: { ...chat.permission, tool: "Bash", command: c, line: c, file: "", diff: [], request: c, key: c } } }, "*");
  }, command);
  const edge = async () => {
    const b = (await page.locator(".ask-grip").boundingBox())!;
    return { x: b.x + b.width / 2, y: b.y + b.height / 2 };
  };

  test("a long command leaves the conversation about a third of the view, its buttons in sight; it says there's more till its end", skip, async () => {
    // (the last one as low as a tile: about four lines)
    for (const [query, width, height, least] of [["ask=hook", 760, 900, 270], ["agent=acp:gemini&tasks=open", 760, 900, 270], ["ask=hook&tasks=open", 380, 900, 180], ["agent=acp:gemini", 380, 900, 180],
                                                 ["ask=hook&tasks=open&agents=0", 520, 560, 85]] as const) {
      await show(`theme=dark&words=long&long=20&${query}`, width, height, ".ask-hold");
      await awhile(200);
      const now = await sizes(), what = `${query}, ${width} px: ${JSON.stringify(now)}`;
      assert.ok(now.list >= least, what);
      assert.ok(now.buttons.length >= 3 && now.buttons.every(Boolean), what);
      assert.deepEqual([now.more, now.cut], [true, true], what);
      assert.ok(now.end <= 1, what);
    }
    await page.locator(".ask-box").evaluate((b) => { b.scrollTop = b.scrollHeight; });
    assert.ok(await until(async () => !(await sizes()).more, 2000), "at its end: nothing more");
    assert.ok((await sizes()).buttons.every(Boolean));
    // a short one is whole, and says nothing
    await show("theme=dark&agent=acp:gemini&long=20", 380, 900, ".ask-hold");
    await awhile(200);
    const short = await sizes();
    assert.deepEqual([short.more, short.cut], [false, false], JSON.stringify(short));
  });

  test("a plan's as short as it gets still shows a few of the plan's lines, over its buttons", skip, async () => {
    // (its lines in sight over what says there's more)
    const lines = () => page.evaluate(() => {
      const r = document.createRange(), more = document.querySelector(".ask-cut")!.getBoundingClientRect(), top = document.querySelector(".ask-box")!.getBoundingClientRect().top;
      r.selectNodeContents(document.querySelector(".ask-plan")!);
      return new Set([...r.getClientRects()].filter((l) => l.height && l.top > top && l.top + l.height / 2 < more.bottom - 22).map((l) => Math.round(l.bottom / 8))).size;
    });
    for (const [query, width, height] of [["agent=acp:gemini", 420, 640], ["agent=acp:gemini", 760, 900], ["agent=acp:gemini", 520, 480]] as const) {
      await show(`theme=dark&long=20&ask=plan&${query}`, width, height, ".ask-hold");
      await awhile(200);
      const at = await edge();
      await page.mouse.move(at.x, at.y);
      await page.mouse.down();
      await page.mouse.move(at.x, at.y + 200, { steps: 4 });
      await page.mouse.move(at.x, at.y + 500, { steps: 4 });
      await page.mouse.up();
      await awhile(60);
      const now = await sizes(), seen = await lines(), what = `${query}, ${width} × ${height}: ${seen} lines, ${JSON.stringify(now)}`;
      assert.ok(seen >= 2 && now.more, what);
      assert.ok(now.buttons.length >= 2 && now.buttons.every(Boolean), what);
    }
  });

  test("its upper edge: a drag makes it shorter or taller, the conversation at its end or where you read; the keys and a double-click too; kept for the next prompt", skip, async () => {
    await show("theme=dark&ask=hook&long=30", 760, 900, ".ask-hold");
    const lines = (n: number) => Array.from({ length: n }, (_, i) => `echo ${i}`).join("\n");
    await ask(lines(60));
    await page.locator(".ask-command", { hasText: "echo 59" }).waitFor({ timeout: 3000 });
    await awhile(200);
    await listen();
    const grip = page.locator(".ask-grip"), auto = await sizes();
    assert.deepEqual([await grip.getAttribute("role"), await grip.getAttribute("aria-label"), Number(await grip.getAttribute("aria-valuenow"))], ["separator", "Resize the prompt", auto.box]);
    const drag = async (by: number, through?: () => Promise<void>) => {
      const at = await edge();
      await page.mouse.move(at.x, at.y);
      await page.mouse.down();
      for (let i = 1; i <= 8; i++) {
        await page.mouse.move(at.x, at.y + (by * i) / 8);
        await through?.();
      }
      await page.mouse.up();
      await awhile(60);
    };
    await drag(80, async () => assert.deepEqual([(await sizes()).end <= 1, await kept()], [true, []], "at its end all the way, kept only once you let go"));
    let now = await sizes();
    assert.deepEqual([now.box, now.list], [auto.box - 80, auto.list + 80]);
    assert.deepEqual(await kept(), [auto.box - 80]);
    // no shorter than its title, a line and its buttons, no taller than leaves three lines of the conversation
    await drag(600);
    now = await sizes();
    assert.ok(now.box >= 90 && now.box < 150 && now.buttons.every(Boolean) && now.more, JSON.stringify(now));
    assert.equal(Number(await grip.getAttribute("aria-valuemin")), now.box);
    await drag(-800);
    now = await sizes();
    assert.ok(now.list >= 60 && now.list < 100 && now.buttons.every(Boolean) && now.end <= 1, JSON.stringify(now));
    // the keyboard
    await grip.focus();
    await page.keyboard.press("ArrowDown");
    assert.equal((await sizes()).box, now.box - 16);
    await page.keyboard.press("Shift+ArrowDown");
    assert.equal((await sizes()).box, now.box - 80);
    await page.keyboard.press("ArrowUp");
    assert.equal((await sizes()).box, now.box - 64);
    assert.deepEqual((await kept()).slice(-3), [now.box - 16, now.box - 80, now.box - 64]);
    await page.keyboard.press("Home");
    assert.deepEqual([(await sizes()).box, (await kept()).at(-1)], [auto.box, 0], "Home: its automatic height");
    // where you read stays under your eyes
    await page.evaluate(() => { const l = document.querySelector(".pane-list")!; l.scrollTop = 400; });
    await awhile(100);
    await drag(100, async () => assert.equal((await sizes()).top, 400));
    // the next prompt takes at most that much; a short one no more than it needs
    // (from its top, wherever the one before was scrolled to)
    await page.locator(".ask-box").evaluate((b) => { b.scrollTop = b.scrollHeight; });
    await ask(lines(40));
    await page.locator(".ask-command", { hasText: /echo 39$/ }).waitFor({ timeout: 3000 });
    assert.equal(await page.locator(".ask-box").evaluate((b) => b.scrollTop), 0);
    assert.equal((await sizes()).box, auto.box - 100);
    await ask("npm test");
    await page.locator(".ask-command", { hasText: "npm test" }).waitFor({ timeout: 3000 });
    await awhile(60);
    now = await sizes();
    assert.ok(now.box < auto.box - 100 && !now.cut && now.top === 400, JSON.stringify(now));
    // nothing taller to make it: a drag keeps nothing
    const before = (await kept()).length;
    await drag(-60);
    assert.deepEqual([(await sizes()).box, (await kept()).length], [now.box, before]);
    const at = await edge();
    await page.mouse.dblclick(at.x, at.y);
    assert.equal((await kept()).at(-1), 0);
    // as kept, in a chat opened next; as another chat's box is made now
    await show("theme=dark&agent=acp:gemini&words=long&long=20&askh=180", 760, 900, ".ask-hold");
    await awhile(200);
    assert.equal((await sizes()).box, 180);
    await page.evaluate(() => window.postMessage({ type: "askHeight", height: 240 }, "*"));
    assert.ok(await until(async () => (await sizes()).box === 240, 2000));
    // (the keyboard on its edge: Enter allows nothing. Its prompt gone while you drag: the pointer is the page's again)
    await listen();
    await page.locator(".ask-grip").focus();
    await page.keyboard.press("Enter");
    const at2 = await edge();
    await page.mouse.move(at2.x, at2.y);
    await page.mouse.down();
    await page.mouse.move(at2.x, at2.y + 30);
    const dragged = () => page.evaluate(() => document.documentElement.classList.contains("td-ask-resizing"));
    assert.equal(await dragged(), true);
    await page.evaluate(() => {
      const { chat } = (window as unknown as { told: { chat: { chat: object } } }).told.chat;
      window.postMessage({ type: "chat", chat: { ...chat, state: "working", atWork: true, permission: null } }, "*");
    });
    await page.locator(".ask-hold").waitFor({ state: "detached", timeout: 3000 });
    assert.equal(await dragged(), false);
    await page.mouse.up();
    assert.equal(await page.evaluate(() => (window as unknown as { posts: { type: string }[] }).posts.filter((p) => p.type === "answer").length), 0);
  });
});

describe("an agent's own chat", () => {
  // (what the page asked the core for)
  const listen = () => page.evaluate(() => {
    (window as unknown as { posts: unknown[] }).posts = [];
    addEventListener("harness-post", (e) => (window as unknown as { posts: unknown[] }).posts.push((e as CustomEvent).detail));
  });
  const posted = (type: string) => page.evaluate((t) => (window as unknown as { posts: { type: string }[] }).posts.filter((p) => p.type === t), type);
  const texts = (selector: string) => page.locator(selector).evaluateAll((all) => all.map((e) => (e as HTMLElement).innerText.trim()));

  test("Open Its Chat on an unfolded agent: its panel in the side questions' place, live, with its box; × brings them back", skip, async () => {
    await show("theme=dark&agents=open&sides=1&side=open");
    await listen();
    await page.locator(".pane-side-item").first().waitFor();
    // (?agents=open: its subagents unfolded, the running one's details too: Open Its Chat, and no Markdown link there)
    const open = page.locator(".agent-detail .peek-actions button");
    await open.first().waitFor();
    assert.deepEqual(await texts(".agent-detail .peek-actions button"), ["Open Its Chat"]);
    await open.first().click();
    await page.locator(".pane-agent .pane-agent-list [data-key]").first().waitFor();
    assert.equal(await page.locator(".pane-side").count(), 1, "in the side questions' place, not beside them");
    assert.equal(await page.locator(".pane-agent.beside").count(), 1, "beside the chat at 720 px");
    assert.deepEqual(await posted("agentOpen"), [{ type: "agentOpen", agentId: "a2" }]);
    assert.equal(await page.locator(".pane-agent-title").innerText(), "Check the other date helpers");
    assert.deepEqual(await texts(".pane-agent-type"), ["general-purpose", "Sonnet 5.5"], "what it is: its type, its model");
    assert.equal(await page.locator(".pane-agent-type").first().getAttribute("title"), "general-purpose · Sonnet 5.5");
    assert.match(await page.locator(".pane-agent-when").innerText(), /^Running · \dm$/);
    // (beside the chat at 720 px: its name on two lines, what it is on a line of its own, neither cut;
    // its model on the next line where a wider font leaves it no room beside its type, not cut either)
    const cut = await page.evaluate(() => [".pane-agent-title", ".pane-agent-type"].flatMap((s) => [...document.querySelectorAll(s)].map((e) =>
      [e.scrollWidth - e.clientWidth, e.scrollHeight - e.clientHeight])));
    assert.deepEqual(cut, [[0, 0], [0, 0], [0, 0]], "its name and what it is, whole");
    const [when, type] = await Promise.all([".pane-agent-when", ".pane-agent-type"].map((s) => page.locator(s).first().boundingBox()));
    assert.ok(type!.y >= when!.y + when!.height - 1, "what it is under how it does");
    // its own rows (the chat's ItemRow), its task and the main chat's words labelled
    assert.deepEqual(await page.locator(".pane-agent-list > [data-key]").evaluateAll((all) => all.map((e) => e.getAttribute("data-key"))),
                     ["a2-task", "a2-c1", "a2-t1", "a2-t2", "a2-c2", "a2-m1", "a2-t3"]);
    assert.deepEqual(await texts(".pane-agent-label"), ["Its task", "From the main chat"]);
    // its box: your words to the main chat, to pass on; the box empties once they went
    const box = page.locator(".pane-agent textarea");
    assert.equal(await box.getAttribute("placeholder"), "Ask the main chat to pass this on…");
    assert.match(await page.locator(".pane-agent-foot").innerText(), /passes your words on with SendMessage/);
    await box.fill("Skip the calendar module, it's being rewritten.");
    await box.press("Enter");
    assert.deepEqual(await posted("agentRelay"), [{ type: "agentRelay", agentId: "a2", text: "Skip the calendar module, it's being rewritten.", id: 1 }]);
    assert.ok(await until(async () => (await box.inputValue()) === "", 3000), "the box empties once they went");
    // its whole run as Markdown, from its head
    await page.locator('.pane-agent-head [aria-label="Open as Markdown"]').click();
    assert.deepEqual(await posted("openAgentRun"), [{ type: "openAgentRun", agentId: "a2" }]);
    // × : the side questions as they were
    await page.locator('.pane-agent-head [aria-label="Close Its Chat"]').click();
    assert.equal(await page.locator(".pane-agent").count(), 0);
    assert.ok((await page.locator(".pane-side .pane-side-item").count()) > 0, "the side questions are back");
    assert.equal((await posted("agentClose")).length, 1);
  });

  // Open Its Chat on an agent's own line, without unfolding it: every agent's line has it, before its fold arrow
  test("Open Its Chat on an agent's line: its panel at once, the agent left folded, before its fold arrow", skip, async () => {
    await show("theme=dark&agents=1&sides=1");
    await listen();
    await page.locator(".pane-agents > .pane-tasks-line").click();
    const line = page.locator(".pane-agents .agent").filter({ has: page.locator(".agent-desc", { hasText: "Find where weeks are computed" }) });
    await line.waitFor({ timeout: 3000 });
    assert.equal(await page.locator(".pane-agents .agent-open-chat").count(), await page.locator(".pane-agents .agent").count(), "one on each agent's line");
    // (as a row's buttons: over the first line's end, before its fold arrow, under the pointer or with the keyboard on it)
    const shown = () => line.locator(".row-actions").evaluate((e) => getComputedStyle(e).opacity);
    assert.equal(await shown(), "0");
    await line.locator(".agent-head").hover();
    assert.equal(await shown(), "1");
    const [button, arrow] = await Promise.all([".agent-open-chat", ".agent-line .icon"].map((sel) => line.locator(sel).first().boundingBox()));
    assert.ok(button!.x + button!.width <= arrow!.x + 1, `before the arrow: ${button!.x + button!.width}, ${arrow!.x}`);
    assert.ok(Math.abs((button!.y + button!.height / 2) - (arrow!.y + arrow!.height / 2)) <= 1.5, "on its first line");
    assert.equal(await line.locator(".agent-open-chat").getAttribute("aria-label"), "Open Its Chat: Find where weeks are computed");
    await line.locator(".agent-open-chat").click();
    await page.locator(".pane-agent .pane-agent-list [data-key]").first().waitFor();
    assert.equal(await page.locator(".pane-agent-title").innerText(), "Find where weeks are computed");
    assert.deepEqual(await posted("agentOpen"), [{ type: "agentOpen", agentId: "a1" }]);
    assert.equal(await line.locator(".agent-head").getAttribute("aria-expanded"), "false", "left folded");
  });

  test("a finished one, over a narrow chat: its report, and no box, the line saying why", skip, async () => {
    await show("theme=light&agents=1&agentpanel=a1", 400);
    await page.locator(".pane-agent .pane-agent-list [data-key]").first().waitFor();
    assert.equal(await page.locator(".pane-agent.over").count(), 1, "over the chat at 400 px");
    assert.deepEqual(await texts(".pane-agent-label"), ["Its task", "From the main chat", "Its report"]);
    assert.equal(await page.locator(".pane-agent textarea").count(), 0);
    assert.match(await page.locator(".pane-agent-ended").innerText(), /^It finished\. A message now would start it again as a new run/);
    const over = await page.evaluate(() => [...document.querySelectorAll(".pane-agent-head, .pane-agent-list")].map((e) => e.scrollWidth - e.clientWidth));
    assert.ok(over.every((n) => n <= 0), `nothing runs out of its width: ${over}`);
  });

  // What you typed in its box stays while it's closed, as the side questions' box keeps yours; an
  // answer about your words for one agent shows in that one's panel only, never in another's opened meanwhile
  test("its box keeps your words while it's closed; what became of one agent's words never shows in another's", skip, async () => {
    const say = (m: unknown) => page.evaluate((x) => window.postMessage(x, "*"), m);
    await show("theme=dark&agents=1&agentpanel=a2");
    const box = page.locator(".pane-agent textarea");
    await box.waitFor();
    await box.fill("Skip the calendar module");
    await page.locator('.pane-agent-head [aria-label="Close Its Chat"]').click();
    assert.equal(await page.locator(".pane-agent").count(), 0);
    await say({ type: "agentShow", agentId: "a2" });   // (Open Its Chat again)
    await box.waitFor();
    assert.equal(await box.inputValue(), "Skip the calendar module", "its words kept");
    // sent, then another agent's chat opened before the answer came: nothing of it there; back, its box empty (they went)
    await box.press("Enter");
    await say({ type: "agentShow", agentId: "a1" });
    await page.locator(".pane-agent-ended").waitFor();
    await awhile(700);
    assert.equal(await page.locator(".pane-agent .pane-info").count(), 0, "no word of a2's in a1's panel");
    await say({ type: "agentShow", agentId: "a2" });
    await box.waitFor();
    assert.equal(await box.inputValue(), "", "they went");
    // (typed on while they're on their way: only what went leaves the box)
    await box.fill("Look at calendar.ts too");
    await box.press("Enter");
    await box.pressSequentially(" and the tests");
    assert.ok(await until(async () => (await box.inputValue()) === "and the tests", 3000), await box.inputValue());
    // (a key pressed as the answer that they went comes in: it stays too)
    await page.evaluate(() => addEventListener("message", (e: MessageEvent<{ kind?: string } | null>) =>
      void (e.data?.kind === "agentRelay" && setTimeout(() => document.execCommand("insertText", false, "s")))));
    await box.press("Enter");
    await page.evaluate(() => document.execCommand("insertText", false, " and the doc"));
    assert.ok(await until(async () => /^and the docs?$/.test(await box.inputValue()), 3000), await box.inputValue());
    await awhile(100);
    assert.equal(await box.inputValue(), "and the docs");
  });
});

// A chat Find a Chat found opens with its find bar on the words: at the match in the reply they were found in (its
// key), read back to it when it's further back than what's shown; else, or when that message is gone, at the newest
// match, with nothing said about it
// Another coding agent's chat (?agent=acp:gemini: Gemini CLI's): its name and icon, its own pickers and choices, none of
// Claude Code's own parts; its words drawn as text, never as HTML
describe("another coding agent's chat", () => {
  const listen = () => page.evaluate(() => {
    (window as unknown as { posts: unknown[] }).posts = [];
    addEventListener("harness-post", (e) => (window as unknown as { posts: unknown[] }).posts.push((e as CustomEvent).detail));
  });
  const posted = (type: string) => page.evaluate((t) => (window as unknown as { posts: { type: string }[] }).posts.filter((p) => p.type === t), type);
  const texts = (selector: string) => page.locator(selector).evaluateAll((all) => all.map((e) => (e as HTMLElement).innerText.trim()));
  // (a setting's button over the reply box, by its id, and a row of its open menu)
  const setting = (id: string) => page.locator(`.pane-options .nc-chip[data-kind="${id}"]`);
  const row = (label: string) => page.locator(".pane-options .nc-menu-row", { has: page.getByText(label, { exact: true }) });
  const pickModel = async (label: string) => {
    await setting("model").click();
    await row(label).click();
  };

  test("till its chat is read, its page says and draws nothing of Claude's", skip, async () => {
    await show("theme=dark&agent=acp:gemini&unread=1", 720, 800, "textarea.pane-reply");
    assert.match(await page.locator("textarea.pane-reply").getAttribute("placeholder") ?? "", /^Reply to Gemini CLI… /);
    assert.equal(await page.locator(".chat-bar-agent").count(), 1, "an agent's icon, not Talpy's");
    const said = () => page.evaluate(() => [document.body.innerText, ...[...document.querySelectorAll("body *")]
      .flatMap((e) => ["title", "placeholder", "aria-label"].map((a) => e.getAttribute(a) ?? ""))].filter((s) => /Claude/.test(s)));
    assert.deepEqual(await said(), []);
    await page.evaluate(() => window.postMessage({ type: "key", key: "help" }, "*"));
    await page.locator(".pane-keys").waitFor();
    assert.deepEqual(await said(), [], "its keys");
  });

  test("its name, icon, pickers and choices; Enter allows once; none of Claude Code's own parts; its titles as text", skip, async () => {
    await show("theme=dark&agent=acp:gemini");
    await listen();
    await page.locator(".ask-choices button").first().waitFor({ timeout: 10000 });
    assert.equal(await page.locator(".pane-folder .tag").first().innerText(), "Gemini CLI");
    assert.match(await page.locator(".chat-bar-agent").first().getAttribute("src") ?? "", /^data:image\/svg\+xml;base64,/);
    // (its model and its mode, in that order, and its switch, each named with its value; none of Claude's lists)
    assert.deepEqual(await page.locator(".pane-options .nc-chip").evaluateAll((all) => all.map((e) => e.getAttribute("aria-label"))),
                     ["Model: Gemini 3 Pro", "Approval mode: Ask first"]);
    assert.equal(await page.locator(".pane-option-switch input[type=checkbox]").count(), 1);
    assert.equal(await page.locator(".pane-option-switch input[type=checkbox]").getAttribute("aria-label"), "Sandbox: On");
    assert.match(await setting("model").getAttribute("title") ?? "", /^Model: Gemini 3 Pro\n/);
    const shown: string[][] = [];
    for (const id of ["model", "mode"]) {
      await setting(id).click();
      shown.push(await texts(".pane-options .nc-menu-label"));
      await page.keyboard.press("Escape");
    }
    assert.deepEqual([shown, await page.locator(".pane-options .nc-menu").count()], [[["Gemini 3 Pro", "Gemini 3 Flash"], ["Ask first", "Accept edits", "Allow everything"]], 0]);
    // (its four choices in its order, its Nos asking a note first; Enter, outside the box, its first allow_once, once the
    // prompt has shown ASK_SETTLE_MS: one pressed sooner, meant for something else, answers nothing)
    assert.deepEqual(await texts(".ask-choices button"), ["Allow Once", "Always allow npm", "Reject…", "Always reject…"]);
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
    await awhile(ASK_SETTLE_MS + 200);
    await page.keyboard.press("Enter");
    assert.ok(await until(async () => (await posted("answer")).length === 1, 3000));
    const [answer] = (await posted("answer")) as unknown as { decision: string; answers: Record<string, string[]> }[];
    assert.deepEqual([answer.decision, answer.answers], ["pick", { option: ["proceed_once"] }]);
    // (none of Claude Code's own: side questions, Remote Control, its panel)
    assert.equal(await page.locator(".pane-tabs-side").count(), 0);
    // (a pick of its own goes to it)
    await pickModel("Gemini 3 Flash");
    assert.ok(await until(async () => (await posted("setOption")).length === 1, 3000));
    assert.deepEqual((await posted("setOption")).map((m) => { const o = m as unknown as { id: string; value: string; model?: boolean }; return [o.id, o.value, o.model]; }), [["model", "gemini-3-flash", true]]);
    // (a step titled with HTML: its words, no picture made of them)
    await page.locator(".pane-tabs [role=tab]", { hasText: "Steps" }).click();
    assert.ok(await until(async () => (await page.evaluate(() => document.body.textContent ?? "")).includes("<img src=x onerror=alert(1)>"), 5000));
    assert.equal(await page.locator('img[src="x"]').count(), 0);
  });

  test("Stop and Send on the message that waits, and Ctrl+Enter in the empty box: posted once for the words shown; not on a Claude chat", skip, async () => {
    const line = page.locator(".pane-queued"), send = line.getByRole("button", { name: "Stop and Send" });
    await show("theme=dark&agent=acp:gemini&ask=none&queued=1");
    await listen();
    await send.waitFor({ timeout: 10000 });
    assert.match((await send.getAttribute("title")) ?? "", /^Stops what Gemini CLI is doing and sends this now\. \(Ctrl\+Enter, in an empty box\)$/);
    const ctrlEnter = () => page.evaluate(() => window.postMessage({ type: "key", key: "sendNow" }, "*"));
    await ctrlEnter();
    assert.ok(await until(async () => (await posted("stopAndSend")).length === 1, 3000));
    assert.deepEqual((await posted("stopAndSend")).map((m) => (m as unknown as { prompt: string }).prompt), ["Then update the changelog."]);
    assert.ok(await line.getByRole("button", { name: "Stopping…" }).isDisabled());
    await ctrlEnter();
    await page.waitForTimeout(100);
    assert.deepEqual([(await posted("stopAndSend")).length, (await posted("send")).length], [1, 0]);
    await show("theme=dark&ask=none&queued=1");
    await line.waitFor({ timeout: 10000 });
    assert.equal(await send.count(), 0);
  });

  test("Since you last looked's Recap: from the chat's own messages, at once, with words in the box too: nothing sent", skip, async () => {
    await show("theme=dark&agent=acp:gemini&ask=none&away=seen");
    await listen();
    const recap = page.getByRole("button", { name: "Recap", exact: true });
    await recap.waitFor({ timeout: 10000 });
    assert.equal(await recap.getAttribute("title"), "From the chat's own messages: no agent is asked.");
    await page.locator("textarea.pane-reply").first().fill("And then");
    await recap.click();
    const lines = await page.locator(".pane-away-recap-text > div").allInnerTexts();
    assert.deepEqual(lines.map((l) => l.split(":")[0]), ["You asked", "Tasks", "Files changed", "Its last reply"]);
    assert.equal(lines[2], "Files changed: src/parse.ts, tests/parser.test.ts, docs/dates.md");
    assert.deepEqual([await recap.count(), (await posted("send")).length], [0, 0]);
  });

  test("Suggest replies: chips for the question its reply ends with, in its name, none of your usual replies; a click sends one, Alt+2 the second", skip, async () => {
    const chip = page.locator(".pane-chip");
    await show("theme=dark&agent=acp:gemini&ask=none&chips=options");
    await listen();
    await chip.first().waitFor({ timeout: 10000 });
    assert.deepEqual(await chip.allInnerTexts(), ["1 · Run the linter first", "2 · Start the rename on a branch", "3 · Leave it as it is"]);
    assert.match((await chip.nth(1).getAttribute("title")) ?? "", /^Answers Gemini CLI's question with “2\. Start the rename on a branch” \(Alt\+2\)\. Gemini CLI recommends this one\. /);
    await chip.first().click();
    assert.ok(await until(async () => (await posted("send")).length === 1, 3000));
    assert.equal(((await posted("send"))[0] as unknown as { text: string }).text, "1. Run the linter first");
  });

  test("its context: Compact Now with its own command, what to keep only where that takes words; none, its numbers alone", skip, async () => {
    const menu = page.locator(".toolbar-menu");
    await show("theme=dark&agent=acp:gemini&ask=none&context=95");
    await page.locator("span.pane-ctx-plain").first().waitFor({ timeout: 10000 });
    assert.deepEqual([await page.locator("button.pane-ctx").count(), await page.locator(".pane-ctx-near").count()], [0, 0]);
    await show("theme=dark&agent=acp:gemini&ask=none&context=95&compact=1");
    await listen();
    await page.locator(".pane-ctx-near button").click();
    await menu.waitFor({ timeout: 3000 });
    assert.equal(await menu.locator("input").count(), 0);
    assert.match(await menu.innerText(), /Compact When This Turn Ends\s+Gemini CLI sums up the chat so far to make room \(\/compact\)\.$/);
    // (at work: it goes for when its turn ends, never as an answer)
    await menu.getByRole("menuitem").click();
    assert.ok(await until(async () => (await posted("send")).length === 1, 3000));
    const [sent] = (await posted("send")) as unknown as { text: string; afterTurn: boolean }[];
    assert.deepEqual([sent.text, sent.afterTurn], ["/compact", true]);
    await show("theme=dark&agent=acp:gemini&ask=none&compact=hint");
    await listen();
    await page.locator("button.pane-ctx").click();
    await menu.locator("input").fill("the parser work");
    assert.equal(await menu.locator("input").getAttribute("placeholder"), "what the summary must keep");
    await menu.locator("input").press("Enter");
    assert.ok(await until(async () => (await posted("send")).length === 1, 3000));
    assert.equal(((await posted("send"))[0] as unknown as { text: string }).text, "/compress the parser work");
  });

  test("its reply box says its own No, the same word as its button and its note's", skip, async () => {
    await show("theme=dark&agent=acp:gemini");
    await page.locator(".ask-choices button").first().waitFor({ timeout: 10000 });
    await page.locator("textarea.pane-reply").first().fill("Run only the parser tests");
    const buttons = await texts(".pane-buttons button.btn");
    assert.deepEqual(buttons, ["Send When This Turn Ends", "Reject with This Note"]);
    assert.equal((await page.locator(".pane-hint").last().innerText()).trim(),
                 "Gemini CLI is asking for a permission: your message picks “Reject”, then goes to Gemini CLI as your next message.");
  });

  test("chats side by side, narrow: every agent's reply box stands at the same height while they work, Claude's Send When This Turn Ends its icon there", skip, async () => {
    const later = page.locator(".pane-buttons .btn", { has: page.locator(".pane-later-label") });
    const under = async (query: string, width: number) => {
      await show(`theme=dark&ask=none&${query}`, width);
      await grown();
      return page.evaluate(() => Math.round(innerHeight - document.querySelector(".pane-reply")!.getBoundingClientRect().bottom));
    };
    for (const width of [340, 460]) {
      const gemini = await under("agent=acp:gemini", width);
      for (const query of ["route=tmux", "where=background"]) {
        assert.equal(await under(query, width), gemini, `${query} at ${width} px`);
        assert.deepEqual([await later.innerText(), await later.getAttribute("aria-label")], ["", "Send When This Turn Ends"]);
        assert.match(await later.getAttribute("title") ?? "", /^Send When This Turn Ends\nKept, and sent once Claude's turn is over/);
      }
    }
    await under("route=tmux", 720);
    assert.equal((await later.innerText()).trim(), "Send When This Turn Ends");
  });

  test("an always choice longer than its button: all it lets through in words over the buttons, and in its tooltip", skip, async () => {
    await show("theme=dark&agent=acp:gemini&always=long");
    await page.locator(".ask-choices button").first().waitFor({ timeout: 10000 });
    const whole = "Yes, and don't ask again for commands that start with `npm`: from now on, without asking";
    assert.deepEqual(await texts(".ask-always"), [whole]);
    assert.equal(await page.locator('.ask-choices button[data-option="prefix"]').getAttribute("title"), whole);
  });

  test("a permission with no No of its own: Stop, its way out, stops its turn; the line under the box says it waits for you", skip, async () => {
    await show("theme=dark&agent=acp:gemini&ask=allowonly");
    await listen();
    await page.locator(".ask-choices button").first().waitFor({ timeout: 10000 });
    assert.deepEqual(await texts(".ask-choices button"), ["Allow Once", "Always allow npm", "Stop"]);
    assert.match(await page.locator(".ask-choices button", { hasText: "Stop" }).getAttribute("title") ?? "", /^Stop Gemini CLI's turn: what it asks is canceled/);
    assert.equal((await page.locator(".pane-hint").last().innerText()).trim(),
                 "Gemini CLI is waiting for your answer above. A message you send now goes once its turn ends.");
    assert.match(await page.locator("textarea.pane-reply").first().getAttribute("placeholder") ?? "", /^Reply to Gemini CLI… /);
    // (one Send: it goes once the turn ends, as a Send When This Turn Ends would)
    await page.locator("textarea.pane-reply").first().fill("Then run the linter");
    assert.deepEqual(await texts(".pane-buttons button.btn"), ["Send"]);
    assert.equal(await page.locator(".pane-buttons button.btn").getAttribute("title"), "Send (Enter): it goes once Gemini CLI's turn ends");
    await page.locator("textarea.pane-reply").first().fill("");
    // (Esc: no No to pick, so it isn't taken from what else it does)
    await page.evaluate(() => {
      (document.activeElement as HTMLElement | null)?.blur();
      addEventListener("keydown", (e) => { if (e.key === "Escape") (window as unknown as { esc: boolean }).esc = !e.defaultPrevented; });
    });
    await page.keyboard.press("Escape");
    assert.equal(await page.evaluate(() => (window as unknown as { esc?: boolean }).esc), true);
    await page.locator(".ask-choices button", { hasText: "Stop" }).click();
    assert.ok(await until(async () => (await posted("stop")).length === 1, 3000));
    assert.equal(await page.locator(".ask-choices button", { hasText: "Stopping…" }).count(), 1);
  });

  test("its prompt's Stop: Stopping… till its turn ends, then its next turn's Stop is a Stop again", skip, async () => {
    await show("theme=dark&agent=acp:gemini&ask=allowonly&restart=1");
    await listen();
    await page.locator(".ask-choices button", { hasText: "Stop" }).click();
    await page.locator(".ask-choices button", { hasText: "Stopping…" }).waitFor({ timeout: 3000 });
    // (its turn over, it works again: its working line's Stop)
    await page.locator(".pane-stop").waitFor({ timeout: 5000 });
    assert.ok(await until(async () => (await page.locator(".pane-stop").innerText()).trim() === "Stop" && await page.locator(".pane-stop").isEnabled(), 3000));
  });

  test("a setting picked: its own value once it answers, whether it took the pick as a new value or kept its own", skip, async () => {
    await show("theme=dark&agent=acp:gemini");
    const model = async () => (await setting("model").innerText()).trim();
    await pickModel("Gemini 3 Flash");
    await awhile(2500);
    assert.equal(await model(), "Gemini 3 Flash");
    await show("theme=dark&agent=acp:gemini&option=keep");
    await pickModel("Gemini 3 Flash");
    assert.ok(await until(async () => (await model()) === "Gemini 3 Pro", 4000));
  });

  // (New Chat's menu, over the reply box: its keys are its own, though the chat asks something Enter and Esc answer)
  test("a long model list: starred and used last on top, a search box, a star; its keys answer nothing the chat asks", skip, async () => {
    await show("theme=dark&agent=acp:gemini&models=long");
    await listen();
    await page.locator(".ask-choices button").first().waitFor({ timeout: 10000 });
    await awhile(ASK_SETTLE_MS + 200);
    await setting("model").focus();
    await page.keyboard.press("ArrowDown");
    const search = page.locator(".pane-options .nc-menu-search");
    assert.equal(await search.getAttribute("placeholder"), "Search 24 models");
    const box = await page.locator(".pane-options .nc-menu").boundingBox(), bar = await setting("model").boundingBox();
    assert.ok(box!.y >= 0 && box!.y + box!.height <= bar!.y, "over its button, in the window");
    await page.keyboard.type("example-7");
    assert.deepEqual(await texts(".pane-options .nc-menu-label"), ["Example 7"]);
    await page.keyboard.press("Alt+s");
    assert.ok(await until(async () => (await texts(".pane-options .nc-menu-heading")).join() === "Starred", 3000));
    await page.keyboard.press("Enter");
    assert.ok(await until(async () => (await setting("model").innerText()).trim() === "Example 7", 3000));
    await setting("model").click();
    assert.deepEqual([await texts(".pane-options .nc-menu-heading"), (await texts(".pane-options .nc-menu-label")).slice(0, 2)], [["Starred", "All models"], ["Example 7", "Gemini 3 Pro"]]);
    await page.keyboard.press("Escape");
    assert.deepEqual([await page.locator(".pane-options .nc-menu").count(), (await posted("answer")).length, (await posted("stop")).length], [0, 0, 0]);
    assert.deepEqual((await posted("starModel")).map((m) => { const o = m as unknown as { model: string; on: boolean }; return [o.model, o.on]; }), [["example-7", true]]);
  });

  // (its form as the agent asks it, chatHarness.tsx agentForm: a pattern for its branch, ^[a-z0-9/._-]+$, and at most
  // 40 characters; your answers as the core takes them, forms.ts)
  const formSend = async (words: string, n: number) => {
    await page.locator(".ask-own").first().fill(words);
    await page.locator(".ask-buttons button", { hasText: "Send Answers" }).click();
    assert.ok(await until(async () => (await posted("answer")).length === n, 3000));
    return ((await posted("answer"))[n - 1] as unknown as { answers: Record<string, string[]> }).answers;
  };
  test("its form: your words go as typed, its field's pattern never run here; words the core's own check refuses stay, with why", skip, async () => {
    await show("theme=dark&agent=acp:gemini&ask=form");
    await listen();
    // (words its pattern wouldn't match: sent as typed, and taken)
    assert.deepEqual((await formSend("Fix Week 53", 1))["Branch"], ["Fix Week 53"]);
    await awhile(800);
    assert.equal(await page.locator(".pane-info").count(), 0);
    // (words longer than it takes: the core's check says so, and they stay to change)
    const long = "fix/week-53-for-the-long-years-of-the-iso-calendar";
    assert.deepEqual((await formSend(long, 2))["Branch"], [long]);
    assert.ok(await until(async () => (await page.locator(".pane-info").count()) > 0, 3000));
    assert.equal((await page.locator(".pane-info").innerText()).trim(), "\"Branch\" takes at most 40 characters.");
    assert.equal(await page.locator(".ask-own").first().inputValue(), long);
    assert.equal(await page.locator(".ask-buttons button", { hasText: "Send Answers" }).isEnabled(), true);
    // (a required field its schema lets go empty, no minLength: emptied, it goes empty, as the core takes it)
    assert.deepEqual((await formSend("", 3))["Branch"], [""]);
  });

  test("its form: its own words for it under the title, drawn as text; Claude's questions have none", skip, async () => {
    await show("theme=dark&agent=acp:gemini&ask=form");
    await page.locator(".ask-said").waitFor({ timeout: 10000 });
    assert.deepEqual(await texts(".ask-title, .ask-said"), ["Gemini CLI asks you 2 questions:", "The fix is ready to commit. Where should it go?"]);
    await show("theme=dark&agent=acp:gemini&ask=form&said=html");
    await page.locator(".ask-said").waitFor({ timeout: 10000 });
    assert.equal(await page.locator(".ask-said").textContent(), "Pick a branch <img src=x onerror=alert(1)> for the fix");
    assert.equal(await page.locator('img[src="x"]').count(), 0);
    await show("theme=dark&ask=question");
    await page.locator(".ask-question-text").first().waitFor({ timeout: 10000 });
    assert.equal(await page.locator(".ask-said").count(), 0);
  });

  test("a question's field for your own words is named by its question for a screen reader, not only by its placeholder", skip, async () => {
    for (const [query, questions] of [["agent=acp:gemini&ask=form", ["Branch"]],
                                      ["ask=question", ["Which weeks should the fix cover?", "Which tests should run after the fix?"]]] as const) {
      await show(`theme=dark&${query}`);
      await page.locator(".ask-own").first().waitFor({ timeout: 10000 });
      assert.equal(await page.locator(".ask-own").count(), questions.length, query);
      for (const q of questions) assert.equal(await page.getByRole("textbox", { name: q, exact: true }).count(), 1, `${query}: ${q}`);
    }
  });

  // (what its form's fields start with: its branch's words, and the Pull request choice picked)
  const formShows = async () => [await page.locator(".ask-own").first().inputValue(),
    ...(await page.locator(".ask-option input:checked").evaluateAll((all) => all.map((e) => (e.parentElement as HTMLElement).innerText.trim())))];
  test("its form asked again: it starts with its own defaults, never what you sent before; Claude's next questions start empty", skip, async () => {
    // (&next=1: answered, the same form asked again a moment later, as a prompt of its own)
    await show("theme=dark&agent=acp:gemini&ask=form&next=1");
    await listen();
    await page.locator(".ask-option", { hasText: "No" }).click();
    await formSend("Fix Week 53", 1);
    assert.ok(await until(async () => (await page.evaluate(() => document.body.textContent ?? "")).includes("rm -rf build"), 5000));
    await awhile(300);
    assert.deepEqual(await formShows(), ["fix/week-53", "Yes"]);
    // (Claude's: as before, nothing filled in)
    await show("theme=dark&ask=question&next=1");
    await listen();
    await page.locator(".ask-option", { hasText: "ISO weeks only" }).click();
    await page.locator(".ask-option", { hasText: "Parser tests" }).click();
    await page.locator(".ask-buttons button", { hasText: "Send Answers" }).click();
    assert.ok(await until(async () => (await posted("answer")).length === 1, 3000));
    assert.ok(await until(async () => (await page.evaluate(() => document.body.textContent ?? "")).includes("rm -rf build"), 5000));
    assert.equal(await page.locator(".ask-option input:checked").count(), 0);
  });

  test("its form with fields named constructor, __proto__ and hasOwnProperty: drawn, each answer sent as its own", skip, async () => {
    await show("theme=dark&agent=acp:gemini&ask=form&fields=proto");
    await listen();
    const own = page.locator(".ask-own");
    assert.ok(await until(async () => (await own.count()) === 4, 5000));
    await own.nth(2).fill("b");
    await formSend("Fix Week 53", 1);
    assert.equal(await page.evaluate(() => JSON.stringify((window as unknown as { posts: { type: string; answers?: unknown }[] }).posts.find((p) => p.type === "answer")?.answers)),
                 '{"Branch":["Fix Week 53"],"__proto__":["b"]}');
  });

  test("a note whose answer didn't go stays in its box, to send again", skip, async () => {
    await show("theme=dark&agent=acp:gemini&answer=fail");
    await listen();
    await page.locator('.ask-choices button[data-option="cancel"]').click();
    await page.locator(".ask-note").fill("Run only the parser tests");
    await page.locator(".ask-buttons button", { hasText: /^Reject$/ }).click();
    assert.ok(await until(async () => (await posted("answer")).length === 1, 3000));
    assert.ok(await until(async () => (await page.evaluate(() => document.body.textContent ?? "")).includes("isn't asking that anymore"), 3000));
    assert.equal(await page.locator(".ask-note").inputValue(), "Run only the parser tests");
  });
});

// What went wrong says so in red for Claude's chats, as always (the caution colour is another agent's note that didn't go)
describe("Claude's warnings", () => {
  test("a new chat started without its permission hook: said in red", skip, async () => {
    // (its task sent at once, as a new chat's is)
    await show("theme=dark&new=task&unhooked=1&host=lab", 720, 800, "textarea.pane-reply");
    await page.locator(".pane-info").waitFor({ timeout: 5000 });
    assert.match(await page.locator(".pane-info").innerText(), /permission hook/);
    assert.equal(await page.locator(".pane-info").getAttribute("class"), "pane-info bad");
  });
});

// A key pressed for one prompt answers that one only: never the next one the chat asks, which you haven't seen yet
// (&next=1: answered, the chat asks its next thing a moment later)
describe("a key pressed for a prompt", () => {
  const listen = () => page.evaluate(() => {
    (window as unknown as { posts: unknown[] }).posts = [];
    addEventListener("harness-post", (e) => (window as unknown as { posts: unknown[] }).posts.push((e as CustomEvent).detail));
  });
  const posted = (type: string) => page.evaluate((t) => (window as unknown as { posts: { type: string }[] }).posts.filter((p) => p.type === t), type);
  const nextShown = async (line: string) => {
    assert.ok(await until(async () => (await page.evaluate(() => document.body.textContent ?? "")).includes(line), 5000));
    await awhile(1200);   // (past its buttons' wait: a key or a click could act on it by now)
  };

  for (const key of ["Enter", "Escape"])
    test(`another agent's: ${key} answers the prompt shown, not the one asked after it`, skip, async () => {
      await show("theme=dark&agent=acp:gemini&next=1");
      await listen();
      await page.locator(".ask-choices button").first().waitFor({ timeout: 10000 });
      await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
      if (key === "Enter") await awhile(ASK_SETTLE_MS + 200); // (Enter once the prompt has shown a moment: keyTooSoon)
      await page.keyboard.press(key);
      assert.ok(await until(async () => (await posted("answer")).length === 1, 3000));
      await nextShown("rm -rf build");
      assert.equal((await posted("answer")).length, 1);
      assert.equal(await page.locator(".ask-choices button:not([disabled])", { hasText: "Allow Once" }).count(), 1);
      const [answer] = (await posted("answer")) as unknown as { answers: Record<string, string[]> }[];
      assert.deepEqual(answer.answers, { option: [key === "Enter" ? "proceed_once" : "cancel"] });
    });

  // (&next=soon: its step done in no time, the next prompt a moment after the last one went, in its place: the second
  // click of a double click, or a key held down, isn't for it. Its buttons work once it has shown a moment)
  for (const [who, query] of [["another agent's", "agent=acp:gemini"], ["Claude's", "ask=hook"]])
    test(`${who}: the next prompt, a moment after the last one went, takes no click meant for that one`, skip, async () => {
      await show(`theme=dark&${query}&next=soon`);
      await listen();
      const allow = page.locator(".ask-buttons button", { hasText: "Allow Once" });
      const press = async () => {
        const b = (await allow.boundingBox())!;
        await page.mouse.click(b.x + b.width / 2, b.y + b.height / 2);
      };
      await allow.waitFor({ timeout: 10000 });
      await press();
      await page.locator(".ask-command", { hasText: "rm -rf build" }).waitFor({ timeout: 5000 });
      await press();
      await awhile(100);
      assert.equal((await posted("answer")).length, 1);
      await awhile(ASK_SETTLE_MS);
      await press();
      assert.ok(await until(async () => (await posted("answer")).length === 2, 3000));
    });
  test("Alt+Y held down: the prompt shown answered, never the ones after it", skip, async () => {
    await show("theme=dark&agent=acp:gemini&next=soon");
    await listen();
    await page.locator(".ask-choices button").first().waitFor({ timeout: 10000 });
    await altY();
    await awhile(500);
    for (let i = 0; i < 20; i++) {
      await altY();
      await awhile(30);
    }
    assert.equal((await posted("answer")).length, 1);
    // (a keyboard that waits long before it repeats: the next prompt's buttons count by then. The key, then its command)
    const repeated = (repeat: boolean) => page.evaluate((r) => {
      document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "y", code: "KeyY", altKey: true, repeat: r, bubbles: true, cancelable: true }));
      if (new URLSearchParams(location.search).get("shell") !== "app") window.postMessage({ type: "key", key: "allow" }, "*");
    }, repeat);
    await awhile(ASK_SETTLE_MS);
    for (let i = 0; i < 5; i++) {
      await repeated(true);
      await awhile(150);
    }
    assert.equal((await posted("answer")).length, 1);
    await repeated(false);
    assert.ok(await until(async () => (await posted("answer")).length === 2, 3000), "pressed anew: it answers");
  });

  // (a row whose prompt was answered goes, and another chat's may move up in its place)
  test("a double click on a row's Allow Once answers that chat, not another one's prompt in its place by then", skip, async () => {
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(460, 1500));
    await page.goto(`${pathToFileURL(path.join(root, "dev", "harness.html")).href}?width=440&theme=dark&banner=0&still=1`);
    const allow = page.locator(".ask-buttons button", { hasText: "Allow Once" });
    await allow.first().waitFor({ timeout: 10000 });
    await page.evaluate(() => {
      type Row = { state: string; permission: Record<string, unknown> | null };
      const told = structuredClone((window as unknown as { told: Record<string, { state: { status: { groups: { sessions: Row[] }[] } } }> }).told.state);
      const rows = told.state.status.groups.flatMap((g) => g.sessions), asks = rows.find((r) => r.state === "waiting" && r.permission)!;
      const other = rows.find((r) => r.state === "working")!;
      Object.assign(other, { state: "waiting", permission: { ...asks.permission, request: "other", key: "other", toolUse: null } });
      window.postMessage(told, "*");
    });
    assert.ok(await until(async () => (await allow.count()) === 2, 3000));
    await awhile(600); // (the rows have moved to their places)
    await listen();
    await page.evaluate(() => {
      const clicks: number[] = ((window as unknown as { clicks: number[] }).clicks = []);
      document.addEventListener("click", (e) => clicks.push(e.detail, (window as unknown as { posts: unknown[] }).posts.length), { capture: true });
    });
    const at = await Promise.all([0, 1].map((i) => allow.nth(i).boundingBox()));
    const press = async (i: number, clickCount: number) => {
      const b = at[i]!;
      await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2);
      await page.mouse.down({ clickCount });
      await page.mouse.up({ clickCount });
    };
    // (nothing asked of the page between the two: on a busy computer they came further apart than a double click's)
    await press(0, 1);
    await press(1, 2);
    await awhile(100);
    assert.deepEqual(await page.evaluate(() => (window as unknown as { clicks: number[] }).clicks), [1, 0, 2, 1], "(a double click's two, the first answered)");
    assert.equal((await posted("answerPermission")).length, 1);
    await awhile(ASK_SETTLE_MS);
    await press(1, 1);
    assert.ok(await until(async () => (await posted("answerPermission")).length === 2, 3000));
  });

  // (one Alt+Y, one answer: never again as its buttons come back, its answer out and back, failed or not)
  const altY = () => page.evaluate(() => window.postMessage({ type: "key", key: "allow" }, "*"));
  test("Alt+Y once: one answer, Claude's questions with the next asked after them", skip, async () => {
    await show("theme=dark&ask=question&next=1");
    await listen();
    await page.locator(".ask-buttons button", { hasText: "Send Answers" }).waitFor({ timeout: 10000 });
    await page.locator(".ask-option", { hasText: "ISO weeks only" }).click();
    await page.locator(".ask-option", { hasText: "Parser tests" }).click();
    await altY();
    assert.ok(await until(async () => (await posted("answer")).length === 1, 3000));
    await awhile(2500);
    assert.equal((await posted("answer")).length, 1);
  });

  for (const [what, query] of [["another agent's form, its answer failing", "agent=acp:gemini&ask=form&answer=fail"],
                               ["another agent's permission, its answer failing", "agent=acp:gemini&answer=fail"],
                               ["Claude's permission, its answer failing", "ask=hook&answer=fail"]])
    test(`Alt+Y once: one answer, ${what}`, skip, async () => {
      await show(`theme=dark&${query}`);
      await listen();
      await page.locator(".ask-buttons button").first().waitFor({ timeout: 10000 });
      await altY();
      assert.ok(await until(async () => (await posted("answer")).length === 1, 3000));
      await awhile(4000);
      assert.equal((await posted("answer")).length, 1);
    });

  test("Claude's: Alt+Y answers the prompt shown, not the one asked after it", skip, async () => {
    await show("theme=dark&ask=hook&next=1");
    await listen();
    await page.locator(".ask-buttons button", { hasText: "Allow Once" }).first().waitFor({ timeout: 10000 });
    await page.evaluate(() => window.postMessage({ type: "key", key: "allow" }, "*"));
    assert.ok(await until(async () => (await posted("answer")).length === 1, 3000));
    await nextShown("rm -rf build");
    assert.equal((await posted("answer")).length, 1);
    assert.equal(await page.locator(".ask-buttons button:not([disabled])", { hasText: "Allow Once" }).count(), 1);
  });
});

describe("a chat Find a Chat found", () => {
  const say = (m: unknown) => page.evaluate((x) => window.postMessage(x, "*"), m);
  const listen = () => page.evaluate(() => {
    (window as unknown as { posts: unknown[] }).posts = [];
    addEventListener("harness-post", (e) => (window as unknown as { posts: unknown[] }).posts.push((e as CustomEvent).detail));
  });
  const posted = (type: string) => page.evaluate((t) => (window as unknown as { posts: { type: string }[] }).posts.filter((m) => m.type === t), type);
  const count = () => page.locator(".pane-find-count").innerText();
  const newest = async () => /^(\d+) of \1$/.test(await count());
  const inView = (key: string) => page.evaluate((k) => {
    const l = document.querySelector(".pane-list")!.getBoundingClientRect();
    const r = document.querySelector(`.pane-list > [data-key="${k}"]`)?.getBoundingClientRect();
    return !!r && r.bottom > l.top && r.top < l.bottom;
  }, key);

  test("at the newest match; at the reply's, read back to it; the newest again when it's gone", skip, async () => {
    await show("theme=light&long=30");
    await listen();
    await say({ type: "findWords", words: "week" });
    assert.ok(await until(newest, 5000), `the newest match: ${await count()}`);
    assert.equal(await page.locator(".pane-find-text").inputValue(), "week");
    assert.deepEqual(await posted("reach"), [], "nothing to read back to");
    // a reply further back than what's shown: read back to it, and gone to
    await say({ type: "findWords", words: "an earlier message", key: "R7" });
    assert.ok(await until(async () => (await posted("reach")).length === 1, 3000), "read back to it");
    assert.deepEqual(await posted("reach"), [{ type: "reach", key: "R7" }]);
    assert.ok(await until(async () => /^\d+ of \d+$/.test(await count()) && (await inView("R7")), 5000), `at it: ${await count()}`);
    assert.equal(await page.locator(".pane-find-text").inputValue(), "an earlier message");
    // one that isn't in the chat any more: the newest match, and no word about a message gone
    await say({ type: "findWords", words: "week", key: "gone-1" });
    assert.ok(await until(async () => (await posted("reach")).length === 2, 3000));
    assert.ok(await until(newest, 5000), `the newest match: ${await count()}`);
    await awhile(300);
    assert.equal(await page.locator(".pane-info", { hasText: "isn't in the chat" }).count(), 0);
  });

  // A pane made for it hears the words before its chat is read: it goes once it's read, the
  // keyboard in the find bar (Enter: the next match), not in the box its opening gave it to
  test("its words said before the chat is read: at the newest match once it is, the keyboard in the find bar", skip, async () => {
    await show("theme=light&long=30&findWords=week");
    assert.ok(await until(newest, 5000), `the newest match: ${await count()}`);
    assert.ok(await until(() => page.evaluate(() => document.activeElement?.classList.contains("pane-find-text") ?? false), 2000),
              `the find bar: ${await page.evaluate(() => document.activeElement?.className)}`);
  });

  // A prompt of yours further back than what's read: read further back, as Show Earlier does, till it's there
  test("a prompt of yours further back than what's read: read further back till it's there", skip, async () => {
    await show("theme=light&earlier=4&findWords=year before");
    assert.ok(await until(newest, 5000), `the newest match: ${await count()}`);
    assert.deepEqual([await page.locator('.pane-list > [data-key^="E1-"]').count() > 0, await page.locator('.pane-list > [data-key^="E2-"]').count()],
                     [true, 0], "read further back once");
  });

  // Closed before the read back answers: nothing goes there later, not when the bar opens again
  test("closed before it's read back to: not gone to later", skip, async () => {
    await show("theme=light&long=30");
    await listen();
    await say({ type: "findWords", words: "an earlier message", key: "R9" });
    assert.ok(await until(async () => (await posted("reach")).length === 1, 3000), "read back to it");
    await page.locator(".pane-find-text").press("Escape");
    await awhile(800);   // (its answer in: 400 ms)
    await page.locator(".pane-reply").press("F3");   // (the bar closed: it opens, as Ctrl+F)
    await page.locator(".pane-find-text").waitFor();
    await awhile(500);
    assert.ok(!/ of /.test(await count()), `not gone to: ${await count()}`);
    assert.equal(await inView("R9"), false, "not at it");
  });
});

// The side panel's edge beside the chat (the side questions and an agent's chat, wider or narrower): a
// drag with the mouse, as you go, kept for every Talpy Chat once you let go; double-click, its usual width; the keyboard
describe("the side panel's edge", () => {
  const listen = () => page.evaluate(() => {
    (window as unknown as { posts: unknown[] }).posts = [];
    addEventListener("harness-post", (e) => (window as unknown as { posts: unknown[] }).posts.push((e as CustomEvent).detail));
  });
  const posted = (type: string) => page.evaluate((t) => (window as unknown as { posts: { type: string }[] }).posts.filter((p) => p.type === t), type);
  // (the panel's width, its left edge and the chat's column's right one; the view's width, the panels' usual 38 % of it
  // and the most, what leaves the chat 360 px)
  const sizes = () => page.evaluate(() => {
    const side = document.querySelector(".pane-side")!.getBoundingClientRect(), pane = document.querySelector(".pane")!.getBoundingClientRect();
    const view = document.querySelector(".chat-view")!.getBoundingClientRect().width;
    return { width: Math.round(side.width), left: Math.round(side.left), column: Math.round(pane.right), usual: Math.round(view * 0.38), most: Math.round(view - 360) };
  });
  const edge = async () => {
    const b = (await page.locator(".pane-side-grip").boundingBox())!;
    return { x: b.x + b.width / 2, y: b.y + b.height / 2 };
  };
  // (the view narrower by px, or as it was: the harness gives it its width, not the window)
  const narrower = (px: number) => page.evaluate((n) => { const v = document.querySelector<HTMLElement>(".chat-view")!; v.style.width = n ? `${v.getBoundingClientRect().width - n}px` : ""; }, px);

  test("a drag makes the side questions wider as it goes, kept once you let go; a double-click gives the usual width back", skip, async () => {
    await show("theme=dark&sides=1&side=open", 1000);
    await page.locator(".pane-side-item").first().waitFor();
    // (the chat page's opening, grown in, over: measured as it stays)
    await page.evaluate(() => Promise.all(document.getAnimations().filter((a) => (a as CSSAnimation).animationName === "td-grow").map((a) => a.finished)));
    await listen();
    const usual = await sizes();
    assert.equal(usual.width, usual.usual, "38 % of the view");
    assert.equal(usual.column, usual.left, "the chat's column ends where the panel starts");
    const at = await edge();
    assert.ok(Math.abs(at.x - usual.left) <= 3, `on the panel's edge: ${at.x}, ${usual.left}`);
    await page.mouse.move(at.x, at.y);
    await page.mouse.down();
    for (let dx = 10; dx <= 120; dx += 10) await page.mouse.move(at.x - dx, at.y);
    assert.ok(await until(async () => (await sizes()).width === usual.width + 120, 2000));
    const wide = await sizes();
    assert.deepEqual([wide.width, wide.column], [usual.width + 120, wide.left], "wider as you drag, the chat's column narrower");
    assert.deepEqual(await posted("sidePrefs"), [], "kept only once you let go");
    assert.equal(await page.evaluate(() => getSelection()?.toString() ?? ""), "", "nothing selected by the drag");
    await page.mouse.up();
    assert.deepEqual(await posted("sidePrefs"), [{ type: "sidePrefs", width: usual.width + 120 }]);
    assert.equal((await sizes()).width, usual.width + 120);
    // no further than what leaves the chat 360 px
    const at2 = await edge();
    await page.mouse.move(at2.x, at2.y);
    await page.mouse.down();
    for (let dx = 50; dx <= 600; dx += 50) await page.mouse.move(Math.max(1, at2.x - dx), at2.y);
    await page.mouse.up();
    const most = (await sizes()).most;
    assert.equal((await sizes()).width, most, "the chat keeps 360 px");
    assert.deepEqual((await posted("sidePrefs")).at(-1), { type: "sidePrefs", width: most });
    // the view narrower: held where the chat keeps its room, with no drag
    await narrower(100);
    assert.ok(await until(async () => (await sizes()).width === most - 100, 3000), `100 px less: ${(await sizes()).width}`);
    await narrower(0);
    assert.ok(await until(async () => (await sizes()).width === most, 3000), "back as it was");
    // double-click: the usual width
    const at3 = await edge();
    await page.mouse.dblclick(at3.x, at3.y);
    assert.ok(await until(async () => (await sizes()).width === usual.usual, 2000), `the usual width: ${(await sizes()).width}`);
    assert.deepEqual((await posted("sidePrefs")).at(-1), { type: "sidePrefs", width: 0 });
  });

  test("an agent's chat has the same edge and width; the keyboard moves it too; a kept width opens as it was", skip, async () => {
    await show("theme=dark&agents=1&agentpanel=a2&sidew=480", 1000);
    await page.locator(".pane-agent .pane-agent-list [data-key]").first().waitFor();
    await listen();
    assert.equal((await sizes()).width, 480, "as kept");
    assert.equal(await page.locator(".pane-side-grip").getAttribute("aria-label"), "Resize the panel");
    await page.locator(".pane-side-grip").focus();
    await page.keyboard.press("ArrowLeft");
    assert.equal((await sizes()).width, 496, "← 16 px wider");
    await page.keyboard.press("Shift+ArrowRight");
    assert.equal((await sizes()).width, 432, "Shift+→ 64 px narrower");
    assert.deepEqual(await posted("sidePrefs"), [{ type: "sidePrefs", width: 496 }, { type: "sidePrefs", width: 432 }]);
    await page.keyboard.press("Home");
    const { usual } = await sizes();
    assert.ok(await until(async () => (await sizes()).width === usual, 2000), `Home: the usual width, ${(await sizes()).width}`);
    assert.deepEqual((await posted("sidePrefs")).at(-1), { type: "sidePrefs", width: 0 });
    // over a narrow chat: no edge
    await show("theme=dark&agents=1&agentpanel=a2&sidew=480", 600);
    await page.locator(".pane-agent.over").waitFor();
    assert.equal(await page.locator(".pane-side-grip").count(), 0);
  });
});

describe("what a chat's page draws", () => {
  // (the frames the page drew in ms, after a moment for what it began with: the first conversation, its first reads)
  const paintsIn = async (ms: number): Promise<number> => {
    await awhile(1500);
    await app.evaluate(() => void ((globalThis as unknown as { paints: number }).paints = 0));
    await awhile(ms);
    return app.evaluate(() => (globalThis as unknown as { paints: number }).paints);
  };
  const say = (m: unknown) => page.evaluate((x) => window.postMessage(x, "*"), m);

  // Its Talpy on the working line, a running tool call's blinking dot and the turn's clock move in the page's steps,
  // four a second, on the same frames whenever each began (they drew ten a second each, and twenty once a dot began on
  // another beat than Talpy's: 15 to 20% of a core in the renderer and as much in the GPU process, for a chat that
  // works for hours, in a window behind others). Bounds a CI machine holds: at most six a second, at least one.
  test("a working chat draws a few frames a second, its Talpy, its dot and its clock on the same ones", skip, async (t) => {
    const seen: Record<string, number> = {};
    await show("theme=dark");
    seen.working = await paintsIn(3000);
    // (the Steps tab a while later: its running tool call's dot begins on a beat of its own)
    await awhile(1100);
    await say({ type: "result", kind: "tab:steps", ok: true, message: "" });
    await page.locator(".pane-tool.going .pane-dot").first().waitFor({ timeout: 10000 });
    seen.steps = await paintsIn(3000);
    // (with a workflow, its subagents and tasks, folded and unfolded: their lines hold still)
    await show("theme=light&wf=open");
    seen.workflow = await paintsIn(3000);
    t.diagnostic(`frames in 3 s: ${JSON.stringify(seen)}`);
    for (const [name, n] of Object.entries(seen)) {
      assert.ok(n <= 18, `${name}: ${n} frames in 3 s`);
      assert.ok(n >= 3, `${name}: ${n} frames in 3 s, so nothing moves`);
    }
  });

  test("a chat that waits for you, one whose turn is over and one nobody sees draw nothing", skip, async (t) => {
    const seen: Record<string, number> = {};
    await show("theme=dark&ask=keys");
    await atRest();
    seen.waiting = await paintsIn(2000);
    await show("theme=dark&chips=yesno");
    await atRest();
    seen.idle = await paintsIn(2000);
    // (at work, its host saying nobody sees it: a window hidden or minimized, its tab behind another)
    await show("theme=dark&tab=steps");
    await atRest();
    await page.locator(".pane-tool.going .pane-dot").first().waitFor({ timeout: 10000 });
    await say({ type: "visible", visible: false });
    seen.hidden = await paintsIn(2000);
    t.diagnostic(`frames in 2 s: ${JSON.stringify(seen)}`);
    assert.deepEqual(seen, { waiting: 0, idle: 0, hidden: 0 });
    // (seen again, it moves again)
    await say({ type: "visible", visible: true });
    assert.ok((await paintsIn(2000)) >= 2, "seen again, it moves");
  });
});

// A working chat's new step draws its own row (and the working line), not the conversation again: each row is drawn again
// only when its item or what it shows of the page changed (vscode/webview/chat/ItemRow.tsx). Counted as the rows Preact
// diffs, by key (the harness's ?diffs=1, through Preact's options.diffed: a row that bails out isn't diffed; the DOM can't
// tell, since Preact leaves an unchanged row's elements alone either way, and the cost is the diff: about 12 ms a step
// with 120 items, a whole working day of them)
describe("a working chat's new step", () => {
  // (the rows diffed since the last look, by key; each look starts the count again)
  const diffed = () => page.evaluate(() => {
    const w = window as unknown as { harnessDiffs?: Map<string, number> };
    const keys = [...(w.harnessDiffs ?? new Map<string, number>()).keys()].sort();
    w.harnessDiffs = new Map();
    return keys;
  });
  // (Claude takes a step, the conversation comes again as the core sends it, a new object for every item; then drawn)
  const step = async (key: string, detail: { cap?: number } = {}) => {
    await page.evaluate((d) => dispatchEvent(new CustomEvent("harness-step", { detail: d })), detail);
    assert.ok(await until(async () => (await page.locator(`.pane-list > [data-key="${key}"]`).count()) === 1, 5000), `${key} drawn`);
    await awhile(150);   // (and what its effects draw after it)
  };
  const rowKeys = () => page.evaluate(() => [...document.querySelectorAll<HTMLElement>(".pane-list > [data-key]")].map((r) => r.dataset.key!));

  test("a new step in a 100-item chat diffs only its own row", skip, async () => {
    await show("theme=dark&long=89&diffs=1");   // (the harness's 11 items and 89 more)
    await awhile(500);   // (its first reads settled)
    await diffed();
    await step("S1");
    assert.deepEqual(await diffed(), ["S1"]);
    await step("S2");
    assert.deepEqual(await diffed(), ["S2"]);
    // at the core's cap (a chat's last 120 read): the first one goes, and the one that comes to the top is drawn again
    // too (the list's first now, with no room above it)
    const [, second] = await rowKeys();
    await step("S3", { cap: 102 });
    assert.equal((await rowKeys())[0], second);
    assert.deepEqual(await diffed(), [second, "S3"].sort());
  });

  // (and Chromium restyles only what changed: a sibling rule over any element, "* + *", had it restyle every element of the
  // conversation each time a row came or went, about 1400 with 120 messages, 6000 with 500; Chromium's own count, traced)
  test("a new step restyles its own rows, not the conversation", skip, async () => {
    await show("theme=dark&long=110&diffs=1");   // (121 items: each step at the core's 120 drops the first)
    await awhile(500);
    const cdp = await page.context().newCDPSession(page);
    const events: { name: string; ph: string; args?: { elementCount?: number } }[] = [];
    cdp.on("Tracing.dataCollected", (e) => void events.push(...(e.value as unknown as typeof events)));
    const done = new Promise((ended) => cdp.once("Tracing.tracingComplete", ended));
    await cdp.send("Tracing.start", { traceConfig: { includedCategories: ["devtools.timeline"] } });
    await step("S1", { cap: 120 });
    await step("S2", { cap: 120 });
    await cdp.send("Tracing.end");
    await done;
    await cdp.detach();
    const restyled = events.filter((e) => e.name === "UpdateLayoutTree" && e.ph === "X").map((e) => e.args?.elementCount ?? 0);
    assert.ok(restyled.length > 0 && Math.max(...restyled) < 100, `elements restyled, each time: ${restyled}`);
  });

  test("find, fold and a selection still work", skip, async () => {
    // (long ones folded among them: a pasted log of yours, f1, the fifth row)
    await show("theme=light&long=89&fold=1&diffs=1");
    await awhile(500);
    await diffed();
    // a fold toggled on one message draws that message alone
    const more = page.locator('.pane-list > [data-key="f1"] .pane-fold-more');
    // (its arrow points where it goes, ⌄ for Show More and ⌃ for Show Less, and doesn't turn: a button that says what it does)
    const arrow = () => more.locator(".icon").evaluate((e) => {
      const m = new DOMMatrix(getComputedStyle(e).transform);
      return { angle: Math.round((Math.atan2(m.b, m.a) * 180) / Math.PI), turns: getComputedStyle(e).transitionDuration !== "0s" };
    });
    assert.deepEqual(await arrow(), { angle: 90, turns: false }, "Show More: ⌄");
    await more.click();
    assert.ok(await until(async () => (await more.getAttribute("aria-expanded")) === "true", 3000), "unfolded");
    assert.deepEqual(await arrow(), { angle: -90, turns: false }, "Show Less: ⌃");
    await awhile(150);
    assert.deepEqual(await diffed(), ["f1"]);
    // find's marks (CSS's highlights) and a selection across the rows 3 to 5
    await page.evaluate(() => window.postMessage({ type: "key", key: "find" }, "*"));
    await page.locator(".pane-find-text").fill("week");
    const marks = () => page.evaluate(() => {
      const h = (CSS as unknown as { highlights: Map<string, Set<Range>> }).highlights.get("talpy-find");
      return h ? [...h].filter((r) => r.startContainer.isConnected && r.toString().toLowerCase() === "week").length : 0;
    });
    assert.ok(await until(async () => (await marks()) > 0, 3000), "the matches marked");
    await more.scrollIntoViewIfNeeded();
    await awhile(300);   // (marked again where the list is now)
    const chosen = await page.evaluate(() => {
      const rows = [...document.querySelectorAll(".pane-list > [data-key]")];
      const range = document.createRange();
      range.setStart(rows[2], 0);
      range.setEnd(rows[4], rows[4].childNodes.length);
      getSelection()!.removeAllRanges();
      getSelection()!.addRange(range);
      return getSelection()!.toString();
    });
    assert.ok(chosen.includes("Message 2") && chosen.includes("Here's the log"), chosen.slice(0, 80));
    const marked = await marks();
    await diffed();
    await step("S1");
    assert.deepEqual(await diffed(), ["S1"], "the new step drew its own row alone");
    assert.equal(await page.evaluate(() => getSelection()!.toString()), chosen, "the selection is still there");
    assert.ok(await page.evaluate(() => getSelection()!.anchorNode!.isConnected && getSelection()!.focusNode!.isConnected));
    assert.equal(await marks(), marked, "the marks too, in the rows drawn");
    assert.equal(await more.getAttribute("aria-expanded"), "true", "and the fold as it was");
  });
});

// The find bar counts the matches in what the page doesn't show too (the core's: chatFind.ts), and
// Enter goes to one, read back to it as a bookmark further back is; closed, the core lets go of what it read
describe("find in the whole chat", () => {
  const listen = () => page.evaluate(() => {
    (window as unknown as { posts: unknown[] }).posts = [];
    addEventListener("harness-post", (e) => (window as unknown as { posts: unknown[] }).posts.push((e as CustomEvent).detail));
  });
  const posted = (type: string) => page.evaluate((t) => (window as unknown as { posts: Record<string, unknown>[] }).posts.filter((p) => p.type === t), type);

  test("a match further back than what's shown is counted, and gone to", skip, async () => {
    await show("theme=dark");
    await listen();
    await page.evaluate(() => window.postMessage({ type: "key", key: "find" }, "*"));
    await page.locator(".pane-find-text").fill("lighthouse");
    const count = page.locator(".pane-find-count");
    assert.ok(await until(async () => (await count.textContent()) === "1 match", 3000), `${await count.textContent()}`);
    const first = await page.locator(".pane-list > [data-key]").first().getAttribute("data-key");
    const asked = (await posted("findAll")).at(-1)!;
    assert.deepEqual([asked.query, asked.steps, asked.first, asked.last], ["lighthouse", false, first, ""]);
    await page.locator(".pane-find-text").press("Enter");
    assert.ok(await until(async () => (await count.textContent()) === "1 of 1", 5000), `${await count.textContent()}`);
    assert.equal((await posted("reach")).at(-1)!.key, "far-find");
    const row = page.locator('.pane-list > [data-key="far-find"]');
    assert.ok(await until(async () => {
      const [r, l] = await Promise.all([row.boundingBox(), page.locator(".pane-list").boundingBox()]);
      return !!r && !!l && r.y >= l.y && r.y + r.height <= l.y + l.height;
    }, 3000), "in view");
    await page.getByRole("button", { name: "Close", exact: true }).first().click();
    assert.ok(await until(async () => (await posted("findAll")).at(-1)!.query === "", 2000), "let go");
  });
});

// A permission with a long command of no spaces (a grep's pattern and four
// files): its question, "This takes … out of …", ran off the tab's right edge with its Revoke and Cancel, so nothing
// could be revoked. In the dashboard's usual 440 px, its words wrap, and its buttons are there to click
describe("Revoke on the Permissions tab", () => {
  test("a long permission's question wraps, its Revoke in sight, and it's revoked", skip, async () => {
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(440, 800));
    await page.goto(`${pathToFileURL(path.join(root, "dev", "harness.html")).href}?width=420&theme=dark&banner=0&perms=1&permsLong=1&tab=perms`);
    const row = page.locator(".week-rule").first();
    await row.waitFor({ timeout: 20000 });
    await page.evaluate(() => {
      const w = window as unknown as { posted: unknown[] };
      w.posted = [];
      window.addEventListener("harness-post", (e) => void w.posted.push((e as CustomEvent).detail));
    });
    await row.getByRole("button", { name: "Revoke" }).click();
    const sure = row.locator(".week-rule-ask").getByRole("button", { name: "Revoke" });
    await sure.waitFor();
    const fits = () => page.evaluate(() => {
      const right = document.documentElement.clientWidth;
      const box = (el: Element | null) => el?.getBoundingClientRect().right ?? Infinity;
      const ask = document.querySelector(".week-rule-ask")!;
      return { buttons: [...ask.querySelectorAll("button")].map((b) => box(b) <= right), title: box(document.querySelector(".week-rule-text > span")) <= right,
               page: document.documentElement.scrollWidth <= right };
    });
    assert.deepEqual(await fits(), { buttons: [true, true], title: true, page: true });
    await sure.click();
    assert.deepEqual(await page.evaluate(() => (window as unknown as { posted: { type: string; id?: string }[] }).posted
      .filter((m) => m.type === "weekRevoke").map((m) => m.id)), ["9e8d7c6b5a4f"]);
    // (the core lost before it answered: the next one is asked again, and the tab's buttons are there again)
    const off = () => page.locator(".week-rule button:disabled").count();
    assert.ok(await off() > 0);
    await page.evaluate(() => window.postMessage({ type: "readAgain" }, "*"));
    assert.ok(await until(async () => await off() === 0, 3000));
  });
});

// A chat's ±N opens its Review tab; no To review or tests tag on the dashboard; the Review tab's Open All in VS Code
// compares every file at once. A host's chat has it too, and each file's Diff: in VS Code connected to the host, where
// its files are
describe("a chat's changes: ±N opens its Review tab", () => {
  const listen = () => page.evaluate(() => {
    (window as unknown as { posts: unknown[] }).posts = [];
    addEventListener("harness-post", (e) => (window as unknown as { posts: unknown[] }).posts.push((e as CustomEvent).detail));
  });
  const posted = (type: string) => page.evaluate((t) => (window as unknown as { posts: { type: string }[] }).posts.filter((p) => p.type === t), type);

  test("the dashboard: ±N opens its Review tab in Talpy Chat; no To review, no tests tag", skip, async () => {
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(440, 900));
    await page.goto(`${pathToFileURL(path.join(root, "dev", "harness.html")).href}?width=420&theme=dark&banner=0&open=1`);
    const changes = page.getByRole("button", { name: "±3", exact: true }).first();
    await changes.waitFor({ timeout: 20000 });
    await listen();
    await changes.click();
    assert.deepEqual((await posted("openPane")).map((m) => (m as unknown as { tab?: string }).tab), ["review"]);
    assert.deepEqual(await posted("compareChanges"), [], "not VS Code's changes view");
    for (const gone of ["To review", "Not tested"]) assert.equal(await page.getByText(gone, { exact: true }).count(), 0, gone);
  });

  // The header's summary in the room the tabs leave: its words where they fit; narrow, each count with its state's dot
  // (or the most urgent alone), never cut; No chats running and Status unavailable a dot of their own (grey, red); its
  // words still its tooltip's, and read out to a screen reader at every width
  test("the dashboard's summary: its words where they fit, its counts with their dots where they don't, never cut, always read out", skip, async () => {
    const summary = page.locator("header .summary");
    const seen = () => summary.evaluate((s) => {
      const shown = [...s.children].find((c) => getComputedStyle(c).visibility !== "hidden" && getComputedStyle(c).position !== "absolute") as HTMLElement | undefined;
      const count = shown?.querySelector(".summary-count:not(:is(.summary-count + .summary-count))");
      const cut = !!count && count.getBoundingClientRect().width > s.clientWidth + 0.5;
      return { fit: [...s.classList].find((c) => c.startsWith("fit-")), fits: !shown || (shown.getBoundingClientRect().width <= s.clientWidth + 0.5 && !cut),
               words: s.querySelector(".summary-long")!.textContent, dot: count?.className ?? "", tip: (s as HTMLElement).title.split("\n")[0] };
    });
    const show = async (width: number, query = "") => {
      await app.evaluate(({ BrowserWindow }, w) => BrowserWindow.getAllWindows()[0].setContentSize(w + 20, 900), width);
      await page.goto(`${pathToFileURL(path.join(root, "dev", "harness.html")).href}?width=${width}&theme=dark&banner=0&tab=perms${query}`);
      await summary.waitFor({ state: "attached", timeout: 20000 });
    };
    // (170: VS Code's side bar at its narrowest, its tabs icons; narrower still, no room for even one count: none shown)
    for (const [width, fit] of [[900, "fit-words"], [420, "fit-dots"], [380, "fit-one"], [170, "fit-one"], [120, "fit-none"]] as const) {
      await show(width);
      const s = await seen();
      assert.ok(s.fits && /need/.test(s.words ?? ""), `${width}: ${JSON.stringify(s)}`);
      assert.ok(width === 900 || width <= 170 ? s.fit === fit : s.fit !== "fit-words", `${width}: ${JSON.stringify(s)}`);
      assert.ok((await summary.ariaSnapshot()).includes(s.words!), `${width}: read out: ${await summary.ariaSnapshot()}`);
    }
    for (const [query, words, dot] of [["&quiet=1", "No chats running", "st-not-running"], ["&unavailable=1", "Status unavailable", "st-failed"]] as const)
      for (const [width, fit] of [[900, "fit-words"], [380, "fit-dots"], [120, "fit-none"]] as const) {
        await show(width, query);
        const s = await seen();
        assert.deepEqual(s, { fit, fits: true, words, dot: fit === "fit-dots" ? `summary-count ${dot}` : "", tip: words }, `${query} ${width}`);
        assert.ok((await summary.ariaSnapshot()).includes(words), `${query} ${width}: read out: ${await summary.ariaSnapshot()}`);
      }
  });

  // This Computer hidden: its running chats with no heading over them, an agent's saying whose it is (goose), as
  // the focus view's do; the account named only where there are two
  test("This Computer hidden: an agent's chat among its running chats is tagged with its agent's name, never as an account", skip, async () => {
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(460, 900));
    await page.goto(`${pathToFileURL(path.join(root, "dev", "harness.html")).href}?width=440&theme=dark&banner=0&hereHidden=1`);
    const row = page.locator(".machine-body.bare .session", { hasText: "Speed up the search index" });
    await row.waitFor({ timeout: 20000 });
    const tags = await row.locator(".session-line").first().locator(".tag").evaluateAll((all) => all.map((t) => [t.textContent, (t as HTMLElement).title]));
    assert.deepEqual(tags, [["goose", "A chat with goose"]]);
  });

  test("the Review tab: Open All in VS Code at its top, every file at once; a host's chat's too, in VS Code connected to it", skip, async () => {
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(720, 800));
    const chat = (query: string) => `${pathToFileURL(path.join(root, "dev", "chat.html")).href}?width=700&agents=0&tasks=0&review=1${query}`;
    await page.goto(chat(""));
    const all = page.locator(".review-head").getByRole("button", { name: "Open All in VS Code" });
    await all.waitFor({ timeout: 20000 });
    await listen();
    await all.click();
    assert.deepEqual(await posted("diff"), [{ type: "diff", path: "*" }]);
    await page.goto(chat("&host=lab"));
    await all.waitFor({ timeout: 20000 });
    assert.match((await all.getAttribute("title"))!, /\nIn a VS Code window connected to the chat's SSH host or container, where its files are\.$/);
    await listen();
    await all.click();
    await page.locator(".review-file").first().getByRole("button", { name: "Diff", exact: true }).click();
    assert.deepEqual((await posted("diff")).map((m) => (m as unknown as { path: string }).path).slice(0, 1), ["*"]);
    assert.equal((await posted("diff")).length, 2, "each file's Diff too");
  });
});

// Settings → Agents (settings.html, its made-up agents: goose found by a name other programs use too): Set Up… opens Add
// Agent…'s window on what's left to do, its warning in it, and closes from its × too, the keyboard back on Set Up…;
// Remove takes the agent's card away, and the keyboard goes to Add Agent…, never to the page
describe("Settings → Agents", () => {
  test("Set Up…'s window warns, keeps the keyboard and gives it back; after Remove, the keyboard is on Add Agent…", skip, async () => {
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(1000, 900));
    await page.goto(`${pathToFileURL(path.join(root, "dev", "settings.html")).href}?theme=dark-plus&added=gemini,goose`);
    const goose = page.locator('.agent-card[data-agent="goose"]');
    await page.locator(".agents-page").scrollIntoViewIfNeeded({ timeout: 20000 });
    await goose.waitFor({ timeout: 20000 });
    const setUp = goose.getByRole("button", { name: "Set Up…" });
    await setUp.click();
    const box = page.locator(".agents-dialog .dialog-box");
    await box.waitFor({ timeout: 10000 });
    assert.deepEqual([await box.getAttribute("role"), await box.locator("#agents-dialog-title").textContent()], ["dialog", "Add goose"]);
    assert.match((await box.locator(".add-agent-warning").textContent()) ?? "", /^Start goose with /);
    assert.match((await box.locator(".add-agent-note").textContent()) ?? "", /Other programs are also called goose/);
    // (× isn't a Tab stop, as on the app's other boxes: Tab goes round the machine, Close and Allow)
    const at = () => page.evaluate(() => (document.activeElement as HTMLElement | null)?.tagName === "SELECT" ? "machine" : document.activeElement?.textContent ?? "");
    const round: string[] = [await at()];
    for (let i = 0; i < 3; i++) {
      await page.keyboard.press("Tab");
      round.push(await at());
    }
    assert.deepEqual(round, ["Allow", "machine", "Close", "Allow"]);
    await box.getByRole("button", { name: "Close Dialog" }).click();
    await box.waitFor({ state: "detached", timeout: 10000 });
    assert.equal(await setUp.evaluate((b) => b === document.activeElement), true, "the keyboard back on Set Up…");
    // Allow, and it's ready to go on
    await setUp.click();
    await box.getByRole("button", { name: "Allow" }).click();
    await box.locator("li.now", { hasText: "2 Sign in" }).waitFor({ timeout: 10000 });
    await page.keyboard.press("Escape");
    await box.waitFor({ state: "detached", timeout: 10000 });
    // Remove: its card gone; the keyboard on Add Agent…
    await goose.getByRole("button", { name: "Remove" }).focus();
    await page.keyboard.press("Enter");
    await goose.waitFor({ state: "detached", timeout: 10000 });
    assert.ok(await until(() => page.locator(".agents-add").evaluate((b) => b === document.activeElement), 5000),
      `the keyboard on Add Agent…, not on ${await page.evaluate(() => document.activeElement?.className || document.activeElement?.tagName)}`);
  });
});

// Find a Chat's headings stand out from the rows under them, so a kind doesn't read as a chat's or a memory's name: a
// machine's name 14px in 600, a kind's in capitals, 11px 700; a line over each but the first. A machine's on a shaded
// band, its icon after the chevron, so This computer and an SSH host stand apart; the kinds a step in, what's under a
// kind two
describe("Find a Chat's headings", () => {
  test("a machine's and each kind's heading drawn as headings, a line over each but the first, what's under them indented", skip, async () => {
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(720, 900));
    await page.goto(`${pathToFileURL(path.join(root, "dev", "harness.html")).href}?theme=dark&banner=0&dialog=find`);
    await page.locator(".quick-input-row").first().waitFor({ timeout: 20000 });
    const rows = await page.locator(".quick-input-row").evaluateAll((all) => all.map((r) => {
      const label = getComputedStyle(r.querySelector(".quick-input-label")!);
      const level = r.classList.contains("heading-1") ? 1 : r.classList.contains("heading-2") ? 2 : 0;
      return `${level} ${label.fontSize} ${label.fontWeight} ${label.textTransform} ${getComputedStyle(r).borderTopWidth}`;
    }));
    const kind = "2 11px 700 uppercase 1px";
    assert.deepEqual(rows.filter((r) => !r.startsWith("0 ")), ["1 14px 600 none 0px", kind, kind, kind, "1 14px 600 none 1px", kind]);
    assert.ok(rows.filter((r) => r.startsWith("0 ")).every((r) => r === "0 13px 400 none 0px"), rows.join(" | "));
    // (16 px a step; a machine's: its chevron and its icon, on a band the rows under it don't have)
    const looks = await page.locator(".quick-input-row").evaluateAll((all) => all.map((r) => ({
      level: r.classList.contains("heading-1") ? 1 : r.classList.contains("heading-2") ? 2 : 0,
      pad: getComputedStyle(r).paddingLeft, icons: r.querySelectorAll(".quick-input-icon").length,
      band: getComputedStyle(r).backgroundColor !== "rgba(0, 0, 0, 0)" })));
    const machine = looks.filter((r) => r.level === 1);
    assert.deepEqual(machine.map((r) => [r.pad, r.icons]), [["9px", 2], ["9px", 2]]);
    assert.ok(machine[1].band, "a machine's band");
    assert.deepEqual([...new Set(looks.filter((r) => r.level === 2).map((r) => r.pad))], ["25px"]);
    assert.deepEqual([...new Set(looks.filter((r) => r.level === 0).map((r) => `${r.pad} ${r.band}`))], ["41px false"]);
  });
});

describe("a spinner on the dashboard's page", () => {
  // (the frames the window drew in ms, timed in the main process: the page's own thread may be busy meanwhile)
  const paintsFor = (ms: number): Promise<number> => app.evaluate(async (_electron, t) => {
    const g = globalThis as unknown as { paints: number };
    g.paints = 0;
    await new Promise((done) => setTimeout(done, t));
    return g.paints;
  }, ms);
  const turning = () => page.evaluate(() => [...document.querySelectorAll(".spinner[role=status]")].map((e) => e.getAnimations().length));

  // Each SSH host being checked has one (?loading=1), as a tab's first read has. It was turned from the page's script, an
  // eighth of a turn four times a second: it stuttered, and stood still while the page was busy (a tab's answer drawn).
  // The compositor turns it, every spinner on the same frames; smoothly, at every frame of the screen (in VS Code's
  // steps, 20 moves a second, it looked slow). Bounds a CI machine holds.
  test("it turns smoothly while the page is busy, and stands still while nobody sees it, or the dashboard is hidden", skip, async (t) => {
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(720, 800));
    await page.goto(`${pathToFileURL(path.join(root, "dev", "harness.html")).href}?width=700&theme=dark&banner=0&loading=1`);
    await page.locator(".spinner[role=status]").first().waitFor({ timeout: 20000 });
    await atRest();
    assert.ok((await turning()).every((n) => n === 1), "each spinner turns");
    assert.deepEqual([...new Set(await page.evaluate(() => [...document.querySelectorAll(".spinner[role=status]")]
      .map((e) => e.getAnimations()[0]?.effect?.getTiming().easing)))], ["linear"], "smoothly, not in steps");
    // (the page's thread busy for 3 s: what moves in its own steps stands still meanwhile, the pets, Talpy's glyph)
    await page.evaluate(() => void setTimeout(() => {
      const end = performance.now() + 3000;
      while (performance.now() < end) { /* busy */ }
    }, 0));
    await paintsFor(300);
    const busy = await paintsFor(2000);
    // nobody sees the page: no frame at all, and seen again, it turns again
    await page.evaluate(() => window.postMessage({ type: "visible", visible: false }, "*"));
    assert.ok((await turning()).every((n) => n === 0), "unseen, it stands still");
    await paintsFor(300); // (what the page drew as it was told: the spinner upright, the rest held)
    const unseen = await paintsFor(2000);
    await page.evaluate(() => window.postMessage({ type: "visible", visible: true }, "*"));
    assert.ok((await turning()).every((n) => n === 1), "seen again, it turns");
    // the dashboard hidden, the chat area alone or a panel in its place: it doesn't turn there either
    const hide = (hidden: boolean) => page.evaluate((h) => { document.getElementById("root")!.hidden = h; }, hidden);
    await hide(true);
    assert.ok(await until(async () => (await turning()).every((n) => n === 0), 2000), "not drawn, it stands still");
    await hide(false);
    assert.ok(await until(async () => (await turning()).every((n) => n === 1), 2000), "drawn again, it turns");
    t.diagnostic(`frames in 2 s: busy ${busy}, unseen ${unseen}`);
    assert.ok(busy >= 70, `${busy} frames in 2 s while the page was busy (120 at 60 Hz: every frame; 40 in VS Code's steps)`);
    assert.equal(unseen, 0);
  });
});

// The tags a click acts on, side by side after what a chat is (where it runs, its mode): Shared (it opens Share or move
// to another account…, the menu's one item for the other accounts), Remote Control and Keeps going (a click switches it
// off), in a dashboard row's line and in Talpy Chat's header alike; Keeps going is no longer in the row's line of what can
// be done at a limit. The harnesses' ?tags=1: a background chat (the header's: a chat) shared, Remote Control on and
// keeping going. What each click posts is what the page tells its host (the harness's harness-post event)
describe("the tags a click acts on", () => {
  // (the page's posts from now on, as the host gets them)
  const listen = () => page.evaluate(() => {
    const w = window as unknown as { posted: unknown[] };
    w.posted = [];
    window.addEventListener("harness-post", (e) => void w.posted.push((e as CustomEvent).detail));
  });
  const posted = () => page.evaluate(() => (window as unknown as { posted: unknown[] }).posted);
  // (a line's tags: their words, and whether each is a button)
  const tagsOf = (line: string) => page.evaluate((sel) => [...document.querySelector(sel)!.querySelectorAll(".tag")]
    .map((t) => `${t.textContent!.trim()}${t.tagName === "BUTTON" ? " (button)" : ""}`), line);

  test("a dashboard row: Shared, Remote Control and Keeps going side by side, each a button; none at the limit's line", skip, async () => {
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(720, 800));
    await page.goto(`${pathToFileURL(path.join(root, "dev", "harness.html")).href}?width=700&theme=dark&banner=0&tags=1`);
    const row = page.locator(".session", { has: page.locator(".session-name", { hasText: "Nightly dependency check" }) }).first();
    await row.waitFor({ timeout: 20000 });
    await listen();
    const tags = await row.locator(".session-line").first().evaluate((l) => [...l.querySelectorAll(".tag")]
      .map((t) => `${t.textContent!.trim()}${t.tagName === "BUTTON" ? " (button)" : ""}`));
    const at = tags.indexOf("Shared (button)");
    assert.ok(at > 0, JSON.stringify(tags));
    assert.deepEqual(tags.slice(at, at + 3), ["Shared (button)", "Remote Control (button)", "Keeps going (button)"], JSON.stringify(tags));
    assert.equal(await row.locator(".handover").count(), 0, "nothing at a limit to do: no line for it");
    assert.match((await row.locator(".tag", { hasText: "Shared" }).getAttribute("title"))!, /\nClick to move it to another account\.$/);
    await row.locator(".tag", { hasText: "Shared" }).click();
    await row.locator(".tag", { hasText: "Keeps going" }).click();
    const sent = (await posted()) as { type: string; act?: unknown; on?: unknown }[];
    assert.deepEqual(sent.filter((m) => m.type === "chatAct" || m.type === "keepGoing").map((m) => m.type === "chatAct" ? [m.type, m.act] : [m.type, m.on]),
      [["chatAct", { act: "moveAccount" }], ["keepGoing", false]]);
  });

  test("Talpy Chat's header: the same tags in the same order, Shared and Keeps going acting as the row's do", skip, async () => {
    await show("theme=dark&tags=1&rc=1");
    await listen();
    const tags = await tagsOf(".pane-folder");
    const at = tags.indexOf("Shared (button)");
    assert.ok(at > 0, JSON.stringify(tags));
    assert.deepEqual(tags.slice(at - 1, at + 3), ["Auto mode", "Shared (button)", "Remote Control (button)", "Keeps going (button)"], JSON.stringify(tags));
    await page.locator(".pane-folder .tag", { hasText: "Shared" }).click();
    await page.locator(".pane-folder .tag", { hasText: "Keeps going" }).click();
    const sent = (await posted()) as { type: string; act?: unknown }[];
    assert.deepEqual(sent.filter((m) => m.type === "chatAct").map((m) => m.act), [{ act: "moveAccount" }, { act: "keepGoing", on: false }]);
  });
});

// A chat open in VS Code's Claude panel (?route=vscode), which takes no text from outside: Enter takes it over while
// Claude's idle there, a command goes into the panel's input (never sent: a background chat's prompt would read ! as a
// message, open /config where nobody sees it), nothing else goes while a takeover or copy is on its way (the next would
// go to the chat it was, not the copy the tab follows then), and what became of it is said, though it went
describe("a chat open in VS Code's Claude panel", () => {
  const listen = () => page.evaluate(() => {
    (window as unknown as { posts: unknown[] }).posts = [];
    const w = window as unknown as { posts: unknown[]; listening?: boolean };
    if (!w.listening) addEventListener("harness-post", (e) => w.posts.push((e as CustomEvent).detail));
    w.listening = true;
  });
  type Sent = { type: string; how?: string; afterTurn?: boolean; text?: string };
  const posted = (type: string) => page.evaluate((t) => (window as unknown as { posts: Sent[] }).posts.filter((p) => p.type === t), type);
  const main = async () => (await page.locator(".pane-buttons .btn:not(.secondary)").innerText()).trim();
  const box = () => page.locator(".pane-reply");
  const hint = () => page.locator(".pane-hint").last().innerText();

  test("a command goes into the panel's input; Enter takes it over, once, and says so; Continue as a Copy too", skip, async () => {
    await show("theme=dark&route=vscode&idle=1&sendMs=800");
    await listen();
    assert.equal(await main(), "Take Over Here");
    for (const command of ["!ls", "/config", "/compact"]) {
      await box().fill(command);
      assert.ok(await until(async () => (await main()) === "Copy and Open Its Panel", 3000));
      assert.match(await hint(), /^Its Claude Code panel takes no text from outside: Enter copies/, command);
      assert.equal(await page.locator(".pane-buttons .btn.secondary", { hasText: "Copy and Open Its Panel" }).count(), 0, "one button copies it");
      await box().press("Enter");
      if (command.startsWith("/")) {   // (the first Enter takes it from the / list, the next one runs it)
        await awhile(300);
        assert.deepEqual(await posted("typeIn"), [], command);
        await box().press("Enter");
      }
      assert.ok(await until(async () => (await posted("typeIn")).length > 0, 3000));
      assert.deepEqual(await posted("typeIn"), [{ type: "typeIn", text: command }], command);
      assert.deepEqual(await posted("send"), [], `${command}: never sent, so never a takeover`);
      await listen();
    }
    await box().fill("Go on with the tests");
    await box().press("Enter");
    assert.ok(await until(async () => (await posted("send")).length === 1, 3000));
    assert.deepEqual((await posted("send")).map((m) => m.how), ["takeover"]);
    assert.equal(await main(), "Sending…");
    // (meanwhile: neither Enter nor Continue as a Copy sends another)
    await box().fill("And the docs");
    await box().press("Enter");
    assert.equal(await page.locator(".pane-buttons .btn.secondary", { hasText: "Continue as a Copy" }).isDisabled(), true);
    await awhile(200);
    assert.equal((await posted("send")).length, 1, "nothing else goes while it's on its way");
    const info = () => page.locator(".pane-info").innerText().catch(() => "");
    assert.ok(await until(async () => /^Sent:/.test(await info()), 3000));
    assert.match(await info(), /^Sent: Claude in its Claude Code panel was stopped, and the chat goes on here/);
    assert.equal(await main(), "Take Over Here", "it sends again once that went");
    assert.equal(await box().inputValue(), "And the docs", "what you typed meanwhile is still in the box");
    await page.locator(".pane-buttons .btn.secondary", { hasText: "Continue as a Copy" }).click();
    assert.ok(await until(async () => (await posted("send")).length === 2, 3000));
    assert.equal((await posted("send"))[1].how, "background");
    assert.ok(await until(async () => /as a copy/.test(await info()), 3000));
    assert.equal(await info(), "Sent: it goes on here as a copy (1a2b3c4d). Its Claude Code panel keeps the original.");
  });

  test("while Claude works in the panel: Enter copies your message for it; Send When This Turn Ends takes it over then", skip, async () => {
    await show("theme=dark&route=vscode");
    await listen();
    assert.match(await hint(), /Enter copies your message and opens the panel; Send When This Turn Ends takes the chat over here/);
    await box().fill("Then update the changelog");
    await box().press("Enter");
    assert.ok(await until(async () => (await posted("send")).length === 1, 3000));
    assert.deepEqual((await posted("send")).map((m) => [m.how, m.afterTurn]), [["enter", false]]);
    // (words typed after it as it says Sending…: they stay once it went, its own words leave)
    const sendingShown = () => page.locator(".pane-buttons .btn", { hasText: "Sending…" }).count();
    assert.equal(await sendingShown(), 1);
    await box().press("End");
    await page.keyboard.type(" and the docs");
    assert.ok(await until(async () => (await sendingShown()) === 0, 3000));
    assert.equal(await box().inputValue(), "and the docs", "what you typed meanwhile is still in the box");
    // (the first one out: the box has only what came after it; the next message in it, then its button takes it)
    const later = page.locator(".pane-buttons .btn", { hasText: "Send When This Turn Ends" });
    await box().fill("Then update the changelog");
    assert.ok(await until(async () => !(await later.isDisabled()), 3000));
    await later.click();
    assert.ok(await until(async () => (await posted("send")).length === 2, 3000));
    assert.deepEqual((await posted("send")).slice(1).map((m) => [m.how, m.afterTurn]), [["takeover", true]]);
  });
});

// Its state in the bar: readable on the pill in every palette, light and dark, idle, working and waiting (WCAG AA for
// its size, 4.5:1, the colour as the page computes it; waiting, the pill filled with its colour)
test("the bar's state reads at 4.5:1 or more on its pill in every palette, idle, working and waiting", skip, async () => {
  const contrast = () => page.evaluate(() => {
    const el = document.querySelector<HTMLElement>(".chat-bar-state")!;
    const rgb = (c: string): number[] => {
      const n = (c.match(/[\d.]+/g) ?? []).map(Number);
      return c.startsWith("color(") ? n.slice(0, 3).map((v) => v * 255) : n.slice(0, 3);
    };
    const lum = (c: number[]) => {
      const [r, g, b] = c.map((v) => (v /= 255) <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
      return 0.2126 * r + 0.7152 * g + 0.0722 * b;
    };
    const s = getComputedStyle(el), a = lum(rgb(s.color)), b = lum(rgb(s.backgroundColor));
    return Math.round(((Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05)) * 10) / 10;
  });
  const low: string[] = [];
  for (const theme of ["dark", "light", "dark-plus", "light-plus", "dark-vs", "light-vs", "hc", "hcl"])
    for (const [state, query] of [["idle", "idle=1"], ["working", "idle=0"], ["waiting", "ask=hook"]]) {
      await show(`theme=${theme}&${query}`);
      const c = await contrast();
      if (c < 4.5) low.push(`${theme} ${state}: ${c}`);
    }
  assert.deepEqual(low, []);
});

// Words in a state colour, or in one made from it (a row's Needs input and what it asks for, a working chat's line and
// its time, a stopped chat's state, Same files, a done task's ✓, a change's +N and its + and −, the context tag's levels,
// Talpy's line, an error), and in Talpy Chat's own (bold, code, Claude's orange): readable at their size on the ground
// under them (WCAG AA: 4.5:1, 3:1 for large words), in all ten palettes, the pointer over them too. Each element's words
// in its colour as the page computes it (its opacity with its ancestors'), over the pixels the page draws under them
// without them: a chat's colour, the hero's light at its brightest, the shade under the pointer; the 2nd percentile of
// the contrast over the pixels its letters cover. The rows in the chat colour hardest to read on: Yellow in a dark theme,
// Purple in a light one. A colour that already read is kept as the theme has it: a dark theme's green, Dark 2026's red,
// Light Modern's blue, Light 2026's red, High Contrast's own, and Talpy Chat's own where they read (a dark theme's code
// and Claude's orange, High Contrast's). Code's syntax colours, a command's own colours and the theme's link colour
// aren't swept.
test("words in the state colours read at 4.5:1 or more on their ground in all ten palettes, hovered too; one that already read is kept", skip, async () => {
  type Words = { rects: number[][]; K: number[]; a: number; o: number; large: boolean; what: string };
  const palettes = ["dark", "dark-plus", "dark-vs", "dark-2026", "hc-black", "light", "light-plus", "light-vs", "light-2026", "hc-light"];
  const lightKind = (theme: string) => theme.startsWith("light") || theme === "hc-light";
  // (the palette as VS Code gives a webview its theme: html's variables, the body's classes; the page keeps its own)
  const palette = (theme: string) => page.evaluate((t) => {
    document.documentElement.dataset.theme = t;
    const b = document.body.classList;
    b.remove("vscode-light", "vscode-dark", "vscode-high-contrast", "vscode-high-contrast-light");
    b.add(...(t.startsWith("light") ? ["vscode-light"] : t === "hc-black" ? ["vscode-high-contrast"]
      : t === "hc-light" ? ["vscode-high-contrast", "vscode-high-contrast-light"] : ["vscode-dark"]));
  }, theme);
  // (in the page: each element whose own words are drawn in a colour, not a grey, where nothing covers them: their
  // boxes, their colour over black and its alpha, their opacity; marked, so they can be hidden)
  const words = () => page.evaluate(() => {
    const not = ".cv-kw, .cv-fn, .cv-lit, .cv-str, .cv-com, .cv-num, .cv-key, .cv-no, a, .link, .pane-command-out [style], svg, script, style";
    const cv = document.createElement("canvas");
    cv.width = cv.height = 1;
    const cx = cv.getContext("2d", { willReadFrequently: true })!;
    const paint = (c: string, under: string) => {
      cx.fillStyle = under;
      cx.fillRect(0, 0, 1, 1);
      cx.fillStyle = c;
      cx.fillRect(0, 0, 1, 1);
      return [...cx.getImageData(0, 0, 1, 1).data].slice(0, 3);
    };
    document.querySelectorAll("[data-word]").forEach((e) => e.removeAttribute("data-word"));
    const out: { rects: number[][]; K: number[]; a: number; o: number; large: boolean; what: string }[] = [];
    for (const el of document.body.querySelectorAll<HTMLElement>("*")) {
      const texts = [...el.childNodes].filter((n) => n.nodeType === 3 && n.textContent!.trim());
      if (!texts.length || el.closest(not)) continue;
      const s = getComputedStyle(el);
      if (s.visibility !== "visible") continue;
      const K = paint(s.color, "#000"), W = paint(s.color, "#fff");
      const a = 1 - (W[0] - K[0] + W[1] - K[1] + W[2] - K[2]) / 765;
      const own = K.map((v) => v / Math.max(a, 0.01));
      if (a < 0.05 || Math.max(...own) - Math.min(...own) < 25) continue;
      let o = 1, masked = false;
      for (let e: Element | null = el; e && e !== document.documentElement; e = e.parentElement) {
        const es = getComputedStyle(e);
        o *= Number(es.opacity);
        // (drawn through a mask, a bookmark's ribbon: what shows isn't its colour)
        if ((es.getPropertyValue("-webkit-mask-image") || "none") !== "none") masked = true;
      }
      if (masked) continue;
      const rects: number[][] = [];
      for (const t of texts) {
        const range = document.createRange();
        range.selectNodeContents(t);
        for (const r of range.getClientRects()) {
          const x0 = Math.max(0, r.left), y0 = Math.max(0, r.top), x1 = Math.min(innerWidth, r.right), y1 = Math.min(innerHeight, r.bottom);
          // (where its words show: the topmost there is it or in it, or, for words the pointer passes through, holds
          // it; not words scrolled out of their list's view, under what's drawn there instead)
          const top = x1 - x0 >= 1 && y1 - y0 >= 1 ? document.elementFromPoint((x0 + x1) / 2, (y0 + y1) / 2) : null;
          if (top && (top === el || el.contains(top) || (top.contains(el) && s.pointerEvents === "none"))) rects.push([x0, y0, x1, y1]);
        }
      }
      if (!rects.length) continue;
      el.setAttribute("data-word", "");
      const size = parseFloat(s.fontSize);
      const where = el.tagName.toLowerCase() + [...el.classList].map((c) => `.${c}`).join("");
      out.push({ rects, K, a, o, large: size >= 24 || (size >= 18.66 && Number(s.fontWeight) >= 700),
                 what: `"${texts.map((t) => t.textContent).join("").trim().slice(0, 32)}" (${where}, ${s.color})` });
    }
    return out;
  });
  // (the window as drawn, kept in the main process under a name)
  const shot = (name: string) => app.evaluate(async ({ BrowserWindow }, n) => {
    const img = await BrowserWindow.getAllWindows()[0].webContents.capturePage();
    (globalThis as unknown as Record<string, unknown>)[n] = { px: img.toBitmap(), ...img.getSize() };
  }, name);
  const drawn = () => page.evaluate(() => new Promise<void>((done) => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(done, 20)))));
  const hidden = (on: boolean) => page.evaluate((h) => document.documentElement.toggleAttribute("data-words-hidden", h), on);
  // Each one's contrast: drawn with its words, without, and with again (a pixel that changed meanwhile, a pet's or a
  // spinner's, isn't its ground); its letters, the pixels that change as they're hidden (all of its boxes where they
  // barely do, words nearly the colour of their ground)
  const contrasts = async (items: Words[]) => {
    await drawn();
    await shot("shown");
    await hidden(true);
    await drawn();
    await shot("bare");
    await hidden(false);
    await drawn();
    await shot("again");
    return app.evaluate((_e, all) => {
      type Shot = { px: Buffer; width: number; height: number };
      const g = globalThis as unknown as Record<string, Shot>;
      const { width, height } = g.bare, bare = g.bare.px, shown = g.shown.px, again = g.again.px;
      const lin = (v: number) => ((v /= 255) <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
      const lum = (c: number[]) => 0.2126 * lin(c[0]) + 0.7152 * lin(c[1]) + 0.0722 * lin(c[2]);
      const apart = (p: Buffer, q: Buffer, i: number) => Math.abs(p[i] - q[i]) + Math.abs(p[i + 1] - q[i + 1]) + Math.abs(p[i + 2] - q[i + 2]);
      return all.map(({ rects, K, a, o }) => {
        const letters: number[] = [], boxes: number[] = [];
        for (const [x0, y0, x1, y1] of rects)
          for (let y = Math.floor(y0); y < Math.min(height, Math.ceil(y1)); y++)
            for (let x = Math.floor(x0); x < Math.min(width, Math.ceil(x1)); x++) {
              const i = (y * width + x) * 4;
              if (apart(shown, again, i) > 6) continue;
              const ground = [bare[i + 2], bare[i + 1], bare[i]];
              const l1 = lum([0, 1, 2].map((c) => o * K[c] + (1 - o * a) * ground[c])), l2 = lum(ground);
              const cr = (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
              boxes.push(cr);
              if (apart(shown, bare, i) >= 12) letters.push(cr);
            }
        const over = letters.length >= boxes.length * 0.08 ? letters : boxes;
        over.sort((p, q) => p - q);
        return over.length ? Math.round(over[Math.floor(over.length * 0.02)] * 100) / 100 : null;
      });
    }, items);
  };
  // Every word swept, the pointer where it is: the lows, read again a moment later while there are any (a ticker's line
  // fading in, a frame not drawn yet)
  const sweep = async (where: string) => {
    let low: string[] = [];
    for (let tries = 0; tries < 3; tries++) {
      if (tries) await awhile(300);
      const items = await words();
      const got = await contrasts(items);
      low = items.flatMap((w, i) => (got[i] !== null && got[i]! < (w.large ? 3 : 4.5) ? [`${where}: ${w.what} ${got[i]}`] : []));
      if (!low.length) break;
    }
    return low;
  };
  // (the theme's own colours, and those Talpy Chat's are made from, where they read already: the words' colour as the
  // page paints it, the same to within a rounding, on body, in Talpy Chat and on a ground lighter or darker than the
  // list's that they read on as they are: Talpy's line in a light theme, a change's removed line in the others; Light's
  // orange as a darker orange it was)
  const kept = (theme: string) => page.evaluate((t) => {
    const keep: Record<string, [string, string][]> = {
      dark: [["--td-idle-text", "--td-idle"]], "dark-plus": [["--td-idle-text", "--td-idle"]], "dark-vs": [["--td-idle-text", "--td-idle"]],
      "dark-2026": [["--td-idle-text", "--td-idle"], ["--td-failed-text", "--td-failed"]],
      "hc-black": [["--td-waiting-text", "--td-waiting"], ["--td-working-text", "--td-working"], ["--td-failed-text", "--td-failed"], ["--td-idle-text", "--td-idle"]],
      light: [["--td-working-text", "--td-working"]], "light-2026": [["--td-failed-text", "--td-failed"]],
      "hc-light": [["--td-waiting-text", "--td-waiting"], ["--td-working-text", "--td-working"], ["--td-failed-text", "--td-failed"], ["--td-idle-text", "--td-idle"]],
    };
    const own: Record<string, [string, string][]> = {
      dark: [["--pane-code", "#b1b9f9"], ["--pane-agent-text", "#b29ae0"]], "dark-plus": [["--pane-code", "#b1b9f9"], ["--pane-agent-text", "#b29ae0"]],
      "dark-vs": [["--pane-code", "#b1b9f9"], ["--pane-agent-text", "#b29ae0"]], "dark-2026": [["--pane-code", "#b1b9f9"], ["--pane-agent-text", "#b29ae0"]],
      "hc-black": [["--pane-code", "#b1b9f9"], ["--pane-agent-text", "#b29ae0"]], "hc-light": [["--pane-strong", "var(--vscode-terminal-ansiBrightBlue)"]],
    };
    const cv = document.createElement("canvas");
    cv.width = cv.height = 1;
    const cx = cv.getContext("2d", { willReadFrequently: true })!;
    const pane = document.body.appendChild(document.createElement("div"));
    pane.className = "pane";
    const lit = document.body.appendChild(document.createElement("div"));
    lit.className = t.startsWith("light") ? "td-hero-headline" : "cv-row del";
    const painted = (at: HTMLElement, value: string) => {
      const probe = at.appendChild(document.createElement("span"));
      probe.style.color = value;
      cx.fillStyle = "#808080";
      cx.fillRect(0, 0, 1, 1);
      cx.fillStyle = getComputedStyle(probe).color;
      cx.fillRect(0, 0, 1, 1);
      probe.remove();
      return [...cx.getImageData(0, 0, 1, 1).data].slice(0, 3);
    };
    const changed: string[] = [];
    const where = (at: HTMLElement) => (at === pane ? " in Talpy Chat" : at === lit ? ` on .${lit.className.replace(" ", ".")}` : "");
    for (const [at, list] of [[document.body, keep[t] ?? []], [pane, [...(keep[t] ?? []), ...(own[t] ?? [])]], [lit, keep[t] ?? []]] as const)
      for (const [text, from] of list) {
        const got = painted(at, `var(${text})`), want = painted(at, from.startsWith("--") ? `var(${from})` : from);
        if (got.some((v, i) => Math.abs(v - want[i]) > 1)) changed.push(`${t} ${text}${where(at)}: ${got.join(" ")}, the theme's ${want.join(" ")}`);
      }
    if (t.startsWith("light"))
      for (const at of [document.body, lit]) {
        const got = painted(at, "var(--td-waiting-text)"), want = painted(at, "color-mix(in srgb, var(--td-waiting) 60%, #000)");
        if (got.some((v, i) => Math.abs(v - want[i]) > 1)) changed.push(`${t} --td-waiting-text${where(at)}: ${got.join(" ")}, the darker orange ${want.join(" ")}`);
      }
    pane.remove();
    lit.remove();
    return changed;
  }, theme);

  type Scene = { name: string; page: string; query: string; width: number; height: number; ready: string; hover?: string[]; tiles?: boolean; in?: boolean };
  const colors = (kind: string) => Array(5).fill(kind).join(",");
  const scenes = (kind: "yellow" | "purple"): Scene[] => [
    { name: "the dashboard", page: "harness.html", query: `width=440&banner=0&still=1&stopped=1&tags=1&open=1&agents=1&colors=${colors(kind)}`, width: 460, height: 1500,
      ready: ".session", hover: [".session.st-waiting", ".session.st-working", ".session .tag.warning", ".agent-head"] },
    // (every row as the one you're in has it: its ground)
    { name: "the dashboard, the chat you're in", page: "harness.html", query: `width=440&banner=0&still=1&stopped=1&tags=1&agents=1&colors=${colors(kind)}`, width: 460, height: 1500,
      ready: ".session", hover: [".session.st-waiting", ".session .tag.warning", ".agent-head"], in: true },
    { name: "the dashboard, its queue", page: "harness.html", query: `width=440&banner=0&still=1&live=1&digest=1&unseen=1&colors=${colors(kind)}`, width: 460, height: 1200,
      ready: ".session" },
    { name: "the Focus view", page: "harness.html", query: "width=440&banner=0&still=1&focus=1", width: 460, height: 900, ready: ".focus-title" },
    { name: "the Recap", page: "harness.html", query: "width=440&banner=0&still=1&week=1&span=all&limits=1&stopped=1", width: 460, height: 1600, ready: "main" },
    { name: "Talpy Chat at work", page: "chat.html", query: "width=700&idle=0&context=20&tasks=open&agents=open&commands=1", width: 720, height: 1300,
      ready: ".pane-list [data-key]", hover: [".pane-ctx"] },
    { name: "Talpy Chat, a permission near its compaction", page: "chat.html", query: "width=700&agents=0&tasks=0&ask=hook&context=95&host=lab&watch=fail",
      width: 720, height: 1100, ready: ".pane-ctx-near", hover: [".pane-ctx"] },
    { name: "Talpy Chat's context at its middle level", page: "chat.html", query: "width=700&agents=0&tasks=0&context=80", width: 720, height: 600, ready: ".pane-ctx.lvl-medium" },
    { name: "Talpy Chat's answers", page: "chat.html", query: "width=700&agents=0&tasks=0&chips=options", width: 720, height: 1000, ready: ".pane-chip.asked", hover: [".pane-chip.asked"] },
    { name: "Talpy Chat's Review tab", page: "chat.html", query: "width=700&agents=0&tasks=0&review=1", width: 720, height: 1300, ready: ".pane" },
    { name: "an agent's chat", page: "chat.html", query: "width=1100&agentpanel=a2", width: 1120, height: 1100, ready: ".pane-list [data-key]", hover: [".pane-agent .pane-tool-line"] },
    { name: "a side question that failed", page: "chat.html", query: "width=1100&agents=0&tasks=0&sides=1&side=open&sideask=Why%20UTC&sidefail=1&sidewait=100",
      width: 1120, height: 900, ready: ".pane-side-error" },
    { name: "a coloured chat's bar", page: "chat.html", query: `width=700&agents=0&tasks=0&color=${kind}&host=lab&watch=fail`, width: 720, height: 700, ready: ".chat-bar-host.caution" },
    { name: "a tile's card", page: "tileHarness.html", query: "", width: 1200, height: 800, ready: ".chat-view.card", tiles: true },
  ];
  const low: string[] = [];
  const changed: string[] = [];
  for (const kind of ["yellow", "purple"] as const)
    for (const scene of scenes(kind)) {
      const firstScene = scene.name === "the dashboard";
      const first = palettes.find((p) => lightKind(p) === (kind === "purple"))!;
      await app.evaluate(({ BrowserWindow }, s) => BrowserWindow.getAllWindows()[0].setContentSize(s.width, s.height), scene);
      await page.goto(`${pathToFileURL(path.join(root, "dev", scene.page)).href}?theme=${first}&${scene.query}`);
      await page.waitForFunction((s) => innerWidth === s.width && innerHeight === s.height, scene);
      if (scene.tiles)
        await page.evaluate(() => {
          const t = (window as unknown as { tiles: { LOCAL_CHATS: unknown[]; HOST_CHAT: unknown; start(o: unknown): void; open(chat: unknown, o: unknown): void } }).tiles;
          const [one, two] = t.LOCAL_CHATS;
          t.start({ tiles: [{ chat: one, card: true }, { chat: two, card: true }, { chat: t.HOST_CHAT, card: true }] });
          t.open(one, { state: "working", stateText: "Working · 6m", busy: true, atWork: true, activity: "Running the parser tests" });
          t.open(two, { state: "waiting", stateText: "Needs input", busy: true, permission: { tool: "Bash", line: "Bash: npm test", command: "npm test", file: "", diff: [], always: "", request: "1-abcdef01", answer: "hook" } });
          t.open(t.HOST_CHAT, { state: "working", stateText: "Working · 6m", busy: true, atWork: true, watchTrouble: "check" });
        });
      await page.locator(scene.ready).first().waitFor({ timeout: 20000 });
      if (scene.in) await page.locator(".session").evaluateAll((all) => all.forEach((e) => e.setAttribute("data-chat-open", "in")));
      // (the hero's light at its brightest; nothing eased, the pets and stars out of the way: they move over it)
      await page.addStyleTag({ content: ".td-stage-light { --td-glow: 1 !important; } .td-stage-pets, .td-stage-stars { visibility: hidden !important; }"
        + " *, *::before, *::after { transition: none !important; }"
        + " html[data-words-hidden] [data-word] { -webkit-text-fill-color: transparent !important; text-shadow: none !important; text-decoration-color: transparent !important; }" });
      await page.mouse.move(0, 0);
      await awhile(200);
      for (const theme of palettes.filter((p) => lightKind(p) === (kind === "purple"))) {
        await palette(theme);
        if (firstScene) changed.push(...await kept(theme));
        low.push(...await sweep(`${theme}, ${scene.name}`));
        for (const target of scene.hover ?? []) {
          const at = page.locator(target).first();
          if (!(await at.count())) {
            low.push(`${theme}, ${scene.name}: no ${target} to point at`);
            continue;
          }
          await at.hover();
          low.push(...await sweep(`${theme}, ${scene.name}, ${target} under the pointer`));
        }
        await page.mouse.move(0, 0);
      }
    }
  assert.deepEqual({ low, changed }, { low: [], changed: [] });
});
