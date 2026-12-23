// The app's colours follow your VS Code theme (core/src/app/followTheme.ts): the theme chosen from VS Code's settings
// and the desktop's dark, light or high contrast, as VS Code's theme service chooses it, with the app's rule on top
// (with Auto Detect Color Scheme off, the app still follows the desktop's dark or light: a theme of the other type
// gives its partner, a theme of an extension the preferred theme of the desktop's type), and VS Code's defaults where
// its settings give none, as a fresh VS Code has them; and ThemeFollower, which reads VS Code's settings.json (read only)
// and follows it, the desktop, and a VS Code installed meanwhile. Every test runs in a temp home with its own XDG
// folders: nothing here reads or writes the real VS Code settings.

import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { test } from "node:test";
import {
  type AppTheme, BUILT_IN_THEMES, chooseTheme, colorModeOf, type Desktop, desktopOf, migrateThemeId, THEME_PARTNERS, ThemeFollower, themeKind,
} from "../src/app/followTheme";
import { until } from "./support/modes";

const DARK: Desktop = { dark: true, highContrast: false };
const LIGHT: Desktop = { dark: false, highContrast: false };
const HC: Desktop = { dark: true, highContrast: true };

function world() {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "talpy-theme-"));
  const env = { HOME: home, XDG_CONFIG_HOME: path.join(home, ".config") };
  fs.mkdirSync(env.XDG_CONFIG_HOME); // (a desktop's home has one)
  const lines: string[] = [];
  const log = (m: string) => void lines.push(m);
  const file = (edition = "Code") => path.join(env.XDG_CONFIG_HOME, edition, "User", "settings.json");
  const vscode = (text: string, edition = "Code") => {
    fs.mkdirSync(path.dirname(file(edition)), { recursive: true });
    fs.writeFileSync(file(edition), text);
  };
  const followers: ThemeFollower[] = [];
  const follow = (desktop: Desktop = DARK) => {
    const f = new ThemeFollower(env, desktop, log);
    followers.push(f);
    return f;
  };
  return {
    env, lines, file, vscode, follow,
    done: () => {
      for (const f of followers) f.dispose();
      fs.rmSync(home, { recursive: true, force: true });
    },
  };
}

// (which theme, and how it was chosen, without why)
const picked = (t: AppTheme) => ({ id: t.id, key: t.key, how: t.how, scheme: t.scheme });

test('workbench.colorTheme "Dark+": Dark+\'s palette, following VS Code', () => {
  const t = chooseTheme({ "workbench.colorTheme": "Dark+" }, DARK);
  assert.deepEqual(t, { id: "Dark+", key: "dark-plus", kind: "dark", name: "Dark+", how: "yours", scheme: "dark" });
  // each of VS Code's own ten, on a desktop of its own type
  for (const [id, key] of Object.entries(BUILT_IN_THEMES)) {
    const kind = themeKind(id);
    const desktop = kind === "light" || kind === "hc-light" ? LIGHT : DARK;
    assert.deepEqual(picked(chooseTheme({ "workbench.colorTheme": id }, desktop)), { id, key, how: "yours", scheme: desktop.dark ? "dark" : "light" }, id);
  }
  assert.equal(chooseTheme({ "workbench.colorTheme": "Visual Studio Dark" }, DARK).name, "Dark (Visual Studio)", "VS Code's label");
  assert.equal(chooseTheme({ "workbench.colorTheme": "Default High Contrast" }, DARK).name, "Dark High Contrast");
});

