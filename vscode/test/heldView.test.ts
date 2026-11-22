// The dashboard's page while nobody sees it (webview/util/heldView.ts, which main.tsx feeds): its host says it isn't
// visible (another view in front, the sidebar closed; in the app, the window hidden or minimized, or the screen
// locked). The state and the live views it's sent meanwhile are kept, not drawn, so nothing on the page changes (each
// change drawn would be a frame, as the beat's that stopped); once it's seen again, the newest is drawn, as Kept draws
// a tab shown again.

import assert from "node:assert/strict";
import { test } from "node:test";
import { demoState } from "../../core/src/shared/demo";
import type { LiveView, ViewState } from "../../core/src/shared/types";
import { HeldView } from "../webview/util/heldView";

const NOW = 1_800_000_000_000;

function page() {
  const drawn: string[] = [];
  const held = new HeldView({
    state: (s: ViewState) => void drawn.push(`state ${s.now}`),
    live: (l: Record<string, LiveView>) => void drawn.push(`live ${Object.keys(l).join(",")}`),
  });
  const state = (at: number): ViewState => ({ ...demoState(NOW), now: at });
  const live = (...ids: string[]): Record<string, LiveView> => Object.fromEntries(ids.map((id) => [id, { sessionId: id, pid: 1, at: 1, state: "working" } as LiveView]));
  return { held, drawn, state, live };
}

test("seen, what the page is sent is drawn at once", () => {
  const p = page();
  p.held.gotState(p.state(1));
  p.held.gotLive(p.live("a"));
  assert.deepEqual(p.drawn, ["state 1", "live a"]);
});

test("while nobody sees it, the state and the live views are kept, and the newest drawn once it's seen", () => {
  const p = page();
  p.held.gotState(p.state(1));
  p.held.visible(false);
  p.held.gotState(p.state(2));
  p.held.gotLive(p.live("a"));
  p.held.gotState(p.state(3));
  p.held.gotLive(p.live("b"));
  p.held.gotLive(p.live("c"));
  assert.deepEqual(p.drawn, ["state 1"], "nothing drawn meanwhile");
  p.held.visible(true);
  assert.deepEqual(p.drawn, ["state 1", "state 3", "live c"], "the newest state, then the live views since");
  p.held.visible(false);
  p.held.gotLive(p.live("d"));
  p.held.gotState(p.state(4)); // (its own live views: those before it are older)
  p.held.visible(true);
  p.held.visible(true);
  assert.deepEqual(p.drawn, ["state 1", "state 3", "live c", "state 4"]);
  // hidden with nothing sent: nothing to draw when it's seen again
  p.held.visible(false);
  p.held.visible(true);
  assert.equal(p.drawn.length, 4);
});
