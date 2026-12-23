// The app's first start (core/src/app/firstStart.ts): install.sh's steps and words, each asked in a modal message
// (FakeHost answers each by its text), each undoable. Every test runs in a world of its own inside the test
// environment: a made-up home with its XDG folders, a folder of the "system's" units (appUnits), the state file, and
// a PATH that is only the test's stubs, so nothing here can reach the real systemd user manager, autostart folder
// or profiles: a systemctl that answers `show` from a file the test writes and notes every call, a jq that answers
// its version, and a pane.py of the test's own (run by the real python3) that notes its calls and keeps each hook
// on or off in a file.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";
import { test } from "node:test";
import { Consent } from "../src/agents/acp/consent";
import { registryAgent } from "../src/agents/acp/registry";
import { APP_ID, appSetUp, autostartEntry, firstStart, followStartAtLogin, oneAtATime, claudeHereIn, claudeSaid, planAccountIn, type SetupDeps, usageBarsWantedIn } from "../src/app/firstStart";
import { SettingsFile } from "../src/app/settingsFile";
import { StateFile } from "../src/app/stateFile";
import { Emitter } from "../src/events";
import { settingsOf } from "../src/settings";
import { MARK_START } from "../src/statusline";
import { FakeHost } from "./fakeHost";
import { testEnvironment } from "./support/modes";
import { repoPath } from "./support/repo";

const SNIPPET = fs.readFileSync(repoPath("statusline-snippet.sh"), "utf8");
const PYTHON = spawnSync("sh", ["-c", "command -v python3"], { encoding: "utf8" }).stdout.trim();
const SHOW = "--user show -p FragmentPath -p UnitFileState -p ActiveState talpy-den-core.socket";

const FIRST = "Set up Talpy Den";
const FIRST_DETAIL =
  "Setup enables the Talpy Den background service (talpy-den-core.socket), then asks you about each of these:\n" +
  "• Plan usage bars in Claude Code's status line\n" +
  "• Answering Claude's permission prompts from Talpy Den\n" +
  "• Live mode, which shows each step of Claude's chats as it happens\n" +
  "• Starting Talpy Den when you log in\n" +
  "• Checking for new versions\n\n" +
  "You can change any of these later. The summary at the end shows how.";
const ADD_AGENTS = "Add the coding agents found on this computer?";
const REPLACE = "Replace the background service installed by install.sh?";
const SET_UP_BARS = "Add plan usage bars to Claude Code's status line?";
const RELAY = "Answer Claude's permission prompts from Talpy Den?";
const LIVE = "Turn on live mode for Claude's chats?";
const LOGIN = "Start Talpy Den when you log in?";
const UPDATES = "Check for new versions of Talpy Den?";
const LAST = "Setup complete";
const CORE_ON = "The background service is enabled. To disable it, run: systemctl --user disable --now talpy-den-core.socket";

interface World {
  deps: SetupDeps;
  host: FakeHost;
  root: string;
  home: string;
  appUnits: string;
  userUnits: string;
  show(fragment: string, unitFileState: string, activeState: string): void;
  fails(command: string): void; // systemctl's command (its verb) fails from now on
  systemctl(): string[]; // what systemctl was asked, a line each
  pane(): string[]; // what pane.py was asked (without --config-dir)
  hook(kind: "relay" | "live", on: boolean): void;
  hookFails(kind: "relay" | "live"): void; // pane.py's `on` answers not ok from now on
  quit(): void; // the app quits (its quitting signal aborted)
  answer(answers: Record<string, string | undefined>): void; // each question's button, by its text (none: Escape)
  texts(): string[]; // the messages' texts, in order
  last(): { text: string; detail?: string } | undefined; // the last message
}

function write(file: string, text: string, mode?: number): void {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text, mode === undefined ? undefined : { mode });
}

// A world of its own (see the top); systemctl: false for one with none on PATH; checkout: the app run as `electron .`
function world(o: { systemctl?: boolean; checkout?: boolean; imported?: { plasma: number; vscode: number } } = {}): World {
  const t = testEnvironment();
  const root = fs.mkdtempSync(path.join(t.root, "first-start-"));
  const home = path.join(root, "home");
  const bin = path.join(root, "bin");
  const code = path.join(root, "code");
  const appUnits = path.join(root, "system-units");
  const showFile = path.join(root, "show");
  const failsFile = path.join(root, "fails"); // (the systemctl commands that fail, a line each: "enable")
  const systemctlLog = path.join(root, "systemctl.log");
  const paneLog = path.join(code, "calls.log");
  for (const dir of [bin, code, appUnits, path.join(home, ".claude", "projects")]) fs.mkdirSync(dir, { recursive: true });
  const env: NodeJS.ProcessEnv = {
    HOME: home,
    PATH: bin, // (the stubs alone: no real systemctl can run)
    XDG_CONFIG_HOME: path.join(home, ".config"),
    XDG_DATA_HOME: path.join(home, ".local", "share"),
    XDG_STATE_HOME: path.join(home, ".local", "state"),
    XDG_CACHE_HOME: path.join(home, ".cache"),
    XDG_RUNTIME_DIR: process.env.XDG_RUNTIME_DIR,
    DBUS_SESSION_BUS_ADDRESS: process.env.DBUS_SESSION_BUS_ADDRESS,
    LANG: "C.UTF-8",
  };
  write(showFile, "FragmentPath=\nUnitFileState=\nActiveState=inactive\n");
  write(systemctlLog, "");
  if (o.systemctl !== false) {
    write(path.join(bin, "systemctl"), [
      "#!/bin/sh",
      "PATH=/usr/bin:/bin",
      `printf '%s\\n' "$*" >> '${systemctlLog}'`,
      `[ "$1 $2" = "--user show" ] && cat '${showFile}'`,
      `[ -f '${failsFile}' ] && grep -qxF -- "$2" '${failsFile}' && { echo "Failed to $2 talpy-den-core.socket: Unit talpy-den-core.socket is masked." >&2; exit 1; }`,
      "exit 0",
    ].join("\n") + "\n", 0o755);
  }
  write(path.join(bin, "jq"), "#!/bin/sh\necho jq-1.7.1\n", 0o755);
  write(path.join(code, "pane.py"), [
    "import json, os, sys",
    "here = os.path.dirname(os.path.abspath(__file__))",
    "args = [a for i, a in enumerate(sys.argv[1:]) if a != '--config-dir' and sys.argv[i] != '--config-dir']",
    "with open(os.path.join(here, 'calls.log'), 'a') as f:",
    "    f.write(' '.join(args) + '\\n')",
    "kind, what = args[0][2:], args[1]",
    "if os.path.exists(os.path.join(here, 'slow')):",
    "    import time; time.sleep(0.4)",
    "flag = os.path.join(here, kind + '-on')",
    "if what == 'status':",
    "    print(json.dumps({'ok': True, 'on': os.path.exists(flag)}))",
    "elif os.path.exists(os.path.join(here, kind + '-fails')):",
    "    print(json.dumps({'ok': False, 'message': 'the hook could not be written'}))",
    "else:",
    "    open(flag, 'w').close()",
    "    print(json.dumps({'ok': True, 'message': kind + ' on'}))",
  ].join("\n") + "\n");
  write(paneLog, "");
  const host = new FakeHost({ client: "app" });
  host.environment.variables = env;
  const execPath = o.checkout ? path.join(root, "checkout", "node_modules", "electron", "dist", "electron") : path.join(root, "opt", "talpy-den", "talpy-den");
  const quitting = new AbortController();
  const deps: SetupDeps = {
    host, settings: settingsOf(host), state: new StateFile(path.join(root, "app-state.json"), () => undefined), env,
    python: PYTHON, codeDir: code, snippet: SNIPPET, appUnits, execPath, ...(o.imported ? { imported: o.imported } : {}),
    quitting: quitting.signal,
  };
  const lines = (file: string) => fs.readFileSync(file, "utf8").split("\n").filter(Boolean);
  return {
    deps, host, root, home, appUnits, userUnits: path.join(home, ".config", "systemd", "user"), quit: () => quitting.abort(),
    show: (fragment, unitFileState, activeState) => write(showFile, `ActiveState=${activeState}\nFragmentPath=${fragment}\nUnitFileState=${unitFileState}\n`),
    fails: (command) => fs.appendFileSync(failsFile, `${command}\n`),
    systemctl: () => lines(systemctlLog),
    pane: () => lines(paneLog),
    hook: (kind, on) => (on ? fs.writeFileSync(path.join(code, `${kind}-on`), "") : fs.rmSync(path.join(code, `${kind}-on`), { force: true })),
    hookFails: (kind) => fs.writeFileSync(path.join(code, `${kind}-fails`), ""),
    answer: (answers) => {
      host.answer.message = (text) => answers[text];
    },
    texts: () => host.recorded.messages.map((m) => m.text),
    last: () => {
      const m = host.recorded.messages.at(-1);
      return m && { text: m.text, detail: m.options?.detail };
    },
  };
}

