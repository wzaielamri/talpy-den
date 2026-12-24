// Old chats (cleanup.py): how long every agent's chats are kept (the setting oldChats: one choice for every copy of Talpy
// Den, kept by cleanup.py in Talpy Den's state folder), how many each agent has stored, and the words for it. Pure: the
// core and the pages use it.

import { dateText } from "./model";

// What a run deleted, or would delete (and what stayed of what it would have)
export interface CleanupCounts {
  chats?: number;
  backgroundChats?: number;
  files?: number;
  plans?: number;
  bytes?: number;
  keptChats?: number;
  keptPlans?: number;
  errors?: string[];
}

// A settings file besides the accounts' own that still has Claude Code clean up there (a project's, a managed one)
export interface CleanupOverride { path: string; days: number }

// A run of the other agents' chats on a machine (agents/acp/deleteChats.ts): what it deleted of each. stay: how many old
// ones stayed, by why (cleanup.py --free); problem: why none of it, or the rest, was deleted
export interface AgentRun { agent: string; name: string; chats: number; bytes: number; stay?: Record<string, number>; problem?: string }
export interface AgentsRun { ok: boolean; at?: number; message?: string; agents: AgentRun[]; longer?: LongerChoice }

// The daily run on a machine goes by the longest choice for it: whose, where that isn't this computer's: the machine's own
// ("there"), or that of another computer that shows it (name: what it calls itself; since: when it was last heard from,
// where that's long ago)
export interface LongerChoice { days: number; by: "there" | "another"; name?: string; since?: number }

// A machine's last run
export interface CleanupRun extends CleanupCounts {
  longer?: LongerChoice;
  ok?: boolean;
  at?: number;
  mode?: "claude" | "talpy";
  message?: string;
  overrides?: CleanupOverride[];
}

// What an agent has stored on a machine; account: Claude's (a row each); keeps: why Talpy Den doesn't delete its chats;
// database: its chats are in one file (bytes: that file's); unread: why its chats can't be counted; undated: how many of
// them stay as it isn't known when they were last used
export interface StoredRow {
  agent: string;
  name?: string;
  account?: string;
  hidden?: boolean;
  chats: number;
  bytes: number;
  keeps?: string;
  database?: boolean;
  unread?: string;
  undated?: number;
  cleans?: number; // (the days after which the agent still deletes chats by itself, though the choice is Talpy Den's to carry out)
}
// What a run would delete there of what hasn't been used for days, every agent's counted in; by: how many of each agent's;
// worktrees: how many of them Mistral Vibe made a worktree for; back: how many more would go by their date alone (backText)
export interface StoredUnused extends CleanupCounts { days: number; by?: { name: string; chats: number }[]; worktrees?: number; back?: number; longer?: LongerChoice }

// ---------------------------------------------------------------- the setting

export const OLD_CHATS = ["notSet", "forever", "365", "90", "30", "custom"] as const;
export type OldChatsChoice = (typeof OLD_CHATS)[number];
// The days cleanup.py keeps chats for with "Keep all": its most (an older copy of Talpy Den beside this one, whose choices
// are days alone, keeps them ten years)
export const FOREVER_DAYS = 3649;

// cleanup.py's choice: "claude", not set (each agent goes by its own rule), or the days; every: for every agent's chats
// (a choice made before that, or by the Plasma widget: for Claude's alone)
// cleanup.py's words for what went wrong, without its exception's name
export const saidBy = (r: { message?: unknown } | null | undefined, none: string): string =>
  (typeof r?.message === "string" && r.message ? r.message.replace(/^[A-Za-z]+(Error|Exception|Unread): /, "") : none);

export interface CleanupSetting { mode: "claude" | "talpy"; days: number; every?: boolean }

// The setting's value (an older version's "claude" and "talpyDen" too)
export function oldChatsChoice(value: unknown): OldChatsChoice {
  return value === "talpyDen" ? "custom" : OLD_CHATS.includes(value as OldChatsChoice) ? (value as OldChatsChoice) : "notSet";
}

export function cleanupOf(choice: OldChatsChoice, customDays: number): CleanupSetting {
  if (choice === "notSet") return { mode: "claude", days: 0 };
  return { mode: "talpy", days: choice === "forever" ? FOREVER_DAYS : choice === "custom" ? customDays : Number(choice) };
}

