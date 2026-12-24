// Notifications, sounds and pet reactions when a session changes state.
// Ported from the widget's main.qml (trackTransitions, celebrateResets). A
// source is "" for this computer and "ssh:<host>" for an SSH host; each keeps
// its own memory, so one poll never decides for another.

import { chatOf, chatRows, duration, hostLabel, markIdOf, petKeyOf, plural, reasonText, shortLine, showControls, showUnseen, stopOf, stopText, stopWords } from "./shared/model";
import { askArgs, asksChange, LINK_ARG, planLeavesOut, planLines, planTitleOf, sameAsk, shownAsk } from "./shared/pane";
import type { AskShown, Group, PermissionAsk, PetEventKind, PlanAsk, Session, SessionState, Stop } from "./shared/types";

export interface Notice {
  key: string; // the row: one notification per row at a time
  // stopped: a usage limit (or an expired login) broke its turn off; overlap:
  // two chats change the same files; reset: an account's usage limit reset
  kind: "waiting" | "done" | "stopped" | "overlap" | "reset";
  title: string;
  body: string;
  session: Session;
  host?: string;
}

export interface PetEvent {
  kind: PetEventKind;
  text: string;
  key: string; // the chat's pet key, or "" for the main pet
}

export type SoundKind = "" | "done" | "failed" | "waiting";

// A chat that finished a turn this poll (for the away digest and the
// shortcut to the chat that needs you)
export interface Finished {
  id: string; // the row as tracked: "<source>|<key>"
  session: Session;
  host?: string;
  took: number; // how long the turn ran, ms
  at: number;
  stop: Stop["kind"] | ""; // what broke it off (stopOf): then it didn't finish
  quiet?: true; // its turn ended, quiet (Notify me off): the away digest leaves it out
}

export interface Changes {
  notices: Notice[];
  petEvents: PetEvent[];
  sound: SoundKind; // the most urgent of this poll's notifications
  finished: Finished[];
  waited?: string[]; // the chats that began to need you this poll ("<source>|<key>", as Finished's id; not one put aside)
  // The chats that began to need you this poll past the minute's quiet (where the waiting pet event is made), not put
  // aside, not quiet (Notify me off): what goes to your phone (phone.ts)
  alerts?: { id: string; session: Session; host?: string }[];
}

export interface NotifyOptions {
  notifyWaiting: boolean;
  notifyDone: boolean;
  notifyDoneMinSeconds: number;
  kept?: (chatId: string) => boolean; // a chat that keeps going (goes on when a limit resets; in a host's poll, the host's)
  // Notify me is off for it (in a host's poll, the host's chat): it never notifies, whatever the settings above say;
  // its pet still reacts, and its finished turn still waits for you (the badge, the chat that needs you)
  quiet?: (chatId: string) => boolean;
}

const SOUND_RANK: Record<SoundKind, number> = { "": 0, done: 1, failed: 2, waiting: 3 };

// Claude's words that are one line (a file's name, a call's line): a line break in them written out too
const oneLine = (text: string): string => showUnseen(text).replace(/[\t\n\r]/g, showControls);

// What a chat waiting for a permission asks, in a line (its questions: one after the other, a · between): "Change
// <file>" for an edit alone, any other tool's line and what it's asked with. What hides or reorders text in it is
// written out, as its row frames it (showUnseen)
export function askText(s: Session): string {
  const p = s.permission;
  if (!p) return "";
  if (p.plan) return askHead(p).text;
  const questions = p.questions ?? [];
  if (questions.length) return questions.map((q) => showUnseen(q.question)).join(" · ");
  const head = askHead(p);
  return p.command ? head.text : asksChange(p) ? `Change ${oneLine(p.file)}` : [oneLine(p.line), ...(head.text ? [head.text] : [])].join(" · ");
}

