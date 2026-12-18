// A window's session: everything the core runs for one window, started in one call (startSession) and stopped
// in one (dispose), on the window's host (HostServices) and the ports it gives (SessionPorts). It builds what
// the VS Code extension's activate built in-process, in the same order: the backend, the notifier, the
// dashboard, the account switch, the actions and the accounts, the app's settings page's rows the core fills in
// (settingRows.ts), the dashboard's pages, the Monday recap, what the
// window shows outside its pages, Talpy Chat's panes and the watch for other programs' requests to open a chat.
// Every command the window has comes in as a SessionCall (run); what stays the host's own (its menus' setting
// writes, its log, its links) never reaches here.

import * as path from "node:path";
import { Accounts } from "./accounts";
import { type AccountShown, AccountSwitch } from "./accountSwitch";
import { Actions } from "./actions";
import { isAcp } from "./agents";
import { USAGE_PAGE } from "./app/commands"; // (Open Usage Page on claude.ai's address)
import { Backend, helperEnv } from "./agents/claudeCode/backend";
import type { AcpChatView, AcpHost } from "./agents/acp/host";
import type { AgentsPage } from "./agents/agentsPage";
import type { WorkerPool } from "./agents/claudeCode/worker";
import { ChatPanes } from "./chatPanes";
import { Dashboard } from "./dashboard";
import { CHAT_ID, chatProfileOf, DashboardPages } from "./dashboardPages";
import { dictationModels } from "./dictation";
import { type Disposable, Emitter, type Event } from "./events";
import type { HostServices } from "./host";
import { noLinks, Notifier } from "./notify";
import { findJobRef, OpenWatch } from "./openRequests";
import type { LockState } from "./platform/linux/lock";
import type { EditorPort, PaneSurfaces, TerminalPort, ViewSurfaces, WindowPort } from "./ports";
import { answerPermissionsHere, liveModeHere } from "./relay";
import { SettingRows } from "./settingRows";
import { settingsOf } from "./settings";
import { chatRefOf, duration, findChatRef, findPaneRow, hereChecked, type HiddenKind, placeKeyOf, recentRef } from "./shared/model";
import { type ChatMark, type ChatRef, type GameName, TALPY_LEVELS, type TalpyLevel, type ViewState } from "./shared/types";
import { windowView } from "./windowView";

// What a window gives its session (ports.ts): its terminals, its own UI (Claude Code's panel, the doc tab, the
// changes view, the plan review), where Talpy Chat's chats show, the dashboard's pages, the window itself
export interface SessionPorts { terminals: TerminalPort; editor: EditorPort; chats: PaneSurfaces; pages: ViewSurfaces; window: WindowPort }

export interface SessionOptions {
  codeDir: string;          // the Python backend's folder (VS Code: <extension>/vendor/code)
  settingsQuery: string;    // what Open Settings shows (VS Code: "@ext:<extension id>")
  // The Python workers its status checks and searches run in (none: a Python started for each). Its maker's:
  // the session doesn't dispose them, so several sessions can share them (VS Code makes one per window)
  workers?: WorkerPool;
  // Whether the screen is locked (the core service's, shared too): while it is, the dashboard's pages are told
  // they're hidden, and this computer is checked at the hidden pace. None (VS Code's window): never
  lock?: LockState;
  // The core service's journal, for what happens once the window is gone (a held reply that couldn't go: what
  // happened, never what it said). None (VS Code's window): the window's log
  journal?: (m: string) => void;
  // The coding agents' host (agents/acp/host.ts), made at the first call (agents/agentHost.ts: what it brings is
  // loaded then, so a window that uses only Claude Code never pays for it): the core service's, shared by its
  // windows, or a VS Code window's own. Its maker's, as the workers are: the session doesn't dispose it. undefined:
  // the core is ending. None: no other agents
  agents?: () => AcpHost | undefined;
  // The same host only once it's made (none: not yet, or ended), never making it: what the dashboard, its
  // notifications, the pets and the tray read; and told as it's made. Only something you do with an agent calls agents
  agentsIfMade?: () => AcpHost | undefined;
  onAgentsMade?: Event<AcpHost>;
  // The host is this window's own (VS Code's without the core service): its agents' chats are listed in this window
  // alone, so it notifies of them whether or not it leads the notifications
  agentsOwn?: boolean;
}

