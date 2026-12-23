// The desktop's notifications: org.freedesktop.Notifications on the session bus (Plasma's, GNOME's, any notification
// server's). The app shows one when a chat needs you and none of its windows has the focus (AppHost.message,
// AppHost.notice): the toast VS Code would show, its buttons the notification's actions, in the same order and with the
// same words.
//
// - Notify: on a connection of the app's own (dbus.ts SessionBus, opened as the first one is shown, and kept while one
//   is open and a minute after the last closed), since its words (a chat's name, the command it asks about) are nobody
//   else's: a program's command line can be read by every user of the computer while it runs. A server that isn't
//   there yet and that the bus can start is started first. Only where that connection can't be opened (said once by
//   SessionBus): gdbus call (no D-Bus library: the core has no dependencies), as lock.ts watches the screen's lock,
//   its arguments in GVariant's text format with their types, so it needs no introspection. The calls with no words
//   (GetCapabilities, CloseNotification) are gdbus's always.
// - The summary is plain text; the body is markup, so &, < and > are escaped. Normal urgency, as the Plasma widget's
//   notifications: none goes over Do Not Disturb. It expires after the time its toast would have (expireMs; 0 never).
//   Its icon is the app's, by the name the rpm installs it under in hicolor (talpy-den, its desktop file's Icon), when
//   an icon of that name is in a hicolor folder of the data folders (looked for once, as the first one is shown); else
//   none (the app run from a checkout, with no rpm installed): a name no icon has shows as a blank page (as the app's
//   id, org.wzaielamri.talpyden.app, once did, which no icon is named). A notification given an icon of its own
//   (Notice.icon: Talpy in a pose, a picture's path) has it instead, as a file:// URI, as the Plasma widget's
//   notifications have theirs. Its desktop-entry hint names the desktop file, which the server takes the app's name and
//   its own small icon from.
// - One per key (Notice.key: a chat's): a new one with the key of one still open takes its place, and the older one's
//   answer is null (its buttons answer nothing). While the older one still shows (not expired), the new one replaces it
//   where it is (replaces_id); once it expired into the desktop's history, it's closed and the new one shows anew
//   (Plasma replaces one in its history there, with no popup: a chat's next notification would go unseen). One still on
//   its way when a newer one of its key (or close) came is closed as soon as Notify gives its id. The signals of an id
//   replaced or closed so are the older one's, ignored till a Notify gives that id again.
// - close(key): the notification of key closed (CloseNotification), its answer null. As the app quits (atExit), or
//   once these notifications ended, through a gdbus of its own that the process's end doesn't end (detached), so the
//   close still reaches the server. Their end (dispose: the app quitting, the core's agentNotices.ts as a window comes,
//   or as the last chat at work finished) cuts off no notification and no close on its way: a close goes to its end (an
//   expired one closed as its key's next came too), and a show begun before the end still gets to Notify (what tells of
//   a chat that finished, its host let go in the next microtask), unless it was closed meanwhile (a waiting one, as
//   agentNotices.ts ends: its buttons would answer nothing); one closed while Notify was on its way is closed as its id
//   comes.
// - KDE's reply field (Notice.reply): where the server says it has inline-reply (GetCapabilities, asked once it's
//   first wanted, and again only after a call that failed), the notification has an inline-reply action ("Reply") with
//   the field's placeholder and its button's text and icon as hints, in place of the action it stands in for (instead);
//   what's typed comes back as {reply}. The server sends the reply to the connection that called Notify alone (Plasma's
//   NotificationReplied is a signal sent to that connection: a gdbus call's, gone by then, would never hear it; one sent
//   to all, as swaync sends it, is taken for a notification open through the app's own connection). Shown through gdbus:
//   the field isn't there and its action is, as with a server without inline-reply. The reply's text is never logged.
// - Answers: those of one shown on the app's own connection (the actions, closed, the reply) come from it, in the order
//   the server sent them (one read with Notify's return, before its await goes on, kept for it); the server gone from
//   the bus (a new owner of its name), or the connection closed: those still open answer null. Those of one shown
//   through gdbus from one gdbus monitor (gdbusMonitor.ts followMonitor: under setpriv --pdeathsig when it can, in the
//   helpers' environment), which follows the server's ActionInvoked and NotificationClosed while one shown so is open
//   (and a minute after the last one closed, for the next). It's started, and its first line read, before Notify is
//   called, so a click in the first instant isn't missed; a signal heard before Notify's answer gave the id is kept for
//   it. Closed by you or by a program: null. Expired (reason 1, or 4): not dismissed, as VS Code's toast goes
//   into its notification centre: it stays open, its actions answer from the desktop's history, the last EXPIRED_KEPT
//   of them in the order their expiries came, one heard before Notify's answer too (an older one answers null). An id
//   the server gives again while one of it is open (its ids started over): the older answers null.
//   The servers this targets (Plasma, GNOME) send those signals to every listener; one that sends them only to the
//   program that called Notify never answers one shown through gdbus (its call gone by then): till the server has been
//   heard (any signal of its), a notification with no signal for QUIET_MS answers null, that's said once, and the way
//   its answers come ends once nothing is open.
// - No notification server, no session bus (nor a gdbus that reaches it), or a call that fails: "unshown", and the log
//   says why once.
// - Only lifecycle notes are logged, never a notification's words, a reply's, or what gdbus printed.

