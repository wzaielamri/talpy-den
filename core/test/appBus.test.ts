// The app's own name on the session bus (core/src/platform/linux/appBus.ts): owned, answering KWin's owner only, on
// a dbus-daemon of the test's own (support/privateBus.ts; skipped where there's none), never the owner's bus. KWin
// is a SessionBus of the test's that owns org.kde.KWin; a stranger, one that doesn't. The connection's end is tried
// on a Unix socket of the test's own, since dbus-daemon never passes a malformed message on.

import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import * as fs from "node:fs";
import * as net from "node:net";
import * as os from "node:os";
import * as path from "node:path";
import { after, afterEach, before, test } from "node:test";
import type { Disposable } from "../src/events";
import { APP_BUS, AppBus, KWIN_NAME } from "../src/platform/linux/appBus";
import { BUS, BUS_ERROR, type BusMessage, marshal, SessionBus, unmarshal } from "../src/platform/linux/dbus";
import { noDbusDaemon, onPath, type PrivateBus, privateBus } from "./support/privateBus";

const onBus = { skip: noDbusDaemon };
const linuxOnly = { skip: process.platform !== "linux" && "the session bus is Linux's" };

let bus: PrivateBus;
let probe: SessionBus; // (asks the bus who owns what)
const opened: Disposable[] = [];
const logs: string[] = [];
const log = (m: string) => logs.push(m);

before(async () => {
  if (noDbusDaemon) return;
  bus = await privateBus();
  probe = (await SessionBus.connect(bus.env, log))!;
});
// Each test starts with the app's name and KWin's free
afterEach(async () => {
  for (const d of opened.splice(0)) d.dispose();
  if (!probe) return;
  assert.ok(await until(async () => (await probe.nameOwner(APP_BUS.name)) === null && (await probe.nameOwner(KWIN_NAME)) === null), "the names free again");
  logs.length = 0;
});
after(async () => {
  probe?.dispose();
  await bus?.stop();
});

async function until(what: () => boolean | Promise<boolean>, ms = 5000): Promise<boolean> {
  const end = Date.now() + ms;
  while (!(await what())) {
    if (Date.now() > end) return false;
    await new Promise((done) => setTimeout(done, 10));
  }
  return true;
}

async function connection(): Promise<SessionBus> {
  const c = await SessionBus.connect(bus.env, log);
  assert.ok(c, "connected to the private bus");
  opened.push(c);
  return c;
}

async function kwin(): Promise<SessionBus> {
  const c = await connection();
  assert.equal(await c.requestName(KWIN_NAME), "owner");
  return c;
}

async function app(): Promise<AppBus> {
  const a = await AppBus.start(bus.env, log);
  assert.ok(a, "the app's name owned");
  opened.push(a);
  return a;
}

const call = (from: SessionBus, member: string, signature: string, body: (string | number)[]) =>
  from.call(APP_BUS.name, APP_BUS.path, APP_BUS.iface, member, signature, body);
const tell = (from: SessionBus, word: unknown) => call(from, "Tell", "s", [JSON.stringify(word)]);
const ask = (from: SessionBus, word: unknown) => call(from, "Ask", "s", [JSON.stringify(word)]);

function told(a: AppBus): unknown[] {
  const words: unknown[] = [];
  a.onTell((w) => words.push(w));
  return words;
}

function refused(r: BusMessage, what: string): void {
  assert.deepEqual([r.type, r.errorName, r.body], ["error", BUS_ERROR.accessDenied, ["Access denied"]], what);
}

test("the name is the app's; a second app finds it taken", onBus, async () => {
  const first = await app();
  assert.match((await probe.nameOwner(APP_BUS.name)) ?? "", /^:/);
  assert.equal(await AppBus.start(bus.env, log), null);
  assert.deepEqual(logs.filter((l) => !l.startsWith("The app is on the session bus")), [
    `The app's name on the session bus (${APP_BUS.name}) is another program's: this app goes on without KWin's word`,
  ]);
  first.dispose();
  assert.ok(await until(async () => (await probe.nameOwner(APP_BUS.name)) === null), "the name freed with its connection");
});

