// What a sealed frame keeps of its page for itself, taken before the rest is taken away (seal.ts): what it came with
// (make.ts: a PDF's sheets, or a picture and what it's drawn on), the way to start the worker that draws a PDF, and to
// the chat around it, a port that's handed to it as it loads.
import { seal } from "./seal";
import { type Sheet, type ToFrame, WIDE } from "./sheets";

// (its script goes from its page first: in VS Code it came with the nonce of the page around it)
document.currentScript?.remove();

const around = window.parent;
let port: MessagePort | null = null;
export const say = (...says: number[]) => port?.postMessage(says);
export function listen(told: (m: ToFrame) => void): void {
  window.addEventListener("message", (e) => {
    if (e.source !== around || port || !e.ports[0]) return;
    port = e.ports[0];
    port.onmessage = (m) => told(m.data as ToFrame);
    ready();
  });
}
let ready: () => void;
export const onReady = (f: () => void) => (ready = f);

export const now = performance.now.bind(performance);
const hidden = Object.getOwnPropertyDescriptor(Document.prototype, "hidden")!.get!;
export function onHidden(f: () => void): void {
  document.addEventListener("visibilitychange", () => {
    if (Reflect.apply(hidden, document, [])) f();
  });
}

// A worker of this script, its messages to told
const Work = Worker, { postMessage: tell, terminate } = Worker.prototype, Text = Blob;
const address = URL.createObjectURL.bind(URL);
export interface Working { tell(m: object, give?: Transferable[]): void; end(): void }
export function script(code: string): (told: (data: unknown) => void) => Working {
  const at = address(new Text([code], { type: "text/javascript" }));
  return (told) => {
    const worker = new Work(at);
    let over = false;
    // (null: it didn't start, or it broke)
    const said = (e: Event) => {
      if (!over) told(e.type === "message" ? (e as MessageEvent).data : null);
    };
    for (const type of ["message", "messageerror", "error"]) worker.addEventListener(type, said);
    return {
      tell: (m, give = []) => Reflect.apply(tell, worker, [m, give]),
      end() {
        over = true;
        Reflect.apply(terminate, worker, []);
      },
    };
  };
}

const { setProperty } = CSSStyleDeclaration.prototype, { transferFromImageBitmap } = ImageBitmapRenderingContext.prototype;
const styled = (of: ElementCSSInlineStyle) => {
  const style = of.style;
  return (values: Record<string, string | number>) => {
    for (const [name, value] of Object.entries(values)) Reflect.apply(setProperty, style, [name, typeof value === "number" ? `${value}px` : value]);
  };
};
const placed = (set: ReturnType<typeof styled>) => ({ left, top, width, height }: Sheet) => set({ display: "block", position: "absolute", left, top, width, height });
export const canvases = Array.from(document.querySelectorAll("canvas"), (canvas) => {
  const on = canvas.getContext("bitmaprenderer")!;
  return { place: placed(styled(canvas)), show: (picture: ImageBitmap | null) => Reflect.apply(transferFromImageBitmap, on, [picture]) as void };
});

// An SVG's (none in a PDF's frame), in a box as wide as any chat
const img = document.querySelector("img");
const src = Object.getOwnPropertyDescriptor(HTMLImageElement.prototype, "src")!.set!;
const box = Element.prototype.getBoundingClientRect;
const [wide, high] = ["width", "height"].map((of) => Object.getOwnPropertyDescriptor(DOMRectReadOnly.prototype, of)!.get!);
const root = styled(document.documentElement), body = styled(document.body);
if (img) {
  root({ overflow: "hidden" });
  body({ margin: 0, width: WIDE });
}
const styles = img && styled(img);
export const picture = img && styles && {
  // (as light or dark as the chat: an SVG can look at that, and what's behind a frame shows only through one that's so)
  scheme: (dark: boolean) => root({ "color-scheme": dark ? "dark" : "light" }),
  load(data: string, told: (ok: boolean) => void) {
    styles({ display: "block", visibility: "hidden" });
    img.addEventListener("load", () => told(true));
    img.addEventListener("error", () => told(false));
    Reflect.apply(src, img, [data]);
  },
  size() {
    const at = Reflect.apply(box, img, []);
    return [wide, high].map((of) => Reflect.apply(of, at, []) as number);
  },
  drawnOn: (to: OffscreenCanvasRenderingContext2D, width: number, height: number) => to.drawImage(img, 0, 0, width, height),
  place(at: Sheet | null) {
    if (at) placed(styles)(at);
    styles({ visibility: at ? "visible" : "hidden" });
  },
};

seal();
