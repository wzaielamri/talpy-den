// Model servers: your own OpenAI-compatible ones (talpyDen.modelServers: a name and a base address each; their keys
// are in the desktop keyring, keyring.ts) and the local ones found at their usual loopback addresses (Ollama, LM
// Studio, llama.cpp), and their model lists. Talpy Den asks a server for its models only when you ask (adding it,
// opening its page), never in the background.
// - An address is https://, or http:// only on this computer (127.0.0.0/8, ::1, localhost): a key never crosses a
//   network in the clear. One with a path is kept as you gave it (some servers' base isn't /v1), the endpoints pasted
//   with it (/models, /chat/completions, as often as they're there) taken off, so an address checkUrl keeps is one it
//   keeps as it is (serversOf keeps what it gives; modelList asks only that). The root can't be a base: it's the
//   server's /v1, as a bare host typed almost always means (the OpenAI API's paths are under /v1, and a server that
//   answers at its root, such as a proxy, answers at /v1 too). One with a user, a password, a query or a fragment is
//   refused: a key there would end up in the setting.
// - A server's id is its address's whole sha256, in hex: its key's attribute in the keyring (a prefix of it could be
//   matched by another address made for it, which would then be sent that server's key).
// - The model list: GET {url}/models, with "Authorization: Bearer <key>" when there's a key, its data[].id; Ollama's
//   own {root}/api/tags (models[].name) when /v1/models answered with no list (404, or none in a 2xx), never after a
//   timeout or no answer. Asked only of an address as checkUrl keeps it, and never where another user of this
//   computer listens at a loopback one (listener.ts). A redirect is followed only within the same
//   scheme, host and port, 3 at most: one elsewhere is never asked (it could take the key), and is said with its
//   status, as is a 4th within the origin (too many). A failure says the server's name and the HTTP status alone,
//   never the key or what the server answered (an answer may echo the key). A model id is the server's own words:
//   one with the key in it, a control character, an invisible or direction-changing one (it could show as another id
//   in a picker), or over ID_MAX characters is left out; so is one with { or }, which OpenCode reads as a placeholder
//   in its config file ({env:…}, {file:…}: opencode.ts), and how many of those there were is said (left).

import { createHash } from "node:crypto";
import { type Fetch, readAtMost } from "../../http";
import { anotherUsers } from "./listener";

export type LocalKind = "ollama" | "lmstudio" | "llamacpp";

export interface ModelServer {
  id: string; // sha256(url), 64 hex
  name: string;
  url: string; // …/v1 (or the path you gave), no trailing slash
  local?: LocalKind;
}

// (needsKey: it refused a request without one)
export type ModelList = { ok: true; models: string[]; left?: number } | { ok: false; message: string; needsKey?: true };

/** A fetch that gives an answer's JSON: a 2xx's, parsed; another status throws HttpStatus; a timeout throws an error
 * named TimeoutError */
export type FetchJson = (url: string, init: { headers: Record<string, string>; timeoutMs: number }) => Promise<unknown>;

/** A server's answer that wasn't a 2xx: a redirect to another origin included, and one within its origin past the hops
 * followed (tooMany) */
export class HttpStatus extends Error {
  override name = "HttpStatus";
  constructor(readonly status: number, readonly tooMany = false) {
    super(`HTTP ${status}`);
  }
}

// An answer that isn't JSON, or is too big to be a model list
class NotJson extends Error {
  override name = "NotJson";
}

export const LOCAL_NAMES: Readonly<Record<LocalKind, string>> = Object.freeze({ ollama: "Ollama", lmstudio: "LM Studio", llamacpp: "llama.cpp" });
const LOCAL_KINDS = Object.keys(LOCAL_NAMES) as LocalKind[];
const LIST_MS = 5000; // (a server's model list, asked for)
const LOCAL_MS = 1500; // (each local server, looked for)
const MOST = 4 << 20; // (an answer's bytes at most: a model list is some kilobytes)
const ID_MAX = 256; // (a model id longer than that isn't one: the longest are some dozens, org/model:tag)
const HOPS = 3; // (redirects followed within the same origin)
const ENDPOINT = /\/(?:models|chat\/completions)$/; // (an endpoint pasted with the base)
// (by Unicode's general category: the control characters Cc (C0, DEL, C1); the format characters Cf, which show
// nothing or change how the text around them shows: zero-width ones, direction marks, embeddings, overrides and
// isolates, the soft hyphen, the word joiner and invisible operators, the byte order mark, interlinear annotation
// marks, tag characters; and the line and paragraph separators Zl and Zp), and the letters and marks that show as
// nothing: the Hangul fillers, the Braille blank, variation selectors (Mongolian ones too), the combining grapheme
// joiner)
const UNSAFE = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}\u034f\u115f\u1160\u180b-\u180f\u2800\u3164\ufe00-\ufe0f\uffa0\u{e0100}-\u{e01ef}]/u;
const BRACES = /[{}]/;

export function serverId(url: string): string {
  return createHash("sha256").update(url).digest("hex");
}

