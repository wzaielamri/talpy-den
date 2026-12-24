// The page's beat (webview/pets/beat.ts): one clock for what moves on a page,
// 30 beats a second in step with the screen, nothing while nobody sees it.
// Run in a vm context of its own with a made-up 60 Hz screen: time only goes
// on when the test says so, timers and frames come when they're due.

import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { createRequire } from "node:module";
import * as path from "node:path";
import { test } from "node:test";
import * as vm from "node:vm";

type Any = any; // (the module is reached at run time)

const repo = path.resolve(__dirname, "..", "..");
let bundled = "";

function bundle(): string {
  if (!bundled) {
    const { buildSync } = createRequire(__filename)("esbuild") as Any; // (not bundled into this test)
    bundled = buildSync({
      stdin: {
        contents: 'export * from "./webview/pets/beat";\nexport { blinkOpacity } from "./webview/components/BlinkDot";\n',
        resolveDir: repo,
        loader: "ts",
      },
      bundle: true,
      write: false,
      format: "cjs",
      platform: "browser",
      target: "es2022",
      jsx: "automatic",
      jsxImportSource: "preact",
      logLevel: "silent",
    }).outputFiles[0].text;
  }
  return bundled;
}

// A page on a screen of hz (60 unless said), its refreshes phase ms after the
// page's clock's whole frames. A frame asked for comes at the screen's next
// refresh; asked for after a while without frames, Chromium hands over the one
// of its last refresh at once (handsLast), as it did here. hidden: the page
// starts hidden. What a follower throws is reported (reported).
function page(handsLast = true, { hz = 60, hidden = false, phase = 0 } = {}) {
  const VSYNC = 1000 / hz;
  let now = 1000;
  let lastFrameAt = -Infinity; // (when the page last had a frame)
  let timers: { at: number; fn: () => void; id: number }[] = [];
  let frames: { fn: (t: number) => void; id: number; at: number }[] = [];
  let ids = 0;
  const seen = { frames: 0, wakes: 0 };
  const reported: unknown[] = [];
  const visibility = { state: hidden ? "hidden" : "visible", listeners: [] as (() => void)[] };
  const sandbox: Record<string, unknown> = {
    performance: { now: () => now },
    setTimeout: (fn: () => void, ms: number) => {
      const id = ++ids;
      timers.push({ at: now + Math.max(0, ms), fn, id });
      return id;
    },
    clearTimeout: (id: number) => void (timers = timers.filter((t) => t.id !== id)),
    requestAnimationFrame: (fn: (t: number) => void) => {
      const id = ++ids;
      const next = Math.floor((now - phase) / VSYNC + 1e-9) * VSYNC + VSYNC + phase;
      const idle = now - lastFrameAt > 1.5 * VSYNC;
      frames.push({ fn, id, at: handsLast && idle ? next - VSYNC : next });
      return id;
    },
    cancelAnimationFrame: (id: number) => void (frames = frames.filter((f) => f.id !== id)),
    document: {
      get visibilityState() {
        return visibility.state;
      },
      addEventListener: (_kind: string, fn: () => void) => visibility.listeners.push(fn),
    },
    matchMedia: () => ({ matches: false, addEventListener() {} }),
    reportError: (e: unknown) => void reported.push(e),
    module: { exports: {} },
  };
  vm.runInNewContext(bundle(), sandbox);
  const beat = (sandbox.module as { exports: Any }).exports;
  // Time goes on by ms: timers and frames come as they're due, in order
  const run = (ms: number): void => {
    const end = now + ms;
    for (;;) {
      const t = timers.reduce((a, b) => (b.at < a.at ? b : a), { at: Infinity } as { at: number; fn: () => void; id: number });
      const f = visibility.state === "hidden" ? { at: Infinity } as { at: number } : frames.reduce((a, b) => (b.at < a.at ? b : a), { at: Infinity } as { at: number; fn: (t: number) => void; id: number });
      const at = Math.min(t.at, f.at);
      if (at > end) break;
      now = Math.max(now, at);
      if (t.at <= f.at) {
        timers = timers.filter((x) => x !== t);
        seen.wakes++;
        t.fn();
      } else {
        const frame = f as { at: number; fn: (t: number) => void; id: number };
        frames = frames.filter((x) => x !== frame);
        lastFrameAt = now;
        seen.frames++;
        frame.fn(frame.at);
      }
    }
    now = end;
  };
  const hide = (hidden: boolean): void => {
    visibility.state = hidden ? "hidden" : "visible";
    for (const fn of visibility.listeners) fn();
  };
  return { beat, run, seen, hide, reported, pending: () => ({ timers: timers.length, frames: frames.length }), time: () => now };
}

