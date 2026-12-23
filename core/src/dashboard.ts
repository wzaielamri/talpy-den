// What the view and the status bar show: this computer's status and the SSH
// hosts', polled with the widget's backend. This computer is checked the
// moment a chat changes (LiveWatch: its session file), and in between every
// pollInterval while the view is open and a chat works (every 10 s while
// it's hidden: the status bar and notifications still need it); with live
// mode, whose hook hands on each step as it happens, every 6 s at most
// often; while no chat works, every idlePollInterval (20 s). Without the
// watching: every pollInterval (10 s hidden). A view shown on a locked screen counts as hidden. Hosts every
// remotePollSeconds.
// What it asks of the window (its focus, settings, folders, dialogs) goes through the host; Claude Code's
// panel, through the editor port.

import * as fs from "node:fs";
import { join } from "node:path";
import { CLAUDE_CODE, isAcp, registryIdOf, type AcpAgentId, type AgentId } from "./agents";
import { AwayWatch, type Digest } from "./away";
import type { AcpHost, HostEvent } from "./agents/acp/host";
import { CONSENT_FILE, OPTIONS_FILE, recordsPath, stateDirOf } from "./agents/acp/recordsPath";
import type { AgentRules } from "./agents/acp/rules";
import type { Launch } from "./agents/acp/registry";
import type { AgentRows, KnownChat } from "./agents/acp/rows";
import type { Answer, Backend, HostContainers, ProjectFolders, SshHost } from "./agents/claudeCode/backend";
import { Emitter, type Disposable, type Event } from "./events";
import type { LockState } from "./platform/linux/lock";
import type { HostServices } from "./host";
import { readable, UNREADABLE } from "./hostAnswer";
import type { ClientKind } from "./protocol/hello";
import type { EditorPort } from "./ports";
import { cacheDir, type Settings, settingsOf } from "./settings";
import { HostWatch, watchName, type WatchAnswer } from "./agents/claudeCode/hostWatch";
import { LiveWatch } from "./agents/claudeCode/live";
import type { Notifier } from "./notify";
import { Phone, phoneTexts } from "./phone";
import { containerFromAuthority, hostFromAuthority, portFromAuthority, sshPort } from "./agents/claudeCode/remoteHost";
import { withInstructions } from "./agents/instructions";
import { demoHostProjects, demoLimits, demoPerms, demoProjects, demoState, demoWeek } from "./shared/demo";
import { afterTurnWaits, allGroups, chatMark, chatsNeedingYou, clockText, containerDetail, containerOf, dateText, findProjectChat, hookedAtWork, hostLabel, keptChat, limitReset, liveFromRows, machineStatus, needsYou, NOT_ON_WINDOWS, queuedWhat, recentRef, setClock, shareUsage, talpyChatHere, talpyPlace, toLocalClock, trackKey, unseenHostItems, unseenQuiet, usageCameIn, withLive, type ChatSpot, type RecentMore } from "./shared/model";
import { foldersOf, withAgentChats, type ProjectChat } from "./shared/projects";
import { chatRef, noLinks } from "./notify";
import { cleanupText, oldChatsDetail, overridesNote, riskText, SETTING_OF } from "./agents/claudeCode/oldChats";
import { oldestAsk, type OldestAsk } from "./oldest";
import { OpenedChats, openedKey, openedSince } from "./openedChats";
import type { ChatMark, ChatRef, ClaudeCodeInfo, ContainerInfo, ContainerNote, DigestCard, Group, HostProjects, HostState, LimitHistory, LiveView, OpenChat, PermissionAsk, PermsData, PetEventKind, ProjectsData, QueuedTask, RecentChat, RuleNote, RuleWait, Status, ViewState, WeekRecap, WeekSpan, FoundChat } from "./shared/types";
import type { WeekRuleAsk } from "./shared/week";
import { mergeChanges, TransitionTracker, type Changes, type PetEvent } from "./transitions";
import { applyHolds, holdKey, type StaleHold } from "./holds";

const HIDDEN_POLL_MS = 10000;
// An SSH host or a container that isn't shown, whose chats that keep going are all idle there, with nothing
// queued for it: checked this often (nothing of it can hit a limit meanwhile; unseenQuiet)
const UNSEEN_QUIET_MS = 5 * 60_000;
const LIVE_WORKING_MS = 6000; // watched, a chat works, live mode (or the window isn't focused)
const DIGEST_SHOWN_MS = 60 * 60000; // the away card stays this long, unless closed
const cardOf = (d: Digest, at: number): DigestCard => ({ title: d.title, lines: d.lines, at, first: d.first && chatRef(d.first.session, d.first.host) });
const DEMO_STEP_MS = 8000; // (TALPY_DEN_DEMO_STEP_MS in the window's environment: a test's own pace, demoStepMs)
const MESSAGE_MS = { error: 10000, info: 12000 };
const PHONE_MS = 60000; // a text to the phone (jump.py: kdeconnect-cli takes up to 10 s for each list, 15 s a ping)
const COPILOT: AcpAgentId = "acp:github-copilot-cli"; // (its own list of rules: the Permissions tab)
const ACP_PACE_MS = 1000; // an agent's chat that changes as it works (its reply as it comes): its row made again this often at most

// How often demo mode's story moves on: DEMO_STEP_MS, or a whole number of ms (1000 or more) the window's
// environment gives as TALPY_DEN_DEMO_STEP_MS (the tests hold the story still with it, in the window and in its
// core alike: the core reads the window's environment)
export function demoStepMs(env: Readonly<NodeJS.ProcessEnv>): number {
  const ms = Number(env.TALPY_DEN_DEMO_STEP_MS);
  return Number.isInteger(ms) && ms >= 1000 ? ms : DEMO_STEP_MS;
}

// Which copy looks after the chats that keep going, for talpy_den.py --keeper (look_after_kept: one copy at a
// time, and a usage cap's hold is its setter's, hold_over): a VS Code window, by its session (VS Code's
// env.sessionId, as hostWatch's watchName), so it's the same window run in-process, connected to Talpy Den's core
// (one process for every window, each with its own settings and cap), or connected again after the core restarted
// or after a fall back in-process: a hold it set stays its own, and a cap it changes still releases it. A window
// with no session id goes by its process (vscode:<pid>, as before the core). The app's session is named the same
// way after its kind of window (app:<session>: HostServices.environment.client)
export function keeperName(session: string, pid: number, client: ClientKind = "vscode"): string {
  return session ? `${client}:${session}` : `${client}:${pid}`;
}

// The agents' rows' code (agents/acp/rows.ts), loaded as first used: a require() of the agents' own file, read only
// when it's called, as the agents' other code is (agents/agentHost.ts)
function agentsRows(): typeof import("./agents/acp/rows") {
  return require("./agents/acp/rows") as typeof import("./agents/acp/rows");
}

// What you allowed other agents, for the Permissions tab (agents/acp/rules.ts), loaded the same way
function agentsRules(): typeof import("./agents/acp/rules") {
  return require("./agents/acp/rules") as typeof import("./agents/acp/rules");
}

export class Dashboard implements Disposable {
  private status: Status | null = null;
  private errorText = "";
  private hosts = new Map<string, HostState>();
  // ~/.ssh/config's hosts and the containers for the hosts picker: this
  // computer's (at start, as the picker opens, on Reload) and each connected
  // SSH host's (once it connects, on Reload), never on a timer
  sshHostList: SshHost[] = [];
  containersHere: ContainerInfo[] = [];
  containerNotes: ContainerNote[] = [];
  hostContainers: Record<string, HostContainers> = {};
  private actionError = "";
  private actionInfo = "";
  private messageTimers: { error?: NodeJS.Timeout; info?: NodeJS.Timeout } = {};
  private visible = false;
  private localBusy = false;
  private hostBusy = new Set<string>();
  private hostAgain = new Set<string>(); // an action there while its check ran: checked again after it
  private hostAnswered = new Map<string, number>(); // host -> when its last check that answered started
  private unseenBusy = new Set<string>(); // (checkUnseen)
  private unseenIdle = new Set<string>(); // a host not shown that's stopped or gone: not checked again (as a shown one)
  private unseenQuietUntil = new Map<string, number>(); // a host not shown with only idle chats that keep going: not before then
  private localTimer?: NodeJS.Timeout;
  private hostTimer?: NodeJS.Timeout;
  private retryTimer?: NodeJS.Timeout; // Python didn't work: try again (its own timer: polls mustn't cancel it)
  private demoTimer?: NodeJS.Timeout;
  // Chats you put aside (holds.ts): the holds asked to be cleared ("<host>|<chat>|<at>", until the status no longer
  // lists them), and the next snooze's end (one timer, at that moment only: then the chat counts again)
  private holdsCleared = new Set<string>();
  private holdTimer?: NodeJS.Timeout;
  private holdTimerAt: number | null = null;
  private demoPhase: number | null = null;
  private projectsData: ProjectsData | null = null; // the Projects tab's, as last read
  // each SSH host's (week.py --projects --on HOST), as last read; the reads on their way
  private hostProjectsData = new Map<string, HostProjects>();
  private hostProjectsReads = new Map<string, Promise<void>>();
  private moreRecent = new Map<string, RecentMore>(); // "host|account id": its recent chats as a bigger check listed them
  private tracker = new TransitionTracker();
  // Other coding agents' chats (agents/acp): the host as the session has it, once a window used an agent (never made
  // here), its events heard; each machine's groups of them as last made
  private acpPeek?: () => AcpHost | undefined;
  private acpHeard?: { host: AcpHost; listener: Disposable };
  private acpNow = new Map<string, Group[]>(); // machine key ("": this computer) -> its agents' groups (a machine with none: not in it)
  private acpSeen = ""; // (acpNow as JSON: made again with no change, nothing is told)
  private acpTimer?: NodeJS.Timeout; // (a chat that changes as it works: made again after ACP_PACE_MS)
  private acpSoon = false; // (made again at once, at the next turn of the loop)
  // The agents' rows (agents/acp/rows.ts: their records, their own lists of their chats), made as the first agent's
  // chat or record is there to show: its code is the agents', loaded then
  private agentRules?: AgentRules; // (the Permissions tab's, of the other agents)
  private agentRows?: AgentRows;
  private readonly changedThere = new Map<string, Record<string, string[]>>(); // machine -> the files each of Claude's chats there changed, by its row's key (takeChanged)
  private rowsRefused = false; // (their code couldn't be loaded: tried once, said once)
  rowsCode?: () => typeof import("./agents/acp/rows"); // (how the agents' rows' code is loaded: a test's own)
  // How an agent starts on a machine, to ask it for its list or open one of its chats (sessionId): as that chat
  // started (its record's), else as the agents' host last started it there, else as a new chat with it would start
  // (agents/acp/rows.ts launchOf). A test's own
  agentLaunch: (machine: string, agent: AcpAgentId, sessionId?: string) => Promise<Launch | null> = (machine, agent, sessionId) => this.rows().launchOf(machine, agent, sessionId);
  private disposables: Disposable[] = [];
  private disposed = false;
  platform: string = process.platform; // (the computer's: "win32" runs no check; a test's own)
  private windowHost: string | undefined;
  private claudeCodeAvailable = false;
  private claudeCodeCheckedAt = 0;
  // Chats that finished a turn while you weren't looking (trackKey -> when)
  private unseen = new Map<string, number>();
  // Chats that began to need you while you weren't looking (trackKey), as long as they do: the tray's icon blinks
  private unseenWaiting = new Set<string>();
  // How many turns finished while you weren't looking, ever (each one put in unseen): the tray's icon pulses as it grows
  private finishes = 0;
  // Chats that finished a turn you haven't looked at yet (the focus view's
  // Finished lines, as in the widget): trackKey -> when, until you open that
  // chat (its tab, or the chat itself). Unlike unseen, showing the view leaves them.
  private finishedUnopened = new Map<string, number>();
  lookingAt: (id: string) => boolean = () => false; // (a chat's tab shows it: ChatPanes)
  // The chats Talpy Chat has open in this window (ChatPanes: setOpenChats), for the page: each is listed (model.ts openRows)
  private openChats: OpenChat[] = [];
  // Where a chat opens by default, in a window that has Talpy Chat's view in the side bar besides tabs (VS Code 1.106
  // or later; the session's, from its window's PaneSurfaces.place): the view's settings say so (ViewSettings.chatPlace)
  chatPlace: () => "sideBar" | "tab" | null = () => null;
  private away: AwayWatch;
  private phone: Phone; // (while you're away: phone.ts, the app's session only)
  private digest: { card: DigestCard; told: Digest } | null = null;
  private readonly openedChats: OpenedChats; // (which chats you've been at, in any window)
  private inFrontAt = ""; // (the chats in front of you, as last noted there)
  private readonly onStateEmitter = new Emitter<ViewState>();
  private readonly onUnseenEmitter = new Emitter<void>();
  // (what finished unseen changed: the Activity Bar badge's count; or what began to need you unseen: the tray's blink)
  readonly onUnseen = this.onUnseenEmitter.event;
  private readonly onPetEventEmitter = new Emitter<PetEvent>();
  private readonly onLiveEmitter = new Emitter<{ live: Record<string, LiveView>; changed: string[] }>();
  readonly onState = this.onStateEmitter.event;
  readonly onPetEvent = this.onPetEventEmitter.event;
  // What this computer's running chats do now, between checks (live mode);
  // changed: the session ids whose view is new
  readonly onLive = this.onLiveEmitter.event;
  // The plan usage Refresh fetched came in (fetchUsage): the Recap reads again
  private readonly onUsageCameInEmitter = new Emitter<void>();
  readonly onUsageCameIn = this.onUsageCameInEmitter.event;
  // A rule that waits for GitHub Copilot's chats to be done, or how one that waited went
  private readonly onRuleWaitsEmitter = new Emitter<void>();
  readonly onRuleWaits = this.onRuleWaitsEmitter.event;
  // The Projects tab's projects came in (projects): the plans the view lists, perhaps others now (the window's
  // plan files, which take comments and Send Feedback)
  private readonly onProjectsReadEmitter = new Emitter<void>();
  readonly onProjectsRead = this.onProjectsReadEmitter.event;
  private usageAskedAt = 0; // when Refresh asked for it, until its numbers come
  private usageTimer: ReturnType<typeof setTimeout> | undefined;
  private live: LiveWatch;
  private liveViews: Record<string, LiveView> = {};
  // Talpy Chat's watchers of SSH hosts and containers (hostWatch.ts): one per host while a Talpy Chat
  // tab of a chat there shows (paneHosts, ChatPanes), or, in the window that notifies, a chat there
  // whose prompts Talpy Den's hook answers works or waits
  private watches = new Map<string, HostWatch>();
  private paneHosts = new Set<string>();
  private paneChats = new Map<string, string[]>(); // host -> the chats of its tabs that show (their watcher's --chats)
  private hostPolledAt = new Map<string, number>(); // host -> when its check was last asked for
  private hostPollDue = new Map<string, NodeJS.Timeout>(); // a check held back by the 2 s between two
  private readonly watchAs: string; // (this window's name on the hosts it watches: watchName)
  private readonly onHostChangedEmitter = new Emitter<{ host: string; changed: string[]; requests: boolean; wrote: string[] }>();
  // A host's watcher answered: the chats there whose session files or requests changed, and the tabs'
  // chats that were written (a tab of one reads it at once)
  readonly onHostChanged = this.onHostChangedEmitter.event;
  private again = false; // a chat changed while a check ran: check again once it's done
  private readonly settings: Settings; // (this window's)

