// What a chat made, in Talpy Chat (pane.py made.py, webview/components/MadeLine.tsx): the folded
// line's words, what unfolding asks for, and the extension asking pane.py only for a file or a
// Read the conversation shows as made, a picture coming back as a data: URL.

import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { mock, test } from "node:test";
import * as vscode from "vscode";
import { host } from "./useHost";
import { ChatPanes } from "../../core/src/chatPanes";
import { ChatSurfaces } from "../src/chatPane";
import { VsCodeEditor } from "../src/vscodeEditor";
import { demoState } from "../../core/src/shared/demo";
import { findParts, madeAsk, madeLine, madeOf, madeSize, newBelow, showsOn, type PaneItem } from "../../core/src/shared/pane";
import { foldKey, rowView, type RowPage } from "../webview/chat/ItemRow";
import { madeNamed, saidPath, withNamed } from "../webview/chat/namedFiles";
import { madeTip, madeWhere, opensAtOnce, pictureCant } from "../webview/components/MadeLine";
import { recorded } from "./vscode-stub";

const NOW = 1_800_000_000_000;

const made = (key: string, m: Partial<NonNullable<PaneItem["made"]>> & { path: string }, text?: string): PaneItem => ({
  kind: "made", key, of: key.split("/made/")[0], at: NOW, text: text ?? m.path.split("/").pop(),
  made: { type: "picture", name: m.path.split("/").pop()!, size: null, ...m },
});

test("a made file's folded line: its name and size, or that it isn't there anymore", () => {
  assert.deepEqual([0, 512, 1023, 1024, 1600, 2047, 300 * 1024, 1024 * 1024 - 1, 1024 * 1024, 5.25 * 1024 * 1024].map(madeSize),
                   ["0 B", "512 B", "1023 B", "1 KB", "2 KB", "2 KB", "300 KB", "1024 KB", "1.0 MB", "5.3 MB"]);
  assert.equal(madeSize(null), "");
  assert.equal(madeLine(made("t1/made/0", { path: "/a/icon.svg", size: 2048 })), "icon.svg · 2 KB");
  assert.equal(madeLine(made("t1/made/0", { path: "/p/plans/x.md", type: "plan", size: 3000 }, "Plan: Ship it")), "Plan: Ship it · 3 KB");
  assert.equal(madeLine(made("t1/made/0", { path: "/a/page.html", type: "page" })), "page.html");
  assert.equal(madeLine(made("t1/made/0", { path: "/tmp/shot.png", size: 90, gone: true })), "shot.png · not there anymore");
});

test("unfolding asks for the file as it is now, or what Claude saw; nothing for a file gone", () => {
  assert.deepEqual(madeAsk(made("a", { path: "/a/icon.svg" }).made!), { path: "/a/icon.svg" });
  assert.deepEqual(madeAsk(made("a", { path: "/tmp/shot.png", step: "toolu_1" }).made!), { path: "/tmp/shot.png", step: "toolu_1" });
  assert.equal(madeAsk(made("a", { path: "/a/icon.svg", gone: true }).made!), null);
  assert.deepEqual(madeAsk(made("a", { path: "/a/paper.pdf", type: "file" }).made!), { path: "/a/paper.pdf" });
  const items: PaneItem[] = [{ kind: "tool", key: "r1", at: NOW, name: "Read" }, made("r1/made/0", { path: "/tmp/shot.png", step: "r1" }),
                             { kind: "claude", key: "c1", at: NOW, text: "see /a/b.png" }, made("c1/made/0", { path: "/a/b.png" })];
  const of = madeOf(items);
  assert.deepEqual([[...of.paths], [...of.steps]], [["/tmp/shot.png", "/a/b.png"], ["r1"]]);
  assert.deepEqual([...madeOf(undefined).paths], []);
});

