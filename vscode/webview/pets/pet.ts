// One Talpy on a stage (stage.ts). Ported from the widget's Pet.qml; the
// creature itself (looks, moods, what it does) is the widget's talpy.mjs
// (vendor/talpy), drawn on a canvas. This is where it lives on the stage and
// what it does with you.
//
// The hero (key "") mirrors all your sessions and has a life of its own: it
// digs over to wherever your mouse is, has hobbies, naps and reacts to you.
// Click to pet it (many quick clicks tickle), double-click to make it dance,
// drag it out of its burrow (it hangs on to the rim for a moment, then pops
// out into your hand) and drop it. Double-click its stage a little away from
// it and there's a cookie (vendor/talpy/cookie.mjs), now and then of another
// flavour: it sees it, runs after it as you drag it about (let go and it
// falls: pick it up again), and eats it.
//
// A chat's pet stands for one chat in the list: it acts that chat out (works,
// calls you, rests while it's idle, sleeps once it's done, looks sad if it
// failed), wears its name and a calm version of its color, pops up out of the
// ground when the chat shows up and digs away when it leaves the list, and
// opens the chat when clicked (drag it for fun: it digs back to its spot).
//
// With Talpy still (talpyDen.talpyLevel) a pet doesn't move at all: it stands
// in its mood's look (a chat that needs you: up, eyes wide, its lamp lit),
// drawn once for each look, comes and goes without digging, says nothing and
// can't be picked up; a chat's pet still opens its chat when clicked.

import type { ChatRef, GameName as Games, Session } from "../../../core/src/shared/types";
import { hostLabel, shownState, stateText, type UsageWarning } from "../../../core/src/shared/model";
import { CookieGame, type CookieWords } from "../../vendor/talpy/cookie.mjs";
import { Films } from "../../vendor/talpy/films.mjs";
import { DECOR, SCORED, pickGame, type Game, type RunThing } from "../../vendor/talpy/games.mjs";
import { BOX, LILAC, Talpy, calmColors, drawCookie, drawHole, drawHoleSide, drawPuff, drawThing } from "../../vendor/talpy/talpy.mjs";
import type { StageChat } from "./api";
import { textOn } from "./colors";
import { BEAT_MS, FRAME_MS } from "./beat";
import { Spring, Timer, Tween, ease, reducedMotion } from "./motion";
import { world, type Stage } from "./stage";

// Kirigami's small and large spacing at gridUnit 16
export const SMALL = 4;
export const LARGE = 8;

// Events that happened while a stage was hidden are acted out when it shows
// again, if they're this recent
const MISSED_MS = 60000;

// The usage warnings the hero said, by window, each till that resets (a tab's switch makes a new hero)
const saidUsage = new Map<string, number>();

// How far apart a Talpy's pictures come on ticks pace ms apart: a whole number
// of ticks (a film counts its pictures in ticks: any other number plays its
// moves too fast or too slow), as near as that gets to a picture every frame of
// a 60 Hz screen for the big Talpy (every tick on the beat, every frame while
// you play with him) and 30 a second for a chat's pet
function picturesEvery(pace: number, lone: boolean): number {
  return pace * Math.max(1, Math.round((lone ? FRAME_MS : BEAT_MS) / pace));
}

// A scored game: px around a thing's picture (thingSprite), for its outline's edge
const SPRITE_PAD = 2;

// Deep Dig: is the earth (#rrggbb) dark, so things drawn on it want light outlines
function earthDark(soil: string): boolean {
  const n = parseInt(soil.slice(1), 16);
  return (0.299 * (n >> 16) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255)) / 255 < 0.3;
}

function holidayGreeting(): string {
  const d = new Date(),
    m = d.getMonth() + 1,
    day = d.getDate();
  if ((m === 12 && day === 31) || (m === 1 && day === 1)) return "Happy New Year!";
  if (m === 12 && day >= 24 && day <= 26) return "Merry Christmas!";
  if (m === 10 && day === 31) return "Boo! Happy Halloween!";
  if (m === 2 && day === 14) return "Happy Valentine's Day!";
  return "";
}

// What the UI opens for a chat (the extension finds its terminal or tab)
export function chatRef(c: StageChat): ChatRef {
  const s = c.session;
  return {
    host: c.host || undefined,
    key: s.key,
    sessionId: s.sessionId,
    chatId: s.chatId,
    profileDir: s.profileDir,
    name: s.name,
    entrypoint: s.entrypoint,
    pid: s.pid,
    cwd: s.cwd,
    kind: s.kind,
    jobId: s.jobId,
    openCommand: s.openCommand,
    stopCommand: s.stopCommand,
    vscodeTerminal: s.vscodeTerminal,
  };
}

// What the hero says about its cookie (flavour: the cookie's, see FLAVOURS in
// vendor/talpy/actions.mjs)
const SPOT: Record<string, string> = {
  double: "Double chocolate?!", sprinkles: "Sprinkles!!", ginger: "Ooh, ginger!", mint: "Mint?!", jam: "Is that jam?!",
  oat: "Oatmeal… raisin?", white: "White chocolate?!",
};
const YUM: Record<string, string> = {
  double: "So chocolatey! ♥", sprinkles: "Sprinkles! ♪", ginger: "Spicy!", mint: "So fresh!", jam: "Mmm, jam!",
  oat: "…raisins. Still yum!", white: "Fancy!",
};
function cookieWords(what: CookieWords, flavour: string): string {
  const any = (list: string[]) => list[Math.floor(Math.random() * list.length)];
  switch (what) {
    case "spot": return SPOT[flavour] ?? any(["A cookie?!", "Is that for me?", "Cookie!!"]);
    case "wake": return "Did someone say cookie?";
    case "gimme": return "Gimme!";
    case "cross": return "Hey! No fair!";
    case "aww": return "Aww, so close!";
    case "yum": return YUM[flavour] ?? any(["Yum!", "Mmm, cookie!", "Thank you!"]);
  }
  return "";
}

function div(className: string): HTMLDivElement {
  const el = document.createElement("div");
  el.className = className;
  return el;
}

// A key meant for a text field (a chat's reply box, the search): never the game's
function typing(e: Event): boolean {
  const t = e.target;
  return t instanceof HTMLInputElement || t instanceof HTMLTextAreaElement || (t instanceof HTMLElement && t.isContentEditable);
}

type GameName = "" | Games;

export class Pet {
  readonly stage: Stage;
  key: string; // the chat's key ("" for the hero; a chat Claude moved to the background takes its new one: Stage.sync)
  readonly lone: boolean;
  private color = ""; // its chat's ("" for the hero)
  chat: Session | null = null; // the chat's session, null once it left the list
  lastChat: StageChat | null = null; // the last one seen (opened when clicked)
  label = ""; // short name on its tag
  homeX: number;
  leaving = false;

  // Where it is: px = horizontal centre, lift = how high you hold it
  px: number;
  lift = 0;
  held = false;
  private tugging = false; // you pull at it in its burrow: it hangs on (talpy.tug), then pops out
  private pushing = false; // you push it down into its burrow (talpy.push): it sinks with your hand
  private pop = 1; // popping out into your hand: 0 in its burrow, 1 where you hold it
  private lastAt = { x: 0, y: 0 }; // where your hand is (pull, popOut)
  private arriving = false;
  private travelTo = -1; // where the next dig takes it (-1: it picks)
  private quickClicks = 0;
  private sleepyClicks = 0;
  private lastMood: string;
  private landing = false; // picked up, until it has landed and dug in: drawn live
  private stillDrawn = ""; // (Talpy still: the look its picture shows, renderStill)
  private stillOne: Talpy | null = null; // (and the Talpy posed for it: his own one is left as he was)
  private colors = LILAC;

  readonly talpy: Talpy;
  // Talpy on its view (a canvas), as a film (vendor/talpy/films.mjs): each
  // picture of a move drawn once on a sheet (a canvas off the page) and shown
  // again as the move goes round, what flies about drawn over it; the open
  // hole is drawn once on sheets of its own and copied into each picture
  private readonly film: Films;
  private readonly sheets: HTMLDivElement;
  private readonly view: HTMLCanvasElement;
  private readonly canvases: HTMLCanvasElement[] = [];
  private readonly holes: HTMLCanvasElement[] = [];
  // Where it's drawn: at px, but while you hold it it trails your hand on a
  // spring and swings with how fast you move it (and wobbles back after), the
  // widget's SpringAnimations; put down, it wobbles back upright on the
  // ground, settled before talpy.land() opens its burrow (700 ms or more)
  private readonly shown: Spring;
  private readonly tilt = new Spring(3, 0.16, 0.3);
  // The hole it was pulled out of: empty where it was while you hold it, under
  // the pet (the hole doesn't come along), filled in once the pet has landed
  private readonly leftHole: HTMLCanvasElement;
  private leftAt = 0; // its horizontal centre
  private leftOpen = 1; // 0 closed, 1 open
  private leftFlip = false; // (the burrow isn't quite the same on both sides)
  private leftDrawn = "";
  private readonly fill: Tween;
  private readonly tag: HTMLDivElement | null;
  // The hero's cookie game (vendor/talpy/cookie.mjs): ticked only while a
  // cookie is out or it eats one; the cookie on a canvas of its own, drawn
  // once and moved about (grab it: it follows), its shadow on the floor
  private readonly game: CookieGame | null = null;
  private readonly cookie: HTMLCanvasElement | null = null;
  private readonly puff: HTMLCanvasElement | null = null; // (the cookie vanishing: Playful Talpy turned off)
  private readonly cookieShadow: HTMLDivElement | null = null;
  private cookieOn = false;
  // A game with the hero (vendor/talpy/games.mjs): four quick clicks, or Play
  // with Talpy in the view's menu; ticked and its holes drawn only while it's on
  private play: Game | null = null;
  private readonly playHoles: HTMLCanvasElement[] = [];
  private playDrawn: string[] = [];
  private playListening: (() => void) | null = null; // (Esc and clicks outside, while it's on)
  // Talpy's Run: its keys and presses (only while it's on), its things' canvas and its words
  private gameListening: (() => void) | null = null;
  private gameCanvas: HTMLCanvasElement | null = null;
  private gameText: { box: HTMLDivElement; meters: HTMLDivElement; hint: HTMLDivElement; end: HTMLDivElement; again: HTMLDivElement } | null = null;
  private gameHintW = 0;
  private gameMoves = 0; // (the run moved: gameMoved; its canvas painted for gameDrawn)
  private gameDrawn = -1;
  private readonly thingSprites = new Map<string, HTMLCanvasElement>(); // (its things' pictures: thingSprite)
  private hadCookie = false; // you gave it one since the view opened (its hint stops)
  private readonly grab: HTMLDivElement;
  private readonly drawn: Record<string, string> = {};

