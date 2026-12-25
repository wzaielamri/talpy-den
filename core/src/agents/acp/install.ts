// Install Talpy Den's Copy (Settings → Agents, after your yes): Talpy Den's own copy of it, for your model servers' agents on a
// machine where you have no OpenCode of your own (find.ts: never the agent OpenCode's). An install over an older copy
// is its update: the older versions' folders go once the new one is in place. The archive is the registry
// snapshot's for the machine's platform (registry.json: OpenCode's release on GitHub, its sha256), nothing else.
// - The machine's platform: here its machine (uname -m's) and C library (glibc, or musl where Node's has no glibc and a
//   /lib/ld-musl-* is there); there remote.py --agent-platform's (uname -m; ldd --version says musl, or a
//   /lib/ld-musl-* is there).
// - The download (downloadWith): one GET of the archive's address, https only; a redirect followed only to GitHub's
//   own hosts for release files (REDIRECT_HOSTS), HOPS at most; ARCHIVE_MAX bytes at most; DOWNLOAD_MS in all and
//   STALL_MS without a byte at most. Into $XDG_CACHE_HOME/talpy-den/downloads (0700), a file made new (0600) under a
//   name of its own (another install at the same time has another), removed once it's unpacked, or as soon as anything
//   fails; one a core left as it ended midway, by the next install as it starts (sweepLeft).
// - Its sha256 checked against the snapshot's, of the very bytes that are unpacked: hashed as they're read (another
//   program given your ~/.cache could write to the file meanwhile), the copy put in place only once the sum matches.
//   One that doesn't is removed ("The download didn't match its checksum."), and what was unpacked of it too.
// - Its members checked as it's unpacked (TarReader): plain files and folders only (no link, device, FIFO or other
//   kind), each a relative path without "..", ENTRIES_MAX of them, UNPACKED_MAX bytes in all; an opencode file at its
//   top. Here they're written into a new folder beside the copy's (0700, files 0600, or 0700 where they run), which
//   then takes the version's place: ~/.local/share/talpy-den/agents/opencode/<version>/opencode. There the archive is
//   checked here first (its sum and its members), then goes whole on the input of remote.py --agent-install's line,
//   which keeps it in a new folder there, checks that sum again of what came, and unpacks it the same way (each folder
//   on the way yours and not a link, 0700).
// - The log says only that it was installed, and where (this computer, or the host's name).

