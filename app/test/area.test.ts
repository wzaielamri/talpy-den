// The dashboard's window and its chat area in the real app, in real Electron (support/world.ts: a home with made-up
// chats, tools/bench/fake_chats.py; the app's core under activate.py), driven through Playwright's _electron as the
// smoke tests drive it. The window shows the dashboard, both or the chat area, one after the other on the toolbar's
// first button and Ctrl+B, each view at its own window size, the view and the sizes kept across a
// restart; beside the chat area the dashboard's narrow rules follow its own width, which VS Code's side bar's sash
// sets. Every window is offscreen and never shown (TALPY_DEN_APP_OFFSCREEN=1): the window's size is read from
// AppPages (globalThis.talpyDenTest).

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { pathToFileURL } from "node:url";
import { after, before, describe, test } from "node:test";
import { _electron, type ElectronApplication, type Locator, type Page } from "playwright-core";
import { APP, display, ELECTRON, makeWorld, until, type World } from "./support/world";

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
  // (a click opens its chat in its own window, as these tests have it: the chat area is the default, tested below)
  world = await makeWorld(shown.kind, { chats: true, settings: { chatOpensIn: "window" } });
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
// (the view switch shown: the dashboard's toolbar's while it's alone, else the chat area's bar's: area/ViewSwitch.tsx)
const viewButton = (name: "Dashboard" | "Dashboard and Chats" | "Chats") => page.locator(".view-switch:visible").getByRole("button", { name, exact: true });
const kept = () => JSON.parse(fs.readFileSync(path.join(world!.env.XDG_STATE_HOME!, "talpy-den", "app-state.json"), "utf8")) as Record<string, unknown>;
const EMPTY_LINE = "Drag a chat here to open it, or right-click a chat and choose Open in."; // (its chats open in their own window)
const EMPTY_LINE_CLICK = "Click a chat to open it here, or drag it here."; // (Open chats in: the chat area, the default)
// The area's inside, where its tiles are (its body's, inside the card's 1 px edge beside the dashboard), in a page
const insideOf = (p: Page) => p.evaluate(() => {
  const el = document.querySelector<HTMLElement>("#area .area-body")!;
  const b = el.getBoundingClientRect();
  return { x: b.left + el.clientLeft, y: b.top + el.clientTop, width: el.clientWidth, height: el.clientHeight };
});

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

test("Ctrl+B and the view switch go through dashboard, both and the chat area, and the view is kept after a restart", skip, async () => {
  assert.ok(await until(async () => (await view()) === "dashboard", 10000), await view());
  assert.ok(await sizeIs(440, 780), JSON.stringify(await windowSize()));
  assert.equal(await page.locator("#area").count(), 0, "no chat area drawn while it isn't shown");
  // (the window takes the size it's asked for a moment later, as a window manager may: 150 ms, so the frames between
  // the page's switch and the window's resize are there to see, well inside the page's SWITCH_WAIT_MS (500) even on a
  // loaded machine (300 ms could flake); the headless platform's would come at once)
  await app.evaluate(() => {
    const win = (globalThis as { talpyDenTest?: { pages: { window?: { setBounds(b: unknown): void } } } }).talpyDenTest!.pages.window!;
    const set = win.setBounds.bind(win);
    win.setBounds = (b: unknown) => void setTimeout(() => set(b), 150);
  });
  // the button: both, the dashboard at its first width beside the empty area, the window widened by a chat window's
  // width (1200 × 860 the first time); meanwhile the dashboard keeps its width, never squeezed beside the area
  // into the window it had alone: the window growing shows the area
  const pressed = () => page.locator(".view-switch:visible > button[aria-pressed=true]").evaluateAll((all) => all.map((b) => b.getAttribute("aria-label")));
  assert.deepEqual(await pressed(), ["Dashboard"], "the view shown, pressed");
  const toBoth = await framesOf(async () => {
    await viewButton("Dashboard and Chats").click();
    assert.ok(await until(async () => (await view()) === "both", 10000), await view());
    assert.ok(await sizeIs(1200, 860), JSON.stringify(await windowSize()));
  });
  // the view switch, beside the dashboard: the window's own title bar's, at its top right, before the
  // window's three buttons (138 px); the toolbar's none
  assert.equal(await page.locator(".view-title .view-switch").count(), 0, "the dashboard's toolbar has none beside the area");
  const atTopRight = async (name: "Dashboard" | "Dashboard and Chats" | "Chats", width: number) => {
    const box = (await page.locator("#titlebar .view-switch").boundingBox())!;
    const end = box.x + box.width;
    assert.ok(end <= width - 138 && end > width - 160 && box.y < 35, `at the window's top right, before its buttons: ${JSON.stringify(box)}`);
    assert.deepEqual(await pressed(), [name]);
  };
  await atTopRight("Dashboard and Chats", 1200);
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
  assert.deepEqual(await area.locator(".area-body").evaluate((b) => [Math.round(b.getBoundingClientRect().left), getComputedStyle(b).borderLeftWidth,
    getComputedStyle(b).borderTopLeftRadius]), [0, "0px", "0px"], "alone: no gutter and no card (VS Code's cards float beside a part)");
  assert.equal(await page.locator(".area-sash").count(), 0, "no sash");
  assert.ok(await sizeIs(1200, 860), "the area alone, the first time: both's size");
  // alone, the title bar has the view switch, where it was beside the dashboard (the window's top right), its tooltips
  // with Ctrl+B; Dashboard goes to the dashboard alone, at its own size, the area hidden; meanwhile the dashboard is
  // never drawn over the window that held the area
  await atTopRight("Chats", 1200);
  const own = viewButton("Dashboard");
  assert.equal(await own.getAttribute("title"), "Dashboard\nCtrl+B: the next view");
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
  await viewButton("Dashboard and Chats").click();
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

// A right-click on the chat area's ground, its bar, or the dashboard's empty space gives the three views as one choice,
// the one shown checked (a switch only near the chat options is easily missed); a row's right-click is still its
// chat's menu
test("a right-click on the area's ground, its bar or the dashboard's empty space offers the three views", skip, async () => {
  assert.ok(await until(async () => (await view()) === "both", 10000), await view());
  const menuRows = () => page.locator(".toolbar-menu [role=menuitemcheckbox]").evaluateAll((all) => all.map((b) => [b.textContent, b.getAttribute("aria-checked")]));
  const rightClick = async (selector: string) => {
    const box = (await page.locator(selector).first().boundingBox())!;
    await page.mouse.click(box.x + box.width / 2, box.y + box.height - 4, { button: "right" });
    await page.locator(".toolbar-menu").waitFor({ timeout: 5000 });
  };
  const pick = async (name: string) => {
    await page.locator(".toolbar-menu").getByRole("menuitemcheckbox", { name, exact: true }).click();
    assert.equal(await page.locator(".toolbar-menu").count(), 0, "closed");
  };
  try {
    await rightClick("#area .area-empty");
    assert.deepEqual(await menuRows(), [["Dashboard", "false"], ["Dashboard and Chats", "true"], ["Chats", "false"]]);
    await pick("Chats");
    assert.ok(await until(async () => (await view()) === "area", 10000), await view());
    // (the window's own title bar's: the views, then the window's own items)
    await rightClick("#titlebar .window-title");
    assert.deepEqual(await menuRows(), [["Dashboard", "false"], ["Dashboard and Chats", "false"], ["Chats", "true"]]);
    assert.deepEqual(await page.locator(".toolbar-menu [role=menuitem]").allTextContents(), ["Minimize", "Maximize", "Close"]);
    await pick("Dashboard");
    assert.ok(await until(async () => (await view()) === "dashboard", 10000), await view());
    await rightClick(".view-title-label");
    assert.deepEqual((await menuRows()).find((r) => r[1] === "true"), ["Dashboard", "true"]);
    await page.keyboard.press("Escape");
    assert.ok(await until(async () => (await page.locator(".toolbar-menu").count()) === 0, 5000));
    // not on a button (nor a row, a link, a field: theirs or nothing)
    await page.locator("button.recent-toggle").first().click({ button: "right" });
    await page.waitForTimeout(300);
    assert.equal(await page.locator(".toolbar-menu").count(), 0, "a button's right-click: no views' menu");
  } finally {
    if ((await view()) !== "both") await viewButton("Dashboard and Chats").click();
    assert.ok(await until(async () => (await view()) === "both", 10000), await view());
  }
});

// Beside the area the dashboard's … menu and its submenus draw over the area: the toolbar is in the dashboard's sticky
// top bar, a layer of its own (z-index 2 in the page), so what of them went past the dashboard's edge was under the
// area: a submenu beside the … menu, and at a narrow dashboard the … menu's own right side
test("beside the area the dashboard's … menu and its submenus draw over it", skip, async () => {
  for (let i = 0; i < 3 && (await view()) !== "both"; i++) await page.keyboard.press("Control+B");
  assert.ok(await until(async () => (await view()) === "both", 10000), await view());
  // (each menu shown: whether what's drawn at its right edge, near its top, is the menu)
  const onTop = () => page.evaluate(() => [...document.querySelectorAll<HTMLElement>(".toolbar-menu")].map((m) => {
    const r = m.getBoundingClientRect();
    return { past: Math.round(r.right - document.body.getBoundingClientRect().right), seen: !!document.elementFromPoint(r.right - 4, r.top + 14)?.closest(".toolbar-menu") };
  }));
  const more = page.locator('#root button[aria-label^="More Actions"]').first();
  const kept = await page.evaluate(() => document.documentElement.style.getPropertyValue("--dash-w")); // (the page's own)
  try {
    await more.click();
    await page.locator(".toolbar-menu [data-sub]").first().hover();
    await page.locator(".toolbar-submenu").waitFor({ timeout: 5000 });
    const wide = await onTop();
    assert.ok(wide[1].past > 0, JSON.stringify(wide));                 // (the submenu: beside the menu, past the dashboard)
    assert.deepEqual(wide.map((m) => m.seen), [true, true], JSON.stringify(wide));
    await page.keyboard.press("Escape");
    await page.keyboard.press("Escape");
    await page.evaluate(() => document.documentElement.style.setProperty("--dash-w", "290px"));
    await more.click();
    await page.locator(".toolbar-menu").waitFor({ timeout: 5000 });
    const narrow = await onTop();
    assert.ok(narrow[0].past > 0, JSON.stringify(narrow));               // (the … menu wider than the dashboard)
    assert.deepEqual(narrow.map((m) => m.seen), [true], JSON.stringify(narrow));
  } finally {
    await page.keyboard.press("Escape");
    await page.evaluate((w) => w ? document.documentElement.style.setProperty("--dash-w", w) : document.documentElement.style.removeProperty("--dash-w"), kept);
  }
});

// VS Code 1.147's modern UI floats its parts as cards on a 4 px gutter (its workbench's floating-panels): beside the
// area the dashboard is its side bar's card, the area its editor part's, the gutter between them the shell's ground
// (modernUI.shellBackground; modernUI.inactiveShellBackground while the window has no focus, as its title bar part sets
// it); each card's corners where it meets the gutter 8 px (primarySideBar.cornerRadius, editorArea.cornerRadius), what's
// past them cut, each card's edge its border (surface.border, editor.border); the dashboard's sash in the gutter
// (floating-panels translates it half the gutter). The area alone has no gutter (the test above)
test("beside the dashboard the area floats as VS Code's editor card on a 4 px gutter, the dashboard as its side bar's card", skip, async () => {
  for (let i = 0; i < 3 && (await view()) !== "both"; i++) await page.keyboard.press("Control+B");
  assert.ok(await until(async () => (await view()) === "both", 10000), await view());
  await page.locator("#area .area-empty").waitFor({ timeout: 10000 });
  const color = (name: string) => page.evaluate((v) => {
    const probe = document.createElement("span");
    probe.style.color = `var(${v})`;
    document.body.append(probe);
    const c = getComputedStyle(probe).color;
    probe.remove();
    return c;
  }, name);
  const look = () => page.evaluate(() => {
    const area = document.getElementById("area")!;
    const body = area.querySelector(".area-body")!;
    const css = (e: Element) => getComputedStyle(e);
    const across = (e: Element) => [Math.round(e.getBoundingClientRect().left), Math.round(e.getBoundingClientRect().right)];
    const [b, d] = [css(body), css(document.body)];
    return {
      area: across(area), body: across(body), gutter: css(area).backgroundColor, behind: css(document.documentElement).backgroundColor,
      card: [b.borderLeftWidth, b.borderLeftStyle, b.borderLeftColor, b.borderTopLeftRadius, b.borderBottomLeftRadius, b.borderTopRightRadius, b.overflow],
      dash: [d.borderRightWidth, d.borderRightStyle, d.borderRightColor, d.borderTopRightRadius, d.borderBottomRightRadius, d.borderTopLeftRadius],
    };
  });
  const width = await page.evaluate(() => innerWidth);
  await page.evaluate(() => window.dispatchEvent(new Event("focus"))); // (the window with the focus, as the window manager says)
  const l = await look();
  assert.deepEqual(l.area, [440, width], "the area's place from the dashboard's edge");
  assert.deepEqual(l.body, [444, width], "its card 4 px in: the gutter");
  const shell = await color("--vscode-modernUI-shellBackground");
  assert.equal(l.gutter, shell, "the gutter in the shell's ground");
  assert.equal(l.behind, shell, "and behind the dashboard's round corners");
  assert.deepEqual(l.card, ["1px", "solid", await color("--vscode-editor-border"), "8px", "8px", "0px", "hidden"], "the area's card");
  assert.deepEqual(l.dash, ["1px", "solid", await color("--vscode-surface-border"), "8px", "8px", "0px"], "the dashboard's card");
  // the window without the focus: the shell's inactive ground; back
  await page.evaluate(() => window.dispatchEvent(new Event("blur")));
  const inactive = await color("--vscode-modernUI-inactiveShellBackground");
  assert.ok(await until(async () => (await look()).gutter === inactive, 5000), (await look()).gutter);
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  assert.ok(await until(async () => (await look()).gutter === shell, 5000), (await look()).gutter);
  // the sash, VS Code's 4 px, over the gutter
  const sash = (await page.locator(".area-sash").boundingBox())!;
  assert.deepEqual([Math.round(sash.x), Math.round(sash.width)], [440, 4]);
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
  // (set by a ResizeObserver on #root, which the page calls at its next frame: a read that makes the layout, as a
  // locator's box does, can come between the new width and the classes, so each read after a change waits for them)
  const classes = () => page.evaluate(() => ["dash-max-640", "dash-max-480"].filter((c) => document.documentElement.classList.contains(c)).join(" "));
  assert.ok((await windowSize()).width > 640, "a window wider than the rules' widths");
  assert.ok(await until(async () => (await classes()) === "dash-max-640 dash-max-480", 5000), await classes());
  assert.equal(await readout(), "narrow", "the dashboard is 440 wide");
  // the sash: hovered, after VS Code's delay, in sash.hoverBorder
  const sash = page.locator(".area-sash");
  const box = (await sash.boundingBox())!;
  assert.deepEqual([Math.round(box.width), Math.round(box.x + box.width / 2)], [4, 442], "VS Code's 4 px, over the 4 px gutter at the dashboard's edge");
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
  assert.ok(await until(async () => (await classes()) === "dash-max-640 dash-max-480", 5000), await classes());
  assert.equal(await readout(), "narrow");
  assert.ok(await until(() => (kept()["ui.area"] as { dashWidth: number }).dashWidth === 440, 5000));
  // the dashboard alone, made wider than the rules: wide, as the media rules were (both clients alike)
  await page.keyboard.press("Control+B");
  await page.keyboard.press("Control+B");
  assert.ok(await until(async () => (await view()) === "dashboard", 10000));
  assert.ok(await until(async () => (await classes()) === "dash-max-640 dash-max-480", 5000), `the dashboard alone, 440 wide: ${await classes()}`);
  await setSize(800, 780);
  assert.ok(await until(async () => (await classes()) === "", 5000), await classes());
  assert.equal(await readout(), "wide");
});

// The page starts with the area as the app keeps it (its config): its first frame already in its view, the dashboard
// at its width beside the area, before any appArea (held back from the page here, after a reload)
// Two quick switches whose resizes land out of order: both, then the area alone and at once the dashboard alone, the
// window taking each size 300 ms late (the first test's setBounds: as a window manager may), so the area's size lands
// while the dashboard's switch waits for its own. That late resize ends no hold: the dashboard is never drawn over the
// window that held the area, only at its column's width till its own size lands (main.tsx, area/layout.ts switchLanded)
test("two quick switches: a resize that lands late never ends the next switch's hold", skip, async () => {
  for (let i = 0; i < 3 && (await view()) !== "both"; i++) await page.keyboard.press("Control+B");
  assert.ok(await until(async () => (await view()) === "both", 10000));
  assert.ok(await sizeIs(1300, 900), JSON.stringify(await windowSize()));
  // (the window takes the area's size 200 ms late and the dashboard's 400 ms late, both within the page's wait for a
  // switch's size: the area's lands while the dashboard's switch waits)
  await app.evaluate(() => {
    const win = (globalThis as { talpyDenTest?: { pages: { window?: { setBounds(b: unknown): void; lateBounds?: unknown } } } }).talpyDenTest!.pages.window!;
    const set = win.setBounds.bind(win);
    const delays = [200, 400];
    win.lateBounds = set;
    win.setBounds = (b: unknown) => void setTimeout(() => set(b), delays.shift() ?? 0);
  });
  let frames: Frame[];
  try {
    frames = await framesOf(async () => {
      await page.keyboard.press("Control+B");
      await page.keyboard.press("Control+B");
      assert.ok(await until(async () => (await view()) === "dashboard", 10000), await view());
      assert.ok(await sizeIs(800, 780), JSON.stringify(await windowSize()));
    });
  } finally {
    await app.evaluate(() => {
      const win = (globalThis as { talpyDenTest?: { pages: { window?: { setBounds(b: unknown): void; lateBounds?: (b: unknown) => void } } } }).talpyDenTest!.pages.window!;
      if (win.lateBounds) win.setBounds = win.lateBounds;
    });
  }
  assert.ok(frames.some((f) => f.window === 1200), `the area's size landed meanwhile: ${JSON.stringify(frames.map((f) => f.window))}`);
  assert.deepEqual(frames.filter((f) => f.root > 0 && f.window > 800 && f.root > 440), [], "never drawn wider than its column till its own size");
  assert.ok(frames.some((f) => f.window === 800 && f.root >= 785), "then the dashboard alone's width");
});

// A window that won't take the view's size (maximized; a tiling window manager): the app
// says so (viewSwitchFixed, from its AppPages.setView) and the page ends the switch at once, the layout the window's as
// it is, rather than holding the dashboard as a column SWITCH_WAIT_MS (500 ms) and then snapping. Meanwhile the strip
// the held dashboard leaves is the shell's ground, as beside the area (it was the page's), seen in
// Dark+, where the two differ
test("a switch the window won't resize for ends at once on the app's word; the strip beside it meanwhile the shell's", skip, async () => {
  for (let i = 0; i < 3 && (await view()) !== "area"; i++) await page.keyboard.press("Control+B");
  assert.ok(await until(async () => (await view()) === "area", 10000));
  await page.waitForFunction(() => !document.documentElement.classList.contains("area-switching"), undefined, { timeout: 5000 });
  // (the window keeps its size, as a maximized one does: its setBounds does nothing)
  await app.evaluate(() => {
    const win = (globalThis as { talpyDenTest?: { pages: { window?: { setBounds(b: unknown): void; keptBounds?: unknown } } } }).talpyDenTest!.pages.window!;
    win.keptBounds = win.setBounds.bind(win);
    win.setBounds = () => undefined;
  });
  const theme = await page.evaluate(() => document.documentElement.dataset.theme ?? "");
  try {
    await page.evaluate(() => void (document.documentElement.dataset.theme = "dark-plus"));
    await page.keyboard.press("Control+B");
    assert.ok(await until(async () => (await view()) === "dashboard", 10000));
    const now = await page.evaluate(() => {
      const html = document.documentElement;
      const probe = document.createElement("span");
      probe.style.color = html.classList.contains("area-unfocused") ? "var(--vscode-modernUI-inactiveShellBackground)" : "var(--vscode-modernUI-shellBackground)";
      document.body.append(probe);
      const shell = getComputedStyle(probe).color;
      probe.style.color = "var(--vscode-sideBar-background)";
      const side = getComputedStyle(probe).color;
      probe.remove();
      return { held: html.classList.contains("area-switching"), ground: getComputedStyle(html).backgroundColor, shell, side };
    });
    assert.equal(now.held, true, "held, the window's resize awaited");
    assert.notEqual(now.shell, now.side, "(Dark+: the two differ)");
    assert.equal(now.ground, now.shell, "the strip beside it the shell's ground");
    const ended = await page.evaluate(() => new Promise<boolean>((done) => {
      window.postMessage({ type: "viewSwitchFixed" }, "*");
      setTimeout(() => done(document.documentElement.classList.contains("area-switching")), 100);
    }));
    assert.equal(ended, false, "ended at once on the app's word, not after 500 ms");
  } finally {
    await page.evaluate((t) => void (t ? (document.documentElement.dataset.theme = t) : delete document.documentElement.dataset.theme), theme);
    await app.evaluate(() => {
      const win = (globalThis as { talpyDenTest?: { pages: { window?: { setBounds(b: unknown): void; keptBounds?: (b: unknown) => void } } } }).talpyDenTest!.pages.window!;
      if (win.keptBounds) win.setBounds = win.keptBounds;
    });
  }
});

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

// ---------------------------------------------------------------- the app's own title bar

// The app draws its windows' title bars (src/main/titleBar.ts, vscode/webview/components/TitleBar.tsx and
// WindowControls.tsx), as VS Code's custom title bar on Linux: the Title bar setting's default. Its drag regions are the
// page's (Chromium's -webkit-app-region), which only a desktop drags the window by: moving, snapping and a double-click's
// maximize can only be tried on a real desktop. Here: what the page draws and where, what it says the window is, what
// the window does for its buttons and its menu (offscreen, the window manager's part said as PageWindow says it), and
// the desktop's right-click on the drag region (Electron's system-context-menu, emitted as Electron would)
const regionOf = (p: Page, selector: string) => p.evaluate((s) => {
  const el = document.querySelector(s);
  return el ? getComputedStyle(el).getPropertyValue("-webkit-app-region") : "missing";
}, selector);
// (the dashboard's window, or a chat's; whether the desktop's own menu was kept from showing)
const systemMenu = (which: "dashboard" | "chat") => app.evaluate(({ BrowserWindow }, w) => {
  const win = BrowserWindow.getAllWindows().find((b) => (w === "chat" ? b.getTitle().endsWith(" — Talpy Chat") : b.getTitle() === "Talpy Den"))!;
  let prevented = false;
  win.emit("system-context-menu", { preventDefault: () => void (prevented = true) }, { x: 0, y: 0 });
  return prevented;
}, which);

test("the dashboard draws its own title bar: its icon, its title, the view switch and the window's buttons, the page under it", skip, async () => {
  await viewButton("Dashboard and Chats").click().catch(() => undefined);
  assert.ok(await until(async () => (await view()) === "both", 10000), await view());
  const bar = page.locator("#titlebar .titlebar");
  await bar.waitFor({ timeout: 10000 });
  assert.equal(await page.evaluate(() => document.documentElement.classList.contains("app-titled")), true);
  assert.equal(await bar.locator(".window-title").innerText(), "Talpy Den · Chat area · empty");
  assert.equal(await bar.locator(".window-appicon img").count(), 1, "Talpy Den's icon");
  assert.deepEqual(await bar.locator(".window-icon").evaluateAll((all) => all.map((b) => b.getAttribute("aria-label"))), ["Minimize", "Maximize", "Close"]);
  // across the window's top, 35 px; the page under it: the dashboard's body and the area from 35 px down, and the
  // dashboard's scroll its body's, so the bar never scrolls
  const width = await page.evaluate(() => innerWidth);
  assert.deepEqual(await bar.evaluate((b) => { const r = b.getBoundingClientRect(); return [r.x, r.y, r.width, r.height]; }), [0, 0, width, 35]);
  assert.deepEqual(await page.evaluate(() => [document.body.getBoundingClientRect().top, document.getElementById("area")!.getBoundingClientRect().top]), [35, 35]);
  assert.equal(await page.locator("#area .area-bar").count(), 0, "no bar of the area's own");
  // what drags the window and what takes clicks: the drag region over the bar, its switch and its buttons not, nor its
  // top 4 px (its top edge resizes the window)
  assert.equal(await regionOf(page, ".titlebar-drag-region"), "drag");
  for (const s of ["#titlebar .view-switch", "#titlebar .window-controls-container", ".titlebar-container > .resizer"]) assert.equal(await regionOf(page, s), "no-drag", s);
  // its buttons: Maximize, then Restore (the resizer gone while it's maximized), each as the window says it is
  const maxButton = bar.locator(".window-icon.window-max-restore");
  await maxButton.click();
  assert.ok(await until(async () => (await maxButton.getAttribute("aria-label")) === "Restore", 5000));
  assert.equal(await page.locator(".titlebar-container > .resizer").isVisible(), false);
  await maxButton.click();
  assert.ok(await until(async () => (await maxButton.getAttribute("aria-label")) === "Maximize", 5000));
  assert.equal(await page.locator(".titlebar-container > .resizer").isVisible(), true);
  // Minimize: the window minimized, its page told it isn't seen; brought up again (the tray's way)
  const shown = () => app.evaluate(() => (globalThis as { talpyDenTest?: { pages: { visible: boolean } } }).talpyDenTest!.pages.visible);
  await bar.locator(".window-icon.window-minimize").click();
  assert.ok(await until(async () => (await shown()) === false, 5000), "minimized");
  await app.evaluate(() => void (globalThis as { talpyDenTest?: { pages: { show(): Promise<void> } } }).talpyDenTest!.pages.show());
  assert.ok(await until(shown, 5000), "shown again");
  // the desktop's right-click on its drag region: its menu (not the desktop's), the views then the window's
  const menu = page.locator(".toolbar-menu");
  assert.equal(await systemMenu("dashboard"), true, "the desktop's menu kept from showing");
  await menu.waitFor({ timeout: 5000 });
  const views = () => menu.locator("[role=menuitemcheckbox]").evaluateAll((all) => all.map((b) => [b.textContent, b.getAttribute("aria-checked")]));
  assert.deepEqual(await views(), [["Dashboard", "false"], ["Dashboard and Chats", "true"], ["Chats", "false"]]);
  assert.deepEqual(await menu.locator("[role=menuitem]").allTextContents(), ["Minimize", "Maximize", "Close"]);
  await menu.getByRole("menuitemcheckbox", { name: "Chats", exact: true }).click();
  assert.ok(await until(async () => (await view()) === "area", 10000), await view());
  assert.equal(await bar.locator(".window-title").innerText(), "Talpy Den · Chat area · empty");
  // a right-click on it in the page (its title here) the same; the dashboard alone: its title is the app's name alone
  await bar.locator(".window-title").click({ button: "right" });
  await menu.waitFor({ timeout: 5000 });
  await menu.getByRole("menuitemcheckbox", { name: "Dashboard", exact: true }).click();
  assert.ok(await until(async () => (await view()) === "dashboard", 10000), await view());
  assert.equal(await bar.locator(".window-title").innerText(), "Talpy Den");
  assert.equal(await page.locator(".view-title .view-switch").count(), 0, "the switch is the bar's, not the toolbar's");
  await viewButton("Dashboard and Chats").click();
  assert.ok(await until(async () => (await view()) === "both", 10000), await view());
});

// The title is in VS Code's command centre, a search box in the bar: a click on it, Ctrl+P, or Ctrl+F in the dashboard
// opens Find a Chat with its field exactly where the box was (nothing shifts), the box hidden meanwhile, and no title
// row above it; its Fold all / Unfold all in the field, at its end; Enter on what it hasn't searched yet searches, and
// Find a Chat stays open; the toolbar has no search button of its own. The box in the window's middle, so Find a
// Chat's list is where every other pick list is, and as wide (all that comes down from the top in one place)
test("the title bar's search box opens Find a Chat in its place, its field where the box is", skip, async () => {
  const was = await page.evaluate(() => [innerWidth, innerHeight]);
  await setSize(1000, 780);
  await page.waitForFunction(() => innerWidth === 1000);
  const bar = page.locator("#titlebar .titlebar");
  await bar.waitFor({ timeout: 10000 });
  const box = bar.locator(".command-center");
  assert.equal(await box.getAttribute("aria-label"), "Find a Chat… (Ctrl+P)");
  assert.equal(await box.locator(".window-title").innerText(), await bar.locator(".window-title").innerText(), "the window's title in it");
  assert.equal(await regionOf(page, "#titlebar .command-center"), "no-drag");
  const b = (await box.boundingBox())!;
  assert.equal(Math.round(b.height), 22);
  assert.ok(b.x > 35 && b.x + b.width < (await bar.locator(".titlebar-right").boundingBox())!.x, JSON.stringify(b));
  assert.ok(Math.abs(b.x + b.width / 2 - 500) <= 1, `in the window's middle: ${JSON.stringify(b)}`);
  assert.equal(await page.locator(".app-toolbar button[aria-label^='Find a Chat']").count(), 0, "not in the toolbar too");
  const find = page.locator(".quick-input[aria-label='Find a Chat']");
  const field = find.locator(".quick-input-box");
  const rect = (l: ReturnType<typeof page.locator>) => l.evaluate((e) => { const r = e.getBoundingClientRect(); return [r.x, r.y, r.width, r.height].map(Math.round); });
  const at = await rect(box);
  for (const [how, open] of [["a click", () => box.click()], ["Ctrl+P", () => page.keyboard.press("Control+p")],
                             ["Ctrl+F", () => page.keyboard.press("Control+f")]] as const) {
    await open();
    await find.waitFor({ timeout: 10000 });
    assert.deepEqual(await rect(field), at, `${how}: its field where the box is`);
    assert.equal(await find.locator(".quick-input-titlebar").count(), 0, `${how}: no title row`);
    const list = (await find.boundingBox())!;
    assert.ok(list.y >= 0, "inside the window");
    // (every other pick list: in the middle, min(600, 62vw) + 2 wide, as VS Code's quick input)
    assert.ok(Math.abs(list.x + list.width / 2 - 500) <= 1 && Math.abs(list.width - 602) <= 1, `${how}: where every pick list is: ${JSON.stringify(list)}`);
    assert.equal(await regionOf(page, ".quick-input"), "no-drag");
    assert.equal(await box.evaluate((e) => getComputedStyle(e).visibility), "hidden", "the box hidden under it");
    assert.equal(await page.evaluate(() => document.activeElement?.classList.contains("quick-input-box")), true, "typing goes in");
    if (how === "a click") {
      // what's found under headings: Fold all / Unfold all in the field, at its end, its field still the box's
      await page.keyboard.type("bench");
      const fold = find.locator(".quick-input-filter .quick-input-button");
      await fold.first().waitFor({ timeout: 20000 });
      const [f, b] = [(await field.boundingBox())!, (await fold.first().boundingBox())!];
      assert.ok(b.x > f.x + f.width / 2 && b.x + b.width <= f.x + f.width && b.y >= f.y - 1 && b.y + b.height <= f.y + f.height + 1, JSON.stringify([f, b]));
      assert.deepEqual(await rect(field), at, "its field unmoved");
      await page.keyboard.press("Control+a");
      await page.keyboard.press("Backspace");
    }
    // words, Enter at once: searched, and still open
    await page.keyboard.type("zzqq");
    await page.keyboard.press("Enter");
    await find.locator(".quick-input-list").getByText(/Nothing with all of these words/).waitFor({ timeout: 20000 });
    await page.keyboard.press("Enter");
    await new Promise((done) => setTimeout(done, 300));
    assert.equal(await find.count(), 1, "Enter on its note: still open");
    await page.keyboard.press("Escape");
    assert.ok(await until(async () => (await find.count()) === 0, 5000), "Escape: gone");
    assert.equal(await box.evaluate((e) => getComputedStyle(e).visibility), "visible");
  }
  await setSize(was[0], was[1]);
  await page.waitForFunction((width) => innerWidth === width, was[0]);
});

test("a chat window's Talpy Chat bar is its title bar: its buttons act, the desktop's right-click on it adds the window's items", skip, async () => {
  // (the made-up chats are recent ones, listed once Recent chats is open)
  const name = page.locator("button.recent-name", { hasText: "Bench short chat" });
  if (!(await name.isVisible())) await page.locator("button.recent-toggle").first().click();
  await name.waitFor({ timeout: 10000 });
  const opened = app.waitForEvent("window", { predicate: (p) => p.url().endsWith("/chat.html"), timeout: 30000 });
  await name.click();
  const chat = await opened;
  // (the headless platform makes a window that's never shown at its minimum: the size AppChats made it)
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find((w) => w.getTitle().endsWith(" — Talpy Chat"))!.setSize(760, 860));
  await chat.waitForFunction(() => innerWidth === 760);
  try {
    const bar = chat.locator(".chat-bar.titlebar");
    await bar.waitFor({ timeout: 60000 });
    // one bar, 35 px, the window's buttons at its end
    assert.deepEqual(await bar.evaluate((b) => { const r = b.getBoundingClientRect(); return [r.x, r.y, r.width, r.height]; }), [0, 0, 760, 35]);
    const close = bar.locator(".window-icon.window-close");
    assert.equal(Math.round((await close.boundingBox())!.x + (await close.boundingBox())!.width), 760, "Close at its very end");
    assert.equal(await bar.locator(".window-controls-container").evaluate((c) => c.previousElementSibling?.classList.contains("chat-bar-actions")), true,
      "after the chat's own buttons");
    // its name and its empty space drag the window; its buttons, its state and the window's buttons take clicks
    assert.equal(await regionOf(chat, ".chat-bar.titlebar"), "drag");
    for (const s of [".chat-bar-actions", ".chat-bar-state", ".chat-bar .window-controls-container", ".chat-bar > .resizer"]) assert.equal(await regionOf(chat, s), "no-drag", s);
    // the focus in the chat window: the dashboard's bar is inactive (VS Code's title bar's look), the chat's not
    const inactive = (p: Page) => p.evaluate(() => document.documentElement.classList.contains("window-inactive"));
    assert.ok(await until(() => inactive(page), 5000), "the dashboard's bar inactive");
    assert.equal(await inactive(chat), false);
    assert.equal(await page.locator(".titlebar-container").evaluate((c) => getComputedStyle(c).opacity), "0.6");
    // the desktop's right-click on its drag region: the chat's menu, the window's items after it
    assert.equal(await systemMenu("chat"), true);
    const menu = chat.locator(".toolbar-menu");
    await menu.waitFor({ timeout: 5000 });
    const items = await menu.locator("[role=menuitem], [role=menuitemcheckbox]").evaluateAll((all) => all.map((b) => b.querySelector(".toolbar-menu-label")?.textContent ?? b.textContent));
    assert.ok(items.includes("Star"), items.join(" | "));
    assert.deepEqual(items.slice(-3), ["Minimize", "Maximize", "Close"], items.join(" | "));
    assert.equal(await menu.getByRole("menuitem", { name: /^Close/ }).locator(".toolbar-menu-keybinding").innerText(), "Ctrl+W");
    await chat.keyboard.press("Escape");
    assert.ok(await until(async () => (await menu.count()) === 0, 5000));
    // a right-click on its own buttons: the chat's menu alone
    await bar.locator(".chat-menu-button").click({ button: "right" });
    await menu.waitFor({ timeout: 5000 });
    assert.equal(await menu.getByRole("menuitem", { name: "Minimize" }).count(), 0, "the chat's menu alone");
    await chat.keyboard.press("Escape");
    // its buttons: Maximize and Restore; Close closes the window
    const maxButton = bar.locator(".window-icon.window-max-restore");
    await maxButton.click();
    assert.ok(await until(async () => (await maxButton.getAttribute("aria-label")) === "Restore", 5000));
    await maxButton.click();
    assert.ok(await until(async () => (await maxButton.getAttribute("aria-label")) === "Maximize", 5000));
    await close.click();
    assert.ok(await until(async () => (await app.windows()).every((p) => !p.url().endsWith("/chat.html")), 10000), "closed");
  } finally {
    if (!chat.isClosed()) await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find((w) => w.getTitle().endsWith(" — Talpy Chat"))?.close());
  }
});