test("what's unfolded is that file's line: one sent again under the same key with another file is folded", () => {
  const page = { allOpen: false, whole: () => true, answering: new Set<string>(), now: 0, host: "" } as unknown as RowPage;
  const shows = (it: PaneItem, open: Record<string, boolean>) => rowView(it, undefined, true, { ...page, open }).open;
  const plain = made("tool/t1/made/0", { path: "/w/plain.pdf" });
  const open = { [foldKey(plain)]: true };
  assert.equal(shows(plain, open), true);
  assert.equal(shows(made("tool/t1/made/0", { path: "/w/plain.pdf", step: "t1", size: 9 }), open), true, "the same file, read since");
  assert.equal(shows(made("tool/t1/made/0", { path: "/home/me/passport.pdf" }), open), false);
  assert.equal(shows(made("tool/t1/made/1", { path: "/w/plain.pdf" }), open), true, "a file handed over late took its number");
  assert.equal(shows(made("tool/t2/made/0", { path: "/w/plain.pdf" }), open), false, "another step's line of it");
  assert.equal(shows(made("tool/t1/made/0", { path: "/w/plain.pdf" }), { "tool/t1/made/0": true }), false, "nor a step unfolded whose id says a line's key");
});

test("a path in a reply shows its file: the reply's own line first, else the nearest above, else below; never another whose path ends so", () => {
  const plan = (key: string, path: string, ...short: string[]) => made(key, { path, type: "plan", ...(short.length ? { short } : {}) });
  const items: PaneItem[] = [
    { kind: "tool", key: "w1", at: NOW, name: "Write" }, plan("w1/made/0", "/w/app/docs/a.md", "docs/a.md"),
    { kind: "tool", key: "w2", at: NOW, name: "Write" }, plan("w2/made/0", "/w/other/docs/a.md"),
    { kind: "claude", key: "c1", at: NOW, text: "…" },
    plan("c1/made/0", "/home/alice/app/notes.md", "notes.md", "~/app/notes.md"), plan("c1/made/1", "/home/alice/notes.md", "~/notes.md"),
    { kind: "you", key: "u1", at: NOW, text: "`/w/app/docs/a.md`" },
    { kind: "claude", key: "c2", at: NOW, text: "…" }, plan("c2/made/0", "/home/alice/notes.md", "~/notes.md"),
    { kind: "claude", key: "c3", at: NOW, text: "…" }, plan("c3/made/0", "/srv/later.md")];
  const at = (word: string, key = "c1") => madeNamed(items, key, word)?.key;
  assert.equal(at("~/notes.md"), "c1/made/1"); // (not the project's, whose path ends so too)
  assert.equal(at("/home/alice/notes.md"), "c1/made/1");
  assert.equal(at("notes.md"), "c1/made/0");
  assert.equal(at("./notes.md"), "c1/made/0");
  assert.equal(at("~/notes.md", "c2"), "c2/made/0");
  assert.equal(at("~/app/notes.md", "c2"), "c1/made/0");
  assert.equal(at("/w/app/docs/a.md"), "w1/made/0");
  assert.equal(at("docs/a.md"), "w1/made/0"); // (the chat's folder's, not the nearest that ends so)
  assert.equal(at("/srv/later.md"), "c3/made/0");
  for (const line of [":12", ":12:3", ":12-20"]) assert.equal(at(`/w/other/docs/a.md${line}`), "w2/made/0", line);
  // (a file that has no line, part of a name, a command, a word; a message of yours shows none)
  for (const word of ["/docs/a.md", "/notes.md", "a.md", "~/docs/a.md", "/etc/passwd", "tes.md", "cat docs/a.md", "design", "", ":12", "https://example.com/docs/a.md"])
    assert.equal(at(word), undefined, word);
  assert.equal(at("/w/app/docs/a.md", "u1"), undefined);
});

