// Parity: one scenario, run twice, the window's core in this process (TALPY_DEN_CORE=off)
// and Talpy Den's core as a process of its own, connected (the real core under activate.py, as systemd's socket
// starts it). What a user would see is recorded each time, and the two recordings must be the same: a difference
// is a bug of the connected path. Twice over: with a chat in a tab of its own (VS Code 1.90), and in Talpy Chat's
// view in the secondary side bar (VS Code 1.106 and later, where it's a chat's place by default), shown and hidden.
//
// - The tab scenario: activate, the view's page ready (the view open as the window starts) and its first state;
//   the short chat's pane opens (openPane) and gets its conversation; Find Chat's pick list opens, "Bench" is typed
//   in it, then Escape; New Chat's dialog on the view's page, cancelled; New Chat again, in a terminal, the made-up home picked as its
//   folder (its terminal opens); talpyDen.recentChats set to 1 (checked again: the state is sent again, two recent chats in it); Refresh; demo mode on (its message); the pane
//   closed. Not in demo mode before that: clicks there do nothing.
//   The side bar's: activate and the view's first state; the short chat opens in Talpy Chat's view (VS Code makes
//   it: its focus command); the side bar is closed; the turn chat opens there while it's hidden (VS Code then shows
//   it, a moment later), and gets its conversation.
// - Recorded:
//   - every message each page and pane was sent, in order, all along (one that only repeats the message just
//     before it to that page left out: it changes nothing there), with each one's page (its HTML and options) and
//     title;
//   - at the end of each step (once what it waits for has come, and nothing new for a moment): what each page and
//     pane shows by then (its last state, its live steps as they came, whether it's shown, a chat's since you last
//     looked), the status bar's text and tooltip, the badge, the pick lists; and what the window was asked to show
//     or do in the step: the context keys, messages, picks, dialogs, terminals (and what each was asked: shown,
//     typed into), commands.
// - What differs by nature is made the same, not erased:
//   - each leg's home is made anew in the same folder by tools/bench/fake_chats.py, its clock at one whole second for
//     both (the first leg's start), so the chats, their paths and times are the same, and each of their messages on
//     the same day;
//   - the whole test runs in a time zone where it's noon now (TZ, for this process, the window's helpers and the
//     core: process.env), so its day doesn't change while it runs;
//   - a time (a number of milliseconds since 1970, an ISO time) of the made-up chats (at or before their clock, a
//     whole second before the first leg starts) becomes how long before that clock (to 10 s); one from the leg itself
//     (when a check ran, when a state was sent) becomes the step it fell in ("a time of step 3": the first step's
//     window runs from the leg's own start, each next one from the end of the one before to its own end, as recorded),
//     as two windows never do a step at the same moment, so a time that's stale (of an earlier step, or from before
//     the leg began: of the first leg, in the second) or shifted (of a later one) shows; one after the leg's end fails
//     the test;
//   - the backend's hashes, which are of the chats' times too (a row's rev, an answer's or a transcript's stamp: its
//     size and time), are numbered as they first come in the leg, so where the same one comes again is compared;
//   - the pages' nonces and which loading each is (random); a field that's undefined is one that isn't there, as VS
//     Code takes it (what crosses the connection as JSON has none);
//   - a chat's tab is shown and in front from the start, as VS Code's is; demo mode's story holds still
//     (TALPY_DEN_DEMO_STEP_MS, the window's environment, which its core reads too); the checks at their pace are a
//     minute apart and more (talpyDen.pollInterval, idlePollInterval), so a check's time falls in the step that
//     asked for it in both legs.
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
type Place = "tab" | "sideBar";
const QUIET_MS = 800; // (a step is over once what it waits for has come and nothing new has come for this long)
process.env.TALPY_DEN_DEMO_STEP_MS = String(60 * 60000); // (demo mode's story holds still: core/src/dashboard.ts demoStepMs)

// A time zone where it's hour o'clock now (whole hours: Etc/GMT-n is n hours ahead of UTC; Node and Python both read
// it from TZ)
function zoneAt(hour: number, now = Date.now()): string {
  let offset = hour - new Date(now).getUTCHours(); // (local - UTC, in hours)
  if (offset > 14) offset -= 24;
  if (offset < -12) offset += 24;
  return offset === 0 ? "Etc/GMT" : `Etc/GMT${offset > 0 ? "-" : "+"}${Math.abs(offset)}`;
}
process.env.TZ = zoneAt(12);

