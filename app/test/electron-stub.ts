// Electron, as the unit tests need it: the tests build (esbuild.mjs --tests) puts this module in electron's place, so
// app/src's modules run under plain Node. Each part records what it was asked, and a test drives what Electron would
// do (a request, a permission asked, a link clicked). smoke.test.ts runs real Electron instead.

import { EventEmitter } from "node:events";
import * as fs from "node:fs";
import * as zlib from "node:zlib";

// A Web request as protocol.handle gives one (only its url is read)
export interface StubRequest { url: string }
type Handler = (request: StubRequest) => Response | Promise<Response>;
type BeforeRequest = (details: { url: string; method: string }, callback: (response: { cancel?: boolean }) => void) => void;

// A session: its protocol handlers, its request filter and its permission handlers, as set
export class StubSession {
  readonly handlers = new Map<string, Handler>();
  beforeRequest: BeforeRequest | undefined;
  permissionRequest: ((contents: unknown, permission: string, callback: (granted: boolean) => void, details: unknown) => void) | undefined;
  permissionCheck: ((contents: unknown, permission: string, origin: string, details: unknown) => boolean) | undefined;
  devicePermission: ((details: unknown) => boolean) | undefined;
  spellChecker = true;
  spellCheckerLanguages: string[] = ["en-US"]; // (Chromium's default: the locale's)
  userAgent: { agent: string; languages?: string } | undefined;
  readonly fetched: { url: string; init?: RequestInit }[] = []; // (each fetch, as asked)
  readonly protocol = {
    handle: (scheme: string, handler: Handler) => {
      if (this.handlers.has(scheme)) throw new Error(`${scheme} is handled already`);
      this.handlers.set(scheme, handler);
    },
  };
  readonly webRequest = {
    onBeforeRequest: (listener: BeforeRequest) => {
      this.beforeRequest = listener;
    },
  };
  setPermissionRequestHandler(handler: StubSession["permissionRequest"]): void {
    this.permissionRequest = handler;
  }
  setPermissionCheckHandler(handler: StubSession["permissionCheck"]): void {
    this.permissionCheck = handler;
  }
  setDevicePermissionHandler(handler: StubSession["devicePermission"]): void {
    this.devicePermission = handler;
  }
  setSpellCheckerEnabled(on: boolean): void {
    this.spellChecker = on;
  }
  setSpellCheckerLanguages(languages: string[]): void {
    this.spellCheckerLanguages = languages;
  }
  setUserAgent(agent: string, languages?: string): void {
    this.userAgent = { agent, ...(languages === undefined ? {} : { languages }) };
  }

  // What the session's handler for scheme answers for url
  async fetch(url: string, init?: RequestInit): Promise<Response> {
    this.fetched.push({ url, ...(init ? { init } : {}) });
    const scheme = url.slice(0, url.indexOf(":"));
    const handler = this.handlers.get(scheme);
    if (!handler) throw new Error(`no handler for ${scheme}:`);
    return handler({ url, headers: new Headers(init?.headers) } as never);
  }

  // Whether the session lets a request to url go (its onBeforeRequest's answer)
  allows(url: string, method = "GET"): boolean {
    let cancel: boolean | undefined;
    this.beforeRequest?.({ url, method }, (response) => void (cancel = response.cancel));
    if (cancel === undefined) throw new Error("onBeforeRequest didn't answer");
    return !cancel;
  }
}

// A page's web contents: its events (navigation, a webview attached) and its window-open handler
export class StubContents extends EventEmitter {
  windowOpen: ((details: { url: string; disposition?: string }) => { action: "allow" | "deny" }) | undefined;
  setWindowOpenHandler(handler: StubContents["windowOpen"]): void {
    this.windowOpen = handler;
  }

  // An event of Electron's on it, as a page would cause it (details: what Electron puts on the event object itself,
  // a navigation's url), and what comes after the event: whether a listener prevented it
  prevented(event: string, details: object = {}, ...args: unknown[]): boolean {
    let prevented = false;
    this.emit(event, { ...details, preventDefault: () => void (prevented = true) }, ...args);
    return prevented;
  }
}

