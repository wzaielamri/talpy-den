// The Projects tab for every agent (shared/projects.ts): other agents' chats put into the projects week.py lists, and what
// the tab's filter keeps of a project
import assert from "node:assert/strict";
import { test } from "node:test";
import type { ChatColors } from "../src/shared/chatColors";
import { NO_FILTER, type ChatFilter, type MachineRow } from "../src/shared/machine";
import { openChatsByProject, projectLists } from "../src/shared/model";
import { foldersOf, groupOfLine, projectAgents, projectKept, starredNow, withAgentChats, type ProjectChat, type ProjectFolder } from "../src/shared/projects";
import type { Group, Memory, PlanItem, ProjectRow, Session, Status } from "../src/shared/types";

const NOW = 1_800_000_000_000, HOUR = 3_600_000;
const GEMINI = "acp:gemini", COPILOT = "acp:github-copilot-cli";
const chat = (id: string, cwd: string, ago: number, over: Partial<ProjectChat> = {}): ProjectChat =>
  ({ key: `.claude/${id}/project`, sessionId: id, name: id, cwd, cwdShort: cwd, lastActive: NOW - ago * HOUR, profile: "work", profileDir: ".claude", account: "work", shared: false, ...over });
const agents = (id: string, cwd: string, ago: number, agent = GEMINI, account = "Gemini CLI"): ProjectChat =>
  chat(id, cwd, ago, { key: `acp||${agent}|${id}`, profileDir: agent, profile: account, account });
const project = (path: string, chats: ProjectChat[], over: Partial<ProjectRow> = {}): ProjectRow =>
  ({ name: path.split("/").pop()!, path, short: path, gone: false, lastAt: chats[0]?.lastActive ?? NOW - HOUR, accounts: ["work"], chatCount: chats.length, chats, plans: [], memories: [], recap: null, ...over });
const folder = (path: string, over: Partial<ProjectFolder> = {}): ProjectFolder => ({ path, name: path.split("/").pop()!, short: `~${path}`, gone: false, ...over });
const ids = (p: ProjectRow | undefined) => p?.chats.map((c) => c.sessionId);

test("two agents and Claude in one repository: one project, every chat newest first, whose it is on", () => {
  const claude = [project("/r/app", [chat("c1", "/r/app", 2), chat("c2", "/r/app/src", 30)], { recap: { text: "Done.", at: NOW } }), project("/r/web", [chat("w1", "/r/web", 1)])];
  const kept = structuredClone(claude);
  const rows = withAgentChats(claude, [agents("g1", "/r/app/docs", 0.5), agents("p1", "/r/app", 9, COPILOT, "GitHub Copilot")],
    { "/r/app/docs": folder("/r/app"), "/r/app": folder("/r/app") }, []);
  assert.deepEqual(rows.map((p) => p.path), ["/r/app", "/r/web"], "the one worked on last first");
  assert.deepEqual(ids(rows[0]), ["g1", "c1", "p1", "c2"]);
  assert.deepEqual([rows[0].lastAt, rows[0].chatCount, rows[0].accounts, rows[0].recap?.text], [NOW - HOUR / 2, 4, ["work", "Gemini CLI", "GitHub Copilot"], "Done."]);
  assert.deepEqual(claude, kept, "the read's own rows as they were");
  assert.equal(rows[1], claude[1], "one no other agent was in: as it is");
});

test("a project only another agent was in is made, named as its machine says; the plans whose chat is gone stay last", () => {
  const unfiled = project("", [], { name: "", lastAt: NOW, plans: [{ key: "p" } as PlanItem & { account: string }] });
  const rows = withAgentChats([unfiled], [agents("g1", "/r/api/server", 3), agents("g2", "/r/old", 90)],
    { "/r/api/server": folder("/r/api"), "/r/old": folder("/r/old", { gone: true }) }, []);
  assert.deepEqual(rows.map((p) => p.path), ["/r/api", "/r/old", ""]);
  assert.deepEqual(rows[0], { name: "api", path: "/r/api", short: "~/r/api", gone: false, lastAt: NOW - 3 * HOUR, accounts: ["Gemini CLI"], chatCount: 1,
                              chats: [agents("g1", "/r/api/server", 3)], plans: [], memories: [], recap: null });
  assert.equal(rows[1].gone, true, "its folder isn't there anymore");
  assert.deepEqual(withAgentChats([], [], {}, []), []);
});