// Something that moves on every count-th beat as long as it lives: the times it moved
function mover(beat: Any, count = 1, quick = () => false) {
  const at: number[] = [];
  let wish = 0;
  const step = (): void => {
    wish = beat.nextBeat((t: number) => {
      at.push(t);
      step();
    }, quick(), count);
  };
  step();
  return { at, stop: () => beat.cancelBeat(wish) };
}

// Something small that moves in the page's steps as long as it lives (a glyph, a dot, a spinner): the times it moved
function stepper(beat: Any, every?: number) {
  const at: number[] = [];
  let wish = 0;
  const step = (): void => {
    wish = beat.nextStep((t: number) => {
      at.push(t);
      step();
    }, every);
  };
  step();
  return { at, stop: () => beat.cancelBeat(wish) };
}

// The intervals under 200 ms of setInterval calls in source
function quickTimers(source: string): number[] {
  return [...source.matchAll(/setInterval\(([\s\S]{0,400}?),\s*(\d+)\s*\)/g)].map((m) => Number(m[2])).filter((ms) => ms < 200);
}

const gaps = (at: number[]) => at.slice(1).map((t, i) => Math.round(t - at[i]));

test("the beat comes every other frame of a 60 Hz screen, 30 a second, the same for all that moves", () => {
  for (const handsLast of [true, false]) {
    const p = page(handsLast);
    const pets = mover(p.beat);
    const stars = mover(p.beat);
    p.run(1000);
    const after = { frames: p.seen.frames, at: pets.at.length };
    p.run(1000);
    assert.ok(Math.abs(pets.at.length - after.at - 30) <= 1, `${pets.at.length - after.at} beats a second (handsLast ${handsLast})`);
    assert.deepEqual(new Set(gaps(pets.at.slice(-25))), new Set([33]), "beats not evenly apart");
    assert.deepEqual(stars.at, pets.at, "not one frame for both");
    // (at most a frame handed over before each beat, let go)
    assert.ok(p.seen.frames - after.frames <= 2 * (pets.at.length - after.at) + 1, `${p.seen.frames - after.frames} frames for ${pets.at.length - after.at} beats`);
    if (!handsLast) assert.equal(p.seen.frames - after.frames, pets.at.length - after.at, "frames for nothing");
    pets.stop();
    stars.stop();
  }
});

test("the small things move in steps, four a second, on beats of the pets'", () => {
  const p = page();
  const pets = mover(p.beat);
  const glyph = stepper(p.beat);
  p.run(2000);
  const last = glyph.at.slice(-6);
  for (const g of gaps(last)) assert.ok(Math.abs(g - 250) <= 17, `${g} ms apart (on the pets' beat nearest each step)`);
  for (const t of last) assert.ok(pets.at.includes(t), "the glyph drew a frame of its own");
  // alone it's woken once a picture, not at every beat
  pets.stop();
  const wakes = p.seen.wakes;
  const frames = p.seen.frames;
  const from = glyph.at.length;
  p.run(2000);
  const pictures = glyph.at.length - from;
  assert.ok(Math.abs(pictures - 8) <= 1, `${pictures} pictures in 2 s`);
  assert.ok(p.seen.wakes - wakes <= pictures + 1, `${p.seen.wakes - wakes} wake-ups for ${pictures} pictures`);
  assert.ok(p.seen.frames - frames <= pictures + 1, `${p.seen.frames - frames} frames for ${pictures} pictures`);
  assert.deepEqual(new Set(gaps(glyph.at.slice(-6))), new Set([250]));
  glyph.stop();
});

