// The one-time import: the app takes what the Plasma widget and VS Code already have, so a user who comes over finds
// their settings there. Sources, read and never written: the widget's shared settings file ($XDG_STATE_HOME/
// talpy-den/settings.json: {at, by, values}, JSON-typed, every shared key), then the first VS Code user settings.json
// that has a talpyDen. key. Per key, once: the state key app.imported lists those taken, so a key the schema gains
// later is taken then; a key the app has been given a value for since is never overwritten. The log names keys,
// never values (an SSH host or a path is in them).

import * as fs from "node:fs";
import * as path from "node:path";
import { xdgDir } from "../settings";
import { PLASMA_DEFAULTS, PLASMA_KEYS } from "./plasmaKeys";
import { defaultFor, entriesTaken, itemsTaken, problemWith, specOf } from "./schema";
import type { SettingsFile } from "./settingsFile";
import type { StateFile } from "./stateFile";

export const IMPORTED_KEY = "app.imported";
// What the import brought, kept in the state until the first start has said it (then it's removed)
export const IMPORT_COUNTS_KEY = "app.importCounts";
const EDITIONS = ["Code", "Code - Insiders", "Code - OSS", "VSCodium"];
type Env = Readonly<NodeJS.ProcessEnv>;

export function plasmaFile(env: Env): string {
  return path.join(xdgDir(env, "XDG_STATE_HOME", path.join(".local", "state")), "talpy-den", "settings.json");
}

export function vscodeFiles(env: Env): string[] {
  const base = xdgDir(env, "XDG_CONFIG_HOME", ".config");
  return EDITIONS.map((e) => path.join(base, e, "User", "settings.json"));
}

// JSON with comments and trailing commas as VS Code's settings.json has them: both out, strings untouched
export function stripJsonc(text: string): string {
  let out = "";
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === '"') {
      let j = i + 1;
      while (j < text.length && text[j] !== '"') j += text[j] === "\\" ? 2 : 1;
      out += text.slice(i, j + 1);
      i = j;
    } else if (c === "/" && text[i + 1] === "/") {
      while (i < text.length && text[i] !== "\n") i++;
      out += "\n";
    } else if (c === "/" && text[i + 1] === "*") {
      const end = text.indexOf("*/", i + 2);
      i = end < 0 ? text.length : end + 1;
      out += " ";
    } else {
      out += c;
    }
  }
  // (a comma before a closing bracket or brace; strings were copied whole above, so the pass skips them again)
  let result = "";
  for (let i = 0; i < out.length; i++) {
    const c = out[i];
    if (c === '"') {
      let j = i + 1;
      while (j < out.length && out[j] !== '"') j += out[j] === "\\" ? 2 : 1;
      result += out.slice(i, j + 1);
      i = j;
    } else if (c === ",") {
      let k = i + 1;
      while (k < out.length && /\s/.test(out[k])) k++;
      if (out[k] !== "]" && out[k] !== "}") result += c;
    } else {
      result += c;
    }
  }
  return result;
}

export interface Imported { plasma: number; vscode: number; keys: string[] }

// The counts kept for the first start's message, or undefined
export function importCounts(state: StateFile): { plasma: number; vscode: number } | undefined {
  const v = state.get<unknown>(IMPORT_COUNTS_KEY, undefined) as { plasma?: unknown; vscode?: unknown } | undefined;
  if (!v || typeof v.plasma !== "number" || typeof v.vscode !== "number") return undefined;
  return { plasma: v.plasma, vscode: v.vscode };
}

type Converted = { value: unknown } | undefined;   // undefined: not a value this key's conversion takes

function convert(how: string | undefined, raw: unknown): Converted {
  switch (how) {
    case undefined: return { value: raw };
    case "percentToScale": return typeof raw === "number" && Number.isFinite(raw) ? { value: Number((raw / 100).toFixed(2)) } : undefined;
    case "commas":
      if (Array.isArray(raw)) return { value: raw };
      return typeof raw === "string" ? { value: raw.split(",").map((s) => s.trim()).filter((s) => s !== "") } : undefined;
    case "paneFont": return raw === "desktop" ? { value: "ui" } : raw === "terminal" ? { value: "terminal" } : undefined;
    case "openChatsIn": return raw === "vscode" ? { value: "claudeCode" } : typeof raw === "string" ? { value: raw } : undefined;
    // (Playful Talpy on or off, before there were levels: playful, or quiet)
    case "playfulToLevel": return typeof raw === "boolean" ? { value: raw ? "playful" : "quiet" } : undefined;
    default: return undefined;
  }
}

