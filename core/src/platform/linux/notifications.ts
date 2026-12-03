// The desktop's notifications: org.freedesktop.Notifications on the session bus (Plasma's, GNOME's, any notification
// server's), through gdbus (no D-Bus library: the core has no dependencies), as lock.ts watches the screen's lock. The
// app shows one when a chat needs you and none of its windows has the focus (AppHost.message): the toast VS Code would
// show, its buttons the notification's actions, in the same order and with the same words.
//
// - Notify: gdbus call, its arguments in GVariant's text format with their types, so it needs no introspection. The
//   summary is plain text; the body is markup, so &, < and > are escaped. Normal urgency, as the Plasma widget's
//   notifications: none goes over Do Not Disturb. It expires after the time its toast would have (expireMs; 0 never).
//   Its icon is the app's, by the name the rpm installs it under in hicolor (talpy-den, its desktop file's Icon), when
//   an icon of that name is in a hicolor folder of the data folders (looked for once, as the first one is shown); else
//   none (the app run from a checkout, with no rpm installed): a name no icon has shows as a blank page (release 4: the
//   app's id, org.wzaielamri.talpyden.app, was given, which no icon is named). Its desktop-entry hint names the desktop
//   file, which the server takes the app's name and its own small icon from.
// - Answers: one gdbus monitor (gdbusMonitor.ts followMonitor: under setpriv --pdeathsig when it can, in the helpers'
//   environment) follows the server's ActionInvoked and NotificationClosed while any notification is open (and a
//   minute after the last one closed, for the next). It's started, and its first line read, before Notify is called,
//   so a click in the first instant isn't missed; a signal heard before Notify's answer gave the id is kept for it.
//   Closed by you or by a program: null. Expired (reason 1, or 4): not dismissed, as VS Code's toast goes into its
//   notification centre: it stays open, its actions answer from the desktop's history, the last EXPIRED_KEPT of them
//   in the order their expiries came, one heard before Notify's answer too (an older one answers null). An id the server gives again while one of it is open (its ids started over): the
//   older answers null.
//   The servers this targets (Plasma, GNOME) send those signals to every listener; one that sends them only to the
//   program that called Notify (gdbus call, gone by then) never answers: till the server has been heard (any signal
//   of its), a notification with no signal for QUIET_MS answers null, that's said once, and the monitor ends once
//   nothing is open.
// - No gdbus, no session bus, no notification server, or a call that fails: "unshown", and the log says why once.
// - Only lifecycle notes are logged, never a notification's words or what gdbus printed.

import type { Disposable } from "../../events";
import * as fs from "node:fs";
import * as path from "node:path";
import { helperEnv, runProcess } from "../../agents/claudeCode/backend";
import { followMonitor } from "./gdbusMonitor";
import { dataDirs } from "./xdg";

// expireMs: how long it shows (0: till it's answered or closed)
export interface Notice { summary: string; body: string; actions: string[]; expireMs: number }

// show: the action clicked (its index); null: closed or expired; "unshown": no notification server, no gdbus, or the
// call failed
export interface Notices extends Disposable { show(n: Notice): Promise<number | null | "unshown"> }

const APP_NAME = "Talpy Den";
const APP_ID = "org.wzaielamri.talpyden.app"; // (its desktop file's name: the app's id)
const ICON = "talpy-den"; // (the app's icon, as the rpm installs it in hicolor: app/electron-builder.yml)
const SERVER = ["--session", "--dest", "org.freedesktop.Notifications", "--object-path", "/org/freedesktop/Notifications"];
const NOTIFY = ["call", ...SERVER, "--method", "org.freedesktop.Notifications.Notify"];
const MONITORED = SERVER; // (gdbus monitor's arguments after "monitor")
const ID = /^\(uint32 (\d+),\)$/;
const ACTION_INVOKED = /\borg\.freedesktop\.Notifications\.ActionInvoked \(uint32 (\d+), '([^'\\]*)'\)/;
const CLOSED = /\borg\.freedesktop\.Notifications\.NotificationClosed \(uint32 (\d+), uint32 (\d+)\)/;
const OPEN = "Open"; // (the action a click on the notification itself is: the default one)
const CALL_MS = 10000; // (Notify that doesn't answer in this long: unshown)
const START_MS = 5000; // (a monitor that says nothing in this long: unshown)
const LINGER_MS = 60000; // (the monitor ends this long after the last notification closed)
const QUIET_MS = 10 * 60000; // (a notification open this long with no signal while the server's never been heard: null)
const EXPIRED_KEPT = 50; // (expired notifications kept answerable from the desktop's history: the newest)
const EARLY_MAX = 64; // (signals of ids not known yet, kept while a Notify is on its way)

