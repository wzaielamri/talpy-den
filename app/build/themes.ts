// theme.css's palettes (vscode/webview/theme.css), one for each of VS Code's own ten colour themes (Task 23: the app's
// colours follow your VS Code theme), written from an installed VS Code: `node esbuild.mjs --themes` in app/ bundles
// this with vscodeTheme.ts and runs it on theme.css. Run it again after a VS Code update (theme.test.ts fails then,
// naming each colour that differs), and after adding a colour's id to a palette.
//
// - The ids: one list, the ids theme.css's palettes use (paletteIds: every --vscode-* variable in any palette between the
//   markers, in their order, each under the comment of its group, a line "/* (…) */" above it). An id added by hand to
//   one palette (Dark Modern's, say) is thus written in all ten by the next run; theme.test.ts fails until it is.
// - The values: each theme's value for each id, as VS Code gives its webviews (vscodeTheme.ts vscodeColor: the theme's
//   own, after the files it includes, else VS Code's registered default for the theme's type), each line noting where
//   it comes from: nothing for the theme's own file; the file it includes that sets it; or "registry:" and the default
//   VS Code registers for it. A note that would take the line past 120 characters goes on the line above it.
// - An id VS Code leaves unset in a theme (a registered default of null for its type: in a high-contrast theme, say) is
//   left out of that palette, as VS Code leaves its variable out of its webviews.
// - VS Code's sizes (vscodeTheme.ts vscodeSize: every size it registers, as its webviews get them all, each noting its
//   registered default): in one block for every theme after the palettes (html { … }), each that's the same in all
//   ten; one that differs by theme in each palette instead (none does in VS Code 1.147).
// - No colour or size is written by hand: everything between the markers is this file's, the rest of theme.css as it
//   was.
// The palettes come in PALETTE_KEYS' order: Dark Modern's and Light Modern's first, where they were before Task 23.

import * as fs from "node:fs";
import { BUILT_IN_THEMES } from "../../core/src/app/followTheme";
import type { ThemeKey } from "../../core/src/shared/theme";
import { THEME_FILES, vscodeColor, vscodeMissing, vscodeSize, vscodeSizeIds, vscodeVersion } from "./vscodeTheme";

export const PALETTE_KEYS: readonly ThemeKey[] = ["dark", "light", "dark-2026", "light-2026", "dark-plus", "light-plus", "dark-vs", "light-vs", "hc-black", "hc-light"];

const START = /\/\* palettes: written by app\/build\/themes\.ts from VS Code [^ ]+: don't edit by hand \*\//;
const END = "/* end of palettes */";
const WIDTH = 120; // (theme.css's lines, as the rest of the file has them)

const start = (version: string) => `/* palettes: written by app/build/themes.ts from VS Code ${version}: don't edit by hand */`;

// Where the palettes are in css: from the start marker to the end of the end marker
function region(css: string): { from: number; to: number } {
  const begun = START.exec(css);
  const ended = css.indexOf(END);
  if (!begun || ended < begun.index) throw new Error("theme.css has no palettes' markers (/* palettes: written by app/build/themes.ts … */ … /* end of palettes */)");
  return { from: begun.index, to: ended + END.length };
}

// Each palette's body, by its key, in the order they're written
function palettes(css: string): { key: string; body: string }[] {
  const { from, to } = region(css);
  return [...css.slice(from, to).matchAll(/^html\[data-theme="([\w-]+)"\] \{\n([^}]*)^\}/gm)].map((m) => ({ key: m[1], body: m[2] }));
}

// What a palette's body says, in order: its colours' ids, and its groups' comments (a comment on a line of its own that
// starts with "(": as written, its lines after the first as indented); a colour's note (after it on its line, or on
// the line above it) is the generator's own, so it isn't read
type Item = { id: string } | { group: string };
function items(body: string): Item[] {
  const out: Item[] = [];
  for (const m of body.matchAll(/^( *)(\/\*[^]*?\*\/)[ \t]*$|^ *--vscode-([\w-]+(?:\.[\w-]+)*)\s*:[^;]*;/gm)) {
    if (m[3] !== undefined) out.push({ id: m[3].replace("-", ".") }); // (VS Code's variable: "vscode-" + id.replace(".", "-"))
    else if (m[2].startsWith("/* (")) out.push({ group: m[2] });
  }
  return out;
}

