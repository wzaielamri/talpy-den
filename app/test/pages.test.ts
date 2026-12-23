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