  // host: the window (its focus, settings, folders, dialogs, log); editor: Claude Code's panel in it
  // lock: whether the screen is locked (the core service's): while it is, this computer is checked at the hidden
  // pace, as nobody sees the view (checks and notifications go on)
  constructor(
    private host: HostServices,
    private editor: EditorPort,
    private backend: Backend,
    private notifier: Notifier,
    private lock?: LockState,
  ) {
    this.settings = settingsOf(host);
    setClock(this.settings.clock()); // (the host's times: its notifications, menus and words)
    this.watchAs = watchName(host.environment.sessionId);
    this.windowHost = this.windowHostNow();
    this.polledWith = this.pollSettings();
    this.openedChats = new OpenedChats(host.environment.variables);
    this.away = new AwayWatch(host, (now, lastUse) => this.cameBack(now, lastUse));
    this.phone = new Phone((text, device) => this.sendToPhone(text, device), (message) => this.host.log.warn(message));
    this.live = new LiveWatch(
      ({ urgent, views }) => {
        if (views.length) this.noteLive(views);
        // (a window nobody looks at that doesn't notify: its next check is soon enough)
        if (urgent && (this.visible || this.host.focus.focused || this.notifier.isLeader()))
          void this.refresh(true).then(() => this.scheduleLocal()); // (the next check counts from this one)
      },
      () => this.settings.extraConfigDirs(),
      cacheDir(host.environment.variables),
    );
    this.disposables.push(
      this.away,
      this.phone,
      this.live,
      this.onLiveEmitter,
      // looking at the view: what finished is seen. (Each change of the window's state, its focus or its
      // use, as VS Code's window state tells both: heard after away's, as before; the window that notifies
      // claims the lead on the focus, before either)
      host.focus.onDidChangeUse(() => {
        const focused = this.host.focus.focused;
        if (this.looking) this.clearUnseen();
        else this.seenInFront();
        this.noteInFront();
        // (the old-chats settings follow a choice made on Plasma or GNOME meanwhile: once a minute at most)
        if (focused && Date.now() - this.oldChatsSyncedAt > 60000) {
          this.oldChatsSyncedAt = Date.now();
          void this.syncOldChats();
        }
      }),
      // (unlocked with the view shown: checked at once, then at its pace; locked: the next check at the hidden pace)
      lock?.onDidChange((locked) => {
        if (!locked && this.visible) this.scheduleLocal(0);
      }) ?? { dispose: () => undefined },
      this.onStateEmitter,
      this.onUnseenEmitter,
      this.onPetEventEmitter,
      this.onUsageCameInEmitter,
      this.onRuleWaitsEmitter,
      this.onProjectsReadEmitter,
      { dispose: () => clearTimeout(this.usageTimer) },
      // (the talpyDen keys that changed: oldChats isn't oldChatsDays)
      host.settings.onDidChange((keys) => {
        if (keys.includes("clock")) setClock(this.settings.clock());
        if (keys.includes("recapHistory")) void this.setRecapHistory(this.settings.recapHistory());
        if (keys.includes("oldChats") || keys.includes("oldChatsDays")) this.oldChatsChanged(keys.includes("oldChats"));
        this.settingsChanged();
      }),
      // the Claude Code extension installed, removed or (in a new folder) enabled
      editor.onDidChangeClaudePanel(() => void this.checkClaudeCode()),
      host.onDidChangeWorkspaceFolders(() => {
        void this.checkClaudeCode();
        const host = this.windowHostNow();
        if (host !== this.windowHost) {
          this.windowHost = host;
          this.polledWith = { ...this.polledWith, hosts: this.pollSettings().hosts };
          this.syncHosts();
          this.scheduleHosts(0);
        }
      }),
    );
  }

  // The host this window is connected to (Remote-SSH), if any
  get currentHost(): string | undefined {
    return this.windowHost;
  }

  // ... and whether its checks would reach it: a window that got there on a
  // port ssh <host> doesn't use (user@host:2222 typed into Remote-SSH) would
  // check another sshd, so its host isn't added by itself; that's said once.
  // Which port ssh <host> uses is asked of ssh (sshPort, a helper of its own):
  // until it answers the host isn't added, and once it has, it's looked at again
  private windowHostOff = false;
  private offSaid?: string; // (the host it was said for)
  private sshPortsKnown = new Map<string, number | undefined>(); // (sshPort's answers, by host)
  private windowHostNow(): string | undefined {
    const authority = this.host.environment.remoteAuthority;
    // a Dev Containers window: its container (named as its listing names it)
    const container = containerFromAuthority(authority, [...this.containersHere, ...Object.values(this.hostContainers).flatMap((h) => h.containers ?? [])],
      this.host.settings.other<string>("dev.containers", "dockerPath", "docker"));
    if (container !== undefined) return container || undefined;
    const host = hostFromAuthority(authority);
    const port = portFromAuthority(authority);
    let off = false;
    if (host && port && authority) {
      if (!this.sshPortsKnown.has(host)) {
        off = true; // (till ssh says)
        void sshPort(host, authority, this.host.environment.variables).then((sshTo) => {
          if (this.disposed || this.sshPortsKnown.has(host)) return;
          this.sshPortsKnown.set(host, sshTo);
          // (looked at again, now that it's known: listed, and checked, if its checks reach it)
          const wasOff = this.windowHostOff;
          const now = this.windowHostNow();
          if (now === this.windowHost && wasOff === this.windowHostOff) return;
          this.windowHost = now;
          this.polledWith = { ...this.polledWith, hosts: this.pollSettings().hosts };
          this.syncHosts();
          this.scheduleHosts(0);
        });
      } else {
        const sshTo = this.sshPortsKnown.get(host);
        off = sshTo !== port;
        if (off && this.offSaid !== host) {
          this.offSaid = host;
          const why = `this window reached ${host} on port ${port}, and ssh ${host} goes to ${sshTo ? `port ${sshTo}` : "another port"}, so Talpy Den doesn't list its chats. A Host entry for it with Port ${port} in ~/.ssh/config lets it.`;
          this.host.log.warn(why);
          void this.host.message("info", noLinks(`Talpy Den: ${why}`));
        }
      }
    }
    this.windowHostOff = off;
    return host;
  }

  get demo(): boolean {
    return this.demoPhase !== null;
  }

  async start(): Promise<void> {
    if (this.disposed) return;
    // (Windows: its checks need Linux or macOS (talpy_den.py takes fcntl, POSIX files and processes), so none
    // runs, and the platform note says why, never a failing check every few seconds)
    if (this.platform === "win32") return this.emit();
    void this.checkClaudeCode();
    void this.syncRecapHistory();
    void this.syncOldChats();
    const problem = await this.backend.checkPython();
    if (this.disposed) return;
    if (problem) {
      this.errorText = problem;
      this.host.log.error(problem);
      this.emit();
      // try again later: the setting may get fixed
      clearTimeout(this.retryTimer);
      this.retryTimer = setTimeout(() => void this.start(), 30000);
      return;
    }
    this.syncHosts();
    this.live.start();
    this.scheduleLocal(0);
    this.scheduleHosts(0);
    void this.loadHosts(); // (the picker's lists, once; a Dev Containers window's container)
    void this.loadLastAnswers();
  }

  // A text to the phone (device: its id, "" every paired one that's reachable), on no program's command line: over the
  // session bus (kdeConnect.ts); with none to connect to, jump.py's, on its input (kdeconnect-cli still takes it as an
  // argument then)
  private async sendToPhone(text: string, device: string): Promise<Answer> {
    const to = device ? ["--device", device] : [];
    const { pingPhones } = require("./platform/linux/kdeConnect") as typeof import("./platform/linux/kdeConnect");
    return await pingPhones(text, () => this.backend.action("jump.py", ["--phone-targets", ...to], PHONE_MS), this.host.environment.variables)
      ?? this.backend.action("jump.py", to, PHONE_MS, { "--phone": text });
  }

  // Each host's and container's last answer (remote.py --last, kept from its
  // last check): shown at once, dimmed with how old it is, until its first
  // check here answers
  private async loadLastAnswers(): Promise<void> {
    let last: Awaited<ReturnType<Backend["lastAnswers"]>>;
    try {
      last = await this.backend.lastAnswers(this.shownHosts());
    } catch {
      return;
    }
    if (this.disposed) return;
    const shown: HostState[] = [];
    for (const [name, kept] of Object.entries(last)) {
      const h = this.hosts.get(name);
      if (!h || h.ok || h.result || h.error) continue; // (it answered meanwhile)
      try {
        if (!readable(kept?.answer?.result)) continue; // (one that can't be shown: left out, its next check says)
        Object.assign(h, { result: toLocalClock(kept.answer.result, kept.offset || 0), updatedAt: kept.at || 0, cached: true });
        shown.push(h);
      } catch (e) {
        this.host.log.warn(`${name}: its last answer couldn't be read (${(e as Error).name})`);
      }
    }
    try {
      this.emit();
    } catch (e) {
      // (none of them, then: they're only shown till the first checks answer)
      this.host.log.warn(`The hosts' last answers couldn't be shown (${(e as Error).name})`);
      for (const h of shown) if (h.cached) Object.assign(h, { result: null, cached: false });
      this.emit();
    }
  }

  // Whether chats are followed as they change (their session files): the checks in between are rarer then
  get watching(): boolean {
    return this.live.healthy && !this.demo;
  }

  // With live mode's hook on, each step comes as it happens
  get liveHook(): boolean {
    return this.watching && !!this.status?.liveHook;
  }

  private noteLive(views: LiveView[]): void {
    const next = withLive(this.liveViews, views);
    if (!next || this.demo || this.disposed) return;
    this.liveViews = next;
    this.onLiveEmitter.fire({ live: next, changed: views.map((v) => v.sessionId ?? "") });
  }

  // How long until the next check of this computer (see the top; a view shown on a locked screen counts as hidden)
  private paceMs(): number {
    const poll = this.settings.pollInterval();
    const seen = this.visible && !this.lock?.locked;
    if (!this.watching) return seen ? poll : Math.max(HIDDEN_POLL_MS, poll);
    // (with live mode, a working chat's steps come as they happen: pollInterval doesn't count then)
    if (!this.status || !this.status.counts.working) return this.liveHook ? this.settings.idlePollInterval() : Math.max(poll, this.settings.idlePollInterval());
    if (this.liveHook) return seen ? LIVE_WORKING_MS : HIDDEN_POLL_MS;
    if (!seen) return Math.max(HIDDEN_POLL_MS, poll);
    if (!this.host.focus.focused) return Math.max(poll, LIVE_WORKING_MS);
    return poll;
  }

  dispose(): void {
    this.disposed = true;
    clearTimeout(this.localTimer);
    clearTimeout(this.hostTimer);
    clearTimeout(this.retryTimer);
    clearInterval(this.demoTimer);
    clearTimeout(this.holdTimer);
    clearTimeout(this.messageTimers.error);
    clearTimeout(this.messageTimers.info);
    clearTimeout(this.acpTimer);
    this.acpHeard?.listener.dispose();
    for (const w of this.watches.values()) w.stop();
    this.watches.clear();
    for (const t of this.hostPollDue.values()) clearTimeout(t);
    this.onHostChangedEmitter.dispose();
    for (const d of this.disposables) d.dispose();
  }

  // ---------------------------------------------------------------- watching SSH hosts and containers

  // A host taken off the list: the permission hook Talpy Chat put there, and its requests, go (pane.py
  // --relay forget there); said only when it stays (a chat Talpy Chat started there still runs)
  private async forgetHook(host: string): Promise<void> {
    const r = await this.backend.pane(["--relay", "forget", "--host", host], 60000);
    if (r.ok && r.kept) this.setActionInfo(`${hostLabel(host)}: ${String(r.message ?? "")}`);
  }

  // The hosts of Talpy Chat tabs that show (or start a chat), and the chats of those that show, from ChatPanes
  setPaneHosts(hosts: Iterable<string>, chats: Map<string, string[]> = new Map()): void {
    const next = new Set(hosts);
    const nextChats = new Map([...chats].map(([h, c]) => [h, [...new Set(c)].sort()] as [string, string[]]));
    const same = (a: Map<string, string[]>, b: Map<string, string[]>) =>
      a.size === b.size && [...a].every(([h, c]) => (b.get(h) ?? []).join(",") === c.join(","));
    if (next.size === this.paneHosts.size && [...next].every((h) => this.paneHosts.has(h)) && same(nextChats, this.paneChats)) return;
    this.paneHosts = next;
    this.paneChats = nextChats;
    this.updateWatches();
  }

  // Whether host's watcher answers: what changes there comes with it (a tab there reads less often); with
  // chat, whether it says when that chat is written there too
  hostWatched(host: string, chat?: string): boolean {
    const w = this.watches.get(host);
    return !!w && w.running && !w.trouble && (chat === undefined || w.watches(chat));
  }

  // Why host can't be watched now ("" when it can, or isn't watched); "check": not reached, till its next check
  hostWatchTrouble(host: string): string {
    return this.watches.get(host)?.trouble ?? "";
  }

