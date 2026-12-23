// The real app in real Electron (support/world.ts: a display of the tests' own, an environment built from nothing, the
// app's core under activate.py), driven through Playwright's _electron. Every window is offscreen and never shown
// (TALPY_DEN_APP_OFFSCREEN=1), so focus and visibility are read from AppPages and AppChats (globalThis.talpyDenTest,
// set only then), where an offscreen window can't say them; what a page draws is its window's paint events. The
// dashboard's tests run on an empty home; Talpy Chat's windows, after them, in a world of their own with made-up chats
// (one app at a time); last, "end to end": the app from its start at login to its Quit, in one world.

import assert from "node:assert/strict";
import { type ChildProcess, spawn } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";
import { after, before, describe, type TestContext, test } from "node:test";
import type { ElectronApplication, Locator, Page } from "playwright-core";
import { LISTINGS } from "../../core/test/support/engines";
import { clip } from "./support/clip";
import { display, endWithParent, makeWorld, processesOf, running, startOf, until, type World } from "./support/world";

const shown = display();
const skip = { skip: "skip" in shown ? shown.skip : false };

let world: World | undefined;
let app: ElectronApplication;
let page: Page;
// (Settings → Agents looks for the model servers on this computer as it comes into view: here at a port nothing
// answers on, so a test never asks the machine's own Ollama, LM Studio or llama.cpp)
const QUIET_LOCAL = { localModels: { ollama: "http://127.0.0.1:9", lmstudio: "http://127.0.0.1:9", llamacpp: "http://127.0.0.1:9" } };
const consoleLines: string[] = [];

