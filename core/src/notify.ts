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

import { randomUUID } from "node:crypto";
import * as fs from "node:fs";
import * as path from "node:path";
import { isAcp } from "./agents";
import type { AcpHost } from "./agents/acp/host";
import type { Backend } from "./agents/claudeCode/backend";
import type { Disposable } from "./events";
import { type HostServices, type MessageLevel, type NoticeKind, type NoticePose, type PickItem, REPLY_ACTION } from "./host";
import type { ChatPanesPort } from "./ports";
import { cacheDir, type Settings, settingsOf } from "./settings";
import { gnomeSoundTheme } from "./platform/linux/desktop";
import type { Digest } from "./away";
import { agentNameOf, shortLine } from "./shared/model";
import { oneChoice, questionsOf, shownAsk } from "./shared/pane";
import { answersFrom, ownAnswer, type Answers, type AskShown, type ChatRef, type PermissionAsk, type Question, type Session } from "./shared/types";
import { askHead, type Changes, type Notice, type SoundKind } from "./transitions";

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
type Shower = <A extends string | { title: string; open?: true }>(text: string, ...actions: A[]) => Promise<A | undefined>;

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

// What a lead's or the app's note's write leaves aside till its rename (claim, release, noteUnfocused, notePresent):
// <file>.<pid>.<uuid>. Those of a process that ended (between the write and the rename) are swept, once a process for
// each cache folder, as a notifier starts
const ASIDE = /^(?:vscode|app)-notify\.json\.(\d+)\.[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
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
  // The chats whose waiting notification (host.notice's) may still be open, by key: each one's latest (settle)
  private readonly waitingShown = new Map<string, object>();
  private readonly poses = new Map<NoticePose, string | null>(); // (each pose's picture, once looked for: none, null)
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
    const aside = `${this.leaderFile}.${process.pid}.${randomUUID()}`;
    try {
      fs.renameSync(this.leaderFile, aside);
    } catch {
      return; // (gone meanwhile)
    }
    try {
      const { pid, session } = JSON.parse(fs.readFileSync(aside, "utf8"));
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
      const lead: Lead = JSON.parse(fs.readFileSync(this.leaderFile, "utf8"));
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
    const written = `${this.leaderFile}.${process.pid}.${randomUUID()}`;
    try {
      fs.mkdirSync(path.dirname(this.leaderFile), { recursive: true, mode: 0o700 });
      const lead = { pid: process.pid, session: this.session, at: Date.now(), client: this.host.environment.client, focused: this.host.focus.focused };
      fs.writeFileSync(written, JSON.stringify(lead), { mode: 0o600 });
      fs.renameSync(written, this.leaderFile);
    } catch {
      // without the file every window notifies; still better than none
      try {
        fs.rmSync(written, { force: true });
      } catch {
        // (nothing more to do)
      }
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
      const lead: Lead = JSON.parse(fs.readFileSync(this.leaderFile, "utf8"));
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
    const aside = `${this.leaderFile}.${process.pid}.${randomUUID()}`;
    try {
      fs.renameSync(this.leaderFile, aside);
    } catch {
      return; // (gone meanwhile)
    }
    let written: string | undefined;
    try {
      const lead: Lead = JSON.parse(fs.readFileSync(aside, "utf8"));
      let back = aside;
      if (lead && typeof lead === "object" && lead.pid === process.pid && lead.session === this.session && lead.focused !== false) {
        written = `${this.leaderFile}.${process.pid}.${randomUUID()}`;
        fs.writeFileSync(written, JSON.stringify({ ...lead, client: this.host.environment.client, focused: false }), { mode: 0o600 });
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
      for (const file of [aside, written]) {
        try {
          if (file) fs.rmSync(file, { force: true });
        } catch {
          // (nothing more to do)
        }
      }
    }
  }

  // The app's session notes it's there (written aside and renamed over, as the lead): now, or across the connection
  // when the app last answered, and nothing while it doesn't
  private notePresent(): void {
    if (this.disposed) return;
    const answers = this.host.answers;
    if (answers && !answers.answering) return;
    const written = `${this.presentFile}.${process.pid}.${randomUUID()}`;
    try {
      fs.mkdirSync(path.dirname(this.presentFile), { recursive: true, mode: 0o700 });
      fs.writeFileSync(written, JSON.stringify({ pid: process.pid, session: this.session, at: answers?.lastHeard ?? Date.now() }), { mode: 0o600 });
      fs.renameSync(written, this.presentFile);
    } catch {
      try {
        fs.rmSync(written, { force: true });
      } catch {
        // (nothing more to do)
      }
    }
  }

  // The app's session closed: its note goes, if it's still its own
  private noteGone(): void {
    try {
      const { pid, session } = JSON.parse(fs.readFileSync(this.presentFile, "utf8"));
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
      const { pid, session, at } = JSON.parse(fs.readFileSync(this.presentFile, "utf8"));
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
      const lead: Lead = JSON.parse(fs.readFileSync(this.leaderFile, "utf8"));
      if (lead.pid === process.pid) return lead.client !== "app" && lead.focused === false && this.appAt() === "elsewhere";
      return typeof lead.pid === "number" && pidAlive(lead.pid);
    } catch {
      return false;
    }
  }

  // holdDone: you're away; Claude's finished (and stopped) chats wait for the digest (away.ts). Another agent's chats
  // are told at once, never held: the away digest shows as a notification from the window that leads as you come back,
  // which may not list them (a window's own agents; the core's, with VS Code's window on its own core leading). The
  // leading window tells of Claude's chats; another agent's, the window that lists them (tellsAgents), else the leader
  handle(changes: Changes, opts: { holdDone?: boolean } = {}): void {
    const agent = (n: Notice) => n.session.entrypoint === "acp";
    const held = opts.holdDone ? changes.notices.filter((n) => agent(n) || n.kind === "waiting" || n.kind === "overlap") : changes.notices;
    if (!held.length) return;
    const leads = this.isLeader();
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
        this.agentAsk(text, show, chat, n.session, p);
        continue;
      }
      const asks = !!p && (p.answer === "hook" || p.answer === "keys") && !!this.panes;
      // its buttons answer the prompt this notification shows, never one the chat asks after it
      const shown = shownAsk(p);
      if (asks && questionsOf(p).length) {
        this.askQuestions(text, show, chat, n.session, shown);
        continue;
      }
      // a plan: approve it (accepting edits or not), or plan on with a note
      if (asks && p!.plan) {
        const planText = `${n.session.name} has a plan ready${p!.plan.title ? `: ${p!.plan.title}` : ""}`;
        void this.noticeShower(n, chat, level)(noLinks(planText), "Approve, accept edits", "Approve", "Keep planning…", "Open").then(async (choice) => {
          const panes = this.panes;
          if (!panes) return;
          if (choice === "Approve, accept edits") this.told(chat, await panes.answer(chat, "approve-edits", shown));
          else if (choice === "Approve") this.told(chat, await panes.answer(chat, "approve", shown));
          else if (choice === "Keep planning…") {
            const note = await this.host.input({ title: `Keep planning: ${n.session.name}`, prompt: "What should change in the plan? (optional)", ignoreFocusOut: true });
            if (note !== undefined) this.told(chat, await panes.answer(chat, "keep", shown, note.trim()));
          } else if (choice === "Open") this.openChat(chat);
        });
        continue;
      }
      // a permission prompt: answer it here, in Claude's own order (Yes, Yes
      // and don't ask again, No); a chat that waits or finished: reply here
      // (two chats on the same files, a limit that reset: Open only)
      // (a command it can't show whole: Open, its tab with all of it, Allow once and Deny; askHead)
      const cut = asks && askHead(p!).cut;
      // (Always allow says what it does when that changes the chat's mode: Allow all edits)
      const alwaysButton = (asks && p!.alwaysLabel) || "Always allow";
      const buttons = cut ? ["Open", "Allow once", "Deny"]
        : asks ? ["Allow once", ...(p!.always ? [alwaysButton] : []), "Deny", "Deny with a note…", "Open"]
        // (another agent's chat too: Talpy Chat sends it through the agents' host)
        : this.panes && (n.kind === "done" || (n.kind === "waiting" && !p)) ? [REPLY_ACTION, "Open"] : ["Open"];
      // (what Always allow lets through from now on, next to the button)
      // (with keys, an edit's alone: all edits, in this chat, talpy_den.KEYS_ALWAYS)
      const always = asks && !cut && p!.always ? ` · ${alwaysButton}: ${p!.always}` : "";
      void show(noLinks(text + always), ...buttons).then(async (choice) => {
        const panes = this.panes;
        if (choice === "Open") {
          if (panes && (cut || this.settings.clickOpensPane())) panes.open(chat, "chat");
          else this.open(chat);
        } else if (panes && (choice === "Allow once" || choice === alwaysButton || choice === "Deny")) {
          this.told(chat, await panes.answer(chat, choice === "Allow once" ? "allow" : choice === alwaysButton ? "always" : "deny", shown));
        } else if (panes && choice === "Deny with a note…") {
          const note = await this.host.input({ title: `Deny ${n.session.name}`, prompt: `What should ${whoOf(n.session)} do instead? (optional)`, ignoreFocusOut: true });
          if (note !== undefined) this.told(chat, await panes.answer(chat, "deny", shown, note.trim()));
        } else if (panes && choice === REPLY_ACTION) {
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
      ...choices.map((o) => ({ title: o.label, run: async () => ({ [questionsOf(s.permission)[0].question]: [o.label] }) })),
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

  // Another coding agent's ask (answer "acp"): its own choices as buttons, by its names for them: its first to allow it
  // once, its first to deny it once and its first to always allow it (none for a command the notification can't show
  // whole: askHead), then Open; a form's questions as agentQuestions asks them. A click answers that ask (by its id)
  // through the agents' host; one answered meanwhile (in its chat, another window) is said to be
  private agentAsk(text: string, show: Shower, chat: ChatRef, s: Session, p: PermissionAsk): void {
    if (questionsOf(p).length) return this.agentQuestions(text, show, chat, s, p);
    const first = (kind: string) => p.options?.find((o) => o.kind === kind);
    const choices = [first("allow_once"), first("reject_once"), askHead(p).cut ? undefined : first("allow_always")]
      .filter((o) => o !== undefined);
    const items: { title: string; option: string | null; open?: true }[] = [...choices.map((o) => ({ title: o.label, option: o.id })), { title: "Open", option: null, open: true }];
    void show(text, ...items).then((item) => {
      if (!item) return;
      if (item.option === null) this.openChat(chat);
      else this.told(chat, this.answerAgent(p, item.option));
    });
  }

  // An agent's form: one question with a few choices, a button for each (Other… only where it takes words of your own);
  // one of words alone, Answer…: a box, its default in it; else Answer… asks them one after the other. Its answers go
  // to the agents' host, accepted; Open shows the chat
  private agentQuestions(text: string, show: Shower, chat: ChatRef, s: Session, p: PermissionAsk): void {
    const questions = questionsOf(p);
    const one = questions.length === 1 && !questions[0].multiSelect && questions[0].options.length <= 4 ? questions[0] : null;
    const items: { title: string; open?: true; run: () => Promise<Answers | null | "open"> }[] = [
      // (a button's words on one line and short, the agent's own label its answer)
      ...(one ? one.options.map((o, i) => ({ title: shortLine(o.label, 40) || `Choice ${i + 1}`, run: async () => ({ [one.question]: [o.label] }) })) : []),
      ...(one?.other ? [{ title: one.options.length ? "Other…" : "Answer…", run: () => this.ownWords(s, one) }] : []),
      ...(one ? [] : [{ title: "Answer…", run: () => this.pickAnswers(s, questions, true) }]),
      { title: "Open", open: true as const, run: async () => "open" as const },
    ];
    void show(text, ...items).then(async (item) => {
      const answer = item ? await item.run() : null;
      if (answer === "open") this.openChat(chat);
      else if (answer) this.told(chat, this.answerAgent(p, "accept", answer));
    });
  }

  // An agent's ask answered through the agents' host (by its id: p.request); none there: the chat isn't open any more
  private answerAgent(p: PermissionAsk, option: string, answers?: Answers): { ok: boolean; message: string } {
    const host = this.agents?.();
    if (!host || !p.request) return { ok: false, message: "This chat isn't open any more." };
    return host.answer(p.request, option, answers);
  }

  // An answer from a notification that didn't go through (the chat asks
  // something else now, or the helper failed): said, with the chat to open
  private told(chat: ChatRef, answer: { ok: boolean; message: string }): void {
    if (answer.ok) return;
    void this.host.message("warning", noLinks(`Talpy Den: couldn't answer ${chat.name}: ${answer.message}`), { open: 0 }, "Open").then((choice) => {
      if (choice !== "Open") return;
      if (this.panes && this.settings.clickOpensPane()) this.panes.open(chat, "chat");
      else this.open(chat);
    });
  }

  // A reply from a notification that wasn't sent: said, and Open shows the
  // chat's tab with it as the unsent reply (the box it was typed in is gone)
  private notSent(chat: ChatRef, text: string, answer: { ok: boolean; message: string }): void {
    if (answer.ok) return;
    void this.host.message("warning", noLinks(`Talpy Den: couldn't send your message to ${chat.name}: ${answer.message}`), { open: 0 }, "Open").then((choice) => {
      if (choice === "Open") this.panes?.draft(chat, text);
    });
  }

  // A question answered in your own words (null: you closed the box); an agent's form's: its default in the box
  private async ownWords(s: Session, q: Question): Promise<Answers | null> {
    const text = await this.host.input({ title: `${s.name}: ${q.header || "your answer"}`, prompt: q.question, ignoreFocusOut: true,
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
      const items: (PickItem & { own?: boolean })[] = [
        ...q.options.map((o) => ({ label: o.label, detail: o.description || undefined })),
        ...(!form || q.other ? [{ label: "Other…", description: "answer in your own words", own: true }] : []),
      ];
      const title = `${s.name}: ${q.header || "question"}${questions.length > 1 ? ` (${i + 1}/${questions.length})` : ""}`;
      const opts = { title, placeHolder: q.question, ignoreFocusOut: true, matchOnDetail: true };
      const picked = q.multiSelect
        ? await this.host.pickMany(items, opts)
        : await this.host.pick(items, opts).then((one) => (one ? [one] : undefined));
      if (!picked?.length) return null;
      const values = picked.filter((it) => !it.own).map((it) => it.label);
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

  // A chat's notification (of key, the digest's too), as a function of the text and its buttons: where the host has
  // notice (the app's), through it: one per key, Talpy in the kind's pose (with Show pet on and the picture there), and
  // KDE's reply field where the buttons have Reply… (what's typed goes to the chat at once, as Reply…'s box's text
  // does); a waiting one is noted, so settle withdraws it once its chat no longer waits. Else the host's message, as
  // ever (VS Code's toasts)
  private noticeShower(n: { key: string; kind: NoticeKind; session: Session | null }, chat: ChatRef | null, level: MessageLevel, title?: string): Shower {
    if (!this.host.notice) return this.shower(level, title);
    return async (text, ...actions) => {
      const titles = actions.map((a) => (typeof a === "string" ? a : a.title));
      const open = actions.findIndex((a) => (typeof a === "string" ? a === "Open" : a.open === true));
      const replies = !!chat && !!n.session && titles.includes(REPLY_ACTION);
      const shown = {}; // (this notification, as the latest of its key)
      if (n.kind === "waiting") this.waitingShown.set(n.key, shown);
      else this.waitingShown.delete(n.key);
      const answer = await this.host.notice!({
        key: n.key, kind: n.kind, level, title: title ?? "", text, actions: titles, icon: this.poseIcon(n.kind, n.session),
        ...(open >= 0 ? { open } : {}),
        ...(replies ? { reply: { placeholder: `Reply to ${n.session!.name}…`, submit: "Send" } } : {}),
        ...(n.session?.entrypoint === "acp" ? { agent: true as const } : {}),
      });
      if (this.waitingShown.get(n.key) === shown) this.waitingShown.delete(n.key);
      if (answer && "reply" in answer) {
        if (replies) void this.replied(chat!, answer.reply);
        return undefined;
      }
      return answer && "action" in answer ? actions[answer.action] : undefined;
    };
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

  // The chats that wait now (waiting: every source's rows in the waiting state, by key as their notices are; asked
  // only while a waiting notification of the host's notice may be open): one whose chat no longer waits is withdrawn
  // (answered in the chat or the app, put to work, or gone), as the widget closes it. Nothing without withdraw
  settle(waiting: () => ReadonlySet<string>): void {
    if (!this.waitingShown.size || !this.host.withdraw) return;
    const now = waiting();
    for (const key of [...this.waitingShown.keys()]) {
      if (now.has(key)) continue;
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
  digest(d: Digest, showView: () => void): void {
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

  private showDigest(d: Digest, showView: () => void): void {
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
