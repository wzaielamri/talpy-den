// The app's settings page's Agents section (webview/util/agentsPage.ts, which components/AgentsPage.tsx draws): an
// agent's lines and buttons (its ways in where it isn't installed, as New chat's), your own command typed a word a line,
// and the model servers' lines. Pure: no page.

import assert from "node:assert/strict";
import { test } from "node:test";
import type { AgentRow, ServerRow } from "../../core/src/shared/types";
import {
  agentButtons, agentLines, agentLists, agentsMatch, agentsNote, buttonAsk, commandWords, installButtons, keptNote, machines, offeredTag, openCodeLine, orphanNote,
  canInstallOpenCode, localNote, openCodeNote, registryLine, serverLines, localEdited, toldShown, trustDialog, type AgentsTold,
} from "../webview/util/agentsPage";

const agent = (id: string, more: Partial<AgentRow> = {}): AgentRow => ({
  id, name: id, icon: null, version: "1.0.0", license: "MIT", description: "", featured: true, added: false, found: "", ask: false, command: "", own: [],
  runner: null, install: "page", signedIn: null, ready: false, ...more,
});
const GEMINI = agent("gemini", {
  name: "Gemini CLI", version: "0.73.0", license: "Apache-2.0", install: "command",
  runner: { kind: "npx", shown: "npx -y @google/gemini-cli@0.73.0 --acp", allowed: false, found: true },
});
const GOOSE = agent("goose", { name: "goose", version: "1.63.0", install: "command" });
const CURSOR = agent("cursor", { name: "Cursor", version: "0.1.0" });
const ids = (r: AgentRow, host: string | null = null) => agentButtons(r, host, false).map((b) => b.label);

test("an npx agent not installed: Install…, and Run with npx where npx is found, what that starts said under it; once allowed, Don't Run with npx", () => {
  assert.deepEqual(installButtons(GEMINI), ["install", "runner"]);
  assert.deepEqual(ids(GEMINI), ["Add", "Install…", "Run with npx", "Command…"]);
  assert.deepEqual(agentLines(GEMINI, null, false).note, "Run with npx starts Gemini CLI 0.73.0 from the npm registry when a chat starts. npx keeps a copy in its cache; nothing else is installed. Choosing it here starts it once, to check it.");
  const tips = agentButtons(GEMINI, "lab", false).map((b) => [b.label, b.tip]);
  assert.deepEqual(tips.slice(1), [
    ["Install…", "Opens a terminal on lab with its maker's install command, which downloads it there and runs when you press Enter."],
    ["Run with npx", "npx -y @google/gemini-cli@0.73.0 --acp"],
  ]);
  const noNpx = { ...GEMINI, runner: { ...GEMINI.runner!, found: false } };
  assert.deepEqual([ids(noNpx, "lab"), agentLines(noNpx, "lab", false).note], [["Add", "Install…"], ""], "npx not found there: no Run with npx");
  const allowed = { ...GEMINI, runner: { ...GEMINI.runner!, allowed: true } };
  assert.deepEqual([ids(allowed), agentLines(allowed, null, false).note], [["Add", "Install…", "Don't Run with npx", "Command…"], ""]);
  assert.deepEqual(agentLines(allowed, null, false).where, "Runs with npx: npx -y @google/gemini-cli@0.73.0 --acp");
  assert.deepEqual(agentLines({ ...allowed, runner: { ...allowed.runner!, found: false } }, "lab", false).where, "Runs with npx, which isn't found on lab");
});

test("an agent with no confirmed install command offers its install page", () => {
  assert.deepEqual(installButtons(CURSOR), ["page"]);
  assert.deepEqual(ids(CURSOR), ["Add", "Install Page", "Command…"]);
  assert.deepEqual(ids(CURSOR, "lab"), ["Add", "Install Page"], "your own command: this computer's alone");
  assert.deepEqual(ids(GOOSE), ["Add", "Install…", "Command…"]);
});

