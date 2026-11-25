// The colours VS Code gives its webviews (--vscode-<id>) for each of its own ten colour themes, read from an installed VS
// Code (read only): the theme's own (its JSON, after the files it includes), else the default VS Code registered for
// the colour for the theme's type (registerColor in its workbench code; the type the theme's uiTheme in
// extensions/theme-defaults/package.json), resolved as VS Code resolves it (colorRegistry.ts resolveColorValue: a
// colour's id, a hex, a Color, transparent / oneOf / ifDefinedThenElse and the rest), and written as VS Code writes it
// (Color.toString: #rrggbb when opaque, else rgba(r, g, b, a) with a to two places). The palettes' generator
// (themes.ts) writes theme.css with it, and theme.test.ts holds theme.css to it. The workbench code is minified: a
// colour's registration is found, as it's asked for, by its shape (X=<registerColor>("id",default,…)), and a construct
// this doesn't know is an error, never a guess. VS Code is looked for where its packages put it (INSTALLS).

import * as fs from "node:fs";
import * as path from "node:path";
import type { ThemeKey } from "../../core/src/shared/theme";

// Where VS Code's packages put its resources/app: Microsoft's rpm and deb, Arch's, the snap, the system's flatpak
export const INSTALLS = [
  "/usr/share/code/resources/app",
  "/opt/visual-studio-code/resources/app",
  "/snap/code/current/usr/share/code/resources/app",
  "/var/lib/flatpak/app/com.visualstudio.code/current/active/files/extra/vscode/resources/app",
];

// Each palette's theme file (extensions/theme-defaults/themes/), by its key in theme.css (core/src/shared/theme.ts;
// followTheme.ts BUILT_IN_THEMES has each one's id: theme.test.ts checks both against VS Code's package.json)
export const THEME_FILES: Readonly<Record<ThemeKey, string>> = {
  "dark-2026": "2026-dark.json", "light-2026": "2026-light.json", "dark-plus": "dark_plus.json", "light-plus": "light_plus.json",
  dark: "dark_modern.json", light: "light_modern.json", "dark-vs": "dark_vs.json", "light-vs": "light_vs.json",
  "hc-black": "hc_black.json", "hc-light": "hc_light.json",
};

const packageIn = (app: string) => path.join(app, "extensions", "theme-defaults");
const themesIn = (app: string) => path.join(packageIn(app), "themes");
const workbenchIn = (app: string) => path.join(app, "out", "vs", "workbench", "workbench.desktop.main.js");
const complete = (app: string) => [...Object.values(THEME_FILES).map((file) => path.join(themesIn(app), file)), path.join(packageIn(app), "package.json"), workbenchIn(app)]
  .every((file) => fs.existsSync(file));

// The VS Code installed here (its resources/app), or undefined
export const VSCODE_APP: string | undefined = INSTALLS.find(complete);
const app = (): string => {
  if (!VSCODE_APP) throw new Error(vscodeMissing()!);
  return VSCODE_APP;
};

// Why VS Code's colours can't be read here, or null
export function vscodeMissing(): string | null {
  return VSCODE_APP ? null : `VS Code isn't installed here (none in ${INSTALLS.join(", ")})`;
}

export function vscodeVersion(): string {
  return (JSON.parse(fs.readFileSync(path.join(app(), "package.json"), "utf8")) as { version: string }).version;
}

// VS Code's own colour themes (extensions/theme-defaults/package.json contributes.themes), each with its label as VS
// Code shows it (package.nls.json), its uiTheme and its file
export interface VsCodeTheme { id: string; label: string; uiTheme: string; file: string }

export function vscodeThemes(): VsCodeTheme[] {
  const read = (name: string) => JSON.parse(fs.readFileSync(path.join(packageIn(app()), name), "utf8")) as unknown;
  const pkg = read("package.json") as { contributes: { themes: { id: string; label: string; uiTheme: string; path: string }[] } };
  const nls = read("package.nls.json") as Record<string, string>;
  return pkg.contributes.themes.map((t) => ({
    id: t.id, label: /^%(.*)%$/.test(t.label) ? nls[t.label.slice(1, -1)] : t.label, uiTheme: t.uiTheme, file: path.basename(t.path),
  }));
}