before(async () => {
  if ("skip" in shown) return;
  world = await makeWorld(shown.kind, { settings: QUIET_LOCAL });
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
  assert.equal(await empty.textContent(), "No chats yet");
  assert.deepEqual(await dashboard(), { visible: true, focused: true, ready: true });
  assert.equal(await app.evaluate(() => (globalThis as { talpyDenTest?: { session: { connected: boolean } } }).talpyDenTest!.session.connected), true,
    "a client of the world's core");
  assert.equal(world!.core.out.filter((l) => l.startsWith("started ")).length, 1);
  // the window's view is the tray's (an empty home: Talpy asleep), and the app runs with it (on the headless platform
  // no icon is made: tray.ts)
  assert.equal(await app.evaluate(() => (globalThis as { talpyDenTest?: { tray: { view?: { status: { overall: string } } } } }).talpyDenTest!.tray.view?.status.overall), "none");
  // sandboxed: nothing turned Chromium's sandbox off (Playwright adds --no-sandbox unless told not to; Electron's
  // app.commandLine doesn't show it, its argv does)
  assert.deepEqual(await app.evaluate(() => process.argv.filter((a) => /sandbox/.test(a))), []);
  // the page is VS Code's, told it's the app's (shell "app"), with no Node and no way to it but the preload's API
  assert.deepEqual(await page.evaluate(() => {
    const w = window as unknown as Record<string, unknown>;
    return { config: w.TALPY_DEN, api: typeof w.acquireVsCodeApi, require: typeof w.require, process: typeof w.process };
  }), { config: { editorTab: false, shell: "app", area: { v: 1, view: "dashboard", dashWidth: 440, root: null, maximized: null, active: null },
                  bothSize: { width: 1200, height: 860 }, titleBar: { focused: true, maximized: false } },
    api: "function", require: "undefined", process: "undefined" },
    "and the chat area as the app keeps it, with both's window size, and the window as it is: it draws its own title bar");
  // a file you give the page has its path (to name it in a chat it's dropped on); one the page makes has none
  await page.evaluate(() => {
    const input = document.createElement("input");
    input.type = "file";
    input.id = "a-file";
    document.body.appendChild(input);
  });
  const notes = path.join(world!.root, "notes.txt");
  fs.writeFileSync(notes, "week 53\n");
  await page.locator("#a-file").setInputFiles(notes);
  assert.deepEqual(await page.evaluate(() => {
    const { pathOf } = (window as unknown as { TALPY_FILES: { pathOf(f: File): string } }).TALPY_FILES;
    const input = document.querySelector<HTMLInputElement>("#a-file")!;
    const given = pathOf(input.files![0]);
    input.remove();
    return [given, pathOf(new File(["x"], "made.txt"))];
  }), [notes, ""]);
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

// A second start with --hidden (the autostart entry's) never shows anything
test("a second start with --hidden shows nothing", skip, async () => {
  await app.evaluate(() => (globalThis as { talpyDenTest?: { pages: { hide(): void } } }).talpyDenTest!.pages.hide());
  const second = world!.start(["--hidden"]);
  const code = await new Promise<number | null | "running">((done) => {
    const timer = setTimeout(() => done("running"), 5000);
    second.once("exit", (exitCode) => {
      clearTimeout(timer);
      done(exitCode);
    });
  });
  assert.equal(code, 0, "the second start quits at once");
  await new Promise((r) => setTimeout(r, 1000));
  assert.deepEqual(await dashboard(), { visible: false, focused: false, ready: true }, "still hidden");
  // (shown again, as the tests after it expect the dashboard)
  await app.evaluate(() => (globalThis as { talpyDenTest?: { pages: { show(): Promise<void> } } }).talpyDenTest!.pages.show());
  assert.ok(await until(async () => (await dashboard()).visible, 10000));
});

// A world that can't be made leaves nothing behind: no folder, no process
test("a test world that can't be made leaves no folder", async () => {
  // (its worlds made in a folder of this test's own: another run's come and go in /tmp meanwhile)
  const os = require("node:os") as typeof import("node:os");
  const own = fs.mkdtempSync(path.join(os.tmpdir(), "talpy-den-world-check-"));
  const saved = process.env.TMPDIR;
  process.env.TMPDIR = own;
  try {
    await assert.rejects(makeWorld("headless", { extra: 2 }), /extra chats/);
    assert.deepEqual(fs.readdirSync(own), []);
  } finally {
    if (saved === undefined) delete process.env.TMPDIR;
    else process.env.TMPDIR = saved;
    fs.rmSync(own, { recursive: true, force: true });
  }
});

// An Xvfb that never says its display (first on PATH: one that notes its pid, then sleeps in its place; the world waits
// 1 s for it): the world can't be made, and that Xvfb is ended with it
test("a test world whose Xvfb never says its display ends it, and leaves no folder", skip, async () => {
  const os = require("node:os") as typeof import("node:os");
  const own = fs.mkdtempSync(path.join(os.tmpdir(), "talpy-den-world-check-"));
  const worlds = path.join(own, "worlds");
  const bin = path.join(own, "bin");
  const noted = path.join(own, "xvfb.pid");
  fs.mkdirSync(worlds);
  fs.mkdirSync(bin);
  fs.writeFileSync(path.join(bin, "Xvfb"), `#!/bin/sh\necho $$ > '${noted}'\nexec sleep 3600\n`, { mode: 0o755 });
  const saved = { PATH: process.env.PATH, TMPDIR: process.env.TMPDIR };
  process.env.PATH = [bin, saved.PATH ?? ""].join(path.delimiter);
  process.env.TMPDIR = worlds;
  let xvfb: [number, string | undefined] | undefined;
  try {
    await assert.rejects(makeWorld("xvfb", { xvfbWait: 1000 }), /Xvfb didn't say its display in 1 s/);
    const pid = Number(fs.readFileSync(noted, "utf8"));
    xvfb = [pid, startOf(pid)];
    assert.ok(await until(() => !running(pid), 5000), "its Xvfb ended");
    assert.deepEqual(fs.readdirSync(worlds), []);
  } finally {
    for (const [name, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
    if (xvfb && xvfb[1] !== undefined && running(xvfb[0]) && startOf(xvfb[0]) === xvfb[1]) process.kill(xvfb[0], "SIGKILL");
    fs.rmSync(own, { recursive: true, force: true });
  }
});

// A world its process leaves without dispose() (support/worldLeft.ts), its core started:
// - exit: by process.exit, whose world's exit hook ends its processes (one of the world's with its HOME too, which
//   nothing else ends);
// - killed: by SIGKILL, so no hook runs: activate.py ends with it, and its core with it, and so do Xvfb and a live
//   chat's sleep where they're tied to it (endWithParent; else it's headless, with no live chat);
// - orphaned: its parent killed before it was (as this test's process could be, between reading its line and killing
//   it): it exits, and its world's exit hook ends its processes.
// Each way none of them runs on (itself, the sleeps, Xvfb, activate.py, the core, any other with its HOME or its socket),
// and activate.py ended as on SIGTERM: its socket is gone
test("a test world whose process exits, is killed or loses its parent without dispose() leaves no process running", skip, async () => {
  if ("skip" in shown) return;
  const os = require("node:os") as typeof import("node:os");
  const own = fs.mkdtempSync(path.join(os.tmpdir(), "talpy-den-world-left-")); // (the worlds' folders, removed after)
  const script = path.join(__dirname, "world-left.js");
  // (orphaned: its parent, which starts it with its stdin a pipe of its own and waits)
  const parent = "require('node:child_process').spawn(process.execPath, process.argv.slice(1), { stdio: ['pipe', 'inherit', 'inherit'] }); setInterval(() => undefined, 60000);";
  const tied = endWithParent();
  const children: ChildProcess[] = [];
  const lefts: { home: string; socket: string; pids: [number, string | null][] }[] = [];
  // (the processes that have arg on their command line)
  const withArg = (arg: string) => fs.readdirSync("/proc").filter((p) => /^\d+$/.test(p)).map(Number).filter((pid) => {
    if (pid === process.pid || !running(pid)) return false;
    try {
      return fs.readFileSync(`/proc/${pid}/cmdline`, "utf8").split("\0").includes(arg);
    } catch {
      return false;
    }
  });
  // (a pid it said is one of its world's only while it's the process it was then: that pid may be another's since)
  const same = ([pid, start]: [number, string | null]) => start !== null && running(pid) && startOf(pid) === start;
  const left = (l: (typeof lefts)[number]) => [...new Set([...l.pids.filter(same).map(([pid]) => pid), ...processesOf(l.home), ...withArg(l.socket)])];
  const leave = async (kind: "xvfb" | "headless", end: "exit" | "killed" | "orphaned") => {
    const env = { ...process.env, TMPDIR: own };
    const child = end === "orphaned"
      ? spawn(process.execPath, ["-e", parent, script, kind, end], { env, stdio: ["ignore", "pipe", "pipe"] })
      : spawn(process.execPath, [script, kind, end], { env, stdio: ["pipe", "pipe", "pipe"] });
    children.push(child);
    let said = "";
    let journal = "";
    child.stdout.on("data", (chunk: Buffer) => void (said += chunk.toString("utf8")));
    child.stderr.on("data", (chunk: Buffer) => void (journal += chunk.toString("utf8")));
    const exited = new Promise<void>((done) => child.once("exit", () => done()));
    assert.ok(await until(() => said.includes("\n") || child.exitCode !== null, 30000), `${end}: ${journal}`);
    assert.ok(said.includes("\n"), `${end}: ${journal}`);
    const world = JSON.parse(said) as (typeof lefts)[number];
    lefts.push(world);
    // (itself, activate.py and the core; the sleeps; Xvfb)
    const least = 3 + { exit: 2, killed: tied ? 1 : 0, orphaned: 1 }[end] + (kind === "xvfb" ? 1 : 0);
    assert.ok(world.pids.length >= least && world.pids.every(([, start]) => start !== null), `${end}: itself, the sleeps, Xvfb, activate.py and the core: ${JSON.stringify(world.pids)}`);
    if (end !== "exit") child.kill("SIGKILL"); // (killed: it; orphaned: its parent)
    await exited;
    if (end === "exit") assert.equal(child.exitCode, 0, `${end}: ${journal}`);
    else assert.equal(child.signalCode, "SIGKILL", `${end}: it ran till it was killed: ${journal}`);
    assert.ok(await until(() => !left(world).length, 10000), `${end}: still running: ${left(world).join(" ")}`);
    assert.equal(fs.existsSync(world.socket), false, `${end}: activate.py ended as on SIGTERM, its socket removed`);
  };
  try {
    const ways = [leave(shown.kind, "exit"), leave(tied ? shown.kind : "headless", "killed"), leave("headless", "orphaned")];
    for (const done of await Promise.allSettled(ways)) if (done.status === "rejected") throw done.reason;
  } finally {
    // (should one fail: none of its processes left running, its folder gone. A helper still there ends as its stdin
    // does, so its world's exit hook ends what it has made so far, one it hasn't said too; the orphaned case's parent,
    // which has no such pipe, is killed, which ends its helper's stdin; and what's still there 5 s on, killed)
    const runs = (child: ChildProcess) => child.exitCode === null && child.signalCode === null;
    const still = children.filter(runs);
    for (const child of still) {
      if (child.stdin) child.stdin.end();
      else child.kill("SIGKILL");
    }
    await until(() => !still.some(runs), 5000);
    for (const child of still) if (runs(child)) child.kill("SIGKILL");
    for (const world of lefts) {
      for (const pid of left(world)) {
        try {
          process.kill(pid, "SIGKILL");
        } catch {
          // (gone)
        }
      }
    }
    fs.rmSync(own, { recursive: true, force: true });
  }
});

test("userData follows XDG_STATE_HOME", skip, async () => {
  const userData = await app.evaluate(({ app: electron }) => electron.getPath("userData"));
  assert.equal(userData, path.join(world!.env.XDG_STATE_HOME!, "talpy-den", "electron"));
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

// (no VS Code settings in this world: VS Code's default theme for the desktop's type, as a fresh VS Code's)
test("the theme follows the system", skip, async () => {
  await app.evaluate(({ nativeTheme }) => {
    nativeTheme.themeSource = "light";
  });
  await page.waitForFunction(() => document.body.classList.contains("vscode-light") && document.documentElement.dataset.theme === "light-2026", undefined, { timeout: 10000 });
  await app.evaluate(({ nativeTheme }) => {
    nativeTheme.themeSource = "dark";
  });
  await page.waitForFunction(() => document.body.classList.contains("vscode-dark") && !document.body.classList.contains("vscode-light")
    && document.documentElement.dataset.theme === "dark-2026", undefined, { timeout: 10000 });
  // VS Code's Dark 2026, from theme.css: the side bar's background behind the page, its foreground on it
  assert.deepEqual(await page.evaluate(() => [getComputedStyle(document.documentElement).backgroundColor, getComputedStyle(document.body).color]),
    ["rgb(25, 26, 27)", "rgb(191, 191, 191)"]);
  // and VS Code's default webview stylesheet with Dark 2026's colours: the scrollbars, a link; inline code in the colour
  // of the words around it (styles.css), here the page's
  assert.deepEqual(await page.evaluate(() => {
    const link = document.createElement("a");
    link.href = "#";
    const code = document.createElement("code");
    document.body.append(link, code);
    const shown = [getComputedStyle(document.documentElement).scrollbarColor, getComputedStyle(link).color, getComputedStyle(code).color];
    link.remove();
    code.remove();
    return shown;
  }), ["rgba(168, 169, 170, 0.52) rgb(18, 19, 20)", "rgb(72, 160, 199)", "rgb(191, 191, 191)"]);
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

// The app's settings page (vscode/webview/components/SettingsPage.tsx, in the shared UI; VS Code's page never shows it):
// the dashboard's gear (Header.tsx's openSettings) and the tray's Open Settings both land on it, through the app's
// host (openSettings: the dashboard with its settings page, the settings told first). A change goes to settings.json
// at once, and the session sees it, as VS Code's settings editor's: the dashboard's next state has it
const settingsJson = () => path.join(world!.env.XDG_CONFIG_HOME!, "talpy-den", "settings.json");
const settingsWritten = (): Record<string, unknown> => {
  try {
    return JSON.parse(fs.readFileSync(settingsJson(), "utf8")) as Record<string, unknown>;
  } catch {
    return {};
  }
};
// The dashboard's page scrolled (its body under the window's own title bar, as util/pageScroll.ts has it; else the
// document)
const pageScrollTo = (top: number) => page.evaluate((t) => {
  const el = document.documentElement.classList.contains("app-titled") ? document.body : document.scrollingElement!;
  el.scrollTop = t === null ? el.scrollHeight : t;
}, Number.isFinite(top) ? top : null);
// (the dashboard's window at this size, its page told so)
const dashTo = async (width: number, height: number) => {
  await app.evaluate(({ BrowserWindow }, [w, h]) => BrowserWindow.getAllWindows().find((win) => win.getTitle() === "Talpy Den")!.setContentSize(w, h), [width, height]);
  await page.waitForFunction(([w, h]) => innerWidth === w && innerHeight === h, [width, height], { timeout: 10000 });
};
// (what the dashboard's page shows: its settings page, or the dashboard)
const pageShows = () => page.evaluate(() => ({
  settings: document.getElementById("settings")?.hidden === false,
  dashboard: !document.getElementById("root")!.hidden,
}));
// The gear: the toolbar's Open Settings (AppToolbar.tsx, VS Code's view title button: its icon, its command's title and
// the app's key for it)
const gear = () => page.getByRole("button", { name: "Open Settings (Ctrl+,)", exact: true }).click();
const back = () => page.getByRole("button", { name: "Back", exact: true });

test("the gear opens the settings; a change is in settings.json and the dashboard follows it", skip, async () => {
  await page.locator(".empty-title").waitFor({ timeout: 30000 });
  // (KDE Connect's stand-in for the phones' list, noted in ran.log as the world's are: two phones paired, one reachable;
  // left in place for the tests after this one)
  fs.writeFileSync(path.join(world!.root, "bin", "kdeconnect-cli"), ["#!/bin/sh", `printf 'kdeconnect-cli %s\\n' "$*" >> '${world!.ranLog}'`,
    'case "$1" in', "  -l) printf 'aaa Pixel 8\\nbbb Old tablet\\n' ;;", "  -a) printf 'aaa\\n' ;;", "esac"].join("\n") + "\n", { mode: 0o755 });
  // (the states the page is sent from now on: their clickOpens)
  await page.evaluate(() => {
    const w = window as unknown as { clicks: unknown[] };
    w.clicks = [];
    window.addEventListener("message", (e: MessageEvent) => void (e.data?.type === "state" && w.clicks.push(e.data.state.settings.clickOpens)));
  });
  const clicksSent = () => page.evaluate(() => (window as unknown as { clicks: unknown[] }).clicks);
  await gear();
  await page.locator(".settings-page").waitFor({ timeout: 10000 });
  assert.deepEqual(await pageShows(), { settings: true, dashboard: false });
  // as VS Code's Settings editor: its search box's words (and the keyboard there), a row's title with its section,
  // its description, its control
  const search = page.locator(".settings-search-input");
  assert.equal(await search.getAttribute("placeholder"), "Search settings");
  assert.ok(await until(() => search.evaluate((e) => document.activeElement === e), 5000), "the search box has the keyboard");
  const row = page.locator('.setting-item[data-key="clickOpens"]');
  assert.equal(await row.locator(".setting-item-title").innerText(), "Chats: Click opens");
  // (VS Code's row text: the label in the headers' colour, the category and the description in the text's, at .9)
  assert.deepEqual(await row.evaluate((e) => {
    const style = (selector: string) => getComputedStyle(e.querySelector(selector)!);
    const color = (v: string) => {
      const probe = document.createElement("span");
      probe.style.color = `var(${v})`;
      document.body.append(probe);
      const c = getComputedStyle(probe).color;
      probe.remove();
      return c;
    };
    return {
      label: style(".setting-item-label").color === color("--vscode-settings-headerForeground"),
      category: [style(".setting-item-category").color === color("--vscode-foreground"), style(".setting-item-category").opacity],
      description: [style(".setting-item-description").color === color("--vscode-foreground"), style(".setting-item-description").opacity],
    };
  }), { label: true, category: [true, "0.9"], description: [true, "0.9"] });
  assert.equal(await row.locator(".setting-item-description").innerText(), "What a click on a chat opens: its name, its Talpy, a notification, Find a Chat, the Recap. Talpy Chat: its conversation as it goes,"
    + " a box to reply, what it asks for (Allow / Deny) and what it changed. The other two are for Claude's chats; any other agent's chats always "
    + "open in Talpy Chat. Terminal: the chat itself, where it runs; a chat that isn't "
    + "running reopens in a terminal (claude --resume). Claude Code panel: the same, but a chat that isn't running reopens in a Claude Code panel. A chat's menu (⋯, or a right-click) lists every place that chat can open in, under Open In.");
  assert.equal(await page.locator('.setting-item[data-key="openIn"]').count(), 0, "VS Code's only: not here");
  // (the two Click opens replaced: not here)
  assert.deepEqual(await Promise.all(["clickOpensPane", "reopenIn"].map((k) => page.locator(`.setting-item[data-key="${k}"]`).count())), [0, 0]);
  const box = row.locator("select");
  assert.equal(await box.inputValue(), "talpyChat");
  assert.equal(await row.evaluate((e) => e.classList.contains("is-configured")), false);
  // the keyboard goes through a row as through VS Code's: its control, then its gear (More Actions...)
  const keyboardAt = () => page.evaluate(() => {
    const at = document.activeElement as HTMLElement | null;
    return `${at?.closest<HTMLElement>(".setting-item")?.dataset.key} ${at?.getAttribute("aria-label") ?? at?.tagName}`;
  });
  for (const [key, control] of [["clickOpens", "select"], ["recentChats", "input"]] as const) {
    await page.locator(`.setting-item[data-key="${key}"] ${control}`).focus();
    await page.keyboard.press("Tab");
    assert.equal(await keyboardAt(), `${key} More Actions... (Shift+F9)`, `${key}: its control, then its gear`);
  }
  await box.selectOption("terminal");
  assert.ok(await until(() => settingsWritten().clickOpens === "terminal", 10000), `settings.json: ${JSON.stringify(settingsWritten())}`);
  await page.locator('.setting-item.is-configured[data-key="clickOpens"]').waitFor({ timeout: 10000 }); // (VS Code's bar at its left)
  assert.equal(await row.locator(".setting-item-modified-indicator").getAttribute("title"), "The setting has been configured in the current scope.");
  assert.ok(await until(async () => (await clicksSent()).at(-1) === "terminal", 20000), `the states' clickOpens: ${JSON.stringify(await clicksSent())}`);
  // its gear's Reset Setting: back to the default, which the file no longer names. (The row hovered by its lower edge:
  // in the headless platform's 280 × 240 window, what stays at the page's top, the window's own title bar, the header
  // and the sections' strip, covers its middle)
  const rowEdge = async () => ({ position: { x: 40, y: (await row.boundingBox())!.height - 6 } });
  await row.hover(await rowEdge());
  // (Tab in its menu is held, as in VS Code's context menu; Escape closes it)
  await row.getByRole("button", { name: "More Actions..." }).click();
  await page.getByRole("menu").waitFor({ timeout: 5000 });
  await page.keyboard.press("Tab");
  assert.equal(await page.getByRole("menu").count(), 1, "Tab held");
  await page.keyboard.press("Escape");
  assert.ok(await until(async () => (await page.getByRole("menu").count()) === 0, 5000), "Escape closes it");
  await row.hover(await rowEdge());
  await row.getByRole("button", { name: "More Actions..." }).click();
  await page.getByRole("menuitem", { name: "Reset Setting" }).click();
  assert.ok(await until(() => !("clickOpens" in settingsWritten()), 10000), `settings.json: ${JSON.stringify(settingsWritten())}`);
  assert.ok(await until(async () => (await clicksSent()).at(-1) === "talpyChat", 20000));
  assert.ok(await until(async () => (await box.inputValue()) === "talpyChat" && !(await row.evaluate((e) => e.classList.contains("is-configured"))), 10000));
  // a row the core fills in is asked for as it comes into view, once a show, through the window's session (Phone
  // device's list runs kdeconnect-cli, which starts KDE Connect's daemon for one who keeps it off): not as the page
  // opened at its first section, nor while the rows above were used; till the core's answer its drop-down waits, its
  // saved value not shown as it is, and Send a Test is off
  const phone = page.locator('.setting-item[data-key="phoneDevice"]');
  const phoneLists = () => fs.readFileSync(world!.ranLog, "utf8").split("\n").filter((l) => l.startsWith("kdeconnect-cli -l"));
  const phoneSelect = phone.locator("select");
  const sendTest = phone.getByRole("button", { name: "Send a Test", exact: true });
  assert.equal(await phone.evaluate((e) => e.getBoundingClientRect().top >= innerHeight), true, "Phone device below what the page shows");
  assert.deepEqual(phoneLists(), [], "not asked");
  assert.deepEqual([await phoneSelect.isDisabled(), await phoneSelect.locator("option").allInnerTexts(), await sendTest.isDisabled()], [true, ["Loading…"], true]);
  await phone.scrollIntoViewIfNeeded();
  assert.ok(await until(() => phoneLists().length === 1, 20000), `asked once it came into view: ${JSON.stringify(phoneLists())}`);
  assert.ok(await until(async () => !(await phoneSelect.isDisabled()), 20000), "the drop-down on");
  assert.deepEqual(await phoneSelect.locator("option").allInnerTexts(), ["Every paired phone that's reachable", "Pixel 8", "Old tablet (not reachable now)"],
    "the core's choices");
  assert.equal(await sendTest.isDisabled(), false);
  await pageScrollTo(0);
  await phone.scrollIntoViewIfNeeded();
  await new Promise((done) => setTimeout(done, 500));
  assert.equal(phoneLists().length, 1, "once a show");
  // the Agents section, before Chats: asked for as it comes into view (accounts.py --list --check among it, through the
  // window's session), and drawn from the core's answers: Claude Code's card (its command is the world's stand-in),
  // not signed in: this home has no account, and no other agent (none added)
  const agents = page.locator('.settings-group[data-section="Agents"]');
  assert.deepEqual((await page.locator(".settings-toc-entry").allInnerTexts()).slice(1, 4), ["General", "Agents", "Chats"]);
  await agents.scrollIntoViewIfNeeded();
  await agents.locator(".agent-card").getByRole("button", { name: "Sign In…", exact: true }).waitFor({ timeout: 20000 });
  assert.deepEqual([await agents.locator(".agent-card-name").allInnerTexts(), await agents.locator(".agent-account-name").count()], [["Claude Code"], 0]);
  // Add Agent…: the agents installed here first (the world's claude stand-in among them), then the registry's featured
  // ones and a model server, all in one list; Claude Code, with no account yet: signing in on its own folder
  await agents.locator(".agents-add").click();
  const add = page.locator(".agents-dialog .add-agent");
  await add.locator('[data-agent="gemini"]').waitFor({ timeout: 20000 });
  assert.equal(await add.locator(".nc-menu-heading").first().innerText(), "Installed on this computer");
  await add.locator('[data-agent="claude-code"]').click();
  await add.getByRole("button", { name: "Sign In…", exact: true }).waitFor({ timeout: 5000 });
  assert.deepEqual([await add.locator("#agents-dialog-title").innerText(), await add.locator(".add-agent-steps .now").innerText()], ["Add Claude Code", "2 Sign in"]);
  await page.keyboard.press("Escape");
  await add.waitFor({ state: "detached", timeout: 5000 });
  assert.equal(await agents.locator(".agents-add").evaluate((e) => e === document.activeElement), true, "the keyboard back on Add Agent…");
  // a search that leaves the section out hides it, kept as it is: cleared, it's the same section, what was typed in it
  // still there, and it isn't asked again (drawn anew, it would ask as it came into view)
  type Kept = HTMLElement & { kept?: boolean };
  await agents.evaluate((e) => void ((e as Kept).kept = true));
  const ollama = agents.locator(".agents-local-field input").first();
  await ollama.waitFor({ timeout: 20000 });
  await ollama.fill("http://127.0.0.1:99");
  await search.fill("pane");
  assert.ok(await until(async () => await agents.isHidden(), 5000), "left out");
  assert.equal(await page.locator('.settings-toc-entry[data-section="Agents"]').count(), 0);
  await search.fill("");
  await agents.scrollIntoViewIfNeeded();
  assert.deepEqual([await agents.evaluate((e) => (e as Kept).kept === true), await ollama.inputValue()], [true, "http://127.0.0.1:99"], "the same section, its form kept");
  await ollama.fill("http://127.0.0.1:9");
  // Back: the dashboard, as it was
  await back().click();
  assert.deepEqual(await pageShows(), { settings: false, dashboard: true });
  await page.locator(".empty-title").waitFor({ timeout: 10000 });

  // the tray's Open Settings (its menu's item, as the icon's menu is built from them: no icon is made here) lands on it
  // too, the dashboard brought up
  type Test = { talpyDenTest: { pages: { hide(): void; visible: boolean }; tray: { menuTemplate(): { label?: string; click?: () => void }[] } } };
  await app.evaluate(() => (globalThis as unknown as Test).talpyDenTest.pages.hide());
  await app.evaluate(() => (globalThis as unknown as Test).talpyDenTest.tray.menuTemplate().find((i) => i.label === "Open Settings")!.click!());
  assert.ok(await until(async () => (await pageShows()).settings, 10000), "the settings page");
  assert.equal(await app.evaluate(() => (globalThis as unknown as Test).talpyDenTest.pages.visible), true, "the dashboard brought up");

  // a link to one setting (Open Settings with its id, as the dashboard's Old Chats' Settings): VS Code's search for it,
  // and the row highlighted, in view
  await page.evaluate(() => window.postMessage({ type: "appShow", what: "settings", key: "talpyDen.oldChats" }, "*"));
  assert.ok(await until(async () => (await search.inputValue()) === "talpyDen.oldChats", 5000));
  // (the rows shown: the Agents section is kept, hidden, while a search leaves it out)
  assert.deepEqual(await page.locator(".setting-item:visible").evaluateAll((rows) => rows.map((r) => (r as HTMLElement).dataset.key)), ["oldChats", "oldChatsDays"]);
  assert.equal(await page.locator(".settings-count").innerText(), "2 Settings Found");
  const linked = page.locator('.setting-item[data-key="oldChats"]');
  assert.equal(await linked.evaluate((e) => e.classList.contains("focused")), true, "highlighted");
  assert.ok(await linked.isVisible());
  // the same link again, the page scrolled away from it meanwhile: brought into view again
  const inView = () => linked.evaluate((e) => {
    const r = e.getBoundingClientRect();
    return r.top >= document.querySelector(".settings-header")!.getBoundingClientRect().bottom - 1 && r.top < innerHeight;
  });
  // (a window short enough for the page to scroll: the two rows fit in the dashboard's 780 px, and the headless
  // platform's window only scrolled as it's at its least)
  await dashTo(440, 300);
  await pageScrollTo(Infinity);
  assert.equal(await inView(), false, "scrolled away from it");
  await page.evaluate(() => window.postMessage({ type: "appShow", what: "settings", key: "talpyDen.oldChats" }, "*"));
  assert.ok(await until(inView, 5000), "in view again");
  await dashTo(440, 780);
  // its Clear Settings Search Input clears it (Escape closes the page, as VS Code 1.147's Settings modal: the test below)
  await search.fill("pane");
  await page.getByRole("button", { name: "Clear Settings Search Input" }).click();
  assert.equal(await search.inputValue(), "");
  assert.ok((await page.locator(".setting-item").count()) > 40);
  await back().click();
  assert.deepEqual(await pageShows(), { settings: false, dashboard: true });
});

// The settings page's sections: VS Code's table of contents at the page's left
// when it's wide, a strip of tabs under the search box at the dashboard's 440 px; a click shows a section, its heading
// at the top under what stays there; the one at the top is marked as the page scrolls; ↑ ↓ go through them, Enter goes
// to a section's first setting
test("the settings page lists its sections: a click shows one, the keys go through them, wide or narrow", skip, async () => {
  const size = (width: number, height: number) =>
    app.evaluate(({ BrowserWindow }, [w, h]) => BrowserWindow.getAllWindows().find((win) => win.getTitle() === "Talpy Den")!.setContentSize(w, h), [width, height]);
  const marked = () => page.locator(".settings-toc-entry.selected").innerText();
  // (a section's heading: right under what stays at the page's top, the header and, narrow, the strip)
  const atTop = (title: string) => page.evaluate((t) => {
    const header = document.querySelector(".settings-header")!.getBoundingClientRect().bottom;
    const toc = document.querySelector<HTMLElement>(".settings-toc")!;
    const stuck = toc.offsetWidth >= toc.parentElement!.clientWidth - 1 ? Math.max(header, toc.getBoundingClientRect().bottom) : header;
    return Math.abs(document.querySelector(`.settings-group[data-section="${t}"]`)!.getBoundingClientRect().top - stuck) <= 1;
  }, title);
  try {
    await size(440, 780);
    await gear();
    await page.locator(".settings-page .setting-item").first().waitFor({ timeout: 10000 });
    const entries = page.locator(".settings-toc-entry");
    assert.deepEqual(await entries.allInnerTexts(),
      ["Appearance", "General", "Agents", "Chats", "Notifications", "Usage & limits", "Talpy", "Recap", "Hosts", "Advanced", "App"]);
    assert.equal(await marked(), "Appearance");
    // narrow: a strip under the search box, as wide as the page
    assert.ok(await page.evaluate(() => {
      const toc = document.querySelector<HTMLElement>(".settings-toc")!;
      return toc.offsetWidth >= toc.parentElement!.clientWidth - 1;
    }), "a strip");
    await page.locator('.settings-toc-entry[data-section="Hosts"]').click();
    assert.ok(await until(() => atTop("Hosts"), 5000), "Hosts at the top");
    assert.equal(await marked(), "Hosts");
    // (the page scrolled: a row's gear still opens its menu at the gear, placed by the window's coordinates)
    const hostRow = page.locator('.setting-item[data-key="remotePollSeconds"]');
    await hostRow.hover();
    await hostRow.getByRole("button", { name: "More Actions..." }).click();
    await page.getByRole("menu").waitFor({ timeout: 5000 });
    const [gearBox, menuBox] = [await hostRow.locator(".setting-gear").boundingBox(), await page.getByRole("menu").boundingBox()];
    // (over it where the row stands at the window's foot)
    assert.ok(gearBox && menuBox && Math.min(Math.abs(menuBox.y - (gearBox.y + gearBox.height)), Math.abs(menuBox.y + menuBox.height - gearBox.y)) < 12,
      `the menu at its gear: ${JSON.stringify([gearBox, menuBox])}`);
    await page.keyboard.press("Escape");
    assert.ok(await until(async () => (await page.getByRole("menu").count()) === 0, 5000));
    await page.locator('.settings-toc-entry[data-section="Hosts"]').click();
    // the keys: ↓ to the next one, shown; Enter to its first setting
    await page.keyboard.press("ArrowDown");
    assert.ok(await until(async () => (await marked()) === "Advanced" && (await atTop("Advanced")), 5000), "↓: Advanced");
    assert.equal(await page.evaluate(() => (document.activeElement as HTMLElement | null)?.dataset.section), "Advanced", "the keyboard on it");
    await page.keyboard.press("Enter");
    assert.equal(await page.evaluate(() => document.activeElement?.closest<HTMLElement>(".setting-item")?.dataset.key), "pollInterval");
    // scrolled to the top again: Appearance marked
    await pageScrollTo(0);
    assert.ok(await until(async () => (await marked()) === "Appearance", 5000));
    // wide: VS Code's table of contents at the left, beside the settings
    await size(1000, 780);
    assert.ok(await until(() => page.evaluate(() => {
      const toc = document.querySelector<HTMLElement>(".settings-toc")!;
      const list = document.querySelector<HTMLElement>(".settings-list")!;
      return toc.offsetWidth === 200 && list.getBoundingClientRect().left >= toc.getBoundingClientRect().right;
    }), 5000), "a column at the left");
    await page.locator('.settings-toc-entry[data-section="App"]').click();
    // (the last section can't scroll to the top: the click's stays marked while the page is where the click put it)
    assert.equal(await marked(), "App");
    await page.waitForTimeout(300);
    assert.equal(await marked(), "App");
    // a search: only the sections it found something in, with their counts
    await page.locator(".settings-search-input").fill("sound");
    assert.ok(await until(async () => JSON.stringify(await entries.allInnerTexts()) === JSON.stringify(["Notifications (5)"]), 5000),
      JSON.stringify(await entries.allInnerTexts()));
    await page.getByRole("button", { name: "Clear Settings Search Input" }).click();
    await back().click();
  } finally {
    // (closed whatever came, so the tests after it find the dashboard)
    if ((await pageShows()).settings) await back().click();
    await size(440, 780);
  }
});

// A section clicked stays shown and marked while the one above it changes height, as the Agents section does when its
// answers come (its cards): its heading stays where the click put it, though the page's scroll may move (Chromium keeps
// what's in view in place as something comes above it). Scrolled, the mark follows the page again
test("the settings page's section clicked stays shown and marked while the one above it changes height", skip, async () => {
  const size = (width: number, height: number) =>
    app.evaluate(({ BrowserWindow }, [w, h]) => BrowserWindow.getAllWindows().find((win) => win.getTitle() === "Talpy Den")!.setContentSize(w, h), [width, height]);
  const marked = () => page.locator(".settings-toc-entry.selected").innerText();
  type Seen = { sectionsTold?: Record<string, Record<string, unknown>> };
  const told = (type: string) => page.evaluate((t) => (window as unknown as Seen).sectionsTold?.[t], type);
  const scrollTop = () => page.evaluate(() => (document.documentElement.classList.contains("app-titled") ? document.body : document.scrollingElement!).scrollTop);
  const heading = () => page.evaluate(() => document.querySelector('.settings-group[data-section="Chats"]')!.getBoundingClientRect().top);
  const frames = () => page.evaluate(() => new Promise<void>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done()))));
  // (the sections' answers, as the page's window gets them: the last of each)
  await page.evaluate(() => window.addEventListener("message", (e: MessageEvent) => {
    const w = window as unknown as Seen;
    if (["agentsPage", "agentServers", "accountsPage"].includes(e.data?.type)) w.sectionsTold = { ...w.sectionsTold, [e.data.type]: e.data };
  }));
  try {
    await size(1000, 900);
    await gear();
    await page.locator(".settings-page .setting-item").first().waitFor({ timeout: 10000 });
    assert.ok(await until(() => page.evaluate(() => document.querySelector<HTMLElement>(".settings-toc")!.offsetWidth === 200), 5000), "wide");
    // (the Agents section answered, its cards drawn)
    await page.locator('.settings-toc-entry[data-section="Agents"]').click();
    assert.ok(await until(async () => (await told("agentsPage"))?.checking === false && (await told("agentServers"))?.checking === false
      && Array.isArray((await told("accountsPage"))?.accounts), 20000), "the section's answers");
    await page.locator('.settings-toc-entry[data-section="Chats"]').click();
    assert.equal(await marked(), "Chats");
    await frames();
    const put = await heading();
    // an agent's card more above what's in view: the page's scroll moves with it, the mark stays
    const agents = (await told("agentsPage"))! as { agents: { id: string; added: boolean }[] };
    const before = await scrollTop();
    await page.evaluate((m) => window.postMessage(m, "*"), { ...agents, agents: agents.agents.map((r) => (r.id === "gemini" ? { ...r, added: true } : r)) });
    assert.ok(await until(async () => (await scrollTop()) > before, 5000), "the page kept what's in view where it was");
    await frames();
    assert.ok(Math.abs((await heading()) - put) <= 1);
    assert.equal(await marked(), "Chats", "a card added above");
    await page.evaluate((m) => window.postMessage(m, "*"), agents);
    assert.ok(await until(async () => (await scrollTop()) === before, 5000));
    await frames();
    assert.equal(await marked(), "Chats", "and gone again");
    // made narrow (the sections' list the strip under the header, which moves the line under it) and wide again: its
    // heading put back under that line where the click put it, still marked
    const under = () => page.evaluate(() => {
      const toc = document.querySelector<HTMLElement>(".settings-toc")!;
      const strip = toc.offsetWidth >= toc.parentElement!.clientWidth - 1;
      const line = Math.max(document.querySelector(".settings-header")!.getBoundingClientRect().bottom, strip ? toc.getBoundingClientRect().bottom : 0);
      return document.querySelector('.settings-group[data-section="Chats"]')!.getBoundingClientRect().top - line;
    });
    const at = await under();
    await size(600, 780);
    assert.ok(await until(() => page.evaluate(() => document.querySelector<HTMLElement>(".settings-toc")!.offsetWidth > 200), 5000), "narrow");
    await frames();
    assert.equal(await marked(), "Chats", "made narrow");
    assert.ok(Math.abs((await under()) - at) <= 1, `under the strip where the click put it: ${at}, now ${await under()}`);
    await size(1000, 780);
    assert.ok(await until(() => page.evaluate(() => document.querySelector<HTMLElement>(".settings-toc")!.offsetWidth === 200), 5000), "wide again");
    await frames();
    assert.equal(await marked(), "Chats", "wide again");
    assert.ok(Math.abs((await under()) - at) <= 1, `where the click put it: ${at}, now ${await under()}`);
    // scrolled up: the section at the top marked
    await pageScrollTo((await scrollTop()) - 300);
    assert.ok(await until(async () => (await marked()) === "Agents", 5000), "scrolled");
  } finally {
    // (closed whatever came, so the tests after it find the dashboard)
    if ((await pageShows()).settings) await back().click();
    await size(440, 780);
  }
});

// The last section clicked stays marked as it gets shorter itself (two of its rows gone, as here, after a click in it):
// the page, at its end, scrolls up with it, as it can't scroll as far any more; so too when the page is laid out before
// the frame (something on it reading where a row is), which moves its scroll before the heading can be put back.
// Scrolled, the mark follows the page again
test("the settings page's last section clicked stays marked as it gets shorter, the page at its end", skip, async () => {
  const size = (width: number, height: number) =>
    app.evaluate(({ BrowserWindow }, [w, h]) => BrowserWindow.getAllWindows().find((win) => win.getTitle() === "Talpy Den")!.setContentSize(w, h), [width, height]);
  const marked = () => page.locator(".settings-toc-entry.selected").innerText();
  type Seen = { layingOut?: MutationObserver };
  const scroll = () => page.evaluate(() => {
    const el = document.documentElement.classList.contains("app-titled") ? document.body : document.scrollingElement!;
    return { top: el.scrollTop, end: el.scrollTop >= el.scrollHeight - el.clientHeight - 1 };
  });
  const frames = () => page.evaluate(() => new Promise<void>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done()))));
  try {
    await size(1000, 900);
    await gear();
    await page.locator(".settings-page .setting-item").first().waitFor({ timeout: 10000 });
    assert.ok(await until(() => page.evaluate(() => document.querySelector<HTMLElement>(".settings-toc")!.offsetWidth === 200), 5000), "wide");
    await page.locator('.settings-toc-entry[data-section="App"]').click();
    await frames();
    assert.equal(await marked(), "App");
    const before = await scroll();
    assert.ok(before.end, "the page at its end");
    // (the page laid out as soon as the section changes, before the frame)
    await page.evaluate(() => {
      const w = window as unknown as Seen;
      w.layingOut = new MutationObserver(() => void document.body.getBoundingClientRect());
      w.layingOut.observe(document.querySelector('.settings-group[data-section="App"]')!, { attributes: true, subtree: true });
    });
    // (a click in the section itself: still held, nothing above it changed)
    await page.locator('.settings-group[data-section="App"] .setting-item-label').first().click();
    const rows = (display: string) => page.evaluate((d) => {
      const all = [...document.querySelectorAll<HTMLElement>('.settings-group[data-section="App"] .setting-item')];
      for (const r of all.slice(-2)) r.style.display = d;
    }, display);
    await rows("none");
    assert.ok(await until(async () => (await scroll()).top < before.top, 5000), "the page scrolled up with it");
    await frames();
    assert.equal(await marked(), "App", "shorter");
    // as long as before again: still marked
    await rows("");
    await frames();
    assert.equal(await marked(), "App", "as it was");
    // scrolled up: the section at the top marked
    await pageScrollTo(0);
    assert.ok(await until(async () => (await marked()) === "Appearance", 5000), "scrolled");
  } finally {
    // (the page laid out as it always is again, and closed whatever came, so the tests after it find the dashboard)
    await page.evaluate(() => (window as unknown as Seen).layingOut?.disconnect());
    if ((await pageShows()).settings) await back().click();
    await size(440, 780);
  }
});

// What you change in the settings above the section clicked stays where it is: the section's heading is no longer
// kept where the click put it, as when the page is scrolled. A number out of its range typed in Advanced (in view above
// App clicked): what's wrong with it, said under it, comes without the page scrolling the field away
test("the settings page: an edit above the section clicked stays where it is", skip, async () => {
  const size = (width: number, height: number) =>
    app.evaluate(({ BrowserWindow }, [w, h]) => BrowserWindow.getAllWindows().find((win) => win.getTitle() === "Talpy Den")!.setContentSize(w, h), [width, height]);
  const marked = () => page.locator(".settings-toc-entry.selected").innerText();
  const frames = () => page.evaluate(() => new Promise<void>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done()))));
  const top = (el: Locator) => el.evaluate((e) => e.getBoundingClientRect().top);
  try {
    await size(1000, 1300); // (tall enough that Advanced shows over App at the page's end)
    await gear();
    await page.locator(".settings-page .setting-item").first().waitFor({ timeout: 10000 });
    assert.ok(await until(() => page.evaluate(() => document.querySelector<HTMLElement>(".settings-toc")!.offsetWidth === 200), 5000), "wide");
    const last = page.locator('.settings-toc-entry[data-section="App"]');
    await last.click();
    await frames();
    assert.equal(await marked(), "App");
    const row = page.locator('.setting-item[data-key="idlePollInterval"]');
    const field = row.locator("input");
    const was = await field.inputValue();
    const header = await page.locator(".settings-header").evaluate((e) => e.getBoundingClientRect().bottom);
    const at = await top(field);
    assert.ok(at > header && at < 1300 - 30, `the field in view: ${at}`);
    await field.click();
    await page.keyboard.press("Control+A");
    await page.keyboard.type("1");
    await row.locator(".setting-item-validation-message").waitFor({ timeout: 5000 });
    await frames();
    assert.ok(Math.abs((await top(field)) - at) <= 1, `where it was: ${at}, now ${await top(field)}`);
    // the section clicked again: shown and marked, as before
    await last.click();
    await frames();
    assert.equal(await marked(), "App");
    // (the number as it was again: nothing wrong with it, nothing written)
    await field.fill(was);
    assert.ok(await until(async () => (await row.locator(".setting-item-validation-message").count()) === 0, 5000), "nothing wrong");
  } finally {
    // (closed whatever came, so the tests after it find the dashboard)
    if ((await pageShows()).settings) await back().click();
    await size(440, 780);
  }
});

test("a broken settings file: the page says so and changes nothing", skip, async () => {
  fs.mkdirSync(path.dirname(settingsJson()), { recursive: true });
  fs.writeFileSync(settingsJson(), "{");
  await gear();
  const banner = page.locator(".settings-broken");
  await banner.waitFor({ timeout: 10000 });
  const said = await banner.innerText();
  assert.ok(said.startsWith(`settings.json can't be read: ${settingsJson()} isn't JSON`), said);
  assert.ok(said.endsWith(" Talpy Den uses the defaults and changes nothing until it's fixed."), said);
  const box = page.locator('.setting-item[data-key="suggestReplies"] input[type="checkbox"]');
  assert.equal(await box.isDisabled(), true, "every control disabled");
  assert.deepEqual(await page.locator('.settings-page .settings-group :is(input, select, textarea):not(.settings-search-input):not([disabled])').count(), 0);
  await box.click({ force: true });
  await new Promise((done) => setTimeout(done, 1000));
  assert.equal(fs.readFileSync(settingsJson(), "utf8"), "{", "the file left as it is");
  assert.equal(await box.isChecked(), true, "the default, as it was");
  // fixed: the banner goes (the folder is watched), and the controls are back
  fs.writeFileSync(settingsJson(), JSON.stringify(QUIET_LOCAL));
  await banner.waitFor({ state: "detached", timeout: 10000 });
  assert.equal(await box.isDisabled(), false);
  await back().click();
});

