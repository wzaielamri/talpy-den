// The core's side of a window's host: the HostServices a session in the core is given for a window across the
// connection (the wire: methods.ts; the window's side: serveHost.ts). What a session reads at once (settings,
// focus, folders, the environment, state) comes from a mirror of the window: its hello, kept current by its
// window.* events. What it asks (a dialog, a write, opening something) is a request the window answers. What it
// tells (a status message, progress, a log line, a pick list's changes) is an event.
//
// Rules (host.ts's contract, as VsCodeHost keeps it in-process):
// - Identity: actions, pick items and buttons cross as data and come back as indices; the caller gets its own
//   object at that index, as VsCodeHost gives it. A pick list's indices name a version of its items (each set of
//   items is one), so a selection made just before new items came still names the item clicked; the last
//   KEPT_VERSIONS versions are kept, and a row of an older one names nothing. Each of its buttons gets a number
//   the first time it's set, so one pressed just as the buttons change is still the one pressed.
// - Reads: settings.get(key, fallback) is the mirror's value unless that's undefined (then fallback).
//   settings.update's answer (the key's value and inspect after) is in the mirror before its promise resolves,
//   and so is updateOther's: read after write, as in-process. onDidChange fires for the window's
//   window.settings (VS Code's own change event), not for an answer. other() of a key outside OTHER_SETTINGS
//   (which the hello and window.other don't carry) is its fallback, and a warning in the log, once per key.
// - Focus: one window.focus fires focus.onDidChange (only when focused changed), then focus.onDidChangeUse
//   (always), the order host.ts states; its viewFocused (the app's window's) is read before either.
// - State: one SharedState for all of a core's sessions of one kind of client (VS Code's windows share
//   globalState; the app's state is its own and never mixes with theirs). Each hello seeds it, a later one's values
//   winning. A write goes into it at once, and through to the window that made it.
// - Environment: what kind of window it is (environment.client) is its hello's client.
// - notice and withdraw (a chat's notification with the desktop's touches) are an app's window's alone, as in-process:
//   VS Code's window keeps message, its toasts as they are.
// - No timeouts: a dialog may stay open for hours.
// - The connection closed: an open message, pick, pickMany, input, choose or New Chat dialog resolves undefined (as Escape), an
//   open pick list hides (onDidHide, as Escape), clipboard.read resolves "", and any other request rejects with
//   the connection's Error("closed: <reason>"); one asked after the close does the same at once. A progress
//   task runs on in the core.
// - Nothing here logs what crosses (chat text, paths and settings values are in it): the one warning names a
//   key, which is the core's own literal.

import { type Disposable, Emitter, type Event } from "../events";
import {
  type ChooseOptions, type SaveOptions, type HostAnswers, type HostServices, type HostSettings, type InputOptions, type MessageLevel,
  type MessageOptions, type NewChatForms, type NoticeAnswer, type NoticeRequest, OTHER_SETTINGS, type PickButton, type PickItem, type PickOptions, type QuickPick,
  type QuickPickOptions, type WindowFolder,
} from "../host";
import type { Connection } from "../protocol/connection";
import type { ClientKind, WindowHello } from "../protocol/hello";
import type { NewChatAnswer, NewChatForm } from "../shared/newChat";
import { call, type CoreEvents, handleCore, hearCore, type Inspected, KEPT_VERSIONS, tell, type WindowEvents } from "./methods";

// An app's window is pinged this often, and is answering while each ping is answered within PING_ANSWER_MS (its note
// that it's there, notify.ts, is kept fresh only then: app-notify.json goes stale PRESENT_MS after its last answer)
export const PING_EVERY_MS = 20000;
export const PING_ANSWER_MS = 10000;

// The window pinged (an app's: VS Code's windows leave it the notifications while it's there, notify.ts): one request
// every everyMs, answered within answerMs or not. Any answer counts, an error reply too (the window read the request);
// none in time: not answering, till a later ping is answered. Nothing is logged
class Pings implements HostAnswers, Disposable {
  answering = true;
  lastHeard = Date.now(); // (its hello, just heard)
  private readonly changed = new Emitter<void>();
  readonly onDidChange = this.changed.event;
  private readonly timer: ReturnType<typeof setInterval>;

