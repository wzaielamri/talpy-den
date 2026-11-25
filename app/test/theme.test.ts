// theme.css's palettes are what VS Code gives its webviews for Dark Modern and Light Modern: each colour VS Code's
// (support/vscodeTheme.ts: the theme's own, after the files it includes, else the default VS Code registers for it,
// written as Color.toString writes it), read from an installed VS Code, and each line's note says where it comes from
// (none: the Modern theme file itself). Skipped where VS Code isn't installed.

import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as path from "node:path";
import { test } from "node:test";
import { colorVar } from "../../core/src/shared/model";
import { CHAT_COLORS } from "../../core/src/shared/types";
import { THEME_FILES, type ThemeKind, VSCODE_APP, vscodeColor, vscodeMissing, vscodeVersion } from "./support/vscodeTheme";

const THEME_CSS = path.join(__dirname, "..", "..", "..", "vscode", "webview", "theme.css"); // (app/out/test: the repository's)
const missing = vscodeMissing();

// A palette's colours, each with its note (on its line, or on the line before it), in order
function palette(kind: ThemeKind): { variable: string; value: string; note: string }[] {
  const css = fs.readFileSync(THEME_CSS, "utf8");
  const body = new RegExp(`\\nhtml\\[data-theme="${kind}"\\] \\{([^}]*)\\}`).exec(css)?.[1];
  assert.ok(body, `no ${kind} palette in theme.css`);
  const out: { variable: string; value: string; note: string }[] = [];
  let above = "";
  for (const line of body.split("\n")) {
    const own = /^\s*\/\* ((?:registry|dark_|light_)[^*]*?) \*\/\s*$/.exec(line);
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

for (const kind of ["dark", "light"] as const) {
  test(`theme.css's ${kind} palette is VS Code's ${THEME_FILES[kind]}, each colour where its note says`, { skip: missing ?? false }, () => {
    const colours = palette(kind);
    assert.ok(colours.length > 90, `${colours.length} colours`);
    const wrong: string[] = [];
    for (const { variable, value, note } of colours) {
      const id = variable.slice("--vscode-".length).replace(/-/g, ".");
      const vscode = vscodeColor(kind, id);
      if (!vscode) {
        wrong.push(`${variable}: VS Code sets none`);
        continue;
      }
      const from = vscode.from === THEME_FILES[kind] ? "" : vscode.from;
      if (value !== vscode.css) wrong.push(`${variable}: ${value}, VS Code's ${vscode.css} (${vscode.from})`);
      if (note !== from) wrong.push(`${variable}: noted "${note}", from "${from || THEME_FILES[kind]}"`);
    }
    assert.deepEqual(wrong, [], `VS Code ${vscodeVersion()}`);
  });
}

// A chat's colours (core/src/shared/model.ts colorVar: VS Code's terminal colours, which its sessions' group colours
// are) in both palettes, as VS Code registers them: a table of the terminal's ANSI colours, each registered with its
// light and dark default in a loop (vs/workbench/contrib/terminal/common/terminalColorRegistry), which neither Modern
// theme, nor what it includes, sets
test("theme.css has VS Code's eight terminal colours a chat can have, light and dark, as VS Code registers them", { skip: missing ?? false }, () => {
  for (const kind of ["dark", "light"] as const) {
    const colours = new Map(palette(kind).map((c) => [c.variable, c]));
    for (const color of CHAT_COLORS) {
      const variable = /^var\((--vscode-[\w-]+)\)$/.exec(colorVar(color))![1];
      const shown = colours.get(variable);
      assert.ok(shown, `${kind}: no ${variable} in theme.css`);
      const vscode = vscodeColor(kind, variable.slice("--vscode-".length).replace(/-/g, "."))!;
      assert.equal(shown.value, vscode.css, `${kind} ${variable}`);
      assert.match(vscode.from, /^registry: "#[0-9A-Fa-f]{6}"$/, `${kind} ${variable}: the registry's own default`);
      assert.equal(shown.note, vscode.from, `${kind} ${variable}`);
    }
  }
});

// The sash between the dashboard and the chat area (Task 19b; Task 20's between tiles too) is painted as VS Code paints
// its sashes, hovered and while dragged, in sash.hoverBorder: VS Code has no other sash colour (no sashActiveBorder),
// and registers it as focusBorder, which neither Modern theme sets apart
test("theme.css has VS Code's sash.hoverBorder, light and dark", { skip: missing ?? false }, () => {
  for (const kind of ["dark", "light"] as const) {
    const shown = palette(kind).find((c) => c.variable === "--vscode-sash-hoverBorder");
    assert.ok(shown, `${kind}: no --vscode-sash-hoverBorder in theme.css`);
    const vscode = vscodeColor(kind, "sash.hoverBorder")!;
    assert.equal(shown.value, vscode.css, kind);
    assert.equal(shown.note, vscode.from === THEME_FILES[kind] ? "" : vscode.from, kind);
  }
  const workbench = fs.readFileSync(path.join(VSCODE_APP!, "out", "vs", "workbench", "workbench.desktop.main.css"), "utf8");
  assert.ok(workbench.includes(".monaco-sash.hover:before,.monaco-sash.active:before{background:var(--vscode-sash-hoverBorder)}"), "VS Code's own rule");
  assert.doesNotMatch(workbench, /sashActive/);
  const styles = fs.readFileSync(path.join(THEME_CSS, "..", "styles.css"), "utf8");
  assert.match(styles, /\.sash\.hover::before,\s*\.sash\.active::before\s*\{\s*background(?:-color)?: var\(--vscode-sash-hoverBorder\);/, "the pages' sash, the same way");
});

// The chat area's tiles (Task 19c) are drawn as VS Code's editor groups: between two, the border VS Code draws between
// its groups (editorGroup.border), and each tile's frame on its group header's ground (editorGroupHeader.tabsBackground),
// both the Modern themes' own
test("theme.css has VS Code's editorGroup.border and editorGroupHeader.tabsBackground, light and dark", { skip: missing ?? false }, () => {
  for (const kind of ["dark", "light"] as const) {
    for (const id of ["editorGroup.border", "editorGroupHeader.tabsBackground"]) {
      const variable = `--vscode-${id.replace(/\./g, "-")}`;
      const shown = palette(kind).find((c) => c.variable === variable);
      assert.ok(shown, `${kind}: no ${variable} in theme.css`);
      const vscode = vscodeColor(kind, id)!;
      assert.equal(vscode.from, THEME_FILES[kind], `${kind} ${id}: the Modern theme's own`);
      assert.equal(shown.value, vscode.css, `${kind} ${id}`);
      assert.equal(shown.note, "", `${kind} ${id}`);
    }
  }
  const styles = fs.readFileSync(path.join(THEME_CSS, "..", "styles.css"), "utf8");
  assert.match(styles, /\.area-tile\.after-left \{\s*border-left: 1px solid var\(--vscode-editorGroup-border/, "between two tiles");
  // (a tile's frame is VS Code's connected title since Task 21: its strip's colour, the group header's as its default)
  assert.match(styles, /\.area-frame \{[^}]*background: var\(--vscode-editorGroupHeader-connectedTabsBackground, var\(--vscode-editorGroupHeader-tabsBackground/, "under a tile's frame");
});

// A tile's frame (Task 21) is VS Code's editor group title as its modern UI draws it with connected tabs (its default):
// the strip in editorGroupHeader.connectedTabsBackground (registered with the group header's tabsBackground as its
// default; both Modern themes set it), the tab's name in tab.activeForeground in the active group and
// tab.unfocusedActiveForeground in the others (registered as the first at 0.5 and 0.7), a checked title action on
// actionBar.toggledBackground (the Modern themes' dark_vs.json and light_vs.json set it); the tab on the editor's ground
test("theme.css has the colours of VS Code's connected editor title, light and dark", { skip: missing ?? false }, () => {
  const want = {
    dark: { "editorGroupHeader.connectedTabsBackground": "dark_modern.json", "tab.activeForeground": "dark_modern.json",
            "tab.unfocusedActiveForeground": "registry: transparent(tab.activeForeground, 0.5)", "actionBar.toggledBackground": "dark_vs.json" },
    light: { "editorGroupHeader.connectedTabsBackground": "light_modern.json", "tab.activeForeground": "light_modern.json",
             "tab.unfocusedActiveForeground": "registry: transparent(tab.activeForeground, 0.7)", "actionBar.toggledBackground": "light_vs.json" },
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
  const styles = fs.readFileSync(path.join(THEME_CSS, "..", "styles.css"), "utf8");
  assert.match(styles, /\.area-frame \{[^}]*height: 32px;[^}]*background: var\(--vscode-editorGroupHeader-connectedTabsBackground/, "the frame: its strip");
  assert.match(styles, /\.area-frame-tab \{[^}]*background: var\(--vscode-editor-background[^}]*color: var\(--vscode-tab-unfocusedActiveForeground/, "its tab");
  assert.match(styles, /\.area-tile\.active \.area-frame-tab \{\s*color: var\(--vscode-tab-activeForeground/, "in the active tile");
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
