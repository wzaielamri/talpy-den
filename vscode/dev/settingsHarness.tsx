// The app's settings page (webview/components/SettingsPage.tsx) on a page of its own, to look at and render
// (dev/settings.html; bundle first with node esbuild.mjs --harness). The page is the dashboard's as the app makes it
// (settings.html: the shell "app"), sent what the app's host sends: the settings (appSettings: the schema, a few values
// set), the theme the app's colours are (appTheme) and Open Settings (appShow). ?theme= as harness.html's (the page's
// palette, theme.css); ?mode=dark|light: the Color theme setting set to it; ?q=: a search; ?scroll=N: scrolled down N px.
// The rows the core fills in (core/src/settingRows.ts) are answered as the session would, with made-up phones (Pixel 8,
// reachable; Old tablet, not) and keyboard answers on; ?said=1: what Send a Test and keyboard answers said under them;
// ?wait=1: no answer (the rows as they wait). The Accounts section (core/src/accounts.ts page) is answered as the session
// would, with the demo's accounts: this computer's personal (the default, a chat running) and work (its claude-work
// command made), and the SSH host build-server's team (the default) and old (logged out, hidden); an act is told running,
// then done (?acting=1: it stays running). The Agents section (core/src/agents/agentsPage.ts) is answered with made-up
// agents (Gemini CLI found and signed in, goose found by a name other programs use too, Codex and Copilot not installed,
// OpenCode on build-server; ?added=gemini,goose: those added, Gemini CLI and Copilot unless said; an install or a
// sign-in is done as the page gets the focus back) and model servers (one with a key stored, one the keyring gave none
// for, Ollama found here; OpenCode not installed here, so Install Talpy Den's Copy… shows, which is told running, then
// Talpy Den's copy found; ?servers=0: none; ?orphans=N: keys of servers no longer listed; ?own=old|new: your own
// OpenCode here too, its version read at a chat's start: 1.1.1, which
// can't run them, or 2.6.3, which can). The stored chats under Old chats (core/src/oldChats.ts) are made up too (?old=:
// the setting). ?shell=vscode: VS Code's Agents page, with ?page=oldChats its Old Chats (settings.html). What the page posts is kept in window.hostPosts.

import "../webview/styles.css";
import "../webview/main";
import { SETTINGS } from "../../core/src/app/schema";
import { ADD_AGENT_ON } from "../../core/src/shared/agentsAt";
import type { AppHostMessage } from "../../core/src/shared/app";
import { keepsText } from "../../core/src/shared/oldChats";
import type { AppTheme } from "../../core/src/shared/theme";
import { NOTHING_SET, type AgentOptions, type OptionKind, type StartsWith } from "../../core/src/shared/agentOptions";
import type { AccountInfo, AgentRow, HostMessage, ServerRow } from "../../core/src/shared/types";

type AccountsTold = Extract<HostMessage, { type: "accountsPage" }>;
type AgentsTold = Extract<HostMessage, { type: "agentsPage" }>;
type ServersTold = Extract<HostMessage, { type: "agentServers" }>;
type StoredTold = Extract<HostMessage, { type: "storedChats" }>;

const params = new URLSearchParams(location.search);
const send = (m: AppHostMessage | HostMessage) => window.postMessage(m, "*");
// (your own OpenCode here, and what a chat's start read of its version)
const ownHere = ({ old: { version: "1.1.1", usable: false, why: "your OpenCode 1.1.1 is older than 2.5.1" }, new: { version: "2.6.3", usable: true, why: "" } } as
  Record<string, { version: string; usable: boolean; why: string }>)[params.get("own") ?? ""];

const mode = params.get("mode");
const oldChats = (params.get("old") ?? "forever") as StoredTold["choice"];
const values: Record<string, unknown> = {
  recentChats: 7, oldChats, notifySound: false, sshHosts: ["build-server"], phoneWhileAway: true, phoneDevice: "pixel-8", ...(mode ? { colorTheme: mode } : {}),
};
const light = /light/.test(document.documentElement.dataset.theme ?? "");
const theme: AppTheme = mode === "dark" || (!mode && !light)
  ? { id: "Dark+", key: "dark-plus", kind: "dark", name: "Dark+", how: "yours", scheme: "dark", ...(mode ? { forced: "dark" as const } : {}) }
  : { id: "Light+", key: "light-plus", kind: "light", name: "Light+", how: "partner", scheme: "light", partnerOf: "Dark+", ...(mode ? { forced: "light" as const } : {}) };