import type { Disposable } from "../../events";
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import * as fs from "node:fs";
import * as path from "node:path";
import { pathToFileURL } from "node:url";
import { helperEnv, runProcess } from "../../agents/claudeCode/backend";
import { BUS, type BusMessage, BusVariant, SessionBus, type WireValue } from "./dbus";
import { followMonitor } from "./gdbusMonitor";
import { dataDirs } from "./xdg";

// expireMs: how long it shows (0: till it's answered or closed); key: one open at a time of it (a chat's); icon: a
// picture's absolute path in place of the app's icon; reply: KDE's reply field's placeholder and button, standing in
// for the action at index instead (left out while the field shows); open: the action at that index is Talpy Den's own
// Open, which a click on the notification itself answers too (the default action; none without it, whatever the
// buttons are called: an agent's option may be called Open)
export interface Notice {
  summary: string; body: string; actions: string[]; expireMs: number;
  key?: string;
  open?: number;
  icon?: string;
  reply?: { placeholder: string; submit: string; instead?: number };
}

// What a notification answered: the action clicked (its index), what was typed in its reply field, null (closed,
// replaced, or expired from the history), or "unshown" (no notification server, no gdbus, or the call failed)
export type NoticeShown = number | null | "unshown" | { reply: string };

// close: the notification of a key closed, if one is open (its answer null; atExit: the process, or these notifications,
// end next: see the top);
// inlineReply: whether the server has KDE's reply field
export interface Notices extends Disposable {
  show(n: Notice): Promise<NoticeShown>;
  close(key: string, atExit?: boolean): void;
  inlineReply(): Promise<boolean>;
}

const APP_NAME = "Talpy Den";
const APP_ID = "org.wzaielamri.talpyden.app"; // (its desktop file's name: the app's id)
const ICON = "talpy-den"; // (the app's icon, as the rpm installs it in hicolor: app/electron-builder.yml)
const SERVER_NAME = "org.freedesktop.Notifications";
const SERVER_PATH = "/org/freedesktop/Notifications";
const SERVER = ["--session", "--dest", SERVER_NAME, "--object-path", SERVER_PATH];
const METHOD = (name: string) => ["call", ...SERVER, "--method", `${SERVER_NAME}.${name}`];
const MONITORED = SERVER; // (gdbus monitor's arguments after "monitor")
const ID = /^\(uint32 (\d+),\)$/;
// (a signal's line from its start: another's own words, quoted in one of its signals, aren't a signal)
const ACTION_INVOKED = /^\/org\/freedesktop\/Notifications: org\.freedesktop\.Notifications\.ActionInvoked \(uint32 (\d+), '([^'\\]*)'\)$/;
const CLOSED = /^\/org\/freedesktop\/Notifications: org\.freedesktop\.Notifications\.NotificationClosed \(uint32 (\d+), uint32 (\d+)\)$/;
// (gdbus monitor's word of the server's name changing hands: its owner, or none)
const OWNER = /^The name org\.freedesktop\.Notifications (?:is owned by (\S+)|does not have an owner)$/;
const INLINE_REPLY = "inline-reply"; // (the reply field's action key and the capability, as KDE's KNotification sends them)
const REPLY_LABEL = "Reply"; // (the reply field's own button, which opens it: the widget's)
const REPLY_ICON = "document-send"; // (its Send button's icon: the widget's)
const CALL_MS = 10000; // (Notify that doesn't answer in this long: unshown)
const START_MS = 5000; // (a monitor that says nothing in this long: unshown)
const LINGER_MS = 60000; // (the monitor, and the app's own connection, end this long after the last notification closed)
const QUIET_MS = 10 * 60000; // (a notification open this long with no signal while the server's never been heard: null)
const EXPIRED_KEPT = 50; // (expired notifications kept answerable from the desktop's history: the newest)
const EARLY_MAX = 64; // (signals of ids not known yet, kept while a Notify is on its way; and ids replaced or closed)

