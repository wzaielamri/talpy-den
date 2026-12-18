// A made-up New chat dialog's form (core/src/shared/newChat.ts), as the core would send the app's page one, for the dev
// pages (harness.tsx's ?dialog=newchat, newChatHarness.tsx): this computer's work account of four, two of them on an SSH
// host (one in a container there). folders=0: no folder known yet; host=1: it opens on the host's account (its folders
// typed, none known yet); accounts=1: that one alone; plan=1: a plan it carries out; limit=1: the account at its usage
// limit; effort=ultracode (or another): the effort it starts with (Extra high); agents=1: other agents beside Claude
// (Gemini CLI here and on gpu-lab, goose found nowhere, Qwen Code asking for a sign-in here); agent=N: it opens on
// that one of them; claude=0: no Claude account (none of its accounts, Claude greyed); checking=1: gpu-lab still
// checked for other agents (with claude=0); over=1: nothing can start (the dialog closes as Cancel does). With
// agents=1, two not installed here, with their ways in: Codex (agent=6: Install…, Run with npx; npx=0: npx not found
// here; looked=1: after a Check Again that found nothing) and Cursor (agent=7: Install Page). cli=0: claude isn't
// installed on this computer (with claude=0: Claude's own entry says so; else its accounts here)

import {
  claudeAgent, NO_CLAUDE, SIGN_IN_FIRST, type NewChatAccount, type NewChatAgent, type NewChatFolder, type NewChatForm, type NewChatPlaceOffer, type NewChatSetup,
} from "../../core/src/shared/newChat";
import { NEW_CHAT_EFFORTS, ULTRACODE, ULTRACODE_DETAIL } from "../../core/src/shared/pane";