// (the session's answers to the rows the core fills in, as settingRows.ts gives them)
const said = params.get("said") === "1";
const rows: Record<string, Extract<HostMessage, { type: "settingRow" }>> = {
  phoneDevice: { type: "settingRow", key: "phoneDevice", busy: false, said: said ? "Sent to Pixel 8" : "", choices: [
    { value: "", label: "Every paired phone that's reachable" }, { value: "pixel-8", label: "Pixel 8" }, { value: "tablet", label: "Old tablet (not reachable now)" },
  ] },
  keyboardAnswers: { type: "settingRow", key: "keyboardAnswers", busy: false, value: true,
    said: said ? "Keyboard answers are on: Meta+Alt+Y allows the oldest prompt, Meta+Alt+N denies it" : "" },
};
// (the Accounts section's answers, as accounts.ts page gives them: made-up accounts, never anyone's)
const account = (key: string, more: Partial<AccountInfo>): AccountInfo => ({
  key, label: key.replace(/^\.claude-?/, ""), folder: `~/${key}`, main: false, account: null, plan: null, loggedIn: true, checked: true, method: "claude.ai",
  email: null, chats: 0, vscode: false, default: false, commandName: null, command: false, notRemovable: "", ...more,
});
const machines: AccountsTold["on"] = [{ host: null, label: "This computer", container: false }, { host: "build-server", label: "build-server", container: false }];
const accountsOn: Record<string, AccountInfo[]> = {
  "": [
    account(".claude", { label: "personal", main: true, default: true, email: "alice@example.com", plan: "Max", chats: 1,
      notRemovable: "It's the default account: make another one the default first." }),
    account(".claude-work", { account: "Work", plan: "Team", commandName: "claude-work", command: true }),
  ],
  "build-server": [
    account(".claude", { label: "team", main: true, default: true, email: "alice@example.com", plan: "Team",
      notRemovable: "It's the default account: make another one the default first." }),
    account(".claude-old", { loggedIn: false, method: null, hidden: true, commandName: "claude-old" }),
  ],
};
const accountsAnswer = (host: string | null, busy: boolean): AccountsTold => ({
  type: "accountsPage", host, on: machines, accounts: accountsOn[host ?? ""] ?? null, linked: true, canDefault: true, canCheck: params.get("claude") !== "0", version: "2.1.353", busy,
});

