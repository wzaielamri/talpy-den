// The extension's settings (talpyDen.*), read fresh on every use so a
// change applies at the next poll. Each window's own: settingsOf(host) reads
// them through that window's host (a core process serves several windows).

import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { CLAUDE_CODE } from "./agents";
import type { ModelServer } from "./agents/acp/servers";
import type { HostServices, HostSettings, SettingScope } from "./host";
import type { StartsWith } from "./shared/agentOptions";
import { type OldChatsChoice, oldChatsChoice } from "./shared/oldChats";
import { zoomOf } from "./shared/pane";
import { type ChatsOpenIn, type Clock, type ReopenIn, type SshUsage, TALPY_LEVELS, type TalpyLevel, type ViewSettings } from "./shared/types";

// home: the home folder ~ stands for (a window's: homeOf its environment; none: this process's)
export function expandHome(p: string, home = os.homedir()): string {
  return p === "~" ? home : p.startsWith("~/") ? path.join(home, p.slice(2)) : p;
}

// The home folder of a window's environment (HostServices.environment.variables): its HOME when absolute, else this
// process's
export function homeOf(env: Readonly<NodeJS.ProcessEnv>): string {
  return env.HOME && path.isAbsolute(env.HOME) ? env.HOME : os.homedir();
}

// A folder of the XDG base directory spec, as a window's environment places it: its variable when absolute (a
// relative one is ignored, as the spec says), else fallback under the home folder (homeOf). The one rule every folder
// the core and the app read goes by
export type XdgName = "XDG_CACHE_HOME" | "XDG_CONFIG_HOME" | "XDG_DATA_HOME" | "XDG_STATE_HOME";
export function xdgDir(env: Readonly<NodeJS.ProcessEnv>, name: XdgName, fallback: string): string {
  const set = env[name];
  return set && path.isAbsolute(set) ? set : path.join(homeOf(env), fallback);
}

// (the other settings chatFont reads: a change to one is a new font, as a change to talpyDen.chatFont is;
// talpyDen.app.uiFontFamily: the desktop's interface font, which only the app's settings file answers)
export const CHAT_FONT_KEYS = ["terminal.integrated.fontFamily", "editor.fontFamily", "talpyDen.app.uiFontFamily"] as const;

// The app's global shortcut's key unless set (schema.ts shortcutKey's default)
const SHORTCUT_KEY = "Ctrl+Alt+Shift+C";
// Where a setting carried over is read and written: the user's, then the workspace's (a folder's own isn't read: the
// talpyDen section is read for no folder)
const SCOPES = ["global", "workspace"] as const;

// A coding agent's registry id as the settings name it (an id that starts with a letter or a digit: never an option)
export const AGENT_KEY = /^[A-Za-z0-9][A-Za-z0-9._-]{0,79}$/;

// Where the local model servers answer, unless set (schema.ts localModels' default)
export interface LocalModels { ollama: string; lmstudio: string; llamacpp: string }
export const LOCAL_MODELS: Readonly<LocalModels> = Object.freeze({ ollama: "http://127.0.0.1:11434", lmstudio: "http://127.0.0.1:1234", llamacpp: "http://127.0.0.1:8080" });

// The model, effort and permission mode a new chat starts with (claude's values; "": Claude's own default)
export interface ChatStartOptions { model: string; effort: string; mode: string }

// claude's options for them
export function chatOptionArgsOf(o: ChatStartOptions): string[] {
  return [...(o.model ? ["--model", o.model] : []), ...(o.effort ? ["--effort", o.effort] : []), ...(o.mode ? ["--permission-mode", o.mode] : [])];
}

export class Settings {
  constructor(private readonly host: HostServices) {}

  // (the host's settings at each read: nothing is kept)
  private get values(): HostSettings {
    return this.host.settings;
  }

  // A whole number in [min, max]: the scripts take counts like --recent 2.5 as an error
  private num(key: string, fallback: number, min: number, max: number): number {
    const v = this.values.get<number>(key, fallback);
    return Math.round(Math.min(max, Math.max(min, typeof v === "number" && isFinite(v) ? v : fallback)));
  }

