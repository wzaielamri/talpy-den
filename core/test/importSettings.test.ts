// The one-time import (core/src/app/importSettings.ts): every test runs in a temp home with its own XDG folders, so
// nothing here reads or writes the real Talpy Den, VS Code or Claude files.

import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { test } from "node:test";
import { importCounts, importOnce, plasmaFile, stripJsonc, vscodeFiles } from "../src/app/importSettings";
import { PLASMA_DEFAULTS, PLASMA_KEYS } from "../src/app/plasmaKeys";
import { defaultFor, specOf } from "../src/app/schema";
import { SettingsFile, settingsPath } from "../src/app/settingsFile";
import { StateFile, statePath } from "../src/app/stateFile";
import { repoPath } from "./support/repo";

function world() {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "talpy-import-"));
  const env = { HOME: home, XDG_CONFIG_HOME: path.join(home, ".config"), XDG_STATE_HOME: path.join(home, ".local", "state") };
  const lines: string[] = [];
  const log = (m: string) => { lines.push(m); };
  const write = (file: string, text: string) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text); };
  const plasma = (values: Record<string, unknown>) => write(plasmaFile(env), JSON.stringify({ at: 1, by: "w", values }));
  const vscode = (text: string, edition = "Code") => write(path.join(env.XDG_CONFIG_HOME, edition, "User", "settings.json"), text);
  const open = () => {
    const settings = new SettingsFile(settingsPath(env), "app", log);
    const state = new StateFile(statePath(env), log);
    return { settings, state };
  };
  const run = () => {
    const { settings, state } = open();
    try { return { ...importOnce({ settings, state, env, log }), settings, state }; } finally { settings.dispose(); }
  };
  const read = (file: string) => JSON.parse(fs.readFileSync(file, "utf8")) as Record<string, unknown>;
  return { env, lines, plasma, vscode, run, open, write, read, done: () => fs.rmSync(home, { recursive: true, force: true }) };
}

test("Plasma's values come over under the app's names", () => {
  const w = world();
  try {
    w.plasma({ paneTextPercent: 120, paneFont: "desktop", openChatsIn: "vscode", sshHosts: "a@one, b@two,, ", playful: false, recentChats: 9 });
    const r = w.run();
    const s = w.read(settingsPath(w.env));
    assert.equal(s.chatTextScale, 1.2);
    assert.equal(s.chatFont, "ui");
    assert.equal(s.reopenIn, "claudeCode");
    assert.deepEqual(s.sshHosts, ["a@one", "b@two"]);
    assert.equal(s.talpyLevel, "quiet", "Playful Talpy off: quiet");
    assert.equal(s.recentChats, 9);
    assert.equal(r.plasma, 6);
    assert.equal(r.vscode, 0);
    assert.deepEqual([...r.keys].sort(), ["chatFont", "chatTextScale", "recentChats", "reopenIn", "sshHosts", "talpyLevel"]);
    assert.deepEqual(Object.keys(s).sort(), [...r.keys].sort(), "nothing else written");
  } finally { w.done(); }
});

// Playful Talpy on or off, from before there were levels: Plasma's and VS Code's become Talpy level (on playful, off
// quiet; Plasma's on is the app's default too: nothing written); VS Code's own Talpy level wins over its old Playful Talpy
test("Playful Talpy on or off comes over as Talpy's level", () => {
  for (const [plasma, vscode, level] of [
    [true, undefined, undefined], [false, undefined, "quiet"], [undefined, '{"talpyDen.playfulTalpy": false}', "quiet"],
    [undefined, '{"talpyDen.playfulTalpy": true}', "playful"],
    [undefined, '{"talpyDen.playfulTalpy": false, "talpyDen.talpyLevel": "still"}', "still"],
  ] as const) {
    const w = world();
    try {
      if (plasma !== undefined) w.plasma({ playful: plasma });
      if (vscode !== undefined) w.vscode(vscode);
      w.run();
      const s = fs.existsSync(settingsPath(w.env)) ? w.read(settingsPath(w.env)) : {};
      assert.deepEqual([s.talpyLevel, s.playfulTalpy], [level, undefined], JSON.stringify([plasma, vscode]));
    } finally { w.done(); }
  }
});

