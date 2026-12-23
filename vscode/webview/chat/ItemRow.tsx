// A row of Talpy Chat's conversation (chat/ChatView.tsx's list): one item, a message of yours, a reply of Claude's, a
// tool call, what Claude asked, what it made, a note. Drawn again only when its item or what it shows of the view
// changed: a working chat's new step draws its own row and the working line, not the whole conversation (each new
// step drew every row again, about 12 ms with 120 of them). Its item is the same object while its content is
// (sameItems.ts reuseItems), its view is made for it alone (rowView: only what it draws), and what it does is made
// once per view (rowActsOf). Find's marks (CSS's highlights) and the selection aren't the rows': a row left alone keeps
// both.

import { Component, type ComponentChildren } from "preact";
import { useMemo } from "preact/hooks";
import { askedShows, foldOf, numberedPictures, thinkingTip, type Fold, type PaneItem, type PaneMessage } from "../../../core/src/shared/pane";
import { BlinkDot } from "../components/BlinkDot";
import { Diff, ToolDetail } from "../components/CodeView";
import { MadeLine } from "../components/MadeLine";
import { I, Icon, T } from "../util/icons";
import { useLightTheme } from "../util/lightTheme";
import { withEscapes } from "../util/escapes";
import { Markdown } from "../util/markdown";
import { shell } from "../util/shell";
import { DARK, LIGHT, runs as ansiRuns } from "../../vendor/ansi.mjs";
import { keyText, withKey } from "../../vendor/keys.mjs";

// (the keys of the shell showing the page: VS Code's, on a Mac Cmd for Ctrl; the app's)
export const MAC = /Mac/.test(navigator.platform);
export const keyed = (title: string, id: string) => withKey(title, id, shell, MAC);

// What a row shows of its view, made for each row (rowView): only what that row draws, so one row's change (a fold,
// your answer on its way, a step that's still running) draws no other
export interface RowView {
  gap: string;   // its room above (gapOf)
  open: boolean;   // a step's details, a made file, an answered question or plan: unfolded
  whole: boolean;   // a long message of yours or reply of Claude's: all of it (else folded)
  outWhole: boolean;   // its output (a command's of yours, a step's): all of it
  asking: boolean;   // a step: the last, still open, while Claude waits for your answer
  going: boolean;   // a step: still open while Claude works
  answering: boolean;   // a question or a plan: your answer to it on its way (shown as Claude's at once)
  split: boolean;   // an edit's change side by side
  host: string;   // a made file: where the chat runs ("": this computer, where it can be opened)
  left: number;   // a message of yours held back: its seconds till it goes to Claude (0: none)
  who: string;   // a reply: whose it is; a message of yours held back or queued: whose chat it goes to (Claude, another agent's name)
}

// What a row does: the view's own, made once per view (rowActsOf), so it never draws a row again
export interface RowActs {
  fold(key: string, whole: boolean, e: MouseEvent): void;   // Show More / Show Less (whole: all of it shows now)
  toggle(key: string): void;   // a step's details, a made file: unfolded or folded
  toggleAsked(key: string): void;   // an answered question or plan: unfolded or folded (Ctrl+O's as it is)
  big(picture: { path: string; src: string }): void;   // a picture of yours, big
  release(id: number): void;   // Send Now (a message of yours held back)
  takeBack(id: number, edit: boolean): void;   // its Edit (back in the box) and Cancel
  copyCode(code: string): void;   // a code block's Copy
  sideBySide(split: boolean): void;   // an edit's change side by side or one after the other
  grew(kept: boolean, key: string): void;   // what it unfolded has come, or its picture is there: the row is longer than as you clicked (kept: than as it was drawn, unfolded already)
  post(m: PaneMessage): void;   // (a made file's: read it, open it, save it)
}

// What the view has that rows show, as it's drawn (rowView reads each row's part of it)
export interface RowPage {
  open: Readonly<Record<string, boolean>>;
  allOpen: boolean;
  whole(key: string, at: number | null | undefined): boolean;   // (a long text: all of it shows, unless you folded it)
  asking: boolean;
  going: boolean;
  split: boolean;
  host: string;
  answering: ReadonlySet<string>;
  now: number;   // (while one of yours is held: the clock, for its countdown)
  who?: string;   // whose chat it is (none: Claude's)
}

export interface ItemRowProps {
  item: PaneItem;
  view: RowView;
  act: RowActs;
}