test("an agent's lines and buttons: where it is found, signed in or not; Allow… for a command that may be another program", () => {
  const found = { ...GEMINI, found: "/home/me/.local/bin/gemini", ready: true, added: true, signedIn: false };
  assert.deepEqual(agentLines(found, null, false), { title: "Gemini CLI", about: "0.73.0 · Apache-2.0", where: "/home/me/.local/bin/gemini", note: "", signIn: "Not signed in" });
  assert.deepEqual(ids(found), ["Remove", "Sign In…", "Command…"], "installed: no way in");
  // (not known: its ways to sign in; signed in: Sign Out… where the agent offers that)
  const signedIn = { ...found, signedIn: true };
  assert.deepEqual([ids({ ...found, signedIn: null }), ids(signedIn), ids({ ...signedIn, signOut: true })],
    [["Remove", "Sign In…", "Command…"], ["Remove", "Command…"], ["Remove", "Sign Out…", "Command…"]]);
  const generic = { ...GOOSE, found: "/usr/bin/goose", ask: true, ready: true };
  assert.deepEqual(ids(generic), ["Add", "Allow…", "Command…"]);
  // (its Allow…: New chat's question before goose's first start there, word for word)
  const asked = { ...generic, askWhy: "Other programs are also called goose." };
  assert.deepEqual(trustDialog(asked, null), { title: "Start goose with /usr/bin/goose?", button: "Allow",
    text: "Other programs are also called goose. Start it only if it's goose. Talpy Den doesn't ask again for this command." });
  assert.equal(trustDialog(asked, "lab").title, "Start goose with /usr/bin/goose on lab?");
  assert.equal(agentLines(GOOSE, null, true).where, "Checking…");
  assert.equal(agentLines(GOOSE, null, false).where, "Not installed");
  assert.equal(agentLines({ ...GOOSE, command: "/opt/goose acp", ready: true }, null, false).where, "Your command: /opt/goose acp");
  assert.ok(agentButtons(found, null, true).every((b) => !b.enabled), "all off while an act runs");
});

test("what New chat offers, said as talpyDen.agents is: not set, the featured ones; changed; only those added; none", () => {
  const what = "The coding agents New chat can start a chat with.";
  assert.equal(agentsNote("default", 9), `${what} New chat offers the featured agents, each on the machines where it can start. Add other agents to offer them too.`);
  assert.equal(agentsNote("changed", 9),
    `${what} New chat offers the featured agents you haven't removed and the agents you added, each on the machines where it can start.`);
  assert.equal(agentsNote("only", 2), `${what} New chat offers only the agents added here, each on the machines where it can start.`);
  for (const set of ["only", "changed"] as const) assert.equal(agentsNote(set, 0), `${what} No agents are added, so New chat offers only Claude.`);
  assert.equal(agentsNote("default", null), agentsNote("default", 9), "not told yet: the default's, never none (the note doesn't change as the list comes)");
  const remove = (r: typeof GEMINI) => agentButtons({ ...r, added: true }, null, false)[0];
  assert.deepEqual([remove(GEMINI).label, remove(GEMINI).tip], ["Remove", "New chat stops offering it on every machine."]);
  assert.equal(remove({ ...GEMINI, featured: false }).tip, "New chat stops offering it on every machine.");
});

test("an agent New chat offers: In New chat on the machine shown, installed or not; Didn't answer where its check failed; none for one not added", () => {
  const added = { ...GEMINI, added: true };
  assert.equal(offeredTag(GEMINI, null), null);
  assert.deepEqual(offeredTag({ ...added, found: "/home/me/.local/bin/gemini", ready: true }, null), { text: "In New chat", tip: "New chat offers it on this computer." });
  assert.deepEqual(offeredTag({ ...added, ready: true }, "lab"), { text: "In New chat", tip: "New chat offers it on lab." });
  assert.deepEqual(offeredTag(added, "lab"), { text: "In New chat", tip: "New chat lists it on lab but can't start it yet: it isn't installed." },
    "not installed there: listed with its ways in");
  const npx = { kind: "npx" as const, shown: "npx @google/gemini-cli@0.73.0 --acp", allowed: true, found: false };
  assert.deepEqual(offeredTag({ ...added, runner: npx }, null),
    { text: "In New chat", tip: "New chat lists it on this computer but can't start it yet: npx isn't found." }, "Run with npx allowed, npx missing");
  assert.deepEqual(offeredTag({ ...added, ready: false }, "lab", true),
    { text: "Didn't answer", tip: "lab didn't answer the last check: New chat can't start it there until it does." }, "as New chat says it there");
  assert.equal(agentButtons(GEMINI, null, false)[0].tip, "Adds it to New chat, on every machine.");
});

