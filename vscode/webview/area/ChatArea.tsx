// The chat area, in the app's dashboard window (main.tsx makes it the first time the view isn't the dashboard alone;
// VS Code's page never does): beside the dashboard ("both") or alone ("area"). Task 19b draws it empty, with its line,
// the dashboard's sash, and alone the Switch button; Tasks 19c–21 put the tiles in it.
// - Alone, the dashboard's toolbar is hidden with it: the area has Switch Dashboard and Chat Area itself, in its top
//   right corner, with VS Code's layout-sidebar-left-off (its layout controls' icon for a hidden side bar: codicon.ttf
//   U+EC02), its title and key as the toolbar's (the app's commands as told); it goes on to the next view, the
//   dashboard alone, as Ctrl+B does.
// - The dashboard's sash: VS Code 1.147's side bar sash (vs/base/browser/ui/sash, as workbench.desktop.main.js and .css
//   have it), 4 px across the dashboard's edge, dragging its width (AreaState.dashWidth: drawn as it moves, one layout
//   a frame; told to the app once, as the drag ends). Hovered, it shows sash.hoverBorder after VS Code's hover delay;
//   pressed, at once, till it's let go. A double-click gives the dashboard its first width back, as VS Code's grid
//   gives a view its preferred size on its sash's double-click (onDidSashReset). The dashboard is never narrower than
//   VS Code's side bar can be (DASH_MIN), nor the area than a tile (TILE_MIN.width); at either end the cursor says which
//   way it can go, as VS Code's sash's minimum and maximum.
// - Nothing in it runs while nothing changes: the sash's timer only while the pointer is on it, its frame only while
//   it's dragged.

import { useEffect, useRef, useState } from "preact/hooks";
import { DASH_MIN, EMPTY_AREA, TILE_MIN } from "../../../core/src/shared/area";
import { commandsTold } from "../util/appCommands";
import { appKeyOf, titleAndKey } from "../util/commandMenu";
import { CODICONS } from "../util/dialogs";
import { Icon } from "../util/icons";
import { useStore } from "../util/store";
import { areaLayout, changeArea } from "./areaStore";
import { dashWidthIn } from "./layout";

const SWITCH = "talpyDen.app.switchView";

// What an empty area says (the spec's "drag a chat into the area"; Add to the chat area is Task 19c's menu item)
export const EMPTY_LINE = "Drag a chat here, or choose Add to the chat area in its ⋯ menu.";

// VS Code 1.147's sash: workbench.sash.size's default (4, 20 on a touch device: VS Code's own setting's default, in
// its configuration registry), its hover size (the sash contribution's clamp of it to 1–8: 4, the whole sash), and
// workbench.sash.hoverDelay's default (300 ms). styles.css's .sash has the same 4 px
export const SASH_SIZE = 4;
export const SASH_HOVER_DELAY = 300;

