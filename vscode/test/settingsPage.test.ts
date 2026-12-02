// The app's settings page (webview/util/settingsPage.ts, which components/SettingsPage.tsx draws): the settings the
// app's host sends (appSettings) in sections, in the schema's order, the shell's own only; a field's text as the value
// it sets, refused with VS Code's words where it isn't one the setting takes; VS Code's search; a row the file sets
// (even to its default) shows as set, its gear's Reset Setting on. Pure: no page.

import assert from "node:assert/strict";
import { test } from "node:test";
import { problemWith, SETTINGS, settingProblem, specOf, type SettingSpec } from "../../core/src/app/schema";
import type { AppHostMessage } from "../../core/src/shared/app";
import type { AppTheme } from "../../core/src/shared/theme";
import {
  brokenText, DRAFT_MS, draftsDueIn, fieldText, fieldValue, foundText, keptDrafts, keptProblems, matches, MORE_ACTIONS_TITLE, problemAbout, queriedKey,
  rowTitle, settingMenu, settingSections, type SettingRow, themeLine,
} from "../webview/util/settingsPage";

const spec = (key: string): SettingSpec => specOf(key)!;
const row = (key: string, o: Partial<SettingRow> = {}): SettingRow => ({ spec: spec(key), value: spec(key).default, set: false, ...o });

test("sections follow the schema's order, with the shell's settings only", () => {
  const app = settingSections(SETTINGS, {}, [], "app");
  // (the app's Appearance first, where people look first, though the schema lists it last)
  assert.deepEqual(app.map((s) => s.title), ["Appearance", "General", "Chats", "Notifications", "Usage & limits", "Talpy", "Recap", "Hosts", "Advanced", "App"]);
  const keys = app.flatMap((s) => s.rows.map((r) => r.spec.key));
  const shown = SETTINGS.filter((s) => !s.clients || s.clients.includes("app"));
  assert.deepEqual(keys, [...shown.filter((s) => s.section === "Appearance"), ...shown.filter((s) => s.section !== "Appearance")].map((s) => s.key),
    "the schema's order, Appearance first");
  assert.deepEqual(app[0].rows.map((r) => r.spec.key), ["colorTheme", "titleBar", "trayIcon"]);
  for (const key of ["openIn", "chatPlace", "includeCurrentRemote"]) assert.ok(!keys.includes(key), `${key}: VS Code's only`);
  for (const key of ["markdownApp", "startAtLogin", "colorTheme"]) assert.ok(keys.includes(key), `${key}: the app's`);
  // VS Code's: none of the app's own, so no App section
  const vscode = settingSections(SETTINGS, {}, [], "vscode");
  assert.equal(vscode.at(-1)!.title, "Advanced");
  assert.ok(!vscode.flatMap((s) => s.rows).some((r) => r.spec.key === "markdownApp" || r.spec.key === "startAtLogin"));
  // each row's value: the host's, else the default; and whether the file sets it
  const told = settingSections(SETTINGS, { recentChats: 7 }, ["recentChats"], "app");
  const general = told.find((s) => s.title === "General")!.rows;
  assert.deepEqual(general.slice(0, 2).map((r) => [r.spec.key, r.value, r.set]), [["recentChats", 7, true], ["keepDoneHours", 24, false]]);
  // as VS Code's Settings editor shows a setting: "Section: Title", in the section's words
  assert.deepEqual(rowTitle(general[0]), { category: "General: ", label: "Recent chats" });
});

test("a number outside its range is refused with why", () => {
  const recent = spec("recentChats"); // (a whole number, 0 to 20)
  assert.deepEqual(fieldValue(recent, "21"), { problem: "Value must be less than or equal to 20." });
  assert.deepEqual(fieldValue(recent, "-1"), { problem: "Value must be greater than or equal to 0." });
  assert.deepEqual(fieldValue(recent, "2.5"), { problem: "Value must be an integer." });
  assert.deepEqual(fieldValue(recent, "seven"), { problem: "Value must be a number." });
  assert.deepEqual(fieldValue(recent, ""), { problem: "Value must be a number." });
  assert.deepEqual(fieldValue(recent, " 7 "), { value: 7 });
  assert.deepEqual(fieldValue(spec("chatTextScale"), "1.5"), { value: 1.5 }, "a number that needn't be whole");
  assert.deepEqual(fieldValue(spec("chatTextScale"), "3"), { problem: "Value must be less than or equal to 2." });
  assert.equal(fieldText(recent, 7), "7");
  // a text field: its text, as it is
  assert.deepEqual(fieldValue(spec("soundDone"), " bell "), { value: " bell " });
});

