// The app's first start: Talpy Den set up as install.sh sets it up, in its order and with its words (the status line's
// step is VS Code's Set Up Plan Usage Bars, word for word), each question a modal message of the app's (its Dialogs,
// drawn by the page; Yes is the first button, and Cancel or Escape is No, as install.sh's [y/N] takes a bare Enter), each
// step undoable, and said at the end with how. It has no VS Code twin. The app runs it once its dashboard has first
// shown (app/src/main/main.ts), and Set Up Talpy Den Again… runs it again (again).
// 0. Once: the state's app.setUp holds the version that ran it to its end; set, nothing is asked (but again).
// 1. The first message: what follows (and the settings the import brought over). Not Now (or Escape) changes nothing
//    and leaves app.setUp unset: it asks at the next start.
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
// 3. Plan usage bars: setUpUsageBars, which shows what changes, asks, and backs each file up (the snippet read only
//    then: one that can't be read fails this step alone). Only while it's wanted (usageBarsWanted: an account with no
//    plan usage, or old numbers while a chat of it works): with every account's numbers coming in, it's skipped
//    unasked, and the first message doesn't list it; not known yet (no status), asked as before.
// 4. The permission hook and 5. live mode: pane.py --relay|--live status; on, `on` again (its copy brought up to date)
//    and not asked; else asked, and `on` on Yes.
// 6. Start at login (install.sh has no such step), only for the installed app (execPath, the app's binary; `electron .`
//    from a checkout isn't): on already (its entry there and the setting on), its entry written again and not asked;
//    else asked: Yes sets the setting startAtLogin (off by default: it says whether the entry is there), then writes
//    the autostart entry; No unsets the setting (its default, off), then removes the entry. A setting that can't be
//    written fails the step. The app follows the setting from then on (followStartAtLogin).
// 7. New versions (the plan's update check: 2.0's packages have no repository), only for the installed app, as 6: on
//    already (the setting updateCheck), not asked; else asked: Yes sets it, No unsets it (its default, off: off means
//    never). A setting that can't be written fails the step. The app follows it from then on (updateCheck.ts).
// 8. The last message: what each step did, and how to undo it (or do it later).
// A step that fails says so at the end, and the rest goes on. The app quitting while it asks (quitting) ends it at
// once: its dialogs end as dismissed, which is no answer; nothing more is changed, and app.setUp stays unset. A quit
// while a step works ends it before its next question and before the next step, so nothing asks during the quit.

import * as fs from "node:fs";
import * as path from "node:path";
import { Backend, runProcess } from "../agents/claudeCode/backend";
import type { Disposable, Event } from "../events";
import type { HostServices, HostSettings } from "../host";
import { BUILD } from "../protocol/version";
import { homeOf, type Settings, xdgDir } from "../settings";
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
  imported?: { plasma: number; vscode: number }; // the import's count (Task 13), said in the first message
  quitting?: AbortSignal; // aborted as the app quits (before its windows close): the flow ends there
  // whether the usage bars' snippet is wanted (the window's view: its context's talpyDen.usageBarsWanted, from
  // usageBarsWanted; undefined while not known): false, step 3 is skipped unasked
  usageBarsWanted?: () => boolean | undefined;
}

export type StepResult = "done" | "already" | "skipped" | "unavailable" | "failed";
export interface SetupReport { core: StepResult; statusLine: StepResult; relay: StepResult; live: StepResult; login: StepResult; updates: StepResult }

const SET_UP_KEY = "app.setUp";
const SOCKET = "talpy-den-core.socket";
const SERVICE = "talpy-den-core.service";
export const EXECUTABLE = "talpy-den"; // (the installed app's binary: /opt/talpy-den/talpy-den; app/test/rpm.test.ts checks the rpm's)
const SET_UP = "Set Up…";
const NOT_NOW = "Not Now";
const YES = "Yes";
const NO = "No";
const TURN_OFF_CORE = `systemctl --user disable --now ${SOCKET}`;

