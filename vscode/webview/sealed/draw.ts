// The script of the worker that draws a PDF (dist/pdfText.js; frame.ts starts it): Mozilla's pdf.js, which draws the
// pages asked for, and nothing else of a PDF: no text to select, no links, forms to fill in, scripts, attachments, nor
// fonts or tables from anywhere. pdf.js and its worker's half both run here: a worker has no page to reach, and its
// policy, the frame's, lets it load nothing.
// First what a worker can do besides is taken away (seal.ts); pdf.js is loaded into what's left, or not at all.
import { listen, say } from "./ownWorker";
import "./sealed";
import { AnnotationMode, getDocument, type PDFDocumentProxy, type PDFPageProxy, type RenderTask } from "pdfjs-dist";
import { WorkerMessageHandler } from "pdfjs-dist/build/pdf.worker.mjs";
import { BROKEN, LATE, LOCKED, PAGES_MAX, PIXELS_MAX, SAYS, type Draw } from "./sheets";

// (the next turn, with what came meanwhile heard first: pdf.js draws a page a slice at a time, each in a frame of the
// screen's, and there's none for a worker nobody sees draw)
const turns = new MessageChannel();
let next: (() => void)[] = [];
turns.port1.onmessage = () => {
  const now = next;
  next = [];
  for (const f of now) f();
};
const later = (f: () => void) => {
  if (next.push(f) === 1) turns.port2.postMessage(0);
};
const own = globalThis as unknown as { pdfjsWorker: unknown; requestAnimationFrame: (f: (at: number) => void) => number };
own.pdfjsWorker = { WorkerMessageHandler };
own.requestAnimationFrame = (f) => {
  later(() => f(0));
  return 0;
};

// (what pdf.js draws on along the way, and the filters it would make as elements: none, it works those out itself then)
const context = (canvas: OffscreenCanvas, alpha = true) => canvas.getContext("2d", { alpha })!;
class Canvases {
  create(width: number, height: number) {
    const canvas = new OffscreenCanvas(width, height);
    return { canvas, context: context(canvas) };
  }
  reset(made: { canvas: OffscreenCanvas }, width: number, height: number): void {
    Object.assign(made.canvas, { width, height });
  }
  destroy(made: { canvas: OffscreenCanvas | null; context: unknown }): void {
    if (made.canvas) made.canvas.width = made.canvas.height = 0;
    made.canvas = made.context = null;
  }
  getNoAlphaContext = (canvas: OffscreenCanvas) => context(canvas, false);
}
class Filters {
  constructor() {
    return new Proxy({}, { get: (_, name) => () => (name === "destroy" ? undefined : "none") });
  }
}

let doc: PDFDocumentProxy | null = null;
let count = 0;
let wanted: Draw[] = [];   // (still to draw, the first wanted first)
let sized = new Set<number>();
let busy = false;
let drawing: { at: Draw; task: RenderTask | null } | null = null;
// The most the pictures of a page may take together, read (one alone: maxImageSize). pdf.js keeps them all till it's drawn:
// a small PDF can name any number, each of them large. With more, this worker says its time is up: the page is let be
const PICTURES_MAX = 3 << 27;
let pictures = 0;

function counted(sheet: PDFPageProxy): PDFPageProxy {
  const { objs } = sheet as unknown as { objs: { resolve(id: string, made?: { bitmap?: ImageBitmap; data?: { byteLength?: number } } | null): void } };
  if (Object.hasOwn(objs, "resolve")) return sheet;
  const resolve = objs.resolve.bind(objs);
  objs.resolve = (id, made) => {
    pictures += made?.bitmap ? 4 * made.bitmap.width * made.bitmap.height : made?.data?.byteLength ?? 0;
    if (pictures > PICTURES_MAX) say([SAYS.stopped, LATE]);
    resolve(id, made);
  };
  return sheet;
}

