import { useLayoutEffect, useRef, useState } from "preact/hooks";
import { usageFolded, usageLines, type UsageLine } from "../../../core/src/shared/machine";
import { duration, fetchingUsage, forecastTitle, forecastWarning, planUsageText, usageLevel } from "../../../core/src/shared/model";
import type { Group } from "../../../core/src/shared/types";
import { post } from "../env";
import { I, Icon } from "../util/icons";
import { useStore } from "../util/store";
import { toggleUsage, uiState } from "../util/ui";
import { useView } from "./context";
import { UsageBar } from "./UsageBar";

// The plan usage, on top of the Chats tab: a line for each account or agent that has limits, once, whatever machines
// it's used on (core's usageLines), each limit with its bar, its percent and the time to its reset, and a line under it
// when it runs out before that; folded (kept so), one row with each one's fullest limit. The rest is in the tooltips.
// groups: every machine's
export function UsagePart({ groups }: { groups: readonly Group[] }) {
  const view = useView();
  const folded = useStore(uiState).usageFolded;
  const lines = usageLines(groups);
  if (!lines.length) return null;
  const now = view.now;
  const said = lines.flatMap(({ name, group: g }) => (g.limits?.windows.length ? [{ name, at: g.limits.updatedAt, text: ageText(g, now) }] : []));
  const oldest = said.length ? Math.min(...said.map((s) => s.at)) : 0;
  const fetching = lines.some(({ group: g }) => fetchingUsage(g.limits, now, g.usageFetchAt));
  const age = fetching ? "fetching…" : !oldest ? "" : now - oldest < 60000 ? "updated just now" : `as of ${duration(now - oldest)} ago`;
  return (
    <section class={"usage-part" + (folded ? " folded" : "")} aria-label="Usage">
      <div class="usage-head">
        <button type="button" class="usage-toggle" aria-expanded={!folded} title={folded ? "Usage\nEach plan's limits, and when they reset." : "Usage\nFold it to one row."} onClick={toggleUsage}>
          <Icon name={I.folded} class={folded ? "" : "open"} />
          Usage
        </button>
        {folded ? <UsageRow lines={lines} /> : age ? (
          <span class="usage-age small muted" title={said.map((s) => `${s.name}: ${s.text}`).join("\n")}>{age}</span>
        ) : null}
      </div>
      {folded ? null : (
        <div class="usage">
          {lines.map((l) => <AccountUsage key={l.key} line={l} now={now} />)}
        </div>
      )}
    </section>
  );
}

function ageText(g: Group, now: number): string {
  // (limitsFrom: the newer numbers of the account's copy there, shareUsage; "" on a host's: this computer's, hidden)
  return g.limits ? planUsageText(g.limits, g.limitsFrom === "" && g.host ? "this computer" : g.limitsFrom ?? "", now, g.usageFetchAt) : "";
}

function AccountUsage({ line, now }: { line: UsageLine; now: number }) {
  const g = line.group;
  const windows = g.limits?.windows ?? [];
  return (
    <>
      <span class="usage-name" title={[line.name + (g.plan ? ` · ${g.plan}` : ""), g.limitsLogin ? `GitHub account ${g.limitsLogin}` : "", ageText(g, now)].filter(Boolean).join("\n")}>{line.name}</span>
      {windows.length ? (
        <span class="usage-limits">
          {windows.map((w) => <UsageBar key={w.key} window={w} now={now} />)}
        </span>
      ) : (
        <span class="no-usage small muted">
          <span title="Plan limits come from Claude Code's status line. They update whenever a chat of this account gets a reply.">
            {fetchingUsage(null, now, g.usageFetchAt) ? "Fetching the plan usage…" : "No plan usage yet: shows after its next reply"}
          </span>
          {!g.host ? (
            <>
              {" "}
              <button type="button" class="link" title="Adds the snippet that reports plan usage to Claude Code's status line" onClick={() => post({ type: "setupUsageBars" })}>Set Up…</button>
            </>
          ) : null}
        </span>
      )}
      {windows.map((w) => ({ w, text: forecastWarning(w, now) })).filter((x) => x.text).map(({ w, text }) => (
        <span key={`warn-${w.key}`} class="usage-warning" title={forecastTitle(w, now)}>{text}</span>
      ))}
    </>
  );
}

// Folded: "Work 63% · Personal 12% · GitHub Copilot 35%", each percent coloured as its bar would be; where they don't all
// fit, the fullest first and how many more there are (each measured where it isn't shown, before it's drawn)
export function UsageRow({ lines }: { lines: readonly UsageLine[] }) {
  const box = useRef<HTMLSpanElement>(null);
  const [fits, setFits] = useState(lines.length);
  const known = lines.filter((l) => l.pct !== null);
  const key = known.map((l) => `${l.short} ${Math.round(l.pct ?? 0)}`).join("|");
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return undefined;
    const measure = () => {
      const room = el.clientWidth;
      const [more, ...items] = [...el.querySelectorAll<HTMLElement>(".usage-row-sizes > span")].map((s) => s.getBoundingClientRect().width);
      if (items.reduce((a, b) => a + b, 0) <= room + 0.5) return setFits(items.length);
      const fullest = known.map((l, i) => ({ pct: l.pct ?? 0, w: items[i] })).sort((a, b) => b.pct - a.pct);
      let used = more, n = 0;
      while (n < fullest.length && used + fullest[n].w <= room + 0.5) used += fullest[n++].w;
      setFits(Math.max(1, n));
    };
    measure();
    const sized = new ResizeObserver(measure);
    sized.observe(el);
    return () => sized.disconnect();
  }, [key]);
  const { shown, more } = usageFolded(lines, fits);
  const item = (l: UsageLine, i: number) => <span key={l.key}>{i ? " · " : ""}{l.short} <span class={`usage-mini lvl-${usageLevel(l.pct ?? 0)}`}>{Math.round(l.pct ?? 0)}%</span></span>;
  return (
    <span ref={box} class="usage-row" title={known.map((l) => `${l.name}: ${Math.round(l.pct ?? 0)}%`).join("\n")}>
      <span class="usage-row-shown">{known.length ? shown.map(item) : <span class="muted">No plan usage yet</span>}{more ? <span class="muted"> and {more} more</span> : null}</span>
      <span class="usage-row-sizes" aria-hidden="true"><span> and 99 more</span>{known.map((l) => item(l, 1))}</span>
    </span>
  );
}