// The app follows the desktop's dark or light, also with Auto Detect Color Scheme off
test('"Dark+" on a light desktop gives Light+; on a dark desktop, Dark+', () => {
  assert.deepEqual(chooseTheme({ "workbench.colorTheme": "Dark+" }, LIGHT),
    { id: "Light+", key: "light-plus", kind: "light", name: "Light+", how: "partner", scheme: "light", partnerOf: "Dark+" });
  assert.deepEqual(chooseTheme({ "workbench.colorTheme": "Dark+" }, DARK),
    { id: "Dark+", key: "dark-plus", kind: "dark", name: "Dark+", how: "yours", scheme: "dark" });
  assert.deepEqual(chooseTheme({ "workbench.colorTheme": "Light Modern" }, DARK),
    { id: "Dark Modern", key: "dark", kind: "dark", name: "Dark Modern", how: "partner", scheme: "dark", partnerOf: "Light Modern" });
  assert.equal(chooseTheme({ "workbench.colorTheme": "Default High Contrast" }, LIGHT).id, "Default High Contrast Light");
  assert.deepEqual(picked(chooseTheme({ "workbench.colorTheme": "Visual Studio Light" }, DARK)), { id: "Visual Studio Dark", key: "dark-vs", how: "partner", scheme: "dark" });
});

// The app's Color theme setting (for a desktop with a dark panel and a light colour scheme): Light or
// Dark makes the same choice for that mode, whatever the desktop's; Default is the desktop's mode, as before. High
// contrast stays the desktop's, its light or dark the setting's
test("Color theme Dark or Light: the same choice for that mode, whatever the desktop's", () => {
  // your theme of that type, as it is; else its partner; an extension's, the preferred theme of that type
  assert.deepEqual(chooseTheme({ "workbench.colorTheme": "Dark+" }, LIGHT, "dark"),
    { id: "Dark+", key: "dark-plus", kind: "dark", name: "Dark+", how: "yours", scheme: "dark", forced: "dark" });
  assert.deepEqual(chooseTheme({ "workbench.colorTheme": "Light Modern" }, LIGHT, "dark"),
    { id: "Dark Modern", key: "dark", kind: "dark", name: "Dark Modern", how: "partner", scheme: "dark", partnerOf: "Light Modern", forced: "dark" });
  assert.deepEqual(picked(chooseTheme({ "workbench.colorTheme": "Dark+" }, DARK, "light")), { id: "Light+", key: "light-plus", how: "partner", scheme: "light" });
  assert.deepEqual(picked(chooseTheme({ "workbench.colorTheme": "Monokai", "workbench.preferredDarkColorTheme": "Visual Studio Dark" }, LIGHT, "dark")),
    { id: "Visual Studio Dark", key: "dark-vs", how: "preferred", scheme: "dark" });
  // no VS Code: its default theme of that type
  assert.deepEqual(picked(chooseTheme(null, LIGHT, "dark")), { id: "Dark 2026", key: "dark-2026", how: "default", scheme: "dark" });
  assert.deepEqual(picked(chooseTheme(null, DARK, "light")), { id: "Light 2026", key: "light-2026", how: "default", scheme: "light" });
  // VS Code's auto detect on: the preferred theme of that type
  const auto = { "window.autoDetectColorScheme": true, "workbench.preferredDarkColorTheme": "Dark+", "workbench.preferredLightColorTheme": "Light Modern" };
  assert.deepEqual(picked(chooseTheme(auto, LIGHT, "dark")), { id: "Dark+", key: "dark-plus", how: "preferred", scheme: "dark" });
  assert.deepEqual(picked(chooseTheme(auto, DARK, "light")), { id: "Light Modern", key: "light", how: "preferred", scheme: "light" });
  // Default: the desktop's mode, as before (no forced)
  assert.deepEqual(chooseTheme({ "workbench.colorTheme": "Dark+" }, LIGHT, "default"), chooseTheme({ "workbench.colorTheme": "Dark+" }, LIGHT));
  assert.equal(chooseTheme({ "workbench.colorTheme": "Dark+" }, LIGHT).forced, undefined);
  // high contrast asked for: still high contrast, of the setting's light or dark
  assert.deepEqual(picked(chooseTheme({}, HC, "light")), { id: "Default High Contrast Light", key: "hc-light", how: "default", scheme: "hc-light" });
  assert.deepEqual(picked(chooseTheme({}, HC, "dark")), { id: "Default High Contrast", key: "hc-black", how: "default", scheme: "hc-dark" });
  // the setting's value, read as a mode: anything else is Default
  assert.deepEqual(["light", "dark", "default", "Dark", 7, undefined].map(colorModeOf), ["light", "dark", "default", "default", "default", "default"]);
});

