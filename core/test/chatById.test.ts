// session.ts chatById: the chat VS Code's chat tab names by its id (a resource dropped on the editor area, or the tab
// brought back as the window starts), from every list the dashboard has; a machine whose first check hasn't come is
// waited for, a host's too while it isn't listed yet
import assert from "node:assert/strict";
import { test } from "node:test";
import { Emitter } from "../src/events";
import { chatById, chatNowOf, type ChatByIdDash } from "../src/session";
import { demoState } from "../src/shared/demo";
import { chatRefOf } from "../src/shared/model";
import type { ChatRef, ViewState } from "../src/shared/types";

const ID = "d0000000-0000-4000-8000-000000000001";
const ref = (host?: string): ChatRef => ({ key: "k", sessionId: ID, chatId: ID, name: "More chat", kind: "chat", pid: null, ...(host ? { host } : {}) }) as ChatRef;

function stub(state: Partial<ViewState>, o: { more?: (host: string, id: string) => ChatRef | null; shown?: string[] } = {}) {
  const changed = new Emitter<void>();
  let now = { status: null, hosts: [], ...state } as unknown as ViewState;
  const dash: ChatByIdDash = {
    state: () => now,
    onState: changed.event as never,
    openChatById: () => null,
    moreChatById: o.more ?? (() => null),
    shownHosts: () => o.shown ?? [],
    projects: async () => ({}),
    readHostProjects: async () => undefined,
  };
  return { dash, set(s: Partial<ViewState>) { now = { ...now, ...s }; changed.fire(); } };
}

test("chatById finds a chat only Show more or the Projects tab lists", async () => {
  const asked: [string, string][] = [];
  const { dash } = stub({ status: { groups: [] } as never }, { more: (host, id) => (asked.push([host, id]), id === ID ? ref() : null) });
  assert.equal((await chatById(dash, "", ID))?.name, "More chat");
  assert.equal(await chatById(dash, "", "d0000000-0000-4000-8000-000000000002"), null);
  assert.deepEqual(asked.map((a) => a[0]), ["", "", ""], "the one no list has: looked for again once the Projects tab's listing is read");
});

test("chatById waits for a shown host listed only later (its first check), not for a host that isn't shown", async () => {
  const { dash, set } = stub({ status: { groups: [] } as never }, { shown: ["lab"], more: (host) => (host === "lab" && listed ? ref("lab") : null) });
  let listed = false;
  const asked = chatById(dash, "lab", ID, "", 5000);
  let answer: ChatRef | null | undefined;
  void asked.then((a) => (answer = a));
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(answer, undefined, "waits: the host isn't listed yet (Python's check first)");
  set({ hosts: [{ name: "lab" }] as never });
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(answer, undefined, "listed, its check not come yet: still waits");
  listed = true;
  set({ hosts: [{ name: "lab", result: { groups: [] } }] as never });
  assert.equal((await asked)?.host, "lab");
  // a host that isn't shown: not waited for
  const t0 = Date.now();
  assert.equal(await chatById(dash, "elsewhere", ID, "", 5000), null);
  assert.ok(Date.now() - t0 < 1000);
  // a shown host whose check failed: not waited for
  set({ hosts: [{ name: "lab", error: "unreachable" }] as never });
  listed = false;
  assert.equal(await chatById(dash, "lab", ID, "", 5000), null);
});

// An older chat no list read so far has (its tab brought back before the Projects tab or Show more was read): the
// Projects tab's listing is read for it, this computer's or its host's; not for a host that isn't shown or didn't answer
test("chatById reads the Projects listing for a chat no list has yet", async () => {
  const read: string[] = [];
  let projectsRead = false;
  const { dash } = stub({ status: { groups: [] } as never, hosts: [{ name: "lab", result: { groups: [] } }, { name: "down", error: "unreachable" }] as never },
                             { shown: ["lab", "down"], more: (host) => (projectsRead ? ref(host || undefined) : null) });
  Object.assign(dash, {
    projects: async () => (read.push(""), (projectsRead = true), {}),
    readHostProjects: async (host: string) => { read.push(host); projectsRead = true; },
  });
  assert.equal((await chatById(dash, "", ID))?.name, "More chat");
  projectsRead = false;
  assert.equal((await chatById(dash, "lab", ID))?.host, "lab");
  projectsRead = false;
  assert.equal(await chatById(dash, "down", ID), null);
  assert.equal(await chatById(dash, "elsewhere", ID), null);
  assert.deepEqual(read, ["", "lab"], "only this computer's and lab's");
  // nothing there either: none
  Object.assign(dash, { projects: async () => (read.push(""), {}) });
  projectsRead = false;
  assert.equal(await chatById(dash, "", ID), null);
});