// A GVariant text-format string: quoted, \ and ' escaped
export function gvariantString(s: string): string {
  return `'${s.replace(/\\/g, "\\\\").replace(/'/g, "\\'")}'`;
}

// (the notification spec's body markup: text as it reads)
const markup = (s: string): string => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
// (a button's words and the reply field's placeholder, which Plasma draws as rich text where they look like it: each <
// followed by a zero-width space, as the Plasma widget's plainLabel, so a chat's name or a question's option shows as
// written, and no markup in it is read: an <img> fetched its address as the notification popped up)
const plainLabel = (s: string): string => s.replace(/</g, "<\u200b");
// (a chat's name, a command: their control characters as spaces, a new line kept, as the phone's texts have them; a NUL
// can't be in gdbus's arguments, nor in a D-Bus string, so the notification wouldn't show at all)
const plain = (s: string): string => s.replace(/[\u0000-\u0009\u000b-\u001f\u007f-\u009f]/g, " ");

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

// Notify's arguments, after the app's name: replaces_id, the icon, summary, body, actions (their keys and titles, in
// turn), hints (name, type, value) and the timeout
interface NotifyCall {
  replaces: number; icon: string; summary: string; body: string; actions: string[]; hints: [string, "s" | "y", string | number][]; expire: number;
}

// (word: the notification's own, in its buttons' keys: any program, a sandboxed one too, can put a notification of its
// own in place of one by its id, which it can guess; a click on that one's button never answers this one's.
// field: KDE's reply field shows, in place of the action it stands in for)
function notifyCall(n: Notice, word: string, appIconName: string, replaces: number, field: boolean): NotifyCall {
  const instead = field ? n.reply?.instead : undefined;
  const actions = n.actions.flatMap((title, i) => (i === instead ? [] : [`${word}-${i}`, plainLabel(plain(title))]));
  const hints: NotifyCall["hints"] = [["desktop-entry", "s", APP_ID], ["urgency", "y", 1]];
  if (field && n.reply) {
    actions.push(INLINE_REPLY, REPLY_LABEL);
    hints.push(["x-kde-reply-placeholder-text", "s", plainLabel(plain(n.reply.placeholder))],
               ["x-kde-reply-submit-button-text", "s", plain(n.reply.submit)], ["x-kde-reply-submit-button-icon-name", "s", REPLY_ICON]);
  }
  if (openOf(n) !== null) actions.push("default", "");
  const expire = Number.isInteger(n.expireMs) && n.expireMs > 0 ? Math.min(n.expireMs, 2 ** 31 - 1) : 0;
  const icon = n.icon ? pathToFileURL(n.icon).href : appIconName;
  return { replaces, icon, summary: plain(n.summary), body: markup(plain(n.body)), actions, hints, expire };
}

// The action a click on the notification itself answers: its own Open's index, one the actions have (else none)
function openOf(n: Notice): number | null {
  return Number.isInteger(n.open) && n.open! >= 0 && n.open! < n.actions.length ? n.open! : null;
}

// As gdbus call takes them: GVariant's text format
function gdbusArgs(c: NotifyCall): string[] {
  const actions = c.actions.length ? `[${c.actions.map(gvariantString).join(", ")}]` : "@as []";
  const hints = `{${c.hints.map(([name, type, v]) => `${gvariantString(name)}: <${type === "y" ? `byte ${v}` : gvariantString(String(v))}>`).join(", ")}}`;
  return [gvariantString(APP_NAME), `uint32 ${c.replaces}`, gvariantString(c.icon), gvariantString(c.summary), gvariantString(c.body), actions, hints, `int32 ${c.expire}`];
}

