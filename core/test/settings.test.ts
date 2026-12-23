import assert from "node:assert/strict";
import * as os from "node:os";
import * as path from "node:path";
import { test } from "node:test";
import { createHash } from "node:crypto";
import * as fs from "node:fs";
import { plasmaFile, vscodeFiles } from "../src/app/importSettings";
import { settingsPath } from "../src/app/settingsFile";
import { statePath } from "../src/app/stateFile";
import { cacheDir, homeOf, settingsOf, xdgDir } from "../src/settings";
import { wrapperPath } from "../src/statusline";
import { FakeHost } from "./fakeHost";

const make = () => {
  const fake = new FakeHost();
  return { fake, settings: settingsOf(fake) };
};

test("a setting changed through the host is read at once", () => {
  const { fake, settings } = make();
  assert.equal(settings.notifyWaiting(), true);
  fake.set("notifyWaiting", false);
  assert.equal(settings.notifyWaiting(), false);
});

// How lively Talpy is: Talpy level where it's set; else what Playful Talpy said before there were levels (off: quiet)
test("talpyLevel: the level where it's set, else the old Playful Talpy's (on playful, off quiet)", async () => {
  const { fake, settings } = make();
  assert.equal(settings.talpyLevel(), "playful", "nothing set");
  fake.set("playfulTalpy", false);
  assert.equal(settings.talpyLevel(), "quiet");
  assert.equal(settings.viewSettings().talpyLevel, "quiet");
  fake.set("playfulTalpy", true);
  assert.equal(settings.talpyLevel(), "playful");
  fake.set("playfulTalpy", false);
  fake.set("talpyLevel", "still");
  assert.equal(settings.talpyLevel(), "still", "the level wins once it's set");
  fake.set("talpyLevel", "playful");
  assert.equal(settings.talpyLevel(), "playful", "playful set: an old off is past");
  fake.set("talpyLevel", "loud");
  assert.equal(settings.talpyLevel(), "playful", "a value it doesn't take: its default");
  await settings.setTalpyLevel("quiet");
  assert.equal(fake.values.get("talpyLevel"), "quiet");
});

test("chatFont: the terminal's font, else the editor's; editor: the editor's; ui: the host's own", () => {
  const { fake, settings } = make();
  assert.equal(settings.chatFont(), "var(--vscode-editor-font-family, monospace)", "none set: the editor's, as the page names it");
  fake.setOther("editor.fontFamily", "Fira Code");
  assert.equal(settings.chatFont(), "Fira Code");
  fake.setOther("terminal.integrated.fontFamily", "Iosevka Term");
  assert.equal(settings.chatFont(), "Iosevka Term");
  fake.set("chatFont", "editor");
  assert.equal(settings.chatFont(), "Fira Code");
  fake.set("chatFont", "ui");
  assert.equal(settings.chatFont(), "");
});

// (the app's settings file answers talpyDen.app.uiFontFamily with the desktop's interface font, fonts.ts; VS Code has
// no such setting: its fallback)
test('chatFont "ui" is the desktop\'s in the app and "" in VS Code', () => {
  const vscode = make();
  vscode.fake.set("chatFont", "ui");
  vscode.fake.setOther("editor.fontFamily", "Fira Code");
  assert.equal(vscode.settings.chatFont(), "", "VS Code's own");
  const app = make();
  app.fake.set("chatFont", "ui");
  app.fake.setOther("talpyDen.app.uiFontFamily", '"Noto Sans", sans-serif');
  assert.equal(app.settings.chatFont(), '"Noto Sans", sans-serif');
  app.fake.set("chatFont", "terminal");
  assert.equal(app.settings.chatFont(), "var(--vscode-editor-font-family, monospace)", "(the terminal's: none found)");
  app.fake.setOther("terminal.integrated.fontFamily", '"Hack", monospace');
  assert.equal(app.settings.chatFont(), '"Hack", monospace');
});

