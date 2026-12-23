// What a chat waiting for a permission asks, with Allow Once / Always Allow /
// Deny (with a note), or Claude's questions to answer: in its row and in its
// chat tab (a change it asks for as CodeView.tsx draws it). Another coding
// agent's: a button for each of its own choices, in its order, by its names
// (its Nos as Deny, with a Note), its form's questions as Claude's are, and a
// plan it asks about drawn as Claude's is.

import type { ComponentChildren } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import { shortLine } from "../../../core/src/shared/model";
import { agentStopTitle, askArgs, ASK_SETTLE_MS, askChoiceFor, askChoices, askChoiceTip, askKeyOf, asksChange, emptyAnswerOk, keyTooSoon, linkParts, noteLabel, sameAsk, shownAsk, type AskChoice } from "../../../core/src/shared/pane";
import { ACP_OPTION, answersFrom, type Answers, type AskShown, type Decision, type PermissionAsk, type Question } from "../../../core/src/shared/types";
import { ownEnter } from "../chat/keys";
import { I, Icon, T } from "../util/icons";
import { escapedWith, frameBudget, unmarkedNote, withEscapes } from "../util/escapes";
import { Markdown } from "../util/markdown";
import { Diff } from "./CodeView";

// The prompt an AskBox is for: a Deny note begun for one prompt goes when
// the chat asks the next
export function askKey(ask: PermissionAsk): string {
  return askKeyOf(ask);
}

// Another prompt in the place of the one shown (a parallel subagent's, the
// next one), or one that comes at most SETTLE_MS after its chat's last one
// went (an agent whose step between the two took no time): its buttons wait
// SETTLE_MS, so a click meant for the one before doesn't answer it, and it
// says it's new for FRESH_MS (not the hook's request coming for the prompt
// shown: the same thing asked). Plain Enter waits it on any prompt, a fresh
// one's too (keyTooSoon)
const SETTLE_MS = ASK_SETTLE_MS;
const FRESH_MS = 3000;
// (each chat's last prompt on this page, as its box went; those of the last SETTLE_MS)
const went = new Map<string, { at: number; ask: AskShown }>();
function justWent(chat: string, ask: PermissionAsk): boolean {
  const last = went.get(chat);
  return !!last && Date.now() - last.at < SETTLE_MS && !sameAsk(last.ask, ask);
}
// (the last click on a prompt's button, in any chat's: a double click's second one answers no other prompt, which came
// or moved up under the pointer since)
let clicked = { prompt: "", at: 0 };

// The words over what it asks: who asks, and what (a plan, questions, a command to run, a file an edit changes, else
// its line: what reorders or hides a name or line framed, util/escapes.tsx)
export function askTitleOf(ask: PermissionAsk, who: string): ComponentChildren {
  const questions = ask.questions ?? [];
  return ask.plan ? `${who} has a plan, ready to start:` : questions.length
    ? questions.length > 1 ? `${who} asks you ${questions.length} questions:` : `${who} asks you:`
    : ask.command ? `${who} asks to run:` : asksChange(ask) ? <>{who} asks to change {withEscapes(ask.file)}:</> : <>{who} asks: {withEscapes(ask.line)}</>;
}

// What it asks, in one line, as a screen reader says it when the prompt comes ("Claude asks to run: npm test")
export function askLine(ask: PermissionAsk, who: string): string {
  const questions = ask.questions ?? [];
  return ask.plan ? `${who} has a plan, ready to start` : questions.length ? `${who} asks you: ${questions[0].question}`
    : ask.command ? `${who} asks to run: ${ask.command}` : asksChange(ask) ? `${who} asks to change ${ask.file}` : `${who} asks: ${ask.line}`;
}

