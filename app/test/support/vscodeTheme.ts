// The colours VS Code gives its webviews (--vscode-<id>) for a theme, read from an installed VS Code (read only): the
// theme's own (its JSON, after the files it includes), else the default VS Code registered for the colour
// (registerColor in its workbench code), resolved as VS Code resolves it (colorRegistry.ts resolveColorValue: a
// colour's id, a hex, a Color, transparent / oneOf / ifDefinedThenElse and the rest), and written as VS Code writes it
// (Color.toString: #rrggbb when opaque, else rgba(r, g, b, a) with a to two places). theme.test.ts holds theme.css to
// it. The workbench code is minified: a colour's registration is found, as it's asked for, by its shape
// (X=<registerColor>("id",default,…)), and a construct this doesn't know is an error, never a guess. VS Code is looked
// for where its packages put it (INSTALLS).

import * as fs from "node:fs";
import * as path from "node:path";

// Where VS Code's packages put its resources/app: Microsoft's rpm and deb, Arch's, the snap, the system's flatpak
export const INSTALLS = [
  "/usr/share/code/resources/app",
  "/opt/visual-studio-code/resources/app",
  "/snap/code/current/usr/share/code/resources/app",
  "/var/lib/flatpak/app/com.visualstudio.code/current/active/files/extra/vscode/resources/app",
];

export const THEME_FILES = { dark: "dark_modern.json", light: "light_modern.json" } as const;
export type ThemeKind = keyof typeof THEME_FILES;

const themesIn = (app: string) => path.join(app, "extensions", "theme-defaults", "themes");
const workbenchIn = (app: string) => path.join(app, "out", "vs", "workbench", "workbench.desktop.main.js");
const complete = (app: string) => [path.join(themesIn(app), THEME_FILES.dark), path.join(themesIn(app), THEME_FILES.light), workbenchIn(app)]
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

// ---------------------------------------------------------------- colours, as VS Code's Color and RGBA

interface Rgba { r: number; g: number; b: number; a: number }
const round3 = (n: number) => Math.round(n * 1000) / 1000;
const rgba = (r: number, g: number, b: number, a = 1): Rgba => ({
  r: Math.min(255, Math.max(0, r)) | 0, g: Math.min(255, Math.max(0, g)) | 0, b: Math.min(255, Math.max(0, b)) | 0,
  a: round3(Math.max(Math.min(1, a), 0)),
});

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

// The colour the webviews get for id in a theme (undefined: none, as VS Code leaves the variable out)
export function vscodeColor(kind: ThemeKind, id: string): Resolved | undefined {
  const own = themeColors(THEME_FILES[kind]).get(id);
  if (own) return { css: cssColor(fromHex(own.hex)), from: own.file };
  const node = defaultOf(id);
  if (!node) throw new Error(`${id} isn't a colour VS Code registers`);
  const c = resolveColor(kind, valueOf(kind, node));
  return c ? { css: cssColor(c), from: `registry: ${describe(kind, node)}` } : undefined;
}

// A registration's default for a theme kind, as a value (the {dark, light, hcDark, hcLight} object picked)
function valueOf(kind: ThemeKind, node: Node): Value {
  if (node.k === "obj" && ("dark" in node.v || "light" in node.v)) return node.v[kind] ? evaluate(node.v[kind]) : null;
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
      if (!id) throw new Error(`${node.v}: no colour of that name in VS Code's code${id === "" ? " (used twice)" : ""}`);
      return id;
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
function resolveColor(kind: ThemeKind, value: Value): Rgba | undefined {
  if (value === null || value === undefined) return undefined;
  if (typeof value === "string") return value.startsWith("#") ? fromHex(value) : getColor(kind, value);
  if ("r" in value) return value as Rgba;
  const t = value as { op: number; [field: string]: unknown };
  switch (t.op) {
    case 2: { // transparent
      const c = resolveColor(kind, t.value as Value);
      return c && rgba(c.r, c.g, c.b, c.a * (t.factor as number));
    }
    case 4: // oneOf
      for (const v of t.values as Value[]) {
        const c = resolveColor(kind, v);
        if (c) return c;
      }
      return undefined;
    case 6: // ifDefinedThenElse: whether the theme itself sets it
      return resolveColor(kind, (themeColors(THEME_FILES[kind]).has(t.if as string) ? t.then : t.else) as Value);
    default:
      throw new Error(`a colour transform this doesn't do: op ${t.op}`);
  }
}

// ColorTheme.getColor: the theme's own, else the registered default for its kind
function getColor(kind: ThemeKind, id: string): Rgba | undefined {
  const own = themeColors(THEME_FILES[kind]).get(id);
  if (own) return fromHex(own.hex);
  const node = defaultOf(id);
  return node ? resolveColor(kind, valueOf(kind, node)) : undefined;
}

// A default as colorRegistry.ts writes it: ids for the code's names, transparent() and oneOf() for its makers
function describe(kind: ThemeKind, node: Node): string {
  const reg = readRegistry();
  const names: Record<number, string> = { 0: "darken", 1: "lighten", 2: "transparent", 3: "opaque", 4: "oneOf", 5: "lessProminent", 6: "ifDefinedThenElse", 7: "mix", 8: "opacity" };
  const say = (n: Node): string => {
    switch (n.k) {
      case "null": return "null";
      case "num": return String(n.v);
      case "str": return `"${n.v}"`;
      case "id": return idOf(n.v) || n.v;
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
  return node.k === "obj" && ("dark" in node.v || "light" in node.v) ? say(node.v[kind] ?? { k: "null" }) : say(node);
}