  private readonly stride: Tween;
  private readonly faller: Tween;
  private readonly popper: Tween;
  // A scored game over: his height and lean eased back (no snap to the floor or upright in a frame)
  private readonly liftSettler: Tween;
  private readonly turnSettler: Tween;
  private settleLift = 0;
  private settleTurn = 0;
  private lastLift = 0;
  private lastTurn = 0;
  private readonly lookTimer: Timer;
  private readonly tickleTimer: Timer;
  private readonly contextTimer: Timer;
  private readonly usageTimer: Timer;
  private readonly homing: Timer;
  private readonly tagTimer: Timer; // a chat that joins the others: when its name shows
  private digging = false; // a dig under way (digTo)
  private digRun = 0;

  private pressedAt: { x: number; y: number } | null = null;
  private dragging = false;
  private lastClick = 0;
  private destroyed = false;
  missed: { kind: string; text: string; at: number } | null = null; // what happened while it wasn't seen

  constructor(stage: Stage, key: string, chat: StageChat | null, homeX: number) {
    this.stage = stage;
    this.key = key;
    this.lone = key === "";
    this.homeX = homeX;
    this.px = homeX;
    this.shown = new Spring(5, 0.32, 0.2, homeX);
    if (chat) this.takeChat(chat);

    const clock = stage.clock;
    this.talpy = new Talpy({
      theme: stage.theme(),
      travels: this.lone && !reducedMotion(), // (no digging about, then)
      playful: world.playful,
    });
    this.talpy.onTravel = (ms) => this.travel(ms);
    // (cut short while it tunnels: it pops up where it is)
    this.talpy.onTravelStop = () => this.stride.stop();
    this.talpy.tick(clock.now());
    this.lastMood = this.mood;
    this.talpy.setMood(this.lastMood);

    this.stride = new Tween(stage, (v) => (this.px = v));
    this.faller = new Tween(stage, (v) => (this.lift = v));
    this.popper = new Tween(stage, (v) => (this.pop = v));
    this.liftSettler = new Tween(stage, (v) => (this.settleLift = v));
    this.turnSettler = new Tween(stage, (v) => (this.settleTurn = v));
    this.fill = new Tween(stage, (v) => (this.leftOpen = v));
    // The hero turns towards the mouse while it hovers the stage
    this.lookTimer = new Timer(clock, 350, () => {
      const x = this.stage.cursorX();
      if (x >= 0 && Math.abs(x - this.px) > this.stage.bodyWidth * 0.4) this.talpy.facingLeft = x < this.px;
    }, true);
    this.tickleTimer = new Timer(clock, 1500, () => {
      this.quickClicks = 0;
      this.sleepyClicks = 0;
    });
    // A working session's context window is nearly full: point it out now and
    // then (a chat's pet for its own chat, the hero for chats without a pet)
    this.contextTimer = new Timer(clock, 40000, () => {
      if (this.held || this.talpy.busy) return;
      this.talpy.react("contextFull");
      this.say(this.contextFullText);
    }, true, true);
    // Close to a usage limit: mind-blown now and then; at the limit out of steam. Each limit is said once
    this.usageTimer = new Timer(clock, 25000, () => {
      if (this.held || this.talpy.busy) return;
      const next = this.usageToSay(), five = this.stage.heroInput?.maxFiveHour ?? 0;
      if (!next && five < 90) return;
      this.talpy.react(five >= 100 || next?.full ? "battery" : "mindblown");
      if (!next) return;
      saidUsage.set(next.key, next.until);
      this.say(next.text);
    }, true, true);

    this.tagTimer = new Timer(clock, 900, () => {
      if (this.tag) this.tag.style.visibility = "";
    });
    // A chat's pet ends up on its spot, whatever came while it dug: another
    // move cut the dig short, or the spot moved again while it tunnelled (it
    // digs on there, once what it's doing now is over; out of sight: once
    // it's seen again, liveChanged)
    this.homing = new Timer(clock, 600, () => {
      if (this.lone || this.digging || this.held || this.tugging || this.pushing || this.leaving || this.arriving
        || this.landing || !this.stage.live || Math.abs(this.px - this.homeX) < this.stage.bodyWidth * 0.3) return;
      const run = this.talpy.run as { auto: boolean } | null;
      if (run && !run.auto) this.homing.restart(); // it acts something out: after that
      else this.digTo(this.homeX, true);
    });

    // Drawing: Talpy on its sheets (with room around it for what it throws
    // and holds up), its name tag, and a grab area around its body
    // The hero: a picture every tick of its stage (the page's beat, 30 a
    // second; every frame while you play with him), live until a new pose
    // has settled, breathing at rest; a chat's pet: 30 pictures a second,
    // pictures in between poses, still at rest; both: a move too slow for a
    // picture every tick is drawn live (as in the widget, where such moves
    // stepped). paceChanged: the ticks come quicker or slower.
    this.film = new Films(
      this.talpy,
      this.lone
        ? { frameMs: picturesEvery(stage.pace, this.lone), maxFrames: 32, sheets: 36, tweenMs: 0, restMs: 200, smooth: true, clockMs: stage.pace }
        : { frameMs: picturesEvery(stage.pace, this.lone), maxFrames: 32, sheets: 32, tweenMs: 200, tweens: 5, smooth: true, clockMs: stage.pace },
    );
    this.sheets = div("td-pet-sheets");
    this.view = this.canvas();
    this.view.className = "td-pet-sheet";
    this.sheets.append(this.view);
    this.leftHole = this.canvas();
    this.leftHole.className = "td-pet-hole";
    this.leftHole.hidden = true;
    this.grab = div("td-pet-grab");
    this.grab.style.width = `${stage.bodyWidth + LARGE}px`;
    this.grab.style.height = `${stage.bodyHeight + LARGE}px`;
    this.tag = null;
    if (this.lone) {
      this.game = this.makeGame();
      this.cookieShadow = div("td-cookie-shadow");
      this.cookieShadow.hidden = true;
      this.cookie = this.canvas();
      this.cookie.className = "td-cookie";
      this.cookie.hidden = true;
      this.puff = this.canvas();
      this.puff.className = "td-cookie-puff";
      this.puff.hidden = true;
    }
    if (!this.lone) {
      this.tag = div("td-pet-tag");
      this.tag.addEventListener("click", () => this.clicked());
      this.wear(chat?.color ?? "");
      // (a chat that joins the others: its name comes up with it, not over a neighbor's that's still digging aside)
      if (stage.shownOnce() && !world.still) {
        this.tag.style.visibility = "hidden";
        this.tagTimer.start();
      }
    }
    // (the hole and the cookie's shadow first: under the pet; the cookie last:
    // over it, so it shows whole as the pet gets there, and pressed first)
    stage.petLayer.append(this.leftHole, ...(this.cookieShadow ? [this.cookieShadow] : []), this.sheets,
      ...(this.tag ? [this.tag] : []), this.grab, ...(this.cookie ? [this.cookie] : []), ...(this.puff ? [this.puff] : []));
    this.listen();
    this.describe();

    // The first time the hero's stage shows it's just there; a chat's pet
    // digs its way up
    if (!this.lone || stage.shownOnce()) this.arrive();
    this.changed();
  }

  // ------------------------------------------------------------ state

  get isMain(): boolean {
    return this.stage.hero; // shows the account-wide things (usage limits)
  }

  get ground(): number {
    return this.lone ? this.stage.loneGround : this.stage.chatGround;
  }

  // Talpy's moods: idle working agents needs done failed limit (error loading for the hero)
  get mood(): string {
    if (this.lone) return this.stage.heroInput?.mood || "loading";
    const c = this.chat;
    if (!c) return "idle";
    const state = shownState(c); // (one you put aside: done, or snoozed as idle)
    if (state === "waiting") return "needs";
    if (state === "working") return c.agents && c.agents.running > 0 ? "agents" : "working";
    if (c.stopped && !c.stopped.over) return "limit"; // a usage limit (or the login, the network, an old Claude Code) stopped it
    if (state === "idle") return "idle"; // ready for your next message
    if (c.reason === "failed") return "failed";
    return "done"; // done: results to look at
  }

  private get contextFullText(): string {
    if (this.lone) return this.stage.heroInput?.contextFullText ?? "";
    const c = this.chat;
    return c && c.state === "working" && c.context !== null && c.context >= 85
      ? `${this.label}: context ${Math.round(c.context)}% full`
      : "";
  }

