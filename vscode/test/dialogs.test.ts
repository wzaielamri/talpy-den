// The dialogs a page draws for a host with none of its own (webview/components/DialogLayer.tsx), through its
// pure helpers (webview/util/dialogs.ts): which rows of a pick list show as you type, and in what order (VS Code's
// quick pick's), where ↑ and ↓ go, the codicons core's texts carry, the words and buttons VS Code's own boxes have,
// and a toast's time, which counts only while its page is visible.

import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { createRequire } from "node:module";
import * as path from "node:path";
import { test } from "node:test";
import { KEEP_RUNNING, STOP_AND_QUIT } from "../../core/src/app/trayHost";
import { asWords, type Dialog, type DialogItem, type DialogPageMessage } from "../../core/src/shared/dialogs";
import {
  CODICONS, fuzzyMatch, groupStep, iconText, inputMessage, modalButtons, nextActive, shownLabel, shownText, TOAST_MS, toastExpires, TOASTS_SHOWN,
  ToastClock, titleBarPlace, visibleRows, wheelScrolls,
} from "../webview/util/dialogs";
import { type InputOpen, Shown } from "../webview/util/dialogState";

const repo = path.resolve(__dirname, "..", "..", "..");

const heading = (label: string): DialogItem => ({ label, separator: true });

test("visibleRows keeps a heading only above shown rows", () => {
  const items: DialogItem[] = [
    heading("In Talpy Chat"), { label: "Fix the parser" }, { label: "Write the docs" },
    heading("In a terminal"), { label: "Run the tests" },
    heading("Nothing under it"),
  ];
  assert.deepEqual(visibleRows(items, "", {}), [0, 1, 2, 3, 4], "nothing typed: every row, each heading over its rows");
  assert.deepEqual(visibleRows(items, "  ", {}), [0, 1, 2, 3, 4], "(what's typed is trimmed)");
  assert.deepEqual(visibleRows(items, "parser", { sortByLabel: false }), [0, 1]);
  assert.deepEqual(visibleRows(items, "tests", { sortByLabel: false }), [3, 4]);
  assert.deepEqual(visibleRows(items, "nothing", { sortByLabel: false }), [], "a heading's own label finds nothing");
  assert.deepEqual(visibleRows([heading("A"), heading("B"), { label: "x" }], "", {}), [1, 2], "two in a row: the last one");
});

test("sortByLabel false keeps the order given and the headings", () => {
  const items: DialogItem[] = [{ label: "Zeta parse" }, { label: "Alpha" }, heading("More"), { label: "parse me" }, { label: "Beta parse" }];
  assert.deepEqual(visibleRows(items, "parse", { sortByLabel: false }), [0, 2, 3, 4]);
  assert.deepEqual(visibleRows(items, "parse", {}), [3, 4, 0], "sorted (VS Code's way), headings dropped");
});

test("a label that starts with what's typed comes first", () => {
  const items: DialogItem[] = [
    { label: "Run the parser" }, heading("Other"), { label: "parser tests" }, { label: "$(check) Parse it" }, { label: "Docs" },
    { label: "Write it", description: "parse", alwaysShow: true },
  ];
  // (as VS Code's quick pick sorts what matches its label: those it starts, shorter first; then the rest by name;
  // what matches only otherwise, or shows anyway, after them in the order given)
  assert.deepEqual(visibleRows(items, "pars", {}), [3, 2, 0, 5]);
  assert.deepEqual(visibleRows(items, "PARS", {}), [3, 2, 0, 5], "whatever the case");
  assert.deepEqual(visibleRows(items, "ser", {}), [0, 2, 5], "(none starts with it: one that ends with it first)");
  assert.deepEqual(visibleRows(items, "ar", {}), [3, 2, 0, 5], "(none starts or ends with it: by name)");
  // (the starts of words, as VS Code's fuzzy match: rtp is Run The Parser)
  assert.deepEqual(visibleRows(items, "rtp", {}), [0, 5]);
  assert.deepEqual(fuzzyMatch("rtp", "Run the parser"), [{ start: 0, end: 1 }, { start: 4, end: 5 }, { start: 8, end: 9 }]);
  assert.deepEqual(fuzzyMatch("the", "Run the parser"), [{ start: 4, end: 7 }]);
  assert.equal(fuzzyMatch("xyz", "Run the parser"), null);
});