test("small things that began at different times move on the same frames: four a second for all of them", () => {
  // (each counted its pictures from the beat it began on: a glyph and a dot that began on different beats, as a
  // tool call's dot does while the glyph runs, drew a frame each, twenty a second where ten were meant)
  for (const handsLast of [true, false]) {
    const p = page(handsLast);
    const glyph = stepper(p.beat);
    p.run(137);
    const dot = stepper(p.beat);
    p.run(91);
    const spinner = stepper(p.beat);
    const bar = stepper(p.beat, 125); // (a busy bar: half steps)
    p.run(1000);
    const frames = p.seen.frames;
    const from = glyph.at.length;
    p.run(2000);
    const pictures = glyph.at.length - from;
    assert.ok(Math.abs(pictures - 8) <= 1, `${pictures} pictures in 2 s`);
    for (const t of glyph.at.slice(-6)) {
      assert.ok(dot.at.includes(t), `the dot drew a frame of its own (handsLast ${handsLast})`);
      assert.ok(spinner.at.includes(t), "the spinner drew a frame of its own");
      assert.ok(bar.at.includes(t), "the bar's steps aren't on the glyph's");
    }
    for (const g of gaps(bar.at.slice(-8))) assert.ok(Math.abs(g - 125) <= 17, `the bar: ${g} ms apart`);
    // (the bar's sixteen pictures, the rest on its frames; at most a frame handed over before each, let go)
    assert.ok(p.seen.frames - frames <= 2 * 16 + 1, `${p.seen.frames - frames} frames in 2 s`);
    for (const m of [glyph, dot, spinner, bar]) m.stop();
    assert.deepEqual(p.pending(), { timers: 0, frames: 0 });
  }
});

test("a step alone gets its frame at once, wherever the screen's refreshes fall on the page's clock", () => {
  // (woken just after its time, the screen's last refresh could be more than half a frame before it: no beat then,
  // and a frame for nothing before the next one)
  for (let phase = 0; phase < 16.6; phase += 1.3) {
    const p = page(true, { phase });
    const glyph = stepper(p.beat);
    p.run(500);
    const wakes = p.seen.wakes;
    const frames = p.seen.frames;
    const from = glyph.at.length;
    p.run(2000);
    const pictures = glyph.at.length - from;
    assert.ok(Math.abs(pictures - 8) <= 1, `phase ${phase}: ${pictures} pictures in 2 s`);
    assert.equal(p.seen.frames - frames, pictures, `phase ${phase}: ${p.seen.frames - frames} frames for ${pictures} pictures`);
    assert.ok(p.seen.wakes - wakes <= pictures + 1, `phase ${phase}: ${p.seen.wakes - wakes} wake-ups for ${pictures} pictures`);
    for (const g of gaps(glyph.at.slice(-6))) assert.ok(Math.abs(g - 250) <= 17, `phase ${phase}: ${g} ms apart`);
    glyph.stop();
  }
});

test("a change that can wait (the turn's clock) comes with the glyph's next picture, no frame of its own", () => {
  const p = page();
  const glyph = stepper(p.beat);
  p.run(1000);
  const came: number[] = [];
  for (let i = 0; i < 5; i++) {
    p.run(337); // (a second's tick, whenever its timer fires)
    p.beat.withNextBeat((t: number) => came.push(t));
  }
  p.run(200);
  assert.equal(came.length, 5);
  for (const t of came) assert.ok(glyph.at.includes(t), "a frame of its own");
  glyph.stop();
  // (nothing else moving: on a beat of its own, at once)
  p.run(500);
  p.beat.withNextBeat((t: number) => came.push(t));
  p.run(50);
  assert.equal(came.length, 6);
});