// A step's result, and its line in the last message
interface Step { result: StepResult; line: string }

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
function firstDetail(imported: SetupDeps["imported"], usageBars: boolean): string {
  const brought = [
    ...(imported?.plasma ? [`${imported.plasma} from the Plasma widget`] : []),
    ...(imported?.vscode ? [`${imported.vscode} from VS Code`] : []),
  ];
  return (brought.length ? `Settings brought over: ${brought.join(", ")}.\n\n` : "") +
    `Talpy Den's core runs as a service of yours, started by its socket (${SOCKET}). Then, each asked first:\n` +
    (usageBars ? "• plan usage bars in Claude Code's status line\n" : "") +
    "• answering Claude's permission prompts from Talpy Den too\n" +
    "• live mode: each step of your chats as it happens\n" +
    "• starting Talpy Den when you log in\n" +
    "• looking for new versions of Talpy Den\n\n" +
    "Each can be undone: the last message says how.";
}

// replaced: install.sh's core was stopped under VS Code's windows, which run a core of their own till they're reloaded
const coreOn = (already: boolean, replaced = false): Step => ({
  result: already ? "already" : "done",
  line: `Talpy Den's core runs as a service of yours, started by its socket${already ? " (it did already)" : ""}. To turn it off: ${TURN_OFF_CORE}` +
    (replaced ? ". VS Code windows open now use it once reloaded." : ""),
});

async function coreStep(d: SetupDeps): Promise<Step> {
  const systemctl = (...args: string[]) => runProcess("systemctl", ["--user", ...args], { timeoutMs: 30000, env: d.env });
  const failed = (args: string[]): Step => ({
    result: "failed",
    line: `Talpy Den's core wasn't turned on: systemctl --user ${args.join(" ")} failed, so the app runs the core itself.`,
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
  if (shown.spawnError?.code === "ENOENT") return { result: "unavailable", line: "Talpy Den's core: there's no systemctl here, so the app runs the core itself." };
  if (shown.code !== 0) {
    failure(show, shown); // (said in the log)
    return { result: "unavailable", line: "Talpy Den's core: systemd's user manager doesn't answer here, so the app runs the core itself." };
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
      return { result: "unavailable", line: "Talpy Den's core: the one install.sh installed runs it (the app has none of its own)." };
    }
    const yes = await ask(d, "warning", "Use the app's core in place of the one install.sh installed?",
      `The one install.sh installed is removed as ./install.sh --uninstall --core removes it: its units in ${tilde(userUnits(d.env), d.env)} ` +
      `and its files in ${tilde(userCore(d.env), d.env)}. Then the app's core service is turned on.`);
    if (!yes) return { result: "skipped", line: "Talpy Den's core: the one install.sh installed stays (./install.sh --uninstall --core removes it)." };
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
      line: "Talpy Den's core: systemd doesn't see the app's core service yet, so the app runs the core itself. Once you've logged out " +
        "and back in (or run systemctl --user daemon-reload), Set Up Talpy Den Again… turns it on.",
    };
  }
  if (!fragment) {
    return { result: "unavailable", line: "Talpy Den's core: no service of it is installed (the app runs from a checkout), so the app runs the core itself." };
  }
  return { result: "unavailable", line: `Talpy Den's core: another service of it is installed (${tilde(fragment, d.env)}), left as it is.` };
}

const UNDO_BARS = "Remove the Plan Usage Status-Line Snippet… takes the snippet out.";
const STATUS_LINE: Record<StepResult, string> = {
  done: `Patched Claude Code's status line (each file backed up next to itself). ${UNDO_BARS}`,
  already: `Status line already up to date. ${UNDO_BARS}`,
  skipped: "Skipped the status line: plan-usage bars stay empty until Set Up Plan Usage Bars… adds the snippet.",
  unavailable: "Skipped the status line: the snippet needs jq. Once it's installed, Set Up Plan Usage Bars… adds it.",
  failed: "The status line wasn't changed (the message before said why): Set Up Plan Usage Bars… tries again.",
};

