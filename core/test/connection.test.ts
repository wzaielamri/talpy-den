// The connection a window and the core talk over (core/src/protocol): JSON-line frames (frames.ts), requests,
// replies and events both ways (connection.ts), the hello (hello.ts). Most tests run over two ends joined by
// PassThrough streams (connectionPair, or tappedPair to also see what crosses and what each end logs); the
// large frames cross a real Unix socket in a temp folder of mode 0700, removed after.

import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import * as fs from "node:fs";
import * as net from "node:net";
import * as os from "node:os";
import * as path from "node:path";
import { PassThrough } from "node:stream";
import { test } from "node:test";
import { CLOSING, Connection, MAX_OUTBOX, READS_TOO_SLOWLY } from "../src/protocol/connection";
import { frame, type Frame, FrameReader, MAX_FRAME } from "../src/protocol/frames";
import { clientHello, coreHello, type Hello, type Refused, type Welcome, welcome, type WindowHello } from "../src/protocol/hello";
import { BUILD, PROTOCOL } from "../src/protocol/version";
import { connectionPair } from "./support/pair";

const OVER = `a frame over the limit of ${MAX_FRAME} bytes`;

const turns = async (n = 10) => {
  for (let i = 0; i < n; i++) await new Promise<void>((done) => setImmediate(done));
};

// Until what is true (in real time, at most ms)
async function until(what: () => boolean, ms = 10000): Promise<void> {
  const end = Date.now() + ms;
  while (!what()) {
    if (Date.now() > end) throw new Error("waited too long");
    await new Promise<void>((done) => setTimeout(done, 5));
  }
}

// The reason conn closes with (subscribe before it can close)
const closing = (conn: Connection) => new Promise<string>((done) => { conn.onClose(done); });

// Two ends as connectionPair joins them, with what each logs, the frames that cross each way, and the stream
// into the core (to write bytes of the test's own into it)
function tappedPair() {
  const toCore = new PassThrough();
  const toWindow = new PassThrough();
  const winLog: string[] = [];
  const coreLog: string[] = [];
  const byWindow: Frame[] = [];
  const byCore: Frame[] = [];
  const tapToCore = new FrameReader((f) => byWindow.push(f), () => undefined);
  const tapToWindow = new FrameReader((f) => byCore.push(f), () => undefined);
  toCore.on("data", (chunk: Buffer) => tapToCore.push(chunk));
  toWindow.on("data", (chunk: Buffer) => tapToWindow.push(chunk));
  const win = new Connection(toWindow, toCore, (m) => winLog.push(m));
  const core = new Connection(toCore, toWindow, (m) => coreLog.push(m));
  return { win, core, winLog, coreLog, byWindow, byCore, toCore };
}

const reqIds = (frames: Frame[]) => frames.flatMap((f) => (f.t === "req" ? [f.id] : []));
const resIds = (frames: Frame[]) => frames.flatMap((f) => (f.t === "res" ? [f.id] : []));

// What a FrameReader makes of these pieces of bytes
function read(pieces: Buffer[], max?: number): { got: Frame[]; errors: string[] } {
  const got: Frame[] = [];
  const errors: string[] = [];
  const reader = new FrameReader((f) => got.push(f), (why) => errors.push(why), max);
  for (const piece of pieces) reader.push(piece);
  return { got, errors };
}

test("frames split at any byte arrive whole", async () => {
  const sent: Frame[] = [
    { t: "req", id: 1, m: "chats.paste", p: { text: "héllo wörld ✓ 中文 🦔", lines: ["one\ntwo", "tab\there", "\u2028"] } },
    { t: "res", id: 1, ok: true, v: [1, "two", null, { deep: ["ä"] }] },
    { t: "res", id: 2, ok: false, e: "no such chat 🦔" },
    { t: "ev", m: "page.visible" },
    { t: "welcome", protocol: 1, build: "1.2.3+abcdef012345", session: "s" },
  ];
  const text = sent.map(frame).join("");
  const bytes = Buffer.from(text);
  assert.ok(bytes.length > text.length, "(characters of more than one byte in it)");
  for (let cut = 0; cut <= bytes.length; cut++) {
    assert.deepEqual(read([bytes.subarray(0, cut), bytes.subarray(cut)]), { got: sent, errors: [] }, `cut at byte ${cut}`);
  }
  assert.deepEqual(read([...bytes].map((b) => Buffer.from([b]))), { got: sent, errors: [] }, "a byte at a time");

  // Over a connection, a byte per write: each event whole, in order
  const input = new PassThrough();
  const conn = new Connection(input, new PassThrough());
  const heard: unknown[] = [];
  conn.on("chat.text", (p) => heard.push(p));
  const texts = ["héllo", "🦔🦔", "中文\n", ""];
  for (const b of Buffer.from(texts.map((p) => frame({ t: "ev", m: "chat.text", p })).join(""))) input.write(Buffer.from([b]));
  await until(() => heard.length === texts.length);
  assert.deepEqual(heard, texts);
  conn.close("done");
});

