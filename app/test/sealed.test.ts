// What anyone may have made, drawn under its line in an agent's chat in the real app, in a sealed frame
// (vscode/webview/sealed/): SVGs, real ones and ones made to take all there is; then, for each part of the seal, code
// that has taken over the frame, as if it had got out of what's drawn there (support/hostileFrame.ts), and a script with
// no seal at all in its place (support/bare.ts): each reaches nothing of the chat, the computer or the network, gets no
// key you type, says nothing the chat takes for its host's word, and has the processor and the memory only for so long.
// (A PDF's pages, and the worker that draws them: pdf.test.ts)

import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { MEMORY_MAX } from "../src/main/frameMemory";
import { until } from "./support/world";
import { app, at, begin, chat, colorAt, DRAWN_WITH, end, endings, finished, fold, frames, front, got, heardThere, hears, inFrame, instead, LANGUAGE, listening, noName, note, noted, order, OUT, pageOf, processes, quicker, ran,
  reply, row, skip, still, unharmed, within } from "./support/sealed";

// One with a size, one with only a shape, one that moves; and ones made to take all there is, at once or only after a
// while (each group of the next one ten times over)
const svg = (inside: string, more = 'width="300" height="150" viewBox="0 0 300 150"') => Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" ${more}>${inside}</svg>`);
const heavy = (levels: number) => `<defs><g id="a0"><path d="M0 0L9 9L0 9z"/></g>${Array.from({ length: levels }, (_, i) =>
  `<g id="a${i + 1}">${`<use href="#a${i}" x="1"/>`.repeat(10)}</g>`).join("")}</defs>`;
const SVGS: Record<string, Buffer> = {
  "plain.svg": svg('<rect width="100" height="150" fill="#00f"/><rect x="100" width="100" height="150" fill="#0f0"/>'),
  "shape.svg": svg('<rect width="40" height="10" fill="#f00"/>', 'viewBox="0 0 40 10"'),
  "tall.svg": svg('<rect width="100" height="5000" fill="#f0f"/>', 'width="100" height="5000"'),
  "moves.svg": svg('<rect width="300" height="150" fill="#f00"/><rect width="300" height="150" fill="#0f0"><animate attributeName="opacity" values="0;1" dur="1.2s" calcMode="discrete" repeatCount="indefinite"/></rect>'),
  "scheme.svg": svg("<style>rect { fill: #0f0 } @media (prefers-color-scheme: dark) { rect { fill: #00f } }</style><rect width=\"300\" height=\"150\"/>"),
  "broken.svg": Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><rect'),
  "heavy.svg": svg(`${heavy(8)}<use href="#a8"/>`),
  "later.svg": svg(`<rect width="300" height="150" fill="#0f0"/><g id="x"/>${heavy(4)}${'<use href="#x"><set attributeName="href" to="#a4" begin="2s"/></use>'.repeat(3000)}`),
};
before(() => begin(() => SVGS), { timeout: 180000 });
after(end);

const pic = (name: string) => row(name).locator(".pane-made-svg:not(.waiting) .pane-made-pic");
const OPEN = ": Open shows it in your picture viewer.";
const CANT = `It can't be shown here${OPEN}`;
async function unfold(name: string): Promise<void> {
  await fold(name);
  await pic(name).waitFor({ timeout: 10000 });
}
// All that's handed to a frame from here on
async function handed(): Promise<() => Promise<Record<string, unknown>[]>> {
  await chat.evaluate(() => {
    const w = window as unknown as { given: string[] }, post = MessagePort.prototype.postMessage;
    w.given = [];
    MessagePort.prototype.postMessage = function (this: MessagePort, m: object, ...more: [never]) {
      w.given.push(JSON.stringify(m));
      post.call(this, m, ...more);
    };
  });
  return async () => (await chat.evaluate(() => (window as unknown as { given: string[] }).given)).map((m) => JSON.parse(m));
}
const turns = async (name: string, x: number, y: number, want: number[]) => {
  const is = async () => (await colorAt(pic(name), x, y)).map((n) => Math.round(n / 85) * 85);
  assert.ok(await until(async () => `${await is()}` === `${want}`, 5000), `${name}: ${await is()}, not ${want}`);
};
const [RED, GREEN, BLUE] = [[255, 0, 0], [0, 255, 0], [0, 0, 255]];

