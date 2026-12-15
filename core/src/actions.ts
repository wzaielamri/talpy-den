// What clicks do: open a chat, stop or remove one, share it, start a new one,
// pick SSH hosts. Opening happens in VS Code's terminal by default (on the
// machine the chat is on); talpyDen.openIn = "system" keeps the widget's
// way (jump.py / remote.py: your desktop's terminal app; window raising on
// KDE, and on GNOME with the widget's GNOME Shell extension). What it shows
// and asks goes through the host (HostServices) and its ports: terminals,
// the editor's own UI (VS Code: its changes view, Talpy Den's doc tab, the
// plan review, Claude Code's panel) and Talpy Chat's panes.

import { AsyncLocalStorage } from "node:async_hooks";
import * as fs from "node:fs";
import * as os from "node:os";
import type { AccountSwitch } from "./accountSwitch";
import { agentRunArgs, agentRunsRoot, isAgentRunFile } from "./agentRun";
import { isAcp, registryIdOf, type AcpAgentId, type AgentId } from "./agents";
import type { AuthAction, SignInLink } from "./agents/acp/auth";
import type { AcpHost } from "./agents/acp/host";
import type { Machine } from "./agents/acp/machine";
import type { AgentOffer, AgentSearch, AgentState } from "./agents/acp/offers";
import { helperEnv, type Answer, type Backend, type FindAnswer } from "./agents/claudeCode/backend";
import { filedUnder } from "./agents/claudeCode/claudePanel";
import { allShown, foundLines, showAll, wordsToFind } from "./agents/claudeCode/found";
import { wordsFor } from "./clientWords";
import type { Dashboard } from "./dashboard";
import { type Disposable, Emitter } from "./events";
import type { HostServices, PickButton, PickItem, QuickPick, WindowFolder } from "./host";
import { chatRef, noLinks } from "./notify";
import { canRaiseWindows, isGnome } from "./platform/linux/desktop";
import type { ChatPanesPort, EditorPort, TerminalHandle, TerminalPort } from "./ports";
import { cacheDir, chatOptionArgsOf, type ChatStartOptions, type Settings, settingsOf } from "./settings";
import {
  ago,
  allGroups,
  clockText,
  duration,
  laterAt,
  laterDays,
  limitReset,
  canEndChat,
  canMoveToClaudeCode,
  canShare,
  chatRefOf,
  claudeCodeHere,
  claudeCommandHint,
  claudeGroups,
  cliInstalled,
  containerOf,
  containerPlaces,
  defaultGroup,
  groupLabel,
  handoverTarget,
  hostLabel,
  hostWhere,
  hasTurn,
  HIDDEN_NOUNS,
  hiddenCount,
  type HiddenKind,
  keptChat,
  machineStatus,
  markIdOf,
  MODE_PICKS,
  modeSwitch,
  modeText,
  nextChatIndex,
  opensInTalpyChat,
  reopensInClaudeCode,
  shareAccounts,
  shellQuote,
  showControls,
  talpyChatHere,
  talpyChatOff,
  talpyPlace,
  wordList,
} from "./shared/model";
import {
  answerOf, claudeAgent, folderPath, NEW_CHAT_PLACES, SIGN_IN_FIRST, type NewChatAccount, type NewChatAgent, type NewChatAnswer, type NewChatFolder, type NewChatForm,
  type NewChatPlace, type NewChatPlaceOffer,
} from "./shared/newChat";
import { effortWords, NEW_CHAT_EFFORTS, remoteControlPage, ULTRACODE, ULTRACODE_DETAIL, type ChatFind } from "./shared/pane";
import type { ChatColor, ChatRef, FoundChat, FoundMemory, FoundPlan, FoundProject, Group, MoveAnswer, PlanItem, Project, Session } from "./shared/types";
import { asPaste, attachClients, localAncestors, type Place, terminalLine } from "./terminal";

const CHAT_LINK = "vscode://anthropic.claude-code/open?session=";
// (Find a Chat: the pause after a key before it searches; a key typed within it searches once, for all of it)
export const FIND_PAUSE_MS = 150;
const NO_ACCOUNT = "No Claude Code account found yet: run `claude` once in a terminal.";
const AGENTS_GONE = "Coding agents aren't available here.";
const TALPY_CHAT_ONLY = "This chat opens only in Talpy Chat, which isn't available in this window.";
// (where the app's New chat dialog opened its last chat: it opens there again)
const NEW_CHAT_PLACE = "talpyDen.newChat.place";

// New Chat…'s choice: a quick pick's item, or the dialog's answer as one (Actions.dialogPick). start: where it starts
// (task: asks one first; options: the model, effort and mode first); folder: where; choose: a folder picked next in
// the folder dialog, typed next, or one whose trust is checked first
type NewChatItem = PickItem & {
  start?: "talpy" | "terminal" | "background" | "queue" | "schedule" | "panel" | "task" | "options"; folder?: Project; choose?: "dialog" | "type" | "check";
};

// What New Chat… offers on an account (Actions.newChatOffer): whether a chat can start there (blocked) and without a
// task (needsTask), its claude command (cli) and Claude Code chat tab (panel), its home folder's chat command (home)
// and the plain chat command in it (chat), its folders and those of them the window has open (open) or whose trust
// isn't known (unknown), how a folder is listed (label), whether its trust is checked when it's picked (check) and
// whether Claude may trust it (canTrust), whether its folders can be browsed here (canBrowse), and whether its chats
// can open in Talpy Chat (talpy; talpyOff: why not)
interface NewChatOffer {
  group: Group; host: string | undefined; cli: boolean; panel: (PickItem & { panel?: true })[]; blocked: string; needsTask: string;
  home: string; chat: string | null; folders: Project[]; open: string[]; unknown: Set<string>;
  label: (f: Project) => string; check: (f: Project) => { choose?: "check" }; canTrust: (f: Project) => boolean; canBrowse: boolean;
  talpy: boolean; talpyOff: { title: string; why: string } | null;
}

// New Chat…'s other coding agents (agents/acp/offers.ts), loaded the first time New Chat… looks for them; loaded: it
// is already (nothing more to load for a look at what's found)
let offers: typeof import("./agents/acp/offers") | undefined;
const offersCode = () => (offers ??= require("./agents/acp/offers") as typeof import("./agents/acp/offers"));
const agentsLoaded = () => offers !== undefined;

// A pick list's items set again as things change, the cursor kept on the item it was on (same: the same item, a new
// object); busy: more to come
function livePick<T extends PickItem>(qp: QuickPick<T>, items: T[], same: (a: T, b: T) => boolean, busy: boolean): void {
  const was = qp.activeItems[0];
  qp.items = items;
  const on = was ? items.find((i) => same(i, was)) : undefined;
  if (on) qp.activeItems = [on];
  qp.busy = busy;
}

// The agent of an agent's group (its id: "acp:gemini@lab", the agent and its machine), else null (a Claude account's)
function groupAgent(groupId: string | undefined): AcpAgentId | null {
  const at = groupId?.indexOf("@") ?? -1;
  const agent = at > 0 ? (groupId!.slice(0, at) as AgentId) : null;
  return isAcp(agent) ? agent : null;
}

// An offer's folders as the New chat dialog lists them: each once, the home folder apart (its Home)
function listedFolders(o: NewChatOffer): Project[] {
  const seen = new Set<string>();
  return o.folders.filter((f) => f.short !== "~" && !seen.has(f.path) && (seen.add(f.path), true));
}

// The models, reasoning efforts and permission modes a new chat can start
// with (claude --model, --effort, --permission-mode; "": Claude's own default). The efforts are
// Talpy Chat's ⚙ line's: Ultracode after Max (claude --effort ultracode), its detail saying what it is
const MODELS: [string, string][] = [["opus", "Opus"], ["sonnet", "Sonnet"], ["fable", "Fable"], ["haiku", "Haiku"], ["", "Claude's default model"]];
const EFFORTS = NEW_CHAT_EFFORTS;
const effortDetail = (value: string) => (value === ULTRACODE ? { detail: ULTRACODE_DETAIL } : {});
const MODES: [string, string, string][] = [
  ["default", "Manual", "asks you before it edits files or runs commands"],
  ["acceptEdits", "Accept edits", "edits files without asking; other actions still ask you"],
  ["plan", "Plan mode", "looks around and writes a plan, changes nothing until you approve it"],
  ["auto", "Auto mode", "goes ahead with what it judges safe, asks you about the rest"],
  ["dontAsk", "Don't ask", "what isn't allowed already is refused, without asking you"],
  ["bypassPermissions", "Bypass permissions", "runs everything without asking"],
  ["", "Claude's default mode", "the one your Claude settings start chats in"],
];

// "Opus · Extra high effort · Auto mode" (or "Opus · Ultracode · Auto mode"): what new chats start with
export function chatOptionsText(model: string, effort: string, mode = ""): string {
  const m = MODELS.find(([v]) => v === model)?.[1] ?? model;
  const e = EFFORTS.find(([v]) => v === effort)?.[1] ?? effort;
  const p = MODES.find(([v]) => v === mode)?.[1] ?? mode;
  return `${m} · ${effortWords(effort, e)} · ${p}`;
}

// The plain chat command inside "cd FOLDER 2>/dev/null; COMMAND" (how the
// backend's in_folder() writes a command for a folder)
export function chatCommandOf(command: string): string | null {
  const sep = " 2>/dev/null; ";
  const i = command.indexOf(sep);
  return command.startsWith("cd ") && i > 0 ? command.slice(i + sep.length) : null;
}

export function inFolder(folder: string, command: string): string {
  return folder.startsWith("/") ? `cd ${shellQuote(folder)} 2>/dev/null; ${command}` : command;
}

// A folder as its machine's home folder names it: ~/repos/x
export function tildeFolder(folder: string, home: string | null): string {
  return home && (folder === home || folder.startsWith(home + "/")) ? "~" + folder.slice(home.length) : folder;
}

