// The app's New chat dialog (vscode/webview/components/NewChatDialog.tsx), drawn alone on a page of real Electron
// (vscode/dev/newChatHarness.tsx, bundled by vscode/esbuild.mjs --harness), its form a made-up one (dev/newChatForm.ts).
// Checked: it opens with the keyboard in the task; Tab goes round task → folder → where it opens → the chips → Start
// (→ its ▾ → Cancel → the account), never out of it; ← → pick where it opens; ↓ opens a menu on what's picked, ↑ ↓ and
// Enter pick, Escape closes the menu alone; Enter in the task starts it with what's picked (Shift+Enter: a new line),
// Escape cancels with the task kept in its answer; no key reaches the page; with no folder known Start waits, Choose a
// folder… asks the app and takes what it picked, a host's Type a Folder… takes a full path only; a click on the dimmed
// page keeps it; at 380 px it and its menus stay in the window. Its look: the renders of the work folder (light, dark).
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

interface Post { type: string; id: number; newChat?: Record<string, unknown> }
type Win = { seen: { posts: Post[]; keys: string[] }; showNewChat(): void };

let root = "";
let app: ElectronApplication;
let page: Page;

before(async () => {
  if (skip.skip) return;
  const built = spawnSync(process.execPath, [path.join(VSCODE, "esbuild.mjs"), "--harness"], { cwd: VSCODE, encoding: "utf8" });
  assert.equal(built.status, 0, built.stderr);
  root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "talpy-den-new-chat-")));
  fs.writeFileSync(path.join(root, "package.json"), JSON.stringify({ name: "new-chat-harness", main: "main.js" }));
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
}, { timeout: 120000 });

after(async () => {
  await app?.close();
  if (root) fs.rmSync(root, { recursive: true, force: true });
});

// The page, its window w × h (a window never shown is 1 x 1), the dialog shown with the form's query
const load = async (query = "", w = 900, h = 700) => {
  await app.evaluate(({ BrowserWindow }, s) => BrowserWindow.getAllWindows()[0].setContentSize(s[0], s[1]), [w, h]);
  await page.goto(`${pathToFileURL(path.join(VSCODE, "dev", "newChatHarness.html")).href}?${query}`);
  await page.waitForFunction((s) => innerWidth === s[0] && innerHeight === s[1], [w, h]);
  await page.locator(".new-chat").waitFor({ timeout: 20000 });
  await page.waitForFunction(() => document.activeElement?.classList.contains("nc-task"));
};
const seen = () => page.evaluate(() => (window as unknown as Win).seen);
const answers = async () => (await seen()).posts.filter((p) => p.type === "dialogAnswer").map((p) => p.newChat);
// (what has the keyboard: a menu's control by its menu, where it opens by its place, else its class)
const on = () => page.evaluate(() => {
  const a = document.activeElement as HTMLElement | null;
  if (!a || a === document.body) return "(the page)";
  return a.dataset.menu ? `menu:${a.dataset.menu}` : a.dataset.place ?? (a.id || a.className);
});

test("the keyboard: in the task as it opens; Tab round its controls in order, never out of it; ← → where it opens", skip, async () => {
  await load();
  const order: string[] = [];
  for (let i = 0; i < 10; i++) {
    await page.keyboard.press("Tab");
    order.push(await on());
  }
  assert.deepEqual(order, ["menu:folder", "talpy", "menu:model", "menu:effort", "menu:mode", "btn nc-start joined", "menu:later", "btn secondary",
    "menu:account", "nc-task"]);
  await page.keyboard.press("Shift+Tab");
  assert.equal(await on(), "menu:account");
  for (const k of ["Tab", "Tab", "Tab"]) await page.keyboard.press(k);
  assert.equal(await on(), "talpy");
  await page.keyboard.press("ArrowRight");
  assert.deepEqual([await on(), await page.locator('[data-place="terminal"]').getAttribute("aria-checked")], ["terminal", "true"]);
  await page.keyboard.press("ArrowLeft");
  await page.keyboard.press("ArrowLeft");
  assert.equal(await on(), "panel", "round");
  assert.deepEqual((await seen()).keys, [], "no key reached the page");
});