  private updateWatches(): void {
    if (this.demo || this.disposed) return;
    const state = { status: this.status, hosts: [...this.hosts.values()] };
    const want = new Set(this.paneHosts);
    if (this.notifier.isLeader())
      for (const h of this.hosts.values())
        if (h.ok && h.result && !h.cached && h.result.groups.some((g) => (g.sessions ?? []).some(hookedAtWork))) want.add(h.name);
    // (only one whose last check answered, not one sharing this computer's home)
    for (const host of [...want]) if (!this.hosts.has(host) || !talpyChatHere(talpyPlace(state, host), host, true)) want.delete(host);
    for (const [host, w] of this.watches)
      if (!want.has(host)) {
        w.stop();
        this.watches.delete(host);
      }
    for (const host of want) this.watches.get(host)?.setChats(this.paneChats.get(host) ?? []);
    for (const host of want)
      if (!this.watches.has(host)) {
        const w = new HostWatch(host, async (args, ms, signal) => (await this.backend.watchHost(args, ms, signal)) as WatchAnswer, this.watchAs,
                                (h, a) => this.hostChanged(h, a), () => this.emit());
        this.watches.set(host, w);
        w.setChats(this.paneChats.get(host) ?? []);
        w.start();
      }
  }

  // What a host's watcher said: a permission request there checks it at once, a hooked chat that
  // changed at most every 2 s; the tabs of chats that changed read them (and ask for a check: pollHostSoon)
  private hostChanged(host: string, a: WatchAnswer): void {
    const changed = Array.isArray(a.changed) ? a.changed.filter((c) => typeof c === "string") : null;
    const hooked = (this.hosts.get(host)?.result?.groups ?? []).some((g) => (g.sessions ?? []).some((s) =>
      hookedAtWork(s) && !!changed && (changed.includes(s.sessionId) || (!!s.chatId && changed.includes(s.chatId)))));
    if (a.requests) this.pollHostNow(host);
    else if (!changed || hooked) this.pollHostSoon(host);
    // (a tab's chat written there: that tab reads it; not a reason to check the host)
    const wrote = Array.isArray(a.wrote) ? a.wrote.filter((c) => typeof c === "string") : [];
    this.onHostChangedEmitter.fire({ host, changed: changed ?? [], requests: !!a.requests, wrote });
  }

  pollHostNow(host: string): void {
    const due = this.hostPollDue.get(host);
    if (due) clearTimeout(due);
    this.hostPollDue.delete(host);
    this.hostPolledAt.set(host, Date.now());
    void this.pollHost(host, true);
  }

  // A check of host soon: at once, or 2 s after the one before (the last change of a burst is checked too)
  pollHostSoon(host: string): void {
    const wait = (this.hostPolledAt.get(host) ?? 0) + 2000 - Date.now();
    if (wait <= 0) return this.pollHostNow(host);
    if (!this.hostPollDue.has(host)) this.hostPollDue.set(host, setTimeout(() => this.pollHostNow(host), wait));
  }

  // Whether the Claude Code extension can open chats in this window (its
  // commands are registered wherever it runs)
  private async checkClaudeCode(): Promise<void> {
    this.claudeCodeCheckedAt = Date.now();
    const available = await this.editor.claudePanelAvailable();
    if (available === this.claudeCodeAvailable || this.disposed) return;
    this.claudeCodeAvailable = available;
    this.emit();
  }

  // The Claude Code extension here, and the account it runs this computer's chats on. The app has no panel of its
  // own: a chat reopens in VS Code's (jump.py --vscode), so it's VS Code's Claude, as Plasma's openChatsIn
  // "vscode" has it: VS Code on this computer with its Claude Code extension installed (the status says both:
  // vscode.installed, a VS Code to open; vscode.claudeCode, anthropic.claude-code among its extensions, as VS Code's
  // own view offers its panels only with the extension there), on the account its Claude runs on
  claudeCodeInfo(): ClaudeCodeInfo {
    if (this.host.environment.client === "app") {
      const available = this.status?.vscode?.installed === true && this.status.vscode.claudeCode === true;
      const on = available ? this.status?.groups.find((g) => g.vscodeHere) : undefined;
      return { available, profileKey: on?.chatProfile ?? null };
    }
    return { available: this.claudeCodeAvailable, profileKey: this.claudeCodeAvailable ? this.editor.localPanelProfileKey() : null };
  }

  setVisible(visible: boolean): void {
    if (visible === this.visible) return;
    this.visible = visible;
    // Just opened: show fresh numbers now, then poll at the faster pace
    if (visible) this.scheduleLocal(0);
    if (this.looking) this.clearUnseen();
  }

  isVisible(): boolean {
    return this.visible;
  }

  // You look at the dashboard: its view shown, in the window that has the focus (the app's: its dashboard's own window,
  // not a Talpy Chat window, nor the dashboard behind one or on another screen; host.ts viewFocused)
  private get looking(): boolean {
    return this.visible && (this.host.focus.viewFocused ?? this.host.focus.focused);
  }

  // What the checks run with: this computer's (Python, its config dirs, the
  // status's arguments, the usage cap), the hosts' (Python, the arguments,
  // which hosts), and their pace. A setting that changes none of them (the
  // chat tab's text size, a sound, …) only redraws.
  private pollSettings() {
    const status = this.settings.statusArgs();
    return {
      local: JSON.stringify([this.settings.python(), this.settings.configDirArgs(), status, this.settings.usageCap()]),
      hosts: JSON.stringify([this.settings.python(), status, this.shownHosts()]),
      containers: JSON.stringify([this.settings.showContainers(), this.settings.containerDays()]),
      localPace: JSON.stringify([this.settings.pollInterval(), this.settings.idlePollInterval()]),
      hostPace: String(this.settings.remotePollSeconds()),
    };
  }

  private polledWith: ReturnType<Dashboard["pollSettings"]>; // (what the last checks ran with)

  private settingsChanged(): void {
    const now = this.pollSettings();
    const was = this.polledWith;
    this.polledWith = now;
    this.syncHosts(); // (also redraws: the view's settings, the status bar's)
    if (now.local !== was.local) this.scheduleLocal(0);
    else if (now.localPace !== was.localPace) this.scheduleLocal(); // (the next check at the new pace)
    if (now.hosts !== was.hosts) this.scheduleHosts(0);
    else if (now.hostPace !== was.hostPace) this.scheduleHosts();
    if (now.containers !== was.containers) {
      if (!this.settings.showContainers()) {
        this.containersHere = [];
        this.containerNotes = [];
        this.hostContainers = {};
      }
      void this.reloadHosts();
    }
  }

  // The hosts to check: the window's own host first, then the picked ones
  // The SSH hosts shown whose last check answered (the Recap and the Monday
  // recap count these: one out of reach would hold them up)
  answeringHosts(): string[] {
    return this.shownHosts().filter((name) => {
      const h = this.hosts.get(name);
      return !!h && h.ok && !!h.result;
    });
  }

  // The SSH hosts and containers picked (with Show containers off, the
  // containers stay picked but aren't shown, and no engine is asked anything:
  // a Dev Containers window's own container isn't either)
  shownHosts(): string[] {
    const containers = this.settings.showContainers();
    const list = this.settings.sshHosts().filter((h) => containers || !containerOf(h));
    if (this.windowHost && !this.windowHostOff && this.settings.includeCurrentRemote() && (containers || !containerOf(this.windowHost))
        && !list.includes(this.windowHost)) list.unshift(this.windowHost);
    return list;
  }

  // Hide This Computer, as the dashboard has it now: the choice made, while an SSH host or a container shows (never an
  // empty dashboard; in a Remote-SSH window its own host counts). Its chats that run still show, notify and count (the
  // checks read it whole: model.ts dashboardState leaves the rest out of the dashboard's pages); never in the demo. With
  // none shown the choice stays as it is, only not in force: one window's hosts going (a failed listing, another
  // window's change) never turns it off; taking the last one off yourself does (Actions.hideHost, pickHosts)
  thisComputerHidden(): boolean {
    return this.demoPhase === null && this.settings.hideThisComputer() && this.shownHosts().length > 0;
  }

  private syncHosts(): void {
    const shown = this.shownHosts();
    this.agentRows?.forgetHosts(shown); // (a host taken off: its agents' own lists of their chats go too)
    for (const name of [...this.hosts.keys()]) {
      if (!shown.includes(name)) {
        const was = this.hosts.get(name);
        this.hosts.delete(name);
        this.changedThere.delete(name);
        this.tracker.forget("ssh:" + name); // a host that comes back starts over
        this.tracker.forget("acp:" + name);
        // (taken off the list: Talpy Chat's permission hook there goes, unless a chat it started there runs; never
        // one sharing this computer's home: that copy and its requests are this computer's)
        const home = was?.result?.homeId;
        if (was?.ok && !this.demo && this.notifier.isLeader() && !this.settings.sshHosts().includes(name) && !(home && home === this.status?.homeId))
          void this.forgetHook(name);
        if (!this.demo && !this.settings.sshHosts().includes(name)) this.forgetOffered(name);
      }
    }
    for (const name of shown) {
      const h = this.hosts.get(name);
      if (h) h.current = name === this.windowHost;
      else
        this.hosts.set(name, { name, loading: false, ok: false, error: "", result: null, updatedAt: 0, current: name === this.windowHost });
      const now = this.hosts.get(name)!;
      if (containerOf(name)) now.detail = containerDetail(name, this.containerInfo(name));
    }
    this.updateWatches(); // (a host taken off the list isn't watched any more)
    this.acpUpdate(false); // (the agents' chats on the hosts shown; an agent added or taken off)
    this.emit();
  }

  // What the agents said they offer on a host taken off the list (acp/options.ts: the file has its name) goes
  private forgetOffered(host: string): void {
    const dir = stateDirOf(process.env);
    if (!fs.existsSync(join(dir, OPTIONS_FILE))) return;
    try {
      const { KeptOptions } = require("./agents/acp/options") as typeof import("./agents/acp/options");
      new KeptOptions(dir, (m) => this.host.log.warn(m)).forgetMachine(host);
    } catch {
      // (the agents' code of another build: said as loadedRows tries it)
    }
  }

  private scheduleLocal(delay?: number): void {
    if (this.disposed) return;
    clearTimeout(this.localTimer);
    const wait = delay ?? this.paceMs();
    this.localTimer = setTimeout(() => void this.refresh(false, true).finally(() => this.scheduleLocal()), wait);
  }

  private scheduleHosts(delay?: number): void {
    if (this.disposed) return;
    clearTimeout(this.hostTimer);
    const wait = delay ?? this.settings.remotePollSeconds() * 1000;
    this.hostTimer = setTimeout(() => {
      for (const host of this.shownHosts()) {
        // (a container that's stopped, or gone, isn't checked until Start or Refresh)
        const h = this.hosts.get(host);
        if (!h?.stopped && !h?.gone) void this.pollHost(host);
      }
      for (const host of this.unseenChecked()) void this.checkUnseen(host);
      this.scheduleHosts();
    }, wait);
  }

  // An SSH host or a container that isn't shown, while a chat of it keeps going
  // or a task of it is queued here (unseenHostItems): the window that notifies
  // still checks it, as often, for Keep going and the queue, which go by its
  // last answer (hosts/<host>.json); nothing of it is shown
  private unseenChecked(): string[] {
    if (this.demo || !this.notifier.isLeader()) return [];
    const shown = this.shownHosts();
    for (const host of this.unseenIdle) if (shown.includes(host)) this.unseenIdle.delete(host); // (its own checks now)
    return [...new Set(unseenHostItems(this.status, shown).map((x) => x.host))];
  }

  private async checkUnseen(host: string): Promise<void> {
    if (this.unseenBusy.has(host) || this.unseenIdle.has(host) || this.disposed) return;
    // (its chats that keep going were all idle there, and still nothing's queued for it: not yet)
    const queued = (this.status?.queue ?? []).some((t) => (t.host || "") === host);
    if (!queued && (this.unseenQuietUntil.get(host) ?? 0) > Date.now()) return;
    this.unseenBusy.add(host);
    try {
      const answer = await this.backend.hostStatus(host, this.settings.statusArgs());
      if (!answer.ok && (answer.stopped || answer.gone)) this.unseenIdle.add(host);
      if (answer.ok && answer.result && unseenQuiet(answer.result, this.status, host)) this.unseenQuietUntil.set(host, Date.now() + UNSEEN_QUIET_MS);
      else this.unseenQuietUntil.delete(host);
    } catch (e) {
      this.host.log.warn(`${host}: ${(e as Error).message}`);
    } finally {
      this.unseenBusy.delete(host);
    }
  }

  // This computer's check only: the usage cap, and (in the window that
  // notifies) looking after the chats that keep going
  private localArgs(): string[] {
    const cap = this.settings.usageCap();
    // (--keeper: this window, so it and the Plasma widget's copy don't both look after them: look_after_kept;
    // by its session, the same in-process and connected: keeperName)
    return [...(cap > 0 ? ["--usage-cap", String(Math.round(cap))] : []),
      ...(this.notifier.isLeader() ? ["--keep-going", "--keeper", keeperName(this.host.environment.sessionId, process.pid, this.host.environment.client)] : [])];
  }

  // A machine's check names the files each of Claude's chats there changed (AgentRows.sameFiles) while an agent's chat
  // there has changed some; its answer's are kept here, not in the state the pages get
  private changedArgs(machine: string): string[] {
    return this.agentRows?.changing(machine) ? ["--changed-files"] : [];
  }

  private takeChanged(machine: string, result: Status): void {
    this.changedThere.set(machine, result.changed ?? {});
    delete result.changed;
  }

