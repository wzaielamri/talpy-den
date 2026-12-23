// The coding agents' chats told on the desktop while no window is there to tell of them (the app quit with Keep
// Running, the last VS Code window closed with an agent at work): the core's agents' host stays while one works
// (core.ts keepAgents), and this tells of it as a window's notifier would (notify.ts), through the desktop's
// notification server (platform/linux/notifications.ts), in the same words: a chat that asks for your permission
// (the agent's own choices as buttons, in its order; answered through the agents' host;
// withdrawn once it no longer waits), one that finished, failed or was stopped. A chat that waits as it starts is taken
// over from the window that told of it: told again here, once, where its buttons answer (the window's own is gone with
// it: a toast with VS Code's window; the app's notification, closed as the app quits, AppHost). Only TAKEOVER_MS on,
// though, and only if it still waits: a window that reloads (VS Code's) is back by then, and nothing flashes up; a chat
// that begins to wait within that moment waits for it too, and a turn that ends then is told at once. The settings are
// those of the last window that closed (Notify waiting, Notify done and its minimum seconds), and so are the chats'
// marks (Dashboard.agentNoticeMarks): one with Notify me off is never told, one put aside (Mark as Done, Snooze) isn't
// while that holds, as the window's notifier has them (holds.ts; a snooze that ends tells it then). A form's questions
// and a link to open need a window: told with no buttons. Its sounds and pictures are the window's too (Notify sound:
// each change's most urgent sound, as the window's tracker has it, played once: none for a snooze's end, nor for one
// taken over, whose window played it; one that began to wait within the moment, as it's shown; Show pet: Talpy in its
// kind's pose, notify.ts poseOf), through desktop (the core's: each sound played as a window's backend plays it, the
// pictures beside the core's code; none: neither). A window coming ends it (its notifier tells from then on): what it
// showed stays on the desktop, but a waiting one's buttons would answer nothing then, so those are closed. Every close
// here goes through a gdbus of its own: the notifications' end (a window coming, maybe while a close is on its way)
// would cut a close of theirs off.
// Loaded only once the agents' host is there (core.ts requires it then), and so are the desktop's notifications
// (desktopNotices).

import * as fs from "node:fs";
import * as path from "node:path";
import { alwaysTitle, noticeChoices } from "../agents/acp/askNotice";
import { acpGroups } from "../agents/acp/status";
import type { AcpHost } from "../agents/acp/host";
import { machineKey } from "../agents/acp/machine";
import type { Disposable } from "../events";
import { applyHolds } from "../holds";
import { Backend, helperEnv } from "../agents/claudeCode/backend";
import { gnomeSoundTheme } from "../platform/linux/desktop";
import type { NoticePose } from "../host";
import { noLinks, poseOf, SettledClicks, soundOf } from "../notify";
import { DesktopNotifications, type Notices, type NoticeShown } from "../platform/linux/notifications";
import { TOAST_MS } from "../shared/dialogs";
import { chatMark, trackKey } from "../shared/model";
import type { ChatMark } from "../shared/types";
import { questionsOf } from "../shared/pane";
import { askHead, READ_ALL, type Notice, type NotifyOptions, type SoundKind, TransitionTracker } from "../transitions";

// marks: the chats' marks the window had (Notify me off, a hold), by their chat's mark id and machine; sounds: the
// window's sounds and their volume (none: Notify sound off; a sound "": none for its kind); showPet: Talpy in a pose
export type AgentNoticeSettings = Pick<NotifyOptions, "notifyWaiting" | "notifyDone" | "notifyDoneMinSeconds"> & {
  marks?: readonly ChatMark[]; sounds?: { waiting: string; done: string; failed: string; volume: number } | null; showPet?: boolean;
};
// What plays a sound (a theme's name or a file's path, at a volume of 0–100) and the folder of Talpy's pictures
// (notify-<pose>.svg)
export interface NoticeDesktop { play(sound: string, volume: number): void; pets: string }

// The desktop's notifications (DesktopNotifications), made here, with what the agents bring, for the core that tells
export function desktopNotices(log: (m: string) => void): Notices {
  return new DesktopNotifications(process.env, log);
}
const NONE_CLEARED: ReadonlySet<string> = new Set();

// The core's notices of its agents' chats with no window (service/core.ts noticeAgents): on the desktop's notifications
// (notices: a test's own), its sounds played (play: a test's own) as a window's backend plays them, with that window's
// Python (settings.python), in the core's environment, as agentHost.ts runs the backend's helpers; Talpy's pictures in
// the bundle's pets/ (codeDir: the bundle's code/)
export function coreNotices(host: AcpHost, o: { notices?: Notices; play?: NoticeDesktop["play"]; log(m: string): void; codeDir: string;
                                                settings: AgentNoticeSettings & { python: string } }): AgentNotices {
  const play = o.play ?? ((sound: string, volume: number) => {
    const env = helperEnv(process.env);
    void gnomeSoundTheme(env).then((theme) => new Backend(o.codeDir, () => o.settings.python, env).sound(sound, volume, theme));
  });
  return new AgentNotices(host, o.notices ?? desktopNotices(o.log), o.settings, Date.now, TAKEOVER_MS, { play, pets: path.join(o.codeDir, "..", "pets") });
}

