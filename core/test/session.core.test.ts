// A window's session, started in one call and driven through its calls (core/src/session.ts), on a FakeHost and
// fake ports in the test environment (support/modes.ts: a made-up home with three made-up chats, no real claude),
// with the repository's own Python backend. Each test runs in every mode: in-process, and connected (the session
// in a core across a connection, the window's commands through RemoteSession: support/modes.ts).
// (Demo mode is for looking only: a click in it does nothing, so the clicks here are on the made-up home's chats.)

import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as path from "node:path";
import { test } from "node:test";
import type { Backend } from "../src/agents/claudeCode/backend";
import { Dashboard } from "../src/dashboard";
import type { Notifier } from "../src/notify";
import { startSession, type Session, type SessionOptions } from "../src/session";
import { demoState } from "../src/shared/demo";
import { allGroups, countStates, duration } from "../src/shared/model";
import type { HostMessage, RecentChat } from "../src/shared/types";
import { helpers, helpersEnded, MODES, sessionWorld, sleep, testEnvironment, until, type SessionWorld } from "./support/modes";
import { repoPath } from "./support/repo";

const linuxOnly = { skip: process.platform !== "linux" && "chats are found through /proc" };
const OPTIONS: SessionOptions = { codeDir: repoPath("package", "contents", "code"), settingsQuery: "@ext:test.talpy-den" };

// A session started on a world's host and ports, as the window reaches it (world.serve), disposed once the test
// is done
function started(world: SessionWorld, sessions: Session[]): Session {
  const session = world.serve(startSession(world.host, world.ports, OPTIONS));
  sessions.push(session);
  return session;
}

// The made-up home's chats as the state a page was sent lists them (none yet: [])
function listed(posts: HostMessage[]): RecentChat[] {
  const states = posts.filter((m): m is Extract<HostMessage, { type: "state" }> => m.type === "state");
  return states.at(-1)?.state.status?.groups.flatMap((g) => g.recent ?? []) ?? [];
}

// The timers and watchers this process has: its timers and file watches that keep it running
// (process.getActiveResourcesInfo), and every inotify watch it has (fs.watch, also one that doesn't keep it
// running, as the session's don't), from /proc
function resources(): { timeouts: number; fsEvents: number; watches: number } {
  const active = process.getActiveResourcesInfo();
  let watches = 0;
  for (const fd of fs.readdirSync("/proc/self/fdinfo")) {
    try {
      watches += fs.readFileSync(`/proc/self/fdinfo/${fd}`, "utf8").split("\n").filter((l) => l.startsWith("inotify wd:")).length;
    } catch {
      // (closed meanwhile)
    }
  }
  return { timeouts: active.filter((r) => r === "Timeout").length, fsEvents: active.filter((r) => r.startsWith("FSEvent")).length, watches };
}

// The window that notifies names itself to talpy_den.py as the copy that looks after the chats that keep going
// (--keeper): by its session alone, so it's the same name in-process, connected, and connected again after the core
// restarted (another core, another pid) or after a fall back in-process: a usage cap's hold it set stays its own
// (talpy_den.py hold_over), and a cap it changes still releases it
test("the keeper's name is the window's own: in-process, connected, after a core restart and a fall back", async () => {
  const first = sessionWorld("in-process");
  const window = { fake: first.fake, fakes: first.fakes };
  const keepers: string[] = [];
  for (const world of [first, sessionWorld("connected", window), sessionWorld("connected", window), sessionWorld("in-process", window)]) {
    const calls: string[][] = [];
    const backend = { status: async (args: string[]) => (calls.push(args), { status: demoState(Date.now()).status! }) } as unknown as Backend;
    const dash = new Dashboard(world.host, world.ports.editor, backend, { handle() {}, isLeader: () => true } as unknown as Notifier);
    try {
      await dash.refresh();
      assert.equal(calls.length, 1);
      keepers.push(calls[0][calls[0].indexOf("--keeper") + 1]);
    } finally {
      dash.dispose();
      world.dispose();
    }
  }
  const name = `vscode:${first.fake.environment.sessionId}`;
  assert.match(name, /^vscode:window-\d+$/);
  assert.deepEqual(keepers, [name, name, name, name]);
});

