// The dashboard's page and the settings page on their own, with made-up data (vscode/dev/harness.html and settings.html,
// bundled by vscode/esbuild.mjs --harness), in real Electron: what only a drawn page can say. The window is never shown;
// it needs no display (Chromium's headless platform).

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

let root = "";
let app: ElectronApplication;
let page: Page;

before(async () => {
  if (skip.skip) return;
  // (the page's bundle and its styles, then the dev pages that show them)
  for (const args of [[], ["--harness"]]) {
    const built = spawnSync(process.execPath, [path.join(VSCODE, "esbuild.mjs"), ...args], { cwd: VSCODE, encoding: "utf8" });
    assert.equal(built.status, 0, built.stderr);
  }
  root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "talpy-den-pages-")));
  fs.writeFileSync(path.join(root, "package.json"), JSON.stringify({ name: "pages-harness", main: "main.js" }));
  fs.writeFileSync(path.join(root, "main.js"), [
    'const { app, BrowserWindow } = require("electron");',
    "app.whenReady().then(() => {",
    '  const w = new BrowserWindow({ show: false, width: 900, height: 700, webPreferences: { sandbox: true } });',
    '  w.loadURL("about:blank");',
    "});",
  ].join("\n"));
  const env = {
    PATH: "/usr/local/bin:/usr/bin:/bin", HOME: root, XDG_CONFIG_HOME: path.join(root, "config"), XDG_RUNTIME_DIR: root, TMPDIR: root,
    DBUS_SESSION_BUS_ADDRESS: `unix:path=${path.join(root, "no-bus")}`, LANG: "C.UTF-8",
  };
  app = await _electron.launch({ executablePath: ELECTRON, args: [root, "--ozone-platform=headless", "--disable-gpu"], env, cwd: root, timeout: 60000, chromiumSandbox: true });
  page = await app.firstWindow();
  // (the first message of each type a page is sent, for told() below)
  await page.addInitScript(() => {
    const told: Record<string, unknown> = ((window as unknown as { told: Record<string, unknown> }).told = {});
    addEventListener("message", (e: MessageEvent<{ type?: string } | null>) => void (e.data?.type && (told[e.data.type] ??= e.data)));
  });
}, { timeout: 120000 });

after(async () => {
  await app?.close();
  if (root) fs.rmSync(root, { recursive: true, force: true });
});

// A dev page, its window w × h (one never shown is 1 x 1), once `ready` is drawn; what it posts is kept in window.posts
const load = async (file: string, query: string, ready: string, w = 440, h = 700) => {
  await app.evaluate(({ BrowserWindow }, s) => BrowserWindow.getAllWindows()[0].setContentSize(s[0], s[1]), [w, h]);
  await page.goto(`${pathToFileURL(path.join(VSCODE, "dev", file)).href}?${query}`);
  await page.waitForFunction((s) => innerWidth === s[0] && innerHeight === s[1], [w, h]);
  await page.locator(ready).first().waitFor({ timeout: 20000 });
};
const dashboard = (query: string, ready: string, w?: number, h?: number) => load("harness.html", `theme=dark-2026&width=${(w ?? 440) - 15}&still=1&banner=0&shell=app&${query}`, ready, w, h);

test("what an action came to shows on every tab, under the header", skip, async () => {
  for (const [tab, ready] of [["", ".session"], ["&tab=projects", ".project"], ["&perms=1", ".week-rule"], ["&week=1", ".week-spans"]]) {
    await dashboard(`said=fail${tab}`, ready);
    const line = page.locator(".msg.error", { hasText: "Couldn't delete the plan" });
    assert.equal(await line.count(), 1, tab || "Chats");
    assert.ok(await line.isVisible(), tab || "Chats");
    // (scrolled down too: a plan far down the list is deleted there)
    await page.evaluate(() => scrollTo(0, 600));
    const at = (await line.boundingBox())!;
    assert.ok(at.y >= 0 && at.y + at.height <= 400, `${tab || "Chats"}: at ${at.y}`);
  }
});