import { spawn } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { constants as fsConstants } from "node:fs";
import { chmod, lstat, mkdir, open, readdir, rename, rm, type FileHandle } from "node:fs/promises";
import { machine as osMachine } from "node:os";
import { join } from "node:path";
import { Readable, Writable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { createGunzip } from "node:zlib";
import { absolutePath } from "../../platform/linux/searchPath";
import { hostLabel, hostWhere } from "../../shared/model";
import { xdgDir } from "../../settings";
import { COPY_DIR, copyPath, forgetFound, OPENCODE_VERSION } from "./find";
import { AGENT_MARK, homeOf, type Machine, type MachineDeps } from "./machine";
import { versionOrder } from "./opencode";
import { KILL_AFTER_MS } from "./process";
import { registryAgent, type Distribution } from "./registry";

export type Platform = "linux-x86_64" | "linux-aarch64" | "linux-x86_64-musl" | "linux-aarch64-musl";

export const ARCHIVE_MAX = 512 * 1024 * 1024; // (OpenCode's are about 130 MB)
export const UNPACKED_MAX = 2 * 1024 * 1024 * 1024;
export const ENTRIES_MAX = 1000;
export const DOWNLOAD_MS = 30 * 60_000;
export const STALL_MS = 60_000;
export const HOPS = 5;
// GitHub's own hosts a release file's download is redirected to (its address is on github.com)
export const REDIRECT_HOSTS: readonly string[] = Object.freeze(["github.com", "objects.githubusercontent.com", "release-assets.githubusercontent.com"]);
const INSTALL_MS = 10 * 60_000; // (remote.py --agent-install's line: the archive's way there, and its unpacking)
const PLATFORM_MS = 85000; // (remote.py's worst: as find.ts WHICH_MS)

const MISMATCH = "The download didn't match its checksum.";
const LARGER = "The download is larger than expected.";

// Why a download failed, in a sentence of Talpy Den's own
class DownloadError extends Error {
  override name = "DownloadError";
}

/** The registry's platform for uname -m's machine and its C library; null: one OpenCode has no build for */
export function platformOf(uname: string, musl: boolean): Platform | null {
  const arch = uname === "x86_64" || uname === "amd64" ? "x86_64" : uname === "aarch64" || uname === "arm64" ? "aarch64" : null;
  return arch ? (`linux-${arch}${musl ? "-musl" : ""}` as Platform) : null;
}

export interface InstallDeps extends MachineDeps {
  stateDir: string;
  download(url: string, to: string): Promise<void>;
  log(m: string): void;
  binary?: Distribution["binary"]; // (OpenCode's archives: the registry snapshot's, unless a test's own)
  platformHere?(): Promise<Platform | null>; // (this computer's: localPlatform, unless a test's own)
  installMs?: number; // (INSTALL_MS; a test's shorter)
  killAfterMs?: number; // (KILL_AFTER_MS; a test's shorter)
}

/** OpenCode installed on m as Talpy Den's copy (the registry's version): its path there, or why not */
export async function installOpenCode(m: Machine, deps: InstallDeps): Promise<{ ok: true; path: string } | { ok: false; message: string }> {
  const where = m.kind === "here" ? "on this computer" : hostWhere(m.ident);
  const platform = await (m.kind === "here" ? (deps.platformHere ?? localPlatform)() : remotePlatform(m.ident, deps)).catch((e: unknown) => e as Error);
  if (platform instanceof Error) return { ok: false, message: platform.message };
  const entry = platform ? (deps.binary ?? registryAgent("opencode")?.distribution.binary)?.[platform] : undefined;
  if (!platform || !entry?.sha256 || !OPENCODE_VERSION) return { ok: false, message: `OpenCode has no build Talpy Den can install ${where}.` };
  const downloads = join(xdgDir(deps.env, "XDG_CACHE_HOME", ".cache"), "talpy-den", "downloads");
  // (a name of its own: another install at the same time, from another window or for another machine, has another)
  const file = join(downloads, `opencode-${OPENCODE_VERSION}-${platform}-${randomBytes(6).toString("hex")}.tar.gz`);
  let archive: FileHandle | undefined;
  try {
    await ownFolder(downloads);
    await sweepLeft(downloads, Date.now());
    try {
      await deps.download(entry.archive, file);
    } catch (error) {
      return { ok: false, message: error instanceof DownloadError ? `OpenCode couldn't be downloaded. ${error.message}`
        : `OpenCode couldn't be downloaded: ${error instanceof Error ? error.message : String(error)}` };
    }
    // (opened once, not a link: whatever happens to the name meanwhile)
    archive = await open(file, fsConstants.O_RDONLY | fsConstants.O_NOFOLLOW);
    if (!(await archive.stat()).isFile()) throw new Error("The download isn't a file.");
    const opened = archive;
    const read = () => Readable.from(partsOf(opened), { objectMode: false });
    const sum = entry.sha256.toLowerCase();
    const path = m.kind === "here" ? await unpackHere(read, sum, homeOf(deps.env)) : await unpackThere(m.ident, read, sum, deps);
    forgetFound(m);
    deps.log(`OpenCode ${OPENCODE_VERSION} installed on ${m.kind === "here" ? "this computer" : m.ident}`);
    return { ok: true, path };
  } catch (error) {
    return { ok: false, message: error instanceof Error ? error.message : String(error) };
  } finally {
    await archive?.close().catch(() => undefined);
    await rm(file, { force: true }).catch(() => undefined);
  }
}

// The downloads a core left as it ended or crashed midway: Talpy Den's own names alone, each untouched for DOWNLOAD_MS,
// longer than one still under way can be (written to at least every STALL_MS, DOWNLOAD_MS in all); one whose download
// ended is read from the handle it was opened with at once, so its name can go
const LEFT_NAME = /^opencode-.+\.tar\.gz$/;
async function sweepLeft(downloads: string, now: number): Promise<void> {
  for (const name of await readdir(downloads).catch(() => [] as string[])) {
    if (!LEFT_NAME.test(name)) continue;
    const file = join(downloads, name);
    const st = await lstat(file).catch(() => null);
    if (st?.isFile() && now - st.mtimeMs > DOWNLOAD_MS) await rm(file, { force: true }).catch(() => undefined);
  }
}

// The archive read from its start, from the one handle it was opened with
type ArchiveRead = () => Readable;

// (not the handle's own createReadStream: ended early, as when a member is refused, that closes the handle whatever its
// autoClose says, and the archive couldn't be read again)
async function* partsOf(archive: FileHandle): AsyncGenerator<Buffer> {
  for (let at = 0; ; ) {
    const { buffer, bytesRead } = await archive.read(Buffer.allocUnsafe(64 * 1024), 0, 64 * 1024, at);
    if (!bytesRead) return;
    at += bytesRead;
    yield buffer.subarray(0, bytesRead);
  }
}

// This computer's platform: its machine, and musl where Node's C library isn't glibc and a /lib/ld-musl-* is there;
// none but on Linux (VS Code runs on macOS and Windows too, and the copy is one of OpenCode's Linux builds)
export async function localPlatform(system: NodeJS.Platform = process.platform): Promise<Platform | null> {
  if (system !== "linux") return null;
  const report = (process.report?.getReport() ?? {}) as { header?: { glibcVersionRuntime?: string } };
  const musl = !report.header?.glibcVersionRuntime && (await readdir("/lib").catch(() => [] as string[])).some((n) => n.startsWith("ld-musl-"));
  return platformOf(osMachine(), musl);
}

async function remotePlatform(ident: string, deps: MachineDeps): Promise<Platform | null> {
  const r = (await deps.backendJson(["remote.py", "--agent-platform", ident], PLATFORM_MS)) as Record<string, unknown> | null;
  if (typeof r?.machine !== "string") {
    const said = r?.message || r?.error;
    throw new Error(typeof said === "string" && said ? said : `${ident}: no answer from the SSH helper`);
  }
  return platformOf(r.machine, r.musl === true);
}

// A folder of yours (made 0700 when it isn't there), not a link
async function ownFolder(dir: string): Promise<void> {
  await mkdir(dir, { recursive: true, mode: 0o700 });
  const s = await lstat(dir);
  if (!s.isDirectory() || (process.getuid && s.uid !== process.getuid())) throw new Error(`${dir} isn't a folder only you can change.`);
  await chmod(dir, 0o700);
}

async function sha256Of(from: Readable): Promise<string> {
  const hash = createHash("sha256");
  await pipeline(from, hash);
  return hash.digest("hex");
}

// Here: the archive unpacked into a new folder beside the version's (each folder on the way yours, not a link), which
// then takes its place
async function unpackHere(read: ArchiveRead, sum: string, home: string): Promise<string> {
  let dir = home;
  for (const part of COPY_DIR) {
    dir = join(dir, part);
    await mkdir(dir, { mode: 0o700 }).catch((e: NodeJS.ErrnoException) => {
      if (e.code !== "EEXIST") throw e;
    });
    const s = await lstat(dir);
    if (!s.isDirectory() || (process.getuid && s.uid !== process.getuid()))
      throw new Error(`Talpy Den can't install OpenCode: ~/${COPY_DIR.join("/")} isn't a folder only you can change.`);
  }
  await chmod(dir, 0o700);
  const temp = join(dir, `.install-${process.pid}-${randomBytes(6).toString("hex")}`);
  await mkdir(temp, { mode: 0o700 });
  try {
    const found = await unpack(read, sum, temp);
    if (!found.has("opencode")) throw new Error("The archive has no opencode in it.");
    await chmod(join(temp, "opencode"), 0o700); // (it runs, whatever mode the archive gave it: as remote.py's chmod there)
    const version = join(dir, OPENCODE_VERSION);
    await rm(version, { recursive: true, force: true });
    try {
      await rename(temp, version);
    } catch (error) {
      // (another install of this version took its place first: its copy is the same, this one goes)
      const code = (error as NodeJS.ErrnoException).code;
      if ((code !== "ENOTEMPTY" && code !== "EEXIST") || !(await lstat(join(version, "opencode")).then((s) => s.isFile(), () => false))) throw error;
      await rm(temp, { recursive: true, force: true });
    }
    await removeOlder(dir);
    return copyPath(home);
  } catch (error) {
    await rm(temp, { recursive: true, force: true });
    throw error;
  }
}

// The copies of older versions here gone, once this one is in place (one that's newer, another Talpy Den's, stays)
async function removeOlder(dir: string): Promise<void> {
  for (const name of await readdir(dir).catch(() => [] as string[])) {
    if (/^[0-9]/.test(name) && versionOrder(name, OPENCODE_VERSION) < 0) await rm(join(dir, name), { recursive: true, force: true }).catch(() => undefined);
  }
}

// The archive's members checked, and written under dir (to: null, only checked), its bytes hashed as they're read: the
// regular files' names, once they were the bytes whose sha256 is sum (else MISMATCH: nothing of it is to be used)
async function unpack(read: ArchiveRead, sum: string, to: string | null): Promise<Set<string>> {
  const reader = new TarReader(to);
  const hash = createHash("sha256");
  try {
    await pipeline(read(), async function* (from: AsyncIterable<Buffer>) {
      for await (const part of from) {
        hash.update(part);
        yield part;
      }
    }, createGunzip(), reader);
  } catch (error) {
    // (a read or gunzip error ends the pipeline at once, a write of the reader's still under way: it stops at its next
    // step, and its file is closed once it has, before the folder it writes in is removed)
    await reader.settled();
    await reader.closeOpen().catch(() => undefined);
    // (a download that came damaged: its sum says so, whatever stopped the unpacking)
    if ((await sha256Of(read()).catch(() => sum)) !== sum) throw new Error(MISMATCH);
    throw error instanceof TarError ? error : new Error("The archive couldn't be unpacked.");
  }
  if (hash.digest("hex") !== sum) throw new Error(MISMATCH);
  return reader.files;
}

// There: the archive checked here, then unpacked there by remote.py --agent-install's line, on its input, once that line
// found the same sum in what came
async function unpackThere(ident: string, read: ArchiveRead, sum: string, deps: InstallDeps): Promise<string> {
  const found = await unpack(read, sum, null);
  if (!found.has("opencode")) throw new Error("The archive has no opencode in it.");
  const r = (await deps.backendJson(["remote.py", "--agent-install", ident, OPENCODE_VERSION, sum], PLATFORM_MS)) as Record<string, unknown> | null;
  const argv = r?.argv;
  if (!Array.isArray(argv) || !argv.length || !argv.every((w) => typeof w === "string")) {
    const said = r?.message || r?.error;
    throw new Error(typeof said === "string" && said ? said : `${ident}: no answer from the SSH helper`);
  }
  const out = await new Promise<{ code: number | null; stdout: string }>((resolve, reject) => {
    const child = spawn(argv[0], argv.slice(1), { env: { ...deps.env, PATH: absolutePath(deps.env.PATH, deps.env.HOME) }, stdio: ["pipe", "pipe", "ignore"] });
    let stdout = "";
    // (past its time: asked to end, then made to after KILL_AFTER_MS, as an agent's process is)
    let kill: NodeJS.Timeout | undefined;
    const timer = setTimeout(() => {
      child.kill("SIGTERM");
      kill = setTimeout(() => child.kill("SIGKILL"), deps.killAfterMs ?? KILL_AFTER_MS);
    }, deps.installMs ?? INSTALL_MS);
    const done = () => (clearTimeout(timer), clearTimeout(kill));
    child.stdout!.setEncoding("utf8").on("data", (d: string) => void (stdout.length < 64 * 1024 && (stdout += d)));
    child.on("error", (e) => (done(), reject(e)));
    child.on("close", (code) => (done(), resolve({ code, stdout })));
    child.stdin!.on("error", () => undefined);
    read().on("error", () => child.stdin!.destroy()).pipe(child.stdin!);
  });
  const lines = out.stdout.split("\n").filter((l) => l.startsWith(AGENT_MARK + " "));
  const last = lines.at(-1)?.slice(AGENT_MARK.length + 1) ?? "";
  if (out.code === 0 && last.startsWith("copy /")) return last.slice("copy ".length);
  if (last && !last.startsWith("copy ")) throw new Error(last);
  throw new Error(out.code === 255 ? `The connection to ${hostLabel(ident)} was lost.` : `OpenCode couldn't be installed ${hostWhere(ident)}.`);
}

/** The real download, on fetch (Node's): https only; a redirect followed only to REDIRECT_HOSTS, HOPS at most;
 * ARCHIVE_MAX bytes at most; DOWNLOAD_MS in all, STALL_MS without a byte; into `to`, a file made new (0600) */
export function downloadWith(fetch: (url: string, init: RequestInit) => Promise<Response> = (url, init) => globalThis.fetch(url, init),
                             limits = { max: ARCHIVE_MAX, totalMs: DOWNLOAD_MS, stallMs: STALL_MS }): (url: string, to: string) => Promise<void> {
  return async (url, to) => {
    const cut = new AbortController();
    let why: "total" | "stall" | null = null;
    const stop = (w: "total" | "stall") => {
      why ??= w;
      cut.abort();
    };
    const signal = cut.signal;
    const totalTimer = setTimeout(() => stop("total"), limits.totalMs);
    let stallTimer = setTimeout(() => stop("stall"), limits.stallMs);
    const fresh = () => {
      clearTimeout(stallTimer);
      stallTimer = setTimeout(() => stop("stall"), limits.stallMs);
    };
    try {
      let at = url;
      let response: Response;
      for (let hops = 0; ; hops++) {
        if (!allowed(at, hops === 0)) throw new DownloadError(`It would come from ${hostOf(at)}, which Talpy Den doesn't download from.`);
        response = await fetch(at, { method: "GET", redirect: "manual", credentials: "omit", referrerPolicy: "no-referrer", signal });
        fresh();
        if (![301, 302, 303, 307, 308].includes(response.status)) break;
        await response.body?.cancel().catch(() => undefined);
        const next = response.headers.get("location");
        if (!next || hops >= HOPS) throw new DownloadError("The server redirected it too many times.");
        at = new URL(next, at).href;
      }
      if (response.status !== 200 || !response.body) {
        await response.body?.cancel().catch(() => undefined);
        throw new DownloadError(`The server answered ${response.status}.`);
      }
      const length = Number(response.headers.get("content-length"));
      if (Number.isFinite(length) && length > limits.max) {
        await response.body.cancel().catch(() => undefined);
        throw new DownloadError(LARGER);
      }
      const fd = await open(to, fsConstants.O_WRONLY | fsConstants.O_CREAT | fsConstants.O_EXCL, 0o600);
      try {
        let size = 0;
        const reader = response.body.getReader();
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          fresh();
          size += value.byteLength;
          if (size > limits.max) {
            await reader.cancel().catch(() => undefined);
            throw new DownloadError(LARGER);
          }
          await fd.write(value);
        }
      } finally {
        await fd.close();
      }
    } catch (error) {
      if (why === "total") throw new DownloadError("The download took too long.");
      if (why === "stall") throw new DownloadError("The download stopped.");
      throw error;
    } finally {
      clearTimeout(totalTimer);
      clearTimeout(stallTimer);
    }
  };
}

