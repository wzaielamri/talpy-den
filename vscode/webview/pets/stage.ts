// A stage where pets (pet.ts) live, ported from the widget's PetStrip.qml.
// Two kinds:
//
// hero: the big Talpy at the top of the view, on a little stage whose light
// follows the whole dashboard (warm when a chat needs you, blue while chats
// work, green when they wait for your next message, a starry night once
// everything is done), with a headline and the session counts beside it.
// Double-click its stage a little away from it and there's a cookie for it
// (pet.ts).
//
// an account's stage: one pet per chat of that account in the list, up to a
// few. A pet wears the chat's name on a tag in the chat's color (the chat's
// row gets a bar in the same color), stands in the row in the list's order,
// acts the chat out, opens it when clicked, and stays the same pet until the
// chat leaves the list; then it waves and digs away.
//
// Everything stops while a stage isn't shown: no beat, no timer, paused CSS
// animations. What moves moves on the page's beat (beat.ts): 30 times a
// second, every frame while you play with a pet. With Talpy still
// (talpyDen.talpyLevel) nothing moves at all: a stage draws once when what it
// shows changes (a chat's state, a pet that comes or goes, its size, the
// theme), then has no beat until the next change.

import { editorTab, isDark } from "../env";
import { hostLabel, petKeyOf, plural } from "../../../core/src/shared/model";
import type { TalpyTheme } from "../../vendor/talpy/talpy.mjs";
import type { AccountInput, HeroInput, PetStage, StageCallbacks, StageChat } from "./api";
import type { ChatRef, Counts, GameName, ScoredGame, TalpyLevel } from "../../../core/src/shared/types";
import { PALETTE, allPetColors, freeColor, setPetColors } from "./colors";
import { BOX, FLOOR } from "../../vendor/talpy/talpy.mjs";
import { BEAT_MS, beatInterval, cancelBeat, nextBeat, screenFrame } from "./beat";
import { Clock, Timer, Tween, ease, onReducedMotionChange, reducedMotion, type Animator } from "./motion";
import { Pet, SMALL } from "./pet";

export const allStages = new Set<Stage>();

export const world = {
  dark: isDark(),
  level: "playful" as TalpyLevel, // how lively Talpy is (setLevelAll)
  playful: true, // (playful: his tricks, props, jokes, cookies and games)
  still: false, // (still: no move and no frame; his look alone follows the chats)
  playWanted: false, // Play with Talpy (playAll): the hero starts a game once his stage shows
  playName: "" as "" | GameName, // (which one; "" any)
  shownOnce: false, // pets have been on screen: from now on the hero digs its way up too
  best: { run: 0, dig: 0 } as Record<ScoredGame, number>, // a scored game's best (metres), as the extension keeps it (setBestAll)
  // a scored game went further: keep it here, and have the extension keep it (the hero stage's callback)
  saveBest: (game: ScoredGame, meters: number): void => {
    world.best[game] = Math.max(world.best[game], Math.floor(meters));
    for (const s of allStages) if (s.hero) s.keepBest(game, meters);
  },
};

// A scored game's best, as the extension keeps it (when the page is ready,
// and when another view's game beat it)
export function setBestAll(game: ScoredGame, best: number): void {
  if (game in world.best) world.best[game] = Math.max(0, Math.floor(best) || 0);
}

// The theme changed (or may have): the pets' words and particles take its
// text color, also from one dark theme to another
export function setDarkAll(dark: boolean): void {
  world.dark = dark;
  for (const s of allStages) {
    s.root.classList.toggle("td-dark", dark);
    s.themeChanged();
  }
}

// Play with Talpy (the view's menu): the hero starts a game (by name, or
// either) now if his stage shows, else once it does
export function playAll(game?: GameName): void {
  const hero = [...allStages].find((s) => s.hero && s.live && s.pets.length);
  if (hero) hero.pets[0].wantsToPlay(game ?? "");
  else {
    world.playName = game ?? "";
    world.playWanted = true;
  }
}

// How lively Talpy is: playful, every pet's Talpy picks from all his moves; quiet, from its calm moves; still, none
// (each holds his mood's look, drawn once)
export function setLevelAll(level: TalpyLevel): void {
  if (world.level === level) return;
  world.level = level;
  world.playful = level === "playful";
  world.still = level === "still";
  for (const s of allStages) s.levelChanged();
}

// (less motion asked for, or Talpy still: the hero's light doesn't pulse, the stars don't twinkle)
const calm = (): boolean => reducedMotion() || world.still;