test("a list is one item a line, blank lines dropped", () => {
  const hosts = spec("sshHosts");
  assert.deepEqual(fieldValue(hosts, "box\n\n  lab  \n\n"), { value: ["box", "lab"] });
  assert.deepEqual(fieldValue(hosts, ""), { value: [] });
  assert.deepEqual(fieldValue(hosts, "a\r\nb"), { value: ["a", "b"] });
  assert.equal(fieldText(hosts, ["box", "lab"]), "box\nlab");
  assert.equal(fieldText(hosts, []), "");
});

test("search finds by title, description or key", () => {
  const tokens = row("showTokens");
  assert.ok(matches(tokens, ""), "no search: every row");
  assert.ok(matches(tokens, "tokens"), "its title");
  assert.ok(matches(tokens, "  TOKEN totals "), "its description's words, in any case");
  assert.ok(matches(tokens, "talpyDen.showTokens"), "its id, as VS Code names it");
  assert.ok(matches(tokens, "showtokens"), "its key");
  assert.ok(matches(tokens, "general"), "its section, which its title shows");
  assert.ok(matches(tokens, "week tokens"), "each word, wherever it is");
  assert.ok(!matches(tokens, "tokens hosts"), "a word it hasn't: not it");
  // the app's own words where they differ (awayMinutes: the screen's lock)
  assert.ok(matches(row("awayMinutes"), "locked"));
  // VS Code's count of what it found
  assert.deepEqual([0, 1, 2].map(foundText), ["No Settings Found", "1 Setting Found", "2 Settings Found"]);
  // a link to one setting (Open Settings with its id): the search VS Code puts it in, and the setting it names
  assert.equal(queriedKey("talpyDen.oldChats"), "oldChats");
  assert.equal(queriedKey(""), undefined);
  assert.equal(queriedKey("@ext:talpy-den"), undefined);
  const sections = settingSections(SETTINGS, {}, [], "app");
  const found = sections.flatMap((s) => s.rows).filter((r) => matches(r, "talpyDen.oldChats")).map((r) => r.spec.key);
  assert.deepEqual(found, ["oldChats", "oldChatsDays"], "as VS Code's search: every id it starts");
});

test("a row set to its default shows as set, with Reset", () => {
  const general = settingSections(SETTINGS, { showTokens: true, recentChats: 5 }, ["showTokens"], "app").find((s) => s.title === "General")!;
  const tokens = general.rows.find((r) => r.spec.key === "showTokens")!;
  assert.deepEqual([tokens.value, tokens.set], [true, true], "the file sets it, to its default");
  assert.deepEqual(settingMenu(tokens), [{ id: "reset", label: "Reset Setting", enabled: true }]);
  const recent = general.rows.find((r) => r.spec.key === "recentChats")!;
  assert.deepEqual([recent.value, recent.set], [5, false]);
  assert.deepEqual(settingMenu(recent), [{ id: "reset", label: "Reset Setting", enabled: false }], "nothing to reset");
});

test("a broken settings file: the banner says why, and that nothing changes", () => {
  assert.equal(brokenText("/home/me/.config/talpy-den/settings.json isn't JSON: Unexpected end of JSON input"),
    "settings.json can't be read: /home/me/.config/talpy-den/settings.json isn't JSON: Unexpected end of JSON input. "
    + "Talpy Den uses the defaults and changes nothing until it's fixed.");
  assert.equal(brokenText("it's gone."), "settings.json can't be read: it's gone. Talpy Den uses the defaults and changes nothing until it's fixed.");
});

type Told = Extract<AppHostMessage, { type: "appSettings" }>;
const told = (values: Record<string, unknown>, o: Partial<Told> = {}): Told =>
  ({ type: "appSettings", settings: [...SETTINGS], values, set: [], broken: null, problems: {}, ...o });

