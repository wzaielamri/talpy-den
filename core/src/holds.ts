// Chats you put aside while they needed you (the chat menu's Mark as done and Snooze, kept with the chat's marks:
// talpy_den.py change_mark's hold, in this computer's status, an SSH host's chats' too). The core decides here, as each
// status comes in and when a snooze's time comes (Dashboard): while the chat waits as it did when you put it aside
// (model.ts holdNow), its rows carry the hold (session.held), so it counts as done or snoozed everywhere (the badge,
// the tray and its chat that needs you, Focus, the status item, notifications: model.ts shownState, needsYou); its
// session keeps its own state (Talpy Chat still answers what it asks). Once it changes (it goes on, ends, asks
// something new) or its snooze ends, the hold no longer holds: its mark is cleared (stale, by when it was put, so a
// hold put since stays) and the chat needs you again, with no new sound. A snooze that ended by its time tells its
// permission prompt again (transitions.ts, quietly); a hold taken back, or one that no longer holds as the chat said
// something new, tells nothing: its prompt counts as told while it held.

import { holdNow, markIdOf } from "./shared/model";
import type { ChatHold, ChatMark, Group } from "./shared/types";

export interface StaleHold { chat: string; host: string; at: number }

// (a hold as asked to be cleared: "<host>|<chat>|<at>")
export function holdKey(chat: string, host: string, at: number): string {
  return `${host}|${chat}|${at}`;
}

// The holds of groups, of host ("": this computer), from marks (this computer's status's), on their rows now: each
// chat's verdict by its first row (its most urgent: the one that counts), the same for all its rows. A hold asked to
// be cleared (cleared) holds no more, whatever the status still lists. Rows put aside go after the rows that need you,
// as they don't any more. stale: what to clear (only where the rows say it changed: judge false for an answer that
// can't, a host's that failed, kept to show); next: when the next snooze ends (null: none)
export function applyHolds(groups: Group[], host: string, marks: readonly ChatMark[] | null | undefined, now: number,
                           cleared: ReadonlySet<string>, judge = true): { stale: StaleHold[]; next: number | null } {
  const holds = new Map<string, ChatHold>();
  for (const m of marks ?? [])
    if (m.hold && (m.host || "") === host && !cleared.has(holdKey(m.chat, host, m.hold.at))) holds.set(m.chat, m.hold);
  const verdicts = new Map<string, "on" | "changed" | "ended">();
  const stale: StaleHold[] = [];
  let next: number | null = null;
  for (const g of groups) {
    let held = false;
    for (const s of g.sessions) {
      const chat = markIdOf(s); // (another agent's chat: by its profile and id, a claude-acp chat's never its Claude chat's)
      const hold = holds.get(chat);
      if (!hold) {
        if (s.held) delete s.held;
        continue;
      }
      let verdict = verdicts.get(chat);
      if (!verdict) {
        verdict = holdNow(hold, s, now);
        verdicts.set(chat, verdict);
        if (verdict !== "on" && judge) stale.push({ chat, host, at: hold.at });
        if (verdict === "on" && hold.kind === "snooze" && hold.until !== null) next = next === null ? hold.until : Math.min(next, hold.until);
      }
      if (verdict === "on") {
        s.held = hold;
        held = true;
      } else if (s.held) delete s.held;
    }
    if (held) {
      const needs = g.sessions.filter((s) => s.state === "waiting" && !s.held);
      if (needs.length) g.sessions = [...needs, ...g.sessions.filter((s) => !needs.includes(s))];
    }
  }
  return { stale, next };
}
