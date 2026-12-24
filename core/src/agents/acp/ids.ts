// A coding agent's chats as Talpy Den names them. An agent's session id is its own and can hold anything ("sess/1:2 x",
// 200 characters); Talpy Den's chat id goes into page routes, messages and links, so it's the session id only when
// that is already safe (CHAT_ID), else "x" and the first 40 hex digits of the id's SHA-256: the same at every call and
// in every process, and distinct in practice. A chat's row key (Session.key) names its machine, agent and session; its
// profile dir (Session.profileDir) is its agent's id, as an account's folder is for Claude's chats.

import { createHash } from "node:crypto";
import type { AcpAgentId } from "../../agents";
import { machineKey, machineOf, type Machine } from "./machine";

// dashboardPages.ts's CHAT_ID, which checks the chat ids pages send (a test keeps the two equal: importing that file
// here would bring the dashboard into every module of the ACP host). Never "-" first: a chat id goes on helpers'
// command lines (jump.py --mark, talpy_den.py valid_id), where that's a flag
export const CHAT_ID = /^[A-Za-z0-9_][A-Za-z0-9_-]{0,79}$/;

/** The session id when it's safe in a route (CHAT_ID), else "x" + the first 40 hex digits of its SHA-256 */
export function chatIdOf(sessionId: string): string {
  if (CHAT_ID.test(sessionId)) return sessionId;
  return "x" + createHash("sha256").update(sessionId, "utf8").digest("hex").slice(0, 40);
}

/** "acp:gemini": the Session.profileDir of every chat of that agent */
export function profileDirOf(agent: AcpAgentId): string {
  return agent;
}

/** `acp|${machineKey}|${agent}|${sessionId}`: a chat's Session.key */
export function chatKeyOf(machine: Machine, agent: AcpAgentId, sessionId: string): string {
  return `acp|${machineKey(machine)}|${agent}|${sessionId}`;
}

/** A row's key, where it's a chat's of the machine (host: "" this computer) and the agent the row is of, else "": a key
 * another machine's answer names is no reason to act on, or to show, a chat that isn't its own */
export function ownKeyOf(key: string, host: string | undefined, agent: string): string {
  return key.startsWith(chatKeyOf(machineOf(host ?? ""), agent as AcpAgentId, "")) ? key : "";
}

/** A step's item key (items.ts) and its asks' PermissionAsk.toolUse: its toolCallId, apart from the keys of the chat's
 * other items (its "/" written as %2F: an agent picks its ids, and "t1/made/0" was the key of step t1's first file) */
export function toolKey(toolCallId: string): string {
  return `tool/${toolCallId.replace(/[%/]/g, encodeURIComponent)}`;
}
