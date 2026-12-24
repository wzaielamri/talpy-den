// Talpy Chat driving a coding agent's chat (ChatDriver): your message, Stop, an answer to what it asks, one of its
// settings, its box's / list and what waits for its turn's end, each through the ACP host (host.ts), which keeps the
// chat in memory. Nothing here runs pane.py: a claude-acp chat has the id of the Claude chat it is, and pane.py would act
// on that one.
// - A message goes as Talpy Chat's box sends it (auto, Enter): sent now, or queued while the agent works (the host's
//   words say so). A / command of the agent's goes as you typed it, which is how ACP agents take them; an @path as
//   text, with a link to that file beside it (panes.ts fileLinks). Claude's other ways (copy, its panel, take over, the
//   background): refused.
//   Pictures go with it only to an agent that takes them (its promptCapabilities.image: the host's rule).
// - A message the host didn't send (its agent must start again and can't, or its command needs your yes first) is
//   said, with the host's words: Talpy Chat puts it back in the box. One queued can be taken back (unqueue); one the
//   host handed back (a Stop, a failed turn, the agent's end) goes back to the box too (handedBack), never to the agent
//   unasked.
// - An answer goes to the ask shown, by its id, only while it's still asked (as Claude's are checked); the first
//   answer wins there (the host's rule, the notifications' buttons answer through it too). "pick" is one of the
//   agent's own choices by its id; Allow, Always Allow and Deny (older buttons, keys) the first choice of their kind;
//   a form's answers accept it, Deny declines it; a link's Deny cancels it.
// - The core loads this only as the first agent's chat is driven (chatPanes.ts driverOf).

import { registryIdOf, type AcpAgentId } from "../../agents";
import { NOTHING_TO_STOP, type ChatDriver, type FileLink, type Picture } from "../../chatDriver";
import type { Disposable } from "../../events";
import { shortLine } from "../../shared/model";
import type { CommandOffer, Offers, SendHow, SendResult } from "../../shared/pane";
import { ACP_OPTION, type Answers, type AskShown, type ChatRef, type Decision } from "../../shared/types";
import { agentInfo } from "../info";
import type { AcpAsk, AcpAskOption, AcpChatView, AcpHost, OpenHow } from "./host";
import { MODE_OPTION, shownOptions } from "./chat";
import { ownKeyOf } from "./ids";
import { machineKey } from "./machine";

const GONE = "This chat isn't open anymore.";
const NO_AGENTS = "Coding agents aren't available here.";
const ANSWERED = "That prompt was already answered.";
const NOT_A_CHOICE = "That isn't one of this prompt's choices."; // (the host's words)
const NO_ANSWERS = "Choose your answers first.";
const ABOUT_CHARS = 100; // a command's description in the / list (pane.py's)
const HISTORY_MAX = 200; // your earlier messages ↑ goes through (pane.py's COMPLETE_HISTORY_MAX)

// The kind of choice each of Claude's answers picks among an agent's
const KIND_OF: Partial<Record<Decision, AcpAskOption["kind"]>> = { allow: "allow_once", always: "allow_always", deny: "reject_once" };

/** The agents' host, or none in this window (its chats refused, saying so); how: the window's way to ask you first,
 * where a message opens its chat again (AcpHost.send) */
export function acpDriverOf(host: AcpHost | undefined, how: OpenHow = {}): ChatDriver {
  return host ? new AcpDriver(host, how) : new NoAgents();
}

export class AcpDriver implements ChatDriver {
  constructor(private readonly host: AcpHost, private readonly how: OpenHow = {}) {}

  name(chat: ChatRef): string {
    return nameOf(chat);
  }

  // (as the host has it: an agent that hasn't said yet, a chat still opening, may take them)
  takesPictures(chat: ChatRef): boolean {
    const offers = this.viewOf(chat)?.offers;
    return !offers || offers.image;
  }

  folder(chat: ChatRef): string {
    return this.viewOf(chat)?.state.cwd || (chat.cwd ?? "");
  }