test("a machine that doesn't say the folders' projects (an older copy): each chat under its own folder", () => {
  const rows = withAgentChats([project("/r/app", [chat("c1", "/r/app", 2)])], [agents("g1", "/r/app/docs/", 1), agents("g2", "/r/app/", 1.5), agents("g3", "/", 5)], {}, []);
  assert.deepEqual(rows.map((p) => [p.path, p.name, p.short, p.chatCount]), [["/r/app/docs", "docs", "/r/app/docs/", 1], ["/r/app", "app", "/r/app", 2], ["/", "/", "/", 1]]);
});

test("a project you hid stays hidden with its chats; a chat isn't listed twice; one with no folder isn't in any", () => {
  const claude = [project("/r/app", [chat("c1", "/r/app", 2)])];
  const folders = { "/r/secret/x": folder("/r/secret"), "/r/app": folder("/r/app") };
  const rows = withAgentChats(claude, [agents("s1", "/r/secret/x", 1), agents("g1", "/r/app", 1), agents("g1", "/r/app", 1), agents("n1", "", 1), agents("n2", "docs", 1)], folders, ["/r/secret"]);
  assert.deepEqual(rows.map((p) => [p.path, ids(p)]), [["/r/app", ["g1", "c1"]]]);
  // (put in again: as they are)
  assert.deepEqual(withAgentChats(rows, [agents("g1", "/r/app", 1)], folders, []).map(ids), [["g1", "c1"]]);
  // (a claude-acp chat has the id of the Claude chat it is: each is a chat of its own, as in Recent chats)
  assert.deepEqual(ids(withAgentChats(claude, [agents("c1", "/r/app", 1, "acp:claude-acp", "Claude Agent")], folders, [])[0]), ["c1", "c1"]);
});

test("the folders asked about: the 200 used last, each once, whole paths only", () => {
  const many = Array.from({ length: 300 }, (_, i) => agents(`m${i}`, `/m/${i}`, i + 1));
  const asked = foldersOf([...many.slice(100), ...many.slice(0, 100), agents("again", "/m/7", 0), agents("a", "", 0), agents("b", "docs", 0), agents("c", "/a\0b", 0), agents("d", `/${"x".repeat(4096)}`, 0)]);
  assert.equal(asked.length, 200);
  assert.deepEqual([asked[0], asked[1], asked.at(-1)], ["/m/7", "/m/0", "/m/199"]);
});

const group = (over: Partial<Group>): Group => ({ id: "g", name: "work", agent: "claude-code", profileKeys: [".claude"], sessions: [], recent: [], ...over }) as Group;
const row = (id: string, profileDir: string, g: Group): MachineRow => ({ session: { key: id, sessionId: id, chatId: id, profileDir, state: "idle", cwd: "/r/app" } as Session, group: g });
const f = (over: Partial<ChatFilter>): ChatFilter => ({ ...NO_FILTER, ...over });

test("the tab's filter: a project shows while something in it is kept, without the lines that aren't", () => {
  const plan = { key: "plan", profileDir: ".claude", account: "work" } as PlanItem & { account: string };
  const memory = { key: "memory", profileDir: ".claude-home", account: "home" } as Memory & { account: string };
  const p = project("/r/app", [chat("c1", "/r/app", 1), agents("g1", "/r/app", 2)], { accounts: ["work", "home", "Gemini CLI"], plans: [plan], memories: [memory], recap: { text: "Done.", at: NOW } });
  const status = { marks: [{ chat: `${GEMINI}|g1`, color: "red" }, { chat: "c1", host: "lab", color: "blue" }] } as unknown as Status;
  const here = [row("open", GEMINI, group({ id: "acp:gemini@", agent: GEMINI, name: "Gemini CLI" }))];
  const colors: ChatColors = new Map([[`|${GEMINI}|open`, { color: "orange", picked: false, pet: true }]]);
  const keeps = (filter: ChatFilter, host?: string, open = here) => {
    const k = projectKept(status, p, open, host, filter, colors);
    return k && [ids(k.p), k.p.plans.length, k.p.memories.length, !!k.p.recap, k.here.length, k.p.accounts.length];
  };
  assert.deepEqual(keeps(NO_FILTER), [["c1", "g1"], 1, 1, true, 1, 3]);
  assert.deepEqual(keeps(f({ agents: [GEMINI] })), [["g1"], 0, 0, false, 1, 3], "its chats alone; the recap is Claude's");
  assert.deepEqual(keeps(f({ agents: ["claude|work"] })), [["c1"], 1, 0, true, 0, 3]);
  assert.deepEqual(keeps(f({ agents: ["claude|home"] })), [[], 0, 1, true, 0, 3], "a memory alone keeps it");
  assert.deepEqual(keeps(f({ colors: ["red"] })), [["g1"], 0, 0, false, 0, 3], "plans and memories have no colour");
  assert.deepEqual(keeps(f({ colors: ["blue"] })), null, "that colour is another machine's");
  assert.deepEqual(keeps(f({ colors: ["orange"] })), [[], 0, 0, false, 1, 3], "an open chat's own color");
  assert.deepEqual(keeps(f({ colors: ["blue"] }), "lab", []), [["c1"], 0, 0, false, 0, 3]);
  assert.deepEqual(keeps(f({ machines: ["lab"] })), null);
  assert.deepEqual(keeps(f({ agents: [COPILOT] })), null);
});

