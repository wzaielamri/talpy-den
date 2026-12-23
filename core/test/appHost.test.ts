// The app's host (core/src/app/appHost.ts): HostServices for the app, on a FakeShell and a desktop's notifications a
// test answers. Where each dialog and notification goes: the window you look at, else the desktop, else the dashboard;
// what an app page asks of it; its focus and use; what it says of itself. Nothing here starts a process: the files it
// writes are in the test environment.

import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as path from "node:path";
import { test } from "node:test";
import { AppHost } from "../src/app/appHost";
import { AreaKeeper } from "../src/app/areaState";
import type { AppTheme } from "../src/app/followTheme";
import { appActions, runAppCommand } from "../src/app/commands";
import { type AppDesktop, defaultFor, descriptionFor, SETTINGS } from "../src/app/schema";
import { SettingsFile } from "../src/app/settingsFile";
import { StateFile } from "../src/app/stateFile";
import { Emitter } from "../src/events";
import { Notifier } from "../src/notify";
import { isKde } from "../src/platform/linux/desktop";
import type { NoticeShown } from "../src/platform/linux/notifications";
import { type AppPageMessage, isAppPageMessage } from "../src/shared/app";
import { type AreaState, type AreaView, EMPTY_AREA } from "../src/shared/area";
import { demoState } from "../src/shared/demo";
import type { DialogPageMessage } from "../src/shared/dialogs";
import type { PaneMessage } from "../src/shared/pane";
import type { Session, WebviewMessage } from "../src/shared/types";
import { FakeLock, FakeNotices, type FakePage, FakeShell } from "./support/fakeShell";
import { testEnvironment, until } from "./support/modes";

const turns = async (n = 5) => {
  for (let i = 0; i < n; i++) await new Promise<void>((done) => setImmediate(done));
};

function setup(desktop?: AppDesktop) {
  const root = fs.mkdtempSync(path.join(testEnvironment().root, "app-"));
  const shell = new FakeShell();
  const notices = new FakeNotices();
  const lock = new FakeLock();
  const logs: string[] = [];
  const settingsFile = path.join(root, "settings.json");
  const settings = new SettingsFile(settingsFile, "app", (m) => void logs.push(m), desktop);
  const state = new StateFile(path.join(root, "app-state.json"), (m) => void logs.push(m));
  const variables = { ...process.env };
  const area = new AreaKeeper(state, (m) => void logs.push(m));
  const host = new AppHost(shell, { settings, state, notifications: notices, lock, variables, area, ...(desktop ? { desktop } : {}) });
  shell.route = (m, from) => host.receive(m, from);
  const dispose = () => {
    host.dispose();
    area.dispose();
    settings.dispose();
  };
  return { shell, notices, lock, host, settings, settingsFile, variables, area, logs, dispose };
}

const action = (title: string) => ({ title });

test("with a window focused, a notification shows in it and its button answers", async () => {
  const { shell, notices, host, dispose } = setup();
  try {
    shell.focus(shell.chat);
    const reply = action("Reply…");
    const open = action("Open");
    const answer = host.message("info", "fix-auth finished — 2m 10s", undefined, reply, open);
    await turns();
    const toast = shell.chat.last("message");
    assert.deepEqual(toast, { kind: "message", id: toast.id, level: "info", text: "fix-auth finished — 2m 10s", modal: false, actions: ["Reply…", "Open"] });
    shell.chat.say({ type: "dialogAnswer", id: toast.id, index: 1 });
    assert.equal(await answer, open, "the caller's own action");
    assert.deepEqual(notices.shown, [], "nothing on the desktop");
    assert.deepEqual([shell.dashboard.posts, shell.recorded.dashboardTargets], [[], []]);
  } finally {
    dispose();
  }
});

// The app's window keys (Ctrl+W, Ctrl+Tab) ask whether a modal box of the host's is open on a window's page: it is
// from when the box shows there till it's answered, and on no other page
test("a modal message box on a page: the host says so for that page alone, till it's answered", async () => {
  const { shell, host, dispose } = setup();
  try {
    shell.focus(shell.chat);
    void host.message("info", "fix-auth finished");
    await turns();
    assert.deepEqual([host.modalOpen(shell.chat), host.modalOpen(shell.dashboard)], [false, false], "a toast holds nothing");
    const stop = host.message("warning", "Stop the chat?", { modal: true }, "Stop");
    await turns();
    assert.deepEqual([host.modalOpen(shell.chat), host.modalOpen(shell.dashboard)], [true, false]);
    shell.chat.say({ type: "dialogAnswer", id: shell.chat.last("message").id, index: 0 });
    assert.equal(await stop, "Stop");
    assert.equal(host.modalOpen(shell.chat), false);
  } finally {
    dispose();
  }
});

test("with none focused, it goes to the desktop and its action answers", async () => {
  const { shell, notices, host, dispose } = setup();
  try {
    const [allow, deny, open] = ["Allow once", "Deny", "Open"].map(action);
    notices.answer = () => 1;
    // (the chat's title, given apart: the summary, whatever it holds)
    const text = "fix — auth needs your input — Bash: npm test";
    assert.equal(await host.message("warning", text, { title: "fix — auth needs your input" }, allow, deny, open), deny);
    assert.deepEqual(notices.shown, [{ summary: "fix — auth needs your input", body: "Bash: npm test", actions: ["Allow once", "Deny", "Open"], expireMs: 18000 }],
      "gone after VS Code's time for a warning's toast");
    // (no title: Talpy Den's, and all of the text, never cut at a ` — ` it holds)
    notices.answer = () => 0;
    assert.equal(await host.message("info", "The Recap — your week", undefined, "Open the Recap"), "Open the Recap");
    assert.deepEqual(notices.shown[1], { summary: "Talpy Den", body: "The Recap — your week", actions: ["Open the Recap"], expireMs: 15000 });
    notices.answer = () => 5; // (an index no action has: none)
    assert.equal(await host.message("error", "Talpy Den: couldn't answer fix-auth: gone", { open: 0 }, "Open"), undefined);
    assert.equal(notices.shown[2].expireMs, 0, "an error with actions is sticky, as VS Code's toast");
    assert.deepEqual([notices.shown[0].open, notices.shown[1].open, notices.shown[2].open], [undefined, undefined, 0],
      "a click on it is the action given as Talpy Den's own Open, none by its name alone");
    notices.answer = () => null;
    await host.message("error", "fix-auth failed");
    assert.equal(notices.shown[3].expireMs, 20000, "an error with no action goes after its time");
    assert.deepEqual([shell.chat.posts, shell.dashboard.posts, shell.recorded.dashboardTargets], [[], [], []], "no page asked");
  } finally {
    dispose();
  }
});

// A Notifier's flow on AppHost: its notification answered Reply… on the desktop (a server with no reply field of its
// own), then its input box, which shows in the dashboard brought up (no window had the focus)
test("Reply… from the desktop: the input shows in the dashboard, brought up", async () => {
  const { shell, notices, host, dispose } = setup();
  const notifier = new Notifier(host, { sound() {}, codeDir: path.join(testEnvironment().root, "no-core", "code") } as never, () => undefined);
  try {
    const replies: string[] = [];
    notifier.panes = { reply: async (_chat: unknown, text: string) => (replies.push(text), { ok: true, message: "" }) } as never;
    notices.answer = (n) => n.actions.indexOf("Reply…");
    const s = { ...demoState(Date.now()).status!.groups[0].sessions[0], state: "idle", name: "fix-auth", permission: null } as unknown as Session;
    notifier.handle({ notices: [{ key: s.key, kind: "done", title: "fix-auth finished", body: "2m 10s", session: s }], petEvents: [], sound: "", finished: [] });
    assert.ok(await until(() => shell.dashboard.dialogs("input").length === 1, 5000), "the input box shows");
    assert.deepEqual(notices.shown, [{
      summary: "fix-auth finished", body: "2m 10s", actions: ["Reply…", "Open"], expireMs: 15000, key: s.key, open: 1,
      reply: { placeholder: "Reply to fix-auth…", submit: "Send", instead: 0 },
    }], "(no pose: the pictures aren't there)");
    assert.deepEqual(shell.recorded.dashboardTargets, [true], "the dashboard, brought up");
    const input = shell.dashboard.last("input");
    assert.equal(input.title, "Reply to fix-auth");
    shell.dashboard.say({ type: "dialogAnswer", id: input.id, value: "go on" });
    assert.ok(await until(() => replies.length === 1, 5000));
    assert.deepEqual(replies, ["go on"]);
  } finally {
    notifier.dispose();
    dispose();
  }
});

