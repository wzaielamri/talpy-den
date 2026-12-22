// What the app's New chat dialog (components/NewChatDialog.tsx) works out, pure (tested under node): the choices as
// they stand, what each control shows, whether Start can go and why not, and the answer it gives the core
// (core/src/shared/newChat.ts). The core sent every choice and its words; this only keeps track of what's picked.

import { isAcp, type AgentId } from "../../../core/src/agents";
import {
  type NewChatAccount, type NewChatAgent, type NewChatAnswer, type NewChatFolder, type NewChatFolderAnswer, type NewChatForm, type NewChatPlace,
  type NewChatSetup, type NewChatSetupAct, type NewChatSetupAsk, type NewChatWhen, choiceOf, pickable, setupAt, startable, taskWho, tildePath, typedPath,
} from "../../../core/src/shared/newChat";
import { effortWords } from "../../../core/src/shared/pane";

// What's picked: the agent (its index in the form's agents: Claude's, or another agent's on a machine, whose account
// that machine is), Claude's account (its index), the task, the folder, where it opens (as picked: shown where the
// account offers it, placeShown), the model, effort and mode; typed: what's typed in Type a Folder…, kept while it's
// away; chosen: the folder Choose a Folder… picked last
export interface NewChatState {
  agent: number;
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
  chooseFolder: "Choose a Folder…",
  typeFolder: "Type a Folder…",
  home: "Home (~)",
  typedHint: "/home/you/project or ~/project",
  typedProblem: "The folder's full path, e.g. /home/you/project or ~/project",
  noFolder: "Choose the folder it starts in",
  startOther: "Other ways to start",
  account: "Account",
  agent: "Agent",
  machine: "Machine",
  signIn: "Sign In…",
  install: "Install…",
  installPage: "Install Page",
  runWith: (kind: string) => `Run with ${kind}`,
  checkAgain: "Check Again",
  checking: "Checking…",
  notInstalled: "Not installed",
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
    background: ["Start in the Background", "No window: it's listed right away"],
    queue: ["Start After the Limit Resets", ""],
    schedule: ["Start Later…", "Pick a day and a time next"],
  } as Record<Exclude<NewChatWhen, "now">, [string, string]>,
  needsTaskLater: "Type what Claude should do first: a chat with no window starts with it",
  notTrusted: "Claude doesn't trust this folder yet, and a chat with no window can't ask",
  noPlace: "No chat can open here",
};

// Another agent picked, on its machine (null: Claude)
export function agentOf(form: NewChatForm, s: NewChatState): NewChatAgent | null {
  const e = form.agents[s.agent];
  return e?.account && isAcp(e.agent) ? e : null;
}

// The account it starts on: Claude's picked, or the agent's machine; Claude with none (none found yet): nothing to
// start on, Claude's why (and the machines still checked, the form's checking)
export function accountOf(form: NewChatForm, s: NewChatState): NewChatAccount {
  return agentOf(form, s)?.account ?? form.accounts[s.account] ?? form.accounts[0] ?? noAccount(form);
}

function noAccount(form: NewChatForm): NewChatAccount {
  const why = form.agents[0]?.why || WORDS.noPlace;
  return {
    label: "", where: "", machine: "", folders: [], home: null, other: "choose", homeDir: "", otherTalpy: "", otherBackground: false,
    places: [], off: [], blocked: form.checking ? `${why}. ${form.checking}` : why, needsTask: "", limit: "", later: false,
    ...(form.agents[0]?.setup ? { setup: form.agents[0].setup } : {}),
  };
}

// The folder an account opens on: its newest one; none known: none (Choose a Folder… and Home are offered)
export function defaultFolder(a: NewChatAccount): NewChatFolderAnswer {
  return a.folders.length ? { kind: "listed", index: 0 } : { kind: "none" };
}

