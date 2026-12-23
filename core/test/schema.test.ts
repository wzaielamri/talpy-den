import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { test } from "node:test";
import { PLASMA_DEFAULTS, PLASMA_KEYS } from "../src/app/plasmaKeys";
import { defaultFor, descriptionFor, entriesTaken, problemWith, SETTINGS, specIn, specOf, type SettingClient } from "../src/app/schema";
import { SettingsFile } from "../src/app/settingsFile";
import { DIG_BEST_KEY, RUN_BEST_KEY } from "../src/dashboardPages";
import type { ClientKind } from "../src/protocol/hello";
import { SIDE_OPEN_KEY, SIDE_PICK_KEY, SIDE_WIDTH_KEY } from "../src/chatPanes";
import { repoPath } from "./support/repo";

interface Prop {
  type: string | string[]; default: unknown; enum?: string[]; minimum?: number; maximum?: number;
  items?: { type: string; properties?: Record<string, { type: string }>; required?: string[] };
  properties?: Record<string, { type: string }>; additionalProperties?: boolean | { type: string; items?: { type: string }; minItems?: number };
}
const vscodeSettings = (): [string, string, Prop][] => {
  const pkg = JSON.parse(fs.readFileSync(repoPath("vscode", "package.json"), "utf8"));
  const out: [string, string, Prop][] = [];
  for (const section of pkg.contributes.configuration) {
    for (const [key, prop] of Object.entries<Prop>(section.properties)) out.push([key.replace(/^talpyDen\./, ""), section.title, prop]);
  }
  return out;
};

const plasmaEntries = (): { name: string; type: string; def: string }[] => {
  const xml = fs.readFileSync(repoPath("package", "contents", "config", "main.xml"), "utf8");
  return [...xml.matchAll(/<entry name="(\w+)" type="(\w+)">([\s\S]*?)<\/entry>/g)].map((m) => ({
    name: m[1], type: m[2], def: /<default>([^<]*)<\/default>/.exec(m[3])?.[1] ?? "",
  }));
};

