// The script of a sealed frame (make.ts), ours alone: nothing anyone else made runs in it. A PDF's keeps the PDF and the
// sheets its pages are shown on, starts the worker that draws them (draw.ts) while there's something to draw, and hands
// on the numbers it says, those it may. An SVG's draws it, as a picture. What the frame's page could do besides is taken
// away first (seal.ts), as in its worker.
import { canvases, listen, now, onHidden, onReady, picture, say, script, type Working } from "./ownFrame";
import "./sealed";
import { BROKEN, heard, LATE, PAGES_MAX, PIXELS_MAX, SAYS, TOLD, type Range, type Sheet, type ToFrame } from "./sheets";

// A PDF's
let pdf: ArrayBuffer | null = null, start: ReturnType<typeof script> | null = null;
let working: Working | null = null, fed = false;   // (whether it was given the PDF)
let until = 0, late: ReturnType<typeof setTimeout> | undefined;
let count = 0, owed = 0;   // (its pages; how many drawn ones its worker may still send)
let wanted = new Map<number, number>();
const sized = new Set<number>(), shown = new Map<number, number>();
// (the page around it ends its worker when its time is up, by its own clock: this one's a little behind)
const BEHIND_MS = 1000;

// Its worker gone, whatever it's at. What's drawn stays
function end(why?: number): void {
  clearTimeout(late);
  working?.end();
  working = null;
  fed = false;
  owed = 0;
  wanted.clear();
  if (why !== undefined) say(SAYS.stopped, why);
}

function broke(): void {
  end();
  say(SAYS.cant, BROKEN);
}

function fromWorker(data: unknown): void {
  if (now() > until) return end(LATE);
  const { says, picture = null } = (data ?? {}) as { says?: unknown; picture?: unknown };
  const m = heard(says);
  if (m?.is === "drawn" && owed > 0) {
    owed--;
    if (picture !== null && !(picture instanceof ImageBitmap && picture.width <= m.width && picture.width * picture.height <= PIXELS_MAX)) return broke();
    // (not wanted any more: a later ask came as it was drawn)
    if (wanted.get(m.page) !== m.width) return picture?.close();
    wanted.delete(m.page);
    shown.set(m.page, m.width);
    canvases[m.page].show(picture);
    return say(SAYS.drawn, m.page, m.width, m.lacks);
  }
  if (picture !== null) return broke();
  if (m?.is === "pages" && !count) {
    count = Math.min(m.count, PAGES_MAX);
    return say(SAYS.pages, m.count);
  }
  if (m?.is === "size" && m.page < count && !sized.has(m.page)) {
    sized.add(m.page);
    return say(SAYS.size, m.page, m.width, m.height);
  }
  if (m?.is === "stopped" && m.why === LATE) return end(LATE);
  if (m?.is === "cant" && !count) {
    end();
    return say(SAYS.cant, m.why);
  }
  broke();
}

function draw({ at, keep: [from, to], draw, ms }: { at: readonly Sheet[]; keep: Range; draw: readonly (readonly [number, number])[]; ms: number }): void {
  at.forEach((sheet, i) => canvases[i].place(sheet));
  for (const page of [...shown.keys()]) {
    if (page >= from && page <= to) continue;
    canvases[page].show(null);
    shown.delete(page);
  }
  if (!ms || !start || !pdf) return;
  working ??= start(fromWorker);
  if (!fed) {
    fed = true;
    // (a copy: the next one is given it too)
    working.tell({ pdf, counted: count > 0, sized: [...sized] });
  }
  until = now() + ms + BEHIND_MS;
  clearTimeout(late);
  late = setTimeout(() => end(LATE), ms + BEHIND_MS);
  const still = draw.filter(([page, width]) => shown.get(page) !== width);
  wanted = new Map(still);
  owed += still.length;
  working.tell({ draw: still });
}

// An SVG's: on a canvas, by the processor alone, and it stays that picture: what the graphics card draws, all the
// windows wait for. One that may move is shown as it is, over that, if that was quick, and till it's told to stay still
const MOVES = /<(?:[\w-]+:)?(?:set|animate\w*)\b|@(?:-webkit-)?keyframes\b/i;
const QUICK_MS = 250;
let moves = false, drawn: [number, number, number] | null = null;

function load(data: string, dark: boolean): void {
  moves = MOVES.test(atob(data.slice(data.indexOf(",") + 1)));
  picture!.scheme(dark);
  picture!.load(data, (ok) => {
    const [width, height] = ok ? picture!.size() : [0, 0];
    if (heard([SAYS.picture, width, height, 0])) say(SAYS.picture, width, height, moves ? 1 : 0);
    else say(SAYS.cant, BROKEN);
  });
}

function drawPicture(width: number, height: number, dense: number): void {
  const most = Math.min(dense, Math.sqrt(PIXELS_MAX / (width * height)));
  const [w, h] = [width, height].map((n) => Math.max(1, Math.round(n * most)));
  const from = now(), on = new OffscreenCanvas(w, h), context = on.getContext("2d")!;
  picture!.drawnOn(context, w, h);
  context.getImageData(0, 0, 1, 1);   // (drawn now, not when it shows)
  if (now() - from > QUICK_MS) moves = false;
  const at = { left: 0, top: 0, width, height };
  picture!.place(moves ? at : null);
  canvases[0].place(at);
  canvases[0].show(moves ? null : on.transferToImageBitmap());
  drawn = [width, height, dense];
  say(SAYS.drawn, 0, Math.min(w, 1e5), 0);
}

onHidden(() => end());
onReady(() => say(SAYS.ready));
listen((m: ToFrame) => {
  if ("code" in m) working = (start = script(m.code))(fromWorker);
  else if ("pdf" in m) pdf = m.pdf;
  else if ("stop" in m) end(TOLD);
  else if ("at" in m) draw(m);
  else if ("picture" in m) load(m.picture, m.dark);
  else if ("dense" in m) drawPicture(m.width, m.height, m.dense);
  else if ("still" in m) {
    moves = false;
    if (drawn) drawPicture(...drawn);
  } else say(SAYS.here);
});
