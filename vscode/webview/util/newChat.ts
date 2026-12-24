// What the New Chat dialog (components/NewChatDialog.tsx) works out, pure (tested under node): the choices as
// they stand, what each control shows, whether Start can go and why not, and the answer it gives the core
// (core/src/shared/newChat.ts). The core sent every choice and its words; this only keeps track of what's picked.

import { isAcp, type AgentId } from "../../../core/src/agents";
import { type Choice, choiceText, listOf, menuChoices, type ModelRow, modelRows, NOT_OFFERED, OPTION_KINDS, SEARCH_FROM, type OptionKind } from "../../../core/src/shared/agentOptions";
import { type ChatConfigOption, optionValueText, type PaneChat } from "../../../core/src/shared/pane";
import { hostWhere } from "../../../core/src/shared/model";
import {
  defaultOf, otherFolder, type NewChatAccount, type NewChatAnswer, type NewChatChosen, type NewChatEntry, type NewChatFolder, type NewChatFolderAnswer, type NewChatForm, type NewChatPlace, type NewChatWhen,
  taskWho, tildePath, typedPath,
} from "../../../core/src/shared/newChat";

// What's picked: the machine and the entry there (its id; "": none can start there), the task, the folder, where it
// opens (as picked: shown where the entry offers it, placeShown), the model, effort and mode; touched: you picked
// something, or typed a task (a newer form's default changes nothing then); typed: what's typed in Type a Folder…, kept
// while it's away; chosen: the folder Choose a Folder… picked last, and its machine
export interface NewChatState {
  machine: string;
  entry: string;
  touched: boolean;
  task: string;
  folder: NewChatFolderAnswer;
  typed: string;
  chosen: NewChatChosen | null;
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
  chooseFolder: "Choose a Folder…",
  typeFolder: "Type a Folder…",
  home: "Home (~)",
  typedHint: "/home/you/project or ~/project",
  typedProblem: "The folder's full path, e.g. /home/you/project or ~/project",
  noFolder: "Choose the folder it starts in",
  windowFolder: (name: string) => `${name} (this window's folder)`,
  noWindowFolder: "This window (no folder is open)",
  startOther: "Other Ways to Start",
  agent: "Agent",
  machine: "Machine",
  isDefault: "Default",
  addAgent: "Add Agent…",
  noAgent: "No agent",
  model: "Model",
  effort: "Reasoning effort",
  mode: "Permission mode",
  starred: "Starred",
  recent: "Recent",
  allModels: "All models",
  star: "Star",
  unstar: "Remove Star",
  search: (n: number) => `Search ${n} models`,
  noModels: "No model matches",
  rest: (n: number) => `${n} more. Type to search them.`,
  looking: "Checking which agents are ready…",
  afterFirst: "Any models and modes it offers show here after its first chat on this machine.",
  places: { talpy: "Talpy Chat", terminal: "Terminal", panel: "Claude Code" } as Record<NewChatPlace, string>,
  placeTitles: {
    talpy: "In Talpy Chat: the chat runs in the background",
    terminal: "Claude in a terminal",
    panel: "Claude Code's chat tab in VS Code",
  } as Record<NewChatPlace, string>,
  later: {
    background: ["Start in the Background", "No window: it's listed right away"],
    queue: ["Start After the Limit Resets", ""],
    schedule: ["Start Later…", "Pick a day and a time next"],
  } as Record<Exclude<NewChatWhen, "now">, [string, string]>,
  needsTaskLater: "Type what Claude should do first: a chat with no window starts with it",
  notTrusted: "Claude doesn't trust this folder yet, and a chat with no window can't ask",
  noPlace: "No chat can open here",
  notOffered: (kind: string, value: string) => `${value} isn't offered anymore: pick another ${kind}`,
};

// The entry picked (null: none can start on the machine picked; one that can't start any more is there still: its problem)
export const entryOf = (form: NewChatForm, s: NewChatState): NewChatEntry | null => form.entries.find((e) => e.id === s.entry) ?? null;

