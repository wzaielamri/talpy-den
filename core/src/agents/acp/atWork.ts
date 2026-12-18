// The coding agents' chats at work, for Quit (session.ts: the app's Quit asks the core about them first; app/trayHost.ts
// quitWithAgents), loaded once the agents' host is made (its code is the agents': a window that never used an agent
// asks nothing)

import type { AgentsBusy } from "../../session";
import type { AcpChatView, AcpHost } from "./host";

// The chats at work of the agents' host (none: not made, or ended), counted, and each one stopped (AcpHost.cancel: a
// waiting one's asks answered cancelled, then the turn's stop; one whose message is about to go, as it opens, handed
// back to Talpy Chat's box, so no turn starts; the host and the other chats left as they are). One about to start a turn
// counts as working: Quit asks then, not after a turn it didn't say of has begun
function atWork(host: Pick<AcpHost, "chats"> | undefined): { working: string[]; waiting: string[] } {
  const working: string[] = [];
  const waiting: string[] = [];
  for (const c of host?.chats() ?? []) {
    const as = atWorkAs(c);
    if (as === "working") working.push(c.key);
    else if (as === "waiting") waiting.push(c.key);
  }
  return { working, waiting };
}
// (a chat of the agents' host, for Quit: working on a turn, or about to start one (toGo); waiting for you; else none)
function atWorkAs(c: AcpChatView): "working" | "waiting" | null {
  return c.state.state === "working" ? "working" : c.state.state === "waiting" ? "waiting" : c.toGo ? "working" : null;
}
export function agentsBusyOf(host: Pick<AcpHost, "chats"> | undefined): AgentsBusy {
  const { working, waiting } = atWork(host);
  return { working: working.length, waiting: waiting.length };
}
export async function stopAgentsOf(host: Pick<AcpHost, "chats" | "cancel"> | undefined): Promise<void> {
  const { working, waiting } = atWork(host);
  await Promise.all([...working, ...waiting].map((key) => host!.cancel(key).catch(() => undefined)));
}

// Quit's check (the view's agentsAtWork) as the agents' host tells each chat's change: a chat that begins or ends being
// at work though no row the dashboard shows changes (a message queued as the chat opens: toGo) is told (changed: the
// window shown again), once the host is done with the change (one for a burst). Each change reads its own chat alone
export class AtWorkWatch {
  private heard?: { host: AcpHost; listener: { dispose(): void } };
  private soon = false;

  constructor(private readonly changed: () => void) {}

  // The host to hear (the session's, once made): one made since, none once it ended
  hear(agents: AcpHost | undefined): void {
    if (agents === this.heard?.host) return;
    this.heard?.listener.dispose();
    this.heard = undefined;
    if (!agents) return;
    const keys = new Set(agents.chats().flatMap((c) => (atWorkAs(c) ? [c.key] : [])));
    const listener = agents.events((e) => {
      if (e.type !== "changed") return;
      const was = keys.size > 0;
      const c = agents.chat(e.chatKey);
      if (c && atWorkAs(c)) keys.add(e.chatKey);
      else keys.delete(e.chatKey);
      if (was === keys.size > 0 || this.soon) return;
      this.soon = true;
      setImmediate(() => {
        this.soon = false;
        if (this.heard?.host === agents) this.changed();
      });
    });
    this.heard = { host: agents, listener };
  }

  dispose(): void {
    this.heard?.listener.dispose();
    this.heard = undefined;
  }
}
