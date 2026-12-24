// Opening and copying a file a chat made (madeFile.ts): what's checked is what was opened and copied, whatever has its
// name by then; a pipe is never waited for

import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { test } from "node:test";
import { openMadeFile } from "../src/madeFile";

const PICTURE = /\.(png|svg)$/i, VIDEO = /\.(mp4|webm)$/i;

test("a made file is opened once and checked: its copy is of that file, whatever has its name since", async (t) => {
  const at = fs.mkdtempSync(path.join(os.tmpdir(), "talpy-den-made-"));
  t.after(() => fs.rmSync(at, { recursive: true, force: true }));
  const [shot, key, link, pipe, folder, to] = ["shot.png", "secret.key", "link.png", "pipe.png", "folder.png", "copy.png"].map((n) => path.join(at, n));
  fs.writeFileSync(shot, "a picture", { mode: 0o600 });
  fs.writeFileSync(key, "SECRET");
  fs.symlinkSync(key, link);
  fs.mkdirSync(folder);
  execFileSync("mkfifo", [pipe]);
  const why = async (file: string) => openMadeFile(file, [PICTURE, VIDEO]);
  assert.equal(await why(link), "it leads to a file of another kind");
  assert.equal(await why(pipe), "it isn't a plain file");
  assert.equal(await why(folder), "it isn't a plain file");
  assert.equal(await why(path.join(at, "gone.png")), "it isn't there anymore");
  assert.equal(await why(key), "it isn't a picture, a plan, a page, a PDF or a video");
  const made = await openMadeFile(shot, [PICTURE]);
  assert.ok(typeof made !== "string");
  // (another file takes its name while the save dialog is up)
  fs.unlinkSync(shot);
  fs.symlinkSync(key, shot);
  await made.copyTo(to);
  assert.deepEqual([fs.readFileSync(to, "utf8"), fs.statSync(to).mode & 0o777], ["a picture", 0o600]);
  // saved over itself, by its name or another of its own: it stays as it is
  const again = await openMadeFile(to, [PICTURE]);
  assert.ok(typeof again !== "string");
  fs.linkSync(to, path.join(at, "second.png"));
  await again.copyTo(path.join(at, "second.png"));
  assert.equal(fs.readFileSync(to, "utf8"), "a picture");
  // (over a longer one: nothing of that is left)
  fs.writeFileSync(path.join(at, "old.png"), "x".repeat(100));
  await again.copyTo(path.join(at, "old.png"));
  assert.equal(fs.readFileSync(path.join(at, "old.png"), "utf8"), "a picture");
  // (a link of that name, put there for you to save through: what it leads to stays)
  fs.symlinkSync(key, path.join(at, "leads.png"));
  await assert.rejects(again.copyTo(path.join(at, "leads.png")), { code: "ELOOP" });
  assert.notEqual(fs.readFileSync(key, "utf8"), "a picture");
  // (over a pipe somebody reads, which can't be emptied: it isn't written, and stays)
  const reads = fs.openSync(pipe, fs.constants.O_RDONLY | fs.constants.O_NONBLOCK);
  await assert.rejects(again.copyTo(pipe));
  fs.closeSync(reads);
  assert.ok(fs.lstatSync(pipe).isFIFO());
  await Promise.all([made.close(), again.close()]);
});

test("a made file goes by its own name as it was opened, whatever takes its name right then", async (t) => {
  const at = fs.mkdtempSync(path.join(os.tmpdir(), "talpy-den-made-"));
  t.after(() => fs.rmSync(at, { recursive: true, force: true }));
  const [link, key, other] = ["shot.png", "secret.key", "other.png"].map((n) => path.join(at, n));
  fs.writeFileSync(key, "SECRET");
  // (a link to a key as it's opened, a picture once it's looked at; with the system telling an opened file's name, and
  // without; there too with the link back once its own name was looked up)
  const { open, readlink, realpath } = fs.promises;
  t.mock.method(fs.promises, "open", async (...a: Parameters<typeof open>) => {
    const handle = await open(...a);
    fs.writeFileSync(other, "a picture");
    fs.renameSync(other, link);
    return handle;
  });
  const leads = () => (fs.rmSync(link, { force: true }), fs.symlinkSync(key, link));
  for (const how of ["said", "unsaid", "back"]) {
    if (how === "unsaid") t.mock.method(fs.promises, "readlink", async (file: string) => (file.startsWith("/proc/") ? Promise.reject(new Error("no such file")) : readlink(file)));
    if (how === "back") t.mock.method(fs.promises, "realpath", async (file: string) => realpath(file).finally(leads));
    leads();
    assert.equal(await openMadeFile(link, [PICTURE]), "it leads to a file of another kind");
  }
});

test("a video is one by how it begins, never a list of addresses", async (t) => {
  const at = fs.mkdtempSync(path.join(os.tmpdir(), "talpy-den-made-"));
  t.after(() => fs.rmSync(at, { recursive: true, force: true }));
  const film = path.join(at, "film.mp4");
  for (const [begins, is] of [["\0\0\0\x20ftypisom", true], ["\0\0\0\x08moov", true], ["\x1aE\xdf\xa3more", true],
                              ["#EXTM3U\nhttps://example.com/a.ts", false], ["", false], ["short", false]] as const) {
    fs.writeFileSync(film, begins, "latin1");
    const made = await openMadeFile(film, [VIDEO]);
    assert.ok(typeof made !== "string");
    assert.equal(await made.isVideo(), is, begins);
    await made.close();
  }
});