test("a menu: ↓ opens it on what's picked, ↑ ↓ Enter pick, Escape closes it alone; a click picks too", skip, async () => {
  await load();
  await page.keyboard.press("Tab");
  await page.keyboard.press("ArrowDown");
  assert.equal(await page.locator(".nc-menu").count(), 1);
  assert.equal(await page.locator(".nc-menu-row.active .nc-menu-label").textContent(), "~/projects/webapp");
  assert.equal(await page.locator('[data-menu="folder"]').getAttribute("aria-expanded"), "true");
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Enter");
  assert.equal(await page.locator(".nc-menu").count(), 0);
  assert.deepEqual([await page.locator(".nc-select .nc-text").textContent(), await on()], ["~/projects/api", "menu:folder"]);
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Escape");
  assert.deepEqual([await page.locator(".nc-menu").count(), await page.locator(".new-chat").count()], [0, 1]);
  await page.locator('[data-menu="mode"]').click();
  await page.locator(".nc-menu-row", { hasText: "Plan mode" }).click();
  assert.equal(await page.locator('[data-menu="mode"] .nc-text').textContent(), "Plan mode");
  // a click elsewhere closes it; on the dimmed page it keeps the dialog
  await page.locator('[data-menu="model"]').click();
  await page.mouse.click(20, 680);
  assert.deepEqual([await page.locator(".nc-menu").count(), await page.locator(".new-chat").count(), await answers()], [0, 1, []]);
});

test("Enter in the task starts it with what's picked, Shift+Enter is a new line; Escape cancels, the task in its answer", skip, async () => {
  await load();
  await page.keyboard.type("Fix it");
  await page.keyboard.press("Shift+Enter");
  await page.keyboard.type("now");
  await page.keyboard.press("Enter");
  await page.locator(".new-chat").waitFor({ state: "detached", timeout: 5000 });
  assert.deepEqual(await answers(), [{ go: true, account: 0, task: "Fix it\nnow", folder: { kind: "listed", index: 0 }, place: "talpy", when: "now",
    model: "opus", effort: "xhigh", mode: "auto" }]);
  assert.equal(await on(), "before", "the keyboard back where it was");
  await page.evaluate(() => (window as unknown as Win).showNewChat());
  await page.locator(".new-chat").waitFor();
  await page.keyboard.type("Later");
  await page.keyboard.press("Escape");
  await page.locator(".new-chat").waitFor({ state: "detached", timeout: 5000 });
  assert.deepEqual((await answers())[1], { go: false, account: 0, task: "Later", folder: { kind: "listed", index: 0 }, place: "talpy", when: "now",
    model: "opus", effort: "xhigh", mode: "auto" });
  assert.deepEqual((await seen()).keys, [], "no key reached the page");
});

test("no folder known: Start waits; Choose a Folder… takes the folder picked; a host's Type a Folder… a full path only", skip, async () => {
  await load("folders=0");
  assert.equal(await page.locator(".nc-start").isDisabled(), true);
  await page.keyboard.press("Enter");
  assert.deepEqual(await answers(), [], "Enter waits too");
  await page.locator(".nc-none .nc-prominent").click();
  await page.locator(".nc-select .nc-text", { hasText: "~/projects/new-thing" }).waitFor({ timeout: 5000 });
  assert.ok((await seen()).posts.some((p) => p.type === "dialogChoose"), "the app's folder dialog asked");
  await page.locator(".nc-start").click();
  assert.deepEqual((await answers()).map((a) => a?.folder), [{ kind: "chosen", path: "/home/alice/projects/new-thing" }]);
  await load("host=1");
  assert.deepEqual(await page.locator(".nc-seg-item").allTextContents(), ["Talpy Chat", "Terminal"], "what works there");
  await page.locator(".nc-none .nc-prominent").click();
  assert.equal(await on(), "nc-typed");
  await page.keyboard.type("proj");
  await page.keyboard.press("Enter");
  assert.equal(await page.locator(".nc-typed").getAttribute("aria-invalid"), "true");
  assert.deepEqual(await answers(), [], "not a full path: nothing");
  await page.locator(".nc-typed").fill("~/proj");
  await page.keyboard.press("Enter");
  await page.locator(".new-chat").waitFor({ state: "detached", timeout: 5000 });
  assert.deepEqual((await answers()).map((a) => [a?.account, a?.folder]), [[2, { kind: "typed", text: "~/proj" }]]);
});

