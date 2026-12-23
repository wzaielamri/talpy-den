// A HostServices a core test scripts: what it was asked is in `recorded`, what it answers in `answer`
// (none: undefined, as when Escape is pressed), its settings in `values` and `others`.

import { Emitter } from "../src/events";
import type {
  ChooseOptions, HostServices, HostSettings, InputOptions, MessageLevel, MessageOptions, NewChatForms, NoticeAnswer, NoticeRequest, PickButton, PickItem, PickOptions,
  QuickPick, QuickPickOptions, SaveOptions, SettingScope, WindowFolder,
} from "../src/host";
import type { ClientKind } from "../src/protocol/hello";
import type { NewChatAnswer, NewChatForm } from "../src/shared/newChat";

// A pick list a test drives as a user would: types in it, presses a title bar button, ticks items, accepts or
// closes it; what the caller set on it stays readable (items, buttons, busy…)
export class FakeQuickPick<T extends PickItem> implements QuickPick<T> {
  items: readonly T[] = [];
  activeItems: readonly T[] = [];
  selectedItems: readonly T[] = [];
  buttons: readonly PickButton[] = [];
  busy = false;
  keepScrollPosition = false;
  shown = false;
  disposed = false;
  private valueChanged = new Emitter<string>();
  private selectionChanged = new Emitter<readonly T[]>();
  private buttonPressed = new Emitter<PickButton>();
  private accepted = new Emitter<void>();
  private hidden = new Emitter<void>();
  readonly onDidChangeValue = this.valueChanged.event;
  readonly onDidChangeSelection = this.selectionChanged.event;
  readonly onDidTriggerButton = this.buttonPressed.event;
  readonly onDidAccept = this.accepted.event;
  readonly onDidHide = this.hidden.event;

  constructor(readonly options: QuickPickOptions) {}

  show(): void {
    this.shown = true;
  }

  hide(): void {
    if (!this.shown) return;
    this.shown = false;
    this.hidden.fire(undefined);
  }

  dispose(): void {
    this.hide();
    this.disposed = true;
  }

  type(value: string): void {
    this.valueChanged.fire(value);
  }

  press(button: PickButton): void {
    this.buttonPressed.fire(button);
  }

  select(items: readonly T[]): void {
    this.selectedItems = items;
    this.selectionChanged.fire(items);
  }

  // Enter, on item when given: it's the selection, told first (as VS Code tells it, before the accept)
  accept(item?: T): void {
    if (item) this.select([item]);
    this.accepted.fire(undefined);
  }
}

export class FakeHost implements HostServices {
  recorded = {
    messages: [] as { level: MessageLevel; text: string; options?: MessageOptions; actions: string[] }[],
    picks: [] as { items: readonly PickItem[]; options?: PickOptions }[],
    inputs: [] as InputOptions[],
    choices: [] as ChooseOptions[],
    newChats: [] as NewChatForm[], // (the New Chat dialogs shown: the app's)
    saves: [] as SaveOptions[],
    progress: [] as { where: "window" | "notification"; title: string }[],
    quickPicks: [] as FakeQuickPick<PickItem>[],
    external: [] as string[],
    files: [] as string[],
    inApp: [] as string[],
    revealed: [] as string[],
    settingsOpened: [] as string[],
    views: 0,
    reloads: 0,
    // section "talpyDen" or another; scope as the caller gave it (none: the host's default, global)
    updates: [] as { section: string; key: string; value: unknown; scope?: SettingScope }[],
    status: [] as string[],
    logs: [] as string[],
  };

  answer: {
    // the action to click: its index among the buttons, or its title (the first of that title)
    message?: (text: string, actions: string[]) => string | number | undefined;
    pick?: (items: readonly PickItem[]) => PickItem | undefined;
    pickMany?: (items: readonly PickItem[]) => PickItem[] | undefined;
    // (it may call o.validateInput with what's "typed", and await its answer: a window across the connection asks
    // the core's)
    input?: (o: InputOptions) => string | undefined | Promise<string | undefined>;
    choose?: (o: ChooseOptions) => string[] | undefined;
    // the New Chat dialog's answer, as its page gives it (undefined: its page went); later: its newer forms, as the
    // dialog would show them (the last one: later.last)
    newChat?: (form: NewChatForm, later?: NewChatForms) => NewChatAnswer | undefined | Promise<NewChatAnswer | undefined>;
    saveTo?: (o: SaveOptions) => string | undefined;
    openInApp?: (path: string) => boolean;
    // (a FakeHost with notices) a notice's answer: an action's index, a reply's text, or null
    notice?: (n: NoticeRequest) => NoticeAnswer | Promise<NoticeAnswer>;
  } = {};

