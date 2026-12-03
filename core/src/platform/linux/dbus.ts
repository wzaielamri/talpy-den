// The session bus's wire, with no dependency: a Unix socket, D-Bus's login and its messages, as much of them as the
// app's own name on the bus needs (appBus.ts; release 4's D-Bus interface for the panel icon and GNOME can build on
// it), and a desktop notification with KDE's reply field (notifications.ts). The rest of the core reaches the bus
// through gdbus (notifications.ts, lock.ts, trayWatch.ts): this is for a name the app owns and answers on, and for a
// call whose answers come to the connection that made it, after it (Plasma sends a notification's reply to the
// connection that showed it alone), which a gdbus process can't do.
// - busAddress: the first unix:path= or unix:abstract= entry of DBUS_SESSION_BUS_ADDRESS's ;-list (its guid= and other
//   keys ignored, %XX undone); unset, $XDG_RUNTIME_DIR/bus, as libdbus and GDBus have it. Any other transport (tcp:,
//   nonce-tcp:, unixexec:, …) is never used: the app opens no network port and runs nothing to reach the bus.
// - The login: "\0AUTH EXTERNAL <the uid's decimal digits, hex-encoded>" (the bus checks it against the socket's own
//   credentials), the bus's "OK <guid>", then "BEGIN" and Hello, whose answer is the connection's unique name.
// - Messages (marshal, unmarshal): D-Bus 1.0, written little-endian, read in either byte order; header fields 1–8
//   (UNIX_FDS, 9, is read and ignored: no fd is ever passed, since none was asked for; a field of a code the spec
//   doesn't have yet is skipped, as it says). A body's values are read only for the types s, o and g (as strings), u
//   and i (as numbers), and written for those and for y (a number), b (a boolean), arrays (a list, or a Map for a
//   dictionary) and variants (BusVariant), as the calls of others' methods the app makes take them (Notify, with KDE's
//   reply field: notifications.ts); a body of any other type is left unread (body [], its signature kept), so a
//   message's handler answers it InvalidArgs instead of the connection ending. A message of a type the spec doesn't
//   have yet (5–255) is skipped, as it says, and so is one over MAX_MESSAGE (up to the spec's 128 MiB): SessionBus
//   drops its bytes as they come, keeping none, and stays connected, so no program on the bus can end the app's
//   connection by sending it a big one. A message that isn't one (cut short inside, a wrong type for a header field,
//   a string that isn't UTF-8, padding that isn't zero, a size over the spec's, values nested over 64 deep, variants
//   included, …) throws BusError: SessionBus then ends the connection, said once.
//   Header fields are written in the order GLib's GDBus writes them (its table's order: sender, path, interface,
//   error name, destination, signature, member, reply serial), and a call's flags as GDBus's (none) and the others'
//   as GDBus's and libdbus's (no reply expected): so a message is the same bytes as gdbus's, which dbus.test.ts's
//   fixtures (captured from GDBus on a private bus) pin.
// - SessionBus: one connection. Reads and writes are on the socket's own events: no timer but a call's (and the
//   login's) timeout. Calls get their answer by serial; signals reach the onSignal subscriptions whose match they
//   fit, checked here too (a signal sent straight to this connection skips the bus's match rules, and its sender
//   can't be a well-known name it doesn't own; a match with a destination takes only a signal sent to that one);
//   emit sends one; a method call reaches the object served at its path, if its
//   interface is that object's (or it names none). Peer.Ping is answered; any other call gets UnknownMethod. A
//   handler that throws answers Failed. Nothing a message carries is logged: only that the bus wasn't there, or the
//   connection closed, and why.

import * as net from "node:net";
import { TextDecoder } from "node:util";
import { type Disposable, Emitter, type Event } from "../../events";

export const MAX_MESSAGE = 1024 * 1024; // (a message over it is skipped, unread)
const SPEC_MAX = 2 ** 27; // (the spec's largest message, 128 MiB: a header that says more isn't a message's)
const CALL_MS = 5000; // (a call's answer, and the login, at most this long)
const LINE_MAX = 1024; // (a login line longer than that isn't the bus's)

