// The chat area, in the app's dashboard window (main.tsx makes it the first time the view isn't the dashboard alone;
// VS Code's page never does): beside the dashboard ("both") or alone ("area"). Task 19b draws it empty, with its line,
// the dashboard's sash, and alone the Switch button; Task 19c its tiles; Tasks 20–21 the rest.
// - Its tiles (Task 19c), each where rects() places it (one maximized: it alone), a Talpy Chat view on its channel
//   (area/tiles.ts) under its frame (Task 21: area/Frame.tsx, VS Code's editor group title: the chat's name, state, time
//   and machine, its colour, Show as a Card, Maximize Tile, Open in its own window, its ⋯, Close). A tile isn't shown
//   (hidden: it draws nothing) when it's under another maximized; the area itself isn't in the dashboard alone. The
//   tiles are drawn in the order they came, whatever their places: a layout that changes moves none of their views (a
//   moved element loses its scroll).
// - A tile is its chat's whole Talpy Chat or its card (Task 21; spec, "The card"): the same view either way (ChatView's
//   form), so what's in its box stays; a card's row is the dashboard's own for its chat (SessionRow, else RecentLine,
//   where "card"), from the page's newest state (rowOf on newestState: current in every view), else its chat's own
//   line. A tile waiting for you has a coloured outline (the waiting colour); the one with the keyboard is VS Code's
//   active group (its tab's foreground). A chat that's gone says so in its tile, with its Close.
// - Alone, the dashboard's toolbar is hidden with it: the area has Switch Dashboard and Chat Area itself, with VS
//   Code's layout-sidebar-left-off (its layout controls' icon for a hidden side bar: codicon.ttf U+EC02), its title and
//   key as the toolbar's (the app's commands as told); it goes on to the next view, the dashboard alone, as Ctrl+B does.
//   Where it sits covers no tile's control (Task 22's ruling): VS Code 1.147 puts its layout toggles in its title bar
//   (MenuId.LayoutControlMenu, workbench.layoutControl.enabled and .type "both" by default: .titlebar-right's
//   .action-toolbar-container, workbench.desktop.main.js and .css) and a group's own actions in its title's action bar
//   (.editor-actions, MenuId.EditorTitle). The app's window has no title bar of its own, so with tiles it's the first
//   action of the top-right tile's frame, where the grid's top-right group has its action bar, under the title bar's
//   layout controls; an empty area has it in its top right corner.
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
//   it's dragged. A layout or width that changes draws only the tiles whose place or size changed (TileMemo), never a
//   tile's view (the same element while it's the same view and form): a sash dragged draws, each frame, the tiles of
//   its split it resizes, a tile dragged by its frame none (only the drop overlay and its label move: drag.ts).

import { Component, type JSX } from "preact";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { type AreaSize, type AreaState, type AreaTile, DASH_MIN, EMPTY_AREA, type Rect, rects, resizeSplit, SASH_SIZE as CORE_SASH_SIZE, type Sash as SashAt, sashDraggedOn, sashes, sashRange, tilesOf } from "../../../core/src/shared/area";
import type { ChatAct } from "../../../core/src/shared/chatMenu";
import { ChatView } from "../chat/ChatView";
import { GoneNote } from "../components/GoneNote";
import { commandsTold } from "../util/appCommands";
import { appKeyOf, titleAndKey } from "../util/commandMenu";
import { CODICONS } from "../util/dialogs";
import { Icon } from "../util/icons";
import { useStore } from "../util/store";
import { areaLayout, changeArea, drawArea } from "./areaStore";
import { CardRow } from "./CardRow";
import { dropShown } from "./drag";
import { Frame, tileName } from "./Frame";
import { dashMax, dashWidthIn } from "./layout";
import { areaDrawn, areaNotice, areaSizeIs, closeTileByYou, focusTile, goneTiles, type OpenTile, openTiles, setTileCard, tileChannel, tileChat, tileRenderId, toggleExpand, toggleMaximize } from "./tiles";

const SWITCH = "talpyDen.app.switchView";

