// One end of the connection between a window and the core: requests and their replies and events, both ways, in
// frames (frames.ts) over a stream (the socket, or PassThrough streams in tests). Neither end is special here: the
// hello (hello.ts) says which is which.

import { type Disposable, Emitter, type Event } from "../events";
import { frame, type Frame, FrameReader, MAX_FRAME, overLimit, shown } from "./frames";
import type { Hello, Refused, Welcome } from "./hello";

// The most bytes of frames that may wait for the output's drain: past it the other end reads too slowly (a window
// that stopped reading while the core goes on sending its state), and the connection closes rather than grow
export const MAX_OUTBOX = 2 * MAX_FRAME;
export const READS_TOO_SLOWLY = "the other end reads too slowly";
export const OTHER_END_CLOSED = "the other end closed"; // (its stream ended: the other end closed it, or ended)
// The reason of a close for an error of the stream (its code, else its message)
export const streamFailed = (why: string) => `the stream failed: ${why}`;
// The event an end sends last before it closes for an event it couldn't send orClose, saying why (that close's
// reason: "<method> not sent: <why>", <why> being frames.ts's overLimit or "not JSON", never what the event carried):
// the other end otherwise sees only the stream end, as at a crash, and would reconnect to the same state
// (methods.ts WindowEvents; the window's client/coreClient.ts keepSession runs the core itself then). Sent too before
// it closes for bytes from the other end that aren't frames (frames.ts's reason): that end then knows this one lives
// on (the core: the window that said it isn't closing, so the session it ends is cut off, session.ts SessionEnd)
export const CLOSING = "closing";

type Handshake = Hello | Welcome | Refused;
const HELD_MAX = 4; // handshake frames held before anyone listens (a window says one hello): past it, the connection closes
type Handler = (params: unknown) => unknown;
interface Listener { call: (params: unknown) => void }
interface Pending { method: string; resolve: (v: unknown) => void; reject: (e: Error) => void; timer?: ReturnType<typeof setTimeout> }

// The connection whose request an error failed (each rejection of request() carries its connection): how the core
// tells a window's request that failed with nothing waiting for it from any other rejection (core.ts unhandled)
const failedOn = new WeakMap<Error, Connection>();
export const connectionOf = (err: unknown): Connection | undefined => (err instanceof Error ? failedOn.get(err) : undefined);

// A frame as bytes, or why it can't be sent
function encode(f: Frame): Buffer | string {
  let line: string;
  try {
    line = frame(f);
  } catch {
    return "not JSON"; // (a cycle, a BigInt, a toJSON that throws)
  }
  // (measured before it's copied: one over the limit is never made into bytes)
  return Buffer.byteLength(line, "utf8") - 1 > MAX_FRAME ? overLimit(MAX_FRAME) : Buffer.from(line, "utf8");
}

// What a handler threw, as its reply carries it
const message = (err: unknown) => (err instanceof Error ? err.message : String(err));

// Rules:
// - Request ids count up from 1 on each side; a reply names the id it answers, so replies come in any order.
// - A request for a method nobody handles gets the error reply "unknown method <m>"; a handler that throws or
//   rejects, the error reply with its message, and the caller's promise rejects with Error(that message).
// - A request waits for its reply as long as it takes, unless given timeoutMs: then it rejects after it, and the
//   reply that comes later is dropped.
// - Events are delivered in the order they come, to the listeners of their method; one nobody listens to is
//   dropped. Frames go out in the order they're sent: while the stream takes no more (write returned false)
//   they wait in order for its drain; more than MAX_OUTBOX bytes waiting is dropped and closes the connection
//   (READS_TOO_SLOWLY).
// - A hello, welcome or refusal that comes before anyone listens on onHandshake (an await between making the
//   connection and coreHello) is held, and the first listener hears what was held, in order, a microtask after it
//   subscribed; from then on one nobody listens to is dropped. More than HELD_MAX held close the connection.
// - A frame this end can't send (over MAX_FRAME, not JSON) isn't sent and the connection goes on: a request
//   rejects, a reply becomes an error reply, an event is dropped (and logged). A hello, welcome or refusal closes
//   it, and so does an event sent orClose (one the other end keeps what it shows by: it mustn't miss it). That
//   close is told first: the event CLOSING with its reason goes out last, unless the outbox has no room left for it
//   (a reader that slow wouldn't read it in time either): then the connection closes without it.
// - Bytes that aren't frames (frames.ts's reasons; told first, CLOSING, as above), the end of the input or an
//   error of the stream close it; the reason goes to onClose, every pending request rejects with Error("closed: <reason>"), what's queued goes out
//   and the output ends. After that nothing is sent or read.
// - log gets reasons and method names only, never what a frame carries (a chat's text can be in it); a name the
//   other end sent is cut to 60 characters (shown).
export class Connection implements Disposable {
  private nextId = 1;
  private readonly pending = new Map<number, Pending>();
  private readonly handlers = new Map<string, Handler>();
  private readonly listeners = new Map<string, Set<Listener>>();
  private readonly queue: Buffer[] = []; // (waiting for the output's drain)
  private queued = 0; // (its bytes)
  private waiting = false;
  private reason: string | undefined;
  private readonly handshakes = new Emitter<Handshake>();
  private held: Handshake[] | undefined = []; // (till the first listener has heard them; undefined after)
  private handing = false;
  private readonly closes = new Emitter<string>();
  private readonly reader: FrameReader;

