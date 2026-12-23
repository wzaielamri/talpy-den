// The app's New chat dialog (vscode/webview/components/NewChatDialog.tsx), drawn alone on a page of real Electron
// (vscode/dev/newChatHarness.tsx, bundled by vscode/esbuild.mjs --harness), its form a made-up one (dev/newChatForm.ts).
// Checked: it opens with the keyboard in the task; Tab goes round task → folder → where it opens → the chips → Start
// (→ its ▾ → Cancel → the agent → the machine), never out of it; ← → pick where it opens; ↓ opens a menu on what's
// picked, ↑ ↓ and Enter pick, Escape closes the menu alone; Enter in the task starts it with what's picked (Shift+Enter:
// a new line), Escape cancels with the task kept in its answer; no key reaches the page; with no folder known Start
// waits, Choose a Folder… asks the app and takes what it picked, a host's Type a Folder… takes a full path only; the
// Agent menu lists what's ready on the machine picked, then Add Agent…; the models an agent offers, starred first,
// searched where there are many; a click on the dimmed page keeps it; at 380 px it and its menus stay in the window.
// The window is never shown; it needs no display (Chromium's headless platform).

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { pathToFileURL } from "node:url";
import { after, before, test } from "node:test";
import { _electron, type ElectronApplication, type Page } from "playwright-core";
import { entryId } from "../../core/src/shared/newChat";

const APP = path.resolve(__dirname, "..", "..");
const VSCODE = path.resolve(APP, "..", "vscode");
const ELECTRON: string = require("electron");
const skip = { skip: fs.existsSync(ELECTRON) ? false : "no Electron binary (run node node_modules/electron/install.js)" };

interface Post { type: string; id: number; newChat?: Record<string, unknown>; star?: unknown }
type Win = { seen: { posts: Post[]; keys: string[] }; showNewChat(): void; tellForm(query: string): void };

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
const HERE = entryId("", "Claude (work)");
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
  for (let i = 0; i < 11; i++) {
    await page.keyboard.press("Tab");
    order.push(await on());
  }
  assert.deepEqual(order, ["menu:folder", "talpy", "menu:model", "menu:effort", "menu:mode", "btn nc-start joined", "menu:later", "btn secondary",
    "menu:agent", "menu:machine", "nc-task"]);
  await page.keyboard.press("Shift+Tab");
  assert.equal(await on(), "menu:machine");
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
  assert.deepEqual(await answers(), [{ go: true, machine: "", entry: HERE, task: "Fix it\nnow", folder: { kind: "listed", path: "/home/alice/projects/webapp" }, place: "talpy", when: "now",
    model: "opus", effort: "xhigh", mode: "auto" }]);
  assert.equal(await on(), "before", "the keyboard back where it was");
  await page.evaluate(() => (window as unknown as Win).showNewChat());
  await page.locator(".new-chat").waitFor();
  await page.keyboard.type("Later");
  await page.keyboard.press("Escape");
  await page.locator(".new-chat").waitFor({ state: "detached", timeout: 5000 });
  assert.deepEqual((await answers())[1], { go: false, machine: "", entry: HERE, task: "Later", folder: { kind: "listed", path: "/home/alice/projects/webapp" }, place: "talpy", when: "now",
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
  await load("entry=4");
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
  assert.deepEqual((await answers()).map((a) => [a?.machine, a?.folder]), [["gpu-lab", { kind: "typed", text: "~/proj" }]]);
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
  for (const menu of ["agent", "machine", "folder", "mode"]) {
    await page.locator(`[data-menu="${menu}"]`).click();
    await inside(".nc-menu");
    await page.keyboard.press("Escape");
  }
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, "nothing wider than the window");
});

