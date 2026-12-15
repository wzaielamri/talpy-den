// An agent's form (core/src/agents/acp/forms.ts) as questions, the way Claude's are asked: which forms can be shown
// so, each field's question (its choices, whether words of your own go, its default, whether it's required), and the
// content your answers make, checked against the form first.

import * as assert from "node:assert/strict";
import { test } from "node:test";
import { formOf, MAX_QUESTIONS } from "../src/agents/acp/forms";

const form = (properties: Record<string, unknown>, required?: string[]) => {
  const f = formOf({ type: "object", properties, ...(required ? { required } : {}) });
  assert.ok(f, "shown as questions");
  return f;
};

test("a form's fields as questions: choices, yes/no, words of your own; their defaults and whether they're required", () => {
  const f = form({
    plan: { type: "string", title: "Plan", description: "Which plan?", oneOf: [{ const: "pro", title: "Pro", description: "More" }, { const: "free", title: "Free" }], default: "pro" },
    region: { type: "string", enum: ["eu", "us"] },
    agree: { type: "boolean", title: "Agree", default: false },
    name: { type: "string", title: "Name", default: "Talpa" },
  }, ["plan", "name"]);
  assert.deepEqual(f.questions, [
    { question: "Which plan?", header: "Plan", multiSelect: false, options: [{ label: "Pro", description: "More" }, { label: "Free", description: "" }], other: false, preset: "Pro", required: true },
    { question: "region", header: "region", multiSelect: false, options: [{ label: "eu", description: "" }, { label: "us", description: "" }], other: false, preset: null, required: false },
    { question: "Agree", header: "Agree", multiSelect: false, options: [{ label: "Yes", description: "" }, { label: "No", description: "" }], other: false, preset: "No", required: false },
    { question: "Name", header: "Name", multiSelect: false, options: [], other: true, preset: "Talpa", required: true },
  ]);
  assert.deepEqual(f.content({ "Which plan?": ["Free"], region: ["us"], Agree: ["Yes"], Name: ["Ada"] }), { content: { plan: "free", region: "us", agree: true, name: "Ada" } });
  // (one not answered and not required: left out, the agent's own default then)
  assert.deepEqual(f.content({ "Which plan?": ["Pro"], Name: ["Ada"] }), { content: { plan: "pro", name: "Ada" } });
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
  });
});

// A field's pattern goes with its question, for the page to check your words against before they're sent (the agent
// checks its own too); a choice's, or one that isn't a string, doesn't
test("a field's pattern goes with its question; none for a choice or one that isn't words", () => {
  const f = form({
    ticket: { type: "string", title: "Ticket", pattern: "^[A-Z]+-\\d+$" },
    branch: { type: "string", title: "Branch", pattern: 42 },
    size: { type: "string", title: "Size", enum: ["s", "m"], pattern: "^s$" },
  });
  assert.deepEqual(f.questions.map((q) => q.pattern), ["^[A-Z]+-\\d+$", undefined, undefined]);
  assert.equal(form({ long: { type: "string", pattern: "a".repeat(5000) } }).questions[0].pattern, undefined, "too long: only the agent checks it");
});
