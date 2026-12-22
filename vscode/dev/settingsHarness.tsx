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
// agents, each with its registry icon (Gemini CLI found and signed in, goose found by a name other programs use too,
// here and on build-server, Codex and Copilot not installed, OpenCode on build-server; Install page says what it came to
// under its row; ?offers=default|changed|only|none: how talpyDen.agents is set, which Add, Remove and Reset to Default
// change) and model servers (one with a key stored, one the keyring gave none for, Ollama found here; OpenCode not
// installed here, so Install Talpy Den's Copy… shows, which is told running, then Talpy Den's copy found; ?orphans=N: keys of
// servers no longer listed; ?own=old|new: your own OpenCode here too, its version read at a chat's start: 1.1.1, which
// can't run them, or 2.6.3, which can). What the page posts is kept in window.hostPosts.

import "../webview/styles.css";
import "../webview/main";
import { registryAgent } from "../../core/src/agents/acp/registry";
import { SETTINGS } from "../../core/src/app/schema";
import type { AppHostMessage } from "../../core/src/shared/app";
import type { AppTheme } from "../../core/src/shared/theme";
import type { AccountInfo, AgentRow, HostMessage, ServerRow } from "../../core/src/shared/types";

type AccountsTold = Extract<HostMessage, { type: "accountsPage" }>;
type AgentsTold = Extract<HostMessage, { type: "agentsPage" }>;
type ServersTold = Extract<HostMessage, { type: "agentServers" }>;

const params = new URLSearchParams(location.search);
const send = (m: AppHostMessage | HostMessage) => window.postMessage(m, "*");
// (your own OpenCode here, and what a chat's start read of its version)
const ownHere = ({ old: { version: "1.1.1", usable: false, why: "your OpenCode 1.1.1 is older than 2.5.1" }, new: { version: "2.6.3", usable: true, why: "" } } as
  Record<string, { version: string; usable: boolean; why: string }>)[params.get("own") ?? ""];

const mode = params.get("mode");
const values: Record<string, unknown> = {
  recentChats: 7, notifySound: false, sshHosts: ["build-server"], phoneWhileAway: true, phoneDevice: "pixel-8", ...(mode ? { colorTheme: mode } : {}),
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
  type: "accountsPage", host, on: machines, accounts: accountsOn[host ?? ""] ?? null, linked: true, canDefault: true, canCheck: true, busy,
});