// (the Agents section's answers, as agentsPage.ts gives them: made-up agents and servers)
const list = (values: [string, string, string?][]) => values.map(([value, label, detail]) => ({ value, label, ...(detail ? { detail } : {}) }));
const OFFERS: AgentOptions = {
  models: list([["", "Default model", "Pro"], ["pro", "Pro"], ["flash", "Flash", "Faster and cheaper"]]), efforts: list([["low", "Low"], ["medium", "Medium"], ["high", "High"]]), modes: [],
};
const starts: Record<string, StartsWith> = { "claude-code": { model: "opus", effort: "high", mode: "" }, gemini: { ...NOTHING_SET, model: "pro" } };
const starred: Record<string, string[]> = {};
let newChatAgent = "";
const added = new Set((params.get("added") ?? "gemini,github-copilot-cli").split(",").filter(Boolean));
const done = new Set<string>(); // (installed or signed in since)
const agentRow = (id: string, name: string, more: Partial<AgentRow>): AgentRow => ({
  id, name, version: "1.0.0", license: "Apache-2.0", description: "", featured: true, added: added.has(id), found: "", ask: false, command: "",
  own: [], runner: null, install: "page", signedIn: null, ready: false, ...more,
  ...(done.has(id) ? { found: `/home/alice/.local/bin/${id}`, ready: true, ask: false } : {}), ...(done.has(`${id}+`) ? { signedIn: true } : {}),
  ...(added.has(id) ? { options: OFFERS, starts: starts[id] ?? NOTHING_SET, starred: starred[id] ?? [] } : {}),
});
const npx = (pkg: string, allowed = false) => ({ kind: "npx" as const, shown: `npx -y ${pkg} --acp`, allowed, found: true });
const agentsOn = (host: string | null): AgentRow[] => [
  agentRow("gemini", "Gemini CLI", { version: "0.73.0", description: "Google's open-source coding agent.", runner: npx("@google/gemini-cli@0.73.0"), install: "command", installShown: "npm install -g @google/gemini-cli",
    ...(host ? {} : { found: "/home/alice/.local/bin/gemini", ready: true, signedIn: true, signOut: true }) }),
  agentRow("codex-acp", "Codex", { version: "2.15.0", description: "OpenAI's coding agent, through its ACP adapter.", runner: npx("@agentclientprotocol/codex-acp@2.15.0"), install: "command",
    installShown: "npm install -g @agentclientprotocol/codex-acp" }),
  agentRow("opencode", "OpenCode", { version: "2.5.1", license: "MIT", description: "The open source coding agent.", install: "command", installShown: "curl -fsSL https://opencode.ai/v2/install | bash",
    ...(host || ownHere ? { found: "/home/alice/.opencode/bin/opencode", ready: true } : {}) }),
  agentRow("goose", "goose", { version: "1.63.0", description: "A local, extensible, open source AI agent that automates engineering tasks.", install: "command", found: host ? "/opt/tools/bin/goose" : "/usr/bin/goose", ask: true,
                               askWhy: "Other programs are also called goose.", ready: true }),
  agentRow("github-copilot-cli", "GitHub Copilot", { version: "1.0.4", license: "proprietary", description: "GitHub's AI pair programmer.", runner: npx("@github/copilot@1.0.4"), install: "command",
    installShown: "curl -fsSL https://gh.io/copilot-install | bash",
    ...(params.get("copilot") === "1" && !host ? { found: "/home/alice/.local/bin/copilot", ready: true, signedIn: true, usage: { login: "octocat", updatedAt: Date.now() - 240_000, window: {
      key: "premium_interactions", label: "AI credits", unit: "AI credits", pct: 35, used: 524.4, total: 1500, resetsAt: Date.UTC(2027, 0, 1), reset: false } } } : {}) }),
  agentRow("cline", "Cline", { featured: false, description: "Autonomous coding agent CLI.", runner: npx("cline@2.1.0") }),
  agentRow("fast-agent", "fast-agent", { featured: false, description: "Code and build agents with comprehensive multi-provider support.", runner: { kind: "uvx", shown: "uvx fast-agent-acp==0.10.66 -x", allowed: false, found: false } }),
];
let copied = false; // (Install Talpy Den's Copy done here)
const agentsAnswer = (host: string | null, busy: string | null, said?: { said: string; saidOn: string }, installing = false): AgentsTold => ({
  type: "agentsPage", host, on: params.get("machines") === "1" ? machines.slice(0, 1) : machines, agents: agentsOn(host), newChatAgent, checking: false, busy, registry: { version: "1.0.0", date: "2026-12-14" }, ...said,
  claude: { starts: starts["claude-code"], starred: starred["claude-code"] ?? [], install: "curl -fsSL https://claude.ai/install.sh | bash" },
  servers: myServers().map((x) => ({ key: x.agent!, name: `${x.name} (OpenCode)` })),
  opencode: host ? { own: "/home/alice/.opencode/bin/opencode", copy: "", installing: false }
    : { own: ownHere ? "/home/alice/.opencode/bin/opencode" : "", copy: copied ? "/home/alice/.local/share/talpy-den/agents/opencode/2.5.1/opencode" : "", installing,
        ...(ownHere ? { checked: ownHere } : {}) },
});
const server = (name: string, url: string, models: string[] | null, more: Partial<ServerRow> = {}): ServerRow => {
  const id = name.toLowerCase().replace(/ /g, "").padEnd(64, "0");
  const key = `server-${id}`;
  return {
    id, name, url, key: "stored", models, problem: "", agent: key, starts: starts[key] ?? NOTHING_SET, starred: starred[key] ?? [],
    options: { models: models ? list([["", "Default model", models[0]], ...models.map((m): [string, string] => [m, m])]) : [], efforts: [], modes: [] }, ...more,
  };
};
const more: ServerRow[] = [];
const myServers = () => (params.get("servers") === "0" ? [] : [
  server("Work models", "https://models.example.com/v1", ["qwen3-coder", "gpt-oss-120b", "deepseek-v3.2", "gemma-4-27b", "llama-4-scout", "mistral-large-3", "phi-5", "glm-5-air", "kimi-k3", "embed-1"]),
  server("Lab box", "https://lab.example.org/v1", null, { key: "No key found in the keyring (it may be locked).", problem: "Lab box answered HTTP 401." }),
]).concat(more);
const serversAnswer = (busy: boolean): ServersTold => ({
  type: "agentServers", keyring: true, checking: false, busy, kept: 0, orphans: Number(params.get("orphans")) || 0,
  servers: myServers(),
  local: [{ id: "", name: "Ollama", url: "http://127.0.0.1:11434/v1", local: "ollama", key: "none", models: ["llama3.2", "qwen2.5-coder"], problem: "" }],
  addresses: { ollama: "http://127.0.0.1:11434", lmstudio: "http://127.0.0.1:1234", llamacpp: "http://127.0.0.1:8080" },
});

