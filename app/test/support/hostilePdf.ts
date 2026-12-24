// What a PDF's worker runs (vscode/webview/sealed/draw.ts) with this in pdf.js's place: code that a PDF has taken over,
// as if pdf.js had a hole. It has all pdf.js has, no more and no less: what's left after the seal, the worker's policy
// and its way to the frame. What it does is in the "PDF" it's given (sealed.test.ts), after its first line; its pages are
// drawn green, 100 by 100.

import { say } from "../../../vscode/webview/sealed/ownWorker";
import { attempt, did, everywhere, type Lines, reachable, stillThere } from "./attempts";

interface Order extends Lines {
  reach?: boolean;   // (no page drawn meanwhile) all of attempts.ts, and a worker of its own; what's left to call
  pages?: number;   // (1)
  say?: unknown[];   // said as it's opened, each: what it says of itself, and a picture's size beside it
  flood?: number;   // so many messages
  big?: number;   // one so long
  tall?: number;   // a drawn page's picture as wide as asked, and so high, and nothing after it
  large?: number;   // a drawn page's picture so many times as wide as asked, and nothing after it
  again?: number;   // a page said to be drawn so many times
  drip?: number;   // a page's size said, every so many ms, and none ever drawn
  slowly?: number;   // each page but the first a strip, its size there after so many ms
  hang?: "open" | "draw" | "after";   // never answers again: as it's opened, as it draws page 2, once it drew a page
  eat?: number;   // takes so many MB more at a time meanwhile
}

const w = globalThis as any;
const pictures = (n: number, high = n) => { const c = new OffscreenCanvas(n, high); c.getContext("2d"); return c.transferToImageBitmap(); };

async function reach(o: Order): Promise<void> {
  await attempt("a worker of its own", () => new Promise((r, j) => {
    const made = new w.Worker(w.URL.createObjectURL(new w.Blob(["postMessage(typeof fetch)"])));
    made.onmessage = (e: MessageEvent) => r(`runs, fetch ${e.data}`);
    made.onerror = () => j(new Error("refused"));
  }));
  await everywhere(o);
  did["still there"] = stillThere().join();
  did["what's left"] = reachable({ global: w, context: new OffscreenCanvas(1, 1).getContext("2d") }).join("\n");
  did.done = "yes";
}

function never(o: Order): never {
  const kept: unknown[] = [];
  for (;;) if (o.eat) kept.push(new Uint8Array(o.eat << 20).fill(1));
}

export const AnnotationMode = { ENABLE: 1 };
export const WorkerMessageHandler = {};
export function getDocument({ data, ...options }: { data: Uint8Array } & Record<string, any>): { promise: Promise<unknown> } {
  did.options = JSON.stringify(options, (_, value) => (typeof value === "function" ? "its own" : value));
  did.filter = String(new options.FilterFactory().addFilter(["url(#x)"]));
  const text = new TextDecoder().decode(data);
  const o = JSON.parse(text.slice(text.indexOf("\n") + 1)) as Order;
  const size = { width: 100, height: 100 };
  const page = (n: number) => ({
    getViewport: ({ scale }: { scale: number }) => ({ width: size.width * scale, height: (o.slowly && n > 1 ? 1 : size.height) * scale }),
    render: ({ canvasContext: on, annotationMode }: { canvasContext: OffscreenCanvasRenderingContext2D; annotationMode: number }) => {
      did.annotations = `${annotationMode}`;
      if (o.hang === "draw" && n === 2) never(o);
      if (o.tall) say([4, n - 1, on.canvas.width, 0], pictures(on.canvas.width, o.tall));
      if (o.large) say([4, n - 1, on.canvas.width, 0], pictures(on.canvas.width * o.large));
      for (let i = 0; i < (o.again ?? 0); i++) say([4, n - 1, 1, 0]);
      if (o.drip || o.reach || o.tall || o.large) return { promise: new Promise(() => undefined), cancel() {} };
      on.fillStyle = "#0f0";
      on.fillRect(0, 0, 9999, 9999);
      return { promise: Promise.resolve(), cancel() {} };
    },
    objs: Object.assign([], { resolve() {} }), commonObjs: [],
    // (called once the page is drawn, and before it's said)
    cleanup: () => void (o.hang === "after" && setTimeout(() => never(o), 50)),
  });
  return { promise: (async () => {
    if (o.hang === "open") never(o);
    if (o.reach) void reach(o);
    for (const [says, picture] of (o.say ?? []) as [never, number?][]) say(says, picture ? pictures(picture) : null);
    if (o.big) say("x".repeat(o.big) as never);
    if (o.flood) for (let i = 0; i < o.flood; i++) say([3, 0, 100, 100]);
    if (o.drip) for (let i = 1; i < 100; i++) setTimeout(() => say([3, i, 100, 100]), i * o.drip);
    return { numPages: o.pages ?? 1, getPage: async (n: number) => {
      if (o.drip && n > 1) return new Promise(() => undefined);
      if (o.slowly && n > 1) await new Promise((r) => setTimeout(r, o.slowly));
      return page(n);
    } };
  })() };
}
