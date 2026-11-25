// The chat area as the app keeps it (core/src/app/areaState.ts): its layout and view in the app's state file
// (ui.area), what validArea takes and nothing else, written at most once a second; and each view's window size (Q13:
// the dashboard alone narrow, beside the chat area as wide as it and a chat window together, each then its own).

import assert from "node:assert/strict";
import { mock, test } from "node:test";
import { AREA_KEY, AreaKeeper, VIEW_SIZES_KEY, viewSize } from "../src/app/areaState";
import type { StateFile } from "../src/app/stateFile";
import { type AreaState, EMPTY_AREA, tileKey } from "../src/shared/area";
import type { AreaView } from "../src/shared/area";

// The app's state file as the keeper uses it: what it holds, and each write (key, value, when)
function stateFile(values: Record<string, unknown> = {}) {
  const writes: { key: string; value: unknown; at: number }[] = [];
  const file = {
    writes,
    get: <T>(key: string, fallback: T): T => (key in values ? (values[key] as T) : fallback),
    update: async (key: string, value: unknown) => {
      values[key] = value;
      writes.push({ key, value, at: Date.now() });
    },
  };
  return file as typeof file & StateFile;
}

test("AreaKeeper keeps what validArea takes, written at most once a second; a bad one is refused and logged once", () => {
  mock.timers.enable({ apis: ["Date", "setTimeout"], now: 5_000_000 });
  try {
    const logs: string[] = [];
    const state = stateFile();
    const keeper = new AreaKeeper(state, (m) => void logs.push(m));
    const views: AreaView[] = [];
    keeper.onDidChangeView((v) => void views.push(v));
    assert.deepEqual(keeper.area, EMPTY_AREA, "nothing kept: the dashboard alone");
    const chat = { key: "k", sessionId: "s-1", profileDir: "/p", name: "fix-auth" };
    const both: AreaState = { ...EMPTY_AREA, view: "both", root: { tile: { key: tileKey(chat), chat, card: false } }, active: tileKey(chat) };
    assert.equal(keeper.update(both), true);
    assert.deepEqual(keeper.area, both);
    assert.deepEqual(views, ["both"], "the view changed: told");
    mock.timers.tick(0);
    assert.deepEqual(state.writes.map((w) => [w.key, w.value]), [[AREA_KEY, both]], "the first at once");
    const wider = { ...both, dashWidth: 520 };
    const wider2 = { ...both, dashWidth: 560 };
    assert.equal(keeper.update(wider), true);
    mock.timers.tick(300);
    assert.equal(keeper.update(wider2), true);
    assert.deepEqual(views, ["both"], "the same view: not told again");
    mock.timers.tick(699);
    assert.equal(state.writes.length, 1, "a second hasn't passed");
    mock.timers.tick(1);
    assert.deepEqual(state.writes.map((w) => w.value), [both, wider2], "the newest, a second after the last write");
    assert.equal(state.writes[1].at - state.writes[0].at, 1000);
    // the same again: nothing to write
    assert.equal(keeper.update(JSON.parse(JSON.stringify(wider2))), true);
    mock.timers.tick(2000);
    assert.equal(state.writes.length, 2);
    // a bad one: refused, the area as it was, one line in the log, nothing written
    assert.equal(keeper.update({ ...wider2, view: "sideways" }), false);
    assert.equal(keeper.update({ ...wider2, root: { split: "row", sizes: [1], children: [wider2.root] } }), false);
    assert.deepEqual(keeper.area, wider2);
    assert.equal(logs.length, 2, logs.join("\n"));
    assert.match(logs[0], /chat area/i);
    mock.timers.tick(2000);
    assert.equal(state.writes.length, 2);
    // what's kept is the next keeper's; one kept that isn't an area is the dashboard alone, said once
    assert.deepEqual(new AreaKeeper(state, () => undefined).area, wider2);
    const broken: string[] = [];
    assert.deepEqual(new AreaKeeper(stateFile({ [AREA_KEY]: { v: 1, view: "both" } }), (m) => void broken.push(m)).area, EMPTY_AREA);
    assert.equal(broken.length, 1);
    // disposed: what's waiting is written, then nothing more
    keeper.update({ ...wider2, view: "area" });
    keeper.dispose();
    assert.deepEqual(state.writes.at(-1)?.value, { ...wider2, view: "area" });
    assert.equal(keeper.update(both), false);
  } finally {
    mock.timers.reset();
  }
});

test("viewSize: each view's own; both's first is the dashboard's width and 760, and 860 high", () => {
  assert.equal(VIEW_SIZES_KEY, "ui.viewSizes");
  // the first time: the dashboard alone 440 × 780 (as before); beside the chat area a chat window's width more, and
  // a chat window's height (Q13: 1200 × 860); the chat area alone, as both were
  assert.deepEqual(viewSize("dashboard", {}, 440), { width: 440, height: 780 });
  assert.deepEqual(viewSize("both", {}, 440), { width: 1200, height: 860 });
  assert.deepEqual(viewSize("both", {}, 520), { width: 1280, height: 860 }, "a dashboard made wider: as wide");
  assert.deepEqual(viewSize("area", {}, 440), { width: 1200, height: 860 });
  // then each view's own
  const kept = { dashboard: { width: 480, height: 900 }, both: { width: 1400, height: 1000 }, area: { width: 900, height: 700 } };
  assert.deepEqual(viewSize("dashboard", kept, 440), { width: 480, height: 900 });
  assert.deepEqual(viewSize("both", kept, 440), { width: 1400, height: 1000 });
  assert.deepEqual(viewSize("area", kept, 440), { width: 900, height: 700 });
  assert.deepEqual(viewSize("area", { both: kept.both }, 440), { width: 1400, height: 1000 }, "the chat area's first: both's as you left it");
  // a kept size that isn't a window's: the first time's
  for (const bad of [{ width: 100, height: 900 }, { width: "1400", height: 900 }, { width: 1400.5, height: 900 }, null, "big"]) {
    assert.deepEqual(viewSize("both", { both: bad as never }, 440), { width: 1200, height: 860 }, JSON.stringify(bad));
  }
});
