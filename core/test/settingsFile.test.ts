import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { test } from "node:test";
import type { AppDesktop } from "../src/app/schema";
import { SettingsFile, settingsPath } from "../src/app/settingsFile";
import { Emitter } from "../src/events";
import type { DesktopFontKey } from "../src/platform/linux/fonts";

const made: SettingsFile[] = [];
const roots: string[] = [];   // (each test's folder, removed once they've run: /tmp keeps none)
const tempRoot = () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "talpy-den-settings-"));
  roots.push(root);
  return root;
};
const setup = (client: "app" | "vscode" = "app", initial?: string, desktop?: AppDesktop) => {
  const dir = path.join(tempRoot(), "talpy-den");
  const file = path.join(dir, "settings.json");
  if (initial !== undefined) { fs.mkdirSync(dir, { recursive: true, mode: 0o700 }); fs.writeFileSync(file, initial); }
  const lines: string[] = [];
  const settings = new SettingsFile(file, client, (m) => lines.push(m), desktop);
  made.push(settings);
  return { dir, file, lines, settings };
};
test.after(() => {
  made.forEach((s) => s.dispose());
  for (const root of roots) fs.rmSync(root, { recursive: true, force: true });
});

const nextChange = (settings: SettingsFile) => new Promise<string[]>((resolve, reject) => {
  const timer = setTimeout(() => reject(new Error("no change in 3 s")), 3000);
  const sub = settings.onDidChange((keys) => { clearTimeout(timer); sub.dispose(); resolve(keys); });
});

test("settingsPath is under XDG_CONFIG_HOME, else ~/.config", () => {
  assert.equal(settingsPath({ XDG_CONFIG_HOME: "/x/config" }), "/x/config/talpy-den/settings.json");
  assert.equal(settingsPath({}), path.join(os.homedir(), ".config", "talpy-den", "settings.json"));
  assert.equal(settingsPath({ XDG_CONFIG_HOME: "rel" }), path.join(os.homedir(), ".config", "talpy-den", "settings.json"));
});

test("a setting never set reads the schema's default for its client", () => {
  const { settings } = setup("app");
  assert.equal(settings.get("recentChats", 99), 5);
  assert.equal(settings.get("startAtLogin", true), false, "(on only once the first start's Yes wrote its entry)");
  assert.equal(settings.get("markdownApp", "x"), "auto");
  assert.equal(settings.get("notASetting", "fallback"), "fallback");
  assert.equal(settings.broken, null);
});

// Where the app runs (schema.ts specIn): on GNOME with Wayland, Shortcut key unset reads as none, so setting it to
// Ctrl+Alt+Shift+C is a change of its value (the global shortcut binds then), and unsetting it one back
test("on GNOME with Wayland, Shortcut key unset is none, and setting Ctrl+Alt+Shift+C is a change", async () => {
  assert.equal(setup("app", undefined, { gnomeWayland: false }).settings.get("shortcutKey", "x"), "Ctrl+Alt+Shift+C", "elsewhere: the schema's");
  const { settings } = setup("app", undefined, { gnomeWayland: true });
  assert.equal(settings.get("shortcutKey", "x"), "", "GNOME with Wayland: none");
  assert.equal(settings.get("recentChats", 99), 5, "any other setting: the schema's");
  const set = nextChange(settings);
  await settings.update("shortcutKey", "Ctrl+Alt+Shift+C");
  assert.deepEqual(await set, ["shortcutKey"]);
  assert.equal(settings.get("shortcutKey", "x"), "Ctrl+Alt+Shift+C");
  const unset = nextChange(settings);
  await settings.update("shortcutKey", undefined);
  assert.deepEqual(await unset, ["shortcutKey"]);
  assert.equal(settings.get("shortcutKey", "x"), "");
});

