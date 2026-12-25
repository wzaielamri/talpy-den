// Install OpenCode (core/src/agents/acp/install.ts): the platform's archive of the registry snapshot, downloaded (the
// tests' own download: a tiny archive made here, never the real one), its checksum checked, its members checked as
// it's unpacked (plain files and folders under it alone), here and on a host (remote.py --agent-install, through the
// stand-in ssh); the real download's rules (https, GitHub's hosts, size, time) against a fetch of the test's own.

import * as assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { closeSync, existsSync, mkdirSync, mkdtempSync, openSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, utimesSync, writeFileSync, writeSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { after, beforeEach, test } from "node:test";
import { gzipSync } from "node:zlib";
import { Backend } from "../src/agents/claudeCode/backend";
import { COPY_ID, copyPath, findAgents, forgetFound, OPENCODE_VERSION } from "../src/agents/acp/find";
import { DOWNLOAD_MS, downloadWith, installOpenCode, localPlatform, platformOf, REDIRECT_HOSTS, TarReader, type InstallDeps } from "../src/agents/acp/install";
import { HERE, machineOf } from "../src/agents/acp/machine";
import { registryAgent } from "../src/agents/acp/registry";
import { fakeSsh } from "./support/fakeSsh";
import { repoPath } from "./support/repo";

const CODE = repoPath("package", "contents", "code");
const root = mkdtempSync(join(tmpdir(), "talpy-den-acp-install-"));
after(() => rmSync(root, { recursive: true, force: true }));
beforeEach(() => forgetFound());

// ------------------------------------------------------------------ a tar of the test's own

function header(name: string, type: string, size: number, mode = 0o644, link = ""): Buffer {
  const h = Buffer.alloc(512);
  h.write(name.slice(0, 100), 0, "utf8");
  h.write(mode.toString(8).padStart(7, "0") + "\0", 100, "ascii");
  h.write("0001750\0", 108, "ascii");
  h.write("0001750\0", 116, "ascii");
  h.write(size.toString(8).padStart(11, "0") + "\0", 124, "ascii");
  h.write("14000000000\0", 136, "ascii");
  h.write("        ", 148, "ascii");
  h.write(type, 156, "ascii");
  h.write(link, 157, "utf8");
  h.write("ustar\0", 257, "ascii");
  h.write("00", 263, "ascii");
  let sum = 0;
  for (const b of h) sum += b;
  h.write(sum.toString(8).padStart(6, "0") + "\0 ", 148, "ascii");
  return h;
}

type Member = { name: string; type?: string; data?: string | Buffer; mode?: number; link?: string };
function tar(members: Member[]): Buffer {
  const parts: Buffer[] = [];
  for (const m of members) {
    const data = Buffer.from(m.data ?? "");
    parts.push(header(m.name, m.type ?? "0", data.length, m.mode, m.link), data, Buffer.alloc((512 - (data.length % 512)) % 512));
  }
  parts.push(Buffer.alloc(1024));
  return Buffer.concat(parts);
}

const OPENCODE = "#!/bin/sh\necho opencode-of-the-test\n";
const archive = (members: Member[] = [{ name: "./", type: "5", mode: 0o755 }, { name: "./opencode", data: OPENCODE, mode: 0o755 }, { name: "./LICENSE", data: "MIT" }]) =>
  gzipSync(tar(members));
const sha = (b: Buffer) => createHash("sha256").update(b).digest("hex");

async function read(b: Buffer, to: string | null): Promise<Set<string>> {
  const r = new TarReader(to);
  await pipeline(Readable.from([b]), r);
  return r.files;
}

// ------------------------------------------------------------------ tests

test("the platform: uname -m's machine and the C library, as the registry names OpenCode's builds; none other", () => {
  assert.equal(platformOf("x86_64", false), "linux-x86_64");
  assert.equal(platformOf("aarch64", true), "linux-aarch64-musl");
  assert.equal(platformOf("arm64", false), "linux-aarch64");
  assert.equal(platformOf("x86_64", true), "linux-x86_64-musl");
  assert.equal(platformOf("riscv64", false), null);
  assert.equal(platformOf("armv7l", false), null);
  // (each one the snapshot's OpenCode has, with its checksum)
  const binary = registryAgent("opencode")!.distribution.binary!;
  for (const p of ["linux-x86_64", "linux-aarch64", "linux-x86_64-musl", "linux-aarch64-musl"]) {
    assert.match(binary[p].sha256 ?? "", /^[0-9a-f]{64}$/, p);
    assert.ok(binary[p].archive.startsWith(`https://github.com/anomalyco/opencode/releases/download/v${OPENCODE_VERSION}/`), p);
  }
});

// deps of a test's own: a home, a cache, a download that copies the archive given, the snapshot's entry patched
function depsOf(name: string, served: Buffer, sum = sha(served)): InstallDeps & { home: string; downloads: string; logs: string[]; urls: string[] } {
  const home = join(root, name, "home");
  const cache = join(root, name, "cache");
  mkdirSync(home, { recursive: true });
  const logs: string[] = [];
  const urls: string[] = [];
  return {
    env: { PATH: process.env.PATH, HOME: home, XDG_CACHE_HOME: cache },
    backendJson: async () => assert.fail("never asked here"),
    stateDir: join(root, name, "state"),
    download: async (url, to) => (urls.push(url), writeFileSync(to, served, { flag: "wx", mode: 0o600 })),
    log: (m) => void logs.push(m),
    binary: { "linux-x86_64": { archive: "https://github.com/anomalyco/opencode/releases/download/v2.5.1/opencode-linux-x64.tar.gz", cmd: "./opencode", args: ["acp"], sha256: sum } },
    platformHere: async () => "linux-x86_64",
    home,
    downloads: join(cache, "talpy-den", "downloads"),
    logs,
    urls,
  };
}

test("an archive that doesn't match its checksum: removed, never unpacked", async () => {
  const d = depsOf("mismatch", archive(), "0".repeat(64));
  assert.deepEqual(await installOpenCode(HERE, d), { ok: false, message: "The download didn't match its checksum." });
  assert.deepEqual(readdirSync(d.downloads), []);
  assert.equal(existsSync(copyPath(d.home)), false);
  assert.deepEqual(d.logs, []);
});

// The file rewritten in place while it's read (as another program given ~/.cache could): the same start, so what's
// unpacked first is right, its last part another program's
test("an archive rewritten as it's unpacked: nothing of it is installed", async () => {
  const big = 4 << 20;
  const make = (said: string) => {
    const body = Buffer.alloc(big, 0x20);
    body.write("#!/bin/sh\n#", 0);
    body.write(`\necho ${said}\n`, big - 100);
    return gzipSync(tar([{ name: "./opencode", data: body, mode: 0o755 }]), { level: 0 });
  };
  const good = make("checked");
  const d = depsOf("rewritten", good);
  let file = "";
  const serve = d.download;
  d.download = async (url, to) => ((file = to), serve(url, to));
  const versions = join(copyPath(d.home), "..", "..");
  const watch = setInterval(() => { // (once the unpacking began)
    if (!existsSync(versions) || !readdirSync(versions).length) return;
    clearInterval(watch);
    const at = good.length - (1 << 20), fd = openSync(file, "r+");
    const other = make("another");
    writeSync(fd, other, at, other.length - at, at);
    closeSync(fd);
  }, 0);
  const r = await installOpenCode(HERE, d);
  clearInterval(watch);
  // (written after the last byte was read, on a slow computer: the right archive, installed)
  if (r.ok) return assert.match(readFileSync(copyPath(d.home), "utf8").slice(-101), /echo checked/);
  assert.deepEqual(r, { ok: false, message: "The download didn't match its checksum." });
  assert.deepEqual(readdirSync(versions), []);
});

test("an archive that matches: unpacked into Talpy Den's copy (0700 folders, its opencode 0700 whatever the archive's mode), the download removed; found then for model servers, never as the agent OpenCode", async () => {
  const d = depsOf("here", archive());
  const r = await installOpenCode(HERE, d);
  assert.deepEqual(r, { ok: true, path: copyPath(d.home) });
  assert.equal(readFileSync(copyPath(d.home), "utf8"), OPENCODE);
  assert.equal(statSync(copyPath(d.home)).mode & 0o777, 0o700);
  assert.equal(statSync(join(copyPath(d.home), "..", "LICENSE")).mode & 0o777, 0o600);
  for (const dir of [join(copyPath(d.home), ".."), join(copyPath(d.home), "..", "..")]) assert.equal(statSync(dir).mode & 0o777, 0o700, dir);
  assert.deepEqual(readdirSync(d.downloads), []);
  assert.deepEqual(d.urls, [d.binary!["linux-x86_64"].archive]);
  assert.deepEqual(d.logs, [`OpenCode ${OPENCODE_VERSION} installed on this computer`]);
  const found = await findAgents(HERE, [registryAgent("opencode")!], { env: { PATH: join(root, "none"), HOME: d.home }, backendJson: async () => null });
  assert.deepEqual(found.map((f) => f.agentId), [COPY_ID]);
  // (again: the version's folder replaced whole)
  writeFileSync(join(copyPath(d.home), "..", "stale"), "x");
  assert.equal((await installOpenCode(HERE, d)).ok, true);
  assert.deepEqual(readdirSync(join(copyPath(d.home), "..")).sort(), ["LICENSE", "opencode"]);
  assert.deepEqual(readdirSync(join(copyPath(d.home), "..", "..")), [OPENCODE_VERSION]);
  // (an update: the older versions' copies go once it's in place, a newer one stays; none goes with an install that failed)
  const versions = join(copyPath(d.home), "..", "..");
  for (const v of ["2.5.0", "2.4.10", "99.0.0", "notes"]) {
    mkdirSync(join(versions, v));
    writeFileSync(join(versions, v, "opencode"), "x", { mode: 0o700 });
  }
  assert.equal((await installOpenCode(HERE, { ...d, binary: { "linux-x86_64": { ...d.binary!["linux-x86_64"], sha256: "0".repeat(64) } } })).ok, false);
  assert.equal(readdirSync(versions).length, 5);
  assert.equal((await installOpenCode(HERE, d)).ok, true);
  assert.deepEqual(readdirSync(versions).sort(), [OPENCODE_VERSION, "99.0.0", "notes"]);
  // (an archive whose opencode isn't marked to run: it runs all the same)
  const plain = depsOf("plain", archive([{ name: "./", type: "5", mode: 0o755 }, { name: "./opencode", data: OPENCODE, mode: 0o644 }]));
  assert.equal((await installOpenCode(HERE, plain)).ok, true);
  assert.equal(statSync(copyPath(plain.home)).mode & 0o777, 0o700);
});

test("two installs at once (two windows, or this computer and a host): each its own download, both installed, nothing left of either", async () => {
  const served = archive();
  const d = depsOf("together", served);
  const names: string[] = [];
  // (written in two halves, a pause between: the other's start comes while it's written)
  d.download = async (_url, to) => {
    names.push(to);
    writeFileSync(to, served.subarray(0, served.length >> 1), { flag: "wx", mode: 0o600 });
    await new Promise((done) => setTimeout(done, 30));
    writeFileSync(to, served.subarray(served.length >> 1), { flag: "a" });
  };
  const both = await Promise.all([installOpenCode(HERE, d), installOpenCode(HERE, d)]);
  assert.deepEqual(both, [{ ok: true, path: copyPath(d.home) }, { ok: true, path: copyPath(d.home) }]);
  assert.equal(new Set(names).size, 2);
  assert.deepEqual(readdirSync(d.downloads), []);
  assert.equal(readFileSync(copyPath(d.home), "utf8"), OPENCODE);
  assert.deepEqual(readdirSync(join(copyPath(d.home), "..", "..")), [OPENCODE_VERSION]);
});

// A download a core left as it was ended or crashed midway, older than an install can take: removed as the next install
// starts; another install's, still under way, and a file of any other name, kept
test("an install removes the downloads an ended core left, never one still under way nor another name", async () => {
  const d = depsOf("left", archive());
  mkdirSync(d.downloads, { recursive: true, mode: 0o700 });
  const old = (Date.now() - DOWNLOAD_MS - 60_000) / 1000;
  const left = join(d.downloads, `opencode-${OPENCODE_VERSION}-linux-x86_64-0123456789ab.tar.gz`);
  const going = join(d.downloads, `opencode-${OPENCODE_VERSION}-linux-x86_64-ba9876543210.tar.gz`);
  const other = join(d.downloads, "notes.tar.gz");
  for (const f of [left, going, other]) writeFileSync(f, "x", { mode: 0o600 });
  for (const f of [left, other]) utimesSync(f, old, old);
  assert.equal((await installOpenCode(HERE, d)).ok, true);
  assert.deepEqual(readdirSync(d.downloads).sort(), [going, other].map((f) => f.slice(d.downloads.length + 1)).sort());
});

test("a platform OpenCode has no build for, or a folder that isn't yours alone: not installed, saying why", async () => {
  const d = depsOf("riscv", archive());
  d.platformHere = async () => null;
  assert.deepEqual(await installOpenCode(HERE, d), { ok: false, message: "OpenCode has no build Talpy Den can install on this computer." });
  assert.deepEqual(d.urls, []);
  // (a Mac or a Windows PC, whatever its processor: never a Linux build)
  assert.deepEqual([await localPlatform("darwin"), await localPlatform("win32")], [null, null]);
  if (["x64", "arm64"].includes(process.arch)) assert.match((await localPlatform("linux"))!, /^linux-/);
  const e = depsOf("linked", archive());
  mkdirSync(join(e.home, ".local", "share"), { recursive: true });
  mkdirSync(join(root, "linked", "elsewhere"));
  symlinkSync(join(root, "linked", "elsewhere"), join(e.home, ".local", "share", "talpy-den"));
  const r = await installOpenCode(HERE, e);
  assert.equal(r.ok, false);
  assert.match(r.ok ? "" : r.message, /isn't a folder only you can change/);
  assert.deepEqual(readdirSync(join(root, "linked", "elsewhere")), []);
  assert.deepEqual(readdirSync(e.downloads), []);
});

test("an archive's members: plain files and folders under it alone; a link, a device, a FIFO, an absolute path or one with .. is refused, and nothing is left of it", async () => {
  const to = join(root, "members");
  mkdirSync(to);
  assert.deepEqual([...await read(tar([{ name: "opencode", data: "x", mode: 0o755 }, { name: "bin/", type: "5" }, { name: "bin/tool", data: "y" }]), to)].sort(), ["bin/tool", "opencode"]);
  assert.equal(statSync(join(to, "bin")).mode & 0o777, 0o700);
  for (const [why, members] of [
    ["a symlink", [{ name: "opencode", type: "2", link: "/etc/passwd" }]],
    ["a hard link", [{ name: "opencode", type: "1", link: "/etc/passwd" }]],
    ["a character device", [{ name: "tty", type: "3" }]],
    ["a FIFO", [{ name: "fifo", type: "6" }]],
    ["an absolute path", [{ name: "/tmp/opencode", data: "x" }]],
    ["a way out", [{ name: "../opencode", data: "x" }]],
    ["a way out within", [{ name: "bin/../../opencode", data: "x" }]],
    ["a GNU long link", [{ name: "././@LongLink", type: "K", data: "/etc/passwd" }]],
    ["a file twice", [{ name: "opencode", data: "x" }, { name: "opencode", data: "y" }]],
  ] as [string, Member[]][]) {
    const dir = join(root, `refused-${why.replace(/ /g, "-")}`);
    mkdirSync(dir);
    await assert.rejects(read(tar(members), dir), Error, why);
    assert.deepEqual(readdirSync(dir).filter((n) => n !== "opencode"), [], why);
  }
  // (a damaged header, an archive cut short)
  const bad = tar([{ name: "opencode", data: "x" }]);
  bad[150] ^= 1;
  await assert.rejects(read(bad, null), /damaged/);
  await assert.rejects(read(tar([{ name: "opencode", data: "x".repeat(2000) }]).subarray(0, 1024), null), /ends too soon/);
  // (pax and GNU long names are read: a long path is one path)
  const long = "d/".repeat(70) + "opencode";
  const pax = `${(` path=${long}\n`.length + 3).toString()} path=${long}\n`;
  assert.deepEqual([...await read(tar([{ name: "PaxHeader", type: "x", data: pax }, { name: "short", data: "x" }]), null)], [long]);
  assert.deepEqual([...await read(tar([{ name: "././@LongLink", type: "L", data: long }, { name: "short", data: "x" }]), null)], [long]);
  // (a pax header that names a link: refused)
  await assert.rejects(read(tar([{ name: "PaxHeader", type: "x", data: "19 linkpath=/etc/a\n" }, { name: "opencode", data: "x" }]), null), /link/);
});

// (far longer than what's read ahead: the unpacking stops while the archive is still being read)
test("an archive the unpacking stops in early: it says why; one that came damaged says that instead", async () => {
  const more = { name: "./more", data: randomBytes(4 << 20) };
  const linked = depsOf("early-link", archive([{ name: "opencode", type: "2", link: "/bin/sh" }, more]));
  assert.match((await installOpenCode(HERE, linked) as { message: string }).message, /link/);
  const whole = archive([{ name: "./opencode", data: OPENCODE, mode: 0o755 }, more]);
  const damaged = Buffer.from(whole);
  damaged.fill(0xff, 10, 200);
  const d = depsOf("early-damaged", damaged, sha(whole));
  assert.deepEqual(await installOpenCode(HERE, d), { ok: false, message: "The download didn't match its checksum." });
  for (const each of [linked, d]) assert.deepEqual([readdirSync(each.downloads), existsSync(copyPath(each.home))], [[], false]);
});

test("an archive whose reading fails midway: the reader stops at its next step, nothing written once it has settled", async () => {
  const to = join(root, "stopped");
  mkdirSync(to);
  const body = tar(Array.from({ length: 300 }, (_, i) => ({ name: `f${i}`, data: "x" })));
  const r = new TarReader(to);
  const source = new Readable({ read() {} });
  source.push(body);
  setImmediate(() => source.destroy(new Error("read failed")));
  await assert.rejects(pipeline(source, r), /read failed/);
  await r.settled();
  await r.closeOpen();
  const n = readdirSync(to).length;
  await new Promise((done) => setTimeout(done, 200));
  assert.equal(readdirSync(to).length, n, "nothing written after");
  assert.ok(n < 300, `stopped before the archive's end (${n} of 300)`);
});

test("the real download: https from github.com, redirects only to GitHub's own hosts, 5 at most; a size cap; time limits; a file made new", async () => {
  assert.deepEqual([...REDIRECT_HOSTS], ["github.com", "objects.githubusercontent.com", "release-assets.githubusercontent.com"]);
  const START = "https://github.com/anomalyco/opencode/releases/download/v2.5.1/opencode-linux-x64.tar.gz";
  const asked: string[] = [];
  const answers = (map: Record<string, () => Response>) => async (url: string, init: RequestInit) => {
    asked.push(url);
    assert.equal(init.redirect, "manual");
    assert.equal(init.credentials, "omit");
    const a = map[url];
    if (!a) assert.fail(`never asked: ${url}`);
    return a();
  };
  const to = (n: string) => join(root, `download-${n}`);
  const redirect = (location: string) => () => new Response(null, { status: 302, headers: { location } });
  const ok = (body: string) => () => new Response(body, { status: 200 });
  // a redirect to GitHub's release host
  await downloadWith(answers({ [START]: redirect("https://release-assets.githubusercontent.com/x?sig=1"), "https://release-assets.githubusercontent.com/x?sig=1": ok("ARCHIVE") }))(START, to("1"));
  assert.equal(readFileSync(to("1"), "utf8"), "ARCHIVE");
  assert.equal(statSync(to("1")).mode & 0o777, 0o600);
  // one elsewhere, or over http: never asked
  await assert.rejects(downloadWith(answers({ [START]: redirect("https://example.org/x") }))(START, to("2")), /example\.org, which Talpy Den doesn't download from/);
  await assert.rejects(downloadWith(answers({ [START]: redirect("http://objects.githubusercontent.com/x") }))(START, to("3")), /doesn't download from/);
  assert.ok(!asked.some((u) => u.includes("example.org") || u.startsWith("http:")));
  await assert.rejects(downloadWith(answers({}))("http://github.com/x", to("4")), /doesn't download from/);
  // too many redirects; another status; too big (said, or as it comes)
  const loop: Record<string, () => Response> = {};
  for (let i = 0; i < 7; i++) loop[i ? `https://objects.githubusercontent.com/${i}` : START] = redirect(`https://objects.githubusercontent.com/${i + 1}`);
  await assert.rejects(downloadWith(answers(loop))(START, to("5")), /^DownloadError: The server redirected it too many times\.$/);
  await assert.rejects(downloadWith(answers({ [START]: () => new Response("no", { status: 404 }) }))(START, to("6")), /^DownloadError: The server answered 404\.$/);
  const limits = { max: 10, totalMs: 5000, stallMs: 5000 };
  await assert.rejects(downloadWith(answers({ [START]: () => new Response("x", { status: 200, headers: { "content-length": "11" } }) }), limits)(START, to("7")),
    /^DownloadError: The download is larger than expected\.$/);
  await assert.rejects(downloadWith(answers({ [START]: ok("x".repeat(11)) }), limits)(START, to("8")), /^DownloadError: The download is larger than expected\.$/);
  // a file that's there already: not written through
  writeFileSync(to("9"), "theirs");
  await assert.rejects(downloadWith(answers({ [START]: ok("ARCHIVE") }))(START, to("9")), /EEXIST/);
  assert.equal(readFileSync(to("9"), "utf8"), "theirs");
  // a server that stops sending
  const stalled = async (_u: string, init: RequestInit) => new Response(new ReadableStream({
    start(c) {
      c.enqueue(new TextEncoder().encode("x"));
      init.signal!.addEventListener("abort", () => c.error(new Error("aborted")));
    },
  }), { status: 200 });
  await assert.rejects(downloadWith(stalled, { max: 100, totalMs: 5000, stallMs: 200 })(START, to("10")), /^DownloadError: The download stopped\.$/);
  await assert.rejects(downloadWith(stalled, { max: 100, totalMs: 200, stallMs: 5000 })(START, to("11")), /^DownloadError: The download took too long\.$/);
});

test("a download that failed is said in a sentence of its own after OpenCode's", async () => {
  const d = depsOf("failed", archive());
  d.download = downloadWith(async () => new Response("no", { status: 404 }));
  assert.deepEqual(await installOpenCode(HERE, d), { ok: false, message: "OpenCode couldn't be downloaded. The server answered 404." });
  d.download = async () => {
    throw new Error("getaddrinfo ENOTFOUND github.com");
  };
  assert.deepEqual(await installOpenCode(HERE, d), { ok: false, message: "OpenCode couldn't be downloaded: getaddrinfo ENOTFOUND github.com" });
});

test("on a host: its platform asked there, the archive checked here and unpacked there through remote.py --agent-install; found there then as Talpy Den's copy", async () => {
  const s = fakeSsh(join(root, "lab"), ""); // (its input's end the command's there, as ssh's is)
  const helpers = new Backend(CODE, () => "python3", s.env);
  const served = archive();
  const d: InstallDeps = {
    env: { ...s.env, XDG_CACHE_HOME: join(root, "lab", "cache") },
    backendJson: (argv, ms) => helpers.helperJson(argv, ms),
    stateDir: join(root, "lab", "state"),
    download: async (_url, to) => writeFileSync(to, served, { flag: "wx", mode: 0o600 }),
    log: () => undefined,
    // (the stand-in host is this machine: its own platform's entry patched)
    binary: Object.fromEntries(["linux-x86_64", "linux-aarch64", "linux-x86_64-musl", "linux-aarch64-musl"].map((p) => [p, { archive: "https://github.com/x", cmd: "./opencode", sha256: sha(served) }])),
  };
  const lab = machineOf("lab");
  const r = await installOpenCode(lab, d);
  const there = join(s.home, ".local", "share", "talpy-den", "agents", "opencode", OPENCODE_VERSION, "opencode");
  assert.deepEqual(r, { ok: true, path: there });
  assert.equal(readFileSync(there, "utf8"), OPENCODE);
  assert.equal(statSync(there).mode & 0o777, 0o700);
  assert.deepEqual(s.calls().length, 2, "its platform, then the archive");
  const found = await findAgents(lab, [registryAgent("opencode")!], d);
  assert.deepEqual(found, [{ agentId: COPY_ID, bin: "talpy-den:opencode", path: there }]);
  // (an archive with a link: refused here, never sent there)
  const linked = gzipSync(tar([{ name: "opencode", type: "2", link: "/bin/sh" }]));
  const e = { ...d, download: async (_u: string, to: string) => writeFileSync(to, linked, { flag: "wx" }),
    binary: Object.fromEntries(Object.keys(d.binary!).map((p) => [p, { ...d.binary![p], sha256: sha(linked) }])) };
  const calls = s.calls().length;
  const refused = await installOpenCode(lab, e);
  assert.equal(refused.ok, false);
  assert.match(refused.ok ? "" : refused.message, /link/);
  assert.equal(s.calls().length, calls + 1, "its platform alone");
  // (a line there that doesn't end past its time, SIGTERM or not: made to, the install not installed)
  const stuck = [process.execPath, "-e", "process.on('SIGTERM', () => undefined); setInterval(() => undefined, 1000)"];
  const late = await installOpenCode(lab, { ...d, installMs: 100, killAfterMs: 100,
    backendJson: async (argv, ms) => (argv[1] === "--agent-install" ? { argv: stuck } : helpers.helperJson(argv, ms)) });
  assert.deepEqual(late, { ok: false, message: "OpenCode couldn't be installed on lab." });
});