test("Tell from KWin's owner reaches onTell", onBus, async () => {
  const k = await kwin();
  const words = told(await app());
  const r = await tell(k, { shown: [{ id: 7, seen: false }] });
  assert.deepEqual([r.type, r.signature, r.body], ["return", "", []]);
  assert.deepEqual(words, [{ shown: [{ id: 7, seen: false }] }]);
});

test("Ask from KWin's owner gets the answer as JSON", onBus, async () => {
  const k = await kwin();
  const a = await app();
  assert.deepEqual((await ask(k, { place: "a" })).body, ["{}"], "no one answers: {}");
  const asked: unknown[] = [];
  const answering = a.answer(async (word) => {
    asked.push(word);
    return { x: 10, y: 20, title: "Café ☕" };
  });
  const r = await ask(k, { place: "chat-1" });
  assert.deepEqual([r.type, r.signature], ["return", "s"]);
  assert.deepEqual(JSON.parse(r.body[0] as string), { x: 10, y: 20, title: "Café ☕" });
  assert.deepEqual(asked, [{ place: "chat-1" }]);
  answering.dispose();
  assert.deepEqual((await ask(k, { place: "a" })).body, ["{}"], "its answer gone: {}");
});

test("a call from a connection that doesn't own org.kde.KWin is refused and tells nothing", onBus, async () => {
  const a = await app();
  const words = told(a);
  let asked = 0;
  a.answer(async () => ++asked);
  const stranger = await connection();
  refused(await tell(stranger, { a: 1 }), "no KWin: a Tell refused");
  refused(await ask(stranger, { a: 1 }), "no KWin: an Ask refused");
  const k = await kwin();
  refused(await tell(stranger, { a: 2 }), "a Tell from another than KWin");
  refused(await ask(stranger, { a: 2 }), "an Ask from another than KWin");
  refused(await call(stranger, "Tell", "u", [5]), "refused before its arguments are looked at");
  assert.deepEqual([words, asked], [[], 0], "nothing reached the app");
  assert.equal((await tell(k, { a: 3 })).type, "return");
  assert.deepEqual(words, [{ a: 3 }], "KWin's own still heard");
});

test("Ping is answered; another method, or a Tell or Ask that isn't one string of JSON, is an error and changes nothing", onBus, async () => {
  const k = await kwin();
  const words = told(await app());
  assert.equal((await k.call(APP_BUS.name, APP_BUS.path, "org.freedesktop.DBus.Peer", "Ping", "", [])).type, "return");
  const errors: [string, Promise<BusMessage>, string][] = [
    ["a Tell of a number", call(k, "Tell", "u", [5]), BUS_ERROR.invalidArgs],
    ["a Tell that isn't JSON", call(k, "Tell", "s", ["{not json"]), BUS_ERROR.invalidArgs],
    ["an Ask of two strings", call(k, "Ask", "ss", ["{}", "{}"]), BUS_ERROR.invalidArgs],
    ["another method", call(k, "Frob", "s", ["{}"]), BUS_ERROR.unknownMethod],
    ["another object", k.call(APP_BUS.name, "/elsewhere", APP_BUS.iface, "Tell", "s", ["{}"]), BUS_ERROR.unknownMethod],
    ["another interface", k.call(APP_BUS.name, APP_BUS.path, "org.example.Other", "Tell", "s", ["{}"]), BUS_ERROR.unknownMethod],
  ];
  for (const [what, r, error] of errors) assert.deepEqual([(await r).type, (await r).errorName], ["error", error], what);
  assert.deepEqual(words, []);
  assert.equal((await tell(k, 1)).type, "return", "the connection still up");
});