// The type of theme a palette is, as the registry's defaults are picked by it (ColorThemeData.type: its uiTheme)
type ThemeType = "light" | "dark" | "hcDark" | "hcLight";
const types = new Map<ThemeKey, ThemeType>();
function typeOf(key: ThemeKey): ThemeType {
  if (!types.has(key)) {
    const theme = vscodeThemes().find((t) => t.file === THEME_FILES[key]);
    const type = ({ vs: "light", "vs-dark": "dark", "hc-black": "hcDark", "hc-light": "hcLight" } as Record<string, ThemeType>)[theme?.uiTheme ?? ""];
    if (!type) throw new Error(`${THEME_FILES[key]}: no theme of VS Code's has it, or its uiTheme isn't one this knows`);
    types.set(key, type);
  }
  return types.get(key)!;
}

// ---------------------------------------------------------------- colours, as VS Code's Color, RGBA and HSLA

// A colour: its RGBA, and its HSLA where it was made from one (VS Code's Color keeps the HSLA it was made with, and a
// darken or lighten after takes that one, not one worked out again from the RGBA)
interface Rgba { r: number; g: number; b: number; a: number; hsla?: Hsla }
interface Hsla { h: number; s: number; l: number; a: number }
const roundTo = (n: number, places: number) => Math.round(n * 10 ** places) / 10 ** places; // (VS Code's roundFloat)
const round3 = (n: number) => roundTo(n, 3);
const rgba = (r: number, g: number, b: number, a = 1): Rgba => ({
  r: Math.min(255, Math.max(0, r)) | 0, g: Math.min(255, Math.max(0, g)) | 0, b: Math.min(255, Math.max(0, b)) | 0,
  a: round3(Math.max(Math.min(1, a), 0)),
});
const hsla = (h: number, s: number, l: number, a: number): Hsla => ({
  h: Math.max(Math.min(360, h), 0) | 0, s: round3(Math.max(Math.min(1, s), 0)), l: round3(Math.max(Math.min(1, l), 0)), a: round3(Math.max(Math.min(1, a), 0)),
});

// HSLA.fromRGBA
function hslaOf(c: Rgba): Hsla {
  if (c.hsla) return c.hsla;
  const [r, g, b] = [c.r / 255, c.g / 255, c.b / 255];
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (min + max) / 2;
  const chroma = max - min;
  let h = 0;
  let s = 0;
  if (chroma > 0) {
    s = Math.min(l <= 0.5 ? chroma / (2 * l) : chroma / (2 - 2 * l), 1);
    switch (max) {
      case r: h = (g - b) / chroma + (g < b ? 6 : 0); break;
      case g: h = (b - r) / chroma + 2; break;
      case b: h = (r - g) / chroma + 4; break;
    }
    h = Math.round(h * 60);
  }
  return hsla(h, s, l, c.a);
}

// A colour made from an HSLA (HSLA.toRGBA, the HSLA kept)
function fromHsla(c: Hsla): Rgba {
  const hue2rgb = (p: number, q: number, t: number) => {
    if (t < 0) t += 1;
    if (t > 1) t -= 1;
    return t < 1 / 6 ? p + (q - p) * 6 * t : t < 1 / 2 ? q : t < 2 / 3 ? p + (q - p) * (2 / 3 - t) * 6 : p;
  };
  const h = c.h / 360;
  let [r, g, b] = [c.l, c.l, c.l];
  if (c.s !== 0) {
    const q = c.l < 0.5 ? c.l * (1 + c.s) : c.l + c.s - c.l * c.s;
    const p = 2 * c.l - q;
    [r, g, b] = [hue2rgb(p, q, h + 1 / 3), hue2rgb(p, q, h), hue2rgb(p, q, h - 1 / 3)];
  }
  return { ...rgba(Math.round(r * 255), Math.round(g * 255), Math.round(b * 255), c.a), hsla: c };
}

// Color's lighten, darken, transparent, mix, makeOpaque, getRelativeLuminance, getLighterColor and getDarkerColor
const lighten = (c: Rgba, factor: number) => {
  const x = hslaOf(c);
  return fromHsla(hsla(x.h, x.s, x.l + x.l * factor, x.a));
};
const darken = (c: Rgba, factor: number) => {
  const x = hslaOf(c);
  return fromHsla(hsla(x.h, x.s, x.l - x.l * factor, x.a));
};
const transparent = (c: Rgba, factor: number) => rgba(c.r, c.g, c.b, c.a * factor);
const mix = (c: Rgba, other: Rgba, factor = 0.5) => {
  const f = Math.min(Math.max(factor, 0), 1);
  return rgba(c.r + (other.r - c.r) * f, c.g + (other.g - c.g) * f, c.b + (other.b - c.b) * f, c.a + (other.a - c.a) * f);
};
const makeOpaque = (c: Rgba, under: Rgba) =>
  c.a === 1 || under.a !== 1 ? c : rgba(under.r - c.a * (under.r - c.r), under.g - c.a * (under.g - c.g), under.b - c.a * (under.b - c.b), 1);