// An address a download may come from: https, its first a GitHub release's, then GitHub's own hosts for its files
function allowed(url: string, first: boolean): boolean {
  try {
    const u = new URL(url);
    if (u.protocol !== "https:" || u.username || u.password || u.port) return false;
    return first ? u.hostname === "github.com" : REDIRECT_HOSTS.includes(u.hostname);
  } catch {
    return false;
  }
}

function hostOf(url: string): string {
  try {
    return new URL(url).hostname || "another address";
  } catch {
    return "another address";
  }
}

// ------------------------------------------------------------------ tar

class TarError extends Error {}
const BLOCK = 512;
const NAME_MAX = 4096;

/** A tar stream's reader (ustar, GNU and pax headers), its members checked as they come: plain files and folders,
 * each a relative path without "..", ENTRIES_MAX at most, UNPACKED_MAX bytes in all; anything else fails it (a
 * TarError, saying why). With to: each file written under it (0600, 0700 where it runs), each folder made (0700), all
 * through fs's promises (the core's other work goes on meanwhile) */
export class TarReader extends Writable {
  readonly files = new Set<string>();
  ended = false; // (its end's two empty blocks came)
  private buf = Buffer.alloc(0);
  private left = 0; // (bytes of the member's data to come)
  private pad = 0; // (bytes of padding after it)
  private kind: "file" | "skip" | "pax" | "longname" | null = null;
  private meta: Buffer[] = [];
  private fd: FileHandle | null = null;
  private longName: string | null = null;
  private paxPath: string | null = null;
  private paxSize: number | null = null;
  private entries = 0;
  private total = 0;
  private zeros = 0;
  private stopped = false; // (destroyed: what's under way stops at its next step)
  private work: Promise<void> = Promise.resolve(); // (the last chunk's, done or failed)

