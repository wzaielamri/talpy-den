// The one-time import (core/src/app/importSettings.ts): every test runs in a temp home with its own XDG folders, so
// nothing here reads or writes the owner's real Talpy Den, VS Code or Claude files.

import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { test } from "node:test";
import { importOnce, plasmaFile, stripJsonc, vscodeFiles } from "../src/app/importSettings";
import { PLASMA_DEFAULTS, PLASMA_KEYS } from "../src/app/plasmaKeys";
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
    w.plasma({ ...PLASMA_DEFAULTS, paneTextPercent: 120, paneFont: "desktop", openChatsIn: "vscode", sshHosts: "a@one, b@two,, ", playful: false, recentChats: 9 });
    const r = w.run();
    const s = w.read(settingsPath(w.env));
    assert.equal(s.chatTextScale, 1.2);
    assert.equal(s.chatFont, "ui");
    assert.equal(s.reopenIn, "claudeCode");
    assert.deepEqual(s.sshHosts, ["a@one", "b@two"]);
    assert.equal(s.playfulTalpy, false);
    assert.equal(s.recentChats, 9);
    assert.ok(r.plasma >= 6 && r.vscode === 0);
    assert.ok(r.keys.includes("chatTextScale"));
  } finally { w.done(); }
});

test("the side questions' model and the games' bests go to the app's state", () => {
  const w = world();
  try {
    w.plasma({ sideQuestionModel: "haiku", sideQuestionsOpen: true, runBest: 120, digBest: 7 });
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
  assert.equal(stripJsonc('{"a": "b, }", /* c */ "d": [1,2,],}'), '{"a": "b, }",  "d": [1,2]}');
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
    assert.equal(r.plasma, 2 - 1);
  } finally { w.done(); }
});

test("each key is imported once: a key added later is imported then, one set since isn't touched", async () => {
  const w = world();
  try {
    w.plasma({ recentChats: 9, chatPets: 2 });
    w.run();
    // (the owner changes recentChats in the app, Plasma changes again, and a key it didn't have comes)
    const { settings, state } = w.open();
    await settings.update("recentChats", 4);
    await settings.update("chatPets", undefined);
    settings.dispose();
    void state;
    w.plasma({ recentChats: 12, chatPets: 3, showTokens: false });
    const r = w.run();
    const s = w.read(settingsPath(w.env));
    assert.equal(s.recentChats, 4, "set since: untouched");
    assert.equal("chatPets" in s, false, "imported once, even if unset since");
    assert.equal(s.showTokens, false, "a key added later comes then");
    assert.deepEqual(r.keys, ["showTokens"]);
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
