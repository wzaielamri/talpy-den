// What you choose about the agents, written to the window's settings: which are added (talpyDen.agents), which one New
// chat starts with (newChatAgent), what each one's new chats start with (agentStartsWith; Claude's: its own three
// settings) and the models starred (starredModels). An agent goes by its key (agents.ts agentKeyOf). Each write changes
// that agent's entry alone: the others, one written by hand that isn't a value too, stay as they are. And, in the
// window's state, the models its chats used last (modelsUsed), whose the last chats were (lastUsed) and the agent added
// last (lastAdded).

import { CLAUDE_CODE } from "../agents";
import type { HostServices } from "../host";
import { asksNothing, type Choice, OPTION_KINDS, type OptionKind, type StartsWith } from "../shared/agentOptions";

type Host = Pick<HostServices, "settings">;
type StateHost = Pick<HostServices, "state">;

const CLAUDES: Record<OptionKind, string> = { model: "newChatModel", effort: "newChatEffort", mode: "newChatMode" };

// An object setting as the settings file has it, one entry changed (undefined: taken out); none left: unset
async function setEntry(host: Host, setting: string, key: string, change: (was: unknown) => unknown): Promise<void> {
  const raw = host.settings.inspect(setting)?.global;
  const next: Record<string, unknown> = raw && typeof raw === "object" && !Array.isArray(raw) ? { ...(raw as Record<string, unknown>) } : {};
  const value = change(Object.hasOwn(next, key) ? next[key] : undefined);
  if (value === undefined && !Object.hasOwn(next, key)) return;
  if (value === undefined) delete next[key];
  else next[key] = value;
  await host.settings.update(setting, Object.keys(next).length ? next : undefined);
}

/** An agent of the registry added to New Chat, or taken off it (on every machine) */
export function setAdded(host: Host, key: string, added: boolean): Promise<void> {
  return setEntry(host, "agents", key, () => (added ? true : undefined));
}

/** The agent New Chat starts with (Claude: on its default account); "": the one used last */
export async function setDefaultAgent(host: Host, key: string): Promise<void> {
  await host.settings.update("newChatAgent", key || undefined);
}

/** What an agent's new chats start with, one of the three ("": the agent's own default) */
export async function setStartsWith(host: Host, key: string, kind: OptionKind, value: string): Promise<void> {
  if (key === CLAUDE_CODE.id) return host.settings.update(CLAUDES[kind], value);
  return setEntry(host, "agentStartsWith", key, (was) => {
    const next: Record<string, unknown> = was && typeof was === "object" && !Array.isArray(was) ? { ...(was as Record<string, unknown>) } : {};
    if (value) next[kind] = value;
    else delete next[kind];
    return Object.keys(next).length ? next : undefined;
  });
}

/** A chat was started with now where was was offered (New Chat…): the next one with that agent starts the same; but a
 * mode that goes ahead without asking (asksNothing) is that chat's alone (modes: the ones the agent offers, for what theirs say) */
export async function keepStarts(host: Host, key: string, was: Readonly<StartsWith>, now: Readonly<StartsWith>, modes: readonly Choice[] = []): Promise<void> {
  for (const kind of OPTION_KINDS)
    if (now[kind] !== was[kind] && !(kind === "mode" && asksNothing(now.mode, modes))) await setStartsWith(host, key, kind, now[kind]);
}

// Whose New Chat's last chats were, newest first, each by its entry (shared/newChat.ts entryId: a Claude account, or an
// agent, on its machine)
const LAST_USED = "talpyDen.newChat.last";
const LAST_KEPT = 10;
export function lastUsed(host: StateHost): string[] {
  const v = host.state.get<unknown>(LAST_USED, []);
  return Array.isArray(v) ? v.filter((id): id is string => typeof id === "string") : [];
}
export async function noteUsed(host: StateHost, entry: string): Promise<void> {
  const was = lastUsed(host);
  if (was[0] !== entry) await host.state.update(LAST_USED, [entry, ...was.filter((id) => id !== entry)].slice(0, LAST_KEPT));
}

// The agent you added last with Add Agent… (a Claude account: Claude Code), by its key ("": none): what New Chat opens on
// till one was used
const LAST_ADDED = "talpyDen.newChat.added";
export function lastAdded(host: StateHost): string {
  const v = host.state.get<unknown>(LAST_ADDED, "");
  return typeof v === "string" ? v : "";
}
export async function noteAdded(host: StateHost, key: string): Promise<void> {
  await host.state.update(LAST_ADDED, key || undefined);
}

// The models each agent's chats used last, by its key, newest first (MODELS_KEPT of each: some may be starred, or gone)
const MODELS_USED = "talpyDen.modelsUsed";
const MODELS_KEPT = 8;
const usedOf = (host: StateHost): Record<string, unknown> => {
  const all = host.state.get<unknown>(MODELS_USED, {});
  return all && typeof all === "object" && !Array.isArray(all) ? (all as Record<string, unknown>) : {};
};
export function modelsUsed(host: StateHost, key: string): string[] {
  const all = usedOf(host);
  const v = Object.hasOwn(all, key) ? all[key] : undefined;
  return Array.isArray(v) ? v.filter((m): m is string => typeof m === "string" && !!m) : [];
}
export async function noteModel(host: StateHost, key: string, model: string): Promise<void> {
  const was = modelsUsed(host, key);
  if (model && was[0] !== model) await host.state.update(MODELS_USED, { ...usedOf(host), [key]: [model, ...was.filter((m) => m !== model)].slice(0, MODELS_KEPT) });
}

/** A model of an agent's starred, or not any more */
export function setStarred(host: Host, key: string, model: string, on: boolean): Promise<void> {
  return setEntry(host, "starredModels", key, (was) => {
    const kept = (Array.isArray(was) ? was : []).filter((m) => m !== model);
    const next = on ? [...kept, model] : kept;
    return next.length ? next : undefined;
  });
}

/** What's chosen about an agent goes with it: under a new key (to: a model server's new address), the default, what was
 * used last with it and that it was added last; none: it's removed, and New Chat starts with the one used last where it started with it */
export async function moveChoices(host: Host & StateHost, from: string, to?: string): Promise<void> {
  if (host.settings.inspect("newChatAgent")?.global === from) await setDefaultAgent(host, to ?? "");
  const ofIt = `\tacp:${from}`;
  const last = lastUsed(host);
  if (last.some((id) => id.endsWith(ofIt)))
    await host.state.update(LAST_USED, last.flatMap((id) => (!id.endsWith(ofIt) ? id : to === undefined ? [] : `${id.slice(0, -ofIt.length)}\tacp:${to}`)));
  if (lastAdded(host) === from) await noteAdded(host, to ?? "");
  const { [from]: used, ...others } = usedOf(host);
  if (used !== undefined) await host.state.update(MODELS_USED, to === undefined ? others : { ...others, [to]: used });
  for (const setting of ["agentStartsWith", "starredModels"]) {
    let had: unknown;
    await setEntry(host, setting, from, (was) => void (had = was));
    if (to !== undefined && had !== undefined) await setEntry(host, setting, to, () => had);
  }
}
