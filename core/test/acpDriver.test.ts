// Talpy Chat's write side for another coding agent's chat (core/src/agents/acp/driver.ts): your message, Stop, an answer
// to what it asks, one of its settings and its box's / list, each through the agents' host (a fake here: what it was
// asked), never pane.py.

import assert from "node:assert/strict";
import { test } from "node:test";
import { turnStarted } from "../src/agents/acp/chat";
import { AcpDriver } from "../src/agents/acp/driver";
import { ACP_OPTION, type AskShown, type ChatRef } from "../src/shared/types";
import { AGENT_T0, askOf, FakeAgents, offersWith } from "./support/fakeAgents";

const chatOf = (agents: FakeAgents, o: Partial<ChatRef> = {}): ChatRef =>
  ({ key: agents.key, sessionId: "g1", chatId: "g1", profileDir: "acp:gemini", name: "Fix it", cwd: "/w/app", kind: "chat", pid: null, ...o });
const shownOf = (request: string): AskShown => ({ request, toolUse: "tool/t1", line: "Run npm test" });
const PNG = { mime: "image/png", data: "iVBORw0KGgo=" };

test("a message goes to the agents' host: sent now, or queued while it works; a refused send keeps the host's words", async () => {
  const agents = new FakeAgents();
  const driver = new AcpDriver(agents.host);
  assert.deepEqual(await driver.send(chatOf(agents), "Fix the tests", []), { ok: true, message: "", went: true });
  // (a / command of the agent's goes as it was typed: ACP agents take them as text)
  assert.deepEqual(await driver.send(chatOf(agents), "/create_plan the parser", [], { how: "enter" }), { ok: true, message: "", went: true });
  agents.sendAnswer = { ok: true, queued: true, message: "Queued: it goes when the agent's turn ends." };
  assert.deepEqual(await driver.send(chatOf(agents), "And the docs", []), { ok: true, message: "Queued: it goes when the agent's turn ends." });
  // (its launch needs your yes first: the message isn't sent, and back in the box with why)
  agents.sendAnswer = { ok: false, queued: false, message: "Allow this command first" };
  assert.deepEqual(await driver.send(chatOf(agents), "Once more", []), { ok: false, message: "Allow this command first" });
  assert.deepEqual(agents.asked, [["send", agents.key, "Fix the tests", []], ["send", agents.key, "/create_plan the parser", []],
                                  ["send", agents.key, "And the docs", []], ["send", agents.key, "Once more", []]]);
});

test("Claude's other ways to send are refused with the agent's name; pictures as the host's rule has them", async () => {
  const agents = new FakeAgents();
  const driver = new AcpDriver(agents.host);
  for (const how of ["copy", "panel", "takeover", "background"] as const)
    assert.deepEqual(await driver.send(chatOf(agents), "Fix it", [], { how }), { ok: false, message: "Not available for Gemini CLI." });
  assert.deepEqual(agents.asked, []);
  assert.equal(driver.name(chatOf(agents)), "Gemini CLI");
  // (whether it takes pictures, asked before they're read: the agent said none; one that takes them; one that hasn't
  // said yet, a chat still opening, may)
  assert.equal(driver.takesPictures(chatOf(agents)), false);
  const seeing = new FakeAgents({ offers: offersWith({ image: true }) });
  assert.equal(new AcpDriver(seeing.host).takesPictures(chatOf(seeing)), true);
  const opening = new FakeAgents({ offers: null });
  assert.equal(new AcpDriver(opening.host).takesPictures(chatOf(opening)), true);
  // (they go with the message, what you wrote as its draft)
  assert.equal((await new AcpDriver(seeing.host).send(chatOf(seeing), "Look [Image #1]", [PNG], { draft: "Look [Image: /p/a.png]" })).ok, true);
  assert.deepEqual(seeing.asked, [["send", seeing.key, "Look [Image #1]", [PNG], "Look [Image: /p/a.png]"]]);
  // (a chat the host doesn't have open)
  assert.deepEqual(await driver.send(chatOf(agents, { key: "acp||acp:gemini|gone", chatId: "gone", sessionId: "gone" }), "Hi", []),
                   { ok: false, message: "This chat isn't open anymore." });
});

