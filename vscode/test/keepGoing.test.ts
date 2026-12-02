// Chats that keep going after each usage limit (the backend looks after them:
// this computer's check asks it to, in the window that notifies), the usage
// cap, the time a limit resets on hover, and the model and effort new chats
// start with.

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { host } from "./useHost";
import { chatOptionsText } from "../../core/src/actions";
import type { Backend } from "../../core/src/agents/claudeCode/backend";
import { settingsOf } from "../../core/src/settings";
import { Dashboard } from "../../core/src/dashboard";
import type { Notifier } from "../../core/src/notify";
import { demoState } from "../../core/src/shared/demo";
import { clockText, findChatRef, findPlan, keptChat, keptTitle, limitReset, resetAtText, toLocalClock, unseenHostItems, unseenQuiet } from "../../core/src/shared/model";
import type { Group, KeptChat, QueuedTask } from "../../core/src/shared/types";
import { VsCodeEditor } from "../src/vscodeEditor";

const NOW = new Date(2026, 9, 24, 10, 0).getTime();

test("an account at the usage cap waits for that window, like one at its limit", () => {
  const g = { limits: { windows: [{ label: "5h", pct: 60, resetsAt: NOW + 3600_000 }] }, sessions: [], cap: null } as unknown as Group;
  assert.equal(limitReset(g, NOW), null);
  const capped = { ...g, cap: { pct: 50, label: "5h", key: "five_hour", resetsAt: NOW + 3600_000 } };
  assert.deepEqual(limitReset(capped, NOW), { at: NOW + 3600_000, label: "5h" });
});

test("hovering over “resets in …” says when, with the day when that isn't today", () => {
  // (in the locale's own clock: 14:20, or 02:20 PM)
  const at = new Date(2026, 9, 24, 14, 20).getTime();
  const tomorrow = new Date(2026, 9, 25, 14, 20).getTime();
  const later = new Date(2026, 9, 27, 14, 20).getTime();
  assert.equal(resetAtText(at, NOW), `Resets at ${clockText(at)}`);
  assert.equal(resetAtText(tomorrow, NOW), `Resets tomorrow at ${clockText(tomorrow)}`);
  assert.match(resetAtText(later, NOW), new RegExp(`^Resets on .+ at ${clockText(later)}$`));
});