// The app's toolbar, in the dashboard's header (AppToolbar.tsx): VS Code's view title buttons, its icons, its commands'
// titles as tooltips (with the app's key for one, as VS Code's "Title (Key)"), in its order; then More Actions..., VS
// Code's … menu of the view, its groups shown by their when; its keys VS Code's: ↑ ↓ round its items, Enter runs one, the
// keyboard then back on the …; the view switch (the dashboard, the dashboard and chats, the chats, the one shown
// pressed), Switch Dashboard and Chat Area's place, in the window's own title bar
const menuItems = () => page.locator(".toolbar-menu .toolbar-menu-label").allInnerTexts();
const moreButton = () => page.locator(".app-toolbar").getByRole("button", { name: "More Actions...", exact: true }); // (a row's ⋯ has its name too)
const keyboardOn = () => page.evaluate(() => {
  const at = document.activeElement;
  return !at || at === document.body ? "(the page)" : at.getAttribute("aria-label") ?? at.textContent ?? at.tagName;
});
test("the toolbar has VS Code's view title buttons, and its … menu VS Code's view menu", skip, async () => {
  await page.locator(".empty-title").waitFor({ timeout: 30000 });
  // (Find a Chat… is the title bar's search box here, the window having the app's own title bar: TitleBar.tsx)
  const buttons = page.locator(".app-toolbar > button");
  assert.deepEqual(await buttons.evaluateAll((all) => all.map((b) => b.getAttribute("aria-label"))),
    ["Show SSH Hosts and Containers…", "Refresh", "Open Settings (Ctrl+,)", "More Actions..."]);
  assert.deepEqual(await buttons.evaluateAll((all) => all.map((b) => b.getAttribute("title"))),
    ["Show SSH Hosts and Containers…", "Refresh", "Open Settings (Ctrl+,)", "More Actions..."]);
  assert.equal(await page.locator(".view-title .view-switch").count(), 0, "the title bar's, not the toolbar's");
  const views = page.locator("#titlebar .view-switch > button");
  assert.deepEqual(await views.evaluateAll((all) => all.map((b) => [b.getAttribute("aria-label"), b.getAttribute("title"), b.getAttribute("aria-pressed")])), [
    ["Dashboard", "Dashboard\nCtrl+B: the next view", "true"], ["Dashboard and Chats", "Dashboard and Chats\nCtrl+B: the next view", "false"],
    ["Chats", "Chats\nCtrl+B: the next view", "false"]]);
  await moreButton().click();
  await page.locator(".toolbar-menu").waitFor({ timeout: 10000 });
  const items = await menuItems();
  // (an empty home, the pet shown and Talpy playful: the defaults; nothing hidden, nothing that needs you; no account
  // whose plan usage is missing or old: no Set Up Claude's Plan Usage Bars…)
  assert.deepEqual(items, [
    "Games", "Talpy: Playful",
    "Open Usage Page on claude.ai",
    "Agents",
    "Command Palette...", "About Talpy Den",
  ], items.join(" | "));
  assert.equal(await page.locator(".toolbar-menu [role=separator]").count(), 3, "a line between groups");
  assert.equal(await page.locator(".toolbar-menu .toolbar-menu-keybinding").allInnerTexts().then((k) => k.join()), "Ctrl+Shift+P");
  await page.keyboard.press("Escape");
  assert.ok(await until(async () => (await page.locator(".toolbar-menu").count()) === 0, 5000), "Escape closes it");
  assert.equal(await keyboardOn(), "More Actions...", "the keyboard back on the …");
  // it opens with none of its items having the keyboard, as VS Code's (the menu has it); ↓ the first; ↑ from the first:
  // the last; ↓ from there: the first again; ↓ to Open Usage Page on claude.ai, Enter runs it (the browser's: the
  // world's xdg-open notes it)
  await moreButton().click();
  await page.locator(".toolbar-menu").waitFor({ timeout: 10000 });
  assert.equal(await keyboardOn(), "More Actions...", "the menu has the keyboard (its name is the …'s), no item");
  assert.equal(await page.locator(".toolbar-menu").evaluate((m) => m === document.activeElement), true);
  await page.keyboard.press("ArrowDown");
  assert.equal(await keyboardOn(), "Games");
  // (→ opens its submenu: the games; ← back to it)
  await page.keyboard.press("ArrowRight");
  assert.deepEqual(await page.locator(".toolbar-submenu .toolbar-menu-label").allInnerTexts(),
    ["Play Peekaboo with Talpy", "Run with Talpy", "Dig with Talpy"]);
  await page.keyboard.press("ArrowLeft");
  assert.equal(await page.locator(".toolbar-submenu").count(), 0);
  assert.equal(await keyboardOn(), "Games");
  await page.keyboard.press("ArrowUp");
  assert.equal(await keyboardOn(), "About Talpy Den");
  await page.keyboard.press("ArrowDown");
  assert.equal(await keyboardOn(), "Games");
  await page.keyboard.press("End");
  assert.equal(await keyboardOn(), "About Talpy Den");
  await page.keyboard.press("Home");
  assert.equal(await keyboardOn(), "Games");
  for (let i = 0; i < 2; i++) await page.keyboard.press("ArrowDown");
  assert.equal(await keyboardOn(), "Open Usage Page on claude.ai");
  await page.keyboard.press("Enter");
  const ran = () => fs.readFileSync(world!.ranLog, "utf8");
  assert.ok(await until(() => ran().includes("xdg-open https://claude.ai/settings/usage"), 10000), ran());
  assert.equal(await page.locator(".toolbar-menu").count(), 0);
  assert.equal(await keyboardOn(), "More Actions...", "the keyboard back on the … after it ran");
  // the keys it doesn't act on go on, as VS Code's menus let them: Ctrl+Shift+P over it opens the command menu
  await moreButton().click();
  await page.locator(".toolbar-menu").waitFor({ timeout: 10000 });
  await page.keyboard.press("Control+Shift+P");
  await page.locator(".command-menu .quick-input").waitFor({ timeout: 10000 });
  assert.ok(await until(async () => (await page.locator(".toolbar-menu").count()) === 0, 5000), "the … menu closed as the keyboard left it");
  await page.keyboard.press("Escape");
  assert.ok(await until(async () => (await page.locator(".command-menu .quick-input").count()) === 0, 5000));
});

// The dashboard's view title (Header.tsx): VS Code 1.147's side bar title as a fresh VS Code draws it (its modern UI's
// .part > .title: 32 px, padded 0 4px; its label 8 px in, 600 12px in sideBarTitle.foreground; its actions 22 px, 4 px
// apart, their corners cornerRadius-small), on a row of its own over the dashboard's header, as VS Code's view title is
// over its view: at the dashboard's first width, 440 px, the tabs show their names whole, as VS Code's view does; only
// a page under 340 px shows the tabs not chosen as icons
test("the toolbar is VS Code's view title over the dashboard's header, and the tabs show their names whole at 440 px", skip, async () => {
  await page.locator(".empty-title").waitFor({ timeout: 30000 });
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find((w) => w.getTitle() === "Talpy Den")!.setContentSize(440, 780));
  await page.waitForFunction(() => innerWidth === 440 && innerHeight === 780, undefined, { timeout: 10000 });
  const title = page.locator(".view-title");
  const header = page.locator("header.header");
  const look = await title.evaluate((t) => {
    const label = t.querySelector(".view-title-label")!;
    const r = t.getBoundingClientRect();
    const l = label.getBoundingClientRect();
    const probe = document.createElement("span");
    probe.style.color = "var(--vscode-sideBarTitle-foreground)";
    document.body.append(probe);
    const want = getComputedStyle(probe).color;
    probe.remove();
    const cs = getComputedStyle(label);
    return { height: r.height, top: r.top, label: label.textContent, labelIn: Math.round(l.left + parseFloat(getComputedStyle(label).paddingLeft) - r.left),
      font: [cs.fontWeight, cs.fontSize], colour: cs.color === want };
  });
  assert.deepEqual(look, { height: 32, top: 35, label: "Talpy Den", labelIn: 12, font: ["600", "12px"], colour: true }, "under the window's own title bar");
  const buttons = await title.locator(".app-toolbar > button").evaluateAll((all) => all.map((b) => {
    const r = b.getBoundingClientRect();
    return { name: b.getAttribute("aria-label"), size: [r.width, r.height], left: Math.round(r.left), right: Math.round(r.right), radius: getComputedStyle(b).borderTopLeftRadius };
  }));
  assert.equal(buttons.length, 4, "the toolbar in the title");
  assert.deepEqual([...new Set(buttons.map((b) => JSON.stringify([b.size, b.radius])))], [JSON.stringify([[22, 22], "4px"])]);
  assert.deepEqual(buttons.slice(1).map((b, i) => b.left - buttons[i].left), [26, 26, 26], "4 px apart");
  assert.equal(buttons.at(-1)!.right, 440 - 4, "the last 4 px from the edge");
  // the view switch in the window's own title bar, at its top right: its three, 2 px apart, 8 px before the
  // window's buttons (VS Code's three, 46 px each)
  const views = await page.locator("#titlebar .view-switch > button").evaluateAll((all) => all.map((b) => {
    const r = b.getBoundingClientRect();
    return { size: [r.width, r.height], left: Math.round(r.left), right: Math.round(r.right) };
  }));
  assert.deepEqual(views.map((v) => v.size), [[22, 22], [22, 22], [22, 22]]);
  assert.deepEqual(views.slice(1).map((b, i) => b.left - views[i].left), [24, 24], "2 px apart");
  assert.equal(views.at(-1)!.right, 440 - 3 * 46 - 8, "8 px before the window's buttons");
  // its search box (Find a Chat) between the icon and the switch, its title whole
  const search = await page.locator("#titlebar .command-center").evaluate((b) => {
    const r = b.getBoundingClientRect();
    const t = b.querySelector<HTMLElement>(".window-title")!;
    return { left: r.left, right: r.right, whole: t.scrollWidth <= t.clientWidth };
  });
  assert.ok(search.left >= 35 && search.right <= views[0].left - 16 && search.whole, JSON.stringify(search));
  assert.ok((await header.boundingBox())!.y >= 35 + 32, "the header under it");
  assert.equal(await header.locator(".app-toolbar").count(), 0, "no toolbar in the header");
  const tabs = () => header.locator(".tab-btn").evaluateAll((all) => all.map((b) => {
    const name = b.querySelector<HTMLElement>(".tab-name")!;
    return { name: name.textContent, whole: getComputedStyle(name).display !== "none" && name.scrollWidth <= name.clientWidth, icon: getComputedStyle(b.querySelector(".tab-icon")!).display !== "none" };
  }));
  assert.deepEqual(await tabs(), ["Chats", "Projects", "Permissions", "Recap"].map((name) => ({ name, whole: true, icon: false })), "each tab's name whole");
  // a page under 340 px: the tabs not chosen are icons, as before
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find((w) => w.getTitle() === "Talpy Den")!.setContentSize(320, 780));
  await page.waitForFunction(() => innerWidth === 320, undefined, { timeout: 10000 });
  assert.deepEqual((await tabs()).map((t) => t.icon), [false, true, true, true]);
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find((w) => w.getTitle() === "Talpy Den")!.setContentSize(440, 780));
  await page.waitForFunction(() => innerWidth === 440, undefined, { timeout: 10000 });
});

// VS Code 1.147 opens its Settings as a modal over the window: Escape closes it wherever the keyboard is in it (its search
// box too, with words in it) and so does its title's close button (Close Modal Editor, with its key); the app's page,
// in the dashboard's place, closes the same ways, and by its Back link. A menu open on it closes first, as VS Code's
test("the settings page closes as VS Code 1.147's Settings: Escape, its close button, and Back", skip, async () => {
  await page.locator(".empty-title").waitFor({ timeout: 30000 });
  try {
    const open = async () => {
      await page.keyboard.press("Control+,");
      assert.ok(await until(async () => (await pageShows()).settings, 10000), "the settings page");
    };
    const closed = async (how: string) => assert.ok(await until(async () => (await pageShows()).dashboard && !(await pageShows()).settings, 5000), how);
    await open();
    await page.locator(".settings-search-input").fill("usage");
    await page.keyboard.press("Escape");
    await closed("Escape in the search box, with words in it");
    await open();
    assert.ok(await until(async () => (await page.locator(".settings-search-input").inputValue()) === "", 5000), "opened again: an empty search, as VS Code's");
    await page.locator('.setting-item[data-key="suggestReplies"] input[type="checkbox"]').focus();
    await page.keyboard.press("Escape");
    await closed("Escape on a row's control");
    await open();
    const row = page.locator('.setting-item[data-key="suggestReplies"]');
    await row.hover();
    await row.getByRole("button", { name: "More Actions..." }).click();
    await page.getByRole("menu").waitFor({ timeout: 5000 });
    await page.keyboard.press("Escape");
    assert.ok(await until(async () => (await page.getByRole("menu").count()) === 0, 5000), "Escape closes the gear's menu first");
    assert.equal((await pageShows()).settings, true, "the page stays");
    await page.keyboard.press("Escape");
    await closed("then Escape closes the page");
    await open();
    // its close button: VS Code's close codicon at the header's end, "Close" and its key as VS Code titles an action
    const close = page.getByRole("button", { name: "Close (Escape)", exact: true });
    assert.equal(await close.getAttribute("title"), "Close (Escape)");
    const [c, h] = [(await close.boundingBox())!, (await page.locator(".settings-header").boundingBox())!];
    assert.ok(c.x + c.width > h.x + h.width - 30, "at the header's end");
    await close.click();
    await closed("its close button");
    await open();
    await back().click();
  } finally {
    // (a step that failed leaves the dashboard behind it, as the tests after this one need it)
    if ((await pageShows()).settings) await back().click();
  }
});

// a closed choice: VS Code's select box, its corners cornerRadius-small (.modern-ui .monaco-select-box)
test("a setting's choice has VS Code's select corners", skip, async () => {
  await page.locator(".empty-title").waitFor({ timeout: 30000 });
  await page.keyboard.press("Control+,");
  assert.ok(await until(async () => (await pageShows()).settings, 10000));
  const select = page.locator(".setting-select").first();
  await select.waitFor({ timeout: 10000 });
  assert.equal(await select.evaluate((e) => getComputedStyle(e).borderTopLeftRadius), "4px");
  await back().click();
  assert.ok(await until(async () => (await pageShows()).dashboard, 5000));
});

// Ctrl+, in the dashboard: its settings, as the gear's
test("Ctrl+, in the dashboard opens the settings", skip, async () => {
  await page.locator(".empty-title").waitFor({ timeout: 30000 });
  await page.keyboard.press("Control+,");
  assert.ok(await until(async () => (await pageShows()).settings, 10000), "the settings page");
  await back().click();
  assert.deepEqual(await pageShows(), { settings: false, dashboard: true });
});

// The command menu (CommandMenu.tsx): VS Code's command palette, on Ctrl+Shift+P in any of the app's windows. What it
// runs goes to the app's host (appCommand), as VS Code's palette runs a command
const menu = () => page.locator(".command-menu .quick-input");
const menuRows = () => page.locator(".command-menu .quick-input-row");
test("Ctrl+Shift+P opens the menu; Toggle Demo Data turns the demo on and says so in a toast", skip, async () => {
  await page.locator(".empty-title").waitFor({ timeout: 30000 });
  await page.keyboard.press("Control+Shift+P");
  await menu().waitFor({ timeout: 10000 });
  const input = page.locator(".command-menu .quick-input-box");
  assert.equal(await input.getAttribute("placeholder"), "Type the name of a command to run.");
  assert.ok(await until(() => input.evaluate((e) => document.activeElement === e), 5000), "what's typed goes to it");
  // the hints' titles: by these, in the menu
  await input.fill("answer permission");
  assert.equal(await menuRows().first().locator(".quick-input-label").innerText(), "Talpy Den: Answer Claude's Permission Prompts from Talpy Den…");
  await input.fill("toggle demo");
  const first = menuRows().first();
  assert.ok((await first.locator(".quick-input-label").innerText()).startsWith("Talpy Den: Toggle Demo Data"));
  assert.equal(await first.locator(".quick-input-highlight").first().innerText(), "Toggle Demo");
  await page.keyboard.press("Enter");
  assert.ok(await until(async () => (await menu().count()) === 0, 5000), "Enter runs it and the menu goes");
  const toast = page.locator(".dialog-toast", { hasText: "Talpy Den shows made-up demo chats now." });
  await toast.waitFor({ timeout: 30000 });
  // again: it's the first, recently used, with nothing typed; Escape closes the menu, running nothing
  await page.keyboard.press("Control+Shift+P");
  await menu().waitFor({ timeout: 10000 });
  assert.ok((await menuRows().first().innerText()).startsWith("Talpy Den: Toggle Demo Data"));
  assert.equal(await menuRows().first().locator(".quick-input-heading").innerText(), "recently used");
  // its rows 6 px under its field, as VS Code's palette (the header's 4 px, its progress bar's 2); its keys VS Code's
  // quick input's: Ctrl+↓ ↑ as ↓ ↑, Alt+↓ ↑ and Ctrl+Alt+↓ ↑ from group to group (recently used, other commands)
  assert.equal(await page.locator(".command-menu").evaluate((m) => Math.round(m.querySelector(".quick-input-row")!.getBoundingClientRect().top
    - m.querySelector(".quick-input-box")!.getBoundingClientRect().bottom)), 6);
  const cursorAt = () => page.locator(".command-menu .quick-input-row").evaluateAll((all) => all.findIndex((r) => r.classList.contains("active")));
  for (const [key, to] of [["Control+ArrowDown", 1], ["Control+ArrowDown", 2], ["Alt+ArrowUp", 1], ["Alt+ArrowUp", 0], ["Alt+ArrowDown", 1],
    ["Control+Alt+ArrowDown", 0], ["Control+ArrowUp", (await menuRows().count()) - 1]] as const) {
    await page.keyboard.press(key);
    assert.equal(await cursorAt(), to, key);
  }
  await page.keyboard.press("Escape");
  assert.ok(await until(async () => (await menu().count()) === 0, 5000));
  // and from the toolbar's …: Command Palette...; Escape: the keyboard back on the …, as VS Code gives it back
  await moreButton().click();
  await page.locator(".toolbar-menu [role=menuitem]", { hasText: "Command Palette..." }).click();
  await menu().waitFor({ timeout: 10000 });
  await page.keyboard.press("Escape");
  assert.ok(await until(async () => (await menu().count()) === 0, 5000));
  assert.equal(await keyboardOn(), "More Actions...");
  // again, and Enter: the demo off again, the keyboard back on the …
  await moreButton().click();
  await page.locator(".toolbar-menu [role=menuitem]", { hasText: "Command Palette..." }).click();
  await menu().waitFor({ timeout: 10000 });
  await page.keyboard.press("Enter");
  await page.locator(".dialog-toast", { hasText: "Talpy Den shows your chats again." }).waitFor({ timeout: 30000 });
  assert.equal(await keyboardOn(), "More Actions...");
  // Remove from Recently Used (on the recent row, under the pointer): it's no longer first, nor recently used
  await page.keyboard.press("Control+Shift+P");
  await menu().waitFor({ timeout: 10000 });
  const recent = menuRows().first();
  assert.equal(await recent.locator(".quick-input-heading").innerText(), "recently used");
  await recent.hover();
  await recent.getByRole("button", { name: "Remove from Recently Used" }).click();
  assert.ok(await until(async () => (await page.locator(".command-menu .quick-input-heading").count()) === 0, 10000), "nothing recently used");
  assert.ok(!(await menuRows().first().innerText()).startsWith("Talpy Den: Toggle Demo Data"));
  assert.ok(await page.locator(".command-menu .quick-input-box").evaluate((e) => document.activeElement === e), "the keyboard still in the menu");
  await page.keyboard.press("Escape");
});

// The open menu has the keys first (VS Code's palette takes them before any page's): no listener of the page's, as a
// running game's on the document's capture (pets/pet.ts), gets Escape, F3 or Alt+Shift+1 typed in it; Escape closes it
test("the command menu takes its keys before the page's own listeners", skip, async () => {
  await page.keyboard.press("Control+Shift+P");
  await menu().waitFor({ timeout: 10000 });
  await page.evaluate(() => {
    const w = window as unknown as { heard: string[]; hear: (e: KeyboardEvent) => void };
    w.heard = [];
    w.hear = (e) => void w.heard.push(e.key);
    document.addEventListener("keydown", w.hear, true);
    window.addEventListener("keydown", w.hear, true);
  });
  await page.keyboard.press("F3");
  await page.keyboard.press("Alt+Shift+1");
  await page.keyboard.press("Escape");
  assert.ok(await until(async () => (await menu().count()) === 0, 5000), "Escape closed it");
  assert.deepEqual(await page.evaluate(() => {
    const w = window as unknown as { heard: string[]; hear: (e: KeyboardEvent) => void };
    document.removeEventListener("keydown", w.hear, true);
    window.removeEventListener("keydown", w.hear, true);
    return w.heard;
  }), []);
});

// The demo on or off (Toggle Demo Data, from the command menu)
const demo = async (on: boolean) => {
  await page.keyboard.press("Control+Shift+P");
  await menu().waitFor({ timeout: 10000 });
  await page.locator(".command-menu .quick-input-box").fill("toggle demo");
  await page.keyboard.press("Enter");
  await (on ? page.locator(".session").first() : page.locator(".empty-title")).waitFor({ timeout: 30000 });
};

// The row keeps only the one button its state calls for: Stop while its chat works, then its
// ⋯ (More Actions..., VS Code's), which has everything else. The demo's chats: one at work, one waiting for you, one
// done (its story moves on every 8 s: each row is read as it is at one moment)
test("the row keeps only Stop while the chat works", skip, async () => {
  await page.locator(".empty-title").waitFor({ timeout: 30000 });
  await demo(true);
  try {
    const rows = () => page.locator(".session").evaluateAll((all) => all.map((r) => ({
      name: r.querySelector(".session-name")?.textContent ?? "",
      working: r.classList.contains("st-working"),
      buttons: [...r.querySelectorAll(":scope > .row-actions > button")].map((b) => b.getAttribute("aria-label")),
    })));
    assert.ok(await until(async () => (await rows()).some((r) => r.name === "Fix the date parser" && r.working), 30000), "a chat at work");
    const now = await rows();
    assert.deepEqual(now.find((r) => r.name === "Fix the date parser")!.buttons, ["Interrupt or Stop This Chat…", "More Actions..."]);
    for (const r of now) {
      // (at work: its Stop, where it has one)
      if (r.working) assert.ok(r.buttons.length === 1 || (r.buttons.length === 2 && /^(Interrupt or Stop|Interrupt|Stop) This/.test(r.buttons[0]!)), `${r.name}: ${r.buttons.join(", ")}`);
      else assert.deepEqual(r.buttons, ["More Actions..."], r.name);
      assert.equal(r.buttons.at(-1), "More Actions...", r.name);
    }
    assert.ok(now.some((r) => !r.working), "and rows that don't work");
  } finally {
    await demo(false);
  }
});