  // Check this computer now (a check still running isn't doubled; changed:
  // a chat changed, so one that's running then runs again once it's done).
  // paced: the check its pace makes (scheduleLocal), which may take an identical check's answer (another
  // window's) that has just come; any other is asked for a reason (a chat changed, an action, Refresh, the
  // check again after one that ran as a chat changed) and never takes one of a check that started before it
  async refresh(changed = false, paced = false): Promise<void> {
    // (asked for a reason while a check runs: once it's done, a check of its own; the pace's own: dropped)
    if (this.localBusy && (changed || !paced)) this.again = true;
    if (this.localBusy || this.demo || this.disposed || this.platform === "win32") return;
    const notBefore = paced ? 0 : Date.now();
    // Claude Code starts alongside this extension and can register its commands
    // after the first check, with no event for it: look again until it's there
    if (!this.claudeCodeAvailable && Date.now() - this.claudeCodeCheckedAt >= HIDDEN_POLL_MS) void this.checkClaudeCode();
    this.localBusy = true;
    try {
      const { status, error } = await this.backend.status([...this.settings.configDirArgs(), ...this.settings.statusArgs(), ...this.changedArgs(""), ...this.localArgs()], notBefore);
      if (this.disposed) return; // (the window closed while it ran: no notices, no queued task started for it)
      if (status) {
        this.errorText = status.errors.length ? status.errors.join("\n") : "";
        // (the chats you put aside, by its marks, before anything counts them: the hosts' too, their marks are in it)
        this.holdsCleared = new Set([...this.holdsCleared].filter((k) => status.marks?.some((m) => m.hold && holdKey(m.chat, m.host || "", m.hold.at) === k)));
        this.putAside(status, [...this.hosts.values()], true);
        const opts = { ...this.notifyOptions(), kept: (chat: string) => !!keptChat(status, chat), quiet: (chat: string) => !chatMark(status, chat).notify };
        const changes = mergeChanges(
          mergeChanges(
            this.tracker.track("", status.groups, status.generatedAt, undefined, opts),
            this.tracker.limitResets("", status.groups, undefined, opts),
          ),
          this.tracker.overlaps("", status.groups, undefined, opts),
        );
        const resets = this.tracker.resets("", status.groups);
        this.takeChanged("", status);
        this.status = status;
        this.liveViews = liveFromRows(status.groups, this.liveViews);
        this.react(changes, resets);
        this.startDueTasks(status);
        this.usageWait();
      } else {
        this.errorText = error ?? "Status unavailable";
        this.host.log.warn(this.errorText);
      }
    } finally {
      this.localBusy = false;
    }
    this.acpUpdate(false); // (a record of a chat another core wrote, a host made that no event told of yet)
    this.emit();
    if (this.again) {
      this.again = false;
      void this.refresh();
    }
  }

  refreshAll(): void {
    void this.refresh();
    for (const host of this.shownHosts()) void this.pollHost(host);
  }

  // Refresh (its button, its command): the plan usage too, of every account
  // whose numbers are over a minute old; the status says a fetch is on its
  // way. Once its numbers have come in, the Recap reads again (usageCameIn):
  // it read at once, before they came
  async fetchUsage(): Promise<void> {
    if (this.demo || this.disposed) return;
    const askedAt = Date.now();
    this.usageAskedAt = askedAt;
    this.agentRows?.refreshLimits();
    const started = await this.backend.fetchUsage(this.settings.configDirArgs());
    if (this.disposed) return;
    if (!started.length && this.usageAskedAt === askedAt) this.usageAskedAt = 0; // (every account's numbers were new enough)
    void this.refresh();
    this.usageWait();
  }

  private usageWait(): void {
    clearTimeout(this.usageTimer);
    if (!this.usageAskedAt || this.disposed) return;
    if (!usageCameIn(this.status?.groups ?? [], this.usageAskedAt, Date.now())) {
      this.usageTimer = setTimeout(() => this.usageWait(), 5000); // (a check that says what the last one did)
      return;
    }
    this.usageAskedAt = 0;
    this.onUsageCameInEmitter.fire();
  }

  // When host's last check that answered started (undefined: none has yet): what ran there before then is in
  // its rows (a terminal a chat there started in: TerminalPort.run's chatOnCheckedAt)
  hostCheckedAt(host: string): number | undefined {
    return this.hostAnswered.get(host);
  }

  // (changed: something was done there while a check ran, which may have
  // read it before: it checks again once that's done)
  // --container-days, --picked: the containers listed (the picked ones always), or no containers at all
  containerArgs(): string[] {
    if (!this.settings.showContainers()) return ["--no-containers"];
    const picked = this.settings.sshHosts().filter((h) => containerOf(h));
    return ["--container-days", String(this.settings.containerDays()), ...(picked.length ? ["--picked", picked.join(",")] : [])];
  }

  // ~/.ssh/config's hosts and this computer's containers, with the SSH
  // hosts' container lists as last fetched (shown until they're fetched again)
  async loadHosts(): Promise<void> {
    if (this.demo || this.disposed) return;
    let list: Awaited<ReturnType<Backend["hostList"]>>;
    try {
      list = await this.backend.hostList(this.containerArgs());
    } catch (e) {
      this.host.log.warn(`The hosts and containers couldn't be listed: ${(e as Error).message}`);
      return;
    }
    if (!list || this.disposed) return;
    this.sshHostList = list.hosts;
    this.containersHere = list.containers;
    this.containerNotes = list.notes;
    for (const [host, kept] of Object.entries(list.hostContainers)) if (!(host in this.hostContainers)) this.hostContainers[host] = kept;
    this.containersChanged();
  }

  // An SSH host's containers (remote.py --containers there)
  async loadHostContainers(host: string): Promise<void> {
    if (!this.settings.showContainers() || containerOf(host) || this.demo) return;
    let answer: HostContainers;
    try {
      answer = await this.backend.hostContainers(host, this.containerArgs());
    } catch (e) {
      this.host.log.warn(`${host}'s containers couldn't be listed: ${(e as Error).message}`);
      return;
    }
    if (this.disposed) return;
    this.hostContainers = { ...this.hostContainers, [host]: answer.error ? { ...(this.hostContainers[host] ?? {}), error: answer.error } : answer };
    this.containersChanged();
  }

  // Reload in the picker: ~/.ssh/config, this computer's containers and every connected host's
  async reloadHosts(): Promise<void> {
    await Promise.all([this.loadHosts(), ...this.connectedHosts().map((h) => this.loadHostContainers(h))]);
  }

  // The SSH hosts shown whose last check worked: their containers are in the picker
  connectedHosts(): string[] {
    return this.shownHosts().filter((h) => !containerOf(h) && !!this.hosts.get(h)?.ok);
  }

  // A container as its last listing had it, or null
  containerInfo(id: string): ContainerInfo | null {
    const c = containerOf(id);
    if (!c) return null;
    const list = c.host ? this.hostContainers[c.host]?.containers ?? [] : this.containersHere;
    return list.find((x) => x.id === id) ?? null;
  }

  // A new list: the containers' header lines, and a Dev Containers window's own container
  private containersChanged(): void {
    const host = this.windowHostNow();
    if (host !== this.windowHost) {
      this.windowHost = host;
      this.polledWith = { ...this.polledWith, hosts: this.pollSettings().hosts };
      this.syncHosts();
      this.scheduleHosts(0);
    } else this.syncHosts();
  }

  async pollHost(host: string, changed = false): Promise<void> {
    if (this.hostBusy.has(host) && changed) this.hostAgain.add(host);
    if (this.hostBusy.has(host) || this.demo || this.disposed || this.platform === "win32") return;
    const h = this.hosts.get(host);
    if (!h) return;
    this.hostBusy.add(host);
    h.loading = true;
    const asked = Date.now();
    const was = h.result;
    // (an answer that can't be read, or that nothing here can be worked out with: said on its row, the last good one
    // kept; it's asked again as ever)
    const unreadable = (e?: unknown) => {
      const now = this.hosts.get(host);
      if (now) Object.assign(now, { ok: false, error: UNREADABLE, result: was, login: false, unreachable: false, stopped: false, gone: false, cached: false });
      this.host.log.warn(`${host}: ${UNREADABLE}${e instanceof Error ? ` (${e.name})` : ""}`);
    };
    try {
      this.emit();
      const answer = await this.backend.hostStatus(host, [...this.settings.statusArgs(), ...this.changedArgs(host)]);
      const now = this.hosts.get(host);
      if (!now) return; // unpicked while it was being checked
      if (answer.ok && answer.result && !readable(answer.result)) unreadable();
      else if (answer.ok && answer.result) {
        if (!now.ok && !containerOf(host)) void this.loadHostContainers(host); // (it's connected: its containers go in the picker)
        // on this computer's clock: the host's may be off
        const result = toLocalClock(answer.result, Date.now() - (answer.result.generatedAt || Date.now()));
        // (the chats you put aside there, by their marks here, before anything counts them)
        this.putAside(null, [{ name: host, ok: true, result }]);
        // (its chats that keep going, and their marks, are kept here: this computer's status lists them)
        const opts = { ...this.notifyOptions(), kept: (chat: string) => !!keptChat(this.status, chat, host),
                       quiet: (chat: string) => !chatMark(this.status, chat, host).notify };
        const changes = mergeChanges(
          mergeChanges(
            this.tracker.track("ssh:" + host, result.groups, result.generatedAt, host, opts),
            this.tracker.limitResets("ssh:" + host, result.groups, host, opts),
          ),
          this.tracker.overlaps("ssh:" + host, result.groups, host, opts),
        );
        const resets = this.tracker.resets("ssh:" + host, result.groups);
        this.takeChanged(host, result);
        Object.assign(now, { loading: false, ok: true, error: "", result, updatedAt: Date.now(), login: false, loggedIn: !!answer.loggedIn, unreachable: false, stopped: false, gone: false, cached: false });
        this.hostAnswered.set(host, asked);
        this.react(changes, resets);
        this.watches.get(host)?.checked(); // (a watcher that couldn't reach it runs again)
      } else {
        // keep the last answer to show (dimmed) with the error
        Object.assign(now, { loading: false, ok: false, error: answer.error || "no answer", login: !!answer.login, loggedIn: false, unreachable: !!answer.unreachable, stopped: !!answer.stopped, gone: !!answer.gone, cached: false });
        this.host.log.warn(`${host}: ${now.error}`);
      }
    } catch (e) {
      unreadable(e);
    } finally {
      this.hostBusy.delete(host);
      const h2 = this.hosts.get(host);
      if (h2) h2.loading = false;
      const tell = () => {
        if (this.agentRows?.changing(host)) this.acpUpdate(false); // (the files its chats and the agents' both changed)
        this.emit();
      };
      try {
        tell();
      } catch (e) {
        if (!h2 || h2.result === was) throw e; // (not this answer's doing)
        unreadable(e);
        tell();
      }
      this.updateWatches(); // (its hooked chats at work, or it can't be watched any more)
      if (this.hostAgain.delete(host) && h2) void this.pollHost(host);
    }
  }

  // Queued tasks whose usage limit has reset start now: from the window
  // that notifies (of several windows, and the Plasma widget, only one
  // starts each: jump.py --start-queued takes it out of the queue first)
  // (a task whose account is at its usage limit right now waits on until
  // that resets: jump.py --requeue)
  private startDueTasks(status: Status): void {
    if (this.demo || !this.notifier.isLeader()) return;
    // (a host's accounts as it last said them, also when its last check
    // failed: allGroups leaves those out, and its chats aren't gone then)
    const groupsOf = (host: string): Group[] => (host ? (this.hosts.get(host)?.result?.groups ?? []) : status.groups);
    // (an account as its section shows it: with the newest plan usage of any
    // machine it's on, shareUsage, as the new-chat box queued it by; worked
    // out once, for the first task due)
    let shared: { status: Status | null; hosts: HostState[] } | undefined;
    const usageGroupsOf = (host: string): Group[] => {
      shared ??= shareUsage(status, this.shownHosts().map((name) => this.hosts.get(name)).filter((h): h is HostState => !!h), this.settings.sshUsage());
      return (host ? shared.hosts.find((h) => h.name === host)?.result?.groups : shared.status?.groups) ?? groupsOf(host);
    };
    // (a reply put back that's gone from the queue since, sent or cancelled: nothing of it kept)
    const queued = new Set((status.queue ?? []).map((t) => t.id));
    for (const id of [...this.heldBack.keys()]) if (!queued.has(id)) this.heldBack.delete(id);
    const firsts = new Set<string>();
    for (const t of status.queue ?? []) {
      if (t.afterTurn) {
        // (only the first reply a chat has in the queue, a pass: they go in their order, one put
        // back where it was before one queued meanwhile. One with an error waits for you, Start it
        // now or Cancel: it doesn't hold the chat's others)
        if (t.error) continue;
        const chatKey = `${t.host || ""}|${t.chat}`;
        if (firsts.has(chatKey)) continue;
        firsts.add(chatKey);
        // (one of the chat's out being sent isn't in the queue the status lists meanwhile: none of its
        // others go till it's back or gone)
        if (this.startingChats.has(chatKey)) continue;
        // a reply for when the chat's turn ends: now it has, though what it runs in
        // the background may go on (or the chat isn't listed: afterTurnWaits); a host
        // not heard from yet, or whose last check failed, waits
        const h = t.host ? this.hosts.get(t.host) : undefined;
        if (t.host && (!h?.result || h.error)) continue;
        // (put back as its turn ran after all: a host's goes again once a check of it asked after
        // that has answered, not on the row it was sent by, an ssh run each pass till then)
        const held = this.heldBack.get(t.id);
        if (held !== undefined && t.host && (this.hostAnswered.get(t.host) ?? 0) <= held) continue;
        this.heldBack.delete(t.id);
        // (the chat's row on the task's account first, as the widget's listedRow)
        const rows = groupsOf(t.host || "").flatMap((g) =>
          g.sessions.filter((s) => s.chatId === t.chat || s.sessionId === t.chat).map((s) => ({ s, own: (g.profileKeys ?? []).includes(t.profile) })));
        const row = (rows.find((r) => r.own) ?? rows[0])?.s;
        // (a takeover of a chat open in VS Code's Claude panel waits for all of it, as a terminal that takes no text:
        // Claude there is stopped only once it's idle, so what it runs in the background isn't ended for it)
        if (t.error || this.starting.has(t.id) || afterTurnWaits(row && t.how === "takeover" ? { ...row, reply: "terminal" } : row)) continue;
        if (t.startAt > Date.now()) continue; // (it waits for a usage limit to reset, as below, or its refused try's next)
      } else if (!t.due || this.starting.has(t.id)) continue;
      // (a reply too: on an account at its usage limit it would stop at once)
      const group = usageGroupsOf(t.host || "").find((g) => (g.profileKeys ?? []).includes(t.profile));
      const reset = group ? limitReset(group, Date.now()) : null;
      if (!reset) {
        void this.startQueued(t);
        continue;
      }
      this.starting.add(t.id);
      void this.backend
        .action("jump.py", ["--requeue", t.id, "--at", String(Math.round(reset.at + 60_000)), ...this.settings.configDirArgs()])
        .then((a) => {
          if (t.afterTurn && a.ok && a.message) this.setActionInfo(a.message); // (It waits for the usage limit: it starts at 14:31)
        })
        .finally(() => {
          this.starting.delete(t.id);
          void this.refresh();
        });
    }
  }