// What an empty area says (the spec's "drag a chat into the area"; Add to the chat area is Task 19c's menu item)
export const EMPTY_LINE = "Drag a chat here, or choose Add to the chat area in its ⋯ menu.";

// VS Code 1.147's sash: workbench.sash.size's default (4, 20 on a touch device: VS Code's own setting's default, in
// its configuration registry), its hover size (the sash contribution's clamp of it to 1–8: 4, the whole sash), and
// workbench.sash.hoverDelay's default (300 ms). styles.css's .sash has the same 4 px
export const SASH_SIZE = CORE_SASH_SIZE;
export const SASH_HOVER_DELAY = 300;

// Sashes by id while they're drawn (a tile sash's sashId, the dashboard's DASH_SASH): where one starts or ends on
// another, its orthogonal drag handle hovers and drags that one too, as VS Code 1.147's Sash does (vs/base/browser/ui/
// sash: the handle's mouseenter is Sash.onMouseEnter of its orthogonal sash; onPointerStart passes the press on to it,
// __orthogonalSashEvent, its cursor all-scroll; a double-click resets both; the final review's 4a Minor 9)
interface SashLink { hover(on: boolean): void; begin(e: PointerEvent): void; move(e: PointerEvent): void; finish(): void; reset(): void }
const sashLinks = new Map<string, SashLink>();
export const DASH_SASH = "dash";

