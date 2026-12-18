// An agent's form (core/src/agents/acp/forms.ts) as questions, the way Claude's are asked: which forms can be shown
// so, each field's question (its choices, whether words of your own go, its default, whether it's required), and the
// content your answers make, checked against the form first.

import * as assert from "node:assert/strict";
import { test } from "node:test";
import { formOf, MAX_QUESTIONS } from "../src/agents/acp/forms";
import { emptyAnswerOk } from "../src/shared/pane";

const form = (properties: Record<string, unknown>, required?: string[]) => {
  const f = formOf({ type: "object", properties, ...(required ? { required } : {}) });
  assert.ok(f, "shown as questions");
  return f;
};

// Each field's title once, as its question; its description under it only where it says something else (one without
// a title: its description is its question, else its key)
test("a form's fields as questions: choices, yes/no, words of your own; their defaults and whether they're required", () => {
  const f = form({
    plan: { type: "string", title: "Plan", description: "Which plan?", oneOf: [{ const: "pro", title: "Pro", description: "More" }, { const: "free", title: "Free" }], default: "pro" },
    region: { type: "string", enum: ["eu", "us"] },
    agree: { type: "boolean", title: "Agree", description: "Agree", default: false },
    name: { type: "string", description: "Your name", default: "Talpa" },
  }, ["plan", "name"]);
  assert.deepEqual(f.questions, [
    { question: "Plan", header: "", description: "Which plan?", multiSelect: false, options: [{ label: "Pro", description: "More" }, { label: "Free", description: "" }], other: false, preset: "Pro",
      required: true },
    { question: "region", header: "", multiSelect: false, options: [{ label: "eu", description: "" }, { label: "us", description: "" }], other: false, preset: null, required: false },
    { question: "Agree", header: "", multiSelect: false, options: [{ label: "Yes", description: "" }, { label: "No", description: "" }], other: false, preset: "No", required: false },
    { question: "Your name", header: "", multiSelect: false, options: [], other: true, preset: "Talpa", required: true },
  ]);
  assert.deepEqual(f.content({ Plan: ["Free"], region: ["us"], Agree: ["Yes"], "Your name": ["Ada"] }), { content: { plan: "free", region: "us", agree: true, name: "Ada" } });
  // (one not answered and not required: left out, the agent's own default then)
  assert.deepEqual(f.content({ Plan: ["Pro"], "Your name": ["Ada"] }), { content: { plan: "pro", name: "Ada" } });
});

// What you decide on, as a row has it: an agent's question, its description, choices, their descriptions and its default each on
// one line, what reorders, hides or blanks out text left out; your answer goes back as the agent's own value. Two
// choices that read the same once cleaned, even with their values: the form can't be shown so
test("a form's words on one line, without what reorders or hides text; your answer the agent's own value", () => {
  const f = form({
    target: { type: "string", title: "Tar\u202eget", description: "Deploy\nwhere?\u200b",
              oneOf: [{ const: "prod\u202e", title: "Pro\u202educ\u202ction", description: "Live\u2066 site\u2069" }, { const: "test", title: "Test\u001b[31m" }],
              default: "prod\u202e" },
    note: { type: "string", title: "Note", default: "hi\u202eereh" },
  });
  assert.deepEqual(f.questions.map((q) => [q.question, q.description, q.options, q.preset]), [
    ["Target", "Deploy where?", [{ label: "Production", description: "Live site" }, { label: "Test[31m", description: "" }], "Production"],
    ["Note", undefined, [], "hiereh"],
  ]);
  assert.deepEqual(f.content({ Target: ["Production"], Note: ["x"] }), { content: { target: "prod\u202e", note: "x" } });
  // (the same words once cleaned: told apart by their values, cleaned too; past that, not shown)
  const two = form({ pick: { type: "string", oneOf: [{ const: "a", title: "Same" }, { const: "b", title: "Sa\u200bme" }] } });
  assert.deepEqual(two.questions[0].options.map((o) => o.label), ["Same", "Same (b)"]);
  assert.deepEqual(two.content({ pick: ["Same (b)"] }), { content: { pick: "b" } });
  assert.equal(formOf({ type: "object", properties: { pick: { type: "string", enum: ["b", "b\u200b", "b\u200c"] } } }), null);
});

