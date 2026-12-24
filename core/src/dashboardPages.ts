// The dashboard's pages, as the core runs them: the side bar's view, an editor tab of it and the Agents page in one (VS
// Code's view.ts shows them: ViewSurfaces). Every page gets the same state and the same news; a page only talks to the
// core through messages (shared/types.ts), never to the network, and what it says is checked against the core's
// own state (the chat, its commands, the host) before anything runs.

import { type Accounts, accountsAsk } from "./accounts";
import type { Actions } from "./actions";
import type { AgentsPage } from "./agents/agentsPage";
import { AGENT_ID } from "./agentRun";
import { USAGE_PAGE } from "./app/commands"; // (the page's link to Claude's usage page: Open Usage Page on claude.ai's)
import { queueGoOn, runChatAct, type ChatActDeps } from "./chatActs";
import { isAcp, type AgentId } from "./agents";
import type { ChatPanes } from "./chatPanes";
import type { Dashboard } from "./dashboard";
import type { Disposable } from "./events";
import type { HostServices } from "./host";
import type { LockState } from "./platform/linux/lock";
import type { ViewPage, ViewSurfaces, WindowPort } from "./ports";
import { type OldChats, storedAsk } from "./oldChats";
import { rowAsk, type SettingRows } from "./settingRows";
import { type Settings, settingsOf } from "./settings";
import { isDialogPageMessage } from "./shared/dialogs";
import { isChatAct } from "./shared/chatMenu";
import { allGroups, chatRefOf, dashboardState, findChatRef, findMemory, findPaneRow, findPlan, findProjectMemory, findProjectPlan, keptChat, machineStatus, markIdOf, nextBest, recentRef, shareAccounts } from "./shared/model";
import { answersOf, askShownOf, zoomStep } from "./shared/pane";
import { permsHost, weekAsked, weekRevokeAsked, weekRuleAsked } from "./shared/week";
import type { ChatRef, GameName, Group, HostMessage, Memory, PlanItem, ProjectsData, ScoredGame, ViewState, WebviewMessage } from "./shared/types";
import { isDecision } from "./shared/types";

// (the go-on's reckoning, which a chat's menu queues too: chatActs.ts; DashboardPages and Talpy Chat's panes call it)
export { queueContinueOf, queueGoOn } from "./chatActs";

// (a chat id a page sends, never "-" first, as the helpers take one (talpy_den.py valid_id); agents/acp/ids.ts has a
// copy, which its chatIdOf's ids match: a test keeps the two equal)
export const CHAT_ID = /^[A-Za-z0-9_][A-Za-z0-9_-]{0,79}$/;
// (an account's folder's name: never "." or "..", nor "-" first, which a helper would read as an option)
const PROFILE_DIR = /^(?!\.\.?$)[A-Za-z0-9._][A-Za-z0-9._-]{0,99}$/;
// (another coding agent's, as its rows name it: agents/acp/ids.ts profileDirOf, its agent's id; never a folder)
export const ACP_PROFILE_DIR = /^acp:[A-Za-z0-9._-]{1,80}$/;
// (a Claude chat's id as a kept tile has it)
const BARE_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;
const TIP_COMMAND = /^\/[a-z][a-z-]{0,30}( [a-z0-9-]{1,30})?$/; // what a Recap tab tip suggests, e.g. "/effort xhigh"
// (a permission change the page asked for that isn't one: "Nothing changed: …")
const REFUSED = "that isn't something Talpy Den can change";
// Where the big Talpy's best run (Talpy's Run, metres) is kept: the host's state, every window's (VS Code: the
// extension's globalState, under the keys it always had)
export const RUN_BEST_KEY = "talpyDen.runBest";
export const DIG_BEST_KEY = "talpyDen.digBest";
// a scored game's best, by its name (the Run's key as it always was)
const BEST_KEYS: Record<ScoredGame, string> = { run: RUN_BEST_KEY, dig: DIG_BEST_KEY };

// The Claude accounts' profiles a machine's status names ("": this computer; its accounts' and all their folders', and
// its rows' and lines')
function claudeProfiles(state: Pick<ViewState, "status" | "hosts">, host: string): Set<string> {
  const groups = (host ? state.hosts.find((h) => h.name === host)?.result : state.status)?.groups ?? [];
  const named = groups.flatMap((g) => [g.chatProfile, ...(g.profileKeys ?? []), ...g.sessions.map((s) => s.profileDir),
                                       ...(g.recent ?? []).map((r) => r.profileDir), ...(g.starred ?? []).map((r) => r.profileDir)]);
  return new Set(named.filter((p) => !!p && !isAcp(p as AgentId)));
}

// The profile a page or a window names a chat by (a tile, the tray's chat), as the core takes it: another coding agent's
// (its id's form: never a folder), or one of that machine's Claude accounts' (host: "" this computer). None ("" or left
// out), or a folder's name no list has (its account removed, renamed or hidden; any name, as Talpy Den took it before
// agents): a Claude chat's, the machine's own (""). null: an agent's malformed ("acp:" first: a claude-acp chat has the id
// of the Claude chat it is, so it never stands for the Claude chat), or not a folder's name (a path), refused
export function chatProfileOf(state: Pick<ViewState, "status" | "hosts">, host: string, profile: unknown): string | null {
  if (profile === undefined || profile === "") return "";
  if (typeof profile !== "string") return null;
  if (profile.startsWith("acp:")) return ACP_PROFILE_DIR.test(profile) ? profile : null;
  if (claudeProfiles(state, host).has(profile)) return profile; // (the status's own: a folder's name, whatever is in it)
  return /[/\\]/.test(profile) || profile === "." || profile === ".." ? null : "";
}

