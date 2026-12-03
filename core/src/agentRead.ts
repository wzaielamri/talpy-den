// A subagent's own conversation, for Talpy Chat's agent panel (pane.py --conversation CHAT --agent ID): read once when the
// panel opens or is seen again, then as its file changes, while the panel shows; nothing at all while it's closed or its
// view isn't seen. Each read is the tail of its file (an agent's file reaches 12 MB), as a chat's is.
// - This computer's: pane.py waits on its file (--wait, inotify) and answers the moment it changes, as a chat's watcher
//   does (chatRead.ts); three failures in a row, a look every 5 s instead.
// - An SSH host's or a container's: its host's watcher watches the chat's own transcript, not its agents' files, so a
//   look every 10 s while it runs (each sends the script there), and at once when the watcher says the chat changed.
// - One that ended (done, stopped, failed): read once, then nothing more till it's seen again.

import type { Backend } from "./agents/claudeCode/backend";
import type { Disposable } from "./events";
import { agentAnswerOf, type AgentConversation } from "./shared/pane";

export const AGENT_LIMIT = 120; // (its newest items, as a chat's first read)
const HOST_LOOK_MS = 10_000;
const LOCAL_LOOK_MS = 5_000;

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
  private failures = 0;
  private disposed = false;
  private call: AbortController | null = null; // (the read or wait on its way: aborted when it's unseen or closed)
  private nap: { timer: NodeJS.Timeout; done: () => void } | null = null;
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

  // An SSH host's watcher says the chat changed there: a look now
  poke(): void {
    if (!this.disposed && this.seen) this.wake();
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
      const timer = setTimeout(() => ((this.nap = null), done()), ms);
      timer.unref?.();
      this.nap = { timer, done };
    });
  }

  private async loop(): Promise<void> {
    if (this.looping) return;
    this.looping = true;
    try {
      while (this.seen && !this.disposed) {
        const wait = !this.host && !!this.stamp && !this.ended && this.failures < 3;
        const call = new AbortController();
        this.call = call;
        const asked = Date.now();
        const r: Record<string, any> = await this.deps.backend.pane([
          "--conversation", this.chatId, "--agent", this.agentId, "--limit", String(AGENT_LIMIT),
          ...(this.stamp ? ["--if-changed", this.stamp] : []), ...(wait ? ["--wait", "50"] : []),
          ...(this.deps.profileDir ? ["--profile", this.deps.profileDir] : []),
          ...(this.host ? ["--host", this.host] : this.deps.configDirArgs()),
        ], wait ? 70_000 : this.host ? 60_000 : 30_000, call.signal).catch((e: unknown) => ({ ok: false, message: e instanceof Error ? e.message : String(e) }));
        if (this.call === call) this.call = null;
        if (this.disposed) return;
        if (call.signal.aborted) continue; // (unseen meanwhile: the loop ends, or goes on if it's seen again)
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
        if (this.ended) return; // (it ended: read again when it's seen again)
        // (this computer's, watched: on at once, an answer at once paced, a change the next ask a moment later, nothing new
        // in 5 s, never again and again; a host's, a failure or no watching: a look later)
        const spent = Date.now() - asked;
        if (!r.ok || this.host || this.failures >= 3) await this.sleep(this.host ? HOST_LOOK_MS : LOCAL_LOOK_MS);
        else if (wait && spent < 250) await this.sleep(changed ? 250 - spent : LOCAL_LOOK_MS);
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