// The app's own units, where the rpm puts them (appUnits)
function appUnitsIn(w: World): void {
  for (const unit of ["talpy-den-core.socket", "talpy-den-core.service"]) write(path.join(w.appUnits, unit), `# the app's ${unit}\n`);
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

// Each later question answered No, or as given
const setUpAnd = (answers: Record<string, string | undefined> = {}) =>
  ({ [FIRST]: "Set Up…", [REPLACE]: "No", [RELAY]: "No", [LIVE]: "No", [LOGIN]: "No", [UPDATES]: "No", ...answers });

test("the app's core socket is enabled and started", async () => {
  const w = world();
  appUnitsIn(w);
  w.show(path.join(w.appUnits, "talpy-den-core.socket"), "disabled", "inactive");
  w.answer(setUpAnd());
  const report = await firstStart(w.deps);
  assert.equal(report?.core, "done");
  assert.deepEqual(w.systemctl(), [SHOW, "--user enable --now talpy-den-core.socket"]);
  assert.ok(!w.texts().includes(REPLACE), "not asked: the app's own");
  assert.equal(w.last()?.text, LAST);
  assert.ok(w.last()?.detail?.split("\n").includes(`• ${CORE_ON}`), w.last()?.detail);

  // enabled and listening: already, nothing run but the look
  w.show(path.join(w.appUnits, "talpy-den-core.socket"), "enabled", "active");
  const again = await firstStart(w.deps, true);
  assert.equal(again?.core, "already");
  assert.deepEqual(w.systemctl().slice(2), [SHOW]);
  assert.ok(w.last()?.detail?.split("\n").includes(
    "• The background service was already enabled. To disable it, run: systemctl --user disable --now talpy-den-core.socket"));

  // enabled but not listening (not started in this session yet): started, not reported already
  w.show(path.join(w.appUnits, "talpy-den-core.socket"), "enabled", "inactive");
  assert.equal((await firstStart(w.deps, true))?.core, "done");
  assert.deepEqual(w.systemctl().slice(3), [SHOW, "--user enable --now talpy-den-core.socket"]);

  // systemctl refusing (a masked unit): failed, said with what failed, in the log with systemctl's words, and the rest
  // goes on
  w.show(path.join(w.appUnits, "talpy-den-core.socket"), "masked", "inactive");
  w.fails("enable");
  const refused = await firstStart(w.deps, true);
  assert.equal(refused?.core, "failed");
  assert.equal(refused?.login, "skipped", "the rest went on");
  assert.equal(w.last()?.detail?.split("\n")[0],
    "• The background service couldn't be enabled (systemctl --user enable --now talpy-den-core.socket failed). Talpy Den runs it inside the app instead.");
  assert.ok(w.host.recorded.logs.includes(
    "warn First start: systemctl --user enable --now talpy-den-core.socket failed (exit 1): Failed to enable talpy-den-core.socket: Unit talpy-den-core.socket is masked."),
    w.host.recorded.logs.join("\n"));
});

test("a socket in ActiveState failed is reset and started again, not reported already", async () => {
  const w = world();
  appUnitsIn(w);
  w.show(path.join(w.appUnits, "talpy-den-core.socket"), "enabled", "failed");
  w.answer(setUpAnd());
  const report = await firstStart(w.deps);
  assert.equal(report?.core, "done");
  assert.deepEqual(w.systemctl(), [
    SHOW,
    "--user reset-failed talpy-den-core.socket talpy-den-core.service",
    "--user start talpy-den-core.socket",
  ]);
  assert.ok(w.last()?.detail?.split("\n").includes(`• ${CORE_ON}`));

  // failed and not enabled (turned off since): reset, then enabled and started
  w.show(path.join(w.appUnits, "talpy-den-core.socket"), "disabled", "failed");
  assert.equal((await firstStart(w.deps, true))?.core, "done");
  assert.deepEqual(w.systemctl().slice(3), [
    SHOW,
    "--user reset-failed talpy-den-core.socket talpy-den-core.service",
    "--user enable --now talpy-den-core.socket",
  ]);
});

test("a core install.sh installed is replaced only on yes, as install.sh --uninstall --core removes it", async () => {
  const w = world();
  appUnitsIn(w);
  for (const unit of ["talpy-den-core.socket", "talpy-den-core.service"]) write(path.join(w.userUnits, unit), `# install.sh's ${unit}\n`);
  const core = path.join(w.home, ".local", "share", "talpy-den", "core");
  write(path.join(core, "talpy-den-core.js"), "// install.sh's core\n");
  write(path.join(w.home, ".local", "share", "talpy-den", "statusline.sh"), "# the wrapper\n"); // (not the core's: it stays)
  w.show(path.join(w.userUnits, "talpy-den-core.socket"), "enabled", "active");

  // No: install.sh's stays as it is
  const before = snapshot(w.home);
  w.answer(setUpAnd({ [REPLACE]: "No" }));
  assert.equal((await firstStart(w.deps))?.core, "skipped");
  const asked = w.host.recorded.messages.find((m) => m.text === REPLACE);
  assert.deepEqual([asked?.level, asked?.options?.modal, asked?.actions], ["warning", true, ["Yes", "No"]]);
  assert.equal(asked?.options?.detail,
    "This removes its units from ~/.config/systemd/user and its files from ~/.local/share/talpy-den/core, as " +
    "./install.sh --uninstall --core does, then enables the app's own service.");
  assert.deepEqual(w.systemctl(), [SHOW]);
  assert.deepEqual(snapshot(path.join(w.home, ".config", "systemd")), { "user/talpy-den-core.service": "# install.sh's talpy-den-core.service\n", "user/talpy-den-core.socket": "# install.sh's talpy-den-core.socket\n" });
  assert.equal(fs.readFileSync(path.join(core, "talpy-den-core.js"), "utf8"), before[".local/share/talpy-den/core/talpy-den-core.js"]);
  assert.ok(w.last()?.detail?.split("\n").includes("• The background service installed by install.sh was kept. To remove it, run: ./install.sh --uninstall --core"));

  // Yes: removed as install.sh --uninstall --core does (a daemon-reload that fails goes on, as there), then the app's
  // own turned on
  w.answer(setUpAnd({ [REPLACE]: "Yes" }));
  w.fails("daemon-reload");
  assert.equal((await firstStart(w.deps, true))?.core, "done");
  assert.deepEqual(w.systemctl().slice(1), [
    SHOW,
    "--user disable --now talpy-den-core.socket talpy-den-core.service",
    "--user daemon-reload",
    "--user enable --now talpy-den-core.socket",
  ]);
  assert.equal(fs.existsSync(path.join(w.userUnits, "talpy-den-core.socket")), false);
  assert.equal(fs.existsSync(path.join(w.userUnits, "talpy-den-core.service")), false);
  assert.equal(fs.existsSync(core), false);
  assert.equal(fs.readFileSync(path.join(w.home, ".local", "share", "talpy-den", "statusline.sh"), "utf8"), "# the wrapper\n");
  // (VS Code's windows lost install.sh's core with it, and run their own till they're reloaded: said)
  assert.ok(w.last()?.detail?.split("\n").includes("• The background service is enabled. Open VS Code windows use it after a reload. To disable it, run: systemctl --user disable --now talpy-den-core.socket"), w.last()?.detail);

  // install.sh's, with no core of the app's to put in its place (the app run from a checkout): not asked
  const plain = world();
  write(path.join(plain.userUnits, "talpy-den-core.socket"), "# install.sh's\n");
  plain.show(path.join(plain.userUnits, "talpy-den-core.socket"), "enabled", "active");
  plain.answer(setUpAnd({ [REPLACE]: "Yes" }));
  assert.equal((await firstStart(plain.deps))?.core, "unavailable");
  assert.ok(!plain.texts().includes(REPLACE));
  assert.deepEqual(plain.systemctl(), [SHOW]);
  assert.ok(plain.last()?.detail?.split("\n").includes("• The background service installed by install.sh is in use."));
});

test("the status line's change is shown before it's made, and nothing changes on no", async () => {
  const w = world();
  const script = path.join(w.home, ".claude-work", "statusline.sh");
  write(script, '#!/usr/bin/env bash\ninput=$(cat)\necho "$(jq -r .model.display_name <<<"$input")"\n');
  write(path.join(w.home, ".claude-work", "settings.json"), JSON.stringify({ statusLine: { type: "command", command: "bash ~/.claude-work/statusline.sh" } }));
  const before = snapshot(w.home);
  w.answer(setUpAnd({ [SET_UP_BARS]: undefined }));
  assert.equal((await firstStart(w.deps))?.statusLine, "skipped");
  const asked = w.host.recorded.messages.find((m) => m.text === SET_UP_BARS);
  assert.deepEqual([asked?.options?.modal, asked?.actions], [true, ["Yes", "No"]], "Yes and No, as setup's other questions");
  assert.equal(asked?.options?.detail,
    "• the wrapper script\n   ~/.local/share/talpy-den/statusline.sh\n" +
    "• ~/.claude: a status line that only saves the usage (shows nothing)\n   ~/.claude/settings.json\n" +
    "• ~/.claude-work: snippet added to its status-line script\n   ~/.claude-work/statusline.sh\n\n" +
    "A backup of each changed file is saved next to it (.bak.<time>).");
  assert.deepEqual(snapshot(w.home), before, "nothing changed");
  assert.ok(w.last()?.detail?.split("\n").includes("• Plan usage bars were not added. To add them later, choose Set Up Claude's Plan Usage Bars…"));

  // Yes: changed, each file backed up; and set up already the next time
  w.answer(setUpAnd({ [SET_UP_BARS]: "Yes" }));
  assert.equal((await firstStart(w.deps, true))?.statusLine, "done");
  assert.ok(fs.readFileSync(script, "utf8").includes(MARK_START));
  assert.ok(fs.readdirSync(path.dirname(script)).some((f) => f.startsWith("statusline.sh.bak.")));
  assert.ok(w.last()?.detail?.split("\n").includes(
    "• Plan usage bars were added to Claude Code's status line, with a backup of each changed file. To remove them, choose Remove Claude's Plan Usage Status-Line Snippet…"));
  assert.equal((await firstStart(w.deps, true))?.statusLine, "already");
  assert.ok(w.last()?.detail?.split("\n").includes("• Plan usage bars are already in Claude Code's status line. To remove them, choose Remove Claude's Plan Usage Status-Line Snippet…"));
});

// Only while the usage bars are wanted (the window's context: an account with no plan usage or old numbers): with every
// account's numbers coming in, the step is skipped unasked, nothing changed, and the first message doesn't list it; not
// known yet (no status: the context doesn't say), asked as before
test("the status line's step is skipped unasked while every account's plan usage comes in", async () => {
  const w = world();
  const before = snapshot(w.home);
  let said: boolean | undefined = false;
  w.deps.usageBarsWanted = () => said;
  w.answer(setUpAnd());
  assert.equal((await firstStart(w.deps))?.statusLine, "skipped");
  assert.ok(!w.texts().includes(SET_UP_BARS), "not asked");
  assert.equal(w.host.recorded.messages[0].options?.detail, FIRST_DETAIL.replace("• Plan usage bars in Claude Code's status line\n", ""));
  assert.deepEqual(snapshot(w.home), before, "nothing changed");
  assert.equal(w.last()?.detail?.split("\n")[2], "• Plan usage is already available, so the status line was not changed. If an account's bars " +
    "stay empty, choose Set Up Claude's Plan Usage Bars…");
  for (const wanted of [true, undefined]) {
    said = wanted;
    w.host.recorded.messages.length = 0;
    w.answer(setUpAnd({ [SET_UP_BARS]: undefined }));
    await firstStart(w.deps, true);
    assert.ok(w.texts().includes(SET_UP_BARS), String(wanted));
    assert.equal(w.host.recorded.messages.find((m) => m.text === FIRST)?.options?.detail, FIRST_DETAIL, String(wanted));
  }
  // (the window's word: its context's key, when it has one)
  assert.deepEqual([undefined, { context: {} }, { context: { "talpyDen.usageBarsWanted": false } }, { context: { "talpyDen.usageBarsWanted": true } }]
    .map(usageBarsWantedIn), [undefined, undefined, false, true]);
  assert.deepEqual([undefined, { context: {} }, { context: { "talpyDen.planAccount": false } }].map(planAccountIn), [undefined, undefined, false]);
});

// Not wanted for want of a Claude plan account (Claude Code not started yet, or API keys only): skipped unasked as
// well, and the summary says why, not that plan usage comes in
test("with no Claude plan account yet, the skipped status line's step says so", async () => {
  const w = world();
  w.deps.usageBarsWanted = () => false;
  w.deps.planAccount = () => false;
  w.answer(setUpAnd());
  assert.equal((await firstStart(w.deps))?.statusLine, "skipped");
  assert.ok(!w.texts().includes(SET_UP_BARS), "not asked");
  assert.equal(w.last()?.detail?.split("\n")[2], "• No Claude plan account is signed in yet, so the status line was not changed. If an " +
    "account's bars stay empty after you sign in, choose Set Up Claude's Plan Usage Bars…");
});

// Another agent alone: nothing of Claude's asked, and no Claude folder made
test("with no Claude account on this computer, the steps for Claude are skipped unasked", async () => {
  const w = world();
  const before = snapshot(w.home);
  w.deps.claudeHere = () => false;
  w.answer(setUpAnd());
  const report = await firstStart(w.deps);
  assert.deepEqual([report?.statusLine, report?.relay, report?.live], ["skipped", "skipped", "skipped"]);
  assert.ok(!w.texts().some((t) => [SET_UP_BARS, RELAY, LIVE].includes(t)), "not asked");
  assert.ok(!/Claude|Live mode/.test(w.host.recorded.messages[0].options?.detail ?? ""), "the first message lists none of them");
  assert.deepEqual(w.last()?.detail?.split("\n").filter((l) => /Claude|ermission|ive mode|status line/.test(l)),
    ["• Claude Code isn't set up on this computer. If you add it later, choose Set Up Talpy Den Again… for its settings."], "one line for all three");
  assert.deepEqual(snapshot(w.home), before, "nothing changed");
  assert.deepEqual([undefined, { context: {} }, { context: { "talpyDen.claudeHere": false } }].map(claudeHereIn), [undefined, undefined, false]);
});

// The agents installed here are looked for as the Agents page looks (their commands on PATH and in the folders agents are
// installed in; none started: each stub would leave a file) and added on one yes, before Claude's questions
test("the coding agents found here are offered in one question, only those not added yet", async () => {
  const w = world();
  const ran = path.join(w.root, "ran");
  const install = (file: string) => write(file, `#!/bin/sh\necho "$0" >> '${ran}'\n`, 0o755);
  install(path.join(w.home, ".local", "bin", "codex-acp"));
  install(path.join(w.root, "bin", "goose")); // (a name other programs use too: its path is said)
  w.deps.claudeHere = () => false;
  const goose = `goose (${path.join(w.root, "bin", "goose")})`;

  // No: nothing added
  w.answer(setUpAnd({ [ADD_AGENTS]: "No" }));
  assert.equal((await firstStart(w.deps))?.agents, "skipped");
  assert.match(w.host.recorded.messages[0].options?.detail ?? "", /each of these:\n• Adding the coding agents found on this computer\n/);
  assert.equal(w.texts()[1], ADD_AGENTS);
  assert.equal(w.host.recorded.messages[1].options?.detail,
    `Found: Codex, ${goose}. New Chat offers the agents you add. You can add or remove them later in Settings → Agents.`);
  assert.deepEqual(w.deps.settings.agents(), {});
  assert.equal(w.last()?.detail?.split("\n")[1], `• Not added: Codex, ${goose}. To add an agent later, open Settings → Agents and choose Add Agent…`);

  // one added since: the other alone is asked about, and Yes adds it
  await w.host.settings.update("agents", { "codex-acp": true });
  w.answer(setUpAnd({ [ADD_AGENTS]: "Yes" }));
  assert.equal((await firstStart(w.deps, true))?.agents, "done");
  assert.ok(w.host.recorded.messages.filter((m) => m.text === ADD_AGENTS).at(-1)?.options?.detail?.startsWith(`Found: ${goose}. `));
  assert.deepEqual(w.deps.settings.agents(), { "codex-acp": true, goose: true });

  // all added: not asked, nor listed first; another installed since is found
  w.host.recorded.messages.length = 0;
  assert.equal((await firstStart(w.deps, true))?.agents, "already");
  assert.ok(!w.texts().includes(ADD_AGENTS) && !w.host.recorded.messages[0].options?.detail?.includes("coding agents"));
  assert.equal(w.last()?.detail?.split("\n")[1], `• The coding agents found on this computer were already added: Codex, ${goose}. To change this, open Settings → Agents.`);
  install(path.join(w.home, ".local", "bin", "gemini"));
  assert.equal((await firstStart(w.deps, true))?.agents, "done");
  assert.deepEqual(w.deps.settings.agents(), { "codex-acp": true, goose: true, gemini: true });
  assert.equal(fs.existsSync(ran), false, "none started");

  // Codex itself, without the adapter Talpy Den talks to it through: offered all the same (pi's name is other programs' too),
  // and what's left said, the page that installs it one press away
  const own = world();
  write(path.join(own.home, ".local", "bin", "codex"), "#!/bin/sh\n", 0o755);
  write(path.join(own.home, ".local", "bin", "pi"), "#!/bin/sh\n", 0o755);
  own.answer(setUpAnd({ [ADD_AGENTS]: "Yes" }));
  assert.equal((await firstStart(own.deps))?.agents, "done");
  const both = "New Chat offers Codex and pi ACP once their adapters, the programs Talpy Den talks to them through, are installed. To install them, choose Set Up… in Settings → Agents.";
  assert.equal(own.host.recorded.messages.find((m) => m.text === ADD_AGENTS)?.options?.detail,
    `Found: Codex, pi ACP (~/.local/bin/pi). New Chat offers the agents you add. You can add or remove them later in Settings → Agents. ${both}`);
  assert.equal(own.last()?.detail?.split("\n")[1], `• Added: Codex, pi ACP (~/.local/bin/pi). To change this, open Settings → Agents. ${both}`);
  assert.deepEqual([own.host.recorded.messages.at(-1)?.actions, own.host.recorded.settingsOpened], [["Agents…", "Close"], []]);
  assert.deepEqual(own.deps.settings.agents(), { "codex-acp": true, "pi-acp": true });
  // again: the adapter still said, till it's there or npx may start it, npx being here
  const said = async () => {
    own.answer(setUpAnd({ [LAST]: "Agents…" }));
    assert.equal((await firstStart(own.deps, true))?.agents, "already");
    await new Promise((r) => setImmediate(r));
    return [own.last()?.detail?.split("\n")[1].split("Agents. ")[1] ?? "", own.host.recorded.settingsOpened.splice(0)];
  };
  write(path.join(own.home, ".local", "bin", "pi-acp"), "#!/bin/sh\n", 0o755);
  const codex = "New Chat offers Codex once its adapter, the program Talpy Den talks to it through, is installed. To install it, choose Set Up… in Settings → Agents.";
  assert.deepEqual(await said(), [codex, ["agents:"]]);
  const { id, version } = registryAgent("codex-acp")!;
  new Consent(path.join(own.home, ".local", "state", "talpy-den", "agent-consent.json")).allow(id, version, "npx", []);
  assert.deepEqual(await said(), [codex, ["agents:"]], "no npx here");
  write(path.join(own.root, "bin", "npx"), "#!/bin/sh\n", 0o755);
  assert.deepEqual([await said(), own.host.recorded.messages.at(-1)?.actions], [["", []], []]);

  // none here: not asked, one line
  const none = world();
  none.deps.claudeHere = () => false;
  none.answer(setUpAnd());
  assert.equal((await firstStart(none.deps))?.agents, "unavailable");
  assert.ok(!none.texts().includes(ADD_AGENTS));
  assert.equal(none.last()?.detail?.split("\n")[1], "• No coding agent was found on this computer. To add one, open Settings → Agents and choose Add Agent…");
});

// The app asks as its dashboard first shows, before the first check of this computer has answered: the first message
// waits for that word, a few seconds at most, so it lists nothing of Claude's where there's none
test("the first message waits for the first check's word on Claude", async () => {
  const w = world();
  let said: boolean | undefined;
  const changed = new Emitter<void>();
  const port = { get view() { return said === undefined ? { context: {} } : { context: { "talpyDen.claudeHere": said } }; }, onDidChangeView: changed.event };
  w.deps.claudeHere = () => claudeHereIn(port.view);
  w.deps.checked = () => claudeSaid(port);
  w.answer(setUpAnd());
  const running = firstStart(w.deps);
  changed.fire(); // (a view that doesn't say yet)
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(w.texts(), [], "not asked yet");
  said = false;
  changed.fire();
  await running;
  assert.ok(!/Claude|Live mode/.test(w.host.recorded.messages[0].options?.detail ?? ""), w.host.recorded.messages[0].options?.detail);
  await claudeSaid(port); // (known already: at once)
  // no word in time: asked as before
  said = undefined;
  await claudeSaid(port, 20);
  // the app quits meanwhile: nothing asked
  w.host.recorded.messages.length = 0;
  const cut = firstStart(w.deps, true);
  w.quit();
  said = true;
  changed.fire();
  assert.equal(await cut, null);
  assert.deepEqual(w.texts(), []);
});

// The status-line snippet is read only as its step needs it: one that can't be read fails that step alone
test("a status-line snippet that can't be read fails the status line's step alone", async () => {
  const w = world();
  w.deps.snippet = () => {
    throw new Error("ENOENT: no such file or directory, open '/opt/talpy-den/resources/core/statusline-snippet.sh'");
  };
  w.answer(setUpAnd({ [RELAY]: "Yes" }));
  const report = await firstStart(w.deps);
  assert.deepEqual([report?.statusLine, report?.relay], ["failed", "done"], "the rest went on");
  assert.ok(w.texts().includes(LOGIN));
  assert.equal(w.last()?.detail?.split("\n")[2],
    "• The status line was not changed: the status-line snippet couldn't be read " +
    "(ENOENT: no such file or directory, open '/opt/talpy-den/resources/core/statusline-snippet.sh').");
});

test("the hooks are asked as install.sh asks, skipped when already on", async () => {
  const w = world();
  w.answer(setUpAnd({ [RELAY]: "Yes", [LIVE]: "No" }));
  const report = await firstStart(w.deps);
  assert.deepEqual([report?.relay, report?.live], ["done", "skipped"]);
  for (const [text, detail] of [
    [RELAY, "You can still answer them in Claude as well. This adds a hook to settings.json in each Claude profile. To turn it off later, choose Answer Claude's Permission Prompts from Talpy Den…"],
    [LIVE, "Live mode shows each step of Claude's chats as it happens (any other agent's chats always do). This adds a hook to settings.json in each Claude profile; Claude doesn't wait for it. To turn it off later, choose Live Mode for Claude's Chats…"],
  ]) {
    const asked = w.host.recorded.messages.find((m) => m.text === text);
    assert.deepEqual([asked?.level, asked?.options?.modal, asked?.options?.detail, asked?.actions], ["info", true, detail, ["Yes", "No"]]);
  }
  assert.deepEqual(w.pane(), ["--relay status", "--relay on", "--live status"]);
  const lines = w.last()?.detail?.split("\n") ?? [];
  assert.ok(lines.includes("• Claude's permission prompts can be answered from Talpy Den. To turn this off, choose Answer Claude's Permission Prompts from Talpy Den…"), lines.join("\n"));
  assert.ok(lines.includes("• Live mode is off for Claude's chats. To turn it on, choose Live Mode for Claude's Chats…"), lines.join("\n"));

  // both on: not asked; each one's copy brought up to date (on again), as install.sh does
  w.hook("live", true);
  const asked = w.host.recorded.messages.length;
  w.answer(setUpAnd({ [RELAY]: "No", [LIVE]: "No" }));
  const again = await firstStart(w.deps, true);
  assert.deepEqual([again?.relay, again?.live], ["already", "already"]);
  assert.ok(!w.texts().slice(asked).includes(RELAY) && !w.texts().slice(asked).includes(LIVE), "not asked");
  assert.deepEqual(w.pane().slice(3), ["--relay status", "--relay on", "--live status", "--live on"]);
  const now = w.last()?.detail?.split("\n") ?? [];
  assert.ok(now.includes("• Claude's permission prompts can be answered from Talpy Den; its hook is up to date. To turn this off, choose Answer Claude's Permission Prompts from Talpy Den…"), now.join("\n"));
  assert.ok(now.includes("• Live mode is on for Claude's chats; its hook is up to date. To turn it off, choose Live Mode for Claude's Chats…"), now.join("\n"));

  // pane.py refusing: failed, said with its message
  w.hook("live", false);
  w.hookFails("live");
  w.answer(setUpAnd({ [LIVE]: "Yes" }));
  assert.equal((await firstStart(w.deps, true))?.live, "failed");
  assert.ok(w.last()?.detail?.split("\n").includes("• Live mode was not changed: the hook could not be written."), w.last()?.detail);
});

// A step that throws (here a setting of the wrong type, which the app's own settings file refuses: a host may not):
// failed, said in its line and the log, and the rest goes on
test("a step that throws is failed, and the rest goes on", async () => {
  const w = world();
  w.host.set("extraConfigDirs", "not a list");
  w.answer(setUpAnd({ [LOGIN]: "Yes" }));
  const report = await firstStart(w.deps);
  assert.deepEqual([report?.relay, report?.live, report?.login], ["failed", "failed", "done"]);
  const lines = w.last()?.detail?.split("\n") ?? [];
  assert.match(lines[3], /^• Permission prompts: .*map is not a function\.$/);
  assert.match(lines[4], /^• Live mode: .*map is not a function\.$/);
  assert.ok(w.host.recorded.logs.some((l) => /^warn First start: Permission prompts: .*map is not a function$/.test(l)), w.host.recorded.logs.join("\n"));
});

test("start at login writes the autostart entry, and the setting off removes it", async () => {
  const w = world();
  const entry = path.join(w.home, ".config", "autostart", `${APP_ID}.desktop`);
  w.answer(setUpAnd({ [LOGIN]: "Yes" }));
  const report = await firstStart(w.deps);
  assert.equal(report?.login, "done");
  const asked = w.host.recorded.messages.find((m) => m.text === LOGIN);
  assert.deepEqual([asked?.options?.modal, asked?.options?.detail, asked?.actions],
    [true, "It starts in the tray, or with its window on desktops without a tray. You can change this with the Start at login setting.", ["Yes", "No"]]);
  assert.equal(fs.readFileSync(entry, "utf8"), autostartEntry(w.deps.execPath));
  assert.equal(fs.statSync(entry).mode & 0o777, 0o644);
  assert.equal(w.host.settings.get("startAtLogin", undefined), true);
  assert.ok(w.last()?.detail?.split("\n").includes("• Talpy Den will start when you log in. You can change this with the Start at login setting."));
  assert.equal(autostartEntry("/opt/talpy-den/talpy-den"), [
    "[Desktop Entry]",
    "Type=Application",
    "Name=Talpy Den",
    "Comment=Start Talpy Den in the tray when you log in",
    "TryExec=/opt/talpy-den/talpy-den",
    "Exec=/opt/talpy-den/talpy-den --hidden",
    "Icon=talpy-den",
    "Terminal=false",
    "X-GNOME-Autostart-enabled=true",
    "",
  ].join("\n"));
  // (a path a desktop entry must quote: in "…", with \, ", ` and $ escaped, and % doubled)
  assert.match(autostartEntry("/home/me/my apps/50%/talpy-den"), /^Exec="\/home\/me\/my apps\/50%%\/talpy-den" --hidden$/m);
  // (TryExec, a string value, as it is but for \, doubled: a desktop passes over the entry once the binary is gone)
  assert.match(autostartEntry("/home/me/my apps/50%/talpy-den"), /^TryExec=\/home\/me\/my apps\/50%\/talpy-den$/m);
  assert.match(autostartEntry("/x/a\\b/talpy-den"), /^TryExec=\/x\/a\\\\b\/talpy-den$/m);
  // ", $, \ and ` escaped by the quoting rule (\" \$ \\ \`), then each \ doubled by the string's own escapes, read
  // first (the spec: a literal \ in a quoted argument is four), so `"$\`` reads back as typed
  const exec = (p: string) => autostartEntry(p).split("\n").find((l) => l.startsWith("Exec="));
  assert.equal(exec('/x/a"b/talpy-den'), 'Exec="/x/a\\\\"b/talpy-den" --hidden');
  assert.equal(exec("/x/a$b/talpy-den"), 'Exec="/x/a\\\\$b/talpy-den" --hidden');
  assert.equal(exec("/x/a\\b/talpy-den"), 'Exec="/x/a\\\\\\\\b/talpy-den" --hidden');
  assert.equal(exec("/x/a`b/talpy-den"), 'Exec="/x/a\\\\`b/talpy-den" --hidden');
  // (a control character: no entry can run it)
  assert.throws(() => autostartEntry("/x/a\nb/talpy-den"), /control character/);
  assert.throws(() => autostartEntry("/x/a\tb/talpy-den"), /control character/);

  // the setting followed: off removes the entry, on writes it again
  const logs: string[] = [];
  const following = followStartAtLogin(w.host.settings, w.deps.env, w.deps.execPath, (m) => void logs.push(m));
  try {
    w.host.set("startAtLogin", false);
    assert.ok(await until(() => !fs.existsSync(entry)), "removed");
    w.host.set("startAtLogin", true);
    assert.ok(await until(() => fs.existsSync(entry)), "written again");
    assert.equal(fs.readFileSync(entry, "utf8"), autostartEntry(w.deps.execPath));
  } finally {
    following.dispose();
  }

  // on already (its entry there, the setting on): not asked, so Set Up Again's No can't turn it off; the entry written
  // again (brought up to date: the app's path), as the hooks are
  fs.writeFileSync(entry, "[Desktop Entry]\nExec=/an/old/path/talpy-den --hidden\n");
  const asking = w.host.recorded.messages.length;
  w.answer(setUpAnd({ [LOGIN]: "No" }));
  assert.equal((await firstStart(w.deps, true))?.login, "already");
  assert.ok(!w.texts().slice(asking).includes(LOGIN), "not asked");
  assert.equal(fs.readFileSync(entry, "utf8"), autostartEntry(w.deps.execPath));
  assert.equal(w.host.settings.get("startAtLogin", undefined), true);
  assert.ok(w.last()?.detail?.split("\n").includes("• Talpy Den already starts when you log in. You can change this with the Start at login setting."));

  // the setting off with its entry still there (written by hand, or by an app the setting wasn't followed in): asked;
  // No: the setting off, and no entry
  w.host.set("startAtLogin", false);
  w.answer(setUpAnd({ [LOGIN]: "No" }));
  assert.equal((await firstStart(w.deps, true))?.login, "skipped");
  assert.equal(fs.existsSync(entry), false);
  // (No leaves the setting at its default, off: unset, so the settings page marks nothing the user didn't set)
  assert.equal(w.host.settings.get("startAtLogin", undefined), undefined);
  assert.deepEqual(w.host.recorded.updates.filter((u) => u.key === "startAtLogin").at(-1), { section: "talpyDen", key: "startAtLogin", value: undefined, scope: undefined });
  assert.ok(w.last()?.detail?.split("\n").includes("• Talpy Den won't start when you log in. You can change this with the Start at login setting."));

  // run from a checkout (electron .): not asked, nothing written
  const checkout = world({ checkout: true });
  checkout.answer(setUpAnd({ [LOGIN]: "Yes" }));
  assert.equal((await firstStart(checkout.deps))?.login, "unavailable");
  assert.ok(!checkout.texts().includes(LOGIN));
  assert.equal(fs.existsSync(path.join(checkout.home, ".config", "autostart")), false);
  assert.ok(checkout.last()?.detail?.split("\n").includes("• Start at login is available only in the installed app (this one runs from a source checkout)."));
  const checkoutFollows = followStartAtLogin(checkout.host.settings, checkout.deps.env, checkout.deps.execPath, () => undefined);
  try {
    checkout.host.set("startAtLogin", true);
    await new Promise((done) => setTimeout(done, 200));
    assert.equal(fs.existsSync(path.join(checkout.home, ".config", "autostart")), false, "the setting on writes nothing from a checkout");
  } finally {
    checkoutFollows.dispose();
  }
});

test("Not Now changes nothing and asks again next time", async () => {
  const w = world({ imported: { plasma: 12, vscode: 3 } });
  appUnitsIn(w);
  const before = snapshot(w.root);
  w.answer({ [FIRST]: "Not Now" });
  assert.equal(await firstStart(w.deps), null);
  assert.deepEqual(w.host.recorded.messages.map((m) => [m.level, m.text, m.options, m.actions]), [
    ["info", FIRST, { modal: true, detail: `Imported 12 settings from the Plasma widget and 3 settings from VS Code.\n\n${FIRST_DETAIL}` }, ["Set Up…", "Not Now"]],
  ]);
  assert.deepEqual(w.systemctl(), []);
  assert.deepEqual(w.pane(), []);
  assert.deepEqual(snapshot(w.root), before, "nothing written, not even the state");
  assert.equal(w.deps.state.get("app.setUp", undefined), undefined);

  // asked again at the next start; Escape is Not Now
  w.answer({});
  assert.equal(await firstStart(w.deps), null);
  assert.deepEqual(w.texts(), [FIRST, FIRST]);
  assert.deepEqual(snapshot(w.root), before);

  // nothing imported: no line for it
  const fresh = world({ imported: { plasma: 0, vscode: 0 } });
  fresh.answer({});
  await firstStart(fresh.deps);
  assert.equal(fresh.host.recorded.messages[0].options?.detail, FIRST_DETAIL);
  const one = world({ imported: { plasma: 0, vscode: 4 } });
  one.answer({});
  await firstStart(one.deps);
  assert.equal(one.host.recorded.messages[0].options?.detail, `Imported 4 settings from VS Code.\n\n${FIRST_DETAIL}`);
});

// cleanup.py's stand-in: an agent here deletes chats by itself, whether to keep every chat not asked yet, nothing set
function cleaningIn(w: World, agents: { name: string; days: number }[]): { calls(): string[]; fails(answer?: object): void } {
  const code = w.deps.codeDir, log = path.join(code, "cleanup.log");
  write(log, "");
  write(path.join(code, "cleanup.py"), [
    "import json, os, sys",
    "here = os.path.dirname(os.path.abspath(__file__))",
    "args = [a for i, a in enumerate(sys.argv[1:]) if a != '--config-dir' and sys.argv[i] != '--config-dir']",
    "open(os.path.join(here, 'cleanup.log'), 'a').write(' '.join(args) + '\\n')",
    "was = lambda name: os.path.exists(os.path.join(here, name))",
    "if args[0] == '--ask':",
    `    print(json.dumps({'ok': True, 'ask': not was('asked') and not was('set'), 'set': was('set'), 'agents': ${JSON.stringify(agents)}}))`,
    "elif args[0] == '--set' and was('set-fails'):",
    "    print(open(os.path.join(here, 'set-fails')).read())",
    "else:",
    "    open(os.path.join(here, args[0][2:]), 'w').close()",
    "    print(json.dumps({'ok': True}))",
  ].join("\n") + "\n");
  return { calls: () => fs.readFileSync(log, "utf8").split("\n").filter(Boolean), fails: (answer = {}) => write(path.join(code, "set-fails"), JSON.stringify({ ok: false, message: "OSError: the setting could not be written", ...answer })) };
}

test("whether to keep every chat: asked once, only where an agent here deletes chats by itself", async () => {
  const KEEP = "Keep all your chats?", CLAUDE = [{ name: "Claude Code", days: 30 }];
  const w = world();
  let c = cleaningIn(w, CLAUDE);
  w.answer(setUpAnd({ [KEEP]: "Yes" }));
  assert.equal((await firstStart(w.deps))?.oldChats, "done");
  assert.match(w.host.recorded.messages[0].options!.detail!, /\n• Keeping all your chats\n/);
  assert.equal(w.host.recorded.messages.find((m) => m.text === KEEP)?.options?.detail,
    "Claude Code deletes chats that haven't been used for 30 days. Talpy Den can turn this off in its settings and keep every agent's chats until you choose to delete them. " +
    "You can change this later with the Old chats setting.");
  assert.ok(w.last()?.detail?.includes("• Every agent's chats are kept. You can change this with the Old chats setting."));
  assert.deepEqual(c.calls(), ["--ask", "--asked", "--set talpy 3649 --every"]);
  // (set: never asked again)
  assert.equal((await firstStart(w.deps, true))?.oldChats, "already");
  assert.equal(w.texts().filter((t) => t === KEEP).length, 1);

  // No: said how to keep them; Set Up Talpy Den Again… asks again
  const no = world();
  c = cleaningIn(no, [...CLAUDE, { name: "Gemini CLI", days: 30 }]);
  no.answer(setUpAnd({ [KEEP]: "No" }));
  assert.equal((await firstStart(no.deps))?.oldChats, "skipped");
  assert.ok(no.last()?.detail?.includes("• Claude Code and Gemini CLI delete chats that haven't been used for 30 days. To keep every chat, change the Old chats setting to Keep all."));
  assert.deepEqual(c.calls(), ["--ask", "--asked"]);
  c.fails();
  no.answer(setUpAnd({ [KEEP]: "Yes" }));
  assert.equal((await firstStart(no.deps, true))?.oldChats, "failed");
  assert.ok(no.last()?.detail?.includes("• The Old chats setting couldn't be changed: the setting could not be written."));
  // (kept, but for an agent whose own settings it couldn't change)
  c.fails({ mode: "talpy", message: "~/.gemini/settings.json can't be changed: Gemini CLI keeps deleting old chats there" });
  no.answer(setUpAnd({ [KEEP]: "Yes" }));
  await firstStart(no.deps, true);
  assert.ok(no.last()?.detail?.includes("• Old chats is set to Keep all, but ~/.gemini/settings.json can't be changed: Gemini CLI keeps deleting old chats there."), no.last()?.detail);

  // None deletes any: not asked, not listed, no line
  const none = world();
  cleaningIn(none, []);
  none.answer(setUpAnd());
  assert.equal((await firstStart(none.deps))?.oldChats, "already");
  assert.ok(!none.texts().includes(KEEP) && !/Old chats|every chat/.test(none.last()?.detail ?? ""), none.last()?.detail);

  // Set up before it was asked: a notification, not a dialog, once
  const before = world();
  c = cleaningIn(before, CLAUDE);
  await before.deps.state.update("app.setUp", "1.32.0");
  assert.equal(await firstStart(before.deps), null);
  for (let i = 0; i < 100 && !before.texts().length; i++) await new Promise((r) => setTimeout(r, 50));
  assert.deepEqual(before.host.recorded.messages.map((m) => [m.text, !!m.options?.modal]),
    [["Claude Code deletes chats that haven't been used for 30 days. Keep all your chats instead?", false]]);
  assert.deepEqual(c.calls(), ["--ask", "--asked"]);
});

test("it runs once; again runs it again", async () => {
  const w = world();
  appUnitsIn(w);
  w.show(path.join(w.appUnits, "talpy-den-core.socket"), "disabled", "inactive");
  w.answer(setUpAnd({ [SET_UP_BARS]: "Yes", [RELAY]: "Yes", [LIVE]: "Yes", [LOGIN]: "Yes", [UPDATES]: "Yes" }));
  const report = await firstStart(w.deps);
  assert.deepEqual(report, { core: "done", agents: "unavailable", oldChats: "already", statusLine: "done", relay: "done", live: "done", login: "done", updates: "done" });
  assert.equal(w.deps.state.get("app.setUp", undefined), "test", "the version that ran it");
  // the steps in install.sh's order (then the app's own), then the last message: what was done, and how to undo each
  assert.deepEqual(w.texts().filter((t) => !t.startsWith("Plan usage bars are set up.")), [FIRST, SET_UP_BARS, RELAY, LIVE, LOGIN, UPDATES, LAST]);
  const last = w.host.recorded.messages.at(-1)!;
  assert.deepEqual([last.level, last.options?.modal, last.actions], ["info", true, []]);
  assert.equal(last.options?.detail, [
    `• ${CORE_ON}`,
    "• No coding agent besides Claude Code was found on this computer. To add one, open Settings → Agents and choose Add Agent…",
    "• Plan usage bars were added to Claude Code's status line, with a backup of each changed file. To remove them, choose Remove Claude's Plan Usage Status-Line Snippet…",
    "• Claude's permission prompts can be answered from Talpy Den. To turn this off, choose Answer Claude's Permission Prompts from Talpy Den…",
    "• Live mode is on for Claude's chats. To turn it off, choose Live Mode for Claude's Chats…",
    "• Talpy Den will start when you log in. You can change this with the Start at login setting.",
    "• Talpy Den will check for new versions once a day. You can change this with the Check for new versions setting.",
  ].join("\n"));

  // once: nothing asked, nothing run
  const asked = w.host.recorded.messages.length;
  const ran = w.systemctl().length;
  assert.equal(await firstStart(w.deps), null);
  assert.equal(w.host.recorded.messages.length, asked);
  assert.equal(w.systemctl().length, ran);
  // (the state as the next run reads it)
  assert.equal(await firstStart({ ...w.deps, state: new StateFile(path.join(w.root, "app-state.json"), () => undefined) }), null);

  // again: asked from the first message on, whatever the state says
  w.answer({ [FIRST]: "Set Up…" });
  const again = await firstStart(w.deps, true);
  assert.equal(w.texts()[asked], FIRST);
  assert.equal(again?.statusLine, "already");
});

test("no systemctl: the core step says so and the rest goes on", async () => {
  const w = world({ systemctl: false });
  appUnitsIn(w);
  w.answer(setUpAnd({ [RELAY]: "Yes" }));
  const report = await firstStart(w.deps);
  assert.equal(report?.core, "unavailable");
  assert.equal(report?.relay, "done");
  assert.deepEqual(w.texts().filter((t) => !t.startsWith("Plan usage bars are set up.")), [FIRST, SET_UP_BARS, RELAY, LIVE, LOGIN, UPDATES, LAST]);
  const lines = w.last()?.detail?.split("\n") ?? [];
  assert.equal(lines[0], "• The background service is unavailable (systemctl not found). Talpy Den runs it inside the app instead.");

  // no unit at all, the app run from a checkout: the same, said as such
  const checkout = world({ checkout: true });
  checkout.answer(setUpAnd());
  assert.equal((await firstStart(checkout.deps))?.core, "unavailable");
  assert.deepEqual(checkout.systemctl(), [SHOW]);
  assert.equal(checkout.last()?.detail?.split("\n")[0], "• No background service is installed (this app runs from a source checkout), so Talpy Den runs it inside the app.");

  // no unit the user manager sees, the installed app (its units just installed): what to do
  const installed = world();
  appUnitsIn(installed);
  installed.answer(setUpAnd());
  assert.equal((await firstStart(installed.deps))?.core, "unavailable");
  assert.equal(installed.last()?.detail?.split("\n")[0],
    "• systemd hasn't loaded the background service yet, so Talpy Den runs it inside the app for now. After you log out and " +
    "back in (or run systemctl --user daemon-reload), choose Set Up Talpy Den Again… to enable it.");

  // another one (neither the app's nor install.sh's): left as it is
  const other = world();
  appUnitsIn(other);
  other.show("/etc/systemd/user/talpy-den-core.socket", "enabled", "active");
  other.answer(setUpAnd());
  assert.equal((await firstStart(other.deps))?.core, "unavailable");
  assert.deepEqual(other.systemctl(), [SHOW]);
  assert.equal(other.last()?.detail?.split("\n")[0], "• Another Talpy Den service is installed (/etc/systemd/user/talpy-den-core.socket). It was left unchanged.");

  // a systemctl whose user manager doesn't answer (no session bus, no manager): as no systemctl, said plainly
  const unanswered = world();
  appUnitsIn(unanswered);
  unanswered.fails("show");
  unanswered.answer(setUpAnd({ [RELAY]: "Yes" }));
  const report2 = await firstStart(unanswered.deps);
  assert.deepEqual([report2?.core, report2?.relay], ["unavailable", "done"]);
  assert.equal(unanswered.last()?.detail?.split("\n")[0], "• The background service is unavailable (the systemd user manager isn't responding). Talpy Den runs it inside the app instead.");
  assert.ok(unanswered.host.recorded.logs.some((l) => l.startsWith("warn First start: systemctl --user show")), unanswered.host.recorded.logs.join("\n"));
});

// The app quitting while it asks (its windows close, its dialogs end as dismissed): that's no answer. The flow ends at
// once, nothing more is changed or run and app.setUp stays unset: it asks again at the next start
test("a quit while it asks ends it there, with nothing set, and it asks again next start", async () => {
  const w = world();
  const entry = path.join(w.home, ".config", "autostart", `${APP_ID}.desktop`);
  write(entry, "# an entry of the user's\n"); // (the setting off: the login step asks, and No would remove it)
  w.answer(setUpAnd());
  w.host.answer.message = (text) => {
    if (text === LOGIN) {
      w.quit(); // (as the app's before-quit does, before its windows close and dismiss what's open)
      return undefined;
    }
    return text === FIRST ? "Set Up…" : undefined;
  };
  assert.equal(await firstStart(w.deps), null);
  assert.equal(w.texts().at(-1), LOGIN, "no last message");
  assert.equal(fs.readFileSync(entry, "utf8"), "# an entry of the user's\n", "the entry left as it was");
  assert.equal(w.host.settings.get("startAtLogin", undefined), undefined, "the setting not written");
  assert.equal(w.deps.state.get("app.setUp", undefined), undefined);
  assert.ok(w.host.recorded.logs.includes("info First start: the app quit while it asked; it asks again at the next start"), w.host.recorded.logs.join("\n"));

  // a quit at the hooks' question: no hook turned on, nothing after it asked
  const hooks = world();
  hooks.host.answer.message = (text) => {
    if (text === RELAY) {
      hooks.quit();
      return "Yes"; // (whatever the box said as it went)
    }
    return text === FIRST ? "Set Up…" : undefined;
  };
  assert.equal(await firstStart(hooks.deps), null);
  assert.deepEqual(hooks.pane(), ["--relay status"]);
  assert.equal(hooks.texts().at(-1), RELAY);
  assert.equal(hooks.deps.state.get("app.setUp", undefined), undefined);
});

// Until what is true, in real time (at most ms)
async function until(what: () => boolean, ms = 5000): Promise<boolean> {
  const end = Date.now() + ms;
  while (!what()) {
    if (Date.now() > end) return false;
    await new Promise((done) => setTimeout(done, 20));
  }
  return true;
}

// One first start at a time (the dashboard's first show and Set Up Talpy Den Again…, from any window, twice): asked while
// one runs, the one running goes on alone, the second is said (busy) and gets its answer; once it's done, another can run
test("Set Up Talpy Den Again… while a first start runs: the one running goes on alone", async () => {
  let release: (v: string) => void = () => undefined;
  const runs: boolean[] = [];
  let busy = 0;
  const setUp = oneAtATime((again: boolean) => {
    runs.push(again);
    return new Promise<string>((done) => {
      release = done;
    });
  }, () => void busy++);
  const first = setUp(false);
  const second = setUp(true);
  const third = setUp(true);
  assert.deepEqual([runs, busy], [[false], 2]);
  release("done");
  assert.deepEqual(await Promise.all([first, second, third]), ["done", "done", "done"]);
  const fourth = setUp(true);
  assert.deepEqual(runs, [false, true], "done: another runs");
  release("again");
  assert.equal(await fourth, "again");
  // (one that fails frees it too)
  const failing = oneAtATime(async () => {
    throw new Error("broken");
  }, () => undefined);
  await assert.rejects(failing(), /broken/);
  await assert.rejects(failing(), /broken/, "and runs again");
});

// The app's first start as it runs it: a failure is "First start stopped: …" in the log, and fails the command that ran
// it (Set Up Talpy Den Again…: its error box and its [error] line are the commands'); a second ask while one asks, a line
test("the app's first start says in the log when it stopped, and fails with it", async () => {
  const said: string[] = [];
  let fail = true;
  let release: () => void = () => undefined;
  const setUp = appSetUp((again) => (fail ? Promise.reject(new TypeError(`broken ${again}`)) : new Promise<void>((done) => {
    release = done;
  })), (level, m) => void said.push(`${level}: ${m}`));
  await assert.rejects(setUp(true), /broken true/);
  assert.deepEqual(said, ["warn: First start stopped: TypeError: broken true"]);
  fail = false;
  const asking = setUp(false);
  void setUp(true);
  assert.equal(said.at(-1), "info: Set Up Talpy Den is asking already: the one asking goes on");
  release();
  await asking;
});

test("the import's counts stay in the state until the first start has completed", async () => {
  const w = world({ imported: { plasma: 4, vscode: 1 } });
  appUnitsIn(w);
  await w.deps.state.update("app.importCounts", { plasma: 4, vscode: 1 });
  w.answer({ [FIRST]: "Not Now" });
  assert.equal(await firstStart(w.deps), null);
  assert.deepEqual(w.deps.state.get("app.importCounts", undefined), { plasma: 4, vscode: 1 }, "Not Now keeps them");
  w.answer(setUpAnd());
  assert.ok(await firstStart(w.deps));
  assert.equal(w.deps.state.get("app.importCounts", undefined), undefined, "completed: removed");
  assert.notEqual(w.deps.state.get("app.setUp", undefined), undefined);
});

// The app quitting while a step works (pane.py's status, systemctl): the question after isn't asked, so no modal opens
// the dashboard again during the quit; the next step doesn't begin
test("a quit while a step works: its question isn't asked, and no step begins after", async () => {
  const w = world();
  w.answer(setUpAnd({ [RELAY]: "Yes" }));
  fs.writeFileSync(path.join(w.deps.codeDir, "slow"), "");
  const quitWhileAsked = until(() => w.pane().includes("--relay status"), 10000).then(() => w.quit());
  assert.equal(await firstStart(w.deps), null);
  await quitWhileAsked;
  assert.ok(!w.texts().includes(RELAY), w.texts().join(" | "));
  assert.deepEqual(w.pane(), ["--relay status"], "no step after");
  assert.equal(w.deps.state.get("app.setUp", undefined), undefined);
});

test("the login step writes the setting first: a setting that can't be written fails the step, with no entry", async () => {
  const w = world();
  const entry = path.join(w.home, ".config", "autostart", `${APP_ID}.desktop`);
  (w.host.settings as { update: (k: string, v: unknown) => Promise<void> }).update = async () => {
    throw new Error("settings.json isn't JSON");
  };
  w.answer(setUpAnd({ [LOGIN]: "Yes" }));
  assert.equal((await firstStart(w.deps))?.login, "failed");
  assert.equal(fs.existsSync(entry), false, "no entry with the setting off");
  assert.ok(w.last()?.detail?.split("\n").includes("• Start at login couldn't be set: settings.json isn't JSON."), w.last()?.detail);
});

// 7. New versions (the update check, updateCheck.ts): the installed app's alone, asked; Yes sets the setting, No (and
// Escape) leaves it unset, its default, off: never; on already, not asked; a setting that can't be written fails it
test("new versions: asked; Yes turns the update check on, No leaves it off; on already, not asked", async () => {
  const w = world();
  w.answer(setUpAnd({ [UPDATES]: "Yes" }));
  assert.equal((await firstStart(w.deps))?.updates, "done");
  const asked = w.host.recorded.messages.find((m) => m.text === UPDATES);
  assert.deepEqual([asked?.level, asked?.options?.modal, asked?.options?.detail, asked?.actions], ["info", true,
    "Once a day, Talpy Den asks GitHub for its latest release and tells you when a newer one is available. No information about you " +
    "or this computer is sent. You can change this with the Check for new versions setting.", ["Yes", "No"]]);
  assert.equal(w.host.settings.get("updateCheck", undefined), true);
  assert.equal(w.deps.settings.updateCheck(), true);
  assert.equal(w.texts().indexOf(UPDATES), w.texts().indexOf(LOGIN) + 1, "after Start at login");

  // on already: not asked, so Set Up Again's No can't turn it off
  const asking = w.host.recorded.messages.length;
  w.answer(setUpAnd({ [UPDATES]: "No" }));
  assert.equal((await firstStart(w.deps, true))?.updates, "already");
  assert.ok(!w.texts().slice(asking).includes(UPDATES), "not asked");
  assert.equal(w.host.settings.get("updateCheck", undefined), true);
  assert.ok(w.last()?.detail?.split("\n").includes("• Talpy Den already checks for new versions once a day. You can change this with the Check for new versions setting."));

  // No, and Escape: the setting unset (its default, off), so the settings page marks nothing the user didn't set
  const no = world();
  no.answer(setUpAnd());
  assert.equal((await firstStart(no.deps))?.updates, "skipped");
  assert.equal(no.host.settings.get("updateCheck", undefined), undefined);
  assert.deepEqual(no.host.recorded.updates.at(-1), { section: "talpyDen", key: "updateCheck", value: undefined, scope: undefined });
  assert.ok(no.last()?.detail?.split("\n").includes("• Talpy Den won't check for new versions. You can change this with the Check for new versions setting."));
  const escape = world();
  escape.answer(setUpAnd({ [UPDATES]: undefined }));
  assert.equal((await firstStart(escape.deps))?.updates, "skipped");
  assert.equal(escape.host.settings.get("updateCheck", undefined), undefined);

  // run from a checkout (electron .): not asked, nothing set
  const checkout = world({ checkout: true });
  checkout.answer(setUpAnd({ [UPDATES]: "Yes" }));
  assert.equal((await firstStart(checkout.deps))?.updates, "unavailable");
  assert.ok(!checkout.texts().includes(UPDATES));
  assert.equal(checkout.host.settings.get("updateCheck", undefined), undefined);
  assert.ok(checkout.last()?.detail?.split("\n").includes("• Checking for new versions is available only in the installed app (this one runs from a source checkout)."));

  // a setting that can't be written: failed, said
  const unwritable = world();
  (unwritable.host.settings as { update: (k: string, v: unknown) => Promise<void> }).update = async () => {
    throw new Error("settings.json isn't JSON");
  };
  unwritable.answer(setUpAnd({ [UPDATES]: "Yes" }));
  assert.equal((await firstStart(unwritable.deps))?.updates, "failed");
  assert.ok(unwritable.last()?.detail?.split("\n").includes("• Checking for new versions couldn't be set: settings.json isn't JSON."), unwritable.last()?.detail);
});

// A settings.json saved broken reads as the defaults (startAtLogin off): the entry stays till it's fixed, as the
// settings page's banner says ("changes nothing until it's fixed"); fixed, its value is followed
test("start at login: a settings file saved broken leaves the entry; fixed, it's followed", async () => {
  const w = world();
  const entry = path.join(w.home, ".config", "autostart", `${APP_ID}.desktop`);
  const file = path.join(w.root, "config", "talpy-den", "settings.json");
  write(file, JSON.stringify({ startAtLogin: true }));
  write(entry, autostartEntry(w.deps.execPath));
  const settings = new SettingsFile(file, "app", () => undefined);
  const logs: string[] = [];
  const following = followStartAtLogin(settings, w.deps.env, w.deps.execPath, (m) => void logs.push(m));
  try {
    // (the settings folder's watch is unref'd, as the core wants it: a timer of the test's own keeps Node running while
    // it waits, and says so if no change is told)
    const told = () => new Promise<void>((done, fail) => {
      const guard = setTimeout(() => { sub.dispose(); fail(new Error("no change of the settings file told in 10 s")); }, 10000);
      const sub = settings.onDidChangeFile(() => { clearTimeout(guard); sub.dispose(); done(); });
    });
    let seen = told();
    fs.writeFileSync(file, '{ "startAtLogin": true, ');
    await seen;
    await new Promise((done) => setTimeout(done, 200));
    assert.notEqual(settings.broken, null);
    assert.ok(fs.existsSync(entry), `the entry stays: ${logs.join(" | ")}`);
    // fixed, with the setting off now: followed
    seen = told();
    fs.writeFileSync(file, JSON.stringify({ startAtLogin: false }));
    await seen;
    assert.ok(await until(() => !fs.existsSync(entry)), "removed once fixed");
  } finally {
    following.dispose();
    settings.dispose();
  }
});

test("the autostart entry's temp file a crashed write left is swept", async () => {
  const w = world();
  w.answer(setUpAnd({ [LOGIN]: "Yes" }));
  const dir = path.join(w.home, ".config", "autostart");
  const left = path.join(dir, `.${APP_ID}.desktop.2147483646.abc.tmp`);
  write(left, "[Desktop Entry]\n");
  assert.equal((await firstStart(w.deps))?.login, "done");
  assert.deepEqual(fs.readdirSync(dir), [`${APP_ID}.desktop`]);
});