const luminance = (c: Rgba) => {
  const one = (v: number) => {
    const x = v / 255;
    return x <= 0.03928 ? x / 12.92 : Math.pow((x + 0.055) / 1.055, 2.4);
  };
  return roundTo(0.2126 * one(c.r) + 0.7152 * one(c.g) + 0.0722 * one(c.b), 4);
};
const lighterColor = (c: Rgba, than: Rgba, factor: number) => {
  if (luminance(c) > luminance(than)) return c;
  const [l1, l2] = [luminance(c), luminance(than)];
  return lighten(c, ((factor || 0.5) * (l2 - l1)) / l2);
};
const darkerColor = (c: Rgba, than: Rgba, factor: number) => {
  if (luminance(c) < luminance(than)) return c;
  const [l1, l2] = [luminance(c), luminance(than)];
  return darken(c, ((factor || 0.5) * (l1 - l2)) / l1);
};

// Color.Format.CSS.parseHex (#rgb, #rgba, #rrggbb, #rrggbbaa; anything else: red, as Color.fromHex)
function fromHex(hex: string): Rgba {
  const h = hex.slice(1);
  const n = (i: number, len: number) => parseInt(len === 1 ? h[i] + h[i] : h.slice(i, i + 2), 16);
  if (/^[0-9a-f]{6}$/i.test(h)) return rgba(n(0, 2), n(2, 2), n(4, 2));
  if (/^[0-9a-f]{8}$/i.test(h)) return rgba(n(0, 2), n(2, 2), n(4, 2), n(6, 2) / 255);
  if (/^[0-9a-f]{3}$/i.test(h)) return rgba(n(0, 1), n(1, 1), n(2, 1));
  if (/^[0-9a-f]{4}$/i.test(h)) return rgba(n(0, 1), n(1, 1), n(2, 1), n(3, 1) / 255);
  return rgba(255, 0, 0);
}

// Color.toString (Color.Format.CSS.format)
export function cssColor(c: Rgba): string {
  const two = (v: number) => v.toString(16).padStart(2, "0");
  return c.a === 1 ? `#${two(c.r)}${two(c.g)}${two(c.b)}` : `rgba(${c.r}, ${c.g}, ${c.b}, ${+c.a.toFixed(2)})`;
}

// ---------------------------------------------------------------- the theme files

function readJson(file: string): { include?: string; colors?: Record<string, string> } {
  const text = fs.readFileSync(path.join(themesIn(app()), file), "utf8").replace(/^\s*\/\/.*$/gm, "").replace(/,(\s*[}\]])/g, "$1");
  return JSON.parse(text) as { include?: string; colors?: Record<string, string> };
}

// A theme's own colours, by id, with the file that sets each (the including file's over the included one's)
export function themeColors(file: string): Map<string, { hex: string; file: string }> {
  const json = readJson(file);
  const colors = json.include ? themeColors(path.basename(json.include)) : new Map<string, { hex: string; file: string }>();
  for (const [id, hex] of Object.entries(json.colors ?? {})) colors.set(id, { hex, file });
  return colors;
}

// ---------------------------------------------------------------- the registry, from the workbench code

type Node =
  | { k: "null" } | { k: "num"; v: number } | { k: "str"; v: string } | { k: "id"; v: string }
  | { k: "obj"; v: Record<string, Node> } | { k: "member"; of: Node; name: string }
  | { k: "call"; fn: Node; args: Node[] } | { k: "new"; fn: Node; args: Node[] };

