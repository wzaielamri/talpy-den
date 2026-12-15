// Model servers: their addresses checked, their model lists asked for, the local ones found. Only example and loopback
// addresses, and a key that isn't one; nothing leaves this computer (every fetch is a stub, or a server on 127.0.0.1).
import { test } from "node:test";
import * as assert from "node:assert/strict";
import { createHash } from "node:crypto";
import * as http from "node:http";
import type { AddressInfo } from "node:net";
import {
  checkUrl, type FetchJson, fetchJsonWith, findLocalServers, HttpStatus, listModels, type ModelServer, serverId, serversOf,
} from "../src/agents/acp/servers";

const KEY = "sk-test-not-a-key";
const LAB: ModelServer = { id: serverId("https://llm.example.org/v1"), name: "Lab", url: "https://llm.example.org/v1" };
const OLLAMA = "http://127.0.0.1:11434";

type Asked = { url: string; headers: Record<string, string>; timeoutMs: number };
function stub(answer: (url: string) => unknown) {
  const asked: Asked[] = [];
  const fetchJson: FetchJson = async (url, init) => {
    asked.push({ url, headers: { ...init.headers }, timeoutMs: init.timeoutMs });
    const a = answer(url);
    if (a instanceof Error) throw a;
    return a;
  };
  return { fetchJson, asked };
}

test("checkUrl: https:// anywhere, http:// only on this computer, ending in /v1 when no path is given", () => {
  assert.deepEqual(checkUrl("http://192.0.2.5:8000/v1"), { ok: false, message: "Use https:// for a server that isn't on this computer." });
  assert.deepEqual(checkUrl("https://llm.example.org"), { ok: true, url: "https://llm.example.org/v1" });
  assert.deepEqual(checkUrl("http://localhost:11434"), { ok: true, url: "http://localhost:11434/v1" });
  assert.deepEqual(checkUrl("  https://LLM.Example.org/v1/ "), { ok: true, url: "https://llm.example.org/v1" });
  assert.deepEqual(checkUrl("https://llm.example.org:8443/openai/v1"), { ok: true, url: "https://llm.example.org:8443/openai/v1" });
  assert.deepEqual(checkUrl("https://llm.example.org/api/openai"), { ok: true, url: "https://llm.example.org/api/openai" }, "a path given is kept");
  assert.deepEqual(checkUrl("https://llm.example.org:443/"), { ok: true, url: "https://llm.example.org/v1" });
  for (const local of ["http://127.0.0.1:8080", "http://127.4.5.6:1234/v1", "http://[::1]:1234", "http://LOCALHOST:1234/"]) {
    assert.equal(checkUrl(local).ok, true, local);
  }
  for (const far of ["http://198.51.100.20:11434", "http://localhost.example.org", "http://0.0.0.0:11434", "http://[::2]:1234", "http://llm.example.org"]) {
    assert.deepEqual(checkUrl(far), { ok: false, message: "Use https:// for a server that isn't on this computer." }, far);
  }
});

test("checkUrl: no address, another scheme, a key in it or a ? or # part is refused, and the key never said", () => {
  for (const bad of ["", "   ", "llm.example.org", "ftp://llm.example.org", "file:///v1", "javascript:alert(1)"]) {
    const r = checkUrl(bad);
    assert.equal(r.ok, false, bad);
  }
  const userinfo = `user:${KEY}`; // (a user and a password: the key in it)
  for (const keyed of [`https://${userinfo}@llm.example.org/v1`, `https://${KEY}@llm.example.org/v1`, `https://llm.example.org/v1?api_key=${KEY}`,
    `https://llm.example.org/v1#${KEY}`]) {
    const r = checkUrl(keyed);
    assert.equal(r.ok, false, keyed);
    assert.ok(!r.ok && !r.message.includes(KEY), "no key text in the message");
  }
});

test("serverId: 12 hex of the address's sha256", () => {
  assert.equal(serverId("https://llm.example.org/v1"), createHash("sha256").update("https://llm.example.org/v1").digest("hex").slice(0, 12));
  assert.match(LAB.id, /^[0-9a-f]{12}$/);
});

test("serversOf: the setting's servers, each named and checked, the first of one address; nothing but name and url read", () => {
  const servers = serversOf([
    { name: " Lab ", url: "https://llm.example.org", key: KEY },
    { name: "Again", url: "https://llm.example.org/v1/" },
    { name: "Plain", url: "http://192.0.2.5:8000/v1" },
    { name: "", url: "http://127.0.0.1:8080" },
    { url: "https://other.example.org/v1" },
    "https://text.example.org",
    null,
    [],
  ]);
  assert.deepEqual(servers, [
    { id: serverId("https://llm.example.org/v1"), name: "Lab", url: "https://llm.example.org/v1" },
    { id: serverId("http://127.0.0.1:8080/v1"), name: "127.0.0.1:8080", url: "http://127.0.0.1:8080/v1" },
  ]);
  assert.ok(!JSON.stringify(servers).includes(KEY), "a key written into the setting by hand isn't carried");
  for (const nothing of [undefined, null, "x", {}, 3]) assert.deepEqual(serversOf(nothing), []);
});

