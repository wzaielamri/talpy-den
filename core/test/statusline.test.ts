import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { after, test } from "node:test";
import { settingsOf } from "../src/settings";
import { apply, MARK_START, patchScript, plan, unpatchScript, unwrapCommand, wrapperPath } from "../src/statusline";
import { FakeHost } from "./fakeHost";
import { testEnvironment } from "./support/modes";
import { repoPath } from "./support/repo";

const SNIPPET = fs.readFileSync(repoPath("statusline-snippet.sh"), "utf8");
// The window each test plans for, made by fakeHome once the process's environment is the test's (its variables are a
// copy of it): its HOME and XDG_DATA_HOME are where plan looks
let host: FakeHost;
const SCRIPT = '#!/usr/bin/env bash\ninput=$(cat)\necho "$(jq -r .model.display_name <<<"$input")"\n';

// (each made-up home is removed once the file's tests are done)
const homes: string[] = [];
after(() => {
  for (const home of homes.splice(0)) fs.rmSync(home, { recursive: true, force: true });
});

// (in the test environment: its PATH's claude that fails, its own XDG folders, no session bus; HOME, the data and
// the cache folders then made up for each test)
function fakeHome(): string {
  testEnvironment();
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "talpy-den-test-"));
  homes.push(home);
  process.env.HOME = home;
  process.env.XDG_DATA_HOME = path.join(home, ".local", "share");
  process.env.XDG_CACHE_HOME = path.join(home, ".cache");
  delete process.env.CLAUDE_CONFIG_DIR;
  host = new FakeHost();
  return home;
}

function write(file: string, text: string) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
}

test("the snippet goes right after input=$(cat), once, and comes out again", () => {
  const patched = patchScript(SCRIPT, SNIPPET)!;
  assert.ok(patched.indexOf(MARK_START) > patched.indexOf("input=$(cat)"));
  assert.ok(patched.indexOf(MARK_START) < patched.indexOf("echo"));
  assert.equal(patchScript(patched, SNIPPET), patched);
  assert.equal(unpatchScript(patched), SCRIPT);
  assert.equal(patchScript("#!/bin/sh\necho hi\n", SNIPPET), null);
  // an older copy (bash-only, say) is replaced by the current one
  const older = patched.replace(/^\(\n[\s\S]*?^\) 2>\/dev\/null(?: \|\| :)?\n/m, "(\n  echo old $'\\t'\n) 2>/dev/null\n");
  assert.notEqual(older, patched);
  assert.equal(patchScript(older, SNIPPET), patched);
});

test("wrapped commands give back the previous command", () => {
  const w = "/home/alice/.local/share/claude-status/statusline.sh";
  assert.equal(unwrapCommand(w, w), "");
  assert.equal(unwrapCommand(`${w} 'npx ccusage statusline'`, w), "npx ccusage statusline");
  assert.equal(unwrapCommand(`${w} 'echo it'"'"'s'`, w), "echo it's");
  assert.equal(unwrapCommand("bash ~/statusline.sh", w), null);
});