  constructor(private readonly to: string | null) {
    super();
  }

  override _write(chunk: Buffer, _enc: BufferEncoding, done: (e?: Error | null) => void): void {
    const work = this.take(chunk);
    this.work = work.catch(() => undefined);
    work.then(() => done(), async (error: unknown) => {
      await this.closeOpen().catch(() => undefined);
      done(error as Error);
    });
  }

  override _destroy(error: Error | null, done: (e?: Error | null) => void): void {
    this.stopped = true;
    done(error);
  }

  /** Once the chunk under way (if any) has stopped: nothing of it writes after */
  settled(): Promise<void> {
    return this.work;
  }

  override _final(done: (e?: Error | null) => void): void {
    this.closeOpen().then(
      () => done(this.ended || (this.zeros >= 1 && this.left === 0 && !this.kind) ? null : new TarError("The archive ends too soon.")),
      (error: unknown) => done(error as Error),
    );
  }

  async closeOpen(): Promise<void> {
    const fd = this.fd;
    this.fd = null;
    await fd?.close();
  }

  private async take(chunk: Buffer): Promise<void> {
    let data = this.buf.length ? Buffer.concat([this.buf, chunk]) : chunk;
    this.buf = Buffer.alloc(0);
    while (data.length) {
      if (this.ended || this.stopped) return; // (what follows the end: never read; destroyed: no more)
      if (this.left > 0) {
        const n = Math.min(this.left, data.length);
        await this.content(data.subarray(0, n));
        this.left -= n;
        data = data.subarray(n);
        if (this.left === 0) await this.memberDone();
        continue;
      }
      if (this.pad > 0) {
        const n = Math.min(this.pad, data.length);
        this.pad -= n;
        data = data.subarray(n);
        continue;
      }
      if (data.length < BLOCK) {
        this.buf = Buffer.from(data);
        return;
      }
      await this.header(data.subarray(0, BLOCK));
      data = data.subarray(BLOCK);
    }
  }

