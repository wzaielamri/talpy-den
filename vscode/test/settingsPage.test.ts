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
  actionAsk, brokenText, CHOICES_WAIT, DRAFT_MS, draftsDueIn, fieldText, fieldValue, foundText, keptDrafts, keptProblems, loadAsk, matches, MORE_ACTIONS_TITLE,
  problemAbout, queriedKey, rowActions, rowChoices, rowKind, rowTitle, rowValue, rowWaits, settingMenu, settingSections, type SettingRow, switchAsk, themeLine,
  toldRow, TYPED_MS, typedWriteMs,
} from "../webview/util/settingsPage";

const spec = (key: string): SettingSpec => specOf(key)!;
const row = (key: string, o: Partial<SettingRow> = {}): SettingRow => ({ spec: spec(key), value: spec(key).default, set: false, ...o });

test("sections follow the schema's order, with the shell's settings only", () => {
  const app = settingSections(SETTINGS, {}, [], "app");
  // (the app's Appearance first, where people look first, though the schema lists it last)
  assert.deepEqual(app.map((s) => s.title), ["Appearance", "General", "Chats", "Notifications", "Usage & limits", "Talpy", "Recap", "Hosts", "Advanced", "App"]);
  const keys = app.flatMap((s) => s.rows.map((r) => r.spec.key));
  // (never one a page of its own edits: Model servers, a list of objects)
  const shown = SETTINGS.filter((s) => (!s.clients || s.clients.includes("app")) && !s.ownPage);
  assert.ok(!keys.includes("modelServers"), "modelServers: the Agents page's");
  // (each section where its first setting is, with its settings in the schema's order: an app's own row of a section of
  // VS Code's, keyboard answers in Chats, is listed with that section)
  const titles = [...new Set(["Appearance", ...shown.map((s) => s.section)])];
  assert.deepEqual(keys, titles.flatMap((t) => shown.filter((s) => s.section === t)).map((s) => s.key), "the schema's order, Appearance first");
  assert.equal(app.find((s) => s.title === "Chats")!.rows.at(-1)!.spec.key, "keyboardAnswers");
  assert.deepEqual(app.find((s) => s.title === "Notifications")!.rows.slice(-6).map((r) => r.spec.key),
    ["phoneWhileAway", "phoneFinished", "phoneDevice", "shortcutGoesToChat", "shortcutTalpyChat", "shortcutKey"], "after the away digest, as the widget's page");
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
  const usage = row("showUsageInStatusBar");
  assert.ok(matches(usage, ""), "no search: every row");
  assert.ok(matches(usage, "usage"), "its title");
  assert.ok(matches(usage, "  5-HOUR plan "), "its description's words, in any case");
  assert.ok(matches(usage, "talpyDen.showUsageInStatusBar"), "its id, as VS Code names it");
  assert.ok(matches(usage, "showusageinstatusbar"), "its key");
  assert.ok(matches(usage, "general"), "its section, which its title shows");
  assert.ok(matches(usage, "plan bar"), "each word, wherever it is");
  assert.ok(!matches(usage, "usage hosts"), "a word it hasn't: not it");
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
  // a link to some settings ("@id:" with their ids, as VS Code's): those alone, the first one's row shown
  const ids = "@id:talpyDen.clickOpens,talpyDen.chatOpensIn";
  assert.deepEqual(sections.flatMap((s) => s.rows).filter((r) => matches(r, ids)).map((r) => r.spec.key), ["clickOpens", "chatOpensIn"]);
  assert.equal(queriedKey(ids), "clickOpens");
});