test("configDirArgs reads the extra config dirs", () => {
  const { fake, settings } = make();
  delete fake.environment.variables.CLAUDE_CONFIG_DIR;
  fake.set("extraConfigDirs", ["/data/a", " ~/b "]);
  assert.deepEqual(settings.configDirArgs(), ["--config-dir", "/data/a", "--config-dir", path.join(os.homedir(), "b")]);
});

// Your model servers: the setting's name and address of each, checked (https://, or http:// on this computer), the
// address ending in /v1 when it named no path, each with the id its key is kept under in the keyring
test("modelServers: the setting's servers, checked, with their ids; none set, none", () => {
  const { fake, settings } = make();
  assert.deepEqual(settings.modelServers(), []);
  fake.set("modelServers", [
    { name: "Lab", url: "https://llm.example.org" },
    { name: "Plain", url: "http://192.0.2.5:8000/v1" },
    { name: "Here", url: "http://127.0.0.1:8080/v1/" },
  ]);
  assert.deepEqual(settings.modelServers(), [
    { id: createHash("sha256").update("https://llm.example.org/v1").digest("hex"), name: "Lab", url: "https://llm.example.org/v1" },
    { id: createHash("sha256").update("http://127.0.0.1:8080/v1").digest("hex"), name: "Here", url: "http://127.0.0.1:8080/v1" },
  ]);
  fake.set("modelServers", "https://llm.example.org");
  assert.deepEqual(settings.modelServers(), [], "a value it doesn't take: none");
});

// Which coding agents New Chat offers (true or false by registry id, entry by entry), the commands
// you gave some of them (an argv each, no shell), and where the local model servers answer (each address its default
// where it isn't set)
test("agents, agentCommands and localModels: what's set, checked; else their defaults", () => {
  const { fake, settings } = make();
  assert.deepEqual(settings.agents(), {}, "not set");
  assert.deepEqual(settings.agentCommands(), {});
  assert.deepEqual(settings.localModels(), { ollama: "http://127.0.0.1:11434", lmstudio: "http://127.0.0.1:1234", llamacpp: "http://127.0.0.1:8080" });
  fake.set("agents", { gemini: false, cline: true, "*": false, goose: "yes", kimi: 1, "-rf": true, "a/b": true, " qwen-code ": false });
  assert.deepEqual(settings.agents(), { gemini: false, cline: true }, "true or false by an id; nothing else");
  for (const v of [["gemini"], "gemini", null]) {
    fake.set("agents", v);
    assert.deepEqual(settings.agents(), {}, `${JSON.stringify(v)}: as not set`);
  }
  fake.set("agentCommands", {
    gemini: ["/opt/gemini/bin/gemini", "--acp"], goose: [], codex: "codex-acp", "-x": ["/bin/x"], kimi: ["", "acp"], qwen: ["qwen", 5],
    "pi-acp": ["-e", "x"], opencode: ["opencode", "acp"],
  });
  assert.deepEqual(settings.agentCommands(), { gemini: ["/opt/gemini/bin/gemini", "--acp"], opencode: ["opencode", "acp"] },
    "an argv of text whose command is a word, by an agent's id; nothing else");
  fake.set("agentCommands", ["gemini"]);
  assert.deepEqual(settings.agentCommands(), {});
  fake.set("localModels", { ollama: "http://127.0.0.1:11500", lmstudio: 5 });
  assert.deepEqual(settings.localModels(), { ollama: "http://127.0.0.1:11500", lmstudio: "http://127.0.0.1:1234", llamacpp: "http://127.0.0.1:8080" });
});

