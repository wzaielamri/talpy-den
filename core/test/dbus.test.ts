// The session bus's wire (core/src/platform/linux/dbus.ts), with no bus: its messages against bytes captured from
// real implementations, and its address. Every fixture was captured once on a private dbus-daemon 1.16.4 (the plan's
// config) through a recording proxy that refused fd passing, from GLib 2.90's GDBus: the gdbus tool, and GDBus
// through PyGObject for what the tool can't send (a method's return; a call written big-endian and little-endian,
// by GDBusMessage.to_blob). Bus names are made up (org.example.*) or the app's; unique names are the private bus's.

import assert from "node:assert/strict";
import { test } from "node:test";
import {
  busAddress, BusError, type BusMessage, type BusMessageOut, BusVariant, marshal, MAX_MESSAGE, unmarshal, type WireValue,
} from "../src/platform/linux/dbus";

// Written by GDBus
const HELLO = // (the gdbus tool's)
  "6c01000100000000010000006e00000001016f00150000002f6f72672f667265656465736b746f702f444275730000000201730014000000" +
  "6f72672e667265656465736b746f702e444275730000000006017300140000006f72672e667265656465736b746f702e4442757300000000" +
  "030173000500000048656c6c6f000000";
const REQUEST_NAME =
  "6c0100011c000000020000007c00000001016f00150000002f6f72672f667265656465736b746f702f444275730000000201730014000000" +
  "6f72672e667265656465736b746f702e444275730000000006017300140000006f72672e667265656465736b746f702e4442757300000000" +
  "0801670002737500030173000b000000526571756573744e616d650000000000130000006f72672e6578616d706c652e4669787475726500" +
  "04000000";
const CALL_S =
  "6c01000125000000030000007600000001016f00140000002f6f72672f6578616d706c652f46697874757265000000000201730014000000" +
  "6f72672e6578616d706c652e46697874757265310000000006017300120000006f72672e6578616d706c652e536572766572000000000000" +
  "08016700017300000301730005000000436f756e74000000200000007b227469746c65223a2022436166c3a920e2989520e280942054616c" +
  "7079227d00";
const RETURN_U =
  "6c02010104000000030000002000000006017300040000003a312e3100000000080167000175000005017500030000001b000000";
const LE_SU =
  "6c0100011c000000070000007600000001016f00140000002f6f72672f6578616d706c652f46697874757265000000000201730014000000" +
  "6f72672e6578616d706c652e46697874757265310000000006017300120000006f72672e6578616d706c652e536572766572000000000000" +
  "08016700027375000301730005000000436f756e7400000013000000436166c3a920e2989520e280942054616c7079001b000000";
const BE_SU =
  "420100010000001c000000070000007601016f00000000142f6f72672f6578616d706c652f46697874757265000000000201730000000014" +
  "6f72672e6578616d706c652e46697874757265310000000006017300000000126f72672e6578616d706c652e536572766572000000000000" +
  "08016700027375000301730000000005436f756e7400000000000013436166c3a920e2989520e280942054616c7079000000001b";
// Written by dbus-daemon (libdbus, which orders the fields otherwise and adds the sender)
const CALL_RECEIVED = // (CALL_S as it reached its server)
  "6c01000125000000030000008500000001016f00140000002f6f72672f6578616d706c652f46697874757265000000000201730014000000" +
  "6f72672e6578616d706c652e46697874757265310000000006017300120000006f72672e6578616d706c652e536572766572000000000000" +
  "08016700017300000301730005000000436f756e7400000007017300040000003a312e3100000000200000007b227469746c65223a202243" +
  "6166c3a920e2989520e280942054616c7079227d00";
const ERROR =
  "6c03010158000000030000007500000006017300040000003a312e320000000004017300290000006f72672e667265656465736b746f702e" +
  "444275732e4572726f722e53657276696365556e6b6e6f776e00000000000000050175000200000008016700017300000701730014000000" +
  "6f72672e667265656465736b746f702e444275730000000053000000546865206e616d65206f72672e777a6169656c616d72692e74616c70" +
  "7964656e2e6170702e57696e646f777320776173206e6f742070726f766964656420627920616e79202e736572766963652066696c657300";