// The command it would run, and what it asks with when there's no command or change to show (args), what reorders or
// hides their text framed (util/escapes.tsx: it's what you allow; one budget for them all, its note last); a link's
// whole address under its "Opens <host>", the host set off in it (a row has the host only)
export function AskWords({ ask, compact }: { ask: PermissionAsk; compact: boolean }) {
  const all = askArgs(ask);
  const args = (compact ? all.slice(0, ARG_ROWS) : all).map((a) => (compact ? a.replace(/\s+/g, " ") : a));
  const more = all.length - args.length;
  const link = ask.link && !compact ? linkParts(ask.link) : null;
  const budget = frameBudget([ask.command, ...args]);
  const command = ask.command ? <pre class="ask-command">{escapedWith(ask.command, budget)}</pre> : null;
  const lines = args.map((a, i) => <div key={i}>{escapedWith(a, budget)}</div>);
  return (
    <>
      {command}
      {args.length ? (
        <div class={"ask-command ask-args" + (compact ? " compact" : "")}>
          {lines}
          {more > 0 ? <div class="ask-more">… {more} more: Talpy Chat shows them all</div> : null}
          {link ? <div class="ask-link">{link.before}<strong class="ask-link-host">{link.host}</strong>{link.rest}</div> : null}
        </div>
      ) : null}
      {unmarkedNote(budget.unmarked, true)}
    </>
  );
}

// What it asks with when there's no command or change to show (an MCP
// tool's, a page's): in a row the first ARG_ROWS, one line each (the chat's
// tab: all of them)
const ARG_ROWS = 3;
// Another agent's own words for its form (what it asks), as a dashboard row has them
const SAID_CHARS = 120;

