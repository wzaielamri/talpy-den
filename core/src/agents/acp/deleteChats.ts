// The chats of the coding agents besides Claude Code, deleted for good: the old ones on a machine (Delete Old Chats…, and
// once a day where Old chats has a limit: core/src/oldChats.ts), or one you picked (Delete This Chat… in its menu).
// - What's there, and what may go, cleanup.py says on that machine (--others, --free): never one you starred, one that's
//   open (in any window: openedChats.ts), at work, used or opened since, nor one whose store or whose list of what's kept
//   can't be read. It looks again right before each: at most LOOK_MS before the agent is asked (a host's look: its answer,
//   and HOST_LOOK_MS since it was asked for), and what it went by is as it was: its stamp, and in a run here the chat's own
//   files, or its agent's database (which each delete changes: a look for each chat then). A run goes by the choice it
//   began with (--choice): it ends once a later one keeps chats longer.
//   askedOf is the only place an agent is asked to delete one, and each ask is on such a word of cleanup.py's (Guard).
// - Gemini CLI's, pi's and Codex's go there too (--delete-chats). The others' only their agent deletes (ACP's
//   session/delete, on a process of Talpy Den's as its chats have one): one you added, started as you allowed it.
// - An agent's yes proves nothing: a chat counts once its store no longer has it. Talpy Den's own record of it goes then.

import * as fs from "node:fs";
import * as path from "node:path";
import { acpId, registryIdOf, type AcpAgentId } from "../../agents";
import { hostLabel } from "../../shared/model";
import { type AgentRun, type AgentsRun, cantDeleteText, keepsText, saidBy, staysText, STORES, storeOf, unofferedText } from "../../shared/oldChats";
import { agentInfo } from "../info";
import type { AcpHost } from "./host";
import { chatIdOf, chatKeyOf } from "./ids";
import { machineOf } from "./machine";
import type { Launch } from "./registry";
import type { KnownChat } from "./rows";

const LOOK_MS = 2000; // (an agent answers a delete in some ms)
const HOST_LOOK_MS = 10000; // (ssh connects first, and a use there isn't seen from here: one that takes longer is made again)
const LOOKS_MAX = 5; // (one the agent takes longer to be ready for, each time: given up)
const BATCH = 25; // chats a look is for
const LEFT_MAX = 2000; // (the chats that stay, told a next call: more don't fit one command line)
const HELPER_MS = 180000;

type Json = Record<string, any> | null;

export interface DeleterPorts {
  cleanup(args: string[], timeoutMs: number): Promise<Json>; // (Backend.cleanup)
  state: string; // Talpy Den's state folder (settings.ts stateDir)
  agents(): AcpHost | undefined; // the agents' host, made for it
  agentsIfMade(): AcpHost | undefined;
  launch(machine: string, agent: AcpAgentId, sessionId?: string): Promise<Launch | null>; // (Dashboard.agentLaunch)
  added(): readonly AcpAgentId[]; // the agents you added
  open(machine: string): readonly string[]; // the chats a window of this core shows there, or its agents have open
  chatOf(machine: string, agent: AcpAgentId, chatId: string): KnownChat | null;
  forget(machine: string, store: string, chatIds: readonly string[]): void; // Talpy Den's records of chats that are gone
}

export interface OneChat { machine: string; agent: AcpAgentId; chatId: string }

const count = (v: unknown): number => (typeof v === "number" && Number.isFinite(v) && v > 0 ? v : 0);
const texts = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);
const objectOf = (v: unknown): Record<string, unknown> => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const messageOf = (e: unknown): string => (e instanceof Error ? e.message : String(e));

const lookOf = (r: Record<string, any>, asked: number): Look => ({ asked, at: Date.now(), stamp: objectOf(r.stamp), files: objectOf(r.files) });
const within = (since: number, ms: number): boolean => Date.now() >= since && Date.now() - since <= ms; // (a clock set back: no)
const timeOf = (file: string): string => {
  try {
    return String(fs.statSync(file, { bigint: true }).mtimeNs);
  } catch {
    return "";
  }
};

const cantStart = (name: string, machine: string) => `Talpy Den can't start ${name} ${machine ? `on ${hostLabel(machine)}` : "here"} to delete its chats`;

// A run stopped as a whole: what's kept there can't be told any more, or a later choice keeps chats longer
class Stopped extends Error {}