// ---------------------------------------------------------------- tiles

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
    await dash.getByRole("menuitem", { name: "Open In", exact: true }).click();
    await dash.getByRole("menuitem", { name: "Chat Area, Side by Side" }).click();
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
    const area = await insideOf(dash);
    const placed = (await tile(SHORT).boundingBox())!;
    assert.deepEqual([placed.x, placed.y, placed.width, placed.height].map(Math.round), [area.x, area.y, area.width, area.height].map(Math.round));
    assert.ok(await until(() => {
      const kept = (JSON.parse(fs.readFileSync(path.join(tw!.env.XDG_STATE_HOME!, "talpy-den", "app-state.json"), "utf8")) as Record<string, { root?: { tile?: { key: string; chat: object } } }>)["ui.area"];
      return kept?.root?.tile?.key === `|${SHORT}` && !("pid" in kept.root.tile.chat) && !("state" in kept.root.tile.chat);
    }, 5000), "kept in ui.area, by its id");
    // its own ⋯ has no Add to the chat area (it's there), but Open in Its Own Window; its Talpy Chat's header has no ⋯ of
    // its own (the frame's is the chat's menu there)
    await tile(SHORT).locator(".area-frame .chat-menu-button").click();
    await dash.getByRole("menuitem", { name: "Open in Its Own Window" }).waitFor({ timeout: 5000 });
    assert.equal(await dash.getByRole("menuitem", { name: "Open In", exact: true }).count(), 0);
    await dash.keyboard.press("Escape");
    assert.ok(await until(async () => (await dash.getByRole("menuitem", { name: "Open in Its Own Window" }).count()) === 0, 5000));
    assert.equal(await tile(SHORT).locator(".chat-view .chat-menu-button").count(), 0, "one ⋯ in a tile: its frame's");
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

  test("the dashboard marks the rows of the chats in tiles, the one you're in as the current one: it follows the keyboard, stays as you go to the dashboard, and a click on the other's row goes there", skip, async () => {
    const [short, long] = [rowOf("Bench short chat"), rowOf("Bench long chat")];
    const marks = async () => JSON.stringify(await Promise.all([short, long].map(async (r) => [await r.getAttribute("data-chat-open"), await r.locator("button.session-name").getAttribute("aria-current")])));
    const [IN, OPEN] = [["in", "true"], ["open", null]];
    const marked = async (want: unknown[], why: string) => assert.ok(await until(async () => (await marks()) === JSON.stringify(want), 5000), `${why}: ${await marks()}`);
    const heights = () => Promise.all([short, long].map(async (r) => (await r.boundingBox())!.height));
    await tile(LONG).locator(".pane-list").click({ position: { x: 20, y: 20 } });
    await marked([OPEN, IN], "the keyboard in the long chat's tile");
    const were = await heights();
    await tile(SHORT).locator(".pane-list").click({ position: { x: 20, y: 20 } });
    await marked([IN, OPEN], "in the short one's");
    assert.deepEqual(await heights(), were, "nothing moves for it");
    await short.locator("button.session-name").focus();
    assert.equal(await dash.evaluate(() => document.activeElement?.closest(".area-tile") ?? null), null, "the keyboard in the dashboard");
    await new Promise((done) => setTimeout(done, 500));
    await marked([IN, OPEN], "in the dashboard");
    await long.locator("button.session-name").click(); // (its tile comes forward and has the keyboard)
    await marked([OPEN, IN], "a click on the long chat's row");
    assert.equal(await dash.locator("#area .area-tile").count(), 2, "the tile it had");
    await short.locator("button.session-name").focus(); // (the keyboard in the dashboard again)
    await marked([OPEN, IN], "in the dashboard again");
  });

  test("a click anywhere on a row goes to its chat, not on its buttons or its panels, nor one that closes a menu or ends a drag", skip, async () => {
    const [short, long] = [rowOf("Bench short chat"), rowOf("Bench long chat")];
    const isIn = async () => ((await short.getAttribute("data-chat-open")) === "in" ? SHORT : (await long.getAttribute("data-chat-open")) === "in" ? LONG : null);
    const goes = async (id: string, why: string) => assert.ok(await until(async () => (await isIn()) === id, 5000), `${why}: ${await isIn()}`);
    // (nothing opened: still the chat you were in, half a second on)
    const stays = async (id: string, why: string) => {
      await new Promise((done) => setTimeout(done, 500));
      assert.equal(await isIn(), id, why);
    };
    // where its second line has no words
    const line = async (row: Locator) => {
      const [r, f] = [(await row.boundingBox())!, (await row.locator(".folder").boundingBox())!];
      return { x: r.x + r.width * 0.6, y: f.y + f.height / 2 };
    };
    const click = async (row: Locator) => {
      const at = await line(row);
      await dash.mouse.click(at.x, at.y);
    };
    await click(short);
    await goes(SHORT, "the short chat's row");
    await click(long);
    await goes(LONG, "the long one's");
    await short.locator(".state-dot").click();
    await goes(SHORT, "its dot");
    assert.equal(await dash.locator("#area .area-tile").count(), 2, "the tiles they had");
    assert.equal(await long.evaluate((el) => getComputedStyle(el).cursor), "pointer");
    // its question, whose words are yours to select, and its line of what it does, which unfolds
    await long.locator(".ask-box .ask-title").click();
    await stays(SHORT, "its question");
    if (await long.locator("button.peek-line").count()) {
      await long.locator("button.peek-line").click();
      await stays(SHORT, "what it does, unfolded");
      await long.locator("button.peek-line").click();
    }
    // a menu open over the page: the click closes it
    await short.click({ button: "right" });
    await dash.locator(".monaco-menu").waitFor({ timeout: 5000 });
    await long.locator(".state-dot").click(); // (left of the menu)
    assert.ok(await until(async () => (await dash.locator(".monaco-menu").count()) === 0, 5000), "closed");
    await stays(SHORT, "the click that closed the menu");
    // a drag begun on it and given up with Escape, let go on it
    const at = await line(long);
    await dash.mouse.move(at.x, at.y);
    await dash.mouse.down();
    await dash.mouse.move(at.x + 20, at.y, { steps: 4 });
    assert.equal(await dash.locator(".area-drag-label").count(), 1, "dragged");
    await dash.keyboard.press("Escape");
    await dash.mouse.up();
    await stays(SHORT, "a drag given up");
    await click(long);
    await goes(LONG, "the next click");
    // (given up where no click follows: the keyboard's next still counts)
    const again = await line(long);
    await dash.mouse.move(again.x, again.y);
    await dash.mouse.down();
    await dash.mouse.move(again.x + 20, again.y, { steps: 4 });
    await dash.keyboard.press("Escape");
    await short.locator("button.session-name").focus();
    await dash.keyboard.press("Enter");
    await goes(SHORT, "Enter on a name");
    await dash.mouse.up();
    await stays(SHORT, "the button let go only then");
  });

  test("a key in the dashboard reaches no tile; its Ctrl+F finds a chat", skip, async () => {
    const answers = tw!.answers().length;
    await rowOf("Bench short chat").locator("button.session-name").focus(); // (the keyboard in the dashboard: its row)
    // Ctrl+F: the dashboard's own Find a Chat, not a tile's find bar
    await dash.keyboard.press("Control+f");
    const find = dash.locator(".quick-input[aria-label='Find a Chat']");
    await find.waitFor({ timeout: 10000 });
    await dash.keyboard.press("Escape");
    assert.ok(await until(async () => (await find.count()) === 0, 5000), "Escape: gone");
    await rowOf("Bench short chat").locator("button.session-name").focus();
    for (const key of ["Alt+y", "Alt+n", "Control+Shift+b"]) await dash.keyboard.press(key);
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
    const menu = dash.locator(".toolbar-menu");
    await menu.waitFor({ timeout: 5000 });
    const m = (await menu.boundingBox())!;
    const size = await dash.evaluate(() => [innerWidth, innerHeight]);
    assert.ok(m.x >= 0 && m.y >= 0 && m.x + m.width <= size[0] && m.y + m.height <= size[1], `in the window: ${JSON.stringify(m)}`);
    assert.ok(m.x + m.width > at.x + at.width, "over the next tile");
    const top = await dash.evaluate(([x, y]) => !!document.elementFromPoint(x, y)?.closest(".toolbar-menu"), [m.x + m.width - 4, m.y + m.height / 2]);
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
    await dash.getByRole("menuitem", { name: "Open in Its Own Window" }).click();
    const chat = await opened;
    // (the headless platform makes a window that's never shown at its minimum: the size AppChats made it, as a window
    // manager would)
    await tiles.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find((w) => w.getTitle().endsWith(" — Talpy Chat"))!.setSize(760, 860));
    await chat.waitForFunction(() => innerWidth === 760);
    await chat.locator(".pane-you").first().waitFor({ timeout: 60000 });
    assert.equal(await tile(LONG).count(), 1, "the tile stays");
    // typed in the tile: in the window's box too, and back (not pressed: a permission's toast can lie over all of the box)
    await box(tile(LONG)).focus();
    await box(tile(LONG)).pressSequentially("Check the parser");
    assert.ok(await until(async () => (await box(chat.locator("body")).inputValue()) === "Check the parser", 5000), await box(chat.locator("body")).inputValue());
    // (its box pressed at its left end: the chats' permission toasts, at the window's bottom right, can lie over its middle)
    await box(chat.locator("body")).click({ position: { x: 12, y: 10 } });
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
    // Add to the chat area from the window's own ⋯: its tile there already, the window closes; the tile stays
    const closed = chat.waitForEvent("close", { timeout: 15000 });
    await chat.locator(".chat-menu-button").first().click();
    await chat.getByRole("menuitem", { name: "Open In", exact: true }).click();
    // (the click closes its own window, maybe before it's through)
    await chat.getByRole("menuitem", { name: "Chat Area, Side by Side" }).click().catch(() => undefined);
    await closed;
    assert.equal(await tile(LONG).count(), 1, "the tile stays");
  });

  test("Ctrl+W closes the tile with the keyboard, and the others fill its space", skip, async () => {
    const whole = await insideOf(dash);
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
    await dash.getByRole("menuitem", { name: "Open In", exact: true }).click();
    await dash.getByRole("menuitem", { name: "Chat Area, Side by Side" }).click();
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
    // half a reply in one of them, kept with it (its box pressed at its left end: the chats' permission toasts, at the
    // window's bottom right, can lie over its middle)
    await box(tile(SHORT)).click({ position: { x: 12, y: 10 } });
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

// ---------------------------------------------------------------- the tree of splits

// The chat area as VS Code's editor grid: a chat dragged in from the dashboard (a row, pressed anywhere but its buttons)
// fills an empty area or splits a tile on the side it's dropped (VS Code's drop overlay, its half-tile places, shows
// where); a tile dragged by its frame moves; the sash between two tiles resizes them, a layout a frame, and stops at a
// tile's minimum; Maximize Tile and Open in Its Own Window; a double-click on a frame expands the tile, as VS Code's
// double-click on a tab; a drop the area has no room for says so and changes nothing; and the layout comes back after
// a restart, without the tiles of chats that are gone. One made-up chat runs here (a dashboard row, SessionRow); the
// others are Recent chats' lines (RecentLine)
describe("the tree of splits", () => {
  const SHORT = "b0000000-0000-4000-8000-000000000001"; // (fake_chats.py's: "Bench short chat", running)
  const LONG = "b0000000-0000-4000-8000-000000000002"; // ("Bench long chat", a recent one)
  const TURN = "b0000000-0000-4000-8000-000000000003"; // ("Bench turn chat", a recent one)
  const AREA_FULL = "There's no room for another tile here: a tile is at least 280 × 160.";
  // (the window's height beside the dashboard: 861, not the app's first 860, so the area under the window's own 35 px
  // title bar is an even 826 high and a split's halves are whole pixels)
  const BOTH_H = 861;
  let sw: World | undefined;
  let app2: ElectronApplication;
  let dash: Page;

  // the app, its window as AppPages makes it (the headless platform's is made at its minimum: given its size, as a
  // window manager would); appArea posts counted as the main process gets them
  const open = async (size: { width: number; height: number }) => {
    app2 = await sw!.launch();
    dash = await app2.firstWindow();
    await dash.locator("div.session button.session-name", { hasText: "Bench short chat" }).waitFor({ timeout: 60000 });
    await app2.evaluate((_electron, s) => {
      const win = (globalThis as { talpyDenTest?: { pages: { window?: { getSize(): number[]; setSize(w: number, h: number): void } } } }).talpyDenTest!.pages.window!;
      const [w, h] = win.getSize();
      if (w !== s.width || h !== s.height) win.setSize(s.width, s.height);
    }, size);
    await dash.waitForFunction((w) => innerWidth === w, size.width);
    await app2.evaluate(({ ipcMain }) => {
      const g = globalThis as { appAreaPosts?: unknown[] };
      g.appAreaPosts = [];
      ipcMain.on("talpy:post", (_e, m: { type?: unknown; area?: unknown } | null) => {
        if (m?.type === "appArea") g.appAreaPosts!.push(m.area);
      });
    });
  };

  before(async () => {
    if ("skip" in shown) return;
    sw = await makeWorld(shown.kind, { chats: true, live: [{ id: SHORT, state: "working" }] });
    await open({ width: 440, height: 780 });
  }, { timeout: 180000 });

  after(async () => {
    await sw?.dispose();
  });

  const shownView = () => dash.evaluate(() => ["dashboard", "both", "area"].filter((v) => document.documentElement.classList.contains(`area-${v}`)).join(" "));
  const keptArea = () => (JSON.parse(fs.readFileSync(path.join(sw!.env.XDG_STATE_HOME!, "talpy-den", "app-state.json"), "utf8")) as Record<string, unknown>)["ui.area"] as Record<string, unknown>;
  const posts = () => app2.evaluate(() => (globalThis as { appAreaPosts?: unknown[] }).appAreaPosts!.length);
  const tile = (id: string) => dash.locator(`#area .area-tile[data-tile="|${id}"]`);
  const viewOf = async (id: string) => (await tile(id).locator(".area-tile-body").boundingBox())!;
  const boxOf = async (id: string) => {
    const b = (await tile(id).boundingBox())!;
    return { x: Math.round(b.x), y: Math.round(b.y), width: Math.round(b.width), height: Math.round(b.height) };
  };
  const body = async () => {
    const b = await insideOf(dash);
    return { x: Math.round(b.x), y: Math.round(b.y), width: b.width, height: b.height };
  };
  const recentLine = (name: string) => dash.locator("li.recent-item", { has: dash.locator("button.recent-name", { hasText: name }) });
  const sessionRow = (name: string) => dash.locator("div.session", { has: dash.locator("button.session-name", { hasText: name }) });
  const recentShown = async () => {
    if ((await recentLine("Bench turn chat").count()) === 0) await dash.locator("button.recent-toggle").first().click();
    await recentLine("Bench turn chat").waitFor({ timeout: 10000 });
  };
  // A point of a row to press it by: inside it, on none of its buttons, links or fields (whole pixels)
  const handleOf = (row: Locator) => row.evaluate((el) => {
    const r = el.getBoundingClientRect();
    for (let y = Math.ceil(r.top) + 3; y < r.bottom - 2; y += 3)
      for (let x = Math.ceil(r.left) + 20; x < r.right - 30; x += 7) {
        const at = document.elementFromPoint(x, y);
        if (at && el.contains(at) && !at.closest("button, a, input, textarea, select, [role=button], [role=menuitem]")) return { x, y };
      }
    throw new Error("no point of the row but its buttons");
  });
  // The drop overlay as drawn (in the area's body's pixels, as its style places it) and its line
  const overlay = () => dash.evaluate(() => {
    const el = document.querySelector<HTMLElement>("#area .area-drop");
    if (!el) return null;
    const px = (v: string) => Math.round(parseFloat(v));
    return { x: px(el.style.left), y: px(el.style.top), width: px(el.style.width), height: px(el.style.height), line: el.querySelector(".area-drop-line")?.textContent ?? null };
  });
  const frameDone = () => dash.evaluate(() => new Promise<void>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done()))));
  const views = () => dash.evaluate(() => [...document.querySelectorAll(".area-tile")].map((t) => t.getAttribute("data-tile")).sort());

  test("dragging a row into an empty area fills it; onto a tile's right edge splits it", skip, async () => {
    await dash.keyboard.press("Control+B");
    assert.ok(await until(async () => (await shownView()) === "both", 10000));
    // (the window BOTH_H high: the area under the window's own 35 px title bar an even height, its halves whole pixels)
    await dash.waitForFunction(() => innerWidth === 1200, undefined, { timeout: 10000 }).catch(() => undefined);
    await app2.evaluate((_electron, h) => (globalThis as { talpyDenTest?: { pages: { window?: { setSize(w: number, h: number): void } } } }).talpyDenTest!.pages.window!.setSize(1200, h), BOTH_H);
    await dash.waitForFunction((h) => innerWidth === 1200 && innerHeight === h, BOTH_H);
    await dash.locator("#area .area-empty").waitFor({ timeout: 10000 });
    // the running chat's row: pressed by its middle (not its buttons), moved 4 px a press still, 5 px a drag (Chromium's
    // drag start, as VS Code's editor drags start); its label by the pointer, VS Code's drag image's 10 px off it
    const from = await handleOf(sessionRow("Bench short chat"));
    await dash.mouse.move(from.x, from.y);
    await dash.mouse.down();
    await dash.mouse.move(from.x + 4, from.y);
    await frameDone();
    assert.equal(await dash.locator(".area-drag-label").count(), 0, "4 px: still a press");
    await dash.mouse.move(from.x + 5, from.y);
    await frameDone();
    assert.equal(await dash.locator(".area-drag-label").count(), 1, "5 px: a drag");
    const area = await body();
    const to = { x: area.x + Math.round(area.width / 2), y: area.y + Math.round(area.height / 2) };
    await dash.mouse.move(to.x, to.y, { steps: 8 });
    await frameDone();
    const label = dash.locator(".area-drag-label");
    assert.equal((await label.innerText()).trim(), "Bench short chat");
    assert.equal(await label.evaluate((el) => el.style.transform), `translate(${to.x + 10}px, ${to.y + 10}px)`, "by whole pixels");
    assert.deepEqual(await overlay(), { x: 0, y: 0, width: area.width, height: area.height, line: null }, "the whole empty area");
    assert.equal(await dash.locator("#area .area-drop").evaluate((el) => getComputedStyle(el).backgroundColor),
      await dash.evaluate(() => {
        const probe = document.createElement("div");
        probe.style.color = "var(--vscode-editorGroup-dropBackground)";
        document.body.appendChild(probe);
        const color = getComputedStyle(probe).color;
        probe.remove();
        return color;
      }), "VS Code's editorGroup.dropBackground");
    await dash.mouse.up();
    assert.equal(await dash.locator(".area-drag-label").count(), 0);
    assert.equal(await overlay(), null);
    await tile(SHORT).locator(".chat-view .pane-you").first().waitFor({ timeout: 60000 });
    assert.deepEqual(await boxOf(SHORT), area, "it fills the area");
    assert.ok(await until(() => (keptArea().root as { tile?: { key: string } } | null)?.tile?.key === `|${SHORT}`, 5000), "kept");
    // a recent chat's line onto the tile's right edge: the overlay on its right half, then the two side by side
    await recentShown();
    const line = await handleOf(recentLine("Bench long chat"));
    const v = await viewOf(SHORT);
    const edge = { x: Math.round(v.x + v.width - 12), y: Math.round(v.y + v.height / 2) };
    await dash.mouse.move(line.x, line.y);
    await dash.mouse.down();
    await dash.mouse.move(edge.x, edge.y, { steps: 10 });
    await frameDone();
    const half = Math.round(v.width / 2);
    assert.deepEqual(await overlay(), { x: Math.round(v.x - area.x + v.width) - half, y: Math.round(v.y - area.y), width: half, height: Math.round(v.height), line: null }, "its right half");
    await dash.mouse.up();
    await tile(LONG).locator(".chat-view .pane-you").first().waitFor({ timeout: 60000 });
    const [left, right] = [await boxOf(SHORT), await boxOf(LONG)];
    // (half and half, in whole pixels: the area beside the dashboard is 755 px, the window's 1200 less the dashboard's
    // 440 and the gutter's 4 and the card's edge)
    const middle = Math.round(area.x + area.width / 2);
    assert.deepEqual([left.x, left.x + left.width, right.x, right.x + right.width], [area.x, middle, middle, area.x + area.width]);
    assert.ok(left.height === area.height && right.height === area.height);
    assert.ok(await until(() => JSON.stringify((keptArea().root as { split?: string; sizes?: number[] }))?.includes('"split":"row","sizes":[0.5,0.5]'), 5000), JSON.stringify(keptArea()));
  });

  test("dragging a tile by its frame onto another's top edge moves it there", skip, async () => {
    const area = await body();
    await dash.evaluate((id) => document.querySelector(`.area-tile[data-tile="|${id}"] .chat-view`)!.setAttribute("data-before", ""), LONG);
    const name = (await tile(LONG).locator(".area-frame-name").boundingBox())!;
    const v = await viewOf(SHORT);
    // (a tile is dragged as VS Code drags a group: its centre is 30% of the width in from each side, 10% from top and bottom)
    const top = { x: Math.round(v.x + v.width / 2), y: Math.round(v.y + 10) };
    // Escape cancels: nothing dragged, nothing dropped
    const unmoved = [await boxOf(SHORT), await boxOf(LONG)];
    await dash.mouse.move(Math.round(name.x + 10), Math.round(name.y + name.height / 2));
    await dash.mouse.down();
    await dash.mouse.move(top.x, top.y, { steps: 10 });
    await frameDone();
    assert.notEqual(await overlay(), null);
    await dash.keyboard.press("Escape");
    assert.deepEqual([await dash.locator(".area-drag-label").count(), await overlay()], [0, null], "Escape: no label, no overlay");
    await dash.mouse.up();
    await frameDone();
    assert.deepEqual([await boxOf(SHORT), await boxOf(LONG)], unmoved, "nothing moved");
    // again, dropped this time
    await dash.mouse.move(Math.round(name.x + 10), Math.round(name.y + name.height / 2));
    await dash.mouse.down();
    await dash.mouse.move(top.x, top.y, { steps: 10 });
    await frameDone();
    assert.equal((await dash.locator(".area-drag-label").innerText()).trim(), "Bench long chat");
    assert.deepEqual(await overlay(), { x: Math.round(v.x - area.x), y: Math.round(v.y - area.y), width: Math.round(v.width), height: Math.round(v.height / 2), line: null }, "its top half");
    // over its own tile: nowhere to drop
    const own = await viewOf(LONG);
    await dash.mouse.move(Math.round(own.x + own.width / 2), Math.round(own.y + own.height / 2), { steps: 4 });
    await frameDone();
    assert.equal(await overlay(), null, "not over itself");
    await dash.mouse.move(top.x, top.y, { steps: 4 });
    await frameDone();
    const before = await posts();
    await dash.mouse.up();
    // a column of the two: the long chat on top, each the area's width, half its height
    assert.ok(await until(async () => (await boxOf(LONG)).y === area.y && (await boxOf(SHORT)).y > area.y, 5000));
    const [upper, lower] = [await boxOf(LONG), await boxOf(SHORT)];
    assert.deepEqual([upper.x, upper.width, lower.x, lower.width], [area.x, area.width, area.x, area.width]);
    assert.deepEqual([upper.y + upper.height, lower.y + lower.height], [area.y + area.height / 2, area.y + area.height]);
    assert.equal(await dash.locator(`.area-tile[data-tile="|${LONG}"] .chat-view[data-before]`).count(), 1, "its view as it was (moved, not drawn anew)");
    assert.ok(await until(async () => (await posts()) === before + 1, 5000), "told once");
    assert.ok(await until(() => (keptArea().root as { split?: string })?.split === "column", 5000));
  });

  // A press goes on as a press: on a tile's bar it takes the keyboard into that tile, as VS Code's press on a group's tab
  // focuses it; on a dashboard row it takes it out of the tiles, as VS Code's list takes the focus
  test("a press on a tile's bar takes the keyboard there; a press on the dashboard's empty part takes it out of the tiles, one on a row goes to its chat", skip, async () => {
    const box = (id: string) => tile(id).locator("textarea.pane-reply").first();
    await box(SHORT).click();
    const name = (await tile(LONG).locator(".area-frame-name").boundingBox())!;
    await dash.mouse.click(Math.round(name.x + 10), Math.round(name.y + name.height / 2));
    await dash.keyboard.type("hi");
    assert.equal(await box(LONG).inputValue(), "hi", "typed into the tile pressed");
    assert.equal(await box(SHORT).inputValue(), "", "not the one the caret was in");
    await box(SHORT).click();
    // (under its last list: nothing there to click)
    const empty = await dash.evaluate(() => {
      for (let y = innerHeight - 10; y > 0; y -= 10) {
        const at = document.elementFromPoint(20, y);
        if (at && !at.closest(".area, .area-tile, button, a, input, [data-opens], [tabindex], .session, li, header")) return { x: 20, y };
      }
      return null;
    });
    assert.ok(empty, "an empty part");
    await dash.mouse.click(empty.x, empty.y);
    await dash.keyboard.type("zz");
    assert.equal(await box(SHORT).inputValue(), "", "the press took the keyboard out of the tile");
    assert.equal(await dash.evaluate(() => document.activeElement?.closest(".area-tile") ?? null), null);
    const row = await handleOf(sessionRow("Bench short chat"));
    await box(LONG).fill("");
    await dash.mouse.click(row.x, row.y);
    assert.ok(await until(() => box(SHORT).evaluate((el) => el === document.activeElement), 5000), "the row's chat has it");
  });

  test("the sash between two tiles resizes them and stops at the minimum", skip, async () => {
    const area = await body();
    const sash = dash.locator("#area .area-tile-sash.horizontal");
    assert.equal(await sash.count(), 1, "one between the two");
    const s = (await sash.boundingBox())!;
    assert.deepEqual([Math.round(s.height), Math.round(s.y + s.height / 2), Math.round(s.width)], [4, area.y + area.height / 2, area.width], "VS Code's 4 px across their boundary");
    const x = Math.round(s.x + s.width / 2);
    const y = Math.round(s.y + s.height / 2);
    await dash.mouse.move(x, y);
    assert.ok(await until(() => sash.evaluate((el) => el.classList.contains("hover")), 3000), "hovered after VS Code's delay");
    const before = await posts();
    await dash.mouse.down();
    assert.equal(await sash.evaluate((el) => el.classList.contains("active")), true);
    await dash.mouse.move(x, y + 100, { steps: 5 });
    await frameDone();
    // as the pointer moves: one layout a frame, not told till the drag ends
    assert.equal((await boxOf(LONG)).height, area.height / 2 + 100);
    assert.equal(await posts(), before, "nothing told mid-drag");
    // down to where the lower one is at its minimum, 160: it stops there
    await dash.mouse.move(x, area.y + area.height - 20, { steps: 8 });
    await frameDone();
    assert.equal((await boxOf(SHORT)).height, 160, "the lower tile at its minimum");
    assert.equal(await sash.evaluate((el) => el.classList.contains("maximum")), true, "the sash at its maximum: n-resize");
    await dash.mouse.up();
    assert.equal(await sash.evaluate((el) => el.classList.contains("active")), false);
    assert.ok(await until(async () => (await posts()) === before + 1, 5000), "told once, as the drag ended");
    assert.deepEqual([(await boxOf(LONG)).height, (await boxOf(SHORT)).height], [area.height - 160, 160]);
    // a double-click: the split shared evenly again
    const at = (await sash.boundingBox())!;
    await dash.mouse.dblclick(Math.round(at.x + at.width / 2), Math.round(at.y + at.height / 2));
    assert.ok(await until(async () => (await boxOf(SHORT)).height === area.height / 2, 5000), String((await boxOf(SHORT)).height));
    assert.ok(await until(() => JSON.stringify(keptArea().root).includes('"sizes":[0.5,0.5]'), 5000), "kept");
  });

  const windowTo = async (width: number) => {
    await app2.evaluate((_electron, [w, h]) => (globalThis as { talpyDenTest?: { pages: { window?: { setSize(w: number, h: number): void } } } }).talpyDenTest!.pages.window!.setSize(w, h), [width, BOTH_H]);
    await dash.waitForFunction((w) => innerWidth === w, width);
  };

  test("a drop that would make a tile too small says so and changes nothing", skip, async () => {
    // the window narrower: the area 515 wide (the window's 960 less the dashboard's 440, the gutter's 4 and the card's
    // edge), two tiles side by side would be 257 (a tile is at least 280)
    await windowTo(960);
    try {
      await tooSmall();
    } finally {
      await windowTo(1200); // (the window as it was)
    }
  });

  const tooSmall = async () => {
    assert.ok(await until(async () => (await body()).width === 515, 5000), JSON.stringify(await body()));
    // (and the tiles laid out again for it: they follow the body's width a frame later, its ResizeObserver's)
    assert.ok(await until(async () => (await boxOf(LONG)).width === 515 && (await boxOf(SHORT)).width === 515, 5000),
      JSON.stringify([await boxOf(LONG), await boxOf(SHORT)]));
    await recentShown();
    const area = await body();
    const places = [await boxOf(LONG), await boxOf(SHORT)];
    const kept = JSON.stringify(keptArea());
    const before = await posts();
    const line = await handleOf(recentLine("Bench turn chat"));
    const v = await viewOf(LONG);
    await dash.mouse.move(line.x, line.y);
    await dash.mouse.down();
    await dash.mouse.move(Math.round(v.x + v.width - 12), Math.round(v.y + v.height / 2), { steps: 10 });
    await frameDone();
    // while over it: the overlay on the half it'd take, with the line
    const half = Math.round(v.width / 2);
    assert.deepEqual(await overlay(), { x: Math.round(v.x - area.x + v.width) - half, y: Math.round(v.y - area.y), width: half, height: Math.round(v.height), line: AREA_FULL });
    await dash.mouse.up();
    await new Promise((done) => setTimeout(done, 1500));
    assert.equal(await overlay(), null);
    assert.deepEqual(await views(), [`|${SHORT}`, `|${LONG}`].sort(), "no tile for it");
    assert.deepEqual([await boxOf(LONG), await boxOf(SHORT)], places, "the tiles where they were");
    assert.equal(await posts(), before, "nothing told");
    assert.equal(JSON.stringify(keptArea()), kept, "nothing kept");
  };

  test("maximize fills the area with one tile; its own window button opens its Talpy Chat window and the tile stays", skip, async () => {
    const area = await body();
    const maximize = tile(LONG).locator(".area-frame").getByRole("button", { name: "Maximize Tile", exact: true });
    assert.equal(await maximize.getAttribute("title"), "Maximize Tile");
    await maximize.click();
    assert.ok(await until(async () => JSON.stringify(await boxOf(LONG)) === JSON.stringify(area), 5000), JSON.stringify(await boxOf(LONG)));
    assert.equal(await tile(SHORT).isHidden(), true, "the other unseen");
    assert.equal(await tile(SHORT).count(), 1, "but in the layout");
    assert.equal(await dash.locator("#area .area-tile-sash").count(), 0, "no sash");
    const unmaximize = tile(LONG).locator(".area-frame").getByRole("button", { name: "Unmaximize Tile", exact: true });
    assert.equal(await unmaximize.getAttribute("aria-pressed"), "true");
    assert.ok(await until(() => keptArea().maximized === `|${LONG}`, 5000), "kept with the layout");
    // the unseen tile's surface isn't visible (the core reads nothing for it)
    const visible = () => app2.evaluate((_electron, ids) => {
      const t = (globalThis as { talpyDenTest?: { tiles: { surfaceOf(k: string): { visible: boolean } | undefined } } }).talpyDenTest!.tiles;
      return ids.map((id) => t.surfaceOf(`|${id}`)?.visible ?? null);
    }, [LONG, SHORT]);
    assert.ok(await until(async () => JSON.stringify(await visible()) === "[true,false]", 10000), JSON.stringify(await visible()));
    // Open in Its Own Window: its Talpy Chat window, the tile staying (maximized)
    const opened = app2.waitForEvent("window", { predicate: (p) => p.url().endsWith("/chat.html"), timeout: 30000 });
    await tile(LONG).locator(".area-frame").getByRole("button", { name: "Open in Its Own Window", exact: true }).click();
    const chat = await opened;
    await chat.locator(".pane-you").first().waitFor({ timeout: 60000 });
    assert.equal(await tile(LONG).count(), 1, "the tile stays");
    assert.deepEqual(await boxOf(LONG), area, "maximized still");
    await chat.close();
    // Unmaximize: the two again
    await unmaximize.click();
    assert.ok(await until(async () => !(await tile(SHORT).isHidden()), 5000));
    assert.deepEqual([(await boxOf(LONG)).height, (await boxOf(SHORT)).height], [area.height / 2, area.height / 2]);
    assert.ok(await until(() => keptArea().maximized === null, 5000));
  });

  test("a double-click on a frame expands the tile, and again shares the area evenly", skip, async () => {
    const area = await body();
    const name = (await tile(LONG).locator(".area-frame-name").boundingBox())!;
    await dash.mouse.dblclick(Math.round(name.x + 10), Math.round(name.y + name.height / 2));
    // VS Code's default for a double-click on a tab ("expand"): the tile as large as it can be, the other at its minimum
    assert.ok(await until(async () => (await boxOf(SHORT)).height === 160, 5000), String((await boxOf(SHORT)).height));
    assert.equal((await boxOf(LONG)).height, area.height - 160);
    // a click into the one left at its minimum: it's expanded in turn, as VS Code restores a group it activates
    const view = await viewOf(SHORT);
    await dash.mouse.click(Math.round(view.x + 20), Math.round(view.y + 10));
    assert.ok(await until(async () => (await boxOf(LONG)).height === 160, 5000), String((await boxOf(LONG)).height));
    assert.equal((await boxOf(SHORT)).height, area.height - 160);
    // a double-click on the expanded one's frame: every split even again
    const own = (await tile(SHORT).locator(".area-frame-name").boundingBox())!;
    await dash.mouse.dblclick(Math.round(own.x + 10), Math.round(own.y + own.height / 2));
    assert.ok(await until(async () => (await boxOf(SHORT)).height === area.height / 2, 5000), String((await boxOf(SHORT)).height));
    assert.equal((await boxOf(LONG)).height, area.height / 2);
  });

  test("the layout comes back after a restart, without the tiles of chats that are gone", { ...skip, timeout: 180000 }, async () => {
    // a third: the recent turn chat on the lower tile's right edge
    await recentShown();
    const line = await handleOf(recentLine("Bench turn chat"));
    const v = await viewOf(SHORT);
    await dash.mouse.move(line.x, line.y);
    await dash.mouse.down();
    await dash.mouse.move(Math.round(v.x + v.width - 12), Math.round(v.y + v.height / 2), { steps: 10 });
    await frameDone();
    await dash.mouse.up();
    await tile(TURN).locator(".chat-view .pane-you").first().waitFor({ timeout: 60000 });
    const area = await body();
    const places = { [LONG]: await boxOf(LONG), [SHORT]: await boxOf(SHORT), [TURN]: await boxOf(TURN) };
    assert.deepEqual([places[SHORT].width + places[TURN].width, places[SHORT].y], [area.width, places[TURN].y], "side by side under the long chat");
    assert.ok(await until(() => JSON.stringify(keptArea().root).includes(TURN), 5000));
    // the app closed; the turn chat's transcript deleted meanwhile; the app again
    await app2.close();
    const transcript = path.join(sw!.env.HOME!, ".claude", "projects", path.join(sw!.env.HOME!, "repos", "bench-app").replace(/\//g, "-"), `${TURN}.jsonl`);
    assert.ok(fs.existsSync(transcript), transcript);
    fs.rmSync(transcript);
    await open({ width: 1200, height: BOTH_H });
    assert.ok(await until(async () => (await shownView()) === "both", 10000), await shownView());
    // the long chat on top and the short one under it, in their places; the turn chat's tile gone, its place the short one's
    for (const id of [LONG, SHORT]) await tile(id).locator(".chat-view .pane-you").first().waitFor({ timeout: 60000 });
    assert.ok(await until(async () => (await tile(TURN).count()) === 0, 30000), "the gone chat's tile dropped");
    assert.ok(await until(async () => JSON.stringify(await boxOf(SHORT)) === JSON.stringify({ ...places[SHORT], width: area.width }), 5000), JSON.stringify(await boxOf(SHORT)));
    assert.deepEqual(await boxOf(LONG), places[LONG]);
    assert.ok(await until(() => !JSON.stringify(keptArea().root).includes(TURN), 5000), "and from the layout kept");
    assert.deepEqual(await views(), [`|${SHORT}`, `|${LONG}`].sort());
  });
});

// ---------------------------------------------------------------- the frame and the card

// A tile's frame is VS Code 1.147's editor group title as a fresh VS Code draws it (its modern UI's connected tabs:
// 32 px, its strip, the chat its one tab on the editor's ground): the chat's name, its state in its row's words and
// colour with the time its state gives, its machine; its colour a 2 px line on the tab's top, and while it waits for
// you the whole tile outlined in the waiting colour, both at once; its buttons VS Code's editor title actions. A tile
// is the whole Talpy Chat or its card (the dashboard's row for its chat, its last lines, a small reply box), the same
// view either way, so the draft, its pictures and the caret stay. In the area alone a card's row is current (the
// dashboard's is held); a chat that ends leaves its tile showing it done, one deleted says so with Close; keys in a
// card act only on what it draws. Made-up chats: the short one waits for an answer, the long one works (both running:
// dashboard rows), the turn one is a recent chat's line. Each test sets up what it needs (its tiles, their form, the
// view, the window's size, the live chats' states), so one failing leaves the others as they'd be alone
describe("the frame and the card", () => {
  const SHORT = "b0000000-0000-4000-8000-000000000001"; // ("Bench short chat", waiting for an answer)
  const LONG = "b0000000-0000-4000-8000-000000000002"; // ("Bench long chat", working)
  const TURN = "b0000000-0000-4000-8000-000000000003"; // ("Bench turn chat", a recent one)
  const NAMES: Record<string, string> = { [SHORT]: "Bench short chat", [LONG]: "Bench long chat", [TURN]: "Bench turn chat" };
  let cw: World | undefined;
  let app3: ElectronApplication;
  let dash: Page;

  const windowTo = async (width: number, height: number) => {
    await app3.evaluate((_electron, s) => (globalThis as { talpyDenTest?: { pages: { window?: { setSize(w: number, h: number): void } } } }).talpyDenTest!.pages.window!.setSize(s.width, s.height), { width, height });
    await dash.waitForFunction((w) => innerWidth === w, width);
  };

  before(async () => {
    if ("skip" in shown) return;
    cw = await makeWorld(shown.kind, { chats: true, live: [{ id: SHORT, state: "waiting", ask: true }, { id: LONG, state: "working" }] });
    app3 = await cw.launch();
    dash = await app3.firstWindow();
    await dash.locator("div.session button.session-name", { hasText: "Bench long chat" }).waitFor({ timeout: 60000 });
    await windowTo(440, 780); // (the headless platform's window is made at its minimum: the size AppPages made it)
  }, { timeout: 180000 });

  after(async () => {
    await cw?.dispose();
  });

  const tile = (id: string) => dash.locator(`#area .area-tile[data-tile="|${id}"]`);
  const frame = (id: string) => tile(id).locator(".area-frame");
  const box = (id: string) => tile(id).locator("textarea.pane-reply");
  const dashRow = (name: string) => dash.locator("#root div.session", { has: dash.locator("button.session-name", { hasText: name }) });
  const recentLine = (name: string) => dash.locator("#root li.recent-item", { has: dash.locator("button.recent-name", { hasText: name }) });
  const menu = () => dash.locator(".toolbar-menu");
  const keptTiles = () => JSON.stringify((JSON.parse(fs.readFileSync(path.join(cw!.env.XDG_STATE_HOME!, "talpy-den", "app-state.json"), "utf8")) as Record<string, unknown>)["ui.area"]);
  // (a tile as the layout kept keeps its form: true a card, false full, null not there)
  const keptCard = (id: string): boolean | null => {
    const find = (n: { tile?: { key: string; card: boolean }; children?: unknown[] } | null): boolean | null =>
      !n ? null : n.tile ? (n.tile.key === `|${id}` ? n.tile.card : null)
        : (n.children ?? []).map((c) => find(c as never)).find((v) => v !== null) ?? null;
    return find((JSON.parse(keptTiles()) as { root: never }).root);
  };
  const shownView = () => dash.evaluate(() => ["dashboard", "both", "area"].filter((v) => document.documentElement.classList.contains(`area-${v}`)).join(" "));
  const style = (of: Locator, property: string, pseudo?: string) => of.evaluate((el, [p, ps]) => getComputedStyle(el, ps || null).getPropertyValue(p as string), [property, pseudo ?? ""]);
  // (a theme colour or token as the page resolves it, as a computed colour)
  const color = (name: string) => dash.evaluate((v) => {
    const probe = document.createElement("span");
    probe.style.color = `var(${v})`;
    document.body.append(probe);
    const c = getComputedStyle(probe).color;
    probe.remove();
    return c;
  }, name);
  // (a state's colour as its pill draws it, read on the pill's tint: mixed toward the theme's text, Talpy Chat's bar's)
  const onPill = (name: string) => dash.evaluate((v) => {
    const light = document.body.matches(".vscode-light, .vscode-high-contrast-light");
    const probe = document.createElement("span");
    probe.style.color = light ? `color-mix(in srgb, var(${v}) 60%, #000)` : `color-mix(in srgb, var(${v}) 80%, #fff)`;
    document.body.append(probe);
    const c = getComputedStyle(probe).color;
    probe.remove();
    return c;
  }, name);
  const view = async (want: string) => {
    for (let i = 0; i < 3 && (await shownView()) !== want; i++) await dash.keyboard.press("Control+B");
    assert.ok(await until(async () => (await shownView()) === want, 10000), await shownView());
  };
  const showCard = async (id: string, card: boolean) => {
    if ((await tile(id).locator(card ? ".chat-view.card" : ".chat-view:not(.card)").count()) === 0) {
      await frame(id).getByRole("button", { name: card ? "Show as a Card" : "Show in Full", exact: true }).click();
    }
    await tile(id).locator(card ? ".chat-view.card" : ".chat-view:not(.card) .pane-list").waitFor({ timeout: 10000 });
  };
  // What a test starts from: no menu open, the dashboard beside the area in a window wide enough for three tiles, these
  // chats' tiles there (each added by its row's or line's menu if it isn't), each in the form asked
  const ready = async (forms: Record<string, "full" | "card">) => {
    if (await menu().count()) await dash.keyboard.press("Escape");
    await menu().waitFor({ state: "detached", timeout: 5000 });
    for (const [id, form] of Object.entries(forms)) {
      if ((await tile(id).count()) === 0) {
        const name = id === TURN ? recentLine(NAMES[id]).locator("button.recent-name") : dashRow(NAMES[id]).locator("button.session-name");
        if (id === TURN && (await recentLine(NAMES[id]).count()) === 0) await dash.locator("#root button.recent-toggle").first().click();
        await name.click({ button: "right" }); // (its row's menu, at the pointer)
        await dash.getByRole("menuitem", { name: "Open In", exact: true }).click();
        await dash.getByRole("menuitem", { name: "Chat Area, Side by Side" }).click();
        await tile(id).locator(".chat-view .pane-you").first().waitFor({ timeout: 60000 });
      }
      if ((await shownView()) !== "both") await view("both");
      if ((await dash.evaluate(() => innerWidth)) !== 1800) await windowTo(1800, 900);
      await showCard(id, form === "card");
    }
    if ((await shownView()) !== "both") await view("both");
    if ((await dash.evaluate(() => innerWidth)) !== 1800) await windowTo(1800, 900);
  };
  // (a live chat at work, or idle, as the frame says it)
  const live = async (id: string, state: "work" | "end") => {
    cw![state](id);
    const said = frame(id).locator(".area-frame-state");
    assert.ok(await until(async () => (state === "work" ? /^Working/ : /^Idle/).test(await said.innerText()), 30000), await said.innerText());
  };

  test("a tile's frame is one bar: the chat's name, state, host and time, its tools and the tile's buttons; its colour as its ground and round the tile, an outline while it waits", skip, async () => {
    await ready({ [SHORT]: "full", [LONG]: "full" });
    await live(LONG, "work");
    // Talpy Chat's bar, 32 px, over the whole tile, on the group header's ground; the view right under it
    const f = frame(SHORT);
    const [fb, tb] = [(await f.boundingBox())!, (await tile(SHORT).boundingBox())!];
    assert.deepEqual([Math.round(fb.y - tb.y), Math.round(fb.height), Math.round(fb.width)], [0, 32, Math.round(tb.width)]);
    assert.equal(Math.round((await tile(SHORT).locator(".area-tile-body").boundingBox())!.y - tb.y), 32, "its view right under it");
    assert.equal(await style(f, "background-color"), await color("--vscode-editorGroupHeader-tabsBackground"));
    // its name, its state in its row's words with the time its state gives (a pill: waiting, filled with the waiting
    // colour; else in its row's colour); on this computer, no machine named
    assert.equal((await f.locator(".area-frame-name").innerText()).trim(), "Bench short chat");
    const state = f.locator(".area-frame-state");
    assert.match(await state.innerText(), /^Needs input/);
    assert.equal(await state.evaluate((e) => e.classList.contains("st-waiting")), true);
    // (its words the editor's ground on it; in a light theme, a near black of the orange, readable on it)
    const waitingWords = await dash.evaluate(() => {
      const probe = document.createElement("span");
      probe.style.color = document.body.matches(".vscode-light") ? "color-mix(in srgb, var(--td-waiting) 20%, #000)" : "var(--vscode-editor-background)";
      document.body.append(probe);
      const c = getComputedStyle(probe).color;
      probe.remove();
      return c;
    });
    assert.deepEqual([await style(state, "background-color"), await style(state, "color")], [await color("--td-waiting"), waitingWords]);
    assert.ok(await until(async () => /^Working.* · \d+[smhd]/.test(await frame(LONG).locator(".area-frame-state").innerText()), 30000),
      await frame(LONG).locator(".area-frame-state").innerText());
    assert.equal(await style(frame(LONG).locator(".area-frame-state"), "color"), await onPill("--td-working"));
    assert.equal(await f.locator(".area-frame-host").count(), 0);
    // one bar: the chat's tools in it, the view draws no header of its own (its name, state, tools or ⋯), and nothing
    // of the bar is on a second row
    for (const part of [".chat-view .chat-bar", ".chat-view .pane-head", ".chat-view .chat-menu-button", ".chat-view .pane-sizes"]) {
      assert.equal(await tile(SHORT).locator(part).count(), 0, part);
    }
    assert.deepEqual((await f.locator(".chat-bar-tools button").evaluateAll((all) => all.map((b) => b.getAttribute("aria-label")))).slice(0, 2),
      ["Smaller Text", "Larger Text"]);
    const middles = await f.locator("button, .chat-bar-name, .chat-bar-state").evaluateAll((all) => all.map((e) => {
      const r = e.getBoundingClientRect();
      return r.top + r.height / 2;
    }));
    assert.ok(Math.max(...middles) - Math.min(...middles) < 2, `one row: ${JSON.stringify(middles)}`);
    // before its name, Talpy Chat's icon (media/talpy-chat.svg), 16 px
    const icon = f.locator("img.area-frame-icon");
    assert.equal(await icon.count(), 1);
    assert.match((await icon.getAttribute("src")) ?? "", /^data:image\/svg\+xml/);
    const [ib, nameBox] = [(await icon.boundingBox())!, (await f.locator(".area-frame-name").boundingBox())!];
    assert.deepEqual([Math.round(ib.width), Math.round(ib.height)], [16, 16]);
    assert.ok(ib.x < nameBox.x, "the icon, then the name");
    // the tile's buttons after the tools, in order: VS Code's editor title actions, 22 px, their corners 4 px, the icon's
    // colour icon.foreground
    const buttons = await f.locator(".area-frame-actions > button").evaluateAll((all) => all.map((b) => {
      const r = b.getBoundingClientRect();
      return [b.getAttribute("aria-label"), Math.round(r.width), Math.round(r.height), getComputedStyle(b).borderTopLeftRadius];
    }));
    assert.deepEqual(buttons.map((b) => b[0]), ["Show as a Card", "Maximize Tile", "Open in Its Own Window", "More Actions...", "Close"]);
    assert.deepEqual([...new Set(buttons.map((b) => JSON.stringify(b.slice(1))))], [JSON.stringify([22, 22, "4px"])]);
    assert.equal(await f.getByRole("button", { name: "Close", exact: true }).getAttribute("title"), "Close (Ctrl+W)");
    assert.equal(await style(f.getByRole("button", { name: "Show as a Card", exact: true }), "color"), await color("--vscode-icon-foreground"));
    // hovered: toolbar.hoverBackground; pressed, it takes no focus (the caret stays in the box); checked:
    // actionBar.toggledBackground; a tool pressed takes none either
    const maximize = f.getByRole("button", { name: "Maximize Tile", exact: true });
    await maximize.hover();
    assert.equal(await style(maximize, "background-color"), await color("--vscode-toolbar-hoverBackground"));
    await box(SHORT).click();
    await maximize.click();
    const unmaximize = f.getByRole("button", { name: "Unmaximize Tile", exact: true });
    await unmaximize.waitFor({ timeout: 5000 });
    await dash.mouse.move(5, 5);
    assert.equal(await style(unmaximize, "background-color"), await color("--vscode-actionBar-toggledBackground"));
    assert.equal(await dash.evaluate(() => document.activeElement?.tagName), "TEXTAREA", "the keyboard where it was");
    await unmaximize.click();
    await f.getByRole("button", { name: "Maximize Tile", exact: true }).waitFor({ timeout: 5000 });
    const size = () => tile(SHORT).locator(".pane").evaluate((e) => getComputedStyle(e).getPropertyValue("--pane-scale").trim());
    const was = await size();
    await f.getByRole("button", { name: "Larger Text", exact: true }).click();
    assert.ok(await until(async () => (await size()) !== was, 5000), "Larger Text: its view's text");
    assert.equal(await dash.evaluate(() => document.activeElement?.tagName), "TEXTAREA", "the keyboard where it was");
    await f.getByRole("button", { name: "Smaller Text", exact: true }).click();
    assert.ok(await until(async () => (await size()) === was, 5000));
    // its colour, given in the frame's ⋯: the bar's ground that colour mixed into it, the tile framed in it, 3 px, over
    // it (nothing in it moves); it waits: the whole tile outlined, 2 px in the waiting colour, the colour's frame inside
    // it (both show)
    if ((await f.locator("[data-bar-color]").count()) === 0) {
      await f.getByRole("button", { name: "More Actions...", exact: true }).click();
      await menu().waitFor({ timeout: 10000 });
      await menu().getByRole("menuitemradio", { name: "Red", exact: true }).click();
      await menu().waitFor({ state: "detached", timeout: 5000 });
    }
    await tile(SHORT).locator(".area-frame.colored[data-bar-color=red]").waitFor({ timeout: 30000 }); // (once the status says so)
    // (as much of it as its theme keeps readable: --bar-tint, 30 % on a dark theme, 18 % on a light one)
    const tint = (await style(f, "--bar-tint")).trim();
    assert.equal(tint, await dash.evaluate(() => (document.body.classList.contains("vscode-light") ? "18%" : "30%")));
    const tinted = await dash.evaluate((pc) => {
      const probe = document.createElement("span");
      probe.style.background = `color-mix(in srgb, #e5534b ${pc}, var(--vscode-editorGroupHeader-tabsBackground))`;
      document.body.append(probe);
      const c = getComputedStyle(probe).backgroundColor;
      probe.remove();
      return c;
    }, tint);
    assert.equal(await style(f, "background-color"), tinted, "Red mixed into the bar's ground");
    const edge = tile(SHORT).locator(".area-frame-edge");
    assert.deepEqual(await edge.evaluate((e) => ["boxShadow", "top", "zIndex", "position", "pointerEvents"].map((k) => getComputedStyle(e)[k as "top"])),
      ["rgb(229, 83, 75) 0px 0px 0px 3px inset", "2px", "2", "absolute", "none"], "its frame, inside the waiting outline, over the tile");
    const outline = (id: string) => tile(id).locator(".area-tile-in").evaluate((e) => {
      const c = getComputedStyle(e, "::after");
      return c.content === "none" ? null : [c.borderTopWidth, c.borderTopStyle, c.borderTopColor, c.position, c.zIndex, c.top, c.left];
    });
    assert.deepEqual(await outline(SHORT), ["2px", "solid", await color("--td-waiting"), "absolute", "2", "0px", "0px"]);
    assert.equal(await outline(LONG), null, "a working one: none");
    assert.equal(await tile(LONG).locator(".area-frame-edge, .area-frame.colored").count(), 0, "one never coloured: none");
  });

  test("full and card keep the draft and its pictures; the card shows the row, the last lines and a small reply box", skip, async () => {
    await ready({ [LONG]: "full" });
    await live(LONG, "work");
    // a draft with a picture in it, as Ctrl+V or Attach files put one; the caret after "Check"
    const draft = "Check the parser [Image: /tmp/bench-picture.png] ";
    await box(LONG).fill(draft);
    await tile(LONG).locator(".pane-picture").waitFor({ timeout: 5000 });
    await box(LONG).evaluate((b: HTMLTextAreaElement) => b.setSelectionRange(5, 5));
    const fullBox = (await box(LONG).boundingBox())!.height;
    const sends = async (of: Locator) => (await of.locator(".pane-buttons button.btn").allInnerTexts()).map((t) => t.trim());
    const fullSends = await sends(tile(LONG));
    assert.ok(fullSends.some((t) => t.startsWith("Send")), fullSends.join(" | "));
    // (Claude's last reply as the full view shows it: its last paragraph)
    const lastWords = (await tile(LONG).locator(".pane-claude:not(.pane-thinking) .pane-body").last().locator("p").last().innerText()).trim();
    await tile(LONG).locator(".chat-view").evaluate((v) => v.setAttribute("data-same", ""));
    await showCard(LONG, true);
    const card = tile(LONG).locator(".chat-view.card");
    assert.equal(await tile(LONG).locator(".chat-view[data-same]").count(), 1, "the same view");
    assert.equal(await card.locator(".pane-list, .pane-head").count(), 0, "no conversation, no header");
    // the dashboard's row for its chat
    const row = card.locator(".card-row div.session");
    assert.equal((await row.locator("button.session-name").innerText()).trim(), "Bench long chat");
    assert.match(await row.locator(".state-text").innerText(), /^Working/);
    // its summary: your last message, one line; Claude's last reply rendered as in full, from its start
    // (faded where it's cut); what it does now
    assert.ok((await card.locator(".card-you-text").innerText()).trim().length > 0, "your last message");
    assert.equal((await card.locator(".card-reply-body .md > p").last().innerText()).trim(), lastWords, "its reply, rendered");
    assert.match(await card.locator(".card-now.working .card-now-label").innerText(), /^Working/);
    // its reply box: the chat's own, two lines high, the draft and its picture in it, its send and attach buttons
    assert.equal(await box(LONG).inputValue(), draft);
    assert.equal(await box(LONG).getAttribute("rows"), "2");
    assert.ok((await box(LONG).boundingBox())!.height < fullBox, "smaller");
    assert.equal(await card.locator(".pane-picture").count(), 1);
    assert.equal(await card.locator(".pane-buttons button.pane-attach").count(), 1);
    assert.deepEqual(await sends(card), fullSends, "its send buttons, as in full");
    // nothing in it moves: no Talpy, no blinking dot
    assert.equal(await card.locator("canvas.talpy-icon, .pane-dot, .pane-working").count(), 0);
    assert.ok(await until(() => keptCard(LONG) === true, 5000), "kept with the layout");
    // the caret where it was, the keyboard with it (a press on the frame's button keeps it): typed in the card, then in
    // full again, each where the caret was
    assert.equal(await dash.evaluate(() => document.activeElement?.classList.contains("pane-reply") ?? false), true, "the keyboard in the new box");
    await dash.keyboard.type("X");
    assert.equal(await box(LONG).inputValue(), `CheckX the parser [Image: /tmp/bench-picture.png] `);
    await showCard(LONG, false);
    assert.equal(await tile(LONG).locator(".chat-view[data-same]").count(), 1, "the same view, full again");
    await dash.keyboard.type("Y");
    assert.equal(await box(LONG).inputValue(), `CheckXY the parser [Image: /tmp/bench-picture.png] `);
    assert.equal(await tile(LONG).locator(".pane-picture").count(), 1);
    assert.equal(await box(LONG).getAttribute("rows"), "3");
    assert.ok(await until(() => keptCard(LONG) === false, 5000));
    await box(LONG).fill("");
  });

  test("a card's row has its ⋯ menu and its one state button", skip, async () => {
    await ready({ [LONG]: "card", [TURN]: "card" });
    await live(LONG, "work");
    const row = tile(LONG).locator(".card-row div.session");
    await row.hover();
    // working: Stop, then its ⋯, as its dashboard row
    const actions = await row.locator(".row-actions button").evaluateAll((all) => all.map((b) => b.getAttribute("aria-label")));
    assert.equal(actions.length, 2, actions.join(" | "));
    assert.match(actions[0]!, /stop this chat/i);
    assert.equal(actions[1], "More Actions...");
    await row.getByRole("button", { name: "More Actions...", exact: true }).click();
    await menu().waitFor({ timeout: 10000 });
    assert.equal(await menu().getByRole("menuitem", { name: "Open in Its Own Window" }).count(), 1);
    assert.equal(await menu().getByRole("menuitem", { name: "Open In", exact: true }).count(), 0, "it's there");
    await dash.keyboard.press("Escape");
    await menu().waitFor({ state: "detached", timeout: 5000 });
    // a recent chat's card: its dashboard line, its ⋯; its frame says it's not running and since when, as its row does
    // (on the dashboard, open here, it's a Not running row of its own, out of Recent chats), muted as that row
    const line = tile(TURN).locator(".card-row li.recent-item");
    assert.equal((await line.locator("button.recent-name").innerText()).trim(), "Bench turn chat");
    const ago = (await line.locator(".recent-ago").innerText()).trim();
    assert.equal(await recentLine("Bench turn chat").count(), 0, "not in Recent chats while it's open");
    const said = await dash.locator("#root div.session", { has: dash.locator("button.session-name", { hasText: "Bench turn chat" }) })
      .locator(".state-text").innerText();
    assert.match(said, /^Not running · \d/);
    assert.match(ago, /ago$/);
    assert.equal(await frame(TURN).locator(".area-frame-state").innerText(), said);
    assert.match((await frame(TURN).locator(".area-frame-state").getAttribute("class")) ?? "", /\bst-not-running\b/);
    await line.hover();
    await line.getByRole("button", { name: "More Actions...", exact: true }).click();
    await menu().waitFor({ timeout: 10000 });
    assert.equal(await menu().getByRole("menuitem", { name: "Open in Its Own Window" }).count(), 1);
    assert.equal(await menu().getByRole("menuitem", { name: "Open In", exact: true }).count(), 0);
    await dash.keyboard.press("Escape");
    await menu().waitFor({ state: "detached", timeout: 5000 });
  });

  test("in view \"area\", a card's row shows the chat's new state", { ...skip, timeout: 120000 }, async () => {
    await ready({ [LONG]: "card" });
    const cardState = () => tile(LONG).locator(".card-row .state-text").innerText();
    await live(LONG, "end");
    assert.ok(await until(async () => /^Idle/.test(await cardState()), 30000), await cardState());
    // the area alone: the dashboard held, nobody sees it
    await view("area");
    try {
      cw!.work(LONG);
      assert.ok(await until(async () => /^Working/.test(await cardState()), 30000), await cardState());
      assert.equal(await tile(LONG).locator(".card-row div.session").evaluate((e) => e.classList.contains("st-working")), true);
      assert.match(await frame(LONG).locator(".area-frame-state").innerText(), /^Working/);
      assert.match(await dashRow("Bench long chat").locator(".state-text").innerText(), /^Idle/, "the dashboard, held, as it was");
    } finally {
      await view("both"); // (the dashboard beside it again)
    }
  });

  // In a card a key acts only on what the card draws: never sending, allowing or answering what it doesn't show (its
  // view's prompt, a suggested reply). Ctrl+F alone does more: the tile in full, its find bar open
  test("keys in a card: Alt+Y allows nothing; Ctrl+F shows it in full with its find bar", { ...skip, timeout: 120000 }, async () => {
    await ready({ [SHORT]: "card" });
    const answered = cw!.answers().length;
    await box(SHORT).click();
    await dash.keyboard.press("Alt+y");
    await new Promise((done) => setTimeout(done, 2000));
    assert.equal(cw!.answers().length, answered, "nothing allowed");
    assert.equal(await tile(SHORT).locator(".chat-view.card").count(), 1, "still a card");
    await box(SHORT).click();
    await dash.keyboard.press("Control+f");
    await tile(SHORT).locator(".chat-view:not(.card) .pane-find").waitFor({ timeout: 10000 });
    assert.ok(await until(() => dash.evaluate(() => !!document.activeElement?.closest(".pane-find")), 5000), "the keyboard in its find bar");
    assert.ok(await until(() => keptCard(SHORT) === false, 5000), "kept full");
    await dash.keyboard.press("Escape");
  });

  test("a tile of a chat that ends stays and shows it done; one deleted says so with Close", { ...skip, timeout: 120000 }, async () => {
    await ready({ [LONG]: "full", [TURN]: "full" });
    await live(LONG, "end");
    const state = frame(LONG).locator(".area-frame-state");
    assert.equal(await style(state, "color"), await onPill("--td-idle"), "its row's done colour, readable on its pill");
    assert.equal(await tile(LONG).count(), 1, "the tile stays");
    assert.ok(await until(async () => (await tile(LONG).locator(".pane-working").count()) === 0, 10000), "no working line");
    assert.equal(await tile(LONG).locator(".pane-you").count() > 0, true, "its conversation still there");
    // the turn chat deleted while the area shows it: its tile says so, with Close (full, and as a card); its transcript
    // back afterwards, for the tests after this one
    const transcript = path.join(cw!.env.HOME!, ".claude", "projects", path.join(cw!.env.HOME!, "repos", "bench-app").replace(/\//g, "-"), `${TURN}.jsonl`);
    assert.ok(fs.existsSync(transcript), transcript);
    const kept = fs.readFileSync(transcript);
    fs.rmSync(transcript);
    try {
      const gone = tile(TURN).locator(".tile-gone");
      await gone.waitFor({ timeout: 60000 });
      assert.equal((await gone.locator("span").innerText()).trim(), "This chat is gone.");
      await showCard(TURN, true);
      await tile(TURN).locator(".chat-view.card .tile-gone").waitFor({ timeout: 5000 });
      await tile(TURN).locator(".tile-gone").getByRole("button", { name: "Close", exact: true }).click();
      assert.ok(await until(async () => (await tile(TURN).count()) === 0, 10000), "closed");
      assert.ok(await until(() => !keptTiles().includes(TURN), 5000), "and out of the layout kept");
    } finally {
      fs.writeFileSync(transcript, kept);
    }
  });

  // In the chat area alone the view switch is the window's own title bar's (as a tile's first button it was found only
  // by chance), across its top, at the window's top right: in no tile's frame, over no tile's control, one tile or a
  // split; its Dashboard goes to the dashboard alone. Beside the dashboard, the same place; the dashboard's toolbar has
  // none then
  test("in the chat area alone, the view switch is the title bar's: in no tile's frame, over no tile's control", { ...skip, timeout: 120000 }, async () => {
    // (what lies under it: a tile's control, or anything of a tile's at its centre)
    const under = () => dash.evaluate(() => {
      const sw = document.querySelector<HTMLElement>("#titlebar .view-switch");
      if (!sw) return ["no switch"];
      const r = sw.getBoundingClientRect();
      const meets = (o: DOMRect) => o.width > 0 && o.left < r.right && o.right > r.left && o.top < r.bottom && o.bottom > r.top;
      const found = [...document.querySelectorAll<HTMLElement>("#area .area-tile")].filter((el) => meets(el.getBoundingClientRect()))
        .map((el) => el.getAttribute("data-tile") ?? "");
      const at = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
      return at && sw.contains(at) ? found : [...found, `at its centre: ${at?.className}`];
    });
    const inFrames = () => dash.locator("#area .area-frame .view-switch, #area .area-frame button[aria-label^='Switch Dashboard']").count();
    await ready({ [SHORT]: "full", [LONG]: "full" });
    // one tile: the other closed
    await frame(LONG).getByRole("button", { name: "Close", exact: true }).click();
    assert.ok(await until(async () => (await tile(LONG).count()) === 0, 10000));
    await view("area");
    try {
      assert.deepEqual(await under(), [], "one tile: nothing under it");
      assert.equal(await inFrames(), 0, "in no tile's frame");
      // a split: two side by side
      await view("both");
      await ready({ [SHORT]: "full", [LONG]: "full" });
      await view("area");
      assert.deepEqual(await under(), [], "a split: nothing under it");
      assert.equal(await inFrames(), 0);
      assert.equal((await dash.locator("#titlebar .window-title").innerText()).trim(), "Talpy Den · Chat area · 2 chats");
      await dash.locator("#titlebar .view-switch").getByRole("button", { name: "Dashboard", exact: true }).click();
      assert.ok(await until(async () => (await shownView()) === "dashboard", 10000), await shownView());
    } finally {
      await view("both");
    }
    assert.equal(await dash.locator(".view-title .view-switch").count(), 0, "beside the dashboard: the title bar's alone");
    assert.deepEqual(await under(), [], "beside the dashboard too");
  });

  const twoFrames = () => dash.evaluate(() => new Promise<void>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done()))));

  // The switch to the dashboard alone hides the tile with the keyboard, and its keys
  // with it: Alt+Y and Alt+N answer nothing, Ctrl+W closes nothing, the command menu lists no Talpy Chat command (its
  // focused box was blurred with no relatedTarget, which its view's focusout left be)
  test("a tile hidden by the switch to the dashboard alone keeps no keyboard: Alt+Y and Ctrl+W do nothing", { ...skip, timeout: 120000 }, async () => {
    await ready({ [SHORT]: "full" });
    await tile(SHORT).locator(".ask-box").waitFor({ timeout: 60000 });
    const answered = cw!.answers().length;
    await box(SHORT).click();
    await view("dashboard");
    try {
      for (const key of ["Alt+y", "Alt+n", "Control+w"]) await dash.keyboard.press(key);
      await new Promise((done) => setTimeout(done, 1500));
      assert.equal(cw!.answers().length, answered, "nothing answered");
      assert.ok(keptTiles().includes(SHORT), "the tile still in the layout");
      await dash.keyboard.press("Control+Shift+P");
      const rows = dash.locator(".command-menu .quick-input-row .quick-input-label");
      await rows.first().waitFor({ timeout: 10000 });
      assert.deepEqual((await rows.allInnerTexts()).filter((r) => r.startsWith("Talpy Chat:")), [], "no tile's commands");
      await dash.keyboard.press("Escape");
    } finally {
      await view("both");
    }
    assert.equal(await tile(SHORT).count(), 1);
  });

  // A tile dragged out of the window opens its chat in its own window and closes the tile, as VS Code 1.147
  // moves a group dragged out of its window into a window of its own (workbench.editor.dragToOpenWindow, true by default)
  test("a tile dragged out of the window opens its chat in its own window, the tile closed", { ...skip, timeout: 120000 }, async () => {
    await ready({ [SHORT]: "full", [LONG]: "full" });
    const name = (await frame(LONG).locator(".area-frame-name").boundingBox())!;
    const from = { x: Math.round(name.x + 10), y: Math.round(name.y + name.height / 2) };
    const opened = app3.waitForEvent("window", { predicate: (p) => p.url().endsWith("/chat.html"), timeout: 30000 });
    await dash.mouse.move(from.x, from.y);
    await dash.mouse.down();
    await dash.mouse.move(from.x + 20, from.y + 20, { steps: 4 });
    assert.equal(await dash.locator(".area-drag-label").count(), 1, "dragged");
    await dash.mouse.move(-40, from.y + 20, { steps: 6 });
    await dash.mouse.up();
    const chat = await opened;
    await chat.locator(".pane-you").first().waitFor({ timeout: 60000 });
    assert.ok(await until(async () => (await tile(LONG).count()) === 0, 10000), "the tile closed");
    assert.ok(await until(() => !keptTiles().includes(LONG), 5000), "and out of the layout kept");
    assert.equal(await tile(SHORT).count(), 1, "the other stays");
    await chat.close();
  });

  // A row's name (a button) is a handle as the rest of its row is, as a VS Code list row drags by its label;
  // let go, it was a drag, not a click on the name
  test("a row's name starts a drag as the rest of the row does", { ...skip, timeout: 120000 }, async () => {
    await ready({ [SHORT]: "full" });
    if ((await recentLine(NAMES[TURN]).count()) === 0) await dash.locator("#root button.recent-toggle").first().click();
    const name = (await recentLine(NAMES[TURN]).locator("button.recent-name").boundingBox())!;
    const v = (await tile(SHORT).locator(".area-tile-body").boundingBox())!;
    const windows = app3.windows().length;
    await dash.mouse.move(Math.round(name.x + 10), Math.round(name.y + name.height / 2));
    await dash.mouse.down();
    await dash.mouse.move(Math.round(v.x + v.width - 12), Math.round(v.y + v.height / 2), { steps: 10 });
    assert.equal(await dash.locator(".area-drag-label").count(), 1, "dragged by its name");
    await dash.mouse.up();
    await tile(TURN).locator(".chat-view .pane-you").first().waitFor({ timeout: 60000 });
    await new Promise((done) => setTimeout(done, 500));
    assert.equal(app3.windows().length, windows, "no click on the name: no window opened");
    await frame(TURN).getByRole("button", { name: "Close", exact: true }).click();
    assert.ok(await until(async () => (await tile(TURN).count()) === 0, 10000));
  });

  // The dashboard's sash dragged while the layout changes (a tile turned into a card by its frame's button,
  // from the keys, mid-drag): the dashboard as wide as the drag has it, no frame snapped back to its kept width
  test("the dashboard's sash dragged while the layout changes keeps the drag's width", { ...skip, timeout: 120000 }, async () => {
    await ready({ [SHORT]: "full" });
    const dashW = () => dash.evaluate(() => document.documentElement.style.getPropertyValue("--dash-w"));
    const sash = dash.locator("#area .area-sash");
    const s = (await sash.boundingBox())!;
    const [x, y] = [Math.round(s.x + s.width / 2), Math.round(s.y + s.height / 2)];
    const kept = await dashW();
    await frame(SHORT).getByRole("button", { name: "Show as a Card", exact: true }).focus();
    await dash.mouse.move(x, y);
    await dash.mouse.down();
    try {
      await dash.mouse.move(x + 60, y, { steps: 4 });
      await twoFrames();
      const dragged = await dashW();
      assert.notEqual(dragged, kept, "dragged");
      await dash.keyboard.press("Enter"); // (Show as a Card: a change of the layout, mid-drag)
      await tile(SHORT).locator(".chat-view.card").waitFor({ timeout: 5000 });
      await twoFrames();
      assert.equal(await dashW(), dragged, "the drag's width still");
    } finally {
      await dash.mouse.up();
    }
    // (as it was, for what follows: its first width, full)
    const at = (await sash.boundingBox())!;
    await dash.mouse.dblclick(Math.round(at.x + at.width / 2), Math.round(at.y + at.height / 2));
    await showCard(SHORT, false);
  });
});

