// Dialogs a page draws (core/src/app/dialogs.ts), for a host that has none of its own: what the core's caller
// asks goes to the page as a dialog* message, and what the page answers comes back as the caller's own action,
// item or button, as RemoteHost has it across the connection. The page is a fake that records what it was posted
// and answers as the test drives it. Last, the dashboard's pages and a chat's pane, which never act on a dialog*
// message (it's the host's).

import assert from "node:assert/strict";
import { test } from "node:test";
import type { Actions } from "../src/actions";
import type { Backend } from "../src/agents/claudeCode/backend";
import { Dialogs, type DialogTarget } from "../src/app/dialogs";
import { ChatPanes } from "../src/chatPanes";
import type { Dashboard } from "../src/dashboard";
import { DashboardPages } from "../src/dashboardPages";
import { Emitter } from "../src/events";
import type { PickButton, PickItem } from "../src/host";
import type { Dialog, DialogHostMessage, DialogPageMessage } from "../src/shared/dialogs";
import { isDialogPageMessage } from "../src/shared/dialogs";
import { answerOf, starOf, type NewChatAnswer, type NewChatForm } from "../src/shared/newChat";
import { CLAUDE_OPTIONS, NOTHING_SET } from "../src/shared/agentOptions";
import { demoState } from "../src/shared/demo";
import { chatRefOf } from "../src/shared/model";
import { FakeHost } from "./fakeHost";
import { FakeEditor, FakePages, FakeSurfaces, FakeTerminals, FakeWindow } from "./support/fakePorts";

const NOW = 1_800_000_000_000;

const turns = async (n = 5) => {
  for (let i = 0; i < n; i++) await new Promise<void>((done) => setImmediate(done));
};

// A page dialogs show in: what it was posted, and a way to answer (say) or close it as its user would
class FakeTarget implements DialogTarget {
  posts: DialogHostMessage[] = [];
  private received = new Emitter<DialogPageMessage>();
  private closed = new Emitter<void>();
  readonly onDidReceive = this.received.event;
  readonly onDidClose = this.closed.event;

  post(m: DialogHostMessage): void {
    this.posts.push(m);
  }
  say(m: DialogPageMessage): void {
    this.received.fire(m);
  }
  close(): void {
    this.closed.fire(undefined);
  }
  // The last dialog of a kind it was asked to show
  last<K extends Dialog["kind"]>(kind: K): Extract<Dialog, { kind: K }> {
    const shown = this.posts.flatMap((m) => (m.type === "dialog" && m.dialog.kind === kind ? [m.dialog as Extract<Dialog, { kind: K }>] : []));
    assert.ok(shown.length, `no ${kind} shown`);
    return shown[shown.length - 1];
  }
  updates(id: number): Extract<DialogHostMessage, { type: "dialogUpdate" }>[] {
    return this.posts.flatMap((m) => (m.type === "dialogUpdate" && m.id === id ? [m] : []));
  }
  closes(id: number): number {
    return this.posts.filter((m) => m.type === "dialogClose" && m.id === id).length;
  }
}

// Dialogs over one page (asked: whether each place asked for was for a modal one)
function setup(page = new FakeTarget()) {
  const asked: boolean[] = [];
  const dialogs = new Dialogs(async (modal) => {
    asked.push(modal);
    return page;
  });
  return { page, dialogs, asked };
}

test("message: the caller's own action comes back; dismissed: undefined", async () => {
  const { page, dialogs, asked } = setup();
  const open = { title: "Open", n: 1 };
  const later = { title: "Later", n: 2 };
  const answer = dialogs.message("warning", "Open the chat?", { modal: true, detail: "It waits for you" }, open, later);
  await turns();
  const shown = page.last("message");
  assert.deepEqual(shown, { kind: "message", id: shown.id, level: "warning", text: "Open the chat?", detail: "It waits for you", modal: true, actions: ["Open", "Later"] });
  page.say({ type: "dialogAnswer", id: shown.id, index: 1 });
  assert.equal(await answer, later, "the caller's own object");
  assert.equal(page.closes(shown.id), 1, "and it's closed");
  // a toast, its actions plain strings, closed without one
  const toast = dialogs.message("info", "Copied", undefined, "Show", "Hide");
  await turns();
  const shownToast = page.last("message");
  assert.deepEqual(shownToast, { kind: "message", id: shownToast.id, level: "info", text: "Copied", modal: false, actions: ["Show", "Hide"] });
  page.say({ type: "dialogAnswer", id: shownToast.id, index: null });
  assert.equal(await toast, undefined);
  // one with no action: its answer is undefined whatever the page says
  const plain = dialogs.message("error", "It failed");
  await turns();
  page.say({ type: "dialogAnswer", id: page.last("message").id, index: 0 });
  assert.equal(await plain, undefined);
  assert.deepEqual(asked, [true, false, false], "a modal one asks for its place as modal; a toast doesn't");
  dialogs.dispose();
});

