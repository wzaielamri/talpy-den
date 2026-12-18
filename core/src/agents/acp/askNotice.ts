// Another coding agent's ask in a window's notification (notify.ts handle: a waiting chat whose ask is the agents'
// host's), loaded as the first one is shown (its code is the agents')

import type { Shower } from "../../notify";
import { shortLine } from "../../shared/model";
import { questionsOf } from "../../shared/pane";
import type { Answers, ChatRef, PermissionAsk, Question, Session } from "../../shared/types";
import { askHead } from "../../transitions";
import type { AcpHost } from "./host";

// What an agent's ask asks of the window's notifier: the agents' host once a window used an agent; its chat opened;
// an answer that didn't go said (told); your own words to a question, and a form's answers one after the other
export interface AgentAskPorts {
  agents(): AcpHost | undefined;
  openChat(chat: ChatRef): void;
  told(chat: ChatRef, answer: { ok: boolean; message: string }): void;
  ownWords(s: Session, q: Question): Promise<Answers | null>;
  pickAnswers(s: Session, questions: Question[], form: boolean): Promise<Answers | null>;
}

// Another coding agent's ask (answer "acp"): its own choices as buttons, by its names for them: its first to allow it
// once, its first to deny it once and its first to always allow it (none for a command the notification can't show
// whole: askHead), then Open; a form's questions as agentQuestions asks them. A click answers that ask (by its id)
// through the agents' host; one answered meanwhile (in its chat, another window) is said to be
export function agentAsk(o: AgentAskPorts, text: string, show: Shower, chat: ChatRef, s: Session, p: PermissionAsk): void {
  if (questionsOf(p).length) return agentQuestions(o, text, show, chat, s, p);
  const first = (kind: string) => p.options?.find((x) => x.kind === kind);
  const choices = [first("allow_once"), first("reject_once"), askHead(p).cut ? undefined : first("allow_always")]
    .filter((x) => x !== undefined);
  const once = first("allow_once")?.label;
  const items: { title: string; option: string | null; open?: true }[] = [
    ...choices.map((x) => ({ title: x.kind === "allow_always" ? alwaysTitle(x.label, once) : x.label, option: x.id })), { title: "Open", option: null, open: true },
  ];
  void show(text, ...items).then((item) => {
    if (!item) return;
    if (item.option === null) o.openChat(chat);
    else o.told(chat, answerAgent(o, p, item.option));
  });
}

/** An agent's choice to always allow, as a notification's button says it (no icon or tone does there): its label, with
 * " (always)" after it unless it says so itself and isn't the allow-once choice's label too */
export function alwaysTitle(label: string, once: string | undefined): string {
  return /always/i.test(label) && label !== once ? label : `${label} (always)`;
}

// An agent's form: one question with a few choices, a button for each (Other… only where it takes words of your own);
// one of words alone, Answer…: a box, its default in it; else Answer… asks them one after the other. Its answers go
// to the agents' host, accepted; Open shows the chat
function agentQuestions(o: AgentAskPorts, text: string, show: Shower, chat: ChatRef, s: Session, p: PermissionAsk): void {
  const questions = questionsOf(p);
  const one = questions.length === 1 && !questions[0].multiSelect && questions[0].options.length <= 4 ? questions[0] : null;
  const items: { title: string; open?: true; run: () => Promise<Answers | null | "open"> }[] = [
    // (a button's words on one line and short, the agent's own label its answer)
    ...(one ? one.options.map((x, i) => ({ title: shortLine(x.label, 40) || `Choice ${i + 1}`, run: async () => ({ [one.question]: [x.label] }) })) : []),
    ...(one?.other ? [{ title: one.options.length ? "Other…" : "Answer…", run: () => o.ownWords(s, one) }] : []),
    ...(one ? [] : [{ title: "Answer…", run: () => o.pickAnswers(s, questions, true) }]),
    { title: "Open", open: true as const, run: async () => "open" as const },
  ];
  void show(text, ...items).then(async (item) => {
    const answer = item ? await item.run() : null;
    if (answer === "open") o.openChat(chat);
    else if (answer) o.told(chat, answerAgent(o, p, "accept", answer));
  });
}

// An agent's ask answered through the agents' host (by its id: p.request); none there: the chat isn't open any more
function answerAgent(o: AgentAskPorts, p: PermissionAsk, option: string, answers?: Answers): { ok: boolean; message: string } {
  const host = o.agents();
  if (!host || !p.request) return { ok: false, message: "This chat isn't open any more." };
  return host.answer(p.request, option, answers);
}