// A value set on the page shows at once; until the host tells it back (the file says it, or it's refused) a post about
// something else doesn't flip it back, for DRAFT_MS at most
test("a row's draft stays while its write is on its way; an unrelated post doesn't flip it back", () => {
  const drafts = { showTokens: { value: false, at: 1000 } };
  assert.deepEqual(keptDrafts(drafts, told({ showTokens: true }), 1500, "app"), drafts, "an unrelated post: kept");
  assert.deepEqual(keptDrafts(drafts, told({ showTokens: false }), 1500, "app"), {}, "told back");
  assert.deepEqual(keptDrafts(drafts, told({ showTokens: true }, { problems: { showTokens: "it can't be written" } }), 1500, "app"), {}, "refused");
  assert.deepEqual(keptDrafts(drafts, told({ showTokens: true }), 1000 + DRAFT_MS + 1, "app"), {}, "not told back in time");
  // Reset Setting (undefined): told back as the default
  assert.deepEqual(keptDrafts({ showTokens: { value: undefined, at: 1000 } }, told({ showTokens: true }), 1500, "app"), {});
  assert.deepEqual(keptDrafts({ showTokens: { value: undefined, at: 1000 } }, told({ showTokens: false }), 1500, "app"),
    { showTokens: { value: undefined, at: 1000 } });
});