// A small reader for the expressions the registrations' defaults are written in
function parse(text: string): Node {
  let i = 0;
  const ws = () => {
    while (/\s/.test(text[i] ?? "")) i++;
  };
  const eat = (s: string) => {
    ws();
    if (!text.startsWith(s, i)) throw new Error(`expected ${s} at ${i} in ${text}`);
    i += s.length;
  };
  const name = () => {
    ws();
    const m = /^[A-Za-z_$][\w$]*/.exec(text.slice(i));
    if (!m) throw new Error(`a name expected at ${i} in ${text}`);
    i += m[0].length;
    return m[0];
  };
  const args = (): Node[] => {
    eat("(");
    const out: Node[] = [];
    ws();
    while (text[i] !== ")") {
      out.push(expr());
      ws();
      if (text[i] === ",") i++;
      ws();
    }
    i++;
    return out;
  };
  const primary = (): Node => {
    ws();
    const c = text[i];
    if (c === '"' || c === "'") {
      const end = text.indexOf(c, i + 1);
      const v = text.slice(i + 1, end);
      i = end + 1;
      return { k: "str", v };
    }
    if (/[\d.]/.test(c)) {
      const m = /^(\d*\.?\d+(e-?\d+)?)/.exec(text.slice(i))!;
      i += m[0].length;
      return { k: "num", v: Number(m[0]) };
    }
    if (c === "{") {
      i++;
      const v: Record<string, Node> = {};
      ws();
      while (text[i] !== "}") {
        const key = name();
        eat(":");
        v[key] = expr();
        ws();
        if (text[i] === ",") i++;
        ws();
      }
      i++;
      return { k: "obj", v };
    }
    const word = name();
    if (word === "null") return { k: "null" };
    if (word === "new") {
      const fn = { k: "id", v: name() } as Node;
      return { k: "new", fn, args: args() };
    }
    return { k: "id", v: word };
  };
  const expr = (): Node => {
    let node = primary();
    for (;;) {
      ws();
      if (text[i] === ".") {
        i++;
        node = { k: "member", of: node, name: name() };
      } else if (text[i] === "(") node = { k: "call", fn: node, args: args() };
      else return node;
    }
  };
  const node = expr();
  ws();
  if (i !== text.length) throw new Error(`more after ${text.slice(0, i)}: ${text.slice(i)}`);
  return node;
}

// The text of the expression that starts at i, up to its top-level comma
function expressionAt(js: string, i: number): string {
  let depth = 0;
  let quote = "";
  for (let j = i; j < js.length; j++) {
    const ch = js[j];
    if (quote) {
      if (ch === "\\") j++;
      else if (ch === quote) quote = "";
    } else if (ch === '"' || ch === "'" || ch === "`") quote = ch;
    else if ("([{".includes(ch)) depth++;
    else if (")]}".includes(ch)) {
      if (depth === 0) return js.slice(i, j);
      depth--;
    } else if (ch === "," && depth === 0) return js.slice(i, j);
  }
  throw new Error("an expression with no end");
}

// The workbench code, and what's read of it, as it's asked for: each colour's default (by id), each name of a
// registration (-> its colour's id; "" where the name is used twice), the transforms' makers (transparent(), oneOf()…)
interface Registry {
  js: string;
  reg: string; // (registerColor's name in the code)
  color: string; // (Color's)
  rgbaClass: string; // (RGBA's)
  defaults: Map<string, Node | null>;
  ids: Map<string, string | null>;
  helpers: Map<string, { op: number; params: string[]; rest: boolean; fields: [string, string][] } | null>;
}

let registry: Registry | undefined;
const escape = (s: string) => s.replace(/[$.]/g, "\\$&");