const NOWHERE: NewChatAccount = {
  folders: [], home: null, other: "choose", homeDir: "", otherTalpy: "", otherBackground: false, places: [], off: [], needsTask: "", limit: "", later: false,
};

// Where its chat can start (none picked: nowhere)
export const accountOf = (form: NewChatForm, s: NewChatState): NewChatAccount => entryOf(form, s)?.account ?? NOWHERE;

// The folder an account opens on: Home where that's the one asked for, else its newest one; none known: none (Choose a
// Folder… and Home are offered)
export function defaultFolder(a: NewChatAccount): NewChatFolderAnswer {
  if (a.opensHome && a.home) return { kind: "home" };
  return a.folders.length ? { kind: "listed", path: a.folders[0].path } : { kind: "none" };
}

export function initialState(form: NewChatForm): NewChatState {
  const s: NewChatState = {
    machine: form.machine, entry: "", touched: false, task: form.task, folder: { kind: "none" }, typed: "", chosen: null, place: form.place, model: "", effort: "", mode: "",
  };
  // (one drawn in place: as it was left, where that's still listed)
  const k = form.kept;
  if (k && form.entries.some((e) => e.id === k.entry)) {
    const { machine, entry, folder, place, model, effort, mode } = k;
    return { ...s, touched: true, machine, entry, folder, place, model, effort, mode, typed: folder.kind === "typed" ? folder.text : "",
             chosen: folder.kind === "chosen" ? { machine, path: folder.path } : null };
  }
  return on(form, s, form.entries.find((e) => e.id === form.entry), form.machine);
}

// Another form in the place of one drawn in place (was), which was started, or let go while it was out of sight: what's
// picked and typed stays in the second case, where it's still listed
export function nextForm(form: NewChatForm, s: NewChatState, was: NewChatForm, started: boolean): NewChatState {
  if (started || !s.touched) return initialState(form);
  return form.entries.some((e) => e.id === s.entry) ? followForm(form, s, was) : { ...initialState(form), task: s.task, touched: true };
}

// Where it opens: the one picked where it's offered, else its first (null: none offered)
export function placeShown(a: NewChatAccount, s: NewChatState): NewChatPlace | null {
  return a.places.some((p) => p.place === s.place) ? s.place : a.places[0]?.place ?? null;
}

// The state on another entry (none: nothing can start on machine): what it starts with, and the folder kept where it
// has it too, else its newest
function on(form: NewChatForm, s: NewChatState, to: NewChatEntry | undefined, machine: string): NewChatState {
  if (!to) return { ...s, entry: "", machine, folder: { kind: "none" }, model: "", effort: "", mode: "" };
  const was = entryOf(form, s);
  const folder = was ? keptFolder(was.account, to.account, s, s.machine === to.machine) : defaultFolder(to.account);
  // (the same agent, another account or machine of it: what's picked stays where it's offered there)
  const option = (kind: OptionKind) => (was?.agent === to.agent && offers(to, kind, s[kind]) ? s[kind] : to.starts[kind]);
  return { ...s, entry: to.id, machine: to.machine, folder, model: option("model"), effort: option("effort"), mode: option("mode") };
}

// An entry can start with that model, effort or mode: its own default, what it's set to start with, or one it lists
const offers = (e: NewChatEntry, kind: OptionKind, value: string): boolean => !value || value === e.starts[kind] || listOf(e.options, kind).some((c) => c.value === value);

// Something picked, or a task typed
export const picked = (s: NewChatState, change: Partial<NewChatState>): NewChatState => ({ ...s, ...change, touched: true });

// The entries that can start on a machine now
const readyOn = (form: NewChatForm, machine: string): NewChatEntry[] => form.entries.filter((e) => e.machine === machine && !e.problem);

// Another agent (or another of Claude's accounts) of the machine picked; a plan's stays as it is
export function withEntry(form: NewChatForm, s: NewChatState, id: string): NewChatState {
  const to = form.entries.find((e) => e.id === id);
  return !to || form.fixed || id === s.entry ? s : { ...on(form, s, to, to.machine), touched: true };
}