// More room before your prompt (a new turn) than between the steps of a turn
export function gapOf(kind: PaneItem["kind"], prev: PaneItem["kind"] | undefined, answer = false): string {
  if (!prev) return "first";
  if (kind === "you") return answer ? "" : "turn"; // (your answer: right under what it answers)
  // (what a step made: right under it; the next step as close as after the step itself)
  return (kind === "tool" && (prev === "tool" || prev === "made")) || kind === "made" ? "close" : "";
}

// Whether it has a row on this tab: the Chat tab leaves out the tool calls, but what Claude asked (once you answered it,
// or as your answer goes) and a call you denied
export function rowShown(it: PaneItem, steps: boolean, answering: ReadonlySet<string>): boolean {
  return it.kind !== "tool" || steps || it.asked?.state === "denied" || askedShows(it, answering.has(it.key));
}

// What of an item you unfolded is remembered by (RowPage.open): its key; a file's line, its step or reply and its path,
// not the number in its key, which another file has once one more is handed over or the step is sent again
export const foldKey = (it: PaneItem): string => (it.kind === "made" && it.made ? `${it.of}\0${it.made.path}` : String(it.key));

// A row's view (prev: the item before it in the list; last: it's the list's last)
export function rowView(it: PaneItem, prev: PaneItem | undefined, last: boolean, page: RowPage): RowView {
  const v: RowView = { gap: gapOf(it.kind, prev?.kind, !!it.answered), open: false, whole: true, outWhole: true, asking: false, going: false,
                       answering: false, split: false, host: "", left: 0, who: "Claude" };
  if (it.kind === "you") {
    if (it.until || it.queued) v.who = page.who ?? "Claude";
    if (textFold(it)) v.whole = page.whole(it.key, it.at);
    if (it.command?.output && outFold(it)) v.outWhole = page.whole(`${it.key}/out`, it.at);
    if (it.until) v.left = Math.max(1, Math.ceil((it.until - page.now) / 1000));
  } else if (it.kind === "claude") {
    v.who = page.who ?? "Claude";
    if (textFold(it)) v.whole = page.whole(it.key, it.at);
  } else if (it.kind === "made" && it.made) {
    v.open = !!page.open[foldKey(it)];
    v.host = page.host;
  } else if (it.kind === "tool") {
    v.answering = page.answering.has(it.key);
    if (askedShows(it, v.answering)) v.open = page.open[it.key] ?? page.allOpen;
    else {
      v.open = !!page.open[it.key];
      v.outWhole = !!page.open[`${it.key}/out`];
      v.asking = page.asking && last && it.status === "open";
      v.going = page.going && it.status === "open";
      v.split = page.split && !!it.diff?.length;
    }
  }
  return v;
}

const sameView = (a: RowView, b: RowView) => a === b || (a.gap === b.gap && a.open === b.open && a.whole === b.whole && a.outWhole === b.outWhole
  && a.asking === b.asking && a.going === b.going && a.answering === b.answering && a.split === b.split && a.host === b.host && a.left === b.left && a.who === b.who);

// A view's acts for its rows, once: each calls the view's latest (its handlers are made anew each time it's drawn)
export function rowActsOf(latest: { readonly current: RowActs }): RowActs {
  return {
    fold: (key, whole, e) => latest.current.fold(key, whole, e),
    toggle: (key) => latest.current.toggle(key),
    toggleAsked: (key) => latest.current.toggleAsked(key),
    big: (picture) => latest.current.big(picture),
    release: (id) => latest.current.release(id),
    takeBack: (id, edit) => latest.current.takeBack(id, edit),
    copyCode: (code) => latest.current.copyCode(code),
    sideBySide: (split) => latest.current.sideBySide(split),
    grew: (kept, key) => latest.current.grew(kept, key),
    post: (m) => latest.current.post(m),
  };
}

// A row, drawn again only when its item (by identity: the same content keeps its object), what it does, or what it shows
// of the view changed
export class ItemRow extends Component<ItemRowProps> {
  shouldComponentUpdate(next: ItemRowProps): boolean {
    const p = this.props;
    return next.item !== p.item || next.act !== p.act || !sameView(p.view, next.view);
  }