export const BUS = { name: "org.freedesktop.DBus", path: "/org/freedesktop/DBus", iface: "org.freedesktop.DBus" } as const;
const PEER = "org.freedesktop.DBus.Peer";
export const BUS_ERROR = {
  accessDenied: "org.freedesktop.DBus.Error.AccessDenied",
  invalidArgs: "org.freedesktop.DBus.Error.InvalidArgs",
  unknownMethod: "org.freedesktop.DBus.Error.UnknownMethod",
  failed: "org.freedesktop.DBus.Error.Failed",
} as const;

export class BusError extends Error {
  override name = "BusError";
}

export type BusAddress = { path: string } | { abstract: string };

// The session bus's Unix socket, from the environment: null when it names none (or only another transport)
export function busAddress(env: Readonly<NodeJS.ProcessEnv>): BusAddress | null {
  const list = env.DBUS_SESSION_BUS_ADDRESS;
  if (!list) return env.XDG_RUNTIME_DIR ? { path: `${env.XDG_RUNTIME_DIR}/bus` } : null;
  for (const entry of list.split(";")) {
    const colon = entry.indexOf(":");
    if (colon < 0 || entry.slice(0, colon) !== "unix") continue;
    const keys = new Map<string, string>();
    let fine = true;
    for (const pair of entry.slice(colon + 1).split(",")) {
      const eq = pair.indexOf("=");
      const value = eq > 0 ? unescapeValue(pair.slice(eq + 1)) : null;
      if (value === null) fine = false;
      else keys.set(pair.slice(0, eq), value);
    }
    const p = keys.get("path"), a = keys.get("abstract");
    if (!fine || !!p === !!a) continue; // (unix:dir=, tmpdir=, runtime=: a server's, not one to connect to)
    return p ? { path: p } : { abstract: a! };
  }
  return null;
}

// An address's value, its %XX undone: null when one isn't two hex digits
function unescapeValue(v: string): string | null {
  if (!v.includes("%")) return v;
  const bytes: number[] = [];
  for (let i = 0; i < v.length; i++) {
    if (v[i] !== "%") {
      bytes.push(...Buffer.from(v[i], "utf8"));
      continue;
    }
    const hex = v.slice(i + 1, i + 3);
    if (!/^[0-9a-fA-F]{2}$/.test(hex)) return null;
    bytes.push(parseInt(hex, 16));
    i += 2;
  }
  return Buffer.from(bytes).toString("utf8");
}

export type BusValue = string | number; // s o g as strings; u i as numbers (the only types it reads)

// A variant's value as it's written: its type (one complete type) and the value
export class BusVariant {
  constructor(readonly signature: string, readonly value: WireValue) {}
}
// What a body's value may be when it's written: BusValue; y as a number, b as a boolean; an array as a list, or a Map
// for a dictionary (a{..}); a variant as a BusVariant
export type WireValue = BusValue | boolean | readonly WireValue[] | ReadonlyMap<string | number, WireValue> | BusVariant;

// flags: unmarshal gives the message's; marshal writes 0 for a call and NO_REPLY_EXPECTED for the rest, unless given
export interface BusMessage {
  type: "call" | "return" | "error" | "signal"; serial: number; replySerial?: number; flags?: number;
  path?: string; iface?: string; member?: string; errorName?: string;
  destination?: string; sender?: string; signature: string; body: BusValue[];
}

export const NO_REPLY_EXPECTED = 0x1;
const TYPES = ["call", "return", "error", "signal"] as const; // (codes 1–4)
// Header fields: their codes and types
const FIELDS = [
  { code: 7, key: "sender", type: "s" }, { code: 1, key: "path", type: "o" }, { code: 2, key: "iface", type: "s" },
  { code: 4, key: "errorName", type: "s" }, { code: 6, key: "destination", type: "s" }, { code: 8, key: "signature", type: "g" },
  { code: 3, key: "member", type: "s" }, { code: 5, key: "replySerial", type: "u" },
] as const; // (in GDBus's order: the order they're written in)
type FieldKey = (typeof FIELDS)[number]["key"];
const FIELD_OF = new Map<number, { key: FieldKey | null; type: string }>([
  ...FIELDS.map((f) => [f.code, { key: f.key, type: f.type }] as const),
  [9, { key: null, type: "u" }], // (UNIX_FDS: read, not kept)
]);
// What each type of message must have
const REQUIRED: Record<BusMessage["type"], FieldKey[]> = {
  call: ["path", "member"], return: ["replySerial"], error: ["errorName", "replySerial"], signal: ["path", "iface", "member"],
};
const CARRIED_TYPES = /^[sogui]*$/; // (a body of these is read; another is left unread)
const OBJECT_PATH = /^\/$|^(\/[A-Za-z0-9_]+)+$/;