function pageVisible(): boolean {
  return document.visibilityState !== "hidden";
}

document.addEventListener("visibilitychange", () => {
  for (const s of allStages) s.applyLive();
});

// Less motion asked for (or no longer) while the view is open: the hero keeps
// still (or digs about again) and the stars stop twinkling (or start), at
// once, as the widget's bindings and GNOME follow the setting
onReducedMotionChange(() => {
  for (const s of allStages) s.motionChanged();
});

function el<K extends keyof HTMLElementTagNameMap>(tag: K, className: string, parent?: HTMLElement): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  e.className = className;
  parent?.append(e);
  return e;
}

// The starry night: where the stars twinkle (fractions of the stage)
const STAR_SPOTS = [[0.55, 0.14], [0.64, 0.36], [0.71, 0.1], [0.8, 0.3], [0.88, 0.12], [0.94, 0.4], [0.6, 0.56],
  [0.97, 0.66], [0.5, 0.42]];

// The hero's light: what the whole dashboard is up to
function lightOf(mood: string): string {
  return mood === "needs" ? "waiting"
    : mood === "working" || mood === "agents" ? "working"
    : mood === "idle" ? "idle"
    : mood === "error" ? "error"
    : "night";
}

export class Stage implements PetStage, Animator {
  readonly hero: boolean;
  readonly colorKey: string; // names this stage's colors in the shared registry
  readonly clock = new Clock();
  readonly root: HTMLDivElement;
  readonly petLayer: HTMLDivElement;
  private readonly bubbleEl: HTMLDivElement;
  private readonly floorEl: HTMLDivElement | null = null;
  private readonly moreEl: HTMLDivElement | null = null;
  private readonly lightEl: HTMLDivElement | null = null;
  private readonly starsEl: HTMLDivElement | null = null;
  private readonly stars: HTMLSpanElement[] = [];
  private readonly headlineEl: HTMLDivElement | null = null;
  private readonly countsEl: HTMLDivElement | null = null;
  private readonly textEl: HTMLDivElement | null = null;
  private readonly tickerEl: HTMLDivElement | null = null;
  private readonly cb: StageCallbacks;

  // Each Talpy is drawn in a 64-unit box on a canvas with room around it
  // (box*1.6 by box*1.5, the box 0.3 and 0.45 boxes in): its body is 38 units
  // wide and stands about 31 units out of its burrow, whose floor is 57 down
  readonly gu: number;
  readonly box: number;
  readonly canvasW: number;
  readonly canvasH: number;
  readonly floorY: number; // the floor, from the canvas top
  readonly bodyWidth: number;
  readonly bodyHeight: number;
  private readonly tagHeight: number;
  private readonly margin: number;
  width = 0;
  height = 0;
  tagWidth = 0;

  live = false;
  hovering = false;
  heroInput: HeroInput | null = null;
  pets: Pet[] = []; // in the order they came (later ones in front)
  private chats: StageChat[] = [];
  private maxPets = 0;
  private readonly colors = new Map<string, number>(); // a chat's key → its color, as long as it's listed, with a pet or without
  private readonly slots = new Map<string, number>(); // pet key → where it stands; a leaving pet keeps its spot

  private wantLive = true; // what the UI says (setLive)
  private onScreen = false; // what the IntersectionObserver says
  private hiddenSince = 0;
  private everLive = false;
  private destroyed = false;
  private frame = 0; // its wish for the next beat (nextBeat)
  private frameQuick = false; // (that wish: the next frame)
  pace = BEAT_MS; // how far apart its ticks come now: the beat's, or the screen's frame while you play with a pet
  private paceQuick = false; // (that's the screen's frame)
  private renderQueued = false;
  private rendering = false; // (hidden: what changes while it draws is in that drawing)
  private readonly tweens = new Set<Tween>();
  private glowSince = -1; // (the light pulses: since then, on its clock; -1 not)
  private nightSince = -1; // (the stars twinkle: since then, on its clock; -1 not)
  private hoverClientX = -1;
  private bubbleOwner: Pet | null = null;
  private bubbleSize = { w: 0, h: 0 };
  private bubbleLeft = 0; // (the hero's: right of its words, where the bubble may start)
  private bubbleAt = "";
  private readonly bubbleTimer: Timer;
  private readonly firstShownTimer: Timer;
  private readonly resizeObserver: ResizeObserver;
  private readonly intersectionObserver: IntersectionObserver;
  private drawn: Record<string, string> = {};