// A tile nobody sees draws nothing (the view "dashboard", another tile maximized, the window hidden or the
// screen locked): what comes for it is kept and drawn once it's seen again, its surface isn't visible (the core reads
// nothing for it), and a card draws once, then nothing till its chat changes. Paints are the dashboard window's
// offscreen paint events, each with the rectangle it drew again: in the window's own views only those meeting the chat
// area count (Talpy moves in the dashboard's header while a chat works: Header.tsx), hidden or locked every one. The
// dashboard's pets are off (showPet: false); the long chat runs, working, the short one is a recent chat, still
describe("tiles nobody sees", () => {
  const SHORT = "b0000000-0000-4000-8000-000000000001"; // ("Bench short chat", a recent one)
  const LONG = "b0000000-0000-4000-8000-000000000002"; // ("Bench long chat", working)
  type Rect = { x: number; y: number; width: number; height: number };
  type Main = { talpyDenTest: { pages: { window: { webContents: { on(e: string, fn: (...a: unknown[]) => void): void; send(c: string, ...a: unknown[]): void } }; hide(): void; show(): Promise<void> } };
                dirty: Rect[]; told: { key: string; state: string }[]; seenTold: boolean[] };
  let uw: World | undefined;
  let app4: ElectronApplication;
  let dash: Page;

  before(async () => {
    if ("skip" in shown) return;
    uw = await makeWorld(shown.kind, { chats: true, settings: { showPet: false }, live: [{ id: LONG, state: "working" }] });
    app4 = await uw.launch();
    dash = await app4.firstWindow();
    await dash.locator("div.session button.session-name", { hasText: "Bench long chat" }).waitFor({ timeout: 60000 });
    // the window's paints (the rectangle each drew again) and what its tiles' chats say, kept in the main process
    await app4.evaluate(() => {
      const g = globalThis as unknown as Main;
      g.dirty = [];
      g.told = [];
      g.seenTold = [];
      const contents = g.talpyDenTest.pages.window.webContents;
      contents.on("paint", (_e: unknown, d: unknown) => void g.dirty.push({ ...(d as Rect) }));
      const send = contents.send.bind(contents);
      contents.send = (channel: string, ...args: unknown[]) => {
        const m = args[0] as { type?: string; key?: string; m?: { type?: string; chat?: { state?: string } } } | undefined;
        if (channel === "talpy:message" && m?.type === "tile" && m.m?.type === "chat") g.told.push({ key: m.key!, state: m.m.chat!.state! });
        if (channel === "talpy:message" && m?.type === "visible") g.seenTold.push(!!(m as { visible?: boolean }).visible);
        send(channel, ...args);
      };
    });
    await windowTo(440, 780); // (the headless platform's window is made at its minimum)
  }, { timeout: 180000 });

  after(async () => {
    await uw?.dispose();
  });

  const windowTo = async (width: number, height: number) => {
    await app4.evaluate((_electron, s) => (globalThis as { talpyDenTest?: { pages: { window?: { setSize(w: number, h: number): void } } } }).talpyDenTest!.pages.window!.setSize(s.width, s.height), { width, height });
    await dash.waitForFunction((w) => innerWidth === w, width);
  };
  const tile = (id: string) => dash.locator(`#area .area-tile[data-tile="|${id}"]`);
  const frame = (id: string) => tile(id).locator(".area-frame");
  const shownView = () => dash.evaluate(() => ["dashboard", "both", "area"].filter((v) => document.documentElement.classList.contains(`area-${v}`)).join(" "));
  const view = async (want: string) => {
    for (let i = 0; i < 3 && (await shownView()) !== want; i++) await dash.keyboard.press("Control+B");
    assert.ok(await until(async () => (await shownView()) === want, 10000), await shownView());
  };
  const rowName = (id: string) => (id === LONG ? dash.locator("#root div.session button.session-name", { hasText: "Bench long chat" })
    : dash.locator("#root li.recent-item button.recent-name", { hasText: "Bench short chat" }));
  // These chats' tiles (each added by its row's or line's menu if it isn't there), the dashboard beside them, the window
  // wide enough, nothing with the keyboard (a caret blinks)
  const ready = async (ids: string[]) => {
    await view("both");
    const unmaximize = dash.locator("#area .area-frame").getByRole("button", { name: "Unmaximize Tile", exact: true });
    if ((await unmaximize.count()) > 0) await unmaximize.first().click();
    if ((await dash.evaluate(() => innerWidth)) !== 1800) await windowTo(1800, 900);
    for (const id of ids) {
      if ((await tile(id).count()) > 0) continue;
      if (id === SHORT && (await rowName(SHORT).count()) === 0) await dash.locator("#root button.recent-toggle").first().click();
      await rowName(id).click({ button: "right" });
      await dash.getByRole("menuitem", { name: "Open In", exact: true }).click();
      await dash.getByRole("menuitem", { name: "Chat Area, Side by Side" }).click();
      await tile(id).locator(".chat-view .pane-you").first().waitFor({ timeout: 60000 });
    }
    await dash.evaluate(() => (document.activeElement as HTMLElement | null)?.blur?.());
  };
  const areaRect = async (): Promise<Rect> => {
    const r = (await dash.locator("#area").boundingBox())!;
    return { x: r.x, y: r.y, width: r.width, height: r.height };
  };
  const meets = (d: Rect, r: Rect) => d.x < r.x + r.width && d.x + d.width > r.x && d.y < r.y + r.height && d.y + d.height > r.y;
  const seenTold = () => app4.evaluate(() => (globalThis as unknown as Main).seenTold.length);
  // (the page told it isn't seen, after the since-th time it was told, and done drawing as it took that: no paint for
  // 500 ms, within 10 s. Its last frames as it stops (Talpy's step in the header, the whole page once) can land 350 ms
  // after it was told while other suites load the machine: counted as the chat's, they failed the hidden case in most
  // runs. A page that goes on drawing never gets quiet)
  const unseen = async (since: number, what: string) => {
    assert.ok(await until(() => app4.evaluate((_e, n) => (globalThis as unknown as Main).seenTold.slice(n).includes(false), since), 10000),
      `${what}: the page told it isn't seen`);
    const end = Date.now() + 10000;
    let quiet = false;
    while (!quiet && Date.now() < end) {
      await app4.evaluate(() => void ((globalThis as unknown as Main).dirty.length = 0));
      await new Promise((done) => setTimeout(done, 500));
      quiet = (await app4.evaluate(() => (globalThis as unknown as Main).dirty.length)) === 0;
    }
    assert.ok(quiet, `${what}: the window draws nothing once the page took it`);
  };
  // (the long chat's state changed (working, or its turn over: idle), and the paints from then till 2 s after its tile
  // was told of it, those meeting where (every one: null); and the tile's own element's changes meanwhile)
  const whileItChanges = async (to: "work" | "end", where: Rect | null) => {
    await dash.evaluate((id) => {
      const w = window as unknown as { tileChanges: number; tileSaid: string[]; tileWatch?: MutationObserver };
      w.tileWatch?.disconnect();
      w.tileChanges = 0;
      w.tileSaid = [];
      // (what changed, for a failure to say: the first few, each its kind and where)
      const where = (n: Node) => {
        const e = n instanceof Element ? n : n.parentElement;
        return `${e?.tagName.toLowerCase() ?? "?"}${e?.className ? `.${String(e.className).trim().split(/\s+/).join(".")}` : ""}`;
      };
      w.tileWatch = new MutationObserver((all) => {
        w.tileChanges += all.length;
        for (const r of all.slice(0, Math.max(0, 6 - w.tileSaid.length))) {
          w.tileSaid.push(`${r.type}${r.attributeName ? ` ${r.attributeName}` : ""} on ${where(r.target)}` +
            (r.type === "characterData" ? ` (${JSON.stringify(r.target.textContent)})` : "") + ` at ${Math.round(performance.now())}`);
        }
      });
      w.tileWatch.observe(document.querySelector(`#area .area-tile[data-tile="|${id}"]`)!, { subtree: true, childList: true, attributes: true, characterData: true });
    }, LONG);
    await new Promise((done) => setTimeout(done, 100));
    const told = await app4.evaluate(() => (globalThis as unknown as Main).told.length);
    await app4.evaluate(() => void ((globalThis as unknown as Main).dirty.length = 0));
    // (counted from the chat's change on: what came before it isn't the chat's)
    const changedAt = Math.round(await dash.evaluate(() => {
      const w = window as unknown as { tileChanges: number; tileSaid: string[] };
      w.tileChanges = 0;
      w.tileSaid = [];
      return performance.now();
    }));
    uw![to](LONG);
    const state = to === "work" ? "working" : "idle";
    assert.ok(await until(() => app4.evaluate((_e, a) => (globalThis as unknown as Main).told.slice(a.told).some((t) => t.key === `|${a.id}` && t.state === a.state),
      { told, id: LONG, state }), 40000), `its tile told it's ${state}`);
    await new Promise((done) => setTimeout(done, 2000));
    const dirty = await app4.evaluate(() => (globalThis as unknown as Main).dirty.slice());
    const { changes, said } = await dash.evaluate(() => {
      const w = window as unknown as { tileChanges: number; tileSaid: string[]; tileWatch?: MutationObserver };
      w.tileWatch?.disconnect();
      return { changes: w.tileChanges, said: w.tileSaid };
    });
    return { paints: where ? dirty.filter((d) => meets(d, where)) : dirty, changes, said, changedAt };
  };

  test("nothing is drawn by a tile nobody sees: the dashboard's view, another tile maximized, the window hidden or locked", { ...skip, timeout: 300000 }, async (t) => {
    await ready([LONG, SHORT]);
    const seen: Record<string, number> = {};
    // the view "dashboard": the area hidden (the window narrows to the dashboard). While the long chat's turn ends there,
    // the dashboard draws its own row and its header's Talpy stops (Header.tsx), so then the unseen tile's own changes
    // (its element's) carry the case; once the dashboard is still (nothing works, the pets off), every paint of the
    // window counts: none
    await view("dashboard");
    await dash.waitForFunction(() => innerWidth === 440, undefined, { timeout: 10000 }).catch(() => undefined);
    // (two frames drawn first: in the one after the switch, the area's size observer places the hidden area's tiles in
    // 0 × 0, the long one's width and height its own element's 2 changes; under CI's Xvfb the window's resize held that
    // frame back past the count's start)
    await dash.evaluate(() => new Promise<void>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done()))));
    const dashboard = await whileItChanges("end", null);
    assert.equal(dashboard.changes, 0, `the view "dashboard": the unseen tile changed ${dashboard.changes} times: ${JSON.stringify(dashboard)}`);
    await new Promise((done) => setTimeout(done, 1000));
    await app4.evaluate(() => void ((globalThis as unknown as Main).dirty.length = 0));
    await new Promise((done) => setTimeout(done, 2000));
    seen.dashboard = (await app4.evaluate(() => (globalThis as unknown as Main).dirty.length));
    assert.equal(seen.dashboard, 0, "the view \"dashboard\", nothing working: no paint in 2 s");
    // another tile maximized, the area alone: the long one under it changes, the short one still
    await view("area");
    await windowTo(1800, 900);
    await frame(SHORT).getByRole("button", { name: "Maximize Tile", exact: true }).click();
    // (Maximize takes the keyboard into the tile a moment later: out of it again, or its caret blinks there)
    await until(() => dash.evaluate(() => document.activeElement?.tagName === "TEXTAREA"), 2000);
    await dash.evaluate(() => (document.activeElement as HTMLElement | null)?.blur?.());
    assert.equal(await tile(LONG).evaluate((e) => (e as HTMLElement).hidden), true, "under it: hidden");
    const maximized = await whileItChanges("work", await areaRect());
    seen.maximized = maximized.paints.length;
    assert.deepEqual([maximized.paints.length, maximized.changes], [0, 0], `another maximized: ${JSON.stringify(maximized)}`);
    await frame(SHORT).getByRole("button", { name: "Unmaximize Tile", exact: true }).click();
    await view("both");
    await dash.evaluate(() => (document.activeElement as HTMLElement | null)?.blur?.());
    // the window hidden: every paint
    const shownOnes = await seenTold();
    await app4.evaluate(() => (globalThis as unknown as Main).talpyDenTest.pages.hide());
    try {
      await unseen(shownOnes, "hidden");
      const hidden = await whileItChanges("end", null);
      seen.hidden = hidden.paints.length;
      assert.equal(hidden.paints.length, 0, `hidden: ${JSON.stringify(hidden)}`);
    } finally {
      await app4.evaluate(() => (globalThis as unknown as Main).talpyDenTest.pages.show());
    }
    await dash.evaluate(() => (document.activeElement as HTMLElement | null)?.blur?.());
    // the screen locked: every paint, the window shown
    const unlocked = await seenTold();
    uw!.lock(true);
    try {
      await unseen(unlocked, "locked");
      const locked = await whileItChanges("work", null);
      seen.locked = locked.paints.length;
      assert.deepEqual([locked.paints.length, locked.changes], [0, 0], `locked: ${JSON.stringify(locked)}`);
    } finally {
      uw!.lock(false);
      t.diagnostic(`paints of a tile nobody sees while its chat changes: ${JSON.stringify(seen)}`);
    }
  });

  test("a tile shown again draws what came meanwhile", { ...skip, timeout: 180000 }, async () => {
    await ready([LONG, SHORT]);
    uw!.work(LONG);
    const state = () => frame(LONG).locator(".area-frame-state").innerText();
    assert.ok(await until(async () => /^Working/.test(await state()), 40000), await state());
    // the view "dashboard": the long chat's turn over meanwhile, the dashboard's row says so; its tile, unseen, as it was
    await view("dashboard");
    uw!.end(LONG);
    const row = dash.locator("#root div.session", { has: dash.locator("button.session-name", { hasText: "Bench long chat" }) });
    assert.ok(await until(async () => /^Idle/.test(await row.locator(".state-text").innerText()), 40000), "the dashboard has it");
    await new Promise((done) => setTimeout(done, 500));
    assert.match(await state(), /^Working/, "the tile nobody sees: as it was");
    assert.equal(await tile(LONG).locator(".pane-working").count(), 1, "its view too");
    // seen again: what came
    await view("both");
    assert.ok(await until(async () => /^Idle/.test(await state()), 5000), await state());
    assert.ok(await until(async () => (await tile(LONG).locator(".pane-working").count()) === 0, 5000), "its view, its turn over");
    uw!.work(LONG);
    assert.ok(await until(async () => /^Working/.test(await state()), 40000), "seen: at once");
  });

  test("a card of a working chat draws once, then nothing", { ...skip, timeout: 180000 }, async (t) => {
    await ready([LONG, SHORT]);
    if ((await tile(LONG).locator(".chat-view.card").count()) === 0) await frame(LONG).getByRole("button", { name: "Show as a Card", exact: true }).click();
    await tile(LONG).locator(".chat-view.card .card-row div.session").waitFor({ timeout: 10000 });
    uw!.work(LONG);
    assert.ok(await until(async () => /^Working/.test(await tile(LONG).locator(".card-row .state-text").innerText()), 40000));
    await dash.evaluate(() => (document.activeElement as HTMLElement | null)?.blur?.());
    await dash.mouse.move(5, 5);
    // drawn: then nothing over 2 s where it is, while it works
    const r = (await tile(LONG).boundingBox())!;
    await new Promise((done) => setTimeout(done, 500));
    await app4.evaluate(() => void ((globalThis as unknown as Main).dirty.length = 0));
    await new Promise((done) => setTimeout(done, 2000));
    const paints = (await app4.evaluate(() => (globalThis as unknown as Main).dirty.slice())).filter((d) => meets(d, r));
    t.diagnostic(`a working chat's card, paints in 2 s: ${paints.length}`);
    assert.equal(paints.length, 0, JSON.stringify(paints));
    // its chat changes: drawn once more, then nothing
    const changed = await whileItChanges("end", r);
    assert.ok(changed.paints.length > 0, "its turn over: drawn");
    await new Promise((done) => setTimeout(done, 300));
    await app4.evaluate(() => void ((globalThis as unknown as Main).dirty.length = 0));
    await new Promise((done) => setTimeout(done, 2000));
    assert.equal((await app4.evaluate(() => (globalThis as unknown as Main).dirty.slice())).filter((d) => meets(d, r)).length, 0, "then nothing");
    await frame(LONG).getByRole("button", { name: "Show in Full", exact: true }).click();
  });
});

