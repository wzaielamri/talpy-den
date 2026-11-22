// The app's settings page (components/SettingsPage.tsx), in place of VS Code's Settings editor: what it shows of the
// settings the app's host sends (appSettings, core/src/app/appHost.ts), and how a field's text becomes the value it
// sets. As VS Code's Settings editor shows a setting: its title with its section ("General: Show tokens"), its
// description, its control; a bar at its left while the file sets it (even to its default), and its gear's Reset
// Setting; VS Code's search ("Search settings", each word in a title, a description or an id; "2 Settings Found") and
// its validation words ("Value must be less than or equal to 20."). Pure: no page.

import { defaultFor, descriptionFor, problemWith, type SettingSpec } from "../../../core/src/app/schema";
import type { Shell } from "./shell";

export interface SettingRow { spec: SettingSpec; value: unknown; set: boolean; problem?: string }

// VS Code's words
export const SEARCH_PLACEHOLDER = "Search settings";
export const MORE_ACTIONS = "More Actions...";
const PREFIX = "talpyDen."; // (a setting's id, as VS Code's settings name it)

// How long after the last key a text or number field's value is written (VS Code's settings editor: its "slow"
// update, SETTING_UPDATE_SLOW_DEBOUNCE; a checkbox, a choice or a list's text is written at once)
export const TYPED_MS = 1000;

// The settings in sections, in the order the schema lists them (each section where its first setting is), only those
// the shell shows; each row's value the host's (the default where it sent none), and whether the file sets it
export function settingSections(settings: readonly SettingSpec[], values: Record<string, unknown>, set: readonly string[], shell: Shell):
    { title: string; rows: SettingRow[] }[] {
  const sections: { title: string; rows: SettingRow[] }[] = [];
  for (const spec of settings) {
    if (spec.clients && !spec.clients.includes(shell)) continue;
    let section = sections.find((s) => s.title === spec.section);
    if (!section) sections.push((section = { title: spec.section, rows: [] }));
    const told = Object.prototype.hasOwnProperty.call(values, spec.key) ? values[spec.key] : undefined;
    section.rows.push({ spec, value: told === undefined ? defaultFor(spec, shell) : told, set: set.includes(spec.key) });
  }
  return sections;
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

// A field's text as the value it sets, or why it can't be (VS Code's validation words for a number; the core's for
// anything else the setting doesn't take): a number field's, a list's (one item a line, blank lines dropped, each
// trimmed), a text field's (as it is)
export function fieldValue(spec: SettingSpec, text: string): { value?: unknown; problem?: string } {
  let value: unknown = text;
  if (spec.type === "integer" || spec.type === "number") {
    const t = text.trim();
    if (!NUMBER.test(t)) return { problem: "Value must be a number." };
    const n = Number(t);
    if (!Number.isFinite(n)) return { problem: "Value must be a number." };
    if (spec.type === "integer" && !Number.isInteger(n)) return { problem: "Value must be an integer." };
    if (spec.minimum !== undefined && n < spec.minimum) return { problem: `Value must be greater than or equal to ${spec.minimum}.` };
    if (spec.maximum !== undefined && n > spec.maximum) return { problem: `Value must be less than or equal to ${spec.maximum}.` };
    value = n;
  } else if (spec.type === "array") {
    value = text.split(/\r?\n/).map((line) => line.trim()).filter((line) => line !== "");
  } else if (spec.type === "boolean") {
    value = text === "true";
  }
  const problem = problemWith(spec, value);
  return problem === null ? { value } : { problem };
}

// Whether a row is one the search finds: each of its words (any case) in the row's title (with its section, as it
// shows), its description (VS Code's, or the app's where they differ) or its id ("talpyDen.showTokens"); no words, all
export function matches(row: SettingRow, query: string): boolean {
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

// The setting a search names by its id ("talpyDen.oldChats": Open Settings on one setting, a link of the dashboard's),
// else undefined
export function queriedKey(query: string): string | undefined {
  const named = query.trim();
  return named.startsWith(PREFIX) && named.length > PREFIX.length && !/\s/.test(named) ? named.slice(PREFIX.length) : undefined;
}

// The row's gear's menu (VS Code's settings editor's: Reset Setting, on while the file sets it)
export function settingMenu(row: SettingRow): { id: "reset"; label: string; enabled: boolean }[] {
  return [{ id: "reset", label: "Reset Setting", enabled: row.set }];
}

// The banner over a settings file that can't be read (why: SettingsFile.broken)
export function brokenText(why: string): string {
  return `settings.json can't be read: ${why.trim().replace(/\.$/, "")}. Talpy Den uses the defaults and changes nothing until it's fixed.`;
}

// The description a shell's page shows for a row
export function rowDescription(row: SettingRow, shell: Shell): string {
  return descriptionFor(row.spec, shell);
}