const ALIGN: Record<string, number> = { y: 1, b: 4, n: 2, q: 2, i: 4, u: 4, x: 8, t: 8, d: 8, h: 4, s: 4, o: 4, g: 1, v: 1, a: 4, "(": 8, "{": 8 };
const FIXED: Record<string, number> = { y: 1, b: 4, n: 2, q: 2, i: 4, u: 4, x: 8, t: 8, d: 8, h: 4 };
const DEPTH_MAX = 64; // (the spec's: 32 arrays and 32 structs deep; a variant is one more level, as it's read)

const utf8 = new TextDecoder("utf-8", { fatal: true });

// What a message is when it's written: its body's values may be more than read ones (WireValue)
export type BusMessageOut = Omit<BusMessage, "serial" | "body"> & { body: readonly WireValue[] };

// A signature's complete types, in order (BusError: it isn't one, or nests over DEPTH_MAX)
function completeTypes(sig: string): string[] {
  if (sig.length > 255) throw new BusError("a signature over 255 characters");
  const types: string[] = [];
  for (let i = 0; i < sig.length;) {
    const end = typeEnd(sig, i, 0);
    types.push(sig.slice(i, end));
    i = end;
  }
  return types;
}

// A message as bytes. Throws BusError when it can't be one (a value that isn't of its type, a string with a NUL, an
// object path that isn't one, a body type it doesn't write, or over MAX_MESSAGE)
export function marshal(m: BusMessageOut, serial: number): Buffer {
  let types: string[];
  try {
    types = completeTypes(m.signature);
  } catch {
    types = [];
  }
  if (types.join("") !== m.signature || types.length !== m.body.length) throw new BusError(`a body that isn't its signature's (${m.signature})`);
  const w = new Writer();
  w.byte(0x6c); // ('l': little-endian)
  w.byte(TYPES.indexOf(m.type) + 1);
  w.byte(m.flags ?? (m.type === "call" ? 0 : NO_REPLY_EXPECTED));
  w.byte(1); // (the protocol's version)
  w.u32(0); // (the body's length, below)
  w.u32(serial);
  w.u32(0); // (the header fields' length, below)
  for (const f of FIELDS) {
    const value = f.key === "signature" ? (m.signature || undefined) : m[f.key];
    if (value === undefined) continue;
    w.align(8);
    w.byte(f.code);
    w.value("g", f.type);
    w.value(f.type, value);
  }
  const fields = w.at - 16;
  w.align(8);
  const start = w.at;
  for (let i = 0; i < m.body.length; i++) w.value(types[i], m.body[i]);
  const b = w.done();
  if (b.length > MAX_MESSAGE) throw new BusError("a message over 1 MiB");
  b.writeUInt32LE(b.length - start, 4);
  b.writeUInt32LE(fields, 12);
  return b;
}