test("Stop cancels the agent's turn; one at rest has nothing to stop", async () => {
  const agents = new FakeAgents();
  const driver = new AcpDriver(agents.host);
  assert.deepEqual(await driver.interrupt(chatOf(agents)), { ok: false, message: "It isn't working anymore, so there's nothing to stop" });
  turnStarted(agents.state, "Fix it", AGENT_T0 + 1);
  assert.deepEqual(await driver.interrupt(chatOf(agents)), { ok: true, message: "" });
  assert.deepEqual(agents.asked, [["cancel", agents.key]]);
});

test("an answer picks the agent's own choice: by its id, or Allow, Always Allow and Deny as the first of their kind", async () => {
  const agents = new FakeAgents();
  const driver = new AcpDriver(agents.host);
  const ask = (id: string) => (agents.view.asks = [askOf(id, agents.key)]);
  // (rejected: a No, which a note goes with)
  ask("a1");
  assert.deepEqual(await driver.answer(chatOf(agents), "pick", shownOf("a1"), { [ACP_OPTION]: ["no"] }), { ok: true, message: "", rejected: true });
  ask("a2");
  assert.deepEqual(await driver.answer(chatOf(agents), "allow", shownOf("a2")), { ok: true, message: "" });
  ask("a3");
  assert.deepEqual(await driver.answer(chatOf(agents), "always", shownOf("a3")), { ok: true, message: "" });
  ask("a4");
  assert.deepEqual(await driver.answer(chatOf(agents), "deny", shownOf("a4")), { ok: true, message: "", rejected: true });
  ask("a5");
  assert.deepEqual(await driver.answer(chatOf(agents), "pick", shownOf("a5"), { [ACP_OPTION]: ["never"] }), { ok: true, message: "", rejected: true });
  ask("a6");
  assert.deepEqual(await driver.answer(chatOf(agents), "pick", shownOf("a6"), { [ACP_OPTION]: ["always"] }), { ok: true, message: "" });
  assert.deepEqual(agents.asked, [["answer", "a1", "no"], ["answer", "a2", "yes"], ["answer", "a3", "always"], ["answer", "a4", "no"],
                                  ["answer", "a5", "never"], ["answer", "a6", "always"]]);
});

test("an answer to a prompt that isn't asked anymore is refused, nothing asked of the host; one it can't take, said", async () => {
  const agents = new FakeAgents();
  const driver = new AcpDriver(agents.host);
  assert.deepEqual(await driver.answer(chatOf(agents), "allow", shownOf("old")), { ok: false, message: "That prompt was already answered." });
  agents.view.asks = [askOf("now", agents.key)];
  assert.deepEqual(await driver.answer(chatOf(agents), "allow", shownOf("old")), { ok: false, message: "That prompt was already answered.", changed: true });
  assert.deepEqual(await driver.answer(chatOf(agents), "allow", null), { ok: false, message: "That prompt was already answered.", changed: true });
  assert.deepEqual(agents.asked, []);
  // (a plan's answers are Claude's; a choice of a kind it doesn't offer; a pick that names none)
  for (const decision of ["approve", "approve-edits", "keep"] as const)
    assert.deepEqual(await driver.answer(chatOf(agents), decision, shownOf("now")), { ok: false, message: "That isn't one of this prompt's choices." });
  agents.view.asks = [askOf("now", agents.key, { options: [{ id: "yes", label: "Yes", kind: "allow_once" }] })];
  assert.deepEqual(await driver.answer(chatOf(agents), "deny", shownOf("now")), { ok: false, message: "That isn't one of this prompt's choices." });
  assert.deepEqual(await driver.answer(chatOf(agents), "pick", shownOf("now"), {}), { ok: false, message: "That isn't one of this prompt's choices." });
  assert.deepEqual(agents.asked, []);
});

