// Another coding agent's chat in the real app and its core (support/world.ts: a home of made-up chats, a desktop with a
// notification server, and a gemini command that's the fake agent, core/test/support/fakeAcpAgent.ts, playing SCENARIO):
// New chat with Gemini CLI, its reply in Talpy Chat, its permission prompt answered from the desktop notification's
// button, Stop while it works; then the app and its core started again, the chat reopened from Gemini CLI's Recent
// chats (with a chat the agent lists that was started in its own terminal), its messages replayed by the agent
// (session/load). Started again with those Recent chats open: the agent asked for its list with no click. In the chat
// area and started again: its tile says the chat is closed, and its Reopen opens it.

import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { after, before, test, type TestContext } from "node:test";
import type { ElectronApplication, Page } from "playwright-core";
import { display, makeWorld, until, type World } from "./support/world";

const shown = display();
const skip = { skip: "skip" in shown ? shown.skip : false };
const TASK = "Fix the flaky test";
const TERMINAL = "Started in its terminal"; // (a chat the agent lists, not one Talpy Den started)

type Test = { talpyDenTest: { session: { run(call: unknown): Promise<void> } } };

let world: World | undefined;
let app: ElectronApplication;
let dash: Page;
let chat: Page;
let go = ""; // (the file the fake waits for before it asks: written once no window has the focus)

// A step of the scenario: once one fails, the later ones skip, naming it, rather than fail on what it left behind
let failedStep: string | null = null;
const step = (name: string, run: (t: TestContext) => Promise<void>) => test(name, { ...skip, timeout: 120000 }, async (t) => {
  if (failedStep !== null) return t.skip(`an earlier step failed: ${failedStep}`);
  try {
    await run(t);
  } catch (e) {
    failedStep = name;
    throw e;
  }
});

// What the fake agent got, by method
const got = (method: string): Record<string, any>[] => !fs.existsSync(world!.agentRecord) ? []
  : fs.readFileSync(world!.agentRecord, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l) as Record<string, any>)
    .filter((l) => l.got?.method === method).map((l) => l.got);

before(async () => {
  if ("skip" in shown) return;
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "talpy-den-app-agents-go-"));
  go = path.join(root, "ask");
  world = await makeWorld(shown.kind, {
    chats: true, notifications: true,
    // (a click opens a chat in its own window)
    settings: { chatOpensIn: "window", showPet: false },
    agent: {
      loadSession: true,
      list: [{ sessionId: "terminal-1", cwd: "/work/site", title: TERMINAL, updatedAt: "2026-01-02T10:00:00Z" }],
      history: [{ title: TASK }, { you: TASK }, { say: "The flaky test is fixed." }],
      turns: [
        [{ title: TASK }, { say: "Looking at the flaky test." }, { untilFile: go },
         { ask: { toolCallId: "t1", options: [{ optionId: "yes", name: "Allow", kind: "allow_once" }, { optionId: "no", name: "Reject", kind: "reject_once" }] } },
         { say: "The flaky test is fixed." }],
        [{ say: "Checking the docs." }, { waitCancel: true }],
      ],
    },
  });
}, { timeout: 120000 });

after(async () => {
  await world?.dispose();
  if (go) fs.rmSync(path.dirname(go), { recursive: true, force: true });
});

step("1. New chat with Gemini CLI: its reply shows in Talpy Chat", async () => {
  app = await world!.launch();
  dash = await app.firstWindow();
  await dash.locator(".group-title").first().waitFor({ timeout: 60000 });
  // New Chat… (its run ends as the dialog does): the agent found, gemini on PATH, offered beside Claude
  void app.evaluate(() => (globalThis as unknown as Test).talpyDenTest.session.run({ call: "newChat" })).catch(() => undefined);
  const agent = dash.locator('[data-menu="agent"]');
  await agent.waitFor({ timeout: 60000 });
  await agent.click();
  await dash.locator(".nc-menu-row", { hasText: "Gemini CLI" }).click();
  assert.equal(await dash.locator('[data-menu="agent"] .nc-text').textContent(), "Gemini CLI");
  const task = dash.locator(".nc-task");
  await task.fill(TASK);
  await dash.locator(".nc-pick", { hasText: "Home (~)" }).click();
  const opened = app.waitForEvent("window", { predicate: (p) => p.url().endsWith("/chat.html"), timeout: 60000 });
  await dash.locator(".nc-start").click();
  chat = await opened;
  await chat.locator(".pane-claude", { hasText: "Looking at the flaky test." }).waitFor({ timeout: 60000 });
  assert.deepEqual(await chat.locator(".pane-you-text").allInnerTexts(), [TASK]);
  assert.equal(got("session/new").length, 1);
});

step("2. its permission prompt, with no window focused: a desktop notification; its Allow answers it", async () => {
  await app.evaluate(({ BrowserWindow }) => {
    for (const win of BrowserWindow.getAllWindows()) win.emit("blur");
  });
  fs.writeFileSync(go, "");
  assert.ok(await until(() => world!.notices().length > 0, 60000), "a desktop notification");
  const [notice] = world!.notices();
  const allow = notice.actions.find((a) => a.title === "Allow");
  assert.ok(allow, JSON.stringify(notice.actions));
  world!.invoke(notice.id, allow.key);
  await chat.locator(".pane-claude", { hasText: "The flaky test is fixed." }).waitFor({ timeout: 60000 });
  assert.ok(await until(() => fs.readFileSync(world!.agentRecord, "utf8").includes('"optionId":"yes"'), 10000), "the agent got Allow");
});

