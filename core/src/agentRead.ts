// A subagent's own conversation, for Talpy Chat's agent panel (pane.py --conversation CHAT --agent ID): read once when the
// panel opens or is seen again, then as its file changes, while the panel shows; nothing at all while it's closed or its
// view isn't seen. Each read is the tail of its file (an agent's file reaches 12 MB), as a chat's is.
// - This computer's: pane.py waits on its file (--wait, inotify) and answers the moment it changes, as a chat's watcher
//   does (chatRead.ts); three failures in a row, a look every 5 s instead.
// - An SSH host's or a container's: its host's watcher watches the chat's own transcript, not its agents' files, so a
//   look every 10 s while it runs (each sends the script there), and sooner when the watcher says the chat changed, paced
//   as a chat's read paces what its host says was written (chatRead.ts loadWritten): live.py says so up to every 0.4 s
//   while Claude works, so a look comes no sooner than 5 s, or twice as long as the last read took, after the last one
//   began, the last change of a burst too.
// - One that ended (done, stopped, failed): read once, then nothing more till it's seen again. So is one the dashboard
//   lists as ended, or whose chat's session is gone (listed): a chat that ended mid-run leaves its file saying it runs.

import type { Backend } from "./agents/claudeCode/backend";
import type { Disposable } from "./events";
import { agentAnswerOf, type AgentConversation } from "./shared/pane";

export const AGENT_LIMIT = 120; // (its newest items, as a chat's first read)
// (its looks: a host's while it runs, this computer's with no wait on its file; the least gap between a host's reads its
// watcher brings about. A test's own, set and put back)
export const agentTimes = { hostLookMs: 10_000, localLookMs: 5_000, writtenGapMs: 5_000 };

export interface AgentReadDeps {
  backend: Pick<Backend, "pane">;
  configDirArgs(): string[];
  profileDir: string;
  show(answer: AgentConversation): void;
}

export class AgentRead implements Disposable {
  private stamp = "";
  private seen = false;
  private looping = false;
  private ended = false; // (its last answer said it ended: nothing waited for)
  private over = false; // (the dashboard lists it as ended, or its chat's session is gone: listed)
  private waiting = false; // (the call on its way waits on its file)
  private failures = 0;
  private disposed = false;
  private call: AbortController | null = null; // (the read or wait on its way: aborted when it's unseen or closed)
  private nap: { timer: NodeJS.Timeout; done: () => void; until: number } | null = null;
  private readAt = 0; // (when the last read began, and how long it took: a host's pace)
  private lastReadMs = 0;
  private due = 0; // (a host's watcher said the chat changed during a read: a look at this moment, once it's done)
  last: AgentConversation | null = null;

  constructor(readonly host: string, readonly chatId: string, readonly agentId: string, private readonly deps: AgentReadDeps) {}

  // Its panel seen or not (opened, its view shown or hidden): seen, read now and on; unseen, whatever waits ends
  viewChanged(seen: boolean): void {
    if (this.disposed || seen === this.seen) return;
    this.seen = seen;
    if (seen) {
      if (this.last) this.deps.show(this.last); // (what it had, at once; the read says what's new)
      void this.loop();
      return;
    }
    this.call?.abort();
    this.wake();
  }

  // An SSH host's watcher says the chat changed there: a look, once the gap since the last read began is over (at once
  // if it is; during a read, once it's done and the gap is over); nothing while it ended, isn't seen or is closed
  poke(): void {
    if (this.disposed || !this.seen || this.ended || !this.looping) return;
    const at = this.readAt + Math.max(agentTimes.writtenGapMs, 2 * this.lastReadMs);
    const n = this.nap;
    if (!n) {
      this.due = this.due ? Math.min(this.due, at) : at;
      return;
    }
    if (at <= Date.now()) this.wake();
    else if (at < n.until) this.napTill(at);
  }