export function newChatForm(params: URLSearchParams): NewChatForm {
  const folder = (path: string, extra: Partial<NewChatFolder> = {}): NewChatFolder =>
    ({ path, short: path.replace(/^\/home\/alice/, "~"), talpy: "", background: true, ...extra });
  const places: NewChatPlaceOffer[] = [
    { place: "talpy", hint: "Your first message there starts it, in the background", task: "It starts in the background, Talpy Chat open on it" },
    { place: "terminal", hint: "Claude in your terminal app", task: "It starts at once, in your terminal app" },
    { place: "panel", hint: "Claude Code's chat tab in VS Code", task: "Claude Code's chat tab in VS Code, the task typed in for you to send" },
  ];
  const here: NewChatAccount = {
    label: "work · Team", where: "", machine: "This computer",
    folders: params.get("folders") === "0" ? [] : [
      folder("/home/alice/projects/webapp"), folder("/home/alice/projects/api"),
      folder("/home/alice/Documents/notes", { talpy: "Opens in a terminal: Claude doesn't trust this folder yet", background: false }),
      folder("/home/alice/projects/dashboard"),
    ],
    home: { path: "/home/alice", short: "~", talpy: "Opens in a terminal, where Claude asks whether to trust it", background: false },
    other: "choose", homeDir: "/home/alice", otherTalpy: "", otherBackground: true,
    places, off: [], blocked: "", needsTask: "", limit: params.get("limit") === "1" ? "in 1h 12m, at 14:00" : "", later: true,
  };
  const host: NewChatAccount = {
    label: "work · Team", where: "on gpu-lab", machine: "gpu-lab", folders: [],
    home: { path: "", short: "~", talpy: "Opens in a terminal: Claude may not trust this folder yet", background: false },
    other: "type", homeDir: "/home/alice", otherTalpy: "Opens in a terminal: Claude may not trust this folder yet", otherBackground: false,
    places: places.slice(0, 2), off: [], blocked: "", needsTask: "", limit: "", later: true,
  };
  const claude = params.get("claude") !== "0";
  // (claude not installed here: its ways in, on its accounts here, or its own entry with none)
  const noCli = params.get("cli") === "0";
  const claudeSetup: NewChatSetup = { text: "Claude Code isn't installed on this computer.", install: "command" };
  const cliHere: Partial<NewChatAccount> = noCli ? {
    places: places.slice(0, 1), off: ["No terminal: there's no claude command on this computer"],
    blocked: "Can't start a chat in a terminal: Claude Code's claude command isn't installed on this computer.", setup: claudeSetup,
  } : {};
  const accounts = !claude ? [] : params.get("accounts") === "1" ? [{ ...here, ...cliHere }] : [
    { ...here, ...cliHere }, { ...here, label: "personal · Pro", limit: "", ...cliHere }, host,
    { ...host, label: "build · Max", where: "in web on gpu-lab", machine: "web on gpu-lab", places: places.slice(1, 2),
      off: ["Talpy Chat isn't offered: web on gpu-lab is stopped"] },
  ];
  // (each machine as the account list offers it for another agent: its folders, Talpy Chat alone, nothing later)
  const agentPlace: NewChatPlaceOffer = { place: "talpy", hint: "It starts now, Talpy Chat open on it", task: "It starts now with the task, Talpy Chat open on it" };
  const agentHere: NewChatAccount = {
    ...here, label: "This computer", machine: "This computer", folders: here.folders.map((f) => ({ ...f, talpy: "", background: false })),
    home: { path: "/home/alice", short: "~", talpy: "", background: false }, otherTalpy: "", otherBackground: false, places: [agentPlace], limit: "", later: false,
  };
  const agentLab: NewChatAccount = { ...agentHere, label: "gpu-lab", where: "on gpu-lab", machine: "gpu-lab", folders: [], other: "type" };
  const icon = "data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHZpZXdCb3g9IjAgMCAxNiAxNiI+PHBhdGggZmlsbD0iY3VycmVudENvbG9yIiBkPSJNOCAxbDIgNWg1bC00IDMgMiA2LTUtNC01IDQgMi02LTQtM2g1eiIvPjwvc3ZnPg==";
  const missing = (name: string, setup: Omit<NewChatSetup, "text">): NewChatAccount => {
    const text = `${name} isn't installed on this computer.`;
    // (as the core sends one not installed there: no folders, as it can't start there yet)
    return { ...agentHere, folders: [], home: null, other: "type", homeDir: "", blocked: text,
             setup: { text, ...setup, ...(params.get("looked") === "1" ? { looked: LOOKED } : {}) } };
  };
  const codexRun = params.get("npx") === "0" ? {} : { runner: "npx" as const, runNote: "Starts Codex 0.10.0 from the npm registry when a chat starts. npx keeps a copy in its cache; nothing else is installed." };
  const claudeEntry = claude ? claudeAgent() : noCli ? claudeAgent(claudeSetup.text, claudeSetup) : claudeAgent(NO_CLAUDE);
  const agents: NewChatAgent[] = params.get("agents") === "1" ? [
    claudeEntry,
    { agent: "acp:gemini", name: "Gemini CLI", icon, machine: "", ready: true, signIn: false, why: "", account: agentHere },
    { agent: "acp:gemini", name: "Gemini CLI", icon, machine: "gpu-lab", ready: true, signIn: false, why: "", account: agentLab },
    { agent: "acp:goose", name: "goose", icon, machine: "", ready: false, signIn: false, why: "Not installed on this computer", account: { ...agentHere, blocked: "Not installed on this computer" } },
    { agent: "acp:goose", name: "goose", icon, machine: "gpu-lab", ready: false, signIn: false, why: "Not installed on gpu-lab", account: { ...agentLab, blocked: "Not installed on gpu-lab" } },
    { agent: "acp:qwen-code", name: "Qwen Code", icon: null, machine: "", ready: false, signIn: true, why: SIGN_IN_FIRST, account: { ...agentHere, blocked: SIGN_IN_FIRST } },
    { agent: "acp:codex-acp", name: "Codex", icon, machine: "", ready: false, signIn: false, why: "Not installed on this computer",
      account: missing("Codex", { install: "command", ...codexRun }) },
    { agent: "acp:cursor", name: "Cursor", icon: null, machine: "", ready: false, signIn: false, why: "Not installed on this computer",
      account: missing("Cursor", { install: "page" }) },
  ] : [claudeEntry];
  const agent = params.get("agent");
  const plan = params.get("plan") === "1";
  return {
    title: plan ? "Carry out “Split the parser in two”" : "New chat", plan, task: "",
    taskHint: plan ? "Anything to add? (optional: the plan is its first message)" : claude ? "What should Claude do? (optional)" : "What should the agent do? (optional)",
    accounts, account: params.get("host") === "1" ? 2 : 0, agents, ...(agent ? { agent: Number(agent) } : {}), ...(params.get("over") === "1" ? { over: true } : {}),
    ...(params.get("checking") === "1" ? { checking: "Checking gpu-lab for other coding agents…" } : {}),
    fixed: plan, place: "talpy",
    model: "opus", effort: params.get("effort") ?? "xhigh", mode: "auto",
    models: [["opus", "Opus"], ["sonnet", "Sonnet"], ["fable", "Fable"], ["haiku", "Haiku"], ["", "Claude's default model"]].map(([value, label]) => ({ value, label })),
    efforts: NEW_CHAT_EFFORTS.map(([value, label]) => ({ value, label, ...(value === ULTRACODE ? { detail: ULTRACODE_DETAIL } : {}) })),
    modes: [
      ["default", "Manual", "asks you before it edits files or runs commands"],
      ["acceptEdits", "Accept edits", "edits files without asking; other actions still ask you"],
      ["plan", "Plan mode", "looks around and writes a plan, changes nothing until you approve it"],
      ["auto", "Auto mode", "goes ahead with what it judges safe, asks you about the rest"],
      ["dontAsk", "Don't ask", "what isn't allowed already is refused, without asking you"],
      ["bypassPermissions", "Bypass permissions", "runs everything without asking"],
      ["", "Claude's default mode", "the one your Claude settings start chats in"],
    ].map(([value, label, detail]) => ({ value, label, detail })),
  };
}

// Where a Check Again looked, having found nothing (looked=1)
const LOOKED = "Not found: Talpy Den looked for codex-acp on its PATH, in ~/.local/bin, ~/.npm-global/bin, ~/.bun/bin, ~/.opencode/bin, ~/.volta/bin " +
  "and the Node folders of fnm and nvm.";

// The folder Choose a Folder… picks (the app's folder dialog's, made up)
export const CHOSEN_FOLDER = "/home/alice/projects/new-thing";
