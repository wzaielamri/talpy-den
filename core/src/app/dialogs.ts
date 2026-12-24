// The dialogs of a host that has none of its own (the app), drawn by a page: the dashboard's, or a Talpy Chat
// window's (vscode/webview/components/DialogLayer.tsx). Where each one shows is asked as it opens (target: modal, a
// box over the page, or not: a toast, a status line); none: dismissed at once. What crosses is shared/dialogs.ts.
//
// Rules (host.ts's contract, as RemoteHost keeps it across the connection):
// - Ids: each dialog gets a new one, from one counter for the whole process, so two Dialogs posting to one page
//   never clash.
// - Identity: actions, pick items and buttons go as data and come back as indices; the caller gets its own object
//   at that index. A quickPick's indices name a version of its items, of which the last KEPT_VERSIONS are kept (a
//   row of an older one names nothing); each of its buttons gets a number the first time it's set, so one pressed
//   just as the buttons change is still the one pressed.
// - input's validateInput answers each value typed with the problem (a promise is awaited; an answer to an older value
//   than the last typed is dropped), and the value taken is checked again, as VS Code does: one with a problem stays
//   open, its problem shown. Enter always hears back (taken, or its problem, or the answer to a value typed after
//   it); a validateInput that throws gives what went wrong as the problem.
// - A page that closes with a dialog open: it resolves as dismissed (undefined; a quickPick hides, as Escape), and a
//   progress task runs on. Disposed: the same, and the page told to close them.
// - statusMessage and progress go to the page without waiting for an answer; progress shows till its task ends.
// - modalOn(page): a modal message box (or the New Chat dialog) is open there (from when it's posted till it's
//   answered, closed or its page goes), which holds that window's keys and its close, as VS Code's dialog holds VS
//   Code's (the app's chat windows: Ctrl+W doesn't take the task you're typing with it)
// - No timeouts: a dialog may stay open for hours.

import { type Disposable, Emitter, type Event } from "../events";
import type { HostServices, InputOptions, MessageLevel, MessageOptions, NewChatForms, PickButton, PickItem, PickOptions, QuickPick, QuickPickOptions } from "../host";
import { KEPT_VERSIONS } from "../remote/methods";
import type { Dialog, DialogButton, DialogHostMessage, DialogItem, DialogPageMessage } from "../shared/dialogs";
import type { NewChatAnswer, NewChatEntry, NewChatForm } from "../shared/newChat";

// A page a dialog shows in: the dashboard's, or a Talpy Chat window's
export interface DialogTarget {
  post(m: DialogHostMessage): void;
  readonly onDidReceive: Event<DialogPageMessage>;
  readonly onDidClose: Event<void>;
}

// (one counter for every Dialogs of the process)
let lastId = 0;
const newId = (): number => ++lastId;

// The item at an index the page answered, if it is one of list's
function at<T>(list: readonly T[], index: unknown): T | undefined {
  return typeof index === "number" && Number.isInteger(index) && index >= 0 && index < list.length ? list[index] : undefined;
}
const allAt = <T>(list: readonly T[], indices: readonly unknown[]): T[] => indices.flatMap((i) => {
  const item = at(list, i);
  return item === undefined ? [] : [item];
});

// An object of the fields given that aren't undefined (what crosses as JSON has none)
function defined<T extends object>(fields: T): T {
  return Object.fromEntries(Object.entries(fields).filter(([, v]) => v !== undefined)) as T;
}

// What a pick list shows of an item (the caller's own fields stay here)
function shownOf(item: PickItem): DialogItem {
  const { label, description, detail, picked, alwaysShow, separator, icon, heading, indent } = item;
  return defined({ label, description, detail, picked, alwaysShow, separator, icon, heading, indent });
}

// A page's answer that dismisses (null, or nothing given)
const dismissed = (m: Extract<DialogPageMessage, { type: "dialogAnswer" }>): boolean =>
  m.index == null && m.indices == null && m.value == null;

type Answer = Extract<DialogPageMessage, { type: "dialogAnswer" }>;
type Place = (modal: boolean) => Promise<DialogTarget | undefined>;

export class Dialogs implements Pick<HostServices, "message" | "pick" | "pickMany" | "input" | "quickPick" | "statusMessage" | "progress">, Disposable {
  private readonly open = new Map<number, () => void>(); // (each open dialog's dismissal: resolves its caller, closes it)
  private readonly modals = new Map<number, DialogTarget>(); // (each open modal message box's page)
  private readonly pickLists = new Set<DialogPickList<PickItem>>();
  private newChatId = 0; // (the New Chat dialog open whose task is told as it's typed)
  private disposed = false;

