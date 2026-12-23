// The app's settings page's Agents section (webview/util/agentsPage.ts, which components/AgentsPage.tsx draws): an
// agent's line and buttons, the Add Agent window's list and steps, your own command typed a word a line, and the model
// servers' lines. Pure: no page.

import assert from "node:assert/strict";
import { test } from "node:test";
import type { AccountInfo, AgentRow, ServerRow } from "../../core/src/shared/types";
import {
  ADD_SERVER, addDetail, addOther, addRows, agentButtons, agentsMatch, agentState, buttonAsk, canInstallOpenCode, canUpdateOpenCode, claudeKnown, claudeRow, commandWords, defaultAsk, keptNote, localEdited, localNote,
  machines, openCodeLine, OPENCODE_NOTE, orphanNote, serverLines, startChoices, stepAt, stepButtons, stepOf, stepWords, toldShown, type AgentsTold, usageLine,
} from "../webview/util/agentsPage";
import type { AccountsTold } from "../webview/util/accountsPage";

const agent = (id: string, more: Partial<AgentRow> = {}): AgentRow => ({
  id, name: id, version: "1.0.0", license: "MIT", description: "", featured: true, added: true, found: "", ask: false, command: "", own: [],
  runner: null, install: "page", signedIn: null, ready: false, ...more,
});
const GEMINI = agent("gemini", {
  name: "Gemini CLI", version: "0.73.0", license: "Apache-2.0", install: "command", installShown: "npm install -g @google/gemini-cli",
  runner: { kind: "npx", shown: "npx -y @google/gemini-cli@0.73.0 --acp", allowed: false, found: true },
});
const GOOSE = agent("goose", { name: "goose", version: "1.63.0", install: "command" });
const CURSOR = agent("cursor", { name: "Cursor", version: "0.1.0" });
const HERE = { ...GEMINI, found: "/home/me/.local/bin/gemini", ready: true };
const ids = (r: AgentRow, host: string | null = null) => agentButtons(r, host, false).map((b) => b.label);
const state = (r: AgentRow, host: string | null = null, checking = false, failed = false) => agentState(r, host, checking, failed).text;

test("an agent's card: how it is on the machine shown, in a few words, its command on hover; its buttons in one order", () => {
  assert.deepEqual([state({ ...HERE, signedIn: true }), state({ ...HERE, signedIn: false }), state(HERE), state(HERE, "lab")],
    ["Signed in", "Not signed in", "Installed on this computer", "Installed on lab"]);
  assert.equal(agentState(HERE, null, false).tip, "/home/me/.local/bin/gemini");
  assert.deepEqual(ids({ ...HERE, signedIn: false }), ["Sign In…", "Command…", "Remove"]);
  assert.deepEqual([ids({ ...HERE, signedIn: true }), ids({ ...HERE, signedIn: true, signOut: true })], [["Command…", "Remove"], ["Sign Out…", "Command…", "Remove"]]);
  assert.deepEqual(ids(HERE, "lab"), ["Sign In…", "Remove"], "your own command: this computer's alone");
  // not there yet: Set Up… (the Add Agent window, on it)
  assert.deepEqual([state(GOOSE, "lab"), ids(GOOSE, "lab"), state(GOOSE, null, true)], ["Not installed on lab", ["Set Up…", "Remove"], "Checking…"]);
  const generic = { ...GOOSE, found: "/usr/bin/goose", ask: true, ready: true };
  assert.deepEqual([state(generic), ids(generic)], ["Waits for your OK before its first start", ["Set Up…", "Command…", "Remove"]]);
  assert.equal(state({ ...GOOSE, command: "/opt/goose acp", ready: true, signedIn: true }), "Signed in · starts with your own command");
  const npx = { ...GEMINI, ready: true, runner: { ...GEMINI.runner!, allowed: true } };
  assert.deepEqual([state(npx), ids(npx)], ["Runs with npx", ["Sign In…", "Don't Run with npx", "Command…", "Remove"]]);
  assert.equal(state({ ...npx, ready: false, runner: { ...npx.runner, found: false } }, "lab"), "Runs with npx, which isn't found on lab");
  assert.equal(state(HERE, "lab", false, true), "lab didn't answer the last check");
  assert.ok(agentButtons(HERE, null, true).every((b) => !b.enabled), "all off while an act runs");
  assert.match(agentButtons(HERE, null, false).at(-1)!.tip, /on every machine\. The agent itself stays installed\.$/);
});