  values = new Map<string, unknown>(); // talpyDen.<key> -> value
  others = new Map<string, unknown>(); // "section.key" -> value
  clip = "";
  folders: WindowFolder[] = [];
  kept = new Map<string, unknown>(); // what state keeps, by key
  // variables: a copy of the process's environment as the host is made, which a test changes as it likes
  // (another window's XDG_CACHE_HOME, CLAUDE_CONFIG_DIR) without touching the process's; client: the options' (VS
  // Code's window unless said)
  environment: { remoteName?: string; remoteAuthority?: string; web: boolean; sessionId: string; variables: NodeJS.ProcessEnv; client: ClientKind };

  private settingsChanged = new Emitter<string[]>();
  private focusChanged = new Emitter<boolean>();
  private useChanged = new Emitter<boolean>();
  private foldersChanged = new Emitter<void>();
  private watchers = new Set<{ keys: readonly string[]; listener: (keys: string[]) => void }>(); // (settings.watchOther's, until disposed)
  private isFocused = false;
  private isActive: boolean | undefined; // set: the window is in use whatever its focus (VS Code's `active`)
  private isViewFocused: boolean | undefined; // set: the app's, whether its dashboard's window has the focus

  // A chat's notifications with the desktop's touches (the app's host has them; VS Code's doesn't), made with
  // { notices: true }: recorded as notices (and withdrawn), answered by answer.notice (none: null, as closed)
  notice?: (n: NoticeRequest) => Promise<NoticeAnswer>;
  withdraw?: (key: string) => void;
  notices: NoticeRequest[] = [];
  withdrawn: string[] = [];

  constructor(options: { client?: ClientKind; notices?: boolean } = {}) {
    this.environment = { web: false, sessionId: "fake-window", variables: { ...process.env }, client: options.client ?? "vscode" };
    if (options.notices) {
      this.notice = async (n) => {
        this.notices.push(n);
        return (await this.answer.notice?.(n)) ?? null;
      };
      this.withdraw = (key) => void this.withdrawn.push(key);
    }
  }

  // Sets a talpyDen setting, as the user would, and tells the listeners (undefined: set nowhere again, as VS
  // Code's update(key, undefined) leaves it: read, it's the fallback)
  set(key: string, value: unknown): void {
    if (value === undefined) this.values.delete(key);
    else this.values.set(key, value);
    this.settingsChanged.fire([key]);
  }

  // Sets another section's setting ("editor.fontFamily"), as the user would, and tells its watchers (undefined:
  // set nowhere again)
  setOther(fullKey: string, value: unknown): void {
    if (value === undefined) this.others.delete(fullKey);
    else this.others.set(fullKey, value);
    for (const w of [...this.watchers]) {
      const touched = w.keys.filter((k) => k === fullKey);
      if (touched.length && this.watchers.has(w)) w.listener(touched);
    }
  }

  // How many listen to other sections' settings (settings.watchOther, not disposed yet)
  get watching(): number {
    return this.watchers.size;
  }

  // (the focus told before the use, as VS Code's host tells them: host.ts)
  setFocused(focused: boolean): void {
    this.isFocused = focused;
    this.focusChanged.fire(focused);
    this.useChanged.fire(this.isActive ?? focused);
  }

  // The app's: which of its windows has the focus, the dashboard's (view) or another (a Talpy Chat window), or none,
  // told as one change of the window's state
  setAppFocus(focus: "view" | "other" | undefined): void {
    this.isViewFocused = focus === "view";
    const focused = focus !== undefined;
    const changed = focused !== this.isFocused;
    this.isFocused = focused;
    if (changed) this.focusChanged.fire(focused);
    this.useChanged.fire(this.isActive ?? focused);
  }

  // The window is in use or not, as VS Code's `active` says (the focus unchanged)
  setActive(active: boolean): void {
    this.isActive = active;
    this.useChanged.fire(active);
  }

  // Changes the open folders and tells the listeners
  setFolders(folders: WindowFolder[]): void {
    this.folders = folders;
    this.foldersChanged.fire(undefined);
  }

  async message<A extends string | { title: string }>(level: MessageLevel, text: string, options?: MessageOptions, ...actions: A[]): Promise<A | undefined> {
    const titles = actions.map((a) => (typeof a === "string" ? a : a.title));
    this.recorded.messages.push({ level, text, options, actions: titles });
    const chosen = this.answer.message?.(text, titles);
    return (typeof chosen === "number" ? actions[chosen] : actions.find((_, i) => titles[i] === chosen)) as A | undefined;
  }