test("ThemeFollower: a change of the Color theme setting re-chooses at once, told once", () => {
  const w = world();
  try {
    w.vscode('{ "workbench.colorTheme": "Light+" }');
    const f = new ThemeFollower(w.env, LIGHT, () => undefined, "default");
    try {
      assert.equal(f.theme.key, "light-plus");
      const told: AppTheme[] = [];
      f.onDidChange((t) => void told.push(t));
      f.modeChanged("dark");
      f.modeChanged("dark");
      assert.deepEqual(told.map((t) => [t.key, t.forced]), [["dark-plus", "dark"]], "once, its partner of the dark type");
      // Light on a light desktop: the same theme, but now set here (the settings page's line says so)
      f.modeChanged("light");
      assert.deepEqual(told.map((t) => [t.key, t.forced]), [["dark-plus", "dark"], ["light-plus", "light"]]);
      // the desktop's changes don't move it while it's set here
      f.desktopChanged(DARK);
      assert.equal(told.length, 2);
      f.modeChanged("default");
      assert.deepEqual(told.map((t) => [t.key, t.forced]).at(-1), ["dark-plus", undefined], "back to the desktop's (dark now)");
      // given at the start
      const g = new ThemeFollower(w.env, LIGHT, () => undefined, "dark");
      assert.deepEqual([g.theme.key, g.theme.forced], ["dark-plus", "dark"]);
      g.dispose();
    } finally {
      f.dispose();
    }
  } finally {
    w.done();
  }
});

// The five pairs VS Code 1.147 ships (extensions/theme-defaults: each label's Dark and Light swapped, of the other type)
test("every one of VS Code's own themes has a partner of the other type, and they pair both ways", () => {
  const partners: Readonly<Record<string, string>> = THEME_PARTNERS;
  assert.deepEqual(partners, {
    "Dark 2026": "Light 2026", "Light 2026": "Dark 2026", "Dark+": "Light+", "Light+": "Dark+", "Dark Modern": "Light Modern", "Light Modern": "Dark Modern",
    "Visual Studio Dark": "Visual Studio Light", "Visual Studio Light": "Visual Studio Dark",
    "Default High Contrast": "Default High Contrast Light", "Default High Contrast Light": "Default High Contrast",
  });
  const dark = (id: string) => themeKind(id) === "dark" || themeKind(id) === "hc-dark";
  for (const [id, partner] of Object.entries(THEME_PARTNERS)) {
    assert.ok(partner in BUILT_IN_THEMES, partner);
    assert.notEqual(dark(id), dark(partner), `${id} and ${partner}: one dark, one light`);
    assert.equal(THEME_PARTNERS[partner], id);
  }
  assert.deepEqual(Object.keys(partners).sort(), Object.keys(BUILT_IN_THEMES).sort());
});

test("an old id is renamed as VS Code renames it", () => {
  assert.equal(migrateThemeId("Default Dark Modern"), "Dark Modern");
  assert.equal(migrateThemeId("Default Light Modern"), "Light Modern");
  assert.equal(migrateThemeId("Default Dark+"), "Dark+");
  assert.equal(migrateThemeId("Default Light+"), "Light+");
  assert.equal(migrateThemeId("Experimental Dark"), "Dark 2026");
  assert.equal(migrateThemeId("VS Code Dark"), "Dark 2026");
  assert.equal(migrateThemeId("Experimental Light"), "Light 2026");
  assert.equal(migrateThemeId("VS Code Light"), "Light 2026");
  assert.equal(migrateThemeId("Monokai"), "Monokai");
  assert.deepEqual(chooseTheme({ "workbench.colorTheme": "Default Dark+" }, DARK), { id: "Dark+", key: "dark-plus", kind: "dark", name: "Dark+", how: "yours", scheme: "dark" });
  // the preferred ones too
  assert.equal(chooseTheme({ "window.autoDetectColorScheme": true, "workbench.preferredLightColorTheme": "Default Light Modern" }, LIGHT).id, "Light Modern");
});