// A sash (VS Code's .monaco-sash): upright (vertical: dragged across) or lying (horizontal: dragged up and down). at: its
// value as the drag starts (the dashboard's width; 0 for a tile sash, whose value is how far it's dragged), min and max
// what it can be (taken as the drag starts: they don't move with what it's dragging); start(): the drag begins;
// move(at): where the drag puts it, kept inside them, once a frame; done(at): the drag ended there, moved; end(): it
// ended, moved or not; reset: a double-click. Its classes as VS Code's: hover, active, minimum, maximum. id: its name
// to the sashes it meets; ends: the sashes it starts and ends on (VS Code's orthogonalStartSash and orthogonalEndSash),
// each with its orthogonal drag handle (.orthogonal-drag-handle.start, .end: styles.css)
export function Sash({ id, ends, class: cls, horizontal = false, style, at: value, min, max, start, move, done, end, reset }: {
  id?: string; ends?: { start: string | null; end: string | null };
  class: string; horizontal?: boolean; style?: JSX.CSSProperties; at: number; min: number; max: number;
  start?(): void; move(at: number): void; done(at: number): void; end?(): void; reset(): void;
}) {
  const el = useRef<HTMLDivElement>(null);
  const hover = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  // (linked: the sash its orthogonal drag handle drags with it; cursor: the cursor's style it set, none when it's
  // dragged as another's orthogonal one)
  const drag = useRef<{ from: number; x: number; now: number; min: number; max: number; frame: number; cursor: HTMLStyleElement | null; linked: string | null } | null>(null);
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
      d.cursor?.remove();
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
  const hoverOn = () => {
    if (el.current?.classList.contains("active")) return el.current.classList.add("hover");
    clearTimeout(hover.current);
    hover.current = setTimeout(() => el.current?.classList.add("hover"), SASH_HOVER_DELAY);
  };
  const hoverOff = () => {
    clearTimeout(hover.current);
    hover.current = undefined;
    el.current?.classList.remove("hover");
  };
  // The drag: begun at pos (the pointer along its way); cursor: the one to set (null: the sash it's dragged with sets it)
  const begin = (pos: number, cursor: string | null, linked: string | null) => {
    el.current?.classList.add("active");
    let sheet: HTMLStyleElement | null = null;
    if (cursor !== null) {
      sheet = document.createElement("style");
      sheet.textContent = `* { cursor: ${cursor} !important; }`;
      document.head.appendChild(sheet);
    }
    start?.();
    drag.current = { from: value, x: pos, now: value, min, max, frame: 0, cursor: sheet, linked };
  };
  const moveTo = (pos: number) => {
    const d = drag.current;
    if (!d) return;
    const now = Math.round(Math.max(d.min, Math.min(d.max, d.from + pos - d.x)));
    if (now === d.now) return;
    d.now = now;
    if (d.cursor && !d.linked) d.cursor.textContent = `* { cursor: ${cursorOf(now, d.min, d.max)} !important; }`;
    if (d.frame) return;
    d.frame = requestAnimationFrame(() => {
      d.frame = 0;
      if (drag.current !== d) return;
      mark(d.now, d.min, d.max);
      move(d.now);
    });
  };
  // (let go: drawn where it is, then told; the capture lost without a pointerup: told where it is)
  const finish = (letGo: boolean) => {
    const d = drag.current;
    if (!d) return;
    drag.current = null;
    cancelAnimationFrame(d.frame);
    d.cursor?.remove();
    el.current?.classList.remove("active");
    if (letGo) {
      mark(d.now, d.min, d.max);
      move(d.now);
    }
    if (d.now !== d.from) done(d.now);
    end?.();
    if (d.linked) sashLinks.get(d.linked)?.finish();
  };
  useEffect(() => {
    if (!id) return undefined;
    const link: SashLink = {
      hover: (on) => (on ? hoverOn() : hoverOff()),
      begin: (e) => begin(along(e), null, null),
      move: (e) => moveTo(along(e)),
      finish: () => finish(true),
      reset: () => reset(),
    };
    sashLinks.set(id, link);
    return () => {
      if (sashLinks.get(id) === link) sashLinks.delete(id);
    };
  });
  const handle = (which: "start" | "end") => {
    const other = ends?.[which];
    return other ? (
      <div class={`orthogonal-drag-handle ${which}`} data-sash={other}
        onPointerEnter={() => sashLinks.get(other)?.hover(true)} onPointerLeave={() => sashLinks.get(other)?.hover(false)} />
    ) : null;
  };
  const handleOf = (e: Event) => ((e.target as Element | null)?.closest?.(".orthogonal-drag-handle")?.getAttribute("data-sash") ?? null);
  return (
    <div ref={el} class={classes} style={style} role="separator" aria-orientation={horizontal ? "horizontal" : "vertical"}
      onPointerEnter={hoverOn}
      onPointerLeave={hoverOff}
      onPointerDown={(e) => {
        if (e.button !== 0 || !el.current) return;
        e.preventDefault(); // (no text selected as it's dragged)
        el.current.setPointerCapture(e.pointerId);
        const other = handleOf(e);
        const linked = other !== null && sashLinks.has(other) ? other : null;
        begin(along(e), linked ? "all-scroll" : cursorOf(value, min, max), linked);
        if (linked) sashLinks.get(linked)!.begin(e);
      }}
      onPointerMove={(e) => {
        const d = drag.current;
        if (!d) return;
        moveTo(along(e));
        if (d.linked) sashLinks.get(d.linked)?.move(e);
      }}
      onPointerUp={(e) => {
        if (!drag.current) return;
        finish(true);
        el.current?.releasePointerCapture(e.pointerId);
      }}
      onLostPointerCapture={() => finish(false)}
      onDblClick={(e) => {
        const other = handleOf(e);
        if (other) sashLinks.get(other)?.reset();
        reset();
      }}>
      {handle("start")}
      {handle("end")}
    </div>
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

// The area alone's Switch Dashboard and Chat Area (once the app has told its commands, as the toolbar's): in its top
// right corner, or (inFrame) the first action of the top-right tile's frame
function SwitchButton({ onSwitch, inFrame = false }: { onSwitch(): void; inFrame?: boolean }) {
  const told = useStore(commandsTold);
  const command = told?.toolbar.find((c) => c.id === SWITCH);
  if (!command) return null;
  const title = titleAndKey(command.title, appKeyOf(SWITCH, false));
  const button = (
    <button type="button" class="icon-btn area-switch" title={title} aria-label={title} onClick={onSwitch}>
      <Icon name={CODICONS["layout-sidebar-left-off"]} />
    </button>
  );
  return inFrame ? button : <div class="area-actions">{button}</div>;
}

// The tile whose frame has the area alone's Switch button: the top-right one (of the top row, the one furthest right)
function topRight(places: ReadonlyMap<string, Rect>): string | null {
  let best: [string, Rect] | null = null;
  for (const [key, r] of places) {
    if (!best || r.y < best[1].y || (r.y === best[1].y && r.x + r.width > best[1].x + best[1].width)) best = [key, r];
  }
  return best?.[0] ?? null;
}

// A tile: its frame (area/Frame.tsx) and its chat's view once it's open, at its place in the area (none: not shown,
// under another maximized). Its frame's chat is its own (tileChat): another tile's changing draws none of it. Its view
// is the same one, full or a card (its form: what's in its box stays), drawn anew only when it opens again. Smaller
// than a tile can be, it scrolls. switched: the area alone's Switch button is its frame's first action
interface TileProps { tile: AreaTile; at: Rect | undefined; open: OpenTile | undefined; maximized: boolean; alone: boolean; active: boolean;
                      switched: (() => void) | null }
function Tile({ tile, at, open, maximized, alone, active, switched }: TileProps) {
  const chat = useStore(tileChat(tile.key));
  const gone = useStore(goneTiles).has(tile.key);
  const channel = open ? tileChannel(tile.key) : null;
  // (what its view starts with: read once, as the chat page's window.CLAUDE_CHAT)
  const config = useMemo(() => (open ? { ...open.page } : null), [open?.n]);
  const close = () => closeTileByYou(tile.key);
  // (its card's row: the same element while its view is, so a state that comes draws the row alone)
  const row = useMemo(() => (channel ? <CardRow tileKey={tile.key} channel={channel} /> : null), [tile.key, channel]);
  // (its view, the same element while it's the same view and form: a layout drawn again, as a sash's each frame, draws
  // none of it; full or card, the same view drawn in that form)
  const form = tile.card ? "card" : "full";
  const view = useMemo(() => (open && channel && config
    ? <ChatView key={open.n} channel={channel} config={config} place="tile" form={form} row={row} onClose={close} onFull={() => setTileCard(tile.key, false)} />
    : null), [open?.n, channel, config, form, row]);
  const name = tileName(tile, chat);
  const post = (act: ChatAct, id?: number) => channel?.post({ type: "chatAct", act, ...(id !== undefined ? { id } : {}) });
  return (
    <div class={"area-tile" + (at && at.x > 0 ? " after-left" : "") + (at && at.y > 0 ? " after-top" : "") + (active ? " active" : "") + (chat?.state === "waiting" ? " waiting" : "")}
      data-tile={tile.key} hidden={!at} aria-label={name}
      style={at ? { left: `${at.x}px`, top: `${at.y}px`, width: `${at.width}px`, height: `${at.height}px` } : undefined}>
      <div class="area-tile-in">
        <Frame tile={tile} chat={chat} maximized={maximized} alone={alone} lead={switched ? <SwitchButton onSwitch={switched} inFrame /> : undefined}
          onCard={(card) => {
            setTileCard(tile.key, card);
            setTimeout(() => focusTile(tile.key, false), 0); // (the keyboard into it, as its other buttons take it)
          }}
          onMaximize={() => toggleMaximize(tile.key)} onExpand={() => toggleExpand(tile.key)} onClose={close} post={post} />
        <div class="area-tile-body">{view ?? (gone ? <GoneNote onClose={close} /> : null)}</div>
      </div>
    </div>
  );
}

// A tile drawn again only when what it's drawn with changed (its place by value: a layout that moves others, or the
// window's width, leaves it as it is)
const samePlace = (a: Rect | undefined, b: Rect | undefined) =>
  a === b || (!!a && !!b && a.x === b.x && a.y === b.y && a.width === b.width && a.height === b.height);
class TileMemo extends Component<TileProps> {
  shouldComponentUpdate(next: TileProps): boolean {
    const p = this.props;
    return !(p.tile === next.tile && samePlace(p.at, next.at) && p.open === next.open && p.maximized === next.maximized && p.alone === next.alone
             && p.active === next.active && p.switched === next.switched);
  }

  render(p: TileProps) {
    return <Tile {...p} />;
  }
}

// A sash between two tiles (or two splits): where sashes() places it, dragged as VS Code's splitview drags one, its split
// as the drag began, on the layout as it is (a tile opened or dropped meanwhile kept; each frame drawn, not told; told
// as it ends); a double-click shares its split evenly. ends: the sashes it meets, its orthogonal drag handles'
function TileSash({ sash, size, ends }: { sash: SashAt; size: AreaSize; ends: { start: string | null; end: string | null } }) {
  const from = useRef<AreaState | null>(null);
  const range = sashRange(areaLayout.get(), sash, size);
  const r = sash.rect;
  return (
    <Sash id={sash.id} ends={ends} class="area-tile-sash" horizontal={sash.along === "column"} at={0} min={range.min} max={range.max}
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

// The tiles in the order they came (drawn so: see above), as the layout has them now, by the key each was first drawn
// under (tileRenderId: a tile that follows its chat to a new id is the same element)
let drawnOrder: string[] = [];
function inDrawnOrder(tiles: AreaTile[]): AreaTile[] {
  const ids = tiles.map((t) => tileRenderId(t.key));
  const now = new Set(ids);
  drawnOrder = [...drawnOrder.filter((k) => now.has(k)), ...ids.filter((k) => !drawnOrder.includes(k))];
  const byId = new Map(tiles.map((t, i) => [ids[i], t]));
  return drawnOrder.map((k) => byId.get(k)!);
}

// The area: the dashboard's sash beside it ("both"), alone the Switch button, its tiles, and while it has none, its
// line. onDashWidth: the dashboard's width as the sash is dragged (main.tsx draws it; the area keeps it once the drag
// ends), null as the drag ends; onSwitch: the next view (main.tsx's, as Ctrl+B)
export function ChatArea({ onDashWidth, onSwitch }: { onDashWidth(width: number | null): void; onSwitch(): void }) {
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
  // (its sashes, those beside the dashboard meeting its sash at the area's left edge, as VS Code's editor grid meets its
  // side bar's; a handle only where the sash it meets can move, as VS Code makes one only while that sash is enabled)
  const bars = sashes(area, size, area.view === "both" ? DASH_SASH : null);
  const movable = new Set(bars.filter((b) => {
    const range = sashRange(area, b, size);
    return range.min < 0 || range.max > 0;
  }).map((b) => b.id));
  if (area.view === "both") movable.add(DASH_SASH);
  const endsOf = (b: SashAt) => ({ start: b.ends.start !== null && movable.has(b.ends.start) ? b.ends.start : null,
                                   end: b.ends.end !== null && movable.has(b.ends.end) ? b.ends.end : null });
  // (the area alone: its Switch button in the top-right tile's frame, else in its corner)
  const switchIn = area.view === "area" && size.width > 0 ? topRight(places) : null;
  return (
    <>
      {area.view === "area" && !switchIn ? <SwitchButton onSwitch={onSwitch} /> : null}
      {area.view === "both" ? (
        <Sash id={DASH_SASH} class="area-sash" at={width} min={DASH_MIN} max={dashMax(area, windowWidth)}
          move={onDashWidth}
          done={(w) => changeArea({ ...areaLayout.get(), dashWidth: w })}
          end={() => onDashWidth(null)}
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
          <TileMemo key={tileRenderId(t.key)} tile={t} at={places.get(t.key)} open={open.get(t.key)} maximized={area.maximized === t.key} alone={all.length < 2}
            active={area.active === t.key} switched={switchIn === t.key ? onSwitch : null} />
        ))}
        {bars.map((sash) => <TileSash key={sash.id} sash={sash} size={size} ends={endsOf(sash)} />)}
        <DropOverlay />
        {notice ? <div class="area-notice" role="status">{notice.text}</div> : null}
      </div>
    </>
  );
}
