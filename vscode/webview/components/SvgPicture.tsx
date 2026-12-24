// An SVG a chat made, under its line in Talpy Chat (MadeLine.tsx): a picture as any other, but a few lines of one can
// take all the time and memory there is to draw. So it's drawn in a frame of its own (sealed/), as an <img> of its data
// there, on a canvas; it has a moment for that, and a line says so when it's too heavy. One that moves is asked now and
// then, while it's looked at, whether it still answers, and stays still once the chat's own frames come late with it.
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { makeFrame } from "../sealed/make";
import { heard, WIDE } from "../sealed/sheets";
import { useSeen } from "../util/useSeen";

export const isSvg = (src: string) => src.startsWith("data:image/svg+xml");

// How long it may take to be there; to be drawn again, or to answer; and how often one that moves is asked
const TIME_MS = 8_000;
const ANSWER_MS = 5_000;
const ASK_MS = 3_000;
// (two frames of the chat's page, twice in a row)
const FRAMES_MS = 700;

const dark = () => {
  const scheme = getComputedStyle(document.documentElement).colorScheme;
  return /dark/.test(scheme) && (!/light/.test(scheme) || matchMedia("(prefers-color-scheme: dark)").matches);
};

export function SvgPicture({ src, name, viewer, onGrew, onClick }: {
  src: string;   // (its data: URL)
  name: string;
  viewer: string;   // (how else to see it, "": nothing to say)
  onGrew: () => void;
  onClick?: () => void;
}) {
  const box = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState<{ width: number; height: number } | null>(null);
  const [shows, setShows] = useState(false);
  const [cant, setCant] = useState("");
  const isSeen = useSeen();
  const seen = useRef(isSeen);
  const seenNow = useRef<() => void>();
  // (not drawn while nobody sees it: begun again once someone does)
  const begins = isSeen || shows;
  useEffect(() => {
    if (!begins) return undefined;
    const el = box.current!;
    let over = false, owed = 1, begun = false, known = false, moves = false, there = false;   // (owed: the messages it may still send)
    let to: { width: number; height: number } | null = null, asked: object | null = null;   // (its size here, the one it's drawn at)
    let timer: ReturnType<typeof setTimeout> | undefined, late = 0;
    const end = () => {
      over = true;
      clearTimeout(timer);
      sized.disconnect();
      seenNow.current = undefined;
      frame.close();
    };
    const fail = (why: string) => {
      if (over) return;
      end();
      setCant(why + (viewer ? `: ${viewer}` : ""));
    };
    const within = (ms: number, then = () => fail("It takes too long to draw here")) => {
      clearTimeout(timer);
      timer = setTimeout(then, ms);
    };
    const draw = () => {
      if (over || asked || !to) return;
      asked = to;
      owed++;
      if (there) within(ANSWER_MS);
      frame.draws(true);
      frame.send({ ...to, dense: window.devicePixelRatio });
    };
    const ask = () => {
      if (over || asked) return;
      clearTimeout(timer);
      if (!moves || !seen.current) return frame.draws(false);
      frame.draws(true);
      within(ASK_MS, () => {
        owed++;
        frame.send({ here: true });
        within(ANSWER_MS);
        const from = performance.now();
        requestAnimationFrame(() => requestAnimationFrame(() => {
          if (over || !seen.current) return;
          late = performance.now() - from > FRAMES_MS ? late + 1 : 0;
          if (late < 2) return;
          moves = false;
          owed++;
          asked = to;
          frame.send({ still: true });
        }));
      });
    };
    const frame = makeFrame("picture", el, (data, memory) => {
      if (memory) return fail("It takes too much memory to be shown here");
      const m = --owed < 0 ? null : heard(data);
      if (m?.is === "ready" && !begun) {
        begun = true;
        owed++;
        const scheme = dark();
        frame.element.style.colorScheme = scheme ? "dark" : "light";
        frame.send({ picture: src, dark: scheme });
      } else if (m?.is === "picture" && begun && !known) {
        known = true;
        moves = m.moves === 1;
        setSize({ width: m.width, height: m.height });
      } else if (m?.is === "drawn" && asked) {
        const same = asked === to;
        asked = null;
        there = true;
        setShows(true);
        if (same) ask();
        else draw();
      } else if (m?.is === "here" && there) ask();
      else fail("It can't be shown here");
    });
    const sized = new ResizeObserver(([{ contentRect: { width, height } }]) => {
      if (!width || !height || (to && to.width === width && to.height === height)) return;
      to = { width, height };
      draw();
    });
    sized.observe(el);
    frame.draws(true);
    within(TIME_MS);
    seenNow.current = () => {
      if (there) ask();
    };
    return end;
  }, [src, begins]);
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
      {shows ? null : <div class="pane-made-note">Reading it…</div>}
      <div class={"pane-made-svg" + (shows ? "" : " waiting")}>
        <div ref={box} class={"pane-made-pic framed" + (size?.width === WIDE ? " wide" : "")} role="img" aria-label={name} onClick={onClick}
          style={size ? { "--pic-width": `${size.width}px`, "--pic-ratio": size.width / size.height } : { height: 0 }} />
      </div>
    </>
  );
}