// As the app's own connection writes them (susssasa{sv}i)
function busBody(c: NotifyCall): WireValue[] {
  const hints = new Map<string, WireValue>(c.hints.map(([name, type, v]) => [name, new BusVariant(type, v)]));
  return [APP_NAME, c.replaces, c.icon, c.summary, c.body, c.actions, hints, c.expire];
}

// A signal of the server's about one of its notifications: an action invoked (its key), closed (its reason), or the
// reply field's text (toAll: a reply the server sent to every listener, not to this connection alone)
interface Heard { id: number; action?: string; closed?: number; reply?: string; toAll?: true }

// Which way a notification was shown, and its answers come: gdbus (call, and the monitor), or the app's own connection
type Via = "gdbus" | "bus";

// The notification server's name on the bus: one that isn't there yet but the bus can start (D-Bus activation) is
// started first, as a call to it would start it (null: none)
async function serverOn(bus: SessionBus): Promise<string | null> {
  const owner = await bus.nameOwner(SERVER_NAME);
  if (owner) return owner;
  const started = await bus.call(BUS.name, BUS.path, BUS.iface, "StartServiceByName", "su", [SERVER_NAME, 0], CALL_MS);
  return started.type === "return" ? bus.nameOwner(SERVER_NAME) : null;
}

// The app's own connection to the session bus: Notify is called on it, and the server's signals come to it
// (ActionInvoked and NotificationClosed, which it sends to all, through match rules for its owner's;
// NotificationReplied, which Plasma sends to this connection alone, and another server, as swaync, to all: such a one
// is taken only for a notification open through this connection). Its server leaving the bus (its name's owner
// changed), or the connection closing: ended
class OwnBus {
  private constructor(private readonly bus: SessionBus) {}

  // "no bus": no session bus to connect to (said once, by SessionBus.connect); "no server": no notification server on it
  static async open(connect: typeof SessionBus.connect, env: Readonly<NodeJS.ProcessEnv>, log: (m: string) => void, heard: (h: Heard) => void,
                    ended: () => void): Promise<OwnBus | "no bus" | "no server"> {
    const bus = await connect(env, log);
    if (!bus) return "no bus";
    const owner = await serverOn(bus).catch(() => null);
    if (!owner) {
      bus.dispose();
      return "no server";
    }
    const signal = (member: string, signature: string, of: (m: BusMessage) => Heard) =>
      bus.onSignal({ sender: owner, iface: SERVER_NAME, member }, (m) => {
        if (m.signature === signature && typeof m.body[0] === "number") heard(of(m));
      });
    signal("ActionInvoked", "us", (m) => ({ id: m.body[0] as number, action: m.body[1] as string }));
    signal("NotificationClosed", "uu", (m) => ({ id: m.body[0] as number, closed: m.body[1] as number }));
    // (Plasma sends a reply to this connection alone; a server that sends it to all, as swaync does: toAll)
    signal("NotificationReplied", "us", (m) => ({
      id: m.body[0] as number, reply: m.body[1] as string, ...(m.destination === bus.uniqueName ? {} : { toAll: true as const }),
    }));
    // (only the bus itself can send as org.freedesktop.DBus)
    bus.onSignal({ sender: BUS.name, iface: BUS.iface, member: "NameOwnerChanged", arg0: SERVER_NAME }, ended);
    bus.onDidClose(ended);
    return new OwnBus(bus);
  }

  // The notification's id; null: no answer, or an error
  async notify(c: NotifyCall): Promise<number | null> {
    try {
      const r = await this.bus.call(SERVER_NAME, SERVER_PATH, SERVER_NAME, "Notify", "susssasa{sv}i", busBody(c), CALL_MS);
      return r.type === "return" && r.signature === "u" && typeof r.body[0] === "number" ? r.body[0] : null;
    } catch {
      return null;
    }
  }

  dispose(): void {
    this.bus.dispose();
  }
}

