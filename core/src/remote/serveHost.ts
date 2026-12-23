// The window's side of its host across the connection (the wire: methods.ts; the core's side: remoteHost.ts). It
// answers the core's requests with the window's own HostServices (VS Code: VsCodeHost), and tells the core what
// changes in the window, so RemoteHost's mirror of it stays current.
//
// Order at connect: serveHost is built first and answers requests at once, but holds its events till
// start(). The window sends its hello built from snapshot() and calls start() on the welcome; the core builds
// RemoteHost from the hello before it welcomes. So nothing that changes between the snapshot and the welcome is
// lost: it's sent after the hello, in order. Each event carries the values as they were when the change came.
//
// What it tells:
// - window.focus: one per change of the window's state. VS Code fires onDidChange then onDidChangeUse for one;
//   that pair is one event, and a change of the use alone is one too.
// - window.settings: the keys onDidChange names, with each one's value and inspect.
// - window.other: OTHER_SETTINGS, through one watchOther.
// - window.folders: the folders, and the remote authority as it is with them. refreshEnvironment() tells the
//   remote authority when it may have changed otherwise (VS Code: the visible editors did).
// - qp.*: a pick list the core made is the host's own quickPick. The rows and buttons that come back are indices
//   (of the version of the items they're rows of) and numbers (of the core's buttons). The cursor's rows
//   (activeItems, which no event tells) go first, before any event of the pick list, when they moved; at Enter
//   the selection goes too, when it changed without an event.
//
// The connection closed: the pick lists the core made are disposed, and its progress ends. A message or input
// box shown stays till the user closes it (VS Code can't close one), and its answer goes nowhere.
// Nothing here is logged: what crosses carries chat text, paths and settings values.

import { helperEnv } from "../agents/claudeCode/backend";
import { type Disposable, Emitter } from "../events";
import { type HostServices, type InputOptions, OTHER_SETTINGS, type PickButton, type PickItem, type QuickPick } from "../host";
import type { Connection } from "../protocol/connection";
import type { WindowHello } from "../protocol/hello";
import type { NewChatForm } from "../shared/newChat";
import { callCore, type CoreEvents, handle, hear, type Inspected, KEPT_VERSIONS, tellCore, type WindowEvents, type WireButton } from "./methods";

export interface ServedHost extends Disposable {
  snapshot(): Omit<WindowHello, "editor" | "chats" | "pages">; // the hello's part, as the host is now
  start(): void; // send what changed since the snapshot (queued until now), then each change as it comes
  refreshEnvironment(): void; // the window's remote authority may have changed (VS Code: its visible editors did)
}

type Send = <M extends keyof CoreEvents>(m: M, p: CoreEvents[M]) => void;

// A full key of another section ("terminal.integrated.fontFamily") as other() takes it: its section and key
function sectionAndKey(full: string): [string, string] {
  const dot = full.lastIndexOf(".");
  return [full.slice(0, dot), full.slice(dot + 1)];
}

// keys' values as read, the undefined ones left out (they'd be left out of the JSON anyway)
function valuesOf<V>(keys: readonly string[], read: (key: string) => V | undefined): Record<string, V> {
  return Object.fromEntries(keys.flatMap((key) => {
    const value = read(key);
    return value === undefined ? [] : [[key, value]];
  }));
}

