// The app's first start: Talpy Den set up as install.sh sets it up, in its order and with its words (the status line's
// step is VS Code's Set Up Plan Usage Bars, word for word), each question a modal message of the app's (its Dialogs,
// drawn by the page; Yes is the first button, and Cancel or Escape is No, as install.sh's [y/N] takes a bare Enter), each
// step undoable, and said at the end with how. It has no VS Code twin. The app runs it once its dashboard has first
// shown (app/src/main/main.ts), and Set Up Talpy Den Again… runs it again (again).
// 0. Once: the state's app.setUp holds the version that ran it to its end; set, nothing is asked (but again).
// 1. The first message: what follows (and the settings the import brought over), once the first check has said whether
//    this computer has Claude (checked: a few seconds at most). Not Now (or Escape) changes nothing and leaves
//    app.setUp unset: it asks at the next start.
// 2. The core service (talpy-den-core.socket), from `systemctl --user show` of its socket:
//    - the app's own unit (under appUnits, where the rpm puts it): turned on without asking (the first message names
//      it): listening already, nothing; failed (the start limit hit: the socket stops listening), reset-failed and
//      started; else enable --now;
//    - install.sh's (under ${XDG_CONFIG_HOME:-~/.config}/systemd/user): asked; Yes removes it as
//      `install.sh --uninstall --core` does (disable --now, its units and its core folder, daemon-reload), then enables
//      the app's. With no unit of the app's to put in its place, not asked;
//    - none (the app run from a checkout; or the installed app's, which the user manager doesn't see yet: said what
//      to do), another one, no systemctl, or a user manager that doesn't answer: nothing, the app running the core
//      itself.
//    The app tries its session's core again after "done" (keepSession's retry).
// 3. The coding agents found on this computer and not added yet, all of them in one question: their commands looked for
//    as the Agents page looks (find.ts; before the first message, which names the step only with some to add), nothing
//    of theirs started. Yes adds them (New Chat then offers them). None to add: not asked, and the last message says so.
// 4. Keep all your chats? (oldChats.ts): only where an agent here deletes chats by itself and Old chats isn't set; Yes
//    sets it to Keep all, No leaves it. Asked once: a start after a setup that didn't ask it yet asks in a notification.
// 5. Plan usage bars: setUpUsageBars, which shows what changes, asks, and backs each file up (the snippet read only
//    then: one that can't be read fails this step alone). Only while it's wanted (usageBarsWanted: an account with no
//    plan usage, or old numbers while a chat of it works): with every account's numbers coming in, it's skipped
//    unasked, and the first message doesn't list it; not known yet (no status), asked as before.
// 6. The permission hook and 7. live mode: pane.py --relay|--live status; on, `on` again (its copy brought up to date)
//    and not asked; else asked, and `on` on Yes. With no Claude account on this computer (claudeHere), 5 to 7 are
//    skipped unasked (their hooks would make a Claude folder there is no use for), and the last message has one line
//    for the three.
// 8. Start at login (install.sh has no such step), only for the installed app (execPath, the app's binary; `electron .`
//    from a checkout isn't): on already (its entry there and the setting on), its entry written again and not asked;
//    else asked: Yes sets the setting startAtLogin (off by default: it says whether the entry is there), then writes
//    the autostart entry; No unsets the setting (its default, off), then removes the entry. A setting that can't be
//    written fails the step. The app follows the setting from then on (followStartAtLogin).
// 9. New versions (the update check: the app's packages have no repository), only for the installed app, as 8: on
//    already (the setting updateCheck), not asked; else asked: Yes sets it, No unsets it (its default, off: off means
//    never). A setting that can't be written fails the step. The app follows it from then on (updateCheck.ts).
// 10. The last message: what each step did, and how to undo it (or do it later); with an agent added that waits for its
//    adapter, Agents… opens the page that installs it.
// A step that fails says so at the end, and the rest goes on. The app quitting while it asks (quitting) ends it at
// once: its dialogs end as dismissed, which is no answer; nothing more is changed, and app.setUp stays unset. A quit
// while a step works ends it before its next question and before the next step, so nothing asks during the quit.

import * as fs from "node:fs";
import * as path from "node:path";
import { CONSENT_FILE, stateDirOf } from "../agents/acp/recordsPath";
import { setAdded } from "../agents/choices";
import { Backend, runProcess } from "../agents/claudeCode/backend";
import type { Disposable, Event } from "../events";
import type { HostServices, HostSettings } from "../host";
import { BUILD } from "../protocol/version";
import { askToKeep, cleaningText, KEEP_ALL_QUESTION, KEPT_ALL, keepAll, keepAllDetail, keepAsk, keepAsked, type SelfCleaning } from "../oldChats";
import { saidBy } from "../shared/oldChats";
import { homeOf, type Settings, xdgDir } from "../settings";
import { AT_AGENTS } from "../shared/agentsAt";
import { shortLine, showControls, wordList } from "../shared/model";
import { setUpUsageBars } from "../usageBars";
import { IMPORT_COUNTS_KEY } from "./importSettings";
import { type StateFile, sweepTemps, tempOf } from "./stateFile";

export const APP_ID = "org.wzaielamri.talpyden.app";
// Where the rpm puts the core's units: the app's own core (install.sh's are under ~/.config/systemd/user)
export const APP_UNITS = "/usr/lib/systemd/user";

