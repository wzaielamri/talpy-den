// Another coding agent's chat on Talpy Chat's page (core/src/shared/pane.ts): whose chat it is and what it can do, its
// own pickers and its own choices when it asks, your words in the box after an answer, a form's words sent as typed; and the
// page draws an agent's words only as text (vscode/webview: no innerHTML anywhere).

import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { ACP_CAPABILITIES, CLAUDE_CODE } from "../../core/src/agents";
import { agentNameOf } from "../../core/src/shared/model";
import { agentAnswerHint, agentAnswerSend, agentHint, agentIconSrc, agentStopOf, agentStopTitle, agentTag, answerHint, askChoiceFor, askChoices, boxAfterAnswer,
         answersOf, answerText, chatAgentOf, formAskedAgain, formNowOf, optionPickers, picksAnswered, picksSaid, replyAnswers, routeHint, type ChatConfigOption, type FormSent,
         type OptionPicks } from "../../core/src/shared/pane";
import { answersFrom, ownAnswer, type PermissionAsk, type Question } from "../../core/src/shared/types";

const ICON = "data:image/svg+xml;base64," + Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>').toString("base64");

test("whose chat it is: an agent's name, icon and capabilities; Claude's otherwise", () => {
  const gemini = chatAgentOf({ profileDir: "acp:gemini", agent: "acp:gemini", agentName: "Gemini CLI", agentIcon: ICON });
  assert.deepEqual(gemini, { acp: true, name: "Gemini CLI", icon: ICON, can: ACP_CAPABILITIES });
  // (before its row says more: its profile, and the conversation's name, icon and capabilities)
  const caps = { ...ACP_CAPABILITIES, pictures: true };
  assert.deepEqual(chatAgentOf({ profileDir: "acp:gemini" }, { agentName: "Gemini CLI", agentIcon: ICON, capabilities: caps }),
                   { acp: true, name: "Gemini CLI", icon: ICON, can: caps });
  assert.equal(chatAgentOf({ profileDir: "acp:goose" }).name, "goose");
  const claude = chatAgentOf({ profileDir: ".claude-work" });
  assert.deepEqual([claude.acp, claude.name, claude.icon, claude.can], [false, "Claude", null, CLAUDE_CODE.capabilities]);
  assert.equal(chatAgentOf(null).acp, false);
  // (its name one line; an icon only as a base64 SVG data URI)
  assert.equal(chatAgentOf({ profileDir: "acp:x", agentName: "Bad\n‮Name" }).name, "Bad Name");
  // (the dashboard's and the core's name of it, the same one line)
  assert.equal(agentNameOf({ agent: "acp:x", agentName: "Bad\n‮Name" }), "Bad Name");
  assert.equal(agentNameOf({ agent: "acp:x", agentName: "x".repeat(90) }).length, 60);
  assert.equal(agentNameOf({}), "Claude");
  for (const bad of ["javascript:alert(1)", "data:text/html;base64,PHNjcmlwdD4=", "data:image/svg+xml,<svg onload=alert(1)>", 'data:image/svg+xml;base64,AA" onerror="x'])
    assert.equal(agentIconSrc(bad), null, bad);
  assert.equal(agentIconSrc(ICON), ICON);
});

test("an agent's words: its tag, the line under the box, Stop and the answer hint name it", () => {
  assert.deepEqual(agentTag("Gemini CLI").tag, "Gemini CLI");
  assert.equal(agentHint("Gemini CLI", "", "idle"), "Your message goes to Gemini CLI.");
  assert.equal(agentHint("Gemini CLI", "lab", "working"), "Gemini CLI is working: your message is sent when its turn ends. (on lab)");
  // (it waits for you: what it asks, above; never "working")
  assert.equal(agentHint("Gemini CLI", "", "waiting"), "Gemini CLI is waiting for your answer above. A message you send now goes once its turn ends.");
  assert.deepEqual(agentStopOf({ state: "working", atWork: true }, "Gemini CLI"),
                   { can: true, title: "Stop what Gemini CLI is doing now: the chat stays and takes your next message.", elsewhere: "" });
  assert.equal(agentStopOf({ state: "waiting", atWork: false }, "Gemini CLI").can, false);
  assert.equal(agentStopTitle("Gemini CLI", true), "Stop Gemini CLI's turn: what it asks is cancelled, and the chat takes your next message.");
  // (your reply while it asks with a No of its own: that No, by its own name, then your words as your next message)
  assert.equal(agentAnswerHint("Gemini CLI", "Reject", ""),
               "Gemini CLI is asking for a permission: your message picks “Reject”, then goes to Gemini CLI as your next message.");
  assert.match(agentAnswerHint("Gemini CLI", "Reject", "lab"), /next message\. \(on lab\)$/);
  assert.equal(agentAnswerSend("Reject"), "Reject with this note");
  assert.match(answerHint("deny", "Gemini CLI"), /goes to Gemini CLI with the No/);
  assert.equal(routeHint("background", true, "bg", "", "deny"), answerHint("deny"), "Claude's as it was");
});

