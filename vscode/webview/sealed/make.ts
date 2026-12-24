// The frame that an SVG anyone may have made is drawn in (frame.ts), sealed: one can be made to take all the time and
// memory there is.
// - Its sandbox lets it run its script and nothing more. So its origin is one of its own, which reaches nothing of the
//   page around it (the chat, acquireVsCodeApi, the app's bridge), has no storage and no cookies, and opens no window,
//   sends no form, saves no file and takes the page nowhere.
// - Its policy allows that one script, a picture of data:, and no request at all; the page's policy holds for it too,
//   which lets no frame go anywhere. Its script is one the page could run: in the app one of its own files, in VS Code
//   (whose files a frame like this can't read) written into the frame with the page's nonce, allowed by its hash.
// - What no policy covers, its script takes away before anything is there to draw (seal.ts).
// - It's inert: nothing in it is pressed or selected, and one that asks for the keyboard all the same is ended (keysStay).
// - The page hears it over a port of its own alone (told); what it says to the page's window, no listener there hears.
// In a Chromium that draws it here (DRAWS), such a frame has a process of its own: what takes long, or all its memory,
// takes it from no one else.

import type { FramesPageMessage } from "../../../core/src/shared/app";
import { onHostMessage } from "../util/hostMessages";
import { shell } from "../util/shell";
import type { ToFrame } from "./sheets";

declare global {
  // (dist/frameText.js: the frame's script, and its hash)
  interface Window { TALPY_FRAME?: { code: string; sha256: string } }
}

export const DRAWS = Number(/Chrome\/(\d+)/.exec(navigator.userAgent)?.[1] ?? 0) >= 147;

// (this script's own address: the frame's is beside it)
const here = typeof document === "undefined" ? "" : (document.currentScript as HTMLScriptElement | null)?.src ?? "";
const beside = (name: string) => new URL(name, here).href;
const nonce = () => document.querySelector<HTMLScriptElement>("script[nonce]")?.nonce ?? "";

// The frame's script, once one is first needed (VS Code's)
let text: Promise<{ code: string; sha256: string }> | null = null;
function frameText(): Promise<{ code: string; sha256: string }> {
  text ??= new Promise((resolve, reject) => {
    const script = document.createElement("script");
    const broke = () => {
      text = null;
      reject(new Error("no frameText.js"));
    };
    script.nonce = nonce();
    script.src = beside("frameText.js");
    script.onload = () => {
      if (window.TALPY_FRAME) resolve(window.TALPY_FRAME);
      else broke();
    };
    script.onerror = broke;
    document.head.append(script);
  });
  return text;
}

const policy = (text: string) => `<meta http-equiv="Content-Security-Policy" content="${text}">`;

// The frame's page: its script an address of the app's (from), or in VS Code written in, two policies each allowing it
// (by its hash alone, a script of that hash could also come from an address)
export function written(script: { from: string } | { code: string; sha256: string; nonce: string }): string {
  const only = (from: string) => policy(`default-src 'none'; connect-src 'none'; script-src ${from}; worker-src 'none'; img-src data:; form-action 'none'; base-uri 'none'`);
  const [policies, tag] = "from" in script ? [only(script.from), `<script src="${script.from}"></script>`]
    : [only(`'sha256-${script.sha256}'`) + policy("script-src 'unsafe-inline'"), `<script nonce="${script.nonce}">${script.code}</script>`];
  return `<!DOCTYPE html><html><head><meta charset="utf-8">${policies}</head><body><img alt=""><canvas width="1" height="1"></canvas>${tag}</body></html>`;
}
const html = async () => written(shell === "app" ? { from: beside("frame.js") } : { ...await frameText(), nonce: nonce() });