  constructor(private readonly conn: Connection, everyMs: number, private readonly answerMs: number) {
    this.timer = setInterval(() => this.ping(), everyMs);
    this.timer.unref?.();
  }

  dispose(): void {
    clearInterval(this.timer);
    this.changed.dispose();
  }

  private ping(): void {
    if (this.conn.closed) return;
    call(this.conn, "host.ping", {}, this.answerMs).then(() => this.heard(), (err: Error) => {
      if (err.message.startsWith("no answer to ")) this.told(false);
      else if (!this.conn.closed) this.heard();
    });
  }

  private heard(): void {
    this.lastHeard = Date.now();
    this.told(true);
  }

  private told(answering: boolean): void {
    if (answering === this.answering) return;
    this.answering = answering;
    this.changed.fire(undefined);
  }
}

// What the window keeps for every window (VS Code: globalState), as a core's sessions of one kind of client share it
export class SharedState {
  private readonly values = new Map<string, unknown>();

  // A window's hello's state: its values win over those kept
  seed(values: Record<string, unknown>): void {
    for (const [key, value] of Object.entries(values ?? {})) this.set(key, value);
  }

  get<T>(key: string, fallback: T): T {
    return this.values.has(key) ? (this.values.get(key) as T) : fallback;
  }

  // (undefined: the key is gone, as VS Code's Memento has it)
  set(key: string, value: unknown): void {
    if (value === undefined) this.values.delete(key);
    else this.values.set(key, value);
  }

  keys(): string[] {
    return [...this.values.keys()];
  }
}

const OTHER_KEYS: ReadonlySet<string> = new Set(OTHER_SETTINGS);
const NONE = Symbol("none"); // (a key SharedState doesn't have)

// A record from the other end, as a map (a key such as "__proto__" stays a key)
const mapOf = <V>(record: Record<string, V> | undefined) => new Map<string, V>(Object.entries(record ?? {}));
const own = <V>(record: Record<string, V> | undefined, key: string): V | undefined =>
  record && Object.hasOwn(record, key) ? record[key] : undefined;
const setOrDelete = <V>(map: Map<string, V>, key: string, value: V | undefined) => {
  if (value === undefined) map.delete(key);
  else map.set(key, value);
};

// The item at an index the window answered, if it is one of list's
function at<T>(list: readonly T[], index: unknown): T | undefined {
  return typeof index === "number" && Number.isInteger(index) && index >= 0 && index < list.length ? list[index] : undefined;
}
const allAt = <T>(list: readonly T[], indices: readonly unknown[]): T[] => indices.flatMap((i) => {
  const item = at(list, i);
  return item === undefined ? [] : [item];
});

// A notice's answer from the window, if it's one: an action of the count it had, or a reply's text (else null, as closed)
function noticeAnswerOf(answer: unknown, count: number): NoticeAnswer {
  if (!answer || typeof answer !== "object") return null;
  const { action, reply } = answer as { action?: unknown; reply?: unknown };
  if (typeof reply === "string") return { reply };
  return typeof action === "number" && Number.isInteger(action) && action >= 0 && action < count ? { action } : null;
}

// What a pick list shows of an item (the caller's own fields stay here)
function shownOf(item: PickItem): PickItem {
  const { label, description, detail, picked, alwaysShow, separator, icon, heading, indent } = item;
  return { label, description, detail, picked, alwaysShow, separator, icon, heading, indent };
}

export class RemoteHost implements HostServices, Disposable {
  private readonly settingsChanged = new Emitter<string[]>();
  private readonly othersChanged = new Emitter<string[]>();
  private readonly focusChanged = new Emitter<boolean>();
  private readonly useChanged = new Emitter<boolean>();
  private readonly foldersChanged = new Emitter<void>();
  // (the mirror)
  private readonly values: Map<string, unknown>; // talpyDen settings, by key
  private readonly inspected: Map<string, Inspected>;
  private readonly others: Map<string, unknown>; // OTHER_SETTINGS, by full key
  private folders: readonly WindowFolder[];
  private isFocused: boolean;
  private isInUse: boolean;
  private isViewFocused: boolean | undefined; // (the app's window says it; VS Code's doesn't)
  private remoteAuthority: string | undefined;
  // (what's open)
  private readonly validators = new Map<number, NonNullable<InputOptions["validateInput"]>>(); // input boxes', by id
  private readonly newChats = new Map<number, NewChatForms>(); // (each open New Chat dialog's caller, by the dialog's id)
  private readonly pickLists = new Map<number, RemotePickList<PickItem>>();
  private nextId = 1; // (of input boxes, progress and pick lists)
  private readonly warned = new Set<string>();
  private readonly subscriptions: Disposable[];

