import assert from "node:assert/strict";
import * as os from "node:os";
import * as path from "node:path";
import { test } from "node:test";
import { cacheDir, settingsOf } from "../src/settings";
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

test("configDirArgs reads the extra config dirs", () => {
  const { fake, settings } = make();
  delete fake.environment.variables.CLAUDE_CONFIG_DIR;
  fake.set("extraConfigDirs", ["/data/a", " ~/b "]);
  assert.deepEqual(settings.configDirArgs(), ["--config-dir", "/data/a", "--config-dir", path.join(os.homedir(), "b")]);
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

test("setReopenIn writes where reopenIn is already set", async () => {
  const { fake, settings } = make();
  await settings.setReopenIn("claudeCode");
  fake.settings.inspect = () => ({ global: "terminal", workspace: "talpyChat" });
  await settings.setReopenIn("terminal");
  fake.settings.inspect = () => ({ global: "terminal", workspace: "talpyChat", workspaceFolder: "claudeCode" });
  await settings.setReopenIn("talpyChat");
  assert.deepEqual(fake.recorded.updates.map((u) => u.scope), ["global", "workspace", "workspaceFolder"]);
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