// The ids every palette has (but where VS Code leaves one unset), with the comment of the group each is in: the ids
// theme.css's palettes use, the first palette's order, an id one of them alone has in its place among its neighbours
function entries(css: string): { id: string; group: string | undefined }[] {
  const out: { id: string; group: string | undefined }[] = [];
  for (const { body } of palettes(css)) {
    let group: string | undefined;
    let after = -1; // (where this palette's last id is in out)
    for (const item of items(body)) {
      if ("group" in item) {
        group = item.group;
        continue;
      }
      const at = out.findIndex((e) => e.id === item.id);
      if (at >= 0) after = at;
      else out.splice(++after, 0, { id: item.id, group });
    }
  }
  return out;
}

// The generator's ids, in order
export function paletteIds(css: string): string[] {
  return entries(css).map((e) => e.id);
}

// A variable's line, its note after it, or on the line above where it would take the line past WIDTH
function line(variable: string, css: string, note: string): string[] {
  const own = `  ${variable}: ${css};`;
  if (!note) return [own];
  return `${own} /* ${note} */`.length <= WIDTH ? [`${own} /* ${note} */`] : [`  /* ${note} */`, own];
}

// VS Code's sizes: those the same in every theme, and each theme's own (its variable's line, by key)
const SIZES_GROUP = "/* (VS Code's sizes, which its webviews get in every theme: its size registry's, registerSize) */";
function sizes(): { shared: string[]; own: Map<ThemeKey, string[]> } {
  const shared: string[] = [];
  const own = new Map<ThemeKey, string[]>(PALETTE_KEYS.map((key) => [key, []]));
  for (const id of vscodeSizeIds()) {
    const variable = `--vscode-${id.replace(/\./g, "-")}`;
    const each = PALETTE_KEYS.map((key) => vscodeSize(key, id));
    if (each.every((v) => v?.css === each[0]?.css && v?.from === each[0]?.from)) {
      if (each[0]) shared.push(...line(variable, each[0].css, each[0].from));
    } else {
      PALETTE_KEYS.forEach((key, i) => {
        const v = each[i];
        if (v) own.get(key)!.push(...line(variable, v.css, v.from));
      });
    }
  }
  return { shared, own };
}

// One theme's palette (its own sizes last, where it has some)
function palette(key: ThemeKey, list: { id: string; group: string | undefined }[], ownSizes: string[]): string {
  const lines = [`html[data-theme="${key}"] {`];
  let group: string | undefined;
  for (const { id, group: under } of list) {
    const colour = vscodeColor(key, id);
    if (!colour) continue;
    if (under !== group && under) lines.push(`  ${under}`);
    group = under;
    lines.push(...line(`--vscode-${id.replace(".", "-")}`, colour.css, colour.from === THEME_FILES[key] ? "" : colour.from));
  }
  if (ownSizes.length) lines.push("  /* (VS Code's sizes that differ by theme) */", ...ownSizes);
  lines.push("}");
  return lines.join("\n");
}

// theme.css with its palettes written from VS Code (version: the installed one's, named in the start marker)
export function writePalettes(css: string, version: string): string {
  const missing = vscodeMissing();
  if (missing) throw new Error(missing);
  if ([...PALETTE_KEYS].sort().join() !== Object.values(BUILT_IN_THEMES).sort().join()) throw new Error("PALETTE_KEYS aren't followTheme.ts's BUILT_IN_THEMES");
  const { from, to } = region(css);
  const list = entries(css);
  if (!list.length) throw new Error("theme.css's palettes have no colour: no ids to write");
  const { shared, own } = sizes();
  const sizeBlock = shared.length ? [`${SIZES_GROUP}\nhtml {\n${shared.join("\n")}\n}`] : [];
  return css.slice(0, from) + [start(version), ...PALETTE_KEYS.map((key) => palette(key, list, own.get(key)!)), ...sizeBlock, END].join("\n\n") + css.slice(to);
}

// theme.css (file) with its palettes written from the VS Code installed here (esbuild.mjs --themes runs it)
export function writeThemeCss(file: string): void {
  const css = fs.readFileSync(file, "utf8");
  const written = writePalettes(css, vscodeVersion());
  if (written !== css) fs.writeFileSync(file, written);
  console.log(`${file}: ${PALETTE_KEYS.length} palettes of ${paletteIds(written).length} colours, from VS Code ${vscodeVersion()}${written === css ? " (as they were)" : ""}`);
}
