// The app's update check (core/src/app/updateCheck.ts): off means never, not one request; on, GitHub's latest release
// read once a day at most, a newer version said once, with its release page. The request is a fake fetch of the test's
// (nothing here reaches the network), and the clock the test's own: mocked timers, and a now it moves along with them.

import assert from "node:assert/strict";
import { type TestContext, test } from "node:test";
import { isNewer, LATEST, latestOf, lookUp, MOST, OPEN_RELEASE, readAtMost, releasePage, UpdateCheck, UPDATE_CHECK_KEY, type Fetch } from "../src/app/updateCheck";
import { FakeHost } from "./fakeHost";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const START = Date.UTC(2026, 11, 5, 9, 0, 0);

// A fetch of the test's: each call noted, each answered by answer (a release's JSON, a status, or a request that waits
// for its signal)
interface Asked { url: string; init: RequestInit }
function fakeFetch(answer: () => Response | "hang"): { fetch: Fetch; asked: Asked[] } {
  const asked: Asked[] = [];
  const fetch: Fetch = (url, init) => {
    asked.push({ url, init });
    const a = answer();
    if (a !== "hang") return Promise.resolve(a);
    return new Promise((_, fail) => init.signal?.addEventListener("abort", () => fail(new Error("aborted"))));
  };
  return { fetch, asked };
}
const release = (tag: string, more: Record<string, unknown> = {}) =>
  new Response(JSON.stringify({ tag_name: tag, draft: false, prerelease: false, html_url: "https://example.com/elsewhere", ...more }), { status: 200 });

// (the promises a look chains, settled)
async function settle(): Promise<void> {
  for (let i = 0; i < 20; i++) await new Promise((done) => setImmediate(done));
}

// (the test's timers mocked once, for every check it makes)
const mocked = new WeakSet<TestContext>();
function checking(t: TestContext, o: { on?: boolean; installed?: boolean; answer?: () => Response | "hang"; current?: string } = {}) {
  if (!mocked.has(t)) t.mock.timers.enable({ apis: ["setTimeout"] });
  mocked.add(t);
  const host = new FakeHost({ client: "app" });
  if (o.on !== false) host.set("updateCheck", true);
  let now = START;
  let answer = o.answer ?? (() => release("v2.1.0"));
  const { fetch, asked } = fakeFetch(() => answer());
  const logs: string[] = [];
  const check = new UpdateCheck({
    settings: host.settings, state: host.state, host, fetch, installed: o.installed ?? true, current: o.current ?? "2.0.0",
    log: (level, m) => void logs.push(`${level} ${m}`), now: () => now,
  });
  t.after(() => check.dispose());
  // time passes: the mocked timers and the clock together
  const pass = async (ms: number) => {
    now += ms;
    t.mock.timers.tick(ms);
    await settle();
  };
  return { host, check, asked, logs, pass, answers: (a: () => Response | "hang") => { answer = a; }, kept: () => host.state.get<unknown>(UPDATE_CHECK_KEY, undefined) };
}

test("versions: newer by their numbers; a release is its tag vX.Y.Z, never a draft or a pre-release", () => {
  assert.equal(isNewer("2.0.1", "2.0.0"), true);
  assert.equal(isNewer("2.1.0", "2.0.9"), true);
  assert.equal(isNewer("10.0.0", "9.9.9"), true, "numbers, not text");
  assert.equal(isNewer("1.24.10", "1.24.9"), true);
  assert.equal(isNewer("2.0.0", "2.0.0"), false);
  assert.equal(isNewer("1.9.0", "2.0.0"), false);
  assert.equal(isNewer("2.0", "1.0.0"), false, "not a version");
  assert.equal(isNewer("3.0.0", "dev"), false, "a build of no version is never told of one");
  assert.equal(latestOf({ tag_name: "v2.1.0" }), "2.1.0");
  assert.equal(latestOf({ tag_name: "v2.1.0", draft: true }), null);
  assert.equal(latestOf({ tag_name: "v2.1.0", prerelease: true }), null);
  for (const tag of ["2.1.0", "v2.1", "v2.1.0-rc1", "v2.1.0\n", " v2.1.0", "v02x.1.0", 210]) assert.equal(latestOf({ tag_name: tag }), null, String(tag));
  for (const answer of [null, undefined, "v2.1.0", [], [{ tag_name: "v2.1.0" }], { message: "Not Found" }]) assert.equal(latestOf(answer), null);
  assert.equal(releasePage("2.1.0"), "https://github.com/wzaielamri/talpy-den/releases/tag/v2.1.0");
  assert.equal(LATEST, "https://api.github.com/repos/wzaielamri/talpy-den/releases/latest");
});

