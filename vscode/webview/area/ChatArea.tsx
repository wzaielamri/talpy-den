// The chat area, in the app's dashboard window (main.tsx makes it the first time the view isn't the dashboard alone;
// VS Code's page never does): beside the dashboard ("both") or alone ("area"). Task 19b draws it empty, with its line,
// the dashboard's sash, and alone the Switch button; Task 19c its tiles; Tasks 20–21 the rest.
// - Its tiles (Task 19c), each where rects() places it (one maximized: it alone), a Talpy Chat view on its channel
//   (area/tiles.ts) under a first frame: the chat's name, its ⋯ (the chat menu where: "tile") and Close (Ctrl+W), VS Code's
//   editor tab's close ("Close", editor.contribution, with its key). A tile isn't shown (hidden: it draws nothing) when
//   it's under another maximized; the area itself isn't in the dashboard alone. The tiles are drawn in the order they
//   came, whatever their places: a layout that changes moves none of their views (a moved element loses its scroll).
// - Alone, the dashboard's toolbar is hidden with it: the area has Switch Dashboard and Chat Area itself, in its top
//   right corner, with VS Code's layout-sidebar-left-off (its layout controls' icon for a hidden side bar: codicon.ttf
//   U+EC02), its title and key as the toolbar's (the app's commands as told); it goes on to the next view, the
//   dashboard alone, as Ctrl+B does.
// - The dashboard's sash: VS Code 1.147's side bar sash (vs/base/browser/ui/sash, as workbench.desktop.main.js and .css
//   have it), 4 px across the dashboard's edge, dragging its width (AreaState.dashWidth: drawn as it moves, one layout
//   a frame; told to the app once, as the drag ends). Hovered, it shows sash.hoverBorder after VS Code's hover delay;
//   pressed, at once, till it's let go. A double-click gives the dashboard its first width back, as VS Code's grid
//   gives a view its preferred size on its sash's double-click (onDidSashReset). The dashboard is never narrower than
//   VS Code's side bar can be (DASH_MIN), nor the area than its tiles at their least (areaMinWidth: VS Code's side bar's
//   sash stops at its editor part's minimum, its grid's); at either end the cursor says which
//   way it can go, as VS Code's sash's minimum and maximum.
// - Task 20's tree of splits: a sash between each two neighbours (sashes(): VS Code's, upright between a row's tiles,
//   across between a column's), dragged as VS Code's splitview drags one (sashDragged: one layout a frame, drawn and
//   not told; told once, as the drag ends), a double-click sharing its split evenly, as VS Code's grid resets a split
//   of editor groups (they have no preferred size: distributeViewSizes on that branch). A tile's frame drags it
//   (area/drag.ts), its double-click expands it or shares the whole area evenly again (VS Code's double-click on a tab), its
//   Maximize Tile and Open in its own window (VS Code's Maximize Group, with Tile; the chat's own Talpy Chat window).
//   While something's dragged over the area, VS Code's drop overlay shows where it'd go (drag.ts dropShown). A tile
//   smaller than a tile can be (a window made small: every tile shrinks in proportion, none hidden) scrolls.
// - Nothing in it runs while nothing changes: the sash's timer only while the pointer is on it, its frame only while
//   it's dragged.

import type { JSX } from "preact";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { type AreaSize, type AreaState, type AreaTile, DASH_MIN, EMPTY_AREA, type Rect, rects, resizeSplit, SASH_SIZE as CORE_SASH_SIZE, type Sash as SashAt, sashDraggedOn, sashes, sashRange, tilesOf } from "../../../core/src/shared/area";
import { ChatView } from "../chat/ChatView";
import { ChatMenuButton } from "../components/ChatMenu";
import { commandsTold } from "../util/appCommands";
import { appKeyOf, titleAndKey } from "../util/commandMenu";
import { CODICONS } from "../util/dialogs";
import { Icon } from "../util/icons";
import { useStore } from "../util/store";
import { areaLayout, changeArea, drawArea } from "./areaStore";
import { dropShown, tileDragStart } from "./drag";
import { dashMax, dashWidthIn } from "./layout";
import { areaDrawn, areaNotice, areaSizeIs, closeTileByYou, focusTile, GONE_LINE, goneTiles, type OpenTile, openOwnWindow, openTiles, tileChannel, tileChat, toggleExpand, toggleMaximize } from "./tiles";

const SWITCH = "talpyDen.app.switchView";

// What an empty area says (the spec's "drag a chat into the area"; Add to the chat area is Task 19c's menu item)
export const EMPTY_LINE = "Drag a chat here, or choose Add to the chat area in its ⋯ menu.";

