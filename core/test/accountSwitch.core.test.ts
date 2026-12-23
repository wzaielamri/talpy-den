// The account switch on its host alone (no vscode): making another account the default reloads the window a
// moment after VS Code's Claude setting is written. A window's session that closes meanwhile (the core outlives
// its windows) takes that reload with it. (Its picks, its messages and a Remote-SSH window's switch:
// vscode/test/accountSwitch.test.ts.) In the test environment (support/modes.ts: a made-up home), with a second
// account folder made in it.

import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as path from "node:path";
import { test } from "node:test";
import { AccountSwitch } from "../src/accountSwitch";
import type { Dashboard } from "../src/dashboard";
import type { Group } from "../src/shared/types";
import { FakeHost } from "./fakeHost";
import { FakeEditor } from "./support/fakePorts";
import { sleep, testEnvironment } from "./support/modes";

// An account of this computer that VS Code's Claude doesn't run on (its folder made in the made-up home)
function otherAccount(): Group {
  const dir = path.join(testEnvironment().home, ".claude-work");
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, "settings.json"), "{}");
  return { name: "work", title: "work · Team", id: "work", chatProfile: ".claude-work", profileKeys: [".claude-work"], sessions: [] } as unknown as Group;
}

// A switch to group, made default (Make Default), on its own FakeHost: what it reloaded
async function switched(group: Group, closeFirst: boolean): Promise<FakeHost> {
  const fake = new FakeHost();
  fake.answer.message = (_text, actions) => actions.find((a) => a === "Make Default");
  const editor = new FakeEditor();
  editor.answers.panelProfileKey = ".claude";
  const dash = { state: () => ({ status: { groups: [] } }) } as unknown as Dashboard;
  const account = new AccountSwitch(fake, editor, dash, { add: async () => undefined, manage: async () => undefined });
  await account.switchTo(group);
  assert.equal(fake.recorded.updates.length, 1, "VS Code's Claude setting written");
  if (closeFirst) account.dispose();
  await sleep(500); // (the reload comes 300 ms after the write)
  return fake;
}

test("no Claude account here: Default Claude Account… says so, with Add Agent… for the first one", async () => {
  const fake = new FakeHost({ client: "app" });
  fake.answer.message = () => "Add Agent…";
  const dash = { state: () => ({ status: { groups: [{ id: "codex", agent: "acp:codex-acp", name: "Codex" }] }, hosts: [] }) } as unknown as Dashboard;
  await new AccountSwitch(fake, new FakeEditor(), dash, { add: async () => assert.fail("not another account"), manage: async () => undefined }).switch();
  assert.deepEqual([fake.recorded.messages.map((m) => m.text), fake.recorded.settingsOpened],
    [["There's no Claude account on this computer. To add one, choose Add Agent…, then Claude Code."], ["addAgent:"]]);
});

test("an account switch's reload doesn't come once its window's session has closed", async () => {
  const group = otherAccount();
  assert.equal((await switched(group, false)).recorded.reloads, 1, "the window reloads");
  assert.equal((await switched(group, true)).recorded.reloads, 0, "closed first: no reload");
});
