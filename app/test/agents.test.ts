// Another coding agent's chat in the real app and its core (support/world.ts: a home of made-up chats, a desktop with a
// notification server, and a gemini command that's the fake agent, core/test/support/fakeAcpAgent.ts, playing SCENARIO):
// Gemini CLI added from New chat's Add Agent…, a chat with it, its reply in Talpy Chat, its permission prompt answered from the desktop notification's
// button, the files its reply names and a picture it sent, Stop while it works; then the app and its core started again, the chat reopened from Gemini CLI's Recent
// chats (with a chat the agent lists that was started in its own terminal), its messages replayed by the agent
// (session/load). Started again with those Recent chats open: the agent asked for its list with no click. In the chat
// area and started again: its tile says the chat is closed, and its Reopen opens it. Then with no core service (the app
// runs the core itself): Settings → Agents, a model server added with a key and its Remove Key, the section's windows and
// the keyboard, an agent's chat started there, and Quit's question; on a desktop with no tray, closing the last window asks
// it too while an agent chat waits, and quits at once with none.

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
// (what its reply says of files, and a picture in it: said as it ends, and again by the history it replays)
const PNG = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";
const FILES = [{ say: "\n\nWhy is in `~/why-flaky.md`, the run in `out/run.pdf`, its times in `times.md`; also `~/keys.md`, `/etc/passwd`. From before: `test.md` and `out/test.pdf`." },
               { update: { sessionUpdate: "agent_message_chunk" as const, content: { type: "image" as const, mimeType: "image/png", data: PNG } } }];

const PDF = "%PDF-1.7\n1 0 obj\n<</Type/Catalog/Pages 2 0 R>>\nendobj\n2 0 obj\n<</Type/Pages/Count 1/Kids[3 0 R]>>\nendobj\n3 0 obj\n<</Type/Page/Parent 2 0 R/MediaBox[0 0 200 100]>>\nendobj\ntrailer\n<</Size 4/Root 1 0 R>>\n%%EOF\n";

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

// How many permission prompts were called off, as stopping a chat that waits on one does first. (session/cancel goes
// after that, but not to an agent that ended the turn on it at once: the chat is stopped already)
const calledOff = () => !fs.existsSync(world!.agentRecord) ? 0
  : fs.readFileSync(world!.agentRecord, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l) as Record<string, any>)
    .filter((l) => l.got?.result?.outcome?.outcome === "cancelled").length;

const settingsNow = () => JSON.parse(fs.readFileSync(path.join(world!.env.XDG_CONFIG_HOME!, "talpy-den", "settings.json"), "utf8")) as Record<string, unknown>;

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
      history: [{ title: TASK }, { you: TASK }, { plan: [{ content: "Find the flaky test", status: "completed" }, { content: "Fix it", status: "completed" }] },
                { say: "The flaky test is fixed." }, ...FILES],
      turns: [
        [{ title: TASK }, { say: "Looking at the flaky test." }, { untilFile: go },
         { ask: { toolCallId: "t1", options: [{ optionId: "yes", name: "Allow", kind: "allow_once" }, { optionId: "no", name: "Reject", kind: "reject_once" }] } },
         { say: "The flaky test is fixed." }, ...FILES],
        [{ say: "Checking the docs." }, { waitCancel: true }],
      ],
    },
  });
}, { timeout: 120000 });

after(async () => {
  await world?.dispose();
  if (go) fs.rmSync(path.dirname(go), { recursive: true, force: true });
});

// New chat's folder: the home folder, whether it knows others or not (it may learn of them right here: its button turns
// into a menu)
async function inHome(): Promise<void> {
  const home = dash.locator(".nc-pick:not(.nc-select), .nc-menu-row").filter({ hasText: "Home (~)" });
  assert.ok(await until(async () => {
    if (await dash.locator(".nc-select").count() && !(await home.count())) await dash.locator('[data-menu="folder"]').click();
    return home.click({ timeout: 2000 }).then(() => true, () => false);
  }, 30000), "the home folder picked");
}
const agentShown = () => dash.locator('[data-menu="agent"] .nc-text').innerText();

