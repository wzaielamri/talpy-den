// What each agent last said its chats can start with on each machine: its models, reasoning efforts and permission modes
// (its session's config options, by their kind, and its modes), told by a chat as it starts or opens. New Chat's menus
// and Settings → Agents have them from here before the next chat runs. A model server's models are also noted as its
// list is read, once for every machine: they're the server's. One file in Talpy Den's state folder, agent-options.json
// (0600), an entry per machine and agent (its size: at most some hundred bytes a model; it's read whole each time);
// an agent's or a server's go as you remove it, a host's as it's taken off the list.

import { statSync } from "node:fs";
import { join } from "node:path";
import type { AcpAgentId } from "../../agents";
import { agentKeyOf } from "../../agents";
import { readObjectFile, updateObjectFile } from "../../app/stateFile";
import { type AgentOptions, type Choice, listOf, OPTION_KINDS, type OptionKind, type StartsWith } from "../../shared/agentOptions";
import { MODELS_MAX, type ChatConfigOption } from "./chat";
import { providerOf, serverIdOf } from "./opencode";
import { OPTIONS_FILE } from "./recordsPath";

export { OPTIONS_FILE } from "./recordsPath";
const ENTRIES_MAX = 200; // (machines × agents: the oldest go)
const maxOf = (kind: OptionKind) => (kind === "model" ? MODELS_MAX : 200); // (its choices)
const TEXT_MAX = 1024;
const OLLAMA = "ollama:"; // (goose's choice of a model of the local Ollama: this, then its name)
const KEPT_NEW_MS = 24 * 3600_000; // (an entry said again after that is written again: the oldest go first)

// The config option kinds agents name (the ACP's categories), as New Chat's three
export const CATEGORY: Record<OptionKind, string> = { model: "model", effort: "thought_level", mode: "mode" };

/** The chat's setting of a kind (the only one of it), when it's a list to pick from */
export function optionOfKind(config: readonly ChatConfigOption[], kind: OptionKind): ChatConfigOption | undefined {
  const all = config.filter((o) => o.category === CATEGORY[kind] || (kind === "model" && o.id === "model"));
  return all.length === 1 && all[0].type === "select" ? all[0] : undefined;
}

/** A model server's model as its agent (OpenCode) names it: provider/model; any other agent's as it is */
export function modelValue(agent: AcpAgentId, model: string): string {
  const id = serverIdOf(agent);
  return id ? `${providerOf({ id })}/${model}` : model;
}
/** The other way: a model's name in New Chat and in your settings, from the agent's */
export function plainModel(agent: AcpAgentId, value: string): string {
  const id = serverIdOf(agent);
  const prefix = id ? `${providerOf({ id })}/` : "";
  return prefix && value.startsWith(prefix) ? value.slice(prefix.length) : value;
}

/** A chat's settings with, of a model server's agent's models, the server's alone. OpenCode 2.6 answers a chat's start
 * and open before it has read its config: with its own models (opencode.ai's), which this chat can't have, the
 * server's told seconds later, or as one of them is set. Till then the list is empty (modelsLate), what it's set to kept
 * when that's the server's. Any other agent's: as they are */
export function ownModels(agent: AcpAgentId, config: ChatConfigOption[]): ChatConfigOption[] {
  const id = serverIdOf(agent);
  const o = id ? optionOfKind(config, "model") : undefined;
  if (!id || !o) return config;
  const its = (v: unknown) => typeof v === "string" && v.startsWith(`${providerOf({ id })}/`);
  const options = o.options?.filter((c) => its(c.value));
  if (its(o.value) && options?.length === o.options?.length) return config;
  return config.map((x) => (x === o ? { ...o, value: its(o.value) ? o.value : "", options } as ChatConfigOption : x));
}
/** Whether a model server's agent hasn't listed the server's models yet: it takes one of them all the same */
export function modelsLate(agent: AcpAgentId, o: ChatConfigOption | undefined): boolean {
  return !!o && o.type === "select" && !o.options?.length && !!serverIdOf(agent);
}

/** Goose's list on this computer with its local Ollama's models, as New Chat offers them (newChat.ts optionsOf); models
 * null: Ollama isn't heard from, so those of yours (picked) that run there stay as they are */