  // A hello, welcome or refusal from the other end (hello.ts); the first listener also hears those held for it
  readonly onHandshake: Event<Handshake> = (listener) => {
    const subscription = this.handshakes.event(listener);
    const held = this.held;
    if (held && !held.length) this.held = undefined;
    else if (held && !this.handing) {
      this.handing = true;
      // (a microtask later: the listener has its subscription by then. What comes meanwhile goes after them)
      queueMicrotask(() => {
        for (const f of held) this.handshakes.fire(f);
        this.held = undefined;
      });
    }
    return subscription;
  };
  // Once, with the reason
  readonly onClose: Event<string> = this.closes.event;

  constructor(
    input: NodeJS.ReadableStream,
    private readonly output: NodeJS.WritableStream,
    private readonly log: (m: string) => void = () => undefined,
  ) {
    this.reader = new FrameReader((f) => this.received(f), (why) => this.closeSaying(why));
    // (the listeners stay after the close: what still comes is read and dropped, and a late error isn't thrown)
    input.on("data", (chunk: Buffer | string) => {
      if (!this.closed) this.reader.push(typeof chunk === "string" ? Buffer.from(chunk, "utf8") : chunk);
    });
    input.on("end", () => this.close(OTHER_END_CLOSED));
    input.on("close", () => this.close(OTHER_END_CLOSED));
    const failed = (err: NodeJS.ErrnoException) => this.close(streamFailed(err.code ?? err.message));
    input.on("error", failed);
    if ((output as unknown) !== input) output.on("error", failed);
  }

  get closed(): boolean {
    return this.reason !== undefined;
  }

  // The other end's handler's answer; Error(e) if it failed, Error("closed: <reason>") if the connection closes
  // first, Error("no answer to <method> in <n> ms") once timeoutMs (when given) passes
  request<R = unknown>(method: string, params?: unknown, timeoutMs?: number): Promise<R> {
    if (this.reason !== undefined) return Promise.reject(this.failure(`closed: ${this.reason}`));
    const id = this.nextId++;
    const bytes = encode({ t: "req", id, m: method, p: params });
    if (typeof bytes === "string") return Promise.reject(this.failure(`${method} not sent: ${bytes}`));
    return new Promise<R>((resolve, reject) => {
      const pending: Pending = { method, resolve: resolve as (v: unknown) => void, reject };
      if (timeoutMs !== undefined) {
        pending.timer = setTimeout(() => {
          this.pending.delete(id);
          reject(this.failure(`no answer to ${method} in ${timeoutMs} ms`));
        }, timeoutMs);
      }
      this.pending.set(id, pending);
      this.write(bytes);
    });
  }

  // orClose: an event the other end keeps what it shows by (methods.ts KEPT_CURRENT), which it mustn't miss: one
  // that can't be sent closes the connection ("<method> not sent: <why>") instead of being dropped. False when it
  // isn't sent: the frame can't be made (over MAX_FRAME, not JSON), or the connection is closed
  notify(method: string, params?: unknown, orClose = false): boolean {
    if (this.closed) return false;
    const bytes = encode({ t: "ev", m: method, p: params });
    if (typeof bytes !== "string") {
      this.write(bytes);
      return true;
    }
    if (orClose) this.closeSaying(`${method} not sent: ${bytes}`);
    else this.log(`${method} not sent: ${bytes}`);
    return false;
  }

  // Answers the other end's requests for method (one handler per method); disposed, method is unknown again
  handle(method: string, handler: (params: unknown) => unknown | Promise<unknown>): Disposable {
    if (this.handlers.has(method)) throw new Error(`${method} is handled already`);
    this.handlers.set(method, handler);
    return { dispose: () => { if (this.handlers.get(method) === handler) this.handlers.delete(method); } };
  }

  // Hears the other end's events of method, in the order they come
  on(method: string, listener: (params: unknown) => void): Disposable {
    let set = this.listeners.get(method);
    if (!set) this.listeners.set(method, (set = new Set()));
    const entry = { call: listener };
    set.add(entry);
    return {
      dispose: () => {
        set.delete(entry);
        if (!set.size && this.listeners.get(method) === set) this.listeners.delete(method);
      },
    };
  }

