// The app's shell (src/main/shell.ts ElectronShell) under the app's host (core/src/app/appHost.ts AppHost), on the
// Electron stub: where the host's dialogs go is the host's decision; what the shell must say is which page has the focus.
// A window of the app focused while its page isn't ready (one still loading) has no page: a toast then waits in the
// dashboard, not brought up, and a modal dialog brings the dashboard up (appShell.ts).

import assert from "node:assert/strict";
import { test } from "node:test";
import { AppHost } from "../../core/src/app/appHost";
import { Emitter } from "../../core/src/events";
import type { AppHostMessage } from "../../core/src/shared/app";
import type { AppPage, AppPages } from "../src/main/dashboard";
import { Log } from "../src/main/log";
import { ElectronShell } from "../src/main/shell";

// The dashboard as AppPages has it: focused or not, its page ready or not, and what was asked of it
function dashboard() {
  const posts: AppHostMessage[] = [];
  const closed = new Emitter<void>();
  const page: AppPage = { post: (m) => void posts.push(m), onDidReceive: () => ({ dispose: () => undefined }), onDidClose: closed.event };
  const focus = new Emitter<void>();
  const state = { focused: false, ready: false, shown: 0 };
  const pages = {
    get focused() {
      return state.focused;
    },
    get target() {
      return state.ready ? page : undefined;
    },
    window: undefined,
    onDidChangeFocus: focus.event,
    show: async () => void state.shown++,
    ready: async () => page,
  };
  return { pages: pages as unknown as AppPages, page, posts, state, focus };
}

function appHost() {
  const d = dashboard();
  const shell = new ElectronShell(d.pages, () => [], new Log());
  const unshown: string[] = [];
  const host = new AppHost(shell, {
    settings: {} as never, state: {} as never, variables: process.env,
    notifications: { show: async (n) => (unshown.push(n.body), "unshown"), dispose: () => undefined },
    lock: { locked: false, onDidChange: () => ({ dispose: () => undefined }) },
  });
  return { ...d, shell, host, unshown };
}

const dialogs = (posts: AppHostMessage[]) => posts.flatMap((m) => (m.type === "dialog" ? [m.dialog] : []));
const turns = async () => {
  for (let i = 0; i < 5; i++) await new Promise<void>((done) => setImmediate(done));
};

test("a window of the app focused with no page ready: no focused page, a toast waits in the dashboard, not brought up", async () => {
  const { shell, host, state, page, posts, unshown } = appHost();
  state.focused = true; // (its page still loading)
  assert.deepEqual([shell.focused, shell.focusedTarget()], [true, undefined]);
  void host.message("info", "fix-auth finished");
  await turns();
  assert.deepEqual(dialogs(posts).map((d) => d.kind === "message" && [d.text, d.modal]), [["fix-auth finished", false]]);
  assert.deepEqual([state.shown, unshown], [0, []], "not brought up, and no desktop notification: a window of the app has the focus");
  // a modal one brings the dashboard up
  void host.message("warning", "Allow it?", { modal: true }, "Allow", "Deny");
  await turns();
  assert.equal(state.shown, 1);
  // its page ready: it's the focused page, where a toast shows
  state.ready = true;
  assert.equal(shell.focusedTarget(), page);
  host.dispose();
});

test("no window of the app focused: no focused page, whatever is ready", () => {
  const { shell, state, host } = appHost();
  state.ready = true;
  assert.deepEqual([shell.focused, shell.focusedTarget()], [false, undefined]);
  host.dispose();
});