// Another coding agent installed here, the same for every run (Gemini CLI's own command, first on PATH, for this
// process and the cores alike): New Chat… asks the agent first, whatever this computer has installed, and waits for
// this computer's look however long it takes (TALPY_DEN_AGENT_LOOK_MS: never what a busy machine finds in time)
const agentBin = path.join(environment.root, "agent-bin");
fs.mkdirSync(agentBin, { recursive: true });
fs.writeFileSync(path.join(agentBin, "gemini"), "#!/bin/sh\nexit 1\n", { mode: 0o755 });
process.env.PATH = [agentBin, process.env.PATH ?? ""].join(path.delimiter);
process.env.TALPY_DEN_AGENT_LOOK_MS = String(60_000);

// fake_chats.py with its clock at now (seconds since 1970): the chats as old, from then, each time
const FAKE_CHATS_AT = [
  "import runpy, sys, time",
  "script, home, now = sys.argv[1:4]",
  "time.time = lambda: float(now)",
  "sys.argv = [script, home]",
  "runpy.run_path(script, run_name='__main__')",
].join("\n");

// The made-up home, made anew in the test environment's home folder, its clock at clock (ms, a whole second: the
// first leg's start, both legs'); what a leg left in it (the cache, the hooks) goes. (The folder itself stays: the
// backend tells homes apart by their folder, talpy_den.py home_id)
function freshHome(clock: number): void {
  for (const name of fs.readdirSync(environment.home)) fs.rmSync(path.join(environment.home, name), { recursive: true, force: true });
  const made = spawnSync("python3", ["-I", "-c", FAKE_CHATS_AT, repoPath("tools", "bench", "fake_chats.py"), environment.home, String(clock / 1000)],
    { encoding: "utf8" });
  assert.equal(made.status, 0, made.stderr);
}

// ---------------------------------------------------------------- what's recorded

// What a page is sent, as VS Code hands it over: serialized as it's posted (a later change of what was posted
// isn't the page's)
const posted = (m: unknown): unknown => JSON.parse(JSON.stringify(m));

// Where a new page starts, in what a view's page is sent: its HTML set (the page loads anew: what it was sent
// before is gone with the page it was)
const NEW_PAGE = { type: "(a new page)" };

// A view as VS Code hands it to its provider (shown), with what its page was sent, what its page says (page), and
// shown or hidden as VS Code does it (setVisible; show(): shown a moment later, as VS Code reveals a view)
function fakeView() {
  const sent: unknown[] = [];
  let receive: (m: unknown) => void = () => undefined;
  let html = "";
  const visibility = new Set<() => void>();
  const setVisible = (on: boolean) => {
    view.visible = on;
    for (const l of [...visibility]) l();
  };
  const view = {
    badge: undefined as unknown,
    description: undefined as string | undefined,
    visible: true,
    webview: {
      options: {} as unknown,
      get html() {
        return html;
      },
      set html(page: string) {
        html = page;
        sent.push(NEW_PAGE);
      },
      cspSource: "vscode-webview:",
      asWebviewUri: (u: unknown) => u,
      postMessage: async (m: unknown) => (sent.push(posted(m)), true),
      onDidReceiveMessage: (l: (m: unknown) => void) => ((receive = l), { dispose() {} }),
    },
    onDidChangeVisibility: (l: () => void) => (visibility.add(l), { dispose: () => void visibility.delete(l) }),
    onDidDispose: () => ({ dispose() {} }),
    show() {
      if (!view.visible) setTimeout(() => setVisible(true), 5);
    },
  };
  return { view, sent, page: (m: unknown) => receive(m), setVisible };
}

// What the window was asked to show or do (the stub's calls of these), in order
const ASKED = new Set(["showInformationMessage", "showWarningMessage", "showErrorMessage", "setStatusBarMessage", "showQuickPick",
  "showOpenDialog", "showInputBox", "withProgress", "executeCommand", "openExternal", "config.update"]);

const ISO_TIME = /\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z/g;
const HASHES = new Set(["rev", "stamp"]);