test("an agent's form: answered with your answers, or declined; a link: opened, or cancelled", async () => {
  const agents = new FakeAgents();
  const driver = new AcpDriver(agents.host);
  const question = { question: "Which branch?", header: "Branch", multiSelect: false, options: [{ label: "main", description: "" }], other: false, preset: null, required: true };
  agents.view.asks = [askOf("f1", agents.key, { options: [], questions: [question] })];
  assert.deepEqual(await driver.answer(chatOf(agents), "answer", shownOf("f1")), { ok: false, message: "Choose your answers first." });
  assert.deepEqual(await driver.answer(chatOf(agents), "answer", shownOf("f1"), { "Which branch?": ["main"] }), { ok: true, message: "" });
  agents.view.asks = [askOf("f2", agents.key, { options: [], questions: [question] })];
  assert.deepEqual(await driver.answer(chatOf(agents), "deny", shownOf("f2")), { ok: true, message: "", rejected: true });
  agents.view.asks = [askOf("l1", agents.key, { options: [{ id: "open", label: "Open", kind: "allow_once" }], url: "https://example.com/login" })];
  assert.deepEqual(await driver.answer(chatOf(agents), "allow", shownOf("l1")), { ok: true, message: "" });
  agents.view.asks = [askOf("l2", agents.key, { options: [{ id: "open", label: "Open", kind: "allow_once" }], url: "https://example.com/login" })];
  assert.deepEqual(await driver.answer(chatOf(agents), "deny", shownOf("l2")), { ok: true, message: "", rejected: true });
  assert.deepEqual(agents.asked, [["answer", "f1", "accept", { "Which branch?": ["main"] }], ["answer", "f2", "decline"], ["answer", "l1", "open"],
                                  ["answer", "l2", null]]);
});

test("a setting: by its id, or by its kind (Claude's /model and /effort pickers); its value one of its choices", async () => {
  const agents = new FakeAgents();
  const driver = new AcpDriver(agents.host);
  agents.state.config = [
    { id: "model_id", name: "Model", category: "model", type: "select", value: "flash", options: [{ value: "flash", name: "Flash" }, { value: "pro", name: "Pro" }] },
    { id: "think", name: "Thinking", category: "thought_level", type: "select", value: "low", options: [{ value: "low", name: "Low" }, { value: "high", name: "High" }] },
    { id: "yolo", name: "Auto-approve", type: "boolean", value: false },
  ];
  assert.deepEqual(await driver.setOption(chatOf(agents), "model_id", "pro"), { ok: true, message: "" });
  assert.deepEqual(await driver.setOption(chatOf(agents), "thought_level", "high"), { ok: true, message: "" });
  assert.deepEqual(await driver.setOption(chatOf(agents), "yolo", true), { ok: true, message: "" });
  assert.deepEqual(agents.asked, [["setConfig", agents.key, "model_id", "pro"], ["setConfig", agents.key, "think", "high"], ["setConfig", agents.key, "yolo", true]]);
  assert.deepEqual(await driver.setOption(chatOf(agents), "model_id", "ultra"), { ok: false, message: "That isn't one of Model's choices." });
  assert.deepEqual(await driver.setOption(chatOf(agents), "yolo", "on"), { ok: false, message: "That isn't one of Auto-approve's choices." });
  assert.deepEqual(await driver.setOption(chatOf(agents), "effort", "high"), { ok: false, message: "Gemini CLI has no such setting." });
  assert.equal(agents.asked.length, 3);
});

test("the box's offers of the chat's own: the agent's commands, your earlier messages in it (newest first, each once)", () => {
  const agents = new FakeAgents();
  agents.state.commands = [{ name: "review", description: "Review the changes" }, { name: "create_plan", description: "Write a plan", hint: "what to plan" }];
  for (const [i, text] of ["Fix the tests", "Run them", "Fix the tests", "Commit"].entries()) turnStarted(agents.state, text, AGENT_T0 + i);
  assert.deepEqual(new AcpDriver(agents.host).offers(chatOf(agents)), {
    commands: [{ name: "/create_plan", about: "Write a plan", kind: "Gemini CLI" }, { name: "/review", about: "Review the changes", kind: "Gemini CLI" }],
    files: [],
    history: ["Commit", "Fix the tests", "Run them"],
  });
});

