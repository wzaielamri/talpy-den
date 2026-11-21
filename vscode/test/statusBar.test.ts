// The status bar shows Talpy, held still in the panel icon's pose for the
// state, from the extension's own icon font. Its spinner ($(loading~spin))
// had VS Code redraw the window 60 times a second while a chat worked: about
// 8% of a core, under other windows too (measured 2026-11-02). (What it says,
// worked out from the state: core/test/windowView.core.test.ts.)

import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as path from "node:path";
import { test } from "node:test";
import { demoState } from "../../core/src/shared/demo";
import type { Group, Overall, SessionState, ViewState } from "../../core/src/shared/types";
import { statusBarView } from "../../core/src/windowView";
import { StatusBar } from "../src/statusBar";
import { recorded, ThemeColor } from "./vscode-stub";

const NOW = 1_800_000_000_000;
const STATES: Overall[] = ["waiting", "working", "idle", "none"];

test("every state has its Talpy in the extension's icon font", () => {
  const manifest = JSON.parse(fs.readFileSync("package.json", "utf8"));
  const icons = manifest.contributes.icons;
  const chars = new Set<string>();
  for (const s of STATES) {
    const icon = icons[`talpy-den-${s}`];
    assert.ok(icon, `an icon for ${s}`);
    assert.ok(fs.existsSync(path.resolve(icon.default.fontPath)), icon.default.fontPath);
    assert.match(icon.default.fontCharacter, /^\\E00[0-3]$/);
    chars.add(icon.default.fontCharacter);
  }
  assert.equal(chars.size, STATES.length, "a glyph each");
});

function withStates(state: ViewState, to: SessionState[]): ViewState {
  const copy: ViewState = JSON.parse(JSON.stringify(state));
  let i = 0;
  for (const g of copy.status?.groups ?? []) {
    const n = Math.max(0, Math.min(g.sessions.length, to.length - i));
    g.sessions = g.sessions.slice(0, n).map((s) => ({ ...s, state: to[i++] }));
  }
  copy.hosts = [];
  return copy;
}

// One item, not two: Talpy still (before the first view too), the waiting count on the warning background, a
// high usage in the error colour; with two or more accounts its hover names the one VS Code's Claude runs on and
// links to switching it, the one command it may run
test("the status bar item renders the window's view: Talpy still, its colours, and its hover's one link", () => {
  const bar = new StatusBar();
  const item = recorded.statusBarItems.at(-1)! as (typeof recorded.statusBarItems)[number] & { color: unknown; accessibilityInformation: unknown };
  assert.equal(item.text, "$(talpy-den-none)");
  const state = withStates(demoState(NOW), ["waiting", "working"]);
  const own = state.status!.groups.find((g) => g.profileKeys.includes(".claude") && g.limits?.windows.length)!;
  const other: Group = { ...own, id: "work", name: "work", title: "work · Team", profileKeys: [".claude-work"], sessions: [], limits: null };
  state.status!.groups.push(other);
  const pct = `${Math.round(own.limits!.windows[0].pct)}%`;
  const shown = { name: own.name, group: own, tip: `VS Code's Claude runs on ${own.title}.`, link: "Change the default account…" };
  const view = statusBarView(state, shown, true);
  bar.render(view);
  assert.equal(item.text, `$(talpy-den-waiting) 1 · ${own.name} ${pct}`);
  assert.deepEqual([item.backgroundColor, item.color], [new ThemeColor("statusBarItem.warningBackground"), undefined]);
  const tip = item.tooltip as { value: string; isTrusted: unknown; supportThemeIcons: unknown };
  assert.ok(tip.value.includes(`VS Code's Claude runs on ${own.title}. [$(account) Change the default account…](command:talpyDen.switchAccount)`), tip.value);
  assert.equal(tip.value, `**Talpy Den** (demo data)\n\n${view.lines.map((l) => l + "\n\n").join("")}---\n\n` +
                          `VS Code's Claude runs on ${own.title}. [$(account) Change the default account…](command:talpyDen.switchAccount)`);
  assert.deepEqual([tip.isTrusted, tip.supportThemeIcons], [{ enabledCommands: ["talpyDen.switchAccount"] }, true]);
  assert.deepEqual(item.accessibilityInformation, { label: view.label });
  // one account: nothing to tell apart, no name, no link
  bar.render(statusBarView(state, null, true));
  assert.equal(item.text, `$(talpy-den-waiting) 1 · ${pct}`);
  assert.ok(!(item.tooltip as { value: string }).value.includes("command:"));
  assert.equal((item.tooltip as { isTrusted?: unknown }).isTrusted, undefined);
  // the usage high while nothing waits: in the error colour, no warning
  bar.render({ ...statusBarView(withStates(demoState(NOW), ["working"]), null, true), usageHigh: true });
  assert.deepEqual([item.backgroundColor, item.color], [undefined, new ThemeColor("errorForeground")]);
  assert.match(item.text, /^\$\(talpy-den-working\) 1 · \d+%$/);
  assert.doesNotMatch(fs.readFileSync("src/statusBar.ts", "utf8"), /~spin/);
  bar.dispose();
});
