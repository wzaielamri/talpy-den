// The dashboard with four coding agents' chats at work (harness.tsx's ?story=1: Claude, GitHub Copilot, Codex and Gemini
// CLI, one chat each on this computer, and the SSH host build-server with none), for recordings of the page in use. Its
// chats stay as they are till they're told or answered, each in the words the core would use:
// - window.story.tell("ask"): GitHub Copilot's chat asks to run a command; Allow Once (a click) sends it back to work
// - window.story.tell("limit"): Claude's chat stops at its usage limit
// - New Chat…: the dialog, those four agents on both machines; Start brings the chat's row, on the machine picked
// - a chat's ⋯ → Continue With…: the dialog on another agent, with the summary shared/continueWith.ts makes of it

import type { AgentId } from "../../core/src/agents";
import type { AgentOptions } from "../../core/src/shared/agentOptions";
import type { ChatAct } from "../../core/src/shared/chatMenu";
import { continueBrief } from "../../core/src/shared/continueWith";
import { demoState } from "../../core/src/shared/demo";
import { entryId, type NewChatAnswer, type NewChatEntry, type NewChatForm } from "../../core/src/shared/newChat";
import type { PaneItem } from "../../core/src/shared/pane";
import { ACP_OPTION, type Answers, type ChatRef, type Decision, type Group, type HostMessage, type Session, type ViewState } from "../../core/src/shared/types";
import { newChatForm } from "./newChatForm";

const MIN = 60_000;
const HOST = "build-server";
const CLAUDE = "claude-code";
const COPILOT = "acp:github-copilot-cli", CODEX = "acp:codex-acp", GEMINI = "acp:gemini";
// (in New Chat's order: Claude, then the registry's featured ones, core/src/agents/acp/registry.ts)
const AGENTS: [id: string, name: string, model: string][] = [
  [CLAUDE, "Claude", "Opus"], [GEMINI, "Gemini CLI", "Gemini 3 Pro"], [CODEX, "Codex", "GPT-5-Codex"], [COPILOT, "GitHub Copilot", "GPT-5"]];

interface StoryChat { id: string; agent: string; host: string; name: string; folder: string; context: number; state: "working" | "waiting" | "stopped"; since: number; startedAt: number }

let chats: StoryChat[] = [];
let nextId = 5, dialogId = 0;

const cwdOf = (folder: string): string => folder.replace(/^~/, "/home/alice");

function start(at: number): void {
  const chat = (id: string, agent: string, name: string, folder: string, context: number, minutes: number): StoryChat =>
    ({ id, agent, host: "", name, folder, context, state: "working", since: at - minutes * MIN, startedAt: at - (minutes + 40) * MIN });
  chats = [
    chat("story-1", CODEX, "Speed up the search index", "~/projects/search", 47, 12),
    chat("story-2", CLAUDE, "Migrate the schema", "~/projects/api-server", 58, 9),
    chat("story-3", COPILOT, "Fix the login page", "~/projects/webapp", 32, 6),
    chat("story-4", GEMINI, "Translate the settings page", "~/projects/docs-site", 21, 3),
  ];
}

// A chat's row, as the core has it (another agent's: core/src/agents/acp/status.ts sessionOf)
function sessionOf(c: StoryChat, like: Session, at: number): Session {
  const acp = c.agent !== CLAUDE;
  return {
    ...like, key: c.id, sessionId: c.id, chatId: c.id, name: c.name, cwd: cwdOf(c.folder), cwdShort: c.folder, state: c.state === "stopped" ? "idle" : c.state,
    since: c.since, startedAt: c.startedAt, context: c.context, contextLeft: null, model: AGENTS.find(([id]) => id === c.agent)![2],
    agents: null, workflows: null, tasks: null, changes: null, plan: null, peek: null, overlaps: [], starred: false, reason: "", detail: "",
    permission: null, stopped: null,
    ...(acp ? { agent: c.agent as AgentId, agentName: AGENTS.find(([id]) => id === c.agent)![1], profileDir: c.agent, profile: "", kind: "chat", entrypoint: "acp", pid: null } : {}),
    ...(c.state === "waiting" ? {
      reason: "permission", waitingFor: "permission prompt",
      permission: { tool: "execute", line: "npm test -- login", key: "ask-1", command: "npm test -- login", file: "", diff: [], always: "", request: "ask-1", toolUse: null, answer: "acp",
        options: [{ id: "once", label: "Allow Once", kind: "allow_once" }, { id: "always", label: "Always Allow", kind: "allow_always" }, { id: "no", label: "Deny", kind: "reject_once" }] },
    } : {}),
    ...(c.state === "stopped" ? { stopped: { kind: "limit", window: "five_hour", text: `You've hit your session limit · resets ${clock(resetsAt(c))}`, at: c.since, resetsAt: resetsAt(c), over: false } } : {}),
  } as Session;
}