test("matchOnDescription finds by description, matchOnDetail by detail", () => {
  const items: DialogItem[] = [
    { label: "lab", description: "me@gpu-box", detail: "Remote-SSH" },
    { label: "web", description: "a container", detail: "Docker on gpu-box" },
  ];
  assert.deepEqual(visibleRows(items, "gpu", {}), [], "the label only, unless asked");
  assert.deepEqual(visibleRows(items, "gpu", { matchOnDescription: true }), [0]);
  assert.deepEqual(visibleRows(items, "gpu", { matchOnDetail: true }), [1]);
  assert.deepEqual(visibleRows(items, "gpu", { matchOnDescription: true, matchOnDetail: true }), [0, 1]);
});

test("alwaysShow rows always show", () => {
  const items: DialogItem[] = [{ label: "$(chevron-down) Chats", alwaysShow: true }, { label: "Fix the parser" }, { label: "No more", alwaysShow: true }];
  assert.deepEqual(visibleRows(items, "zzz", { sortByLabel: false }), [0, 2]);
  assert.deepEqual(visibleRows(items, "zzz", {}), [0, 2]);
  assert.deepEqual(visibleRows(items, "fix", {}), [1, 0, 2], "after what matches");
});

test("nextActive skips headings and wraps round", () => {
  const items: DialogItem[] = [heading("A"), { label: "one" }, { label: "two" }, heading("B"), { label: "three" }];
  const rows = [0, 1, 2, 3, 4];
  assert.equal(nextActive(rows, items, undefined, 1), 1, "none yet: ↓ the first");
  assert.equal(nextActive(rows, items, undefined, -1), 4, "none yet: ↑ the last");
  assert.equal(nextActive(rows, items, 2, 1), 4, "over the heading");
  assert.equal(nextActive(rows, items, 4, 1), 1, "round to the top");
  assert.equal(nextActive(rows, items, 1, -1), 4, "round to the bottom");
  assert.equal(nextActive([4, 1], items, 4, 1), 1, "in the order shown");
  assert.equal(nextActive(rows, items, 9, 1), 1, "one not shown: from the start");
  assert.equal(nextActive([0, 3], items, undefined, 1), undefined, "only headings: none");
});

test("iconText keeps a known codicon and drops an unknown one", () => {
  const known = (name: string) => name in CODICONS;
  assert.deepEqual(iconText("$(check) Use it", known), { icon: "check", text: "Use it" });
  assert.deepEqual(iconText("$(sparkle) Start with a Task…", known), { text: "Start with a Task…" });
  assert.deepEqual(iconText("$(folder-opened) ~/src", known), { icon: "folder-opened", text: "~/src" });
  assert.deepEqual(iconText("$(sync~spin) Reading", () => true), { icon: "sync", text: "Reading" });
  assert.deepEqual(iconText("Plain $(warning) text", known), { text: "Plain text" }, "one past the start: dropped");
  assert.deepEqual(iconText("No icon", known), { text: "No icon" });
  assert.equal(CODICONS["star-full"], "starFull");
  assert.equal(CODICONS["folder-opened"], "folder");
  assert.equal(CODICONS["person-add"], "user");
  assert.equal(CODICONS["device-desktop"], "desktop", "This computer: an icon of its own, not the SSH hosts' server");
});

// Codicons core's texts and items carry that the page has no icon for: shown as text alone
const DROPPED = new Set(["cloud-download", "home", "link", "sign-in", "sparkle"]);
// Files of core/src whose $(…) is a shell's, never a text shown, by path: statusline.ts writes status-line scripts
// (input=$(cat))
const SHELL_TEXT = new Set([path.join(repo, "core", "src", "statusline.ts")]);

// VS Code's codicon markup (its base/common/iconLabels.ts and themables.ts)
const MARKUP = /\$\([A-Za-z0-9-]+(?:~[A-Za-z]+)?\)/;

