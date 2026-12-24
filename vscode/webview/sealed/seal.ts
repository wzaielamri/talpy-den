// What's left to a script of ours before it takes up something anyone may have made, once and for all: to the worker
// that draws a PDF (draw.ts), whose maker could have pdf.js run code of theirs, and to the frame around it (frame.ts).
// The frame's sandbox and policy (make.ts), which hold for its worker too, already keep both from the chat, the disk and
// the network; a worker has no page, so no element, no window and no WebRTC either. This goes the other way round:
// whatever isn't listed here is removed, from the global and from what its objects inherit, anything a later Chromium
// adds with it. No worker, frame or element can be made afterwards, by any call.

// The language's own, and what pdf.js draws with
const KEEP = new Set(`
Object Function Array Number parseFloat parseInt Infinity NaN undefined Boolean String Symbol Date Promise RegExp Error
AggregateError EvalError RangeError ReferenceError SyntaxError TypeError URIError SuppressedError JSON Math Intl
ArrayBuffer Atomics Uint8Array Int8Array Uint16Array Int16Array Uint32Array Int32Array Float16Array Float32Array
Float64Array Uint8ClampedArray BigUint64Array BigInt64Array DataView Map BigInt Set Iterator WeakMap WeakSet WeakRef
Proxy Reflect FinalizationRegistry DisposableStack AsyncDisposableStack decodeURI decodeURIComponent encodeURI
encodeURIComponent escape unescape isFinite isNaN globalThis self
OffscreenCanvas OffscreenCanvasRenderingContext2D CanvasGradient CanvasPattern TextMetrics Path2D
DOMMatrix DOMMatrixReadOnly ImageData ImageBitmap createImageBitmap
ReadableStream ReadableStreamDefaultController ReadableStreamDefaultReader DecompressionStream Response
TextDecoder TextEncoder URL AbortController AbortSignal Event EventTarget MessageChannel MessageEvent MessagePort
DOMException setTimeout clearTimeout queueMicrotask structuredClone console atob btoa
`.trim().split(/\s+/));
// (a window's that can't be taken from it: nothing of a sealed frame's is reached through them but its address)
const WINDOWS = ["window", "document", "location", "top"];
const inWindow = typeof document !== "undefined";
if (inWindow) for (const name of WINDOWS) KEEP.add(name);

// Of these, only so much
const ONLY: Record<string, RegExp> = {
  // (a drawing's filter can name an address)
  OffscreenCanvasRenderingContext2D: /^(?!filter$)/,
};

const all = globalThis as unknown as Record<string, unknown>;

function strip(of: object, keep?: RegExp): void {
  for (const key of Reflect.ownKeys(of)) if (typeof key === "symbol" || !keep?.test(key)) Reflect.deleteProperty(of, key);
}

export function seal(): void {
  // (in a worker these are its classes', which are emptied below: the global's own from here on)
  for (const name of KEEP) {
    const made = Object.hasOwn(all, name) ? undefined : all[name];
    if (made !== undefined) Object.defineProperty(all, name, { value: typeof made === "function" ? made.bind(globalThis) : made, configurable: true, writable: true });
  }
  // (some have a second name: DOMMatrix is WebKitCSSMatrix too)
  const kept = new Set([...KEEP].filter((name) => !ONLY[name]).map((name) => all[name]));
  for (const name of Object.getOwnPropertyNames(all)) {
    // (its classes, and what they share out: a property of the global's own is only removed, never read)
    if (/^[A-Z]/.test(name)) {
      const made = all[name];
      if (made instanceof Object && !kept.has(made)) {
        if ("prototype" in made) strip(made.prototype as object, ONLY[name]);
        strip(made, /^prototype$/);
      }
    }
    if (!KEEP.has(name)) Reflect.deleteProperty(all, name);
  }
  strip(URL, /^(prototype|parse)$/);
  // (drawn by the processor alone, in the worker's own process: what the graphics card does, it does for every window)
  const context = OffscreenCanvas.prototype.getContext as (this: OffscreenCanvas, kind: string, more?: object) => unknown;
  Object.defineProperty(OffscreenCanvas.prototype, "getContext", {
    value(this: OffscreenCanvas, kind: unknown, more?: object) {
      return kind === "2d" ? Reflect.apply(context, this, ["2d", { ...more, willReadFrequently: true }]) : null;
    },
  });
}

// Whether that's so: nothing the global has, or inherits, that isn't listed. What takes up a PDF asks first
// (sealed.ts), so with nothing taken away nothing of it is ever read
export function isSealed(): boolean {
  if (Object.getOwnPropertyNames(all).some((name) => !KEEP.has(name))) return false;
  for (let of = Object.getPrototypeOf(all) as object | null; of && of !== EventTarget.prototype && of !== Object.prototype; of = Object.getPrototypeOf(of) as object | null)
    if (Reflect.ownKeys(of).some((key) => typeof (Reflect.getOwnPropertyDescriptor(of, key)!.value ?? all[key as string]) === "function")) return false;
  return true;
}
