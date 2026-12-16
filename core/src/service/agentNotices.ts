// The coding agents' chats told on the desktop while no window is there to tell of them (the app quit with Keep
// Running, the last VS Code window closed with an agent at work): the core's agents' host stays while one works
// (core.ts keepAgents), and this tells of it as a window's notifier would (notify.ts), through the desktop's
// notification server (platform/linux/notifications.ts), in the same words: a chat that asks for your permission
// (the agent's own choices as buttons: allowed once, denied once, always allowed; answered through the agents' host;
// withdrawn once it no longer waits), one that finished, failed or was stopped. A chat that waits as it starts is taken
// over from the window that told of it: told again here, once, where its buttons answer (the window's own is gone with
// it: a toast with VS Code's window; the app's notification, closed as the app quits, AppHost). Only TAKEOVER_MS on,
// though, and only if it still waits: a window that reloads (VS Code's) is back by then, and nothing flashes up; a chat
// that begins to wait within that moment waits for it too, and a turn that ends then is told at once. The settings are
// those of the last window that closed (Notify waiting, Notify done and its minimum seconds), and so are the chats'
// marks (Dashboard.agentNoticeMarks): one with Notify me off is never told, one put aside (Mark as done, Snooze) isn't
// while that holds, as the window's notifier has them (holds.ts; a snooze that ends tells it then). A form's questions
// and a link to open need a window: told with no buttons. No sound (the notification server's own, if it plays one). A
// window coming ends it (its notifier tells from then on): what it showed stays on the desktop, but a waiting one's
// buttons would answer nothing then, so those are closed. Every close here goes through a gdbus of its own: the
// notifications' end (a window coming, maybe while a close is on its way) would cut a close of theirs off.
// Loaded only once the agents' host is there (core.ts requires it then).

import { acpGroups } from "../agents/acp/status";
import type { AcpHost } from "../agents/acp/host";
import { machineKey } from "../agents/acp/machine";
import type { Disposable } from "../events";
import { applyHolds } from "../holds";
import { noLinks } from "../notify";
import type { Notices } from "../platform/linux/notifications";
import { TOAST_MS } from "../shared/dialogs";
import { chatMark, trackKey } from "../shared/model";
import type { ChatMark } from "../shared/types";
import { questionsOf } from "../shared/pane";
import { askHead, type Notice, type NotifyOptions, TransitionTracker } from "../transitions";

// marks: the chats' marks the window had (Notify me off, a hold), by their chat's mark id and machine
export type AgentNoticeSettings = Pick<NotifyOptions, "notifyWaiting" | "notifyDone" | "notifyDoneMinSeconds"> & { marks?: readonly ChatMark[] };
const NONE_CLEARED: ReadonlySet<string> = new Set();

export const TAKEOVER_MS = 2000; // (the moment a window that reloads is back within)

export class AgentNotices implements Disposable {
  private readonly tracker = new TransitionTracker(() => this.now()); // (its clock: this one's)
  private readonly listener: Disposable;
  private readonly waiting = new Set<string>(); // (the waiting notifications shown, by key, while their chat waits)
  // (those told within the first moment, by key: shown as it ends if their chat still waits; none from then on)
  private held: Map<string, Notice> | undefined = new Map();
  private readonly moment: ReturnType<typeof setTimeout> | undefined;
  private holdTimer: ReturnType<typeof setTimeout> | undefined; // (the next snooze's end: its chat is told then)
  private waitingNow = new Set<string>(); // (the chats that wait, by a notice's key, as last checked)
  private tracked = new Set<string>(); // (the machines tracked last: one whose chats all closed is tracked once more)
  private seen = ""; // (the chats' states and asks as last tracked: a reply as it comes changes neither)
  private disposed = false;

  constructor(private readonly host: AcpHost, private readonly notices: Notices, private readonly settings: AgentNoticeSettings,
              private readonly now: () => number = Date.now, momentMs = TAKEOVER_MS) {
    this.check(true); // (learns what's so now; the chats that wait, told: held for the moment)
    // (each change at once, as the host tells it: a turn's end can let the host go in the next microtask)
    this.listener = host.events(() => this.check());
    if (momentMs <= 0) this.release();
    else {
      this.moment = setTimeout(() => this.release(), momentMs);
      this.moment.unref?.();
    }
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.listener.dispose();
    clearTimeout(this.moment);
    clearTimeout(this.holdTimer);
    this.held = undefined;
    // (the notifications end next: each close on its own way, a gdbus their end doesn't cut off, as every close here is)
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
      for (const n of changes.notices) this.show(n);
    }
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

  // The moment's end: what it held shown, those whose chat still waits
  private release(): void {
    const held = this.held;
    this.held = undefined;
    if (!held || this.disposed) return;
    for (const [key, n] of held) if (this.waitingNow.has(key)) this.show(n);
  }

  private show(n: Notice): void {
    const level = n.kind === "done" || n.kind === "reset" ? "info" : "warning";
    const p = n.kind === "waiting" ? n.session.permission : null;
    const first = (kind: string) => p?.options?.find((o) => o.kind === kind);
    // (a form, a link: only a window can show them; sessionOf's "question")
    const choices = p?.answer === "acp" && p.request && !questionsOf(p).length && n.session.reason !== "question"
      ? [first("allow_once"), first("reject_once"), askHead(p).cut ? undefined : first("allow_always")].filter((o) => o !== undefined)
      : [];
    const key = n.key;
    if (n.kind !== "waiting") {
      // (its chat doesn't wait now: this one, in the wait's place, isn't withdrawn as the wait's would be)
      this.waiting.delete(key);
      this.held?.delete(key);
    } else if (this.held) return void this.held.set(key, n);
    else this.waiting.add(key);
    void this.notices.show({ summary: noLinks(n.title), body: noLinks(n.body), actions: choices.map((o) => o.label), expireMs: TOAST_MS[level], key })
      .then((answer) => {
        if (typeof answer !== "number" || !choices[answer] || this.disposed) return;
        this.host.answer(p!.request!, choices[answer].id); // (answered meanwhile, in a window: nothing)
      }, () => undefined);
  }
}