// Settings → Agents (settings.html), its core's part played here: what the page posts is kept (posts), nothing answers
// but what the test tells
const agentsPage = async () => {
  await load("settings.html", "theme=dark-2026&added=gemini,goose", ".agents-page", 1000, 900);
  await page.locator(".agents-page").scrollIntoViewIfNeeded({ timeout: 10000 }); // (asked as it comes into view)
  await page.locator(".agents-page .agent-card").first().waitFor({ timeout: 10000 });
  await page.locator(".agents-local").scrollIntoViewIfNeeded({ timeout: 10000 }); // (the servers are asked for as they come into view)
  await page.locator(".agents-local-field input").first().waitFor({ timeout: 10000 });
  await page.evaluate(() => {
    const w = window as unknown as { hostPosts: unknown[]; last: Record<string, unknown>; posts: unknown[] };
    w.posts = [];
    w.hostPosts.push = (...ms: unknown[]) => w.posts.push(...ms);
  });
};
// (a message of the core's: the page's first of its type, changed so)
const told = (type: string, change: Record<string, unknown>) => page.evaluate(([t, c]) => {
  const w = window as unknown as { told: Record<string, object> };
  postMessage({ ...w.told[t as string], ...(c as object) }, "*");
  return new Promise<void>((done) => setTimeout(done, 60));
}, [type, change] as const);
const posts = () => page.evaluate(() => (window as unknown as { posts: { type: string; act?: string }[] }).posts.splice(0).map((m) => `${m.type} ${m.act ?? ""}`.trim()));
const inBox = (selector: string) => page.locator(`.agents-dialog ${selector}`);
const addAgent = () => page.locator(".agents-page").getByRole("button", { name: "Add Agent…", exact: true }).first().click();

test("Add a Model Server: empty as it opens, Enter in any of its fields adds it, and what comes of it shows then", skip, async () => {
  await agentsPage();
  await told("agentServers", { said: "Lab is removed." });
  await addAgent();
  await inBox('[data-agent="+server"]').click();
  assert.equal(await inBox(".add-agent-said").textContent(), "", "nothing of the act before");
  const field = (label: string) => inBox(".add-agent-field").filter({ hasText: label }).locator("input");
  await field("Address").press("Enter");
  assert.deepEqual(await posts(), [], "no address: nothing to add");
  await field("Address").fill("https://lab.example.org/v1");
  await field("Address").press("Enter");
  assert.deepEqual(await posts(), ["agentServers add"], "from Address");
  await told("agentServers", { busy: true });
  await told("agentServers", { said: "That server is listed already." });
  assert.deepEqual([await inBox(".add-agent-said").textContent(), await inBox(".add-agent-said.error").count()], ["That server is listed already.", 1]);
  assert.ok(await field("Address").evaluate((f) => f === document.activeElement), "the keyboard is back in it, to correct it");
  await field("Name").press("Enter");
  assert.deepEqual(await posts(), ["agentServers add"], "from Name");
  // (the core lost as it saves: the next one's list isn't its answer)
  await told("agentServers", { busy: true });
  await page.evaluate(() => postMessage({ type: "readAgain" }, "*"));
  await told("agentServers", {});
  assert.match((await inBox(".add-agent-said.error").textContent())!, /^Talpy Den restarted .* Add it again if it isn't listed\.$/);
  assert.equal(await field("Address").inputValue(), "https://lab.example.org/v1");
  await posts();
  await field("Name").press("Enter");
  assert.deepEqual([await posts(), await inBox(".add-agent-said").textContent()], [["agentServers add"], ""]);
});

// VS Code's Agents page (Agents…, Add Agent…): the same page alone in its tab, no Settings around it; Add Agent… asked
// for on a machine opens its window there, again each time it's asked for
test("VS Code's Agents page: the section alone; Add Agent… asked for opens its window, on the machine named, each time", skip, async () => {
  await load("settings.html", "theme=dark-2026&added=gemini,goose&shell=vscode", ".agents-page .agent-card", 700, 800);
  assert.deepEqual([await page.locator(".settings-page").count(), await page.locator(".settings-nav, .settings-search").count(), await page.locator(".agents-dialog").count()], [1, 0, 0]);
  const asked = (add: string) => page.evaluate((m) => postMessage({ type: "showAgents", add: m }, "*"), add);
  for (const add of ["build-server", "", ""]) {
    await asked(add);
    await page.locator(".agents-dialog").waitFor({ timeout: 5000 });
    assert.equal(await page.locator(".agents-page .agents-on").inputValue(), add);
    await page.keyboard.press("Escape");
    await page.locator(".agents-dialog").waitFor({ state: "detached", timeout: 5000 });
  }
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), "nothing wider than the tab");
});

