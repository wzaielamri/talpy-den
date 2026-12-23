// A made-up New Chat dialog's form (core/src/shared/newChat.ts), as the core would send the app's page one, for the dev
// pages (harness.tsx's ?dialog=newchat, newChatHarness.tsx): on this computer two Claude accounts, GitHub Copilot (its
// models and modes known) and a model server of 23 models, two starred; on gpu-lab one Claude account and Gemini CLI,
// nothing known of it yet; build-box still checked; web on gpu-lab with nothing ready. stars=a,b: the server's starred
// models; folders=0: no folder known here yet; accounts=1: one Claude account here and nothing else; plan=1: a plan it
// carries out; limit=1: the account at its usage limit; effort=ultracode (or another): the effort Claude starts with
// (Extra high); entry=N: it opens on that one of them; gone=1: that one can't start any more; checking=1: that one is
// still looked for; none=1: nothing ready anywhere; needs=1: Codex added on this computer, its adapter not there; more=1: Codex and Gemini CLI on this computer too; mix=1: Claude
// (one account), Codex, Gemini CLI, GitHub Copilot, goose and the model server on this computer, and build-server beside
// it; title=, task=: its title and its task (Continue With…'s); vscode=NAME: a VS Code window's, NAME the folder it has open (none: ""),
// host=1: connected to gpu-lab, whose folders its own dialog shows

import { CLAUDE_OPTIONS, NOTHING_SET, type AgentOptions, type Choice } from "../../core/src/shared/agentOptions";
import { entryId, type NewChatAccount, type NewChatChosen, type NewChatEntry, type NewChatFolder, type NewChatForm, type NewChatPlaceOffer } from "../../core/src/shared/newChat";