test("a follower that throws doesn't stop the others", () => {
  // (each takes its next beat from inside its own callback: one that threw
  // took the rest of its beat with it, and they all stood still)
  const p = page();
  let once = true;
  const bad = (): void => {
    p.beat.nextBeat(() => {
      if (once) {
        once = false;
        throw new Error("drawn wrong");
      }
      bad();
    });
  };
  bad();
  const good = mover(p.beat);
  const glyph = stepper(p.beat);
  p.run(1000);
  assert.equal(p.reported.length, 1, "the error isn't reported");
  assert.equal(String(p.reported[0]), "Error: drawn wrong");
  const n = good.at.length;
  const m = glyph.at.length;
  p.run(1000);
  assert.ok(good.at.length - n >= 29, `${good.at.length - n} beats a second after it threw`);
  assert.ok(glyph.at.length - m >= 3, `${glyph.at.length - m} glyph pictures a second after it threw`);
  good.stop();
  glyph.stop();
});

test("the beat keeps its pace on a 75 Hz and a 144 Hz screen: the frame nearest each beat", () => {
  // (with a fixed 8 ms of slack the beats came 26.7 and 27.8 ms apart there,
  // 37 and 36 a second, and the pets' films, counting 33.3 ms, played fast)
  for (const [hz, apart] of [[75, 40], [144, 35], [120, 33], [60, 33]] as const) {
    const p = page(true, { hz });
    const pets = mover(p.beat);
    p.run(2000);
    assert.deepEqual(new Set(gaps(pets.at.slice(-20))), new Set([apart]), `${hz} Hz`);
    assert.ok(Math.abs(p.beat.beatInterval() - 1000 / hz * Math.round(apart / (1000 / hz))) < 0.5, `${hz} Hz: ${p.beat.beatInterval()}`);
    pets.stop();
  }
});

test("frames the page misses on a 120 Hz screen don't pass for a slower screen's", () => {
  const p = page(true, { hz: 120 });
  let at = p.time();
  for (const n of [1, 1, 2, 2, 1, 2, 2, 2, 1, 2, 2, 1, 2]) p.beat.tick((at += (n * 1000) / 120));
  assert.ok(Math.abs(p.beat.screenFrame() - 1000 / 120) < 0.01, `${p.beat.screenFrame()} ms`);
});

test("a page hidden from the start gets no beat till it shows", () => {
  const p = page(true, { hidden: true });
  const pets = mover(p.beat);
  p.run(1000);
  assert.equal(pets.at.length, 0);
  assert.deepEqual(p.pending(), { timers: 0, frames: 0 });
  p.hide(false);
  p.run(1000);
  assert.ok(pets.at.length >= 29, `${pets.at.length} beats`);
  pets.stop();
});

test("a wish made while the page is hidden comes true once it shows", () => {
  const p = page();
  p.run(100);
  p.hide(true);
  const came: number[] = [];
  p.beat.nextBeat((t: number) => came.push(t));
  p.beat.nextBeat((t: number) => came.push(t), true);
  p.run(1000);
  assert.deepEqual(came, []);
  assert.deepEqual(p.pending(), { timers: 0, frames: 0 });
  p.hide(false);
  p.run(50);
  assert.equal(came.length, 2);
});

test("with nothing that moves, the beat asks for no timer and no frame", () => {
  const p = page();
  const pets = mover(p.beat);
  p.run(500);
  pets.stop();
  assert.deepEqual(p.pending(), { timers: 0, frames: 0 });
  const frames = p.seen.frames;
  p.run(1000);
  assert.equal(p.seen.frames, frames);
});

test("a hidden page, or one its host says nobody sees, gets no beat; seen again it goes on", () => {
  const p = page();
  const pets = mover(p.beat);
  p.run(500);
  for (const hide of [(on: boolean) => p.hide(on), (on: boolean) => p.beat.beatShown(!on)]) {
    hide(true);
    const n = pets.at.length;
    p.run(1000);
    assert.equal(pets.at.length, n, "it moved while hidden");
    assert.deepEqual(p.pending(), { timers: 0, frames: 0 });
    hide(false);
    p.run(1000);
    assert.ok(pets.at.length - n >= 29, "it didn't go on");
  }
  pets.stop();
});