// The message at the start of b, and its size: null while more bytes are needed. A message to skip (of a type the
// spec doesn't have yet, or over MAX_MESSAGE) is said as soon as its header tells its size, with message null: its
// size bytes, some of them maybe still to come, are to be dropped. Throws BusError on one that isn't a message
export function unmarshal(b: Buffer): { message: BusMessage | null; size: number } | null {
  if (b.length >= 1 && b[0] !== 0x6c && b[0] !== 0x42) throw new BusError("not a D-Bus message (its byte order)");
  if (b.length >= 2 && b[1] === 0) throw new BusError("a message of type 0");
  if (b.length >= 4 && b[3] !== 1) throw new BusError(`a message of protocol ${b[3]}`);
  if (b.length < 16) return null;
  const le = b[0] === 0x6c;
  const u32 = (at: number) => (le ? b.readUInt32LE(at) : b.readUInt32BE(at));
  const bodyLength = u32(4), serial = u32(8), fieldsLength = u32(12);
  const headerEnd = 16 + fieldsLength;
  const bodyStart = headerEnd + ((8 - (headerEnd % 8)) % 8);
  const size = bodyStart + bodyLength;
  if (size > SPEC_MAX) throw new BusError("a message over the spec's 128 MiB");
  if (b[1] > TYPES.length || size > MAX_MESSAGE) return { message: null, size }; // (skipped, unread)
  if (b.length < size) return null;
  if (serial === 0) throw new BusError("a message with serial 0");

  const type = TYPES[b[1] - 1];
  const message: BusMessage = { type, serial, flags: b[2], signature: "", body: [] };
  const header = new Reader(b, 16, headerEnd, le);
  while (header.at < headerEnd) {
    header.align(8);
    const code = header.byte();
    const sig = header.signature();
    const field = FIELD_OF.get(code);
    if (code === 0) throw new BusError("a header field of code 0");
    if (!field) {
      header.skipOne(sig); // (a field the spec doesn't have yet: skipped, as it says)
      continue;
    }
    if (sig !== field.type) throw new BusError(`header field ${code} of type ${sig}`);
    const value = header.value(field.type);
    if (field.key) (message as unknown as Record<string, BusValue>)[field.key] = value;
  }
  for (const key of REQUIRED[type]) {
    if (message[key] === undefined) throw new BusError(`a ${type} with no ${key}`);
  }
  new Reader(b, headerEnd, bodyStart, le).align(8); // (the padding is zero)
  if (bodyLength && !message.signature) throw new BusError("a body with no signature");
  if (CARRIED_TYPES.test(message.signature)) {
    const body = new Reader(b, bodyStart, size, le);
    for (const t of message.signature) message.body.push(body.value(t));
    if (body.at !== size) throw new BusError("a body longer than its signature");
  }
  return { message, size };
}

class Writer {
  private b = Buffer.alloc(256);
  at = 0;

  private room(n: number): void {
    if (this.at + n <= this.b.length) return;
    const bigger = Buffer.alloc(Math.max(this.b.length * 2, this.at + n));
    this.b.copy(bigger, 0, 0, this.at);
    this.b = bigger;
  }

  align(n: number): void {
    const pad = (n - (this.at % n)) % n;
    this.room(pad);
    this.b.fill(0, this.at, this.at + pad);
    this.at += pad;
  }

  byte(v: number): void {
    this.room(1);
    this.b[this.at++] = v;
  }

  u32(v: number): void {
    this.align(4);
    this.room(4);
    this.b.writeUInt32LE(v, this.at);
    this.at += 4;
  }

  // v as the complete type type (depth: how deep in arrays and variants it is)
  value(type: string, v: WireValue, depth = 0): void {
    if (depth > DEPTH_MAX) throw new BusError("a value nested too deep");
    switch (type[0] === "a" ? "a" : type) {
      case "y":
        if (typeof v !== "number" || !Number.isInteger(v) || v < 0 || v > 255) throw new BusError("a value that isn't a y");
        this.byte(v);
        return;
      case "b":
        if (typeof v !== "boolean") throw new BusError("a value that isn't a b");
        this.u32(v ? 1 : 0);
        return;
      case "v": {
        if (!(v instanceof BusVariant) || completeTypes(v.signature).length !== 1) throw new BusError("a value that isn't a v");
        this.value("g", v.signature);
        this.value(v.signature, v.value, depth + 1);
        return;
      }
      case "a": {
        // (its length: its elements' bytes, from after the padding to the first one's alignment, which is there even
        // with none)
        const element = type.slice(1);
        const entry = element[0] === "{" ? completeTypes(element.slice(1, -1)) : null;
        if (entry ? !(v instanceof Map) || entry.length !== 2 : !Array.isArray(v)) throw new BusError(`a value that isn't an ${type}`);
        this.u32(0);
        const lengthAt = this.at - 4;
        this.align(ALIGN[element[0]]);
        const start = this.at;
        if (entry) {
          for (const [key, value] of v as ReadonlyMap<string | number, WireValue>) {
            this.align(8);
            this.value(entry[0], key, depth + 1);
            this.value(entry[1], value, depth + 1);
          }
        } else for (const item of v as readonly WireValue[]) this.value(element, item, depth + 1);
        if (this.at - start > 2 ** 26) throw new BusError("an array over the spec's 64 MiB");
        this.b.writeUInt32LE(this.at - start, lengthAt);
        return;
      }
      case "u":
      case "i": {
        const [lo, hi] = type === "u" ? [0, 0xffffffff] : [-0x80000000, 0x7fffffff];
        if (typeof v !== "number" || !Number.isInteger(v) || v < lo || v > hi) throw new BusError(`a value that isn't a ${type}`);
        this.align(4);
        this.room(4);
        if (type === "u") this.b.writeUInt32LE(v, this.at);
        else this.b.writeInt32LE(v, this.at);
        this.at += 4;
        return;
      }
      case "s":
      case "o": {
        if (typeof v !== "string" || v.includes("\0") || (type === "o" && !OBJECT_PATH.test(v))) throw new BusError(`a value that isn't an ${type}`);
        const bytes = Buffer.from(v, "utf8");
        this.u32(bytes.length);
        this.bytes(bytes);
        return;
      }
      case "g": {
        if (typeof v !== "string" || v.length > 255 || !/^[a-z{}()]*$/.test(v)) throw new BusError("a value that isn't a signature");
        this.byte(v.length);
        this.bytes(Buffer.from(v, "latin1"));
        return;
      }
      default:
        throw new BusError(`a body type the app doesn't write (${type})`);
    }
  }