// "cd /home/someone 2>/dev/null; …" → "/home/someone"
export function folderOf(command: string): string | null {
  const m = /^cd ('(?:[^']|'"'"')*'|\S+) 2>\/dev\/null; /.exec(command);
  if (!m) return null;
  const word = m[1];
  return word.startsWith("'") ? word.slice(1, -1).replace(/'"'"'/g, "'") : word;
}

// A folder typed for an SSH host: its full path, or one in its home folder
// ("~/project", home: the host's); null for any other, which the chat's
// command (inFolder, the backend's in_folder) would leave for the home folder
export function typedFolder(typed: string, home: string | null): string | null {
  const t = typed.trim();
  if (t.startsWith("/")) return t;
  if (home && (t === "~" || t.startsWith("~/"))) return home.replace(/\/+$/, "") + t.slice(1);
  return null;
}

// The folders this window has open on that machine, with each one's path there: this computer's (no host) in a
// window of its own, a host's or a container's in a Remote-SSH or Dev Containers window on it (currentHost);
// also the empty Talpy Chat view's "New chat in <folder>" (chatPane.ts)
export function windowFolders(open: readonly WindowFolder[], host: string | undefined, currentHost: string | undefined): WindowFolder[] {
  if (!host) return open.filter((f) => !f.remote);
  return host === currentHost ? open.filter((f) => f.remote) : [];
}

const AGAIN_MS = 30000; // pressing the shortcut again this soon goes on to the next chat

// Why a chat in another window can't be brought up: on GNOME, the extension
// that would do it isn't running (canRaiseWindows); env: the window's environment
function noRaiserHint(env: Readonly<NodeJS.ProcessEnv>): string {
  return isGnome(env) ? " Bringing it up on GNOME needs the Talpy Den GNOME Shell extension, and it isn't running." : "";
}

// What came of an action a page asked for and waits on (a chat menu's switch): ok, or why not (the error line's words;
// "" where nothing was tried, as in demo mode)
export interface ActResult { ok: boolean; message: string }
const DONE: ActResult = { ok: true, message: "" };
const NOT_DONE: ActResult = { ok: false, message: "" };

// An act a chat pane's header asked for (its chat menu: chatPanes.ts runs it inside paneAsked.run): its failure is said
// under that pane's box, so not in a message box too while the dashboard is out of sight (fail)
export const paneAsked = new AsyncLocalStorage<boolean>();

export class Actions {
  private lastNext: { id: string; at: number } | null = null;
  private visited = new Set<string>(); // chats the shortcut went to in this round
  private readonly settings: Settings; // (this window's)

  constructor(
    private host: HostServices,
    private terminals: TerminalPort,
    private editor: EditorPort,
    private backend: Backend,
    private dash: Dashboard,
    private account: AccountSwitch,
  ) {
    this.settings = settingsOf(host);
  }

  panes?: ChatPanesPort; // Talpy Chat's tabs (set once they're there)
  // The coding agents' host (SessionOptions.agents), made at its first call: here only a sign-in, or a chat with an
  // agent as it starts, calls it; agentsIfMade: the same host once it's made, never making it (what New Chat… reads)
  agents?: () => AcpHost | undefined;
  agentsIfMade?: () => AcpHost | undefined;
  // Where an agent's command is looked for here: this process's environment, VS Code's own variables left out, as the
  // agents' host runs them in (a test's own)
  agentEnv?: Readonly<NodeJS.ProcessEnv>;

  // The app's window: no terminal or Claude Code panel of its own, and no window connected to an SSH host; what
  // VS Code shows there it hands to the desktop's apps and to VS Code, as Plasma does
  private get app(): boolean {
    return this.host.environment.client === "app";
  }

  // A file of an SSH host, to change, in VS Code connected to the host (the app's way, as Plasma's: jump.py
  // --remote-edit), its failure said as failure's
  private async remoteEdit(host: string, file: string, failure: string): Promise<void> {
    this.report(await this.backend.action("jump.py", ["--remote-edit", host, file]), failure);
  }

  private place(host?: string): Place {
    if (!host) return { kind: "local" };
    return host === this.dash.currentHost ? { kind: "windowHost" } : { kind: "ssh", host };
  }

  // A chat's terminal on host (TerminalPort.run's chatOn): the host, and when its last check that answered started
  private chatOn(host: string | undefined): { chatOn?: string; chatOnCheckedAt?: number } {
    return { chatOn: host, chatOnCheckedAt: host ? this.dash.hostCheckedAt(host) : undefined };
  }

  private fail(message: string): void {
    this.failSaying(message, message);
  }

  // fail's, logging logged instead of message (one that may hold an agent's words: its account's name, its email)
  private failSaying(message: string, logged: string): void {
    this.host.log.warn(logged);
    this.dash.setActionError(message);
    if (!this.dash.isVisible() && !paneAsked.getStore()) void this.host.message("error", noLinks(message));
  }

  private report(answer: Answer, failurePrefix: string): boolean {
    if (!answer.ok) this.fail(`${failurePrefix}: ${answer.message}`);
    return answer.ok;
  }

  // report's, for the page that asked (a chat menu's switch flips back when its action failed): ok, or the failure
  // as the error line says it
  private outcome(answer: Answer, failurePrefix: string): ActResult {
    return this.report(answer, failurePrefix) ? DONE : { ok: false, message: `${failurePrefix}: ${answer.message}` };
  }

  // command in a terminal of the host's (TerminalPort.run); one that didn't open is said as any action that failed
  // is (the app's: no terminal app on the desktop, in jump.py's words; a window across the connection: it's gone).
  // A run of a key already on its way is that one (a double click: the host gives the first one's terminal, and a
  // failure is said once). Whether it opened
  private opening = new Map<string, Promise<boolean>>();
  private inTerminal(key: string, name: string, command: string, place: Place,
                     opts?: { private?: boolean; chatOn?: string; chatOnCheckedAt?: number }): Promise<boolean> {
    const already = this.opening.get(key);
    if (already) return already;
    const opened = this.terminals.run(key, name, command, place, opts).then(
      () => true,
      (e: unknown) => {
        this.fail(`Couldn't open a terminal: ${e instanceof Error ? e.message : String(e)}`);
        return false;
      },
    ).finally(() => this.opening.delete(key));
    this.opening.set(key, opened);
    return opened;
  }

  private unsentTask = ""; // New Chat…'s task until the chat starts with it

  // (also for what the view's tabs do with a chat: its tab, an answer, a queued task)
  demoOnly(): boolean {
    if (!this.dash.demo) return false;
    void this.host.message("info", "Demo mode: these chats are made up. Run “Talpy Den: Toggle Demo Data” to go back.");
    return true;
  }

  // ---------------------------------------------------------------- open

  // Another coding agent's chat (its rows' profileDir: the agent's id): in Talpy Chat alone, never Claude's ways (find:
  // its find bar open on those words); a window without Talpy Chat says why nothing opens
  private openAgentChat(chat: ChatRef, find?: ChatFind): void {
    if (!this.panes) return void this.host.message("info", TALPY_CHAT_ONLY);
    this.dash.opened(chat); // (looked at: off the focus view's Finished lines, once it opens)
    if (find) this.panes.openAt(chat, find);
    else this.panes.open(chat, "chat");
  }

  // direct: its own window all the same (Talpy Chat's Open in a terminal: a background chat's terminal, claude attach; a
  // chat that isn't running reopens as Click opens says, but not in Talpy Chat); terminal: one that isn't running reopens
  // in a terminal, not in a Claude Code panel (Open in ▸ Terminal), unless the machine has no claude command; find: in
  // Talpy Chat, its find bar open on those words (a chat Find a Chat found)
  async open(chat: ChatRef, direct = false, terminal = false, find?: ChatFind): Promise<void> {
    if (this.demoOnly()) return;
    if (isAcp(chat.profileDir as AgentId)) return this.openAgentChat(chat, find);
    this.dash.opened(chat); // (looked at: off the focus view's Finished lines)
    // A chat no Claude has open: where Click opens says (from its row, its tab, the search alike); with Talpy Chat, also
    // a background chat no terminal shows (it has no window of its own)
    if (!direct && this.panes && this.opensInTalpyChat(chat)) return find ? this.panes.openAt(chat, find) : this.panes.open(chat, "chat");
    if (chat.kind === "chat" && !chat.pid && reopensInClaudeCode(terminal ? "terminal" : this.settings.reopenIn(), this.cliOn(chat.host), this.claudeCodeFor(chat)))
      return this.openInClaudeCode(chat);
    if (this.settings.openIn() === "system") return this.openSystem(chat);
    const host = chat.host;
    const onWindowHost = !!host && host === this.dash.currentHost;
    // Already running in one of this window's terminals: show that one
    if (chat.pid) {
      const ancestors = host ? (onWindowHost ? await this.remoteAncestors(host, chat.pid) : new Set<number>()) : localAncestors(chat.pid);
      const t = await this.terminals.find(ancestors, onWindowHost);
      if (t) {
        t.show();
        return;
      }
    }
    // A chat in the Claude Code extension: its link reveals it
    if (chat.entrypoint === "claude-vscode" && chat.pid !== null) {
      const thisWindow = host ? onWindowHost : !this.host.environment.remoteName;
      if (!thisWindow && (await canRaiseWindows(this.host.environment.variables))) return this.openSystem(chat); // raises the window it's in
      await this.host.openExternal(CHAT_LINK + encodeURIComponent(chat.sessionId));
      return;
    }
    // A background job a terminal shows already (`claude attach`): that one,
    // not a second client
    if (chat.jobId && !host) {
      const clients = attachClients(chat.jobId);
      for (const pid of clients) {
        const t = await this.terminals.find(localAncestors(pid), false);
        if (t) {
          t.show();
          return;
        }
      }
      if (clients.length) {
        if (await canRaiseWindows(this.host.environment.variables)) return this.openSystem(chat); // jump.py brings up the terminal it's in
        return this.fail(`${chat.name} is open in a terminal outside ${wordsFor(this.host).window}.${noRaiserHint(this.host.environment.variables)}`);
      }
    }
    // A command opens it: a background job attaches, a finished chat resumes
    if (chat.openCommand) {
      await this.inTerminal(`${host ?? ""}|${chat.key}`, chat.name, chat.openCommand, this.place(host), this.chatOn(host));
      return;
    }
    // Not running, and no command for it (a chat the Recap names, an older
    // status): this computer's reopens in VS Code's terminal too, with the
    // command jump.py has for it (claude --resume, in its folder); an SSH
    // host's can't from here
    if (!chat.pid && !chat.jobId) {
      if (host) return this.fail(`${chat.name} isn't running ${hostWhere(host)}, and there's no command here to reopen it: find it with Find a Chat.`);
      const profile = chat.profileDir ? ["--profile", chat.profileDir] : [];
      const answer = await this.backend.action("jump.py", ["--resume", chat.chatId || chat.sessionId, ...profile, "--print-command", ...this.settings.configDirArgs()]);
      if (!answer.ok || !answer.command) return this.fail(`Couldn't reopen ${chat.name}: ${answer.message || "no command for it"}`);
      await this.inTerminal(`|${chat.key}`, chat.name, answer.command, this.place(host));
      return;
    }
    // It runs in a terminal outside VS Code (or in another VS Code window)
    if (await canRaiseWindows(this.host.environment.variables)) return this.openSystem(chat);
    const where = host && chat.vscodeTerminal ? `a terminal of a VS Code window connected to ${hostLabel(host)}`
      : `a terminal outside ${wordsFor(this.host).window}${host ? ` ${hostWhere(host)}` : ""}`;
    this.fail(`${chat.name} runs in ${where}.${noRaiserHint(this.host.environment.variables)}`);
  }

  // The widget's way: jump.py raises the terminal tab or window it runs in
  private async openSystem(chat: ChatRef, allowVscode = false): Promise<void> {
    const host = chat.host;
    let answer: Answer;
    if (!host) {
      const profile = chat.profileDir ? ["--profile", chat.profileDir] : [];
      answer = await this.backend.action("jump.py", [chat.sessionId, ...profile, ...this.settings.configDirArgs()]);
    } else if (chat.openCommand) {
      answer = await this.backend.action("remote.py", ["--open", host, chat.openCommand]);
    } else if (chat.entrypoint === "claude-vscode") {
      answer = await this.backend.action("jump.py", ["--remote-vscode", host, chat.sessionId, ...(chat.cwd ? ["--cwd", chat.cwd] : []),
        ...(allowVscode ? ["--allow-vscode"] : [])]);
      // a host's or container's with no VS Code window connected to it: asked
      // once first (its VS Code server can read your clipboard and open links
      // here; Dev Containers shares your SSH agent and Git credentials with a container)
      if (answer.ask === "vscode") {
        const open = "Open in VS Code";
        const terminal = "Open in a terminal instead";
        const choice = await this.host.message("warning", answer.message, { modal: true }, open, terminal);
        if (choice === open) return this.openSystem(chat, true);
        if (choice === terminal) {
          if (!chat.terminalCommand) return this.fail(`This chat runs in a terminal on ${hostLabel(host)}; Talpy Den can't bring it here.`);
          await this.inTerminal(`${host}|${chat.key}`, chat.name, chat.terminalCommand, this.place(host), this.chatOn(host));
        }
        return;
      }
    } else {
      // in a VS Code terminal there: the window connected to the host shows it
      const vscode = chat.vscodeTerminal ? ["--vscode-terminal", String(Math.trunc(chat.vscodeTerminal)), ...(chat.cwd ? ["--cwd", chat.cwd] : [])] : [];
      answer = await this.backend.action("jump.py", ["--remote-terminal", host, "--name", chat.name || "", ...vscode]);
    }
    // jump.py's "is the Talpy Den extension enabled?" means GNOME's, not this one
    if (!answer.ok && isGnome(this.host.environment.variables)) answer.message = answer.message.replace("Talpy Den extension", "Talpy Den GNOME Shell extension");
    this.report(answer, "Couldn't open the chat");
  }

  // A recent chat, reopened in a Claude Code panel (Click opens, or its menu's
  // Open in ▸ Claude Code Panel). This window does it when it has the chat's folder open, on the
  // chat's machine and account; else VS Code opens that folder (the window
  // that has it, or a new one; a host's through Remote-SSH) and the chat
  // there (jump.py, which also refuses an account Claude Code isn't on). The
  // app has no panel: always VS Code's, as Plasma's openChatsIn "vscode".
  async openInClaudeCode(chat: ChatRef): Promise<void> {
    if (this.demoOnly()) return;
    if (isAcp(chat.profileDir as AgentId)) return this.openAgentChat(chat); // (not Claude's: no panel of Claude Code's)
    const id = chat.chatId || chat.sessionId;
    const host = chat.host;
    const here = host ? true : chat.profileDir === this.editor.localPanelProfileKey();
    if (!this.app && here && chat.cwd && this.windowHasChat(chat.cwd, id, host)) {
      await this.host.openExternal(CHAT_LINK + encodeURIComponent(id));
      return;
    }
    const answer = host
      ? await this.backend.action("jump.py", ["--remote-resume-vscode", host, id, ...(chat.cwd ? ["--cwd", chat.cwd] : [])])
      : await this.backend.action("jump.py", ["--resume", id, "--profile", chat.profileDir, "--vscode", ...this.settings.configDirArgs()]);
    this.report(answer, "Couldn't open the chat in Claude Code");
  }

  // Claude Code can open a chat: it's on the chat's account (an SSH host's:
  // in a window connected to the host)
  private claudeCodeFor(chat: ChatRef): boolean {
    const group = machineStatus(this.dash.state(), chat.host)?.groups.find((g) => (g.profileKeys ?? []).includes(chat.profileDir));
    return !!group && claudeCodeHere({ ...group, host: chat.host }, this.dash.claudeCodeInfo());
  }

  canMoveToClaudeCode(chat: ChatRef): boolean {
    return canMoveToClaudeCode(chat, this.claudeCodeFor(chat));
  }

  // A chat running in a terminal, moved to a Claude Code panel: Claude quits
  // there as when you stop it (its terminal stays open), then the chat
  // reopens in a Claude Code panel (openInClaudeCode). Asks first; a chat
  // that's working or waiting for you is stopped only once you say so, and
  // an idle one that got back to work since you asked isn't touched.
  async moveToClaudeCode(chat: ChatRef): Promise<void> {
    if (this.demoOnly()) return;
    if (!this.canMoveToClaudeCode(chat)) return this.fail(`${chat.name} can't move to a Claude Code panel from here.`);
    const busy = hasTurn(chat);
    const detail =
      chat.state === "working"
        ? "It's working right now, so it's stopped first: the current step is cut off and anything it was running stops. Then the chat reopens in a Claude Code panel, where you go on with it. Its terminal stays open."
        : chat.state === "waiting"
          ? "It's waiting for you, so it's stopped first, without your answer. Then the chat reopens in a Claude Code panel, where you go on with it. Its terminal stays open."
          : "Claude quits in its terminal (the terminal stays open) and the chat reopens in a Claude Code panel.";
    const go = busy ? "Stop and Move" : "Move";
    const choice = await this.host.message("warning", `Move “${chat.name}” to a Claude Code panel?`, { modal: true, detail }, go);
    if (choice !== go) return;
    const flags = [...(busy ? ["--busy"] : []), ...this.keptArgs(chat)];
    const answer = chat.host
      ? await this.backend.action("remote.py", ["--end", chat.host, chat.sessionId, ...(chat.profileDir ? [chat.profileDir] : []), ...flags])
      : await this.backend.action("jump.py", ["--stop", chat.sessionId, ...(chat.profileDir ? ["--profile", chat.profileDir] : []), ...flags, ...this.settings.configDirArgs()]);
    this.refresh(chat.host);
    if (!this.report(answer, "Couldn't stop it to move it")) return;
    await this.openInClaudeCode({ ...chat, pid: null, kind: "chat", state: "done" });
  }

  // This window is on the machine of a chat (here, or the host it's connected
  // to) and has its folder open: the chat's folder, one it's in (Claude's
  // `cd`s take a chat into subfolders), or here the one it started in
  private windowHasChat(folder: string, chatId: string, host?: string): boolean {
    const sameMachine = host ? host === this.dash.currentHost : !this.host.environment.remoteName;
    const want = folder.replace(/\/+$/, "");
    const configDir = host ? "" : this.editor.localPanelConfigDir();
    return (
      sameMachine &&
      this.host.workspaceFolders().some((f) => {
        const open = f.path.replace(/\/+$/, "");
        return want === open || want.startsWith(open + "/") || (!!configDir && filedUnder(configDir, open, chatId));
      })
    );
  }

  // The process ids from pid up to init on the host (to find its terminal here)
  private async remoteAncestors(host: string, pid: number): Promise<Set<number>> {
    const script = `p=${Math.trunc(pid)}; out=; while [ -n "$p" ] && [ "$p" -gt 1 ]; do out="$out $p"; p=$(ps -o ppid= -p "$p" | tr -d ' '); done; echo $out`;
    const answer = await this.backend.action("remote.py", ["--run", host, script], 20000);
    const out = new Set<number>();
    if (answer.ok) for (const w of answer.message.split(/\s+/)) if (/^\d+$/.test(w)) out.add(Number(w));
    return out;
  }

  // ---------------------------------------------------------------- stop / remove

  // A background session (`claude stop`), or a chat with a process of its
  // own. A working chat can be interrupted, as if Ctrl+C were pressed (what
  // the stop button of the Claude Code panel does: the turn and its subagents
  // stop, the chat stays), where that can be done: in a terminal of this
  // window (typed into it) or in tmux (the backend sends it to the pane; Esc
  // would leave background subagents running). Else, and when you choose to,
  // it's stopped: its claude quits as when its terminal closes; in a Claude
  // Code tab the tab shows it as interrupted and goes on with your next
  // message. The backend looks again first and leaves an idle chat that got
  // back to work alone.
  async stop(chat: ChatRef): Promise<void> {
    if (this.demoOnly()) return;
    const chatProcess = canEndChat(chat);
    const busy = chat.state !== "idle";
    const inTab = chat.entrypoint === "claude-vscode";
    let terminal: TerminalHandle | undefined;
    if (chatProcess && hasTurn(chat) && !inTab && chat.pid) {
      const onWindowHost = !!chat.host && chat.host === this.dash.currentHost;
      const ancestors = chat.host
        ? onWindowHost ? await this.remoteAncestors(chat.host, chat.pid) : new Set<number>()
        : localAncestors(chat.pid);
      terminal = await this.terminals.find(ancestors, onWindowHost);
    }
    // (a background chat at work: Esc through Claude's background service, as Talpy Chat's Stop, on the versions checked)
    const bgInterrupt = !chatProcess && hasTurn(chat) && !!chat.bgStop;
    const interruptible = !!terminal || (chatProcess && hasTurn(chat) && !inTab && !!chat.tmux) || bgInterrupt;
    const detail = bgInterrupt
      ? "Interrupt: like Esc in its terminal; the current step and its subagents stop, and the background chat stays and takes your next message.\n\nStop: its process ends; the conversation is kept, and `claude attach` resumes it."
      : !chatProcess
      ? "It's interrupted; its conversation is kept, and `claude attach` resumes it."
      : interruptible
        ? `Interrupt: like Ctrl+C in its ${terminal ? "terminal" : "tmux pane"}, or the stop button of a Claude Code panel; the current step and its subagents stop, and the chat stays open there.\n\nStop: Claude quits (the current step is cut off) and its terminal stays open; the chat is kept and shows under Recent chats.`
        : inTab
          ? chat.state === "working"
            ? "It's working right now: the current step is interrupted, as with the stop button in its tab, and anything it was running stops. The tab keeps the chat and goes on with your next message."
            : chat.state === "waiting"
              ? "It's waiting for you: what it asks is refused, as with the stop button in its tab. The tab keeps the chat and goes on with your next message."
              : "It's idle, so nothing is interrupted: its Claude process quits. The tab keeps the chat and goes on with your next message."
          : chat.state === "working"
            ? "It's working right now: the current step is cut off and anything it was running stops. Claude quits and its terminal stays open; the chat is kept and shows under Recent chats."
            : chat.state === "waiting"
              ? "It's waiting for you: Claude quits without your answer and its terminal stays open. The chat is kept and shows under Recent chats."
              : "It's idle, so nothing is interrupted: Claude quits and its terminal stays open. The chat is kept and shows under Recent chats.";
    // (one that keeps going: Stop leaves Keep going on, for the next limit, or turns it off too)
    const kept = keptChat(this.dash.state().status, chat.chatId || chat.sessionId, chat.host);
    const keepOff = "Stop and turn Keep going off";
    const choice = await this.host.message(
      "warning",
      interruptible ? `Interrupt or stop “${chat.name}”?` : `Stop “${chat.name}”?`,
      { modal: true, detail: kept ? `${detail}\n\nIt keeps going after usage limits. Stop alone leaves that on: it goes on again only after its next usage limit.` : detail },
      ...(interruptible ? ["Interrupt", "Stop"] : ["Stop"]),
      ...(kept ? [keepOff] : []),
    );
    if (choice === "Interrupt") {
      if (terminal) {
        terminal.sendText("\x03", false); // Ctrl+C, as if pressed in it (Claude's terminal is raw: a key, not a signal)
        await this.userStopped(chat);
        return;
      }
      const profile = chat.profileDir ? [chat.profileDir] : [];
      const answer = chat.host
        ? await this.backend.action("remote.py", ["--interrupt", chat.host, chat.sessionId, ...profile, ...this.keptArgs(chat)])
        : await this.backend.action("jump.py", ["--interrupt", chat.sessionId, ...(chat.profileDir ? ["--profile", chat.profileDir] : []), ...this.keptArgs(chat), ...this.settings.configDirArgs()]);
      this.report(answer, "Couldn't interrupt the chat");
      this.refresh(chat.host);
      return;
    }
    if (choice !== "Stop" && choice !== keepOff) return;
    let answer: Answer;
    // (Stop alone, of a chat that keeps going: you took over, it goes on after its next usage limit only, --kept)
    if (chat.host && chatProcess) {
      const off = choice === keepOff && kept ? ["--keep-off", kept.chat] : this.keptArgs(chat); // (once it's stopped)
      answer = await this.backend.action("remote.py", ["--end", chat.host, chat.sessionId, ...(chat.profileDir ? [chat.profileDir] : []), ...(busy ? ["--busy"] : []), ...off]);
    } else if (chat.host) {
      if (!chat.stopCommand) return this.fail(`${chat.name} can't be stopped from here.`);
      // (Stop alone: noted once the command ran there, remote.py --run --kept)
      answer = await this.backend.action("remote.py", ["--run", chat.host, chat.stopCommand, ...(choice === keepOff ? [] : this.keptArgs(chat))]);
      // (its stop command there can't take it: off at once)
      if (choice === keepOff && kept) await this.backend.action("jump.py", ["--keep-off", kept.chat, "--host", chat.host, ...this.settings.configDirArgs()]);
    } else {
      const profile = chat.profileDir ? ["--profile", chat.profileDir] : [];
      const off = choice === keepOff && kept ? ["--and-keep-off", kept.chat] : this.keptArgs(chat);
      answer = await this.backend.action("jump.py", ["--stop", chat.sessionId, ...profile, ...(busy ? ["--busy"] : []), ...off, ...this.settings.configDirArgs()]);
    }
    if (this.report(answer, "Couldn't stop the chat") && (choice === keepOff || /killed|ended/.test(answer.message))) this.dash.setActionInfo(answer.message);
    this.refresh(chat.host);
  }

  // (a chat that keeps going: it doesn't any more, and its queued go-on is cancelled; its row's session
  // may be another one it was resumed in: the chat that keeps going goes along, --kept)
  async dismiss(chat: ChatRef): Promise<void> {
    if (this.demoOnly()) return;
    // (another coding agent's chat: by its profile and id (markIdOf), kept on this computer with its other marks, as
    // the core lists its rows; never by its id alone, which would hide the Claude chat a claude-acp chat is)
    const answer = isAcp(chat.profileDir as AgentId)
      ? await this.backend.action("jump.py", ["--dismiss", markIdOf(chat), ...this.settings.configDirArgs()])
      : chat.host
      ? await this.backend.action("remote.py", ["--dismiss", chat.host, chat.sessionId, ...this.keptArgs(chat)])
      : await this.backend.action("jump.py", ["--dismiss", chat.sessionId, ...this.keptArgs(chat), ...this.settings.configDirArgs()]);
    this.report(answer, "Couldn't hide it");
    // (an agent's chat's Hide is in this computer's status, whatever its host: agentHidden)
    this.refresh(isAcp(chat.profileDir as AgentId) ? undefined : chat.host);
  }

  // Hide a plan (its key), a memory (its key) or a project (its folder) here:
  // nothing is deleted, Show Hidden … Again brings it back
  async hide(kind: "plans" | "memories" | "projects", id: string, host?: string): Promise<boolean> {
    if (this.demoOnly()) return false;
    const answer = host
      ? await this.backend.action("remote.py", ["--hide", host, kind, id])
      : await this.backend.action("jump.py", ["--hide", kind, id]);
    this.report(answer, "Couldn't hide it");
    this.refresh(host);
    return answer.ok;
  }

  // Show Hidden Chats/Plans/Memories/Projects Again: on this computer (not
  // while it's hidden) or an SSH host shown (asked when there are several
  // with some hidden; host given: that one)
  async showHidden(kind: HiddenKind, host?: string | null): Promise<void> {
    if (this.demoOnly()) return;
    const noun = HIDDEN_NOUNS[kind];
    if (host === undefined) {
      const state = this.dash.state();
      const items = [
        { label: "This computer", n: hiddenCount(state.thisComputerHidden ? null : state.status, kind), host: null as string | null },
        ...state.hosts.map((h) => ({ label: hostLabel(h.name), n: hiddenCount(h.result, kind), host: h.name as string | null })),
      ].filter((i) => i.n > 0).map((i) => ({ ...i, description: `${i.n} hidden` }));
      if (!items.length) {
        this.dash.setActionInfo(`No ${noun[0]} was hidden`);
        return;
      }
      const pick = items.length > 1 ? await this.host.pick(items, { placeHolder: `Show hidden ${noun[1]} again on…` }) : items[0];
      if (!pick) return;
      host = pick.host;
    }
    const answer = kind === "chats"
      ? host
        ? await this.backend.action("remote.py", ["--undismiss-all", host])
        : await this.backend.action("jump.py", ["--undismiss-all", ...this.settings.configDirArgs()])
      : host
        ? await this.backend.action("remote.py", ["--show-hidden", host, kind])
        : await this.backend.action("jump.py", ["--show-hidden", kind]);
    if (this.report(answer, "Couldn't show them again")) this.dash.setActionInfo(answer.message || "Shown again");
    this.refresh(host ?? undefined);
  }

  // An SSH host's eye button: the kinds it has hidden
  async showHiddenOn(host: string): Promise<void> {
    if (this.demoOnly()) return;
    const result = this.dash.state().hosts.find((h) => h.name === host)?.result;
    const items = (Object.keys(HIDDEN_NOUNS) as HiddenKind[]).map((kind) => ({ kind, n: hiddenCount(result, kind) }))
      .filter((i) => i.n > 0).map((i) => ({ hidden: i.kind, label: `Show Hidden ${HIDDEN_NOUNS[i.kind][2]} Again (${i.n})` }));
    if (!items.length) return this.dash.setActionInfo(`Nothing ${hostWhere(host)} is hidden`);
    const pick = items.length > 1 ? await this.host.pick(items, { placeHolder: `Show hidden ones again ${hostWhere(host)}` }) : items[0];
    if (pick) await this.showHidden(pick.hidden, host);
  }

  // Delete a chat, a plan or a memory to the Trash (an SSH host's to that
  // host's). The view asks first, on its line: describeDelete says what goes
  // and on which accounts (the backend's --describe), or why it can't
  private deleteRun(kind: "chat" | "plan" | "memory", id: string, profileDir: string, host: string | undefined, describe: boolean): Promise<Answer> {
    return this.backend.action(host ? "remote.py" : "jump.py", [
      ...(host ? [`--delete-${kind}`, host, id, ...(profileDir && kind !== "memory" ? [profileDir] : [])]
        : [`--delete-${kind}`, id, ...(profileDir && kind !== "memory" ? ["--profile", profileDir] : [])]),
      ...(describe ? ["--describe"] : []),
      ...(host ? [] : this.settings.configDirArgs()),
    ]);
  }

  // The question before Delete (ok), or why it can't be deleted (not ok)
  async describeDelete(kind: "chat" | "plan" | "memory", id: string, profileDir: string, host?: string): Promise<{ ok: boolean; question: string; message: string }> {
    if (this.dash.demo) return { ok: false, question: "", message: "Demo mode: these chats are made up. Run “Talpy Den: Toggle Demo Data” to go back." };
    const ask = await this.deleteRun(kind, id, profileDir, host, true);
    return ask.ok ? { ok: true, question: ask.question || ask.message || "Delete it? It goes to the Trash.", message: "" }
      : { ok: false, question: "", message: ask.message || "It can't be deleted." };
  }

  // (true: it's deleted)
  async delete(kind: "chat" | "plan" | "memory", id: string, profileDir: string, host?: string): Promise<boolean> {
    if (this.demoOnly()) return false;
    const answer = await this.deleteRun(kind, id, profileDir, host, false);
    const ok = this.report(answer, "Couldn't delete it");
    if (ok) this.dash.setActionInfo(answer.message || "Moved to the Trash");
    this.refresh(host);
    return ok;
  }

  // Move a plan into a project's own plans folder, or back to its account
  // (jump.py --move-plan; an SSH host's: remote.py there). The view asks
  // first: describeMove says where it goes and what to ask (the backend's
  // --describe); nothing moves before movePlan
  private moveRun(plan: { slug: string; profileDir: string }, host: string | undefined, folder: string | undefined, back: boolean,
    extra: string[]): Promise<Answer> {
    const where = [...(back ? ["--back"] : folder ? ["--into", folder] : []), ...extra];
    return this.backend.action(host ? "remote.py" : "jump.py", host
      ? ["--move-plan", host, plan.slug, plan.profileDir, ...where]
      : ["--move-plan", plan.slug, "--profile", plan.profileDir, ...where, ...this.settings.configDirArgs()]);
  }

  async describeMove(plan: { slug: string; profileDir: string }, host: string | undefined, folder: string | undefined, back: boolean):
    Promise<{ ok: boolean; answer: MoveAnswer | null; message: string }> {
    if (this.dash.demo) return { ok: false, answer: null, message: "Demo mode: these plans are made up. Run “Talpy Den: Toggle Demo Data” to go back." };
    const ask = await this.moveRun(plan, host, folder, back, ["--describe"]);
    return ask.ok ? { ok: true, answer: ask as unknown as MoveAnswer, message: "" } : { ok: false, answer: null, message: ask.message || "It can't be moved." };
  }

  async movePlan(plan: { slug: string; profileDir: string }, host: string | undefined, folder: string | undefined, back: boolean,
    keepThere: boolean, ifExists?: "keep" | "replace"): Promise<void> {
    if (this.demoOnly()) return;
    const answer = await this.moveRun(plan, host, folder, back,
      [...(!back && !keepThere ? ["--no-setting"] : []), ...(ifExists ? ["--if-exists", ifExists] : [])]);
    if (this.report(answer, "Couldn't move the plan")) this.dash.setActionInfo(answer.message || "Moved the plan");
    this.refresh(host);
  }

  // (what it did may come after a check that has already read the files: then it checks again)
  private refresh(host?: string): void {
    if (host) void this.dash.pollHost(host, true);
    else void this.dash.refresh(true);
  }

  // ---------------------------------------------------------------- shared chats

  // Share… (the dashboard's older message): the chat's menu's one item for its machine's other accounts now
  async share(chat: ChatRef): Promise<void> {
    return this.moveAccount(chat);
  }

  // ---------------------------------------------------------------- chats a usage limit stopped

  // Continue a chat a usage limit stopped on another account of its machine
  // (profile: that account's shareProfile): it's shared with that account and
  // reopened there, in VS Code's terminal (the desktop's with openIn
  // "system"). An idle Claude that has it open here quits first (--end-first).
  async handOver(chat: ChatRef, profile: string): Promise<void> {
    if (this.demoOnly()) return;
    const host = chat.host;
    const id = chat.chatId || chat.sessionId;
    const endFirst = chat.pid != null ? ["--end-first"] : [];
    // Remote Control off first, as its switch turns it off, so its claude.ai/code session ends rather than drops with the
    // process (the row as it is now: on since the menu opened, say). One that won't go off ends with the process all the same
    const row = machineStatus(this.dash.state(), host)?.groups.flatMap((g) => g.sessions ?? []).find((s) => s.key === chat.key);
    if (endFirst.length && row?.pid != null && row.remoteControl && row.remoteSwitch) {
      const off = await this.remoteControl(chatRefOf(row, host), false, false);
      if (!off.ok) this.host.log.warn(`Move to another account: ${off.message}`);
    }
    const print = this.settings.openIn() !== "system" ? ["--print-command"] : [];
    const answer = host
      ? await this.backend.action("remote.py", ["--continue", host, id, profile, ...endFirst, ...print])
      : await this.backend.action("jump.py", ["--continue", id, "--profile", profile, ...endFirst, ...print, ...this.settings.configDirArgs()]);
    if (this.report(answer, "Couldn't continue it there") && answer.command)
      await this.inTerminal(`${host ?? ""}|${id}|${profile}`, chat.name, answer.command, this.place(host), this.chatOn(host));
    this.refresh(host);
  }

  // Share or move to another account… (the chat's menu, a Shared tag's click; Share… and Move to another account…
  // were two items, and both moved it), between the accounts of the chat's machine: this computer's (jump.py does
  // it, through the widget's sharing.py) or its SSH host's (remote.py runs sharing.py there). First the accounts to
  // move it to, its own left out, the one the hand-over would pick first at the top (room left in the limit that
  // stopped it, handoverTarget), each with its 5-hour use: the hand-over above (shared with it, reopened there; a
  // running chat stopped first). Then, for a chat no Claude has open (canShare; a recent one), Share with all
  // accounts, or, shared, Keep only on … (asked first)
  async moveAccount(chat: ChatRef): Promise<void> {
    if (this.demoOnly()) return;
    const host = chat.host;
    const status = machineStatus(this.dash.state(), host);
    const accounts = shareAccounts(status);
    const others = accounts.filter((g) => !(g.profileKeys ?? []).includes(chat.profileDir));
    if (!others.length) return this.fail(`${chat.name} has no other account to move to ${host ? hostWhere(host) : "on this computer"}.`);
    const row = status?.groups.flatMap((g) => g.sessions ?? []).find((s) => s.key === chat.key);
    const first = row ? handoverTarget(row, accounts)?.shareProfile : undefined;
    const ordered = [...others.filter((g) => g.shareProfile === first), ...others.filter((g) => g.shareProfile !== first)];
    const shareToo = row ? canShare(row, status) : chat.pid == null;
    type Item = PickItem & { kind2?: "move" | "share" | "keeponly"; group?: Group };
    const items: Item[] = ordered.map((g) => {
      const used = (g.limits ?? g.accountLimits)?.windows.find((w) => w.key === "five_hour")?.pct;
      return { label: `Move to ${g.title}`, ...(used !== undefined ? { description: `${Math.round(used)}% used` } : {}), kind2: "move" as const, group: g };
    });
    if (shareToo) {
      items.push({ label: "", separator: true });
      if (!chat.shared) items.push({ label: "Share with all accounts", kind2: "share" });
      else for (const g of accounts) items.push({ label: `Keep only on ${g.title}…`, kind2: "keeponly", group: g });
    }
    const where = host ? ` ${hostWhere(host)}` : "";
    const rc = row?.pid != null && row.remoteControl && row.remoteSwitch ? " (turns off Remote Control)" : "";
    const pick = await this.host.pick(items, { placeHolder: (shareToo ? `Move or share “${chat.name}”${where}` : `Move “${chat.name}”${where} to which account?`) + rc });
    if (!pick?.kind2) return;
    if (pick.kind2 === "move") return this.handOver(chat, pick.group!.shareProfile!);
    if (pick.kind2 === "keeponly") return this.keepOnlyOn(chat, pick.group!, accounts);
    // shared with all accounts, from the copy of the account it's on
    await this.sharing(chat, "--share", chat.profileDir || "");
  }

  // A shared chat kept only on one account of its machine (profile: that account's shareProfile or one of its
  // profiles), the others losing it, asked first: a shared-here line's Keep only on … (a chat shared with this account,
  // used on another)
  async keepOnly(chat: ChatRef, profile: string): Promise<void> {
    if (this.demoOnly()) return;
    const accounts = shareAccounts(machineStatus(this.dash.state(), chat.host));
    const group = accounts.find((g) => g.shareProfile === profile) ?? accounts.find((g) => g.profiles.includes(profile));
    if (!group) return this.fail(`${chat.name}: no account ${profile} to keep it on.`);
    return this.keepOnlyOn(chat, group, accounts);
  }

  private async keepOnlyOn(chat: ChatRef, group: Group, accounts: Group[]): Promise<void> {
    const rest = accounts.filter((g) => g !== group).map((g) => g.title).join(", ");
    const keep = `Keep Only on ${group.title}`;
    const ok = await this.host.message("warning", `Keep “${chat.name}” only on ${group.title}?`,
      { modal: true, detail: `Removes it from ${rest || "the other accounts"}.` }, keep);
    if (ok !== keep) return;
    await this.sharing(chat, "--unshare", group.shareProfile || "");
  }

  // jump.py's (remote.py's, on an SSH host) --share or --unshare of a chat: profile, the account it stays on, or for
  // --share the one whose copy is shared
  private async sharing(chat: ChatRef, flag: "--share" | "--unshare", profile: string): Promise<void> {
    const host = chat.host;
    const id = chat.chatId || chat.sessionId;
    const answer = host
      ? await this.backend.action("remote.py", [flag, host, id, ...(profile ? [profile] : [])])
      : await this.backend.action("jump.py", [flag, id, ...(profile ? ["--profile", profile] : []), ...this.settings.configDirArgs()]);
    if (this.report(answer, "Couldn't share it")) this.dash.setActionInfo(answer.message);
    this.refresh(host);
  }

  // ---------------------------------------------------------------- plans

  // A plan in Talpy Den's tab for Markdown (doc.ts): the file itself (its Open
  // as text edits it), also one of the host this window is connected to; with edit,
  // that file in an editor tab, to change it. Another SSH host's comes over
  // ssh as a copy (remote.py --plan), to read; to change it, it's in VS Code
  // connected to the host (the app's, jump.py --remote-edit) or from a window of it.
  async openPlan(plan: { slug: string; path: string; profileDir: string }, host?: string, edit = false): Promise<void> {
    if (this.demoOnly()) return;
    if (host && host !== this.dash.currentHost) {
      if (edit && this.app) return this.remoteEdit(host, plan.path, "Couldn't open the plan");
      if (edit) return this.fail(`That plan is ${hostWhere(host)}: change it from a ${wordsFor(this.host).name} window connected to ${hostLabel(host)}.`);
      const answer = await this.backend.action("remote.py", ["--plan", host, plan.slug, plan.profileDir, "--no-open"]);
      if (!this.report(answer, "Couldn't open the plan")) return;
      if (!isAgentRunFile(answer.file, agentRunsRoot(cacheDir(this.host.environment.variables)))) return this.fail("Couldn't open the plan: the helper saved it somewhere unexpected");
      const error = await this.editor.showDoc(answer.file);
      if (error) this.fail(`Couldn't open the plan: ${error}`);
      return;
    }
    // (a file of the window's host, or of this computer: file:, in any window)
    const where = { onWindowHost: !!host };
    if (edit) {
      try {
        await this.editor.editFile(plan.path, where);
      } catch (e) {
        this.fail(`Couldn't open the plan: ${e instanceof Error ? e.message : String(e)}`);
      }
      return;
    }
    const error = await this.editor.showDoc(plan.path, where);
    if (error) this.fail(`Couldn't open the plan: ${error}`);
  }

  // Your feedback on a plan (what you changed in its file since Claude wrote
  // it, and your comments on its lines) to the chat that made it, which
  // revises the plan in plan mode (jump.py --plan-feedback --print-command):
  // a chat with no process reopens in a terminal with it; one idle in a
  // terminal of this window gets it typed in (tmux: the backend does);
  // else it goes to the clipboard and the chat comes up, to paste it there.
  async sendPlanFeedback(plan: { slug: string; path: string; profileDir: string; chatId?: string | null; title?: string }): Promise<void> {
    if (this.demoOnly()) return;
    await this.editor.saveEdits(plan.path); // (what you changed and didn't save yet counts)
    const comments = await this.editor.planComments(plan.path);
    const answer = await this.backend.action("jump.py", [
      "--plan-feedback", plan.slug, "--profile", plan.profileDir, "--chat", plan.chatId || "-",
      ...(comments.length ? ["--comments", JSON.stringify(comments)] : []), "--print-command", ...this.settings.configDirArgs(),
    ]);
    if (!this.report(answer, "Couldn't send your feedback")) return;
    this.editor.clearPlanComments(plan.path);
    const text = typeof answer.text === "string" ? answer.text : "";
    if (answer.how === "resumed" && answer.command) {
      await this.inTerminal(`feedback|${plan.chatId ?? plan.slug}`, plan.title || "plan feedback", answer.command, this.place());
    } else if (answer.how === "clipboard" && text) {
      const status = this.dash.state().status;
      const row = (status?.groups ?? []).flatMap((g) => g.sessions).find((s) => s.chatId === plan.chatId && s.pid !== null);
      const chat = row ? chatRefOf(row) : null;
      if (chat?.pid && chat.state === "idle" && chat.entrypoint !== "claude-vscode") {
        const terminal = await this.terminals.find(localAncestors(chat.pid), false);
        if (terminal) {
          // as a paste (Claude takes it in as one), then Enter
          terminal.sendText(asPaste(text), false);
          await new Promise((r) => setTimeout(r, 300));
          terminal.sendText("\r", false);
          terminal.show();
          this.dash.setActionInfo("Sent your feedback to the chat");
          return this.refresh();
        }
      }
      await this.host.clipboard.write(text);
      if (chat) await this.open(chat, true); // (where it runs, to paste it there)
      void this.host.message("info", noLinks(`Your feedback is in the clipboard. ${answer.message}.`));
    } else if (answer.message) {
      this.dash.setActionInfo(answer.message);
    }
    this.refresh();
  }

  // One of Claude's memories in Talpy Den's tab for Markdown, or (edit) its file in
  // an editor tab, to change it; also one of the host this window is
  // connected to (another host's isn't offered: the app hands it to VS Code
  // connected to the host, to read and change, as Plasma's jump.py --remote-edit)
  async openMemory(memory: { path: string }, host?: string, edit = false): Promise<void> {
    if (this.demoOnly()) return;
    const away = !!host && host !== this.dash.currentHost;
    if (away && !this.app) return this.fail(`That memory is ${hostWhere(host)}: open it from a ${wordsFor(this.host).name} window connected to ${hostLabel(host)}.`);
    if (!/(\/projects\/[^/]+\/memory\/[^/]+\.md|\/CLAUDE\.md)$/.test(memory.path)) return this.fail("That isn't one of Claude's memories.");
    if (away) return this.remoteEdit(host, memory.path, "Couldn't open the memory");
    const where = { onWindowHost: !!host };
    if (!edit) {
      const error = await this.editor.showDoc(memory.path, where);
      if (error) this.fail(`Couldn't open the memory: ${error}`);
      return;
    }
    try {
      await this.editor.editFile(memory.path, where);
    } catch (e) {
      this.fail(`Couldn't open the memory: ${e instanceof Error ? e.message : String(e)}`);
    }
  }

  // The chat that made a plan, to change the plan with Claude: its row's
  // chat comes up, or it reopens where Click opens says (Talpy Chat, a terminal
  // or a Claude Code panel)
  async continuePlanChat(plan: PlanItem, group: Group): Promise<void> {
    if (this.demoOnly() || !plan.chatId) return;
    const host = group.host;
    const machine = machineStatus(this.dash.state(), host);
    for (const g of machine?.groups ?? [])
      for (const s of g.sessions)
        if (s.chatId === plan.chatId || s.sessionId === plan.chatId) return this.open(chatRefOf(s, host));
    const chat: ChatRef = {
      host,
      key: plan.key,
      sessionId: plan.chatId,
      chatId: plan.chatId,
      profileDir: plan.chatProfileDir ?? plan.profileDir,
      name: plan.title,
      cwd: plan.cwd,
      kind: "chat",
      pid: null,
      openCommand: plan.openCommand ?? null,
    };
    // (Claude Code reopens it when it's on the chat's account, which isn't
    // the plan's when the plan was shared with it)
    const chatGroup = (machine?.groups ?? []).find((g) => (g.profileKeys ?? []).includes(chat.profileDir));
    const codeHere = claudeCodeHere(chatGroup ? { ...chatGroup, host } : group, this.dash.claudeCodeInfo());
    if (reopensInClaudeCode(this.settings.reopenIn(), this.cliOn(host), codeHere)) return this.openInClaudeCode(chat);
    if (!chat.openCommand && !host) {
      // (an older status has no command for it: the widget's jump.py reopens it)
      const answer = await this.backend.action("jump.py", [plan.chatId, "--profile", chat.profileDir, ...this.settings.configDirArgs()]);
      this.report(answer, "Couldn't reopen the chat");
      return;
    }
    return this.open(chat);
  }

  // Share a plan with the machine's other accounts, or keep it on one: one
  // file on each of them (the widget's sharing.py; an SSH host's there)
  async sharePlan(plan: PlanItem, group: Group): Promise<void> {
    if (this.demoOnly()) return;
    const host = group.host;
    const accounts = shareAccounts(machineStatus(this.dash.state(), host));
    const here = accounts.find((g) => g.profileKeys.includes(plan.profileDir));
    type Item = PickItem & { to?: string; keep?: string };
    const items: Item[] = [];
    for (const g of accounts) if (g !== here && g.shareProfile) items.push({ label: `Share with ${g.title}`, to: g.shareProfile });
    if (accounts.length > 2) items.push({ label: "Share with all accounts", to: "" });
    if (plan.shared) {
      items.push({ label: "", separator: true });
      for (const g of accounts) if (g.shareProfile) items.push({ label: `Keep only on ${g.title}`, keep: g.shareProfile });
    }
    const pick = await this.host.pick(items, { placeHolder: host ? `${plan.title} ${hostWhere(host)}` : plan.title });
    if (!pick || (pick.to === undefined && pick.keep === undefined)) return;
    const answer =
      pick.keep !== undefined
        ? host
          ? await this.backend.action("remote.py", ["--unshare-plan", host, plan.slug, pick.keep])
          : await this.backend.action("jump.py", ["--unshare-plan", plan.slug, "--profile", pick.keep, ...this.settings.configDirArgs()])
        : host
          ? await this.backend.action("remote.py", ["--share-plan", host, plan.slug, plan.profileDir, ...(pick.to ? [pick.to] : [])])
          : await this.backend.action("jump.py", ["--share-plan", plan.slug, "--profile", plan.profileDir, ...(pick.to ? ["--to", pick.to] : []), ...this.settings.configDirArgs()]);
    if (this.report(answer, "Couldn't share the plan")) this.dash.setActionInfo(answer.message);
    this.refresh(host);
  }

  // ---------------------------------------------------------------- finding a chat

  // Every chat with all the words you type in its name, its folder or one of
  // your prompts, here and on the SSH hosts shown (talpy_den.py --find,
  // remote.py --find), newest first; the one you pick comes up, or reopens.
  // Each kind of thing found folds under its heading (found.ts: foundLines).
  async findChat(): Promise<void> {
    if (this.demoOnly()) return;
    type Item = PickItem & {
      found?: FoundChat;
      project?: FoundProject;
      plan?: FoundPlan;
      memory?: FoundMemory;
      host?: string;
      fold?: string; // a heading: picking it folds or unfolds what's under it
      open?: boolean;
    };
    const qp = this.host.quickPick<Item>({
      title: "Find a Chat",
      // (short: in the app, the field is the title bar's search box, 38% of the window wide)
      placeHolder: "Search chats, project folders, plans and memories",
      matchOnDescription: true,
      matchOnDetail: true,
      // In the order given, headings included: by default VS Code sorts the
      // lines by how well their names match what you type and drops the
      // headings
      sortByLabel: false,
      // (the app: its field in place of the title bar's search box, which opens it, as Ctrl+P and Ctrl+F do)
      inTitleBar: true,
    });
    // (a line's identity across answers: the same thing found, as the list is made again)
    const foundId = (it: Item | undefined): string | undefined =>
      !it ? undefined : it.fold ? `fold ${it.fold}` : it.found ? `chat ${it.host ?? ""}|${it.found.key}` : it.project ? `folder ${it.host ?? ""}|${it.project.folder}`
        : it.plan ? `plan ${it.host ?? ""}|${it.plan.key}` : it.memory ? `memory ${it.host ?? ""}|${it.memory.key}` : undefined;
    const unfoldAll: PickButton = { icon: "expand-all", tooltip: "Unfold all" };
    const foldAll: PickButton = { icon: "collapse-all", tooltip: "Fold all" };
    let asked = 0;
    let closed = false;
    let timer: NodeJS.Timeout | undefined;
    let answers: (FindAnswer | null)[] = []; // (null: that host still searching)
    // (each source's search of Claude's replies, the second: null while it searches; ended as you type on or close)
    let replies: (FindAnswer | null | undefined)[] = [];
    let ending: AbortController | undefined;
    let answerHosts: string[] = [];
    let folds = new Map<string, boolean>();
    let shownFor = ""; // (the words the list shows the answers for)
    let askedFor: string | null = null; // (the words a search is out for)
    let typed = ""; // (the words in the box)
    // (the line render put the cursor on, none: the first; what the cursor is on till the list says it's elsewhere, as
    // its activeItems are the list before till then)
    let placed: Item | undefined;
    // keep: the heading just picked, which stays where it is; held: the line with the cursor, kept where it is as more
    // answers come in (another host's after this computer's)
    const render = (keep?: string, held?: string) => {
      const now = Date.now();
      const items = foundLines(answers, answerHosts, folds, replies).flatMap((line, at): Item | Item[] => {
        const indent = line.depth || undefined;
        if ("searching" in line) return { label: line.searching, alwaysShow: true, indent }; // (the box's busy bar moving meanwhile)
        if ("fold" in line) {
          // (a machine's: its icon after the chevron, the dashboard's for it: this computer's, an SSH host's, a container's)
          const machine = line.level !== "source" ? "" : `$(${!line.fold.startsWith("/") ? (containerOf(line.fold.slice(0, -"/source".length)) ? "package" : "server") : "device-desktop"}) `;
          const row: Item = { label: `$(${line.open ? "chevron-down" : "chevron-right"}) ${machine}${line.title}`, description: line.about, alwaysShow: true,
                              fold: line.fold, open: line.open, indent };
          if (line.level === "more") return row;
          // (a machine's heading and each kind's: a line over it, but the first (VS Code's quick pick draws an empty
          // separator as a line over the row under it, as the app does); the app draws it as a heading, so it stands
          // out from the rows)
          return [...(at ? [{ label: "", separator: true }] : []), { ...row, heading: line.level === "source" ? 1 : 2 }];
        }
        if ("note" in line) return { label: line.warning ? `$(warning) ${line.note}` : line.note, alwaysShow: true, indent };
        const host = line.source ? answerHosts[line.source - 1] : undefined;
        if (line.kind === "replies") {
          // (found in one of Claude's replies: its words there)
          const c = replies[line.source]!.results[line.index];
          return { label: (c.shared ? "$(link) " : "") + c.name, description: `${c.account} · ${c.cwdShort || "~"} · ${ago(now - c.lastActive)}`,
                   detail: `Claude: ${c.match}`, alwaysShow: true, found: c, host, indent };
        }
        const answer = answers[line.source]!;
        if (line.kind === "projects") {
          const p = answer.projects[line.index];
          return {
            label: `$(folder) ${p.folderShort || p.folder}`,
            description: `${p.account} · ${p.chats === 1 ? "1 chat" : `${p.chats} chats`} · ${ago(now - p.lastActive)}`,
            detail: "New chat in this folder",
            alwaysShow: true,
            project: p,
            host,
            indent,
          };
        }
        if (line.kind === "plans") {
          const p = answer.plans[line.index];
          return { label: `$(checklist) ${p.title}`, description: `${p.account} · ${ago(now - p.updatedAt)}`, alwaysShow: true, plan: p, host, indent };
        }
        if (line.kind === "memories") {
          const m = answer.memories[line.index];
          // (another machine's opens only from a VS Code window connected to it, as the view says: picking it does
          // nothing; the app's opens in VS Code connected to it, openMemory)
          const elsewhere = !!host && host !== this.dash.currentHost && !this.app;
          return { label: `$(note) ${m.description || m.name}`, description: `${m.account} · ${m.folderShort || "every folder"}`,
                   detail: elsewhere ? `Open it from a ${wordsFor(this.host).name} window connected to ${hostLabel(host)}.` : undefined, alwaysShow: true, memory: m, host,
                   indent };
        }
        const c = answer.results[line.index];
        return {
          label: (c.shared ? "$(link) " : "") + c.name,
          description: `${c.account} · ${c.cwdShort || "~"} · ${ago(now - c.lastActive)}`,
          detail: c.match || undefined,
          alwaysShow: true,
          found: c,
          host,
          indent,
        };
      });
      const kept = held === undefined ? undefined : items.find((it) => foundId(it) === held);
      qp.keepScrollPosition = keep !== undefined || kept !== undefined;
      qp.items = items;
      qp.buttons = items.some((it) => it.fold) ? [allShown(answers, answerHosts, folds, replies) ? foldAll : unfoldAll] : [];
      const heading = keep === undefined ? undefined : items.find((it) => it.fold === keep);
      placed = heading ?? kept;
      if (placed) qp.activeItems = [placed];
    };
    // Each source's answer shown as it comes: this computer's at once, each SSH host's as it answers (its line says
    // it's searching till then), the list as it was until the first one. Each source's search of Claude's replies runs
    // beside it and adds what it finds as it comes, after the chats found directly (a line says it's searching till
    // then); typing on ends the searches still running, as closing does
    const search = async (query: string) => {
      if (closed) return;
      const mine = ++asked;
      clearTimeout(timer);
      timer = undefined;
      ending?.abort();
      ending = undefined;
      if (query.trim().length < 2) {
        answers = [];
        replies = [];
        shownFor = query;
        askedFor = null;
        render();
        qp.busy = false;
        return;
      }
      qp.busy = true;
      askedFor = query;
      const end = (ending = new AbortController());
      // (the hosts whose last check answered: one out of reach would hold up every answer, as in the Recap)
      const hosts = this.dash.answeringHosts();
      const next: (FindAnswer | null)[] = [null, ...hosts.map(() => null)];
      const nextReplies: (FindAnswer | null)[] = [null, ...hosts.map(() => null)];
      let first = true;
      const land = (source: number, answer: FindAnswer, inReplies: boolean) => {
        if (closed || mine !== asked) return; // closed, or you typed on meanwhile
        (inReplies ? nextReplies : next)[source] = answer;
        if (inReplies && next[source] === null) return; // (shown with that source's own answer, after its chats)
        const on = qp.activeItems[0];
        const held = first ? undefined : foundId(on && qp.items.includes(on) ? on : placed);
        first = false;
        answers = next.slice();
        replies = nextReplies.slice();
        answerHosts = hosts;
        shownFor = query;
        render(undefined, held);
        if (next.every((a) => a !== null) && nextReplies.every((a) => a !== null)) {
          qp.busy = false;
          askedFor = null;
          ending = undefined;
        }
      };
      const dirs = this.settings.configDirArgs();
      await Promise.all([
        this.backend.find(query, undefined, dirs).then((a) => land(0, a, false)),
        ...hosts.map((h, i) => this.backend.find(query, h).then((a) => land(i + 1, a, false))),
        this.backend.findReplies(query, undefined, dirs, end.signal).then((a) => land(0, a, true)),
        ...hosts.map((h, i) => this.backend.findReplies(query, h, [], end.signal).then((a) => land(i + 1, a, true))),
      ]);
    };
    // (the same words but for spaces or case: the searches out for them, or their answer, stand, as the searches see
    // them so)
    const same = (a: string, b: string) => a.trim().split(/\s+/).join(" ").toLowerCase() === b.trim().split(/\s+/).join(" ").toLowerCase();
    qp.onDidChangeValue((value) => {
      typed = value;
      clearTimeout(timer);
      timer = undefined;
      if (askedFor !== null ? same(value, askedFor) : answers.length > 0 && same(value, shownFor)) return;
      timer = setTimeout(() => void search(value), FIND_PAUSE_MS);
    });
    qp.onDidTriggerButton((button) => {
      folds = showAll(answers, answerHosts, folds, button === unfoldAll, replies);
      render();
    });
    const pick = await new Promise<Item | undefined>((resolve) => {
      qp.onDidAccept(() => {
        const it = qp.selectedItems[0];
        if (it?.fold) {
          folds.set(it.fold, !it.open);
          render(it.fold);
          return;
        }
        // Enter on words the list isn't for yet (typed on since): it searches now and stays open, Enter again opens
        // what it found; on a line that opens nothing (a note), or none, it stays open too
        if (!same(typed, shownFor)) {
          if (askedFor === null || !same(typed, askedFor)) void search(typed);
          return;
        }
        if (!it || !(it.found || it.project || it.plan || it.memory)) return;
        if (it.memory && it.host && it.host !== this.dash.currentHost && !this.app) return;
        resolve(it);
        qp.hide();
      });
      qp.onDidHide(() => resolve(undefined));
      qp.show();
    });
    closed = true;
    clearTimeout(timer);
    ending?.abort();
    qp.dispose();
    if (pick?.found) await this.openFound(pick.found, pick.host, wordsToFind(shownFor, pick.found));
    else if (pick?.project)
      await this.newChat(pick.project.groupId, pick.host, undefined, undefined, { path: pick.project.folder, short: pick.project.folderShort || pick.project.folder });
    else if (pick?.plan) await this.openPlan(pick.plan, pick.host);
    else if (pick?.memory) await this.openMemory(pick.memory, pick.host);
  }

  // One of the Recap tab's chats (this computer's): as one the search found
  async openWeekChat(chatId: string, profileDir: string, name: string, cwd: string): Promise<void> {
    if (this.demoOnly()) return;
    await this.openFound({
      key: `${profileDir}/${chatId}/chat`, sessionId: chatId, name, cwd, cwdShort: cwd, lastActive: 0, profile: "", profileDir,
      groupId: "", account: "", shared: false, match: "",
    });
  }

  // A chat listed (running, or one Talpy Chat shows) as a click on its row opens it: where Click opens says (find: in
  // Talpy Chat, its find bar open on those words)
  private openListed(chat: ChatRef, find?: ChatFind): Promise<void> {
    if (this.panes && this.settings.clickOpensPane()) return Promise.resolve(find ? this.panes.openAt(chat, find) : this.panes.open(chat, "chat"));
    return this.open(chat, false, false, find);
  }

  // A chat the search (or the Recap) found: its row's chat when it's listed (opened as a click on the row opens it),
  // else reopened (where Click opens says: Talpy Chat, a terminal or a Claude
  // Code panel) with the command its account's recent or starred chats have
  // for it, or the one the search found, else as open() does without one. find: where it opens in Talpy Chat, its find
  // bar open on the words found, at the match (wordsToFind)
  private async openFound(found: FoundChat, host?: string, find?: ChatFind): Promise<void> {
    const machine = machineStatus(this.dash.state(), host);
    let other: { s: Session } | null = null;
    for (const g of machine?.groups ?? [])
      for (const s of g.sessions)
        if (s.chatId === found.sessionId || s.sessionId === found.sessionId) {
          if ((g.profileKeys ?? []).includes(found.profileDir)) return this.openListed(chatRefOf(s, host), find);
          other = other ?? { s };
        }
    if (other) return this.openListed(chatRefOf(other.s, host), find);
    // (its own account's listing first)
    const listed = (machine?.groups ?? [])
      .flatMap((g) => [...(g.recent ?? []), ...(g.starred ?? [])].filter((c) => c.sessionId === found.sessionId).map((c) => ({ c, g })))
      .sort((a, b) => Number((b.g.profileKeys ?? []).includes(found.profileDir)) - Number((a.g.profileKeys ?? []).includes(found.profileDir)))[0];
    const group = (machine?.groups ?? []).find((g) => g.id === found.groupId || (g.profileKeys ?? []).includes(found.profileDir));
    const chat: ChatRef = {
      host,
      key: found.key,
      sessionId: found.sessionId,
      chatId: found.sessionId,
      profileDir: listed?.c.profileDir || found.profileDir,
      name: found.name,
      cwd: found.cwd || listed?.c.cwd || "",
      kind: "chat",
      pid: null,
      openCommand: found.openCommand ?? listed?.c.openCommand ?? null,
      shared: found.shared,
    };
    if (isAcp(chat.profileDir as AgentId)) return this.openAgentChat(chat, find); // (another agent's: Talpy Chat alone)
    if (group && reopensInClaudeCode(this.settings.reopenIn(), this.cliOn(host), claudeCodeHere({ ...group, host }, this.dash.claudeCodeInfo())))
      return this.openInClaudeCode(chat);
    return this.open(chat, false, false, find);
  }

  // ---------------------------------------------------------------- new chat

  // A new chat on an account, in one of its folders (or one you pick), in a
  // Talpy Chat tab (in the background: its tab opens on it, and your first
  // message there starts it; listed first), in a terminal, or in the Claude
  // Code chat tab. "Start with a task…" asks what
  // Claude should do first: the chat starts with it (in a terminal at once,
  // in a chat tab typed in for you to send), and can run in the background
  // then (claude --bg: no window, listed right away; only in folders Claude
  // trusts, since it can't ask there). plan: carry out that plan of the
  // account (its text is the chat's first message, with what you add).
  // The folders this window has open come first, listed by their account or
  // not. here: one of them (newChatHere): the chat starts there at once, in
  // Talpy Chat where it can (else a terminal), with no list to pick from.
  // That's VS Code's quick pick; the app asks it all in one dialog (newChatInDialog), from the same offer
  // (newChatOffer), its answer started as the quick pick's item for it is (startNewChat). Once you added another coding
  // agent, New Chat… asks which agent first (Claude's steps as they are, once it's picked; another's: newAgentChat);
  // an agent's group (its +): a chat with that agent there.
  async newChat(groupId?: string, host?: string, plan?: PlanItem, task?: string, first?: Project, here?: string): Promise<void> {
    if (this.demoOnly()) return;
    if (this.app && this.host.newChatDialog && here === undefined) return this.newChatInDialog(groupId, host, plan, task, first);
    const agent = plan || here !== undefined ? null : groupAgent(groupId);
    if (agent) {
      const search = this.agentSearch(agent, host ?? "");
      try {
        return await this.newAgentChat(search, agent, task);
      } finally {
        search.stop();
      }
    }
    if (groupId === undefined && !plan && task === undefined && !first && here === undefined && (await this.agentFirst()) !== "claude") return;
    const state = this.dash.state();
    const groups = claudeGroups(allGroups(state.status, state.hosts)); // (another agent's chats: not an account to start one on)
    let group = groupId !== undefined ? groups.find((g) => g.id === groupId && (g.host ?? "") === (host ?? "")) : undefined;
    if (!group) {
      if (!groups.length) return this.fail(NO_ACCOUNT);
      group =
        groups.length === 1
          ? groups[0]
          : (
              await this.host.pick(
                groups.map((g) => ({ label: groupLabel(g), description: g.plan ?? "", group: g })),
                { placeHolder: "New chat on which account?" },
              )
            )?.group;
      if (!group) return;
    }
    host = group.host;
    const where = host ? `${group.title} ${hostWhere(host)}` : group.title;
    if (plan && task === undefined) {
      task = await this.host.input({
        title: `Carry out “${plan.title}” on ${where}`,
        prompt: "The plan is the chat's first message. Anything to add? (optional)",
        placeHolder: "e.g. Only steps 1 and 2 for now",
      });
      if (task === undefined) return;
      task = task.trim();
    }
    const hasTask = !!task || !!plan;
    const offer = await this.newChatOffer(group, plan, first);
    const why = offer.blocked || (hasTask ? "" : offer.needsTask);
    if (why) return this.fail(why);
    const items = this.newChatItems(offer, hasTask);
    const at = (start: NewChatItem["start"]) => (here ? items.find((i) => i.start === start && i.folder?.path === here) : undefined);
    const pick = at("talpy") ?? at("terminal") ?? await this.host.pick(items, {
      title: plan ? `Carry out “${plan.title}” on ${where}` : task ? `“${task.length > 60 ? task.slice(0, 59) + "…" : task}” on ${where}` : undefined,
      placeHolder: plan || task ? "Start it in…" : `New chat on ${where} in…`,
    });
    if (!pick?.start) return;
    if (pick.start === "options") {
      await this.pickChatOptions();
      return this.newChat(group.id, host, plan, task, first);
    }
    if (pick.start === "task") {
      // (kept when you click elsewhere, and offered again when a later question was cancelled)
      const text = await this.host.input({
        title: `New chat on ${where}`,
        prompt: "What should Claude do? The chat starts with it.",
        placeHolder: "e.g. Fix the flaky test in tests/test_parser.py",
        value: this.unsentTask,
        ignoreFocusOut: true,
      });
      if (!text?.trim()) return;
      this.unsentTask = text.trim();
      return this.newChat(group.id, host, undefined, text.trim(), first);
    }
    return this.startNewChat(offer, pick, task, plan, this.settings.chatOptionArgs());
  }

  // What New Chat… offers on an account (the quick pick's items, newChatItems, and the app's dialog, newChatInDialog):
  // whether it can start a chat there (blocked) and without a task (needsTask), and its folders. Here: the folders this
  // window has open, recent folders, then any folder you pick. A host's folders can't be browsed unless this window is
  // connected to it: its home folder is listed. plan: its folder first; first: a project folder the search found, first
  private async newChatOffer(group: Group, plan?: PlanItem, first?: Project): Promise<NewChatOffer> {
    const state = this.dash.state();
    const host = group.host;
    const cli = this.cliOn(host);
    const panel = await this.panelChoice(group);
    const blocked = !cli && !panel.length
      ? `Can't start a chat in a terminal: Claude Code's claude command isn't installed ${host ? hostWhere(host) : "on this computer"}: it isn't on PATH, in ~/.local/bin, npm's or nvm's folders, on the login shell's PATH, nor in VS Code's Claude Code extension.`
      : "";
    const home = group.homeChatCommand ?? "";
    const chat = chatCommandOf(home);
    const needsTask = cli && (!home || !chat) ? `Can't start a chat on ${groupLabel(group)} from here.` : "";
    let folders: Project[] = host ? group.projects.slice() : group.projects.filter((f) => f.short !== "~");
    if (host && !folders.some((f) => f.short === "~")) folders.push({ path: "", short: "~", newChatCommand: home, trusted: false });
    // (this computer's, or a Remote-SSH or Dev Containers window's own host's; one no chat ran in yet isn't
    // the account's: whether Claude trusts it is asked once it's picked, where that's needed)
    const open = windowFolders(this.host.workspaceFolders(), host, this.dash.currentHost).map((f) => f.path);
    const unknown = new Set<string>();
    if (open.length) {
      const homeDir = host ? folderOf(home) : os.homedir();
      folders = [
        ...open.map((p) => folders.find((f) => f.path === p) ?? (unknown.add(p), { path: p, short: tildeFolder(p, homeDir) })),
        ...folders.filter((f) => !open.includes(f.path)),
      ];
    }
    if (plan?.cwd) {
      const own = folders.find((f) => f.path === plan.cwd);
      folders = [own ?? { path: plan.cwd, short: plan.cwdShort || plan.cwd }, ...folders.filter((f) => f.path !== plan.cwd)];
    } else if (first?.path) {
      // a project folder the search found: first
      folders = [folders.find((f) => f.path === first.path) ?? first, ...folders.filter((f) => f.path !== first.path)];
    }
    const label = (f: Project) =>
      `$(${f.short === "~" ? "home" : "folder"}) ${f.short === "~" ? "Home folder (~)" : f.short}`
      + (plan && f.path === plan.cwd ? "  (the plan's)" : open.includes(f.path) ? "  (open here)" : "");
    // (check: one whose trust isn't known, this computer's: asked when it's picked; a host's isn't offered where it's needed)
    const check = (f: Project) => (unknown.has(f.path) ? { choose: "check" as const } : {});
    const canTrust = (f: Project) => f.trusted !== false && !!f.path && !(host && unknown.has(f.path));
    const place = talpyPlace(state, host);
    return {
      group, host, cli, panel, blocked, needsTask, home, chat, folders, open, unknown, label, check, canTrust,
      canBrowse: !host || host === this.dash.currentHost, talpy: talpyChatHere(place, host, false), talpyOff: talpyChatOff(place, host),
    };
  }

  // The quick pick's items for an account (VS Code's New Chat…)
  private newChatItems(o: NewChatOffer, hasTask: boolean): NewChatItem[] {
    const { group, host, cli, folders, label, check, canTrust, canBrowse } = o;
    const items: NewChatItem[] = [];
    if (cli && !hasTask)
      items.push({ label: "$(sparkle) Start with a task…", description: "say what Claude should do: it starts right away, also in the background", start: "task" });
    if (cli)
      items.push({
        label: `$(settings-gear) ${chatOptionsText(this.settings.newChatModel(), this.settings.newChatEffort(), this.settings.newChatMode())}`,
        description: "the model, effort and permissions it starts with (not in a Claude Code panel): change…",
        start: "options",
      });
    // In a Talpy Chat tab, first: where a hook given to one chat runs, here, on an SSH host or in a
    // container (a folder Claude doesn't trust yet opens in a terminal: a background chat can't ask;
    // a host's or a container's own folders only)
    if (o.talpy) {
      items.push({ label: "In Talpy Chat", separator: true });
      for (const f of folders.filter((f) => f.path))
        items.push(!canTrust(f)
          ? { label: label(f), description: `in a terminal: Claude ${f.trusted === false ? "doesn't trust it" : "may not trust it"} yet`, start: "terminal", folder: f }
          : { label: label(f), description: hasTask ? "in the background, Talpy Chat open on it" : "your first message there starts it, in the background",
              start: "talpy", folder: f, ...check(f) });
      if (!host) items.push({ label: "$(folder-opened) Choose folder…", start: "talpy", choose: "dialog" });
      else if (!folders.some((f) => f.path))
        items.push({ label: "$(info) No project folder there yet", description: "start a chat in one in a terminal once" });
    } else {
      // Not offered here (not connected, hooks off…): a line in its place says so and why
      const off = o.talpyOff;
      if (off)
        items.push({ label: "In Talpy Chat", separator: true },
                   { label: `$(info) Talpy Chat: ${off.title[0].toLowerCase()}${off.title.slice(1)}`, description: off.why });
    }
    if (cli) {
      items.push({ label: "In a terminal", separator: true });
      for (const f of folders) items.push({ label: label(f), start: "terminal", folder: f });
      items.push(canBrowse ? { label: "$(folder-opened) Choose folder…", start: "terminal", choose: "dialog" } : { label: "$(edit) Type a folder…", start: "terminal", choose: "type" });
    }
    if (cli && hasTask) {
      items.push({ label: "In the background", separator: true });
      const trusted = folders.filter(canTrust);
      for (const f of trusted) items.push({ label: label(f), description: "no window: listed right away", start: "background", folder: f, ...check(f) });
      if (!host) items.push({ label: "$(folder-opened) Choose folder…", description: "one Claude trusts already", start: "background", choose: "dialog" });
      if (!trusted.length && host) items.push({ label: "$(info) No folder Claude trusts there yet", description: "start a chat in one in a terminal once" });
      if (trusted.length || !host) items.push({ label: "$(clock) Later, at a time you pick…", description: "a day and a time, then the folder", start: "schedule" });
      // The account is at a usage limit: the task can wait until it resets
      const reset = limitReset(group, Date.now());
      if (reset && (trusted.length || !host)) {
        const at = clockText(reset.at);
        items.push({ label: `After the limit resets (in ${duration(reset.at - Date.now())}, at ${at})`, separator: true });
        for (const f of trusted) items.push({ label: label(f), description: "waits for the limit, then starts in the background", start: "queue", folder: f, ...check(f) });
        if (!host) items.push({ label: "$(folder-opened) Choose folder…", description: "one Claude trusts already", start: "queue", choose: "dialog" });
      }
    }
    if (!cli) items.push({ label: "In a terminal", separator: true }, { label: "$(warning) No claude command", description: host ? hostWhere(host) : "on this computer" });
    items.push(...o.panel.map((p) => ({ ...p, start: p.panel ? ("panel" as const) : undefined })));
    return items;
  }

  // The app's New Chat…: one dialog with every choice (shared/newChat.ts; its page draws it, NewChatDialog.tsx) instead
  // of the quick pick: the account (each one's offer, as the quick pick has it: newChatOffer), the task, the folder,
  // where it opens and what it starts with. Its answer is the quick pick's item for it (dialogPick), started as that one
  // is (startNewChat), with that model, effort and mode for this chat alone. A task typed and cancelled is offered
  // again next time; where it opened, too. plan: its account's alone
  // Other coding agents are offered beside Claude (its Agent): on each machine, the machine's folders its account list
  // in Claude's (agentAccount), in Talpy Chat, now. They're looked for as it opens (agentSearch: the last answers at
  // once), and each machine's answer is told to the dialog as it comes (a new form: its agents filled in). Their code
  // is loaded once the dialog is on its way, unless it's in use already (or there's no Claude account: the dialog then
  // waits for an agent to offer, else says there's none). Its answer starts that agent's chat there (startAgentChat),
  // or its Sign In… (agentSignInThere). An agent's group (its +): it opens on that agent there
  private async newChatInDialog(groupId?: string, host?: string, plan?: PlanItem, task?: string, first?: Project): Promise<void> {
    const state = this.dash.state();
    const groups = claudeGroups(allGroups(state.status, state.hosts));
    const fromGroup = plan ? null : groupAgent(groupId);
    if (!groups.length && plan) return this.fail(NO_ACCOUNT);
    const given = groupId !== undefined ? groups.find((g) => g.id === groupId && (g.host ?? "") === (host ?? "")) : undefined;
    const shown = plan && given ? [given] : groups;
    const offers = await Promise.all(shown.map((g) => this.newChatOffer(g, plan, g === given ? first : undefined)));
    const startable = (o: AgentOffer) => o.ready || o.why === SIGN_IN_FIRST;
    let search: AgentSearch | undefined;
    const look = () => (search = this.agentSearch(fromGroup ?? undefined));
    if (!plan && (agentsLoaded() || this.addedAgents().length || fromGroup || !groups.length)) look();
    if (!groups.length) {
      const s = search!;
      if (!s.offers().some(startable))
        await this.host.progress({ where: "window", title: "Looking for coding agents…" }, () => s.until(() => s.offers().some(startable)));
      if (this.disposed || !s.offers().some(startable)) {
        s.stop();
        return this.disposed ? undefined : this.fail(NO_ACCOUNT);
      }
    }
    let others = search?.offers() ?? [];
    const agentsOf = (list: readonly AgentOffer[]): NewChatAgent[] => [
      claudeAgent(groups.length ? "" : "No Claude Code account found yet"),
      ...list.map((o) => ({ agent: o.agent, name: o.name, icon: o.icon, machine: o.machine, ready: o.ready, why: o.why, account: this.agentAccount(o) })),
    ];
    // (the agent it opens on, of agents: its group's, there; with no Claude account, the first that can start)
    const at = fromGroup
      ? Math.max(others.findIndex((o) => o.agent === fromGroup && o.machine === (host ?? "")), others.findIndex((o) => o.agent === fromGroup))
      : groups.length ? -1 : others.findIndex(startable);
    const opened = given ?? defaultGroup(claudeGroups(state.status?.groups ?? [])) ?? groups[0];
    const kept = this.host.state.get<unknown>(NEW_CHAT_PLACE, "talpy");
    let form: NewChatForm = {
      title: plan ? `Carry out “${plan.title}”` : "New chat",
      plan: !!plan,
      task: task ?? (plan ? "" : this.unsentTask),
      taskHint: plan ? "Anything to add? (optional: the plan is its first message)" : "What should Claude do? (optional)",
      accounts: offers.map((o) => this.dialogAccount(o)),
      account: Math.max(0, shown.indexOf(opened)),
      agents: agentsOf(others),
      ...(at >= 0 ? { agent: at + 1 } : {}),
      fixed: !!plan && !!given,
      place: NEW_CHAT_PLACES.includes(kept as NewChatPlace) ? (kept as NewChatPlace) : "talpy",
      model: this.settings.newChatModel(), effort: this.settings.newChatEffort(), mode: this.settings.newChatMode(),
      models: MODELS.map(([value, label]) => ({ value, label })),
      efforts: EFFORTS.map(([value, label]) => ({ value, label, ...effortDetail(value) })),
      modes: MODES.map(([value, label, detail]) => ({ value, label, detail })),
    };
    // (each machine's answer: the form again, its agents filled in; the page keeps what's picked, the core checks the
    // answer against the last one told)
    const later = new Emitter<NewChatForm>();
    const forms = { last: form, onDidChange: later.event };
    const retell = (s: AgentSearch) => {
      const agents = agentsOf(s.offers());
      if (JSON.stringify(agents) === JSON.stringify(form.agents)) return; // (nothing new to show)
      others = s.offers();
      forms.last = form = { ...form, agents };
      later.fire(form);
    };
    let telling = search ? search.onDidChange(() => retell(search!)) : undefined;
    let loading: NodeJS.Immediate | undefined;
    if (!search && !plan)
      loading = setImmediate(() => {
        loading = undefined;
        if (this.disposed) return;
        const s = look();
        telling = s.onDidChange(() => retell(s));
        if (s.offers().length) retell(s);
      });
    let answer: NewChatAnswer | null;
    try {
      answer = answerOf(await this.host.newChatDialog?.(form, forms), form);
    } finally {
      if (loading) clearImmediate(loading);
      telling?.dispose();
      search?.stop();
      later.dispose();
    }
    if (!answer) return;
    const text = answer.task.trim();
    if (!plan) this.unsentTask = text; // (till it starts with it: every question after answered)
    if (answer.agent !== undefined) {
      const other = others[answer.account - 1]; // (agents: Claude first)
      if (answer.signIn) return this.agentSignInThere(other);
      if (!answer.go) return;
      const cwd = folderPath(form.agents[answer.account].account!, answer.folder);
      return cwd ? this.startAgentChat(other, cwd, text) : this.fail("Choose the folder it starts in first.");
    }
    if (!answer.go) return;
    const o = offers[answer.account];
    const hasTask = !!text || !!plan;
    const why = o.blocked || (hasTask ? "" : o.needsTask);
    if (why) return this.fail(why);
    void this.host.state.update(NEW_CHAT_PLACE, answer.place);
    const picked = this.dialogPick(o, answer, hasTask);
    if (typeof picked === "string") return this.fail(picked);
    const options = { model: answer.model, effort: answer.effort, mode: answer.mode };
    return this.startNewChat(o, picked.pick, text || undefined, plan, chatOptionArgsOf(options), { options, vscodeFolder: picked.vscodeFolder });
  }

  // An account as the dialog offers it: its folders (each once; a host's ~ is its Home), where its chats can open and
  // what happens there, in the quick pick's words where it has them
  private dialogAccount(o: NewChatOffer): NewChatAccount {
    const { group, host } = o;
    const homeDir = (host ? folderOf(o.home) : os.homedir()) ?? "";
    const note = (f: Project) => (o.canTrust(f) ? "" : `Opens in a terminal: Claude ${f.trusted === false ? "doesn't trust this folder" : "may not trust this folder"} yet`);
    const shown = (f: Project, extra = ""): NewChatFolder =>
      ({ path: f.path, short: f.short, talpy: o.talpy ? note(f) : "", background: o.cli && o.canTrust(f), ...(extra ? { note: extra } : {}) });
    const folders = listedFolders(o).map((f) => shown(f, o.open.includes(f.path) ? "open here" : ""));
    const hostHome = host ? o.folders.find((f) => f.short === "~") : undefined;
    // (this computer's home folder: Claude never keeps its trust, so it asks, in a terminal; a host's, as listed)
    const home: NewChatFolder | null = host
      ? (hostHome ? shown(hostHome) : null)
      : { path: os.homedir(), short: "~", talpy: o.talpy ? "Opens in a terminal, where Claude asks whether to trust it" : "", background: false };
    const places: NewChatPlaceOffer[] = [];
    if (o.talpy) places.push({ place: "talpy", hint: "Your first message there starts it, in the background", task: "It starts in the background, Talpy Chat open on it" });
    if (o.cli) places.push({ place: "terminal", hint: "Claude in your terminal app", task: "It starts at once, in your terminal app" });
    if (o.panel.length) {
      const there = this.panelThere(group);
      places.push({ place: "panel", hint: `Claude Code's chat tab in VS Code${there}`, task: `Claude Code's chat tab in VS Code, the task typed in for you to send${there}` });
    }
    const off: string[] = [];
    if (!o.talpy && o.talpyOff) off.push(`Talpy Chat isn't offered: ${o.talpyOff.why}`);
    if (!o.cli) off.push(`No terminal: there's no claude command ${host ? hostWhere(host) : "on this computer"}`);
    const reset = limitReset(group, Date.now());
    const at = reset ? clockText(reset.at) : "";
    return {
      label: group.title,
      where: host ? hostWhere(host) : "",
      machine: host ? hostLabel(host) : "This computer",
      folders,
      home,
      other: o.canBrowse ? "choose" : "type",
      homeDir,
      otherTalpy: o.talpy && host ? "Opens in a terminal: Claude may not trust this folder yet" : "",
      otherBackground: o.cli && !host,
      places,
      off,
      blocked: o.blocked,
      needsTask: o.needsTask,
      limit: reset && o.cli ? `in ${duration(reset.at - Date.now())}, at ${at}` : "",
      later: o.cli,
      ...(o.cli ? {} : { cliHint: claudeCommandHint(host) }),
    };
  }

  // The dialog's answer as the quick pick's item for it (with the folder VS Code's Claude Code chat tab opens in), as
  // newChatItems offers it: in Talpy Chat where Claude trusts the folder (else in a terminal), a folder chosen in the
  // folder dialog checked as the quick pick's Choose folder… is, one typed for a host in a terminal; with no window,
  // only in a folder Claude trusts. Else why not
  private dialogPick(o: NewChatOffer, a: NewChatAnswer, hasTask: boolean): { pick: NewChatItem; vscodeFolder?: string } | string {
    const host = o.host;
    const homeDir = host ? folderOf(o.home) : os.homedir();
    const listed = listedFolders(o);
    let folder: Project | undefined;
    let other = false; // (not one of the account's: its trust isn't known)
    const f = a.folder;
    if (f.kind === "listed") folder = listed[f.index];
    else if (f.kind === "home") {
      folder = host ? o.folders.find((x) => x.short === "~") : { path: os.homedir(), short: "~" };
      other = !host; // (Claude never keeps your home folder's trust: asked, it opens in a terminal)
    } else if (f.kind === "chosen" && !host) {
      folder = { path: f.path, short: tildeFolder(f.path, os.homedir()) };
      other = true;
    } else if (f.kind === "typed" && host) {
      const typed = typedFolder(f.text, homeDir);
      folder = typed ? { path: typed, short: tildeFolder(typed, homeDir) } : undefined;
      other = true;
    }
    if (!folder) return "Choose the folder it starts in first.";
    if (a.when !== "now") {
      if (!hasTask || !o.cli) return "Only a task starts in the background: say what Claude should do.";
      if (other ? host : !o.canTrust(folder))
        return `Claude doesn't trust ${folder.short} yet, and a background chat can't ask: start a chat there in a terminal once.`;
      return { pick: { label: "", start: a.when, folder, ...(other ? { choose: "check" as const } : o.check(folder)) } };
    }
    if (a.place === "panel") return { pick: { label: "", start: "panel" }, vscodeFolder: folder.path };
    if (a.place === "talpy") {
      if (other) return { pick: host ? { label: "", start: "terminal", folder } : { label: "", start: "talpy", folder, choose: "check" } };
      return { pick: o.canTrust(folder) ? { label: "", start: "talpy", folder, ...o.check(folder) } : { label: "", start: "terminal", folder } };
    }
    return { pick: { label: "", start: "terminal", folder } };
  }

  // A new chat started as New Chat…'s item picked says (the quick pick's, or the dialog's: dialogPick): opts, claude's
  // options for its model, effort and mode; dialog: the model, effort and mode a Talpy Chat tab starts with, and the
  // folder VS Code's Claude Code chat tab opens in (the dialog's: none asked next)
  private async startNewChat(o: NewChatOffer, item: NewChatItem, task: string | undefined, plan: PlanItem | undefined, opts: string[],
                             dialog?: { options: ChatStartOptions; vscodeFolder?: string }): Promise<void> {
    const { group, host, folders, label, unknown, canTrust, home, chat } = o;
    let pick = item;
    const hasTask = !!task || !!plan;
    if (pick.start === "talpy") {
      let where = pick.folder ? { path: pick.folder.path, short: pick.folder.short } : null;
      if (pick.choose === "dialog" || pick.choose === "check") {
        let chosen = pick.folder?.path ?? "";
        if (pick.choose === "dialog") {
          const picked = await this.host.choose({ kind: "folder", defaultPath: os.homedir(), openLabel: "Start Chat Here" });
          if (!picked?.length) return;
          chosen = picked[0];
        }
        const checked = await this.checkTrust(group, chosen, "Trust It, Open in Talpy Chat");
        if (!checked) return;
        where = { path: checked.path, short: checked.short };
        if (!checked.trusted) {
          // (one whose trust Claude never keeps, your home folder, or Open in a Terminal: Claude asks there)
          this.dash.setActionInfo(`Claude doesn't trust ${where.short} yet: this chat opens in a terminal, where it asks.`);
          pick = { label: "", start: "terminal", folder: { path: where.path, short: where.short, trusted: false } as Project };
        }
      }
      if (pick.start === "talpy") {
        if (!where || !this.panes) return;
        if (task && task === this.unsentTask) this.unsentTask = "";
        return this.panes.openNew(group, where, task ?? "", plan, "", dialog?.options);
      }
    }
    if (pick.start === "panel") {
      if (this.app) return this.newChatInVscode(group, folders, label, task, plan, dialog ? { path: dialog.vscodeFolder ?? "" } : undefined);
      return this.panelChat(group, hasTask ? await this.taskText(task ?? "", plan, host) : undefined);
    }
    if (pick.start === "schedule") {
      // when (a day, then a time), then where (a folder Claude trusts; the dialog's: picked already)
      const day = await this.host.pick(
        laterDays(new Date()).map((label, i) => ({ label, day: i })),
        { title: "Start it later, on…", placeHolder: "the day it starts" },
      );
      if (!day) return;
      const next = new Date();
      next.setHours(next.getHours() + 1, 0, 0, 0);
      const nine = new Date(next);
      nine.setHours(9, 0, 0, 0);
      const e = `e.g. ${clockText(new Date(2026, 0, 1, 14, 30).getTime())}`; // (on the Clock setting's clock)
      const clock = await this.host.input({
        title: `Start it later: ${day.label}, at…`,
        prompt: `The time it starts, ${e}. It starts in the background then (or as soon as ${wordsFor(this.host).starters} runs again).`,
        value: clockText((day.day === 0 && next.getDate() === new Date().getDate() ? next : nine).getTime()),
        validateInput: (v) => (laterAt(day.day, v, new Date()) ? null : `A time still to come, ${e}`),
      });
      if (!clock) return;
      let folder: string;
      if (pick.folder) {
        folder = pick.folder.path;
        if (pick.choose === "check" && !(await this.trustedToQueue(group, folder))) return;
      } else {
        const trusted = folders.filter(canTrust);
        type Where = PickItem & { folder?: Project; choose?: boolean };
        const where = await this.host.pick<Where>(
          [...trusted.map((f) => ({ label: label(f), folder: f })), ...(host ? [] : [{ label: "$(folder-opened) Choose folder…", description: "one Claude trusts already", choose: true }])],
          { title: `Start it ${day.day === 0 ? "today" : day.day === 1 ? "tomorrow" : `on ${day.label}`} at ${clock.trim()}, in…`, placeHolder: "the folder it starts in (one Claude trusts already)" },
        );
        if (!where) return;
        folder = where.folder?.path ?? "";
        if (unknown.has(folder) && !(await this.trustedToQueue(group, folder))) return;
        if (where.choose) {
          const picked = await this.host.choose({ kind: "folder", defaultPath: os.homedir(), openLabel: "Queue It Here" });
          if (!picked?.length) return;
          folder = picked[0];
        }
      }
      const at = laterAt(day.day, clock, new Date());
      if (!at) return this.fail("That time has passed: pick one still to come.");
      if (task && task === this.unsentTask) this.unsentTask = ""; // (every question answered: it goes)
      const answer = await this.backend.action("jump.py", [
        "--queue", group.chatProfile, "--cwd", folder || "~", "--at", String(at), "--scheduled",
        ...(task ? ["--prompt", task] : []), ...(plan ? ["--plan", plan.slug, "--plan-profile", plan.profileDir] : []),
        ...(host ? ["--host", host] : []), "--account", group.title, ...opts, ...this.settings.configDirArgs(),
      ]);
      if (this.report(answer, "Couldn't queue it")) this.dash.setActionInfo(answer.message);
      return this.refresh();
    }
    if (pick.choose === "check" && pick.folder) {
      // (a folder this window has open whose trust isn't known, or the dialog's chosen one: a background chat can't ask)
      if (pick.start === "queue" && !(await this.trustedToQueue(group, pick.folder.path))) return;
      if (pick.start === "background") {
        const checked = await this.checkTrust(group, pick.folder.path, "Trust It, Start in the Background");
        if (!checked) return;
        if (!checked.trusted) {
          this.dash.setActionInfo(`Claude doesn't trust ${checked.short} yet: this chat opens in a terminal, where it asks.`);
          pick = { label: "", start: "terminal", folder: { path: checked.path, short: checked.short, trusted: false } as Project };
        }
      }
    }
    let folder = pick.folder?.path ?? "";
    if (pick.choose === "dialog") {
      // (a host's is offered only for the window's own, canBrowse: the dialog browses the host from its home folder)
      const defaultPath = host ? folderOf(home) : os.homedir();
      const openLabel = pick.start === "queue" ? "Queue It Here" : "Start Chat Here";
      const picked = await this.host.choose({ kind: "folder", onRemote: !!host, ...(defaultPath ? { defaultPath } : {}), openLabel });
      if (!picked?.length) return;
      folder = picked[0];
    } else if (pick.choose === "type") {
      const remoteHome = folderOf(home);
      const typed = await this.host.input({
        prompt: `Folder ${hostWhere(host ?? "")}`,
        placeHolder: "/home/you/project",
        validateInput: (v) => (!v.trim() || typedFolder(v, remoteHome) ? null : "The folder's full path, e.g. /home/you/project or ~/project"),
      });
      const typedPath = typedFolder(typed ?? "", remoteHome);
      if (!typedPath) return;
      folder = typedPath;
    }
    if (task && task === this.unsentTask) this.unsentTask = ""; // (every question answered: it goes)
    const taskArgs = [...(task ? ["--prompt", task] : []), ...(plan ? ["--plan", plan.slug, "--plan-profile", plan.profileDir] : [])];
    if (pick.start === "queue") {
      const reset = limitReset(group, Date.now());
      if (!reset) return this.fail("The usage limit has reset already: start it now instead.");
      const answer = await this.backend.action("jump.py", [
        "--queue", group.chatProfile, "--cwd", folder || "~", "--at", String(Math.round(reset.at + 60000)), ...taskArgs,
        ...(host ? ["--host", host] : []), "--account", group.title, ...opts, ...this.settings.configDirArgs(),
      ]);
      if (this.report(answer, "Couldn't queue it")) this.dash.setActionInfo(answer.message);
      return this.refresh();
    }
    if (pick.start === "background") {
      const answer = host
        ? await this.backend.action("remote.py", ["--task", host, group.chatProfile, folder || "~", ...(task ? ["--prompt", task] : []), ...(plan ? ["--plan", plan.slug, plan.profileDir] : []), ...opts, "--bg"], 120000)
        : await this.backend.action("jump.py", ["--new-chat", group.chatProfile, ...(folder ? ["--cwd", folder] : []), "--bg", ...taskArgs, ...opts, ...this.settings.configDirArgs()], 120000);
      if (this.report(answer, "Couldn't start it in the background")) this.dash.setActionInfo(answer.message);
      return this.refresh(host);
    }
    // In a terminal: the widget's way (your desktop's terminal; an SSH host's
    // chat in one running ssh there, as remote.py opens it), or VS Code's
    const system = this.settings.openIn() === "system";
    if (system && !host) {
      const args = ["--new-chat", group.chatProfile, ...(folder ? ["--cwd", folder] : ["--choose-folder"]), ...taskArgs, ...opts, ...this.settings.configDirArgs()];
      this.report(await this.backend.action("jump.py", args, 600000), "Couldn't open a new chat");
      return;
    }
    let command: string | undefined;
    if (hasTask) {
      const answer = host
        ? await this.backend.action("remote.py", ["--task", host, group.chatProfile, folder || "~", ...(task ? ["--prompt", task] : []), ...(plan ? ["--plan", plan.slug, plan.profileDir] : []), ...opts, ...(system ? [] : ["--print-command"])])
        : await this.backend.action("talpy_den.py", ["--task-command", folder || os.homedir(), "--profile", group.chatProfile, ...taskArgs, ...opts, ...this.settings.configDirArgs()]);
      if (!this.report(answer, "Couldn't start it") || system) return;
      command = answer.command;
    } else {
      // (the backend's command ends with claude itself: its options go after it)
      const plain = pick.folder?.newChatCommand ?? (chat ? inFolder(folder, chat) : undefined);
      command = plain ? plain + opts.map((w) => " " + shellQuote(w)).join("") : undefined;
    }
    if (command && host && system) return void this.report(await this.backend.action("remote.py", ["--open", host, command]), "Couldn't open a new chat");
    if (command) await this.inTerminal(`new|${Date.now()}`, plan ? plan.title : "new chat", command, this.place(host));
  }

  // A new chat in a folder this window has open (the empty Talpy Chat view's button, by the folder's URI; the
  // first one without it): on the default account of the machine it's on, at once (newChat's here)
  async newChatHere(uri?: string): Promise<void> {
    const host = this.dash.currentHost;
    const open = windowFolders(this.host.workspaceFolders(), host, host);
    const folder = uri ? open.find((f) => f.uri === uri) : open[0];
    const group = defaultGroup(claudeGroups(machineStatus(this.dash.state(), host)?.groups ?? []));
    if (!folder || !group) return this.newChat();
    return this.newChat(group.id, host, undefined, undefined, undefined, folder.path);
  }

  // ---------------------------------------------------------------- new chat with another coding agent

  // The agents you added (talpyDen.agents, as it's set: the registry's ids)
  private addedAgents(): string[] {
    const added = this.host.settings.get<unknown>("agents", []);
    return Array.isArray(added) ? added.filter((x): x is string => typeof x === "string" && x.length > 0) : [];
  }

  // New Chat…'s search for other coding agents (agents/acp/offers.ts), on this computer and each host or container
  // shown (group: an agent's group's +, that agent there alone): those you added, else the featured ones it finds;
  // ready unless it said it wants a sign-in there (the agents' host, if it's made: never made for this)
  private agentSearch(group?: AcpAgentId, host?: string): AgentSearch {
    const code = offersCode();
    const { agents, listed } = group && host !== undefined ? { agents: [group], listed: new Set([group]) } : code.offeredAgents(this.addedAgents(), group);
    const machines = group && host !== undefined ? [host] : ["", ...this.dash.answeringHosts()];
    return new code.AgentSearch(agents, listed, machines, {
      env: this.agentEnv ?? helperEnv(process.env),
      backendJson: (argv, ms) => this.backend.helperJson(argv, ms),
      signedOut: (m, agent) => this.agentsIfMade?.()?.authState(m, agent).signedIn === false,
    });
  }

  // VS Code's New Chat…, before Claude's steps: which agent, where one is offered (one you added, or one found before,
  // its last answer: offers.ts); else Claude's steps as they are, the search run behind them (once they're up: its
  // code loaded then) for the next New Chat…. No Claude account: it waits for an agent to offer, else says there's
  // none. "claude": Claude's steps; null: done (another agent's chat, or cancelled)
  private async agentFirst(): Promise<"claude" | null> {
    const state = this.dash.state();
    const claude = claudeGroups(allGroups(state.status, state.hosts)).length > 0;
    const added = this.addedAgents().length > 0;
    if (claude && !added && !agentsLoaded()) {
      setImmediate(() => this.disposed || this.agentSearch().stop());
      return "claude";
    }
    const search = this.agentSearch();
    try {
      if (!claude && !search.offers().length)
        await this.host.progress({ where: "window", title: "Looking for coding agents…" }, () => search.until(() => search.offers().length > 0));
      if (this.disposed) return null;
      if (!search.offers().length) {
        if (claude) return "claude";
        this.fail(NO_ACCOUNT);
        return null;
      }
      const picked = await this.pickAgent(search, claude);
      if (!picked || picked === "claude") return picked ?? null;
      await this.newAgentChat(search, picked);
      return null;
    } finally {
      search.stop();
    }
  }

  // The Agent step: Claude (with an account), then each agent offered, why where it can't start (not installed, sign
  // in first, still looked for), filled in as machines answer (busy till they all have); "claude", or the agent picked
  private pickAgent(search: AgentSearch, claude: boolean): Promise<AcpAgentId | "claude" | undefined> {
    type Item = PickItem & { agent: AcpAgentId | "claude" };
    const qp = this.host.quickPick<Item>({ placeHolder: "New chat with which agent?" });
    const words: Record<AgentState, string> = { ready: "", signIn: "sign in first", looking: "looking…", missing: "not installed" };
    const build = () => {
      const items: Item[] = claude ? [{ label: "Claude", agent: "claude" }] : [];
      for (const o of search.offers()) {
        if (items.some((i) => i.agent === o.agent)) continue;
        const why = words[search.stateOf(o.agent)];
        items.push({ label: o.name, ...(why ? { description: why } : {}), agent: o.agent });
      }
      livePick(qp, items, (a, b) => a.agent === b.agent, search.busy);
    };
    qp.keepScrollPosition = true;
    build();
    const heard = search.onDidChange(build);
    return new Promise<AcpAgentId | "claude" | undefined>((resolve) => {
      qp.onDidAccept(() => resolve((qp.selectedItems[0] ?? qp.activeItems[0])?.agent));
      qp.onDidHide(() => resolve(undefined));
      qp.show();
    }).finally(() => {
      heard.dispose();
      qp.dispose();
    });
  }

  // VS Code's New Chat… with another coding agent: where it starts, under each machine it's ready on its folders
  // (agentFolders) and a folder of your own, Sign In… where it said it wants one, filled in as machines answer; a task
  // to start with first, if you like (asked, then this list again with it). One ready nowhere isn't listed: still
  // looked for, that's waited for; then it says why (Sign In… where it wants one)
  private async newAgentChat(search: AgentSearch, agent: AcpAgentId, task?: string): Promise<void> {
    if (!search.knows(agent)) return this.fail("Talpy Den doesn't know that agent.");
    const name = search.nameOf(agent);
    if (search.stateOf(agent) === "looking")
      await this.host.progress({ where: "window", title: `Looking for ${name}…` }, () => search.until(() => search.stateOf(agent) !== "looking"));
    if (this.disposed) return;
    const now = search.stateOf(agent);
    if (now === "missing") return void this.host.message("info", noLinks(search.missingText(agent)));
    if (now === "signIn") {
      const o = search.offers().find((x) => x.agent === agent && x.why === SIGN_IN_FIRST)!;
      const signIn = "Sign In…";
      const said = await this.host.message("info", noLinks(`Sign in to ${name}${o.machine ? ` ${hostWhere(o.machine)}` : ""} first.`), {}, signIn);
      return said === signIn ? this.agentSignInThere(o) : undefined;
    }
    type Where = PickItem & { go?: "task" | "start" | "signIn"; offer?: AgentOffer; folder?: string; choose?: "dialog" | "type" };
    const qp = this.host.quickPick<Where>({
      title: task ? `“${task.length > 60 ? task.slice(0, 59) + "…" : task}” with ${name}` : undefined,
      placeHolder: task ? "Start it in…" : `New chat with ${name} in…`,
    });
    const build = () => {
      const offers = search.offers().filter((o) => o.agent === agent && (o.ready || o.why === SIGN_IN_FIRST));
      const items: Where[] = [];
      if (task === undefined && offers.some((o) => o.ready))
        items.push({ label: "$(sparkle) Start with a task…", description: "say what it should do: it starts right away", go: "task" });
      for (const o of offers) {
        items.push({ label: o.machine ? hostLabel(o.machine) : "This computer", separator: true });
        if (!o.ready) {
          items.push({ label: `$(sign-in) Sign in to ${name}…`, go: "signIn", offer: o });
          continue;
        }
        const { folders, open, homeDir, canBrowse } = this.agentFolders(o.machine);
        for (const f of folders) items.push({ label: `$(folder) ${f.short}${open.includes(f.path) ? "  (open here)" : ""}`, go: "start", offer: o, folder: f.path });
        if (o.machine && homeDir) items.push({ label: "$(home) Home folder (~)", go: "start", offer: o, folder: homeDir });
        items.push(canBrowse ? { label: "$(folder-opened) Choose folder…", go: "start", offer: o, choose: "dialog" }
                             : { label: "$(edit) Type a folder…", go: "start", offer: o, choose: "type" });
      }
      const same = (a: Where, b: Where) => a.label === b.label && a.go === b.go && a.offer?.machine === b.offer?.machine;
      livePick(qp, items, same, search.busy);
    };
    qp.keepScrollPosition = true;
    build();
    const heard = search.onDidChange(build);
    const pick = await new Promise<Where | undefined>((resolve) => {
      qp.onDidAccept(() => resolve(qp.selectedItems[0] ?? qp.activeItems[0]));
      qp.onDidHide(() => resolve(undefined));
      qp.show();
    }).finally(() => {
      heard.dispose();
      qp.dispose();
    });
    const o = pick?.offer;
    if (pick?.go === "task") {
      const text = await this.host.input({
        title: `New chat with ${name}`,
        prompt: `What should ${name} do? The chat starts with it.`,
        placeHolder: "e.g. Fix the flaky test in tests/test_parser.py",
        value: this.unsentTask,
        ignoreFocusOut: true,
      });
      if (!text?.trim()) return;
      this.unsentTask = text.trim();
      return this.newAgentChat(search, agent, text.trim());
    }
    if (!o || !pick?.go) return;
    if (pick.go === "signIn") return this.agentSignInThere(o);
    let folder = pick.folder ?? "";
    const homeDir = this.agentFolders(o.machine).homeDir;
    if (pick.choose === "dialog") {
      const picked = await this.host.choose({ kind: "folder", onRemote: !!o.machine, ...(homeDir ? { defaultPath: homeDir } : {}), openLabel: "Start Chat Here" });
      if (!picked?.length) return;
      folder = picked[0];
    } else if (pick.choose === "type") {
      const typed = await this.host.input({
        prompt: `Folder ${hostWhere(o.machine)}`,
        placeHolder: "/home/you/project",
        validateInput: (v) => (!v.trim() || typedFolder(v, homeDir) ? null : "The folder's full path, e.g. /home/you/project or ~/project"),
      });
      folder = typedFolder(typed ?? "", homeDir) ?? "";
      if (!folder) return;
    }
    return this.startAgentChat(o, folder, task ?? "");
  }

  // A machine's folders for another agent's new chat: those this window has open there, then Claude's recent ones
  // there (its accounts', each once), the home folder apart (homeDir: "" where it isn't known); canBrowse: a folder
  // there can be chosen in the folder dialog (else typed)
  private agentFolders(machine: string): { folders: Project[]; open: string[]; homeDir: string; canBrowse: boolean } {
    const state = this.dash.state();
    const host = machine || undefined;
    const groups = claudeGroups(allGroups(state.status, state.hosts)).filter((g) => (g.host ?? "") === machine);
    const homeDir = host ? (groups.map((g) => folderOf(g.homeChatCommand ?? "")).find((h) => !!h) ?? "") : os.homedir();
    const open = windowFolders(this.host.workspaceFolders(), host, this.dash.currentHost).map((f) => f.path);
    const seen = new Set<string>();
    const folders = [...open.map((path) => ({ path, short: tildeFolder(path, homeDir) })), ...groups.flatMap((g) => g.projects)]
      .filter((f) => !!f.path && f.short !== "~" && !seen.has(f.path) && (seen.add(f.path), true));
    return { folders, open, homeDir, canBrowse: !host || host === this.dash.currentHost };
  }

  // An agent on a machine as the dialog's account list offers it in Claude's place: the machine (its label), its folders
  // (agentFolders), Talpy Chat alone, now alone; why it isn't ready, as an account says why no chat can start there
  private agentAccount(o: AgentOffer): NewChatAccount {
    const { folders, open, homeDir, canBrowse } = this.agentFolders(o.machine);
    const label = o.machine ? hostLabel(o.machine) : "This computer";
    const shown = (path: string, short: string, note = ""): NewChatFolder => ({ path, short, talpy: "", background: false, ...(note ? { note } : {}) });
    return {
      label, where: o.machine ? hostWhere(o.machine) : "", machine: label,
      folders: folders.map((f) => shown(f.path, f.short, open.includes(f.path) ? "open here" : "")),
      home: homeDir ? shown(homeDir, "~") : null,
      other: canBrowse ? "choose" : "type",
      homeDir, otherTalpy: "", otherBackground: false,
      places: [{ place: "talpy", hint: "It starts now, Talpy Chat open on it", task: "It starts now with the task, Talpy Chat open on it" }],
      off: [], blocked: o.why, needsTask: "", limit: "", later: false,
    };
  }

  // A chat with another coding agent on its machine, in a folder there, with the task (or none): the agents' host
  // (made now) starts the agent's own command found there, then the chat, and Talpy Chat opens on it. A start the
  // agent refuses for a sign-in offers its ways (Sign In…); any other failure is said, never logged (it may hold the
  // agent's words)
  private async startAgentChat(o: AgentOffer, cwd: string, task: string): Promise<void> {
    if (!this.panes) return void this.host.message("info", TALPY_CHAT_ONLY);
    const acp = this.agents?.();
    if (!acp) return this.fail(AGENTS_GONE);
    const { launchOf } = require("./agents/acp/find") as typeof import("./agents/acp/find");
    const { registryAgent } = require("./agents/acp/registry") as typeof import("./agents/acp/registry");
    const { machineOf } = require("./agents/acp/machine") as typeof import("./agents/acp/machine");
    const a = registryAgent(registryIdOf(o.agent));
    const launch = a && o.found ? launchOf(a, o.found, undefined) : null;
    if (!launch) return this.fail(`${o.name} isn't installed ${o.machine ? hostWhere(o.machine) : "on this computer"}.`);
    const r = await this.host.progress({ where: "window", title: `Starting ${o.name}…` },
      () => acp.start({ machine: machineOf(o.machine), agent: o.agent, cwd, launch, ...(task ? { text: task } : {}) }));
    if (this.disposed) return;
    if (!r.ok) {
      if (!r.signIn?.length) return this.failSaying(r.message, `Couldn't start a chat with ${o.name}.`);
      const signIn = "Sign In…";
      if ((await this.host.message("warning", noLinks(r.message), {}, signIn)) === signIn) await this.signInWith(o, r.signIn);
      return;
    }
    if (task && task === this.unsentTask) this.unsentTask = ""; // (it started with it)
    const chat = acp.chat(r.key);
    if (!chat || !this.panes) return;
    const { sessionOf } = require("./agents/acp/status") as typeof import("./agents/acp/status");
    this.openAgentChat(chatRefOf(sessionOf(chat, Date.now()), o.machine || undefined));
  }

  // New Chat…'s Sign In… for an agent on a machine where it said it wants one: its ways there, as its process offered
  // them
  private async agentSignInThere(o: AgentOffer): Promise<void> {
    const acp = this.agents?.();
    if (!acp) return this.fail(AGENTS_GONE);
    const { machineOf } = require("./agents/acp/machine") as typeof import("./agents/acp/machine");
    return this.signInWith(o, acp.signInActions(machineOf(o.machine), o.agent));
  }

  // One of an agent's ways to sign in on its machine (a list when it offers several), run as its sign-in runs them
  // (agentSignIn)
  private async signInWith(o: AgentOffer, ways: readonly AuthAction[]): Promise<void> {
    if (!ways.length) return this.fail(`${o.name} offers no way to sign in ${o.machine ? hostWhere(o.machine) : "on this computer"}.`);
    const way = ways.length === 1 ? ways[0] : (await this.host.pick(ways.map((w) => ({ label: w.label, way: w })), {
      title: `Sign in to ${o.name}${o.machine ? ` ${hostWhere(o.machine)}` : ""}`, placeHolder: "How to sign in",
    }))?.way;
    if (way) await this.agentSignIn(o.agent, way.methodId, o.machine || undefined);
  }

  // Whether Claude trusts a folder, for a chat that starts in the background (picked in the dialog, or one
  // this window has open that no chat ran in yet): a background chat can't ask, so one it doesn't trust,
  // whose trust Claude keeps, is asked about here in the words of Claude's own question (jump.py
  // trust_question), and yes is kept where Claude keeps it (--trust-folder). Its path and short name as
  // the backend has them, and whether Claude trusts it now; undefined: cancelled, or it failed (said)
  private async checkTrust(group: Group, folder: string, yes: string, terminal = true): Promise<{ path: string; short: string; trusted: boolean } | undefined> {
    const answer = await this.backend.action("jump.py", ["--pick-folder", group.chatProfile, "--cwd", folder, ...this.settings.configDirArgs()]);
    if (!this.report(answer, "Couldn't open a new chat")) return;
    const where = { path: String(answer.path ?? folder), short: String(answer.short ?? folder) };
    let trusted = answer.trusted === true;
    if (!trusted && typeof answer.trustQuestion === "string" && answer.trustQuestion) {
      const inTerminal = "Open in a Terminal";
      const choice = await this.host.message("warning", `Trust ${where.short}?`, { modal: true, detail: answer.trustQuestion }, yes, ...(terminal ? [inTerminal] : []));
      if (!choice) return;
      if (choice === yes) {
        const done = await this.backend.action("jump.py", ["--trust-folder", group.chatProfile, "--cwd", where.path, ...this.settings.configDirArgs()]);
        if (!this.report(done, `Couldn't trust ${where.short}`)) return;
        trusted = true;
      }
    }
    return { ...where, trusted };
  }

  // A task queued for later in a folder whose trust isn't known: trusted now (asked), else not queued (said)
  private async trustedToQueue(group: Group, folder: string): Promise<boolean> {
    const checked = await this.checkTrust(group, folder, "Trust It, Queue It", false);
    if (checked && !checked.trusted)
      this.fail(`Claude doesn't trust ${checked.short} yet, and a background chat can't ask: start a chat there in a terminal once.`);
    return !!checked?.trusted;
  }

  // The model, effort and permission mode new chats start with: picked, and kept for the next ones
  private async pickChatOptions(): Promise<void> {
    const model = await this.host.pick(
      MODELS.map(([value, label]) => ({ label, value, description: value === this.settings.newChatModel() ? "now" : "" })),
      { title: "New chats start with the model…", placeHolder: "the model (claude --model; /model changes it in the chat)" },
    );
    if (!model) return;
    const effort = await this.host.pick(
      EFFORTS.map(([value, label]) => ({ label, value, ...effortDetail(value), description: value === this.settings.newChatEffort() ? "now" : "" })),
      { title: `…${model.label}, with the reasoning effort…`, placeHolder: "how hard it thinks (claude --effort; /effort changes it in the chat)" },
    );
    if (!effort) return;
    const mode = await this.host.pick(
      MODES.map(([value, label, detail]) => ({ label, value, detail, description: value === this.settings.newChatMode() ? "now" : "" })),
      {
        title: `…${model.label} and ${effortWords(effort.value, effort.label).toLowerCase()}, in the permission mode…`,
        placeHolder: "how freely it may act (claude --permission-mode; Shift+Tab changes it in the chat)",
      },
    );
    if (!mode) return;
    await this.settings.setChatOptions(model.value, effort.value, mode.value);
  }

  // Remote Control on or off in a background chat (its row's remoteSwitch): pane.py
  // --remote-control types Claude's /remote-control into it (here, on an SSH host or in a
  // container), also while Claude works, never while it waits for you. One at a time a chat: a
  // second click while the first is on its way does nothing (it would open Claude's dialog). say:
  // what came of it is said here (a row's button), else only returned (Talpy Chat says it)
  private rcAsked = new Set<string>();
  async remoteControl(chat: ChatRef, on: boolean, say = true): Promise<{ ok: boolean; message: string }> {
    if (this.demoOnly()) return { ok: false, message: "Demo mode: these chats are made up" };
    if (!chat.remoteSwitch) return { ok: false, message: "Talpy Den turns Remote Control on and off in a running background chat" };
    const id = chat.chatId || chat.sessionId;
    const key = `${chat.host ?? ""}|${chat.profileDir}|${id}`;
    if (this.rcAsked.has(key)) return { ok: false, message: "Talpy Den is at it already" };
    this.rcAsked.add(key);
    try {
      const r = await this.backend.pane(["--remote-control", id, ...(chat.sessionId && chat.sessionId !== id ? ["--session", chat.sessionId] : []),
        ...(on ? [] : ["--off"]), ...(chat.profileDir ? ["--profile", chat.profileDir] : []), ...(chat.host ? ["--host", chat.host] : this.settings.configDirArgs())],
        chat.host ? 60000 : 20000);
      const answer = { ok: !!r.ok, message: String(r.message ?? "") };
      if (say && this.report({ ok: answer.ok, message: answer.message }, "Remote Control")) this.dash.setActionInfo(answer.message);
      // (a failure as the row's says it: Talpy Chat shows it under its box)
      return answer.ok ? answer : { ok: false, message: `Remote Control: ${answer.message}` };
    } finally {
      this.rcAsked.delete(key);
      this.refresh(chat.host);
    }
  }

  // A background chat's permission mode, picked from its mode tag (modeSwitch): pane.py --set-options
  // --permission-mode (here, on an SSH host or in a container). One that runs has it at once (Talpy Den presses
  // Shift+Tab in it till Claude says it, also while it works); one at rest from its next message. Bypass permissions
  // isn't offered (Claude offers it only in a chat started with it allowed). One at a time a chat: a second pick
  // while the first is on its way does nothing
  private modeAsked = new Set<string>();
  async pickMode(chat: ChatRef): Promise<ActResult> {
    if (this.demoOnly()) return NOT_DONE;
    const row = machineStatus(this.dash.state(), chat.host)?.groups.flatMap((g) => g.sessions ?? []).find((s) => s.key === chat.key);
    if (!modeSwitch(row ?? chat)) return this.outcome({ ok: false, message: "in its terminal, Shift+Tab changes it" }, "Permission mode");
    const now = row?.peek?.mode ?? "";
    const items = MODES.filter(([value]) => (MODE_PICKS as readonly string[]).includes(value))
      .map(([value, , detail]) => ({ label: modeText(value), value, detail, description: value === now ? "now" : "" }));   // (as its tag says them)
    const running = (row ?? chat).pid != null;
    const pick = await this.host.pick(items, {
      title: `Permission mode of “${chat.name}”`,
      placeHolder: running ? "it changes at once, also while Claude works (Shift+Tab in the chat)" : "from its next message",
    });
    if (!pick || pick.value === now) return DONE;
    const id = chat.chatId || chat.sessionId;
    const key = `${chat.host ?? ""}|${chat.profileDir}|${id}`;
    if (this.modeAsked.has(key)) return DONE;
    this.modeAsked.add(key);
    try {
      const r = await this.backend.pane(["--set-options", id, "--permission-mode", pick.value, ...(chat.profileDir ? ["--profile", chat.profileDir] : []),
        ...(chat.host ? ["--host", chat.host] : this.settings.configDirArgs())], chat.host ? 60000 : 30000);
      const answer = { ok: !!r.ok, message: String(r.message ?? (r.ok ? "" : "That didn't work")) };
      if (answer.ok && answer.message) this.dash.setActionInfo(`${chat.name}: ${answer.message}`);
      return this.outcome(answer, "Permission mode");
    } finally {
      this.modeAsked.delete(key);
      this.refresh(chat.host);
    }
  }

  // Its page on claude.ai/code (only a claude.ai/code session's: remoteControlPage)
  async openRemoteControl(chat: ChatRef): Promise<void> {
    const page = remoteControlPage(chat.remoteControl);
    if (page) await this.host.openExternal(page);
  }

  // The chat that keeps going a row is, for a stop, an interrupt or a hide of it (jump.py and
  // remote.py --kept): a stop of yours is you taking over, so it goes on after its next usage limit only
  keptArgs(chat: ChatRef): string[] {
    const kept = keptChat(this.dash.state().status, chat.chatId || chat.sessionId, chat.host);
    return kept ? ["--kept", kept.chat] : [];
  }

  // A chat that keeps going stopped another way (Ctrl+C typed in its terminal, a host's stop command): said
  async userStopped(chat: ChatRef): Promise<void> {
    const kept = keptChat(this.dash.state().status, chat.chatId || chat.sessionId, chat.host);
    if (kept) await this.backend.action("jump.py", ["--user-stopped", kept.chat, ...(chat.host ? ["--host", chat.host] : []), ...this.settings.configDirArgs()]);
  }

  // A chat keeps going until you switch it off (after every usage limit, on by itself
  // when that resets), or not any more (a go-on of it that's queued already
  // stays: that one is cancelled on its own). An SSH host's or a container's
  // is kept here too, and goes on from here over ssh
  async keepGoing(chat: ChatRef, on: boolean): Promise<ActResult> {
    if (this.demoOnly()) return NOT_DONE;
    const id = chat.chatId || chat.sessionId;
    const host = chat.host ? ["--host", chat.host] : [];
    const answer = await this.backend.action(
      "jump.py",
      on
        ? ["--keep-going", id, "--profile", chat.profileDir, ...(chat.cwd ? ["--cwd", chat.cwd] : []), "--name", chat.name, ...host, ...this.settings.configDirArgs()]
        : ["--keep-off", id, ...host, ...this.settings.configDirArgs()],
    );
    const done = this.outcome(answer, on ? "It can't keep going" : "Couldn't change it");
    if (done.ok) this.dash.setActionInfo(answer.message);
    this.refresh();
    return done;
  }

  // A chat a usage limit stopped goes on by itself at `at` (a minute after
  // the limit resets): queued, then started like a queued task (jump.py
  // --queue-continue; an SSH host's goes on there, over ssh). keep: it goes
  // on after every later limit too, until you switch it off (an SSH host's too)
  async queueContinue(chat: ChatRef, at: number, account: string, keep = false): Promise<ActResult> {
    if (this.demoOnly()) return NOT_DONE;
    const answer = await this.backend.action("jump.py", [
      "--queue-continue", chat.chatId || chat.sessionId, "--profile", chat.profileDir, "--at", String(Math.round(at)),
      ...(chat.cwd ? ["--cwd", chat.cwd] : []), "--name", chat.name, ...(chat.host ? ["--host", chat.host] : []),
      ...(keep ? ["--keep"] : []), "--account", account, ...this.settings.configDirArgs(),
    ]);
    const done = this.outcome(answer, "Couldn't queue it");
    if (done.ok) this.dash.setActionInfo(answer.message);
    this.refresh();
    return done;
  }

  // A chat or a plan starred (its account lists it under Starred, however
  // old it is), or not any more; an SSH host's stars are kept here too. An agent's chat's, by its profile and id
  // (markIdOf: "acp:…|<id>", "acp:" first as no Claude chat's id is), are in this computer's status whatever its host:
  // agentStars
  async star(kind: "chats" | "plans", id: string, host: string | undefined, on: boolean): Promise<ActResult> {
    if (this.demoOnly()) return NOT_DONE;
    const flag = kind === "plans" ? (on ? "--star-plan" : "--unstar-plan") : on ? "--star" : "--unstar";
    const done = this.outcome(await this.backend.action("jump.py", [flag, id, ...(host ? ["--host", host] : []), ...this.settings.configDirArgs()]), "Couldn't star it");
    this.refresh(kind === "chats" && isAcp(id as AgentId) ? undefined : host);
    return done;
  }

  // A chat's colour (null: none) and Notify me (off: it never notifies, whatever the settings say), only what's
  // given: kept beside its star (jump.py --mark), an SSH host's chat's here too. They're in this computer's status,
  // whatever the chat's host: that's the check asked for after
  async mark(chat: ChatRef, change: { color?: ChatColor | null; notify?: boolean }): Promise<ActResult> {
    if (this.demoOnly()) return NOT_DONE;
    const answer = await this.backend.action("jump.py", [
      "--mark", markIdOf(chat),
      ...(change.color !== undefined ? ["--color", change.color ?? "none"] : []),
      ...(change.notify !== undefined ? ["--notify", change.notify ? "on" : "off"] : []),
      ...(chat.host ? ["--host", chat.host] : []), ...this.settings.configDirArgs(),
    ]);
    const done = this.outcome(answer, "Couldn't change it");
    void this.dash.refresh(true);
    return done;
  }

  // A chat that needs you put aside (Mark as done, Snooze: what it had said then, and a snooze's end; holds.ts), or
  // needing you again (null), kept with its marks (jump.py --mark --hold), an SSH host's chat's here too
  async hold(chat: ChatRef, hold: { kind: "done" | "snooze"; until: number | null; said: string; ask: string | null } | null): Promise<ActResult> {
    if (this.demoOnly()) return NOT_DONE;
    const answer = await this.backend.action("jump.py", [
      "--mark", markIdOf(chat),
      ...(hold ? ["--hold", hold.kind, ...(hold.until !== null ? ["--until", String(hold.until)] : []), "--said", hold.said,
                  ...(hold.ask ? ["--ask", hold.ask] : [])] : ["--hold", "none"]),
      ...(chat.host ? ["--host", chat.host] : []), ...this.settings.configDirArgs(),
    ]);
    const done = this.outcome(answer, "Couldn't change it");
    void this.dash.refresh(true);
    return done;
  }

  // A queued task: cancelled (it doesn't start)
  async unqueue(id: string): Promise<void> {
    if (this.demoOnly()) return;
    this.report(await this.backend.action("jump.py", ["--unqueue", id, ...this.settings.configDirArgs()]), "Couldn't cancel it");
    this.refresh();
  }

  // A task's first prompt for a Claude Code chat tab (talpy_den.py:
  // plan_prompt): what you wrote, and the plan's text (an SSH host's fetched
  // over ssh)
  private async taskText(task: string, plan?: PlanItem, host?: string): Promise<string> {
    if (!plan) return task;
    let file = plan.path;
    if (host) {
      const answer = await this.backend.action("remote.py", ["--plan", host, plan.slug, plan.profileDir, "--no-open"]);
      if (!answer.ok || !isAgentRunFile(answer.file, agentRunsRoot(cacheDir(this.host.environment.variables)))) return `${task || "Implement this plan."}\n\n(The plan is ${plan.path} ${hostWhere(host)}.)`;
      file = answer.file;
    }
    let body = "";
    try {
      body = fs.readFileSync(file, "utf8").slice(0, 100000);
    } catch {
      return `${task || "Implement this plan."}\n\n(The plan is ${plan.path}.)`;
    }
    const home = os.homedir();
    const where = !host && plan.path.startsWith(home + "/") ? "~" + plan.path.slice(home.length) : plan.path;
    return `${task || "Implement this plan."}\n\nThe plan (saved as ${where}):\n\n${body.trim()}\n`;
  }

  // Claude's own login for an account that isn't logged in (its loginCommand:
  // `claude auth login` on the account's folder), in a terminal on its machine
  async login(groupId?: string, host?: string): Promise<void> {
    if (this.demoOnly()) return;
    const state = this.dash.state();
    const group = allGroups(state.status, state.hosts).find((g) => g.id === groupId && (g.host ?? "") === (host ?? ""));
    if (!group?.loginCommand) return this.fail(`Can't log in to ${group ? groupLabel(group) : "that account"} from here.`);
    await this.inTerminal(`login|${host ?? ""}|${group.id}`, `log in to ${group.name}`, group.loginCommand, this.place(host), { private: true });
  }

  // ---------------------------------------------------------------- coding agents

  // Signing in to a coding agent (agent: its id) on a machine (host: an SSH host or a container; none: this computer),
  // one of the ways its process there offered (AcpHost.signInActions, by methodId: what runs is the core's, never a
  // page's). The agents' host is asked for only here (made at that call).
  // - agent: the agent signs in itself (its browser opens); a link it asks to open meanwhile is shown first, to open.
  // - terminal: its command in Talpy Den's terminal for the machine (a host's or a container's as a chat's, closing
  //   once the command ended well, as a host's login does), after your yes to the command (shown with its control
  //   characters escaped) and the variables it sets ("… change how programs start" for those that do). The agent's
  //   processes there are retired as it opens and again as it closes (AcpHost.signIn), so its next start reads the
  //   new sign-in (the app's desktop terminal's end isn't seen: as it opens does).
  // - env: what to set (Talpy Den doesn't keep it).
  // A failure may hold the agent's words: said, never logged. Done in every case: a link shown meanwhile is declined
  // as this window's session ends (dispose), and the host's sign-in has a time limit.
  async agentSignIn(agent: string, methodId: string, host?: string): Promise<ActResult> {
    const id = agent as AgentId;
    if (this.demoOnly() || !isAcp(id)) return NOT_DONE;
    const acp = this.agents?.();
    if (!acp) {
      this.fail(AGENTS_GONE);
      return { ok: false, message: AGENTS_GONE };
    }
    // (loaded with the host: the registry's names; which variables change how programs start)
    const { agentInfo } = require("./agents/info") as typeof import("./agents/info");
    const { RISKY_ENV } = require("./agents/acp/consent") as typeof import("./agents/acp/consent");
    const name = agentInfo(id).name;
    const machine: Machine = host ? { kind: "remote", ident: host } : { kind: "here" };
    const a = acp.signInActions(machine, id).find((x) => x.methodId === methodId);
    if (!a) {
      const message = `${name} doesn't offer that sign-in any more.`;
      this.fail(message);
      return { ok: false, message };
    }
    if (a.kind === "terminal") {
      const names = Object.keys(a.env);
      const risky = names.filter((k) => RISKY_ENV.test(k));
      const sets = names.length
        ? `\n\nIt sets ${wordList(names)}.${risky.length ? ` ${wordList(risky)} ${risky.length === 1 ? "changes" : "change"} how programs start.` : ""}`
        : "";
      const run = "Run";
      const asked = await this.host.message("warning", `Sign in to ${name} in a terminal${host ? ` on ${hostLabel(host)}` : ""}?`,
        { modal: true, detail: `It runs:\n${showControls(a.shown)}${sets}` }, run);
      if (asked !== run || this.disposed) return NOT_DONE;
      const place = this.place(host);
      // (closes once its command ended well; stays when it didn't, with what it said: the line here for a host's)
      const line = place.kind === "ssh" ? terminalLine(place, a.shown, this.settings.python(), this.backend.codeDir, this.host.environment.variables) : a.shown;
      let terminal: TerminalHandle;
      try {
        terminal = await this.terminals.run(`agent-sign-in|${host ?? ""}|${id}|${a.methodId}`, "sign in", `${line} && exit`,
          place.kind === "ssh" ? { kind: "local" } : place, { private: true, agent: name });
      } catch (e) {
        const message = `Couldn't open a terminal: ${e instanceof Error ? e.message : String(e)}`;
        this.fail(message);
        return { ok: false, message };
      }
      const restart = (): void => void acp.signIn(machine, id, a);
      restart();
      if (!this.app) this.whenClosed(terminal, restart); // (the app's desktop terminal's end isn't seen)
      return DONE;
    }
    const r = await acp.signIn(machine, id, a, a.kind === "agent" ? (l) => this.signInLink(name, l) : undefined);
    if (this.disposed) return r; // (the window's gone)
    if (!r.ok) this.failSaying(r.message, `Signing in to ${name} didn't work.`);
    else if (a.kind === "agent") this.dash.setActionInfo(`Signed in to ${name}.`);
    else {
      this.dash.setActionInfo(r.message);
      if (!this.dash.isVisible()) void this.host.message("info", noLinks(r.message));
    }
    return r;
  }

  // A link an agent asks to open as it signs in (its device code's page, the code in its message): shown (its
  // message's lines as lines, any other control character escaped, as the link's), opened with your Open. Whether it
  // opened: not, once this window's session ended (dispose), whatever the window does with its prompt
  private async signInLink(name: string, l: SignInLink): Promise<boolean> {
    if (this.disposed) return false;
    const open = "Open";
    const message = l.message.split(/\r\n?|\n/).map(showControls).join("\n");
    const detail = [message, showControls(l.url)].filter(Boolean).join("\n\n");
    let gone!: () => void;
    const ended = new Promise<undefined>((done) => (gone = () => done(undefined)));
    this.linksShown.add(gone);
    try {
      const asked = await Promise.race([this.host.message("info", `${name} asks you to open a page to sign in.`, { modal: true, detail }, open), ended]);
      return asked === open && !this.disposed && (await this.host.openExternal(l.url));
    } finally {
      this.linksShown.delete(gone);
    }
  }

  // done once terminal closes (by you, or as its command ended); one listener for them all, made with the first and
  // let go of with the last
  private closing?: Disposable;
  private readonly onClosed = new Map<TerminalHandle, () => void>();
  private whenClosed(terminal: TerminalHandle, done: () => void): void {
    this.onClosed.set(terminal, done);
    this.closing ??= this.terminals.onDidClose((closed) => {
      const then = this.onClosed.get(closed);
      if (!then) return;
      this.onClosed.delete(closed);
      if (!this.onClosed.size) {
        this.closing?.dispose();
        this.closing = undefined;
      }
      then();
    });
  }

  private disposed = false;
  private readonly linksShown = new Set<() => void>(); // (a sign-in's link prompts shown: each declined at dispose)

  /** This window's session ended: a sign-in's link prompt still shown is declined, terminals' ends aren't waited for */
  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    for (const gone of [...this.linksShown]) gone();
    this.closing?.dispose();
    this.closing = undefined;
    this.onClosed.clear();
  }

  // With Talpy Chat picked in Open in: a chat that isn't running, or a background one no terminal shows
  private opensInTalpyChat(chat: ChatRef): boolean {
    const state = this.dash.state();
    const status = machineStatus(state, chat.host);
    const session = (status?.groups ?? []).flatMap((g) => g.sessions ?? []).find((s) => s.sessionId === chat.sessionId);
    return opensInTalpyChat({ kind: chat.kind, pid: chat.pid, attached: session?.attached ?? null }, this.settings.reopenIn(),
                            talpyPlace(state, chat.host), chat.host, this.claudeCodeFor(chat));
  }

  // There's a claude command on the machine (here, or that host) for chats in a terminal
  private cliOn(host?: string): boolean {
    const state = this.dash.state();
    return cliInstalled(host ? state.hosts.find((h) => h.name === host)?.result : state.status);
  }

  // The Claude Code extension's chat, offered for an account on this window's
  // machine: it starts in the window's folder, on the account its own
  // settings give it, which the menu names when it isn't the one picked. The
  // app's is VS Code's (newChatInVscode), offered as Plasma offers it: VS Code
  // is on this computer and its Claude on the account (an SSH host's also on
  // another one, which VS Code's Claude there switches to), in a folder you pick.
  private async panelChoice(group: Group): Promise<(PickItem & { panel?: true })[]> {
    const host = group.host;
    if (this.app) {
      const info = this.dash.claudeCodeInfo();
      const switches = !!host && !group.vscodeHere && group.configDir !== undefined;
      if (!info.available || !(claudeCodeHere(group, info) || switches)) return [];
      return [
        { label: "In VS Code", separator: true },
        { label: "$(comment-discussion) Claude Code chat tab", description: `in VS Code, in a folder you pick${this.panelThere(group)}`, panel: true },
      ];
    }
    const sameMachine = host ? host === this.dash.currentHost : !this.host.environment.remoteName;
    if (!sameMachine || !(await this.editor.claudePanelAvailable())) return [];
    const folder = this.host.workspaceFolders()[0]?.name;
    let note = folder ? `in ${folder}` : "in this window";
    if (host) {
      // (its other account: Claude Code there switches to it, panelChat)
      note += group.vscodeHere || group.configDir === undefined
        ? ` · the account Claude Code has ${hostWhere(host)}`
        : ` · switches Claude Code ${hostWhere(host)} to ${group.title}`;
    } else {
      const key = this.editor.localPanelProfileKey();
      if (!group.profileKeys.includes(key)) {
        const other = (this.dash.state().status?.groups ?? []).find((g) => g.profileKeys.includes(key));
        note += ` · it uses ${other ? other.title : key}, not ${group.title}`;
      }
    }
    return [
      { label: "In VS Code", separator: true },
      { label: "$(comment-discussion) Claude Code chat tab", description: note, panel: true },
    ];
  }

  // The app's Claude Code chat tab of an SSH host's account: which of its accounts VS Code's Claude Code there takes
  // ("" for this computer's)
  private panelThere(group: Group): string {
    const host = group.host;
    return !host ? "" : group.vscodeHere ? ` · the account Claude Code has ${hostWhere(host)}` : ` · switches Claude Code ${hostWhere(host)} to ${group.title}`;
  }

  // The app's Claude Code chat tab: VS Code's, in a folder picked here (one of the account's, or the dialog's on this
  // computer: the app has none open), as Plasma starts a new chat in VS Code (jump.py --new-chat --vscode; an SSH
  // host's --remote-new-vscode, its Claude first switched to the account when it's on another), the task typed in
  // there for you to send. chosen: the folder the New chat dialog picked (none asked here; its path "": the host's
  // home folder)
  private async newChatInVscode(group: Group, folders: Project[], label: (f: Project) => string, task?: string, plan?: PlanItem,
                                chosen?: { path: string }): Promise<void> {
    const host = group.host;
    let folder = chosen?.path ?? "";
    if (!chosen) {
      type Where = PickItem & { folder?: Project; choose?: boolean };
      const where = await this.host.pick<Where>(
        [...folders.map((f) => ({ label: label(f), folder: f })), ...(host ? [] : [{ label: "$(folder-opened) Choose folder…", choose: true }])],
        { title: `A Claude Code chat tab in VS Code, on ${host ? `${group.title} ${hostWhere(host)}` : group.title}, in…`, placeHolder: "The folder VS Code opens it in" },
      );
      if (!where) return;
      folder = where.folder?.path ?? "";
      if (where.choose) {
        const picked = await this.host.choose({ kind: "folder", defaultPath: os.homedir(), openLabel: "Start Chat Here" });
        if (!picked?.length) return;
        folder = picked[0];
      }
    }
    if (task && task === this.unsentTask) this.unsentTask = ""; // (every question answered: it goes)
    const taskArgs = [...(task ? ["--prompt", task] : []), ...(plan ? ["--plan", plan.slug, "--plan-profile", plan.profileDir] : [])];
    const answer = host
      ? await this.backend.action("jump.py", ["--remote-new-vscode", host, ...(folder ? ["--cwd", folder] : []),
                                              ...(group.vscodeHere ? [] : ["--account", group.configDir || "-"]), ...taskArgs], 120000)
      : await this.backend.action("jump.py", ["--new-chat", group.chatProfile, "--cwd", folder || os.homedir(), "--vscode", ...taskArgs,
                                              ...this.settings.configDirArgs()], 120000);
    this.report(answer, "Couldn't open a new chat in VS Code");
    this.refresh(host);
  }

  // prompt: typed into the new chat, for you to send
  private async panelChat(group?: Group, prompt?: string): Promise<void> {
    // On this window's SSH host, for another account than Claude Code's
    // there: it switches to that one first, and stays on it
    if (group?.host && !group.vscodeHere && group.configDir !== undefined) {
      if (!(await this.account.switchHost(group))) return;
      await new Promise((r) => setTimeout(r, 1500)); // (the Claude extension follows the setting within a second)
    }
    try {
      await this.editor.openPanelChat(prompt);
    } catch (e) {
      this.fail(`Couldn't open a Claude Code chat: ${e instanceof Error ? e.message : String(e)}`);
    }
  }

  // ---------------------------------------------------------------- SSH hosts

  // A host that wants a password (or a passphrase, a code, its host key
  // confirmed): a terminal here where ssh asks for it itself, so the
  // extension never sees it (the widget's remote.py --login-here). The
  // connection it opens is the one the checks share then, until 30 minutes
  // after their last use, logging out, or Disconnect.
  async loginHost(host: string): Promise<void> {
    if (this.demoOnly()) return;
    const line = [this.settings.python(), "-I", `${this.backend.codeDir}/remote.py`, "--login-here", host].map(shellQuote).join(" ");
    // (closes once you're in; stays when it didn't work)
    if (await this.inTerminal(`ssh-login|${host}`, `log in to ${hostLabel(host)}`, `${line} && exit`, { kind: "local" }, { private: true }))
      this.dash.watchLogin(host);
  }

  async disconnectHost(host: string): Promise<void> {
    if (this.demoOnly()) return;
    const answer = await this.backend.action("remote.py", ["--disconnect", host], 30000);
    if (this.report(answer, `Couldn't disconnect from ${hostLabel(host)}`)) this.dash.setActionInfo(answer.message);
    this.refresh(host);
  }

  // The hosts picker: ~/.ssh/config's hosts, this computer's containers and
  // each connected SSH host's (the running ones and those active in the
  // last containerDays days; a picked one always, so it can be unpicked).
  // It shows the last lists at once; this computer's is read again as it
  // opens, and Reload reads every connected host's too.
  async pickHosts(): Promise<void> {
    type Item = PickItem & { host?: string; here?: true };
    const containers = this.settings.showContainers();
    const qp = this.host.quickPick<Item>({
      many: true,
      matchOnDescription: true,
      title: containers ? "Show Claude on SSH hosts and in containers" : "Show Claude on SSH hosts",
      placeHolder: "Key-based login and python3 needed there; nothing is installed",
    });
    const reload: PickButton = { icon: "refresh", tooltip: "Reload" };
    qp.buttons = [reload];
    let chosen = new Set(this.settings.sshHosts());
    // This computer, ticked while it shows: unticked, it's hidden (Hide This Computer) once an SSH host or a container
    // shows; left as it was, the choice is left alone (another window's may be in force there)
    const hereWas = !this.dash.thisComputerHidden();
    let here = hereWas;
    const build = () => {
      const current = this.dash.currentHost;
      const machine = this.dash.state().status?.host?.split(".")[0] ?? "";
      const items: Item[] = [
        { label: "This computer", icon: "device-desktop", description: machine, here: true },
        { label: "SSH hosts", separator: true },
      ];
      const known = this.dash.sshHostList;
      for (const h of known) {
        const target = (h.user ? h.user + "@" : "") + (h.hostname || h.name) + (h.jump ? ` via ${h.jump}` : "");
        items.push({
          label: h.name,
          icon: "server",
          description: [target !== h.name ? target : "", h.name === current ? "this window's host" : ""].filter(Boolean).join(" · "),
          host: h.name,
        });
      }
      for (const h of chosen) if (!containerOf(h) && !known.some((k) => k.name === h)) items.push({ label: h, description: "not in ~/.ssh/config", host: h });
      if (items.length === 2) items.push({ label: "No hosts in ~/.ssh/config", description: "add a Host entry there, then pick it here" });
      if (containers) {
        const places = containerPlaces(this.dash.containersHere, this.dash.containerNotes, this.dash.hostContainers,
          this.dash.connectedHosts(), [...chosen], this.settings.containerDays(), Date.now());
        // (a place with no container to pick isn't listed, a line would only have a checkbox to tick for nothing; one
        // whose engine had a problem says so: in its heading, or as its lines when it has nothing else)
        for (const place of places) {
          if (!place.items.length && !place.notes.length) continue;
          items.push({ label: place.items.length ? [place.title, ...place.notes].join(" · ") : place.title, separator: true });
          for (const c of place.items) {
            items.push({ label: c.label, icon: "package", description: [c.description, c.id === current ? "this window's container" : ""].filter(Boolean).join(" · "), host: c.id });
          }
          if (!place.items.length) for (const note of place.notes) items.push({ label: note, description: "" });
        }
      }
      qp.items = items;
      qp.selectedItems = items.filter((i) => (i.here && here) || (i.host && chosen.has(i.host)));
    };
    build();
    qp.onDidChangeSelection((sel) => {
      // (what's listed is picked or not; a picked one that isn't listed stays as it was)
      const listed = new Set(qp.items.map((i) => i.host).filter((h): h is string => !!h));
      chosen = new Set([...[...chosen].filter((h) => !listed.has(h)), ...sel.map((i) => i.host).filter((h): h is string => !!h)]);
      here = sel.some((i) => i.here);
    });
    qp.onDidTriggerButton(async (b) => {
      if (b !== reload) return;
      qp.busy = true;
      await this.dash.reloadHosts();
      qp.busy = false;
      build();
    });
    const done = new Promise<boolean>((resolve) => {
      qp.onDidAccept(() => resolve(true));
      qp.onDidHide(() => resolve(false));
    });
    qp.busy = true;
    qp.show();
    void this.dash.loadHosts().then(() => {
      qp.busy = false;
      build();
    });
    const accepted = await done;
    qp.dispose();
    if (!accepted) return;
    const keep = this.settings.sshHosts();
    const shownBefore = this.dash.shownHosts().length;
    // (in the order they were picked: the ones kept first, then the new ones)
    await this.settings.setSshHosts([...keep.filter((h) => chosen.has(h)), ...[...chosen].filter((h) => !keep.includes(h))]);
    // (then this computer: as its line says, if you changed it, hidden only with a host shown, else said why; else, the
    // last host taken off, shown again: lastHostOff)
    if (here !== hereWas) await (here ? this.showThisComputer() : this.hideThisComputer());
    else if (shownBefore > 0) await this.lastHostOff();
  }

  // Hide This Computer's choice once you took the last SSH host or container off in this window (its Disconnect, the
  // hosts list): shown again, so a host picked later doesn't hide it. Not in a Remote-SSH or Dev Containers window,
  // whose own host may still show it; and only by your own action, never as a check or another window's change sees
  // the hosts go (Dashboard.thisComputerHidden)
  private async lastHostOff(): Promise<void> {
    if (!this.dash.shownHosts().length && !this.dash.currentHost) await this.showThisComputer();
  }

  // Hide This Computer (the This computer heading's struck-out eye, the dashboard's … menu, This computer unticked in
  // the hosts list): the dashboard shows the SSH hosts and containers, and of this computer only its chats that run,
  // which still notify and count (Dashboard.thisComputerHidden). Only while one of those shows: never an empty dashboard
  async hideThisComputer(): Promise<void> {
    if (this.dash.thisComputerHidden()) return;
    if (!this.dash.shownHosts().length) {
      this.dash.setActionInfo("This computer can only be hidden while an SSH host or a container is shown.");
      return;
    }
    await this.settings.setHideThisComputer(true);
  }

  // Show This Computer: all of it again
  async showThisComputer(): Promise<void> {
    await this.settings.setHideThisComputer(false);
  }

  // A stopped container started (remote.py --start); it's checked once that's done
  async startContainer(host: string): Promise<void> {
    if (this.demoOnly()) return;
    const answer = await this.backend.action("remote.py", ["--start", host], 70000);
    if (this.report(answer, `Couldn't start ${hostLabel(host)}`)) this.dash.setActionInfo(answer.message);
    this.refresh(host);
  }

  // ---------------------------------------------------------------- the chat that needs you

  // The shortcut (talpyDen.nextChat): the chat waiting longest, then the
  // other waiting ones and the ones that finished while you weren't looking,
  // one per press; with none, the view. Chats it went to count as seen once
  // a round of presses is over. inTalpyChat (talpyDen.talpyChatNeedsYou): in
  // its Talpy Chat tab, wherever it runs.
  async nextChat(inTalpyChat = false): Promise<void> {
    const now = Date.now();
    if (!this.lastNext || now - this.lastNext.at > AGAIN_MS) {
      for (const id of this.visited) this.dash.seen(id);
      this.visited.clear();
    }
    const list = this.dash.needingYou();
    const i = nextChatIndex(list, this.lastNext, now, AGAIN_MS);
    if (i < 0) {
      this.lastNext = null;
      await this.host.showView();
      return;
    }
    const spot = list[i];
    this.lastNext = { id: spot.id, at: now };
    this.visited.add(spot.id);
    if (inTalpyChat && this.panes) this.panes.open(chatRef(spot.session, spot.host), "chat");
    else await this.open(chatRef(spot.session, spot.host));
  }

  // ---------------------------------------------------------------- what a chat changed

  // Side by side in VS Code's changes view: each file as it was before the
  // chat (or before its last turn) and now (EditorPort.openComparison; VS Code: changes.ts)
  async compareChanges(chat: ChatRef, turn: boolean): Promise<void> {
    if (this.demoOnly()) return;
    if (chat.host) {
      this.fail(`${chat.name} runs ${hostWhere(chat.host)}: its files are there.`);
      return;
    }
    const answer = await this.backend.changes(chat.chatId || chat.sessionId, chat.profileDir, turn, this.settings.configDirArgs());
    if (!answer.comparison) {
      // "No changed files in its last turn" is news, not a failure
      if (/^No changed files/.test(answer.message)) this.dash.setActionInfo(`${chat.name}: ${answer.message}.`);
      else this.fail(`Couldn't compare ${chat.name}'s changes: ${answer.message}`);
      return;
    }
    const error = await this.editor.openComparison(answer.comparison);
    if (error) this.fail(`Couldn't show ${chat.name}'s changes: ${error}`);
  }

  // ---------------------------------------------------------------- a subagent's run

  // Its task, every step and its report, in Talpy Den's tab for Markdown
  // (agentRun.ts); an SSH host's is fetched over ssh
  async openAgentRun(chat: ChatRef, agentId: string): Promise<void> {
    if (this.demoOnly()) return;
    const [script, args] = agentRunArgs(chat, agentId, chat.host ? [] : this.settings.configDirArgs());
    const answer = await this.backend.action(script, args);
    if (!answer.ok) return this.fail(`Couldn't open the subagent's run: ${answer.message}`);
    if (!isAgentRunFile(answer.file, agentRunsRoot(cacheDir(this.host.environment.variables)))) return this.fail("Couldn't open the subagent's run: the helper saved it somewhere unexpected");
    const error = await this.editor.showDoc(answer.file);
    if (error) this.fail(`Couldn't open the subagent's run: ${error}`);
  }

  // An SSH host or a container joins the list (picked; a container also turns Show containers on)
  async showHost(host: string): Promise<void> {
    const picked = this.settings.sshHosts();
    if (!picked.includes(host)) await this.settings.setSshHosts([...picked, host]);
    if (containerOf(host) && !this.settings.showContainers())
      await this.host.settings.update("showContainers", true, "global");
  }

  // A chat of a host that isn't shown doesn't keep going any more (it has no row to do it from)
  async keepOff(chatId: string, host: string): Promise<void> {
    if (this.demoOnly()) return;
    this.report(await this.backend.action("jump.py", ["--keep-off", chatId, "--host", host, ...this.settings.configDirArgs()]), "Couldn't change it");
    this.refresh();
  }

  // A host or container no longer shown (the page's Disconnect): the SSH connection it went through is closed too
  // (remote.py --disconnect: none new over it, the terminals on it go on), an SSH host's or a container's host's,
  // unless this window's host, that host or a container still shown goes through it; this computer's containers
  // have none
  async hideHost(host: string): Promise<void> {
    const picked = this.settings.sshHosts();
    if (picked.includes(host)) {
      await this.settings.setSshHosts(picked.filter((h) => h !== host));
      await this.lastHostOff(); // (the last one: this computer shown again)
    }
    const ssh = containerOf(host) ? containerOf(host)!.host : host;
    const still = this.dash.shownHosts();
    if (!this.demoOnly() && ssh && ssh !== this.dash.currentHost && !still.includes(ssh)
        && !still.some((h) => containerOf(h)?.host === ssh))
      void this.backend.action("remote.py", ["--disconnect", ssh], 30000);
    if (host === this.dash.currentHost && this.settings.includeCurrentRemote()) {
      void this.host.message(
        "info",
        noLinks(`${hostLabel(host)} is this window's ${containerOf(host) ? "container" : "host"}, so it stays shown. Turn off “Talpy Den: Include Current Remote” to hide it.`),
      );
    }
  }

  // The Recap's card: saved in the Pictures folder (else home), or copied (jump.py --copy-image)
  async shareCard(how: "save" | "copy", name: string, png: string): Promise<void> {
    const fs = await import("node:fs/promises");
    const os = await import("node:os");
    const path = await import("node:path");
    const data = Buffer.from(png, "base64");
    if (how === "save") {
      const pictures = path.join(os.homedir(), "Pictures");
      const folder = await fs.stat(pictures).then((st) => (st.isDirectory() ? pictures : os.homedir()), () => os.homedir());
      const file = path.join(folder, name);
      try {
        await fs.writeFile(file, data);
        const choice = await this.host.message("info", noLinks(`Saved: ${file}`), undefined, "Show It");
        if (choice === "Show It") await this.host.revealFile(file);
      } catch (e) {
        void this.host.message("error", noLinks(`Talpy Den: couldn't save the card: ${(e as Error).message}`));
      }
      return;
    }
    // (in a folder of its own, which nobody else can have made: the name is the
    // same for everyone that day; jump.py has read it when it answers)
    let folder = "";
    try {
      folder = await fs.mkdtemp(path.join(os.tmpdir(), "talpy-den-card-"));
      const file = path.join(folder, name);
      await fs.writeFile(file, data, { mode: 0o600 });
      const r = await this.backend.copyImage(file);
      if (r.ok) this.host.statusMessage("$(check) The card is copied: paste it anywhere", 5000);
      else void this.host.message("error", noLinks(`Talpy Den: couldn't copy the card: ${r.message}`));
    } catch (e) {
      void this.host.message("error", noLinks(`Talpy Den: couldn't copy the card: ${(e as Error).message}`));
    } finally {
      if (folder) await fs.rm(folder, { recursive: true, force: true }).catch(() => undefined);
    }
  }
}
