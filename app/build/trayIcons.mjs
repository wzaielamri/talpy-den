// Draws the tray's icons (src/main/tray.ts AppTray): Talpy in each Overall's pose, the glyphs VS Code's status bar
// item shows (vscode/media/talpy-glyphs.woff, made by tools/talpy_font.py; package.json's contributes.icons names each
// talpy-den-<overall> glyph's character), at 22 px and at 44 px (for a screen at twice the scale: the tray adds it to
// the image as that scale's; not named the "@2x" nativeImage would take by itself, which the public check reads as an
// email address), in the panel's text colour for a light theme and for a dark one (Breeze's and Breeze Dark's):
//   build/tray/<overall>-light.png, <overall>-light-2x.png, <overall>-dark.png, <overall>-dark-2x.png
// And a dot for each chat colour (types.ts CHAT_COLORS), the tray menu's item icons (AppTray's chats, 16 px and 32 px):
//   build/tray/dot-<color>-<light|dark>.png and dot-<color>-<light|dark>-2x.png
// a filled circle in the colour VS Code's terminal colour has in Light Modern (-light) or Dark Modern (-dark), as
// vscode/webview/theme.css has it. They sit in the desktop's panel, so -light and -dark are the desktop's, not VS
// Code's theme. A colour that wouldn't read on the panel (under 3:1 against Breeze's or Breeze Dark's window
// background: Black on the dark one, Blue near it) gets a one pixel edge in the panel's text colour, as the pages'
// Black on a dark theme and White on a light one.
// And the icon's badge's labels (AppTray's badge: the chats that need you, else those that finished unseen), 1 to 9 and
// 9+ (named 9plus), white on nothing, each as big as its badge (as tall as half the icon, as wide as the label needs:
// a circle for one digit), for the 22 px icon and the 44 px one, in the Plasma widget's badge's font (Noto Sans, bold;
// Plasma's own), on whole pixels; the tray colours the badge itself, in the panel's red or green:
//   build/tray/badge-<1..9|9plus>.png and badge-<1..9|9plus>-2x.png
// Electron's nativeImage can't read SVG on Linux, hence PNGs. The states are the core's (OVERALLS). Every pose is drawn
// at one size and place, the four poses' ink together filling the icon but for a margin of a pixel (two at 44 px), so
// Talpy doesn't jump or change size as the state changes, and the ground he sits on ends on a whole row of pixels at each
// size (snapped as drawn). Run it again when the glyphs change, and look at what it drew:
//   node build/trayIcons.mjs
// Run by Node, it starts Electron (the npm module's binary, never downloaded here: node node_modules/electron/install.js
// does that) with this file as its main script, offscreen and with no GPU, on Chromium's headless Ozone platform, in an
// environment of its own: a temporary HOME and XDG folders, a session bus that isn't there, no DISPLAY,
// WAYLAND_DISPLAY or XAUTHORITY, so nothing reaches a screen or the desktop's session. Run by Electron, it draws the
// glyphs on a canvas in a hidden offscreen window (the font handed to it as bytes: nothing is fetched) and writes the
// PNGs.

import { spawnSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url)); // (app/build)
const APP = path.dirname(HERE);
const FONT = path.join(APP, "..", "vscode", "media", "talpy-glyphs.woff");
const MANIFEST = path.join(APP, "..", "vscode", "package.json");
const TYPES = path.join(APP, "..", "core", "src", "shared", "types.ts");
const OUT = path.join(HERE, "tray");
const SIZES = [{ px: 22, suffix: "" }, { px: 44, suffix: "-2x" }];
const COLOURS = { light: "#232629", dark: "#fcfcfc" }; // (the panel's text: Breeze's, Breeze Dark's)
const GROUNDS = { light: "#eff0f1", dark: "#31363b" }; // (the panel's background: Breeze's, Breeze Dark's)
const THEME = path.join(APP, "..", "vscode", "webview", "theme.css");
const DOT_SIZES = [{ px: 16, suffix: "" }, { px: 32, suffix: "-2x" }];
const DOT_COLOURS = { light: "light", dark: "dark" }; // (theme.css's html[data-theme=...] block: Light Modern's, Dark Modern's)
// The badge at each size: its height, its label's font size and the room either side of the label. Chromium hints the
// font's digits to whole pixels (an 8 is 6 or 8 px tall at 9 to 10 px, 15 or 17 at 22), so each size is picked for a
// digit with as much room above as below: 8 px in 12 at 22 px, 15 in 23 at 44
const BADGE = { 22: { height: 12, font: 9.8, pad: 2 }, 44: { height: 23, font: 22, pad: 4 } };
const BADGE_LABELS = ["1", "2", "3", "4", "5", "6", "7", "8", "9", "9+"];