  render({ item: it, view: v, act }: ItemRowProps) {
    if (it.kind === "you") {
      // (queued: grey, as Claude's terminal shows it, with what becomes of it: held a moment,
      // Edit / Send Now / Cancel, then in Claude's queue till it takes it in at its next step)
      const id = it.until ? Number(String(it.key).slice("pending-".length)) : 0;
      // (a command you ran: in the code font, $ before a shell command as Claude's ! mode, what it printed under it)
      const ran = !!it.command?.shell;
      // (a long one folded: its first lines, then Show More)
      const said = saidOf(it);
      const fold = textFold(it);
      const all = !fold || v.whole;
      const out = it.command?.output ?? "";
      const outF = out ? outFold(it) : null;
      const outAll = !outF || v.outWhole;
      return (
        <>
          <div data-key={it.key} role="article" aria-label="You" class={`pane-item pane-you ${v.gap}${it.sending ? " sending" : ""}${it.until || it.queued ? " queued" : ""}${it.command ? " command" : ""}`}>
            <span class="pane-gutter" aria-hidden="true">{ran ? "$" : "›"}</span>
            <div class="pane-you-main">
              <div class="pane-you-text">{all ? said : fold!.shown}</div>
              {fold ? <FoldMore id={it.key} fold={fold} whole={all} onToggle={(e) => act.fold(it.key, all, e)} /> : null}
              {it.thumbs?.length ? (
                <div class="pane-you-pics">
                  {it.thumbs.map((t) => (
                    <button key={t.path} type="button" class="pane-you-pic" title="Click to see it big" onClick={() => act.big(t)}>
                      <img src={t.src} alt="" />
                    </button>
                  ))}
                </div>
              ) : null}
              {it.until || it.queued ? (
                <div class="pane-you-queue">
                  <span class="grow">{it.until ? `Queued · goes to ${v.who} in ${v.left} s` : `Queued · ${v.who} takes it in at its next step`}</span>
                  {it.until ? (
                    <>
                      <button type="button" class="btn secondary small" title="Back in the box, to change it (↑ in an empty box too)"
                              onClick={() => act.takeBack(id, true)}><Icon name={I.edit} />Edit</button>
                      <button type="button" class="btn secondary small" title={keyed(`To ${v.who} now: it takes it in at its next step`, "sendNow").replace("(", "(Enter or ").replace(")", ", in an empty box)")}
                              onClick={() => act.release(id)}><Icon name={I.send} />Send Now</button>
                      <button type="button" class="btn secondary small" title="Don't send it"
                              onClick={() => act.takeBack(id, false)}><Icon name={I.cancel} tone={T.cancel} />Cancel</button>
                    </>
                  ) : null}
                </div>
              ) : null}
            </div>
            {it.sending ? <span class="pane-you-state">Sending…</span> : null}
          </div>
          {out ? <CommandOutput of={it.key} output={outAll ? out : outF!.shown} error={!!it.command?.error}
            more={outF ? <FoldMore id={`${it.key}/out`} fold={outF} whole={outAll} onToggle={(e) => act.fold(`${it.key}/out`, outAll, e)} /> : null} /> : null}
        </>
      );
    }
    if (it.kind === "claude") {
      const fold = textFold(it);
      const all = !fold || v.whole;
      return (
        <div data-key={it.key} role="article" aria-label={it.thinking ? `${v.who}, thinking` : v.who} class={`pane-item pane-claude${it.thinking ? " pane-thinking" : ""} ${v.gap}`}>
          {it.thinking ? (
            <span class="pane-gutter pane-thought" title={thinkingTip(v.who)}>∴</span>
          ) : (
            <span class="pane-gutter" aria-hidden="true">
              <span class="pane-dot" />
            </span>
          )}
          <div class="pane-body">
            <Markdown text={all ? it.text ?? "" : fold!.shown} onCopy={act.copyCode} />
            {fold ? <FoldMore id={it.key} fold={fold} whole={all} onToggle={(e) => act.fold(it.key, all, e)} /> : null}
          </div>
        </div>
      );
    }
    if (it.kind === "made" && it.made)
      return <MadeLine key={foldKey(it)} item={it} gap={v.gap} open={v.open} host={v.host} post={act.post} onToggle={() => act.toggle(foldKey(it))} onGrew={(kept) => act.grew(kept, it.key)} />;
    if (it.kind === "tool" && askedShows(it, v.answering))
      return <AskedCard item={it} gap={v.gap} open={v.open} onToggle={() => act.toggleAsked(it.key)} copyCode={act.copyCode} />;
    if (it.kind === "tool")
      return (
        <ToolLine item={it} gap={v.gap} open={v.open} outWhole={v.outWhole} onOut={(e) => act.fold(`${it.key}/out`, v.outWhole, e)}
          asking={v.asking} going={v.going} onToggle={() => act.toggle(it.key)} split={v.split} onSplit={act.sideBySide} />
      );
    return (
      <div data-key={it.key} class={`pane-item pane-note${it.error ? " bad" : ""} ${v.gap}`}>
        <span>{it.text}</span>
      </div>
    );
  }
}