// Whatever is picked, the same rows in the same order (where it opens only where there's a choice) and the controls at
// one place; an agent whose models aren't known says when they come
// A window as high as a menu fits neither under its button nor over it: where there's more room, as high as that is
test("a menu higher than the room under and over its button scrolls in itself, the window never", skip, async () => {
  for (const h of [700, 600, 560, 480, 400]) {
    await load("", 560, h);
    await page.locator('[data-menu="mode"]').click();
    const m = await page.evaluate(() => {
      const r = document.querySelector(".nc-menu")!.getBoundingClientRect(), page = document.documentElement;
      return { top: r.top >= 0, bottom: r.bottom <= innerHeight, high: r.height > 120, scrolls: page.scrollHeight > page.clientHeight || page.scrollWidth > page.clientWidth };
    });
    assert.deepEqual(m, { top: true, bottom: true, high: true, scrolls: false }, `${h} px high`);
  }
});

test("the same rows for every agent, the controls at one place", skip, async () => {
  const rows = () => page.locator(".nc-fields > .nc-label").evaluateAll((ls) => ls.map((l) => [...l.childNodes].filter((n) => n.nodeType === 3).map((n) => n.textContent).join("")));
  const at = () => page.locator(".nc-fields > .nc-control").first().evaluate((c) => Math.round(c.getBoundingClientRect().left));
  const chips = () => page.locator(".nc-chip .nc-text").allTextContents();
  await load();
  const claude = await at();
  assert.deepEqual([await rows(), await chips()], [["Folder", "Open in", "Starts with"], ["Opus", "Extra high effort", "Auto mode"]]);
  await load("entry=2");
  assert.deepEqual([await rows(), await at(), await chips()], [["Folder", "Starts with"], claude, ["Default model", "Default effort", "Default mode"]]);
  await load("entry=5");
  assert.deepEqual([await rows(), await at(), await chips()], [["Folder", "Starts with"], claude, []]);
  assert.equal(await page.locator(".nc-chips .nc-hint").textContent(), "Any models and modes it offers show here after its first chat on this machine.");
});

// The Agent menu: what's ready on the machine picked, the same icon for each, the default marked, Add Agent… last. The
// Machine menu: the same agent there, where it's ready there too. Another agent: Talpy Chat alone, nothing of Claude's
test("the agent and the machine: what's ready there; another agent starts with its own", skip, async () => {
  await load();
  const agent = page.locator('[data-menu="agent"]');
  const machine = page.locator('[data-menu="machine"]');
  const labels = () => page.locator(".nc-menu-row .nc-menu-label").allTextContents();
  await agent.focus();
  await page.keyboard.press("ArrowDown");
  assert.deepEqual(await labels(), ["Claude (work)", "Claude (personal)", "GitHub Copilot", "Work models (OpenCode)", "Add Agent…"]);
  assert.deepEqual(await page.locator(".nc-menu-row .nc-menu-detail").allTextContents(), ["Default"]);
  assert.equal(new Set(await page.locator(".nc-menu-row .nc-menu-icon").evaluateAll((els) => els.map((e) => e.innerHTML))).size, 1, "one icon for all of them");
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Enter");
  assert.deepEqual([await agent.locator(".nc-text").textContent(), await on(), await page.locator(".nc-start-more").count()], ["GitHub Copilot", "menu:agent", 0]);
  assert.equal(await page.locator(".nc-task").getAttribute("placeholder"), "What should GitHub Copilot do? (optional)");
  // a machine without it: the default one there, its folder typed there
  await machine.click();
  assert.deepEqual(await labels(), ["This computer", "gpu-lab", "build-box", "web on gpu-lab"]);
  await page.locator(".nc-menu-row", { hasText: /^gpu-lab/ }).click();
  assert.deepEqual([await agent.locator(".nc-text").textContent(), await machine.locator(".nc-text").textContent()], ["Claude (work)", "gpu-lab"]);
  await agent.click();
  assert.deepEqual(await labels(), ["Claude (work)", "Gemini CLI", "Add Agent…"]);
  await page.keyboard.press("Escape");
  // back here, with Copilot, its model picked: the answer says all of it
  await machine.click();
  await page.locator(".nc-menu-row", { hasText: "This computer" }).click();
  await agent.click();
  await page.locator(".nc-menu-row", { hasText: "GitHub Copilot" }).click();
  await page.locator('[data-menu="model"]').click();
  await page.locator(".nc-menu-row", { hasText: "gpt-5-mini" }).click();
  await page.locator(".nc-task").fill("Fix the flaky test");
  await page.keyboard.press("Enter");
  await page.locator(".new-chat").waitFor({ state: "detached", timeout: 5000 });
  assert.deepEqual(await answers(), [{ go: true, machine: "", entry: entryId("", "acp:github-copilot-cli"), task: "Fix the flaky test",
    folder: { kind: "listed", path: "/home/alice/projects/webapp" }, place: "talpy", when: "now", model: "gpt-5-mini", effort: "", mode: "" }]);
  assert.deepEqual((await seen()).keys, [], "no key reached the page");
});