async function open(pdf: ArrayBuffer, counted: boolean): Promise<void> {
  try {
    doc = await getDocument({
      data: new Uint8Array(pdf),
      verbosity: 0,
      stopAtErrors: false,
      useWorkerFetch: false,
      useWasm: false,
      enableXfa: false,
      // (its fonts drawn as shapes, never given to the browser; one it doesn't have in it: the browser's own like it)
      disableFontFace: true,
      useSystemFonts: false,
      isImageDecoderSupported: false,
      CanvasFactory: Canvases,
      FilterFactory: Filters,
      disableWorkerRendering: true,
      maxImageSize: 1 << 26,
      canvasMaxAreaInBytes: 1 << 28,
    } as Parameters<typeof getDocument>[0]).promise;
  } catch (e) {
    say([SAYS.cant, (e as Error | null)?.name === "PasswordException" ? LOCKED : BROKEN]);
    return;
  }
  count = Math.min(doc.numPages, PAGES_MAX);
  if (!counted) say([SAYS.pages, doc.numPages]);
  void work();
}

// A page's size said (once; one that can't be read: a blank sheet, as large as most)
async function size(page: number): Promise<void> {
  sized.add(page);
  let [width, height] = [612, 792];
  try {
    const v = (await doc!.getPage(page + 1)).getViewport({ scale: 1 });
    if (v.width >= 0.01 && v.height >= 0.01 && v.width <= 1e6 && v.height <= 1e6) [width, height] = [v.width, v.height];
  } catch {
    // (blank)
  }
  say([SAYS.size, page, width, height]);
}

// The pages wanted, then the sizes of those that weren't yet: where all the others go
async function work(): Promise<void> {
  if (busy || !doc) return;
  busy = true;
  for (;;) {
    const at = sized.has(0) && wanted.find(([page]) => page < count);
    if (at) {
      wanted = wanted.filter((w) => w !== at);
      if (!sized.has(at[0])) await size(at[0]);
      await draw(at);
    } else {
      let page = 0;
      while (page < count && sized.has(page)) page++;
      if (page >= count) break;
      await size(page);
    }
    await new Promise<void>(later);
  }
  busy = false;
}

// Whether something of a page isn't on it: a picture (null) or a font (what went wrong, as text) pdf.js couldn't read,
// for one of its files Talpy Den doesn't have (JPEG 2000, fax and JBIG2 pictures; Asian text whose font isn't in the PDF)
function lacking(sheet: PDFPageProxy): boolean {
  const { objs, commonObjs } = sheet as unknown as Record<"objs" | "commonObjs", Iterable<[string, unknown]>>;
  return [...objs].some(([, made]) => made === null) || [...commonObjs].some(([, made]) => typeof made === "string");
}

async function draw(at: Draw): Promise<void> {
  const [page, width] = at;
  const now = (drawing = { at, task: null as RenderTask | null });
  let picture: ImageBitmap | null = null, lacks = true;
  try {
    pictures = 0;
    const sheet = counted(await doc!.getPage(page + 1));
    const { width: w, height: h } = sheet.getViewport({ scale: 1 });
    const viewport = sheet.getViewport({ scale: Math.min(width / w, Math.sqrt(PIXELS_MAX / (w * h))) });
    const canvas = new OffscreenCanvas(Math.max(1, Math.floor(viewport.width)), Math.max(1, Math.floor(viewport.height)));
    now.task = sheet.render({
      canvas: null,
      canvasContext: context(canvas, false) as unknown as CanvasRenderingContext2D,
      viewport,
      // (what a form holds and what's marked on the page: drawn with it, a picture like the rest)
      annotationMode: AnnotationMode.ENABLE,
    });
    if (drawing !== now) now.task.cancel();
    await now.task.promise;
    picture = canvas.transferToImageBitmap();
    lacks = lacking(sheet);
    sheet.cleanup();
  } catch (e) {
    // (not wanted any more; or it can't be drawn, and stays blank)
    if ((e as Error | null)?.name === "RenderingCancelledException") return;
  } finally {
    if (drawing === now) drawing = null;
  }
  say([SAYS.drawn, page, width, lacks ? 1 : 0], picture);
}

listen((m) => {
  if ("pdf" in m) {
    sized = new Set(m.sized);
    void open(m.pdf, m.counted);
    return;
  }
  wanted = m.draw;
  const now = drawing;
  if (now) {
    const same = wanted.find(([page, width]) => page === now.at[0] && width === now.at[1]);
    if (same) wanted = wanted.filter((w) => w !== same);
    else {
      drawing = null;
      now.task?.cancel();
    }
  }
  void work();
});