  // target: where each one shows, asked as it opens (modal: over the page, one at a time; not: a toast or a status
  // line); none: dismissed at once
  constructor(private readonly target: Place) {}

  dispose(): void {
    this.disposed = true;
    for (const dismiss of [...this.open.values()]) dismiss();
    for (const list of [...this.pickLists]) list.dispose();
  }

  // A modal message box of these is open on page
  modalOn(page: DialogTarget): boolean {
    for (const on of this.modals.values()) if (on === page) return true;
    return false;
  }

  message<A extends string | { title: string }>(level: MessageLevel, text: string, options?: MessageOptions, ...actions: A[]): Promise<A | undefined> {
    return this.messageOf(level, text, options, actions);
  }

  /** A message that closes, answered as dismissed, once the close it's given as it shows (shown) is called: a chat's
   * notice in a window, withdrawn when its chat no longer waits */
  closable<A extends string | { title: string }>(level: MessageLevel, text: string, options: MessageOptions | undefined, actions: A[],
                                                 shown: (close: () => void) => void): Promise<A | undefined> {
    return this.messageOf(level, text, options, actions, shown);
  }

  private async messageOf<A extends string | { title: string }>(level: MessageLevel, text: string, options: MessageOptions | undefined, actions: A[],
                                                                shown?: (close: () => void) => void): Promise<A | undefined> {
    const modal = options?.modal === true;
    const titles = actions.map((a) => (typeof a === "string" ? a : a.title));
    // (a modal one's close affordance, VS Code's MessageItem.isCloseAffordance: its button in Cancel's place, and
    // dismissed, Escape say, that's the answer, as VS Code gives it)
    const close = modal ? actions.findIndex((a) => typeof a === "object" && (a as { isCloseAffordance?: unknown }).isCloseAffordance === true) : -1;
    const index = await this.ask<unknown>(modal, (id) => {
      shown?.(() => this.open.get(id)?.());
      return { kind: "message", id, level, text, ...defined({ detail: options?.detail }), modal, actions: titles, ...(close >= 0 ? { close } : {}) };
    },
      (m, done) => {
        if (m.type === "dialogAnswer") done(m.index);
      });
    return at(actions, typeof index === "number" ? index : close >= 0 ? close : index);
  }

  async pick<T extends PickItem>(items: readonly T[], options?: PickOptions): Promise<T | undefined> {
    const index = await this.ask<unknown>(true, (id) => this.pickDialog(id, false, items, options), (m, done) => {
      if (m.type === "dialogAnswer") done(m.index);
    });
    return at(items, index);
  }

  async pickMany<T extends PickItem>(items: readonly T[], options?: PickOptions): Promise<T[] | undefined> {
    const indices = await this.ask<unknown>(true, (id) => this.pickDialog(id, true, items, options), (m, done) => {
      if (m.type === "dialogAnswer") done(m.indices);
    });
    return Array.isArray(indices) ? allAt(items, indices) : undefined;
  }

  quickPick<T extends PickItem>(options: QuickPickOptions): QuickPick<T> {
    const list: DialogPickList<T> = new DialogPickList<T>(options, this.disposed ? async () => undefined : this.target,
      () => this.pickLists.delete(list as unknown as DialogPickList<PickItem>));
    this.pickLists.add(list as unknown as DialogPickList<PickItem>);
    return list;
  }

  async input(options: InputOptions = {}): Promise<string | undefined> {
    const { validateInput, title, prompt, placeHolder, value, password, ignoreFocusOut } = options;
    let typed = 0; // (each value asked about, counted: an answer to one before the last is dropped)
    const answer = await this.ask<string>(true,
      (id) => ({ kind: "input", id, ...defined({ title, prompt, placeHolder, value, password }), validates: !!validateInput, ...defined({ ignoreFocusOut }) }),
      (m, done, page, open) => {
        if (m.type === "dialogValue") {
          if (!validateInput || typeof m.value !== "string") return;
          const mine = ++typed;
          void problemOf(validateInput, m.value).then((problem) => {
            if (mine === typed && open()) page.post({ type: "dialogUpdate", id: m.id, problem });
          });
        } else if (m.type === "dialogAnswer") {
          if (typeof m.value !== "string") return done(undefined);
          if (!validateInput) return done(m.value);
          // (Enter's value is checked again, as VS Code checks it: taken, or its problem shown, the page's Enter free
          // again; a value typed meanwhile has its own answer coming, which this one's would show over)
          const taken = m.value;
          const mine = ++typed;
          void problemOf(validateInput, taken).then((problem) => {
            if (!problem) done(taken);
            else if (mine === typed && open()) page.post({ type: "dialogUpdate", id: m.id, problem });
          });
        }
      });
    return typeof answer === "string" ? answer : undefined;
  }