test("New Chat starts with: the one used last, by name each agent added and Claude (its default account, with several), each model server; for one that's gone, the one used last", () => {
  const told = { agents: [HERE, { ...GOOSE, added: false }], servers: [{ key: "server-1", name: "Work models (OpenCode)" }], newChatAgent: "gemini" };
  const work = { label: "work", default: true } as AccountInfo;
  assert.deepEqual(startChoices(told, [work, { label: "personal" } as AccountInfo], true),
    { picked: "gemini", list: [{ value: "", label: "Last used" }, { value: "claude-code", label: "Claude (work)" }, { value: "gemini", label: "Gemini CLI" }, { value: "server-1", label: "Work models (OpenCode)" }] });
  const amp = agent("amp-acp", { name: "Amp" });
  assert.deepEqual(startChoices({ ...told, agents: [HERE, amp] }, [work], true).list.map((c) => c.label), ["Last used", "Amp", "Claude", "Gemini CLI", "Work models (OpenCode)"]);
  // (Claude: only where a machine shown has it, or while it's the one set)
  assert.deepEqual([false, true].map((set) => startChoices({ ...told, newChatAgent: set ? "claude-code" : "" }, [], false).list.some((c) => c.value === "claude-code")), [false, true]);
  assert.deepEqual([startChoices({ ...told, newChatAgent: "goose" }, [work], true).picked, startChoices(undefined, [work], true).list], ["", [{ value: "", label: "Last used" }, { value: "claude-code", label: "Claude" }]]);
  assert.deepEqual(defaultAsk("lab", ""), { type: "agentsPage", act: "default", host: "lab", key: "" });
});

test("Claude Code is one of the page's agents where a machine shown has it: the core's word, its command found, or an account", () => {
  const accounts = (a: Partial<AccountsTold>) => ({ "": { accounts: [], canCheck: false, ...a } as AccountsTold });
  const known = (core: boolean, a: Partial<AccountsTold> = {}) => claudeKnown({ claude: { known: core } } as AgentsTold, accounts(a));
  assert.deepEqual([known(true), known(false), known(false, { canCheck: true }), known(false, { accounts: [{} as AccountInfo] }), known(false, { accounts: null, canCheck: true }), claudeKnown(undefined, {})],
    [true, false, true, true, false, false]);
});