/** Whether a URL's hostname (URL's own: lowercased, IPv6 in brackets) is this computer */
export function isLoopback(hostname: string): boolean {
  return hostname === "localhost" || hostname === "[::1]" || /^127\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(hostname);
}

/** Whether a server's address names the machine it's asked from (a loopback address, a name under .localhost, the
 * unspecified address, an IPv4 loopback written as IPv6): on an SSH host or in a container that's the machine there,
 * not this computer, so its agent doesn't run there */
export function addressIsLocal(url: string): boolean {
  let host: string;
  try {
    host = new URL(url).hostname;
  } catch {
    return false;
  }
  return isLoopback(host) || host.endsWith(".localhost") || host === "0.0.0.0" || host === "[::]" || /^\[::ffff:7f[0-9a-f]{2}:[0-9a-f]{1,4}\]$/.test(host);
}

/** A server's address as Talpy Den keeps it, or why it isn't one */
export function checkUrl(url: string): { ok: true; url: string } | { ok: false; message: string } {
  let u: URL;
  try {
    u = new URL(url.trim());
  } catch {
    return { ok: false, message: "Enter the server's address, starting with https://." };
  }
  if (u.protocol !== "https:" && u.protocol !== "http:") return { ok: false, message: "Enter the server's address, starting with https://." };
  if (u.username || u.password) return { ok: false, message: "Leave the key out of the address: it has a field of its own." };
  if (u.search || u.hash || url.includes("?") || url.includes("#")) {
    return { ok: false, message: "Enter the server's base address alone, without a ? or # part." };
  }
  if (u.protocol === "http:" && !isLoopback(u.hostname)) return { ok: false, message: "Use https:// for a server that isn't on this computer." };
  let path = u.pathname.replace(/\/+$/, "");
  while (ENDPOINT.test(path)) path = path.replace(ENDPOINT, "").replace(/\/+$/, "");
  return { ok: true, url: `${u.protocol}//${u.host}${path || "/v1"}` };
}

/** The setting's servers: each { name, url } whose address checkUrl takes, named (none: its host), the first of those
 * with one address. An item with any other field isn't one (a key written there by hand is never read): the app's
 * settings file doesn't take it either (schema.ts itemsTaken), so VS Code and the app show the same servers */
export function serversOf(value: unknown): ModelServer[] {
  if (!Array.isArray(value)) return [];
  const out: ModelServer[] = [];
  for (const item of value) {
    if (!item || typeof item !== "object" || Array.isArray(item)) continue;
    if (Object.keys(item).some((k) => k !== "name" && k !== "url")) continue;
    const { name, url } = item as Record<string, unknown>;
    if (typeof name !== "string" || typeof url !== "string") continue;
    const checked = checkUrl(url);
    if (!checked.ok) continue;
    const id = serverId(checked.url);
    if (out.some((s) => s.id === id)) continue;
    out.push({ id, name: name.trim() || new URL(checked.url).host, url: checked.url });
  }
  return out;
}

/** The real FetchJson, on fetch (Node's): a GET with the headers given and nothing else (no cookie, no referrer), a
 * redirect followed only to the same origin (scheme, host and port), HOPS at most (another's status is the answer;
 * one more within the origin is said as too many), cut off after timeoutMs in all, the answer read up to MOST bytes */
export function fetchJsonWith(fetch: Fetch = (url, init) => globalThis.fetch(url, init)): FetchJson {
  return async (url, init) => {
    const signal = AbortSignal.timeout(init.timeoutMs);
    const get = (at: string) => fetch(at, { method: "GET", headers: init.headers, redirect: "manual", credentials: "omit", referrerPolicy: "no-referrer", signal });
    let at = url;
    let response = await get(at);
    let tooMany = false;
    for (let hops = 0; isRedirect(response.status); hops++) {
      const next = sameOrigin(at, response.headers.get("location"));
      if (!next) break;
      if (hops === HOPS) {
        tooMany = true;
        break;
      }
      await response.body?.cancel().catch(() => undefined);
      response = await get((at = next));
    }
    if (response.status < 200 || response.status > 299) {
      await response.body?.cancel().catch(() => undefined);
      throw new HttpStatus(response.status, tooMany);
    }
    const text = await readAtMost(response, MOST).catch((e: unknown) => {
      throw isTimeout(e) ? e : new NotJson();
    });
    try {
      return JSON.parse(text) as unknown;
    } catch {
      throw new NotJson();
    }
  };
}

const isRedirect = (status: number) => [301, 302, 303, 307, 308].includes(status);

// Where a redirect from `from` goes when it's within from's origin (the same scheme, host and port), else null
function sameOrigin(from: string, location: string | null): string | null {
  if (!location) return null;
  try {
    const to = new URL(location, from);
    return to.origin === new URL(from).origin && !to.username && !to.password ? to.href : null;
  } catch {
    return null;
  }
}

/** The server's models (5 s at most); theirs: whether another user's program listens there (a test's own) */
export function listModels(s: ModelServer, key: string | null, fetchJson: FetchJson, theirs = anotherUsers): Promise<ModelList> {
  return modelList(s, key, fetchJson, LIST_MS, theirs);
}

