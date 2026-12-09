// Hide This Computer in the real app and its core (support/world.ts: a home of made-up chats, one of them running, and
// the SSH host lab picked; its check fails, ssh being the world's stand-in, but its section shows all the same): with a
// host shown, this computer gets a heading with an eye that hides it; hidden, only its running chat and its queued tasks
// show, alone under that heading, and the dashboard's … menu, the eye, the Projects tab's line and the hosts list's This computer show it
// again; taking the last host off the dashboard yourself (its Disconnect) shows it again too. The owner: "Focusing on SSH
// shouldn't make you miss a chat that's waiting for you."

import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as path from "node:path";
import { after, before, test } from "node:test";
import type { ElectronApplication, Page } from "playwright-core";
import { display, makeWorld, until, type World } from "./support/world";

const shown = display();
const skip = { skip: "skip" in shown ? shown.skip : false };
const TURN = "b0000000-0000-4000-8000-000000000003"; // (fake_chats.py's "Bench turn chat", running)
let world: World | undefined;
let app: ElectronApplication;
let page: Page;

before(async () => {
  if ("skip" in shown) return;
  world = await makeWorld(shown.kind, { chats: true, settings: { showPet: false, sshHosts: ["lab"] }, live: [{ id: TURN, state: "working" }] });
}, { timeout: 120000 });

after(async () => {
  await world?.dispose();
});

const head = () => page.locator("#root .host.this-computer");
const eye = (name: string) => head().getByRole("button", { name, exact: true });
const accounts = () => page.locator("#root section.group"); // (this computer's account sections: lab's check failed, it has none)
const runningRows = () => page.locator("#root .here-running div.session button.session-name").allInnerTexts();
const hidden = async () => (await page.locator("#root .here-running").count()) > 0;
const moreButton = () => page.locator(".app-toolbar").getByRole("button", { name: "More Actions...", exact: true });
const menuItems = () => page.locator(".toolbar-menu .toolbar-menu-label").allInnerTexts();

// The dashboard's … menu: its items, and the one named run
async function fromMenu(item: string): Promise<string[]> {
  await moreButton().click();
  await page.locator(".toolbar-menu").waitFor({ timeout: 10000 });
  const items = await menuItems();
  await page.locator(".toolbar-menu .toolbar-menu-label", { hasText: item }).click();
  return items;
}

// The app's settings, as the core wrote them
const settings = (): Record<string, unknown> => JSON.parse(fs.readFileSync(path.join(world!.root, "home", ".config", "talpy-den", "settings.json"), "utf8"));

// The hosts list (the toolbar's hosts button): each line and whether it's ticked; click: the lines clicked, then OK
// (none: closed with Escape, nothing changed)
async function hostsList(click: string[] | null): Promise<[string, boolean][]> {
  await page.locator(".app-toolbar").getByRole("button", { name: "Show Claude on SSH Hosts and Containers…", exact: true }).click();
  const list = page.locator(".quick-input");
  await list.locator(".quick-input-row").first().waitFor({ timeout: 10000 });
  const rows = list.locator(".quick-input-row");
  const lines = await rows.evaluateAll((all) => all.map((r) => [r.querySelector(".quick-input-label")?.textContent?.trim() ?? r.textContent ?? "",
                                                                 r.getAttribute("aria-selected") === "true"] as [string, boolean]));
  for (const label of click ?? []) await rows.filter({ hasText: label }).first().click();
  if (click) await list.locator(".quick-input-ok").click();
  else await page.keyboard.press("Escape");
  await list.waitFor({ state: "detached", timeout: 10000 });
  return lines;
}