test("Add Agent's list: the ones installed there first, the featured agents, more under them; a search finds names first, then what they're about", () => {
  const cline = agent("cline", { name: "Cline", featured: false, description: "Autonomous coding agent" });
  const codex = agent("codex-acp", { name: "Codex", description: "OpenAI's coding agent" });
  const told = (accounts: number, canCheck: boolean) => ({ accounts: Array(accounts).fill({}), canCheck }) as unknown as AccountsTold;
  const claude = claudeRow(told(0, false));
  const all = [{ ...GEMINI, description: "Google's coding agent" }, claude, codex, cline];
  const names = (q: string, rows = all as Parameters<typeof addRows>[0]) => { const { installed, first, more } = addRows(rows, q); return [installed, first, more].map((l) => l.map((r) => r.name)); };
  assert.deepEqual([names(""), names("cod"), names("nothing")],
    [[[], ["Claude Code", "Codex", "Gemini CLI"], ["Cline"]], [[], ["Claude Code", "Codex"], ["Gemini CLI", "Cline"]], [[], [], []]]);
  assert.deepEqual([names("anthropic")[2], names("account")[2]], [["Claude Code"], ["Claude Code"]]);
  assert.deepEqual([addOther(ADD_SERVER, "server"), addOther(ADD_SERVER, "claude")], [true, false]);
  // installed there and not added: first, by name, each saying how it is there; one added stays among the others. Typing, one list
  const codexThere = { ...codex, added: false, found: "/home/me/.local/bin/codex-acp", signedIn: true };
  const goose = { ...GOOSE, added: false, found: "/usr/bin/goose", ask: true };
  const there = [HERE, codexThere, goose, claudeRow(told(0, true)), { ...cline, added: false, found: "/home/me/.local/bin/cline" }];
  assert.deepEqual([names("", there), names("goose", there)], [[["Claude Code", "Cline", "Codex", "goose"], ["Gemini CLI"], []], [[], ["goose"], []]]);
  assert.deepEqual([addDetail(codexThere), addDetail(goose), ...[HERE, claude, claudeRow(told(0, true)), claudeRow(told(2, true)), claudeRow(undefined)].map(addDetail)],
    ["Installed · Signed in", "Found at /usr/bin/goose", "Added", "Anthropic's coding agent", "Installed", "Added · Add another account", "Anthropic's coding agent"]);
  // Codex itself there, without the adapter Talpy Den talks to it through: installed, and what's left says so
  const alone = { ...codex, added: false, adapted: "/home/me/.local/bin/codex" };
  assert.deepEqual([names("", [alone, cline]), addDetail(alone), agentState(alone, null, false)],
    [[["Codex"], [], ["Cline"]], "Installed · Needs its adapter", { text: "Installed · Needs its adapter", tip: alone.adapted, problem: true }]);
  // (added, by setup say: still first among the ones there, till its adapter is, or your yes to npx starts it)
  const added = { ...alone, added: true, ready: false };
  assert.deepEqual([names("", [HERE, added, cline]), addDetail(added)], [[["Codex"], ["Gemini CLI"], ["Cline"]], "Added · Needs its adapter"]);
  assert.deepEqual([names("", [HERE, { ...added, ready: true }]), addDetail({ ...added, ready: true })], [[[], ["Codex", "Gemini CLI"], []], "Added"]);
  assert.equal(stepWords(alone, null, "install").text, "Codex is installed on this computer. Talpy Den talks to it through its adapter, which isn't there yet.");
});

test("Add Agent's steps: Install, Sign in, Ready, each with its words and buttons, Allow first for a command that may be another program", () => {
  const acts = (r: AgentRow, on = false) => stepButtons(r, stepOf(r, on), false).map((b) => b.label);
  assert.deepEqual([stepOf(GEMINI, false), acts(GEMINI)], ["install", ["Install…", "Run with npx", "Check Again"]]);
  assert.deepEqual(stepWords(GEMINI, null, "install"), { text: "Gemini CLI isn't installed on this computer.", command: "npm install -g @google/gemini-cli",
    note: "Run with npx starts Gemini CLI 0.73.0 from the npm registry when a chat starts. npx keeps a copy in its cache; nothing else is installed." });
  assert.deepEqual([acts({ ...GEMINI, runner: { ...GEMINI.runner!, found: false } }), acts(CURSOR)], [["Install…", "Check Again"], ["Install Page", "Check Again"]]);
  assert.equal(stepWords({ ...GEMINI, runner: { ...GEMINI.runner!, allowed: true, found: false } }, "lab", "install").text,
    "Gemini CLI isn't installed on lab. It's set to run with npx, which isn't found there.");
  // (its Allow: New Chat's question before goose's first start there, word for word)
  const generic = { ...GOOSE, found: "/usr/bin/goose", ask: true, ready: true, askWhy: "Other programs are also called goose." };
  assert.deepEqual([stepOf(generic, false), acts(generic)], ["allow", ["Allow"]]);
  assert.deepEqual(stepWords(generic, "lab", "allow"), { text: "Start goose with /usr/bin/goose on lab?", command: "",
    note: "Other programs are also called goose. Start it only if it's goose. Talpy Den doesn't ask again for this command." });
  assert.deepEqual([stepOf(HERE, false), acts(HERE), stepOf(HERE, true), stepOf({ ...HERE, signedIn: true }, false)], ["signIn", ["Sign In…", "Continue"], "ready", "ready"]);
  assert.equal(stepWords({ ...HERE, signedIn: false }, null, "signIn").text, "Gemini CLI isn't signed in on this computer.");
  assert.deepEqual([stepWords(HERE, null, "ready").text, acts(HERE, true)], ["Gemini CLI is ready on this computer. New Chat lists it now.", ["New Chat", "Done"]]);
  assert.deepEqual((["install", "allow", "signIn", "ready"] as const).map(stepAt), [0, 0, 1, 2]);
});