  async send(chat: ChatRef, text: string, pictures: Picture[], o: { how?: SendHow; draft?: string; files?: FileLink[] } = {}): Promise<SendResult> {
    const how = o.how ?? "auto";
    if (how !== "auto" && how !== "enter") return { ok: false, message: `Not available for ${nameOf(chat)}.` };
    const v = this.viewOf(chat);
    if (!v) return { ok: false, message: GONE };
    const r = await this.host.send(v.key, text, pictures, o.draft ?? text, this.how, o.files);
    if (!r.ok) return { ok: false, message: r.message };
    // (queued: the line under the box says so; it goes into the chat as the agent's turn ends)
    return r.queued ? { ok: true, message: r.message } : { ok: true, message: "", went: true };
  }

  async interrupt(chat: ChatRef): Promise<{ ok: boolean; message: string }> {
    const v = this.viewOf(chat);
    if (!v) return { ok: false, message: GONE };
    if (v.state.state !== "working" && v.state.state !== "waiting") return { ok: false, message: NOTHING_TO_STOP };
    await this.host.cancel(v.key);
    return { ok: true, message: "" };
  }

  async stopAndSend(chat: ChatRef): Promise<{ ok: boolean; message: string }> {
    const v = this.viewOf(chat);
    if (!v) return { ok: false, message: GONE };
    await this.host.stopAndSend(v.key);
    return { ok: true, message: "" };
  }

  async answer(chat: ChatRef, decision: Decision, shown: AskShown | null, answers?: Answers): Promise<{ ok: boolean; message: string; changed?: boolean; rejected?: boolean }> {
    const v = this.viewOf(chat);
    if (!v) return { ok: false, message: GONE };
    const ask = shown?.request ? v.asks.find((a) => a.id === shown.request) : undefined;
    if (!ask) return { ok: false, message: ANSWERED, ...(v.asks.length ? { changed: true } : {}) };
    const pick = choiceOf(ask, decision, answers);
    if ("message" in pick) return { ok: false, message: pick.message };
    const r = this.host.answer(ask.id, pick.option, pick.answers);
    const no = pick.option === null || pick.option === "decline" || !!ask.options.find((x) => x.id === pick.option)?.kind.startsWith("reject");
    return r.ok && no ? { ...r, rejected: true } : r;
  }

  // id: one of the chat's settings, by its id (the page's pickers), else by its kind (Claude's /model and /effort
  // pickers: "model", "thought_level")
  async setOption(chat: ChatRef, id: string, value: string | boolean): Promise<{ ok: boolean; message: string }> {
    const v = this.viewOf(chat);
    if (!v) return { ok: false, message: GONE };
    const config = shownOptions(v.state);
    const byKind = config.filter((o) => o.category === id);
    const o = config.find((x) => x.id === id) ?? (byKind.length === 1 ? byKind[0] : undefined);
    if (!o) return { ok: false, message: `${nameOf(chat)} has no such setting.` };
    const fits = o.type === "boolean" ? typeof value === "boolean" : typeof value === "string" && !!o.options?.some((c) => c.value === value);
    if (!fits) return { ok: false, message: `That isn't one of ${o.name}'s choices.` };
    // (its session modes' list: session/set_mode)
    if (o.id === MODE_OPTION && !v.state.config.some((x) => x.id === MODE_OPTION)) return this.host.setMode(v.key, value as string);
    return this.host.setConfig(v.key, o.id, value);
  }

  // Its box's offers of its own: the agent's / commands (sent as typed: none has a run of Claude's) and your earlier
  // messages in this chat (newest first, each once)
  offers(chat: ChatRef): Offers {
    const v = this.viewOf(chat);
    if (!v) return { commands: [], files: [], history: [] };
    const kind = nameOf(chat);
    const commands: CommandOffer[] = v.state.commands.map((c) => ({ name: `/${c.name}`, about: shortLine(c.description, ABOUT_CHARS), kind }))
      .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
    const history: string[] = [];
    const seen = new Set<string>();
    for (let i = v.state.entries.length - 1; i >= 0 && history.length < HISTORY_MAX; i--) {
      const e = v.state.entries[i];
      if (e.kind !== "you" || !e.text.trim() || seen.has(e.text)) continue;
      seen.add(e.text);
      history.push(e.text);
    }
    return { commands, files: [], history };
  }

  queued(chat: ChatRef): string[] {
    return this.viewOf(chat)?.queued ?? [];
  }

  unqueue(chat: ChatRef): string[] {
    const v = this.viewOf(chat);
    return v ? this.host.unqueue(v.key) : [];
  }