// The tray's item names a chat by its row's key, else its id: a claude-acp chat and the Claude chat of its id each by
// the profile it names
test("chatNowOf: a claude-acp chat and the Claude chat of its id, each found as its own", () => {
  const demo = demoState(Date.now());
  const groups = demo.status!.groups;
  const claude = groups[0].sessions[0];
  const id = claude.chatId || claude.sessionId;
  const agent = { ...claude, key: `acp||acp:claude-acp|${id}`, profileDir: "acp:claude-acp", entrypoint: "acp", name: "Its agent's" };
  const state = { ...demo, status: { ...demo.status!, groups: [{ ...groups[0], id: "acp:claude-acp", sessions: [agent], recent: [], starred: [] }, ...groups] } };
  const dash = { state: () => state, moreChat: () => null };
  const stale = (profileDir: string) => ({ key: "an/old/key", sessionId: id, chatId: id, profileDir, name: "x", kind: "chat", pid: null }) as ChatRef;
  assert.deepEqual(chatNowOf(dash as never, stale("acp:claude-acp")), chatRefOf(agent));
  assert.deepEqual(chatNowOf(dash as never, stale(claude.profileDir)), chatRefOf(claude));
  // (by its row's key: that row, whatever the profile)
  assert.deepEqual(chatNowOf(dash as never, { ...stale(claude.profileDir), key: agent.key }), chatRefOf(agent));
});

// VS Code's chat tab names a chat by its id (a Claude chat's: its resource has no profile), another agent's by its
// profile too: a claude-acp chat and the Claude chat of its id each found as its own, the one Talpy Chat has open too;
// Show more and the Projects tab are Claude's alone
test("chatById: a claude-acp chat and the Claude chat of its id, each by the profile named (none: Claude's)", async () => {
  const demo = demoState(Date.now());
  const groups = demo.status!.groups;
  const claude = groups[0].sessions[0];
  const id = claude.chatId || claude.sessionId;
  const agent = { ...claude, key: `acp||acp:claude-acp|${id}`, profileDir: "acp:claude-acp", entrypoint: "acp", name: "Its agent's" };
  const state = { ...demo, status: { ...demo.status!, groups: [{ ...groups[0], id: "acp:claude-acp", sessions: [agent], recent: [], starred: [] }, ...groups] } };
  const more: string[] = [];
  const { dash } = stub(state, { more: (_host, asked) => (more.push(asked), null) });
  assert.deepEqual(await chatById(dash, "", id), chatRefOf(claude));
  assert.deepEqual(await chatById(dash, "", id, claude.profileDir), chatRefOf(claude));
  assert.deepEqual(await chatById(dash, "", id, "acp:claude-acp"), chatRefOf(agent));
  // (one Talpy Chat has open that no list has: of its own agent too)
  const open = { key: "open-key", sessionId: "o1", chatId: "o1", profileDir: "acp:claude-acp", name: "Open one", kind: "chat", pid: null } as ChatRef;
  Object.assign(dash, { openChatById: (_host: string, asked: string, profile: string) => (asked === "o1" && profile === "acp:claude-acp" ? open : null) });
  assert.deepEqual(await chatById(dash, "", "o1", "acp:claude-acp"), open);
  more.length = 0;
  assert.equal(await chatById(dash, "", "o2", "acp:claude-acp"), null);
  assert.deepEqual(more, [], "an agent's chat: never Show more's or the Projects tab's");
});
