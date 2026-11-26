// theme.css's palettes are what VS Code gives its webviews for each of its own ten colour themes (Task 23: the app's
// colours follow your VS Code theme): each colour VS Code's (build/vscodeTheme.ts: the theme's own, after the files it
// includes, else the default VS Code registers for it, written as Color.toString writes it), read from an installed VS
// Code, and each line's note says where it comes from (none: the theme's own file). The palettes are written by
// build/themes.ts (node esbuild.mjs --themes), every one with the same ids: those theme.css's palettes use, but where
// VS Code leaves one unset in a theme. And what core/src/app/followTheme.ts knows of VS Code's themes (their ids,
// labels, types and pairs; the settings' defaults, the old ids' renames and the order of the choice; the desktop's
// high contrast) and the classes the preload gives a page are read here from the same VS Code. Skipped where VS Code
// isn't installed.

import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as path from "node:path";
import { test } from "node:test";
import { BUILT_IN_THEMES, SETTING_DEFAULTS, THEME_PARTNERS, themeKind, themeLabel, THEME_RENAMES } from "../../core/src/app/followTheme";
import { colorVar } from "../../core/src/shared/model";
import { type ThemeKey, themeClasses } from "../../core/src/shared/theme";
import { CHAT_COLORS } from "../../core/src/shared/types";
import { paletteIds, PALETTE_KEYS, writePalettes } from "../build/themes";
import { THEME_FILES, VSCODE_APP, vscodeColor, vscodeMissing, vscodeSize, vscodeSizeIds, vscodeThemes, vscodeVersion } from "../build/vscodeTheme";

const THEME_CSS = path.join(__dirname, "..", "..", "..", "vscode", "webview", "theme.css"); // (app/out/test: the repository's)
const missing = vscodeMissing();
const KEYS = Object.values(BUILT_IN_THEMES);
const idOf = (variable: string) => variable.slice("--vscode-".length).replace("-", "."); // (VS Code: "vscode-" + id.replace(".", "-"))

// A palette's colours, each with its note (on its line, or on the line before it), in order
function palette(key: ThemeKey): { variable: string; value: string; note: string }[] {
  const css = fs.readFileSync(THEME_CSS, "utf8");
  const body = new RegExp(`\\nhtml\\[data-theme="${key}"\\] \\{([^}]*)\\}`).exec(css)?.[1];
  assert.ok(body, `no ${key} palette in theme.css`);
  const out: { variable: string; value: string; note: string }[] = [];
  let above = "";
  for (const line of body.split("\n")) {
    const own = /^\s*\/\* ((?:registry:|[\w-]+\.json)[^*]*?) \*\/\s*$/.exec(line);
    if (own) {
      above = own[1];
      continue;
    }
    const m = /^\s*(--vscode-[A-Za-z0-9-]+):\s*([^;]+);\s*(?:\/\* (.*?) \*\/)?\s*$/.exec(line);
    if (m) out.push({ variable: m[1], value: m[2].trim(), note: m[3] ?? above });
    above = "";
  }
  return out;
}

