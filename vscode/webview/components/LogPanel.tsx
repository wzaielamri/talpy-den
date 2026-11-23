// The app's log panel: VS Code's Show Log (its Output view on the Talpy Den channel), for the app, which has no Output
// view. Shown in the dashboard's place (main.tsx, as the settings page), a Back link bringing the dashboard back. The
// host sends every line the app's log keeps (appLog), then each new one (more); the panel keeps the last LOG_MAX, as the
// app's log does. Each line as VS Code's log channel writes it ("<date> <time>.<ms> [<level>] <text>"), in the
// editor's font, its date and time and its level in the colours VS Code's log grammar and theme give them; at the end
// it stays at the end as lines come, as VS Code's Output view scrolls with them. In VS Code its page never shows it.

import { useLayoutEffect, useRef } from "preact/hooks";
import { createStore, useStore } from "../util/store";

export const LOG_MAX = 2000;

export const logTold = createStore<string[]>([]);
export const logShown = createStore(false);

// What the host said: every line, or the lines after those it said
export function gotLog(m: { lines: string[]; more?: boolean }): void {
  const lines = m.more ? [...logTold.get(), ...m.lines] : [...m.lines];
  logTold.set(lines.length > LOG_MAX ? lines.slice(lines.length - LOG_MAX) : lines);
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
    if (shown && atEnd.current) window.scrollTo(0, document.documentElement.scrollHeight);
  }, [lines, shown]);
  useLayoutEffect(() => {
    const onScroll = () => {
      atEnd.current = window.scrollY + window.innerHeight >= document.documentElement.scrollHeight - 4;
    };
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);
  return (
    <div class="log-panel">
      <div class="settings-header log-header">
        <button type="button" class="settings-back" onClick={onBack}>Back</button>
        <span class="log-title">Output</span>
        <span class="log-channel">Talpy Den</span>
      </div>
      <div class="log-lines" role="log" aria-label="Talpy Den">
        {lines.map((line, i) => <Line key={i} text={line} />)}
      </div>
    </div>
  );
}