test("set up and remove on a machine with three kinds of profiles", () => {
  const home = fakeHome();
  // a stock profile without a status line
  fs.mkdirSync(path.join(home, ".claude", "projects"), { recursive: true });
  // a profile with a status-line script
  write(path.join(home, ".claude-work", "statusline.sh"), SCRIPT);
  write(path.join(home, ".claude-work", "settings.json"), JSON.stringify({ statusLine: { type: "command", command: "bash ~/.claude-work/statusline.sh" } }, null, 2));
  // a profile whose status line is some other command
  write(path.join(home, ".claude-other", "settings.json"), JSON.stringify({ model: "opus", statusLine: { type: "command", command: "echo other" } }, null, 4));

  const setup = plan(SNIPPET, false, settingsOf(host), host.environment.variables);
  const files = setup.changes.map((c) => path.relative(home, c.file)).sort();
  assert.deepEqual(files, [".claude-other/settings.json", ".claude-work/statusline.sh", ".claude/settings.json", ".local/share/talpy-den/statusline.sh"]);
  apply(setup.changes);
  assert.equal(plan(SNIPPET, false, settingsOf(host), host.environment.variables).changes.length, 0, "a second setup changes nothing");

  const other = JSON.parse(fs.readFileSync(path.join(home, ".claude-other", "settings.json"), "utf8"));
  assert.equal(other.model, "opus");
  assert.equal(unwrapCommand(other.statusLine.command, wrapperPath()), "echo other");
  assert.ok(fs.readFileSync(path.join(home, ".claude-work", "statusline.sh"), "utf8").includes(MARK_START));
  assert.ok(fs.readdirSync(path.join(home, ".claude-work")).some((f) => f.startsWith("statusline.sh.bak.")), "backed up");

  // The wrapper keeps the previous status line's output and saves the snapshot
  const input = JSON.stringify({ session_id: "abc-123", transcript_path: path.join(home, ".claude-other", "projects", "p", "abc-123.jsonl") });
  const run = spawnSync("bash", ["-c", other.statusLine.command], { input, encoding: "utf8", env: { ...process.env, HOME: home } });
  assert.equal(run.stdout.trim(), "other");
  const hasJq = spawnSync("jq", ["--version"]).status === 0;
  if (hasJq) assert.ok(fs.existsSync(path.join(home, ".cache", "talpy-den", "statusline", ".claude-other", "abc-123.json")));

  apply(plan(SNIPPET, true, settingsOf(host), host.environment.variables).changes);
  assert.equal(fs.readFileSync(path.join(home, ".claude-work", "statusline.sh"), "utf8"), SCRIPT);
  const restored = JSON.parse(fs.readFileSync(path.join(home, ".claude-other", "settings.json"), "utf8"));
  assert.equal(restored.statusLine.command, "echo other");
  const stock = JSON.parse(fs.readFileSync(path.join(home, ".claude", "settings.json"), "utf8"));
  assert.equal(stock.statusLine, undefined);
});

test("the wrapper is written first, and put back when it's gone or old", () => {
  const home = fakeHome();
  fs.mkdirSync(path.join(home, ".claude", "projects"), { recursive: true });
  const setup = plan(SNIPPET, false, settingsOf(host), host.environment.variables);
  assert.equal(setup.changes[0].file, wrapperPath(), "a status line never points at a script not written yet");
  apply(setup.changes);
  assert.equal(fs.statSync(wrapperPath()).mode & 0o777, 0o755);
  fs.rmSync(wrapperPath());
  const again = plan(SNIPPET, false, settingsOf(host), host.environment.variables);
  assert.deepEqual(again.changes.map((c) => c.file), [wrapperPath()], "settings stay, the wrapper comes back");
  apply(again.changes);
  fs.writeFileSync(wrapperPath(), "#!/bin/sh\n# an older wrapper\n");
  assert.deepEqual(plan(SNIPPET, false, settingsOf(host), host.environment.variables).changes.map((c) => c.file), [wrapperPath()]);
});

test("the wrapper is labelled Talpy Den's alone, and one VS Code labelled is up to date", () => {
  const home = fakeHome();
  fs.mkdirSync(path.join(home, ".claude", "projects"), { recursive: true });
  const [wrapper] = plan(SNIPPET, false, settingsOf(host), host.environment.variables).changes;
  assert.equal(wrapper.file, wrapperPath());
  assert.equal(wrapper.after.split("\n")[1], "# Talpy Den: keeps a copy of the status-line input for the plan");
  assert.ok(!wrapper.after.includes("VS Code"), "written by VS Code or the app alike");
  // one VS Code wrote before the app could (its label "Talpy Den (VS Code)", the command by its title then), the rest the
  // same: nothing to change
  const before = wrapper.after.replace("# Talpy Den: keeps", "# Talpy Den (VS Code): keeps").replace("Remove Claude's\n", "Remove the\n");
  assert.notEqual(before.split("\n")[3], wrapper.after.split("\n")[3]);
  write(wrapperPath(), before);
  write(path.join(home, ".claude", "settings.json"), JSON.stringify({ statusLine: { type: "command", command: wrapperPath() } }));
  const again = plan(SNIPPET, false, settingsOf(host), host.environment.variables);
  assert.deepEqual([again.changes, again.notes], [[], ["~/.claude: already set up."]]);
  // but its body out of date: written again, with the label of now
  write(wrapperPath(), before.replace("input=$(cat)", "input=$(cat -)"));
  const [rewritten] = plan(SNIPPET, false, settingsOf(host), host.environment.variables).changes;
  assert.equal(rewritten.after, wrapper.after);
});