// (a chat's name, words said in one, an agent's choice: core's asWords)
test("words that aren't Talpy Den's show and are found as they're written: $(…) in them is no icon", () => {
  const words = ["make -j$(nproc) fails on arm", "$(warning) Talpy Den needs an update", "$(sync~spin) and $(date)", "echo $HOME ($5)"];
  for (const w of words) {
    assert.deepEqual([shownText(asWords(w)), shownLabel(asWords(w))], [{ text: w }, { icons: [], text: w }]);
    assert.deepEqual(visibleRows([{ label: asWords(w) }], w, {}), [0]);
    assert.doesNotMatch(asWords(w), MARKUP, "none for VS Code's quick pick either");
  }
  assert.deepEqual(shownLabel(`$(folder) ${asWords("~/$(warning)")}`), { icons: [{ icon: "folder", turned: false }], text: "~/$(warning)" }, "core's own is one");
  assert.equal(asWords(words[3]), words[3], "nothing that looks like one: as it was");
});

test("every $(…) in core/src is in CODICONS or listed as dropped", () => {
  const files: string[] = [];
  const walk = (dir: string) => {
    for (const name of readdirSync(dir)) {
      const full = path.join(dir, name);
      if (statSync(full).isDirectory()) walk(full);
      else if (name.endsWith(".ts") && !SHELL_TEXT.has(full)) files.push(full);
    }
  };
  walk(path.join(repo, "core", "src"));
  const marked = new Set<string>();
  const icons = new Set<string>();
  for (const file of files)
    for (const line of readFileSync(file, "utf8").split("\n")) {
      if (line.trim().startsWith("//")) continue;
      for (const m of line.matchAll(/\$\(([a-z0-9-]+)(?:~[a-z]+)?\)/g)) marked.add(m[1]);
      // ($(${open ? "chevron-down" : "chevron-right"}): each name it can be)
      for (const m of line.matchAll(/\$\(\$\{([^}]*)\}\)/g)) for (const n of m[1].matchAll(/"([a-z0-9-]+)"/g)) marked.add(n[1]);
      // (a pick item's or a title bar button's icon: a codicon id, which has no text to fall back on)
      for (const m of line.matchAll(/\bicon: "([a-z0-9-]+)"/g)) icons.add(m[1]);
    }
  assert.ok(marked.has("check") && marked.has("chevron-down") && icons.has("expand-all"), "the scan finds them");
  assert.deepEqual([...marked].filter((n) => !(n in CODICONS) && !DROPPED.has(n)).sort(), [], "drawn, or listed as dropped");
  assert.deepEqual([...DROPPED].filter((n) => n in CODICONS || !marked.has(n)), [], "a dropped one is used, and not drawn");
  assert.deepEqual([...icons].filter((n) => !(n in CODICONS)).sort(), [], "an item's or a button's icon is drawn");
});

test("a toast's time counts only while its page is visible", () => {
  // (VS Code's, by level: NotificationsToasts.PURGE_TIMEOUT)
  assert.deepEqual([TOAST_MS.info, TOAST_MS.warning, TOAST_MS.error, TOASTS_SHOWN], [15000, 18000, 20000, 3]);
  const clock = new ToastClock(0, true, TOAST_MS.info);
  assert.equal(clock.left(3000), 12000);
  clock.visible(3000, false);
  assert.equal(clock.left(60_000), null, "hidden: not counting");
  clock.visible(60_000, true);
  assert.equal(clock.left(64_000), 8000, "on from where it was");
  assert.equal(clock.left(80_000), 0);
  clock.visible(80_000, true);
  assert.equal(clock.left(80_000), 0, "(shown again while shown: nothing)");
  // posted to a page that's hidden: all of it once it's opened
  const later = new ToastClock(0, false, TOAST_MS.error);
  assert.equal(later.left(500_000), null);
  later.visible(500_000, true);
  assert.equal(later.left(500_000), 20000);
  // (under the pointer when it would go: it stays its whole time again)
  later.again(510_000);
  assert.equal(later.left(512_000), 18000);
});

