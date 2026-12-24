// The dashboard by machine (shared/machine.ts): one list of chats and of each other kind per machine, every agent's
// together; whose each is; the filter; the plan usage once on top
import assert from "node:assert/strict";
import { test } from "node:test";
import { agentChoices, chatStateOf, filterNow, filterOn, filterText, hiddenNeeding, instructionsTag, lineShown, machineChoices, machineInstructions, machinePlans, machineRecent, machineRows, machineStarred,
         NO_FILTER, otherShown, resetShort, rowTag, sessionShown, usageFolded, usageLines, type ChatFilter } from "../src/shared/machine";
import { withInstructions } from "../src/agents/instructions";
import { findMemory } from "../src/shared/model";
import type { ChatColors } from "../src/shared/chatColors";
import { CHAT_COLORS, type AgentFile, type ChatMark, type Group, type HostState, type LimitWindow, type Memory, type OpenChat, type PlanItem, type RecentChat, type Session, type Status } from "../src/shared/types";

const NOW = 1_800_000_000_000, MIN = 60_000, HOUR = 60 * MIN;
const COPILOT = "acp:github-copilot-cli";
const session = (id: string, over: Partial<Session> = {}): Session =>
  ({ key: `k-${id}`, sessionId: id, chatId: id, profileDir: ".claude", state: "idle", reason: "", since: NOW, startedAt: NOW, pid: 1, name: id, ...over }) as Session;
const recent = (id: string, ago: number, over: Partial<RecentChat> = {}): RecentChat =>
  ({ key: `r-${id}`, sessionId: id, profileDir: ".claude", name: id, lastActive: NOW - ago * HOUR, ...over }) as RecentChat;
const account = (name: string, over: Partial<Group> = {}): Group =>
  ({ id: `id-${name}`, name, title: `${name} · Max`, plan: "Max", profiles: [name], profileKeys: [`.claude-${name}`], sessions: [], limits: null, recent: [], ...over }) as unknown as Group;
const copilot = (over: Partial<Group> = {}): Group =>
  ({ ...account("GitHub Copilot"), id: COPILOT, agent: COPILOT, agentName: "GitHub Copilot", title: "GitHub Copilot", plan: null, ...over }) as Group;
const ids = (rows: { session: Session }[]) => rows.map((r) => r.session.sessionId);
const filter = (over: Partial<ChatFilter>): ChatFilter => ({ ...NO_FILTER, ...over });

test("whose a chat is: its agent's name, or Claude with its account; no tag with only one of them in all", () => {
  const one = [account("personal")];
  assert.equal(rowTag(one[0], agentChoices(one)), "");
  assert.equal(rowTag(one[0], agentChoices([...one, account("personal", { host: "box" })])), "", "the same account's name on another machine");
  const mixed = [account("personal"), copilot()];
  assert.deepEqual(agentChoices(mixed).map((c) => c.label), ["Claude", "GitHub Copilot"]);
  assert.equal(rowTag(mixed[0], agentChoices(mixed)), "Claude");
  const all = [account("personal"), account("work"), copilot(), account("work", { host: "box" })];
  assert.deepEqual(agentChoices(all).map((c) => c.label), ["Claude (personal)", "Claude (work)", "GitHub Copilot"], "each once, on whichever machine");
});

test("a machine's chats: the ones that need you first, the longest wait on top, the others as they started, every agent's", () => {
  const groups = [
    account("work", { sessions: [session("old", { startedAt: NOW - 9 * HOUR }), session("asks", { state: "waiting", since: NOW - MIN }), session("new", { startedAt: NOW - HOUR })] }),
    copilot({ sessions: [session("cp", { profileDir: COPILOT, startedAt: NOW - 5 * HOUR }), session("cp-asks", { profileDir: COPILOT, state: "waiting", since: NOW - 8 * MIN })] }),
  ];
  assert.deepEqual(ids(machineRows(groups, [], undefined)), ["cp-asks", "asks", "old", "cp", "new"]);
  // (one you put aside waits for you no more; one with no start counts from its state's)
  groups[0].sessions[1].held = { kind: "done" } as Session["held"];
  groups[0].sessions[0].startedAt = null;
  groups[0].sessions[0].since = NOW - 2 * HOUR;
  assert.deepEqual(ids(machineRows(groups, [], undefined)), ["cp-asks", "cp", "old", "new", "asks"]);
});

