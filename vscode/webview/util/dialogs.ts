// What the dialog layer (components/DialogLayer.tsx) works out, pure (tested under node): which rows of a pick list
// show as you type and in what order, where ↑ and ↓ go, the codicons of core's texts, the words and buttons of VS
// Code's own boxes, and a toast's time. Each as VS Code's quick input, dialog and notifications have it (their
// sources: base/common/filters.ts matchesFuzzy, quickInputList.ts filter and compareEntries, comparers.ts
// compareAnything, dialog.ts rearrangeButtons, mainThreadMessageService.ts, quickInput.ts InputBox).

import { asWritten, type Dialog, type DialogItem, toastSticky } from "../../../core/src/shared/dialogs";
import type { IconName } from "./icons";

// How long a toast shows before it goes, by its level (core's, which the app's desktop notifications go by too),
// counted from when it came while its page is visible (toastExpires: which ones go)
export { TOAST_MS } from "../../../core/src/shared/dialogs";
// The toasts shown at once, the newest on top; older ones wait for room
export const TOASTS_SHOWN = 3;

// Codicon ids (VS Code's icon font: "$(check) Use it", a pick item's icon, a title bar button's) and the page's own
// icon drawn for each (icons.tsx); one not here is dropped, its text shown alone
export const CODICONS: Readonly<Record<string, IconName>> = {
  account: "user",
  add: "add",
  check: "check",
  checklist: "task",
  "chevron-down": "chevron", // (turned down: DialogLayer)
  "chevron-right": "chevron",
  "circle-filled": "circleFilled",
  "circle-slash": "deny",
  "clear-all": "clearAll",
  clock: "clock",
  "cloud-download": "cloudDownload",
  code: "code", // (another coding agent: its plain icon, as the dashboard and Settings → Agents show one)
  "collapse-all": "collapseAll",
  "comment-discussion": "chat",
  "device-desktop": "desktop", // (This computer: the dashboard's own icon for it, icons.mjs computer)
  edit: "edit",
  error: "error",
  "expand-all": "expandAll",
  ellipsis: "ellipsis",
  eye: "eye",
  "eye-closed": "eyeClosed",
  filter: "filter",
  "filter-filled": "filterFilled",
  folder: "folder",
  "folder-opened": "folder",
  gear: "gear",
  home: "home",
  info: "info",
  "layout-sidebar-left": "sidebarLeft",
  "layout-sidebar-left-off": "sidebarLeftOff",
  link: "share", // (a chat shared between accounts: the mark its line has)
  "link-external": "external",
  note: "note",
  package: "box",
  play: "play",
  "person-add": "user",
  refresh: "refresh",
  search: "search",
  server: "server",
  "settings-gear": "gear",
  "sign-in": "login",
  "sign-out": "logout",
  sparkle: "sparkle",
  "star-empty": "star",
  "star-full": "starFull",
  sync: "refresh",
  terminal: "terminal",
  "toolbar-more": "ellipsis",
  trash: "trash",
  warning: "warning",
};

// The words of VS Code's boxes (its own, in English)
export const WORDS = {
  ok: "OK",
  cancel: "Cancel",
  selected: (n: number) => `${n} Selected`,
  results: (n: number) => `${n} Results`,
  toggleAll: "Toggle all checkboxes",
  close: "Close Dialog",
  clear: "Clear Notification",
  expand: "Expand Notification",
  collapse: "Collapse Notification",
  source: "Source: Talpy Den",
} as const;

// What VS Code's input box says under it: its prompt, and how to take or leave it
export function inputMessage(prompt: string | undefined): string {
  return prompt
    ? `${prompt} (Press 'Enter' to confirm or 'Escape' to cancel)`
    : "Press 'Enter' to confirm your input or 'Escape' to cancel";
}

// ---------------------------------------------------------------- codicons

const MARKUP = /\$\(([A-Za-z0-9-]+)(?:~[A-Za-z]+)?\)\s*/g;