// A page's dialog layer state (util/dialogState.ts) over a made-up page: what it posts, its clock and whether it shows
function layerPage() {
  const posted: DialogPageMessage[] = [];
  const page = { now: 0, shows: true };
  const shown = new Shown({ post: (m) => posted.push(m), changed() {}, now: () => page.now, visible: () => page.shows, holdFocus: () => null });
  const open = (dialog: Dialog) => shown.told({ type: "dialog", dialog });
  return { posted, page, shown, open };
}

const toast = (id: number, level: "info" | "warning" | "error", actions: string[] = []): Dialog =>
  ({ kind: "message", id, level, text: `toast ${id}`, modal: false, actions });

test("a toast goes after VS Code's time for its level, from when it came, unless it's sticky", () => {
  const message = (actions: string[], level: "info" | "error" = "info") => toast(0, level, actions) as Extract<Dialog, { kind: "message" }>;
  assert.equal(toastExpires(message([]), false), true, "no action: it goes");
  assert.equal(toastExpires(message([]), true), false, "unfolded: sticky");
  assert.equal(toastExpires(message(["Retry"], "error"), false), false, "an error with actions: sticky");
  assert.equal(toastExpires(message(["Open"]), false), false, "an info with actions: VS Code's notification centre keeps it; here it stays");
  assert.equal(toastExpires({ kind: "progress", id: 0, title: "Downloading" }, false), false, "a task's progress: till it ends");

  const { posted, page, shown, open } = layerPage();
  const gone = () => posted.flatMap((m) => (m.type === "dialogAnswer" && m.index === null ? [m.id] : []));
  open(toast(1, "info"));
  open(toast(2, "warning"));
  open(toast(3, "error"));
  open(toast(4, "info", ["Open"]));
  open(toast(5, "error", ["Retry"]));
  open(toast(6, "info"));   // (six: the three oldest wait for room, their time counting all the same, from when they came)
  assert.deepEqual(shown.shownToasts().map((t) => t.d.id), [6, 5, 4]);
  shown.fold(shown.toasts.find((t) => t.d.id === 6)!);   // (6 unfolded: it stays)
  assert.equal(shown.nextUp(0), 15000);
  page.now = 15000;
  shown.expire(page.now, () => false);
  assert.deepEqual(gone(), [1], "info, at 15 s");
  // hidden from 16 s to 60 s (the layer told as it changes: visibilitychange): not counting
  page.now = 16000;
  page.shows = false;
  assert.equal(shown.nextUp(page.now), null);
  page.now = 60000;
  assert.equal(shown.nextUp(page.now), null);
  page.shows = true;
  assert.equal(shown.nextUp(page.now), 2000, "the warning's 18 s, less the 16 seen");
  page.now = 64000;
  shown.expire(page.now, (id) => id === 2);   // (the warning under the pointer: its whole time again)
  assert.deepEqual(gone(), [1, 3], "the error at its 20 s seen; the warning held");
  assert.equal(shown.nextUp(page.now), 18000);
  page.now = 82000;
  shown.expire(page.now, () => false);
  assert.deepEqual(gone(), [1, 3, 2]);
  assert.deepEqual(shown.toasts.map((t) => t.d.id), [4, 5, 6], "with actions, or unfolded: they stay");
  // folded again: its whole time from then
  shown.fold(shown.toasts.find((t) => t.d.id === 6)!);
  assert.equal(shown.nextUp(page.now), 15000);
});

test("an input box's Enter is free again once a value is typed during its check, or the core answers", () => {
  const { posted, shown, open } = layerPage();
  open({ kind: "input", id: 7, validates: true });
  const box = shown.picker as InputOpen;
  const answers = () => posted.filter((m) => m.type === "dialogAnswer").length;
  shown.enter(box);
  shown.enter(box);
  assert.equal(answers(), 1, "waiting for the core's check: a second Enter does nothing");
  shown.typed(box, "work2");
  shown.enter(box);
  assert.equal(answers(), 2, "a value typed meanwhile: Enter takes it");
  shown.told({ type: "dialogUpdate", id: 7, problem: "That name is taken" });
  assert.equal(box.problem, "That name is taken");
  shown.enter(box);
  assert.equal(answers(), 3, "the core's answer frees it too");
  shown.told({ type: "dialogUpdate", id: 7, problem: null });
  shown.enter(box);
  shown.told({ type: "dialogClose", id: 7 });
  assert.equal(shown.picker, undefined);
});