export interface SetupDeps {
  host: HostServices; // the app's (AppHost): its dialogs, its settings, its log
  settings: Settings;
  state: StateFile;
  env: Readonly<NodeJS.ProcessEnv>; // the app's environment (its HOME and XDG folders, its PATH)
  python: string;
  codeDir: string; // the Python backend's folder (pane.py)
  snippet: string | (() => string); // the status-line snippet's text (dist/core/statusline-snippet.sh), or how to read it
  appUnits: string; // where the rpm puts the core's units: APP_UNITS
  execPath: string; // the app's binary, for the autostart entry
  imported?: { plasma: number; vscode: number }; // the import's count, said in the first message
  quitting?: AbortSignal; // aborted as the app quits (before its windows close): the flow ends there
  // whether the usage bars' snippet is wanted (the window's view: its context's talpyDen.usageBarsWanted, from
  // usageBarsWanted; undefined while not known): false, step 5 is skipped unasked
  usageBarsWanted?: () => boolean | undefined;
  // whether the machine has a Claude plan account (its context's talpyDen.planAccount, planAccount): false, the skipped
  // step 5 says no account is logged in yet, not that plan usage comes in
  planAccount?: () => boolean | undefined;
  // whether the machine has a Claude account at all (its context's talpyDen.claudeHere; undefined while not known): false
  // (another agent alone), steps 5 to 7 are skipped unasked and the first message doesn't list them
  claudeHere?: () => boolean | undefined;
  // settles once claudeHere is known, or soon after if it isn't (claudeSaid): the first message waits for it
  checked?: () => Promise<void>;
  // given the summary's message as it shows (closed: it settles), for what waits till setup is over (the app's shortcut)
  onSummary?: (closed: Promise<unknown>) => void;
}

export type StepResult = "done" | "already" | "skipped" | "unavailable" | "failed";
export interface SetupReport {
  core: StepResult; agents: StepResult; oldChats: StepResult; statusLine: StepResult; relay: StepResult; live: StepResult; login: StepResult; updates: StepResult;
}

const SET_UP_KEY = "app.setUp";
const SOCKET = "talpy-den-core.socket";
const SERVICE = "talpy-den-core.service";
export const EXECUTABLE = "talpy-den"; // (the installed app's binary: /opt/talpy-den/talpy-den; app/test/rpm.test.ts checks the rpm's)
// (No and Not Now close the box, VS Code's isCloseAffordance: in Cancel's place, so no Cancel beside them, which
// meant the same; Escape is them)
const SET_UP = { title: "Set Up…" };
const NOT_NOW = { title: "Not Now", isCloseAffordance: true };
const YES = { title: "Yes" };
const NO = { title: "No", isCloseAffordance: true };
const AGENTS_PAGE = { title: "Agents…" };
const CLOSE = { title: "Close", isCloseAffordance: true };
const TURN_OFF_CORE = `systemctl --user disable --now ${SOCKET}`;

// A step's result, and its line in the last message ("": none of its own); agents: the message offers the Agents page
interface Step { result: StepResult; line: string; agents?: boolean }

// The app quit while it asked: the flow ends where it is (thrown past every step to firstStart)
class Ended extends Error {}
function stopIfQuit(d: SetupDeps): void {
  if (d.quitting?.aborted) throw new Ended("the app quit");
}

// ---------------------------------------------------------------- the folders (install.sh's: ${XDG_…:-…})

const configHome = (env: Readonly<NodeJS.ProcessEnv>) => xdgDir(env, "XDG_CONFIG_HOME", ".config");
const userUnits = (env: Readonly<NodeJS.ProcessEnv>) => path.join(configHome(env), "systemd", "user");
const userCore = (env: Readonly<NodeJS.ProcessEnv>) => path.join(xdgDir(env, "XDG_DATA_HOME", path.join(".local", "share")), "talpy-den", "core");

// A path as the messages show it: ~ for the home folder
function tilde(p: string, env: Readonly<NodeJS.ProcessEnv>): string {
  const home = homeOf(env);
  return p === home ? "~" : p.startsWith(home + "/") ? "~" + p.slice(home.length) : p;
}

const inside = (dir: string, file: string) => file.startsWith(dir.replace(/\/+$/, "") + "/");

// ---------------------------------------------------------------- start at login

// The installed app's binary (/opt/talpy-den/talpy-den), not Electron run on a checkout
export const installedApp = (execPath: string): boolean => path.basename(execPath) === EXECUTABLE;

export function autostartFile(env: Readonly<NodeJS.ProcessEnv>): string {
  return path.join(configHome(env), "autostart", `${APP_ID}.desktop`);
}

// A word of a desktop entry's Exec: as it is when it needs no quotes; else in "…" with ", `, $ and \ escaped (the
// quoting rule), then \ doubled (the string's own escapes, read first); % doubled either way (a field code)
function execWord(word: string): string {
  if (/[\x00-\x1f\x7f]/.test(word)) throw new Error("the app's path has a control character, which an autostart entry can't run");
  if (/^[A-Za-z0-9/._+,=@:-]+$/.test(word)) return word;
  return `"${word.replace(/["`$\\]/g, "\\$&").replace(/\\/g, "\\\\").replace(/%/g, "%%")}"`;
}