test("an agent's star shows as this computer's status has it now, on its machine; Claude's as they were read", () => {
  const chats = [agents("g1", "/r", 1), { ...agents("g2", "/r", 1), starred: true }, chat("c1", "/r", 1, { starred: true })];
  const stars = (status: unknown, host?: string) => starredNow(chats, status as Status | null, host).map((c) => !!c.starred);
  assert.deepEqual(stars({ agentStars: [{ chat: `${GEMINI}|g1`, host: "" }] }), [true, false, true]);
  assert.deepEqual(stars({ agentStars: [{ chat: `${GEMINI}|g1`, host: "" }] }, "lab"), [false, false, true]);
  for (const none of [null, { agentsOnly: true }]) assert.deepEqual(stars(none), [false, true, true], "no check's answer: as read");
});

test("an open chat is in the project the read has it in, wherever its folder is; an opened project lists it once", () => {
  const p = project("/r/app", [agents("both", "/wt/fix", 1, "acp:claude-acp"), chat("both", "/r/app", 1), agents("old", "/r/app", 5)]);
  const s = (id: string, profileDir: string, cwd: string) => ({ key: id, sessionId: id, chatId: id, profileDir, cwd }) as Session;
  const sessions = [s("both", "acp:claude-acp", "/wt/fix"), s("new", GEMINI, "/r/app/docs"), s("else", GEMINI, "/wt/fix")];
  assert.deepEqual([...openChatsByProject([p, { path: "/wt" }], sessions)].map(([path, open]) => [path, open.map((x) => x.key)]), [["/r/app", ["both", "new"]], ["/wt", ["else"]]]);
  // (the Claude chat of a running claude-acp chat's id is still listed)
  assert.deepEqual(projectLists(p, new Set(["acp:claude-acp|both"]), {}, 5).chats.map((c) => c.profileDir), [".claude", GEMINI]);
});

test("whose a line is: Claude's account by its folder, an agent by its id, also one its machine's status doesn't list", () => {
  const groups = [{ id: "g", agent: GEMINI, name: "Gemini CLI", profileKeys: [], sessions: [] }, { id: "w", name: "work", profileKeys: [".claude"], sessions: [] },
    { id: "o", name: "other", profileKeys: [".claude-other"], sessions: [] }] as unknown as Group[];
  assert.equal(groupOfLine(groups, agents("g1", "/r", 1))?.id, "g");
  assert.equal(groupOfLine(groups, chat("c1", "/r", 1, { profileDir: ".claude-other" }))?.id, "o");
  assert.equal(groupOfLine(groups, chat("c1", "/r", 1, { profileDir: ".claude-gone" }))?.id, "w", "a folder that's gone: Claude's first, never another agent's");
  const unseen = groupOfLine([], agents("p1", "/r", 1, COPILOT, "GitHub Copilot"), "lab");
  assert.deepEqual([unseen?.agent, unseen?.name, unseen?.host], [COPILOT, "GitHub Copilot", "lab"]);
  assert.equal(groupOfLine([], chat("c1", "/r", 1)), undefined);
  const labels = projectAgents(groups.slice(0, 2), [project("/r", [agents("p1", "/r", 1, COPILOT, "GitHub Copilot"), agents("g1", "/r", 1)])]).map((a) => a.label);
  assert.deepEqual(labels, ["Gemini CLI", "Claude", "GitHub Copilot"]);
});
