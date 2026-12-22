// The app's settings page (components/SettingsPage.tsx), in place of VS Code's Settings editor: what it shows of the
// settings the app's host sends (appSettings, core/src/app/appHost.ts), and how a field's text becomes the value it
// sets. As VS Code's Settings editor shows a setting: its title with its section ("General: Recent chats"), its
// description, its control; a bar at its left while the file sets it (even to its default), and its gear's Reset
// Setting; VS Code's search ("Search settings", each word in a title, a description or an id; "2 Settings Found") and
// its validation words ("Value must be less than or equal to 20."). The rows the core fills in (the phones'
// choices, the buttons under a row, a system row's value: core/src/settingRows.ts) are drawn from what it tells
// (settingRow), and the page keeps no logic of theirs. Pure: no page.

import { defaultFor, descriptionFor, type SettingAction, type SettingSpec, settingProblem } from "../../../core/src/app/schema";
import type { AppHostMessage } from "../../../core/src/shared/app";
import type { HostMessage, SettingChoice, WebviewMessage } from "../../../core/src/shared/types";
import type { AppTheme } from "../../../core/src/shared/theme";
import type { Shell } from "./shell";

export interface SettingRow { spec: SettingSpec; value: unknown; set: boolean; problem?: string }

// VS Code's words
export const SEARCH_PLACEHOLDER = "Search settings";
export const MORE_ACTIONS = "More Actions...";
// (the row's gear as VS Code's settings toolbar titles it: More Actions... with the key of Show Setting Context Menu,
// Shift+F9, which opens it on the row with the keyboard: renderSettingToolbar, settings.action.showContextMenu)
export const MORE_ACTIONS_TITLE = `${MORE_ACTIONS} (Shift+F9)`;
export const CLEAR_SEARCH = "Clear Settings Search Input";
// (VS Code 1.147's Settings, a modal over its window: its title's close, Close Modal Editor with its key, Escape; the
// app's page isn't a modal editor, so VS Code's Close, with that key, as VS Code writes a key after a title)
export const CLOSE = "Close (Escape)";
export const MODIFIED = "The setting has been configured in the current scope."; // (the bar's hover)
const PREFIX = "talpyDen."; // (a setting's id, as VS Code's settings name it)

// How long after the last key a field's text is written: a number's, a text's, a list's (VS Code's settings editor: its
// "slow" update, SETTING_UPDATE_SLOW_DEBOUNCE); a checkbox or a choice is written as it's set
export const TYPED_MS = 1000;

// How long after the last key a field of spec's is written: TYPED_MS, or null for one written only as it's left (the
// global shortcut's key: schema.ts writeOnLeave)
export function typedWriteMs(spec: SettingSpec): number | null {
  return spec.writeOnLeave ? null : TYPED_MS;
}

// How long a value set on the page shows while the host hasn't told it back (its write on its way)
export const DRAFT_MS = 3000;

type Told = Extract<AppHostMessage, { type: "appSettings" }>;

// The line under the Color theme setting in the app (VS Code's settings editor has none; its theme is its
// own): the theme the app's colours are (appTheme), and how it came: your VS Code theme; its partner, for the desktop's
// mode or the mode set here (the setting's Light or Dark: forced); your preferred theme for it, or VS Code's default for
// it; and why, where VS Code's settings name a theme it doesn't ship, or give none
const THEME_WORD: Record<AppTheme["scheme"], string> = { dark: "dark", light: "light", "hc-dark": "high contrast", "hc-light": "light high contrast" };
const MODE_WORD: Record<AppTheme["scheme"], string> = { dark: "dark mode", light: "light mode", "hc-dark": "high contrast", "hc-light": "high contrast" };
export function themeLine(theme: AppTheme): string {
  const why = theme.why ? ` (${theme.why})` : "";
  // (high contrast is the desktop's whatever is set here)
  const forced = theme.forced && (theme.scheme === "dark" || theme.scheme === "light") ? `${theme.scheme} as set here` : undefined;
  const mode = forced ?? `for the desktop's ${MODE_WORD[theme.scheme]}`;
  switch (theme.how) {
    case "yours":
      return forced ? `Colors: ${theme.name}, your VS Code theme, ${forced}${why}.` : `Colors: ${theme.name}, your VS Code theme${why}.`;
    case "partner":
      return `Colors: ${theme.name}, ${theme.partnerOf}'s ${THEME_WORD[theme.scheme]} partner, ${mode}${why}.`;
    case "preferred":
      return `Colors: ${theme.name}, your preferred ${THEME_WORD[theme.scheme]} theme, ${mode}${why}.`;
    case "default":
      return `Colors: ${theme.name}, VS Code's default ${THEME_WORD[theme.scheme]} theme, ${mode}${why}.`;
  }
}