test("message: an action that's its close affordance (VS Code's isCloseAffordance) is told, and a dismiss answers it", async () => {
  const { page, dialogs } = setup();
  const copy = { title: "Copy" };
  const ok = { title: "OK", isCloseAffordance: true };
  const answer = dialogs.message("info", "Talpy Den", { modal: true, detail: "Version: 1.27.0" }, copy, ok);
  await turns();
  const shown = page.last("message");
  assert.deepEqual(shown, { kind: "message", id: shown.id, level: "info", text: "Talpy Den", detail: "Version: 1.27.0", modal: true,
    actions: ["Copy", "OK"], close: 1 });
  page.say({ type: "dialogAnswer", id: shown.id, index: null });   // (Escape)
  assert.equal(await answer, ok);
  dialogs.dispose();
});

test("two actions with one title stay apart", async () => {
  const { page, dialogs } = setup();
  const same = [{ title: "Open", n: 1 }, { title: "Draft", n: 2 }, { title: "Open", n: 3 }];
  for (const [index, expected] of [[2, same[2]], [0, same[0]], [7, undefined], [1.5, undefined]] as const) {
    const answer = dialogs.message("warning", "Which?", undefined, ...same);
    await turns();
    const shown = page.last("message");
    assert.deepEqual(shown.actions, ["Open", "Draft", "Open"]);
    page.say({ type: "dialogAnswer", id: shown.id, index });
    assert.equal(await answer, expected, `index ${index}`);
  }
  dialogs.dispose();
});

test("pick and pickMany: the caller's items; dismissed: undefined", async () => {
  const { page, dialogs, asked } = setup();
  type Item = PickItem & { host?: string };
  const items: Item[] = [
    { label: "SSH hosts", separator: true },
    { label: "lab", icon: "server", description: "me@lab", detail: "Remote-SSH", host: "lab" },
    { label: "$(check) Use It", picked: true, alwaysShow: true, host: "here" },
  ];
  const picked = dialogs.pick(items, { title: "Hosts", placeHolder: "A host", matchOnDescription: true, ignoreFocusOut: true });
  await turns();
  const shown = page.last("pick");
  assert.deepEqual(shown, {
    kind: "pick", id: shown.id, many: false, live: false, version: 1, title: "Hosts", placeHolder: "A host", matchOnDescription: true, ignoreFocusOut: true,
    items: [
      { label: "SSH hosts", separator: true },
      { label: "lab", icon: "server", description: "me@lab", detail: "Remote-SSH" },
      { label: "$(check) Use It", picked: true, alwaysShow: true },
    ],
  }, "what a pick list shows of each item, nothing of the caller's own");
  page.say({ type: "dialogAnswer", id: shown.id, index: 1 });
  assert.equal(await picked, items[1]);
  const dismissed = dialogs.pick(items);
  await turns();
  page.say({ type: "dialogAnswer", id: page.last("pick").id, index: null });
  assert.equal(await dismissed, undefined);

  const many = dialogs.pickMany(items, { matchOnDetail: true });
  await turns();
  const shownMany = page.last("pick");
  assert.deepEqual([shownMany.many, shownMany.live, shownMany.matchOnDetail], [true, false, true]);
  page.say({ type: "dialogAnswer", id: shownMany.id, indices: [2, 9, 1] });
  const got = await many;
  assert.equal(got?.length, 2, "an index of no item is left out");
  assert.equal(got?.[0], items[2]);
  assert.equal(got?.[1], items[1]);
  const none = dialogs.pickMany(items);
  await turns();
  page.say({ type: "dialogAnswer", id: page.last("pick").id, indices: null });
  assert.equal(await none, undefined);
  assert.deepEqual(asked, [true, true, true, true], "each a dialog over the page");
  dialogs.dispose();
});

test("input: validateInput answers each value typed, and a stale answer is dropped", async () => {
  const { page, dialogs } = setup();
  const asks: { value: string; answer: (problem: string | null) => void }[] = [];
  const input = dialogs.input({
    title: "New account", prompt: "Its name", placeHolder: "work", value: "w", password: false, ignoreFocusOut: true,
    validateInput: (value) => new Promise((answer) => asks.push({ value, answer })),
  });
  await turns();
  const shown = page.last("input");
  assert.deepEqual(shown, { kind: "input", id: shown.id, title: "New account", prompt: "Its name", placeHolder: "work", value: "w", password: false, ignoreFocusOut: true, validates: true });
  const problems = () => page.updates(shown.id).map((u) => u.problem);
  page.say({ type: "dialogValue", id: shown.id, value: "wo" });
  page.say({ type: "dialogValue", id: shown.id, value: "wor" });
  assert.deepEqual(asks.map((a) => a.value), ["wo", "wor"], "each value typed is asked");
  asks[1].answer("That name is taken");
  await turns();
  asks[0].answer(null);   // (the older value's answer comes last: dropped)
  await turns();
  assert.deepEqual(problems(), ["That name is taken"]);
  page.say({ type: "dialogValue", id: shown.id, value: "work" });
  asks[2].answer("");   // (no problem: null)
  await turns();
  assert.deepEqual(problems(), ["That name is taken", null]);
  // Enter: the value taken is checked again, as VS Code does; one with a problem stays open, its problem shown
  let done = false;
  void input.then(() => (done = true));
  page.say({ type: "dialogAnswer", id: shown.id, value: "wor" });
  asks[3].answer("That name is taken");
  await turns();
  assert.equal(done, false, "still open");
  assert.deepEqual(problems(), ["That name is taken", null, "That name is taken"]);
  page.say({ type: "dialogAnswer", id: shown.id, value: "work" });
  asks[4].answer(null);
  assert.equal(await input, "work");
  assert.equal(page.closes(shown.id), 1, "closed once it's taken");
  // no validateInput: nothing is asked of what's typed, Enter takes it; Escape: undefined
  const plain = dialogs.input({ password: true });
  await turns();
  const shownPlain = page.last("input");
  assert.deepEqual(shownPlain, { kind: "input", id: shownPlain.id, password: true, validates: false });
  page.say({ type: "dialogValue", id: shownPlain.id, value: "s3cret" });
  page.say({ type: "dialogAnswer", id: shownPlain.id, value: "s3cret" });
  assert.equal(await plain, "s3cret");
  assert.deepEqual(page.updates(shownPlain.id), []);
  const escaped = dialogs.input({});
  await turns();
  page.say({ type: "dialogAnswer", id: page.last("input").id, value: null });
  assert.equal(await escaped, undefined);
  dialogs.dispose();
});