  pollInterval(): number { return this.num("pollInterval", 2000, 1000, 60000); }
  idlePollInterval(): number { return this.num("idlePollInterval", 20000, 1000, 300000); }
  remotePollSeconds(): number { return this.num("remotePollSeconds", 30, 10, 600); }
  showContainers(): boolean { return this.values.get<boolean>("showContainers", true) !== false; }
  containerDays(): number { return this.num("containerDays", 30, 0, 365); }
  // (a host twice would be two rows)
  sshHosts(): string[] {
    return [...new Set((this.values.get<string[]>("sshHosts", []) ?? []).map((h) => String(h).trim()).filter(Boolean))];
  }
  includeCurrentRemote(): boolean { return this.values.get<boolean>("includeCurrentRemote", true); }
  // Your model servers (each a name and an address; their keys are in the desktop keyring): those whose address is
  // one (https://, or http:// on this computer), each with its id, the first of one address (servers.ts serversOf;
  // its code loaded only once they're asked for)
  modelServers(): ModelServer[] {
    const { serversOf } = require("./agents/acp/servers") as typeof import("./agents/acp/servers");
    return serversOf(this.values.get<unknown>("modelServers", []));
  }
  // The coding agents you added (true) by registry id (as an agent's id takes them: AGENT_KEY); read entry by entry, one
  // that isn't true or false left out
  agents(): Record<string, boolean> {
    const v = this.values.get<unknown>("agents", {});
    const out: Record<string, boolean> = {};
    if (!v || typeof v !== "object" || Array.isArray(v)) return out;
    for (const [k, on] of Object.entries(v)) if (AGENT_KEY.test(k) && typeof on === "boolean") out[k] = on;
    return out;
  }
  // The agent New Chat starts with, by its key (agents.ts agentKeyOf; Claude: on its default account); "": the agent and
  // account used last (agents/choices.ts lastUsed)
  newChatAgent(): string {
    const v = this.values.get<unknown>("newChatAgent", "");
    return typeof v === "string" && AGENT_KEY.test(v) ? v : "";
  }
  // What a new chat with an agent (its key) starts with: Claude's by its own three settings, another's by
  // talpyDen.agentStartsWith ("": the agent's own default)
  startsWith(key: string): StartsWith {
    if (key === CLAUDE_CODE.id) return { model: this.newChatModel(), effort: this.newChatEffort(), mode: this.newChatMode() };
    const all = this.values.get<unknown>("agentStartsWith", {});
    const v = all && typeof all === "object" && Object.hasOwn(all, key) ? (all as Record<string, unknown>)[key] : undefined;
    const text = (k: string) => {
      const x = v && typeof v === "object" ? (v as Record<string, unknown>)[k] : undefined;
      return typeof x === "string" ? x : "";
    };
    return { model: text("model"), effort: text("effort"), mode: text("mode") };
  }
  // The models you starred of an agent (its key), each once
  starredModels(key: string): string[] {
    const all = this.values.get<unknown>("starredModels", {});
    const v = all && typeof all === "object" && Object.hasOwn(all, key) ? (all as Record<string, unknown>)[key] : undefined;
    return Array.isArray(v) ? [...new Set(v.filter((x): x is string => typeof x === "string" && !!x))] : [];
  }
  // Your own commands for coding agents, by registry id: an argv each (its program a word, never an option), run with no
  // shell, on this computer
  agentCommands(): Record<string, string[]> {
    const v = this.values.get<unknown>("agentCommands", {});
    const out: Record<string, string[]> = {};
    if (!v || typeof v !== "object" || Array.isArray(v)) return out;
    for (const [id, argv] of Object.entries(v as Record<string, unknown>)) {
      if (!AGENT_KEY.test(id) || !Array.isArray(argv) || !argv.length || !argv.every((w) => typeof w === "string")) continue;
      if (!argv[0].trim() || argv[0].startsWith("-")) continue;
      out[id] = [...argv];
    }
    return out;
  }
  // Where the local model servers answer (each address its default where it isn't set as text)
  localModels(): LocalModels {
    const v = this.values.get<unknown>("localModels", {});
    const set = v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
    const out = { ...LOCAL_MODELS };
    for (const k of Object.keys(out) as (keyof LocalModels)[]) if (typeof set[k] === "string" && (set[k] as string).trim()) out[k] = (set[k] as string).trim();
    return out;
  }
  // Hide This Computer: the dashboard shows the SSH hosts and containers alone, and of this computer only its chats that
  // run (Dashboard.thisComputerHidden: only while one of those shows)
  hideThisComputer(): boolean { return this.values.get<boolean>("hideThisComputer", false) === true; }
  // A click on a chat (its name, its Talpy, a notification, the tray's item, Find a Chat) opens it in Talpy Chat: Click
  // opens' default
  clickOpensPane(): boolean { return this.clickOpens() === "talpyChat"; }
  // The app's Open chats in: the chat area in full (the default), side by side ("area"), or a window of its own
  chatOpensIn(): ChatsOpenIn {
    const v = this.values.get<unknown>("chatOpensIn", "full");
    return v === "area" || v === "window" ? v : "full";
  }
  showPet(): boolean { return this.values.get<boolean>("showPet", true) !== false; }
  // Where Talpy Chat shows: its view in the secondary side bar (one chat at a time; the default), or an editor tab for each chat
  chatPlace(): "tab" | "sideBar" { return this.values.get<string>("chatPlace", "sideBar") === "tab" ? "tab" : "sideBar"; }
  // The app's own: the app that opens a Markdown file (Plasma's setting too)
  markdownApp(): "auto" | "okular" | "browser" | "vscode" | "default" {
    const v = this.values.get<string>("markdownApp", "auto");
    return v === "okular" || v === "browser" || v === "vscode" || v === "default" ? v : "auto";
  }
  // The app's own: whether it starts when the user logs in (off till the first start's Yes writes its autostart entry:
  // it says whether the entry is there, app/firstStart.ts)
  startAtLogin(): boolean { return this.values.get<boolean>("startAtLogin", false) === true; }
  // The app's own: whether it looks for new versions once a day (off till the first start's Yes; off means never:
  // app/updateCheck.ts)
  updateCheck(): boolean { return this.values.get<boolean>("updateCheck", false) === true; }
  // The app's own: its tray icon blinks while a chat needs you, and pulses when one finishes (the Plasma widget's iconBlink)
  trayBlink(): boolean { return this.values.get<boolean>("trayBlink", true) !== false; }
  // Where chats open: VS Code's terminal, or the desktop's (the widget's way: jump.py, remote.py). The app has no
  // terminal of its own, so its chats open in the desktop's whatever the setting says (a file the app may share)
  openIn(): "system" | "vscode" {
    if (this.host.environment.client === "app") return "system";
    return this.values.get<string>("openIn", "vscode") === "system" ? "system" : "vscode";
  }
  // What a click on a chat opens: Talpy Chat (the default), or the chat itself, where it runs, one that isn't running
  // reopening in a terminal or in a Claude Code panel. Scope by scope, the user's then the workspace's: Click opens where
  // it's set there (a value it doesn't take: Talpy Chat), else what the two settings before it say there, over what the
  // broader scope gave (Click opens pane off: the chat itself, reopening where Reopen in says, a terminal for its Talpy
  // Chat; on: Talpy Chat)
  clickOpens(): ReopenIn {
    return this.clickOpensByScope().value;
  }
  // Click opens written where the two settings before it are set, as they read there, and those two taken away there:
  // Settings then shows Click opens as it acts, and picking its default (which takes the key away) doesn't bring back
  // what they said. Written only where it differs from what the broader scope gives; where Click opens is set there
  // already, they're only taken away (they weren't read). Once, as the session starts (another window's run first, or
  // the user's carried before a workspace's: each scope as it reads then)
  async carryClickOpens(): Promise<void> {
    for (const step of this.clickOpensByScope().steps)
      await this.values.update(step.key, step.key === "clickOpens" ? step.value : undefined, step.scope);
  }
  private clickOpensByScope(): { value: ReopenIn; steps: { scope: (typeof SCOPES)[number]; key: string; value?: ReopenIn }[] } {
    const [pane, reopen, click] = (["clickOpensPane", "reopenIn", "clickOpens"] as const).map((k) => this.values.inspect(k));
    const steps: { scope: (typeof SCOPES)[number]; key: string; value?: ReopenIn }[] = [];
    let value: ReopenIn = "talpyChat";
    // (what the two before it say so far: Click opens set in a broader scope says it as they would)
    let [paneThere, reopenThere]: unknown[] = [true, "terminal"];
    for (const scope of SCOPES) {
      const [p, r, c] = [pane?.[scope], reopen?.[scope], click?.[scope]];
      if (p !== undefined) paneThere = p;
      if (r !== undefined) reopenThere = r;
      if (c !== undefined) {
        value = c === "terminal" || c === "claudeCode" ? c : "talpyChat";
        [paneThere, reopenThere] = [value === "talpyChat", value === "claudeCode" ? "claudeCode" : "terminal"];
      } else if (p !== undefined || r !== undefined) {
        const was: ReopenIn = paneThere !== false ? "talpyChat" : reopenThere === "claudeCode" ? "claudeCode" : "terminal";
        if (was !== value) steps.push({ scope, key: "clickOpens", value: was });
        value = was;
      }
      if (p !== undefined) steps.push({ scope, key: "clickOpensPane" });
      if (r !== undefined) steps.push({ scope, key: "reopenIn" });
    }
    return { value, steps };
  }
  // Where a chat that isn't running opens when it's opened as itself (its row's click with Click opens on the chat
  // itself, Find a Chat, a plan's chat): as Click opens says, Talpy Chat included (model.ts openChatsIn, opensInTalpyChat)
  reopenIn(): ReopenIn {
    return this.clickOpens();
  }
  sshUsage(): SshUsage {
    // ("all", each machine's own numbers: an older version's, once now)
    return this.values.get<string>("sshUsage", "once") === "none" ? "none" : "once";
  }
  recapCurrency(): string {
    const v = this.values.get<string>("recapCurrency", "EUR");
    return typeof v === "string" && /^[A-Z]{3}$/.test(v) ? v : "EUR";
  }
  recapRules(): boolean { return this.values.get<boolean>("recapRules", true) !== false; }
  recapHistory(): boolean { return this.values.get<boolean>("recapHistory", true) !== false; }
  // How long chats that aren't used are kept, and the days of "custom" (oldChats.ts); an older version's value there
  oldChats(): OldChatsChoice { return oldChatsChoice(this.values.get<string>("oldChats", "notSet")); }
  oldChatsOlder(): boolean { return ["claude", "talpyDen"].includes(this.values.get<string>("oldChats", "notSet")); }
  oldChatsDays(): number { return Math.round(this.num("oldChatsDays", 30, 1, 3649)); }
  notifyWaiting(): boolean { return this.values.get<boolean>("notifyWaiting", true); }
  notifyDone(): boolean { return this.values.get<boolean>("notifyDone", true); }
  notifyDoneMinSeconds(): number { return this.num("notifyDoneMinSeconds", 30, 0, 3600); }
  notifySound(): boolean { return this.values.get<boolean>("notifySound", true); }
  soundVolume(): number { return this.num("soundVolume", 70, 0, 100); }
  soundWaiting(): string { return this.values.get<string>("soundWaiting", "message-new-instant"); }
  soundDone(): string { return this.values.get<string>("soundDone", "outcome-success,complete"); }
  soundFailed(): string { return this.values.get<string>("soundFailed", "dialog-error"); }
  showUsageInStatusBar(): boolean { return this.values.get<boolean>("showUsageInStatusBar", true); }
  recentChats(): number { return this.num("recentChats", 5, 0, 20); }
  keepDoneHours(): number { return this.num("keepDoneHours", 24, 0, 168); }
  awayDigest(): boolean { return this.values.get<boolean>("awayDigest", true); }
  awayMinutes(): number { return this.num("awayMinutes", 5, 1, 240); }
  // The app's own (the Plasma widget's too): while you're away, chats that need you go to your phone through KDE
  // Connect, and (phoneFinished) those that finish a turn; to the phone of this id ("": every paired one that's reachable)
  phoneWhileAway(): boolean { return this.values.get<boolean>("phoneWhileAway", false) === true; }
  phoneFinished(): boolean { return this.values.get<boolean>("phoneFinished", false) === true; }
  phoneDevice(): string {
    const v = this.values.get<string>("phoneDevice", "");
    return typeof v === "string" ? v.trim() : "";
  }
  // The app's global shortcut: it goes to the chat that needs you (else, or off, it shows the dashboard), in Talpy Chat
  // or in the chat's own window; its key (Electron's accelerator words; "": none, no key taken)
  shortcutGoesToChat(): boolean { return this.values.get<boolean>("shortcutGoesToChat", true) !== false; }
  shortcutTalpyChat(): boolean { return this.values.get<boolean>("shortcutTalpyChat", false) === true; }
  shortcutKey(): string {
    const v = this.values.get<string>("shortcutKey", SHORTCUT_KEY);
    return typeof v === "string" ? v.trim() : SHORTCUT_KEY;
  }
  python(): string { return expandHome(this.values.get<string>("pythonPath", "python3")?.trim() || "python3"); }
  usageCap(): number { return this.num("usageCap", 0, 0, 100); }
  usageRefreshMinutes(): number { return this.num("usageRefreshMinutes", 5, 0, 60); }
  newChatModel(): string { return (this.values.get<string>("newChatModel", "opus") ?? "").trim(); }
  newChatEffort(): string { return (this.values.get<string>("newChatEffort", "xhigh") ?? "").trim(); }
  newChatMode(): string { return (this.values.get<string>("newChatMode", "") ?? "").trim(); }

