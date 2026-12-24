// The prompt's box under the conversation (AskBox.tsx, a chat view's), as tall as what it asks and no taller than leaves
// the conversation about a third of the view (styles.css .ask-hold: the box gives way first, and scrolls in itself, its
// buttons at its foot). Its upper edge is one of VS Code's sashes, as the side panel's (SideGrip.tsx): a drag makes it
// shorter or taller, a double-click gives it its automatic height back; with the keyboard (Tab to it), ↑ taller, ↓ shorter
// (Shift: by more), Home its automatic height. What you give it is the most it takes, never a height it's held at: a short
// prompt stays short. It's set straight on the box while you drag, a frame at most once (no draw of the view, only its
// layout), and kept once you let go (onKeep: px, 0 the automatic height; ChatView keeps it for every Talpy Chat's next
// prompt), from the title, a line and the buttons to what leaves the conversation about three lines.
// Where the box ends before what it asks does, that's said over its buttons: you allow what you see
import type { ComponentChildren } from "preact";
import { useLayoutEffect, useRef } from "preact/hooks";
import { ASK_MORE, ASK_RESIZE, ASK_RESIZE_TIP, sameAsk, shownAsk } from "../../../core/src/shared/pane";
import type { PermissionAsk } from "../../../core/src/shared/types";

const STEP = 16;        // (a key's step, px; Shift: STEP_BIG)
const STEP_BIG = 64;
const LEAST_EM = 4.6;   // (a line or two of what it asks, the line that says there's more, and the box's edges)
const PLAN_EM = 3.4;    // (a plan's: two lines more, and its own edges)
const LIST_EM = 4.5;    // (the conversation's three lines, as styles.css has them beside a box you sized; its edges, px)
const LIST_EDGES = 12;

