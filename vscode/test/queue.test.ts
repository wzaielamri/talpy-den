// Tasks waiting for the usage limit, chats changing the same files, and the
// widgets' link to a plan or a subagent's run in the Markdown preview.
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { test } from "node:test";
import "./useHost";
import { markdownLinkFile } from "../../core/src/agentRun";
import { demoState } from "../../core/test/support/claudeState";
import { Backend } from "../../core/src/agents/claudeCode/backend";
import { afterTurnWaits, findMemory, goOnAt, laterAt, laterDays, limitReset, onItsRow, overlapText, queuedChat, queuedFor, queuedRetryAt, queuedWhat, startText } from "../../core/src/shared/model";
import type { Group, QueuedTask, Session } from "../../core/src/shared/types";
import { turnWaits } from "../../core/src/shared/pane";
import { TransitionTracker } from "../../core/src/transitions";
import { planPath } from "../src/planReview";

const NOW = 1_800_000_000_000;
const OPTS = { notifyWaiting: true, notifyDone: true, notifyDoneMinSeconds: 30 };

function group(pct: number, resetsAt: number, sessions: Session[] = []): Group {
  const g = demoState(NOW).status!.groups[0];
  return { ...g, sessions, limits: { updatedAt: NOW, windows: [{ key: "five_hour", label: "5h", pct, resetsAt, reset: false }] } };
}

test("a task can wait for the limit of an account that's at it", () => {
  assert.deepEqual(limitReset(group(100, NOW + 3600000), NOW), { at: NOW + 3600000, label: "5h" });
  assert.equal(limitReset(group(60, NOW + 3600000), NOW), null);
  assert.equal(limitReset(group(100, NOW - 1000), NOW), null); // reset already
  // no numbers, but a chat the limit stopped says when
  const s = { ...demoState(NOW).status!.groups[0].sessions[0], stopped: { kind: "limit" as const, window: "five_hour", text: "", at: NOW, resetsAt: NOW + 60000, over: false } };
  assert.equal(limitReset({ ...group(0, NOW + 1), limits: null, sessions: [s] }, NOW)!.at, NOW + 60000);
});

test("a chat a usage limit stopped can go on by itself after the reset", () => {
  const stopped = { kind: "limit" as const, window: "five_hour", text: "", at: NOW, resetsAt: NOW + 3600000, over: false };
  const row = { ...demoState(NOW).status!.groups[0].sessions[0], sessionId: "c1", chatId: "c1", pid: 42, state: "idle" as const, entrypoint: "cli", stopped };
  assert.equal(goOnAt(row), NOW + 3660000); // a minute after the reset
  assert.equal(goOnAt({ sessionId: "c1", stopped }), NOW + 3660000); // a recent chat
  assert.equal(goOnAt({ ...row, entrypoint: "claude-vscode" }), 0); // its tab can't be ended
  assert.equal(goOnAt({ ...row, sessionId: "c0" }), 0); // (nor what it was resumed in)
  assert.equal(goOnAt({ ...row, sessionId: "c0", cleared: true }), NOW + 3660000); // a background chat after a /clear: itself
  assert.equal(goOnAt({ ...row, state: "working" }), 0); // at work again
  assert.equal(goOnAt({ ...row, stopped: { ...stopped, over: true } }), 0); // it can go on now
  assert.equal(goOnAt({ ...row, stopped: { ...stopped, resetsAt: null } }), 0); // when isn't known
  const t: QueuedTask = {
    id: "q", host: "lab", profile: ".claude", account: "", folder: "/srv", folderShort: "/srv", prompt: "", plan: null,
    planProfile: null, planTitle: "", startAt: NOW, createdAt: NOW, error: "", due: false, chat: "c1", name: "Fix it",
  };
  assert.equal(queuedWhat(t), "Go on with “Fix it”");
  // named as the chat is called now: its row's name, else as queued
  const g = demoState(NOW).status!.groups[0];
  const renamed = { ...g.sessions[0], chatId: "c1", sessionId: "c1-own", name: "Port the importer" };
  assert.equal(queuedWhat(t, { groups: [{ ...g, sessions: [renamed] }] }), "Go on with “Port the importer”");
  assert.equal(queuedWhat(t, { groups: [{ ...g, sessions: [] }] }), "Go on with “Fix it”");
  assert.equal(queuedChat({ queue: [t] } as never, "c1", "lab"), t);
  assert.equal(queuedChat({ queue: [t] } as never, "c1"), null); // (that's the host's chat)
  assert.equal(queuedChat({ queue: [{ ...t, chat: null }] } as never, "c1", "lab"), null);
});