// A look at some chats (--free): when it was asked for and answered, and the times of what it went by (cleanup.py's
// kept_stamp, and times_of for each chat)
interface Look { asked: number; at: number; stamp: Record<string, unknown>; files: Record<string, unknown> }

// (one run, or one chat's delete, on a machine at a time, whichever window asked)
const running = new Map<string, Promise<unknown>>();
function inTurn<T>(machine: string, work: () => Promise<T>): Promise<T> {
  const next = (running.get(machine) ?? Promise.resolve()).then(work, work);
  running.set(machine, next);
  void next.catch(() => undefined).then(() => running.get(machine) === next && running.delete(machine));
  return next;
}

export class ChatDeleter {
  constructor(private readonly p: DeleterPorts) {}

  /** The old chats of every such agent on a machine ("": this computer) deleted, those not used for days. choice: the
   * setting's as the run began ("at"). daily: the daily run, which goes by the longest choice for that machine */
  old(machine: string, days: number, choice: number, daily = false): Promise<AgentsRun> {
    const by = ["--choice", String(choice), ...(daily ? ["--daily"] : [])];
    return inTurn(machine, async () => {
      const agents: AgentRun[] = [];
      try {
        const r = await this.ask(["--others", String(days), ...by], machine);
        const added = new Set(this.p.added());
        for (const a of Array.isArray(r.agents) ? r.agents.map(objectOf) : []) {
          const agent = String(a.agent);
          if (!Object.hasOwn(STORES, agent) || (!count(a.chats) && !a.unread)) continue;
          const run: AgentRun = { agent, name: String(a.name || agent), chats: 0, bytes: 0 };
          if (a.unread) run.problem = `The chats can't be read (${String(a.unread)})`;
          else if (keepsText(a.cant as string | undefined, added.has(acpId(agent)))) continue; // (the page says why)
          agents.push(run);
          if (!run.problem) await (STORES[agent] === "agent" ? this.asked(machine, run, ["--days", String(days), ...by], a.ids) : this.there(machine, run, ["--days", String(days), ...by]));
        }
        return { ok: true, agents, ...(r.longer ? { longer: r.longer } : {}) };
      } catch (e) {
        return { ok: false, message: messageOf(e), agents };
      }
    });
  }

  // cleanup.py on the machine: with what's open in Talpy Den there, and the agent's processes that are its own
  private async ask(args: string[], machine: string, o: { agent?: AcpAgentId; stays?: Iterable<string>; one?: true } = {}): Promise<Record<string, any>> {
    const open = o.one ? [] : [...new Set([...this.p.open(machine), ...(o.stays ?? [])])];
    const names = o.agent ? this.names(machine, o.agent) : [];
    const r = await this.p.cleanup([...args, ...(open.length ? ["--open", open.join(",")] : []), ...(names.length ? ["--own", names.join(",")] : []),
      ...(machine ? ["--host", machine] : [])], HELPER_MS);
    if (!r?.ok && !Array.isArray(r?.gone)) throw new Stopped(saidBy(r, machine ? `${hostLabel(machine)} didn't answer` : "The chats couldn't be read"));
    return r!;
  }

  // (OpenCode's: a model server's agent is an OpenCode of Talpy Den's too)
  private names(machine: string, agent: AcpAgentId): string[] {
    const host = this.p.agentsIfMade(), at = machineOf(machine), store = storeOf(registryIdOf(agent));
    if (!host) return [];
    return [...new Set(host.agentsThere(at).filter((a) => a === agent || storeOf(registryIdOf(a)) === store).concat(agent).flatMap((a) => host.namesThere(at, a)))];
  }

  private static stays(run: AgentRun, why: string): void {
    (run.stay ??= {})[why] = (run.stay[why] ?? 0) + 1;
  }

  // Deleted on the machine by cleanup.py, a part at a time
  private async there(machine: string, run: AgentRun, by: string[]): Promise<void> {
    const left = new Set<string>();
    for (;;) {
      const r = await this.ask(["--delete-chats", run.agent, ...by], machine, { agent: acpId(run.agent), stays: left });
      run.chats += count(r.chats);
      run.bytes += count(r.bytes);
      this.p.forget(machine, run.agent, texts(r.gone));
      const why = Object.entries(objectOf(r.why));
      for (const [id, w] of why) {
        left.add(id);
        ChatDeleter.stays(run, String(w));
      }
      if (!r.ok) throw new Stopped(saidBy(r, "The chats couldn't be deleted"));
      if (!r.more || (!count(r.chats) && !why.length) || left.size > LEFT_MAX) return;
    }
  }

