// GitHub Copilot's plan usage on each machine (agents/acp/copilotLimits.ts): when it's asked for, what its groups show,
// and what the usage lines, its card and its chats' headers say of it
import assert from "node:assert/strict";
import { test } from "node:test";
import { COPILOT, CopilotLimits, IDLE_MS, readAnswer } from "../src/agents/acp/copilotLimits";
import { usageLines } from "../src/shared/machine";
import { agentUsageOf, agentUsageTitle, limitUsed, panelWindow } from "../src/shared/model";
import type { Group, Session } from "../src/shared/types";

const NOW = Date.UTC(2025, 11, 20, 12);
const MIN = 60_000;
const RESET = Date.UTC(2026, 0, 1);
const said = (used = 524.4, login = "octocat", at = NOW) => ({
  ok: true, login, limits: { updatedAt: at, windows: [
    { key: "premium_interactions", label: "AI credits", unit: "AI credits", pct: used / 15, used, total: 1500, resetsAt: RESET, reset: false }] },
});
const group = (state = "idle", host?: string): Group => ({
  id: `${COPILOT}@${host ?? ""}`, agent: COPILOT, agentName: "GitHub Copilot", name: "GitHub Copilot", title: "GitHub Copilot", plan: null, limits: null,
  profiles: [], profileKeys: [], sessions: [{ state } as Session], ...(host ? { host } : {}),
} as unknown as Group);

function limits(o: { minutes?: number; reaches?: (m: string) => boolean; answer?: () => unknown } = {}) {
  const asked: string[] = [];
  let updates = 0;
  const minutes = o.minutes ?? 5;
  const l = new CopilotLimits({
    ask: async (m) => (asked.push(m), (o.answer ?? (() => said()))()), minutes: () => minutes,
    reaches: o.reaches ?? (() => true), disposed: () => false, update: () => void updates++,
  });
  // (its groups made again at now, what it asked for come in)
  const made = async (now: number, state = "idle", host = ""): Promise<Group> => {
    l.put(group(state, host || undefined), host, now);
    await new Promise((r) => setImmediate(r));
    const g = group(state, host || undefined);
    l.put(g, host, now);
    return g;
  };
  return { l, asked, made, updates: () => updates };
}

test("its numbers show once they're in, and who they're of", async () => {
  const t = limits();
  const g = await t.made(NOW);
  assert.equal(g.limits?.windows[0].used, 524.4);
  assert.equal(g.limitsLogin, "octocat");
  assert.equal(t.updates(), 1);
  assert.deepEqual(t.asked, [""]);
});

test("asked again by the setting while a chat works, once an hour otherwise, and soon after a turn ends", async () => {
  const t = limits();
  await t.made(NOW, "working");
  await t.made(NOW + 4 * MIN, "working");
  assert.equal(t.asked.length, 1);
  await t.made(NOW + 5 * MIN, "working");
  assert.equal(t.asked.length, 2);
  await t.made(NOW + 5.5 * MIN); // (its turn ended: not within a minute of the last)
  assert.equal(t.asked.length, 2);
  await t.made(NOW + 6 * MIN);
  assert.equal(t.asked.length, 3);
  await t.made(NOW + 30 * MIN);
  assert.equal(t.asked.length, 3);
  await t.made(NOW + 6 * MIN + IDLE_MS);
  assert.equal(t.asked.length, 4);
});

test("with the setting off, only Refresh asks", async () => {
  const t = limits({ minutes: 0 });
  await t.made(NOW, "working");
  await t.made(NOW + 5 * IDLE_MS);
  assert.equal(t.asked.length, 0);
  t.l.refresh();
  await t.made(NOW + 5 * IDLE_MS);
  assert.equal(t.asked.length, 1);
});

test("a machine that isn't reached isn't asked, and is once it answers", async () => {
  let up = false;
  const t = limits({ reaches: (m) => !m || up });
  await t.made(NOW, "idle", "lab");
  assert.deepEqual(t.asked, []);
  up = true;
  await t.made(NOW + 1000, "idle", "lab");
  assert.deepEqual(t.asked, ["lab"]);
});