test("more ways to read the input, a last line without its newline, $HOME in the command", () => {
  for (const line of ['input="$(cat)"', "input=$(cat -)", "input=$(cat) # the JSON"]) {
    const patched = patchScript(`#!/bin/sh\n${line}`, SNIPPET)!;
    assert.ok(patched.startsWith(`#!/bin/sh\n${line}\n${MARK_START}`), line);
  }
  assert.equal(patchScript("#!/bin/sh\ninput=$(cat) &&\n  echo x\n", SNIPPET), null, "a line that goes on");
  const home = fakeHome();
  write(path.join(home, ".claude", "statusline.sh"), SCRIPT);
  write(path.join(home, ".claude", "settings.json"), JSON.stringify({ statusLine: { type: "command", command: "bash $HOME/.claude/statusline.sh" } }));
  const files = plan(SNIPPET, false, settingsOf(host), host.environment.variables).changes.map((c) => path.relative(home, c.file));
  assert.deepEqual(files, [".claude/statusline.sh"], "the script itself is patched, not wrapped");
});

test("a settings.json that is a link stays a link, and profiles sharing one file get one change", () => {
  const home = fakeHome();
  const shared = path.join(home, "dotfiles", "claude-settings.json");
  write(shared, JSON.stringify({ model: "opus" }, null, 2));
  for (const name of [".claude-a", ".claude-b"]) {
    fs.mkdirSync(path.join(home, name, "projects"), { recursive: true });
    fs.symlinkSync(shared, path.join(home, name, "settings.json"));
  }
  const setup = plan(SNIPPET, false, settingsOf(host), host.environment.variables);
  assert.equal(setup.changes.filter((c) => c.file.endsWith("settings.json") || c.file === shared).length, 1);
  assert.equal(setup.changes.find((c) => c.file.endsWith("settings.json") || c.file === shared)!.file, fs.realpathSync(shared));
  apply(setup.changes);
  for (const name of [".claude-a", ".claude-b"]) assert.ok(fs.lstatSync(path.join(home, name, "settings.json")).isSymbolicLink());
  assert.match(JSON.parse(fs.readFileSync(shared, "utf8")).statusLine.command, /statusline\.sh/);
  assert.equal(JSON.parse(fs.readFileSync(shared, "utf8")).model, "opus");
});

test("what the first name set up is brought up to date: its snippet block and its wrapper", () => {
  const home = fakeHome();
  // a script with the snippet under its first name
  const old = SCRIPT.replace("input=$(cat)\n", "input=$(cat)\n# >>> claude-widget >>>\n: old snippet\n# <<< claude-widget <<<\n");
  write(path.join(home, ".claude-work", "statusline.sh"), old);
  write(path.join(home, ".claude-work", "settings.json"), JSON.stringify({ statusLine: { type: "command", command: "bash ~/.claude-work/statusline.sh" } }));
  // a profile whose status line the wrapper of the first name wraps
  const oldWrapper = path.join(home, ".local", "share", "claude-status", "statusline.sh");
  write(path.join(home, ".claude-other", "settings.json"), JSON.stringify({ statusLine: { type: "command", command: `${oldWrapper} 'echo other'` } }));

  const setup = plan(SNIPPET, false, settingsOf(host), host.environment.variables);
  const byFile = new Map(setup.changes.map((c) => [path.relative(home, c.file), c]));
  const script = byFile.get(".claude-work/statusline.sh")!;
  assert.ok(!script.after.includes("claude-widget"), "the old block is replaced");
  assert.equal(script.after.split(MARK_START).length - 1, 1);
  const settings = JSON.parse(byFile.get(".claude-other/settings.json")!.after);
  assert.equal(settings.statusLine.command, `${wrapperPath()} 'echo other'`, "its previous command is kept, the wrapper is the new one");
  assert.ok(byFile.has(".local/share/talpy-den/statusline.sh"));

  // removing takes the old block out too, and unwraps the old wrapper
  const removal = plan(SNIPPET, true, settingsOf(host), host.environment.variables);
  const gone = new Map(removal.changes.map((c) => [path.relative(home, c.file), c]));
  assert.equal(gone.get(".claude-work/statusline.sh")!.after, SCRIPT);
  assert.equal(JSON.parse(gone.get(".claude-other/settings.json")!.after).statusLine.command, "echo other");
});