test("what new chats start with: the default agent, each one's model, effort and mode, its starred models; Claude's its own three settings", () => {
  const { fake, settings } = make();
  assert.deepEqual([settings.newChatAgent(), settings.startsWith("goose"), settings.starredModels("goose")], ["", { model: "", effort: "", mode: "" }, []]);
  assert.deepEqual(settings.startsWith("claude-code"), { model: "opus", effort: "xhigh", mode: "" });
  fake.set("newChatAgent", "goose");
  fake.set("agentStartsWith", { goose: { model: "m", effort: 3 }, "claude-code": { model: "haiku" } });
  fake.set("starredModels", { goose: ["a", "a", 5, ""], codex: "a" });
  assert.deepEqual([settings.newChatAgent(), settings.startsWith("goose"), settings.starredModels("goose"), settings.starredModels("codex")], ["goose", { model: "m", effort: "", mode: "" }, ["a"], []]);
  assert.equal(settings.startsWith("claude-code").model, "opus");
  for (const [v, agent] of [["claude-code", "claude-code"], ["-x", ""], [5, ""], ["a/b", ""]]) {
    fake.set("newChatAgent", v);
    assert.equal(settings.newChatAgent(), agent, JSON.stringify(v));
  }
});

test("setSshHosts writes talpyDen.sshHosts", async () => {
  const { fake, settings } = make();
  await settings.setSshHosts(["h1", "h2"]);
  assert.deepEqual(fake.recorded.updates, [{ section: "talpyDen", key: "sshHosts", value: ["h1", "h2"], scope: "global" }]);
});

// (application settings: only your user settings hold them; FakeHost records the scope as given, so "global"
// is the one settings.ts names, not the host's default)
test("setChatOptions writes the model, effort and mode new chats start with in your user settings", async () => {
  const { fake, settings } = make();
  await settings.setChatOptions("sonnet", "high", "plan");
  assert.deepEqual(fake.recorded.updates, [
    { section: "talpyDen", key: "newChatModel", value: "sonnet", scope: "global" },
    { section: "talpyDen", key: "newChatEffort", value: "high", scope: "global" },
    { section: "talpyDen", key: "newChatMode", value: "plan", scope: "global" },
  ]);
  assert.deepEqual(settings.chatOptionArgs(), ["--model", "sonnet", "--effort", "high", "--permission-mode", "plan"]);
});

// Click opens: what a click on a chat opens, where it's set; else what Click opens pane and Reopen in said before it
test("clickOpens is its own value where set, else what the two settings before it said", () => {
  const { fake, settings } = make();
  const now = () => [settings.clickOpens(), settings.clickOpensPane(), settings.reopenIn()];
  assert.deepEqual(now(), ["talpyChat", true, "talpyChat"], "nothing set: Talpy Chat");
  fake.set("reopenIn", "claudeCode");
  assert.deepEqual(now(), ["talpyChat", true, "talpyChat"], "Click opens pane on (its default): Talpy Chat, whatever Reopen in says");
  fake.set("clickOpensPane", false);
  assert.deepEqual(now(), ["claudeCode", false, "claudeCode"], "off: the chat itself, reopening where Reopen in said");
  fake.set("reopenIn", "talpyChat");
  assert.deepEqual(now(), ["terminal", false, "terminal"], "off with Talpy Chat to reopen in: a terminal");
  fake.set("reopenIn", undefined);
  assert.deepEqual(now(), ["terminal", false, "terminal"]);
  fake.set("clickOpens", "talpyChat");
  assert.deepEqual(now(), ["talpyChat", true, "talpyChat"], "set: its own value, the two before it not read");
  fake.set("clickOpens", "claudeCode");
  assert.deepEqual(now(), ["claudeCode", false, "claudeCode"]);
  fake.set("clickOpens", "elsewhere");
  assert.deepEqual(now(), ["talpyChat", true, "talpyChat"], "a value it doesn't take: Talpy Chat");
  assert.equal(settings.viewSettings().clickOpens, "talpyChat");
});

