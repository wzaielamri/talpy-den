// A PDF's pages under its line in an agent's chat in the real app, drawn by pdf.js in a worker of a sealed frame
// (vscode/webview/sealed/; the frame's own seal: sealed.test.ts): real PDFs, made here; then, for each part of the seal,
// a stand-in for pdf.js that does its worst in the worker (support/hostilePdf.ts), and what one could that got out into
// the frame around it: it reaches nothing, says nothing but the numbers it owes, and has the processor and the memory
// only for so long, and only while there's something to draw that someone looks at.

import assert from "node:assert/strict";
import * as fs from "node:fs";
import { deflateSync } from "node:zlib";
import { after, before, test } from "node:test";
import { until } from "./support/world";
import { app, begin, chat, colorAt, DRAWN_WITH, end, endings, finished, fold, frames, front, got, inFrame, instead, inWorker, LANGUAGE, lines, listening, noName, note, noted, order, OUT, processes, quicker, reply, row, skip,
  still, unharmed } from "./support/sealed";

// A PDF of these objects (numbered from 1, the first its catalog)
function pdf(objects: readonly string[], trailer = ""): Buffer {
  let text = "%PDF-1.7\n";
  const at = objects.map((o, i) => {
    const from = text.length;
    text += `${i + 1} 0 obj\n${o}\nendobj\n`;
    return from;
  });
  const xref = text.length;
  text += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${at.map((n) => `${String(n).padStart(10, "0")} 00000 n \n`).join("")}`;
  return Buffer.from(`${text}trailer\n<</Size ${objects.length + 1}/Root 1 0 R${trailer}>>\nstartxref\n${xref}\n%%EOF\n`, "latin1");
}
// count pages of a size, each all of a color of its own: red as its number, blue half; more: the catalog's
const pages = (count: number, [w, h] = [200, 200], more = "", rest: readonly string[] = [], page = "") => {
  const first = 3 + rest.length;
  return pdf([`<</Type/Catalog/Pages 2 0 R${more}>>`, `<</Type/Pages/Count ${count}/Kids[${Array.from({ length: count }, (_, i) => `${first + 2 * i} 0 R`).join(" ")}]>>`, ...rest,
    ...Array.from({ length: count }, (_, i) => {
      const draw = `${((i % 100) / 100).toFixed(2)} 1 0.5 rg 0 0 ${w} ${h} re f`;
      return [`<</Type/Page/Parent 2 0 R/MediaBox[0 0 ${w} ${h}]/Contents ${first + 2 * i + 1} 0 R${page}>>`, `<</Length ${draw.length}>>stream\n${draw}\nendstream`];
    }).flat()]);
};
const action = (what: string) => `<</S/${what}>>`;
// (a picture of 64 million pixels in a few hundred bytes)
const large = deflateSync(deflateSync(Buffer.alloc(192_000_000))).toString("latin1");
const picture = `<</Type/XObject/Subtype/Image/Width 8000/Height 8000/BitsPerComponent 8/ColorSpace/DeviceRGB/Filter[/FlateDecode/FlateDecode]/Length ${large.length}>>stream\n${large}\nendstream`;
const eight = (of: (n: number) => string) => Array.from({ length: 8 }, (_, n) => of(n)).join(" ");
const stream = (text: string) => `<</Length ${text.length}>>stream\n${text}\nendstream`;
const FILES: Record<string, Buffer> = {
  "pages.pdf": pages(3),
  "many.pdf": pages(2000, [200, 100]),
  "huge.pdf": pages(1, [14400, 14400]),
  "lengthy.pdf": pages(2, [200, 2000]),
  "broken.pdf": pages(3).subarray(0, 200),
  // (a script run as it opens, an address opened as it does and as its page shows, a file in it, a link and a form's field over all of it)
  "busy.pdf": pages(1, [200, 200], "/OpenAction 3 0 R/AA<</WC 4 0 R>>/Names<</JavaScript<</Names[(a) 3 0 R]>>/EmbeddedFiles<</Names[(x.txt) 5 0 R]>>>>/AcroForm<</Fields[7 0 R]>>", [
    `<</S/JavaScript/JS(app.alert\\("x"\\); app.launchURL\\("https://example.com/"\\);)>>`, "<</S/URI/URI(https://example.com/)>>", "<</Type/Filespec/F(x.txt)/EF<</F 6 0 R>>>>",
    "<</Type/EmbeddedFile/Length 1>>stream\nx\nendstream", "<</Type/Annot/Subtype/Widget/FT/Tx/T(a)/V(typed)/Rect[0 0 200 100]>>"],
    `/AA<</O ${action("Launch/F(/usr/bin/true)")}>>/Annots[7 0 R<</Type/Annot/Subtype/Link/Rect[0 0 200 200]/A 4 0 R>>]`),
  // (its second page of eight such pictures)
  "pictures.pdf": pdf(["<</Type/Catalog/Pages 2 0 R>>", "<</Type/Pages/Count 3/Kids[3 0 R 4 0 R 5 0 R]>>",
    ...["6 0 R", `7 0 R/Resources<</XObject<<${eight((n) => `/P${n} ${8 + n} 0 R`)}>>>>`, "6 0 R"].map((of) => `<</Type/Page/Parent 2 0 R/MediaBox[0 0 200 200]/Contents ${of}>>`),
    stream("0 1 0 rg 0 0 200 200 re f"), stream(eight((n) => `/P${n} Do`)), ...Array.from({ length: 8 }, () => picture)]),
  // (asked for a password: any encryption that can't be read without one)
  "locked.pdf": pdf(["<</Type/Catalog/Pages 2 0 R>>", "<</Type/Pages/Count 0/Kids[]>>", `<</Filter/Standard/V 1/R 2/O<${"ab".repeat(32)}>/U<${"cd".repeat(32)}>/P -4>>`],
                    `/Encrypt 3 0 R/ID[<${"01".repeat(16)}><${"01".repeat(16)}>]`),
};

// What the worker's stand-in does, one PDF each
const hostile = (all: Record<string, object>) => Object.fromEntries(Object.entries(all).map(([name, o]) => [name, Buffer.from(`%PDF-1.7\n${JSON.stringify({ ...o, ...lines() })}`)]));
const HOSTILE = {
  "reaches.pdf": { reach: true },
  "green.pdf": { pages: 3 },
  "hangs-open.pdf": { hang: "open" },
  "hangs-draw.pdf": { hang: "draw", pages: 3 },
  "hangs-after.pdf": { hang: "after" },
  "drips.pdf": { drip: 100, pages: 100 },
  "strips.pdf": { slowly: 150, pages: 100 },
  "eats.pdf": { hang: "open", eat: 64 },
};
// (and what its frame hands on of that, between that it's there and that it can't be shown)
const SAYS: Record<string, [order: object, ...came: number[][]]> = {
  "says-text.pdf": [{ say: [[[2, "<img src=x onerror=alert(1)>"]]] }],
  "says-host.pdf": [{ say: [[{ type: "result", action: "send", ok: false, message: "Said by a file" }]] }],
  "says-size.pdf": [{ say: [[[3, 0, 100, 100]]] }],
  "says-count.pdf": [{ say: [[[2, 3]], [[2, 3]]] }, [2, 3]],
  "says-twice.pdf": [{ say: [[[2, 3]], [[3, 0, 100, 100]], [[3, 0, 100, 100]]] }, [2, 3], [3, 0, 100, 100]],
  "says-beyond.pdf": [{ say: [[[2, 3]], [[3, 3, 100, 100]]] }, [2, 3]],
  "says-drawn.pdf": [{ say: [[[4, 0, 100, 0], 10]] }],
  "says-picture.pdf": [{ say: [[[2, 1], 4000]] }],
  "says-large.pdf": [{ large: 2 }, [2, 1], [3, 0, 100, 100]],
  "says-tall.pdf": [{ tall: 20000 }, [2, 1], [3, 0, 100, 100]],
  "says-again.pdf": [{ again: 5 }, [2, 1], [3, 0, 100, 100]],
  "says-stopped.pdf": [{ say: [[[6, 0]]] }],
  "says-much.pdf": [{ flood: 200000 }],
  "says-long.pdf": [{ big: 64 << 20 }],
};

before(() => begin(() => FILES, () => hostile(HOSTILE), ...[0, 7].map((from) => () => hostile(Object.fromEntries(Object.entries(SAYS).slice(from, from + 7).map(([name, [order]]) => [name, order]))))), { timeout: 180000 });
after(end);

const box = (name: string) => row(name).locator(".pane-made-pdf:not(.waiting)");
const CANT = "It can't be shown here: Open shows it in your PDF viewer.";
const LACKS = "Some of it can't be shown here: Open shows it in your PDF viewer.";
// unfolded: what it came to, its pages there or what's said in their place
async function unfold(name: string, ms = 30000): Promise<string> {
  await fold(name);
  assert.ok(await until(async () => (await box(name).count()) > 0 || !["Reading it…", ""].includes(await note(name)), ms), `${name}: ${await row(name).innerText()}`);
  return note(name);
}
const near = (a: number[], b: number[]) => a.every((n, i) => Math.abs(n - b[i]) <= 4);
const shows = async (name: string, page: number, y = 40) => {
  const want = [page * 2.55, 255, 127.5];
  assert.ok(await until(async () => near(await colorAt(box(name), 60, y), want), 15000), `page ${page} of ${name}: ${await colorAt(box(name), 60, y)}, not ${want}`);
};
const GREEN = [0, 255, 0];   // (a page of the stand-in's)
const working = async (n: number, ms: number, what: string) => assert.ok(await until(async () => chat.workers().length === n, ms), `${what}: ${chat.workers().length} workers, not ${n}`);

test("a PDF's pages show under its line, and further ones as they're scrolled to; folded, its frame is gone", skip, async () => {
  assert.equal(await unfold("pages.pdf"), "");
  assert.equal(await box("pages.pdf").getAttribute("aria-label"), "pages.pdf, 3 pages");
  await shows("pages.pdf", 0);
  // (seen as a file's page whatever it draws, a question like the chat's own, say: in a box with an edge, the ground around it)
  const { edge, chat: behind } = await box("pages.pdf").evaluate((el) => ({ edge: getComputedStyle(el).borderWidth, chat: getComputedStyle(document.body).backgroundColor }));
  assert.equal(edge, "1px");
  for (const [x, y] of [[4, 40], [60, 4]]) {
    const ground = await colorAt(box("pages.pdf"), x, y);
    assert.ok(!near(ground, [0, 255, 127.5]) && !near(ground, behind.match(/\d+/g)!.map(Number)), `${ground} at ${x}, ${y}, the chat ${behind}`);
  }
  const last = await box("pages.pdf").evaluate((el) => (el.scrollTop = el.scrollHeight, el.scrollTop));
  assert.ok(last > 1000, `${last}`);
  await shows("pages.pdf", 2);
  await box("pages.pdf").evaluate((el) => (el.scrollTop = 0));
  // (the wheel over a page scrolls them: the frame takes no pointer)
  await box("pages.pdf").hover();
  await chat.mouse.wheel(0, 300);
  assert.ok(await until(() => box("pages.pdf").evaluate((el) => el.scrollTop > 0), 5000), "scrolled by the wheel");
  await row("pages.pdf").getByRole("button", { name: "Open" }).waitFor({ state: "attached" });
  await fold("pages.pdf");
  assert.ok(await until(async () => (await frames()) === 0, 5000));
  // (its path in the reply unfolds it too)
  await chat.locator(".pane-claude code", { hasText: "out/pages.pdf" }).click();
  await shows("pages.pdf", 0);
  await fold("pages.pdf");
});

test("2,000 pages: the first hundred; one huge page; a script, an address to open, a link, a field and a file in it do nothing; one it can't read says how to see it", skip, async () => {
  assert.equal(await unfold("many.pdf"), "Its first 100 of 2,000 pages: Open shows it in your PDF viewer.");
  await box("many.pdf").evaluate((el) => (el.scrollTop = el.scrollHeight));
  await shows("many.pdf", 99, 200);
  await fold("many.pdf");
  assert.equal(await unfold("huge.pdf"), "");
  await shows("huge.pdf", 0);
  await fold("huge.pdf");
  assert.equal(await unfold("busy.pdf"), "");
  await shows("busy.pdf", 0);
  await box("busy.pdf").click({ position: { x: 60, y: 60 } });
  await fold("busy.pdf");
  assert.equal(await unfold("broken.pdf"), CANT);
  assert.equal(await unfold("locked.pdf"), "It has a password: Open shows it in your PDF viewer.");
  assert.equal(await frames(), 0);
  assert.equal(app.windows().length, 2);
});

test("a PDF's bytes that don't add up, or are more than one may have, are never drawn", skip, async () => {
  const change = (more: Record<string, unknown>) => chat.evaluate((more) => {
    const w = window as unknown as { real?: () => { type?: unknown; ok?: unknown } | null }, of = MessageEvent.prototype;
    const real = (w.real ??= Object.getOwnPropertyDescriptor(of, "data")!.get as never)!;
    Object.defineProperty(of, "data", { configurable: true, get() {
      const m = real.call(this);
      return m?.type === "made" && m.ok ? { ...m, ...more } : m;
    } });
  }, more);
  // (the whole of it said to be shorter, longer than any, not a number; a part that isn't the next one, or no bytes)
  for (const more of [{ size: 1 }, { size: (50 << 20) + 1 }, { size: 828.5 }, { size: "828" }, { size: 0 }, { at: 1 }, { data: 7 }, { data: "<b>" }]) {
    await change(more);
    assert.equal(await unfold("pages.pdf"), CANT, JSON.stringify(more));
    assert.equal(await frames(), 0);
    await fold("pages.pdf");
  }
  await change({});
  assert.equal(await unfold("pages.pdf"), "");
  await fold("pages.pdf");
});

test("a page has only so many pixels, however large it's shown, and so many of pictures; in a Chromium that would draw one in the chat's own process, its line says so", skip, async () => {
  // (a page so long, on a screen so fine: 40 million of them as wide as it's shown)
  await chat.evaluate(() => Object.defineProperty(window, "devicePixelRatio", { value: 3 }));
  assert.equal(await unfold("lengthy.pdf"), "");
  await shows("lengthy.pdf", 0);
  await fold("lengthy.pdf");
  // (nor may its pictures take any amount: such a page is let be, long before its time is up)
  await unfold("pictures.pdf");
  await noted("pictures.pdf", LACKS, 15000);
  await box("pictures.pdf").evaluate((el) => (el.scrollTop = el.scrollHeight));
  assert.ok(await until(async () => near(await colorAt(box("pictures.pdf"), 60, 350), GREEN), 10000), "the page after it");
  await fold("pictures.pdf");
  const chromium = async (version: string) => {
    await app.evaluate(({ BrowserWindow }, version) => {
      const { webContents: c } = BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().endsWith("/chat.html"))!;
      c.setUserAgent(c.getUserAgent().replace(/Chrome\/\d+/, `Chrome/${version}`));
    }, version);
    await instead({});
  };
  await chromium("146");
  assert.equal(await unfold("pages.pdf"), CANT);
  assert.equal(await frames(), 0);
  await chromium("147");
  assert.equal(await unfold("pages.pdf"), "");
  await fold("pages.pdf");
});

test("what draws a PDF is there only while there's something to draw: it ends a moment after, and comes back as you scroll on", skip, async () => {
  await unfold("many.pdf");
  await working(0, 6000, "drawn");
  await shows("many.pdf", 0);
  await box("many.pdf").evaluate((el) => (el.scrollTop = el.scrollHeight));
  await working(1, 5000, "scrolled on");
  await shows("many.pdf", 99, 200);
  await working(0, 6000, "drawn again");
  // (all of it still there, and nothing asked for where it is)
  await shows("many.pdf", 99, 200);
  assert.equal(await note("many.pdf"), "Its first 100 of 2,000 pages: Open shows it in your PDF viewer.");
  await fold("many.pdf");
});

test("code a PDF gets to run, in its worker, reaches nothing: no page, no network, no name, no other worker, nothing on the disk", skip, async () => {
  await listening(true);
  await instead({ worker: "hostile-worker" });
  await fold("reaches.pdf");
  await working(1, 10000, "its worker");
  const { tried, left, still, drawing } = await finished(await inWorker("reaches.pdf"));
  assert.ok(Object.keys(tried).length > 25, `${Object.keys(tried).length} tried`);
  assert.deepEqual(got(tried), []);
  assert.deepEqual(left.filter((n) => OUT.test(n)), []);
  assert.deepEqual(still.filter((n) => !LANGUAGE.has(n)), DRAWN_WITH);
  // (and pdf.js is asked for nothing but to draw)
  assert.deepEqual(drawing, [{ verbosity: 0, stopAtErrors: false, useWorkerFetch: false, useWasm: false, enableXfa: false, disableFontFace: true, useSystemFonts: false, isImageDecoderSupported: false,
    CanvasFactory: "its own", FilterFactory: "its own", disableWorkerRendering: true, maxImageSize: 1 << 26, canvasMaxAreaInBytes: 1 << 28 }, "none", "1"]);
  await fold("reaches.pdf");
  await working(0, 5000, "folded");
  await noName();
  await unharmed("");
});

test("code that got out of the worker into the frame around it reaches nothing either", skip, async () => {
  await listening(true);
  await instead({ frame: "hostile-frame", order: { reach: true } });
  await unfold("pages.pdf");
  const { tried, left, still } = await finished(await inFrame("pages.pdf"));
  assert.deepEqual(got(tried), [["closing the page around", "did: asked"]]);
  assert.deepEqual(left.filter((n) => OUT.test(n)), ["window.document", "window.location", "window.top", "document.location"]);
  assert.deepEqual(still.filter((n) => !LANGUAGE.has(n)), DRAWN_WITH);
  await fold("pages.pdf");
  await noName();
  await unharmed("");
});

test("with nothing taken away from it, a PDF's worker never begins; its frame's policy alone keeps all from it but the drawing", skip, async () => {
  await instead({ worker: "unsealed-worker" });
  await quicker(10);
  assert.equal(await unfold("green.pdf"), CANT);
  await instead({ worker: "bare" });
  await fold("reaches.pdf");
  await working(1, 10000, "its worker");
  const { tried } = await finished(await inWorker("reaches.pdf"));
  await fold("reaches.pdf");
  assert.deepEqual(got(tried).map(([name]) => name), ["the graphics card", "a drawing by the graphics card", "a drawing's filter"]);
  await unharmed("");
});

test("only a PDF's bytes and where its pages go are handed in; anything its frame says but what it owes, and it's gone, the chat smooth", skip, async (t) => {
  await instead({});
  await chat.evaluate(() => {
    const w = window as unknown as { given: unknown[] };
    w.given = [];
    const seen = (m: unknown) => w.given.push(m && typeof m === "object" ? Object.entries(m).map(([name, v]) => `${name}:${typeof v === "string" ? v.length > 1e6 : v instanceof ArrayBuffer ? new TextDecoder("latin1").decode(v.slice(0, 5)) + v.byteLength : typeof v}`).join() : m);
    const post = MessagePort.prototype.postMessage;
    MessagePort.prototype.postMessage = function (this: MessagePort, m: unknown, ...more: [never]) { seen(m); post.call(this, m, ...more); };
  });
  await unfold("pages.pdf");
  await working(0, 6000, "drawn");
  const given = await chat.evaluate(() => (window as unknown as { given: unknown[] }).given);
  assert.deepEqual(given.slice(0, 2), ["code:true", `pdf:%PDF-${FILES["pages.pdf"].length}`]);
  assert.deepEqual([...new Set(given.slice(2))], ["at:object,keep:object,draw:object,ms:number", "stop:boolean"]);
  await fold("pages.pdf");
  // (its worker says nothing meanwhile. What it owes first: how many pages, their sizes; each once)
  const [PAGES, SIZE] = [[2, 3], [3, 0, 100, 100]];
  await instead({ worker: "hostile-worker" });
  for (const say of [["<img src=x onerror=alert(1)>"], [2, "<b>"], [2, 0], [2, 3, 0], [1], [5, 9], [6, 0], [7], [8, 100, 100, 1], [3, 0, 100, 100], [PAGES, PAGES], [PAGES, [3, 1, 100, 100]], [PAGES, [3, 0, 100]], [PAGES, SIZE, SIZE],
    [PAGES, SIZE, [3, 3, 100, 100]], [PAGES, SIZE, [3, 1, 0, 100]], [PAGES, SIZE, [3, 1, 100, 2e6]], [PAGES, [4, 0, 100, 0]], [PAGES, SIZE, [4, 3, 100, 0]], [PAGES, SIZE, [4, 0, 100, 2]], [PAGES, SIZE, [4, 0, 100, 0, 0]]]) {
    await order({ worker: "hostile-worker", frame: "hostile-frame", order: { say: Array.isArray(say[0]) ? say : [say] } });
    await fold("hangs-open.pdf");
    await noted("hangs-open.pdf", CANT, 3000);
    assert.equal(await row("hangs-open.pdf").locator("img, b").count(), 0);
    await unharmed("");
    await fold("hangs-open.pdf");
  }
  // (one that's been shown, said again without end; that its time was up; that it's there)
  for (const say of [[4, 0, 100, 0], [6, 1], [7]]) {
    await order({ worker: "hostile-worker", frame: "hostile-frame", order: { say: [say], flood: 200000 } });
    const most = await still(async () => {
      await unfold("green.pdf");
      await noted("green.pdf", CANT);
      await reply().fill("flood");
    });
    await fold("green.pdf");
    t.diagnostic(`${say} without end: ${Math.round(most)} ms`);
    assert.ok(most < 500, `${say}: the chat stood still for ${most} ms`);
  }
  await reply().fill("");
});

test("anything a PDF's worker says but numbers it owes, a picture where none is or one too large, and it's gone, the chat smooth", skip, async (t) => {
  await instead({ worker: "hostile-worker" });
  // (what of it its frame hands on)
  await chat.evaluate(() => {
    const w = window as unknown as { came: unknown[] };
    w.came = [];
    const { set } = Object.getOwnPropertyDescriptor(MessagePort.prototype, "onmessage")!;
    Object.defineProperty(MessagePort.prototype, "onmessage", { set(f: (e: MessageEvent) => void) { set!.call(this, (e: MessageEvent) => { w.came.push(e.data); f(e); }); } });
  });
  for (const [name, [, ...hands]] of Object.entries(SAYS)) {
    const most = await still(async () => {
      assert.equal(await unfold(name, 10000), CANT, name);
      await reply().fill(name);
    });
    t.diagnostic(`${name}: ${Math.round(most)} ms`);
    assert.ok(most < 500, `${name}: the chat stood still for ${most} ms`);
    assert.deepEqual(await chat.evaluate(() => (window as unknown as { came: unknown[] }).came.splice(0)), [[1], ...hands, [5, 2]], name);
    assert.equal(await frames(), 0);
    await unharmed(name);
    await fold(name);
  }
  await reply().fill("");
});

// The page says a worker's time is so short
const shorter = (most: number) => chat.evaluate((most) => {
  const post = MessagePort.prototype.postMessage, left = (ms: number) => Math.max(1, ms - 30000 + most);
  MessagePort.prototype.postMessage = function (this: MessagePort, m: { ms?: number }, ...more: [never]) { post.call(this, m?.ms ? { ...m, ms: left(m.ms) } : m, ...more); };
}, most);
// (Chromium gives a worker that's told to end 2 seconds to come to an end itself)
const STUCK_MS = 3000;

test("a PDF has only so long for what's asked of it, by the chat's clock and by its frame's, and none of its answers gives it more", skip, async () => {
  await instead({ worker: "hostile-worker" });
  await quicker(10);
  // (as it's opened: nothing of it can show)
  await fold("hangs-open.pdf");
  await working(1, 5000, "opened");
  await noted("hangs-open.pdf", CANT, 6000);
  await working(0, STUCK_MS, "its time up");
  // (as a page is drawn: the ones that are stay, the others still come, and that one is let be)
  await fold("hangs-draw.pdf");
  await box("hangs-draw.pdf").waitFor({ timeout: 5000 });
  assert.ok(near(await colorAt(box("hangs-draw.pdf"), 60, 40), GREEN));
  await box("hangs-draw.pdf").evaluate((el) => (el.scrollTop = 600));
  await working(1, 5000, "scrolled on");
  await noted("hangs-draw.pdf", LACKS, 6000);
  await working(0, STUCK_MS, "its time up");
  await box("hangs-draw.pdf").evaluate((el) => (el.scrollTop = el.scrollHeight));
  assert.ok(await until(async () => near(await colorAt(box("hangs-draw.pdf"), 60, 350), GREEN), 8000), "the last page");
  const asked = await chat.evaluateHandle(() => {
    const pages: number[] = [], post = MessagePort.prototype.postMessage;
    MessagePort.prototype.postMessage = function (this: MessagePort, m: { draw?: [number, number][] }, ...more: [never]) { pages.push(...(m.draw ?? []).map(([page]) => page)); post.call(this, m, ...more); };
    return pages;
  });
  await box("hangs-draw.pdf").evaluate((el) => (el.scrollTop = 600));
  await chat.waitForTimeout(1000);
  assert.ok(!(await asked.jsonValue()).includes(1), "not asked for again");
  await working(0, 8000, "drawn");
  await fold("hangs-draw.pdf");
  // (what's still said meanwhile, as it owes it)
  await fold("drips.pdf");
  await working(1, 5000, "opened");
  await noted("drips.pdf", CANT, 6000);
  await working(0, 1000, "its time up");
  // (at its end, each size it says is smaller than the page's place was, and moves what shows: that's no scrolling of yours)
  await unfold("strips.pdf");
  await box("strips.pdf").evaluate((el) => (el.scrollTop = el.scrollHeight));
  await working(0, 6000, "its time up");
  assert.equal(await note("strips.pdf"), LACKS);
  await fold("strips.pdf");
  // The chat's own timers never come: the frame ends it
  await instead({ worker: "hostile-worker" });
  await quicker(Infinity);
  await shorter(500);
  await fold("hangs-open.pdf");
  await working(1, 5000, "opened");
  await noted("hangs-open.pdf", CANT, 6000);
  // (nor do the frame's: what its worker says next does)
  await instead({ worker: "hostile-worker", frame: "hostile-frame", order: { slow: true } });
  await quicker(Infinity);
  await shorter(500);
  await fold("drips.pdf");
  await working(1, 5000, "opened");
  await noted("drips.pdf", CANT, 6000);
  await working(0, 1000, "its time up");
  // (a frame that itself doesn't answer any more once it's told its worker is to end)
  await instead({ frame: "hostile-frame", order: { deaf: true } });
  await quicker(5);
  await unfold("pages.pdf");
  await noted("pages.pdf", CANT, 10000);
  assert.ok(await until(async () => !(await processes()).length, 5000), "its process is gone");
});

test("a PDF whose worker never comes to an end takes nothing from another one unfolded beside it, and folded it's gone", skip, async (t) => {
  await instead({ worker: "hostile-worker" });
  await fold("hangs-open.pdf");
  await working(1, 5000, "opened");
  const [pid] = await app.evaluate(({ BrowserWindow }) => {
    const main = BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().endsWith("/chat.html"))!.webContents.mainFrame;
    return [...new Set(main.framesInSubtree.map((f) => f.osProcessId))].filter((pid) => pid !== main.osProcessId);
  });
  // (the processor's time it took, in seconds: /proc's 14th and 15th, in hundredths)
  const took = () => fs.readFileSync(`/proc/${pid}/stat`, "utf8").replace(/^.*\) /, "").split(" ").slice(11, 13).reduce((a, n) => a + Number(n) / 100, 0);
  await chat.waitForTimeout(1000);
  await fold("green.pdf");
  await box("green.pdf").waitFor({ timeout: 3000 });
  assert.ok(near(await colorAt(box("green.pdf"), 60, 40), GREEN));
  assert.equal(chat.workers().length, 2);
  assert.ok(took() > 1, `it works: ${took()} s`);
  await fold("hangs-open.pdf");
  await working(0, 2000 + STUCK_MS, "folded, the other one drawn");
  // (Chromium ends a worker that doesn't listen a moment after it's told to, on a busy computer some seconds: then it takes nothing)
  const was = took();
  let more = 0;
  assert.ok(await until(async () => {
    const before = took();
    await chat.waitForTimeout(1000);
    return (more = took() - before) < 0.25;
  }, 10_000), `${more} s more in a second`);
  t.diagnostic(`a hanging PDF took ${was.toFixed(1)} s, and ${(took() - was).toFixed(2)} s after it was folded`);
  await box("green.pdf").evaluate((el) => (el.scrollTop = el.scrollHeight));
  await working(1, 3000, "scrolled on");
  assert.ok(await until(async () => near(await colorAt(box("green.pdf"), 60, 350), GREEN), 5000), "drawn on");
  await fold("green.pdf");
});

test("a PDF's worker is gone a moment after its pages are drawn, whatever it's at, and at once while nobody sees the chat", skip, async () => {
  // (what the PDF is read as, held back once it's asked for: heard before the page's own listener, which a later one isn't)
  await chat.addInitScript(() => window.addEventListener("message", (e) => {
    if ((window as unknown as { holds?: boolean }).holds && (e.data as { type?: string } | null)?.type === "made") e.stopImmediatePropagation();
  }));
  await instead({ worker: "hostile-worker" });
  await unfold("hangs-after.pdf");
  await working(1, 1000, "drawn");
  await working(0, 2000 + STUCK_MS, "a moment later");
  assert.ok(near(await colorAt(box("hangs-after.pdf"), 60, 40), GREEN), "what's drawn stays");
  await fold("hangs-after.pdf");
  // (behind another tab, minimized: as the window's host says it)
  await fold("hangs-draw.pdf");
  await box("hangs-draw.pdf").waitFor({ timeout: 5000 });
  await box("hangs-draw.pdf").evaluate((el) => (el.scrollTop = 600));
  await chat.waitForTimeout(3000);
  await working(1, 1000, "at the page that takes long");
  await front(false);
  await working(0, STUCK_MS, "hidden");
  await box("hangs-draw.pdf").evaluate((el) => (el.scrollTop = 0));
  await chat.waitForTimeout(500);
  await working(0, 1000, "still hidden");
  await box("hangs-draw.pdf").evaluate((el) => (el.scrollTop = 600));
  await front(true);
  await working(1, 2000, "seen again");
  await fold("hangs-draw.pdf");
  await working(0, STUCK_MS, "folded");
  // (unfolded while it's hidden: nothing begins)
  await front(false);
  await chat.evaluate(() => [...document.querySelectorAll<HTMLElement>(".pane-made")].find((r) => r.textContent!.includes("hangs-open.pdf"))!.querySelector<HTMLElement>(".pane-made-line")!.click());
  await chat.waitForTimeout(1500);
  await working(0, 1000, "not seen yet");
  await front(true);
  await working(1, 3000, "seen");
  await fold("hangs-open.pdf");
  await working(0, STUCK_MS, "folded");
  // (hidden while the PDF is still read: the one that waits for it goes too)
  await chat.evaluate(() => void ((window as unknown as { holds?: boolean }).holds = true));
  await fold("hangs-open.pdf");
  await working(1, 3000, "it waits");
  await chat.waitForTimeout(500);   // (a PDF that isn't held back is there by now)
  await front(false);
  await working(0, 1000, "hidden as it waits");
  await front(true);
  await fold("hangs-open.pdf");
  // (as the frame alone hears of it)
  await instead({ worker: "hostile-worker", frame: "hostile-frame", order: { hides: 3000 } });
  await fold("hangs-open.pdf");
  await working(1, 2500, "opened");
  await working(0, 3000 + STUCK_MS, "its frame hidden");
});

test("a PDF has only so much memory to be drawn: past it the process ends, which all of the chat's frames share, a line says so, and the chat goes on", skip, async (t) => {
  await instead({ worker: "hostile-worker" });
  // (one beside it goes with it, and says the same: Chromium gives a page's sealed frames one process, whatever they draw)
  await unfold("green.pdf");
  const taken = await endings();
  let shared: number[] = [];
  const stood = await still(async () => {
    await fold("eats.pdf");
    assert.ok(await until(async () => (await frames()) === 2, 5000), "both there");
    shared = await processes();
    assert.ok(await until(async () => /memory/.test(await note("eats.pdf")), 15000), await row("eats.pdf").innerText());
    await reply().fill("eats");
  });
  for (const name of ["eats.pdf", "green.pdf"]) assert.equal(await note(name), "It takes too much memory to be shown here: Open shows it in your PDF viewer.");
  assert.equal(shared.length, 1);
  const [mb, ...more] = await taken();
  t.diagnostic(`ended at ${mb} MB, the chat ${Math.round(stood)} ms`);
  assert.ok(mb > 1536 && mb < 2560 && !more.length, `ended at ${mb} MB, then ${more}`);
  assert.ok(stood < 500, `the chat stood still for ${stood} ms`);
  assert.ok(await until(async () => !(await processes()).length, 5000), "its process is gone");
  await unharmed("eats");
  await reply().fill("");
});