test("a file a reply only names has a line once its name is clicked, under that reply, and none again as it's folded", () => {
  const plan = (key: string, path: string, ...short: string[]) => made(key, { path, type: "plan", short });
  const items: PaneItem[] = [
    { kind: "claude", key: "c1", at: NOW, text: "…", names: [{ path: "/w/app/test.md", size: 5, short: ["test.md", "~/app/test.md"] }, { path: "/w/b.md", size: null, short: ["../b.md"] }] },
    plan("c1/made/1", "/w/app/new.md", "new.md"),
    { kind: "tool", key: "t1", at: NOW, name: "Bash" },
    { kind: "claude", key: "c2", at: NOW, text: "…", names: [{ path: "/w/app/test.md", size: 5, short: ["test.md"] }] }];
  const plan2 = (key: string): PaneItem => ({ kind: "made", key, of: "c2", at: NOW, text: "test.md", made: { path: "/w/app/test.md", type: "plan", name: "test.md", size: 5, short: ["test.md"] } });
  const at = (word: string, key: string) => madeNamed(items, key, word)?.key;
  const shown = (...open: [string, string][]) => withNamed(items, Object.fromEntries(open.map(([of, path]) => [`${of}\0${path}`, true]))).map((it) => it.key);
  assert.deepEqual([at("test.md", "c1"), at("test.md", "c2"), at("docs/../test.md:3", "c2"), at("./../b.md", "c1"), at("new.md", "c2")],
                   ["c1/name//w/app/test.md", "c2/name//w/app/test.md", "c2/name//w/app/test.md", "c1/name//w/b.md", "c1/made/1"]);
  assert.equal(at("../b.md", "c2"), undefined); // (another reply's: no line of the conversation)
  assert.equal(withNamed(items, { "c1\0/w/app/new.md": true, c2: true }), items); // (nothing of theirs open: the same list)
  assert.deepEqual(shown(["c1", "/w/app/test.md"]), ["c1", "c1/made/1", "c1/name//w/app/test.md", "t1", "c2"]);
  assert.deepEqual(shown(["c1", "/w/b.md"], ["c2", "/w/app/test.md"]), ["c1", "c1/made/1", "c1/name//w/b.md", "t1", "c2", "c2/name//w/app/test.md"]);
  const all = withNamed(items, { "c2\0/w/app/test.md": true });
  assert.equal(madeNamed(all, "c2", "test.md"), all.at(-1)); // (the line shown, the same object at each look: its row isn't drawn again)
  assert.deepEqual([all.at(-1), foldKey(all.at(-1)!)], [plan2("c2/name//w/app/test.md"), "c2\0/w/app/test.md"]);
  // (nothing that counts, finds or lists what a chat made has them; a page may ask for them)
  assert.deepEqual([items.filter((it) => it.kind === "made").length, [...madeOf(items).paths].sort()], [1, ["/w/app/new.md", "/w/app/test.md", "/w/b.md"]]);
  // (a path is worked out as made.py does)
  assert.deepEqual(["/w//a/./b/../c.md", "a/../../b.md", "../../b.md", "~/../b.md", "/../b.md", "x.md:12", "https://x.com/a.md", "a b.md", "x"].map(saidPath),
                   ["/w/a/c.md", "../b.md", "../../b.md", "~/../b.md", "/b.md", "x.md", "https:/x.com/a.md", "a b.md", ""]);
});

test("where a made file is and why it can't come here name the chat's machine: a container as one, never its id", () => {
  assert.equal(madeWhere("lab", "/w/report.html"), "On lab: /w/report.html");
  assert.equal(madeWhere("docker:web", "/w/report.html"), "In web: /w/report.html");
  assert.equal(madeWhere("docker:web@lab", "/w/report.html"), "In web on lab: /w/report.html");
  const m = made("a", { path: "/w/a.png" }).made!;
  const big = { type: "made" as const, id: 1, ok: false, big: true, message: "It's too big to show here (a file of 41 MB)" };
  assert.equal(pictureCant(m, "", big), "");
  assert.equal(pictureCant(m, "docker:web@lab", big), "It's too big to bring here from web on lab");
});

