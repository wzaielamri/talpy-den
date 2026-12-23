// The agents' host as Talpy Chat reads and drives it (agents/acp/read.ts, agents/acp/driver.ts): one chat's view, its
// changed events, who shows it, and what it was asked (sends, stops, answers, settings), each answered as told; its queue
// (queue: what waits, as you wrote it; back: what was handed back), taken back as the host's are.

import { newChatState, type AcpChatState } from "../../src/agents/acp/chat";
import type { AcpAsk, AcpAskOption, AcpChatView, AcpHost, AgentOffers, HostEvent } from "../../src/agents/acp/host";
import { chatKeyOf } from "../../src/agents/acp/ids";
import { HERE, type Machine } from "../../src/agents/acp/machine";
import type { AcpAgentId } from "../../src/agents";
import { Emitter } from "../../src/events";

export const AGENT_T0 = 1_800_000_000_000;

// A permission prompt's four choices, the agent's own ids and names
export const CHOICES: AcpAskOption[] = [
  { id: "yes", label: "Yes", kind: "allow_once" },
  { id: "always", label: "Yes, always", kind: "allow_always" },
  { id: "no", label: "No", kind: "reject_once" },
  { id: "never", label: "No, never", kind: "reject_always" },
];

export function offersWith(o: Partial<AgentOffers> = {}): AgentOffers {
  return { load: true, resume: false, list: false, close: false, delete: false, title: false, image: false, authStatus: false, logout: false, authMethods: [], agentInfo: null, ...o };
}

export function askOf(id: string, chatKey: string, o: Partial<AcpAsk> = {}): AcpAsk {
  return { id, chatKey, toolCallId: "t1", title: "Run npm test", kind: "execute", options: CHOICES, diff: [], command: "npm test", at: AGENT_T0, ...o };
}

export type Asked =
  | ["send", string, string, { mime: string; data: string }[]]
  | ["send", string, string, { mime: string; data: string }[], string]
  | ["cancel", string]
  | ["stopAndSend", string]
  | ["answer", string, string | null, ...unknown[]]
  | ["setConfig", string, string, string | boolean];

export class FakeAgents {
  private readonly emitter = new Emitter<HostEvent>();
  readonly events = this.emitter.event;
  readonly asked: Asked[] = [];
  readonly shows: string[] = [];
  readonly files: string[] = []; // (the links the messages went with)
  readonly state: AcpChatState;
  readonly view: AcpChatView;
  // what send answers (the host's own words: queued, a launch that needs your yes first)
  sendAnswer: { ok: boolean; queued: boolean; message: string } = { ok: true, queued: false, message: "" };
  // (what waits, as you wrote each: the view's queued is what goes; what was handed back)
  readonly queue: { text: string; draft: string }[] = [];
  readonly back: string[] = [];
  closed = false; // (out of the host's list, as a closed chat: what it handed back still taken by its key)

  constructor(o: { sessionId?: string; agent?: AcpAgentId; machine?: Machine; offers?: AgentOffers | null; asks?: AcpAsk[] } = {}) {
    const sessionId = o.sessionId ?? "g1", agent = o.agent ?? "acp:gemini", machine = o.machine ?? HERE;
    this.state = newChatState(sessionId, "/w/app", AGENT_T0);
    this.state.state = "idle";
    this.view = { key: chatKeyOf(machine, agent, sessionId), machine, agent, chatId: sessionId, state: this.state, asks: o.asks ?? [],
                  queued: [], handedBack: 0, process: "running", offers: o.offers === undefined ? offersWith() : o.offers };
  }

  get key(): string {
    return this.view.key;
  }
  get host(): AcpHost {
    return this as unknown as AcpHost;
  }
  keepsNames(): boolean {
    return false;
  }
  chat(key: string): AcpChatView | undefined {
    return key === this.view.key && !this.closed ? this.viewNow() : undefined;
  }
  chats(): AcpChatView[] {
    return this.closed ? [] : [this.viewNow()];
  }
  private viewNow(): AcpChatView {
    return { ...this.view, asks: [...this.view.asks], queued: this.queue.map((q) => q.text), handedBack: this.back.length };
  }
  // A message queued (as the host does while the agent works), or what waits handed back (a Stop, the agent's end)
  queues(text: string, draft = text): void {
    this.queue.push({ text, draft });
    this.changed();
  }
  handsBack(): void {
    this.back.push(...this.queue.splice(0).map((q) => q.draft));
    this.changed();
  }
  unqueue(key: string): string[] {
    if (key !== this.view.key) return [];
    const taken = [...this.back.splice(0), ...this.queue.splice(0).map((q) => q.draft)];
    if (taken.length) this.changed();
    return taken;
  }
  // (a send's message whose window went: kept as one handed back)
  keep(key: string, draft: string): void {
    if (key !== this.view.key || !draft.trim()) return;
    this.back.push(draft);
    this.changed();
  }
  takeBack(key: string): string[] {
    if (key !== this.view.key || !this.back.length) return [];
    const taken = this.back.splice(0);
    this.changed();
    return taken;
  }
  showing(key: string) {
    this.shows.push(key);
    return { dispose: () => void this.shows.push(`-${key}`) };
  }
  changed(): void {
    this.emitter.fire({ type: "changed", chatKey: this.view.key });
  }
  async send(key: string, text: string, pictures: { mime: string; data: string }[] = [], draft = text, _how?: unknown, files: { uri: string; name: string }[] = []) {
    this.asked.push(draft === text ? ["send", key, text, pictures] : ["send", key, text, pictures, draft]);
    this.files.push(...files.map((f) => f.uri));
    if (this.sendAnswer.ok && this.sendAnswer.queued) this.queues(text, draft);
    return this.sendAnswer;
  }
  async cancel(key: string): Promise<void> {
    this.asked.push(["cancel", key]);
  }
  async stopAndSend(key: string): Promise<void> {
    this.asked.push(["stopAndSend", key]);
  }
  answer(askId: string, optionId: string | null, answers?: unknown): { ok: boolean; message: string } {
    this.asked.push(["answer", askId, optionId, ...(answers === undefined ? [] : [answers])]);
    if (!this.view.asks.some((a) => a.id === askId)) return { ok: false, message: "Already answered" };
    this.view.asks = this.view.asks.filter((a) => a.id !== askId);
    return { ok: true, message: "" };
  }
  async setConfig(key: string, id: string, value: string | boolean): Promise<{ ok: boolean; message: string }> {
    this.asked.push(["setConfig", key, id, value]);
    return { ok: true, message: "" };
  }
}