// (its limit resets two hours on, at a whole ten minutes)
const resetsAt = (c: StoryChat): number => Math.ceil((c.since + 120 * MIN) / (10 * MIN)) * 10 * MIN;
const clock = (at: number): string => new Date(at).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" }).replace(" ", "").toLowerCase();

// The plan usage of the two that tell theirs: Claude's (full while its chat is at the limit) and GitHub Copilot's
function usageOf(agent: string, at: number): Group["limits"] {
  const full = chats.find((c) => c.agent === CLAUDE && c.state === "stopped");
  const window = (key: string, label: string, pct: number, resetsAt: number) => ({ key, label, pct, resetsAt, reset: false });
  return agent === CLAUDE ? { updatedAt: at - MIN, windows: [window("five_hour", "5h", full ? 100 : 74, full ? resetsAt(full) : at + 120 * MIN)] }
    : agent === COPILOT ? { updatedAt: at - MIN, windows: [{ ...window("premium_interactions", "AI credits", 35, at + 9 * 24 * 60 * MIN), unit: "AI credits", used: 524.4, total: 1500 }] } : null;
}

export function storyState(at: number): ViewState {
  if (!chats.length) start(at);
  const state = demoState(at), one = state.status!.groups[0];
  const groupsOn = (host: string): Group[] => AGENTS.filter(([id]) => id === CLAUDE || chats.some((c) => c.host === host && c.agent === id)).map(([id, name]) => ({
    ...one, limits: usageOf(id, at), recent: [], recentCount: 0, plans: [], memories: [], instructions: [], projects: [],
    ...(id === CLAUDE ? {} : { id, agent: id as AgentId, agentName: name, name, title: name, plan: null, profiles: [], profileKeys: [] }),
    sessions: chats.filter((c) => c.host === host && c.agent === id).map((c) => sessionOf(c, one.sessions[0], at)),
  } as Group));
  state.status = { ...state.status!, groups: groupsOn(""), queue: [], marks: [] };
  const host = state.hosts[0];
  state.hosts = [{ ...host, name: HOST, current: false, result: { ...host.result!, host: HOST, groups: groupsOn(HOST) } }];
  state.settings = { ...state.settings, reopenIn: "talpyChat", clickOpens: "talpyChat", clock: "12h" };
  state.demo = false;
  return state;
}

// New Chat's form: those four agents, ready on this computer and on build-server (dev/newChatForm.ts's accounts, with
// their folders)
function form(more: Partial<NewChatForm> = {}): NewChatForm {
  const like = newChatForm(new URLSearchParams("more=1"));
  const claude = like.entries[0], other = like.entries.find((e) => e.agent === GEMINI)!;
  const folder = (e: NewChatEntry, path: string) => ({ ...e.account.folders[0], path, short: path.replace("/home/alice", "~") });
  const paths = { "": ["webapp", "api-server", "search", "docs-site"], [HOST]: ["webapp", "search"] };
  const list = (label: string): AgentOptions => ({ models: [{ value: "", label: "Default model", detail: label }, { value: label, label }], efforts: [], modes: [] });
  const entries = Object.entries(paths).flatMap(([machine, folders]) => AGENTS.map(([id, name, model]): NewChatEntry => {
    const e = id === CLAUDE ? claude : other;
    return { ...e, id: entryId(machine, id), agent: id as AgentId, name, machine, isDefault: id === CLAUDE, account: { ...e.account, folders: folders.map((f) => folder(e, `/home/alice/projects/${f}`)) },
             ...(id === CLAUDE ? {} : { options: list(model) }) };
  }));
  return { ...like, machines: [{ id: "", label: "This computer", note: "" }, { id: HOST, label: HOST, note: "" }], entries, entry: entries[0].id, machine: "", ...more };
}