// What a waiting chat asks, with Allow Once / Always Allow / Deny (a note);
// Claude's questions: each with its options, Send Answers / Decline (a note)
export function AskBox({ chat, ask, onAnswer, onWholePlan, onTerminal, onStop, stopping = false, busy = false, max = 12, compact = false, pressed = null, keyed, who = "Claude", answered }: {
  chat: string; // the chat that asks, by a key of its own on this page
  ask: PermissionAsk;
  // (Talpy Chat's tab: Alt+Y / Alt+A / Alt+N pressed, as a click on Allow Once / Always Allow / Deny… (a plan: Approve /
  // Approve, Accept Edits / Keep Planning…; questions: Decline…); keyed: a button's tooltip with its key. Another agent's
  // ask: Enter, its first allow_once; Esc, its first reject_once, at once. ask: the prompt it was pressed for (askKey),
  // which only that one takes, and only while it showed: never the next prompt, nor one shown after it was pressed)
  pressed?: { key: "allow" | "always" | "deny" | "enter" | "escape"; at: number; ask: string } | null;
  // (Talpy Chat's tab, another agent's permission with no No of its own: Stop, its turn and what it asks cancelled)
  onStop?: () => void;
  stopping?: boolean;
  who?: string; // whose chat it is: Claude, or another agent's name
  // (Talpy Chat's tab: what came of the last answer; a No's note stays in its box till one went. None: it goes at once)
  answered?: { at: number; ok: boolean } | null;
  keyed?: (title: string, id: string) => string;
  onTerminal?: () => void; // (a background chat's, in its tab: where it can't be answered here, a terminal on it, claude attach)
  onWholePlan?: () => void; // (a row: the chat's tab shows all of it)
  onAnswer: (d: Decision, note: string, answers?: Answers) => void;
  busy?: boolean;
  max?: number;
  compact?: boolean; // (in a row: the options' descriptions in tooltips)
}) {
  const k = askKey(ask);
  // (at: when it showed, for the keys: a press before it showed was for another)
  const last = useRef<{ chat: string; k: string; ask: AskShown; changed: number; at: number } | null>(null);
  if (last.current?.k !== k) {
    const another = last.current ? !sameAsk(last.current.ask, ask) : justWent(chat, ask);
    last.current = { chat, k, ask: shownAsk(ask)!, changed: another ? Date.now() : last.current?.changed ?? 0, at: Date.now() };
  }
  const shown = last.current;
  useEffect(() => () => {
    const now = Date.now();
    for (const [c, w] of went) if (now - w.at >= SETTLE_MS) went.delete(c);
    went.set(last.current!.chat, { at: now, ask: last.current!.ask });
  }, []);
  // (a press acts once, as it comes: used, it never acts again, its answer out or back, failed or not)
  const used = useRef(0);
  const press = pressed && pressed.ask === k && pressed.at > shown.at && pressed.at > used.current ? pressed : null;
  const since = shown.changed ? Date.now() - shown.changed : Infinity;
  const settling = since < SETTLE_MS;
  const fresh = since < FRESH_MS;
  const [, redraw] = useState(0);
  useEffect(() => {
    if (!fresh) return;
    const timers = [SETTLE_MS, FRESH_MS].filter((ms) => ms > since).map((ms) => setTimeout(() => redraw((n) => n + 1), ms - since));
    return () => timers.forEach(clearTimeout);
  }, [shown.changed]);
  const off = busy || settling;
  const [denyingFor, setDenyingFor] = useState(""); // (the prompt a Deny… was begun for)
  const denying = denyingFor === k;
  const setDenying = (on: boolean) => {
    if (on && !denying) setNote("");
    setDenyingFor(on ? k : "");
  };
  const [note, setNote] = useState("");
  const noteBox = useRef<HTMLInputElement>(null);
  const tip = (title: string, id: string) => (keyed ? keyed(title, id) : title);
  const canAnswer = ask.answer === "hook" || ask.answer === "keys" || ask.answer === "acp";
  const questions = ask.questions ?? [];
  const plan = ask.plan ?? null;
  // (another agent's: its own choices, and the No a note goes with)
  const choices = askChoices(ask);
  const [noFor, setNoFor] = useState<{ k: string; c: AskChoice | null }>({ k: "", c: null });
  const no = choices.length ? ((noFor.k === k ? noFor.c : null) ?? askChoiceFor(choices, "deny") ?? choices.find((c) => c.no) ?? null) : null;
  const pick = (c: AskChoice, words = "") => (c.id ? onAnswer("pick", words, { [ACP_OPTION]: [c.id] }) : onAnswer("deny", words));
  const title = askTitleOf(ask, who);
  const [titleId] = useState(() => `ask-title-${++boxes}`);
  // (another agent's form: its own words for it, as text, under the title; not where they're its one question's, nor in
  // a row, whose own line says them)
  // (of a plan: its step's title, unless that's a tool's name alone)
  const said = ask.answer === "acp" && (questions.length || (plan && /\s/.test(ask.line))) && !compact ? shortLine(ask.line, SAID_CHARS) : "";
  const saidShown = said && !questions.some((q) => q.question === said) ? said : "";
  const noteFor = (c: AskChoice | null) => {
    setNoFor({ k, c });
    setDenying(true);
    requestAnimationFrame(() => noteBox.current?.focus());
  };
  // A key, as its button's click (none while the buttons wait, or where that button doesn't show)
  useEffect(() => {
    if (press) used.current = press.at;
    if (!press || off || !canAnswer || denying || keyTooSoon(press.key, press.at, shown.at)) return;
    if (choices.length) {
      const c = askChoiceFor(choices, press.key);
      if (!c) return;
      if (press.key === "deny") noteFor(c);
      else pick(c);
    } else if (press.key === "enter" || press.key === "escape") return;
    else if (press.key === "deny") noteFor(null);
    else if (plan) onAnswer(press.key === "always" ? "approve-edits" : "approve", "");
    else if (questions.length) return;
    else if (press.key === "allow") onAnswer("allow", "");
    else if (ask.always) onAnswer("always", "");
  }, [press?.at]);
  // (another agent's permission with no No of its own: its way out, Stop)
  const stopOnly = !!onStop && choices.length > 0 && !choices.some((c) => c.no);
  // (its note stays till its answer went: one that didn't can be sent again)
  const noteOut = useRef(false);
  const noteGone = () => {
    noteOut.current = false;
    setDenying(false);
    setNote("");
  };
  useEffect(() => {
    if (answered && noteOut.current && answered.ok) noteGone();
    else if (answered) noteOut.current = false;
  }, [answered?.at]);
  const deny = () => {
    if (off) return;
    if (no) pick(no, note);
    else onAnswer(plan ? "keep" : "deny", note);
    if (answered === undefined) noteGone();
    else noteOut.current = true;
  };
  // (clicked, above)
  const once = (e: MouseEvent) => {
    if (!(e.target as Element).closest("button")) return;
    const prompt = `${chat} ${k}`;
    if (e.detail > 1 && clicked.prompt !== prompt && Date.now() - clicked.at < SETTLE_MS) {
      e.preventDefault();
      e.stopPropagation();
    } else clicked = { prompt, at: Date.now() };
  };
  return (
    // (a group a screen reader names by its title)
    <div class="ask-box" role="group" aria-labelledby={titleId} onClickCapture={once}>
      <div class="ask-title" id={titleId}>{fresh ? "New prompt · " : ""}{title}</div>
      {saidShown ? <div class="ask-question-text ask-said">{saidShown}</div> : null}
      <AskWords ask={ask} compact={compact} />
      {plan ? (
        <div class={"ask-plan" + (compact ? " compact" : "")}>
          <Markdown text={plan.text} />
        </div>
      ) : null}
      {plan && (compact || plan.cut) && onWholePlan ? (
        <button type="button" class="link small" onClick={onWholePlan}>Read the Whole Plan</button>
      ) : null}
      {canAnswer && !denying && plan && !choices.length ? (
        <div class="ask-buttons">
          <button type="button" class="btn secondary" disabled={off} onClick={() => onAnswer("approve-edits", "")}
            title={tip("It starts on the plan and changes files without asking for the rest of this chat (accept edits mode); commands still ask.", "always")}>
            <Icon name={I.always} tone={T.always} /><strong>Approve, Accept Edits</strong>
          </button>
          <button type="button" class="btn secondary" disabled={off} onClick={() => onAnswer("approve", "")}
            title={tip("It starts on the plan and asks before each change, as “Yes, manually approve edits” in its dialog.", "allow")}>
            <Icon name={I.allow} tone={T.allow} />Approve
          </button>
          <button type="button" class="btn secondary" disabled={off} onClick={() => setDenying(true)} title={keyed ? tip("Say what should change", "deny") : undefined}><Icon name={I.edit} />Keep Planning…</button>
        </div>
      ) : null}
      {ask.diff.length ? <Diff lines={ask.diff} max={max} path={ask.file} /> : null}
      {questions.length ? (
        <QuestionForm
          key={askKey(ask)}
          questions={questions}
          enabled={canAnswer && !off}
          buttons={canAnswer && !denying}
          compact={compact}
          onSend={(answers) => onAnswer("answer", "", answers)}
          onDecline={() => noteFor(null)}
          sendKey={press && press.key === "allow" && !off && canAnswer && !denying ? press.at : 0}
        />
      ) : null}
      {/* (an always choice whose button can't say all it lets through: in words; in a row, its tooltip has them) */}
      {canAnswer && !denying && !compact ? choices.filter((c) => c.whole && c.kind === "allow_always").map((c) => (
        <div key={c.id} class="muted small ask-always">{askChoiceTip(c)}</div>
      )) : null}
      {canAnswer && !denying && choices.length ? (
        <div class="ask-buttons ask-choices">
          {choices.map((c) => (
            <button key={c.id || "deny"} type="button" class="btn secondary" disabled={off} data-option={c.id} onClick={() => (c.no ? noteFor(c) : pick(c))}
              title={keyed ? tip(askChoiceTip(c), choiceKey(choices, c)) : c.kind === "allow_always" || c.whole ? askChoiceTip(c) : undefined}>
              <Icon name={c.no ? I.deny : c.kind === "allow_always" ? I.always : I.allow} tone={c.no ? T.deny : c.kind === "allow_always" ? T.always : T.allow} />
              {c.no ? noteLabel(c.label) : c.label}
            </button>
          ))}
          {stopOnly ? (
            <button type="button" class="btn secondary" disabled={stopping} title={agentStopTitle(who, true)} onClick={onStop}>
              <Icon name={I.stopTurn} />{stopping ? "Stopping…" : "Stop"}
            </button>
          ) : null}
        </div>
      ) : null}
      {canAnswer && !denying && !questions.length && !plan && !choices.length ? (
        <div class="ask-buttons">
          <button type="button" class="btn secondary" disabled={off} onClick={() => onAnswer("allow", "")} title={keyed ? tip("Allow Once", "allow") : undefined}><Icon name={I.allow} tone={T.allow} />Allow Once</button>
          {/* (where it says what it lets through: with keys, an edit's alone, talpy_den.KEYS_ALWAYS) */}
          {ask.always ? (
            <button
              type="button"
              class="btn secondary"
              disabled={off}
              title={tip(`From now on, without asking: ${ask.always}.`, "always")}
              onClick={() => onAnswer("always", "")}
            >
              {/* (what it does, when that changes the chat's mode: Allow All Edits, talpy_den.always_label) */}
              <Icon name={I.always} tone={T.always} />{ask.alwaysLabel || "Always Allow"}
            </button>
          ) : null}
          <button type="button" class="btn secondary" disabled={off} onClick={() => noteFor(null)} title={keyed ? tip("Deny, with a Note", "deny") : undefined}><Icon name={I.deny} tone={T.deny} />Deny…</button>
        </div>
      ) : null}
      {canAnswer && denying ? (
        <div class="ask-buttons">
          <input
            ref={noteBox}
            type="text"
            class="ask-note"
            placeholder={plan ? "What should change in the plan? (optional)" : `What should ${who} do instead? (optional)`}
            value={note}
            onInput={(e) => setNote((e.target as HTMLInputElement).value)}
            onKeyDown={(e) => {
              // (Enter, or Ctrl+Enter; not the Enter that picks a word in an input method's list)
              if (ownEnter(e)) deny();
            }}
          />
          <button type="button" class="btn secondary" disabled={off} onClick={deny}>{plan && !no ? <Icon name={I.edit} /> : <Icon name={I.deny} tone={T.deny} />}{plan && !no ? "Keep Planning" : questions.length ? "Decline" : no ? no.label : "Deny"}</button>
          <button type="button" class="btn secondary" onClick={() => noteGone()}>Cancel</button>
        </div>
      ) : null}
      {!canAnswer && onTerminal ? (
        <div class="ask-buttons">
          <button type="button" class="btn" onClick={onTerminal}><Icon name={I.terminal} />Answer It in a Terminal</button>
        </div>
      ) : null}
      {!canAnswer && onTerminal ? (
        <div class="muted small">
          This background chat started without Talpy Den's hook, so what it asks can't be answered here: answer it in a terminal (claude attach shows Claude's own prompt), or run “Talpy Den: Answer Claude's Permission Prompts from Talpy Den…” for the next ones.
        </div>
      ) : !canAnswer ? (
        <div class="muted small">
          {plan
            ? "Approve it in the chat, or run “Talpy Den: Answer Claude's Permission Prompts from Talpy Den…” (it takes plans too) to approve it here."
            : questions.length
            ? "Answer it in the chat, or run “Talpy Den: Answer Claude's Permission Prompts from Talpy Den…” (it answers Claude's questions too) to answer it here."
            : "Answer it in the chat, or run “Talpy Den: Answer Claude's Permission Prompts from Talpy Den…” to answer it here."}
        </div>
      ) : null}
    </div>
  );
}

let boxes = 0;   // (each box's own ids)

// The key that picks an agent's choice (Alt+Y, Alt+A, Alt+N: the first of each kind's)
function choiceKey(choices: AskChoice[], c: AskChoice): string {
  const first = (kind: "allow" | "always" | "deny") => askChoiceFor(choices, kind) === c;
  return first("allow") ? "allow" : first("always") ? "always" : first("deny") ? "deny" : "";
}

interface Chosen {
  labels: string[];
  text: string;
}

// Claude's questions (AskUserQuestion): each with its options, one to pick
// (or any, for a multiSelect one), and a field to answer in your own words
// instead (as "Type something." in Claude's dialog); then Send Answers. An
// agent's form's: words of your own only where its field takes them (other),
// its defaults picked or typed first (preset), only its required ones needed,
// your words sent as typed: Talpy Den's core checks what's required, lengths
// and formats first (forms.ts content, wordsWrong), and leaves a field's
// pattern to the agent. A form asked again starts with its defaults, as asked
function QuestionForm({ questions, enabled, buttons, compact, onSend, onDecline, sendKey }: {
  questions: Question[];
  enabled: boolean;
  buttons: boolean;
  compact: boolean;
  onSend: (answers: Answers) => void;
  onDecline: () => void;
  sendKey: number; // Alt+Y pressed (its time): Send Answers, once each one has an answer
}) {
  const [chosen, setChosen] = useState<Record<number, Chosen>>(() => Object.fromEntries(questions.flatMap((q, i) => {
    if (!q.preset) return [];
    return [[i, q.options.some((o) => o.label === q.preset) ? { labels: [q.preset], text: "" } : { labels: [], text: q.preset }]];
  })));
  // (each question's options have a name of their own: ↑ ↓ go through a question's, "2 of 3" to a screen reader)
  const [form] = useState(() => `ask-form-${++boxes}`);
  const stateOf = (i: number): Chosen => chosen[i] ?? { labels: [], text: "" };
  // a click on an option: the one answer (instead of what you typed), or one more of several
  const choose = (i: number, label: string) => {
    const q = questions[i];
    const was = stateOf(i);
    const labels = q.multiSelect ? (was.labels.includes(label) ? was.labels.filter((l) => l !== label) : [...was.labels, label]) : [label];
    setChosen({ ...chosen, [i]: { labels, text: q.multiSelect ? was.text : "" } });
  };
  // what you typed: the answer instead of an option (or one more of several)
  const type = (i: number, text: string) => {
    const was = stateOf(i);
    setChosen({ ...chosen, [i]: { labels: questions[i].multiSelect || !text.trim() ? was.labels : [], text } });
  };
  // (each field's answer its own, one named "__proto__" too: answersFrom; a required field of your own words left empty
  // goes as "" where its form takes that: emptyAnswerOk)
  const answers = (): Answers => answersFrom(questions.flatMap((q, i): [string, string[]][] => {
    const s = stateOf(i);
    const values = q.options.map((o) => o.label).filter((l) => s.labels.includes(l));
    if (s.text.trim()) values.push(s.text.trim());
    else if (emptyAnswerOk(q)) values.push("");
    return values.length ? [[q.question, values]] : [];
  }));
  const complete = questions.every((q, i) => q.required === false || emptyAnswerOk(q) || stateOf(i).labels.length > 0 || stateOf(i).text.trim() !== "");
  // (as typed: an agent's form checks its own words, and says why if they don't fit; the words stay to change)
  const send = () => onSend(answers());
  useEffect(() => {
    if (sendKey && enabled && complete) send();
  }, [sendKey]);
  return (
    // (Ctrl+Enter in it: Send Answers, once each question has one; on a button, that button's)
    <div class="ask-questions" onKeyDown={(e) => {
      if ((e.ctrlKey || e.metaKey) && !(e.target as Element).closest("button") && ownEnter(e) && enabled && buttons && complete) send();
    }}>
      {questions.map((q, i) => (
        <div key={i} class="ask-question" role="group" aria-label={q.question}>
          {q.header && questions.length > 1 ? <div class="ask-question-header muted">{q.header}</div> : null}
          <div class="ask-question-text">
            {q.question}
            {q.multiSelect ? <span class="muted"> (choose any)</span> : null}
          </div>
          {q.description ? <div class="ask-question-desc muted">{q.description}</div> : null}
          {q.options.map((o) => (
            <label key={o.label} class="ask-option" title={compact && o.description ? o.description : undefined}>
              <input
                type={q.multiSelect ? "checkbox" : "radio"}
                name={`${form}-${i}`}
                disabled={!enabled}
                checked={stateOf(i).labels.includes(o.label)}
                onChange={() => choose(i, o.label)}
              />
              <span>
                {o.label}
                {!compact && o.description ? <span class="ask-option-desc muted">{o.description}</span> : null}
              </span>
            </label>
          ))}
          {q.other !== false ? (
            // (named by its question for a screen reader: a placeholder alone isn't a name)
            <input
              type="text"
              class="ask-note ask-own"
              aria-label={q.question}
              placeholder={q.options.length ? "Or answer in your own words…" : "Your answer…"}
              disabled={!enabled}
              value={stateOf(i).text}
              onInput={(e) => type(i, (e.target as HTMLInputElement).value)}
            />
          ) : null}
        </div>
      ))}
      {buttons ? (
        <div class="ask-buttons">
          <button type="button" class="btn secondary" disabled={!enabled || !complete} onClick={send}><Icon name={I.send} />Send Answers</button>
          <button type="button" class="btn secondary" disabled={!enabled} onClick={onDecline}><Icon name={I.deny} tone={T.deny} />Decline…</button>
        </div>
      ) : null}
    </div>
  );
}
