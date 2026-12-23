// Set Up Claude's Plan Usage Bars on any host (core/src/usageBars.ts): VS Code's flow, word for word, its dialogs through
// HostServices. On made-up profiles in a made-up home of the test environment; jq is a stand-in on the window's
// PATH (or none). What changes and how is statusline.ts's (statusline.test.ts).

import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as path from "node:path";
import { test } from "node:test";
import { settingsOf } from "../src/settings";
import { type Change, MARK_START, wrapperPath } from "../src/statusline";
import { setUpUsageBars } from "../src/usageBars";
import { FakeHost } from "./fakeHost";
import { testEnvironment } from "./support/modes";
import { repoPath } from "./support/repo";

const SNIPPET = fs.readFileSync(repoPath("statusline-snippet.sh"), "utf8");
const SCRIPT = '#!/usr/bin/env bash\ninput=$(cat)\necho "$(jq -r .model.display_name <<<"$input")"\n';
const SET_UP = "Add plan usage bars to Claude Code's status line?";
const BACKED_UP = "\n\nA backup of each changed file is saved next to it (.bak.<time>).";
const DONE = "Plan usage bars are set up. They fill in after the next reply in each account's chats.";
const NEEDS_JQ =
  "Plan usage bars require jq, which reads the status line's input. Install it (for example, sudo dnf install jq or sudo apt install jq), then try again.";

function write(file: string, text: string): void {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
}

// A home of its own (the process's, as the profiles are read from it) with two profiles: ~/.claude with no status
// line, a second one with a status-line script; the window's PATH has a jq that answers, or none
function world(o: { jq?: boolean } = {}): { host: FakeHost; home: string; script: string } {
  const env = testEnvironment();
  const home = fs.mkdtempSync(path.join(env.root, "home-"));
  Object.assign(process.env, { HOME: home, XDG_DATA_HOME: path.join(home, ".local", "share"), XDG_CACHE_HOME: path.join(home, ".cache") });
  fs.mkdirSync(path.join(home, ".claude", "projects"), { recursive: true });
  const script = path.join(home, ".claude-work", "statusline.sh");
  write(script, SCRIPT);
  write(path.join(home, ".claude-work", "settings.json"), JSON.stringify({ statusLine: { type: "command", command: "bash ~/.claude-work/statusline.sh" } }, null, 2));
  const bin = path.join(home, "bin");
  fs.mkdirSync(bin);
  if (o.jq !== false) fs.writeFileSync(path.join(bin, "jq"), "#!/bin/sh\necho jq-1.7.1\n", { mode: 0o755 });
  const host = new FakeHost({ client: "app" });
  host.environment.variables.PATH = bin;
  return { host, home, script };
}

// What's in a folder and the files under it, to see nothing changed
function snapshot(dir: string): Record<string, string> {
  const out: Record<string, string> = {};
  const walk = (d: string) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const full = path.join(d, e.name);
      if (e.isDirectory()) walk(full);
      else out[path.relative(dir, full)] = fs.readFileSync(full, "utf8");
    }
  };
  walk(dir);
  return out;
}

test("the changes are listed in the question, and applied only on Apply", async () => {
  const { host, home, script } = world();
  const before = snapshot(home);
  // asked, and closed: nothing changes
  await setUpUsageBars(host, SNIPPET, settingsOf(host));
  const [asked] = host.recorded.messages;
  assert.equal(asked.text, SET_UP);
  assert.equal(asked.level, "info");
  assert.equal(asked.options?.modal, true);
  assert.deepEqual(asked.actions, ["Apply"], "no Show Changes without a way to show them");
  assert.equal(asked.options?.detail,
    `• the wrapper script\n   ~/.local/share/talpy-den/statusline.sh\n` +
    `• ~/.claude: a status line that only saves the usage (shows nothing)\n   ~/.claude/settings.json\n` +
    `• ~/.claude-work: snippet added to its status-line script\n   ~/.claude-work/statusline.sh` + BACKED_UP);
  assert.equal(host.recorded.messages.length, 1);
  assert.deepEqual(snapshot(home), before);

  // Show Changes shows them, then asks again; meanwhile Claude Code wrote ~/.claude/settings.json, which is kept
  const shown: Change[][] = [];
  const answers = ["Show Changes", "Apply"];
  host.answer.message = () => answers.shift();
  await setUpUsageBars(host, SNIPPET, settingsOf(host), {
    showChanges: async (changes) => {
      shown.push(changes);
      write(path.join(home, ".claude", "settings.json"), JSON.stringify({ model: "opus" }, null, 2));
    },
  });
  assert.deepEqual(shown.map((changes) => changes.map((c) => path.relative(home, c.file))),
    [[".local/share/talpy-den/statusline.sh", ".claude/settings.json", ".claude-work/statusline.sh"]]);
  const asks = host.recorded.messages.slice(1);
  assert.deepEqual(asks.map((m) => [m.text, m.actions]), [[SET_UP, ["Apply", "Show Changes"]], [SET_UP, ["Apply", "Show Changes"]], [DONE, []]]);
  assert.equal(asks[2].level, "info");
  assert.equal(asks[2].options, undefined, "a toast, not modal");
  // applied, as planned again from the files as they were then
  assert.ok(fs.readFileSync(script, "utf8").includes(MARK_START));
  assert.ok(fs.readdirSync(path.dirname(script)).some((f) => f.startsWith("statusline.sh.bak.")), "backed up");
  const stock = JSON.parse(fs.readFileSync(path.join(home, ".claude", "settings.json"), "utf8"));
  assert.equal(stock.model, "opus");
  assert.equal(stock.statusLine.command, wrapperPath());
  assert.equal(fs.statSync(wrapperPath()).mode & 0o777, 0o755);
});