// What a notification shows of a permission's command (or of an MCP tool's,
// a page's arguments, a line each; another agent's tool may have both): all of it when that's at most 3 lines and
// 200 characters, else its start and "… N more lines: Open to read it all"
// (cut: its buttons have no yes then, offersYes). A plan's: planHead
export const READ_ALL = "Open to read it all"; // (its Open button; the core's own notification has none: agentNotices.ts)
export function askHead(p: PermissionAsk): { text: string; cut: boolean } {
  if (p.plan) return planHead(p, p.plan);
  const args = asksChange(p) ? [] : askArgs(p).map((a) => showUnseen(a.replace(/\s+/g, " ")));
  const lines = p.command ? [...showUnseen(p.command).split("\n"), ...args] : args;
  const whole = lines.join(p.command ? "\n" : " · ");
  if (lines.length <= 3 && lines.join("\n").length <= 200) return { text: whole, cut: false };
  const shown = lines.slice(0, 3).join("\n").slice(0, 200);
  const more = lines.length - shown.split("\n").length;
  const rest = more > 0 ? `… ${more} more line${more === 1 ? "" : "s"}: ${READ_ALL}` : `… ${READ_ALL}`;
  return { text: `${p.command ? shown : shown.split("\n").join(" · ")} ${rest}`, cut: true };
}

// Whether a notification of p may offer a yes (every agent's, in a window and on the desktop): only to what it shows
// whole, so to nothing askHead cuts, nor to a link, of which it has the host alone. what: that yes's own words where
// it lets more through than what's asked (Always Allow's), whole too
export function offersYes(p: PermissionAsk, what = ""): boolean {
  return !askHead(p).cut && !p.args?.[0]?.startsWith(LINK_ARG) && what.length <= 200 && !what.includes("…");
}

// A plan to approve, in a line: from its first words on (its Markdown's marks out), its lines with a · between them, an
// agent's own title for it first; cut as a command's is, and where those words leave out any of it (planLeavesOut) or
// there are none here
const PLAN_READ = 2000; // (of its text: enough for a notification's words)
function planHead(p: PermissionAsk, plan: PlanAsk): { text: string; cut: boolean } {
  const start = plan.text.slice(0, PLAN_READ), title = planTitleOf(p);
  const lines = planLines(start);
  const whole = [...(title ? [title] : []), ...lines].join(" · ") || plan.title;
  if (lines.length && !plan.cut && plan.text.length <= PLAN_READ && !p.args?.length && lines.length <= 3 && whole.length <= 200 && !planLeavesOut(start))
    return { text: showUnseen(whole), cut: false };
  return { text: `${shortLine(showUnseen(whole), 200).replace(/…$/, "").trimEnd()} … ${READ_ALL}`.trimStart(), cut: true };
}

// The title of its notification (as Plasma's askText)
export function askTitle(s: Session): string {
  if (s.permission?.plan) return `${s.name} has a plan ready`;
  return s.permission?.questions?.length ? `${s.name} asks you` : `${s.name} asks for a permission`;
}
const WAITING_QUIET_MS = 60000;

// Another coding agent's chat whose turn ended as it waited for you (agents/acp/status.ts sessionOf): its process
// ended, or its open failed, at work (failed), or the agent ended the turn with its ask still open (turnEnd)
function agentEnded(s: Session): boolean {
  return s.entrypoint === "acp" && (s.reason === "failed" || !!s.turnEnd);
}

// b's notices, pet events, finished chats and the chats that began to need you after a's; the more urgent sound
export function mergeChanges(a: Changes, b: Changes): Changes {
  return {
    notices: [...a.notices, ...b.notices],
    petEvents: [...a.petEvents, ...b.petEvents],
    sound: SOUND_RANK[b.sound] > SOUND_RANK[a.sound] ? b.sound : a.sound,
    finished: [...a.finished, ...b.finished],
    ...(a.waited || b.waited ? { waited: [...(a.waited ?? []), ...(b.waited ?? [])] } : {}),
    ...(a.alerts || b.alerts ? { alerts: [...(a.alerts ?? []), ...(b.alerts ?? [])] } : {}),
  };
}

// A permission prompt a notification's buttons answer (its hook's request, the keys, another agent's own)
function answersHere(p: PermissionAsk | null | undefined): p is PermissionAsk {
  return !!p && (p.answer === "hook" || p.answer === "keys" || p.answer === "acp");
}