export function newChatForm(params: URLSearchParams): NewChatForm {
  const folder = (path: string, extra: Partial<NewChatFolder> = {}): NewChatFolder =>
    ({ path, short: path.replace(/^\/home\/alice/, "~"), talpy: "", background: true, ...extra });
  const code = params.get("vscode"); // (null: the app's)
  const terminal = code === null ? "your terminal app" : "a terminal here";
  const places: NewChatPlaceOffer[] = [
    { place: "talpy", hint: "Your first message there starts it, in the background", task: "It starts in the background, Talpy Chat open on it" },
    { place: "terminal", hint: `Claude in ${terminal}`, task: `It starts at once, in ${terminal}` },
    { place: "panel", hint: "Claude Code's chat tab in VS Code", task: "Claude Code's chat tab in VS Code, the task typed in for you to send", ...(code === null ? {} : { folder: code }) },
  ];
  const here: NewChatAccount = {
    folders: params.get("folders") === "0" ? [] : [
      folder("/home/alice/projects/webapp"), folder("/home/alice/projects/api"),
      folder("/home/alice/Documents/notes", { talpy: "Opens in a terminal: Claude doesn't trust this folder yet", background: false }),
      folder("/home/alice/projects/dashboard"),
    ],
    home: { path: "/home/alice", short: "~", talpy: "Opens in a terminal, where Claude asks whether to trust it", background: false },
    other: "choose", homeDir: "/home/alice", otherTalpy: "", otherBackground: true,
    places, off: [], needsTask: "", limit: params.get("limit") === "1" ? "in 1h 12m, at 14:00" : "", later: true,
  };
  const lab: NewChatAccount = {
    folders: [], home: { path: "", short: "~", talpy: "Opens in a terminal: Claude may not trust this folder yet", background: false },
    other: params.get("host") === "1" ? "choose" : "type", homeDir: "/home/alice", otherTalpy: "Opens in a terminal: Claude may not trust this folder yet", otherBackground: false,
    places: places.slice(0, 2), off: [], needsTask: "", limit: "", later: true,
  };
  // (a machine as another agent has it: its folders, Talpy Chat alone, nothing later)
  const agentPlace: NewChatPlaceOffer = { place: "talpy", hint: "It starts now, Talpy Chat open on it", task: "It starts now with the task, Talpy Chat open on it" };
  const agentHere: NewChatAccount = {
    ...here, folders: here.folders.map((f) => ({ ...f, talpy: "", background: false })), home: { path: "/home/alice", short: "~", talpy: "", background: false },
    otherTalpy: "", otherBackground: false, places: [agentPlace], limit: "", later: false,
  };
  const starts = { model: "opus", effort: params.get("effort") ?? "xhigh", mode: "auto" };
  const list = (...names: string[]): Choice[] => names.map((n) => ({ value: n, label: n }));
  const none: AgentOptions = { models: [], efforts: [], modes: [] };
  const copilot: AgentOptions = {
    models: [{ value: "", label: "Default model", detail: "gpt-5" }, ...list("gpt-5", "gpt-5-mini", "gemini-3-pro")],
    efforts: list("low", "medium", "high"), modes: [{ value: "agent", label: "Agent" }, { value: "plan", label: "Plan" }],
  };
  const models = ["qwen3-coder", "gpt-oss-120b", "deepseek-v3.2", "gemma-4-27b", "llama-4-scout", ...Array.from({ length: Number(params.get("models") ?? 23) - 5 }, (_, i) => `model-${i + 6}`)];
  // (id: the account's own, the same whatever it's called; one alone is just Claude)
  const claude = (machine: string, id: string, account: NewChatAccount, isDefault = false, name = id): NewChatEntry =>
    ({ id: entryId(machine, id), agent: "claude-code", name, machine, isDefault, account, options: CLAUDE_OPTIONS, starts, starred: [] });
  const one = params.get("accounts") === "1", mix = params.get("mix") === "1";
  const plan = params.get("plan") === "1";
  const other = (agent: NewChatEntry["agent"], name: string, options: AgentOptions, model = ""): NewChatEntry =>
    ({ id: entryId("", agent), agent, name, machine: "", isDefault: false, account: agentHere, options, starts: { ...NOTHING_SET, model }, starred: [] });
  const codex: AgentOptions = {
    models: [{ value: "", label: "Default model", detail: "GPT-5-Codex" }, { value: "gpt-5-codex", label: "GPT-5-Codex" }, { value: "gpt-5", label: "GPT-5" }],
    efforts: list("Low", "Medium", "High"), modes: list("Read-only", "Workspace access", "Auto review", "Full access"),
  };
  const entries: NewChatEntry[] = params.get("none") === "1" ? [] : one ? [claude("", "Claude (work)", here, true, "Claude")] : mix ? [
    claude("", "Claude (work)", here, false, "Claude"), other("acp:codex-acp", "Codex", codex), other("acp:gemini", "Gemini CLI", none), other("acp:github-copilot-cli", "GitHub Copilot", copilot),
    other("acp:goose", "goose", none), other("acp:server-0123456789abcdef", "Work models (OpenCode)", { ...none, models: list(...models) }, "qwen3-coder"),
  ] : [
    claude("", "Claude (work)", here, true), claude("", "Claude (personal)", { ...here, limit: "" }),
    { id: entryId("", "acp:github-copilot-cli"), agent: "acp:github-copilot-cli", name: "GitHub Copilot", machine: "", isDefault: false, command: "/usr/bin/copilot --acp", account: agentHere, options: copilot, starts: NOTHING_SET, starred: [] },
    ...(params.get("more") === "1" ? [["acp:codex-acp", "Codex"], ["acp:gemini", "Gemini CLI"]].map(([agent, name]) => (
      { id: entryId("", agent), agent: agent as NewChatEntry["agent"], name, machine: "", isDefault: false, account: agentHere, options: none, starts: NOTHING_SET, starred: [] })) : []),
    { id: entryId("", "acp:server-0123456789abcdef"), agent: "acp:server-0123456789abcdef", name: "Work models (OpenCode)", machine: "", isDefault: false, account: agentHere,
      options: { ...none, models: [{ value: "", label: "Default model", detail: models[0] }, ...list(...models)] }, starts: { ...NOTHING_SET, model: "qwen3-coder" },
      starred: params.get("stars")?.split(",") ?? ["qwen3-coder", "gpt-oss-120b"] },
    claude("gpu-lab", "Claude (work)", lab, true),
    { id: entryId("gpu-lab", "acp:gemini"), agent: "acp:gemini", name: "Gemini CLI", machine: "gpu-lab", isDefault: false, account: { ...agentHere, folders: [], other: "type" }, options: none, starts: NOTHING_SET, starred: [] },
  ];
  const opens = entries[Number(params.get("entry") ?? 0)];
  if (opens && params.get("checking") === "1") Object.assign(opens, { problem: `Checking ${opens.machine || "this computer"}…`, pending: true });
  if (opens && params.get("gone") === "1") opens.problem = `${opens.name} isn't installed ${opens.machine ? `on ${opens.machine}` : "on this computer"} anymore.`;
  return {
    title: params.get("title") ?? (plan ? "Carry out “Split the parser in two”" : "New Chat"), plan, task: params.get("task") ?? "",
    machines: [{ id: "", label: "This computer", note: "", ...(params.get("needs") === "1" ? { needs: "Codex needs its adapter before it can start on this computer. Choose Add Agent… to install it." } : {}) },
      ...(one ? [] : mix ? [{ id: "build-server", label: "build-server", note: "" }] : [{ id: "gpu-lab", label: "gpu-lab", note: "" }, { id: "build-box", label: "build-box", note: "Checking…" }, { id: "docker:web@gpu-lab", label: "web on gpu-lab", note: "" }])],
    entries: plan ? entries.slice(0, 1) : entries, entry: opens?.id ?? "", machine: opens?.machine ?? "", fixed: plan, place: "talpy",
  };
}

// The folder Choose a Folder… picks (the app's or VS Code's folder dialog's, made up), on the machine of the entry it's
// asked for
export const CHOSEN_FOLDER = "/home/alice/projects/new-thing";
export const chosenFor = (entry: string, params: URLSearchParams): NewChatChosen =>
  ({ machine: newChatForm(params).entries.find((e) => e.id === entry)?.machine ?? "", path: CHOSEN_FOLDER });
