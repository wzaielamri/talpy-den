// The colours of the desktop's panel, for the app's tray icon (core/src/platform/linux/panelColors.ts): on KDE the
// Plasma style's (plasmarc's [Theme] name, its colors file), a style with none the colour scheme's (kdeglobals); GNOME's
// top bar dark; elsewhere not known. Each test has a made-up XDG home and system folders of its own: nothing here reads
// the machine's own Plasma settings.

import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { after, test } from "node:test";
import { kconfigValue, panelColors, PanelWatch, parseColor, parseKConfig, type PanelColors } from "../src/platform/linux/panelColors";
import { until } from "./support/modes";

const root = fs.mkdtempSync(path.join(os.tmpdir(), "talpy-den-panel-"));
after(() => fs.rmSync(root, { recursive: true, force: true }));

// Breeze Dark's and Breeze Light's Plasma styles' [Colors:Window], as Plasma 6 ships them
const DARK_STYLE = "[Colors:Window]\nBackgroundNormal=32,35,38\nForegroundNormal=252,252,252\n\n[Colors:View]\nForegroundNormal=1,2,3\n";
const LIGHT_SCHEME = "[General]\nColorScheme=BreezeLight\n\n[Colors:Window]\nBackgroundNormal=239,240,241\nForegroundNormal=35,38,41\n";

let n = 0;
// A desktop: its own XDG folders (home's and the system's), KDE unless said, and its files written (by path from the
// world's root: "config/plasmarc", "data/plasma/desktoptheme/x/colors", "sys/data/...", "sys/config/...")
function world(files: Record<string, string>, desktop = "KDE") {
  const dir = path.join(root, `w${++n}`);
  const env: NodeJS.ProcessEnv = {
    HOME: path.join(dir, "home"), XDG_CONFIG_HOME: path.join(dir, "config"), XDG_DATA_HOME: path.join(dir, "data"),
    XDG_CONFIG_DIRS: path.join(dir, "sys", "config"), XDG_DATA_DIRS: path.join(dir, "sys", "data"), XDG_CURRENT_DESKTOP: desktop,
  };
  const write = (rel: string, text: string) => {
    fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
    fs.writeFileSync(path.join(dir, rel), text);
  };
  fs.mkdirSync(env.XDG_CONFIG_HOME!, { recursive: true });
  for (const [rel, text] of Object.entries(files)) write(rel, text);
  return { env, write };
}

test("KDE: the Plasma style's own colours, not the apps' colour scheme (Breeze Dark's panel, Breeze Light's apps)", async () => {
  const w = world({
    "config/plasmarc": "[Theme]\nname=breeze-dark\n",
    "config/kdeglobals": LIGHT_SCHEME,
    "sys/data/plasma/desktoptheme/breeze-dark/colors": DARK_STYLE,
  });
  assert.deepEqual(await panelColors(w.env), { dark: true, text: "#fcfcfc" });
  // a style of the user's own (downloaded) comes first, as Plasma finds it
  w.write("data/plasma/desktoptheme/breeze-dark/colors", "[Colors:Window]\nBackgroundNormal=10,20,30\nForegroundNormal=#d0e0f0\n");
  assert.deepEqual(await panelColors(w.env), { dark: true, text: "#d0e0f0" });
});

// The tray icon's badge: red for the chats that need you, green for those that finished, as the widget's
// (Kirigami.Theme's negativeTextColor, positiveTextColor): the style's, else the colour scheme's, where they're given
test("KDE: the style's negative and positive text colours, the badge's red and green", async () => {
  const style = "[Colors:Window]\nBackgroundNormal=32,35,38\nForegroundNormal=252,252,252\nForegroundNegative=218,68,83\nForegroundPositive=39,174,96\n";
  const w = world({ "config/plasmarc": "[Theme]\nname=breeze-dark\n", "sys/data/plasma/desktoptheme/breeze-dark/colors": style });
  assert.deepEqual(await panelColors(w.env), { dark: true, text: "#fcfcfc", negative: "#da4453", positive: "#27ae60" });
  const scheme = "[Colors:Window]\nBackgroundNormal=239,240,241\nForegroundNormal=35,38,41\nForegroundNegative=#ff0000\n";
  assert.deepEqual(await panelColors(world({ "config/kdeglobals": scheme }).env), { dark: false, text: "#232629", negative: "#ff0000" });
});