test("a frame over the limit closes the connection", async () => {
  // The reader: a frame of max bytes is read, one of max + 1 isn't, and that's known before its line ends;
  // nothing is read after it
  const line = frame({ t: "ev", m: "x", p: "y".repeat(100) });
  const size = Buffer.byteLength(line) - 1; // (the "\n" isn't the frame's)
  assert.equal(read([Buffer.from(line)], size).got.length, 1);
  assert.deepEqual(read([Buffer.from(line.slice(0, -1))], size - 1), { got: [], errors: [`a frame over the limit of ${size - 1} bytes`] });
  assert.equal(read([Buffer.from(line), Buffer.from(line + line)], size - 1).errors.length, 1);

  // A connection: MAX_FRAME + 1 bytes with no line end yet
  const { win, core, coreLog, toCore } = tappedPair();
  win.handle("window.focus", () => new Promise(() => undefined));
  const pending = core.request("window.focus");
  const reason = closing(core);
  toCore.write(Buffer.alloc(MAX_FRAME + 1, "A"));
  assert.equal(await reason, OVER);
  assert.ok(core.closed);
  await assert.rejects(pending, { message: `closed: ${OVER}` });
  await until(() => win.closed); // (the window hears the core hang up)
  assert.ok(!coreLog.some((l) => l.includes("AAAA")), coreLog.join("\n"));
});

test("a line that isn't JSON closes the connection", async () => {
  // The reader: not JSON, JSON that isn't an object, an unknown t, a frame without what its t needs
  const errors = (line: string) => {
    const r = read([Buffer.from(line + "\n")]);
    assert.deepEqual(r.got, [], line);
    return r.errors;
  };
  for (const line of ["the chat says hi", '{"t":"ev",', "[1,2]", '"ev"', "null", "42", ""]) {
    assert.deepEqual(errors(line), ["a line that isn't a JSON object"], line);
  }
  assert.deepEqual(errors('{"t":"shout","m":"x"}'), ['a frame of unknown type "shout"']);
  assert.deepEqual(errors('{"m":"x"}'), ["a frame of unknown type"]);
  for (const line of ['{"t":"req","m":"x"}', '{"t":"req","id":"1","m":"x"}', '{"t":"req","id":1.5,"m":"x"}', '{"t":"req","id":1}',
    '{"t":"res","id":1}', '{"t":"res","id":1,"ok":false}', '{"t":"res","ok":true}', '{"t":"ev"}', '{"t":"ev","m":7}']) {
    assert.deepEqual(errors(line), [`a malformed ${(JSON.parse(line) as { t: string }).t} frame`], line);
  }

  // A connection: it closes, telling the other end why last (CLOSING), so the other end knows this end lives on
  const { win, core, coreLog, toCore, byCore } = tappedPair();
  const heard: unknown[] = [];
  win.on(CLOSING, (p) => heard.push(p));
  const reason = closing(core);
  toCore.write("the chat says hi\n");
  assert.equal(await reason, "a line that isn't a JSON object");
  await until(() => win.closed);
  assert.deepEqual(heard, [{ reason: "a line that isn't a JSON object" }]);
  assert.deepEqual(byCore, [{ t: "ev", m: CLOSING, p: { reason: "a line that isn't a JSON object" } }]);
  assert.ok(!coreLog.some((l) => l.includes("chat says")), coreLog.join("\n"));
});

// A line that comes a byte at a time is kept in one buffer that grows as it fills (doubling), not one per piece:
// each piece's own Buffer, kept, cost ~500 bytes for each byte
test("a line that comes a byte at a time is kept in one buffer", () => {
  const got: Frame[] = [];
  const reader = new FrameReader((f) => got.push(f), () => undefined);
  const line = Buffer.from(frame({ t: "ev", m: "x", p: "y".repeat(100_000) }));
  for (let i = 0; i < line.length - 1; i++) reader.push(Buffer.from([line[i]]));
  const kept = reader as unknown as { pieces?: Buffer[]; buf?: Buffer };
  assert.equal(kept.pieces === undefined, true, "no list of pieces");
  assert.ok(kept.buf instanceof Buffer && kept.buf.length >= line.length - 1 && kept.buf.length <= 2 * line.length, `one buffer (${kept.buf?.length})`);
  reader.push(Buffer.from("\n{\"t\":\"ev\",\"m\":\"z\"}"));
  assert.deepEqual(got.map((f) => (f.t === "ev" ? [f.m, typeof f.p === "string" ? f.p.length : -1] : f.t)), [["x", 100_000]]);
  reader.push(Buffer.from("\n"));
  assert.deepEqual(got.map((f) => (f.t === "ev" ? f.m : f.t)), ["x", "z"], "and the next line after it, whole");
  assert.ok(kept.buf!.length < line.length, "a big line's buffer isn't kept once it's read");
});

