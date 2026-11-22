// The desktop's notifications: org.freedesktop.Notifications on the session bus (Plasma's, GNOME's, any notification
// server's), through gdbus (no D-Bus library: the core has no dependencies), as lock.ts watches the screen's lock. The
// app shows one when a chat needs you and none of its windows has the focus (AppHost.message): the toast VS Code would
// show, its buttons the notification's actions, in the same order and with the same words.
//
// - Notify: gdbus call, its arguments in GVariant's text format with their types, so it needs no introspection. The
//   summary is plain text; the body is markup, so &, < and > are escaped.
// - Answers: one gdbus monitor follows the server's ActionInvoked and NotificationClosed while any notification is
//   open (and a minute after the last one closed, for the next). It's started, and its first line read, before Notify
//   is called, so a click in the first instant isn't missed; a signal heard before Notify's answer gave the id is kept
//   for it. The servers this targets (Plasma, GNOME) send those signals to every listener; one that sends them only to
//   the program that called Notify (gdbus call, gone by then) never answers: such a notification answers null once the
//   monitor ends.
// - No gdbus, no session bus, no notification server, or a call that fails: "unshown", and the log says why once.
// - Only lifecycle notes are logged, never a notification's words or what gdbus printed.

import { type ChildProcess, spawn } from "node:child_process";
import type { Disposable } from "../../events";
import { helperEnv, runProcess } from "../../agents/claudeCode/backend";

export interface Notice { summary: string; body: string; actions: string[]; urgent: boolean }

// show: the action clicked (its index); null: closed or expired; "unshown": no notification server, no gdbus, or the
// call failed
export interface Notices extends Disposable { show(n: Notice): Promise<number | null | "unshown"> }

const APP_NAME = "Talpy Den";
const APP_ID = "org.wzaielamri.talpyden.app"; // (its icon, and its desktop file's name: the app's id)
const SERVER = ["--session", "--dest", "org.freedesktop.Notifications", "--object-path", "/org/freedesktop/Notifications"];
const NOTIFY = ["call", ...SERVER, "--method", "org.freedesktop.Notifications.Notify"];
const MONITOR = ["monitor", ...SERVER];
const ID = /^\(uint32 (\d+),\)$/;
const ACTION_INVOKED = /\borg\.freedesktop\.Notifications\.ActionInvoked \(uint32 (\d+), '([^'\\]*)'\)/;
const CLOSED = /\borg\.freedesktop\.Notifications\.NotificationClosed \(uint32 (\d+), uint32 \d+\)/;
const OPEN = "Open"; // (the action a click on the notification itself is: the default one)
const CALL_MS = 10000; // (Notify that doesn't answer in this long: unshown)
const START_MS = 5000; // (a monitor that says nothing in this long: unshown)
const LINGER_MS = 60000; // (the monitor ends this long after the last notification closed)
const LINE_MAX = 64 * 1024; // (a monitor's line longer than this isn't a signal of ours: dropped)
const EARLY_MAX = 64; // (signals of ids not known yet, kept while a Notify is on its way)

// A GVariant text-format string: quoted, \ and ' escaped
export function gvariantString(s: string): string {
  return `'${s.replace(/\\/g, "\\\\").replace(/'/g, "\\'")}'`;
}

// (the notification spec's body markup: text as it reads)
const markup = (s: string): string => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

// Notify's arguments after the method: app name, replaces_id, icon, summary, body, actions, hints, timeout
function notifyArgs(n: Notice): string[] {
  const keys = n.actions.flatMap((title, i) => [String(i), title]);
  if (n.actions.includes(OPEN)) keys.push("default", "");
  const actions = keys.length ? `[${keys.map(gvariantString).join(", ")}]` : "@as []";
  const hints = `{'desktop-entry': <${gvariantString(APP_ID)}>, 'urgency': <byte ${n.urgent ? 2 : 1}>}`;
  return [gvariantString(APP_NAME), "uint32 0", gvariantString(APP_ID), gvariantString(n.summary), gvariantString(markup(n.body)), actions, hints, "int32 -1"];
}

type Answer = number | null;

interface Monitor { child: ChildProcess; ready: Promise<string | null> } // (ready: null once it said its first line, else why not)

export class DesktopNotifications implements Notices {
  private monitor: Monitor | undefined;
  private readonly open = new Map<number, (key: string | null) => void>(); // (each notification shown, by id: its answer)
  private readonly early = new Map<number, string | null>(); // (heard for an id not known yet, while a Notify is on its way)
  private calling = 0; // (Notify calls on their way)
  private linger: NodeJS.Timeout | undefined;
  private readonly aborts = new Set<AbortController>();
  private said = false;
  private disposed = false;

  constructor(private readonly env: Readonly<NodeJS.ProcessEnv>, private readonly log: (m: string) => void, private readonly gdbus = "gdbus") {}