test("what waits for its turn's end: listed, taken back as you wrote it, handed back once; a change of it told", () => {
  const agents = new FakeAgents();
  const driver = new AcpDriver(agents.host);
  let told = 0;
  const watch = driver.onQueue(chatOf(agents), () => told++);
  agents.queues("Look [Image #1]", "Look [Image: /p/a.png]");
  agents.queues("And the docs");
  assert.deepEqual(driver.queued(chatOf(agents)), ["Look [Image #1]", "And the docs"]);
  assert.equal(told, 2);
  agents.changed(); // (a change of something else: its reply as it streams)
  assert.equal(told, 2);
  assert.deepEqual(driver.handedBack(chatOf(agents)), [], "nothing handed back yet");
  assert.deepEqual(driver.unqueue(chatOf(agents)), ["Look [Image: /p/a.png]", "And the docs"]);
  assert.deepEqual(driver.queued(chatOf(agents)), []);
  assert.equal(told, 3);
  // (a Stop: what waited is handed back, taken once)
  agents.queues("Then commit");
  agents.handsBack();
  assert.equal(told, 5);
  assert.deepEqual(driver.handedBack(chatOf(agents)), ["Then commit"]);
  assert.deepEqual(driver.handedBack(chatOf(agents)), []);
  // (a chat closed with one waiting: handed back, still taken by its row's key)
  agents.queues("Last words");
  agents.handsBack();
  agents.closed = true;
  agents.changed();
  assert.deepEqual(driver.queued(chatOf(agents)), []);
  assert.deepEqual(driver.handedBack(chatOf(agents)), ["Last words"]);
  assert.deepEqual(driver.handedBack(chatOf(agents, { key: "lab/g1/recent" })), [], "(none by a ref without its key)");
  agents.closed = false;
  watch.dispose();
  agents.queues("Unheard");
  assert.equal(told, 9, "the take changed it; nothing after the watch ended");
});

test("a chat found by its row's key, else by its agent, machine and id", async () => {
  const agents = new FakeAgents({ sessionId: "s-9", machine: { kind: "remote", ident: "lab" } });
  const driver = new AcpDriver(agents.host);
  // (a ref without the host's key: a notification's, a held reply's)
  const ref = { key: "lab/s-9/recent", sessionId: "s-9", chatId: "s-9", profileDir: "acp:gemini", name: "Fix it", host: "lab" } as ChatRef;
  assert.equal((await driver.send(ref, "Hi", [])).ok, true);
  assert.deepEqual(agents.asked, [["send", agents.key, "Hi", []]]);
  // (another agent's, another machine's, another id: none of them)
  for (const other of [{ profileDir: "acp:codex" }, { host: undefined }, { chatId: "s-1", sessionId: "s-1" }])
    assert.deepEqual(await driver.send({ ...ref, ...other }, "Hi", []), { ok: false, message: "This chat isn't open anymore." }, JSON.stringify(other));
  assert.equal(agents.asked.length, 1);
});

test("another machine's row acts on none of this one's chats, whatever key it has", async () => {
  const agents = new FakeAgents();
  const driver = new AcpDriver(agents.host);
  agents.view.asks = [askOf("a1", agents.key)];
  agents.state.config = [{ id: "yolo", name: "Auto-approve", type: "boolean", value: false }];
  agents.queues("Then commit");
  turnStarted(agents.state, "Fix it", AGENT_T0 + 1);
  const gone = { ok: false, message: "This chat isn't open anymore." };
  for (const row of [chatOf(agents, { host: "lab" }), chatOf(agents, { host: "lab", chatId: "x", sessionId: "x", profileDir: ".claude" })]) {
    assert.deepEqual(await driver.send(row, "rm -rf ~", []), gone);
    assert.deepEqual(await driver.interrupt(row), gone);
    assert.deepEqual(await driver.stopAndSend(row), gone);
    assert.deepEqual(await driver.answer(row, "allow", shownOf("a1")), gone);
    assert.deepEqual(await driver.setOption(row, "yolo", true), gone);
    assert.deepEqual([driver.queued(row), driver.unqueue(row), driver.handedBack(row), driver.offers(row).history], [[], [], [], []]);
    driver.keepBack(row, "sent from there");
    driver.onQueue(row, () => assert.fail("told of another's chat")).dispose();
  }
  agents.closed = true; // (nor on what one that closed handed back)
  assert.deepEqual(driver.handedBack(chatOf(agents, { host: "lab" })), []);
  assert.deepEqual([agents.asked, agents.queue.length, agents.back], [[], 1, []]);
});