export function choiceOf(s: CleanupSetting): OldChatsChoice {
  if (s.mode === "claude") return "notSet";
  if (s.days >= FOREVER_DAYS) return "forever";
  const days = String(s.days) as OldChatsChoice;
  return OLD_CHATS.includes(days) ? days : "custom";
}

// ---------------------------------------------------------------- words

const n = (k: number, one: string, many: string) => `${k.toLocaleString("en-US")} ${k === 1 ? one : many}`;
export const daysText = (days: number): string => (days === 365 ? "1 year" : n(days, "day", "days"));
export const chatsText = (chats: number): string => n(chats, "chat", "chats");
export const plansText = (plans: number): string => n(plans, "plan", "plans");

export function sizeText(bytes: number | undefined): string {
  const b = bytes || 0;
  if (b < 1024 * 1024) return `${Math.max(0, Math.round(b / 1024))} KB`;
  if (b < 1024 * 1024 * 1024) return `${(b / 1024 / 1024).toFixed(1)} MB`;
  return `${(b / 1024 / 1024 / 1024).toFixed(1)} GB`;
}

// What a run does, or did: "deletes 3 chats and 12 other files (412.0 MB), and moves 1 plan to the Trash"; "" nothing
export function cleanupText(r: CleanupCounts, past = false): string {
  const parts = [r.chats && chatsText(r.chats), r.backgroundChats && n(r.backgroundChats, "background chat", "background chats"),
    r.files && n(r.files, "other file", "other files")].filter((x): x is string => !!x);
  // (nothing known of its size: chats in a database)
  const deletes = parts.length ? `${past ? "deleted" : "deletes"} ${listText(parts)}${r.bytes ? ` (${sizeText(r.bytes)})` : ""}` : "";
  const moves = r.plans ? `${past ? "moved" : "moves"} ${plansText(r.plans)} to the Trash` : "";
  return deletes && moves ? `${deletes}, and ${moves}` : deletes || moves;
}
export const sentence = (text: string): string => (text ? `${text[0].toUpperCase()}${text.slice(1)}.` : "");
export const listText = (list: readonly string[]): string => (list.length > 1 ? `${list.slice(0, -1).join(", ")} and ${list[list.length - 1]}` : list[0] ?? "");

export function overridesNote(list: readonly CleanupOverride[] | undefined): string {
  return list?.length
    ? `Claude Code still deletes old chats because of ${list.map((o) => `${o.path} (${daysText(o.days)})`).join(", ")}. ` +
      "To keep them, raise or remove cleanupPeriodDays there."
    : "";
}

// (place: "this computer", or a host's name)
export function longerText(longer: LongerChoice, place: string): string {
  return `Chats on ${place} are kept ${longer.days >= FOREVER_DAYS ? "until you delete them" : `for ${daysText(longer.days)}`}, as ` +
    `${longer.by === "there" ? "its own Old chats setting" : `the Old chats setting on ${longer.name || "another computer"}`} says.` +
    (longer.since ? ` That computer was last heard from on ${dateText(longer.since)}.` : "");
}

// Why chats stay that weren't used for the days of a limit, where nothing else says it
export function backText(u: StoredUnused | undefined): string {
  const one = u?.back === 1;
  return u?.back ? `${n(u.back, "chat", "chats")} not used for ${daysText(u.days)} ${one ? "is" : "are"} kept: ${one ? "its" : "their"} files were restored, or changed in another way ` +
    "(their permissions, for example), within that time." : "";
}

// How many of each agent's: "3 Claude Code, 5 Codex"; one agent alone, or none told: ""
export function byAgentText(by: StoredUnused["by"]): string {
  const list = (by ?? []).filter((a) => a.chats);
  return list.length > 1 ? list.map((a) => `${a.name} ${a.chats.toLocaleString("en-US")}`).join(", ") : "";
}

// The setting in a sentence
export function choiceText(choice: OldChatsChoice, days: number): string {
  if (choice === "notSet") return "Not set: each agent goes by its own rule. Claude Code and Gemini CLI delete chats after 30 days unless their settings say otherwise.";
  if (choice === "forever") return "All chats are kept until you delete them.";
  return `Chats that haven't been used for ${daysText(cleanupOf(choice, days).days)} are deleted once a day. Starred, archived, open and queued chats are kept.`;
}