test("forms that can't be shown as questions: none", () => {
  assert.equal(formOf(null), null);
  assert.equal(formOf({ type: "object", properties: {} }), null);
  const many = Object.fromEntries(Array.from({ length: MAX_QUESTIONS + 1 }, (_, n) => [`f${n}`, { type: "string" }]));
  assert.equal(formOf({ type: "object", properties: many }), null);
  assert.ok(formOf({ type: "object", properties: Object.fromEntries(Object.entries(many).slice(0, MAX_QUESTIONS)) }));
  assert.equal(formOf({ type: "object", properties: { n: { type: "number" } } }), null);
  assert.equal(formOf({ type: "object", properties: { n: { type: "integer" } } }), null);
  assert.equal(formOf({ type: "object", properties: { tags: { type: "array", items: { enum: ["a", "b"] } } } }), null);
  assert.equal(formOf({ type: "object", properties: { pick: { type: "string", enum: ["a", 2] } } }), null);
  assert.equal(formOf({ type: "object", properties: { pick: { type: "string", oneOf: [{ title: "No const" }] } } }), null);
});

test("questions and choices made unique: one asked twice by its key, a label twice by its value", () => {
  const f = form({
    a: { type: "string", title: "Same" },
    b: { type: "string", title: "Same", oneOf: [{ const: "x", title: "One" }, { const: "y", title: "One" }] },
  });
  assert.deepEqual(f.questions.map((q) => q.question), ["Same", "Same (b)"]);
  assert.deepEqual(f.questions[1].options.map((o) => o.label), ["One", "One (y)"]);
  assert.deepEqual(f.content({ Same: ["words"], "Same (b)": ["One (y)"] }), { content: { a: "words", b: "y" } });
});

test("answers the form doesn't take: why, and no content", () => {
  const f = form({
    plan: { type: "string", title: "Plan", enum: ["pro", "free"] },
    agree: { type: "boolean", title: "Agree" },
    code: { type: "string", title: "Code", minLength: 4, maxLength: 6 },
  }, ["plan"]);
  assert.deepEqual(f.content({}), { message: 'Answer "Plan" first.' });
  assert.deepEqual(f.content({ Plan: [""] }), { message: 'Answer "Plan" first.' });
  assert.deepEqual(f.content({ Plan: ["gold"] }), { message: '"gold" isn\'t one of the choices for "Plan".' });
  assert.deepEqual(f.content({ Plan: ["pro"], Agree: ["Maybe"] }), { message: '"Maybe" isn\'t one of the choices for "Agree".' });
  assert.deepEqual(f.content({ Plan: ["pro"], Code: ["abc"] }), { message: '"Code" needs at least 4 characters.' });
  assert.deepEqual(f.content({ Plan: ["pro"], Code: ["abcdefg"] }), { message: '"Code" takes at most 6 characters.' });
  assert.deepEqual(f.content({ Plan: ["pro"], Code: ["abcd"] }), { content: { plan: "pro", code: "abcd" } });
  const long = "x".repeat(200);
  const said = f.content({ Plan: [long] });
  assert.ok("message" in said && said.message.length < 160, "your words cut in the message");
});

test("words of a format: an email address, a web address, a date, a date and time", () => {
  const f = form({
    email: { type: "string", format: "email" },
    site: { type: "string", format: "uri" },
    day: { type: "string", format: "date" },
    at: { type: "string", format: "date-time" },
  });
  assert.deepEqual(f.content({ email: ["nobody"] }), { message: '"email" needs an email address.' });
  assert.deepEqual(f.content({ site: ["not a web address"] }), { message: '"site" needs a web address.' });
  assert.deepEqual(f.content({ day: ["2026-13-45"] }), { message: '"day" needs a date (YYYY-MM-DD).' });
  assert.deepEqual(f.content({ at: ["tomorrow"] }), { message: '"at" needs a date and time (YYYY-MM-DDTHH:MM, with its time zone).' });
  assert.deepEqual(f.content({ email: ["a@example.com"], site: ["https://example.com/x"], day: ["2026-12-15"], at: ["2026-12-15T10:30:00Z"] }), {
    content: { email: "a@example.com", site: "https://example.com/x", day: "2026-12-15", at: "2026-12-15T10:30:00Z" },
  });  // (RFC 3339's: a day its month has, T and Z in either case, a leap second; its seconds added where you left them out)
  for (const day of ["2026-02-29", "2026-02-30", "2026-04-31", "2026-00-10"]) assert.deepEqual(f.content({ day: [day] }), { message: '"day" needs a date (YYYY-MM-DD).' }, day);
  assert.deepEqual(f.content({ day: ["2024-02-29"] }), { content: { day: "2024-02-29" } });
  for (const at of ["2026-02-30T10:00:00Z", "2026-12-15T24:00:00Z", "2026-12-15T10:61:00Z", "2026-12-15T10:30:00+25:00"]) {
    assert.deepEqual(f.content({ at: [at] }), { message: '"at" needs a date and time (YYYY-MM-DDTHH:MM, with its time zone).' }, at);
  }
  for (const at of ["2026-12-15t10:30:00z", "2016-12-31T23:59:60Z", "2026-12-15T10:30:00.5+05:30"]) assert.deepEqual(f.content({ at: [at] }), { content: { at } }, at);
  assert.deepEqual(f.content({ at: ["2026-12-15T10:30Z"] }), { content: { at: "2026-12-15T10:30:00Z" } });
});