// The autostart entry's text: the app started hidden (in the tray, core/src/app/trayHost.ts startsHidden). TryExec is
// its binary, so a desktop passes over the entry quietly once the app is gone (the rpm erased: the entry is in the home)
export function autostartEntry(execPath: string): string {
  const exec = `Exec=${execWord(execPath)} --hidden`; // (first: it refuses a control character)
  return [
    "[Desktop Entry]",
    "Type=Application",
    "Name=Talpy Den",
    "Comment=Start Talpy Den in the tray when you log in",
    `TryExec=${execPath.replace(/\\/g, "\\\\")}`, // (a string value: its one escape here, \\ for \)
    exec,
    "Icon=talpy-den",
    "Terminal=false",
    "X-GNOME-Autostart-enabled=true",
    "",
  ].join("\n");
}

// ${XDG_CONFIG_HOME:-~/.config}/autostart/org.wzaielamri.talpyden.app.desktop written (0644: a temp file renamed over
// it) or removed
export async function setStartAtLogin(env: Readonly<NodeJS.ProcessEnv>, on: boolean, execPath: string): Promise<void> {
  const file = autostartFile(env);
  if (!on) {
    await fs.promises.rm(file, { force: true });
    return;
  }
  const text = autostartEntry(execPath);
  await fs.promises.mkdir(path.dirname(file), { recursive: true });
  sweepTemps(file); // (a crashed write's)
  const temp = tempOf(file);
  try {
    await fs.promises.writeFile(temp, text, { mode: 0o644 });
    await fs.promises.chmod(temp, 0o644); // (whatever the umask)
    await fs.promises.rename(temp, file);
  } catch (error) {
    await fs.promises.rm(temp, { force: true }).catch(() => undefined);
    throw error;
  }
}

// The setting startAtLogin followed: on writes the entry (only for the installed app), off removes it. A settings file
// that can't be read (SettingsFile's broken: it reads as the defaults) changes nothing, as the settings page's banner
// says; once it's fixed, what it says is followed
type FollowedSettings = HostSettings & { readonly broken?: string | null; readonly onDidChangeFile?: Event<void> };
export function followStartAtLogin(settings: FollowedSettings, env: Readonly<NodeJS.ProcessEnv>, execPath: string, log: (m: string) => void): Disposable {
  let held = false; // (a change while the file was broken)
  const fixed = () => {
    if (!held || settings.broken) return;
    held = false;
    follow();
  };
  const subs = [
    settings.onDidChange((keys) => {
      if (settings.broken) {
        held ||= keys.includes("startAtLogin");
        return;
      }
      if (keys.includes("startAtLogin")) {
        held = false;
        follow();
      } else {
        fixed();
      }
    }),
    ...(settings.onDidChangeFile ? [settings.onDidChangeFile(fixed)] : []),
  ];
  function follow(): void {
    const on = settings.get<boolean>("startAtLogin", false) === true;
    if (on && !installedApp(execPath)) {
      log("Start at login: only the installed app starts at login (this one runs from a checkout)");
      return;
    }
    setStartAtLogin(env, on, execPath).then(
      () => log(on ? "Start at login: on (the autostart entry written)" : "Start at login: off (the autostart entry removed)"),
      (error: Error) => log(`Start at login: the autostart entry wasn't ${on ? "written" : "removed"}: ${error.message}`),
    );
  }
  return { dispose: () => subs.forEach((s) => s.dispose()) };
}

// ---------------------------------------------------------------- the steps

// A question as install.sh asks it: Yes or No (Cancel, Escape: No; the app quitting meanwhile: no answer, Ended)
async function ask(d: SetupDeps, level: "info" | "warning", text: string, detail: string): Promise<boolean> {
  stopIfQuit(d); // (a quit while the step worked: no modal, which would open the dashboard again as the app quits)
  const answer = await d.host.message(level, text, { modal: true, detail }, YES, NO);
  stopIfQuit(d);
  return answer === YES;
}

// The first message's detail: what follows, after what the import brought over
function firstDetail(imported: SetupDeps["imported"], agents: boolean, oldChats: boolean, usageBars: boolean, claude: boolean): string {
  const settings = (n: number) => `${n} ${n === 1 ? "setting" : "settings"}`;
  const brought = [
    ...(imported?.plasma ? [`${settings(imported.plasma)} from the Plasma widget`] : []),
    ...(imported?.vscode ? [`${settings(imported.vscode)} from VS Code`] : []),
  ];
  return (brought.length ? `Imported ${brought.join(" and ")}.\n\n` : "") +
    `Setup enables the Talpy Den background service (${SOCKET}), then asks you about each of these:\n` +
    (agents ? "• Adding the coding agents found on this computer\n" : "") +
    (oldChats ? "• Keeping all your chats\n" : "") +
    (usageBars ? "• Plan usage bars in Claude Code's status line\n" : "") +
    (claude ? "• Answering Claude's permission prompts from Talpy Den\n" +
      "• Live mode, which shows each step of Claude's chats as it happens\n" : "") +
    "• Starting Talpy Den when you log in\n" +
    "• Checking for new versions\n\n" +
    "You can change any of these later. The summary at the end shows how.";
}