  readonly environment: HostServices["environment"];
  readonly answers?: HostAnswers; // (an app's window: pinged)
  private readonly pings?: Pings;
  // (an app's window's: a chat's notification with the desktop's touches; VS Code's window keeps message, as in-process)
  readonly notice?: (n: NoticeRequest) => Promise<NoticeAnswer>;
  readonly withdraw?: (key: string) => void;

  // pings: how often an app's window is pinged, and how long its answer may take (PING_EVERY_MS, PING_ANSWER_MS)
  constructor(private readonly conn: Connection, hello: WindowHello, private readonly shared: SharedState, client: ClientKind,
              pings: { everyMs: number; answerMs: number } = { everyMs: PING_EVERY_MS, answerMs: PING_ANSWER_MS }) {
    this.values = mapOf(hello.settings);
    this.inspected = mapOf(hello.inspect);
    this.others = mapOf(hello.other);
    this.folders = hello.folders ?? [];
    this.isFocused = hello.focused === true;
    this.isInUse = hello.inUse === true;
    this.isViewFocused = typeof hello.viewFocused === "boolean" ? hello.viewFocused : undefined;
    this.remoteAuthority = hello.remoteAuthority;
    shared.seed(hello.state);
    const authority = () => this.remoteAuthority;
    this.environment = {
      remoteName: hello.remoteName, web: hello.web === true, sessionId: hello.sessionId, variables: { ...hello.variables }, client,
      get remoteAuthority() { return authority(); },
    };
    const pickList = <M extends keyof CoreEvents>(m: M, told: (list: RemotePickList<PickItem>, p: CoreEvents[M]) => void) =>
      hearCore(conn, m, (p) => {
        const list = this.pickLists.get((p as { id: number }).id);
        if (list) told(list, p);
      });
    this.subscriptions = [
      handleCore(conn, "input.validate", async ({ id, value }) => {
        const validate = this.validators.get(id);
        return (validate && (await validate(value))) || null;
      }),
      hearCore(conn, "window.focus", (p) => this.focusTold(p)),
      hearCore(conn, "newChat.star", ({ id, star }) => this.newChats.get(id)?.star?.(star)),
      hearCore(conn, "newChat.typed", ({ id, task }) => this.newChats.get(id)?.typed?.(task)),
      hearCore(conn, "window.settings", ({ keys, values, inspect }) => {
        for (const key of keys) {
          setOrDelete(this.values, key, own(values, key));
          setOrDelete(this.inspected, key, own(inspect, key));
        }
        this.settingsChanged.fire([...keys]);
      }),
      hearCore(conn, "window.other", ({ keys, values }) => {
        for (const key of keys) if (OTHER_KEYS.has(key)) setOrDelete(this.others, key, own(values, key));
        this.othersChanged.fire([...keys]);
      }),
      hearCore(conn, "window.folders", ({ folders, remoteAuthority }) => {
        this.folders = folders;
        this.remoteAuthority = remoteAuthority;
        this.foldersChanged.fire(undefined);
      }),
      hearCore(conn, "window.environment", ({ remoteAuthority }) => {
        this.remoteAuthority = remoteAuthority;
      }),
      pickList("qp.value", (list, { value }) => list.toldValue(value)),
      pickList("qp.selection", (list, { version, indices }) => list.toldSelection(version, indices)),
      pickList("qp.active", (list, { version, indices }) => list.toldActive(version, indices)),
      pickList("qp.button", (list, { index }) => list.toldButton(index)),
      pickList("qp.accept", (list) => list.toldAccept()),
      pickList("qp.hidden", (list) => list.toldHidden()),
      conn.onClose(() => {
        for (const list of [...this.pickLists.values()]) list.lost();
      }),
    ];
    if (client === "app") {
      this.answers = this.pings = new Pings(conn, pings.everyMs, pings.answerMs);
      this.notice = async (n) => noticeAnswerOf(await this.dialog(call(this.conn, "host.notice", n)), n.actions.length);
      this.withdraw = (key) => tell(this.conn, "host.withdraw", { key });
    }
  }