test("the request: one GET of the latest release, nothing about you, no redirect, no cookie, nothing kept", async () => {
  const { fetch, asked } = fakeFetch(() => release("v2.1.0"));
  assert.equal(await lookUp(fetch), "2.1.0");
  assert.equal(asked.length, 1);
  const { url, init } = asked[0];
  assert.equal(url, LATEST);
  assert.deepEqual([init.method, init.headers, init.redirect, init.credentials, init.referrerPolicy, init.body],
    ["GET", { accept: "application/vnd.github+json", "user-agent": "talpy-den" }, "error", "omit", "no-referrer", undefined]);
  assert.ok(init.signal instanceof AbortSignal, "cut short after a while");

  // an answer that isn't a 200, or isn't JSON: it fails
  await assert.rejects(lookUp(fakeFetch(() => new Response("{}", { status: 404 })).fetch), /GitHub answered 404/);
  await assert.rejects(lookUp(fakeFetch(() => new Response("<html>", { status: 200 })).fetch), SyntaxError);
  // GitHub names no release: none
  assert.equal(await lookUp(fakeFetch(() => new Response(JSON.stringify({ message: "Not Found" }), { status: 200 })).fetch), null);

  // cut short: its signal aborted
  const stop = new AbortController();
  const hanging = fakeFetch(() => "hang");
  const looking = lookUp(hanging.fetch, stop.signal);
  stop.abort();
  await assert.rejects(looking, /aborted/);
});

test("an answer is read up to 1 MiB, no more", async () => {
  assert.equal(MOST, 1024 * 1024);
  assert.equal(await readAtMost(new Response("x".repeat(MOST)), MOST), "x".repeat(MOST));
  let pulled = 0;
  const endless = new ReadableStream<Uint8Array>({
    pull(c) {
      pulled++;
      c.enqueue(new Uint8Array(64 * 1024));
    },
  });
  await assert.rejects(readAtMost(new Response(endless), MOST), /over 1048576 bytes/);
  assert.ok(pulled <= 18, `the rest isn't read (${pulled} chunks pulled)`);
  assert.equal(await readAtMost(new Response(null), MOST), "");
});

test("off means never: not one request, whatever the time", async (t) => {
  const off = checking(t, { on: false });
  await off.pass(MINUTE);
  await off.pass(3 * DAY);
  assert.deepEqual(off.asked, []);
  assert.equal(await off.check.look(), "off");
  assert.deepEqual(off.asked, []);
  assert.equal(off.kept(), undefined, "nothing kept");
  assert.deepEqual(off.host.recorded.messages, []);
});

test("a checkout never looks, even with the setting on", async (t) => {
  const checkout = checking(t, { installed: false });
  await checkout.pass(MINUTE);
  await checkout.pass(3 * DAY);
  assert.deepEqual(checkout.asked, []);
  assert.equal(await checkout.check.look(), "off");
});

test("on: a look a minute after the start, then once a day; a newer version said once, with its release page", async (t) => {
  const c = checking(t);
  await c.pass(MINUTE - 1);
  assert.equal(c.asked.length, 0, "not at once");
  await c.pass(1);
  assert.equal(c.asked.length, 1, "a minute after the start");
  assert.deepEqual(c.host.recorded.messages.map((m) => [m.level, m.text, m.options, m.actions]),
    [["info", "Talpy Den 2.1.0 is out (this is 2.0.0).", {}, [OPEN_RELEASE]]]);
  assert.deepEqual(c.kept(), { at: START + MINUTE, told: "2.1.0" });
  assert.ok(c.logs.includes("info Update check: Talpy Den 2.1.0 is out (this is 2.0.0)"), c.logs.join("\n"));

  // each hour it looks whether a day has passed: not yet, nothing asked
  for (let h = 1; h < 24; h++) await c.pass(HOUR);
  assert.equal(c.asked.length, 1, "once a day at most");
  await c.pass(HOUR);
  assert.equal(c.asked.length, 2, "a day after the last answer");
  assert.equal(c.host.recorded.messages.length, 1, "the same version isn't said again");
  assert.deepEqual(c.kept(), { at: START + MINUTE + DAY, told: "2.1.0" });

  // a newer one the next day: said
  c.answers(() => release("v2.2.0"));
  for (let h = 0; h < 24; h++) await c.pass(HOUR);
  assert.equal(c.asked.length, 3);
  assert.deepEqual(c.host.recorded.messages.map((m) => m.text), ["Talpy Den 2.1.0 is out (this is 2.0.0).", "Talpy Den 2.2.0 is out (this is 2.0.0)."]);
  assert.equal(c.kept() && (c.kept() as { told: string }).told, "2.2.0");
});

test("Open the Release Page opens the release's page, made from its version, not from the answer", async (t) => {
  const c = checking(t);
  c.host.answer.message = () => OPEN_RELEASE;
  await c.pass(MINUTE);
  await settle();
  assert.deepEqual(c.host.recorded.external, ["https://github.com/wzaielamri/talpy-den/releases/tag/v2.1.0"]);
  // dismissed: nothing opened
  const dismissed = checking(t);
  dismissed.host.answer.message = () => undefined;
  await dismissed.pass(MINUTE);
  assert.deepEqual(dismissed.host.recorded.external, []);
});