test("your own command, a word a line: the program first, never an option", () => {
  assert.deepEqual(commandWords("/opt/gemini/bin/gemini\n--acp\n\n"), { argv: ["/opt/gemini/bin/gemini", "--acp"], problem: "" });
  assert.deepEqual(commandWords("  \n"), { argv: [], problem: "" });
  assert.equal(commandWords("--acp\ngemini").problem, "The first line is the program, not an option.");
  assert.equal(commandWords("\ngemini").problem, "Put the program on the first line.");
  assert.deepEqual(commandWords("gemini\na b; rm -rf ~").argv, ["gemini", "a b; rm -rf ~"], "a word as it is: no shell");
  assert.equal(commandWords(["gemini", ...Array(64).fill("x")].join("\n")).problem, "A command has 64 lines at most.");
  assert.equal(commandWords(`gemini\n${"x".repeat(4097)}`).problem, "A line has 4096 characters at most.");
  assert.equal(commandWords("gemini\na\0b").problem, "A line can't hold a NUL character.");
});

test("a button asks for the machine shown", () => {
  assert.deepEqual(buttonAsk("signIn", GEMINI, "lab"), { type: "agentsPage", act: "signIn", host: "lab", agent: "gemini" });
  assert.deepEqual(buttonAsk("remove", GOOSE, null), { type: "agentsPage", act: "remove", host: null, agent: "goose" });
  assert.deepEqual(buttonAsk("noRunner", GEMINI, null), { type: "agentsPage", act: "revoke", host: null, agent: "gemini" });
});

test("model servers: how many models, a key said as the keyring said it, never the key; what isn't offered; entries written by hand kept", () => {
  const s: ServerRow = { id: "a".repeat(64), name: "Work models", url: "https://models.example.com/v1", key: "stored", models: ["a", "b"], problem: "", starred: ["a"] };
  assert.deepEqual(serverLines(s, false), { about: "2 models", state: "Your model server · key saved · 1 starred model", note: "", problem: "" });
  const locked = { ...s, starred: [], key: "No key found in the keyring (it may be locked).", models: null, problem: "Work models answered HTTP 401." };
  assert.deepEqual(serverLines(locked, false), { about: "", state: "Your model server", note: "No key found in the keyring (it may be locked).", problem: "Work models answered HTTP 401." });
  assert.equal(serverLines({ ...locked, problem: "" }, true).about, "Checking…");
  // (models with { or } in their names: not offered, and said)
  assert.equal(serverLines({ ...s, left: 1 }, false).note, "1 more isn't offered because its name contains { or }.");
  assert.equal(serverLines({ ...s, left: 3 }, false).note, "3 more aren't offered because their names contain { or }.");
  assert.equal(keptNote(0), "");
  assert.equal(keptNote(2), "2 entries in talpyDen.modelServers aren't model servers. They're kept as they are.");
  assert.equal(keptNote(1), "1 entry in talpyDen.modelServers isn't a model server. It's kept as it is.");
});