test("the side questions' model and the games' bests go to the app's state", () => {
  const w = world();
  try {
    w.plasma({ notAKey: 1, iconBlink: false, focusView: true, newChatInVscode: true, sideQuestionModel: "haiku", sideQuestionsOpen: true, runBest: 120, digBest: 7 });
    w.run();
    const s = w.read(statePath(w.env));
    assert.equal(s["talpyDen.sideQuestions.pick"], "haiku");
    assert.equal(s["talpyDen.sideQuestions.open"], true);
    assert.equal(s["talpyDen.runBest"], 120);
    assert.equal(s["talpyDen.digBest"], 7);
  } finally { w.done(); }
});

test("VS Code's settings.json with comments and trailing commas is read", () => {
  const w = world();
  try {
    w.vscode('{\n  // the editor\n  "editor.fontSize": 14, /* x */\n  "talpyDen.recentChats": 8,\n  "talpyDen.sshHosts": ["x@y", "//not a comment"],\n}\n');
    const r = w.run();
    const s = w.read(settingsPath(w.env));
    assert.equal(s.recentChats, 8);
    assert.deepEqual(s.sshHosts, ["x@y", "//not a comment"]);
    assert.equal(r.vscode, 2);
    assert.equal(r.plasma, 0);
  } finally { w.done(); }
  assert.equal(stripJsonc('{"a": "b, }", /* c */ "d": [1,2,],}'), '{"a": "b, }",   "d": [1,2]}');
});

test("Plasma's wins where both set a key and its value isn't main.xml's default", () => {
  const w = world();
  try {
    w.plasma({ recentChats: 9 });
    w.vscode('{"talpyDen.recentChats": 3}');
    const r = w.run();
    assert.equal(w.read(settingsPath(w.env)).recentChats, 9);
    assert.equal(r.plasma, 1);
    assert.equal(r.vscode, 0);
  } finally { w.done(); }
});

test("a key Plasma left at its default takes VS Code's value", () => {
  const w = world();
  try {
    w.plasma({ recentChats: PLASMA_DEFAULTS.recentChats, chatPets: 2 });
    w.vscode('{"talpyDen.recentChats": 3}');
    const r = w.run();
    const s = w.read(settingsPath(w.env));
    assert.equal(s.recentChats, 3);
    assert.equal(s.chatPets, 2);
    assert.equal(r.vscode, 1);
    assert.equal(r.plasma, 1);
  } finally { w.done(); }
});

test("each key is imported once: a key added later is imported then, one set since isn't touched", async () => {
  const w = world();
  try {
    w.plasma({ recentChats: 9, chatPets: 2 });
    w.run();
    // (the user changes recentChats in the app, Plasma changes again, and a key it didn't have comes)
    const { settings, state } = w.open();
    await settings.update("recentChats", 4);
    await settings.update("chatPets", undefined);
    settings.dispose();
    void state;
    w.plasma({ recentChats: 12, chatPets: 3, showPet: false });
    const r = w.run();
    const s = w.read(settingsPath(w.env));
    assert.equal(s.recentChats, 4, "set since: untouched");
    assert.equal("chatPets" in s, false, "imported once, even if unset since");
    assert.equal(s.showPet, false, "a key added later comes then");
    assert.deepEqual(r.keys, ["showPet"]);
    assert.ok((w.read(statePath(w.env))["app.imported"] as string[]).includes("recentChats"));
    // (a key the app was given a value for before the first import is left alone)
    const w2 = world();
    try {
      w2.write(settingsPath(w2.env), '{"recentChats": 2}');
      w2.plasma({ recentChats: 9 });
      w2.run();
      assert.equal(w2.read(settingsPath(w2.env)).recentChats, 2);
    } finally { w2.done(); }
  } finally { w.done(); }
});