// A chat's notification (notice): in the window you look at, the toast message shows there (VS Code's: no reply field,
// nothing replaced), and the desktop's of its key closed; with no window focused, the desktop's with its key, pose and
// reply field (in place of Reply…); unshown, the dashboard's toast
test("a focused page gets the toast; no focused window, the desktop with key, icon and reply", async () => {
  const { shell, notices, host, dispose } = setup();
  try {
    const request = {
      key: "/fix-auth", kind: "done" as const, level: "info" as const, title: "fix-auth finished", text: "fix-auth finished — Took 2m", actions: ["Reply…", "Open"], open: 1,
      icon: "/opt/talpy-den/resources/core/pets/notify-trophy.svg", reply: { placeholder: "Reply to fix-auth…", submit: "Send", instead: 0 },
    };
    shell.focus(shell.chat);
    const inWindow = host.notice(request);
    await turns();
    const toast = shell.chat.last("message");
    assert.deepEqual(toast, { kind: "message", id: toast.id, level: "info", text: "fix-auth finished — Took 2m", modal: false, actions: ["Reply…", "Open"] });
    shell.chat.say({ type: "dialogAnswer", id: toast.id, index: 1 });
    assert.deepEqual(await inWindow, { action: 1 });
    assert.deepEqual([notices.shown, notices.closed], [[], ["/fix-auth"]], "not on the desktop, and the desktop's of its chat closed");
    // none focused: the desktop's
    shell.focus(undefined);
    notices.answer = () => ({ reply: "go on" });
    assert.deepEqual(await host.notice(request), { reply: "go on" });
    assert.deepEqual(notices.shown, [{
      summary: "fix-auth finished", body: "Took 2m", actions: ["Reply…", "Open"], expireMs: 15000, key: "/fix-auth", open: 1,
      icon: "/opt/talpy-den/resources/core/pets/notify-trophy.svg", reply: { placeholder: "Reply to fix-auth…", submit: "Send", instead: 0 },
    }]);
    notices.answer = () => 1;
    assert.deepEqual(await host.notice({ ...request, icon: null, reply: undefined, title: "", open: undefined }), { action: 1 });
    assert.deepEqual(notices.shown[1], { summary: "Talpy Den", body: "fix-auth finished — Took 2m", actions: ["Reply…", "Open"], expireMs: 15000, key: "/fix-auth" },
      "no title: Talpy Den's; no pose, no reply field");
    notices.answer = () => 7; // (an action it doesn't have: none)
    assert.equal(await host.notice(request), null);
    // (the field in place of the action the request marks, never one told by its title: an agent's "Reply…" stays)
    notices.answer = () => null;
    await host.notice({ ...request, actions: ["Reply…", "Reply…", "Open"], open: 2, reply: { ...request.reply, instead: 1 } });
    await host.notice({ ...request, reply: { ...request.reply, instead: 5 } });
    assert.deepEqual(notices.shown.slice(-2).map((n) => n.reply?.instead), [1, undefined]);
    host.withdraw("/fix-auth");
    assert.deepEqual(notices.closed, ["/fix-auth", "/fix-auth"]);
    // no notification server: the dashboard's toast, its button the answer
    notices.answer = () => "unshown";
    const unshown = host.notice(request);
    await turns();
    const quiet = shell.dashboard.last("message");
    shell.dashboard.say({ type: "dialogAnswer", id: quiet.id, index: 0 });
    assert.deepEqual(await unshown, { action: 0 });
  } finally {
    dispose();
  }
});

// A waiting chat's notice shown in a window (the one you look at, or the dashboard while a window of the app has the
// focus) is withdrawn with the desktop's once its chat no longer waits: answered in its chat, its row or elsewhere, its
// buttons gone with it. Another chat's stays
test("withdrawn: a waiting chat's notice in a window closes too, the desktop's of its key closed; another chat's stays", async () => {
  const { shell, notices, host, dispose } = setup();
  try {
    const ask = (key: string) => host.notice({ key, kind: "waiting", level: "warning", title: `${key} asks for a permission`, text: `${key} asks — rm -rf build/`,
                                               actions: ["Allow once", "Always allow", "Reject…", "Open"], icon: null, agent: true });
    shell.focus(shell.chat);
    const first = ask("gemini/a");
    const other = ask("gemini/b");
    shell.focus("no page");
    const quiet = ask("gemini/a");
    await turns();
    const [a, b] = shell.chat.dialogs("message");
    const onDashboard = shell.dashboard.last("message");
    host.withdraw("gemini/a");
    const within = <T>(p: Promise<T>) => Promise.race([p, new Promise<string>((done) => setTimeout(() => done("still open"), 2000))]);
    assert.deepEqual(await within(first), null, "answered as dismissed");
    assert.deepEqual(await within(quiet), null);
    assert.ok(shell.chat.posts.some((m) => m.type === "dialogClose" && m.id === a.id), "the window told to close it");
    assert.ok(shell.dashboard.posts.some((m) => m.type === "dialogClose" && m.id === onDashboard.id));
    assert.ok(!shell.chat.posts.some((m) => m.type === "dialogClose" && m.id === b.id), "another chat's stays");
    assert.deepEqual(notices.closed.filter((k) => k === "gemini/a").length, 3, "the desktop's closed as each showed, and as it's withdrawn");
    shell.chat.say({ type: "dialogAnswer", id: b.id, index: 0 });
    assert.deepEqual(await other, { action: 0 });
    host.withdraw("gemini/b"); // (answered already: nothing left to close)
  } finally {
    dispose();
  }
});

// One notification a chat in a window too, as on the desktop: the next one (its next prompt, or that it's done) closes
// the one before, whose buttons answer a prompt that's over
test("a chat's next notice closes the one of its last prompt still open in a window, wherever the next shows", async () => {
  const { shell, notices, host, dispose } = setup();
  try {
    const tell = (key: string, kind: "waiting" | "done", text: string) => host.notice({ key, kind, level: "warning", title: key, text, actions: ["Allow once", "Open"], icon: null });
    shell.focus(shell.chat);
    const first = tell("fix", "waiting", "fix: npm run a");
    void tell("other", "waiting", "other: ls");
    const second = tell("fix", "waiting", "fix: npm run b");
    await turns();
    const within = <T>(p: Promise<T>) => Promise.race([p, new Promise<string>((done) => setTimeout(() => done("still open"), 2000))]);
    const [a, , b] = shell.chat.dialogs("message");
    assert.deepEqual([shell.chat.closes(a.id), shell.chat.closes(b.id), await within(first)], [1, 0, null], "the first one's prompt is over");
    void tell("fix", "done", "fix finished");
    await turns();
    assert.deepEqual([shell.chat.closes(b.id), await within(second)], [1, null], "a done one too");
    const [, , , done] = shell.chat.dialogs("message");
    shell.focus(undefined);
    void tell("fix", "waiting", "fix: npm run c");
    await turns();
    assert.deepEqual([shell.chat.closes(done.id), notices.shown.length], [1, 1], "the next on the desktop: the window's goes");
    assert.equal(shell.chat.dialogs("message").filter((d) => shell.chat.closes(d.id)).length, 3, "another chat's stays");
  } finally {
    dispose();
  }
});

// No notification server: a waiting chat's notice shows on the dashboard in the desktop's place, and is withdrawn as
// one in a window is. Withdrawn while the desktop was still being tried, it never shows there
test("withdrawn: a waiting chat's notice on the dashboard in the desktop's place closes too, and one withdrawn before it showed never shows", async () => {
  const { shell, notices, host, dispose } = setup();
  try {
    const ask = (key: string) => host.notice({ key, kind: "waiting", level: "warning", title: `${key} asks for a permission`, text: `${key} asks — rm -rf build/`,
                                               actions: ["Allow once", "Always allow", "Reject…", "Open"], icon: null, agent: true });
    const within = <T>(p: Promise<T>) => Promise.race([p, new Promise<string>((done) => setTimeout(() => done("still open"), 2000))]);
    notices.answer = () => "unshown";
    const asked = ask("gemini/a");
    await turns();
    const toast = shell.dashboard.last("message");
    assert.deepEqual(toast.actions, ["Allow once", "Always allow", "Reject…", "Open"]);
    host.withdraw("gemini/a");
    assert.deepEqual(await within(asked), null, "answered as dismissed");
    assert.ok(shell.dashboard.posts.some((m) => m.type === "dialogClose" && m.id === toast.id), "the dashboard told to close it");
    // (the desktop still trying: withdrawn meanwhile, nothing shows once it says it can't)
    let unshown = (_: "unshown") => undefined as void;
    notices.answer = () => new Promise((done) => void (unshown = done));
    const late = ask("gemini/b");
    await turns();
    const before = shell.dashboard.dialogs("message").length;
    host.withdraw("gemini/b");
    unshown("unshown");
    assert.deepEqual(await within(late), null);
    await turns();
    assert.equal(shell.dashboard.dialogs("message").length, before, "no toast for it");
  } finally {
    dispose();
  }
});