// (the page's Enter waits for the core's check: it must always hear back, or it would never take a value again)
test("input: Enter always hears back, also when a value is typed during its check or validateInput throws", async () => {
  const { page, dialogs } = setup();
  const asks: { value: string; answer: (problem: string | null) => void }[] = [];
  const input = dialogs.input({ validateInput: (value) => new Promise((answer) => asks.push({ value, answer })) });
  await turns();
  const shown = page.last("input");
  const problems = () => page.updates(shown.id).map((u) => u.problem);
  // Enter on a value, then another typed before its check answers: the newer value's answer is the one shown
  page.say({ type: "dialogAnswer", id: shown.id, value: "work" });
  page.say({ type: "dialogValue", id: shown.id, value: "work2" });
  asks[1].answer(null);
  await turns();
  asks[0].answer("That name is taken");
  await turns();
  assert.deepEqual(problems(), [null], "the answer to what's typed now, not Enter's older one");
  page.say({ type: "dialogAnswer", id: shown.id, value: "work2" });
  asks[2].answer(null);
  assert.equal(await input, "work2");

  // a validateInput that throws: Enter hears back with what went wrong, and nothing is taken
  const throwing = dialogs.input({
    validateInput: (value) => {
      if (value === "boom") throw new Error("Couldn't read the accounts");
      if (value === "quiet") return Promise.reject(new Error(""));
      return null;
    },
  });
  await turns();
  const box = page.last("input");
  let done = false;
  void throwing.then(() => (done = true));
  page.say({ type: "dialogAnswer", id: box.id, value: "boom" });
  await turns();
  page.say({ type: "dialogAnswer", id: box.id, value: "quiet" });
  await turns();
  assert.equal(done, false, "still open");
  assert.deepEqual(page.updates(box.id).map((u) => u.problem), ["Couldn't read the accounts", "This value couldn't be checked"]);
  page.say({ type: "dialogValue", id: box.id, value: "boom" });
  await turns();
  assert.equal(page.updates(box.id).length, 3, "(a value typed: its throw answered too)");
  page.say({ type: "dialogAnswer", id: box.id, value: "fine" });
  assert.equal(await throwing, "fine");
  dialogs.dispose();
});