export class TransitionTracker {
  private lastStops = new Map<string, Map<string, boolean>>(); // source -> chat key -> whether its limit has reset
  private lastOverlaps = new Map<string, Set<string>>(); // source -> pairs of rows changing the same files
  private lastStates = new Map<string, Map<string, SessionState>>();
  private turnStarts = new Map<string, Map<string, number>>();
  private lastEnded = new Map<string, Map<string, { took: number; at: number }>>(); // the turns that ended lately (a minute, while idle or done), told as finished: how long they took, when
  // a chat's last "needs input" alert, what it asked, and whether the minute's quiet held a wait back since (heldBack);
  // source: the source that tracks it (its key alone can't say: an agent's chat here has no "|" either)
  private lastWaitingAlert = new Map<string, { at: number; ask: AskShown | null; heldBack?: true; source: string }>();
  private lastWindows = new Map<string, number>();
  private toldAsks = new Map<string, AskShown>(); // chats told about with Allow / Deny buttons while they wait: the prompt told
  private snoozedTill = new Map<string, number>(); // chats snoozed as last tracked: when their snooze ends
  private trackedAs = new Map<string, Map<string, string>>(); // source -> chat (chatOf) -> the key it's tracked under: its first row's
  private unlearned = new Set<string>(); // chats told as new at their next track, their source's first too (tellAgain)

  // now: the clock its owner goes by (a snooze's end is judged by it too, as by the status's time)
  constructor(private readonly now: () => number = Date.now) {}

  /** Chats (their keys) another told of, which tells no more (the core's notices of agents' chats with no window, as a
   * window comes): told again at their next track, as a chat that begins to wait is, though it's their source's first */
  tellAgain(keys: Iterable<string>): void {
    for (const key of keys) {
      this.unlearned.add(key);
      for (const states of this.lastStates.values()) states.delete(key);
      this.toldAsks.delete(key);
      this.lastWaitingAlert.delete(key);
    }
  }