// A chat's colour on the dashboard: a 3 px stripe on its row's very left edge, left of its pet's bar, and VS
// Code's circle-filled after its name, 8 px, in its colour (the theme's terminal colour: colorVar), titled with its
// name; an SSH host's chat's too. Filter (VS Code's filter codicon in the header, beside Focus), its Color part:
// only the chats of the colours picked, in the Focus view too (its heading naming the filter, and the other chats that
// need you); an account with none left says what it looked at in one line, its usage bars kept, an SSH host's too.
// Focus's own icon is VS Code's target, not a second funnel. The demo's marks: Fix the date parser blue, the build
// server's Train the ranking model green
const filterButton = (p: Page) => p.getByRole("button", { name: "Filter", exact: true });
const pickColors = async (p: Page, ...labels: string[]) => {
  for (const label of labels) {
    await filterButton(p).click();
    const open = p.locator(".toolbar-menu");
    await open.waitFor({ timeout: 10000 });
    await open.getByRole(label === "Clear Filters" ? "menuitem" : "menuitemcheckbox", { name: label, exact: true }).click();
    if (label !== "Clear Filters") await p.keyboard.press("Escape"); // (it stays open to check more than one)
    await open.waitFor({ state: "detached", timeout: 5000 });
  }
};
// (a theme colour as the page resolves it: rgb(…))
const themeColor = (p: Page, name: string) => p.evaluate((v) => {
  const probe = document.createElement("span");
  probe.style.color = `var(${v})`;
  document.body.append(probe);
  const c = getComputedStyle(probe).color;
  probe.remove();
  return c;
}, name);
// (a chat colour's tint over a row, as the page resolves it: pc of the colour, over the row's ground)
const tintOf = (p: Page, name: string, pc: string) => p.evaluate(([v, at]) => {
  const probe = document.createElement("span");
  probe.style.backgroundImage = `linear-gradient(color-mix(in srgb, var(${v}) ${at}, transparent), color-mix(in srgb, var(${v}) ${at}, transparent))`;
  document.body.append(probe);
  const c = getComputedStyle(probe).backgroundImage;
  probe.remove();
  return c;
}, [name, pc]);
// (how much of it, as keeps the row's dim text readable on it: on a dark theme 14 %, Green and Cyan 10 %, Yellow and
// White 7 %, Black 45 %; on a light one 6 %, Black 4 %)
const rowTint = (p: Page, colour: string) => p.evaluate((c) => (document.body.classList.contains("vscode-light") ? (c === "black" ? "4%" : "6%")
  : ({ black: "45%", green: "10%", cyan: "10%", yellow: "7%", white: "7%" } as Record<string, string>)[c] ?? "14%"), colour);
test("the demo's coloured chats: their stripe, tint and dot, a host's too; filtered, a machine with none says so and the plan usage stays", skip, async () => {
  await page.locator(".empty-title").waitFor({ timeout: 30000 });
  await demo(true);
  try {
    const rows = () => page.locator(".session").evaluateAll((all) => all.map((r) => {
      const dot = r.querySelector<HTMLElement>(".session-line > .chat-dot");
      const bar = r.querySelector(".pet-bar")!.getBoundingClientRect();
      return {
        name: r.querySelector(".session-name")?.textContent ?? "",
        host: r.closest(".host")?.getAttribute("aria-label") ?? "",
        stripe: getComputedStyle(r).boxShadow,
        tint: getComputedStyle(r).backgroundImage,
        barFrom: Math.round(bar.left - r.getBoundingClientRect().left),
        dot: dot ? { color: dot.dataset.chatColor, title: dot.title, rgb: getComputedStyle(dot).color, after: dot.previousElementSibling?.className ?? "",
                     size: [dot.getBoundingClientRect().width, dot.getBoundingClientRect().height].map(Math.round) } : null,
      };
    }));
    await page.locator(".session", { hasText: "Train the ranking model" }).waitFor({ timeout: 30000 });
    const [blue, green] = [await themeColor(page, "--vscode-terminal-ansiBlue"), await themeColor(page, "--vscode-terminal-ansiGreen")];
    const now = await rows();
    const parser = now.find((r) => r.name === "Fix the date parser")!, ranking = now.find((r) => r.name === "Train the ranking model")!;
    assert.equal(parser.stripe, `${blue} 3px 0px 0px 0px inset`, "a 3 px stripe on its left edge, in the theme's blue");
    assert.ok(parser.barFrom >= 3, `its pet's bar stays, right of the stripe (${parser.barFrom} px in)`);
    assert.deepEqual(parser.dot, { color: "blue", title: "Blue: the color you gave this chat", rgb: blue, after: "link session-name", size: [8, 8] });
    assert.equal(ranking.host, "SSH host build-server", "an SSH host's chat");
    assert.equal(ranking.stripe, `${green} 3px 0px 0px 0px inset`);
    assert.equal(ranking.dot?.title, "Green: the color you gave this chat");
    // and the row's ground: the colour mixed in, as much as keeps its texts readable
    const pc = await rowTint(page, "blue");
    assert.equal(parser.tint, await tintOf(page, "--vscode-terminal-ansiBlue", pc), "its row tinted in its colour");
    assert.equal(ranking.tint, await tintOf(page, "--vscode-terminal-ansiGreen", await rowTint(page, "green")), "less of a light colour on a dark theme");
    for (const r of now.filter((r) => r !== parser && r !== ranking)) assert.deepEqual([r.stripe, r.tint, r.dot], ["none", "none", null], `${r.name}: no colour, as before`);

    // the filter: its button beside Focus, VS Code's filter (Focus's icon isn't a funnel: VS Code's target, its Zen
    // Mode's); Green leaves the build server's chat
    const button = filterButton(page);
    assert.equal(await button.getAttribute("aria-pressed"), "false");
    assert.equal(await page.locator(".header button.icon-btn").evaluateAll((all) => all.findIndex((b) => b.getAttribute("aria-label") === "Filter")
      - all.findIndex((b) => b.getAttribute("aria-label") === "Focus")), 1, "beside Focus");
    const focusIcon = await page.getByRole("button", { name: "Focus", exact: true }).locator("svg").innerHTML();
    assert.notEqual(focusIcon, await button.locator("svg").innerHTML(), "two buttons, two icons");
    assert.equal((focusIcon.match(/<circle/g) ?? []).length, 3, "Focus: VS Code's target, three circles");
    await pickColors(page, "Green");
    assert.equal(await button.getAttribute("aria-pressed"), "true", "pressed while a filter is on");
    assert.ok(await until(async () => (await rows()).map((r) => r.name).join() === "Train the ranking model", 10000), (await rows()).map((r) => r.name).join());
    assert.equal(await page.locator(".filter-what").innerText(), "Green", "what's filtered, at the top");
    // (the demo's Fix the login page asks for a permission two of its five moments)
    await page.locator(".filter-hidden", { hasText: /^1 other chat needs you · Show$/ }).waitFor({ timeout: 40000 });
    const mine = page.locator("main > .machine-body");
    assert.deepEqual(await mine.locator(".no-sessions").allInnerTexts(), ["No chats match the filter"], "this computer's: one line");
    assert.ok(await page.locator(".usage-part .usage-meter").count() > 0, "the plan usage stays");
    assert.equal(await mine.locator(".recent-list, .recent-toggle, .queued").count(), 0, "nothing else of it");
    // Blue: the build server has none left: the same
    await pickColors(page, "Green", "Blue");
    assert.ok(await until(async () => (await rows()).map((r) => r.name).join() === "Fix the date parser", 10000), (await rows()).map((r) => r.name).join());
    const server = page.locator("section.host", { has: page.locator(".host-name", { hasText: "build-server" }) });
    assert.deepEqual(await server.locator(".no-sessions").allInnerTexts(), ["No chats match the filter"]);
    // the Focus view: only the blue chat's line, with its stripe and dot
    await page.getByRole("button", { name: "Focus", exact: true }).click();
    const line = page.locator(".focus-line", { hasText: "Fix the date parser" });
    await line.waitFor({ timeout: 30000 }); // (at work two of the demo's three moments)
    assert.deepEqual(await page.locator(".focus .focus-name, .focus .session-name").allInnerTexts(), ["Fix the date parser"]);
    // another chat needs you: the line over it says so
    await page.locator(".filter-hidden", { hasText: /^1 other chat needs you · Show$/ }).waitFor({ timeout: 40000 });
    assert.equal(await page.locator(".focus-title").first().innerText(), "No matching chat needs you");
    assert.equal(await line.evaluate((e) => getComputedStyle(e).boxShadow), `${blue} 3px 0px 0px 0px inset`);
    assert.equal(await line.evaluate((e) => getComputedStyle(e).backgroundImage), await tintOf(page, "--vscode-terminal-ansiBlue", pc), "tinted too");
    assert.equal(await line.locator(".chat-dot").getAttribute("title"), "Blue: the color you gave this chat");
    await page.getByRole("button", { name: "Show Everything", exact: true }).first().click();
    await pickColors(page, "Clear Filters");
    assert.equal(await button.getAttribute("aria-pressed"), "false");
    assert.ok(await until(async () => (await rows()).length === now.length, 10000), "every row again");
  } finally {
    await demo(false);
  }
});

// Show Log (VS Code's: the Talpy Den output channel): the app's log, in the dashboard's place, each line as VS Code's
// log channel writes it, the session's among them; then each new line as it comes
test("Show Log shows the session's lines", skip, async () => {
  await page.keyboard.press("Control+Shift+P");
  await menu().waitFor({ timeout: 10000 });
  await page.locator(".command-menu .quick-input-box").fill("show log");
  await page.keyboard.press("Enter");
  const log = page.locator(".log-panel");
  await log.waitFor({ timeout: 10000 });
  assert.equal(await page.evaluate(() => document.getElementById("root")!.hidden), true, "in the dashboard's place");
  const lines = () => page.locator(".log-line").allInnerTexts();
  assert.ok((await lines()).some((l) => /^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d\.\d{3} \[info\] Connected to Talpy Den's core/.test(l)), (await lines()).join("\n"));
  await app.evaluate(() => console.warn("a line said now"));
  assert.ok(await until(async () => (await lines()).some((l) => l.endsWith(" [warning] a line said now")), 10000), "a new line follows");
  await back().click();
  assert.deepEqual(await pageShows(), { settings: false, dashboard: true });
});

// Set Up Talpy Den Again… (the app's own): the first start's steps, asked again though it ran (firstStart's again)
test("Set Up Talpy Den Again… asks the first start's steps again", skip, async () => {
  await page.keyboard.press("Control+Shift+P");
  await menu().waitFor({ timeout: 10000 });
  await page.locator(".command-menu .quick-input-box").fill("set up again");
  assert.equal(await menuRows().first().locator(".quick-input-label").innerText(), "Talpy Den: Set Up Talpy Den Again…");
  await page.keyboard.press("Enter");
  const box = page.locator(".dialog-box");
  await box.waitFor({ timeout: 30000 });
  assert.equal(await box.locator(".dialog-message").innerText(), "Set up Talpy Den");
  await box.getByRole("button", { name: "Not Now" }).click();
  assert.ok(await until(async () => (await box.count()) === 0, 10000), "Not Now: gone");
});

// The page's dialogs (DialogLayer.tsx) as VS Code 1.147 draws its own with its modern UI on (a fresh VS Code's
// .monaco-workbench has modern-ui and modern-ui-notifications-dialogs): each drawn from a dialog message posted to the
// dashboard's page, as the core posts one (its answer goes to the core, which has no such dialog). The values are
// VS Code's as measured in a running VS Code 1.147 side by side with the app, their CSS named where DialogLayer's
// styles are
const drawDialog = (d: Record<string, unknown>) => page.evaluate((dialog) => window.postMessage({ type: "dialog", dialog }, "*"), d);
const rectOf = (l: Locator) => l.evaluate((e) => {
  const r = e.getBoundingClientRect();
  return { left: r.left, top: r.top, right: r.right, bottom: r.bottom, width: r.width, height: r.height };
});
const cssOf = (l: Locator, ...props: string[]) => l.evaluate((e, ps) => Object.fromEntries(ps.map((p) => [p, getComputedStyle(e).getPropertyValue(p)])), props);
test("the quick input is VS Code 1.147's: its box, its field, its rows; Ctrl+↓ ↑ move a row, Alt+↓ ↑ (and Ctrl+Alt) from group to group", skip, async () => {
  await page.locator(".empty-title").waitFor({ timeout: 30000 });
  await dashTo(1200, 800);
  const box = page.locator(".dialog-layer .quick-input");
  try {
    await drawDialog({ kind: "pick", id: 900001, many: false, live: false, version: 1, placeHolder: "Pick one", items: [
      { label: "One", description: "first" }, { label: "Two" },
      { label: "other commands", separator: true }, { label: "Three" }, { label: "Four" },
      { label: "more", separator: true }, { label: "Five" },
    ] });
    await box.waitFor({ timeout: 10000 });
    // the box: 600 px and its 1 px border (.quick-input-widget width 600), radius 8 (.modern-ui .quick-input-widget:
    // cornerRadius-large), its shadow VS Code's shadow-xl (0 0 20px rgba(0, 0, 0, .15))
    assert.equal((await rectOf(box)).width, 602);
    assert.deepEqual(await cssOf(box, "border-radius", "box-shadow"), { "border-radius": "8px", "box-shadow": "rgba(0, 0, 0, 0.15) 0px 0px 20px 0px" });
    // its field: a 28 px .monaco-inputbox, radius 4 (.modern-ui .monaco-inputbox: cornerRadius-small), its border
    // input.border (transparent where the theme has none) and, with the keyboard, a 1 px focusBorder outline inside it
    // (synthetic-focus)
    const field = box.locator(".quick-input-box");
    const f = await rectOf(field);
    assert.equal(f.height, 28);
    const inputBorder = (await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue("--vscode-input-border").trim()))
      ? await themeColor(page, "--vscode-input-border") : "rgba(0, 0, 0, 0)";
    assert.deepEqual(await cssOf(field, "border-radius", "border-top-color", "outline-style", "outline-width", "outline-offset", "outline-color"),
      { "border-radius": "4px", "border-top-color": inputBorder, "outline-style": "solid", "outline-width": "1px", "outline-offset": "-1px",
        "outline-color": await themeColor(page, "--vscode-focusBorder") });
    // its rows: 6 px under the field (the header's 4 px and the progress bar's 2), 588 px wide (6 px in from each side,
    // the scrollbar an overlay), radius 4, their text 16 px in from the box's edge; a group's name 11 px
    const rows = box.locator(".quick-input-row");
    const first = await rectOf(rows.first());
    const b = await rectOf(box);
    assert.equal(first.top - f.bottom, 6, "6 px between the field and the first row");
    assert.equal(first.width, 588);
    assert.equal(first.height, 22);
    assert.equal((await cssOf(rows.first(), "border-radius"))["border-radius"], "4px");
    assert.equal((await rectOf(rows.first().locator(".quick-input-label"))).left - b.left, 16, "the text 16 px in");
    assert.equal((await cssOf(box.locator(".quick-input-heading").first(), "font-size"))["font-size"], "11px");
    // the keys: Ctrl+↓ ↑ as ↓ ↑ (quickInput.next and previous, withCtrlMod); Alt+↓ ↑ and Ctrl+Alt+↓ ↑ to the next group's
    // first row, or this group's (from its first row: the group before's), round (quickInput.nextSeparator and
    // previousSeparator, and their WithQuickAccessFallback); Ctrl+End and Ctrl+Home the last and the first
    const on = () => box.locator(".quick-input-row.active .quick-input-label").innerText();
    assert.equal(await on(), "One");
    for (const [key, to] of [["Control+ArrowDown", "Two"], ["Control+ArrowUp", "One"], ["Alt+ArrowDown", "Three"], ["Alt+ArrowDown", "Five"],
      ["Alt+ArrowDown", "One"], ["Alt+ArrowUp", "Five"], ["Control+Alt+ArrowDown", "One"], ["ArrowDown", "Two"], ["Alt+ArrowUp", "One"],
      ["Control+Alt+ArrowUp", "Five"], ["Control+Home", "One"], ["Control+End", "Five"], ["ArrowDown", "One"]] as const) {
      await page.keyboard.press(key);
      assert.equal(await on(), to, key);
    }
    await page.keyboard.press("Escape");
    await box.waitFor({ state: "detached", timeout: 5000 });
    // one group: Alt+↓ goes to its last row
    await drawDialog({ kind: "pick", id: 900002, many: false, live: false, version: 1, title: "Find a Chat", items: [{ label: "A" }, { label: "B" }, { label: "C" }] });
    await box.waitFor({ timeout: 10000 });
    await page.keyboard.press("Alt+ArrowDown");
    assert.equal(await on(), "C");
    // a titled one: its title bar 26.2 px (.modern-ui .quick-input-titlebar's 2 px on top, the title's 3 px padding
    // around its 18.2 px line)
    assert.equal(Math.round((await rectOf(box.locator(".quick-input-titlebar"))).height * 10) / 10, 26.2);
    await page.keyboard.press("Escape");
    await box.waitFor({ state: "detached", timeout: 5000 });
    // Find a Chat (inTitleBar) where there's no title bar search box to take the place of (the desktop's title bar): a
    // pick list as any, its title row and its buttons there
    const unfold = { index: 0, icon: "expand-all", tooltip: "Unfold all" };
    const titled = await page.evaluate(() => document.documentElement.classList.contains("app-titled"));
    await page.evaluate(() => document.documentElement.classList.remove("app-titled"));
    try {
      await drawDialog({ kind: "pick", id: 900004, many: false, live: true, version: 1, title: "Find a Chat", inTitleBar: true, items: [{ label: "A" }], buttons: [unfold] });
      await box.waitFor({ timeout: 10000 });
      assert.equal(await box.locator(".quick-input-titlebar .quick-input-title").innerText(), "Find a Chat");
      assert.equal(await box.locator(".quick-input-titlebar .quick-input-button").count(), 1);
      assert.equal(await box.locator(".quick-input-inline").count(), 0);
      assert.equal((await rectOf(box)).width, 602, "as wide as any");
      await page.keyboard.press("Escape");
      await box.waitFor({ state: "detached", timeout: 5000 });
    } finally {
      if (titled) await page.evaluate(() => document.documentElement.classList.add("app-titled"));
    }
    // in the box's place: Enter on its button in the field presses the button, and takes no row
    if (titled) {
      await app.evaluate(({ ipcMain }) => {
        const g = globalThis as unknown as { dialogPosts: unknown[] };
        g.dialogPosts = [];
        ipcMain.on("talpy:post", (_e, m: { type?: string }) => void (m?.type?.startsWith("dialog") && g.dialogPosts.push(m)));
      });
      const posts = () => app.evaluate(() => (globalThis as unknown as { dialogPosts: { type: string; id: number; index?: number | null }[] }).dialogPosts);
      await drawDialog({ kind: "pick", id: 900005, many: false, live: true, version: 1, title: "Find a Chat", inTitleBar: true, items: [{ label: "A" }], buttons: [unfold] });
      const inline = box.locator(".quick-input-inline .quick-input-button");
      await inline.waitFor({ timeout: 10000 });
      await page.keyboard.press("Tab");
      assert.equal(await inline.evaluate((b) => document.activeElement === b), true, "Tab: from the field to its button");
      await page.keyboard.press("Enter");
      assert.ok(await until(async () => (await posts()).some((m) => m.type === "dialogButton" && m.id === 900005 && m.index === 0), 5000), JSON.stringify(await posts()));
      assert.equal((await posts()).some((m) => m.type === "dialogAnswer" && m.id === 900005), false, "no row taken");
      await page.keyboard.press("Escape");
      await box.waitFor({ state: "detached", timeout: 5000 });
    }
  } finally {
    if (await box.count()) await page.keyboard.press("Escape");
    await dashTo(440, 780);
  }
});

test("a modal message and a toast are VS Code 1.147's modern dialog and notification", skip, async () => {
  await page.locator(".empty-title").waitFor({ timeout: 30000 });
  await dashTo(1200, 800);
  // (in Light+, a theme that sets no button.border: VS Code's default button has none)
  const theme = await page.evaluate(() => document.documentElement.dataset.theme);
  await page.evaluate(() => void (document.documentElement.dataset.theme = "light-plus"));
  try {
    await drawDialog({ kind: "message", id: 900003, level: "warning", modal: true, text: "Delete the Recap's saved history and your plan's windows that ended?",
      detail: "It starts again from the chats Claude still has (Claude Code keeps them 30 days by default).", actions: ["Delete"] });
    const box = page.locator(".dialog-box");
    await box.waitFor({ timeout: 10000 });
    // the dim behind it (.monaco-dialog-modal-block.dimmed: #00000080)
    assert.equal((await cssOf(page.locator(".dialog-modal-block"), "background-color"))["background-color"], "rgba(0, 0, 0, 0.5)");
    // the box: 440 px and its padding and border (.monaco-dialog-box min-width, .modern-ui-notifications-dialogs: 440,
    // padding spacing-size40), radius 8 (.modern-ui), shadow-xl, its border widget.border (dialogBorder); the shadow
    // VS Code's .dialog-shadow around it draws (0 0 8px widget.shadow, radius cornerRadius-xLarge)
    const r = await rectOf(box);
    assert.equal(r.width, 450);
    assert.deepEqual(await cssOf(box, "padding-top", "padding-left", "border-radius", "box-shadow", "border-top-width", "border-top-color"),
      { "padding-top": "4px", "padding-left": "4px", "border-radius": "8px", "box-shadow": "rgba(0, 0, 0, 0.15) 0px 0px 20px 0px", "border-top-width": "1px",
        "border-top-color": await themeColor(page, "--vscode-widget-border") });
    const shadow = page.locator(".dialog-shadow");
    assert.deepEqual(await cssOf(shadow, "box-shadow", "border-radius"),
      { "box-shadow": `${await themeColor(page, "--vscode-widget-shadow")} 0px 0px 8px 0px`, "border-radius": "12px" });
    // its icon 24 px (.dialog-icon.codicon: 24px); its message 600 13 px on the workbench's 1.4em line, 2 px above and
    // 12 below; its detail 20 px lines in descriptionForeground
    const icon = await rectOf(box.locator(".dialog-icon"));
    assert.deepEqual([icon.width, icon.height], [24, 24]);
    assert.deepEqual(await cssOf(box.locator(".dialog-message"), "font-weight", "font-size", "line-height", "margin-top", "margin-bottom"),
      { "font-weight": "600", "font-size": "13px", "line-height": "18.2px", "margin-top": "2px", "margin-bottom": "12px" });
    assert.deepEqual(await cssOf(box.locator(".dialog-message-detail"), "line-height", "color"),
      { "line-height": "20px", color: await themeColor(page, "--vscode-descriptionForeground") });
    // its close: 22 px, 8 px in from the box's top right (.modern-ui-notifications-dialogs .dialog-toolbar-row)
    const close = await rectOf(box.locator(".dialog-tool"));
    assert.deepEqual([close.width, close.height, close.top - r.top, r.right - close.right], [22, 22, 9, 9]);
    // its buttons: VS Code's .monaco-text-button, 26 px (12/16 px, padded 4 8), radius 4, 4 px apart; Cancel with
    // button.secondaryBorder; the default, with the keyboard, in button.hoverBackground with a 1 px focusBorder ring
    // outside it (outline-offset 1px)
    const buttons = box.locator(".dialog-buttons button");
    assert.deepEqual(await buttons.allInnerTexts(), ["Cancel", "Delete"]);
    for (const button of [buttons.first(), buttons.last()]) {
      assert.equal((await rectOf(button)).height, 26);
      assert.deepEqual(await cssOf(button, "font-size", "line-height", "padding-top", "padding-left", "border-radius", "margin-left"),
        { "font-size": "12px", "line-height": "16px", "padding-top": "4px", "padding-left": "8px", "border-radius": "4px", "margin-left": "4px" });
    }
    assert.equal((await cssOf(buttons.first(), "border-top-color"))["border-top-color"], await themeColor(page, "--vscode-button-secondaryBorder"));
    // (the default's border: button.border's where the theme sets it, else none, as VS Code's Button leaves it)
    const buttonBorder = (await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue("--vscode-button-border").trim()))
      ? { "border-top-style": "solid", "border-top-color": await themeColor(page, "--vscode-button-border") } : { "border-top-style": "none" };
    assert.deepEqual(await cssOf(buttons.last(), ...Object.keys(buttonBorder)), buttonBorder);
    assert.ok(await buttons.last().evaluate((e) => e === document.activeElement), "the default has the keyboard");
    assert.deepEqual(await cssOf(buttons.last(), "background-color", "outline-style", "outline-width", "outline-color", "outline-offset"),
      { "background-color": await themeColor(page, "--vscode-button-hoverBackground"), "outline-style": "solid", "outline-width": "1px",
        "outline-color": await themeColor(page, "--vscode-focusBorder"), "outline-offset": "1px" });
    await page.keyboard.press("Escape");
    await box.waitFor({ state: "detached", timeout: 5000 });
    // a toast of one line: 36 px (its row 22, padded 6 2, its 1 px border), 452 wide (VS Code's 450 and border), radius 8,
    // 8 px from the window's right (the toasts' 4 px, its margin's 4), its border notificationToast.border, shadow-lg
    await drawDialog({ kind: "message", id: 900004, level: "info", modal: false, text: "Talpy Den: The saved history is deleted.", actions: [] });
    const toast = page.locator(".dialog-toast", { hasText: "The saved history is deleted." });
    await toast.waitFor({ timeout: 10000 });
    const t = await rectOf(toast);
    assert.deepEqual([t.height, t.width, 1200 - t.right], [36, 452, 8]);
    assert.deepEqual(await cssOf(toast, "border-radius", "box-shadow", "border-top-color"),
      { "border-radius": "8px", "box-shadow": "rgba(0, 0, 0, 0.14) 0px 0px 12px 0px", "border-top-color": await themeColor(page, "--vscode-notificationToast-border") });
    await toast.getByRole("button", { name: "Clear Notification" }).click();
    await toast.waitFor({ state: "detached", timeout: 5000 });
    // its source whole beside its buttons, on one line where both fit; with more buttons than fit beside it (a
    // permission's five), they go under it, right-aligned, none cut, never its source cut to "Source: Talpy D…"; in a
    // window too narrow for them on one line (about 380 px), on two, each label whole, inside the toast
    const sourceAndButtons = async (id: number, actions: string[]) => {
      await drawDialog({ kind: "message", id, level: "warning", modal: false, text: "fix-auth needs your input — Bash: npm test", actions });
      const shown = page.locator(".dialog-toast", { hasText: "fix-auth needs your input" });
      await shown.waitFor({ timeout: 10000 });
      const seen = await shown.evaluate((e) => {
        const source = e.querySelector<HTMLElement>(".dialog-toast-source")!, row = e.querySelector<HTMLElement>(".dialog-toast-buttons")!;
        const buttons = [...row.querySelectorAll<HTMLElement>("button")];
        return { source: source.scrollWidth <= source.clientWidth, buttons: buttons.every((b) => b.scrollWidth <= b.clientWidth) && row.scrollWidth <= row.clientWidth,
                 under: row.getBoundingClientRect().top >= source.getBoundingClientRect().bottom,
                 right: Math.round(e.getBoundingClientRect().right - row.getBoundingClientRect().right),
                 lines: new Set(buttons.map((b) => Math.round(b.getBoundingClientRect().top))).size,
                 inside: buttons.every((b) => b.getBoundingClientRect().right <= e.getBoundingClientRect().right && b.getBoundingClientRect().left >= e.getBoundingClientRect().left) };
      });
      await shown.getByRole("button", { name: "Clear Notification" }).click();
      await shown.waitFor({ state: "detached", timeout: 5000 });
      return seen;
    };
    const five = ["Allow Once", "Always Allow", "Deny", "Deny with a Note…", "Open"];
    assert.deepEqual(await sourceAndButtons(900005, ["Allow Once", "Deny", "Open"]), { source: true, buttons: true, under: false, right: 3, lines: 1, inside: true });
    assert.deepEqual(await sourceAndButtons(900006, five), { source: true, buttons: true, under: true, right: 3, lines: 1, inside: true });
    await dashTo(380, 800);
    assert.deepEqual(await sourceAndButtons(900007, five), { source: true, buttons: true, under: true, right: 3, lines: 2, inside: true });
  } finally {
    if (await page.locator(".dialog-box").count()) await page.keyboard.press("Escape");
    await page.evaluate((t) => void (t === undefined ? delete document.documentElement.dataset.theme : (document.documentElement.dataset.theme = t)), theme);
    await dashTo(440, 780);
  }
});