// A notification shown: its answer (an action's key, or null: closed; reply: the reply field's text), how long it
// waits for a signal (none once the server's been heard), when it expired (0: not yet), and which way it was shown
interface Open { answer: (key: string | null, reply?: string) => void; quiet: NodeJS.Timeout | undefined; expired: number; via: Via }

// An answer heard before Notify gave its id: an action's key (null: closed), or the reply field's text
interface Early { key: string | null; reply?: string }

// A notification of a key, from show() on: its id and its Open once Notify gave it; dropped: closed, or a newer one
// of its key came, while it was on its way
interface Keyed { id?: number; open?: Open; dropped?: boolean }

// (ready: null once it said its first line, else why not; owner: the server's bus name it last said, null for none,
// undefined till it says)
interface Monitor { stop(): void; ready: Promise<string | null>; owner?: string | null }

// The app's own connection, while it's wanted: ready once it's open (null: it couldn't be; "no server": no notification
// server on the bus), up once it is
interface Channel { ready: Promise<OwnBus | "no server" | null>; up?: OwnBus }

export class DesktopNotifications implements Notices {
  private monitor: Monitor | undefined;
  private channel: Channel | undefined;
  private noBus = false; // (no session bus to connect to: shown through gdbus, with no reply field)
  private readonly open = new Map<number, Open>(); // (each notification shown, by id)
  private readonly keyed = new Map<string, Keyed>(); // (the last notification shown of each key, while it's open)
  private readonly replaced = new Set<number>(); // (ids replaced or closed: their signals are the older one's)
  // (an answer heard one way for an id not known yet, while a Notify is on its way; and an expiry heard so: its place
  // among the expired, taken as it's heard. The app's own connection reads Notify's return and the signals after it
  // in one go, before the return's await goes on)
  private readonly early: Record<Via, Map<number, Early>> = { gdbus: new Map(), bus: new Map() };
  private readonly earlyExpired: Record<Via, Map<number, number>> = { gdbus: new Map(), bus: new Map() };
  private calling = 0; // (Notify calls on their way)
  private linger: NodeJS.Timeout | undefined;
  private readonly aborts = new Set<AbortController>();
  private said = false;
  private saidQuiet = false;
  private serverHeard = false; // (a signal of the server's heard: it sends them to every listener)
  private expiries = 0; // (the order expired ones came in)
  private disposed = false;
  private icon: Promise<string> | undefined; // (the app's icon's name, looked for as the first notification is shown)
  private capabilities: Promise<boolean> | undefined; // (whether the server has inline-reply, asked once)

  // (connect: the app's own connection's)
  constructor(private readonly env: Readonly<NodeJS.ProcessEnv>, private readonly log: (m: string) => void, private readonly gdbus = "gdbus",
              private readonly connect: typeof SessionBus.connect = SessionBus.connect) {}