step("1. Gemini CLI added from New chat's Add Agent…: ready, a chat with it; its reply shows in Talpy Chat", async () => {
  app = await world!.launch();
  dash = await app.firstWindow();
  await dash.locator(".machine-body").first().waitFor({ timeout: 60000 });
  // New Chat… (its run ends as the dialog does): Claude's account alone, gemini on PATH all the same (nobody added it)
  void app.evaluate(() => (globalThis as unknown as Test).talpyDenTest.session.run({ call: "newChat" })).catch(() => undefined);
  await dash.locator('[data-menu="agent"]').click({ timeout: 60000 });
  await new Promise((r) => setTimeout(r, 1500)); // (one found in the meantime would be in)
  assert.deepEqual(await dash.locator(".nc-menu-row .nc-menu-label").allInnerTexts(), [await agentShown(), "Add Agent…"]);
  // Add Agent…: Settings → Agents with its window; Gemini CLI found by its name, added, and what's left to do there
  await dash.locator(".nc-menu-row", { hasText: "Add Agent…" }).click();
  const add = dash.locator(".agents-dialog .add-agent");
  await add.locator('[data-agent="gemini"]').waitFor({ timeout: 60000 });
  await add.locator(".add-agent-search").fill("gemini");
  await dash.keyboard.press("Enter");
  await add.locator("li.now", { hasText: "2 Sign in" }).waitFor({ timeout: 60000 });
  await add.getByRole("button", { name: "Continue" }).click();
  assert.match(await add.locator(".add-agent-body").innerText(), /Gemini CLI is ready on this computer\. New Chat lists it now\./);
  assert.ok(await until(() => JSON.stringify(settingsNow().agents) === '{"gemini":true}', 10000), JSON.stringify(settingsNow()));
  // its New Chat: the dialog, on it
  await add.getByRole("button", { name: "New Chat" }).click();
  await dash.locator(".nc-task").waitFor({ timeout: 60000 });
  assert.ok(await until(async () => (await agentShown()) === "Gemini CLI", 30000), await agentShown());
  await dash.locator(".nc-task").fill(TASK);
  await inHome();
  const opened = app.waitForEvent("window", { predicate: (p) => p.url().endsWith("/chat.html"), timeout: 60000 });
  await dash.locator(".nc-start").click();
  chat = await opened;
  await chat.locator(".pane-claude", { hasText: "Looking at the flaky test." }).waitFor({ timeout: 60000 });
  assert.deepEqual(await chat.locator(".pane-you-text").allInnerTexts(), [TASK]);
  assert.equal(got("session/new").length, 1);
});