test("asked again in the middle of an act (another session took the page over): its buttons are on again", skip, async () => {
  await agentsPage();
  const off = () => page.locator(".agents-page .agent-card button:disabled").count();
  const before = await off();
  await told("agentsPage", { busy: "goose" });
  await told("agentServers", { busy: true });
  assert.ok((await off()) > before, "off while it runs");
  await posts();
  await page.evaluate(() => postMessage({ type: "readAgain" }, "*"));
  await page.waitForFunction(() => (window as unknown as { posts: unknown[] }).posts.length >= 3);
  assert.deepEqual((await posts()).sort(), ["accountsPage load", "agentServers load", "agentsPage load"]);
  await told("agentsPage", {});
  await told("agentServers", {});
  assert.equal(await off(), before);
});

test("Add a Claude Account: Enter in its name adds it", skip, async () => {
  await agentsPage();
  await addAgent();
  await inBox('[data-agent="claude-code"]').click();
  await page.evaluate(() => postMessage((window as unknown as { told: Record<string, unknown> }).told.accountsPage, "*"));
  await inBox(".add-agent-field input").fill("work2");
  await inBox(".add-agent-field input").press("Enter");
  assert.deepEqual((await posts()).filter((p) => p.endsWith(" add")), ["accountsPage add"]);
});

