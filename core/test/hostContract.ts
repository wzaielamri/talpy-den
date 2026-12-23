// What every HostServices does as the core relies on it (host.ts), run on the worlds a test file makes: in-process
// (FakeHost itself, with no core) and connected (RemoteHost in the core, serveHost(FakeHost) in the window,
// over connectionPair: hostConnection.test.ts). fake is what a test drives as the user would, and reads what the
// window was asked; host is what the core is given; settle() lets what's on its way arrive (in-process: a turn;
// connected: one round trip). prepare sets the window up before the host is made from it (its settings,
// folders, environment: a connected window's hello carries them as they are then).

import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { helperEnv } from "../src/agents/claudeCode/backend";
import { Emitter } from "../src/events";
import type { ChooseOptions, HostServices, NewChatForms, PickButton, PickItem, SaveOptions, WindowFolder } from "../src/host";
import type { NewChatAnswer, NewChatForm } from "../src/shared/newChat";
import type { FakeHost } from "./fakeHost";

export interface HostWorld { host: HostServices; fake: FakeHost; settle(): Promise<void> }
export type MakeHostWorld = (prepare?: (fake: FakeHost) => void) => HostWorld;

// The talpyDen keys the contract's window declares (a connected window's hello carries these)
export const CONTRACT_KEYS: readonly string[] = ["reopenIn", "chatPets", "showPet", "newChatModel"];

// What a pick list shows of an item (its own fields aside)
const row = (i: PickItem) => ({
  label: i.label, description: i.description, detail: i.detail, picked: i.picked, alwaysShow: i.alwaysShow, separator: i.separator, icon: i.icon,
});

