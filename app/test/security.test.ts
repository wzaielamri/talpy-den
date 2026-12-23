// The app's lockdown (src/main/security.ts, and the page responses of src/main/pages.ts), on the Electron stub: the
// content security policy every page gets, the web preferences of every window, a page's navigation and windows, and
// the session's permissions and requests. smoke.test.ts checks the same in real Electron where only it can tell.

import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { after, test } from "node:test";
import { app, StubContents, StubSession } from "./electron-stub";
import { servePages } from "../src/main/pages";
import { cancelledRequests, CSP, hardenContents, hardenSession, webPreferences } from "../src/main/security";
import { middleClickOnLink } from "../src/preload/links";

const temp = fs.mkdtempSync(path.join(os.tmpdir(), "talpy-den-app-security-"));
after(() => fs.rmSync(temp, { recursive: true, force: true }));

test("the content security policy allows only the app's own files", async () => {
  assert.equal(CSP, "default-src 'none'; script-src talpy:; style-src talpy: 'unsafe-inline'; img-src talpy: data:; font-src talpy:; "
    + "connect-src 'none'; media-src talpy:; object-src 'none'; frame-src 'none'; worker-src 'none'; base-uri 'none'; form-action 'none'");
  // every response carries it: a page, a script, a picture, and what isn't there
  const ui = path.join(temp, "ui");
  const pictures = path.join(temp, "images");
  fs.mkdirSync(ui);
  fs.mkdirSync(pictures);
  fs.writeFileSync(path.join(ui, "dashboard.html"), "<!DOCTYPE html><title>Talpy Den</title>");
  fs.writeFileSync(path.join(ui, "webview.js"), "void 0;");
  fs.writeFileSync(path.join(pictures, "pasted.png"), Buffer.from([0x89, 0x50, 0x4e, 0x47]));
  const session = new StubSession();
  servePages(session as never, ui, () => [pictures]);
  const answers = {
    page: await session.fetch("talpy://ui/dashboard.html"),
    script: await session.fetch("talpy://ui/webview.js"),
    picture: await session.fetch(`talpy://pictures/${encodeURIComponent(path.join(pictures, "pasted.png"))}`),
    missing: await session.fetch("talpy://ui/missing.js"),
    outside: await session.fetch("talpy://ui/../images/pasted.png"),
    elsewhere: await session.fetch("talpy://other/dashboard.html"),
  };
  assert.deepEqual(Object.fromEntries(Object.entries(answers).map(([k, r]) => [k, [r.status, r.headers.get("content-security-policy")]])), {
    page: [200, CSP], script: [200, CSP], picture: [200, CSP], missing: [404, CSP], outside: [404, CSP], elsewhere: [404, CSP],
  });
  assert.deepEqual([answers.page.headers.get("content-type"), answers.script.headers.get("content-type"), answers.picture.headers.get("content-type")],
    ["text/html; charset=utf-8", "text/javascript; charset=utf-8", "image/png"]);
  assert.equal(answers.script.headers.get("x-content-type-options"), "nosniff");
  assert.equal(await answers.page.text(), "<!DOCTYPE html><title>Talpy Den</title>");
});

test("webPreferences keep context isolation and the sandbox on and Node off", () => {
  const preload = path.join(temp, "preload.js");
  const prefs = webPreferences(preload, false);
  assert.deepEqual({
    preload: prefs.preload, contextIsolation: prefs.contextIsolation, sandbox: prefs.sandbox, nodeIntegration: prefs.nodeIntegration,
    nodeIntegrationInWorker: prefs.nodeIntegrationInWorker, nodeIntegrationInSubFrames: prefs.nodeIntegrationInSubFrames, webSecurity: prefs.webSecurity,
    allowRunningInsecureContent: prefs.allowRunningInsecureContent, webviewTag: prefs.webviewTag, spellcheck: prefs.spellcheck,
    navigateOnDragDrop: prefs.navigateOnDragDrop, offscreen: prefs.offscreen, devTools: prefs.devTools,
  }, {
    preload, contextIsolation: true, sandbox: true, nodeIntegration: false, nodeIntegrationInWorker: false, nodeIntegrationInSubFrames: false,
    webSecurity: true, allowRunningInsecureContent: false, webviewTag: false, spellcheck: false, navigateOnDragDrop: false, offscreen: false,
    devTools: true,
  });
  assert.equal(webPreferences(preload, true).offscreen, true, "the tests' windows (TALPY_DEN_APP_OFFSCREEN=1)");
  app.isPackaged = true;
  try {
    assert.equal(webPreferences(preload, false).devTools, false, "no devtools in the package");
  } finally {
    app.isPackaged = false;
  }
});