  async pick<T extends PickItem>(items: readonly T[], options?: PickOptions): Promise<T | undefined> {
    this.recorded.picks.push({ items, options });
    return this.answer.pick?.(items) as T | undefined;
  }

  async pickMany<T extends PickItem>(items: readonly T[], options?: PickOptions): Promise<T[] | undefined> {
    this.recorded.picks.push({ items, options });
    return this.answer.pickMany?.(items) as T[] | undefined;
  }

  quickPick<T extends PickItem>(options: QuickPickOptions): QuickPick<T> {
    const qp = new FakeQuickPick<T>(options);
    this.recorded.quickPicks.push(qp as unknown as FakeQuickPick<PickItem>);
    return qp;
  }

  async input(options: InputOptions = {}): Promise<string | undefined> {
    this.recorded.inputs.push(options);
    return this.answer.input?.(options);
  }

  async choose(options: ChooseOptions): Promise<string[] | undefined> {
    this.recorded.choices.push(options);
    return this.answer.choose?.(options);
  }

  async newChatDialog(form: NewChatForm, later?: NewChatForms): Promise<NewChatAnswer | undefined> {
    this.recorded.newChats.push(later?.last ?? form);
    return this.answer.newChat?.(later?.last ?? form, later);
  }

  async saveTo(options: SaveOptions): Promise<string | undefined> {
    this.recorded.saves.push(options);
    return this.answer.saveTo?.(options);
  }

  progress<R>(options: { where: "window" | "notification"; title: string }, task: () => Promise<R>): Promise<R> {
    this.recorded.progress.push({ where: options.where, title: options.title });
    return task();
  }

  statusMessage(text: string, _ms: number): void {
    this.recorded.status.push(text);
  }

  readonly settings: HostSettings = {
    get: <T>(key: string, fallback: T) => (this.values.has(key) ? (this.values.get(key) as T) : fallback),
    update: async (key, value, scope) => {
      this.recorded.updates.push({ section: "talpyDen", key, value, scope });
      this.set(key, value);
    },
    updateOther: async (section, key, value) => {
      this.recorded.updates.push({ section, key, value, scope: "global" });
      this.setOther(`${section}.${key}`, value);
    },
    watchOther: (keys) => (listener) => {
      const watcher = { keys, listener };
      this.watchers.add(watcher);
      return { dispose: () => void this.watchers.delete(watcher) };
    },
    // (as VS Code's, for any key: what's set where; FakeHost keeps the user's settings only)
    inspect: (key) => ({ global: this.values.get(key) }),
    other: <T>(section: string, key: string, fallback: T) => (this.others.has(`${section}.${key}`) ? (this.others.get(`${section}.${key}`) as T) : fallback),
    onDidChange: this.settingsChanged.event,
  };

  readonly focus = ((self: FakeHost) => ({
    get focused() { return self.isFocused; },
    onDidChange: self.focusChanged.event,
    get inUse() { return self.isActive ?? self.isFocused; },
    onDidChangeUse: self.useChanged.event,
    get viewFocused() { return self.isViewFocused; },
  }))(this);

  readonly clipboard = {
    read: async () => this.clip,
    write: async (text: string) => { this.clip = text; },
  };

  async openExternal(url: string): Promise<boolean> {
    this.recorded.external.push(url);
    return true;
  }

  async openFile(path: string): Promise<boolean> {
    this.recorded.files.push(path);
    return true;
  }

  async openInApp(path: string): Promise<boolean> {
    this.recorded.inApp.push(path);
    return this.answer.openInApp?.(path) ?? true;
  }

  async revealFile(path: string): Promise<void> {
    this.recorded.revealed.push(path);
  }

  async openSettings(query: string): Promise<void> {
    this.recorded.settingsOpened.push(query);
  }

  async showView(): Promise<void> {
    this.recorded.views++;
  }

  async reloadWindow(): Promise<void> {
    this.recorded.reloads++;
  }

  workspaceFolders(): readonly WindowFolder[] {
    return this.folders;
  }

  readonly onDidChangeWorkspaceFolders = this.foldersChanged.event;

  readonly state = {
    get: <T>(key: string, fallback: T) => (this.kept.has(key) ? (this.kept.get(key) as T) : fallback),
    // (undefined: the key is gone, as VS Code's Memento has it)
    update: async (key: string, value: unknown) => void (value === undefined ? this.kept.delete(key) : this.kept.set(key, value)),
    keys: (): readonly string[] => [...this.kept.keys()],
  };

  readonly log = {
    info: (m: string) => void this.recorded.logs.push(`info ${m}`),
    warn: (m: string) => void this.recorded.logs.push(`warn ${m}`),
    error: (m: string) => void this.recorded.logs.push(`error ${m}`),
  };
}
