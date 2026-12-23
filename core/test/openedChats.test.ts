// When you last had each chat in front of you, and which are open now (core/src/openedChats.ts): what every window and
// the cleanup of old chats read. The cleanup's side is talpy_den.py's (opened_on), asked here as it is.

import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { after, test } from "node:test";
import { OpenChats, openChatsIn, OpenedChats } from "../src/openedChats";
import { startOf } from "../src/processStart";
import { stateDir } from "../src/settings";
import { repoPath } from "./support/repo";

const root = fs.mkdtempSync(path.join(os.tmpdir(), "talpy-den-opened-"));
after(() => fs.rmSync(root, { recursive: true, force: true }));
const NOW = 1_800_000_000_000;

const inPython = (env: NodeJS.ProcessEnv, host = ""): Record<string, number> => JSON.parse(execFileSync("python3", ["-I", "-c",
  "import json, sys, pathlib; sys.dont_write_bytecode = True; sys.path.insert(0, sys.argv[1]); import talpy_den as td\n" +
  "print(json.dumps(td.opened_on(td.cache_dir(pathlib.Path.home()), sys.argv[2])))", repoPath("package", "contents", "code"), host],
  { env: { PATH: process.env.PATH, ...env }, encoding: "utf8" }));

test("opened.json: the newest 5000, only yours to read; one that isn't as written counts for nothing, and is left as it is", () => {
  const env = { HOME: fs.mkdtempSync(path.join(root, "a-")) };
  const file = path.join(env.HOME, ".local", "state", "talpy-den", "opened.json");
  const mine = new OpenedChats(env);
  for (let i = 0; i < 5100; i += 100) mine.note(Array.from({ length: 100 }, (_, k) => `c${i + k}`), NOW + i);
  const kept = JSON.parse(fs.readFileSync(file, "utf8")).chats as Record<string, number>;
  assert.deepEqual([Object.keys(kept).length, kept.c99, kept.c5099], [5000, undefined, NOW + 5000], "the oldest go");
  assert.equal(fs.statSync(file).mode & 0o777, 0o600);
  // (another window's come in; a mark never goes back)
  new OpenedChats(env).note(["c5099", "new"], NOW);
  assert.deepEqual([mine.all().get("c5099"), mine.all().get("new")], [NOW + 5000, undefined], "older than the ones kept: not kept");
  for (const text of ["[]", "{", '{"chats":{"a":"x","c":null}}', ""]) {
    fs.writeFileSync(file, text);
    const window = new OpenedChats(env);
    assert.equal(window.all().size, 0, text);
    if (text.startsWith("{\"")) continue;
    window.note(["b"], NOW);
    assert.deepEqual([window.all().get("b"), fs.readFileSync(file, "utf8")], [NOW, text], "this window knows its own then");
  }
});

test("the chats open in each process, and when those not open any more were last, as the cleanup reads them", async () => {
  const usual = { HOME: fs.mkdtempSync(path.join(root, "b-")) };
  for (const env of [usual, { ...usual, XDG_CACHE_HOME: path.join(usual.HOME, "cache") }, { ...usual, XDG_STATE_HOME: path.join(usual.HOME, "states") }] as NodeJS.ProcessEnv[]) {
    const folder = path.join(stateDir(env), "open-chats"), mine = path.join(folder, `${process.pid}.json`), note = openChatsIn(env);
    assert.equal(openChatsIn(env), note, "one for a folder");
    const one = {}, other = {}, before = Date.now();
    note.set(one, []);
    assert.equal(fs.existsSync(folder), false, "nothing open: no file");
    note.set(one, ["a", "lab|b"]);
    note.set(other, ["acp:pi-acp|x", "a"]);
    new OpenedChats(env).note(["c"], NOW);
    assert.deepEqual([Object.keys(inPython(env)).sort(), Object.keys(inPython(env, "lab"))], [["a", "acp:pi-acp|x", "c"], ["b"]]);
    note.set(one, []); // (that window closed; a is still open in the other)
    note.set(other, ["a"]);
    const said = JSON.parse(fs.readFileSync(mine, "utf8"));
    assert.deepEqual([said.open, Object.keys(said.was).sort(), fs.statSync(mine).mode & 0o777], [["a"], ["acp:pi-acp|x", "lab|b"], 0o600]);
    assert.ok(said.was["lab|b"] >= before && inPython(env)["acp:pi-acp|x"] === said.was["acp:pi-acp|x"]);
    note.set(other, []);
  }
});

test("a process that begins takes over what ended ones had open; a running one's, and what can't be read, stays", () => {
  const folder = path.join(root, "c", "open-chats");
  fs.mkdirSync(folder, { recursive: true });
  const live = spawn("sleep", ["60"]);
  try {
    const write = (pid: number, note: unknown) => fs.writeFileSync(path.join(folder, `${pid}.json`), typeof note === "string" ? note : JSON.stringify(note));
    write(live.pid!, { pid: live.pid, start: startOf(live.pid!), at: 5, open: ["theirs"], was: {} });
    write(4194305, { pid: 4194305, start: "1", at: 10, open: ["a"], was: { b: 7, c: 9 } });
    write(4194306, { pid: 4194306, start: "1", at: 8, open: ["b"], was: { a: 3 } });
    write(1, { pid: 1, start: "not that process's", at: 6, open: ["d"], was: {} }); // (its number is another's by now)
    write(4194307, "{");
    const note = new OpenChats(folder);
    note.set({}, ["mine"]);
    const said = JSON.parse(fs.readFileSync(path.join(folder, `${process.pid}.json`), "utf8"));
    assert.deepEqual([said.open, said.was], [["mine"], { a: 10, c: 9, b: 8, d: 6 }]);
    assert.deepEqual(fs.readdirSync(folder).sort(), [`${process.pid}.json`, `${live.pid}.json`, "4194307.json"].sort());
  } finally {
    live.kill();
  }
});
