// What the app's New chat dialog (components/NewChatDialog.tsx) works out, pure (tested under node): the choices as
// they stand, what each control shows, whether Start can go and why not, and the answer it gives the core
// (core/src/shared/newChat.ts). The core sent every choice and its words; this only keeps track of what's picked.

import {
  type NewChatAccount, type NewChatAnswer, type NewChatFolder, type NewChatFolderAnswer, type NewChatForm, type NewChatPlace, type NewChatWhen,
  tildePath, typedPath,
} from "../../../core/src/shared/newChat";
import { effortWords } from "../../../core/src/shared/pane";

// What's picked: the account (its index), the task, the folder, where it opens (as picked: shown where the account
// offers it, placeShown), the model, effort and mode; typed: what's typed in Type a folder…, kept while it's away;
// chosen: the folder Choose a folder… picked last
export interface NewChatState {
  account: number;
  task: string;
  folder: NewChatFolderAnswer;
  typed: string;
  chosen: string;
  place: NewChatPlace;
  model: string; effort: string; mode: string;
}

export const WORDS = {
  start: "Start",
  cancel: "Cancel",
  close: "Close",
  folder: "Folder",
  openIn: "Open in",
  startsWith: "Starts with",
  chooseFolder: "Choose a folder…",
  typeFolder: "Type a folder…",
  home: "Home (~)",
  typedHint: "/home/you/project or ~/project",
  typedProblem: "The folder's full path, e.g. /home/you/project or ~/project",
  noFolder: "Choose the folder it starts in",
  startOther: "Other ways to start",
  account: "Account",
  model: "Model",
  effort: "Reasoning effort",
  mode: "Permission mode",
  places: { talpy: "Talpy Chat", terminal: "Terminal", panel: "Claude Code" } as Record<NewChatPlace, string>,
  placeTitles: {
    talpy: "A Talpy Chat window: the chat runs in the background",
    terminal: "Claude in your terminal app",
    panel: "Claude Code's chat tab in VS Code",
  } as Record<NewChatPlace, string>,
  later: {
    background: ["Start in the background", "No window: it's listed right away"],
    queue: ["Start after the limit resets", ""],
    schedule: ["Start later…", "Pick a day and a time next"],
  } as Record<Exclude<NewChatWhen, "now">, [string, string]>,
  needsTaskLater: "Type what Claude should do first: a chat with no window starts with it",
  notTrusted: "Claude doesn't trust this folder yet, and a chat with no window can't ask",
  noPlace: "No chat can open here",
};

export function accountOf(form: NewChatForm, s: NewChatState): NewChatAccount {
  return form.accounts[s.account] ?? form.accounts[0];
}

// The folder an account opens on: its newest one; none known: none (Choose a folder… and Home are offered)
export function defaultFolder(a: NewChatAccount): NewChatFolderAnswer {
  return a.folders.length ? { kind: "listed", index: 0 } : { kind: "none" };
}

export function initialState(form: NewChatForm): NewChatState {
  const a = form.accounts[form.account] ?? form.accounts[0];
  return {
    account: form.accounts[form.account] ? form.account : 0,
    task: form.task,
    folder: a ? defaultFolder(a) : { kind: "none" },
    typed: "",
    chosen: "",
    place: form.place,
    model: form.model, effort: form.effort, mode: form.mode,
  };
}

// Where it opens: the one picked where the account offers it, else its first (null: none offered)
export function placeShown(a: NewChatAccount, s: NewChatState): NewChatPlace | null {
  return a.places.some((p) => p.place === s.place) ? s.place : a.places[0]?.place ?? null;
}

// Another account: the folder kept when it has it too (one picked by its path, or chosen, where folders are chosen),
// else its newest
export function withAccount(form: NewChatForm, s: NewChatState, index: number): NewChatState {
  const to = form.accounts[index];
  if (!to || form.fixed) return s;
  const from = accountOf(form, s);
  const path = folderPath(from, s);
  let folder = defaultFolder(to);
  const same = from.where === to.where; // (one machine: its paths name the same folders)
  if (same && s.folder.kind === "chosen" && to.other === "choose") folder = s.folder;
  else if (same && s.folder.kind === "typed" && to.other === "type") folder = s.folder;
  else if (same && s.folder.kind === "home" && to.home) folder = { kind: "home" };
  else if (same && path) {
    const at = to.folders.findIndex((f) => f.path === path);
    if (at >= 0) folder = { kind: "listed", index: at };
  }
  return { ...s, account: index, folder };
}