test("up to date, an older release, a draft or no release: nothing said", async (t) => {
  for (const [answer, looked, log] of [
    [() => release("v2.0.0"), "current", "info Update check: the latest release is 2.0.0, and this is 2.0.0: nothing newer"],
    [() => release("v1.24.2"), "current", "info Update check: the latest release is 1.24.2, and this is 2.0.0: nothing newer"],
    [() => release("v9.0.0", { draft: true }), "none", "info Update check: GitHub names no release of Talpy Den"],
    [() => release("v9.0.0", { prerelease: true }), "none", "info Update check: GitHub names no release of Talpy Den"],
  ] as const) {
    const c = checking(t, { answer });
    assert.equal(await c.check.look(), looked); // (now, not after its first minute: the timers aren't moved)
    assert.deepEqual(c.host.recorded.messages, []);
    assert.ok(c.logs.includes(log), c.logs.join("\n"));
    assert.deepEqual(c.kept(), { at: START }, "the answer's time kept: not asked again for a day");
    c.check.dispose();
  }
});

test("a look that fails is tried again an hour later, and keeps nothing", async (t) => {
  const c = checking(t, { answer: () => new Response("", { status: 503 }) });
  await c.pass(MINUTE);
  assert.equal(c.asked.length, 1);
  assert.equal(c.kept(), undefined);
  assert.ok(c.logs.includes("warn Update check: GitHub's latest release couldn't be read (GitHub answered 503); it tries again in an hour"), c.logs.join("\n"));
  await c.pass(HOUR - 1);
  assert.equal(c.asked.length, 1);
  c.answers(() => release("v2.1.0"));
  await c.pass(1);
  assert.equal(c.asked.length, 2, "an hour later");
  assert.equal(c.host.recorded.messages.length, 1);
});

test("turned off while it asks: the request is cut short, nothing kept or said; on again, a minute later", async (t) => {
  const c = checking(t, { answer: () => "hang" });
  await c.pass(MINUTE);
  assert.equal(c.asked.length, 1);
  const signal = c.asked[0].init.signal!;
  assert.equal(signal.aborted, false);
  c.host.set("updateCheck", false);
  await settle();
  assert.equal(signal.aborted, true, "cut short");
  assert.equal(c.kept(), undefined);
  assert.deepEqual(c.host.recorded.messages, []);
  assert.ok(!c.logs.some((l) => l.startsWith("warn")), "not a failure");
  await c.pass(2 * DAY);
  assert.equal(c.asked.length, 1, "off: nothing more");

  // on again: a look a minute later
  c.answers(() => release("v2.1.0"));
  c.host.set("updateCheck", true);
  await c.pass(MINUTE);
  assert.equal(c.asked.length, 2);
  assert.equal(c.host.recorded.messages.length, 1);
});

test("the time kept: a day from GitHub's last answer, and a clock set back past it looks again", async (t) => {
  const c = checking(t);
  await c.host.state.update(UPDATE_CHECK_KEY, { at: START - HOUR, told: "2.1.0" });
  assert.equal(await c.check.look(), "notDue");
  await c.host.state.update(UPDATE_CHECK_KEY, { at: START - DAY, told: "2.1.0" });
  assert.equal(await c.check.look(), "told", "the version said already");
  assert.equal(c.asked.length, 1);
  await c.host.state.update(UPDATE_CHECK_KEY, { at: START + 3 * DAY, told: "2.1.0" });
  assert.equal(await c.check.look(), "told", "the clock went back: it looks");
  assert.equal(c.asked.length, 2);
  // a state that isn't what it keeps: as none
  await c.host.state.update(UPDATE_CHECK_KEY, "garbage");
  assert.equal(await c.check.look(), "newer");
  assert.deepEqual(c.kept(), { at: START, told: "2.1.0" });
});

test("a settings file saved broken changes nothing till it's fixed, and nothing asks GitHub meanwhile", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const host = new FakeHost({ client: "app" });
  host.set("updateCheck", true);
  const settings = Object.assign(Object.create(host.settings) as typeof host.settings, { broken: null as string | null });
  const { fetch, asked } = fakeFetch(() => release("v2.1.0"));
  const check = new UpdateCheck({ settings, state: host.state, host, fetch, installed: true, current: "2.0.0", log: () => undefined, now: () => START });
  t.after(() => check.dispose());
  // broken: it reads as the defaults (off); the timer stays, and a look asks nothing
  settings.broken = "settings.json isn't JSON";
  host.set("updateCheck", undefined);
  t.mock.timers.tick(MINUTE);
  await settle();
  assert.deepEqual(asked, []);
  // fixed, still on: it looks
  settings.broken = null;
  host.set("updateCheck", true);
  t.mock.timers.tick(HOUR);
  await settle();
  assert.equal(asked.length, 1);
});