// Another machine: the same agent there (a Claude account by its name, else any of Claude's), else the one it opens on
// there, else its first
export function withMachine(form: NewChatForm, s: NewChatState, id: string): NewChatState {
  if (form.fixed || id === s.machine || !form.machines.some((m) => m.id === id)) return s;
  const was = entryOf(form, s);
  const there = readyOn(form, id);
  const same = there.filter((e) => e.agent === was?.agent);
  return { ...on(form, s, same.find((e) => e.name === was?.name) ?? defaultOf(same) ?? defaultOf(there), id), touched: true };
}

// The folder another entry opens on: the one picked, where it's on the same machine and has it too, else its newest
function keptFolder(from: NewChatAccount, to: NewChatAccount, s: NewChatState, same: boolean): NewChatFolderAnswer {
  if (same && s.folder.kind === "chosen" && to.other === "choose") return s.folder;
  if (same && s.folder.kind === "typed" && to.other === "type") return s.folder;
  if (same && s.folder.kind === "home" && to.home) return { kind: "home" };
  const path = folderPicked(from, s)?.path ?? "";
  return same && path && to.folders.some((f) => f.path === path) ? { kind: "listed", path } : defaultFolder(to);
}

// A newer form (a machine answered, a model starred): what you picked stays, also while it can't start (its problem says
// why); nothing picked yet: the form's own (its default came in), the folder kept there. With no entry yet, the form's
// own on that machine, or on a machine you picked its default. A folder it doesn't list any more stays, as one chosen
export function followForm(form: NewChatForm, s: NewChatState, was: NewChatForm): NewChatState {
  const now = entryOf(form, s);
  const before = entryOf(was, s);
  if (!s.touched && form.entry && form.entry !== s.entry) {
    const to = form.entries.find((e) => e.id === form.entry);
    const next = on(form, { ...s, entry: "" }, to, form.machine);
    return to && before ? { ...next, folder: keptFolder(before.account, to.account, s, s.machine === to.machine) } : next;
  }
  if (!now) {
    if (s.entry) return s;
    const to = s.machine === form.machine ? form.entries.find((e) => e.id === form.entry) : defaultOf(readyOn(form, s.machine));
    return to ? on(form, s, to, s.machine) : s;
  }
  const f = s.folder;
  if (f.kind === "none") return defaultFolder(now.account).kind === "none" ? s : { ...s, folder: defaultFolder(now.account) };
  if (f.kind !== "listed" || now.account.folders.some((x) => x.path === f.path)) return s;
  if (!s.touched) return { ...s, folder: defaultFolder(now.account) };
  const other = otherFolder(now.account, f.path);
  return { ...s, folder: other, ...(other.kind === "chosen" ? { chosen: { machine: s.machine, path: f.path } } : { typed: f.path }) };
}

// The Agent menu: what can start on the machine picked, the default one marked (and the one picked, also while it can't)
export function agentRows(form: NewChatForm, s: NewChatState): { id: string; agent: AgentId; name: string; detail: string; checked: boolean }[] {
  return form.entries.filter((e) => e.machine === s.machine && (!e.problem || e.id === s.entry))
    .map((e) => ({ id: e.id, agent: e.agent, name: e.name, detail: e.isDefault ? WORDS.isDefault : "", checked: e.id === s.entry }));
}

export const machineLabel = (form: NewChatForm, s: NewChatState): string => form.machines.find((m) => m.id === s.machine)?.label ?? "";

// Nothing can start on the machine picked: so (or that it's still looked at, or didn't answer, or an agent there
// waits for its adapter)
export function noneReady(form: NewChatForm, s: NewChatState): string {
  if (entryOf(form, s)) return "";
  const m = form.machines.find((x) => x.id === s.machine);
  if (m?.note || m?.needs) return m.note || m.needs!;
  return `No agent is ready ${m?.id ? hostWhere(m.id) : "on this computer"}.`;
}

