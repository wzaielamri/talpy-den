// The chat area's numbers: the real app in real Electron (support/world.ts, as the smoke
// and area tests drive it: every window offscreen, compositing in software, --disable-gpu), its dashboard's window with
// ten tiles (fake_chats.py --extra 10: "Bench tile chat 1" to 10, their layout kept in ui.area as the app keeps it, two
// rows of five), each budget a test. Every one runs only under TALPY_DEN_BUDGETS=1, alone (no other
// Electron world beside it), but the files' sizes, which every npm test checks:
//   iso env TALPY_DEN_BUDGETS=1 bash -c 'cd app && node esbuild.mjs && node esbuild.mjs --tests \
//     && node --test --test-concurrency=1 out/test/budgets.test.js'
// Each asserts a bound CI can hold and says its number (t.diagnostic); the targets are a machine's with GPU
// compositing, on its own display. How:
// - paints: the dashboard window's offscreen paint events;
// - CPU: utime and stime of every app process (app.getAppMetrics()'s pids: the main process, the renderers, the GPU and
//   utility processes; not the core, which runs on its own), from /proc/<pid>/stat, over 60 s, in % of one core;
// - memory: the PSS of each of them (/proc/<pid>/smaps_rollup), summed;
// - frames: requestAnimationFrame's gaps, recorded in the page while a drag, a sash or a scroll goes on, their p95;
// - typing: from a key's keydown to the next frame after the box's input;
// - sharp text: computed styles in #area while it's dragged, resized and scrolled: no transform but the drag label's
//   (whole pixels), no will-change, every scroll container that scrolls on an opaque ground.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";
import { after, before, describe, test } from "node:test";
import type { ElectronApplication, Page } from "playwright-core";
import { display, ELECTRON, makeWorld, until, type World } from "./support/world";

const shown = display();
const ON = process.env.TALPY_DEN_BUDGETS === "1";
const skip = { skip: !ON ? "the budgets run under TALPY_DEN_BUDGETS=1" : "skip" in shown ? shown.skip : false };

const LONG = "b0000000-0000-4000-8000-000000000002"; // ("Bench long chat": 70 turns)
const EXTRA = Array.from({ length: 10 }, (_, k) => `b0000000-0000-4000-8000-0000000001${String(k + 1).padStart(2, "0")}`);
const AREA_SIZE = { width: 2000, height: 1000 }; // (the area alone: ten tiles of 400 × 500)
const BOTH_SIZE = { width: 2440, height: 1000 }; // (beside the dashboard's 440)
const CLK_TCK = Number(spawnSync("getconf", ["CLK_TCK"], { encoding: "utf8" }).stdout.trim()) || 100;

// The bundles the app's build writes (npm test's: its own not minified; the rpm's and the deb's are), each
// within its budget: its size measured with every agent one way in all of it, plus 10 %; main.js and the core's
// talpy-den-core.js, which a start with Claude Code alone loads, plus 3 %. The agents' code is a file of its
// own beside main.js and beside the core (each loaded when an agent is first used: core/build/agentsSplit.mjs, whose
// build stops at any of it in the first). For comparison, 1.32.0's build wrote dist/main.js at 1,132,917 bytes and
// dist/core/talpy-den-core.js at 793,200. A file with no budget here fails too: give it one
const SIZES: Record<string, number> = {
  "main.js": 1_414_500, // (1,373,387)
  "main-agents.js": 1_133_500, // (1,030,519, with the agents' host the app's own core runs with its core service off, as a VS Code window's own does; 531,580 minified)
  "preload.js": 3_300, // (3,070)
  "core/talpy-den-core.js": 1_015_000, // (985,421)
  "core/talpy-den-core-agents.js": 1_199_500, // (1,090,238)
  "ui/webview.js": 972_500, // (884,047)
  "ui/chat.js": 458_800, // (417,130)
  "ui/frame.js": 8_100, // (7,363: the frame an SVG or a PDF is drawn in, loaded only as one is unfolded)
  "ui/pdfText.js": 1_837_100, // (1,670,331: what draws a PDF in it, only as one is)
};
const DIST = path.resolve(__dirname, "..", "..", "dist");
test("each of the app's bundles has a size", () => {
  const files = ["", "core", "ui"].flatMap((dir) => fs.readdirSync(path.join(DIST, dir)).filter((f) => f.endsWith(".js")).map((f) => path.posix.join(dir, f)));
  assert.deepEqual(files.sort(), Object.keys(SIZES).sort());
});
// (each a test of its own: one that's over hides no other)
for (const [name, most] of Object.entries(SIZES)) test(`dist/${name} stays within its size`, (t) => {
  const bytes = fs.statSync(path.join(DIST, name)).size;
  t.diagnostic(`dist/${name}: ${bytes} bytes (budget ${most})`);
  assert.ok(bytes <= most, `dist/${name}: ${bytes} bytes, over its budget of ${most}`);
});