// A leg's normal form of what it recorded (see the top): clock, the made-up chats' (ms); start, the leg's own (ms,
// after the clock); ends, when each step ended (ms), the last one the leg's end
function normalizer(clock: number, start: number, ends: number[]) {
  const numbered = new Map<string, number>(); // (each hash, by kind, numbered as it first comes)
  // A time: the made-up chats' (at or before their clock), how long before it, to 10 s; one after it from before the
  // leg began (by more than a second: a time written to the second), one that leaked from before (none in the first
  // leg); else the step of the leg it fell in (one after the leg's end can't be). In demo mode's state (its made-up
  // chats, made from the moment it was made: demoState), how long from that moment
  type Clock = (t: number) => string;
  const ofTheLeg: Clock = (t) => {
    if (t <= clock) return `<${Math.round((t - clock) / 10000) * 10} s>`;
    if (t < start - 1000) return `<a time ${Math.round((start - t) / 1000)} s before the leg began>`;
    const step = ends.findIndex((end) => t <= end);
    assert.ok(step >= 0, `a time after the leg's end: ${t - ends.at(-1)!} ms after it`);
    return `<a time of step ${step + 1}>`;
  };
  const ofTheDemo = (now: number): Clock => (t) => (t === now ? "<demo now>" : `<demo now ${Math.round((t - now) / 1000)} s>`);
  const normal = (value: unknown, key = "", time: Clock = ofTheLeg): unknown => {
    if (HASHES.has(key) && typeof value === "string") {
      const id = `${key}:${value}`;
      if (!numbered.has(id)) numbered.set(id, [...numbered.keys()].filter((k) => k.startsWith(`${key}:`)).length + 1);
      return `<${key}#${numbered.get(id)}>`;
    }
    // (a dialog's id: counted in this process, both legs')
    if (typeof value === "number" && key === "id") {
      if (!numbered.has(`id:${value}`)) numbered.set(`id:${value}`, [...numbered.keys()].filter((k) => k.startsWith("id:")).length + 1);
      return `<id#${numbered.get(`id:${value}`)}>`;
    }
    if (typeof value === "number") return value >= 1e12 && value < 1e13 ? time(value) : value;
    // (how long since a made-up chat was active, in words: the hours; its minutes go on from one leg to the next)
    if (key === "ago" && typeof value === "string") return value.replace(/^(\d+h) \d+m$/, "$1 <and minutes>");
    if (typeof value === "string") {
      return value.replace(ISO_TIME, (iso) => time(Date.parse(iso))).replace(/nonce-[A-Za-z0-9+/=]+/g, "nonce-<nonce>")
        .replace(/nonce="[A-Za-z0-9+/=]+"/g, 'nonce="<nonce>"').replace(/"load":"[0-9a-f-]{36}"/g, '"load":"<load>"');
    }
    if (Array.isArray(value)) return value.map((v) => normal(v, "", time));
    if (value && typeof value === "object") {
      const o = value as Record<string, unknown>;
      const clock = o.demo === true && typeof o.now === "number" ? ofTheDemo(o.now) : time;
      return Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined && typeof v !== "function").map(([k, v]) => [k, normal(v, k, clock)]));
    }
    return value;
  };
  return (value: unknown) => normal(value);
}

// What a page or pane shows once it was sent these (webview/main.tsx, chat/ChatView.tsx): its last state, its live steps (a
// state's, then each live message's, as they came), whether it's shown, a chat, its conversation and its since you
// last looked (an away; cleared when it's hidden)
function shows(sent: unknown[]): Record<string, unknown> {
  let now: Record<string, unknown> = {};
  for (const m of sent as Record<string, unknown>[]) {
    switch (m.type) {
      case NEW_PAGE.type:
        now = {};
        break;
      case "state":
        now.state = m.state;
        now.live = (m.state as { live?: unknown }).live ?? {};
        break;
      case "live":
        now.live = m.live ?? {};
        break;
      case "visible":
        now.visible = m.visible;
        if (!m.visible) now.away = null;
        break;
      case "away":
        now.away = m.away;
        break;
      case "chat":
        now.chat = m.chat;
        break;
      case "conversation":
        now.conversation = m.answer;
        break;
    }
  }
  return now;
}

interface Surface { name: string; sent: unknown[]; page(): Record<string, unknown> } // a page or pane, as recorded