// A vertical sash at the right edge of what it sizes (from: its width as the drag starts; to(width): where a drag puts
// it, kept inside its bounds; done(width): the drag ended there; reset: a double-click). Its classes as VS Code's
// .monaco-sash: hover, active, minimum, maximum
export function Sash({ class: cls, width, min, max, move, done, reset }: {
  class: string; width: number; min: number; max: number;
  move(width: number): void; done(width: number): void; reset(): void;
}) {
  const el = useRef<HTMLDivElement>(null);
  const hover = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const drag = useRef<{ from: number; x: number; now: number; frame: number; cursor: HTMLStyleElement } | null>(null);
  const edges = (now: number) => ({ minimum: now <= min, maximum: now >= max });
  const mark = (now: number) => {
    const { minimum, maximum } = edges(now);
    el.current?.classList.toggle("minimum", minimum);
    el.current?.classList.toggle("maximum", maximum);
  };
  useEffect(() => () => {
    clearTimeout(hover.current);
    const d = drag.current;
    if (d) {
      cancelAnimationFrame(d.frame);
      d.cursor.remove();
    }
  }, []);
  const { minimum, maximum } = edges(width);
  const classes = [cls, "sash", "vertical", minimum ? "minimum" : "", maximum ? "maximum" : ""].filter(Boolean).join(" ");
  // (the cursor while it's dragged, over everything, as VS Code sets it: the way it can go)
  const cursorOf = (now: number) => (now <= min ? "e-resize" : now >= max ? "w-resize" : "ew-resize");
  return (
    <div ref={el} class={classes} role="separator" aria-orientation="vertical"
      onPointerEnter={() => {
        if (el.current?.classList.contains("active")) return el.current.classList.add("hover");
        clearTimeout(hover.current);
        hover.current = setTimeout(() => el.current?.classList.add("hover"), SASH_HOVER_DELAY);
      }}
      onPointerLeave={() => {
        clearTimeout(hover.current);
        hover.current = undefined;
        el.current?.classList.remove("hover");
      }}
      onPointerDown={(e) => {
        if (e.button !== 0 || !el.current) return;
        e.preventDefault(); // (no text selected as it's dragged)
        el.current.setPointerCapture(e.pointerId);
        el.current.classList.add("active");
        const cursor = document.createElement("style");
        cursor.textContent = `* { cursor: ${cursorOf(width)} !important; }`;
        document.head.appendChild(cursor);
        drag.current = { from: width, x: e.clientX, now: width, frame: 0, cursor };
      }}
      onPointerMove={(e) => {
        const d = drag.current;
        if (!d) return;
        const now = Math.round(Math.max(min, Math.min(max, d.from + e.clientX - d.x)));
        if (now === d.now) return;
        d.now = now;
        d.cursor.textContent = `* { cursor: ${cursorOf(now)} !important; }`;
        if (d.frame) return;
        d.frame = requestAnimationFrame(() => {
          d.frame = 0;
          if (drag.current !== d) return;
          mark(d.now);
          move(d.now);
        });
      }}
      onPointerUp={(e) => {
        const d = drag.current;
        if (!d) return;
        drag.current = null;
        cancelAnimationFrame(d.frame);
        d.cursor.remove();
        el.current?.releasePointerCapture(e.pointerId);
        el.current?.classList.remove("active");
        mark(d.now);
        move(d.now);
        if (d.now !== d.from) done(d.now);
      }}
      onLostPointerCapture={() => {
        const d = drag.current;
        if (!d) return;
        // (the capture went without a pointerup: the drag ends where it is)
        drag.current = null;
        cancelAnimationFrame(d.frame);
        d.cursor.remove();
        el.current?.classList.remove("active");
        if (d.now !== d.from) done(d.now);
      }}
      onDblClick={reset} />
  );
}

// The window's width, as it changes
function useWindowWidth(): number {
  const [width, setWidth] = useState(innerWidth);
  useEffect(() => {
    const resized = () => setWidth(innerWidth);
    window.addEventListener("resize", resized);
    return () => window.removeEventListener("resize", resized);
  }, []);
  return width;
}

// The area alone's Switch Dashboard and Chat Area (once the app has told its commands, as the toolbar's)
function SwitchButton({ onSwitch }: { onSwitch(): void }) {
  const told = useStore(commandsTold);
  const command = told?.toolbar.find((c) => c.id === SWITCH);
  if (!command) return null;
  const title = titleAndKey(command.title, appKeyOf(SWITCH, false));
  return (
    <div class="area-actions">
      <button type="button" class="icon-btn area-switch" title={title} aria-label={title} onClick={onSwitch}>
        <Icon name={CODICONS["layout-sidebar-left-off"]} />
      </button>
    </div>
  );
}

// The area: the dashboard's sash beside it ("both"), alone the Switch button, and while it has no tile, its line.
// onDashWidth: the dashboard's width as the sash is dragged (main.tsx draws it; the area keeps it once the drag ends);
// onSwitch: the next view (main.tsx's, as Ctrl+B)
export function ChatArea({ onDashWidth, onSwitch }: { onDashWidth(width: number): void; onSwitch(): void }) {
  const area = useStore(areaLayout);
  const windowWidth = useWindowWidth();
  const width = dashWidthIn(area, windowWidth);
  return (
    <>
      {area.view === "area" ? <SwitchButton onSwitch={onSwitch} /> : null}
      {area.view === "both" ? (
        <Sash class="area-sash" width={width} min={DASH_MIN} max={Math.max(DASH_MIN, windowWidth - TILE_MIN.width)}
          move={onDashWidth}
          done={(w) => changeArea({ ...areaLayout.get(), dashWidth: w })}
          reset={() => {
            if (areaLayout.get().dashWidth !== EMPTY_AREA.dashWidth) changeArea({ ...areaLayout.get(), dashWidth: EMPTY_AREA.dashWidth });
          }} />
      ) : null}
      <div class="area-body">
        {area.root === null ? (
          <div class="area-empty">
            <p class="area-empty-line">{EMPTY_LINE}</p>
          </div>
        ) : null}
      </div>
    </>
  );
}