// Carried over once, as the session starts: Settings then shows Click opens as it acts, and picking Talpy Chat there
// (its default: VS Code takes the key away) doesn't bring back what the two before it said
test("carryClickOpens writes Click opens where the two settings before it were, and takes them away there", async () => {
  for (const [pane, reopen, was] of [[false, "claudeCode", "claudeCode"], [false, "talpyChat", "terminal"], [false, undefined, "terminal"],
                                      [true, "claudeCode", undefined], [undefined, "claudeCode", undefined]] as const) {
    const { fake, settings } = make();
    fake.set("clickOpensPane", pane);
    fake.set("reopenIn", reopen);
    const before = settings.clickOpens();
    await settings.carryClickOpens();
    assert.equal(fake.settings.get("clickOpens", undefined), was, `${pane} ${reopen}`);
    assert.deepEqual([fake.settings.get("clickOpensPane", undefined), fake.settings.get("reopenIn", undefined)], [undefined, undefined]);
    assert.equal(settings.clickOpens(), before, "acts as before");
    fake.set("clickOpens", undefined);   // (Talpy Chat picked in Settings: VS Code takes the key away)
    assert.equal(settings.clickOpens(), "talpyChat");
  }
  // Click opens set already: the two before it only taken away (they weren't read)
  const { fake, settings } = make();
  fake.set("clickOpens", "talpyChat");
  fake.set("clickOpensPane", false);
  await settings.carryClickOpens();
  assert.deepEqual(fake.recorded.updates.map((u) => [u.key, u.value]), [["clickOpensPane", undefined]]);
  // nothing set: nothing written
  const none = make();
  await none.settings.carryClickOpens();
  assert.deepEqual(none.fake.recorded.updates, []);

  // the workspace's over the user's: each scope as it read there, written only where it differs from the broader one's
  const at: Record<string, Record<string, unknown>> = { global: { clickOpensPane: false }, workspace: { clickOpensPane: true, reopenIn: "claudeCode" } };
  const written: [string, unknown, string][] = [];
  const scoped = new FakeHost();
  Object.assign(scoped.settings, {
    get: <T>(k: string, fallback: T) => (at.workspace[k] ?? at.global[k] ?? fallback) as T,
    inspect: (k: string) => ({ global: at.global[k], workspace: at.workspace[k] }),
    update: async (k: string, v: unknown, scope = "global") => {
      written.push([k, v, scope]);
      if (v === undefined) delete at[scope][k];
      else at[scope][k] = v;
    },
  });
  const s = settingsOf(scoped);
  assert.equal(s.clickOpens(), "talpyChat");
  await s.carryClickOpens();
  assert.deepEqual(written, [["clickOpens", "terminal", "global"], ["clickOpensPane", undefined, "global"],
                             ["clickOpens", "talpyChat", "workspace"], ["clickOpensPane", undefined, "workspace"], ["reopenIn", undefined, "workspace"]]);
  assert.equal(s.clickOpens(), "talpyChat");

  // the user's carried already (another window's run, before this workspace was opened): the workspace's own still
  // counts over it, and is carried to the workspace's Click opens, as the user's Click opens says the two would
  at.global = { clickOpens: "terminal" };
  at.workspace = { reopenIn: "claudeCode" };
  written.length = 0;
  assert.equal(s.clickOpens(), "claudeCode", "read before it's carried: as it acts");
  await s.carryClickOpens();
  assert.deepEqual(written, [["clickOpens", "claudeCode", "workspace"], ["reopenIn", undefined, "workspace"]]);
  assert.equal(s.clickOpens(), "claudeCode");
  // Click opens set in the workspace too: the workspace's older two only taken away
  at.global = { clickOpens: "terminal" };
  at.workspace = { clickOpens: "talpyChat", clickOpensPane: false };
  written.length = 0;
  await s.carryClickOpens();
  assert.deepEqual(written, [["clickOpensPane", undefined, "workspace"]]);
  assert.equal(s.clickOpens(), "talpyChat");
});

test("cacheDir follows the environment's XDG_CACHE_HOME", () => {
  assert.equal(cacheDir({ XDG_CACHE_HOME: "/x/cache" }), path.join("/x/cache", "talpy-den"));
  assert.equal(cacheDir({}), path.join(os.homedir(), ".cache", "talpy-den"));
});

