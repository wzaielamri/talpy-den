// A click on a chat's row or line, or on a plan's, a memory's or an instructions file's, does what a click on its name
// does (SessionRow, RecentLine, PlanLine, MemoryLine, InstructionsLine): as in VS Code's lists, whose rows open wherever
// they're clicked. Its name stays the button the keyboard and a screen reader use. Not the row's click:
// - one on what has a click of its own (its buttons, its tags that do something), or right beside its buttons;
// - one in its panels (its peek, its question, its subagents, its workflows): their words are yours to select;
// - one that closed what was open over the page (a menu, Find a Chat, a Delete…'s question): closing it is all it does;
// - the end of words selected in it, and a double-click's second (its first opened it). A drag's end is none either
//   (area/drag.ts).

import type { JSX } from "preact";

const NOT_THE_ROW = "button, a, input, textarea, select, label, [contenteditable], [role=button], .row-actions, .peek, .ask-box, .agents, .row-workflows, .delete-ask";
const OVER_THE_PAGE = ".monaco-menu, .quick-input, .new-chat[role=dialog], [data-ask-for]";

// (what's open over the page as a press begins: read before what's open hears of the press and goes)
let closing = false;
if (typeof window !== "undefined") window.addEventListener("pointerdown", () => void (closing = document.querySelector(OVER_THE_PAGE) !== null), true);

// open: what its name's click does; null: a row that opens nothing (a card's, a line that can't open here)
export function rowClick(open: (() => void) | null): Pick<JSX.HTMLAttributes<HTMLElement>, "onClick"> & { "data-opens"?: "" } {
  if (!open) return {};
  return {
    "data-opens": "",
    onClick: (e) => {
      const at = e.target;
      if (closing || e.detail > 1 || !(at instanceof Element)) return;
      const own = at.closest(NOT_THE_ROW);
      if (own && e.currentTarget.contains(own)) return;
      const selection = getSelection();
      if (selection && !selection.isCollapsed && selection.containsNode(at, true)) return;
      open();
    },
  };
}