test("an agent's pickers: its selects in model, mode, thought_level order, then the others; its switches; none of Claude's", () => {
  const options: ChatConfigOption[] = [
    { id: "sandbox", name: "Sandbox", type: "boolean", value: false },
    { id: "style", name: "Style", category: "other", type: "select", value: "terse", options: [{ value: "terse", name: "Terse" }] },
    { id: "mode", name: "Mode", category: "mode", type: "select", value: "auto", options: [{ value: "auto", name: "Auto" }, { value: "ask", name: "Ask first" }] },
    { id: "empty", name: "Empty", category: "model", type: "select", value: "", options: [] },
    { id: "model", name: "Model", category: "model", type: "select", value: "pro", options: [{ value: "pro", name: "Gemini 3 Pro" }, { value: "flash", name: "Gemini 3 Flash" }] },
  ];
  const p = optionPickers(options);
  assert.deepEqual(p.selects.map((o) => o.id), ["model", "mode", "style"]);
  assert.deepEqual(p.toggles.map((o) => o.id), ["sandbox"]);
  assert.deepEqual(optionPickers(undefined), { selects: [], toggles: [] });
});

const agentAsk = (o: Partial<PermissionAsk> = {}): PermissionAsk => ({
  tool: "execute", line: "Run npm test", command: "npm test", file: "", diff: [], always: "", request: "ask-1", answer: "acp",
  options: [{ id: "once", label: "Allow", kind: "allow_once" }, { id: "always", label: "Always allow npm", kind: "allow_always" },
            { id: "no", label: "Reject", kind: "reject_once" }, { id: "never", label: "Never", kind: "reject_always" }],
  ...o,
});

test("an agent's settings picked: each shown picked till the agent answers that pick, then its own value", () => {
  const said = (v: Record<string, string | boolean>) => new Map(Object.entries(v));
  let picks: OptionPicks = {};
  picks = { ...picks, model: { value: "pro", seq: 1, was: "flash", answered: false }, sandbox: { value: false, seq: 2, was: true, answered: false } };
  // (the agent says its model is the one picked: that pick goes, its switch's waits for its own answer)
  picks = picksSaid(picks, said({ model: "pro", sandbox: true }));
  assert.deepEqual(Object.keys(picks), ["sandbox"]);
  // (taken, and the agent hasn't said it yet: shown till it does; then its value, whatever it is)
  picks = picksAnswered(picks, 2, true, said({ model: "pro", sandbox: true }));
  assert.equal(picks.sandbox.answered, true);
  assert.deepEqual(picksSaid(picks, said({ model: "pro", sandbox: true })), {});
  // (not taken: the agent's value again at once; an answer to no pick shown changes nothing)
  const one: OptionPicks = { model: { value: "pro", seq: 3, was: "flash", answered: false } };
  assert.deepEqual(picksAnswered(one, 3, false, said({ model: "flash" })), {});
  assert.equal(picksAnswered(one, 9, true, said({ model: "flash" })), one);
  // (taken, and it said another value already: that value)
  assert.deepEqual(picksAnswered(one, 3, true, said({ model: "flash-lite" })), {});
});

test("an agent's ask: a button per choice in its order, its Nos as Deny; Enter, Esc and Alt keys pick their kind", () => {
  const choices = askChoices(agentAsk());
  assert.deepEqual(choices.map((c) => [c.id, c.label, c.no]), [["once", "Allow", false], ["always", "Always allow npm", false], ["no", "Reject", true], ["never", "Never", true]]);
  assert.deepEqual([askChoiceFor(choices, "enter")?.id, askChoiceFor(choices, "allow")?.id, askChoiceFor(choices, "always")?.id,
                    askChoiceFor(choices, "escape")?.id, askChoiceFor(choices, "deny")?.id], ["once", "once", "always", "no", "no"]);
  // (no choice of that kind: nothing; a link to open gets a Deny, which cancels it; a permission with no No of its own
  // gets none, as the agent offers it; a form, Claude's ask: none of these)
  const onlyAlways = askChoices(agentAsk({ options: [{ id: "a", label: "Always", kind: "allow_always" }, { id: "n", label: "No", kind: "reject_always" }] }));
  assert.equal(askChoiceFor(onlyAlways, "enter"), null);
  assert.equal(askChoiceFor(onlyAlways, "escape"), null);
  assert.deepEqual(askChoices(agentAsk({ options: [{ id: "open", label: "Open Link", kind: "allow_once" }], args: ["Link: https://example.com/login"] }))
    .map((c) => [c.id, c.label, c.no]), [["open", "Open Link", false], ["", "Deny", true]]);
  assert.deepEqual(askChoices(agentAsk({ options: [{ id: "once", label: "Allow", kind: "allow_once" }] })).map((c) => c.id), ["once"]);
  assert.deepEqual(askChoices(agentAsk({ questions: [{ question: "Branch?", header: "Branch", multiSelect: false, options: [] }] })), []);
  assert.deepEqual(askChoices(agentAsk({ answer: "hook", options: undefined })), []);
});

