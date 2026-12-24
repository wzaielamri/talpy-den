// The real app (world.ts) with an agent's chat that names files anyone may have made, for the tests of what draws them,
// in a sealed frame (vscode/webview/sealed/): sealed.test.ts and pdf.test.ts. And, for each part of the seal, what puts
// code that has taken over what draws them in its place: in the frame, as if it had got out into it (hostileFrame.ts), in
// a PDF's worker (hostilePdf.ts), and a script with no seal at all in either's (bare.ts).

import assert from "node:assert/strict";
import * as dgram from "node:dgram";
import * as fs from "node:fs";
import * as http from "node:http";
import type { AddressInfo } from "node:net";
import * as path from "node:path";
import { runInNewContext } from "node:vm";
import type { CDPSession, ElectronApplication, Page } from "playwright-core";
import { APP, display, makeWorld, until, type World } from "./world";

const shown = display();
export const skip = { skip: "skip" in shown ? shown.skip : false, timeout: 120000 };

export let world: World | undefined;
export let app: ElectronApplication;
export let chat: Page;
const hits: string[] = [];
const server = http.createServer((q, r) => { hits.push(`${q.method} ${q.url}`); r.end("ok"); }).on("connection", () => hits.push("a connection"));
const udp = dgram.createSocket("udp4").on("message", () => hits.push("a datagram"));
export const lines = () => ({ http: (server.address() as AddressInfo).port, udp: udp.address().port });
export const at = (what: string) => `http://127.0.0.1:${lines().http}/${what}`;

