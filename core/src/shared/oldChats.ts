// Old chats (cleanup.py): how long every agent's chats are kept (the setting oldChats: one choice for every copy of Talpy
// Den, kept by cleanup.py in Talpy Den's state folder), how many each agent has stored, and the words for it. Pure: the
// core and the pages use it.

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

// A machine's last run
export interface CleanupRun extends CleanupCounts {
  ok?: boolean;
  at?: number;
  mode?: "claude" | "talpy";
  message?: string;
  overrides?: CleanupOverride[];
}

// What an agent has stored on a machine; account: Claude's (a row each); keeps: why Talpy Den doesn't delete its chats
export interface StoredRow { agent: string; name?: string; account?: string; hidden?: boolean; chats: number; bytes: number; keeps?: string }
// What a run would delete there of what hasn't been used for days
export interface StoredUnused extends CleanupCounts { days: number }

// ---------------------------------------------------------------- the setting

export const OLD_CHATS = ["notSet", "forever", "365", "90", "30", "custom"] as const;
export type OldChatsChoice = (typeof OLD_CHATS)[number];
// The days cleanup.py keeps chats for with "Keep all": its most (an older copy of Talpy Den beside this one, whose choices
// are days alone, keeps them ten years)
export const FOREVER_DAYS = 3649;

// cleanup.py's choice: "claude", not set (each agent goes by its own rule), or the days
export interface CleanupSetting { mode: "claude" | "talpy"; days: number }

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
  const deletes = parts.length ? `${past ? "deleted" : "deletes"} ${listText(parts)} (${sizeText(r.bytes)})` : "";
  const moves = r.plans ? `${past ? "moved" : "moves"} ${plansText(r.plans)} to the Trash` : "";
  return deletes && moves ? `${deletes}, and ${moves}` : deletes || moves;
}
export const sentence = (text: string): string => (text ? `${text[0].toUpperCase()}${text.slice(1)}.` : "");
const listText = (list: readonly string[]) => (list.length > 1 ? `${list.slice(0, -1).join(", ")} and ${list[list.length - 1]}` : list[0] ?? "");

export function overridesNote(list: readonly CleanupOverride[] | undefined): string {
  return list?.length
    ? `Claude Code still deletes old chats because of ${list.map((o) => `${o.path} (${daysText(o.days)})`).join(", ")}. ` +
      "To keep them, raise or remove cleanupPeriodDays there."
    : "";
}

// The setting in a sentence
export function choiceText(choice: OldChatsChoice, days: number): string {
  if (choice === "notSet") return "Not set: each agent goes by its own rule. Claude Code deletes chats after 30 days unless its settings say otherwise.";
  if (choice === "forever") return "All chats are kept until you delete them.";
  return `Chats that haven't been used for ${daysText(cleanupOf(choice, days).days)} are deleted once a day. Starred, open and queued chats are kept.`;
}

// Which agents' chats Talpy Den doesn't delete, and why, a line a reason
export function keepsNotes(rows: readonly StoredRow[]): string[] {
  const why = new Map<string, string[]>();
  for (const r of rows) if (r.keeps) why.set(r.keeps, [...(why.get(r.keeps) ?? []), r.name || r.agent]);
  return [...why].map(([reason, names]) => `${listText(names)}: ${reason}`);
}

// What a machine's last run did: "Last cleanup 5 Nov 14:02: deleted 3 chats (412.0 MB)."; one that failed, why
export function runText(run: CleanupRun | null | undefined, when: (ms: number) => string): string {
  if (!run?.at) return "";
  const errors = run.errors?.length ? run.errors.join("; ") : run.message || "";
  if (!run.ok) return `The last cleanup (${when(run.at)}) didn't finish: ${errors || "no reason given"}.`;
  return run.mode === "talpy" ? `Last cleanup ${when(run.at)}: ${cleanupText(run, true) || "nothing to delete"}.` : "";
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