  private starting = new Set<string>();
  private startingChats = new Set<string>(); // "<host>|<chat>" of a reply out being sent
  private heldBack = new Map<string, number>(); // a reply put back as its chat's turn ran after all -> when

  // now: Start It Now (a chat's go-on ends the background commands it waits for at once, and says so;
  // a reply for when a turn ends goes as it is, and never ends what the chat runs in the background).
  // A reply whose chat's turn goes on after all is back in the queue where it was ("turnRuns"; one its
  // chat's service refused, "refused", too, tried again later): its answer's message is empty, nothing
  // to say (jump.py start_queued); a host's waits for the host's next answer (startDueTasks). While a
  // reply is out being sent, none of its chat's others start (startingChats). A task of a chat with Notify me off
  // says nothing of how it went, only what went wrong (its error)
  async startQueued(t: QueuedTask, now = false): Promise<void> {
    if (this.starting.has(t.id)) return;
    this.starting.add(t.id);
    const chatKey = t.afterTurn ? `${t.host || ""}|${t.chat}` : "";
    if (chatKey) this.startingChats.add(chatKey);
    this.emit();
    try {
      const answer = await this.backend.action("jump.py", ["--start-queued", t.id, ...(now ? ["--now"] : []), ...this.settings.configDirArgs()], 120000);
      if (t.afterTurn && t.host && answer.turnRuns) this.heldBack.set(t.id, Date.now());
      else this.heldBack.delete(t.id); // (sent, or whatever came of it: nothing of an earlier put-back kept)
      if (this.disposed) return; // (the window closed while it started: nothing to tell it)
      const what = queuedWhat(t, machineStatus(this.state(), t.host)).split("\n")[0];
      // (Notify me off for its chat: its marks, an SSH host's chat's too, are in this computer's status)
      const quiet = !!t.chat && !chatMark(this.status, t.chat, t.host).notify;
      if (t.afterTurn) {
        // your reply, sent as the chat's turn ended
        if (answer.ok && answer.message && this.settings.notifyDone() && this.notifier.isLeader() && !this.holdingBack() && !this.visible && !quiet)
          void this.host.message("info", noLinks(`Sent to ${t.name || "the chat"}: ${t.prompt} — ${answer.message}`));
        else if (!answer.ok) {
          this.setActionError(`Couldn't send your reply to ${t.name || "the chat"}: ${answer.message}`);
          if (this.notifier.isLeader() && !this.visible)
            void this.host.message("error", noLinks(`Couldn't send your reply to ${t.name || "the chat"}: ${t.prompt} — ${answer.message}`));
        }
      } else if (answer.waits !== undefined) {
        // a chat's go-on waits for its background commands (the queue says
        // so): told once, as it starts waiting, as the widget does
        if (answer.notify) {
          this.setActionInfo(answer.message);
          if (this.notifier.isLeader() && !this.visible && !quiet) void this.host.message("warning", noLinks(answer.message));
        }
      } else if (answer.ok && answer.message) {
        // ("": another window, or the widget, started it)
        this.petEvent("reset", `Started: ${what}`);
        if (answer.ended !== undefined) {
          // (it ended the background commands it waited for: told whatever the settings, as it began to wait)
          this.setActionInfo(answer.message);
          if (this.notifier.isLeader() && !this.visible && !quiet) void this.host.message("info", noLinks(answer.message));
        } else if (this.settings.notifyDone() && this.notifier.isLeader() && !this.holdingBack() && !quiet)
          void this.host.message("info", noLinks(`Started on ${t.account}: ${what} — ${answer.message}${t.host ? ` · ${hostLabel(t.host)}` : ""}`));
      } else if (!answer.ok) {
        this.setActionError(`Couldn't start the queued task: ${answer.message}`);
        if (!this.visible) void this.host.message("error", noLinks(`Talpy Den: couldn't start the queued task “${what}”: ${answer.message}`));
      }
    } finally {
      this.starting.delete(t.id);
      if (chatKey) this.startingChats.delete(chatKey);
      void this.refresh();
      if (t.host) void this.pollHost(t.host);
    }
  }

  isStarting(id: string): boolean {
    return this.starting.has(id);
  }

  // After Log In… (a host that wants a password): check it every few seconds
  // until it answers, for up to three minutes
  watchLogin(host: string): void {
    const until = Date.now() + 180000;
    const tick = () => {
      const h = this.hosts.get(host);
      if (this.disposed || !h || h.ok || Date.now() > until) return;
      void this.pollHost(host);
      setTimeout(tick, 3000);
    };
    setTimeout(tick, 3000);
  }

  private notifyOptions() {
    return {
      notifyWaiting: this.settings.notifyWaiting(),
      notifyDone: this.settings.notifyDone(),
      notifyDoneMinSeconds: this.settings.notifyDoneMinSeconds(),
    };
  }

  // Pets and notifications, once the new status is stored: a reaction that
  // fails can't hold the dashboard back (the widget froze that way once, at
  // every plan-limit reset).
  private react(changes: Changes, resets: PetEvent[]): void {
    if (this.disposed) return; // a poll that finished after the window closed: no toasts or sounds
    try {
      this.petEvents([...changes.petEvents, ...resets]);
      const now = Date.now();
      // (another agent's finished chats in the digest where this window leads, as it holds them: Notifier.handle)
      const agents = !this.demo && changes.finished.some((f) => f.session.entrypoint === "acp") && this.notifier.isLeader();
      this.away.tracker.note(changes, resets, now, agents);
      this.noteUnseen(changes);
      // (one in front of you began to need you, or finished: you're at it)
      if (changes.finished.length || changes.waited?.length) this.noteInFront(true);
      if (this.digest && now - this.digest.card.at < DIGEST_SHOWN_MS) this.trimDigest();
      if (!this.demo) {
        this.notifier.handle(changes, { holdDone: this.holdingBack(now) });
        // (a waiting notification whose chat no longer waits, closed: a host's with withdraw only, the app's)
        if (this.host.withdraw) this.notifier.settle(() => this.waitingNow());
        this.toPhone(changes, now);
      }
    } catch (e) {
      this.host.log.error(`A reaction to the new status failed: ${e instanceof Error ? e.message : String(e)}`);
    }
  }

  // While you're away, the chats that began to need you (and finished) go to your phone (phone.ts): from the app's
  // session (VS Code's has no phone settings, and the Plasma widget sends its own), whether or not it leads the
  // notifications: the app runs once, and a VS Code window focused as the screen locked keeps that lead. A poll where
  // no chat began to need you or ended a turn reads nothing
  private toPhone(changes: Changes, now: number): void {
    if (this.host.environment.client !== "app" || (!changes.alerts?.length && !changes.finished.length)) return;
    if (!this.settings.phoneWhileAway()) return;
    const texts = phoneTexts(changes, {
      on: true,
      finished: this.settings.phoneFinished(),
      away: this.away.holding(now, this.settings.awayMinutes() * 60000),
      minMs: this.settings.notifyDoneMinSeconds() * 1000,
    });
    if (texts.length) this.phone.tell(texts, this.settings.phoneDevice());
  }

  // The rows that need you now, every source's, by key as their notices are (trackKey, petKeyOf's): this computer's,
  // and each host's as its last answer had them (its check failing since: its chats may wait still, and their
  // notifications stay). One you put aside (Snooze, Mark as Done: its hold) needs you no more: it leaves the
  // notifications, its waiting one closed
  private waitingNow(): Map<string, PermissionAsk | null | undefined> {
    const keys = new Map<string, PermissionAsk | null | undefined>();
    for (const g of this.status?.groups ?? []) for (const s of g.sessions) if (needsYou(s)) keys.set(trackKey(s), s.permission);
    for (const h of this.hosts.values()) {
      for (const g of h.result?.groups ?? []) for (const s of g.sessions) if (needsYou(s)) keys.set(trackKey(s, h.name), s.permission);
    }
    for (const [m, groups] of this.acpNow) for (const g of groups) for (const s of g.sessions) if (needsYou(s)) keys.set(trackKey(s, m || undefined), s.permission);
    return keys;
  }

  // What Allow and Deny the Oldest Prompt answer, of the rows as they are now (oldest.ts)
  oldestAsk(now = Date.now()): OldestAsk {
    return oldestAsk(this.status?.groups ?? [], this.acpNow, now);
  }

  // You're away: what finished (and a queued task that started) waits for the digest
  private holdingBack(now = Date.now()): boolean {
    return this.settings.awayDigest() && this.away.holding(now, this.settings.awayMinutes() * 60000);
  }

  // A turn that finished while you weren't looking at the view (and that was
  // long enough to notify about) waits for you: the shortcut to the chat that
  // needs you goes there too
  private noteUnseen(changes: Changes): void {
    const min = this.settings.notifyDoneMinSeconds() * 1000;
    for (const f of changes.finished) {
      if (f.stop) this.unseen.delete(f.id); // (a limit broke it off: nothing to look at)
      if (f.stop) this.finishedUnopened.delete(f.id);
      else if (f.took >= min && !this.lookingAt(f.id)) this.finishedUnopened.set(f.id, f.at);
    }
    const looking = this.looking;
    if (!looking)
      for (const f of changes.finished) {
        if (f.stop || f.took < min || this.inFront(f.id)) continue;
        this.unseen.set(f.id, f.at);
        this.finishes++;
      }
    if (!looking) for (const id of changes.waited ?? []) if (!this.inFront(id)) this.unseenWaiting.add(id);
    if (changes.finished.length || (!looking && changes.waited?.length)) this.onUnseenEmitter.fire();
  }

  // A chat in front of you: its Talpy Chat shows it, in a window with the focus
  private inFront(id: string): boolean {
    return this.host.focus.focused && this.lookingAt(id);
  }

  // The chats in front of you now (a Talpy Chat shown, or the focus back at its window): seen
  private seenInFront(): void {
    for (const id of new Set([...this.unseen.keys(), ...this.unseenWaiting])) if (this.inFront(id)) this.seen(id);
  }

  private clearUnseen(): void {
    if (!this.unseen.size && !this.unseenWaiting.size) return;
    this.unseen.clear();
    this.unseenWaiting.clear();
    this.onUnseenEmitter.fire();
  }

  // How many chats finished since you last looked (and still sit finished):
  // the badge's count when none needs you (st: the state, as the window's view has it already)
  unseenCount(st: Pick<ViewState, "status" | "hosts"> = this.state()): number {
    const states = new Map<string, string>();
    for (const g of allGroups(st.status, st.hosts)) for (const s of g.sessions) states.set(trackKey(s, g.host), s.state);
    let n = 0;
    for (const id of this.unseen.keys()) {
      const state = states.get(id);
      if (state === "idle" || state === "done") n++;
    }
    return n;
  }

  // How many chats began to need you since you last looked, and still do: the tray's icon blinks for them (the Plasma
  // widget's unseenWaiting). One that doesn't need you now (answered, put aside) is let go, and so is one its machine
  // no longer lists; one on a host whose check failed isn't listed either, and still needs you: kept (st: the state, as
  // the window's view has it already)
  unseenWaitingCount(st: Pick<ViewState, "status" | "hosts"> = this.state()): number {
    if (!this.unseenWaiting.size) return 0;
    const needs = new Map<string, boolean>();
    for (const g of allGroups(st.status, st.hosts)) for (const s of g.sessions) needs.set(trackKey(s, g.host), needsYou(s));
    for (const id of [...this.unseenWaiting]) {
      const now = needs.get(id);
      if (now === false || (now === undefined && sourceChecked(id, st.status, st.hosts))) this.unseenWaiting.delete(id);
    }
    return this.unseenWaiting.size;
  }

  // How many turns finished unseen so far (it only grows): the tray's icon pulses when it does
  unseenFinishes(): number {
    return this.finishes;
  }

  // You opened a chat: it's looked at
  opened(chat: ChatRef): void {
    const id = trackKey(chat, chat.host);
    this.seen(id);
    if (this.demoPhase === null) this.openedChats.note([openedKey(chat, chat.host)], Date.now());
    if (this.finishedUnopened.delete(id)) this.emit();
    this.trimDigest();
  }

  // The chats in front of you (Talpy Chats shown, in the window you use) are noted as opened (openedChats.ts): as they
  // come there, and again (anew) as one begins to need you or finishes there
  private noteInFront(anew = false): void {
    const focus = this.host.focus;
    if (this.demoPhase !== null || !focus.focused || !focus.inUse) return void (this.inFrontAt = "");
    const keys = this.openChats.filter((o) => this.lookingAt(trackKey({ ...o, sessionId: o.chatId }, o.host || undefined)))
      .map((o) => openedKey({ ...o, sessionId: o.chatId }, o.host));
    const now = keys.join("\n");
    if (now === this.inFrontAt && !anew) return;
    this.inFrontAt = now;
    if (!keys.length) return;
    this.openedChats.note(keys, Date.now());
    this.trimDigest();
  }

  // The finished chats you haven't opened (newest first); one that works
  // again, or that its machine no longer lists, is let go
  private finishedNow(status: Status | null, hosts: HostState[]): string[] {
    const states = new Map<string, string>();
    for (const g of allGroups(status, hosts)) for (const s of g.sessions) states.set(trackKey(s, g.host), s.state);
    for (const id of [...this.finishedUnopened.keys()]) {
      const state = states.get(id);
      if (state === "working" || state === "waiting" || (state === undefined && sourceChecked(id, status, hosts))) this.finishedUnopened.delete(id);
    }
    return [...this.finishedUnopened.entries()].sort((a, b) => b[1] - a[1]).map(([id]) => id);
  }

  // ---------------------------------------------------------------- chats you put aside