// The sections shown before the others, where people look first (the app's Appearance: its Color theme),
// though the schema lists their settings after VS Code's
export const FIRST_SECTIONS: readonly string[] = ["Appearance"];

// The settings in sections, in the order the schema lists them (each section where its first setting is; those of
// FIRST_SECTIONS first), only those the shell shows, never one a page of its own edits (ownPage: a list of objects,
// which no row's control takes); each row's value the host's (the default where it sent none), and whether the file
// sets it (a system row's never: its value is the core's, rowValue)
export function settingSections(settings: readonly SettingSpec[], values: Record<string, unknown>, set: readonly string[], shell: Shell):
    { title: string; rows: SettingRow[] }[] {
  const sections: { title: string; rows: SettingRow[] }[] = [];
  for (const spec of settings) {
    if ((spec.clients && !spec.clients.includes(shell)) || spec.ownPage) continue;
    let section = sections.find((s) => s.title === spec.section);
    if (!section) sections.push((section = { title: spec.section, rows: [] }));
    const told = Object.prototype.hasOwnProperty.call(values, spec.key) ? values[spec.key] : undefined;
    section.rows.push({ spec, value: told === undefined ? defaultFor(spec, shell) : told, set: !spec.system && set.includes(spec.key) });
  }
  const first = (title: string) => (FIRST_SECTIONS.includes(title) ? FIRST_SECTIONS.indexOf(title) : FIRST_SECTIONS.length);
  return sections.map((s, i) => ({ s, i })).sort((a, b) => first(a.s.title) - first(b.s.title) || a.i - b.i).map(({ s }) => s);
}

// The sections (titles, in order) shown before Agents: those before Chats
export function agentsAt(titles: readonly string[]): string[] {
  const chats = titles.indexOf("Chats");
  return titles.slice(0, chats < 0 ? titles.length : chats);
}

// A row's title as VS Code's Settings editor shows a setting's: its category ("General: "), then its label, both bold
export function rowTitle(row: SettingRow): { category: string; label: string } {
  return { category: `${row.spec.section}: `, label: row.spec.title };
}

// The text a field shows for a value: a number as it is, a list one item a line
export function fieldText(spec: SettingSpec, value: unknown): string {
  if (spec.type === "array") return Array.isArray(value) ? value.map(String).join("\n") : "";
  return value === undefined || value === null ? "" : String(value);
}

const NUMBER = /^[+-]?(\d+\.?\d*|\.\d+)(e[+-]?\d+)?$/i;

// A field's text as the value it sets, or why it can't be, as the core decides it (settingProblem: VS Code's validation
// words for a number, the core's for anything else the setting doesn't take): a number field's (what isn't a number
// as it's typed, the core's to refuse), a list's (one item a line, blank lines dropped, each trimmed), a text field's
// (as it is)
export function fieldValue(spec: SettingSpec, text: string): { value?: unknown; problem?: string } {
  let value: unknown = text;
  if (spec.type === "integer" || spec.type === "number") {
    const t = text.trim();
    value = NUMBER.test(t) ? Number(t) : t;
  } else if (spec.type === "array") {
    value = text.split(/\r?\n/).map((line) => line.trim()).filter((line) => line !== "");
  } else if (spec.type === "boolean") {
    value = text === "true";
  }
  const problem = settingProblem(spec, value);
  return problem === null ? { value } : { problem };
}