export function initialState(form: NewChatForm): NewChatState {
  const s: NewChatState = {
    agent: form.agent !== undefined && form.agents[form.agent] ? form.agent : 0,
    account: form.accounts[form.account] ? form.account : 0,
    task: form.task,
    folder: { kind: "none" },
    typed: "",
    chosen: "",
    place: form.place,
    model: form.model, effort: form.effort, mode: form.mode,
  };
  const a = accountOf(form, s);
  return a ? { ...s, folder: defaultFolder(a) } : s;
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
  return { ...s, account: index, folder: keptFolder(accountOf(form, s), to, s) };
}

// Another agent, or the same on another machine (index: its entry in the form's agents; Claude's: its account as
// picked), as another account keeps the folder; a plan's stays Claude's
export function withAgent(form: NewChatForm, s: NewChatState, index: number): NewChatState {
  if (!form.agents[index] || form.fixed) return s;
  const next = { ...s, agent: index };
  const to = accountOf(form, next);
  return to ? { ...next, folder: keptFolder(accountOf(form, s), to, s) } : next;
}

// The folder another account opens on: the one picked, where it's on the same machine and has it too, else its newest
function keptFolder(from: NewChatAccount, to: NewChatAccount, s: NewChatState): NewChatFolderAnswer {
  const same = from.where === to.where; // (one machine: its paths name the same folders)
  if (same && s.folder.kind === "chosen" && to.other === "choose") return s.folder;
  if (same && s.folder.kind === "typed" && to.other === "type") return s.folder;
  if (same && s.folder.kind === "home" && to.home) return { kind: "home" };
  const path = folderPath(from, s);
  const at = same && path ? to.folders.findIndex((f) => f.path === path) : -1;
  return at >= 0 ? { kind: "listed", index: at } : defaultFolder(to);
}

// The Agent menu: Claude, then each agent once, those that can start first, then those installed nowhere (missing:
// its first under the Not installed heading); picked, the entry it goes to (on the machine picked now where it can
// start there, else where it's ready, else where it asks for a sign-in; installed nowhere: on the machine picked now,
// else its first, with its ways in); why: why it doesn't start there right away ("Sign in first"), or where it starts,
// when that isn't on the machine picked now ("Starts on this computer"); where it starts
// nowhere, why not on the machine picked now, else on its first (none under the heading: it says it); problem: it
// can't be picked (that why)
export function agentChoices(form: NewChatForm, s: NewChatState): { agent: AgentId; choice: string; index: number; name: string; icon: string | null; why: string; problem: string; checked: boolean; missing?: true }[] {
  const now = form.agents[s.agent] ?? form.agents[0];
  const where = accountOf(form, s)?.where;
  const out: ReturnType<typeof agentChoices> = [];
  const missing: ReturnType<typeof agentChoices> = [];
  form.agents.forEach((e, n) => {
    const choice = choiceOf(e);
    if (out.some((c) => c.choice === choice) || missing.some((c) => c.choice === choice)) return;
    const mine = form.agents.map((x, i) => ({ x, i })).filter(({ x }) => choiceOf(x) === choice);
    const can = mine.filter(({ x }) => startable(x));
    const set = !can.length ? mine.filter(({ x }) => pickable(x)) : []; // (Claude's: claude isn't installed here, with no account)
    const here = (list: typeof mine) => list.find(({ x }) => x.account?.where === where);
    const to = can.length ? here(can) ?? can.find(({ x }) => x.ready) ?? can[0] : here(set) ?? set[0] ?? mine[0];
    const elsewhere = to.x.account && to.x.account.where !== where ? `Starts ${to.x.account.where || "on this computer"}` : "";
    const why = can.length ? to.x.why || elsewhere : (here(mine)?.x ?? e).why;
    const c = { agent: e.agent, choice, index: to.i, name: e.name, icon: e.icon, why, problem: can.length || set.length ? "" : why, checked: !!now && choice === choiceOf(now) };
    if (set.length && n > 0) missing.push({ ...c, why: "", missing: true });
    else out.push(c);
  });
  return [...out, ...missing];
}