  track(source: string, groups: Group[], nowMs: number, host: string | undefined, opts: NotifyOptions): Changes {
    const changes: Changes = { notices: [], petEvents: [], sound: "", finished: [] };
    const next = new Map<string, SessionState>();
    const starts = new Map<string, number>();
    const ends = new Map<string, { took: number; at: number }>();
    const before = this.lastStates.get(source);
    const tracked = this.trackedAs.get(source);
    const tracks = new Map<string, string>();
    const startedAt = this.turnStarts.get(source) ?? new Map<string, number>();
    const ended = this.lastEnded.get(source) ?? new Map<string, { took: number; at: number }>();
    const primed = before !== undefined; // the first poll of a source only learns
    const where = host ? ` · ${hostLabel(host)}` : "";
    const queueSound = (kind: SoundKind) => {
      if (SOUND_RANK[kind] > SOUND_RANK[changes.sound]) changes.sound = kind;
    };
    for (const { session: s } of chatRows(groups)) {
      // A chat is told of once, wherever it's open: one open on two accounts
      // has a row on each, and its most urgent row counts. It's remembered
      // under the key of the row it was first seen by, so it stays one chat
      // when another row counts, or it moves to another account; what's told
      // of it names the row it's about (pk).
      const pk = petKeyOf(s, host), chat = chatOf(s, host);
      const sid = tracked?.get(chat) ?? pk;
      tracks.set(chat, sid);
      const prev = before?.get(sid);
      const quiet = !!opts.quiet?.(markIdOf(s));
      next.set(sid, s.state);
      // A turn runs from leaving idle/done until coming back to it.
      if (s.state === "working" || s.state === "waiting") starts.set(sid, startedAt.get(sid) ?? s.since ?? nowMs);
      // A chat you put aside (Mark as Done, Snooze): its permission prompt counts as told while that holds, so taking
      // the hold back, or the chat saying something new under Mark as Done, tells nothing; a snooze that ended by its
      // time tells it again (quietly: no sound). (Its end by the clock too: a status made just before it can come in
      // just after)
      const snoozedTill = this.snoozedTill.get(sid);
      if (s.held?.kind === "snooze" && s.held.until !== null) this.snoozedTill.set(sid, s.held.until);
      else this.snoozedTill.delete(sid);
      if (!s.held && snoozedTill !== undefined && snoozedTill <= Math.max(nowMs, this.now())) this.toldAsks.delete(sid);
      if (s.held && s.state === "waiting" && answersHere(s.permission)) this.toldAsks.set(sid, shownAsk(s.permission)!);
      if (!primed && !this.unlearned.has(sid)) continue;
      this.unlearned.delete(sid);
      const stop = stopOf(s);
      const endedTurn = ended.get(sid);
      if (stop && endedTurn) {
        // Claude writes its transcript a moment after the turn ends, so the
        // usage limit that ended it can show a poll later: it didn't finish after all
        this.turnEnded(changes, s, host, endedTurn.took, nowMs, opts, queueSound);
        continue;
      }
      // (a poll or two later too, with polls coming quickly: for a minute,
      // while it stays idle or done)
      if (endedTurn && (s.state === "idle" || s.state === "done") && nowMs - endedTurn.at < 60000) ends.set(sid, endedTurn);
      const asks = s.state === "waiting" && answersHere(s.permission);
      if (s.state !== "waiting") this.toldAsks.delete(sid);
      const told = this.toldAsks.get(sid);
      if (prev === "waiting" && asks) {
        // a new prompt the minute's quiet held back (nothing told it apart from the last one alerted then: the hook's
        // request came a poll later): alerted now, as the widget's alertWaiting, its pet and your phone too
        const last = this.lastWaitingAlert.get(sid);
        const heldBack = !!last?.heldBack && !s.held && !(last.ask && sameAsk(last.ask, s.permission!));
        if (heldBack) {
          this.lastWaitingAlert.set(sid, { at: nowMs, ask: shownAsk(s.permission), source });
          changes.petEvents.push({ kind: "waiting", text: `${s.name} needs you!`, key: pk });
          if (!quiet) (changes.alerts ??= []).push({ id: pk, session: s, host });
        }
        // the hook's request came a poll after the chat began to wait, or it
        // asks something else now (answered in the chat, then the next
        // prompt): told, with buttons that answer this prompt
        if ((heldBack || !told || !sameAsk(told, s.permission!)) && opts.notifyWaiting && !quiet && !s.held) {
          changes.notices.push({ key: pk, kind: "waiting", title: askTitle(s),
                                 body: `${askText(s)} · ${s.cwdShort}${where}`, session: s, host });
          if (heldBack) queueSound("waiting");
        }
        this.toldAsks.set(sid, shownAsk(s.permission)!); // (as it's known now: with the request that came for it, say)
      }
      if (prev === s.state) continue;
      if (s.state === "waiting") {
        if (s.held) continue; // (you put it aside: no alert while that holds, Dashboard's holds)
        (changes.waited ??= []).push(pk); // (the tray's icon blinks for it till you look: within the minute's quiet too)
        // At most one "needs input" alert per session per minute, unless it
        // asks something new (the next command after you allowed one)
        const last = this.lastWaitingAlert.get(sid);
        const newAsk = !!s.permission && !(last?.ask && sameAsk(last.ask, s.permission));
        if (last && nowMs - last.at < WAITING_QUIET_MS && !newAsk) {
          if (asks) this.toldAsks.set(sid, shownAsk(s.permission)!); // (the same prompt: told within the minute)
          this.lastWaitingAlert.set(sid, { ...last, heldBack: true }); // (a new prompt seen a poll later: alerted then)
          continue;
        }
        this.lastWaitingAlert.set(sid, { at: nowMs, ask: shownAsk(s.permission), source });
        changes.petEvents.push({ kind: "waiting", text: `${s.name} needs you!`, key: pk });
        if (!quiet) (changes.alerts ??= []).push({ id: pk, session: s, host });
        if (asks) this.toldAsks.set(sid, shownAsk(s.permission)!);
        if (opts.notifyWaiting && !quiet) {
          changes.notices.push({
            key: pk,
            kind: "waiting",
            title: s.permission ? askTitle(s) : `${s.name} needs your input`,
            body: `${s.permission ? askText(s) : showUnseen(s.detail) || reasonText(s.reason)} · ${s.cwdShort}${where}`,
            session: s,
            host,
          });
          queueSound("waiting");
        }
      } else if ((prev === "working" || (prev === "waiting" && (stop || agentEnded(s)))) && (s.state === "idle" || s.state === "done")) {
        // (a background session a limit stops can say it waits for a moment first; another agent's chat whose
        // process ended while it asked you, or whose turn ended with its ask open: its turn ended, as it did)
        const took = (s.since ?? nowMs) - (startedAt.get(sid) ?? nowMs);
        this.turnEnded(changes, s, host, took, nowMs, opts, queueSound);
        if (!stop) ends.set(sid, { took, at: nowMs });
      }
    }
    for (const [key, alert] of [...this.lastWaitingAlert]) if (alert.source === source && !next.has(key)) this.lastWaitingAlert.delete(key);
    this.lastStates.set(source, next);
    this.trackedAs.set(source, tracks);
    this.turnStarts.set(source, starts);
    this.lastEnded.set(source, ends);
    return changes;
  }

