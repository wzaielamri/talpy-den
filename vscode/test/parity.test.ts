// Parity: one scenario, run twice, the window's core in this process (TALPY_DEN_CORE=off, as release 1 runs it)
// and Talpy Den's core as a process of its own, connected (the real core under activate.py, as systemd's socket
// starts it). What a user would see is recorded each time, and the two recordings must be the same: a difference
// is a bug of the connected path.
//
// - The scenario: activate, the view's page ready (the view open as the window starts) and its first state; the
//   short chat's pane opens (openPane) and gets its conversation; Find Chat's pick list opens, "Bench" is typed in
//   it, then Escape; New Chat's pick, cancelled; talpyDen.showTokens set false (the state is sent again);
//   Refresh; demo mode on (its message); the pane closed. Not in demo mode before that: clicks there do nothing.
// - Recorded at the end of each step (once what it started has come in: nothing new for a moment): every
//   message each page and pane was sent (one that only repeats the last of its kind, a state or a chat the page
//   shows already, left out: when a check's answer comes among other news is timing), their titles and pages; the
//   status bar's text and tooltip, the badge, the context keys; what the window was asked to show or do:
//   messages, pick lists, dialogs, terminals, commands.
// - What differs by nature is the same in both once normalized: times (a number of milliseconds since 1970, an
//   ISO time), the pages' nonces, and the backend's hashes of the chats' times (rev, stamp). Each leg's home is
//   made anew by tools/bench/fake_chats.py in the same folder, so the chats, their paths and how long ago they
//   were are the same. A chat's tab is shown from the start, as VS Code's is.
// - A recording that came out the same because nothing connected would prove nothing: the connected leg must
//   have connected (its log says so, and the core counts its window: "Window #1 came: 1 open"), the in-process
//   one must not have tried.
// - The test environment is ./realCore.ts's: a made-up home, a claude that fails, gdbus and ssh stubs, in
//   process.env (the window's environment, which the core's helpers run with too). The in-process leg has
//   TALPY_DEN_CORE=off and a runtime folder of its own with no core; the connected one a runtime folder of its own,
//   with activate.py's core in it.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";
import { test, type TestContext } from "node:test";
import { isDeepStrictEqual } from "node:util";
import * as vscode from "vscode";
import { BUILD } from "../../core/src/protocol/version";
import type { HostMessage, RecentChat } from "../../core/src/shared/types";
import { helpersEnded, sleep, until } from "../../core/test/support/modes";
import { repoPath } from "../../core/test/support/repo";
import { activated, environment, newRuntime, skip, startCore } from "./realCore";

const stub = vscode as unknown as typeof import("./vscode-stub");

type Mode = "in-process" | "connected";
const QUIET_MS = 800; // (a step is over once nothing new has come for this long)

// The made-up home, made anew in the test environment's home folder (fake_chats.py: the same chats each time, as
// old as they were the first time); what a leg left in it (the cache, the hooks) goes. (The folder itself stays: the
// backend tells homes apart by their folder, talpy_den.py home_id)
function freshHome(): void {
  for (const name of fs.readdirSync(environment.home)) fs.rmSync(path.join(environment.home, name), { recursive: true, force: true });
  const made = spawnSync("python3", ["-I", repoPath("tools", "bench", "fake_chats.py"), environment.home], { encoding: "utf8" });
  assert.equal(made.status, 0, made.stderr);
}

// ---------------------------------------------------------------- what's recorded

// A view as VS Code hands it to its provider (shown), with what its page was sent, and what its page says
function fakeView() {
  const sent: unknown[] = [];
  let receive: (m: unknown) => void = () => undefined;
  const view = {
    badge: undefined as unknown,
    description: undefined as string | undefined,
    visible: true,
    webview: {
      options: {} as unknown,
      html: "",
      cspSource: "vscode-webview:",
      asWebviewUri: (u: unknown) => u,
      postMessage: async (m: unknown) => (sent.push(m), true),
      onDidReceiveMessage: (l: (m: unknown) => void) => ((receive = l), { dispose() {} }),
    },
    onDidChangeVisibility: () => ({ dispose() {} }),
    onDidDispose: () => ({ dispose() {} }),
    show() {},
  };
  return { view, sent, page: (m: unknown) => receive(m) };
}

// What the window was asked to show or do (the stub's calls of these), in order
const ASKED = new Set(["showInformationMessage", "showWarningMessage", "showErrorMessage", "setStatusBarMessage", "showQuickPick",
  "showOpenDialog", "showInputBox", "withProgress", "executeCommand", "openExternal", "config.update"]);