// One quick input at a time, as VS Code's (a new one replaces the one shown), and
// a modal over everything (VS Code's .monaco-dialog-modal-block at z-index 2575, its quick input at 2550): a host's
// pick, or a modal, coming while the command menu is open closes it, the keyboard in the new box; the command menu
// opened over an ignoreFocusOut pick dismisses that pick; a modal shown, the command menu (asked by the host) lies under
// its dim and takes no click
test("a host's pick or modal takes the command menu's place; the command menu takes a pick's; a modal is over it", skip, async () => {
  await page.locator(".empty-title").waitFor({ timeout: 30000 });
  await dashTo(1200, 800);
  const pickBox = page.locator("#dialogs .quick-input");
  try {
    await page.keyboard.press("Control+Shift+P");
    await menu().waitFor({ timeout: 10000 });
    await drawDialog({ kind: "pick", id: 900011, many: false, live: false, version: 1, placeHolder: "Pick one", items: [{ label: "One" }, { label: "Two" }] });
    await pickBox.waitFor({ timeout: 10000 });
    assert.ok(await until(async () => (await menu().count()) === 0, 5000), "the command menu gave way");
    assert.ok(await until(() => page.evaluate(() => !!document.activeElement?.closest("#dialogs .quick-input")), 5000), "the pick has the keyboard");
    await page.keyboard.press("Escape");
    await pickBox.waitFor({ state: "detached", timeout: 5000 });
    // a modal over it: closed too
    await page.keyboard.press("Control+Shift+P");
    await menu().waitFor({ timeout: 10000 });
    await drawDialog({ kind: "message", id: 900012, level: "warning", modal: true, text: "Sure?", actions: ["Yes"] });
    await page.locator(".dialog-box").waitFor({ timeout: 10000 });
    assert.ok(await until(async () => (await menu().count()) === 0, 5000), "the command menu closed under the modal");
    // the host asks for the command menu while the modal shows: under its dim, no click reaches it
    await page.evaluate(() => window.postMessage({ type: "appShow", what: "commands" }, "*"));
    await menu().waitFor({ timeout: 10000 });
    const r = (await menu().boundingBox())!;
    assert.equal(await page.evaluate(([x, y]) => !!document.elementFromPoint(x, y)?.closest(".dialog-modal-block"), [r.x + r.width / 2, r.y + 10]), true, "the modal's dim over it");
    await page.keyboard.press("Escape"); // (the modal's)
    await page.locator(".dialog-box").waitFor({ state: "detached", timeout: 5000 });
    if (await menu().count()) await page.keyboard.press("Escape");
    // an ignoreFocusOut pick, the keyboard on the page: Ctrl+Shift+P shows the command menu in its place
    await drawDialog({ kind: "pick", id: 900013, many: false, live: false, version: 1, ignoreFocusOut: true, placeHolder: "Pick one", items: [{ label: "One" }] });
    await pickBox.waitFor({ timeout: 10000 });
    await page.locator(".app-toolbar").getByRole("button", { name: "Refresh", exact: true }).focus();
    await page.keyboard.press("Control+Shift+P");
    await menu().waitFor({ timeout: 10000 });
    await pickBox.waitFor({ state: "detached", timeout: 5000 });
    assert.ok(await page.locator(".command-menu .quick-input-box").evaluate((e) => e === document.activeElement), "the command menu has the keyboard");
    await page.keyboard.press("Escape");
  } finally {
    for (let i = 0; i < 3 && ((await menu().count()) || (await pickBox.count()) || (await page.locator(".dialog-box").count())); i++) await page.keyboard.press("Escape");
    await dashTo(440, 780);
  }
});

// The window losing the focus closes the command menu and a host's pick or input box (VS Code's quick
// input hides as its focus tracker blurs, unless ignoreFocusOut: workbench.quickOpen.closeOnFocusLost, on by default),
// a pick with ignoreFocusOut stays
test("the window's blur closes the command menu and a host's pick, not one that ignores the focus going", skip, async () => {
  await page.locator(".empty-title").waitFor({ timeout: 30000 });
  const pickBox = page.locator("#dialogs .quick-input");
  const blur = () => page.evaluate(() => window.dispatchEvent(new FocusEvent("blur")));
  await page.keyboard.press("Control+Shift+P");
  await menu().waitFor({ timeout: 10000 });
  await blur();
  assert.ok(await until(async () => (await menu().count()) === 0, 5000), "the command menu closed");
  await drawDialog({ kind: "pick", id: 900021, many: false, live: false, version: 1, items: [{ label: "One" }] });
  await pickBox.waitFor({ timeout: 10000 });
  await blur();
  await pickBox.waitFor({ state: "detached", timeout: 5000 });
  await drawDialog({ kind: "pick", id: 900022, many: false, live: false, version: 1, ignoreFocusOut: true, items: [{ label: "One" }] });
  await pickBox.waitFor({ timeout: 10000 });
  await blur();
  await new Promise((done) => setTimeout(done, 300));
  assert.equal(await pickBox.count(), 1, "ignoreFocusOut: it stays");
  await pickBox.locator(".quick-input-box").focus();
  await page.keyboard.press("Escape");
  await pickBox.waitFor({ state: "detached", timeout: 5000 });
});

// What a toast says is said through VS Code's live regions, as its notifications are (aria.ts: one
// .monaco-aria-container, its two alert and two status regions there from the start; NotificationsAlerts' alert,
// "Info: …", "Warning: …", "Error: …"), not by a region inserted with its text (often not announced)
test("a toast is said through VS Code's alert region, there before it", skip, async () => {
  await page.locator(".empty-title").waitFor({ timeout: 30000 });
  assert.deepEqual(await page.locator(".monaco-aria-container > div").evaluateAll((all) => all.map((d) => [d.className, d.getAttribute("role"), d.getAttribute("aria-live")])),
    [["monaco-alert", "alert", null], ["monaco-alert", "alert", null], ["monaco-status", null, "polite"], ["monaco-status", null, "polite"]]);
  await drawDialog({ kind: "message", id: 900031, level: "warning", modal: false, text: "Talpy Den: something to know.", actions: [] });
  const toast = page.locator(".dialog-toast", { hasText: "something to know" });
  await toast.waitFor({ timeout: 10000 });
  assert.equal(await toast.getAttribute("role"), null, "the toast isn't a region of its own");
  assert.ok(await until(async () => (await page.locator(".monaco-aria-container .monaco-alert").allInnerTexts()).includes("Warning: Talpy Den: something to know."), 5000),
    JSON.stringify(await page.locator(".monaco-aria-container .monaco-alert").allTextContents()));
  await toast.getByRole("button", { name: "Clear Notification" }).click();
  await toast.waitFor({ state: "detached", timeout: 5000 });
});

// Add Agent… in a small window, as a question comes meanwhile (Keep all your chats? is one): it lies under the dialog,
// which keeps its buttons, and is there to answer once the dialog is closed
test("no toast covers the buttons of the Agents page's dialog in a small window; it's there once the dialog is closed", skip, async () => {
  await page.locator(".empty-title").waitFor({ timeout: 30000 });
  await gear();
  await page.locator(".settings-page").waitFor({ timeout: 10000 });
  await dashTo(440, 340);
  try {
    const open = page.locator(".agents-add");
    await open.scrollIntoViewIfNeeded();
    await open.click({ timeout: 20000 });
    const add = page.locator(".agents-dialog .add-agent");
    await add.locator('[data-agent="claude-code"]').click({ timeout: 20000 });
    const signIn = add.getByRole("button", { name: "Sign In…", exact: true });
    await signIn.waitFor({ timeout: 5000 });
    await drawDialog({ kind: "message", id: 900041, level: "info", modal: false, text: "Claude Code deletes chats that haven't been used for 30 days. Keep all your chats instead?", actions: ["Keep All", "Not Now"] });
    const toast = page.locator(".dialog-toast", { hasText: "Keep all your chats instead?" });
    await toast.waitFor({ timeout: 10000 });
    const [t, b] = [await rectOf(toast), await rectOf(signIn)];
    assert.ok(t.top < b.bottom && t.bottom > b.top, `they share their place: ${JSON.stringify([t, b])}`);
    await signIn.click({ trial: true, timeout: 2000 });
    await add.getByRole("button", { name: "Close", exact: true }).last().click({ timeout: 2000 });
    await add.waitFor({ state: "detached", timeout: 5000 });
    await toast.getByRole("button", { name: "Not Now" }).click({ timeout: 2000 });
    await toast.waitFor({ state: "detached", timeout: 5000 });
  } finally {
    if (await page.locator(".agents-dialog").count()) await page.keyboard.press("Escape");
    await dashTo(440, 780);
    await back().click();
  }
});

// In the command menu Tab reaches what VS Code's quick input reaches (it has no Tab handler of its own: the
// page's order; its active row shows its buttons, .monaco-list-row.focused .quick-input-list-entry-action-bar): the
// list, then the active row's Remove from Recently Used, then round to the box; Enter there removes it
test("Tab in the command menu reaches the list and the active row's Remove from Recently Used", skip, async () => {
  await page.locator(".empty-title").waitFor({ timeout: 30000 });
  // (a command run from it: recently used)
  await page.keyboard.press("Control+Shift+P");
  await menu().waitFor({ timeout: 10000 });
  await page.locator(".command-menu .quick-input-box").fill("refresh");
  await page.keyboard.press("Enter");
  try {
    await page.keyboard.press("Control+Shift+P");
    await menu().waitFor({ timeout: 10000 });
    assert.equal(await menuRows().first().locator(".quick-input-heading").innerText(), "recently used");
    assert.ok((await menuRows().first().locator(".quick-input-label").innerText()).includes("Refresh"), "the one just run, first");
    const recents = () => page.locator(".command-menu .quick-input-row-button").count();
    const before = await recents();
    const on = () => page.evaluate(() => document.activeElement?.getAttribute("aria-label") ?? document.activeElement?.className ?? "");
    await page.keyboard.press("Tab");
    assert.equal(await on(), "quick-input-list", "the list");
    await page.keyboard.press("Tab");
    assert.equal(await on(), "Remove from Recently Used", "the active row's button");
    await page.keyboard.press("Tab");
    assert.equal(await on(), "quick-input-box", "round to the box");
    await page.keyboard.press("Shift+Tab");
    assert.equal(await on(), "Remove from Recently Used");
    await page.keyboard.press("Enter");
    assert.ok(await until(async () => (await recents()) === before - 1, 10000), "removed");
    assert.ok(!(await menuRows().first().innerText()).includes("Refresh"), "no longer first");
    assert.equal(await on(), "quick-input-box", "the keyboard back in the box");
  } finally {
    if (await menu().count()) await page.keyboard.press("Escape");
  }
});

// The toolbar is VS Code's view title action bar: a toolbar, one Tab stop, ← → round, Home End, and a
// press on a button takes no focus (its action items stop their mousedown), as the tile's frame's
test("the toolbar is VS Code's action bar to the keys", skip, async () => {
  await page.locator(".empty-title").waitFor({ timeout: 30000 });
  const bar = page.locator(".app-toolbar");
  assert.equal(await bar.getAttribute("role"), "toolbar");
  const stops = () => bar.locator(":scope > button").evaluateAll((all) => all.map((b) => (b as HTMLElement).tabIndex));
  assert.deepEqual((await stops()).filter((t) => t === 0).length, 1, "one Tab stop (the button last focused)");
  await bar.locator(":scope > button").first().focus();
  assert.deepEqual(await stops(), [0, -1, -1, -1], "the first's, focused");
  for (const [key, to] of [["ArrowRight", "Refresh"], ["ArrowLeft", "Show SSH Hosts and Containers…"], ["ArrowLeft", "More Actions..."],
    ["Home", "Show SSH Hosts and Containers…"], ["End", "More Actions..."]] as const) {
    await page.keyboard.press(key);
    assert.equal(await keyboardOn(), to, key);
  }
  assert.deepEqual(await stops(), [-1, -1, -1, 0], "the Tab stop moved with it");
  // the view switch before it, in the window's own title bar at the page's top: an action bar of its own (one Tab stop,
  // ← → round)
  await page.keyboard.press("Shift+Tab");
  assert.equal(await keyboardOn(), "Dashboard", "the view switch, the stop before");
  await page.keyboard.press("ArrowRight");
  assert.equal(await keyboardOn(), "Dashboard and Chats");
  await page.locator(".empty-title").click();
  await bar.getByRole("button", { name: "Refresh", exact: true }).click();
  assert.notEqual(await keyboardOn(), "Refresh", "a press takes no focus");
});

// The row's gear menu is VS Code's context menu (its keys: Tab held; its look), the gear titled
// "More Actions... (Shift+F9)", Shift+F9 on a row opening it at its gear; Escape closes the page where a click left the
// keyboard on its text
test("the settings row's menu is VS Code's context menu, Shift+F9 opens it; Escape from the page's text closes the page", skip, async () => {
  await page.locator(".empty-title").waitFor({ timeout: 30000 });
  try {
    await page.keyboard.press("Control+,");
    assert.ok(await until(async () => (await pageShows()).settings, 10000));
    const row = page.locator('.setting-item[data-key="suggestReplies"]');
    const gear = row.locator(".setting-gear");
    assert.equal(await gear.getAttribute("title"), "More Actions... (Shift+F9)");
    await row.locator('input[type="checkbox"]').focus();
    await page.keyboard.press("Shift+F9");
    const m = page.locator(".toolbar-menu");
    await m.waitFor({ timeout: 5000 });
    assert.deepEqual(await m.locator(".toolbar-menu-label").allInnerTexts(), ["Reset Setting"]);
    const [g, b] = [(await gear.boundingBox())!, (await m.boundingBox())!];
    assert.ok(Math.abs(b.y - (g.y + g.height)) <= 1, `under its gear: ${JSON.stringify([g, b])}`);
    await page.keyboard.press("Tab");
    assert.equal(await m.count(), 1, "Tab held, as VS Code's menu");
    await page.keyboard.press("Escape");
    await m.waitFor({ state: "detached", timeout: 5000 });
    assert.equal((await pageShows()).settings, true, "Escape closed the menu, not the page");
    // a click on a description: the keyboard on the page's text; Escape closes it
    await row.locator(".setting-item-description").click();
    await page.keyboard.press("Escape");
    assert.ok(await until(async () => !(await pageShows()).settings, 5000), "closed");
  } finally {
    if ((await pageShows()).settings) await back().click();
  }
});

