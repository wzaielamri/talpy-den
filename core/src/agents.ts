// The coding agents Talpy Den can watch, and what each can do: Claude Code, and any agent of the ACP registry
// ("acp:" and its registry id). A chat or account that names no agent is Claude Code's, so the Python backend's
// answers need no change.
//
// The pages bundle this file: it never imports the registry (its icons would ship in every page). The core puts an
// agent's name, icon and capabilities on its groups and chats (agents/info.ts's agentInfo).

export type AcpAgentId = `acp:${string}`;
export type AgentId = "claude-code" | AcpAgentId;

export function isAcp(id: AgentId | undefined | null): id is AcpAgentId {
  return typeof id === "string" && id.startsWith("acp:");
}

/** "gemini" → "acp:gemini" */
export function acpId(registryId: string): AcpAgentId {
  return `acp:${registryId}`;
}

/** "acp:gemini" → "gemini" */
export function registryIdOf(id: AcpAgentId): string {
  return id.slice("acp:".length);
}

/** The name an agent's own settings go by (talpyDen.newChatAgent, agentStartsWith, starredModels): "claude-code", else
 * its registry id (a model server's: "server-<its id>") */
export function agentKeyOf(id: AgentId): string {
  return isAcp(id) ? registryIdOf(id) : id;
}

// What an agent offers, so the UI can hide what it can't do.
export interface Capabilities {
  accounts: boolean; // several logins side by side
  planUsage: boolean; // the plan's 5-hour and weekly limits
  backgroundJobs: boolean; // chats that run without a window
  remoteControl: boolean; // answering a chat from elsewhere
  subagents: boolean; // helper agents inside a chat
  plans: boolean; // plan mode and its approval
  permissionAnswers: boolean; // answering permission asks and questions
  sshHosts: boolean; // chats on other machines
  keepGoing: boolean; // going on by itself after a limit or a stop
  undo: boolean; // taking back a turn and its edits
  reviewActs: boolean; // acting on a chat's changes from its Review tab: a diff in VS Code, commit them, mark them reviewed
  sideQuestions: boolean; // asking aside without adding to the chat (/btw)
  vscodePanel: boolean; // VS Code's own panel for its chats
  pictures: boolean; // pictures in a message
  names: boolean; // keeping the name you give a chat (another agent's, while one of its chats is open)
}

export interface AgentInfo {
  readonly id: AgentId;
  readonly name: string;
  readonly capabilities: Readonly<Capabilities>;
  readonly icon: string | null; // data:image/svg+xml;base64,… (drawn only as an <img>); null: none, or Talpy's for Claude
}

// CLAUDE_CODE, its capabilities and ACP_CAPABILITIES are frozen (and read-only in their types): agentInfo and
// capabilitiesOf hand these same objects to every caller. agentInfo makes an ACP agent's AgentInfo anew, around the
// shared ACP_CAPABILITIES; an agent's own capabilities are a copy, e.g. { ...ACP_CAPABILITIES, pictures: true }.
export const CLAUDE_CODE: AgentInfo = Object.freeze({
  id: "claude-code",
  name: "Claude",
  capabilities: Object.freeze({
    accounts: true,
    planUsage: true,
    backgroundJobs: true,
    remoteControl: true,
    subagents: true,
    plans: true,
    permissionAnswers: true,
    sshHosts: true,
    keepGoing: true,
    undo: true,
    reviewActs: true,
    sideQuestions: true,
    vscodePanel: true,
    pictures: true,
    names: true,
  }),
  icon: null,
});

// An ACP agent's: it answers permission asks and runs on hosts. Whether it takes pictures, the core sets per agent
// from its initialize answer.
export const ACP_CAPABILITIES: Readonly<Capabilities> = Object.freeze({
  accounts: false,
  planUsage: false,
  backgroundJobs: false,
  remoteControl: false,
  subagents: false,
  plans: false,
  permissionAnswers: true,
  sshHosts: true,
  keepGoing: false,
  undo: false,
  reviewActs: false,
  sideQuestions: false,
  vscodePanel: false,
  pictures: false,
  names: false,
});
