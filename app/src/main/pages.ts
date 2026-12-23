// The app's talpy: protocol, where its pages and what they show come from, and nothing else:
// - talpy://ui/<path>: a file of the ui folder (dist/ui: VS Code's bundles and styles, theme.css, the app's pages);
// - talpy://pictures/<encodeURIComponent(absolute path)>: one of Talpy Den's pictures (picturesDir: those pasted into
//   a chat), which a Talpy Chat page shows small (PaneSurface.resourceUri), or a video a chat made, which it plays
//   (made.py to_play, in a folder of their own, videosDir): the part its player asks for (Range), as it takes it, so a
//   long one is never read whole.
// An address names a file only when it's inside its folder as it is on disk: no "." or ".." segment (escaped or not),
// no backslash or NUL, nothing a link leads out to (the real path is checked), a regular file (a picture: no link, of
// at most PICTURE_MAX, as its folder is in the cache); else 404. Every
// response carries the content security policy (security.ts CSP), a type by the file's name and no sniffing.
// talpy: is a standard, secure scheme of its own (so the pages' origin is talpy://ui), with no fetch, CORS or service
// workers: the pages load from it, they don't talk through it. Its answers may be streams, which a video's player needs.

import * as fs from "node:fs";
import * as path from "node:path";
import { protocol, type Session } from "electron";
import { readBytes } from "../../../core/src/cacheFile";
import { CSP } from "./security";

export const SCHEME = "talpy";
const PICTURE_MAX = 64 << 20; // bytes of a picture shown (one pasted is 20 MB at most)

const TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".webp": "image/webp",
  ".bmp": "image/bmp",
  ".mp4": "video/mp4",
  ".m4v": "video/mp4",
  ".webm": "video/webm",
  ".mov": "video/quicktime",
  ".mkv": "video/x-matroska",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
};

// Before the app is ready (main.ts)
export function registerScheme(): void {
  protocol.registerSchemesAsPrivileged([{
    scheme: SCHEME,
    privileges: { standard: true, secure: true, supportFetchAPI: false, corsEnabled: false, bypassCSP: false, allowServiceWorkers: false, stream: true, codeCache: false },
  }]);
}

// The decoded path of a talpy://<host>/… address, or null (another scheme or host, a user, a port, bad escapes, a NUL
// or a backslash)
function pathOf(url: string, host: string): string | null {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return null;
  }
  if (parsed.protocol !== `${SCHEME}:` || parsed.hostname.toLowerCase() !== host || parsed.username || parsed.password || parsed.port) return null;
  let decoded: string;
  try {
    decoded = decodeURIComponent(parsed.pathname);
  } catch {
    return null;
  }
  return decoded.includes("\0") || decoded.includes("\\") ? null : decoded;
}

// file, as its real path, when that's a regular file inside folder's real path; else null
function inside(file: string, folder: string): string | null {
  try {
    const real = fs.realpathSync(file);
    const rel = path.relative(fs.realpathSync(folder), real);
    if (!rel || rel === ".." || rel.startsWith(`..${path.sep}`) || path.isAbsolute(rel)) return null;
    return fs.statSync(real).isFile() ? real : null;
  } catch {
    return null;
  }
}

const dotSegment = (segment: string) => segment === "." || segment === "..";

export function uiFile(url: string, root: string): string | null {
  const decoded = pathOf(url, "ui");
  if (decoded === null) return null;
  const segments = decoded.split("/");
  if (segments[0] !== "" || segments.slice(1).some((s) => s === "" || dotSegment(s))) return null;
  return inside(path.join(root, ...segments.slice(1)), root);
}

export function pictureFile(url: string, picturesDir: string): string | null {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return null;
  }
  // (one segment: the path, all of it escaped)
  if (!/^\/[^/]+$/.test(parsed.pathname)) return null;
  const file = pathOf(url, "pictures")?.slice(1);
  if (!file || !path.isAbsolute(file) || file.split("/").some(dotSegment)) return null;
  return inside(file, picturesDir);
}

function answer(status: number, body: Buffer | ReadableStream<Uint8Array> | string, type: string, more: Record<string, string> = {}): Response {
  return new Response(Buffer.isBuffer(body) ? new Uint8Array(body) : body, {
    status,
    headers: { "Content-Security-Policy": CSP, "Content-Type": type, "X-Content-Type-Options": "nosniff", "Cache-Control": "no-store", ...more },
  });
}

// The part of size bytes a Range header asks for ("bytes=N-", "bytes=N-M", "bytes=-N"; none: all of it); null: no part
// of it, or not one range (416)
export function partOf(range: string | null, size: number): { start: number; end: number } | null {
  const m = /^bytes=(\d*)-(\d*)$/.exec(range ?? "bytes=0-");
  if (!m || (!m[1] && !m[2])) return null;
  const start = m[1] ? Number(m[1]) : Math.max(0, size - Number(m[2]));
  const end = m[1] && m[2] ? Math.min(Number(m[2]), size - 1) : size - 1;
  return start > end ? null : { start, end };
}

const PIECE = 512 << 10; // (read of a video at a time)

// A video's part, given as its player takes it. The file is opened for each piece, never held: a player that goes
// elsewhere in it, or away, drops its answer without a word
function pieces(file: string, start: number, end: number): ReadableStream<Uint8Array> {
  let at = start;
  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      const f = await fs.promises.open(file, "r");
      try {
        const { bytesRead, buffer } = await f.read(new Uint8Array(Math.min(PIECE, end - at + 1)), 0, null, at);
        if (!bytesRead) throw new Error("cut short"); // (written anew meanwhile)
        controller.enqueue(buffer.subarray(0, bytesRead));
        at += bytesRead;
        if (at > end) controller.close();
      } finally {
        await f.close();
      }
    },
  }, { highWaterMark: 1 });
}

async function part(file: string, type: string, range: string | null): Promise<Response> {
  const { size } = await fs.promises.stat(file);
  const asked = partOf(range, size);
  if (!asked) return answer(416, "", type, { "Content-Range": `bytes */${size}` });
  // (with no length, its player goes nowhere in it but on)
  return answer(206, pieces(file, asked.start, asked.end), type,
                { "Accept-Ranges": "bytes", "Content-Length": String(asked.end - asked.start + 1), "Content-Range": `bytes ${asked.start}-${asked.end}/${size}` });
}

// root: the ui folder; folders: the pictures folder and the videos', as they are now (the app's environment's)
export function servePages(session: Session, root: string, folders: () => readonly string[]): void {
  session.protocol.handle(SCHEME, async (request) => {
    const ui = uiFile(request.url, root);
    const file = ui ?? folders().map((f) => pictureFile(request.url, f)).find((f) => f !== null) ?? null;
    if (file === null) return answer(404, "Not found", "text/plain; charset=utf-8");
    try {
      const type = TYPES[path.extname(file).toLowerCase()] ?? "application/octet-stream";
      if (type.startsWith("video/")) return await part(file, type, request.headers.get("range"));
      if (ui) return answer(200, await fs.promises.readFile(file), type);
      const picture = await readBytes(file, PICTURE_MAX);
      return picture ? answer(200, picture, type) : answer(404, "Not found", "text/plain; charset=utf-8");
    } catch {
      return answer(404, "Not found", "text/plain; charset=utf-8");
    }
  });
}