test("an account's memories are found by their key", () => {
  const s = demoState(NOW);
  const g = s.status!.groups[0];
  assert.equal(findMemory(s.status, s.hosts, undefined, g.id, "demo-mem-1")?.memory.name, "test-command");
  assert.equal(findMemory(s.status, s.hosts, undefined, g.id, "nope"), null);
  assert.equal(findMemory(s.status, s.hosts, 42, g.id, "demo-mem-1"), null);
});

test("feedback goes with the plan files of Claude's config folders", () => {
  const file = "/home/alice/.claude-work/plans/calm-red-owl.md";
  assert.deepEqual(planPath(file, []), { slug: "calm-red-owl", file });
  assert.equal(planPath("/home/alice/.claude/plans/calm-red-owl.md", [])?.slug, "calm-red-owl");
  assert.equal(planPath("/home/alice/notes/plans/calm-red-owl.md", []), null); // not Claude's
  assert.equal(planPath("/srv/claude/plans/a.md", ["/srv/claude"])?.slug, "a"); // a config folder of the settings
  assert.equal(planPath("/home/alice/.claude-work/plans/notes.txt", []), null);
  // a project's own .claude/plans, also before the view lists it (as the editor's button shows on it)
  assert.equal(planPath("/home/alice/app/.claude/plans/fix-parser.md", [])?.slug, "fix-parser");
  // a plan in a project's own plans folder the view lists (plansDirectory names any folder)
  const listed = new Set(["/home/alice/app/docs/design/calm-red-owl.md"]);
  assert.deepEqual(planPath("/home/alice/app/docs/design/calm-red-owl.md", [], listed), { slug: "calm-red-owl", file: "/home/alice/app/docs/design/calm-red-owl.md" });
  assert.equal(planPath("/home/alice/app/docs/design/other.md", [], listed), null);
});

test("a task can start later, at a day and time you pick", () => {
  const noon = new Date(2026, 9, 21, 12, 0); // a Wednesday
  assert.deepEqual(laterDays(noon).slice(0, 2), ["Today", "Tomorrow"]);
  assert.equal(laterDays(noon).length, 7);
  assert.equal(laterAt(0, "14:30", noon), new Date(2026, 9, 21, 14, 30).getTime());
  assert.equal(laterAt(0, "1430", noon), new Date(2026, 9, 21, 14, 30).getTime());
  assert.equal(laterAt(1, "9", noon), new Date(2026, 9, 22, 9, 0).getTime());
  assert.equal(laterAt(1, "930", noon), new Date(2026, 9, 22, 9, 30).getTime());
  assert.equal(laterAt(0, "9:30", noon), 0); // passed
  assert.equal(laterAt(0, "25:00", noon), 0);
  assert.equal(laterAt(0, "soon", noon), 0);
  // (the 12-hour clock's times too, whatever the Clock setting says)
  assert.equal(laterAt(0, "2:30 PM", noon), new Date(2026, 9, 21, 14, 30).getTime());
  assert.equal(laterAt(1, "9am", noon), new Date(2026, 9, 22, 9, 0).getTime());
  assert.equal(laterAt(1, "12:15 a.m.", noon), new Date(2026, 9, 22, 0, 15).getTime());
  assert.equal(laterAt(0, "13 PM", noon), 0);
  assert.match(startText(new Date(2026, 9, 21, 14, 30).getTime(), noon.getTime()), /^\d\d:\d\d|^\d{1,2}:\d\d/);
  assert.match(startText(new Date(2026, 9, 22, 9, 0).getTime(), noon.getTime()), /^tomorrow /);
  assert.ok(!startText(new Date(2026, 9, 24, 9, 0).getTime(), noon.getTime()).startsWith("tomorrow"));
});

test("an account's queued tasks: on its machine, by its profiles", () => {
  const task = (id: string, host: string, profile: string): QueuedTask => ({
    id, host, profile, account: "", folder: "/srv", folderShort: "/srv", prompt: "go", plan: null, planProfile: null,
    planTitle: "", startAt: NOW, createdAt: NOW, error: "", due: false,
  });
  const status = { queue: [task("a", "", ".claude"), task("b", "lab", ".claude"), task("c", "", ".claude-work")] };
  assert.deepEqual(queuedFor(status, { profileKeys: [".claude"] }).map((t) => t.id), ["a"]);
  assert.deepEqual(queuedFor(status, { host: "lab", profileKeys: [".claude"] }).map((t) => t.id), ["b"]);
  assert.deepEqual(queuedFor(null, { profileKeys: [".claude"] }), []);
});