// The lines under its reply of the files it names (found by pane.py, where the chat runs) and of the picture it sent; a
// document unfolded as it reads, a link that leads to another kind of file not; nothing for a file that isn't shown here.
// Two an earlier chat wrote have none, till their names, marked as those of all the others are, are clicked: unfolded
// under the reply, and gone again as they're folded, by the line or the name
async function filesShown(): Promise<void> {
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find((w) => w.getTitle().endsWith("Talpy Chat"))!.setContentSize(700, 900)); // (room to click in)
  const names = chat.locator(".pane-made-name");
  assert.ok(await until(async () => (await names.count()) === 5, 30000), JSON.stringify(await names.allInnerTexts()));
  assert.deepEqual((await names.allInnerTexts()).sort(), ["keys.md · 15 B", "picture-1.png · 68 B", "run.pdf · 9 B", "times.md · 99 B", "why-flaky.md · 43 B"]);
  const row = (name: string) => chat.locator(".pane-made", { hasText: name });
  await chat.locator(".pane-claude code", { hasText: "~/why-flaky.md" }).click();
  await row("why-flaky.md").locator(".pane-made-text strong", { hasText: "shared clock" }).waitFor({ timeout: 30000 });
  await chat.locator(".pane-claude code", { hasText: "times.md" }).click(); // (named by its name: written as the turn ran)
  await row("times.md").locator(".pane-made-text table td", { hasText: "1.9 s" }).waitFor({ timeout: 30000 });
  await row("keys.md").locator(".pane-made-line").click();
  await row("keys.md").locator(".pane-made-note", { hasText: "It leads to a file that isn't a document" }).waitFor({ timeout: 30000 });
  await row("picture-1.png").locator(".pane-made-line").click();
  const picture = row("picture-1.png").locator(".pane-made-pic");
  assert.ok(await until(() => picture.evaluate((i) => (i as HTMLImageElement).naturalWidth === 1), 30000), "drawn");
  const marked = await chat.locator(".pane-claude code").evaluateAll((all) => all.map((c) => [(c as HTMLElement).innerText, getComputedStyle(c).textDecorationStyle, getComputedStyle(c).textDecorationLine]));
  assert.deepEqual(marked, [...["~/why-flaky.md", "out/run.pdf", "times.md", "~/keys.md"].map((n) => [n, "dotted", "underline"]), ["/etc/passwd", "solid", "none"],
                            ...["test.md", "out/test.pdf"].map((n) => [n, "dotted", "underline"])]);
  const name = (text: string) => chat.locator(".pane-claude code").getByText(text, { exact: true }), gone = (text: string) => row(text).waitFor({ state: "detached", timeout: 10000 });
  await name("test.md").click();
  await row("test.md").locator(".pane-made-text strong", { hasText: "earlier chat" }).waitFor({ timeout: 30000 });
  await row("test.md").locator(".pane-made-line").click();
  await gone("test.md");
  await name("out/test.pdf").click();
  await row("test.pdf").locator(".pane-made-pdf:not(.waiting)").waitFor({ timeout: 30000 });
  assert.equal(await row("test.pdf").evaluate((el) => el.previousElementSibling?.classList.contains("pane-made")), true, "after the reply's own lines");
  await name("out/test.pdf").click();
  await gone("test.pdf");
  assert.equal(await names.count(), 5);
}

