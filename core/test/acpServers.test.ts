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

test("checkUrl: a pasted /models or /chat/completions is taken off; the root is /v1", () => {
  assert.deepEqual(checkUrl("https://llm.example.org/v1/models"), { ok: true, url: "https://llm.example.org/v1" });
  assert.deepEqual(checkUrl("https://llm.example.org/v1/models/"), { ok: true, url: "https://llm.example.org/v1" });
  assert.deepEqual(checkUrl("https://llm.example.org/v1/chat/completions"), { ok: true, url: "https://llm.example.org/v1" });
  assert.deepEqual(checkUrl("https://llm.example.org/api/openai/chat/completions/"), { ok: true, url: "https://llm.example.org/api/openai" });
  assert.deepEqual(checkUrl("http://127.0.0.1:8080/v1/models"), { ok: true, url: "http://127.0.0.1:8080/v1" });
  // (a root base can't be entered: the root, and an endpoint pasted at it, are the server's /v1)
  for (const root of ["https://llm.example.org/", "https://llm.example.org/models", "https://llm.example.org/chat/completions"]) {
    assert.deepEqual(checkUrl(root), { ok: true, url: "https://llm.example.org/v1" }, root);
  }
  // (only a whole last part: a path that merely ends in those letters stays)
  assert.deepEqual(checkUrl("https://llm.example.org/mymodels"), { ok: true, url: "https://llm.example.org/mymodels" });
});

