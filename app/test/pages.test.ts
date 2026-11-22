// What the talpy: protocol serves (src/main/pages.ts): talpy://ui/<path> names a file of the ui folder and nothing else,
// talpy://pictures/<path> one of Talpy Den's pictures folder and nothing else, whatever the address is made of: dots,
// escaped dots and slashes, an absolute path, a link that points out.

import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { after, test } from "node:test";
import { protocol } from "./electron-stub";
import { pictureFile, registerScheme, SCHEME, uiFile } from "../src/main/pages";

const temp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "talpy-den-app-pages-")));
after(() => fs.rmSync(temp, { recursive: true, force: true }));

test("talpy: is a standard, secure scheme of its own, with no fetch, CORS or service workers", () => {
  registerScheme();
  assert.equal(SCHEME, "talpy");
  assert.deepEqual(protocol.privileged, [{
    scheme: "talpy",
    privileges: { standard: true, secure: true, supportFetchAPI: false, corsEnabled: false, bypassCSP: false, allowServiceWorkers: false, stream: false, codeCache: false },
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