// (findChat's items change as its search answers: a row clicked just as new items come still names the item clicked)
test("quickPick: a selection made just before the items changed comes back as the item clicked", async () => {
  const { page, dialogs } = setup();
  type Item = PickItem & { n: number };
  const qp = dialogs.quickPick<Item>({ title: "Find a Chat", placeHolder: "Words", matchOnDescription: true, sortByLabel: false });
  const first: Item[] = [{ label: "Fix the parser", n: 1 }, { label: "Write the docs", n: 2, description: "work" }];
  qp.items = first;
  const ticked: (readonly Item[])[] = [];
  let accepted: Item | undefined;
  qp.onDidChangeSelection((items) => ticked.push(items));
  qp.onDidAccept(() => (accepted = qp.selectedItems[0]));
  qp.show();
  await turns();
  const shown = page.last("pick");
  assert.deepEqual(shown, {
    kind: "pick", id: shown.id, many: false, live: true, version: 1, title: "Find a Chat", placeHolder: "Words", matchOnDescription: true, sortByLabel: false,
    items: [{ label: "Fix the parser" }, { label: "Write the docs", description: "work" }], active: [], selected: [], buttons: [], busy: false,
  });
  // the search answers with new items as the user presses Enter on the second row: each crosses the other
  qp.items = [{ label: "Write the docs again", n: 3 }, { label: "Fix the parser", n: 4 }];
  assert.deepEqual(page.updates(shown.id), [{ type: "dialogUpdate", id: shown.id, version: 2, items: [{ label: "Write the docs again" }, { label: "Fix the parser" }] }]);
  page.say({ type: "dialogSelection", id: shown.id, version: 1, indices: [1] });
  page.say({ type: "dialogAnswer", id: shown.id, indices: [1] });
  assert.equal(ticked.length, 1);
  assert.equal(ticked[0][0], first[1], "the item clicked, of the items it was clicked in");
  assert.equal(accepted, first[1]);
  // two sets of items later, a row is too old to name anything
  qp.items = [{ label: "a", n: 5 }];
  qp.items = [{ label: "b", n: 6 }];
  page.say({ type: "dialogSelection", id: shown.id, version: 2, indices: [0] });
  assert.equal(ticked.length, 1, "dropped");
  assert.equal(qp.selectedItems[0], first[1]);
  // the one before the one shown is still kept
  page.say({ type: "dialogSelection", id: shown.id, version: 3, indices: [0] });
  assert.equal(ticked.length, 2);
  assert.equal(qp.selectedItems[0].n, 5);
  page.say({ type: "dialogActive", id: shown.id, version: 4, indices: [0] });
  assert.equal(qp.activeItems[0].n, 6, "the row under the cursor");
  page.say({ type: "dialogActive", id: shown.id, version: 1, indices: [0] });
  assert.equal(qp.activeItems[0].n, 6, "one too old changes nothing");
  qp.dispose();
  dialogs.dispose();
});

test("quickPick: buttons, accept and hide reach the caller as its own", async () => {
  const { page, dialogs } = setup();
  const unfold: PickButton = { icon: "expand-all", tooltip: "Unfold All" };
  const fold: PickButton = { icon: "collapse-all", tooltip: "Fold All" };
  const items: PickItem[] = [{ label: "a" }, { label: "b" }];
  const qp = dialogs.quickPick({ many: true });
  const pressed: PickButton[] = [];
  const values: string[] = [];
  let accepted = 0;
  let hidden = 0;
  qp.onDidTriggerButton((b) => pressed.push(b));
  qp.onDidChangeValue((v) => values.push(v));
  qp.onDidAccept(() => accepted++);
  qp.onDidHide(() => hidden++);
  qp.items = items;
  qp.selectedItems = [items[1]];
  qp.buttons = [unfold];
  qp.busy = true;
  assert.deepEqual(page.posts, [], "nothing before show()");
  qp.show();
  await turns();
  const shown = page.last("pick");
  assert.deepEqual([shown.many, shown.live, shown.selected, shown.buttons, shown.busy], [true, true, [1], [{ icon: "expand-all", tooltip: "Unfold All", index: 0 }], true]);
  // each of the caller's buttons keeps the number it got first: one pressed as they change is the one pressed
  qp.buttons = [fold];
  page.say({ type: "dialogButton", id: shown.id, index: 0 });
  page.say({ type: "dialogButton", id: shown.id, index: 1 });
  page.say({ type: "dialogButton", id: shown.id, index: 5 });
  assert.deepEqual(pressed.map((b) => b === unfold ? "unfold" : b === fold ? "fold" : "?"), ["unfold", "fold"]);
  qp.buttons = [unfold];
  qp.busy = false;
  qp.activeItems = [items[1]];
  qp.keepScrollPosition = true;
  assert.deepEqual(page.updates(shown.id).slice(-4), [
    { type: "dialogUpdate", id: shown.id, buttons: [{ icon: "expand-all", tooltip: "Unfold All", index: 0 }] },
    { type: "dialogUpdate", id: shown.id, busy: false },
    { type: "dialogUpdate", id: shown.id, version: 1, active: [1] },
    { type: "dialogUpdate", id: shown.id, keepScrollPosition: true },
  ]);
  page.say({ type: "dialogValue", id: shown.id, value: "lab" });
  page.say({ type: "dialogAnswer", id: shown.id, indices: [1] });
  assert.deepEqual([values, accepted, hidden], [["lab"], 1, 0], "Enter: accepted, still shown");
  qp.hide();
  assert.equal(hidden, 1);
  assert.equal(page.closes(shown.id), 1);
  page.say({ type: "dialogAnswer", id: shown.id, indices: [0] });
  assert.equal(accepted, 1, "an answer of one hidden: nothing");
  // shown again: a new dialog; Escape on the page hides it
  qp.show();
  await turns();
  const again = page.last("pick");
  assert.notEqual(again.id, shown.id);
  page.say({ type: "dialogAnswer", id: again.id, indices: null });
  assert.equal(hidden, 2);
  qp.dispose();
  assert.equal(hidden, 2, "disposed while hidden: no other hide");
  // disposed while shown: hidden, and gone from the page
  const other = dialogs.quickPick({});
  let otherHidden = 0;
  other.onDidHide(() => otherHidden++);
  other.show();
  await turns();
  const third = page.last("pick");
  other.dispose();
  assert.deepEqual([otherHidden, page.closes(third.id)], [1, 1]);
  dialogs.dispose();
});