  // Where it can be: anywhere on the stage, its burrow (wider than its body)
  // staying on it; the hero walks over the headline
  private get reach(): number {
    return (this.stage.box * 27) / 64 + SMALL;
  }

  private get minX(): number {
    return this.reach;
  }

  private get maxX(): number {
    return Math.max(this.minX, this.stage.width - this.reach);
  }

  private clampX(x: number): number {
    return Math.max(this.minX, Math.min(this.maxX, x));
  }

  // The timers that only run in some states (QML `running:` bindings)
  private updateTimers(): void {
    const live = this.stage.live && !world.still,
      mood = this.mood,
      working = mood === "working" || mood === "agents";
    this.lookTimer.setRunning(live && this.lone && this.stage.hovering && !this.held && !this.cookieOn && !this.play?.on && mood !== "done");
    this.contextTimer.setRunning(live && this.contextFullText !== "" && working && !this.leaving && !this.cookieOn);
    this.usageTimer.setRunning(
      live && this.isMain && ((this.stage.heroInput?.maxFiveHour ?? 0) >= 90 || !!this.usageToSay()) && mood !== "done" && !this.leaving && !this.cookieOn,
    );
  }

  // The first plan window nearly used up that wasn't said yet (its number moving by a minute is no new window)
  private usageToSay(): UsageWarning | undefined {
    return this.stage.heroInput?.highUsage.find((w) => {
      const said = saidUsage.get(w.key);
      return said === undefined || Math.abs(said - w.until) > 3_600_000;
    });
  }

  changed(): void {
    if (this.destroyed) return;
    this.updateTimers();
    this.stage.invalidate();
  }

  // You play with it: it's in your hand (till it has landed), pulled at or
  // pushed down, or a game or the hero's cookie is on. Its stage ticks every
  // frame then, as it follows your hand or the game
  quick(): boolean {
    return this.held || this.landing || this.tugging || this.pushing || this.dragging || !!this.play?.on || !!this.game?.on;
  }

  // The stage's ticks come pace ms apart from now on (the screen's frame, or
  // the beat's): the film counts them again, its pictures a whole number of
  // them apart (picturesEvery)
  paceChanged(pace: number): void {
    this.film.setPace(pace, picturesEvery(pace, this.lone));
    this.changed();
  }

  // ------------------------------------------------------------ from the stage

  private takeChat(c: StageChat): void {
    this.chat = c.session;
    this.lastChat = c;
    this.label = (c.session.name || "").trim();
  }

  // The chat's color, on its name tag, and a calm version of it on Talpy himself: another one at once, his pictures drawn
  // again in it
  private wear(color: string): void {
    if (this.lone || !color || color === this.color) return;
    this.color = color;
    this.colors = calmColors(color);
    this.talpy.setColors(this.colors);
    this.stillOne?.setColors(this.colors);
    this.tag!.style.background = color;
    this.tag!.style.color = textOn(color);
    this.film.reset();
    this.stillDrawn = "";
  }

  // The chat's new row (or null: it left the list)
  setChat(c: StageChat | null): void {
    if (c) {
      this.takeChat(c);
      this.wear(c.color);
    } else this.chat = null;
    this.describe();
    this.checkMood();
    const leaving = !c;
    if (leaving !== this.leaving) {
      this.leaving = leaving;
      if (leaving && !this.held && !this.tugging && !this.pushing) this.goAway();
      else if (!leaving) this.arrive(); // its chat came back: it pops up again
    }
    this.changed();
  }

  // The hero's mood (or a chat's state) may have changed
  checkMood(): void {
    const mood = this.mood;
    if (mood === this.lastMood) return;
    this.talpy.setMood(mood);
    if (world.still) {
      // (no move: his new look, drawn once)
    } else if (this.play?.on && mood === "needs") {
      this.stopGame(); // a chat needs you: it's over, and he says so
      this.talpy.react("sign");
    } else if (this.lastMood === "done" && mood !== "done" && !this.leaving && !this.play?.on) this.talpy.react("yawn"); // woken up by work (not over a game)
    this.lastMood = mood;
    this.changed();
  }

  setHome(x: number): void {
    if (x !== this.homeX) {
      this.homeX = x;
      if (this.held || this.tugging || this.pushing || this.leaving) {
        // stays: in your hand (put down, it digs back), pushed down, or on its way out
      } else if (!this.stage.shownOnce() || this.arriving || world.still) {
        this.px = x; // not seen yet, or still underground: it's just there
      } else if (!this.lone) {
        this.digTo(x, true);
      }
    }
    // the stage got narrower: back inside it
    if (!this.held && this.px > this.maxX) this.digTo(this.maxX, true);
    this.changed();
  }

  // The stage was shown or hidden (offFor: ms it was hidden)
  liveChanged(offFor: number): void {
    this.changed();
    if (!this.stage.live) {
      this.stopGame();
      return;
    }
    if (!this.lone) this.homing.restart();
    if (this.lone && world.playWanted) {
      world.playWanted = false;
      this.wantsToPlay(world.playName);
      world.playName = "";
    }
    // what happened meanwhile, if it's from the last minute (older news is dropped)
    const missed = this.missed;
    this.missed = null;
    if (missed && Date.now() - missed.at < MISSED_MS) {
      this.event(missed.kind, missed.text);
      return;
    }
    const mood = this.mood;
    if (!this.lone || this.cookieOn || this.play?.on || mood === "done" || mood === "loading" || offFor < 1500 || !world.playful) return;
    const holiday = holidayGreeting();
    if (holiday) {
      this.talpy.react("celebrate");
      this.say(holiday);
    } else if (Math.random() < 0.6) {
      this.talpy.react("wave");
      this.say("Hi!");
    }
  }

  // (less motion asked for, or no longer: the hero digs about by himself or not)
  motionChanged(): void {
    this.talpy.travels = this.lone && !reducedMotion();
    this.changed();
  }

  themeChanged(): void {
    this.talpy.setTheme(this.stage.theme());
    this.film.reset(); // (the pictures are drawn again)
    this.stillDrawn = "";
    this.changed();
  }

  // Tooltip: which chat this is, and what clicking does
  private describe(): void {
    const c = this.lastChat;
    const title = this.lone || !c
      ? ""
      : `${c.host ? hostLabel(c.host) + ": " : ""}${c.session.name}\n${stateText(c.session, Date.now())}\nClick to open this chat`;
    if (this.drawn.title !== title) {
      this.drawn.title = title;
      this.grab.title = title;
      if (this.tag) this.tag.title = title;
    }
    if (this.tag && this.tag.textContent !== this.label) {
      this.tag.textContent = this.label;
      this.tag.hidden = this.label === "";
    }
  }

  // ------------------------------------------------------------ actions

  // It digs up out of the ground
  private arrive(): void {
    if (world.still) return; // (still: it's just there)
    this.arriving = true;
    this.talpy.react("arrive", () => (this.arriving = false));
  }

  // Its chat left the list: it waves and digs away
  private goAway(): void {
    if (world.still) {
      // (still: gone without a wave, once the stage's sync that left it out is over)
      queueMicrotask(() => {
        if (this.leaving && !this.destroyed) this.stage.removePet(this);
      });
      return;
    }
    this.talpy.react("leave", (ok) => {
      if (ok && this.leaving && !this.destroyed) this.stage.removePet(this);
    });
  }

  // Digs over to x (it dives in, tunnels across, pops up there); quick: its
  // spot moved (a new chat makes room), so it hurries
  private digTo(x: number, quick = false): void {
    if (this.held || this.tugging || this.pushing || this.leaving || this.arriving) return;
    this.travelTo = this.clampX(x);
    if (Math.abs(this.travelTo - this.px) < this.stage.bodyWidth * 0.3) {
      this.travelTo = -1;
      return;
    }
    if (reducedMotion() || world.still) {
      this.px = this.travelTo; // no digging: it's just there
      this.travelTo = -1;
      this.changed();
      return;
    }
    const run = ++this.digRun;
    this.digging = true;
    this.talpy.react(quick ? "scoot" : "dig", () => this.dug(run));
  }

  // A dig ended (done, or cut short): a chat's pet checks it's on its spot
  private dug(run: number): void {
    if (run !== this.digRun) return; // (a newer dig took over)
    this.digging = false;
    if (!this.lone) this.homing.restart();
  }

  // It dug in: tunnel across to its new spot within ms
  private travel(ms: number): void {
    let to = this.travelTo;
    this.travelTo = -1;
    if (to < 0 && !this.lone) {
      to = this.homeX; // (a chat's pet has no ideas of its own: a dig whose spot came back meanwhile takes it there)
    } else if (to < 0) {
      // its own idea: towards the mouse if it hovers the stage, else anywhere
      const cursor = this.stage.cursorX();
      to = cursor >= 0
        ? cursor + (Math.random() - 0.5) * this.stage.bodyWidth
        : this.minX + Math.random() * (this.maxX - this.minX);
    }
    to = this.clampX(to);
    this.talpy.facingLeft = to < this.px;
    this.stride.run(this.px, to, Math.max(200, ms - 100), ease.inOutSine);
    this.changed();
  }

  say(text: string): void {
    this.stage.say(this, text);
  }

  // Clicked: the hero gets petted, a chat's pet opens its chat
  private clicked(): void {
    if (this.lone && world.still) return; // (still: he isn't one to pet)
    if (this.lone) {
      if (this.play?.on && this.play.hit()) return;
      this.petIt();
      return;
    }
    if (this.lastChat) this.stage.open(chatRef(this.lastChat));
  }