test("model servers: OpenCode on the machine shown, which one its chats use and why (yours at 2.5.1 or later, before 3.0, else Talpy Den's copy); keys of servers no longer listed counted", () => {
  const none = { own: "", copy: "", installing: false };
  assert.deepEqual(openCodeLine(none, null, false), { text: "Not installed on this computer.", path: "" });
  assert.deepEqual(openCodeLine(none, "lab", false), { text: "Not installed on lab.", path: "" });
  assert.deepEqual(openCodeLine(none, null, true), { text: "Checking…", path: "" });
  assert.deepEqual(openCodeLine(undefined, null, false), { text: "Checking…", path: "" });
  const own = "/home/u/.opencode/bin/opencode";
  const copy = "/home/u/.local/share/talpy-den/agents/opencode/2.5.1/opencode";
  // (yours before a chat's start read its version; once read, which one is used, and why)
  assert.deepEqual(openCodeLine({ ...none, own, copy }, null, true),
    { text: "Your OpenCode is installed on this computer. Its version is checked when a chat starts.", path: own }, "also while it's checked again");
  const usable = { version: "2.6.3", usable: true, why: "" };
  assert.deepEqual(openCodeLine({ ...none, own, copy, checked: usable }, null, false), { text: "Uses your OpenCode 2.6.3 on this computer.", path: own });
  assert.deepEqual(openCodeLine({ ...none, own, checked: usable }, "lab", false), { text: "Uses your OpenCode 2.6.3 on lab.", path: own });
  for (const [checked, cant] of [
    [{ version: "1.1.1", usable: false, why: "your OpenCode 1.1.1 is older than 2.5.1" }, "Your OpenCode 1.1.1 on lab can't run your model servers' chats: they need 2.5.1 or later, before 3.0."],
    [{ version: "3.0.0", usable: false, why: "your OpenCode 3.0.0 is newer than the versions Talpy Den supports (before 3.0)" },
      "Your OpenCode 3.0.0 on lab can't run your model servers' chats: they need 2.5.1 or later, before 3.0."],
    [{ version: "", usable: false, why: "your OpenCode didn't report a version" }, "Your OpenCode on lab can't run your model servers' chats: it didn't report a version."],
  ] as const) {
    assert.deepEqual(openCodeLine({ ...none, own, copy, checked }, null, false), { text: `Uses Talpy Den's copy on this computer: ${checked.why}.`, path: copy });
    assert.deepEqual(openCodeLine({ ...none, own, checked }, "lab", false), { text: cant, path: own });
    assert.equal(canInstallOpenCode({ ...none, own, checked }), true, "Install Talpy Den's Copy… offered beside yours");
    assert.equal(canInstallOpenCode({ ...none, own, copy, checked }), false);
  }
  assert.deepEqual(openCodeLine({ ...none, copy }, "lab", false), { text: "Uses Talpy Den's copy on lab.", path: copy });
  // (each a sentence: a period at its end, or Checking…'s ellipsis)
  for (const o of [{ ...none, own }, { ...none, own, checked: usable }, { ...none, copy }, none]) assert.match(openCodeLine(o, "lab", false).text, /\.$/);
  assert.deepEqual([canInstallOpenCode(none), canInstallOpenCode(undefined), canInstallOpenCode({ ...none, own }), canInstallOpenCode({ ...none, own, checked: usable }),
    canInstallOpenCode({ ...none, copy })], [true, false, false, false, false]);
  // (Update…: an older copy your servers' chats run through)
  assert.deepEqual([{ copy }, { copy, update: true as const }, { own, copy, update: true as const }, { own, copy, update: true as const, checked: usable }, { own, copy, update: true as const, checked: { ...usable, usable: false } }]
    .map((o) => canUpdateOpenCode({ ...none, ...o })), [false, true, false, false, true]);
  assert.equal(OPENCODE_NOTE, "Your model servers' chats run through OpenCode: your own where it's installed and version 2.5.1 or later " +
    "(before 3.0), otherwise the copy Talpy Den installs.");
  assert.equal(orphanNote(0), "");
  assert.equal(orphanNote(1), "1 key in the desktop keyring belongs to a model server that's no longer listed.");
  assert.equal(orphanNote(3), "3 keys in the desktop keyring belong to model servers that are no longer listed.");
});