interface Step {
  step: string;
  shows: Record<string, unknown>; // what each page and pane shows by the step's end, by name
  pages: Record<string, unknown>; // and each one's page (HTML, options) and title
  statusBar: unknown; // its text, tooltip and colours, at the end of the step
  badge: unknown;
  asked: unknown[]; // what the window was asked in the step (setContext: the context keys)
  messages: string[];
  quickPicks: unknown[]; // each pick list that stays open, so far, as it is now
  terminals: unknown[]; // the terminals made in the step
  terminalsUsed: unknown[]; // what the terminals were asked in the step (shown, typed into), by each one's number
}

interface Recording {
  steps: Step[];
  streams: Record<string, unknown[]>; // what each page and pane was sent, all along, its repeats of the message before left out
  pages: Record<string, unknown>; // each one's page (HTML, options) and title, at the end (the window closed)
}

// The recorder of a leg: what came since the leg began. views: the views VS Code made (by name), the chats' tabs
// after them as "tab 1", "tab 2"…
function recorder(clock: number, start: number, views: Record<string, ReturnType<typeof fakeView>>) {
  const ends: number[] = []; // (when each step ended, as recorded)
  const from = { panels: stub.recorded.panels.length, quickPicks: stub.recorded.quickPicks.length, items: stub.recorded.statusBarItems.length };
  const at = { calls: stub.calls.length, messages: stub.recorded.messages.length, terminals: 0, used: 0 };
  const terminals: unknown[] = [];
  const used: unknown[] = []; // (what each terminal was asked: shown, typed into; by its number)
  const window = stub.window as unknown as { createTerminal?: unknown; createWebviewPanel: (...args: unknown[]) => unknown };
  window.createTerminal = (options: unknown) => {
    const terminal = terminals.push(options);
    return {
      processId: Promise.resolve(undefined), exitStatus: undefined,
      show: (preserveFocus?: boolean) => void used.push({ terminal, show: preserveFocus ?? null }),
      sendText: (text: string, addNewLine?: boolean) => void used.push({ terminal, sendText: text, addNewLine: addNewLine ?? null }),
      dispose() {},
    };
  };
  // (a chat's tab is shown and in front from the start, as VS Code's is; the stub's starts hidden)
  const makePanel = window.createWebviewPanel;
  window.createWebviewPanel = (...args: unknown[]) => {
    const panel = makePanel(...args) as unknown as { activate(on: boolean): void; webview: { postMessage(m: unknown): Promise<boolean> } };
    panel.activate(true);
    const post = panel.webview.postMessage;
    panel.webview.postMessage = (m: unknown) => post(posted(m));
    return panel as never;
  };
  const panes = () => stub.recorded.panels.slice(from.panels);
  const quickPicks = () => stub.recorded.quickPicks.slice(from.quickPicks);
  const surfaces = (): Surface[] => [
    ...Object.entries(views).map(([name, v]) => ({
      name, sent: v.sent,
      page: () => ({ html: v.view.webview.html, options: v.view.webview.options, description: v.view.description, visible: v.view.visible }),
    })),
    ...panes().map((p, i) => {
      const panel = p as unknown as { title: string; webview: { html: string; options?: unknown }; visible: boolean; active: boolean };
      return {
        name: `tab ${i + 1}`, sent: p.sent,
        page: () => (p.disposed ? { closed: true } : { html: panel.webview.html, title: panel.title, visible: panel.visible, active: panel.active }),
      };
    }),
  ];
  const steps: unknown[] = []; // (as they were, serialized: done() makes them normal)
  const statusBar = () => {
    const item = stub.recorded.statusBarItems[from.items] as unknown as Record<string, unknown> | undefined;
    return item && { text: item.text, tooltip: item.tooltip, backgroundColor: item.backgroundColor, color: item.color };
  };
  const badge = () => views.view?.view.badge;
  // (everything that may still change, to see whether anything did)
  const fingerprint = () => JSON.stringify([surfaces().map((s) => [s.sent.length, s.page()]), stub.calls.length,
    stub.recorded.messages.length, quickPicks().map((q) => [q.items, q.visible, q.busy]), statusBar(), badge(), terminals.length, used.length]);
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
      steps.push(posted({
        step,
        shows: Object.fromEntries(surfaces().map((s) => [s.name, shows(s.sent)])),
        pages: Object.fromEntries(surfaces().map((s) => [s.name, s.page()])),
        statusBar: statusBar(),
        badge: badge(),
        asked,
        messages: stub.recorded.messages.slice(at.messages),
        quickPicks: quickPicks().map((q) => ({ title: q.title, placeholder: q.placeholder, items: q.items, activeItems: q.activeItems,
                                              buttons: q.buttons, visible: q.visible, busy: q.busy, canSelectMany: q.canSelectMany })),
        terminals: terminals.slice(at.terminals),
        terminalsUsed: used.slice(at.used),
      }));
      const end = Date.now();
      ends.push(end);
      // (what the next step does is made a millisecond later at least: a time is never on two steps' edge)
      while (Date.now() <= end) {
        // (at most a millisecond)
      }
      at.messages = stub.recorded.messages.length;
      at.terminals = terminals.length;
      at.used = used.length;
    },
    // What was recorded, at the leg's end, made normal: the pages' streams first, whole, so the hashes are numbered as
    // they first came to the pages (wherever a step ended), then the steps
    done(): Recording {
      const normal = normalizer(clock, start, [...ends.slice(0, -1), Date.now()]); // (the last step's window: to the leg's end)
      // (what a chat changed, and what happened since you last looked, are read beside the rest: their answers, before
      // or after the chat's own news, go last; what they show by each step's end is compared with the step)
      const beside = ["away", "review"];
      const typeOf = (m: unknown) => (m as { type?: string }).type ?? "";
      const inOrder = (sent: unknown[]) => [...sent.filter((m) => !beside.includes(typeOf(m))), ...beside.flatMap((type) => sent.filter((m) => typeOf(m) === type))];
      const streams = Object.fromEntries(surfaces().map((s) => [s.name, (normal(inOrder(s.sent)) as unknown[])
        .filter((m, i, all) => i === 0 || !isDeepStrictEqual(m, all[i - 1]))]));
      const pages = Object.fromEntries(surfaces().map((s) => [s.name, normal(posted(s.page()))]));
      return { steps: normal(steps) as Step[], streams, pages };
    },
    panes,
    quickPicks,
    terminalsMade: () => terminals.length,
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
const hasType = (sent: unknown[], type: string) => sent.some((m) => (m as { type?: unknown }).type === type);