// The hello, welcome or refusal that came before anyone listened is held for the first listener: a few, never more
test("more handshake frames than a few before anyone listens close the connection", { timeout: 5000 }, async () => {
  const { core, toCore } = tappedPair();
  const reason = closing(core);
  const hello = frame({ t: "refused", reason: "x" });
  for (let i = 0; i < 4; i++) toCore.write(hello);
  await turns();
  assert.equal(core.closed, false, "four are held");
  toCore.write(hello);
  assert.equal(await reason, "more than 4 handshake frames before anyone read them");
});

test("requests both ways get their own replies, out of order", async () => {
  const { win, core, byWindow, byCore } = tappedPair();
  const answers = new Map<string, (v: unknown) => void>();
  const later = (side: string) => (p: unknown) => new Promise((done) => { answers.set(`${side} ${String(p)}`, done); });
  core.handle("core.later", later("core"));
  win.handle("window.later", later("window"));
  const fromWindow = ["a", "b", "c"].map((p) => win.request("core.later", p));
  const fromCore = ["x", "y"].map((p) => core.request("window.later", p));
  await until(() => answers.size === 5);
  for (const [key, value] of [["core c", "C"], ["window y", "Y"], ["core a", "A"], ["window x", "X"], ["core b", "B"]]) answers.get(key)!(value);
  assert.deepEqual(await Promise.all(fromWindow), ["A", "B", "C"]);
  assert.deepEqual(await Promise.all(fromCore), ["X", "Y"]);
  // Each side counts its own ids up; the replies carry the ids they answer, in the order they were answered
  assert.deepEqual(reqIds(byWindow), [1, 2, 3]);
  assert.deepEqual(reqIds(byCore), [1, 2]);
  assert.deepEqual(resIds(byCore), [3, 1, 2]);
  assert.deepEqual(resIds(byWindow), [2, 1]);
  win.close("done");
});

test("a handler's error rejects the request with its message", async () => {
  const [win, core] = connectionPair();
  core.handle("throws", () => { throw new Error("no such chat"); });
  core.handle("rejects", async () => { throw new Error("the folder is gone"); });
  core.handle("throws.plain", () => { throw "not an Error"; });
  await assert.rejects(win.request("throws"), (e: unknown) => e instanceof Error && e.message === "no such chat");
  await assert.rejects(win.request("rejects"), { message: "the folder is gone" });
  await assert.rejects(win.request("throws.plain"), { message: "not an Error" });
  // The connection goes on
  core.handle("echo", (p) => p);
  assert.deepEqual(await win.request("echo", { n: 1 }), { n: 1 });
  assert.equal(await win.request("echo"), undefined);
  assert.ok(!win.closed && !core.closed);
  win.close("done");
});

test("an unknown method is an error reply, not a crash", async () => {
  const [win, core] = connectionPair();
  await assert.rejects(win.request("no.such"), { message: "unknown method no.such" });
  const first = core.handle("once", () => 1);
  assert.equal(await win.request("once"), 1);
  assert.throws(() => core.handle("once", () => 2), { message: "once is handled already" });
  first.dispose();
  await assert.rejects(win.request("once"), { message: "unknown method once" });
  core.handle("once", () => 3);
  first.dispose(); // (the first handler's dispose doesn't take the new one away)
  assert.equal(await win.request("once"), 3);
  assert.ok(!win.closed && !core.closed);
  win.close("done");
});

test("events arrive in the order sent", async () => {
  const [win, core] = connectionPair();
  const heard: string[] = [];
  core.on("a", (p) => heard.push(`a${String(p)}`));
  const second = core.on("a", (p) => heard.push(`a'${String(p)}`));
  core.on("b", (p) => heard.push(`b${String(p)}`));
  const expected: string[] = [];
  for (let i = 0; i < 300; i++) {
    win.notify(i % 3 ? "a" : "b", i);
    expected.push(...(i % 3 ? [`a${i}`, `a'${i}`] : [`b${i}`]));
  }
  win.notify("nobody.listens", "x".repeat(100_000)); // (dropped; past what the stream buffers, so what follows waits)
  win.notify("b", "last");
  expected.push("blast");
  await until(() => heard.includes("blast"));
  assert.deepEqual(heard, expected);
  // One subscribed after an event doesn't hear it; one disposed hears nothing more
  const late: unknown[] = [];
  core.on("nobody.listens", (p) => late.push(p));
  second.dispose();
  win.notify("a", "again");
  await until(() => heard.includes("aagain"));
  assert.deepEqual(late, []);
  assert.ok(!heard.includes("a'again"));
  // And the other way
  const toWindow: unknown[] = [];
  win.on("w", (p) => toWindow.push(p));
  for (let i = 0; i < 50; i++) core.notify("w", i);
  await until(() => toWindow.length === 50);
  assert.deepEqual(toWindow, [...Array(50).keys()]);
  win.close("done");
});