test("Add a Claude Account: why it wasn't added, or no terminal opened to sign in, is said in its window, which never says one did", skip, async () => {
  await agentsPage();
  const accounts = await page.evaluate(() => (window as unknown as { told: { accountsPage: { accounts: object[] } } }).told.accountsPage.accounts);
  const none = "Couldn't open a terminal: no terminal app found", text = () => inBox(".add-agent-body").innerText();
  await addAgent();
  await inBox('[data-agent="claude-code"]').click();
  await told("accountsPage", {});
  await inBox(".add-agent-field input").fill("office");
  await inBox(".add-agent-field input").press("Enter");
  await told("accountsPage", { busy: true });
  await told("accountsPage", { failed: "Couldn't add office: the disk is full" });
  assert.equal(await inBox(".add-agent-said.error").innerText(), "Couldn't add office: the disk is full");
  assert.equal(await inBox(".add-agent-field input").inputValue(), "office");
  await inBox(".add-agent-field input").press("Enter");
  assert.equal(await inBox(".add-agent-said").innerText(), "", "asked again");
  // (added, its terminal not opened: Sign In… tries again)
  const office = { ...accounts[1], key: ".claude-office", label: "office", folder: "~/.claude-office", loggedIn: false };
  await told("accountsPage", { accounts: [...accounts, office], failed: none });
  await told("accountsPage", { accounts: [...accounts, office] });   // (the window has the focus again: listed anew)
  assert.match(await text(), /Claude \(office\) isn't signed in yet\.\s+Couldn't open a terminal: no terminal app found$/);
  await posts();
  await inBox("button").filter({ hasText: "Sign In…" }).click();
  assert.deepEqual(await posts(), ["accountsPage login"]);
  assert.doesNotMatch(await text(), /terminal/);
  await told("accountsPage", { accounts: [...accounts, office], failed: "" });
  assert.match(await text(), /Sign in with office in the terminal that opened, then come back here\.$/);
  await page.keyboard.press("Escape");
  // (a machine's first account)
  await addAgent();
  await inBox('[data-agent="claude-code"]').click();
  await told("accountsPage", { accounts: [] });
  await inBox("button").filter({ hasText: "Sign In…" }).click();
  assert.doesNotMatch(await text(), /terminal opened/);
  await told("accountsPage", { accounts: [], failed: none });
  assert.equal(await inBox(".add-agent-said.error").innerText(), none);
  await inBox("button").filter({ hasText: "Sign In…" }).click();
  await told("accountsPage", { accounts: [], failed: "" });
  assert.match(await inBox(".add-agent-said").innerText(), /^A terminal opened with Claude's login\./);
});

test("signing in to an agent from Add Agent…: why it didn't work stays in its window as the agents are asked for again", skip, async () => {
  await agentsPage();
  const agents = await page.evaluate(() => (window as unknown as { told: { agentsPage: { agents: { id: string }[] } } }).told.agentsPage.agents);
  const rows = agents.map((a) => (a.id === "gemini" ? { ...a, found: "/usr/bin/gemini", ask: false, ready: true, signedIn: false } : a));
  await told("agentsPage", { agents: rows });
  await addAgent();
  await inBox('[data-agent="gemini"]').click();
  await inBox("button").filter({ hasText: "Sign In…" }).click();
  await told("agentsPage", { agents: rows, said: "Signing in to Gemini CLI timed out.", saidOn: "gemini" });
  await told("agentsPage", { agents: rows });
  assert.equal(await inBox(".add-agent-said").innerText(), "Signing in to Gemini CLI timed out.");
});

test("Add Agent's list: the row you went to stays picked as the machine's agents come in above it", skip, async () => {
  await agentsPage();
  await told("agentsPage", { agents: [] });
  await addAgent();
  const active = () => inBox(".nc-menu-row.active .nc-menu-label").textContent();
  await inBox(".add-agent-search").press("ArrowDown");
  assert.equal(await active(), "Model Server…");
  await told("agentsPage", {});
  assert.ok((await inBox(".nc-menu-row").count()) > 4, "the agents are in");
  assert.equal(await active(), "Model Server…");
  await inBox(".add-agent-search").press("Enter");
  assert.equal(await inBox("#agents-dialog-title").textContent(), "Add a Model Server");
  assert.ok(!(await posts()).includes("agentsPage add"), "no agent added");
});

test("Local servers: an address you type stays till it's saved, whatever else on the page ends", skip, async () => {
  await agentsPage();
  const ollama = page.locator(".agents-local-field input").first();
  const save = page.locator(".agents-local").getByRole("button", { name: "Save", exact: true });
  await ollama.fill("http://127.0.0.1:9999");
  await page.locator(".agent-card").getByRole("button", { name: "Remove…" }).last().click();
  await told("agentServers", { busy: true, asking: true });
  await told("agentServers", { busy: false });
  assert.deepEqual([await ollama.inputValue(), await save.count()], ["http://127.0.0.1:9999", 1], "Remove… cancelled");
  await save.click();
  assert.ok((await posts()).includes("agentServers local"));
  await told("agentServers", { busy: true });
  await told("agentServers", { busy: false, said: "That isn't an address." });
  assert.equal(await ollama.inputValue(), "http://127.0.0.1:9999", "not saved: still there");
  await save.click();
  await told("agentServers", { busy: true });
  await told("agentServers", { busy: false, addresses: { ollama: "http://127.0.0.1:9998", lmstudio: "http://127.0.0.1:1234", llamacpp: "http://127.0.0.1:8080" } });
  assert.deepEqual([await ollama.inputValue(), await save.count()], ["http://127.0.0.1:9998", 0], "saved, as the setting has it");
});

test("Delete…'s question: Cancel has the keyboard, Escape and a press elsewhere close it, and the keyboard is back where it was asked", skip, async () => {
  await dashboard("open=1", ".recent-item:not(.queued-line)", 440, 900);
  const row = page.locator(".recent-item", { hasText: "Explain the build pipeline" });
  const ask = page.locator(".delete-ask");
  const at = () => page.evaluate(() => document.activeElement?.getAttribute("aria-label") ?? document.activeElement?.textContent?.slice(0, 40) ?? "");
  await row.hover();
  const more = row.getByRole("button", { name: "More Actions..." });
  const asked = async () => {
    await more.focus();
    await page.keyboard.press("Enter");
    await page.getByRole("menuitem", { name: /^Delete This Chat/ }).click();
    await ask.getByRole("button", { name: "Cancel" }).first().waitFor({ timeout: 5000 });
  };
  await asked();
  assert.equal(await at(), "Cancel");
  assert.ok(await ask.first().getByRole("alert").count(), "said to a screen reader");
  await page.keyboard.press("Escape");
  await ask.first().waitFor({ state: "detached", timeout: 5000 });
  assert.equal(await at(), "More Actions...");
  await asked();
  await page.locator(".tabs, [role=tablist]").first().click({ position: { x: 2, y: 2 } });
  await ask.first().waitFor({ state: "detached", timeout: 5000 });
});

test("a project you clicked keeps its buttons no longer than the pointer is on it; the keyboard shows them", skip, async () => {
  await dashboard("tab=projects", ".project", 440, 900);
  const shown = () => page.locator(".project-actions").evaluateAll((all) => all.map((e) => +getComputedStyle(e).opacity).filter((o) => o > 0).length);
  await page.locator(".project-name").first().click();
  await page.mouse.move(2, 890);
  assert.equal(await shown(), 0);
  await page.keyboard.press("Tab");
  assert.equal(await shown(), 1);
});

test("a chat's right-click menu stays clear of the page's scroll bar, its submenus too", skip, async () => {
  await dashboard("", ".session", 440, 700);
  const room = await page.evaluate(() => document.documentElement.clientWidth);
  assert.ok(room < 440, "the page scrolls");
  for (const x of [170, 178, 400]) {
    await page.locator(".session").first().evaluate((row, at) => {
      row.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: at, clientY: row.getBoundingClientRect().top + 20 }));
    }, x);
    const menu = page.locator(".toolbar-menu");
    await menu.first().waitFor({ timeout: 5000 });
    await menu.getByRole("menuitem", { name: /^Open In/ }).focus();
    await page.keyboard.press("ArrowRight");
    for (const box of await page.locator(".toolbar-menu, .toolbar-menu [role=menu]").all()) {
      const b = (await box.boundingBox())!;
      assert.ok(b.x >= 0 && b.x + b.width <= room + 0.5, `at ${x}: ${b.x} to ${b.x + b.width} of ${room}`);
    }
    await page.keyboard.press("Escape");
    await page.keyboard.press("Escape");
    await menu.first().waitFor({ state: "detached", timeout: 5000 });
  }
});