  // The holds on this computer's rows (status, as it comes in; null: as they are) and on hosts' (an answer as it comes
  // in, or all of them: every), by the marks this computer's status lists (holds.ts applyHolds), now: the stale ones
  // cleared, the next snooze's end timed (each source's, holdNext; every: only the sources given have one)
  private holdNext = new Map<string, number>();
  private putAside(status: Status | null, hosts: Pick<HostState, "name" | "ok" | "result">[], every = false, now = Date.now()): void {
    if (this.demoPhase !== null) return;
    if (every) this.holdNext.clear();
    const marks = (status ?? this.status)?.marks;
    if (status) this.holdOn("", "", status.groups, marks, true, now);
    for (const h of hosts) if (h.result) this.holdOn(h.name, h.name, h.result.groups, marks, h.ok, now);
    // (the agents' chats, as they were made: with this computer's marks as they come, or a snooze's end)
    if (status || every) for (const [m, groups] of this.acpNow) this.holdOn("acp:" + m, m, groups, marks, true, now);
    this.holdTimed(now);
  }

  // One source's rows' holds (host: the marks' machine, "": this computer), its next snooze's end noted (holdNext)
  private holdOn(source: string, host: string, groups: Group[], marks: Status["marks"], judge: boolean, now: number): void {
    const { stale, next } = applyHolds(groups, host, marks, now, this.holdsCleared, judge);
    for (const s of stale) this.clearHold(s);
    if (next === null) this.holdNext.delete(source);
    else this.holdNext.set(source, next);
  }

  // The marks the core's own notices of the agents' chats go by once no window is there (service/agentNotices.ts), as
  // the window's go by them: each chat's Notify me off and its hold (Mark as Done, Snooze), one this window asked to be
  // cleared left out (what else a mark holds isn't needed there). Null before this computer's first check answered:
  // none known, so the core keeps the ones it had
  agentNoticeMarks(): ChatMark[] | null {
    if (!this.status) return null;
    return (this.status.marks ?? []).flatMap((m) => {
      const hold = m.hold && !this.holdsCleared.has(holdKey(m.chat, m.host || "", m.hold.at)) ? m.hold : undefined;
      if (m.notify !== false && !hold) return [];
      return [{ chat: m.chat, ...(m.host ? { host: m.host } : {}), ...(m.notify === false ? { notify: false as const } : {}), ...(hold ? { hold: { ...hold } } : {}) }];
    });
  }

  // The next snooze's end, timed: its chat counts again then
  private holdTimed(now: number): void {
    const next = this.holdNext.size ? Math.min(...this.holdNext.values()) : null;
    if (next === this.holdTimerAt) return;
    clearTimeout(this.holdTimer);
    this.holdTimerAt = next;
    this.holdTimer = next === null ? undefined : setTimeout(() => {
      // (a snooze ended: its chat counts again, told at once; no sound, nothing changed in the chat)
      this.holdTimerAt = null;
      this.putAside(this.status, [...this.hosts.values()], true);
      this.emit();
      this.onUnseenEmitter.fire(); // (the badge counts it again)
    }, Math.min(2 ** 31 - 1, Math.max(0, next - now) + 50)); // (at most what a timer holds, 24.8 days: Node runs a longer one at once)
  }

  // A hold that no longer holds (its chat changed, its snooze ended): its mark cleared, that hold only (one put since
  // stays: --held-at), once
  private clearHold(s: StaleHold): void {
    const key = holdKey(s.chat, s.host, s.at);
    if (this.holdsCleared.has(key)) return;
    this.holdsCleared.add(key);
    void this.backend.action("jump.py", ["--mark", s.chat, "--hold", "none", "--held-at", String(s.at),
      ...(s.host ? ["--host", s.host] : []), ...this.settings.configDirArgs()]).then((r) => {
      if (!r.ok) this.host.log.warn(`Couldn't clear a chat's snooze or Mark as Done: ${r.message}`);
    });
  }

  // The chats that need you, most urgent first (model.chatsNeedingYou)
  needingYou(): ChatSpot[] {
    const st = this.state();
    const groups = allGroups(st.status, st.hosts);
    // a finished chat that works again, or is gone, no longer waits for you
    const states = new Map<string, string>();
    for (const g of groups) for (const s of g.sessions) states.set(trackKey(s, g.host), s.state);
    for (const id of [...this.unseen.keys()]) {
      const state = states.get(id);
      if (state !== "idle" && state !== "done") this.unseen.delete(id);
    }
    return chatsNeedingYou(groups, this.unseen);
  }

  seen(id: string): void {
    const finished = this.unseen.delete(id);
    if (this.unseenWaiting.delete(id) || finished) this.onUnseenEmitter.fire();
  }

  // Back at VS Code after a while: what happened, in one notification
  private cameBack(now: number, lastUse: number): void {
    const st = this.state();
    this.noteInFront(); // (the chat you come back to is in front of you)
    const opened = this.openedChats.all();
    // (it says nothing of a chat with Notify me off, nor of one you've opened since, here or in another window)
    const digest = this.away.tracker.back(now, lastUse, allGroups(st.status, st.hosts), this.settings.awayMinutes() * 60000,
                                          (chat, host, at) => !chatMark(st.status, chat, host).notify || openedSince(opened, chat, host, at));
    if (!digest || this.demo || !this.settings.awayDigest()) return;
    // a card in the view; a notification too, unless notifications are off
    this.digest = { card: cardOf(digest, now), told: digest };
    if (this.settings.notifyWaiting() || this.settings.notifyDone())
      this.notifier.digest(digest, () => void this.host.showView());
    this.emit();
  }

  // The digest leaves out the chats you've opened since, here or in another window, and those that need you no more; with
  // none left its card goes, and its notification
  private trimDigest(): void {
    if (!this.digest) return;
    const { card, told } = this.digest;
    const opened = this.openedChats.all();
    const waiting = this.waitingNow();
    const left = told.without((c) => openedSince(opened, c.chat, c.host, c.at) || (c.waits && !waiting.has(c.id)));
    if (left?.message === told.message) return;
    this.digest = left && { card: cardOf(left, card.at), told: left };
    if (!left) this.notifier.digestGone();
    this.emit();
  }

  dismissDigest(): void {
    this.digest = null;
    this.emit();
  }

  private petEvents(events: PetEvent[]): void {
    for (const e of events) this.onPetEventEmitter.fire(e);
  }

  petEvent(kind: PetEventKind, text: string, key = ""): void {
    this.onPetEventEmitter.fire({ kind, text, key });
  }

  setActionError(message: string): void {
    this.actionError = message;
    clearTimeout(this.messageTimers.error);
    this.messageTimers.error = setTimeout(() => {
      this.actionError = "";
      this.emit();
    }, MESSAGE_MS.error);
    if (message) this.petEvent("oops", "Hmm, that didn't work.");
    this.emit();
  }

  setActionInfo(message: string): void {
    this.actionInfo = message;
    clearTimeout(this.messageTimers.info);
    this.messageTimers.info = setTimeout(() => {
      this.actionInfo = "";
      this.emit();
    }, MESSAGE_MS.info);
    this.emit();
  }

  // Demo mode: made-up chats whose story moves on every few seconds, for
  // screenshots and for trying the view without Claude Code.
  toggleDemo(): boolean {
    if (this.demo) {
      clearInterval(this.demoTimer);
      this.demoPhase = null;
      this.tracker.forget("demo");
      this.scheduleLocal(0);
      this.scheduleHosts(0);
    } else {
      this.demoPhase = 0;
      const step = () => {
        const state = demoState(Date.now(), this.demoPhase ?? 0);
        const groups = [...(state.status?.groups ?? []), ...state.hosts.flatMap((h) => h.result?.groups ?? [])];
        this.petEvents(this.tracker.track("demo", groups, Date.now(), undefined, this.notifyOptions()).petEvents);
      };
      step();
      this.demoTimer = setInterval(() => {
        this.demoPhase = (this.demoPhase ?? 0) + 1;
        step();
        this.emit();
      }, demoStepMs(this.host.environment.variables));
    }
    this.emit();
    return this.demo;
  }

  // The Recap tab's recap of these days, with the SSH hosts shown whose last
  // check answered (one out of reach would hold it up), and the other agents'
  // turns (--agents). accounts: the ids of Claude's accounts and of the other
  // agents the filter keeps (none: all); machines: those it keeps ("" this
  // computer, or one of those hosts; the others still read, for each account's
  // amount), none: all of them: with this computer hidden, all of those hosts
  // (week.py --not-here; its chats still count in each account's amount, as
  // for some machines'). None of the machines kept there to read: an error,
  // never the others' numbers
  async week(back: number, accounts: readonly string[] = [], span: WeekSpan = "week", machines: readonly string[] = []): Promise<{ recap?: WeekRecap; error?: string }> {
    if (this.demoPhase !== null) return { recap: demoWeek(Date.now(), back, accounts.length === 1 ? accounts[0] : "", span) };
    void this.syncRecapHistory();
    const hosts = this.answeringHosts();
    const currency = this.settings.recapCurrency();
    const hidden = this.thisComputerHidden();
    const kept = machines.filter((m) => (m === "" ? !hidden : hosts.includes(m)));
    if (machines.length && !kept.length) return { error: "none of these machines answered its last check" };
    return this.backend.week([
      "--agents",
      "--span", span,
      "--back", String(back),
      ...accounts.flatMap((id) => ["--account", id]),
      ...(kept.length ? kept.flatMap((m) => ["--machine", m || "here"]) : hidden ? ["--not-here"] : []),
      ...(currency !== "USD" ? ["--currency", currency] : []),
      ...hosts.flatMap((h) => ["--host", h]),
      ...this.settings.configDirArgs(),
    ]);
  }

  // The Recap's How your limits changed, unfolded: this computer's accounts
  // (week.py --limits; an SSH host's chats aren't counted, its caveat says so)
  async limits(account: string): Promise<{ data?: LimitHistory; error?: string }> {
    if (this.demoPhase !== null) return { data: demoLimits(Date.now(), account) };
    const currency = this.settings.recapCurrency();
    return this.backend.limits([
      ...(account ? ["--account", account] : []),
      ...(currency !== "USD" ? ["--currency", currency] : []),
      ...this.settings.configDirArgs(),
    ]);
  }

  // A rule the Recap tab offers for permission prompts you answered: into
  // the chats' folder's .claude/settings.local.json, or taken back
  async weekRule(ask: WeekRuleAsk, host = ""): Promise<{ ok: boolean; message: string }> {
    if (this.demoPhase !== null) return { ok: false, message: "Not in the demo: nothing was changed" };
    if (host && !this.shownHosts().includes(host)) return { ok: false, message: `${hostLabel(host)} isn't one of the SSH hosts and containers shown` };
    return this.backend.action("week.py", [...(ask.allow ? ["--allow", ask.kind, ask.value, ask.project] : ["--undo", ask.id]),
      ...(host ? ["--on", host] : [])]);
  }

  // The Recap's history: kept past Claude's own cleanup or not (one choice
  // for every copy of the widget's week.py: a file next to their cache), or
  // deleted (it starts again from the transcripts Claude still has)
  async setRecapHistory(keep: boolean): Promise<void> {
    // (the window it was changed in: every window hears of the change)
    if (this.demoPhase !== null || !this.host.focus.focused) return;
    const now = await this.backend.historyStatus();
    if (now && now.keep === keep) return; // (the setting caught up with week.py's choice: syncRecapHistory)
    // off forgets the numbers of the chats Claude has deleted, the plan's windows that ended and the other
    // agents' turns older than 30 days: asked first, as Delete Saved History… does
    if (!keep && now && (now.deletedChats > 0 || now.planWindows > 0 || now.oldAgentTurns > 0)) {
      const n = now.deletedChats;
      const parts = [
        ...(n > 0 ? [`the numbers of the ${n} ${n === 1 ? "chat" : "chats"} Claude has deleted`] : []),
        ...(now.planWindows > 0 ? ["your plan's windows that ended"] : []),
        ...(now.oldAgentTurns > 0 ? ["the other agents' turns older than 30 days"] : []),
      ];
      const last = parts.pop();
      const pick = await this.host.message("warning", "Stop keeping the history?", {
        modal: true,
        detail: `The Recap forgets ${parts.length ? `${parts.join(", ")}, and ${last}` : last}, for good.`,
      }, "Stop Keeping It");
      if (pick !== "Stop Keeping It") {
        await this.host.settings.update("recapHistory", true, "global");
        return;
      }
    }
    const { ok, message } = await this.backend.action("week.py", ["--history", keep ? "on" : "off"]);
    if (ok) void this.host.message("info", noLinks(`Talpy Den: ${message}.`));
    else void this.host.message("warning", noLinks(`Talpy Den: the Recap's history didn't change: ${message}`));
  }

  // The setting shows the choice week.py keeps (Talpy Den's settings on
  // Plasma or GNOME may have changed it)
  async syncRecapHistory(): Promise<void> {
    if (this.demoPhase !== null) return;
    try {
      const now = await this.backend.historyStatus();
      if (now && now.keep !== this.settings.recapHistory())
        await this.host.settings.update("recapHistory", now.keep, "global");
    } catch {
      // (no answer: the setting stays as it is)
    }
  }

  // Old chats (cleanup.py): who deletes them. A change of the settings in the window it was made in;
  // one at a time (changing both settings is one change), and asked first when it deletes sooner
  // (Talpy Den's, or fewer days), with what its first run deletes
  private oldChatsChain: Promise<void> = Promise.resolve();
  private oldChatsSyncing = false; // (the settings changed by syncOldChats: not a choice of yours)
  private oldChatsSyncedAt = 0;

  private oldChatsChanged(choice: boolean): void {
    if (this.oldChatsSyncing) return;
    this.oldChatsChain = this.oldChatsChain.then(() => this.setOldChats(choice)).catch(() => undefined);
  }