// Times (a number of milliseconds since 1970, from 2001 on; an ISO time), nonces, and the hashes the backend
// tells a change by, which are of the chats' times too (a row's rev, an answer's or a transcript's stamp: its
// size and time), the same in both legs (what they're of is compared as it is). And a field that's undefined is
// one that isn't there, as VS Code takes it (what crossed the connection as JSON has none)
const HASHES = new Set(["rev", "stamp"]);
function normal(value: unknown, key = ""): unknown {
  if (HASHES.has(key) && typeof value === "string") return `<${key}>`;
  if (typeof value === "number") return value >= 1e12 && value < 1e13 ? "<time>" : value;
  if (typeof value === "string") {
    return value.replace(/\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z/g, "<time>").replace(/nonce-[A-Za-z0-9+/=]+/g, "nonce-<nonce>")
      .replace(/nonce="[A-Za-z0-9+/=]+"/g, 'nonce="<nonce>"');
  }
  if (Array.isArray(value)) return value.map((v) => normal(v));
  if (value && typeof value === "object") {
    return Object.fromEntries(Object.entries(value).filter(([, v]) => v !== undefined && typeof v !== "function").map(([k, v]) => [k, normal(v, k)]));
  }
  return value;
}

// A page's or pane's message of one of these kinds replaces the last of its kind (the page shows the last state,
// chat, visibility, live steps): the same one again changes nothing it shows, so it isn't recorded. (When a
// check's answer comes, before or after a moment's other news, is timing, as it is between two windows of either
// kind)
const SNAPSHOTS = new Set(["state", "chat", "visible", "live"]);

// What's new of what a page or pane was sent (sent, from index from), its repeats left out (last: the last of each
// kind recorded, kept across steps)
function news(sent: unknown[], from: number, last: Map<string, string>): unknown[] {
  return sent.slice(from).map((m) => normal(m)).filter((m) => {
    const kind = (m as { type?: unknown }).type;
    if (typeof kind !== "string" || !SNAPSHOTS.has(kind)) return true;
    const text = JSON.stringify(m);
    if (last.get(kind) === text) return false;
    last.set(kind, text);
    return true;
  });
}

interface Step {
  step: string;
  view: unknown[]; // what the view's page was sent in the step
  panes: { title: string; html: string; sent: unknown[]; visible: boolean; disposed: boolean }[]; // each chat's tab so far
  statusBar: unknown; // its text, tooltip and colours, at the end of the step
  badge: unknown;
  asked: unknown[]; // what the window was asked in the step (setContext: the context keys)
  messages: string[];
  quickPicks: unknown[]; // each pick list that stays open, so far, as it is now
  terminals: unknown[]; // the terminals made in the step
}

// The recorder of a leg: what came since the leg began, a step at a time
function recorder(view: ReturnType<typeof fakeView>) {
  const from = { panels: stub.recorded.panels.length, quickPicks: stub.recorded.quickPicks.length, items: stub.recorded.statusBarItems.length };
  const at = { view: 0, calls: stub.calls.length, messages: stub.recorded.messages.length, panes: new Map<unknown, number>(), terminals: 0 };
  const lastOf = new Map<unknown, Map<string, string>>(); // (each page's and pane's last message of each kind)
  const last = (page: unknown) => lastOf.get(page) ?? lastOf.set(page, new Map()).get(page)!;
  const terminals: unknown[] = [];
  const window = stub.window as unknown as { createTerminal?: unknown; createWebviewPanel: (...args: unknown[]) => { activate(on: boolean): void } };
  window.createTerminal = (options: unknown) => {
    terminals.push(options);
    return { processId: Promise.resolve(undefined), exitStatus: undefined, show() {}, sendText() {}, dispose() {} };
  };
  // (a chat's tab is shown and in front from the start, as VS Code's is; the stub's starts hidden)
  const makePanel = window.createWebviewPanel;
  window.createWebviewPanel = (...args: unknown[]) => {
    const panel = makePanel(...args);
    panel.activate(true);
    return panel;
  };
  const panes = () => stub.recorded.panels.slice(from.panels);
  const quickPicks = () => stub.recorded.quickPicks.slice(from.quickPicks);
  const steps: Step[] = [];
  const statusBar = () => {
    const item = stub.recorded.statusBarItems[from.items] as unknown as Record<string, unknown> | undefined;
    return item && { text: item.text, tooltip: item.tooltip, backgroundColor: item.backgroundColor, color: item.color };
  };
  // (everything that may still change, to see whether anything did)
  const fingerprint = () => JSON.stringify([view.sent.length, panes().map((p) => [p.sent.length, p.disposed]), stub.calls.length,
    stub.recorded.messages.length, quickPicks().map((q) => [q.items, q.visible, q.busy]), statusBar(), view.view.badge, terminals.length]);
  return {
    // Once nothing new has come for QUIET_MS (at most ms)
    async quiet(ms = 20000): Promise<void> {
      const end = Date.now() + ms;
      let last = fingerprint();
      let since = Date.now();
      while (Date.now() < end) {
        await sleep(50);
        const now = fingerprint();
        if (now !== last) {
          last = now;
          since = Date.now();
        } else if (Date.now() - since >= QUIET_MS) return;
      }
      assert.fail("it never went quiet");
    },
    record(step: string): void {
      const asked = stub.calls.slice(at.calls).filter((c) => ASKED.has(c.method));
      at.calls = stub.calls.length;
      steps.push(normal({
        step,
        view: news(view.sent, at.view, last(view)),
        panes: panes().map((p) => {
          const seen = at.panes.get(p) ?? 0;
          at.panes.set(p, p.sent.length);
          const panel = p as unknown as { title: string; webview: { html: string }; visible: boolean };
          return { title: p.disposed ? "(closed)" : panel.title, html: p.disposed ? "" : panel.webview.html, sent: news(p.sent, seen, last(p)),
                   visible: p.disposed ? false : panel.visible, disposed: p.disposed };
        }),
        statusBar: statusBar(),
        badge: view.view.badge,
        asked,
        messages: stub.recorded.messages.slice(at.messages),
        quickPicks: quickPicks().map((q) => ({ title: q.title, placeholder: q.placeholder, items: q.items, activeItems: q.activeItems,
                                              buttons: q.buttons, visible: q.visible, busy: q.busy, canSelectMany: q.canSelectMany })),
        terminals: terminals.slice(at.terminals),
      }) as Step);
      at.view = view.sent.length;
      at.messages = stub.recorded.messages.length;
      at.terminals = terminals.length;
    },
    steps,
    panes,
    quickPicks,
    dispose: () => {
      delete window.createTerminal;
      window.createWebviewPanel = makePanel;
    },
  };
}