// Featured agents and those you added on top (one added from More agents among them), the registry's others under
// More agents, which say what Run with npx would start only once added
test("the lists: featured and added on top, the rest under More agents, the npx note on top only", () => {
  const cursor = { ...GEMINI, id: "cursor", name: "Cursor", featured: false, added: true };
  const other = { ...GEMINI, id: "other", name: "Other", featured: false };
  const { top, more } = agentLists([GEMINI, other, cursor]);
  assert.deepEqual([top.map((r) => r.id), more.map((r) => r.id)], [["gemini", "cursor"], ["other"]]);
  assert.equal(agentLines(other, null, false, true).note, "", "under More agents: no npx note");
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
  const generic = { ...GOOSE, found: "/opt/tools/bin/goose", ask: true, ready: true };
  assert.deepEqual(buttonAsk("trust", generic, "lab"), { type: "agentsPage", act: "trust", host: "lab", agent: "goose" });
  assert.deepEqual(buttonAsk("install", GEMINI, "lab"), { type: "agentsPage", act: "install", host: "lab", agent: "gemini" });
  assert.deepEqual(buttonAsk("page", CURSOR, null), { type: "agentsPage", act: "installPage", host: null, agent: "cursor" });
  assert.deepEqual(buttonAsk("runner", GEMINI, "lab"), { type: "agentsPage", act: "allow", host: "lab", agent: "gemini" });
  assert.deepEqual(buttonAsk("noRunner", GEMINI, null), { type: "agentsPage", act: "revoke", host: null, agent: "gemini" });
});

test("model servers: a key said as the keyring said it, never the key; models listed; entries written by hand kept", () => {
  const s: ServerRow = { id: "a".repeat(64), name: "Work", url: "https://models.example.com/v1", key: "stored", models: ["a", "b"], problem: "" };
  assert.deepEqual(serverLines(s, false), { title: "Work", url: "https://models.example.com/v1", key: "Key: stored in the keyring", models: "2 models: a, b", problem: "" });
  const locked = { ...s, key: "No key found in the keyring (it may be locked).", models: null, problem: "Work answered HTTP 401." };
  assert.deepEqual([serverLines(locked, false).key, serverLines(locked, false).problem], ["No key found in the keyring (it may be locked).", "Work answered HTTP 401."]);
  // (models with { or } in their names: not offered, and said)
  assert.equal(serverLines({ ...s, left: 1 }, false).models, "2 models: a, b. 1 more isn't offered because its name contains { or }.");
  assert.equal(serverLines({ ...s, models: ["a"], left: 3 }, false).models, "1 model: a. 3 more aren't offered because their names contain { or }.");
  const many = "abcdefghij".split("");
  assert.equal(serverLines({ ...s, models: many, left: 1 }, false).models, "10 models: a, b, c, d, e, f, g, h, … 1 more isn't offered because its name contains { or }.");
  assert.equal(serverLines({ ...s, models: [], left: 2 }, false).models, "2 models listed, none offered because their names contain { or }.");
  assert.equal(serverLines({ ...s, models: [], left: 1 }, false).models, "1 model listed, none offered because its name contains { or }.");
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
  assert.equal(openCodeNote(false), "Your model servers' chats run through OpenCode: your own where it's installed and version 2.5.1 or later " +
    "(before 3.0), otherwise the copy Talpy Den installs.");
  assert.equal(openCodeNote(true), "Your model servers' chats run through OpenCode: your own where it's installed and version 2.5.1 or later " +
    "(before 3.0), otherwise the copy Talpy Den installs, on the machine selected above.");
  assert.equal(orphanNote(0), "");
  assert.equal(orphanNote(1), "1 key in the desktop keyring belongs to a model server that's no longer listed.");
  assert.equal(orphanNote(3), "3 keys in the desktop keyring belong to model servers that are no longer listed.");
  assert.equal(agentsMatch("opencode install"), true);
});

test("the section's other words: the machines offered, the registry, a search that finds it", () => {
  assert.deepEqual(machines({}, null), [{ host: null, label: "This computer", container: false }]);
  assert.equal(registryLine({ version: "1.0.0", date: "2026-12-14" }), "From the ACP registry, version 1.0.0 (2026-12-14).");
  assert.equal(agentsMatch("gemini"), true);
  assert.equal(agentsMatch("ollama key"), true);
  assert.equal(agentsMatch("font"), false);
});

// A machine picked again (or the section asked again as the page shows): its last word shows as being checked till its
// answer comes, never as what's true now
test("a machine picked again: its last word as being checked, without what an act came to, till its answer comes", () => {
  const was: AgentsTold = {
    type: "agentsPage", host: "lab", on: [{ host: null, label: "This computer", container: false }], agents: [agent("gemini", { added: true, ready: true })], agentsSet: "default", checking: false,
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