test("while the stream takes no more, frames wait for its drain, then go out in order; a close sends them first", async () => {
  // An output nobody reads yet: it fills past its 1 KB, and write() says so
  const output = new PassThrough({ highWaterMark: 1024 });
  const write = output.write.bind(output) as (chunk: Buffer) => boolean;
  let full = false;
  let writesWhileFull = 0;
  output.on("drain", () => { full = false; }); // (before the connection's: it then writes again)
  output.write = ((chunk: Buffer) => {
    if (full) writesWhileFull++;
    const more = write(chunk);
    if (!more) full = true;
    return more;
  }) as typeof output.write;
  const conn = new Connection(new PassThrough(), output);
  for (let i = 0; i < 100; i++) conn.notify("n", { i, pad: "p".repeat(100) });
  assert.ok(full);
  const got: Frame[] = [];
  let ended = false;
  const reader = new FrameReader((f) => got.push(f), (why) => assert.fail(why));
  output.on("end", () => { ended = true; });
  output.on("data", (chunk: Buffer) => reader.push(chunk)); // (reading now: it drains)
  await until(() => got.length === 100);
  assert.equal(writesWhileFull, 0);
  assert.deepEqual(got.map((f) => (f.t === "ev" ? (f.p as { i: number }).i : -1)), [...Array(100).keys()]);
  // Full again, then closed: what waited goes out before the end (into the stream at once: nothing comes after)
  output.pause();
  for (let i = 100; i < 200; i++) conn.notify("n", { i, pad: "p".repeat(100) });
  assert.equal(writesWhileFull, 0);
  conn.send({ t: "refused", reason: "going" });
  conn.close("refused: going");
  output.resume();
  await until(() => ended);
  assert.equal(got.length, 201);
  assert.deepEqual(got.slice(100, 200).map((f) => (f.t === "ev" ? (f.p as { i: number }).i : -1)), [...Array(100).keys()].map((i) => i + 100));
  assert.deepEqual(got[200], { t: "refused", reason: "going" });
});

test("an other end that never reads: past MAX_OUTBOX waiting, the connection closes and drops what waited", async () => {
  const output = new PassThrough({ highWaterMark: 1024 }); // (nobody reads it, ever)
  const write = output.write.bind(output) as (chunk: Buffer) => boolean;
  let given = 0; // (bytes handed to the stream)
  output.write = ((chunk: Buffer) => { given += chunk.length; return write(chunk); }) as typeof output.write;
  const log: string[] = [];
  const conn = new Connection(new PassThrough(), output, (m) => log.push(m));
  const reason = closing(conn);
  const pending = conn.request("window.state"); // (small: into the stream)
  const state = "s".repeat(8 * 1024 * 1024);
  let sent = 0;
  while (!conn.closed && sent < 20) {
    conn.notify("state", state);
    sent++;
  }
  assert.ok(conn.closed, `still open after ${sent} frames of 8 MiB`);
  assert.equal(await reason, READS_TOO_SLOWLY);
  assert.equal(READS_TOO_SLOWLY, "the other end reads too slowly");
  assert.equal(MAX_OUTBOX, 2 * MAX_FRAME);
  // The first went into the stream; then MAX_OUTBOX / 8 MiB of them waiting (each a frame a little over 8 MiB) were
  // past it
  assert.equal(sent, MAX_OUTBOX / state.length + 1);
  await assert.rejects(pending, { message: `closed: ${READS_TOO_SLOWLY}` });
  assert.ok(given < 2 * state.length, `${given} bytes handed to the stream`); // (what waited wasn't)
  assert.ok(output.writableEnded);
  assert.ok(log.includes(`closed: ${READS_TOO_SLOWLY}`));
});

test("closing rejects every pending request with the reason", async () => {
  const [win, core] = connectionPair();
  const never = () => new Promise(() => undefined);
  core.handle("never", never);
  win.handle("never", never);
  const reasons: string[] = [];
  win.onClose((r) => reasons.push(r));
  const coreClosed = closing(core);
  const mine = [win.request("never", 1), win.request("never", 2, 60_000)]; // (its timer goes with it)
  const theirs = core.request("never");
  await turns();
  win.close("the window is going");
  for (const pending of mine) await assert.rejects(pending, { message: "closed: the window is going" });
  assert.ok(win.closed);
  assert.deepEqual(reasons, ["the window is going"]);
  // The core hears the window hang up; its own request rejects with its reason
  const reason = await coreClosed;
  assert.equal(reason, "the other end closed");
  await assert.rejects(theirs, { message: "closed: the other end closed" });
  // After the close a request rejects at once, and closing again changes nothing
  await assert.rejects(win.request("never"), { message: "closed: the window is going" });
  win.close("again");
  assert.deepEqual(reasons, ["the window is going"]);
});

test("a request with a timeout rejects after it, and its late reply is dropped", async () => {
  const { win, core, winLog } = tappedPair();
  let answer!: (v: unknown) => void;
  core.handle("slow", () => new Promise((done) => { answer = done; }));
  const started = Date.now();
  await assert.rejects(win.request("slow", undefined, 50), { message: "no answer to slow in 50 ms" });
  assert.ok(Date.now() - started >= 45);
  answer("late");
  await until(() => winLog.includes("dropped the reply to request 1 (no longer waited for)"));
  // The connection goes on, and the next request gets its own reply
  core.handle("quick", () => "quick");
  assert.equal(await win.request("quick"), "quick");
  assert.ok(!win.closed && !core.closed);
  win.close("done");
});