test("a value the schema refuses is skipped, and the log has its key only", () => {
  const w = world();
  try {
    w.plasma({ recentChats: "SECRET-VALUE", paneTextPercent: 5000, paneFont: "SECRET-FONT", sshHosts: 7 });
    w.vscode('{"talpyDen.chatPets": "SECRET-TEXT"}');
    const r = w.run();
    assert.equal(fs.existsSync(settingsPath(w.env)) ? Object.keys(w.read(settingsPath(w.env))).length : 0, 0);
    assert.equal(r.plasma + r.vscode, 0);
    const said = w.lines.join("\n");
    assert.match(said, /recentChats/);
    assert.match(said, /chatPets/);
    assert.doesNotMatch(said, /SECRET|5000/);
  } finally { w.done(); }
});

test("VS Code's model servers come over without the items the app doesn't take, said by key and count alone", () => {
  const w = world();
  try {
    const lab = { name: "Lab", url: "https://llm.example.org/v1" };
    w.vscode(JSON.stringify({ "talpyDen.modelServers": [lab, { name: "Keyed", url: "https://other.example.org/v1", key: "SECRET-KEY" }] }));
    w.run();
    assert.deepEqual(w.read(settingsPath(w.env)).modelServers, [lab]);
    const said = w.lines.join("\n");
    assert.match(said, /modelServers: 1 item/);
    assert.doesNotMatch(said, /SECRET|other\.example/);
  } finally { w.done(); }
});

test("VS Code's model servers with no item the app takes are skipped, not brought over as the default; the count is said", () => {
  const w = world();
  try {
    w.vscode(JSON.stringify({ "talpyDen.modelServers": [{ name: "Keyed", url: "https://other.example.org/v1", key: "SECRET-KEY" }, "https://text.example.org"] }));
    const r = w.run();
    assert.deepEqual({ vscode: r.vscode, keys: r.keys }, { vscode: 0, keys: [] });
    assert.equal(fs.existsSync(settingsPath(w.env)) && "modelServers" in w.read(settingsPath(w.env)), false, "nothing written");
    const said = w.lines.join("\n");
    assert.match(said, /modelServers: 2 items/);
    assert.doesNotMatch(said, /SECRET|example/);
  } finally { w.done(); }
});