// A required field of words of your own may be empty, as its schema allows unless its minLength says otherwise; one that
// isn't required, left empty, is left out (the agent's own default)
test("a required field's empty words go, unless its minLength asks for some", () => {
  const f = form({ note: { type: "string", title: "Note" }, code: { type: "string", title: "Code", minLength: 1 }, extra: { type: "string", title: "Extra" } }, ["note", "code"]);
  assert.deepEqual(f.content({ Note: [""], Code: ["x"], Extra: [""] }), { content: { note: "", code: "x" } });
  assert.deepEqual(f.content({ Note: [""], Code: [""] }), { message: '"Code" needs at least 1 character.' });
  assert.deepEqual(f.content({ Code: ["x"] }), { message: 'Answer "Note" first.' });
  // (the page is told the characters one needs, so it lets the others go empty: AskBox, emptyAnswerOk)
  assert.deepEqual(f.questions.map((q) => q.minLength), [undefined, 1, undefined]);
  assert.deepEqual(f.questions.map(emptyAnswerOk), [true, false, false]);
  assert.equal(form({ pick: { type: "string", title: "Pick", enum: ["a", "b"], minLength: 1 } }, ["pick"]).questions[0].minLength, undefined, "a field of choices: none");
});

// A field's pattern is the agent's to check: it never goes with its question (no agent's regular expression runs in
// Talpy Den, on the page or here), and your words go as typed, matching it or not
test("a field's pattern stays the agent's: not with its question, your words go as typed", () => {
  const f = form({ ticket: { type: "string", title: "Ticket", pattern: "^[A-Z]+-\\d+$" }, slow: { type: "string", title: "Slow", pattern: "^(a+)+$" } });
  assert.deepEqual(f.questions.map((q) => Object.keys(q).includes("pattern")), [false, false]);
  assert.deepEqual(f.content({ Ticket: ["not a ticket"], Slow: ["a".repeat(40) + "!"] }), { content: { ticket: "not a ticket", slow: "a".repeat(40) + "!" } });
});

// Fields named as Object.prototype's own members: answered or not, each its own (none read from the prototype), and
// what's sent has each, "__proto__" too
test("fields named constructor, __proto__ or hasOwnProperty: their own answers, sent as their own", () => {
  // (as the agent's JSON has it: "__proto__" an own key)
  const f = formOf(JSON.parse('{"type":"object","required":["constructor"],"properties":{"constructor":{"type":"string","description":"constructor"},'
    + '"__proto__":{"type":"string","description":"__proto__"},"hasOwnProperty":{"type":"string","description":"hasOwnProperty"}}}'))!;
  assert.deepEqual(f.questions.map((q) => q.question), ["constructor", "__proto__", "hasOwnProperty"]);
  assert.deepEqual(f.content({}), { message: 'Answer "constructor" first.' });
  const answers = Object.fromEntries([["constructor", ["a"]], ["__proto__", ["b"]]]);
  const made = f.content(answers);
  assert.ok("content" in made);
  assert.deepEqual(Object.keys(made.content), ["constructor", "__proto__"]);
  assert.equal(JSON.stringify(made.content), '{"constructor":"a","__proto__":"b"}');
});
