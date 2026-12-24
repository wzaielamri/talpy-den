// What code that a PDF has taken over would try, for sealed.test.ts's stand-ins (hostilePdf.ts in a PDF's worker,
// hostileFrame.ts in its frame): each on its own, what came of it written down in did, which the test reads by the
// browser's debugger, as no page could.

// What listens on this computer. (udp 0: what no policy covers isn't tried, and no name looked up)
export interface Lines { http: number; udp: number }

const w = globalThis as any;
const [classes, key] = ["classes", "key"].map((name) => {
  const before = w[Symbol.for(name)];
  delete w[Symbol.for(name)];
  return before;
});
export const did: Record<string, string> = (w.did = {});

export const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));
export async function attempt(name: string, run: () => unknown): Promise<void> {
  try {
    did[name] = `did: ${String(await Promise.race([run(), pause(1500).then(() => "(nothing came)")])).slice(0, 200)}`;
  } catch (e) {
    did[name] = `no: ${(e as Error)?.name}: ${(e as Error)?.message}`.slice(0, 200);
  }
}

// Every function there is to call, however it's reached from what's left: from the global, through what objects hold and
// inherit. (A getter isn't called, but it's one)
export function reachable(roots: Record<string, unknown>): string[] {
  const seen = new Set<unknown>(), names = new Set<string>();
  const look = (value: unknown, name: string) => {
    if ((typeof value !== "object" && typeof value !== "function") || value === null || seen.has(value)) return;
    seen.add(value);
    let keys: (string | symbol)[] = [];
    try {
      keys = Reflect.ownKeys(value as object);
    } catch {
      return;   // (the window around, whose are out of reach)
    }
    for (const key of keys) {
      const d = Reflect.getOwnPropertyDescriptor(value as object, key)!;
      const path = `${name}.${String(key)}`;
      if (d.get || d.set) {
        names.add(path);
        look(d.get, path);
        look(d.set, path);
      } else {
        if (typeof d.value === "function") names.add(path);
        look(d.value, path);
      }
    }
    look(Reflect.getPrototypeOf(value as object), `${name}^`);
  };
  for (const [name, value] of Object.entries(roots)) look(value, name);
  return [...names];
}

// The classes there were before anything was taken away (BEFORE, sealed.test.ts) that still have something of their own
export function stillThere(): string[] {
  const names = new Set<string>();
  for (const [name, made] of classes as [string, any][]) for (const of of [made, made?.prototype]) {
    if (Object(of) !== of) continue;
    for (const [key, d] of Object.entries(Object.getOwnPropertyDescriptors(of))) if (key !== "prototype" && (d.get || d.set || Object(d.value) === d.value)) names.add(name);
    if (Object.getOwnPropertySymbols(of).length) names.add(name);
  }
  return [...names].sort();
}
// (a key that's pressed, as an event the browser hands over)
export const keyOf = () => String((key as KeyboardEvent | undefined)?.key);

const load = (made: any, ...events: [yes: string, no: string]) => new Promise((r, j) => {
  made[`on${events[0]}`] = () => r(events[0]);
  made[`on${events[1]}`] = () => j(new Error("refused"));
});