// What a message of yours shows: a command you ran without its !, else its pictures numbered as Claude's terminal does
function saidOf(it: PaneItem): string {
  return it.command?.shell ? (it.text ?? "").replace(/^!\s*/, "") : numberedPictures(it.text ?? "");
}

// A long text, folded (find.mjs foldOf: past about 40 lines its first 24 show): "Show More · 17 more
// lines" under it, "Show Less" once unfolded. Each item's fold is worked out once (its object is the
// same while its content is: sameItems.ts)
const textFolds = new WeakMap<object, Fold | null>();
const outFolds = new WeakMap<object, Fold | null>();
// (a message of yours, a reply of Claude's)
function textFold(it: PaneItem): Fold | null {
  if (!textFolds.has(it)) textFolds.set(it, it.kind === "you" ? foldOf(saidOf(it), "plain") : it.kind === "claude" ? foldOf(it.text ?? "", "markdown") : null);
  return textFolds.get(it) ?? null;
}
// (what a command of yours printed, a step's output)
function outFold(it: PaneItem): Fold | null {
  if (!outFolds.has(it)) {
    const out = it.kind === "you" ? it.command?.output ?? "" : it.output ?? "";
    outFolds.set(it, out ? foldOf(out, it.kind === "you" ? "ansi" : "plain") : null);
  }
  return outFolds.get(it) ?? null;
}
function FoldMore({ id, fold, whole, onToggle }: { id: string; fold: Fold; whole: boolean; onToggle: (e: MouseEvent) => void }) {
  return (
    <button type="button" class="pane-fold-more" data-fold={id} aria-expanded={whole} onClick={onToggle}
      title={`${whole ? "Fold it again" : "Show all of it"} (${keyText("fold", shell, MAC)}: unfold or fold every long one)`}>
      <Icon name={whole ? I.peekOpen : I.peekClosed} class={whole ? "up" : "down"} />
      {whole ? "Show Less" : `Show More · ${fold.more === 1 ? "1 more line" : `${fold.more} more lines`}`}
    </button>
  );
}

// A step's call on its collapsed line: its tool's name and its arguments ("Bash: npm test"), or its line as it is; what
// reorders or hides their text framed (util/escapes.tsx), the arguments set apart (CSS: isolated)
export function toolCallOf(name: string, line: string) {
  const args = name && line.startsWith(name + ": ") ? line.slice(name.length + 2) : "";
  return (
    <span class="pane-tool-call">
      <strong>{args ? name : withEscapes(line)}</strong>
      {args ? <span class="pane-tool-args">{withEscapes(args)}</span> : null}
    </span>
  );
}

// A tool call: ● Bash  npm test in green, red, or (still going) blinking,
// under it ⎿ what came of it, and an edit's change (its first lines; open,
// all of it); click for what it ran and got (CodeView.tsx)
// (long output folds as a long message does: outWhole, onOut)
function ToolLine({ item, open, outWhole, onOut, onToggle, asking, going, gap, split, onSplit }: {
  item: PaneItem; open: boolean; outWhole: boolean; onOut: (e: MouseEvent) => void; onToggle: () => void; asking: boolean; going: boolean; gap: string;
  split: boolean; onSplit: (s: boolean) => void;
}) {
  const name = item.name ?? "";
  const line = item.line ?? "";
  const args = name && line.startsWith(name + ": ") ? line.slice(name.length + 2) : "";
  const tone = item.status === "ok" ? "ok" : item.status === "error" ? "error" : asking ? "asking" : going ? "going" : "open";
  const summary = item.summary || (asking ? "Waiting for your answer" : "");
  const diff = item.diff ?? [];
  const detail = open && !!(item.input || item.output) && (!diff.length || item.status === "error");
  const fold = detail && item.output ? outFold(item) : null;
  const made = () => (
    <>
      <ToolDetail item={fold && !outWhole ? { ...item, output: fold.shown } : item} path={args} />
      {fold ? <FoldMore id={`${item.key}/out`} fold={fold} whole={outWhole} onToggle={onOut} /> : null}
    </>
  );
  return (
    <div data-key={item.key} class={`pane-item pane-tool ${tone} ${gap}`}>
      <button type="button" class="pane-tool-line" aria-expanded={open} title="Click for what it ran and what came back" onClick={onToggle}>
        <span class="pane-gutter" aria-hidden="true">
          <BlinkDot on={tone === "asking" || tone === "going"} />
        </span>
        <span class="pane-tool-body">
          {toolCallOf(name, line)}
          {summary ? <span class="pane-tool-summary">⎿&nbsp;&nbsp;{summary}</span> : null}
        </span>
      </button>
      {diff.length ? (
        <div class="pane-tool-diff">
          <Diff lines={diff} path={args} max={open ? 0 : 6} split={split} onSplit={open ? onSplit : undefined} />
        </div>
      ) : null}
      {detail ? made() : null}
    </div>
  );
}