test("a row set to its default shows as set, with Reset", () => {
  const general = settingSections(SETTINGS, { showUsageInStatusBar: true, recentChats: 5 }, ["showUsageInStatusBar"], "app").find((s) => s.title === "General")!;
  const usage = general.rows.find((r) => r.spec.key === "showUsageInStatusBar")!;
  assert.deepEqual([usage.value, usage.set], [true, true], "the file sets it, to its default");
  assert.deepEqual(settingMenu(usage), [{ id: "reset", label: "Reset Setting", enabled: true }]);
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
  const drafts = { showUsageInStatusBar: { value: false, at: 1000 } };
  assert.deepEqual(keptDrafts(drafts, told({ showUsageInStatusBar: true }), 1500, "app"), drafts, "an unrelated post: kept");
  assert.deepEqual(keptDrafts(drafts, told({ showUsageInStatusBar: false }), 1500, "app"), {}, "told back");
  assert.deepEqual(keptDrafts(drafts, told({ showUsageInStatusBar: true }, { problems: { showUsageInStatusBar: "it can't be written" } }), 1500, "app"), {}, "refused");
  assert.deepEqual(keptDrafts(drafts, told({ showUsageInStatusBar: true }), 1000 + DRAFT_MS + 1, "app"), {}, "not told back in time");
  // Reset Setting (undefined): told back as the default
  assert.deepEqual(keptDrafts({ showUsageInStatusBar: { value: undefined, at: 1000 } }, told({ showUsageInStatusBar: true }), 1500, "app"), {});
  assert.deepEqual(keptDrafts({ showUsageInStatusBar: { value: undefined, at: 1000 } }, told({ showUsageInStatusBar: false }), 1500, "app"),
    { showUsageInStatusBar: { value: undefined, at: 1000 } });
});

// The line under the Color theme setting: the theme the app's colours are (appTheme,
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
  const broken = told({ showUsageInStatusBar: true, recentChats: 5 }, { broken: "settings.json isn't JSON", problems: { showUsageInStatusBar: "settings.json isn't JSON" } });
  const refused = keptProblems({}, broken);
  assert.deepEqual(Object.keys(refused), ["showUsageInStatusBar"]);
  assert.equal(refused.showUsageInStatusBar.why, "settings.json isn't JSON");
  assert.deepEqual(keptProblems(refused, told({ showUsageInStatusBar: true, recentChats: 5 }, { broken: "settings.json isn't JSON" })), refused, "still broken: kept");
  assert.deepEqual(keptProblems(refused, told({ showUsageInStatusBar: true, recentChats: 5 })), {}, "fixed: gone");
  // the page's own (a number field's): kept through an unrelated post, gone once the value changes outside
  const now = told({ showUsageInStatusBar: true, recentChats: 5 });
  const typed = { recentChats: { why: "Value must be less than or equal to 20.", about: problemAbout("recentChats", now) } };
  assert.deepEqual(keptProblems(typed, told({ showUsageInStatusBar: false, recentChats: 5 })), typed);
  assert.deepEqual(keptProblems(typed, told({ showUsageInStatusBar: true, recentChats: 7 })), {});
});

// A number setting's bounds are decided once, in the core (core/src/app/schema.ts), and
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