  dispose(): void {
    this.pings?.dispose();
    for (const s of this.subscriptions.splice(0)) s.dispose();
    for (const list of [...this.pickLists.values()]) list.dispose();
    this.validators.clear();
    this.settingsChanged.dispose();
    this.othersChanged.dispose();
    this.focusChanged.dispose();
    this.useChanged.dispose();
    this.foldersChanged.dispose();
  }

  async message<A extends string | { title: string }>(level: MessageLevel, text: string, options?: MessageOptions, ...actions: A[]): Promise<A | undefined> {
    const titles = actions.map((a) => (typeof a === "string" ? a : a.title));
    return at(actions, await this.dialog(call(this.conn, "host.message", { level, text, options, actions: titles })));
  }

  async pick<T extends PickItem>(items: readonly T[], options?: PickOptions): Promise<T | undefined> {
    return at(items, await this.dialog(call(this.conn, "host.pick", { items: items.map(shownOf), options })));
  }

  async pickMany<T extends PickItem>(items: readonly T[], options?: PickOptions): Promise<T[] | undefined> {
    const indices = await this.dialog(call(this.conn, "host.pickMany", { items: items.map(shownOf), options }));
    return Array.isArray(indices) ? allAt(items, indices) : undefined;
  }

  quickPick<T extends PickItem>(options: QuickPickOptions): QuickPick<T> {
    const id = this.nextId++;
    const list = new RemotePickList<T>(id, {
      tell: (m, p) => tell(this.conn, m, p),
      closed: () => this.conn.closed,
      forget: () => this.pickLists.delete(id),
    });
    this.pickLists.set(id, list as unknown as RemotePickList<PickItem>);
    tell(this.conn, "qp.create", { id, options });
    return list;
  }

  async input(options: InputOptions = {}): Promise<string | undefined> {
    const { validateInput, ...shown } = options;
    const id = this.nextId++;
    if (validateInput) this.validators.set(id, validateInput);
    try {
      const value = await this.dialog(call(this.conn, "host.input", { id, options: shown, validates: !!validateInput }));
      return typeof value === "string" ? value : undefined;
    } finally {
      this.validators.delete(id);
    }
  }

  async choose(options: ChooseOptions): Promise<string[] | undefined> {
    const paths = await this.dialog(call(this.conn, "host.choose", { options }));
    return Array.isArray(paths) ? paths : undefined;
  }

  // (a newer form goes as host.newChatForm while it's open)
  async newChatDialog(form: NewChatForm, later?: NewChatForms): Promise<NewChatAnswer | undefined> {
    const id = this.nextId++;
    const told = later?.onDidChange((f) => tell(this.conn, "host.newChatForm", { id, form: f }));
    if (later) this.newChats.set(id, later);
    try {
      const answer = await this.dialog(call(this.conn, "host.newChat", { form: later?.last ?? form, ...(later ? { id } : {}), ...(later?.typed ? { typed: true } : {}) }));
      return answer && typeof answer === "object" ? answer : undefined;
    } finally {
      told?.dispose();
      this.newChats.delete(id);
    }
  }

  async saveTo(options: SaveOptions): Promise<string | undefined> {
    const path = await this.dialog(call(this.conn, "host.saveTo", { options }));
    return typeof path === "string" ? path : undefined;
  }

  // The task runs here; the window shows it till it's done (closed meanwhile: it runs on)
  progress<R>(options: { where: "window" | "notification"; title: string }, task: () => Promise<R>): Promise<R> {
    const id = this.nextId++;
    tell(this.conn, "host.progress", { id, where: options.where, title: options.title });
    let running: Promise<R>;
    try {
      running = Promise.resolve(task());
    } catch (err) {
      running = Promise.reject(err);
    }
    const ended = () => tell(this.conn, "host.progressEnd", { id });
    return running.then((v) => {
      ended();
      return v;
    }, (err: unknown) => {
      ended();
      throw err;
    });
  }

  statusMessage(text: string, ms: number): void {
    tell(this.conn, "host.statusMessage", { text, ms });
  }