test("nothing to change: says so and changes nothing", async () => {
  const { host, home } = world();
  host.answer.message = (text) => (text === SET_UP ? "Apply" : undefined);
  // (the snippet as the host reads it, once jq is there)
  let reads = 0;
  await setUpUsageBars(host, () => (reads++, SNIPPET), settingsOf(host));
  assert.equal(reads, 1, "read once, for both plans");
  const after = snapshot(home);
  host.recorded.messages = [];
  await setUpUsageBars(host, SNIPPET, settingsOf(host));
  assert.deepEqual(host.recorded.messages.map((m) => [m.level, m.text, m.options, m.actions]), [
    ["info", "Plan usage bars are already set up. ~/.claude: already set up. ~/.claude-work: already set up.", undefined, []],
  ]);
  assert.deepEqual(snapshot(home), after);

  // nothing of the snippet anywhere: nothing to remove
  const fresh = world();
  const untouched = snapshot(fresh.home);
  await setUpUsageBars(fresh.host, SNIPPET, settingsOf(fresh.host), { remove: true });
  assert.deepEqual(fresh.host.recorded.messages.map((m) => [m.level, m.text, m.actions]), [["info", "Nothing to remove.", []]]);
  assert.deepEqual(snapshot(fresh.home), untouched);
});

test("remove takes the snippet out, with a backup", async () => {
  const { host, home, script } = world();
  host.answer.message = () => "Apply";
  await setUpUsageBars(host, SNIPPET, settingsOf(host));
  const patched = fs.readFileSync(script, "utf8");
  // (removing needs no jq: it reads no status line)
  host.environment.variables.PATH = path.join(home, "no-bin");
  host.recorded.messages = [];
  await setUpUsageBars(host, SNIPPET, settingsOf(host), { remove: true });
  const [asked, done] = host.recorded.messages;
  assert.equal(asked.text, "Remove the plan usage snippet from Claude Code's status line?");
  assert.equal(asked.options?.modal, true);
  assert.equal(asked.options?.detail,
    `• ~/.claude: no status line again\n   ~/.claude/settings.json\n` +
    `• ~/.claude-work: snippet removed from its status line\n   ~/.claude-work/statusline.sh` + BACKED_UP);
  assert.deepEqual([done.level, done.text, done.options], ["info", "The plan usage snippet was removed. Usage bars no longer update.", undefined]);
  assert.equal(fs.readFileSync(script, "utf8"), SCRIPT);
  const backups = fs.readdirSync(path.dirname(script)).filter((f) => f.startsWith("statusline.sh.bak."));
  assert.ok(backups.some((f) => fs.readFileSync(path.join(path.dirname(script), f), "utf8") === patched), "the patched script, backed up");
  assert.equal(JSON.parse(fs.readFileSync(path.join(home, ".claude", "settings.json"), "utf8")).statusLine, undefined);
});

test("without jq: says so and changes nothing", async () => {
  const { host, home } = world({ jq: false });
  const before = snapshot(home);
  host.answer.message = () => "Apply";
  // (the snippet isn't even read: VS Code reads the one it vendors once jq is there)
  await setUpUsageBars(host, () => assert.fail("the snippet read before jq"), settingsOf(host));
  assert.deepEqual(host.recorded.messages.map((m) => [m.level, m.text, m.options, m.actions]), [["error", NEEDS_JQ, undefined, []]]);
  assert.deepEqual(snapshot(home), before);
});

// A core serves windows whose environment isn't its own: the profiles, the wrapper and the ~ in the list are the
// window's (its HOME; its XDG_DATA_HOME, else its HOME's data folder; ~ in its extraConfigDirs), never the process's
test("the window's home, not the process's: its profiles, its wrapper, its ~", async () => {
  const { host, home, script } = world();
  delete host.environment.variables.XDG_DATA_HOME;
  fs.mkdirSync(path.join(home, "claude-extra", "projects"), { recursive: true });
  host.set("extraConfigDirs", ["~/claude-extra"]);
  // the process's own home elsewhere, with a profile that stays as it is
  const other = fs.mkdtempSync(path.join(testEnvironment().root, "process-home-"));
  write(path.join(other, ".claude", "settings.json"), JSON.stringify({ statusLine: { type: "command", command: "echo mine" } }));
  Object.assign(process.env, { HOME: other, XDG_DATA_HOME: path.join(other, ".local", "share") });
  const untouched = snapshot(other);
  host.answer.message = () => "Apply";
  await setUpUsageBars(host, SNIPPET, settingsOf(host));
  assert.equal(host.recorded.messages[0].options?.detail,
    `• the wrapper script\n   ~/.local/share/talpy-den/statusline.sh\n` +
    `• ~/.claude: a status line that only saves the usage (shows nothing)\n   ~/.claude/settings.json\n` +
    `• ~/.claude-work: snippet added to its status-line script\n   ~/.claude-work/statusline.sh\n` +
    `• ~/claude-extra: a status line that only saves the usage (shows nothing)\n   ~/claude-extra/settings.json` + BACKED_UP);
  assert.equal(host.recorded.messages[1].text, DONE);
  const wrapper = path.join(home, ".local", "share", "talpy-den", "statusline.sh");
  assert.equal(fs.statSync(wrapper).mode & 0o777, 0o755);
  assert.equal(JSON.parse(fs.readFileSync(path.join(home, ".claude", "settings.json"), "utf8")).statusLine.command, wrapper);
  assert.equal(JSON.parse(fs.readFileSync(path.join(home, "claude-extra", "settings.json"), "utf8")).statusLine.command, wrapper);
  assert.ok(fs.readFileSync(script, "utf8").includes(MARK_START));
  assert.deepEqual(snapshot(other), untouched, "the process's home is left alone");
});
