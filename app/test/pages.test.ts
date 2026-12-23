// What the talpy: protocol serves (src/main/pages.ts): talpy://ui/<path> names a file of the ui folder and nothing
// else, talpy://pictures/<path> one of Talpy Den's pictures folder and nothing else, whatever the address is made of:
// dots, escaped dots and slashes, an absolute path, a link that points out.

import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { after, test } from "node:test";
import { protocol, StubSession } from "./electron-stub";
import { partOf, pictureFile, registerScheme, SCHEME, servePages, uiFile } from "../src/main/pages";

const temp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "talpy-den-app-pages-")));
after(() => fs.rmSync(temp, { recursive: true, force: true }));

test("talpy: is a standard, secure scheme of its own, with no fetch, CORS or service workers", () => {
  registerScheme();
  assert.equal(SCHEME, "talpy");
  assert.deepEqual(protocol.privileged, [{
    scheme: "talpy",
    privileges: { standard: true, secure: true, supportFetchAPI: false, corsEnabled: false, bypassCSP: false, allowServiceWorkers: false, stream: true, codeCache: false },
  }]);
});

test("a ui address names a file inside the ui folder only", () => {
  const root = path.join(temp, "ui");
  fs.mkdirSync(path.join(root, "sub"), { recursive: true });
  fs.writeFileSync(path.join(root, "dashboard.html"), "page");
  fs.writeFileSync(path.join(root, "sub", "a b.js"), "script");
  fs.writeFileSync(path.join(temp, "secret"), "not the app's");
  fs.symlinkSync(path.join(temp, "secret"), path.join(root, "out.txt")); // (a link pointing out)
  fs.symlinkSync(temp, path.join(root, "up")); // (a folder link pointing out)
  fs.symlinkSync(path.join(root, "dashboard.html"), path.join(root, "same.html")); // (a link that stays in)
  const file = (rel: string) => path.join(root, ...rel.split("/"));
  assert.equal(uiFile("talpy://ui/dashboard.html", root), file("dashboard.html"));
  assert.equal(uiFile("talpy://ui/sub/a%20b.js", root), file("sub/a b.js"));
  assert.equal(uiFile("talpy://ui/dashboard.html?x=1#y", root), file("dashboard.html"), "a query or a fragment names the same file");
  assert.equal(uiFile("talpy://ui/same.html", root), file("dashboard.html"));
  for (const url of [
    "talpy://ui/../secret", "talpy://ui/%2e%2e/secret", "talpy://ui/%2E%2E/secret", "talpy://ui/sub/%2e%2e/%2e%2e/secret", "talpy://ui/..%2fsecret",
    "talpy://ui/sub%2f..%2f..%2fsecret", "talpy://ui/%252e%252e/secret", "talpy://ui/..%5csecret", "talpy://ui/%2Fetc%2Fhostname",
    `talpy://ui/${encodeURIComponent(path.join(temp, "secret"))}`, `talpy://ui/${path.join(temp, "secret")}`, "talpy://ui//etc/hostname",
    "talpy://ui/out.txt", "talpy://ui/up/secret", "talpy://ui/", "talpy://ui/sub", "talpy://ui/missing.js", "talpy://ui/dashboard.html%00.js",
    "talpy://pictures/dashboard.html", "talpy://UI.x/dashboard.html", "talpy://user@ui/dashboard.html", "talpy://ui:8080/dashboard.html",
    "http://ui/dashboard.html", "file:///etc/hostname", "not a url",
  ]) {
    assert.equal(uiFile(url, root), null, url);
  }
});

test("a picture is served only from the pictures folder", () => {
  const pictures = path.join(temp, "cache", "images");
  fs.mkdirSync(pictures, { recursive: true });
  const pasted = path.join(pictures, "pasted 1.png");
  fs.writeFileSync(pasted, "png");
  fs.writeFileSync(path.join(temp, "cache", "elsewhere.png"), "png");
  fs.symlinkSync(path.join(temp, "cache", "elsewhere.png"), path.join(pictures, "link.png"));
  const url = (file: string) => `talpy://pictures/${encodeURIComponent(file)}`;
  assert.equal(pictureFile(url(pasted), pictures), pasted);
  for (const shown of [
    url(path.join(temp, "cache", "elsewhere.png")), url(`${pictures}/../elsewhere.png`), url(`${pictures}/./pasted 1.png`), url(path.join(pictures, "link.png")),
    url("pasted 1.png"), url(pictures), url(path.join(pictures, "missing.png")), `talpy://ui/${encodeURIComponent(pasted)}`,
    `talpy://pictures/${pasted}`, `talpy://pictures/${encodeURIComponent(pasted)}%00`, "talpy://pictures/",
  ]) {
    assert.equal(pictureFile(shown, pictures), null, shown);
  }
  assert.equal(pictureFile(url(pasted), path.join(temp, "no-such-folder")), null, "no pictures folder: nothing");
});