// The gdbus tool's Tell(['a', 'b']): a body of type as, and an empty UNIX_FDS field
const ARRAY_BODY =
  "6c0100011200000003000000b000000001016f00240000002f6f72672f777a6169656c616d72692f74616c707964656e2f6170702f57696e" +
  "646f77730000000002017300240000006f72672e777a6169656c616d72692e74616c707964656e2e6170702e57696e646f77733100000000" +
  "06017300230000006f72672e777a6169656c616d72692e74616c707964656e2e6170702e57696e646f777300000000000801670002617300" +
  "030173000400000054656c6c0000000009017500000000000e0000000100000061000000010000006200";

// GDBus's Notify (GDBusMessage.to_blob, PyGObject): a pose, the inline reply's action and hints (as, a{sv} of s and y
// variants); and one with an empty array and dictionary (their padding, there with no element)
const NOTIFY =
  "6c01000198010000090000009f00000001016f001e0000002f6f72672f667265656465736b746f702f4e6f74696669636174696f6e7300000201" +
  "73001d0000006f72672e667265656465736b746f702e4e6f74696669636174696f6e73000000060173001d0000006f72672e66726565646573" +
  "6b746f702e4e6f74696669636174696f6e73000000080167000d73757373736173617b73767d6900000000000003017300060000004e6f7469" +
  "667900000900000054616c70792044656e000000070000003b00000066696c653a2f2f2f6f70742f74616c70792d64656e2f7265736f757263" +
  "65732f636f72652f706574732f6e6f746966792d74726f7068792e73766700110000006669782d617574682066696e69736865640000001000" +
  "0000546f6f6b20326d20c2b7207e2f73726300000000450000000100000031000000040000004f70656e000000000c000000696e6c696e652d" +
  "7265706c7900000000050000005265706c790000000700000064656661756c74000000000000000000b9000000000000000d0000006465736b" +
  "746f702d656e747279000173000000001b0000006f72672e777a6169656c616d72692e74616c707964656e2e6170700007000000757267656e" +
  "637900017900011c000000782d6b64652d7265706c792d706c616365686f6c6465722d7465787400017300140000005265706c7920746f2066" +
  "69782d61757468e280a6000000001e000000782d6b64652d7265706c792d7375626d69742d627574746f6e2d74657874000173000000040000" +
  "0053656e6400000000983a0000";
const NOTIFY_EMPTY =
  "6c0100013c000000030000009f00000001016f001e0000002f6f72672f667265656465736b746f702f4e6f74696669636174696f6e73000002" +
  "0173001d0000006f72672e667265656465736b746f702e4e6f74696669636174696f6e73000000060173001d0000006f72672e667265656465" +
  "736b746f702e4e6f74696669636174696f6e73000000080167000d73757373736173617b73767d6900000000000003017300060000004e6f74" +
  "69667900000900000054616c70792044656e0000000000000000000000000000000100000073000000010000006200000000000000000000000000" +
  "000000000000";

const BUS = { path: "/org/freedesktop/DBus", iface: "org.freedesktop.DBus", destination: "org.freedesktop.DBus" };
const FIXTURE = { path: "/org/example/Fixture", iface: "org.example.Fixture1", destination: "org.example.Server" };
const NON_ASCII = '{"title": "Café ☕ — Talpy"}';
const COUNT_SU: BusMessage = { type: "call", serial: 7, flags: 0, ...FIXTURE, member: "Count", signature: "su", body: ["Café ☕ — Talpy", 27] };