  // bytes, and the NUL after them
  private bytes(bytes: Buffer): void {
    this.room(bytes.length + 1);
    bytes.copy(this.b, this.at);
    this.at += bytes.length;
    this.b[this.at++] = 0;
  }

  done(): Buffer {
    return this.b.subarray(0, this.at);
  }
}

// Reads b from at to end (alignment counts from b's start, the message's)
class Reader {
  constructor(private readonly b: Buffer, public at: number, private readonly end: number, private readonly le: boolean) {}

  private need(n: number): void {
    if (this.at + n > this.end) throw new BusError("a message cut short inside");
  }

  align(n: number): void {
    const pad = (n - (this.at % n)) % n;
    this.need(pad);
    for (let i = 0; i < pad; i++) if (this.b[this.at + i] !== 0) throw new BusError("padding that isn't zero");
    this.at += pad;
  }

  byte(): number {
    this.need(1);
    return this.b[this.at++];
  }

  u32(): number {
    this.align(4);
    this.need(4);
    const v = this.le ? this.b.readUInt32LE(this.at) : this.b.readUInt32BE(this.at);
    this.at += 4;
    return v;
  }

  value(type: string): BusValue {
    switch (type) {
      case "u":
        return this.u32();
      case "i":
        return this.u32() | 0;
      case "s":
      case "o":
        return this.text(this.u32());
      case "g": {
        const sig = this.text(this.byte());
        if (!/^[a-z{}()]*$/.test(sig)) throw new BusError("a signature that isn't one");
        return sig;
      }
      default:
        throw new BusError(`a type the app doesn't read (${type})`);
    }
  }

  signature(): string {
    return this.value("g") as string;
  }

  // n bytes of UTF-8, and the NUL after them
  private text(n: number): string {
    this.need(n + 1);
    const bytes = this.b.subarray(this.at, this.at + n);
    if (this.b[this.at + n] !== 0 || bytes.includes(0)) throw new BusError("a string that isn't one");
    let s: string;
    try {
      s = utf8.decode(bytes);
    } catch {
      throw new BusError("a string that isn't UTF-8");
    }
    this.at += n + 1;
    return s;
  }

  // Skips one value of sig, which must be one complete type, at depth (a variant's inside: one deeper than the variant)
  skipOne(sig: string, depth = 0): void {
    if (this.skip(sig, 0, depth) !== sig.length) throw new BusError("a variant of more than one type");
  }

  // Skips a value of the complete type at sig[i]; the index after that type
  private skip(sig: string, i: number, depth: number): number {
    if (depth > DEPTH_MAX) throw new BusError("a value nested too deep");
    const c = sig[i];
    if (c in FIXED) {
      this.align(ALIGN[c]);
      this.need(FIXED[c]);
      this.at += FIXED[c];
      return i + 1;
    }
    switch (c) {
      case "s":
      case "o":
      case "g":
        this.value(c);
        return i + 1;
      case "v":
        this.skipOne(this.signature(), depth + 1);
        return i + 1;
      case "a": {
        const n = this.u32();
        const after = typeEnd(sig, i + 1, depth + 1);
        this.align(ALIGN[sig[i + 1]]);
        this.need(n);
        this.at += n;
        return after;
      }
      case "(":
      case "{": {
        const close = c === "(" ? ")" : "}";
        this.align(8);
        let j = i + 1;
        while (sig[j] !== close) {
          if (j >= sig.length) throw new BusError("a signature cut short");
          j = this.skip(sig, j, depth + 1);
        }
        return j + 1;
      }
      default:
        throw new BusError(`a type that isn't one (${c ?? "none"})`);
    }
  }
}