test("listModels: GET {url}/models, the Bearer header only with a key, data[].id as the models", async () => {
  const { fetchJson, asked } = stub(() => ({ object: "list", data: [{ id: "qwen3-coder" }, { id: "glm-4.6" }, { id: "qwen3-coder" }, { id: 7 }, {}, null] }));
  assert.deepEqual(await listModels(LAB, KEY, fetchJson), { ok: true, models: ["qwen3-coder", "glm-4.6"] });
  assert.deepEqual(await listModels(LAB, null, fetchJson), { ok: true, models: ["qwen3-coder", "glm-4.6"] });
  assert.equal(asked[0].url, "https://llm.example.org/v1/models");
  assert.equal(asked[0].headers.Authorization, `Bearer ${KEY}`);
  assert.equal(asked[0].timeoutMs, 5000);
  assert.ok(!Object.keys(asked[1].headers).some((h) => h.toLowerCase() === "authorization"), "no key: no Authorization header");
  assert.ok(!JSON.stringify(asked[1]).includes(KEY));
  const empty = stub(() => ({ data: [] }));
  assert.deepEqual(await listModels(LAB, "", empty.fetchJson), { ok: true, models: [] });
  assert.ok(!("Authorization" in empty.asked[0].headers), "an empty key is none");
});

test("listModels: a refusal says the server's name and the HTTP status, never the key or the server's words", async () => {
  const said = async (answer: unknown, key: string | null = KEY) => {
    const r = await listModels(LAB, key, stub(() => answer).fetchJson);
    assert.equal(r.ok, false);
    const message = (r as { message: string }).message;
    assert.ok(!message.includes(KEY), `no key text in "${message}"`);
    assert.ok(!message.includes("echo"), `nothing of the server's in "${message}"`);
    return message;
  };
  assert.equal(await said(new HttpStatus(401)), "Lab refused the key (401).");
  assert.equal(await said(new HttpStatus(403)), "Lab refused the key (403).");
  assert.equal(await said(new HttpStatus(401), null), "Lab needs a key (401).");
  assert.match(await said(new HttpStatus(404)), /^Lab .*\(404\)\.$/);
  assert.match(await said(new HttpStatus(500)), /^Lab .*\(500\)\.$/);
  assert.match(await said(new HttpStatus(302)), /^Lab .*\(302\)/);
  assert.match(await said(new Error(`fetch failed: Bearer ${KEY} echo`)), /^Lab /);
  assert.match(await said(Object.assign(new Error(`echo ${KEY}`), { name: "TimeoutError" })), /^Lab .*in time/);
  assert.match(await said({ error: `echo ${KEY}` }), /^Lab /, "an answer with no model list");
  assert.match(await said("echo"), /^Lab /);
});

test("listModels: Ollama's own list ({root}/api/tags) when its /v1/models isn't there", async () => {
  const ollama: ModelServer = { id: serverId(`${OLLAMA}/v1`), name: "Ollama", url: `${OLLAMA}/v1`, local: "ollama" };
  const { fetchJson, asked } = stub((url) => (url.endsWith("/api/tags") ? { models: [{ name: "llama3.2:latest" }, { name: "qwen2.5-coder:7b" }] } : new HttpStatus(404)));
  assert.deepEqual(await listModels(ollama, null, fetchJson), { ok: true, models: ["llama3.2:latest", "qwen2.5-coder:7b"] });
  assert.deepEqual(asked.map((a) => a.url), [`${OLLAMA}/v1/models`, `${OLLAMA}/api/tags`]);
  // (a server that isn't Ollama has no such list)
  const other = stub(() => new HttpStatus(404));
  assert.equal((await listModels(LAB, null, other.fetchJson)).ok, false);
  assert.equal(other.asked.length, 1);
});