  private async header(h: Buffer): Promise<void> {
    if (h.every((b) => b === 0)) {
      if (++this.zeros >= 2) this.ended = true;
      return;
    }
    this.zeros = 0;
    if (!checksumOk(h)) throw new TarError("The archive is damaged.");
    const type = String.fromCharCode(h[156] || 0x30);
    let size = octal(h.subarray(124, 136));
    if (type === "x") return this.begin("pax", size);
    if (type === "g") return this.begin("skip", size); // (a global header: nothing Talpy Den reads)
    if (type === "L") return this.begin("longname", size);
    if (++this.entries > ENTRIES_MAX) throw new TarError("The archive has too many files.");
    const prefix = text(h.subarray(345, 500));
    const name = this.paxPath ?? this.longName ?? (prefix ? `${prefix}/${text(h.subarray(0, 100))}` : text(h.subarray(0, 100)));
    if (this.paxSize !== null) size = this.paxSize;
    this.paxPath = this.longName = this.paxSize = null;
    const path = safePath(name);
    if (type === "5") {
      if (size !== 0) throw new TarError("The archive is damaged.");
      if (path && this.to) await this.makeDirs(path, true);
      return;
    }
    if (type !== "0" && type !== "7") throw new TarError("The archive has a link or a special file in it: Talpy Den doesn't unpack it.");
    if (!path) throw new TarError("The archive has a file without a name.");
    this.total += size;
    if (this.total > UNPACKED_MAX) throw new TarError("The archive unpacks to more than Talpy Den installs.");
    this.files.add(path);
    if (this.to) {
      const at = await this.makeDirs(path, false);
      if (this.stopped) return;
      const runs = (octal(h.subarray(100, 108)) & 0o111) !== 0;
      this.fd = await open(at, fsConstants.O_WRONLY | fsConstants.O_CREAT | fsConstants.O_EXCL | fsConstants.O_NOFOLLOW, runs ? 0o700 : 0o600);
    }
    return this.begin("file", size);
  }

