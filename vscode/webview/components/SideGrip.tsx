// The side panel's edge beside the chat (the side questions', an agent's chat in their place: SidePanel.tsx,
// AgentPanel.tsx), as VS Code's sashes: a drag makes the panel wider or narrower, a double-click gives it its usual width
// back; with the keyboard (Tab to it), ← wider, → narrower (Shift: by more), Home its usual width. Plasma's SidePanel.qml
// has the same edge. The width is the view's --side-w (styles.css .chat-view: the panels' width and the chat's room),
// set straight on the view while you drag, a frame at most once (no draw of the view, only its layout), kept once you
// let go (onKeep: px, 0 the usual width; ChatView keeps it for every Talpy Chat), from SIDE_MIN_WIDTH to what leaves
// the chat SIDE_CHAT_ROOM (sides.mjs sideWidth)
import type { RefObject } from "preact";
import { useRef, useState } from "preact/hooks";
import { SIDE_CHAT_ROOM, SIDE_MIN_WIDTH, SIDE_RESIZE, SIDE_RESIZE_TIP } from "../../../core/src/shared/pane";

const STEP = 16;        // (a key's step, px; Shift: STEP_BIG)
const STEP_BIG = 64;

// The view's --side-w for a width you gave it (px), or none (0: its usual one, styles.css's): held between the least
// and what leaves the chat its room as the view changes size, with no draw of its own
export function sideWidthCss(width: number): string | undefined {
  return width > 0 ? `clamp(${SIDE_MIN_WIDTH}px, ${Math.round(width)}px, calc(100cqw - ${SIDE_CHAT_ROOM}px))` : undefined;
}

export function SideGrip({ view, onKeep }: { view: RefObject<HTMLElement>; onKeep: (width: number) => void }) {
  const drag = useRef<{ pointer: number; x: number; from: number; width: number; frame: number } | null>(null);
  const [dragging, setDragging] = useState(false);
  // (the panel's width now, as drawn; the most it can have in the view as it is)
  const panelWidth = () => view.current?.querySelector<HTMLElement>(":scope > .pane-side.beside")?.getBoundingClientRect().width ?? 0;
  const most = () => Math.max(SIDE_MIN_WIDTH, (view.current?.getBoundingClientRect().width ?? 0) - SIDE_CHAT_ROOM);
  const within = (w: number) => Math.round(Math.max(SIDE_MIN_WIDTH, Math.min(w, most())));
  const show = (w: number) => view.current?.style.setProperty("--side-w", `${w}px`);
  const end = (keep: boolean) => {
    const d = drag.current;
    if (!d) return;
    drag.current = null;
    cancelAnimationFrame(d.frame);
    document.documentElement.classList.remove("td-side-resizing");
    setDragging(false);
    if (keep && d.width !== d.from) {
      show(d.width);
      onKeep(d.width);
    } else if (d.width !== d.from) {
      show(d.from);   // (let go of without a pointerup: as it was)
    }
  };
  const step = (w: number) => {
    const next = within(w);
    show(next);
    onKeep(next);
  };
  return (
    <div
      class={"pane-side-grip" + (dragging ? " dragging" : "")}
      role="separator"
      aria-orientation="vertical"
      aria-label={SIDE_RESIZE}
      title={SIDE_RESIZE_TIP}
      tabIndex={0}
      onPointerDown={(e) => {
        if (e.button !== 0) return;
        e.preventDefault();
        const from = Math.round(panelWidth());
        if (!from) return;
        (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
        drag.current = { pointer: e.pointerId, x: e.clientX, from, width: from, frame: 0 };
        document.documentElement.classList.add("td-side-resizing");
        setDragging(true);
      }}
      onPointerMove={(e) => {
        const d = drag.current;
        if (!d || e.pointerId !== d.pointer) return;
        const w = within(d.from + d.x - e.clientX);
        if (w === d.width) return;
        d.width = w;
        if (!d.frame) d.frame = requestAnimationFrame(() => {
          d.frame = 0;
          if (drag.current === d) show(d.width);
        });
      }}
      onPointerUp={(e) => { if (drag.current?.pointer === e.pointerId) end(true); }}
      onPointerCancel={() => end(false)}
      onLostPointerCapture={() => end(true)}
      onDblClick={() => {
        view.current?.style.removeProperty("--side-w");
        onKeep(0);
      }}
      onKeyDown={(e) => {
        const by = e.shiftKey ? STEP_BIG : STEP;
        if (e.key === "ArrowLeft") step(panelWidth() + by);
        else if (e.key === "ArrowRight") step(panelWidth() - by);
        else if (e.key === "Home") {
          view.current?.style.removeProperty("--side-w");
          onKeep(0);
        } else return;
        e.preventDefault();
        e.stopPropagation();
      }}
    />
  );
}
