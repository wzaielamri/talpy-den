// Notifications and sounds. Every VS Code window runs its own copy of the
// extension and sees the same changes, so only one of them speaks up: the
// window focused last (it notes itself in a small file in the cache folder:
// its process and its session, as one core process can serve several windows).
// The app's session shares that lead (Ruling R3-P2): the file also says which
// kind of window leads and whether it is focused now, and the app takes the
// lead from a VS Code window that isn't, whose toast nobody would see (the
// app's notification goes to the desktop when none of its windows has the
// focus: AppHost.message).

import { randomUUID } from "node:crypto";
import * as fs from "node:fs";
import * as path from "node:path";
import type { Backend } from "./agents/claudeCode/backend";
import type { Disposable } from "./events";
import type { HostServices, PickItem } from "./host";
import type { ChatPanesPort } from "./ports";
import { cacheDir, type Settings, settingsOf } from "./settings";
import { gnomeSoundTheme } from "./platform/linux/desktop";
import type { Digest } from "./away";
import { oneChoice, questionsOf, shownAsk } from "./shared/pane";
import type { Answers, AskShown, ChatRef, Question, Session } from "./shared/types";
import { askHead, type Changes } from "./transitions";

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

type Shower = <A extends string | { title: string }>(text: string, ...actions: A[]) => Promise<A | undefined>;

// The windows of this process that have a notifier, by session (HostServices.environment.sessionId): how many
// of each (two hosts can share an id), each counted from its notifier's start until it's disposed
const sessionsHere = new Map<string, number>();

// The lead file (vscode-notify.json): the window that leads, by its process and session; client and focused (from
// release 3): which kind of window it is, and whether it has the focus now (it keeps the lead when it loses it). A
// file of release 1 names the process alone ({pid}); one of release 2 has no client or focused (a VS Code window's)
interface Lead { pid?: unknown; session?: unknown; client?: unknown; focused?: unknown; at?: unknown }

// A window that lost the focus notes it this long after (unless it has it again by then): the window the focus went
// to has claimed the lead by then, and the note, which only a lead that's still this window's gets, never writes
// over that claim (the windows of other processes hear the focus change at the same moment)
const UNFOCUSED_NOTE_MS = 200;

export class Notifier implements Disposable {
  private leaderFile: string;
  private subscription: Disposable;
  private readonly settings: Settings; // (this window's)
  private readonly session: string; // (this window's)
  private disposed = false;
  private unfocusedNote?: NodeJS.Timeout;
  panes?: ChatPanesPort; // the chats' tabs: replies and answers go through them (set once they're there)

  constructor(
    private host: HostServices,
    private backend: Backend,
    private open: (chat: ChatRef) => void,
  ) {
    this.settings = settingsOf(host);
    this.session = host.environment.sessionId;
    sessionsHere.set(this.session, (sessionsHere.get(this.session) ?? 0) + 1);
    this.leaderFile = path.join(cacheDir(host.environment.variables), "vscode-notify.json");
    if (host.focus.focused) this.claim();
    this.subscription = host.focus.onDidChange((focused) => {
      clearTimeout(this.unfocusedNote);
      this.unfocusedNote = undefined;
      if (focused) this.claim();
      else {
        this.unfocusedNote = setTimeout(() => this.noteUnfocused(), UNFOCUSED_NOTE_MS);
        this.unfocusedNote.unref?.();
      }
    });
  }