test("a page closed while a dialog is open: it resolves as dismissed", async () => {
  const { page, dialogs } = setup();
  const qp = dialogs.quickPick({ title: "Find a Chat" });
  let hidden = 0;
  qp.onDidHide(() => hidden++);
  qp.show();
  let release = () => undefined as void;
  const released = new Promise<void>((done) => (release = done));
  const progress = dialogs.progress({ where: "notification", title: "Setting up dictation" }, async () => {
    await released;
    return "done";
  });
  const asked = [
    dialogs.message("info", "Open it?", undefined, "Open"), dialogs.pick([{ label: "a" }]), dialogs.pickMany([{ label: "a" }]),
    dialogs.input({ prompt: "Name", validateInput: () => null }),
  ];
  await turns();
  assert.deepEqual(page.last("progress"), { kind: "progress", id: page.last("progress").id, title: "Setting up dictation", where: "notification" });
  const before = page.posts.length;
  page.close();
  assert.deepEqual(await Promise.all(asked), [undefined, undefined, undefined, undefined], "as Escape");
  assert.equal(hidden, 1, "the pick list, as Escape closes it");
  // the task goes on, and nothing more is posted to the page that closed
  release();
  assert.equal(await progress, "done");
  assert.equal(page.posts.length, before);
  qp.dispose();
  assert.equal(hidden, 1);
  dialogs.dispose();
});

// A modal message box over a page holds that window's keys, as VS Code's dialog holds VS Code's (the app's Ctrl+W and
// Ctrl+Tab ask modalOn): from when it's posted till it's answered, closed, or the page goes; a toast or a pick list
// holds nothing
test("a modal message box holds its page till it's answered, closed or the page goes", async () => {
  const { page, dialogs } = setup();
  const other = new FakeTarget();
  void dialogs.message("info", "fix-auth finished");
  void dialogs.pick([{ label: "a" }]);
  await turns();
  assert.equal(dialogs.modalOn(page), false, "a toast or a pick list holds nothing");
  const stop = dialogs.message("warning", "Stop it?", { modal: true }, "Stop");
  await turns();
  assert.deepEqual([dialogs.modalOn(page), dialogs.modalOn(other)], [true, false], "that page's alone");
  page.say({ type: "dialogAnswer", id: page.last("message").id, index: 0 });
  assert.equal(await stop, "Stop");
  assert.equal(dialogs.modalOn(page), false, "answered");
  const again = dialogs.message("warning", "Stop it?", { modal: true }, "Stop");
  await turns();
  assert.equal(dialogs.modalOn(page), true);
  page.close();
  assert.equal(await again, undefined);
  assert.equal(dialogs.modalOn(page), false, "its page gone");
  const last = setup();
  const disposed = last.dialogs.message("warning", "Stop it?", { modal: true }, "Stop");
  await turns();
  last.dialogs.dispose();
  assert.equal(await disposed, undefined);
  assert.equal(last.dialogs.modalOn(last.page), false, "disposed");
  dialogs.dispose();
});

test("two dialogs at once: each answer goes to its own caller", async () => {
  const page = new FakeTarget();
  const one = setup(page).dialogs;
  const two = setup(page).dialogs;   // (another Dialogs, the same page: the dashboard's and a chat's)
  const a = { title: "Yes" };
  const items = [{ label: "first" }, { label: "second" }];
  const asked = one.message("warning", "Sure?", { modal: true }, a);
  const picked = two.pick(items);
  await turns();
  const message = page.last("message");
  const pick = page.last("pick");
  assert.notEqual(message.id, pick.id, "one counter for every Dialogs");
  page.say({ type: "dialogAnswer", id: pick.id, index: 1 });
  page.say({ type: "dialogAnswer", id: message.id, index: 0 });
  assert.equal(await picked, items[1]);
  assert.equal(await asked, a);
  one.dispose();
  two.dispose();
});

// The app's New Chat dialog: shown as a modal box is (over the page you look at), its Choose a Folder… asks the folder
// dialog while it stays open and tells the page the folder picked (nothing when that's cancelled), and its answer comes
// back once; a page that goes, as dismissed
test("newChat: Choose a Folder… is told back while it's open; its answer comes back once", async () => {
  const { page, dialogs, asked } = setup();
  const form = { title: "New Chat", entries: [{ id: "e", machine: "", account: { other: "choose" } }, { id: "typed", machine: "lab", account: { other: "type" } }] } as unknown as NewChatForm;
  const folders = ["/srv/new"];
  const chosenFor: string[] = [];
  const answer: NewChatAnswer = { go: true, machine: "", entry: "e", task: "Fix it", folder: { kind: "chosen", path: "/srv/new" }, place: "terminal", when: "now", model: "", effort: "", mode: "" };
  const asking = dialogs.newChat(form, async (entry) => (chosenFor.push(entry.id), folders.shift()));
  await turns();
  const d = page.last("newChat");
  assert.deepEqual([asked, d.form, dialogs.modalOn(page)], [[true], form, true], "it holds its window's keys and close, as a modal box does");
  page.say({ type: "dialogChoose", id: d.id, entry: "e" });
  await turns();
  page.say({ type: "dialogChoose", id: d.id, entry: "e" }); // (cancelled this time: nothing told)
  for (const entry of ["typed", "gone"]) page.say({ type: "dialogChoose", id: d.id, entry }); // (one typed on its host, one not listed: not asked)
  await turns();
  assert.deepEqual(page.updates(d.id), [{ type: "dialogUpdate", id: d.id, chosen: { machine: "", path: "/srv/new" } }]);
  assert.deepEqual(chosenFor, ["e", "e"], "for the agent it's chosen for");
  page.say({ type: "dialogAnswer", id: d.id, newChat: answer });
  assert.deepEqual(await asking, answer);
  assert.deepEqual([page.closes(d.id), dialogs.modalOn(page)], [1, false]);
  // its page gone: as dismissed
  const gone = dialogs.newChat(form, async () => undefined);
  await turns();
  page.close();
  assert.equal(await gone, undefined);
  dialogs.dispose();
});