// With auto detect on, VS Code's own rule: the preferred theme of the desktop's type, whatever workbench.colorTheme is
test("autoDetectColorScheme on: the preferred dark theme on a dark desktop, the light one on a light desktop", () => {
  const settings = {
    "window.autoDetectColorScheme": true, "workbench.colorTheme": "Dark+",
    "workbench.preferredDarkColorTheme": "Visual Studio Dark", "workbench.preferredLightColorTheme": "Light+",
  };
  assert.deepEqual(chooseTheme(settings, DARK), { id: "Visual Studio Dark", key: "dark-vs", kind: "dark", name: "Dark (Visual Studio)", how: "preferred", scheme: "dark" });
  assert.deepEqual(chooseTheme(settings, LIGHT), { id: "Light+", key: "light-plus", kind: "light", name: "Light+", how: "preferred", scheme: "light" });
  // the preferred ones left out: VS Code's registered defaults
  assert.deepEqual(picked(chooseTheme({ "window.autoDetectColorScheme": true }, DARK)), { id: "Dark 2026", key: "dark-2026", how: "default", scheme: "dark" });
  assert.deepEqual(picked(chooseTheme({ "window.autoDetectColorScheme": true }, LIGHT)), { id: "Light 2026", key: "light-2026", how: "default", scheme: "light" });
  // a preferred theme of the other type is taken as it is, as VS Code takes it
  assert.equal(chooseTheme({ "window.autoDetectColorScheme": true, "workbench.preferredLightColorTheme": "Dark+" }, LIGHT).id, "Dark+");
});

test("autoDetectHighContrast with a desktop asking for high contrast: the preferred high-contrast theme", () => {
  assert.deepEqual(chooseTheme({ "workbench.colorTheme": "Dark+" }, HC),
    { id: "Default High Contrast", key: "hc-black", kind: "hc-dark", name: "Dark High Contrast", how: "default", scheme: "hc-dark" }, "on by default");
  assert.deepEqual(picked(chooseTheme({ "workbench.preferredHighContrastColorTheme": "Default High Contrast Light" }, HC)),
    { id: "Default High Contrast Light", key: "hc-light", how: "preferred", scheme: "hc-dark" });
  assert.deepEqual(picked(chooseTheme({}, { dark: false, highContrast: true })), { id: "Default High Contrast Light", key: "hc-light", how: "default", scheme: "hc-light" },
    "a light one: the preferred light high-contrast theme");
  // off: the desktop's high contrast is only its dark or light
  assert.equal(chooseTheme({ "window.autoDetectHighContrast": false, "workbench.colorTheme": "Dark+" }, HC).id, "Dark+");
  // before auto detect
  assert.equal(chooseTheme({ "window.autoDetectColorScheme": true }, HC).id, "Default High Contrast");
});

// VS Code on Linux (its main process's getColorScheme): a desktop asking for high contrast is a dark one
test("the desktop as VS Code reads it on Linux: high contrast is dark", () => {
  assert.deepEqual(desktopOf({ shouldUseDarkColors: true, shouldUseHighContrastColors: false }), DARK);
  assert.deepEqual(desktopOf({ shouldUseDarkColors: false, shouldUseHighContrastColors: false }), LIGHT);
  assert.deepEqual(desktopOf({ shouldUseDarkColors: false, shouldUseHighContrastColors: true }), HC);
});

// As a fresh VS Code: workbench.colorTheme's registered default (Dark 2026), and by the app's rule its partner, Light
// 2026, on a light desktop: VS Code's default theme of the desktop's type
test("no colorTheme in the file: VS Code's own default theme, for the desktop's type", () => {
  assert.deepEqual(chooseTheme({}, DARK), { id: "Dark 2026", key: "dark-2026", kind: "dark", name: "Dark 2026", how: "default", scheme: "dark" });
  assert.deepEqual(chooseTheme({ "editor.fontSize": 14 }, LIGHT), { id: "Light 2026", key: "light-2026", kind: "light", name: "Light 2026", how: "default", scheme: "light" });
  assert.equal(chooseTheme({ "workbench.colorTheme": 7 }, DARK).id, "Dark 2026", "not a theme's id: as left out");
});