  // Its window closed (or its core went): once no window of its session is left in this process, a lead the file
  // gives that window is freed, so a window of another process (an in-process VS Code window beside the core's,
  // whose process lives on) takes it at its next check, as it would from a window whose process ended
  dispose(): void {
    this.subscription.dispose();
    clearTimeout(this.unfocusedNote);
    if (this.disposed) return;
    this.disposed = true;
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

  // Whether the lead file names this window (no file, or one that can't be read: not)
  private mine(): boolean {
    try {
      const { pid, session } = JSON.parse(fs.readFileSync(this.leaderFile, "utf8"));
      return pid === process.pid && session === this.session;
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
  // and, in it, a window (its session); a file of release 1 names the process alone ({pid}), its one window
  // (a closed window's never: a check of it that answers after it closed takes no lead for it). The app's session
  // also takes the lead from a VS Code window that isn't focused (Ruling R3-P2)
  isLeader(): boolean {
    if (this.disposed) return false;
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

  // Whether this window takes the lead from the live window the file names: only the app's session does, from a VS
  // Code window that says it isn't focused (a lead file before release 3 never says so: VS Code's windows keep it)
  private takesOver(lead: Lead): boolean {
    return this.host.environment.client === "app" && lead.client !== "app" && lead.focused === false;
  }

  // This window lost the focus a moment ago and still doesn't have it: a lead that's still its own says so (the lead
  // stays its own). Read just before it's renamed over, so a claim another window made meanwhile is never written over
  private noteUnfocused(): void {
    this.unfocusedNote = undefined;
    if (this.disposed || this.host.focus.focused) return;
    let before: string;
    let lead: Lead;
    try {
      before = fs.readFileSync(this.leaderFile, "utf8");
      lead = JSON.parse(before);
    } catch {
      return; // (none: nobody leads, and the next check takes it)
    }
    if (!lead || typeof lead !== "object" || lead.pid !== process.pid || lead.session !== this.session || lead.focused === false) return;
    const written = `${this.leaderFile}.${process.pid}.${randomUUID()}`;
    try {
      fs.writeFileSync(written, JSON.stringify({ ...lead, client: this.host.environment.client, focused: false }), { mode: 0o600 });
      if (fs.readFileSync(this.leaderFile, "utf8") === before) fs.renameSync(written, this.leaderFile);
    } catch {
      // (gone meanwhile, or it can't be written: it stays as it was)
    } finally {
      try {
        fs.rmSync(written, { force: true });
      } catch {
        // (nothing more to do)
      }
    }
  }

  // holdDone: you're away; finished (and stopped) chats wait for the digest (away.ts)
  handle(changes: Changes, opts: { holdDone?: boolean } = {}): void {
    const notices = opts.holdDone ? changes.notices.filter((n) => n.kind === "waiting" || n.kind === "overlap") : changes.notices;
    if (!notices.length || !this.isLeader()) return;
    for (const n of notices) {
      const text = noLinks(`${n.title} — ${n.body}`);
      const show = this.shower(n.kind === "done" || n.kind === "reset" ? "info" : "warning");
      const chat = chatRef(n.session, n.host);
      const p = n.kind === "waiting" ? n.session.permission : null;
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
        void show(noLinks(planText), "Approve, accept edits", "Approve", "Keep planning…", "Open").then(async (choice) => {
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
        : asks ? ["Allow once", ...(p!.answer === "keys" || p!.always ? [alwaysButton] : []), "Deny", "Deny with a note…", "Open"]
        : this.panes && (n.kind === "done" || (n.kind === "waiting" && !p)) ? ["Reply…", "Open"] : ["Open"];
      // (what Always allow lets through from now on, next to the button)
      const always = asks && !cut && p!.answer === "hook" && p!.always ? ` · ${alwaysButton}: ${p!.always}` : "";
      void show(noLinks(text + always), ...buttons).then(async (choice) => {
        const panes = this.panes;
        if (choice === "Open") {
          if (panes && (cut || this.settings.clickOpensPane())) panes.open(chat, "chat");
          else this.open(chat);
        } else if (panes && (choice === "Allow once" || choice === alwaysButton || choice === "Deny")) {
          this.told(chat, await panes.answer(chat, choice === "Allow once" ? "allow" : choice === alwaysButton ? "always" : "deny", shown));
        } else if (panes && choice === "Deny with a note…") {
          const note = await this.host.input({ title: `Deny ${n.session.name}`, prompt: "What should Claude do instead? (optional)", ignoreFocusOut: true });
          if (note !== undefined) this.told(chat, await panes.answer(chat, "deny", shown, note.trim()));
        } else if (panes && choice === "Reply…") {
          const reply = await this.host.input({ title: `Reply to ${n.session.name}`, prompt: "Sent the way the chat takes it", ignoreFocusOut: true });
          if (reply?.trim()) this.notSent(chat, reply, await panes.reply(chat, reply));
        }
      });
    }
    const sound = opts.holdDone && changes.sound !== "waiting" ? "" : changes.sound;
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
    const items: { title: string; run: () => Promise<Answers | null | "open"> }[] = [
      ...choices.map((o) => ({ title: o.label, run: async () => ({ [questionsOf(s.permission)[0].question]: [o.label] }) })),
      choices.length
        ? { title: "Other…", run: () => this.ownWords(s, questionsOf(s.permission)[0]) }
        : { title: "Answer…", run: () => this.pickAnswers(s, questionsOf(s.permission)) },
      { title: "Open", run: async () => "open" as const },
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
  // something else now, or the helper failed): said, with the chat to open
  private told(chat: ChatRef, answer: { ok: boolean; message: string }): void {
    if (answer.ok) return;
    void this.host.message("warning", noLinks(`Talpy Den: couldn't answer ${chat.name}: ${answer.message}`), undefined, "Open").then((choice) => {
      if (choice !== "Open") return;
      if (this.panes && this.settings.clickOpensPane()) this.panes.open(chat, "chat");
      else this.open(chat);
    });
  }

  // A reply from a notification that wasn't sent: said, and Open shows the
  // chat's tab with it as the unsent reply (the box it was typed in is gone)
  private notSent(chat: ChatRef, text: string, answer: { ok: boolean; message: string }): void {
    if (answer.ok) return;
    void this.host.message("warning", noLinks(`Talpy Den: couldn't send your message to ${chat.name}: ${answer.message}`), undefined, "Open").then((choice) => {
      if (choice === "Open") this.panes?.draft(chat, text);
    });
  }

  // A question answered in your own words (null: you closed the box)
  private async ownWords(s: Session, q: Question): Promise<Answers | null> {
    const text = await this.host.input({ title: `${s.name}: ${q.header || "your answer"}`, prompt: q.question, ignoreFocusOut: true });
    return text?.trim() ? { [q.question]: [text.trim()] } : null;
  }

  // Each question in a picker of its options (several to tick for a
  // multiSelect one), with "Other…" for your own words; null if you stop
  private async pickAnswers(s: Session, questions: Question[]): Promise<Answers | null> {
    const answers: Answers = {};
    for (const [i, q] of questions.entries()) {
      const items: (PickItem & { own?: boolean })[] = [
        ...q.options.map((o) => ({ label: o.label, detail: o.description || undefined })),
        { label: "Other…", description: "answer in your own words", own: true },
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
        values.push(...own[q.question]);
      }
      answers[q.question] = values;
    }
    return answers;
  }

  // The host's message at a level, as a function of the text and its buttons
  private shower(level: "info" | "warning"): Shower {
    return (text, ...actions) => this.host.message(level, text, undefined, ...actions);
  }

  // A notification's Open: the chat's tab when clicks open it (as a row's
  // click does), else the chat itself
  private openChat(chat: ChatRef): void {
    if (this.panes && this.settings.clickOpensPane()) this.panes.open(chat, "chat");
    else this.open(chat);
  }

  // What happened while you were away, in one notification
  digest(d: Digest, showView: () => void): void {
    if (!this.isLeader()) return;
    const action = d.first ? `Open ${d.first.session.name}` : "Show Chats";
    void this.host.message("info", noLinks(d.message), undefined, action).then((choice) => {
      if (choice !== action) return;
      if (d.first) this.openChat(chatRef(d.first.session, d.first.host));
      else showView();
    });
  }
}