export function withOllama(o: AgentOptions, models: readonly string[] | null, picked: readonly string[]): AgentOptions {
  const names = models ?? [...new Set(picked)].filter((v) => v.startsWith(OLLAMA)).map((v) => v.slice(OLLAMA.length));
  return names.length ? { ...o, models: [...o.models, ...names.map((m) => ({ value: `${OLLAMA}${m}`, label: m, detail: "Ollama" }))] } : o;
}

const entryKey = (machine: string, agent: AcpAgentId) => `${agentKeyOf(agent)}\t${machine}`;
type Kept = { at: number } & Partial<Record<OptionKind, Choice[]>>;

export class KeptOptions {
  private readonly file: string;
  private readonly said = new Map<string, string>(); // (what this process last wrote of each, and the file it's in then: written again only once either changes)

  constructor(stateDir: string, private readonly log: (m: string) => void = () => undefined, private readonly now: () => number = Date.now) {
    this.file = join(stateDir, OPTIONS_FILE);
  }

  /** What an agent last said on a machine; its first choice of each kind is its own default, as it was then. A model
   * server's models are the same on every machine: as last said on any. Nothing known: empty lists */
  of(machine: string, agent: AcpAgentId, all = this.all()): AgentOptions {
    const list = (kind: OptionKind) => choicesOf(kind, all[entryKey(machineOf(machine, agent, kind), agent)]?.[kind]);
    return { models: list("model"), efforts: list("effort"), modes: list("mode") };
  }

  /** What an agent's next chat on a machine starts with, of what's kept for it (one for every machine): a choice that
   * another machine's agent lists and the one here (own: its choices) doesn't, as a provider set up there or this
   * computer's Ollama, is left to its own default here. One no list has stays: you wrote it in the settings */
  startsOn(machine: string, agent: AcpAgentId, starts: Readonly<StartsWith>, own: AgentOptions, all = this.all()): StartsWith {
    const others = Object.entries(all).filter(([key]) => key.startsWith(`${agentKeyOf(agent)}\t`) && key !== entryKey(machine, agent));
    const has = (list: readonly Choice[], v: string) => list.some((c) => c.value === v);
    const next = { ...starts };
    for (const kind of OPTION_KINDS) {
      const [v, list] = [starts[kind], listOf(own, kind)];
      if (!v || has(list, v)) continue;
      const elsewhere = others.some(([, kept]) => has(choicesOf(kind, kept?.[kind]), v));
      if ((elsewhere && list.length) || (machine && kind === "model" && agent === "acp:goose" && v.startsWith(OLLAMA))) next[kind] = "";
    }
    return next;
  }

  all(): Record<string, Kept> {
    return readObjectFile(this.file).values as Record<string, Kept>;
  }

  /** What a chat of the agent's said there (first: as it started, before anything was picked: its values are the
   * agent's own defaults) */
  note(machine: string, agent: AcpAgentId, config: readonly ChatConfigOption[], first: boolean): void {
    const next = new Map<string, Partial<Record<OptionKind, Choice[]>>>(); // (by entry)
    for (const kind of ["model", "effort", "mode"] as const) {
      const o = optionOfKind(config, kind);
      if (!o?.options?.length) continue;
      const list = o.options.slice(0, maxOf(kind)).map((c) => ({ value: kind === "model" ? plainModel(agent, c.value) : c.value, label: c.name, ...(c.description ? { detail: c.description } : {}) }));
      const own = first ? list.find((c) => c.value === (kind === "model" ? plainModel(agent, String(o.value)) : o.value)) : undefined;
      const key = entryKey(machineOf(machine, agent, kind), agent);
      next.set(key, { ...next.get(key), [kind]: own ? [{ value: "", label: defaultWords[kind], detail: own.label }, ...list] : list });
    }
    for (const [key, said] of next) this.write(key, said);
  }

  /** The models a model server lists (its chats start with the first, unless another is picked) */
  noteModels(agent: AcpAgentId, models: readonly string[]): void {
    if (!models.length) return;
    this.write(entryKey("", agent), { model: [{ value: "", label: defaultWords.model, detail: models[0] }, ...models.slice(0, MODELS_MAX).map((m) => ({ value: m, label: m }))] });
  }