  readonly settings: HostSettings = {
    get: <T>(key: string, fallback: T) => {
      const value = this.values.get(key);
      return value === undefined ? fallback : (value as T);
    },
    update: async (key, value, scope) => {
      const after = await call(this.conn, "host.settings.update", { key, value, scope });
      setOrDelete(this.values, key, after?.value);
      setOrDelete(this.inspected, key, after?.inspect);
    },
    inspect: (key) => this.inspected.get(key),
    other: <T>(section: string, key: string, fallback: T) => {
      const full = `${section}.${key}`;
      if (!this.known(full)) return fallback;
      const value = this.others.get(full);
      return value === undefined ? fallback : (value as T);
    },
    updateOther: async (section, key, value) => {
      const full = `${section}.${key}`;
      const known = this.known(full); // (one outside OTHER_SETTINGS is written, but never read back here: said once)
      const after = await call(this.conn, "host.settings.updateOther", { section, key, value });
      if (known) setOrDelete(this.others, full, after?.value);
    },
    watchOther: (keys) => {
      for (const key of keys) this.known(key);
      return (listener) => this.othersChanged.event((changed) => {
        const touched = keys.filter((k) => changed.includes(k));
        if (touched.length) listener(touched);
      });
    },
    onDidChange: this.settingsChanged.event,
  };

  readonly focus = ((self: RemoteHost) => ({
    get focused() { return self.isFocused; },
    onDidChange: self.focusChanged.event,
    get inUse() { return self.isInUse; },
    onDidChangeUse: self.useChanged.event,
    get viewFocused() { return self.isViewFocused; },
  }))(this);

  readonly clipboard = {
    read: async (): Promise<string> => {
      try {
        const text = await call(this.conn, "host.clipboard.read", {});
        return typeof text === "string" ? text : "";
      } catch (err) {
        if (this.conn.closed) return "";
        throw err;
      }
    },
    write: (text: string): Promise<void> => call(this.conn, "host.clipboard.write", { text }),
  };

  async openExternal(url: string): Promise<boolean> {
    return (await call(this.conn, "host.openExternal", { url })) === true;
  }

  async openFile(path: string): Promise<boolean> {
    return (await call(this.conn, "host.openFile", { path })) === true;
  }

  async openInApp(path: string): Promise<boolean> {
    return (await call(this.conn, "host.openInApp", { path })) === true;
  }

  async revealFile(path: string): Promise<void> {
    await call(this.conn, "host.revealFile", { path });
  }

  async openSettings(query: string): Promise<void> {
    await call(this.conn, "host.openSettings", { query });
  }

  async showView(): Promise<void> {
    await call(this.conn, "host.showView", {});
  }

  async reloadWindow(): Promise<void> {
    await call(this.conn, "host.reloadWindow", {});
  }

  workspaceFolders(): readonly WindowFolder[] {
    return this.folders;
  }

  readonly onDidChangeWorkspaceFolders: Event<void> = this.foldersChanged.event;

  readonly state = {
    get: <T>(key: string, fallback: T): T => this.shared.get(key, fallback),
    // (read at once, as VS Code's Memento has it; kept by the window that wrote it. One the window refused, or that
    // never reached it: the value before it again, unless another write changed it meanwhile)
    update: async (key: string, value: unknown): Promise<void> => {
      const before = this.shared.get<unknown>(key, NONE);
      this.shared.set(key, value);
      try {
        await call(this.conn, "host.state.update", { key, value });
      } catch (err) {
        if (this.shared.get<unknown>(key, NONE) === (value === undefined ? NONE : value)) this.shared.set(key, before === NONE ? undefined : before);
        throw err;
      }
    },
    keys: (): readonly string[] => this.shared.keys(),
  };

  // (the window's output channel: a session's lines go there only)
  readonly log = {
    info: (m: string) => tell(this.conn, "host.log", { level: "info", text: m }),
    warn: (m: string) => tell(this.conn, "host.log", { level: "warn", text: m }),
    error: (m: string) => tell(this.conn, "host.log", { level: "error", text: m }),
  };

  // A dialog's answer; null when the connection closed before it came (or was closed when it was asked), as Escape
  private async dialog<R>(asked: Promise<R>): Promise<R | null> {
    try {
      return await asked;
    } catch (err) {
      if (this.conn.closed) return null;
      throw err;
    }
  }