test("your reply while an agent asks a permission with a No of its own: it goes with that No", () => {
  assert.equal(replyAnswers({ where: "closed", permission: agentAsk() }), "deny");
  assert.equal(replyAnswers({ where: "closed", permission: agentAsk({ options: [{ id: "once", label: "Allow", kind: "allow_once" }] }) }), "");
  assert.equal(replyAnswers({ where: "closed", permission: agentAsk({ questions: [{ question: "Q", header: "", multiSelect: false, options: [] }] }) }), "");
});

test("the box after an answer: the reply that answered leaves it; a note that didn't go stays or comes back, once", () => {
  const ok = { ok: true }, warn = { ok: true, warn: true }, failed = { ok: false };
  // typed in the box
  assert.equal(boxAfterAnswer("Use staging\nand more", "Use staging", "", ok), "and more");
  assert.equal(boxAfterAnswer("  Use staging  ", "Use staging", "", ok), "");
  assert.equal(boxAfterAnswer("Use staging", "Use staging", "", warn), "Use staging", "kept, not twice");
  assert.equal(boxAfterAnswer("Use staging", "Use staging", "", failed), "Use staging");
  // a chip's (not in the box): back in it on a warning, before what's typed
  assert.equal(boxAfterAnswer("", "Use staging", "", warn), "Use staging");
  assert.equal(boxAfterAnswer("draft", "Use staging", "", warn), "Use staging\ndraft");
  assert.equal(boxAfterAnswer("draft", "Use staging", "", ok), "draft");
  // the ask's own note box's
  assert.equal(boxAfterAnswer("   ", "", " Use staging \n", warn), "Use staging");
  assert.equal(boxAfterAnswer("draft", "", "", warn), "draft");
  assert.equal(boxAfterAnswer("draft", "", "note", ok), "draft");
});

test("an agent's form asked again: the next thing it asks in the same turn, its fields asked as before have what you sent", () => {
  const branch: Question = { question: "Branch?", header: "Branch", multiSelect: false, options: [], other: true, preset: "fix/week-53", required: true };
  const pr: Question = { question: "Open a pull request?", header: "PR", multiSelect: false, options: [{ label: "Yes", description: "" }, { label: "No", description: "" }],
                         other: false, preset: "Yes", required: false };
  const sent: FormSent = { chat: "c1", ask: "form-1", turn: 4, questions: [branch, pr], answers: { "Branch?": ["Fix Week 53"], "Open a pull request?": ["No"] } };
  const at = (ask: string, questions: Question[] | undefined, turn: number | null = 4, chat = "c1") => ({ chat, ask, questions, turn });
  // (still the form you answered, or nothing asked yet: kept, nothing to fill)
  assert.deepEqual(formAskedAgain(sent, at("form-1", [branch, pr])), { sent, refill: null });
  assert.deepEqual(formAskedAgain(sent, at("", undefined)), { sent, refill: null });
  // (asked again: what you sent, in the fields asked as before; used once)
  assert.deepEqual(formAskedAgain(sent, at("form-2", [branch, pr])), { sent: null, refill: sent.answers });
  // (a field whose default or options changed: the agent's new one, not yours)
  assert.deepEqual(formAskedAgain(sent, at("form-2", [{ ...branch, preset: "fix/iso-week-53" }, pr])), { sent: null, refill: { "Open a pull request?": ["No"] } });
  assert.deepEqual(formAskedAgain(sent, at("form-2", [branch, { ...pr, options: [...pr.options, { label: "Draft", description: "" }] }])),
                   { sent: null, refill: { "Branch?": ["Fix Week 53"] } });
  assert.deepEqual(formAskedAgain(sent, at("form-2", [{ ...branch, question: "Tag?" }])), { sent: null, refill: null });
  // (its turn over, another turn (begun from the queue: never idle between them), another chat, or something else asked
  // first: none, and none after)
  assert.deepEqual(formAskedAgain(sent, at("form-2", [branch, pr], null)), { sent: null, refill: null });
  assert.deepEqual(formAskedAgain(sent, at("", undefined, 5)), { sent: null, refill: null });
  assert.deepEqual(formAskedAgain(sent, at("form-2", [branch, pr], 5)), { sent: null, refill: null });
  assert.deepEqual(formAskedAgain(sent, at("form-2", [branch, pr], 4, "c2")), { sent: null, refill: null });
  assert.deepEqual(formAskedAgain(sent, at("ask-2", undefined)), { sent: null, refill: null });
  assert.deepEqual(formAskedAgain(null, at("form-2", [branch, pr])), { sent: null, refill: null });
  // (what the chat asks now, as the page reads it: its turn's number while it works or waits on you)
  const ask = { tool: "tool", line: "Where should it go?", request: "form-2", questions: [branch, pr] } as PermissionAsk;
  assert.deepEqual(formNowOf({ chatId: "c1", state: "waiting", permission: ask, agentTurn: 4 }, false), at("form-2", [branch, pr]));
  assert.deepEqual(formNowOf({ chatId: "c1", state: "working", permission: null, agentTurn: 4 }, false), at("", undefined));
  assert.deepEqual(formNowOf({ chatId: "c1", state: "waiting", permission: { ...ask, request: null }, agentTurn: 4 }, false).ask, "Where should it go?");
  for (const [state, closed] of [["idle", false], ["stopped", false], ["waiting", true]] as const)
    assert.equal(formNowOf({ chatId: "c1", state, permission: ask, agentTurn: 4 }, closed).turn, null, state);
});