// GDBus's: read as these, and written back byte for byte
const GDBUS: [string, string, BusMessage][] = [
  ["Hello", HELLO, { type: "call", serial: 1, flags: 0, ...BUS, member: "Hello", signature: "", body: [] }],
  ["RequestName", REQUEST_NAME, { type: "call", serial: 2, flags: 0, ...BUS, member: "RequestName", signature: "su", body: ["org.example.Fixture", 4] }],
  ["a call with a string that isn't ASCII", CALL_S, { type: "call", serial: 3, flags: 0, ...FIXTURE, member: "Count", signature: "s", body: [NON_ASCII] }],
  ["a method's return with a u", RETURN_U, { type: "return", serial: 3, flags: 1, destination: ":1.1", replySerial: 3, signature: "u", body: [27] }],
  ["a call with an su", LE_SU, COUNT_SU],
];
// dbus-daemon's: read as these, and written and read back the same
const DAEMON: [string, string, BusMessage][] = [
  ["a call as it reached its server", CALL_RECEIVED,
    { type: "call", serial: 3, flags: 0, ...FIXTURE, member: "Count", sender: ":1.1", signature: "s", body: [NON_ASCII] }],
  ["an error", ERROR, {
    type: "error", serial: 3, flags: 1, destination: ":1.2", errorName: "org.freedesktop.DBus.Error.ServiceUnknown", replySerial: 2,
    sender: "org.freedesktop.DBus", signature: "s", body: ["The name org.wzaielamri.talpyden.app.Windows was not provided by any .service files"],
  }],
];

const bytes = (hex: string) => Buffer.from(hex, "hex");
const asWritten = ({ serial, ...m }: BusMessage) => marshal(m, serial);

// A call to /a's M with a header field of a code the spec doesn't have yet (10) whose value is n variants deep, around
// a byte
function nestedVariants(n: number): Buffer {
  const fields = bytes("01016f00020000002f6100000000000003017300010000004d00000000000000" + "0a" + "017600".repeat(n) + "0179002a");
  const head = bytes("6c010001000000000100000000000000");
  head.writeUInt32LE(fields.length, 12);
  return Buffer.concat([head, fields, Buffer.alloc((8 - (fields.length % 8)) % 8)]);
}

test("marshal and unmarshal agree, and match gdbus's bytes", () => {
  for (const [what, hex, message] of GDBUS) {
    assert.deepEqual(unmarshal(bytes(hex)), { message, size: hex.length / 2 }, `${what}: read`);
    assert.equal(asWritten(message).toString("hex"), hex, `${what}: written as GDBus writes it`);
  }
  assert.deepEqual(unmarshal(bytes(BE_SU)), { message: COUNT_SU, size: BE_SU.length / 2 }, "big-endian: read as the little-endian one");
  for (const [what, hex, message] of DAEMON) {
    assert.deepEqual(unmarshal(bytes(hex)), { message, size: hex.length / 2 }, `${what}: read`);
    assert.deepEqual(unmarshal(asWritten(message))?.message, message, `${what}: written and read back`);
  }
  const array = unmarshal(bytes(ARRAY_BODY));
  assert.equal(array?.size, ARRAY_BODY.length / 2);
  assert.deepEqual([array?.message?.member, array?.message?.signature, array?.message?.body], ["Tell", "as", []], "a body of another type: left unread");
  const signal = marshal({ type: "signal", path: "/a", iface: "a.b", member: "C", signature: "i", body: [-5] }, 9);
  assert.deepEqual(unmarshal(signal)?.message, { type: "signal", serial: 9, flags: 1, path: "/a", iface: "a.b", member: "C", signature: "i", body: [-5] });
});

