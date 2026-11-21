// One end of the connection between a window and the core: requests and their replies and events, both ways, in
// frames (frames.ts) over a stream (the socket, or PassThrough streams in tests). Neither end is special here: the
// hello (hello.ts) says which is which.

import { type Disposable, Emitter, type Event } from "../events";
import { frame, type Frame, FrameReader, MAX_FRAME, overLimit } from "./frames";
import type { Hello, Refused, Welcome } from "./hello";

type Handler = (params: unknown) => unknown;
interface Listener { call: (params: unknown) => void }
interface Pending { method: string; resolve: (v: unknown) => void; reject: (e: Error) => void; timer?: ReturnType<typeof setTimeout> }

// A frame as bytes, or why it can't be sent
function encode(f: Frame): Buffer | string {
  let line: string;
  try {
    line = frame(f);
  } catch {
    return "not JSON"; // (a cycle, a BigInt, a toJSON that throws)
  }
  const bytes = Buffer.from(line, "utf8");
  return bytes.length - 1 > MAX_FRAME ? overLimit(MAX_FRAME) : bytes;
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
//   they wait in order for its drain.
// - A frame this end can't send (over MAX_FRAME, not JSON) isn't sent and the connection goes on: a request
//   rejects, a reply becomes an error reply, an event is dropped (and logged); a hello, welcome or refusal closes.
// - Bytes that aren't frames (frames.ts's reasons), the end of the input or an error of the stream close it; the
//   reason goes to onClose, every pending request rejects with Error("closed: <reason>"), what's queued goes out
//   and the output ends. After that nothing is sent or read.
// - log gets reasons and method names only, never what a frame carries (a chat's text can be in it).
export class Connection implements Disposable {
  private nextId = 1;
  private readonly pending = new Map<number, Pending>();
  private readonly handlers = new Map<string, Handler>();
  private readonly listeners = new Map<string, Set<Listener>>();
  private readonly queue: Buffer[] = []; // (waiting for the output's drain)
  private waiting = false;
  private reason: string | undefined;
  private readonly handshakes = new Emitter<Hello | Welcome | Refused>();
  private readonly closes = new Emitter<string>();
  private readonly reader: FrameReader;

  // A hello, welcome or refusal from the other end (hello.ts)
  readonly onHandshake: Event<Hello | Welcome | Refused> = this.handshakes.event;
  // Once, with the reason
  readonly onClose: Event<string> = this.closes.event;

  constructor(
    input: NodeJS.ReadableStream,
    private readonly output: NodeJS.WritableStream,
    private readonly log: (m: string) => void = () => undefined,
  ) {
    this.reader = new FrameReader((f) => this.received(f), (why) => this.close(why));
    // (the listeners stay after the close: what still comes is read and dropped, and a late error isn't thrown)
    input.on("data", (chunk: Buffer | string) => {
      if (!this.closed) this.reader.push(typeof chunk === "string" ? Buffer.from(chunk, "utf8") : chunk);
    });
    input.on("end", () => this.close("the other end closed"));
    input.on("close", () => this.close("the other end closed"));
    const failed = (err: NodeJS.ErrnoException) => this.close(`the stream failed: ${err.code ?? err.message}`);
    input.on("error", failed);
    if ((output as unknown) !== input) output.on("error", failed);
  }

  get closed(): boolean {
    return this.reason !== undefined;
  }

  // The other end's handler's answer; Error(e) if it failed, Error("closed: <reason>") if the connection closes
  // first, Error("no answer to <method> in <n> ms") once timeoutMs (when given) passes
  request<R = unknown>(method: string, params?: unknown, timeoutMs?: number): Promise<R> {
    if (this.reason !== undefined) return Promise.reject(new Error(`closed: ${this.reason}`));
    const id = this.nextId++;
    const bytes = encode({ t: "req", id, m: method, p: params });
    if (typeof bytes === "string") return Promise.reject(new Error(`${method} not sent: ${bytes}`));
    return new Promise<R>((resolve, reject) => {
      const pending: Pending = { method, resolve: resolve as (v: unknown) => void, reject };
      if (timeoutMs !== undefined) {
        pending.timer = setTimeout(() => {
          this.pending.delete(id);
          reject(new Error(`no answer to ${method} in ${timeoutMs} ms`));
        }, timeoutMs);
      }
      this.pending.set(id, pending);
      this.write(bytes);
    });
  }

  notify(method: string, params?: unknown): void {
    if (this.closed) return;
    const bytes = encode({ t: "ev", m: method, p: params });
    if (typeof bytes === "string") this.log(`${method} not sent: ${bytes}`);
    else this.write(bytes);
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
      p.reject(new Error(`closed: ${reason}`));
    }
    // What's queued goes out before the end (a refusal is sent, then the connection closed)
    try {
      for (const bytes of this.queue.splice(0)) this.output.write(bytes);
      this.output.end();
    } catch {
      // (the output is gone already)
    }
    this.closes.fire(reason);
    this.handshakes.dispose();
    this.closes.dispose();
  }

  dispose(): void {
    this.close("disposed");
  }

  // Out in order: while the stream takes no more, queued till it drains
  private write(bytes: Buffer): void {
    if (this.waiting) {
      this.queue.push(bytes);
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
        if (!this.output.write(this.queue.shift()!)) return this.drainThen();
      }
    });
  }

  private received(f: Frame): void {
    if (this.closed) return; // (what came in the same chunk after the close)
    switch (f.t) {
      case "req": return this.answer(f.id, f.m, f.p);
      case "res": return this.replied(f);
      case "ev": return this.heard(f.m, f.p);
      default: this.handshakes.fire(f);
    }
  }

  private answer(id: number, method: string, params: unknown): void {
    const handler = this.handlers.get(method);
    if (!handler) {
      this.log(`unknown method ${method}`);
      this.reply({ t: "res", id, ok: false, e: `unknown method ${method}` }, method);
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
    else pending.reject(new Error(f.e));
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