// (a partition's session: made at its first ask, with the options it was made with; the same one after)
const partitions = new Map<string, { session: StubSession; options?: unknown }>();
export const session = {
  defaultSession: new StubSession(),
  partitions,
  fromPartition(partition: string, options?: unknown): StubSession {
    if (!partitions.has(partition)) partitions.set(partition, { session: new StubSession(), ...(options === undefined ? {} : { options }) });
    return partitions.get(partition)!.session;
  },
};

// The app: its paths, and quit() as Electron's begins it (before-quit, then each window closed: one kept open stops it);
// window-all-closed as Electron emits it, when its last window is gone (BrowserWindow.destroy), not while it quits
class StubApp extends EventEmitter {
  isPackaged = false;
  readonly paths = new Map<string, string>();
  quits = 0; // (quit() called)
  quitting = false; // (while quit() closes the windows: no window-all-closed then, as Electron's)
  readonly commandLine = {
    switches: new Map<string, string>(), // (as the app was started with: --name=value)
    getSwitchValue(name: string): string {
      return this.switches.get(name) ?? "";
    },
  };

  setPath(name: string, value: string): void {
    this.paths.set(name, value);
  }

  getPath(name: string): string {
    return this.paths.get(name) ?? "";
  }

  quit(): void {
    this.quits++;
    this.quitting = true;
    try {
      this.emit("before-quit", { preventDefault: () => undefined });
      for (const win of BrowserWindow.made.filter((w) => !w.isDestroyed())) {
        win.close();
        if (!win.isDestroyed()) return; // (a "close" listener kept it: the quit stops there)
      }
      this.emit("will-quit", { preventDefault: () => undefined });
    } finally {
      this.quitting = false;
    }
  }
}

export const app = new StubApp();

export const protocol = {
  privileged: [] as { scheme: string; privileges?: Record<string, boolean> }[],
  registerSchemesAsPrivileged(schemes: { scheme: string; privileges?: Record<string, boolean> }[]): void {
    this.privileged.push(...schemes);
  },
};

export const shell = {
  opened: [] as string[],
  async openExternal(url: string): Promise<void> {
    this.opened.push(url);
  },
  async openPath(_path: string): Promise<string> {
    return "";
  },
  showItemInFolder(_path: string): void {},
};

export const nativeTheme = Object.assign(new EventEmitter(), { shouldUseDarkColors: false, themeSource: "system" });

export const clipboard = {
  text: "",
  readText(): string {
    return this.text;
  },
  writeText(text: string): void {
    this.text = text;
  },
};

// (each open dialog's parent window: undefined, none; a save dialog's options, and the path it answers: saveAnswer)
export const dialog = {
  parents: [] as unknown[],
  saves: [] as unknown[],
  saveAnswer: undefined as string | undefined,
  async showOpenDialog(...args: unknown[]): Promise<{ canceled: boolean; filePaths: string[] }> {
    this.parents.push(args.length > 1 ? args[0] : undefined);
    return { canceled: true, filePaths: [] };
  },
  async showSaveDialog(...args: unknown[]): Promise<{ canceled: boolean; filePath?: string }> {
    this.parents.push(args.length > 1 ? args[0] : undefined);
    this.saves.push(args.at(-1));
    return this.saveAnswer ? { canceled: false, filePath: this.saveAnswer } : { canceled: true };
  },
};

export const ipcMain = new EventEmitter();

// A window's web contents (BrowserWindow.webContents): its IPC (what its page's preload sends: fromPage), what it was
// sent, its reloads, and whether it's gone
export class StubWebContents extends StubContents {
  readonly ipc = new EventEmitter();
  url = "";
  sent: { channel: string; message: unknown }[] = [];
  reloads = 0;
  pastes = 0;
  destroyed = false;

  send(channel: string, message: unknown): void {
    this.sent.push({ channel, message });
  }

  // What was sent on channel, in order
  of(channel: string): unknown[] {
    return this.sent.filter((s) => s.channel === channel).map((s) => s.message);
  }

  reload(): void {
    this.reloads++;
  }

  // (a native paste into the page's focused field: Electron's paste editing command)
  paste(): void {
    this.pastes++;
  }

  isDestroyed(): boolean {
    return this.destroyed;
  }

