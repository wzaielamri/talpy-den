// Notifications and sounds. Every VS Code window runs its own copy of the
// extension and sees the same changes, so only one of them speaks up: the
// window focused last (it notes itself in a small file in the cache folder:
// its process and its session, as one core process can serve several windows).
// The app's session shares that lead: the file also says which
// kind of window leads and whether it is focused now, and the app notes that
// it's there (app-notify.json, kept fresh). While it is, a VS Code window
// nobody looks at leaves the notifications to it, and the app takes the lead
// from such a window: a toast there is one nobody sees, and the app's
// notification goes to the desktop when none of its windows has the focus
// (AppHost.message). A chat's notification and the away digest go through the
// host's notice where it has one (the app's: AppHost.notice), with the Plasma
// widget's touches: one per chat, Talpy in a pose (poseOf), KDE's reply field,
// and a waiting one withdrawn once its chat stops waiting (settle); VS Code's
// host has none, and its toasts are as they were.

import * as fs from "node:fs";
import * as path from "node:path";
import { isAcp } from "./agents";
import type { AcpHost } from "./agents/acp/host";
import type { Backend } from "./agents/claudeCode/backend";
import type { Disposable } from "./events";
import { type HostServices, type MessageLevel, type NoticeKind, type NoticePose, type PickItem, REPLY_ACTION } from "./host";
import type { ChatPanesPort } from "./ports";
import { asideName, dropAside, readNote, writeAside, writeOver } from "./cacheFile";
import { cacheDir, type Settings, settingsOf } from "./settings";
import { gnomeSoundTheme } from "./platform/linux/desktop";
import type { Digest } from "./away";
import { asWords } from "./shared/dialogs";
import { agentNameOf, showUnseen } from "./shared/model";
import { ASK_SETTLE_MS, oneChoice, questionsOf, sameAsk, shownAsk } from "./shared/pane";
import { ACP_OPTION, answersFrom, ownAnswer, type Answers, type AskShown, type ChatRef, type PermissionAsk, type Question, type Session } from "./shared/types";
import { type Changes, type Notice, offersYes, type SoundKind } from "./transitions";

export function chatRef(s: Session, host?: string): ChatRef {
  return {
    host,
    key: s.key,
    sessionId: s.sessionId,
    chatId: s.chatId,
    profileDir: s.profileDir,
    name: s.name,
    entrypoint: s.entrypoint,
    pid: s.pid,
    cwd: s.cwd,
    kind: s.kind,
    jobId: s.jobId,
    openCommand: s.openCommand ?? null,
    stopCommand: s.stopCommand ?? null,
    terminalCommand: s.terminalCommand ?? null,
    vscodeTerminal: s.vscodeTerminal ?? null,
    shared: !!s.shared,
  };
}

// VS Code makes [words](command:…), (https:…) or (file:…) in a notification's
// text a link, and a click on it runs that command, with its arguments, or
// opens it: a chat's name, Claude's command or question, a host's answer
// never becomes one (a zero-width space between ] and ( leaves it as it reads)
export function noLinks(text: string): string {
  return text.replace(/\]\(/g, "]\u200b(");
}

function pidAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === "EPERM";
  }
}

// (an action of an item's: open, Talpy Den's own Open; a string action is the Notifier's own words, Open its own)
// (an object's open: the action that opens the chat; reply: Talpy Den's own Reply…, which a reply field stands in for
// where the host has one: never told by its title, which an agent's or Claude's choice may have too)
export type Shower = <A extends string | { title: string; open?: true; reply?: true }>(text: string, ...actions: A[]) => Promise<A | undefined>;
const opens = (a: string | { title: string; open?: true }): boolean => (typeof a === "string" ? a === "Open" : a.open === true);

// Talpy's pose in a chat's notification, as the Plasma widget's (package/contents/pets/notify-<pose>.svg): on call for
// one that needs you (two chats on the same files too), a trophy for one that finished (or a limit that reset), sad for
// one that failed, the limit's pose for a usage limit and the error's for another stop (an expired login, the network, a
// too old Claude Code); the away digest's, on
// call while a chat waits for you (s: the one waiting longest), else the trophy
export function poseOf(kind: NoticeKind, s: Session | null): NoticePose {
  switch (kind) {
    case "waiting":
    case "overlap":
      return "oncall";
    case "done":
      return s?.reason === "failed" ? "sad" : "trophy";
    case "stopped":
      return s?.stopped?.kind === "limit" ? "limit" : "error";
    case "reset":
      return "trophy";
    case "digest":
      return s ? "oncall" : "trophy";
  }
}

// The away digest's key: one at a time, the next in place of the last (the widget's)
const DIGEST_KEY = "away-digest";