// Its form while it's open (other agents found): it shows the last one there is as it's posted, each newer one is told
// (dialogUpdate's form), and none once it's answered
test("newChat: a newer form is told while it's open, none after", async () => {
  const { page, dialogs } = setup();
  const form = { title: "New Chat", entries: [] } as unknown as NewChatForm;
  const later = new Emitter<NewChatForm>();
  const forms = { last: { ...form, task: "as it opens" }, onDidChange: later.event };
  const asking = dialogs.newChat(form, async () => undefined, forms);
  await turns();
  const d = page.last("newChat");
  assert.equal(d.form.task, "as it opens");
  const newer = { ...form, task: "newer" };
  later.fire(newer);
  assert.deepEqual(page.updates(d.id), [{ type: "dialogUpdate", id: d.id, form: newer }]);
  page.say({ type: "dialogAnswer", id: d.id, newChat: { go: false } as NewChatAnswer });
  await asking;
  later.fire({ ...form, task: "too late" });
  assert.equal(page.updates(d.id).length, 1);
  dialogs.dispose();
});

// The task as it's typed is told to its caller while it's open; New Chat… asked for again closes the one that told it (its
// page may be hidden, or another one), and no other's
test("newChat: the task typed is told; another one that's told closes it", async () => {
  const { page, dialogs } = setup();
  const form = { title: "New Chat", entries: [] } as unknown as NewChatForm;
  const typed: unknown[] = [];
  const none = new Emitter<NewChatForm>().event;
  const told = () => ({ last: form, onDidChange: none, typed: (task: unknown) => void typed.push(task) });
  const plan = dialogs.newChat(form, async () => undefined, { last: form, onDidChange: none });
  await turns();
  const other = page.last("newChat");
  page.say({ type: "dialogValue", id: other.id, value: "a plan's" });
  const first = dialogs.newChat(form, async () => undefined, told());
  await turns();
  const d = page.last("newChat");
  page.say({ type: "dialogValue", id: d.id, value: "Fix it" });
  const second = dialogs.newChat(form, async () => undefined, told());
  assert.equal(await first, undefined);
  await turns();
  page.say({ type: "dialogValue", id: d.id, value: "too late" });
  assert.deepEqual([typed, page.closes(d.id), page.closes(other.id)], [["Fix it"], 1, 0]);
  const go = { go: false } as NewChatAnswer;
  page.say({ type: "dialogAnswer", id: page.last("newChat").id, newChat: go });
  page.say({ type: "dialogAnswer", id: other.id, newChat: go });
  assert.deepEqual([await second, await plan], [go, go]);
  dialogs.dispose();
});