// What the pages ask of the window's session besides the dashboard: the app's settings page's rows the core fills in
// (settingRows.ts; the settings themselves are the app's host's), the stored chats (oldChats.ts), and the Agents page's
// accounts and agents (the app's Settings → Agents, VS Code's Agents… tab; agents: made, and its code loaded, as the page
// first asks: agents/agentsPage.ts)
export interface PageExtras { rows?: SettingRows; accounts?: Accounts; oldChats?: Pick<OldChats, "hear">; agents?: () => Pick<AgentsPage, "hear"> }

export class DashboardPages implements Disposable {
  private chatPanes?: ChatPanes;

  // the chats' tabs (set once they're there): a star from a pane's header reads the Projects tab again, as one from a
  // row's menu does
  get panes(): ChatPanes | undefined {
    return this.chatPanes;
  }

  set panes(panes: ChatPanes | undefined) {
    this.chatPanes = panes;
    if (panes) panes.starred = (host) => this.projectsChanged(host);
    // (Hide or Delete closed a chat that has a tile in the app's chat area: the page closes it, as you would)
    if (panes) panes.closedTile = (key) => this.broadcast({ type: "closeTile", key });
  }
  private readonly settings: Settings; // (this window's)
  private pages = new Set<ViewPage>(); // the pages open, in the order they came
  private listening = new Map<ViewPage, Disposable[]>(); // (what each page is listened to with)
  private visibleCount = 0;
  private disposables: Disposable[] = [];
  // The big Talpy's bests: the host's state, by key
  private readonly memento: { get(key: string): unknown; update(key: string, value: unknown): Promise<void> };

  // host: the window (its settings, its state, its clipboard); surfaces: where it shows the pages; settingsQuery:
  // what the page's Settings button shows (VS Code: "@ext:<extension id>"); lock: whether the screen is locked
  // (the core service's; none: never); extras: what the Agents page and the app's settings page ask of the session (none: nothing)
  constructor(
    private host: HostServices,
    surfaces: ViewSurfaces,
    private dash: Dashboard,
    private actions: Actions,
    private window: WindowPort,
    private settingsQuery: string,
    private lock?: LockState,
    private extras: PageExtras = {},
  ) {
    this.settings = settingsOf(host);
    this.memento = { get: (key) => host.state.get<unknown>(key, undefined), update: (key, value) => host.state.update(key, value) };
    this.disposables.push(
      // (this computer hidden: of its chats only those that run, dashboardState)
      dash.onState((state) => this.broadcast({ type: "state", state: dashboardState(state) })),
      dash.onPetEvent((e) => this.broadcast({ type: "petEvent", kind: e.kind, text: e.text, key: e.key })),
      // (each step between checks: only what the chats do now, not the whole state)
      dash.onLive((e) => this.broadcast({ type: "live", live: e.live })),
      dash.onInChat(() => this.broadcast({ type: "inChat", chat: dash.inChat })),
      dash.onRuleWaits(() => {
        const waits = dash.ruleWaits();
        if (waits) this.broadcast({ type: "ruleWaits", ...waits });
      }),
      // (the plan usage Refresh fetched came in: the Recap in sight reads again)
      dash.onUsageCameIn(() => this.broadcast({ type: "readAgain", recap: true })),
      surfaces.onDidOpen((page) => this.adopt(page)),
    );
    // (locked or unlocked: each page told how it shows now)
    if (lock) this.disposables.push(lock.onDidChange(() => {
      for (const page of this.pages) page.post({ type: "visible", visible: this.inSight(page.visible) });
    }));
    // (the pages the host showed before: a core that starts later takes them as they are)
    for (const page of surfaces.pages) this.adopt(page);
  }

  dispose(): void {
    for (const d of this.disposables) d.dispose();
    for (const listening of this.listening.values()) for (const d of listening) d.dispose();
    this.listening.clear();
    this.pages.clear();
    this.projectsShown.clear();
  }

  // A page that opened: it hears what the dashboard tells from now on, and counts while it's on screen (the
  // dashboard checks faster while one is; the Agents page shows no chat: it doesn't count); one whose script was ready
  // before gets all a ready page gets
  private adopt(page: ViewPage): void {
    if (this.pages.has(page)) return;
    this.pages.add(page);
    const counts = page.agents ? 0 : 1;
    let visible = page.visible;
    if (visible) this.visibleCount += counts;
    this.listening.set(page, [
      page.onDidReceive((m) => this.receive(page, m)),
      page.onDidChangeVisible((now) => {
        if (now === visible) return;
        visible = now;
        this.visibleCount += visible ? counts : -counts;
        this.visibilityChanged(page, visible);
      }),
      page.onDidClose(() => {
        if (visible) this.visibleCount -= counts;
        this.pages.delete(page);
        this.projectsShown.delete(page);
        for (const d of this.listening.get(page) ?? []) d.dispose();
        this.listening.delete(page);
        this.dash.setVisible(this.visibleCount > 0);
      }),
    ]);
    if (page.ready) this.sendAll(page);
    this.dash.setVisible(this.visibleCount > 0);
  }