// The index after the complete type at sig[i]
function typeEnd(sig: string, i: number, depth: number): number {
  if (depth > DEPTH_MAX) throw new BusError("a type nested too deep");
  const c = sig[i];
  if (c === "a") return typeEnd(sig, i + 1, depth + 1);
  if (c === "(" || c === "{") {
    const close = c === "(" ? ")" : "}";
    let j = i + 1;
    while (sig[j] !== close) {
      if (j >= sig.length) throw new BusError("a signature cut short");
      j = typeEnd(sig, j, depth + 1);
    }
    return j + 1;
  }
  if (c !== undefined && c in ALIGN) return i + 1;
  throw new BusError(`a type that isn't one (${c ?? "none"})`);
}

export type BusReply = { signature: string; body: BusValue[] } | { error: string; text: string };
// destination: only a signal sent to that connection alone (a unique name: this one's), not one sent to all
export interface SignalMatch { sender: string; iface: string; member: string; arg0?: string; destination?: string }

interface Pending { done(m: BusMessage): void; fail(e: Error): void; timer: NodeJS.Timeout }

// One connection to the session bus
export class SessionBus implements Disposable {
  private input: Buffer = Buffer.alloc(0);
  private skipping = 0; // (the bytes still to come of a message skipped)
  private loggedIn = false; // (the bus said OK: messages from here on)
  private serial = 0;
  private name = "";
  private up = false; // (Hello answered)
  private ended = false;
  private opening: { done(): void; fail(why: string): void } | undefined;
  private readonly pending = new Map<number, Pending>();
  private readonly objects = new Map<string, { iface: string; handler: (m: BusMessage) => Promise<BusReply> }>();
  private readonly matches = new Set<{ match: SignalMatch; fn: (m: BusMessage) => void }>();
  private readonly closed = new Emitter<void>();
  readonly onDidClose: Event<void> = this.closed.event; // (closed on its own or by the bus, not disposed)

  // The connection, logged in and said Hello to; null when there's no bus (said once)
  static async connect(env: Readonly<NodeJS.ProcessEnv>, log: (m: string) => void): Promise<SessionBus | null> {
    const address = busAddress(env);
    const uid = process.getuid?.();
    if (!address || uid === undefined) {
      log(`No session bus (${address ? "no user id" : "DBUS_SESSION_BUS_ADDRESS names no Unix socket"}): the app goes on without it`);
      return null;
    }
    const socket = net.createConnection({ path: "path" in address ? address.path : `\0${address.abstract}` });
    const bus = new SessionBus(socket, log);
    try {
      await bus.open(uid);
      return bus;
    } catch (err) {
      bus.dispose();
      log(`No session bus (${(err as Error).message}): the app goes on without it`);
      return null;
    }
  }

  private constructor(private readonly socket: net.Socket, private readonly log: (m: string) => void) {
    socket.on("data", (chunk: Buffer) => this.read(chunk));
    socket.on("error", (err: NodeJS.ErrnoException) => this.end(err.code ?? "an error"));
    socket.on("close", () => this.end("closed by the bus"));
  }

  get uniqueName(): string {
    return this.name;
  }

  // A method call's answer (a return or an error, as it came); rejects with BusError when none came within timeoutMs,
  // or the connection closed first
  call(dest: string, path: string, iface: string, member: string, signature: string, body: readonly WireValue[], timeoutMs = CALL_MS): Promise<BusMessage> {
    return new Promise((done, fail) => {
      let serial: number;
      try {
        serial = this.send({ type: "call", destination: dest, path, iface, member, signature, body });
      } catch (err) {
        fail(err);
        return;
      }
      const timer = setTimeout(() => {
        this.pending.delete(serial);
        fail(new BusError(`no answer to ${member}`));
      }, timeoutMs);
      timer.unref?.();
      this.pending.set(serial, { done, fail, timer });
    });
  }

