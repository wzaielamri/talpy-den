// The dashboard's window and its chat area in the real app, in real Electron (support/world.ts: a home with made-up
// chats, tools/bench/fake_chats.py; the app's core under activate.py), driven through Playwright's _electron as the
// smoke tests drive it. Task 19b: the window shows the dashboard, both or the chat area, one after the other on the
// toolbar's first button and Ctrl+B (Q12), each view at its own window size (Q13), the view and the sizes kept across a
// restart; beside the chat area the dashboard's narrow rules follow its own width, which VS Code's side bar's sash
// sets. Every window is offscreen and never shown (TALPY_DEN_APP_OFFSCREEN=1): the window's size is read from
// AppPages (globalThis.talpyDenTest).

import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as path from "node:path";
import { after, before, test } from "node:test";
import type { ElectronApplication, Page } from "playwright-core";
import { display, ELECTRON, makeWorld, until, type World } from "./support/world";

const shown = display();
const skip = { skip: "skip" in shown ? shown.skip : false };

let world: World | undefined;
let app: ElectronApplication;
let page: Page;

// The app, started (again) in the world, its dashboard's page drawn with the made-up chats (recent ones: their
// Recent chats' toggle). made: the size AppPages makes its window at. Chromium's headless platform (where there's no
// Xvfb) makes a window that's never shown at the window's minimum, 280 × 240, whatever size it's made at: there the
// test gives it that size, as a window manager gives a window the size it's made at (sized: the platform did)
let sized = true;
async function launch(made: { width: number; height: number }): Promise<void> {
  app = await world!.launch();
  page = await app.firstWindow();
  await page.locator("button.recent-toggle").first().waitFor({ timeout: 60000 });
  const now = await windowSize();
  sized = now.width === made.width && now.height === made.height;
  if (sized) return;
  assert.deepEqual(now, { width: 280, height: 240 }, "made at another size than the platform's minimum");
  await setSize(made.width, made.height);
  await page.waitForFunction((width) => innerWidth === width, made.width);
}

before(async () => {
  if ("skip" in shown) return;
  world = await makeWorld(shown.kind, { chats: true });
  await launch({ width: 440, height: 780 });
}, { timeout: 180000 });

after(async () => {
  await world?.dispose();
});

// The view the page shows (its <html>'s class), and the window's size (AppPages's window, in the main process)
const view = () => page.evaluate(() => ["dashboard", "both", "area"].filter((v) => document.documentElement.classList.contains(`area-${v}`)).join(" "));
const windowSize = () => app.evaluate(() => {
  const win = (globalThis as { talpyDenTest?: { pages: { window?: { getSize(): number[] } } } }).talpyDenTest!.pages.window!;
  const [width, height] = win.getSize();
  return { width, height };
});
// (as you'd make it, or the window manager)
const setSize = (width: number, height: number) => app.evaluate((_electron, size) => {
  const win = (globalThis as { talpyDenTest?: { pages: { window?: { setSize(w: number, h: number): void } } } }).talpyDenTest!.pages.window!;
  win.setSize(size.width, size.height);
}, { width, height });
const sizeIs = (width: number, height: number) => until(async () => {
  const now = await windowSize();
  return now.width === width && now.height === height;
}, 10000);
const switchButton = () => page.locator(".app-toolbar").getByRole("button", { name: "Switch Dashboard and Chat Area (Ctrl+B)", exact: true });
const kept = () => JSON.parse(fs.readFileSync(path.join(world!.env.XDG_STATE_HOME!, "talpy-den", "app-state.json"), "utf8")) as Record<string, unknown>;
const EMPTY_LINE = "Drag a chat here, or choose Add to the chat area in its ⋯ menu.";