  constructor(container: HTMLElement, hero: boolean, colorKey: string, cb: StageCallbacks) {
    this.hero = hero;
    this.colorKey = colorKey;
    this.cb = cb;
    this.root = el("div", `td-stage ${hero ? "td-stage--hero" : "td-stage--account"}`);
    this.root.classList.toggle("td-dark", world.dark);
    this.root.classList.toggle("td-in-editor", editorTab);
    this.root.classList.add("td-paused");
    container.append(this.root);

    const gu = parseFloat(getComputedStyle(this.root).getPropertyValue("--td-gu"));
    this.gu = gu > 0 ? gu : 16;
    this.box = this.gu * (hero ? 5.6 : 3.8);
    this.canvasW = this.box * 1.6;
    this.canvasH = this.box * 1.5;
    this.floorY = this.box * 0.45 + (this.box * FLOOR) / BOX;
    this.bodyWidth = (this.box * 38) / 64;
    this.bodyHeight = (this.box * 31) / 64;
    this.tagHeight = this.gu * 1.05;
    this.margin = this.bodyWidth * 0.8;
    this.tagWidth = this.gu * 3.5;

    if (hero) {
      this.lightEl = el("div", "td-stage-light", this.root); // a soft card lit in the dashboard's mood
      this.starsEl = el("div", "td-stage-stars", this.root);
      this.starsEl.setAttribute("aria-hidden", "true");
      this.starsEl.hidden = true;
      STAR_SPOTS.forEach(([x, y], i) => {
        const star = el("span", "td-star", this.starsEl!);
        star.textContent = i % 3 === 0 ? "✦" : "·";
        star.style.left = `${x * 100}%`;
        star.style.top = `${y * 100}%`;
        star.style.fontSize = `${this.gu * (i % 3 === 0 ? 0.6 : 1)}px`;
        this.stars.push(star);
      });
      // The headline (what needs you, what works) and the session counts,
      // left of where it stands
      this.textEl = el("div", "td-hero-text", this.root);
      this.headlineEl = el("div", "td-hero-headline", this.textEl);
      this.headlineEl.addEventListener("click", () => this.openCalling());
      this.headlineEl.addEventListener("keydown", (e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          this.openCalling();
        }
      });
      this.countsEl = el("div", "td-hero-counts", this.textEl);
      // what the working chats do right now: the UI puts its ticker here
      this.tickerEl = el("div", "td-hero-ticker", this.textEl);
      // A cookie where you double-click (pet.ts says if that's too close to
      // it); the headline, the ticker and the pet keep their own clicks
      this.root.addEventListener("dblclick", (e) => {
        const target = e.target instanceof Element ? e.target : null;
        if (target?.closest(".td-hero-headline.td-clickable, .td-hero-ticker, .td-pet-grab, .td-cookie")) return;
        const p = this.local(e);
        this.pets[0]?.placeCookie(p.x, p.y);
      });
    } else {
      // An account's floor; the stage itself is barely there, just a place to stand
      this.floorEl = el("div", "td-stage-floor", this.root);
      this.moreEl = el("div", "td-stage-more", this.root);
      this.moreEl.hidden = true;
    }
    this.petLayer = el("div", "td-stage-pets", this.root);
    this.petLayer.setAttribute("aria-hidden", "true");
    this.bubbleEl = el("div", "td-bubble", this.root);
    this.bubbleEl.hidden = true;

    this.bubbleTimer = new Timer(this.clock, 4500, () => {
      this.bubbleOwner = null;
      this.bubbleEl.hidden = true;
    });
    // Shown and laid out: from now on a new hero digs its way up too
    this.firstShownTimer = new Timer(this.clock, 500, () => (world.shownOnce = true));

    this.root.addEventListener("pointerenter", (e) => this.hover(e.clientX));
    this.root.addEventListener("pointermove", (e) => this.hover(e.clientX));
    this.root.addEventListener("pointerleave", () => this.hover(-1));

