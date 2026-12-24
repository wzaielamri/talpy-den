// A PDF's pages under its line in the app's Talpy Chat (MadeLine.tsx), to look at and scroll through: drawn by a worker
// in a frame that has none of the chat (sealed/), as high as its pages; what scrolls is the box around it, and only the
// pages near what shows are drawn. Its worker is there only while there's something to draw: it ends a moment after the
// last page asked for is there, when its time is up, and while nobody sees the chat; the next one goes on with what's
// still to draw. What you do gives it its time (unfolded, scrolled, resized, looked at again), nothing it says does. Of
// the frame's messages only those it owes are taken, each of them numbers (sealed/sheets.ts); one it shouldn't have
// sent, or a PDF it can't draw, and it's gone, and a line says how to see the PDF.
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import type { PaneHostMessage } from "../../../core/src/shared/pane";
import { drawer, DRAWS, makeFrame, type Frame } from "../sealed/make";
import { between, heard, LATE, LOCKED, PAGES_MAX, sheets, TOLD, type Draw, type Size } from "../sealed/sheets";
import { useSeen } from "../util/useSeen";

type Part = Extract<PaneHostMessage, { type: "made" }>;

// How long it has for what's asked of it; how long its worker stays with nothing to do (scrolled on, the next page comes
// at once); how long its frame, which has nothing to do but that, may take to say that worker is gone
const TIME_MS = 30_000;
const REST_MS = 2_000;
const ANSWER_MS = 10_000;
// (the most of a PDF put together here: made.py PDF_SHOW_MAX)
const BYTES_MAX = 50 << 20;
const CANT = "It can't be shown here";

function bytesOf(data: string): Uint8Array {
  const native = (Uint8Array as unknown as { fromBase64?: (s: string) => Uint8Array }).fromBase64;
  return native ? native.call(Uint8Array, data) : Uint8Array.from(atob(data), (c) => c.charCodeAt(0));
}