// Whether a row is one the search finds: each of its words (any case) in the row's title (with its section, as it
// shows), its description (VS Code's, or the app's where they differ) or its id ("talpyDen.recentChats"); no words, all;
// "@id:" and ids with commas (as VS Code's: "@id:talpyDen.clickOpens,talpyDen.chatOpensIn"), those settings alone
export function matches(row: SettingRow, query: string): boolean {
  const ids = idsOf(query);
  if (ids) return ids.includes(PREFIX + row.spec.key);
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return true;
  const { category, label } = rowTitle(row);
  const spec = row.spec;
  const places = [category + label, spec.description, spec.descriptionApp ?? "", PREFIX + spec.key].map((p) => p.toLowerCase());
  return words.every((word) => places.some((place) => place.includes(word)));
}

// What VS Code's search box says it found
export function foundText(count: number): string {
  return count === 0 ? "No Settings Found" : count === 1 ? "1 Setting Found" : `${count} Settings Found`;
}

// The setting a search names by its id ("talpyDen.oldChats": Open Settings on one setting, a link of the dashboard's;
// "@id:" with ids: the first one's), else undefined
export function queriedKey(query: string): string | undefined {
  const named = idsOf(query)?.[0] ?? query.trim();
  return named.startsWith(PREFIX) && named.length > PREFIX.length && !/\s/.test(named) ? named.slice(PREFIX.length) : undefined;
}

function idsOf(query: string): string[] | undefined {
  const q = query.trim();
  return q.startsWith("@id:") ? q.slice(4).split(",").map((id) => id.trim()).filter(Boolean) : undefined;
}

// The row's gear's menu (VS Code's settings editor's: Reset Setting, on while the file sets it); a system row's none
// (nothing of the file's to reset: the page draws no gear)
export function settingMenu(row: SettingRow): { id: "reset"; label: string; enabled: boolean }[] {
  return row.spec.system ? [] : [{ id: "reset", label: "Reset Setting", enabled: row.set }];
}

// ---------------------------------------------------------------- rows the core fills in (core/src/settingRows.ts)

// A row as the core last told it (settingRow): its choices, a system row's value, what its last ask came to (said),
// whether one runs (busy); and what the page asks of it
export type LiveRow = Omit<Extract<HostMessage, { type: "settingRow" }>, "type" | "key">;
export type RowAsk = Extract<WebviewMessage, { type: "settingRow" }>;

// A row's control: a checkbox, VS Code's drop-down (its enum's choices, or those the core gives), a list's text (one
// item a line), a text field, a number field
export type RowKind = "bool" | "enum" | "choices" | "list" | "text" | "number";
export function rowKind(spec: SettingSpec): RowKind {
  if (spec.type === "boolean") return "bool";
  if (spec.enum) return "enum";
  if (spec.choicesFrom) return "choices";
  return spec.type === "array" ? "list" : spec.type === "string" ? "text" : "number";
}

// A row as the core tells it again: its choices and value kept from before when the message brings none (one from a
// session started anew since, which knows neither yet, as a Send a Test's), what it said and whether it runs as told
export function toldRow(was: LiveRow | undefined, m: LiveRow): LiveRow {
  return { choices: m.choices ?? was?.choices, value: m.value ?? was?.value, said: m.said, busy: m.busy };
}

// What the page asks the core for as the row comes into view (its choices, a system row's value, whether one of its
// buttons' asks runs), or null: nothing
export function loadAsk(spec: SettingSpec): RowAsk | null {
  return spec.choicesFrom || spec.system || spec.actions?.length ? { type: "settingRow", key: spec.key, act: "load" } : null;
}

// The drop-down's line while the core hasn't told its choices yet (never the saved value as it is: an id, or nothing)
export const CHOICES_WAIT = "Loading…";

// The drop-down's choices: the core's once told (with the saved value, if they lack it, as it is); till then the saved
// value alone, as CHOICES_WAIT
export function rowChoices(row: SettingRow, live: LiveRow | undefined): SettingChoice[] {
  const saved = String(row.value ?? "");
  const choices = live?.choices;
  if (!choices) return [{ value: saved, label: CHOICES_WAIT }];
  return choices.some((c) => c.value === saved) ? choices : [...choices, { value: saved, label: saved }];
}