test("two hosts in one process read their own settings", () => {
  const a = new FakeHost();
  const b = new FakeHost();
  a.set("notifyWaiting", false);
  b.set("notifyWaiting", true);
  assert.equal(settingsOf(a).notifyWaiting(), false);
  assert.equal(settingsOf(b).notifyWaiting(), true);
});

test("extraConfigDirs reads CLAUDE_CONFIG_DIR from the host's environment", (t) => {
  const saved = process.env.CLAUDE_CONFIG_DIR;
  t.after(() => {
    if (saved === undefined) delete process.env.CLAUDE_CONFIG_DIR;
    else process.env.CLAUDE_CONFIG_DIR = saved;
  });
  process.env.CLAUDE_CONFIG_DIR = "/process/claude";
  const fake = new FakeHost();
  fake.environment.variables.CLAUDE_CONFIG_DIR = "/window/claude";
  const dirs = settingsOf(fake).extraConfigDirs();
  assert.ok(dirs.includes("/window/claude"), "the window's own");
  assert.ok(!dirs.includes("/process/claude"), "not the process's");
});

test("markdownApp and startAtLogin: the app's own, with their defaults", () => {
  const { fake, settings } = make();
  assert.equal(settings.markdownApp(), "auto");
  assert.equal(settings.startAtLogin(), false, "(on only once the first start's Yes wrote its entry)");
  fake.set("markdownApp", "okular");
  fake.set("startAtLogin", true);
  assert.equal(settings.markdownApp(), "okular");
  assert.equal(settings.startAtLogin(), true);
  fake.set("markdownApp", "emacs");
  assert.equal(settings.markdownApp(), "auto");
});

// One rule for the home and XDG folders everywhere (the XDG base directory spec: a relative path in a variable is
// ignored; a relative HOME too): the window's HOME, else this process's
test("xdgDir and homeOf: an absolute variable, else the home's folder; a relative one is ignored", () => {
  assert.equal(xdgDir({ XDG_CACHE_HOME: "/x/cache", HOME: "/h" }, "XDG_CACHE_HOME", ".cache"), "/x/cache");
  assert.equal(xdgDir({ XDG_CACHE_HOME: "rel", HOME: "/h" }, "XDG_CACHE_HOME", ".cache"), "/h/.cache");
  assert.equal(xdgDir({ HOME: "/h" }, "XDG_DATA_HOME", path.join(".local", "share")), "/h/.local/share");
  assert.equal(homeOf({ HOME: "rel" }), os.homedir());
  assert.equal(homeOf({ HOME: "/h" }), "/h");
  // each folder the core reads goes by it
  const env = { HOME: "/h", XDG_CACHE_HOME: "rel", XDG_CONFIG_HOME: "rel", XDG_STATE_HOME: "rel", XDG_DATA_HOME: "rel" };
  assert.equal(cacheDir(env), "/h/.cache/talpy-den");
  assert.equal(settingsPath(env), "/h/.config/talpy-den/settings.json");
  assert.equal(statePath(env), "/h/.local/state/talpy-den/app-state.json");
  assert.equal(plasmaFile(env), "/h/.local/state/talpy-den/settings.json");
  assert.equal(vscodeFiles(env)[0], "/h/.config/Code/User/settings.json");
  assert.equal(wrapperPath(env), "/h/.local/share/talpy-den/statusline.sh");
});

// (a byte order mark written as an escape: an invisible one in the source reads as nothing)
test("the core's sources have no invisible U+FEFF", () => {
  const src = path.join(__dirname, "..", "..", "src");
  const files = (dir: string): string[] => fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? files(path.join(dir, e.name)) : e.name.endsWith(".ts") ? [path.join(dir, e.name)] : []);
  const marked = files(src).filter((f) => fs.readFileSync(f, "utf8").includes("\uFEFF"));
  assert.deepEqual(marked.map((f) => path.relative(src, f)), []);
});