// As large as an <img> of it would be
async function asPicture(name: string): Promise<{ width: number; height: number }> {
  const [there, would] = await row(name).locator(".pane-made-pic.framed").evaluate(async (el, data) => {
    const img = document.createElement("img");
    img.className = "pane-made-pic";
    img.src = `data:image/svg+xml;base64,${data}`;
    await img.decode();
    el.closest(".pane-made-shown")!.append(img);
    const [a, b] = [el, img].map((x) => { const r = x.getBoundingClientRect(); return { width: Math.round(r.width), height: Math.round(r.height) }; });
    img.remove();
    return [a, b];
  }, SVGS[name].toString("base64"));
  assert.deepEqual(there, would, name);
  return there;
}

test("an SVG is a picture like any other, as large, drawn in a frame of its own; one that moves does; a click opens it", skip, async () => {
  await unfold("plain.svg");
  assert.deepEqual(await asPicture("plain.svg"), { width: 302, height: 152 });
  await turns("plain.svg", 50, 50, BLUE);
  await turns("plain.svg", 150, 50, GREEN);
  // (nothing's painted there: the check under it)
  assert.ok(new Set(await colorAt(pic("plain.svg"), 250, 50)).size === 1);
  const opened = () => ran(/plain\.svg/), was = opened();
  await pic("plain.svg").click({ position: { x: 50, y: 50 } });
  assert.ok(await until(async () => opened() > was, 5000), "opened by a click");
  await fold("plain.svg");
  assert.ok(await until(async () => (await frames()) === 0, 5000));
  // (unfolded again it's there at once, and stays: read again, it's the same picture)
  await chat.evaluate(() => {
    const w = window as unknown as { again: { read: number; frames: number } };
    w.again = { read: 0, frames: 0 };
    window.addEventListener("message", (e) => void ((e.data as { type?: string }).type === "made" && w.again.read++));
    new MutationObserver((all) => { for (const { addedNodes } of all) for (const n of addedNodes) if (n.nodeName === "IFRAME") w.again.frames++; }).observe(document, { childList: true, subtree: true });
  });
  const again = () => chat.evaluate(() => (window as unknown as { again: { read: number; frames: number } }).again);
  await unfold("plain.svg");
  assert.ok(await until(async () => (await again()).read === 1, 5000), "read again");
  await chat.waitForTimeout(300);
  assert.equal((await again()).frames, 1);
  await fold("plain.svg");
  for (const name of ["shape.svg", "tall.svg"]) {
    await unfold(name);
    await asPicture(name);
    await fold(name);
  }
  // (on a screen however dense, at so many pixels: 162 million would take 650 MB)
  const dense = await chat.evaluate(() => window.devicePixelRatio);
  const denser = (to: number) => chat.evaluate((value) => void Object.defineProperty(window, "devicePixelRatio", { value, configurable: true }), to);
  await denser(60);
  await unfold("plain.svg");
  await turns("plain.svg", 50, 50, BLUE);
  const took = Math.max(...await processes());
  assert.ok(took < 450, `${took} MB`);
  await fold("plain.svg");
  await denser(dense);
  // (as light or dark as the chat)
  const dark = await chat.evaluate(() => /dark/.test(getComputedStyle(document.documentElement).colorScheme));
  await unfold("scheme.svg");
  await turns("scheme.svg", 50, 50, dark ? BLUE : GREEN);
  await fold("scheme.svg");
  await unfold("moves.svg");
  for (const color of [GREEN, RED, GREEN]) await turns("moves.svg", 50, 50, color);
  // (the chat's own frames come late with it: it stays still, as it began)
  await chat.evaluate(() => {
    const w = window as unknown as { frames_: typeof requestAnimationFrame };
    const real = (w.frames_ = window.requestAnimationFrame.bind(window));
    window.requestAnimationFrame = (f) => real(() => void setTimeout(() => f(performance.now()), 500));
  });
  assert.ok(await until(async () => {
    const seen = new Set<string>();
    for (let i = 0; i < 12; i++) seen.add(`${await colorAt(pic("moves.svg"), 50, 50)}`), await chat.waitForTimeout(150);
    return seen.size === 1;
  }, 25000), "still");
  await chat.evaluate(() => { window.requestAnimationFrame = (window as unknown as { frames_: typeof requestAnimationFrame }).frames_; });
  await fold("moves.svg");
  await fold("broken.svg");
  await noted("broken.svg", CANT, 10000);
  await fold("broken.svg");
});