  // (a page that shows makes the dashboard check faster, unless the screen is locked (Dashboard's lock): the page
  // itself is told it's hidden while it is, so nothing in it moves)
  private visibilityChanged(page: ViewPage, visible: boolean): void {
    page.post({ type: "visible", visible: this.inSight(visible) });
    this.dash.setVisible(this.visibleCount > 0);
  }

  // What a page that shows (visible) or doesn't is told: hidden while the screen is locked
  private inSight(visible: boolean): boolean {
    return visible && !this.lock?.locked;
  }

  // A tab of the view, shown in its loaded pages now; the view's own page
  // that isn't loaded yet (the caller shows it next) asks when it's ready.
  // No page that loads later (Open in Editor, hours on) starts on it.
  private shownTab: "chats" | "week" | "perms" | null = null;
  private ready = new WeakSet<ViewPage>(); // the pages that said they're ready
  showTab(tab: "chats" | "week" | "perms"): void {
    const view = [...this.pages].find((p) => !p.editorTab); // (the side bar's)
    this.shownTab = view && this.ready.has(view) ? null : tab;
    this.broadcast({ type: "showTab", tab });
  }

  // Refresh (the view's title bar, the Command Palette, an editor tab's
  // header): the chats and the plan usage, and in each page the Recap,
  // Permissions or Projects tab in sight reads again (they have no button
  // of their own for it)
  refresh(): void {
    this.dash.refreshAll();
    void this.dash.fetchUsage();
    this.broadcast({ type: "readAgain" });
  }

  // Play with Talpy (the view's ⋯ menu): a game with the big Talpy, in the
  // view's page (shown first) and in an editor tab's
  playWithTalpy(game?: GameName): void {
    this.broadcast({ type: "playWithTalpy", game });
  }

  // A scored game's best so far (metres), as every window keeps it
  private gameBest(game: ScoredGame): number {
    return nextBest(this.memento?.get(BEST_KEYS[game]), 0);
  }

  // Every page told (the session's settingRows too); the Agents page alone only the state (its Zoom): no tab, game or
  // Talpy is on it
  broadcast(message: HostMessage): void {
    for (const page of this.pages) if (!page.agents || message.type === "state") page.post(message);
  }

  // A page that's ready (its script said so, or it was before this core began): the state, whether it's in
  // sight, the chat you're in, the tab it shows first if one waits for it, the games' bests
  private sendAll(page: ViewPage): void {
    this.ready.add(page);
    page.post({ type: "state", state: dashboardState(this.dash.state()) });
    page.post({ type: "visible", visible: this.inSight(page.visible) });
    if (page.agents) return;
    if (this.dash.inChat) page.post({ type: "inChat", chat: this.dash.inChat });
    if (this.shownTab) page.post({ type: "showTab", tab: this.shownTab });
    page.post({ type: "gameBest", game: "run", best: this.gameBest("run") });
    page.post({ type: "gameBest", game: "dig", best: this.gameBest("dig") });
    this.shownTab = null;
  }

  // What a chat's menu acts with (chatActs.ts): this window's actions and Talpy Chat's panes
  private acts(): ChatActDeps {
    return { actions: this.actions, panes: this.panes, dash: this.dash, queueContinue: (chat, keep) => queueGoOn(this.dash, this.actions, chat, keep) };
  }

  // A chat the page names, as the extension knows it: what runs for it (its
  // open or stop command, its process) comes from the extension's own state,
  // never from the page
  private chatOf(m: { chat?: unknown }): ChatRef | null {
    const ref = m.chat && typeof m.chat === "object" ? (m.chat as { host?: unknown; key?: unknown }) : null;
    const state = this.dash.state();
    // (else one of a bigger check's recent chats, or of the Projects tab's, or one Talpy Chat has open that no list has:
    // its Not running row's, model.ts openRows)
    return ref ? findChatRef(state.status, state.hosts, ref.host, ref.key) ?? this.dash.moreChat(ref.host, ref.key) ?? this.dash.openChat(ref.host, ref.key) : null;
  }

  // A tile's chat by its id and host (a tile is that, never its row's key, which changes as the chat runs and ends:
  // "…/chat", "…/recent"), as the extension knows it: its running chat's row, else its recent or starred line
  private tileChatOf(m: { chat?: unknown }): ChatRef | null {
    const ref = m.chat && typeof m.chat === "object" ? (m.chat as { host?: unknown; chatId?: unknown; sessionId?: unknown; profileDir?: unknown }) : null;
    const id = ref && typeof ref.chatId === "string" && ref.chatId ? ref.chatId : ref && typeof ref.sessionId === "string" ? ref.sessionId : "";
    if (!ref || !CHAT_ID.test(id) || (ref.host !== undefined && ref.host !== null && typeof ref.host !== "string")) return null;
    const host = typeof ref.host === "string" ? ref.host : "";
    const state = this.dash.state();
    if (host && !state.hosts.some((h) => h.name === host)) return null;
    // (of its own agent, as the tile names it: a claude-acp chat has the id of the Claude chat it is; none named, a
    // Claude chat's)
    const profile = chatProfileOf(state, host, ref.profileDir);
    if (profile === null) return null;
    const { session, recent } = findPaneRow(state, host, id, true, profile);
    return session ? chatRefOf(session, host || undefined) : recent ? recentRef(recent, host || undefined) : null;
  }