// (a state key's value must be the type its default is, and a game's best a count)
const stateValueOk = (plasmaKey: string, v: unknown): boolean => {
  const kind = typeof PLASMA_DEFAULTS[plasmaKey];
  if (typeof v !== kind) return false;
  return kind !== "number" || (typeof v === "number" && Number.isFinite(v) && v >= 0);
};

// An object from a JSON file, or undefined (missing, or not one: said without its content)
function readSource(file: string, jsonc: boolean, log: (m: string) => void): Record<string, unknown> | undefined {
  let text: string;
  try {
    text = fs.readFileSync(file, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") log(`import: ${file} can't be read`);
    return undefined;
  }
  try {
    const parsed: unknown = JSON.parse(jsonc ? stripJsonc(text.replace(/^\uFEFF/, "")) : text);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) return parsed as Record<string, unknown>;
  } catch { /* (said below) */ }
  log(`import: ${file} isn't a JSON object; nothing taken from it`);
  return undefined;
}

const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);

// A setting that replaced older ones (Click opens: Click opens pane and Reopen in) comes over on the first import only:
// after that, the app's own choice is in the older ones (carried over to it as the session starts: settings.ts
// carryClickOpens), and VS Code's isn't taken over it; nor where the app has one of the older ones set
const REPLACED: Readonly<Record<string, readonly string[]>> = { clickOpens: ["clickOpensPane", "reopenIn"] };