// By default a click opens a chat in the chat area, in full as VS Code opens an editor, and a right-click offers the
// other places, the default among them, so it isn't missed (one menu, no word Click). Open chats in's default, in the
// real app: a click shows the chat in the chat area, in place of the one shown there, no window of its own; its menu's
// Open In ▸ has the places, Chat area marked Default, opens it side by side, and its Change Default… sets the default,
// in settings.json
describe("a click opens a chat in the chat area", () => {
  const SHORT = "b0000000-0000-4000-8000-000000000001"; // ("Bench short chat")
  const LONG = "b0000000-0000-4000-8000-000000000002"; // ("Bench long chat")
  let ow: World | undefined;
  let app5: ElectronApplication;
  let dash: Page;

  before(async () => {
    if ("skip" in shown) return;
    ow = await makeWorld(shown.kind, { chats: true, settings: { showPet: false }, live: [{ id: SHORT, state: "working" }, { id: LONG, state: "working" }] });
    app5 = await ow.launch();
    dash = await app5.firstWindow();
    await dash.locator("div.session button.session-name", { hasText: "Bench long chat" }).waitFor({ timeout: 60000 });
    // (the headless platform's window is made at its minimum: the size AppPages made it, as a window manager would)
    await app5.evaluate(() => {
      const win = (globalThis as { talpyDenTest?: { pages: { window?: { setSize(w: number, h: number): void } } } }).talpyDenTest!.pages.window!;
      win.setSize(440, 780);
    });
  }, { timeout: 180000 });

  after(async () => {
    await ow?.dispose();
  });

  const tileKeys = () => dash.locator("#area .area-tile").evaluateAll((els) => els.map((e) => e.getAttribute("data-tile")));
  const tilesAre = async (want: string[]) => until(async () => JSON.stringify(await tileKeys()) === JSON.stringify(want), 30000);
  const nameOf = (name: string) => dash.locator("div.session button.session-name", { hasText: name });
  const windowTitles = () => app5.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().map((w) => w.getTitle()).sort());

  test("a click shows the chat in the chat area, in place of the one there, with no window of its own", skip, async () => {
    await nameOf("Bench short chat").click();
    assert.ok(await tilesAre([`|${SHORT}`]), JSON.stringify(await tileKeys()));
    await dash.locator(`#area .area-tile[data-tile="|${SHORT}"] .chat-view .pane-you`).first().waitFor({ timeout: 60000 });
    await nameOf("Bench long chat").click();
    assert.ok(await tilesAre([`|${LONG}`]), JSON.stringify(await tileKeys()));
    assert.deepEqual(await windowTitles(), ["Talpy Den"]);
  });

  test("its right-click menu: Open In, its places with the default marked, where it reopens, and Change Default… opens Settings there", skip, async () => {
    await nameOf("Bench short chat").click({ button: "right" });
    const openIn = dash.getByRole("menuitem", { name: "Open In", exact: true });
    await openIn.waitFor({ timeout: 5000 });
    for (const gone of ["Open in the Chat Area", "Open Side by Side", "Open in Its Own Window", "Click opens in"])
      assert.equal(await dash.getByRole("menuitem", { name: gone }).count(), 0, gone);
    await openIn.click();
    const sub = dash.locator(".toolbar-submenu");
    await sub.waitFor({ timeout: 5000 });
    const rows = await sub.locator("[data-sub-row]").evaluateAll((all) => all.map((b) => [b.querySelector(".toolbar-menu-label")?.textContent?.trim(),
      b.querySelector(".toolbar-menu-keybinding")?.textContent?.trim() ?? ""]));
    assert.deepEqual(rows, [["Chat Area", "Default"], ["Chat Area, Side by Side", ""], ["Its Own Window", ""], ["Terminal", ""], ["Change Default…", ""]]);
    assert.equal(await sub.locator("[role=separator]").count(), 2, "a line above Terminal and above Change Default…");
    // (beside the menu, or, with no room beside it, under Open in: never over it, where a click on it hit Chat area)
    const [e, s] = [(await openIn.boundingBox())!, (await sub.boundingBox())!];
    assert.ok(s.x >= e.x + e.width - 1 || s.x + s.width <= e.x + 1 || s.y >= e.y + e.height - 1 || s.y + s.height <= e.y + 1, JSON.stringify([e, s]));
    await dash.getByRole("menuitem", { name: "Chat Area, Side by Side" }).click();
    assert.ok(await tilesAre([`|${LONG}`, `|${SHORT}`]), JSON.stringify(await tileKeys()));
    // Change Default…: Settings, searched to Click opens and Open chats in (their ids), Click opens highlighted; Its own
    // window picked there, in settings.json
    await nameOf("Bench short chat").click({ button: "right" });
    await dash.getByRole("menuitem", { name: "Open In", exact: true }).click();
    await dash.getByRole("menuitem", { name: "Change Default…" }).click();
    const row = dash.locator('.setting-item[data-key="chatOpensIn"]');
    await row.waitFor({ timeout: 10000 });
    assert.ok(await until(async () => (await dash.locator(".settings-search-input").inputValue()) === "@id:talpyDen.clickOpens,talpyDen.chatOpensIn", 5000));
    assert.deepEqual(await dash.locator(".setting-item:visible").evaluateAll((all) => all.map((e) => (e as HTMLElement).dataset.key)), ["clickOpens", "chatOpensIn"]);
    assert.ok(await until(() => dash.locator('.setting-item[data-key="clickOpens"]').evaluate((e) => e.classList.contains("focused")), 5000), "highlighted");
    const select = row.locator("select.setting-select");
    assert.deepEqual(await select.locator("option").allInnerTexts(), ["Chat area", "Chat area, side by side", "Its own window"]);
    await select.selectOption("window");
    const settingsFile = path.join(ow!.env.XDG_CONFIG_HOME!, "talpy-den", "settings.json");
    const written = (): Record<string, unknown> => {
      try {
        return JSON.parse(fs.readFileSync(settingsFile, "utf8")) as Record<string, unknown>;
      } catch {
        return {};
      }
    };
    assert.ok(await until(() => written().chatOpensIn === "window", 10000), JSON.stringify(written()));
  });

  // (A label was once cut there, "Chat ar…" beside Default, with room to spare; the empty area's line named its ⋯ and
  // > glyphs.) At 110 % (the CI image's font cut both there, a menu sized to the pixel losing a fraction of one to
  // rounding) no label of the menu nor of Open in is cut; the empty area says what a click does
  test("at 110 % no label of the menu or of Open in is cut; the empty area says how to open a chat there", skip, async () => {
    await dash.getByRole("button", { name: "Back", exact: true }).click(); // (from the settings page: the dashboard)
    const cut = () => dash.evaluate(() => [...document.querySelectorAll<HTMLElement>(".toolbar-menu-label")].filter((l) => {
      const probe = document.createElement("span"); // (the label's words at their own width, to the fraction of a pixel)
      probe.textContent = l.textContent;
      probe.style.cssText = "position: fixed; left: 0; top: 0; white-space: nowrap; visibility: hidden";
      l.appendChild(probe);
      const words = probe.getBoundingClientRect().width;
      probe.remove();
      const s = getComputedStyle(l);
      return words > l.getBoundingClientRect().width - parseFloat(s.paddingLeft) - parseFloat(s.paddingRight) + 0.01;
    }).map((l) => l.textContent));
    const zoom = (z: number) => app5.evaluate(({ BrowserWindow }, f) => BrowserWindow.getAllWindows().find((w) => w.getTitle() === "Talpy Den")!.webContents.setZoomFactor(f), z);
    await zoom(1.1);
    try {
      await nameOf("Bench short chat").click({ button: "right" });
      const openIn = dash.getByRole("menuitem", { name: "Open In", exact: true });
      await openIn.waitFor({ timeout: 5000 });
      await openIn.hover();
      await dash.locator(".toolbar-submenu").waitFor({ timeout: 5000 });
      assert.deepEqual(await cut(), []);
      await dash.keyboard.press("Escape");
      await dash.keyboard.press("Escape");
      await dash.locator(".toolbar-menu").first().waitFor({ state: "detached", timeout: 5000 });
    } finally {
      await zoom(1);
    }
    // its tiles closed: the empty area, its chats opening in their own window (the test before set so): drag or Open in;
    // the chat area set again (settings.json), at once: a click
    for (const id of [LONG, SHORT])
      await dash.locator(`#area .area-tile[data-tile="|${id}"] .area-frame`).getByRole("button", { name: "Close", exact: true }).click();
    const empty = dash.locator("#area .area-empty");
    await empty.waitFor({ timeout: 10000 });
    assert.equal((await empty.innerText()).trim(), EMPTY_LINE);
    const settingsFile = path.join(ow!.env.XDG_CONFIG_HOME!, "talpy-den", "settings.json");
    fs.writeFileSync(settingsFile, JSON.stringify({ ...JSON.parse(fs.readFileSync(settingsFile, "utf8")), chatOpensIn: "full" }, null, 2));
    assert.ok(await until(async () => (await empty.innerText()).trim() === EMPTY_LINE_CLICK, 10000), await empty.innerText());
  });
});