test("a PDF of this computer opens at a click, on its line or its path, and they say so; any other unfolds; unseen characters are written out", () => {
  const pdf = made("a", { path: "/w/paper.pdf", type: "file" }).made!, gone = { ...pdf, gone: true };
  assert.deepEqual([opensAtOnce(pdf, ""), madeTip(pdf, "")], [true, "/w/paper.pdf\nClick to open it in your PDF viewer"]);
  assert.deepEqual([opensAtOnce(pdf, "lab"), madeTip(pdf, "lab"), madeTip(pdf, "lab", true)], [false, "/w/paper.pdf\nClick to see it", "/w/paper.pdf\nFold it"]);
  assert.deepEqual([opensAtOnce(gone, ""), madeTip(gone, "")], [false, "/w/paper.pdf\nIt isn't there anymore"]);
  for (const m of [made("a", { path: "/w/a.md", type: "plan" }), made("a", { path: "/w/a.mp4", type: "file", video: true }), made("a", { path: "/w/a.html", type: "page" })])
    assert.deepEqual([opensAtOnce(m.made!, ""), madeTip(m.made!, "").split("\n")[1]], [false, "Click to see it"]);
  // (a picture an agent sent as its bytes is nowhere: its line has only the core's id of it)
  const sent = { ...made("a", { path: "", step: "acp-9" }).made!, name: "picture-1.png" };
  assert.deepEqual([madeTip(sent, "lab"), madeAsk(sent), pictureCant(sent, "lab", null)], ["Click to see it", { path: "", step: "acp-9" }, ""]);
  assert.equal(madeTip({ ...pdf, path: "/w/a\u202efdp.exe\n.pdf" }, "").split("\n")[0], "/w/a\\u202efdp.exe\\n.pdf");
  assert.equal(madeWhere("lab", "/w/\u202ea.pdf"), "On lab: /w/\\u202ea.pdf");
});

test("a made file shows on both tabs, is found by its name, and counts as new below", () => {
  const it = made("w1/made/0", { path: "/a/icon.svg" }, "icon.svg");
  assert.equal(showsOn(it, false), true);
  assert.equal(showsOn(it, true), true);
  assert.deepEqual(findParts(it, false), ["icon.svg", ""]);
  assert.equal(newBelow(new Set(["x"]), [{ kind: "note", key: "x", at: NOW, text: "" }, it], false), 1);
});