// The row's value: a system row's the core's (undefined till told), any other the file's
export function rowValue(row: SettingRow, live: LiveRow | undefined): unknown {
  return row.spec.system ? live?.value : row.value;
}

// Whether the row waits for the core: one it asks something of, till told (a choices row, till told its choices; a
// system row, its value) and while an ask runs
export function rowWaits(row: SettingRow, live: LiveRow | undefined): boolean {
  const spec = row.spec;
  return loadAsk(spec) !== null &&
    (!live || live.busy === true || (spec.system === true && live.value === undefined) || (spec.choicesFrom !== undefined && live.choices === undefined));
}

// The row's buttons, under its control: each off while the row waits (an ask of it runs, or the core hasn't told it
// yet: a click then would be lost)
export function rowActions(row: SettingRow, live: LiveRow | undefined): { id: SettingAction["id"]; label: string; disabled: boolean }[] {
  return (row.spec.actions ?? []).map((a) => ({ id: a.id, label: a.label, disabled: live?.busy === true || rowWaits(row, live) }));
}

// What a button posts, and a system row's switch
export function actionAsk(row: SettingRow, id: SettingAction["id"]): RowAsk {
  return { type: "settingRow", key: row.spec.key, act: "run", id };
}
export function switchAsk(row: SettingRow, value: boolean): RowAsk {
  return { type: "settingRow", key: row.spec.key, act: "set", value };
}

// The banner over a settings file that can't be read (why: SettingsFile.broken)
export function brokenText(why: string): string {
  return `settings.json can't be read: ${why.trim().replace(/\.$/, "")}. Talpy Den uses the defaults and changes nothing until it's fixed.`;
}

// The description a shell's page shows for a row
export function rowDescription(row: SettingRow, shell: Shell): string {
  return descriptionFor(row.spec, shell);
}

// ---------------------------------------------------------------- what the page holds between the host's posts

// A value set on the page (undefined: Reset Setting), and when (performance.now())
export interface Draft { value: unknown; at: number }

// The drafts a post of the host's keeps: each until the host tells it back (the file says it: Reset's as the default)
// or refuses it, DRAFT_MS at most; a post about something else, which may come before its write is done, doesn't
// flip the row back
export function keptDrafts(drafts: Record<string, Draft>, told: Told, now: number, shell: Shell): Record<string, Draft> {
  const kept: Record<string, Draft> = {};
  for (const [key, draft] of Object.entries(drafts)) {
    const spec = told.settings.find((s) => s.key === key);
    const value = (v: unknown) => JSON.stringify(v === undefined && spec ? defaultFor(spec, shell) : v);
    const back = value(told.values[key]) === value(draft.value);
    if (!back && !(key in told.problems) && now - draft.at <= DRAFT_MS) kept[key] = draft;
  }
  return kept;
}

// In how long the next draft is due (DRAFT_MS after it was set; 0: now), so the page drops it then even when no post of
// the host's comes (a write that brings none); null: no draft
export function draftsDueIn(drafts: Record<string, Draft>, now: number): number | null {
  const ats = Object.values(drafts).map((d) => d.at);
  return ats.length ? Math.max(0, Math.min(...ats) + DRAFT_MS - now) : null;
}

// Why a row's value isn't written (the page's own check, or the host's refusal), and what it was about: the row's value
// as the host told it, and why the file couldn't be read, then
export interface Problem { why: string; about: string }

export function problemAbout(key: string, told: Told): string {
  return JSON.stringify([told.values[key] ?? null, told.broken]);
}

// The problems a post of the host's keeps: those still about what is (the row's value, the file's state), and the
// refusals it brings; one whose value changed (an outside change reset the field) or whose file was fixed goes
export function keptProblems(problems: Record<string, Problem>, told: Told): Record<string, Problem> {
  const kept: Record<string, Problem> = {};
  for (const [key, problem] of Object.entries(problems)) if (problem.about === problemAbout(key, told)) kept[key] = problem;
  for (const [key, why] of Object.entries(told.problems)) kept[key] = { why, about: problemAbout(key, told) };
  return kept;
}