// What the app writes of others' methods (Notify, with KDE's reply field: notifications.ts): arrays, a dictionary of
// variants and a byte, as GDBus writes them; read back, such a body is left unread, its signature kept
test("a call with arrays, a dictionary of variants and a byte is written as GDBus writes it", () => {
  const notify = { type: "call" as const, path: "/org/freedesktop/Notifications", iface: "org.freedesktop.Notifications",
                   destination: "org.freedesktop.Notifications", member: "Notify", signature: "susssasa{sv}i" };
  const hints = new Map<string, WireValue>([
    ["desktop-entry", new BusVariant("s", "org.wzaielamri.talpyden.app")], ["urgency", new BusVariant("y", 1)],
    ["x-kde-reply-placeholder-text", new BusVariant("s", "Reply to fix-auth…")], ["x-kde-reply-submit-button-text", new BusVariant("s", "Send")],
  ]);
  const body = ["Talpy Den", 7, "file:///opt/talpy-den/resources/core/pets/notify-trophy.svg", "fix-auth finished", "Took 2m · ~/src",
                ["1", "Open", "inline-reply", "Reply", "default", ""], hints, 15000];
  assert.equal(marshal({ ...notify, body }, 9).toString("hex"), NOTIFY);
  assert.equal(marshal({ ...notify, body: ["Talpy Den", 0, "", "s", "b", [], new Map(), 0] }, 3).toString("hex"), NOTIFY_EMPTY, "empty: padded all the same");
  assert.deepEqual(unmarshal(bytes(NOTIFY))?.message?.body, [], "read: left unread");
  const call = { type: "call" as const, path: "/a", member: "M" };
  const wrong: [string, string, WireValue[]][] = [
    ["a byte over 255", "y", [256]],
    ["a list for a dictionary", "a{sv}", [["a"]]],
    ["a dictionary for a list", "as", [new Map()]],
    ["a variant of two types", "v", [new BusVariant("ss", "a")]],
    ["a variant that isn't one", "v", ["a"]],
    ["a variant's value not of its type", "v", [new BusVariant("u", "a")]],
    ["a struct", "(ss)", [["a", "b"]]],
    ["variants nested 70 deep", "v", [Array.from({ length: 70 }).reduce<WireValue>((v) => new BusVariant("v", v), new BusVariant("s", "a"))]],
  ];
  for (const [what, signature, values] of wrong) assert.throws(() => marshal({ ...call, signature, body: values }, 1), BusError, what);
});

test("a message cut anywhere asks for more bytes", () => {
  for (const hex of [HELLO, REQUEST_NAME, CALL_S, RETURN_U, LE_SU, BE_SU, CALL_RECEIVED, ERROR, ARRAY_BODY]) {
    const b = bytes(hex);
    for (let n = 0; n < b.length; n++) assert.equal(unmarshal(b.subarray(0, n)), null, `cut at ${n} of ${b.length}`);
  }
  // Two back to back: the first, then the rest
  const two = Buffer.concat([bytes(HELLO), bytes(REQUEST_NAME)]);
  const first = unmarshal(two);
  assert.equal(first?.message?.member, "Hello");
  assert.equal(unmarshal(two.subarray(first!.size))?.message?.member, "RequestName");
});

const patched = (hex: string, at: number, ...values: number[]) => {
  const b = bytes(hex);
  values.forEach((v, i) => (b[at + (at < 0 ? b.length : 0) + i] = v));
  return b;
};

test("a message of a type the spec doesn't have yet, or one over 1 MiB, is skipped: its size said from its header alone", () => {
  const helloSize = HELLO.length / 2; // (128: 16, its fields' 110 bytes and 2 of padding, no body)
  assert.deepEqual(unmarshal(patched(HELLO, 1, 5)), { message: null, size: helloSize }, "type 5");
  assert.deepEqual(unmarshal(patched(HELLO, 1, 255).subarray(0, 16)), { message: null, size: helloSize }, "type 255, its header only");
  assert.deepEqual(unmarshal(patched(HELLO, 4, 0, 0, 0x10, 0).subarray(0, 16)), { message: null, size: helloSize + 0x100000 }, "over 1 MiB");
  assert.equal(unmarshal(patched(HELLO, 1, 5).subarray(0, 15)), null, "its header cut short: more bytes");
  assert.equal(unmarshal(nestedVariants(3))?.message?.member, "M", "a field of a code the spec doesn't have yet, variants a few deep: skipped");
});