  private async begin(kind: "file" | "skip" | "pax" | "longname", size: number): Promise<void> {
    if (kind !== "file" && size > 1024 * 1024) throw new TarError("The archive is damaged.");
    this.kind = kind;
    this.meta = [];
    this.left = size;
    this.pad = (BLOCK - (size % BLOCK)) % BLOCK;
    if (size === 0) await this.memberDone();
  }

  private async content(part: Buffer): Promise<void> {
    if (this.kind === "file" && this.fd !== null) await writeAll(this.fd, part);
    else if (this.kind === "pax" || this.kind === "longname") this.meta.push(Buffer.from(part));
  }

  private async memberDone(): Promise<void> {
    if (this.kind === "file" && this.fd !== null) {
      await this.fd.sync();
      await this.closeOpen();
    } else if (this.kind === "longname") {
      this.longName = text(Buffer.concat(this.meta));
    } else if (this.kind === "pax") {
      for (const [k, v] of paxRecords(Buffer.concat(this.meta))) {
        if (k === "path") this.paxPath = v;
        else if (k === "size") {
          if (!/^\d+$/.test(v)) throw new TarError("The archive is damaged.");
          this.paxSize = Number(v);
        } else if (k === "linkpath") throw new TarError("The archive has a link or a special file in it: Talpy Den doesn't unpack it.");
      }
    }
    this.kind = null;
    this.meta = [];
  }