test("a machine's chats: one open on two accounts is one row, the one that needs you; a claude-acp chat isn't the Claude chat of its id; the ones only Talpy Chat has open come last", () => {
  const groups = [
    account("work", { sessions: [session("both", { key: "w", alsoOn: ["personal"] })], recent: [recent("kept", 3)] }),
    account("personal", { sessions: [session("both", { key: "p", state: "waiting", profileDir: ".claude-personal", alsoOn: ["work"] })] }),
    { ...copilot({ sessions: [session("both", { key: "acp", profileDir: "acp:claude-acp" })] }), agent: "acp:claude-acp", id: "acp:claude-acp" } as Group,
  ];
  const open = [{ key: "o", chatId: "kept", profileDir: ".claude", name: "kept", cwd: "/", cwdShort: "/" }] as unknown as OpenChat[];
  const rows = machineRows(groups, open, undefined);
  assert.deepEqual(rows.map((r) => [r.session.key, r.group.name]), [["p", "personal"], ["acp", "GitHub Copilot"], ["r-kept", "work"]]);
  assert.equal(rows[2].session.notRunning, true);
  // (filtered to one of the two accounts: its own row)
  assert.deepEqual(machineRows(groups, open, undefined, filter({ agents: ["claude|work"] })).map((r) => r.session.key), ["w", "r-kept"]);
  assert.deepEqual([["claude|personal"], ["claude|work"]].map((agents) => hiddenNeeding(null, groups, filter({ agents }))), [0, 1]);
});

test("the filter: any of a part's, all parts together; what has no state or colour goes with those parts", () => {
  const work = account("work"), box = account("work", { host: "box" }), cp = copilot();
  const status = { marks: [{ chat: "s1", color: "red" }] as ChatMark[] };
  const s1 = session("s1", { state: "working" });
  assert.equal(filterOn(NO_FILTER), false);
  assert.ok(sessionShown(status, s1, work, NO_FILTER));
  assert.deepEqual([work, box, cp].map((g) => sessionShown(status, s1, g, filter({ agents: ["claude|work"] }))), [true, true, false]);
  assert.deepEqual([work, box].map((g) => sessionShown(status, s1, g, filter({ machines: ["box"] }))), [false, true]);
  assert.deepEqual([work, box].map((g) => sessionShown(status, s1, g, filter({ machines: ["", "box"] }))), [true, true]);
  assert.ok(sessionShown(status, s1, work, filter({ states: ["waiting", "working"], colors: ["red", "blue"] })));
  assert.ok(!sessionShown(status, s1, work, filter({ states: ["working"], colors: ["blue"] })), "both parts must fit");
  // (a recent or starred chat isn't running)
  assert.deepEqual([["working"], ["notRunning"]].map((states) => lineShown(status, recent("r", 1), work, filter({ states: states as ChatFilter["states"] }))), [false, true]);
  assert.deepEqual([filter({ agents: ["claude|work"] }), filter({ states: ["idle"] }), filter({ colors: ["red"] })].map((f) => otherShown(work, f)), [true, false, false]);
});