    this.resizeObserver = new ResizeObserver((entries) => {
      const r = entries[entries.length - 1].contentRect;
      this.resized(r.width, r.height);
    });
    this.resizeObserver.observe(this.root);
    this.intersectionObserver = new IntersectionObserver((entries) => {
      this.onScreen = entries[entries.length - 1].isIntersecting;
      this.applyLive();
    });
    this.intersectionObserver.observe(this.root);
    allStages.add(this);
  }

  // ------------------------------------------------------------ PetStage

  motionChanged(): void {
    for (const p of this.pets) p.motionChanged();
    this.updateStars();
  }

  levelChanged(): void {
    for (const p of [...this.pets]) p.levelChanged();
    if (world.still) {
      // (no words: one said goes at once)
      this.bubbleTimer.stop();
      this.bubbleOwner = null;
      this.bubbleEl.hidden = true;
    }
    this.updateStars();
    this.invalidate();
  }

  update(input: HeroInput | AccountInput): void {
    if (this.destroyed) return;
    if (this.hero) {
      this.heroInput = input as HeroInput;
      this.updateHero();
    } else {
      const a = input as AccountInput;
      this.chats = a.chats ?? [];
      this.maxPets = Math.max(0, Math.floor(a.maxPets || 0));
    }
    this.sync();
  }

  // A scored game (the hero's: Talpy's Run, Deep Dig): the stage taller for
  // it, gu grid units (the view below moves down), and its headline, counts
  // and ticker faded out (pets.css), or back
  setRunning(on: boolean, gu: number): void {
    this.root.style.setProperty("--td-run-gu", String(gu));
    this.root.classList.toggle("td-running", on);
  }

  // A scored game: a new best, for the extension to keep
  keepBest(game: ScoredGame, meters: number): void {
    this.cb.saveBest?.(game, meters);
  }

  setLive(live: boolean): void {
    this.wantLive = live;
    this.applyLive();
  }

  tickerSlot(): HTMLElement | null {
    return this.tickerEl;
  }

  destroy(): void {
    if (this.destroyed) return;
    this.destroyed = true;
    allStages.delete(this);
    this.resizeObserver.disconnect();
    this.intersectionObserver.disconnect();
    cancelBeat(this.frame);
    this.frame = 0;
    this.clock.dispose();
    this.tweens.clear();
    for (const p of this.pets) p.destroy();
    this.pets = [];
    if (!this.hero) setPetColors(this.colorKey, {});
    this.root.remove();
  }

  // ------------------------------------------------------------ live or not

  // Live: the UI wants it, it's on screen and the page is visible
  applyLive(): void {
    const live = !this.destroyed && this.wantLive && this.onScreen && pageVisible() && this.width > 0;
    if (live === this.live) return;
    this.live = live;
    this.root.classList.toggle("td-paused", !live);
    let offFor = 0;
    if (live) {
      offFor = this.everLive ? performance.now() - this.hiddenSince : Infinity;
      this.everLive = true;
      this.clock.resume();
      if (!world.shownOnce) this.firstShownTimer.start();
    } else {
      this.hiddenSince = performance.now();
      this.clock.pause();
      cancelBeat(this.frame);
      this.frame = 0;
    }
    this.updateStars();
    for (const p of [...this.pets]) p.liveChanged(offFor);
    this.invalidate();
  }

  shownOnce(): boolean {
    return world.shownOnce;
  }

  // ------------------------------------------------------------ geometry

  // (the name tag goes under the burrow's mound)
  get chatGround(): number {
    return this.height - this.tagHeight - (this.box * 6) / 64 - SMALL;
  }

  get loneGround(): number {
    return this.height - this.gu * 0.55;
  }

  // Pets stand in a row from the left, spaced so their tags fit
  private spacingFor(n: number): number {
    return Math.max(0, Math.min(this.gu * 7.5, (this.width - 2 * this.margin) / Math.max(1, n)));
  }

  // Where a pet stands: the hero on the right of its stage (under the stars),
  // a chat's pet on its spot in the row
  slotX(key: string): number {
    if (key === "") return this.width * 0.76;
    return this.slots.get(key) ?? this.width / 2;
  }

  // A pointer event in stage coordinates
  local(e: { clientX: number; clientY: number }): { x: number; y: number } {
    const r = this.root.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  }

  // The mouse's x while it hovers the stage, else -1
  cursorX(): number {
    if (this.hoverClientX < 0) return -1;
    return this.hoverClientX - this.root.getBoundingClientRect().left;
  }

  private hover(clientX: number): void {
    this.hoverClientX = clientX;
    const hovering = clientX >= 0;
    if (hovering === this.hovering) return;
    this.hovering = hovering;
    for (const p of this.pets) if (p.lone) p.changed();
  }

  private resized(width: number, height: number): void {
    if (this.destroyed || (width === this.width && height === this.height)) return;
    this.width = width;
    this.height = height;
    if (this.floorEl) this.floorEl.style.transform = `translateY(${this.chatGround}px)`;
    if (this.textEl)
      this.textEl.style.width = `${Math.max(this.gu * 8, this.slotX("") - this.bodyWidth / 2 - this.gu - this.gu * 0.8)}px`;
    this.fitCounts();
    this.sync();
    this.applyLive();
    this.invalidate();
  }

  // ------------------------------------------------------------ pets

  petFor(key: string): Pet | null {
    return this.pets.find((p) => p.key === key) ?? null;
  }

  private sync(): void {
    if (this.destroyed || this.width <= 0) return; // laid out first
    if (this.hero) {
      if (!this.pets.length) this.pets.push(new Pet(this, "", null, -1, this.slotX("")));
      const hero = this.pets[0];
      hero.setHome(this.slotX(""));
      hero.checkMood();
      hero.changed();
      return;
    }
    const shown = this.chats.slice(0, this.maxPets);
    const byKey = new Map(shown.map((c) => [c.key, c]));
    // A chat Claude moved to the background under a new id (its row's
    // movedFrom) keeps its pet, in its color, where it stands: the pet of the
    // id it had takes the new one (unless that one is still listed)
    for (const c of shown) {
      const m = c.session.movedFrom;
      if (!m?.id || this.petFor(c.key)) continue;
      const from = petKeyOf({ profileDir: c.session.profileDir, chatId: m.id, sessionId: m.id, key: "" }, c.host);
      const pet = this.petFor(from);
      if (!pet || byKey.has(from)) continue;
      const spot = this.slots.get(from);
      if (spot !== undefined) this.slots.set(c.key, spot);
      this.slots.delete(from);
      pet.key = c.key;
    }
    this.giveColors();
    for (const p of [...this.pets]) p.setChat(byKey.get(p.key) ?? null);
    // While a pet digs away the others stay where they are and a new chat's
    // pet waits: none tunnels over it or digs up where it still stands
    // (removePet comes back here once it's gone)
    if (!this.pets.some((p) => p.leaving)) {
      // Spots: in the order of the chats in the list, left to right (the
      // colors tie pets to rows)
      const keys = [...shown].sort((a, b) => a.order - b.order).map((c) => c.key);
      const spacing = this.spacingFor(keys.length);
      this.tagWidth = Math.max(0, spacing - SMALL * 2);   // (its share of a narrow stage, cut with …: no tag covers the next)
      keys.forEach((k, i) => this.slots.set(k, this.margin + (i + 0.5) * spacing));
      for (const k of [...this.slots.keys()]) if (!byKey.has(k)) this.slots.delete(k);
      for (const c of shown) {
        if (this.petFor(c.key)) continue;
        // (more chats than colors: no two pets in the same one)
        const here = new Set(this.pets.map((p) => p.colorIndex));
        const own = this.colors.get(c.key)!;
        const color = here.has(own) ? freeColor(c.key, here) : own;
        this.colors.set(c.key, color);
        this.pets.push(new Pet(this, c.key, c, color, this.slotX(c.key)));
      }
      for (const p of this.pets) p.setHome(this.slotX(p.key));
    }
    this.publishColors();
    this.countPets();
    // More chats than pets: say how many
    const hidden = Math.max(0, this.chats.length - shown.length);
    if (this.moreEl && this.drawn.more !== `${hidden}/${this.maxPets}`) {
      this.drawn.more = `${hidden}/${this.maxPets}`;
      this.moreEl.hidden = hidden === 0;
      this.moreEl.textContent = `+${hidden}`;
      this.moreEl.title = `${plural(hidden, "%1 more chat", "%1 more chats")}\n` +
        `Up to ${this.maxPets} pets for each machine, the chats that need you or work first; the list shows them all.`;
    }
    this.invalidate();
  }

  // A leaving pet dug away
  removePet(pet: Pet): void {
    if (!pet.leaving) return;
    this.pets = this.pets.filter((p) => p !== pet);
    this.slots.delete(pet.key);
    if (this.bubbleOwner === pet) {
      this.bubbleOwner = null;
      this.bubbleEl.hidden = true;
    }
    pet.destroy();
    this.publishColors();
    this.countPets();
    // (the last one gone: the others move up, a new chat's pet comes)
    if (!this.pets.some((p) => p.leaving)) this.sync();
  }

  // (the UI keeps an account's stage open while a pet is on it)
  private countPets(): void {
    if (this.drawn.pets === String(this.pets.length)) return;
    this.drawn.pets = String(this.pets.length);
    this.cb.petsChanged?.(this.pets.length);
  }

  // Every chat of the list has a color and keeps it: one whose pet left the
  // stage for another's gets that pet back in it. Those that left the list
  // give theirs up; one moved to the background takes its own along
  private giveColors(): void {
    if (!this.maxPets) this.colors.clear();
    const listed = new Set(this.maxPets ? this.chats.map((c) => c.key) : []);
    for (const c of this.chats) {
      const id = c.session.movedFrom?.id;
      const from = id ? petKeyOf({ profileDir: c.session.profileDir, chatId: id, sessionId: id, key: "" }, c.host) : "";
      const had = listed.has(from) ? undefined : this.colors.get(from);
      if (had !== undefined && !this.colors.has(c.key)) this.colors.set(c.key, had);
    }
    for (const key of [...this.colors.keys()]) if (!listed.has(key)) this.colors.delete(key);
    for (const key of listed) {
      if (this.colors.has(key)) continue;
      this.colors.set(key, this.petFor(key)?.colorIndex ?? freeColor(key, new Set([...this.colors.values(), ...this.pets.map((p) => p.colorIndex)])));
    }
  }

  // The list shows a bar in each chat's color next to its row
  private publishColors(): void {
    if (this.hero) return;
    const colors = Object.fromEntries([...this.colors].map(([key, c]) => [key, PALETTE[c]]));
    setPetColors(this.colorKey, colors, this.pets.filter((p) => !p.leaving).map((p) => p.key));
  }

  open(chat: ChatRef): void {
    this.cb.open(chat);
  }

  // Events go to the chat's own pet; the hero takes the ones about everything
  // (and the ones for a chat that has no pet)
  petEvent(kind: string, text: string, key: string): void {
    let pet: Pet | null = null;
    if (this.hero) pet = !key || !Object.hasOwn(allPetColors(), key) ? (this.pets[0] ?? null) : null;
    else if (key) pet = this.petFor(key);
    pet?.event(kind, text);
  }

  // ------------------------------------------------------------ the hero's stage

  private updateHero(): void {
    const input = this.heroInput;
    if (!input) return;
    const mood = input.mood || "loading";
    this.root.dataset.light = lightOf(mood);
    // The light pulses while a chat needs you
    const glowing = mood === "needs";
    if (glowing !== this.root.classList.contains("td-glowing")) {
      this.root.classList.toggle("td-glowing", glowing);
      this.glowSince = glowing ? this.clock.now() : -1;
      this.renderLight();
      this.invalidate();
    }
    this.updateStars();

    const h = this.headlineEl!;
    if (h.textContent !== input.headline) h.textContent = input.headline;
    const calling = input.waiting;
    h.classList.toggle("td-calling", mood === "needs");
    h.classList.toggle("td-clickable", !!calling);
    // "1 chat needs you": click to go there (its tooltip: Open fix parser, then lab · Waiting · 3m)
    const where = [calling?.host && hostLabel(calling.host), input.waitingState].filter(Boolean).join(" · ");
    const title = calling ? `Open ${calling.name}${where ? `\n${where}` : ""}` : "";
    if (h.title !== title) h.title = title;
    if (calling) {
      h.setAttribute("role", "button");
      h.tabIndex = 0;
    } else {
      h.removeAttribute("role");
      h.removeAttribute("tabindex");
    }

    // No status yet (looking, or it failed): no counts
    const counts: Counts = input.counts;
    const shown = mood !== "loading" && mood !== "error";
    const key = shown ? JSON.stringify(counts) : "";
    if (this.drawn.counts !== key) {
      this.drawn.counts = key;
      this.renderCounts(shown ? counts : null);
    }
  }

  private renderCounts(counts: Counts | null): void {
    const box = this.countsEl!;
    box.replaceChildren();
    box.hidden = !counts;
    if (!counts) return;
    const items: [string, number, string][] = [
      ["waiting", counts.waiting, plural(counts.waiting, "%1 needs input", "%1 need input")],
      ["working", counts.working, `${counts.working} working`],
      ["idle", counts.idle, `${counts.idle} idle`],
      ["limit", counts.limit, `${counts.limit} at the usage limit`],
      ["done", counts.done, `${counts.done} done`],
    ];
    for (const [state, n, text] of items) {
      if (n <= 0) continue;
      const item = el("span", "td-count", box);
      el("span", `td-count-dot td-dot-${state}`, item);
      const words = el("span", "td-count-text", item);
      el("span", "td-count-n", words).textContent = String(n);
      el("span", "td-count-words", words).textContent = text.slice(String(n).length);
    }
    if (!box.childElementCount) el("span", "td-count-none", box).textContent = "No chats running";
    this.fitCounts();
  }

  // Beside big Talpy there's room for two lines of counts, then the ticker: where they'd take more (a narrow side bar,
  // chats in many states), each is its dot and its number, its words in its tooltip (and still read out)
  private fitCounts(): void {
    const box = this.countsEl;
    if (!box || this.width <= 0) return;
    box.classList.toggle("td-short", false);
    const items = [...box.children] as HTMLElement[];
    const short = items.length > 2 && new Set(items.map((e) => e.offsetTop)).size > 2;
    box.classList.toggle("td-short", short);
    for (const e of items) e.title = short ? e.textContent ?? "" : "";
  }

  private openCalling(): void {
    const c = this.heroInput?.waiting;
    if (c) this.cb.open(c);
  }

  // A starry night once everything is done; its stars twinkle (renderLight)
  private updateStars(): void {
    if (!this.starsEl) return;
    const night = this.heroInput?.mood === "done";
    this.starsEl.hidden = !night;
    const twinkle = night && !calm();
    if (twinkle && this.nightSince < 0) {
      this.nightSince = this.clock.now();
      this.renderLight();
      this.invalidate();
    } else if (!twinkle && this.nightSince >= 0) {
      this.nightSince = -1;
      for (const star of this.stars) star.style.opacity = "";
    }
  }

  // The light pulsing while a chat needs you (the opacity of a brighter light
  // over it: 0 to 1 and back in 1.8 s, easing in and out), and each star
  // twinkling, 0.15 to 0.9 and back in its own time (from 0.5 on the way up,
  // like the widget): on the beat with what else moves, not on the
  // compositor's clock, which would draw the page at every frame of the
  // screen. The stars take a step every other beat (15 a second: a twinkle
  // that slow looks the same, and a night with Talpy asleep draws half the
  // frames)
  private renderLight(): void {
    const now = this.clock.now();
    if (this.lightEl) {
      const glow = calm() ? 0 : (1 - Math.cos((2 * Math.PI * (now - this.glowSince)) / 1800)) / 2;
      const value = this.glowSince < 0 ? "" : glow.toFixed(3);
      if (this.drawn.glow !== value) {
        this.drawn.glow = value;
        this.lightEl.style.setProperty("--td-glow", value);
      }
    }
    if (this.nightSince < 0) return;
    const night = Math.floor((now - this.nightSince) / (2 * BEAT_MS)) * 2 * BEAT_MS;
    this.stars.forEach((star, i) => {
      const up = 900 + 260 * i,
        down = 1100 + 190 * i;
      const t = (night + up * 0.48) % (up + down);
      const value = (t < up ? 0.15 + 0.75 * ease.inOutSine(t / up) : 0.9 - 0.75 * ease.inOutSine((t - up) / down)).toFixed(3);
      if (star.style.opacity !== value) star.style.opacity = value;
    });
  }

  // ------------------------------------------------------------ shared by the pets

  // (their pictures are drawn again only when that color changed)
  themeChanged(): void {
    const theme = JSON.stringify(this.theme());
    if (this.drawn.theme === theme) return;
    this.drawn.theme = theme;
    for (const p of this.pets) p.themeChanged();
  }

  // The pets' particles and words in the theme's text color
  theme(): TalpyTheme {
    const m = /rgba?\(([^)]*)\)/.exec(getComputedStyle(this.root).color);
    const [r, g, b] = m ? m[1].split(",").map((v) => parseFloat(v)) : [128, 128, 128];
    return { fx: `rgba(${r}, ${g}, ${b}, 0.5)`, text: `rgb(${r}, ${g}, ${b})` };
  }

  // Speech bubble above whoever speaks, or beside it when there's no room above
  say(pet: Pet, text: string): void {
    if (this.destroyed || !text || world.still) return;
    this.bubbleOwner = pet;
    this.bubbleEl.textContent = text;
    this.bubbleEl.hidden = false;
    // (the hero's, off its headline and counts: as wide as the room right of them, its words on more lines there)
    this.bubbleLeft = this.wordsEnd();
    this.bubbleEl.style.maxWidth = this.bubbleLeft ? `${Math.max(this.gu * 5, this.width - this.bubbleLeft)}px` : "";
    this.bubbleSize = { w: this.bubbleEl.offsetWidth, h: this.bubbleEl.offsetHeight };
    this.bubbleAt = "";
    this.bubbleTimer.restart();
    this.invalidate();
  }

  // Where the hero's headline and counts end, at their right (0: none there, or gone while a game runs)
  private wordsEnd(): number {
    if (!this.textEl || this.root.classList.contains("td-running")) return 0;
    const ends = [this.headlineEl!, ...(this.countsEl!.hidden ? [] : [...this.countsEl!.children] as HTMLElement[])].map((e) => e.offsetLeft + e.offsetWidth);
    return this.textEl.offsetLeft + Math.max(...ends) + 2 * SMALL;
  }

  // That pet's words gone at once (a game's: as play begins, as a new go starts)
  hush(pet: Pet): void {
    if (this.bubbleOwner !== pet) return;
    this.bubbleTimer.stop();
    this.bubbleOwner = null;
    this.bubbleEl.hidden = true;
    this.invalidate();
  }

  // ------------------------------------------------------------ frames

  animate(t: Tween): void {
    this.tweens.add(t);
    this.invalidate();
  }

  unanimate(t: Tween): void {
    this.tweens.delete(t);
  }

  // Something changed: draw it on the next beat (or right away while hidden,
  // where nothing moves anyway; not again for a change made by that drawing
  // itself, such as a cookie's game ticking on the paused clock, or it would
  // draw again and again without ever letting the page do anything else)
  invalidate(): void {
    if (this.destroyed) return;
    if (this.live) {
      const quick = this.pets.some((p) => p.quick());
      if (this.frame && quick && !this.frameQuick) {
        cancelBeat(this.frame);
        this.frame = 0;
      }
      if (!this.frame) {
        this.frame = nextBeat(this.loop, quick);
        this.frameQuick = quick;
      }
    } else if (!this.renderQueued && !this.rendering) {
      this.renderQueued = true;
      queueMicrotask(() => {
        this.renderQueued = false;
        if (!this.live && !this.destroyed) this.render();
      });
    }
  }

  // One loop per live stage with pets (they're always up to something), on
  // the page's beat; every frame while you play with one of them (a pet in
  // your hand, a game, a cookie), its pets told how far apart the ticks come
  // then (their films count them). time: the frame's own, which everything in
  // its picture goes by. With Talpy still, one tick for each change and no loop
  private readonly loop = (time = performance.now()): void => {
    this.frame = 0;
    if (!this.live || this.destroyed) return;
    // (as measured: the beat is 40 ms on a 75 Hz screen, a frame 6.9 ms on a
    // 144 Hz one; the films go by it, not by the 33.3 ms they're told at first)
    const quick = this.pets.some((p) => p.quick());
    const pace = quick ? screenFrame() : beatInterval();
    if (quick !== this.paceQuick || Math.abs(pace - this.pace) > 0.03 * this.pace) {
      this.paceQuick = quick;
      this.pace = pace;
      for (const p of this.pets) p.paceChanged(pace);
    }
    this.clock.atFrame(time, () => {
      const now = this.clock.now();
      for (const t of [...this.tweens]) t.step(now);
      this.render();
    });
    if (!world.still && (this.tweens.size || this.pets.length || this.nightSince >= 0 || this.glowSince >= 0) && !this.frame) this.invalidate();
  };

  private render(): void {
    if (this.width <= 0) return;
    this.rendering = true;
    try {
      for (const p of this.pets) p.render();
      this.renderBubble();
      this.renderLight();
    } finally {
      this.rendering = false;
    }
  }

  private renderBubble(): void {
    const o = this.bubbleOwner;
    if (!o || this.bubbleEl.hidden) return;
    const { w, h } = this.bubbleSize;
    // (where he's drawn: up in your hand, or where a game has him, Deep Dig's high up its stage)
    const headTop = o.ground - o.drawnLift - this.bodyHeight;
    const roomAbove = headTop - h - SMALL >= 0;
    const rightSide = o.px + this.bodyWidth / 2 + w + SMALL <= this.width;
    // (beside its words the hero's starts right of them; where he walks over them, with him)
    const least = Math.max(0, Math.min(this.bubbleLeft, o.px - this.bodyWidth / 2));
    const x = roomAbove || this.bubbleLeft ? Math.max(least, Math.min(this.width - w, o.px - w / 2))
      : rightSide ? o.px + this.bodyWidth / 2 + SMALL
      : Math.max(0, o.px - this.bodyWidth / 2 - w - SMALL);
    const y = roomAbove || this.bubbleLeft ? Math.max(0, headTop - h - SMALL) : Math.max(0, Math.min(this.height - h, headTop));
    const at = `translate(${Math.round(x)}px, ${Math.round(y)}px)`;
    if (at !== this.bubbleAt) {
      this.bubbleAt = at;
      this.bubbleEl.style.transform = at;
    }
  }
}
