// What you choose about the agents, written to the window's settings: which are added (talpyDen.agents), which one New
// chat starts with (newChatAgent), what each one's new chats start with (agentStartsWith; Claude's: its own three
// settings) and the models starred (starredModels). An agent goes by its key (agents.ts agentKeyOf). Each write changes
// that agent's entry alone: the others, one written by hand that isn't a value too, stay as they are.

import { CLAUDE_CODE } from "../agents";
import type { HostServices } from "../host";
import type { OptionKind } from "../shared/agentOptions";

type Host = Pick<HostServices, "settings">;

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

/** An agent of the registry added to New chat, or taken off it (on every machine) */
export function setAdded(host: Host, key: string, added: boolean): Promise<void> {
  return setEntry(host, "agents", key, () => (added ? true : undefined));
}

/** The agent New chat starts with (Claude: on its default account) */
export async function setDefaultAgent(host: Host, key: string): Promise<void> {
  await host.settings.update("newChatAgent", key === CLAUDE_CODE.id || !key ? undefined : key);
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

/** A model of an agent's starred, or not any more */
export function setStarred(host: Host, key: string, model: string, on: boolean): Promise<void> {
  return setEntry(host, "starredModels", key, (was) => {
    const kept = (Array.isArray(was) ? was : []).filter((m) => m !== model);
    const next = on ? [...kept, model] : kept;
    return next.length ? next : undefined;
  });
}

/** What's chosen about an agent goes with it: under a new key (to: a model server's new address), the default with it;
 * none: it's removed, and New chat starts with Claude again where it started with it */
export async function moveChoices(host: Host, from: string, to?: string): Promise<void> {
  if (host.settings.inspect("newChatAgent")?.global === from) await setDefaultAgent(host, to ?? "");
  for (const setting of ["agentStartsWith", "starredModels"]) {
    let had: unknown;
    await setEntry(host, setting, from, (was) => void (had = was));
    if (to !== undefined && had !== undefined) await setEntry(host, setting, to, () => had);
  }
}