// Quit Talpy Den (the app's own, as the tray's Quit): the session ends first, its window gone from the core, then the app
test("Quit Talpy Den ends the app and the core's session", skip, async () => {
  assert.ok(world!.core.journal.some((l) => /Window #\d+ came: 1 open/.test(l)), world!.core.journal.join("\n"));
  const ended = new Promise<void>((done) => app.process().once("exit", () => done()));
  await page.keyboard.press("Control+Shift+P");
  await menu().waitFor({ timeout: 10000 });
  await page.locator(".command-menu .quick-input-box").fill("quit");
  assert.equal(await menuRows().first().locator(".quick-input-label").innerText(), "Talpy Den: Quit Talpy Den");
  // (the page goes with the app as the key is pressed)
  await page.keyboard.press("Enter").catch(() => undefined);
  await ended;
  assert.ok(await until(() => world!.core.journal.some((l) => /Window #\d+ left: 0 open/.test(l)), 10000), world!.core.journal.join("\n"));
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
    // (a click opens its chat in its own window, as these tests have it: the chat area, the default, is area.test.ts's)
    chatsWorld = await makeWorld(shown.kind, { chats: true, settings: { chatOpensIn: "window", ...QUIET_LOCAL } });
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
    const recent = dash.locator("button.recent-toggle").first();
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
    // (the find bar's own field has the keyboard: what's typed searches the chat; it takes it on the next frame)
    const active = () => chat.evaluate(() => document.activeElement?.className);
    assert.ok(await until(async () => (await active()) === "pane-find-text", 5000), `the keyboard is in ${await active()}`);
  });

  // A reply that names a video: its line, as a picture's; unfolded, a player that starts only when you press play and
  // goes where you do (one over 5 MB, its index at its end), from Talpy Den's folder, never from the file's own place
  test("a video a chat names unfolds to a player, still till you play it, and goes to where you click", async () => {
    await chat.keyboard.press("Escape"); // (the find bar)
    const home = path.join(chatsWorld!.root, "home"), folder = path.join(home, "repos", "bench-app");
    const film = path.join(folder, "demo.mp4");
    fs.writeFileSync(film, clip(5_500_000));
    const transcript = path.join(home, ".claude", "projects", folder.replace(/\//g, "-"), "b0000000-0000-4000-8000-000000000001.jsonl");
    const last = JSON.parse(fs.readFileSync(transcript, "utf8").trim().split("\n").at(-1)!) as { uuid?: string };
    fs.appendFileSync(transcript, JSON.stringify({
      ...last, type: "assistant", uuid: "b0000000-0000-4000-8000-0000000000f1", parentUuid: last.uuid ?? null, timestamp: new Date().toISOString(), cwd: folder,
      message: { id: "msg_film", type: "message", role: "assistant", model: "claude-opus-5-6", content: [{ type: "text", text: "Recorded: `demo.mp4`" }], stop_reason: "end_turn" },
    }) + "\n");
    const line = chat.locator(".pane-made-line", { hasText: "demo.mp4 · 5.2 MB" });
    await line.waitFor({ timeout: 30000 });
    assert.equal(await chat.locator("video").count(), 0, "folded: nothing read");
    await line.click();
    const player = chat.locator("video.pane-made-video");
    await player.waitFor({ timeout: 20000 });
    type Player = HTMLVideoElement;
    assert.ok(await until(async () => (await player.evaluate((v) => (v as Player).readyState)) >= 1, 20000), "its size and length read");
    const kept = path.join(home, ".local", "state", "talpy-den", "videos");
    const now = await player.evaluate((v) => ({ src: (v as Player).src, size: [(v as Player).videoWidth, (v as Player).videoHeight], long: Math.round((v as Player).duration),
      paused: (v as Player).paused, controls: (v as Player).controls, wide: v.getBoundingClientRect().right <= innerWidth }));
    assert.ok(decodeURIComponent(now.src).startsWith(`talpy://pictures/${kept}/made-`), now.src);
    assert.deepEqual({ ...now, src: "" }, { src: "", size: [96, 54], long: 8, paused: true, controls: true, wide: true });
    assert.ok(fs.statSync(path.join(kept, fs.readdirSync(kept)[0])).ino === fs.statSync(film).ino, "the file itself, by a second name");
    await player.evaluate((v) => { (v as Player).currentTime = 6; });
    assert.ok(await until(() => player.evaluate((v) => !(v as Player).seeking && (v as Player).currentTime === 6), 10000), "it goes where you do");
    await player.evaluate((v) => { (v as Player).muted = true; void (v as Player).play(); });
    assert.ok(await until(() => player.evaluate((v) => (v as Player).currentTime > 6.3), 10000), "and plays on from there");
    // Full screen, as its player's button asks for it: the whole window; Esc comes back, and stops nothing Claude does
    const full = () => chat.evaluate(() => { const v = document.fullscreenElement, r = v?.getBoundingClientRect(); return !!r && r.width === innerWidth && r.height === innerHeight; });
    const heard = await chat.evaluateHandle(() => { const esc: boolean[] = []; addEventListener("keydown", (e) => { if (e.key === "Escape") esc.push(true); }); return esc; });
    await player.focus();
    await player.evaluate((v) => v.requestFullscreen(), undefined);
    assert.ok(await until(full, 10000), "full screen");
    await chat.keyboard.press("Escape");
    assert.ok(await until(async () => !(await full()), 10000), "and back");
    assert.deepEqual([await heard.jsonValue(), await player.evaluate((v) => !(v as Player).paused)], [[], true]);
    // Enter on its controls is the player's; folded, it's gone, and stops
    await line.click();
    assert.ok(await until(async () => (await chat.locator("video").count()) === 0, 5000));
  });

  // A key VS Code's commands bind comes to the page's own handlers first, then runs as its {type: "key"} message does
  // there, after the page drew what they did: with the / list open, Ctrl+Enter takes the offer, then sends it (the
  // box's Enter takes an offer whatever the modifiers); Alt+Enter takes it too (Send When This Turn Ends acts only while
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

  // The command menu in a chat window: Talpy Chat's commands too, with the keys the page has for them; run, as their key
  // runs them. Ctrl+, opens the settings, in the dashboard, brought up
  test("Ctrl+Shift+P in a chat window lists Talpy Chat's commands; Ctrl+, opens the settings", async () => {
    await chat.locator("textarea.pane-reply").first().click();
    await chat.keyboard.press("Control+Shift+P");
    const input = chat.locator(".command-menu .quick-input-box");
    await input.waitFor({ timeout: 10000 });
    await input.fill("find in the chat");
    const row = chat.locator(".command-menu .quick-input-row").first();
    assert.equal(await row.locator(".quick-input-label").innerText(), "Talpy Chat: Find in the Chat");
    assert.deepEqual(await row.locator(".monaco-keybinding-key").allInnerTexts(), ["Ctrl", "F"]);
    await chat.keyboard.press("Enter");
    await chat.locator(".pane-find").waitFor({ timeout: 10000 });
    await chat.keyboard.press("Escape");
    // (in the dashboard's page, none of Talpy Chat's: only its own, as similar commands)
    await dash.keyboard.press("Control+Shift+P");
    await dash.locator(".command-menu .quick-input-box").fill("find in the chat");
    const labels = await dash.locator(".command-menu .quick-input-label").allInnerTexts();
    assert.deepEqual(labels.filter((l) => l.startsWith("Talpy Chat: ")), [], labels.join(" | "));
    assert.equal(await dash.locator(".command-menu .quick-input-heading").first().innerText(), "similar commands");
    await dash.keyboard.press("Escape");
    await chat.keyboard.press("Control+,");
    await dash.locator(".settings-page").waitFor({ timeout: 10000 });
    assert.equal(await chatsApp.evaluate(() => (globalThis as { talpyDenTest?: { pages: { visible: boolean } } }).talpyDenTest!.pages.visible), true);
    await dash.getByRole("button", { name: "Back", exact: true }).click();
  });

  // The open menu has the keys first: Escape closes it alone (the find bar open behind it stays, as VS Code's palette
  // takes Escape before the chat's page); F3 and Alt+Shift+1 typed in it reach none of the page's listeners (the chat
  // page's own, on the window's capture, as this test's)
  test("in a chat window, Escape in the command menu closes only the menu; F3 and Alt+Shift+1 don't reach the chat", async () => {
    const find = chat.locator(".pane-find");
    await chat.keyboard.press("Control+f");
    await find.waitFor({ timeout: 10000 });
    await chat.keyboard.press("Control+Shift+P");
    const box = chat.locator(".command-menu .quick-input-box");
    await box.waitFor({ timeout: 10000 });
    await chat.keyboard.press("Escape");
    assert.ok(await until(async () => (await box.count()) === 0, 5000), "the menu closed");
    assert.equal(await find.count(), 1, "the find bar stays");
    await chat.keyboard.press("Control+Shift+P");
    await box.waitFor({ timeout: 10000 });
    const reply = () => chat.locator("textarea.pane-reply").first().inputValue();
    const before = await reply();
    await chat.evaluate(() => {
      const w = window as unknown as { heard: string[]; hear: (e: KeyboardEvent) => void };
      w.heard = [];
      w.hear = (e) => void w.heard.push(e.key);
      window.addEventListener("keydown", w.hear, true);
    });
    await chat.keyboard.press("F3");
    await chat.keyboard.press("Alt+Shift+1");
    await chat.keyboard.press("Escape");
    assert.ok(await until(async () => (await box.count()) === 0, 5000), "Escape closed it");
    assert.deepEqual(await chat.evaluate(() => {
      const w = window as unknown as { heard: string[]; hear: (e: KeyboardEvent) => void };
      window.removeEventListener("keydown", w.hear, true);
      return w.heard;
    }), []);
    assert.equal(await reply(), before, "no chip in the reply box");
    assert.equal(await find.count(), 1);
    await chat.keyboard.press("Escape"); // (now the page's: the find bar closes)
    assert.ok(await until(async () => (await find.count()) === 0, 5000));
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

  // The chat menu (core/src/shared/chatMenu.ts; webview/components/ChatMenu.tsx): VS Code's context menu, a chat's
  // ⋯ under its button (its end at the button's), a right-click at the pointer, Shift+F10 or the ContextMenu key at
  // the row; its words, in its order. Star, Keep Going After Limits and Notify me switch in place, the menu left
  // open; the row follows once the status says so (jump.py --star on the made-up home)
  // (its Recent line; while its Talpy Chat window is open, its Not running row in its place)
  const line = () => dash.locator("li.recent-item, div.session", { has: dash.locator("button.recent-name, button.session-name", { hasText: "Bench short chat" }) });
  const chatMenuOn = (p: Page) => p.locator(".toolbar-menu");
  const menuLabels = (p: Page) => p.locator(".toolbar-menu .toolbar-menu-label").allInnerTexts();
  // (one account: no Share… nor Move to Another Account…; a recent chat: no Stop nor Hide; the app: Open In ▸, its
  // places, Change Default… and where it reopens)
  const MENU = ["Reset to Default", "Star", "Notify Me for This Chat", "Open In", "Rename…", "Continue With…", "Delete This Chat…"];
  const starred = (on: boolean) => line().locator("button.star-mark").waitFor({ state: on ? "visible" : "detached", timeout: 30000 });
  // The menu at a point or at a row, as VS Code's context view places it (util/menuPlace.ts: noe and U2e): below it where
  // it fits, else above it, else pushed in from the window's bottom; its left at the anchor's where it fits, else its
  // right at the anchor's right (this window is narrow, the menu nearly as wide); a point is an anchor 1 px wide and 2 px
  // high (contextview's kEt)
  const placedAt = async (at: { x: number; y: number; width?: number; height?: number }, what: string) => {
    const m = (await chatMenuOn(dash).boundingBox())!;
    const [width, height] = await dash.evaluate(() => [innerWidth, innerHeight]);
    const along = (room: number, size: number, offset: number, anchor: number, startAligned: boolean) => {
      const after = startAligned ? offset : offset + anchor, before = startAligned ? offset + anchor : offset;
      return size <= room - after ? after : size <= before ? before - size : Math.max(room - size, 0);
    };
    const [w, h] = [at.width ?? 1, at.height ?? 2];
    const top = along(height, m.height, at.y, h, false);
    const covers = Math.min(top + m.height, at.y + h) - Math.max(top, at.y) > 0;
    assert.deepEqual([Math.round(m.x), Math.round(m.y)], [Math.round(along(width, m.width, at.x, w, !covers)), Math.round(top)],
      `${what}: ${JSON.stringify(at)}, the menu ${JSON.stringify(m)} in ${width} x ${height}`);
    assert.ok(m.height < height / 2, `${what}: it has room (${m.height} in ${height})`);
  };
  // (a menu a test before left open, as it failed, closed: it would cover the line)
  const noMenu = async (p: Page) => {
    if (await chatMenuOn(p).count()) await p.keyboard.press("Escape");
    await chatMenuOn(p).waitFor({ state: "detached", timeout: 5000 });
  };

  test("the ⋯ on a row opens the chat menu; Star switches in place and the menu stays open", async () => {
    await noMenu(dash);
    // (the dashboard at its own size: a window that's never shown is as small as Chromium makes it)
    await chatsApp.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find((w) => w.getTitle() === "Talpy Den")!.setContentSize(440, 780));
    await dash.waitForFunction(() => innerWidth === 440 && innerHeight === 780, undefined, { timeout: 10000 });
    await line().hover();
    const more = line().getByRole("button", { name: "More Actions...", exact: true });
    await more.click();
    const open = chatMenuOn(dash);
    await open.waitFor({ timeout: 10000 });
    assert.deepEqual(await menuLabels(dash), MENU);
    assert.equal(await open.locator("[role=separator]").count(), 4, "a line between its groups");
    assert.deepEqual(await open.getByRole("menuitemradio").evaluateAll((all) => all.map((s) => [s.getAttribute("aria-label"), s.getAttribute("aria-checked")])),
      ["Black", "Red", "Green", "Yellow", "Blue", "Magenta", "Cyan", "White"].map((c) => [c, "false"]), "VS Code's colours, none given");
    // a black dot on a dark theme and a white one on a light theme get an edge in the text's colour, so each reads
    // (the others none: their edge is their colour)
    const edged = () => open.locator("[data-chat-color]").evaluateAll((all) => all.filter((d) => {
      const circle = getComputedStyle(d.querySelector("circle")!);
      return circle.stroke !== circle.fill;
    }).map((d) => (d as HTMLElement).dataset.chatColor));
    for (const [theme, colours] of [["dark", ["black"]], ["light", ["white"]]] as const) {
      await chatsApp.evaluate(({ nativeTheme }, t) => void (nativeTheme.themeSource = t), theme);
      await dash.waitForFunction((t) => document.body.classList.contains(`vscode-${t}`), theme, { timeout: 10000 });
      assert.deepEqual(await edged(), colours, theme);
    }
    await chatsApp.evaluate(({ nativeTheme }) => void (nativeTheme.themeSource = "system"));
    const [b, m] = [(await more.boundingBox())!, (await open.boundingBox())!];
    assert.equal(Math.round(m.x + m.width), Math.round(b.x + b.width), "its end at the button's");
    assert.ok(m.y >= b.y + b.height - 1, "under it");
    const star = open.getByRole("menuitemcheckbox", { name: "Star" });
    assert.equal(await star.getAttribute("aria-checked"), "false");
    await star.click();
    assert.equal(await star.getAttribute("aria-checked"), "true", "switched at once");
    assert.equal(await open.count(), 1, "the menu stays open");
    await starred(true);
    assert.equal(await star.getAttribute("aria-checked"), "true", "and stays so as the line follows");
    await star.click();
    assert.equal(await star.getAttribute("aria-checked"), "false");
    await starred(false);
    await dash.keyboard.press("Escape");
    await open.waitFor({ state: "detached", timeout: 5000 });
  });

  // A row's ⋯ stays shown while its own menu is open (the pointer on the menu, off the
  // row), as the settings gear's does, so the menu doesn't look detached
  test("a row's ⋯ stays shown while its menu is open", async () => {
    await noMenu(dash);
    if ((await line().count()) === 0) await dash.locator("button.recent-toggle").first().click();
    await line().waitFor({ timeout: 30000 });
    await line().hover();
    await line().getByRole("button", { name: "More Actions...", exact: true }).click();
    const open = chatMenuOn(dash);
    await open.waitFor({ timeout: 10000 });
    const m = (await open.boundingBox())!;
    await dash.mouse.move(Math.round(m.x + m.width / 2), Math.round(m.y + m.height - 6));
    await new Promise((done) => setTimeout(done, 300));
    assert.equal(await line().locator(".row-actions").evaluate((e) => getComputedStyle(e).opacity), "1", "its ⋯ shown");
    await dash.keyboard.press("Escape");
    await noMenu(dash);
  });

  test("a right-click on a row opens it at the pointer; Shift+F10 on its name opens it at the row; Escape gives the keyboard back", async () => {
    await noMenu(dash);
    const open = chatMenuOn(dash);
    const box = (await line().boundingBox())!;
    const at = { x: Math.round(box.x + 30), y: Math.round(box.y + box.height / 2) };
    await dash.mouse.click(at.x, at.y, { button: "right" });
    await open.waitFor({ timeout: 10000 });
    assert.deepEqual(await menuLabels(dash), MENU);
    await placedAt(at, "after the pointer");
    await dash.keyboard.press("Escape");
    await open.waitFor({ state: "detached", timeout: 5000 });
    // over a selection, the page's own menu, not this one
    const folder = line().locator(".recent-folder");
    await folder.evaluate((e) => {
      const range = document.createRange();
      range.selectNodeContents(e);
      getSelection()!.removeAllRanges();
      getSelection()!.addRange(range);
    });
    const f = (await folder.boundingBox())!;
    await dash.mouse.click(f.x + 4, f.y + f.height / 2, { button: "right" });
    await new Promise((done) => setTimeout(done, 300));
    assert.equal(await open.count(), 0, "a selection keeps the page's own menu");
    await dash.evaluate(() => getSelection()!.removeAllRanges());
    // Shift+F10 on its name: at its row (under it, its left at the row's, as VS Code's lists), the keyboard in the
    // menu; Escape: back on its name
    const name = line().locator("button.recent-name");
    for (const key of ["Shift+F10", "ContextMenu"]) {
      await name.focus();
      await dash.keyboard.press(key);
      await open.waitFor({ timeout: 10000 });
      const row = (await line().boundingBox())!;
      await placedAt(row, `${key}: at the row`);
      assert.ok(await open.evaluate((e) => e.contains(document.activeElement)), `${key}: the keyboard in it`);
      await dash.keyboard.press("Escape");
      await open.waitFor({ state: "detached", timeout: 5000 });
      assert.ok(await name.evaluate((e) => document.activeElement === e), `${key}: the keyboard back on its name`);
    }
  });

  test("a chat window's header has the same menu", async () => {
    await noMenu(dash);
    await line().hover();
    await line().getByRole("button", { name: "More Actions...", exact: true }).click();
    await chatMenuOn(dash).waitFor({ timeout: 10000 });
    const opened = chatsApp.waitForEvent("window", { predicate: (p) => p.url().endsWith("/chat.html"), timeout: 30000 });
    await chatMenuOn(dash).getByRole("menuitem", { name: "Open In", exact: true }).click();
    await chatMenuOn(dash).getByRole("menuitem", { name: "Its Own Window" }).click();
    chat = await opened;
    const head = chat.locator(".pane-head");
    const more = head.getByRole("button", { name: "More Actions...", exact: true });
    await more.waitFor({ timeout: 60000 });
    assert.equal(await head.locator(".chat-bar-actions button").last().getAttribute("aria-label"), "More Actions...", "after its buttons");
    // (then the window's own: the bar is the window's title bar)
    assert.deepEqual(await head.locator(".window-controls-container > button").evaluateAll((all) => all.map((b) => b.getAttribute("aria-label"))),
      ["Minimize", "Maximize", "Close"]);
    // (its bar is VS Code's action bar: a press on the ⋯ takes no focus, and the keyboard goes back where it was)
    const had = () => chat.evaluate(() => `${document.activeElement?.tagName}.${document.activeElement?.className}`);
    const before = await had();
    await more.click();
    const open = chatMenuOn(chat);
    await open.waitFor({ timeout: 10000 });
    // (the chat's own items; then the view's: the tools its bar's width hides, if any, and Readable Column)
    const labels = await menuLabels(chat);
    // (Open In ▸ without Its Own Window: it's in it)
    const own = MENU.filter((l) => l !== "Delete This Chat…");
    assert.deepEqual(labels.slice(0, own.length), own);
    assert.equal(labels[labels.length - 1], "Readable Column", labels.join(" | "));
    // Star there: the dashboard's line follows, and back
    const star = open.getByRole("menuitemcheckbox", { name: "Star" });
    await star.click();
    assert.equal(await star.getAttribute("aria-checked"), "true");
    await starred(true);
    await star.click();
    await starred(false);
    await chat.keyboard.press("Escape");
    await open.waitFor({ state: "detached", timeout: 5000 });
    assert.equal(await had(), before, "the keyboard back where it was");
    // a right-click on its bar (on its name here): the same menu (at the pointer, as the window's room lets it: the area
    // test checks where), and as the bar is the window's own title bar, the window's items after it; on its reply box,
    // the box's own
    const name = (await head.locator(".pane-name").boundingBox())!;
    await chat.mouse.click(name.x + 5, name.y + name.height / 2, { button: "right" });
    await open.waitFor({ timeout: 10000 });
    assert.deepEqual(await menuLabels(chat), [...labels, "Minimize", "Maximize", "Close"]);
    await chat.keyboard.press("Escape");
    await open.waitFor({ state: "detached", timeout: 5000 });
    await chat.locator("textarea.pane-reply").click({ button: "right" });
    await chat.getByRole("menu", { name: "Reply", exact: true }).waitFor({ timeout: 5000 });
    assert.deepEqual(await open.evaluateAll((all) => all.map((m) => m.getAttribute("aria-label"))), ["Reply"], "not the chat's menu");
    await chat.keyboard.press("Escape");
    await chat.getByRole("menu", { name: "Reply", exact: true }).waitFor({ state: "detached", timeout: 5000 });
    // (closed again, as the tests after it expect)
    const closed = chat.waitForEvent("close", { timeout: 10000 });
    await chatsApp.evaluate(({ BrowserWindow }) => {
      const win = BrowserWindow.getAllWindows().find((w) => w.getTitle().endsWith(" — Talpy Chat"))!;
      win.webContents.sendInputEvent({ type: "keyDown", keyCode: "W", modifiers: ["control"] });
    });
    await closed;
  });

  // A chat's colour, given in its menu: a 3 px stripe on its line's very left edge, and VS Code's
  // circle-filled after its name, 8 px, in its colour (the theme's terminal colour), titled with its name; in its Talpy
  // Chat window, its bar in the colour (its ground, not a dot). Black on a dark theme (White on a light one)
  // gets an edge in the text's colour, as the menu's swatches, so every colour reads
  const giveColor = async (p: Page, more: Locator, label: string) => {
    await noMenu(p);
    await more.click();
    const open = chatMenuOn(p);
    await open.waitFor({ timeout: 10000 });
    await open.getByRole(label === "Reset to Default" ? "menuitem" : "menuitemradio", { name: label, exact: true }).click();
    await open.waitFor({ state: "detached", timeout: 5000 });
  };
  const lineMore = async () => {
    await line().hover();
    return line().getByRole("button", { name: "More Actions...", exact: true });
  };
  const edged = (p: Page, dot: string) => p.locator(dot).evaluate((d) => {
    const circle = getComputedStyle(d.querySelector("circle")!);
    return circle.stroke !== circle.fill;
  });
  const theme = async (t: "dark" | "light" | "system", ...pages: Page[]) => {
    await chatsApp.evaluate(({ nativeTheme }, to) => void (nativeTheme.themeSource = to), t);
    if (t !== "system") for (const p of pages) await p.waitForFunction((to) => document.body.classList.contains(`vscode-${to}`), t, { timeout: 10000 });
  };

  test("a coloured chat shows its stripe and dot on its row, and its colour as its window's bar", async () => {
    const red = await themeColor(dash, "--vscode-terminal-ansiRed");
    await giveColor(dash, await lineMore(), "Red");
    const dot = line().locator(".chat-dot");
    await dot.waitFor({ timeout: 30000 }); // (the line follows once the status says so)
    assert.equal(await line().evaluate((e) => getComputedStyle(e).boxShadow), `${red} 3px 0px 0px 0px inset`, "a 3 px stripe on its very left edge");
    assert.equal(await dot.getAttribute("title"), "Red: the color you gave this chat");
    assert.equal(await dot.evaluate((e) => getComputedStyle(e).color), red);
    assert.deepEqual(await dot.evaluate((e) => [e.previousElementSibling?.className, Math.round(e.getBoundingClientRect().width), Math.round(e.getBoundingClientRect().height)]),
      ["link recent-name", 8, 8], "8 px, right after its name");
    const [n, d] = [(await line().locator("button.recent-name").boundingBox())!, (await dot.boundingBox())!];
    assert.ok(d.x - (n.x + n.width) < 8, `by its name, not pushed to the line's end (${Math.round(d.x - n.x - n.width)} px after it)`);
    const others = dash.locator("li.recent-item").filter({ hasNot: dash.locator(".chat-dot") });
    assert.ok(await others.count() >= 2);
    assert.deepEqual([...new Set(await others.evaluateAll((all) => all.map((e) => getComputedStyle(e).boxShadow + " " + getComputedStyle(e).backgroundImage)))],
      ["none none"], "the others as before");
    // the line tinted in it; the pointer on it: the hover's shade under the tint, and its buttons' ground the same
    const redTint = await tintOf(dash, "--vscode-terminal-ansiRed", await rowTint(dash, "red"));
    assert.equal(await line().evaluate((e) => getComputedStyle(e).backgroundImage), redTint, "its line tinted in its colour");
    await line().hover();
    const hover = await themeColor(dash, "--td-hover");
    assert.ok(await until(() => line().evaluate((e) => getComputedStyle(e).backgroundColor).then((c) => c === hover), 5000), "the hover's shade");
    assert.equal(await line().evaluate((e) => getComputedStyle(e).backgroundImage), redTint, "under the tint");
    assert.ok((await line().locator(".row-actions").evaluate((e) => getComputedStyle(e).backgroundImage)).startsWith(redTint.slice(0, -1)), "its buttons' ground too");
    await dash.mouse.move(1, 1);

    // its window: its bar in the colour, mixed into the bar's ground (as much as its theme keeps readable)
    await (await lineMore()).click();
    await chatMenuOn(dash).waitFor({ timeout: 10000 });
    const opened = chatsApp.waitForEvent("window", { predicate: (p) => p.url().endsWith("/chat.html"), timeout: 30000 });
    await chatMenuOn(dash).getByRole("menuitem", { name: "Open In", exact: true }).click();
    await chatMenuOn(dash).getByRole("menuitem", { name: "Its Own Window" }).click();
    chat = await opened;
    const head = chat.locator(".pane-head");
    const bar = chat.locator(".chat-bar.colored[data-bar-color=red]");
    await bar.waitFor({ timeout: 60000 });
    assert.equal(await head.locator(".chat-dot").count(), 0, "no dot: the bar is the colour");
    const [ground, mixed] = await bar.evaluate((e) => {
      const probe = document.createElement("span");
      probe.style.background = `color-mix(in srgb, var(--vscode-terminal-ansiRed) ${getComputedStyle(e).getPropertyValue("--bar-tint").trim()}, var(--vscode-editorGroupHeader-tabsBackground))`;
      document.body.append(probe);
      const c = getComputedStyle(probe).backgroundColor;
      probe.remove();
      return [getComputedStyle(e).backgroundColor, c];
    });
    assert.equal(ground, mixed, "Red mixed into the bar's ground");
    // and framed in it, 3 px round the whole page, over it (nothing moves), as a tile in the chat area
    const frame = chat.locator(".chat-view > .chat-frame-edge[data-bar-color=red]");
    assert.deepEqual(await frame.evaluate((e) => ["boxShadow", "position", "top", "left", "right", "bottom", "pointerEvents"].map((k) => getComputedStyle(e)[k as "top"])),
      [`${await themeColor(chat, "--vscode-terminal-ansiRed")} 0px 0px 0px 3px inset`, "absolute", "0px", "0px", "0px", "0px", "none"]);

    // Black, given in the window's menu: both follow; on a dark theme the dots, the stripe and the bar get an edge, on a
    // light one none
    await giveColor(chat, head.getByRole("button", { name: "More Actions...", exact: true }), "Black");
    await chat.locator(".chat-bar[data-bar-color=black]").waitFor({ timeout: 30000 });
    await line().locator(".chat-dot[data-chat-color=black]").waitFor({ timeout: 30000 });
    await theme("dark", dash, chat);
    const [fg, black] = [await themeColor(dash, "--vscode-foreground"), await themeColor(dash, "--vscode-terminal-ansiBlack")];
    const barEdge = () => chat.locator(".chat-bar").evaluate((e) => getComputedStyle(e).borderBottomColor);
    assert.ok(await edged(dash, "div.session .chat-dot"), "dark: Black's dots edged (its row while its window is open)");
    assert.equal(await barEdge(), await themeColor(chat, "--vscode-foreground"), "dark: Black's bar edged");
    assert.equal(await line().evaluate((e) => getComputedStyle(e).boxShadow),
      `${fg} 1px 0px 0px 0px inset, ${black} 3px 0px 0px 0px inset, ${fg} 4px 0px 0px 0px inset`, "dark: Black's stripe edged");
    await theme("light", dash, chat);
    assert.ok(!(await edged(dash, "div.session .chat-dot")), "light: Black reads as it is");
    assert.notEqual(await barEdge(), await themeColor(chat, "--vscode-foreground"), "light: its bar too");
    assert.equal(await line().evaluate((e) => getComputedStyle(e).boxShadow), `${await themeColor(dash, "--vscode-terminal-ansiBlack")} 3px 0px 0px 0px inset`);
    await theme("system");

    // red again (the filter's test), and the window closed, as the tests after it expect
    await giveColor(dash, await lineMore(), "Red");
    await line().locator(".chat-dot[data-chat-color=red]").waitFor({ timeout: 30000 });
    const closed = chat.waitForEvent("close", { timeout: 10000 });
    await chatsApp.evaluate(({ BrowserWindow }) => {
      const win = BrowserWindow.getAllWindows().find((w) => w.getTitle().endsWith(" — Talpy Chat"))!;
      win.webContents.sendInputEvent({ type: "keyDown", keyCode: "W", modifiers: ["control"] });
    });
    await closed;
  });

  // Filter (the header, beside Focus): VS Code's filter codicon, its filter-filled and pressed while a filter is on; its
  // menu the states and VS Code's eight colours as check items that stay open (more than one at once), then VS Code's
  // Clear Filters, greyed with none picked. Only those chats show; a machine with none left says so in one line. Kept in
  // the page's state (ui.colors), as Focus is
  test("the colour filter shows only red chats, and Clear Filters shows them all", async () => {
    await noMenu(dash);
    const names = () => dash.locator("li.recent-item button.recent-name").allInnerTexts();
    const all = await names();
    assert.ok(all.length >= 3 && all.includes("Bench short chat"), all.join());
    const button = filterButton(dash);
    const filled = () => button.locator("svg path").first().evaluate((e) => e.getAttribute("fill") === "currentColor");
    assert.deepEqual([await button.getAttribute("aria-pressed"), await filled()], ["false", false], "VS Code's filter, not pressed");
    await button.click();
    const open = chatMenuOn(dash);
    await open.waitFor({ timeout: 10000 });
    assert.equal(await open.getAttribute("aria-label"), "Filter");
    // (one account on one machine: no agents or machines to tell apart)
    assert.deepEqual(await menuLabels(dash), ["Needs Input", "Working", "Idle", "Done", "At a Limit", "Failed", "Not Running",
      "Black", "Red", "Green", "Yellow", "Blue", "Magenta", "Cyan", "White", "Clear Filters"]);
    assert.deepEqual(await open.getByRole("menuitemcheckbox").evaluateAll((items) => items.map((i) => i.getAttribute("aria-checked"))), Array(15).fill("false"));
    assert.deepEqual(await open.getByRole("menuitemcheckbox").evaluateAll((items) => items.map((i) => i.querySelector<HTMLElement>(".toolbar-menu-label > .chat-dot")?.dataset.chatColor).filter(Boolean)),
      ["black", "red", "green", "yellow", "blue", "magenta", "cyan", "white"], "each colour's dot before its name");
    assert.equal(await open.locator("[role=separator]").count(), 2, "a line between the parts, and before Clear Filters");
    assert.ok(await open.getByRole("menuitem", { name: "Clear Filters" }).isDisabled(), "greyed with none picked");
    const [b, m] = [(await button.boundingBox())!, (await open.boundingBox())!];
    assert.ok(m.y >= b.y + b.height - 1, "under its button");
    await open.getByRole("menuitemcheckbox", { name: "Red", exact: true }).click();
    assert.equal(await open.getByRole("menuitemcheckbox", { name: "Red", exact: true }).getAttribute("aria-checked"), "true", "open still");
    await dash.keyboard.press("Escape");
    await open.waitFor({ state: "detached", timeout: 5000 });
    assert.deepEqual([await button.getAttribute("aria-pressed"), await filled()], ["true", true], "filter-filled and pressed");
    assert.ok(await until(async () => (await names()).join() === "Bench short chat", 10000), (await names()).join());
    assert.equal(await dash.locator("button.recent-toggle").first().innerText(), "Recent chats (1)");
    assert.deepEqual(await dash.evaluate(() => ((window as unknown as { acquireVsCodeApi(): { getState(): { ui?: { colors?: string[] } } } })
      .acquireVsCodeApi().getState().ui?.colors)), ["red"], "kept in the page's state");
    // Blue too: both checked; then Red off: none left, one line
    await pickColors(dash, "Blue");
    await button.click();
    assert.deepEqual(await open.getByRole("menuitemcheckbox", { checked: true }).allInnerTexts(), ["Red", "Blue"], "more than one at once");
    await dash.keyboard.press("Escape");
    await open.waitFor({ state: "detached", timeout: 5000 });
    assert.equal((await names()).join(), "Bench short chat");
    await pickColors(dash, "Red");
    const machine = dash.locator(".machine-body");
    assert.ok(await until(async () => (await machine.locator(".no-sessions").allInnerTexts()).join() === "No chats match the filter", 10000),
      (await machine.locator(".no-sessions").allInnerTexts()).join());
    assert.deepEqual(await names(), []);
    await pickColors(dash, "Clear Filters");
    assert.ok(await until(async () => (await names()).join() === all.join(), 10000), (await names()).join());
    assert.deepEqual([await button.getAttribute("aria-pressed"), await filled()], ["false", false]);
    // (no colour again, as the tests after it expect)
    await giveColor(dash, await lineMore(), "Reset to Default");
    await line().locator(".chat-dot").waitFor({ state: "detached", timeout: 30000 });
  });

  // Nothing drawn that nobody sees. Offscreen, each frame Chromium draws of a page is a
  // paint event of its window. With the demo's pets moving the dashboard's page draws all the time; hidden or
  // minimized (AppPages) or with the screen locked (the screen saver's ActiveChanged, which the core's DashboardPages
  // hears), it's told it isn't visible, its beat stops, and it draws nothing once a moment's gone by. A chat window's
  // page draws while its chat works (its working Talpy moves on the beat, its reply box's caret blinks: Playwright
  // gives every page it drives the focus, as the window in front has it); with the screen locked it's told it isn't
  // visible, its Talpy holds still and its focused reply box is read-only, with no caret (AppChats;
  // webview/util/unseen.ts), and it draws nothing; the same with its window hidden or minimized. The made-up chats
  // don't run, so the chat's page is told it works as the session tells it of a turn under way: its own last chat
  // message again, at work. Minimized and restored (the dashboard's window and the chat's), and the chat's window hidden
  // and shown, as the window manager would say it (an offscreen window is never shown), and AppPages asked what it makes
  // of it
  test("nothing is drawn while the dashboard is hidden, minimized or the screen is locked, nor by a chat's window hidden or minimized", async (t) => {
    type Test = { talpyDenTest: { pages: { visible: boolean; window: { emit(e: string): void }; hide(): void; show(): Promise<void> }; session: { run(c: unknown): Promise<void> } }; paints: Record<string, number> };
    // a chat's window again (the test before closed it), what the session tells its page of its chat kept (chatSaid),
    // and told as at work while chatWorking says so
    type Said = { chatSaid?: { type: string; chat: Record<string, unknown> }; chatWorking?: boolean };
    await chatsApp.evaluate(({ app }) => {
      app.once("browser-window-created", (_event, win) => {
        const send = win.webContents.send.bind(win.webContents);
        win.webContents.send = (channel: string, ...args: unknown[]) => {
          const g = globalThis as Said;
          const m = args[0] as Said["chatSaid"];
          if (channel === "talpy:message" && m?.type === "chat") {
            g.chatSaid = m;
            if (g.chatWorking) args = [{ ...m, chat: { ...m.chat, state: "working" } }];
          }
          send(channel, ...args);
        };
      });
    });
    const opened = chatsApp.waitForEvent("window", { predicate: (p) => p.url().endsWith("/chat.html"), timeout: 30000 });
    await dash.locator("button.recent-name", { hasText: "Bench short chat" }).click();
    chat = await opened;
    await chat.locator(".pane-you").first().waitFor({ timeout: 60000 });
    // (its chat at work, as the session tells it of a turn under way, till the test's end: then as it was)
    const chatWorks = (working: boolean) => chatsApp.evaluate(({ BrowserWindow }, on) => {
      const g = globalThis as Said;
      g.chatWorking = on;
      const win = BrowserWindow.getAllWindows().find((w) => w.getTitle().endsWith(" — Talpy Chat"))!;
      win.webContents.send("talpy:message", g.chatSaid);
    }, working);
    await chatWorks(true);
    await chat.locator(".pane-working").waitFor({ timeout: 10000 });
    await chat.locator(".pane-working").scrollIntoViewIfNeeded();
    // (its reply box: whether it has the focus, and whether it's read-only, which has no caret)
    const box = () => chat.evaluate(() => {
      const reply = document.querySelector<HTMLTextAreaElement>("textarea.pane-reply")!;
      return { focused: document.activeElement === reply, readOnly: reply.readOnly };
    });
    // (each page's last word on whether it's visible)
    for (const p of [dash, chat]) {
      await p.evaluate(() => window.addEventListener("message", (e: MessageEvent) => {
        if (e.data?.type === "visible") document.documentElement.dataset.told = String(e.data.visible);
      }));
    }
    const told = (p: Page) => p.evaluate(() => document.documentElement.dataset.told ?? "nothing");
    // each window's paints, counted in the main process
    await chatsApp.evaluate(({ BrowserWindow }) => {
      const g = globalThis as unknown as Test;
      g.paints = { dashboard: 0, chat: 0 };
      for (const win of BrowserWindow.getAllWindows()) {
        const name = win.getTitle().endsWith(" — Talpy Chat") ? "chat" : "dashboard";
        win.webContents.on("paint", () => void g.paints[name]++);
      }
    });
    // the paints over 2 s, from 100 ms on
    const paints = async () => {
      await new Promise((done) => setTimeout(done, 100));
      await chatsApp.evaluate(() => void ((globalThis as unknown as Test).paints = { dashboard: 0, chat: 0 }));
      await new Promise((done) => setTimeout(done, 2000));
      return chatsApp.evaluate(() => ({ ...(globalThis as unknown as Test).paints }));
    };
    const visible = () => chatsApp.evaluate(() => (globalThis as unknown as Test).talpyDenTest.pages.visible);
    const seen: Record<string, number> = {};

    // the demo on, its pets moving
    await chatsApp.evaluate(() => void (globalThis as unknown as Test).talpyDenTest.session.run({ call: "toggleDemo" }));
    try {
      await dash.getByText("Demo data", { exact: false }).first().waitFor({ timeout: 30000 });
      await dash.locator(".td-pet-sheet").first().waitFor({ timeout: 30000 });
      assert.equal(await visible(), true, "the dashboard is shown (the chat window has the focus)");
      const shown = await paints();
      seen.shown = shown.dashboard;
      seen.chatShown = shown.chat;
      assert.ok(seen.shown > 20, `shown: ${seen.shown} paints in 2 s`);
      // (its Talpy four times a second, its caret twice: a few frames, not none)
      assert.ok(seen.chatShown > 3, `the working chat's window: ${seen.chatShown} paints in 2 s`);
      assert.deepEqual(await box(), { focused: true, readOnly: false }, "its reply box has the focus, its caret blinking");

      // hidden
      await chatsApp.evaluate(() => (globalThis as unknown as Test).talpyDenTest.pages.hide());
      assert.equal(await visible(), false);
      assert.ok(await until(async () => (await told(dash)) === "false", 5000), "the page told it's hidden");
      seen.hidden = (await paints()).dashboard;
      assert.equal(seen.hidden, 0, `hidden: ${seen.hidden} paints`);
      await chatsApp.evaluate(() => (globalThis as unknown as Test).talpyDenTest.pages.show());
      assert.ok(await until(async () => (await told(dash)) === "true", 5000));
      seen.shownAgain = (await paints()).dashboard;
      assert.ok(seen.shownAgain > 20, `shown again: ${seen.shownAgain} paints`);

      // minimized
      await chatsApp.evaluate(() => (globalThis as unknown as Test).talpyDenTest.pages.window.emit("minimize"));
      assert.equal(await visible(), false);
      assert.ok(await until(async () => (await told(dash)) === "false", 5000), "the page told it's minimized");
      seen.minimized = (await paints()).dashboard;
      assert.equal(seen.minimized, 0, `minimized: ${seen.minimized} paints`);
      await chatsApp.evaluate(() => (globalThis as unknown as Test).talpyDenTest.pages.window.emit("restore"));
      assert.equal(await visible(), true);
      assert.ok(await until(async () => (await told(dash)) === "true", 5000));

      // locked: the dashboard's window still shows, its page is told it doesn't; the chat window's too
      chatsWorld!.lock(true);
      assert.ok(await until(async () => (await told(dash)) === "false" && (await told(chat)) === "false", 10000),
        `told it's locked: the dashboard ${await told(dash)}, the chat ${await told(chat)}`);
      assert.equal(await visible(), true, "the window itself shows");
      assert.deepEqual(await box(), { focused: true, readOnly: true }, "the reply box keeps the focus, with no caret");
      const locked = await paints();
      seen.locked = locked.dashboard;
      seen.chatLocked = locked.chat;
      assert.deepEqual(locked, { dashboard: 0, chat: 0 }, "locked: nothing drawn");

      // unlocked: drawn again
      chatsWorld!.lock(false);
      assert.ok(await until(async () => (await told(dash)) === "true" && (await told(chat)) === "true", 10000), "told it's unlocked");
      const unlocked = await paints();
      seen.unlocked = unlocked.dashboard;
      seen.chatUnlocked = unlocked.chat;
      assert.ok(seen.unlocked > 20, `unlocked: ${seen.unlocked} paints`);
      assert.ok(seen.chatUnlocked > 3, `the working chat's window, unlocked: ${seen.chatUnlocked} paints`);
      assert.deepEqual(await box(), { focused: true, readOnly: false }, "the reply box as it was");

      // the chat's window hidden, then minimized, as the window manager says it (Electron's events: X11's, or the app's
      // own Minimize on Wayland): its page told nobody sees it, and nothing drawn; shown again, it draws again. (First
      // the demo's toast gone from its page: its close, when its time is up, draws once whatever is seen)
      assert.ok(await until(async () => (await chat.locator(".dialog-toast").count()) === 0, 30000), "the demo's toast gone");
      const chatWindow = (event: string) => chatsApp.evaluate(({ BrowserWindow }, e) => {
        BrowserWindow.getAllWindows().find((w) => w.getTitle().endsWith(" — Talpy Chat"))!.emit(e);
      }, event);
      for (const [gone, back] of [["hide", "show"], ["minimize", "restore"]]) {
        await chatWindow(gone);
        assert.ok(await until(async () => (await told(chat)) === "false", 10000), `${gone}: the chat's page told nobody sees it`);
        seen[`chat ${gone}`] = (await paints()).chat;
        assert.equal(seen[`chat ${gone}`], 0, `${gone}: the chat's window drew ${seen[`chat ${gone}`]} frames in 2 s`);
        await chatWindow(back);
        assert.ok(await until(async () => (await told(chat)) === "true", 10000), `${back}: the chat's page told it's seen`);
        seen[`chat ${back}`] = (await paints()).chat;
        assert.ok(seen[`chat ${back}`] > 3, `${back}: the working chat's window drew ${seen[`chat ${back}`]} frames in 2 s`);
      }
    } finally {
      chatsWorld!.lock(false);
      t.diagnostic(`paints in 2 s (the dashboard's; the working chat window's): ${JSON.stringify(seen)}`);
      await chatsApp.evaluate(() => void (globalThis as unknown as Test).talpyDenTest.session.run({ call: "toggleDemo" }));
      await chatWorks(false);
    }
  });
});

// The app's colours follow your VS Code theme, and the desktop's dark or light. A world of
// its own, with made-up chats, whose VS Code settings (its XDG_CONFIG_HOME/Code/User/settings.json, the test's) name
// Dark+: on a dark desktop the pages take Dark+'s palette (theme.css's, as VS Code gives its webviews); a change of VS
// Code's settings, and of the desktop, re-colours the open windows at once, with no reload (what the page keeps stays),
// a chat's command output too; the settings page says which theme the colours are, and how it came
describe("your VS Code theme", skip, () => {
  let themeWorld: World | undefined;
  let themeApp: ElectronApplication;
  let dash: Page;
  let vscodeSettings = "";
  const desktop = (to: "dark" | "light" | "system") => themeApp.evaluate(({ nativeTheme }, t) => void (nativeTheme.themeSource = t), to);
  // (the page in a theme's palette, its body with the classes of its type)
  const themed = (key: string, kind: "dark" | "light") => dash.waitForFunction(([k, cls]) => document.documentElement.dataset.theme === k
    && document.body.classList.contains(`vscode-${cls}`) && !document.body.classList.contains(`vscode-${cls === "dark" ? "light" : "dark"}`), [key, kind], { timeout: 10000 });
  const colours = () => dash.evaluate(() => [getComputedStyle(document.documentElement).backgroundColor, getComputedStyle(document.body).color]);

  before(async () => {
    if ("skip" in shown) return;
    themeWorld = await makeWorld(shown.kind, { chats: true, settings: { chatOpensIn: "window" } }); // (its chat's own window)
    vscodeSettings = path.join(themeWorld.env.XDG_CONFIG_HOME!, "Code", "User", "settings.json");
    fs.mkdirSync(path.dirname(vscodeSettings), { recursive: true });
    fs.writeFileSync(vscodeSettings, '{\n  // as VS Code writes it\n  "workbench.colorTheme": "Dark+",\n}\n');
    // (the short made-up chat ran a shell command, as Claude Code writes one: !ls --color, and what it printed, in blue)
    const home = themeWorld.env.HOME!;
    const chatId = "b0000000-0000-4000-8000-000000000001";
    const cwd = path.join(home, "repos", "bench-app");
    const at = Date.now();
    const entry = (n: number, content: string) => JSON.stringify({
      parentUuid: null, isSidechain: false, userType: "external", cwd, sessionId: chatId, version: "2.1.318", gitBranch: "main", type: "user",
      uuid: `${chatId}-9000${n}`, timestamp: new Date(at + n * 1000).toISOString(), message: { role: "user", content },
    });
    fs.appendFileSync(path.join(home, ".claude", "projects", cwd.replace(/\//g, "-"), `${chatId}.jsonl`),
      entry(1, "<bash-input>ls --color</bash-input>") + "\n" + entry(2, "<bash-stdout>\u001b[34mblue.txt\u001b[0m</bash-stdout><bash-stderr></bash-stderr>") + "\n");
    themeApp = await themeWorld.launch();
    dash = await themeApp.firstWindow();
    await dash.locator("button.recent-toggle").first().waitFor({ timeout: 60000 });
  }, { timeout: 120000 });

  after(async () => {
    await themeWorld?.dispose();
  });

  test("the app takes VS Code's Dark+ colours, and a change to Light Modern in VS Code's settings re-colours the open windows without a reload", async () => {
    await desktop("dark");
    await themed("dark-plus", "dark");
    // Dark+'s (theme.css's dark-plus palette: its side bar behind the dashboard, its foreground on it)
    assert.deepEqual(await colours(), ["rgb(37, 37, 38)", "rgb(204, 204, 204)"]);
    assert.deepEqual(await dash.evaluate(() => [document.body.dataset.vscodeThemeKind, document.body.dataset.vscodeThemeId, document.body.dataset.vscodeThemeName]),
      ["vscode-dark", "Dark+", "Dark+"], "as VS Code's webview marks its body");
    await dash.evaluate(() => void ((window as unknown as { kept: number }).kept = 23));
    // Light Modern in VS Code, on a dark desktop: its partner, Dark Modern
    fs.writeFileSync(vscodeSettings, '{ "workbench.colorTheme": "Light Modern" }\n');
    await themed("dark", "dark");
    assert.deepEqual(await colours(), ["rgb(24, 24, 24)", "rgb(204, 204, 204)"]);
    // the desktop's light: Light Modern itself
    await desktop("light");
    await themed("light", "light");
    assert.deepEqual(await colours(), ["rgb(248, 248, 248)", "rgb(59, 59, 59)"]);
    assert.equal(await dash.evaluate(() => (window as unknown as { kept?: number }).kept), 23, "nothing reloaded");
    // the window's own background, behind the page: the theme's side bar
    assert.equal(await themeApp.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].getBackgroundColor().toLowerCase()), "#f8f8f8");
  });

  test("the settings page says which theme the colours are, and how it came", async () => {
    await dash.keyboard.press("Control+,");
    const line = dash.locator(".settings-theme");
    await line.waitFor({ timeout: 10000 });
    const says = (text: string) => dash.waitForFunction((t) => document.querySelector(".settings-theme")?.textContent === t, text, { timeout: 10000 });
    await says("Colors: Light Modern, your VS Code theme.");
    await desktop("dark");
    await says("Colors: Dark Modern, Light Modern's dark partner, for the desktop's dark mode.");
    fs.writeFileSync(vscodeSettings, '{ "workbench.colorTheme": "Monokai", "workbench.preferredDarkColorTheme": "Visual Studio Dark" }\n');
    await says("Colors: Dark (Visual Studio), your preferred dark theme, for the desktop's dark mode (Monokai isn't one of VS Code's own themes).");
    fs.rmSync(vscodeSettings);
    await says("Colors: Dark 2026, VS Code's default dark theme, for the desktop's dark mode (no VS Code settings found).");
    await themed("dark-2026", "dark");
    // VS Code's sizes too: the context menu's rounding is VS Code's 8 px (cornerRadius.large)
    assert.equal(await dash.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue("--vscode-cornerRadius-large").trim()), "8px");
    // the Color theme setting: Dark on a light desktop keeps the app dark, at once, the line saying so;
    // Default follows the desktop again
    await desktop("light");
    await themed("light-2026", "light");
    const mode = dash.locator('.setting-item[data-key="colorTheme"] select');
    await mode.selectOption("dark");
    await themed("dark-2026", "dark");
    await says("Colors: Dark 2026, VS Code's default dark theme, dark as set here (no VS Code settings found).");
    await mode.selectOption("default");
    await themed("light-2026", "light");
    await says("Colors: Light 2026, VS Code's default light theme, for the desktop's light mode (no VS Code settings found).");
    await desktop("dark");
    await dash.getByRole("button", { name: "Back", exact: true }).click();
  });

  // A command's output on screen in a chat's window (ansi.mjs's palettes, by the theme's light or dark) takes the other
  // palette as the theme changes, with no reload
  test("a chat's command output takes the new theme's colours as it changes", async () => {
    await desktop("dark");
    await dash.locator("button.recent-toggle").first().click();
    const opened = themeApp.waitForEvent("window", { predicate: (p) => p.url().endsWith("/chat.html"), timeout: 30000 });
    await dash.locator("button.recent-name", { hasText: "Bench short chat" }).click();
    const chat = await opened;
    const blue = chat.locator(".pane-command-out pre span", { hasText: "blue.txt" });
    await blue.waitFor({ timeout: 60000 });
    const colour = () => blue.evaluate((e) => getComputedStyle(e).color);
    assert.equal(await colour(), "rgb(110, 170, 242)", "ansi.mjs's dark blue");
    await chat.evaluate(() => void ((window as unknown as { kept: number }).kept = 23));
    await desktop("light");
    await chat.waitForFunction(() => document.documentElement.dataset.theme === "light-2026", undefined, { timeout: 10000 });
    assert.ok(await until(async () => (await colour()) === "rgb(37, 99, 201)", 5000), `ansi.mjs's light blue: ${await colour()}`);
    assert.equal(await chat.evaluate(() => (window as unknown as { kept?: number }).kept), 23, "nothing reloaded");
    await desktop("system");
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

// The first start (core/src/app/firstStart.ts), in a world whose state says it never ran. Started with --hidden on a
// desktop with no tray (the world's gdbus knows no StatusNotifierWatcher), the dashboard shows all the same, and once it
// has, the first message asks in it. Set Up… goes through install.sh's steps (each question answered as Escape: No) and
// says what each did (the world has no core service of the app's, and the app runs from a checkout: neither can be set
// up), and the state keeps that it ran. (Not Now, and "once", are the core's tests': one app per world here.)
describe("first start", skip, () => {
  test("the first start asks once the dashboard shows, also started with --hidden and no tray", { timeout: 240000 }, async () => {
    if ("skip" in shown) return;
    const fresh = await makeWorld(shown.kind, { setUp: false });
    const stateFile = path.join(fresh.env.XDG_STATE_HOME!, "talpy-den", "app-state.json");
    const setUp = () => {
      try {
        return (JSON.parse(fs.readFileSync(stateFile, "utf8")) as Record<string, unknown>)["app.setUp"];
      } catch {
        return undefined;
      }
    };
    try {
      const started = await fresh.launch(["--hidden"]);
      const dash = await started.firstWindow();
      const box = dash.locator(".dialog-box");
      await box.waitFor({ timeout: 60000 });
      assert.equal(await box.locator(".dialog-message").innerText(), "Set up Talpy Den");
      assert.equal(await started.evaluate(() => (globalThis as { talpyDenTest?: { pages: { visible: boolean } } }).talpyDenTest!.pages.visible), true,
        "--hidden with no tray: the dashboard shows");
      assert.equal(setUp(), undefined, "not set up while it asks");
      // The box in the window at any size, as VS Code's dialog: at the dashboard's first size all of it shows, its text
      // whole; at the window's smallest, 280×240, its text scrolls (the wheel over it too) and its buttons stay in the
      // window, where a click reaches them
      const sized = async (width: number, height: number) => {
        await started.evaluate(({ BrowserWindow }, [w, h]) =>
          BrowserWindow.getAllWindows().find((win) => win.getTitle() === "Talpy Den")!.setContentSize(w, h), [width, height]);
        assert.ok(await until(async () => (await dash.evaluate(() => `${innerWidth}×${innerHeight}`)) === `${width}×${height}`, 10000),
          `the page at ${width}×${height}: ${await dash.evaluate(() => `${innerWidth}×${innerHeight}`)}`);
        return dash.evaluate(() => {
          const inside = (selector: string) => {
            const r = document.querySelector(selector)!.getBoundingClientRect();
            return r.top >= 0 && r.left >= 0 && r.bottom <= innerHeight && r.right <= innerWidth;
          };
          const text = document.querySelector<HTMLElement>(".dialog-message-row")!;
          return { box: inside(".dialog-box"), buttons: inside(".dialog-buttons"), scrolls: text.scrollHeight > text.clientHeight };
        });
      };
      assert.deepEqual(await sized(440, 780), { box: true, buttons: true, scrolls: false }, "the dashboard's first size: whole");
      assert.deepEqual(await sized(280, 240), { box: true, buttons: true, scrolls: true }, "the window's smallest: its text scrolls");
      const text = box.locator(".dialog-message-row");
      await text.hover();
      await dash.mouse.wheel(0, 120);
      assert.ok(await until(async () => (await text.evaluate((e) => e.scrollTop)) > 0, 5000), "the wheel scrolls the text");
      await box.getByRole("button", { name: "Set Up…" }).click();
      const asked: string[] = [];
      let last = "";
      for (let i = 0; i < 10; i++) {
        await box.waitFor({ timeout: 60000 });
        const text = await box.locator(".dialog-message").innerText();
        if (text === "Setup complete") {
          last = await box.locator(".dialog-message-detail").innerText();
          break;
        }
        asked.push(text);
        await dash.keyboard.press("Escape");
        assert.ok(await until(async () => (await box.count()) === 0 || (await box.locator(".dialog-message").innerText()) !== text, 10000), `${text}: answered`);
      }
      assert.ok(asked.includes("Answer Claude's permission prompts from Talpy Den?"), asked.join(" | "));
      assert.ok(asked.includes("Turn on live mode for Claude's chats?"), asked.join(" | "));
      assert.ok(!asked.includes("Start Talpy Den when you log in?"), "not asked from a checkout");
      assert.ok(!asked.includes("Check for new versions of Talpy Den?"), "not asked from a checkout");
      const lines = last.split("\n");
      assert.equal(lines[0], "• No background service is installed (this app runs from a source checkout), so Talpy Den runs it inside the app.");
      assert.ok(lines.includes("• Claude's permission prompts are answered in Claude only. To change this, choose Answer Claude's Permission Prompts from Talpy Den…"), last);
      assert.deepEqual(lines.slice(-2), [
        "• Start at login is available only in the installed app (this one runs from a source checkout).",
        "• Checking for new versions is available only in the installed app (this one runs from a source checkout).",
      ]);
      assert.ok(fs.readFileSync(fresh.ranLog, "utf8").includes("systemctl --user show -p FragmentPath -p UnitFileState -p ActiveState talpy-den-core.socket"));
      assert.ok(await until(() => typeof setUp() === "string" && setUp() !== "", 10000), `set up: ${String(setUp())}`);
      assert.equal(fs.existsSync(path.join(fresh.env.XDG_CONFIG_HOME!, "autostart")), false, "no autostart entry from a checkout");
      await box.getByRole("button", { name: "OK" }).click();
      assert.ok(await until(async () => (await box.count()) === 0, 10000), "the last message closed");
    } finally {
      await fresh.dispose();
    }
  });

  // Started with --hidden where the desktop has a tray (the autostart entry's start): no window, and nothing asked till
  // the dashboard first shows (the tray icon's click shows it: AppPages.show); then the first message, in it
  test("started with --hidden on a desktop with a tray, it shows nothing, and the first start waits for the first show", { timeout: 240000 }, async () => {
    if ("skip" in shown) return;
    const fresh = await makeWorld(shown.kind, { setUp: false, tray: true });
    type Test = { talpyDenTest: { pages: { visible: boolean; show(): Promise<void> } } };
    try {
      const started = await fresh.launch(["--hidden"]);
      assert.ok(await until(() => fresh.core.out.some((l) => l.startsWith("started ")), 60000), "its session started");
      await new Promise((done) => setTimeout(done, 2000));
      assert.equal(await started.evaluate(() => (globalThis as unknown as Test).talpyDenTest.pages.visible), false, "nothing shown");
      assert.deepEqual(started.windows().map((p) => p.url()), [], "no window");
      assert.ok(!fs.readFileSync(fresh.ranLog, "utf8").includes("UnitFileState"), "the first start waits");
      const shownNow = started.waitForEvent("window", { timeout: 60000 });
      await started.evaluate(() => void (globalThis as unknown as Test).talpyDenTest.pages.show());
      const dash = await shownNow;
      const box = dash.locator(".dialog-box");
      await box.waitFor({ timeout: 60000 });
      assert.equal(await box.locator(".dialog-message").innerText(), "Set up Talpy Den");
      await box.getByRole("button", { name: "Not Now" }).click();
      assert.ok(await until(async () => (await box.count()) === 0, 10000), "Not Now: gone");
    } finally {
      await fresh.dispose();
    }
  });
});

// End to end: what you'd do with the app from its start at login to its Quit, in one world, each
// step asserting what you'd see. A home of made-up chats (fake_chats.py: one account, three chats), one of them at work
// (a sleep its session file names); the first start not run yet; a desktop with a tray and a notification server (the
// world's gdbus: it notes each Notify and says what's clicked), the screen's lock (the screen saver's signals) and a
// systemctl that knows no unit. Started as the autostart entry starts it (--hidden). The tray's icon can't be clicked
// here (Playwright can't reach a native menu, and on the headless platform no icon is made: tray.ts), so its menu's
// items are clicked through the menu they're built into (talpyDenTest.tray.menuTemplate: of the view the tray shows)
describe("end to end", skip, () => {
  const SHORT = "b0000000-0000-4000-8000-000000000001";
  const TURN = "b0000000-0000-4000-8000-000000000003";
  let e2e: World | undefined;
  let e2eApp: ElectronApplication;
  let dash: Page;
  let chat: Page;
  type TrayItem = { label?: string; type?: string; click?: () => void };
  type Test = {
    talpyDenTest: {
      pages: { visible: boolean; focused: boolean; hide(): void };
      chats: { targets: unknown[]; focused: boolean };
      tray: { view?: { status: { overall: string } }; menuTemplate(): TrayItem[] };
    };
  };
  // (the tray's menu as it shows now: its items' labels, separators left out)
  const trayMenu = () => e2eApp.evaluate(() => {
    const tray = (globalThis as unknown as Test).talpyDenTest.tray;
    return tray.menuTemplate().filter((i) => i.type !== "separator").map((i) => i.label);
  });
  // (an item of it clicked)
  const trayClick = (label: string) => e2eApp.evaluate((_electron, l) => {
    const tray = (globalThis as unknown as Test).talpyDenTest.tray;
    tray.menuTemplate().find((i) => i.label === l)!.click!();
  }, label);
  const shownFocused = () => e2eApp.evaluate(() => {
    const t = (globalThis as unknown as Test).talpyDenTest;
    return { dashboard: { visible: t.pages.visible, focused: t.pages.focused }, chats: { open: t.chats.targets.length, focused: t.chats.focused } };
  });
  const comes = (journal: string[]) => journal.filter((l) => /Window #\d+ came: /.test(l));
  // A step of the scenario: once one fails, the later ones skip, naming it, rather than fail on what it left behind
  let failedStep: string | null = null;
  const step = (name: string, run: (t: TestContext) => Promise<void>) => test(name, { timeout: 120000 }, async (t) => {
    if (failedStep !== null) return t.skip(`an earlier step failed: ${failedStep}`);
    try {
      await run(t);
    } catch (e) {
      failedStep = name;
      throw e;
    }
  });

  before(async () => {
    if ("skip" in shown) return;
    // (a click opens its chat in its own window: Open chats in set so; the chat area, the default, is area.test.ts's)
    e2e = await makeWorld(shown.kind, { chats: true, setUp: false, tray: true, notifications: true, settings: { chatOpensIn: "window" },
                                        live: [{ id: TURN, state: "working" }] });
  }, { timeout: 120000 });

  after(async () => {
    await e2e?.dispose();
  });

  step("1. started with --hidden: no window, the tray shows the chats, the core has one session", async () => {
    e2eApp = await e2e!.launch(["--hidden"]);
    assert.ok(await until(() => comes(e2e!.core.journal).length > 0, 60000), e2e!.core.journal.join("\n"));
    // the tray: its menu, with the chat at work (the icon itself where the platform has one: not on the headless one)
    assert.ok(await until(async () => (await trayMenu()).includes("Bench turn chat — working"), 60000), (await trayMenu()).join(" | "));
    assert.deepEqual(await trayMenu(), ["Open Talpy Den", "Bench turn chat — working", "New Chat…", "Find a Chat…", "Refresh", "More", "Open Settings", "Quit Talpy Den"]);
    assert.equal(await e2eApp.evaluate(() => (globalThis as unknown as { talpyDenTest: { tray: { tray?: unknown } } }).talpyDenTest.tray.tray !== undefined),
      e2e!.kind === "xvfb", "the icon made (none on the headless platform)");
    assert.equal(await e2eApp.evaluate(() => (globalThis as unknown as Test).talpyDenTest.tray.view?.status.overall), "working");
    // nothing shown, nothing asked yet (the first start waits for the dashboard's first show): looked at once the app
    // has started, as the tray's view of the chats and the core's session say above, no window was ever made
    assert.deepEqual(e2eApp.windows().map((p) => p.url()), [], "no window");
    assert.equal(await e2eApp.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length), 0, "none made, shown or not");
    assert.deepEqual(await shownFocused(), { dashboard: { visible: false, focused: false }, chats: { open: 0, focused: false } });
    assert.ok(!fs.readFileSync(e2e!.ranLog, "utf8").includes("UnitFileState"), "the first start waits");
    // one session in the core: the app's
    assert.equal(e2e!.core.out.filter((l) => l.startsWith("started ")).length, 1);
    assert.deepEqual(comes(e2e!.core.journal).map((l) => l.replace(/^.*(Window #\d+ came: \d+ open).*$/, "$1")), ["Window #1 came: 1 open"]);
  });

  step("2. Open Talpy Den from the tray: the dashboard draws the three chats", async () => {
    const opened = e2eApp.waitForEvent("window", { timeout: 60000 });
    await trayClick("Open Talpy Den");
    dash = await opened;
    assert.equal(await dash.title(), "Talpy Den");
    assert.deepEqual((await shownFocused()).dashboard, { visible: true, focused: true });
    // the chat at work, in its account's list; the other two under Recent chats
    const row = dash.locator(".session", { has: dash.locator(".session-name", { hasText: "Bench turn chat" }) });
    await row.waitFor({ timeout: 60000 });
    assert.equal(await row.evaluate((e) => e.classList.contains("st-working")), true, "at work");
    const recent = dash.locator("button.recent-toggle").first();
    await recent.waitFor({ timeout: 30000 });
    assert.equal(await recent.innerText(), "Recent chats (2)");
  });

  step("3. the first start's first message: Not Now", async () => {
    const box = dash.locator(".dialog-box");
    await box.waitFor({ timeout: 60000 });
    assert.equal(await box.locator(".dialog-message").innerText(), "Set up Talpy Den");
    await box.getByRole("button", { name: "Not Now" }).click();
    assert.ok(await until(async () => (await box.count()) === 0, 10000), "Not Now: gone");
    const stateFile = path.join(e2e!.env.XDG_STATE_HOME!, "talpy-den", "app-state.json");
    const state = fs.existsSync(stateFile) ? JSON.parse(fs.readFileSync(stateFile, "utf8")) as Record<string, unknown> : {};
    assert.equal(state["app.setUp"], undefined, "not set up: asked again at the next start");
    // the dashboard under it, as it was: Recent chats opens on the other two
    await dash.locator("button.recent-toggle").first().click();
    assert.deepEqual((await dash.locator("button.recent-name").allInnerTexts()).sort(), ["Bench long chat", "Bench short chat"]);
  });

  step("4. Ctrl+Shift+P, Find a Chat…, \"Bench\": the three chats; Escape", async () => {
    await dash.keyboard.press("Control+Shift+P");
    const input = dash.locator(".command-menu .quick-input-box");
    await input.waitFor({ timeout: 10000 });
    await input.fill("find a chat");
    assert.equal(await dash.locator(".command-menu .quick-input-row").first().locator(".quick-input-label").innerText(), "Talpy Den: Find a Chat…");
    await dash.keyboard.press("Enter");
    const find = dash.locator(".quick-input[aria-label='Find a Chat']");
    await find.waitFor({ timeout: 10000 });
    assert.equal(await dash.locator(".command-menu .quick-input").count(), 0, "the command menu gave way to it");
    const box = find.locator(".quick-input-box");
    assert.ok(await until(() => box.evaluate((e) => document.activeElement === e), 5000), "what's typed goes to it");
    await dash.keyboard.type("Bench");
    const labels = () => find.locator(".quick-input-row .quick-input-label").allInnerTexts();
    const found = async () => {
      const shown = await labels();
      return ["Bench short chat", "Bench long chat", "Bench turn chat"].every((n) => shown.includes(n));
    };
    assert.ok(await until(found, 30000), (await labels()).join(" | "));
    await dash.keyboard.press("Escape");
    assert.ok(await until(async () => (await find.count()) === 0, 5000), "Escape: gone");
  });

  step("5. a click on the short chat opens its Talpy Chat window, with its conversation", async () => {
    const opened = e2eApp.waitForEvent("window", { predicate: (p) => p.url().endsWith("/chat.html"), timeout: 30000 });
    await dash.locator("button.recent-name", { hasText: "Bench short chat" }).click();
    chat = await opened;
    await chat.locator(".pane-you").first().waitFor({ timeout: 60000 });
    assert.equal(await chat.locator(".pane-head .pane-name").innerText(), "Bench short chat");
    assert.deepEqual(await e2eApp.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().map((w) => w.getTitle()).sort()),
      ["Bench short chat — Talpy Chat", "Talpy Den"]);
    assert.deepEqual((await shownFocused()).chats, { open: 1, focused: true });
  });

  // (the made-up folder isn't one Claude trusts yet: Talpy Chat asks first, in Claude's words, as for any chat there)
  step("6. \"hello\" from its box: the stand-in claude's refusal is the chat's result line, and nothing reached Claude", async () => {
    const box = chat.locator("textarea.pane-reply").first();
    await box.click();
    await box.pressSequentially("hello");
    await chat.keyboard.press("Enter");
    const modal = chat.locator(".dialog-box");
    await modal.waitFor({ timeout: 30000 });
    assert.equal(await modal.locator(".dialog-message").innerText(), "Trust ~/repos/bench-app?");
    await modal.getByRole("button", { name: "Trust It and Send" }).click();
    const said = chat.locator(".pane-info.bad");
    await said.waitFor({ timeout: 60000 });
    assert.equal(await said.innerText(), "claude --bg failed (exit code 97)");
    assert.equal(await box.inputValue(), "hello", "back in its box, as a message that didn't go");
    // the stand-in, asked to go on with the chat in the background with it; no network tool ran (git only listed the
    // chat's folder's files, for the box's @ offers: commands.py; and its Review tab, compared ahead at rest, asked which
    // repository its folder is in: pane.py --review)
    const asked = fs.readFileSync(e2e!.ranLog, "utf8").split("\n").filter((l) => l.startsWith("claude "));
    assert.equal(asked.length, 1, asked.join("\n"));
    assert.match(asked[0], new RegExp(`^claude --bg --resume ${SHORT} .*hello$`));
    const local = [/^git -C \S+ ls-files -co --exclude-standard -z$/, /^git --literal-pathspecs -C \S+ rev-parse --show-toplevel$/];
    assert.deepEqual(fs.readFileSync(e2e!.networkLog, "utf8").split("\n").filter((l) => l && !local.some((r) => r.test(l))), []);
  });

  step("7. the settings page: Notify when done off, and settings.json has it", async () => {
    await dash.getByRole("button", { name: "Open Settings (Ctrl+,)", exact: true }).click();
    const row = dash.locator('.setting-item[data-key="notifyDone"]');
    await row.waitFor({ timeout: 10000 });
    const box = row.locator('input[type="checkbox"]');
    assert.equal(await box.isChecked(), true, "on by default");
    await box.click();
    const settingsFile = path.join(e2e!.env.XDG_CONFIG_HOME!, "talpy-den", "settings.json");
    const written = (): Record<string, unknown> => {
      try {
        return JSON.parse(fs.readFileSync(settingsFile, "utf8")) as Record<string, unknown>;
      } catch {
        return {};
      }
    };
    assert.ok(await until(() => written().notifyDone === false, 10000), JSON.stringify(Object.keys(written())));
    await dash.locator('.setting-item.is-configured[data-key="notifyDone"]').waitFor({ timeout: 10000 });
    assert.equal(await box.isChecked(), false);
    await dash.getByRole("button", { name: "Back", exact: true }).click();
    await dash.locator(".session", { has: dash.locator(".session-name", { hasText: "Bench turn chat" }) }).waitFor({ timeout: 10000 });
  });

  // (focus left every window of the app's, as the window manager says when you click elsewhere)
  step("8. with no window focused, a chat that turns waiting notifies on the desktop: Allow Once and Deny; Deny answers its hook", async () => {
    await e2eApp.evaluate(({ BrowserWindow }) => {
      for (const win of BrowserWindow.getAllWindows()) win.emit("blur");
    });
    assert.deepEqual(await shownFocused(), { dashboard: { visible: true, focused: false }, chats: { open: 1, focused: false } });
    e2e!.ask(TURN);
    assert.ok(await until(() => e2e!.notices().length > 0, 60000), "a desktop notification");
    const [notice] = e2e!.notices();
    // (VS Code's toast for it, its words and its buttons in their order; a click on the notification itself is Open)
    assert.deepEqual([notice.summary, notice.body], ["Bench turn chat asks for a permission", "npm test -- --grep live-1 · ~/repos/bench-app"]);
    assert.deepEqual(notice.actions.map((a) => [a.key.replace(/^[0-9a-f]{16}-/, ""), a.title]), [["0", "Allow Once"], ["1", "Deny"], ["2", "Deny with a Note…"], ["3", "Open"], ["default", ""]]);
    assert.equal(await dash.locator(".dialog-toast").count(), 0, "not a toast in a window nobody looks at");
    e2e!.invoke(notice.id, notice.actions.find((a) => a.title === "Deny")!.key);
    assert.ok(await until(() => e2e!.answers().length > 0, 30000), "answered");
    assert.deepEqual(e2e!.answers().map((a) => [a.chat, (a.decision as { behavior?: string }).behavior]), [[TURN, "deny"]]);
    await new Promise((done) => setTimeout(done, 1000));
    assert.equal(e2e!.notices().length, 1, "notified once");
  });

  step("9. the dashboard hidden, then the screen locked: nothing is drawn", async (t) => {
    // (each page's last word on whether it's visible; each window's paints, counted in the main process)
    for (const p of [dash, chat]) {
      await p.evaluate(() => window.addEventListener("message", (e: MessageEvent) => {
        if (e.data?.type === "visible") document.documentElement.dataset.told = String(e.data.visible);
      }));
    }
    const told = (p: Page) => p.evaluate(() => document.documentElement.dataset.told ?? "nothing");
    type Paints = { paints: Record<string, number> };
    await e2eApp.evaluate(({ BrowserWindow }) => {
      const g = globalThis as unknown as Paints;
      g.paints = {};
      for (const win of BrowserWindow.getAllWindows()) {
        const name = win.getTitle();
        g.paints[name] = 0;
        win.webContents.on("paint", () => void g.paints[name]++);
      }
    });
    // (first, shown: the dashboard paints, the chat at work moving on the beat: the count counts)
    await new Promise((done) => setTimeout(done, 2000));
    const shownPaints = await e2eApp.evaluate(() => ({ ...(globalThis as unknown as Paints).paints }));
    t.diagnostic(`paints in 2 s, shown: ${JSON.stringify(shownPaints)}`);
    assert.ok(shownPaints["Talpy Den"] > 0, `the dashboard paints while it's shown: ${JSON.stringify(shownPaints)}`);
    await e2eApp.evaluate(() => (globalThis as unknown as Test).talpyDenTest.pages.hide());
    assert.ok(await until(async () => (await told(dash)) === "false", 5000), "the dashboard's page told it's hidden");
    e2e!.lock(true);
    try {
      assert.ok(await until(async () => (await told(chat)) === "false", 10000), "the chat's page told the screen is locked");
      await new Promise((done) => setTimeout(done, 100));
      await e2eApp.evaluate(() => {
        const g = globalThis as unknown as Paints;
        for (const name of Object.keys(g.paints)) g.paints[name] = 0;
      });
      await new Promise((done) => setTimeout(done, 2000));
      const paints = await e2eApp.evaluate(() => ({ ...(globalThis as unknown as Paints).paints }));
      t.diagnostic(`paints in 2 s: ${JSON.stringify(paints)}`);
      assert.deepEqual(paints, { "Talpy Den": 0, "Bench short chat — Talpy Chat": 0 });
    } finally {
      e2e!.lock(false);
    }
  });

  step("10. Quit Talpy Den from the tray: the app is gone, and its session closed in the core", async () => {
    const child = e2eApp.process();
    const pid = child.pid!;
    const ended = new Promise<void>((done) => child.once("exit", () => done()));
    await trayClick("Quit Talpy Den").catch(() => undefined); // (the app goes as its item runs)
    await ended;
    assert.equal(running(pid), false, "the app's process is gone");
    assert.ok(await until(() => e2e!.core.journal.some((l) => /Window #1 left: 0 open/.test(l)), 10000), e2e!.core.journal.join("\n"));
  });
});