// The Colored tray icon: Talpy in his state's colour, as the widget's stateColor (Kirigami.Theme's focusColor at work,
// neutralTextColor when a chat needs you, positiveTextColor on your turn, disabledTextColor when nothing runs): the
// style's DecorationFocus, ForegroundNeutral, ForegroundPositive and ForegroundInactive, else the colour scheme's
test("KDE: the style's state colours, the Colored tray icon's", async () => {
  // (Breeze Dark's style as Plasma 6 ships it: no DecorationFocus, which the tray takes from Breeze)
  const style = "[Colors:Window]\nBackgroundNormal=32,35,38\nForegroundInactive=161,169,177\nForegroundNegative=218,68,83\nForegroundNeutral=246,116,0\n"
    + "ForegroundNormal=252,252,252\nForegroundPositive=39,174,96\n";
  const w = world({ "config/plasmarc": "[Theme]\nname=breeze-dark\n", "sys/data/plasma/desktoptheme/breeze-dark/colors": style });
  assert.deepEqual(await panelColors(w.env), { dark: true, text: "#fcfcfc", negative: "#da4453", positive: "#27ae60", neutral: "#f67400", disabled: "#a1a9b1" });
  const scheme = "[Colors:Window]\nBackgroundNormal=239,240,241\nDecorationFocus=61,174,233\nForegroundNormal=35,38,41\nForegroundInactive=#707d8a\n";
  assert.deepEqual(await panelColors(world({ "config/kdeglobals": scheme }).env), { dark: false, text: "#232629", focus: "#3daee9", disabled: "#707d8a" });
});

test("KDE: a style with no colors file (Breeze's own, \"default\") is drawn in the colour scheme's", async () => {
  // none named: "default"; kdeglobals' window colours
  assert.deepEqual(await panelColors(world({ "config/kdeglobals": LIGHT_SCHEME }).env), { dark: false, text: "#232629" });
  const darkScheme = "[Colors:Window]\nBackgroundNormal=32,35,38\nForegroundNormal=252,252,252\n";
  assert.deepEqual(await panelColors(world({ "config/plasmarc": "[Theme]\nname=default\n", "config/kdeglobals": darkScheme }).env), { dark: true, text: "#fcfcfc" });
  // kdeglobals naming its scheme only: the scheme's file
  const named = world({ "config/kdeglobals": "[General]\nColorScheme=Night\n", "sys/data/color-schemes/Night.colors": darkScheme });
  assert.deepEqual(await panelColors(named.env), { dark: true, text: "#fcfcfc" });
  // nothing at all: Breeze Light's, KDE's default
  assert.deepEqual(await panelColors(world({}).env), { dark: false, text: "#232629" });
  // a style that names a folder that isn't one of the styles: as none
  assert.deepEqual(await panelColors(world({ "config/plasmarc": "[Theme]\nname=../../x\n", "config/kdeglobals": darkScheme }).env), { dark: true, text: "#fcfcfc" });
});

test("KDE: the settings cascade as KConfig's do, $XDG_CONFIG_HOME's over $XDG_CONFIG_DIRS'", async () => {
  const w = world({
    "sys/config/plasmarc": "[Theme]\nname=breeze-dark\n",
    "sys/data/plasma/desktoptheme/breeze-dark/colors": DARK_STYLE,
    "sys/data/plasma/desktoptheme/breeze-light/colors": "[Colors:Window]\nBackgroundNormal=239,240,241\nForegroundNormal=35,38,41\n",
  });
  assert.deepEqual(await panelColors(w.env), { dark: true, text: "#fcfcfc" }, "the system's");
  w.write("config/plasmarc", "[PlasmaToolTips]\nDelay=700\n\n[Theme]\nname=breeze-light\n");
  assert.deepEqual(await panelColors(w.env), { dark: false, text: "#232629" }, "the user's");
  // (kiosk: a key the system's file locks with [$i] is its, whatever the user's says)
  w.write("sys/config/plasmarc", "[Theme]\nname[$i]=breeze-dark\n");
  assert.deepEqual(await panelColors(w.env), { dark: true, text: "#fcfcfc" }, "the system's, locked");
});

test("GNOME's top bar is dark; elsewhere the panel isn't known", async () => {
  assert.deepEqual(await panelColors(world({}, "ubuntu:GNOME").env), { dark: true });
  assert.equal(await panelColors(world({}, "XFCE").env), undefined);
  assert.equal(await panelColors(world({}, "").env), undefined);
});