export function serveHost(conn: Connection, host: HostServices, settingKeys: readonly string[]): ServedHost {
  let started = false;
  let disposed = false;
  let held: (() => void)[] = [];
  const send: Send = (m, p) => {
    if (disposed) return;
    if (started) tellCore(conn, m, p);
    else held.push(() => tellCore(conn, m, p));
  };
  const pickLists = new Map<number, ServedPickList>();
  const progresses = new Map<number, () => void>(); // (each one's end)
  const newChats = new Map<number, (form: NewChatForm) => void>(); // (each open New Chat dialog's newer form)
  let toldAuthority: string | undefined;
  let focusAhead = false; // (onDidChange heard, its onDidChangeUse not yet)

  const settings = (keys: readonly string[]) => ({
    values: valuesOf(keys, (key) => host.settings.get<unknown>(key, undefined)),
    inspect: valuesOf<Inspected>(keys, (key) => host.settings.inspect(key)),
  });
  const others = (keys: readonly string[]) => valuesOf(keys, (full) => host.settings.other<unknown>(...sectionAndKey(full), undefined));
  // (the app's: whether its dashboard's window has the focus; VS Code's window tells none)
  const viewFocused = (): { viewFocused?: boolean } => (host.focus.viewFocused === undefined ? {} : { viewFocused: host.focus.viewFocused });
  const tellFocus = () => {
    focusAhead = false;
    send("window.focus", { focused: host.focus.focused, inUse: host.focus.inUse, ...viewFocused() });
  };
  const tellAuthority = (remoteAuthority: string | undefined) => {
    toldAuthority = remoteAuthority;
    return remoteAuthority;
  };
  const closeAll = () => {
    for (const list of pickLists.values()) list.dispose();
    pickLists.clear();
    for (const end of progresses.values()) end();
    progresses.clear();
  };

  const subscriptions: Disposable[] = [
    // What changes in the window
    host.focus.onDidChange(() => {
      focusAhead = true;
      queueMicrotask(() => focusAhead && tellFocus()); // (a host that tells the focus alone)
    }),
    host.focus.onDidChangeUse(tellFocus),
    host.settings.onDidChange((keys) => send("window.settings", { keys: [...keys], ...settings(keys) })),
    host.settings.watchOther(OTHER_SETTINGS)((keys) => send("window.other", { keys: [...keys], values: others(keys) })),
    host.onDidChangeWorkspaceFolders(() =>
      send("window.folders", { folders: [...host.workspaceFolders()], remoteAuthority: tellAuthority(host.environment.remoteAuthority) })),

    // The core's requests
    handle(conn, "host.ping", () => null),
    handle(conn, "host.message", async ({ level, text, options, actions }) => {
      const items = actions.map((title) => ({ title })); // (objects: two of one title stay apart)
      const chosen = await host.message(level, text, options, ...items);
      return indexIn(items, chosen);
    }),
    // (the app's; a window without one is never asked: as if it was closed)
    handle(conn, "host.notice", async (n) => (host.notice ? await host.notice(n) : null)),
    handle(conn, "host.pick", async ({ items, options }) => indexIn(items, await host.pick(items, options))),
    handle(conn, "host.pickMany", async ({ items, options }) => {
      const chosen = await host.pickMany(items, options);
      return chosen ? chosen.flatMap((item) => indexIn(items, item) ?? []) : null;
    }),
    handle(conn, "host.input", async ({ id, options, validates }) => {
      const shown: InputOptions = { ...options };
      if (validates) {
        shown.validateInput = async (value) => {
          try {
            return await callCore(conn, "input.validate", { id, value });
          } catch {
            return null; // (the core's gone: nothing to say)
          }
        };
      }
      return (await host.input(shown)) ?? null;
    }),
    handle(conn, "host.choose", async ({ options }) => (await host.choose(options)) ?? null),
    // (id: its newer forms come as host.newChatForm)
    handle(conn, "host.newChat", async ({ form, id, typed }) => {
      if (typeof id !== "number") return (await host.newChatDialog(form)) ?? null;
      const later = new Emitter<NewChatForm>();
      const forms = {
        last: form, onDidChange: later.event, star: (star: unknown) => void tellCore(conn, "newChat.star", { id, star }),
        ...(typed ? { typed: (task: unknown) => void tellCore(conn, "newChat.typed", { id, task }) } : {}),
      };
      newChats.set(id, (f) => {
        forms.last = f;
        later.fire(f);
      });
      try {
        return (await host.newChatDialog(form, forms)) ?? null;
      } finally {
        newChats.delete(id);
        later.dispose();
      }
    }),
    handle(conn, "host.saveTo", async ({ options }) => (await host.saveTo(options)) ?? null),
    handle(conn, "host.clipboard.read", () => host.clipboard.read()),
    handle(conn, "host.clipboard.write", ({ text }) => host.clipboard.write(text)),
    handle(conn, "host.openExternal", ({ url }) => host.openExternal(url)),
    handle(conn, "host.openFile", ({ path }) => host.openFile(path)),
    handle(conn, "host.openInApp", ({ path }) => host.openInApp(path)),
    handle(conn, "host.revealFile", ({ path }) => host.revealFile(path)),
    handle(conn, "host.openSettings", ({ query }) => host.openSettings(query)),
    handle(conn, "host.showView", () => host.showView()),
    handle(conn, "host.reloadWindow", () => host.reloadWindow()),
    handle(conn, "host.settings.update", async ({ key, value, scope }) => {
      await host.settings.update(key, value, scope);
      return { value: host.settings.get<unknown>(key, undefined), inspect: host.settings.inspect(key) };
    }),
    handle(conn, "host.settings.updateOther", async ({ section, key, value }) => {
      await host.settings.updateOther(section, key, value);
      return { value: host.settings.other<unknown>(section, key, undefined) };
    }),
    handle(conn, "host.state.update", ({ key, value }) => host.state.update(key, value)),

    // The core's events
    hear(conn, "host.statusMessage", ({ text, ms }) => host.statusMessage(text, ms)),
    hear(conn, "host.withdraw", ({ key }) => host.withdraw?.(key)),
    hear(conn, "host.progress", ({ id, where, title }) => {
      const ended = new Promise<void>((done) => progresses.set(id, done));
      host.progress({ where, title }, () => ended).catch(() => undefined);
    }),
    hear(conn, "host.newChatForm", ({ id, form }) => newChats.get(id)?.(form)),
    hear(conn, "host.progressEnd", ({ id }) => {
      progresses.get(id)?.();
      progresses.delete(id);
    }),
    hear(conn, "host.log", ({ level, text }) => {
      if (level === "info" || level === "warn" || level === "error") host.log[level](text);
    }),
    hear(conn, "qp.create", ({ id, options }) => {
      if (!pickLists.has(id)) pickLists.set(id, new ServedPickList(id, host.quickPick(options), send));
    }),
    hear(conn, "qp.update", (p) => pickLists.get(p.id)?.update(p)),
    hear(conn, "qp.show", ({ id }) => pickLists.get(id)?.qp.show()),
    hear(conn, "qp.hide", ({ id }) => pickLists.get(id)?.qp.hide()),
    hear(conn, "qp.dispose", ({ id }) => {
      const list = pickLists.get(id);
      pickLists.delete(id);
      list?.dispose();
    }),
    conn.onClose(closeAll),
  ];

  return {
    snapshot() {
      if (!started) held = []; // (what was held is in the snapshot already)
      const env = host.environment;
      const { values, inspect } = settings(settingKeys);
      const variables = helperEnv(env.variables);
      return {
        sessionId: env.sessionId, remoteName: env.remoteName, remoteAuthority: tellAuthority(env.remoteAuthority), web: env.web,
        focused: host.focus.focused, inUse: host.focus.inUse, ...viewFocused(),
        folders: [...host.workspaceFolders()],
        settings: values,
        inspect,
        other: others(OTHER_SETTINGS),
        state: valuesOf(host.state.keys(), (key) => host.state.get<unknown>(key, undefined)),
        variables: valuesOf(Object.keys(variables), (key) => variables[key]),
      };
    },
    start() {
      if (started) return;
      started = true;
      for (const f of held.splice(0)) f();
    },
    refreshEnvironment() {
      const remoteAuthority = host.environment.remoteAuthority;
      if (remoteAuthority !== toldAuthority) send("window.environment", { remoteAuthority: tellAuthority(remoteAuthority) });
    },
    dispose() {
      disposed = true;
      for (const s of subscriptions.splice(0)) s.dispose();
      closeAll();
      held = [];
    },
  };
}