// What Continue With… is told of Claude's chat: what was asked in it, its tasks, its files and its last reply
function brief(c: StoryChat): string {
  const items = [
    { kind: "you", key: "u1", text: "Move the orders table to the new schema, and keep the old columns readable until the next release." },
    { kind: "claude", key: "m1", text: "The new tables and the backfill are in. The importer still writes to the old columns; I was switching it over." },
  ] as PaneItem[];
  const tasks = [["Create the new tables", "completed"], ["Backfill the orders", "completed"], ["Switch the importer over", "in_progress"], ["Run the migration tests", "pending"]]
    .map(([subject, status]) => ({ subject, status }));
  return continueBrief({ name: c.name, who: "Claude", items, more: false, tasks, files: ["db/migrations/042_orders.sql", "src/importer.ts"], state: "stopped" });
}

export function tellStory(send: (m: HostMessage) => void): void {
  const show = (): void => send({ type: "state", state: storyState(Date.now()) });
  const turn = (c: StoryChat, state: StoryChat["state"]): void => void Object.assign(c, { state, since: Date.now() });
  const dialog = (f: NewChatForm): void => send({ type: "dialog", dialog: { kind: "newChat", id: ++dialogId, form: f } } as never);
  (window as unknown as { story: unknown }).story = {
    tell(what: "ask" | "limit"): void {
      const c = chats.find((x) => x.agent === (what === "ask" ? COPILOT : CLAUDE))!;
      turn(c, what === "ask" ? "waiting" : "stopped");
      show();
      // (as core/src/transitions.ts words them)
      send(what === "ask" ? { type: "petEvent", kind: "waiting", text: `${c.name} needs you!`, key: c.id } : { type: "petEvent", kind: "limit", text: `${c.name} hit the usage limit.`, key: c.id });
    },
  };
  window.addEventListener("harness-post", (event) => {
    const m = (event as CustomEvent).detail as { type: string; id: number; chat: ChatRef; act: ChatAct; decision: Decision; answers?: Answers; newChat?: NewChatAnswer };
    const chat = chats.find((c) => c.id === m.chat?.sessionId);
    if (m.type === "answerPermission" && chat && m.decision === "pick" && m.answers?.[ACP_OPTION][0] !== "no")
      setTimeout(() => (turn(chat, "working"), show()), 250);
    if (m.type === "newChat") dialog(form());
    if (m.type === "chatAct" && chat) {
      send({ type: "chatActDone", id: m.id, ok: true });
      if (m.act.act !== "continueWith") return;
      const f = form();
      dialog({ ...f, title: `Continue “${chat.name}” with…`, task: brief(chat), entry: f.entries.find((e) => e.agent !== chat.agent)!.id,
        entries: f.entries.map((e) => ({ ...e, account: { ...e.account, folders: [...e.account.folders].sort((a, b) => Number(b.short === chat.folder) - Number(a.short === chat.folder)) } })) });
    }
    if (m.type === "dialogAnswer" && m.newChat) {
      const a = m.newChat;
      if (!a.go) return;
      const at = Date.now(), entry = form().entries.find((e) => e.id === a.entry)!;
      setTimeout(() => {
        // (called by its first message's first line, as any chat its agent hasn't given a title)
        chats.push({ id: `story-${nextId++}`, agent: entry.agent, host: a.machine, name: a.task.split("\n", 1)[0], folder: a.folder.kind === "listed" ? a.folder.path.replace("/home/alice", "~") : "~",
          context: 4, state: "working", since: at, startedAt: at });
        show();
      }, 600);
    }
  });
  show();
  send({ type: "visible", visible: true });
}
