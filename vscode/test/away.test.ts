import assert from "node:assert/strict";
import { test } from "node:test";
import { host } from "./useHost";
import { AwayTracker } from "../../core/src/away";
import { demoState } from "../../core/src/shared/demo";
import type { Group, Session } from "../../core/src/shared/types";
import { TransitionTracker } from "../../core/src/transitions";

const NOW = 1_800_000_000_000;
const MIN = 60000;
const OPTS = { notifyWaiting: true, notifyDone: true, notifyDoneMinSeconds: 30 };

function groups(sessions: Partial<Session>[]): Group[] {
  const g = demoState(NOW).status!.groups[0];
  // each its own chat (its own id), not one chat's rows
  return [{ ...g, sessions: sessions.map((p, i) => ({ ...g.sessions[0], key: `c${i}`, sessionId: `c${i}`, chatId: `c${i}`, ...p }) as Session) }];
}

test("coming back after a while sums up what happened", () => {
  const tracker = new TransitionTracker();
  const away = new AwayTracker();
  tracker.track("", groups([{ name: "parser", state: "working" }, { name: "deploy", state: "working" }, { name: "train", state: "working" }]), NOW, undefined, OPTS);
  away.leave(NOW);
  const later = NOW + 30 * MIN;
  const now = groups([
    { name: "parser", state: "idle", since: later },
    { name: "deploy", state: "waiting", since: NOW + 8 * MIN },
    { name: "train", state: "done", reason: "failed", since: later },
  ]);
  away.note(tracker.track("", now, later, undefined, OPTS), [{ kind: "reset", text: "5h limit reset!", key: "" }], later);
  const d = away.back(NOW + 72 * MIN, NOW, now, 5 * MIN)!;
  assert.equal(d.title, "While you were away (1h 12m)");
  assert.deepEqual(d.lines, ["Needs you: deploy (waiting 1h 4m)", "Finished: parser", "Failed: train", "5h limit reset"]);
  assert.equal(d.message, "While you were away (1h 12m): Needs you: deploy (waiting 1h 4m) · Finished: parser · Failed: train · 5h limit reset");
  assert.equal(d.first!.session.name, "deploy");
});

test("no digest for a short absence, for nothing new, or for time spent in another window", () => {
  const away = new AwayTracker();
  const quiet = groups([{ name: "parser", state: "idle" }]);
  away.leave(NOW);
  assert.equal(away.back(NOW + 2 * MIN, NOW, quiet, 5 * MIN), null, "short");
  away.leave(NOW);
  assert.equal(away.back(NOW + 60 * MIN, NOW, quiet, 5 * MIN), null, "nothing happened");
  const finished = { finished: [{ id: "c0", session: quiet[0].sessions[0], took: MIN, at: NOW + 10 * MIN, stop: "" as const }] };
  away.leave(NOW);
  away.note(finished, [], NOW + 10 * MIN);
  assert.equal(away.back(NOW + 60 * MIN, NOW + 59 * MIN, quiet, 5 * MIN), null, "another VS Code window was in use until a minute ago");
  away.leave(NOW);
  away.note(finished, [], NOW + 10 * MIN);
  assert.deepEqual(away.back(NOW + 60 * MIN, NOW + 5 * MIN, quiet, 5 * MIN)!.lines, ["Finished: parser"]);
  assert.equal(away.since, null);
});