// The window's word on the usage bars (its view's context, windowView.ts): undefined while it hasn't said (no status yet)
export function usageBarsWantedIn(view: { context: Record<string, unknown> } | undefined): boolean | undefined {
  const said = view?.context["talpyDen.usageBarsWanted"];
  return typeof said === "boolean" ? said : undefined;
}

// (every account's plan usage comes in already: the step not asked)
const BARS_NOT_WANTED = "Plan usage comes in already, so the status line was left as it is. Should an account's bars stay empty, " +
  "Set Up Plan Usage Bars… adds the snippet.";

async function statusLineStep(d: SetupDeps): Promise<Step> {
  if (d.usageBarsWanted?.() === false) return { result: "skipped", line: BARS_NOT_WANTED };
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
    result = await setUpUsageBars(d.host, read, d.settings);
  } catch (error) {
    if (unreadable === undefined) throw error;
    d.host.log.warn(`First start: the status-line snippet couldn't be read: ${unreadable}`);
    return { result: "failed", line: `The status line wasn't changed: the app's status-line snippet couldn't be read (${unreadable}).` };
  }
  stopIfQuit(d); // (its question dismissed by the quit: no answer)
  return { result, line: STATUS_LINE[result] };
}

// The hooks' words: install.sh's question, and what it says after (its settings' name for each: the app's command)
const HOOKS = {
  relay: {
    question: "Answer Claude's permission prompts from Talpy Den too?",
    detail: "Adds a hook to each Claude profile's settings.json; Answer Permission Prompts from Talpy Den… turns it off.",
    on: (upToDate: string) => `Permission prompts can be answered from Talpy Den${upToDate}. Answer Permission Prompts from Talpy Den… turns it off.`,
    skipped: "Skipped the permission hook: Answer Permission Prompts from Talpy Den… can turn it on.",
    failed: "The permission hook wasn't changed",
  },
  live: {
    question: "Show each step of your chats as it happens (live mode)?",
    detail: "Adds a hook to each Claude profile's settings.json that Claude doesn't wait for; Live Mode… turns it off.",
    on: (upToDate: string) => `Live mode is on: chats show each step as it happens${upToDate}. Live Mode… turns it off.`,
    skipped: "Skipped live mode: Live Mode… can turn it on.",
    failed: "Live mode wasn't changed",
  },
};

async function hookStep(d: SetupDeps, kind: "relay" | "live"): Promise<Step> {
  const words = HOOKS[kind];
  const backend = new Backend(d.codeDir, () => d.python, d.env);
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
    return "result" in again ? again : { result: "already", line: words.on(" (the hook is up to date)") };
  }
  if (!(await ask(d, "info", words.question, words.detail))) return { result: "skipped", line: words.skipped };
  const on = await pane("on");
  return "result" in on ? on : { result: "done", line: words.on("") };
}

async function loginStep(d: SetupDeps): Promise<Step> {
  if (!installedApp(d.execPath)) {
    return { result: "unavailable", line: "Start at login: only the installed app starts at login (this one runs from a checkout)." };
  }
  if (d.settings.startAtLogin() && fs.existsSync(autostartFile(d.env))) {
    // (on already: not asked, so a No at Set Up Talpy Den Again… can't turn off what you turned on; its entry written
    // again, brought up to date as the hooks are)
    try {
      await setStartAtLogin(d.env, true, d.execPath);
    } catch (error) {
      d.host.log.warn(`First start: the autostart entry: ${(error as Error).message}`);
      return { result: "failed", line: `Start at login wasn't set: ${(error as Error).message}.` };
    }
    return { result: "already", line: "Talpy Den starts when you log in (it did already). The setting Start at login turns it off." };
  }
  const yes = await ask(d, "info", "Start Talpy Den when you log in?",
    "It starts in the tray (on a desktop with no tray, with its window). The setting Start at login turns it off.");
  // the setting first (No: unset, its default), then the entry it says, so the two can't disagree: a setting that
  // can't be written fails the step and leaves the entry as it was
  try {
    await d.host.settings.update("startAtLogin", yes ? true : undefined);
  } catch (error) {
    d.host.log.warn(`First start: the setting Start at login wasn't written: ${(error as Error).message}`);
    return { result: "failed", line: `Start at login wasn't set: ${(error as Error).message}.` };
  }
  try {
    await setStartAtLogin(d.env, yes, d.execPath);
  } catch (error) {
    d.host.log.warn(`First start: the autostart entry: ${(error as Error).message}`);
    return { result: "failed", line: `Start at login wasn't set: ${(error as Error).message}.` };
  }
  return yes
    ? { result: "done", line: "Talpy Den starts when you log in. The setting Start at login turns it off." }
    : { result: "skipped", line: "Talpy Den doesn't start when you log in: the setting Start at login turns it on." };
}