for (const mode of MODES) {
  // (each test's sessions, disposed once it's done, the helpers they started ended, then its worlds: nothing of one
  // test is on its way in the next)
  const sessions: Session[] = [];
  const worlds: SessionWorld[] = [];
  const newWorld = () => {
    const made = sessionWorld(mode);
    worlds.push(made);
    return made;
  };
  const done = async () => {
    for (const s of sessions.splice(0)) s.dispose();
    await helpersEnded();
    for (const w of worlds.splice(0)) w.dispose();
  };

  test(`${mode}: dispose stops its timers and watchers`, linuxOnly, async () => {
    const before = resources();
    const world = newWorld();
    const session = started(world, sessions);
    try {
      // (its checks begin once Python works: then the chats' folders are watched)
      assert.ok(await until(() => resources().watches > before.watches), "its watchers watch");
      await world.settle();
      assert.ok(resources().timeouts > before.timeouts, "its timers run");
    } finally {
      session.dispose();
    }
    await world.settle(); // (what it asked before it was disposed has answered)
    world.dispose(); // (connected: its connection too)
    const left = () => {
      const now = resources();
      return now.timeouts <= before.timeouts && now.fsEvents <= before.fsEvents && now.watches <= before.watches;
    };
    assert.ok(await until(left, 10000), `left over: ${JSON.stringify({ before, after: resources() })}`);
  });

  // (a part that throws as the session is built: what was made before it is undone, in reverse, and the throw
  // goes on to the caller)
  test(`${mode}: a session that fails as it starts leaves no timer or watcher behind`, linuxOnly, async () => {
    const before = resources();
    const world = newWorld();
    // (the last thing it does as it starts: show the window's status)
    Object.defineProperty(world.ports.window, "show", { value: () => {
      throw new Error("no status bar here");
    } });
    assert.throws(() => startSession(world.host, world.ports, OPTIONS), /no status bar here/);
    await world.settle();
    world.dispose();
    const left = () => {
      const now = resources();
      return now.timeouts <= before.timeouts && now.fsEvents <= before.fsEvents && now.watches <= before.watches;
    };
    assert.ok(await until(left, 10000), `left over: ${JSON.stringify({ before, after: resources() })}`);
  });

  test(`${mode}: a click on a chat the state lists opens its pane and posts its first state`, linuxOnly, async () => {
    const world = newWorld();
    const page = world.fakes.pages.open({ ready: true });
    started(world, sessions);
    try {
      assert.ok(await until(() => listed(page.posts).length === 3), "the made-up chats are listed");
      const chat = listed(page.posts).find((c) => c.name === "Bench short chat")!;
      page.say({ type: "open", chat: { key: chat.key } }); // (clickOpensPane: on, as by default)
      assert.ok(await until(() => world.fakes.chats.opened.length > 0), "its pane");
      assert.equal(world.fakes.chats.opened.length, 1);
      const surface = world.fakes.chats.opened[0];
      assert.equal(surface.key, `|${chat.sessionId}`);
      assert.equal(surface.title, "Bench short chat");
      assert.equal(surface.posts.length, 0, "nothing before its page is ready");
      surface.say({ type: "ready" });
      assert.ok(await until(() => surface.of("conversation").length > 0), "its conversation");
      const first = surface.posts[0];
      assert.equal(first.type, "chat");
      if (first.type === "chat") assert.deepEqual([first.chat.chatId, first.chat.name, first.chat.host], [chat.sessionId, "Bench short chat", ""]);
      const { answer } = surface.of("conversation")[0];
      assert.ok(answer.ok && answer.items?.some((i) => i.kind === "you"), "read from the made-up transcript");
      assert.deepEqual(world.fakes.terminals.runs, [], "no terminal: its pane");
    } finally {
      await done();
    }
  });

  // A chat's tab waits for news of its chat (pane.py --conversation … --wait 50: up to 50 s); the window's session
  // closing ends that wait at once, so a core that stays (the service) keeps no helper of a window that's gone
  test(`${mode}: dispose ends a chat's wait for news`, linuxOnly, async () => {
    const world = newWorld();
    const page = world.fakes.pages.open({ ready: true });
    const session = started(world, sessions);
    const waits = () => helpers(true).filter((pid) => !helpers().includes(pid));
    try {
      assert.ok(await until(() => listed(page.posts).length === 3), "the made-up chats are listed");
      page.say({ type: "open", chat: { key: listed(page.posts).find((c) => c.name === "Bench short chat")!.key } });
      assert.ok(await until(() => world.fakes.chats.opened.length > 0), "its pane");
      world.fakes.chats.opened[0].say({ type: "ready" });
      assert.ok(await until(() => waits().length > 0), "its tab waits for news");
      await sleep(1000); // (its first look may answer at once: then it waits again)
      assert.ok(waits().length > 0, "and goes on waiting");
      session.dispose();
      assert.ok(await until(() => waits().length === 0, 3000), "the wait ended with its session");
    } finally {
      await done();
    }
  });

  test(`${mode}: chatKey goes to the pane in front`, linuxOnly, async () => {
    const world = newWorld();
    const page = world.fakes.pages.open({ ready: true });
    const session = started(world, sessions);
    try {
      assert.ok(await until(() => listed(page.posts).length === 3), "the made-up chats are listed");
      for (const name of ["Bench short chat", "Bench long chat"]) page.say({ type: "open", chat: { key: listed(page.posts).find((c) => c.name === name)!.key } });
      assert.ok(await until(() => world.fakes.chats.opened.length === 2), "their panes");
      const [short, long] = world.fakes.chats.opened;
      short.say({ type: "ready" });
      long.say({ type: "ready" });
      long.active = true; // (in front, with the focus)
      await session.run({ call: "chatKey", key: "find" });
      assert.deepEqual([short.of("key"), long.of("key")], [[], [{ type: "key", key: "find" }]]);
      long.active = false;
      await session.run({ call: "chatKey", key: "find" });
      assert.equal(long.of("key").length + short.of("key").length, 1, "no pane in front: none");
    } finally {
      await done();
    }
  });

  test(`${mode}: nextChat with nothing waiting shows the view`, linuxOnly, async () => {
    const world = newWorld();
    const session = started(world, sessions);
    try {
      await world.settle(); // (the first check: none of the made-up chats runs)
      await session.run({ call: "nextChat" });
      assert.equal(world.fake.recorded.views, 1);
      assert.deepEqual([world.fakes.terminals.runs, world.fakes.chats.opened], [[], []]);
    } finally {
      await done();
    }
  });

  test(`${mode}: toggleDemo says so in an info message, and the window view shows the demo's waiting count and badge`, linuxOnly, async () => {
    const world = newWorld();
    const session = started(world, sessions);
    const messages = () => world.fake.recorded.messages.map((m) => [m.level, m.text]);
    try {
      await world.settle();
      await session.run({ call: "toggleDemo" });
      assert.deepEqual(messages(), [["info", "Talpy Den shows made-up demo chats now."]]);
      const demo = demoState(Date.now());
      const waiting = countStates(allGroups(demo.status, demo.hosts)).waiting;
      assert.ok(waiting > 0);
      const shown = world.fakes.window.shown.at(-1)!;
      assert.deepEqual([shown.status.demo, shown.status.overall, shown.status.count, shown.badge.waiting], [true, "waiting", waiting, waiting]);
      assert.equal(shown.context["talpyDen.needsYou"], true);
      await session.run({ call: "toggleDemo" });
      assert.deepEqual(messages().at(-1), ["info", "Talpy Den shows your chats again."]);
      assert.deepEqual([world.fakes.window.shown.at(-1)!.status.demo, world.fakes.window.shown.at(-1)!.badge.waiting], [false, 0]);
    } finally {
      await done();
    }
  });

  test(`${mode}: answerOldest with nothing waiting says why in an info message`, linuxOnly, async () => {
    const world = newWorld();
    const session = started(world, sessions);
    try {
      await session.run({ call: "answerOldest", decision: "allow" });
      assert.deepEqual(world.fake.recorded.messages.map((m) => [m.level, m.text]), [["info", "Talpy Den: No chat waits for a permission"]]);
      assert.deepEqual(world.fake.recorded.status, [], "no status bar message");
    } finally {
      await done();
    }
  });

  // Two windows of one process: the one focused last leads, and only it asks week.py --monday-recap (its
  // first ask a minute after it starts: the timers mocked, the helpers real). The python both run with notes
  // what each window asked, and answers the Monday recap itself (due, made-up numbers)
  test(`${mode}: the Monday recap is asked only by the leader`, linuxOnly, async (t) => {
    const env = testEnvironment();
    const python = path.join(env.root, "python3-asked");
    const recap = { ok: true, due: true, workedMs: 7_200_000, chats: 3, youMs: 1_800_000, prompts: 12, project: "bench-app", workedBefore: 3_600_000 };
    fs.writeFileSync(python, [
      "#!/bin/sh",
      `printf '%s\\n' "$*" >> "$TALPY_ASKED"`,
      `case "$2 $3" in */week.py\\ --monday-recap) echo '${JSON.stringify(recap)}'; exit ;; esac`,
      'exec python3 "$@"',
    ].join("\n") + "\n", { mode: 0o755 });
    const [a, b] = [newWorld(), newWorld()];
    const asked = (w: SessionWorld) => path.join(env.root, `${w.fake.environment.sessionId}.asked`);
    for (const w of [a, b]) {
      w.fake.values.set("pythonPath", python);
      w.fake.environment.variables.TALPY_ASKED = asked(w);
      w.fake.answer.message = (_text, actions) => actions.find((x) => x === "Open the Recap");
    }
    const page = a.fakes.pages.open({ ready: true });
    t.mock.timers.enable({ apis: ["setTimeout", "setInterval"] });
    started(a, sessions);
    started(b, sessions);
    try {
      b.fake.setFocused(true);
      a.fake.setFocused(true); // (focused last: a leads)
      await a.settle();
      // (the first checks, then a minute on: each in its own step, so no helper's timeout comes due meanwhile)
      t.mock.timers.tick(59_999);
      await a.settle();
      t.mock.timers.tick(1);
      await a.settle();
      const recapAsked = (w: SessionWorld) => fs.readFileSync(asked(w), "utf8").split("\n").filter((l) => l.includes("week.py --monday-recap"));
      assert.equal(recapAsked(a).length, 1, "the leader asked");
      assert.deepEqual(recapAsked(b), [], "the other window didn't");
      const said = `Your week with Claude: Claude worked ${duration(recap.workedMs)} over 3 chats; you, ${duration(recap.youMs)} and 12 prompts. `
        + "Most of it in bench-app. 100% more than the week before.";
      assert.deepEqual(a.fake.recorded.messages.map((m) => [m.level, m.text, m.actions]), [["info", said, ["Open the Recap"]]]);
      assert.deepEqual(b.fake.recorded.messages, []);
      // Open the Recap: the view on its Recap tab
      assert.deepEqual(page.of("showTab").at(-1), { type: "showTab", tab: "week" });
      assert.deepEqual([a.fake.recorded.views, b.fake.recorded.views], [1, 0]);
    } finally {
      await done();
    }
  });

  // The lead is a window's, counted while its session lives: once one is disposed, another of the process
  // takes it at its next check (which asks whether it leads: the one that notifies looks after the chats that
  // keep going)
  test(`${mode}: after a session's dispose another session leads`, linuxOnly, async () => {
    const [a, b] = [newWorld(), newWorld()];
    const one = started(a, sessions);
    const two = started(b, sessions);
    // (none: free, as a leading window's dispose leaves it till the next window claims it)
    const lead = (): string | undefined => {
      const file = path.join(testEnvironment().cache, "vscode-notify.json");
      return fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, "utf8")).session : undefined;
    };
    try {
      b.fake.setFocused(true);
      a.fake.setFocused(true); // (focused last: a leads)
      await a.settle();
      await two.run({ call: "refresh" });
      await b.settle();
      assert.equal(lead(), a.fake.environment.sessionId, "a leads, b doesn't take it");
      one.dispose();
      await two.run({ call: "refresh" });
      assert.ok(await until(() => lead() === b.fake.environment.sessionId, 15000), "b leads");
    } finally {
      await done();
    }
  });
}