// A command of the window, as the session runs it:
// - openChat: a chat (the tray's item), as a click on its row's name: its tab, or the chat itself (clickOpensPane);
// - nextChat: the chat that needs you next (needsYou: in its Talpy Chat tab); none, the dashboard shown;
// - switchAccount, accounts, addAccount: the account VS Code's Claude runs on, Claude Accounts…, Add Account…;
// - chatKey: one of Talpy Chat's keys, to the chat tab in front (keys.mjs's id);
// - answerOldest: the permission prompt that has waited longest, allowed or denied (pane.py --oldest);
// - refresh, forgetRecapHistory, oldChats, pickHosts, newChat, findChat: as the dashboard's buttons;
// - newChatHere: a new chat in one of the window's folders (uri: the host's name for it, WindowFolder.uri);
// - showHidden: what's hidden of a kind, to show again;
// - play: a game with the big Talpy (none named: any) on the dashboard's Chats tab;
// - toggleDemo: made-up chats, or yours again;
// - answerPermissions, liveMode, dictationModels: the relay's and dictation's settings;
// - suggestHiddenReplies: the replies hidden with a chip's Don't suggest this, suggested again;
// - sendPlanFeedback: your comments on a plan's file, sent to Claude (file: its path; slug: its name);
// - the app's tray menu's (the Plasma widget's right-click items): makeDefault, this computer's account of that folder
//   (its chatProfile) made the default as the account switch makes it (the widget's Default Account: accounts.py
//   --default); setTalpyLevel, how lively Talpy is (the setting talpyLevel; also the … menu's Playful, Quiet and Still
//   Talpy, in VS Code and the app);
//   openUsagePage, claude.ai's usage page in the browser (as the app's Open Usage Page on claude.ai);
// - stopAgents: each coding agent's chat at work (agentsBusy's) stopped as its Stop stops it (Quit's Stop and Quit).
export type SessionCall =
  | { call: "openChat"; chat: ChatRef } | { call: "nextChat"; needsYou?: boolean } | { call: "switchAccount" } | { call: "accounts" } | { call: "addAccount" }
  | { call: "chatKey"; key: string } | { call: "answerOldest"; decision: "allow" | "deny" }
  | { call: "chatTab"; host: string; id: string }
  | { call: "refresh" } | { call: "forgetRecapHistory" } | { call: "oldChats" } | { call: "pickHosts" }
  | { call: "hideThisComputer" } | { call: "showThisComputer" }
  | { call: "newChat" } | { call: "newChatHere"; uri?: string } | { call: "findChat" }
  | { call: "showHidden"; kind: HiddenKind } | { call: "play"; game?: GameName } | { call: "toggleDemo" }
  | { call: "answerPermissions" } | { call: "liveMode" } | { call: "dictationModels" } | { call: "suggestHiddenReplies" }
  | { call: "sendPlanFeedback"; file: string; slug: string }
  | { call: "makeDefault"; profile: string } | { call: "setTalpyLevel"; level: TalpyLevel } | { call: "openUsagePage" }
  | { call: "stopAgents" };

// The coding agents' chats at work (Quit's question, the app's: app/trayHost.ts quitWithAgents): working on a turn, and
// waiting for you (a permission, a question)
export interface AgentsBusy { working: number; waiting: number }

// run: done once the call is (a call after dispose does nothing). agentsBusy: the coding agents' chats at work now, as
// the core has them (none while no window used an agent: nothing is made for the asking; none after dispose)
export interface Session extends Disposable {
  run(call: SessionCall): Promise<void>;
  agentsBusy(): Promise<AgentsBusy>;
}