// The agents whose chats Talpy Den counts and deletes (cleanup.py's stores.NAMES), by registry id: how a chat of each is
// deleted: its files, its own command, or by asking the agent; GitHub Copilot's only in Copilot itself
export const STORES: Readonly<Record<string, "files" | "command" | "agent" | "never">> = {
  "codex-acp": "command", gemini: "files", "github-copilot-cli": "never", goose: "agent", "kimi-code": "agent", "mistral-vibe": "agent",
  opencode: "agent", "pi-acp": "files", "qwen-code": "agent",
};
// The one an agent's chats are in ("server-…": a model server's agent, whose chats OpenCode has); none known: ""
export function storeOf(registryId: string): string {
  const id = registryId.startsWith("server-") ? "opencode" : registryId;
  return Object.hasOwn(STORES, id) ? id : "";
}

// Why none of an agent's chats can be deleted on a machine (cleanup.py's cant; "ask": only the agent itself deletes one,
// which Talpy Den asks once you added it)
export function keepsText(cant: string | undefined, added: boolean): string | undefined {
  if (cant === "never") return "Talpy Den doesn't delete these chats. To delete old ones, enter /session prune --older-than 30 in Copilot.";
  if (cant === "old") return "Its chats can be deleted from OpenCode 2 on.";
  if (cant === "missing") return "Its chats are deleted with the codex command, which isn't installed here.";
  return cant === "ask" && !added ? "Old chats are deleted only once you've added the agent on the Agents page." : undefined;
}

// Which agents' chats Talpy Den doesn't delete, and why, a line a reason; those that can't be read; and those in a database
export function keepsNotes(rows: readonly StoredRow[]): string[] {
  const why = new Map<string, string[]>();
  for (const r of rows) if (r.keeps && r.chats && !r.unread) why.set(r.keeps, [...(why.get(r.keeps) ?? []), r.name || r.agent]);
  const kept = rows.filter((r) => r.database && r.chats && !r.keeps && !r.unread).map((r) => r.name || r.agent);
  return [...rows.flatMap((r) => (r.unread ? [`${r.name || r.agent}: The chats can't be read (${r.unread}).`] : [])),
    ...rows.flatMap((r) => (r.cleans ? [`${r.name || r.agent} still deletes chats that haven't been used for ${daysText(r.cleans)}: Talpy Den couldn't change its settings. ` +
      "To keep them, set general.sessionRetention.enabled to false there."] : [])),
    ...rows.flatMap((r) => (r.undated && !r.keeps ? [`${r.name || r.agent}: ${n(r.undated, "chat is", "chats are")} kept because Talpy Den couldn't read when ${r.undated === 1 ? "it was" : "they were"} last used.`] : [])),
    ...[...why].map(([reason, names]) => `${listText(names)}: ${reason}`),
    ...(kept.length ? [`${listText(kept)}: All chats are in one database. Deleting some makes room for new ones, but the file stays as large.`] : [])];
}

// Why some of an agent's old chats stayed, where it isn't what the page says anyway (starred, archived, open, used since)
const STAYED: Readonly<Record<string, (name: string, one: boolean) => string>> = {
  running: (name, one) => `${name} was running, and may have had ${one ? "it" : "them"} open`,
  unsure: (name) => `Talpy Den couldn't tell whether ${name} was running`,
  refused: (name, one) => `${name} didn't delete ${one ? "it" : "them"}`,
  schedule: (_name, one) => (one ? "it has scheduled tasks" : "they have scheduled tasks"),
  older: () => "deleting takes Codex 0.140.0 or later",
};
export function stayedText(run: AgentsRun | null | undefined): string {
  return (run?.agents ?? []).flatMap((a) => [
    ...Object.entries(a.stay ?? {}).flatMap(([why, chats]) => (Object.hasOwn(STAYED, why) && chats ? [`${n(chats, `${a.name} chat`, `${a.name} chats`)} stayed: ${STAYED[why](a.name, chats === 1)}.`] : [])),
    ...(a.problem ? [`${a.name}: ${a.problem.replace(/\.$/, "")}.`] : []),
  ]).join(" ");
}