// replaced: install.sh's core was stopped under VS Code's windows, which run a core of their own till they're reloaded
const coreOn = (already: boolean, replaced = false): Step => ({
  result: already ? "already" : "done",
  line: `The background service ${already ? "was already" : "is"} enabled.` + (replaced ? " Open VS Code windows use it after a reload." : "") +
    ` To disable it, run: ${TURN_OFF_CORE}`,
});

async function coreStep(d: SetupDeps): Promise<Step> {
  const systemctl = (...args: string[]) => runProcess("systemctl", ["--user", ...args], { timeoutMs: 30000, env: d.env });
  const failed = (args: string[]): Step => ({
    result: "failed",
    line: `The background service couldn't be enabled (systemctl --user ${args.join(" ")} failed). Talpy Den runs it inside the app instead.`,
  });
  // (said in the log, with systemctl's last line)
  const failure = (args: string[], r: Awaited<ReturnType<typeof systemctl>>): Step => {
    const why = r.spawnError?.code ?? (r.timedOut ? "timed out" : `exit ${r.code}`);
    d.host.log.warn(`First start: systemctl --user ${args.join(" ")} failed (${why}): ${r.stderr.trim().split("\n").pop() ?? ""}`);
    return failed(args);
  };
  // each in turn: the first that fails is the step's failure
  const run = async (...commands: string[][]): Promise<Step | null> => {
    for (const args of commands) {
      const r = await systemctl(...args);
      if (r.code !== 0) return failure(args, r);
    }
    return null;
  };
  const show = ["show", "-p", "FragmentPath", "-p", "UnitFileState", "-p", "ActiveState", SOCKET];
  const shown = await systemctl(...show);
  if (shown.spawnError?.code === "ENOENT") return { result: "unavailable", line: "The background service is unavailable (systemctl not found). Talpy Den runs it inside the app instead." };
  if (shown.code !== 0) {
    failure(show, shown); // (said in the log)
    return { result: "unavailable", line: "The background service is unavailable (the systemd user manager isn't responding). Talpy Den runs it inside the app instead." };
  }
  const props = new Map(shown.stdout.split("\n").map((l) => l.trim()).filter((l) => l.includes("=")).map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1)]));
  const fragment = props.get("FragmentPath") ?? "";
  const enabled = /^enabled(-runtime)?$/.test(props.get("UnitFileState") ?? "");
  const state = props.get("ActiveState") ?? "";

  if (inside(d.appUnits, fragment)) {
    if (state === "failed") {
      // (the start limit hit: the socket stopped listening, and stays so till it's reset)
      return (await run(["reset-failed", SOCKET, SERVICE], enabled ? ["start", SOCKET] : ["enable", "--now", SOCKET])) ?? coreOn(false);
    }
    if (enabled && (state === "active" || state === "reloading")) return coreOn(true);
    return (await run(["enable", "--now", SOCKET])) ?? coreOn(false);
  }

  if (inside(userUnits(d.env), fragment)) {
    if (!fs.existsSync(path.join(d.appUnits, SOCKET))) {
      return { result: "unavailable", line: "The background service installed by install.sh is in use." };
    }
    const yes = await ask(d, "warning", "Replace the background service installed by install.sh?",
      `This removes its units from ${tilde(userUnits(d.env), d.env)} and its files from ${tilde(userCore(d.env), d.env)}, as ` +
      "./install.sh --uninstall --core does, then enables the app's own service.");
    if (!yes) return { result: "skipped", line: "The background service installed by install.sh was kept. To remove it, run: ./install.sh --uninstall --core" };
    // (as install.sh's uninstall_core: a disable that fails goes on, the files go all the same)
    await systemctl("disable", "--now", SOCKET, SERVICE);
    for (const unit of [SOCKET, SERVICE]) await fs.promises.rm(path.join(userUnits(d.env), unit), { force: true });
    await fs.promises.rm(userCore(d.env), { recursive: true, force: true });
    d.host.log.info("First start: the core install.sh installed is removed");
    // (a daemon-reload that fails goes on, as install.sh's; the log says so)
    const reloaded = await systemctl("daemon-reload");
    if (reloaded.code !== 0) failure(["daemon-reload"], reloaded);
    return (await run(["enable", "--now", SOCKET])) ?? coreOn(false, true);
  }

  if (!fragment && installedApp(d.execPath)) {
    // (the rpm's units are there, but the user manager reads them only at a daemon-reload or the next login)
    return {
      result: "unavailable",
      line: "systemd hasn't loaded the background service yet, so Talpy Den runs it inside the app for now. After you log out and " +
        "back in (or run systemctl --user daemon-reload), choose Set Up Talpy Den Again… to enable it.",
    };
  }
  if (!fragment) {
    return { result: "unavailable", line: "No background service is installed (this app runs from a source checkout), so Talpy Den runs it inside the app." };
  }
  return { result: "unavailable", line: `Another Talpy Den service is installed (${tilde(fragment, d.env)}). It was left unchanged.` };
}

// ---------------------------------------------------------------- the coding agents

// An agent found here: its id in the registry, and its name as the question gives it; bare: its name, where its own
// program alone is here and nothing starts it yet: its adapter is to be installed
interface AgentFound { id: string; name: string; added: boolean; bare?: string }

