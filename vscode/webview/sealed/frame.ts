// The script of a sealed frame (make.ts), ours alone: nothing anyone else made runs in it. It draws an SVG, as a picture.
// What its page could do besides is taken away first (seal.ts).
import { canvas, listen, now, onReady, picture, say } from "./ownFrame";
import "./sealed";
import { heard, PIXELS_MAX, SAYS, type ToFrame } from "./sheets";

// On a canvas, by the processor alone, and it stays that picture: what the graphics card draws, all the windows wait for.
// One that may move is shown as it is, over that, if that was quick, and till it's told to stay still
const MOVES = /<(?:[\w-]+:)?(?:set|animate\w*)\b|@(?:-webkit-)?keyframes\b/i;
const QUICK_MS = 250;
let moves = false, drawn: [number, number, number] | null = null;

function load(data: string, dark: boolean): void {
  moves = MOVES.test(atob(data.slice(data.indexOf(",") + 1)));
  picture.scheme(dark);
  picture.load(data, (ok) => {
    const [width, height] = ok ? picture.size() : [0, 0];
    if (heard([SAYS.picture, width, height, 0])) say(SAYS.picture, width, height, moves ? 1 : 0);
    else say(SAYS.cant);
  });
}

function drawPicture(width: number, height: number, dense: number): void {
  const most = Math.min(dense, Math.sqrt(PIXELS_MAX / (width * height)));
  const [w, h] = [width, height].map((n) => Math.max(1, Math.round(n * most)));
  const from = now(), on = new OffscreenCanvas(w, h), context = on.getContext("2d")!;
  picture.drawnOn(context, w, h);
  context.getImageData(0, 0, 1, 1);   // (drawn now, not when it shows)
  if (now() - from > QUICK_MS) moves = false;
  const at = { left: 0, top: 0, width, height };
  picture.place(moves ? at : null);
  canvas.place(at);
  canvas.show(moves ? null : on.transferToImageBitmap());
  drawn = [width, height, dense];
  say(SAYS.drawn);
}

onReady(() => say(SAYS.ready));
listen((m: ToFrame) => {
  if ("picture" in m) load(m.picture, m.dark);
  else if ("dense" in m) drawPicture(m.width, m.height, m.dense);
  else if ("still" in m) {
    moves = false;
    if (drawn) drawPicture(...drawn);
  } else say(SAYS.here);
});