  // A chat's turn ended (it was working, it's idle or done now) after took ms:
  // its pet reacts and a notice says how. A turn a usage limit, an expired
  // login, the network or a too old Claude Code broke off didn't finish.
  private turnEnded(
    changes: Changes,
    s: Session,
    host: string | undefined,
    took: number,
    nowMs: number,
    opts: NotifyOptions,
    queueSound: (kind: SoundKind) => void,
  ): void {
    const where = host ? ` · ${hostLabel(host)}` : "";
    const stop = stopOf(s);
    const pk = petKeyOf(s, host);
    if (stop === "limit") changes.petEvents.push({ kind: "limit", text: `${s.name} hit the usage limit.`, key: pk });
    else if (stop) changes.petEvents.push({ kind: "stopped", text: `${s.name}: ${stopWords(stop)}.`, key: pk });
    else if (s.reason === "failed") changes.petEvents.push({ kind: "failed", text: `${s.name} failed…`, key: pk });
    else if (s.reason === "stopped") changes.petEvents.push({ kind: "stopped", text: `${s.name} was stopped.`, key: pk });
    else changes.petEvents.push({ kind: "done", text: `${s.name} is done!`, key: pk });
    const quiet = !!opts.quiet?.(markIdOf(s));
    changes.finished.push({ id: pk, session: s, host, took, at: nowMs, stop, ...(quiet ? { quiet: true as const } : {}) });
    if (quiet || !opts.notifyDone || took < opts.notifyDoneMinSeconds * 1000) return;
    if (stop) {
      const kept = stop === "limit" && !!opts.kept?.(s.chatId || s.sessionId);
      changes.notices.push({
        key: pk,
        kind: "stopped",
        title: stop === "limit" ? `${s.name} hit the usage limit` : `${s.name} stopped: ${stopWords(stop)}`,
        // (Claude's words, else, for the network or an old Claude Code, what to do: Claude's may say "Please run /login")
        body: `${(stop === "network" || stop === "update") && s.stopped ? stopText(s.stopped) : s.stopped?.text ?? ""} · ` +
          `${kept ? "It goes on by itself after the reset · " : ""}Took ${duration(took)} · ${s.cwdShort}${where}`,
        session: s,
        host,
      });
      queueSound("failed");
      return;
    }
    const title =
      s.reason === "failed" ? `${s.name} failed` : s.reason === "stopped" ? `${s.name} was stopped` : `${s.name} finished`;
    changes.notices.push({
      key: pk,
      kind: "done",
      title,
      body: `${s.detail ? s.detail + " · " : ""}Took ${duration(took)} · ${s.cwdShort}${where}`,
      session: s,
      host,
    });
    queueSound(s.reason === "failed" ? "failed" : "done");
  }