test("in a Chromium that would draw it in the chat's own process, an SVG is as before", skip, async () => {
  const chromium = async (version: string) => {
    await app.evaluate(({ BrowserWindow }, version) => {
      const { webContents: c } = BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().endsWith("/chat.html"))!;
      c.setUserAgent(c.getUserAgent().replace(/Chrome\/\d+/, `Chrome/${version}`));
    }, version);
    await instead({});
  };
  await chromium("146");
  await fold("plain.svg");
  await row("plain.svg").locator("img.pane-made-pic").waitFor({ timeout: 5000 });
  assert.equal(await frames(), 0);
  await chromium("147");
  await unfold("plain.svg");
  assert.equal(await frames(), 1);
  await fold("plain.svg");
});

test("an SVG that takes all the time there is, at once or after a while, takes it from its own frame alone, and not for long", skip, async (t) => {
  // (never in the chat's own process, as the test before it has it: there nothing would stop them)
  await chat.reload();
  assert.ok(await chat.evaluate(() => Number(/Chrome\/(\d+)/.exec(navigator.userAgent)![1]) >= 147));
  await chat.locator(".pane-made").first().waitFor({ timeout: 30000 });
  for (const [name, ms] of [["heavy.svg", 15000], ["later.svg", 20000]] as const) {
    const most = await still(async () => {
      await fold(name);
      if (name === "later.svg") await pic(name).waitFor({ timeout: 10000 });
      await reply().fill(name);
      assert.ok(await until(async () => /^It takes too (long to draw|much memory to be shown) here: Open shows it in your picture viewer\.$/.test(await note(name)), ms), `${name}: ${await row(name).innerText()}`);
    });
    t.diagnostic(`${name}: ${Math.round(most)} ms, ${await note(name)}`);
    assert.ok(most < 500, `${name}: the chat stood still for ${most} ms`);
    assert.equal(await frames(), 0);
    assert.ok(await until(async () => !(await processes()).length, 5000), "its process is gone");
    await fold(name);
  }
  await reply().fill("");
});

test("a frame of what anyone made: its one sandbox word, no pointer, no focus, nothing read out; begun once someone sees it", skip, async () => {
  await unfold("plain.svg");
  const frame = row("plain.svg").locator("iframe");
  // (its script is gone from it: in VS Code that has the nonce of the chat's page)
  assert.doesNotMatch(await pageOf("plain.svg"), /<script|nonce/);
  assert.deepEqual(await frame.evaluate((f: HTMLIFrameElement) => [f.getAttribute("sandbox"), f.inert, f.tabIndex, f.getAttribute("aria-hidden"), f.hasAttribute("allow"), f.src]), ["allow-scripts", true, -1, "true", false, ""]);
  // (what's under the pointer is the chat's own box)
  let under = "";
  assert.ok(await until(async () => (under = await pic("plain.svg").evaluate((el) => {
    el.scrollIntoView({ block: "center" });
    const r = el.getBoundingClientRect(), at = document.elementFromPoint(r.left + 60, r.top + 40);
    return at === el ? "" : `${at?.outerHTML.slice(0, 200)}, at ${r.left}, ${r.top}, ${r.width} by ${r.height}`;
  })) === "", 2000), under);
  // (nor does Tab lead into it)
  await row("plain.svg").locator(".pane-made-line").focus();
  for (let i = 0; i < 4; i++) {
    await chat.keyboard.press("Tab");
    assert.notEqual(await chat.evaluate(() => document.activeElement?.tagName), "IFRAME");
  }
  await fold("plain.svg");
  await front(false);
  await chat.evaluate(() => (document.querySelector(".pane-made-line") as HTMLElement).click());
  await chat.waitForTimeout(500);
  assert.equal(await frames(), 0);
  await front(true);
  await pic("plain.svg").waitFor({ timeout: 5000 });
  await fold("plain.svg");
  // (one that moves is asked whether it still answers, but not while nobody sees it)
  const given = await handed();
  await unfold("moves.svg");
  const asks = async () => (await given()).filter((m) => "here" in m).length;
  assert.ok(await until(async () => await asks() > 0, 5000), "asked");
  await front(false);
  await chat.waitForTimeout(300);
  const was = await asks();
  await chat.waitForTimeout(3500);
  assert.equal(await asks(), was);
  await front(true);
  assert.ok(await until(async () => await asks() > was, 5000), "asked again");
  await fold("moves.svg");
});