  private petIt(): void {
    if (this.cookieOn) {
      this.say("Cookie first!");
      return;
    }
    // asleep he grumbles, and on the 4th quick click gives in: he wakes up for a game
    if (this.mood === "done") {
      this.sleepyClicks += 1;
      this.tickleTimer.restart();
      if (this.sleepyClicks >= 4) {
        this.sleepyClicks = 0;
        if (!this.wantsToPlay()) {
          this.talpy.react("grumpy");
          this.say("Zzz… let me sleep.");
        }
      } else if (this.sleepyClicks === 3) {
        this.talpy.react("angry");
        this.say("I said let me SLEEP!");
      } else {
        this.talpy.react("grumpy");
        this.say("Zzz… let me sleep.");
      }
      return;
    }
    this.quickClicks += 1;
    this.tickleTimer.restart();
    if (this.quickClicks >= 4) {
      this.quickClicks = 0;
      if (!this.wantsToPlay()) {
        this.talpy.react("laugh");
        this.say("Hehe, that tickles!");
      }
    } else if (this.quickClicks === 3) {
      this.talpy.react("shy");
      this.say("Aww, stop it…");
    } else {
      const r = Math.random();
      this.talpy.react(r < 0.2 ? "love" : r < 0.35 ? "wink" : r < 0.45 ? "blowkiss" : "pet");
      this.say(this.petLine());
    }
  }

  private dance(): void {
    if (world.still) return;
    // (a click soon after the last is a double click: the game's, as every click on him)
    if (this.play?.on) {
      this.play.hit();
      return;
    }
    if (this.cookieOn) {
      this.say("Cookie first!");
      return;
    }
    if (this.mood === "done") {
      this.talpy.react("yawn");
      this.say("…five more minutes.");
      return;
    }
    this.talpy.react(Math.random() < 0.4 ? "boogie" : "dance");
    this.say("♪ ♫");
  }

  // You start to drag it: in its burrow it hangs on to the rim for a moment
  // (talpy.tug), stretching, then pops out into your hand; let go before that
  // and it drops back in. Out of its burrow (or with less motion) it's yours
  // at once.
  private pull(): void {
    this.stopGame();
    if (!reducedMotion() && this.talpy.tug((ok) => { if (ok && this.tugging) this.popOut(); })) {
      this.tugging = true;
      this.tugToward(this.lastAt);
      this.stride.stop();
      this.game?.picked(); // (it stops seeing to its cookie meanwhile)
      this.say("Hnngh!");
      this.changed();
      return;
    }
    this.pickUp();
    this.holdAt(this.lastAt);
  }

  // A drag that starts downward (within 45° of straight down) while it's in
  // its burrow pushes it in (talpy.push): it squashes, grabs the rim and
  // pushes back, sinking a little as your hand goes, with a dirt puff and a
  // word; with less motion it's down at once. Held down a second (as long as
  // a tug takes), or pushed on far, it gives in and says so. False: it isn't
  // in its burrow, and the drag picks it up as before.
  private push(): boolean {
    this.stopGame();
    if (!this.talpy.push(reducedMotion(), () => { if (!this.destroyed) this.say("Okay, okay!"); })) return false;
    this.pushing = true;
    this.stride.stop();
    this.game?.picked(); // (it stops seeing to its cookie meanwhile)
    this.say(["Hey!", "Nooo!", "No pushing!"][Math.floor(Math.random() * 3)]);
    this.changed();
    return true;
  }

  // Your hand, p, moved on: as far down as it went since the drag began, it
  // sinks (less the further you push) until it gives in and ducks all the
  // way; back up past where you began, or off to a side, you pull it out
  // instead, up from where it is (the tug)
  private pushToward(p: { x: number; y: number }): void {
    if (!this.pressedAt) return;
    const dx = p.x - this.pressedAt.x,
      dy = p.y - this.pressedAt.y;
    if (!(dy > 0 && Math.abs(dx) <= dy) && Math.hypot(dx, dy) > this.stage.gu * 0.5) {
      this.pushing = false;
      this.pull();
      return;
    }
    this.talpy.pushTo(dy / (this.stage.box / 64));
    this.changed();
  }

  // Your hand, p, back down past where you began (within 45° of straight
  // down) while it hangs on, before it came out: you push it in instead, down
  // from where it is, as one move (the tug ends, drawn out easing into
  // squashed). False: not that far down
  private pushInstead(p: { x: number; y: number }): boolean {
    if (!this.pressedAt) return false;
    const dx = p.x - this.pressedAt.x,
      dy = p.y - this.pressedAt.y;
    if (!(dy > this.stage.gu * 0.5 && Math.abs(dx) <= dy)) return false;
    this.tugging = false;
    if (!this.push()) {
      this.tugging = true;
      return false;
    }
    this.pushToward(p);
    return true;
  }

  // Let go: given in, it stays down a moment, then peeks out (hey!, or a
  // giggle) and is back to its mood; not yet, it springs back up, boing; a
  // chat that needs you: it pops straight up with its sign
  private pushed(): void {
    this.pushing = false;
    const how = this.talpy.pushed(this.mood === "needs", (ok) => {
      if (!ok || this.destroyed) return;
      if (this.leaving) this.goAway(); // its chat left meanwhile: now it goes
      else if (this.mood === "needs") this.talpy.react("sign");
      else this.game?.landed();
    });
    if (how === "boing") this.say("Hmpf!");
    this.changed();
  }

  // (it leans towards your hand, p, as it hangs on)
  private tugToward(p: { x: number; y: number }): void {
    const unit = this.stage.box / 64;
    this.talpy.tugToward((p.x - this.px) / unit, (p.y - (this.ground - this.stage.bodyHeight * 0.6)) / unit);
  }

  private popOut(): void {
    this.tugging = false;
    this.pickUp();
    this.holdAt(this.lastAt);
    this.popper.run(0, 1, 220, ease.outBack); // (from its burrow up to your hand)
  }

  // Let go of while it hung on: back down it drops, phew
  private letGo(): void {
    this.tugging = false;
    this.talpy.letGo((ok) => {
      if (!ok || this.destroyed) return;
      if (this.leaving) this.goAway(); // its chat left meanwhile: now it goes
      else this.game?.landed();
    });
    this.say("Phew!");
    this.changed();
  }

  // Where you hold it: under your hand (p, stage coordinates)
  private holdAt(p: { x: number; y: number }): void {
    const ground = this.ground,
      bh = this.stage.bodyHeight;
    this.px = this.clampX(p.x);
    this.lift = Math.max(0, Math.min(ground - bh, ground - p.y - bh / 2));
    this.changed();
  }

  private pickUp(): void {
    this.held = true; // first: nothing else moves it while you hold it
    this.landing = true;
    this.stride.stop();
    this.faller.stop(); // grabbed again while falling
    // (its hole doesn't come along: it stays where it was, until it has landed)
    const open = this.talpy.setHeld(true);
    if (open > 0) this.leaveHole(open);
    this.game?.picked(); // (put down, it goes after its cookie again)
    this.say("Whoa!");
    this.changed();
  }

  private leaveHole(open: number): void {
    this.fill.stop();
    this.leftAt = this.px;
    this.leftFlip = this.talpy.facingLeft;
    this.leftOpen = open;
    this.leftHole.hidden = false;
  }

  private drop(): void {
    if (this.popper.active) {
      this.popper.stop(); // (it falls from where it's drawn)
      this.lift *= this.pop;
      this.pop = 1;
    }
    const from = this.lift;
    this.faller.run(from, 0, Math.max(160, Math.sqrt(from / this.stage.gu) * 230), ease.inQuad, () => this.landed(from));
    this.changed();
  }

  // On the floor again: dizzy if it fell from high up, then it digs in where it landed
  private landed(fromHeight: number): void {
    this.held = false;
    // (the one it left is filled in; it digs a new one where it is)
    if (!this.leftHole.hidden) this.fill.run(this.leftOpen, 0, 350, ease.linear, () => (this.leftHole.hidden = true));
    // (a cookie out: it stays out of its burrow and goes after it)
    const feel = this.talpy.land(fromHeight / (this.stage.box / 64), () => {
      if (this.held) return; // picked up again before it was done (pickUp): nothing of landing happens in your hand
      this.landing = false;
      if (this.destroyed) return;
      this.game?.landed();
      if (this.leaving) this.goAway(); // its chat left while you held it: now it goes
      else if (!this.lone && Math.abs(this.px - this.homeX) > this.stage.bodyWidth * 0.5) this.digTo(this.homeX);
    }, !!this.game?.cookie);
    // (in the words for how it looks)
    if (feel === "sick") this.say("Ugh… I don't feel so good.");
    else if (feel === "dizzy") this.say("Ouch… the room is spinning.");
    this.changed();
  }

  private petLine(): string {
    const mood = this.mood;
    const waiting = this.stage.heroInput?.waiting?.name ?? "";
    if (mood === "needs" && waiting) return `${waiting} needs you!`;
    const agents = this.stage.heroInput?.agentsRunning ?? 0;
    if (mood === "agents") return `Juggling ${agents} agent${agents === 1 ? "" : "s"}!`;
    if (mood === "working") return "Busy coding… thanks!";
    if (!world.playful) return ""; // (no jokes: only what the chats do)
    if (this.lone && !this.hadCookie && Math.random() < 0.25) return "Psst… double-click my stage for a cookie!";
    const lines = ["Hi!", "♥", "Ship it!", "All quiet here.", "Pet me more!"];
    return lines[Math.floor(Math.random() * lines.length)];
  }