test("the tab gets a made file only if the conversation shows it: a picture as a data: URL, a plan's text, else why not", async (t) => {
  const at = fs.mkdtempSync(path.join(os.tmpdir(), "talpy-den-made-"));
  const icon = path.join(at, "icon.svg"), plan = path.join(at, "x.md"), old = path.join(at, "old.md"); // (here: only a file that is there opens)
  for (const file of [icon, plan]) fs.writeFileSync(file, "x");
  const asked: string[][] = [];
  const answers: Record<string, Record<string, unknown>> = {
    [icon]: { ok: true, type: "picture", mime: "image/svg+xml", data: "PHN2Zy8+", size: 6 },
    "/tmp/shot.png": { ok: true, type: "picture", mime: "image/png", data: "iVBORw0K", size: 6, seen: true },
    [plan]: { ok: true, type: "plan", text: "# Ship it", cut: false, size: 9 },
    [old]: { ok: true, type: "plan", text: "# Old", cut: false, size: 5 },
    "/a/evil.png": { ok: true, type: "picture", mime: "text/html", data: "PGI+", size: 3 },
    "/a/gone.png": { ok: false, gone: true, message: "It isn't there anymore" },
  };
  const items: PaneItem[] = [made("w1/made/0", { path: icon }), made("r1/made/0", { path: "/tmp/shot.png", step: "r1" }),
                             made("p1/made/0", { path: plan, type: "plan" }, "Plan: Ship it"),
                             made("w2/made/0", { path: "/a/evil.png" }), made("w3/made/0", { path: "/a/gone.png" }),
                             { kind: "claude", key: "c1", at: NOW, text: "`old.md`", names: [{ path: old, size: 5 }] }];
  const backend = {
    pane: async (args: string[]) => {
      if (args[0] === "--conversation") return args.includes("--wait") ? { ok: true, unchanged: true } : { ok: true, items, more: false, stamp: "s1" };
      asked.push(args);
      return answers[args[args.indexOf("--path") + 1]] ?? { ok: false, message: "?" };
    },
  };
  const dash = { opened() {}, state: () => demoState(NOW), refresh: async () => undefined, pollHost: async () => undefined, onState: () => ({ dispose() {} }),
                 onLive: () => ({ dispose() {} }), onUsageCameIn: () => ({ dispose() {} }), liveHook: false };
  const noWindow = { emptyChat: { folders: [] }, onDidChangeEmptyChat: () => ({ dispose() {} }) }; // (Talpy Chat's empty view: not shown here)
  const p = new ChatPanes(host, backend as never, dash as never, new ChatSurfaces(vscode.Uri.file("/ext") as never, host, noWindow), {} as never,
                          { find: async () => undefined } as never, new VsCodeEditor(host));
  const tick = () => new Promise((r) => setTimeout(r, 10));
  p.open({ chatId: "c-made", sessionId: "c-made", profileDir: ".claude", name: "x" } as never);
  const panel = recorded.panels.at(-1)!;
  t.after(() => panel.dispose()); // (also when a check fails: its reads would keep the file's process running)
  panel.show(true);
  panel.receive({ type: "ready" });
  await tick();
  const ask = async (m: Record<string, unknown>) => {
    panel.receive({ type: "made", ...m });
    await tick();
    return panel.sent.filter((x) => (x as { type: string }).type === "made").at(-1);
  };
  assert.deepEqual(await ask({ id: 1, path: icon }), { type: "made", id: 1, ok: true, src: "data:image/svg+xml;base64,PHN2Zy8+" });
  assert.deepEqual(await ask({ id: 2, path: "/tmp/shot.png", step: "r1" }), { type: "made", id: 2, ok: true, src: "data:image/png;base64,iVBORw0K" });
  assert.deepEqual(await ask({ id: 3, path: plan }), { type: "made", id: 3, ok: true, text: "# Ship it", cut: false });
  assert.deepEqual(await ask({ id: 4, path: "/a/evil.png" }), { type: "made", id: 4, ok: true });   // (only a picture's type makes a data: URL)
  assert.deepEqual(await ask({ id: 5, path: "/a/gone.png" }), { type: "made", id: 5, ok: false, message: "It isn't there anymore", gone: true });
  assert.deepEqual(await ask({ id: 8, path: old }), { type: "made", id: 8, ok: true, text: "# Old", cut: false });   // (a reply only names it)
  const before = asked.length;
  assert.deepEqual(await ask({ id: 6, path: "/home/me/.ssh/id_ed25519" }), { type: "made", id: 6, ok: false, message: "Not a file this chat made" });
  assert.deepEqual(await ask({ id: 7, path: "/tmp/shot.png", step: "toolu_other" }), { type: "made", id: 7, ok: false, message: "Not a file this chat made" });
  assert.equal(asked.length, before);   // (pane.py never asked for those)
  assert.deepEqual(asked[1].slice(0, 6), ["--made", "c-made", "--path", "/tmp/shot.png", "--step", "r1"]);
  // Open: this computer's, only what the conversation shows
  const opened: string[] = [];
  const cmd = mock.method(vscode.commands, "executeCommand", async (id: string, uri?: { fsPath?: string }) => void opened.push(`${id} ${uri?.fsPath}`));
  const ext = mock.method(vscode.env, "openExternal", async (uri: { fsPath?: string }) => (opened.push(`external ${uri.fsPath}`), true));
  try {
    panel.receive({ type: "openMade", path: icon });
    panel.receive({ type: "openMade", path: plan });
    panel.receive({ type: "openMade", path: "/etc/passwd" });
    for (let i = 0; i < 200 && opened.length < 2; i++) await tick();
  } finally {
    cmd.mock.restore();
    ext.mock.restore();
    fs.rmSync(at, { recursive: true, force: true });
  }
  assert.deepEqual(opened.sort(), [`vscode.open ${icon}`, `vscode.open ${plan}`].sort()); // (looked at side by side: either may open first)
});
