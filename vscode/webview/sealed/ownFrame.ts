// What a sealed frame keeps of its page for itself, taken before the rest is taken away (seal.ts): what it came with
// (make.ts: a picture and what it's drawn on), and to the chat around it, a port that's handed to it as it loads.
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

const { setProperty } = CSSStyleDeclaration.prototype, { transferFromImageBitmap } = ImageBitmapRenderingContext.prototype;
const styled = (of: ElementCSSInlineStyle) => {
  const style = of.style;
  return (values: Record<string, string | number>) => {
    for (const [name, value] of Object.entries(values)) Reflect.apply(setProperty, style, [name, typeof value === "number" ? `${value}px` : value]);
  };
};
const placed = (set: ReturnType<typeof styled>) => ({ left, top, width, height }: Sheet) => set({ display: "block", position: "absolute", left, top, width, height });
const sheet = document.querySelector("canvas")!, on = sheet.getContext("bitmaprenderer")!;
export const canvas = { place: placed(styled(sheet)), show: (picture: ImageBitmap | null) => Reflect.apply(transferFromImageBitmap, on, [picture]) as void };

// (in a box as wide as any chat)
const img = document.querySelector("img")!;
const src = Object.getOwnPropertyDescriptor(HTMLImageElement.prototype, "src")!.set!;
const box = Element.prototype.getBoundingClientRect;
const [wide, high] = ["width", "height"].map((of) => Object.getOwnPropertyDescriptor(DOMRectReadOnly.prototype, of)!.get!);
const root = styled(document.documentElement), styles = styled(img);
root({ overflow: "hidden" });
styled(document.body)({ margin: 0, width: WIDE });
export const picture = {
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
