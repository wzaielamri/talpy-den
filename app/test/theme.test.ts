// theme.css's palettes are what VS Code gives its webviews for Dark Modern and Light Modern: each colour VS Code's
// (support/vscodeTheme.ts: the theme's own, after the files it includes, else the default VS Code registers for it,
// written as Color.toString writes it), read from an installed VS Code, and each line's note says where it comes from
// (none: the Modern theme file itself). Skipped where VS Code isn't installed.

import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as path from "node:path";
import { test } from "node:test";
import { THEME_FILES, type ThemeKind, vscodeColor, vscodeMissing, vscodeVersion } from "./support/vscodeTheme";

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