// A text's leading codicon (known: the page draws it; else it's dropped) and the text without the markup (one further
// on is dropped too: core puts them first); one in words that aren't core's (asWords) is no markup: shown as written
export function iconText(text: string, known: (name: string) => boolean): { icon?: string; text: string } {
  const lead = /^\$\(([A-Za-z0-9-]+)(?:~[A-Za-z]+)?\)\s*/.exec(text);
  const rest = asWritten((lead ? text.slice(lead[0].length) : text).replace(MARKUP, ""));
  return lead && known(lead[1]) ? { icon: lead[1], text: rest } : { text: rest };
}

const known = (name: string): boolean => Object.prototype.hasOwnProperty.call(CODICONS, name);

// A text as a page shows it: its icon (CODICONS) and the words
export function shownText(text: string): { icon?: IconName; turned?: boolean; text: string } {
  const { icon, text: words } = iconText(text, known);
  return icon ? { icon: CODICONS[icon], turned: icon === "chevron-down", text: words } : { text: words };
}

// A row's label as a page shows it: each of its leading icons (Find a Chat's machine heading: its chevron, then the
// machine's), and the words
export function shownLabel(text: string): { icons: { icon: IconName; turned: boolean }[]; text: string } {
  const icons: { icon: IconName; turned: boolean }[] = [];
  let rest = text;
  for (let lead = LEAD.exec(rest); lead && known(lead[1]); lead = LEAD.exec(rest)) {
    icons.push({ icon: CODICONS[lead[1]], turned: lead[1] === "chevron-down" });
    rest = rest.slice(lead[0].length);
  }
  return { icons, text: asWritten(rest.replace(MARKUP, "")) };
}
const LEAD = /^\$\(([A-Za-z0-9-]+)(?:~[A-Za-z]+)?\)\s*/;

// ---------------------------------------------------------------- matching what's typed

export interface Match { start: number; end: number }