test("an extension's theme: the preferred theme of the desktop's type, and why", () => {
  // an extension's dark theme on a light desktop gives the preferred light theme (none set: VS Code's default)
  assert.deepEqual(chooseTheme({ "workbench.colorTheme": "Monokai" }, LIGHT),
    { id: "Light 2026", key: "light-2026", kind: "light", name: "Light 2026", how: "default", scheme: "light", why: "Monokai isn't one of VS Code's own themes" });
  assert.deepEqual(chooseTheme({ "workbench.colorTheme": "Monokai", "workbench.preferredLightColorTheme": "Light+" }, LIGHT),
    { id: "Light+", key: "light-plus", kind: "light", name: "Light+", how: "preferred", scheme: "light", why: "Monokai isn't one of VS Code's own themes" });
  assert.deepEqual(chooseTheme({ "workbench.colorTheme": "Monokai", "workbench.preferredDarkColorTheme": "Dark+" }, DARK),
    { id: "Dark+", key: "dark-plus", kind: "dark", name: "Dark+", how: "preferred", scheme: "dark", why: "Monokai isn't one of VS Code's own themes" });
});

// As VS Code, which falls back to its default theme of the type when it can't find the one set
test("a preferred theme from an extension: VS Code's default theme for the desktop's type, and why", () => {
  assert.deepEqual(chooseTheme({ "workbench.colorTheme": "Monokai", "workbench.preferredLightColorTheme": "Solarized Light" }, LIGHT),
    { id: "Light 2026", key: "light-2026", kind: "light", name: "Light 2026", how: "default", scheme: "light", why: "Solarized Light isn't one of VS Code's own themes" });
  assert.deepEqual(chooseTheme({ "window.autoDetectColorScheme": true, "workbench.preferredDarkColorTheme": "One Dark Pro" }, DARK),
    { id: "Dark 2026", key: "dark-2026", kind: "dark", name: "Dark 2026", how: "default", scheme: "dark", why: "One Dark Pro isn't one of VS Code's own themes" });
  // a high-contrast one: VS Code's default high-contrast theme
  assert.deepEqual(picked(chooseTheme({ "workbench.preferredHighContrastColorTheme": "Some HC" }, HC)), { id: "Default High Contrast", key: "hc-black", how: "default", scheme: "hc-dark" });
});

test("no VS Code settings file: VS Code's default theme for the desktop's type, and why", () => {
  const w = world();
  try {
    assert.deepEqual(chooseTheme(null, DARK), { id: "Dark 2026", key: "dark-2026", kind: "dark", name: "Dark 2026", how: "default", scheme: "dark", why: "no VS Code settings found" });
    assert.deepEqual(chooseTheme(null, LIGHT), { id: "Light 2026", key: "light-2026", kind: "light", name: "Light 2026", how: "default", scheme: "light", why: "no VS Code settings found" });
    assert.equal(chooseTheme(null, HC).id, "Default High Contrast", "Auto Detect High Contrast's default: on");
    const f = w.follow(LIGHT);
    assert.deepEqual(f.theme, chooseTheme(null, LIGHT));
    let told = 0;
    f.onDidChange(() => void told++);
    f.desktopChanged(DARK);
    assert.deepEqual([f.theme.key, told], ["dark-2026", 1], "the desktop's dark or light, followed");
  } finally {
    w.done();
  }
});