test("every VS Code setting is in the schema with its type, default, enum, bounds and order", () => {
  const mine = vscodeSettings();
  assert.equal(mine.length, 59);
  mine.forEach(([key, section, prop], i) => {
    const spec = SETTINGS[i];
    assert.equal(spec.key, key, `#${i} is ${key}`);
    assert.equal(spec.section, section, `${key}'s section`);
    assert.equal(spec.type, prop.type, `${key}'s type`);
    assert.equal(JSON.stringify(spec.default), JSON.stringify(prop.default), `${key}'s default`);
    assert.equal(JSON.stringify(spec.enum), JSON.stringify(prop.enum), `${key}'s enum`);
    assert.equal(spec.minimum, prop.minimum, `${key}'s minimum`);
    assert.equal(spec.maximum, prop.maximum, `${key}'s maximum`);
    // (a list's items: text, or objects whose fields are each text and all there)
    if (spec.type === "array") {
      assert.equal(prop.items?.type, spec.fields ? "object" : "string", `${key}'s items`);
      if (spec.fields) {
        assert.deepEqual(Object.keys(prop.items?.properties ?? {}), spec.fields, `${key}'s fields`);
        assert.ok(Object.values(prop.items?.properties ?? {}).every((f) => f.type === "string"), `${key}'s fields are text`);
        assert.deepEqual(prop.items?.required, spec.fields, `${key}'s fields are all there`);
      }
    } else if (spec.type === "object") {
      // (an object of text fields, each its own, none else; of true or false choices; of an object of
      // text fields each; of a list of text each; or of commands, an argv list each)
      if (spec.fields) {
        assert.deepEqual(Object.keys(prop.properties ?? {}), spec.fields, `${key}'s fields`);
        assert.ok(Object.values(prop.properties ?? {}).every((f) => f.type === "string"), `${key}'s fields are text`);
        assert.equal(prop.additionalProperties, false, `${key} has nothing else`);
      } else if (spec.booleans) {
        assert.deepEqual(prop.additionalProperties, { type: "boolean" }, `${key}'s choices`);
      } else if (spec.each) {
        const entry = prop.additionalProperties as unknown as { type: string; properties: object; additionalProperties: boolean };
        assert.deepEqual([entry.type, Object.keys(entry.properties), entry.additionalProperties], ["object", spec.each, false], `${key}'s entries`);
      } else if (spec.lists) {
        assert.deepEqual(prop.additionalProperties, { type: "array", items: { type: "string" } }, `${key}'s lists`);
      } else {
        assert.equal(spec.argvs, true, `${key}: commands`);
        assert.deepEqual(prop.additionalProperties, { type: "array", items: { type: "string" }, minItems: 1 }, `${key}'s commands`);
      }
    } else assert.equal(spec.fields, undefined, `${key} has no fields`);
    assert.equal(spec.enumLabels?.length, spec.enum?.length, `${key}'s labels`);
    assert.ok(spec.title && spec.title[0] === spec.title[0].toUpperCase(), `${key} has a title`);
    assert.ok(spec.description.length > 0 && !/`|\*\*|#talpyDen/.test(spec.description), `${key}'s description is plain`);
  });
  assert.deepEqual(SETTINGS.slice(59).map((s) => s.key), ["markdownApp", "startAtLogin", "updateCheck", "trayBlink", "chatOpensIn", "colorTheme", "titleBar", "trayIcon",
    "phoneWhileAway", "phoneFinished", "phoneDevice", "shortcutGoesToChat", "shortcutTalpyChat", "shortcutKey", "keyboardAnswers"]);
  assert.equal(new Set(SETTINGS.map((s) => s.key)).size, SETTINGS.length, "no key twice");
  assert.deepEqual(SETTINGS.filter((s) => s.clients?.[0] === "vscode").map((s) => s.key), ["showUsageInStatusBar", "openIn", "chatPlace", "playfulTalpy", "includeCurrentRemote"]);
  assert.equal(specOf("markdownApp")?.clients?.[0], "app");
  assert.equal(specOf("nope"), undefined);
});

test("every Plasma setting is mapped, and a mapped key names a schema setting or a state key", () => {
  const entries = plasmaEntries();
  assert.equal(entries.length, 55);
  const states = new Set([SIDE_OPEN_KEY, SIDE_PICK_KEY, SIDE_WIDTH_KEY, RUN_BEST_KEY, DIG_BEST_KEY]);
  assert.deepEqual(Object.keys(PLASMA_KEYS).sort(), entries.map((e) => e.name).sort());
  const used = new Set<string>();
  for (const e of entries) {
    const m = PLASMA_KEYS[e.name];
    if ("setting" in m) {
      const spec = specOf(m.setting);
      assert.ok(spec, `${e.name} -> ${m.setting} is a setting`);
      used.add(m.setting);
      if (!m.convert && spec) {
        // (a key moved as it is has the widget's default, else the schema says its own: appDefault; but the Recap's
        // currency, euros in the app and VS Code since 1.24.2, stays dollars in the held widget: a widget's user who
        // never picked one keeps dollars in the app, importSettings.test.ts)
        const plasma = e.type === "Bool" ? e.def === "true" : e.type === "Int" ? Number(e.def) : e.def;
        if (e.name === "recapCurrency") assert.deepEqual([plasma, defaultFor(spec, "app")], ["USD", "EUR"], "recapCurrency's defaults");
        else assert.equal(JSON.stringify(plasma), JSON.stringify(defaultFor(spec, "app")), `${e.name}'s default`);
      }
    } else if ("state" in m) {
      assert.ok(states.has(m.state), `${e.name} -> ${m.state} is a state key`);
      used.add(m.state);
    } else {
      assert.ok(m.not.length > 0);
    }
  }
  assert.equal(used.size, 45 + 5 /* the phone's and the shortcut's */ + 1 /* the side panel's width */, "each target once");
  assert.equal(entries.filter((e) => { const m = PLASMA_KEYS[e.name]; return "setting" in m && m.setting === e.name && !m.convert; }).length, 32 + 1 /* markdownApp */ + 5);
  assert.equal(PLASMA_KEYS.paneTextPercent && "convert" in PLASMA_KEYS.paneTextPercent && PLASMA_KEYS.paneTextPercent.convert, "percentToScale");
  assert.equal(Object.values(PLASMA_KEYS).filter((m) => !("setting" in m) && !("state" in m) && !("not" in m)).length, 0, "no key is left for later");
  assert.equal(Object.values(PLASMA_KEYS).filter((m) => "not" in m).length, 4);
  assert.equal("not" in PLASMA_KEYS.showTokens, true, "the token line is the widget's only: the Recap tab has the tokens");
  assert.equal("not" in PLASMA_KEYS.paneTerminalFont, true, "the terminal's font is the desktop terminal's own, never a setting");
});

test("each default is valid for its own setting", () => {
  for (const spec of SETTINGS) {
    if (spec.system) continue; // (a system row's value is the system's: no value of the file's is one it takes, its default neither)
    for (const client of ["vscode", "app"] as SettingClient[]) {
      assert.equal(problemWith(spec, defaultFor(spec, client)), null, `${spec.key} for ${client}`);
    }
  }
});

test("problemWith refuses a wrong type, an enum value not listed, and a number out of bounds, saying which", () => {
  const spec = (k: string) => specOf(k)!;
  assert.equal(problemWith(spec("showPet"), "yes"), "showPet must be true or false");
  assert.equal(problemWith(spec("showPet"), false), null);
  assert.equal(problemWith(spec("recentChats"), "five"), "recentChats must be a number");
  assert.equal(problemWith(spec("recentChats"), 2.5), "recentChats must be a whole number");
  assert.equal(problemWith(spec("recentChats"), 21), "recentChats must be at most 20");
  assert.equal(problemWith(spec("recentChats"), -1), "recentChats must be at least 0");
  assert.equal(problemWith(spec("recentChats"), 20), null);
  assert.equal(problemWith(spec("chatTextScale"), 1.5), null);
  assert.equal(problemWith(spec("chatTextScale"), 3), "chatTextScale must be at most 2");
  assert.equal(problemWith(spec("reopenIn"), "tab"), 'reopenIn must be one of "talpyChat", "terminal", "claudeCode"');
  assert.equal(problemWith(spec("reopenIn"), 5), "reopenIn must be text");
  assert.equal(problemWith(spec("sshHosts"), "a,b"), "sshHosts must be a list of text");
  assert.equal(problemWith(spec("sshHosts"), ["a", 1]), "sshHosts must be a list of text");
  assert.equal(problemWith(spec("sshHosts"), ["a"]), null);
  assert.equal(problemWith(spec("pythonPath"), "python3"), null);
  const servers = "modelServers must be a list of objects, each with \"name\" and \"url\" as text and nothing else";
  assert.equal(problemWith(spec("modelServers"), []), null);
  assert.equal(problemWith(spec("modelServers"), [{ name: "Lab", url: "https://llm.example.org/v1" }]), null);
  assert.equal(problemWith(spec("modelServers"), ["https://llm.example.org/v1"]), servers);
  assert.equal(problemWith(spec("modelServers"), [{ name: "Lab" }]), servers);
  assert.equal(problemWith(spec("modelServers"), [{ name: "Lab", url: 5 }]), servers);
  assert.equal(problemWith(spec("modelServers"), [null]), servers);
  assert.equal(problemWith(spec("modelServers"), [[]]), servers);
  assert.equal(problemWith(spec("modelServers"), [{ name: "Lab", url: "https://llm.example.org/v1", key: "sk-test-not-a-key" }]), servers,
    "nothing else in an item (package.json's additionalProperties: false), a key least of all");
  assert.equal(problemWith(spec("modelServers"), { name: "Lab", url: "https://llm.example.org/v1" }), servers);
  assert.equal(problemWith(spec("recentChats"), NaN), "recentChats must be a number");
});

// Your model servers: a name and an address each (their keys are in the desktop keyring, never here), in VS Code's
// settings and the app's alike, default none; the app's settings page has no row for it (a page of its own edits it,
// the keys with it), and nothing but the user's own settings sets it
test("modelServers: a list of { name, url }, default [], in the schema and in package.json alike, off the app's page", () => {
  const spec = specOf("modelServers");
  assert.ok(spec);
  assert.deepEqual([spec.section, spec.type, spec.default, spec.fields, spec.clients, spec.ownPage], ["Agents", "array", [], ["name", "url"], undefined, true]);
  assert.match(spec.description, /keyring/);
  const pkg = JSON.parse(fs.readFileSync(repoPath("vscode", "package.json"), "utf8"));
  const section = pkg.contributes.configuration.find((c: { title: string }) => c.title === "Agents");
  const prop = section?.properties["talpyDen.modelServers"];
  assert.ok(prop, "package.json has talpyDen.modelServers under Agents");
  assert.deepEqual(prop.default, []);
  assert.deepEqual([prop.scope, prop.ignoreSync], ["application", true], "your user settings', this computer's alone");
  assert.equal(prop.items.additionalProperties, false, "nothing else (a key) in an item");
  // (Agents between Hosts and Advanced)
  const orders = Object.fromEntries(pkg.contributes.configuration.map((c: { title: string; order: number }) => [c.title, c.order]));
  assert.deepEqual([orders.Hosts, orders.Agents, orders.Advanced], [7, 8, 9]);
  assert.deepEqual(SETTINGS.filter((s) => s.ownPage).map((s) => s.key), ["agents", "newChatAgent", "agentStartsWith", "newChatModel", "newChatEffort", "newChatMode", "starredModels", "agentCommands", "modelServers", "localModels"]);
});

// The coding agents added (true by registry id), the one New Chat starts with, what each one's new chats start with and
// its starred models, your own command for an agent (an argv each, no shell), and where the local model servers answer: in
// the schema and in package.json alike, under Agents, only your user settings', off the app's settings page (its Agents
// section edits them)
test("the agents' settings: their types and defaults, in the schema and in package.json alike", () => {
  const pkg = JSON.parse(fs.readFileSync(repoPath("vscode", "package.json"), "utf8"));
  const section = pkg.contributes.configuration.find((c: { title: string }) => c.title === "Agents");
  assert.deepEqual(Object.keys(section.properties), ["talpyDen.agents", "talpyDen.newChatAgent", "talpyDen.agentStartsWith", "talpyDen.newChatModel", "talpyDen.newChatEffort", "talpyDen.newChatMode", "talpyDen.starredModels", "talpyDen.agentCommands", "talpyDen.modelServers", "talpyDen.localModels"]);
  const local = { ollama: "http://127.0.0.1:11434", lmstudio: "http://127.0.0.1:1234", llamacpp: "http://127.0.0.1:8080" };
  const rows: [string, string, unknown, boolean][] = [["agents", "object", {}, false], ["newChatAgent", "string", "", false], ["agentStartsWith", "object", {}, false], ["starredModels", "object", {}, false], ["agentCommands", "object", {}, true], ["localModels", "object", local, true]];
  for (const [key, type, def, noSync] of rows) {
    const spec = specOf(key)!;
    assert.deepEqual([spec.section, spec.type, spec.default, spec.ownPage, spec.clients], ["Agents", type, def, true, undefined], key);
    const prop = section.properties[`talpyDen.${key}`];
    assert.deepEqual([prop.scope, prop.ignoreSync === true, prop.type, prop.default], ["application", noSync, type, def], key);
  }
  assert.deepEqual(specOf("localModels")!.fields, ["ollama", "lmstudio", "llamacpp"]);
  const agents = specOf("agents")!;
  assert.equal(problemWith(agents, { gemini: false, cline: true }), null);
  assert.equal(problemWith(agents, {}), null, "nothing added");
  const starts = specOf("agentStartsWith")!;
  assert.equal(problemWith(starts, { goose: { model: "m" }, codex: {} }), null);
  for (const wrong of [{ goose: "m" }, { goose: { color: "red" } }, { goose: { model: 1 } }, []])
    assert.equal(problemWith(starts, wrong), 'agentStartsWith must be an object of objects, each with "model", "effort" and "mode" as text and nothing else', JSON.stringify(wrong));
  assert.deepEqual(entriesTaken(starts, { goose: { model: "m" }, codex: { model: 1 } }), { entries: { goose: { model: "m" } }, dropped: 1 });
  assert.deepEqual(entriesTaken(specOf("starredModels")!, { goose: ["a"], codex: "a" }), { entries: { goose: ["a"] }, dropped: 1 });
  for (const wrong of [["gemini"], { gemini: "yes" }, { gemini: 1 }, null, "gemini"])
    assert.equal(problemWith(agents, wrong), "agents must be an object of true or false values", JSON.stringify(wrong));
  const commands = specOf("agentCommands")!;
  assert.equal(problemWith(commands, { gemini: ["/opt/gemini/bin/gemini", "--acp"] }), null);
  for (const wrong of [[], { gemini: [] }, { gemini: "gemini --acp" }, { gemini: [1] }, null, "x"])
    assert.equal(problemWith(commands, wrong), "agentCommands must be an object of commands, each a list of text", JSON.stringify(wrong));
  const models = specOf("localModels")!;
  assert.equal(problemWith(models, { ollama: "http://127.0.0.1:11500" }), null, "a field left out keeps its default");
  for (const wrong of [{ ollama: 5 }, { other: "http://127.0.0.1:1" }, [], null])
    assert.equal(problemWith(models, wrong), 'localModels must be an object with "ollama", "lmstudio" and "llamacpp" as text and nothing else', JSON.stringify(wrong));
});

// The rows of the phone, the global shortcut and keyboard answers: the app's only, in the sections the widget's
// pages have them in, with the widget's defaults (main.xml's, for the five it has)
test("the phone, shortcut and keyboard answers rows: app only, in their sections, with the widget's defaults", () => {
  const rows: [string, string, string, unknown][] = [
    ["phoneWhileAway", "Notifications", "boolean", false],
    ["phoneFinished", "Notifications", "boolean", false],
    ["phoneDevice", "Notifications", "string", ""],
    ["shortcutGoesToChat", "Notifications", "boolean", true],
    ["shortcutTalpyChat", "Notifications", "boolean", false],
    ["shortcutKey", "Notifications", "string", "Ctrl+Alt+Shift+C"],
    ["keyboardAnswers", "Chats", "boolean", false],
  ];
  for (const [key, section, type, def] of rows) {
    const spec = specOf(key);
    assert.ok(spec, key);
    assert.deepEqual([spec.section, spec.type, spec.default, spec.clients], [section, type, def, ["app"]], key);
    assert.ok(spec.title && spec.description, `${key} has words`);
    if (key in PLASMA_DEFAULTS) assert.equal(PLASMA_DEFAULTS[key], def, `${key}: main.xml's default`);
  }
  assert.equal(rows.filter(([key]) => key in PLASMA_DEFAULTS).length, 5);
  // the rows the core fills in: the phones and Send a Test; keyboard answers, the system's and KDE's alone; the hosts' picker
  assert.equal(specOf("phoneDevice")!.choicesFrom, "phones");
  assert.deepEqual(specOf("phoneDevice")!.actions, [{ id: "phoneTest", label: "Send a Test" }]);
  assert.deepEqual(specOf("sshHosts")!.actions, [{ id: "pickHosts", label: "Show SSH Hosts and Containers…" }]);
  assert.deepEqual([specOf("keyboardAnswers")!.system, specOf("keyboardAnswers")!.kdeOnly], [true, true]);
  assert.match(specOf("keyboardAnswers")!.description, /^Meta\+Alt\+Y allows the oldest prompt, Meta\+Alt\+N denies it/);
  assert.match(specOf("shortcutKey")!.description, /System Settings → Shortcuts → Talpy Den/);
  assert.deepEqual(SETTINGS.filter((s) => s.system || s.kdeOnly || s.choicesFrom).map((s) => s.key), ["phoneDevice", "keyboardAnswers"]);
  assert.deepEqual(SETTINGS.filter((s) => s.actions).map((s) => s.key), ["sshHosts", "phoneDevice"]);
});

// A system row (keyboard answers: whether pane.py's shortcuts are registered with Plasma) has no value in the settings
// file: problemWith refuses any, the file's update refuses it in problemWith's words and leaves the file as it was, and
// one written there by hand is never read
test("a system row is never read from the settings file nor written to it", async () => {
  const spec = specOf("keyboardAnswers")!;
  assert.equal(problemWith(spec, true), "keyboardAnswers isn't kept in the settings file: it's the desktop's");
  assert.equal(problemWith(spec, false), problemWith(spec, true));
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "talpy-schema-"));
  const file = path.join(dir, "settings.json");
  fs.writeFileSync(file, JSON.stringify({ recentChats: 7, keyboardAnswers: true }));
  const settings = new SettingsFile(file, "app", () => undefined);
  try {
    await assert.rejects(settings.update("keyboardAnswers", true), { message: problemWith(spec, true)! });
    await assert.rejects(settings.update("keyboardAnswers", undefined), { message: problemWith(spec, true)! });
    assert.equal(fs.readFileSync(file, "utf8"), JSON.stringify({ recentChats: 7, keyboardAnswers: true }), "the file unchanged");
    assert.equal(settings.get("keyboardAnswers", "fallback"), false, "the file's own value isn't read: the default");
    assert.equal(settings.inspect("keyboardAnswers"), undefined, "nor said to be set");
    assert.equal(settings.get("recentChats", 5), 7);
  } finally {
    settings.dispose();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("no setting the app shows has VS Code in the text the app shows", () => {
  let shown = 0;
  for (const spec of SETTINGS) {
    if ((spec.clients && !spec.clients.includes("app")) || spec.hidden || spec.ownPage) continue;
    shown++;
    assert.ok(!/VS ?Code|Visual Studio/i.test(descriptionFor(spec, "app")), `${spec.key}'s description for the app`);
    assert.ok(!/VS ?Code/i.test(spec.title), `${spec.key}'s title`);
  }
  assert.equal(shown, 59 - 5 - 2 - 10 + 15, "VS Code's but its own five, its two hidden ones and the ten a page of its own edits, and the app's own fifteen");
  assert.deepEqual(SETTINGS.filter((s) => s.hidden).map((s) => s.key), ["reopenIn", "clickOpensPane"]);
  assert.equal(descriptionFor(specOf("awayMinutes")!, "app").includes("screen"), true);
  assert.equal(descriptionFor(specOf("awayMinutes")!, "vscode").includes("window"), true);
  assert.equal(SETTINGS.filter((s) => s.descriptionApp !== undefined).length, 4);
  // (the hosts row names its own button, not VS Code's command: one name for one action)
  assert.match(descriptionFor(specOf("sshHosts")!, "app"), /Pick them with Show SSH Hosts and Containers… below/);
  assert.equal(descriptionFor(specOf("sshHosts")!, "app").includes("Talpy Den: Show Claude"), false);
});

test("a description is the words of VS Code's own, so the two can't drift", () => {
  const pkg = JSON.parse(fs.readFileSync(repoPath("vscode", "package.json"), "utf8"));
  const title = (k: string) => SETTINGS.find((s) => s.key === k)!.title;
  for (const section of pkg.contributes.configuration) {
    for (const [full, prop] of Object.entries<{ markdownDescription?: string; description?: string }>(section.properties)) {
      const text = (prop.markdownDescription ?? prop.description ?? "")
        .replace(/`?#talpyDen\.(\w+)#`?/g, (_m: string, k: string) => `"${title(k)}"`).replace(/\*\*/g, "").replace(/`/g, "");
      assert.equal(specOf(full.replace(/^talpyDen\./, ""))!.description === text, true, `${full}'s description`);
    }
  }
});

// (checked by tsc: a setting's clients are the kinds of window the hello names, no more and no fewer)
type Same<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false;
const settingClientsAreClientKinds: Same<SettingClient, ClientKind> = true;
void settingClientsAreClientKinds;

// Where the app runs: on GNOME with Wayland (whose portal asks at each start till a shortcut is added), Shortcut key is
// none unless set, its words say so (and how to stop GNOME asking); every other setting, and elsewhere, as it is
test("specIn: on GNOME with Wayland, Shortcut key's default is none and its words GNOME's", () => {
  const spec = specOf("shortcutKey")!;
  const gnome = specIn(spec, { gnomeWayland: true });
  assert.equal(defaultFor(gnome, "app"), "");
  assert.equal(gnome.default, "Ctrl+Alt+Shift+C", "the schema's own default kept");
  assert.match(descriptionFor(gnome, "app"), /On GNOME with Wayland, there's none until you enter one here: GNOME then asks you to allow it \(Add Keyboard Shortcuts\) at each start until you add it, and keeps it once added: change it in Settings → Apps → Talpy Den/);
  assert.match(descriptionFor(gnome, "app"), /Clear this field to stop GNOME asking\.$/);
  assert.doesNotMatch(descriptionFor(gnome, "app"), /Plasma/);
  assert.equal(specIn(spec, { gnomeWayland: false }), spec, "elsewhere: as it is");
  assert.equal(specIn(spec, undefined), spec);
  for (const other of SETTINGS.filter((s) => s.key !== "shortcutKey")) assert.equal(specIn(other, { gnomeWayland: true }), other, other.key);
});