test("a malformed one throws BusError, and one that can't be a message (or over 1 MiB) isn't written", () => {
  const bad: [string, Buffer][] = [
    ["text", Buffer.from("this is not a D-Bus message\r\n")],
    ["a type of 0", patched(HELLO, 1, 0)],
    ["a protocol of 2", patched(HELLO, 3, 2)],
    ["over the spec's 128 MiB: said from its header alone", patched(HELLO, 4, 0, 0, 0, 0x10).subarray(0, 16)],
    ["variants nested 70 deep", nestedVariants(70)],
    ["variants nested 5,000 deep", nestedVariants(5000)], // (BusError, not the stack's RangeError)
    ["a path of type s", patched(HELLO, 18, 0x73)],
    ["padding that isn't zero", patched(HELLO, 46, 1)],
    ["a string that isn't UTF-8", patched(CALL_S, -10, 0xff)],
    ["a string with no NUL after it", patched(CALL_S, -1, 0x21)],
    ["a body longer than its signature", Buffer.concat([patched(RETURN_U, 4, 8), Buffer.alloc(4)])],
    ["a return with no reply serial", patched(RETURN_U, 40, 9)], // (its field 5 made field 9, UNIX_FDS, also a u)
  ];
  for (const [what, b] of bad) assert.throws(() => unmarshal(b), BusError, what);
  // What can't be a message isn't written
  const call = { type: "call" as const, path: "/a", member: "M" };
  const wrong: [string, BusMessageOut][] = [
    ["an array's value that isn't a list", { ...call, signature: "as", body: ["a"] }],
    ["a signature that isn't one", { ...call, signature: "a", body: [[]] }],
    ["a value that isn't its type", { ...call, signature: "u", body: ["7"] }],
    ["a u that doesn't fit", { ...call, signature: "u", body: [2 ** 32] }],
    ["a string with a NUL", { ...call, signature: "s", body: ["a\0b"] }],
    ["a path that isn't one", { ...call, path: "org/x", signature: "", body: [] }],
    ["more values than the signature", { ...call, signature: "s", body: ["a", "b"] }],
    ["over 1 MiB", { ...call, signature: "s", body: ["x".repeat(MAX_MESSAGE)] }],
  ];
  for (const [what, m] of wrong) assert.throws(() => marshal(m, 1), BusError, what);
});

test("busAddress takes unix:path and unix:abstract (with dbus-daemon's ,guid=…), refuses tcp, nonce-tcp, unixexec and garbage", () => {
  const at = (a: string | undefined, runtime?: string) => busAddress({ DBUS_SESSION_BUS_ADDRESS: a, XDG_RUNTIME_DIR: runtime });
  assert.deepEqual(at("unix:path=/run/user/1000/bus"), { path: "/run/user/1000/bus" });
  assert.deepEqual(at("unix:path=/tmp/td-bus-x/dbus-AbC,guid=69586d0f5d33b480935420b66b10aed4"), { path: "/tmp/td-bus-x/dbus-AbC" });
  assert.deepEqual(at("unix:abstract=/tmp/dbus-XYZ,guid=69586d0f5d33b480935420b66b10aed4"), { abstract: "/tmp/dbus-XYZ" });
  assert.deepEqual(at("unix:path=/tmp/a%20b%2c%C3%A9"), { path: "/tmp/a b,é" }, "%XX undone");
  assert.deepEqual(at("tcp:host=localhost,port=4000;unix:path=/run/bus"), { path: "/run/bus" }, "the list's first Unix socket");
  for (const no of ["tcp:host=localhost,port=4000", "nonce-tcp:host=localhost,port=4000,noncefile=/tmp/n", "unixexec:path=/bin/sh",
    "launchd:env=X", "garbage", "unix:", "unix:path=", "unix:dir=/tmp", "unix:path=/a%zz", "unix:path=/a,abstract=/b"]) {
    assert.equal(at(no), null, `refused: ${no}`);
  }
  assert.deepEqual(at(undefined, "/run/user/1000"), { path: "/run/user/1000/bus" }, "unset: the runtime folder's, as libdbus and GDBus have it");
  assert.equal(at(undefined), null);
});
