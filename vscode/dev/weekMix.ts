// The demo's Recap with other coding agents' turns in it, as week.py --agents answers it (the drawing harness's
// ?agent=1 and ?others=1, and the tests): GitHub Copilot here, Gemini CLI on a host. alone: only theirs, as with a
// filter that keeps no Claude account: nothing only Claude tells (amounts, tokens, its plan, commits).

import type { WeekChat, WeekDay, WeekLane, WeekRecap } from "../../core/src/shared/types";

const MIN = 60000;
export const COPILOT = "acp:github-copilot-cli";
export const GEMINI = "acp:gemini";

const chat = (name: string, chatId: string, agent: string, workedMs: number, prompts: number, folder: string, host = ""): WeekChat =>
  ({ name, chatId, agent, host, profileDir: agent, folder, cwd: folder.replace("~", "/home/alice"), workedMs, cost: null, prompts });

export function withOthers(r: WeekRecap, alone = false): WeekRecap {
  const theirs = [
    chat("Fix the login page", "gc-1", COPILOT, 74 * MIN, 9, "~/projects/webapp"),
    chat("Tidy the README", "gc-2", COPILOT, 21 * MIN, 3, "~/projects/webapp"),
    chat("Shard the nightly evaluation", "gm-1", GEMINI, 46 * MIN, 4, "/srv/evaluation", "build-server"),
  ];
  const last = r.days.length - 1;
  const days: WeekDay[] = r.days.map((d, i) => {
    const mine = r.span === "month" || r.span === "all" ? i === 0 : i >= last - 1;
    if (!mine) return alone ? { ...d, you: [], work: [], wait: [], limits: [], youMs: 0, workedMs: 0, busyMs: 0, waitMs: 0, prompts: 0, chats: [], cost: 0, tokenTotal: 0, weekShare: [] } : d;
    const base = alone ? { ...d, limits: [], cost: null, tokenTotal: null, weekShare: [], youMs: 48 * MIN, workedMs: 0, chats: [] } : d;
    return { ...base, others: true, workedMs: base.workedMs + 70 * MIN, prompts: 8, chats: [...theirs, ...base.chats].sort((a, b) => b.workedMs - a.workedMs) };
  });
  const lane = (c: WeekChat, start: number): WeekLane => ({
    key: `${c.host}|${c.agent}|${c.chatId}`, id: c.chatId, host: c.host, name: c.name, profileDir: c.profileDir, agent: c.agent, project: "webapp",
    parts: [[start, start + 30 * MIN, "w"], [start + 30 * MIN, start + 42 * MIN, "y"], [start + 42 * MIN, start + 42 * MIN + c.workedMs - 30 * MIN, "w"]],
    workedMs: c.workedMs, waitedMs: 12 * MIN, claudeMs: c.workedMs, cost: null,
  });
  const at = (r.days[last]?.start ?? 0) + 9.5 * 60 * MIN;
  const evaluation = { name: "evaluation", path: "/srv/evaluation", folder: "/srv/evaluation", host: "build-server", workedMs: 46 * MIN, cost: null, others: true, prompts: 4,
    chats: [theirs[2]], chatCount: 1, commitCount: 0, files: 0, linesAdded: 0, linesRemoved: 0, accounts: [GEMINI], weekShare: [] };
  const webapp = { ...evaluation, name: "webapp", path: "~/projects/webapp", folder: "/home/alice/projects/webapp", host: "", workedMs: 95 * MIN, prompts: 12, chats: theirs.slice(0, 2), chatCount: 2, accounts: [COPILOT] };
  const others = [{ id: GEMINI, name: "Gemini CLI", plan: null, agent: true, hosts: ["build-server"] }, { id: COPILOT, name: "GitHub Copilot", plan: null, agent: true, hosts: [""] }];
  const lanes = r.lanes ? [...(alone ? [] : r.lanes), lane(theirs[0], at), lane(theirs[2], at + 95 * MIN)] : r.lanes;
  const from = r.days[r.span === "month" || r.span === "all" ? 0 : Math.max(0, last - 1)]?.day ?? r.from;
  const all = { ...r, othersIn: true, claudeIn: !alone, othersFrom: from, accounts: [...r.accounts, ...others], days, lanes };
  if (!alone)
    return { ...all, sum: { ...r.sum, workedMs: r.sum.workedMs + 141 * MIN, prompts: r.sum.prompts + 16, chats: r.sum.chats + 3 },
      previous: r.previous && { ...r.previous, youMs: null, workedMs: null, busyMs: null, waitMs: null, prompts: null },
      trend: r.trend.map((w, i) => (w && i < r.trend.length - 1 ? { ...w, youMs: null, workedMs: null, busyMs: null, waitMs: null, prompts: null } : w)),
      projects: [...r.projects.map((p, i) => (i ? p : { ...p, others: true, workedMs: p.workedMs + 95 * MIN, chats: [...p.chats, ...theirs.slice(0, 2)], chatCount: p.chatCount + 2, accounts: [...(p.accounts ?? []), COPILOT] })), evaluation] };
  return { ...all, previous: null, trend: [], projects: [webapp, evaluation], models: [], usageMix: [], tips: [], tooLittle: true, plan: [], planUse: [],
    work: { ...r.work, toolCalls: 0 }, workBefore: null,
    sum: { ...r.sum, youMs: 95 * MIN, workedMs: 141 * MIN, busyMs: 120 * MIN, waitMs: 24 * MIN, prompts: 16, turns: 16, chats: 3, cost: null, tokenTotal: null, limits: 0 } };
}