test("a broken file: the last theme read stays, else VS Code's default; one log line", async () => {
  const w = world();
  try {
    w.vscode("{ broken");
    const f = w.follow(DARK);
    assert.deepEqual(picked(f.theme), { id: "Dark 2026", key: "dark-2026", how: "default", scheme: "dark" });
    assert.match(f.theme.why ?? "", /can't be read/);
    assert.equal(f.theme.file, w.file());
    assert.equal(w.lines.filter((l) => /can't be read/.test(l)).length, 1);
    // fixed: followed
    w.vscode('{ "workbench.colorTheme": "Dark+", }');
    assert.ok(await until(() => f.theme.key === "dark-plus", 5000), "Dark+ once the file is fixed");
    assert.equal(f.theme.file, w.file());
    // broken again: Dark+ stays (the desktop still followed), said once more however often it changes meanwhile
    w.vscode('{ "workbench.colorTheme": "Light+" ');
    await until(() => w.lines.filter((l) => /can't be read/.test(l)).length === 2, 5000);
    w.vscode('{ "workbench.colorTheme": "Light Modern" ');
    await new Promise((done) => setTimeout(done, 400));
    assert.equal(f.theme.key, "dark-plus");
    assert.equal(w.lines.filter((l) => /can't be read/.test(l)).length, 2, w.lines.join("\n"));
    f.desktopChanged(LIGHT);
    assert.equal(f.theme.key, "light-plus", "Dark+'s partner, on a light desktop");
  } finally {
    w.done();
  }
});

test("the first of the editions' files is read: Code before VSCodium", () => {
  const w = world();
  try {
    w.vscode('{ "workbench.colorTheme": "Visual Studio Dark" }', "VSCodium");
    assert.equal(w.follow(DARK).theme.id, "Visual Studio Dark", "VSCodium's, the only one");
    w.vscode('// comments, as VS Code writes them\n{ "workbench.colorTheme": "Dark+" /* its theme */, }', "Code");
    const f = w.follow(DARK);
    assert.deepEqual([f.theme.id, f.theme.file], ["Dark+", w.file("Code")]);
  } finally {
    w.done();
  }
});

test("ThemeFollower: a change of the file reaches onDidChange once, and only when the theme changes; the file is never written", async () => {
  const w = world();
  try {
    w.vscode('{ "workbench.colorTheme": "Dark+" }');
    const file = w.file();
    const f = w.follow(DARK);
    assert.equal(f.theme.key, "dark-plus");
    const told: AppTheme[] = [];
    f.onDidChange((t) => void told.push(t));
    // a change that leaves the theme as it was: nothing told
    w.vscode('{ "workbench.colorTheme": "Dark+", "editor.fontSize": 15 }');
    await new Promise((done) => setTimeout(done, 400));
    assert.equal(told.length, 0);
    // to Visual Studio Dark: told once
    w.vscode('{ "workbench.colorTheme": "Visual Studio Dark" }');
    assert.ok(await until(() => told.length > 0, 5000), "told");
    await new Promise((done) => setTimeout(done, 400));
    assert.deepEqual(told.map((t) => t.key), ["dark-vs"]);
    assert.deepEqual(told[0], f.theme);
    // the desktop's light: its partner
    f.desktopChanged(LIGHT);
    f.desktopChanged(LIGHT);
    assert.deepEqual(told.map((t) => t.key), ["dark-vs", "light-vs"], "once");
    // never written: its bytes and its time as the test wrote them
    const before = { text: fs.readFileSync(file, "utf8"), mtime: fs.statSync(file).mtimeMs };
    f.desktopChanged(DARK);
    await new Promise((done) => setTimeout(done, 300));
    assert.deepEqual({ text: fs.readFileSync(file, "utf8"), mtime: fs.statSync(file).mtimeMs }, before);
    f.dispose();
    w.vscode('{ "workbench.colorTheme": "Light+" }');
    await new Promise((done) => setTimeout(done, 300));
    assert.equal(told.length, 3, "disposed: no more");
  } finally {
    w.done();
  }
});

// A settings.json kept with your dotfiles is a link, which VS Code writes through: nothing changes in its own folder
test("ThemeFollower: a settings.json that is a link is followed where it's written", async () => {
  const w = world();
  try {
    const target = path.join(w.env.HOME, "dotfiles", "vscode.json");
    fs.mkdirSync(path.dirname(target));
    fs.writeFileSync(target, '{ "workbench.colorTheme": "Dark+" }');
    fs.mkdirSync(path.dirname(w.file()), { recursive: true });
    fs.symlinkSync(target, w.file());
    const f = w.follow(DARK);
    assert.equal(f.theme.key, "dark-plus");
    fs.writeFileSync(target, '{ "workbench.colorTheme": "Visual Studio Dark" }');
    assert.ok(await until(() => f.theme.key === "dark-vs", 5000), f.theme.key);
  } finally {
    w.done();
  }
});

// VS Code installed, or started for the first time, while the app runs: its folder (Code, then Code/User) comes in the
// config folder, then its settings.json: followed, with no polling (the folders watched as they come)
test("ThemeFollower: a VS Code installed while the app runs is followed", async () => {
  const w = world();
  try {
    const f = w.follow(DARK);
    assert.deepEqual(picked(f.theme), { id: "Dark 2026", key: "dark-2026", how: "default", scheme: "dark" });
    // its first start: Code, then Code/User a moment later, then (once a setting is changed) its settings.json
    fs.mkdirSync(path.join(w.env.XDG_CONFIG_HOME, "Code"));
    await new Promise((done) => setTimeout(done, 300));
    fs.mkdirSync(path.join(w.env.XDG_CONFIG_HOME, "Code", "User"));
    await new Promise((done) => setTimeout(done, 300));
    fs.writeFileSync(w.file(), '{ "workbench.colorTheme": "Dark+" }');
    assert.ok(await until(() => f.theme.key === "dark-plus", 5000), `Dark+ once its settings are written: ${f.theme.key}`);
    assert.equal(f.theme.file, w.file());
    fs.writeFileSync(w.file(), '{ "workbench.colorTheme": "Visual Studio Dark" }');
    assert.ok(await until(() => f.theme.key === "dark-vs", 5000), "and its changes after");
    // all at once (mkdir -p and the file): VSCodium, read only while Code's is gone
    fs.rmSync(path.join(w.env.XDG_CONFIG_HOME, "Code"), { recursive: true });
    assert.ok(await until(() => f.theme.key === "dark-2026", 5000), "Code removed: VS Code's default again");
    w.vscode('{ "workbench.colorTheme": "Dark Modern" }', "VSCodium");
    assert.ok(await until(() => f.theme.key === "dark", 5000), `VSCodium's: ${f.theme.key}`);
  } finally {
    w.done();
  }
});

// Each folder watched only while it's the one to watch: once an edition's User folder is there (followed), its
// edition's folder (watched for it to come) isn't any more; the User folder gone, the edition's is watched again
test("ThemeFollower: an edition's folder isn't watched once its User folder is", async () => {
  const w = world();
  try {
    const f = w.follow(DARK);
    const watched = () => [...(f as unknown as { watchers: Map<string, unknown> }).watchers.keys()].map((d) => path.relative(w.env.XDG_CONFIG_HOME, d) || ".").sort();
    fs.mkdirSync(path.join(w.env.XDG_CONFIG_HOME, "Code"));
    assert.ok(await until(() => watched().includes("Code"), 5000), watched().join(","));
    fs.mkdirSync(path.join(w.env.XDG_CONFIG_HOME, "Code", "User"));
    assert.ok(await until(() => watched().includes(path.join("Code", "User")), 5000), watched().join(","));
    await new Promise((done) => setTimeout(done, 300));
    assert.deepEqual(watched(), [".", path.join("Code", "User")]);
    fs.rmSync(path.join(w.env.XDG_CONFIG_HOME, "Code", "User"), { recursive: true });
    assert.ok(await until(() => watched().includes("Code"), 5000), `the edition's again: ${watched().join(",")}`);
    fs.mkdirSync(path.join(w.env.XDG_CONFIG_HOME, "Code", "User"));
    fs.writeFileSync(w.file(), '{ "workbench.colorTheme": "Dark+" }');
    assert.ok(await until(() => f.theme.key === "dark-plus", 5000), "its User folder followed again");
  } finally {
    w.done();
  }
});