  // The name, owned (or owned already) or someone else's; rejects with BusError when the bus refuses it
  async requestName(name: string): Promise<"owner" | "taken"> {
    const r = await this.call(BUS.name, BUS.path, BUS.iface, "RequestName", "su", [name, 4]); // (4: DO_NOT_QUEUE)
    if (r.type === "error") throw new BusError(r.errorName ?? "refused");
    return r.body[0] === 1 || r.body[0] === 4 ? "owner" : "taken"; // (1: the primary owner now; 4: already)
  }

  // The unique name that owns name; null when none does (or the bus didn't say)
  async nameOwner(name: string): Promise<string | null> {
    const r = await this.call(BUS.name, BUS.path, BUS.iface, "GetNameOwner", "s", [name]);
    return r.type === "return" && typeof r.body[0] === "string" ? r.body[0] : null;
  }

  // Answers the method calls on path whose interface is iface (or that name none)
  serve(path: string, iface: string, handler: (m: BusMessage) => Promise<BusReply>): Disposable {
    const object = { iface, handler };
    this.objects.set(path, object);
    return { dispose: () => { if (this.objects.get(path) === object) this.objects.delete(path); } };
  }

  // The signals that fit match, from the bus asked for them (AddMatch) till it's disposed (RemoveMatch)
  onSignal(match: SignalMatch, fn: (m: BusMessage) => void): Disposable {
    const entry = { match, fn };
    this.matches.add(entry);
    const rule = matchRule(match);
    this.call(BUS.name, BUS.path, BUS.iface, "AddMatch", "s", [rule]).then((r) => {
      if (r.type === "error") this.log(`The session bus won't tell the app of ${match.member} (${r.errorName})`);
    }, () => {}); // (the connection closed: said as it closed)
    return {
      dispose: () => {
        if (!this.matches.delete(entry) || this.ended) return;
        this.call(BUS.name, BUS.path, BUS.iface, "RemoveMatch", "s", [rule]).catch(() => {});
      },
    };
  }

  // A signal, sent to every connection whose match rules take it, or to destination alone; false when it can't be
  // (the connection closed, or a value that isn't its type)
  emit(path: string, iface: string, member: string, signature: string, body: readonly WireValue[], destination?: string): boolean {
    try {
      this.send({ type: "signal", path, iface, member, signature, body, ...(destination ? { destination } : {}) });
      return true;
    } catch {
      return false;
    }
  }

  dispose(): void {
    if (this.ended) return;
    this.ended = true;
    this.socket.destroy();
    this.stopAll();
    this.closed.dispose();
  }

  // The login, then Hello
  private open(uid: number): Promise<void> {
    return new Promise<void>((done, fail) => {
      const timer = setTimeout(() => fail(new Error("no answer")), CALL_MS);
      timer.unref?.();
      this.opening = {
        done: () => { clearTimeout(timer); done(); },
        fail: (why) => { clearTimeout(timer); fail(new Error(why)); },
      };
      this.socket.write(`\0AUTH EXTERNAL ${Buffer.from(String(uid), "ascii").toString("hex")}\r\n`);
    });
  }

  private read(chunk: Buffer): void {
    if (this.ended) return;
    if (this.skipping) { // (the rest of a message skipped: dropped as it comes)
      const n = Math.min(this.skipping, chunk.length);
      this.skipping -= n;
      chunk = chunk.subarray(n);
      if (!chunk.length) return;
    }
    this.input = this.input.length ? Buffer.concat([this.input, chunk]) : chunk;
    try {
      if (!this.loggedIn && !this.readLogin()) return;
      for (let next = unmarshal(this.input); next; next = unmarshal(this.input)) {
        if (next.size > this.input.length) { // (one to skip, not all of it here yet)
          this.skipping = next.size - this.input.length;
          this.input = Buffer.alloc(0);
          return;
        }
        this.input = this.input.subarray(next.size);
        if (next.message) this.receive(next.message);
        if (this.ended) return;
      }
    } catch (err) {
      this.end(err instanceof BusError ? "a message the app couldn't read" : "a message the app couldn't handle");
    }
  }