function readRegistry(): Registry {
  if (registry) return registry;
  const js = fs.readFileSync(workbenchIn(app()), "utf8");
  const reg = /function (\w+)\(\w+,\w+,\w+,\w+,\w+\)\{return \w+\.registerColor\(/.exec(js)?.[1];
  // (Color: the name most used as X.fromHex("#…"); RGBA: the one Color's constants are made of)
  const uses = new Map<string, number>();
  for (const m of js.matchAll(/(?<![\w$.])([\w$]+)\.fromHex\("#/g)) uses.set(m[1], (uses.get(m[1]) ?? 0) + 1);
  const color = [...uses].sort((x, y) => y[1] - x[1])[0]?.[0];
  const consts = /static\{this\.white=new \w+\(new (\w+)\(255,255,255,1\)\)\}/.exec(js);
  if (!reg || !consts || !color) throw new Error("no registerColor or no Color in VS Code's workbench code");
  registry = { js, reg, color, rgbaClass: consts[1], defaults: new Map(), ids: new Map(), helpers: new Map() };
  return registry;
}

// A colour's registered default (undefined: VS Code registers no such colour): its own registration's, else a
// table's that registers each of its colours in a loop (tableDefaults)
function defaultOf(id: string): Node | undefined {
  const r = readRegistry();
  if (!r.defaults.has(id)) {
    const m = new RegExp(`(?<![\\w$.])[\\w$]+=${escape(r.reg)}\\("${escape(id)}",`).exec(r.js);
    r.defaults.set(id, m ? parse(expressionAt(r.js, m.index + m[0].length)) : tableDefaults().get(id) ?? null);
  }
  return r.defaults.get(id) ?? undefined;
}

// The colours registered from a table, by id: X={"id":{index:N,defaults:{light:…,dark:…}},…} registered in a loop,
// for(let s in X){let o=X[s],…=<registerColor>(s,o.defaults,…)} (the terminal's ANSI colours:
// vs/workbench/contrib/terminal/common/terminalColorRegistry); a table no such loop registers is left out
let tables: Map<string, Node> | undefined;
function tableDefaults(): Map<string, Node> {
  if (tables) return tables;
  const r = readRegistry();
  tables = new Map();
  const entry = String.raw`"[\w.-]+":\{index:\d+,defaults:\{[^{}]*\}\}`;
  for (const t of r.js.matchAll(new RegExp(String.raw`(?<![\w$.])([\w$]+)=\{(${entry}(?:,${entry})*)\}`, "g"))) {
    const name = escape(t[1]);
    if (!new RegExp(String.raw`for\(let (\w+) in ${name}\)\{let (\w+)=${name}\[\1\][^}]*?${escape(r.reg)}\(\1,\2\.defaults[,)]`).test(r.js)) continue;
    for (const e of t[2].matchAll(/"([\w.-]+)":\{index:\d+,defaults:(\{[^{}]*\})\}/g)) tables.set(e[1], parse(e[2]));
  }
  return tables;
}

// The colour a registration's name in the code stands for ("" where two registrations have it)
function idOf(name: string): string | undefined {
  const r = readRegistry();
  if (!r.ids.has(name)) {
    const ids = new Set([...r.js.matchAll(new RegExp(`(?<![\\w$.])${escape(name)}=${escape(r.reg)}\\("([\\w.-]+)",`, "g"))].map((m) => m[1]));
    r.ids.set(name, ids.size === 1 ? [...ids][0] : ids.size ? "" : null);
  }
  return r.ids.get(name) ?? undefined;
}

// A Color constant's value, by its name in the code (GGe=new Color(new RGBA(155,185,85,.2)): diffEditor's line
// backgrounds' defaults name one), or undefined ("" where the name is bound to one twice)
const constants = new Map<string, Node | "" | null>();
function constantOf(name: string): Node | "" | undefined {
  const r = readRegistry();
  if (!constants.has(name)) {
    const at = [...r.js.matchAll(new RegExp(`(?<![\\w$.])${escape(name)}=(?=new ${escape(r.color)}\\(new ${escape(r.rgbaClass)}\\()`, "g"))];
    const values = new Set(at.map((m) => expressionAt(r.js, m.index + m[0].length)));
    constants.set(name, values.size === 1 ? parse([...values][0]) : values.size ? "" : null);
  }
  return constants.get(name) ?? undefined;
}

// A transform's maker (function x(a,b){return{op:2,value:a,factor:b}}, function y(...a){return{op:4,values:a}}), or
// undefined
function helperOf(name: string) {
  const r = readRegistry();
  if (!r.helpers.has(name)) {
    const m = new RegExp(`function ${escape(name)}\\(([^)]*)\\)\\{return\\{op:(\\d+),([^}]*)\\}\\}`).exec(r.js);
    r.helpers.set(name, m ? {
      op: Number(m[2]), params: m[1].replace("...", "").split(",").filter(Boolean), rest: m[1].startsWith("..."),
      fields: m[3].split(",").map((f) => f.split(":") as [string, string]),
    } : null);
  }
  return r.helpers.get(name) ?? undefined;
}

// ---------------------------------------------------------------- resolving, as VS Code does

type Value = Rgba | { op: number; [field: string]: unknown } | string | null | undefined;

export interface Resolved { css: string; from: string } // from: the theme file that sets it, or "registry: <its default>"

// The colour the webviews get for id in a theme, by its palette's key (undefined: none, as VS Code leaves the variable
// out)
export function vscodeColor(key: ThemeKey, id: string): Resolved | undefined {
  const own = themeColors(THEME_FILES[key]).get(id);
  if (own) return { css: cssColor(fromHex(own.hex)), from: own.file };
  const node = defaultOf(id);
  if (!node) throw new Error(`${id} isn't a colour VS Code registers`);
  const c = resolveColor(key, valueOf(key, node));
  return c ? { css: cssColor(c), from: `registry: ${describe(key, node)}` } : undefined;
}

// Whether a registration's default is one for each type of theme (colorRegistry's isColorDefaults: an object with light
// and dark), which a theme's type picks from (one it has no entry for: unset)
const perType = (node: Node): node is { k: "obj"; v: Record<string, Node> } => node.k === "obj" && "light" in node.v && "dark" in node.v;

// A registration's default for a theme, as a value (resolveDefaultColor: the {light, dark, hcDark, hcLight} object
// picked by the theme's type)
function valueOf(key: ThemeKey, node: Node): Value {
  if (perType(node)) {
    const picked = node.v[typeOf(key)];
    return picked ? evaluate(picked) : null;
  }
  return evaluate(node);
}

function evaluate(node: Node): Value {
  const reg = readRegistry();
  switch (node.k) {
    case "null":
      return null;
    case "str":
      return node.v; // (a hex, or a colour's id)
    case "id": {
      const id = idOf(node.v);
      if (id) return id;
      const constant = id === undefined ? constantOf(node.v) : undefined; // (no registration of that name: a Color constant)
      if (constant) return evaluate(constant);
      throw new Error(`${node.v}: no colour or Color constant of that name in VS Code's code${id === "" || constant === "" ? " (used twice)" : ""}`);
    }
    case "member":
      if (node.of.k === "id" && node.of.v === reg.color) {
        const known: Record<string, Rgba> = { white: rgba(255, 255, 255), black: rgba(0, 0, 0), transparent: rgba(0, 0, 0, 0) };
        if (node.name in known) return known[node.name];
      }
      break;
    case "new":
      if (node.fn.k === "id" && node.fn.v === reg.color && node.args.length === 1) return evaluate(node.args[0]);
      if (node.fn.k === "id" && node.fn.v === reg.rgbaClass) {
        const [r, g, b, a] = node.args.map((n) => (n.k === "num" ? n.v : NaN));
        return rgba(r, g, b, a ?? 1);
      }
      break;
    case "call": {
      const fn = node.fn;
      if (fn.k === "member" && fn.of.k === "id" && fn.of.v === reg.color && fn.name === "fromHex") return fromHex((node.args[0] as { v: string }).v);
      if (fn.k === "member" && fn.name === "transparent" && node.args[0]?.k === "num") {
        const c = evaluate(fn.of) as Rgba;
        return rgba(c.r, c.g, c.b, c.a * node.args[0].v);
      }
      const helper = fn.k === "id" ? helperOf(fn.v) : undefined;
      if (helper) {
        const args = node.args.map((a) => (a.k === "num" ? a.v : evaluate(a)));
        const bound: Record<string, unknown> = {};
        helper.params.forEach((p, n) => (bound[p] = helper.rest ? args.slice(n) : args[n]));
        return { op: helper.op, ...Object.fromEntries(helper.fields.map(([field, p]) => [field, bound[p]])) };
      }
      break;
    }
  }
  throw new Error(`a default this can't read: ${JSON.stringify(node)}`);
}

// resolveColorValue: a hex, a colour's id (the theme's, else its default), a Color, or a transform
function resolveColor(key: ThemeKey, value: Value): Rgba | undefined {
  if (value === null || value === undefined) return undefined;
  if (typeof value === "string") return value.startsWith("#") ? fromHex(value) : getColor(key, value);
  if ("r" in value) return value as Rgba;
  const t = value as { op: number; [field: string]: unknown };
  switch (t.op) {
    case 0: { // darken
      const c = resolveColor(key, t.value as Value);
      return c && darken(c, t.factor as number);
    }
    case 1: { // lighten
      const c = resolveColor(key, t.value as Value);
      return c && lighten(c, t.factor as number);
    }
    case 2: { // transparent
      const c = resolveColor(key, t.value as Value);
      return c && transparent(c, t.factor as number);
    }
    case 3: { // opaque: made opaque over its background, where there's one
      const under = resolveColor(key, t.background as Value);
      const c = resolveColor(key, t.value as Value);
      return under ? c && makeOpaque(c, under) : c;
    }
    case 4: // oneOf
      for (const v of t.values as Value[]) {
        const c = resolveColor(key, v);
        if (c) return c;
      }
      return undefined;
    case 5: { // lessProminent
      const c = resolveColor(key, t.value as Value);
      if (!c) return undefined;
      const under = resolveColor(key, t.background as Value);
      const [factor, transparency] = [t.factor as number, t.transparency as number];
      if (!under) return transparent(c, factor * transparency);
      return transparent(luminance(c) < luminance(under) ? lighterColor(c, under, factor) : darkerColor(c, under, factor), transparency);
    }
    case 6: // ifDefinedThenElse: whether the theme itself sets it
      return resolveColor(key, (themeColors(THEME_FILES[key]).has(t.if as string) ? t.then : t.else) as Value);
    case 7: { // mix
      const none = rgba(0, 0, 0, 0);
      return mix(resolveColor(key, t.color as Value) ?? none, resolveColor(key, t.with as Value) ?? none, t.ratio as number);
    }
    case 8: { // opacity: the colour with that alpha
      const c = resolveColor(key, t.value as Value);
      return c && rgba(c.r, c.g, c.b, t.opacity as number);
    }
    default:
      throw new Error(`a colour transform this doesn't do: op ${t.op}`);
  }
}

// ColorTheme.getColor: the theme's own, else the registered default for its type
function getColor(key: ThemeKey, id: string): Rgba | undefined {
  const own = themeColors(THEME_FILES[key]).get(id);
  if (own) return fromHex(own.hex);
  const node = defaultOf(id);
  return node ? resolveColor(key, valueOf(key, node)) : undefined;
}

// A default as colorRegistry.ts writes it: ids for the code's names, transparent() and oneOf() for its makers
function describe(key: ThemeKey, node: Node): string {
  const reg = readRegistry();
  const names: Record<number, string> = { 0: "darken", 1: "lighten", 2: "transparent", 3: "opaque", 4: "oneOf", 5: "lessProminent", 6: "ifDefinedThenElse", 7: "mix", 8: "opacity" };
  const say = (n: Node): string => {
    switch (n.k) {
      case "null": return "null";
      case "num": return String(n.v);
      case "str": return `"${n.v}"`;
      case "id": {
        const constant = idOf(n.v) === undefined ? constantOf(n.v) : undefined;
        return idOf(n.v) || (constant ? say(constant) : n.v);
      }
      case "obj": return "{" + Object.entries(n.v).map(([k, v]) => `${k}: ${say(v)}`).join(", ") + "}";
      case "member": return `${n.of.k === "id" && n.of.v === reg.color ? "Color" : say(n.of)}.${n.name}`;
      case "new": return n.fn.k === "id" && n.fn.v === reg.rgbaClass ? `rgba(${n.args.map(say).join(", ")})` : say(n.args[0]);
      case "call": {
        const fn = n.fn;
        if (fn.k === "member" && fn.name === "fromHex") return say(n.args[0]);
        if (fn.k === "member" && fn.name === "transparent") return `transparent(${say(fn.of)}, ${n.args.map(say).join(", ")})`;
        const helper = fn.k === "id" ? helperOf(fn.v) : undefined;
        return `${helper ? names[helper.op] ?? `op${helper.op}` : say(fn)}(${n.args.map(say).join(", ")})`;
      }
    }
  };
  return perType(node) ? say(node.v[typeOf(key)] ?? { k: "null" }) : say(node);
}

// ---------------------------------------------------------------- sizes, from the workbench code

// VS Code's sizes, as its webviews get them (webviewThemeDataProvider: getSizes(), each "--vscode-" + its id with every
// dot a dash, X0t: its value and its unit, none for a unit ""): registered by registerSize (Oc("cornerRadius.large",
// su(8,"px"),…)), a default for each type of theme (su gives the same to all four), or another size's id (a
// reference: panels.cornerRadius is cornerRadius.large), resolved as the size registry's resolveSize does. A size's
// customization (workbench.sizeCustomizations) isn't followed, as workbench.colorCustomizations isn't.
export interface SizeResolved { css: string; from: string } // from: "registry: <its default>"

interface Sizes { reg: string; maker: string; value: string; names: Map<string, string>; ids: string[] }
let sizes: Sizes | undefined;

function readSizes(): Sizes {
  if (sizes) return sizes;
  const { js } = readRegistry();
  const reg = /function ([\w$]+)\([\w$]+,[\w$]+,[\w$]+,[\w$]+,[\w$]+\)\{return [\w$]+\.registerSize\(/.exec(js)?.[1];
  const maker = /function ([\w$]+)\(([\w$]+),([\w$]+)="px"\)\{let ([\w$]+)=[\w$]+\(\2,\3\);return\{light:\4,dark:\4,hcDark:\4,hcLight:\4\}\}/.exec(js)?.[1];
  const value = /function ([\w$]+)\(([\w$]+),([\w$]+)="px"\)\{return\{value:\2,unit:\3\}\}/.exec(js)?.[1];
  if (!reg || !maker || !value) throw new Error("no registerSize, or no size maker, in VS Code's workbench code");
  const names = new Map<string, string>();
  const ids: string[] = [];
  for (const m of js.matchAll(new RegExp(`(?<![\\w$.])([\\w$]+)=${escape(reg)}\\("([\\w.-]+)",`, "g"))) {
    if (names.has(m[1]) && names.get(m[1]) !== m[2]) names.set(m[1], ""); // (a name used twice: no reference by it)
    else names.set(m[1], m[2]);
    if (!ids.includes(m[2])) ids.push(m[2]);
  }
  sizes = { reg, maker, value, names, ids };
  return sizes;
}

// The sizes VS Code registers, by id, in the order its code registers them
export function vscodeSizeIds(): string[] {
  return [...readSizes().ids];
}

// A size's registered default, as the code writes it (read once)
const sizeDefaults = new Map<string, Node>();
function sizeDefault(id: string): Node {
  if (!sizeDefaults.has(id)) {
    const { js } = readRegistry();
    const m = new RegExp(`(?<![\\w$.])[\\w$]+=${escape(readSizes().reg)}\\("${escape(id)}",`).exec(js);
    if (!m) throw new Error(`${id} isn't a size VS Code registers`);
    sizeDefaults.set(id, parse(expressionAt(js, m.index + m[0].length)));
  }
  return sizeDefaults.get(id)!;
}

// A number constant of the code, by its name (Ius=4: agents.layout.floatingPanelGap's), read once
const numbers = new Map<string, number | undefined>();
function numberOf(name: string): number | undefined {
  if (!numbers.has(name)) {
    const found = new RegExp(`(?<![\\w$.])${escape(name)}=(\\d+(?:\\.\\d+)?)[,;]`).exec(readRegistry().js)?.[1];
    numbers.set(name, found === undefined ? undefined : Number(found));
  }
  return numbers.get(name);
}

// A size for a theme, by its palette's key (undefined: VS Code gives none)
export function vscodeSize(key: ThemeKey, id: string, seen: string[] = []): SizeResolved | undefined {
  if (seen.includes(id)) throw new Error(`a size that refers to itself: ${[...seen, id].join(" -> ")}`);
  const s = readSizes();
  const node = sizeDefault(id);
  const number = (n: Node): number => {
    const v = n.k === "num" ? n.v : n.k === "id" ? numberOf(n.v) : undefined;
    if (v === undefined) throw new Error(`${id}: a size's value this can't read: ${JSON.stringify(n)}`);
    return v;
  };
  const made = (n: Node): { value: number; unit: string } | undefined => {
    if (n.k === "null") return undefined;
    if (n.k === "call" && n.fn.k === "id" && (n.fn.v === s.maker || n.fn.v === s.value)) {
      const unit = n.args[1] ? n.args[1] : { k: "str", v: "px" } as Node;
      if (unit.k !== "str") throw new Error(`${id}: a size's unit this can't read: ${JSON.stringify(unit)}`);
      return { value: number(n.args[0]), unit: unit.v };
    }
    throw new Error(`${id}: a size's default this can't read: ${JSON.stringify(n)}`);
  };
  const say = (n: Node): string => {
    const v = made(n);
    return v ? `${v.value}${v.unit}` : "null";
  };
  // (a reference: another size's id, by its registration's name or as a string)
  const ref = node.k === "str" ? node.v : node.k === "id" ? s.names.get(node.v) : undefined;
  if (ref !== undefined) {
    if (!ref) throw new Error(`${id}: ${JSON.stringify(node)} names no one size`);
    const to = vscodeSize(key, ref, [...seen, id]);
    return to && { css: to.css, from: `registry: ${ref}` };
  }
  if (node.k === "obj" && "light" in node.v && "dark" in node.v) {
    const picked = node.v[typeOf(key)];
    const v = picked && made(picked);
    return v && { css: v.unit === "" ? `${v.value}` : `${v.value}${v.unit}`, from: `registry: ${say(picked)}` };
  }
  const v = made(node); // (su: the same for every type)
  return v && { css: v.unit === "" ? `${v.value}` : `${v.value}${v.unit}`, from: `registry: ${v.unit === "" ? `${v.value}` : `${v.value}${v.unit}`}` };
}