test("chats a usage limit or the login stopped are said so, also when the limit showed a poll or two late", () => {
  const limit = { kind: "limit" as const, window: "five_hour", text: "You've hit your session limit · resets 4am (UTC)", at: NOW };
  const login = { ...limit, kind: "login" as const, window: null, text: "Login expired" };
  const tracker = new TransitionTracker();
  const away = new AwayTracker();
  tracker.track("", groups([{ name: "parser", state: "working" }, { name: "deploy", state: "working" }, { name: "train", state: "working" }]), NOW, undefined, OPTS);
  away.leave(NOW);
  const later = NOW + 30 * MIN;
  const at = (deployStopped: boolean) => groups([
    { name: "parser", state: "idle", since: later, stopped: limit },
    { name: "deploy", state: "idle", since: later, stopped: deployStopped ? limit : null },
    { name: "train", state: "idle", since: later, stopped: login },
  ]);
  away.note(tracker.track("", at(false), later, undefined, OPTS), [], later);
  away.note(tracker.track("", at(false), later + 1000, undefined, OPTS), [], later + 1000); // (a second poll right after: not yet)
  away.note(tracker.track("", at(true), later + 2000, undefined, OPTS), [], later + 2000); // deploy's limit shows two polls later
  assert.deepEqual(away.back(NOW + 72 * MIN, NOW, at(true), 5 * MIN)!.lines, ["Hit the usage limit: parser, deploy", "Login expired: train"]);
});

test("chats the network or a too old Claude Code stopped are said so", () => {
  const away = new AwayTracker();
  away.leave(NOW);
  const g = groups([{ state: "idle" }]);
  const ended = (name: string, i: number, stop: "network" | "update") => ({ id: `c${i}`, session: { ...g[0].sessions[0], name }, took: MIN, at: NOW + MIN, stop });
  away.note({ finished: [ended("parser", 0, "network"), ended("deploy", 1, "update")] }, [], NOW);
  assert.deepEqual(away.back(NOW + 10 * MIN, 0, g, 5 * MIN)!.lines, ["Network blocked: parser", "Needs a Claude update: deploy"]);
});

// Another agent's chat that finished is told at once, never held (core/src/notify.ts): no digest lists it again
test("another agent's finished chat isn't in the digest: it was told at once", () => {
  const away = new AwayTracker();
  away.leave(NOW);
  const g = groups([{ state: "idle" }]);
  const ended = (name: string, i: number, entrypoint?: string) => ({ id: `c${i}`, session: { ...g[0].sessions[0], name, ...(entrypoint ? { entrypoint } : {}) },
                                                                    took: MIN, at: NOW + MIN, stop: "" as const });
  away.note({ finished: [ended("parser", 0), ended("fix it", 1, "acp")] }, [], NOW);
  assert.deepEqual(away.back(NOW + 10 * MIN, 0, g, 5 * MIN)!.lines, ["Finished: parser"]);
});

test("long lists are cut short", () => {
  const away = new AwayTracker();
  away.leave(NOW);
  const g = groups([{ state: "idle" }]);
  away.note({ finished: ["a", "b", "c", "d", "e"].map((name, i) => ({ id: `c${i}`, session: { ...g[0].sessions[0], name }, took: MIN, at: NOW + MIN, stop: "" as const })) }, [], NOW);
  assert.deepEqual(away.back(NOW + 10 * MIN, 0, g, 5 * MIN)!.lines, ["Finished: a, b, c, d +1"]);
});

test("while you're away, finished chats wait for the digest; chats that need you still notify", async (t) => {
  const fs = await import("node:fs");
  const os = await import("node:os");
  const path = await import("node:path");
  const vscode = (await import("vscode")) as unknown as typeof import("./vscode-stub");
  const cache = fs.mkdtempSync(path.join(os.tmpdir(), "talpy-den-away-")); // (the lead's file: gone after the test)
  process.env.XDG_CACHE_HOME = cache;
  t.after(() => fs.rmSync(cache, { recursive: true, force: true }));
  const { Notifier } = await import("../../core/src/notify");
  const sounds: string[] = [];
  const backend = { sound: (s: string) => sounds.push(s) } as never;
  const notifier = new Notifier(host, backend, () => undefined);
  const g = groups([{ name: "parser", state: "idle" }, { name: "deploy", state: "waiting" }]);
  const notice = (kind: "done" | "waiting" | "stopped", s: Session) => ({ key: s.key, kind, title: `${s.name} ${kind}`, body: "", session: s });
  const changes = {
    notices: [notice("done", g[0].sessions[0]), notice("waiting", g[0].sessions[1]), notice("stopped", g[0].sessions[0])],
    petEvents: [], sound: "waiting" as const, finished: [],
  };
  vscode.recorded.messages.length = 0;
  notifier.handle({ ...changes, sound: "done" }, { holdDone: true });
  assert.deepEqual(vscode.recorded.messages, ["deploy waiting — "]);
  notifier.handle(changes, {});
  assert.deepEqual(vscode.recorded.messages, ["deploy waiting — ", "parser done — ", "deploy waiting — ", "parser stopped — "]);
  notifier.dispose();
});