export const TAKEOVER_MS = 2000; // (the moment a window that reloads is back within)
const SOUNDS: readonly SoundKind[] = ["", "done", "failed", "waiting"]; // (the least urgent first: transitions.ts's)

export class AgentNotices implements Disposable {
  private readonly tracker = new TransitionTracker(() => this.now()); // (its clock: this one's)
  private readonly listener: Disposable;
  private readonly waiting = new Set<string>(); // (the waiting notifications shown, by key, while their chat waits)
  // (those told within the first moment, by key: shown as it ends if their chat still waits; none from then on)
  private held: Map<string, Notice> | undefined = new Map();
  private readonly heldSounds = new Map<string, SoundKind>(); // (those held that no window told: their sound, by key)
  private readonly moment: ReturnType<typeof setTimeout> | undefined;
  private holdTimer: ReturnType<typeof setTimeout> | undefined; // (the next snooze's end: its chat is told then)
  private waitingNow = new Set<string>(); // (the chats that wait, by a notice's key, as last checked)
  private tracked = new Set<string>(); // (the machines tracked last: one whose chats all closed is tracked once more)
  private seen = ""; // (the chats' states and asks as last tracked: a reply as it comes changes neither)
  private readonly poses = new Map<NoticePose, string | undefined>(); // (each pose's picture, once looked for)
  private readonly clicks = new SettledClicks();
  private disposed = false;

  constructor(private readonly host: AcpHost, private readonly notices: Notices, private readonly settings: AgentNoticeSettings,
              private readonly now: () => number = Date.now, momentMs = TAKEOVER_MS, private readonly desktop?: NoticeDesktop) {
    this.check(true); // (learns what's so now; the chats that wait, told: held for the moment)
    // (each change at once, as the host tells it: a turn's end can let the host go in the next microtask)
    this.listener = host.events(() => this.check());
    if (momentMs <= 0) this.release();
    else {
      this.moment = setTimeout(() => this.release(), momentMs);
      this.moment.unref?.();
    }
  }

  /** The chats whose waiting notification is shown (by its key), for a window coming to tell them again: this one
   * closes them as it ends */
  waitingShown(): string[] {
    return this.disposed ? [] : [...this.waiting];
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.listener.dispose();
    clearTimeout(this.moment);
    clearTimeout(this.holdTimer);
    this.held = undefined;
    // (the notifications end next: each close on its own way, a gdbus their end doesn't cut off, as every close
    // here is)
    for (const key of this.waiting) this.notices.close(key, true);
    this.waiting.clear();
    this.notices.dispose();
  }

  // (snoozeEnded: a snooze's end, the chats as they were)
  private check(takeOver = false, snoozeEnded = false): void {
    if (this.disposed) return;
    const chats = this.host.chats();
    const seen = chats.map((c) => `${c.key}:${c.state.state}:${c.asks.map((a) => a.id).join(",")}`).join("|");
    if (seen === this.seen && !snoozeEnded) return;
    this.seen = seen;
    const now = this.now();
    const machines = new Set(chats.map((c) => machineKey(c.machine)));
    const waitingNow = new Set<string>();
    const { marks } = this.settings;
    const marked = { marks: marks ? [...marks] : [] }; // (as this computer's status has them: chatMark)
    let next: number | null = null;
    let sound: SoundKind = "";
    for (const m of new Set([...machines, ...this.tracked])) {
      const groups = acpGroups(chats, [], new Map(), m, now);
      // (the holds on their rows, as the window's: none cleared here, the window clears them as it comes)
      const held = applyHolds(groups, m, marks, now, NONE_CLEARED, false).next;
      if (held !== null) next = next === null ? held : Math.min(next, held);
      const options = { ...this.settings, quiet: (chat: string) => !chatMark(marked, chat, m || undefined).notify };
      for (const g of groups) for (const s of g.sessions) if (s.state === "waiting") waitingNow.add(trackKey(s, m || undefined)); // (a notice's key)
      // (taking over: learnt without the chats that wait, so they're told now, as a chat that begins to wait is)
      if (takeOver) this.tracker.track("acp:" + m, groups.map((g) => ({ ...g, sessions: g.sessions.filter((s) => s.state !== "waiting") })), now, m || undefined, options);
      const changes = this.tracker.track("acp:" + m, groups, now, m || undefined, options);
      // (the tracker's sound, as a window that leads plays it, none for a snooze's end; at most the most urgent of
      // those shown now: none for one held for the moment's end)
      const told = changes.notices.filter((n) => this.show(n));
      const lesser = (notices: Notice[]) => SOUNDS[Math.min(SOUNDS.indexOf(changes.sound), SOUNDS.indexOf(soundOf(notices)))];
      const its = lesser(told);
      if (SOUNDS.indexOf(its) > SOUNDS.indexOf(sound)) sound = its;
      // (one that began to wait since the window left, held: its sound as it's shown)
      if (!takeOver) for (const n of changes.notices) if (!told.includes(n)) this.heldSounds.set(n.key, lesser([n]));
    }
    this.play(sound);
    clearTimeout(this.holdTimer);
    // (at most what a timer holds, 24.8 days: Node runs a longer one at once; a further end is checked again then)
    this.holdTimer = next === null ? undefined : setTimeout(() => this.check(false, true), Math.min(2 ** 31 - 1, Math.max(0, next - now) + 50));
    this.holdTimer?.unref?.();
    this.tracked = machines;
    this.waitingNow = waitingNow;
    for (const key of [...this.waiting]) {
      if (waitingNow.has(key)) continue;
      this.waiting.delete(key);
      this.notices.close(key, true); // (answered, or stopped: its notification goes, on its own way: see dispose)
    }
  }