// (the stored chats, as oldChats.ts gives them; ?old=notSet|forever|90…: the setting; ?claudeOnly=1: made for Claude's
// chats alone; ?unread=1: an agent's can't be read)
const MB = 1024 * 1024;
let deleted = false;
let applied = params.get("claudeOnly") !== "1";
const storedAnswer = (host: string | null, more: Partial<StoredTold> = {}): StoredTold => ({
  type: "storedChats", host, on: params.get("machines") === "1" ? machines.slice(0, 1) : machines, choice: oldChats, days: 30, reading: false, busy: false,
  ...(applied ? {} : { claudeOnly: true }),
  run: oldChats === "notSet" || oldChats === "forever" ? null : { ok: true, at: Date.UTC(2026, 11, 14, 8, 2), mode: "talpy", chats: 3, bytes: 41 * MB },
  others: oldChats === "notSet" || oldChats === "forever" || !applied ? null : { ok: true, at: Date.UTC(2026, 11, 14, 8, 3), agents: [
    { agent: "codex-acp", name: "Codex", chats: 5, bytes: 9 * MB }, { agent: "pi-acp", name: "pi ACP", chats: 0, bytes: 0, stay: { running: 4 } }] },
  rows: host ? [{ agent: "claude", account: "team", chats: 86, bytes: 212 * MB }, { agent: "opencode", name: "OpenCode", chats: 12, bytes: 9.4 * MB, database: true }] : [
    { agent: "claude", account: "personal", chats: deleted ? 412 : 1284, bytes: (deleted ? 1100 : 2867) * MB }, { agent: "claude", account: "work", chats: 341, bytes: 902 * MB, hidden: true },
    { agent: "codex-acp", name: "Codex", chats: 96, bytes: 148 * MB }, { agent: "gemini", name: "Gemini CLI", chats: 41, bytes: 22 * MB },
    { agent: "github-copilot-cli", name: "GitHub Copilot", chats: 27, bytes: 63 * MB, keeps: keepsText("never", true) },
    { agent: "goose", name: "goose", chats: 18, bytes: 6.2 * MB, database: true },
    { agent: "kimi-code", name: "Kimi Code", ...(params.get("unread") === "1" ? { chats: 0, bytes: 0, unread: "~/.kimi-code/sessions: Permission denied" } : { chats: 9, bytes: 3.1 * MB }) },
    { agent: "mistral-vibe", name: "Mistral Vibe", chats: 14, bytes: 4.4 * MB, keeps: keepsText("ask", false) },
    { agent: "opencode", name: "OpenCode", chats: 52, bytes: 88 * MB, database: true }, { agent: "pi-acp", name: "pi ACP", chats: 7, bytes: 1.2 * MB },
    { agent: "qwen-code", name: "Qwen Code", chats: 11, bytes: 5.8 * MB, keeps: keepsText("ask", false) }],
  unused: deleted ? [{ days: 30 }, { days: 90 }, { days: 365 }] : [{ days: 30, chats: 1003, files: 212, bytes: 1902 * MB }, { days: 90, chats: 640, files: 96, bytes: 1210 * MB, plans: 4 }, { days: 365 }], ...more,
});