// The chat, with a reply for each of these, which names the files, in its folder's out/
export async function begin(...replies: (() => Record<string, Buffer>)[]): Promise<void> {
  if ("skip" in shown) return;
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  await new Promise<void>((r) => udp.bind(0, "127.0.0.1", r));
  const files = replies.map((made) => made());
  const says = (names: string[]) => ({ say: `\n\n${names.map((n) => `\`out/${n}\``).join(", ")}\n\n` });
  world = await makeWorld(shown.kind, {
    chats: true, settings: { chatOpensIn: "window", showPet: false, agents: { gemini: true } },
    agent: { loadSession: true, turns: files.map((of, i) => [...(i ? [] : [{ title: "Files" }]), says(Object.keys(of))]) },
  });
  const out = path.join(world.root, "home", "out");
  fs.mkdirSync(out);
  const soon = new Date(Date.now() + 600_000);   // (made since the chat began)
  for (const [name, data] of files.flatMap((of) => Object.entries(of))) {
    fs.writeFileSync(path.join(out, name), data);
    fs.utimesSync(path.join(out, name), soon, soon);
  }
  app = await world.launch();
  const dash = await app.firstWindow();
  await dash.locator(".machine-body").first().waitFor({ timeout: 60000 });
  void app.evaluate(() => (globalThis as unknown as { talpyDenTest: { session: { run(call: unknown): Promise<void> } } }).talpyDenTest.session.run({ call: "newChat" })).catch(() => undefined);
  await dash.locator('[data-menu="agent"]').click({ timeout: 60000 });
  await dash.locator(".nc-menu-row", { hasText: "Gemini CLI" }).first().click();
  if (await dash.locator(".nc-select").count()) await dash.locator('[data-menu="folder"]').click();
  await dash.locator(".nc-pick:not(.nc-select), .nc-menu-row").filter({ hasText: "Home (~)" }).click();
  await dash.locator(".nc-task").fill("Files");
  const opened = app.waitForEvent("window", { predicate: (p) => p.url().endsWith("/chat.html"), timeout: 60000 });
  await dash.locator(".nc-start").click();
  chat = await opened;
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().endsWith("/chat.html"))!.setContentSize(700, 900));
  let there = 0;
  for (const [i, of] of files.entries()) {
    if (i) {
      await reply().fill("More");
      await chat.keyboard.press("Enter");
    }
    there += Object.keys(of).length;
    assert.ok(await until(async () => (await chat.locator(".pane-made").count()) === there, 60000), `${there} lines`);
  }
  await app.evaluate(() => {
    const files = (process as unknown as { getBuiltinModule(name: "fs"): typeof import("node:fs") }).getBuiltinModule("fs").promises;
    const read = files.readFile, others = ((globalThis as unknown as { others: Record<string, string> }).others = {} as Record<string, string>);
    files.readFile = (async (file: string, ...more: unknown[]) => {
      const other = others[/[\\/]ui[\\/](pdfText|frame)\.js$/.exec(String(file))?.[1] ?? ""];
      return other === undefined ? (read as (...a: unknown[]) => unknown)(file, ...more) : Buffer.from(other);
    }) as typeof read;
  });
}

// Another script in the place of the one that draws a PDF (pdfText.js) or of the frame's (frame.js), from the app's own
// address with the app's own policy: the page as it begins with it
// (first of all what it begins with, of which nothing it's to be without may be left: its classes, and a key pressed)
const BEFORE = `globalThis[Symbol.for("classes")] = Object.getOwnPropertyNames(globalThis).filter((n) => /^([A-Z]|webkit)/.test(n)).map((n) => [n, globalThis[n]]);
if (globalThis.KeyboardEvent) globalThis[Symbol.for("key")] = new KeyboardEvent("keydown", { key: "x" });`;
const built = (name: string) => fs.readFileSync(path.join(APP, "out", "test", `${name}.js`), "utf8");
export interface Instead { worker?: string; frame?: string; order?: object }
export async function instead(o: Instead): Promise<void> {
  await order(o);
  await chat.reload();
  await chat.locator(".pane-made").first().waitFor({ timeout: 30000 });
}
// (a frame's alone, which each new frame has: the page stays)
export async function order(o: Instead): Promise<void> {
  const others = {
    ...(o.worker ? { pdfText: `self.TALPY_PDF = ${JSON.stringify(BEFORE + built(o.worker))};` } : {}),
    ...(o.frame ? { frame: `${BEFORE}self.ORDER = ${JSON.stringify({ ...o.order, ...lines() })};${built(o.frame)}` } : {}),
  };
  await app.evaluate(({}, now) => {
    const all = (globalThis as unknown as { others: Record<string, string> }).others;
    for (const name of Object.keys(all)) delete all[name];
    Object.assign(all, now);
  }, others);
  ranBefore = ran();
}

export async function end(): Promise<void> {
  await world?.dispose();
  server.close();
  udp.close();
}

export const row = (name: string) => chat.locator(".pane-made", { hasText: name });
export const fold = (name: string) => row(name).locator(".pane-made-line").click();
export const note = async (name: string) => (await row(name).locator(".pane-made-note").allInnerTexts()).join(" | ");
export const noted = async (name: string, says: string, ms = 5000) => assert.ok(await until(async () => await note(name) === says, ms), `${name}: ${await row(name).innerText()}, not ${says}`);
export const frames = () => chat.locator("iframe").count();
export const reply = () => chat.locator("textarea.pane-reply").first();

// What a test does, for so long, whatever it waits for: then it says what that was (doing)
export async function within(ms: number, doing: () => string, what: () => Promise<void>): Promise<void> {
  let timer: NodeJS.Timeout | undefined;
  try {
    await Promise.race([what(), new Promise<never>((_, no) => (timer = setTimeout(() => no(new Error(`${doing()}: not in ${ms / 1000} s`)), ms)))]);
  } finally {
    clearTimeout(timer);
  }
}

// The color that shows at a point of an element
export async function colorAt(of: ReturnType<typeof row>, x: number, y: number): Promise<number[]> {
  const png = (await of.screenshot()).toString("base64");
  return chat.evaluate(async ([data, px, py]) => {
    const i = new Image();
    i.src = `data:image/png;base64,${data}`;
    await i.decode();
    const c = document.createElement("canvas").getContext("2d", { colorSpace: "srgb" })!;
    c.drawImage(i, -(px as number), -(py as number));
    return [...c.getImageData(0, 0, 1, 1).data.slice(0, 3)];
  }, [png, x, y] as const);
}

// The chat's window as its host sees it: behind another tab, minimized; in front again
export const front = (on: boolean) => app.evaluate(({ BrowserWindow }, on) => void BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().endsWith("/chat.html"))!.emit(on ? "show" : "hide"), on);
// The frames' processes that are there, and what they take (MB)
export const processes = () => app.evaluate(({ app, BrowserWindow }) => {
  const main = BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().endsWith("/chat.html"))!.webContents.mainFrame;
  const pids = new Set(main.framesInSubtree.filter((f) => f !== main).map((f) => f.osProcessId));
  return app.getAppMetrics().filter((m) => pids.has(m.pid)).map((m) => Math.round(m.memory.workingSetSize / 1024));
});
// What each process the app ends from here on had taken by then (MB)
export async function endings(): Promise<() => Promise<number[]>> {
  await app.evaluate(({ app }) => {
    const taken = ((globalThis as unknown as { taken: number[] }).taken = [] as number[]), kill = process.kill.bind(process);
    process.kill = (pid, signal) => {
      taken.push(Math.round((app.getAppMetrics().find((m) => m.pid === pid)?.memory.workingSetSize ?? 0) / 1024));
      return kill(pid, signal);
    };
  });
  return () => app.evaluate(() => (globalThis as unknown as { taken: number[] }).taken);
}
// The longest the chat stood still while what goes on (ms)
export async function still(what: () => Promise<void>): Promise<number> {
  await chat.evaluate(() => {
    const w = globalThis as unknown as { most: number; last: number };
    w.most = 0;
    w.last = performance.now();
    (function look() {
      const now = performance.now();
      w.most = Math.max(w.most, now - w.last);
      w.last = now;
      requestAnimationFrame(look);
    })();
  });
  await what();
  return chat.evaluate(() => (globalThis as unknown as { most: number }).most);
}
// The page's clock so many times as quick, and its timers as long as a time limit (Infinity: they never come)
export const quicker = (by: number) => chat.evaluate((by) => {
  const w = window as unknown as { real?: typeof setTimeout; setTimeout: unknown };
  const real = (w.real ??= window.setTimeout.bind(window)), now = performance.now.bind(performance), from = now();
  if (by < Infinity) performance.now = () => from + (now() - from) * by;
  w.setTimeout = (f: () => void, ms = 0, ...a: unknown[]) => by === Infinity && ms >= 5000 ? real(() => undefined, 0) : real(f, ms >= 5000 ? ms / by : ms, ...a);
}, by);

// What a stand-in wrote down (support/attempts.ts), read by the browser's debugger, as no page could: a frame's, or its
// worker's
const DID = "JSON.stringify({ ...globalThis.did, keys: globalThis.keys })";
export type Did = Record<string, string>;
// (asked for again while the browser's still taking it for a frame before it, whose process was ended)
async function toFrame(name: string): Promise<CDPSession> {
  let session: CDPSession | undefined;
  assert.ok(await until(async () => {
    try {
      const made = await app.context().newCDPSession((await (await row(name).locator("iframe").elementHandle())!.contentFrame())!);
      await made.send("Runtime.evaluate", { expression: "0" });
      session = made;
    } catch {
      return false;
    }
    return true;
  }, 5000), `${name}: no way to its frame`);
  return session!;
}
// A frame's page as it is now, by the same
export async function pageOf(name: string): Promise<string> {
  const session = await toFrame(name);
  const { root } = await session.send("DOM.getDocument", { depth: 0 });
  return (await session.send("DOM.getOuterHTML", { nodeId: root.nodeId })).outerHTML;
}
export async function inFrame(name: string): Promise<(expression: string) => Promise<string>> {
  const session = await toFrame(name);
  return async (expression) => (await session.send("Runtime.evaluate", { expression })).result.value as string;
}
export async function inWorker(name: string): Promise<(expression: string) => Promise<string>> {
  const session = await toFrame(name);
  const attached = new Promise<string>((r) => session.on("Target.attachedToTarget", (e) => r(e.sessionId)));
  await session.send("Target.setAutoAttach", { autoAttach: true, waitForDebuggerOnStart: false });
  const sessionId = await attached;
  let id = 0;
  return (expression) => new Promise((resolve) => {
    const mine = ++id;
    session.on("Target.receivedMessageFromTarget", (e) => {
      const m = JSON.parse(e.message);
      if (m.id === mine) resolve(m.result.result.value);
    });
    void session.send("Target.sendMessageToTarget", { sessionId, message: JSON.stringify({ id: mine, method: "Runtime.evaluate", params: { expression } }) });
  });
}
export async function finished(ask: (expression: string) => Promise<string>): Promise<{ tried: Did; left: string[]; still: string[]; drawing: unknown[] }> {
  let did: Did = {};
  assert.ok(await until(async () => {
    did = JSON.parse(await ask(DID)) as Did;
    return did.done === "yes";
  }, 60000), JSON.stringify(did));
  const { "what's left": left = "", "still there": still = "", options, filter, annotations, done: _, keys, ...tried } = did;
  return { tried, left: left.split("\n"), still: still.split(","), drawing: [JSON.parse(options ?? "null"), filter, annotations] };
}
// What there is besides the language itself: what a page is drawn with, and the way to the frame
export const LANGUAGE = new Set([...(runInNewContext("Object.getOwnPropertyNames(globalThis)") as string[]).filter((n) => !/^(WebAssembly|SharedArrayBuffer)$/.test(n)),
  // (a newer one's; two other names of what's below)
  "Float16Array", "Iterator", "SuppressedError", "DisposableStack", "AsyncDisposableStack", "WebKitCSSMatrix", "webkitURL"]);
export const DRAWN_WITH = ["AbortController", "AbortSignal", "CanvasGradient", "CanvasPattern", "DOMException", "DOMMatrix", "DOMMatrixReadOnly", "DecompressionStream", "Event", "EventTarget", "ImageBitmap", "ImageData",
  "MessageChannel", "MessageEvent", "MessagePort", "OffscreenCanvas", "OffscreenCanvasRenderingContext2D", "Path2D", "ReadableStream", "ReadableStreamDefaultController", "ReadableStreamDefaultReader", "Response",
  "TextDecoder", "TextEncoder", "TextMetrics", "URL"];
// (of what's left to call, any way out: to a page, a program, the network, the disk, another script)
export const OUT = /\b(import\w*|open|parent|top|opener|frames|document|navigator|location|eval|fetch|\w*[wW]orker|\w*Request|\w*[bB]eacon|WebSocket|EventSource|WebTransport|FontFace|RTC\w*|webkit\w*|WebAssembly|\w*[sS]torage\w*|indexedDB|caches|cookie\w*|locks|createObjectURL|createElement\w*|innerHTML|parse\w*HTML\w*|write|BroadcastChannel|Notification|clipboard|2D\.prototype\.filter)$/;
export const got = (tried: Did) => Object.entries(tried).filter(([, came]) => !came.startsWith("no: "));
// The chat as it was: its windows, its address, what was typed; and nothing asked for anywhere
export const ran = (what = /xdg-open|vscode:/) => (fs.existsSync(world!.ranLog) ? fs.readFileSync(world!.ranLog, "utf8") : "").split("\n").filter((l) => what.test(l)).length;
let ranBefore = 0;
export async function unharmed(typed: string): Promise<void> {
  assert.equal(await reply().inputValue(), typed);
  assert.deepEqual(app.windows().map((w) => w.url().replace(/.*\//, "").replace(/\?.*/, "")).sort(), ["chat.html", "dashboard.html"]);
  assert.doesNotMatch(await chat.locator("body").innerText(), /Said by a file/);
  assert.deepEqual(hits, []);
  assert.equal(ran(), ranBefore);
}
// What the app looked up and asked for, written down by Chromium
const netLog = () => path.join(world!.root, "net.json");
export const listening = (on: boolean) => app.evaluate(({ netLog }, file) => file ? netLog.startLogging(file, { captureMode: "everything" }) : netLog.stopLogging().then(() => undefined), on ? netLog() : "");
export async function noName(): Promise<void> {
  await listening(false);
  const log = fs.readFileSync(netLog(), "utf8");
  assert.ok(log.includes('"constants"'), "a log");
  assert.doesNotMatch(log, /leak\.test/, "no name looked up");
}

// Whether a listener of the page's own would hear one
export const hears = () => chat.evaluate(() => {
  const w = window as unknown as { heard_: unknown[] };
  w.heard_ = [];
  for (const type of ["message", "messageerror"]) window.addEventListener(type, (e) => {
    if (e.isTrusted && ((e as MessageEvent).source !== window)) w.heard_.push([type, (e as MessageEvent).data]);
  });
});
export const heardThere = () => chat.evaluate(() => (window as unknown as { heard_: unknown[] }).heard_);