// The windows of the frames there are and were, and what ends each
const ours = new WeakSet<object>(), living = new Map<unknown, (memory?: true) => void>();
// Listens from when the page loads, so before its views do, and is the last to hear what a frame of ours says to the page
// itself, where it has nothing to say: none that takes the page's messages for its host's hears it. One that's gone has no window left
function swallow(e: MessageEvent): void {
  if (e.origin !== "null" || (e.source && !ours.has(e.source))) return;
  e.stopImmediatePropagation();
  living.get(e.source)?.();
}
// What you type goes to none of them: inert, they get the keyboard from nothing the page does, but no script can be kept
// from asking for it (top.focus()). One that has it is ended, and it's back where it was. The page hears of that but
// while another window is in front: looked at now and then for as long
const LOOK_MS = 1000;
let typing: HTMLElement | null = null, looks: ReturnType<typeof setTimeout> | undefined;
function keysStay(): void {
  clearTimeout(looks);
  const at = document.activeElement;
  const took = at instanceof HTMLIFrameElement ? living.get(at.contentWindow) : undefined;
  if (took) {
    took();
    typing?.focus({ preventScroll: true });
  } else if (living.size && !document.hasFocus()) looks = setTimeout(keysStay, LOOK_MS);
}
if (typeof window !== "undefined") {
  for (const type of ["message", "messageerror"] as const) window.addEventListener(type, swallow, true);
  window.addEventListener("focusin", (e) => {
    if (!(e.target instanceof HTMLIFrameElement)) typing = e.target as HTMLElement;
  });
  window.addEventListener("blur", keysStay);
}

// The app's window looks how much memory they take, closely while any of them draws, and ends them past its limit
// (app/src/main/frameMemory.ts), which it says: their process is one for all of a page's. (VS Code's can't)
let tell: ((m: FramesPageMessage) => void) | null = null;
export function framesTold(post: (m: FramesPageMessage) => void): void {
  tell = post;
  onHostMessage((m) => {
    if ((m as { type?: unknown } | null)?.type === "framesEnded") for (const ended of [...living.values()]) ended(true);
  });
}
const drawing = new Set<object>();
function draws(frame: object, on: boolean): void {
  const were = drawing.size > 0;
  if (on) drawing.add(frame);
  else drawing.delete(frame);
  if (drawing.size > 0 !== were) tell?.({ type: "framesDraw", on: !were });
}

export interface Frame {
  readonly element: HTMLIFrameElement;
  send(m: ToFrame, give?: Transferable[]): void;
  draws(on: boolean): void;   // (whether it's at work, or may be: an SVG that moves)
  // (gone, with all it had; nothing it still says is heard)
  close(): void;
}

// A frame in into, what it says to told (null: it's gone, broke, went to another page or spoke out of turn; memory: it
// took too much)
export function makeFrame(into: HTMLElement, told: (data: unknown, memory?: true) => void): Frame {
  const element = document.createElement("iframe");
  element.setAttribute("sandbox", "allow-scripts");
  element.inert = true;
  element.tabIndex = -1;
  element.setAttribute("aria-hidden", "true");
  let port: MessagePort | null = null, inside: Window | null = null, over = false;
  const broke = (memory?: true) => {
    if (!over) told(null, memory);
  };
  const close = () => {
    over = true;
    draws(element, false);
    port?.close();
    if (inside) living.delete(inside);
    element.remove();
  };
  element.addEventListener("load", () => {
    const way = new MessageChannel();
    port = way.port1;
    port.onmessage = (e) => {
      if (!over) told(e.data);
    };
    // (closed: its process ended, or it left for another address, which the page's policy let it reach nothing of)
    for (const type of ["messageerror", "close"]) port.addEventListener(type, () => broke());
    inside!.postMessage(0, "*", [way.port2]);
  }, { once: true });
  html().then((text) => {
    if (over) return;
    element.srcdoc = text;
    into.append(element);
    inside = element.contentWindow!;
    ours.add(inside);
    living.set(inside, broke);
    keysStay();
  }, () => broke());
  return { element, send: (m, give = []) => port?.postMessage(m, give), draws: (on) => draws(element, on && !over), close };
}