// Notify me off for a chat: the digest says nothing of it, a turn it finished (track marks it quiet: note leaves it
// out) or its waiting for you (back's quiet), and nothing at all when only quiet chats did anything
test("the away digest leaves a quiet chat out, finished or waiting", () => {
  const quiet = (chat: string) => chat === "c0" || chat === "c1";
  const opts = { ...OPTS, quiet };
  const tracker = new TransitionTracker();
  const away = new AwayTracker();
  tracker.track("", groups([{ name: "parser", state: "working" }, { name: "deploy", state: "working" }, { name: "train", state: "working" }]), NOW, undefined, opts);
  away.leave(NOW);
  const later = NOW + 30 * MIN;
  const now = groups([
    { name: "parser", state: "idle", since: later },
    { name: "deploy", state: "waiting", since: NOW + 8 * MIN },
    { name: "train", state: "done", reason: "failed", since: later },
  ]);
  away.note(tracker.track("", now, later, undefined, opts), [], later);
  const d = away.back(NOW + 72 * MIN, NOW, now, 5 * MIN, quiet)!;
  assert.deepEqual(d.lines, ["Failed: train"]);
  assert.equal(d.first, null, "no chat that waits for you to open: the one that does is quiet");
  // only quiet chats did anything: no digest
  const still = new TransitionTracker();
  still.track("", groups([{ name: "parser", state: "working" }, { name: "deploy", state: "working" }]), NOW, undefined, opts);
  away.leave(NOW);
  const quietOnes = groups([{ name: "parser", state: "idle", since: later }, { name: "deploy", state: "waiting", since: NOW + 8 * MIN }]);
  away.note(still.track("", quietOnes, later, undefined, opts), [], later);
  assert.equal(away.back(NOW + 72 * MIN, NOW, quietOnes, 5 * MIN, quiet), null);
});

test("back passes quiet to the digest", () => {
  const away = new AwayTracker();
  const g = groups([{ name: "deploy", state: "waiting", since: NOW + 8 * MIN }, { name: "review", state: "waiting", since: NOW + 9 * MIN }]);
  away.leave(NOW);
  assert.deepEqual(away.back(NOW + 60 * MIN, NOW, g, 5 * MIN, (chat) => chat === "c0")!.lines, ["Needs you: review (waiting 51m)"]);
  away.leave(NOW);
  assert.deepEqual(away.back(NOW + 60 * MIN, NOW, g, 5 * MIN)!.lines, ["Needs you: deploy (waiting 52m)", "Needs you: review (waiting 51m)"]);
  // (a host's chat by its id and its host: a chat of that id elsewhere is another chat)
  const asked: [string, string | undefined][] = [];
  away.leave(NOW);
  const d = away.back(NOW + 60 * MIN, NOW, g.map((x) => ({ ...x, host: "lab" })), 5 * MIN, (chat, host) => (asked.push([chat, host]), host === "lab" && chat === "c1"))!;
  assert.deepEqual(asked, [["c0", "lab"], ["c1", "lab"]]);
  assert.deepEqual(d.lines, ["Needs you: deploy · lab (waiting 52m)"]);
});
