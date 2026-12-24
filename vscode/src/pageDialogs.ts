// The dialogs Talpy Den's pages draw in VS Code: New Chat… (core/src/app/dialogs.ts makes it, the page's
// webview/components/DialogLayer.tsx draws it, the same as in the app). Message boxes, pick lists and input boxes are
// VS Code's own (vscodeHost.ts). Here: a page as the dialogs use it, and which page one shows in.
//
// Which page: the one you look at. VS Code doesn't say which view has the keyboard, so each page says when it gets it
// ("focus"): the page of those in sight that had it last (a button in a view's title bar, the Command Palette and the
// status bar take the keyboard from it first, so not only the one that has it now); none yet: the dashboard, its tab
// before the side bar's view, else a chat; none in sight: the side bar's view, brought up.

import * as vscode from "vscode";
import type { DialogTarget } from "../../core/src/app/dialogs";
import { Emitter } from "../../core/src/events";
import { type DialogHostMessage, type DialogPageMessage, isDialogPageMessage } from "../../core/src/shared/dialogs";

// How long a page may take to load before the dialog is given up (its script never ran)
const LOAD_MS = 20_000;

let focuses = 0; // (counted, not timed: two pages told in one millisecond still have an order)

// A page (the dashboard's, a chat's, the Agents page) as a dialog's place. Its webview's messages go through take()
export class PageDialogs implements DialogTarget {
  ready = false; // (its script runs: a message posted before is lost)
  focused = 0; // (when it last got the keyboard: 0, never)
  private readonly received = new Emitter<DialogPageMessage>();
  private readonly gone = new Emitter<void>();
  private readonly loaded = new Emitter<void>();
  readonly onDidReceive = this.received.event;
  readonly onDidClose = this.gone.event; // (also when the page loads anew: what it drew is gone)
  private closed = false;

  // tab: an editor tab's; visible, show: in sight now, and brought to the front with the
  // keyboard; send: to its webview
  constructor(readonly kind: "dashboard" | "agents" | "chat", private readonly at: { tab(): boolean; visible(): boolean; show(): void; send(m: DialogHostMessage): void }) {}

  get tab(): boolean {
    return this.at.tab();
  }
  get visible(): boolean {
    return !this.closed && this.at.visible();
  }

  post(m: DialogHostMessage): void {
    if (!this.closed) this.at.send(m);
  }

  // What the page says that's a dialog's, kept from everyone else: true. Its "ready" and "focus" are heard here too, and
  // are for others as well: false
  take(m: unknown): boolean {
    if (this.closed || !m || typeof m !== "object") return false;
    if (isDialogPageMessage(m)) {
      this.received.fire(m);
      return true;
    }
    const { type, on } = m as { type?: unknown; on?: unknown };
    if (type === "focus" && on === true) this.focused = ++focuses;
    if (type === "ready") {
      if (this.ready) this.gone.fire(undefined);
      this.ready = true;
      this.loaded.fire(undefined);
    }
    return false;
  }

  // What's open on it is nobody's anymore, though its page is still there (New Chat's in Talpy Chat's view, out of sight)
  letGo(): void {
    if (!this.closed) this.gone.fire(undefined);
  }

  // Its page is loaded anew in another panel: what it drew is gone, and it's not ready till it says so
  moved(): void {
    if (this.closed || !this.ready) return;
    this.ready = false;
    this.gone.fire(undefined);
  }

  // Brought to the front, once it can draw a dialog: itself, or undefined (closed, or never loaded)
  async shown(): Promise<PageDialogs | undefined> {
    if (this.closed) return undefined;
    this.at.show();
    if (!this.ready) await firstOf([this.loaded.event, this.gone.event], LOAD_MS);
    return this.ready && !this.closed ? this : undefined;
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    this.gone.fire(undefined);
    for (const e of [this.received, this.gone, this.loaded]) e.dispose();
  }
}

// The page a dialog shows in (see the top). bringUp: the side bar's view made and shown, its page once it's there
export async function dialogPage(pages: readonly PageDialogs[], bringUp: () => Promise<PageDialogs | undefined>): Promise<DialogTarget | undefined> {
  const seen = pages.filter((p) => p.visible);
  const last = seen.reduce<PageDialogs | undefined>((a, p) => (p.focused > (a?.focused ?? 0) ? p : a), undefined);
  const dashboards = seen.filter((p) => p.kind === "dashboard");
  const page = last ?? dashboards.find((p) => p.tab) ?? dashboards[0] ?? seen[0] ?? (await bringUp());
  return page?.shown();
}

// The first of events to come within ms (each heard once): whether one did
export function firstOf(events: readonly ((listener: () => void) => { dispose(): void })[], ms: number): Promise<boolean> {
  return new Promise((resolve) => {
    const heard: vscode.Disposable[] = [];
    const end = (came: boolean) => {
      clearTimeout(timer);
      for (const d of heard.splice(0)) d.dispose();
      resolve(came);
    };
    const timer = setTimeout(() => end(false), ms);
    for (const event of events) heard.push(event(() => end(true)));
  });
}