  async show(n: Notice): Promise<NoticeShown> {
    if (this.disposed) return "unshown";
    this.calling++;
    clearTimeout(this.linger);
    this.linger = undefined;
    const keyed: Keyed = {};
    const word = randomBytes(8).toString("hex");
    let shown: { id: number; via: Via } | "unshown" | null;
    try {
      const replaces = n.key === undefined ? 0 : this.supersede(n.key, keyed);
      shown = await this.notify(n, word, keyed, replaces);
    } finally {
      this.calling--;
      if (this.disposed && !this.calling) this.closeChannel(); // (kept past the end for this one: see dispose)
    }
    if (this.disposed) {
      // (shown as they ended: closed now its id came, if it was closed meanwhile)
      if (shown !== null && shown !== "unshown" && keyed.dropped) this.closeId(shown.id, true);
      return null;
    }
    if (shown === null || shown === "unshown") {
      if (n.key !== undefined && this.keyed.get(n.key) === keyed) this.keyed.delete(n.key);
      if (!this.calling) this.forgetEarly();
      // (not shown: a monitor nothing waits on ends now)
      if (shown === "unshown" && !this.calling) this.stopUnused();
      else this.idle();
      return shown;
    }
    const { id, via } = shown;
    this.replaced.delete(id); // (its signals from now on are this one's)
    // (an id given again while one of it is open: the server's ids started over, and the older one is gone)
    this.open.get(id)?.answer(null);
    return new Promise<NoticeShown>((resolve) => {
      const answered = (key: string | null, reply?: string) => {
        if (this.open.get(id) === entry) {
          clearTimeout(entry.quiet);
          this.open.delete(id);
        }
        if (n.key !== undefined && this.keyed.get(n.key) === keyed) this.keyed.delete(n.key);
        resolve(reply === undefined ? this.answerOf(n, word, key) : { reply });
        this.idle();
      };
      const entry: Open = { answer: answered, quiet: undefined, expired: 0, via };
      const early = this.early[via].get(id);
      if (keyed.dropped) { // (closed, or a newer one of its key came, while it was on its way)
        this.closeId(id);
        answered(null);
      } else if (early) answered(early.key, early.reply);
      else if (!this.following(via)) answered(null); // (its answers' way ended while Notify was on its way: none can come)
      else {
        this.open.set(id, entry);
        keyed.id = id;
        keyed.open = entry;
        entry.quiet = this.quietTimer(id, entry);
        const place = this.earlyExpired[via].get(id);
        if (place !== undefined) { // (its place as the expiry came, not as Notify's answer did: answers come in any order)
          entry.expired = place;
          this.keepExpired();
        }
      }
      if (!this.calling) this.forgetEarly();
      // (show cleared the linger both ways share: the other way, with nothing open through it, gets its own again)
      this.idle();
    });
  }

  close(key: string, atExit = false): void {
    const last = this.keyed.get(key);
    if (!last) return;
    this.keyed.delete(key);
    if (!last.open) {
      last.dropped = true; // (closed as its id comes)
      return;
    }
    this.closeId(last.id!, atExit);
    last.open.answer(null);
  }

  // Whether the server has KDE's reply field: GetCapabilities, asked once (a call that failed: asked again the next
  // time)
  inlineReply(): Promise<boolean> {
    this.capabilities ??= this.askCapabilities();
    return this.capabilities;
  }

  private async askCapabilities(): Promise<boolean> {
    if (this.disposed) return false;
    const abort = new AbortController();
    this.aborts.add(abort);
    const r = await runProcess(this.gdbus, METHOD("GetCapabilities"), { env: this.env, timeoutMs: CALL_MS, signal: abort.signal });
    this.aborts.delete(abort);
    if (r.code !== 0 || r.spawnError) {
      this.capabilities = undefined;
      return false;
    }
    return r.stdout.includes(`'${INLINE_REPLY}'`);
  }

  // A new notification of key (next) in place of the last one: the id to replace (0: none). The last one answers null
  // at once; still showing, it's replaced where it is; expired into the desktop's history, it's closed (the new one
  // shows anew); still on its way, it's closed as its id comes
  private supersede(key: string, next: Keyed): number {
    const last = this.keyed.get(key);
    this.keyed.set(key, next);
    if (!last) return 0;
    if (!last.open) {
      last.dropped = true;
      return 0;
    }
    const id = last.id!;
    const showing = !last.open.expired;
    this.void(id);
    last.open.answer(null);
    if (showing) return id;
    this.closeId(id);
    return 0;
  }

  // CloseNotification for id, its signals the closed one's from now on; to its end, whatever ends meanwhile (see the top)
  private closeId(id: number, atExit = false): void {
    this.void(id);
    if (atExit || this.disposed) {
      try {
        const child = spawn(this.gdbus, [...METHOD("CloseNotification"), `uint32 ${id}`], { env: helperEnv(this.env), stdio: "ignore", detached: true });
        child.on("error", () => undefined); // (no gdbus: nothing was shown through it)
        child.unref();
      } catch {
        // (nothing more to do)
      }
      return;
    }
    void runProcess(this.gdbus, [...METHOD("CloseNotification"), `uint32 ${id}`], { env: this.env, timeoutMs: CALL_MS });
  }