// A GVariant text-format string: quoted, \ and ' escaped
export function gvariantString(s: string): string {
  return `'${s.replace(/\\/g, "\\\\").replace(/'/g, "\\'")}'`;
}

// (the notification spec's body markup: text as it reads)
const markup = (s: string): string => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

// The app's icon's name when an icon has it: in a size's folder of hicolor in one of the data folders, as the icon
// theme spec looks for one (none: "")
export async function appIcon(env: Readonly<NodeJS.ProcessEnv>): Promise<string> {
  for (const dir of dataDirs(env)) {
    const hicolor = path.join(dir, "icons", "hicolor");
    const sizes = await fs.promises.readdir(hicolor).catch(() => [] as string[]);
    for (const size of sizes) {
      for (const ext of [".png", ".svg"]) {
        if (await fs.promises.access(path.join(hicolor, size, "apps", ICON + ext)).then(() => true, () => false)) return ICON;
      }
    }
  }
  return "";
}

// Notify's arguments after the method: app name, replaces_id, icon, summary, body, actions, hints, timeout
function notifyArgs(n: Notice, icon: string): string[] {
  const keys = n.actions.flatMap((title, i) => [String(i), title]);
  if (n.actions.includes(OPEN)) keys.push("default", "");
  const actions = keys.length ? `[${keys.map(gvariantString).join(", ")}]` : "@as []";
  const hints = `{'desktop-entry': <${gvariantString(APP_ID)}>, 'urgency': <byte 1>}`;
  const expire = Number.isInteger(n.expireMs) && n.expireMs > 0 ? Math.min(n.expireMs, 2 ** 31 - 1) : 0;
  return [gvariantString(APP_NAME), "uint32 0", gvariantString(icon), gvariantString(n.summary), gvariantString(markup(n.body)), actions, hints, `int32 ${expire}`];
}

type Answer = number | null;

// A notification shown: its answer (an action's key, or null: closed), how long it waits for a signal (none once the
// server's been heard), and when it expired (0: not yet)
interface Open { answer: (key: string | null) => void; quiet: NodeJS.Timeout | undefined; expired: number }

interface Monitor { stop(): void; ready: Promise<string | null> } // (ready: null once it said its first line, else why not)