// The desktop still trying a chat's notice when a window of the app takes the focus and a newer notice of that chat
// shows there: once the desktop says it can't, the older one never shows on the dashboard. One toast, the newer
test("replaced in a window while the desktop was still being tried: only the newer notice shows, never the older on the dashboard", async () => {
  const { shell, notices, host, dispose } = setup();
  try {
    const ask = (key: string, text: string) => host.notice({ key, kind: "waiting", level: "warning", title: `${key} asks for a permission`, text,
                                                             actions: ["Allow once", "Reject…", "Open"], icon: null, agent: true });
    const within = <T>(p: Promise<T>) => Promise.race([p, new Promise<string>((done) => setTimeout(() => done("still open"), 2000))]);
    let unshown = (_: "unshown") => undefined as void;
    notices.answer = () => new Promise((done) => void (unshown = done));
    const older = ask("gemini/a", "gemini/a asks — rm -rf build/");
    await turns();
    assert.equal(notices.shown.length, 1, "the desktop asked");
    shell.focus(shell.chat);
    const newer = ask("gemini/a", "gemini/a asks — git push --force");
    await turns();
    unshown("unshown");
    assert.deepEqual(await within(older), null, "the older one answered as dismissed");
    await turns();
    assert.deepEqual(shell.dashboard.dialogs("message").length, 0, "nothing on the dashboard");
    const [toast, ...more] = shell.chat.dialogs("message");
    assert.deepEqual([toast.text, more.length], ["gemini/a asks — git push --force", 0], "the newer one alone, in the window");
    shell.chat.say({ type: "dialogAnswer", id: toast.id, index: 0 });
    assert.deepEqual(await newer, { action: 0 });
  } finally {
    dispose();
  }
});

// Another agent's chat's waiting notification still open on the desktop as the app quits: closed then, by a close that
// outlives the app (its buttons would answer nothing; the core tells of that chat itself from then on,
// service/agentNotices.ts). Claude's chat's, and an agent's one answered or withdrawn, are left as they are
test("as the app quits, another agent's waiting notification still open is closed; Claude's isn't", async () => {
  const { shell, notices, host, dispose } = setup();
  const answers = new Map<string, (a: NoticeShown) => void>();
  notices.answer = (n) => new Promise((done) => void answers.set(n.key!, done)); // (open till answered)
  shell.focus(undefined);
  const ask = (key: string, agent: boolean) => void host.notice({
    key, kind: "waiting", level: "warning", title: `${key} asks for a permission`, text: `${key} asks for a permission — Run it?`, actions: ["Allow", "Deny"],
    icon: null, ...(agent ? { agent: true as const } : {}),
  });
  ask("gemini/open", true);
  ask("claude/open", false);
  ask("gemini/answered", true);
  ask("gemini/withdrawn", true);
  await turns();
  answers.get("gemini/answered")!(0);
  host.withdraw("gemini/withdrawn");
  await turns();
  dispose();
  assert.deepEqual(notices.closed, ["gemini/withdrawn", "gemini/open (at exit)"]);
});

test("a window of the app focused with no page (one still loading): the toast goes to the dashboard, not brought up", async () => {
  const { shell, notices, host, dispose } = setup();
  try {
    shell.focus("no page");
    const answer = host.message("info", "fix-auth finished — 2m 10s", undefined, "Open");
    await turns();
    const toast = shell.dashboard.last("message");
    assert.equal(toast.modal, false);
    assert.deepEqual([shell.recorded.dashboardTargets, notices.shown], [[false], []], "the app has the focus: not the desktop");
    shell.dashboard.say({ type: "dialogAnswer", id: toast.id, index: 0 });
    assert.equal(await answer, "Open");
  } finally {
    dispose();
  }
});

test('no notification server ("unshown"): a toast in the dashboard, which isn\'t brought up', async () => {
  const { shell, notices, host, dispose } = setup();
  try {
    notices.answer = () => "unshown";
    const answer = host.message("warning", "fix-auth needs your input — Bash: npm test", undefined, "Allow once", "Deny");
    await turns();
    assert.equal(notices.shown.length, 1, "the desktop was tried first");
    const toast = shell.dashboard.last("message");
    assert.deepEqual(toast, { kind: "message", id: toast.id, level: "warning", text: "fix-auth needs your input — Bash: npm test", modal: false, actions: ["Allow once", "Deny"] });
    assert.deepEqual(shell.recorded.dashboardTargets, [false], "not brought up: it's there when the dashboard is opened");
    assert.equal(shell.focused, false);
    shell.dashboard.say({ type: "dialogAnswer", id: toast.id, index: 0 });
    assert.equal(await answer, "Allow once");
  } finally {
    dispose();
  }
});

test("closed or expired: null, and AppHost shows no toast for it", async () => {
  const { shell, notices, host, dispose } = setup();
  try {
    notices.answer = () => null;
    const answer = host.message("info", "fix-auth finished — 2m 10s", undefined, "Reply…", "Open");
    await turns();
    assert.deepEqual([shell.dashboard.posts, shell.chat.posts, shell.recorded.dashboardTargets], [[], [], []]);
    assert.equal(await answer, undefined);
  } finally {
    dispose();
  }
});

test("a modal message always shows in a window", async () => {
  const { shell, notices, host, dispose } = setup();
  try {
    // none focused: the dashboard's, brought up
    const answer = host.message("warning", "Delete fix-auth?", { modal: true, detail: "It goes to the Trash" }, "Delete");
    await turns();
    const modal = shell.dashboard.last("message");
    assert.deepEqual(modal, { kind: "message", id: modal.id, level: "warning", text: "Delete fix-auth?", detail: "It goes to the Trash", modal: true, actions: ["Delete"] });
    assert.deepEqual(shell.recorded.dashboardTargets, [true]);
    shell.dashboard.say({ type: "dialogAnswer", id: modal.id, index: null });
    assert.equal(await answer, undefined, "Escape");
    // a chat window focused: there
    shell.focus(shell.chat);
    const again = host.message("info", "Move fix-auth to Claude Code?", { modal: true }, "Move");
    await turns();
    const there = shell.chat.last("message");
    assert.equal(there.modal, true);
    shell.chat.say({ type: "dialogAnswer", id: there.id, index: 0 });
    assert.equal(await again, "Move");
    assert.deepEqual(notices.shown, [], "never the desktop");
  } finally {
    dispose();
  }
});

test("picks, inputs and quick picks show in the focused window, else the dashboard brought up", async () => {
  const { shell, host, dispose } = setup();
  try {
    shell.focus(shell.chat);
    const items = [{ label: "One" }, { label: "Two" }];
    const picked = host.pick(items, { title: "Pick" });
    await turns();
    const pick = shell.chat.last("pick");
    shell.chat.say({ type: "dialogAnswer", id: pick.id, index: 1 });
    assert.equal(await picked, items[1]);
    shell.focus(undefined);
    const many = host.pickMany(items);
    await turns();
    const ticks = shell.dashboard.last("pick");
    assert.equal(ticks.many, true);
    // (an answer from a page the dialog isn't on: not its answer)
    shell.chat.say({ type: "dialogAnswer", id: ticks.id, indices: [0] });
    shell.dashboard.say({ type: "dialogAnswer", id: ticks.id, indices: [0, 1] });
    assert.deepEqual(await many, items);
    shell.focus(undefined);
    const list = host.quickPick<{ label: string }>({ title: "Find a Chat" });
    list.items = items;
    let accepted = 0;
    list.onDidAccept(() => void accepted++);
    list.show();
    await turns();
    const live = shell.dashboard.last("pick");
    assert.equal(live.live, true);
    shell.dashboard.say({ type: "dialogAnswer", id: live.id, indices: [0] });
    assert.equal(accepted, 1);
    list.dispose();
    assert.deepEqual(shell.recorded.dashboardTargets, [true, true]);
  } finally {
    dispose();
  }
});

test("a page that reloads: its open dialogs are answered as Escape would, and it takes new ones", async () => {
  const { shell, host, dispose } = setup();
  try {
    shell.focus(shell.chat);
    const typed = host.input({ title: "Reply to fix-auth" });
    const picked = host.pick([{ label: "One" }]);
    const list = host.quickPick({ title: "Find a Chat" });
    let hidden = 0;
    list.onDidHide(() => void hidden++);
    list.show();
    await turns();
    shell.chat.reload();
    assert.deepEqual([await typed, await picked, hidden], [undefined, undefined, 1]);
    const again = host.input({ title: "Reply to fix-auth" });
    await turns();
    const input = shell.chat.last("input");
    shell.chat.say({ type: "dialogAnswer", id: input.id, value: "go on" });
    assert.equal(await again, "go on", "the page reloaded takes new dialogs");
    list.dispose();
  } finally {
    dispose();
  }
});