test("Hide This Computer: its running chat alone under its heading; the … menu, the eye and the hosts list show it again; the last host gone shows it", { ...skip, timeout: 300000 }, async () => {
  // (review H2) two tasks queued on this computer's account (talpy_den.py queue_entry's fields): one waiting for its
  // time, then one whose start failed, which waits for you (no due task: nothing starts)
  const now = Date.now();
  const task = (id: string, prompt: string, startAt: number, error: string) => ({
    id, host: "", profile: ".claude", account: ".claude", folder: path.join(world!.root, "home", "repos", "bench-app"), prompt,
    plan: null, planProfile: null, planTitle: "", startAt, createdAt: now - 60000, error, chat: null, name: "", scheduled: true, why: "",
    model: null, effort: null, mode: null,
  });
  const state = path.join(world!.root, "home", ".local", "state", "talpy-den");
  fs.mkdirSync(state, { recursive: true });
  fs.writeFileSync(path.join(state, "queue.json"), JSON.stringify({ tasks: [
    task("0a0a0a0a", "Tidy the README", now + 3 * 3600_000, ""),
    task("0b0b0b0b", "Write the release notes", now - 60000, "Claude couldn't start: the folder isn't trusted"),
  ] }));
  app = await world!.launch();
  page = await app.firstWindow();
  await page.locator("#root div.session button.session-name", { hasText: "Bench turn chat" }).waitFor({ timeout: 60000 });
  await head().waitFor({ timeout: 30000 });
  assert.equal(await head().locator(".host-name").innerText(), "This computer");
  assert.ok((await accounts().count()) > 0, "its account shows");
  assert.ok((await page.locator("#root li.recent-item, #root button.recent-toggle").count()) > 0, "with its recent chats");

  // the heading's eye: hidden, only its running chat, alone under the heading (no account, no recent chats)
  assert.ok((await fromMenu("Hide This Computer")).includes("Hide This Computer"));
  assert.ok(await until(hidden, 20000), "hidden from the … menu");
  assert.equal(settings().hideThisComputer, true, "the choice kept");
  await eye("Show This Computer").click();
  assert.ok(await until(async () => !(await hidden()), 20000), "the eye shows it again");
  await eye("Hide This Computer").click();
  assert.ok(await until(hidden, 20000), "the eye hides it");
  assert.deepEqual(await runningRows(), ["Bench turn chat"]);
  // (review H2) its queued tasks under its rows, the one that didn't start first: they wait for you
  const queued = page.locator("#root .here-running li.queued-item");
  assert.deepEqual(await queued.locator(".queued-what").allInnerTexts(), ["Write the release notes", "Tidy the README"]);
  assert.deepEqual(await queued.evaluateAll((all) => all.map((e) => e.classList.contains("failed"))), [true, false]);
  assert.equal(await accounts().count(), 0, "no account's section");
  assert.equal(await page.locator("#root li.recent-item, #root button.recent-toggle").count(), 0, "no recent or starred chats");
  assert.equal(await page.locator("#root .no-sessions", { hasText: "No Claude Code config" }).count(), 0);
  // (the heading first, its row right under it, then lab's section)
  const order = await page.locator("#root .this-computer, #root .here-running, #root section.host").evaluateAll((all) => all.map((e) => e.className.split(" ")[0] + (e.classList.contains("this-computer") ? ".this-computer" : "")));
  assert.deepEqual(order, ["host.this-computer", "here-running", "host"]);
  // (review H10) the Projects tab says it's hidden, with the way back, never "No projects yet" for it
  await page.locator(".tab-btn", { hasText: "Projects" }).click();
  const hiddenLine = page.locator(".projects .here-hidden-line");
  await hiddenLine.waitFor({ timeout: 20000 });
  assert.equal(await hiddenLine.locator(".muted").innerText(), "This computer is hidden, so its projects aren't listed.");
  assert.equal(await page.locator(".empty-title", { hasText: "No projects yet" }).count(), 0);
  await hiddenLine.getByRole("button", { name: "Show This Computer", exact: true }).click();
  assert.ok(await until(async () => (await hiddenLine.count()) === 0, 20000), "shown again from the Projects tab");
  await page.locator(".tab-btn", { hasText: "Talpy Den" }).click();
  assert.ok(await until(async () => !(await hidden()) && (await accounts().count()) > 0, 20000));
  await eye("Hide This Computer").click();
  assert.ok(await until(hidden, 20000));

  // the … menu: Show This Computer while it's hidden (no Hide), Hide This Computer once it's shown (no Show)
  const whileHidden = await fromMenu("Show This Computer");
  assert.ok(whileHidden.includes("Show This Computer") && !whileHidden.includes("Hide This Computer"), whileHidden.join(" | "));
  assert.ok(await until(async () => !(await hidden()) && (await accounts().count()) > 0, 20000), "shown from the … menu");
  await moreButton().click();
  await page.locator(".toolbar-menu").waitFor({ timeout: 10000 });
  const whileShown = await menuItems();
  await page.keyboard.press("Escape");
  assert.ok(whileShown.includes("Hide This Computer") && !whileShown.includes("Show This Computer"), whileShown.join(" | "));

  // the hosts list: This computer first, ticked while it shows; unticked, hidden; ticked again, shown
  assert.deepEqual(await hostsList(["This computer"]), [["This computer", true], ["lab", true]]);
  assert.ok(await until(hidden, 20000), "unticked in the hosts list: hidden");
  assert.deepEqual(await hostsList(["This computer"]), [["This computer", false], ["lab", true]]);
  assert.ok(await until(async () => !(await hidden()) && (await accounts().count()) > 0, 20000), "ticked again: shown");

  // the last host taken off yourself: hidden, then lab's section's Disconnect: this computer shows again, and
  // the choice is back to shown (so a host picked later doesn't hide it)
  await eye("Hide This Computer").click();
  assert.ok(await until(hidden, 20000));
  await page.locator("#root section.host").getByRole("button", { name: "Disconnect from lab", exact: true }).click();
  assert.ok(await until(async () => (await head().count()) === 0 && (await accounts().count()) > 0, 20000), "no host left: this computer shown, no heading");
  assert.ok(await until(() => settings().hideThisComputer === undefined, 10000), JSON.stringify(settings()));
  assert.equal(await hidden(), false);
  assert.deepEqual((await hostsList(null))[0], ["This computer", true]);
});