  // Something happened to its chat (or, for the hero, to an account)
  event(kind: string, text: string): void {
    if (world.still) return; // (still: his look says it, no move and no words)
    if (this.held || this.tugging || this.pushing || this.leaving) return; // (a reaction now would stop it digging away)
    if (!this.stage.live || this.cookieOn || this.play?.on) {
      this.missed = { kind, text, at: Date.now() }; // (acted out when it shows, has its cookie, or the game's over)
      return;
    }
    const action = ({ done: Math.random() < 0.4 ? "yay" : "finished", failed: "failed", stopped: "shrug", limit: "battery", oops: "confused", reset: "charged" } as
      Record<string, string>)[kind];
    this.talpy.react(action || "alert");
    this.say(text);
  }

  // ------------------------------------------------------------ a game

  // Four quick clicks (or Play with Talpy): he laughs, says "Let's play!" and
  // a game starts; false: not now (Playful Talpy off, a cookie out, held…),
  // the clicks only tickle. While a chat needs you he points at it instead;
  // asleep, he wakes up for it (yawns: after the clicks, once he's grumbled,
  // see petIt)
  // name: the game ("peekaboo", "run"), "" either (four quick clicks)
  wantsToPlay(name: GameName = ""): boolean {
    if (!this.lone || !world.playful || this.play?.on || this.cookieOn || this.held || this.tugging || this.pushing || this.leaving)
      return false;
    if (this.mood === "needs") {
      this.talpy.react("sign");
      this.say(this.petLine());
      return true;
    }
    // (the view's menu can't see reduced motion: the run asked for there, he says it's off)
    if ((name === "run" || name === "dig") && reducedMotion()) {
      this.say(name === "dig" ? "No digging with reduced motion on" : "No running with reduced motion on");
      return true;
    }
    // (on at once, his laugh its first move: the clicks after this one are the game's)
    this.say(this.mood === "done" ? "Okay, okay… let's play!" : "Let's play!");
    this.startGame(this.mood === "done", name);
    return true;
  }

  private startGame(wake = false, name: GameName = ""): void {
    if (this.destroyed || this.play?.on || !this.stage.live || this.mood === "needs" || !world.playful || this.cookieOn || this.held
      || this.tugging || this.pushing) return;
    const s = this.stage;
    this.stride.stop();
    this.travelTo = -1;
    const said: Record<string, () => string> = {
      got: () => ["You got me!", "Hehe, found me!", "Again!"][Math.floor(Math.random() * 3)],
      fun: () => "That was fun!",
      bump: () => ["Oof!", "Ouch, a bump!", "Whoops!"][Math.floor(Math.random() * 3)],
      best: () => "New best!",
    };
    this.play = pickGame(this.talpy, {
      stage: () => ({ width: s.width, height: s.height, ground: this.ground, unit: s.box / 64, bodyWidth: s.bodyWidth,
        bodyHeight: s.bodyHeight, minX: this.minX, maxX: this.maxX }),
      px: () => this.px,
      moveTo: (x) => (this.px = x),
      say: (what) => this.say((said[what] ?? said.fun)()),
      hush: () => this.stage.hush(this),
      changed: () => this.gameMoved(),
      face: (left) => (this.talpy.facingLeft = left),
      // a scored game's: its best, the stage taller (its status faded) or back, not with reduced motion
      best: (name) => world.best[name],
      saveBest: (name, m) => world.saveBest(name, m),
      grow: (on) => this.stage.setRunning(on, this.play?.stageGu ?? 11),
      runOk: () => !reducedMotion(),
      frameTimes: true, // (the stage's clock as it draws: motion.ts atFrame)
    }, name);
    this.play.start(s.clock.now(), wake);
  }

  // Over at once: Esc, a click outside the stage, a chat that needs you, the stage out of sight
  stopGame(): void {
    if (this.play?.on) this.play.stop();
  }

  // Playful Talpy turned off: a cookie out vanishes in a puff, and he digs in
  // where he is (vendor/talpy/cookie.mjs stop)
  stopCookie(): void {
    this.game?.stop();
  }

  private gameMoved(): void {
    const on = this.play?.on ?? false;
    if (on && !this.playListening) {
      // (Esc, or a click anywhere outside the stage: over, and the click does what it does)
      const key = (e: KeyboardEvent): void => {
        if (e.key === "Escape") this.stopGame();
      };
      const press = (e: PointerEvent): void => {
        if (!this.stage.root.contains(e.target as Node)) this.stopGame();
      };
      document.addEventListener("keydown", key, true);
      document.addEventListener("pointerdown", press, true);
      this.playListening = () => {
        document.removeEventListener("keydown", key, true);
        document.removeEventListener("pointerdown", press, true);
      };
    } else if (!on && this.playListening) {
      this.playListening();
      this.playListening = null;
      // the game's over: what happened meanwhile
      const missed = this.missed;
      if (missed && this.stage.live) {
        this.missed = null;
        if (Date.now() - missed.at < MISSED_MS) this.event(missed.kind, missed.text);
      }
    }
    const running = on && this.scored() !== null;
    if (running) {
      this.gameMoves++; // (its canvas is painted again only when it moved)
      this.lastLift = this.play?.lift ?? 0;
      this.lastTurn = this.play?.turn ?? 0;
    }
    if (running && !this.gameListening) this.listenToGame();
    else if (!running && this.gameListening) {
      this.gameListening();
      this.gameListening = null;
      // (back to his floor and upright, eased as the stage shrinks)
      this.liftSettler.run(this.lastLift, 0, 250, ease.inOutSine);
      this.turnSettler.run(this.lastTurn, 0, 250, ease.inOutSine);
    }
    this.changed();
  }