test("beside big Talpy nothing is cut off, however many states chats are in, and what he says is beside the words", skip, async () => {
  for (const width of [280, 300, 340, 440])
    for (const states of ["2,0,0,0,0", "0,2,0,1,0", "0,2,0,1,1", "1,1,0,1,1", "2,12,1,13,1"]) {
      await dashboard(`states=${states}`, ".td-count", width, 400);
      const at = `${states} at ${width} px`;
      const cut = await page.evaluate(() => {
        const stage = document.querySelector(".td-stage--hero")!.getBoundingClientRect();
        return [...document.querySelectorAll(".td-hero-headline, .td-count, .td-hero-ticker")].filter((e) => {
          const r = e.getBoundingClientRect();
          return r.height > 0 && (r.bottom > stage.bottom - 2 || r.right > stage.right);
        }).map((e) => e.textContent);
      });
      assert.deepEqual(cut, [], at);
      const words = await page.locator(".td-count").allTextContents();
      assert.equal(words.length, states.split(",").filter((n) => +n).length, at);
      assert.ok(words.every((w) => /^\d+ (needs? input|working|idle|at the usage limit|done)$/.test(w)), `${at}: ${words}`);
      // (their words only where there's room for them all; else in their tooltips)
      const short = await page.locator(".td-short").count();
      if (words.length === 5 && width === 280) assert.equal(short, 1, at);
      if (words.length < 3) assert.equal(short, 0, at);
      if (short) assert.deepEqual(await page.locator(".td-count").evaluateAll((all) => all.map((e) => (e as HTMLElement).title)), words, at);
    }
  await dashboard("states=2,2,0,1,1", ".td-count", 300, 400);
  await page.waitForFunction(() => {
    const b = document.querySelector<HTMLElement>(".td-stage--hero .td-bubble");
    return !!b && !b.hidden && b.textContent!.length > 15;
  }, undefined, { timeout: 15000 });
  await page.waitForTimeout(150);
  const over = await page.evaluate(() => {
    const b = document.querySelector(".td-stage--hero .td-bubble")!.getBoundingClientRect(), stage = document.querySelector(".td-stage--hero")!.getBoundingClientRect();
    const rows = [...document.querySelectorAll(".td-hero-headline, .td-count")].map((e) => e.getBoundingClientRect());
    return { words: rows.some((r) => r.right > b.left && r.left < b.right && r.bottom > b.top && r.top < b.bottom), inside: b.left >= stage.left && b.right <= stage.right && b.top >= stage.top };
  });
  assert.deepEqual(over, { words: false, inside: true });
});