export function importOnce(o: { settings: SettingsFile; state: StateFile; env: Env; log: (m: string) => void }): Imported {
  const { settings, state, env, log } = o;
  const none: Imported = { plasma: 0, vscode: 0, keys: [] };

  const shared = readSource(plasmaFile(env), false, log);
  const plasmaValues = shared && shared.values && typeof shared.values === "object" && !Array.isArray(shared.values)
    ? shared.values as Record<string, unknown> : undefined;
  if (shared && !plasmaValues) log(`import: ${plasmaFile(env)} has no values; nothing taken from it`);

  const vscodeValues = new Map<string, unknown>();
  for (const file of vscodeFiles(env)) {
    const parsed = readSource(file, true, log);
    const mine = Object.keys(parsed ?? {}).filter((k) => k.startsWith("talpyDen."));
    if (parsed && mine.length) {
      for (const k of mine) vscodeValues.set(k.slice("talpyDen.".length), parsed[k]);
      break;
    }
  }
  // (VS Code's Playful Talpy, from before there were levels, is its Talpy level unless that's set: on playful, off quiet)
  const oldPlayful = vscodeValues.get("playfulTalpy");
  vscodeValues.delete("playfulTalpy");
  if (typeof oldPlayful === "boolean" && !vscodeValues.has("talpyLevel")) vscodeValues.set("talpyLevel", oldPlayful ? "playful" : "quiet");
  if (!plasmaValues && vscodeValues.size === 0) return none;
  if (settings.broken !== null) {
    log("import: the settings file can't be read, so nothing is imported now");
    return none;
  }

  const was = state.get<unknown>(IMPORTED_KEY, []);
  const done = new Set<string>(Array.isArray(was) ? was.filter((k): k is string => typeof k === "string") : []);
  const handled: string[] = [];
  const result: Imported = { plasma: 0, vscode: 0, keys: [] };

  // What each target key (a setting or a state key) is offered: Plasma's value, converted, and VS Code's
  interface Offer { plasma?: { value: unknown; changed: boolean }; vscode?: unknown; hasVscode: boolean; refused: boolean }
  const offers = new Map<string, Offer>();
  const offer = (key: string): Offer => {
    let r = offers.get(key);
    if (!r) offers.set(key, (r = { hasVscode: false, refused: false }));
    return r;
  };
  for (const [plasmaKey, entry] of Object.entries(PLASMA_KEYS)) {
    const raw = plasmaValues?.[plasmaKey];
    if ("not" in entry || raw === undefined) continue;
    if ("state" in entry) {
      if (stateValueOk(plasmaKey, raw)) offer(entry.state).plasma = { value: raw, changed: !same(raw, PLASMA_DEFAULTS[plasmaKey]) };
      else { log(`import: ${plasmaKey} isn't a value the app takes; skipped`); offer(entry.state).refused = true; }
      continue;
    }
    const spec = specOf(entry.setting);
    const converted = convert(entry.convert, raw);
    if (!spec || !converted || problemWith(spec, converted.value) !== null) {
      log(`import: ${plasmaKey} isn't a value ${entry.setting} takes; skipped`);
      offer(entry.setting).refused = true;
      continue;
    }
    offer(entry.setting).plasma = { value: converted.value, changed: !same(raw, PLASMA_DEFAULTS[plasmaKey]) };
  }
  for (const [key, value] of vscodeValues) {
    const spec = specOf(key);
    // (a system row's value is the desktop's: never the file's to take)
    if (!spec || spec.system || (spec.clients && !spec.clients.includes("app"))) continue;
    const r = offer(key);
    // (a list of objects, or an object of entries (agents, agentCommands), comes over with the items the app takes
    // (schema.ts itemsTaken, entriesTaken), the others left out, said by count; with none taken, it's skipped as a value
    // the app doesn't take is, never brought over as the default)
    const items = itemsTaken(spec, value);
    const entries = items ? null : entriesTaken(spec, value);
    const dropped = items?.dropped ?? entries?.dropped ?? 0;
    const noneTaken = dropped > 0 && (items ? items.items.length : entries ? Object.keys(entries.entries).length : 1) === 0;
    if (dropped) {
      log(`import: VS Code's ${key}: ${dropped} item${dropped === 1 ? "" : "s"} it doesn't take left out${noneTaken ? ", none left; skipped" : ""}`);
    }
    const kept = items ? items.items : entries ? entries.entries : value;
    if (noneTaken || problemWith(spec, kept) !== null) {
      if (!noneTaken) log(`import: VS Code's ${key} isn't a value ${key} takes; skipped`);
      r.refused = r.refused || r.plasma === undefined;
      continue;
    }
    r.hasVscode = true;
    r.vscode = kept;
  }

  const wrote = (key: string, isState: boolean, value: unknown, update: Promise<void>): boolean => {
    // (the writes' bodies run at once: a failure shows as the value not being there; only the key is said, a failure's
    // own words can carry what the file held)
    update.catch(() => undefined);
    return same(isState ? state.get<unknown>(key, undefined) : settings.inspect(key)?.global, value);
  };
  for (const [key, r] of offers) {
    if (done.has(key)) continue;
    if (REPLACED[key] && (done.size > 0 || REPLACED[key].some((k) => settings.inspect(k) !== undefined))) { handled.push(key); continue; }
    const isState = key.startsWith("talpyDen.");
    const spec = isState ? undefined : specOf(key);
    const take: { from: "plasma" | "vscode"; value: unknown } | undefined =
      r.plasma?.changed ? { from: "plasma", value: r.plasma.value }
        : r.hasVscode ? { from: "vscode", value: r.vscode }
          : r.plasma ? { from: "plasma", value: r.plasma.value } : undefined;
    if (!take) { if (r.refused) handled.push(key); continue; }
    const set = isState ? state.keys().includes(key) : settings.inspect(key) !== undefined;
    // (given a value since; or Plasma's own default that is the app's too: nothing to write, the default stays the app's)
    const plain = take.from === "plasma" && !r.plasma?.changed && !r.hasVscode &&
      (isState || (spec !== undefined && same(take.value, defaultFor(spec, "app"))));
    if (set || plain) { handled.push(key); continue; }
    if (!wrote(key, isState, take.value, isState ? state.update(key, take.value) : settings.update(key, take.value))) {
      log(`import: ${key} wasn't written; it is tried again at the next start`);
      continue;
    }
    handled.push(key);
    result[take.from]++;
    result.keys.push(key);
  }

  if (handled.length) {
    const update = state.update(IMPORTED_KEY, [...new Set([...done, ...handled])]);
    update.catch(() => log(`import: ${IMPORTED_KEY} wasn't written`));
  }
  if (result.keys.length) {
    const kept = importCounts(state);
    state.update(IMPORT_COUNTS_KEY, { plasma: (kept?.plasma ?? 0) + result.plasma, vscode: (kept?.vscode ?? 0) + result.vscode })
      .catch(() => log(`import: ${IMPORT_COUNTS_KEY} wasn't written`));
  }
  if (result.keys.length) log(`import: ${result.plasma} from the Plasma widget, ${result.vscode} from VS Code`);
  return result;
}