test("a frame that can't be sent: the request rejects, the connection stays open", async () => {
  const [win, core] = connectionPair();
  core.handle("paste", (p) => (p as string).length);
  core.handle("big", () => "y".repeat(MAX_FRAME));
  await assert.rejects(win.request("paste", "x".repeat(MAX_FRAME)), { message: `paste not sent: ${OVER}` });
  await assert.rejects(win.request("big"), { message: `the reply to big not sent: ${OVER}` });
  const loop: Record<string, unknown> = {};
  loop.self = loop;
  await assert.rejects(win.request("paste", loop), { message: "paste not sent: not JSON" });
  assert.equal(await win.request("paste", "x"), 1);
  assert.ok(!win.closed && !core.closed);
  win.close("done");
});

// (an event the other end keeps what it shows by: methods.ts KEPT_CURRENT. Dropped, the window would go on showing
// what's no longer so; closed, it reconnects or runs the core itself)
test("an event that can't be sent: dropped, or with orClose the connection closes, saying which", { timeout: 20000 }, async () => {
  const { win, core, coreLog } = tappedPair();
  const heard: unknown[] = [];
  win.on("surface.post", (p) => heard.push(p));
  win.on("terminal.sendText", (p) => heard.push(p));
  core.notify("terminal.sendText", "x".repeat(MAX_FRAME));
  const loop: Record<string, unknown> = {};
  loop.self = loop;
  core.notify("surface.post", loop);
  core.notify("surface.post", "small");
  await turns();
  assert.deepEqual(heard, ["small"]);
  assert.ok(!core.closed, "dropped: it goes on");
  assert.deepEqual(coreLog, [`terminal.sendText not sent: ${OVER}`, "surface.post not sent: not JSON"]);
  const reason = closing(core);
  core.notify("surface.post", "x".repeat(MAX_FRAME), true);
  assert.equal(await reason, `surface.post not sent: ${OVER}`);
  await until(() => win.closed);
  const [, end] = connectionPair();
  const ended = closing(end);
  end.notify("window.show", loop, true);
  assert.equal(await ended, "window.show not sent: not JSON");
});

// (the window can't tell this close from the core's crash by the stream: the core says why first, so the window
// runs the core itself rather than reconnect to the same state that couldn't be sent)
test("a close for an event that can't be sent (orClose) tells the other end why, last, before the stream ends", { timeout: 20000 }, async () => {
  const { win, core, byCore } = tappedPair();
  const heard: unknown[] = [];
  win.on(CLOSING, (p) => heard.push(p));
  const winClosed = closing(win);
  core.notify("window.show", { view: 1 }, true);
  core.notify("surface.post", "x".repeat(MAX_FRAME), true);
  assert.equal(await winClosed, "the other end closed");
  assert.deepEqual(heard, [{ reason: `surface.post not sent: ${OVER}` }], "heard before the close");
  assert.deepEqual(byCore.map((f) => (f.t === "ev" ? f.m : f.t)), ["window.show", CLOSING]);
  assert.equal(CLOSING, "closing");
  // (not JSON: the same; any other close says nothing)
  const other = tappedPair();
  const loop: Record<string, unknown> = {};
  loop.self = loop;
  other.core.notify("page.post", loop, true);
  await until(() => other.win.closed);
  assert.deepEqual(other.byCore, [{ t: "ev", m: CLOSING, p: { reason: "page.post not sent: not JSON" } }]);
  for (const how of ["close", "dispose"] as const) {
    const end = tappedPair();
    end.core.notify("window.show", "x".repeat(MAX_FRAME)); // (dropped, without orClose)
    if (how === "close") end.core.close("done");
    else end.core.dispose();
    await until(() => end.win.closed);
    assert.deepEqual(end.byCore, [], how);
  }
});

// (a reader that slow can't be told anything in time: it's closed as it was before the closing event)
test("the outbox too full for the closing event: closed without it", { timeout: 60000 }, async () => {
  const output = new PassThrough({ highWaterMark: 1024 }); // (nobody reads it, ever)
  const write = output.write.bind(output) as (chunk: Buffer) => boolean;
  const starts: string[] = []; // (each chunk handed to the stream: how it starts)
  output.write = ((chunk: Buffer) => { starts.push(chunk.subarray(0, 40).toString("utf8")); return write(chunk); }) as typeof output.write;
  const conn = new Connection(new PassThrough(), output);
  const reason = closing(conn);
  const frameOf = (p: string) => Buffer.byteLength(frame({ t: "ev", m: "state", p }));
  const overhead = frameOf("");
  conn.notify("state", "s".repeat(4096)); // (into the stream, which takes no more: the rest wait)
  const eighth = MAX_OUTBOX / 8;
  const state = "s".repeat(eighth - overhead);
  for (let i = 0; i < 7; i++) conn.notify("state", state);
  conn.notify("state", "s".repeat(eighth - overhead - 10)); // (10 bytes left of MAX_OUTBOX: the closing event is bigger)
  assert.equal(conn.closed, false);
  assert.equal(frameOf(state), eighth);
  conn.notify("surface.post", "x".repeat(MAX_FRAME), true);
  assert.equal(await reason, `surface.post not sent: ${OVER}`);
  assert.equal(starts.length, 9, "what waited went out, and nothing after it");
  assert.ok(starts.every((s) => s.startsWith('{"t":"ev","m":"state"')), starts.join("\n"));
});

