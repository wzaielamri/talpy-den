// The app's own name on the session bus, org.wzaielamri.talpyden.app.Windows, where KWin's script tells the app of its
// windows and asks it things (release 3b; its use is windowPlaces.ts's script and app/src/main/kwin.ts). On a
// connection of the app's own (dbus.ts: a Unix socket, no dependency, no network port).
// - Its object, APP_BUS.path, has two methods on APP_BUS.iface:
//   - Tell(s): a word from KWin, JSON; the app hears it (onTell), and it's answered with nothing;
//   - Ask(s) → s: a question from KWin, JSON; the app's answer (answer), as JSON: "{}" with none.
//   Peer.Ping is answered; any other method is UnknownMethod; a Tell or Ask that isn't one string of JSON, InvalidArgs.
// - Only KWin: each Tell or Ask is checked, as it comes, against the connection that owns org.kde.KWin (its unique
//   name), asked once as the app starts and then followed through the bus's NameOwnerChanged for that name. The
//   signal is taken only from the bus itself (sender org.freedesktop.DBus, which only the bus can be), so a program
//   that sends this connection a NameOwnerChanged of its own doesn't become KWin. A call from any other connection
//   (or while no one owns org.kde.KWin) gets AccessDenied, and tells nothing: nothing reaches the app, and the error
//   says nothing of who may call. The signal and the answer race as the app starts (it asks for the signal first):
//   the last signal heard is the owner, and the answer only when no signal came, which is right whichever came first.
// - start: null when there's no bus (said once, by SessionBus.connect), when the name is someone else's (another app
//   runs; said once), or the bus refused it (said once). The name is asked for once the rest is in place, so the
//   first call already finds KWin's owner asked and the object served.
// - onDidLose: the connection closed (the bus went, or sent what the app couldn't read; said once by SessionBus): the
//   app goes on without KWin's word. onDidChangeKWin: org.kde.KWin's owner changed, as the bus's NameOwnerChanged
//   said (KWin gone, or a new one): what the old one said is void (app/src/main/kwin.ts). It comes on this connection
//   in order with the calls, so it's heard before any call of the new owner's.
// - The log says it started, that the name was taken or refused, or that the connection closed: never what it hears.

import { type Disposable, Emitter, type Event } from "../../events";
import { BUS, BUS_ERROR, type BusMessage, type BusReply, SessionBus } from "./dbus";

export const APP_BUS = { name: "org.wzaielamri.talpyden.app.Windows", path: "/org/wzaielamri/talpyden/app/Windows", iface: "org.wzaielamri.talpyden.app.Windows1" } as const;
export const KWIN_NAME = "org.kde.KWin";

const DENIED: BusReply = { error: BUS_ERROR.accessDenied, text: "Access denied" };
const NOT_JSON: BusReply = { error: BUS_ERROR.invalidArgs, text: "One string of JSON is expected" };

export class AppBus implements Disposable {
  private owner: string | null | undefined; // (org.kde.KWin's owner; undefined till the bus said)
  private readonly ownerAsked: Promise<void>;
  private answerer: ((word: unknown) => Promise<unknown>) | undefined;
  private disposed = false;
  private readonly tells = new Emitter<unknown>();
  private readonly lost = new Emitter<void>();
  private readonly kwinChanged = new Emitter<void>();
  readonly onTell: Event<unknown> = this.tells.event; // (Tell(s): the JSON parsed)
  readonly onDidLose: Event<void> = this.lost.event; // (the connection closed: the app goes on without KWin's word)
  readonly onDidChangeKWin: Event<void> = this.kwinChanged.event; // (org.kde.KWin's owner changed: its word is void)

  // The app's name owned; null: no bus, or the name is someone else's (said once)
  static async start(env: Readonly<NodeJS.ProcessEnv>, log: (m: string) => void, connect: typeof SessionBus.connect = SessionBus.connect): Promise<AppBus | null> {
    const bus = await connect(env, log);
    if (!bus) return null;
    const app = new AppBus(bus);
    let got: "owner" | "taken";
    try {
      got = await bus.requestName(APP_BUS.name);
    } catch (err) {
      if (!app.disposed) log(`The session bus refused the app's name (${(err as Error).message}): the app goes on without KWin's word`);
      app.dispose();
      return null;
    }
    if (got === "taken") {
      log(`The app's name on the session bus (${APP_BUS.name}) is another program's: this app goes on without KWin's word`);
      app.dispose();
      return null;
    }
    log(`The app is on the session bus (${APP_BUS.name}), for KWin's word`);
    return app;
  }

  private constructor(private readonly bus: SessionBus) {
    bus.onSignal({ sender: BUS.name, iface: BUS.iface, member: "NameOwnerChanged", arg0: KWIN_NAME }, (m) => {
      const was = this.owner;
      this.owner = typeof m.body[2] === "string" && m.body[2] ? m.body[2] : null;
      if (this.owner !== was) this.kwinChanged.fire();
    });
    this.ownerAsked = bus.nameOwner(KWIN_NAME).then((o) => {
      if (this.owner === undefined) this.owner = o;
    }, () => {
      if (this.owner === undefined) this.owner = null;
    });
    bus.serve(APP_BUS.path, APP_BUS.iface, (m) => this.handle(m));
    bus.onDidClose(() => {
      this.disposed = true; // (a closing while it starts: said by the bus, not again)
      this.lost.fire();
    });
  }

  // What answers Ask; "{}" while none does
  answer(fn: (word: unknown) => Promise<unknown>): Disposable {
    this.answerer = fn;
    return { dispose: () => { if (this.answerer === fn) this.answerer = undefined; } };
  }

  dispose(): void {
    this.disposed = true;
    this.bus.dispose();
    this.tells.dispose();
    this.lost.dispose();
    this.kwinChanged.dispose();
  }

  // A call to the app's object: KWin's owner's only (checked before anything else, as it came)
  private async handle(m: BusMessage): Promise<BusReply> {
    if (this.owner === undefined) await this.ownerAsked;
    if (!m.sender || m.sender !== this.owner) return DENIED;
    if (m.member !== "Tell" && m.member !== "Ask") return { error: BUS_ERROR.unknownMethod, text: "No such method" };
    if (m.signature !== "s") return NOT_JSON;
    let word: unknown;
    try {
      word = JSON.parse(m.body[0] as string);
    } catch {
      return NOT_JSON;
    }
    if (m.member === "Tell") {
      this.tells.fire(word);
      return { signature: "", body: [] };
    }
    const fn = this.answerer;
    let json: string | undefined;
    try {
      json = fn ? JSON.stringify(await fn(word)) : undefined;
    } catch {
      return { error: BUS_ERROR.failed, text: "No answer" };
    }
    return { signature: "s", body: [json ?? "{}"] };
  }
}
