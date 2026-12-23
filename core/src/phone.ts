// What goes to your phone, and when: the Plasma widget's rules and words (main.qml toPhone, alertWaiting, turnEnded).
// With Phone while away on, once you've been away for Away minutes (in the app, the screen locked: AwayWatch), a chat
// that begins to need you goes to your phone through KDE Connect (platform/linux/kdeConnect.ts), once within the
// minute's quiet as its notification (TransitionTracker's alerts); with Phone finished, a chat whose turn ends after at
// least Notify done min seconds goes too, as does one something stopped (a usage limit, the login…). A chat with Notify me
// off never goes. Dashboard.react tells it, from the app's session only (never VS Code's, which has no
// phone settings, nor in the demo). The phone gets what the widget sends it: nothing else leaves the computer, and the
// log never says what was sent.

import type { Disposable } from "./events";
import { agentNameOf, duration, hostLabel, showUnseen, stopWords } from "./shared/model";
import type { Session } from "./shared/types";
import type { Changes, Finished } from "./transitions";

// The texts that wait while one is sent (KDE Connect can take long to answer, 10 s for each of its lists): the newest
const WAITING_MAX = 20;
const NOT_SENT = "KDE Connect couldn't send it"; // (jump.py's words: for a failure that says nothing, or what was sent)

const where = (host?: string): string => (host ? ` · ${hostLabel(host)}` : "");
// (a text's control characters as spaces: a NUL can't be in a program's arguments, so the text wouldn't go at all)
const plain = (text: string): string => text.replace(/[\u0000-\u001f\u007f-\u009f]/g, " ");

// "Claude: fix parser · lab needs you (Bash: npm test) · ~/src/parser" (another agent's chat: its name, "Gemini CLI: …");
// what hides or reorders text in what it asks is written out, as in its notification
export function phoneWaitingText(s: Session, host?: string): string {
  return plain(`${agentNameOf(s)}: ${s.name}${where(host)} needs you${s.detail ? ` (${showUnseen(s.detail)})` : ""} · ${s.cwdShort}`);
}

// "Claude: fix parser finished (All tests pass) · took 3m"; failed, was stopped, hit the usage limit (with Claude's
// words for it), stopped, the login expired (the network blocked it, Claude Code needs an update)
export function phoneFinishedText(f: Finished): string {
  const s = f.session;
  const what = f.stop === "limit" ? "hit the usage limit"
    : f.stop ? `stopped, ${stopWords(f.stop)}`
    : s.reason === "failed" ? "failed"
    : s.reason === "stopped" ? "was stopped"
    : "finished";
  const why = f.stop ? s.stopped?.text ?? "" : s.detail;
  return plain(`${agentNameOf(s)}: ${s.name}${where(f.host)} ${what}${why ? ` (${why})` : ""} · took ${duration(f.took)}`);
}

// on: Phone while away; finished: Phone finished; away: away for Away minutes now; minMs: Notify done min seconds
export interface PhoneRules { on: boolean; finished: boolean; away: boolean; minMs: number }

// A poll's texts for the phone: none unless on and away; the chats that began to need you, then (with finished) the
// turns that ended after minMs or more (a stopped one too, as the widget's), none of a chat with Notify me off
export function phoneTexts(changes: Changes, r: PhoneRules): string[] {
  if (!r.on || !r.away) return [];
  const texts = (changes.alerts ?? []).map((a) => phoneWaitingText(a.session, a.host));
  if (r.finished) for (const f of changes.finished) if (!f.quiet && f.took >= r.minMs) texts.push(phoneFinishedText(f));
  return texts;
}

// Sends the texts to the phone one at a time, in order (send: Dashboard.sendToPhone). A failure (the phone out of reach, KDE
// Connect not there) is logged once until one goes again, in jump.py's words, never with what was sent.
export class Phone implements Disposable {
  private waiting: { text: string; device: string }[] = [];
  private sending = false;
  private disposed = false;
  private readonly logged = new Set<string>(); // (the failures said since the last one that went)

  constructor(
    private readonly send: (text: string, device: string) => Promise<{ ok: boolean; message: string }>,
    private readonly log: (message: string) => void,
  ) {}

  // device: the phone's id ("": every paired one that's reachable)
  tell(texts: string[], device: string): void {
    if (this.disposed || !texts.length) return;
    for (const text of texts) this.waiting.push({ text, device });
    if (this.waiting.length > WAITING_MAX) this.waiting.splice(0, this.waiting.length - WAITING_MAX);
    void this.next();
  }

  dispose(): void {
    this.disposed = true;
    this.waiting = [];
  }

  private async next(): Promise<void> {
    if (this.sending) return;
    this.sending = true;
    try {
      for (let m = this.waiting.shift(); m && !this.disposed; m = this.waiting.shift()) {
        // (one that throws says nothing: Node's message can quote the text, escaped where includes() won't find it)
        const r = await this.send(m.text, m.device).catch(() => ({ ok: false, message: "" }));
        if (this.disposed) return;
        if (r.ok) {
          this.logged.clear();
          continue;
        }
        const why = r.message && !r.message.includes(m.text) ? r.message : NOT_SENT;
        if (this.logged.has(why)) continue;
        this.logged.add(why);
        this.log(`phone: ${why}`);
      }
    } finally {
      this.sending = false;
    }
  }
}