  // Deleted by the agent itself: a look at some, those that may go asked for one by one, and whether they're gone with
  // the next look
  private async asked(machine: string, run: AgentRun, by: string[], ids: unknown): Promise<void> {
    const agent = acpId(run.agent);
    const queue = (Array.isArray(ids) ? ids : []).flatMap((x) => (Array.isArray(x) && typeof x[0] === "string" ? [{ sessionId: x[0], cwd: typeof x[1] === "string" ? x[1] : "" }] : []));
    const sent = new Map<string, number>(); // the chats asked for since the last look, and their bytes
    const went = (look: Record<string, any>): Set<string> => {
      const gone = new Set(texts(look.gone));
      for (const [id, size] of sent) {
        if (gone.has(id)) {
          run.chats++;
          run.bytes += size;
        } else ChatDeleter.stays(run, "refused");
      }
      this.p.forget(machine, run.agent, [...gone]);
      sent.clear();
      return gone;
    };
    let stale = 0;
    while (queue.length || sent.size) {
      const batch = run.problem ? [] : queue.splice(0, BATCH).map((c) => ({ ...c, id: chatIdOf(c.sessionId) }));
      if (!batch.length && !sent.size) return;
      const free = (ids: string[], more: string[] = []) => this.ask(["--free", run.agent, ...more, "--chats", ids.join(",")], machine, { agent, ...(more.length ? {} : { one: true }) });
      const asked = Date.now();
      const look = await free([...sent.keys(), ...batch.map((c) => c.id)], by).catch(async (e: unknown) => {
        // (stopped: which of those asked for went is still said)
        if (sent.size) await free([...sent.keys()]).then(went, () => undefined);
        throw e;
      });
      const when = lookOf(look, asked), gone = went(look), may = new Set(texts(look.free)), why = objectOf(look.why), bytes = objectOf(look.bytes);
      while (batch.length) {
        const c = batch[0];
        if (!may.has(c.id)) {
          if (!gone.has(c.id)) ChatDeleter.stays(run, String(why[c.id] ?? "refused"));
          batch.shift();
          continue;
        }
        let began = false;
        try {
          const r = await this.askedOf(machine, agent, run.name, c.sessionId, c.cwd, when, () => (began = !this.p.open(machine).includes(c.id)));
          if (r === "stale") {
            if (++stale > LOOKS_MAX) throw new Error(`${run.name} was in use, or didn't answer in time`);
            break; // (looked at again first)
          }
          stale = 0;
          if (r === "open") ChatDeleter.stays(run, "open");
          else sent.set(c.id, count(bytes[c.id])); // (one it refused too: its store says)
          batch.shift();
        } catch (e) {
          run.problem = messageOf(e);
          if (began) sent.set(c.id, count(bytes[c.id])); // (it didn't answer: it may have deleted it all the same)
          break;
        }
      }
      if (!run.problem) queue.unshift(...batch);
    }
  }

  // The agent asked to delete a chat. "stale": the look that says it may go is too old by now (its process took a while to
  // start), or what stays changed since, so it wasn't asked
  private async askedOf(machine: string, agent: AcpAgentId, name: string, sessionId: string, cwd: string, look: Look, may: () => boolean): Promise<"asked" | "open" | "stale"> {
    const host = this.p.agents(), launch = await this.p.launch(machine, agent, sessionId);
    if (!host || !launch) throw new Error(cantStart(name, machine));
    let stale = false;
    const r = await host.deleteSession(machineOf(machine), agent, launch, sessionId, cwd, () => !(stale = !this.holds(look, chatIdOf(sessionId), machine)) && may());
    if (!r.ok && r.why === "unoffered") throw new Error(unofferedText(name));
    return stale ? "stale" : !r.ok && r.why === "open" ? "open" : "asked";
  }

  private holds(look: Look, id: string, machine: string): boolean {
    const times = Object.entries({ ...look.stamp, ...objectOf(look.files[id]) }); // (whole paths, those)
    return within(look.at, LOOK_MS) && within(look.asked, machine ? HOST_LOOK_MS : LOOK_MS) && Object.keys(look.stamp).length > 0 &&
      times.every(([name, time]) => time === timeOf(path.resolve(this.p.state, name)));
  }

  // ---------------------------------------------------------------- one chat