test("KWin's owner changes: the new owner is heard, the old refused", onBus, async () => {
  const a = await app(); // (no KWin as it starts: followed from the bus's signal)
  const words = told(a);
  let changes = 0;
  a.onDidChangeKWin(() => changes++);
  const first = await kwin();
  assert.equal((await tell(first, 1)).type, "return");
  assert.equal((await first.call(BUS.name, BUS.path, BUS.iface, "ReleaseName", "s", [KWIN_NAME])).body[0], 1);
  const next = await kwin();
  refused(await tell(first, 2), "the old owner");
  assert.equal((await tell(next, 3)).type, "return");
  // KWin restarting: its connection gone, a new one owns the name
  next.dispose();
  assert.ok(await until(async () => (await probe.nameOwner(KWIN_NAME)) === null));
  const again = await kwin();
  assert.equal((await tell(again, 4)).type, "return");
  refused(await tell(first, 5), "still not KWin");
  assert.deepEqual(words, [1, 3, 4]);
  // (each change told, before the new owner's calls: what the old one said is void; taken, let go, taken, gone, taken)
  assert.equal(changes, 5);
});

// A Tell of size bytes, written by hand (marshal writes none over 1 MiB): its body one string of spaces
function bigTell(serial: number, size: number): Buffer {
  const small = marshal({ type: "call", destination: APP_BUS.name, path: APP_BUS.path, iface: APP_BUS.iface, member: "Tell", signature: "s", body: [""] }, serial);
  const head = small.subarray(0, small.length - 5); // (all but its body: the string's length and its NUL)
  const n = size - head.length - 5;
  const body = Buffer.alloc(4 + n + 1, 0x20);
  body.writeUInt32LE(n, 0);
  body[4 + n] = 0;
  const b = Buffer.concat([head, body]);
  b.writeUInt32LE(body.length, 4);
  return b;
}

test("a stranger's message over 1 MiB is skipped as it comes: the connection stays, and KWin is still heard", onBus, async () => {
  const k = await kwin();
  const a = await app();
  const words = told(a);
  let lost = 0;
  a.onDidLose(() => lost++);
  const stranger = await connection();
  const appName = (await stranger.nameOwner(APP_BUS.name))!;
  // 2 MiB through the bus, then a Ping on the same connection: the bus keeps one sender's messages in order, so the
  // Ping's answer comes once the app has had the whole Tell
  (stranger as unknown as { socket: net.Socket }).socket.write(bigTell(1000, 2 * 1024 * 1024));
  const ping = await stranger.call(appName, APP_BUS.path, "org.freedesktop.DBus.Peer", "Ping", "", [], 20000);
  assert.equal(ping.type, "return", "the app's connection still up after the 2 MiB");
  assert.equal((await tell(k, { after: true })).type, "return");
  assert.deepEqual([words, lost], [[{ after: true }], 0], "KWin's Tell heard, nothing of the stranger's, the connection kept");
  assert.deepEqual(logs.filter((l) => l.startsWith("The session bus connection closed")), []);
});

test("a real gdbus client is refused",{ skip: noDbusDaemon || (!onPath("gdbus") && "gdbus isn't installed") }, async () => {
  const gdbus = (...args: string[]) => new Promise<{ code: number | null; out: string }>((done) => {
    const p = spawn("gdbus", args, { stdio: ["ignore", "pipe", "pipe"], env: bus.env });
    let out = "";
    p.stdout.on("data", (d) => (out += d));
    p.stderr.on("data", (d) => (out += d));
    p.on("close", (code) => done({ code, out }));
  });
  const k = await kwin();
  const words = told(await app());
  const stranger = await connection();
  // gdbus tells the app, straight to its connection, that the stranger owns org.kde.KWin now: only the bus's own
  // word counts. The stranger hears gdbus's connection go, after which the bus has passed its signal on
  const gone: string[] = [];
  stranger.onSignal({ sender: BUS.name, iface: BUS.iface, member: "NameOwnerChanged" }, (m) => {
    if (m.body[2] === "") gone.push(m.body[0] as string);
  });
  const appName = await stranger.nameOwner(APP_BUS.name); // (also: the stranger's AddMatch is in)
  const forged = await gdbus("emit", "--address", bus.address, "--dest", appName!, "--object-path", BUS.path,
    "--signal", `${BUS.iface}.NameOwnerChanged`, `'${KWIN_NAME}'`, `'${k.uniqueName}'`, `'${stranger.uniqueName}'`);
  assert.equal(forged.code, 0, forged.out);
  assert.ok(await until(() => gone.length > 0), "gdbus's connection gone");
  refused(await tell(stranger, { forged: true }), "a stranger that sent its own NameOwnerChanged");
  const r = await gdbus("call", "--address", bus.address, "--dest", APP_BUS.name, "--object-path", APP_BUS.path,
    "--method", `${APP_BUS.iface}.Tell`, '"{}"');
  assert.notEqual(r.code, 0);
  assert.match(r.out, /org\.freedesktop\.DBus\.Error\.AccessDenied: Access denied/);
  assert.deepEqual(words, []);
  assert.equal((await tell(k, 1)).type, "return", "KWin's own still heard");
});