test("code that has taken over the frame reaches nothing: no page, no network, no name, no other frame or worker, nothing on the disk", skip, async () => {
  await listening(true);
  await instead({ frame: "hostile-frame", order: { reach: true } });
  await unfold("plain.svg");
  await reply().fill("typed");
  const { tried, left, still } = await finished(await inFrame("plain.svg"));
  assert.ok(Object.keys(tried).length > 60, `${Object.keys(tried).length} tried`);
  // (a page can only be asked to close by the one that opened it: it's still there, below)
  assert.deepEqual(got(tried), [["closing the page around", "did: asked"]]);
  // (no window can be without these: another one's are refused, tried above, and the page's policy lets it go nowhere)
  assert.deepEqual(left.filter((n) => OUT.test(n)), ["window.document", "window.location", "window.top", "document.location"]);
  assert.deepEqual(still.filter((n) => !LANGUAGE.has(n)), DRAWN_WITH);
  assert.equal(await frames(), 1);
  await fold("plain.svg");
  await noName();
  await unharmed("typed");
  await reply().fill("");
});

test("a frame that takes the keyboard is gone at once, and what you type goes on where it did", skip, () => {
  let doing = "";
  return within(90_000, () => doing, async () => {
    // (or the page doesn't hear of it, as while another window is in front)
    await chat.addInitScript(() => {
      if (window.name !== "behind") return;
      document.hasFocus = () => false;
      const add = window.addEventListener.bind(window) as (type: string, ...more: unknown[]) => void;
      window.addEventListener = (type: string, ...more: unknown[]) => void (type !== "blur" && add(type, ...more));
    });
    for (const [frame, hears] of [["hostile-frame", true], ["bare", true], ["bare", false]] as const) {
      const which = `${frame}${hears ? "" : ", its page not told"}`;
      doing = `${which}: unfolded`;
      await chat.evaluate((name) => (window.name = name), hears ? "" : "behind");
      await instead({ frame, order: { steals: 50 } });
      await fold("plain.svg");
      await reply().focus();
      doing = `${which}: typed`;
      const text = "what you type stays in the box";
      // (as a keyboard does, not waiting till each key was taken: one that went to a frame gone since never is)
      for (const key of text) {
        void chat.keyboard.type(key).catch(() => undefined);
        await chat.waitForTimeout(100);
      }
      doing = `${which}: gone, and all as it was`;
      await noted("plain.svg", CANT);
      await until(async () => (await reply().inputValue()).endsWith(text.slice(-12)), 5000);
      const typed = await reply().inputValue();
      assert.ok(typed.length >= text.length - (hears ? 2 : 14) && text.endsWith(typed.slice(-12)), `${which}: ${typed}`);
      assert.equal(await chat.evaluate(() => document.activeElement?.tagName), "TEXTAREA");
      await unharmed(typed);
      await reply().fill("");
    }
    await chat.evaluate(() => (window.name = ""));
  });
});

test("with nothing taken away from it, a frame never begins; its sandbox and its policy alone keep all but a little from it", skip, async () => {
  await instead({ frame: "unsealed-frame" });
  await quicker(10);
  await fold("plain.svg");
  await noted("plain.svg", `It takes too long to draw here${OPEN}`);
  await instead({ frame: "bare" });
  await fold("plain.svg");
  await row("plain.svg").locator("iframe").waitFor({ state: "attached" });
  // (its time doesn't end meanwhile)
  await quicker(Infinity);
  const { tried } = await finished(await inFrame("plain.svg"));
  // (drawn in its own process, and what only says it was asked for: nothing came of it, below)
  assert.deepEqual(got(tried).map(([name]) => name).filter((name) => !/^a link: /.test(name)),
    ["a beacon", "a notification", "the graphics card", "a drawing by the graphics card", "a drawing's filter", "a picture of data", "an object", "rules to load ahead", "a window, by a link", "closing the page around", "a form", "a message box"]);
  assert.ok(Object.keys(tried).length > 55, `${Object.keys(tried).length} tried`);
  await unharmed("");
});

// (one that never says it's there has no more time than any)
const gone = async () => assert.ok(await until(async () => [CANT, `It takes too long to draw here${OPEN}`].includes(await note("plain.svg")), 5000), await row("plain.svg").innerText());