// item's index in items (which the window was given), or null
function indexIn<T>(items: readonly T[], item: T | undefined): number | null {
  const index = item === undefined ? -1 : items.indexOf(item);
  return index < 0 ? null : index;
}

const same = <T>(a: readonly T[], b: readonly T[]) => a.length === b.length && a.every((x, i) => x === b[i]);

// A pick list the core made, as the window's host shows it: the rows of each version of its items (the last
// KEPT_VERSIONS, as the core keeps them), its buttons by the core's numbers, and the active and selected rows the
// core was last told of
class ServedPickList {
  private version = 0;
  private readonly rows = new Map<number, PickItem[]>();
  private readonly spots = new WeakMap<PickItem, { version: number; index: number }>();
  private readonly buttons = new Map<number, PickButton>();
  private readonly numbers = new Map<PickButton, number>();
  private toldActive: readonly PickItem[] = [];
  private toldSelected: readonly PickItem[] = [];
  private readonly subscriptions: Disposable[];

  constructor(private readonly id: number, readonly qp: QuickPick<PickItem>, private readonly send: Send) {
    this.subscriptions = [
      qp.onDidChangeValue((value) => {
        this.cursor();
        send("qp.value", { id, value });
      }),
      qp.onDidChangeSelection((items) => {
        this.cursor();
        this.selection(items);
      }),
      qp.onDidTriggerButton((button) => {
        const index = this.numbers.get(button);
        if (index === undefined) return;
        this.cursor();
        send("qp.button", { id, index });
      }),
      qp.onDidAccept(() => {
        this.cursor();
        if (!same(qp.selectedItems, this.toldSelected)) this.selection(qp.selectedItems);
        send("qp.accept", { id });
      }),
      qp.onDidHide(() => send("qp.hidden", { id })),
    ];
  }