  // A tile's chat no list shows (an older chat, a hidden one, one deleted meanwhile: the restore asks for every
  // tile the layout keeps), by its bare id, as the tile keeps it (keptChat: its ids, its account's profile, its name):
  // its conversation then says whether it's there. Only an id that's one (no path in it), on this computer or a host
  // the core knows; its profile as chatProfileOf takes it: one of that machine's accounts', else the machine's own (a
  // path or an agent's malformed: nothing), so a page names no folder of its own to read. Another agent's chat: its
  // profile as its agent's id, its ids as the agents' ids go (read from the agents' host, not a folder)
  private bareTileChat(m: { chat?: unknown }): ChatRef | null {
    const ref = m.chat && typeof m.chat === "object" ? (m.chat as Record<string, unknown>) : null;
    const acp = typeof ref?.profileDir === "string" && ACP_PROFILE_DIR.test(ref.profileDir);
    const isId = (v: unknown): v is string => typeof v === "string" && (acp ? CHAT_ID : BARE_ID).test(v);
    if (!ref || !isId(ref.sessionId) || (ref.chatId !== undefined && !isId(ref.chatId)) || typeof ref.name !== "string" || typeof ref.profileDir !== "string") return null;
    if (ref.host !== undefined && typeof ref.host !== "string") return null;
    const host = ref.host || "";
    const state = this.dash.state();
    if (host && !state.hosts.some((h) => h.name === host)) return null;
    const profileDir = chatProfileOf(state, host, ref.profileDir);
    if (profileDir === null) return null;
    const id = (ref.chatId as string | undefined) || ref.sessionId;
    return { key: id, sessionId: ref.sessionId, chatId: id, profileDir, name: ref.name, ...(host ? { host } : {}) };
  }

  // One of an account's memories (or its CLAUDE.md), or of the Projects tab's
  // (an SSH host's shown: as read there, on that host's account)
  private memoryOf(m: { groupId?: unknown; host?: unknown; memory?: unknown }): { memory: Memory; group: Group } | null {
    const state = this.dash.state();
    const host = this.projectHost(m.host);
    return findMemory(state.status, state.hosts, m.host, m.groupId, m.memory)
      ?? (host === null ? null : findProjectMemory(this.dash.projectsOn(host), this.statusOn(host), m.memory, host));
  }

  // A machine the page names for the Projects tab: undefined (this computer),
  // an SSH host shown, or null (anything else)
  private projectHost(host: unknown): string | undefined | null {
    if (host === undefined || host === null || host === "") return undefined;
    return typeof host === "string" && this.dash.shownHosts().includes(host) ? host : null;
  }

  // A machine's status as the view has it (a host's: its last answer)
  private statusOn(host: string | undefined) {
    const state = this.dash.state();
    return host ? state.hosts.find((h) => h.name === host)?.result ?? null : state.status;
  }

  // The Projects tab's chats, plans and memories (week.py --projects), to the
  // page that shows it: this computer's, and each SSH host's shown that
  // answered its last check (week.py --projects --on HOST, each on its own,
  // so a slow host holds up no other: what's read goes to the page as it
  // comes, once this computer's is in); read again for the pages that show it
  // after a star, a hide, a move or a delete (only the machine it was on:
  // which, "" this computer, else that host; none: every one). This computer
  // hidden (Hide This Computer): its projects are neither read nor sent
  private projectsShown = new Set<ViewPage>();
  private async sendProjects(page: ViewPage, which?: string): Promise<void> {
    const hidden = this.dash.thisComputerHidden();
    let local: { data?: ProjectsData; error?: string } = { data: hidden ? undefined : this.dash.projectsRead() ?? undefined };
    const send = () => page.post({ type: "projects", data: local.data ?? null, error: local.error ?? "", hosts: this.dash.hostProjectsRead() });
    if (which) {
      const read = this.dash.readHostProjects(which);
      send();   // (its read on its way)
      await read;
      send();
      return;
    }
    const hosts = which === "" ? [] : this.dash.answeringHosts().map((h) => this.dash.readHostProjects(h));
    const here = hidden ? Promise.resolve().then(send) : this.dash.projects().then((answer) => {
      local = answer;
      send();
    });
    await Promise.all(hosts.map((read) => Promise.all([read, here]).then(send)));
    await here;
  }

  private projectsChanged(host?: string): void {
    for (const page of this.projectsShown) if (this.pages.has(page)) void this.sendProjects(page, host ?? "");
  }

  // One of an account's plans the page names, as the extension knows it now
  // (else one of the Projects tab's, an SSH host's shown too)
  private planOf(m: { groupId?: unknown; host?: unknown; plan?: unknown }): { plan: PlanItem; group: Group } | null {
    const state = this.dash.state();
    const host = this.projectHost(m.host);
    return findPlan(state.status, state.hosts, m.host, m.groupId, m.plan)
      ?? (host === null ? null : findProjectPlan(this.dash.projectsOn(host), this.statusOn(host), m.plan, host));
  }

  // What a Delete names, as the extension knows it: a chat by its id,
  // profile and machine, an account's plan or memory by its key (an account's
  // CLAUDE.md is never deleted from here)
  private deleteTarget(m: { kind?: unknown; groupId?: unknown; host?: unknown; id?: unknown }, chat: ChatRef | null):
    { kind: "chat" | "plan" | "memory"; id: string; profileDir: string; host?: string } | null {
    if (m.kind === "chat") return chat ? { kind: "chat", id: chat.chatId || chat.sessionId, profileDir: chat.profileDir, host: chat.host } : null;
    if (m.kind === "plan") {
      const found = this.planOf({ groupId: m.groupId, host: m.host, plan: m.id });
      return found ? { kind: "plan", id: found.plan.slug, profileDir: found.plan.profileDir, host: found.group.host } : null;
    }
    if (m.kind === "memory") {
      const found = this.memoryOf({ groupId: m.groupId, host: m.host, memory: m.id });
      return found && found.memory.type !== "account" ? { kind: "memory", id: found.memory.key, profileDir: "", host: found.group.host } : null;
    }
    return null;
  }