test("theme.css has a palette for each of VS Code's own ten themes, in the generator's order", () => {
  const css = fs.readFileSync(THEME_CSS, "utf8");
  assert.deepEqual([...css.matchAll(/^html\[data-theme="([\w-]+)"\] \{$/gm)].map((m) => m[1]), [...PALETTE_KEYS]);
  assert.deepEqual([...PALETTE_KEYS].sort(), [...KEYS].sort());
});

test("every built-in theme's palette is VS Code's, each colour where its note says", { skip: missing ?? false }, () => {
  const wrong: string[] = [];
  for (const key of KEYS) {
    const colours = palette(key);
    assert.ok(colours.length > 90, `${key}: ${colours.length} colours`);
    for (const { variable, value, note } of colours) {
      const vscode = vscodeColor(key, idOf(variable));
      if (!vscode) {
        wrong.push(`${key} ${variable}: VS Code sets none`);
        continue;
      }
      const from = vscode.from === THEME_FILES[key] ? "" : vscode.from;
      if (value !== vscode.css) wrong.push(`${key} ${variable}: ${value}, VS Code's ${vscode.css} (${vscode.from})`);
      if (note !== from) wrong.push(`${key} ${variable}: noted "${note}", from "${from || THEME_FILES[key]}"`);
    }
  }
  assert.deepEqual(wrong, [], `VS Code ${vscodeVersion()}: run node esbuild.mjs --themes in app/`);
});

// The generator's ids are those theme.css's palettes use, all of them: an id added to one palette by hand fails here
// until the generator has written it in every one (node esbuild.mjs --themes)
test("each palette has the generator's ids, but those VS Code leaves unset in that theme", { skip: missing ?? false }, () => {
  const ids = paletteIds(fs.readFileSync(THEME_CSS, "utf8"));
  assert.ok(ids.length > 90, `${ids.length} ids`);
  for (const id of ["sideBar.background", "editor.background", "terminal.ansiRed", "sash.hoverBorder", "editorGroup.border"]) assert.ok(ids.includes(id), id);
  const lacking: string[] = [];
  for (const key of KEYS) {
    const has = palette(key).map((c) => idOf(c.variable));
    const wanted = ids.filter((id) => vscodeColor(key, id));
    for (const id of wanted.filter((id) => !has.includes(id))) lacking.push(`${key}: no ${id}`);
    for (const id of has.filter((id) => !wanted.includes(id))) lacking.push(`${key}: ${id}, which VS Code leaves unset there`);
    if (!lacking.length) assert.deepEqual(has, wanted, `${key}: in the generator's order`);
  }
  assert.deepEqual(lacking, [], "run node esbuild.mjs --themes in app/");
});

// What the pages use of VS Code's variables (var(--vscode-*), and the one getPropertyValue reads): every page file's,
// styles.css and the components (vscode/webview, theme.css aside), core's shared words (a chat's colour: colorVar) and
// the app's pages' HTML
function usedVariables(): Map<string, string> {
  const repo = path.join(THEME_CSS, "..", "..", "..");
  const files: string[] = [];
  const walk = (dir: string, ext: RegExp, deep: boolean) => {
    for (const name of fs.readdirSync(path.join(repo, dir))) {
      const rel = path.join(dir, name);
      if (fs.statSync(path.join(repo, rel)).isDirectory()) {
        if (deep) walk(rel, ext, deep);
      } else if (ext.test(name) && rel !== path.join("vscode", "webview", "theme.css")) files.push(rel);
    }
  };
  walk(path.join("vscode", "webview"), /\.(css|tsx?)$/, true);
  walk(path.join("core", "src", "shared"), /\.ts$/, false);
  walk(path.join("app", "pages"), /\.html$/, false);
  const used = new Map<string, string>();
  for (const file of files) {
    const text = fs.readFileSync(path.join(repo, file), "utf8");
    for (const m of text.matchAll(/var\(--vscode-([A-Za-z0-9-]+)|getPropertyValue\("--vscode-([A-Za-z0-9-]+)"\)/g)) {
      const name = m[1] ?? m[2];
      if (!used.has(name)) used.set(name, file);
    }
  }
  for (const color of CHAT_COLORS) used.set(/^var\(--vscode-([\w-]+)\)$/.exec(colorVar(color))![1], "core/src/shared/model.ts colorVar");
  return used;
}

// The block of VS Code's sizes the generator writes (every theme's), as variable -> its line's value and note
function sizeBlock(): Map<string, { value: string; note: string }> {
  const css = fs.readFileSync(THEME_CSS, "utf8");
  const body = /\/\* \(VS Code's sizes, which its webviews get in every theme[^\n]*\nhtml \{([^}]*)\}/.exec(css)?.[1];
  assert.ok(body, "no block of VS Code's sizes in theme.css");
  return new Map([...body.matchAll(/^\s*(--vscode-[\w-]+):\s*([^;]+);\s*(?:\/\* (.*?) \*\/)?$/gm)].map((m) => [m[1], { value: m[2], note: m[3] ?? "" }]));
}

// Every variable of VS Code's the pages use is in theme.css wherever VS Code gives it a value in that theme: a colour in
// each palette (theme.css's ids are the generator's: one added to a palette is written in all ten), a size in the
// sizes' block, a font in the fonts' (html, before the palettes); a variable VS Code gives no webview fails, so a colour
// can't go missing again
test("every var(--vscode-*) the pages use is in theme.css, wherever VS Code gives it a value", { skip: missing ?? false }, () => {
  const used = usedVariables();
  assert.ok(used.size > 100, `${used.size} variables`);
  const css = fs.readFileSync(THEME_CSS, "utf8");
  const fonts = /^html \{([^}]*)\}/m.exec(css)![1];
  const sized = new Map(vscodeSizeIds().map((id) => [id.replace(/\./g, "-"), id]));
  const block = sizeBlock();
  const lacking: string[] = [];
  for (const [name, file] of used) {
    if (new RegExp(`^\\s*--vscode-${name}:`, "m").test(fonts)) continue;
    const size = sized.get(name);
    if (size) {
      if (!block.has(`--vscode-${name}`) && !KEYS.every((key) => palette(key).some((c) => c.variable === `--vscode-${name}`))) lacking.push(`${name} (${file}): a size of VS Code's`);
      continue;
    }
    const id = name.replace("-", ".");
    let colours: (string | undefined)[];
    try {
      colours = KEYS.map((key) => vscodeColor(key, id)?.css);
    } catch {
      lacking.push(`${name} (${file}): no colour, size or font VS Code gives its webviews`);
      continue;
    }
    KEYS.forEach((key, i) => {
      const shown = palette(key).find((c) => c.variable === `--vscode-${name}`);
      if (colours[i] && !shown) lacking.push(`${key}: no ${id} (${file})`);
      if (!colours[i] && shown) lacking.push(`${key}: ${id}, which VS Code leaves unset there`);
    });
  }
  assert.deepEqual(lacking, [], "add each to one palette and run node esbuild.mjs --themes in app/");
});

// A registered default can name a Color constant of VS Code's code (diffEditor.insertedLineBackground's and
// removedLineBackground's: X=new Color(new RGBA(155,185,85,.2))): it reads as that colour, and its note says it
test("a default that names a Color constant reads as that colour: VS Code's diff editor's line backgrounds", { skip: missing ?? false }, () => {
  const js = fs.readFileSync(path.join(VSCODE_APP!, "out", "vs", "workbench", "workbench.desktop.main.js"), "utf8");
  const escape = (t: string) => t.replace(/[$.]/g, "\\$&");
  for (const [id, rgba] of [["diffEditor.insertedLineBackground", [155, 185, 85, 0.2]], ["diffEditor.removedLineBackground", [255, 0, 0, 0.2]]] as const) {
    const named = new RegExp(`[\\w$]+=[\\w$]+\\("${escape(id)}",\\{dark:([\\w$]+),light:\\1,hcDark:null,hcLight:null\\}`).exec(js);
    assert.ok(named, `${id}: its default names one constant for dark and light`);
    assert.match(js, new RegExp(`(?<![\\w$.])${escape(named[1])}=new [\\w$]+\\(new [\\w$]+\\(${rgba.slice(0, 3).join(",")},${String(rgba[3]).replace(/^0/, "")}\\)\\)`));
    const css = `rgba(${rgba.join(", ")})`;
    for (const key of ["dark", "light", "dark-plus", "light-2026"] as const) assert.deepEqual(vscodeColor(key, id), { css, from: `registry: ${css}` }, `${key} ${id}`);
    assert.equal(vscodeColor("hc-black", id), undefined, "null in high contrast: unset");
  }
});

// VS Code's sizes (webviews get them all: getSizes(), each "--vscode-" + its id with its dots dashes), as the size
// registry resolves them (su(8,"px"): 8px; a reference: the size it names), in one block for every theme; the context
// menu's rounding (styles.css: cornerRadius-large, -medium) among them
test("theme.css has VS Code's sizes, as its webviews get them", { skip: missing ?? false }, () => {
  const block = sizeBlock();
  const ids = vscodeSizeIds();
  assert.ok(ids.length >= 40, `${ids.length} sizes`);
  for (const id of ids) {
    const each = KEYS.map((key) => vscodeSize(key, id));
    assert.ok(each.every((v) => v?.css === each[0]?.css), `${id}: the same in every theme (else in each palette)`);
    assert.deepEqual(block.get(`--vscode-${id.replace(/\./g, "-")}`), each[0] && { value: each[0].css, note: each[0].from }, id);
  }
  assert.deepEqual(block.get("--vscode-cornerRadius-large"), { value: "8px", note: "registry: 8px" });
  assert.deepEqual(block.get("--vscode-cornerRadius-medium"), { value: "6px", note: "registry: 6px" });
  assert.deepEqual(block.get("--vscode-panels-cornerRadius"), { value: "8px", note: "registry: cornerRadius.large" }, "a reference");
  assert.equal(block.size, ids.length, "nothing else");
  const styles = fs.readFileSync(path.join(THEME_CSS, "..", "styles.css"), "utf8");
  assert.match(styles, /border-radius: var\(--vscode-cornerRadius-large, 6px\)/, "the context menu's");
});

test("the palettes are as the generator writes them", { skip: missing ?? false }, () => {
  const css = fs.readFileSync(THEME_CSS, "utf8");
  assert.ok(css.includes(`/* palettes: written by app/build/themes.ts from VS Code ${vscodeVersion()}: don't edit by hand */`), `VS Code ${vscodeVersion()}'s`);
  assert.ok(css.includes("/* end of palettes */"));
  const written = writePalettes(css, vscodeVersion());
  if (written !== css) {
    const [a, b] = [css.split("\n"), written.split("\n")];
    const at = a.findIndex((line, i) => line !== b[i]);
    assert.fail(`theme.css differs from the generator's at line ${at + 1}: "${a[at]}", the generator's "${b[at]}" (node esbuild.mjs --themes in app/)`);
  }
});

// A chat's colours (core/src/shared/model.ts colorVar: VS Code's terminal colours, which its sessions' group colours
// are) in every palette, as VS Code gives them in that theme: registered from a table of the terminal's ANSI colours,
// each with its default for each type of theme, in a loop (vs/workbench/contrib/terminal/common/terminalColorRegistry),
// unless the theme sets its own; so a chat's stripe, dot and tile frame follow the theme the app follows
test("theme.css has VS Code's eight terminal colours a chat can have, in every palette, as VS Code gives them", { skip: missing ?? false }, () => {
  for (const key of KEYS) {
    const colours = new Map(palette(key).map((c) => [c.variable, c]));
    for (const color of CHAT_COLORS) {
      const variable = /^var\((--vscode-[\w-]+)\)$/.exec(colorVar(color))![1];
      const shown = colours.get(variable);
      assert.ok(shown, `${key}: no ${variable} in theme.css`);
      const vscode = vscodeColor(key, idOf(variable))!;
      assert.equal(shown.value, vscode.css, `${key} ${variable}`);
      assert.equal(shown.note, vscode.from === THEME_FILES[key] ? "" : vscode.from, `${key} ${variable}`);
    }
  }
  // (the Modern themes' are the registry's own defaults: neither sets one, nor what it includes)
  for (const key of ["dark", "light"] as const) {
    assert.match(vscodeColor(key, "terminal.ansiRed")!.from, /^registry: "#[0-9A-Fa-f]{6}"$/, key);
  }
});

// The sash between the dashboard and the chat area (Task 19b; Task 20's between tiles too) is painted as VS Code paints
// its sashes, hovered and while dragged, in sash.hoverBorder: VS Code has no other sash colour (no sashActiveBorder)
test("theme.css has VS Code's sash.hoverBorder, in every palette", { skip: missing ?? false }, () => {
  for (const key of KEYS) {
    const shown = palette(key).find((c) => c.variable === "--vscode-sash-hoverBorder");
    const vscode = vscodeColor(key, "sash.hoverBorder");
    assert.ok(shown || !vscode, `${key}: no --vscode-sash-hoverBorder in theme.css`);
    if (shown) assert.equal(shown.value, vscode!.css, key);
  }
  const workbench = fs.readFileSync(path.join(VSCODE_APP!, "out", "vs", "workbench", "workbench.desktop.main.css"), "utf8");
  assert.ok(workbench.includes(".monaco-sash.hover:before,.monaco-sash.active:before{background:var(--vscode-sash-hoverBorder)}"), "VS Code's own rule");
  assert.doesNotMatch(workbench, /sashActive/);
  const styles = fs.readFileSync(path.join(THEME_CSS, "..", "styles.css"), "utf8");
  assert.match(styles, /\.sash\.hover::before,\s*\.sash\.active::before\s*\{\s*background(?:-color)?: var\(--vscode-sash-hoverBorder\);/, "the pages' sash, the same way");
});

// The chat area's tiles (Task 19c) are drawn as VS Code's editor groups: between two, the border VS Code draws between
// its groups (editorGroup.border), and each tile's frame on its group header's ground (editorGroupHeader.tabsBackground);
// the Modern themes' own
test("theme.css has VS Code's editorGroup.border and editorGroupHeader.tabsBackground, in every palette", { skip: missing ?? false }, () => {
  for (const key of KEYS) {
    for (const id of ["editorGroup.border", "editorGroupHeader.tabsBackground"]) {
      const variable = `--vscode-${id.replace(".", "-")}`;
      const shown = palette(key).find((c) => c.variable === variable);
      const vscode = vscodeColor(key, id);
      assert.ok(shown || !vscode, `${key}: no ${variable} in theme.css`);
      if (shown) assert.equal(shown.value, vscode!.css, `${key} ${id}`);
      if (key === "dark" || key === "light") assert.equal(vscode!.from, THEME_FILES[key], `${key} ${id}: the Modern theme's own`);
    }
  }
  const styles = fs.readFileSync(path.join(THEME_CSS, "..", "styles.css"), "utf8");
  assert.match(styles, /\.area-tile\.after-left \{\s*border-left: 1px solid var\(--vscode-editorGroup-border/, "between two tiles");
  // (a tile's frame is VS Code's connected title since Task 21: its strip's colour, the group header's as its default)
  assert.match(styles, /\.area-frame \{[^}]*background: var\(--vscode-editorGroupHeader-connectedTabsBackground, var\(--vscode-editorGroupHeader-tabsBackground/, "under a tile's frame");
});

// A tile's frame (Task 21) is VS Code's editor group title as its modern UI draws it with connected tabs (its default):
// the strip in editorGroupHeader.connectedTabsBackground (registered with the group header's tabsBackground as its
// default; both Modern themes set it), the tab's name in modernEditorTab.activeForeground in every group (registered
// as modernTab.activeForeground; VS Code 1.147's modern UI draws an unfocused group's active tab in the active one's),
// a checked title action on actionBar.toggledBackground (the Modern themes' dark_vs.json and light_vs.json set it); the
// tab on the editor's ground
test("theme.css has the colours of VS Code's connected editor title, light and dark", { skip: missing ?? false }, () => {
  const want = {
    dark: { "editorGroupHeader.connectedTabsBackground": "dark_modern.json", "modernEditorTab.activeForeground": "registry: modernTab.activeForeground",
            "actionBar.toggledBackground": "dark_vs.json" },
    light: { "editorGroupHeader.connectedTabsBackground": "light_modern.json", "modernEditorTab.activeForeground": "registry: modernTab.activeForeground",
             "actionBar.toggledBackground": "light_vs.json" },
  };
  for (const kind of ["dark", "light"] as const) {
    for (const [id, from] of Object.entries(want[kind])) {
      const variable = `--vscode-${id.replace(/\./g, "-")}`;
      const shown = palette(kind).find((c) => c.variable === variable);
      assert.ok(shown, `${kind}: no ${variable} in theme.css`);
      const vscode = vscodeColor(kind, id)!;
      assert.equal(vscode.from, from, `${kind} ${id}: as VS Code ${vscodeVersion()} has it`);
      assert.equal(shown.value, vscode.css, `${kind} ${id}`);
      assert.equal(shown.note, from === THEME_FILES[kind] ? "" : from, `${kind} ${id}`);
    }
  }
  // VS Code's own: the strip's colour (registered with the group header's as its default) is its modern UI's connected
  // tab strip; its editor title's toolbar highlights a checked action in actionBar.toggledBackground
  const workbench = fs.readFileSync(path.join(VSCODE_APP!, "out", "vs", "workbench", "workbench.desktop.main.js"), "utf8");
  const header = /(\w+)=\w+\("editorGroupHeader\.tabsBackground",/.exec(workbench)?.[1];
  assert.ok(header && new RegExp(`\\w+=\\w+\\("editorGroupHeader\\.connectedTabsBackground",${header},`).test(workbench), "connectedTabsBackground's default");
  assert.match(workbench, /"workbench\.experimental\.modernUI":\{type:"boolean",default:!0/, "the modern UI on by default");
  assert.match(workbench, /"workbench\.experimental\.modernUIEditorTabStyle":\{type:"string",enum:\["connected","pill"\],[^}]*default:"connected"/, "connected tabs by default");
  const css = fs.readFileSync(path.join(VSCODE_APP!, "out", "vs", "workbench", "workbench.desktop.main.css"), "utf8");
  assert.ok(css.includes(".monaco-action-bar .actions-container.highlight-toggled .action-label.checked{background:var(--vscode-actionBar-toggledBackground)!important}"), "a checked action");
  assert.ok(css.includes(".modern-ui-tabs.monaco-workbench .part.editor>.content .editor-group-container>.title.tabs{cursor:default;--editor-group-tab-height: 24px !important}"), "the tab's 24 px");
  assert.ok(css.includes("--modern-ui-editor-tab-active-foreground: var(--vscode-modernEditorTab-activeForeground)")
    && css.includes("--modern-ui-editor-tab-unfocused-active-foreground: var(--modern-ui-editor-tab-active-foreground)"), "the tab's name: one colour in every group");
  const styles = fs.readFileSync(path.join(THEME_CSS, "..", "styles.css"), "utf8");
  assert.match(styles, /\.area-frame \{[^}]*height: 32px;[^}]*background: var\(--vscode-editorGroupHeader-connectedTabsBackground/, "the frame: its strip");
  assert.match(styles, /\.area-frame-tab \{[^}]*background: var\(--vscode-editor-background[^}]*color: var\(--vscode-modernEditorTab-activeForeground/, "its tab");
  assert.doesNotMatch(styles, /\.area-tile\.active \.area-frame-tab \{/, "the same in the active tile");
  assert.match(styles, /\.area-frame-actions \.icon-btn\.checked,[^{]*\{\s*background: var\(--vscode-actionBar-toggledBackground/, "a checked button");
});

// The chat area's drop overlay (Task 20) is VS Code's editor drop overlay: its indicator painted in
// editorGroup.dropBackground (VS Code's EditorDropTarget sets its background from that colour), as VS Code registers it
// for both Modern themes (neither sets it): dark #53595D at 0.5, light #2677CB at 0.18
test("theme.css has VS Code's editorGroup.dropBackground, light and dark", { skip: missing ?? false }, () => {
  const want = { dark: ["rgba(83, 89, 93, 0.5)", 'registry: transparent("#53595D", 0.5)'], light: ["rgba(38, 119, 203, 0.18)", 'registry: transparent("#2677CB", 0.18)'] };
  for (const kind of ["dark", "light"] as const) {
    const shown = palette(kind).find((c) => c.variable === "--vscode-editorGroup-dropBackground");
    assert.ok(shown, `${kind}: no --vscode-editorGroup-dropBackground in theme.css`);
    const vscode = vscodeColor(kind, "editorGroup.dropBackground")!;
    assert.deepEqual([vscode.css, vscode.from], want[kind], `${kind}: as VS Code ${vscodeVersion()} registers it`);
    assert.deepEqual([shown.value, shown.note], want[kind], kind);
  }
  // VS Code's own: the overlay's indicator, its background that colour
  const workbench = fs.readFileSync(path.join(VSCODE_APP!, "out", "vs", "workbench", "workbench.desktop.main.js"), "utf8");
  const id = /(\w+)=\w+\("editorGroup\.dropBackground",/.exec(workbench)?.[1];
  assert.ok(id, "editorGroup.dropBackground registered");
  assert.ok(workbench.includes(`.style.backgroundColor=this.getColor(${id})`), "the drop overlay painted in it");
  const css = fs.readFileSync(path.join(VSCODE_APP!, "out", "vs", "workbench", "workbench.desktop.main.css"), "utf8");
  assert.ok(css.includes("#monaco-workbench-editor-drop-overlay>.editor-group-overlay-indicator{position:absolute;"), "its indicator");
  const styles = fs.readFileSync(path.join(THEME_CSS, "..", "styles.css"), "utf8");
  assert.match(styles, /\.area-drop \{[^}]*pointer-events: none;[^}]*background-color: var\(--vscode-editorGroup-dropBackground\);/, "the area's overlay, the same way");
});

// The themes followTheme.ts knows are VS Code's own ten (extensions/theme-defaults/package.json, its labels in
// package.nls.json): each id as workbench.colorTheme names it, its label, its type (uiTheme), its file; and the pairs,
// as VS Code ships them: each label with its Dark and Light swapped, of the other type
test("followTheme's themes are VS Code's own ten: their ids, labels, types, files and pairs", { skip: missing ?? false }, () => {
  const themes = vscodeThemes();
  assert.deepEqual(themes.map((t) => t.id).sort(), Object.keys(BUILT_IN_THEMES).sort());
  const kinds: Record<string, string> = { vs: "light", "vs-dark": "dark", "hc-black": "hc-dark", "hc-light": "hc-light" };
  for (const t of themes) {
    assert.equal(themeLabel(t.id), t.label, t.id);
    assert.equal(themeKind(t.id), kinds[t.uiTheme], t.id);
    assert.equal(THEME_FILES[BUILT_IN_THEMES[t.id]], t.file, t.id);
  }
  const swapped = (label: string) => label.replace(/Dark|Light/g, (w) => (w === "Dark" ? "Light" : "Dark"));
  const dark = (uiTheme: string) => uiTheme === "vs-dark" || uiTheme === "hc-black";
  for (const t of themes) {
    const partners = themes.filter((o) => o.label === swapped(t.label) && dark(o.uiTheme) !== dark(t.uiTheme));
    assert.deepEqual(partners.map((p) => p.id), [THEME_PARTNERS[t.id]], `${t.label}'s partner`);
  }
});

// The settings' defaults as VS Code registers them (on the desktop: workbench.colorTheme's depends on isWeb, false
// there), the renames of old ids (its migration beside COLOR_THEME_DARK), and the order of the choice (its theme
// service's getPreferredColorScheme and getColorThemeSettingId); the desktop's high contrast as VS Code's main process
// reads it on Linux (getColorScheme: high contrast is dark)
test("followTheme's defaults, renames and order are VS Code's", { skip: missing ?? false }, () => {
  const js = fs.readFileSync(path.join(VSCODE_APP!, "out", "vs", "workbench", "workbench.desktop.main.js"), "utf8");
  const ids = /\(([\w$]+)=>\(\1\.COLOR_THEME_DARK="([^"]+)",\1\.COLOR_THEME_LIGHT="([^"]+)",\1\.COLOR_THEME_HC_DARK="([^"]+)",\1\.COLOR_THEME_HC_LIGHT="([^"]+)",/.exec(js);
  assert.ok(ids, "COLOR_THEME_DARK and the rest");
  const constant: Record<string, string> = { COLOR_THEME_DARK: ids[2], COLOR_THEME_LIGHT: ids[3], COLOR_THEME_HC_DARK: ids[4], COLOR_THEME_HC_LIGHT: ids[5] };
  const escape = (s: string) => s.replace(/[$.]/g, "\\$&");
  // (isWeb: the flag set only where there's a navigator and no Node, in the platform's module)
  const web = /[,; ]([\w$]+)=([\w$]+),[\w$]+=\2&&typeof [\w$]+\.importScripts=="function"/.exec(js);
  assert.ok(web, "isWeb");
  const registered = (key: string): unknown => {
    const name = new RegExp(`"${escape(key)}":([\\w$]+)[,}]`).exec(js)?.[1];
    assert.ok(name, `${key}'s registration`);
    const at = new RegExp(`(?<![\\w$])${escape(name)}=\\{type:"(?:string|boolean)",[^]*?default:`).exec(js);
    assert.ok(at, `${key}'s default`);
    const text = /^[^,}]+/.exec(js.slice(at.index + at[0].length))![0];
    if (text === "!0" || text === "!1") return text === "!0";
    const plain = /^[\w$]+\.(COLOR_THEME_\w+)$/.exec(text);
    if (plain) return constant[plain[1]];
    const onWeb = new RegExp(`^${escape(web[1])}\\?[\\w$]+\\.(COLOR_THEME_\\w+):[\\w$]+\\.(COLOR_THEME_\\w+)$`).exec(text);
    if (onWeb) return constant[onWeb[2]]; // (the desktop's)
    throw new Error(`${key}: a default this can't read: ${text}`);
  };
  assert.deepEqual(Object.fromEntries(Object.keys(SETTING_DEFAULTS).map((key) => [key, registered(key)])), SETTING_DEFAULTS);
  // the renames
  const migrate = /function [\w$]+\([\w$]+\)\{switch\([\w$]+\)\{(case"Default Dark Modern":[^}]*)\}return [\w$]+\}/.exec(js);
  assert.ok(migrate, "the renames of old ids");
  const renames: Record<string, string> = {};
  for (const run of migrate[1].matchAll(/((?:case"[^"]+":)+)return ?([^;}]+)/g)) {
    const to = /^"([^"]+)"$/.exec(run[2])?.[1] ?? constant[/\.(COLOR_THEME_\w+)$/.exec(run[2])![1]];
    for (const from of run[1].matchAll(/case"([^"]+)":/g)) renames[from[1]] = to;
  }
  assert.deepEqual(renames, THEME_RENAMES);
  // the order: high contrast (window.autoDetectHighContrast and the desktop's), then auto detect, else workbench.colorTheme
  assert.ok(js.includes('getPreferredColorScheme(){if(this.configurationService.getValue("window.autoDetectHighContrast")&&this.hostColorService.highContrast)'
    + 'return this.hostColorService.dark?"hcDark":"hcLight";if(this.isDetectingColorScheme())return this.hostColorService.dark?"dark":"light"}'), "getPreferredColorScheme");
  assert.ok(js.includes('isDetectingColorScheme(){return this.configurationService.getValue("window.autoDetectColorScheme")}'));
  assert.match(js, /getColorThemeSettingId\(\)\{let ([\w$]+)=this\.getPreferredColorScheme\(\);return \1\?[\w$]+\[\1\]:"workbench\.colorTheme"\}/);
  assert.ok(js.includes('={dark:"workbench.preferredDarkColorTheme",light:"workbench.preferredLightColorTheme",hcDark:"workbench.preferredHighContrastColorTheme",'
    + 'hcLight:"workbench.preferredHighContrastLightColorTheme"}'));
  assert.ok(js.includes("get colorTheme(){return this.configurationService.getValue(this.getColorThemeSettingId())}"));
  // the desktop, on Linux: high contrast is a dark one
  const main = fs.readFileSync(path.join(VSCODE_APP!, "out", "mainImpl.js"), "utf8");
  const scheme = /else if\(([\w$]+)&&([\w$]+)\.nativeTheme\.shouldUseHighContrastColors\)return\{dark:!0,highContrast:!0\};return\{dark:\2\.nativeTheme\.shouldUseDarkColors,highContrast:!1\}\}/.exec(main);
  assert.ok(scheme, "getColorScheme");
  const flag = new RegExp(`[,;]${escape(scheme[1])}=([\\w$]+)[,;]`).exec(main)?.[1];
  assert.ok(flag && new RegExp(`(?<![\\w$])${escape(flag)}=[\\w$]+\\.platform==="linux"`).test(main), "that branch is Linux's");
});

// What a page's preload gives its body for a theme's kind: VS Code's webview's (src/vs/workbench/contrib/webview/
// browser/pre/index.html applyStyles: the class for the theme's type, and vscode-high-contrast too for a light
// high-contrast theme; the workbench's fromTheme names them)
test("the preload's body classes are VS Code's webview's for each kind", { skip: missing ?? false }, () => {
  const js = fs.readFileSync(path.join(VSCODE_APP!, "out", "vs", "workbench", "workbench.desktop.main.js"), "utf8");
  const from = /function [\w$]+\([\w$]+\)\{switch\([\w$]+\.type\)\{case"light":return"([\w-]+)";case"dark":return"([\w-]+)";case"hcDark":return"([\w-]+)";case"hcLight":return"([\w-]+)"\}\}/.exec(js);
  assert.ok(from, "fromTheme");
  const html = fs.readFileSync(path.join(VSCODE_APP!, "out", "vs", "workbench", "contrib", "webview", "browser", "pre", "index.html"), "utf8");
  assert.match(html, /body\.classList\.add\(initData\.activeTheme\);\s*if \(initData\.activeTheme === 'vscode-high-contrast-light'\) \{\s*\/\/ backwards compatibility\s*body\.classList\.add\('vscode-high-contrast'\);/);
  assert.match(html, /body\.dataset\.vscodeThemeKind = initData\.activeTheme;/);
  const vscode = (cls: string) => (cls === "vscode-high-contrast-light" ? [cls, "vscode-high-contrast"] : [cls]);
  assert.deepEqual(themeClasses("light"), vscode(from[1]));
  assert.deepEqual(themeClasses("dark"), vscode(from[2]));
  assert.deepEqual(themeClasses("hc-dark"), vscode(from[3]));
  assert.deepEqual(themeClasses("hc-light"), vscode(from[4]));
});