const states = (sent: unknown[]) => (sent as HostMessage[]).filter((m): m is Extract<HostMessage, { type: "state" }> => m.type === "state");
const listed = (sent: unknown[]): RecentChat[] => states(sent).at(-1)?.state.status?.groups.flatMap((g) => g.recent ?? []) ?? [];
const asked = (method: string, from: number) => stub.calls.slice(from).filter((c) => c.method === method);
const contextSet = (key: string, from: number) => asked("executeCommand", from).some((c) => c.args[0] === "setContext" && c.args[1] === key);

// ---------------------------------------------------------------- the scenario

interface Leg {
  steps: Step[];
  log: string[]; // the window's log
  journal: string[]; // the core's (none in-process)
  windows: string[]; // the core's lines on its windows
}

async function leg(t: TestContext, mode: Mode): Promise<Leg> {
  freshHome();
  const core = mode === "connected" ? await startCore(t) : undefined;
  const log: string[] = [];
  const view = fakeView();
  const rec = recorder(view);
  const calls = stub.calls.length;
  stub.setWindowFocused(true);
  stub.env.sessionId = "window-parity"; // (the same in both: a window of its own each time)
  const end = activated(t, core ? { runtime: core.runtime } : { runtime: newRuntime(), off: true }, log);
  const run = (command: string) => void stub.recorded.commands.get(command)!();
  try {
    // 1–2. activated, the view open (VS Code makes a view that shows as the window starts) and its page ready
    // before the first check is done (so the first state it's sent is the same in both: none checked yet); the
    // window's first view (the context keys), then the first state with the made-up chats in it
    const provider = stub.recorded.viewProviders.get("talpyDen.view") as { resolveWebviewView(view: unknown): void };
    provider.resolveWebviewView(view.view);
    view.page({ type: "ready" });
    assert.ok(await until(() => contextSet("talpyDen.needsYou", calls), 30000), `the window's first view: ${log.join(" | ")}`);
    assert.ok(await until(() => listed(view.sent).length === 3, 30000), `the made-up chats: ${log.join(" | ")}`);
    await rec.quiet();
    rec.record("activated, the view's page ready");

    // 3. the short chat's pane: it opens, and its conversation comes
    const short = listed(view.sent).find((c) => c.name === "Bench short chat")!;
    view.page({ type: "openPane", chat: { key: short.key } });
    assert.ok(await until(() => rec.panes().length === 1, 20000), "its tab");
    const pane = rec.panes()[0];
    pane.receive({ type: "ready" });
    assert.ok(await until(() => pane.sent.some((m) => (m as { type: string }).type === "conversation"), 30000), "its conversation");
    await rec.quiet();
    rec.record("the short chat's pane open");

    // 4. Find Chat: its pick list; "Bench" typed in it; then Escape
    run("talpyDen.findChat");
    assert.ok(await until(() => rec.quickPicks().at(-1)?.visible === true, 20000), "Find Chat's pick list");
    const find = rec.quickPicks().at(-1)!;
    await rec.quiet();
    rec.record("Find Chat open");
    find.type("Bench");
    assert.ok(await until(() => find.items.some((i) => i.label.includes("Bench short chat")), 20000), "the chats found");
    await rec.quiet();
    rec.record("Find Chat: Bench");
    find.hide();
    await rec.quiet();
    rec.record("Find Chat: Escape");

    // 5. New Chat: its pick or folder dialog, cancelled (the stub's answer: none)
    const before = stub.calls.length;
    run("talpyDen.newChat");
    assert.ok(await until(() => asked("showQuickPick", before).length + asked("showOpenDialog", before).length > 0, 20000), "New Chat asks");
    await rec.quiet();
    rec.record("New Chat cancelled");

    // 6. talpyDen.showTokens false: the state again
    const sent = view.sent.length;
    stub.overrides.set("showTokens", false);
    stub.changeSettings("talpyDen.showTokens");
    assert.ok(await until(() => states(view.sent.slice(sent)).length > 0, 20000), "the state again");
    await rec.quiet();
    rec.record("showTokens off");

    // 7. Refresh
    const refreshed = view.sent.length;
    run("talpyDen.refresh");
    assert.ok(await until(() => states(view.sent.slice(refreshed)).length > 0, 20000), "the state again");
    await rec.quiet();
    rec.record("Refresh");

    // 8. demo mode: its message
    const told = stub.recorded.messages.length;
    run("talpyDen.toggleDemo");
    assert.ok(await until(() => stub.recorded.messages.length > told, 20000), "demo mode's message");
    await rec.quiet();
    rec.record("demo mode on");

    // 9. the pane closed
    pane.dispose();
    await rec.quiet();
    rec.record("the pane closed");
  } finally {
    end();
    rec.dispose();
    stub.overrides.delete("showTokens");
    stub.setWindowFocused(false);
  }
  if (core) {
    assert.ok(await until(() => core.journal.some((l) => /^Window #\d+ left: 0 open$/.test(l)), 10000), core.journal.join("\n"));
    await core.stop();
  }
  await helpersEnded(); // (this process's: the in-process leg's checks and its pane's wait for news)
  const windows = core ? core.journal.filter((l) => /^Window #\d+ (came|left): /.test(l)) : [];
  return { steps: rec.steps, log, journal: core?.journal ?? [], windows };
}

// The first place a and b differ (a path), with what each has there
function firstDifference(a: unknown, b: unknown, at = "$"): string | undefined {
  if (isDeepStrictEqual(a, b)) return undefined;
  if (a && b && typeof a === "object" && typeof b === "object" && Array.isArray(a) === Array.isArray(b)) {
    const keys = [...new Set([...Object.keys(a), ...Object.keys(b)])];
    for (const k of keys) {
      const found = firstDifference((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k], `${at}.${k}`);
      if (found) return found;
    }
  }
  const show = (v: unknown) => (JSON.stringify(v) ?? "undefined").slice(0, 400);
  return `${at}: in-process ${show(a)}, connected ${show(b)}`;
}

test("one scenario in-process and connected: what a user sees is the same", { ...skip, timeout: 240000 }, async (t) => {
  const own = await leg(t, "in-process");
  const connected = await leg(t, "connected");
  // the connected leg connected (the core counted its window), the in-process one didn't try
  assert.ok(connected.log.includes(`Connected to Talpy Den's core (build ${BUILD})`), connected.log.join("\n"));
  assert.deepEqual(connected.windows, ["Window #1 came: 1 open", "Window #1 left: 0 open"], connected.journal.join("\n"));
  assert.ok(!connected.log.some((l) => l.startsWith("Runs Talpy Den's core in this window")), connected.log.join("\n"));
  assert.ok(own.log.includes("Runs Talpy Den's core in this window: TALPY_DEN_CORE=off"), own.log.join("\n"));
  assert.ok(!own.log.some((l) => l.startsWith("Connected to Talpy Den's core")), own.log.join("\n"));
  // what a user saw, step by step, is the same
  assert.deepEqual(own.steps.map((s) => s.step), connected.steps.map((s) => s.step));
  const byStep = (steps: Step[]) => Object.fromEntries(steps.map((s) => [s.step, s]));
  assert.deepStrictEqual(connected.steps, own.steps, firstDifference(byStep(own.steps), byStep(connected.steps)));
  // (and it's what the scenario does: demo mode said so)
  assert.deepEqual(own.steps.find((s) => s.step === "demo mode on")!.messages, ["Talpy Den shows made-up demo chats now."]);
});
