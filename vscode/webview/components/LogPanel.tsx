// The app's log panel: VS Code's Show Log (its Output view on the Talpy Den channel), for the app, which has no Output
// view. Shown in the dashboard's place (main.tsx, as the settings page), a Back link bringing the dashboard back (and
// telling the host: appHide log, so no more lines come till Show Log sends them all again). The host sends every line
// the app's log keeps (appLog), then each new one (more); the panel keeps the last LOG_MAX, as the app's log does, each
// line its own row as lines come and the oldest go (util/appLog.ts). Each line as VS Code's log channel writes it ("<date> <time>.<ms> [<level>] <text>"), in the
// editor's font, its date and time and its level in the colours VS Code's log grammar and theme give them; at the end
// it stays at the end as lines come, as VS Code's Output view scrolls with them. In VS Code its page never shows it.

import { useLayoutEffect, useRef } from "preact/hooks";
import { type LogLine, takeLog } from "../util/appLog";
import { onPageScroll, pageScrollHeight, pageScrollTo, pageScrollTop, pageViewHeight } from "../util/pageScroll";
import { createStore, useStore } from "../util/store";

export const logTold = createStore<LogLine[]>([]);
export const logShown = createStore(false);

// What the host said: every line, or the lines after those it said
export function gotLog(m: { lines: string[]; more?: boolean }): void {
  logTold.set(takeLog(logTold.get(), m));
}

// The panel put away: its lines go (Show Log sends them all again)
export function dropLog(): void {
  logTold.set([]);
}

// A line's parts: its date and time, its level, the rest (a line that isn't one of the log's: all of it the rest)
const LINE = /^(\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}\.\d{3}) (\[(info|trace|debug|warning|error)\])( .*)?$/s;

function Line({ text }: { text: string }) {
  const m = LINE.exec(text);
  if (!m) return <div class="log-line">{text}</div>;
  return (
    <div class="log-line">
      <span class="log-date">{m[1]}</span> <span class={`log-level log-${m[3]}`}>{m[2]}</span>{m[4] ?? ""}
    </div>
  );
}

export function LogPanel({ onBack }: { onBack: () => void }) {
  const lines = useStore(logTold);
  const shown = useStore(logShown);
  const atEnd = useRef(true);
  // (at the end before these lines came, or just shown: at the end again)
  useLayoutEffect(() => {
    if (shown && atEnd.current) pageScrollTo(pageScrollHeight());
  }, [lines, shown]);
  useLayoutEffect(() => {
    // (the page's scroll: the document's, or beside the chat area its body's)
    return onPageScroll(() => {
      atEnd.current = pageScrollTop() + pageViewHeight() >= pageScrollHeight() - 4;
    });
  }, []);
  return (
    <div class="log-panel">
      <div class="settings-header log-header">
        <button type="button" class="settings-back" onClick={onBack}>Back</button>
        <span class="log-title">Output</span>
        <span class="log-channel">Talpy Den</span>
      </div>
      <div class="log-lines" role="log" aria-label="Talpy Den">
        {lines.map((line) => <Line key={line.n} text={line.text} />)}
      </div>
    </div>
  );
}