// A bus of the test's own on a Unix socket, where the test says what comes when: it lets the app log in and answers
// what start asks (Hello, AddMatch, GetNameOwner: org.kde.KWin's owner as kwin says, RequestName: owned), each answer
// followed in the same write by what more() gives. send writes a message to the app; replies are the app's answers.
interface FakeBus {
  connect: typeof SessionBus.connect;
  send(m: Omit<BusMessage, "serial">): number;
  write(text: string | Buffer): void;
  replies: BusMessage[];
  hungUp(): boolean;
  close(): void;
}

async function fakeBus(kwin: string | null, more: (m: BusMessage) => Omit<BusMessage, "serial">[] = () => []): Promise<FakeBus> {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "td-fake-bus-"));
  const socket = path.join(dir, "bus");
  let client: net.Socket | undefined, serial = 0;
  const replies: BusMessage[] = [];
  const bytes = (m: Omit<BusMessage, "serial">) => marshal(m, ++serial);
  const server = net.createServer((c) => {
    client = c;
    let input = Buffer.alloc(0), loggedIn = false;
    c.on("data", (d: Buffer) => {
      input = Buffer.concat([input, d]);
      if (!loggedIn) {
        if (input.includes("AUTH EXTERNAL ") && input.includes("\r\n") && !input.includes("BEGIN")) c.write("OK 0123456789abcdef0123456789abcdef\r\n");
        const begin = input.indexOf("BEGIN\r\n");
        if (begin < 0) return;
        input = input.subarray(begin + 7);
        loggedIn = true;
      }
      for (let next = unmarshal(input); next; next = unmarshal(input)) {
        input = input.subarray(next.size);
        const m = next.message;
        if (!m) continue; // (none the app writes)
        if (m.type !== "call") {
          replies.push(m);
          continue;
        }
        const to = { replySerial: m.serial, destination: ":1.7", sender: BUS.name };
        const answer: Omit<BusMessage, "serial"> =
          m.member === "Hello" ? { type: "return", ...to, signature: "s", body: [":1.7"] } :
          m.member === "RequestName" ? { type: "return", ...to, signature: "u", body: [1] } :
          m.member === "GetNameOwner" && kwin ? { type: "return", ...to, signature: "s", body: [kwin] } :
          m.member === "GetNameOwner" ? { type: "error", ...to, errorName: "org.freedesktop.DBus.Error.NameHasNoOwner", signature: "s", body: ["none"] } :
          { type: "return", ...to, signature: "", body: [] };
        c.write(Buffer.concat([answer, ...more(m)].map(bytes)));
      }
    });
  });
  await new Promise<void>((done) => server.listen(socket, done));
  return {
    connect: (_env, l) => SessionBus.connect({ DBUS_SESSION_BUS_ADDRESS: `unix:path=${socket}` }, l),
    send: (m) => {
      client!.write(bytes(m));
      return serial;
    },
    write: (text) => client!.write(text),
    replies,
    hungUp: () => !!client && (client.destroyed || client.readableEnded),
    close: () => {
      client?.destroy();
      server.close();
      fs.rmSync(dir, { recursive: true, force: true });
    },
  };
}