test("a quick wish (a pet in your hand) comes true every frame; the rest keep their beat", () => {
  const p = page();
  let holding = true;
  const held = mover(p.beat, 1, () => holding);
  const other = mover(p.beat);
  p.run(1000);
  const n = held.at.length;
  p.run(1000);
  assert.ok(Math.abs(held.at.length - n - 60) <= 1, `${held.at.length - n} frames a second`);
  assert.deepEqual(new Set(gaps(other.at.slice(-20))), new Set([33]));
  holding = false; // (put down: from its next wish on, on the beat)
  p.run(100);
  const m = held.at.length;
  p.run(1000);
  assert.ok(Math.abs(held.at.length - m - 30) <= 1, `${held.at.length - m} beats a second`);
  held.stop();
  other.stop();
});

test("Talpy Chat's dot blinks as the CSS animation did: to a quarter and back in 1.2 s", () => {
  const { beat } = page();
  const blink = (beat as Any).blinkOpacity as (ms: number) => number;
  assert.equal(blink(0), 1);
  assert.equal(blink(600), 0.25);
  assert.equal(blink(1200), 1);
  assert.ok(Math.abs(blink(300) - 0.625) < 1e-9);
});

test("nothing on the pages animates forever on the compositor's clock but what shows a wait, smoothly", () => {
  // An animation that never ends draws the whole page at every frame of the
  // screen (14% of a core here for a fading dot): what keeps moving moves on
  // the beat, the small things in its steps. What shows a wait (a spinner, a
  // busy bar's bit), there only while something is busy, moves on the
  // compositor, so a busy page doesn't stop it, smoothly, at every frame
  // (a bar or spinner moving in steps looks slow, as if Talpy Den were slow;
  // it was 6% of a core in VS Code's steps), all through Spinner.tsx's useMoving.
  const css = ["webview/styles.css", "webview/pets/pets.css"].map((f) => readFileSync(path.join(repo, f), "utf8")).join("\n");
  const forever = [...css.matchAll(/animation[^;{}]*infinite[^;]*;/g)].map((m) => m[0]);
  assert.deepEqual(forever, []);
  // (every page's file, in every folder of webview/: Talpy Chat's view is in chat/, and what's added later is read too)
  const files: string[] = [];
  const walk = (dir: string) => {
    for (const f of readdirSync(path.join(repo, dir))) {
      if (statSync(path.join(repo, dir, f)).isDirectory()) walk(`${dir}/${f}`);
      else if (/\.tsx?$/.test(f)) files.push(`${dir}/${f}`);
    }
  };
  walk("webview");
  assert.ok(["webview/main.tsx", "webview/chat.tsx", "webview/chat/ChatView.tsx", "webview/chat/scope.ts", "webview/components/BlinkDot.tsx",
             "webview/pets/beat.ts", "webview/util/unseen.ts"].every((f) => files.includes(f)), `(the scan reads them: ${files.length} files)`);
  const spinner = "webview/components/Spinner.tsx";
  const turn = readFileSync(path.join(repo, spinner), "utf8");
  assert.match(turn, /easing: "linear"/, "smooth");
  assert.doesNotMatch(turn, /steps\(/, "not in steps");
  // (the busy bar, a pick list's or a task's toast's: through useMoving, not stepped from the page's clock)
  const dialogs = readFileSync(path.join(repo, "webview/components/DialogLayer.tsx"), "utf8");
  const bar = dialogs.slice(dialogs.indexOf("function BusyBar"), dialogs.indexOf("function Spin("));
  assert.ok(bar.length > 0 && /useMoving\(/.test(bar) && !/nextStep|style\.transform/.test(bar), bar);
  for (const f of files) {
    const source = readFileSync(path.join(repo, f), "utf8");
    if (f !== spinner) assert.ok(!/iterations:\s*Infinity/.test(source), `${f} animates forever`);
    assert.deepEqual(quickTimers(source), [], `${f} has a timer of its own for what moves`);
  }
  // (the check sees past a callback's own parentheses)
  assert.deepEqual(quickTimers("setInterval(() => draw(), 80); setInterval(draw, 40); setInterval(() => { a(); b(); }, 120)"), [80, 40, 120]);
  assert.deepEqual(quickTimers("setInterval(() => post({ type: \"projects\" }), 600000);"), []);
});