  // Chats a usage limit stopped whose limit has reset since the last poll:
  // their pets cheer, and one notice per account says which can go on (with
  // the "finished" notifications): of those with Notify me on, none when all
  // of them have it off. The first poll of a source only learns.
  limitResets(source: string, groups: Group[], host: string | undefined, opts: NotifyOptions): Changes {
    const changes: Changes = { notices: [], petEvents: [], sound: "", finished: [] };
    const before = this.lastStops.get(source);
    const next = new Map<string, boolean>();
    for (const g of groups) {
      const freed: Session[] = [];
      for (const s of g.sessions) {
        if (s.stopped?.kind !== "limit") continue;
        const key = petKeyOf(s, host);
        if (next.has(key)) continue;
        next.set(key, !!s.stopped.over);
        if (before?.get(key) === false && s.stopped.over) freed.push(s);
      }
      if (!freed.length) continue;
      for (const s of freed) changes.petEvents.push({ kind: "reset", text: `${s.name} can go on!`, key: petKeyOf(s, host) });
      const told = freed.filter((s) => !opts.quiet?.(s.chatId || s.sessionId));
      if (!opts.notifyDone || !told.length) continue;
      const names = told.slice(0, 4).map((s) => s.name).join(", ") + (told.length > 4 ? ` +${told.length - 4}` : "");
      changes.notices.push({
        key: `limit-reset|${source}|${g.id}`,
        kind: "reset",
        title: `${host ? `${hostLabel(host)}: ` : ""}${g.name}: the usage limit reset`,
        body: plural(told.length, `${names} can go on`, `%1 chats can go on: ${names}`),
        session: told[0],
        host,
      });
      changes.sound = "done";
    }
    this.lastStops.set(source, next);
    return changes;
  }

  // Two chats with a process that started changing the same files (each
  // row's overlaps): their pets wave, and a notice names both and the files
  // (with the "needs you" notifications), unless both have Notify me off. The
  // first poll of a source only learns.
  overlaps(source: string, groups: Group[], host: string | undefined, opts: NotifyOptions): Changes {
    const changes: Changes = { notices: [], petEvents: [], sound: "", finished: [] };
    const before = this.lastOverlaps.get(source);
    const next = new Set<string>();
    for (const g of groups)
      for (const s of g.sessions)
        for (const o of s.overlaps ?? []) {
          // (by chat: one listed twice, open on two accounts, is one chat)
          const ids = [s.chatId || s.sessionId, o.chatId || o.sessionId];
          const pair = [...ids].sort().join("|");
          if (next.has(pair)) continue;
          next.add(pair);
          if (!before || before.has(pair)) continue;
          changes.petEvents.push({ kind: "waiting", text: `${s.name} and ${o.name} change the same files!`, key: petKeyOf(s, host) });
          if (opts.notifyWaiting && !ids.every((id) => opts.quiet?.(id)))
            changes.notices.push({
              key: `overlap|${source}|${pair}`,
              kind: "overlap",
              title: "Two chats change the same files",
              body: `${s.name} and ${o.name}: ${o.files.join(", ")}${o.count > o.files.length ? " …" : ""}${host ? ` · ${hostLabel(host)}` : ""}`,
              session: s,
              host,
            });
        }
    this.lastOverlaps.set(source, next);
    return changes;
  }

  // A plan limit that dropped a lot since the last poll was reset: celebrate.
  resets(source: string, groups: Group[]): PetEvent[] {
    const events: PetEvent[] = [];
    for (const g of groups) {
      for (const w of g.limits ? g.limits.windows : []) {
        const key = `${source}|${g.id}/${w.key}`;
        const last = this.lastWindows.get(key);
        if (last !== undefined && last >= 25 && w.pct < last - 20) events.push({ kind: "reset", text: `${w.label} limit reset!`, key: "" });
        this.lastWindows.set(key, w.pct);
      }
    }
    return events;
  }

  // A host that was unpicked: start over if it comes back
  forget(source: string): void {
    this.lastStops.delete(source);
    this.lastOverlaps.delete(source);
    this.lastStates.delete(source);
    this.turnStarts.delete(source);
    this.lastEnded.delete(source);
    const prefix = source + "|";
    for (const k of [...this.lastWindows.keys()]) if (k.startsWith(prefix)) this.lastWindows.delete(k);
  }
}