// The overall states, as the core lists them (core/src/shared/types.ts OVERALLS)
function overalls() {
  const listed = /export const OVERALLS = \[([^\]]*)\] as const;/.exec(fs.readFileSync(TYPES, "utf8"))?.[1];
  if (!listed) throw new Error(`no OVERALLS in ${TYPES}`);
  return [...listed.matchAll(/"([a-z]+)"/g)].map((m) => m[1]);
}

// The chat colours, as the core lists them (core/src/shared/types.ts CHAT_COLORS)
function chatColours() {
  const listed = /export const CHAT_COLORS = \[([^\]]*)\] as const;/.exec(fs.readFileSync(TYPES, "utf8"))?.[1];
  if (!listed) throw new Error(`no CHAT_COLORS in ${TYPES}`);
  return [...listed.matchAll(/"([a-z]+)"/g)].map((m) => m[1]);
}

// A colour's relative luminance, and the contrast of two colours (WCAG)
function luminance(hex) {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
function contrast(a, b) {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

// Each colour's dot, as theme.css has it for each theme: { name-theme: { fill, edge: the edge's colour or "" } }
function dots() {
  const css = fs.readFileSync(THEME, "utf8");
  const out = {};
  for (const theme of Object.keys(DOT_COLOURS)) {
    const start = css.indexOf(`html[data-theme="${theme}"] {`);
    const block = css.slice(start, css.indexOf("\n}", start));
    if (start < 0) throw new Error(`no ${theme} theme in ${THEME}`);
    for (const colour of chatColours()) {
      const fill = new RegExp(`--vscode-terminal-ansi${colour[0].toUpperCase()}${colour.slice(1)}: (#[0-9a-fA-F]{6});`).exec(block)?.[1];
      if (!fill) throw new Error(`no ${colour} in the ${theme} theme of ${THEME}`);
      out[`${colour}-${theme}`] = { fill, edge: contrast(fill, GROUNDS[theme]) < 3 ? COLOURS[theme] : "" };
    }
  }
  return out;
}

// In the page: each dot drawn, as PNG data URLs by name
function drawDots({ dots, sizes }) {
  const out = {};
  for (const { px, suffix } of sizes) {
    for (const [name, { fill, edge }] of Object.entries(dots)) {
      const canvas = document.createElement("canvas");
      canvas.width = canvas.height = px;
      const ctx = canvas.getContext("2d");
      const r = px * 0.3125;
      const line = px / 16;
      ctx.beginPath();
      ctx.arc(px / 2, px / 2, r, 0, 2 * Math.PI);
      ctx.fillStyle = fill;
      ctx.fill();
      if (edge) {
        ctx.beginPath();
        ctx.arc(px / 2, px / 2, r - line / 2, 0, 2 * Math.PI);
        ctx.lineWidth = line;
        ctx.strokeStyle = edge;
        ctx.stroke();
      }
      out[`dot-${name}${suffix}.png`] = canvas.toDataURL("image/png");
    }
  }
  return out;
}

// In the page: each badge label drawn white, its ink in the middle of its badge on whole pixels, as PNG data URLs by name
function drawBadges({ sizes, labels, badge }) {
  const out = {};
  for (const { px, suffix } of sizes) {
    const { height: h, font: size, pad } = badge[px];
    for (const label of labels) {
      const canvas = document.createElement("canvas");
      const font = `bold ${size}px "Noto Sans", sans-serif`;
      let ctx = canvas.getContext("2d");
      ctx.font = font;
      const m = ctx.measureText(label);
      const [inkW, inkH] = [m.actualBoundingBoxLeft + m.actualBoundingBoxRight, m.actualBoundingBoxAscent + m.actualBoundingBoxDescent];
      canvas.width = Math.max(h, Math.ceil(inkW) + 2 * pad);
      canvas.height = h;
      ctx = canvas.getContext("2d");
      ctx.font = font;
      ctx.fillStyle = "#ffffff";
      ctx.fillText(label, Math.round((canvas.width - inkW) / 2 + m.actualBoundingBoxLeft), Math.round((h - inkH) / 2 + m.actualBoundingBoxAscent));
      out[`badge-${label.replace("+", "plus")}${suffix}.png`] = canvas.toDataURL("image/png");
    }
  }
  return out;
}

// Each state's glyph, as VS Code's package.json names it (talpy-den-<overall>): { overall: its character }
function glyphs() {
  const icons = JSON.parse(fs.readFileSync(MANIFEST, "utf8")).contributes.icons;
  const out = {};
  for (const overall of overalls()) {
    const code = /^\\([0-9A-Fa-f]{4,6})$/.exec(icons[`talpy-den-${overall}`]?.default?.fontCharacter ?? "")?.[1];
    if (!code) throw new Error(`no talpy-den-${overall} glyph in ${MANIFEST}`);
    out[overall] = String.fromCodePoint(parseInt(code, 16));
  }
  return out;
}

// In the page: each glyph drawn, as PNG data URLs by name
async function draw({ font, glyphs, sizes, colours }) {
  const bytes = Uint8Array.from(atob(font), (c) => c.charCodeAt(0));
  const face = new FontFace("talpy-den-glyphs", bytes.buffer);
  await face.load();
  document.fonts.add(face);
  // (the four poses' ink together, at a size to measure it: from the text's origin on its baseline)
  const REF = 600;
  const measure = document.createElement("canvas").getContext("2d");
  measure.font = `${REF}px "talpy-den-glyphs"`;
  let left = Infinity, right = -Infinity, top = Infinity, bottom = -Infinity;
  for (const ch of Object.values(glyphs)) {
    const m = measure.measureText(ch);
    left = Math.min(left, -m.actualBoundingBoxLeft);
    right = Math.max(right, m.actualBoundingBoxRight);
    top = Math.min(top, -m.actualBoundingBoxAscent);
    bottom = Math.max(bottom, m.actualBoundingBoxDescent);
  }
  const out = {};
  const notes = [];
  for (const { px, suffix } of sizes) {
    const margin = px / 22;
    const scale = (px - 2 * margin) / Math.max(right - left, bottom - top);
    // (at a font size: the ink's middle on the icon's, the text's origin on whole pixels, as Chromium puts it anyway)
    const drawn = (ch, colour, size) => {
      const canvas = document.createElement("canvas");
      canvas.width = canvas.height = px;
      const ctx = canvas.getContext("2d");
      ctx.font = `${size}px "talpy-den-glyphs"`;
      ctx.fillStyle = colour;
      const k = size / REF;
      ctx.fillText(ch, Math.round(px / 2 - ((left + right) / 2) * k), Math.round(px / 2 - ((top + bottom) / 2) * k));
      return canvas;
    };
    // The ground Talpy sits on, the ink's lowest row in every pose: how much of that row it covers as the size draws
    // it. Chromium puts canvas text on a grid of its own (the baseline on a whole pixel, the glyph's edges where its
    // rasterizer puts them: a font size a little smaller, or the text moved by part of a pixel, leaves them where they
    // were), so a ground that ends part way into a row (half of it at 22 px) is snapped as drawn: that row made whole
    // (the alpha of each of its pixels over what the ground covers) when the ground covers half of it or more, else
    // left out; the ground is then a sharp line at each size
    const size = REF * scale;
    const lowest = (data) => {
      for (let r = px - 1; r >= 0; r--) {
        let most = 0;
        for (let c = 0; c < px; c++) most = Math.max(most, data[(r * px + c) * 4 + 3]);
        if (most) return { row: r, most };
      }
      return { row: -1, most: 0 };
    };
    let row = -1, covered = 0;
    for (const ch of Object.values(glyphs)) {
      const ink = lowest(drawn(ch, "#000", size).getContext("2d").getImageData(0, 0, px, px).data);
      [row, covered] = ink.row > row ? [ink.row, ink.most] : [row, ink.row === row ? Math.max(covered, ink.most) : covered];
    }
    covered /= 255;
    const snapped = (canvas) => {
      if (covered >= 1) return canvas;
      const ctx = canvas.getContext("2d");
      const image = ctx.getImageData(0, 0, px, px);
      for (let c = 0; c < px; c++) {
        const at = (row * px + c) * 4 + 3;
        image.data[at] = covered >= 0.5 ? Math.min(255, Math.round(image.data[at] / covered)) : 0;
      }
      ctx.putImageData(image, 0, 0);
      return canvas;
    };
    notes.push(`${px} px: the ground covered ${Math.round(covered * 100)}% of its row, row ${row}: ${covered >= 1 ? "as drawn" : covered >= 0.5 ? "made whole" : "left out"}`);
    for (const [overall, ch] of Object.entries(glyphs)) {
      for (const [theme, colour] of Object.entries(colours)) out[`${overall}-${theme}${suffix}.png`] = snapped(drawn(ch, colour, size)).toDataURL("image/png");
    }
  }
  return { icons: out, notes };
}

async function inElectron() {
  const { app, BrowserWindow } = await import("electron");
  app.disableHardwareAcceleration();
  await app.whenReady();
  const win = new BrowserWindow({
    show: false,
    webPreferences: { offscreen: true, sandbox: true, contextIsolation: true, nodeIntegration: false, spellcheck: false },
  });
  try {
    await win.loadURL("about:blank");
    const given = { font: fs.readFileSync(FONT).toString("base64"), glyphs: glyphs(), sizes: SIZES, colours: COLOURS };
    const { icons, notes } = await win.webContents.executeJavaScript(`(${draw.toString()})(${JSON.stringify(given)})`);
    const drawn = { ...icons, ...(await win.webContents.executeJavaScript(`(${drawDots.toString()})(${JSON.stringify({ dots: dots(), sizes: DOT_SIZES })})`)),
                    ...(await win.webContents.executeJavaScript(`(${drawBadges.toString()})(${JSON.stringify({ sizes: SIZES, labels: BADGE_LABELS, badge: BADGE })})`)) };
    fs.rmSync(OUT, { recursive: true, force: true });
    fs.mkdirSync(OUT, { recursive: true });
    for (const [name, url] of Object.entries(drawn)) {
      fs.writeFileSync(path.join(OUT, name), Buffer.from(url.slice(url.indexOf(",") + 1), "base64"));
    }
    for (const note of notes) console.log(note);
    console.log(`drew ${Object.keys(drawn).length} icons in ${path.relative(process.cwd(), OUT) || OUT}`);
    app.exit(0);
  } catch (error) {
    console.error(`the icons weren't drawn: ${error instanceof Error ? error.message : error}`);
    app.exit(1);
  }
}

function inNode() {
  const module = path.join(APP, "node_modules", "electron");
  const binary = fs.existsSync(path.join(module, "path.txt")) ? path.join(module, "dist", fs.readFileSync(path.join(module, "path.txt"), "utf8")) : "";
  if (!binary || !fs.existsSync(binary)) {
    console.error("no Electron binary: run node node_modules/electron/install.js first");
    process.exit(1);
  }
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "talpy-den-tray-icons-")));
  try {
    const home = path.join(root, "home");
    const runtime = path.join(root, "run");
    fs.mkdirSync(path.join(root, "tmp"), { recursive: true });
    fs.mkdirSync(home, { recursive: true });
    fs.mkdirSync(runtime, { mode: 0o700 });
    const env = {
      PATH: "/usr/local/bin:/usr/bin:/bin",
      HOME: home,
      XDG_CONFIG_HOME: path.join(home, ".config"),
      XDG_CACHE_HOME: path.join(home, ".cache"),
      XDG_DATA_HOME: path.join(home, ".local", "share"),
      XDG_STATE_HOME: path.join(home, ".local", "state"),
      XDG_RUNTIME_DIR: runtime,
      DBUS_SESSION_BUS_ADDRESS: `unix:path=${path.join(root, "no-bus")}`,
      TMPDIR: path.join(root, "tmp"),
      LANG: "C.UTF-8",
    };
    const ran = spawnSync(binary, [fileURLToPath(import.meta.url), "--ozone-platform=headless", "--disable-gpu"], { env, cwd: APP, stdio: ["ignore", "inherit", "pipe"], encoding: "utf8", timeout: 60000 });
    // (Chromium's own notes on what it can't reach here: the session bus, a GPU; only the script's lines matter)
    const said = (ran.stderr ?? "").split("\n").filter((l) => l.startsWith("the icons ") || l.startsWith("no Electron"));
    if (said.length) console.error(said.join("\n"));
    if (ran.status !== 0) {
      console.error(`Electron exited ${ran.status ?? ran.signal ?? ran.error?.message}`);
      process.exitCode = 1;
    }
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
}

// (not awaited: Electron is ready only once its main script has run)
if (process.versions.electron) void inElectron();
else inNode();