// ---------------------------------------------------------------- the scenarios

interface Leg extends Recording {
  log: string[]; // the window's log
  journal: string[]; // the core's (none in-process)
  windows: string[]; // the core's lines on its windows
}

interface Window {
  run(command: string): void;
  rec: ReturnType<typeof recorder>;
  views: Record<string, ReturnType<typeof fakeView>>;
  log: string[];
}

// A leg: the window activated in mode, the scenario run in it, then all of it ended (the window, its core, the
// helpers this process started). clock: the made-up chats' (both legs')
async function leg(t: TestContext, mode: Mode, place: Place, scenario: (w: Window) => Promise<void>, clock: number): Promise<Leg> {
  const start = Date.now(); // (the leg's own: its first step's window starts here)
  freshHome(clock);
  const core = mode === "connected" ? await startCore(t) : undefined;
  const log: string[] = [];
  const views: Record<string, ReturnType<typeof fakeView>> = { view: fakeView() };
  if (place === "sideBar") {
    // (VS Code 1.106 and later: Talpy Chat's view in the side bar, made by its focus command, as VS Code makes it)
    stub.setVersion("1.110.0");
    views.chatView = fakeView();
    let made = false;
    stub.answers.set("executeCommand", (id: unknown) => {
      if (id !== "talpyDen.chatView.focus" || made) return undefined;
      made = true;
      const provider = stub.recorded.viewProviders.get("talpyDen.chatView") as { resolveWebviewView(view: unknown): void };
      setTimeout(() => provider.resolveWebviewView(views.chatView.view), 5);
      return undefined;
    });
  }
  // (the checks at their pace a minute apart and more, after the first: only what a step does checks again, so
  // where a check's time falls is the step's doing in both legs, not the clock's)
  stub.overrides.set("pollInterval", 60000);
  stub.overrides.set("idlePollInterval", 300000);
  const rec = recorder(clock, start, views);
  const calls = stub.calls.length;
  stub.setWindowFocused(true);
  stub.env.sessionId = "window-parity"; // (the same in both: a window of its own each time)
  const end = activated(t, core ? { runtime: core.runtime } : { runtime: newRuntime(), off: true }, log);
  try {
    // activated, the view open (VS Code makes a view that shows as the window starts) and its page ready before the
    // first check is done (so the first state it's sent is the same in both: none checked yet); the window's first
    // view (the context keys), then the first state with the made-up chats in it
    const provider = stub.recorded.viewProviders.get("talpyDen.view") as { resolveWebviewView(view: unknown): void };
    provider.resolveWebviewView(views.view.view);
    views.view.page({ type: "ready" });
    assert.ok(await until(() => contextSet("talpyDen.needsYou", calls), 30000), `the window's first view: ${log.join(" | ")}`);
    assert.ok(await until(() => listed(views.view.sent).length === 3, 30000), `the made-up chats: ${log.join(" | ")}`);
    await rec.quiet();
    rec.record("activated, the view's page ready");
    await scenario({ run: (command) => void stub.recorded.commands.get(command)!(), rec, views, log });
  } finally {
    end();
    rec.dispose();
    stub.overrides.delete("recentChats");
    stub.overrides.delete("agents");
    stub.overrides.delete("pollInterval");
    stub.overrides.delete("idlePollInterval");
    stub.answers.delete("executeCommand");
    stub.setVersion("1.90.0");
    stub.setWindowFocused(false);
  }
  if (core) {
    assert.ok(await until(() => core.journal.some((l) => /^Window #\d+ left: 0 open$/.test(l)), 10000), core.journal.join("\n"));
    await core.stop();
  }
  await helpersEnded(); // (this process's: the in-process leg's checks and its pane's wait for news)
  const windows = core ? core.journal.filter((l) => /^Window #\d+ (came|left): /.test(l)) : [];
  return { ...rec.done(), log, journal: core?.journal ?? [], windows };
}

const chatKey = (w: Window, name: string) => listed(w.views.view.sent).find((c) => c.name === name)!.key;

// The scenario with a chat in a tab of its own
async function inTabs({ run, rec, views }: Window): Promise<void> {
  // the short chat's pane: it opens, and its conversation comes
  views.view.page({ type: "openPane", chat: { key: listed(views.view.sent).find((c) => c.name === "Bench short chat")!.key } });
  assert.ok(await until(() => rec.panes().length === 1, 20000), "its tab");
  const pane = rec.panes()[0];
  pane.receive({ type: "ready" });
  assert.ok(await until(() => hasType(pane.sent, "conversation"), 30000), "its conversation");
  await rec.quiet();
  rec.record("the short chat's pane open");

  // Find Chat: its pick list; "Bench" typed in it; then Escape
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

  // New Chat: with Gemini CLI added (talpyDen.agents) and installed here (agentBin), Talpy Den's own dialog on the view's
  // page: cancelled there; Claude in it below
  type NewChatShown = Extract<Extract<HostMessage, { type: "dialog" }>["dialog"], { kind: "newChat" }>;
  const dialogFrom = (from: number) => (views.view.sent.slice(from) as HostMessage[]).flatMap((m) => (m.type === "dialog" && m.dialog.kind === "newChat" ? [m.dialog as NewChatShown] : []))[0];
  const closedFrom = (from: number) => hasType(views.view.sent.slice(from), "dialogClose");
  stub.overrides.set("agents", { gemini: true });
  stub.changeSettings("talpyDen.agents");
  const before = stub.calls.length;
  const dialogsAt = views.view.sent.length;
  run("talpyDen.newChat");
  assert.ok(await until(() => !!dialogFrom(dialogsAt)?.form.entries.some((e) => e.name === "Gemini CLI"), 20000), "New Chat's dialog, Gemini in it");
  assert.deepEqual([asked("showQuickPick", before).length, asked("showOpenDialog", before).length], [0, 0], "nothing of VS Code's asked");
  views.view.page({ type: "dialogAnswer", id: dialogFrom(dialogsAt).id, newChat: null });
  assert.ok(await until(() => closedFrom(dialogsAt), 20000), "closed");
  await rec.quiet();
  rec.record("New Chat cancelled");

  // New Chat again, in a terminal, a folder picked (Choose a Folder…, then the made-up home in the folder dialog):
  // its terminal opens, shown, the chat's command in it
  stub.answers.set("showOpenDialog", () => [vscode.Uri.file(environment.home)]);
  try {
    const opened = stub.calls.length;
    const from = views.view.sent.length;
    run("talpyDen.newChat");
    assert.ok(await until(() => !!dialogFrom(from), 20000), "its dialog");
    const { id, form } = dialogFrom(from);
    const claude = form.entries.find((e) => e.name === "Claude")!;
    views.view.page({ type: "dialogChoose", id, entry: claude.id });
    assert.ok(await until(() => (views.view.sent.slice(from) as HostMessage[]).some((m) => m.type === "dialogUpdate" && !!m.chosen), 20000), "the folder told");
    views.view.page({ type: "dialogAnswer", id, newChat: { go: true, machine: "", entry: claude.id, task: "", folder: { kind: "chosen", path: environment.home }, place: "terminal", when: "now", ...claude.starts } });
    assert.ok(await until(() => asked("createTerminal", opened).length > 0 || rec.terminalsMade() > 0, 20000), "its terminal");
    await rec.quiet();
    rec.record("New Chat in a terminal");
  } finally {
    stub.answers.delete("showOpenDialog");
  }

  // talpyDen.recentChats 1: the state again, checked again with a page more than show (--recent 2) of the three
  const sent = views.view.sent.length;
  stub.overrides.set("recentChats", 1);
  stub.changeSettings("talpyDen.recentChats");
  assert.ok(await until(() => listed(views.view.sent.slice(sent)).length === 2, 20000), "the state again, two recent chats in it");
  await rec.quiet();
  rec.record("recentChats 1");

  // Refresh: the pages read again, and the state again
  const refreshed = views.view.sent.length;
  run("talpyDen.refresh");
  assert.ok(await until(() => hasType(views.view.sent.slice(refreshed), "readAgain") && states(views.view.sent.slice(refreshed)).length > 0, 20000),
    "read again, and the state");
  await rec.quiet();
  rec.record("Refresh");

  // demo mode: its message and its made-up chats
  const told = stub.recorded.messages.length;
  const demoFrom = views.view.sent.length;
  run("talpyDen.toggleDemo");
  assert.ok(await until(() => stub.recorded.messages.length > told && states(views.view.sent.slice(demoFrom)).some((m) => m.state.demo), 20000),
    "demo mode's message and state");
  await rec.quiet();
  rec.record("demo mode on");

  // the pane closed
  pane.dispose();
  await rec.quiet();
  rec.record("the pane closed");
}

// The scenario with Talpy Chat in the side bar: shown, then closed, and a chat opened there while it is
async function inTheSideBar(w: Window): Promise<void> {
  const { rec, views } = w;
  const side = views.chatView;
  // the short chat: VS Code makes Talpy Chat's view (its focus command), and the chat shows there
  views.view.page({ type: "openPane", chat: { key: chatKey(w, "Bench short chat") } });
  assert.ok(await until(() => side.view.description === "Bench short chat", 20000), "the chat in Talpy Chat's view");
  side.page({ type: "ready" });
  assert.ok(await until(() => hasType(side.sent, "conversation"), 30000), "its conversation");
  // (its review comes on its own time: a leg that ended before it had one message fewer than the other)
  assert.ok(await until(() => hasType(side.sent, "review"), 30000), "its review");
  await rec.quiet();
  rec.record("the short chat in the side bar");

  // the side bar closed: the chat is told it's hidden
  side.setVisible(false);
  await rec.quiet();
  rec.record("the side bar closed");

  // the turn chat opened while the side bar is closed: it starts hidden, VS Code shows the view a moment later,
  // and its page comes up with its conversation
  const from = side.sent.length;
  views.view.page({ type: "openPane", chat: { key: chatKey(w, "Bench turn chat") } });
  assert.ok(await until(() => side.view.description === "Bench turn chat" && side.view.visible, 20000), "the turn chat in the view, shown");
  side.page({ type: "ready" });
  assert.ok(await until(() => hasType(side.sent.slice(from), "conversation"), 30000), "its conversation");
  assert.ok(await until(() => hasType(side.sent.slice(from), "review"), 30000), "its review");
  assert.equal(rec.panes().length, 0, "never a tab");
  await rec.quiet();
  rec.record("the turn chat in the side bar, opened while it was closed");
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

// Both legs of a scenario, and what's compared
async function parity(t: TestContext, place: Place, scenario: (w: Window) => Promise<void>): Promise<Leg> {
  // (the made-up chats' clock, for both legs: a whole second, a second before the first leg starts, so nothing of a leg
  // is at or before it, a time of the leg written to the second included)
  const clock = (Math.floor(Date.now() / 1000) - 1) * 1000;
  const own = await leg(t, "in-process", place, scenario, clock);
  const connected = await leg(t, "connected", place, scenario, clock);
  // the connected leg connected (the core counted its window), the in-process one didn't try
  assert.ok(connected.log.includes(`Connected to Talpy Den's core (build ${BUILD})`), connected.log.join("\n"));
  assert.deepEqual(connected.windows, ["Window #1 came: 1 open", "Window #1 left: 0 open"], connected.journal.join("\n"));
  assert.ok(!connected.log.some((l) => l.startsWith("Runs Talpy Den's core in this window")), connected.log.join("\n"));
  assert.ok(own.log.includes("Runs Talpy Den's core in this window: TALPY_DEN_CORE=off"), own.log.join("\n"));
  assert.ok(!own.log.some((l) => l.startsWith("Connected to Talpy Den's core")), own.log.join("\n"));
  // what a user saw, all along and step by step, is the same
  assert.deepEqual(own.steps.map((s) => s.step), connected.steps.map((s) => s.step));
  const compared = (l: Leg) => ({ streams: l.streams, pages: l.pages, steps: Object.fromEntries(l.steps.map((s) => [s.step, s])) });
  assert.deepStrictEqual(compared(connected), compared(own), firstDifference(compared(own), compared(connected)));
  return own;
}

// The normal form's clocks: the made-up chats' times, how long before their clock (the same in both legs); a leg's own,
// the step they fell in, from the leg's own start; one from before the leg began (a stale time of the first leg, in
// the second) shows as one
test("a time from before a leg began shows as one; the made-up chats' as how long before their clock", () => {
  const clock = 1_800_000_000_000;
  const start = clock + 30_000; // (a second leg's)
  const normal = normalizer(clock, start, [start + 5000, start + 9000]);
  assert.deepEqual(normal([clock - 3_600_000, clock, clock + 12_000, start + 100, start + 6000, new Date(start - 200).toISOString().replace(/\.\d+Z$/, "Z")]),
    ["<-3600 s>", "<0 s>", "<a time 18 s before the leg began>", "<a time of step 1>", "<a time of step 2>", "<a time of step 1>"]);
  assert.throws(() => normal(start + 9001), /a time after the leg's end/);
});

test("one scenario in-process and connected, a chat in a tab: what a user sees is the same", { ...skip, timeout: 240000 }, async (t) => {
  const own = await parity(t, "tab", inTabs);
  // (and it's what the scenario does: demo mode said so, the pane was there)
  assert.deepEqual(own.steps.find((s) => s.step === "demo mode on")!.messages, ["Talpy Den shows made-up demo chats now."]);
  assert.ok(hasType(own.streams["tab 1"], "conversation"));
  const newChat = own.steps.find((s) => s.step === "New Chat in a terminal")!;
  assert.equal(newChat.terminals.length, 1, "New Chat's terminal");
  assert.ok(newChat.terminalsUsed.some((u) => (u as { show?: unknown }).show !== undefined), "shown");
});

test("one scenario in-process and connected, Talpy Chat in the side bar shown and hidden: what a user sees is the same", { ...skip, timeout: 240000 }, async (t) => {
  const own = await parity(t, "sideBar", inTheSideBar);
  // (and it's what the scenario does: the second chat started hidden and was shown)
  const told = (own.streams.chatView as { type: string; visible?: boolean }[]).filter((m) => m.type === "visible").map((m) => m.visible);
  assert.deepEqual(told, [false, true], "hidden with the side bar, shown with it");
  assert.equal((own.steps.at(-1)!.pages.chatView as { description?: string }).description, "Bench turn chat");
});