// A link clicked on a page goes to the browser, as VS Code's webview hands a clicked link to its opener: the page
// itself never navigates. Only what safeExternal passes goes (http:, https:; VS Code also opens mailto: and vscode:
// links, which the app's rule doesn't). A middle click opens nothing, as VS Code's webview prevents it
test("navigation away and new windows are refused, an http link goes to the browser", () => {
  const contents = new StubContents();
  const opened: string[] = [];
  hardenContents(contents as never, (url) => void opened.push(url));
  // a link the page follows: refused, and the browser gets it once. Electron says will-frame-navigate first, for every
  // frame; for the main frame, will-navigate after it, unless will-frame-navigate was prevented: the main frame's is
  // refused there already, and handed to the browser (will-navigate, never reached then, refuses too). A frame's (none
  // loads: frame-src 'none') is refused, and goes nowhere
  assert.equal(contents.prevented("will-frame-navigate", { url: "https://example.com/plan", isMainFrame: true }), true);
  assert.equal(contents.prevented("will-frame-navigate", { url: "https://example.com/frame", isMainFrame: false }), true);
  assert.deepEqual(opened.splice(0), ["https://example.com/plan"]);
  assert.equal(contents.prevented("will-navigate", { url: "https://example.com/plan" }, "https://example.com/plan"), true);
  assert.deepEqual(opened.splice(0), [], "will-navigate refuses, and hands nothing on twice");
  for (const url of ["mailto:me@example.com", "file:///etc/passwd", "javascript:void 0"]) {
    assert.equal(contents.prevented("will-frame-navigate", { url, isMainFrame: true }), true, url);
  }
  for (const url of ["mailto:me@example.com", "file:///etc/passwd", "vscode://file/x", "talpy://ui/dashboard.html", "javascript:void 0"]) {
    assert.equal(contents.prevented("will-navigate", { url }, url), true, url);
  }
  assert.deepEqual(opened.splice(0), [], "only http and https go to the browser");
  assert.equal(contents.prevented("will-redirect", { url: "https://example.com/" }, "https://example.com/"), true);
  assert.equal(contents.prevented("will-attach-webview", {}, {}), true, "no <webview>");
  // a window a link opens (target=_blank, a script's window.open): none opens; the browser gets what safeExternal
  // passes
  const open = (url: string, disposition = "foreground-tab") => contents.windowOpen!({ url, disposition }).action;
  assert.deepEqual(["https://example.com/a?b=c", "http://localhost:8080/", "file:///etc/passwd", "javascript:alert(1)", "talpy://ui/dashboard.html",
    "https:/no-host", "  https://example.com/"].map((url) => open(url)), Array(7).fill("deny"), "no window opens");
  assert.deepEqual(opened.splice(0), ["https://example.com/a?b=c", "http://localhost:8080/"], "only what safeExternal passes goes to the browser");
  // Ctrl+click (Chromium's background-tab, as a middle click's), Shift+click (new-window): opened, as VS Code's webview
  // opens any click on a link; a middle click never gets here (the preload stops it: middleClickOnLink)
  for (const disposition of ["background-tab", "new-window", "foreground-tab", "default", "other"]) {
    assert.equal(open(`https://example.com/${disposition}`, disposition), "deny");
  }
  assert.deepEqual(opened.splice(0), ["background-tab", "new-window", "foreground-tab", "default", "other"].map((d) => `https://example.com/${d}`));
});

// VS Code's webview (pre/index.html handleAuxClick): a middle click on a link is prevented, so it opens nothing; the
// preload does the same on the app's pages, in the capture phase
test("a middle click on a link is stopped; another button, or a click off a link, isn't", () => {
  const link = { tagName: "A", href: "https://example.com/" };
  const text = { tagName: "SPAN" };
  const click = (button: number, path: object[]) => {
    let prevented = false;
    const stopped = middleClickOnLink({ button, composedPath: () => path, preventDefault: () => void (prevented = true) });
    return [stopped, prevented];
  };
  assert.deepEqual(click(1, [text, link, { tagName: "BODY" }]), [true, true], "inside a link");
  assert.deepEqual(click(1, [text, { tagName: "BODY" }]), [false, false], "off a link");
  assert.deepEqual(click(2, [link]), [false, false], "the right button");
  assert.deepEqual(click(1, [{ tagName: "A" }]), [false, false], "an anchor with no href");
});

test("every permission is denied but a video's full screen, and other schemes are cancelled", () => {
  const session = new StubSession();
  hardenSession(session as never);
  const granted: boolean[] = [];
  for (const permission of ["media", "geolocation", "notifications", "clipboard-read", "clipboard-sanitized-write", "openExternal",
    "display-capture", "midi", "pointerLock", "hid", "serial", "usb", "unknown"]) {
    session.permissionRequest!({}, permission, (ok) => void granted.push(ok), {});
    granted.push(session.permissionCheck!({}, permission, "talpy://ui", {}));
  }
  assert.deepEqual([granted.length, granted.every((ok) => ok === false)], [26, true]);
  session.permissionRequest!({}, "fullscreen", (ok) => void granted.push(ok), {});
  assert.deepEqual([granted.at(-1), session.permissionCheck!({}, "fullscreen", "talpy://ui", {})], [true, true]);
  assert.equal(session.devicePermission!({ deviceType: "usb" }), false);
  assert.equal(session.spellChecker, false, "no spellchecker");
  assert.deepEqual(session.spellCheckerLanguages, [], "no spellchecker language: its dictionaries are never fetched");
  const urls = ["talpy://ui/dashboard.html", "talpy://pictures/%2Fx.png", "data:image/png;base64,AAAA", "devtools://devtools/bundled/inspector.html",
    "https://example.com/", "http://127.0.0.1:9222/", "ws://localhost/", "wss://example.com/", "file:///etc/passwd", "ftp://example.com/",
    "blob:talpy://ui/1234", "chrome-extension://abc/x.js", "chrome://gpu", "about:blank", "filesystem:talpy://ui/x", "TALPY://ui/x", "javascript:void 0"];
  const before = cancelledRequests(session as never);
  assert.deepEqual(Object.fromEntries(urls.map((url) => [url, session.allows(url)])), Object.fromEntries(urls.map((url, i) => [url, i < 4 || url === "TALPY://ui/x"])));
  assert.equal(cancelledRequests(session as never) - before, urls.length - 5, "each one cancelled is counted");
});