  // (a chat closed since: what it handed back, by its row's key)
  handedBack(chat: ChatRef): string[] {
    const v = this.viewOf(chat);
    if (v) return v.handedBack ? this.host.takeBack(v.key) : [];
    const key = ownKeyOf(chat.key, chat.host, chat.profileDir);
    return key ? this.host.takeBack(key) : [];
  }

  // (a chat closed since: by its row's key)
  keepBack(chat: ChatRef, draft: string): void {
    this.host.keep(this.viewOf(chat)?.key ?? ownKeyOf(chat.key, chat.host, chat.profileDir), draft);
  }

  // (as the host says the chat changed: fn only when what waits, or what was handed back, did)
  onQueue(chat: ChatRef, fn: () => void): Disposable {
    const first = this.viewOf(chat);
    const key = first?.key ?? ownKeyOf(chat.key, chat.host, chat.profileDir);
    let was = queueOf(first);
    return this.host.events((e) => {
      if (e.type !== "changed" || e.chatKey !== key) return;
      const now = queueOf(this.host.chat(key));
      if (now === was) return;
      was = now;
      fn();
    });
  }

  // The host's chat of a chat Talpy Chat has: by its row's key, else by its agent, machine and id; on the row's own
  // machine alone (another machine's row can have any key it likes)
  private viewOf(chat: ChatRef): AcpChatView | undefined {
    const key = ownKeyOf(chat.key, chat.host, chat.profileDir), v = key ? this.host.chat(key) : undefined;
    if (v) return v;
    const agent = chat.profileDir as AcpAgentId, id = chat.chatId || chat.sessionId, machine = chat.host ?? "";
    return this.host.chats().find((c) => c.agent === agent && c.chatId === id && machineKey(c.machine) === machine);
  }
}

// Where there's no agents' host (none in this window, or the core is ending): each of its chats refused, saying so
class NoAgents implements ChatDriver {
  name = (chat: ChatRef): string => registryIdOf(chat.profileDir as AcpAgentId);
  takesPictures = (): boolean => true;
  folder = (chat: ChatRef): string => chat.cwd ?? "";
  send = async (): Promise<SendResult> => ({ ok: false, message: NO_AGENTS });
  interrupt = async () => ({ ok: false, message: NO_AGENTS });
  stopAndSend = async () => ({ ok: false, message: NO_AGENTS });
  answer = async () => ({ ok: false, message: NO_AGENTS });
  setOption = async () => ({ ok: false, message: NO_AGENTS });
  offers = (): Offers => ({ commands: [], files: [], history: [] });
  queued = (): string[] => [];
  unqueue = (): string[] => [];
  handedBack = (): string[] => [];
  keepBack = (): void => undefined;
  onQueue = (): Disposable => ({ dispose() {} });
}

// What waits in a chat, and how many were handed back, as one string (onQueue's: whether it changed)
function queueOf(v: AcpChatView | undefined): string {
  return v ? `${v.handedBack}\u0000${v.queued.join("\u0000")}` : "";
}

// The agent's name, as the registry has it ("Gemini CLI")
function nameOf(chat: ChatRef): string {
  return agentInfo(chat.profileDir as AcpAgentId).name;
}

// What an answer picks of an ask: one of its choices (null: cancelled, a link's Deny), with a form's answers; else why
// it can't be one
function choiceOf(ask: AcpAsk, decision: Decision, answers?: Answers): { option: string | null; answers?: Answers } | { message: string } {
  if (decision === "pick") {
    const id = answers?.[ACP_OPTION]?.[0];
    return typeof id === "string" && ask.options.some((o) => o.id === id) ? { option: id } : { message: NOT_A_CHOICE };
  }
  if (ask.questions) {
    if (decision === "deny") return { option: "decline" };
    if (decision !== "answer") return { message: NOT_A_CHOICE };
    return answers && Object.keys(answers).length ? { option: "accept", answers } : { message: NO_ANSWERS };
  }
  if (ask.url && decision === "deny") return { option: null };
  const kind = KIND_OF[decision];
  const o = kind && ask.options.find((x) => x.kind === kind);
  return o ? { option: o.id } : { message: NOT_A_CHOICE };
}