// The dashboard's width (#root's: 0 while it's hidden) and the window's, each frame while what does its part and a
// moment after it, the window's resize on its way meanwhile (the window takes the view's size after the page shows
// it): a switch never changes the dashboard's width
interface Frame { root: number; window: number }
async function framesOf(what: () => Promise<void>): Promise<Frame[]> {
  await page.evaluate(() => {
    const w = window as unknown as { seenFrames: Frame[]; framing: boolean };
    w.seenFrames = [];
    w.framing = true;
    const tick = () => {
      if (!w.framing) return;
      const root = document.getElementById("root")!;
      w.seenFrames.push({ root: Math.round(root.getBoundingClientRect().width), window: innerWidth });
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
  await what();
  await new Promise((done) => setTimeout(done, 700));
  return page.evaluate(() => {
    const w = window as unknown as { seenFrames: Frame[]; framing: boolean };
    w.framing = false;
    return w.seenFrames;
  });
}
// (the dashboard's width as drawn, its scrollbar's room within it: 440, or 15 px less with a classic scrollbar)
const dashboard440 = (f: Frame) => f.root === 0 || (f.root >= 425 && f.root <= 440);

test("this file drives the real Electron", () => {
  // require("electron") is the npm module: the binary's path, which Playwright starts (esbuild.mjs's ELECTRON_TESTS keep
  // it, and playwright-core, out of this file's bundle; every other test gets the Electron stub)
  assert.equal(typeof ELECTRON, "string");
  assert.ok(path.isAbsolute(ELECTRON), ELECTRON);
  assert.equal(require("electron"), ELECTRON);
  const bundle = fs.readFileSync(__filename, "utf8");
  assert.doesNotMatch(bundle, new RegExp(["electron", "stub"].join("-")), "no stub in this file's bundle");
  assert.match(bundle, /require\("playwright-core"\)/, "Playwright as the npm module");
});

test("Ctrl+B and the button go through dashboard, both and the chat area, and the view is kept after a restart", skip, async () => {
  assert.ok(await until(async () => (await view()) === "dashboard", 10000), await view());
  assert.ok(await sizeIs(440, 780), JSON.stringify(await windowSize()));
  assert.equal(await page.locator("#area").count(), 0, "no chat area drawn while it isn't shown");
  // (the window takes the size it's asked for a moment later, as a window manager may: 300 ms, so the frames between
  // the page's switch and the window's resize are there to see; the headless platform's would come at once)
  await app.evaluate(() => {
    const win = (globalThis as { talpyDenTest?: { pages: { window?: { setBounds(b: unknown): void } } } }).talpyDenTest!.pages.window!;
    const set = win.setBounds.bind(win);
    win.setBounds = (b: unknown) => void setTimeout(() => set(b), 300);
  });
  // the button: both, the dashboard at its first width beside the empty area, the window widened by a chat window's
  // width (Q13: 1200 × 860 the first time); meanwhile the dashboard keeps its width, never squeezed beside the area
  // into the window it had alone: the window growing shows the area
  const toBoth = await framesOf(async () => {
    await switchButton().click();
    assert.ok(await until(async () => (await view()) === "both", 10000), await view());
    assert.ok(await sizeIs(1200, 860), JSON.stringify(await windowSize()));
  });
  assert.ok(toBoth.some((f) => f.window === 440) && toBoth.some((f) => f.window === 1200), JSON.stringify(toBoth));
  assert.deepEqual(toBoth.filter((f) => !dashboard440(f)), [], "the dashboard's width, frame by frame");
  const area = page.locator("#area");
  await area.locator(".area-empty").waitFor({ timeout: 10000 });
  assert.equal((await area.locator(".area-empty").innerText()).trim(), EMPTY_LINE);
  const rootBox = await page.locator("#root").boundingBox();
  const areaBox = await area.boundingBox();
  assert.ok(rootBox && areaBox);
  assert.equal(Math.round(areaBox.x), 440, "the area from the dashboard's edge");
  assert.equal(Math.round(areaBox.x + areaBox.width), 1200, "to the window's");
  assert.ok(rootBox.width <= 440 && rootBox.width >= 420, `the dashboard ${rootBox.width} wide, its scrollbar within it`);
  assert.equal(await page.locator(".area-sash").count(), 1, "VS Code's sash between them");
  // Ctrl+B: the chat area alone, the dashboard hidden (and held, as a panel holds it)
  await page.keyboard.press("Control+B");
  assert.ok(await until(async () => (await view()) === "area", 10000), await view());
  assert.equal(await page.locator("#root").isVisible(), false);
  assert.equal(Math.round((await area.boundingBox())!.x), 0, "the area, the whole window");
  assert.equal(await page.locator(".area-sash").count(), 0, "no sash");
  assert.ok(await sizeIs(1200, 860), "the area alone, the first time: both's size");
  // alone, the area has the Switch button (the dashboard's toolbar is hidden with it): VS Code's layout-sidebar-left-off
  // in its top right corner, the toolbar's title and key; it goes on to the dashboard alone, at its own size, the area
  // hidden; meanwhile the dashboard is never drawn over the window that held the area
  assert.equal(await switchButton().isVisible(), false, "the toolbar's, hidden with the dashboard");
  const own = area.getByRole("button", { name: "Switch Dashboard and Chat Area (Ctrl+B)", exact: true });
  const ownBox = (await own.boundingBox())!;
  assert.ok(ownBox.x + ownBox.width > 1200 - 20 && ownBox.y < 20, `in the top right corner: ${JSON.stringify(ownBox)}`);
  assert.equal(await own.getAttribute("title"), "Switch Dashboard and Chat Area (Ctrl+B)");
  const toDashboard = await framesOf(async () => {
    await own.click();
    assert.ok(await until(async () => (await view()) === "dashboard", 10000), await view());
    assert.ok(await sizeIs(440, 780), JSON.stringify(await windowSize()));
  });
  assert.ok(toDashboard.some((f) => f.window === 1200) && toDashboard.some((f) => f.window === 440), JSON.stringify(toDashboard));
  assert.deepEqual(toDashboard.filter((f) => !dashboard440(f)), [], "the dashboard's width, frame by frame");
  assert.equal(await page.locator("#root").isVisible(), true);
  assert.equal(await area.isVisible(), false);
  // both again, made larger: that's both's size from now on, and the dashboard's stays its own
  await page.keyboard.press("Control+B");
  assert.ok(await sizeIs(1200, 860));
  await setSize(1300, 900);
  assert.ok(await sizeIs(1300, 900));
  await page.waitForFunction(() => innerWidth === 1300);
  await page.keyboard.press("Control+B");
  assert.ok(await until(async () => (await view()) === "area", 10000));
  assert.ok(await sizeIs(1200, 860), "the area's own, as it was left");
  await page.keyboard.press("Control+B");
  assert.ok(await sizeIs(440, 780));
  await switchButton().click();
  assert.ok(await until(async () => (await view()) === "both", 10000));
  assert.ok(await sizeIs(1300, 900));
  // kept: a restart shows both, at both's size
  const first = app.process().pid;
  await app.close();
  const state = kept();
  assert.equal((state["ui.area"] as { view: string }).view, "both");
  assert.deepEqual((state["ui.viewSizes"] as Record<string, unknown>).both, { width: 1300, height: 900 });
  assert.deepEqual([(state["ui.dashboardBounds"] as { width: number }).width, (state["ui.dashboardBounds"] as { height: number }).height], [440, 780]);
  await launch({ width: 1300, height: 900 });
  assert.notEqual(app.process().pid, first, "another app");
  assert.ok(await until(async () => (await view()) === "both", 10000), await view());
  assert.ok(await sizeIs(1300, 900), `${JSON.stringify(await windowSize())}${sized ? "" : " (given it: Chromium's headless platform)"}`);
  await page.locator("#area .area-empty").waitFor({ timeout: 10000 });
});

// The Recap's two narrow rules (a side bar's width: the hint in two lines; narrower lane names) were media queries on
// the window's width; they're classes now (html.dash-max-640, html.dash-max-480) that follow the dashboard's own width,
// so beside the chat area a narrow dashboard in a wide window is drawn narrow. The dashboard's width is VS Code's side
// bar's sash's: hovered (after VS Code's 300 ms) and dragged it shows sash.hoverBorder; a double-click gives the
// dashboard its first width back, as VS Code's sash resets its view; the width is kept
test("beside the chat area, the dashboard's narrow rules follow its own width", skip, async () => {
  if ((await view()) !== "both") {
    await page.keyboard.press("Control+B");
    assert.ok(await until(async () => (await view()) === "both", 10000));
  }
  // (a row of the Recap's lanes, then its readout: its left padding is the lanes' names' width, narrower when narrow)
  const readout = () => page.evaluate(() => {
    const probe = document.createElement("div");
    probe.innerHTML = '<div class="week-lanes"></div><div class="week-readout"></div>';
    document.body.appendChild(probe);
    const style = getComputedStyle(probe.lastElementChild!);
    const em = parseFloat(style.fontSize);
    const left = parseFloat(style.paddingLeft);
    probe.remove();
    return left === 8 * em + 6 ? "narrow" : left === 12 * em + 6 ? "wide" : `${left}px at ${em}px`;
  });
  const classes = () => page.evaluate(() => ["dash-max-640", "dash-max-480"].filter((c) => document.documentElement.classList.contains(c)).join(" "));
  assert.ok((await windowSize()).width > 640, "a window wider than the rules' widths");
  assert.equal(await classes(), "dash-max-640 dash-max-480");
  assert.equal(await readout(), "narrow", "the dashboard is 440 wide");
  // the sash: hovered, after VS Code's delay, in sash.hoverBorder
  const sash = page.locator(".area-sash");
  const box = (await sash.boundingBox())!;
  assert.deepEqual([Math.round(box.width), Math.round(box.x + box.width / 2)], [4, 440], "VS Code's 4 px, on the dashboard's edge");
  const x = box.x + box.width / 2;
  const y = box.y + 200;
  await page.mouse.move(x, y);
  assert.equal(await sash.evaluate((el) => el.classList.contains("hover")), false, "not at once");
  assert.ok(await until(() => sash.evaluate((el) => el.classList.contains("hover")), 3000), "hovered after its delay");
  // (its colour, once VS Code's 0.1 s fade to it is over)
  const painted = () => sash.evaluate((el) => {
    const want = document.createElement("div");
    want.style.color = "var(--vscode-sash-hoverBorder)";
    document.body.appendChild(want);
    const color = getComputedStyle(want).color;
    want.remove();
    return [getComputedStyle(el, "::before").backgroundColor, color];
  });
  assert.ok(await until(async () => {
    const [now, want] = await painted();
    return now === want;
  }, 3000), `sash.hoverBorder: ${JSON.stringify(await painted())}`);
  // dragged to 700: the dashboard wide enough for both rules to go; the window's size as it was
  await page.mouse.down();
  assert.equal(await sash.evaluate((el) => el.classList.contains("active")), true);
  await page.mouse.move(x + 130, y, { steps: 4 });
  await page.mouse.move(x + 260, y, { steps: 4 });
  await page.mouse.up();
  assert.equal(await sash.evaluate((el) => el.classList.contains("active")), false);
  assert.ok(await until(async () => (await classes()) === "", 5000), await classes());
  assert.equal(await readout(), "wide");
  assert.equal(Math.round((await page.locator("#area").boundingBox())!.x), 700);
  assert.ok(await until(() => (kept()["ui.area"] as { dashWidth: number }).dashWidth === 700, 5000), "the width kept");
  assert.ok(await sizeIs(1300, 900));
  // 560: narrower than 640, wider than 480
  await page.mouse.move(x + 260, y);
  await page.mouse.down();
  await page.mouse.move(x + 120, y, { steps: 4 });
  await page.mouse.up();
  assert.ok(await until(async () => (await classes()) === "dash-max-640", 5000), await classes());
  // a double-click: its first width back
  const at = (await sash.boundingBox())!;
  await page.mouse.dblclick(at.x + at.width / 2, y);
  assert.ok(await until(async () => Math.round((await page.locator("#area").boundingBox())!.x) === 440, 5000));
  assert.equal(await classes(), "dash-max-640 dash-max-480");
  assert.equal(await readout(), "narrow");
  assert.ok(await until(() => (kept()["ui.area"] as { dashWidth: number }).dashWidth === 440, 5000));
  // the dashboard alone, made wider than the rules: wide, as the media rules were (both clients alike)
  await page.keyboard.press("Control+B");
  await page.keyboard.press("Control+B");
  assert.ok(await until(async () => (await view()) === "dashboard", 10000));
  assert.equal(await classes(), "dash-max-640 dash-max-480", "the dashboard alone, 440 wide");
  await setSize(800, 780);
  assert.ok(await until(async () => (await classes()) === "", 5000), await classes());
  assert.equal(await readout(), "wide");
});

// The page starts with the area as the app keeps it (its config): its first frame already in its view, the dashboard
// at its width beside the area, before any appArea (held back from the page here, after a reload)
test("the page starts in the view kept, its first frame the view's, before any appArea", skip, async () => {
  await page.addInitScript(() => {
    addEventListener("message", (e) => {
      if ((e.data as { type?: unknown } | null)?.type === "appArea") e.stopImmediatePropagation();
    }, true);
    // (the first frame that draws the dashboard's page: #root there)
    const w = window as unknown as { firstFrame?: unknown };
    const look = () => {
      const root = document.getElementById("root");
      if (!root) return requestAnimationFrame(look);
      const html = document.documentElement;
      const area = document.getElementById("area");
      w.firstFrame = {
        classes: [...html.classList].filter((c) => /^(area|dash-max)-/.test(c)).sort(),
        dashWidth: html.style.getPropertyValue("--dash-w"),
        root: Math.round(root.getBoundingClientRect().width),
        area: area ? Math.round(area.getBoundingClientRect().x) : null,
      };
    };
    requestAnimationFrame(look);
  });
  const firstFrame = async () => {
    await page.reload();
    await page.waitForFunction(() => (window as unknown as { firstFrame?: unknown }).firstFrame !== undefined, undefined, { timeout: 30000 });
    return page.evaluate(() => (window as unknown as { firstFrame: unknown }).firstFrame);
  };
  // the area alone kept (Ctrl+B to it, the window at its size)
  for (let i = 0; i < 3 && (await view()) !== "area"; i++) await page.keyboard.press("Control+B");
  assert.ok(await until(async () => (await view()) === "area", 10000));
  assert.ok(await until(() => (kept()["ui.area"] as { view: string }).view === "area", 5000));
  assert.deepEqual(await firstFrame(), { classes: ["area-area"], dashWidth: "440px", root: 0, area: 0 });
  await page.locator("#area .area-empty").waitFor({ timeout: 10000 });
  // both kept (from this page, which gets no appArea: its own switches)
  await page.keyboard.press("Control+B");
  await page.keyboard.press("Control+B");
  assert.ok(await until(() => (kept()["ui.area"] as { view: string }).view === "both", 5000));
  const both = await firstFrame() as { classes: string[]; dashWidth: string; root: number; area: number };
  assert.deepEqual([both.classes, both.dashWidth, both.area], [["area-both", "dash-max-480", "dash-max-640"], "440px", 440]);
  assert.ok(both.root >= 425 && both.root <= 440, `the dashboard ${both.root} wide`);
});