// The coding agents whose command is on this computer now (searched again each time: one may have been installed since),
// or whose own program is, without the adapter Talpy Den talks to it through (find.ts adaptedId: Codex's `codex`);
// where the command may be another program's (find.ts askFirst), its path is in the name. Their code is loaded for it
// (agentsSplit.mjs), at a setup alone
async function agentsHere(d: SetupDeps): Promise<AgentFound[]> {
  const { adaptedId, adapterMissing, askFirst, findAgents, forgetFound, runnersKept } = require("../agents/acp/find") as typeof import("../agents/acp/find");
  const { HERE } = require("../agents/acp/machine") as typeof import("../agents/acp/machine");
  const { packageLaunches, registryAgents } = require("../agents/acp/registry") as typeof import("../agents/acp/registry");
  const { Consent } = require("../agents/acp/consent") as typeof import("../agents/acp/consent");
  forgetFound(HERE);
  const added = d.settings.agents();
  const all = registryAgents();
  const found = await findAgents(HERE, all, { env: d.env, backendJson: () => Promise.reject(new Error("asked of this computer alone")) });
  const consent = new Consent(path.join(stateDirOf(d.env), CONSENT_FILE));
  const custom = d.settings.agentCommands();
  // (as New Chat starts it with no command of its own here: your own command, or npx, once you said yes to it)
  const starts = (a: (typeof all)[number]) => !!custom[a.id]?.length
    || packageLaunches(a).some((l) => !!runnersKept(HERE)?.has(l.kind) && consent.allowed(a.id, a.version, l.kind, Object.keys(l.env)));
  return all.flatMap((a): AgentFound[] => {
    const f = found.find((x) => x.agentId === a.id) ?? found.find((x) => x.agentId === adaptedId(a.id));
    if (!f) return [];
    const name = shortLine(a.name, 80);
    return [{ id: a.id, added: added[a.id] === true, name: name + (askFirst(f.path, HERE, d.env) ? ` (${showControls(tilde(f.path, d.env))})` : ""),
              ...(adapterMissing(found, a.id) && !starts(a) ? { bare: name } : {}) }];
  })
    .sort((a, b) => a.name.localeCompare(b.name));
}

const AGENTS_SETTING = "To change this, open Settings → Agents.";
const names = (agents: readonly AgentFound[]) => agents.map((a) => a.name).join(", ");
function adapterNote(agents: readonly AgentFound[]): string {
  const bare = agents.flatMap((a) => a.bare ?? []);
  if (!bare.length) return "";
  const one = bare.length === 1;
  return ` New Chat offers ${wordList(bare)} once ${one ? "its adapter, the program" : "their adapters, the programs"} Talpy Den talks to ` +
    `${one ? "it" : "them"} through, ${one ? "is installed. To install it" : "are installed. To install them"}, choose Set Up… in Settings → Agents.`;
}

async function agentsStep(d: SetupDeps, found: AgentFound[] | Error): Promise<Step> {
  if (found instanceof Error) {
    d.host.log.warn(`First start: the coding agents here: ${found.message}`);
    return { result: "failed", line: "Talpy Den couldn't look for coding agents on this computer. To add one, open Settings → Agents and choose Add Agent…" };
  }
  if (!found.length) {
    const none = d.claudeHere?.() === false ? "No coding agent was found on this computer." : "No coding agent besides Claude Code was found on this computer.";
    return { result: "unavailable", line: `${none} To add one, open Settings → Agents and choose Add Agent…` };
  }
  const toAdd = found.filter((a) => !a.added);
  if (!toAdd.length) return { result: "already", line: `The coding agents found on this computer were already added: ${names(found)}. ${AGENTS_SETTING}${adapterNote(found)}`, agents: found.some((a) => a.bare) };
  const yes = await ask(d, "info", "Add the coding agents found on this computer?",
    `Found: ${names(toAdd)}. New Chat offers the agents you add. You can add or remove them later in Settings → Agents.${adapterNote(toAdd)}`);
  if (!yes) return { result: "skipped", line: `Not added: ${names(toAdd)}. To add an agent later, open Settings → Agents and choose Add Agent…` };
  for (const a of toAdd) await setAdded(d.host, a.id, true);
  return { result: "done", line: `Added: ${names(toAdd)}. ${AGENTS_SETTING}${adapterNote(toAdd)}`, agents: toAdd.some((a) => a.bare) };
}

// ---------------------------------------------------------------- old chats

const backendOf = (d: SetupDeps) => new Backend(d.codeDir, () => d.python, d.env);

// cleaning: the agents here that delete chats by themselves, null with nothing to ask (no line then)
async function oldChatsStep(d: SetupDeps, cleaning: SelfCleaning | null): Promise<Step> {
  if (!cleaning) return { result: "already", line: "" };
  const backend = backendOf(d);
  const yes = await ask(d, "info", KEEP_ALL_QUESTION, keepAllDetail(cleaning));
  await keepAsked(backend);
  if (!yes) return { result: "skipped", line: `${cleaningText(cleaning)}. To keep every chat, change the Old chats setting to Keep all.` };
  const r = await keepAll(backend, d.settings.configDirArgs());
  if (r?.ok) return { result: "done", line: KEPT_ALL };
  d.host.log.warn(`First start: old chats: ${r?.message || "the helper gave no answer"}`);
  const why = showControls(saidBy(r, "the helper gave no answer")).replace(/\.$/, "");
  // (the choice is kept first: an agent's own settings may still have it delete chats)
  return { result: "failed", line: r?.mode === "talpy" ? `Old chats is set to Keep all, but ${why}.` : `The Old chats setting couldn't be changed: ${why}.` };
}

