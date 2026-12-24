// Opening and copying a file a chat made (madeFile.ts): what's checked is what was opened and copied, whatever has its
// name by then; a pipe is never waited for

import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { test } from "node:test";
import { openMadeFile } from "../src/madeFile";
import type { SavePlace } from "../src/savedFile";

const PICTURE = /\.(png|svg)$/i, VIDEO = /\.(mp4|webm)$/i;
const NONE: SavePlace = { home: "/nobody", started: async () => null };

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
  await made.copyTo(to, NONE);
  assert.deepEqual([fs.readFileSync(to, "utf8"), fs.statSync(to).mode & 0o777], ["a picture", 0o600]);
  // saved over itself, by its name or another of its own: it stays as it is
  const again = await openMadeFile(to, [PICTURE]);
  assert.ok(typeof again !== "string");
  fs.linkSync(to, path.join(at, "second.png"));
  await again.copyTo(path.join(at, "second.png"), NONE);
  assert.equal(fs.readFileSync(to, "utf8"), "a picture");
  // (over a longer one: nothing of that is left)
  fs.writeFileSync(path.join(at, "old.png"), "x".repeat(100));
  fs.chmodSync(path.join(at, "old.png"), 0o640);
  fs.linkSync(path.join(at, "old.png"), path.join(at, "photo.png"));
  await again.copyTo(path.join(at, "old.png"), NONE);
  assert.deepEqual([fs.readFileSync(path.join(at, "old.png"), "utf8"), fs.statSync(path.join(at, "old.png")).mode & 0o777], ["a picture", 0o640]);
  // (its other name, a file of yours an agent gave it: that keeps what it has)
  assert.equal(fs.readFileSync(path.join(at, "photo.png"), "utf8"), "x".repeat(100));
  // (a link of that name, put there for you to save through: what it leads to stays)
  fs.symlinkSync(key, path.join(at, "leads.png"));
  await assert.rejects(again.copyTo(path.join(at, "leads.png"), NONE), { message: `${at}/leads.png is a link to ${key}. Choose another name.` });
  assert.notEqual(fs.readFileSync(key, "utf8"), "a picture");
  // (over a pipe somebody reads, which can't be emptied: it isn't written, and stays)
  const reads = fs.openSync(pipe, fs.constants.O_RDONLY | fs.constants.O_NONBLOCK);
  await assert.rejects(again.copyTo(pipe, NONE));
  fs.closeSync(reads);
  assert.ok(fs.lstatSync(pipe).isFIFO());
  assert.deepEqual(fs.readdirSync(at).filter((n) => n.startsWith(".")), []); // (no half-written file stays)
  await Promise.all([made.close(), again.close()]);
});

test("a file is saved through a link only in your home folder or above it, unless that's the chat's own", async (t) => {
  const at = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "talpy-den-made-")));
  t.after(() => fs.rmSync(at, { recursive: true, force: true }));
  const home = path.join(at, "home"), app = path.join(home, "repos/app"), disk = path.join(at, "disk"), shot = path.join(app, "shot.png");
  for (const d of [app, path.join(disk, "Pictures"), path.join(disk, "work/web"), path.join(home, "docs")]) fs.mkdirSync(d, { recursive: true });
  fs.writeFileSync(shot, "a picture");
  fs.symlinkSync(path.join(disk, "Pictures"), path.join(home, "Pictures"));
  fs.symlinkSync("../../docs", path.join(app, "out"));
  fs.symlinkSync(path.join(disk, "work"), path.join(disk, "Pictures/work"));
  const made = await openMadeFile(shot, [PICTURE]);
  assert.ok(typeof made !== "string");
  const save = (to: string, started: string | null) =>
    made.copyTo(path.join(to, "a.png"), { home, started: async () => started }).then(() => (fs.rmSync(path.join(to, "a.png")), "saved"), (e: Error) => e.message);
  assert.equal(await save(path.join(home, "Pictures"), app), "saved");
  assert.equal(await save(path.join(home, "Pictures"), path.join(disk, "work/web")), "saved"); // (a chat on another disk)
  assert.equal(await save(path.join(home, "Pictures"), null), "saved"); // (an SSH host's)
  const pictures = `~/Pictures is a link to ${disk}/Pictures. Choose the folder it leads to instead.`;
  assert.equal(await save(path.join(home, "Pictures"), home), pictures); // (a chat that works in the home folder)
  assert.equal(await save(path.join(home, "Pictures"), ""), pictures); // (its folder not known)
  for (const started of [app, null, path.join(disk, "work/web")])
    assert.equal(await save(path.join(app, "out"), started), "~/repos/app/out is a link to ~/docs. Choose the folder it leads to instead.");
  assert.equal(await save(path.join(disk, "Pictures/work/web"), path.join(disk, "work/web")), `${disk}/Pictures/work is a link to ${disk}/work. Choose the folder it leads to instead.`);
  // (nor one between your home folder and the chat's: an agent may have been given that one too)
  fs.symlinkSync(path.join(disk, "Pictures"), path.join(home, "repos/pics"));
  for (const started of [app, null]) assert.equal(await save(path.join(home, "repos/pics"), started), `~/repos/pics is a link to ${disk}/Pictures. Choose the folder it leads to instead.`);
  fs.symlinkSync(home, path.join(at, "users")); // (your home folder by a link to it, as /home may be one)
  assert.equal(await save(path.join(at, "users/Pictures"), app), "saved");
  // (the folder itself, swapped for a link once it was looked at)
  const plain = path.join(app, "plain");
  fs.mkdirSync(plain);
  const { open } = fs.promises;
  t.mock.method(fs.promises, "open", async (...a: Parameters<typeof open>) => {
    if (a[0] === plain) {
      fs.rmdirSync(plain);
      fs.symlinkSync(path.join(home, "docs"), plain);
    }
    return open(...a);
  }, { times: 1 });
  assert.notEqual(await save(plain, app), "saved");
  assert.deepEqual(fs.readdirSync(path.join(home, "docs")), []);
  await made.close();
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