// The folder picked, as the account lists it (chosen or typed: as the account takes those); null: none, or a typed one
// that isn't a full path
export function folderPicked(a: NewChatAccount, s: NewChatState): NewChatFolder | null {
  const f = s.folder;
  switch (f.kind) {
    case "listed":
      return a.folders[f.index] ?? null;
    case "home":
      return a.home;
    case "chosen":
      return { path: f.path, short: tildePath(f.path, a.homeDir), talpy: "", background: a.otherBackground };
    case "typed": {
      const path = typedPath(f.text, a.homeDir);
      return path ? { path, short: tildePath(path, a.homeDir), talpy: a.otherTalpy, background: false } : null;
    }
    default:
      return null;
  }
}

function folderPath(a: NewChatAccount, s: NewChatState): string {
  return folderPicked(a, s)?.path ?? "";
}

// What the folder control shows: the folder's short name and whether it's the home folder; null: none picked
export function folderLabel(a: NewChatAccount, s: NewChatState): { text: string; home: boolean } | null {
  if (s.folder.kind === "home") return { text: WORDS.home, home: true };
  const f = folderPicked(a, s);
  return f ? { text: f.short || f.path, home: false } : null;
}

// The task box holds something to start with (a plan carries its own)
export const hasTask = (form: NewChatForm, s: NewChatState): boolean => form.plan || !!s.task.trim();

// The line under Open in: what happens where it opens, then why the folder opens in a terminal instead (Talpy Chat's)
export function placeHint(form: NewChatForm, s: NewChatState): { hint: string; note: string } {
  const a = accountOf(form, s);
  const place = placeShown(a, s);
  const offer = a.places.find((p) => p.place === place);
  if (!offer) return { hint: "", note: "" };
  const f = folderPicked(a, s);
  return { hint: hasTask(form, s) ? offer.task : offer.hint, note: place === "talpy" && f ? f.talpy : "" };
}

// Why Start can't go now ("": it can): when, now or with no window (background, queue, schedule)
export function startProblem(form: NewChatForm, s: NewChatState, when: NewChatWhen = "now"): string {
  const a = accountOf(form, s);
  if (a.blocked) return a.blocked;
  if (s.folder.kind === "typed" && !folderPicked(a, s)) return WORDS.typedProblem;
  const f = folderPicked(a, s);
  if (!f) return WORDS.noFolder;
  if (when === "now") {
    if (!placeShown(a, s)) return WORDS.noPlace;
    return !hasTask(form, s) && a.needsTask ? a.needsTask : "";
  }
  if (!a.later) return WORDS.noPlace;
  if (!hasTask(form, s)) return WORDS.needsTaskLater;
  if (!f.background) return WORDS.notTrusted;
  if (when === "queue" && !a.limit) return WORDS.noPlace;
  return "";
}

// The Start button's other ways (its ▾): with no window now, after the limit resets (only while the account is at
// one), later; each with what it means, or why not now
export function laterChoices(form: NewChatForm, s: NewChatState): { when: Exclude<NewChatWhen, "now">; label: string; detail: string; problem: string }[] {
  const a = accountOf(form, s);
  if (!a.later) return [];
  const whens: Exclude<NewChatWhen, "now">[] = a.limit ? ["background", "queue", "schedule"] : ["background", "schedule"];
  return whens.map((when) => {
    const [label, detail] = WORDS.later[when];
    return { when, label, detail: when === "queue" ? a.limit : detail, problem: startProblem(form, s, when) };
  });
}

// The answer for the core: go (Start) or not (cancelled: the task kept for next time), and when
export function answerFor(form: NewChatForm, s: NewChatState, go: boolean, when: NewChatWhen = "now"): NewChatAnswer {
  const a = accountOf(form, s);
  return {
    go,
    account: s.account,
    task: s.task,
    folder: s.folder,
    place: placeShown(a, s) ?? s.place,
    when,
    model: s.model, effort: s.effort, mode: s.mode,
  };
}

// The words a choice of the model, effort or mode shows on its chip (the effort's with "effort" but Ultracode, as New
// Chat…'s line says it)
export function chipText(kind: "model" | "effort" | "mode", form: NewChatForm, value: string): string {
  const list = kind === "model" ? form.models : kind === "effort" ? form.efforts : form.modes;
  const label = list.find((c) => c.value === value)?.label ?? value;
  return kind === "effort" ? effortWords(value, label) : label;
}

// The next row of a menu ↑ (-1) or ↓ (1) goes to, past those that can't be picked, round; none yet: the first (↓) or
// the last (↑); -1: none to go to
export function menuStep(disabled: readonly boolean[], from: number, step: 1 | -1): number {
  const n = disabled.length;
  for (let k = 1; k <= n; k++) {
    const i = ((from < 0 ? (step === 1 ? -1 : n) : from) + step * k + n * 2) % n;
    if (!disabled[i]) return i;
  }
  return -1;
}