// The task box's placeholder: what the agent picked should do (a plan's: what you add to it)
export function taskHint(form: NewChatForm, s: NewChatState): string {
  if (form.plan) return "Anything to add to the plan? (optional)";
  const e = entryOf(form, s);
  return `What should ${!e ? "the agent" : isAcp(e.agent) ? taskWho(e.agent, e.name) : "Claude"} do? (optional)`;
}

// The folder picked, as the account lists it (chosen or typed: as the account takes those); null: none, or a typed one
// that isn't a full path
export function folderPicked(a: NewChatAccount, s: NewChatState): NewChatFolder | null {
  const f = s.folder;
  switch (f.kind) {
    case "listed":
      return a.folders.find((x) => x.path === f.path) ?? null;
    case "home":
      return a.home;
    case "chosen":
      return { path: f.path, short: tildePath(f.path, a.homeDir), talpy: a.otherTalpy, background: a.otherBackground };
    case "typed": {
      const path = typedPath(f.text, a.homeDir);
      return path ? { path, short: tildePath(path, a.homeDir), talpy: a.otherTalpy, background: false } : null;
    }
    default:
      return null;
  }
}

// Where it opens, the place's own folder (Claude Code's chat tab in the VS Code window itself, NewChatPlaceOffer), in
// words; null: the one picked
export function ownFolder(a: NewChatAccount, s: NewChatState): string | null {
  const place = placeShown(a, s);
  const folder = a.places.find((p) => p.place === place)?.folder;
  return folder === undefined ? null : folder ? WORDS.windowFolder(folder) : WORDS.noWindowFolder;
}