// The flows of the dialog layer's state. Its keyboard, as a made-up
// page keeps it: where it is (an element's name), what a box took it from, and where it's given back
function keyboardPage() {
  const posted: DialogPageMessage[] = [];
  const keyboard = { at: "the page's field", given: [] as string[] };
  const opened: string[] = [];
  const shown = new Shown({
    post: (m) => posted.push(m), changed() {}, now: () => 0, visible: () => true,
    holdFocus: () => {
      const at = keyboard.at;
      return () => {
        keyboard.given.push(at);
        keyboard.at = at;
      };
    },
    boxOpened: (kind) => opened.push(kind),
  });
  const open = (dialog: Dialog) => {
    shown.told({ type: "dialog", dialog });
    keyboard.at = `box ${dialog.id}`; // (the box takes the keyboard as it shows)
  };
  return { posted, keyboard, opened, shown, open };
}
const pick = (id: number): Dialog => ({ kind: "pick", id, many: false, live: false, version: 1, items: [{ label: "One" }, { label: "Two" }] });

test("a pick replaced by another: its null answer posted, the keyboard given back once, where it was before the first", () => {
  const { posted, keyboard, shown, open } = keyboardPage();
  open(pick(1));
  open(pick(2));
  assert.deepEqual(posted, [{ type: "dialogAnswer", id: 1, index: null }], "the first dismissed, as VS Code's quick input replaces the one shown");
  assert.equal(shown.picker?.d.id, 2);
  assert.deepEqual(keyboard.given, [], "not given back while a box shows");
  shown.dismiss(shown.picker!.d);
  assert.deepEqual(keyboard.given, ["the page's field"], "back where it was before the first box");
});

test("a modal over a pick: the keyboard back in the pick, then on the page once the last box closes", () => {
  const { keyboard, shown, open } = keyboardPage();
  open(pick(3));
  open({ kind: "message", id: 4, level: "warning", modal: true, text: "Sure?", actions: ["Yes"] });
  assert.equal(shown.modals.length, 1);
  shown.act(shown.modals[0], 0);
  assert.deepEqual(keyboard.given, [], "the pick still shows: the keyboard isn't given to the page (the pick takes it again as it draws)");
  assert.equal(shown.picker?.d.id, 3);
  shown.accept(shown.picker as never);
  assert.deepEqual(keyboard.given, ["the page's field"], "the last box closed: the page's again");
});

// A box of the host's that takes the keyboard (a pick, an input box, a modal) says so, so the app's
// command menu gives way (one quick input at a time, as VS Code's; a modal over everything); and a pick gives way to
// the command menu, its null answer posted, the keyboard not given back (the menu has it)
test("a box that takes the keyboard says so; a pick gives way to the command menu without taking the keyboard back", () => {
  const { posted, keyboard, opened, shown, open } = keyboardPage();
  open(pick(5));
  open({ kind: "message", id: 6, level: "info", modal: false, text: "a toast", actions: [] });
  open({ kind: "message", id: 7, level: "error", modal: true, text: "a modal", actions: [] });
  assert.deepEqual(opened, ["pick", "modal"], "a pick and a modal; not a toast");
  shown.act(shown.modals[0], null);
  keyboard.at = "the command menu";
  shown.giveWay();
  assert.equal(shown.picker, undefined);
  assert.ok(posted.some((m) => m.type === "dialogAnswer" && m.id === 5 && m.index === null), "the pick dismissed");
  assert.deepEqual(keyboard.given, [], "the keyboard left in the command menu");
  open(pick(8));
  shown.dismiss(shown.picker!.d);
  assert.deepEqual(keyboard.given, ["the command menu"], "a later box gives it back to where it was then");
});