test("a task with no window, after the limit resets: Start's ▾", skip, async () => {
  await load("limit=1");
  await page.locator('[data-menu="later"]').click();
  assert.equal(await page.locator(".nc-menu-row.disabled").count(), 3, "no task yet: none of them");
  await page.keyboard.press("Escape");
  await page.locator(".nc-task").fill("Fix the flaky test");
  await page.locator('[data-menu="later"]').click();
  await page.locator(".nc-menu-row", { hasText: "Start After the Limit Resets" }).click();
  assert.deepEqual((await answers()).map((a) => [a?.when, a?.task]), [["queue", "Fix the flaky test"]]);
});

test("at 380 px it and its menus stay in the window", skip, async () => {
  await load("", 380, 700);
  const inside = async (selector: string) => {
    const box = (await page.locator(selector).boundingBox())!;
    assert.ok(box.x >= 0 && box.x + box.width <= 380 && box.y >= 0 && box.y + box.height <= 700, `${selector}: ${JSON.stringify(box)}`);
  };
  await inside(".new-chat");
  for (const menu of ["account", "folder", "mode"]) {
    await page.locator(`[data-menu="${menu}"]`).click();
    await inside(".nc-menu");
    await page.keyboard.press("Escape");
  }
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, "nothing wider than the window");
});

// An agent not installed here: listed under Not installed (it can be picked); picked, it says so in plain words (not
// as a problem) with its ways in, Start held back; each way asks the core (dialogSetup), and the window's focus back
// asks a Check Again of its own; npx not found there: no Run with npx; no command confirmed: Install Page; Claude
// where claude isn't installed: Install… and Check Again, never npx
test("a missing agent: its ways in, in plain words; each asks the core; the focus back checks again", skip, async () => {
  await load("agents=1");
  await page.locator('[data-menu="agent"]').click();
  assert.deepEqual([await page.locator(".nc-menu-heading").allTextContents(), await page.locator(".nc-menu-row", { hasText: "Codex" }).getAttribute("class")],
    [["Not installed"], "nc-menu-row"]);
  await page.locator(".nc-menu-row", { hasText: "Codex" }).click();
  const ways = () => page.locator(".nc-ways .nc-pick").allTextContents();
  assert.deepEqual([await ways(), await page.locator(".nc-note.problem").count(), await page.locator(".nc-start").isDisabled()], [["Install…", "Run with npx", "Check Again"], 0, true]);
  assert.deepEqual(await page.locator(".nc-control .nc-hint").allTextContents(),
    ["Codex isn't installed on this computer.", "Starts Codex 0.10.0 from the npm registry when a chat starts. npx keeps a copy in its cache; nothing else is installed."]);
  for (const way of ["Install…", "Run with npx", "Check Again"]) await page.locator(".nc-ways .nc-pick", { hasText: way }).click();
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  const asked = async () => (await seen()).posts.filter((m) => m.type === "dialogSetup").map((m) => (m as unknown as { setup: unknown }).setup);
  assert.deepEqual(await asked(), [{ agent: 6, account: -1, act: "install" }, { agent: 6, account: -1, act: "runner" }, { agent: 6, account: -1, act: "check" },
    { agent: 6, account: -1, act: "check", auto: true }]);
  await load("agents=1&agent=6&npx=0&looked=1");
  assert.deepEqual([await ways(), await page.locator(".nc-control .nc-hint").nth(1).textContent()],
    [["Install…", "Check Again"], "Not found: Talpy Den looked for codex-acp on its PATH, in ~/.local/bin, ~/.npm-global/bin, ~/.bun/bin, ~/.opencode/bin, ~/.volta/bin and the Node folders of fnm and nvm."]);
  await load("agents=1&agent=7");
  assert.deepEqual(await ways(), ["Install Page", "Check Again"]);
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await load("agents=1");
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  assert.deepEqual(await asked(), [], "Claude here, installed: nothing checked as the focus comes back");
  await load("claude=0&cli=0");
  assert.deepEqual([await ways(), await page.locator(".nc-control .nc-hint").first().textContent(), await page.locator(".nc-why").count()],
    [["Install…", "Check Again"], "Claude Code isn't installed on this computer.", 0]);
  await page.locator(".nc-ways .nc-pick", { hasText: "Install…" }).click();
  assert.deepEqual(await asked(), [{ agent: 0, account: -1, act: "install" }]);
});