step("3. Stop while it works: \"Stopped.\"", async () => {
  const box = chat.locator("textarea.pane-reply").first();
  await box.click();
  await box.pressSequentially("Now the docs");
  await chat.keyboard.press("Enter");
  await chat.locator(".pane-claude", { hasText: "Checking the docs." }).waitFor({ timeout: 60000 });
  await chat.locator(".pane-stop").click();
  await chat.locator(".pane-note", { hasText: "Stopped." }).waitFor({ timeout: 60000 });
  assert.equal(got("session/cancel").length, 1);
});

// The app closed (its core ends once no window is left, the agents' host with it: nothing of the chat stays open), and
// started again
let journalSeen = 0;
async function restart(): Promise<void> {
  const pid = app.process().pid!;
  await app.close();
  const left = () => world!.core.journal.slice(journalSeen).some((l) => /Window #\d+ left: 0 open/.test(l));
  assert.ok(await until(left, 30000), world!.core.journal.join("\n"));
  journalSeen = world!.core.journal.length;
  const fake = (p: number) => {
    try {
      return fs.readFileSync(`/proc/${p}/cmdline`, "utf8").includes("fake-acp-agent");
    } catch {
      return false;
    }
  };
  assert.ok(await until(() => !world!.processes().some((p) => p === pid || fake(p)), 30000), "the app and the fake agent ended");
  app = await world!.launch();
  dash = await app.firstWindow();
}
const gemini = () => dash.locator("section.group", { has: dash.locator(".group-title", { hasText: "Gemini CLI" }) });

step("4. the app and its core started again: the chat reopened from Recent chats, its messages replayed", async () => {
  // (its group shown with its Recent chats folded, its chat running: the agent never asked for its list)
  const lists = got("session/list").length;
  assert.equal(lists, 0);
  await restart();
  const group = gemini();
  const recent = group.locator("button.recent-toggle");
  await recent.waitFor({ timeout: 60000 });
  // (folded: its own list not asked for)
  assert.equal(await recent.innerText(), "Recent chats (1)");
  assert.equal(got("session/list").length, lists);
  // opened: the agent asked for its list, a chat started in its terminal among them
  await recent.click();
  await group.locator("button.recent-name", { hasText: TERMINAL }).waitFor({ timeout: 60000 });
  assert.equal(got("session/list").length, lists + 1);
  const opened = app.waitForEvent("window", { predicate: (p) => p.url().endsWith("/chat.html"), timeout: 60000 });
  await group.locator("button.recent-name", { hasText: TASK }).click();
  chat = await opened;
  await chat.locator(".pane-claude", { hasText: "The flaky test is fixed." }).waitFor({ timeout: 60000 });
  assert.deepEqual(await chat.locator(".pane-you-text").allInnerTexts(), [TASK]);
  assert.deepEqual(got("session/load").map((m) => m.params.sessionId), [got("session/prompt")[0].params.sessionId], "the chat started, loaded");
});

step("5. started again with its Recent chats open: the agent asked for its list once the window shows, with no click", async () => {
  const lists = got("session/list").length;
  await restart();
  const group = gemini();
  await group.locator("button.recent-name", { hasText: TERMINAL }).waitFor({ timeout: 60000 });
  assert.equal(await group.locator("button.recent-toggle").getAttribute("aria-expanded"), "true");
  assert.equal(got("session/list").length, lists + 1);
  assert.equal(got("session/load").length, 1, "nothing reopened");
});

step("6. in the chat area, started again: its tile says the chat is closed, and Reopen opens it", async () => {
  const group = gemini();
  const opened = app.waitForEvent("window", { predicate: (p) => p.url().endsWith("/chat.html"), timeout: 60000 });
  await group.locator("button.recent-name", { hasText: TASK }).click();
  chat = await opened;
  await chat.locator(".pane-claude", { hasText: "The flaky test is fixed." }).waitFor({ timeout: 60000 });
  // (its row's menu: Open in ▸ Chat area, side by side)
  await group.locator("div.session button.session-name", { hasText: TASK }).click({ button: "right" });
  await dash.getByRole("menuitem", { name: "Open in", exact: true }).click();
  await dash.getByRole("menuitem", { name: "Chat area, side by side" }).click();
  const tile = () => dash.locator("#area .area-tile");
  await tile().locator(".pane-claude", { hasText: "The flaky test is fixed." }).waitFor({ timeout: 60000 });
  const loads = got("session/load").length;
  await new Promise((r) => setTimeout(r, 1500)); // (the area as it is now written: at most once a second)
  await restart();
  const closed = tile().locator(".pane-closed");
  await closed.waitFor({ timeout: 60000 });
  assert.equal((await closed.locator("span").innerText()).trim(), `The chat “${TASK}” is closed.`);
  assert.equal(await dash.locator(".tile-gone").count(), 0, "never said gone");
  assert.equal(got("session/load").length, loads, "not opened for the restore");
  await closed.getByRole("button", { name: "Reopen" }).click();
  await tile().locator(".pane-claude", { hasText: "The flaky test is fixed." }).waitFor({ timeout: 60000 });
  assert.equal(got("session/load").length, loads + 1);
});
