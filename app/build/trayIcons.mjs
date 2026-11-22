// Draws the tray's icons (src/main/tray.ts AppTray): Talpy in each Overall's pose, the glyphs VS Code's status bar
// item shows (vscode/media/talpy-glyphs.woff, made by tools/talpy_font.py; package.json's contributes.icons names each
// talpy-den-<overall> glyph's character), at 22 px and at 44 px (for a screen at twice the scale: the tray adds it to
// the image as that scale's; not named the "@2x" nativeImage would take by itself, which the public check reads as an
// email address), in the panel's text colour for a light theme and for a dark one (Breeze's and Breeze Dark's):
//   build/tray/<overall>-light.png, <overall>-light-2x.png, <overall>-dark.png, <overall>-dark-2x.png
// Electron's nativeImage can't read SVG on Linux, hence PNGs. Every pose is drawn at one size and place, the four
// poses' ink together filling the icon but for a margin of a pixel (two at 44 px), so Talpy doesn't jump or change
// size as the state changes. Run it again when the glyphs change, and look at what it drew:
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
const OUT = path.join(HERE, "tray");
const SIZES = [{ px: 22, suffix: "" }, { px: 44, suffix: "-2x" }];
const COLOURS = { light: "#232629", dark: "#fcfcfc" }; // (the panel's text: Breeze's, Breeze Dark's)

// The glyphs, as VS Code's package.json names them: { overall: its character }
function glyphs() {
  const icons = JSON.parse(fs.readFileSync(MANIFEST, "utf8")).contributes.icons;
  const out = {};
  for (const [id, icon] of Object.entries(icons)) {
    const overall = /^talpy-den-(.+)$/.exec(id)?.[1];
    const code = /^\\([0-9A-Fa-f]{4,6})$/.exec(icon.default.fontCharacter)?.[1];
    if (overall && code) out[overall] = String.fromCodePoint(parseInt(code, 16));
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
  for (const { px, suffix } of sizes) {
    const margin = px / 22;
    const scale = (px - 2 * margin) / Math.max(right - left, bottom - top);
    // (the ink's middle on the icon's: the text's origin on a whole pixel across, and the ground Talpy sits on, the
    // ink's bottom, on one down, so it's a sharp line)
    const x = Math.round(px / 2 - ((left + right) / 2) * scale);
    const y = Math.round(px / 2 + ((bottom - top) / 2) * scale) - bottom * scale;
    for (const [overall, ch] of Object.entries(glyphs)) {
      for (const [theme, colour] of Object.entries(colours)) {
        const canvas = document.createElement("canvas");
        canvas.width = canvas.height = px;
        const ctx = canvas.getContext("2d");
        ctx.font = `${REF * scale}px "talpy-den-glyphs"`;
        ctx.fillStyle = colour;
        ctx.fillText(ch, x, y);
        out[`${overall}-${theme}${suffix}.png`] = canvas.toDataURL("image/png");
      }
    }
  }
  return out;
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
    const drawn = await win.webContents.executeJavaScript(`(${draw.toString()})(${JSON.stringify(given)})`);
    fs.rmSync(OUT, { recursive: true, force: true });
    fs.mkdirSync(OUT, { recursive: true });
    for (const [name, url] of Object.entries(drawn)) {
      fs.writeFileSync(path.join(OUT, name), Buffer.from(url.slice(url.indexOf(",") + 1), "base64"));
    }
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