// The line under the Color theme setting (Task 23; release 4): the theme the app's colours are (appTheme,
// core/src/app/followTheme.ts), and how it came, naming the desktop's mode or the one set here, never saying it follows
// what it doesn't
test("the settings page says which theme the colours are, and how it came", () => {
  const t = (o: Partial<AppTheme>): AppTheme => ({ id: "Dark+", key: "dark-plus", kind: "dark", name: "Dark+", how: "yours", scheme: "dark", ...o });
  assert.equal(themeLine(t({ file: "/s.json" })), "Colors: Dark+, your VS Code theme.");
  assert.equal(themeLine(t({ id: "Light+", key: "light-plus", kind: "light", name: "Light+", how: "partner", scheme: "light", partnerOf: "Dark+" })),
    "Colors: Light+, Dark+'s light partner, for the desktop's light mode.");
  assert.equal(themeLine(t({ id: "Dark Modern", key: "dark", name: "Dark Modern", how: "partner", scheme: "dark", partnerOf: "Light Modern" })),
    "Colors: Dark Modern, Light Modern's dark partner, for the desktop's dark mode.");
  assert.equal(themeLine(t({ id: "Dark 2026", key: "dark-2026", name: "Dark 2026", how: "preferred", why: "Monokai isn't one of VS Code's own themes" })),
    "Colors: Dark 2026, your preferred dark theme, for the desktop's dark mode (Monokai isn't one of VS Code's own themes).");
  assert.equal(themeLine(t({ id: "Visual Studio Dark", key: "dark-vs", name: "Dark (Visual Studio)", how: "preferred" })),
    "Colors: Dark (Visual Studio), your preferred dark theme, for the desktop's dark mode.");
  assert.equal(themeLine(t({ id: "Light 2026", key: "light-2026", kind: "light", name: "Light 2026", how: "default", scheme: "light" })),
    "Colors: Light 2026, VS Code's default light theme, for the desktop's light mode.");
  assert.equal(themeLine(t({ id: "Light 2026", key: "light-2026", kind: "light", name: "Light 2026", how: "default", scheme: "light", why: "no VS Code settings found" })),
    "Colors: Light 2026, VS Code's default light theme, for the desktop's light mode (no VS Code settings found).");
  assert.equal(themeLine(t({ id: "Default High Contrast", key: "hc-black", kind: "hc-dark", name: "Dark High Contrast", how: "default", scheme: "hc-dark" })),
    "Colors: Dark High Contrast, VS Code's default high contrast theme, for the desktop's high contrast.");
  // never "follows"
  for (const how of ["yours", "partner", "preferred", "default"] as const) assert.doesNotMatch(themeLine(t({ how, partnerOf: "Dark+" })), /follow/i);
  // the Color theme setting's Light or Dark: the mode set here, not the desktop's; high contrast is still the desktop's
  for (const how of ["yours", "partner", "preferred", "default"] as const) {
    const line = themeLine(t({ how, partnerOf: "Light+", forced: "dark" }));
    assert.match(line, /dark as set here/, line);
    assert.doesNotMatch(line, /desktop/, line);
  }
  assert.match(themeLine(t({ id: "Default High Contrast", key: "hc-black", kind: "hc-dark", name: "Dark High Contrast", how: "preferred", scheme: "hc-dark", forced: "dark" })),
    /for the desktop's high contrast/);
});

// Why a row's value isn't written stays while it's about what is: gone once the row's value changes (an outside
// change reset the field) or the file is read again as it wasn't (fixed: the host no longer refuses)
test("a row's problem goes once what it was about changes, or the host no longer refuses", () => {
  const broken = told({ showTokens: true, recentChats: 5 }, { broken: "settings.json isn't JSON", problems: { showTokens: "settings.json isn't JSON" } });
  const refused = keptProblems({}, broken);
  assert.deepEqual(Object.keys(refused), ["showTokens"]);
  assert.equal(refused.showTokens.why, "settings.json isn't JSON");
  assert.deepEqual(keptProblems(refused, told({ showTokens: true, recentChats: 5 }, { broken: "settings.json isn't JSON" })), refused, "still broken: kept");
  assert.deepEqual(keptProblems(refused, told({ showTokens: true, recentChats: 5 })), {}, "fixed: gone");
  // the page's own (a number field's): kept through an unrelated post, gone once the value changes outside
  const now = told({ showTokens: true, recentChats: 5 });
  const typed = { recentChats: { why: "Value must be less than or equal to 20.", about: problemAbout("recentChats", now) } };
  assert.deepEqual(keptProblems(typed, told({ showTokens: false, recentChats: 5 })), typed);
  assert.deepEqual(keptProblems(typed, told({ showTokens: true, recentChats: 7 })), {});
});

// The final review's 4b Minor 10: a number setting's bounds are decided once, in the core (core/src/app/schema.ts), and
// the page asks the core in VS Code's words (settingProblem), as its own check said them; the core's refusals keep
// their own words (problemWith: the host's log and its tests'), from the same decision
test("a number's bounds: the core's one check, in VS Code's words for the page", () => {
  const recent = spec("recentChats");
  assert.equal(settingProblem(recent, "seven"), "Value must be a number.");
  assert.equal(settingProblem(recent, 2.5), "Value must be an integer.");
  assert.equal(settingProblem(recent, 21), "Value must be less than or equal to 20.");
  assert.equal(settingProblem(recent, -1), "Value must be greater than or equal to 0.");
  assert.equal(settingProblem(recent, 7), null);
  assert.equal(problemWith(recent, 21), "recentChats must be at most 20", "the core's own words, for its refusals");
  assert.equal(settingProblem(spec("showPet"), "yes"), problemWith(spec("showPet"), "yes"), "the rest: the core's words, as they were");
  // the page's field: what's typed, checked by the core alone
  assert.deepEqual(fieldValue(recent, "21"), { problem: "Value must be less than or equal to 20." });
  assert.deepEqual(fieldValue(recent, "2.5"), { problem: "Value must be an integer." });
  assert.deepEqual(fieldValue(recent, " 12 "), { value: 12 });
});

// 4b's deferred item (Task 11): a value set on the page shows till the host tells it back or refuses it, DRAFT_MS at
// most; a write that brings no post left its draft till the next post. The page asks again when the next one is due
// (draftsDueIn: in how long; none, null)
test("a draft is dropped when it's due even if no post comes", () => {
  assert.equal(draftsDueIn({}, 0), null);
  assert.equal(draftsDueIn({ a: { value: 1, at: 1000 }, b: { value: 2, at: 2000 } }, 2500), DRAFT_MS - 1500, "the oldest's");
  assert.equal(draftsDueIn({ a: { value: 1, at: 0 } }, DRAFT_MS + 5), 0, "due already");
});

// 4b Minor 3: the row's gear is VS Code's settings toolbar's More Actions..., titled with the key of Show Setting Context
// Menu (renderSettingToolbar: appendKeybinding(d(24950) "More Actions... ", "settings.action.showContextMenu"), Shift+F9:
// primary 1091)
test("the gear's title names Shift+F9, as VS Code's", () => {
  assert.equal(MORE_ACTIONS_TITLE, "More Actions... (Shift+F9)");
});