test("the queue lists only what no row shows", () => {
  const stopped = { kind: "limit" as const, window: "five_hour", text: "", at: NOW, resetsAt: NOW + 3600000, over: false };
  const row = { ...demoState(NOW).status!.groups[0].sessions[0], sessionId: "c1", chatId: "c1", pid: 42, state: "idle" as const, entrypoint: "cli", stopped };
  const task = (id: string, more: Partial<QueuedTask>): QueuedTask => ({
    id, host: "", profile: ".claude", account: "", folder: "/srv", folderShort: "/srv", prompt: "", plan: null, planProfile: null,
    planTitle: "", startAt: NOW, createdAt: NOW, error: "", due: false, ...more,
  });
  const goOn = task("g", { chat: "c1", name: "Fix it" });
  const fresh = task("n", { prompt: "a new chat" });
  const status = { queue: [goOn, fresh] };
  const g = { host: undefined, sessions: [row] };
  // its row says Goes on at …: not again in the queue; a new chat's task has no row
  assert.equal(onItsRow(goOn, g, status), true);
  assert.equal(onItsRow(fresh, g, status), false);
  // its chat isn't a row (closed, hidden, another host's): the queue says it
  assert.equal(onItsRow(goOn, { sessions: [] }, status), false);
  assert.equal(onItsRow(goOn, { host: "lab", sessions: [row] }, status), false);
  // a row that shows no go-on (at work again), a go-on that failed, a reply for when the turn ends
  assert.equal(onItsRow(goOn, { sessions: [{ ...row, stopped: null, state: "working" as const }] }, status), false);
  assert.equal(onItsRow({ ...goOn, error: "That chat isn't there anymore" }, g, { queue: [{ ...goOn, error: "x" }] }), false);
  const reply = task("r", { chat: "c1", afterTurn: true, prompt: "and the tests" });
  assert.equal(onItsRow(reply, g, { queue: [reply] }), false);
  // (a reply isn't the chat's go-on: the row's tag stays the go-on's)
  assert.equal(queuedChat({ queue: [reply, goOn] } as never, "c1")?.id, "g");
  assert.equal(queuedChat({ queue: [reply] } as never, "c1"), null);
});

test("two chats changing the same files: a notice once per pair", () => {
  const base = demoState(NOW).status!.groups[0];
  const row = (key: string, name: string, other: string): Session => ({
    ...base.sessions[0], key, name, chatId: key, sessionId: key,
    overlaps: [{ key: other, name: other.toUpperCase(), sessionId: other, profileDir: ".claude", count: 1, files: ["src/x.py"] }],
  });
  const groups = (overlap: boolean): Group[] => [{ ...base, sessions: overlap ? [row("a", "A", "b"), row("b", "B", "a")] : [] }];
  const t = new TransitionTracker();
  assert.deepEqual(t.overlaps("", groups(false), undefined, OPTS).notices, []);
  const r = t.overlaps("", groups(true), undefined, OPTS);
  assert.equal(r.notices.length, 1);
  assert.equal(r.notices[0].title, "Two chats change the same files");
  assert.equal(r.notices[0].body, "A and B: src/x.py");
  assert.equal(r.notices[0].kind, "overlap"); // (its own kind: no prompt's buttons)
  assert.deepEqual(t.overlaps("", groups(true), undefined, OPTS).notices, []);
  assert.equal(overlapText(groups(true)[0].sessions[0].overlaps!), "Also changed by “B”: src/x.py");
  // a chat listed twice (open on two accounts) is one chat: still one notice
  const twice = new TransitionTracker();
  const both = (on: boolean): Group[] => [{ ...base, sessions: on ? [row("a", "A", "b"), { ...row("a2", "A", "b"), chatId: "a" }, row("b", "B", "a")] : [] }];
  twice.overlaps("", both(false), undefined, OPTS);
  assert.equal(twice.overlaps("", both(true), undefined, OPTS).notices.length, 1);
});