  // choice: the choice itself changed (else only the days: they never switch it, whatever the
  // setting says, which another window or Plasma may have left behind)
  async setOldChats(choice = true): Promise<void> {
    if (this.demoPhase !== null || !this.host.focus.focused) return;
    const days = this.settings.oldChatsDays(), dirs = this.settings.configDirArgs();
    const now = await this.backend.cleanupSetting(); // (only the choice: a run's preview only when it's asked)
    if (!now) return;
    const want = choice ? this.settings.oldChats() : SETTING_OF[now.mode];
    if (!choice && now.mode !== "talpy") return; // (the days of Talpy Den's cleanup, which isn't chosen: kept for when it is)
    let args: string[];
    if (want === "claude") {
      if (now.mode === "claude") return; // (the setting caught up with cleanup.py's choice: syncOldChats)
      // it would delete what Talpy Den keeps (starred, queued…): asked first
      const risk = (await this.backend.cleanupStatus(dirs))?.claudeRisk;
      if (risk && risk.chats + risk.plans > 0) {
        const pick = await this.host.message("warning", "Let Claude Code delete old chats again?", {
          modal: true,
          detail: `When it next starts, Claude Code deletes what's older than ${risk.days} ${risk.days === 1 ? "day" : "days"}, ` +
            `starred or not, for good: here that's ${riskText(risk)}.`,
        }, "Let Claude Code Delete");
        if (pick !== "Let Claude Code Delete") return void this.syncOldChats();
      }
      args = ["--set", "claude"];
    } else {
      if (now.mode === "talpy" && now.days === days) return;
      if (now.mode !== "talpy" || days < now.days) {
        const preview = await this.backend.cleanupStatus(dirs, days);
        const pick = await this.host.message("warning",
          `Delete chats you haven't used for ${days} ${days === 1 ? "day" : "days"}?`, {
            modal: true,
            detail: `Talpy Den's first run deletes ${preview ? cleanupText(preview.preview) : "what's that old"} here, then once a day ` +
              "what you haven't used for that long, on the SSH hosts and containers shown too; old plans go to the Trash. What you " +
              "starred stays, and so do chats that are open, queued or keep going. Claude Code's own cleanup is off meanwhile." +
              (preview && preview.overrides.length ? `\n\n${overridesNote(preview.overrides)}` : ""),
          }, "Use It");
        if (pick !== "Use It") return void this.syncOldChats();
      }
      args = ["--set", "talpy", String(days)];
    }
    const { ok, message } = await this.backend.action("cleanup.py", [...args, ...dirs], 120000);
    if (ok) void this.host.message("info", noLinks(`Talpy Den: ${message}.`));
    else void this.host.message("warning", noLinks(`Talpy Den: old chats: ${message}`));
    void this.syncOldChats();
  }

  // The settings show the choice cleanup.py keeps (Talpy Den's settings on Plasma or GNOME may have changed it)
  async syncOldChats(): Promise<void> {
    if (this.demoPhase !== null) return;
    let now = null;
    try {
      now = await this.backend.cleanupSetting();
    } catch {
      // (no answer: the settings stay as they are)
    }
    if (!now) return;
    this.oldChatsSyncing = true;
    try { // (the days first: a change of the choice read with the days of before could set those)
      if (now.mode === "talpy" && now.days !== this.settings.oldChatsDays())
        await this.host.settings.update("oldChatsDays", now.days, "global");
      if (SETTING_OF[now.mode] !== this.settings.oldChats())
        await this.host.settings.update("oldChats", SETTING_OF[now.mode], "global");
    } catch {
      // (it can't be written: the settings stay as they are)
    } finally {
      this.oldChatsSyncing = false;
    }
  }

  // Talpy Den: Old Chats: who deletes them, what the next run deletes here, each place's last run
  async showOldChats(): Promise<void> {
    const now = this.demoPhase !== null ? null : await this.backend.cleanupStatus(this.settings.configDirArgs());
    if (!now) {
      void this.host.message("warning", "Talpy Den: couldn't ask about old chats.");
      return;
    }
    const when = (ms: number) => `${dateText(ms)} ${clockText(ms)}`;
    const pick = await this.host.message("info",
      now.mode === "talpy" ? "Talpy Den deletes old chats, keeping what you starred" : "Claude Code deletes old chats",
      { modal: true, detail: oldChatsDetail(now, when) }, "Settings");
    if (pick === "Settings") void this.host.openSettings("talpyDen.oldChats");
  }

  async forgetRecapHistory(): Promise<void> {
    // (the other agents' turns go with it: no transcript has them, so they're named when there are some)
    const others = this.demoPhase === null && ((await this.backend.historyStatus().catch(() => null))?.agentTurns ?? 0) > 0;
    const pick = await this.host.message("warning", others ? "Delete the Recap's saved history, your plan's windows that ended and the other agents' turns?"
      : "Delete the Recap's saved history and your plan's windows that ended?", {
      modal: true,
      detail: "It starts again from the chats Claude still has (Claude Code keeps them 30 days by default)." + (others ? " The other agents count again from their next turn." : ""),
    }, "Delete");
    if (pick !== "Delete" || this.demoPhase !== null) return;
    const { ok, message } = await this.backend.action("week.py", ["--forget"]);
    if (ok) void this.host.message("info", noLinks(`Talpy Den: ${message}.`));
    else void this.host.message("warning", noLinks(`Talpy Den: nothing was deleted: ${message}`));
  }

  // The Projects tab's projects (kept: a click on one of its chats, plans
  // or memories is found in it), the other agents' chats Talpy Den knows of
  // put in; a read that failed says why, with the ones
  // read last (as Plasma keeps them)
  async projects(): Promise<{ data?: ProjectsData; error?: string }> {
    const answer = this.demoPhase !== null ? { data: demoProjects(Date.now()) } : await this.readProjects();
    if (answer.data) {
      this.projectsData = answer.data;
      if (!this.disposed) this.onProjectsReadEmitter.fire(undefined);
    }
    return answer.data ? answer : { data: this.projectsData ?? undefined, error: answer.error };
  }

  private async readProjects(): Promise<{ data?: ProjectsData; error?: string }> {
    const chats = this.agentChatsOn("");
    const { data, error } = await this.backend.projects(this.settings.configDirArgs(), foldersOf(chats));
    return data ? { data: withAgents(data, chats) } : { error };
  }

  // The other agents' chats on a machine that Talpy Den knows of (AgentRows.chatsOn), none asked for. None in a session
  // with no agents, nor (and nothing of theirs loaded) while none was ever used
  private agentChatsOn(machine: string): ProjectChat[] {
    if (!this.acpPeek || (!this.agentRows && !this.acpPeek() && !fs.existsSync(recordsPath(process.env)))) return [];
    return this.loadedRows()?.chatsOn(machine) ?? [];
  }

  projectsRead(): ProjectsData | null {
    return this.projectsData;
  }

  // An SSH host's projects (or a container's), read there on its own: a slow
  // host holds up no other, nor this computer's. A read already on its way is
  // the one waited for; one that failed keeps the projects read before, with why.
  // The other agents' chats there are put in as this computer's are (projects)
  readHostProjects(host: string): Promise<void> {
    if (this.demoPhase !== null || !this.shownHosts().includes(host)) return Promise.resolve();
    const running = this.hostProjectsReads.get(host);
    if (running) return running;
    const chats = this.agentChatsOn(host);
    const read = this.backend.hostProjects(host, foldersOf(chats)).then(({ data, error }) => {
      const before = this.hostProjectsData.get(host);
      this.hostProjectsData.set(host, data ? withAgents(data, chats) : { host, ok: false, error: error ?? "no answer", projects: before?.projects ?? [],
                                                hidden: before?.hidden ?? 0, hiddenPaths: before?.hiddenPaths ?? [] });
    }, () => undefined).finally(() => this.hostProjectsReads.delete(host));
    this.hostProjectsReads.set(host, read);
    return read;
  }

  // The hosts' projects for the view: of the hosts shown, each read (or being read the first time), in their order
  hostProjectsRead(): HostProjects[] {
    if (this.demoPhase !== null) return demoHostProjects(Date.now());
    return this.shownHosts().flatMap((host) => {
      const read = this.hostProjectsData.get(host), busy = this.hostProjectsReads.has(host);
      return read || busy ? [{ ...(read ?? { host, ok: true, error: "", projects: [] }), busy }] : [];
    });
  }

  // A machine's projects as read last ("" or none: this computer's; a host's only while it's shown)
  projectsOn(host: string | undefined): Pick<ProjectsData, "projects"> | null {
    if (this.demoPhase !== null && host) return demoHostProjects(Date.now()).find((h) => h.host === host) ?? null;
    if (!host) return this.projectsData;
    return this.shownHosts().includes(host) ? this.hostProjectsData.get(host) ?? null : null;
  }


  // An account's first count recent chats, past what the status lists
  // ("Show N More"): the status run once more, listing that many (a host's
  // there), without a usage fetch. Kept, so a click on one is found
  // (moreChat).
  async recentMore(groupId: string, host: string | undefined, count: number): Promise<RecentMore | null> {
    if (this.demo || this.disposed) return null;
    // (another agent's group: from what Talpy Den has of its chats, no check)
    const at = groupId.indexOf("@");
    if (at > 0 && isAcp(groupId.slice(0, at) as AgentId)) return this.acpRecentMore(groupId, host ?? "", count);
    const more = ["--recent", String(count), "--usage-refresh", "0"];
    let result: Status | undefined;
    if (host) {
      const answer = await this.backend.hostStatus(host, [...this.settings.statusArgs(), ...more]);
      if (answer.ok && answer.result) result = toLocalClock(answer.result, Date.now() - (answer.result.generatedAt || Date.now()));
    } else result = (await this.backend.status([...this.settings.configDirArgs(), ...this.settings.statusArgs(), ...more])).status;
    const g = result?.groups.find((x) => x.id === groupId);
    if (!g) return null;
    const found = { recent: g.recent ?? [], asked: count };
    this.moreRecent.set(`${host ?? ""}|${groupId}`, found);
    return found;
  }

  // The chats Talpy Chat has open (ChatPanes, as they open, close and follow their chat to a new id): the page told, once
  // they changed
  setOpenChats(open: OpenChat[]): void {
    this.seenInFront(); // (told as a chat's tab is shown too)
    const word = (o: OpenChat) => `${o.host}|${o.chatId}|${o.key}|${o.name}|${o.cwd}|${o.profileDir}|${o.openCommand ?? ""}|${!!o.closed}`;
    if (open.length === this.openChats.length && open.every((o, i) => word(o) === word(this.openChats[i]))) return;
    this.openChats = open;
    this.noteInFront();
    this.emit();
  }

  // A chat Talpy Chat has open, by the key of the row the page made of it (openRows: "…/open", when no list has it), as
  // its Talpy Chat knows it: what a Not running row's buttons name
  openChat(host: unknown, key: unknown): ChatRef | null {
    if (typeof key !== "string" || !key || (host !== undefined && host !== null && typeof host !== "string")) return null;
    const o = this.openChats.find((x) => x.key === key && x.host === ((host as string) || ""));
    return o ? { key: o.key, sessionId: o.chatId, chatId: o.chatId, profileDir: o.profileDir, name: o.name, cwd: o.cwd, kind: "chat", pid: null,
                 openCommand: o.openCommand ?? null, ...(o.host ? { host: o.host } : {}) } : null;
  }

  // ... and by its id (VS Code's chat tab, chatEditor.ts: session.ts chatById): a Claude chat's, never a claude-acp chat
  // of that id (it has the id of the Claude chat it is)
  openChatById(host: string, id: string): ChatRef | null {
    const o = this.openChats.find((x) => x.chatId === id && x.host === host && !isAcp(x.profileDir as AgentId));
    return o ? this.openChat(o.host, o.key) : null;
  }

  // ... and by its id (a chat only Show more or the Projects tab lists, in VS Code's chat tab: session.ts chatById): a
  // Claude chat's too
  moreChatById(host: string, id: string): ChatRef | null {
    const its = (x: RecentChat) => x.sessionId === id && !isAcp(x.profileDir as AgentId);
    for (const [where, more] of this.moreRecent) {
      const c = where.startsWith(`${host}|`) ? more.recent.find(its) : undefined;
      if (c) return recentRef(c, host || undefined);
    }
    for (const p of this.projectsOn(host || undefined)?.projects ?? [])
      for (const c of p.chats ?? []) if (its(c)) return recentRef(c, host || undefined);
    return null;
  }

  // A chat a click names that the status doesn't list: one of an account's
  // recent chats a bigger check listed, or one of the Projects tab's (this
  // computer's, or the host's shown it's on)
  moreChat(host: unknown, key: unknown): ChatRef | null {
    if (typeof key !== "string" || !key || (host !== undefined && host !== null && typeof host !== "string")) return null;
    const more = this.moreRecentChat((host as string) || undefined, key);
    if (more) return recentRef(more.chat, (host as string) || undefined);
    return findProjectChat(this.projectsOn((host as string) || undefined), key, (host as string) || undefined);
  }

  // One of an account's recent chats a bigger check listed, with that account's id
  moreRecentChat(host: string | undefined, key: string): { chat: RecentChat; groupId: string } | null {
    for (const [where, more] of this.moreRecent)
      if (where.startsWith(`${host ?? ""}|`)) {
        const c = more.recent.find((x) => x.key === key);
        if (c) return { chat: c, groupId: where.slice(`${host ?? ""}|`.length) };
      }
    return null;
  }

  async perms(): Promise<{ data?: PermsData; error?: string }> {
    if (this.demoPhase !== null) return { data: demoPerms(Date.now()) };
    const hosts = this.shownHosts().filter((name) => {
      const h = this.hosts.get(name);
      return !!h && h.ok && !!h.result; // (one out of reach would hold it up)
    });
    const answer = await this.backend.perms([...hosts.flatMap((h) => ["--host", h]), ...(this.thisComputerHidden() ? ["--not-here"] : []),
                                             ...(this.usesCopilot() ? ["--agents"] : []), ...this.settings.configDirArgs()]);
    const rules = answer.data && (this.usesCopilot() || fs.existsSync(join(stateDirOf(process.env), CONSENT_FILE))) ? this.agentRulesOf() : null;
    return rules ? { data: rules.merged(answer.data!) } : answer;
  }

  // GitHub Copilot's own list is read once you use it here: added on this computer, or with a chat on any machine shown
  private usesCopilot(): boolean {
    return this.settings.agents()[registryIdOf(COPILOT)] === true || [...this.acpNow.values()].some((groups) => groups.some((g) => g.agent === COPILOT));
  }