  update(p: WindowEvents["qp.update"]): void {
    const { version } = p;
    if (p.keepScrollPosition !== undefined) this.qp.keepScrollPosition = p.keepScrollPosition;
    if (p.items && version !== undefined) {
      this.version = version;
      const rows = p.items; // (fresh objects, this window's rows of that version)
      rows.forEach((row, index) => this.spots.set(row, { version, index }));
      this.rows.set(version, rows);
      for (const v of this.rows.keys()) if (v <= version - KEPT_VERSIONS) this.rows.delete(v);
      this.qp.items = rows;
    }
    if (p.buttons) this.qp.buttons = p.buttons.map((b) => this.button(b));
    if (p.active && version !== undefined) {
      this.qp.activeItems = this.rowsAt(version, p.active);
      this.toldActive = [...this.qp.activeItems];
    }
    if (p.selected && version !== undefined) {
      this.qp.selectedItems = this.rowsAt(version, p.selected);
      this.toldSelected = [...this.qp.selectedItems];
    }
    if (p.busy !== undefined) this.qp.busy = p.busy;
  }

  dispose(): void {
    for (const s of this.subscriptions.splice(0)) s.dispose(); // (first: its hiding isn't told)
    this.qp.dispose();
  }

  // The rows under the cursor, told when they moved
  private cursor(): void {
    const items = this.qp.activeItems;
    if (same(items, this.toldActive)) return;
    this.toldActive = [...items];
    const where = this.where(items);
    if (where) this.send("qp.active", { id: this.id, ...where });
  }

  private selection(items: readonly PickItem[]): void {
    this.toldSelected = [...items];
    const where = this.where(items);
    if (where) this.send("qp.selection", { id: this.id, ...where });
  }

  // The newest kept version rows are of, and their indices in it; no rows: the version shown, no index. Rows of
  // no version kept name nothing: undefined (not told)
  private where(rows: readonly PickItem[]): { version: number; indices: number[] } | undefined {
    if (!rows.length) return { version: this.version, indices: [] };
    const spots = rows.flatMap((row) => {
      const spot = this.spots.get(row);
      return spot && this.rows.has(spot.version) ? [spot] : [];
    });
    if (!spots.length) return undefined;
    const version = Math.max(...spots.map((s) => s.version));
    return { version, indices: spots.filter((s) => s.version === version).map((s) => s.index) };
  }

  private rowsAt(version: number, indices: readonly number[]): PickItem[] {
    const rows = this.rows.get(version) ?? [];
    return indices.flatMap((i) => (Number.isInteger(i) && i >= 0 && i < rows.length ? [rows[i]] : []));
  }

  // The window's button for the core's number: the same object each time (VsCodeHost then shows the same VS
  // Code button), a new one if its icon or tooltip changed
  private button({ index, icon, tooltip }: WireButton): PickButton {
    let button = this.buttons.get(index);
    if (!button || button.icon !== icon || button.tooltip !== tooltip) {
      button = { icon, tooltip };
      this.buttons.set(index, button);
      this.numbers.set(button, index);
    }
    return button;
  }
}