test("the log has reasons and method names, never what the frames carry", async () => {
  const SECRET = "pineapple";
  const { win, core, winLog, coreLog, toCore } = tappedPair();
  core.handle("fails", () => { throw new Error(`the chat says ${SECRET}`); });
  let answer!: (v: unknown) => void;
  core.handle("slow", () => new Promise((done) => { answer = done; }));
  core.on("listener.throws", () => { throw new Error(`the chat says ${SECRET}`); });
  await assert.rejects(win.request("fails", SECRET), { message: `the chat says ${SECRET}` });
  await assert.rejects(win.request("unknown.thing", SECRET), { message: "unknown method unknown.thing" });
  await assert.rejects(win.request("slow", SECRET, 20), { message: "no answer to slow in 20 ms" });
  answer(SECRET);
  win.notify("nobody.listens", SECRET);
  win.notify("listener.throws", SECRET);
  win.notify("chats.paste", SECRET.repeat(MAX_FRAME / SECRET.length + 1));
  await until(() => coreLog.some((l) => l.includes("listener.throws")) && winLog.some((l) => l.includes("dropped the reply")));
  const reason = closing(core);
  toCore.write(`the chat says ${SECRET}\n`);
  await reason;
  await until(() => win.closed);
  const all = [...winLog, ...coreLog];
  for (const line of ["unknown method unknown.thing", "a listener of listener.throws threw", `chats.paste not sent: ${OVER}`,
    "dropped the reply to request 3 (no longer waited for)", "closed: a line that isn't a JSON object"]) {
    assert.ok(all.includes(line), `${line} in:\n${all.join("\n")}`);
  }
  assert.deepEqual(all.filter((l) => l.includes(SECRET)), []);
});

const WINDOW: WindowHello = {
  sessionId: "window-1", remoteName: "ssh-remote", remoteAuthority: "ssh-remote+lab", web: false, focused: true, inUse: true,
  folders: [{ name: "den", path: "/home/u/den", remote: true, uri: "vscode-remote://ssh-remote+lab/home/u/den" }],
  settings: { python: "python3" },
  inspect: { python: { global: "python3" } },
  other: { "editor.fontFamily": "monospace" },
  state: { "chatPanes.sideOpen": true },
  variables: { HOME: "/home/u", PATH: "/usr/bin" },
  editor: { claudeCodeInstalled: true, localPanelConfigDir: "/home/u/.claude", localPanelProfileKey: "" },
  chats: { openLater: false, sideBar: false, sideShown: false, sideMade: false },
  pages: [{ id: "dashboard", editorTab: false, visible: true, ready: true }],
};
const HELLO = { client: "vscode" as const, settingsQuery: "@ext:talpy-den.talpy-den", window: WINDOW };

test("hello: same protocol and build → resolved, and the window hears welcome only once welcome() is sent", async () => {
  const [win, core] = connectionPair();
  const heard = coreHello(core, "b1", 5000);
  let welcomed: Welcome | undefined;
  const answered = clientHello(win, HELLO, "b1", 5000).then((w) => { welcomed = w; });
  const hello = await heard;
  assert.deepEqual(hello, { t: "hello", protocol: PROTOCOL, build: "b1", subscribe: ["session"], ...HELLO } satisfies Hello);
  await turns();
  assert.equal(welcomed, undefined);
  // The caller puts its handlers in place, then welcomes: a request right after it finds them
  core.handle("session.ping", () => "pong");
  welcome(core, "b1", "session-1");
  await answered;
  assert.deepEqual(welcomed, { t: "welcome", protocol: PROTOCOL, build: "b1", session: "session-1" });
  assert.equal(await win.request("session.ping"), "pong");
  assert.ok(!win.closed && !core.closed);
  win.close("done");
});

test("hello: another build → refused, naming both builds", async () => {
  const [win, core] = connectionPair();
  const heard = coreHello(core, "core-build", 5000);
  const answered = clientHello(win, HELLO, "window-build", 5000);
  const refusal = "refused: another build (the core's core-build, the client's window-build)";
  await Promise.all([assert.rejects(answered, { message: refusal }), assert.rejects(heard, { message: refusal })]);
  assert.ok(win.closed && core.closed);
});