const posts = (window as unknown as { hostPosts: unknown[] }).hostPosts;
posts.push = (...ms: unknown[]) => {
  for (const m of ms) {
    Array.prototype.push.call(posts, m);
    const ask = m as { type?: string; key?: string; act?: string; host?: string | null };
    if (ask.type === "settingRow" && ask.act === "load" && ask.key && rows[ask.key] && params.get("wait") !== "1") setTimeout(() => send(rows[ask.key!]), 20);
    // (an act: told running, then, unless ?acting=1, done and listed again)
    if (ask.type === "accountsPage" && params.get("wait") !== "1") {
      const host = ask.host ?? null;
      if (ask.act === "load") setTimeout(() => send(accountsAnswer(host, false)), 20);
      else {
        setTimeout(() => send(accountsAnswer(host, true)), 20);
        if (params.get("acting") !== "1") setTimeout(() => send({ ...accountsAnswer(host, false), ...(ask.act === "add" || ask.act === "login" ? { failed: "" } : {}) }), 400);
      }
    }
    if (ask.type === "agentsPage") {
      const host = ask.host ?? null;
      if (ask.act === "load" || ask.act === "refresh") setTimeout(() => send(agentsAnswer(host, null)), 20);
      else if (ask.act === "installOpenCode") {
        setTimeout(() => send(agentsAnswer(host, null, undefined, true)), 20);
        if (params.get("acting") !== "1") setTimeout(() => (copied = true, send(agentsAnswer(host, null))), 400);
      } else if (ask.act === "default" || ask.act === "startsWith" || ask.act === "star") {
        const a = m as { key: string; kind: OptionKind; value: string; model: string; on: boolean };
        if (ask.act === "default") newChatAgent = a.key;
        else if (ask.act === "startsWith") starts[a.key] = { ...(starts[a.key] ?? NOTHING_SET), [a.kind]: a.value };
        else starred[a.key] = [...(starred[a.key] ?? []).filter((x) => x !== a.model), ...(a.on ? [a.model] : [])];
        setTimeout(() => (send(agentsAnswer(host, null)), send(serversAnswer(false))), 20);
      } else if (ask.act !== "newChat") {
        const agent = (m as { agent: string }).agent;
        setTimeout(() => send(agentsAnswer(host, agent)), 20);
        // (Install page: what it came to, under its card)
        setTimeout(() => {
          if (ask.act === "add") added.add(agent);
          if (ask.act === "remove") added.delete(agent);
          if (ask.act === "install" || ask.act === "allow" || ask.act === "trust") done.add(agent);
          if (ask.act === "signIn") done.add(`${agent}+`);
          send(agentsAnswer(host, null, ask.act === "installPage" ? { said: "Couldn't open the install page.", saidOn: agent } : undefined));
        }, 400);
      }
    }
    if (ask.type === "storedChats") {
      const host = ask.host ?? null;
      if (ask.act === "load") {
        if (params.get("wait") !== "1") setTimeout(() => send(storedAnswer(host)), 20);
      } else if (ask.act === "apply") setTimeout(() => (applied = true, send(storedAnswer(host))), 20);
      else {
        setTimeout(() => send(storedAnswer(host, { busy: true })), 20);
        if (params.get("acting") !== "1") setTimeout(() => (deleted = true, send(storedAnswer(host))), 400);
      }
    }
    if (ask.type === "agentServers") {
      if (ask.act === "load" || ask.act === "refresh") setTimeout(() => send(serversAnswer(false)), 20);
      else {
        setTimeout(() => send(serversAnswer(true)), 20);
        const a = m as { name?: string; url?: string };
        if (ask.act === "add") more.push(server(a.name || "Added", a.url!, ["llama3.2"]));
        setTimeout(() => send(serversAnswer(false)), 400);
      }
    }
  }
  return posts.length;
};

const query = params.get("q");
if (params.get("shell") === "vscode" && params.get("page") !== "oldChats") setTimeout(() => send({ type: "showAgents", ...(query?.startsWith(ADD_AGENT_ON) ? { add: query.slice(ADD_AGENT_ON.length) } : {}) }), 50);
else if (params.get("shell") !== "vscode") setTimeout(() => {
  send({ type: "appSettings", settings: [...SETTINGS], values, set: Object.keys(values), broken: null, problems: {} });
  send({ type: "appTheme", theme });
  send({ type: "appShow", what: "settings", ...(query ? { key: query } : {}) });
  const scroll = Number(params.get("scroll"));
  if (scroll) setTimeout(() => window.scrollTo(0, scroll), 100);
}, 50);