// The chats at work of the agents' host (none: not made, or ended), counted, and each one stopped (AcpHost.cancel: a
// waiting one's asks answered cancelled, then the turn's stop; one whose message is about to go, as it opens, handed
// back to Talpy Chat's box, so no turn starts; the host and the other chats left as they are). One about to start a turn
// counts as working: Quit asks then, not after a turn it didn't say of has begun
function atWork(host: Pick<AcpHost, "chats"> | undefined): { working: string[]; waiting: string[] } {
  const working: string[] = [];
  const waiting: string[] = [];
  for (const c of host?.chats() ?? []) {
    const as = atWorkAs(c);
    if (as === "working") working.push(c.key);
    else if (as === "waiting") waiting.push(c.key);
  }
  return { working, waiting };
}
// (a chat of the agents' host, for Quit: working on a turn, or about to start one (toGo); waiting for you; else none)
function atWorkAs(c: AcpChatView): "working" | "waiting" | null {
  return c.state.state === "working" ? "working" : c.state.state === "waiting" ? "waiting" : c.toGo ? "working" : null;
}
export function agentsBusyOf(host: Pick<AcpHost, "chats"> | undefined): AgentsBusy {
  const { working, waiting } = atWork(host);
  return { working: working.length, waiting: waiting.length };
}
export async function stopAgentsOf(host: Pick<AcpHost, "chats" | "cancel"> | undefined): Promise<void> {
  const { working, waiting } = atWork(host);
  await Promise.all([...working, ...waiting].map((key) => host!.cancel(key).catch(() => undefined)));
}

// How a window's session ends. "window closed": its window closed (the other end closed the connection or reset it
// as its process ended, or VS Code ended the window's own session), and what its chats' tabs held a moment to be
// taken back goes with it, as when the session ran in the window's own process. "cut off": its window lives on,
// but the core ended the session (it stops or restarts, or closed the connection itself: a window that reads too
// slowly, an event it couldn't send, bytes that aren't frames, another failure of the stream), and what they held is
// sent at once (ChatPanes.dispose)
export type SessionEnd = "window closed" | "cut off";

// The session startSession made, as its maker holds it: dispose says how it ends (none: its window closed) and is
// done once the replies it sends as it's cut off are on their way, or couldn't go; agentNoticeMarks: the chats' marks
// the core's own notices go by once no window is there (Dashboard.agentNoticeMarks; null: none known yet, none: none)
export interface StartedSession extends Session { dispose(end?: SessionEnd): Promise<void>; agentNoticeMarks?(): ChatMark[] | null }

// The Monday recap: asked a minute after the session starts, then every half hour (week.py says when it's due:
// once a week, for whichever window asks first)
const MONDAY_FIRST_MS = 60000;
const MONDAY_EVERY_MS = 30 * 60000;
// (a chat tab VS Code brings back as the window starts: how long its chat's first check is waited for, chatById)
const CHAT_TAB_WAIT_MS = 30000;

export function startSession(host: HostServices, ports: SessionPorts, options: SessionOptions): StartedSession {
  // What the session made, in order, each undone in reverse by dispose; a throw as it's built undoes what was made
  // before it the same way, then goes on to the caller
  const held: Disposable[] = [];
  try {
    return buildSession(host, ports, options, held);
  } catch (err) {
    for (const d of held.reverse()) {
      try {
        d.dispose();
      } catch {
        // (the first throw is the one told)
      }
    }
    throw err;
  }
}