test("the widgets' Markdown link opens only their runs and Claude's plans", () => {
  const link = (file: string) => ({ path: "/markdown", query: new URLSearchParams({ path: file }).toString() });
  const home = "/home/me";
  // (a run must be there: its real path is checked, links included)
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "runs-"));
  fs.writeFileSync(path.join(root, "run (ab12).md"), "# Run\n");
  assert.equal(markdownLinkFile(link(`${root}/run (ab12).md`), home, [], root), `${root}/run (ab12).md`);
  assert.equal(markdownLinkFile(link(`${root}/gone.md`), home, [], root), null);
  fs.rmSync(root, { recursive: true });
  assert.equal(markdownLinkFile(link("/home/me/.claude-work/plans/calm-red-owl.md"), home, [], root), "/home/me/.claude-work/plans/calm-red-owl.md");
  assert.equal(markdownLinkFile(link("/home/me/.claude/plans/x.md"), home, [], root), "/home/me/.claude/plans/x.md");
  assert.equal(markdownLinkFile(link("/srv/cfg/plans/x.md"), home, ["/srv/cfg"], root), "/srv/cfg/plans/x.md");
  for (const bad of ["/home/me/notes/x.md", "/home/me/.claude-work/plans/x.txt", "/home/me/.claude-work/plans/../secrets.md",
                     "relative/plans/x.md", "/etc/plans/x.md", "/home/me/.claude-work/x/plans/y.md"])
    assert.equal(markdownLinkFile(link(bad), home, [], root), null, bad);
  assert.equal(markdownLinkFile({ path: "/changes", query: "" }, home, [], root), null);
});

// A reply queued for when a chat's turn ends: the cases in tests/after_turn_cases.json, which
// tests/test_pane.py runs through Plasma's own afterTurnWaits and startDueTasks (main.qml)
test("a reply after a chat's turn waits by the same rule as Plasma's", () => {
  const file = path.resolve(__dirname, "..", "..", "..", "tests", "after_turn_cases.json");
  const { cases } = JSON.parse(fs.readFileSync(file, "utf8")) as {
    cases: { what: string; row: Pick<Session, "state" | "turnOver" | "reply"> | null; waits: boolean }[];
  };
  assert.ok(cases.length >= 10);
  for (const c of cases) assert.equal(afterTurnWaits(c.row), c.waits, c.what);
  // Talpy Chat's Compact (the context tag's menu) says it waits by the same rule (Plasma's ChatPane.qml turnWaits too)
  for (const c of cases)
    assert.equal(turnWaits(c.row ? { state: c.row.state, turnOver: c.row.turnOver, route: c.row.reply ?? "background" } : null), c.waits, c.what);
});

// "Tries again at 14:31" only while that's to come: the "retry" cases there, which Plasma's
// queuedRetryAt (main.qml) is run through too
test("a refused reply says when it's tried again only while that's to come", () => {
  const file = path.resolve(__dirname, "..", "..", "..", "tests", "after_turn_cases.json");
  const { retry } = JSON.parse(fs.readFileSync(file, "utf8")) as {
    retry: { what: string; refused: string; error: string; inMs: number; shows: boolean }[];
  };
  assert.ok(retry.length >= 4);
  for (const c of retry) {
    const at = queuedRetryAt({ refused: c.refused, error: c.error, startAt: NOW + c.inMs }, NOW);
    assert.equal(at > 0, c.shows, c.what);
  }
});

// What jump.py --start-queued says of a reply it put back reaches the dashboard through Backend.action
// (which builds its answer from the fields it knows): a stand-in jump.py answers as the real one does
test("a reply put back says so through the backend: its turn ran, or its chat's service refused it, or it may have gone", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "td-backend-"));
  try {
    fs.mkdirSync(path.join(root, "vendor", "code"), { recursive: true });
    fs.writeFileSync(path.join(root, "vendor", "code", "jump.py"),
      "import json, sys\n" +
      "said = {'q1': {'turnRuns': True}, 'q2': {'refused': 'its service said no'}, 'q3': {'ok': False, 'maybe': True}}.get(sys.argv[2], {})\n" +
      "print(json.dumps(dict({'ok': True, 'message': ''}, **said)))\n");
    const backend = new Backend(path.join(root, "vendor", "code"), () => "python3");
    const ran = await backend.action("jump.py", ["--start-queued", "q1"]);
    assert.equal(ran.turnRuns, true);
    const refused = await backend.action("jump.py", ["--start-queued", "q2"]);
    assert.equal(refused.refused, "its service said no");
    assert.deepEqual([refused.turnRuns, refused.maybe], [undefined, undefined]);
    assert.equal((await backend.action("jump.py", ["--start-queued", "q3"])).maybe, true);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