test("the part of a video a player asks for", () => {
  const all = { start: 0, end: 99 };
  for (const [range, part] of [
    [null, all], ["bytes=0-", all], ["bytes=40-", { start: 40, end: 99 }], ["bytes=40-49", { start: 40, end: 49 }], ["bytes=99-500", { start: 99, end: 99 }],
    ["bytes=-10", { start: 90, end: 99 }], ["bytes=-500", all],
    ["bytes=100-", null], ["bytes=50-40", null], ["bytes=-0", null], ["bytes=-", null], ["bytes=0-1,5-6", null], ["lines=0-1", null], ["bytes=a-b", null],
  ] as const) assert.deepEqual(partOf(range, 100), part, String(range));
  assert.equal(partOf("bytes=0-", 0), null, "an empty file");
});

// (as Chromium's player reads one: it goes where you do only when told the part's length and place; a page elsewhere,
// a picture's or not, gets no part of a file outside the folder)
test("a video is served by the part, from its folder only", async () => {
  const pictures = path.join(temp, "played", "images"), videos = path.join(temp, "played", "state", "videos");
  fs.mkdirSync(videos, { recursive: true });
  const bytes = Buffer.from(Array.from({ length: 1_300_000 }, (_, i) => i * 7 % 251));
  const demo = path.join(videos, "made-1.mp4");
  fs.writeFileSync(demo, bytes);
  fs.writeFileSync(path.join(temp, "played", "elsewhere.mp4"), bytes);
  const session = new StubSession();
  servePages(session as never, path.join(temp, "ui"), () => [pictures, videos]);
  const ask = async (file: string, range?: string) => {
    const r = await session.fetch(`talpy://pictures/${encodeURIComponent(file)}`, range ? { headers: { Range: range } } : {});
    return { status: r.status, type: r.headers.get("content-type"), length: r.headers.get("content-length"), part: r.headers.get("content-range"),
             body: Buffer.from(await r.arrayBuffer()) };
  };
  assert.deepEqual(await ask(demo, "bytes=0-"), { status: 206, type: "video/mp4", length: "1300000", part: "bytes 0-1299999/1300000", body: bytes });
  assert.deepEqual(await ask(demo, "bytes=700000-1250000"),
                   { status: 206, type: "video/mp4", length: "550001", part: "bytes 700000-1250000/1300000", body: bytes.subarray(700000, 1250001) });
  assert.deepEqual(await ask(demo, "bytes=1300000-"), { status: 416, type: "video/mp4", length: null, part: "bytes */1300000", body: Buffer.alloc(0) });
  assert.equal((await ask(path.join(temp, "played", "elsewhere.mp4"), "bytes=0-")).status, 404);
  // cut short while it's played: the answer breaks off, as a file gone would
  const r = await session.fetch(`talpy://pictures/${encodeURIComponent(demo)}`, { headers: { Range: "bytes=0-" } });
  fs.truncateSync(demo, 600_000);
  await assert.rejects(r.arrayBuffer(), /cut short/);
});