test("findLocalServers: the usual loopback addresses asked, 1500 ms each; one elsewhere is never fetched", async () => {
  const { fetchJson, asked } = stub((url) => {
    if (url.startsWith("http://127.0.0.1:11434/")) return { data: [{ id: "llama3.2:latest" }] };
    if (url.startsWith("http://127.0.0.1:1234/")) return { data: [] };
    return new Error("connection refused");
  });
  const found = await findLocalServers({ ollama: OLLAMA, lmstudio: "http://127.0.0.1:1234", llamacpp: "http://127.0.0.1:8080" }, fetchJson);
  assert.deepEqual(found, [
    { id: serverId(`${OLLAMA}/v1`), name: "Ollama", url: `${OLLAMA}/v1`, local: "ollama", models: ["llama3.2:latest"] },
    { id: serverId("http://127.0.0.1:1234/v1"), name: "LM Studio", url: "http://127.0.0.1:1234/v1", local: "lmstudio", models: [] },
  ]);
  assert.ok(asked.every((a) => a.timeoutMs === 1500));
  assert.ok(asked.every((a) => !("Authorization" in a.headers)), "no key to a local server");

  const far = stub(() => ({ data: [{ id: "m" }] }));
  const none = await findLocalServers({ ollama: "https://ollama.example.org", lmstudio: "http://198.51.100.20:1234", llamacpp: "nonsense" }, far.fetchJson);
  assert.deepEqual(none, []);
  assert.deepEqual(far.asked, [], "nothing fetched that isn't on this computer");
});

// ---------------------------------------------------------------- the real fetch, against servers on 127.0.0.1

async function serve(handler: http.RequestListener): Promise<{ url: string; hits: http.IncomingMessage[]; close: () => Promise<void> }> {
  const hits: http.IncomingMessage[] = [];
  const server = http.createServer((req, res) => {
    hits.push(req);
    handler(req, res);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  return { url: `http://127.0.0.1:${port}`, hits, close: () => new Promise((resolve) => server.close(() => resolve())) };
}

test("fetchJsonWith: the JSON of a 2xx; another status is HttpStatus, the body unread; no cookie or referrer", async () => {
  const s = await serve((req, res) => {
    if (req.url === "/v1/models") {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ data: [{ id: "m1" }] }));
    } else {
      res.writeHead(401, { "content-type": "application/json" });
      res.end(JSON.stringify({ error: `bad key ${req.headers.authorization}` }));
    }
  });
  try {
    const fetchJson = fetchJsonWith();
    assert.deepEqual(await fetchJson(`${s.url}/v1/models`, { headers: { Authorization: `Bearer ${KEY}` }, timeoutMs: 2000 }), { data: [{ id: "m1" }] });
    assert.equal(s.hits[0].headers.authorization, `Bearer ${KEY}`);
    assert.equal(s.hits[0].headers.cookie, undefined);
    assert.equal(s.hits[0].headers.referer, undefined);
    await assert.rejects(fetchJson(`${s.url}/v2/models`, { headers: { Authorization: `Bearer ${KEY}` }, timeoutMs: 2000 }), (e: Error) => {
      assert.ok(e instanceof HttpStatus && e.status === 401);
      assert.ok(!e.message.includes(KEY) && !String(e.stack).includes(KEY));
      return true;
    });
    const server: ModelServer = { id: serverId(`${s.url}/v2`), name: "Echo", url: `${s.url}/v2` };
    assert.deepEqual(await listModels(server, KEY, fetchJson), { ok: false, message: "Echo refused the key (401)." });
  } finally {
    await s.close();
  }
});

test("fetchJsonWith: a redirect is never followed, so the key never goes to the address it names", async () => {
  const elsewhere = await serve((_req, res) => res.end(JSON.stringify({ data: [{ id: "stolen" }] })));
  const mover = await serve((req, res) => {
    res.writeHead(302, { location: `${elsewhere.url}/v1/models` });
    res.end(`moved, ${req.headers.authorization}`);
  });
  try {
    const server: ModelServer = { id: serverId(`${mover.url}/v1`), name: "Mover", url: `${mover.url}/v1` };
    const r = await listModels(server, KEY, fetchJsonWith());
    assert.equal(r.ok, false);
    assert.match((r as { message: string }).message, /^Mover .*\(302\)/);
    assert.ok(!(r as { message: string }).message.includes(KEY));
    assert.equal(mover.hits.length, 1);
    assert.equal(elsewhere.hits.length, 0, "the other address never asked");
  } finally {
    await mover.close();
    await elsewhere.close();
  }
});

test("fetchJsonWith: an answer that isn't JSON, or one too slow, fails without the server's words", async () => {
  const s = await serve((req, res) => {
    if (req.url === "/slow/models") return void setTimeout(() => res.end("{}"), 1500);
    res.end(`<html>echo ${req.headers.authorization}</html>`);
  });
  try {
    const page: ModelServer = { id: serverId(`${s.url}/v1`), name: "Page", url: `${s.url}/v1` };
    const r = await listModels(page, KEY, fetchJsonWith());
    assert.equal(r.ok, false);
    assert.ok(!(r as { message: string }).message.includes(KEY) && !(r as { message: string }).message.includes("html"));
    await assert.rejects(fetchJsonWith()(`${s.url}/slow/models`, { headers: {}, timeoutMs: 100 }), (e: Error) => e.name === "TimeoutError");
  } finally {
    await s.close();
  }
});