test("this file drives the real Electron", () => {
  // (esbuild.mjs's ELECTRON_TESTS keep electron and playwright-core out of its bundle; every other test gets the stub)
  assert.equal(typeof ELECTRON, "string");
  assert.ok(path.isAbsolute(ELECTRON), ELECTRON);
  const bundle = fs.readFileSync(__filename, "utf8");
  assert.doesNotMatch(bundle, new RegExp(["electron", "stub"].join("-")), "no stub in this file's bundle");
});

// The ten tiles as the app keeps them: two rows of five, the area alone
function tenTiles(): unknown {
  const tile = (id: string, k: number) => ({ tile: { key: `|${id}`, chat: { key: `.claude/${id}/recent`, sessionId: id, chatId: id, profileDir: ".claude", name: `Bench tile chat ${k + 1}` }, card: false } });
  const row = (ids: string[], from: number) => ({ split: "row", sizes: ids.map(() => 1 / ids.length), children: ids.map((id, i) => tile(id, from + i)) });
  return { v: 1, view: "area", dashWidth: 440, root: { split: "column", sizes: [0.5, 0.5], children: [row(EXTRA.slice(0, 5), 0), row(EXTRA.slice(5), 5)] }, maximized: null, active: null };
}

const p95 = (all: number[]) => {
  const sorted = [...all].sort((a, b) => a - b);
  return sorted.length ? sorted[Math.min(sorted.length - 1, Math.ceil(0.95 * sorted.length) - 1)] : 0;
};
const round = (n: number, d = 1) => Math.round(n * 10 ** d) / 10 ** d;