// Agents found while it's open (a newer form): the Agent menu comes, what's typed and picked stays
test("agents found while it's open: the Agent menu comes, the task typed and the folder picked stay", skip, async () => {
  await load("");
  assert.equal(await page.locator('[data-menu="agent"]').count(), 0, "Claude alone: no Agent menu");
  await page.locator(".nc-task").fill("Fix the flaky test");
  await page.locator('[data-menu="folder"]').click();
  await page.locator(".nc-menu-row", { hasText: "~/projects/api" }).click();
  await page.evaluate(() => (window as unknown as Win & { tellForm(q: string): void }).tellForm("agents=1"));
  await page.locator('[data-menu="agent"]').waitFor();
  assert.deepEqual([await page.locator('[data-menu="agent"] .nc-text').textContent(), await page.locator(".nc-task").inputValue(),
    await page.locator(".nc-select .nc-text").textContent()], ["Claude", "Fix the flaky test", "~/projects/api"]);
  await page.locator('[data-menu="agent"]').click();
  assert.deepEqual(await page.locator(".nc-menu-row .nc-menu-label").allTextContents(), ["Claude", "Gemini CLI", "goose", "Qwen Code", "Codex", "Cursor"]);
});

// No Claude account: Claude greyed, why under Start (with the machines still checked, once a form names them), nothing
// else to pick yet (the task's hint names no one); an agent found (a newer form naming it) takes its place, the task
// typed kept; nothing to start once all answered (a newer form, over): it closes as Cancel does, the task typed in its
// answer
test("no Claude account: it opens all the same, Claude greyed with why; an agent found moves it there; none: it closes", skip, async () => {
  await load("claude=0");
  assert.deepEqual([await page.locator('[data-menu="agent"]').count(), await page.locator(".nc-fields").isVisible(), await page.locator(".nc-start").isDisabled(),
    await page.locator(".nc-why").textContent(), await page.locator(".nc-task").getAttribute("placeholder")],
    [0, false, true, "No Claude Code account found yet", "What should the agent do? (optional)"]);
  await page.evaluate(() => (window as unknown as Win & { tellForm(q: string): void }).tellForm("claude=0&checking=1"));
  await page.locator(".nc-why", { hasText: "Checking" }).waitFor();
  assert.equal(await page.locator(".nc-why").textContent(), "No Claude Code account found yet. Checking gpu-lab for other coding agents…", "machines still checked: said under Start");
  await page.locator(".nc-task").fill("Fix the flaky test");
  await page.evaluate(() => (window as unknown as Win & { tellForm(q: string): void }).tellForm("claude=0&agents=1&agent=1"));
  await page.locator('[data-menu="agent"]').waitFor();
  assert.deepEqual([await page.locator('[data-menu="agent"] .nc-text').textContent(), await page.locator('[data-menu="account"] .nc-text').textContent(),
    await page.locator(".nc-task").inputValue(), await page.locator(".nc-start").isDisabled()], ["Gemini CLI", "This computer", "Fix the flaky test", false]);
  await load("claude=0");
  await page.locator(".nc-task").fill("Fix the flaky test");
  await page.evaluate(() => (window as unknown as Win & { tellForm(q: string): void }).tellForm("claude=0&over=1"));
  await page.locator(".new-chat").waitFor({ state: "detached", timeout: 5000 });
  assert.deepEqual((await answers()).map((a) => [a?.go, a?.task]), [[false, "Fix the flaky test"]]);
});