// A folder chosen in the folder dialog (told by the core): the folder now, on the machine it's on; another machine
// picked meanwhile stays, and the folder with it
export function withChosen(s: NewChatState, chosen: NewChatChosen): NewChatState {
  return picked(s, { chosen, ...(chosen.machine === s.machine ? { folder: { kind: "chosen" as const, path: chosen.path } } : {}) });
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
  const none = noneReady(form, s);
  if (none) return none;
  const e = entryOf(form, s)!;
  if (e.problem) return e.problem;
  const gone = OPTION_KINDS.find((k) => !offers(e, k, s[k]));
  if (gone) return WORDS.notOffered(WORDS[gone].toLowerCase(), s[gone]);
  const a = accountOf(form, s);
  if (when === "now" && ownFolder(a, s) !== null) return !hasTask(form, s) && a.needsTask ? a.needsTask : "";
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
// one), later; each with what it means, or why not now. None where Claude Code's own chat tab is picked: it has no
// permission mode here, nor another folder than the window's in VS Code, so neither shows, and a task with no window
// would start with both unseen
export function laterChoices(form: NewChatForm, s: NewChatState): { when: Exclude<NewChatWhen, "now">; label: string; detail: string; problem: string }[] {
  const a = accountOf(form, s);
  if (!a.later || placeShown(a, s) === "panel") return [];
  const whens: Exclude<NewChatWhen, "now">[] = a.limit ? ["background", "queue", "schedule"] : ["background", "schedule"];
  return whens.map((when) => {
    const [label, detail] = WORDS.later[when];
    return { when, label, detail: when === "queue" ? a.limit : detail, problem: startProblem(form, s, when) };
  });
}

// The answer for the core: go (Start) or not (cancelled: the task kept for next time), and when; add: Add Agent… on
// the machine picked
export function answerFor(form: NewChatForm, s: NewChatState, go: boolean, when: NewChatWhen = "now", add = false): NewChatAnswer {
  return {
    go,
    ...(add ? { add: true as const } : {}),
    machine: s.machine,
    entry: s.entry,
    task: s.task,
    folder: s.folder,
    place: placeShown(accountOf(form, s), s) ?? s.place,
    when,
    model: s.model, effort: s.effort, mode: s.mode,
  };
}

// The chips of what it starts with: the kinds the agent offers (or that are set), in words; none known yet: hint says
// when they come (another agent's)
export function chipsOf(form: NewChatForm, s: NewChatState): { chips: { kind: OptionKind; label: string; text: string }[]; hint: string } {
  const e = entryOf(form, s);
  if (!e) return { chips: [], hint: "" };
  const chips = OPTION_KINDS.filter((k) => listOf(e.options, k).length || s[k]).map((kind) => ({ kind, label: WORDS[kind], text: choiceText(kind, e.options, s[kind]) }));
  return { chips, hint: chips.length ? "" : WORDS.afterFirst };
}

// A choice of a menu of what it starts with; section: the heading over it ("": a line); star: it can be starred; gone: a
// starred model the agent doesn't offer any more, there for its star alone; rest: on the last row, how many more there
// are, not listed
export interface OptionRow { value: string; label: string; detail: string; checked: boolean; section?: string; starred?: boolean; gone?: true; rest?: number }

// A menu's rows at most (a model server may have 1,000 models, slow to draw): its search looks through all of them
export const ROWS_MAX = 200;

/** The rows of the model, effort or mode menu of an agent's options: the models with the starred ones first, then those
 * used last (section headings where there are), what new chats start with marked (the agent's own default says so by its
 * name); query: what's typed in its search box; the first ROWS_MAX of them, the one picked always among them */
export function optionRows(kind: OptionKind, e: OptionsEntry, value: string, query = ""): OptionRow[] {
  const starred = kind === "model" ? e.starred : [];
  return sections(kind === "model", modelRows(menuChoices(kind, e.options, value, starred), starred, e.starts[kind], query, kind === "model" ? e.recent : []), value);
}
export type OptionsEntry = Pick<NewChatEntry, "options" | "starts" | "starred" | "recent">;

/** The rows of one of a running chat's own settings (its agent's), its model's as a new chat's: no default of the agent's
 * among them, as the chat is set to one of them */
export function settingRows(o: ChatConfigOption, value: string, models: PaneChat["models"], query = ""): OptionRow[] {
  const model = o.category === "model";
  const list: Choice[] = (o.options ?? []).map((c) => ({ value: c.value, label: c.name, ...(c.description ? { detail: c.description } : {}) }));
  if (!list.some((c) => c.value === value)) list.unshift({ value, label: optionValueText(value), detail: NOT_OFFERED });
  return sections(model, modelRows(list, model ? models?.starred ?? [] : [], "", query, model ? models?.recent : []), value);
}

function sections(star: boolean, rows: ReturnType<typeof modelRows>, value: string): OptionRow[] {
  const row = (r: ModelRow, section?: string): OptionRow => ({
    value: r.value, label: r.label, detail: [r.detail ?? "", r.isDefault && r.value ? WORDS.isDefault : ""].filter(Boolean).join(" · "), checked: r.value === value,
    ...(section !== undefined ? { section } : {}), ...(star && r.value ? { starred: r.starred } : {}), ...(r.gone && r.value !== value ? { gone: true as const } : {}),
  });
  const top = [...rows.starred.map((r, i) => row(r, i ? undefined : WORDS.starred)), ...rows.recent.map((r, i) => row(r, i ? undefined : WORDS.recent))];
  const others = rows.others.slice(0, Math.max(0, ROWS_MAX - top.length));
  const own = rows.others.slice(others.length).find((r) => r.value === value);
  if (own) others.push(own);
  const out = [...top, ...others.map((r, i) => row(r, !i && top.length ? WORDS.allModels : undefined))];
  const rest = rows.others.length - others.length;
  if (rest) out[out.length - 1].rest = rest;
  return out;
}

/** The search box's words over a model list worth searching (its models), else "" */
export function searchHint(kind: OptionKind, e: Pick<NewChatEntry, "options">): string {
  return hintFor(kind === "model" ? listOf(e.options, "model").filter((c) => c.value).length : 0);
}
export const settingHint = (o: ChatConfigOption): string => hintFor(o.category === "model" ? o.options?.length ?? 0 : 0);
const hintFor = (n: number): string => (n >= SEARCH_FROM ? WORDS.search(n) : "");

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