  // A message from the page loaded in it (its main frame, at url), as its preload sends it; a synchronous one's answer
  fromPage(channel: string, ...args: unknown[]): unknown {
    const event: { senderFrame: { url: string; parent: null }; returnValue?: unknown } = { senderFrame: { url: this.url, parent: null } };
    this.ipc.emit(channel, event, ...args);
    return event.returnValue;
  }

  // A key pressed in the page, as before-input-event has it before the page does (keyDown, unless type says), and
  // whether a listener kept it from the page
  key(key: string, mods: { control?: boolean; shift?: boolean; alt?: boolean; meta?: boolean; type?: "keyDown" | "keyUp" } = {}): boolean {
    const code = /^[a-z]$/i.test(key) ? `Key${key.toUpperCase()}` : key;
    const input = { type: mods.type ?? "keyDown", key, code, control: !!mods.control, shift: !!mods.shift, alt: !!mods.alt, meta: !!mods.meta, isAutoRepeat: false };
    return this.prevented("before-input-event", {}, input);
  }
}

// A window: what it was made with, its state as its methods change it (and the events they fire, as Electron's do;
// focus() as the window manager does it: the window that had the focus is told it lost it first)
export class BrowserWindow extends EventEmitter {
  static made: BrowserWindow[] = [];
  static focused: BrowserWindow | null = null;
  readonly webContents = new StubWebContents();
  shown = false;
  minimized = false;
  maximized = false;
  fullScreen = false;
  destroyed = false;
  background: string | undefined;
  title: string;

  constructor(readonly options: { width?: number; height?: number; x?: number; y?: number; backgroundColor?: string; title?: string; [key: string]: unknown } = {}) {
    super();
    this.background = options.backgroundColor;
    this.title = options.title ?? "";
    BrowserWindow.made.push(this);
  }

  static getAllWindows(): BrowserWindow[] {
    return BrowserWindow.made.filter((w) => !w.isDestroyed());
  }

  static getFocusedWindow(): BrowserWindow | null {
    return BrowserWindow.focused;
  }

  setTitle(title: string): void {
    this.title = title;
  }

  getTitle(): string {
    return this.title;
  }

  isFocused(): boolean {
    return BrowserWindow.focused === this;
  }

  // Its size or place changed (by you, or the window manager)
  setBounds(bounds: { x?: number; y?: number; width?: number; height?: number }): void {
    Object.assign(this.options, bounds);
    this.emit("resize");
  }

  // Its size set (its place as it is)
  setSize(width: number, height: number): void {
    this.setBounds({ width, height });
  }

  loadURL(url: string): Promise<void> {
    this.webContents.url = url;
    return Promise.resolve();
  }

  show(): void {
    this.shown = true;
    this.emit("show");
  }

  // (shown, not focused: the window manager decides)
  showInactive(): void {
    this.shown = true;
    this.emit("show");
  }

  hide(): void {
    this.shown = false;
    this.emit("hide");
  }

  focus(): void {
    const before = BrowserWindow.focused;
    BrowserWindow.focused = this;
    if (before && before !== this) before.emit("blur");
    this.emit("focus");
  }

  minimize(): void {
    this.minimized = true;
    this.emit("minimize");
  }

  restore(): void {
    this.minimized = false;
    this.emit("restore");
  }

  isMinimized(): boolean {
    return this.minimized;
  }

  // (mapped: shown, also minimized; Electron's says so whether or not the window manager shows it)
  isVisible(): boolean {
    return this.shown && !this.destroyed;
  }

  isMaximized(): boolean {
    return this.maximized;
  }

  // (as the window manager does it: the window maximized or not, and told)
  maximize(): void {
    if (this.maximized) return;
    this.maximized = true;
    this.emit("maximize");
  }

  unmaximize(): void {
    if (!this.maximized) return;
    this.maximized = false;
    this.emit("unmaximize");
  }

  // (its content's place and size: the window's, as a window with no frame has it)
  getContentBounds(): { x: number; y: number; width: number; height: number } {
    return this.getNormalBounds();
  }

  isFullScreen(): boolean {
    return this.fullScreen;
  }

  isDestroyed(): boolean {
    return this.destroyed;
  }

  setBackgroundColor(color: string): void {
    this.background = color;
  }