// VS Code's matchesFuzzy (filters.ts, separate substrings off): what's typed as a part of the text (* standing for
// anything), else the starts of its words (camelCase: "rtp" in "Run the parser"); case aside. null: no match
export function fuzzyMatch(query: string, text: string): Match[] | null {
  const pattern = new RegExp(query.replace(/[-\\{}+?|^$.,[\]()#\s]/g, "\\$&").replace(/\*/g, ".*"), "i");
  const found = pattern.exec(text);
  if (found) return [{ start: found.index, end: found.index + found[0].length }];
  return matchesPrefix(query, text) ?? matchesCamelCase(query, text) ?? matchesContiguous(query, text);
}

function matchesPrefix(word: string, text: string): Match[] | null {
  if (!text || text.length < word.length || !text.toLowerCase().startsWith(word.toLowerCase())) return null;
  return word.length ? [{ start: 0, end: word.length }] : [];
}

function matchesContiguous(word: string, text: string): Match[] | null {
  const index = text.toLowerCase().indexOf(word.toLowerCase());
  return index < 0 ? null : [{ start: index, end: index + word.length }];
}

const code = (s: string, i: number) => s.charCodeAt(i);
const isLower = (c: number) => c >= 97 && c <= 122;
const isUpper = (c: number) => c >= 65 && c <= 90;
const isDigit = (c: number) => c >= 48 && c <= 57;
const isAlnum = (c: number) => isLower(c) || isUpper(c) || isDigit(c);
const isSpace = (c: number) => c === 32 || c === 9 || c === 10 || c === 13;

// (the next start of a word at or after start: an upper case letter, a digit, or one after something else)
function nextAnchor(word: string, start: number): number {
  for (let i = start; i < word.length; i++) {
    const c = code(word, i);
    if (isUpper(c) || isDigit(c) || (i > 0 && !isAlnum(code(word, i - 1)))) return i;
  }
  return word.length;
}

function join(head: Match, tail: Match[]): Match[] {
  if (!tail.length) return [head];
  if (head.end === tail[0].start) tail[0].start = head.start;
  else tail.unshift(head);
  return tail;
}

function camelFrom(word: string, text: string, i: number, j: number): Match[] | null {
  if (i === word.length) return [];
  if (j === text.length || word[i] !== text[j].toLowerCase()) return null;
  let result = camelFrom(word, text, i + 1, j + 1);
  let next = j + 1;
  while (!result && (next = nextAnchor(text, next)) < text.length) {
    result = camelFrom(word, text, i + 1, next);
    next++;
  }
  return result && join({ start: j, end: j + 1 }, result);
}

function shares(text: string): { upper: number; lower: number; alpha: number; digits: number } {
  let upper = 0, lower = 0, alpha = 0, digits = 0;
  for (let i = 0; i < text.length; i++) {
    const c = code(text, i);
    if (isUpper(c)) upper++;
    if (isLower(c)) lower++;
    if (isAlnum(c)) alpha++;
    if (isDigit(c)) digits++;
  }
  const n = text.length;
  return { upper: upper / n, lower: lower / n, alpha: alpha / n, digits: digits / n };
}

function matchesCamelCase(word: string, text: string): Match[] | null {
  text = text.trim();
  if (!text) return null;
  // (what's typed must look like the starts of words)
  let upper = 0, lower = 0, spaces = 0;
  for (let i = 0; i < word.length; i++) {
    const c = code(word, i);
    if (isUpper(c)) upper++;
    if (isLower(c)) lower++;
    if (isSpace(c)) spaces++;
  }
  if ((upper === 0 || lower === 0) && spaces === 0 ? word.length > 30 : upper > 5) return null;
  if (text.length > 60) text = text.slice(0, 60);
  const s = shares(text);
  const camel = s.lower > 0.2 && s.upper < 0.8 && s.alpha > 0.6 && s.digits < 0.2;
  if (!camel) {
    if (!(s.lower === 0 && s.upper > 0.6)) return null;
    text = text.toLowerCase();
  }
  word = word.toLowerCase();
  let result: Match[] | null = null;
  for (let i = 0; i < text.length && (result = camelFrom(word, text, 0, i)) === null; i = nextAnchor(text, i + 1));
  return result;
}

// ---------------------------------------------------------------- a pick list's rows

interface Options { matchOnDescription?: boolean; matchOnDetail?: boolean; sortByLabel?: boolean }

// The rows of items that show for what's typed, in the order they show (indices into items; a heading's index stands
// over the rows of its own that follow it). As VS Code's quick pick: nothing typed, every row, each heading over its
// rows; else the rows whose label matches (or description, detail, when asked), and those that always show. Sorted
// by label (the default): what matches by its label first, those it starts first (shorter first), then those it
// ends, then by name; the rest after them in the order given; headings dropped. sortByLabel false: the order given,
// each heading over its group's first row shown
export function visibleRows(items: readonly DialogItem[], value: string, o: Options): number[] {
  const query = value.trim();
  const rows: { index: number; byLabel: boolean }[] = [];
  let heading: number | undefined;
  for (let index = 0; index < items.length; index++) {
    const item = items[index];
    if (item.separator) {
      heading = index;
      continue;
    }
    let shows = true;
    let byLabel = false;
    if (query) {
      byLabel = !!fuzzyMatch(query, shownText(item.label).text);
      shows = byLabel || (!!o.matchOnDescription && !!fuzzyMatch(query, shownText(item.description ?? "").text))
        || (!!o.matchOnDetail && !!fuzzyMatch(query, shownText(item.detail ?? "").text)) || !!item.alwaysShow;
    }
    if (!shows) continue;
    const sorted = !!query && o.sortByLabel !== false;
    if (heading !== undefined && !sorted) rows.push({ index: heading, byLabel: false });
    heading = undefined;
    rows.push({ index, byLabel });
  }
  if (query && o.sortByLabel !== false) {
    const lookFor = query.toLowerCase();
    const label = (i: number) => shownText(items[i].label).text.trim();
    rows.sort((a, b) => (a.byLabel !== b.byLabel ? (a.byLabel ? -1 : 1) : a.byLabel ? compareAnything(label(a.index), label(b.index), lookFor) : 0));
  }
  return rows.map((r) => r.index);
}

const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });

// VS Code's compareAnything: those lookFor starts (shorter first), then those it ends, then by name
function compareAnything(one: string, other: string, lookFor: string): number {
  const a = one.toLowerCase();
  const b = other.toLowerCase();
  const aPrefix = a.startsWith(lookFor);
  const bPrefix = b.startsWith(lookFor);
  if (aPrefix !== bPrefix) return aPrefix ? -1 : 1;
  if (aPrefix && bPrefix && a.length !== b.length) return a.length < b.length ? -1 : 1;
  const aSuffix = a.endsWith(lookFor);
  const bSuffix = b.endsWith(lookFor);
  if (aSuffix !== bSuffix) return aSuffix ? -1 : 1;
  const byName = collator.compare(a, b);
  if (byName !== 0) return byName;
  if (a !== b) return a < b ? -1 : 1;
  return a.localeCompare(b);
}

// Where Alt+↓ (step 1) or Alt+↑ (-1), and Ctrl+Alt+↓ ↑, take the cursor in a list whose groups start at starts (the
// first row's place, and each one a heading is over, in order), from at (-1: none) among rows 0..last: the next
// group's first row, round (where that's the row it's on, a list of one group's first row: the last row); back, this
// group's first row, and from there the group before's, round. -1: no row. As VS Code 1.147's quick pick list does (its focus of NextSeparator and
// PreviousSeparator, read in the installed workbench bundle: `t[(c + (l ? 1 : u ? -1 : 0) + t.length) % t.length]`, and
// focusLast where the next is the row it's on)
export function groupStep(starts: readonly number[], at: number, step: 1 | -1, last: number): number {
  if (!starts.length) return -1;
  let group = -1;
  for (let g = 0; g < starts.length && starts[g] <= at; g++) group = g;
  const onStart = group >= 0 && starts[group] === at;
  const to = starts[(group + (step === 1 ? 1 : onStart ? -1 : 0) + starts.length) % starts.length];
  return step === 1 && to === at ? last : to;
}

// The row ↑ (step -1) or ↓ (1) goes to from the one under the cursor (from), among the rows shown, past the headings,
// round from the last to the first and back; none yet: the first (↓) or the last (↑); undefined: no row to go to
export function nextActive(rows: readonly number[], items: readonly DialogItem[], from: number | undefined, step: 1 | -1): number | undefined {
  const choices = rows.filter((i) => !items[i]?.separator);
  if (!choices.length) return undefined;
  const at = from === undefined ? -1 : choices.indexOf(from);
  if (at < 0) return step === 1 ? choices[0] : choices[choices.length - 1];
  return choices[(at + step + choices.length) % choices.length];
}

// ---------------------------------------------------------------- a modal message's buttons

export interface ModalButton { label: string; index: number | null; primary: boolean }

// A modal message's buttons, left to right, as VS Code's dialog has them on Linux (and macOS): the caller's actions,
// then Cancel (no action: OK alone, which dismisses), Cancel moved next to the first action and the row reversed, so
// the first action is on the right, Cancel left of it; the first action is the primary one. index: the action's
// (null: dismisses). close: an action that closes it (VS Code's isCloseAffordance): in Cancel's place, no Cancel, and
// the first of the others is the primary one (alone, it is)
export function modalButtons(actions: readonly string[], close?: number): ModalButton[] {
  const closes = close !== undefined && close >= 0 && close < actions.length;
  const first = closes && close === 0 ? 1 : 0;
  const buttons: ModalButton[] = actions.map((label, index) => ({ label, index, primary: index === first }))
    .filter((b) => !closes || b.index !== close);
  buttons.push(closes ? { label: actions[close!], index: close!, primary: actions.length === 1 }
    : { label: actions.length ? WORDS.cancel : WORDS.ok, index: null, primary: !actions.length });
  if (buttons.length < 2) return buttons;
  const cancel = buttons.pop()!;
  buttons.splice(1, 0, cancel);
  return buttons.reverse();
}

// Whether a wheel turned over a modal message's text scrolls it (deltaY: the wheel's; box: the text's scroll box, which
// has more than its room only in a short window): while there's more of it that way. Else the wheel is held, as
// anywhere over the dimmed page: what's behind never scrolls
export function wheelScrolls(deltaY: number, box: { scrollTop: number; clientHeight: number; scrollHeight: number }): boolean {
  if (deltaY < 0) return box.scrollTop > 0;
  if (deltaY > 0) return box.scrollTop + box.clientHeight < box.scrollHeight - 1;
  return false;
}

// ---------------------------------------------------------------- a toast's time

// Whether a toast goes once its time is up. As VS Code's: one that's sticky never does (unfolded, until it's folded
// again; core's toastSticky: an error with actions, a task's progress, till it ends); an info or warning with actions
// goes into VS Code's notification centre then, which the app hasn't, so it stays till it's answered or closed. What
// goes: a message with no action, folded
export function toastExpires(d: Extract<Dialog, { kind: "message" | "progress" }>, expanded: boolean): boolean {
  return !expanded && !toastSticky(d) && d.kind === "message" && d.actions.length === 0;
}

// How long a toast has been seen: its time (ms, TOAST_MS's) counts from when it came, only while its page is visible
// (document.visibilityState), so one posted to a page that's hidden is there when it's opened
export class ToastClock {
  private seen = 0;
  private since: number | null;

  constructor(now: number, visible: boolean, private readonly ms: number) {
    this.since = visible ? now : null;
  }

  // Its page shown or hidden
  visible(now: number, on: boolean): void {
    if (on && this.since === null) this.since = now;
    else if (!on && this.since !== null) {
      this.seen += now - this.since;
      this.since = null;
    }
  }

  // Seen afresh from now (it was under the pointer, or had the focus, when it would have gone: VS Code's toast stays)
  again(now: number): void {
    this.seen = 0;
    if (this.since !== null) this.since = now;
  }

  // What's left of its time; null: not counting (its page is hidden)
  left(now: number): number | null {
    return this.since === null ? null : Math.max(0, this.ms - this.seen - (now - this.since));
  }
}

// ---------------------------------------------------------------- what moves, and where

// VS Code's infinite progress bar (a pick list that's busy, a task's toast): a bit 2% wide crossing it in 4 s,
// stretched three times midway (its keyframes, linear)
export const PROGRESS_MS = 4000;
export const PROGRESS_FRAMES: Keyframe[] = [
  { transform: "translateX(0%) scaleX(1)" },
  { transform: "translateX(2500%) scaleX(3)" },
  { transform: "translateX(4900%) scaleX(1)" },
];

// Find a Chat in the app, in place of the title bar's search box (box: where that is, in the window's pixels): its
// field exactly where the box is, as high and as wide, the box's room above it (pad, 4 px at most, so the list's box
// stays in the window); the list under it, centred under it, 6 px wider each side at least (its rows' inset), and at
// least as wide as the quick input elsewhere (600 px, 62% of the window at most; the window less 18 px, 358 px at
// most, at least; and its 2 px border: its rows as readable as VS Code's under its command centre), never out of the
// window. left, top, width: the list's box (its 1 px border in); fieldX: the field from its inside's left edge
export interface TitleBarPlace { left: number; top: number; width: number; pad: number; fieldX: number; fieldWidth: number; fieldHeight: number }
export function titleBarPlace(box: { x: number; y: number; width: number; height: number }, windowWidth: number): TitleBarPlace {
  const pad = Math.max(0, Math.min(4, box.y - 1));
  const usual = Math.min(600, Math.max(0.62 * windowWidth, Math.min(windowWidth - 18, 358))) + 2;
  const width = Math.min(windowWidth, Math.max(box.width + 14, usual));
  const left = Math.max(0, Math.min(windowWidth - width, box.x + box.width / 2 - width / 2));
  return { left, top: box.y - 1 - pad, width, pad, fieldX: box.x - left - 1, fieldWidth: box.width, fieldHeight: box.height };
}