test("the filter's colors: the one you see, a running chat's own too; of one that isn't running, the one you picked; Black and White are Gray", () => {
  const work = account("work"), box = account("work", { host: "box" });
  const marks = [{ chat: "picked", color: "red" }, { chat: "old", color: "black" }, { chat: "own", host: "box", color: "green" }, { chat: "quiet", notify: false }] as ChatMark[];
  const colors: ChatColors = new Map([["|own", { color: "blue", picked: false, pet: false }], ["|picked", { color: "red", picked: true, pet: true }]]);
  const rows = ["own", "picked", "old", "quiet"];
  const kept = (ticked: ChatFilter["colors"], g = work) => rows.filter((id) => sessionShown({ marks }, session(id), g, filter({ colors: ticked }), colors));
  assert.deepEqual(kept([]), rows);
  assert.deepEqual(kept(["blue"]), ["own"], "the color it was given by itself");
  assert.deepEqual(kept(["red", "blue"]), ["own", "picked"]);
  assert.deepEqual(kept(["gray"]), ["old"]);
  assert.deepEqual([kept(["green"], box), kept(["blue", "red"], box)], [["own"], []], "another machine's chat of that id is another chat");
  const lines = (ticked: ChatFilter["colors"]) => rows.filter((id) => lineShown({ marks }, recent(id, 1), work, filter({ colors: ticked })));
  assert.deepEqual([lines(["blue"]), lines(["red", "gray"]), lines(CHAT_COLORS)], [[], ["picked", "old"], ["picked"]]);
  assert.deepEqual([null, {}].map((status) => lineShown(status, recent("picked", 1), work, filter({ colors: ["red"] }))), [false, false], "no status yet, an older one");
  // (how many that need you it hides)
  const asks = [account("work", { sessions: [session("own", { state: "waiting" }), session("picked", { state: "waiting" })] })];
  assert.deepEqual([["blue"], ["green"]].map((c) => hiddenNeeding({ marks }, asks, filter({ colors: c as ChatFilter["colors"] }), colors)), [1, 2]);
});

test("the filter's states: a limit and what failed apart from idle and done; put aside, as it shows", () => {
  const of = (over: Partial<Session>) => chatStateOf(session("x", over));
  const stop = (kind: string, over = false) => ({ kind, over, text: "" }) as unknown as Session["stopped"];
  assert.deepEqual([of({ state: "waiting" }), of({ state: "working" }), of({}), of({ state: "done" })], ["waiting", "working", "idle", "done"]);
  assert.deepEqual([of({ stopped: stop("limit") }), of({ stopped: stop("limit", true) }), of({ stopped: stop("login") }), of({ state: "done", reason: "failed" })], ["limit", "idle", "failed", "failed"]);
  assert.deepEqual([of({ state: "waiting", held: { kind: "done" } as Session["held"] }), of({ notRunning: true })], ["done", "notRunning"]);
});

test("the filter as it's kept: an agent or a machine that's gone hides nothing; only a tab's own parts count; its words", () => {
  const all = [account("work"), account("personal"), copilot()];
  const choices = { agents: agentChoices(all), machines: machineChoices([{ name: "box" }] as HostState[]) };
  assert.deepEqual(choices.machines.map((m) => m.label), ["This Computer", "box"]);
  assert.deepEqual(machineChoices([]), [], "one machine: nothing to pick");
  const kept = filter({ agents: ["acp:goose", COPILOT], machines: ["gone"], states: ["working", "waiting"], colors: ["red"] });
  assert.deepEqual(filterNow(kept, choices), { agents: [COPILOT], machines: [], states: ["working", "waiting"], colors: ["red"] });
  assert.deepEqual(filterNow(kept, choices, ["agents"]), filter({ agents: [COPILOT] }));
  assert.equal(filterText(filterNow(kept, choices), choices), "GitHub Copilot · Needs Input or Working · Red");
  assert.equal(filterText(filter({ colors: ["gray", "magenta", "cyan", "orange"] }), choices), "Orange, Teal, Pink or Gray");
  assert.equal(filterText(filter({ agents: [COPILOT, "claude|work", "claude|personal"], machines: [""] }), choices), "Claude (work), Claude (personal) or GitHub Copilot · This Computer");
});

test("a machine's Recent chats: every agent's in one list, newest first, a page at a time; a chat two accounts list once", () => {
  const work = account("work", { recent: [recent("a", 1), recent("c", 3), recent("shared", 5)], recentCount: 3 });
  const personal = account("personal", { recent: [recent("shared", 2), recent("e", 6)], recentCount: 2 });
  const cp = copilot({ recent: [recent("b", 2.5, { profileDir: COPILOT })], recentCount: 1 });
  const parts = [work, personal, cp].map((group) => ({ group }));
  const page = machineRecent(parts, new Set(), 1, 2);
  assert.deepEqual([page.lines.map((l) => [l.item.sessionId, l.group.name]), page.count, page.ask], [[["a", "work"], ["shared", "personal"]], 5, []]);
  assert.deepEqual(machineRecent(parts, new Set(), 9, 2).lines.map((l) => l.item.sessionId), ["a", "shared", "b", "c", "e"]);
  // (not the ones a row above has; a filter: only its own, counted)
  assert.deepEqual(machineRecent(parts, new Set(["a", `${COPILOT}|b`]), 1, 9), { lines: machineRecent(parts, new Set(), 1, 9).lines.filter((l) => !["a", "b"].includes(l.item.sessionId)), count: 3, ask: [] });
  assert.deepEqual([machineRecent(parts, new Set(), 1, 2, (_, g) => g === work)].map((p) => [p.lines.length, p.count, p.ask.length]), [[2, 3, 0]], "one it shares with another account too");
});