  send(f: Hello | Welcome | Refused): void {
    if (this.closed) return;
    const bytes = encode(f);
    if (typeof bytes === "string") this.close(`the ${f.t} not sent: ${bytes}`);
    else this.write(bytes);
  }

  close(reason: string): void {
    if (this.reason !== undefined) return;
    this.reason = reason;
    this.log(`closed: ${reason}`);
    const pending = [...this.pending.values()];
    this.pending.clear();
    for (const p of pending) {
      if (p.timer) clearTimeout(p.timer);
      p.reject(this.failure(`closed: ${reason}`));
    }
    // What's queued goes out before the end (a refusal is sent, then the connection closed)
    try {
      for (const bytes of this.queue.splice(0)) this.output.write(bytes);
      this.queued = 0;
      this.output.end();
    } catch {
      // (the output is gone already)
    }
    this.held = undefined;
    this.closes.fire(reason);
    this.handshakes.dispose();
    this.closes.dispose();
  }

  dispose(): void {
    this.close("disposed");
  }

  // A request's failure, as its promise rejects with it (connectionOf: this connection's)
  private failure(message: string): Error {
    const err = new Error(message);
    failedOn.set(err, this);
    return err;
  }

  // Closes for reason, the other end told it first (CLOSING) when the outbox has room for that
  private closeSaying(reason: string): void {
    const last = encode({ t: "ev", m: CLOSING, p: { reason } });
    if (typeof last !== "string" && (!this.waiting || this.queued + last.length <= MAX_OUTBOX)) this.write(last);
    this.close(reason);
  }

  // Out in order: while the stream takes no more, queued till it drains; past MAX_OUTBOX queued, what's queued is
  // dropped (not handed to the stream, which would hold it as long) and the connection closes
  private write(bytes: Buffer): void {
    if (this.waiting) {
      this.queue.push(bytes);
      this.queued += bytes.length;
      if (this.queued > MAX_OUTBOX) {
        this.queue.length = 0;
        this.queued = 0;
        this.close(READS_TOO_SLOWLY);
      }
      return;
    }
    if (!this.output.write(bytes)) this.drainThen();
  }

  private drainThen(): void {
    this.waiting = true;
    this.output.once("drain", () => {
      this.waiting = false;
      if (this.closed) return;
      while (this.queue.length) {
        const bytes = this.queue.shift()!;
        this.queued -= bytes.length;
        if (!this.output.write(bytes)) return this.drainThen();
      }
    });
  }

  private received(f: Frame): void {
    if (this.closed) return; // (what came in the same chunk after the close)
    switch (f.t) {
      case "req": return this.answer(f.id, f.m, f.p);
      case "res": return this.replied(f);
      case "ev": return this.heard(f.m, f.p);
      default:
        if (!this.held) return this.handshakes.fire(f);
        if (this.held.length >= HELD_MAX) return this.close(`more than ${HELD_MAX} handshake frames before anyone read them`);
        this.held.push(f);
    }
  }

  private answer(id: number, method: string, params: unknown): void {
    const handler = this.handlers.get(method);
    if (!handler) {
      const why = `unknown method ${shown(method)}`;
      this.log(why);
      this.reply({ t: "res", id, ok: false, e: why }, shown(method));
      return;
    }
    let result: Promise<unknown>;
    try {
      result = Promise.resolve(handler(params));
    } catch (err) {
      result = Promise.reject(err);
    }
    result.then(
      (v) => this.reply({ t: "res", id, ok: true, v }, method),
      (err: unknown) => this.reply({ t: "res", id, ok: false, e: message(err) }, method),
    );
  }

  // (a reply that can't be sent is an error reply: the request isn't left waiting)
  private reply(f: Frame & { t: "res" }, method: string): void {
    if (this.closed) return;
    const bytes = encode(f);
    if (typeof bytes !== "string") return this.write(bytes);
    const failed = encode({ t: "res", id: f.id, ok: false, e: `the reply to ${method} not sent: ${bytes}` });
    if (typeof failed !== "string") this.write(failed);
  }

  private replied(f: Frame & { t: "res" }): void {
    const pending = this.pending.get(f.id);
    if (!pending) {
      this.log(`dropped the reply to request ${f.id} (no longer waited for)`);
      return;
    }
    this.pending.delete(f.id);
    if (pending.timer) clearTimeout(pending.timer);
    if (f.ok) pending.resolve(f.v);
    else pending.reject(this.failure(f.e));
  }

  private heard(method: string, params: unknown): void {
    const set = this.listeners.get(method);
    if (!set) return;
    for (const listener of [...set]) {
      if (!set.has(listener)) continue; // (disposed by one before it)
      try {
        listener.call(params);
      } catch {
        this.log(`a listener of ${method} threw`); // (its message may quote what it was given)
      }
      if (this.closed) return;
    }
  }
}
