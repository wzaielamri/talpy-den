// What the app's command menu (components/CommandMenu.tsx) works out, pure (tested under node): which commands show for
// what's typed, in what order, under which heading, the letters that match, and the keys the app has for them. Each as
// VS Code 1.147's command palette has it (read from its workbench: vs/platform/quickinput/browser/commandsQuickAccess
// AbstractCommandsQuickAccessProvider._getPicks, its WORD_FILTER or(matchesContiguousSubString, matchesWords) of
// base/common/filters, its TfIdfCalculator, and vs/workbench/contrib/quickaccess/browser's words):
// - an item is "Category: Title" (commandWithCategory);
// - one matches when what's typed (trimmed) is a part of it, case and accents aside, else when its characters are the
//   starts and runs of its words in order ("sh hid": Show Hidden), or when it's the command's id; those letters show;
// - with three characters or more, those that don't match but share words with it, as its TF-IDF scores them (at least
//   half the best one's, five at most), come after the rest, under "similar commands";
// - the order: those you ran from the menu lately first, the last one first (under "recently used", the rest under
//   "other commands"), then by label; the similar ones by score.
// The keys: a command's default key as VS Code's keybinding label shows it (Ctrl, Shift, Alt, then the key), where the
// app has that key (keys.mjs's app column): Talpy Chat's in a chat window, whose page takes them; Open Settings' Ctrl+,
// in every window of the app; Switch Dashboard and Chat Area's Ctrl+B in the dashboard's. VS Code's global keys (Go to
// the Chat That Needs You…) are Plasma's in the app, 3b's.

import { bindingsOf, KEYS } from "../../vendor/keys.mjs";
import type { Match } from "./dialogs";

// VS Code's words (vs/workbench/contrib/quickaccess and vs/platform/quickinput's commandsQuickAccess, in English)
export const MENU_WORDS = {
  placeholder: "Type the name of a command to run.",
  noResults: "No matching commands",
  recentlyUsed: "recently used",
  otherCommands: "other commands",
  similar: "similar commands",
  removeRecent: "Remove from Recently Used",
  title: "Show and Run Commands", // (the menu's name, for the screen reader: VS Code's quick access entry for it)
} as const;

export interface MenuItem { id?: string; title: string; category: string }

// "Category: Title", as VS Code's palette names a command
export function commandLabel(item: { title: string; category: string }): string {
  return item.category ? `${item.category}: ${item.title}` : item.title;
}

// ---------------------------------------------------------------- what matches

// (VS Code's: decomposed, accents dropped where that keeps the length, lower case)
function normal(text: string): string {
  const plain = text.normalize("NFD").replace(/[\u0300-\u036f]/g, "");
  return (plain.length === text.length ? plain : text).toLowerCase();
}

// What's typed as a part of the text
function matchesContiguous(word: string, text: string): Match[] | null {
  if (!word.length) return [{ start: 0, end: 0 }];
  if (word.length > text.length) return null;
  const at = normal(text).indexOf(normal(word));
  return at < 0 ? null : [{ start: at, end: at + word.length }];
}

const SEPARATORS = new Set([..."()[]{}<>`'\"-/;:,.?!"].map((c) => c.charCodeAt(0)));
const isSeparator = (c: number) => c === 32 || c === 9 || c === 10 || c === 13 || SEPARATORS.has(c);
const same = (a: number, b: number) => a === b || (isSeparator(a) && isSeparator(b));

function join(head: Match, tail: Match[]): Match[] {
  if (!tail.length) return [head];
  if (head.end === tail[0].start) tail[0].start = head.start;
  else tail.unshift(head);
  return tail;
}

// (the next start of a word at or after from: a separator, or what follows one)
function nextWord(text: string, from: number): number {
  for (let i = from; i < text.length; i++) {
    if (isSeparator(text.charCodeAt(i)) || (i > 0 && isSeparator(text.charCodeAt(i - 1)))) return i;
  }
  return text.length;
}

