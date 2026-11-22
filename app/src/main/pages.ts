// The app's talpy: protocol, where its pages and what they show come from, and nothing else:
// - talpy://ui/<path>: a file of the ui folder (dist/ui: VS Code's bundles and styles, theme.css, the app's pages);
// - talpy://pictures/<encodeURIComponent(absolute path)>: one of Talpy Den's pictures (picturesDir: those pasted into
//   a chat), which a Talpy Chat page shows small (PaneSurface.resourceUri).
// An address names a file only when it's inside its folder as it is on disk: no "." or ".." segment (escaped or not),
// no backslash or NUL, nothing a link leads out to (the real path is checked), a regular file; else 404. Every
// response carries the content security policy (security.ts CSP), a type by the file's name and no sniffing.
// talpy: is a standard, secure scheme of its own (so the pages' origin is talpy://ui), with no fetch, CORS, service
// workers or streams: the pages load from it, they don't talk through it.

import * as fs from "node:fs";
import * as path from "node:path";
import { protocol, type Session } from "electron";
import { CSP } from "./security";

export const SCHEME = "talpy";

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
  ".woff": "font/woff",
  ".woff2": "font/woff2",
};

// Before the app is ready (main.ts)
export function registerScheme(): void {
  protocol.registerSchemesAsPrivileged([{
    scheme: SCHEME,
    privileges: { standard: true, secure: true, supportFetchAPI: false, corsEnabled: false, bypassCSP: false, allowServiceWorkers: false, stream: false, codeCache: false },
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

function answer(status: number, body: Buffer | string, type: string): Response {
  return new Response(typeof body === "string" ? body : new Uint8Array(body), {
    status,
    headers: { "Content-Security-Policy": CSP, "Content-Type": type, "X-Content-Type-Options": "nosniff", "Cache-Control": "no-store" },
  });
}

// root: the ui folder; picturesDir: the pictures folder as it is now (the app's environment's)
export function servePages(session: Session, root: string, picturesDir: () => string): void {
  session.protocol.handle(SCHEME, async (request) => {
    const file = uiFile(request.url, root) ?? pictureFile(request.url, picturesDir());
    if (file === null) return answer(404, "Not found", "text/plain; charset=utf-8");
    try {
      return answer(200, await fs.promises.readFile(file), TYPES[path.extname(file).toLowerCase()] ?? "application/octet-stream");
    } catch {
      return answer(404, "Not found", "text/plain; charset=utf-8");
    }
  });
}