test("the section's other words: the machines offered, a search that finds it", () => {
  assert.deepEqual(machines({}, null), [{ host: null, label: "This computer", container: false }]);
  assert.deepEqual(["gemini", "ollama key", "claude accounts", "opencode install", "font"].map(agentsMatch), [true, true, true, true, false]);
});

// A machine picked again (or the section asked again as the page shows): its last word shows as being checked till its
// answer comes, never as what's true now
test("a machine picked again: its last word as being checked, without what an act came to, till its answer comes", () => {
  const was: AgentsTold = {
    type: "agentsPage", host: "lab", on: [{ host: null, label: "This computer", container: false }], agents: [agent("gemini", { added: true, ready: true })], newChatAgent: "", claude: { starts: { model: "", effort: "", mode: "" }, starred: [], install: "" }, servers: [], checking: false,
    busy: "gemini", registry: { version: "1", date: "2026-12-01" }, said: "Done.", saidOn: "gemini", problem: "Couldn't check lab.",
    opencode: { own: "", copy: "", installing: false },
  };
  const shown = toldShown(was, was)!;
  assert.deepEqual([shown.checking, shown.busy, "said" in shown, "saidOn" in shown, "problem" in shown], [true, null, false, false, false]);
  assert.deepEqual(shown.agents, was.agents, "its rows stay drawn, as the core's first answer has them: no flicker");
  const answer = { ...was, busy: null };
  assert.equal(toldShown(answer, was), answer, "its answer: as told");
  assert.equal(toldShown(undefined, undefined), undefined);
  assert.equal(toldShown(was, undefined), was, "none from before: as told");
});

// The local servers' addresses: an edit to save shows Save; typed back as they're saved, nothing to save, no Save
test("the local servers' addresses: Save while they differ from what's saved, none once they're as saved again", () => {
  const saved = { ollama: "http://127.0.0.1:11434", lmstudio: "http://127.0.0.1:1234", llamacpp: "http://127.0.0.1:8080" };
  const typed = { ...saved, ollama: "http://127.0.0.1:114340" };
  assert.equal(localEdited(typed, saved), typed);
  assert.equal(localEdited({ ...saved }, saved), null);
  assert.deepEqual(localEdited({ ...saved }, undefined), saved, "nothing told yet: kept to save");
});

// The local servers' line: which answered and which didn't, by name; Checking… till one does; none at all
test("the local servers' line names those that answered and those that didn't", () => {
  const at = (local: ServerRow["local"]): ServerRow => ({ id: "", name: "", url: "", local, key: "none", models: [], problem: "" });
  assert.equal(localNote([at("ollama")], false), "Ollama answered. LM Studio and llama.cpp didn't.");
  assert.equal(localNote([at("llamacpp"), at("ollama")], true), "Ollama and llama.cpp answered. LM Studio didn't.");
  assert.equal(localNote([at("ollama"), at("lmstudio"), at("llamacpp")], false), "Ollama, LM Studio and llama.cpp answered.");
  assert.deepEqual([localNote([], true), localNote([], false)], ["Checking…", "None answered at these addresses on this computer."]);
});

test("a card says how much of its agent's plan is used and when that resets", () => {
  const window = { key: "premium_interactions", label: "AI credits", unit: "AI credits", pct: 35, used: 524.4, total: 1500, resetsAt: new Date(2027, 0, 1, 12).getTime(), reset: false };
  assert.equal(usageLine({ window, login: "octocat", updatedAt: 0 }), "524 of 1,500 AI credits used · resets Fri 1 Jan");
  assert.equal(usageLine({ window: { ...window, used: 0, reset: true }, login: "", updatedAt: 0 }), "0 of 1,500 AI credits used");
});