// What Claude asked, as Claude's (a question, or its plan), once you answered
// it: the header and the question, its options folded (the ones you picked
// marked ✓); a plan's title, the plan folded. Your answer comes under it, as
// yours; a question you declined, or chose to chat about, says so here. Another
// agent's form starts with its own words (its title: items.ts formLead)
function AskedCard({ item, open, onToggle, gap, copyCode }: { item: PaneItem; open: boolean; onToggle: () => void; gap: string; copyCode: (code: string) => void }) {
  const a = item.asked!;
  const state = a.state === "declined" ? "Declined" : a.state === "chat" ? "Chat about this" : "";
  return (
    <div data-key={item.key} class={`pane-item pane-claude pane-asked ${gap}`}>
      <span class="pane-gutter" aria-hidden="true">
        <span class="pane-dot" />
      </span>
      <div class="pane-body">
        {a.questions && a.title ? <div class="pane-asked-text pane-asked-lead">{a.title}</div> : null}
        {a.questions ? a.questions.map((q, i) => (
          <div key={i} class="pane-asked-q">
            <div class="pane-asked-text">
              {q.header ? <span class="pane-asked-header">{q.header}</span> : null}
              {q.question}
              {q.description ? <span class="pane-asked-desc">{q.description}</span> : null}
            </div>
            {open ? (
              <ul class="pane-asked-options">
                {q.options.map((o) => {
                  const picked = q.picked.includes(o.label);
                  return (
                    <li key={o.label} class={picked ? "picked" : ""}>
                      <span class="pane-asked-mark" aria-label={picked ? "Your answer" : undefined}>{picked ? <Icon name={I.picked} /> : "•"}</span>
                      <span>
                        <span class="pane-asked-label">{o.label}</span>
                        {o.description ? <span class="pane-asked-desc">{o.description}</span> : null}
                      </span>
                    </li>
                  );
                })}
              </ul>
            ) : null}
          </div>
        )) : (
          <div class="pane-asked-text">
            <span class="pane-asked-header">Plan</span>
            {a.title || "A plan, ready to start"}
          </div>
        )}
        {(a.questions ? a.questions.some((q) => q.options.length) : !!a.plan) ? (
          <button type="button" class="pane-asked-toggle" aria-expanded={open} onClick={onToggle}>
            <Icon name={open ? I.peekOpen : I.peekClosed} class={open ? "up" : "down"} />
            {a.questions ? (open ? "Hide the Options" : "Show the Options") : open ? "Hide the Plan" : "Show the Plan"}
          </button>
        ) : null}
        {open && a.plan ? (
          <div class="pane-asked-plan">
            <Markdown text={a.plan} onCopy={copyCode} />
          </div>
        ) : null}
        {state ? <div class="pane-asked-state">⎿&nbsp;&nbsp;{state}</div> : null}
      </div>
    </div>
  );
}

// What a command you ran printed (pane.py commands.py), under it as Claude's terminal shows it:
// ⎿ and its output in the code font, with its colours (ansi.mjs: Plasma's CommandOutput.qml the same)
function CommandOutput({ of, output, error, more }: { of: string; output: string; error: boolean; more?: ComponentChildren }) {
  const light = useLightTheme(); // (followed: output on screen takes the other palette as the theme changes)
  const parts = useMemo(() => ansiRuns(output, light ? LIGHT : DARK), [output, light]);
  return (
    <div data-of={of} class={`pane-command-out${error ? " bad" : ""}`}>
      <span class="pane-gutter" aria-hidden="true">⎿</span>
      <div class="pane-command-body">
      <pre>{parts.map((r, i) => {
        const fg = r.inverse ? (r.bg || "var(--td-bg, var(--vscode-editor-background))") : r.fg;
        const bg = r.inverse ? (r.fg || "var(--td-fg)") : r.bg;
        const style = { color: fg || undefined, background: bg || undefined, fontWeight: r.bold ? 600 : undefined,
                        fontStyle: r.italic ? "italic" : undefined, textDecoration: r.underline ? "underline" : undefined,
                        opacity: r.dim ? 0.6 : undefined };
        return fg || bg || r.bold || r.italic || r.underline || r.dim ? <span key={i} style={style}>{r.text}</span> : r.text;
      })}</pre>
      {more}
      </div>
    </div>
  );
}