// VS Code 1.147's sash: workbench.sash.size's default (4, 20 on a touch device: VS Code's own setting's default, in
// its configuration registry), its hover size (the sash contribution's clamp of it to 1–8: 4, the whole sash), and
// workbench.sash.hoverDelay's default (300 ms). styles.css's .sash has the same 4 px
export const SASH_SIZE = CORE_SASH_SIZE;
export const SASH_HOVER_DELAY = 300;

// A sash (VS Code's .monaco-sash): upright (vertical: dragged across) or lying (horizontal: dragged up and down). at: its
// value as the drag starts (the dashboard's width; 0 for a tile sash, whose value is how far it's dragged), min and max
// what it can be (taken as the drag starts: they don't move with what it's dragging); start(): the drag begins;
// move(at): where the drag puts it, kept inside them, once a frame; done(at): the drag ended there; reset: a
// double-click. Its classes as VS Code's: hover, active, minimum, maximum
export function Sash({ class: cls, horizontal = false, style, at: value, min, max, start, move, done, reset }: {
  class: string; horizontal?: boolean; style?: JSX.CSSProperties; at: number; min: number; max: number;
  start?(): void; move(at: number): void; done(at: number): void; reset(): void;
}) {
  const el = useRef<HTMLDivElement>(null);
  const hover = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const drag = useRef<{ from: number; x: number; now: number; min: number; max: number; frame: number; cursor: HTMLStyleElement } | null>(null);
  const edges = (now: number, lo: number, hi: number) => ({ minimum: now <= lo, maximum: now >= hi });
  const mark = (now: number, lo: number, hi: number) => {
    const { minimum, maximum } = edges(now, lo, hi);
    el.current?.classList.toggle("minimum", minimum && !maximum);
    el.current?.classList.toggle("maximum", maximum && !minimum);
    el.current?.classList.toggle("disabled", minimum && maximum); // (VS Code's: it can't move either way)
  };
  useEffect(() => () => {
    clearTimeout(hover.current);
    const d = drag.current;
    if (d) {
      cancelAnimationFrame(d.frame);
      d.cursor.remove();
    }
  }, []);
  // (its state's classes are set here, never by its class attribute, which stays as it was made: a sash drawn again
  // mid-drag, as a tile sash is each frame, keeps them)
  useLayoutEffect(() => {
    if (!drag.current) mark(value, min, max);
  });
  const classes = `${cls} sash ${horizontal ? "horizontal" : "vertical"}`;
  // (the cursor while it's dragged, over everything, as VS Code sets it: the way it can go)
  const cursorOf = (now: number, lo: number, hi: number) => (horizontal ? (now <= lo ? "s-resize" : now >= hi ? "n-resize" : "ns-resize")
                                                                         : (now <= lo ? "e-resize" : now >= hi ? "w-resize" : "ew-resize"));
  const along = (e: PointerEvent) => (horizontal ? e.clientY : e.clientX);
  return (
    <div ref={el} class={classes} style={style} role="separator" aria-orientation={horizontal ? "horizontal" : "vertical"}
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
        cursor.textContent = `* { cursor: ${cursorOf(value, min, max)} !important; }`;
        document.head.appendChild(cursor);
        start?.();
        drag.current = { from: value, x: along(e), now: value, min, max, frame: 0, cursor };
      }}
      onPointerMove={(e) => {
        const d = drag.current;
        if (!d) return;
        const now = Math.round(Math.max(d.min, Math.min(d.max, d.from + along(e) - d.x)));
        if (now === d.now) return;
        d.now = now;
        d.cursor.textContent = `* { cursor: ${cursorOf(now, d.min, d.max)} !important; }`;
        if (d.frame) return;
        d.frame = requestAnimationFrame(() => {
          d.frame = 0;
          if (drag.current !== d) return;
          mark(d.now, d.min, d.max);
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
        mark(d.now, d.min, d.max);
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

// VS Code's tab close button's tooltip: its action's label (editor.contribution "Close") with its key (keys.mjs "close")
export const CLOSE_TITLE = "Close (Ctrl+W)";
// VS Code's Maximize Group and Unmaximize Group (editor.contribution maximizeGroup, unmaximizeGroup; its Toggle Maximize
// Editor Group's screen-full icon), with Tile; and the chat's own window (the chat menu's Open in its own window)
export const MAXIMIZE_TITLE = "Maximize Tile";
export const UNMAXIMIZE_TITLE = "Unmaximize Tile";
export const OWN_WINDOW_TITLE = "Open in its own window";

// A tile: its frame (the chat's name; Maximize Tile, Open in its own window, its ⋯, Close) and its chat's view once it's
// open, at its place in the area (none: not shown, under another maximized). Its frame's chat is its own (tileChat):
// another tile's changing draws none of it. The frame drags the tile (but its buttons), and a double-click on it expands
// the tile (again: shares the whole area evenly). Smaller than a tile can be, it scrolls
function Tile({ tile, at, open, maximized, alone }: { tile: AreaTile; at: Rect | undefined; open: OpenTile | undefined; maximized: boolean; alone: boolean }) {
  const chat = useStore(tileChat(tile.key));
  const gone = useStore(goneTiles).has(tile.key);
  const channel = open ? tileChannel(tile.key) : null;
  // (what its view starts with: read once, as the chat page's window.CLAUDE_CHAT)
  const config = useMemo(() => (open ? { ...open.page } : null), [open?.n]);
  // (its view, the same element while it's the same view: a layout drawn again, as a sash's each frame, draws none of it)
  const view = useMemo(() => (open && channel && config ? <ChatView key={open.n} channel={channel} config={config} place="tile" /> : null), [open?.n, channel, config]);
  const name = chat?.name || tile.chat.name || tile.key.slice(tile.key.indexOf("|") + 1, tile.key.indexOf("|") + 9);
  const onFrame = (e: Event) => !(e.target as Element | null)?.closest?.("button");
  const maximize = maximized ? UNMAXIMIZE_TITLE : MAXIMIZE_TITLE;
  return (
    <div class={"area-tile" + (at && at.x > 0 ? " after-left" : "") + (at && at.y > 0 ? " after-top" : "")} data-tile={tile.key} hidden={!at} aria-label={name}
      style={at ? { left: `${at.x}px`, top: `${at.y}px`, width: `${at.width}px`, height: `${at.height}px` } : undefined}>
      <div class="area-tile-in">
        <div class="area-frame"
          onPointerDown={(e) => onFrame(e) && tileDragStart(e, tile.key, name)}
          onMouseDown={(e) => {
            // (a press on its bar takes the keyboard into the tile, as VS Code focuses a group on a press on its tab;
            // not the bar itself, which takes no focus, nor a text selection of its name)
            if (!onFrame(e)) return;
            e.preventDefault();
            focusTile(tile.key, false);
            const into = (e.currentTarget as HTMLElement).closest("[data-tile]");
            if (into && !into.contains(document.activeElement)) (document.activeElement as HTMLElement | null)?.blur?.(); // (no view yet: out of the other tile)
          }}
          onDblClick={(e) => onFrame(e) && toggleExpand(tile.key)}>
          <span class="area-frame-name" title={name}>{name}</span>
          <span class="area-frame-actions">
            <button type="button" class={"icon-btn area-frame-maximize" + (maximized ? " checked" : "")} title={maximize} aria-label={maximize} aria-pressed={maximized}
              disabled={alone && !maximized} onClick={() => toggleMaximize(tile.key)}>
              <Icon name="screenFull" />
            </button>
            <button type="button" class="icon-btn area-frame-window" title={OWN_WINDOW_TITLE} aria-label={OWN_WINDOW_TITLE} disabled={!channel}
              onClick={() => openOwnWindow(tile.key)}>
              <Icon name="window" />
            </button>
            {chat?.menu && channel ? (
              <ChatMenuButton facts={chat.menu} where="tile" post={(act, id) => channel.post({ type: "chatAct", act, id })} />
            ) : null}
            <button type="button" class="icon-btn area-frame-close" title={CLOSE_TITLE} aria-label="Close" onClick={() => closeTileByYou(tile.key)}>
              <Icon name="close" />
            </button>
          </span>
        </div>
        <div class="area-tile-body">{view ?? (gone ? <div class="area-tile-gone muted center">{GONE_LINE}</div> : null)}</div>
      </div>
    </div>
  );
}

// A sash between two tiles (or two splits): where sashes() places it, dragged as VS Code's splitview drags one, its split
// as the drag began, on the layout as it is (a tile opened or dropped meanwhile kept; each frame drawn, not told; told
// as it ends); a double-click shares its split evenly
function TileSash({ sash, size }: { sash: SashAt; size: AreaSize }) {
  const from = useRef<AreaState | null>(null);
  const range = sashRange(areaLayout.get(), sash, size);
  const r = sash.rect;
  return (
    <Sash class="area-tile-sash" horizontal={sash.along === "column"} at={0} min={range.min} max={range.max}
      style={{ left: `${r.x}px`, top: `${r.y}px`, width: `${r.width}px`, height: `${r.height}px` }}
      start={() => void (from.current = areaLayout.get())}
      move={(delta) => from.current && drawArea(sashDraggedOn(areaLayout.get(), from.current, sash, delta, size))}
      done={() => {
        from.current = null;
        changeArea(areaLayout.get());
      }}
      reset={() => {
        const a = areaLayout.get();
        const split = sash.path.reduce<AreaState["root"]>((n, i) => (n && !("tile" in n) ? n.children[i] : n), a.root);
        if (split && !("tile" in split)) changeArea(resizeSplit(a, sash.path, split.children.map(() => 1), size));
      }} />
  );
}

// VS Code's editor drop overlay while something's dragged over the area (drag.ts): where a drop would go, and the line
// when there's no room for it. Its own: what's dragged draws nothing else of the area
function DropOverlay() {
  const shown = useStore(dropShown);
  if (!shown) return null;
  const r = shown.rect;
  return (
    <div class="area-drop" style={{ left: `${r.x}px`, top: `${r.y}px`, width: `${r.width}px`, height: `${r.height}px` }}>
      {shown.line ? <div class="area-drop-line" role="status">{shown.line}</div> : null}
    </div>
  );
}

// The tiles' keys in the order they came (drawn so: see above), as the layout has them now
let drawnOrder: string[] = [];
function inDrawnOrder(tiles: AreaTile[]): AreaTile[] {
  const keys = new Set(tiles.map((t) => t.key));
  drawnOrder = [...drawnOrder.filter((k) => keys.has(k)), ...tiles.map((t) => t.key).filter((k) => !drawnOrder.includes(k))];
  const byKey = new Map(tiles.map((t) => [t.key, t]));
  return drawnOrder.map((k) => byKey.get(k)!);
}

// The area: the dashboard's sash beside it ("both"), alone the Switch button, its tiles, and while it has none, its
// line. onDashWidth: the dashboard's width as the sash is dragged (main.tsx draws it; the area keeps it once the drag
// ends); onSwitch: the next view (main.tsx's, as Ctrl+B)
export function ChatArea({ onDashWidth, onSwitch }: { onDashWidth(width: number): void; onSwitch(): void }) {
  const area = useStore(areaLayout);
  const open = useStore(openTiles);
  const notice = useStore(areaNotice);
  const windowWidth = useWindowWidth();
  const width = dashWidthIn(area, windowWidth);
  // (its size, as drawn: the tiles' places; none while it isn't shown)
  const body = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ width: 0, height: 0 });
  useLayoutEffect(() => {
    const el = body.current;
    if (!el) return undefined;
    const measure = () => {
      const now = { width: el.clientWidth, height: el.clientHeight };
      areaSizeIs(now);
      setSize((was) => (was.width === now.width && was.height === now.height ? was : now));
    };
    measure();
    const watch = new ResizeObserver(measure);
    watch.observe(el);
    areaDrawn(); // (its tiles asked for, now it's there to draw them)
    return () => watch.disconnect();
  }, []);
  const places = rects(area, size);
  const all = tilesOf(area);
  return (
    <>
      {area.view === "area" ? <SwitchButton onSwitch={onSwitch} /> : null}
      {area.view === "both" ? (
        <Sash class="area-sash" at={width} min={DASH_MIN} max={dashMax(area, windowWidth)}
          move={onDashWidth}
          done={(w) => changeArea({ ...areaLayout.get(), dashWidth: w })}
          reset={() => {
            if (areaLayout.get().dashWidth !== EMPTY_AREA.dashWidth) changeArea({ ...areaLayout.get(), dashWidth: EMPTY_AREA.dashWidth });
          }} />
      ) : null}
      <div class="area-body" ref={body}>
        {area.root === null ? (
          <div class="area-empty">
            <p class="area-empty-line">{EMPTY_LINE}</p>
          </div>
        ) : inDrawnOrder(all).map((t) => (
          <Tile key={t.key} tile={t} at={places.get(t.key)} open={open.get(t.key)} maximized={area.maximized === t.key} alone={all.length < 2} />
        ))}
        {sashes(area, size).map((sash) => <TileSash key={`${sash.path.join(".")}/${sash.at}`} sash={sash} size={size} />)}
        <DropOverlay />
        {notice ? <div class="area-notice" role="status">{notice.text}</div> : null}
      </div>
    </>
  );
}