/** The local servers that answer at the addresses given (each on this computer: one elsewhere is never asked), each
 * with its models, 1500 ms each, all at once */
export async function findLocalServers(urls: Readonly<Record<LocalKind, string>>, fetchJson: FetchJson, theirs = anotherUsers): Promise<(ModelServer & { models: string[]; left?: number })[]> {
  const found = await Promise.all(LOCAL_KINDS.map(async (local) => {
    const checked = checkUrl(urls[local] ?? "");
    if (!checked.ok || !isLoopback(new URL(checked.url).hostname)) return null;
    const s: ModelServer = { id: serverId(checked.url), name: LOCAL_NAMES[local], url: checked.url, local };
    const r = await modelList(s, null, fetchJson, LOCAL_MS, theirs);
    return r.ok ? { ...s, models: r.models, ...(r.left ? { left: r.left } : {}) } : null;
  }));
  return found.filter((s): s is ModelServer & { models: string[]; left?: number } => s !== null);
}

async function modelList(s: ModelServer, key: string | null, fetchJson: FetchJson, timeoutMs: number, theirs: typeof anotherUsers): Promise<ModelList> {
  // (only an address as checkUrl keeps it is asked: a ModelServer made by hand never takes a key over plain http
  // off this computer)
  const checked = checkUrl(s.url);
  if (!checked.ok) return { ok: false, message: `${s.name}: ${checked.message}` };
  if (checked.url !== s.url) return { ok: false, message: `${s.name}'s address isn't one Talpy Den has checked.` };
  const { hostname, port, protocol } = new URL(s.url);
  if (isLoopback(hostname) && (await theirs(hostname, Number(port) || (protocol === "https:" ? 443 : 80)))) {
    return { ok: false, message: `Another user's program answers at ${s.name}'s address on this computer, so it wasn't asked.` };
  }
  const headers: Record<string, string> = { Accept: "application/json", ...(key ? { Authorization: `Bearer ${key}` } : {}) };
  let failure: unknown = null;
  try {
    const models = idsOf(await fetchJson(`${s.url}/models`, { headers, timeoutMs }), "data", "id", key);
    if (models) return models;
  } catch (e) {
    failure = e;
  }
  // (Ollama's own list once /v1/models answered with none: not after a timeout or no answer, which would only wait again)
  const answered = failure === null || failure instanceof NotJson || (failure instanceof HttpStatus && failure.status === 404);
  if (s.local === "ollama" && answered) {
    try {
      const models = idsOf(await fetchJson(`${s.url.replace(/\/v1$/, "")}/api/tags`, { headers, timeoutMs }), "models", "name", key);
      if (models) return models;
    } catch {
      // (the /v1/models failure is the one said)
    }
  }
  const wants = !key && failure instanceof HttpStatus && (failure.status === 401 || failure.status === 403);
  return { ok: false, message: failureMessage(s.name, failure, !!key), ...(wants ? { needsKey: true as const } : {}) };
}

// The ids in answer[list][].field (each text, once, in the server's order), or null: no such list. The server's own
// words: one with the key in it (a server that echoes what it's sent), an UNSAFE character, or over ID_MAX characters
// is left out; one with { or } too, counted (left: none, when there's none)
function idsOf(answer: unknown, list: string, field: string, key: string | null): { ok: true; models: string[]; left?: number } | null {
  const items = answer && typeof answer === "object" ? (answer as Record<string, unknown>)[list] : undefined;
  if (!Array.isArray(items)) return null;
  const ids = [...new Set(items.map((m) => (m && typeof m === "object" ? (m as Record<string, unknown>)[field] : undefined))
    .filter((id): id is string => typeof id === "string" && id.length > 0 && id.length <= ID_MAX && !UNSAFE.test(id) && !(key && id.includes(key))))];
  const models = ids.filter((id) => !BRACES.test(id));
  const left = ids.length - models.length;
  return { ok: true, models, ...(left ? { left } : {}) };
}

// Why the list didn't come, in the server's name and the HTTP status alone (failure: null when it answered with no list)
function failureMessage(name: string, failure: unknown, keyed: boolean): string {
  if (failure instanceof HttpStatus) {
    const status = failure.status;
    if (status === 401 || status === 403) return keyed ? `${name} refused the key (${status}).` : `${name} needs a key (${status}).`;
    if (status >= 300 && status < 400) {
      return failure.tooMany ? `${name} redirects too many times (${status}). Check its address, or enter the one its redirects lead to.`
        : `${name} redirects to another address (${status}). Enter the address it redirects to.`;
    }
    if (status === 404) return `${name} has no model list at this address (404).`;
    return `${name} answered with an error (${status}).`;
  }
  if (isTimeout(failure)) return `${name} didn't answer in time.`;
  if (failure === null || failure instanceof NotJson) return `${name} didn't send a model list.`;
  return `${name} can't be reached.`;
}

function isTimeout(e: unknown): boolean {
  return e instanceof Error && e.name === "TimeoutError";
}