test("update writes the file 0600 in a 0700 folder, keys in the schema's order, unknown keys kept", async () => {
  const { settings, file, dir } = setup("app", JSON.stringify({ zebra: 1, showPet: false }));
  await settings.update("recentChats", 7);
  await settings.update("keepDoneHours", 3, "workspace");
  assert.equal(Object.keys(JSON.parse(fs.readFileSync(file, "utf8"))).join(","), "recentChats,keepDoneHours,showPet,zebra");
  assert.equal(fs.statSync(file).mode & 0o777, 0o600);
  assert.equal(fs.statSync(dir).mode & 0o777, 0o700);
  assert.equal(settings.get("recentChats", 0), 7);
  assert.equal(settings.get("zebra", 0), 1);
  assert.equal(fs.readdirSync(dir).join(","), "settings.json", "no temp file is left");
});

test("update with undefined removes the key", async () => {
  const { settings, file } = setup("app", JSON.stringify({ recentChats: 7, showPet: false }));
  await settings.update("recentChats", undefined);
  assert.equal(Object.keys(JSON.parse(fs.readFileSync(file, "utf8"))).join(","), "showPet");
  assert.equal(settings.get("recentChats", 0), 5);
});

test("update tells onDidChange its key", async () => {
  const { settings } = setup();
  const seen = nextChange(settings);
  await settings.update("recentChats", 9);
  assert.equal((await seen).join(","), "recentChats");
});

test("a change made by another program fires onDidChange with the keys it changed", async () => {
  const { settings, file } = setup("app", JSON.stringify({ recentChats: 7, showPet: false }));
  const seen = nextChange(settings);
  fs.writeFileSync(file + ".other", JSON.stringify({ recentChats: 8, showPet: false, showUsageInStatusBar: false }));
  fs.renameSync(file + ".other", file);
  assert.equal((await seen).sort().join(","), "recentChats,showUsageInStatusBar");
  assert.equal(settings.get("recentChats", 0), 8);
});