test("statusMessage and progress show in the focused window; with none, the status is only logged and the task runs", async () => {
  const { shell, host, dispose } = setup();
  try {
    host.statusMessage("$(check) The card is copied", 3000);
    let ran = false;
    assert.equal(await host.progress({ where: "notification", title: "Moving fix-auth" }, async () => ((ran = true), 7)), 7);
    await turns();
    assert.equal(ran, true);
    assert.deepEqual([shell.dashboard.posts, shell.recorded.dashboardTargets], [[], []], "nothing shown");
    assert.deepEqual(shell.recorded.logs, ["info: $(check) The card is copied"]);
    shell.focus(shell.chat);
    host.statusMessage("Copied", 3000);
    await turns();
    assert.equal(shell.chat.last("status").text, "Copied");
  } finally {
    dispose();
  }
});

test("openExternal opens http and https only", async () => {
  const { shell, host, dispose } = setup();
  try {
    assert.equal(await host.openExternal("https://claude.ai/settings/usage"), true);
    for (const url of ["javascript:alert(1)", "file:///etc/passwd", "vscode://x", "/rel"]) assert.equal(await host.openExternal(url), false, url);
    assert.deepEqual(shell.recorded.urls, ["https://claude.ai/settings/usage"]);
    const said = shell.recorded.logs.join("\n");
    assert.match(said, /javascript:/);
    assert.match(said, /file:/);
    assert.doesNotMatch(said, /alert|passwd|\/\/x|rel/, "by its scheme only");
  } finally {
    dispose();
  }
});

test("the shell's: the clipboard, files, the file dialog; the dashboard's: settings and the view; no window to reload", async () => {
  const { shell, host, dispose } = setup();
  try {
    await host.clipboard.write("npm test");
    assert.equal(await host.clipboard.read(), "npm test");
    assert.deepEqual([await host.openFile("/tmp/picture.png"), await host.openInApp("/tmp/demo.mp4")], [true, true]);
    await host.revealFile("/tmp/plan.md");
    assert.deepEqual([shell.recorded.paths, shell.recorded.revealed], [["/tmp/picture.png", "/tmp/demo.mp4"], ["/tmp/plan.md"]]);
    shell.answer.choose = () => ["/tmp/a"];
    assert.deepEqual(await host.choose({ kind: "folder" }), ["/tmp/a"]);
    await host.openSettings("talpyDen.oldChats");
    await host.showView();
    assert.deepEqual(shell.recorded.shown, [{ what: "settings", key: "talpyDen.oldChats" }, undefined]);
    await host.reloadWindow();
    assert.ok(shell.recorded.logs.some((l) => l.includes("nothing to reload in the app")));
  } finally {
    dispose();
  }
});

test("focus: onDidChange before onDidChangeUse, and the screen locked makes it not in use", () => {
  const { shell, lock, host, dispose } = setup();
  try {
    const told: string[] = [];
    host.focus.onDidChange((focused) => void told.push(`focus ${focused}`));
    host.focus.onDidChangeUse((inUse) => void told.push(`use ${inUse}`));
    assert.deepEqual([host.focus.focused, host.focus.inUse], [false, true], "in the tray, unlocked: you're there");
    shell.focus(shell.dashboard);
    assert.deepEqual(told, ["focus true", "use true"]);
    shell.focus(shell.chat); // (from one of its windows to another: still focused)
    assert.deepEqual(told.slice(2), ["use true"]);
    shell.focus(undefined);
    assert.deepEqual(told.slice(3), ["focus false", "use true"]);
    lock.set(true);
    assert.deepEqual([host.focus.inUse, told.slice(5)], [false, ["use false"]], "locked: away");
    lock.set(false);
    assert.deepEqual([host.focus.inUse, told.slice(6)], [true, ["use true"]]);
  } finally {
    dispose();
  }
});

test("an app page's setting reaches the settings file; an invalid one is refused with why", async () => {
  const { shell, settings, settingsFile, dispose } = setup();
  try {
    const told = () => shell.recorded.posts.flatMap((m) => (m.type === "appSettings" ? [m] : []));
    shell.dashboard.say({ type: "appSetting", key: "recentChats", value: 7 });
    assert.ok(await until(() => fs.existsSync(settingsFile), 5000));
    assert.equal(settings.get("recentChats", 5), 7);
    await turns();
    assert.equal(told().length, 1, "every page told the change, once");
    shell.dashboard.say({ type: "appSetting", key: "recentChats", value: 99 });
    await turns();
    assert.deepEqual(JSON.parse(fs.readFileSync(settingsFile, "utf8")), { recentChats: 7 }, "nothing written");
    assert.equal(told().length, 2);
    const refusal = told()[1];
    assert.deepEqual(refusal.problems, { recentChats: "recentChats must be at most 20" });
    assert.equal(refusal.values.recentChats, 7);
    assert.deepEqual(refusal.set, ["recentChats"]);
    assert.equal(refusal.broken, null);
    assert.ok(refusal.settings.every((s) => !s.clients || s.clients.includes("app")), "the app's settings");
    // undefined: back to the default
    shell.dashboard.say({ type: "appSetting", key: "recentChats", value: undefined });
    assert.ok(await until(() => !("recentChats" in JSON.parse(fs.readFileSync(settingsFile, "utf8"))), 5000));
    await turns();
    const reset = told().length;
    // a key that isn't one of the app's settings: refused (both said at once: one post says both)
    shell.dashboard.say({ type: "appSetting", key: "chatPlace", value: "tab" });
    shell.dashboard.say({ type: "appSetting", key: "noSuchSetting", value: 1 });
    await turns();
    const refused = told().slice(reset);
    assert.deepEqual(refused.map((p) => Object.keys(p.problems).sort()), [["chatPlace", "noSuchSetting"]]);
    assert.deepEqual(JSON.parse(fs.readFileSync(settingsFile, "utf8")), {});
  } finally {
    dispose();
  }
});

