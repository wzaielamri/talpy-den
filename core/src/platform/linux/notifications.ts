// The desktop's notifications: org.freedesktop.Notifications on the session bus (Plasma's, GNOME's, any notification
// server's), through gdbus (no D-Bus library: the core has no dependencies), as lock.ts watches the screen's lock. The
// app shows one when a chat needs you and none of its windows has the focus (AppHost.message): the toast VS Code would
// show, its buttons the notification's actions, in the same order and with the same words.
//
// - Notify: gdbus call, its arguments in GVariant's text format with their types, so it needs no introspection. The
//   summary is plain text; the body is markup, so &, < and > are escaped. Normal urgency, as the Plasma widget's
//   notifications: none goes over Do Not Disturb. It expires after the time its toast would have (expireMs; 0 never).
// - Answers: one gdbus monitor follows the server's ActionInvoked and NotificationClosed while any notification is
//   open (and a minute after the last one closed, for the next). It's started, and its first line read, before Notify
//   is called, so a click in the first instant isn't missed; a signal heard before Notify's answer gave the id is kept
//   for it. Closed by you or by a program: null. Expired (reason 1, or 4): not dismissed, as VS Code's toast goes into
//   its notification centre: it stays open, its actions answer from the desktop's history, till QUIET_MS after it.
//   The servers this targets (Plasma, GNOME) send those signals to every listener; one that sends them only to the
//   program that called Notify (gdbus call, gone by then) never answers: with no signal for QUIET_MS, a notification
//   answers null, that's said once, and the monitor ends once nothing is open.
// - No gdbus, no session bus, no notification server, or a call that fails: "unshown", and the log says why once.
// - Only lifecycle notes are logged, never a notification's words or what gdbus printed.

import { type ChildProcess, spawn } from "node:child_process";
import type { Disposable } from "../../events";
import { helperEnv, runProcess } from "../../agents/claudeCode/backend";

// expireMs: how long it shows (0: till it's answered or closed)
export interface Notice { summary: string; body: string; actions: string[]; expireMs: number }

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
const CLOSED = /\borg\.freedesktop\.Notifications\.NotificationClosed \(uint32 (\d+), uint32 (\d+)\)/;
const OPEN = "Open"; // (the action a click on the notification itself is: the default one)
const CALL_MS = 10000; // (Notify that doesn't answer in this long: unshown)
const START_MS = 5000; // (a monitor that says nothing in this long: unshown)
const LINGER_MS = 60000; // (the monitor ends this long after the last notification closed)
const QUIET_MS = 10 * 60000; // (a notification open this long with no signal, or this long after it expired: null)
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
  const hints = `{'desktop-entry': <${gvariantString(APP_ID)}>, 'urgency': <byte 1>}`;
  const expire = Number.isInteger(n.expireMs) && n.expireMs > 0 ? Math.min(n.expireMs, 2 ** 31 - 1) : 0;
  return [gvariantString(APP_NAME), "uint32 0", gvariantString(APP_ID), gvariantString(n.summary), gvariantString(markup(n.body)), actions, hints, `int32 ${expire}`];
}

type Answer = number | null;

// A notification shown: its answer (an action's key, or null: closed), and how long it waits for a signal
interface Open { answer: (key: string | null) => void; quiet: NodeJS.Timeout; heard: boolean }

interface Monitor { child: ChildProcess; ready: Promise<string | null> } // (ready: null once it said its first line, else why not)

export class DesktopNotifications implements Notices {
  private monitor: Monitor | undefined;
  private readonly open = new Map<number, Open>(); // (each notification shown, by id)
  private readonly early = new Map<number, string | null>(); // (an answer heard for an id not known yet, while a Notify is on its way)
  private calling = 0; // (Notify calls on their way)
  private linger: NodeJS.Timeout | undefined;
  private readonly aborts = new Set<AbortController>();
  private said = false;
  private saidQuiet = false;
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
        const open = this.open.get(shown);
        if (open) clearTimeout(open.quiet);
        this.open.delete(shown);
        resolve(this.answerOf(n, key));
        this.idle();
      };
      if (this.early.has(shown)) answered(this.early.get(shown)!);
      else if (!this.monitor) answered(null); // (the monitor ended while Notify was on its way: no answer can come)
      else this.open.set(shown, { answer: answered, quiet: this.quietTimer(shown), heard: false });
      if (!this.calling) this.early.clear();
    });
  }

  // QUIET_MS with no signal for it (or after it expired): it answers null; with none ever heard, that's said once (the
  // server sends its signals elsewhere), and the monitor ends now if nothing else is open
  private quietTimer(id: number): NodeJS.Timeout {
    return setTimeout(() => {
      const open = this.open.get(id);
      if (!open || this.disposed) return;
      if (!open.heard && !this.saidQuiet) {
        this.saidQuiet = true;
        this.log("The notification server sent nothing back for 10 minutes: a desktop notification's buttons may not answer here");
      }
      open.answer(null);
      clearTimeout(this.linger);
      this.linger = undefined;
      if (!this.calling && !this.open.size) this.stop();
    }, QUIET_MS);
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
    for (const open of [...this.open.values()]) open.answer(null);
    this.open.clear();
    this.early.clear();
  }

  // What an action's key answers: its index (default: Open's, the last one so called: the Notifier's own Open comes
  // after a question's options, one of which may be called Open too), or null (closed, or a key it doesn't have)
  private answerOf(n: Notice, key: string | null): Answer {
    if (key === null) return null;
    if (key === "default") {
      const open = n.actions.lastIndexOf(OPEN);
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

  // A line of the monitor's: an answer to a notification shown, or to one whose id Notify hasn't given yet. Closed by
  // you (2) or by a program (3): null; expired (1, or an undefined reason, 4): still open
  private heard(text: string): void {
    const invoked = ACTION_INVOKED.exec(text);
    const closed = invoked ? null : CLOSED.exec(text);
    if (!invoked && !closed) return;
    const id = Number((invoked ?? closed)![1]);
    const expired = !!closed && closed[2] !== "2" && closed[2] !== "3";
    const key = invoked ? invoked[2] : null;
    const open = this.open.get(id);
    if (open && expired) {
      open.heard = true;
      clearTimeout(open.quiet);
      open.quiet = this.quietTimer(id);
    } else if (open) open.answer(key);
    else if (!expired && this.calling && !this.early.has(id) && this.early.size < EARLY_MAX) this.early.set(id, key);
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
    for (const open of [...this.open.values()]) open.answer(null);
  }
}