  // The folders of path made under to (each made here, 0700: never one that's there as a link), the path's own too
  // when it's a folder; the path under to
  private async makeDirs(path: string, all: boolean): Promise<string> {
    const parts = path.split("/");
    let at = this.to!;
    for (const [i, part] of parts.entries()) {
      at = join(at, part);
      if (i === parts.length - 1 && !all) break;
      try {
        await mkdir(at, { mode: 0o700 });
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code !== "EEXIST" || !(await lstat(at)).isDirectory()) throw new TarError("The archive couldn't be unpacked.");
      }
    }
    return at;
  }
}

// A member's name as a path under the folder ("" for the folder itself: "./"), or a TarError: absolute, "..", a
// control character, too long
function safePath(name: string): string {
  if (!name || name.length > NAME_MAX || /[\0-\x1f\x7f\\]/.test(name) || name.startsWith("/")) throw new TarError("The archive has a file outside its folder.");
  const parts = name.split("/").filter((p) => p !== "" && p !== ".");
  if (parts.some((p) => p === "..")) throw new TarError("The archive has a file outside its folder.");
  return parts.join("/");
}

function text(b: Buffer): string {
  const end = b.indexOf(0);
  return b.subarray(0, end < 0 ? b.length : end).toString("utf8");
}

function octal(b: Buffer): number {
  if (b[0] & 0x80) throw new TarError("The archive is damaged."); // (base-256 sizes: none of OpenCode's is that big)
  const s = text(b).trim();
  if (s && !/^[0-7]+$/.test(s)) throw new TarError("The archive is damaged.");
  return s ? parseInt(s, 8) : 0;
}

function checksumOk(h: Buffer): boolean {
  let sum = 0;
  for (let i = 0; i < BLOCK; i++) sum += i >= 148 && i < 156 ? 0x20 : h[i];
  return octal(h.subarray(148, 156)) === sum;
}

// A pax header's records: "<length> <key>=<value>\n" each
function paxRecords(b: Buffer): [string, string][] {
  const out: [string, string][] = [];
  let at = 0;
  while (at < b.length) {
    const space = b.indexOf(0x20, at);
    const length = Number(b.subarray(at, space).toString("ascii"));
    if (space < 0 || !Number.isInteger(length) || length <= 0 || at + length > b.length) throw new TarError("The archive is damaged.");
    const record = b.subarray(space + 1, at + length - 1).toString("utf8");
    const eq = record.indexOf("=");
    if (eq > 0) out.push([record.slice(0, eq), record.slice(eq + 1)]);
    at += length;
  }
  return out;
}

async function writeAll(fd: FileHandle, b: Buffer): Promise<void> {
  let at = 0;
  while (at < b.length) at += (await fd.write(b, at, b.length - at)).bytesWritten;
}