  /** An agent's entries dropped, every machine's: it's removed */
  forget(agents: readonly AcpAgentId[]): void {
    const keys = agents.map(agentKeyOf);
    this.drop((agent) => keys.includes(agent));
  }

  /** A host's or a container's: it's taken off the list */
  forgetMachine(machine: string): void {
    this.drop((_agent, on) => on === machine);
  }

  private drop(gone: (agent: string, machine: string) => boolean): void {
    const left = (all: Record<string, unknown>) => Object.entries(all).filter(([key]) => {
      const at = key.indexOf("\t");
      return !gone(key.slice(0, at), key.slice(at + 1));
    });
    try {
      const all = this.all();
      if (left(all).length < Object.keys(all).length) updateObjectFile(this.file, (current) => Object.fromEntries(left(current)), () => undefined);
    } catch (error) {
      this.log(`agents: what an agent offered wasn't dropped (${(error as NodeJS.ErrnoException)?.code ?? "it can't be written"})`);
    }
  }

  // (which file it is now: another each time it's written, by whichever program)
  private fileNow(): string {
    const at = statSync(this.file, { throwIfNoEntry: false });
    return at ? `${at.ino} ${at.mtimeMs}` : "";
  }

  // (only what changed is written: a chat's start says the same nearly every time)
  private write(key: string, next: Partial<Record<OptionKind, Choice[]>>): void {
    const text = JSON.stringify(next);
    if (this.said.get(key) === `${this.fileNow()} ${text}`) return;
    try {
      const merge = (was: Kept | undefined): Kept => {
        const merged: Kept = { ...(was && typeof was === "object" ? was : {}), at: this.now() };
        for (const [kind, list] of Object.entries(next) as [OptionKind, Choice[]][]) {
          // (the agent's own default, said as a chat started, stays till a start says another)
          const own = list[0]?.value === "" ? undefined : choicesOf(kind, was?.[kind])[0];
          // (a label that's the value isn't written: a model server's are, hundreds of them)
          merged[kind] = (own?.value === "" ? [own, ...list] : list).map((c) => (c.label === c.value ? { value: c.value } as Choice : c));
        }
        return merged;
      };
      const was = this.all()[key];
      if (was && was.at > this.now() - KEPT_NEW_MS && JSON.stringify({ ...merge(was), at: was.at }) === JSON.stringify({ ...was, at: was.at })) {
        this.said.set(key, `${this.fileNow()} ${text}`);
        return;
      }
      updateObjectFile(this.file, (current) => {
        const merged = merge(current[key] as Kept | undefined);
        const entries = Object.entries({ ...current, [key]: merged }).filter(([, v]) => !!v && typeof v === "object");
        entries.sort(([, a], [, b]) => ((b as Kept).at || 0) - ((a as Kept).at || 0));
        return Object.fromEntries(entries.slice(0, ENTRIES_MAX));
      }, () => undefined);
      this.said.set(key, `${this.fileNow()} ${text}`);
    } catch (error) {
      this.log(`agents: what an agent offers wasn't kept (${(error as NodeJS.ErrnoException)?.code ?? "it can't be written"})`);
    }
  }
}

const defaultWords: Record<OptionKind, string> = { model: "Default model", effort: "Default effort", mode: "Default mode" };

// The machine whose entry has an agent's choices of a kind: a model server's models are this computer's entry's alone
const machineOf = (machine: string, agent: AcpAgentId, kind: OptionKind): string => (kind === "model" && serverIdOf(agent) ? "" : machine);

// (a list read back from the file: its entries that are choices)
function choicesOf(kind: OptionKind, v: unknown): Choice[] {
  const text = (x: unknown): x is string => typeof x === "string" && x.length <= TEXT_MAX;
  return (Array.isArray(v) ? v.slice(0, maxOf(kind) + 1) : []).flatMap((c: unknown) => {
    const x = c && typeof c === "object" ? (c as Record<string, unknown>) : {};
    const label = x.label ?? x.value;
    return text(x.value) && text(label) ? [{ value: x.value, label, ...(text(x.detail) && x.detail ? { detail: x.detail } : {}) }] : [];
  });
}