// A machine with nothing ready: so, or that it's still looked at, with Add Agent… (its answer keeps the task)
test("a machine with nothing ready: it says so, with Add Agent…", skip, async () => {
  await load();
  await page.locator(".nc-task").fill("Fix the flaky test");
  const go = async (name: string | RegExp) => {
    await page.locator('[data-menu="machine"]').click();
    await page.locator(".nc-menu-row", { hasText: name }).click();
  };
  await go("build-box");
  assert.deepEqual([await page.locator(".nc-nobody .nc-hint").textContent(), await page.locator(".nc-start").isDisabled(), await page.locator(".nc-fields").isVisible()],
    ["Checking…", true, false]);
  await go("web on gpu-lab");
  assert.match((await page.locator(".nc-nobody .nc-hint").textContent()) ?? "", /^No agent is ready /);
  await page.keyboard.press("Enter");
  assert.deepEqual(await answers(), [], "Enter starts nothing");
  await page.locator(".nc-nobody .nc-pick", { hasText: "Add Agent…" }).click();
  await page.locator(".new-chat").waitFor({ state: "detached", timeout: 5000 });
  assert.deepEqual((await answers()).map((a) => [a?.go, a?.add, a?.machine, a?.entry, a?.task]), [[false, true, "docker:web@gpu-lab", "", "Fix the flaky test"]]);
});

// An agent you added that waits for its adapter: said where nothing is ready, and in the Agent menu beside what is, whole
test("an agent whose adapter isn't there: said, with Add Agent… to install it, whole at 380 px too", skip, async () => {
  const needs = "Codex needs its adapter before it can start on this computer. Choose Add Agent… to install it.";
  await load("none=1&needs=1", 380);
  assert.equal(await page.locator(".nc-nobody .nc-hint").textContent(), needs);
  assert.equal(await page.locator(".nc-nobody .nc-pick", { hasText: "Add Agent…" }).count(), 1);
  for (const w of [380, 900]) {
    await load("needs=1", w);
    await page.locator('[data-menu="agent"]').click();
    const row = page.locator(".nc-menu-row.disabled .nc-menu-label");
    assert.deepEqual([await row.allTextContents(), await page.locator(".nc-menu-row .nc-menu-label").last().textContent()], [[needs], "Add Agent…"]);
    assert.ok(await row.evaluate((e) => e.scrollWidth <= e.clientWidth), `cut off at ${w} px`);
    await row.click();
    assert.equal(await page.locator(".nc-menu").count(), 1, "nothing to pick");
  }
  // (a window too low for the box: it scrolls down, never sideways)
  await load("needs=1", 380, 420);
  await page.locator('[data-menu="agent"]').click();
  assert.ok(await page.locator(".new-chat-block").evaluate((e) => e.scrollHeight > e.clientHeight && e.scrollWidth <= e.clientWidth));
});

// Agents that come in while it's open (a newer form): what's typed and picked stays; nothing picked yet: the default
test("a newer form: what's typed and picked stays; with nothing ready before, the default comes in", skip, async () => {
  await load("accounts=1");
  await page.locator(".nc-task").fill("Fix the flaky test");
  await page.locator('[data-menu="folder"]').click();
  await page.locator(".nc-menu-row", { hasText: "~/projects/api" }).click();
  assert.equal(await page.locator('[data-menu="machine"]').count(), 0, "one machine: no menu of them");
  const tell = (query: string) => page.evaluate((q) => (window as unknown as Win).tellForm(q), query);
  await tell("entry=0");
  await page.locator('[data-menu="machine"]').waitFor();
  assert.deepEqual([await page.locator(".nc-task").inputValue(), await page.locator(".nc-select .nc-text").textContent()], ["Fix the flaky test", "~/projects/api"]);
  await load("none=1");
  await page.locator(".nc-task").fill("Fix the flaky test");
  assert.equal(await page.locator('[data-menu="agent"] .nc-text').textContent(), "No agent");
  await tell("entry=0");
  await page.waitForFunction(() => document.querySelector('[data-menu="agent"] .nc-text')?.textContent === "Claude (work)");
  assert.deepEqual([await page.locator(".nc-task").inputValue(), await page.locator(".nc-start").isDisabled()], ["Fix the flaky test", false]);
});