// The global shortcut's key (the app's): each new key is a bind, on Plasma's Wayland a portal's request (its window,
// and an entry kept in System Settings), so a key half typed ("Super+F") must never be written a second after the last
// key as the other fields are: only as the field is left; and what's wrong with one is said in the page's words, not
// the log's (which name the setting's id)
test("the shortcut's key is written only as its field is left, its problem in the page's words", () => {
  const key = spec("shortcutKey");
  assert.equal(typedWriteMs(key), null, "as it's left");
  assert.equal(typedWriteMs(spec("soundDone")), TYPED_MS, "another text: a second after the last key");
  assert.equal(typedWriteMs(spec("recentChats")), TYPED_MS);
  assert.deepEqual(SETTINGS.filter((s) => s.writeOnLeave).map((s) => s.key), ["shortcutKey"]);
  assert.match(fieldValue(key, "Ctrl+").problem ?? "", /^"Ctrl\+" has an empty part/);
  assert.match(fieldValue(key, "C").problem ?? "", /^"C" would take C from every app/);
  assert.deepEqual(fieldValue(key, "Super+F"), { value: "Super+F" });
  assert.match(problemWith(key, "Ctrl+") ?? "", /^shortcutKey isn't a shortcut: /, "the log's and the import's words keep the id");
});

// A value set on the page shows till the host tells it back or refuses it, DRAFT_MS at
// most; a write that brings no post left its draft till the next post. The page asks again when the next one is due
// (draftsDueIn: in how long; none, null)
test("a draft is dropped when it's due even if no post comes", () => {
  assert.equal(draftsDueIn({}, 0), null);
  assert.equal(draftsDueIn({ a: { value: 1, at: 1000 }, b: { value: 2, at: 2000 } }, 2500), DRAFT_MS - 1500, "the oldest's");
  assert.equal(draftsDueIn({ a: { value: 1, at: 0 } }, DRAFT_MS + 5), 0, "due already");
});

// The row's gear is VS Code's settings toolbar's More Actions..., titled with the key of Show Setting Context
// Menu (renderSettingToolbar: appendKeybinding(d(24950) "More Actions... ", "settings.action.showContextMenu"), Shift+F9:
// primary 1091)
test("the gear's title names Shift+F9, as VS Code's", () => {
  assert.equal(MORE_ACTIONS_TITLE, "More Actions... (Shift+F9)");
});

// Rows the core fills in (core/src/settingRows.ts). Phone device's drop-down: the page asks the core for its
// choices as the row comes into view, and draws the saved value alone, as "Loading…", till they come (the drop-down
// waiting), then the core's
test("a row with choices from the core shows them once told, the saved value kept while they come", () => {
  const phone = settingSections(SETTINGS, { phoneDevice: "aaa" }, ["phoneDevice"], "app").flatMap((s) => s.rows).find((r) => r.spec.key === "phoneDevice")!;
  assert.deepEqual([rowKind(phone.spec), phone.value, phone.set], ["choices", "aaa", true]);
  assert.deepEqual(loadAsk(phone.spec), { type: "settingRow", key: "phoneDevice", act: "load" }, "asked as it comes into view");
  assert.equal(CHOICES_WAIT, "Loading…");
  assert.deepEqual(rowChoices(phone, undefined), [{ value: "aaa", label: CHOICES_WAIT }], "the saved one alone, never its id, till told");
  assert.deepEqual(rowChoices(row("phoneDevice"), undefined), [{ value: "", label: CHOICES_WAIT }], "none saved: not a blank line either");
  assert.equal(rowWaits(phone, undefined), true);
  assert.equal(rowWaits(phone, { busy: false, said: "Sent" }), true, "told by a session that hasn't listed them: still waiting");
  const told = { busy: false, said: "", choices: [{ value: "", label: "Every paired phone that's reachable" }, { value: "aaa", label: "Pixel 8" }] };
  assert.deepEqual(rowChoices(phone, told), told.choices, "the core's, the saved one among them");
  assert.equal(rowWaits(phone, told), false);
  assert.equal(rowWaits(phone, { ...told, busy: true }), true, "while it asks again");
  // told again by a session started anew since (the core restarted): a Send a Test's message brings no choices, and the
  // list stays
  const again = toldRow(told, { busy: false, said: "Sent" });
  assert.deepEqual([again.choices, again.said, again.busy], [told.choices, "Sent", false]);
  assert.deepEqual(toldRow({ value: true, busy: false }, { busy: true, said: "" }).value, true, "a system row's value kept too");
  assert.deepEqual(toldRow(told, { busy: false, said: "", choices: [] }).choices, [], "choices told: as told, none too");
  // the saved one not among them (set elsewhere meanwhile): kept, as it is
  assert.deepEqual(rowChoices({ ...phone, value: "zzz" }, told), [...told.choices, { value: "zzz", label: "zzz" }]);
  // a row of its own enum, or a plain one: nothing asked, never waiting
  for (const key of ["sshUsage", "showUsageInStatusBar", "soundDone"]) {
    assert.equal(loadAsk(spec(key)), null, key);
    assert.equal(rowWaits(row(key), undefined), false, key);
  }
  assert.deepEqual(["sshUsage", "showUsageInStatusBar", "soundDone", "sshHosts", "recentChats"].map((k) => rowKind(spec(k))), ["enum", "bool", "text", "list", "number"]);
});

test("an action's button posts run and shows what the core said under the row", () => {
  const phone = row("phoneDevice");
  const phones = [{ value: "", label: "Every paired phone that's reachable" }];
  assert.deepEqual(rowActions(phone, undefined), [{ id: "phoneTest", label: "Send a Test", disabled: true }], "off till the core told the row (a click would be lost)");
  assert.deepEqual(rowActions(phone, { busy: false, said: "", choices: phones }), [{ id: "phoneTest", label: "Send a Test", disabled: false }]);
  assert.deepEqual(actionAsk(phone, "phoneTest"), { type: "settingRow", key: "phoneDevice", act: "run", id: "phoneTest" });
  assert.deepEqual(rowActions(phone, { busy: true, said: "Sending…", choices: phones }), [{ id: "phoneTest", label: "Send a Test", disabled: true }], "off while it runs");
  assert.deepEqual(rowActions(phone, { busy: false, said: "Sent to Pixel 8", choices: phones }).map((a) => a.disabled), [false]);
  // the hosts' button: asked whether its picker runs as the row comes into view (a session gone since may have left it
  // busy), off till told; its list stays the file's
  const hosts = row("sshHosts");
  assert.deepEqual(loadAsk(hosts.spec), { type: "settingRow", key: "sshHosts", act: "load" });
  assert.deepEqual(rowActions(hosts, undefined), [{ id: "pickHosts", label: "Pick SSH Hosts and Containers…", disabled: true }]);
  assert.deepEqual(rowActions(hosts, { busy: false }).map((a) => a.disabled), [false]);
  assert.deepEqual(rowActions(hosts, { busy: true }).map((a) => a.disabled), [true]);
  assert.deepEqual(rowValue(hosts, { busy: false }), [], "the file's");
  assert.deepEqual(actionAsk(hosts, "pickHosts"), { type: "settingRow", key: "sshHosts", act: "run", id: "pickHosts" });
  assert.deepEqual(rowActions(row("showUsageInStatusBar"), undefined), []);
});

test("a system row has no Reset Setting and no modified bar", () => {
  // (keyboard answers: written into the file by hand, the host would send neither its value nor that it's set; even so)
  const keys = settingSections(SETTINGS, { keyboardAnswers: true }, ["keyboardAnswers"], "app").flatMap((s) => s.rows).find((r) => r.spec.key === "keyboardAnswers")!;
  assert.equal(keys.set, false, "no modified bar");
  assert.deepEqual(settingMenu(keys), [], "no Reset Setting (no gear)");
  assert.equal(rowKind(keys.spec), "bool", "the same checkbox");
  assert.deepEqual(loadAsk(keys.spec), { type: "settingRow", key: "keyboardAnswers", act: "load" });
  assert.equal(rowValue(keys, undefined), undefined, "its value is the core's: none till told");
  assert.equal(rowWaits(keys, undefined), true);
  assert.equal(rowValue(keys, { value: true, busy: false }), true);
  assert.equal(rowWaits(keys, { value: true, busy: false }), false);
  assert.equal(rowWaits(keys, { value: true, busy: true }), true);
  assert.deepEqual(switchAsk(keys, false), { type: "settingRow", key: "keyboardAnswers", act: "set", value: false });
  // a row of the file's keeps its bar and its Reset, its value the file's
  const usage = settingSections(SETTINGS, { showUsageInStatusBar: false }, ["showUsageInStatusBar"], "app").flatMap((s) => s.rows).find((r) => r.spec.key === "showUsageInStatusBar")!;
  assert.deepEqual([usage.set, settingMenu(usage).length, rowValue(usage, { value: true })], [true, 1, false]);
});