test("the chats' pets in a narrow list: no name covers the next one's, and what flies up from a pet is inside their stage", skip, async () => {
  for (const width of [250, 320, 400]) {
    await dashboard("", ".td-stage--account .td-pet-tag", width);
    const seen = await page.evaluate(() => [...document.querySelectorAll(".td-stage--account")].map((stage) => {
      const names = [...stage.querySelectorAll(".td-pet-tag")].map((e) => e.getBoundingClientRect()).sort((a, b) => a.left - b.left);
      const pet = stage.querySelector(".td-pet-sheet")!.getBoundingClientRect(), box = pet.height / 1.5;   // (stage.ts canvasH)
      return { pets: names.length, over: names.some((n, i) => i > 0 && names[i - 1].right > n.left),
               above: (pet.top + box * 0.45 - stage.getBoundingClientRect().top) / box };
    }));
    assert.ok(seen.some((s) => s.pets >= 4), `${width} px: ${JSON.stringify(seen)}`);
    // (his bulb and "got it!" fly highest, 14/64 of his size over it)
    for (const s of seen) assert.ok(!s.over && s.above >= 14 / 64, `${width} px: ${JSON.stringify(s)}`);
  }
});

test("a narrow chat's header and working line: every tag and button in the view, nothing drawn over anything", skip, async () => {
  for (const [query, width] of [
    ["tags=1&rc=1", 600], ["tags=1&rc=1", 440], ["tags=1&rc=1&bookmarks=u1,m2", 300], ["bookmarks=u1,m2", 300], ["", 250],
    ["agent=acp:github-copilot-cli&usage=1", 340], ["agent=acp:github-copilot-cli&usage=1", 300],
  ] as const) {
    await load("chat.html", `theme=dark-2026&width=${width}&agents=0&tasks=0&${query}`, ".pane-ctx", width, 700);
    const at = `${query} at ${width} px`;
    const seen = await page.evaluate(() => {
      const view = document.querySelector(".chat-view")!.getBoundingClientRect(), box = (s: string) => document.querySelector(s)?.getBoundingClientRect();
      const out = [...document.querySelectorAll<HTMLElement>(".pane-folder > *, .pane-tabs > *, .pane-working > *")]
        .filter((e) => e.getClientRects().length && e.getBoundingClientRect().right > view.right - 8).map((e) => e.className || e.textContent);
      const words = box(".pane-working .grow"), next = [".pane-working-meta", ".pane-stop"].map((s) => box(`.pane-working ${s}`)).find((r) => r?.width);
      return { out, over: !!words && !!next && words.right > next.left, line: words?.height ?? 0, path: document.querySelector<HTMLElement>(".pane-path")!.title };
    });
    assert.deepEqual(seen.out, [], at);
    assert.equal(seen.over, false, at);
    assert.ok(seen.line < 30, `${at}: ${seen.line} px high`);
    assert.ok(seen.path.endsWith("/webapp"), at);
  }
  // (where there's room, in full: only what's in its tooltip goes)
  await load("chat.html", "theme=dark-2026&width=700&agents=0&tasks=0", ".pane-ctx", 700, 700);
  assert.ok(await page.locator(".pane-ctx-word").first().evaluate((e) => getComputedStyle(e).position === "static"));
});

