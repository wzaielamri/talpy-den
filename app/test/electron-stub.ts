// Electron, as the unit tests need it: the tests build (esbuild.mjs --tests) puts this module in electron's place, so
// app/src's modules run under plain Node. Each part records what it was asked, and a test drives what Electron would
// do (a request, a permission asked, a link clicked). smoke.test.ts runs real Electron instead.

import { EventEmitter } from "node:events";

// A Web request as protocol.handle gives one (only its url is read)
export interface StubRequest { url: string }
type Handler = (request: StubRequest) => Response | Promise<Response>;
type BeforeRequest = (details: { url: string }, callback: (response: { cancel?: boolean }) => void) => void;

// A session: its protocol handlers, its request filter and its permission handlers, as set
export class StubSession {
  readonly handlers = new Map<string, Handler>();
  beforeRequest: BeforeRequest | undefined;
  permissionRequest: ((contents: unknown, permission: string, callback: (granted: boolean) => void, details: unknown) => void) | undefined;
  permissionCheck: ((contents: unknown, permission: string, origin: string, details: unknown) => boolean) | undefined;
  devicePermission: ((details: unknown) => boolean) | undefined;
  spellChecker = true;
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

  // What the session's handler for scheme answers for url
  async fetch(url: string): Promise<Response> {
    const scheme = url.slice(0, url.indexOf(":"));
    const handler = this.handlers.get(scheme);
    if (!handler) throw new Error(`no handler for ${scheme}:`);
    return handler({ url });
  }

  // Whether the session lets a request to url go (its onBeforeRequest's answer)
  allows(url: string): boolean {
    let cancel: boolean | undefined;
    this.beforeRequest?.({ url }, (response) => void (cancel = response.cancel));
    if (cancel === undefined) throw new Error("onBeforeRequest didn't answer");
    return !cancel;
  }
}

// A page's web contents: its events (navigation, a webview attached) and its window-open handler
export class StubContents extends EventEmitter {
  windowOpen: ((details: { url: string }) => { action: "allow" | "deny" }) | undefined;
  setWindowOpenHandler(handler: StubContents["windowOpen"]): void {
    this.windowOpen = handler;
  }

  // An event of Electron's on it, as a page would cause it: whether a listener prevented it
  prevented(event: string, ...args: unknown[]): boolean {
    let prevented = false;
    this.emit(event, { preventDefault: () => void (prevented = true) }, ...args);
    return prevented;
  }
}

export const session = { defaultSession: new StubSession() };

export const app = {
  isPackaged: false,
  paths: new Map<string, string>(),
  setPath(name: string, value: string): void {
    this.paths.set(name, value);
  },
  getPath(name: string): string {
    return this.paths.get(name) ?? "";
  },
};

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

export const dialog = {
  async showOpenDialog(): Promise<{ canceled: boolean; filePaths: string[] }> {
    return { canceled: true, filePaths: [] };
  },
};

export const ipcMain = new EventEmitter();

export class BrowserWindow extends EventEmitter {
  static getFocusedWindow(): BrowserWindow | null {
    return null;
  }
}

export const screen = {
  getAllDisplays: () => [{ workArea: { x: 0, y: 0, width: 1920, height: 1080 } }],
};