test("KConfig's text: groups, keys with their [$e], colours as r,g,b or #rrggbb", () => {
  const g = parseKConfig("# a comment\n[Colors:Window]\nForegroundNormal[$e]=1,2,3\n[Colors:Header][Inactive]\nForegroundNormal=9,9,9\n[Theme]\nname = x \n");
  assert.equal(g.get("Colors:Window")?.get("ForegroundNormal"), "1,2,3");
  assert.equal(g.get("Theme")?.get("name"), "x");
  assert.equal(g.has("Colors:Header][Inactive"), false);
  assert.deepEqual(parseColor("252,252,252"), [252, 252, 252]);
  assert.deepEqual(parseColor("252,252,252,128"), [252, 252, 252]);
  assert.deepEqual(parseColor("#20A0ff"), [32, 160, 255]);
  for (const bad of ["", "1,2", "1,2,300", "a,b,c", "#123"]) assert.equal(parseColor(bad), undefined, bad);
});

// KDE's kiosk: [$i] after a key, a group's name, or above a file's groups makes it immutable: a more important file
// (the user's, over the system's) can't change it. kconfigValue's files: the most important first
test("KConfig's [$i]: a key, a group or a file locked; a later file's value over an earlier one's otherwise", () => {
  const f = parseKConfig("[General][$i]\nfont=Inter,10\n[Colors:Window]\nForegroundNormal[$i]=1,2,3\nName[de][$i]=x\nBackgroundNormal[$e]=4,5,6\n");
  assert.deepEqual([f.get("General")?.get("font"), f.get("General")?.whole, f.locked], ["Inter,10", true, false]);
  const w = f.get("Colors:Window")!;
  assert.deepEqual([w.whole, [...w.locked].sort(), w.get("BackgroundNormal")], [false, ["ForegroundNormal", "Name"], "4,5,6"]);
  assert.equal(parseKConfig("# kiosk\n[$i]\n[General]\nfont=A\n").locked, true);
  assert.equal(parseKConfig("[General]\n[$i]\n").locked, false, "(below a group: no file's mark)");
  const user = parseKConfig("[General]\nfont=Mine\nfixed=Mine Mono\n");
  const value = (system: string, key = "font") => kconfigValue([user, parseKConfig(system)], "General", key);
  assert.equal(value("[General]\nfont=Inter\n"), "Mine", "the user's");
  assert.equal(value("[General]\nfont[$i]=Inter\n"), "Inter", "the key locked");
  assert.equal(value("[General]\nfont[$i]=Inter\n", "fixed"), "Mine Mono", "another key: the user's");
  assert.equal(value("[General][$i]\nfont=Inter\n", "fixed"), undefined, "the group locked, with no fixed: none");
  assert.equal(value("[$i]\n[Other]\nx=1\n"), undefined, "the file locked: nothing after it read");
  assert.equal(value(""), "Mine");
  assert.equal(kconfigValue([], "General", "font"), undefined);
});

test("PanelWatch: read at once, then each change of plasmarc or kdeglobals, told once", async () => {
  const w = world({ "config/plasmarc": "[Theme]\nname=default\n", "config/kdeglobals": LIGHT_SCHEME, "sys/data/plasma/desktoptheme/breeze-dark/colors": DARK_STYLE });
  const watch = new PanelWatch(w.env);
  try {
    const told: (PanelColors | undefined)[] = [];
    watch.onDidChange((c) => void told.push(c));
    assert.ok(await until(() => watch.colors !== undefined, 5000));
    assert.deepEqual(watch.colors, { dark: false, text: "#232629" });
    // the Plasma style changed to Breeze Dark (KConfig writes the file anew)
    w.write("config/plasmarc.tmp", "[Theme]\nname=breeze-dark\n");
    fs.renameSync(path.join(w.env.XDG_CONFIG_HOME!, "plasmarc.tmp"), path.join(w.env.XDG_CONFIG_HOME!, "plasmarc"));
    assert.ok(await until(() => watch.colors?.dark === true, 5000), "followed");
    // another app's settings: nothing read, nothing told
    w.write("config/dolphinrc", "[General]\nx=1\n");
    await new Promise((done) => setTimeout(done, 400));
    assert.deepEqual(told, [{ dark: false, text: "#232629" }, { dark: true, text: "#fcfcfc" }]);
  } finally {
    watch.dispose();
  }
  // not KDE: nothing watched, the colours known at once all the same
  const gnome = new PanelWatch(world({}, "GNOME").env);
  try {
    assert.ok(await until(() => gnome.colors?.dark === true, 5000));
  } finally {
    gnome.dispose();
  }
});