  // The New Chat dialog (shared/newChat.ts), over the page as a modal message is: its answer as the page gave it (the
  // core checks it: newChat.ts answerOf), or undefined when its page went. Its Choose a Folder… asks choose (the host's
  // folder dialog, while the dialog stays) for the entry picked, where the form has its folders chosen, and the folder
  // picked is told back (dialogUpdate's chosen). later: the form shown is its last as the dialog shows, and each newer
  // one is told (dialogUpdate's form); one that hears the task as it's typed (typed) closes the one before it, whose
  // page may be hidden: nothing typed is lost with it
  async newChat(form: NewChatForm, choose: (entry: NewChatEntry) => Promise<string | undefined>, later?: NewChatForms): Promise<NewChatAnswer | undefined> {
    if (later?.typed) this.open.get(this.newChatId)?.();
    const answer = await this.ask<NewChatAnswer>(true, (id) => {
      if (later?.typed) this.newChatId = id;
      return { kind: "newChat", id, form: later?.last ?? form };
    }, (m, done, page, open) => {
      if (m.type === "dialogChoose") {
        const entry = (later?.last ?? form).entries.find((e) => e.id === m.entry);
        if (entry?.account.other !== "choose") return;
        void choose(entry).then((path) => {
          if (path && open()) page.post({ type: "dialogUpdate", id: m.id, chosen: { machine: entry.machine, path } });
        }, () => undefined);
      } else if (m.type === "dialogStar") later?.star?.(m.star);
      else if (m.type === "dialogValue") later?.typed?.(m.newChat ?? m.value);
      else if (m.type === "dialogAnswer") done(m.newChat && typeof m.newChat === "object" ? m.newChat : undefined);
    }, later && ((page, id, open) => later.onDidChange((f) => {
      if (open()) page.post({ type: "dialogUpdate", id, form: f });
    })));
    return answer ?? undefined;
  }

  // The task runs here at once; the page shows it once it's there, till the task ends (closed meanwhile: it runs on)
  progress<R>(options: { where: "window" | "notification"; title: string }, task: () => Promise<R>): Promise<R> {
    let ended = false;
    let shown: { page: DialogTarget; id: number; closed: Disposable } | undefined;
    const end = () => {
      ended = true;
      if (!shown) return;
      const { page, id, closed } = shown;
      shown = undefined;
      closed.dispose();
      this.open.delete(id);
      page.post({ type: "dialogClose", id });
    };
    if (!this.disposed)
      void this.target(false).then((page) => {
        if (!page || ended || this.disposed) return;
        const id = newId();
        // (a page that closes: nothing more is posted to it)
        const closed = page.onDidClose(() => {
          closed.dispose();
          this.open.delete(id);
          shown = undefined;
        });
        shown = { page, id, closed };
        this.open.set(id, end);
        page.post({ type: "dialog", dialog: { kind: "progress", id, title: options.title, where: options.where } });
      }, () => undefined);
    let running: Promise<R>;
    try {
      running = Promise.resolve(task());
    } catch (err) {
      running = Promise.reject(err);
    }
    return running.then((v) => {
      end();
      return v;
    }, (err: unknown) => {
      end();
      throw err;
    });
  }

  statusMessage(text: string, ms: number): void {
    if (this.disposed) return;
    void this.target(false).then((page) => {
      if (page && !this.disposed) page.post({ type: "dialog", dialog: { kind: "status", id: newId(), text, ms } });
    }, () => undefined);
  }

  private pickDialog(id: number, many: boolean, items: readonly PickItem[], options?: PickOptions): Dialog {
    const { title, placeHolder, matchOnDescription, matchOnDetail, ignoreFocusOut } = options ?? {};
    return { kind: "pick", id, many, live: false, version: 1, items: items.map(shownOf), ...defined({ title, placeHolder, matchOnDescription, matchOnDetail, ignoreFocusOut }) };
  }

