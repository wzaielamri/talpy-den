// The tray's badge for a chat that finishes while you don't look at the dashboard, in the real app and its core
// (support/world.ts: a home of made-up chats, one of them running, a desktop with a tray and a notification server).
// The icon itself isn't made on the headless platform (tray.ts), so what's checked is the view the core sends the tray
// (talpyDenTest.tray.view): the badge's count of the chats that finished unseen (green), and the count of turns that
// did, whose growth pulses the icon (tray.test.ts draws both). Release 4, the owner: "the tray doesn't show any
// notifications when something finishes": with a Talpy Chat window focused and the dashboard open behind it, every
// finish counted as seen, and each move between the app's windows cleared what was unseen.

import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import type { ElectronApplication } from "playwright-core";
import { display, makeWorld, until, type World } from "./support/world";

const shown = display();
const skip = { skip: "skip" in shown ? shown.skip : false };
const TURN = "b0000000-0000-4000-8000-000000000003"; // (fake_chats.py's "Bench turn chat", running)
const SHORT = "b0000000-0000-4000-8000-000000000001"; // ("Bench short chat": its window opened)
let world: World | undefined;
let app: ElectronApplication;

type Test = {
  talpyDenTest: {
    tray: { view?: { badge: { waiting: number; finished: number }; blink?: { finishes: number }; status: { overall: string } } };
    pages: { visible: boolean; focused: boolean; hide(): void; show(): Promise<void> };
    chats: { focused: boolean };
    session: { run(call: unknown): Promise<void> };
  };
};

before(async () => {
  if ("skip" in shown) return;
  // (a turn of a few seconds counts: notifyDoneMinSeconds 0)
  world = await makeWorld(shown.kind, { chats: true, tray: true, notifications: true, settings: { notifyDoneMinSeconds: 0, chatOpensIn: "window" }, live: [{ id: TURN, state: "working" }] });
}, { timeout: 120000 });

after(async () => {
  await world?.dispose();
});

// What the tray shows (the core's view of the window), and which of the app's windows has the focus
const now = () => app.evaluate(() => {
  const t = (globalThis as unknown as Test).talpyDenTest;
  const view = t.tray.view;
  return { overall: view?.status.overall, finished: view?.badge.finished ?? 0, finishes: view?.blink?.finishes ?? 0,
           dashboard: { visible: t.pages.visible, focused: t.pages.focused }, chatFocused: t.chats.focused };
});

// The running chat's turn: at work, then over (idle), as the tray's view says
async function turn(): Promise<void> {
  world!.work(TURN);
  assert.ok(await until(async () => (await now()).overall === "working", 60000), JSON.stringify(await now()));
  await new Promise((done) => setTimeout(done, 1500)); // (a turn the core sees begin and end)
  world!.end(TURN);
  assert.ok(await until(async () => (await now()).overall === "idle", 60000), JSON.stringify(await now()));
}

test("a chat that finishes while the dashboard is in the tray, or behind a chat's window, gives the tray its green count", { ...skip, timeout: 300000 }, async () => {
  app = await world!.launch(["--hidden"]);
  assert.ok(await until(async () => (await now()).overall === "working", 60000), JSON.stringify(await now()));
  // in the tray: the turn ends unseen, a count and a pulse, and a desktop notification
  world!.end(TURN);
  assert.ok(await until(async () => (await now()).finished === 1, 60000), JSON.stringify(await now()));
  assert.equal((await now()).finishes, 1, "its pulse");
  assert.ok(await until(() => world!.notices().some((n) => n.summary === "Bench turn chat finished"), 30000), JSON.stringify(world!.notices()));
  // the dashboard shown, with the focus: seen
  await app.evaluate(() => (globalThis as unknown as Test).talpyDenTest.pages.show());
  assert.ok(await until(async () => (await now()).finished === 0, 30000), JSON.stringify(await now()));
  // a chat's window opened (focused), the dashboard open behind it: not looked at
  await app.evaluate((_electron, id) => (globalThis as unknown as Test).talpyDenTest.session.run({ call: "openChat", chat: { key: id, sessionId: id, chatId: id } }), SHORT);
  assert.ok(await until(async () => (await now()).chatFocused, 30000), JSON.stringify(await now()));
  assert.deepEqual((await now()).dashboard, { visible: true, focused: false });
  await turn();
  assert.ok(await until(async () => (await now()).finished === 1, 30000), `unseen: ${JSON.stringify(await now())}`);
  assert.equal((await now()).finishes, 2, "its pulse");
  // the dashboard's window focused: seen
  await app.evaluate(() => (globalThis as unknown as Test).talpyDenTest.pages.show());
  assert.ok(await until(async () => (await now()).finished === 0, 30000), JSON.stringify(await now()));
});