  // Which font the conversation is in (talpyDen.chatFont): the terminal's (also for a value it doesn't take), the
  // editor's or the interface's
  chatFontSource(): "terminal" | "editor" | "ui" {
    const which = this.values.get<string>("chatFont", "terminal");
    return which === "editor" || which === "ui" ? which : "terminal";
  }

  // The conversation's font (talpyDen.chatFont), as a CSS font-family: the terminal's, as Claude's terminal
  // shows a chat (terminal.integrated.fontFamily, which falls back to the editor's), the editor's, or the interface's
  // (talpyDen.app.uiFontFamily: the desktop's in the app; VS Code has none, "": the host's own); Talpy Chat's and the
  // doc tab's. In the app, the terminal's and the interface's are the desktop's (platform/linux/fonts.ts)
  chatFont(): string {
    const which = this.chatFontSource();
    if (which === "ui") {
      const ui = this.values.other<unknown>("talpyDen.app", "uiFontFamily", "");
      return typeof ui === "string" ? ui : "";
    }
    const editor = this.values.other<string>("editor", "fontFamily", "") || "var(--vscode-editor-font-family, monospace)";
    const terminal = which === "editor" ? "" : this.values.other<string>("terminal.integrated", "fontFamily", "") || "";
    return terminal || editor;
  }

