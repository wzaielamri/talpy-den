// An agent's form (ACP elicitation/create in form mode) as questions, the way Claude's are asked, and your answers as
// the form's content, checked against it first.
// - A question a field: a choice of words (its oneOf's titles, else its enum's words) → those choices; yes/no → Yes
//   and No; words of your own (a string without choices) → no options, its own text box (other). A choice or a yes/no
//   offers no words of your own. Its default preselected (preset: the choice's label, else the text).
// - A form Talpy Den can't show so (no field, more than MAX_QUESTIONS, a number, a list, a choice that isn't words):
//   none (the host declines it).
// - Your answers (keyed by question, as Claude's) make its content only when the form takes them: each required
//   field answered, a choice one of its choices, words within their lengths and of their format (an email address, a
//   web address, a date, a date and time); else why not, and the form stays asked. (A pattern isn't checked here:
//   the agent checks its own. A string field's pattern, of at most PATTERN_CHARS, goes with its question, for the
//   page to check your words before they're sent.)

import type { Answers, Question } from "../../shared/types";
import { cut, LINE_CHARS, MAX_LIST } from "./chat";

export const MAX_QUESTIONS = 4;
const HEADER_CHARS = 40; // a question's short label
const SAID_CHARS = 80; // of your words, as a message quotes them
const PATTERN_CHARS = 1024; // of a pattern the page checks (a longer one only the agent checks)

export interface FormQuestion extends Question {
  other: boolean; // words of your own (a text box): a field without choices; never a choice's or a yes/no's
  preset: string | null; // its default: the choice's label, or the text
  required: boolean;
}

export interface Form {
  questions: FormQuestion[];
  /** The form's content from your answers, or why it can't be (the form stays asked) */
  content(answers: Answers): { content: Record<string, string | boolean> } | { message: string };
}

interface Choice { label: string; value: string | boolean; description: string }

interface Field {
  key: string;
  question: FormQuestion;
  choices: Choice[]; // [] for words of your own
  minLength: number | null;
  maxLength: number | null;
  format: string | null;
}

/** The form's questions and the content your answers make; null when it can't be shown as questions */
export function formOf(schema: unknown): Form | null {
  const s = objectOf(schema);
  const entries = Object.entries(objectOf(s?.properties) ?? {});
  if (!entries.length || entries.length > MAX_QUESTIONS) return null;
  const required = new Set(Array.isArray(s?.required) ? s.required.filter((k: unknown) => typeof k === "string") : []);
  const fields: Field[] = [];
  for (const [key, raw] of entries) {
    const p = objectOf(raw);
    const title = typeof p?.title === "string" ? p.title : "";
    const description = typeof p?.description === "string" ? p.description : "";
    const choices: Choice[] | null =
      p?.type === "boolean" ? [{ label: "Yes", value: true, description: "" }, { label: "No", value: false, description: "" }]
      : p?.type === "string" ? choicesOf(p)
      : null;
    if (!p || !choices) return null;
    let question = cut(description || title || key, LINE_CHARS);
    if (fields.some((f) => f.question.question === question)) question = cut(`${question} (${key})`, LINE_CHARS);
    if (fields.some((f) => f.question.question === question)) return null;
    const preset =
      choices.length ? (choices.find((c) => c.value === p.default)?.label ?? null)
      : typeof p.default === "string" ? cut(p.default, LINE_CHARS)
      : null;
    const pattern = !choices.length && typeof p.pattern === "string" && p.pattern.length <= PATTERN_CHARS ? p.pattern : null;
    fields.push({
      key,
      question: {
        question,
        header: cut(title || key, HEADER_CHARS),
        multiSelect: false,
        options: choices.map((c) => ({ label: c.label, description: c.description })),
        other: !choices.length,
        preset,
        required: required.has(key),
        ...(pattern ? { pattern } : {}),
      },
      choices,
      minLength: lengthOf(p.minLength),
      maxLength: lengthOf(p.maxLength),
      format: typeof p.format === "string" ? p.format : null,
    });
  }
  return {
    questions: fields.map((f) => f.question),
    content(answers) {
      const content: Record<string, string | boolean> = {};
      for (const f of fields) {
        const { question } = f.question;
        const given = answers[question]?.[0];
        if (typeof given !== "string" || !given) {
          if (f.question.required) return { message: `Answer "${question}" first.` };
          continue;
        }
        if (f.choices.length) {
          const picked = f.choices.find((c) => c.label === given);
          if (!picked) return { message: `"${cut(given, SAID_CHARS)}" isn't one of the choices for "${question}".` };
          content[f.key] = picked.value;
          continue;
        }
        const wrong = wordsWrong(f, given);
        if (wrong) return { message: wrong };
        content[f.key] = given;
      }
      return { content };
    },
  };
}

// A string field's choices (its oneOf's, else its enum's), [] for words of your own, null when they aren't words
function choicesOf(p: Record<string, any>): Choice[] | null {
  const out: Choice[] = [];
  const add = (value: string, label: string, description: string) => {
    const shown = out.some((c) => c.label === label) ? `${label} (${value})` : label;
    out.push({ label: cut(shown, LINE_CHARS), value, description: cut(description, LINE_CHARS) });
  };
  if (Array.isArray(p.oneOf)) {
    for (const o of p.oneOf.slice(0, MAX_LIST)) {
      const c = objectOf(o);
      if (typeof c?.const !== "string") return null;
      add(c.const, typeof c.title === "string" && c.title ? c.title : c.const, typeof c.description === "string" ? c.description : "");
    }
  } else if (Array.isArray(p.enum)) {
    for (const v of p.enum.slice(0, MAX_LIST)) {
      if (typeof v !== "string") return null;
      add(v, v, "");
    }
  }
  return out;
}

// Why your words don't fit the field (its lengths, its format), else null
function wordsWrong(f: Field, words: string): string | null {
  const { question } = f.question;
  const length = [...words].length;
  if (f.minLength !== null && length < f.minLength) return `"${question}" needs at least ${f.minLength} characters.`;
  if (f.maxLength !== null && length > f.maxLength) return `"${question}" takes at most ${f.maxLength} characters.`;
  switch (f.format) {
    case "email":
      return /^[^\s@]+@[^\s@]+$/.test(words) ? null : `"${question}" needs an email address.`;
    case "uri":
      return webAddress(words) ? null : `"${question}" needs a web address.`;
    case "date":
      return /^\d{4}-\d{2}-\d{2}$/.test(words) && Number.isFinite(Date.parse(words)) ? null : `"${question}" needs a date (YYYY-MM-DD).`;
    case "date-time":
      return /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})$/.test(words) && Number.isFinite(Date.parse(words))
        ? null
        : `"${question}" needs a date and time (YYYY-MM-DDTHH:MM, with its time zone).`;
    default:
      return null;
  }
}

function webAddress(words: string): boolean {
  try {
    return !!new URL(words).protocol;
  } catch {
    return false;
  }
}

function lengthOf(v: unknown): number | null {
  return typeof v === "number" && Number.isInteger(v) && v >= 0 ? v : null;
}

function objectOf(v: unknown): Record<string, any> | null {
  return v !== null && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, any>) : null;
}