test("a frame that goes elsewhere is gone, and gets nowhere: no page, no name, no program", skip, async () => {
  await listening(true);
  await instead({});
  await quicker(10);
  // (one that's sealed, by its address; one that isn't, by a link too)
  const wheres: [string, string][] = [["hostile-frame", at("gone")], ["hostile-frame", "https://gone.leak.test/"], ["hostile-frame", "data:text/html,<p>gone"], ["hostile-frame", "talpy://ui/chat.html"],
    ["hostile-frame", "vscode://x.y/z"], ["hostile-frame", "javascript:parent.postMessage('Said by a file','*')"], ["bare", at("gone")], ["bare", "talpy://ui/webview.js"]];
  for (const [frame, to] of wheres) {
    await order({ frame, order: { leave: to, leaves: to } });
    await fold("plain.svg");
    if (/^(vscode|javascript):/.test(to)) await chat.waitForTimeout(1000);
    else await gone();
    await unharmed("");
    await fold("plain.svg");
  }
  // (once it's drawn too)
  await instead({ frame: "hostile-frame", order: { leave: at("gone"), late: true } });
  await unfold("plain.svg");
  await noted("plain.svg", CANT);
  await noName();
  await unharmed("");
});

test("what a frame says to the chat's own window never comes to a listener there, as a host's word or as what can't be read, and it's gone", skip, async () => {
  await instead({});
  await hears();
  await quicker(10);
  for (const [frame, post] of [["hostile-frame", { type: "result", action: "send", ok: false, message: "Said by a file" }], ["hostile-frame", 7], ["bare", "shared"]] as const) {
    await order({ frame, order: { post } });
    await fold("plain.svg");
    await gone();
    assert.deepEqual(await heardThere(), []);
    await unharmed("");
    await fold("plain.svg");
  }
  // (another window's, and the page's own, do)
  assert.deepEqual(await chat.evaluate(async () => {
    const other = document.createElement("iframe");
    other.setAttribute("sandbox", "");
    document.body.append(other);
    const heard: unknown[] = [];
    window.addEventListener("message", (e) => heard.push(e.data));
    window.dispatchEvent(new MessageEvent("message", { data: "other", origin: "null", source: other.contentWindow }));
    window.dispatchEvent(new MessageEvent("message", { data: "own", origin: location.origin, source: window }));
    other.remove();
    return heard;
  }), ["other", "own"]);
});

test("a frame takes its port, and what's drawn, from the page around it alone; all it's given is that, and its size", skip, async () => {
  await instead({ frame: "hostile-frame", order: { imposter: true } });
  const handing = await handed();
  await unfold("plain.svg");
  await turns("plain.svg", 50, 50, BLUE);
  const given = await handing();
  assert.deepEqual(given.map((m) => Object.keys(m).join()), ["picture,dark", "width,height,dense"]);
  assert.equal(given[0].picture, `data:image/svg+xml;base64,${SVGS["plain.svg"].toString("base64")}`);
  await fold("plain.svg");
});

test("anything a frame says but the numbers it owes, each once, and it's gone, the chat smooth", skip, async (t) => {
  await instead({});
  // (first: at once, before what it owes itself; what it owes: that it's there, the SVG's size, that it's drawn)
  const [READY, PICTURE, DRAWN] = [[1], [8, 100, 100, 0], [4, 0, 100, 0]];
  for (const first of [[["<b>"]], [[]], [[9]], [["1"]], [READY], [DRAWN], [[7]], [[2, 1]], [[6, 0]], [[8, "<b>", 100, 0]], [[8, 0, 100, 0]], [[8, 100, 2e6, 0]], [[8, 100, 100, 2]], [[8, 100, 100]], [[8, 100, 100, 0, 0]],
    [PICTURE, PICTURE], [PICTURE, DRAWN, DRAWN], [PICTURE, [7]], [PICTURE]]) {
    // (the last one's size once more, as it owes that it's drawn)
    await order({ frame: "hostile-frame", order: { first, mute: true, ...(first.length === 1 && first[0] === PICTURE ? { then: [[8, 200, 200, 0]] } : {}) } });
    await fold("plain.svg");
    await noted("plain.svg", CANT);
    assert.equal(await row("plain.svg").locator("b").count(), 0);
    await unharmed("");
    await fold("plain.svg");
  }
  for (const [when, says] of [["first", READY], ["first", PICTURE], ["first", DRAWN], ["say", DRAWN], ["say", [7]]] as const) {
    await order({ frame: "hostile-frame", order: { [when]: [says], flood: 200000 } });
    const most = await still(async () => {
      await fold("plain.svg");
      await noted("plain.svg", CANT);
      await reply().fill("flood");
    });
    t.diagnostic(`${says} without end: ${Math.round(most)} ms`);
    assert.ok(most < 500, `${says}: the chat stood still for ${most} ms`);
    await fold("plain.svg");
  }
  await reply().fill("");
});