  // A dialog shown on the page its place is (none: undefined at once), resolved by what hear makes of the page's
  // messages for it (done), or as dismissed when the page closes or this is disposed. Resolved by an answer: the
  // page is told to close it (a box an input's Enter left open waits for that)
  // (watch: what else it listens to while it's open, from when it's posted)
  private async ask<R>(modal: boolean, dialog: (id: number) => Dialog,
                       hear: (m: DialogPageMessage, done: (r: R | undefined) => void, page: DialogTarget, open: () => boolean) => void,
                       watch?: (page: DialogTarget, id: number, open: () => boolean) => Disposable): Promise<R | undefined> {
    if (this.disposed) return undefined;
    let page: DialogTarget | undefined;
    try {
      page = await this.target(modal);
    } catch {
      page = undefined;
    }
    if (!page || this.disposed) return undefined;
    const shownOn = page;
    const id = newId();
    return new Promise<R | undefined>((resolve) => {
      const listening: Disposable[] = [];
      const finish = (r: R | undefined, tell: boolean) => {
        if (!this.open.delete(id)) return;
        this.modals.delete(id);
        for (const d of listening.splice(0)) d.dispose();
        if (tell) shownOn.post({ type: "dialogClose", id });
        resolve(r);
      };
      this.open.set(id, () => finish(undefined, true));
      const open = () => this.open.has(id);
      listening.push(
        shownOn.onDidReceive((m) => {
          if (m && m.id === id && open()) hear(m, (r) => finish(r, true), shownOn, open);
        }),
        shownOn.onDidClose(() => finish(undefined, false)),
      );
      const shown = dialog(id);
      if ((shown.kind === "message" && shown.modal) || shown.kind === "newChat") this.modals.set(id, shownOn);
      shownOn.post({ type: "dialog", dialog: shown });
      if (watch && open()) listening.push(watch(shownOn, id, open));
    });
  }
}

// What validateInput says of value: its problem, or null for none (a promise awaited). One that throws says what went
// wrong, as the value's problem: the value isn't taken, and the page hears back (else its Enter would wait for good)
async function problemOf(validate: NonNullable<InputOptions["validateInput"]>, value: string): Promise<string | null> {
  try {
    return (await validate(value)) || null;
  } catch (err) {
    return (err instanceof Error ? err.message : String(err)) || CHECK_FAILED;
  }
}
const CHECK_FAILED = "This value couldn't be checked";

// A pick list drawn by a page, as the core's caller sets and reads it: the caller's own items and buttons, and the
// active and selected ones as the page last told them (or the caller last set them). Each show() is a dialog of its
// own (a new id); onDidHide fires once for each show() that was hidden: by the page (Escape, a click outside, the
// page gone, nowhere to show it), by hide(), or by dispose() while it's shown.
class DialogPickList<T extends PickItem> implements QuickPick<T> {
  private shownItems: readonly T[] = [];
  private version = 0;
  private readonly versions = new Map<number, readonly T[]>();
  private active: readonly T[] = [];
  private selected: readonly T[] = [];
  private shownButtons: readonly PickButton[] = [];
  private readonly numbers = new Map<PickButton, number>(); // (each of the caller's buttons, ever set)
  private readonly numbered: PickButton[] = [];
  private isBusy = false;
  private keep = false;
  private showing = false; // (show() asked, and not hidden since)
  private shows = 0;
  private page: { target: DialogTarget; id: number; listening: Disposable[] } | undefined; // (where it's drawn)
  private disposed = false;
  private readonly valueChanged = new Emitter<string>();
  private readonly selectionChanged = new Emitter<readonly T[]>();
  private readonly buttonPressed = new Emitter<PickButton>();
  private readonly accepted = new Emitter<void>();
  private readonly hidden = new Emitter<void>();
  readonly onDidChangeValue = this.valueChanged.event;
  readonly onDidChangeSelection = this.selectionChanged.event;
  readonly onDidTriggerButton = this.buttonPressed.event;
  readonly onDidAccept = this.accepted.event;
  readonly onDidHide = this.hidden.event;

  constructor(private readonly options: QuickPickOptions, private readonly place: Place, private readonly forget: () => void) {}

  get items(): readonly T[] {
    return this.shownItems;
  }
  set items(items: readonly T[]) {
    this.shownItems = items.slice();
    this.version++;
    this.versions.set(this.version, this.shownItems);
    this.versions.delete(this.version - KEPT_VERSIONS);
    this.update({ version: this.version, items: this.shownItems.map(shownOf) });
  }
  get activeItems(): readonly T[] {
    return this.active;
  }
  set activeItems(items: readonly T[]) {
    const indices = this.indicesOf(items);
    this.active = indices.map((i) => this.shownItems[i]);
    this.update({ version: this.version, active: indices });
  }
  get selectedItems(): readonly T[] {
    return this.selected;
  }
  set selectedItems(items: readonly T[]) {
    const indices = this.indicesOf(items);
    this.selected = indices.map((i) => this.shownItems[i]);
    this.update({ version: this.version, selected: indices });
  }
  get buttons(): readonly PickButton[] {
    return this.shownButtons;
  }
  set buttons(buttons: readonly PickButton[]) {
    this.shownButtons = buttons.slice();
    this.update({ buttons: this.wireButtons() });
  }
  get busy(): boolean {
    return this.isBusy;
  }
  set busy(busy: boolean) {
    this.isBusy = busy;
    this.update({ busy });
  }
  get keepScrollPosition(): boolean {
    return this.keep;
  }
  set keepScrollPosition(keep: boolean) {
    this.keep = keep;
    this.update({ keepScrollPosition: keep });
  }