// Continue With…'s: a long title and a long task: the agent's and the machine's names whole, under the title, and the task
// from its first line, the caret at its end
test("a chat's summary as the task: read from its first line; a long title cuts neither the agent's name nor the machine's", skip, async () => {
  await load(new URLSearchParams({ title: "Continue “Keep the parser's last line” with…", task: Array.from({ length: 60 }, (_, i) => `Line ${i + 1}`).join("\n") }).toString(), 440);
  assert.deepEqual(await page.evaluate(() => {
    const t = document.querySelector<HTMLTextAreaElement>(".nc-task")!;
    return { top: t.scrollTop, end: t.selectionStart === t.value.length, scrolls: t.scrollHeight > t.clientHeight,
             cut: [...document.querySelectorAll<HTMLElement>(".nc-head .nc-text")].filter((x) => x.scrollWidth > x.clientWidth).map((x) => x.textContent),
             start: document.querySelector(".nc-start")!.getBoundingClientRect().bottom < innerHeight };
  }), { top: 0, end: true, scrolls: true, cut: [], start: true });
});

// Many models: the starred first, then all; its search box has the keyboard; Alt+S and a press on the star star one
test("a long model list: starred first, searched, a model starred from its row", skip, async () => {
  await load("entry=3");
  await page.locator('[data-menu="model"]').click();
  const labels = () => page.locator(".nc-menu-row .nc-menu-label").allTextContents();
  assert.deepEqual([await page.locator(".nc-menu-heading").allTextContents(), (await labels()).slice(0, 3)], [["Starred", "All models"], ["qwen3-coder", "gpt-oss-120b", "Default model"]]);
  assert.deepEqual([await page.locator(".nc-menu-search").getAttribute("placeholder"), await on()], ["Search 23 models", "nc-menu-search"]);
  await page.keyboard.type("gemma");
  assert.deepEqual(await labels(), ["gemma-4-27b"]);
  await page.keyboard.press("Alt+s");
  assert.deepEqual((await seen()).posts.filter((p) => p.type === "dialogStar").map((p) => p.star),
    [{ entry: entryId("", "acp:server-0123456789abcdef"), model: "gemma-4-27b", on: true }]);
  await page.keyboard.press("Enter");
  assert.deepEqual([await page.locator('[data-menu="model"] .nc-text').textContent(), await on()], ["gemma-4-27b", "menu:model"]);
  await page.locator('[data-menu="model"]').click();
  await page.locator(".nc-menu-search").fill("no such");
  assert.equal(await page.locator(".nc-menu-none").textContent(), "No model matches");
  await page.keyboard.press("Escape");
  assert.deepEqual([await page.locator(".nc-menu").count(), await page.locator(".new-chat").count(), (await seen()).keys], [0, 1, []]);
});

// A plan carried out: by the account it was made with, named, nothing to pick
test("a plan: its account and machine named, not picked", skip, async () => {
  await load("plan=1");
  assert.deepEqual([await page.locator('[data-menu="agent"], [data-menu="machine"]').count(), await page.locator(".nc-account.nc-plain .nc-text").allTextContents(),
    await page.locator(".nc-task").getAttribute("placeholder")], [0, ["Claude (work)", "This computer"], "Anything to add to the plan? (optional)"]);
  await page.keyboard.press("Enter");
  assert.deepEqual((await answers()).map((a) => [a?.go, a?.entry]), [[true, HERE]]);
});