// (the app, release 3's, is the second kind of client: the same protocol, its own client)
test("hello: an app client is welcomed", async () => {
  const [win, core] = connectionPair();
  const heard = coreHello(core, "b1", 5000);
  const answered = clientHello(win, { ...HELLO, client: "app" }, "b1", 5000);
  const hello = await heard;
  assert.deepEqual([hello.client, hello.protocol, core.closed], ["app", PROTOCOL, false]);
  welcome(core, "b1", "session-1");
  assert.equal((await answered).session, "session-1");
  assert.ok(!win.closed && !core.closed);
  win.close("done");
});

test("hello: an unknown client is still refused", async () => {
  const [win, core] = connectionPair();
  const heard = coreHello(core, "b1", 5000);
  const answered = clientHello(win, { ...HELLO, client: "phone" as never }, "b1", 5000);
  const refusal = 'refused: an unknown client "phone"';
  await Promise.all([assert.rejects(answered, { message: refusal }), assert.rejects(heard, { message: refusal })]);
  assert.ok(win.closed && core.closed);
});

test("hello: another protocol, an unknown subscription, or a frame before it → refused", async () => {
  const good: Hello = { t: "hello", protocol: PROTOCOL, build: "b1", subscribe: ["session"], ...HELLO };
  const cases: [unknown, string][] = [
    [{ ...good, protocol: PROTOCOL + 1 }, `protocol ${PROTOCOL + 1} (the core's is ${PROTOCOL})`],
    [{ ...good, subscribe: ["session", "summary"] }, 'an unknown subscription "summary"'],
    [{ ...good, subscribe: [] }, 'a hello that doesn\'t subscribe to ["session"]'],
    [{ ...good, subscribe: "session" }, 'a hello that doesn\'t subscribe to ["session"]'],
    [{ ...good, window: null }, "a malformed hello"],
    [{ ...good, settingsQuery: 3 }, "a malformed hello"],
    [{ t: "welcome", protocol: PROTOCOL, build: "b1", session: "s" }, "a welcome before the hello"],
  ];
  for (const [sent, why] of cases) {
    const [win, core] = connectionPair();
    const heard = coreHello(core, "b1", 5000);
    const answers: (Welcome | Refused | Hello)[] = [];
    win.onHandshake((f) => answers.push(f));
    win.send(sent as Hello);
    await assert.rejects(heard, { message: `refused: ${why}` }, why);
    await until(() => win.closed);
    assert.deepEqual(answers, [{ t: "refused", reason: why }], why);
    assert.ok(core.closed, why);
  }
});

test("no hello in time: the core closes", async () => {
  const [win, core] = connectionPair();
  await assert.rejects(coreHello(core, "b1", 50), { message: "no hello in 50 ms" });
  assert.ok(core.closed);
  await until(() => win.closed);
  // A request before the hello finds no handler; it doesn't stand in for the hello
  const [win2, core2] = connectionPair();
  const heard = coreHello(core2, "b1", 80);
  await assert.rejects(win2.request("session.ping"), { message: "unknown method session.ping" });
  await assert.rejects(heard, { message: "no hello in 80 ms" });
  await until(() => win2.closed);
});

test("no welcome in time, or the core goes: the window's hello rejects", async () => {
  const [win, core] = connectionPair();
  await assert.rejects(clientHello(win, HELLO, "b1", 50), { message: "no answer in 50 ms" });
  assert.ok(win.closed);
  await until(() => core.closed);
  const [win2, core2] = connectionPair();
  const answered = clientHello(win2, HELLO, "b1", 5000);
  core2.close("the core is stopping");
  await assert.rejects(answered, { message: "closed: the other end closed" });
  // A welcome of another build than the window's (a core that skipped its check) isn't taken
  const [win3, core3] = connectionPair();
  const heard3 = coreHello(core3, "b1", 5000);
  const answered3 = clientHello(win3, HELLO, "b1", 5000);
  await heard3;
  welcome(core3, "b2", "s");
  await assert.rejects(answered3, { message: "closed: a welcome of another build (the core's b2, the client's b1)" });
});

test("a hello that comes before coreHello listens (an await between) still resolves; held frames go to the first listener, in order", async () => {
  const [win, core] = connectionPair();
  const answered = clientHello(win, HELLO, "b1", 5000);
  await turns(); // (the hello is in, nobody listening yet)
  const hello = await coreHello(core, "b1", 5000);
  assert.deepEqual(hello, { t: "hello", protocol: PROTOCOL, build: "b1", subscribe: ["session"], ...HELLO } satisfies Hello);
  welcome(core, "b1", "session-1");
  assert.equal((await answered).session, "session-1");
  win.close("done");

  // Held in order for the first listener, a microtask after it subscribes; what comes meanwhile goes after them; a
  // later listener hears only what comes later
  const [a, b] = connectionPair();
  const sent: Frame[] = [{ t: "refused", reason: "one" }, { t: "welcome", protocol: PROTOCOL, build: "b1", session: "two" }];
  for (const f of sent) a.send(f as Welcome | Refused);
  await turns();
  const first: Frame[] = [];
  b.onHandshake((f) => first.push(f));
  assert.deepEqual(first, []);
  a.send({ t: "refused", reason: "three" });
  await turns();
  assert.deepEqual(first, [...sent, { t: "refused", reason: "three" }]);
  const second: Frame[] = [];
  b.onHandshake((f) => second.push(f));
  a.send({ t: "refused", reason: "four" });
  await turns();
  assert.deepEqual(second, [{ t: "refused", reason: "four" }]);
  assert.deepEqual(first.at(-1), { t: "refused", reason: "four" }); // (and the first still hears)
  a.close("done");
});

