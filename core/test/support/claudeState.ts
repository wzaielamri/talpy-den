// A dashboard of Claude's chats alone, for the tests of what its rows, accounts and hosts show: the demo's (shared/demo.ts)
// with its other agents' chats left out and Claude's own in their place. Here one at work (demo-1), one that asks for a
// permission (demo-2) and a background one that's done (demo-3), and a task queued; on build-server, another account's, one
// at work or idle as the phase goes (demo-4) and one a usage limit stopped (demo-5).

import { demoClaudeChats, demoState as demo } from "../../src/shared/demo";
import type { Group, Session, ViewState } from "../../src/shared/types";

const MIN = 60000, HOUR = 60 * MIN;

export function demoState(now: number, phase = 0): ViewState {
  const state = demo(now, phase), status = state.status!;
  const [mine] = status.groups, there = state.hosts[0].result!, [host] = there.groups;
  const named = (s: Session, id: string, name = s.name): Session => ({ ...s, key: id, sessionId: id, chatId: id, name });
  const [asks, done] = demoClaudeChats(now), [works] = demo(now, phase % 3 === 2 ? 5 : 0).status!.groups[0].sessions;
  const personal: Group = { ...mine, limits: { ...mine.limits!, windows: mine.limits!.windows.slice(0, 2) },
    sessions: [named(asks, "demo-2", "Release notes for 2.0"), { ...works, model: "Opus" }, named(done, "demo-3")] };
  personal.plans = personal.plans!.map((p, i) => (i ? p : { ...p, title: "Release 2.0", updatedAt: now - 2 * HOUR, chatId: "demo-2" }));
  const stopped = host.sessions[0], working = phase % 2 === 0;
  const files = (key: string, name: string) => [{ key, name, sessionId: key, profileDir: ".claude", count: 1, files: ["train.py"] }];
  const team: Group = {
    ...host, id: "demo-team", name: "team", plan: "Team", title: "team · Team", profiles: ["team"], limitsHidden: undefined, accountLimits: undefined,
    sessions: [
      { ...named(stopped, "demo-4", "Train the ranking model"), stopped: null, state: working ? "working" : "idle", since: now - (working ? 24 : 2) * MIN, startedAt: now - HOUR, context: 87, contextLeft: 10,
        peek: { activity: working ? "Running python train.py --epochs 20" : "", prompt: "Train the ranking model on the new click data.", reply: "Epoch 7/20.", replyLine: "Epoch 7/20.", at: now - MIN },
        changes: { count: 2, files: ["configs/ranking.yaml", "train.py"] }, overlaps: files("demo-5", stopped.name) },
      { ...stopped, startedAt: now - HOUR, overlaps: files("demo-4", "Train the ranking model"),
        stopped: { ...stopped.stopped!, window: "five_hour", text: "You've hit your session limit · resets 4:10pm", resetsAt: now + 41 * MIN } },
    ],
    limits: { updatedAt: now - 9 * MIN, windows: [
      { key: "five_hour", label: "5h", pct: 92, resetsAt: now + 41 * MIN, reset: false, forecast: { evenPct: 86, rate: 11, atReset: 99.5, fullAt: null, basis: "hour" } },
      { key: "seven_day", label: "7d", pct: 55, resetsAt: now + 5 * 24 * HOUR, reset: false },
    ] },
  };
  state.status = {
    ...status, groups: [personal], counts: { waiting: 1, working: 1, idle: 0, done: 1, limit: 0 },
    marks: [{ chat: "demo-1", color: "blue" }, { chat: "demo-4", host: "build-server", color: "green" }, { chat: "demo-3", notify: false }],
    queue: [{ id: "demo-q1", host: "", profile: ".claude", account: "personal · Max", folder: "/home/alice/projects/webapp", folderShort: "~/projects/webapp", prompt: "Update the dependencies and run the tests",
              plan: null, planProfile: null, planTitle: "", startAt: now + 2 * HOUR + 15 * MIN, createdAt: now - 5 * MIN, error: "", due: false }],
  };
  state.hosts[0].result = { ...there, groups: [team], counts: { waiting: 0, working: working ? 1 : 0, idle: working ? 0 : 1, done: 0, limit: 0 }, overall: working ? "working" : "idle" };
  return state;
}