export function AskHold({ ask, height, onKeep, children }: { ask: PermissionAsk; height: number; onKeep: (height: number) => void; children: ComponentChildren }) {
  const hold = useRef<HTMLDivElement>(null);
  const grip = useRef<HTMLDivElement>(null);
  const least = useRef(0);   // (its title, a line or two (a plan: a few) and its buttons, or all of it where that's less)
  const drag = useRef<{ pointer: number; y: number; from: number; height: number; frame: number; least: number; most: number } | null>(null);
  const box = () => hold.current?.querySelector<HTMLElement>(":scope > .ask-box") ?? null;
  const tall = () => hold.current?.offsetHeight ?? 0;   // (as laid out: the chat page opens with a slight zoom)
  const show = (h: number) => {
    if (h) hold.current?.style.setProperty("--ask-h", `${h}px`);
    else hold.current?.style.removeProperty("--ask-h");
    hold.current?.toggleAttribute("data-sized", h > 0);   // (the conversation's part is less then: about three lines)
  };
  // How tall it is, and can be: all it asks, as far as the conversation over it keeps its three lines
  const limits = () => {
    const now = tall(), list = hold.current?.parentElement?.querySelector<HTMLElement>(":scope > .pane-list");
    const room = list ? now + list.offsetHeight - LIST_EDGES - LIST_EM * parseFloat(getComputedStyle(list).fontSize) : now;
    const all = (box()?.scrollHeight ?? 0) + 2;   // (with its border)
    return { now, most: Math.max(least.current, now, Math.min(all, Math.floor(room))) };
  };
  const say = () => {
    if (!grip.current || !hold.current) return;
    const { now, most } = limits();
    for (const [name, value] of [["aria-valuenow", now], ["aria-valuemin", Math.min(now, least.current)], ["aria-valuemax", most]] as const)
      if (grip.current.getAttribute(name) !== String(value)) grip.current.setAttribute(name, String(value));
  };

  // What styles.css can't know of the box: all of its height, its buttons' (which wrap in a narrow view) and its least;
  // and whether there's more of it below. Read as the box or what's in it changes size, never as the chat's state comes
  useLayoutEffect(() => {
    const el = hold.current, b = box();
    if (!el || !b) return undefined;
    const set = (name: string, px: number) => {
      if (el.style.getPropertyValue(name) !== `${px}px`) el.style.setProperty(name, `${px}px`);
    };
    const cut = () => el.toggleAttribute("data-cut", b.scrollHeight - b.scrollTop - b.clientHeight > 3);
    const measure = () => {
      const all = b.scrollHeight + 2, foot = b.querySelector<HTMLElement>(".ask-buttons")?.offsetHeight ?? 0, em = parseFloat(getComputedStyle(b).fontSize);
      // (its title, and the agent's own words for it, which are over what it asks)
      const head = Array.from(b.querySelectorAll<HTMLElement>(":scope > :is(.ask-title, .ask-said)")).reduce((sum, part) => sum + Math.min(part.offsetHeight, 3 * em), 0);
      const few = LEAST_EM + (b.querySelector(":scope > .ask-plan") ? PLAN_EM : 0);
      least.current = Math.min(all, Math.round(head + foot + few * em));
      set("--ask-all", all);
      set("--ask-foot", foot);
      set("--ask-least", least.current);
      cut();
      if (!drag.current) say();
    };
    measure();
    const sizes = typeof ResizeObserver === "function" ? new ResizeObserver(measure) : null;
    const watch = () => {
      sizes?.disconnect();
      sizes?.observe(b);
      for (const part of Array.from(b.children)) sizes?.observe(part);
    };
    watch();
    const parts = new MutationObserver(() => {
      watch();
      measure();
    });
    parts.observe(b, { childList: true });
    b.addEventListener("scroll", cut, { passive: true });
    return () => {
      sizes?.disconnect();
      parts.disconnect();
      b.removeEventListener("scroll", cut);
      // (gone while you drag its edge, answered somewhere else: the pointer is the page's again)
      if (drag.current) {
        cancelAnimationFrame(drag.current.frame);
        drag.current = null;
        document.documentElement.classList.remove("td-ask-resizing");
      }
    };
  }, []);
  useLayoutEffect(() => {
    if (!drag.current) show(height);
  }, [height]);
  // Another prompt in its place starts at its top, wherever you had scrolled the one before
  const asked = useRef(shownAsk(ask)!);
  useLayoutEffect(() => {
    if (!sameAsk(asked.current, ask)) box()!.scrollTop = 0;
    asked.current = shownAsk(ask)!;
  });

  const end = (keep: boolean) => {
    const d = drag.current;
    if (!d) return;
    drag.current = null;
    cancelAnimationFrame(d.frame);
    document.documentElement.classList.remove("td-ask-resizing");
    grip.current?.classList.remove("dragging");
    if (keep && d.height !== d.from) {
      show(d.height);
      onKeep(d.height);
    } else show(height);   // (back where it was, or let go of without a pointerup: as it was)
    say();
  };
  const usual = () => {
    show(0);
    onKeep(0);
    say();
  };
  const step = (by: number) => {
    const { now, most } = limits();
    const next = by > 0 ? Math.min(now + by, most) : Math.max(now + by, Math.min(now, least.current));
    if (next === now) return;
    show(next);
    onKeep(next);
    say();
  };
  return (
    <div class="ask-hold" ref={hold}>
      <div
        class="ask-grip"
        ref={grip}
        role="separator"
        aria-orientation="horizontal"
        aria-label={ASK_RESIZE}
        title={ASK_RESIZE_TIP}
        tabIndex={0}
        onFocus={say}
        onPointerDown={(e) => {
          if (e.button !== 0) return;
          e.preventDefault();
          const { now, most } = limits();
          (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
          drag.current = { pointer: e.pointerId, y: e.clientY, from: now, height: now, frame: 0, least: Math.min(now, least.current), most };
          document.documentElement.classList.add("td-ask-resizing");
          grip.current?.classList.add("dragging");
        }}
        onPointerMove={(e) => {
          const d = drag.current;
          if (!d || e.pointerId !== d.pointer) return;
          const h = Math.round(Math.max(d.least, Math.min(d.from + d.y - e.clientY, d.most)));
          if (h === d.height) return;
          d.height = h;
          if (!d.frame) d.frame = requestAnimationFrame(() => {
            d.frame = 0;
            if (drag.current === d) show(d.height);
          });
        }}
        onPointerUp={(e) => { if (drag.current?.pointer === e.pointerId) end(true); }}
        onPointerCancel={() => end(false)}
        onLostPointerCapture={() => end(true)}
        onDblClick={usual}
        onKeyDown={(e) => {
          const by = e.shiftKey ? STEP_BIG : STEP;
          if (e.key === "ArrowUp") step(by);
          else if (e.key === "ArrowDown") step(-by);
          else if (e.key === "Home") usual();
          else return;
          e.preventDefault();
          e.stopPropagation();
        }}
      />
      {children}
      {/* (for the pointer: the keyboard scrolls the box from its buttons, and a screen reader reads all of it) */}
      <div class="ask-cut" aria-hidden="true">
        <button type="button" class="link small" tabIndex={-1} onClick={() => {
          const b = box()!;
          b.scrollBy({ top: Math.max(24, b.clientHeight - hold.current!.querySelector<HTMLElement>(".ask-cut")!.offsetHeight - (b.querySelector<HTMLElement>(".ask-buttons")?.offsetHeight ?? 0) - 24) });
        }}>↓ {ASK_MORE}</button>
      </div>
    </div>
  );
}