// Why one chat you'd delete can't be now
const STAYS: Readonly<Record<string, (name: string) => string>> = {
  open: (name) => `This chat is open in ${name}. Close it there first.`,
  work: (name) => `This chat is at work in ${name}. Wait until it's done, or stop it there.`,
  running: (name) => `${name} is running and may have this chat open. Quit it first.`,
  unsure: (name) => `Talpy Den can't tell whether ${name} is running with this chat open.`,
  schedule: (name) => `This chat has scheduled tasks. Delete them in ${name} first.`,
  pinned: (name) => `This chat is pinned in ${name}. Unpin it there first.`,
  unread: (name) => `${name}'s files of this chat can't be read.`,
  missing: () => "Deleting this chat takes the codex command, which isn't installed here.",
  older: () => "Deleting this chat takes Codex 0.140.0 or later.",
};
export function staysText(why: string, name: string): string {
  return Object.hasOwn(STAYS, why) ? STAYS[why](name) : `${name} didn't delete this chat.`;
}
// ... and why none of an agent's can (Delete This Chat…, greyed)
export function cantDeleteText(registryId: string, name: string): string {
  return `Talpy Den can't delete ${name}'s chats.${registryId === "github-copilot-cli" ? " To delete one, enter /session delete in Copilot." : ""}`;
}

export const unofferedText = (name: string): string => `This version of ${name} can't delete chats for another program.`;

// What both parts of a machine's run did, in one: Claude's (cleanup.py's own) and the other agents'
export function bothRuns(run: CleanupCounts | null | undefined, agents: AgentsRun | null | undefined): CleanupCounts {
  const more = agents?.agents ?? [];
  return { ...run, chats: (run?.chats ?? 0) + more.reduce((t, a) => t + a.chats, 0), bytes: (run?.bytes ?? 0) + more.reduce((t, a) => t + a.bytes, 0) };
}

// What a machine's (place: longerText's) last run did: "Last cleanup 5 Nov 14:02: deleted 3 chats (412.0 MB)."; one that
// failed, why
export function runText(run: CleanupRun | null | undefined, when: (ms: number) => string, agents?: AgentsRun | null, place = "this computer"): string {
  const at = Math.max(run?.at ?? 0, agents?.at ?? 0);
  if (!at) return "";
  const failed = run?.at && !run.ok ? (run.errors?.length ? run.errors.join("; ") : run.message || "no reason given") : agents?.at && !agents.ok ? agents.message || "no reason given" : "";
  if (failed) return `The last cleanup (${when(at)}) didn't finish: ${failed.replace(/\.$/, "")}.`;
  if (run?.mode !== "talpy" && !agents?.at) return "";
  const both = bothRuns(run?.mode === "talpy" ? run : null, agents), longer = run?.longer ?? agents?.longer;
  return [`Last cleanup ${when(at)}: ${cleanupText(both, true) || "nothing to delete"}.`, longer ? longerText(longer, place) : "", stayedText(agents)].filter((x) => x).join(" ");
}

// An agent's name in the table, as New Chat's list names it: "Claude (work)"; one account alone: "Claude"
export function rowName(row: StoredRow, rows: readonly StoredRow[]): string {
  const claude = rows.filter((r) => r.agent === row.agent).length > 1 && row.account;
  return (row.agent === "claude" ? "Claude" : row.name || row.agent) + (claude ? ` (${row.account})` : "");
}

export function totalOf(rows: readonly StoredRow[]): { chats: number; bytes: number } {
  return rows.reduce((t, r) => ({ chats: t.chats + r.chats, bytes: t.bytes + r.bytes }), { chats: 0, bytes: 0 });
}

// The rows as the table shows them: by name (Claude's accounts in their order)
export function rowsShown(rows: readonly StoredRow[]): StoredRow[] {
  const name = (r: StoredRow) => (r.agent === "claude" ? "Claude" : r.name || r.agent).toLowerCase();
  return rows.map((r, i) => ({ r, i })).sort((a, b) => (name(a.r) < name(b.r) ? -1 : name(a.r) > name(b.r) ? 1 : a.i - b.i)).map(({ r }) => r);
}