test("a file that isn't JSON: defaults read, broken is true, update rejects and the file is left as it was", async () => {
  const { settings, file, lines } = setup("app", "{ not json");
  assert.equal(typeof settings.broken, "string");
  assert.ok(settings.broken?.includes("isn't JSON"));
  assert.equal(settings.get("recentChats", 0), 5);
  await assert.rejects(settings.update("recentChats", 3), /isn't JSON/);
  assert.equal(fs.readFileSync(file, "utf8"), "{ not json");
  assert.equal(lines.length, 1);
  fs.writeFileSync(file, "[1]");
  assert.ok(settings.broken?.includes("isn't a JSON object"));
});

test("a file fixed afterwards is read again and broken clears", async () => {
  const { settings, file } = setup("app", "oops");
  assert.notEqual(settings.broken, null);
  const seen = nextChange(settings);
  fs.writeFileSync(file, JSON.stringify({ recentChats: 12, showPet: true }));
  assert.equal((await seen).join(","), "recentChats", "the keys that differ from the defaults");
  assert.equal(settings.broken, null);
  assert.equal(settings.get("recentChats", 0), 12);
  await settings.update("recentChats", 13);
});

// (the settings page follows it: which keys the file sets shows as each row's bar and Reset, also where a key set by
// hand changes no value, as one set to its default; and its banner, where a file with no key set breaks)
test("each change of what the file says is told (onDidChangeFile): a key set or unset by hand with no value changed, the file broken or fixed", async () => {
  const { settings, file } = setup("app", "{}");
  let told = 0;
  settings.onDidChangeFile(() => void told++);
  const keys: string[][] = [];
  settings.onDidChange((k) => void keys.push(k));
  // (the folder's watch is unref'd, as the core wants it: a timer of the test's own keeps Node running while it waits,
  // and says so if no change is told)
  const next = () => new Promise<void>((resolve, reject) => {
    const guard = setTimeout(() => {
      sub.dispose();
      reject(new Error("no change of the file told in 10 s"));
    }, 10000);
    const sub = settings.onDidChangeFile(() => {
      clearTimeout(guard);
      sub.dispose();
      resolve();
    });
  });
  // a key set by hand to its default: no value changes, the file does
  let seen = next();
  fs.writeFileSync(file, JSON.stringify({ showUsageInStatusBar: true }));
  await seen; // (the folder's watch)
  assert.deepEqual([told, settings.inspect("showUsageInStatusBar")], [1, { global: true }]);
  seen = next();
  fs.writeFileSync(file, "{}");
  await seen;
  assert.deepEqual([told, settings.inspect("showUsageInStatusBar")], [2, undefined], "unset");
  // broken, and fixed
  fs.writeFileSync(file, "{");
  assert.ok(settings.broken?.includes("isn't JSON"));
  assert.equal(told, 3);
  fs.writeFileSync(file, "{ still not");
  assert.ok(settings.broken?.includes("isn't JSON"), "read again");
  fs.writeFileSync(file, "{}");
  assert.equal(settings.broken, null);
  assert.ok(told >= 4, `told ${told}`);
  assert.deepEqual(keys, [], "no value changed");
  // a write of its own: told too
  const before = told;
  await settings.update("showUsageInStatusBar", true);
  assert.equal(told, before + 1);
});

test("inspect names a value set as global, none otherwise", () => {
  const { settings } = setup("app", JSON.stringify({ recentChats: 7 }));
  assert.equal(settings.inspect("recentChats")?.global, 7);
  assert.equal(settings.inspect("showPet"), undefined);
});

test("other() gives the fallback and updateOther changes nothing", async () => {
  const { settings, file, dir } = setup();
  assert.equal(settings.other("editor", "fontFamily", "mono"), "mono");
  await settings.updateOther("editor", "fontFamily", "x");
  assert.equal(fs.existsSync(file), false);
  assert.equal(fs.readdirSync(dir).length, 0);
  let fired = 0;
  settings.watchOther(["editor.fontFamily"])(() => { fired++; });
  assert.equal(fired, 0);
});

// The app's: the desktop's fonts (fonts.ts), as VS Code answers its terminal's font: other() reads what's found, else
// the fallback; watchOther tells a change of a key watched (the ones known as they're taken, too); let go, the fallbacks
// again, told
test("other() and watchOther() answer the desktop's fonts once they're taken", () => {
  const { settings } = setup();
  const changed = new Emitter<DesktopFontKey[]>();
  const fonts = { now: { terminal: '"Hack", monospace', ui: "" }, terminal: () => fonts.now.terminal, ui: () => fonts.now.ui, onDidChange: changed.event };
  const chat: string[][] = [];
  const ui: string[][] = [];
  settings.watchOther(["terminal.integrated.fontFamily", "editor.fontFamily", "talpyDen.app.uiFontFamily"])((keys) => void chat.push(keys));
  settings.watchOther(["talpyDen.app.uiFontFamily"])((keys) => void ui.push(keys));
  assert.equal(settings.other("terminal.integrated", "fontFamily", "f"), "f", "none taken: the fallback");
  const taken = settings.useDesktopFonts(fonts);
  assert.deepEqual([chat, ui], [[["terminal.integrated.fontFamily"]], []], "the one known, told as it's taken");
  assert.equal(settings.other("terminal.integrated", "fontFamily", "f"), '"Hack", monospace');
  assert.equal(settings.other("talpyDen.app", "uiFontFamily", ""), "", "not known: the fallback");
  fonts.now.ui = '"Noto Sans", sans-serif';
  changed.fire(["talpyDen.app.uiFontFamily"]);
  assert.deepEqual([chat.length, ui], [2, [["talpyDen.app.uiFontFamily"]]]);
  assert.deepEqual(chat[1], ["talpyDen.app.uiFontFamily"]);
  assert.equal(settings.other("talpyDen.app", "uiFontFamily", ""), '"Noto Sans", sans-serif');
  assert.equal(settings.other("editor", "fontFamily", "mono"), "mono", "(the editor's: none in the app)");
  taken.dispose();
  assert.deepEqual(chat[2], ["terminal.integrated.fontFamily", "talpyDen.app.uiFontFamily"], "let go: told");
  assert.equal(settings.other("terminal.integrated", "fontFamily", "f"), "f");
  changed.fire(["terminal.integrated.fontFamily"]);
  assert.equal(chat.length, 3, "no longer heard");
});

test("an invalid value in the file reads as the default", () => {
  const { settings } = setup("vscode", JSON.stringify({ recentChats: "five", keepDoneHours: 500, showPet: false }));
  assert.equal(settings.get("recentChats", 0), 5);
  assert.equal(settings.get("keepDoneHours", 0), 24);
  assert.equal(settings.get("showPet", true), false);
  assert.equal(settings.broken, null);
});

// A list of objects (Model servers) keeps the items it takes, as VS Code reads them, and leaves out only the others,
// saying the key and how many, never what they held; a list of text still reads as its default when an item isn't text
test("a list of objects keeps the items it takes; the others are left out, said by count", () => {
  const lab = { name: "Lab", url: "https://llm.example.org/v1" };
  const { settings, lines } = setup("app", JSON.stringify({
    modelServers: [lab, { name: "Keyed", url: "https://other.example.org/v1", key: "sk-test-not-a-key" }, "https://text.example.org", { name: "Here" }],
    sshHosts: ["lab", 7],
  }));
  assert.deepEqual(settings.get("modelServers", []), [lab]);
  assert.deepEqual(settings.get("sshHosts", ["fallback"]), [], "a list of text: its default, as before");
  assert.deepEqual(lines, ["settings: modelServers: 3 items it doesn't take are left out"]);
  assert.ok(!lines.join("\n").includes("sk-test") && !lines.join("\n").includes("example"), "no value in the log");
  settings.get("modelServers", []);
  assert.equal(lines.length, 1, "said once, not at each read");
  const { settings: none } = setup("app", JSON.stringify({ modelServers: { name: "Lab", url: "https://llm.example.org/v1" } }));
  assert.deepEqual(none.get("modelServers", ["fallback"]), [], "not a list: the default");
});

// An object of commands (agentCommands) or of choices (agents) keeps the entries it takes, as VS Code's settings.ts
// reads them: one written by hand that isn't a command, or true or false, leaves only itself out, said by count
test("an object of commands or choices keeps the entries it takes; one that isn't left out alone, said by count", () => {
  const { settings, lines } = setup("app", JSON.stringify({ agentCommands: { gemini: "gemini --acp", goose: ["/opt/goose/goose", "acp"], kimi: [] } }));
  assert.deepEqual(settings.get("agentCommands", {}), { goose: ["/opt/goose/goose", "acp"] });
  assert.deepEqual(lines, ["settings: agentCommands: 2 items it doesn't take are left out"]);
  const { settings: none } = setup("app", JSON.stringify({ agentCommands: ["gemini"] }));
  assert.deepEqual(none.get("agentCommands", { fallback: [] }), {}, "not an object: the default");
  const { settings: agents, lines: said } = setup("app", JSON.stringify({ agents: { gemini: false, cline: "yes", goose: true } }));
  assert.deepEqual(agents.get("agents", {}), { gemini: false, goose: true });
  assert.deepEqual(said, ["settings: agents: 1 item it doesn't take is left out"]);
});

test("the items left out are said again once the app's own write took them out and a hand edit brings as many back", async () => {
  const lab = { name: "Lab", url: "https://llm.example.org/v1" };
  const keyed = { name: "Keyed", url: "https://other.example.org/v1", key: "sk-test-not-a-key" };
  const { settings, file, lines } = setup("app", JSON.stringify({ modelServers: [lab, keyed] }));
  const said = "settings: modelServers: 1 item it doesn't take is left out";
  assert.deepEqual(lines, [said]);
  await settings.update("showPet", false);
  assert.equal(lines.length, 1, "another key written, the same item still left out: not said again");
  await settings.update("modelServers", [lab]);
  assert.equal(lines.length, 1, "the app's own list leaves none out: nothing said");
  fs.writeFileSync(file, JSON.stringify({ modelServers: [lab, keyed], showPet: false, recentChats: 7 }));
  assert.deepEqual(settings.get("modelServers", []), [lab]);
  assert.deepEqual(lines, [said, said], "the hand edit's item said, as many as the first time");
});

test("two instances each writing a different key both keep both", async () => {
  const one = setup("app", JSON.stringify({ showPet: false }));
  const two = new SettingsFile(one.file, "app", () => undefined);
  made.push(two);
  await one.settings.update("recentChats", 7);
  await two.update("keepDoneHours", 3);   // (two read the file before one wrote)
  const onDisk = JSON.parse(fs.readFileSync(one.file, "utf8"));
  assert.equal(Object.keys(onDisk).join(","), "recentChats,keepDoneHours,showPet");
  assert.equal(two.get("recentChats", 0), 7);
  assert.equal(one.settings.get("keepDoneHours", 0), 3);
});

// (as VS Code writes a settings.json kept in a dotfiles folder: through the link, which stays a link)
test("a settings.json that is a link is written through it: the link stays and its target changes", async () => {
  const root = tempRoot();
  const target = path.join(root, "dotfiles", "talpy-den-settings.json");
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, JSON.stringify({ showPet: false }));
  const dir = path.join(root, "config", "talpy-den");
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, "settings.json");
  fs.symlinkSync(path.relative(dir, target), file);
  const settings = new SettingsFile(file, "app", () => undefined);
  made.push(settings);
  await settings.update("recentChats", 7);
  assert.ok(fs.lstatSync(file).isSymbolicLink(), "still a link");
  assert.deepEqual(JSON.parse(fs.readFileSync(target, "utf8")), { recentChats: 7, showPet: false });
  assert.equal(settings.get("recentChats", 0), 7);
  assert.deepEqual(fs.readdirSync(path.dirname(target)), ["talpy-den-settings.json"], "no temp file is left");
});