  private receive(page: ViewPage, raw: unknown): void {
    if (!raw || typeof raw !== "object" || typeof (raw as { type?: unknown }).type !== "string") return;
    // (a dialog the page drew for a host with none of its own: the host's to answer, never the dashboard's)
    if (isDialogPageMessage(raw)) return;
    const m = raw as WebviewMessage;
    const text = (v: unknown) => (typeof v === "string" && v ? v : undefined);
    const chat = "chat" in m ? this.chatOf(m) : null;
    switch (m.type) {
      case "ready":
        this.sendAll(page);
        break;
      case "open":
        // (a click on a chat: its tab, unless clicks open the chat itself; a made-up one: neither)
        if (chat && this.panes && this.settings.clickOpensPane()) {
          if (!this.actions.demoOnly()) this.panes.open(chat, "chat");
        }
        else if (chat) void this.actions.open(chat);
        break;
      case "openPane": {
        // (tile: in a tile of the app's chat area; one the page shows asked again, the session gone and back,
        // may name a row's key the chat has no more: a tile is its chat's id, so it's found by that; one no list shows,
        // by its bare id)
        // (restore: a tile the page keeps, asked for again: there already, it isn't brought up. No tile asked (a recent
        // chat's click, a review's button): where Open chats in says, as a click on a row)
        const tile = m.tile === true;
        const found = chat ?? (tile ? this.tileChatOf(m) ?? this.bareTileChat(m) : null);
        if (found && this.panes && !this.actions.demoOnly()) this.panes.open(found, m.tab === "review" ? "review" : "chat", tile || undefined, tile && m.restore === true);
        break;
      }
      case "openWindow":
        if (chat) void this.actions.open(chat);
        break;
      case "answerPermission":
        // (to the prompt the row showed: one the chat asks after it isn't answered)
        if (chat && this.panes && isDecision(m.decision) && !this.actions.demoOnly())
          void this.panes.answer(chat, m.decision, askShownOf(m.shown), typeof m.note === "string" ? m.note : "", answersOf(m.answers) ?? undefined);
        break;
      case "openInClaudeCode":
        if (chat) void this.actions.openInClaudeCode(chat);
        break;
      case "moveToClaudeCode":
        if (chat) void this.actions.moveToClaudeCode(chat);
        break;
      case "stop":
        // (another coding agent's: its turn stops through its own interrupt, as its menu's Stop; never Claude's stop)
        if (chat && isAcp(chat.profileDir as AgentId)) void runChatAct(this.acts(), chat, { act: "stop" });
        else if (chat) void this.actions.stop(chat);
        break;
      case "dismiss":
        if (chat) void this.actions.dismiss(chat);
        break;
      case "hide": {
        // (a plan or memory by its key, as the extension knows it; a project by its folder, this computer's or a host's shown)
        const id = m.kind === "plans" ? this.planOf({ groupId: m.groupId, host: m.host, plan: m.id })?.plan.slug
          : m.kind === "memories" ? this.memoryOf({ groupId: m.groupId, host: m.host, memory: m.id })?.memory.key
          : m.kind === "projects" && typeof m.id === "string" && m.id.startsWith("/") ? m.id : undefined;
        const host = this.projectHost(m.host);
        if (!id || (m.kind === "projects" && host === null)) break;
        void this.actions.hide(m.kind, id, m.kind === "projects" ? host ?? undefined : text(m.host)).then((ok) => {
          if (ok && m.kind === "projects") return this.sendProjects(page, host ?? "");
          if (ok) this.projectsChanged(text(m.host));
        });
        break;
      }
      case "delete": {
        // (the line asked first)
        const what = this.deleteTarget(m, chat);
        // (a chat deleted: its Talpy Chat closes too, as Hide's does)
        if (what) void this.actions.delete(what.kind, what.id, what.profileDir, what.host).then((ok) => {
          if (ok && what.kind === "chat" && chat) this.panes?.close(chat);
          this.projectsChanged(what.host);
        });
        break;
      }
      case "deleteDescribe": {
        // what Delete would do, for the question on the line
        const what = this.deleteTarget(m, chat), key = text(m.key);
        if (!key) break;
        const answer = what ? this.actions.describeDelete(what.kind, what.id, what.profileDir, what.host)
          : Promise.resolve({ ok: false, question: "", message: "It can't be deleted." });
        void answer.then(
          (a) => page.post({ type: "deleteAsk", key, ...a }),
          () => page.post({ type: "deleteAsk", key, ok: false, question: "", message: "It can't be deleted." }),
        );
        break;
      }
      case "moveDescribe": {
        // what Move to Project… (or a plan dropped on a project) would do, for the question
        const key = text(m.key), found = this.planOf({ groupId: m.groupId, host: m.host, plan: m.id });
        if (!key) break;
        const folder = text(m.folder), back = m.back === true;
        const answer = found && (!folder || folder.startsWith("/"))
          ? this.actions.describeMove(found.plan, found.group.host, folder, back)
          : Promise.resolve({ ok: false, answer: null, message: "That plan isn't listed anymore." });
        void answer.then(
          (a) => page.post({ type: "moveAsk", key, ...a }),
          () => page.post({ type: "moveAsk", key, ok: false, answer: null, message: "It can't be moved." }),
        );
        break;
      }
      case "movePlan": {
        // (the question was answered)
        const found = this.planOf({ groupId: m.groupId, host: m.host, plan: m.id }), folder = text(m.folder);
        const ifExists = m.ifExists === "keep" || m.ifExists === "replace" ? m.ifExists : undefined;
        if (found && (!folder || folder.startsWith("/")))
          void this.actions.movePlan(found.plan, found.group.host, folder, m.back === true, m.keepThere !== false, ifExists)
            .then(() => this.projectsChanged(found.group.host));
        break;
      }
      case "share":
        if (chat) void this.actions.share(chat);
        break;
      case "zoom":
        if (m.step === 1 || m.step === -1 || m.step === 0)
          void Promise.resolve(this.host.settings.update("zoom", zoomStep(this.host.settings.get<unknown>("zoom", undefined), m.step), "global")).catch(() => undefined);
        break;
      case "compareChanges":
        if (chat) void this.actions.compareChanges(chat, m.turn === true);
        break;
      case "openAgentRun":
        if (chat && typeof m.agentId === "string" && AGENT_ID.test(m.agentId)) void this.actions.openAgentRun(chat, m.agentId);
        break;
      case "openAgentChat":
        if (chat && typeof m.agentId === "string" && AGENT_ID.test(m.agentId) && this.panes && !this.actions.demoOnly())
          this.panes.openAgent(chat, m.agentId);
        break;
      case "dismissDigest":
        this.dash.dismissDigest();
        break;
      case "newChat":
        void this.actions.newChat(text(m.groupId), text(m.host));
        break;
      case "addAgent":
        void this.actions.addAgent();
        break;
      case "handOver": {
        // only to one of the chat's machine's accounts, as the extension knows them
        const state = this.dash.state();
        const to = shareAccounts(machineStatus(state, chat?.host)).find((g) => g.shareProfile === m.profile);
        if (chat && to?.shareProfile) void this.actions.handOver(chat, to.shareProfile);
        break;
      }
      case "openPlan": {
        if (chat?.plan) void this.actions.openPlan({ ...chat.plan, profileDir: chat.profileDir }, chat.host, m.edit === true);
        else {
          const found = this.planOf(m);
          if (found) void this.actions.openPlan(found.plan, found.group.host, m.edit === true);
        }
        break;
      }
      case "sendPlanFeedback": {
        // (this computer's plans: an SSH host's chat isn't sent feedback from here)
        if (chat?.plan && !chat.host) void this.actions.sendPlanFeedback({ ...chat.plan, profileDir: chat.profileDir, chatId: chat.chatId ?? chat.sessionId });
        else if (!chat) {
          const found = this.planOf(m);
          if (found && !found.group.host) void this.actions.sendPlanFeedback(found.plan);
        }
        break;
      }
      case "openMemory": {
        const found = this.memoryOf(m);
        if (found) void this.actions.openMemory(found.memory, found.group.host, m.edit === true);
        break;
      }
      case "carryOutPlan": {
        const found = this.planOf(m);
        if (found) void this.actions.newChat(found.group.id, found.group.host, found.plan);
        break;
      }
      case "continuePlanChat": {
        const found = this.planOf(m);
        if (found) void this.actions.continuePlanChat(found.plan, found.group);
        break;
      }
      case "sharePlan": {
        const found = this.planOf(m);
        if (found) void this.actions.sharePlan(found.plan, found.group);
        break;
      }
      case "findChat":
        void this.actions.findChat();
        break;
      case "startQueued": {
        // (a task of this computer's queue, as the extension knows it)
        const t = this.dash.state().status?.queue?.find((q) => q.id === m.id);
        if (t && !this.actions.demoOnly()) void this.dash.startQueued(t, m.now === true);
        break;
      }
      case "openOverlap": {
        // (found in the extension's own state: the row, then its first overlap's row)
        const state = this.dash.state();
        const where = chat?.host ? state.hosts.find((h) => h.name === chat.host)?.result : state.status;
        const row = where?.groups.flatMap((g) => g.sessions).find((s) => s.key === chat?.key);
        const other = row?.overlaps?.[0];
        const ref = other ? findChatRef(state.status, state.hosts, chat?.host, other.key) : null;
        if (ref) void this.actions.open(ref);
        break;
      }
      case "unqueue":
        if (this.dash.state().status?.queue?.some((q) => q.id === m.id)) void this.actions.unqueue(m.id);
        break;
      case "star": {
        // (its id from the extension's own state: a chat, or one of an account's plans)
        const found = chat ? null : this.planOf(m);
        const done = () => this.projectsChanged(chat ? chat.host : found?.group.host);
        if (chat) void this.actions.star("chats", markIdOf(chat), chat.host, m.on === true).then(done);
        else if (found) void this.actions.star("plans", found.plan.slug, found.group.host, m.on === true).then(done);
        break;
      }
      case "keepGoing":
        if (chat) void this.actions.keepGoing(chat, m.on === true); // (an SSH host's too: kept here)
        break;
      case "remoteControl":
        if (chat) void this.actions.remoteControl(chat, m.on === true);
        break;
      case "openRemoteControl":
        if (chat) void this.actions.openRemoteControl(chat);
        break;
      case "queueContinue":
        // (found in the extension's own state: the row or recent chat, when it can go on, and its account;
        // or one of the recent chats a bigger check listed, Show N More: queueContinueOf)
        if (chat) void queueGoOn(this.dash, this.actions, chat, m.keep === true);
        else this.dash.setActionError("Couldn't queue it: that chat isn't listed anymore, or no usage limit stops it now.");
        break;
      case "chatAct": {
        // (an item of the chat's menu: only for a chat it knows, as it knows it, and only one of the menu's acts; the
        // page told what came of it, by the act's id: a switch that didn't take flips back. A Star reads the Projects
        // tab again, as the star message does)
        const id = typeof m.id === "number" && Number.isSafeInteger(m.id) ? m.id : undefined;
        const done = (ok: boolean) => id !== undefined && page.post({ type: "chatActDone", id, ok });
        if (!chat || !isChatAct(m.act)) {
          done(false);
          break;
        }
        const act = m.act;
        void runChatAct(this.acts(), chat, act).then((r) => r.ok, () => false).then((ok) => {
          if (act.act === "star") this.projectsChanged(chat.host);
          done(ok);
        });
        break;
      }
      case "loginHost":
        if (text(m.host) && this.dash.shownHosts().includes(m.host)) void this.actions.loginHost(m.host);
        break;
      case "disconnectHost":
        if (text(m.host) && this.dash.shownHosts().includes(m.host)) void this.actions.disconnectHost(m.host);
        break;
      case "login":
        void this.actions.login(text(m.groupId), text(m.host));
        break;
      case "refresh":
        if (text(m.host)) void this.dash.pollHost(m.host as string);
        else this.refresh();
        break;
      case "showRemoved":
        void this.actions.showHidden("chats", text(m.host) ?? null);
        break;
      case "showHidden":
        if (text(m.host)) void this.actions.showHiddenOn(m.host);
        break;
      case "hideHost":
        if (text(m.host)) void this.actions.hideHost(m.host);
        break;
      case "showHost":
        if (text(m.host)) void this.actions.showHost(m.host);
        break;
      case "hideThisComputer":
        void this.actions.hideThisComputer();
        break;
      case "showThisComputer":
        void this.actions.showThisComputer();
        break;
      case "keepOff": {
        // (a chat a host that isn't shown keeps going: only one this computer's status lists as kept there)
        const kept = text(m.chatId) && text(m.host) ? keptChat(this.dash.state().status, m.chatId, m.host) : null;
        if (kept) void this.actions.keepOff(kept.chat, m.host as string);
        break;
      }
      case "pickHosts":
        void this.actions.pickHosts();
        break;
      case "startContainer":
        if (text(m.host)) void this.actions.startContainer(m.host);
        break;
      case "setupUsageBars":
        this.window.setUpUsageBars();
        break;
      case "openSettings":
        void this.host.openSettings(m.key === "oldChats" ? "talpyDen.oldChats" : this.settingsQuery);
        break;
      case "week": {
        const asked = weekAsked(m.back, m.accounts, m.span, m.machines);
        void this.dash.week(asked.back, asked.accounts, asked.span, asked.machines).then(({ recap, error }) =>
          page.post({ type: "week", ...asked, recap: recap ?? null, error: error ?? "" }),
        );
        break;
      }
      case "limits": {
        const [account = ""] = weekAsked(0, [m.account]).accounts;
        void this.dash.limits(account).then(({ data, error }) =>
          page.post({ type: "limits", account, data: data ?? null, error: error ?? "" }),
        );
        break;
      }
      case "weekRule": {
        const ask = weekRuleAsked(m);
        const host = permsHost(m.host);
        if (!ask || host === null) {
          // (refused: the page still hears back, which frees its buttons)
          page.post({ type: "weekRule", id: ask && !ask.allow ? ask.id : "", host: text(m.host) ?? "", ok: false, message: REFUSED });
          break;
        }
        const id = ask.allow ? "" : ask.id;
        void this.dash.weekRule(ask, host).then(({ ok, message }) =>
          page.post({ type: "weekRule", id, host, ok, message }),
        );
        break;
      }
      case "projects":
        if (m.shown === false) this.projectsShown.delete(page);
        else {
          this.projectsShown.add(page);
          void this.sendProjects(page);
        }
        break;
      case "recentMore": {
        // (an account of this computer's or of a host shown; a few pages of it)
        const host = text(m.host);
        const count = typeof m.count === "number" && Number.isInteger(m.count) && m.count > 0 && m.count <= 2000 ? m.count : 0;
        if (!count || !text(m.groupId) || (m.host !== undefined && !(host && this.dash.shownHosts().includes(host)))) break;
        void this.dash.recentMore(m.groupId, host, count).then((more) =>
          page.post({ type: "recentMore", groupId: m.groupId, ...(host ? { host } : {}), recent: more?.recent ?? [], asked: more?.asked ?? 0 }),
        );
        break;
      }
      case "agentChats": {
        // (an agent's group the dashboard shows, on this computer or a host shown: the agent's own list of its chats
        // there, as you look at them: its Recent chats opened, or open as the window shows. This may load the agents'
        // code for it)
        const host = text(m.host), groupId = text(m.groupId);
        if (!groupId || (m.host !== undefined && !(host && this.dash.shownHosts().includes(host)))) break;
        const agent = groupId.includes("@") ? (groupId.slice(0, groupId.indexOf("@")) as AgentId) : null;
        const state = this.dash.state();
        if (!isAcp(agent) || !allGroups(state.status, state.hosts).some((g) => g.id === groupId && g.agent === agent && (g.host ?? "") === (host ?? ""))) break;
        void this.dash.listAgentChats(host ?? "", agent, { make: () => this.actions.agents?.() });
        break;
      }
      case "newChatIn": {
        // (a folder the projects list named, on this computer or the SSH host shown it's on: New Chat on that machine, in
        // that folder. from: the account it's known from, where one there has it)
        const host = this.projectHost(m.host);
        if (host === null || typeof m.path !== "string" || !m.path.startsWith("/")) break;
        const from = this.statusOn(host)?.groups.find((g) => (g.profileKeys ?? []).includes(m.profileDir))?.id;
        // (its folder as week.py says it, from your home wherever that is)
        const short = typeof m.short === "string" && m.short && m.short.length < 4096 ? m.short : m.path.replace(/^\/home\/[^/]+/, "~");
        if (!host || this.dash.projectsOn(host)?.projects.some((p) => p.path === m.path))
          void this.actions.newChat(undefined, host, undefined, undefined, { path: m.path, short, ...(from ? { from } : {}) });
        break;
      }
      case "perms":
        void this.dash.perms().then(({ data, error }) => {
          page.post({ type: "perms", data: data ?? null, error: error ?? "" });
          const waits = this.dash.ruleWaits();
          if (waits) page.post({ type: "ruleWaits", ...waits });
        });
        break;
      case "weekRevoke": {
        const id = weekRevokeAsked(m.id);
        const host = permsHost(m.host);
        if (!id || host === null) {
          page.post({ type: "weekRevoke", id: id ?? "", host: text(m.host) ?? "", ok: false, message: REFUSED });
          break;
        }
        // (another agent's: agents/acp/rules.ts takes only what its own list has, whatever the page names)
        void (m.agent === undefined ? this.dash.weekRevoke(id, host) : this.dash.agentRevoke(id, host, m.cancel === true)).then(({ ok, message }) =>
          page.post({ type: "weekRevoke", id, host, ok, message }),
        );
        break;
      }
      case "shareCard":
        if ((m.how === "save" || m.how === "copy") && typeof m.png === "string" && m.png.length < 8_000_000
            && typeof m.name === "string" && /^talpy-den-(day|week|month|all)-[\w-]{1,20}\.png$/.test(m.name))
          void this.actions.shareCard(m.how, m.name, m.png);
        break;
      case "openWeekChat":
        // (a Claude chat's: an account's profile this computer's status names, whatever its folder's name, else one in an
        // account's form, else none (a lane of no account the Recap knows: this computer's own, as chatProfileOf has
        // it); another agent's as its id goes)
        if (typeof m.chatId === "string" && CHAT_ID.test(m.chatId) && typeof m.profileDir === "string"
            && (m.profileDir === "" || claudeProfiles(this.dash.state(), "").has(m.profileDir) || PROFILE_DIR.test(m.profileDir)
                || ACP_PROFILE_DIR.test(m.profileDir)))
          void this.actions.openWeekChat(m.chatId, m.profileDir, text(m.name) ?? m.chatId.slice(0, 8),
                                         typeof m.cwd === "string" && m.cwd.startsWith("/") ? m.cwd : "");
        break;
      case "copy":
        if (typeof m.text === "string" && TIP_COMMAND.test(m.text)) void this.host.clipboard.write(m.text);
        break;
      case "gameBest": {
        if (m.game !== "run" && m.game !== "dig") break;
        // (the larger of the kept one and the game's: a stale view never lowers it)
        const best = nextBest(this.memento?.get(BEST_KEYS[m.game]), m.best);
        if (best === this.gameBest(m.game)) break;
        void this.memento.update(BEST_KEYS[m.game], best);
        this.broadcast({ type: "gameBest", game: m.game, best }); // (the other views know it too)
        break;
      }
      case "openUsagePage":
        void this.host.openExternal(USAGE_PAGE);
        break;
      case "settingRow": {
        // (the app's settings page's rows the core fills in: its session's alone; one from VS Code's page is ignored)
        const ask = this.host.environment.client === "app" ? rowAsk(m) : null;
        if (ask && this.extras.rows) void this.extras.rows.hear(ask);
        break;
      }
      case "accountsPage": {
        // (the Agents page's Claude accounts: answered to the page that asked)
        const ask = accountsAsk(m);
        if (ask && this.extras.accounts) void this.extras.accounts.page(ask, (told) => page.post(told));
        break;
      }
      case "storedChats": {
        const ask = storedAsk(m);
        if (ask && this.extras.oldChats) void this.extras.oldChats.hear(ask, (told) => page.post(told));
        break;
      }
      case "agentsPage":
      case "agentServers":
        // (the Agents page: answered to the page that asked, each message checked there)
        if (this.extras.agents) {
          // (a failure logged by its kind alone: what it says may hold a host's or an agent's words)
          const failed = (e: unknown) => this.host.log.warn(`agents page: ${e instanceof Error ? e.name : typeof e}`);
          try {
            void this.extras.agents().hear(m, (told) => page.post(told)).catch(failed);
          } catch (e) {
            failed(e);
          }
        }
        break;
    }
  }
}