  // (for one change of the window's state: the focus first, if it changed, then the use)
  private focusTold({ focused, inUse, viewFocused }: CoreEvents["window.focus"]): void {
    const changed = (focused === true) !== this.isFocused;
    this.isFocused = focused === true;
    this.isInUse = inUse === true;
    this.isViewFocused = typeof viewFocused === "boolean" ? viewFocused : undefined;
    if (changed) this.focusChanged.fire(this.isFocused);
    this.useChanged.fire(this.isInUse);
  }

  // Whether full (another section's key) is one a window tells the core of; not: a warning, once
  private known(full: string): boolean {
    if (OTHER_KEYS.has(full)) return true;
    if (!this.warned.has(full)) {
      this.warned.add(full);
      this.log.warn(`${full} isn't in OTHER_SETTINGS (host.ts): a window across the connection doesn't tell it, so it reads as its fallback`);
    }
    return false;
  }
}

interface PickListLink {
  tell<M extends keyof WindowEvents>(m: M, p: WindowEvents[M]): void;
  closed(): boolean;
  forget(): void;
}

// A pick list shown in the window, as the core's caller sets and reads it: the caller's own items and buttons,
// and the active and selected ones as the window last told them (or the caller last set them).
//
// onDidHide fires as VS Code's extension host fires it: once for each show() that was hidden, by the window (the
// user's Escape, or the core's hide() once the window has done it) or by dispose() while it's still expected;
// the connection closed counts as Escape. (hidesAsked: the core's hide()s the window hasn't told it did yet, so
// a show() between them and its answer isn't taken as hidden.)
class RemotePickList<T extends PickItem> implements QuickPick<T> {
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
  private visible = false;
  private expectingHide = false;
  private hidesAsked = 0;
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

  constructor(private readonly id: number, private readonly link: PickListLink) {}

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
    this.update({ buttons: buttons.map((b) => ({ index: this.numberOf(b), icon: b.icon, tooltip: b.tooltip })) });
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
    if (this.disposed) return;
    this.visible = true;
    this.expectingHide = true;
    this.link.tell("qp.show", { id: this.id });
    // (no window to show it: closed at once, as Escape)
    if (this.link.closed()) queueMicrotask(() => this.disposed || this.lost());
  }

  hide(): void {
    if (this.disposed) return;
    if (this.visible) {
      this.visible = false;
      this.hidesAsked++;
    }
    this.link.tell("qp.hide", { id: this.id });
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.didHide();
    for (const e of [this.valueChanged, this.selectionChanged, this.buttonPressed, this.accepted, this.hidden]) e.dispose();
    this.link.tell("qp.dispose", { id: this.id });
    this.link.forget();
  }

  // What the window tells (CoreEvents' qp.*)
  toldValue(value: string): void {
    this.valueChanged.fire(value);
  }
  toldSelection(version: number, indices: readonly number[]): void {
    const items = this.itemsAt(version, indices);
    if (!items) return; // (of items too old to name)
    this.selected = items;
    this.selectionChanged.fire(items);
  }
  toldActive(version: number, indices: readonly number[]): void {
    const items = this.itemsAt(version, indices);
    if (items) this.active = items;
  }
  toldButton(index: number): void {
    const button = at(this.numbered, index);
    if (button) this.buttonPressed.fire(button);
  }
  toldAccept(): void {
    this.accepted.fire(undefined);
  }
  toldHidden(): void {
    if (this.hidesAsked > 0) this.hidesAsked--;
    else this.visible = false; // (the user's Escape)
    this.didHide();
  }
  // The connection closed: hidden, as Escape
  lost(): void {
    this.visible = false;
    this.hidesAsked = 0;
    this.didHide();
  }

  private didHide(): void {
    if (!this.expectingHide) return;
    this.expectingHide = this.visible; // (shown again meanwhile: its own hide is still to come)
    this.hidden.fire(undefined);
  }

  private update(p: Omit<WindowEvents["qp.update"], "id">): void {
    if (!this.disposed) this.link.tell("qp.update", { id: this.id, ...p });
  }

  // Where items are in the items shown (those that aren't, left out, as VsCodeHost leaves them)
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
