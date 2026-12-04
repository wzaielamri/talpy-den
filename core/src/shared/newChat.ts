// The app's New chat dialog: what the core offers it (NewChatForm, built by actions.ts from what its quick pick offers
// VS Code) and the one answer the page gives back (NewChatAnswer), which the core turns into the quick pick's own choice
// and starts as that one starts. The page (vscode/webview/components/NewChatDialog.tsx) only draws the choices; the
// words about what happens where come from the core. Pure: the page bundles it.

// Where the chat opens: a Talpy Chat window, a terminal, VS Code's Claude Code chat tab
export type NewChatPlace = "talpy" | "terminal" | "panel";
export const NEW_CHAT_PLACES: readonly NewChatPlace[] = ["talpy", "terminal", "panel"];

// When a task starts: now (where it opens), or with no window, in the background: now, after the usage limit resets,
// or later, at a day and time asked next
export type NewChatWhen = "now" | "background" | "queue" | "schedule";
export const NEW_CHAT_WHENS: readonly NewChatWhen[] = ["now", "background", "queue", "schedule"];

// One of an account's folders: path on its machine, short as it shows (~/repos/app); talpy: why a chat there opens in a
// terminal instead of Talpy Chat ("" where Talpy Chat takes it); background: a task can start there with no window
// (Claude trusts it); note: what else it is ("the plan's")
export interface NewChatFolder { path: string; short: string; talpy: string; background: boolean; note?: string }

// A place an account's chat can open in, with what happens there: hint with no task, task with one
export interface NewChatPlaceOffer { place: NewChatPlace; hint: string; task: string }

export interface NewChatAccount {
  label: string; // "work · Team"
  where: string; // its machine: "" (this computer), "on lab", "in web on lab"
  machine: string; // the heading it's listed under: "This computer", "lab"
  // Its folders, the newest first and each once (the first is preselected); none: no folder known there yet
  folders: NewChatFolder[];
  // Home (~): this computer's home folder, or the host's (a chat there starts in it)
  home: NewChatFolder | null;
  // A folder not listed: chosen in the folder dialog (this computer's), or typed (a host's or a container's)
  other: "choose" | "type";
  homeDir: string; // that machine's home folder, for ~ ("" when it isn't known: a typed ~/… is refused)
  otherTalpy: string; // a folder chosen or typed there: why it opens in a terminal instead of Talpy Chat ("": it doesn't)
  otherBackground: boolean; // a task can start in the background in a folder chosen there (Claude's trust asked first)
  places: NewChatPlaceOffer[]; // where its chats can open, in this order
  off: string[]; // what isn't offered there and why ("Talpy Chat: lab hasn't answered its last check")
  blocked: string; // why no chat can start there ("": one can)
  needsTask: string; // why only a task can start one there ("": a chat can start without one)
  limit: string; // "in 1h 5m, at 14:00": when its usage limit resets ("": it isn't at one), for a task that waits
  later: boolean; // a task can start there at a time you pick
  // No claude command there: what it brings and how to get it, a tooltip only: on off's last line (which says there's
  // no terminal) and on a Start that can't go for it (blocked)
  cliHint?: string;
}

// A choice of the model, effort or permission mode: its value (claude's; "": Claude's own default), its words, and
// what it means
export interface NewChatChoice { value: string; label: string; detail?: string }

export interface NewChatForm {
  title: string; // "New chat", or "Carry out “Fix the parser”"
  plan: boolean; // a plan it carries out: its first message is the plan's (so a task is there already)
  task: string; // the task to start with as the box opens (the one left unsent last time)
  taskHint: string; // the box's placeholder
  accounts: NewChatAccount[];
  account: number; // the one it opens on
  fixed: boolean; // the account can't change (a plan's)
  place: NewChatPlace; // where it opens, as last time
  model: string; effort: string; mode: string; // new chats' defaults (the newChatModel, newChatEffort and newChatMode settings)
  models: NewChatChoice[]; efforts: NewChatChoice[]; modes: NewChatChoice[];
}

// The folder picked: one of the account's (index), Home (~), one chosen in the folder dialog (its path), or typed (as
// typed); none: no folder yet
export type NewChatFolderAnswer =
  | { kind: "listed"; index: number } | { kind: "home" } | { kind: "chosen"; path: string } | { kind: "typed"; text: string } | { kind: "none" };

// The page's answer. go: Start (false: cancelled, task kept for next time)
export interface NewChatAnswer {
  go: boolean;
  account: number;
  task: string;
  folder: NewChatFolderAnswer;
  place: NewChatPlace;
  when: NewChatWhen;
  model: string; effort: string; mode: string;
}

const MAX_TEXT = 100_000;

// A typed folder as its machine names it: a full path, or one in its home folder (~/project, home: the machine's);
// null for any other (actions.ts typedFolder, the same rule)
export function typedPath(typed: string, home: string): string | null {
  const t = typed.trim();
  if (t.startsWith("/")) return t;
  if (home && (t === "~" || t.startsWith("~/"))) return home.replace(/\/+$/, "") + t.slice(1);
  return null;
}

// A path as its machine's home folder names it: ~/repos/x
export function tildePath(path: string, home: string): string {
  return home && (path === home || path.startsWith(home.replace(/\/+$/, "") + "/")) ? "~" + path.slice(home.replace(/\/+$/, "").length) : path;
}

const isText = (v: unknown, max = MAX_TEXT): v is string => typeof v === "string" && v.length <= max;

// The page's answer as the core takes it: every part checked against what the form offered, else null (a page that
// says something else is ignored, and the chat doesn't start)
export function answerOf(raw: unknown, form: NewChatForm): NewChatAnswer | null {
  if (!raw || typeof raw !== "object") return null;
  const a = raw as Record<string, unknown>;
  if (typeof a.go !== "boolean" || !isText(a.task)) return null;
  const account = typeof a.account === "number" && Number.isInteger(a.account) ? form.accounts[a.account] : undefined;
  if (!account || (form.fixed && a.account !== form.account)) return null;
  if (!NEW_CHAT_PLACES.includes(a.place as NewChatPlace) || !NEW_CHAT_WHENS.includes(a.when as NewChatWhen)) return null;
  const choice = (list: NewChatChoice[], v: unknown) => typeof v === "string" && list.some((c) => c.value === v);
  if (!choice(form.models, a.model) || !choice(form.efforts, a.effort) || !choice(form.modes, a.mode)) return null;
  const f = a.folder as Record<string, unknown> | null;
  let folder: NewChatFolderAnswer;
  if (!f || typeof f !== "object") return null;
  if (f.kind === "listed" && typeof f.index === "number" && Number.isInteger(f.index) && account.folders[f.index]) folder = { kind: "listed", index: f.index };
  else if (f.kind === "home" && account.home) folder = { kind: "home" };
  else if (f.kind === "chosen" && account.other === "choose" && isText(f.path, 4096) && f.path.startsWith("/")) folder = { kind: "chosen", path: f.path };
  else if (f.kind === "typed" && account.other === "type" && isText(f.text, 4096) && typedPath(f.text, account.homeDir)) folder = { kind: "typed", text: f.text };
  else if (f.kind === "none") folder = { kind: "none" };
  else return null;
  return {
    go: a.go, account: a.account as number, task: a.task, folder, place: a.place as NewChatPlace, when: a.when as NewChatWhen,
    model: a.model as string, effort: a.effort as string, mode: a.mode as string,
  };
}