test("nothing yet: the two buttons apart, every agent's way here, and the hosts' command named as the app has it; a stopped container's Start on one line", skip, async () => {
  await dashboard("empty=1", ".empty-actions");
  const [chat, agent] = await page.locator(".empty-actions .btn").evaluateAll((all) => all.map((b) => b.getBoundingClientRect().toJSON() as DOMRect));
  assert.ok(agent.left - chat.right >= 6, `${agent.left - chat.right} px apart`);
  assert.match((await page.locator(".empty").textContent())!, /Claude Code, Codex, Gemini CLI, GitHub Copilot.*Any other agent's show up once.*Show SSH Hosts and Containers…, in the toolbar\./);
  await dashboard("container=stopped", ".host-stopped");
  const line = (await page.locator(".host-stopped .link").boundingBox())!;
  assert.ok(line.height < 24, `Start is ${line.height} px high`);
});

test("VS Code on Windows: what it says, and no New Chat… to start what can't run there", skip, async () => {
  const starts = () => page.getByRole("button", { name: /New Chat|Add Agent/ }).count();
  const view = (query: string, ready: string) => load("harness.html", `theme=dark-2026&width=425&still=1&banner=0&${query}`, ready);
  await view("", ".session");
  assert.equal(await starts(), 1, "elsewhere: New Chat… in the header");
  await view("windows=1", ".msg");
  assert.match((await page.locator(".msg").allTextContents()).join(), /doesn't run on Windows yet/);
  assert.equal(await starts(), 0);
  assert.equal(await page.getByText("Looking for your chats").count(), 0, "nothing is looked for there");
});

test("Revoke's question: across the row under its rule, its two buttons together; Cancel has the keyboard, and Escape gives it back to Revoke", skip, async () => {
  for (const width of [440, 335]) {
    await dashboard("perms=1", ".week-rule", width, 760);
    const row = page.locator(".week-rule", { hasText: "Run “npm test" }).first(), ask = row.locator(".week-rule-ask");
    await row.getByRole("button", { name: "Revoke", exact: true }).click();
    const [box, line, revoke, cancel] = await Promise.all([ask, row, ask.getByRole("button", { name: "Revoke" }), ask.getByRole("button", { name: "Cancel" })].map((l) => l.boundingBox()));
    assert.ok(line!.width - box!.width <= 10, `${box!.width} of ${line!.width} px`);
    assert.equal(revoke!.y, cancel!.y, "on one line");
    const focused = () => page.evaluate(() => `${document.activeElement!.textContent!.slice(0, 20)} ${!!document.activeElement!.closest(".week-rule-ask")}`);
    assert.equal(await focused(), "Cancel true");
    await page.keyboard.press("Escape");
    await ask.waitFor({ state: "detached" });
    assert.equal(await focused(), "Revoke false");
  }
});

// (what an empty box says is a colour of the theme's that few themes made to be read: 2.3:1 in Dark 2026)
test("what an empty box says can be read in every theme: 4.5:1", skip, async () => {
  const BOXES: [string, string, string][] = [
    ["harness.html", "width=720&still=1&banner=0&shell=app&dialog=newchat", ".nc-task"],
    ["harness.html", "width=720&still=1&banner=0&shell=app&dialog=find", ".quick-input-box"],
    ["chat.html", "width=700&ask=question", ".pane-reply, .ask-own"],
  ];
  for (const theme of ["dark-2026", "light-2026", "dark-plus", "hc-black", "hc-light"]) {
    for (const [file, query, boxes] of BOXES) {
      await load(file, `theme=${theme}&${query}`, boxes, 720, 700);
      const low = await page.evaluate((selector) => {
        const g = Object.assign(document.createElement("canvas"), { width: 1, height: 1 }).getContext("2d", { willReadFrequently: true })!;
        const light = (px: Uint8ClampedArray) => [0.2126, 0.7152, 0.0722].reduce((sum, k, i) => {
          const c = px[i] / 255;
          return sum + k * (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
        }, 0);
        return [...document.querySelectorAll<HTMLElement>(selector)].map((box) => {
          const over = (color: string) => { g.fillStyle = color; g.fillRect(0, 0, 1, 1); return light(g.getImageData(0, 0, 1, 1).data); };
          const ground = over(getComputedStyle(box).backgroundColor), words = over(getComputedStyle(box, "::placeholder").color);
          return `${box.className} ${((Math.max(ground, words) + 0.05) / (Math.min(ground, words) + 0.05)).toFixed(2)}`;
        }).filter((x) => Number(x.split(" ").pop()) < 4.45);   // (a canvas holds whole numbers: a hair under what's drawn)
      }, boxes);
      assert.deepEqual(low, [], `${theme}, ${file}`);
    }
  }
});

test("a box you type in goes right to left while it holds Hebrew or Arabic, and in no other language says a direction", skip, async () => {
  await load("chat.html", "theme=dark-2026&width=500&idle=1", ".pane-reply", 500, 700);
  const box = page.locator(".pane-reply");
  await box.fill("Fix parse()");
  assert.equal(await box.getAttribute("dir"), null);
  await box.fill("\u05ea\u05e7\u05df parse()");
  assert.deepEqual(await box.evaluate((e) => [getComputedStyle(e).direction, getComputedStyle(e).unicodeBidi]), ["rtl", "plaintext"]);
  await box.fill("Fix parse()");
  assert.deepEqual(await box.evaluate((e) => [getComputedStyle(e).direction, getComputedStyle(e).unicodeBidi]), ["ltr", "normal"]);
});

test("a narrow chat: a made file's line has its whole name, its Open and Save As… over the line's end on hover", skip, async () => {
  await load("chat.html", "theme=dark-2026&width=300&made=video&idle=1&agents=0&tasks=0&tab=steps", ".pane-made-line", 300, 600);
  const names = page.locator(".pane-made-name");
  assert.equal(await names.count(), 2);
  for (const n of await names.all()) assert.ok(await n.evaluate((e) => e.scrollWidth <= e.clientWidth), (await n.textContent())!);
  await page.locator(".pane-made-line").first().hover();
  const save = page.locator(".pane-made-acts").first().getByRole("button", { name: "Save As…" });
  const [line, button] = [(await page.locator(".pane-made-line").first().boundingBox())!, (await save.boundingBox())!];
  assert.ok(button.x + button.width <= line.x + line.width && button.y >= line.y && button.y + button.height <= line.y + line.height, JSON.stringify([line, button]));
});

test("a reply's parts stand apart: a paragraph, a list, a quote and code, each from the one before", skip, async () => {
  await load("chat.html", "theme=dark-2026&width=500&idle=1&agents=0&tasks=0", ".md", 500, 700);
  await page.evaluate((text) => postMessage({ type: "conversation", answer: { ok: true, more: false, stamp: "parts", items: [{ kind: "claude", key: "parts", text, at: 0 }] } }, "*"),
    "One.\n\nTwo:\n- a\n- b\n\n1. c\n\n> d\n\n```\ne\n```\n\nThree.");
  await page.locator(".md ol").waitFor();
  const gaps = await page.locator(".md").last().evaluate((md) => [...md.children].slice(1).map((e, i) => e.getBoundingClientRect().top - md.children[i].getBoundingClientRect().bottom));
  assert.equal(gaps.length, 6);
  assert.ok(gaps.every((g) => g > 6), gaps.join(" "));
});