test("another agent: the Agent menu (one found nowhere greyed, why), its machines in the account's place, Talpy Chat alone; Sign In…", skip, async () => {
  await load("agents=1");
  const order: string[] = [];
  for (let i = 0; i < 11; i++) {
    await page.keyboard.press("Tab");
    order.push(await on());
  }
  assert.deepEqual(order, ["menu:folder", "talpy", "menu:model", "menu:effort", "menu:mode", "btn nc-start joined", "menu:later", "btn secondary",
    "menu:agent", "menu:account", "nc-task"], "the agent after Cancel, before the account");
  assert.equal(await page.locator('[data-menu="agent"] .nc-text').textContent(), "Claude");
  // ↓ opens it on Claude; ↓ ↓ skip goose (found nowhere: greyed, why); Enter picks
  await page.locator('[data-menu="agent"]').focus();
  await page.keyboard.press("ArrowDown");
  assert.deepEqual(await page.locator(".nc-menu-row .nc-menu-label").allTextContents(), ["Claude", "Gemini CLI", "goose", "Qwen Code", "Codex", "Cursor"]);
  assert.deepEqual(await page.locator(".nc-menu-row.disabled").allTextContents(), ["gooseNot installed on this computer"]);
  assert.equal(await page.locator(".nc-menu-row", { hasText: "Qwen Code" }).textContent(), "Qwen CodeSign in first", "why, and it can be picked");
  assert.equal(await page.locator(".nc-menu-row.active .nc-menu-label").textContent(), "Claude");
  assert.match((await page.locator(".nc-menu-row img").first().getAttribute("src")) ?? "", /^data:image\/svg\+xml;base64,/, "an agent's icon: an image");
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("ArrowDown");
  assert.equal(await page.locator(".nc-menu-row.active .nc-menu-label").textContent(), "Qwen Code", "past goose");
  await page.keyboard.press("ArrowUp");
  await page.keyboard.press("Enter");
  // Gemini CLI: on This computer (its machines in the account's place), Talpy Chat alone, nothing of Claude's options
  assert.deepEqual([await page.locator('[data-menu="agent"] .nc-text').textContent(), await page.locator('[data-menu="account"] .nc-text').textContent()],
    ["Gemini CLI", "This computer"]);
  assert.deepEqual(await page.locator(".nc-seg-item").allTextContents(), ["Talpy Chat"]);
  assert.deepEqual([await page.locator(".nc-chip").count(), await page.locator(".nc-start-more").count()], [0, 0]);
  assert.equal(await page.locator(".nc-task").getAttribute("placeholder"), "What should Gemini CLI do? (optional)");
  await page.locator('[data-menu="account"]').click();
  assert.deepEqual(await page.locator(".nc-menu-row .nc-menu-label").allTextContents(), ["This computer", "gpu-lab"]);
  await page.keyboard.press("Escape");
  await page.locator(".nc-task").fill("Fix the flaky test");
  await page.keyboard.press("Enter");
  await page.locator(".new-chat").waitFor({ state: "detached", timeout: 5000 });
  assert.deepEqual(await answers(), [{ go: true, account: 1, agent: "acp:gemini", task: "Fix the flaky test", folder: { kind: "listed", index: 0 }, place: "talpy",
    when: "now", model: "opus", effort: "xhigh", mode: "auto" }]);

  // Qwen Code asks for a sign-in there: Start waits, why, and its Sign In… answers for it (nothing starts)
  await load("agents=1&agent=5");
  assert.deepEqual([await page.locator(".nc-start").isDisabled(), await page.locator(".nc-note.problem").textContent()], [true, "Sign in first"]);
  await page.locator(".nc-pick", { hasText: "Sign In…" }).click();
  await page.locator(".new-chat").waitFor({ state: "detached", timeout: 5000 });
  assert.deepEqual((await answers()).map((a) => [a?.go, a?.signIn, a?.agent, a?.account]), [[false, true, "acp:qwen-code", 5]]);
  assert.deepEqual((await seen()).keys, [], "no key reached the page");

  // at 380 px: its title line and both menus stay in the window
  await load("agents=1", 380, 700);
  for (const menu of ["agent", "account"]) {
    await page.locator(`[data-menu="${menu}"]`).click();
    const box = (await page.locator(".nc-menu").boundingBox())!;
    assert.ok(box.x >= 0 && box.x + box.width <= 380, `${menu}: ${JSON.stringify(box)}`);
    await page.keyboard.press("Escape");
  }
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, "nothing wider than the window");
});