  // As the dashboard lists it now (its chat's Pane, at each state): not at work (done, failed, stopped as its chat's
  // session ended, or that session gone), read a last time now (a wait on its file or a nap ends) and no more, whatever
  // its own file says; at work again after that (the main chat sent it a message, or its host is back), read on
  listed(running: boolean): void {
    if (this.disposed || running !== this.over) return;
    this.over = !running;
    if (this.over) {
      if (this.waiting) this.call?.abort();
      this.wake();
      return;
    }
    this.ended = false;
    if (this.seen) void this.loop();
  }

  private wake(): void {
    const n = this.nap;
    if (!n) return;
    this.nap = null;
    clearTimeout(n.timer);
    n.done();
  }

  private sleep(ms: number): Promise<void> {
    return new Promise<void>((done) => {
      this.nap = { timer: undefined as unknown as NodeJS.Timeout, done, until: 0 };
      this.napTill(Date.now() + ms);
    });
  }

  // (the nap on its way ends at that moment instead)
  private napTill(until: number): void {
    const n = this.nap;
    if (!n) return;
    clearTimeout(n.timer);
    n.until = until;
    n.timer = setTimeout(() => ((this.nap = null), n.done()), Math.max(0, until - Date.now()));
    n.timer.unref?.();
  }

  private async loop(): Promise<void> {
    if (this.looping) return;
    this.looping = true;
    try {
      while (this.seen && !this.disposed) {
        const wait = !this.host && !!this.stamp && !this.ended && !this.over && this.failures < 3;
        const call = new AbortController();
        this.call = call;
        this.waiting = wait;
        const asked = Date.now();
        this.readAt = asked;
        this.due = 0; // (this read covers what was said before it)
        const r: Record<string, any> = await this.deps.backend.pane([
          "--conversation", this.chatId, "--agent", this.agentId, "--limit", String(AGENT_LIMIT),
          ...(this.stamp ? ["--if-changed", this.stamp] : []), ...(wait ? ["--wait", "50"] : []),
          ...(this.deps.profileDir ? ["--profile", this.deps.profileDir] : []),
          ...(this.host ? ["--host", this.host] : this.deps.configDirArgs()),
        ], wait ? 70_000 : this.host ? 60_000 : 30_000, call.signal).catch((e: unknown) => ({ ok: false, message: e instanceof Error ? e.message : String(e) }));
        if (this.call === call) this.call = null;
        if (this.disposed) return;
        if (call.signal.aborted) continue; // (unseen meanwhile: the loop ends, or goes on if it's seen again)
        if (!wait) this.lastReadMs = Date.now() - asked;
        const changed = r.ok && !r.unchanged;
        if (changed) {
          const answer = agentAnswerOf({ ...r, agentId: this.agentId });
          if (answer) {
            this.failures = 0;
            this.stamp = typeof r.stamp === "string" ? r.stamp : "";
            this.ended = answer.agent?.status !== "running";
            this.last = answer;
            this.deps.show(answer);
          }
        } else if (r.ok) this.failures = 0;
        else {
          this.failures += 1;
          const answer: AgentConversation = { ok: false, agentId: this.agentId, message: String(r.message ?? ""), ...(r.missing === true ? { missing: true } : {}) };
          if (!this.last?.ok || r.missing) {
            this.last = answer;
            this.deps.show(answer);
          }
          if (r.missing) return; // (no such agent: nothing to wait for)
        }
        if (this.ended || this.over) return; // (it ended: read again when it's seen again)
        // (this computer's, watched: on at once, an answer at once paced, a change the next ask a moment later, nothing new
        // in 5 s, never again and again; a host's, a failure or no watching: a look later, a host's sooner when its watcher
        // said the chat changed meanwhile, paced)
        const spent = Date.now() - asked;
        if (this.host) await this.sleep(Math.min(agentTimes.hostLookMs, this.due ? this.due - Date.now() : Infinity));
        else if (!r.ok || this.failures >= 3) await this.sleep(agentTimes.localLookMs);
        else if (wait && spent < 250) await this.sleep(changed ? 250 - spent : agentTimes.localLookMs);
      }
    } finally {
      this.looping = false;
    }
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.seen = false;
    this.call?.abort();
    this.wake();
  }
}