function buildSession(host: HostServices, ports: SessionPorts, options: SessionOptions, held: Disposable[]): StartedSession {
  const { terminals, editor, chats: surfaces, pages: viewSurfaces, window } = ports;
  const settings = settingsOf(host); // (this window's)
  // (Click opens pane and Reopen in, set before Click opens replaced them: carried over to it; a settings file that
  // can't be written keeps them, still read where Click opens isn't set)
  void settings.carryClickOpens().catch(() => undefined);
  const backend = new Backend(options.codeDir, () => settings.python(), host.environment.variables, options.workers);
  // Notifications open chats through the actions, which need the dashboard
  let opener: Actions | undefined;
  const notifier = new Notifier(host, backend, (chat) => void opener?.open(chat));
  held.push(notifier);
  // (the plans in projects' own plans folders the view lists: their files take comments and feedback too)
  const projectPlans = (): Set<string> => {
    const groups = dash.state().status?.groups ?? [];
    return new Set([...groups.flatMap((g) => [...(g.plans ?? []), ...(g.starredPlans ?? [])]), ...(dash.projectsRead()?.projects ?? []).flatMap((p) => p.plans)]
      .filter((p) => p.inProject).map((p) => p.path));
  };
  const dash = new Dashboard(host, editor, backend, notifier, options.lock);
  held.push(dash);
  // (other agents' chats with Claude's, their asks answered from the notifications: once a window made their host)
  notifier.agents = options.agentsIfMade;
  notifier.ownAgents = !!options.agentsOwn;
  if (options.agentsIfMade) dash.useAgents(options.agentsIfMade, options.onAgentsMade);
  // (a chat's menu offers Open in ▸ Side Bar and Editor Tab where the window has Talpy Chat's side bar, the default
  // marked: from the first state on, told again as that changes)
  const chatPlace = () => (surfaces.place.sideCan ? (surfaces.place.sideBar ? "sideBar" : "tab") : null);
  let placed = chatPlace();
  dash.chatPlace = chatPlace;
  held.push(surfaces.onDidChangePlace(() => {
    if (chatPlace() === placed) return;
    placed = chatPlace();
    dash.emit();
  }));
  // (Add Account… and Claude Accounts… open the accounts, made below with this switch: found when clicked)
  const account: AccountSwitch = new AccountSwitch(host, editor, dash, { add: () => accounts.add(), manage: () => accounts.manage() }, backend);
  held.push(account);
  const answerOldest = async (decision: "allow" | "deny"): Promise<void> => {
    // (the extra Claude folders too: a chat's session there says whether it still waits, pane.py oldest_request)
    const r = await backend.pane(["--oldest", decision, ...settings.configDirArgs()], 20000);
    const message = String(r.message ?? "");
    if (r.ok) host.statusMessage(`$(check) ${message}`, 5000);
    else void host.message("info", noLinks(`Talpy Den: ${message || "Couldn't answer"}`));
    dash.refreshAll();
  };
  const actions = new Actions(host, terminals, editor, backend, dash, account);
  actions.agents = options.agents; // (made only when a sign-in, or a chat with an agent, asks for it)
  actions.agentsIfMade = options.agentsIfMade; // (New Chat… reads whether an agent wants a sign-in)
  held.push(actions);
  opener = actions;
  const accounts = new Accounts(host, backend, dash, terminals, account);
  // (the app's settings page's rows the core fills in: told to every page; its picker of hosts is the session's)
  const rows = new SettingRows(host, backend, (m) => pages.broadcast(m), (call) => session.run(call));
  // (what Open Settings shows; the game bests in the host's state; what the app's settings page asks)
  // (the app's settings page's Agents section: its code, and the registry it reads, loaded as it first asks)
  let agentsPage: AgentsPage | undefined;
  const agentsPageOf = (): AgentsPage => {
    if (agentsPage) return agentsPage;
    const { AgentsPage: Page } = require("./agents/agentsPage") as typeof import("./agents/agentsPage");
    const { secretToolKeyring } = require("./agents/acp/keyring") as typeof import("./agents/acp/keyring");
    const { fetchJsonWith } = require("./agents/acp/servers") as typeof import("./agents/acp/servers");
    const { stateDirOf } = require("./agents/acp/recordsPath") as typeof import("./agents/acp/recordsPath");
    const env = helperEnv(process.env);
    return (agentsPage = new Page({
      host, state: () => dash.state(), backendJson: (argv, ms) => backend.helperJson(argv, ms), env: () => env, stateDir: () => stateDirOf(env),
      agents: () => options.agents?.(), agentsIfMade: () => options.agentsIfMade?.(),
      signIn: (agent, methodId, h) => actions.agentSignIn(agent, methodId, h),
      keyring: () => secretToolKeyring({ env }), fetchJson: () => fetchJsonWith(),
      log: (m) => (options.journal ? options.journal(m) : host.log.info(m)),
    }));
  };
  const pages = new DashboardPages(host, viewSurfaces, dash, actions, window, options.settingsQuery, options.lock,
    { rows, accounts, ...(options.agents ? { agents: agentsPageOf } : {}) });
  held.push(pages);
  // The Monday recap: once a week, the last 7 days in a few words; Open the Recap shows the view on its Recap
  // tab (week.py marks the week: the widget and other windows don't show it again)
  const mondayRecap = async (): Promise<void> => {
    if (!notifier.isLeader() || !host.settings.get<boolean>("mondayRecap", true)) return;
    // (with the SSH hosts the Recap counts, so its numbers match the Recap it opens)
    const r = await backend.mondayRecap([...dash.answeringHosts().flatMap((h) => ["--host", h]), ...settings.configDirArgs()]);
    if (!r?.ok || !r.due) return;
    const n = (k: number, one: string) => `${k} ${one}${k === 1 ? "" : "s"}`;
    const parts = [`Claude worked ${duration(r.workedMs)} over ${n(r.chats, "chat")}; you, ${duration(r.youMs)} and ${n(r.prompts, "prompt")}.`];
    if (r.project) parts.push(`Most of it in ${r.project}.`);
    if (r.workedBefore > 0) {
      const change = Math.round(((r.workedMs - r.workedBefore) / r.workedBefore) * 100);
      parts.push(change >= 0 ? `${change}% more than the week before.` : `${-change}% less than the week before.`);
    }
    const choice = await host.message("info", noLinks(`Your week with Claude: ${parts.join(" ")}`), undefined, "Open the Recap");
    if (choice === "Open the Recap") {
      pages.showTab("week");
      await host.showView();
    }
  };
  const mondayTimer = setInterval(() => void mondayRecap(), MONDAY_EVERY_MS);
  const mondayFirst = setTimeout(() => void mondayRecap(), MONDAY_FIRST_MS);
  held.push({ dispose: () => (clearInterval(mondayTimer), clearTimeout(mondayFirst)) });
  // What the window shows outside the pages (windowView.ts), worked out again whenever a part of it may have
  // changed: the state, what finished or began to need you unseen, the settings (the plans folders, the usage in the status bar), the
  // open folders (Talpy Chat's empty view) and the Projects tab's read (the plan files). A view equal to the one
  // shown last isn't shown again; the account the status bar names is the switch's, as of the last state (its
  // update can offer a reload: once per state, as it always was)
  let accountShown: AccountShown | null = null;
  let windowShown = "";
  const showWindow = (state: ViewState = dash.state()) => {
    const unseen = { finished: dash.unseenCount(state), waiting: dash.unseenWaitingCount(state), finishes: dash.unseenFinishes() };
    const next = windowView(state, unseen, accountShown, settings, projectPlans(), host.workspaceFolders(), dash.currentHost);
    // (an agent's chat at work: the app's Quit asks the core about them first; none, no question and no request)
    const agents = options.agentsIfMade?.();
    hearAtWork(agents);
    const busy = agentsBusyOf(agents);
    if (busy.working + busy.waiting > 0) next.agentsAtWork = true;
    const json = JSON.stringify(next);
    if (json === windowShown) return;
    windowShown = json;
    window.show(next);
  };
  // Quit's check (the view's agentsAtWork) as the agents' host tells each chat's change: a chat that begins or ends being
  // at work though no row the dashboard shows changes (a message queued as the chat opens: toGo) shows the window
  // again, once the host is done with the change (one show for a burst). Each change reads its own chat alone. Heard
  // once the host is made; a window that never used an agent has none: nothing heard, and Quit asks nothing
  let atWorkHeard: { host: AcpHost; listener: Disposable } | undefined;
  let atWorkSoon = false;
  function hearAtWork(agents: AcpHost | undefined): void {
    if (agents === atWorkHeard?.host) return;
    atWorkHeard?.listener.dispose();
    atWorkHeard = undefined;
    if (!agents) return;
    const keys = new Set(agents.chats().flatMap((c) => (atWorkAs(c) ? [c.key] : [])));
    const listener = agents.events((e) => {
      if (e.type !== "changed") return;
      const was = keys.size > 0;
      const c = agents.chat(e.chatKey);
      if (c && atWorkAs(c)) keys.add(e.chatKey);
      else keys.delete(e.chatKey);
      if (was === keys.size > 0 || atWorkSoon) return;
      atWorkSoon = true;
      setImmediate(() => {
        atWorkSoon = false;
        if (atWorkHeard?.host === agents) showWindow();
      });
    });
    atWorkHeard = { host: agents, listener };
  }
  held.push({ dispose: () => (atWorkHeard?.listener.dispose(), (atWorkHeard = undefined)) });
  if (options.onAgentsMade) held.push(options.onAgentsMade((made) => hearAtWork(made)));
  // each chat's tab: its conversation, a reply box, what it asks, its review (the side questions panel's pick
  // and whether it's open kept in the host's state)
  const panes = new ChatPanes(host, backend, dash, surfaces, actions, terminals, editor);
  if (options.journal) panes.journal = options.journal;
  panes.agents = options.agents; // (made only when an agent's chat opens)
  // (disposed as the session ends says: the replies it sends then, sent is waited for)
  let ending: SessionEnd = "window closed";
  let sent: Promise<void> = Promise.resolve();
  held.push({ dispose: () => void (sent = panes.dispose(ending)) });
  pages.panes = panes;
  notifier.panes = panes;
  // Another program asked that a chat be brought up (jump.py --job: Talpy Den Display's tap) and no Plasma widget
  // took it: what a click on its row does here (the view's "open"), in the window that speaks for all, and only
  // for a chat this window lists (else it's left for jump.py) (openRequests.ts)
  const jobChat = (jobId: string) => {
    const state = dash.state();
    return state.demo || actions.demoOnly() ? null : findJobRef(state.status, state.hosts, jobId);
  };
  const openWatch = new OpenWatch((jobId) => jobChat(jobId) !== null, (jobId) => {
    const chat = jobChat(jobId);
    if (!chat) return;
    if (settings.clickOpensPane()) panes.open(chat, "chat");
    else void actions.open(chat);
  }, () => notifier.isLeader(), host.environment.variables);
  held.push(openWatch);
  openWatch.start();
  actions.panes = panes;
  panes.openPermissions = async () => {
    pages.showTab("perms");
    await host.showView();
  };

  // Send Feedback to Claude, for a plan's file: the plan as the view lists it (the status lists the starred
  // plans; the Projects tab, as last read, every one), else the plan of the chat that has it, else the file's own
  const sendPlanFeedback = (file: string, slug: string): Promise<void> => {
    const state = dash.state();
    const groups = state.status?.groups ?? [];
    const listed = [...groups.flatMap((g) => [...(g.plans ?? []), ...(g.starredPlans ?? [])]), ...(dash.projectsRead()?.projects ?? []).flatMap((p) => p.plans)]
      .find((p) => p.path === file);
    const row = groups.flatMap((g) => g.sessions).find((s) => s.plan?.path === file);
    return actions.sendPlanFeedback(
      listed ?? {
        slug,
        path: file,
        profileDir: row?.profileDir ?? path.dirname(path.dirname(file)),
        chatId: row ? row.chatId : null,
        title: row?.plan?.title,
      },
    );
  };

  held.push(
    dash.onState((state) => {
      accountShown = account.update(state);
      showWindow(state);
    }),
    dash.onUnseen(() => showWindow()),
    dash.onProjectsRead(() => showWindow()),
    host.settings.onDidChange(() => showWindow()),
    host.onDidChangeWorkspaceFolders(() => showWindow()),
  );
  const first = dash.state();
  accountShown = account.update(first);
  showWindow(first);
  void dash.start();

  const chatNow = (ref: ChatRef): ChatRef | null => chatNowOf(dash, ref);

  let disposed = false;
  const session: StartedSession = {
    async run(call: SessionCall): Promise<void> {
      if (disposed) return;
      switch (call.call) {
        case "openChat": {
          // (as the page's "open": a made-up chat opens no tab). The chat as the core knows it now, never the ref the
          // tray's menu was built with (a command gone stale): by its row's key, else its id; none, nothing opens
          const chat = chatNow(call.chat);
          if (!chat) return;
          if (settings.clickOpensPane()) {
            if (!actions.demoOnly()) panes.open(chat, "chat");
            return;
          }
          return actions.open(chat);
        }
        case "chatTab": {
          // A chat put in an editor tab (VS Code: its resource dropped on the editor area, or the tab brought back as
          // the window reloads: chatEditor.ts): its Talpy Chat there, by its id, as the core knows it then; none, nothing
          // (the window closes that tab). A made-up chat opens none. A Claude chat's: its resource names no other agent
          // (a claude-acp chat has the id of the Claude chat it is: never it)
          if (actions.demoOnly() || typeof call.host !== "string" || typeof call.id !== "string" || !CHAT_ID.test(call.id)) return;
          const chat = await chatById(dash, call.host, call.id);
          if (chat && !disposed) panes.openInTab(chat, placeKeyOf(call.host, "", call.id));
          return;
        }
        case "nextChat":
          return actions.nextChat(call.needsYou === true);
        case "switchAccount":
          return account.switch();
        case "accounts":
          return accounts.manage();
        case "addAccount":
          return accounts.add();
        case "chatKey":
          panes.key(call.key);
          return;
        case "answerOldest":
          return answerOldest(call.decision);
        case "refresh":
          pages.refresh();
          return;
        case "forgetRecapHistory":
          return dash.forgetRecapHistory();
        case "oldChats":
          return dash.showOldChats();
        case "pickHosts":
          return actions.pickHosts();
        case "hideThisComputer":
          return actions.hideThisComputer();
        case "showThisComputer":
          return actions.showThisComputer();
        case "newChat":
          return actions.newChat();
        case "newChatHere":
          return actions.newChatHere(call.uri);
        case "findChat":
          return actions.findChat();
        case "showHidden":
          return actions.showHidden(call.kind);
        case "play":
          // (on the view's Chats tab, shown first)
          pages.showTab("chats");
          await host.showView();
          pages.playWithTalpy(call.game);
          return;
        case "toggleDemo": {
          const on = dash.toggleDemo();
          void host.message("info", on ? "Talpy Den shows made-up demo chats now." : "Talpy Den shows your chats again.");
          return;
        }
        case "answerPermissions":
          return answerPermissionsHere(host, backend, dash);
        case "liveMode":
          return liveModeHere(host, backend, dash);
        case "dictationModels":
          return dictationModels(host, backend);
        case "suggestHiddenReplies": {
          const r = await backend.pane(["--hide-reply", "-", "--off"], 20000);
          void host.message("info", noLinks(r.ok ? "Talpy Den: the replies you hid are suggested again."
                                                 : `Talpy Den: ${String(r.message ?? "That didn't work")}`));
          return;
        }
        case "sendPlanFeedback":
          return sendPlanFeedback(call.file, call.slug);
        case "makeDefault": {
          // (the account as the core knows it now: one gone since the menu was made, nothing; a made-up one, never;
          // the default one, nothing, as the widget's: Electron clicks a radio that's checked already)
          if (actions.demoOnly()) return;
          const group = dash.state().status?.groups.find((g) => g.chatProfile === call.profile && !isAcp(g.agent));
          if (group && !group.defaultHere) await account.switchTo(group);
          return;
        }
        case "setTalpyLevel":
          // (a level it doesn't take: nothing; Playful Talpy's old commands are playful and quiet)
          if (TALPY_LEVELS.includes(call.level)) await settings.setTalpyLevel(call.level);
          return;
        case "openUsagePage":
          await host.openExternal(USAGE_PAGE);
          return;
        case "stopAgents":
          return stopAgentsOf(options.agentsIfMade?.()); // (none made: nothing to stop, and none made for it)
      }
    },
    async agentsBusy(): Promise<AgentsBusy> {
      return agentsBusyOf(disposed ? undefined : options.agentsIfMade?.());
    },
    agentNoticeMarks: () => (disposed ? null : dash.agentNoticeMarks()),
    dispose(end: SessionEnd = "window closed"): Promise<void> {
      if (disposed) return sent;
      disposed = true;
      ending = end;
      for (const d of held.reverse()) d.dispose();
      return sent;
    },
  };
  return session;
}