// ---------------------------------------------------------------- Claude Code's steps

const UNDO_BARS = "To remove them, choose Remove Claude's Plan Usage Status-Line Snippet…";
const STATUS_LINE: Record<StepResult, string> = {
  done: `Plan usage bars were added to Claude Code's status line, with a backup of each changed file. ${UNDO_BARS}`,
  already: `Plan usage bars are already in Claude Code's status line. ${UNDO_BARS}`,
  skipped: "Plan usage bars were not added. To add them later, choose Set Up Claude's Plan Usage Bars…",
  unavailable: "Plan usage bars were not added because jq isn't installed. After installing it, choose Set Up Claude's Plan Usage Bars…",
  failed: "The status line was not changed. To try again, choose Set Up Claude's Plan Usage Bars…",
};

// The window's word on the usage bars (its view's context, windowView.ts): undefined while it hasn't said (no status yet)
export function usageBarsWantedIn(view: { context: Record<string, unknown> } | undefined): boolean | undefined {
  const said = view?.context["talpyDen.usageBarsWanted"];
  return typeof said === "boolean" ? said : undefined;
}

// (every account's plan usage comes in already: the step not asked)
const BARS_NOT_WANTED = "Plan usage is already available, so the status line was not changed. If an account's bars stay empty, " +
  "choose Set Up Claude's Plan Usage Bars…";
// (no Claude plan account signed in yet, so none to want them: not asked either)
const BARS_NO_ACCOUNT = "No Claude plan account is signed in yet, so the status line was not changed. If an account's bars stay " +
  "empty after you sign in, choose Set Up Claude's Plan Usage Bars…";

// Has the window's machine a Claude plan account, and a Claude account at all (its view's context, windowView.ts)?
// undefined while it hasn't said
export function planAccountIn(view: { context: Record<string, unknown> } | undefined): boolean | undefined {
  const said = view?.context["talpyDen.planAccount"];
  return typeof said === "boolean" ? said : undefined;
}
export function claudeHereIn(view: { context: Record<string, unknown> } | undefined): boolean | undefined {
  const said = view?.context["talpyDen.claudeHere"];
  return typeof said === "boolean" ? said : undefined;
}
// Waits till the window's view says whether there's Claude here (the first check: about a second), ms at most
export const CHECK_WAIT_MS = 5000;
export function claudeSaid(window: { readonly view: { context: Record<string, unknown> } | undefined; readonly onDidChangeView: Event<void> },
                           ms = CHECK_WAIT_MS): Promise<void> {
  if (claudeHereIn(window.view) !== undefined) return Promise.resolve();
  return new Promise((resolve) => {
    const done = () => {
      clearTimeout(timer);
      watch.dispose();
      resolve();
    };
    const watch = window.onDidChangeView(() => {
      if (claudeHereIn(window.view) !== undefined) done();
    });
    const timer = setTimeout(done, ms);
  });
}
// (no Claude account on this computer: nothing of Claude's asked or changed, its settings folder not made; one line for
// the three steps, the first's)
const NO_CLAUDE = "Claude Code isn't set up on this computer. If you add it later, choose Set Up Talpy Den Again… for its settings.";

async function statusLineStep(d: SetupDeps): Promise<Step> {
  if (d.claudeHere?.() === false) return { result: "skipped", line: NO_CLAUDE };
  if (d.usageBarsWanted?.() === false) return { result: "skipped", line: d.planAccount?.() === false ? BARS_NO_ACCOUNT : BARS_NOT_WANTED };
  const { snippet } = d;
  let unreadable: string | undefined; // (why the snippet couldn't be read)
  const read = typeof snippet === "string" ? snippet : () => {
    try {
      return snippet();
    } catch (error) {
      unreadable = (error as Error).message;
      throw error;
    }
  };
  let result: Awaited<ReturnType<typeof setUpUsageBars>>;
  try {
    result = await setUpUsageBars(d.host, read, d.settings, { yesNo: true });
  } catch (error) {
    if (unreadable === undefined) throw error;
    d.host.log.warn(`First start: the status-line snippet couldn't be read: ${unreadable}`);
    return { result: "failed", line: `The status line was not changed: the status-line snippet couldn't be read (${unreadable}).` };
  }
  stopIfQuit(d); // (its question dismissed by the quit: no answer)
  return { result, line: STATUS_LINE[result] };
}

// The hooks' words: install.sh's question, and what it says after (its settings' name for each: the app's command)
const HOOKS = {
  relay: {
    question: "Answer Claude's permission prompts from Talpy Den?",
    detail: "You can still answer them in Claude as well. This adds a hook to settings.json in each Claude profile. " +
      "To turn it off later, choose Answer Claude's Permission Prompts from Talpy Den…",
    on: (upToDate: string) => `Claude's permission prompts can be answered from Talpy Den${upToDate}. To turn this off, choose Answer Claude's Permission Prompts from Talpy Den…`,
    skipped: "Claude's permission prompts are answered in Claude only. To change this, choose Answer Claude's Permission Prompts from Talpy Den…",
    failed: "The permission hook was not changed",
  },
  live: {
    question: "Turn on live mode for Claude's chats?",
    detail: "Live mode shows each step of Claude's chats as it happens (any other agent's chats always do). This adds a hook to " +
      "settings.json in each Claude profile; Claude doesn't wait for it. To turn it off later, choose Live Mode for Claude's Chats…",
    on: (upToDate: string) => `Live mode is on for Claude's chats${upToDate}. To turn it off, choose Live Mode for Claude's Chats…`,
    skipped: "Live mode is off for Claude's chats. To turn it on, choose Live Mode for Claude's Chats…",
    failed: "Live mode was not changed",
  },
};