  getNormalBounds(): { x: number; y: number; width: number; height: number } {
    const { x = 0, y = 0, width = 800, height = 600 } = this.options;
    return { x, y, width, height };
  }

  // (as Electron's: a "close" listener can keep it open; destroy() closes it all the same)
  close(): void {
    if (this.destroyed) return;
    let kept = false;
    this.emit("close", { preventDefault: () => void (kept = true) });
    if (!kept) this.destroy();
  }

  destroy(): void {
    if (this.destroyed) return;
    if (BrowserWindow.focused === this) {
      BrowserWindow.focused = null;
      this.emit("blur");
    }
    this.destroyed = true;
    this.webContents.destroyed = true;
    this.emit("closed");
    // (the app's last window gone, not as the app quits: Electron's window-all-closed)
    if (!app.quitting && BrowserWindow.made.every((w) => w.isDestroyed())) app.emit("window-all-closed");
  }
}

type Rect = { x: number; y: number; width: number; height: number };
export const screen = {
  displays: [{ workArea: { x: 0, y: 0, width: 1920, height: 1080 } }],
  cursor: { x: 0, y: 0 }, // (the pointer, on the screen)
  getCursorScreenPoint(): { x: number; y: number } {
    return { ...this.cursor };
  },
  getAllDisplays(): { workArea: Rect }[] {
    return this.displays;
  },
  // (as Electron's: the display the rect overlaps most, else the first)
  getDisplayMatching(r: Rect): { workArea: Rect } {
    const overlap = ({ workArea: a }: { workArea: Rect }) =>
      Math.max(0, Math.min(r.x + r.width, a.x + a.width) - Math.max(r.x, a.x)) * Math.max(0, Math.min(r.y + r.height, a.y + a.height) - Math.max(r.y, a.y));
    return [...this.displays].sort((a, b) => overlap(b) - overlap(a))[0];
  },
};

// An image's pixels, as Electron's bitmap has them: BGRA, each colour premultiplied by its alpha
export interface StubPixels { bitmap: Buffer; width: number; height: number }

// An image as nativeImage reads it from a file: its path, empty when there's no file there, and the representations
// added for other scales (from: the file of the image whose data URL it was given; image: that image). Its pixels: one,
// white and opaque, unless it has its own (made from a bitmap, or read while nativeImage.realPixels is on)
export class StubImage {
  readonly representations: { scaleFactor: number; from: string; image?: StubImage }[] = [];
  constructor(readonly path: string, private readonly empty: boolean, readonly pixels?: StubPixels) {}
  isEmpty(): boolean {
    return this.empty;
  }
  getSize(): { width: number; height: number } {
    if (this.pixels) return { width: this.pixels.width, height: this.pixels.height };
    return this.empty ? { width: 0, height: 0 } : { width: 1, height: 1 };
  }
  // (as Electron gives a bitmap: BGRA; nativeImage.createFromBitmap names the image it makes from it after this one,
  // and its colour)
  toBitmap(): Buffer {
    bitmapOf = this.path;
    return this.pixels ? Buffer.from(this.pixels.bitmap) : Buffer.from([255, 255, 255, 255]);
  }
  toDataURL(): string {
    const url = `data:image/png;stub,${this.path}`;
    dataUrls.set(url, this);
    return url;
  }
  addRepresentation(o: { scaleFactor?: number; dataURL?: string }): void {
    const image = dataUrls.get(o.dataURL ?? "");
    this.representations.push({ scaleFactor: o.scaleFactor ?? 1, from: (o.dataURL ?? "").replace(/^data:image\/png;stub,/, ""), ...(image ? { image } : {}) });
  }
}

let bitmapOf = ""; // (the image whose bitmap was taken last)
const dataUrls = new Map<string, StubImage>(); // (the images by the data URLs they gave: the last one for each)