// The account list with another agent picked: its machines (index: its entry), each with why not where it isn't
// ready, else the command it starts with there; problem: it can't be picked there at all. Claude's: none (its accounts)
export function machineChoices(form: NewChatForm, s: NewChatState): { index: number; label: string; why: string; problem: string; checked: boolean }[] {
  const now = agentOf(form, s);
  if (!now) return [];
  return form.agents.flatMap((e, i) =>
    choiceOf(e) === choiceOf(now) && e.account ? [{ index: i, label: e.account.label, why: e.why || e.command || "", problem: pickable(e) ? "" : e.why, checked: i === s.agent }] : []);
}

// The agent picked asks you to sign in on its machine first (Start waits; its Sign In… is offered)
export function needsSignIn(form: NewChatForm, s: NewChatState): boolean {
  const e = agentOf(form, s);
  return !!e && !e.ready && e.signIn;
}

// A newer form (other agents found meanwhile): what's picked stays, unless it can't be picked and the form names an
// entry that can start (no Claude account: the first agent found); one not installed there, with its ways in, stays
// (found meanwhile: it starts there, in its machine's newest folder where none was picked)
export function followForm(form: NewChatForm, s: NewChatState, was?: NewChatForm): NewChatState {
  // (Claude's accounts told again, another list: the one picked stays picked where it is now)
  const before = was && was.accounts !== form.accounts ? was.accounts[s.account] : undefined;
  if (before) {
    const at = form.accounts.findIndex((a) => a.label === before.label && a.where === before.where);
    s = { ...s, account: at >= 0 ? at : 0 };
  }
  const now = form.agents[s.agent];
  const to = form.agent !== undefined ? form.agents[form.agent] : undefined;
  const next = to && startable(to) && !(now && (s.agent > 0 ? pickable(now) : startable(now))) ? withAgent(form, s, form.agent!) : s;
  // (no folder picked, where its machine's folders weren't known: one not installed there has none; found there now,
  // or run with npx, its newest)
  const a = accountOf(form, next);
  return next.folder.kind === "none" && a.folders.length ? { ...next, folder: defaultFolder(a) } : next;
}

// The ways in of what's picked, where it isn't installed (an agent on its machine, Claude on its account, Claude with
// none); null: it is
export function pickedSetup(form: NewChatForm, s: NewChatState): NewChatSetup | null {
  return accountOf(form, s).setup ?? null;
}

// The ask of one of them for the core (dialogSetup): the agent's entry, else Claude's account (-1: none); auto: Check
// Again as the window got the focus back. null: nothing picked has them
export function setupAsk(form: NewChatForm, s: NewChatState, act: NewChatSetupAct, auto = false): NewChatSetupAsk | null {
  const e = agentOf(form, s);
  const agent = e ? s.agent : 0;
  const account = e ? -1 : form.accounts[s.account] ? s.account : form.accounts.length ? 0 : -1;
  return setupAt(form, agent, account) ? { agent, account, act, ...(auto ? { auto: true } : {}) } : null;
}

// The task box's placeholder: Claude's (the core's words), or what the agent picked should do
export function taskHint(form: NewChatForm, s: NewChatState): string {
  const e = agentOf(form, s);
  return e ? `What should ${taskWho(e.agent, e.name)} do? (optional)` : form.taskHint;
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

// The answer for the core: go (Start) or not (cancelled: the task kept for next time), and when; another agent's: its
// entry for the account, and the agent
export function answerFor(form: NewChatForm, s: NewChatState, go: boolean, when: NewChatWhen = "now"): NewChatAnswer {
  const a = accountOf(form, s);
  const e = agentOf(form, s);
  return {
    go,
    account: e ? s.agent : s.account,
    ...(e ? { agent: e.agent } : {}),
    task: s.task,
    folder: s.folder,
    place: placeShown(a, s) ?? s.place,
    when,
    model: s.model, effort: s.effort, mode: s.mode,
  };
}

// The agent's Sign In… as the answer (nothing starts, the task kept for next time)
export function signInAnswer(form: NewChatForm, s: NewChatState): NewChatAnswer {
  return { ...answerFor(form, s, false), signIn: true };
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