// What a lead's or the app's note's write (and a mark of use's, away.ts) leaves aside till its rename (cacheFile.ts):
// <file>.<pid>.<uuid>. Those of a process that ended (between the write and the rename) are swept, once a process for
// each cache folder, as a notifier starts
const ASIDE = /^(?:(?:vscode|app)-notify|vscode-active)\.json\.(\d+)\.[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const sweptDirs = new Set<string>();
function sweepAside(dir: string): void {
  if (sweptDirs.has(dir)) return;
  sweptDirs.add(dir);
  let names: string[];
  try {
    names = fs.readdirSync(dir);
  } catch {
    return;
  }
  for (const n of names) {
    const m = ASIDE.exec(n);
    if (!m || Number(m[1]) === process.pid || pidAlive(Number(m[1]))) continue;
    try {
      fs.rmSync(path.join(dir, n), { force: true });
    } catch {
      // (another sweep took it)
    }
  }
}

// The windows of this process that have a notifier, by session (HostServices.environment.sessionId): how many
// of each (two hosts can share an id), each counted from its notifier's start until it's disposed
const sessionsHere = new Map<string, number>();
// The live notifiers of this process, and how many times one of its windows got the focus (each one's turn as it last
// did: Notifier.focusTurn), for which of them tells of the core's agents' chats while another process leads
// (tellsAgents)
const notifiersHere = new Set<Notifier>();
let focusTurns = 0;

// The lead file (vscode-notify.json): the window that leads, by its process and session; client and focused (in a
// newer file): which kind of window it is, and whether it has the focus now (it keeps the lead when it loses it). The
// oldest files name the process alone ({pid}); later ones may have no client or focused (a VS Code window's)
interface Lead { pid?: unknown; session?: unknown; client?: unknown; focused?: unknown; at?: unknown }

// The app's session says it's there (app-notify.json: {pid, session, at}), written anew this often while it runs; a
// note older than PRESENT_MS (an app that hangs), or of a process that's gone, isn't the app. In the core (the app's
// window across the connection, which the core pings: HostServices.answers), at is when the app last answered, and the
// note is written only while it answers: an app that hangs with its connection open goes stale as one in-process does
const PRESENT_EVERY_MS = 15000;
const PRESENT_MS = 60000;
// The app's "While you were away" waits this long, then shows only if it leads: its away (the screen locked) and
// VS Code's (no window in use) end together at an unlock, and a VS Code window that gets the focus back meanwhile
// claims the lead and shows its own
const APP_DIGEST_WAIT_MS = 1000;

// Who a note to a chat's agent asks about: Claude, or another agent by its name
function whoOf(s: Session): string {
  return isAcp(s.agent) ? agentNameOf(s) : "Claude";
}

// The sound of notices told without the lead (another agent's chats: a window's own, the core's), or another agent's
// told at once while you're away: the most urgent one's, as the tracker's
export function soundOf(notices: readonly Notice[]): SoundKind {
  if (notices.some((n) => n.kind === "waiting")) return "waiting";
  if (notices.some((n) => n.kind === "stopped" || n.session.reason === "failed")) return "failed";
  return notices.some((n) => n.kind === "done") ? "done" : "";
}

// A click on a button of a prompt's notification (any but Open) this soon after the last one is a double click's
// second, meant for that one: the next prompt's notification comes in its place, and another chat's moves into it. It
// answers nothing: its notification is shown again (at most SHOWN_AGAIN times; the prompt waits in its chat anyway)
const SHOWN_AGAIN = 5;
export class SettledClicks {
  private last = 0;
  settleMs = ASK_SETTLE_MS; // (0: a test that clicks at once)

  // show's answer; answers: whether it is such a click; none: what one that was never taken answers
  async of<T>(show: () => Promise<T>, answers: (answer: T) => boolean, none: T): Promise<T> {
    for (let i = 0; i <= SHOWN_AGAIN; i++) {
      const answer = await show(), at = Date.now();
      if (!answers(answer)) return answer;
      if (Math.abs(at - this.last) >= this.settleMs) {
        this.last = at;
        return answer;
      }
    }
    return none;
  }
}

export class Notifier implements Disposable {
  private leaderFile: string;
  private subscription: Disposable;
  private readonly settings: Settings; // (this window's)
  private readonly session: string; // (this window's)
  private disposed = false;
  private readonly presentFile: string;
  private present?: NodeJS.Timeout; // (the app's: its note that it's there, kept fresh)
  private answering?: Disposable; // (the app's across the connection: written again as soon as it answers again)
  private digestTimer?: NodeJS.Timeout; // (the app's digest, waiting: APP_DIGEST_WAIT_MS)
  // The chats whose waiting notification (host.notice's) may still be open, by key: each one's latest, and the prompt it
  // shows (settle)
  private readonly waitingShown = new Map<string, { ask: AskShown | null }>();
  private readonly poses = new Map<NoticePose, string | null>(); // (each pose's picture, once looked for: none, null)
  readonly clicks = new SettledClicks(); // (those on its prompts' notifications)
  panes?: ChatPanesPort; // the chats' tabs: replies and answers go through them (set once they're there)
  // The coding agents' host once a window used an agent (never made here): another agent's asks are answered there
  agents?: () => AcpHost | undefined;
  // That host is this window's own (VS Code's without the core service): its agents' chats are listed here alone, so
  // this window notifies of them though another one leads
  ownAgents = false;
  private focusTurn = 0; // (as it last got the focus: focusTurns then; never, 0)

  constructor(
    private host: HostServices,
    private backend: Backend,
    private open: (chat: ChatRef) => void,
  ) {
    this.settings = settingsOf(host);
    this.session = host.environment.sessionId;
    sessionsHere.set(this.session, (sessionsHere.get(this.session) ?? 0) + 1);
    this.leaderFile = path.join(cacheDir(host.environment.variables), "vscode-notify.json");
    this.presentFile = path.join(cacheDir(host.environment.variables), "app-notify.json");
    sweepAside(path.dirname(this.leaderFile));
    notifiersHere.add(this);
    if (this.isApp) {
      this.notePresent();
      this.present = setInterval(() => this.notePresent(), PRESENT_EVERY_MS);
      this.present.unref?.();
      this.answering = host.answers?.onDidChange(() => this.notePresent());
    }
    if (host.focus.focused) {
      this.focusTurn = ++focusTurns;
      this.claim();
    }
    // (a window that loses the focus notes it at once, the lead staying its own: the app, there now or starting any
    // moment, takes the lead from it with no gap in which neither notifies)
    this.subscription = host.focus.onDidChange((focused) => {
      if (focused) {
        this.focusTurn = ++focusTurns;
        this.claim();
      } else this.noteUnfocused();
    });
  }

  private get isApp(): boolean {
    return this.host.environment.client === "app";
  }

  // Its window closed (or its core went): once no window of its session is left in this process, a lead the file
  // gives that window is freed, so a window of another process (an in-process VS Code window beside the core's,
  // whose process lives on) takes it at its next check, as it would from a window whose process ended
  dispose(): void {
    this.subscription.dispose();
    clearInterval(this.present);
    clearTimeout(this.digestTimer);
    this.answering?.dispose();
    if (this.disposed) return;
    this.disposed = true;
    notifiersHere.delete(this);
    if (this.isApp) this.noteGone();
    const left = (sessionsHere.get(this.session) ?? 1) - 1;
    if (left > 0) sessionsHere.set(this.session, left);
    else {
      sessionsHere.delete(this.session);
      this.release();
    }
  }

  // Read first: a lead that isn't this window's is left alone. This window's is taken aside (renamed to a name of
  // its own) and read there again: a lead another window claimed meanwhile is a new file, never the one removed.
  // Still this window's: removed; another's by then: put back, unless a newer lead came meanwhile (link refuses
  // to replace it); one that can't be read there: gone, as a missing one (free)
  private release(): void {
    if (!this.mine()) return;
    const aside = asideName(this.leaderFile);
    try {
      fs.renameSync(this.leaderFile, aside);
    } catch {
      return; // (gone meanwhile)
    }
    try {
      const { pid, session } = readNote(aside);
      if (pid === process.pid && session === this.session) return;
      fs.linkSync(aside, this.leaderFile);
    } catch {
      // (unreadable, or a newer lead is there: it stays)
    } finally {
      fs.rmSync(aside, { force: true });
    }
  }

  // Whether the lead file names this window (no file, or one that can't be read: not); focused: and says it's focused
  private mine(focused = false): boolean {
    try {
      const lead: Lead = readNote(this.leaderFile);
      return lead.pid === process.pid && lead.session === this.session && (!focused || lead.focused !== false);
    } catch {
      return false;
    }
  }

  // (once disposed, never: the window is gone, and a lead taken for it would keep every other window quiet). Written
  // whole beside the lead, under a name of its own, then renamed over it: a window reading it meanwhile (of another
  // process too) sees the lead before or after, never one half written or empty, which it would take as no lead
  private claim(): void {
    if (this.disposed) return;
    try {
      fs.mkdirSync(path.dirname(this.leaderFile), { recursive: true, mode: 0o700 });
      const lead = { pid: process.pid, session: this.session, at: Date.now(), client: this.host.environment.client, focused: this.host.focus.focused };
      writeOver(this.leaderFile, JSON.stringify(lead));
    } catch {
      // without the file every window notifies; still better than none
    }
  }

  // This window speaks for all: it was focused last, or the one that was is gone. The file names a process
  // and, in it, a window (its session); an older file names the process alone ({pid}), its one window
  // (a closed window's never: a check of it that answers after it closed takes no lead for it). The app's session
  // also takes the lead from a VS Code window that isn't focused
  isLeader(): boolean {
    if (this.disposed) return false;
    // (a VS Code window nobody looks at, with the app there: the app notifies, on the desktop, and takes the lead
    // from it; this one never claims it meanwhile. A lead of its own that still says it's focused, as one taken before
    // the app came: noted now, so the app takes it)
    if (!this.isApp && !this.host.focus.focused && this.appPresent()) {
      this.noteUnfocused();
      return false;
    }
    try {
      const lead: Lead = readNote(this.leaderFile);
      const { pid, session } = lead;
      if (pid === process.pid) {
        if (typeof session !== "string" || session === this.session) return true;
        // (another window of this process, still open)
        if (sessionsHere.has(session) && !this.takesOver(lead)) return false;
      } else if (typeof pid === "number" && pidAlive(pid) && !this.takesOver(lead)) return false;
    } catch {
      // no file yet
    }
    this.claim();
    return true;
  }

  // Whether this window takes the lead from the live window the file names: the app's session, from a VS Code window
  // that says it isn't focused (an older lead file never says so: VS Code's windows keep it); a VS Code
  // window, from the app's session once it isn't there (it hangs with its connection open: its note gone stale)
  private takesOver(lead: Lead): boolean {
    if (this.isApp) return lead.client !== "app" && lead.focused === false;
    return lead.client === "app" && !this.appPresent();
  }

  // This window lost the focus: a lead that's still its own says so (the lead stays its own).
  // As release() frees a lead: read first (another's is left alone), then taken aside and read there; still this
  // window's, the note is linked in its place, which a lead another window claimed meanwhile (a new file) refuses, so
  // that claim stays; another's by then, put back unless a newer one came. (A window that asks while it's aside finds
  // no lead and claims it: one window leads still, though not the one focused last)
  private noteUnfocused(): void {
    if (this.disposed || this.host.focus.focused || !this.mine(true)) return;
    const aside = asideName(this.leaderFile);
    try {
      fs.renameSync(this.leaderFile, aside);
    } catch {
      return; // (gone meanwhile)
    }
    let written: string | undefined;
    try {
      const lead: Lead = readNote(aside);
      let back = aside;
      if (lead && typeof lead === "object" && lead.pid === process.pid && lead.session === this.session && lead.focused !== false) {
        written = writeAside(this.leaderFile, JSON.stringify({ ...lead, client: this.host.environment.client, focused: false }));
        back = written;
      }
      fs.linkSync(back, this.leaderFile);
    } catch {
      // (a newer lead is there: it stays; or the note couldn't be written: the lead as it was, unless one came)
      try {
        if (!fs.existsSync(this.leaderFile)) fs.linkSync(aside, this.leaderFile);
      } catch {
        // (a newer one came just now)
      }
    } finally {
      for (const file of [aside, written]) if (file) dropAside(file);
    }
  }

  // The app's session notes it's there (written aside and renamed over, as the lead): now, or across the connection
  // when the app last answered, and nothing while it doesn't
  private notePresent(): void {
    if (this.disposed) return;
    const answers = this.host.answers;
    if (answers && !answers.answering) return;
    try {
      fs.mkdirSync(path.dirname(this.presentFile), { recursive: true, mode: 0o700 });
      writeOver(this.presentFile, JSON.stringify({ pid: process.pid, session: this.session, at: answers?.lastHeard ?? Date.now() }));
    } catch {
      // (without it VS Code's windows notify too)
    }
  }

  // The app's session closed: its note goes, if it's still its own
  private noteGone(): void {
    try {
      const { pid, session } = readNote(this.presentFile);
      if (pid === process.pid && session === this.session) fs.rmSync(this.presentFile, { force: true });
    } catch {
      // (none, or not its own)
    }
  }

  // Whether the app's session is there: its note fresh, its process alive (in this one: its session still open)
  private appPresent(): boolean {
    return this.appAt() !== null;
  }

  // Where the app's session is, when it's there: in this process or another
  private appAt(): "here" | "elsewhere" | null {
    try {
      const { pid, session, at } = readNote(this.presentFile);
      if (typeof pid !== "number" || typeof at !== "number" || Math.abs(Date.now() - at) > PRESENT_MS) return null;
      if (pid === process.pid) return sessionsHere.has(session) ? "here" : null;
      return pidAlive(pid) ? "elsewhere" : null;
    } catch {
      return null;
    }
  }

  // Whether this window tells of other agents' chats it didn't lead for: its own host's (ownAgents), which no other
  // window lists; or the core's (its host shared by the core's windows) while a window of another process leads, which
  // doesn't list them (VS Code's on its own core): one window of the core tells them then, the app's where it's
  // there, else the one focused last. (The lead here: the leading window tells them, with Claude's)
  private tellsAgents(): boolean {
    if (this.ownAgents) return true;
    if (!this.agents || !this.leadElsewhere()) return false;
    const shared = [...notifiersHere].filter((n) => !n.disposed && n.agents && !n.ownAgents && n.leaderFile === this.leaderFile);
    const apps = shared.filter((n) => n.isApp);
    const teller = (apps.length ? apps : shared).reduce<Notifier | undefined>((t, n) => (!t || n.focusTurn > t.focusTurn ? n : t), undefined);
    return teller === this;
  }

  // Whether the window that tells of Claude's chats is one of another process: the lead file names a live one, or a
  // VS Code window here that nobody looks at while the app is there in another process (which takes the lead from it).
  // None, or a dead one's: a window here claims it as it asks
  private leadElsewhere(): boolean {
    try {
      const lead: Lead = readNote(this.leaderFile);
      if (lead.pid === process.pid) return lead.client !== "app" && lead.focused === false && this.appAt() === "elsewhere";
      return typeof lead.pid === "number" && pidAlive(lead.pid);
    } catch {
      return false;
    }
  }

  // holdDone: you're away; finished (and stopped) chats wait for the digest (away.ts): Claude's, and another agent's
  // where this window leads (it lists them: its digest has them, Dashboard.react). Elsewhere another agent's are told
  // at once: the window that leads may not list them (a window's own agents; the core's, with VS Code's window on its
  // own core leading). The leading window tells of Claude's chats; another agent's, the window that lists them
  // (tellsAgents), else the leader
  handle(changes: Changes, opts: { holdDone?: boolean } = {}): void {
    const agent = (n: Notice) => n.session.entrypoint === "acp";
    let leading: boolean | undefined;
    const leadsNow = () => (leading ??= this.isLeader()); // (asked once, only where something may be told, as before)
    const held = opts.holdDone ? changes.notices.filter((n) => (agent(n) && !leadsNow()) || n.kind === "waiting" || n.kind === "overlap") : changes.notices;
    if (!held.length) return;
    const leads = leadsNow();
    const notices = leads ? held : held.some(agent) && this.tellsAgents() ? held.filter(agent) : [];
    if (!notices.length) return;
    for (const n of notices) {
      const text = noLinks(`${n.title} — ${n.body}`);
      const level = n.kind === "done" || n.kind === "reset" ? "info" : "warning";
      const chat = chatRef(n.session, n.host);
      // (the chat's title, given apart too: the app's desktop notification shows it as its title)
      const show = this.noticeShower(n, chat, level, noLinks(n.title));
      const p = n.kind === "waiting" ? n.session.permission : null;
      if (p?.answer === "acp") {
        const { agentAsk } = require("./agents/acp/askNotice") as typeof import("./agents/acp/askNotice");
        agentAsk({
          agents: () => this.agents?.(), openChat: (c) => this.openChat(c), told: (c, answer) => this.told(c, answer),
          ownWords: (session, q) => this.ownWords(session, q), pickAnswers: (session, qs, form) => this.pickAnswers(session, qs, form),
          noWithNote: (c, session, ask, option) => this.noWithNote(c, session, ask, option),
        }, text, show, chat, n.session, p);
        continue;
      }
      const asks = !!p && (p.answer === "hook" || p.answer === "keys") && !!this.panes;
      // its buttons answer the prompt this notification shows, never one the chat asks after it
      const shown = shownAsk(p);
      if (asks && questionsOf(p).length) {
        this.askQuestions(text, show, chat, n.session, shown);
        continue;
      }
      // a plan: approve it (accepting edits or not; only one the notification shows whole), or plan on with a note
      if (asks && p!.plan) {
        const cut = !offersYes(p!);
        const buttons = cut ? ["Open", "Keep Planning…"] : ["Approve, Accept Edits", "Approve", "Keep Planning…", "Open"];
        void show(text, ...buttons).then(async (choice) => {
          const panes = this.panes;
          if (!panes) return;
          if (choice === "Approve, Accept Edits") this.told(chat, await panes.answer(chat, "approve-edits", shown));
          else if (choice === "Approve") this.told(chat, await panes.answer(chat, "approve", shown));
          else if (choice === "Keep Planning…") {
            const note = await this.host.input({ title: `Keep Planning: ${n.session.name}`, prompt: "What should change in the plan? (optional)", ignoreFocusOut: true });
            if (note !== undefined) this.told(chat, await panes.answer(chat, "keep", shown, note.trim()));
          } else if (choice === "Open") cut ? panes.open(chat, "chat") : this.openChat(chat);
        });
        continue;
      }
      // a permission prompt: answer it here, in Claude's own order (Yes, Yes
      // and don't ask again, No); a chat that waits or finished: reply here
      // (two chats on the same files, a limit that reset: Open only)
      // (what it can't show whole: Open, its tab with all of it, and Deny; Always Allow only with all it lets through)
      const cut = asks && !offersYes(p!);
      const lasting = asks && !!p!.always && offersYes(p!, p!.always);
      // (Always Allow says what it does when that changes the chat's mode: Allow All Edits)
      const alwaysButton = (asks && p!.alwaysLabel) || "Always Allow";
      const buttons = cut ? ["Open", "Deny"]
        : asks ? ["Allow Once", ...(lasting ? [alwaysButton] : []), "Deny", "Deny with a Note…", "Open"]
        // (another agent's chat too: Talpy Chat sends it through the agents' host)
        : this.panes && (n.kind === "done" || (n.kind === "waiting" && !p)) ? [REPLY_ACTION, "Open"] : ["Open"];
      const items = buttons.map((title) => ({ title, ...(title === "Open" ? { open: true as const } : {}), ...(title === REPLY_ACTION ? { reply: true as const } : {}) }));
      // (what Always Allow lets through from now on, next to the button)
      // (with keys, an edit's alone: all edits, in this chat, talpy_den.KEYS_ALWAYS)
      const always = lasting ? ` · ${alwaysButton}: ${showUnseen(p!.always)}` : "";
      void show(noLinks(text + always), ...items).then(async (item) => {
        const panes = this.panes;
        const choice = item?.title;
        if (choice === "Open") {
          if (panes && (cut || this.settings.clickOpensPane())) panes.open(chat, "chat");
          else this.open(chat);
        } else if (panes && (choice === "Allow Once" || choice === alwaysButton || choice === "Deny")) {
          this.told(chat, await panes.answer(chat, choice === "Allow Once" ? "allow" : choice === alwaysButton ? "always" : "deny", shown));
        } else if (panes && choice === "Deny with a Note…") {
          const note = await this.host.input({ title: `Deny ${n.session.name}`, prompt: `What should ${whoOf(n.session)} do instead? (optional)`, ignoreFocusOut: true });
          if (note !== undefined) this.told(chat, await panes.answer(chat, "deny", shown, note.trim()));
        } else if (panes && item?.reply) {
          const reply = await this.host.input({ title: `Reply to ${n.session.name}`, prompt: "Sent the way the chat takes it", ignoreFocusOut: true });
          if (reply?.trim()) this.notSent(chat, reply, await panes.reply(chat, reply));
        }
      });
    }
    // (away, Claude's finished chats held: no sound for them; another agent's told at once, its sound)
    const sound = !leads ? soundOf(notices) : !opts.holdDone || changes.sound === "waiting" ? changes.sound : soundOf(notices.filter(agent));
    if (sound && this.settings.notifySound()) {
      const file =
        sound === "waiting" ? this.settings.soundWaiting() : sound === "failed" ? this.settings.soundFailed() : this.settings.soundDone();
      if (file) void gnomeSoundTheme(this.host.environment.variables).then((theme) => this.backend.sound(file, this.settings.soundVolume(), theme));
    }
  }

  // Claude's questions: one with one answer has a button per option, then
  // Other… (your own words); else Answer… goes through them one by one
  // (the host's pickers); Open shows the chat
  private askQuestions(text: string, show: Shower, chat: ChatRef, s: Session, shown: AskShown | null): void {
    const choices = oneChoice(s.permission);
    const items: { title: string; open?: true; run: () => Promise<Answers | null | "open"> }[] = [
      ...choices.map((o) => ({ title: showUnseen(o.label), run: async () => ({ [questionsOf(s.permission)[0].question]: [o.label] }) })),
      choices.length
        ? { title: "Other…", run: () => this.ownWords(s, questionsOf(s.permission)[0]) }
        : { title: "Answer…", run: () => this.pickAnswers(s, questionsOf(s.permission)) },
      { title: "Open", open: true as const, run: async () => "open" as const },
    ];
    void show(text, ...items).then(async (item) => {
      const panes = this.panes;
      const answer = item ? await item.run() : null;
      if (!panes || !answer) return;
      if (answer === "open") {
        if (this.settings.clickOpensPane()) panes.open(chat, "chat");
        else this.open(chat);
      } else this.told(chat, await panes.answer(chat, "answer", shown, "", answer));
    });
  }

  // An answer from a notification that didn't go through (the chat asks
  // something else now, or the helper failed), or may have (maybe, in its own
  // words): said, with the chat to open
  private told(chat: ChatRef, answer: { ok: boolean; message: string; maybe?: boolean }): void {
    if (answer.ok) return;
    void this.host.message("warning", noLinks(`Talpy Den: ${answer.maybe ? chat.name : `couldn't answer ${chat.name}`}: ${answer.message}`), { open: 0 }, "Open").then((choice) => {
      if (choice !== "Open") return;
      if (this.panes && this.settings.clickOpensPane()) this.panes.open(chat, "chat");
      else this.open(chat);
    });
  }

  // A reply from a notification that wasn't sent: said, and Open shows the
  // chat's tab with it as the unsent reply (the box it was typed in is gone)
  private notSent(chat: ChatRef, text: string, answer: { ok: boolean; message: string; maybe?: boolean }): void {
    if (answer.ok) return;
    const what = answer.maybe ? `your message to ${chat.name} may not have gone` : `couldn't send your message to ${chat.name}`;
    void this.host.message("warning", noLinks(`Talpy Den: ${what}: ${answer.message}`), { open: 0 }, "Open").then((choice) => {
      if (choice === "Open") this.panes?.draft(chat, text, ...(answer.maybe ? [answer.message] : []));
    });
  }

  // Another agent's No from its notification (Reject…): your note asked for (optional; the box closed: nothing
  // answered), then its choice, and the note as your next message, as its chat's Reject… sends them (no Talpy Chat
  // here: the choice through the agents' host alone)
  private async noWithNote(chat: ChatRef, s: Session, p: PermissionAsk, option: { id: string; label: string }): Promise<void> {
    const note = await this.host.input({ title: `${option.label} ${s.name}`, prompt: `What should ${whoOf(s)} do instead? (optional)`, ignoreFocusOut: true });
    if (note === undefined) return;
    const answers = { [ACP_OPTION]: [option.id] };
    if (this.panes) return this.told(chat, await this.panes.answer(chat, "pick", shownAsk(p), note.trim(), answers));
    const host = this.agents?.();
    this.told(chat, host && p.request ? host.answer(p.request, option.id, undefined, chat) : { ok: false, message: "This chat isn't open anymore." });
  }

  // A question answered in your own words (null: you closed the box); an agent's form's: its default in the box
  private async ownWords(s: Session, q: Question): Promise<Answers | null> {
    const text = await this.host.input({ title: `${s.name}: ${q.header || q.question}`, prompt: q.header ? q.question : q.description ?? "", ignoreFocusOut: true,
                                         ...(q.preset ? { value: q.preset } : {}) });
    return text?.trim() ? answersFrom([[q.question, [text.trim()]]]) : null;
  }

  // Each question in a picker of its options (several to tick for a
  // multiSelect one), with "Other…" for your own words; null if you stop.
  // form: an agent's form's, Other… only where it takes words of your own,
  // and one of words alone in a box
  // (each its own: a question asked as "__proto__" or "constructor" too, answersFrom and ownAnswer)
  private async pickAnswers(s: Session, questions: Question[], form = false): Promise<Answers | null> {
    const answers: [string, string[]][] = [];
    for (const [i, q] of questions.entries()) {
      if (form && !q.options.length) {
        const own = await this.ownWords(s, q);
        if (!own) return null;
        answers.push([q.question, ownAnswer(own, q.question) ?? []]);
        continue;
      }
      const items: (PickItem & { own?: boolean; value?: string })[] = [
        ...q.options.map((o) => ({ label: asWords(o.label), detail: o.description ? asWords(o.description) : undefined, value: o.label })),
        ...(!form || q.other ? [{ label: "Other…", description: "answer in your own words", own: true }] : []),
      ];
      const title = `${s.name}: ${q.header || q.question}${questions.length > 1 ? ` (${i + 1}/${questions.length})` : ""}`;
      const opts = { title, placeHolder: q.header ? q.question : q.description ?? "", ignoreFocusOut: true, matchOnDetail: true };
      const picked = q.multiSelect
        ? await this.host.pickMany(items, opts)
        : await this.host.pick(items, opts).then((one) => (one ? [one] : undefined));
      if (!picked?.length) return null;
      const values = picked.filter((it) => !it.own).map((it) => it.value ?? it.label);
      if (picked.some((it) => it.own)) {
        const own = await this.ownWords(s, q);
        if (!own) return null;
        values.push(...(ownAnswer(own, q.question) ?? []));
      }
      answers.push([q.question, values]);
    }
    return answersFrom(answers);
  }

  // The host's message at a level, as a function of the text and its buttons; title: what the text starts with that
  // names the chat (MessageOptions.title)
  private shower(level: MessageLevel, title?: string): Shower {
    return (text, ...actions) => this.host.message(level, text, title === undefined ? undefined : { title }, ...actions);
  }
  private settled(show: Shower, kind: NoticeKind): Shower {
    if (kind !== "waiting") return show;
    return (text, ...actions) => this.clicks.of(() => show(text, ...actions), (a) => a !== undefined && !opens(a), undefined);
  }

  // A chat's notification (of key, the digest's too), as a function of the text and its buttons: where the host has
  // notice (the app's), through it: one per key, Talpy in the kind's pose (with Show pet on and the picture there), and
  // KDE's reply field where the buttons have Reply… (what's typed goes to the chat at once, as Reply…'s box's text
  // does); a waiting one is noted, so settle withdraws it once its chat no longer waits. Else the host's message, as
  // ever (VS Code's toasts)
  private noticeShower(n: { key: string; kind: NoticeKind; session: Session | null }, chat: ChatRef | null, level: MessageLevel, title?: string): Shower {
    if (!this.host.notice) return this.settled(this.shower(level, title), n.kind);
    return this.settled(async (text, ...actions) => {
      const titles = actions.map((a) => (typeof a === "string" ? a : a.title));
      const open = actions.findIndex(opens);
      const instead = actions.findIndex((a) => typeof a !== "string" && a.reply === true);
      const replies = !!chat && !!n.session && instead >= 0;
      const shown = { ask: shownAsk(n.session?.permission) }; // (this notification, as the latest of its key)
      if (n.kind === "waiting") this.waitingShown.set(n.key, shown);
      else this.waitingShown.delete(n.key);
      const answer = await this.host.notice!({
        key: n.key, kind: n.kind, level, title: title ?? "", text, actions: titles, icon: this.poseIcon(n.kind, n.session),
        ...(open >= 0 ? { open } : {}),
        ...(replies ? { reply: { placeholder: `Reply to ${n.session!.name}…`, submit: "Send", instead } } : {}),
      });
      if (this.waitingShown.get(n.key) === shown) this.waitingShown.delete(n.key);
      if (answer && "reply" in answer) {
        if (replies) void this.replied(chat!, answer.reply);
        return undefined;
      }
      return answer && "action" in answer ? actions[answer.action] : undefined;
    }, n.kind);
  }

  // What was typed in a notification's reply field: sent to the chat once, as Reply…'s box's text is (one that wasn't
  // sent is said, Open showing it as the chat's unsent reply)
  private async replied(chat: ChatRef, text: string): Promise<void> {
    const panes = this.panes;
    if (panes && text.trim()) this.notSent(chat, text, await panes.reply(chat, text));
  }

  // The picture of Talpy in the pose for kind, beside the core's code as its build puts it (pets/notify-<pose>.svg,
  // each looked for once): null with Show pet off, or none there (the app's icon then)
  private poseIcon(kind: NoticeKind, s: Session | null): string | null {
    if (!this.settings.showPet()) return null;
    const pose = poseOf(kind, s);
    let file = this.poses.get(pose);
    if (file === undefined) {
      const there = path.join(this.backend.codeDir, "..", "pets", `notify-${pose}.svg`);
      file = fs.existsSync(there) ? there : null;
      this.poses.set(pose, file);
    }
    return file;
  }

  // The chats that wait now (waiting: every source's rows in the waiting state, by key as their notices are, with what
  // each asks; asked only while a waiting notification of the host's notice may be open): one whose chat no longer waits
  // is withdrawn (answered in the chat or the app, put to work, or gone), as the widget closes it, and so is one whose
  // chat asks something else by now, which this window needn't tell of. Nothing without withdraw
  settle(waiting: () => ReadonlyMap<string, PermissionAsk | null | undefined>): void {
    if (!this.waitingShown.size || !this.host.withdraw) return;
    const now = waiting();
    for (const [key, { ask }] of [...this.waitingShown]) {
      const asks = now.get(key);
      if (now.has(key) && !(ask && asks && !sameAsk(ask, asks))) continue;
      this.waitingShown.delete(key);
      this.host.withdraw(key);
    }
  }

  // A notification's Open: the chat's tab when clicks open it (as a row's
  // click does), else the chat itself
  private openChat(chat: ChatRef): void {
    if (this.panes && this.settings.clickOpensPane()) this.panes.open(chat, "chat");
    else this.open(chat);
  }

  // What happened while you were away, in one notification (the app's after APP_DIGEST_WAIT_MS, if it leads then)
  digest(d: Omit<Digest, "without">, showView: () => void): void {
    if (this.isApp) {
      clearTimeout(this.digestTimer);
      this.digestTimer = setTimeout(() => {
        this.digestTimer = undefined;
        this.showDigest(d, showView);
      }, APP_DIGEST_WAIT_MS);
      this.digestTimer.unref?.();
      return;
    }
    this.showDigest(d, showView);
  }

  // The digest names no chat you haven't been at by now: its notification is taken back, shown or still waiting to be
  // (VS Code can't take back its own: it hides by itself)
  digestGone(): void {
    clearTimeout(this.digestTimer);
    this.digestTimer = undefined;
    this.host.withdraw?.(DIGEST_KEY);
  }

  private showDigest(d: Omit<Digest, "without">, showView: () => void): void {
    if (!this.isLeader()) return;
    const action = d.first ? `Open ${d.first.session.name}` : "Show Chats";
    const show = this.noticeShower({ key: DIGEST_KEY, kind: "digest", session: d.first?.session ?? null }, null, "info");
    void show(noLinks(d.message), action).then((choice) => {
      if (choice !== action) return;
      if (d.first) this.openChat(chatRef(d.first.session, d.first.host));
      else showView();
    });
  }
}