  /** The question before a chat is deleted (ok), or why it can't be */
  async describe(chat: OneChat): Promise<{ ok: boolean; question: string; message: string }> {
    const { store, name } = ChatDeleter.storeOf(chat.agent);
    const no = (message: string) => ({ ok: false, question: "", message });
    if (STORES[store] === undefined || STORES[store] === "never") return no(cantDeleteText(store, name));
    const look = await this.look(chat, store, ["--look"]);
    if (look.gone) return { ok: true, question: `Talpy Den didn't find this chat among ${name}'s. Remove it from the lists here?`, message: "" };
    const mine = this.inHost(chat);
    if (look.why && !(mine && (look.why === "open" || look.why === "work"))) return no(staysText(look.why, name));
    const atWork = !!mine && (mine.state.state === "working" || mine.state.state === "waiting" || mine.asks.length > 0 || mine.queued.length > 0);
    return { ok: true, message: "", question: `${atWork ? "This chat is at work. Stop it and delete it" : "Delete this chat"} for good? It goes from ${name} too, and can't be restored.` +
      (store === "mistral-vibe" ? " A worktree Mistral Vibe made for it may go too." : "") };
  }

  /** A chat deleted, whatever its age (starred too): one at work is stopped and closed first */
  one(chat: OneChat): Promise<{ ok: boolean; message: string }> {
    const { store, name } = ChatDeleter.storeOf(chat.agent);
    if (STORES[store] === undefined || STORES[store] === "never") return Promise.resolve({ ok: false, message: cantDeleteText(store, name) });
    const stays = (why: string) => ({ ok: false, message: staysText(why, name) });
    const done = (deleted = true) => {
      this.p.forget(chat.machine, store, [chat.chatId]);
      return { ok: true, message: deleted ? "Chat deleted" : `Removed from the lists here: the chat wasn't found among ${name}'s` };
    };
    return inTurn(chat.machine, async () => {
      const mine = this.inHost(chat);
      const known = mine ? { sessionId: mine.state.sessionId, cwd: mine.state.cwd } : this.p.chatOf(chat.machine, chat.agent, chat.chatId);
      if (!known) return { ok: false, message: "Talpy Den has no record of this chat." };
      if (mine) await this.p.agentsIfMade()!.close(mine.key);
      if (STORES[store] !== "agent") {
        const go = () => this.ask(["--delete-chats", store, "--chats", chat.chatId], chat.machine, { agent: chat.agent, one: true });
        let r = await go();
        // (Codex keeps a chat its process still has, closed or not: Talpy Den's own ended first, where nothing's at work on it)
        const host = this.p.agentsIfMade(), at = machineOf(chat.machine);
        if (host && objectOf(r.why)[chat.chatId] === "refused") r = (await host.without(at, chat.agent, () => !host.atWorkThere(at, chat.agent).length, go)) ?? r;
        return texts(r.gone).includes(chat.chatId) ? done(count(r.chats) > 0) : stays(String(objectOf(r.why)[chat.chatId] ?? "refused"));
      }
      for (let looks = 0; looks < LOOKS_MAX; looks++) {
        const look = await this.look(chat, store);
        if (look.gone) return done(looks > 0);
        if (look.why) return stays(look.why);
        const r = await this.askedOf(chat.machine, chat.agent, name, known.sessionId, known.cwd, look, () => true);
        if (r === "stale") continue;
        return r === "asked" && (await this.look(chat, store)).gone ? done() : stays(r === "open" ? "open" : "refused");
      }
      return { ok: false, message: `${name} didn't answer in time.` };
    }).catch((e: unknown) => ({ ok: false, message: `${messageOf(e).replace(/\.$/, "")}.` }));
  }

  private async look(chat: OneChat, store: string, more: string[] = []): Promise<Look & { gone: boolean; why: string }> {
    const asked = Date.now(), r = await this.ask(["--free", store, "--chats", chat.chatId, ...more], chat.machine, { agent: chat.agent, one: true });
    return { ...lookOf(r, asked), gone: texts(r.gone).includes(chat.chatId), why: String(objectOf(r.why)[chat.chatId] ?? "") };
  }

  // (the agent whose store has its chats: a model server's agent's are OpenCode's)
  private static storeOf(agent: AcpAgentId): { store: string; name: string } {
    const store = storeOf(registryIdOf(agent)) || registryIdOf(agent);
    return { store, name: agentInfo(acpId(store)).name };
  }

  private inHost(chat: OneChat) {
    return this.p.agentsIfMade()?.chats().find((c) => c.chatId === chat.chatId && c.key === chatKeyOf(machineOf(chat.machine), chat.agent, c.state.sessionId));
  }
}