test("the chats that keep going: found by their id, and what their tag says", () => {
  const k: KeptChat = { chat: "c1", profile: ".claude-work", name: "Fix it", since: NOW, wentOnAt: null, tries: 0, note: "", error: "" };
  assert.equal(keptChat({ keep: [k] }, "c1"), k);
  assert.equal(keptChat({ keep: [k] }, "c2"), null);
  assert.equal(keptChat({}, "c1"), null, "an older backend lists none");
  assert.match(keptTitle(k), /goes on by itself in the background a minute after the limit resets/);
  // (after every limit until you switch it off: a turn that ends by itself doesn't end it, 2026-11-22)
  assert.match(keptTitle(k), /^Keeps going after every usage limit, until you switch it off/);
  assert.doesNotMatch(keptTitle(k), /until a turn of it ends by itself|until it's done/);
  assert.match(keptTitle({ ...k, error: "Gave up after 5 tries: it didn't go on" }), /Gave up after 5 tries/);
  assert.match(keptTitle({ ...k, note: "Its account's login has expired" }), /login has expired/);
});

test("an SSH host's and a container's chats keep going too, each found under its own host", () => {
  // (2026-11-02: kept here, with their host; this computer's status lists them all)
  const here: KeptChat = { chat: "c1", profile: ".claude-work", name: "Fix it", since: NOW, wentOnAt: null, tries: 0, note: "", error: "" };
  const lab: KeptChat = { ...here, profile: ".claude", host: "lab" };
  const web: KeptChat = { ...here, profile: ".claude", host: "docker:web@lab" };
  const status = { keep: [here, lab, web] };
  assert.equal(keptChat(status, "c1"), here);
  assert.equal(keptChat(status, "c1", ""), here);
  assert.equal(keptChat(status, "c1", "lab"), lab);
  assert.equal(keptChat(status, "c1", "docker:web@lab"), web);
  assert.equal(keptChat({ keep: [here] }, "c1", "lab"), null, "this computer's isn't the host's");
  assert.deepEqual(keptChat({ keep: [{ ...here, host: "" }] }, "c1"), { ...here, host: "" });
  // the buttons and the extension don't leave a host's chat out any more
  const src = (f: string) => readFileSync(path.join(path.resolve(__dirname, "..", ".."), f), "utf8");
  const row = src("webview/components/SessionRow.tsx");
  assert.match(row, /const kept = keptChat\(view\.status, s\.chatId \|\| s\.sessionId, host\);/);
  assert.match(row, /\{goOn && !goingOn && !kept \? \(/);
  assert.doesNotMatch(row, /!host && !kept|kept && !host|host \? null : keptChat/);
  // (its switch, on while it keeps going: its menu's, shared/chatMenu.ts)
  const menu = src("../core/src/shared/chatMenu.ts");
  assert.match(menu, /const kept = keptChat\(view\.status, id, host\);/);
  assert.match(menu, /keep: kept \? "on" : atLimit \|\| \(s\.state === "working" && s\.entrypoint !== "claude-vscode"\) \? "off" : "none",/);
  assert.doesNotMatch(menu, /!host && !kept|kept && !host|host \? null : keptChat/);
  const recent = src("webview/components/RecentLine.tsx");
  assert.match(recent, /const kept = keptChat\(view\.status, c\.sessionId, group\.host\);/);
  assert.match(recent, /const canKeep = !kept && !goingOn && goOn > 0;/);
  assert.match(src("webview/components/QueuedTasks.tsx"), /keptChat\(view\.status, t\.chat, t\.host\)/);
  const actions = src("../core/src/actions.ts");
  assert.match(actions, /\.\.\.\(keep \? \["--keep"\] : \[\]\)/);
  assert.match(actions, /"--keep-off", id, \.\.\.host,/);
  assert.match(actions, /\["--end", chat\.host, .*\.\.\.off\]/);
  assert.match(src("../core/src/dashboardPages.ts"), /if \(chat\) void this\.actions\.keepGoing\(chat, m\.on === true\);/);
  assert.match(src("../core/src/dashboard.ts"), /kept: \(chat: string\) => !!keptChat\(this\.status, chat, host\)/);
});

test("chats that keep going and tasks queued on hosts that aren't shown are listed where the hosts go", () => {
  // (2026-11-02, the user: unpicked, it goes on all the same: so I don't forget it)
  const base: KeptChat = { chat: "c1", profile: ".claude", name: "Train", since: NOW, wentOnAt: null, tries: 0, note: "", error: "" };
  const here = base;
  const lab = { ...base, chat: "c2", host: "lab" };
  const shownOne = { ...base, chat: "c3", host: "build" };
  const task = (id: string, host: string, chat: string | null, extra = {}) =>
    ({ id, host, chat, name: chat ? "Fix" : "", profile: ".claude", startAt: NOW, error: "", prompt: chat ? "" : "do it", ...extra }) as unknown as QueuedTask;
  const labGoOn = task("t1", "lab", "c2");
  const webGoOn = task("t2", "docker:web@lab", "c4", { error: "Can't reach lab. It starts once web on lab answers again" });
  const written = task("t3", "lab", null);
  const status = { keep: [here, lab, shownOne], queue: [task("t0", "", "c1"), labGoOn, webGoOn, written, task("t4", "build", "c3")] };
  const items = unseenHostItems(status, ["build"]);
  assert.deepEqual(items.map((i) => [i.host, i.kept?.chat ?? null, i.task?.id ?? null]),
    [["lab", "c2", "t1"], ["docker:web@lab", null, "t2"], ["lab", null, "t3"]]);
  assert.equal(items[0].name, "Train");
  assert.deepEqual(unseenHostItems(status, ["build", "lab", "docker:web@lab"]), [], "all shown: nothing to say");
  assert.deepEqual(unseenHostItems({}, []), [], "an older backend lists none");
  // where the hosts go, with Show and Stop / Cancel (a task you wrote: Show only); the view takes both
  const app = readFileSync(path.join(path.resolve(__dirname, "..", ".."), "webview/components/App.tsx"), "utf8");
  assert.match(app, /<UnseenLines shown=\{state\.hosts\.map\(\(h\) => h\.name\)\} \/>/);
  const lines = readFileSync(path.join(path.resolve(__dirname, "..", ".."), "webview/components/UnseenLines.tsx"), "utf8");
  assert.match(lines, /post\(\{ type: "showHost", host \}\)/);
  assert.match(lines, /t \? post\(\{ type: "unqueue", id: t\.id \}\) : kept && post\(\{ type: "keepOff", chatId: kept\.chat, host \}\)/);
  assert.match(lines, /\{!wrote \? \(/);
  const view = readFileSync(path.join(path.resolve(__dirname, "..", ".."), "..", "core", "src", "dashboardPages.ts"), "utf8");
  assert.match(view, /case "showHost":/);
  assert.match(view, /keptChat\(this\.dash\.state\(\)\.status, m\.chatId, m\.host\)/);
});

test("new chats start with the model, effort and permission mode picked: Opus, extra high and Claude's own mode to begin with", async () => {
  const { overrides } = await import("./vscode-stub");
  try {
    assert.deepEqual(settingsOf(host).chatOptionArgs(), ["--model", "opus", "--effort", "xhigh"]);
    overrides.set("newChatModel", "sonnet");
    overrides.set("newChatEffort", "");
    assert.deepEqual(settingsOf(host).chatOptionArgs(), ["--model", "sonnet"], "Claude's own default effort");
    overrides.set("newChatMode", "plan");
    assert.deepEqual(settingsOf(host).chatOptionArgs(), ["--model", "sonnet", "--permission-mode", "plan"]);
    assert.equal(chatOptionsText("sonnet", ""), "Sonnet · Claude's default effort · Claude's default mode");
    assert.equal(chatOptionsText("opus", "xhigh", "auto"), "Opus · Extra high effort · Auto mode");
    assert.equal(chatOptionsText("opus", "ultracode", "auto"), "Opus · Ultracode · Auto mode", "Ultracode is an effort of its own");
  } finally {
    overrides.clear();
  }
});

test("a starred chat or plan under Starred is one the extension knows, and an SSH host's is on this computer's clock", () => {
  const status = demoState(NOW).status!;
  const g = status.groups[0];
  const recent = g.recent[0];
  const plan = g.plans![0];
  g.starred = [{ ...recent, key: "old|starred", sessionId: "old", lastActive: NOW - 86400_000, starred: true }];
  g.starredPlans = [{ ...plan, key: "old-plan|starred", slug: "old-plan", updatedAt: NOW - 86400_000, starred: true }];
  assert.equal(findChatRef(status, [], undefined, "old|starred")?.sessionId, "old");
  assert.equal(findPlan(status, [], undefined, g.id, "old-plan|starred")?.plan.slug, "old-plan");
  assert.equal(findChatRef(status, [], undefined, "nope|starred"), null);
  const shifted = toLocalClock(status, 60_000);
  assert.equal(shifted.groups[0].starred![0].lastActive, NOW - 86400_000 + 60_000);
  assert.equal(shifted.groups[0].starredPlans![0].updatedAt, NOW - 86400_000 + 60_000);
});

test("this computer's check has the usage cap, and the window that notifies looks after the chats that keep going", async () => {
  const { overrides } = await import("./vscode-stub");
  const calls: string[][] = [];
  const backend = { status: async (args: string[]) => (calls.push(args), { status: demoState(NOW).status! }) } as unknown as Backend;
  let leader = true;
  const notifier = { handle() {}, isLeader: () => leader } as unknown as Notifier;
  const stub = await import("./vscode-stub");
  stub.env.sessionId = "3f9c2b1e-window"; // (VS Code gives every window one: env.sessionId)
  const dash = new Dashboard(host, new VsCodeEditor(host), backend, notifier);
  try {
    await dash.refresh();
    assert.ok(calls[0].includes("--keep-going"));
    // (which window looks, so Plasma's copy and this one don't both: look_after_kept; by its session, as the core
    // names it too, never the process, keeperName)
    assert.deepEqual(calls[0].slice(calls[0].indexOf("--keeper"), calls[0].indexOf("--keeper") + 2), ["--keeper", "vscode:3f9c2b1e-window"]);
    assert.ok(!calls[0].includes("--usage-cap"), "no cap: none asked for");
    overrides.set("usageCap", 90);
    leader = false;
    await dash.refresh();
    const args = calls[1];
    assert.deepEqual(args.slice(args.indexOf("--usage-cap"), args.indexOf("--usage-cap") + 2), ["--usage-cap", "90"]);
    assert.ok(!args.includes("--keep-going"), "another window does it");
    // plan usage this old is fetched while a chat works (5 minutes unless set; 0: never)
    const fetchAfter = (a: string[]) => a.slice(a.indexOf("--usage-refresh"), a.indexOf("--usage-refresh") + 2);
    assert.deepEqual(fetchAfter(calls[0]), ["--usage-refresh", "5"]);
    overrides.set("usageRefreshMinutes", 0);
    await dash.refresh();
    assert.deepEqual(fetchAfter(calls[2]), ["--usage-refresh", "0"]);
    overrides.set("usageRefreshMinutes", 600);
    await dash.refresh();
    assert.deepEqual(fetchAfter(calls[3]), ["--usage-refresh", "60"], "(60 at most)");
  } finally {
    overrides.clear();
    stub.env.sessionId = undefined;
    dash.dispose();
  }
});

// (2026-11-22, the review) an SSH host or a container that isn't shown, whose chats that keep going
// are all idle there and with nothing queued for it, is checked every 5 minutes: nothing of it can
// hit a limit meanwhile. As often as a shown one again once something is queued, or one works there
test("an unseen host with only idle chats that keep going is checked at a quieter pace", async () => {
  const kept = (chat: string, h: string) => ({ chat, host: h, profile: ".claude", name: "", since: NOW, wentOnAt: null, tries: 0, note: "", error: "" }) as KeptChat;
  const answer = (state: string) => ({ groups: [{ profileKeys: [".claude"], sessions: [{ sessionId: "c1", chatId: "c1", state }] }] });
  const status = { keep: [kept("c1", "lab"), kept("c9", "build")], queue: [] as QueuedTask[] };
  assert.equal(unseenQuiet(answer("idle") as never, status, "lab"), true);
  assert.equal(unseenQuiet(answer("working") as never, status, "lab"), false);
  assert.equal(unseenQuiet(answer("waiting") as never, status, "lab"), false);
  assert.equal(unseenQuiet(answer("idle") as never, { ...status, queue: [{ id: "t", host: "lab" } as QueuedTask] }, "lab"), false);
  assert.equal(unseenQuiet(answer("working") as never, status, "build"), true, "(another host's chat at work)");
  // the window that notifies: checked once, then not again for 5 minutes, unless something's queued for it
  const calls: string[] = [];
  let state = "idle";
  const backend = { hostStatus: async (h: string) => (calls.push(h), { ok: true, result: answer(state) }) } as unknown as Backend;
  const dash = new Dashboard(host, new VsCodeEditor(host), backend, { handle() {}, isLeader: () => true } as unknown as Notifier);
  const priv = dash as unknown as { status: unknown; checkUnseen(h: string): Promise<void> };
  try {
    priv.status = { ...demoState(NOW).status!, ...status };
    await priv.checkUnseen("lab");
    await priv.checkUnseen("lab");
    assert.equal(calls.length, 1);
    priv.status = { ...demoState(NOW).status!, ...status, queue: [{ id: "t", host: "lab" }] };
    state = "working";
    await priv.checkUnseen("lab");
    priv.status = { ...demoState(NOW).status!, ...status };
    await priv.checkUnseen("lab");
    assert.equal(calls.length, 3, "a chat at work there: at the usual pace");
  } finally {
    dash.dispose();
  }
});