  // Talpy's Run, only while it's on: Space or ↑ jump and ↓ digs while held
  // (never a key meant for a text field); a press on the stage is the game's
  // (left: jump at once, right: dig while held, and no menu; a touch swiped
  // down digs), not his to grab nor a double-click's cookie
  private listenToGame(): void {
    const root = this.stage.root;
    const game = (): Game | null => this.scored();
    const key = (e: KeyboardEvent): void => {
      const g = game();
      if (!g || typing(e) || e.repeat) return;
      const down = e.type === "keydown";
      if (e.key === " " || e.key === "ArrowUp") {
        if (down) g.press?.("jump");
      } else if (e.key === "ArrowDown") {
        if (down) g.press?.("dig");
        else g.release?.("dig");
      } else if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
        const way = e.key === "ArrowLeft" ? "left" : "right"; // (Deep Dig: steering while held)
        if (down) g.press?.(way);
        else g.release?.(way);
      } else return;
      e.preventDefault();
    };
    let swipeFrom = -1,
      swiped = false;
    const press = (e: PointerEvent): void => {
      const g = game();
      if (!g) return;
      e.preventDefault();
      e.stopPropagation();
      g.aim?.(e.clientX - left); // (Deep Dig: a tap or click steers him there too)
      g.press?.(e.button === 2 ? "dig" : "jump");
      swipeFrom = e.pointerType === "touch" ? e.clientY : -1;
      swiped = false;
    };
    // (where the stage is across the view, measured as the pointer comes in or the window changes: not each move)
    let left = root.getBoundingClientRect().left;
    const measure = (): void => {
      left = root.getBoundingClientRect().left;
    };
    const move = (e: PointerEvent): void => {
      const g = game();
      if (!g) return;
      g.aim?.(e.clientX - left); // (Deep Dig: he goes where it is; a drag too)
      if (swiped || swipeFrom < 0 || e.clientY - swipeFrom <= this.stage.gu * 1.2) return;
      swiped = true;
      g.press?.("dig");
    };
    const release = (e: PointerEvent): void => {
      const g = game();
      if (g && (e.button === 2 || swiped)) g.release?.("dig");
      swipeFrom = -1;
      swiped = false;
    };
    const noMenu = (e: Event): void => e.preventDefault();
    const stop = (e: Event): void => e.stopPropagation();
    // (the view's window left while a key is held: its release won't come here, so it's let go)
    const letGo = (): void => {
      const g = game();
      for (const what of ["left", "right", "dig"] as const) g?.release?.(what);
    };
    window.addEventListener("blur", letGo);
    window.addEventListener("resize", measure);
    root.addEventListener("pointerenter", measure);
    document.addEventListener("keydown", key, true);
    document.addEventListener("keyup", key, true);
    root.addEventListener("pointerdown", press, true);
    root.addEventListener("pointermove", move, true);
    root.addEventListener("pointerup", release, true);
    root.addEventListener("contextmenu", noMenu);
    root.addEventListener("dblclick", stop, true);
    this.gameListening = () => {
      window.removeEventListener("blur", letGo);
      window.removeEventListener("resize", measure);
      root.removeEventListener("pointerenter", measure);
      document.removeEventListener("keydown", key, true);
      document.removeEventListener("keyup", key, true);
      root.removeEventListener("pointerdown", press, true);
      root.removeEventListener("pointermove", move, true);
      root.removeEventListener("pointerup", release, true);
      root.removeEventListener("contextmenu", noMenu);
      root.removeEventListener("dblclick", stop, true);
    };
  }

  // A scored game while it's on (the Run, Deep Dig), else null
  private scored(): Game | null {
    return this.play?.on && SCORED.includes(this.play.name) ? this.play : null;
  }

  // A scored game: how high he is above his floor (px: the Run's jump), 0 when none is on
  private gameLift(): number {
    const g = this.scored();
    return g ? g.lift ?? 0 : this.settleLift;
  }

  // How high he's drawn above his floor (px): in your hand, or where a game has him (the Run's
  // jump, Deep Dig's place up its tall stage); his words go over his head there
  get drawnLift(): number {
    return this.lift * this.pop + this.gameLift();
  }

  // A scored game: how far it turns him (degrees, 0 upright: Deep Dig's head-down), 0 when none is on
  private gameTurn(): number {
    const g = this.scored();
    return g ? g.turn ?? 0 : this.settleTurn;
  }

  // A scored game: its things on one canvas the stage's size, under him, and its
  // words (the distance top right, the hint, the end); hidden when it's over
  private renderScored(): void {
    const g = this.scored();
    if (!g) {
      if (this.gameCanvas && !this.gameCanvas.hidden) {
        this.gameCanvas.hidden = true;
        this.gameText!.box.hidden = true;
        this.thingSprites.clear(); // (drawn again for the next run)
      }
      return;
    }
    const s = this.stage,
      k = devicePixelRatio || 1;
    if (!this.gameCanvas || !this.gameText) {
      this.gameCanvas = this.canvas();
      this.gameCanvas.className = "td-run-canvas";
      this.leftHole.after(this.gameCanvas); // (under him, as the holes)
      const box = div("td-run-text");
      const text = { box, meters: div("td-run-meters"), hint: div("td-run-hint"), end: div("td-run-end"), again: div("td-run-again") };
      text.again.textContent = "Click to run again";
      box.append(text.meters, text.hint, text.end, text.again);
      this.sheets.after(box);
      this.gameText = text;
    }
    const c = this.gameCanvas,
      t = this.gameText;
    c.hidden = false;
    t.box.hidden = false;
    const w = Math.round(s.width * k),
      h = Math.round(s.height * k);
    if (c.width !== w || c.height !== h) {
      c.width = w;
      c.height = h;
      c.style.width = `${s.width}px`;
      c.style.height = `${s.height}px`;
      this.gameDrawn = -1; // (a new size: cleared, painted again)
    }
    // (Deep Dig: the earth he digs through, as deep as he is; its words light on it)
    this.put(c, "soil", "background", g.soil ?? "");
    t.box.classList.toggle("td-run-text--earth", !!g.soil);
    const dark = g.soil ? earthDark(g.soil) : world.dark; // (outlines for what's under them)
    const ctx = c.getContext("2d");
    if (ctx && this.gameDrawn !== this.gameMoves) {
      this.gameDrawn = this.gameMoves;
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, w, h);
      // (each thing a picture drawn once, put where it is now: between pixels too, so it glides;
      // decoration and his tunnel first, behind the rest)
      for (const back of [true, false])
        for (const th of g.things ?? []) {
          if (DECOR.includes(th.kind) !== back) continue;
          ctx.globalAlpha = th.alpha ?? 1; // (a "+10" fading)
          ctx.drawImage(this.thingSprite(th, k, dark), k * (th.x - SPRITE_PAD), k * (th.y - SPRITE_PAD));
        }
      ctx.globalAlpha = 1;
    }
    const over = g.state === "over";
    const meters = `${g.meters ?? 0} m`;
    if (t.meters.textContent !== meters) t.meters.textContent = meters;
    t.meters.hidden = g.state !== "run"; // (once it's on: not under the hint, nor the end)
    const hint = g.hint === "steer" ? "Move the mouse to steer · ← → to steer" : g.hint === "dig" ? "↓ or right-click: dig"
      : g.hint === "start" ? "Click to jump · ↓ or right-click to dig" : "";
    t.hint.hidden = !hint;
    if (t.hint.textContent !== hint) {
      t.hint.textContent = hint;
      this.gameHintW = hint ? t.hint.offsetWidth : 0; // (measured as its words change, not each frame)
    }
    this.put(t.hint, "runHint", "transform",
      `translate(${Math.round(Math.min(Math.max(4, this.px - this.gameHintW / 2), this.stage.width - this.gameHintW - 4))}px, 4px)`);
    const end = !over ? "" : g.newBest ? `New best! ${g.best ?? 0} m` : `${g.meters ?? 0} m · best ${g.best ?? 0} m`;
    if (t.end.textContent !== end) t.end.textContent = end;
    t.end.hidden = t.again.hidden = !over;
    const again = g.name === "dig" ? "Click to dig again" : "Click to run again";
    if (t.again.textContent !== again) t.again.textContent = again;
  }

  // Talpy's Run: a thing's picture (drawThing), drawn the first time that look
  // is wanted (its kind, look, wings, size, the theme, the screen's pixels) and
  // kept for the run; SPRITE_PAD px around it for its outline's edge
  private thingSprite(th: RunThing, k: number, dark: boolean): HTMLCanvasElement {
    const key = `${th.kind} ${th.variant} ${th.frame} ${Math.round(th.w * 8)} ${Math.round(th.h * 8)} ${dark ? 1 : 0} ${k}`;
    let c = this.thingSprites.get(key);
    if (c) {
      this.thingSprites.delete(key); // (used: to the end, the last to go)
      this.thingSprites.set(key, c);
    } else {
      c = document.createElement("canvas");
      c.width = Math.ceil((th.w + 2 * SPRITE_PAD) * k);
      c.height = Math.ceil((th.h + 2 * SPRITE_PAD) * k);
      const ctx = c.getContext("2d");
      if (ctx) {
        ctx.setTransform(k, 0, 0, k, SPRITE_PAD * k, SPRITE_PAD * k);
        drawThing(ctx, th, dark);
      }
      // (the ones not used for longest go: a dig's roots and pipes each have their own length)
      while (this.thingSprites.size >= 160) this.thingSprites.delete(this.thingSprites.keys().next().value!);
      this.thingSprites.set(key, c);
    }
    return c;
  }

  // A game's holes, under him: painted again only as they open or close
  private renderPlayHoles(): void {
    const holes = this.play?.on ? this.play.holes : [];
    const s = this.stage,
      box = s.box,
      k = devicePixelRatio || 1,
      w = Math.round(s.canvasW * k),
      h = Math.round(s.canvasH * k);
    for (let i = 0; i < Math.max(holes.length, this.playHoles.length); i++) {
      const hole = holes[i];
      let c = this.playHoles[i];
      if (!hole) {
        if (c && !c.hidden) c.hidden = true;
        continue;
      }
      if (!c) {
        c = this.playHoles[i] = this.canvas();
        c.className = "td-pet-hole";
        this.leftHole.after(c);
      }
      if (c.hidden) c.hidden = false;
      this.put(c, `playHole${i}`, "transform", `translate(${Math.round(hole.x * 10) / 10 - s.canvasW / 2}px, ${this.ground - s.floorY}px)`);
      const state = `${w}x${h},${box},${Math.round(hole.open * 100)}`;
      if (state === this.playDrawn[i]) continue;
      this.playDrawn[i] = state;
      if (c.width !== w || c.height !== h) {
        c.width = w;
        c.height = h;
        c.style.width = `${s.canvasW}px`;
        c.style.height = `${s.canvasH}px`;
      }
      const ctx = c.getContext("2d");
      if (!ctx) continue;
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, w, h);
      ctx.setTransform((k * box) / 64, 0, 0, (k * box) / 64, k * box * 0.3, k * box * 0.45);
      drawHole(ctx, hole.open);
    }
  }

  // ------------------------------------------------------------ a cookie

  private makeGame(): CookieGame {
    const s = this.stage;
    return new CookieGame(this.talpy, {
      stage: () => ({ width: s.width, ground: this.ground, unit: s.box / 64, bodyWidth: s.bodyWidth, bodyHeight: s.bodyHeight,
        minX: this.minX, maxX: this.maxX }),
      px: () => this.px,
      moveTo: (x) => {
        this.stride.stop(); // (it was digging somewhere else)
        this.travelTo = -1;
        this.px = x;
      },
      face: (left) => (this.talpy.facingLeft = left),
      say: (what, flavour) => this.say(cookieWords(what, flavour)),
      leaveHole: (open) => this.leaveHole(open),
      fillHole: () => {
        if (!this.leftHole.hidden) this.fill.run(this.leftOpen, 0, 350, ease.linear, () => (this.leftHole.hidden = true));
      },
      changed: () => this.cookieChanged(),
      instant: () => reducedMotion(), // (no running about: it just has it)
    });
  }

  // A double-click on the stage at (x, y): false if it's too close to it
  placeCookie(x: number, y: number): boolean {
    if (!world.playful || this.play?.on || !this.game || !this.stage.live || !this.game.place(x, y)) return false;
    this.hadCookie = true;
    return true;
  }

  private cookieChanged(): void {
    const on = this.game?.on ?? false;
    if (on !== this.cookieOn) {
      this.cookieOn = on;
      // done with its cookie: what happened meanwhile
      const missed = this.missed;
      if (!on && missed && this.stage.live) {
        this.missed = null;
        if (Date.now() - missed.at < MISSED_MS) this.event(missed.kind, missed.text);
      }
    }
    this.changed();
  }

  // Where the cookie is: its canvas painted once (again at another size or
  // zoom), then only moved
  // The cookie vanishing in a puff where it was, painted as it swells and fades
  private renderPuff(): void {
    const f = this.game?.puff ?? null,
      el = this.puff!;
    if (!f) {
      if (!el.hidden) el.hidden = true;
      return;
    }
    el.hidden = false;
    const k = devicePixelRatio || 1,
      size = Math.ceil(f.r * 6);
    if (el.width !== Math.round(size * k)) {
      el.width = el.height = Math.round(size * k);
      el.style.width = el.style.height = `${size}px`;
    }
    const ctx = el.getContext("2d");
    if (ctx) {
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, el.width, el.height);
      ctx.setTransform((k * f.r) / 5.6, 0, 0, (k * f.r) / 5.6, (k * size) / 2, (k * size) / 2);
      drawPuff(ctx, f.p, f.flavour);
    }
    const r1 = (v: number) => Math.round(v * 10) / 10;
    this.put(el, "puff", "transform", `translate(${r1(f.x - size / 2)}px, ${r1(f.y - size / 2)}px)`);
  }

  private renderCookie(): void {
    this.renderPuff();
    const c = this.game?.cookie ?? null,
      el = this.cookie!,
      shadow = this.cookieShadow!;
    if (!c) {
      if (!el.hidden) el.hidden = shadow.hidden = true;
      return;
    }
    if (el.hidden) el.hidden = shadow.hidden = false;
    const k = devicePixelRatio || 1,
      size = Math.ceil(c.r * 2 + 4);
    if (this.drawn.cookieSize !== `${size}@${k},${c.flavour}`) {
      this.drawn.cookieSize = `${size}@${k},${c.flavour}`;
      el.width = el.height = Math.round(size * k);
      el.style.width = el.style.height = `${size}px`;
      const ctx = el.getContext("2d");
      if (ctx) {
        ctx.setTransform((k * c.r) / 5.6, 0, 0, (k * c.r) / 5.6, (k * size) / 2, (k * size) / 2);
        drawCookie(ctx, c.flavour);
      }
    }
    const r1 = (v: number) => Math.round(v * 10) / 10,
      r2 = (v: number) => Math.round(v * 100) / 100,
      bottom = r1(c.r * c.scale);
    // (squashed as it lands about its bottom, on the floor: Pet.qml's Scale after its scale and rotation)
    const squash = c.sx !== 1 || c.sy !== 1 ? ` translate(0, ${bottom}px) scale(${r2(c.sx)}, ${r2(c.sy)}) translate(0, ${-bottom}px)` : "";
    this.put(el, "cookie", "transform",
      `translate(${r1(c.x - size / 2)}px, ${r1(c.y - size / 2)}px)${squash} rotate(${r1(c.angle)}deg) scale(${r2(c.scale)})`);
    el.classList.toggle("td-held", c.held);
    // its shadow on the floor, smaller and lighter the higher it is
    const over = Math.min(1, Math.max(0, this.ground - c.y - c.r) / (this.stage.box * 0.8)),
      w = c.r * 2 * (1 - 0.4 * over) * c.scale;
    this.put(shadow, "shadow", "transform", `translate(${r1(c.x - w / 2)}px, ${r1(this.ground - w * 0.12)}px)`);
    this.put(shadow, "shadowW", "width", `${r1(w)}px`);
    this.put(shadow, "shadowH", "height", `${r1(w * 0.24)}px`);
    this.put(shadow, "shadowO", "opacity", String(Math.round((1 - 0.6 * over) * 100) / 100));
  }

  // ------------------------------------------------------------ input

  private listen(): void {
    const g = this.grab;
    g.addEventListener("pointerenter", () => this.describe()); // its "Working · 3m" as of now
    g.addEventListener("pointerdown", (e) => {
      if (e.button !== 0) return;
      e.preventDefault(); // no text selection or native drag
      g.setPointerCapture(e.pointerId);
      this.pressedAt = this.stage.local(e);
      this.dragging = false;
    });
    g.addEventListener("pointermove", (e) => {
      if (!this.pressedAt) return;
      const p = (this.lastAt = this.stage.local(e));
      if (world.still && !this.dragging) return; // (still: not one to pick up; a click is still a click)
      if (!this.dragging && Math.hypot(p.x - this.pressedAt.x, p.y - this.pressedAt.y) > this.stage.gu * 0.5) {
        this.dragging = true;
        // (down, within 45° of straight down, while it's in its burrow: pushed in; else pulled out)
        const dx = p.x - this.pressedAt.x,
          dy = p.y - this.pressedAt.y;
        if (dy > 0 && Math.abs(dx) <= dy && this.push()) this.pushToward(p);
        else this.pull();
      } else if (this.dragging && this.pushing) {
        this.pushToward(p);
      } else if (this.dragging && this.held) {
        this.holdAt(p);
      } else if (this.dragging && this.tugging) {
        if (!this.pushInstead(p)) this.tugToward(p); // (back down past where you began: pushed in after all)
      }
    });
    // (put down, or let go of while it hung on)
    const release = (): void => {
      this.dragging = false;
      if (this.pushing) this.pushed();
      else if (this.tugging) this.letGo();
      else if (this.held) this.drop();
    };
    g.addEventListener("pointerup", () => {
      if (!this.pressedAt) return;
      this.pressedAt = null;
      if (this.dragging) {
        release();
        return;
      }
      // Like Qt: a click, then a double-click instead of the second click
      const now = performance.now();
      const second = now - this.lastClick < 400;
      this.lastClick = second ? 0 : now;
      if (!second) this.clicked();
      else if (this.lone) this.dance();
    });
    const cancel = (): void => {
      if (!this.pressedAt) return;
      this.pressedAt = null;
      if (this.dragging) release();
    };
    g.addEventListener("pointercancel", cancel);
    g.addEventListener("lostpointercapture", cancel);
    // The cookie: grab it and it comes along
    const c = this.cookie;
    if (!c) return;
    c.addEventListener("pointerdown", (e) => {
      if (e.button !== 0 || !this.game) return;
      e.preventDefault();
      const p = this.stage.local(e);
      if (!this.game.grab(p.x, p.y)) return;
      c.setPointerCapture(e.pointerId);
    });
    c.addEventListener("pointermove", (e) => {
      if (!c.hasPointerCapture(e.pointerId)) return;
      const p = this.stage.local(e);
      this.game?.drag(p.x, p.y);
    });
    const letGo = (): void => this.game?.drop();
    c.addEventListener("pointerup", letGo);
    c.addEventListener("pointercancel", letGo);
    c.addEventListener("lostpointercapture", letGo);
  }

  // ------------------------------------------------------------ drawing

  private put(el: HTMLElement, name: string, prop: "transform" | "transformOrigin" | "cursor" | "maxWidth" | "width" | "height" | "opacity" | "background",
    value: string): void {
    if (this.drawn[name] === value) return;
    this.drawn[name] = value;
    el.style[prop] = value;
  }

  // Called from the stage's animation frame (and once while it's hidden)
  render(): void {
    if (world.still) {
      this.renderStill();
      return;
    }
    const s = this.stage,
      box = s.box,
      ground = this.ground;
    const now = s.clock.now();
    this.talpy.tick(now); // (first: the frame its burrow starts to open, it's upright)
    if (this.game?.on) this.game.tick(now);
    if (this.play?.on) this.play.tick(now);
    if (this.play?.on || this.playHoles.length) this.renderPlayHoles();
    if (this.play?.on || this.gameCanvas) this.renderScored();
    if (this.cookie) this.renderCookie();
    this.spring(now);
    const px = Math.round(this.px * 10) / 10,
      shown = Math.round(this.shown.value * 10) / 10,
      lift = Math.round(this.lift * this.pop * 10) / 10,
      swing = Math.round(this.tilt.value * 10) / 10;
    // (where you hold him; a game turns him about his body's middle)
    const turn = this.gameTurn();
    const angle = turn ? Math.round(turn * 10) / 10 : swing;
    this.put(this.sheets, "origin", "transformOrigin", `${s.canvasW / 2}px ${s.floorY - (box * (turn ? 20 : 27)) / 64}px`);
    this.put(this.sheets, "sheets", "transform",
      `translate(${shown - s.canvasW / 2}px, ${ground - lift - this.gameLift() - s.floorY}px)${angle ? ` rotate(${angle}deg)` : ""}`);
    if (this.tag) {
      this.put(this.tag, "tag", "transform", `translate(${px}px, ${ground + (box * 6) / 64}px) translateX(-50%)`);
      this.put(this.tag, "tagWidth", "maxWidth", `${s.tagWidth}px`);
    }
    const gw = s.bodyWidth + LARGE,
      gh = s.bodyHeight + LARGE;
    this.put(this.grab, "grab", "transform", `translate(${px - gw / 2}px, ${ground - lift - gh}px)`);
    this.put(this.grab, "cursor", "cursor", this.held || this.tugging || this.pushing ? "grabbing" : this.lone ? "grab" : "pointer");
    if (!this.leftHole.hidden) {
      this.put(this.leftHole, "hole", "transform", `translate(${Math.round(this.leftAt * 10) / 10 - s.canvasW / 2}px, ${ground - s.floorY}px)`);
      this.paintHole();
    }

    this.draw(now);
  }

  // Where it's drawn and how it swings while you hold it, the widget's
  // Behaviors with a SpringAnimation, in Qt's order: a new place from your
  // hand comes between frames, so the swing takes its step first, then where
  // it's drawn; while that spring alone moves it on (your hand holds still),
  // the swing's target changes in each frame and it waits until that has
  // settled. Not held, it's simply where it is.
  private spring(now: number): void {
    const shown = this.shown,
      tilt = this.tilt;
    if (!this.held || reducedMotion()) {
      shown.set(this.px);
      // (put down: it wobbles back upright, and stands upright once its burrow
      // opens, so the burrow never swings; what's left of the wobble then is
      // under a degree)
      if (reducedMotion() || this.talpy.holeOpen) tilt.set(0);
      else tilt.aim(0, now);
      tilt.step(now);
    } else {
      const unit = this.stage.box / 64;
      const swing = () => Math.max(-30, Math.min(30, ((this.px - shown.value) * 1.8) / unit));
      const moved = shown.aim(this.px, now - 16); // (since the last frame: a step in this one)
      if (moved) tilt.aim(swing(), now - 16);
      if (moved || !shown.moving) tilt.step(now);
      shown.step(now);
      if (tilt.aim(swing(), now)) tilt.wait(now);
    }
    if (shown.moving || tilt.moving) this.stage.invalidate();
  }

  // As a film (vendor/talpy/films.mjs): a picture of a move drawn once and
  // shown again round after round, a new pose on its way through pictures in
  // between (the hero: live until it has settled), a big move live. Drawn
  // live while you hold it, until it has landed (less motion changes none
  // of that: the pets just do less, as in the widget).
  private draw(now: number): void {
    const f = this.film;
    f.on = !this.landing && !this.tugging && !this.pushing && !this.game?.chasing;
    let changed = f.tick(now);
    if (this.paintSheets()) changed = true; // (drawn at once: shown at once)
    if (changed) this.compose();
  }

  // Draws the sheets that need it; true if there were any
  private paintSheets(): boolean {
    const f = this.film,
      { w, h } = this.fit();
    let painted = false;
    for (const sheet of f.sheets) {
      if (!sheet.paint) continue;
      if (!this.canvases[sheet.index]) {
        this.canvases[sheet.index] = this.canvas();
        this.canvases[sheet.index].width = w;
        this.canvases[sheet.index].height = h;
      }
      const ctx = this.begin(this.canvases[sheet.index]);
      if (!ctx) continue;
      f.paint(sheet, ctx);
      painted = true;
    }
    return painted;
  }

  // Its canvases at the stage's size and the screen's pixels: when they change
  // (also the zoom), every picture is drawn again (a sheet not painted yet has
  // no canvas)
  private fit(): { w: number; h: number } {
    const s = this.stage,
      k = devicePixelRatio || 1,
      w = Math.round(s.canvasW * k),
      h = Math.round(s.canvasH * k);
    if (this.view.width !== w || this.view.height !== h) {
      for (const canvas of [this.view, ...this.canvases]) {
        if (!canvas) continue;
        canvas.width = w;
        canvas.height = h;
      }
      this.view.style.width = `${s.canvasW}px`;
      this.view.style.height = `${s.canvasH}px`;
      this.paintHoles(w, h);
      this.film.reset();
      this.stillDrawn = "";
    }
    return { w, h };
  }

  // A canvas of its own. One whose graphics were lost (the GPU reset, as after
  // a suspend) comes back blank: then everything is painted again, the open
  // hole's sheets too, as at a new size, so no picture copies a blank hole
  private canvas(): HTMLCanvasElement {
    const c = document.createElement("canvas");
    c.addEventListener("contextrestored", () => {
      this.view.width = 0;
      this.stillDrawn = "";
      this.leftDrawn = "";
      this.drawn.cookieSize = "";
      this.changed();
    });
    return c;
  }

  // A sheet cleared, its context at the box's transform
  private begin(canvas: HTMLCanvasElement): CanvasRenderingContext2D | null {
    const box = this.stage.box,
      k = devicePixelRatio || 1;
    const ctx = canvas.getContext("2d");
    if (!ctx) return null;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = "source-over";
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.setTransform((k * box) / 64, 0, 0, (k * box) / 64, k * box * 0.3, k * box * 0.45);
    return ctx;
  }

  // The open hole's back and front, turned right and left: drawn once at
  // this size, copied into each picture pixel for pixel
  private paintHoles(w: number, h: number): void {
    for (let i = 0; i < 4; i++) {
      const c = this.holes[i] ?? (this.holes[i] = this.canvas());
      c.width = w;
      c.height = h;
      const ctx = this.begin(c);
      if (!ctx) {
        this.talpy.holeImage = null;
        return;
      }
      drawHoleSide(ctx, i % 2 ? "front" : "back", i >= 2);
    }
    this.talpy.holeImage = (part, left) => this.holes[(left ? 2 : 0) + (part === "front" ? 1 : 0)];
  }

  // The empty hole it left, when it has changed (or the zoom has)
  private paintHole(): void {
    const s = this.stage,
      c = this.leftHole,
      box = s.box,
      k = devicePixelRatio || 1,
      w = Math.round(s.canvasW * k),
      h = Math.round(s.canvasH * k);
    const state = `${w}x${h},${box},${this.leftOpen},${this.leftFlip}`;
    if (state === this.leftDrawn) return;
    this.leftDrawn = state;
    if (c.width !== w || c.height !== h) {
      c.width = w;
      c.height = h;
      c.style.width = `${s.canvasW}px`;
      c.style.height = `${s.canvasH}px`;
    }
    const ctx = c.getContext("2d");
    if (!ctx) return;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, w, h);
    ctx.setTransform((k * box) / 64, 0, 0, (k * box) / 64, k * box * 0.3, k * box * 0.45);
    if (this.leftFlip) {
      ctx.translate(BOX, 0);
      ctx.scale(-1, 1);
    }
    drawHole(ctx, this.leftOpen);
  }

  // The view: the sheet in front, and what flies about over it
  private compose(): void {
    const f = this.film,
      front = this.canvases[f.front.index];
    const ctx = this.view.getContext("2d");
    if (!ctx) return;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, this.view.width, this.view.height);
    if (front) ctx.drawImage(front, 0, 0);
    if (f.fx.on) {
      const box = this.stage.box,
        k = devicePixelRatio || 1;
      ctx.setTransform((k * box) / 64, 0, 0, (k * box) / 64, k * box * 0.3, k * box * 0.45);
      f.paintFx(ctx);
    } else {
      f.fx.paint = false;
    }
  }

  // How lively Talpy is changed (world.level): quiet or still, no game and no cookie (one out vanishes in a puff, and
  // he digs in where he is; still: at once); still, whatever moved is where it ends, and he holds his mood's look
  levelChanged(): void {
    this.talpy.setPlayful(world.playful);
    if (!world.playful) {
      this.stopGame();
      this.stopCookie();
    }
    if (world.still) this.holdStill();
    else this.film.reset(); // (his pictures drawn again from where he is)
    this.stillDrawn = "";
    this.changed();
  }

  // Still from now on: no move goes on (a dig, a fall, a game's settling, a cookie's puff), nothing in your hand, a
  // chat's pet on its spot, a leaving one gone
  private holdStill(): void {
    for (const t of [this.stride, this.faller, this.popper, this.liftSettler, this.turnSettler, this.fill]) t.stop();
    if (this.held) this.talpy.setHeld(false);
    this.held = this.landing = this.tugging = this.pushing = this.dragging = this.arriving = this.digging = false;
    this.pressedAt = null;
    this.travelTo = -1;
    this.lift = 0;
    this.pop = 1;
    this.settleLift = this.settleTurn = 0;
    this.leftHole.hidden = true;
    if (this.game?.puff) this.game.tick(this.stage.clock.now() + 1000); // (the puff over at once)
    if (!this.lone) this.px = this.homeX;
    this.missed = null;
    if (this.leaving) this.goAway();
  }

  // Talpy still: where it stands, and his mood's look, drawn once for each look (his mood, the size, the screen's
  // pixels, the theme, which way he faces), by a Talpy of its own posed so (his own isn't ticked meanwhile, and
  // carries on from where he was once he moves again): no film, nothing flying about
  private renderStill(): void {
    const s = this.stage,
      ground = this.ground,
      px = Math.round(this.px * 10) / 10;
    this.put(this.sheets, "origin", "transformOrigin", `${s.canvasW / 2}px ${s.floorY - (s.box * 27) / 64}px`);
    this.put(this.sheets, "sheets", "transform", `translate(${px - s.canvasW / 2}px, ${ground - s.floorY}px)`);
    if (this.tag) {
      this.put(this.tag, "tag", "transform", `translate(${px}px, ${ground + (s.box * 6) / 64}px) translateX(-50%)`);
      this.put(this.tag, "tagWidth", "maxWidth", `${s.tagWidth}px`);
    }
    const gw = s.bodyWidth + LARGE,
      gh = s.bodyHeight + LARGE;
    this.put(this.grab, "grab", "transform", `translate(${px - gw / 2}px, ${ground - gh}px)`);
    this.put(this.grab, "cursor", "cursor", this.lone ? "default" : "pointer");
    // (what a game or a cookie left: hidden)
    if (this.playHoles.length) this.renderPlayHoles();
    if (this.gameCanvas) this.renderScored();
    if (this.cookie) this.renderCookie();
    const { w, h } = this.fit();
    const look = `${this.mood},${w}x${h},${s.box},${this.talpy.facingLeft ? "L" : "R"}`;
    if (look === this.stillDrawn) return;
    const ctx = this.begin(this.view);
    if (!ctx) return;
    this.stillDrawn = look;
    const still = this.stillOne ?? (this.stillOne = new Talpy({ colors: this.colors, brain: false }));
    still.setTheme(s.theme());
    still.facingLeft = this.talpy.facingLeft;
    still.holeImage = this.talpy.holeImage;
    still.setMood(this.mood);
    still.pose(); // (his mood's look at once, eyes open: talpy.mjs pose)
    still.draw(ctx, true);
  }

  destroy(): void {
    this.destroyed = true;
    this.stopGame();
    for (const c of this.playHoles) c.remove();
    for (const t of [this.stride, this.faller, this.popper, this.fill]) t.stop();
    for (const t of [this.lookTimer, this.tickleTimer, this.contextTimer, this.usageTimer, this.homing, this.tagTimer]) t.stop();
    for (const el of [this.leftHole, this.cookieShadow, this.cookie, this.sheets, this.tag, this.grab]) el?.remove();
  }
}
