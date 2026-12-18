// An agent's form (ACP elicitation/create in form mode) as questions, the way Claude's are asked, and your answers as
// the form's content, checked against it first.
// - A question a field: a choice of words (its oneOf's titles, else its enum's words) → those choices; yes/no → Yes
//   and No; words of your own (a string without choices) → no options, its own text box (other). A choice or a yes/no
//   offers no words of your own. Its default preselected (preset: the choice's label, else the text).
// - A form Talpy Den can't show so (no field, more than MAX_QUESTIONS, a number, a list, a choice that isn't words):
//   none (the host declines it).
// - Your answers (keyed by question, as Claude's) make its content only when the form takes them: each required
//   field answered, a choice one of its choices, words within their lengths and of their format (an email address, a
//   web address, a date, a date and time); else why not, and the form stays asked. (A pattern isn't checked, here or
//   on the page, and doesn't go with its question: no regular expression of an agent's runs in Talpy Den. The agent
//   checks its own, and says so if your words don't fit.)
// - A field's title is its question (the field's description in its place when it has no title, else its key), with
//   no header above it; its description goes under it (description) only when it says something else. Its words as
//   a row has an agent's (shortLine): the question, its description, each choice and its description, the default,
//   each one line, what reorders, hides or blanks out text left out (a direction override in a choice could
//   show it as another). Your answers are keyed by those words, and a choice goes back as the agent's own value. Two
//   choices that read the same once so are told apart by their values; still the same: none (it can't be shown).

import { shortLine } from "../../shared/model";
import { ownAnswer, type Answers, type Question } from "../../shared/types";
import { cut, LINE_CHARS, MAX_LIST } from "./chat";

export const MAX_QUESTIONS = 4;
const SAID_CHARS = 80; // of your words, as a message quotes them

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
    const named = shortLine(title, LINE_CHARS);
    let question = named || shortLine(description, LINE_CHARS) || shortLine(key, LINE_CHARS);
    if (fields.some((f) => f.question.question === question)) question = shortLine(`${question} (${key})`, LINE_CHARS);
    if (fields.some((f) => f.question.question === question)) return null;
    const about = named ? shortLine(description, LINE_CHARS) : "";
    const preset =
      choices.length ? (choices.find((c) => c.value === p.default)?.label ?? null)
      : typeof p.default === "string" ? shortLine(p.default, LINE_CHARS)
      : null;
    const minLength = lengthOf(p.minLength);
    fields.push({
      key,
      question: {
        question,
        header: "",
        ...(about && about !== named ? { description: about } : {}),
        multiSelect: false,
        options: choices.map((c) => ({ label: c.label, description: c.description })),
        other: !choices.length,
        preset,
        required: required.has(key),
        // (the page lets a required field of your own words go empty only where none is asked for)
        ...(!choices.length && minLength ? { minLength } : {}),
      },
      choices,
      minLength,
      maxLength: lengthOf(p.maxLength),
      format: typeof p.format === "string" ? p.format : null,
    });
  }
  return {
    questions: fields.map((f) => f.question),
    content(answers) {
      // (its fields' keys as their own, "__proto__" too; each answer read as its own, ownAnswer)
      const made: [string, string | boolean][] = [];
      for (const f of fields) {
        const { question } = f.question;
        const given = ownAnswer(answers, question)?.[0];
        // (a required field's words may be none, as its schema has it: its minLength says how many it needs, wordsWrong)
        const none = given === "" && f.question.required && !f.choices.length;
        if (typeof given !== "string" || (!given && !none)) {
          if (f.question.required) return { message: `Answer "${question}" first.` };
          continue;
        }
        if (f.choices.length) {
          const picked = f.choices.find((c) => c.label === given);
          if (!picked) return { message: `"${cut(given, SAID_CHARS)}" isn't one of the choices for "${question}".` };
          made.push([f.key, picked.value]);
          continue;
        }
        const wrong = wordsWrong(f, given);
        if (wrong) return { message: wrong };
        made.push([f.key, f.format === "date-time" ? (dateTime(given) ?? given) : given]);
      }
      return { content: Object.fromEntries(made) };
    },
  };
}

// A string field's choices (its oneOf's, else its enum's), [] for words of your own, null when they aren't words or
// two read the same
function choicesOf(p: Record<string, any>): Choice[] | null {
  const out: Choice[] = [];
  const add = (value: string, label: string, description: string): boolean => {
    let shown = shortLine(label, LINE_CHARS) || shortLine(value, LINE_CHARS);
    if (out.some((c) => c.label === shown)) shown = shortLine(`${shown} (${value})`, LINE_CHARS);
    if (out.some((c) => c.label === shown)) return false;
    out.push({ label: shown, value, description: shortLine(description, LINE_CHARS) });
    return true;
  };
  if (Array.isArray(p.oneOf)) {
    for (const o of p.oneOf.slice(0, MAX_LIST)) {
      const c = objectOf(o);
      if (typeof c?.const !== "string") return null;
      if (!add(c.const, typeof c.title === "string" && c.title ? c.title : c.const, typeof c.description === "string" ? c.description : "")) return null;
    }
  } else if (Array.isArray(p.enum)) {
    for (const v of p.enum.slice(0, MAX_LIST)) {
      if (typeof v !== "string" || !add(v, v, "")) return null;
    }
  }
  return out;
}

// Why your words don't fit the field (its lengths, its format), else null
function wordsWrong(f: Field, words: string): string | null {
  const { question } = f.question;
  const length = [...words].length;
  if (f.minLength !== null && length < f.minLength) return `"${question}" needs at least ${characters(f.minLength)}.`;
  if (f.maxLength !== null && length > f.maxLength) return `"${question}" takes at most ${characters(f.maxLength)}.`;
  switch (f.format) {
    case "email":
      return /^[^\s@]+@[^\s@]+$/.test(words) ? null : `"${question}" needs an email address.`;
    case "uri":
      return webAddress(words) ? null : `"${question}" needs a web address.`;
    case "date":
      return fullDate(words) ? null : `"${question}" needs a date (YYYY-MM-DD).`;
    case "date-time":
      return dateTime(words) ? null : `"${question}" needs a date and time (YYYY-MM-DDTHH:MM, with its time zone).`;
    default:
      return null;
  }
}

function characters(n: number): string {
  return n === 1 ? "1 character" : `${n} characters`;
}

// A date as JSON Schema's format means it (RFC 3339's full-date): a day its month has, February's 29th in a leap year
function fullDate(words: string): boolean {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(words);
  if (!m) return false;
  const [y, month, day] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const leap = y % 4 === 0 && (y % 100 !== 0 || y % 400 === 0);
  const days = month === 2 ? (leap ? 29 : 28) : [4, 6, 9, 11].includes(month) ? 30 : 31;
  return month >= 1 && month <= 12 && day >= 1 && day <= days;
}

// A date and time as JSON Schema's format means it (RFC 3339's date-time: T and Z in either case, a leap second's :60),
// as it goes to the agent: its seconds added where you left them out (HH:MM); null: not one
function dateTime(words: string): string | null {
  const m = /^(\d{4}-\d{2}-\d{2})[Tt](\d{2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?(?:[Zz]|[+-](\d{2}):(\d{2}))$/.exec(words);
  if (!m || !fullDate(m[1]) || Number(m[2]) > 23 || Number(m[3]) > 59 || Number(m[4] ?? 0) > 60) return null;
  if (m[5] !== undefined && (Number(m[5]) > 23 || Number(m[6]) > 59)) return null;
  return m[4] === undefined ? `${words.slice(0, 16)}:00${words.slice(16)}` : words;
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