// (the Agents section's answers, as agentsPage.ts gives them: made-up agents and servers, each with the registry's own
// icon, drawn in one colour as the real ones are)
const agentRow = (id: string, name: string, more: Partial<AgentRow>): AgentRow => ({
  id, name, icon: registryAgent(id)?.icon ?? null, version: "1.0.0", license: "Apache-2.0", description: "", featured: true, added: false, found: "", ask: false, command: "",
  own: [], runner: null, install: "page", signedIn: null, ready: false, ...more,
});
const npx = (pkg: string, allowed = false) => ({ kind: "npx" as const, shown: `npx -y ${pkg} --acp`, allowed, found: true });
// (talpyDen.agents as ?offers= sets it: default, not set; changed, goose removed and Cline added; only, Gemini CLI
// and Cline alone; none, no agent. Add, Remove and Reset to Default change it as the core does)
const OFFERS: Record<string, Record<string, boolean>> = { default: {}, changed: { goose: false, cline: true }, only: { "*": false, gemini: true, cline: true }, none: { "*": false } };
let choices: Record<string, boolean> = { ...(OFFERS[params.get("offers") ?? "default"] ?? {}) };
const offered = (r: AgentRow) => (Object.hasOwn(choices, r.id) ? choices[r.id] : choices["*"] !== false && r.featured);
const agentsSet = (): AgentsTold["agentsSet"] => (choices["*"] === false ? "only" : Object.keys(choices).length ? "changed" : "default");
const choose = (act: string, row: AgentRow | undefined) => {
  if (act === "reset") choices = {};
  if (!row || (act !== "add" && act !== "remove")) return;
  const next = { ...choices };
  if (act === "add" && row.featured && next["*"] !== false) delete next[row.id];
  else if (act === "add") next[row.id] = true;
  else if (row.featured) next[row.id] = false;
  else delete next[row.id];
  choices = next;
};
const agentsOn = (host: string | null): AgentRow[] => [
  agentRow("gemini", "Gemini CLI", { version: "0.73.0", description: "Google's open-source coding agent.", runner: npx("@google/gemini-cli@0.73.0"), install: "command",
    ...(host ? {} : { found: "/home/alice/.local/bin/gemini", ready: true, signedIn: true }) }),
  agentRow("codex-acp", "Codex", { version: "2.15.0", description: "OpenAI's coding agent, through its ACP adapter.", runner: npx("@zed-industries/codex-acp@2.15.0"), install: "command" }),
  agentRow("opencode", "OpenCode", { version: "2.5.1", license: "MIT", install: "command",
    ...(host || ownHere ? { found: "/home/alice/.opencode/bin/opencode", ready: true } : {}) }),
  agentRow("goose", "goose", { version: "1.63.0", install: "command", found: host ? "/opt/tools/bin/goose" : "/usr/bin/goose", ask: true,
                               askWhy: "Other programs are also called goose.", ready: true }),
  agentRow("github-copilot-cli", "GitHub Copilot", { version: "1.0.4", license: "proprietary", runner: npx("@github/copilot@1.0.4"), install: "command" }),
  agentRow("cline", "Cline", { featured: false, runner: npx("cline@2.1.0") }),
  agentRow("fast-agent", "fast-agent", { featured: false, runner: { kind: "uvx", shown: "uvx fast-agent-acp==0.10.66 -x", allowed: false, found: false } }),
].map((r) => ({ ...r, added: offered(r) }));
let copied = false; // (Install Talpy Den's Copy done here)
const agentsAnswer = (host: string | null, busy: string | null, said?: { said: string; saidOn: string }, installing = false): AgentsTold => ({
  type: "agentsPage", host, on: machines, agents: agentsOn(host), agentsSet: agentsSet(), checking: false, busy, registry: { version: "1.0.0", date: "2026-12-14" }, ...said,
  opencode: host ? { own: "/home/alice/.opencode/bin/opencode", copy: "", installing: false }
    : { own: ownHere ? "/home/alice/.opencode/bin/opencode" : "", copy: copied ? "/home/alice/.local/share/talpy-den/agents/opencode/2.5.1/opencode" : "", installing,
        ...(ownHere ? { checked: ownHere } : {}) },
});
const server = (name: string, url: string, more: Partial<ServerRow>): ServerRow => ({
  id: name.toLowerCase().padEnd(64, "0"), name, url, key: "stored", models: [], problem: "", ...more,
});
const serversAnswer = (busy: boolean): ServersTold => ({
  type: "agentServers", keyring: true, checking: false, busy, kept: 0, orphans: Number(params.get("orphans")) || 0,
  servers: [
    server("Work models", "https://models.example.com/v1", { models: ["coder-large", "coder-small", "embed-1"] }),
    server("Lab box", "https://lab.example.org/v1", { key: "No key found in the keyring (it may be locked).", models: null, problem: "Lab box answered HTTP 401." }),
  ],
  local: [{ id: "", name: "Ollama", url: "http://127.0.0.1:11434/v1", local: "ollama", key: "none", models: ["llama3.2", "qwen2.5-coder"], problem: "" }],
  addresses: { ollama: "http://127.0.0.1:11434", lmstudio: "http://127.0.0.1:1234", llamacpp: "http://127.0.0.1:8080" },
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
        if (params.get("acting") !== "1") setTimeout(() => send(accountsAnswer(host, false)), 400);
      }
    }
    if (ask.type === "agentsPage") {
      const host = ask.host ?? null;
      if (ask.act === "load" || ask.act === "refresh") setTimeout(() => send(agentsAnswer(host, null)), 20);
      else if (ask.act === "installOpenCode") {
        setTimeout(() => send(agentsAnswer(host, null, undefined, true)), 20);
        if (params.get("acting") !== "1") setTimeout(() => (copied = true, send(agentsAnswer(host, null))), 400);
      } else {
        const agent = ask.act === "reset" ? "*" : (m as { agent: string }).agent;
        setTimeout(() => send(agentsAnswer(host, agent)), 20);
        // (Install page: what it came to, under its row)
        setTimeout(() => {
          choose(ask.act!, agentsOn(host).find((r) => r.id === agent));
          send(agentsAnswer(host, null, ask.act === "installPage" ? { said: "Couldn't open the install page.", saidOn: agent } : undefined));
        }, 400);
      }
    }
    if (ask.type === "agentServers") {
      if (ask.act === "load" || ask.act === "refresh") setTimeout(() => send(serversAnswer(false)), 20);
      else {
        setTimeout(() => send(serversAnswer(true)), 20);
        setTimeout(() => send(serversAnswer(false)), 400);
      }
    }
  }
  return posts.length;
};

setTimeout(() => {
  send({ type: "appSettings", settings: [...SETTINGS], values, set: Object.keys(values), broken: null, problems: {} });
  send({ type: "appTheme", theme });
  send({ type: "appShow", what: "settings", ...(params.get("q") ? { key: params.get("q")! } : {}) });
  const scroll = Number(params.get("scroll"));
  if (scroll) setTimeout(() => window.scrollTo(0, scroll), 100);
}, 50);