  // The moment's end: what it held shown, those whose chat still waits; the most urgent sound of those no window told
  private release(): void {
    const held = this.held;
    this.held = undefined;
    if (!held || this.disposed) return;
    let sound: SoundKind = "";
    for (const [key, n] of held) {
      if (!this.waitingNow.has(key)) continue;
      this.show(n);
      const its = this.heldSounds.get(key) ?? "";
      if (SOUNDS.indexOf(its) > SOUNDS.indexOf(sound)) sound = its;
    }
    this.heldSounds.clear();
    this.play(sound);
  }

  // A kind's sound, at the window's volume: none with Notify sound off, or no sound for that kind
  private play(kind: SoundKind): void {
    const sounds = this.settings.sounds;
    const file = kind && sounds?.[kind];
    if (file) this.desktop?.play(file, sounds!.volume);
  }

  // Talpy in the pose for n, if its picture is there (each looked for once); none with Show pet off: the app's icon
  private icon(n: Notice): string | undefined {
    if (!this.settings.showPet || !this.desktop) return undefined;
    const pose = poseOf(n.kind, n.session);
    if (!this.poses.has(pose)) {
      const file = path.join(this.desktop.pets, `notify-${pose}.svg`);
      this.poses.set(pose, fs.existsSync(file) ? file : undefined);
    }
    return this.poses.get(pose);
  }

  // (false: held for the moment's end)
  private show(n: Notice): boolean {
    const level = n.kind === "done" || n.kind === "reset" ? "info" : "warning";
    const p = n.kind === "waiting" ? n.session.permission : null;
    // (a form, a link: only a window can show them; sessionOf's "question". Its choices in its order, as its row and a
    // window's notice have them, but a No takes no note here, with no window to type it in, and what it can't show whole
    // has no yes: there's no Open to read the rest)
    const cut = !!p && askHead(p).cut;
    const choices = p?.answer === "acp" && p.request && !questionsOf(p).length && n.session.reason !== "question"
      ? noticeChoices(p).filter((o) => !cut || o.kind.startsWith("reject"))
      : [];
    const key = n.key;
    if (n.kind !== "waiting") {
      // (its chat doesn't wait now: this one, in the wait's place, isn't withdrawn as the wait's would be)
      this.waiting.delete(key);
      this.held?.delete(key);
      this.heldSounds.delete(key);
    } else if (this.held) return (this.held.set(key, n), false);
    else this.waiting.add(key);
    const once = p?.options?.find((o) => o.kind === "allow_once")?.label;
    const actions = choices.map((o) => (o.kind === "allow_always" ? alwaysTitle(o.label, once) : o.label));
    // (the last one: only the chat's folder comes after it)
    const at = cut ? n.body.lastIndexOf(READ_ALL) : -1;
    const body = at < 0 ? n.body : `${n.body.slice(0, at)}open Talpy Den to read it all${n.body.slice(at + READ_ALL.length)}`;
    const notice = { summary: noLinks(n.title), body: noLinks(body), actions, expireMs: TOAST_MS[level], key, icon: this.icon(n) };
    // (shown again after a click that came too soon: not once its chat no longer waits, or a window tells)
    const shown = async (again: boolean): Promise<NoticeShown> => (again && (this.disposed || !this.waiting.has(key)) ? null : this.notices.show(notice));
    let times = 0;
    void this.clicks.of(() => shown(times++ > 0), (a) => typeof a === "number" && !!choices[a], null)
      .then((answer) => {
        if (typeof answer !== "number" || !choices[answer] || this.disposed) return;
        this.host.answer(p!.request!, choices[answer].id); // (answered meanwhile, in a window: nothing)
      }, () => undefined);
    return true;
  }
}