  // (the newest EARLY_MAX kept)
  private void(id: number): void {
    this.replaced.delete(id);
    this.replaced.add(id);
    if (this.replaced.size > EARLY_MAX) this.replaced.delete(this.replaced.values().next().value!);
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
      if (!this.calling) this.stopUnused();
    }, QUIET_MS);
  }

  // Notify called once the answers are followed: the notification's id and the way it was shown, "unshown", or null
  // (closed before Notify was called, these notifications ended, or as it failed then). Through the app's own
  // connection, with the reply field if the server has it; gdbus where there's none, once the monitor follows the
  // answers. One begun before the end still goes to Notify, its answers not followed (see the top)
  private async notify(n: Notice, word: string, keyed: Keyed, replaces: number): Promise<{ id: number; via: Via } | "unshown" | null> {
    const field = !!n.reply && (await this.inlineReply());
    const channel = await this.ownBus();
    if (channel === "no server") return this.disposed ? null : this.unshown("no notification server answered");
    if (!channel && !this.disposed) {
      const notReady = await this.watching();
      if (notReady !== null && !this.disposed) return this.unshown(notReady);
    }
    this.icon ??= appIcon(this.env);
    const icon = await this.icon;
    if (this.disposed && keyed.dropped) return null;
    const call = notifyCall(n, word, icon, replaces, field && !!channel);
    if (channel) {
      const id = await channel.notify(call);
      if (this.disposed) return id === null ? null : { id, via: "bus" };
      return id === null ? this.unshown("no notification server answered") : { id, via: "bus" };
    }
    const r = await runProcess(this.gdbus, [...METHOD("Notify"), ...gdbusArgs(call)], { env: this.env, timeoutMs: CALL_MS });
    const answer = r.code === 0 && !r.spawnError ? ID.exec(r.stdout.trim()) : null;
    if (this.disposed) return answer ? { id: Number(answer[1]), via: "gdbus" } : null;
    if (r.spawnError) return this.unshown(r.spawnError.code === "ENOENT" ? "no gdbus" : "gdbus didn't start");
    if (!answer) return this.unshown(r.timedOut ? "the notification server didn't answer" : "no notification server answered");
    return { id: Number(answer[1]), via: "gdbus" };
  }

  // The app's own connection, opened if it isn't (null: no session bus to connect to; or "no server")
  private ownBus(): Promise<OwnBus | "no server" | null> {
    if (this.noBus) return Promise.resolve(null);
    if (this.channel) return this.channel.ready;
    const channel: Channel = {
      ready: OwnBus.open(this.connect, this.env, this.log, (h) => this.heard("bus", h), () => this.channelEnded(channel)).then((up) => {
        if (typeof up === "string") {
          if (this.channel === channel) this.channel = undefined;
          if (up === "no server") return up;
          this.noBus = true;
          return null;
        }
        if (this.channel !== channel) {
          up.dispose();
          return null;
        }
        channel.up = up;
        return up;
      }),
    };
    this.channel = channel;
    return channel.ready;
  }

  // The app's own connection closed, or its server left the bus: what's open through it answers null
  private channelEnded(channel: Channel): void {
    if (this.channel !== channel) return;
    this.closeChannel();
    for (const open of [...this.open.values()]) if (open.via === "bus") open.answer(null);
  }

  private closeChannel(): void {
    const channel = this.channel;
    this.channel = undefined;
    channel?.up?.dispose(); // (one still opening: closed as it opens, ownBus)
  }

  // Whether the answers of what's shown that way can still come
  private following(via: Via): boolean {
    return via === "gdbus" ? !!this.monitor : !!this.channel?.up;
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    clearTimeout(this.linger);
    this.linger = undefined;
    for (const abort of this.aborts) abort.abort();
    this.aborts.clear();
    this.stop();
    if (!this.calling) this.closeChannel(); // (one on its way still needs it: closed once it's through, show)
    for (const open of [...this.open.values()]) open.answer(null);
    this.open.clear();
    this.keyed.clear();
    this.forgetEarly();
  }

  private forgetEarly(): void {
    for (const via of ["gdbus", "bus"] as const) {
      this.early[via].clear();
      this.earlyExpired[via].clear();
    }
  }

  // What an action's key answers: its index (default, whose key is the spec's: the notice's own Open's, never a button's
  // that's only called so), or null (closed, or a key it doesn't have: its word's another's)
  private answerOf(n: Notice, word: string, key: string | null): number | null {
    if (key === null) return null;
    if (key === "default") return openOf(n);
    const index = key.startsWith(`${word}-`) && /^\d+$/.test(key.slice(word.length + 1)) ? Number(key.slice(word.length + 1)) : -1;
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
        started("gdbus monitor ended"); // (stopped before its first line: nothing waits for it any more)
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
        this.line(text, monitor);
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

  // A line of the monitor's: an action invoked, a notification closed, or the server's name changing hands
  private line(text: string, monitor: Monitor): void {
    const owner = OWNER.exec(text);
    if (owner) {
      const was = monitor.owner;
      monitor.owner = owner[1] ?? null;
      if (typeof was === "string" && monitor.owner !== was && this.monitor === monitor) this.serverGone();
      return;
    }
    const invoked = ACTION_INVOKED.exec(text);
    const closed = invoked ? null : CLOSED.exec(text);
    if (invoked) this.heard("gdbus", { id: Number(invoked[1]), action: invoked[2] });
    else if (closed) this.heard("gdbus", { id: Number(closed[1]), closed: Number(closed[2]) });
  }

  // A signal of the server's, heard one way: an answer to a notification shown that way, or to one whose id Notify
  // hasn't given yet (kept for one shown that way; a reply sent to all never: it may be another program's). Closed by
  // you (2) or by a program (3): null; expired (1, or an undefined reason, 4): still open. One of an id replaced or
  // closed: the older one's, ignored; the reply field's own button (a server that says it was clicked, which only opens
  // the field): no answer yet
  private heard(via: Via, h: Heard): void {
    this.heardServer();
    if (this.replaced.has(h.id) || h.action === INLINE_REPLY) return;
    const expired = h.closed !== undefined && h.closed !== 2 && h.closed !== 3;
    const open = this.open.get(h.id);
    if (open) {
      if (open.via !== via) return;
      if (expired) {
        if (!open.expired) open.expired = ++this.expiries;
        this.keepExpired();
      } else if (h.reply !== undefined) open.answer(null, h.reply);
      else open.answer(h.action ?? null);
    } else if (this.calling && !h.toAll && !this.early[via].has(h.id) && this.early[via].size + this.earlyExpired[via].size < EARLY_MAX) {
      if (!expired) this.early[via].set(h.id, { key: h.action ?? null, ...(h.reply === undefined ? {} : { reply: h.reply }) });
      else if (!this.earlyExpired[via].has(h.id)) this.earlyExpired[via].set(h.id, ++this.expiries);
    }
  }

  // The server went from the bus, or another took its name (plasmashell restarted): it sent no NotificationClosed for
  // what it showed, and the next one gives their ids again, to other programs' notifications too, whose clicks would
  // answer ours. What's open through gdbus answers null, and the signals kept for a Notify on its way were the old
  // server's (as channelEnded for the app's own connection)
  private serverGone(): void {
    this.early.gdbus.clear();
    this.earlyExpired.gdbus.clear();
    for (const open of [...this.open.values()]) if (open.via === "gdbus") open.answer(null);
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

  // Whether a notification shown that way is open
  private someOpen(via: Via): boolean {
    for (const open of this.open.values()) if (open.via === via) return true;
    return false;
  }

  // A way with nothing open and nothing on its way ends in a while, unless another notification comes
  private idle(): void {
    if (this.disposed || this.calling) return;
    if (!(this.monitor && !this.someOpen("gdbus")) && !(this.channel && !this.someOpen("bus"))) return;
    clearTimeout(this.linger);
    this.linger = setTimeout(() => {
      this.linger = undefined;
      if (!this.calling) this.stopUnused();
    }, LINGER_MS);
  }

  // The monitor ends if nothing shown through gdbus is open, and the app's own connection if nothing shown through it is
  private stopUnused(): void {
    if (!this.someOpen("gdbus")) this.stop();
    if (!this.someOpen("bus")) this.closeChannel();
  }

  private stop(): void {
    const monitor = this.monitor;
    this.monitor = undefined;
    monitor?.stop();
  }

  // The monitor ended (or never started): the notifications it followed that are still open can't hear their answer
  private ended(monitor: Monitor): void {
    if (this.monitor !== monitor) return;
    this.stop();
    for (const open of [...this.open.values()]) if (open.via === "gdbus") open.answer(null);
  }
}