test("a machine's Recent chats: more are asked for only of an account whose known ones end within the next page", () => {
  const work = account("work", { recent: [recent("w1", 1), recent("w2", 2)], recentCount: 30 });
  const cp = copilot({ recent: Array.from({ length: 6 }, (_, i) => recent(`c${i}`, 3 + i, { profileDir: COPILOT })), recentCount: 20 });
  const first = machineRecent([{ group: work }, { group: cp }], new Set(), 1, 3);
  assert.deepEqual(first.lines.map((l) => l.item.sessionId), ["w1", "w2", "c0"], "what's known shows at once");
  assert.equal(first.count, 50);
  // (the next page ends at the sixth: work's end is the second, so four more of it; the agent's six reach the eighth)
  assert.deepEqual(first.ask.map((a) => [a.group.name, a.count]), [["work", 6]]);
  const more = { recent: [recent("w1", 1), recent("w2", 2), recent("w3", 2.5), recent("w4", 3.5), recent("w5", 9), recent("w6", 9.5)], asked: 6 };
  const then = machineRecent([{ group: work, more }, { group: cp }], new Set(), 1, 3);
  assert.deepEqual([then.lines.map((l) => l.item.sessionId), then.ask], [["w1", "w2", "w3"], []]);
});

test("a machine's starred chats, each once; its instructions, a file several accounts share once", () => {
  const groups = [
    account("work", { starred: [recent("x", 9), recent("run", 1)], instructions: [{ key: "w", file: "1:2" }] as Memory[] }),
    account("personal", { starred: [recent("x", 9), recent("y", 4)], instructions: [{ key: "p", file: "1:2" }] as Memory[] }),
    copilot({ instructions: [{ key: "c", file: "1:3" }] as Memory[] }),
  ];
  assert.deepEqual(machineStarred(groups, new Set(["run"]), () => true).map((l) => l.item.sessionId), ["y", "x"]);
  const files = machineInstructions(groups);
  assert.deepEqual(files.map((f) => [f.item.key, instructionsTag(f.groups, agentChoices(groups))]), [["w", "Claude (2 accounts)"], ["c", "GitHub Copilot"]]);
});

// A plan two accounts share is one file with two names, and its star is by its name for the machine: one line
test("a starred plan two accounts have is one line, the newest", () => {
  const plan = (account: string, slug: string, ago: number) => ({ key: `.claude-${account}/${slug}/starred`, slug, updatedAt: NOW - ago * HOUR }) as PlanItem;
  const groups = [
    account("work", { starredPlans: [plan("work", "red-fox", 3), plan("work", "old-owl", 8), plan("work", "blue-hen", 5)] }),
    account("personal", { starredPlans: [plan("personal", "red-fox", 3), plan("personal", "old-owl", 2)] }),
  ];
  assert.deepEqual(machinePlans(groups).map((l) => [l.item.key, l.group.name]),
                   [[".claude-personal/old-owl/starred", "personal"], [".claude-work/red-fox/starred", "work"], [".claude-work/blue-hen/starred", "work"]]);
});