export class DesktopNotifications implements Notices {
  private monitor: Monitor | undefined;
  private readonly open = new Map<number, Open>(); // (each notification shown, by id)
  private readonly early = new Map<number, string | null>(); // (an answer heard for an id not known yet, while a Notify is on its way)
  private readonly earlyExpired = new Map<number, number>(); // (and an expiry heard so: its place among the expired, taken as it's heard)
  private calling = 0; // (Notify calls on their way)
  private linger: NodeJS.Timeout | undefined;
  private readonly aborts = new Set<AbortController>();
  private said = false;
  private saidQuiet = false;
  private serverHeard = false; // (a signal of the server's heard: it sends them to every listener)
  private expiries = 0; // (the order expired ones came in)
  private disposed = false;
  private icon: Promise<string> | undefined; // (the app's icon's name, looked for as the first notification is shown)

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
      if (!this.calling) this.forgetEarly();
      // (not shown: a monitor nothing waits on ends now)
      if (id === "unshown" && !this.calling && !this.open.size) this.stop();
      else this.idle();
      return id;
    }
    const shown = id;
    // (an id given again while one of it is open: the server's ids started over, and the older one is gone)
    this.open.get(shown)?.answer(null);
    return new Promise<Answer>((resolve) => {
      const answered = (key: string | null) => {
        if (this.open.get(shown) === entry) {
          clearTimeout(entry.quiet);
          this.open.delete(shown);
        }
        resolve(this.answerOf(n, key));
        this.idle();
      };
      const entry: Open = { answer: answered, quiet: undefined, expired: 0 };
      if (this.early.has(shown)) answered(this.early.get(shown)!);
      else if (!this.monitor) answered(null); // (the monitor ended while Notify was on its way: no answer can come)
      else {
        this.open.set(shown, entry);
        entry.quiet = this.quietTimer(shown, entry);
        const place = this.earlyExpired.get(shown);
        if (place !== undefined) { // (its place as the expiry came, not as Notify's answer did: answers come in any order)
          entry.expired = place;
          this.keepExpired();
        }
      }
      if (!this.calling) this.forgetEarly();
    });
  }

  // QUIET_MS with no signal for it while the server's never been heard: it answers null, that's said once (the server
  // sends its signals elsewhere), and the monitor ends now if nothing else is open. None once the server's been heard
  private quietTimer(id: number, entry: Open): NodeJS.Timeout | undefined {
    if (this.serverHeard) return undefined;
    return setTimeout(() => {
      if (this.open.get(id) !== entry || this.disposed) return;
      if (!this.saidQuiet) {
        this.saidQuiet = true;
        this.log("The notification server sent nothing back for 10 minutes: a desktop notification's buttons may not answer here");
      }
      entry.answer(null);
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
    this.icon ??= appIcon(this.env);
    const icon = await this.icon;
    if (this.disposed) return null;
    const r = await runProcess(this.gdbus, [...NOTIFY, ...notifyArgs(n, icon)], { env: this.env, timeoutMs: CALL_MS, signal: abort.signal });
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
    this.forgetEarly();
  }

  private forgetEarly(): void {
    this.early.clear();
    this.earlyExpired.clear();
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
    let stopped = false;
    let following: { stop(): void } | undefined;
    const monitor: Monitor = {
      stop: () => {
        stopped = true;
        following?.stop();
      },
      ready: new Promise((r) => (ready = r)),
    };
    this.monitor = monitor;
    const starting = setTimeout(() => {
      ready("gdbus monitor said nothing");
      this.ended(monitor);
    }, START_MS);
    const started = (why: string | null) => {
      clearTimeout(starting);
      ready(why);
    };
    following = followMonitor(this.gdbus, MONITORED, {
      line: (text) => {
        started(null); // (its first line: it follows the server's signals)
        this.heard(text);
      },
      failed: (why) => {
        started(why);
        this.ended(monitor);
      },
      ended: () => {
        started("gdbus monitor ended");
        this.ended(monitor);
      },
    }, helperEnv(this.env));
    if (stopped) following.stop();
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
    this.heardServer();
    const open = this.open.get(id);
    if (open && expired) {
      if (!open.expired) open.expired = ++this.expiries;
      this.keepExpired();
    } else if (open) open.answer(key);
    else if (this.calling && !this.early.has(id) && this.early.size + this.earlyExpired.size < EARLY_MAX) {
      if (!expired) this.early.set(id, key);
      else if (!this.earlyExpired.has(id)) this.earlyExpired.set(id, ++this.expiries);
    }
  }

  // The server sends its signals to every listener: no notification waits QUIET_MS for one any more
  private heardServer(): void {
    if (this.serverHeard) return;
    this.serverHeard = true;
    for (const open of this.open.values()) {
      clearTimeout(open.quiet);
      open.quiet = undefined;
    }
  }

  // The newest EXPIRED_KEPT expired notifications stay answerable; an older one answers null
  private keepExpired(): void {
    const expired = [...this.open.values()].filter((o) => o.expired).sort((a, b) => a.expired - b.expired);
    for (const open of expired.slice(0, Math.max(0, expired.length - EXPIRED_KEPT))) open.answer(null);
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
    monitor?.stop();
  }

  // The monitor ended (or never started): the notifications still open can't hear their answer any more
  private ended(monitor: Monitor): void {
    if (this.monitor !== monitor) return;
    this.stop();
    for (const open of [...this.open.values()]) open.answer(null);
  }
}