  // What you allowed other agents; null when the agents' code can't be loaded (loadedRows says it in the log)
  private agentRulesOf(): AgentRules | null {
    if (this.agentRules) return this.agentRules;
    if (!this.loadedRows()) return null;
    const { AgentRules: Rules } = agentsRules();
    this.agentRules = new Rules({
      helper: (argv, ms) => this.backend.helperJson(argv, ms),
      host: () => this.acpPeek?.(),
      ask: (text, detail, ...buttons) => this.host.message("warning", text, { modal: true, detail }, ...buttons),
      consentFile: join(stateDirOf(process.env), CONSENT_FILE),
    });
    this.disposables.push(this.agentRules.waits.onChange(() => this.onRuleWaitsEmitter.fire()));
    return this.agentRules;
  }

  // The rules that wait for Copilot's chats to be done, and how those that waited went; null before any was asked for
  ruleWaits(): { waits: RuleWait[]; notes: RuleNote[] } | null {
    const w = this.agentRules?.waits;
    return w ? { waits: w.waits, notes: w.notes } : null;
  }

  // Another agent's rule, or your yes to start one, taken back (rules.ts), or (cancel) not any more
  async agentRevoke(id: string, host: string, cancel = false): Promise<{ ok: boolean; message: string }> {
    if (this.demoPhase !== null) return { ok: false, message: "Not in the demo: nothing was changed" };
    if (host && !this.shownHosts().includes(host)) return { ok: false, message: `${hostLabel(host)} isn't one of the SSH hosts and containers shown` };
    const rules = this.agentRulesOf();
    if (!rules) return { ok: false, message: "the other agents' code couldn't be loaded" };
    if (!cancel) return rules.revoke(id, host);
    return rules.waits.cancel(id, host) ? { ok: true, message: "" } : { ok: false, message: "it doesn't wait anymore" };
  }

  // Takes one of the permissions you gave (what lets chats go without
  // asking) out of its file
  async weekRevoke(id: string, host = ""): Promise<{ ok: boolean; message: string }> {
    if (this.demoPhase !== null) return { ok: false, message: "Not in the demo: nothing was changed" };
    if (host && !this.shownHosts().includes(host)) return { ok: false, message: `${hostLabel(host)} isn't one of the SSH hosts and containers shown` };
    return this.backend.action("week.py", ["--revoke", id, ...(host ? ["--on", host] : this.settings.configDirArgs())]);
  }

  state(): ViewState {
    const now = Date.now();
    if (this.demoPhase !== null) {
      const demo = demoState(now, this.demoPhase);
      return withAgent({ ...demo, ...shareUsage(demo.status, demo.hosts, this.settings.sshUsage()), settings: this.viewSettings(), actionError: this.actionError, actionInfo: this.actionInfo });
    }
    // (an account's plan usage once: shareUsage, on a host's copy first while this computer is hidden; the
    // notifications see each machine's own)
    const hosts = this.shownHosts().map((name) => this.hosts.get(name)).filter((h): h is HostState => !!h);
    // (from the hosts it sends, as the pages draw This computer's heading: before the first syncHosts there are none)
    const hidden = this.settings.hideThisComputer() && hosts.length > 0;
    const { status, hosts: shownHosts } = this.withAcp(shareUsage(this.status, hosts, this.settings.sshUsage(), hidden));
    const shown = { status: withInstructions(status), hosts: shownHosts.map((h) => (h.result ? { ...h, result: withInstructions(h.result) } : h)) };
    return withAgent({
      ...shown,
      ...(hidden ? { thisComputerHidden: true } : {}),
      errorText: this.errorText,
      settings: this.viewSettings(),
      demo: false,
      platformNote:
        this.platform === "linux"
          ? ""
          : this.platform === "win32"
            ? `${NOT_ON_WINDOWS}: its checks need Linux or macOS, so nothing is checked and nothing shows here.`
            : "Running chats on this computer are only detected on Linux for now; SSH hosts still work.",
      ...(this.platform === "win32" ? { onWindows: true as const } : {}),
      claudeCode: this.claudeCodeInfo(),
      actionError: this.actionError,
      actionInfo: this.actionInfo,
      digest: this.digest && now - this.digest.card.at < DIGEST_SHOWN_MS ? this.digest.card : null,
      now,
      live: this.liveViews,
      finished: this.finishedNow(shown.status, shown.hosts),
      ...(this.openChats.length ? { open: this.openChats } : {}),
    });
  }

  emit(): void {
    if (!this.disposed) this.onStateEmitter.fire(this.state());
  }

  // ---------------------------------------------------------------- other coding agents' chats

  // The coding agents' host as the session has it (peek: the host once a window used an agent, never made here; made:
  // told as one is made): its chats are listed with Claude Code's from then on, as its events say
  useAgents(peek: () => AcpHost | undefined, made?: Event<AcpHost>, tellAgain: readonly string[] = []): void {
    this.acpPeek = peek;
    this.tracker.tellAgain(tellAgain); // (before the first track, which learns all else)
    if (made) this.disposables.push(made(() => this.acpUpdate()));
    this.acpUpdate();
  }

  // What the host tells: an ask, its answer, an agent's process, a chat's state: its rows made again at once; a chat
  // that changes as it works (its reply as it comes), after ACP_PACE_MS
  private agentsChanged(e: HostEvent): void {
    if (this.disposed) return;
    if (!this.agentRows || this.agentRows.atOnce(e, this.acpHeard?.host)) {
      if (this.acpSoon) return;
      this.acpSoon = true;
      setImmediate(() => {
        this.acpSoon = false;
        this.acpUpdate();
      });
    } else this.acpTimer ??= setTimeout(() => this.acpUpdate(), ACP_PACE_MS);
  }

  // The agents' groups made again on each machine shown (this computer, each SSH host and container), their chats
  // tracked as a check's are (notifications, pets, what needs you), then told (emit: unless the caller tells). None in
  // a session with no agents (useAgents never called: the app's own when its core isn't there)
  private acpUpdate(emit = true): void {
    clearTimeout(this.acpTimer);
    this.acpTimer = undefined;
    if (this.disposed || this.demoPhase !== null || !this.acpPeek) return;
    const host = this.hearAgents();
    const machines = ["", ...this.shownHosts()];
    const now = Date.now();
    const made = this.acpMade(host, machines, now);
    // (the chats you put aside held, before they're tracked: no alert while that holds)
    const marks = this.status?.marks;
    for (const key of [...this.holdNext.keys()]) if (key.startsWith("acp:") && !made.has(key.slice(4))) this.holdNext.delete(key);
    for (const [m, groups] of made) this.holdOn("acp:" + m, m, groups, marks, true, now);
    this.holdTimed(now);
    this.acpNow = made;
    let changes: Changes = { notices: [], petEvents: [], sound: "", finished: [] };
    for (const m of machines) {
      const on = m || undefined;
      const opts = { ...this.notifyOptions(), quiet: (chat: string) => !chatMark(this.status, chat, on).notify };
      const groups = made.get(m) ?? [];
      // (the ones changing the same files as another agent's chat, or one of Claude's there)
      this.agentRows?.sameFiles(m, groups, (m ? this.hosts.get(m)?.result : this.status)?.groups ?? [], this.changedThere.get(m) ?? {});
      changes = mergeChanges(mergeChanges(changes, this.tracker.track("acp:" + m, groups, now, on, opts)), this.tracker.overlaps("acp:" + m, groups, on, opts));
    }
    if (changes.notices.length || changes.petEvents.length || changes.finished.length || changes.waited?.length || changes.alerts?.length)
      this.react(changes, []);
    else if (this.host.withdraw) this.notifier.settle(() => this.waitingNow()); // (one answered: its notification closed)
    const seen = made.size ? JSON.stringify([...made]) : "";
    if (seen === this.acpSeen) return;
    this.acpSeen = seen;
    if (emit) this.emit();
  }

  // The host to read (the session's, once made), its events heard: one made since, none once it ended
  private hearAgents(): AcpHost | undefined {
    const host = this.acpPeek?.();
    if (host === this.acpHeard?.host) return host;
    this.acpHeard?.listener.dispose();
    this.acpHeard = host ? { host, listener: host.events((e) => this.agentsChanged(e)) } : undefined;
    return host;
  }

  // Each machine's agents' groups (one with none left out: AgentRows.made). None, and nothing of theirs loaded
  // (agents/acp/status.ts reads the agents' registry), while no window used an agent, none is added and Talpy Den has
  // no record of a chat with one
  private acpMade(host: AcpHost | undefined, machines: string[], now: number): Map<string, Group[]> {
    const added = Object.values(this.settings.agents()).includes(true);
    if (!host && !added && !this.agentRows && !fs.existsSync(recordsPath(process.env))) return new Map();
    return this.loadedRows()?.made(host, machines, now) ?? new Map();
  }

  // The agents' rows, as rows() makes them; null when their code can't be loaded (its file of another build, refused:
  // Talpy Den was updated as this core ran): the dashboard goes on with Claude Code's chats alone, said once in the log
  private loadedRows(): AgentRows | null {
    if (this.agentRows) return this.agentRows;
    if (this.rowsRefused) return null;
    let code: typeof import("./agents/acp/rows");
    try {
      code = (this.rowsCode ?? agentsRows)();
    } catch (error) {
      this.rowsRefused = true;
      this.host.log.warn(`The other coding agents' code couldn't be loaded: ${error instanceof Error ? error.message : String(error)}`);
      return null;
    }
    return this.rows(code);
  }

  // The agents' rows, made now if they aren't yet (their code loaded now)
  private rows(code?: typeof import("./agents/acp/rows")): AgentRows {
    if (this.agentRows) return this.agentRows;
    const { AgentRows: Rows } = code ?? (this.rowsCode ?? agentsRows)();
    return (this.agentRows = new Rows({
      settings: this.settings, backend: this.backend, status: () => this.status, peek: () => this.acpPeek?.(),
      launch: (machine, agent) => this.agentLaunch(machine, agent), answers: (host) => !!this.hosts.get(host)?.ok,
      disposed: () => this.disposed, update: () => this.acpUpdate(),
    }));
  }

  // The agents' groups after Claude Code's (AgentRows.withAcp), on copies: the checks' answers stay as they came
  private withAcp(st: { status: Status | null; hosts: HostState[] }): { status: Status | null; hosts: HostState[] } {
    return this.acpNow.size ? this.rows().withAcp(st, this.acpNow) : st;
  }

  // An agent's own list of its chats on a machine, as its group's recent chats (AgentRows.list): asked as you look at
  // them (make: its Recent chats opened, or open as the window shows, which may make the agents' host for it); one
  // asked without make (a look of no window: the Agents page) only where its process runs, so that never starts it.
  // launch: how it starts there (none: agentLaunch's)
  async listAgentChats(machine: string, agent: AcpAgentId, o: { launch?: Launch; make?: () => AcpHost | undefined } = {}): Promise<void> {
    const peeked = this.acpPeek?.();
    if (!this.acpPeek || (!peeked && !o.make) || this.disposed || this.demoPhase !== null) return;
    return this.rows().list(machine, agent, peeked, o);
  }

  // An agent's chat on a machine by Talpy Den's id of it (a Recap's, a kept tile's: route-safe, agents/acp/ids.ts
  // chatIdOf), as Talpy Den knows it (AgentRows.chatOf): its session id, folder, name and when it was last used. None:
  // not one Talpy Den knows
  agentChatOf(machine: string, agent: AcpAgentId, chatId: string): KnownChat | null {
    if (!this.agentRows && !fs.existsSync(recordsPath(process.env))) return null;
    return this.rows().chatOf(machine, agent, chatId);
  }

  // The other agents' chats on a machine with every word of query, for Find a Chat (AgentRows.find): from what Talpy Den
  // has of them, never a check
  findAgentChats(machine: string, query: string): FoundChat[] {
    if (this.demoPhase !== null || (!this.agentRows && !this.acpPeek?.() && !fs.existsSync(recordsPath(process.env)))) return [];
    return this.rows().find(machine, query);
  }

  // An agent's group's recent chats past what the dashboard lists ("Show N More": AgentRows.recentMore), never a check;
  // kept, so a click on one is found (moreChat)
  private acpRecentMore(groupId: string, machine: string, count: number): RecentMore | null {
    if (!this.agentRows && !this.acpPeek?.() && !fs.existsSync(recordsPath(process.env))) return null;
    const found = this.rows().recentMore(groupId, machine, count);
    if (found) this.moreRecent.set(`${machine}|${groupId}`, found);
    return found;
  }

  // (the settings' part of the view, and where a chat opens by default where it can open in two places: chatPlace)
  private viewSettings(): ViewState["settings"] {
    const place = this.chatPlace();
    return { ...this.settings.viewSettings(), ...(place ? { chatPlace: place } : {}) };
  }
}

// Whether the machine a chat (its trackKey) is on answered its last check, as allGroups lists it, so that a chat of it
// that isn't listed is gone: this computer's, once its status came; an SSH host's or a container's ("ssh:<name>|…"),
// once it answered without an error (allGroups leaves out one that failed, or that shows its last answer from before,
// and its chats aren't gone then)
function sourceChecked(id: string, status: Status | null, hosts: readonly HostState[]): boolean {
  // (another coding agent's there are the core's own: listed as they are, whatever the host's check said)
  if (id.startsWith("ssh:")) return hosts.some((h) => id.startsWith(`ssh:${h.name}|`) && (id.startsWith(`ssh:${h.name}|acp:`) || (!!h.result && !h.error && !h.cached)));
  // (this computer's agents' chats are listed before its check answers, with nothing of Claude's: agentsOnly)
  return !!status && (!status.agentsOnly || id.startsWith("acp:"));
}

// A machine's projects as read there, with the other agents' chats put in (by what it says of their folders)
function withAgents<T extends Pick<ProjectsData, "projects" | "hiddenPaths">>(read: T & ProjectFolders, chats: ProjectChat[]): T {
  const { folders, ...rest } = read;
  return { ...rest, projects: withAgentChats(read.projects, chats, folders ?? {}, read.hiddenPaths ?? []) } as unknown as T;
}

// Each account and chat of the state names its agent: Claude Code's where it's missing (the backend names none; the
// other agents' groups and rows name theirs). Set in place, so what the checks read keeps its identity; the view reads
// nothing new
function withAgent<T extends { status: Status | null; hosts: HostState[] }>(state: T): T {
  for (const g of [...(state.status?.groups ?? []), ...state.hosts.flatMap((h) => h.result?.groups ?? [])]) {
    g.agent ??= CLAUDE_CODE.id;
    for (const s of g.sessions ?? []) s.agent ??= CLAUDE_CODE.id;
  }
  return state;
}