  // claude's options for the model, effort and permission mode new chats start with (New Chat… picks them)
  chatOptionArgs(): string[] {
    return chatOptionArgsOf({ model: this.newChatModel(), effort: this.newChatEffort(), mode: this.newChatMode() });
  }

  // How lively Talpy is: Talpy level where it's set anywhere (a value it doesn't take: playful, its default), else what
  // Playful Talpy said before there were levels (off: quiet, on: playful)
  talpyLevel(): TalpyLevel {
    const set = this.values.inspect("talpyLevel");
    if (set && (set.global !== undefined || set.workspace !== undefined || set.workspaceFolder !== undefined)) {
      const level = this.values.get<unknown>("talpyLevel", "playful");
      return TALPY_LEVELS.includes(level as TalpyLevel) ? (level as TalpyLevel) : "playful";
    }
    return this.values.get<unknown>("playfulTalpy", true) === false ? "quiet" : "playful";
  }

  // (written where it's set: a workspace's own value would win over the user's)
  async setTalpyLevel(level: TalpyLevel): Promise<void> {
    await this.values.update("talpyLevel", level, this.whereSet("talpyLevel"));
  }

  // Where a setting's value comes from: its folder's, its workspace's, else the user's
  private whereSet(key: string): SettingScope {
    const set = this.values.inspect(key);
    return set?.workspaceFolder !== undefined ? "workspaceFolder" : set?.workspace !== undefined ? "workspace" : "global";
  }

