// Whether an SSH host's or a container's answer (its check's, or its last one kept for the next start) has the shape
// everything here counts on: what's drawn, counted and told of it is worked out with this computer's own chats, so one
// host's odd answer would take them all down. Only what's looked at without a second look: its lists, its chats' ids
// and words, its figures. remote.py takes only what can be used of it (answers.py); this is the last look before it
// counts

import type { Status } from "./shared/types";

export const UNREADABLE = "Its answer couldn't be read.";

const GROUP_WORDS = ["id", "name", "title"];
const GROUP_LISTS = ["projects", "sharedHere", "recent", "starred", "plans", "starredPlans", "memories", "instructions"];
const CHAT_WORDS = ["key", "sessionId", "chatId", "name", "cwd", "cwdShort", "profile", "profileDir", "kind", "entrypoint", "state", "reason", "waitingFor", "detail"];
const CHAT_FIGURES = ["since", "startedAt", "context", "costUsd", "pid"];

type Dict = Record<string, unknown>;
const isDict = (v: unknown): v is Dict => typeof v === "object" && v !== null && !Array.isArray(v);
// (left out, or null: an older copy's, or none)
const none = (v: unknown) => v === undefined || v === null;
const word = (v: unknown) => v === undefined || typeof v === "string";
const figure = (v: unknown) => none(v) || Number.isFinite(v);
const list = (v: unknown, of: (x: unknown) => boolean) => none(v) || (Array.isArray(v) && v.every(of));

export function readable(result: unknown): result is Status {
  if (!isDict(result) || !Array.isArray(result.groups) || !figure(result.generatedAt)) return false;
  return result.groups.every(readableGroup) && list(result.hiddenGroups, isDict) && figure(result.dismissed);
}

function readableGroup(g: unknown): boolean {
  return isDict(g) && Array.isArray(g.sessions) && g.sessions.every(readableChat)
    && GROUP_WORDS.every((k) => word(g[k])) && GROUP_LISTS.every((k) => list(g[k], isDict))
    && list(g.projects, (p) => isDict(p) && typeof p.path === "string" && typeof p.short === "string")
    && list(g.profiles, (p) => typeof p === "string") && list(g.profileKeys, (p) => typeof p === "string")
    && (none(g.limits) || (isDict(g.limits) && Array.isArray(g.limits.windows) && g.limits.windows.every((w) => isDict(w) && Number.isFinite(w.pct))));
}

function readableChat(s: unknown): boolean {
  // (an id is "" in a chat just starting)
  return isDict(s) && (typeof s.chatId === "string" || typeof s.sessionId === "string") && CHAT_WORDS.every((k) => word(s[k])) && CHAT_FIGURES.every((k) => figure(s[k]));
}
