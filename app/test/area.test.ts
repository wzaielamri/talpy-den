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
import { after, before, describe, test } from "node:test";
import type { ElectronApplication, Locator, Page } from "playwright-core";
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

// ---------------------------------------------------------------- tiles (Task 19c)

// Talpy Chat in the dashboard's window: Add to the chat area (any chat's ⋯) puts the chat in a tile beside the dashboard,
// a Talpy Chat view on the dashboard's page (vscode/webview/area/tiles.ts), its Pane the core's second one for that chat
// (its own window may be open too: one draft for both). Keys act only in the tile with the keyboard; Ctrl+W closes it, the
// others filling its place; a core that's killed takes the tiles' views with it, and they come back where they were. Two of
// the made-up chats run here (support/world.ts live), each waiting for a permission its hook asked for (ask), which
// Talpy Den answers through the hook's request (world.answers(): what pane.py wrote there)
describe("tiles", () => {
  const SHORT = "b0000000-0000-4000-8000-000000000001"; // (fake_chats.py's ids: "Bench short chat", "Bench long chat")
  const LONG = "b0000000-0000-4000-8000-000000000002";
  let tw: World | undefined;
  let tiles: ElectronApplication;
  let dash: Page;

  before(async () => {
    if ("skip" in shown) return;
    await world?.dispose(); // (one app at a time: the views' tests are done)
    world = undefined;
    tw = await makeWorld(shown.kind, { chats: true, live: [{ id: SHORT, state: "waiting", ask: true }, { id: LONG, state: "waiting", ask: true }] });
    tiles = await tw.launch();
    dash = await tiles.firstWindow();
    await dash.locator("div.session button.session-name", { hasText: "Bench long chat" }).waitFor({ timeout: 60000 });
    // (the headless platform's window is made at its minimum: the size AppPages made it, as a window manager would)
    await tiles.evaluate(() => {
      const win = (globalThis as { talpyDenTest?: { pages: { window?: { setSize(w: number, h: number): void } } } }).talpyDenTest!.pages.window!;
      win.setSize(440, 780);
    });
  }, { timeout: 180000 });

  after(async () => {
    await tw?.dispose();
  });

  const tile = (id: string) => dash.locator(`#area .area-tile[data-tile="|${id}"]`);
  const rowOf = (name: string) => dash.locator("div.session", { has: dash.locator("button.session-name", { hasText: name }) });
  const shownView = () => dash.evaluate(() => ["dashboard", "both", "area"].filter((v) => document.documentElement.classList.contains(`area-${v}`)).join(" "));
  const addToArea = async (name: string) => {
    await rowOf(name).locator("button.session-name").click({ button: "right" }); // (its row's menu, at the pointer)
    await dash.getByRole("menuitem", { name: "Add to the chat area" }).click();
  };
  const box = (of: Locator) => of.locator("textarea.pane-reply").first();
  const boxOf = (of: Locator) => of.locator(".area-tile-body").boundingBox();

  test("Add to the chat area shows the chat beside the dashboard, its conversation in the tile", skip, async () => {
    assert.equal(await shownView(), "dashboard");
    await addToArea("Bench short chat");
    assert.ok(await until(async () => (await shownView()) === "both", 10000), await shownView());
    await tile(SHORT).locator(".chat-view .pane-you").first().waitFor({ timeout: 60000 });
    assert.equal(await dash.locator("#area .area-tile").count(), 1);
    assert.equal((await tile(SHORT).locator(".area-frame-name").innerText()).trim(), "Bench short chat");
    assert.equal(await tile(SHORT).locator(".area-frame").getByRole("button", { name: "Close", exact: true }).getAttribute("title"), "Close (Ctrl+W)");
    // the whole area, beside the dashboard; kept (the chat as a tile keeps it: its id, not its state)
    const area = (await dash.locator("#area .area-body").boundingBox())!;
    const placed = (await tile(SHORT).boundingBox())!;
    assert.deepEqual([placed.x, placed.y, placed.width, placed.height].map(Math.round), [area.x, area.y, area.width, area.height].map(Math.round));
    assert.ok(await until(() => {
      const kept = (JSON.parse(fs.readFileSync(path.join(tw!.env.XDG_STATE_HOME!, "talpy-den", "app-state.json"), "utf8")) as Record<string, { root?: { tile?: { key: string; chat: object } } }>)["ui.area"];
      return kept?.root?.tile?.key === `|${SHORT}` && !("pid" in kept.root.tile.chat) && !("state" in kept.root.tile.chat);
    }, 5000), "kept in ui.area, by its id");
    // its own ⋯ has no Add to the chat area (it's there), but Open in its own window; nor its Talpy Chat's header's
    for (const more of [".area-frame .chat-menu-button", ".chat-view .chat-menu-button"]) {
      await tile(SHORT).locator(more).click();
      await dash.getByRole("menuitem", { name: "Open in its own window" }).waitFor({ timeout: 5000 });
      assert.equal(await dash.getByRole("menuitem", { name: "Add to the chat area" }).count(), 0, more);
      await dash.keyboard.press("Escape");
      assert.ok(await until(async () => (await dash.getByRole("menuitem", { name: "Open in its own window" }).count()) === 0, 5000));
    }
  });

  test("two tiles: Ctrl+F opens the find bar in the tile with the keyboard only; Alt+Y answers only that tile's chat", skip, async () => {
    await addToArea("Bench long chat");
    await tile(LONG).locator(".chat-view .pane-you").first().waitFor({ timeout: 60000 });
    const [left, right] = [(await boxOf(tile(SHORT)))!, (await boxOf(tile(LONG)))!];
    assert.ok(Math.round(left.x + left.width) <= Math.round(right.x) + 1, "the new tile on the right of the active one");
    // both ask: their prompts are shown
    for (const id of [SHORT, LONG]) await tile(id).locator(".ask-box").waitFor({ timeout: 60000 });
    assert.deepEqual(tw!.answers(), []);
    // the keyboard in the second
    await tile(LONG).locator(".pane-list").click({ position: { x: 20, y: 20 } });
    await dash.keyboard.press("Control+f");
    await tile(LONG).locator(".pane-find").waitFor({ timeout: 10000 });
    assert.equal(await tile(SHORT).locator(".pane-find").count(), 0, "not in the other tile");
    await dash.keyboard.press("Escape");
    assert.ok(await until(async () => (await tile(LONG).locator(".pane-find").count()) === 0, 5000), "Escape: its find bar closed");
    await tile(LONG).locator(".pane-list").click({ position: { x: 20, y: 20 } });
    await dash.keyboard.press("Alt+y");
    assert.ok(await until(() => tw!.answers().length > 0, 20000), "answered");
    await new Promise((done) => setTimeout(done, 1000));
    assert.deepEqual(tw!.answers().map((a) => [a.chat, (a.decision as { behavior?: string }).behavior]), [[LONG, "allow"]], "only that tile's chat");
  });

  test("a key in the dashboard reaches no tile", skip, async () => {
    const answers = tw!.answers().length;
    await rowOf("Bench short chat").locator("button.session-name").focus(); // (the keyboard in the dashboard: its row)
    for (const key of ["Control+f", "Alt+y", "Alt+n", "Control+Shift+b"]) await dash.keyboard.press(key);
    await new Promise((done) => setTimeout(done, 1500));
    for (const id of [SHORT, LONG]) {
      assert.equal(await tile(id).locator(".pane-find").count(), 0, `no find bar in ${id}`);
      assert.equal(await tile(id).locator(".pane-bookmarks").count(), 0, `no bookmarks in ${id}`);
    }
    assert.equal(tw!.answers().length, answers, "nothing answered");
    assert.equal(await dash.evaluate(() => document.activeElement?.closest(".area-tile") ?? null), null, "the keyboard stays in the dashboard");
    // the command menu there lists no Talpy Chat command; in a tile with the keyboard it does, as in a chat window, for
    // that tile (VS Code's palette follows the focus)
    const rows = () => dash.locator(".command-menu .quick-input-row .quick-input-label").allInnerTexts();
    await dash.keyboard.press("Control+Shift+P");
    await dash.locator(".command-menu .quick-input-row").first().waitFor({ timeout: 10000 });
    assert.deepEqual((await rows()).filter((r) => r.startsWith("Talpy Chat:")), [], "the dashboard's");
    await dash.keyboard.press("Escape");
    await tile(LONG).locator(".pane-list").click({ position: { x: 20, y: 20 } });
    await dash.keyboard.press("Control+Shift+P");
    await dash.locator(".command-menu .quick-input-row").first().waitFor({ timeout: 10000 });
    assert.ok((await rows()).includes("Talpy Chat: Find in the Chat"), (await rows()).join(" | "));
    await dash.keyboard.type("Find in the Chat");
    await dash.keyboard.press("Enter");
    await tile(LONG).locator(".pane-find").waitFor({ timeout: 10000 });
    assert.equal(await tile(SHORT).locator(".pane-find").count(), 0, "that tile's");
    await dash.keyboard.press("Escape");
    assert.ok(await until(async () => (await tile(LONG).locator(".pane-find").count()) === 0, 5000));
  });

  test("a tile's menus draw over the other tiles, inside the window; its overlays in it; its Copy only its own selection", skip, async () => {
    // a right-click near the left tile's right edge: its menu over the right tile, all of it in the window
    const list = tile(SHORT).locator(".pane-list");
    const at = (await list.boundingBox())!;
    await list.click({ button: "right", position: { x: at.width - 6, y: at.height - 30 } });
    const menu = dash.locator(".pane-edit-menu");
    await menu.waitFor({ timeout: 5000 });
    const m = (await menu.boundingBox())!;
    const size = await dash.evaluate(() => [innerWidth, innerHeight]);
    assert.ok(m.x >= 0 && m.y >= 0 && m.x + m.width <= size[0] && m.y + m.height <= size[1], `in the window: ${JSON.stringify(m)}`);
    assert.ok(m.x + m.width > at.x + at.width, "over the next tile");
    const top = await dash.evaluate(([x, y]) => !!document.elementFromPoint(x, y)?.closest(".pane-edit-menu"), [m.x + m.width - 4, m.y + m.height / 2]);
    assert.equal(top, true, "drawn over it");
    await dash.keyboard.press("Escape");
    assert.ok(await until(async () => (await menu.count()) === 0, 5000));
    // a selection in the left tile: the right tile's Copy has nothing to copy
    await dash.evaluate((id) => {
      const text = document.querySelector(`.area-tile[data-tile="|${id}"] .pane-you .pane-you-text`)!;
      getSelection()!.selectAllChildren(text);
    }, SHORT);
    await tile(LONG).locator(".pane-list").click({ button: "right", position: { x: 40, y: 40 } });
    await menu.waitFor({ timeout: 5000 });
    assert.equal(await menu.getByRole("menuitem", { name: /^Copy/ }).first().isDisabled(), true, "the other tile's selection isn't its own");
    await dash.keyboard.press("Escape");
    // ? in its empty box: the keys over its own view, not the window
    await box(tile(SHORT)).click();
    await dash.keyboard.press("?");
    const keys = tile(SHORT).locator(".pane-keys-at");
    await keys.waitFor({ timeout: 5000 });
    const [k, v] = [(await keys.boundingBox())!, (await tile(SHORT).locator(".chat-view").boundingBox())!];
    assert.deepEqual([k.x, k.y, k.width, k.height].map(Math.round), [v.x, v.y, v.width, v.height].map(Math.round), "over its view alone");
    assert.equal(await keys.getByText("Close the tile", { exact: true }).count(), 1, "Ctrl+W, a tile's");
    assert.equal(await keys.getByText("The next tile of the chat area, in order (with Shift: the one before)", { exact: true }).count(), 1);
    await dash.keyboard.press("Escape");
  });

  test("a tile and its window share the draft but not their scroll", skip, async () => {
    // its own window, from its frame's ⋯
    const opened = tiles.waitForEvent("window", { predicate: (p) => p.url().endsWith("/chat.html"), timeout: 30000 });
    await tile(LONG).locator(".area-frame .chat-menu-button").click();
    await dash.getByRole("menuitem", { name: "Open in its own window" }).click();
    const chat = await opened;
    // (the headless platform makes a window that's never shown at its minimum: the size AppChats made it, as a window
    // manager would)
    await tiles.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find((w) => w.getTitle().endsWith(" — Talpy Chat"))!.setSize(760, 860));
    await chat.waitForFunction(() => innerWidth === 760);
    await chat.locator(".pane-you").first().waitFor({ timeout: 60000 });
    assert.equal(await tile(LONG).count(), 1, "the tile stays");
    // typed in the tile: in the window's box too, and back
    await box(tile(LONG)).click();
    await box(tile(LONG)).pressSequentially("Check the parser");
    assert.ok(await until(async () => (await box(chat.locator("body")).inputValue()) === "Check the parser", 5000), await box(chat.locator("body")).inputValue());
    await box(chat.locator("body")).click();
    await chat.keyboard.press("End");
    await box(chat.locator("body")).pressSequentially(" first");
    assert.ok(await until(async () => (await box(tile(LONG)).inputValue()) === "Check the parser first", 5000), await box(tile(LONG)).inputValue());
    // each its own scroll: the tile scrolled to the top, the window where it was (at its end)
    const scroll = (p: Page, scope: string) => p.evaluate((s) => document.querySelector(`${s} .pane-list`)!.scrollTop, scope);
    const windowAt = await scroll(chat, "body");
    assert.ok(windowAt > 0, "the long chat, at its end");
    await dash.evaluate((id) => void (document.querySelector(`.area-tile[data-tile="|${id}"] .pane-list`)!.scrollTop = 0), LONG);
    // (typed in the tile again: where its caret was, its own, left there when the window's words came in)
    await box(tile(LONG)).pressSequentially(".");
    assert.ok(await until(async () => (await box(chat.locator("body")).inputValue()) === "Check the parser. first", 5000),
      `${await box(tile(LONG)).inputValue()} / ${await box(chat.locator("body")).inputValue()}`);
    assert.equal(await scroll(chat, "body"), windowAt, "the window's scroll as it was");
    assert.equal(await scroll(dash, `.area-tile[data-tile="|${LONG}"]`), 0, "the tile's as it was");
    // cleared in the window (sent, or Ctrl+K): the tile's box empty too
    await box(chat.locator("body")).fill("");
    assert.ok(await until(async () => (await box(tile(LONG)).inputValue()) === "", 5000));
    await chat.close();
  });

  test("Ctrl+W closes the tile with the keyboard, and the others fill its space", skip, async () => {
    const whole = (await dash.locator("#area .area-body").boundingBox())!;
    await tile(SHORT).locator(".pane-list").click({ position: { x: 20, y: 20 } });
    await dash.keyboard.press("Control+w");
    assert.ok(await until(async () => (await tile(SHORT).count()) === 0, 10000), "closed");
    const left = (await tile(LONG).boundingBox())!;
    assert.deepEqual([left.x, left.width].map(Math.round), [whole.x, whole.width].map(Math.round), "the other takes the area");
    // the dashboard has the keyboard: Ctrl+W closes nothing
    await rowOf("Bench long chat").locator("button.session-name").focus();
    await dash.keyboard.press("Control+w");
    await new Promise((done) => setTimeout(done, 500));
    assert.equal(await tile(LONG).count(), 1);
    // back, for the next test: Ctrl+Tab goes through the tiles in reading order
    await addToArea("Bench short chat");
    await tile(SHORT).locator(".chat-view .pane-you").first().waitFor({ timeout: 60000 });
    await tile(LONG).locator(".pane-list").click({ position: { x: 20, y: 20 } });
    const keyboardIn = () => dash.evaluate(() => document.activeElement?.closest(".area-tile")?.getAttribute("data-tile") ?? null);
    await dash.keyboard.press("Control+Tab");
    assert.ok(await until(async () => (await keyboardIn()) === `|${SHORT}`, 5000), String(await keyboardIn()));
    await dash.keyboard.press("Control+Shift+Tab");
    assert.ok(await until(async () => (await keyboardIn()) === `|${LONG}`, 5000), String(await keyboardIn()));
  });

  test("the tile with the keyboard is the one Add to the chat area splits", skip, async () => {
    // (room for three: the window wider, as you'd make it)
    await tiles.evaluate(() => {
      const win = (globalThis as { talpyDenTest?: { pages: { window?: { setSize(w: number, h: number): void } } } }).talpyDenTest!.pages.window!;
      win.setSize(1800, 900);
    });
    await dash.waitForFunction(() => innerWidth === 1800);
    const x = async (id: string) => Math.round((await tile(id).boundingBox())!.x);
    assert.ok((await x(LONG)) < (await x(SHORT)), "LONG left of SHORT, the one added last");
    // the keyboard in the left one: it's the area's active one, and it splits
    await tile(LONG).locator(".pane-list").click({ position: { x: 20, y: 20 } });
    const recent = dash.locator("button.recent-toggle").first();
    if ((await dash.locator("li.recent-item button.recent-name", { hasText: "Bench turn chat" }).count()) === 0) await recent.click();
    await dash.locator("li.recent-item button.recent-name", { hasText: "Bench turn chat" }).click({ button: "right" });
    await dash.getByRole("menuitem", { name: "Add to the chat area" }).click();
    const TURN = "b0000000-0000-4000-8000-000000000003";
    await tile(TURN).locator(".chat-view .pane-you").first().waitFor({ timeout: 60000 });
    const [l, t, r] = [await x(LONG), await x(TURN), await x(SHORT)];
    assert.ok(l < t && t < r, `split on the left one's right: ${l}, ${t}, ${r}`);
    // closed again (it has the keyboard: brought up), for the next test
    await tile(TURN).locator(".pane-list").click({ position: { x: 20, y: 20 } });
    await dash.keyboard.press("Control+w");
    assert.ok(await until(async () => (await tile(TURN).count()) === 0, 10000));
  });

  test("the core killed mid-session, the view \"area\": the tiles come back in their places", { ...skip, timeout: 120000 }, async () => {
    for (let i = 0; i < 3 && (await shownView()) !== "area"; i++) await dash.keyboard.press("Control+B");
    assert.ok(await until(async () => (await shownView()) === "area", 10000));
    const places = async () => Object.fromEntries(await Promise.all([SHORT, LONG].map(async (id) => [id, (await tile(id).boundingBox())!] as const)));
    await until(async () => (await tile(SHORT).boundingBox())!.x === 0, 5000);
    const before = await places();
    await dash.evaluate(() => document.querySelectorAll(".area-tile .chat-view").forEach((v) => v.setAttribute("data-before", "")));
    // half a reply in one of them, kept with it
    await box(tile(SHORT)).click();
    await box(tile(SHORT)).pressSequentially("Half a reply");
    await new Promise((done) => setTimeout(done, 400));
    // a crash: activate.py starts it again (Restart=on-failure); the app joins it again, the tiles' views went with it
    const started = () => tw!.core.out.filter((l) => l.startsWith("started "));
    const count = started().length;
    const pid = Number(started().at(-1)!.split(" ")[1]);
    process.kill(pid, "SIGKILL");
    assert.ok(await until(() => started().length > count, 30000), tw!.core.out.join(" | "));
    assert.ok(await until(async () => (await dash.locator(".area-tile .chat-view[data-before]").count()) === 0, 30000), "the views went");
    for (const id of [SHORT, LONG]) await tile(id).locator(".chat-view .pane-you").first().waitFor({ timeout: 60000 });
    assert.deepEqual(await places(), before, "where they were");
    assert.equal(await shownView(), "area");
    assert.ok(await until(async () => (await box(tile(SHORT)).inputValue()) === "Half a reply", 10000), "its draft with it");
    // the dashboard alone: the tiles stay, unseen (their surfaces not visible: the core reads nothing for them), and
    // seen again beside it
    const visible = () => tiles.evaluate((_electron, ids) => {
      const t = (globalThis as { talpyDenTest?: { tiles: { surfaceOf(k: string): { visible: boolean } | undefined } } }).talpyDenTest!.tiles;
      return ids.map((id) => t.surfaceOf(`|${id}`)?.visible ?? null);
    }, [SHORT, LONG]);
    assert.ok(await until(async () => JSON.stringify(await visible()) === "[true,true]", 10000), JSON.stringify(await visible()));
    await dash.keyboard.press("Control+B");
    assert.ok(await until(async () => (await shownView()) === "dashboard", 10000));
    assert.ok(await until(async () => JSON.stringify(await visible()) === "[false,false]", 10000), JSON.stringify(await visible()));
    assert.equal(await dash.locator(".area-tile .chat-view").count(), 2, "still there, drawing nothing");
    await dash.keyboard.press("Control+B");
    assert.ok(await until(async () => JSON.stringify(await visible()) === "[true,true]", 10000), JSON.stringify(await visible()));
  });
});