test("checkUrl: endpoints pasted twice are all taken off, so what it keeps it keeps as it is", () => {
  assert.deepEqual(checkUrl("https://llm.example.org/v1/models/models"), { ok: true, url: "https://llm.example.org/v1" });
  assert.deepEqual(checkUrl("https://llm.example.org/v1/chat/completions/models/"), { ok: true, url: "https://llm.example.org/v1" });
  for (const x of ["https://llm.example.org", "https://llm.example.org/", "https://LLM.example.org:443/v1//models//", "https://llm.example.org/v1/models/models",
    "https://llm.example.org/models/chat/completions", "https://llm.example.org/api/openai/chat/completions", "https://llm.example.org//v1",
    "http://127.0.0.1:8080/v1/", "http://[::1]:1234/models", "http://localhost:11434", "https://llm.example.org/mymodels/models"]) {
    const once = checkUrl(x);
    assert.ok(once.ok, x);
    assert.deepEqual(checkUrl(once.url), once, `${x}: ${once.url} kept as it is`);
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

test("serverId: the address's whole sha256, in hex", () => {
  assert.equal(serverId("https://llm.example.org/v1"), createHash("sha256").update("https://llm.example.org/v1").digest("hex"));
  assert.match(LAB.id, /^[0-9a-f]{64}$/);
});

test("serversOf: the setting's servers, each named and checked, the first of one address; an item with more than a name and url isn't one", () => {
  const servers = serversOf([
    { name: "Keyed", url: "https://llm.example.org", key: KEY },
    { name: " Lab ", url: "https://llm.example.org" },
    { name: "Again", url: "https://llm.example.org/v1/" },
    { name: "Extra", url: "https://extra.example.org/v1", note: "" },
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
  assert.ok(!JSON.stringify(servers).includes(KEY), "an item with a key written into it by hand isn't taken, as in the app's settings file");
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

test("listModels: an address that isn't as checkUrl keeps it gets nothing, the key least of all", async () => {
  const { fetchJson, asked } = stub(() => ({ data: [{ id: "m" }] }));
  for (const url of ["http://192.0.2.5:8000/v1", "https://llm.example.org/v1/", "https://LLM.example.org/v1", "https://llm.example.org/v1/models",
    "ftp://llm.example.org/v1", "nonsense"]) {
    const r = await listModels({ id: serverId(url), name: "Built", url }, KEY, fetchJson);
    assert.equal(r.ok, false, url);
    assert.ok(!(r as { message: string }).message.includes(KEY));
  }
  assert.deepEqual(asked, [], "nothing fetched");
});

test("listModels: a model id with an invisible or direction-changing character is left out", async () => {
  const marks = ["\u202a", "\u202e", "\u2066", "\u2069", "\u200b", "\u200f", "\u2028", "\u2029", "\ufeff", "\u061c", "\u2060", "\u2064",
    "\u206a", "\u00ad", "\u180e", "\ufff9", "\u{e0001}", "\u{e0041}", "\u{e007f}",
    // (blank or invisible letters and marks: Hangul fillers, the Braille blank, variation selectors, the combining
    // grapheme joiner, Mongolian variation selectors)
    "\u115f", "\u1160", "\u3164", "\uffa0", "\u2800", "\ufe0f", "\u{e0100}", "\u034f", "\u180b"];
  const { fetchJson } = stub(() => ({ data: [...marks.map((m) => ({ id: `qwen${m}3` })), { id: "qwen3" }, { id: "llama-3.2:3b" }, { id: "org/Model_v2.5" }] }));
  assert.deepEqual(await listModels(LAB, KEY, fetchJson), { ok: true, models: ["qwen3", "llama-3.2:3b", "org/Model_v2.5"] });
});

test("listModels: a model id with the key in it, a control character or over 256 characters is left out", async () => {
  const long = "m".repeat(257);
  const { fetchJson } = stub(() => ({ data: [
    { id: `Bearer ${KEY}` }, { id: KEY }, { id: `x${KEY}x` }, { id: "line\nbreak" }, { id: "tab\there" }, { id: "nul\u0000" }, { id: "del\u007f" },
    { id: "c1\u0085" }, { id: long }, { id: "m".repeat(256) }, { id: "qwen3-coder" },
  ] }));
  const r = await listModels(LAB, KEY, fetchJson);
  assert.deepEqual(r, { ok: true, models: ["m".repeat(256), "qwen3-coder"] });
  assert.ok(!JSON.stringify(r).includes(KEY));
  // (with no key, nothing is the key: an id that looks like one stays)
  assert.deepEqual(await listModels(LAB, null, stub(() => ({ data: [{ id: KEY }] })).fetchJson), { ok: true, models: [KEY] });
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
  assert.equal(await said(new HttpStatus(302)), "Lab redirects to another address (302). Enter the address it redirects to.");
  assert.equal(await said(new HttpStatus(307, true)), "Lab redirects too many times (307). Check its address, or enter the one its redirects lead to.");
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
  // (an answer with no list there: its own list too)
  const empty = stub((url) => (url.endsWith("/api/tags") ? { models: [{ name: "llama3.2:latest" }] } : {}));
  assert.deepEqual(await listModels(ollama, null, empty.fetchJson), { ok: true, models: ["llama3.2:latest"] });
  assert.equal(empty.asked.length, 2);
  // (a server that isn't Ollama has no such list)
  const other = stub(() => new HttpStatus(404));
  assert.equal((await listModels(LAB, null, other.fetchJson)).ok, false);
  assert.equal(other.asked.length, 1);
});

test("listModels: no second try at Ollama's own list once /v1/models wasn't answered, or refused", async () => {
  const ollama: ModelServer = { id: serverId(`${OLLAMA}/v1`), name: "Ollama", url: `${OLLAMA}/v1`, local: "ollama" };
  const timeout = Object.assign(new Error("timed out"), { name: "TimeoutError" });
  for (const [failure, said] of [[timeout, /in time/], [new Error("ECONNREFUSED"), /can't be reached/], [new HttpStatus(401), /\(401\)/],
    [new HttpStatus(500), /\(500\)/]] as const) {
    const { fetchJson, asked } = stub((url) => (url.endsWith("/api/tags") ? { models: [{ name: "m" }] } : failure));
    const r = await listModels(ollama, null, fetchJson);
    assert.equal(r.ok, false);
    assert.match((r as { message: string }).message, said);
    assert.deepEqual(asked.map((a) => a.url), [`${OLLAMA}/v1/models`], `${failure.message}: one request`);
  }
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

test("fetchJsonWith: a redirect to another address is never followed, so the key never goes there", async () => {
  const elsewhere = await serve((_req, res) => res.end(JSON.stringify({ data: [{ id: "stolen" }] })));
  const mover = await serve((req, res) => {
    res.writeHead(302, { location: `${elsewhere.url}/v1/models` });
    res.end(`moved, ${req.headers.authorization}`);
  });
  try {
    const server: ModelServer = { id: serverId(`${mover.url}/v1`), name: "Mover", url: `${mover.url}/v1` };
    const r = await listModels(server, KEY, fetchJsonWith());
    assert.equal(r.ok, false);
    assert.equal((r as { message: string }).message, "Mover redirects to another address (302). Enter the address it redirects to.");
    assert.ok(!(r as { message: string }).message.includes(KEY));
    assert.equal(mover.hits.length, 1);
    assert.equal(elsewhere.hits.length, 0, "the other address never asked");
  } finally {
    await mover.close();
    await elsewhere.close();
  }
});

test("fetchJsonWith: a redirect to the same address's host follows, 3 at most; a 4th is refused and said as too many", async () => {
  const s = await serve((req, res) => {
    const hop = /^\/hop\/(\d+)$/.exec(req.url ?? ""); // (/hop/0 → 1 → 2 → 3 → 4, which answers)
    if (hop && Number(hop[1]) < 4) {
      res.writeHead(Number(hop[1]) % 2 ? 307 : 301, { location: `/hop/${Number(hop[1]) + 1}` });
      return void res.end();
    }
    if (req.url === "/v1/models") {
      res.writeHead(302, { location: "/v2/models" });
      return void res.end();
    }
    if (req.url === "/loop/models") {
      res.writeHead(302, { location: "/loop/models" });
      return void res.end();
    }
    res.end(JSON.stringify({ data: [{ id: "moved" }] }));
  });
  try {
    const fetchJson = fetchJsonWith();
    const server: ModelServer = { id: serverId(`${s.url}/v1`), name: "Here", url: `${s.url}/v1` };
    assert.deepEqual(await listModels(server, KEY, fetchJson), { ok: true, models: ["moved"] });
    assert.deepEqual(s.hits.map((h) => [h.url, h.headers.authorization]), [["/v1/models", `Bearer ${KEY}`], ["/v2/models", `Bearer ${KEY}`]]);
    s.hits.length = 0;
    assert.deepEqual(await fetchJson(`${s.url}/hop/1`, { headers: {}, timeoutMs: 2000 }), { data: [{ id: "moved" }] }, "/hop/1 → 2 → 3 → 4: three followed");
    s.hits.length = 0;
    await assert.rejects(fetchJson(`${s.url}/hop/0`, { headers: {}, timeoutMs: 2000 }), (e: Error) => e instanceof HttpStatus && e.status === 307 && e.tooMany);
    assert.deepEqual(s.hits.map((h) => h.url), ["/hop/0", "/hop/1", "/hop/2", "/hop/3"], "three followed, the 4th refused");
    s.hits.length = 0;
    const loop: ModelServer = { id: serverId(`${s.url}/loop`), name: "Loop", url: `${s.url}/loop` };
    assert.deepEqual(await listModels(loop, KEY, fetchJson), { ok: false, message: "Loop redirects too many times (302). Check its address, or enter the one its redirects lead to." });
    assert.equal(s.hits.length, 4, "the first ask and three followed");
  } finally {
    await s.close();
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