// The dashboard's page is VS Code's (vscode/src/view.ts html()): the stylesheets it links, then its one script, here
// from talpy://ui/, with theme.css (what VS Code gives its webviews of a theme) first; no inline script (the content
// security policy allows none) and nothing from elsewhere
test("the dashboard's page links VS Code's stylesheets and script, and has no inline script", () => {
  const html = fs.readFileSync(path.join(__dirname, "..", "..", "pages", "dashboard.html"), "utf8");
  const view = fs.readFileSync(path.join(__dirname, "..", "..", "..", "vscode", "src", "view.ts"), "utf8");
  const vscodeStyles = [...view.matchAll(/rel="stylesheet" href="\$\{asset\("dist", "([^"]+)"\)\}"/g)].map((m) => m[1]);
  assert.deepEqual(vscodeStyles, ["webview-style.css"]);
  const styles = [...html.matchAll(/<link\b[^>]*>/g)].map((m) => m[0]);
  assert.deepEqual(styles.map((l) => /href="([^"]+)"/.exec(l)?.[1]), ["talpy://ui/theme.css", ...vscodeStyles.map((s) => `talpy://ui/${s}`)]);
  assert.ok(styles.every((l) => l.includes('rel="stylesheet"')));
  const scripts = [...html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/g)];
  assert.deepEqual(scripts.map((m) => [m[1].trim(), m[2].trim()]), [['src="talpy://ui/webview.js"', ""]]);
  assert.doesNotMatch(html, /\son[a-z]+\s*=/i, "no inline event handler");
  assert.deepEqual([...html.matchAll(/(?:src|href)="([^"]+)"/g)].map((m) => m[1]).filter((u) => !u.startsWith("talpy://ui/")), []);
  assert.match(html, /<title>Talpy Den<\/title>/);
});

// Talpy Chat's page is VS Code's too (vscode/src/chatPane.ts chatHtml()): its stylesheet, its body's class, its one
// script, from talpy://ui/ with theme.css first; window.CLAUDE_CHAT, which VS Code sets in an inline script, comes from
// the preload
test("Talpy Chat's page links VS Code's stylesheet and script, and has no inline script", () => {
  const html = fs.readFileSync(path.join(__dirname, "..", "..", "pages", "chat.html"), "utf8");
  const pane = fs.readFileSync(path.join(__dirname, "..", "..", "..", "vscode", "src", "chatPane.ts"), "utf8");
  const vscodeStyles = [...pane.matchAll(/rel="stylesheet" href="\$\{asset\("dist", "([^"]+)"\)\}"/g)].map((m) => m[1]);
  assert.deepEqual(vscodeStyles, ["webview-style.css"]);
  const styles = [...html.matchAll(/<link\b[^>]*>/g)].map((m) => m[0]);
  assert.deepEqual(styles.map((l) => /href="([^"]+)"/.exec(l)?.[1]), ["talpy://ui/theme.css", ...vscodeStyles.map((s) => `talpy://ui/${s}`)]);
  assert.ok(styles.every((l) => l.includes('rel="stylesheet"')));
  const scripts = [...html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/g)];
  assert.deepEqual(scripts.map((m) => [m[1].trim(), m[2].trim()]), [['src="talpy://ui/chat.js"', ""]]);
  assert.match(pane, /<body class="chat-page">/);
  assert.match(html, /<body class="chat-page">/);
  assert.doesNotMatch(html, /\son[a-z]+\s*=/i, "no inline event handler");
  assert.deepEqual([...html.matchAll(/(?:src|href)="([^"]+)"/g)].map((m) => m[1]).filter((u) => !u.startsWith("talpy://ui/")), []);
  assert.match(pane, /<title>Talpy Chat<\/title>/);
  assert.match(html, /<title>Talpy Chat<\/title>/);
});

// VS Code puts its default webview stylesheet into every webview it shows (src/vs/workbench/contrib/webview/browser/
// pre/index.html, defaultStyles, in @layer vscode-default): its scrollbars, links, code, kbd, quotes and the body's
// font. theme.css carries the same rules for a page VS Code doesn't show, and every variable they use, in both palettes
// (but --monaco-monospace-font, which VS Code doesn't give its webviews either: code falls back alike)
test("theme.css has VS Code's default webview stylesheet, every variable it uses set in both palettes", () => {
  const css = fs.readFileSync(path.join(__dirname, "..", "..", "..", "vscode", "webview", "theme.css"), "utf8");
  const layer = /@layer vscode-default \{([\s\S]*?)\n\}/.exec(css)?.[1];
  assert.ok(layer, "no @layer vscode-default");
  const rule = (selector: string) => new RegExp(`(^|\\n)\\s*${selector.replace(/[.*+?^${}()|[\]\\:]/g, "\\$&")} \\{([^}]*)\\}`).exec(layer)?.[2] ?? "";
  assert.match(rule("html"), /scrollbar-color: var\(--vscode-scrollbarSlider-background\) var\(--vscode-editor-background\);/);
  assert.match(rule("::-webkit-scrollbar"), /width: 10px;\s+height: 10px;/);
  assert.match(rule("::-webkit-scrollbar-thumb:hover"), /background-color: var\(--vscode-scrollbarSlider-hoverBackground\);/);
  assert.match(rule("::-webkit-scrollbar-thumb:active"), /background-color: var\(--vscode-scrollbarSlider-activeBackground\);/);
  assert.match(rule("a"), /color: var\(--vscode-textLink-foreground\);/);
  assert.match(rule("a:hover"), /color: var\(--vscode-textLink-activeForeground\);/);
  assert.match(rule("code"), /color: var\(--vscode-textPreformat-foreground\);/);
  assert.match(rule("kbd"), /background-color: var\(--vscode-keybindingLabel-background\);/);
  const used = new Set([...layer.matchAll(/var\((--[a-zA-Z0-9-]+)\)/g)].map((m) => m[1]));
  const block = (selector: string) => new RegExp(`\\n${selector.replace(/[[\]"]/g, "\\$&")} \\{([^}]*)\\}`).exec(css)?.[1] ?? "";
  const defined = (text: string) => new Set([...text.matchAll(/(--[a-zA-Z0-9-]+):/g)].map((m) => m[1]));
  const always = defined(block("html"));
  for (const theme of ["dark", "light"]) {
    const palette = defined(block(`html[data-theme="${theme}"]`));
    const missing = [...used].filter((v) => !always.has(v) && !palette.has(v) && v !== "--monaco-monospace-font");
    assert.deepEqual(missing, [], `${theme}: what the default rules use and the palette lacks`);
  }
});

// The settings page (SettingsPage.tsx) is drawn in VS Code's Settings editor's colours (--vscode-settings-*) and its
// gear's menu in VS Code's menus' (--vscode-menu-*): VS Code gives its webviews every theme colour, and theme.css sets
// those the page uses for the app's pages, in both palettes
test("theme.css sets the settings editor's and the menus' colours the settings page uses, in both palettes", () => {
  const ui = path.join(__dirname, "..", "..", "..", "vscode", "webview");
  const css = fs.readFileSync(path.join(ui, "theme.css"), "utf8");
  const all = fs.readFileSync(path.join(ui, "styles.css"), "utf8");
  const styles = all.slice(all.indexOf("The app's settings page (SettingsPage.tsx)")); // (its rules, styles.css's last)
  const used = new Set([...styles.matchAll(/var\((--vscode-(?:settings|menu)-[a-zA-Z0-9-]+)/g)].map((m) => m[1]));
  assert.ok(used.has("--vscode-settings-modifiedItemIndicator") && used.has("--vscode-menu-background"), [...used].join(" "));
  const block = (selector: string) => new RegExp(`\\n${selector.replace(/[[\]"]/g, "\\$&")} \\{([^}]*)\\}`).exec(css)?.[1] ?? "";
  for (const theme of ["dark", "light"]) {
    const palette = new Set([...block(`html[data-theme="${theme}"]`).matchAll(/(--[a-zA-Z0-9-]+):/g)].map((m) => m[1]));
    assert.deepEqual([...used].filter((v) => !palette.has(v)), [], `${theme}: what the pages use and the palette lacks`);
  }
});

// The files under dir (in every folder below it) that name theme.css: a source, a page or a script
function namingThemeCss(dir: string): string[] {
  const out: string[] = [];
  const walk = (d: string) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const full = path.join(d, e.name);
      if (e.isDirectory()) walk(full);
      else if (/\.(ts|tsx|js|mjs|html)$/.test(e.name) && fs.readFileSync(full, "utf8").includes("theme.css")) out.push(path.relative(dir, full));
    }
  };
  walk(dir);
  return out.sort();
}

// VS Code's own webviews get VS Code's default stylesheet and theme from VS Code: none of its pages loads theme.css (the
// extension's sources in every folder of vscode/src, its subfolders too)
test("VS Code's own pages never load theme.css", () => {
  const tmp = fs.mkdtempSync(path.join(require("node:os").tmpdir(), "talpy-den-theme-guard-"));
  try {
    fs.mkdirSync(path.join(tmp, "agents", "claudeCode"), { recursive: true });
    fs.writeFileSync(path.join(tmp, "agents", "claudeCode", "panel.ts"), 'const css = "theme.css";\n');
    fs.writeFileSync(path.join(tmp, "top.tsx"), "export {};\n");
    assert.deepEqual(namingThemeCss(tmp), [path.join("agents", "claudeCode", "panel.ts")], "(the guard looks in every folder)");
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
  assert.deepEqual(namingThemeCss(path.join(__dirname, "..", "..", "..", "vscode", "src")), []);
});