// As the app starts, KWin's owner changes between the bus's answer to who owns it and the app reading that answer:
// the signal, after the answer in the same read, is the newer word
test("KWin's owner changing as the app starts: the bus's last word counts", linuxOnly, async () => {
  const changed = (m: BusMessage): Omit<BusMessage, "serial">[] => m.member !== "GetNameOwner" ? [] : [{
    type: "signal", sender: BUS.name, path: BUS.path, iface: BUS.iface, member: "NameOwnerChanged", signature: "sss", body: [KWIN_NAME, ":1.5", ":1.9"],
  }];
  const fake = await fakeBus(":1.5", changed);
  try {
    const a = await AppBus.start({}, log, fake.connect);
    assert.ok(a);
    const words = told(a);
    const tellFrom = (sender: string, word: unknown) => fake.send({
      type: "call", sender, destination: APP_BUS.name, path: APP_BUS.path, iface: APP_BUS.iface, member: "Tell", signature: "s", body: [JSON.stringify(word)],
    });
    const fromNew = tellFrom(":1.9", "new"), fromOld = tellFrom(":1.5", "old");
    assert.ok(await until(() => fake.replies.length === 2));
    const answer = (serial: number) => fake.replies.find((r) => r.replySerial === serial);
    assert.equal(answer(fromNew)?.type, "return", "the new owner heard");
    assert.equal(answer(fromOld)?.errorName, BUS_ERROR.accessDenied, "the old one refused");
    assert.deepEqual(words, ["new"]);
    a.dispose();
  } finally {
    fake.close();
  }
});

test("a malformed message ends the connection, said once", linuxOnly, async () => {
  const fake = await fakeBus(null);
  try {
    const lines: string[] = [];
    const a = await AppBus.start({}, (m) => lines.push(m), fake.connect);
    assert.ok(a, "started on the test's bus");
    let lost = 0;
    a.onDidLose(() => lost++);
    const before = lines.length;
    fake.write("this is not a D-Bus message\r\n");
    assert.ok(await until(() => lost > 0), "the connection lost");
    assert.ok(await until(() => fake.hungUp()), "the app hung up");
    await new Promise((done) => setTimeout(done, 100));
    assert.equal(lost, 1);
    assert.deepEqual(lines.slice(before), ["The session bus connection closed (a message the app couldn't read)"]);
    a.dispose();
  } finally {
    fake.close();
  }
});

test("a message of a type the spec doesn't have yet is skipped: the connection stays, and KWin is still heard", linuxOnly, async () => {
  const fake = await fakeBus(":1.5");
  try {
    const lines: string[] = [];
    const a = await AppBus.start({}, (m) => lines.push(m), fake.connect);
    assert.ok(a, "started on the test's bus");
    const words = told(a);
    let lost = 0;
    a.onDidLose(() => lost++);
    const before = lines.length;
    const unknown = marshal({ type: "signal", sender: ":1.5", path: "/a", iface: "a.b", member: "C", signature: "s", body: ["x"] }, 99);
    unknown[1] = 5;
    fake.write(unknown);
    const serial = fake.send({
      type: "call", sender: ":1.5", destination: APP_BUS.name, path: APP_BUS.path, iface: APP_BUS.iface, member: "Tell", signature: "s", body: ['"after"'],
    });
    assert.ok(await until(() => fake.replies.some((r) => r.replySerial === serial)), "the Tell after it answered");
    assert.deepEqual([words, lost, lines.slice(before)], [["after"], 0, []]);
    a.dispose();
  } finally {
    fake.close();
  }
});

test("no bus: start says so once and gives null", linuxOnly, async () => {
  for (const address of ["unix:path=/nonexistent/bus", "tcp:host=127.0.0.1,port=9"]) {
    const lines: string[] = [];
    assert.equal(await AppBus.start({ DBUS_SESSION_BUS_ADDRESS: address }, (m) => lines.push(m)), null, address);
    assert.equal(lines.length, 1, address);
    assert.match(lines[0], /^No session bus \((ENOENT|DBUS_SESSION_BUS_ADDRESS names no Unix socket)\): the app goes on without it$/);
  }
});