test("each agent's instructions join its group from what its machine's check lists: a model server's are OpenCode's, an account with none has where a new one goes", () => {
  const server = { ...copilot(), id: "acp:server-1@", agent: "acp:server-1", agentName: "Lab models (OpenCode)", name: "Lab models (OpenCode)" } as Group;
  const openCode = { ...copilot(), id: "acp:opencode@", agent: "acp:opencode", agentName: "OpenCode", name: "OpenCode" } as Group;
  const mine = [{ key: "w" }] as Memory[];
  const file = (agent: string, over: Partial<AgentFile> = {}): AgentFile => ({ agent, name: "AGENTS.md", path: `/home/me/${agent}/AGENTS.md`, updatedAt: null, ...over });
  const status = {
    groups: [account("work", { instructions: mine }), account("personal", { instructions: [] }), copilot(), openCode, server, { ...copilot(), agent: "acp:pi-acp", id: "acp:pi-acp@" } as Group],
    agentFiles: [file("github-copilot-cli", { updatedAt: NOW, file: "1:9" }), file("opencode", { instead: "~/.claude/CLAUDE.md" }), file("goose"), file("claude-code", { profileDir: ".claude-personal", name: "CLAUDE.md" })],
  };
  const made = withInstructions(status)!;
  assert.deepEqual(made.groups.map((g) => g.instructions?.map((m) => [m.name, !!m.missing, m.instead ?? "", m.file])),
    [[[undefined, false, "", undefined]], [["CLAUDE.md", true, "", "/home/me/claude-code/AGENTS.md"]], [["AGENTS.md", false, "", "1:9"]],
      [["AGENTS.md", true, "~/.claude/CLAUDE.md", "/home/me/opencode/AGENTS.md"]], [["AGENTS.md", true, "~/.claude/CLAUDE.md", "/home/me/opencode/AGENTS.md"]], undefined]);
  assert.equal(made.agentFiles, undefined, "not sent to the page");
  const files = machineInstructions(made.groups);
  assert.deepEqual(files.map((f) => instructionsTag(f.groups, agentChoices(made.groups))), ["Claude (work)", "Claude (personal)", "GitHub Copilot", "OpenCode · Lab models (OpenCode)"]);
  assert.equal(new Set(files.map((f) => f.item.key)).size, files.length);
  // (its key finds it again; a status of an older backend, or none: as it was)
  assert.equal(findMemory(made as unknown as Status, [], undefined, server.id, made.groups[4].instructions![0].key)?.memory.path, "/home/me/opencode/AGENTS.md");
  const old = { groups: status.groups };
  assert.deepEqual([withInstructions(old), withInstructions(null)], [old, null]);
});

test("the plan usage: each account once, its machine named where two have one name; folded, the fullest first when they don't fit", () => {
  const limits = (...pcts: number[]) => ({ updatedAt: NOW, windows: pcts.map((pct, i) => ({ key: `w${i}`, label: "5h", pct })) }) as unknown as Group["limits"];
  const groups = [
    account("work", { limits: limits(63, 41) }), account("personal", { limits: limits(12) }), copilot(), account("out", { loggedOut: true }),
    account("work", { host: "box", limits: null, limitsHidden: true }), account("team", { host: "box", limits: limits(5, 92) }), account("new", { host: "box" }),
  ];
  const lines = usageLines(groups);
  assert.deepEqual(lines.map((l) => [l.name, l.short, l.pct]), [["Claude (work)", "work", 63], ["Claude (personal)", "personal", 12], ["Claude (team)", "team", 92], ["Claude (new)", "new", null]]);
  assert.deepEqual(usageLines([account("work", { limits: limits(1) }), account("work", { id: "other", host: "box", limits: limits(2) })]).map((l) => l.name),
    ["Claude · this computer", "Claude · box"], "two accounts of one name");
  const short = (fits: number) => { const f = usageFolded(lines, fits); return [f.shown.map((l) => l.short), f.more]; };
  assert.deepEqual([short(3), short(2), short(0)], [[["work", "personal", "team"], 0], [["team", "work"], 1], [["team"], 2]]);
  const win = (over: Partial<LimitWindow>) => ({ key: "k", label: "5h", pct: 1, reset: false, resetsAt: null, ...over }) as LimitWindow;
  assert.deepEqual([win({ resetsAt: NOW + 134 * MIN }), win({ resetsAt: NOW + 1000 }), win({ reset: true }), win({})].map((w) => resetShort(w, NOW)), ["2h 14m", "<1m", "reset", ""]);
});
