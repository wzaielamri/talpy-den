// What each agent last said its chats can start with on each machine: its models, reasoning efforts and permission modes
// (its session's config options, by their kind, and its modes), told by a chat as it starts or opens. New chat's menus
// and Settings → Agents have them from here before the next chat runs. A model server's models are also noted as its
// list is read. One file in Talpy Den's state folder, agent-options.json (0600), an entry per machine and agent.

import { join } from "node:path";
import type { AcpAgentId } from "../../agents";
import { agentKeyOf } from "../../agents";
import { readObjectFile, updateObjectFile } from "../../app/stateFile";
import type { AgentOptions, Choice, OptionKind } from "../../shared/agentOptions";
import type { ChatConfigOption } from "./chat";
import { providerOf, serverIdOf } from "./opencode";

export const OPTIONS_FILE = "agent-options.json";
const ENTRIES_MAX = 200; // (machines × agents: the oldest go)
const CHOICES_MAX = 200;
const TEXT_MAX = 1024;

// The config option kinds agents name (the ACP's categories), as New chat's three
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
function plainModel(agent: AcpAgentId, value: string): string {
  const id = serverIdOf(agent);
  const prefix = id ? `${providerOf({ id })}/` : "";
  return prefix && value.startsWith(prefix) ? value.slice(prefix.length) : value;
}

const entryKey = (machine: string, agent: AcpAgentId) => `${agentKeyOf(agent)}\t${machine}`;
type Kept = { at: number } & Partial<Record<OptionKind, Choice[]>>;

export class KeptOptions {
  private readonly file: string;
  private readonly said = new Map<string, string>(); // (what this process last wrote of each: written again only once it changes)

  constructor(stateDir: string, private readonly log: (m: string) => void = () => undefined, private readonly now: () => number = Date.now) {
    this.file = join(stateDir, OPTIONS_FILE);
  }

  /** What an agent last said on a machine; its first choice of each kind is its own default, as it was then. A model
   * server's models are the same on every machine. Nothing known: empty lists */
  of(machine: string, agent: AcpAgentId, all = this.all()): AgentOptions {
    const kept = all[entryKey(machine, agent)];
    const any = serverIdOf(agent) ? newest(Object.entries(all).filter(([k]) => k.startsWith(`${agentKeyOf(agent)}\t`)).map(([, v]) => v)) : undefined;
    const list = (kind: OptionKind) => choicesOf(kept?.[kind] ?? (kind === "model" ? any?.model : undefined));
    return { models: list("model"), efforts: list("effort"), modes: list("mode") };
  }

  all(): Record<string, Kept> {
    return readObjectFile(this.file).values as Record<string, Kept>;
  }

  /** What a chat of the agent's said there (first: as it started, before anything was picked: its values are the
   * agent's own defaults) */
  note(machine: string, agent: AcpAgentId, config: readonly ChatConfigOption[], first: boolean): void {
    const next: Partial<Record<OptionKind, Choice[]>> = {};
    const key = entryKey(machine, agent);
    for (const kind of ["model", "effort", "mode"] as const) {
      const o = optionOfKind(config, kind);
      if (!o?.options?.length) continue;
      const list = o.options.slice(0, CHOICES_MAX).map((c) => ({ value: kind === "model" ? plainModel(agent, c.value) : c.value, label: c.name, ...(c.description ? { detail: c.description } : {}) }));
      const own = first ? list.find((c) => c.value === (kind === "model" ? plainModel(agent, String(o.value)) : o.value)) : undefined;
      next[kind] = own ? [{ value: "", label: defaultWords[kind], detail: own.label }, ...list] : list;
    }
    this.write(key, next);
  }

  /** The models a model server lists (its chats start with the first, unless another is picked) */
  noteModels(agent: AcpAgentId, models: readonly string[]): void {
    if (!models.length) return;
    this.write(entryKey("", agent), { model: [{ value: "", label: defaultWords.model, detail: models[0] }, ...models.slice(0, CHOICES_MAX).map((m) => ({ value: m, label: m }))] });
  }

  private write(key: string, next: Partial<Record<OptionKind, Choice[]>>): void {
    if (!Object.keys(next).length) return;
    const text = JSON.stringify(next);
    if (this.said.get(key) === text) return;
    try {
      updateObjectFile(this.file, (current) => {
        const was = current[key] as Kept | undefined;
        const merged: Kept = { ...(was && typeof was === "object" ? was : {}), at: this.now() };
        for (const [kind, list] of Object.entries(next) as [OptionKind, Choice[]][]) {
          // (the agent's own default, said as a chat started, stays till a start says another)
          const own = list[0]?.value === "" ? undefined : choicesOf(was?.[kind])[0];
          merged[kind] = own?.value === "" ? [own, ...list] : list;
        }
        const entries = Object.entries({ ...current, [key]: merged }).filter(([, v]) => !!v && typeof v === "object");
        entries.sort(([, a], [, b]) => ((b as Kept).at || 0) - ((a as Kept).at || 0));
        return Object.fromEntries(entries.slice(0, ENTRIES_MAX));
      }, () => undefined);
      this.said.set(key, text);
    } catch (error) {
      this.log(`agents: what an agent offers wasn't kept (${(error as NodeJS.ErrnoException)?.code ?? "it can't be written"})`);
    }
  }
}

const defaultWords: Record<OptionKind, string> = { model: "Default model", effort: "Default effort", mode: "Default mode" };

const newest = (all: Kept[]): Kept | undefined => all.reduce<Kept | undefined>((a, b) => (!a || (b?.at ?? 0) > (a.at ?? 0) ? b : a), undefined);

// (a list read back from the file: its entries that are choices)
function choicesOf(v: unknown): Choice[] {
  const text = (x: unknown): x is string => typeof x === "string" && x.length <= TEXT_MAX;
  return (Array.isArray(v) ? v.slice(0, CHOICES_MAX + 1) : []).flatMap((c: unknown) => {
    const x = c && typeof c === "object" ? (c as Record<string, unknown>) : {};
    return text(x.value) && text(x.label) ? [{ value: x.value, label: x.label, ...(text(x.detail) && x.detail ? { detail: x.detail } : {}) }] : [];
  });
}