// The frame and the card on a page of their own (vscode/dev/tileHarness.tsx: the real chat area, its tiles, frames,
// cards and views, with made-up messages where the app's would come), for what the made-up world can't make: an SSH
// host's chat (its machine named, its watcher's trouble, a picture pasted there), Black and White's edge in each
// theme, the frame's buttons to the keys, a prompt and suggested replies a card mustn't answer, a card at a tile's
// least size, a host leaving the list, a finished chat hidden. A window never shown, on Chromium's headless platform
describe("the frame and the card, on a page of their own", () => {
  const VSCODE = path.resolve(APP, "..", "vscode");
  const hskip = { skip: fs.existsSync(ELECTRON) ? false : "no Electron binary (run node node_modules/electron/install.js)" };
  let hroot = "";
  let happ: ElectronApplication;
  let hp: Page;
  type Win = { tiles: Record<string, any>; hostPosts: unknown[] };

  before(async () => {
    if (hskip.skip) return;
    hroot = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "talpy-den-tiles-")));
    // (its bundle in a folder of its own: another test reads vscode/dev/out meanwhile)
    const built = spawnSync(process.execPath, [path.join(VSCODE, "esbuild.mjs"), "--harness", "--outdir", path.join(hroot, "out")], { cwd: VSCODE, encoding: "utf8" });
    assert.equal(built.status, 0, built.stderr);
    fs.writeFileSync(path.join(hroot, "tileHarness.html"), fs.readFileSync(path.join(VSCODE, "dev", "tileHarness.html"), "utf8")
      .replace('href="../webview/theme.css"', `href="${pathToFileURL(path.join(VSCODE, "webview", "theme.css")).href}"`));
    fs.writeFileSync(path.join(hroot, "package.json"), JSON.stringify({ name: "tile-harness", main: "main.js" }));
    fs.writeFileSync(path.join(hroot, "main.js"), [
      'const { app, BrowserWindow } = require("electron");',
      "app.whenReady().then(() => {",
      '  const w = new BrowserWindow({ show: false, width: 1000, height: 600, webPreferences: { sandbox: true, offscreen: true } });',
      '  w.loadFile(process.env.HARNESS);',
      "});",
    ].join("\n"));
    const env = {
      PATH: "/usr/local/bin:/usr/bin:/bin", HOME: hroot, XDG_CONFIG_HOME: path.join(hroot, "config"), XDG_RUNTIME_DIR: hroot, TMPDIR: hroot,
      DBUS_SESSION_BUS_ADDRESS: `unix:path=${path.join(hroot, "no-bus")}`, LANG: "C.UTF-8", HARNESS: path.join(hroot, "tileHarness.html"),
    };
    happ = await _electron.launch({ executablePath: ELECTRON, args: [hroot, "--ozone-platform=headless", "--disable-gpu"], env, cwd: hroot, timeout: 60000, chromiumSandbox: true });
    hp = await happ.firstWindow();
    await hp.waitForFunction(() => !!(window as unknown as Win).tiles, undefined, { timeout: 20000 });
  }, { timeout: 120000 });

  after(async () => {
    await happ?.close();
    if (hroot) fs.rmSync(hroot, { recursive: true, force: true });
  });

  // The page anew at a size (a window never shown is 1 × 1 till it's given one), its area with these tiles
  const fresh = async (width = 1000, height = 600) => {
    await hp.reload();
    await hp.waitForFunction(() => !!(window as unknown as Win).tiles, undefined, { timeout: 20000 });
    await happ.evaluate(({ BrowserWindow }, s) => BrowserWindow.getAllWindows()[0].setContentSize(s.width, s.height), { width, height });
    await hp.waitForFunction((s) => innerWidth === s.width && innerHeight === s.height, { width, height });
  };
  const tileEl = () => hp.locator("#area .area-tile").first();
  const frameEl = () => tileEl().locator(".area-frame");
  const boxEl = () => tileEl().locator("textarea.pane-reply");
  type Said = { type: string; key?: string; m?: { type: string; text?: string } & Record<string, unknown> };
  const posts = (): Promise<Said[]> => hp.evaluate(() => (window as unknown as Win).tiles.posted.filter((p: { to: string }) => p.to === "tiles").map((p: { m: Said }) => p.m));
  const viewSaid = async (type: string) => (await posts()).filter((m) => m.type === "tile" && m.m?.type === type).map((m) => m.m!);
  const awhile = (ms: number) => hp.evaluate((t) => new Promise<void>((done) => setTimeout(done, t)), ms);
  const colorOf = (name: string) => hp.evaluate((v) => {
    const probe = document.createElement("span");
    probe.style.color = `var(${v})`;
    document.body.append(probe);
    const c = getComputedStyle(probe).color;
    probe.remove();
    return c;
  }, name);

  test("an SSH host's chat: its frame names the host, its card the watcher's trouble; a picture pasted asks first, and Copy puts it in", hskip, async () => {
    await fresh();
    await hp.evaluate(() => {
      const t = (window as unknown as Win).tiles;
      t.start({ tiles: [{ chat: t.HOST_CHAT, card: true }] });
      t.open(t.HOST_CHAT, { state: "working", stateText: "Working · 6m", busy: true, atWork: true, watchTrouble: "check" });
    });
    await tileEl().locator(".chat-view.card").waitFor({ timeout: 10000 });
    assert.equal((await frameEl().locator(".area-frame-host").innerText()).trim(), "build-server", "its machine");
    // its host's watcher can't reach it: the tag its window's header has, in the card
    const trouble = tileEl().locator(".pane-card .tag.caution");
    assert.equal((await trouble.innerText()).trim(), "build-server");
    assert.match((await trouble.getAttribute("title"))!, /can't watch build-server right now \(it couldn't be reached\)/);
    // a container: its name and where it runs, as the rows name one
    await hp.evaluate(() => {
      const t = (window as unknown as Win).tiles;
      t.chat(t.HOST_CHAT, { host: "podman:web@lab", state: "working", stateText: "Working · 6m" });
    });
    assert.ok(await until(async () => (await frameEl().locator(".area-frame-host").innerText()).trim() === "web on lab", 5000));
    await hp.evaluate(() => {
      const t = (window as unknown as Win).tiles;
      t.chat(t.HOST_CHAT, { state: "working", stateText: "Working · 6m", busy: true, atWork: true });
    });
    // a picture pasted in the card's box: copied to the host once you say so, in the card
    await boxEl().click();
    await boxEl().evaluate((box) => {
      const png = Uint8Array.from(atob("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=="), (c) => c.charCodeAt(0));
      const data = new DataTransfer();
      data.items.add(new File([png], "shot.png", { type: "image/png" }));
      box.dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }));
    });
    const offer = tileEl().locator(".pane-card .pane-offer");
    await offer.waitFor({ timeout: 5000 });
    assert.match(await offer.innerText(), /Copy this picture to build-server\?/);
    assert.deepEqual(await viewSaid("picture"), [], "nothing sent before you say so");
    await offer.getByRole("button", { name: "Copy", exact: true }).click();
    await tileEl().locator(".pane-card .pane-picture").waitFor({ timeout: 5000 });
    assert.equal((await viewSaid("picture")).length, 1, "sent to the host");
    assert.match(await boxEl().inputValue(), /\[Image: \/home\/alice\/\.cache\/talpy-den\/pictures\/pasted-1\.png\]/);
    assert.equal(await offer.count(), 0);
  });

  // (how far in from the tile's right edge its colour's frame reaches (where its edge is, inside the waiting outline,
  // and its widest line), and how far in from its right and top edges the bar's last button is: never under it, so
  // its focus ring and hover ground show whole)
  const clear = () => tileEl().evaluate((tile) => {
    const inner = tile.querySelector(".area-tile-in")!.getBoundingClientRect();
    const edge = tile.querySelector(".area-frame-edge")!;
    const widest = Math.max(...[...getComputedStyle(edge).boxShadow.matchAll(/([\d.]+)px inset/g)].map((m) => Number(m[1])));
    const last = [...tile.querySelectorAll(".area-frame-actions > button")].at(-1)!.getBoundingClientRect();
    return { reach: inner.right - edge.getBoundingClientRect().right + widest, right: inner.right - last.right, top: Math.round(last.top - inner.top) };
  });
  const assertClear = async (what: string) => {
    const { reach, right, top } = await clear();
    assert.ok(right >= reach && top >= reach, `${what}: the frame ${reach} px in, the last button ${right} px from the right, ${top} from the top`);
  };

  test("a tile's frame in its chat's colour leaves the bar's buttons clear, waiting too; a chat no list shows: its line and when it was last active", hskip, async () => {
    await fresh();
    await hp.evaluate(() => {
      const t = (window as unknown as Win).tiles;
      t.start({ tiles: [{ chat: t.HOST_CHAT, card: false }], theme: "dark" });
      t.open(t.HOST_CHAT, {}, { color: "black" });
    });
    const edge = tileEl().locator(".area-frame-edge[data-bar-color=gray]"); // (Black, not offered any more: gray)
    await edge.waitFor({ timeout: 10000 });
    const shadow = () => edge.evaluate((e) => getComputedStyle(e).boxShadow);
    assert.equal(await shadow(), "rgb(139, 145, 154) 0px 0px 0px 3px inset");
    await assertClear("idle");
    const at = (await clear()).right;
    await hp.evaluate(() => {
      const t = (window as unknown as Win).tiles;
      t.chat(t.HOST_CHAT, { state: "waiting", stateText: "Needs input · 1m", stateShort: "Needs input" }, { color: "black" });
    });
    await hp.locator("#area .area-tile.waiting").waitFor({ timeout: 5000 });
    assert.equal(await shadow(), "rgb(139, 145, 154) 0px 0px 0px 3px inset", "inside the waiting outline");
    await assertClear("waiting");
    assert.equal((await clear()).right, at, "nothing in the bar moves as it starts to wait");
    // a chat no list shows (an older one): its card's line from what its chat says, and its frame, say when it was last
    // active, as a dashboard line words it
    await fresh();
    await hp.evaluate(() => {
      const t = (window as unknown as Win).tiles;
      t.start({ tiles: [{ chat: t.HOST_CHAT, card: true }], listed: false });
      t.open(t.HOST_CHAT, { state: "done", stateText: "not running", ago: "2h 0m ago", where: "closed" }, { color: "green" });
    });
    const own = tileEl().locator(".pane-card .card-row div.session");
    await own.waitFor({ timeout: 10000 });
    assert.deepEqual([(await own.locator(".session-name").innerText()).trim(), (await own.locator(".state-text").innerText()).trim()],
      ["Train the ranking model", "not running · 2h 0m ago"]);
    assert.equal(await own.locator(".pet-bar").getAttribute("title"), "Green: the color you gave this chat");
    assert.equal(await own.getByRole("button", { name: "More Actions...", exact: true }).count(), 1, "its ⋯");
    assert.equal(await frameEl().locator(".area-frame-state").innerText(), "not running · 2h 0m ago");
  });

  test("the frame's buttons are VS Code's action bar to the keys, the chat's tools too: one Tab stop, ← → round, Home End, focus outlined", hskip, async () => {
    await fresh();
    await hp.evaluate(() => {
      const t = (window as unknown as Win).tiles;
      t.start({ tiles: [{ chat: t.HOST_CHAT, card: false }] });
      t.open(t.HOST_CHAT);
    });
    await tileEl().locator(".chat-view .pane-list").waitFor({ timeout: 10000 });
    const on = () => hp.evaluate(() => document.activeElement?.getAttribute("aria-label") ?? document.activeElement?.tagName ?? "");
    const stops = () => frameEl().locator(".area-frame-actions button").evaluateAll((all) => all.map((b) => [b.getAttribute("aria-label"), (b as HTMLElement).tabIndex]));
    assert.deepEqual(await stops(), [["Smaller Text", 0], ["Larger Text", -1], ["Open Its Window", -1], ["Show as a Card", -1], ["Maximize Tile", -1],
                                     ["Open in Its Own Window", -1], ["More Actions...", -1], ["Close", -1]], "one Tab stop: the first");
    // (the area's bar first: its view switch, one Tab stop)
    await hp.keyboard.press("Tab");
    assert.equal(await on(), "Dashboard", "the first Tab stop of the page: the view switch");
    await hp.keyboard.press("Tab");
    assert.equal(await on(), "Smaller Text", "the next: the frame's");
    // focused from the keys: VS Code's focusBorder, 1 px, inside it
    const ring = await frameEl().getByRole("button", { name: "Smaller Text", exact: true }).evaluate((b) => {
      const c = getComputedStyle(b);
      return [c.outlineStyle, c.outlineWidth, c.outlineColor, c.outlineOffset];
    });
    assert.deepEqual(ring, ["solid", "1px", await colorOf("--vscode-focusBorder"), "-1px"]);
    const path: string[] = [];
    for (const key of ["ArrowRight", "ArrowRight", "ArrowRight", "ArrowRight", "ArrowRight", "ArrowLeft", "End", "Home", "ArrowLeft"]) {
      await hp.keyboard.press(key);
      path.push(await on());
    }
    assert.deepEqual(path, ["Larger Text", "Open Its Window", "Show as a Card", "Maximize Tile", "Open in Its Own Window", "Maximize Tile", "Close", "Smaller Text", "Close"],
      "→ and ← round, the one that can't act now (Maximize Tile, one tile) still there, as VS Code's disabled items");
    assert.deepEqual((await stops()).map((s) => s[1]), [-1, -1, -1, -1, -1, -1, -1, 0], "the Tab stop moved with it");
    assert.equal(await frameEl().getByRole("button", { name: "Maximize Tile", exact: true }).getAttribute("aria-disabled"), "true");
    // Tab leaves the bar; Shift+Tab comes back to the one it left
    await hp.keyboard.press("Tab");
    assert.equal(await hp.evaluate(() => !!document.activeElement?.closest(".area-frame-actions")), false, "out of the bar");
    await hp.keyboard.press("Shift+Tab");
    assert.equal(await on(), "Close");
    // Enter runs one; on the one that can't act now, nothing
    for (const key of ["ArrowLeft", "ArrowLeft", "ArrowLeft"]) await hp.keyboard.press(key);
    assert.equal(await on(), "Maximize Tile");
    await hp.keyboard.press("Enter");
    await awhile(200);
    assert.equal(await frameEl().getByRole("button", { name: "Maximize Tile", exact: true }).getAttribute("aria-pressed"), "false", "nothing maximized");
    await hp.keyboard.press("ArrowLeft");
    await hp.keyboard.press("Enter");
    await tileEl().locator(".chat-view.card").waitFor({ timeout: 5000 });
    assert.equal(await on(), "Show in Full", "the keyboard stays on it");
    // in its card, the chat's tools are gone from its bar (its card has no conversation to size)
    assert.equal(await frameEl().locator(".chat-bar-tools button").count(), 0);
  });

  test("a right-click on the frame, or Shift+F10 in it, opens the chat's menu with the view's and the tile's items; narrow, the tools hidden are in it", hskip, async () => {
    await fresh(1000, 600);
    await hp.evaluate(() => {
      const t = (window as unknown as Win).tiles;
      t.start({ tiles: [{ chat: t.HOST_CHAT, card: false }] });
      t.open(t.HOST_CHAT, {}, { rename: true });
    });
    await tileEl().locator(".chat-view .pane-list").waitFor({ timeout: 10000 });
    const open = hp.locator(".toolbar-menu");
    const labels = async () => (await open.locator(".toolbar-menu-label").allInnerTexts()).map((l) => l.trim());
    const name = (await frameEl().locator(".area-frame-name").boundingBox())!;
    await hp.mouse.click(name.x + 4, name.y + name.height / 2, { button: "right" });
    await open.waitFor({ timeout: 5000 });
    const wide = await labels();
    assert.ok(wide.includes("Rename…"), "the chat's own items");
    assert.deepEqual(wide.slice(-4), ["Readable Column", "Show as a Card", "Maximize Tile", "Close"], "then the view's, then the tile's");
    assert.ok(!wide.includes("Smaller Text"), "a tool the bar shows isn't there twice");
    const box = (await open.boundingBox())!;
    assert.ok(Math.abs(box.x - (name.x + 4)) < 4, "at the pointer");
    await hp.keyboard.press("Escape");
    await open.waitFor({ state: "detached", timeout: 5000 });
    // narrow, the tools the bar hides are in it; Shift+F10 on its buttons opens it too, at the bar
    await fresh(330, 500);
    await hp.evaluate(() => {
      const t = (window as unknown as Win).tiles;
      t.start({ tiles: [{ chat: t.HOST_CHAT, card: false }] });
      t.open(t.HOST_CHAT);
    });
    await tileEl().locator(".chat-view .pane-list").waitFor({ timeout: 10000 });
    assert.deepEqual(await frameEl().locator(".area-frame-actions button").evaluateAll((all) => all.filter((b) => b.getClientRects().length).map((b) => b.getAttribute("aria-label"))),
      ["More Actions...", "Close"], "330 px: the ⋯ and Close");
    await frameEl().getByRole("button", { name: "Close", exact: true }).focus();
    await hp.keyboard.press("Shift+F10");
    await open.waitFor({ timeout: 5000 });
    const narrow = await labels();
    for (const l of ["Smaller Text", "Larger Text", "Open Its Window", "Readable Column", "Show as a Card", "Maximize Tile"]) assert.ok(narrow.includes(l), l);
    await open.getByRole("menuitem", { name: "Larger Text" }).click();
    assert.ok(await until(async () => (await viewSaid("textSize")).length === 1, 5000), "a hidden tool runs from the menu");
  });

  test("keys in a card send, allow and answer nothing it doesn't show: Alt+1 and Alt+Y; in full they do", hskip, async () => {
    await fresh();
    await hp.evaluate(() => {
      const t = (window as unknown as Win).tiles;
      t.start({ tiles: [{ chat: t.HOST_CHAT, card: true }] });
      t.open(t.HOST_CHAT, {}, {}, { ended: "asked", over: true, asks: { kind: "yesno", choices: [{ label: "Yes", send: "Yes", recommended: false }, { label: "No", send: "No", recommended: false }] } });
    });
    await tileEl().locator(".chat-view.card").waitFor({ timeout: 10000 });
    await boxEl().click();
    await hp.keyboard.press("Alt+1");
    await awhile(400);
    assert.deepEqual([...await viewSaid("send"), ...await viewSaid("hold")], [], "a suggested reply the card doesn't show: not sent");
    // in full, with its suggested replies shown, it sends
    await frameEl().getByRole("button", { name: "Show in Full", exact: true }).click();
    await tileEl().locator(".pane-chip").first().waitFor({ timeout: 5000 });
    await boxEl().click();
    await hp.keyboard.press("Alt+1");
    assert.ok(await until(async () => [...await viewSaid("send"), ...await viewSaid("hold")].some((m) => m.text === "Yes"), 5000), "in full: sent");
    // a prompt (a permission it asks): in a card Alt+Y allows nothing; in full it does
    await hp.evaluate(() => {
      const t = (window as unknown as Win).tiles;
      t.chat(t.HOST_CHAT, { state: "waiting", stateText: "Needs input", busy: true, permission: { tool: "Edit", line: "Edit: train.py", command: "", file: "train.py",
        diff: ["@@ -1,1 +1,1 @@", "-epochs = 10", "+epochs = 12"], always: "", request: "1-abcdef01", answer: "hook" } });
    });
    await frameEl().getByRole("button", { name: "Show as a Card", exact: true }).click();
    await tileEl().locator(".chat-view.card").waitFor({ timeout: 5000 });
    await boxEl().click();
    await hp.keyboard.press("Alt+y");
    await awhile(400);
    assert.deepEqual(await viewSaid("answer"), [], "its prompt isn't in the card: nothing allowed");
    await frameEl().getByRole("button", { name: "Show in Full", exact: true }).click();
    await tileEl().locator(".chat-view:not(.card) .ask-box").waitFor({ timeout: 5000 });
    await tileEl().locator(".chat-view").click({ position: { x: 30, y: 60 } });
    await hp.keyboard.press("Alt+y");
    assert.ok(await until(async () => (await viewSaid("answer")).length === 1, 5000), "in full: allowed");
  });

  // A card draws no agent panel: a tile with one open turned into its card ends its read (agentClose)
  // and asks for it again once in full (agentOpen); Open Its Chat on the dashboard for a chat whose tile is a card (its
  // pane says agentShow) shows the tile in full with the panel, where it did nothing
  test("an agent's panel in a tile: its card reads none of it; Open Its Chat on a card shows the tile in full with it", hskip, async () => {
    await fresh();
    await hp.evaluate(() => {
      const t = (window as unknown as Win).tiles;
      t.start({ tiles: [{ chat: t.HOST_CHAT, card: false }] });
      t.open(t.HOST_CHAT, { state: "working", stateText: "Working · 6m", busy: true, atWork: true });
      t.say(t.HOST_CHAT, { type: "agentShow", agentId: "a2" });
    });
    await tileEl().locator(".pane-agent").waitFor({ timeout: 10000 });
    const said = async () => (await viewSaid("agentOpen")).length + "/" + (await viewSaid("agentClose")).length;
    assert.equal(await said(), "1/0", "opened, read");
    await frameEl().getByRole("button", { name: "Show as a Card", exact: true }).click();
    await tileEl().locator(".chat-view.card").waitFor({ timeout: 5000 });
    assert.ok(await until(async () => (await said()) === "1/1", 3000), `a card: its read ends (${await said()})`);
    await frameEl().getByRole("button", { name: "Show in Full", exact: true }).click();
    await tileEl().locator(".pane-agent").waitFor({ timeout: 5000 });
    assert.ok(await until(async () => (await said()) === "2/1", 3000), `in full: the panel, read again (${await said()})`);
    assert.deepEqual((await viewSaid("agentOpen")).map((m) => m.agentId), ["a2", "a2"]);
    // a card told to open an agent's chat: in full, with it
    await fresh();
    await hp.evaluate(() => {
      const t = (window as unknown as Win).tiles;
      t.start({ tiles: [{ chat: t.HOST_CHAT, card: true }] });
      t.open(t.HOST_CHAT, { state: "working", stateText: "Working · 6m", busy: true, atWork: true });
    });
    await tileEl().locator(".chat-view.card").waitFor({ timeout: 10000 });
    await hp.evaluate(() => {
      const t = (window as unknown as Win).tiles;
      t.say(t.HOST_CHAT, { type: "agentShow", agentId: "a2" });
    });
    await tileEl().locator(".chat-view:not(.card) .pane-agent").waitFor({ timeout: 5000 });
    assert.ok(await until(async () => (await said()) === "1/0", 3000), `in full, read once (${await said()})`);
  });

  test("a card at a tile's least size scrolls under its frame, its reply box still there to type in", hskip, async () => {
    await fresh(280, 160 + 32); // (the area's bar over it: area/layout.ts AREA_BAR)
    await hp.evaluate(() => {
      const t = (window as unknown as Win).tiles;
      t.start({ tiles: [{ chat: t.HOST_CHAT, card: true }] });
      t.open(t.HOST_CHAT, { state: "working", stateText: "Working · 6m", route: "terminal", where: "terminal", busy: true, atWork: true });
    });
    const card = tileEl().locator(".pane-card");
    await card.waitFor({ timeout: 10000 });
    assert.deepEqual(await tileEl().evaluate((t) => [t.clientWidth, t.clientHeight]), [280, 160]);
    assert.deepEqual((await card.locator(".pane-buttons button.btn").allInnerTexts()).map((b) => b.trim()),
      ["Copy and Open Its Terminal", "Send When This Turn Ends", "Send, Go On in the Background"], "a working terminal's three");
    const at = async () => {
      const [t, f] = [(await tileEl().boundingBox())!, (await frameEl().boundingBox())!];
      return [Math.round(f.y - t.y), Math.round(f.height), await tileEl().evaluate((e) => e.scrollTop)];
    };
    assert.deepEqual(await at(), [0, 32, 0], "its frame at its top");
    const scroller = await card.evaluate((c) => [getComputedStyle(c).overflowY, c.scrollHeight > c.clientHeight, getComputedStyle(c).backgroundColor]);
    assert.deepEqual(scroller.slice(0, 2), ["auto", true], "the card scrolls, under the frame");
    assert.notEqual(scroller[2], "rgba(0, 0, 0, 0)", "an opaque scroller");
    await boxEl().click();
    await hp.keyboard.type("hello");
    assert.equal(await boxEl().inputValue(), "hello");
    assert.deepEqual(await at(), [0, 32, 0], "its frame still at its top");
    const [b, c] = [(await boxEl().boundingBox())!, (await card.boundingBox())!];
    assert.ok(b.y >= c.y - 1 && b.y + 10 <= c.y + c.height, `the box in sight in the card (${JSON.stringify([b.y, c.y, c.height])})`);
  });

  test("an open tile whose SSH host leaves the list says it's gone, and its Close closes it", hskip, async () => {
    await fresh();
    await hp.evaluate(() => {
      const t = (window as unknown as Win).tiles;
      t.start({ tiles: [{ chat: t.HOST_CHAT, card: false }] });
      t.open(t.HOST_CHAT);
    });
    await tileEl().locator(".chat-view").waitFor({ timeout: 10000 });
    await hp.evaluate(() => (window as unknown as Win).tiles.hostGone());
    const gone = tileEl().locator(".area-tile-body > .tile-gone");
    await gone.waitFor({ timeout: 5000 });
    assert.equal((await gone.locator("span").innerText()).trim(), "This chat is gone.");
    // (said through VS Code's polite status region, not by a region inserted with its text)
    assert.equal(await gone.getAttribute("role"), null, "no region of its own");
    assert.ok(await until(async () => (await hp.locator(".monaco-aria-container .monaco-status").allTextContents()).includes("This chat is gone."), 5000), "said");
    assert.equal(await tileEl().locator(".chat-view").count(), 0, "its view closed");
    assert.ok((await posts()).some((m) => m.type === "tileClose"), "its surface closed");
    await gone.getByRole("button", { name: "Close", exact: true }).click();
    assert.ok(await until(async () => (await hp.locator("#area .area-tile").count()) === 0, 5000), "the tile closed");
  });

  // A layout that changes draws only the tiles whose place or size changed, never a
  // tile's view (its Talpy Chat: the same element while it is), and a drag draws only what moves with it each frame:
  // the sash's split (the tiles beside it), or for a tile dragged by its frame, the drop overlay and the label alone
  test("a sash moved between two tiles draws neither the third tile nor any view; a tile dragged draws no tile", hskip, async () => {
    await fresh(1200, 600);
    const keys = await hp.evaluate(() => {
      const t = (window as unknown as Win).tiles;
      const chats = [t.HOST_CHAT, ...t.LOCAL_CHATS.slice(0, 2)];
      t.start({ tiles: chats.map((chat: unknown) => ({ chat, card: false })) });
      for (const chat of chats) t.open(chat);
      return chats.map((c: { host?: string; chatId: string; sessionId: string }) => `${c.host ?? ""}|${c.chatId || c.sessionId}`);
    });
    assert.ok(await until(async () => (await hp.locator("#area .chat-view .pane-list").count()) === 3, 10000));
    const renders = () => hp.evaluate(() => (window as unknown as Win).tiles.renders() as Record<string, number>);
    const drawn = (all: Record<string, number>, name: string) => all[name] ?? 0;
    // the sash between the second and the third, 100 px left in 20 moves
    const sash = hp.locator("#area .area-tile-sash").nth(1);
    const s = (await sash.boundingBox())!;
    const [x, y] = [Math.round(s.x + s.width / 2), Math.round(s.y + s.height / 2)];
    await hp.evaluate(() => (window as unknown as Win).tiles.reset());
    await hp.mouse.move(x, y);
    await hp.mouse.down();
    for (let i = 1; i <= 20; i++) {
      await hp.mouse.move(x - 5 * i, y);
      await hp.evaluate(() => new Promise<void>((done) => requestAnimationFrame(() => done())));
    }
    await hp.mouse.up();
    const sashed = await renders();
    assert.equal(drawn(sashed, `Tile ${keys[0]}`), 0, `the first tile, not beside it: ${JSON.stringify(sashed)}`);
    assert.equal(drawn(sashed, `Frame ${keys[0]}`), 0);
    assert.ok(drawn(sashed, `Tile ${keys[1]}`) > 0 && drawn(sashed, `Tile ${keys[2]}`) > 0, "the two beside it, as they're resized");
    assert.equal(drawn(sashed, "ChatView"), 0, "no tile's view");
    // a tile dragged by its frame over the others, then let go where it was (Escape): each frame of the drag draws only
    // the overlay and the label (its press took the keyboard into it first, drawing it once, as any press there)
    const name = (await hp.locator(`#area .area-tile[data-tile="${keys[0]}"] .area-frame-name`).boundingBox())!;
    const over = (await hp.locator(`#area .area-tile[data-tile="${keys[2]}"] .area-tile-body`).boundingBox())!;
    const from = { x: Math.round(name.x + 10), y: Math.round(name.y + name.height / 2) };
    await hp.mouse.move(from.x, from.y);
    await hp.mouse.down();
    await hp.mouse.move(from.x + 10, from.y + 10, { steps: 2 });
    await hp.evaluate(() => new Promise<void>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done()))));
    assert.equal(await hp.locator(".area-drag-label").count(), 1, "dragged");
    await hp.evaluate(() => (window as unknown as Win).tiles.reset());
    await hp.mouse.move(Math.round(over.x + over.width / 2), Math.round(over.y + 20), { steps: 20 });
    await hp.evaluate(() => new Promise<void>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done()))));
    assert.equal(await hp.locator("#area .area-drop").count(), 1, "the overlay shows where it'd go");
    await hp.keyboard.press("Escape");
    await hp.mouse.up();
    const dragged = await renders();
    for (const part of ["ChatArea", "Tile", "Frame", "ChatView"]) assert.equal(drawn(dragged, part), 0, `${part}: ${JSON.stringify(dragged)}`);
    assert.ok(drawn(dragged, "DropOverlay") > 0);
  });

  // A tile nobody sees (another maximized; its window hidden or locked: its pane says it isn't visible) asks for no
  // frame: its tool call's blinking dot holds still, as its working Talpy does (BlinkDot by "shown")
  test("a tile nobody sees asks for no frame: its blinking dot holds still", hskip, async () => {
    await fresh(1000, 600);
    const [a, b] = await hp.evaluate(() => {
      const t = (window as unknown as Win).tiles;
      const [one, two] = t.LOCAL_CHATS.slice(0, 2);
      t.start({ tiles: [{ chat: one, card: false }, { chat: two, card: false }] });
      t.open(one, { state: "working", stateText: "Working · 1m", busy: true, atWork: true }, {}, {}, true);
      t.open(two);
      return [one, two];
    });
    // (its tool calls on its Steps tab)
    await hp.locator("#area .area-tile").first().getByRole("tab", { name: "Steps" }).click();
    const dot = hp.locator("#area .area-tile").first().locator(".pane-tool .pane-dot");
    await dot.waitFor({ timeout: 10000 });
    await hp.mouse.move(5, 300); // (the pointer off its buttons)
    const opacities = async (ms: number) => {
      const seen = new Set<string>();
      const end = Date.now() + ms;
      while (Date.now() < end) {
        seen.add(await dot.evaluate((d) => (d as HTMLElement).style.opacity));
        await new Promise((done) => setTimeout(done, 50));
      }
      return seen.size;
    };
    assert.ok(await opacities(800) > 2, "seen: it blinks");
    const still = async (why: string) => {
      await hp.evaluate(() => new Promise<void>((done) => setTimeout(done, 300)));
      await hp.evaluate(() => (window as unknown as Win).tiles.reset());
      const before = await opacities(1000);
      const frames = await hp.evaluate(() => (window as unknown as Win).tiles.frames() as number);
      assert.deepEqual([frames, before], [0, 1], `${why}: no frame asked for, the dot still`);
    };
    // the other maximized
    await hp.evaluate((two) => (window as unknown as Win).tiles.maximize(two), b);
    await still("under another maximized");
    await hp.evaluate(() => (window as unknown as Win).tiles.maximize(null));
    assert.ok(await opacities(800) > 2, "seen again: it blinks again");
    // its pane says it isn't visible (its window hidden, the screen locked): its focused box read-only too, no caret
    // (FieldHold), the keyboard left where it is
    const box = hp.locator("#area .area-tile").first().locator("textarea.pane-reply");
    await box.focus();
    await hp.evaluate((one) => (window as unknown as Win).tiles.visible(one, false), a);
    await still("its window hidden or locked");
    assert.deepEqual(await box.evaluate((b: HTMLTextAreaElement) => [document.activeElement === b, b.readOnly]), [true, true]);
    await hp.evaluate((one) => (window as unknown as Win).tiles.visible(one, true), a);
    assert.ok(await opacities(800) > 2);
    assert.equal(await box.evaluate((b: HTMLTextAreaElement) => b.readOnly), false, "seen again: as it was");
  });

  // A tile nobody sees keeps what comes and draws none of it (its frame's chat, its card's row from the page's newest
  // state), drawing it once it's seen again; a seen one draws it at once
  test("a tile nobody sees draws none of what comes, its card's row neither; seen again, it shows it", hskip, async () => {
    await fresh(1000, 600);
    const [a, b] = await hp.evaluate(() => {
      const t = (window as unknown as Win).tiles;
      const [one, two] = t.LOCAL_CHATS.slice(0, 2);
      t.start({ tiles: [{ chat: one, card: true }, { chat: two, card: false }] });
      t.open(one, { state: "idle", stateText: "Idle · 2m" });
      t.open(two);
      return [one, two];
    });
    const card = hp.locator("#area .area-tile").first();
    await card.locator(".card-row .session-name").waitFor({ timeout: 10000 });
    const was = (await card.locator(".card-row .session-name").innerText()).trim();
    const frameState = () => card.locator(".area-frame-state").innerText();
    await hp.evaluate((two) => (window as unknown as Win).tiles.maximize(two), b);
    await hp.evaluate(() => new Promise<void>((done) => setTimeout(done, 100)));
    await hp.evaluate(() => (window as unknown as Win).tiles.reset());
    // what comes while it's unseen: its chat renamed (the newest state), its pane's new state
    await hp.evaluate((one) => {
      const t = (window as unknown as Win).tiles;
      t.rename(one, "Renamed while unseen");
      t.chat(one, { state: "done", stateText: "Done · 1m" });
    }, a);
    await hp.evaluate(() => new Promise<void>((done) => setTimeout(done, 200)));
    const meanwhile = await hp.evaluate(() => (window as unknown as Win).tiles.renders() as Record<string, number>);
    const key = `${(a as { host?: string }).host ?? ""}|${(a as { chatId: string }).chatId || (a as { sessionId: string }).sessionId}`;
    assert.deepEqual([meanwhile[`CardRow ${key}`] ?? 0, meanwhile[`Frame ${key}`] ?? 0, meanwhile[`Tile ${key}`] ?? 0], [0, 0, 0], JSON.stringify(meanwhile));
    assert.equal((await card.locator(".card-row .session-name").innerText()).trim(), was, "its row as it was");
    assert.match(await frameState(), /^Idle/, "its frame as it was");
    // seen again: what came
    await hp.evaluate(() => (window as unknown as Win).tiles.maximize(null));
    assert.ok(await until(async () => (await card.locator(".card-row .session-name").innerText()).trim() === "Renamed while unseen", 5000));
    assert.ok(await until(async () => /^Done · 1m/.test(await frameState()), 5000), await frameState());
    // seen, it draws at once
    await hp.evaluate((one) => (window as unknown as Win).tiles.rename(one, "Renamed in sight"), a);
    assert.ok(await until(async () => (await card.locator(".card-row .session-name").innerText()).trim() === "Renamed in sight", 5000));
  });

  // Sharp text: every scroller a tile has (whether it overflows now or not) scrolls on an opaque ground, for a
  // see-through one scrolls its text soft: what it asks (its ask box), a reply's code block and table, its bookmarks
  // list. Its colour's alpha as a canvas paints it, whatever its form (rgba(), color(srgb … / a), a color-mix())
  test("every scroller of a tile scrolls on an opaque ground, in Dark Modern and Dark+", hskip, async () => {
   for (const theme of ["dark", "dark-plus"]) {
    await fresh(1000, 600);
    await hp.evaluate((th) => {
      const t = (window as unknown as Win).tiles;
      const [one, two] = t.LOCAL_CHATS;
      t.start({ tiles: [{ chat: one, card: false }, { chat: two, card: true }], theme: th });
      // (a card beside it: its row's peek, its last reply a scroller)
      t.open(two);
      const reply = "Here it is:\n\n```python\ndef holdout(score):\n    return round(score, 3) + 0.000000000000000000000000000000000000001\n```\n\n"
        + "| Model | Holdout | Recall | Precision | Notes on the run, long enough to scroll sideways in a narrow tile |\n|---|---|---|---|---|\n| new | 0.912 | 0.89 | 0.93 | trained on last week's data, every feature |\n";
      t.open(one, { state: "waiting", stateText: "Needs input", busy: true, permission: { tool: "Bash", line: "Bash: npm test", command: "npm test", file: "",
        diff: [], always: "", request: "1-abcdef01", answer: "hook" },
        tasks: { done: 1, total: 12, current: "Train it", items: Array.from({ length: 12 }, (_, i) => ({ id: `t${i}`, subject: `Task ${i + 1}`, status: i ? "pending" : "completed" })) },
      } as never, {}, { items: [
        { kind: "you", key: "u1", text: "Compare the models.", at: Date.now() - 60_000 },
        { kind: "claude", key: "m1", text: reply, at: Date.now() - 30_000 },
      ], bookmarks: [{ key: "m1", kind: "claude", at: Date.now() - 30_000, text: "Here it is:", made: Date.now() }], bookmarksV: 1 });
    }, theme);
    const view = hp.locator("#area .area-tile .chat-view:not(.card)");
    await view.locator(".md-table").waitFor({ timeout: 10000 });
    await view.locator(".ask-box").waitFor({ timeout: 10000 });
    // its task list open (the strip's line), the card's row's peek open (its line)
    await view.locator(".pane-tasks-line").first().click();
    await view.locator(".pane-tasks-list").waitFor({ timeout: 5000 });
    const peekLine = hp.locator("#area .chat-view.card .card-row button.peek-line");
    await peekLine.click();
    await hp.locator("#area .chat-view.card .peek-reply").waitFor({ timeout: 5000 });
    // its bookmarks too (Ctrl+Shift+B in the tile)
    await view.locator("textarea.pane-reply").focus();
    await hp.keyboard.press("Control+Shift+B");
    await view.locator(".pane-bookmarks").waitFor({ timeout: 5000 });
    const seeThrough = await hp.evaluate(() => {
      const probe = document.createElement("canvas").getContext("2d", { willReadFrequently: true })!;
      const alpha = (color: string) => {
        probe.clearRect(0, 0, 1, 1);
        probe.fillStyle = "#000";
        probe.fillStyle = color;
        probe.fillRect(0, 0, 1, 1);
        return probe.getImageData(0, 0, 1, 1).data[3];
      };
      const scrollers = [...document.querySelectorAll<HTMLElement>("#area *")].filter((el) => {
        const c = getComputedStyle(el);
        return [c.overflowX, c.overflowY].some((o) => o === "auto" || o === "scroll");
      });
      return {
        count: scrollers.length,
        classes: [...new Set(scrollers.map((el) => el.classList[0] ?? el.tagName.toLowerCase()))].sort(),
        bad: scrollers.filter((el) => alpha(getComputedStyle(el).backgroundColor) < 255)
          .map((el) => `${el.tagName.toLowerCase()}.${[...el.classList].join(".")} on ${getComputedStyle(el).backgroundColor}`),
      };
    });
    for (const part of ["ask-box", "md-table", "md-code", "pane-list", "pane-reply", "pane-strips", "ask-command"]) assert.ok(seeThrough.classes.includes(part), `${theme}, ${part}: ${seeThrough.classes.join(" ")}`);
    assert.ok(seeThrough.classes.includes("pane-bookmarks-list"), seeThrough.classes.join(" "));
    assert.ok(seeThrough.classes.includes("peek-text"), `the peek's reply: ${seeThrough.classes.join(" ")}`); // (.peek-text.peek-reply)
    assert.deepEqual(seeThrough.bad, [], `${theme}: of ${seeThrough.count} scrollers`);
   }
  });

  // A tool call's detail block keeps the block ground (--pane-block-bg, opaque), as VS Code's
  // own Talpy Chat tab draws it; only a command's code block (.ask-command) is laid over the ground
  test("a tool call's detail block keeps the block ground", hskip, async () => {
    await fresh(1000, 600);
    await hp.evaluate(() => {
      const t = (window as unknown as Win).tiles;
      const [one] = t.LOCAL_CHATS;
      t.start({ tiles: [{ chat: one, card: false }], theme: "dark-plus" });
      t.open(one, { state: "idle", stateText: "Idle" } as never, {}, { items: [
        { kind: "you", key: "u1", text: "List them.", at: Date.now() - 60_000 },
        { kind: "tool", key: "t1", name: "Bash", line: "Bash: ls", status: "ok", input: "$ ls", output: "a\nb", summary: "2 lines", at: Date.now() - 50_000 },
      ] });
    });
    const view = hp.locator("#area .area-tile .chat-view:not(.card)");
    await view.locator('button[role="tab"]', { hasText: "Steps" }).click();
    await view.locator("button.pane-tool-line").click();
    const detail = view.locator(".pane-tool-detail");
    await detail.waitFor({ timeout: 5000 });
    const [got, want] = await hp.evaluate(() => {
      const el = document.querySelector<HTMLElement>("#area .pane-tool-detail")!;
      const probe = document.createElement("span");
      el.append(probe);
      probe.style.backgroundColor = "var(--pane-block-bg)";
      const want = getComputedStyle(probe).backgroundColor;
      probe.remove();
      return [getComputedStyle(el).backgroundColor, want];
    });
    assert.equal(got, want);
  });

  // The reply box's textarea, on the box's input ground, keeps clear of its round right corners (the box's radius less
  // its border), as it did when it had no ground of its own
  test("the reply box's right corners stay round", hskip, async () => {
    await fresh(1000, 600);
    await hp.evaluate(() => {
      const t = (window as unknown as Win).tiles;
      t.start({ tiles: [{ chat: t.LOCAL_CHATS[0], card: false }] });
      t.open(t.LOCAL_CHATS[0]);
    });
    const box = tileEl().locator(".pane-replybox");
    await box.waitFor({ timeout: 10000 });
    const outer = await box.evaluate((e) => ({ radius: parseFloat(getComputedStyle(e).borderTopRightRadius), border: parseFloat(getComputedStyle(e).borderTopWidth) }));
    const inner = await box.locator("textarea.pane-reply").evaluate((e) => {
      const c = getComputedStyle(e);
      return [c.borderTopLeftRadius, c.borderTopRightRadius, c.borderBottomRightRadius, c.borderBottomLeftRadius].map(parseFloat);
    });
    assert.deepEqual(inner, [0, outer.radius - outer.border, outer.radius - outer.border, 0]);
  });

  // A table in a plan sits on the plan's own ground, not the editor's (an answered plan's block, a plan
  // to approve's tint)
  test("a table in an answered plan sits on the plan's ground", hskip, async () => {
    await fresh(1000, 600);
    await hp.evaluate(() => {
      const t = (window as unknown as Win).tiles;
      t.start({ tiles: [{ chat: t.LOCAL_CHATS[0], card: false }], theme: "dark-plus" });
      t.open(t.LOCAL_CHATS[0], {}, {}, { items: [
        { kind: "you", key: "u1", text: "Plan the release.", at: Date.now() - 60_000 },
        { kind: "tool", key: "t1", name: "ExitPlanMode", line: "ExitPlanMode", status: "done", at: Date.now() - 30_000,
          asked: { state: "approved", title: "Release 2.0", plan: "The steps:\n\n| Step | Who |\n|---|---|\n| Build | CI |\n| Ship | you |\n" } },
      ] });
    });
    const toggle = tileEl().locator(".pane-asked-toggle");
    await toggle.waitFor({ timeout: 10000 });
    // (Show the Plan's arrow points down, Hide the Plan's up: a button that says what it does)
    const arrow = () => toggle.locator(".icon").evaluate((e) => {
      const m = new DOMMatrix(getComputedStyle(e).transform);
      return Math.round((Math.atan2(m.b, m.a) * 180) / Math.PI);
    });
    assert.deepEqual([await toggle.innerText(), await arrow()], ["Show the Plan", 90]);
    await toggle.click();
    assert.ok(await until(async () => (await toggle.innerText()) === "Hide the Plan", 5000));
    assert.equal(await arrow(), -90);
    const table = tileEl().locator(".pane-asked-plan .md-table");
    await table.waitFor({ timeout: 5000 });
    const [plan, ground] = await table.evaluate((e) => [getComputedStyle(e.closest(".pane-asked-plan")!).backgroundColor, getComputedStyle(e).backgroundColor]);
    assert.equal(ground, plan, "the plan's ground under its table");
  });

  // A card's summary gives way as its tile gets lower (Claude's reply first), its row, its reply box and its
  // buttons staying in it
  test("a card's last lines give way, its buttons staying in it", hskip, async () => {
    await fresh(500, 250 + 32); // (the area's bar over it: area/layout.ts AREA_BAR)
    await hp.evaluate(() => {
      const t = (window as unknown as Win).tiles;
      t.start({ tiles: [{ chat: t.HOST_CHAT, card: true }] });
      t.open(t.HOST_CHAT, { state: "idle", stateText: "Idle · 2m" });
    });
    const card = tileEl().locator(".pane-card");
    await card.waitFor({ timeout: 10000 });
    assert.equal(await card.locator(".card-summary").evaluate((e) => getComputedStyle(e).flexShrink), "1");
    const fits = await card.evaluate((c) => c.scrollHeight <= c.clientHeight + 1);
    assert.equal(fits, true, "nothing of it under its fold");
  });

  // The bar names the chat's machine after its state, dimmed; its host's watcher out of reach, in the caution colour
  // as words are (readable on its pill), its tooltip saying why (the tag the view's own header had); where the bar is
  // narrow, it isn't named (the folder's line under it names it) but then
  test("the frame names the chat's machine, dimmed, and in the caution colour while its watcher can't reach it", hskip, async () => {
    await fresh(1000, 600);
    await hp.evaluate(() => {
      const t = (window as unknown as Win).tiles;
      t.start({ tiles: [{ chat: t.HOST_CHAT, card: false }] });
      t.open(t.HOST_CHAT);
    });
    const host = frameEl().locator(".area-frame-host");
    await host.waitFor({ timeout: 10000 });
    assert.equal(await host.evaluate((e) => getComputedStyle(e).opacity), "0.8");
    assert.equal(await host.getAttribute("title"), "This chat runs on the SSH host build-server.");
    await hp.evaluate(() => {
      const t = (window as unknown as Win).tiles;
      t.chat(t.HOST_CHAT, { watchTrouble: "check" });
    });
    await frameEl().locator(".area-frame-host.caution").waitFor({ timeout: 5000 });
    assert.equal(await host.evaluate((e) => getComputedStyle(e).color), await colorOf("--td-waiting-text"));
    assert.match((await host.getAttribute("title"))!, /can't watch build-server right now \(it couldn't be reached\)/);
    assert.equal(await tileEl().locator(".chat-view .tag.caution").count(), 0, "said once, in the bar");
    await fresh(400, 500);
    await hp.evaluate(() => {
      const t = (window as unknown as Win).tiles;
      t.start({ tiles: [{ chat: t.HOST_CHAT, card: false }] });
      t.open(t.HOST_CHAT);
    });
    await tileEl().locator(".chat-view .pane-list").waitFor({ timeout: 10000 });
    assert.equal(await host.evaluate((e) => e.getClientRects().length), 0, "narrow: not named");
    await hp.evaluate(() => {
      const t = (window as unknown as Win).tiles;
      t.chat(t.HOST_CHAT, { watchTrouble: "check" });
    });
    await frameEl().locator(".area-frame-host.caution").waitFor({ timeout: 5000 });
    assert.ok(await host.evaluate((e) => e.getClientRects().length > 0), "but while its watcher can't reach it");
  });

  // A tile's menu (its right-click menu, placed in the window) closes as the tile scrolls (a tile under its
  // least size scrolls, its view moving under the menu), as it does for a scroll in its view
  test("a tile's menu closes as the tile scrolls", hskip, async () => {
    await fresh(260, 150);
    await hp.evaluate(() => {
      const t = (window as unknown as Win).tiles;
      t.start({ tiles: [{ chat: t.LOCAL_CHATS[0], card: false }] });
      t.open(t.LOCAL_CHATS[0]);
    });
    const list = tileEl().locator(".pane-list");
    await list.waitFor({ timeout: 10000 });
    await list.click({ button: "right", position: { x: 20, y: 10 } });
    const menu = hp.locator(".toolbar-menu");
    await menu.waitFor({ timeout: 5000 });
    await hp.waitForTimeout(300); // (it listens once it's drawn: an effect, up to 100 ms on a window that draws nothing)
    await tileEl().evaluate((t) => {
      t.scrollTop = 30;
      t.dispatchEvent(new Event("scroll"));
    });
    assert.ok(await until(async () => (await menu.count()) === 0, 3000), "closed");
  });

  // A tile nobody sees for hours keeps what comes in order, at most so much of it (WAITING_MAX: 1000): full, the oldest
  // goes, so what's drawn once it's seen is the newest
  test("a tile nobody sees long keeps the newest of what comes", hskip, async () => {
    await fresh(1000, 600);
    const [a, b] = await hp.evaluate(() => {
      const t = (window as unknown as Win).tiles;
      const [one, two] = t.LOCAL_CHATS.slice(0, 2);
      t.start({ tiles: [{ chat: one, card: false }, { chat: two, card: false }] });
      t.open(one);
      t.open(two);
      return [one, two];
    });
    const view = hp.locator("#area .area-tile").first().locator(".chat-view .pane");
    await view.waitFor({ timeout: 10000 });
    await hp.evaluate((two) => (window as unknown as Win).tiles.maximize(two), b);
    await hp.evaluate((one) => {
      const t = (window as unknown as Win).tiles;
      for (let i = 0; i < 1000; i++) t.say(one, { type: "font", family: "serif" });
      t.say(one, { type: "font", family: "monospace" });
    }, a);
    await hp.evaluate(() => (window as unknown as Win).tiles.maximize(null));
    assert.ok(await until(async () => (await view.evaluate((el) => (el as HTMLElement).style.getPropertyValue("--pane-font"))) !== "", 5000));
    assert.equal(await view.evaluate((el) => (el as HTMLElement).style.getPropertyValue("--pane-font").trim()), "monospace", "the newest kept");
  });

  // A tile asked for when the core went (openPane on its way, its tileOpen never coming): once the
  // session's lost, the page drops what it asked for, and asks again at the next state, as a restore does
  test("a tile asked for as the core went is asked for again once the session's back", hskip, async () => {
    await fresh();
    await hp.evaluate(() => {
      const t = (window as unknown as Win).tiles;
      t.start({ tiles: [{ chat: t.LOCAL_CHATS[0], card: false }] });
    });
    const asks = () => hp.evaluate(() => (window as unknown as Win).tiles.posted.filter((p: { to: string; m: { type: string } }) => p.to === "core" && p.m.type === "openPane").length as number);
    assert.ok(await until(async () => (await asks()) === 1, 5000), "asked for as the area's drawn");
    await hp.evaluate(() => (window as unknown as Win).tiles.again());
    assert.equal(await asks(), 1, "once, while it's on its way");
    await hp.evaluate(() => {
      const t = (window as unknown as Win).tiles;
      t.lost();
      t.again();
    });
    assert.equal(await asks(), 2, "asked again once the session's back");
  });

  // Hide This Chat (a finished one's) takes its row off its account's list; the backend lists it then as a recent line
  // (talpy_den.py: rows hidden are dropped before recent_chats lists the chats no row shows). Its tile stays: its card
  // shows that line, its frame its name and state
  test("a tiled chat hidden on the dashboard: its tile stays, its card and frame keep its name and state", hskip, async () => {
    await fresh();
    await hp.evaluate(() => {
      const t = (window as unknown as Win).tiles;
      t.start({ tiles: [{ chat: t.DONE_CHAT, card: true }] });
      t.open(t.DONE_CHAT, { state: "done", stateText: "Done · 20m", where: "closed" });
    });
    const card = tileEl().locator(".chat-view.card");
    await card.locator(".card-row div.session").waitFor({ timeout: 10000 });
    const name = await hp.evaluate(() => (window as unknown as Win).tiles.DONE_CHAT.name);
    assert.equal((await card.locator(".card-row button.session-name").innerText()).trim(), name, "its row");
    const before = await frameEl().locator(".area-frame-state").evaluate((e) => getComputedStyle(e).color);
    await hp.evaluate(() => {
      const t = (window as unknown as Win).tiles;
      t.hide(t.DONE_CHAT);
      t.chat(t.DONE_CHAT, { state: "done", stateText: "not running", ago: "2h 0m ago", where: "closed" }); // (its pane, as the state comes)
    });
    await card.locator(".card-row li.recent-item").waitFor({ timeout: 5000 });
    assert.equal((await card.locator(".card-row button.recent-name").innerText()).trim(), name, "its line now, its name");
    assert.equal(await hp.locator("#area .area-tile").count(), 1, "the tile stays");
    assert.equal((await frameEl().locator(".area-frame-name").innerText()).trim(), name);
    assert.equal(await frameEl().locator(".area-frame-state").innerText(), "not running · 2h 0m ago");
    assert.equal(await frameEl().locator(".area-frame-state").evaluate((e) => getComputedStyle(e).color), before, "done's colour still");
  });

  // (three tiles side by side, each open; their keys in reading order)
  const threeOpen = async () => {
    const keys: string[] = await hp.evaluate(() => {
      const t = (window as unknown as Win).tiles;
      const chats = [...t.LOCAL_CHATS.slice(0, 2), t.DONE_CHAT];
      t.start({ tiles: chats.map((chat: unknown) => ({ chat, card: false })) });
      for (const chat of chats) t.open(chat);
      return chats.map((c: { host?: string; chatId: string; sessionId: string }) => `${c.host ?? ""}|${c.chatId || c.sessionId}`);
    });
    assert.ok(await until(async () => (await hp.locator("#area .chat-view .pane-list").count()) === 3, 10000));
    return keys;
  };
  // (the tile with the keyboard as the page last told the app: its tileView's focused)
  const toldFocused = () => hp.evaluate(() => {
    const views = (window as unknown as Win).tiles.posted.filter((p: { to: string; m: { type: string } }) => p.to === "tiles" && p.m.type === "tileView");
    return views.length ? (views[views.length - 1].m as { focused: string | null }).focused : "none told";
  });

  // A press on what takes no focus (another tile's frame buttons, as VS Code's action
  // items stop their mousedown; a sash) leaves the keyboard where it is, and the tile that has it keeps its keys: Close
  // on another tile closes that one, the typing stays in its box; a sash dragged, Ctrl+W still the tile's
  test("a press that takes no focus leaves the keyboard where it is: another tile's Close, a sash", hskip, async () => {
    await fresh(1000, 600);
    const [a, b, c] = await threeOpen();
    const tileOf = (key: string) => hp.locator(`#area .area-tile[data-tile="${key}"]`);
    await tileOf(c).locator("textarea.pane-reply").click();
    await hp.keyboard.type("typed in C");
    assert.equal(await toldFocused(), c);
    const from = await hp.evaluate(() => (window as unknown as Win).tiles.posted.length);
    await tileOf(b).locator(".area-frame").getByRole("button", { name: "Close", exact: true }).click();
    assert.ok(await until(async () => (await tileOf(b).count()) === 0, 5000), "B closed");
    const said = await hp.evaluate((n) => (window as unknown as Win).tiles.posted.slice(n).filter((p: { to: string; m: { type: string } }) => p.to === "tiles" && p.m.type === "tileView")
      .map((p: { m: { focused: string | null } }) => p.m.focused), from);
    assert.ok(!said.includes(b), `B never had the keyboard: ${JSON.stringify(said)}`);
    await awhile(100);
    assert.equal(await hp.evaluate(() => document.activeElement?.closest("[data-tile]")?.getAttribute("data-tile") ?? null), c, "the keyboard still in C");
    assert.equal(await toldFocused(), c);
    await hp.keyboard.type(", still");
    assert.equal(await tileOf(c).locator("textarea.pane-reply").inputValue(), "typed in C, still");
    // a press on the sash between A and C, and a drag of it: C keeps the keyboard
    const sash = (await hp.locator("#area .area-tile-sash").first().boundingBox())!;
    const [x, y] = [Math.round(sash.x + sash.width / 2), Math.round(sash.y + sash.height / 2)];
    await hp.mouse.move(x, y);
    await hp.mouse.down();
    await hp.mouse.move(x + 30, y, { steps: 3 });
    await hp.mouse.up();
    await awhile(100);
    assert.equal(await toldFocused(), c, "still C's keys");
    assert.equal(await hp.evaluate(() => document.activeElement?.closest("[data-tile]")?.getAttribute("data-tile") ?? null), c);
    assert.notEqual(a, c);
  });

  // A press on a tile's frame bar takes no focus of its own (its mousedown's default is kept from
  // selecting its name), so where the keyboard stays (it's in that tile already) it cleared no selection; it does now,
  // as any press does
  test("a press on a tile's frame clears a selection", hskip, async () => {
    await fresh(1000, 600);
    const [a] = await threeOpen();
    // text of A's conversation selected, the keyboard in A's view (as a press there leaves it)
    await hp.evaluate((key) => {
      const tile = document.querySelector(`#area .area-tile[data-tile="${key}"]`)!;
      tile.querySelector<HTMLElement>(".chat-view")!.focus();
      getSelection()!.selectAllChildren(tile.querySelector(".pane-list .pane-you")!);
    }, a);
    assert.notEqual(await hp.evaluate(() => getSelection()!.toString()), "", "something selected in A");
    const name = (await hp.locator(`#area .area-tile[data-tile="${a}"] .area-frame-name`).boundingBox())!;
    await hp.mouse.click(Math.round(name.x + 10), Math.round(name.y + name.height / 2));
    assert.equal(await hp.evaluate(() => getSelection()!.toString()), "", "the press cleared it");
    assert.equal(await hp.evaluate(() => document.activeElement?.closest("[data-tile]")?.getAttribute("data-tile") ?? null), a, "the keyboard still in A");
  });

  // Where a split's sash starts or ends on its parent's, VS Code's sash has an orthogonal drag handle
  // (.monaco-sash > .orthogonal-drag-handle, workbench.desktop.main.css: twice the sash's size, all-scroll, over the
  // meeting point): hovered, both sashes show (Sash.onMouseEnter of the orthogonal one); dragged, both move
  // (onPointerStart's __orthogonalSashEvent)
  test("where two sashes meet, VS Code's orthogonal drag handle: hovered both show, dragged both move", hskip, async () => {
    await fresh(1200, 600);
    const keys: string[] = await hp.evaluate(() => {
      const t = (window as unknown as Win).tiles;
      const [a, b, c] = [...t.LOCAL_CHATS.slice(0, 2), t.DONE_CHAT];
      t.start({ tiles: [a, b, c].map((chat: unknown) => ({ chat, card: false })),
                root: { split: "row", sizes: [0.5, 0.5], children: [t.tileOf(a, false), { split: "column", sizes: [0.5, 0.5], children: [t.tileOf(b, false), t.tileOf(c, false)] }] } });
      for (const chat of [a, b, c]) t.open(chat);
      return [a, b, c].map((r: { host?: string; chatId: string; sessionId: string }) => `${r.host ?? ""}|${r.chatId || r.sessionId}`);
    });
    const upright = hp.locator("#area .area-tile-sash.vertical");
    const lying = hp.locator("#area .area-tile-sash.horizontal");
    const handle = lying.locator(".orthogonal-drag-handle.start");
    assert.equal(await handle.count(), 1, "the lying sash starts on the upright one");
    assert.equal(await lying.locator(".orthogonal-drag-handle.end").count(), 0, "and ends at the area's edge");
    assert.equal(await upright.locator(".orthogonal-drag-handle").count(), 0, "the root's sash meets none");
    const h = (await handle.boundingBox())!;
    const u = (await upright.boundingBox())!;
    const l = (await lying.boundingBox())!;
    assert.deepEqual([h.width, h.height], [8, 8], "twice the sash's 4 px");
    assert.deepEqual([h.x + h.width / 2, h.y + h.height / 2], [u.x + u.width / 2, l.y + l.height / 2], "over the meeting point");
    assert.equal(await handle.evaluate((e) => getComputedStyle(e).cursor), "all-scroll");
    // hovered: both sashes show (after VS Code's hover delay)
    const [x, y] = [Math.round(h.x + h.width / 2), Math.round(h.y + h.height / 2)];
    await hp.mouse.move(x, y);
    assert.ok(await until(async () => (await upright.evaluate((e) => e.classList.contains("hover"))) && (await lying.evaluate((e) => e.classList.contains("hover"))), 3000),
      "both hovered");
    await hp.mouse.move(x - 200, y - 200);
    assert.ok(await until(async () => !(await upright.evaluate((e) => e.classList.contains("hover"))), 3000), "left: neither");
    // dragged: both move, the row's and the column's splits
    const box = async (key: string) => (await hp.locator(`#area .area-tile[data-tile="${key}"]`).boundingBox())!;
    const [a0, b0] = [await box(keys[0]), await box(keys[1])];
    await hp.mouse.move(x, y);
    await hp.mouse.down();
    await hp.mouse.move(x + 60, y + 40, { steps: 6 });
    await hp.evaluate(() => new Promise<void>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done()))));
    await hp.mouse.up();
    const [a1, b1] = [await box(keys[0]), await box(keys[1])];
    assert.equal(Math.round(a1.width - a0.width), 60, "the row's split moved across");
    assert.equal(Math.round(b1.height - b0.height), 40, "the column's moved down");
  });
});