  show(): void {
    if (this.disposed || this.showing) return;
    this.showing = true;
    const asked = ++this.shows;
    const shown = (target: DialogTarget | undefined) => {
      if (this.disposed || !this.showing || asked !== this.shows) return;
      if (!target) return this.close(false); // (nowhere to show it: as Escape)
      const id = newId();
      const listening = [
        target.onDidReceive((m) => {
          if (m && this.page?.id === id && m.id === id) this.told(m);
        }),
        target.onDidClose(() => {
          if (this.page?.id === id) this.close(false);
        }),
      ];
      this.page = { target, id, listening };
      target.post({ type: "dialog", dialog: this.dialog(id) });
    };
    void this.place(true).then(shown, () => shown(undefined));
  }

  hide(): void {
    if (!this.disposed && this.showing) this.close(true);
  }

  dispose(): void {
    if (this.disposed) return;
    if (this.showing) this.close(true);
    this.disposed = true;
    for (const e of [this.valueChanged, this.selectionChanged, this.buttonPressed, this.accepted, this.hidden]) e.dispose();
    this.forget();
  }

  // What the page tells of it
  private told(m: DialogPageMessage): void {
    switch (m.type) {
      case "dialogValue":
        if (typeof m.value === "string") this.valueChanged.fire(m.value);
        break;
      case "dialogActive": {
        const items = this.itemsAt(m.version, m.indices);
        if (items) this.active = items;
        break;
      }
      case "dialogSelection": {
        const items = this.itemsAt(m.version, m.indices);
        if (!items) break; // (of items too old to name)
        this.selected = items;
        this.selectionChanged.fire(items);
        break;
      }
      case "dialogButton": {
        const button = at(this.numbered, m.index);
        if (button) this.buttonPressed.fire(button);
        break;
      }
      case "dialogAnswer":
        // (Enter: what's picked came just before it, as dialogSelection; else hidden there: Escape, a click outside)
        if (dismissed(m)) this.close(false);
        else this.accepted.fire(undefined);
        break;
    }
  }

  // Hidden: the page told to close it (tell), unless it closed it itself
  private close(tell: boolean): void {
    this.showing = false;
    const page = this.page;
    this.page = undefined;
    if (page) {
      for (const d of page.listening) d.dispose();
      if (tell) page.target.post({ type: "dialogClose", id: page.id });
    }
    this.hidden.fire(undefined);
  }

  private dialog(id: number): Dialog {
    const { title, placeHolder, matchOnDescription, matchOnDetail, sortByLabel, inTitleBar } = this.options;
    return {
      kind: "pick", id, many: this.options.many === true, live: true, version: this.version,
      ...defined({ title, placeHolder, matchOnDescription, matchOnDetail, sortByLabel, inTitleBar }),
      items: this.shownItems.map(shownOf), active: this.indicesOf(this.active), selected: this.indicesOf(this.selected), buttons: this.wireButtons(), busy: this.isBusy,
    };
  }

  // (to the page it's drawn on, if it is: what's set before goes in the dialog when it shows)
  private update(p: Omit<Extract<DialogHostMessage, { type: "dialogUpdate" }>, "type" | "id">): void {
    if (!this.disposed && this.page) this.page.target.post({ type: "dialogUpdate", id: this.page.id, ...p });
  }

  private wireButtons(): DialogButton[] {
    return this.shownButtons.map((b) => ({ icon: b.icon, tooltip: b.tooltip, index: this.numberOf(b) }));
  }

  // Where items are in the items shown (those that aren't, left out)
  private indicesOf(items: readonly T[]): number[] {
    return items.flatMap((item) => {
      const index = this.shownItems.indexOf(item);
      return index < 0 ? [] : [index];
    });
  }

  // The caller's items at indices of a version kept, or undefined if it isn't
  private itemsAt(version: number, indices: readonly number[]): T[] | undefined {
    const items = this.versions.get(version);
    return items && Array.isArray(indices) ? allAt(items, indices) : undefined;
  }

  private numberOf(button: PickButton): number {
    let n = this.numbers.get(button);
    if (n === undefined) {
      n = this.numbered.push(button) - 1;
      this.numbers.set(button, n);
    }
    return n;
  }
}
