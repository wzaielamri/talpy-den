// The colours VS Code gives its webviews (--vscode-<id>) for a theme, read from an installed VS Code (read only): the
// theme's own (its JSON, after the files it includes), else the default VS Code registered for the colour
// (registerColor in its workbench code), resolved as VS Code resolves it (colorRegistry.ts resolveColorValue: a
// colour's id, a hex, a Color, transparent / oneOf / ifDefinedThenElse and the rest), and written as VS Code writes it
// (Color.toString: #rrggbb when opaque, else rgba(r, g, b, a) with a to two places). theme.test.ts holds theme.css to
// it. The workbench code is minified: its registrations are found by their shape (X=<registerColor>("id",default,…)),
// and a construct this doesn't know is an error, never a guess.

import * as fs from "node:fs";
import * as path from "node:path";

export const VSCODE_APP = "/usr/share/code/resources/app";
const THEMES = path.join(VSCODE_APP, "extensions", "theme-defaults", "themes");
const WORKBENCH = path.join(VSCODE_APP, "out", "vs", "workbench", "workbench.desktop.main.js");

export const THEME_FILES = { dark: "dark_modern.json", light: "light_modern.json" } as const;
export type ThemeKind = keyof typeof THEME_FILES;

// Why VS Code's colours can't be read here, or null
export function vscodeMissing(): string | null {
  for (const file of [path.join(THEMES, THEME_FILES.dark), path.join(THEMES, THEME_FILES.light), WORKBENCH])
    if (!fs.existsSync(file)) return `VS Code isn't installed here (no ${file})`;
  return null;
}

export function vscodeVersion(): string {
  return (JSON.parse(fs.readFileSync(path.join(VSCODE_APP, "package.json"), "utf8")) as { version: string }).version;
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
  const text = fs.readFileSync(path.join(THEMES, file), "utf8").replace(/^\s*\/\/.*$/gm, "").replace(/,(\s*[}\]])/g, "$1");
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

interface Registry {
  defaults: Map<string, Node>; // by colour id
  idOf: Map<string, string>; // a registration's name in the code -> its colour id ("" where the name is used twice)
  helpers: Map<string, { op: number; params: string[]; rest: boolean; fields: [string, string][] }>; // transparent(), oneOf()…
  color: string; rgbaClass: string; // (Color's and RGBA's names in the code)
}

let registry: Registry | undefined;

function readRegistry(): Registry {
  if (registry) return registry;
  const js = fs.readFileSync(WORKBENCH, "utf8");
  const reg = /function (\w+)\(\w+,\w+,\w+,\w+,\w+\)\{return \w+\.registerColor\(/.exec(js)?.[1];
  if (!reg) throw new Error("no registerColor in VS Code's workbench code");
  const defaults = new Map<string, Node>();
  const idOf = new Map<string, string>();
  for (const m of js.matchAll(new RegExp(`(?<![\\w$.])([\\w$]+)=${reg.replace(/\$/g, "\\$")}\\("([\\w.-]+)",`, "g"))) {
    const [, name, id] = m;
    idOf.set(name, idOf.has(name) && idOf.get(name) !== id ? "" : id);
    if (!defaults.has(id)) defaults.set(id, parse(expressionAt(js, m.index! + m[0].length)));
  }
  // (the transforms' makers: function x(a,b){return{op:2,value:a,factor:b}}, function y(...a){return{op:4,values:a}})
  const helpers: Registry["helpers"] = new Map();
  for (const m of js.matchAll(/function ([\w$]+)\(([^)]*)\)\{return\{op:(\d+),([^}]*)\}\}/g)) {
    const rest = m[2].startsWith("...");
    const params = m[2].replace("...", "").split(",").filter(Boolean);
    const fields = m[4].split(",").map((f) => f.split(":") as [string, string]);
    helpers.set(m[1], { op: Number(m[3]), params, rest, fields });
  }
  // (Color: the name most used as X.fromHex("#…"); RGBA: the one Color's constants are made of)
  const uses = new Map<string, number>();
  for (const m of js.matchAll(/(?<![\w$.])([\w$]+)\.fromHex\("#/g)) uses.set(m[1], (uses.get(m[1]) ?? 0) + 1);
  const color = [...uses].sort((x, y) => y[1] - x[1])[0]?.[0];
  const consts = /static\{this\.white=new \w+\(new (\w+)\(255,255,255,1\)\)\}/.exec(js);
  if (!consts || !color) throw new Error("no Color in VS Code's workbench code");
  registry = { defaults, idOf, helpers, color, rgbaClass: consts[1] };
  return registry;
}

// ---------------------------------------------------------------- resolving, as VS Code does

type Value = Rgba | { op: number; [field: string]: unknown } | string | null | undefined;

export interface Resolved { css: string; from: string } // from: the theme file that sets it, or "registry: <its default>"

// The colour the webviews get for id in a theme (undefined: none, as VS Code leaves the variable out)
export function vscodeColor(kind: ThemeKind, id: string): Resolved | undefined {
  const colors = themeColors(THEME_FILES[kind]);
  const reg = readRegistry();
  const own = colors.get(id);
  if (own) return { css: cssColor(fromHex(own.hex)), from: own.file };
  const node = reg.defaults.get(id);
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
      const id = reg.idOf.get(node.v);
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
      const helper = fn.k === "id" ? reg.helpers.get(fn.v) : undefined;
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
  const node = readRegistry().defaults.get(id);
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
      case "id": return reg.idOf.get(n.v) || n.v;
      case "obj": return "{" + Object.entries(n.v).map(([k, v]) => `${k}: ${say(v)}`).join(", ") + "}";
      case "member": return `${n.of.k === "id" && n.of.v === reg.color ? "Color" : say(n.of)}.${n.name}`;
      case "new": return n.fn.k === "id" && n.fn.v === reg.rgbaClass ? `rgba(${n.args.map(say).join(", ")})` : say(n.args[0]);
      case "call": {
        const fn = n.fn;
        if (fn.k === "member" && fn.name === "fromHex") return say(n.args[0]);
        if (fn.k === "member" && fn.name === "transparent") return `transparent(${say(fn.of)}, ${n.args.map(say).join(", ")})`;
        const helper = fn.k === "id" ? reg.helpers.get(fn.v) : undefined;
        return `${helper ? names[helper.op] ?? `op${helper.op}` : say(fn)}(${n.args.map(say).join(", ")})`;
      }
    }
  };
  return node.k === "obj" && ("dark" in node.v || "light" in node.v) ? say(node.v[kind] ?? { k: "null" }) : say(node);
}