// The settings page's rows follow the file: each page of the app's is told them as it opens (what's posted to a page
// still loading waits for it), and every page again after each change, the file's (another program's edit; the file
// broken, or fixed) or a page's
test("appSettings: to each page as it opens, and to every page after each change, the file's or a page's", async () => {
  const { shell, settingsFile, variables, dispose } = setup();
  try {
    const told = () => shell.recorded.posts.flatMap((m) => (m.type === "appSettings" ? [m] : []));
    const pageTold = (page: FakePage) => page.posts.flatMap((m) => (m.type === "appSettings" ? [m] : []));
    shell.open(shell.dashboard);
    shell.open(shell.chat);
    assert.deepEqual([pageTold(shell.dashboard).length, pageTold(shell.chat).length], [1, 1], "each page, as it opens");
    const first = pageTold(shell.dashboard)[0];
    assert.deepEqual([first.values.recentChats, first.set, first.broken, first.problems], [5, [], null, {}]);
    assert.deepEqual(first.settings.map((s) => s.key), SETTINGS.filter((s) => !s.hidden && !s.ownPage && (!s.clients || s.clients.includes("app")) && (!s.kdeOnly || isKde(variables)))
      .map((s) => s.key));
    // another program's edit
    fs.writeFileSync(settingsFile, JSON.stringify({ recentChats: 9 }));
    assert.ok(await until(() => told().some((m) => m.values.recentChats === 9), 5000), "the edit, told");
    assert.deepEqual(told().at(-1)!.set, ["recentChats"]);
    fs.writeFileSync(settingsFile, "{}");
    assert.ok(await until(() => told().at(-1)?.values.recentChats === 5, 5000), "the edit taken back, told");
    // the file broken (no value of it changes): told why, and a page's change refused, the file left as it is
    fs.writeFileSync(settingsFile, "{");
    assert.ok(await until(() => told().at(-1)?.broken != null, 5000), "the file broken, told");
    assert.match(told().at(-1)!.broken!, /isn't JSON/);
    assert.equal(told().at(-1)!.values.recentChats, 5, "the defaults, while it is");
    const before = told().length;
    shell.dashboard.say({ type: "appSetting", key: "suggestReplies", value: false });
    await turns();
    assert.match(told()[before]?.problems.suggestReplies ?? "", /isn't JSON/);
    assert.equal(fs.readFileSync(settingsFile, "utf8"), "{");
    // fixed
    fs.writeFileSync(settingsFile, "{}");
    assert.ok(await until(() => told().at(-1)?.broken === null, 5000), "the file fixed, told");
  } finally {
    dispose();
  }
});

// Keyboard answers are Plasma's global shortcuts: the row is listed on KDE only (the page shows only the
// rows it's told). Its value is the desktop's: never sent with the file's (the page asks the session: settingRows.ts),
// never set, even written into the file by hand, and a page's value for it, or its reset, is refused
test("a kdeOnly row isn't listed off KDE, and a system row's value isn't sent", async () => {
  for (const desktop of ["KDE", "GNOME", "ubuntu:GNOME", ""]) {
    const { shell, settingsFile, variables, dispose } = setup();
    try {
      variables.XDG_CURRENT_DESKTOP = desktop;
      fs.writeFileSync(settingsFile, JSON.stringify({ keyboardAnswers: true, phoneWhileAway: true }));
      shell.open(shell.dashboard);
      const told = shell.dashboard.posts.flatMap((m) => (m.type === "appSettings" ? [m] : []))[0];
      const keys = told.settings.map((s) => s.key);
      assert.equal(keys.includes("keyboardAnswers"), desktop === "KDE", `${desktop || "none"}: keyboard answers listed on KDE only`);
      for (const key of ["phoneWhileAway", "phoneFinished", "phoneDevice", "shortcutGoesToChat", "shortcutTalpyChat", "shortcutKey"])
        assert.ok(keys.includes(key), `${key}: on every desktop`);
      assert.equal("keyboardAnswers" in told.values, false, "no value of the file's sent");
      assert.deepEqual(told.set, ["phoneWhileAway"], "a system row is never set");
      assert.equal(told.values.phoneWhileAway, true);
      if (desktop !== "KDE") continue;
      const before = shell.recorded.posts.filter((m) => m.type === "appSettings").length;
      shell.dashboard.say({ type: "appSetting", key: "keyboardAnswers", value: false });
      shell.dashboard.say({ type: "appSetting", key: "keyboardAnswers", value: undefined });
      await turns();
      const refusal = shell.recorded.posts.filter((m) => m.type === "appSettings").slice(before);
      assert.deepEqual(refusal.map((m) => m.type === "appSettings" && m.problems), [{ keyboardAnswers: "keyboardAnswers isn't kept in the settings file: it's the desktop's" }]);
      assert.deepEqual(JSON.parse(fs.readFileSync(settingsFile, "utf8")), { keyboardAnswers: true, phoneWhileAway: true }, "the file as it was");
    } finally {
      dispose();
    }
  }
});

// GNOME with Wayland (schema.ts specIn): Shortcut key is none unless set, on the page too (its default, its words), so
// Ctrl+Alt+Shift+C entered there is written (it's no default there: GNOME asks only once you've picked a key), and a
// reset leaves none; elsewhere it's the default, so entered it's a reset
test("on GNOME with Wayland, Shortcut key is none unless set, and Ctrl+Alt+Shift+C entered on the page is written", async () => {
  for (const gnomeWayland of [true, false]) {
    const { shell, settings, settingsFile, dispose } = setup({ gnomeWayland });
    try {
      const file = () => (fs.existsSync(settingsFile) ? JSON.parse(fs.readFileSync(settingsFile, "utf8")) as Record<string, unknown> : {});
      const told = () => shell.recorded.posts.flatMap((m) => (m.type === "appSettings" ? [m] : []));
      shell.open(shell.dashboard);
      const first = shell.dashboard.posts.flatMap((m) => (m.type === "appSettings" ? [m] : []))[0];
      const spec = first.settings.find((s) => s.key === "shortcutKey")!;
      const none = gnomeWayland ? "" : "Ctrl+Alt+Shift+C";
      assert.equal(first.values.shortcutKey, none, `${gnomeWayland}: the value shown`);
      assert.equal(defaultFor(spec, "app"), none, "the page's default (its Reset)");
      assert.match(descriptionFor(spec, "app"), gnomeWayland ? /^The global shortcut's key.*On GNOME with Wayland, there's none until you enter one here: GNOME then asks you to allow it \(Add Keyboard Shortcuts\)/
        : /On Plasma with Wayland, Plasma asks you once/);
      shell.dashboard.say({ type: "appSetting", key: "shortcutKey", value: "Ctrl+Alt+Shift+C" });
      await turns();
      assert.ok(await until(() => told().length >= 1, 5000));
      assert.deepEqual(file(), gnomeWayland ? { shortcutKey: "Ctrl+Alt+Shift+C" } : {}, "written on GNOME; elsewhere the default, a reset");
      assert.equal(settings.get("shortcutKey", undefined), "Ctrl+Alt+Shift+C");
      assert.deepEqual(told().at(-1)!.set, gnomeWayland ? ["shortcutKey"] : []);
      shell.dashboard.say({ type: "appSetting", key: "shortcutKey", value: undefined });
      assert.ok(await until(() => !("shortcutKey" in file()), 5000));
      assert.equal(settings.get("shortcutKey", undefined), none, "reset: none on GNOME");
    } finally {
      dispose();
    }
  }
});

// The app's colours (followTheme.ts ThemeFollower): the theme they follow goes to each page as it opens, and to
// every page on each change, so the settings page says which it is
test("appTheme: to each page as it opens, and to every page on each change", async () => {
  const shell = new FakeShell();
  const root = fs.mkdtempSync(path.join(testEnvironment().root, "app-theme-"));
  const settings = new SettingsFile(path.join(root, "settings.json"), "app", () => undefined);
  const state = new StateFile(path.join(root, "app-state.json"), () => undefined);
  const area = new AreaKeeper(state, () => undefined);
  const changed = new Emitter<AppTheme>();
  const dark: AppTheme = { id: "Dark+", key: "dark-plus", kind: "dark", name: "Dark+", how: "yours", scheme: "dark", file: "/settings.json" };
  const light: AppTheme = { id: "Light+", key: "light-plus", kind: "light", name: "Light+", how: "partner", scheme: "light", partnerOf: "Dark+" };
  const source = { theme: dark, onDidChange: changed.event };
  const host = new AppHost(shell, { settings, state, notifications: new FakeNotices(), lock: new FakeLock(), variables: {}, area, theme: source });
  try {
    const pageTold = (page: FakePage) => page.posts.flatMap((m) => (m.type === "appTheme" ? [m.theme] : []));
    shell.open(shell.dashboard);
    shell.open(shell.chat);
    assert.deepEqual([pageTold(shell.dashboard), pageTold(shell.chat)], [[dark], [dark]], "each page, as it opens");
    source.theme = light;
    changed.fire(light);
    assert.deepEqual(shell.recorded.posts.flatMap((m) => (m.type === "appTheme" ? [m.theme] : [])), [light], "every page, on a change");
    host.dispose();
    changed.fire(dark);
    assert.equal(shell.recorded.posts.filter((m) => m.type === "appTheme").length, 1, "disposed: no more");
  } finally {
    host.dispose();
    area.dispose();
    settings.dispose();
  }
});

// Which keys the file sets is each row's bar and Reset: a key set by hand to its default (no value changes) is told,
// and so is its removal
test("a key set or unset by hand with no value changed: the pages are told which keys the file sets", async () => {
  const { shell, settingsFile, dispose } = setup();
  try {
    const told = () => shell.recorded.posts.flatMap((m) => (m.type === "appSettings" ? [m] : []));
    fs.writeFileSync(settingsFile, JSON.stringify({ suggestReplies: true }));
    assert.ok(await until(() => told().at(-1)?.set.includes("suggestReplies") === true, 5000), "set by hand, to its default");
    assert.equal(told().at(-1)!.values.suggestReplies, true);
    fs.writeFileSync(settingsFile, "{}");
    assert.ok(await until(() => told().at(-1)?.set.length === 0, 5000), "unset by hand");
  } finally {
    dispose();
  }
});

// As VS Code's Settings editor: a value set back to its default (the same value, ===) resets the setting, so the file
// doesn't keep it; a list ([] is never === the default []) is written as it is
test("a value set back to its default resets the setting, as VS Code's Settings editor does", async () => {
  const { shell, settingsFile, dispose } = setup();
  try {
    const file = () => (fs.existsSync(settingsFile) ? JSON.parse(fs.readFileSync(settingsFile, "utf8")) as Record<string, unknown> : {});
    shell.dashboard.say({ type: "appSetting", key: "suggestReplies", value: false });
    assert.ok(await until(() => file().suggestReplies === false, 5000));
    shell.dashboard.say({ type: "appSetting", key: "suggestReplies", value: true });
    assert.ok(await until(() => !("suggestReplies" in file()), 5000), "reset, not written as true");
    await turns();
    assert.deepEqual(shell.recorded.posts.filter((m) => m.type === "appSettings").at(-1)!.set, []);
    shell.dashboard.say({ type: "appSetting", key: "sshHosts", value: [] });
    assert.ok(await until(() => Array.isArray(file().sshHosts), 5000), "a list, written");
    // a setting at its default set to it again: nothing changes, and the pages are told all the same (what the page
    // drew as you set it is what is)
    await turns();
    const before = shell.recorded.posts.length;
    shell.dashboard.say({ type: "appSetting", key: "recentChats", value: 5 });
    await turns();
    assert.equal(shell.recorded.posts.slice(before).filter((m) => m.type === "appSettings").length, 1);
    assert.ok(!("recentChats" in file()));
  } finally {
    dispose();
  }
});

// Open Settings (the gear, the tray's, a link to one setting) shows the dashboard with its settings page, the
// settings as they are now told first (a page that missed a change of the file sees it)
test("Open Settings: the pages told the settings as they are, then the dashboard shows its settings page", async () => {
  const { shell, host, dispose } = setup();
  try {
    await host.openSettings("");
    await turns();
    assert.equal(shell.recorded.posts.filter((m) => m.type === "appSettings").length, 1);
    assert.deepEqual(shell.recorded.shown, [{ what: "settings", key: "" }]);
    shell.dashboard.say({ type: "appShow", what: "settings" });
    await turns();
    assert.equal(shell.recorded.posts.filter((m) => m.type === "appSettings").length, 2);
    assert.deepEqual(shell.recorded.shown.at(-1), { what: "settings" });
  } finally {
    dispose();
  }
});

test("an app page's command and show reach the app", async () => {
  const { shell, host, dispose } = setup();
  try {
    const ran: string[] = [];
    host.runCommand = (id) => void ran.push(id);
    shell.dashboard.say({ type: "appCommand", id: "talpyDen.refresh" });
    shell.chat.say({ type: "appShow", what: "log" });
    await turns();
    assert.deepEqual(ran, ["talpyDen.refresh"]);
    assert.deepEqual(shell.recorded.shown, [{ what: "log" }]);
  } finally {
    dispose();
  }
});

// The app's commands (commands.ts), as each page is told them: as it opens, then when what shows changes (the window's
// context, as the tray's view has it; the settings; the command menu's history), once for each change
test("the pages are told the commands as the window's context and the settings show them", async () => {
  const { shell, host, settings, dispose } = setup();
  try {
    const told = () => shell.recorded.posts.flatMap((m) => (m.type === "appCommands" ? [m] : []));
    const ids = (items: { id: string }[]) => items.map((i) => i.id);
    shell.open(shell.dashboard);
    const first = shell.dashboard.posts.find((m) => m.type === "appCommands");
    assert.ok(first && first.type === "appCommands");
    assert.deepEqual(ids(first.toolbar), ["talpyDen.app.switchView", "talpyDen.findChat", "talpyDen.pickHosts", "talpyDen.refresh", "talpyDen.openSettings"]);
    assert.deepEqual(first.toolbar.map((i) => i.icon), ["layout-sidebar-left", "search", "server", "refresh", "gear"]);
    assert.ok(!ids(first.palette).includes("talpyDen.chat.find") && ids(first.inChat).includes("talpyDen.chat.find"));
    assert.ok(!ids(first.palette).includes("talpyDen.showRemoved"), "nothing hidden");
    assert.ok(!first.menu.flat().some((i) => i.id === "talpyDen.nextChat"), "nothing needs you");
    // a chat needs you, a chat is hidden: in the … menu and the palette
    const view = { status: { overall: "waiting" as const, count: 1, tail: "", warning: true, usageHigh: false, demo: false, lines: [], label: "" },
      badge: { waiting: 1, finished: 0 }, blink: { unseen: 0, finishes: 0, on: true }, context: { "talpyDen.needsYou": true, "talpyDen.hidden.chats": true }, planFiles: [], emptyChat: { folders: [] }, chats: [],
      menu: { hidden: [{ kind: "chats" as const, count: 1 }], games: [], level: null, accounts: [] } };
    shell.setView(view);
    shell.setView(view);
    assert.equal(told().length, 1, "told once: the second view showed the same");
    assert.ok(told()[0].menu[0].some((i) => i.id === "talpyDen.nextChat"));
    assert.ok(ids(told()[0].palette).includes("talpyDen.showRemoved"));
    // Talpy quiet (the window's context, as windowView.ts says it): the … menu's Talpy: Quiet, Make Talpy Quiet checked
    // in it, and no Games (only while he's playful)
    shell.setView({ ...view, context: { ...view.context, "talpyDen.talpyLevel": "quiet" } });
    await turns();
    const level = told().at(-1)!.menu[0].find((i) => i.id === "talpyDen.talpy.quiet");
    assert.deepEqual([level?.title, level?.submenu?.map((i) => [i.title, i.checked])], ["Talpy: Quiet",
      [["Make Talpy Playful", false], ["Make Talpy Quiet", true], ["Make Talpy Still", false]]]);
    assert.ok(!told().at(-1)!.menu.flat().some((i) => i.id === "talpyDen.games"));
    shell.setView({ ...view, context: { ...view.context, "talpyDen.talpyLevel": "playful" } });
    await turns();
    const games = told().at(-1)!.menu[0].find((i) => i.id === "talpyDen.games");
    assert.deepEqual([games?.title, games?.submenu?.map((i) => i.id)], ["Games", ["talpyDen.playPeekaboo", "talpyDen.runWithTalpy", "talpyDen.digWithTalpy"]]);
  } finally {
    dispose();
  }
});

// The command menu's history, as VS Code's: a command run from the menu is first next time, once; Remove from Recently
// Used takes it out; one run from the toolbar isn't remembered. Kept in the app's state, for every window
test("a command run from the command menu is remembered first, and Remove from Recently Used forgets it", async () => {
  const { shell, host, dispose } = setup();
  try {
    const ran: string[] = [];
    host.runCommand = (id) => void ran.push(id);
    const recent = () => shell.recorded.posts.flatMap((m) => (m.type === "appCommands" ? [m.recent] : [])).at(-1);
    shell.dashboard.say({ type: "appCommand", id: "talpyDen.refresh", palette: true });
    shell.chat.say({ type: "appCommand", id: "talpyDen.findChat", palette: true });
    shell.dashboard.say({ type: "appCommand", id: "talpyDen.refresh", palette: true });
    shell.dashboard.say({ type: "appCommand", id: "talpyDen.oldChats" });
    await turns();
    assert.deepEqual(ran, ["talpyDen.refresh", "talpyDen.findChat", "talpyDen.refresh", "talpyDen.oldChats"]);
    assert.deepEqual(recent(), ["talpyDen.refresh", "talpyDen.findChat"]);
    assert.deepEqual(host.state.get("app.recentCommands", []), ["talpyDen.refresh", "talpyDen.findChat"]);
    shell.dashboard.say({ type: "appForget", id: "talpyDen.refresh" });
    await turns();
    assert.deepEqual(recent(), ["talpyDen.findChat"]);
  } finally {
    dispose();
  }
});

// Show Log: the dashboard brought up with its log panel, every line the log keeps first; each new line follows, those of
// one turn in one post, to the dashboard's page only; a page that's gone gets none
test("Show Log: the dashboard shows the log's lines, then each new one", async () => {
  const { shell, host, dispose } = setup();
  try {
    shell.log("info", "one");
    shell.log("warn", "two");
    shell.chat.say({ type: "appShow", what: "log" });
    await turns();
    const logs = () => shell.dashboard.posts.flatMap((m) => (m.type === "appLog" ? [m] : []));
    assert.deepEqual(logs(), [{ type: "appLog", lines: ["info: one", "warn: two"] }]);
    assert.deepEqual(shell.recorded.shown, [{ what: "log" }]);
    assert.deepEqual(shell.recorded.dashboardTargets, [true]);
    shell.log("info", "three");
    shell.log("info", "four");
    await turns();
    assert.deepEqual(logs().at(-1), { type: "appLog", lines: ["three", "four"], more: true });
    assert.deepEqual(shell.chat.posts.filter((m) => m.type === "appLog"), []);
    shell.dashboard.close();
    shell.log("info", "five");
    await turns();
    assert.equal(logs().length, 2, "its page gone: nothing more");
  } finally {
    dispose();
  }
});

// A command that isn't one of the app's is only logged: not run, not remembered
test("an id that isn't one of the app's commands is neither run nor remembered", async () => {
  const { shell, host, dispose } = setup();
  try {
    const ran: string[] = [];
    host.runCommand = (id) => void ran.push(id);
    shell.dashboard.say({ type: "appCommand", id: "workbench.action.reloadWindow", palette: true });
    await turns();
    assert.deepEqual(ran, []);
    assert.deepEqual(host.state.get("app.recentCommands", undefined), undefined);
    assert.ok(shell.recorded.logs.includes("warn: No command workbench.action.reloadWindow in the app"), shell.recorded.logs.join("\n"));
  } finally {
    dispose();
  }
});

// A command that fails is said as VS Code says it: from the command menu, its palette's error box ("Command '…'
// resulted in an error", the error's message under it); from the toolbar or the … menu, an error toast with its message
test("a command that fails says so as VS Code does", async () => {
  const { shell, host, dispose } = setup();
  try {
    shell.focus(shell.dashboard);
    host.runCommand = async () => {
      throw new Error("settings.json isn't JSON");
    };
    shell.dashboard.say({ type: "appCommand", id: "talpyDen.talpyStill", palette: true });
    await turns();
    const box = shell.dashboard.last("message");
    assert.deepEqual([box.level, box.text, box.modal, box.detail], ["error", "Command 'Talpy Den: Make Talpy Still' resulted in an error", true,
      "settings.json isn't JSON"]);
    shell.dashboard.say({ type: "dialogAnswer", id: box.id, index: null });
    shell.dashboard.say({ type: "appCommand", id: "talpyDen.talpyStill" });
    await turns();
    const toast = shell.dashboard.last("message");
    assert.deepEqual([toast.level, toast.text, toast.modal], ["error", "settings.json isn't JSON", false]);
    // each failure one [error] line in the log, with the command and its message
    const failed = "error: Command 'Talpy Den: Make Talpy Still' resulted in an error: settings.json isn't JSON";
    assert.deepEqual(shell.recorded.logs.filter((l) => l.startsWith("error: ")), [failed, failed]);
  } finally {
    dispose();
  }
});

// The tray has no page: one of its items that fails is said as the command menu says it, by its command's name (its
// session call's, or its id's), else its own label, in the window you look at, else the dashboard, brought up; and one
// [error] line in the log
test("a tray item that fails shows VS Code's error box, and says so in the log", async () => {
  const { shell, host, dispose } = setup();
  try {
    await host.fromTray({ call: { call: "newChat" }, label: "New Chat…" }, () => Promise.reject(new Error("the core went")));
    await turns();
    assert.deepEqual(shell.recorded.dashboardTargets, [true], "no window focused: the dashboard, brought up");
    const box = shell.dashboard.last("message");
    assert.deepEqual([box.level, box.text, box.modal, box.detail], ["error", "Command 'Talpy Den: New Chat…' resulted in an error", true, "the core went"]);
    shell.dashboard.say({ type: "dialogAnswer", id: box.id, index: null });
    assert.ok(shell.recorded.logs.includes("error: Command 'Talpy Den: New Chat…' resulted in an error: the core went"), shell.recorded.logs.join("\n"));
    // by its id; an item with no command, by its label
    await host.fromTray({ id: "talpyDen.openSettings", label: "Open Settings" }, () => Promise.reject(new Error("no window")));
    await turns();
    assert.equal(shell.dashboard.last("message").text, "Command 'Talpy Den: Open Settings' resulted in an error");
    shell.dashboard.say({ type: "dialogAnswer", id: shell.dashboard.last("message").id, index: null });
    await host.fromTray({ label: "Open Talpy Den" }, () => {
      throw new Error("gone");
    });
    await turns();
    assert.equal(shell.dashboard.last("message").text, "Command 'Open Talpy Den' resulted in an error");
    // one that's done says nothing
    const said = shell.dashboard.dialogs("message").length;
    await host.fromTray({ call: { call: "findChat" }, label: "Find a Chat…" }, async () => undefined);
    await turns();
    assert.equal(shell.dashboard.dialogs("message").length, said);
  } finally {
    dispose();
  }
});

// appHide log counts from the page showing the log alone (a chat page's says nothing of the dashboard's log)
test("a chat page's appHide log doesn't stop the dashboard's log", async () => {
  const { shell, host, dispose } = setup();
  try {
    await host.showLog();
    shell.chat.say({ type: "appHide", what: "log" });
    shell.log("info", "still");
    await turns();
    assert.deepEqual(shell.dashboard.posts.filter((m) => m.type === "appLog").at(-1), { type: "appLog", lines: ["still"], more: true });
  } finally {
    dispose();
  }
});

// Nobody sees the dashboard (hidden to the tray, minimized, the screen locked): no line goes to its log panel; seen
// again, every line goes again, the missed ones with them
test("the log stops while the dashboard is hidden or the screen locked, and catches up when it's seen again", async () => {
  const { shell, host, lock, dispose } = setup();
  try {
    shell.log("info", "one");
    await host.showLog();
    const logs = () => shell.dashboard.posts.flatMap((m) => (m.type === "appLog" ? [m] : []));
    shell.showsDashboard(false);
    shell.log("info", "two");
    shell.log("info", "three");
    await turns();
    assert.equal(logs().length, 1, "hidden: nothing sent");
    shell.showsDashboard(true);
    await turns();
    assert.deepEqual(logs().at(-1), { type: "appLog", lines: ["info: one", "info: two", "info: three"] }, "shown: every line again");
    shell.log("info", "four");
    await turns();
    assert.deepEqual(logs().at(-1), { type: "appLog", lines: ["four"], more: true });
    lock.set(true);
    shell.log("info", "five");
    await turns();
    assert.equal(logs().length, 3, "locked: nothing sent");
    lock.set(false);
    await turns();
    assert.deepEqual(logs().at(-1)!.lines.at(-1), "info: five");
    assert.equal(logs().at(-1)!.more, undefined);
    // shown again with nothing missed: nothing sent again
    shell.showsDashboard(false);
    shell.showsDashboard(true);
    await turns();
    assert.equal(logs().length, 4);
  } finally {
    dispose();
  }
});

// A line logged in the same turn as the dashboard is hidden (its batch waiting for the turn's end): not posted to the
// page nobody sees; once it's seen again, every line goes, that one with them, once
test("a batch of lines waiting as the dashboard is hidden isn't posted; seen again, every line goes once", async () => {
  const { shell, host, dispose } = setup();
  try {
    shell.log("info", "one");
    await host.showLog();
    const logs = () => shell.dashboard.posts.flatMap((m) => (m.type === "appLog" ? [m] : []));
    shell.log("info", "two"); // (its batch waits for the turn's end)
    shell.showsDashboard(false);
    await turns();
    assert.equal(logs().length, 1, "hidden: the waiting batch isn't posted");
    shell.showsDashboard(true);
    await turns();
    assert.deepEqual(logs().slice(1), [{ type: "appLog", lines: ["info: one", "info: two"] }], "seen again: every line, once");
  } finally {
    dispose();
  }
});

// Back on the log panel (appHide log): the log stops following; Show Log again sends every line again
test("Show Log's Back stops the lines; Show Log again sends them all", async () => {
  const { shell, host, dispose } = setup();
  try {
    shell.log("info", "one");
    await host.showLog();
    shell.dashboard.say({ type: "appHide", what: "log" });
    shell.log("info", "two");
    await turns();
    const logs = () => shell.dashboard.posts.flatMap((m) => (m.type === "appLog" ? [m] : []));
    assert.deepEqual(logs(), [{ type: "appLog", lines: ["info: one"] }], "nothing more after Back");
    await host.showLog();
    assert.deepEqual(logs().at(-1), { type: "appLog", lines: ["info: one", "info: two"] });
    shell.log("info", "three");
    await turns();
    assert.deepEqual(logs().at(-1), { type: "appLog", lines: ["three"], more: true });
  } finally {
    dispose();
  }
});

// What a page posts that is AppHost's: its dialogs' answers and the app's own messages, never the session's; every
// other message of the dashboard's (WebviewMessage) and a chat's (PaneMessage) is the session's
test("a dialog answer from a page never reaches the session", () => {
  const dialogKinds: Record<DialogPageMessage["type"], DialogPageMessage> = {
    dialogAnswer: { type: "dialogAnswer", id: 1, index: 0 },
    dialogValue: { type: "dialogValue", id: 1, value: "a" },
    dialogActive: { type: "dialogActive", id: 1, version: 1, indices: [0] },
    dialogSelection: { type: "dialogSelection", id: 1, version: 1, indices: [0] },
    dialogButton: { type: "dialogButton", id: 1, index: 0 },
    dialogChoose: { type: "dialogChoose", id: 1 },
    dialogStar: { type: "dialogStar", id: 1, star: { entry: "a", model: "opus", on: true } },
  };
  const appKinds: AppPageMessage[] = [
    { type: "appSetting", key: "recentChats", value: 7 },
    { type: "appSetting", key: "recentChats", value: undefined },
    { type: "appCommand", id: "talpyDen.refresh" },
    { type: "appCommand", id: "talpyDen.refresh", palette: true },
    { type: "appForget", id: "talpyDen.refresh" },
    { type: "appHide", what: "log" },
    { type: "appShow", what: "settings" },
    { type: "appShow", what: "commands" },
    { type: "appShow", what: "log" },
    { type: "appArea", area: EMPTY_AREA },
  ];
  for (const m of [...Object.values(dialogKinds), ...appKinds]) assert.equal(isAppPageMessage(m), true, JSON.stringify(m));
  const webview: Record<Exclude<WebviewMessage["type"], DialogPageMessage["type"]>, true> = {
    ready: true, shareCard: true, open: true, openPane: true, agentChats: true, openWindow: true, answerPermission: true, openInClaudeCode: true,
    moveToClaudeCode: true, stop: true, dismiss: true, hide: true, delete: true, deleteDescribe: true, moveDescribe: true,
    movePlan: true, share: true, compareChanges: true, openAgentRun: true, dismissDigest: true, newChat: true, addAgent: true, openSettings: true, handOver: true,
    openPlan: true, sendPlanFeedback: true, openMemory: true, carryOutPlan: true, continuePlanChat: true, sharePlan: true, findChat: true,
    startQueued: true, openOverlap: true, unqueue: true, queueContinue: true, keepGoing: true, remoteControl: true, openRemoteControl: true,
    star: true, chatAct: true, loginHost: true, startContainer: true, disconnectHost: true, login: true, refresh: true, showRemoved: true, showHidden: true,
    hideHost: true, showHost: true, hideThisComputer: true, showThisComputer: true, keepOff: true, pickHosts: true, setupUsageBars: true,
    openUsagePage: true, week: true, limits: true,
    openWeekChat: true, weekRule: true, weekRevoke: true, perms: true, projects: true, recentMore: true, newChatIn: true, copy: true, gameBest: true,
    settingRow: true, accountsPage: true, agentsPage: true, agentServers: true, openAgentChat: true, zoom: true,
  };
  const pane: Record<Exclude<PaneMessage["type"], DialogPageMessage["type"]>, true> = {
    ready: true, focus: true, more: true, send: true, hold: true, unhold: true, unqueue: true, answer: true, review: true, diff: true, undo: true,
    commit: true, reviewed: true, openWindow: true, reopen: true, handoff: true, stop: true, remoteControl: true, openRemoteControl: true, chatOptions: true,
    openPlan: true, openAgentRun: true, moveToClaudeCode: true, chatAct: true, copy: true, paste: true, copyItem: true, bookmark: true, reach: true, later: true, latest: true, findAll: true,
    sideAsk: true, sideRemove: true, sideFold: true, sidePart: true, sidePrefs: true, openPicture: true, made: true, openMade: true, saveMade: true, textSize: true,
    diffLayout: true, chatWidth: true, pickFiles: true, picture: true, attach: true, screenshot: true, complete: true, typeIn: true, openPermissions: true,
    setOptions: true, setOption: true, replies: true, hideReply: true, dictate: true, draftChanged: true, keep: true, agentOpen: true, agentClose: true, agentRelay: true, openOriginal: true,
  };
  for (const type of new Set([...Object.keys(webview), ...Object.keys(pane)])) {
    // (with the fields an app message has, too: its kind decides)
    for (const m of [{ type }, { type, id: 1, key: "recentChats", what: "log", value: 1 }]) assert.equal(isAppPageMessage(m), false, JSON.stringify(m));
  }
  for (const odd of [null, undefined, "appShow", { type: "appShow", what: "everything" }, { type: "appCommand" }, { type: "appCommand", id: "a", palette: 1 },
    { type: "appForget" }, { type: "appSetting", value: 1 }, { type: "dialogAnswer", id: "1" }, { type: "appArea" }, { type: "appArea", area: "both" },
    // (a tile's: AppTiles', never the host's)
    { type: "tile", key: "|c-1", m: { type: "ready" } }, { type: "tileView", seen: [], focused: null }, { type: "tileClose", key: "|c-1" }])
    assert.equal(isAppPageMessage(odd), false, JSON.stringify(odd));
});

test("environment says the app, with no folders and no remote", () => {
  const { host, variables, settings, dispose } = setup();
  try {
    const env = host.environment;
    assert.equal(env.client, "app");
    assert.equal(env.web, false);
    assert.match(env.sessionId, /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);
    assert.equal(host.environment.sessionId, env.sessionId, "made once");
    assert.equal(env.variables, variables);
    assert.deepEqual([env.remoteName, env.remoteAuthority], [undefined, undefined]);
    assert.deepEqual(host.workspaceFolders(), []);
    assert.equal(host.settings, settings);
    const other = new AppHost(new FakeShell(), { settings, state: host.state as StateFile, notifications: new FakeNotices(), lock: new FakeLock(), variables,
      area: new AreaKeeper(host.state as StateFile, () => undefined) });
    assert.notEqual(other.environment.sessionId, env.sessionId, "each app session its own");
    other.dispose();
  } finally {
    dispose();
  }
});

// The chat area's layout and view: kept by the app (AreaKeeper, in its state file) as the dashboard's page
// says it; the dashboard's page told it as it opens (before the session's first state), a chat window's never
test("appArea from the page is kept; the dashboard's page gets it as it opens", async () => {
  const { shell, area, logs, dispose } = setup();
  try {
    const told = (page: FakePage) => page.posts.flatMap((m) => (m.type === "appArea" ? [m.area] : []));
    shell.open(shell.dashboard);
    assert.deepEqual(told(shell.dashboard), [EMPTY_AREA]);
    const kinds = shell.dashboard.posts.map((m) => m.type);
    assert.ok(kinds.indexOf("appArea") > kinds.indexOf("appCommands"), "after what every page is told");
    shell.open(shell.chat);
    assert.deepEqual(told(shell.chat), [], "a chat window's page: none");
    const both: AreaState = { ...EMPTY_AREA, view: "both", dashWidth: 520 };
    shell.dashboard.say({ type: "appArea", area: both });
    assert.deepEqual(area.area, both);
    // the page loaded again: told the area as it's kept
    shell.dashboard.reload();
    shell.open(shell.dashboard);
    assert.deepEqual(told(shell.dashboard).at(-1), both);
    // one that isn't an area: refused and said in the log, the area as it was
    const before = logs.length;
    shell.dashboard.say({ type: "appArea", area: { ...both, view: "sideways" } as never });
    assert.deepEqual(area.area, both);
    assert.equal(logs.length, before + 1);
    assert.deepEqual(told(shell.dashboard).at(-1), both, "nothing told back");
    // from a page that isn't the dashboard's (a chat window's, or the dashboard's once it's gone): not taken, said
    shell.chat.say({ type: "appArea", area: EMPTY_AREA });
    assert.deepEqual(area.area, both);
    assert.match(shell.recorded.logs.at(-1) ?? "", /^warn: A chat area's layout came from a page that isn't the dashboard's/);
    shell.dashboard.close();
    shell.dashboard.say({ type: "appArea", area: EMPTY_AREA });
    assert.deepEqual(area.area, both);
  } finally {
    dispose();
  }
});

// The toolbar's first button (and the command menu's command): the next view, kept, and the dashboard's page told it,
// which shows it as Ctrl+B does; the window's size follows the view (main.ts: AreaKeeper.onDidChangeView)
test("Switch Dashboard and Chat Area moves the view on and tells the page", async () => {
  const { shell, host, area, dispose } = setup();
  try {
    const views: AreaView[] = [];
    // (the page told before the area is kept, which sizes the window: the page shows the view first)
    const order: string[] = [];
    area.onDidChangeView((v) => void views.push(v));
    area.onDidChangeView((v) => void order.push(`kept ${v}`));
    const post = shell.dashboard.post.bind(shell.dashboard);
    shell.dashboard.post = (m) => {
      if (m.type === "appArea") order.push(`told ${m.area.view}`);
      post(m);
    };
    // no dashboard's page: kept (told as it opens), and no window made for it
    await host.switchView();
    assert.deepEqual([area.area.view, shell.recorded.dashboardTargets, order], ["both", [], ["kept both"]]);
    shell.open(shell.dashboard);
    const told = () => shell.dashboard.posts.flatMap((m) => (m.type === "appArea" ? [m.area.view] : []));
    assert.deepEqual(told(), ["both"], "as it opens");
    order.length = 0;
    await host.switchView();
    await host.switchView();
    await host.switchView();
    assert.deepEqual(views, ["both", "area", "dashboard", "both"]);
    assert.deepEqual(told(), ["both", "area", "dashboard", "both"]);
    assert.deepEqual(order, ["told area", "kept area", "told dashboard", "kept dashboard", "told both", "kept both"]);
    assert.deepEqual(shell.recorded.dashboardTargets, [], "the dashboard's page as it is: never made nor brought up");
    // run as the toolbar's button runs it: its command, the app's action
    const ports = { openSettings: () => undefined, showLog: () => undefined, openExternal: async () => true, setSetting: async () => undefined,
      setUpUsageBars: () => undefined, setUpAgain: () => undefined, showDashboard: () => undefined, quit: () => undefined, about: () => undefined };
    const actions = appActions({ ...ports, switchView: () => host.switchView() });
    host.runCommand = (id) => runAppCommand(id, () => undefined, actions);
    shell.dashboard.say({ type: "appCommand", id: "talpyDen.app.switchView" });
    assert.ok(await until(() => area.area.view === "area", 5000));
    assert.deepEqual(told().at(-1), "area");
    // the rest of the area as it was: only the view moves on
    shell.dashboard.say({ type: "appArea", area: { ...area.area, dashWidth: 600 } });
    await host.switchView();
    assert.deepEqual(area.area, { ...EMPTY_AREA, view: "dashboard", dashWidth: 600 });
  } finally {
    dispose();
  }
});