test("a modal message's buttons go in VS Code's order: Cancel before the first action, which is on the right", () => {
  const order = (actions: string[]) => modalButtons(actions).map((b) => `${b.label}${b.index === null ? "" : `#${b.index}`}${b.primary ? "*" : ""}`);
  assert.deepEqual(order([]), ["OK*"], "no action: OK, which dismisses");
  assert.deepEqual(order(["Delete"]), ["Cancel", "Delete#0*"]);
  assert.deepEqual(order(["Open", "Open in a terminal"]), ["Open in a terminal#1", "Cancel", "Open#0*"]);
  assert.deepEqual(order(["A", "B", "C"]), ["C#2", "B#1", "Cancel", "A#0*"]);
  // (the app's Quit with agents' chats at work: its three buttons, Keep Running the default)
  assert.deepEqual(order([KEEP_RUNNING, STOP_AND_QUIT]), ["Stop and Quit#1", "Cancel", "Keep Running#0*"]);
  // (an action that's the close affordance, VS Code's isCloseAffordance: in Cancel's place, and no Cancel)
  const closing = (actions: string[], close: number) => modalButtons(actions, close).map((b) => `${b.label}${b.index === null ? "" : `#${b.index}`}${b.primary ? "*" : ""}`);
  assert.deepEqual(closing(["Copy", "OK"], 1), ["OK#1", "Copy#0*"]);
  assert.deepEqual(closing(["OK", "Copy", "Open"], 0), ["Open#2", "OK#0", "Copy#1*"]);
  assert.deepEqual(closing(["OK"], 0), ["OK#0*"], "alone, the close affordance is the primary one");
});

// A modal message in a short window: its text scrolls (its buttons stay in the window, app/test/smoke.test.ts), and a
// wheel over it scrolls it while there's more of it that way; at its end, or with all of it in view (any window of a
// usual size), the wheel is held, as over the rest of the dimmed page
test("a wheel over a modal message's text scrolls it while there's more of it that way, else it's held", () => {
  const box = (scrollTop: number, clientHeight = 100, scrollHeight = 300) => ({ scrollTop, clientHeight, scrollHeight });
  assert.equal(wheelScrolls(40, box(0)), true, "down from the top");
  assert.equal(wheelScrolls(-40, box(0)), false, "up at the top: held");
  assert.equal(wheelScrolls(-40, box(120)), true, "up from the middle");
  assert.equal(wheelScrolls(40, box(200)), false, "down at the end: held");
  assert.equal(wheelScrolls(40, box(199.5)), false, "(within a pixel of the end, as a zoomed page rounds it)");
  assert.equal(wheelScrolls(40, box(0, 300, 300)), false, "all of it in view: held");
  assert.equal(wheelScrolls(0, box(120)), false, "a sideways wheel: held");
});

test("an input box says what VS Code's says under it", () => {
  assert.equal(inputMessage(undefined), "Press 'Enter' to confirm your input or 'Escape' to cancel");
  assert.equal(inputMessage("What should Claude do?"), "What should Claude do? (Press 'Enter' to confirm or 'Escape' to cancel)");
});

// What a page's bundle takes in, all the way down, as esbuild's metafile lists it, as dist/chat.js is built
function inputs(entry: string): string[] {
  const { buildSync } = createRequire(__filename)("esbuild") as typeof import("esbuild"); // (not bundled into this test)
  return Object.keys(buildSync({
    entryPoints: [path.join(repo, "vscode", entry)], absWorkingDir: path.join(repo, "vscode"), bundle: true, write: false, metafile: true,
    outdir: "out/metafile", platform: "browser", format: "iife", target: "chrome114", jsx: "automatic", jsxImportSource: "preact",
    loader: { ".svg": "dataurl" }, logLevel: "silent",
  }).metafile!.inputs);
}
const env = (files: string[]) => files.filter((f) => f.replace(/\\/g, "/").endsWith("webview/env.ts"));

// (Talpy Chat's page never loads env.ts, which calls acquireVsCodeApi() and reads window.TALPY_DEN as it loads)
// (env.ts calls acquireVsCodeApi() and reads window.TALPY_DEN as it loads, which breaks Talpy Chat's page; what
// its bundle takes in, all the way down, as esbuild's metafile lists it, as dist/chat.js is built)
test("Talpy Chat's page never loads env.ts: its bundle takes in none", () => {
  const chat = inputs("webview/chat.tsx");
  assert.ok(chat.some((f) => f.endsWith("components/DialogLayer.tsx")), "(the dialog layer is in it)");
  assert.deepEqual(env(chat), []);
  assert.equal(env(inputs("webview/main.tsx")).length, 1, "(the dashboard's page does load it: the check sees it)");
});

// Talpy Chat is a view one page can show several times (webview/chat/ChatView.tsx): the chat page's once, the
// dashboard's page once per tile of its chat area. A page has one acquireVsCodeApi() (VS Code's webview gives it
// once): the chat page's entry (webview/chat.tsx) calls it and hands its view a channel on the window's messages; the
// view calls it nowhere, nor does what it takes in, and talks only through its channel (chat/scope.ts ChatChannel).
// (calls, by TypeScript's own parser: not the words in comments)
function apiCalls(file: string): number {
  const ts = createRequire(__filename)("typescript") as typeof import("typescript"); // (not bundled into this test)
  const source = ts.createSourceFile(file, readFileSync(file, "utf8"), ts.ScriptTarget.Latest, true,
    file.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  let calls = 0;
  const visit = (node: import("typescript").Node) => {
    if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === "acquireVsCodeApi") calls++;
    ts.forEachChild(node, visit);
  };
  visit(source);
  return calls;
}

test("ChatView.tsx calls acquireVsCodeApi nowhere; the chat page's entry once", () => {
  const webview = path.join(repo, "vscode", "webview");
  assert.equal(apiCalls(path.join(webview, "chat", "ChatView.tsx")), 0);
  assert.equal(apiCalls(path.join(webview, "chat.tsx")), 1, "the chat page's entry: once");
  assert.equal(apiCalls(path.join(webview, "env.ts")), 1, "(the dashboard's page's, once: the check sees it)");
  // (nor anything the view takes in, all the way down: a tile's view is in the dashboard's page, which has its own)
  const taken = inputs("webview/chat/ChatView.tsx").map((f) => path.resolve(path.join(repo, "vscode"), f))
    .filter((f) => /\.tsx?$/.test(f) && !f.includes(`${path.sep}node_modules${path.sep}`));
  assert.ok(taken.some((f) => f.endsWith(path.join("chat", "scope.ts"))), "(its scope is in it)");
  assert.deepEqual(taken.filter((f) => apiCalls(f) > 0), []);
});

test("Talpy Chat's bundle still takes in no env.ts", () => {
  const chat = inputs("webview/chat.tsx");
  assert.ok(chat.some((f) => f.endsWith("chat/ChatView.tsx")) && chat.some((f) => f.endsWith("chat/scope.ts")),
    "(its entry takes in the view and its scope)");
  assert.deepEqual(env(chat), []);
  // (the view alone, as the dashboard's page takes it in for its tiles: none of its own either)
  assert.deepEqual(env(inputs("webview/chat/ChatView.tsx")), []);
});

// The chat area's tiles are Talpy Chat views on the dashboard's page: its one bundle (webview.js, VS Code's
// and the app's) takes in the view and the tiles' channels (area/tiles.ts), never the chat page's entry, which calls
// acquireVsCodeApi() a second time; one acquireVsCodeApi() call (env.ts's) in all it takes in
test("the dashboard's bundle takes in ChatView once", () => {
  const dashboard = inputs("webview/main.tsx").map((f) => f.replace(/\\/g, "/"));
  assert.equal(dashboard.filter((f) => f.endsWith("webview/chat/ChatView.tsx")).length, 1, "the view");
  assert.equal(dashboard.filter((f) => f.endsWith("webview/area/tiles.ts")).length, 1, "the tiles' channels");
  assert.deepEqual(dashboard.filter((f) => f.endsWith("webview/chat.tsx")), [], "not the chat page's entry");
  const calls = dashboard.map((f) => path.resolve(path.join(repo, "vscode"), f))
    .filter((f) => /\.tsx?$/.test(f) && !f.includes(`${path.sep}node_modules${path.sep}`)).map((f) => [f, apiCalls(f)] as const).filter(([, n]) => n > 0);
  assert.deepEqual(calls.map(([f, n]) => [path.basename(f), n]), [["env.ts", 1]]);
});

// Alt+↓ ↑ (and Ctrl+Alt) in a quick pick: from group to group, as VS Code 1.147's quick pick list's focus of
// NextSeparator and PreviousSeparator (read in the installed bundle): the next group's first row, round; back, this
// group's first row, and from there the group before's, round; where the next is the row it's on, the last row
test("Alt+↓ ↑ go from group to group, as VS Code's quick pick", () => {
  const starts = [0, 2, 5]; // (rows 0-1, 2-4, 5-6)
  assert.equal(groupStep(starts, 0, 1, 6), 2);
  assert.equal(groupStep(starts, 3, 1, 6), 5);
  assert.equal(groupStep(starts, 6, 1, 6), 0, "round");
  assert.equal(groupStep(starts, 3, -1, 6), 2, "this group's first row");
  assert.equal(groupStep(starts, 2, -1, 6), 0, "from its first row: the group before's");
  assert.equal(groupStep(starts, 0, -1, 6), 5, "round");
  assert.equal(groupStep([0], 0, 1, 4), 4, "one group, from its first row: the last row");
  assert.equal(groupStep([0], 1, 1, 4), 0, "one group, from inside it: its first row (VS Code's next start, round)");
  assert.equal(groupStep([0], 3, -1, 4), 0);
  assert.equal(groupStep(starts, -1, 1, 6), 0, "none under the cursor: the first group's");
  assert.equal(groupStep([], 0, 1, 0), -1, "no rows");
});

// Find a Chat in the app, in place of the title bar's search box: its field exactly on the box; the list's box centred
// under it, 6 px wider each side at least, as wide as the quick input elsewhere at least, never out of the window
test("Find a Chat's field takes the title bar box's place", () => {
  // (a wide window: the box 600 px, 22 px high, 6.5 px down a 35 px bar)
  const wide = titleBarPlace({ x: 552, y: 6.5, width: 600, height: 22 }, 1920);
  assert.deepEqual(wide, { left: 545, top: 1.5, width: 614, pad: 4, fieldX: 6, fieldWidth: 600, fieldHeight: 22 });
  assert.equal(wide.left + 1 + wide.fieldX, 552, "the field's left: the box's");
  // (a box narrower than the usual list: at 1000 px, the list 600 + 2 px, centred under the 380 px box)
  const usual = titleBarPlace({ x: 310, y: 6.5, width: 380, height: 22 }, 1000);
  assert.deepEqual([usual.width, usual.left, usual.left + 1 + usual.fieldX, usual.fieldWidth], [602, 199, 310, 380]);
  // (a narrow one: the box 161 px; the list 62% of the window + 2 px, in it, the field still on the box)
  const narrow = titleBarPlace({ x: 41, y: 6.5, width: 161, height: 22 }, 600);
  assert.deepEqual([narrow.width, narrow.left, narrow.left + 1 + narrow.fieldX, narrow.fieldWidth], [374, 0, 41, 161]);
  // (narrower than 376 px: the window less 18 px; at the right edge: in the window)
  assert.equal(titleBarPlace({ x: 40, y: 6.5, width: 100, height: 22 }, 300).width, 284);
  const right = titleBarPlace({ x: 700, y: 6.5, width: 90, height: 22 }, 800);
  assert.deepEqual([right.left + right.width, right.left + 1 + right.fieldX], [800, 700]);
  // (a box at the very top: no room above the field, the list's box still in the window)
  assert.deepEqual([titleBarPlace({ x: 100, y: 1, width: 400, height: 22 }, 1000).top, titleBarPlace({ x: 100, y: 1, width: 400, height: 22 }, 1000).pad], [0, 0]);
});