test("a name or reason the other end sent is cut to 60 characters in the log and in errors", async () => {
  const { win, core, winLog, coreLog } = tappedPair();
  const long = "m".repeat(10_000);
  const cut = `${"m".repeat(60)}…`;
  await assert.rejects(win.request(long), { message: `unknown method ${cut}` });
  assert.ok(coreLog.includes(`unknown method ${cut}`), coreLog.join("\n"));
  // A refusal's reason, as the window's hello rejects with it and logs its close
  const answered = clientHello(win, HELLO, "b1", 5000);
  core.send({ t: "refused", reason: "r".repeat(10_000) }); // (a core's reason of any length)
  const reason = `refused: ${"r".repeat(200)}…`; // (a sentence: the names in it are cut to 60 each)
  await assert.rejects(answered, { message: reason });
  assert.ok(winLog.includes(`closed: ${reason}`), winLog.join("\n"));
  for (const line of [...winLog, ...coreLog]) assert.ok(line.length < 250, line);
});

test("BUILD is esbuild's TALPY_DEN_BUILD: \"test\" in the tests' bundle", () => {
  assert.equal(BUILD, "test");
});

// A Unix socket in a temp folder of mode 0700, the core's end of it a Connection (with its log); removed by end()
async function unixSocket(): Promise<{ core: Connection; coreLog: string[]; client: net.Socket; end(): Promise<void> }> {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "talpy-den-protocol-"));
  fs.chmodSync(dir, 0o700);
  assert.equal(fs.statSync(dir).mode & 0o777, 0o700);
  const server = net.createServer();
  try {
    const file = path.join(dir, "core.sock");
    const accepted = new Promise<net.Socket>((done) => server.once("connection", done));
    await new Promise<void>((done, fail) => { server.once("error", fail); server.listen(file, done); });
    const client = net.createConnection(file);
    await new Promise<void>((done, fail) => { client.once("connect", done); client.once("error", fail); });
    const socket = await accepted;
    const coreLog: string[] = [];
    const core = new Connection(socket, socket, (m) => coreLog.push(m));
    return {
      core, coreLog, client,
      end: async () => {
        client.destroy();
        socket.destroy();
        await new Promise<void>((done) => server.close(() => done()));
        fs.rmSync(dir, { recursive: true, force: true });
      },
    };
  } catch (err) {
    server.close();
    fs.rmSync(dir, { recursive: true, force: true });
    throw err;
  }
}

test("a 27 MB frame crosses a real Unix socket", async () => {
  const { core, client, end } = await unixSocket();
  try {
    const win = new Connection(client, client);
    // A picture of 20 MiB as a data: URL (about 27 MB), a caption of characters of more than one byte; echoed
    // back, so as many bytes go the other way
    const picture = `data:image/png;base64,${randomBytes(20 * 1024 * 1024).toString("base64")}`;
    assert.ok(picture.length > 27_000_000 && picture.length < MAX_FRAME);
    const sent = { picture, caption: "Talpy 🦔 sieht héllo" };
    const order: string[] = [];
    core.on("before", () => order.push("before"));
    core.handle("paste", (p) => { order.push("paste"); return p; });
    core.on("after", () => order.push("after"));
    core.handle("ping", () => "pong");
    win.notify("before");
    const back = win.request("paste", sent);
    win.notify("after"); // (waits behind the picture, as the socket takes it)
    assert.deepEqual(await back, sent);
    assert.equal(await win.request("ping"), "pong");
    assert.deepEqual(order, ["before", "paste", "after"]);
    assert.ok(!win.closed && !core.closed);
    win.close("done");
    await until(() => core.closed);
  } finally {
    await end();
  }
});

test("a frame of 41 MB closes the connection", async () => {
  const { core, coreLog, client, end } = await unixSocket();
  try {
    const reason = closing(core);
    const pending = core.request("window.focus");
    let hungUp = false;
    client.on("error", () => undefined); // (the core may hang up before all of it is written)
    client.on("data", () => undefined);
    client.on("end", () => { hungUp = true; });
    client.write('{"t":"ev","m":"chats.paste","p":"');
    client.write(Buffer.alloc(41 * 1024 * 1024, "A"));
    client.write('"}\n');
    assert.equal(await reason, OVER);
    assert.ok(core.closed);
    await assert.rejects(pending, { message: `closed: ${OVER}` });
    await until(() => hungUp); // (the window hears the core hang up)
    assert.ok(!coreLog.some((l) => l.includes("AAAA")), coreLog.join("\n"));
  } finally {
    await end();
  }
});