// VS Code's matchesWords (not contiguous): each character typed where the last one left off, or at a word's start
// further on (Korean jamo's alternates left out: the commands are in English)
function matchesWords(word: string, text: string): Match[] | null {
  if (!text) return null;
  const w = normal(word);
  const t = normal(text);
  const memo = new Map<number, Match[] | null>();
  const from = (wi: number, ti: number): Match[] | null => {
    if (wi === w.length) return [];
    if (ti === t.length) return null;
    const key = wi * (t.length + 1) + ti;
    if (memo.has(key)) return memo.get(key)?.map((m) => ({ ...m })) ?? null;
    let found: Match[] | null = null;
    if (same(w.charCodeAt(wi), t.charCodeAt(ti))) {
      let next = ti + 1;
      let rest = from(wi + 1, next);
      while (!rest && (next = nextWord(t, next)) < t.length) {
        rest = from(wi + 1, next);
        next++;
      }
      // (a separator matched by another isn't drawn as a match)
      if (rest) found = w.charCodeAt(wi) === t.charCodeAt(ti) ? join({ start: ti, end: ti + 1 }, rest) : rest;
    }
    memo.set(key, found ? found.map((m) => ({ ...m })) : null);
    return found;
  };
  let at = 0;
  let found: Match[] | null = null;
  while (at < t.length && (found = from(0, at)) === null) at = nextWord(t, at + 1);
  return found;
}

// VS Code's palette's WORD_FILTER: what's typed as a part of the label, else its words; null: no match
export function wordFilter(query: string, label: string): Match[] | null {
  return matchesContiguous(query, label) ?? matchesWords(query, label);
}

// ---------------------------------------------------------------- similar commands (VS Code's TfIdfCalculator)

const TFIDF_THRESHOLD = 0.5;
const TFIDF_MAX = 5;

function* terms(text: string): Generator<string> {
  for (const [term] of text.matchAll(/\b\p{Letter}[\p{Letter}\d]{2,}\b/gu)) {
    yield term.toLowerCase();
    const parts = term.replace(/([a-z])([A-Z])/g, "$1 $2").split(/\s+/g);
    if (parts.length > 1) for (const part of parts) if (part.length > 2 && /\p{Letter}{3,}/u.test(part)) yield part.toLowerCase();
  }
}

function counts(text: string): Map<string, number> {
  const tf = new Map<string, number>();
  for (const term of terms(text)) tf.set(term, (tf.get(term) ?? 0) + 1);
  return tf;
}

// Each label's score for what's typed, divided by the best one's (those above 0)
function similarScores(labels: readonly string[], query: string): Map<number, number> {
  const docs = labels.map(counts);
  const occurrences = new Map<string, number>();
  for (const tf of docs) for (const term of tf.keys()) occurrences.set(term, (occurrences.get(term) ?? 0) + 1);
  const idf = (term: string) => {
    const n = occurrences.get(term) ?? 0;
    return n > 0 ? Math.log((docs.length + 1) / n) : 0;
  };
  const asked: [string, number][] = [];
  for (const [term, n] of counts(query)) {
    const weight = idf(term);
    if (weight > 0) asked.push([term, n * weight]);
  }
  const scores = new Map<number, number>();
  docs.forEach((tf, i) => {
    let score = 0;
    for (const [term, weight] of asked) {
      const n = tf.get(term);
      if (n) score += n * idf(term) * weight;
    }
    if (score > 0) scores.set(i, score);
  });
  const best = Math.max(0, ...scores.values());
  if (best > 0) for (const [i, s] of scores) scores.set(i, s / best);
  return scores;
}

// ---------------------------------------------------------------- the rows

export interface CommandRow {
  index: number; // the item's
  heading?: string; // the heading over it (recently used, other commands, similar commands)
  matches: Match[]; // the letters of its label that match what's typed
  recent: boolean; // run from the menu lately (it has Remove from Recently Used)
}

