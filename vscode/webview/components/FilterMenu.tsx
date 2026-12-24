import { useRef, useState } from "preact/hooks";
import { agentChoices, CHAT_STATES, type ChatFilter, type FilterChoices, filterNow, filterOn, filterText, machineChoices, STATE_NAMES } from "../../../core/src/shared/machine";
import { colorHex, colorName, SHOWN_COLORS } from "../../../core/src/shared/chatColors";
import type { ViewState } from "../../../core/src/shared/types";
import { CODICONS } from "../util/dialogs";
import { Icon } from "../util/icons";
import { useStore } from "../util/store";
import { clearFilter, filterOf, showNeeding, type Tab, toggleFilter, uiState } from "../util/ui";
import { ContextMenu, type MenuEntry, type MenuHeading } from "./ContextMenu";

// The filter: one button in the header, one menu, for every agent, machine, state and colour (core's machine.ts says
// what it keeps). Kept in the page's state, and as you change tabs. The parts each tab has:
const PARTS: Record<Tab, readonly (keyof ChatFilter)[]> = {
  chats: ["agents", "machines", "states", "colors"], projects: ["agents", "machines", "colors"], perms: ["agents", "machines"], week: ["agents", "machines"],
};

export function filterChoices(state: ViewState): FilterChoices {
  const groups = [...(state.status?.groups ?? []), ...state.hosts.flatMap((h) => (h.result?.groups ?? []).map((g) => ({ ...g, host: h.name })))];
  const agents = agentChoices(groups);
  return { agents: agents.length > 1 ? agents : [], machines: machineChoices(state.hosts) };
}

// The filter that counts on a tab now, and what there is to pick from
export function useFilter(state: ViewState | null, tab: Tab): { filter: ChatFilter; choices: FilterChoices; parts: readonly (keyof ChatFilter)[] } {
  const ui = useStore(uiState);
  const choices = state ? filterChoices(state) : { agents: [], machines: [] };
  const parts = PARTS[tab];
  return { filter: filterNow(filterOf(ui), choices, parts), choices, parts };
}

const FILTER = "Filter";
const CLEAR_FILTERS = "Clear Filters";

// VS Code's filter codicon, its filter-filled and pressed while a filter is on (as VS Code shows its toggled filters);
// its menu VS Code's context menu under the button, its end at the button's: each part under its name, its rows check
// items that stay open to tick more than one, a line between parts, then VS Code's Clear Filters, greyed with none
// ticked. A colour's row has its dot before it; Gray, which no chat can be given any more (Black and White show so), only
// while a chat has it or it's ticked
export function FilterButton({ state, tab }: { state: ViewState; tab: Tab }) {
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const { filter, choices, parts } = useFilter(state, tab);
  const on = filterOn(filter);
  const part = (name: string, of: keyof ChatFilter, rows: { id: string; label: string; dot?: MenuEntry["dot"] }[]): (MenuEntry | MenuHeading)[] =>
    parts.includes(of) && rows.length
      ? [{ heading: name }, ...rows.map((r) => ({ ...r, id: `${of}|${r.id}`, keepOpen: true, checked: (filter[of] as readonly string[]).includes(r.id), run: () => toggleFilter(of, r.id) }))]
      : [];
  const gray = filter.colors.includes("gray") || !!state.status?.marks?.some((m) => m.color === "black" || m.color === "white");
  const colors = SHOWN_COLORS.filter((c) => c !== "gray" || gray);
  const groups = [
    part("Agent", "agents", choices.agents),
    part("Machine", "machines", choices.machines),
    part("State", "states", CHAT_STATES.map((id) => ({ id, label: STATE_NAMES[id] }))),
    part("Color", "colors", colors.map((c) => ({ id: c, label: colorName(c), dot: { id: c, color: colorHex(c) } }))),
  ].filter((g) => g.length);
  if (!groups.length) return null;
  return (
    <>
      <button ref={button} type="button" class="icon-btn" title={on ? `${FILTER}\n${filterText(filter, choices)}` : FILTER} aria-label={FILTER} aria-haspopup="menu"
        aria-expanded={open} aria-pressed={on} onClick={() => setOpen(!open)}>
        <Icon name={CODICONS[on ? "filter-filled" : "filter"]} />
      </button>
      {open && button.current ? (
        <ContextMenu label={FILTER} at={{ under: button.current }} onClose={() => setOpen(false)}
          groups={[...groups, [{ id: "clear", label: CLEAR_FILTERS, disabled: !on, run: clearFilter }]]} />
      ) : null}
    </>
  );
}

// What's filtered, at the top of the tab, with Clear Filters; hidden: how many chats need you that it leaves out
export function FilterBar({ filter, choices, hidden = 0 }: { filter: ChatFilter; choices: FilterChoices; hidden?: number }) {
  if (!filterOn(filter)) return null;
  return (
    <>
      <div class="filter-bar" role="status">
        <span class="filter-what">{filterText(filter, choices)}</span>
        <button type="button" class="link" onClick={clearFilter}>{CLEAR_FILTERS}</button>
      </div>
      {hidden ? (
        <div class="filter-hidden small">
          {hidden === 1 ? "1 other chat needs you" : `${hidden} other chats need you`} ·{" "}
          <button type="button" class="link" title={"Show\nFilters by Needs Input instead, on every machine and with every agent."} onClick={showNeeding}>Show</button>
        </div>
      ) : null}
    </>
  );
}