// What the core takes of the New Chat dialog's answer: only what its form offered
test("newChat: an answer with anything the form didn't offer is refused", () => {
  const account = { folders: [{ path: "/w/app", short: "~/app", talpy: "", background: true }], home: null, other: "type", homeDir: "/home/me" };
  const claude = { id: "a", agent: "claude-code", name: "Claude", machine: "", account, options: CLAUDE_OPTIONS, starts: { model: "opus", effort: "", mode: "from-its-settings" }, starred: ["opus"] };
  const codex = { ...claude, id: "x", agent: "acp:codex-acp", name: "Codex", options: { models: [{ value: "m", label: "m" }], efforts: [], modes: [] }, starts: NOTHING_SET, starred: [] };
  const form = {
    machines: [{ id: "", label: "This computer", note: "" }, { id: "lab", label: "lab", note: "" }],
    entries: [claude, { ...claude, id: "b", account: { ...account, other: "choose" } }, codex], entry: "a", machine: "", fixed: false,
  } as unknown as NewChatForm;
  const good: NewChatAnswer = { go: true, machine: "", entry: "a", task: "", folder: { kind: "typed", text: "~/proj" }, place: "talpy", when: "now", model: "opus", effort: "", mode: "" };
  assert.deepEqual(answerOf(good, form), good);
  assert.deepEqual(answerOf({ ...good, entry: "b", folder: { kind: "chosen", path: "/srv/x" } }, form)?.folder, { kind: "chosen", path: "/srv/x" });
  // a folder by its path: listed, or (a newer form's list hasn't it) taken as one chosen or typed there is
  assert.deepEqual(answerOf({ ...good, folder: { kind: "listed", path: "/w/app" } }, form)?.folder, { kind: "listed", path: "/w/app" });
  assert.deepEqual(answerOf({ ...good, folder: { kind: "listed", path: "/w/gone" } }, form)?.folder, { kind: "typed", text: "/w/gone" });
  assert.deepEqual(answerOf({ ...good, entry: "b", folder: { kind: "listed", path: "/w/gone" } }, form)?.folder, { kind: "chosen", path: "/w/gone" });
  assert.equal(answerOf({ ...good, mode: "from-its-settings" }, form)?.mode, "from-its-settings", "what it's set to start with, listed or not");
  assert.deepEqual(answerOf({ ...good, entry: "x", model: "m" }, form)?.entry, "x");
  const added = { go: false, add: true, machine: "lab", entry: "", task: "left" };
  assert.deepEqual([answerOf(added, form)?.add, answerOf(added, form)?.machine, answerOf(added, form)?.task], [true, "lab", "left"], "Add Agent… on a machine with nothing ready");
  for (const bad of [
    { ...good, folder: { kind: "typed", text: "proj" } }, // (not a full path)
    { ...good, folder: { kind: "chosen", path: "/srv/x" } }, // (this account's are typed)
    { ...good, folder: { kind: "listed", path: "app" } },
    { ...good, folder: { kind: "listed", index: 0 } },
    { ...good, folder: { kind: "home" } }, // (it has none)
    { ...good, place: "elsewhere" },
    { ...good, when: "never" },
    { ...good, model: "gpt" },
    { ...good, entry: "c" },
    { ...good, machine: "box" }, // (not shown)
    { ...good, go: "yes" },
    { ...good, add: true }, // (Start and Add Agent… at once)
    { ...good, entry: "x", model: "opus" }, // (another agent's model)
    { ...good, entry: "x", model: "", place: "terminal" }, // (another agent's chat opens in Talpy Chat, now)
    { ...good, entry: "x", model: "", when: "background" },
    null,
  ]) assert.equal(answerOf(bad, form), null, JSON.stringify(bad));
  assert.equal(answerOf({ ...good, entry: "b", folder: { kind: "chosen", path: "/srv/x" } }, { ...form, fixed: true }), null, "a plan's agent stays");
  // a model starred: one its entry offers, or one starred before
  assert.deepEqual([starOf({ entry: "x", model: "m", on: true }, form)?.entry.id, starOf({ entry: "a", model: "opus", on: false }, form)?.on], ["x", false]);
  for (const bad of [{ entry: "x", model: "opus", on: true }, { entry: "nobody", model: "m", on: true }, { entry: "x", model: "m" }, { entry: "x", model: "", on: true }, null])
    assert.equal(starOf(bad, form), null, JSON.stringify(bad));
});

test("nowhere to ask: dismissed at once", async () => {
  const dialogs = new Dialogs(async () => undefined);
  assert.equal(await dialogs.message("warning", "Sure?", { modal: true }, "Yes"), undefined);
  assert.equal(await dialogs.message("info", "Copied"), undefined);
  assert.equal(await dialogs.pick([{ label: "a" }]), undefined);
  assert.equal(await dialogs.pickMany([{ label: "a" }]), undefined);
  assert.equal(await dialogs.input({ prompt: "Name", validateInput: () => null }), undefined);
  const qp = dialogs.quickPick({});
  let hidden = 0;
  qp.onDidHide(() => hidden++);
  qp.show();
  await turns();
  assert.equal(hidden, 1, "as Escape");
  dialogs.statusMessage("$(check) Copied", 5000);
  assert.equal(await dialogs.progress({ where: "window", title: "Reading" }, async () => 7), 7, "the task runs all the same");
  qp.dispose();
  dialogs.dispose();
});

test("statusMessage and progress go to the page without waiting for an answer", async () => {
  const { page, dialogs, asked } = setup();
  dialogs.statusMessage("$(check) The card is copied", 5000);
  await turns();
  const status = page.last("status");
  assert.deepEqual(status, { kind: "status", id: status.id, text: "$(check) The card is copied", ms: 5000 });
  let release = () => undefined as void;
  const released = new Promise<void>((done) => (release = done));
  const running = dialogs.progress({ where: "window", title: "Claude accounts…" }, async () => {
    await released;
    return 3;
  });
  await turns();
  const progress = page.last("progress");
  assert.deepEqual(progress, { kind: "progress", id: progress.id, title: "Claude accounts…", where: "window" });
  assert.equal(page.closes(progress.id), 0, "shown till it's done");
  release();
  assert.equal(await running, 3);
  assert.equal(page.closes(progress.id), 1);
  // one that fails ends too, and fails its caller
  const failing = dialogs.progress({ where: "notification", title: "Downloading" }, async () => {
    await turns();
    throw new Error("no network");
  });
  await turns(1);
  const shown = page.last("progress");
  await assert.rejects(failing, { message: "no network" });
  assert.equal(page.closes(shown.id), 1);
  assert.deepEqual(asked, [false, false, false], "none of them a modal place");
  dialogs.dispose();
});