// The rows for what's typed, in VS Code's order and with its headings (recent: the ids run lately, the last first)
export function commandRows(items: readonly MenuItem[], value: string, recent: readonly string[] = []): CommandRow[] {
  const query = value.trim();
  const labels = items.map(commandLabel);
  const rank = (i: number) => {
    const id = items[i].id;
    const at = id === undefined ? -1 : recent.indexOf(id);
    return at < 0 ? Infinity : at;
  };
  let similar: Map<number, number> | undefined;
  const found: { index: number; matches: Match[]; score?: number }[] = [];
  items.forEach((item, index) => {
    const matches = query ? wordFilter(query, labels[index]) : [];
    if (matches) found.push({ index, matches: matches.filter((m) => m.end > m.start) });
    else if (query === item.id) found.push({ index, matches: [] });
    else if (query.length >= 3) {
      similar ??= new Map([...similarScores(labels, query)].filter(([, s]) => s > TFIDF_THRESHOLD).sort((a, b) => b[1] - a[1]).slice(0, TFIDF_MAX));
      const score = similar.get(index);
      if (score !== undefined) found.push({ index, matches: [], score });
    }
  });
  found.sort((a, b) => {
    if (a.score !== undefined && b.score !== undefined) return a.score === b.score ? labels[a.index].localeCompare(labels[b.index]) : b.score - a.score;
    if (a.score !== undefined) return 1;
    if (b.score !== undefined) return -1;
    const ra = rank(a.index);
    const rb = rank(b.index);
    if (ra !== rb) return ra < rb ? -1 : 1;
    return labels[a.index].localeCompare(labels[b.index]);
  });
  const rows: CommandRow[] = [];
  let inRecent = false;
  let similarHeading = true;
  found.forEach((f, k) => {
    const isRecent = rank(f.index) !== Infinity;
    let heading: string | undefined;
    if (k === 0 && isRecent) {
      heading = MENU_WORDS.recentlyUsed;
      inRecent = true;
    }
    if (similarHeading && f.score !== undefined) {
      heading = MENU_WORDS.similar;
      similarHeading = false;
    }
    if (inRecent && f.score === undefined && !isRecent) {
      heading = MENU_WORDS.otherCommands;
      inRecent = false;
    }
    rows.push({ index: f.index, matches: f.matches, recent: isRecent, ...(heading ? { heading } : {}) });
  });
  return rows;
}

// The items' indices in the order they show for what's typed
export function rankCommands(items: readonly MenuItem[], query: string, recent: readonly string[] = []): number[] {
  return commandRows(items, query, recent).map((r) => r.index);
}

// ---------------------------------------------------------------- keys

const MODIFIERS: [string, string][] = [["ctrl", "Ctrl"], ["shift", "Shift"], ["alt", "Alt"], ["meta", "Super"]];
const KEY_NAMES: Record<string, string> = { enter: "Enter", up: "UpArrow", down: "DownArrow", left: "LeftArrow", right: "RightArrow", tab: "Tab" };

// A binding as package.json writes it ("ctrl+shift+enter") as VS Code's keybinding label shows it on Linux: its
// modifiers in VS Code's order, then its key by VS Code's name for it
export function keyParts(binding: string): string[] {
  const parts = binding.split("+");
  const key = parts.pop() ?? "";
  return [...MODIFIERS.filter(([m]) => parts.includes(m)).map(([, shown]) => shown), KEY_NAMES[key] ?? key.toUpperCase()];
}

// The key the app has for a command, as a binding (none: null): Talpy Chat's in a chat window or a tile with the
// keyboard (inChat); Open Settings' in any; Switch Dashboard and Chat Area's in the dashboard's window, where it
// switches (dashboard: a tile's is that window's too)
export function appKeyOf(id: string, inChat: boolean, dashboard = !inChat): string | null {
  if (id === "talpyDen.openSettings") return bindingsOf("settings", "app")[0] ?? null;
  if (id === "talpyDen.app.switchView") return dashboard ? bindingsOf("area", "app")[0] ?? null : null;
  if (id === "talpyDen.findChat") return dashboard ? bindingsOf("findChat", "app")[0] ?? null : null;
  if (!inChat) return null;
  const key = KEYS.find((k) => k.app && k.commands?.some(([command]) => command === id));
  return key?.commands?.find(([command]) => command === id)?.[1] ?? null;
}

// A title with the app's key for its command after it, as VS Code's tooltip and name for a toolbar's button
// (appendKeybinding: "{0} ({1})"); with none, the title
export function titleAndKey(title: string, binding: string | null): string {
  return binding ? `${title} (${keyParts(binding).join("+")})` : title;
}