const UPDATES_SETTING = "the setting Look for new versions";

async function updatesStep(d: SetupDeps): Promise<Step> {
  if (!installedApp(d.execPath)) {
    return { result: "unavailable", line: "New versions: only the installed app looks for them (this one runs from a checkout)." };
  }
  if (d.settings.updateCheck()) {
    // (on already: not asked, as Start at login isn't)
    return { result: "already", line: `Talpy Den looks for new versions once a day (it did already). To turn it off: ${UPDATES_SETTING}.` };
  }
  const yes = await ask(d, "info", "Look for new versions of Talpy Den?",
    "Once a day, Talpy Den asks GitHub for its latest release, and tells you when a newer one is out. It sends nothing about " +
    `you or this computer. With No it never looks; ${UPDATES_SETTING} changes it later.`);
  try {
    await d.host.settings.update("updateCheck", yes ? true : undefined);
  } catch (error) {
    d.host.log.warn(`First start: the setting Look for new versions wasn't written: ${(error as Error).message}`);
    return { result: "failed", line: `Looking for new versions wasn't set: ${(error as Error).message}.` };
  }
  return yes
    ? { result: "done", line: `Talpy Den looks for new versions once a day, and tells you of one. To turn it off: ${UPDATES_SETTING}.` }
    : { result: "skipped", line: `Talpy Den doesn't look for new versions: ${UPDATES_SETTING} turns it on.` };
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
  if (!again && state.get<unknown>(SET_UP_KEY, undefined) !== undefined) return null;
  const go = await host.message("info", "Set up Talpy Den", { modal: true, detail: firstDetail(deps.imported, deps.usageBarsWanted?.() !== false) }, SET_UP, NOT_NOW);
  if (go !== SET_UP || deps.quitting?.aborted) return null;
  let core: Step, statusLine: Step, relay: Step, live: Step, login: Step, updates: Step;
  try {
    core = await step(deps, "Talpy Den's core", () => coreStep(deps));
    statusLine = await step(deps, "The status line", () => statusLineStep(deps));
    relay = await step(deps, "The permission hook", () => hookStep(deps, "relay"));
    live = await step(deps, "Live mode", () => hookStep(deps, "live"));
    login = await step(deps, "Start at login", () => loginStep(deps));
    updates = await step(deps, "New versions", () => updatesStep(deps));
    stopIfQuit(deps);
  } catch (error) {
    if (!(error instanceof Ended)) throw error;
    host.log.info("First start: the app quit while it asked; it asks again at the next start");
    return null;
  }
  const report: SetupReport = {
    core: core.result, statusLine: statusLine.result, relay: relay.result, live: live.result, login: login.result, updates: updates.result,
  };
  host.log.info(`First start: ${Object.entries(report).map(([k, v]) => `${k} ${v}`).join(", ")}`);
  try {
    await state.update(SET_UP_KEY, BUILD.split("+")[0]);
    await state.update(IMPORT_COUNTS_KEY, undefined);   // (what the import brought was said; not before)
  } catch (error) {
    host.log.warn(`First start: the state wasn't written (it asks again next time): ${(error as Error).message}`);
  }
  // (not waited for: the app goes on, its core tried again, while it's read)
  void host.message("info", "Talpy Den is set up.", { modal: true, detail: [core, statusLine, relay, live, login, updates].map((s) => `• ${s.line}`).join("\n") });
  return report;
}
