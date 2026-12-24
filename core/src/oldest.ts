// Allow the Oldest Prompt and Deny the Oldest Prompt (keys and commands): the permission prompt of the chat that has
// waited longest, whatever its agent, among those the dashboard shows as needing you. Claude's on this computer are
// answered by pane.py --oldest (through the hook), another agent's through the agents' host, with its own choice.

import type { AcpHost } from "./agents/acp/host";
import { chatRef } from "./notify";
import { agentNameOf, needsYou } from "./shared/model";
import type { ChatRef, Group, Session } from "./shared/types";

// A prompt there for less than this isn't one a key answers: you may not have seen it yet (pane.py PROMPT_SETTLE_MS)
export const PROMPT_SETTLE_MS = 2000;

export interface OldestAsk {
  // the other agents' permission prompt that has waited longest, on any machine
  found: { session: Session; host?: string } | null;
  // none found, why: one just came, or only a question or a link waits, which takes more than a yes or a no
  why: "" | "young" | "question";
  held: string[]; // the requests of Claude's chats here that you put aside (pane.py --skip)
}

// here: this computer's groups; agents: each machine's agents' groups ("": this computer), their holds on their rows
export function oldestAsk(here: readonly Group[], agents: ReadonlyMap<string, readonly Group[]>, now: number): OldestAsk {
  const out: OldestAsk = { found: null, why: "", held: [] };
  for (const g of here) for (const s of g.sessions) if (s.held && s.permission?.request) out.held.push(s.permission.request);
  for (const [machine, groups] of agents) for (const g of groups) for (const s of g.sessions) {
    if (!needsYou(s) || s.permission?.answer !== "acp") continue;
    if (s.reason === "question") out.why ||= "question";
    else if (now - Math.max(s.since ?? now, s.permission.frontAt ?? 0) < PROMPT_SETTLE_MS) out.why = "young";
    else if (!out.found || s.since! < out.found.session.since!) out.found = { session: s, ...(machine ? { host: machine } : {}) };
  }
  if (out.found) out.why = "";
  return out;
}

// pane: pane.py's answer (none: no prompt of Claude's it can answer has waited longer); open: a chat to look at
export async function answerOldest(ask: OldestAsk, decision: "allow" | "deny", o: {
  pane(args: string[]): Promise<Record<string, unknown>>; agents: AcpHost | undefined; open(chat: ChatRef): void;
}): Promise<{ ok: boolean; message: string }> {
  const { found } = ask;
  const r = await o.pane(["--oldest", decision, ...(found ? ["--before", String(found.session.since)] : []), ...ask.held.flatMap((id) => ["--skip", id])]);
  if (!r.none || (!found && !ask.why)) return { ok: r.ok === true, message: String(r.message ?? "") };
  if (!found) return { ok: false, message: ask.why === "young" ? "A prompt just came: look at it first" : "A question waits: answer it in its chat" };
  const { session: s, host } = found, p = s.permission!;
  const choices = (p.options ?? []).filter((x) => x.kind === (decision === "allow" ? "allow_once" : "reject_once"));
  if (choices.length !== 1 || !p.request) {
    o.open(chatRef(s, host));
    return { ok: false, message: `${s.name} has waited longest, but ${agentNameOf(s)} offers no single choice to ${decision} it once: pick one in its chat` };
  }
  const said = o.agents?.answer(p.request, choices[0].id, undefined, chatRef(s, host)) ?? { ok: false, message: "This chat isn't open anymore." };
  return said.ok ? { ok: true, message: `${s.name}: ${choices[0].label} · ${p.line}` } : said;
}