export function PdfPages({ name, waiting, viewer, read, onGrew }: {
  name: string;
  waiting: string;   // (what's said till it shows)
  viewer: string;   // (how else to see it, "": nothing to say)
  read: (told: (part: Part) => void) => () => void;   // (its bytes asked for, a part after the other; to stop)
  onGrew: () => void;
}) {
  const box = useRef<HTMLDivElement>(null);
  const [shows, setShows] = useState(false);
  const otherwise = viewer ? `: ${viewer}` : "";
  const [cant, setCant] = useState(DRAWS ? "" : CANT + otherwise);
  const [pages, setPages] = useState(0);
  const [lacks, setLacks] = useState(false);
  const isSeen = useSeen();
  const seen = useRef(isSeen);
  const seenNow = useRef<() => void>();
  useEffect(() => {
    if (!DRAWS) return undefined;
    const el = box.current!;
    let over = false, ready = false, begun = false, given = false, working = false;
    let code = "", pdf: Uint8Array | null = null, had = 0, whole = false;
    // (the messages it may still send; the workers it was told to end and is still to say are gone)
    let owed = 1, ends = 0;
    let count = 0, sizes: Size[] = [], laid = 0, said = "", wide = 0, tall = 0;   // (laid: how often a page's size changed where they go)
    const sized = new Set<number>(), drawn = new Map<number, number>();   // (the pages that are there, each's width in device pixels)
    const asked = new Map<number, number>(), late = new Set<number>();   // (what it's at, in turn; what took too long, not asked for again)
    let any = false, lacked = false, slow = false, until = 0, timer: ReturnType<typeof setTimeout> | undefined, answer: ReturnType<typeof setTimeout> | undefined;

    const end = () => {
      over = true;
      clearTimeout(timer);
      clearTimeout(answer);
      stop();
      resized.disconnect();
      el.removeEventListener("scroll", scrolled);
      seenNow.current = undefined;
      frame.close();
      pdf = null;
    };
    const fail = (why = CANT, viewed = true) => {
      if (over) return;
      end();
      setCant(why + (viewed ? otherwise : ""));
    };
    // What it says can move the box and what's scrolled in it, by the next frames: that isn't your doing, and gives it no time
    let moved = 0;
    const moves = () => {
      moved++;
      requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(() => moved--)));
    };
    const missing = () => {
      if (lacked) return;
      lacked = true;
      moves();
      setLacks(true);
    };
    const within = (ms: number, then: () => void) => {
      clearTimeout(timer);
      timer = setTimeout(then, ms);
    };
    // Its worker gone: nothing to do, no time left, or nobody sees it
    const rest = () => {
      clearTimeout(timer);
      if (!working) return;
      working = false;
      asked.clear();
      said = "";
      owed++;
      ends++;
      frame.send({ stop: true });
      frame.draws(false);
      clearTimeout(answer);
      answer = setTimeout(() => fail(), ANSWER_MS);
    };
    const tooLate = () => {
      if (!any) return fail();
      const at = [...asked].find(([page, width]) => drawn.get(page) !== width);   // (they're drawn in turn)
      if (at) late.add(at[0]);
      slow = sized.size < count;
      missing();
      rest();
    };
    const starts = () => {
      working = true;
      owed++;   // (that its time was up)
      frame.draws(true);
    };
    // (its worker starts while the PDF is still read, and waits for it)
    const begin = () => {
      if (over || begun || !ready || !code || !seen.current) return;
      begun = true;
      starts();
      frame.send({ code });
      give();
    };
    const give = () => {
      if (over || given || !begun || !whole) return;
      given = true;
      owed++;
      const bytes = pdf!.buffer as ArrayBuffer;
      pdf = null;
      frame.send({ pdf: bytes }, [bytes]);
      look(true);
    };

    // What of it to draw: what shows, and as much again above and below (yours: as you scrolled or sized it, say)
    function look(yours: boolean): void {
      if (over || !given || !seen.current || (sizes.length && !el.clientWidth)) return;
      wide = el.clientWidth;
      const { at, height } = sheets(wide, sizes);
      const room = el.clientHeight || window.innerHeight / 2, top = el.scrollTop;
      const keep = sizes.length ? between(at, top - room, top + 2 * room) : [0, -1] as [number, number];
      const draw: Draw[] = [];
      if (sizes.length) {
        frame.element.style.height = `${height}px`;
        tall = el.clientHeight;
        for (const page of [...drawn.keys()]) if (page < keep[0] || page > keep[1]) drawn.delete(page);
        // (what shows first, then what's after it, then before)
        const [first] = between(at, top, top + room);
        for (let i = 0; i <= keep[1] - keep[0]; i++) {
          const page = first + i <= keep[1] ? first + i : first - (first + i - keep[1]);
          const width = Math.round(at[page].width * window.devicePixelRatio);
          if (drawn.get(page) !== width && !late.has(page)) draw.push([page, width]);
        }
      }
      const todo = draw.length > 0 || !count || (sized.size < count && !slow);
      const more = draw.some(([page, width]) => asked.get(page) !== width);
      if (yours && todo && (!working || more || !until)) until = performance.now() + TIME_MS;
      if (!todo) {
        // (scrolled where everything's there already: it stays a moment more)
        if (working) within(REST_MS, rest);
      } else if (working || yours) {
        const left = until - performance.now();
        if (left <= 0) return tooLate();
        within(left, tooLate);
      }
      const start = todo && (working || yours), next = `${wide} ${laid} ${keep}`;
      if (next === said && (!start || (working && !more))) return;
      said = next;
      if (start) {
        if (!working) starts();
        asked.clear();
        for (const [page, width] of draw) asked.set(page, width);
        owed += draw.length;
      }
      frame.send({ at, keep, draw, ms: start ? until - performance.now() : 0 });
    }
    const scrolled = () => look(!moved);

    const told = (data: unknown, memory?: true) => {
      if (memory) return fail("It takes too much memory to be shown here");
      const m = --owed < 0 ? null : heard(data);
      if (m?.is === "ready" && !ready) {
        ready = true;
        clearTimeout(timer);
        begin();
      } else if (m?.is === "cant") fail(m.why === LOCKED && !count ? "It has a password" : CANT);
      else if (m?.is === "pages" && !count) {
        count = Math.min(m.count, PAGES_MAX);
        owed += count;   // (their sizes)
        setPages(m.count);
      } else if (m?.is === "size" && m.page < count && !sized.has(m.page) && (sizes.length || !m.page)) {
        // (the rest as the first, till each says its own)
        if (!sizes.length) sizes = Array.from({ length: count }, () => [m.width, m.height]);
        if (!m.page || sizes[m.page][0] !== m.width || sizes[m.page][1] !== m.height) {
          laid++;
          moves();
        }
        sizes[m.page] = [m.width, m.height];
        sized.add(m.page);
        look(false);
      } else if (m?.is === "drawn" && m.page < sizes.length) {
        // (asked for since: not what's wanted now)
        if (asked.get(m.page) !== m.width) return;
        drawn.set(m.page, m.width);
        if (!any) moves();
        any = true;
        if (m.lacks) missing();
        setShows(true);
        look(false);
      } else if (m?.is === "stopped" && m.why === TOLD && ends) {
        if (!--ends) clearTimeout(answer);
      } else if (m?.is === "stopped" && m.why === LATE) {
        if (working) tooLate();
      } else fail();
    };

    const frame: Frame = makeFrame("pdf", el, told);
    const stop = read((part) => {
      if (over || whole) return;
      if (!part.ok) return fail(part.message, !!part.big);
      const { size, at, data } = part;
      if (!Number.isInteger(size) || size! < 1 || size! > BYTES_MAX || at !== had || typeof data !== "string") return fail();
      try {
        const bytes = bytesOf(data);
        (pdf ??= new Uint8Array(size!)).set(bytes, had);   // (one that doesn't fit throws)
        had += bytes.length;
      } catch {
        return fail();
      }
      whole = had === pdf.length;
      give();
    });
    const resized = new ResizeObserver(() => look(!moved && (el.clientWidth !== wide || el.clientHeight !== tall)));
    resized.observe(el);
    el.addEventListener("scroll", scrolled, { passive: true });
    seenNow.current = () => {
      if (!seen.current) return rest();
      begin();
      look(true);
    };
    within(TIME_MS, () => fail());
    drawer().then((text) => {
      code = text;
      begin();
    }, () => fail());
    return end;
  }, []);
  useLayoutEffect(() => {
    seen.current = isSeen;
    seenNow.current?.();
  }, [isSeen]);
  useLayoutEffect(() => {
    if (shows || cant) onGrew();
  }, [shows, cant]);
  if (cant) return <div class="pane-made-note">{cant}</div>;
  return (
    <>
      {shows ? null : <div class="pane-made-note">{waiting}</div>}
      <div ref={box} class={"pane-made-pdf" + (shows ? "" : " waiting")} role="region" tabIndex={shows ? 0 : -1} aria-label={`${name}, ${pages === 1 ? "1 page" : `${pages} pages`}`} />
      {shows && pages > PAGES_MAX ? <div class="pane-made-note">{`Its first ${PAGES_MAX} of ${pages.toLocaleString("en-US")} pages${otherwise}`}</div> : null}
      {shows && lacks ? <div class="pane-made-note">{`Some of it can't be shown here${pages > PAGES_MAX ? "" : otherwise}`}</div> : null}
    </>
  );
}