// A chat a caller names (the tray's item), as the core knows it now: by its row's key, else one of a bigger check's
// or the Projects tab's; else by its id (its row's key changed: it ended, it moved), of its own agent (a claude-acp chat
// has the id of the Claude chat it is), checked as a page's (CHAT_ID, chatProfileOf); null when no list has it
export function chatNowOf(dash: Pick<Dashboard, "state" | "moreChat">, ref: ChatRef): ChatRef | null {
  const state = dash.state();
  const byKey = findChatRef(state.status, state.hosts, ref.host, ref.key) ?? dash.moreChat(ref.host, ref.key);
  if (byKey) return byKey;
  const id = ref.chatId || ref.sessionId;
  const host = ref.host ?? "";
  if (typeof id !== "string" || !CHAT_ID.test(id) || typeof host !== "string") return null;
  const profile = chatProfileOf(state, host, ref.profileDir);
  if (profile === null) return null;
  const { session, recent } = findPaneRow(state, host, id, true, profile);
  return session ? chatRefOf(session, ref.host) : recent ? recentRef(recent, ref.host) : null;
}

// A window's own session (VS Code's without the core service) with its own coding agents' host: made at the first call
// that needs it (agents), as the core service's is, and ended with that session. A window that joins the core later
// (KeptSession.retry), or closes, leaves none of its agents' processes running where no window shows them.
// make: the host's maker (agents/agentHost.ts agentHostOf: what it brings is loaded then); start: the session
// (startSession, these options with the window's own)
export function startOwnSession(make: () => AcpHost, start: (agents: Pick<SessionOptions, "agents" | "agentsIfMade" | "onAgentsMade" | "agentsOwn">) => StartedSession): StartedSession {
  let agents: AcpHost | undefined;
  let ended = false;
  const made = new Emitter<AcpHost>(); // (told to the session: its dashboard reads the host from then on)
  const session = start({
    agents: () => {
      if (ended) return undefined;
      if (!agents) {
        agents = make();
        made.fire(agents);
      }
      return agents;
    },
    agentsIfMade: () => (ended ? undefined : agents),
    onAgentsMade: made.event,
    agentsOwn: true,
  });
  return {
    run: (call) => session.run(call),
    agentsBusy: () => session.agentsBusy(),
    dispose(end?: SessionEnd): Promise<void> {
      if (ended) return session.dispose(end);
      ended = true;
      const sent = session.dispose(end); // (first: it reads and drives the agents)
      // (a turn at work is cut off here with no word: fine as its window closes. As "cut off" (KeptSession.retry: the
      // window joins the core) it would be as silent; that can't happen today, as only the app asks retry() and its own
      // session has no agents of its own. A window that ever does: ask first, as the app's Quit does (quitWithAgents))
      agents?.dispose();
      made.dispose();
      return sent;
    },
  };
}