test("VS Code's agents and agent commands come over entry by entry: the ones the app takes, the others left out by count", () => {
  const w = world();
  try {
    w.vscode(JSON.stringify({ "talpyDen.agents": { cline: true, goose: false, kimi: "SECRET-YES", "*": true },
                              "talpyDen.agentCommands": { gemini: ["/opt/gemini/bin/gemini", "--acp"], goose: "SECRET-COMMAND --acp" } }));
    w.run();
    const file = w.read(settingsPath(w.env));
    assert.deepEqual([file.agents, file.agentCommands], [{ cline: true, goose: false }, { gemini: ["/opt/gemini/bin/gemini", "--acp"] }]);
    const said = w.lines.join("\n");
    assert.match(said, /agents: 2 items/);
    assert.match(said, /agentCommands: 1 item/);
    assert.doesNotMatch(said, /SECRET/);
    // (none it takes: skipped, never the default written)
    const v = world();
    try {
      v.vscode(JSON.stringify({ "talpyDen.agentCommands": { goose: "goose --acp" } }));
      assert.equal(v.run().vscode, 0);
      assert.equal(fs.existsSync(settingsPath(v.env)) && "agentCommands" in v.read(settingsPath(v.env)), false, "nothing written");
      assert.match(v.lines.join("\n"), /agentCommands: 1 item it doesn't take left out, none left; skipped/);
    } finally { v.done(); }
  } finally { w.done(); }
});

test("no source: nothing, no error", () => {
  const w = world();
  try {
    const r = w.run();
    assert.deepEqual({ plasma: r.plasma, vscode: r.vscode, keys: r.keys }, { plasma: 0, vscode: 0, keys: [] });
    assert.equal(fs.existsSync(settingsPath(w.env)), false);
    // (sources that aren't usable: not JSON, no values, not an object)
    w.write(plasmaFile(w.env), "{ nope");
    w.vscode("not json at all");
    assert.equal(w.run().plasma, 0);
    w.write(plasmaFile(w.env), JSON.stringify({ at: 1, by: "x" }));
    assert.equal(w.run().plasma, 0);
    w.write(plasmaFile(w.env), "[1]");
    assert.equal(w.run().plasma, 0);
    assert.equal(w.lines.some((l) => /nope|not json at all/.test(l)), false, "no file content in the log");
  } finally { w.done(); }
});

test("the files read are never written", () => {
  const w = world();
  try {
    w.plasma({ recentChats: 9, runBest: 5 });
    w.vscode('{"talpyDen.chatPets": 3, // c\n}');
    const files = [plasmaFile(w.env), vscodeFiles(w.env)[0]];
    const old = new Date(2020, 1, 1);
    for (const f of files) fs.utimesSync(f, old, old);
    const before = files.map((f) => [fs.readFileSync(f, "utf8"), fs.statSync(f).mtimeMs]);
    w.run();
    w.run();
    assert.deepEqual(files.map((f) => [fs.readFileSync(f, "utf8"), fs.statSync(f).mtimeMs]), before);
  } finally { w.done(); }
});

test("the files are where the widget and VS Code keep them", () => {
  assert.equal(plasmaFile({ XDG_STATE_HOME: "/s", HOME: "/h" }), "/s/talpy-den/settings.json");
  assert.equal(plasmaFile({ HOME: "/h" }), "/h/.local/state/talpy-den/settings.json");
  assert.equal(vscodeFiles({ HOME: "/h" })[3], "/h/.config/VSCodium/User/settings.json");
  assert.deepEqual(vscodeFiles({ XDG_CONFIG_HOME: "/c" }),
    ["Code", "Code - Insiders", "Code - OSS", "VSCodium"].map((e) => `/c/${e}/User/settings.json`));
});

test("PLASMA_DEFAULTS is main.xml's defaults, typed as the widget's config_defaults types them", () => {
  const xml = fs.readFileSync(repoPath("package", "contents", "config", "main.xml"), "utf8");
  const found = [...xml.matchAll(/<entry name="(\w+)" type="(\w+)">([\s\S]*?)<\/entry>/g)].map((m) => {
    const text = (/<default>([^<]*)<\/default>/.exec(m[3])?.[1] ?? "").trim();
    return [m[1], m[2] === "Bool" ? text === "true" : m[2] === "Int" ? (text ? parseInt(text, 10) : 0) : text] as const;
  });
  assert.deepEqual(Object.keys(PLASMA_DEFAULTS).sort(), Object.keys(PLASMA_KEYS).sort());
  for (const [name, value] of found) assert.strictEqual(PLASMA_DEFAULTS[name], value, `${name}'s default`);
  assert.equal(found.length, Object.keys(PLASMA_DEFAULTS).length);
});

test("Plasma's defaults that are the app's own write nothing; one that isn't (the Recap's currency) is what you saw, kept", () => {
  const w = world();
  try {
    // (every key at main.xml's default)
    w.plasma({ ...PLASMA_DEFAULTS });
    const r = w.run();
    const file = fs.existsSync(settingsPath(w.env)) ? w.read(settingsPath(w.env)) : {};
    for (const [k, v] of Object.entries(file)) assert.notDeepEqual(v, defaultFor(specOf(k)!, "app"), `${k} is the app's default, not written`);
    assert.deepEqual(Object.keys(file).sort(), [...r.keys].sort());
    // (the held widget's Recap is in dollars by default, the app's in euros since 1.24.2: a widget's user keeps dollars)
    assert.deepEqual(file, { recapCurrency: "USD" }, "main.xml's defaults are the app's own but the Recap's currency, so only that is written");
    assert.deepEqual({ p: r.plasma, v: r.vscode, k: r.keys }, { p: 1, v: 0, k: ["recapCurrency"] });
    assert.equal(fs.existsSync(statePath(w.env)) ? "talpyDen.runBest" in w.read(statePath(w.env)) : false, false, "a state key at its default isn't written");
    // (and each key counts as handled)
    assert.ok((w.read(statePath(w.env))["app.imported"] as string[]).includes("recentChats"));
  } finally { w.done(); }
});

// The widget's phone and shortcut settings (main.xml's phoneWhileAway, phoneFinished, phoneDevice, shortcutGoesToChat,
// shortcutTalpyChat) came later: a start before them took the rest and marked those it took, so the next start
// takes these, once; the terminal's font and the not-the-app's never
test("the widget's phone and shortcut settings are taken once the schema has them", async () => {
  const w = world();
  try {
    w.plasma({ phoneWhileAway: true, phoneDevice: "abc", shortcutTalpyChat: true, paneTerminalFont: "Hack", focusView: true, newChatInVscode: true, showTokens: false });
    // (as an earlier start left it: other keys taken, none of these)
    const { settings, state } = w.open();
    await state.update("app.imported", ["recentChats", "chatPets"]);
    settings.dispose();
    const r = w.run();
    assert.deepEqual([...r.keys].sort(), ["phoneDevice", "phoneWhileAway", "shortcutTalpyChat"]);
    assert.deepEqual(w.read(settingsPath(w.env)), { phoneWhileAway: true, phoneDevice: "abc", shortcutTalpyChat: true });
    const marked = w.read(statePath(w.env))["app.imported"] as string[];
    for (const key of ["phoneWhileAway", "phoneDevice", "shortcutTalpyChat", "recentChats"]) assert.ok(marked.includes(key), `${key} marked`);
    assert.equal(marked.includes("paneTerminalFont") || marked.includes("focusView") || marked.includes("showTokens"), false, "never the app's: not marked either");
    assert.deepEqual(w.lines, ["import: 3 from the Plasma widget, 0 from VS Code"], "nothing about 3b any more");
    // a second start takes nothing, even with the widget changed since
    w.plasma({ phoneWhileAway: false, phoneDevice: "xyz", shortcutTalpyChat: true, phoneFinished: true });
    const again = w.run();
    assert.deepEqual(again.keys, ["phoneFinished"], "only a key not taken before");
    assert.equal(w.read(settingsPath(w.env)).phoneDevice, "abc", "taken once");
    assert.equal("paneTerminalFont" in w.read(settingsPath(w.env)), false);
  } finally { w.done(); }
});

// The widget's panel icon that doesn't blink: the app's tray icon doesn't either
test("the widget's iconBlink off turns the tray's blink off", () => {
  const w = world();
  try {
    w.plasma({ iconBlink: false });
    const r = w.run();
    assert.deepEqual(r.keys, ["trayBlink"]);
    assert.equal(w.read(settingsPath(w.env)).trayBlink, false);
  } finally { w.done(); }
});

test("a state key set since the first import is left alone", async () => {
  const w = world();
  try {
    w.plasma({ runBest: 50 });
    w.run();
    const { settings, state } = w.open();
    await state.update("talpyDen.runBest", 99);
    await state.update("app.imported", undefined);   // (as if the key was never taken: it is set, so it isn't overwritten)
    settings.dispose();
    w.plasma({ runBest: 70 });
    const r = w.run();
    assert.equal(w.read(statePath(w.env))["talpyDen.runBest"], 99);
    assert.deepEqual(r.keys, []);
  } finally { w.done(); }
});

test("the counts are kept in the state for the first start", () => {
  const w = world();
  try {
    w.plasma({ recentChats: 9, chatPets: 2 });
    w.vscode('{"talpyDen.showUsageInStatusBar": false, "talpyDen.showTokens": false}');   // (Show tokens: VS Code's no more, not taken)
    const first = w.run();
    assert.deepEqual({ p: first.plasma, v: first.vscode }, { p: 2, v: 1 });
    const again = w.run();   // (a later start: nothing new, the counts stay until the first start says them)
    assert.equal(again.keys.length, 0);
    assert.deepEqual(importCounts(new StateFile(statePath(w.env), () => undefined)), { plasma: 2, vscode: 1 });
    assert.equal(importCounts(new StateFile(path.join(w.env.HOME, "none.json"), () => undefined)), undefined);
  } finally { w.done(); }
});

test("a write that fails leaves the key for next time, and says its key only", () => {
  const w = world();
  try {
    w.plasma({ recentChats: 9, sshHosts: "SECRET-HOST" });
    const { settings, state } = w.open();
    const dir = path.dirname(settingsPath(w.env));
    fs.chmodSync(dir, 0o500);   // (the settings file can't be made)
    let r;
    try { r = importOnce({ settings, state, env: w.env, log: (m) => w.lines.push(m) }); } finally { fs.chmodSync(dir, 0o700); settings.dispose(); }
    assert.deepEqual(r.keys, []);
    assert.equal(r.plasma + r.vscode, 0);
    assert.match(w.lines.join("\n"), /recentChats wasn't written/);
    assert.doesNotMatch(w.lines.join("\n"), /SECRET/);
    assert.equal(fs.existsSync(statePath(w.env)) && "app.importCounts" in w.read(statePath(w.env)), false);
    assert.deepEqual((fs.existsSync(statePath(w.env)) ? w.read(statePath(w.env))["app.imported"] : undefined) ?? [], []);
    const again = w.run();   // (the next start: written)
    assert.equal(w.read(settingsPath(w.env)).recentChats, 9);
    assert.ok(again.keys.includes("recentChats"));
  } finally { w.done(); }
});

test("a Plasma default that differs from the app's default is written and counted, an equal one isn't", () => {
  const defaults = PLASMA_DEFAULTS as Record<string, string | number | boolean>;
  const was = defaults.recentChats;
  const w = world();
  try {
    defaults.recentChats = 7;   // (main.xml's default made to differ from the app's, 5, for this test only)
    assert.notEqual(defaultFor(specOf("recentChats")!, "app"), 7);
    w.plasma({ recentChats: 7, chatPets: PLASMA_DEFAULTS.chatPets });   // (chatPets: a default that is the app's)
    const r = w.run();
    assert.deepEqual(w.read(settingsPath(w.env)), { recentChats: 7 });
    assert.deepEqual({ p: r.plasma, v: r.vscode, k: r.keys }, { p: 1, v: 0, k: ["recentChats"] });
    assert.ok((w.read(statePath(w.env))["app.imported"] as string[]).includes("chatPets"), "the equal one is handled, not written");
  } finally {
    defaults.recentChats = was;
    w.done();
  }
});

// Click opens replaced Click opens pane and Reopen in: VS Code's comes over on the app's first import only; once the
// app has imported before (its own choice then in the older two, carried over as its session starts), or has one of
// the older two set, it isn't taken over that
test("VS Code's Click opens comes over on the first import only, not over the app's own choice", () => {
  for (const [before, appOwn, taken] of [[null, null, "terminal"], [["sshHosts"], null, undefined], [null, { reopenIn: "claudeCode" }, undefined]] as const) {
    const w = world();
    try {
      if (before) w.write(statePath(w.env), JSON.stringify({ "app.imported": before }));
      if (appOwn) w.write(settingsPath(w.env), JSON.stringify(appOwn));
      w.vscode('{"talpyDen.clickOpens": "terminal"}');
      w.run();
      const file = fs.existsSync(settingsPath(w.env)) ? w.read(settingsPath(w.env)) : {};
      assert.equal(file.clickOpens, taken, JSON.stringify([before, appOwn]));
      const imported = w.read(statePath(w.env))["app.imported"] as string[];
      assert.ok(imported.includes("clickOpens"), "handled: not looked at again");
    } finally { w.done(); }
  }
});
