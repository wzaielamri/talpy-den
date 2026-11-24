// The app's log as its log panel (components/LogPanel.tsx) keeps it, pure (tested under node): each line with a number
// of its own, so a row stays the same row as lines come and the oldest go; the last LOG_MAX (the app's log's own).

export const LOG_MAX = 2000;

export interface LogLine { n: number; text: string }

// What the host said (every line; more: those after), taken into what's kept
export function takeLog(kept: readonly LogLine[], m: { lines: string[]; more?: boolean }, max = LOG_MAX): LogLine[] {
  let n = kept.length ? kept[kept.length - 1].n + 1 : 0;
  const added = m.lines.map((text) => ({ n: n++, text }));
  const all = m.more ? [...kept, ...added] : added;
  return all.length > max ? all.slice(all.length - max) : all;
}