// An agent not installed here: listed under Not installed (it can be picked); picked, it says so in plain words (not
// as a problem) with its ways in, Start held back; each way asks the core (dialogSetup), and the window's focus back
// asks a Check Again of its own; npx not found there: no Run with npx; no command confirmed: Install Page; Claude
// where claude isn't installed: Install… and Check Again, never npx
test("a missing agent: its ways in, in plain words; each asks the core; the focus back checks again", skip, async () => {
  await load("agents=1");
  await page.locator('[data-menu="agent"]').click();
  assert.deepEqual([await page.locator(".nc-menu-heading").allTextContents(), await page.locator(".nc-menu-row", { hasText: "Codex" }).getAttribute("class")],
    [["Not installed"], "nc-menu-row"]);
  await page.locator(".nc-menu-row", { hasText: "Codex" }).click();
  const ways = () => page.locator(".nc-ways .nc-pick").allTextContents();
  assert.deepEqual([await ways(), await page.locator(".nc-note.problem").count(), await page.locator(".nc-start").isDisabled()], [["Install…", "Run with npx", "Check Again"], 0, true]);
  assert.deepEqual(await page.locator(".nc-control .nc-hint").allTextContents(),
    ["Codex isn't installed on this computer.", "Starts Codex 0.10.0 from the npm registry when a chat starts. npx keeps a copy in its cache; nothing else is installed."]);
  for (const way of ["Install…", "Run with npx", "Check Again"]) await page.locator(".nc-ways .nc-pick", { hasText: way }).click();
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  const asked = async () => (await seen()).posts.filter((m) => m.type === "dialogSetup").map((m) => (m as unknown as { setup: unknown }).setup);
  assert.deepEqual(await asked(), [{ agent: 6, account: -1, act: "install" }, { agent: 6, account: -1, act: "runner" }, { agent: 6, account: -1, act: "check" },
    { agent: 6, account: -1, act: "check", auto: true }]);
  await load("agents=1&agent=6&npx=0&looked=1");
  assert.deepEqual([await ways(), await page.locator(".nc-control .nc-hint").nth(1).textContent()],
    [["Install…", "Check Again"], "Not found: Talpy Den looked for codex-acp on its PATH, in ~/.local/bin, ~/.npm-global/bin, ~/.bun/bin, ~/.opencode/bin, ~/.volta/bin and the Node folders of fnm and nvm."]);
  await load("agents=1&agent=7");
  assert.deepEqual(await ways(), ["Install Page", "Check Again"]);
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await load("agents=1");
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  assert.deepEqual(await asked(), [], "Claude here, installed: nothing checked as the focus comes back");
  await load("claude=0&cli=0");
  assert.deepEqual([await ways(), await page.locator(".nc-control .nc-hint").first().textContent(), await page.locator(".nc-why").count()],
    [["Install…", "Check Again"], "Claude Code isn't installed on this computer.", 0]);
  await page.locator(".nc-ways .nc-pick", { hasText: "Install…" }).click();
  assert.deepEqual(await asked(), [{ agent: 0, account: -1, act: "install" }]);
});