test("fields named as Object.prototype's members (constructor, __proto__, hasOwnProperty): their own answers only", () => {
  const field = (question: string): Question => ({ question, header: question, multiSelect: false, options: [], other: true, preset: null, required: false });
  const names = ["constructor", "__proto__", "hasOwnProperty"];
  const questions = names.map(field);
  // (answered: "__proto__" too, an own key; left blank: nothing read from the prototype)
  const sent: FormSent = { chat: "c1", ask: "form-1", turn: 1, questions, answers: answersFrom([["__proto__", ["b"]]]) };
  const again = formAskedAgain(sent, { chat: "c1", ask: "form-2", questions, turn: 1 });
  assert.deepEqual(Object.entries(again.refill ?? {}), [["__proto__", ["b"]]]);
  assert.deepEqual(formAskedAgain({ ...sent, answers: {} }, { chat: "c1", ask: "form-2", questions, turn: 1 }), { sent: null, refill: null });
  for (const name of names) {
    assert.equal(ownAnswer({}, name), undefined, name);
    assert.deepEqual(ownAnswer(answersFrom([[name, ["x"]]]), name), ["x"], name);
  }
  // (what a page sends, as JSON has it: each its own; and what the answer says of them)
  const given = answersOf(JSON.parse('{"constructor":["a"],"__proto__":["b"]}'));
  assert.deepEqual(given && Object.entries(given), [["constructor", ["a"]], ["__proto__", ["b"]]]);
  assert.equal(answerText({ questions }, "answer", "", given!), "constructor: a\n__proto__: b");
  assert.equal(answerText({ questions }, "answer", "", {}), "");
});

test("an agent's form: no regular expression of its own runs on the page; its words go as typed, the agent checks them", () => {
  const box = readFileSync(join(__dirname, "..", "..", "webview", "components", "AskBox.tsx"), "utf8");
  assert.doesNotMatch(box, /new RegExp|RegExp\(|\.pattern\b|formWrong/);
  const shared = readFileSync(join(__dirname, "..", "..", "..", "core", "src", "shared", "pane.ts"), "utf8");
  assert.doesNotMatch(shared, /formWrong|patternCheap/);
});

test("the page draws no HTML from a string: no innerHTML nor dangerouslySetInnerHTML in vscode/webview", () => {
  const root = join(__dirname, "..", "..", "webview");
  const files: string[] = [];
  const walk = (dir: string) => {
    for (const name of readdirSync(dir)) {
      const at = join(dir, name);
      if (statSync(at).isDirectory()) walk(at);
      else if (/\.tsx?$/.test(name)) files.push(at);
    }
  };
  walk(root);
  assert.ok(files.length > 50);
  for (const f of files) assert.doesNotMatch(readFileSync(f, "utf8"), /dangerouslySetInnerHTML|\.innerHTML\s*=|outerHTML\s*=|insertAdjacentHTML/, f);
});
