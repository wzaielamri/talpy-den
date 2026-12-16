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
  const asked = chatById(dash, "lab", ID, 5000);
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
  assert.equal(await chatById(dash, "elsewhere", ID, 5000), null);
  assert.ok(Date.now() - t0 < 1000);
  // a shown host whose check failed: not waited for
  set({ hosts: [{ name: "lab", error: "unreachable" }] as never });
  listed = false;
  assert.equal(await chatById(dash, "lab", ID, 5000), null);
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
  // (a folder's name no list has, its account removed, renamed or hidden: the Claude chat of that id, as 1.32.0)
  for (const profileDir of [".claude-nobody", "Claude Gone", "clâude"])
    assert.deepEqual(chatNowOf(dash as never, stale(profileDir)), chatRefOf(claude), profileDir);
  // by its id, only one that's an id, of a profile that's one (chatProfileOf: not an agent's malformed, nor a path), on a
  // machine named as one: else none, never the Claude chat of that id
  for (const odd of [stale("/somewhere/else"), stale("acp:../x"), stale("acp:"), stale(".."), { ...stale(claude.profileDir), host: 7 },
                     { ...stale(claude.profileDir), sessionId: "../x", chatId: "../x" }, { ...stale(claude.profileDir), chatId: `-${id}` }] as ChatRef[])
    assert.equal(chatNowOf(dash as never, odd), null, JSON.stringify(odd));
});

// VS Code's chat tab names a chat by its id: a Claude chat's (its resource's id is one of Claude's, and names no other
// agent), so never the claude-acp chat of that id, listed first; nor a chat only another agent's rows have
test("chatById: the Claude chat of its id, never a claude-acp chat of that id", async () => {
  const demo = demoState(Date.now());
  const groups = demo.status!.groups;
  const claude = groups[0].sessions[0];
  const id = claude.chatId || claude.sessionId;
  const agent = { ...claude, key: `acp||acp:claude-acp|${id}`, profileDir: "acp:claude-acp", entrypoint: "acp", name: "Its agent's" };
  const only = { ...agent, key: "acp||acp:claude-acp|a-only", sessionId: "a-only", chatId: "a-only" };
  const state = { ...demo, status: { ...demo.status!, groups: [{ ...groups[0], id: "acp:claude-acp", sessions: [agent, only], recent: [], starred: [] }, ...groups] } };
  const { dash } = stub(state);
  assert.deepEqual(await chatById(dash, "", id), chatRefOf(claude));
  assert.equal(await chatById(dash, "", "a-only"), null);
});

// This computer's other agents' chats alone (Status.agentsOnly: before its check answers, or while it fails) aren't its
// check's answer: a chat tab brought back waits for it all the same, and the Projects tab isn't read for it till then
test("chatById waits for this computer's check while only its agents' chats are listed", async () => {
  const read: string[] = [];
  const { dash, set } = stub({ status: { groups: [], agentsOnly: true } as never }, { more: (_host, id) => (listed && id === ID ? ref() : null) });
  Object.assign(dash, { projects: async () => (read.push(""), {}) });
  let listed = false;
  let answer: ChatRef | null | undefined;
  void chatById(dash, "", ID, 5000).then((a) => (answer = a));
  await new Promise((r) => setTimeout(r, 20));
  assert.deepEqual([answer, read], [undefined, []], "waits: no answer of the check's yet");
  listed = true;
  set({ status: { groups: [] } as never });
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(answer?.name, "More chat");
  // given up on (a short wait), the Projects tab isn't read while only agents' chats are listed
  listed = false;
  set({ status: { groups: [], agentsOnly: true } as never });
  assert.equal(await chatById(dash, "", ID, 20), null);
  assert.deepEqual(read, []);
});