describe("the chat area's numbers, ten tiles", skip, () => {
  type Main = { talpyDenTest: { pages: { window: { setSize(w: number, h: number): void; webContents: { on(e: string, fn: (...a: unknown[]) => void): void } } };
                                session: { run(c: unknown): Promise<void> } }; paints: number; dirty: number; over: number; from: number };
  let world: World | undefined;
  let app: ElectronApplication;
  let dash: Page;

  before(async () => {
    if ("skip" in shown) return;
    // (a click opens its chat in its own window, as the tests of that window have it: the chat area is the default)
    world = await makeWorld(shown.kind, { chats: true, extra: 10, settings: { chatOpensIn: "window" } });
    const file = path.join(world.env.XDG_STATE_HOME!, "talpy-den", "app-state.json");
    const state = JSON.parse(fs.readFileSync(file, "utf8")) as Record<string, unknown>;
    fs.writeFileSync(file, JSON.stringify({ ...state, "ui.area": tenTiles(), "ui.viewSizes": { area: AREA_SIZE, both: BOTH_SIZE } }) + "\n", { mode: 0o600 });
    app = await world.launch();
    dash = await app.firstWindow();
    await app.evaluate(() => {
      const g = globalThis as unknown as Main;
      g.paints = 0;
      g.dirty = g.over = 0;
      g.from = Infinity;
      g.talpyDenTest.pages.window.webContents.on("paint", (_e: unknown, d: unknown) => {
        g.paints++;
        const r = d as { x: number; width: number; height: number };
        g.dirty += r.width * r.height; // (the pixels each paint drew again)
        if (r.x + r.width > g.from) g.over++; // (it drew right of there too)
      });
    });
    await windowTo(AREA_SIZE);
    const drawn = () => dash.evaluate(() => [...document.querySelectorAll("#area .area-tile")].filter((t) => t.querySelector(".chat-view .pane-you")).length);
    assert.ok(await until(async () => (await drawn()) === 10, 120000), `the ten tiles, their conversations drawn: ${await drawn()}`);
  }, { timeout: 240000 });

  after(async () => {
    await world?.dispose();
  });

  const windowTo = async (size: { width: number; height: number }) => {
    await app.evaluate((_electron, s) => (globalThis as unknown as Main).talpyDenTest.pages.window.setSize(s.width, s.height), size);
    await dash.waitForFunction((w) => innerWidth === w, size.width, { timeout: 10000 });
  };
  const shownView = () => dash.evaluate(() => ["dashboard", "both", "area"].filter((v) => document.documentElement.classList.contains(`area-${v}`)).join(" "));
  const view = async (want: string, size?: { width: number; height: number }) => {
    for (let i = 0; i < 3 && (await shownView()) !== want; i++) await dash.keyboard.press("Control+B");
    assert.ok(await until(async () => (await shownView()) === want, 10000), await shownView());
    if (size) await windowTo(size);
  };
  const still = async () => {
    await dash.evaluate(() => (document.activeElement as HTMLElement | null)?.blur?.());
    await dash.mouse.move(2, 2);
    await new Promise((done) => setTimeout(done, 1000));
  };
  const metrics = () => app.evaluate(({ app: electron }) => electron.getAppMetrics().map((m) => ({ pid: m.pid, type: String(m.type) })));
  const pids = async () => (await metrics()).map((m) => m.pid);
  const ticks = (pid: number) => {
    try {
      const stat = fs.readFileSync(`/proc/${pid}/stat`, "utf8");
      const f = stat.slice(stat.lastIndexOf(")") + 2).split(" ");
      return Number(f[11]) + Number(f[12]); // (utime, stime)
    } catch {
      return 0; // (gone meanwhile)
    }
  };
  // Every app process's CPU over ms, in % of one core (byType: each kind of process's, as Electron names it)
  const byType: Record<string, number> = {};
  const cpu = async (ms = 60000) => {
    const first = await metrics();
    const from = new Map(first.map((m) => [m.pid, ticks(m.pid)]));
    const t0 = Date.now();
    await new Promise((done) => setTimeout(done, ms));
    const all = new Map([...first, ...(await metrics())].map((m) => [m.pid, m.type]));
    const seconds = (Date.now() - t0) / 1000;
    let used = 0;
    for (const key of Object.keys(byType)) delete byType[key];
    for (const [pid, type] of all) {
      // (one gone meanwhile reads no ticks: none counted for it, never less than none)
      const own = Math.max(0, ticks(pid) - (from.get(pid) ?? 0));
      used += own;
      byType[type] = round(((byType[type] ?? 0) + (own / CLK_TCK / seconds) * 100), 2);
    }
    return (used / CLK_TCK / seconds) * 100;
  };
  const paintsIn = async (ms = 2000) => {
    await app.evaluate(() => void ((globalThis as unknown as Main).paints = 0));
    await new Promise((done) => setTimeout(done, ms));
    return app.evaluate(() => (globalThis as unknown as Main).paints);
  };
  const tile = (id: string) => dash.locator(`#area .area-tile[data-tile="|${id}"]`);
  // (requestAnimationFrame's gaps while what does its part, in the page)
  const framesOf = async (what: () => Promise<void>) => {
    await dash.evaluate(() => {
      const w = window as unknown as { gaps: number[]; framing: boolean };
      w.gaps = [];
      w.framing = true;
      let last = 0;
      const tick = (now: number) => {
        if (!w.framing) return;
        if (last) w.gaps.push(now - last);
        last = now;
        requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
    });
    await what();
    return dash.evaluate(() => {
      const w = window as unknown as { gaps: number[]; framing: boolean };
      w.framing = false;
      return w.gaps;
    });
  };
  // (the changes in each tile's element meanwhile, by its key: only what moves with a drag may change each frame)
  const changesOf = async (what: () => Promise<void>) => {
    await dash.evaluate(() => {
      const w = window as unknown as { tileChanges: Record<string, number>; tileWatch?: MutationObserver };
      w.tileChanges = {};
      w.tileWatch = new MutationObserver((all) => {
        for (const m of all) {
          const key = (m.target instanceof Element ? m.target : m.target.parentElement)?.closest("[data-tile]")?.getAttribute("data-tile");
          if (key) w.tileChanges[key] = (w.tileChanges[key] ?? 0) + 1;
        }
      });
      w.tileWatch.observe(document.querySelector("#area .area-body")!, { subtree: true, childList: true, attributes: true, characterData: true });
    });
    await what();
    return dash.evaluate(() => {
      const w = window as unknown as { tileChanges: Record<string, number>; tileWatch?: MutationObserver };
      w.tileWatch?.disconnect();
      return w.tileChanges;
    });
  };
  // (the sharp text rule, as #area is drawn now: what breaks it. Every scroller, whether it overflows now or not, on an
  // opaque ground, its colour's alpha read whatever its form (rgba(), color(srgb … / a), a color-mix(): as a canvas
  // paints it), for one see-through scrolls its text soft)
  const blurred = () => dash.evaluate(() => {
    const out: string[] = [];
    const name = (el: Element) => `${el.tagName.toLowerCase()}.${[...el.classList].join(".")}`;
    const probe = document.createElement("canvas").getContext("2d", { willReadFrequently: true })!;
    const alpha = (color: string) => {
      probe.clearRect(0, 0, 1, 1);
      probe.fillStyle = "#000";
      probe.fillStyle = color;
      probe.fillRect(0, 0, 1, 1);
      return probe.getImageData(0, 0, 1, 1).data[3];
    };
    for (const el of [document.querySelector("#area")!, ...document.querySelectorAll("#area *"), ...document.querySelectorAll(".area-drag-label")]) {
      const c = getComputedStyle(el);
      // (an icon's SVG geometry is drawn, not text: its own transforms aren't the rule's)
      if (c.transform !== "none" && el instanceof HTMLElement) {
        const whole = el.classList.contains("area-drag-label") && /^matrix\(1, 0, 0, 1, -?\d+, -?\d+\)$/.test(c.transform);
        if (!whole) out.push(`${name(el)} transform ${c.transform}`);
      }
      if (c.willChange !== "auto") out.push(`${name(el)} will-change ${c.willChange}`);
      if ([c.overflowX, c.overflowY].some((o) => o === "auto" || o === "scroll") && alpha(c.backgroundColor) < 255) {
        out.push(`${name(el)} scrolls on ${c.backgroundColor}`);
      }
    }
    return [...new Set(out)];
  });
  const pace = () => new Promise((done) => setTimeout(done, 16));

  test("ten idle tiles, view \"area\": no paint in 2 s; CPU over 60 s under 5% (target: under 1% of a core)", { timeout: 120000 }, async (t) => {
    await view("area", AREA_SIZE);
    await still();
    const paints = await paintsIn(2000);
    const used = await cpu();
    t.diagnostic(`ten idle tiles, the area alone: ${paints} paints in 2 s; CPU ${round(used, 2)}% of a core over 60 s: ${JSON.stringify(byType)}`);
    assert.equal(paints, 0);
    assert.ok(used < 5, `${round(used, 2)}%`);
  });

  test("the dashboard and ten idle tiles: PSS under 900 MB (target: under ~600 MB)", async (t) => {
    await view("both", BOTH_SIZE);
    await still();
    let kb = 0;
    for (const pid of await pids()) {
      try {
        kb += Number(/^Pss:\s+(\d+) kB/m.exec(fs.readFileSync(`/proc/${pid}/smaps_rollup`, "utf8"))?.[1] ?? 0);
      } catch {
        // (gone meanwhile)
      }
    }
    const mb = kb / 1024;
    t.diagnostic(`the dashboard and ten idle tiles: ${Math.round(mb)} MB PSS (every app process)`);
    assert.ok(mb < 900, `${Math.round(mb)} MB`);
  });

  test("a chat into a tile, ten open: its view mounted and its first conversation drawn under 500 ms after the drop (target: 150)", { timeout: 120000 }, async (t) => {
    await view("both", BOTH_SIZE);
    // the long chat's line (Recent chats) dropped on the third tile's centre: it takes its place
    if ((await dash.locator("#root li.recent-item button.recent-name", { hasText: "Bench long chat" }).count()) === 0) {
      await dash.locator("#root button.recent-toggle").first().click();
    }
    const line = dash.locator("#root li.recent-item", { has: dash.locator("button.recent-name", { hasText: "Bench long chat" }) });
    await line.waitFor({ timeout: 30000 });
    const from = await line.evaluate((el) => {
      const r = el.getBoundingClientRect();
      for (let y = Math.ceil(r.top) + 3; y < r.bottom - 2; y += 3)
        for (let x = Math.ceil(r.left) + 20; x < r.right - 30; x += 7) {
          const at = document.elementFromPoint(x, y);
          if (at && el.contains(at) && !at.closest("button, a, input, textarea")) return { x, y };
        }
      throw new Error("no point of the line but its buttons");
    });
    const into = (await tile(EXTRA[2]).locator(".area-tile-body").boundingBox())!;
    const to = { x: Math.round(into.x + into.width / 2), y: Math.round(into.y + into.height / 2) };
    // (when the drop is let go, the view is there and its first conversation drawn, as the page sees them)
    await dash.evaluate((key) => {
      const w = window as unknown as { dropped?: number; mounted?: number; drawn?: number };
      w.dropped = w.mounted = w.drawn = undefined;
      addEventListener("pointerup", () => void (w.dropped ??= performance.now()), { capture: true, once: true });
      const watch = new MutationObserver(() => {
        const t = document.querySelector(`#area .area-tile[data-tile="${key}"]`);
        if (w.mounted === undefined && t?.querySelector(".chat-view")) w.mounted = performance.now();
        if (w.drawn === undefined && t?.querySelector(".chat-view .pane-you")) {
          const seen = performance.now();
          requestAnimationFrame(() => void (w.drawn = Math.max(seen, performance.now())));
          watch.disconnect();
        }
      });
      watch.observe(document.querySelector("#area")!, { subtree: true, childList: true });
    }, `|${LONG}`);
    await dash.mouse.move(from.x, from.y);
    await dash.mouse.down();
    await dash.mouse.move(to.x, to.y, { steps: 10 });
    await dash.evaluate(() => new Promise<void>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done()))));
    await dash.mouse.up();
    assert.ok(await until(() => dash.evaluate(() => (window as unknown as { drawn?: number }).drawn !== undefined), 30000), "drawn");
    const [mounted, drawn] = await dash.evaluate(() => {
      const w = window as unknown as { dropped: number; mounted: number; drawn: number };
      return [w.mounted - w.dropped, w.drawn - w.dropped];
    });
    t.diagnostic(`a chat dropped into a tile, ten open: its view mounted after ${Math.round(mounted)} ms, its first conversation drawn after ${Math.round(drawn)} ms`);
    assert.equal(await dash.locator("#area .area-tile").count(), 10, "it took the tile's place");
    assert.ok(mounted < 500, `${Math.round(mounted)} ms`);
    assert.ok(drawn < 500, `${Math.round(drawn)} ms`);
  });

  test("a chat's window, ten tiles open: from the click's open message to ready-to-show under 500 ms (target: 150)", { timeout: 120000 }, async (t) => {
    await view("both", BOTH_SIZE);
    const name = dash.locator("#root li.recent-item button.recent-name", { hasText: "Bench turn chat" });
    if ((await name.count()) === 0) await dash.locator("#root button.recent-toggle").first().click();
    await name.waitFor({ timeout: 30000 });
    // (when the dashboard's page says open, as the main process hears it, and when the chat's window is ready)
    await app.evaluate(({ app: electron, BrowserWindow }) => {
      const g = globalThis as { opening?: { said?: number; shown?: number } };
      const opening: { said?: number; shown?: number } = {};
      g.opening = opening;
      for (const win of BrowserWindow.getAllWindows()) {
        win.webContents.ipc.on("talpy:post", (_event, m: { type?: string }) => {
          if ((m?.type === "openPane" || m?.type === "open") && opening.said === undefined) opening.said = performance.now();
        });
      }
      electron.once("browser-window-created", (_event, win) => win.once("ready-to-show", () => void (opening.shown = performance.now())));
    });
    const opened = app.waitForEvent("window", { predicate: (p) => p.url().endsWith("/chat.html"), timeout: 30000 });
    await name.click();
    const chat = await opened;
    assert.ok(await until(async () => (await app.evaluate(() => (globalThis as { opening?: { shown?: number } }).opening?.shown)) !== undefined, 20000));
    const took = await app.evaluate(() => {
      const o = (globalThis as { opening?: { said?: number; shown?: number } }).opening!;
      return o.shown! - o.said!;
    });
    t.diagnostic(`a chat's window, ten tiles open: from the click's open message to ready-to-show ${Math.round(took)} ms`);
    await chat.close();
    assert.ok(took > 0 && took < 500, `${Math.round(took)} ms`);
  });

  // A chat's own window, opened to be shown, is seen from its creation: its chat is read as its page says it's ready, not
  // once the window is drawn. From the click's open message, as the main process hears it, to the
  // window's first conversation drawn (the frame after its first message is there, as its page sees it)
  test("a chat's window, ten tiles open: from the click's open message to its first conversation drawn under 500 ms (target: 150)", { timeout: 120000 }, async (t) => {
    await view("both", BOTH_SIZE);
    const name = dash.locator("#root li.recent-item button.recent-name", { hasText: "Bench short chat" });
    if ((await name.count()) === 0) await dash.locator("#root button.recent-toggle").first().click();
    await name.waitFor({ timeout: 30000 });
    // (each page that loads from now: when its first message is drawn, by the wall clock)
    await app.context().addInitScript(() => {
      const w = window as unknown as { firstDrawn?: number };
      const watch = new MutationObserver(() => {
        if (!document.querySelector(".pane-you")) return;
        watch.disconnect();
        requestAnimationFrame(() => void (w.firstDrawn ??= Date.now()));
      });
      watch.observe(document, { subtree: true, childList: true });
    });
    await app.evaluate(({ BrowserWindow }) => {
      const g = globalThis as { asked?: number };
      g.asked = undefined;
      for (const win of BrowserWindow.getAllWindows()) {
        win.webContents.ipc.on("talpy:post", (_event, m: { type?: string }) => {
          if ((m?.type === "openPane" || m?.type === "open") && g.asked === undefined) g.asked = Date.now();
        });
      }
    });
    const opened = app.waitForEvent("window", { predicate: (p) => p.url().endsWith("/chat.html"), timeout: 30000 });
    await name.click();
    const chat = await opened;
    assert.ok(await until(async () => (await chat.evaluate(() => (window as unknown as { firstDrawn?: number }).firstDrawn)) !== undefined, 30000), "drawn");
    const drawnAt = await chat.evaluate(() => (window as unknown as { firstDrawn: number }).firstDrawn);
    const took = drawnAt - (await app.evaluate(() => (globalThis as unknown as { asked: number }).asked));
    t.diagnostic(`a chat's window, ten tiles open: from the click's open message to its first conversation drawn ${Math.round(took)} ms`);
    await chat.close();
    assert.ok(took > 0 && took < 500, `${Math.round(took)} ms`);
  });

  // (a tile dragged by its frame, from its name across the next tile, 400 px in 40 moves; let go where it was: Escape)
  const dragFrame = async (moves: number, each?: (i: number) => Promise<void>) => {
    const name = (await tile(EXTRA[0]).locator(".area-frame-name").boundingBox())!;
    const start = { x: Math.round(name.x + 10), y: Math.round(name.y + name.height / 2) };
    await dash.mouse.move(start.x, start.y);
    await dash.mouse.down();
    await dash.mouse.move(start.x + 10, start.y + 10, { steps: 2 });
    let dragged: Record<string, number> = {};
    const gaps = await framesOf(async () => {
      dragged = await changesOf(async () => {
        for (let i = 1; i <= moves; i++) {
          await dash.mouse.move(start.x + 10 + i * 10, start.y + 10 + i * 2);
          await each?.(i);
          await pace();
        }
      });
    });
    await dash.keyboard.press("Escape");
    await dash.mouse.up();
    return { gaps, dragged };
  };
  // (the sash between the second row's first two tiles, 400 px right in 40 moves: it stops where the second is at its
  // least; then shared evenly again, a double-click)
  const dragSash = async (moves: number, each?: (i: number) => Promise<void>) => {
    const sash = dash.locator("#area .area-tile-sash.vertical").nth(4);
    const s = (await sash.boundingBox())!;
    const [x, y] = [Math.round(s.x + s.width / 2), Math.round(s.y + s.height / 2)];
    await dash.mouse.move(x, y);
    await dash.mouse.down();
    let sashed: Record<string, number> = {};
    const gaps = await framesOf(async () => {
      sashed = await changesOf(async () => {
        for (let i = 1; i <= moves; i++) {
          await dash.mouse.move(x + i * 10, y);
          await each?.(i);
          await pace();
        }
      });
    });
    await dash.mouse.up();
    const now = (await sash.boundingBox())!;
    await dash.mouse.dblclick(Math.round(now.x + now.width / 2), Math.round(now.y + now.height / 2));
    return { gaps, sashed };
  };

  test("a tile's frame dragged, and a sash, 400 px in 40 moves, ten tiles: frame gaps p95 under 50 ms; only what moves with it drawn", { timeout: 120000 }, async (t) => {
    await view("area", AREA_SIZE);
    await still();
    const { gaps: frame, dragged } = await dragFrame(40);
    const { gaps: sashFrames, sashed } = await dragSash(40);
    // (the sash's split: the second row, whose tiles give and take, the nearest first, as VS Code's splitview's)
    const split = new Set(EXTRA.slice(5).map((id) => `|${id}`));
    const others = Object.entries(sashed).filter(([key]) => !split.has(key));
    t.diagnostic(`frame dragged: ${frame.length} frames, p95 ${round(p95(frame))} ms, max ${round(Math.max(...frame))} ms, tiles changed ${JSON.stringify(dragged)}; `
      + `sash: ${sashFrames.length} frames, p95 ${round(p95(sashFrames))} ms, max ${round(Math.max(...sashFrames))} ms, tiles changed ${JSON.stringify(sashed)}`);
    assert.deepEqual(dragged, {}, "a tile dragged: no tile changes, only the overlay and the label");
    assert.deepEqual(others, [], "a sash: only the tiles of its split change");
    assert.ok(p95(frame) < 50, `frame drag p95 ${round(p95(frame))} ms`);
    assert.ok(p95(sashFrames) < 50, `sash p95 ${round(p95(sashFrames))} ms`);
  });

  // (the long chat's tile (dropped in above) scrolled up by the wheel, a step a frame, at most steps, till its top; then
  // back at its end)
  const scrollLong = async (steps: number, each?: (i: number) => Promise<void>) => {
    const list = tile(LONG).locator(".pane-list");
    await list.waitFor({ timeout: 30000 });
    await list.evaluate((el) => void (el.scrollTop = el.scrollHeight));
    await still();
    const box = (await list.boundingBox())!;
    await dash.mouse.move(Math.round(box.x + box.width / 2), Math.round(box.y + box.height / 2));
    let wheels = 0;
    const gaps = await framesOf(async () => {
      while ((await list.evaluate((el) => el.scrollTop)) > 0 && wheels < steps) {
        await dash.mouse.wheel(0, -120);
        wheels++;
        await each?.(wheels);
        await pace();
      }
    });
    const top = await list.evaluate((el) => el.scrollTop);
    await list.evaluate((el) => void (el.scrollTop = el.scrollHeight));
    return { gaps, wheels, top };
  };

  test("the long chat scrolled end to top in a tile, ten open: frame gaps p95 under 50 ms", { timeout: 120000 }, async (t) => {
    await view("area", AREA_SIZE);
    const { gaps, wheels, top } = await scrollLong(1000);
    t.diagnostic(`the long chat scrolled end to top (${wheels} wheel steps): ${gaps.length} frames, p95 ${round(p95(gaps))} ms, max ${round(Math.max(...gaps))} ms`);
    assert.equal(top, 0, "at its top");
    assert.ok(p95(gaps) < 50, `p95 ${round(p95(gaps))} ms`);
  });

  test("typing in a tile's box, ten open: from keydown to the next frame after its input under 50 ms (target: one frame)", { timeout: 60000 }, async (t) => {
    await view("area", AREA_SIZE);
    const box = tile(EXTRA[0]).locator("textarea.pane-reply");
    await box.click();
    await dash.evaluate(() => {
      const w = window as unknown as { typed: number[]; down?: number };
      w.typed = [];
      addEventListener("keydown", () => void (w.down = performance.now()), true);
      addEventListener("input", () => {
        const down = w.down;
        if (down === undefined) return;
        requestAnimationFrame(() => void w.typed.push(performance.now() - down));
      }, true);
    });
    const text = "the parser cache handles every request";
    for (const key of text) {
      await dash.keyboard.type(key);
      await new Promise((done) => setTimeout(done, 40));
    }
    await new Promise((done) => setTimeout(done, 200));
    const typed = await dash.evaluate(() => (window as unknown as { typed: number[] }).typed);
    t.diagnostic(`typing in a tile's box, ten open: ${typed.length} keys, keydown to the next frame p95 ${round(p95(typed))} ms, max ${round(Math.max(...typed))} ms`);
    assert.equal(await box.inputValue(), text);
    await box.fill("");
    assert.equal(typed.length, text.length);
    assert.ok(p95(typed) < 50, `p95 ${round(p95(typed))} ms`);
  });

  test("sharp text while dragging, resizing and scrolling: no transform but the drag label's, no will-change, opaque scrollers", { timeout: 120000 }, async (t) => {
    await view("area", AREA_SIZE);
    await still();
    const found: Record<string, string[]> = { dragging: [], resizing: [], scrolling: [], still: await blurred() };
    let label = "";
    await dragFrame(12, async (i) => {
      if (i !== 10) return;
      found.dragging.push(...await blurred());
      label = await dash.locator(".area-drag-label").evaluate((el) => getComputedStyle(el).transform);
    });
    await dragSash(12, async (i) => {
      if (i === 6) found.resizing.push(...await blurred());
    });
    await scrollLong(12, async (i) => {
      if (i === 6) found.scrolling.push(...await blurred());
    });
    t.diagnostic(`sharp text: the drag label's transform ${label}; what breaks it: ${JSON.stringify(found)}`);
    assert.match(label, /^matrix\(1, 0, 0, 1, \d+, \d+\)$/, "the label moved by whole pixels");
    assert.deepEqual(found, { dragging: [], resizing: [], scrolling: [], still: [] });
  });

  // (last: its baseline closes the tiles) What ten idle tiles cost beside the dashboard while the demo's pets move. Its
  // baseline is the dashboard with the area left empty in the same window: that difference is the tiles' own; the
  // dashboard alone in its own 440 × 780 window differs by the window's size as well, and is said
  // for the record. CI's offscreen software compositing makes and copies the whole frame each frame, so its CPU grows
  // with the window's layers, not with what changed: here the test holds what matters, idle tiles draw nothing
  // (no paint of that minute reaches into the area, but for a time shown there that changes; how many paints there are
  // depends on what the pets are up to and on the computer's other work), and says the CPU they add, held only to a
  // sanity bound (15 points). With GPU compositing on a display, the target is at most 1 point
  test("ten idle tiles, view \"both\", the demo's pets moving: they draw nothing; the CPU they add said (sanity: at most 15 points)", { timeout: 300000 }, async (t) => {
    await app.evaluate(() => void (globalThis as unknown as Main).talpyDenTest.session.run({ call: "toggleDemo" }));
    try {
      await view("dashboard", { width: 440, height: 780 });
      await dash.locator(".td-pet-sheet").first().waitFor({ timeout: 60000 });
      await still();
      const own = await cpu();
      await view("both", BOTH_SIZE);
      await still();
      const drawn = () => app.evaluate(() => {
        const g = globalThis as unknown as Main;
        const now = { paints: g.paints, dirty: g.dirty, over: g.over };
        g.paints = g.dirty = g.over = 0;
        return now;
      });
      const area = await dash.locator("#area").evaluate((e) => Math.round(e.getBoundingClientRect().left));
      await app.evaluate((_electron, x) => void ((globalThis as unknown as Main).from = x), area);
      await drawn();
      const tiles = await cpu();
      const tilesBy = { ...byType };
      const tilesDrawn = await drawn();
      // the tiles closed: the dashboard alone, the same window
      while ((await dash.locator("#area .area-tile").count()) > 0) {
        await dash.locator("#area .area-tile .area-frame").first().getByRole("button", { name: "Close", exact: true }).click();
      }
      await dash.locator("#area .area-empty").waitFor({ timeout: 10000 });
      await still();
      await drawn();
      const alone = await cpu();
      const aloneDrawn = await drawn();
      t.diagnostic(`by process: beside ten idle tiles ${JSON.stringify(tilesBy)}, the area empty ${JSON.stringify(byType)}; `
        + `paints over the minute and the pixels they drew again: ${JSON.stringify(tilesDrawn)} and ${JSON.stringify(aloneDrawn)}`);
      t.diagnostic(`the demo's pets moving, CPU in % of a core over 60 s: the dashboard alone ${round(own, 2)} (its own 440 × 780 window), `
        + `${round(alone, 2)} (the ${BOTH_SIZE.width} × ${BOTH_SIZE.height} window, the area empty); beside ten idle tiles ${round(tiles, 2)} `
        + `(${round(tiles - alone, 2)} points over the dashboard alone in the same window); the pets' frames: ${round(tilesDrawn.paints / 60)} a second, `
        + `${Math.round(tilesDrawn.dirty / Math.max(1, tilesDrawn.paints))} px each`);
      assert.ok(tilesDrawn.paints > 60, `the pets move: ${tilesDrawn.paints} paints`);
      assert.ok(tilesDrawn.over <= 2, `${tilesDrawn.over} of ${tilesDrawn.paints} paints reached into the area of ten idle tiles`);
      assert.ok(tiles - alone <= 15, `${round(tiles, 2)} − ${round(alone, 2)}`);
    } finally {
      await app.evaluate(() => void (globalThis as unknown as Main).talpyDenTest.session.run({ call: "toggleDemo" }));
    }
  });
});