step("2. its permission prompt, with no window focused: a desktop notification; its Allow Once answers it", async () => {
  await app.evaluate(({ BrowserWindow }) => {
    for (const win of BrowserWindow.getAllWindows()) win.emit("blur");
  });
  const home = path.join(world!.root, "home");
  fs.mkdirSync(path.join(home, "out"));
  fs.writeFileSync(path.join(home, "out", "run.pdf"), "%PDF-1.7\n");
  fs.writeFileSync(path.join(home, "why-flaky.md"), "# Why\n\nTwo tests share a **shared clock**.\n");
  fs.writeFileSync(path.join(home, "times.md"), "# Times\n\n| Test | Before | Now |\n| --- | --- | --- |\n| login | 4.2 s | 1.9 s |\n\n- One `clock` each\n");
  fs.writeFileSync(path.join(home, "signing-key"), "not for a chat\n");
  fs.symlinkSync(path.join(home, "signing-key"), path.join(home, "keys.md"));
  fs.writeFileSync(path.join(home, "test.md"), "# Test\n\nWritten by an **earlier chat**.\n");
  fs.writeFileSync(path.join(home, "out", "test.pdf"), PDF);
  for (const f of ["test.md", "out/test.pdf"]) fs.utimesSync(path.join(home, f), 1_700_000_000, 1_700_000_000);
  fs.writeFileSync(go, "");
  assert.ok(await until(() => world!.notices().length > 0, 60000), "a desktop notification");
  const [notice] = world!.notices();
  const allow = notice.actions.find((a) => a.title === "Allow Once");
  assert.ok(allow, JSON.stringify(notice.actions));
  world!.invoke(notice.id, allow.key);
  await chat.locator(".pane-claude", { hasText: "The flaky test is fixed." }).waitFor({ timeout: 60000 });
  assert.ok(await until(() => fs.readFileSync(world!.agentRecord, "utf8").includes('"optionId":"yes"'), 10000), "the agent got Allow");
  await filesShown();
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
// (this computer's one list of Recent chats, Claude's and Gemini CLI's together)
const here = () => dash.locator(".machine-body");

step("4. the app and its core started again: the chat reopened from Recent chats, its messages replayed", async () => {
  // (Recent chats folded, its chat running: the agent never asked for its list)
  const lists = got("session/list").length;
  assert.equal(lists, 0);
  await restart();
  const group = here();
  const recent = group.locator("button.recent-toggle").first();
  await recent.waitFor({ timeout: 60000 });
  // (folded: its own list not asked for)
  assert.equal(await recent.innerText(), "Recent chats (4)", "Claude's three and its one");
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
  await filesShown(); // (as it was said the first time)
  // its row says whose it is, not that it's in Talpy Chat; its peek line (its last
  // reply and its plan, replayed) says what it unfolds
  const row = group.locator(".session", { hasText: TASK }).first();
  await row.waitFor({ timeout: 60000 });
  assert.deepEqual(await row.locator(".session-line").first().locator(".tag").allInnerTexts(), ["Gemini CLI"]);
  const peek = row.locator(".peek-line");
  await peek.waitFor({ timeout: 60000 });
  assert.match((await peek.getAttribute("title")) ?? "", /^Gemini CLI: The flaky test is fixed\.\n\nTasks: 2 of 2 done\n✓ Find the flaky test\n✓ Fix it\n\nClick to show your last prompt, Gemini CLI's reply and the tasks\.$/);
});

step("5. started again with its Recent chats open: the agent asked for its list once the window shows, with no click", async () => {
  const lists = got("session/list").length;
  await restart();
  const group = here();
  await group.locator("button.recent-name", { hasText: TERMINAL }).waitFor({ timeout: 60000 });
  assert.equal(await group.locator("button.recent-toggle").first().getAttribute("aria-expanded"), "true");
  assert.equal(got("session/list").length, lists + 1);
  assert.equal(got("session/load").length, 1, "nothing reopened");
});

step("6. in the chat area, started again: its tile says the chat is closed, and Reopen opens it", async () => {
  const group = here();
  const opened = app.waitForEvent("window", { predicate: (p) => p.url().endsWith("/chat.html"), timeout: 60000 });
  await group.locator("button.recent-name", { hasText: TASK }).click();
  chat = await opened;
  await chat.locator(".pane-claude", { hasText: "The flaky test is fixed." }).waitFor({ timeout: 60000 });
  // (its row's menu: Open In ▸ Chat Area, Side by Side)
  await group.locator("div.session button.session-name", { hasText: TASK }).click({ button: "right" });
  await dash.getByRole("menuitem", { name: "Open In", exact: true }).click();
  await dash.getByRole("menuitem", { name: "Chat Area, Side by Side" }).click();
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

// The app with no core service (TALPY_DEN_CORE=off: it runs the core itself, as when the service isn't set up or is
// stopped): its own agents' host, as a VS Code window's own. The agents' cards leave Checking…; a model server added
// with a key keeps it (a keyring of the test's own: a secret-tool that keeps each key in a file); Remove Key asks first
// and deletes the key alone, the server's saved address kept (an edit of the form not saved isn't taken). The section's
// Command… dialog keeps Tab inside it, and gives the keyboard back as it closes: to Command…, or to the agent's card
// when its Save turned the buttons off
step("7. with no core service: the Agents page answers; a key is kept, and Remove Key asks first; the Command… dialog keeps the keyboard", async () => {
  const pid = app.process().pid!;
  await app.close();
  assert.ok(await until(() => !world!.processes().includes(pid), 30000), "the app ended");
  const keys = path.join(world!.root, "keyring");
  fs.mkdirSync(keys);
  // (secret-tool store --label LABEL service talpy-den server ID, lookup service talpy-den server ID, clear …: the key in
  // a file named by the server's id)
  fs.writeFileSync(path.join(world!.root, "bin", "secret-tool"), [
    `#!${process.execPath}`,
    'const fs = require("node:fs"), path = require("node:path");',
    "const [act, ...rest] = process.argv.slice(2);",
    `const file = path.join(${JSON.stringify(keys)}, rest[rest.length - 1]);`,
    'if (act === "store") fs.writeFileSync(file, fs.readFileSync(0));',
    'else if (act === "lookup") { if (!fs.existsSync(file)) process.exit(1); process.stdout.write(fs.readFileSync(file)); }',
    'else if (act === "clear") fs.rmSync(file, { force: true });',
    "else process.exit(2);",
  ].join("\n") + "\n", { mode: 0o755 });
  world!.env.TALPY_DEN_CORE = "off";
  journalSeen = world!.core.journal.length;
  app = await world!.launch();
  dash = await app.firstWindow();
  await dash.locator(".machine-body").first().waitFor({ timeout: 60000 });
  // the Agents section: its answers come (none would leave it on Checking…), Gemini CLI ready
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find((w) => w.getTitle() === "Talpy Den")!.setContentSize(1000, 900)); // (room to click in)
  await dash.getByRole("button", { name: "Open Settings (Ctrl+,)", exact: true }).click();
  const section = dash.locator('.settings-group[data-section="Agents"]');
  await section.scrollIntoViewIfNeeded({ timeout: 30000 });
  const gemini = section.locator('.agent-card[data-agent="gemini"]');
  await gemini.waitFor({ timeout: 60000 });
  assert.ok(await until(async () => /^Installed/.test(await gemini.locator(".agent-card-line").first().innerText()), 60000), await gemini.innerText());
  // Add Agent… → a model server, with a key: kept in the keyring, said so on its card
  const add = section.locator(".agents-add");
  const window_ = dash.locator(".agents-dialog .add-agent");
  const field = (label: string) => window_.getByLabel(label, { exact: true });
  await add.click();
  await window_.locator('[data-agent="+server"]').click({ timeout: 30000 });
  await field("Address").fill("http://127.0.0.1:9/v1");
  await field("Name").fill("Lab models");
  await field("API key").fill("sk-bench");
  await window_.getByRole("button", { name: "Add", exact: true }).click();
  await window_.getByRole("button", { name: "Done" }).click({ timeout: 60000 });
  const card = section.locator('.agent-card[data-agent^="server-"]');
  assert.ok(await until(async () => (await card.innerText().catch(() => "")).includes("key saved"), 30000), await section.innerText());
  // (the cards' order: Claude, the agents added, the model servers)
  assert.deepEqual(await section.locator(".agent-card-name").allInnerTexts(), ["Claude Code", "Gemini CLI", "Lab models (OpenCode)"]);
  const kept = fs.readdirSync(keys);
  assert.equal(kept.length, 1);
  assert.equal(fs.readFileSync(path.join(keys, kept[0]), "utf8"), "sk-bench");
  // Remove Key, with the address edited in the form but not saved: asked first, by its saved name; Cancel keeps the key
  // and the form as it was; Remove Key deletes the key alone, the saved address kept
  await card.getByRole("button", { name: "Edit…" }).click();
  const address = field("Address");
  await address.fill("http://127.0.0.1:10/v1");
  const box = dash.locator(".dialog-box[role=alertdialog]");
  await window_.getByRole("button", { name: "Remove Key" }).click();
  await box.waitFor({ timeout: 30000 });
  assert.deepEqual([await box.locator(".dialog-message").innerText(), await box.locator(".dialog-message-detail").innerText()],
    ["Remove the key for Lab models?", "It's deleted from the keyring."]);
  assert.deepEqual(await box.locator(".dialog-buttons button").allInnerTexts(), ["Cancel", "Remove Key"]); // (VS Code's order on Linux)
  await box.getByRole("button", { name: "Cancel" }).click();
  await box.waitFor({ state: "detached", timeout: 10000 });
  assert.ok(await until(() => window_.getByRole("button", { name: "Remove Key" }).isEnabled(), 10000));
  assert.deepEqual([fs.readdirSync(keys).length, await address.inputValue()], [1, "http://127.0.0.1:10/v1"], "Cancel: the key and the form kept");
  await window_.getByRole("button", { name: "Remove Key" }).click();
  await box.getByRole("button", { name: "Remove Key" }).click();
  assert.ok(await until(() => fs.readdirSync(keys).length === 0, 10000), "the key deleted");
  assert.deepEqual(settingsNow().modelServers, [{ name: "Lab models", url: "http://127.0.0.1:9/v1" }], "the saved address kept");
  await window_.getByRole("button", { name: "Cancel", exact: true }).click();
  await window_.waitFor({ state: "detached", timeout: 10000 });
  // the Command… dialog: the keyboard in its box, Tab and Shift+Tab round its controls (Cancel, Save, as the app's
  // other questions order them, its box again: never the page under it); Escape gives the keyboard back to Command…
  const command = gemini.getByRole("button", { name: "Command…" });
  await command.focus();
  await dash.keyboard.press("Enter");
  const dialog = dash.locator(".agents-dialog .dialog-box");
  await dialog.waitFor({ timeout: 10000 });
  const focused = () => dash.evaluate(() => {
    const at = document.activeElement as HTMLElement | null;
    return { inDialog: !!at?.closest(".agents-dialog"), what: at?.tagName === "TEXTAREA" ? "box" : at?.textContent ?? "", row: at?.classList.contains("agent-card") ?? false };
  });
  assert.deepEqual(await focused(), { inDialog: true, what: "box", row: false });
  const round: string[] = [];
  for (let i = 0; i < 3; i++) {
    await dash.keyboard.press("Tab");
    round.push((await focused()).what);
  }
  await dash.keyboard.press("Shift+Tab");
  round.push((await focused()).what);
  assert.deepEqual(round, ["Cancel", "Save", "box", "Save"]);
  await dash.keyboard.press("Escape");
  await dialog.waitFor({ state: "detached", timeout: 10000 });
  assert.equal(await command.evaluate((b) => b === document.activeElement), true, "the keyboard back on Command…");
  // its Save (no command: the agent's own) turns the card's buttons off while it runs: the keyboard goes to the card
  await dash.keyboard.press("Enter");
  await dialog.waitFor({ timeout: 10000 });
  await dialog.getByRole("button", { name: "Save" }).click();
  await dialog.waitFor({ state: "detached", timeout: 10000 });
  assert.ok(await until(async () => (await focused()).row, 5000), JSON.stringify(await focused()));
  assert.ok(await until(() => command.isEnabled(), 30000), "the buttons back on once it's done");
  await dash.getByRole("button", { name: "Back", exact: true }).click();
});

// Still with no core service: New chat starts Gemini CLI in the app's own core. Quit while that chat waits for you asks
// Stop and Quit or Cancel, never Keep Running (the chat ends with the app): Cancel keeps it, Stop and Quit stops it and
// the app quits
// New chat with Gemini CLI, a task, in the home folder: its window, once the chat waits for you (its permission prompt)
async function chatWaiting(task: string): Promise<void> {
  const starts = got("session/new").length;
  void app.evaluate(() => (globalThis as unknown as Test).talpyDenTest.session.run({ call: "newChat" })).catch(() => undefined);
  await dash.locator('[data-menu="agent"]').click({ timeout: 60000 });
  await dash.locator(".nc-menu-row", { hasText: "Gemini CLI" }).click();
  await dash.locator(".nc-task").fill(task);
  await inHome();
  const opened = app.waitForEvent("window", { predicate: (p) => p.url().endsWith("/chat.html"), timeout: 60000 });
  await dash.locator(".nc-start").click();
  chat = await opened;
  await chat.locator(".pane-claude", { hasText: "Looking at the flaky test." }).waitFor({ timeout: 60000 });
  assert.equal(got("session/new").length, starts + 1);
  assert.ok(!world!.core.journal.slice(journalSeen).some((l) => /Window #\d+ came/.test(l)), "no window came to the core service");
  await chat.locator('.ask-choices button[data-option="yes"]').waitFor({ timeout: 60000 });
}

step("8. with no core service: New chat starts an agent there; Quit asks without Keep Running", async () => {
  // it waits for you (its permission prompt): Quit asks, with no Keep Running
  await chatWaiting("Again, with no core service");
  // (the command menu's Quit Talpy Den; its question in the dashboard, no other window focused)
  await app.evaluate(({ BrowserWindow }) => {
    for (const win of BrowserWindow.getAllWindows()) win.emit("blur");
  });
  await dash.keyboard.press("Control+Shift+P");
  await dash.locator(".command-menu .quick-input-box").fill("quit");
  await dash.keyboard.press("Enter");
  const box = dash.locator(".dialog-box[role=alertdialog]");
  await box.waitFor({ timeout: 30000 });
  assert.equal(await box.locator(".dialog-message").innerText(), "1 agent chat is waiting for you. Stop it and quit?");
  assert.deepEqual(await box.locator(".dialog-buttons button").allInnerTexts(), ["Cancel", "Stop and Quit"]); // (VS Code's order on Linux)
  await box.getByRole("button", { name: "Cancel" }).click();
  await box.waitFor({ state: "detached", timeout: 10000 });
  assert.equal(got("session/cancel").length, 1, "Cancel: nothing stopped (the one from step 3)");
  const before = calledOff();
  // Stop and Quit: the chat stopped, the app gone
  const ended = new Promise<void>((done) => app.process().once("exit", () => done()));
  await dash.keyboard.press("Control+Shift+P");
  await dash.locator(".command-menu .quick-input-box").fill("quit");
  await dash.keyboard.press("Enter");
  await box.waitFor({ timeout: 30000 });
  await box.getByRole("button", { name: "Stop and Quit" }).click().catch(() => undefined); // (the page goes with the app)
  await ended;
  assert.ok(await until(() => calledOff() === before + 1, 10000), "stopped as the app quit");
});

// Still with no core service, on a desktop with no tray: closing the app's last window quits it, as Quit does. While an
// agent chat waits for you, it asks first, in the dashboard made again for the question (Stop and Quit or Cancel); with
// none at work, it quits at once, asking nothing
step("9. with no core service and no tray: closing the last window asks first while an agent chat waits; with none, quits at once", async () => {
  app = await world!.launch();
  dash = await app.firstWindow();
  await dash.locator(".machine-body").first().waitFor({ timeout: 60000 });
  await chatWaiting("Once more, with no tray");
  // the dashboard closed (for real: no tray), then the chat's window, the last
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find((w) => w.getTitle() === "Talpy Den")!.close());
  assert.ok(await until(() => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length === 1), 30000), "only the chat's window left");
  const back = app.waitForEvent("window", { predicate: (p) => !p.url().endsWith("/chat.html"), timeout: 60000 });
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].close());
  dash = await back;
  const box = dash.locator(".dialog-box[role=alertdialog]");
  await box.waitFor({ timeout: 30000 });
  assert.equal(await box.locator(".dialog-message").innerText(), "1 agent chat is waiting for you. Stop it and quit?");
  assert.deepEqual(await box.locator(".dialog-buttons button").allInnerTexts(), ["Cancel", "Stop and Quit"]); // (VS Code's order on Linux)
  const before = calledOff();
  const ended = new Promise<void>((done) => app.process().once("exit", () => done()));
  await box.getByRole("button", { name: "Stop and Quit" }).click().catch(() => undefined); // (the page goes with the app)
  await ended;
  assert.ok(await until(() => calledOff() === before + 1, 10000), "stopped as the app quit");
  // none at work: the last window closed, the app gone at once, no window made for a question
  app = await world!.launch();
  dash = await app.firstWindow();
  await dash.locator(".machine-body").first().waitFor({ timeout: 60000 });
  let made = 0;
  let quit = false;
  app.on("window", () => void made++);
  app.process().once("exit", () => void (quit = true));
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].close());
  assert.ok(await until(() => quit, 30000), "the app quit");
  assert.equal(made, 0, "nothing asked");
});