  // The bus's login lines: true once it said OK (BEGIN and Hello sent)
  private readLogin(): boolean {
    const eol = this.input.indexOf("\r\n");
    if (eol < 0) {
      if (this.input.length > LINE_MAX) this.end("it isn't a D-Bus bus");
      return false;
    }
    const line = this.input.subarray(0, eol).toString("latin1");
    this.input = this.input.subarray(eol + 2);
    if (!line.startsWith("OK ")) {
      this.end(line.startsWith("REJECTED") ? "it refused the app's login" : "it isn't a D-Bus bus");
      return false;
    }
    this.loggedIn = true;
    this.socket.write("BEGIN\r\n");
    this.call(BUS.name, BUS.path, BUS.iface, "Hello", "", []).then((r) => {
      if (r.type !== "return" || typeof r.body[0] !== "string") return this.end("it didn't say hello");
      this.name = r.body[0];
      this.up = true;
      this.opening?.done();
    }, () => {}); // (the connection ended: said there)
    return true;
  }

  private receive(m: BusMessage): void {
    if (m.type === "return" || m.type === "error") {
      const pending = m.replySerial === undefined ? undefined : this.pending.get(m.replySerial);
      if (!pending) return;
      this.pending.delete(m.replySerial!);
      clearTimeout(pending.timer);
      pending.done(m);
      return;
    }
    if (m.type === "signal") {
      for (const { match, fn } of [...this.matches]) {
        if (!fits(m, match)) continue;
        try {
          fn(m);
        } catch (err) {
          console.error("Error in a D-Bus signal's listener:", err);
        }
      }
      return;
    }
    this.answer(m);
  }

  // A method call, answered
  private answer(m: BusMessage): void {
    const reply = (r: BusReply) => {
      if (this.ended || (m.flags ?? 0) & NO_REPLY_EXPECTED) return;
      const to = { replySerial: m.serial, ...(m.sender ? { destination: m.sender } : {}) };
      try {
        this.send("error" in r ? { type: "error", ...to, errorName: r.error, signature: "s", body: [r.text] } : { type: "return", ...to, ...r });
      } catch {
        this.send({ type: "error", ...to, errorName: BUS_ERROR.failed, signature: "s", body: ["No answer"] }); // (an answer that couldn't be written)
      }
    };
    if (m.iface === PEER && m.member === "Ping") return reply({ signature: "", body: [] });
    const object = m.path === undefined ? undefined : this.objects.get(m.path);
    if (!object || (m.iface !== undefined && m.iface !== object.iface)) return reply({ error: BUS_ERROR.unknownMethod, text: "No such method" });
    let answered: Promise<BusReply>;
    try {
      answered = object.handler(m); // (its first part runs now, as the call came)
    } catch (err) {
      answered = Promise.reject(err);
    }
    answered.then(reply, () => reply({ error: BUS_ERROR.failed, text: "No answer" })).catch(() => {}); // (closed meanwhile)
  }

  // Writes m with the next serial (never 0): its serial
  private send(m: BusMessageOut): number {
    if (this.ended) throw new BusError("the session bus connection closed");
    this.serial = this.serial >= 0xffffffff ? 1 : this.serial + 1;
    this.socket.write(marshal(m, this.serial));
    return this.serial;
  }

  // The connection ended (why): before Hello, the login failed; after, it closed, said once
  private end(why: string): void {
    if (this.ended) return;
    this.ended = true;
    this.socket.destroy();
    this.stopAll();
    if (!this.up) {
      this.opening?.fail(why);
    } else {
      this.log(`The session bus connection closed (${why})`);
      this.closed.fire();
    }
    this.closed.dispose();
  }

  private stopAll(): void {
    for (const p of this.pending.values()) {
      clearTimeout(p.timer);
      p.fail(new BusError("the session bus connection closed"));
    }
    this.pending.clear();
    this.matches.clear();
    this.objects.clear();
  }
}

function matchRule(m: SignalMatch): string {
  const q = (v: string) => `'${v.replace(/'/g, "'\\''")}'`;
  return `type='signal',sender=${q(m.sender)},interface=${q(m.iface)},member=${q(m.member)}${m.arg0 === undefined ? "" : `,arg0=${q(m.arg0)}`}` +
    (m.destination === undefined ? "" : `,destination=${q(m.destination)}`);
}

function fits(m: BusMessage, match: SignalMatch): boolean {
  return m.sender === match.sender && m.iface === match.iface && m.member === match.member &&
    (match.arg0 === undefined || (m.signature[0] === "s" && m.body[0] === match.arg0)) &&
    (match.destination === undefined || m.destination === match.destination);
}