export function hostContract(label: string, make: MakeHostWorld): void {
  describe(label, () => {
    test("message returns the caller's own action, undefined when dismissed", async () => {
      const { host, fake } = make();
      const open = { title: "Open", n: 1 };
      const later = { title: "Later", n: 2 };
      fake.answer.message = (_text, titles) => titles.indexOf("Later");
      assert.equal(await host.message("warning", "Open the chat?", { modal: true, detail: "It waits for you" }, open, later), later);
      fake.answer.message = () => "B";
      assert.equal(await host.message("info", "Which?", undefined, "A", "B"), "B");
      fake.answer.message = () => undefined;
      assert.equal(await host.message("error", "It failed", undefined, open), undefined, "dismissed");
      assert.equal(await host.message("info", "No actions"), undefined);
      assert.deepEqual(fake.recorded.messages, [
        { level: "warning", text: "Open the chat?", options: { modal: true, detail: "It waits for you" }, actions: ["Open", "Later"] },
        { level: "info", text: "Which?", options: undefined, actions: ["A", "B"] },
        { level: "error", text: "It failed", options: undefined, actions: ["Open"] },
        { level: "info", text: "No actions", options: undefined, actions: [] },
      ]);
    });

    test("two actions with one title stay apart", async () => {
      const { host, fake } = make();
      const same = [{ title: "Open", n: 1 }, { title: "Draft", n: 2 }, { title: "Open", n: 3 }];
      fake.answer.message = () => 2;
      assert.equal(await host.message("warning", "Which?", undefined, ...same), same[2], "the last Open, not the first");
      fake.answer.message = () => 0;
      assert.equal(await host.message("warning", "Which?", undefined, ...same), same[0]);
    });

    test("pick returns the caller's item; separators and icons pass", async () => {
      const { host, fake } = make();
      type Item = PickItem & { host?: string };
      const items: Item[] = [
        { label: "SSH hosts", separator: true },
        { label: "lab", icon: "server", description: "me@lab", detail: "Remote-SSH", host: "lab" },
        { label: "$(package) box", alwaysShow: true, picked: true, host: "box" },
      ];
      fake.answer.pick = (shown) => shown[1];
      const options = { title: "Pick a host", placeHolder: "Its name", matchOnDescription: true, matchOnDetail: false, ignoreFocusOut: true };
      assert.equal(await host.pick(items, options), items[1], "the caller's own");
      assert.deepEqual(fake.recorded.picks[0].items.map(row), items.map(row));
      assert.deepEqual(fake.recorded.picks[0].options, options);
      fake.answer.pick = () => undefined;
      assert.equal(await host.pick(items), undefined, "Escape");
      assert.equal(fake.recorded.picks[1].options, undefined);
    });

    test("pickMany returns the caller's items", async () => {
      const { host, fake } = make();
      const items = [{ label: "lab", id: 1 }, { label: "box", id: 2 }, { label: "pod", id: 3 }];
      fake.answer.pickMany = (shown) => [shown[0], shown[2]];
      const picked = await host.pickMany(items, { title: "Hosts" });
      assert.ok(picked);
      assert.equal(picked.length, 2);
      assert.equal(picked[0], items[0], "the caller's own");
      assert.equal(picked[1], items[2]);
      assert.deepEqual(fake.recorded.picks[0].items.map(row), items.map(row));
      fake.answer.pickMany = () => [];
      assert.deepEqual(await host.pickMany(items), [], "none picked");
      fake.answer.pickMany = () => undefined;
      assert.equal(await host.pickMany(items), undefined, "Escape");
    });

    test("input passes its options, and validateInput answers each value typed", async () => {
      const { host, fake } = make();
      const problems: unknown[] = [];
      fake.answer.input = async (o) => {
        for (const value of ["", "ab", "abc"]) problems.push(await o.validateInput?.(value));
        return "abc";
      };
      const options = { title: "Name the account", prompt: "As the dashboard shows it", placeHolder: "work", value: "w", password: false, ignoreFocusOut: true };
      const value = await host.input({ ...options, validateInput: (v) => (v.length < 3 ? `${v.length} letters: three at least` : null) });
      assert.equal(value, "abc");
      assert.deepEqual(problems, ["0 letters: three at least", "2 letters: three at least", null]);
      const { validateInput, ...shown } = fake.recorded.inputs[0];
      assert.deepEqual(shown, options);
      assert.equal(typeof validateInput, "function");
      fake.answer.input = () => undefined;
      assert.equal(await host.input({ prompt: "Escape" }), undefined, "Escape");
      assert.deepEqual(fake.recorded.inputs[1], { prompt: "Escape" }, "no validateInput when the caller gave none");
    });

    test("choose on the remote returns the remote's paths", async () => {
      const { host, fake } = make();
      fake.answer.choose = (o) => (o.onRemote ? ["/srv/app", "/srv/lib"] : ["/home/me/a.png"]);
      const remote: ChooseOptions = { kind: "folder", many: true, title: "New Chat", openLabel: "Start Chat Here", defaultPath: "/srv", onRemote: true };
      assert.deepEqual(await host.choose(remote), ["/srv/app", "/srv/lib"]);
      assert.deepEqual(fake.recorded.choices[0], remote);
      const local: ChooseOptions = { kind: "file", localOnly: true, filters: { Pictures: ["png", "jpg"] } };
      assert.deepEqual(await host.choose(local), ["/home/me/a.png"]);
      assert.deepEqual(fake.recorded.choices[1], local);
      fake.answer.choose = () => undefined;
      assert.equal(await host.choose({ kind: "file" }), undefined, "Escape");
    });

    // The app's New Chat dialog: the form goes as it is, the page's answer comes back as it gave it (the core checks it)
    test("newChatDialog shows the form and returns the page's answer, undefined when its page went", async () => {
      const { host, fake, settle } = make();
      const form: NewChatForm = {
        title: "New Chat", plan: false, task: "", machines: [{ id: "", label: "This computer", note: "" }], machine: "", entry: "a",
        entries: [{ id: "a", agent: "claude-code", name: "Claude (work)", machine: "", isDefault: true,
                    account: { folders: [{ path: "/w/app", short: "~/app", talpy: "", background: true }], home: null, other: "choose", homeDir: "/home/me", otherTalpy: "",
                               otherBackground: true, places: [{ place: "terminal", hint: "a", task: "b" }], off: [], needsTask: "", limit: "", later: true },
                    options: { models: [{ value: "opus", label: "Opus" }], efforts: [], modes: [] }, starts: { model: "opus", effort: "", mode: "" }, starred: [] }],
        fixed: false, place: "talpy",
      };
      const answer: NewChatAnswer = { go: true, machine: "", entry: "a", task: "Fix it", folder: { kind: "listed", path: "/w/app" }, place: "terminal", when: "now", model: "opus", effort: "", mode: "" };
      fake.answer.newChat = () => answer;
      assert.deepEqual(await host.newChatDialog?.(form), answer);
      assert.deepEqual(fake.recorded.newChats, [form]);
      fake.answer.newChat = () => undefined;
      assert.equal(await host.newChatDialog?.(form), undefined, "gone");

      // a newer form while it's open (other agents found): the window's dialog has the last one, and each newer one
      const later = new Emitter<NewChatForm>();
      const forms = { last: { ...form, task: "first" }, onDidChange: later.event };
      let seen: NewChatForms | undefined;
      let answered = (_: NewChatAnswer | undefined) => {};
      fake.answer.newChat = (_f, l) => ((seen = l), new Promise((done) => (answered = done)));
      const asking = host.newChatDialog?.(form, forms);
      await settle();
      assert.equal(seen?.last.task, "first", "the last one as it opens");
      const heard: string[] = [];
      seen!.onDidChange((f) => heard.push(f.task));
      later.fire((forms.last = { ...form, task: "second" }));
      await settle();
      assert.deepEqual([heard, seen!.last.task], [["second"], "second"]);
      assert.equal(seen!.typed, undefined, "its caller doesn't want the task as it's typed");
      answered(answer);
      assert.deepEqual(await asking, answer);

      // the task as it's typed, and a model starred, told to its caller
      const said: unknown[] = [];
      const telling = host.newChatDialog?.(form, { ...forms, typed: (task) => void said.push(task), star: (star) => void said.push(star) });
      await settle();
      seen!.typed!("Fix it");
      seen!.star!({ model: "opus" });
      await settle();
      assert.deepEqual(said, ["Fix it", { model: "opus" }]);
      answered(undefined);
      assert.equal(await telling, undefined);
    });

    test("saveTo returns the path picked, undefined on Escape", async () => {
      const { host, fake } = make();
      fake.answer.saveTo = (o) => o.defaultPath.replace("Downloads", "Pictures");
      const shown: SaveOptions = { defaultPath: "/home/me/Downloads/plot.png", title: "Save the picture as", saveLabel: "Save", filters: { Pictures: ["png"] } };
      assert.equal(await host.saveTo(shown), "/home/me/Pictures/plot.png");
      assert.deepEqual(fake.recorded.saves[0], shown);
      fake.answer.saveTo = () => undefined;
      assert.equal(await host.saveTo({ defaultPath: "/home/me/a.png" }), undefined, "Escape");
    });

    test("progress runs the task and returns its result", async () => {
      const { host, fake, settle } = make();
      let ran = 0;
      const result = await host.progress({ where: "notification", title: "Switching accounts" }, async () => {
        ran++;
        await settle();
        return 42;
      });
      assert.equal(result, 42);
      await assert.rejects(host.progress({ where: "window", title: "Checking" }, async () => {
        ran++;
        throw new Error("no answer");
      }), { message: "no answer" });
      await settle();
      assert.equal(ran, 2);
      assert.deepEqual(fake.recorded.progress, [{ where: "notification", title: "Switching accounts" }, { where: "window", title: "Checking" }]);
    });

    test("settings get, inspect and update, read at once after update", async () => {
      const { host, fake } = make((f) => f.values.set("reopenIn", "talpyChat"));
      assert.equal(host.settings.get("reopenIn", "terminal"), "talpyChat");
      assert.equal(host.settings.get("chatPets", 5), 5, "set nowhere: the fallback");
      assert.equal(host.settings.inspect("reopenIn")?.global, "talpyChat");
      assert.equal(host.settings.inspect("chatPets")?.global, undefined);
      await host.settings.update("chatPets", 3, "workspace");
      assert.equal(host.settings.get("chatPets", 5), 3);
      assert.equal(host.settings.inspect("chatPets")?.global, 3, "(FakeHost keeps every scope's as the user's)");
      await host.settings.update("reopenIn", undefined);
      assert.equal(host.settings.get("reopenIn", "terminal"), "terminal", "reset: the fallback again");
      assert.equal(host.settings.inspect("reopenIn")?.global, undefined);
      assert.deepEqual(fake.recorded.updates, [
        { section: "talpyDen", key: "chatPets", value: 3, scope: "workspace" },
        { section: "talpyDen", key: "reopenIn", value: undefined, scope: undefined },
      ]);
    });

    test("settings onDidChange names the talpyDen keys changed", async () => {
      const { host, fake, settle } = make();
      const heard: unknown[][] = [];
      host.settings.onDidChange((keys) => heard.push([...keys, host.settings.get(keys[0], "unread")]));
      fake.set("showPet", false);
      await settle();
      await host.settings.update("chatPets", 4);
      await settle();
      assert.deepEqual(heard, [["showPet", false], ["chatPets", 4]], "once each, the new value read in the listener");
    });

    test("other, updateOther and watchOther", async () => {
      const { host, fake, settle } = make((f) => f.others.set("editor.fontFamily", "Fira Code"));
      assert.equal(host.settings.other("editor", "fontFamily", ""), "Fira Code");
      assert.equal(host.settings.other("dev.containers", "dockerPath", "docker"), "docker", "set nowhere: the fallback");
      const heard: string[][] = [];
      const fonts = host.settings.watchOther(["terminal.integrated.fontFamily", "editor.fontFamily"])((keys) =>
        heard.push([...keys, host.settings.other("terminal.integrated", "fontFamily", "unread")]));
      fake.setOther("terminal.integrated.fontFamily", "Iosevka");
      fake.setOther("workbench.colorTheme", "Dark"); // (not watched)
      await settle();
      assert.deepEqual(heard, [["terminal.integrated.fontFamily", "Iosevka"]]);
      const vars = [{ name: "CLAUDE_CONFIG_DIR", value: "/home/me/.claude-work" }];
      await host.settings.updateOther("claudeCode", "environmentVariables", vars);
      assert.deepEqual(host.settings.other("claudeCode", "environmentVariables", undefined), vars, "read at once");
      await host.settings.updateOther("claudeCode", "environmentVariables", undefined);
      assert.equal(host.settings.other("claudeCode", "environmentVariables", "none"), "none", "reset: the fallback again");
      assert.deepEqual(fake.recorded.updates, [
        { section: "claudeCode", key: "environmentVariables", value: vars, scope: "global" },
        { section: "claudeCode", key: "environmentVariables", value: undefined, scope: "global" },
      ]);
      fonts.dispose();
      fake.setOther("editor.fontFamily", "Mono");
      await settle();
      assert.equal(heard.length, 1, "disposed: told nothing more");
      assert.equal(host.settings.other("editor", "fontFamily", ""), "Mono", "still read");
    });

    test("focus: onDidChange before onDidChangeUse, for one change", async () => {
      const { host, fake, settle } = make((f) => f.setFocused(true));
      assert.deepEqual([host.focus.focused, host.focus.inUse], [true, true]);
      const heard: string[] = [];
      // (subscribed use first: the order is the host's, not the listeners')
      host.focus.onDidChangeUse((inUse) => heard.push(`use ${inUse}, read ${host.focus.inUse}`));
      host.focus.onDidChange((focused) => heard.push(`focus ${focused}, read ${host.focus.focused}`));
      fake.setFocused(false);
      await settle();
      assert.deepEqual(heard, ["focus false, read false", "use false, read false"]);
      fake.setActive(true); // in use, the focus as it was
      await settle();
      assert.deepEqual(heard.slice(2), ["use true, read true"]);
      assert.deepEqual([host.focus.focused, host.focus.inUse], [false, true]);
    });

    // (the app's: whether its dashboard's window has the focus, read as each change of the focus is told; VS Code's
    // window says nothing of it)
    test("focus: the app's view focused, read with the focus's change", async () => {
      const { host, fake, settle } = make((f) => f.setAppFocus("other"));
      assert.deepEqual([host.focus.focused, host.focus.viewFocused], [true, false]);
      const heard: string[] = [];
      host.focus.onDidChangeUse(() => heard.push(`use, view ${host.focus.viewFocused}`));
      fake.setAppFocus("view");
      await settle();
      assert.deepEqual(heard, ["use, view true"], "the focus moved from a chat's window to the dashboard's: told");
      assert.deepEqual([host.focus.focused, host.focus.viewFocused], [true, true]);
      fake.setAppFocus(undefined);
      await settle();
      assert.deepEqual([host.focus.focused, host.focus.viewFocused], [false, false]);
      const plain = make((f) => f.setFocused(true));
      assert.equal(plain.host.focus.viewFocused, undefined, "VS Code's window: none");
    });

    test("folders and their change event", async () => {
      const den: WindowFolder = { name: "den", path: "/home/me/den", remote: false, uri: "file:///home/me/den" };
      const app: WindowFolder = { name: "app", path: "/srv/app", remote: true, uri: "vscode-remote://ssh-remote%2Blab/srv/app" };
      const { host, fake, settle } = make((f) => { f.folders = [den]; });
      assert.deepEqual(host.workspaceFolders(), [den]);
      const heard: WindowFolder[][] = [];
      host.onDidChangeWorkspaceFolders(() => heard.push([...host.workspaceFolders()]));
      fake.setFolders([den, app]);
      await settle();
      assert.deepEqual(heard, [[den, app]], "told once, the new folders read in the listener");
    });

    test("state get and update", async () => {
      const { host, fake } = make((f) => f.kept.set("talpyDen.sideQuestions.open", true));
      assert.equal(host.state.get("talpyDen.sideQuestions.open", false), true);
      assert.equal(host.state.get("talpyDen.sideQuestions.pick", "sonnet"), "sonnet", "not kept: the fallback");
      const writing = host.state.update("talpyDen.sideQuestions.pick", "haiku");
      assert.equal(host.state.get("talpyDen.sideQuestions.pick", ""), "haiku", "read at once, as VS Code's Memento");
      await writing;
      assert.equal(fake.kept.get("talpyDen.sideQuestions.pick"), "haiku", "kept by the window");
      assert.deepEqual([...host.state.keys()].sort(), ["talpyDen.sideQuestions.open", "talpyDen.sideQuestions.pick"]);
      await host.state.update("talpyDen.sideQuestions.open", undefined);
      assert.equal(host.state.get("talpyDen.sideQuestions.open", false), false, "undefined: gone, the fallback again");
      assert.deepEqual([...host.state.keys()], ["talpyDen.sideQuestions.pick"]);
      assert.equal(fake.kept.has("talpyDen.sideQuestions.open"), false);
    });

    test("environment: remoteName, remoteAuthority, web, sessionId, variables, client", async () => {
      const variables = { HOME: "/home/me", CLAUDE_CONFIG_DIR: "/home/me/.claude-work", XDG_CACHE_HOME: "/home/me/.cache" };
      const { host, fake, settle } = make((f) => {
        f.environment = {
          ...f.environment, remoteName: "ssh-remote", remoteAuthority: "ssh-remote+lab", web: true, sessionId: "window-7", variables: { ...variables, VSCODE_PID: "4242" },
          client: "app",
        };
      });
      const env = host.environment;
      assert.deepEqual([env.remoteName, env.remoteAuthority, env.web, env.sessionId, env.client], ["ssh-remote", "ssh-remote+lab", true, "window-7", "app"]);
      assert.equal(make().host.environment.client, "vscode", "a window of VS Code's unless said");
      // (its PATH's absolute folders, the C library's default with none: never the working folder)
      assert.deepEqual(helperEnv(env.variables), { ...variables, PATH: "/usr/bin:/bin" }, "the environment the window's helpers run with");
      // as it is at each read: the window opened a container's folder
      fake.environment.remoteAuthority = "dev-container+abc";
      fake.setFolders([{ name: "shop", path: "/workspaces/shop", remote: true, uri: "vscode-remote://dev-container%2Babc/workspaces/shop" }]);
      await settle();
      assert.equal(host.environment.remoteAuthority, "dev-container+abc");
    });

    test("clipboard read and write", async () => {
      const { host, fake } = make();
      fake.clip = "from the window";
      assert.equal(await host.clipboard.read(), "from the window");
      await host.clipboard.write("the card");
      assert.equal(fake.clip, "the card");
    });

    test("openExternal, openFile, openInApp, revealFile, openSettings, showView, reloadWindow reach the host", async () => {
      const { host, fake } = make();
      assert.equal(await host.openExternal("https://claude.ai/settings/usage"), true);
      assert.equal(await host.openFile("/home/me/.cache/talpy-den/pictures/a.png"), true);
      fake.answer.openInApp = (file) => file.endsWith(".pdf");
      assert.deepEqual([await host.openInApp("/home/me/a.pdf"), await host.openInApp("/home/me/a.mkv")], [true, false], "whether an app opened it");
      await host.revealFile("/home/me/den/plan.md");
      await host.openSettings("talpyDen.oldChats");
      await host.showView();
      await host.reloadWindow();
      const r = fake.recorded;
      assert.deepEqual([r.external, r.files, r.inApp, r.revealed, r.settingsOpened, r.views, r.reloads], [
        ["https://claude.ai/settings/usage"], ["/home/me/.cache/talpy-den/pictures/a.png"], ["/home/me/a.pdf", "/home/me/a.mkv"], ["/home/me/den/plan.md"],
        ["talpyDen.oldChats"], 1, 1,
      ]);
    });

    test("statusMessage and log lines reach the host", async () => {
      const { host, fake, settle } = make();
      host.statusMessage("$(check) The card is copied", 4000);
      host.log.info("checked 3 chats");
      host.log.warn("a host didn't answer");
      host.log.error("the check failed");
      await settle();
      assert.deepEqual(fake.recorded.status, ["$(check) The card is copied"]);
      assert.deepEqual(fake.recorded.logs, ["info checked 3 chats", "warn a host didn't answer", "error the check failed"]);
    });

    test("quickPick: items, buttons, the active and selected items, accept and hide, as the caller's own", async () => {
      const { host, fake, settle } = make();
      type Item = PickItem & { id?: number };
      const options = { title: "Show SSH Hosts", placeHolder: "Key-based login", many: true, matchOnDescription: true, matchOnDetail: true, sortByLabel: false };
      const qp = host.quickPick<Item>(options);
      const heading: Item = { label: "SSH hosts", separator: true };
      const lab: Item = { label: "lab", icon: "server", description: "me@lab", id: 1 };
      const box: Item = { label: "box", alwaysShow: true, id: 2 };
      const reload: PickButton = { icon: "refresh", tooltip: "Reload" };
      qp.items = [heading, lab, box];
      qp.buttons = [reload];
      qp.selectedItems = [box];
      qp.activeItems = [lab];
      qp.busy = true;
      qp.keepScrollPosition = true;
      const typed: string[] = [];
      const ticked: (readonly Item[])[] = [];
      const pressed: PickButton[] = [];
      let accepted = 0;
      let hidden = 0;
      qp.onDidChangeValue((v) => typed.push(v));
      qp.onDidChangeSelection((items) => ticked.push(items));
      qp.onDidTriggerButton((b) => pressed.push(b));
      qp.onDidAccept(() => accepted++);
      qp.onDidHide(() => hidden++);
      qp.show();
      await settle();
      // what the window shows
      const shown = fake.recorded.quickPicks[0];
      assert.deepEqual(shown.options, options);
      assert.deepEqual(shown.items.map(row), [heading, lab, box].map(row));
      assert.deepEqual(shown.buttons, [{ icon: "refresh", tooltip: "Reload" }]);
      assert.deepEqual([shown.selectedItems.map((i) => i.label), shown.activeItems.map((i) => i.label)], [["box"], ["lab"]]);
      assert.deepEqual([shown.busy, shown.keepScrollPosition, shown.shown], [true, true, true]);
      // what the caller reads: its own
      assert.equal(qp.items[1], lab);
      assert.equal(qp.selectedItems[0], box);
      assert.equal(qp.activeItems[0], lab);
      assert.equal(qp.buttons[0], reload);
      assert.deepEqual([qp.busy, qp.keepScrollPosition], [true, true]);
      // typed, ticked, a button pressed, the cursor moved, accepted
      shown.type("la");
      shown.select([shown.items[1], shown.items[2]]);
      shown.press(shown.buttons[0]);
      shown.activeItems = [shown.items[2]];
      shown.accept();
      await settle();
      assert.deepEqual(typed, ["la"]);
      assert.equal(ticked.length, 1);
      assert.equal(ticked[0][0], lab, "the caller's own");
      assert.equal(ticked[0][1], box);
      assert.deepEqual([qp.selectedItems[0], qp.selectedItems[1]], [lab, box]);
      assert.equal(pressed[0], reload, "the caller's own");
      assert.equal(qp.activeItems[0], box, "where the cursor was when it was accepted");
      assert.equal(accepted, 1);
      // the buttons set again: the caller's button comes back
      qp.buttons = [];
      qp.buttons = [reload];
      await settle();
      shown.press(shown.buttons[0]);
      await settle();
      assert.equal(pressed[1], reload);
      // hidden (onDidHide once), then disposed
      qp.hide();
      await settle();
      assert.equal(shown.shown, false);
      assert.equal(hidden, 1);
      qp.dispose();
      await settle();
      assert.equal(shown.disposed, true);
      assert.equal(hidden, 1, "hidden already");
      // one to pick: Enter on an item selects it, then accepts (actions' findChat reads the selection as it's
      // accepted); Escape hides it
      const one = host.quickPick<Item>({ title: "Find a Chat" });
      one.items = [lab, box];
      const order: string[] = [];
      one.onDidChangeSelection((items) => order.push(`selected ${items.map((i) => i.label).join(" ")}`));
      one.onDidAccept(() => order.push(`accepted ${one.selectedItems[0]?.label}`));
      one.onDidHide(() => order.push("hidden"));
      one.show();
      await settle();
      const list = fake.recorded.quickPicks[1];
      list.accept(list.items[1]);
      await settle();
      assert.deepEqual(order, ["selected box", "accepted box"]);
      assert.equal(one.selectedItems[0], box);
      list.hide();
      await settle();
      one.dispose();
      await settle();
      assert.deepEqual(order.slice(2), ["hidden"], "once");
    });
  });
}