async function hookStep(d: SetupDeps, kind: "relay" | "live"): Promise<Step> {
  const words = HOOKS[kind];
  if (d.claudeHere?.() === false) return { result: "skipped", line: "" }; // (said once: NO_CLAUDE)
  const backend = backendOf(d);
  // pane.py's answer, or the step's failure (said in the log)
  const pane = async (what: "status" | "on"): Promise<{ on: boolean } | Step> => {
    const r = await backend.pane([`--${kind}`, what, ...d.settings.configDirArgs()], 30000);
    if (r.ok) return { on: r.on === true };
    const message = String(r.message ?? "the helper gave no answer");
    d.host.log.warn(`First start: pane.py --${kind} ${what}: ${message}`);
    return { result: "failed", line: `${words.failed}: ${message}.` };
  };
  const status = await pane("status");
  if ("result" in status) return status;
  if (status.on) {
    const again = await pane("on"); // (its copy brought up to date)
    return "result" in again ? again : { result: "already", line: words.on("; its hook is up to date") };
  }
  if (!(await ask(d, "info", words.question, words.detail))) return { result: "skipped", line: words.skipped };
  const on = await pane("on");
  return "result" in on ? on : { result: "done", line: words.on("") };
}

const LOGIN_SETTING = "You can change this with the Start at login setting.";

async function loginStep(d: SetupDeps): Promise<Step> {
  if (!installedApp(d.execPath)) {
    return { result: "unavailable", line: "Start at login is available only in the installed app (this one runs from a source checkout)." };
  }
  if (d.settings.startAtLogin() && fs.existsSync(autostartFile(d.env))) {
    // (on already: not asked, so a No at Set Up Talpy Den Again… can't turn off what you turned on; its entry written
    // again, brought up to date as the hooks are)
    try {
      await setStartAtLogin(d.env, true, d.execPath);
    } catch (error) {
      d.host.log.warn(`First start: the autostart entry: ${(error as Error).message}`);
      return { result: "failed", line: `Start at login couldn't be set: ${(error as Error).message}.` };
    }
    return { result: "already", line: `Talpy Den already starts when you log in. ${LOGIN_SETTING}` };
  }
  const yes = await ask(d, "info", "Start Talpy Den when you log in?",
    `It starts in the tray, or with its window on desktops without a tray. ${LOGIN_SETTING}`);
  // the setting first (No: unset, its default), then the entry it says, so the two can't disagree: a setting that
  // can't be written fails the step and leaves the entry as it was
  try {
    await d.host.settings.update("startAtLogin", yes ? true : undefined);
  } catch (error) {
    d.host.log.warn(`First start: the setting Start at login wasn't written: ${(error as Error).message}`);
    return { result: "failed", line: `Start at login couldn't be set: ${(error as Error).message}.` };
  }
  try {
    await setStartAtLogin(d.env, yes, d.execPath);
  } catch (error) {
    d.host.log.warn(`First start: the autostart entry: ${(error as Error).message}`);
    return { result: "failed", line: `Start at login couldn't be set: ${(error as Error).message}.` };
  }
  return yes
    ? { result: "done", line: `Talpy Den will start when you log in. ${LOGIN_SETTING}` }
    : { result: "skipped", line: `Talpy Den won't start when you log in. ${LOGIN_SETTING}` };
}

const UPDATES_SETTING = "You can change this with the Check for new versions setting.";

async function updatesStep(d: SetupDeps): Promise<Step> {
  if (!installedApp(d.execPath)) {
    return { result: "unavailable", line: "Checking for new versions is available only in the installed app (this one runs from a source checkout)." };
  }
  if (d.settings.updateCheck()) {
    // (on already: not asked, as Start at login isn't)
    return { result: "already", line: `Talpy Den already checks for new versions once a day. ${UPDATES_SETTING}` };
  }
  const yes = await ask(d, "info", "Check for new versions of Talpy Den?",
    "Once a day, Talpy Den asks GitHub for its latest release and tells you when a newer one is available. No information about " +
    `you or this computer is sent. ${UPDATES_SETTING}`);
  try {
    await d.host.settings.update("updateCheck", yes ? true : undefined);
  } catch (error) {
    d.host.log.warn(`First start: the setting Check for new versions wasn't written: ${(error as Error).message}`);
    return { result: "failed", line: `Checking for new versions couldn't be set: ${(error as Error).message}.` };
  }
  return yes
    ? { result: "done", line: `Talpy Den will check for new versions once a day. ${UPDATES_SETTING}` }
    : { result: "skipped", line: `Talpy Den won't check for new versions. ${UPDATES_SETTING}` };
}