// Find a Chat in the app: its field in place of the title bar's search box, with no title row; the page
// is told so (inTitleBar), and the title still comes, to name it to a screen reader; a pick list without it isn't
test("a pick list in the title bar's place says so to the page, its title kept", async () => {
  const { page, dialogs } = setup();
  const find = dialogs.quickPick({ title: "Find a Chat", inTitleBar: true });
  find.show();
  await turns();
  assert.deepEqual([page.last("pick").inTitleBar, page.last("pick").title], [true, "Find a Chat"]);
  find.dispose();
  const other = dialogs.quickPick({ title: "Hosts" });
  other.show();
  await turns();
  assert.equal("inTitleBar" in page.last("pick"), false);
  other.dispose();
  dialogs.dispose();
});

test("a dialog message tells itself apart", () => {
  assert.equal(isDialogPageMessage({ type: "dialogAnswer", id: 3, index: 0 }), true);
  assert.equal(isDialogPageMessage({ type: "dialogValue", id: 3, value: "a" }), true);
  assert.equal(isDialogPageMessage({ type: "dialogButton", id: 3, index: 0 }), true);
  assert.equal(isDialogPageMessage({ type: "dialogAnswer", id: "3" }), false);
  assert.equal(isDialogPageMessage({ type: "ready" }), false);
  assert.equal(isDialogPageMessage(null), false);
});

// The core's pages never act on one: a page's dialog* message is its host's (kept from reaching them)
test("a dialog message reaching the dashboard's pages or a chat's pane does nothing", async () => {
  const said: DialogPageMessage[] = [
    { type: "dialogAnswer", id: 1, index: 0 }, { type: "dialogAnswer", id: 1, indices: [0] }, { type: "dialogAnswer", id: 1, value: "x" },
    { type: "dialogValue", id: 1, value: "x" }, { type: "dialogActive", id: 1, version: 1, indices: [0] },
    { type: "dialogSelection", id: 1, version: 1, indices: [0] }, { type: "dialogButton", id: 1, index: 0 },
  ];
  // the dashboard's pages: a dashboard and actions that record whatever is asked of them
  const calls: string[] = [];
  const recorder = <T extends object>(own: T) => new Proxy(own, {
    get: (target, name: string) => (name in target ? target[name as keyof T] : () => {
      calls.push(name);
      return Promise.resolve();
    }),
  });
  const state = demoState(NOW);
  const none = () => ({ dispose() {} });
  const dash = recorder({ onState: none, onPetEvent: none, onLive: none, onUsageCameIn: none, onRuleWaits: none, onInChat: none, state: () => state, setVisible() {} });
  const host = new FakeHost();
  const surfaces = new FakePages();
  const window = new FakeWindow();
  const pages = new DashboardPages(host, surfaces, dash as never, recorder({}) as never, window, "@ext:talpy-den.test");
  const page = surfaces.open();
  page.say({ type: "ready" });
  const posted = page.posts.length;
  for (const m of said) page.say(m);
  await turns();
  assert.deepEqual([page.posts.length, calls, window.shown.length, window.usageBars], [posted, [], 0, 0]);
  assert.deepEqual(Object.values(host.recorded).map((r) => (Array.isArray(r) ? r.length : r)).filter((n) => n !== 0), [], "the host asked nothing");
  pages.dispose();

  // a chat's pane
  const fake = new FakeHost();
  const chats = new FakeSurfaces();
  const asked: string[][] = [];
  const backend = {
    pane: async (args: string[]) => {
      asked.push(args);
      return args.includes("--wait") ? { ok: true, unchanged: true } : { ok: true, items: [], more: false, stamp: "s1" };
    },
  } as unknown as Backend;
  const quietDash = {
    opened() {}, state: () => state, refresh: async () => undefined, pollHost: async () => undefined, setActionError() {}, setActionInfo() {},
    onState: none, onLive: none, liveHook: false,
  } as unknown as Dashboard;
  const panes = new ChatPanes(fake, backend, quietDash, chats, { canMoveToClaudeCode: () => false } as unknown as Actions, new FakeTerminals(), new FakeEditor());
  try {
    const row = state.status!.groups.flatMap((g) => g.sessions).find((s) => s.state !== "waiting")!;
    panes.open(chatRefOf(row));
    const surface = chats.opened[0];
    surface.say({ type: "ready" });
    await turns();
    const before = { posts: surface.posts.length, asked: asked.length };
    for (const m of said) surface.say(m);
    await turns();
    assert.deepEqual({ posts: surface.posts.length, asked: asked.length }, before);
    assert.deepEqual(Object.values(fake.recorded).map((r) => (Array.isArray(r) ? r.length : r)).filter((n) => n !== 0), [], "the host asked nothing");
  } finally {
    panes.dispose();
  }
});