test("a settings.json that is a link: a change of its target by another program is noticed, also once it points elsewhere", async () => {
  const root = tempRoot();
  const dots = path.join(root, "dotfiles");
  fs.mkdirSync(dots, { recursive: true });
  fs.writeFileSync(path.join(dots, "one.json"), JSON.stringify({ recentChats: 7 }));
  fs.mkdirSync(path.join(root, "other"));
  fs.writeFileSync(path.join(root, "other", "two.json"), JSON.stringify({ recentChats: 8 }));
  const dir = path.join(root, "config", "talpy-den");
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, "settings.json");
  fs.symlinkSync(path.join(dots, "one.json"), file);
  const settings = new SettingsFile(file, "app", () => undefined);
  made.push(settings);
  const one = nextChange(settings);
  fs.writeFileSync(path.join(dots, "one.json"), JSON.stringify({ recentChats: 9 }));
  assert.deepEqual(await one, ["recentChats"]);
  const linked = nextChange(settings);
  fs.rmSync(file);
  fs.symlinkSync(path.join(root, "other", "two.json"), file);
  assert.deepEqual(await linked, ["recentChats"]);
  const two = nextChange(settings);
  fs.writeFileSync(path.join(root, "other", "two.json"), JSON.stringify({ recentChats: 10 }));
  assert.deepEqual(await two, ["recentChats"]);
  assert.equal(settings.get("recentChats", 0), 10);
});

test("a settings.json that is a link to no file yet gets its target written", async () => {
  const root = tempRoot();
  const target = path.join(root, "dotfiles", "settings.json");
  fs.mkdirSync(path.dirname(target), { recursive: true });
  const dir = path.join(root, "config", "talpy-den");
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, "settings.json");
  fs.symlinkSync(target, file);
  const settings = new SettingsFile(file, "app", () => undefined);
  made.push(settings);
  await settings.update("recentChats", 6);
  assert.ok(fs.lstatSync(file).isSymbolicLink(), "still a link");
  assert.deepEqual(JSON.parse(fs.readFileSync(target, "utf8")), { recentChats: 6 });
});