  // How times read: 24h, its default, or 12h (a value it doesn't take: 24h)
  clock(): Clock {
    return this.values.get<unknown>("clock", "24h") === "12h" ? "12h" : "24h";
  }

  viewSettings(): ViewSettings {
    return {
      showPet: this.values.get<boolean>("showPet", true),
      clock: this.clock(),
      talpyLevel: this.talpyLevel(),
      chatPets: this.num("chatPets", 5, 0, 8),
      recentChats: this.recentChats(),
      reopenIn: this.reopenIn(),
      clickOpens: this.clickOpens(),
      recapCurrency: this.recapCurrency(),
      recapRules: this.recapRules(),
      clickOpensPane: this.clickOpensPane(),
      ...(this.host.environment.client === "app" ? { chatOpensIn: this.chatOpensIn() } : {}),
      showContainers: this.showContainers(),
      zoom: zoomOf(this.values.get<unknown>("zoom", undefined)),
    };
  }

  // Config dirs beyond ~/.claude and ~/.claude-* (which the backend finds by
  // itself): the one Claude Code itself would use here ($CLAUDE_CONFIG_DIR, in
  // the window's environment), and any the user added (~ is the window's home).
  extraConfigDirs(): string[] {
    const env = this.host.environment.variables;
    const home = homeOf(env);
    const dirs = (this.values.get<string[]>("extraConfigDirs", []) ?? []).map((d) => expandHome(String(d).trim(), home)).filter(Boolean);
    const own = env.CLAUDE_CONFIG_DIR;
    if (own) dirs.unshift(expandHome(own, home));
    return [...new Set(dirs)];
  }