  async show(n: Notice): Promise<Answer | "unshown"> {
    if (this.disposed) return "unshown";
    this.calling++;
    clearTimeout(this.linger);
    this.linger = undefined;
    let id: number | "unshown" | null;
    try {
      id = await this.notify(n);
    } finally {
      this.calling--;
    }
    if (typeof id !== "number") {
      if (!this.calling) this.early.clear();
      // (not shown: a monitor nothing waits on ends now)
      if (id === "unshown" && !this.calling && !this.open.size) this.stop();
      else this.idle();
      return id;
    }
    const shown = id;
    return new Promise<Answer>((resolve) => {
      const answered = (key: string | null) => {
        this.open.delete(shown);
        resolve(this.answerOf(n, key));
        this.idle();
      };
      if (this.early.has(shown)) answered(this.early.get(shown)!);
      else if (!this.monitor) answered(null); // (the monitor ended while Notify was on its way: no answer can come)
      else this.open.set(shown, answered);
      if (!this.calling) this.early.clear();
    });
  }

  // Notify called once the monitor follows the answers: the notification's id, "unshown", or null (disposed meanwhile)
  private async notify(n: Notice): Promise<number | "unshown" | null> {
    const notReady = await this.watching();
    if (this.disposed) return null;
    if (notReady !== null) return this.unshown(notReady);
    const abort = new AbortController();
    this.aborts.add(abort);
    const r = await runProcess(this.gdbus, [...NOTIFY, ...notifyArgs(n)], { env: this.env, timeoutMs: CALL_MS, signal: abort.signal });
    this.aborts.delete(abort);
    if (this.disposed) return null;
    if (r.spawnError) return this.unshown(r.spawnError.code === "ENOENT" ? "no gdbus" : "gdbus didn't start");
    const answer = ID.exec(r.stdout.trim());
    if (r.code !== 0 || !answer) return this.unshown(r.timedOut ? "the notification server didn't answer" : "no notification server answered");
    return Number(answer[1]);
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    clearTimeout(this.linger);
    this.linger = undefined;
    for (const abort of this.aborts) abort.abort();
    this.aborts.clear();
    this.stop();
    for (const answered of [...this.open.values()]) answered(null);
    this.open.clear();
    this.early.clear();
  }

  // What an action's key answers: its index (default: Open's), or null (closed, or a key it doesn't have)
  private answerOf(n: Notice, key: string | null): Answer {
    if (key === null) return null;
    if (key === "default") {
      const open = n.actions.indexOf(OPEN);
      return open < 0 ? null : open;
    }
    const index = /^\d+$/.test(key) ? Number(key) : -1;
    return index >= 0 && index < n.actions.length ? index : null;
  }

  private unshown(why: string): "unshown" {
    if (!this.said) {
      this.said = true;
      this.log(`Desktop notifications can't be shown (${why}): they show in the dashboard instead`);
    }
    return "unshown";
  }

  // The monitor, started if it isn't: null once it said its first line, else why it can't follow the answers
  private watching(): Promise<string | null> {
    if (this.monitor) return this.monitor.ready;
    let ready!: (why: string | null) => void;
    const monitor: Monitor = { child: spawn(this.gdbus, MONITOR, { env: helperEnv(this.env), stdio: ["ignore", "pipe", "ignore"] }), ready: new Promise((r) => (ready = r)) };
    const { child } = monitor;
    this.monitor = monitor;
    const starting = setTimeout(() => {
      ready("gdbus monitor said nothing");
      this.ended(monitor);
    }, START_MS);
    const started = (why: string | null) => {
      clearTimeout(starting);
      ready(why);
    };
    let line = "";
    child.stdout!.setEncoding("utf8").on("data", (data: string) => {
      line += data;
      for (let nl = line.indexOf("\n"); nl >= 0; nl = line.indexOf("\n")) {
        started(null); // (its first line: it follows the server's signals)
        this.heard(line.slice(0, nl));
        line = line.slice(nl + 1);
      }
      if (line.length > LINE_MAX) line = "";
    });
    child.on("error", (err: NodeJS.ErrnoException) => {
      started(err.code === "ENOENT" ? "no gdbus" : "gdbus didn't start");
      this.ended(monitor);
    });
    child.on("exit", () => {
      started("gdbus monitor ended");
      this.ended(monitor);
    });
    return monitor.ready;
  }

  // A line of the monitor's: an answer to a notification shown, or to one whose id Notify hasn't given yet
  private heard(text: string): void {
    const invoked = ACTION_INVOKED.exec(text);
    const closed = invoked ? null : CLOSED.exec(text);
    if (!invoked && !closed) return;
    const id = Number((invoked ?? closed)![1]);
    const key = invoked ? invoked[2] : null;
    const answered = this.open.get(id);
    if (answered) answered(key);
    else if (this.calling && !this.early.has(id) && this.early.size < EARLY_MAX) this.early.set(id, key);
  }

  // Nothing open and nothing on its way: the monitor ends in a while, unless another notification comes
  private idle(): void {
    if (this.disposed || this.calling || this.open.size || !this.monitor) return;
    clearTimeout(this.linger);
    this.linger = setTimeout(() => {
      this.linger = undefined;
      if (!this.calling && !this.open.size) this.stop();
    }, LINGER_MS);
  }

  private stop(): void {
    const monitor = this.monitor;
    this.monitor = undefined;
    if (monitor && monitor.child.exitCode === null && monitor.child.signalCode === null) monitor.child.kill("SIGTERM");
  }

  // The monitor ended (or never started): the notifications still open can't hear their answer any more
  private ended(monitor: Monitor): void {
    if (this.monitor !== monitor) return;
    this.stop();
    for (const answered of [...this.open.values()]) answered(null);
  }
}
