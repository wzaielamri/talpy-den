// Whose program listens at a loopback address, from made-up /proc/net lists, and from the kernel's own for a server here
import { after, test } from "node:test";
import * as assert from "node:assert/strict";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import * as http from "node:http";
import type { AddressInfo } from "node:net";
import { endianness, tmpdir } from "node:os";
import { join } from "node:path";
import { anotherUsers } from "../src/agents/acp/listener";
import { type FetchJson, findLocalServers, listModels, serverId } from "../src/agents/acp/servers";

const ME = 1000, OTHER = 1001, PORT = 11434;
const dir = mkdtempSync(join(tmpdir(), "talpy-den-listener-"));
after(() => rmSync(dir, { recursive: true, force: true }));

type Socket = { at: string; uid: number; port?: number; state?: string };
// (an address as the kernel writes it: each 4 bytes one number of this computer's byte order)
const hex = (ip: string): string => {
  const bytes = Buffer.from(ip, "hex");
  return (endianness() === "LE" ? bytes.swap32() : bytes).toString("hex").toUpperCase();
};
const V4 = { "127.0.0.1": hex("7f000001"), "127.0.0.2": hex("7f000002"), "0.0.0.0": hex("00000000") };
const V6 = { "::1": hex("0".repeat(31) + "1"), "::": hex("0".repeat(32)), "::ffff:127.0.0.1": hex("0".repeat(20) + "ffff7f000001") };
function lists(sockets: Socket[], subuid = ""): string[] {
  const file = (known: Record<string, string>) => ["  sl  local_address rem_address   st tx_queue rx_queue tr tm->when retrnsmt   uid  timeout inode",
    ...sockets.filter((s) => known[s.at]).map((s, i) =>
      `  ${i}: ${known[s.at]}:${(s.port ?? PORT).toString(16).toUpperCase().padStart(4, "0")} ${"0".repeat(known[s.at].length)}:0000 ${s.state ?? "0A"} 00000000:00000000 00:00000000 00000000  ${String(s.uid).padStart(4)}        0 12345 1 0000000000000000 100 0 0 10 0`),
    ""].join("\n");
  writeFileSync(join(dir, "tcp"), file(V4));
  writeFileSync(join(dir, "tcp6"), file(V6));
  writeFileSync(join(dir, "subuid"), subuid);
  return [dir, join(dir, "subuid")];
}
const asked = (hostname: string, sockets: Socket[], subuid?: string) => anotherUsers(hostname, PORT, ME, ...lists(sockets, subuid));

test("another ordinary user's program at a loopback address is told from yours, a system's, a container's of yours and none", async () => {
  assert.equal(await asked("127.0.0.1", []), false, "nothing listens");
  assert.equal(await asked("127.0.0.1", [{ at: "127.0.0.1", uid: ME }]), false, "yours");
  assert.equal(await asked("127.0.0.1", [{ at: "127.0.0.1", uid: OTHER }]), true);
  // (root's docker-proxy; Ollama's own service user; a service's own user number; nobody)
  for (const uid of [0, 998, 61184, 65534]) assert.equal(await asked("127.0.0.1", [{ at: "127.0.0.1", uid }]), false, String(uid));
  for (const uid of [60001, 61183, 65535, 1234567]) assert.equal(await asked("127.0.0.1", [{ at: "127.0.0.1", uid }]), true, String(uid));
  // your rootless container's user, on this computer's own network
  assert.equal(await asked("127.0.0.1", [{ at: "0.0.0.0", uid: 100999 }], `${ME}:100000:65536\n`), false);
  assert.equal(await asked("127.0.0.1", [{ at: "0.0.0.0", uid: 100999 }], `${OTHER}:100000:65536\n`), true, "another user's container");
  // only a listening socket on that very port counts
  assert.equal(await asked("127.0.0.1", [{ at: "127.0.0.1", uid: OTHER, state: "01" }, { at: "127.0.0.1", uid: OTHER, port: 1434 }, { at: "127.0.0.2", uid: OTHER }]), false);
});

test("the socket that answers is the one looked at: at that very address, else at any address, IPv6's too; localhost is both", async () => {
  assert.equal(await asked("127.0.0.1", [{ at: "0.0.0.0", uid: OTHER }]), true);
  assert.equal(await asked("127.0.0.1", [{ at: "::", uid: OTHER }]), true, "an IPv6 socket at any address takes IPv4 too");
  assert.equal(await asked("127.0.0.1", [{ at: "::ffff:127.0.0.1", uid: OTHER }]), true);
  assert.equal(await asked("127.0.0.1", [{ at: "127.0.0.1", uid: ME }, { at: "::", uid: OTHER }]), false, "yours answers there");
  assert.equal(await asked("127.0.0.1", [{ at: "::1", uid: OTHER }]), false);
  assert.equal(await asked("[::1]", [{ at: "::1", uid: OTHER }]), true);
  assert.equal(await asked("[::1]", [{ at: "127.0.0.1", uid: OTHER }]), false);
  assert.equal(await asked("localhost", [{ at: "127.0.0.1", uid: ME }, { at: "::1", uid: OTHER }]), true, "either may be asked");
  assert.equal(await asked("localhost", [{ at: "127.0.0.1", uid: ME }]), false);
});

test("where it can't be told, nothing is refused", async () => {
  assert.equal(await anotherUsers("127.0.0.1", PORT, ME, join(dir, "none"), join(dir, "none")), false);
});

test("a server of your own here: the kernel's own lists say it's yours, and only as another user would it be refused", { skip: !existsSync("/proc/net/tcp") }, async () => {
  const server = http.createServer((_, res) => res.end("{}"));
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  try {
    const { port } = server.address() as AddressInfo;
    assert.equal(await anotherUsers("127.0.0.1", port), false);
    const uid = process.getuid!();
    if (uid >= 1000 && !(uid >= 61184 && uid <= 65534)) assert.equal(await anotherUsers("127.0.0.1", port, uid + 1, undefined, "/nonexistent"), true);
  } finally {
    server.close();
  }
});

test("a model server's loopback address where another user listens isn't asked: no key sent, no models, not found as yours; https://'s port too", async () => {
  const urls: string[] = [];
  const fetchJson: FetchJson = async (url) => (urls.push(url), { data: [{ id: "m" }] });
  const looked: [string, number][] = [];
  const theirs = async (hostname: string, port: number) => (looked.push([hostname, port]), port !== 1234);
  const url = "http://127.0.0.1:8080/v1";
  const mine = { id: serverId(url), name: "Lab", url };
  assert.deepEqual(await listModels(mine, "sk-test-not-a-key", fetchJson, theirs),
    { ok: false, message: "Another user's program answers at Lab's address on this computer, so it wasn't asked." });
  assert.deepEqual(urls, []);
  await listModels({ ...mine, url: "https://localhost/v1" }, null, fetchJson, theirs);
  assert.deepEqual(looked, [["127.0.0.1", 8080], ["localhost", 443]]);
  const found = await findLocalServers({ ollama: "http://127.0.0.1:11434", lmstudio: "http://127.0.0.1:1234", llamacpp: "http://127.0.0.1:8080" }, fetchJson, theirs);
  assert.deepEqual([found.map((s) => s.local), urls], [["lmstudio"], ["http://127.0.0.1:1234/v1/models"]]);
  // (one elsewhere is asked as ever: nothing of this computer's to look at)
  assert.equal((await listModels({ ...mine, url: "https://llm.example.org/v1" }, null, fetchJson, theirs)).ok, true);
  assert.equal(looked.length, 5);
});
