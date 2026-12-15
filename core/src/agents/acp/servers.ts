// Model servers: your own OpenAI-compatible ones (talpyDen.modelServers: a name and a base address each; their keys
// are in the desktop keyring, keyring.ts) and the local ones found at their usual loopback addresses (Ollama, LM
// Studio, llama.cpp), and their model lists. Talpy Den asks a server for its models only when you ask (adding it,
// opening its page), never in the background.
// - An address is https://, or http:// only on this computer (127.0.0.0/8, ::1, localhost): a key never crosses a
//   network in the clear. One with no path is the server's /v1; one with a path is kept as you gave it (some servers'
//   base isn't /v1). One with a user, a password, a query or a fragment is refused: a key there would end up in the
//   setting.
// - A server's id is 12 hex digits of its address's sha256: its key's attribute in the keyring.
// - The model list: GET {url}/models, with "Authorization: Bearer <key>" when there's a key, its data[].id; Ollama's
//   own {root}/api/tags (models[].name) when that isn't there. No redirect is followed (one could take the key to
//   another address): it's said, with its status. A failure says the server's name and the HTTP status alone, never
//   the key or what the server answered (an answer may echo the key).

import { createHash } from "node:crypto";
import { type Fetch, readAtMost } from "../../app/updateCheck";

export type LocalKind = "ollama" | "lmstudio" | "llamacpp";

export interface ModelServer {
  id: string; // 12 hex of sha256(url)
  name: string;
  url: string; // …/v1 (or the path you gave), no trailing slash
  local?: LocalKind;
}

export type ModelList = { ok: true; models: string[] } | { ok: false; message: string };

/** A fetch that gives an answer's JSON: a 2xx's, parsed; another status throws HttpStatus; a timeout throws an error
 * named TimeoutError */
export type FetchJson = (url: string, init: { headers: Record<string, string>; timeoutMs: number }) => Promise<unknown>;

/** A server's answer that wasn't a 2xx (a redirect included: never followed) */
export class HttpStatus extends Error {
  override name = "HttpStatus";
  constructor(readonly status: number) {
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
const ID_MAX = 256; // (a model id longer than that isn't one)

export function serverId(url: string): string {
  return createHash("sha256").update(url).digest("hex").slice(0, 12);
}

/** Whether a URL's hostname (URL's own: lowercased, IPv6 in brackets) is this computer */
export function isLoopback(hostname: string): boolean {
  return hostname === "localhost" || hostname === "[::1]" || /^127\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(hostname);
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
  const path = u.pathname.replace(/\/+$/, "");
  return { ok: true, url: `${u.protocol}//${u.host}${path || "/v1"}` };
}

/** The setting's servers: each { name, url } whose address checkUrl takes, named (none: its host), the first of those
 * with one address; nothing else of an item is read (a key written there by hand isn't carried) */
export function serversOf(value: unknown): ModelServer[] {
  if (!Array.isArray(value)) return [];
  const out: ModelServer[] = [];
  for (const item of value) {
    if (!item || typeof item !== "object" || Array.isArray(item)) continue;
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

/** The real FetchJson, on fetch (Node's): a GET with the headers given and nothing else (no cookie, no referrer), no
 * redirect followed (its status is the answer), cut off after timeoutMs, the answer read up to MOST bytes */
export function fetchJsonWith(fetch: Fetch = (url, init) => globalThis.fetch(url, init)): FetchJson {
  return async (url, init) => {
    const response = await fetch(url, {
      method: "GET",
      headers: init.headers,
      redirect: "manual",
      credentials: "omit",
      referrerPolicy: "no-referrer",
      signal: AbortSignal.timeout(init.timeoutMs),
    });
    if (response.status < 200 || response.status > 299) {
      await response.body?.cancel().catch(() => undefined);
      throw new HttpStatus(response.status);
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

/** The server's models (5 s at most) */
export function listModels(s: ModelServer, key: string | null, fetchJson: FetchJson): Promise<ModelList> {
  return modelList(s, key, fetchJson, LIST_MS);
}

/** The local servers that answer at the addresses given (each on this computer: one elsewhere is never asked), each
 * with its models, 1500 ms each, all at once */
export async function findLocalServers(urls: Readonly<Record<LocalKind, string>>, fetchJson: FetchJson): Promise<(ModelServer & { models: string[] })[]> {
  const found = await Promise.all(LOCAL_KINDS.map(async (local) => {
    const checked = checkUrl(urls[local] ?? "");
    if (!checked.ok || !isLoopback(new URL(checked.url).hostname)) return null;
    const s: ModelServer = { id: serverId(checked.url), name: LOCAL_NAMES[local], url: checked.url, local };
    const r = await modelList(s, null, fetchJson, LOCAL_MS);
    return r.ok ? { ...s, models: r.models } : null;
  }));
  return found.filter((s): s is ModelServer & { models: string[] } => s !== null);
}

async function modelList(s: ModelServer, key: string | null, fetchJson: FetchJson, timeoutMs: number): Promise<ModelList> {
  const headers: Record<string, string> = { Accept: "application/json", ...(key ? { Authorization: `Bearer ${key}` } : {}) };
  let failure: unknown = null;
  try {
    const models = idsOf(await fetchJson(`${s.url}/models`, { headers, timeoutMs }), "data", "id");
    if (models) return { ok: true, models };
  } catch (e) {
    failure = e;
  }
  if (s.local === "ollama") {
    try {
      const models = idsOf(await fetchJson(`${s.url.replace(/\/v1$/, "")}/api/tags`, { headers, timeoutMs }), "models", "name");
      if (models) return { ok: true, models };
    } catch {
      // (the /v1/models failure is the one said)
    }
  }
  return { ok: false, message: failureMessage(s.name, failure, !!key) };
}

// The ids in answer[list][].field (each text, once, in the server's order), or null: no such list
function idsOf(answer: unknown, list: string, field: string): string[] | null {
  const items = answer && typeof answer === "object" ? (answer as Record<string, unknown>)[list] : undefined;
  if (!Array.isArray(items)) return null;
  const ids = items.map((m) => (m && typeof m === "object" ? (m as Record<string, unknown>)[field] : undefined))
    .filter((id): id is string => typeof id === "string" && id.length > 0 && id.length <= ID_MAX);
  return [...new Set(ids)];
}

// Why the list didn't come, in the server's name and the HTTP status alone (failure: null when it answered with no list)
function failureMessage(name: string, failure: unknown, keyed: boolean): string {
  if (failure instanceof HttpStatus) {
    const status = failure.status;
    if (status === 401 || status === 403) return keyed ? `${name} refused the key (${status}).` : `${name} needs a key (${status}).`;
    if (status >= 300 && status < 400) return `${name} redirects to another address (${status}). Enter the address it redirects to.`;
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