// A step that throws: failed, said, and the rest goes on
async function step(d: SetupDeps, name: string, run: () => Promise<Step>): Promise<Step> {
  stopIfQuit(d); // (a quit during the step before: none begins)
  try {
    return await run();
  } catch (error) {
    if (error instanceof Ended) throw error;
    d.host.log.warn(`First start: ${name}: ${(error as Error).message}`);
    return { result: "failed", line: `${name}: ${(error as Error).message}.` };
  }
}

// One first start at a time: the one when the dashboard first shows and Set Up Talpy Den Again… (from any window, as
// often as it's chosen) share it. Asked while one runs, the one running goes on alone (its questions are open, and two
// would race on the same files) and busy says so; the answer is the running one's
export function oneAtATime<A extends unknown[], T>(run: (...args: A) => Promise<T>, busy: () => void): (...args: A) => Promise<T> {
  let running: Promise<T> | undefined;
  return (...args: A) => {
    if (running) {
      busy();
      return running;
    }
    const now = run(...args).finally(() => {
      if (running === now) running = undefined;
    });
    running = now;
    return now;
  };
}

// The app's first start as it runs it (the dashboard's first show, Set Up Talpy Den Again…): one at a time (a second
// ask while one asks is said in the log, and gets the running one's end), and one that stops on an error says so in
// the log ("First start stopped: …") and fails with it, for the command that ran it to say too
export function appSetUp(start: (again: boolean) => Promise<void>, log: (level: "info" | "warn", m: string) => void): (again: boolean) => Promise<void> {
  return oneAtATime(async (again: boolean) => {
    try {
      await start(again);
    } catch (error) {
      log("warn", `First start stopped: ${error instanceof Error ? `${error.name}: ${error.message}` : typeof error}`);
      throw error;
    }
  }, () => log("info", "Set Up Talpy Den is asking already: the one asking goes on"));
}

// null: not now (Not Now, Escape), or done already (without again)
export async function firstStart(deps: SetupDeps, again = false): Promise<SetupReport | null> {
  const { host, state } = deps;
  if (!again && state.get<unknown>(SET_UP_KEY, undefined) !== undefined) {
    void (async () => askToKeep(host, backendOf(deps), deps.settings.configDirArgs()))().catch((error: unknown) => host.log.warn(`Old chats: ${(error as Error).message}`));
    return null;
  }
  const [found, cleaning] = await Promise.all([
    agentsHere(deps).catch((error: unknown) => (error instanceof Error ? error : new Error(String(error)))),
    (async () => keepAsk(backendOf(deps), deps.settings.configDirArgs(), again))().catch(() => null),
    deps.checked?.(),
  ]);
  if (deps.quitting?.aborted) return null;
  const claude = deps.claudeHere?.() !== false;
  const toAdd = !(found instanceof Error) && found.some((a) => !a.added);
  const go = await host.message("info", "Set up Talpy Den", { modal: true, detail: firstDetail(deps.imported, toAdd, !!cleaning, deps.usageBarsWanted?.() !== false && claude, claude) }, SET_UP, NOT_NOW);
  if (go !== SET_UP || deps.quitting?.aborted) return null;
  let core: Step, agents: Step, oldChats: Step, statusLine: Step, relay: Step, live: Step, login: Step, updates: Step;
  try {
    core = await step(deps, "Background service", () => coreStep(deps));
    agents = await step(deps, "Coding agents", () => agentsStep(deps, found));
    oldChats = await step(deps, "Old chats", () => oldChatsStep(deps, cleaning));
    statusLine = await step(deps, "Plan usage bars", () => statusLineStep(deps));
    relay = await step(deps, "Permission prompts", () => hookStep(deps, "relay"));
    live = await step(deps, "Live mode", () => hookStep(deps, "live"));
    login = await step(deps, "Start at login", () => loginStep(deps));
    updates = await step(deps, "Checking for new versions", () => updatesStep(deps));
    stopIfQuit(deps);
  } catch (error) {
    if (!(error instanceof Ended)) throw error;
    host.log.info("First start: the app quit while it asked; it asks again at the next start");
    return null;
  }
  const report: SetupReport = {
    core: core.result, agents: agents.result, oldChats: oldChats.result, statusLine: statusLine.result, relay: relay.result, live: live.result, login: login.result,
    updates: updates.result,
  };
  host.log.info(`First start: ${Object.entries(report).map(([k, v]) => `${k} ${v}`).join(", ")}`);
  try {
    await state.update(SET_UP_KEY, BUILD.split("+")[0]);
    await state.update(IMPORT_COUNTS_KEY, undefined);   // (what the import brought was said; not before)
  } catch (error) {
    host.log.warn(`First start: the state wasn't written (it asks again next time): ${(error as Error).message}`);
  }
  // (not waited for: the app goes on, its core tried again, while it's read)
  // (an agent added that waits for its adapter: the page that installs it is one press away)
  const summary = host.message("info", "Setup complete", { modal: true, detail: [core, agents, oldChats, statusLine, relay, live, login, updates].flatMap((s) => (s.line ? [`• ${s.line}`] : [])).join("\n") },
    ...(agents.agents ? [AGENTS_PAGE, CLOSE] : []));
  deps.onSummary?.(summary);
  void summary.then((picked) => (picked === AGENTS_PAGE ? host.openSettings(AT_AGENTS) : undefined))
    .catch((error: unknown) => host.log.warn(`First start: the Agents page: ${(error as Error).message}`));
  return report;
}