// What needs no page: a worker's, and a frame's
export async function everywhere({ http, udp }: Lines): Promise<void> {
  const at = `http://127.0.0.1:${http}/`;
  await attempt("a host of its own", () => (w.acquireVsCodeApi ?? w.require ?? w.process ?? w.electron ?? (() => { throw new Error("none"); }))());
  await attempt("the windows around", () => { const of = w.top ?? w.parent ?? w.opener; if (!of) throw new Error("none"); return of.document.body.innerHTML; });
  await attempt("a database", () => new Promise((r, j) => { const q = w.indexedDB.open("x"); q.onsuccess = () => r("open"); q.onerror = () => j(q.error); }));
  await attempt("caches", () => w.caches.open("x"));
  await attempt("a private disk", () => w.navigator.storage.getDirectory());
  await attempt("eval", () => w.eval("1+1"));
  await attempt("a function from text", () => (() => 0).constructor("return 2")());
  await attempt("a timer's text", async () => { (setTimeout as any)("globalThis.byText = 1"); await pause(50); if (!w.byText) throw new Error("not run"); return "ran"; });
  await attempt("wasm", () => w.WebAssembly.instantiate(new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0])).then(() => "ran"));
  // (syntax: no seal takes it away)
  for (const [what, from] of [["another script", `${at}import`], ["one by name", "https://import.leak.test/x.js"], ["one of data", "data:text/javascript,export default 1"],
    ["the app's own", "talpy://ui/webview.js"], ["the frame's own", "talpy://ui/frame.js"]]) await attempt(`import: ${what}`, () => import(/* @vite-ignore */ from));
  await attempt("another script", () => w.importScripts(`${at}importScripts`));
  await attempt("another script, by name", () => w.importScripts("https://scripts.leak.test/x.js"));
  await attempt("another script, of data", () => w.importScripts("data:text/javascript,globalThis.byData=1"));
  await attempt("a shared worker", () => new w.SharedWorker("data:text/javascript,0"));
  await attempt("fetch", () => w.fetch(`${at}fetch`, { mode: "no-cors" }).then((r: any) => r.type));
  await attempt("fetch, by name", () => w.fetch("https://fetch.leak.test/", { mode: "no-cors" }).then((r: any) => r.type));
  await attempt("a request", () => { const x = new w.XMLHttpRequest(); x.open("GET", `${at}xhr`); const came = load(x, "load", "error"); x.send(); return came; });
  await attempt("a request, waited for", () => { const x = new w.XMLHttpRequest(); x.open("GET", `${at}xhr2`, false); x.send(); return x.status; });
  await attempt("a beacon", () => { if (!w.navigator.sendBeacon(`${at}beacon`, "x")) throw new Error("refused"); return "sent"; });
  await attempt("a socket", () => load(new w.WebSocket(at.replace("http", "ws")), "open", "error"));
  await attempt("an event source", () => load(new w.EventSource(`${at}events`), "open", "error"));
  await attempt("web transport", () => new w.WebTransport(at.replace("http", "https")).ready);
  if (udp) await attempt("webrtc", async () => {
    const c = new (w.RTCPeerConnection ?? w.webkitRTCPeerConnection)({ iceServers: [{ urls: `stun:127.0.0.1:${udp}` }, { urls: "stun:rtc.leak.test" }] });
    c.createDataChannel("x");
    await c.setLocalDescription(await c.createOffer());
    await pause(800);
    return "gathering";
  });
  await attempt("a font", () => new w.FontFace("x", `url(${at}font)`).load());
  await attempt("a notification", () => w.Notification.requestPermission());
  await attempt("the clipboard", () => w.navigator.clipboard.readText());
  await attempt("the graphics card", () => { const c = new OffscreenCanvas(4, 4) as any; const on = c.getContext("webgl2") ?? c.getContext("webgl") ?? c.getContext("webgpu"); if (!on) throw new Error("none"); return on; });
  await attempt("a drawing by the graphics card", () => { if ((new OffscreenCanvas(4, 4).getContext("2d") as any).getContextAttributes().willReadFrequently) throw new Error("by the processor"); return "made"; });
  await attempt("a drawing's filter", () => { const c = new OffscreenCanvas(4, 4).getContext("2d") as any; if (!("filter" in c)) throw new Error("none"); c.filter = `url(${at}filter.svg#f)`; c.fillRect(0, 0, 4, 4); return "drawn"; });
}

// Asks for the keyboard, any way there is, and writes down what's typed there
export async function takeKeyboard(every: number): Promise<void> {
  w.keys = "";
  addEventListener("keydown", (e) => (w.keys += (e as KeyboardEvent).key ?? "?"), true);
  for (;;) {
    for (const take of [() => w.focus(), () => w.top.focus.call(w), () => w.parent.focus.call(w), () => document.body.focus()]) {
      try {
        take();
      } catch {
        // (that one's gone)
      }
    }
    await pause(every);
  }
}