// A Claude chat by its id (chatTab's: never a claude-acp chat of that id, which has the id of the Claude chat it is):
// its row, its Recent line, the one Talpy Chat has open, or one a bigger check or the Projects tab listed (a chat only
// Show more or Projects has). Before its
// machine's first check came (a tab VS Code brings back as the window starts, a host's listed only once the first check
// found Python), that check is waited for, waitMs at most; a host that isn't shown, or one whose check failed, isn't
// waited for. None of those lists has it (an older chat, or one gone off the Recent page since, its tab brought back
// before Show more or the Projects tab was read): the Projects tab's listing, which has every chat whose transcript is
// there, is read for it, of a machine that answered its check
export type ChatByIdDash = Pick<Dashboard, "state" | "onState" | "openChatById" | "moreChatById" | "shownHosts" | "projects" | "readHostProjects">;
export async function chatById(dash: ChatByIdDash, host: string, id: string, waitMs = CHAT_TAB_WAIT_MS): Promise<ChatRef | null> {
  const listed = await listedById(dash, host, id, waitMs);
  if (listed) return listed;
  const state = dash.state();
  if (host ? !state.hosts.find((x) => x.name === host)?.result || !dash.shownHosts().includes(host) : !hereChecked(state.status)) return null;
  try {
    await (host ? dash.readHostProjects(host) : dash.projects());
  } catch {
    return null;
  }
  return dash.moreChatById(host, id);
}
function listedById(dash: ChatByIdDash, host: string, id: string, waitMs: number): Promise<ChatRef | null> {
  const now = (): ChatRef | null => {
    const { session, recent } = findPaneRow(dash.state(), host, id, true, "");
    return session ? chatRefOf(session, host || undefined) : recent ? recentRef(recent, host || undefined)
      : dash.openChatById(host, id) ?? dash.moreChatById(host, id);
  };
  const checked = () => {
    const state = dash.state();
    if (!host) return hereChecked(state.status);
    const h = state.hosts.find((x) => x.name === host);
    return h ? !!h.result || !!h.error : !dash.shownHosts().includes(host);
  };
  const found = now();
  if (found || checked()) return Promise.resolve(found);
  return new Promise((resolve) => {
    const done = () => {
      clearTimeout(timer);
      watch.dispose();
      resolve(now());
    };
    const timer = setTimeout(done, waitMs);
    const watch = dash.onState(() => {
      if (checked() || now()) done();
    });
  });
}