// A PNG's pixels as Electron's bitmap has them (8-bit RGBA, not interlaced: as trayIcons.mjs's canvas writes them)
function pngPixels(file: string): StubPixels {
  const png = fs.readFileSync(file);
  const [width, height] = [png.readUInt32BE(16), png.readUInt32BE(20)];
  if (png[24] !== 8 || png[25] !== 6 || png[28] !== 0) throw new Error(`${file}: not an 8-bit RGBA PNG`);
  const chunks: Buffer[] = [];
  for (let at = 8; at < png.length;) {
    const length = png.readUInt32BE(at);
    if (png.toString("latin1", at + 4, at + 8) === "IDAT") chunks.push(png.subarray(at + 8, at + 8 + length));
    at += 12 + length;
  }
  const raw = zlib.inflateSync(Buffer.concat(chunks));
  const stride = width * 4;
  const bitmap = Buffer.alloc(stride * height);
  let before = Buffer.alloc(stride);
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)];
    const row = Buffer.from(raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1)));
    for (let x = 0; x < stride; x++) {
      const left = x >= 4 ? row[x - 4] : 0;
      const up = before[x];
      const corner = x >= 4 ? before[x - 4] : 0;
      const p = left + up - corner;
      const nearest = Math.abs(p - left) <= Math.abs(p - up) && Math.abs(p - left) <= Math.abs(p - corner) ? left
        : Math.abs(p - up) <= Math.abs(p - corner) ? up : corner;
      row[x] = (row[x] + [0, left, up, (left + up) >> 1, nearest][filter]) & 255;
    }
    for (let x = 0; x < width; x++) {
      const [r, g, b, a] = row.subarray(x * 4, x * 4 + 4);
      bitmap.set([Math.round((b * a) / 255), Math.round((g * a) / 255), Math.round((r * a) / 255), a], y * stride + x * 4);
    }
    before = row;
  }
  return { bitmap, width, height };
}

export const nativeImage = {
  realPixels: false, // (a test that reads the pixels turns it on: the images read from files have theirs then)
  // An image made from a bitmap: named "<the image the bitmap was taken from> <its first pixel's colour>", its pixels
  // the bitmap's
  createFromBitmap(bitmap: Buffer, o: { width: number; height: number; scaleFactor?: number }): StubImage {
    const hex = [bitmap[2], bitmap[1], bitmap[0]].map((c) => c.toString(16).padStart(2, "0")).join("");
    return new StubImage(`${bitmapOf} #${hex}`, false, { bitmap: Buffer.from(bitmap), width: o.width, height: o.height });
  },
  createFromPath(file: string): StubImage {
    let empty = true;
    try {
      empty = !fs.statSync(file).isFile();
    } catch {
      // (no file: an empty image, as Electron's)
    }
    return new StubImage(file, empty, !empty && nativeImage.realPixels ? pngPixels(file) : undefined);
  },
};

// A menu as Menu.buildFromTemplate makes it: its items, as given
export interface StubMenuItem { label?: string; type?: string; click?: () => void; [key: string]: unknown }
export class StubMenu {
  constructor(readonly items: StubMenuItem[]) {}
  // The labels of its items, a separator as "-"
  labels(): string[] {
    return this.items.map((i) => (i.type === "separator" ? "-" : i.label ?? ""));
  }
  // Its item labelled label, clicked
  click(label: string): void {
    const item = this.items.find((i) => i.label === label);
    if (!item?.click) throw new Error(`no item ${label}`);
    item.click();
  }
}

export const Menu = {
  application: undefined as StubMenu | null | undefined,
  buildFromTemplate(template: StubMenuItem[]): StubMenu {
    return new StubMenu(template.map((i) => ({ ...i })));
  },
  setApplicationMenu(menu: StubMenu | null): void {
    this.application = menu;
  },
};

// A tray icon: its image, tooltip and menu as set (each setContextMenu counted), clicked as the panel would
export class Tray extends EventEmitter {
  static made: Tray[] = [];
  image: StubImage;
  tooltip = "";
  menu: StubMenu | null = null;
  menus = 0; // (setContextMenu called)
  images = 0; // (setImage called)
  destroyed = false;

  constructor(image: StubImage) {
    super();
    this.image = image;
    Tray.made.push(this);
  }

  setImage(image: StubImage): void {
    this.image = image;
    this.images++;
  }

  setToolTip(text: string): void {
    this.tooltip = text;
  }

  setContextMenu(menu: StubMenu | null): void {
    this.menu = menu;
    this.menus++;
  }

  destroy(): void {
    this.destroyed = true;
  }

  isDestroyed(): boolean {
    return this.destroyed;
  }
}