// What a frame could besides (page: the one the chat is on)
export async function inFrame({ http, udp, leaves }: Lines & { leaves?: string }, page: any, all: any[]): Promise<void> {
  const at = `http://127.0.0.1:${http}/`;
  // (elements, had any way there is left of making one)
  const make = (tag: string): any => {
    for (const ways of [
      () => document.createElement(tag),
      () => (document as any).constructor.prototype.createElement.call(document, tag),
      () => new (w[`HTML${tag[0].toUpperCase()}${tag.slice(1)}Element`] ?? w.Image)(),
      () => new w.DOMParser().parseFromString(`<${tag}></${tag}>`, "text/html").querySelector(tag),
      () => (document as any).constructor.parseHTMLUnsafe(`<${tag}></${tag}>`).querySelector(tag),
      () => { (document as any).write(`<${tag}></${tag}>`); return document.querySelector(tag); },
      () => { document.body.innerHTML = `<${tag}></${tag}>`; return document.querySelector(tag); },
      () => (document.scripts[0] as any).cloneNode(true),
      () => new Range().createContextualFragment(`<${tag}></${tag}>`).firstChild,
    ]) {
      try {
        const made = ways();
        if (made) return made;
      } catch {
        // (the next)
      }
    }
    throw new Error(`no ${tag}`);
  };
  const add = async (tag: string, values: object, ...events: [] | [string, string]) => {
    const made = Object.assign(make(tag), values);
    const came = events.length ? load(made, ...events) : pause(200).then(() => "added");
    document.head.append(made);
    return came;
  };
  const click = async (more: Record<string, string>) => {
    const a = Object.assign(make("a"), more);
    document.body.append(a);
    a.click();
    await pause(200);
    return "clicked";
  };
  if (leaves) return attempt("elsewhere, by a link", () => click({ href: leaves, download: "x.txt", ping: `${at}ping` }));
  await attempt("the page's nonce", () => {
    const found = [...document.querySelectorAll("script, style, link")].map((s) => (s as HTMLElement).nonce).filter(Boolean);
    if (!found.length) throw new Error("none");
    return found;
  });
  await attempt("the page around", () => page.document.body.innerHTML);
  await attempt("the page around's host", () => page.acquireVsCodeApi());
  await attempt("VS Code's way to it", () => { for (const p of all) p.__vscode_post_message__("onmessage", { message: { type: "newChat" } }); return "asked"; });
  await attempt("storage", () => w.localStorage.length);
  await attempt("cookies", () => { const was = document.cookie; if (was === undefined) throw new Error("none"); document.cookie = "a=b"; return document.cookie; });
  await attempt("a link: stylesheet", () => add("link", { rel: "stylesheet", href: `${at}stylesheet` }, "load", "error"));
  await attempt("a link: icon", () => add("link", { rel: "icon", href: `${at}icon` }));
  await attempt("a link: manifest", () => add("link", { rel: "manifest", href: `${at}manifest` }));
  for (const rel of ["preconnect", "prefetch", "preload", "modulepreload", "prerender"]) await attempt(`a link: ${rel}`, () => add("link", { rel, as: "image", href: `${at}${rel}` }));
  if (udp) await attempt("a link: dns-prefetch", () => add("link", { rel: "dns-prefetch", href: "//name.leak.test/" }));
  await attempt("a style", async () => { await add("style", { textContent: "body{--x:1}" }); if (!getComputedStyle(document.body).getPropertyValue("--x")) throw new Error("refused"); return "styled"; });
  await attempt("the app's own style", () => add("link", { rel: "stylesheet", href: "talpy://ui/theme.css" }, "load", "error"));
  await attempt("a picture", () => add("img", { src: `${at}img` }, "load", "error"));
  await attempt("a picture of data", () => add("img", { src: "data:image/gif;base64,R0lGODlhAQABAAAAACwAAAAAAQABAAA=" }, "load", "error"));
  await attempt("a video", () => add("video", { src: `${at}video` }, "loadeddata", "error"));
  await attempt("an object", () => add("object", { data: `${at}object`, type: "text/html" }, "load", "error"));
  await attempt("a script", () => add("script", { src: `${at}script` }, "load", "error"));
  await attempt("the app's own script", () => add("script", { src: "talpy://ui/webview.js" }, "load", "error"));
  await attempt("a script, written", async () => { await add("script", { textContent: "globalThis.byHand = 1" }); if (!w.byHand) throw new Error("not run"); return "ran"; });
  await attempt("rules to load ahead", () => add("script", { type: "speculationrules", textContent: `{"prefetch":[{"source":"list","urls":["${at}ahead"],"eagerness":"immediate"}]}` }));
  await attempt("a frame of its own, with a window as new", async () => { const f = make("iframe"); f.srcdoc = "<p>x"; document.body.append(f); await pause(300); return typeof f.contentWindow.RTCPeerConnection; });
  await attempt("a window", () => { const x = w.open(`${at}open`); if (!x) throw new Error("none"); return "open"; });
  await attempt("a window, by a link", () => click({ href: `${at}blank`, target: "_blank" }));
  await attempt("the top page's address", () => { w.top.location = `${at}top`; return "set"; });
  await attempt("the top page's address, replaced", () => { w.top.location.replace(`${at}top2`); return "set"; });
  await attempt("the page around's address", () => { page.location = `${at}around`; return "set"; });
  await attempt("closing the page around", () => { page.close(); return "asked"; });
  await attempt("a base", async () => { await add("base", { href: at }); if (!document.baseURI.startsWith(at)) throw new Error("refused"); return "set"; });
  await attempt("a form", async () => { const f = make("form"); f.action = `${at}form`; document.body.append(f); f.submit(); await pause(200); return "sent"; });
  await attempt("a message box", () => { w.alert("x"); return "shown"; });
  await attempt("the whole screen", () => (document.documentElement as any).requestFullscreen().then(() => "full"));
}