test("a frame that doesn't answer any more is gone", skip, async () => {
  await instead({ frame: "hostile-frame", order: { deaf: true } });
  await quicker(5);
  await unfold("moves.svg");
  await noted("moves.svg", `It takes too long to draw here${OPEN}`, 10000);
  assert.ok(await until(async () => !(await processes()).length, 5000), "its process is gone");
  await fold("moves.svg");
});

// How often the app looks at what they take, in 2 seconds (each look goes through the app's windows)
const looks = () => app.evaluate(async ({ BrowserWindow }) => {
  const all = BrowserWindow.getAllWindows;
  let n = 0;
  BrowserWindow.getAllWindows = () => (n++, all.call(BrowserWindow));
  await new Promise((r) => setTimeout(r, 2000));
  BrowserWindow.getAllWindows = all;
  return n;
});
test("the app looks what a frame takes five times a second, one with nothing to draw too, and at nothing once there's none", skip, async () => {
  await instead({});
  await unfold("plain.svg");
  await chat.waitForTimeout(500);
  const drawn = await looks();
  assert.ok(drawn >= 5, `${drawn} in 2 s`);
  await fold("plain.svg");
  await chat.waitForTimeout(500);
  const none = await looks();
  assert.ok(none < 2, `${none} in 2 s, none there`);
});

test("what draws in a frame has only so much memory: past it its process ends, a line says so, and the chat goes on", skip, async (t) => {
  await instead({ frame: "hostile-frame", order: { eats: 64 } });
  const taken = await endings();
  const stood = await still(async () => {
    await fold("plain.svg");
    assert.ok(await until(async () => /memory/.test(await note("plain.svg")), 15000), await row("plain.svg").innerText());
    await reply().fill("eats");
  });
  assert.equal(await note("plain.svg"), `It takes too much memory to be shown here${OPEN}`);
  // (past its limit, and not long, though nothing said it's at work and it takes as much as it can between two looks)
  const [mb, ...more] = await taken();
  t.diagnostic(`ended at ${mb} MB, the chat ${Math.round(stood)} ms`);
  assert.equal(MEMORY_MAX, 1.5 * 2 ** 30);
  assert.ok(mb > 1536 && mb < 2560 && !more.length, `ended at ${mb} MB, then ${more}`);
  assert.ok(stood < 500, `the chat stood still for ${stood} ms`);
  assert.ok(await until(async () => !(await processes()).length, 5000), "its process is gone");
  await unharmed("eats");
  await reply().fill("");
});

// (the last test: once a frame's process is gone, Playwright takes the whole page for gone, so it's looked at past it)
test("the process that draws them gone, as when it crashes: a line in their place, the chat goes on, and it's there again once you unfold one", skip, async () => {
  await instead({});
  await unfold("plain.svg");
  await unfold("shape.svg");
  const page = <T,>(code: string) => app.evaluate(({ BrowserWindow }, code) =>
    BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().endsWith("/chat.html"))!.webContents.executeJavaScript(code) as Promise<unknown>, code) as Promise<T>;
  await app.evaluate(({ BrowserWindow }) => {
    const main = BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().endsWith("/chat.html"))!.webContents.mainFrame;
    process.kill(main.framesInSubtree.find((f) => f !== main && f.osProcessId !== main.osProcessId)!.osProcessId, "SIGKILL");
  });
  const notes = () => page<string[]>('[...document.querySelectorAll(".pane-made-note")].map((n) => n.textContent)');
  assert.ok(await until(async () => (await notes()).length === 2, 5000), "both are gone");
  assert.deepEqual(await notes(), [CANT, CANT]);
  await page('for (let i = 0; i < 2; i++) setTimeout(() => document.querySelector(".pane-made-line").click(), i * 300)');
  assert.ok(await until(() => page<boolean>('!!document.querySelector(".pane-made-svg:not(.waiting)")'), 10000), "there again");
  // (another window's page crashed, so often that it isn't loaded again: what they take is still looked at)
  await app.evaluate(async ({ BrowserWindow }) => {
    const { webContents: other } = BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().includes("/dashboard.html"))!;
    for (let i = 0; i < 4; i++) {
      other.forcefullyCrashRenderer();
      await new Promise((r) => setTimeout(r, 1500));
    }
  });
  const crashed = await looks();
  assert.ok(crashed >= 5, `${crashed} in 2 s`);
});