  configDirArgs(): string[] {
    return this.extraConfigDirs().flatMap((d) => ["--config-dir", d]);
  }

  // Arguments of every status run, here and on hosts: a page more recent chats
  // than show (so the next page is there at once), and of the plans only the
  // starred ones, of the memories only the accounts' CLAUDE.md (the rest is in
  // the Projects tab); never the accounts' token totals and last days (the
  // Recap tab has them: the Plasma widget's and GNOME's own runs still ask)
  statusArgs(): string[] {
    const recent = this.recentChats();
    const args = ["--done-hours", String(this.keepDoneHours()), "--recent", String(recent > 0 ? 2 * recent : 0), "--plans", "0", "--memories", "0", "--no-tokens"];
    // (an account's plan usage this old is fetched while one of its chats works)
    args.push("--usage-refresh", String(this.usageRefreshMinutes()));
    return args;
  }

  // (an "application" setting: only your user settings hold it)
  async setSshHosts(hosts: string[]): Promise<void> {
    await this.values.update("sshHosts", hosts, "global");
  }

  // (as sshHosts: one choice for every window, your user settings'; shown again: the key taken away, its default)
  async setHideThisComputer(hide: boolean): Promise<void> {
    if (hide === this.hideThisComputer()) return;
    await this.values.update("hideThisComputer", hide ? true : undefined, "global");
  }

}

// One Settings for each host (whoever hosts the core: VS Code's activate, a test's setup)
const ofHost = new WeakMap<HostServices, Settings>();
export function settingsOf(host: HostServices): Settings {
  let s = ofHost.get(host);
  if (!s) ofHost.set(host, (s = new Settings(host)));
  return s;
}

// Talpy Den's cache folder, as the window's environment (HostServices.environment.variables) places it
export function cacheDir(env: Readonly<NodeJS.ProcessEnv>): string {
  return path.join(xdgDir(env, "XDG_CACHE_HOME", ".cache"), "talpy-den");
}

// The state folder of Talpy Den's backend, beside that cache folder as talpy_den.py's state_dir places it:
// $XDG_STATE_HOME/talpy-den, else ~/.local/state/talpy-den for ~/.cache/talpy-den, and state/talpy-den in the folder of
// any other cache
export function stateDir(env: Readonly<NodeJS.ProcessEnv>): string {
  const caches = path.dirname(cacheDir(env)), set = env.XDG_STATE_HOME;
  const states = set && path.isAbsolute(set) ? set
    : path.basename(caches) === ".cache" ? path.join(path.dirname(caches), ".local", "state") : path.join(caches, "state");
  return path.join(states, "talpy-den");
}

// Your Downloads folder, where a save dialog starts (a picture's Save As): XDG_DOWNLOAD_DIR in user-dirs.dirs (in
// $XDG_CONFIG_HOME), as the desktop's file dialogs and browsers take it; else ~/Downloads when it's there; else the
// home folder
export async function downloadsDir(env: Readonly<NodeJS.ProcessEnv>): Promise<string> {
  const home = homeOf(env);
  const dirs = await fs.promises.readFile(path.join(xdgDir(env, "XDG_CONFIG_HOME", ".config"), "user-dirs.dirs"), "utf8").catch(() => "");
  const set = /^XDG_DOWNLOAD_DIR="([^"]*)"\s*$/m.exec(dirs)?.[1].replace(/^\$HOME(?=\/|$)/, home);
  // (the spec: an absolute path or $HOME/…; set to the home folder itself, downloads are turned off: the home folder)
  if (set && path.isAbsolute(set) && path.resolve(set) !== path.resolve(home)) return path.resolve(set);
  const usual = path.join(home, "Downloads");
  return (await fs.promises.stat(usual).catch(() => null))?.isDirectory() ? usual : home;
}