test("one that failed keeps what it said, and is asked later and later", async () => {
  let ok = true;
  const t = limits({ answer: () => (ok ? said() : { ok: false, why: "failed" }) });
  await t.made(NOW, "working");
  ok = false;
  const g = await t.made(NOW + 5 * MIN, "working");
  assert.equal(g.limits?.windows[0].used, 524.4);
  await t.made(NOW + 9 * MIN, "working");
  assert.equal(t.asked.length, 2);
  await t.made(NOW + 10 * MIN, "working"); // (5 minutes after the first that failed)
  assert.equal(t.asked.length, 3);
  await t.made(NOW + 19 * MIN, "working");
  assert.equal(t.asked.length, 3);
  await t.made(NOW + 20 * MIN, "working"); // (10 after the second)
  assert.equal(t.asked.length, 4);
});

test("no gh, or not signed in: nothing shows, asked once an hour", async () => {
  const t = limits({ answer: () => ({ ok: false, why: "signed-out" }) });
  const g = await t.made(NOW, "working");
  assert.equal(g.limits, null);
  assert.equal(t.updates(), 0);
  await t.made(NOW + 59 * MIN);
  assert.equal(t.asked.length, 1);
  await t.made(NOW + 60 * MIN);
  assert.equal(t.asked.length, 2);
});

test("past its reset it reads as reset, till GitHub says the new month's", async () => {
  let ok = true;
  const t = limits({ answer: () => (ok ? said() : null) });
  await t.made(RESET - 2 * MIN);
  ok = false;
  const g = await t.made(RESET + MIN);
  assert.deepEqual([g.limits?.windows[0].reset, g.limits?.windows[0].pct, t.asked.length], [true, 0, 2]);
  assert.equal(limitUsed(g.limits!.windows[0]), "0 of 1,500 AI credits used");
});

test("a host taken off the list is forgotten", async () => {
  const t = limits();
  await t.made(NOW, "idle", "lab");
  t.l.forgetHosts([]);
  const g = group("idle", "lab");
  t.l.put(g, "lab", NOW + 1);
  assert.equal(g.limits, null);
});

test("an answer of another shape says nothing", () => {
  assert.equal(readAnswer(null), null);
  assert.equal(readAnswer({ ok: false, message: "lab isn't answering" }), null);
  assert.deepEqual(readAnswer({ ok: true, login: 5, limits: { updatedAt: NOW, windows: [null, { key: "x" }, { key: "a", label: "A", pct: "9" }] } }),
    { login: "", limits: { updatedAt: NOW, windows: [] } });
});

const read = (g: Group, used: number, login: string, at = NOW): Group => ({ ...g, limits: said(used, login, at).limits, limitsLogin: login });

test("the usage lines: one for each GitHub login, its newest numbers; none for an agent with no limits", () => {
  const all = [read(group(), 300, "octocat"), read(group("idle", "lab"), 600, "octocat", NOW + MIN), read(group("idle", "web"), 900, "hubot"), group("idle", "box")];
  const lines = usageLines(all);
  assert.deepEqual(lines.map((l) => [l.name, l.pct]), [["GitHub Copilot · lab", 40], ["GitHub Copilot · web", 60]]);
  assert.deepEqual(usageLines(all.slice(0, 1)).map((l) => l.name), ["GitHub Copilot"]);
});

test("the status bar's window stays Claude's", () => {
  assert.equal(panelWindow([read(group("working"), 900, "octocat")]), null);
});

test("on its card and in its chats: how much is used, when it resets, whose it is", () => {
  const u = agentUsageOf(read(group(), 524.4, "octocat"))!;
  assert.equal(agentUsageTitle(u, NOW), "524 of 1,500 AI credits used · resets in 11d 12h\nGitHub account octocat · Plan usage updated just now");
  assert.equal(agentUsageOf(group()), undefined);
  assert.equal(limitUsed({ key: "five_hour", label: "5h", pct: 35.4, resetsAt: null, reset: false }), "35% used");
});
