// The app's update check (the plan's release 4, item 4): 2.0's rpm and deb are files on the GitHub release, with no
// repository to bring a new version, so the app tells you of one if you want it to. Its first start asks (firstStart.ts,
// "New versions"), and the setting updateCheck says it from then on: off, its default, means never, not one request.
// Only the installed app looks (the rpm's or the deb's /opt/talpy-den/talpy-den: a checkout is updated with git). While
// it's on:
// - At most once a day it asks GitHub's API for the repository's latest release (LATEST): one GET with nothing about you
//   or this computer in it (no cookie, its User-Agent "talpy-den", which GitHub's API asks for). The request is the
//   app's (app/src/main/updates.ts: a session of its own, which reaches that URL alone); here it's fetch's, so a test
//   gives its own. A minute after the app starts, then each hour, it looks whether a day has passed since the last
//   answer (the state's app.updateCheck.at); a look that fails (offline, GitHub down) is tried again an hour later.
// - A newer version (the release's tag vX.Y.Z, not a draft or a pre-release, above this build's) is said once (the
//   state's app.updateCheck.told), as a message of the app's (a toast in the focused window, else a desktop
//   notification), with Open the Release Page: its page on GitHub, made from the version, never a URL from the answer.
// Turned off while it asks, the request is cut short and nothing is said.

import type { Disposable, Event } from "../events";
import type { HostServices, HostSettings } from "../host";
import { noLinks } from "../notify";
import { BUILD } from "../protocol/version";

const REPO = "wzaielamri/talpy-den";
export const LATEST = `https://api.github.com/repos/${REPO}/releases/latest`;
export const releasePage = (version: string): string => `https://github.com/${REPO}/releases/tag/v${version}`;
export const UPDATE_CHECK_KEY = "app.updateCheck";
export const OPEN_RELEASE = "Open the Release Page";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const TIMEOUT = 15_000; // (the request's, its answer read whole)
export const MOST = 1 << 20; // (the answer's bytes at most: a release's JSON is some kilobytes)

// fetch's shape (the app's session's, Node's in a test)
export type Fetch = (url: string, init: RequestInit) => Promise<Response>;

// "1.24.2" as its three numbers; null: not a version of Talpy Den's tags
function numbers(version: string): number[] | null {
  const m = /^(\d{1,9})\.(\d{1,9})\.(\d{1,9})$/.exec(version);
  return m ? m.slice(1).map(Number) : null;
}

// Whether version a comes after b (each X.Y.Z; one that isn't comes after nothing)
export function isNewer(a: string, b: string): boolean {
  const x = numbers(a);
  const y = numbers(b);
  if (!x || !y) return false;
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] > y[i];
  return false;
}

// The version a release of GitHub's API names (its tag_name vX.Y.Z, as release.yml tags them), or null: a draft, a
// pre-release, a tag of another shape, or no release at all
export function latestOf(answer: unknown): string | null {
  if (!answer || typeof answer !== "object" || Array.isArray(answer)) return null;
  const { tag_name: tag, draft, prerelease } = answer as Record<string, unknown>;
  if (draft === true || prerelease === true || typeof tag !== "string" || !tag.startsWith("v")) return null;
  return numbers(tag.slice(1)) ? tag.slice(1) : null;
}

// A response's body as text, MOST bytes at most (more: an error, and the rest isn't read)
export async function readAtMost(response: Response, most: number): Promise<string> {
  if (!response.body) return "";
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > most) {
      await reader.cancel().catch(() => undefined);
      throw new Error(`the answer is over ${most} bytes`);
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks).toString("utf8");
}

// GitHub's latest release's version (null: it names none), read once: no redirect followed, no cookie sent (the app's
// session keeps none, and no cache: updates.ts); cut short by stop, or after TIMEOUT. Throws when it fails
export async function lookUp(fetch: Fetch, stop?: AbortSignal): Promise<string | null> {
  const timeout = AbortSignal.timeout(TIMEOUT);
  const response = await fetch(LATEST, {
    method: "GET",
    headers: { accept: "application/vnd.github+json", "user-agent": "talpy-den" },
    redirect: "error",
    credentials: "omit",
    referrerPolicy: "no-referrer",
    signal: stop ? AbortSignal.any([stop, timeout]) : timeout,
  });
  if (response.status !== 200) {
    await response.body?.cancel().catch(() => undefined);
    throw new Error(`GitHub answered ${response.status}`);
  }
  return latestOf(JSON.parse(await readAtMost(response, MOST)));
}

// What a look did (UpdateCheck.look's answer, for the tests and the log)
export type Looked = "off" | "notDue" | "failed" | "none" | "current" | "told" | "newer";

// The state's app.updateCheck: when GitHub last answered (ms), and the version last said
interface Kept { at?: number; told?: string }

// (the app's SettingsFile: broken while settings.json can't be read, which then reads as the defaults; onDidChangeFile
// once it's fixed)
type FollowedSettings = Pick<HostSettings, "get" | "onDidChange"> & { readonly broken?: string | null; readonly onDidChangeFile?: Event<void> };

export interface UpdateCheckDeps {
  settings: FollowedSettings; // the app's: updateCheck, followed as it changes
  state: Pick<HostServices["state"], "get" | "update">;
  host: Pick<HostServices, "message" | "openExternal">;
  fetch: Fetch;
  installed: boolean; // the installed app (firstStart.ts installedApp): a checkout never looks
  log: (level: "info" | "warn", m: string) => void;
  current?: string; // this build's version (BUILD's, by default)
  now?: () => number;
}

export class UpdateCheck implements Disposable {
  private on = false;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private asking: AbortController | undefined;
  private readonly subs: Disposable[];
  private readonly current: string;
  private readonly now: () => number;

  constructor(private readonly d: UpdateCheckDeps) {
    this.current = d.current ?? BUILD.split("+")[0];
    this.now = d.now ?? Date.now;
    // (any change, and the file fixed: what it says then)
    this.subs = [d.settings.onDidChange(() => this.follow()), ...(d.settings.onDidChangeFile ? [d.settings.onDidChangeFile(() => this.follow())] : [])];
    this.follow();
  }

  // (a broken settings file reads as the defaults: off, so nothing asks GitHub while it's broken)
  private wanted(): boolean {
    return this.d.installed && this.d.settings.get<unknown>("updateCheck", false) === true;
  }

  // On: a look a minute from now, then each hour; off: none, and one asking is cut short. A settings file saved broken
  // changes nothing till it's fixed, as the settings page's banner says (a look meanwhile reads it off, and asks nothing)
  private follow(): void {
    if (this.d.settings.broken) return;
    const on = this.wanted();
    if (on === this.on) return;
    this.on = on;
    this.stop();
    if (on) this.after(MINUTE);
  }

  private after(ms: number): void {
    this.timer = setTimeout(() => {
      this.timer = undefined;
      void this.look().finally(() => {
        if (this.on && !this.timer) this.after(HOUR);
      });
    }, ms);
    this.timer.unref?.();
  }

  private stop(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = undefined;
    this.asking?.abort();
    this.asking = undefined;
  }

  private kept(): Kept {
    const v = this.d.state.get<unknown>(UPDATE_CHECK_KEY, undefined);
    if (!v || typeof v !== "object") return {};
    const { at, told } = v as Record<string, unknown>;
    return { ...(typeof at === "number" && Number.isFinite(at) ? { at } : {}), ...(typeof told === "string" ? { told } : {}) };
  }

  private async keep(change: Kept): Promise<void> {
    try {
      await this.d.state.update(UPDATE_CHECK_KEY, { ...this.kept(), ...change });
    } catch (error) {
      this.d.log("warn", `Update check: the state wasn't written: ${(error as Error).message}`);
    }
  }

  // One look: GitHub asked when it's on and a day has passed since its last answer (or the clock went back past it)
  async look(): Promise<Looked> {
    if (!this.wanted()) return "off";
    const { at } = this.kept();
    const now = this.now();
    if (at !== undefined && now >= at && now - at < DAY) return "notDue";
    if (this.asking) return "notDue"; // (one asks already)
    const asking = new AbortController();
    this.asking = asking;
    let latest: string | null;
    try {
      latest = await lookUp(this.d.fetch, asking.signal);
    } catch (error) {
      if (!asking.signal.aborted) this.d.log("warn", `Update check: GitHub's latest release couldn't be read (${(error as Error).message}); it tries again in an hour`);
      return asking.signal.aborted ? "off" : "failed";
    } finally {
      if (this.asking === asking) this.asking = undefined;
    }
    if (asking.signal.aborted || !this.wanted()) return "off"; // (turned off as it answered: nothing kept, nothing said)
    await this.keep({ at: this.now() });
    if (latest === null) {
      this.d.log("info", "Update check: GitHub names no release of Talpy Den");
      return "none";
    }
    if (!isNewer(latest, this.current)) {
      this.d.log("info", `Update check: the latest release is ${latest}, and this is ${this.current}: nothing newer`);
      return "current";
    }
    if (this.kept().told === latest) return "told";
    await this.keep({ told: latest });
    this.d.log("info", `Update check: Talpy Den ${latest} is out (this is ${this.current})`);
    const version = latest;
    // (its versions are numbers alone, latestOf's, but every message with words put in goes through noLinks)
    void this.d.host.message("info", noLinks(`Talpy Den ${version} is out (this is ${this.current}).`), {}, OPEN_RELEASE).then(
      (answer) => (answer === OPEN_RELEASE ? this.d.host.openExternal(releasePage(version)) : undefined),
    ).catch((error: Error) => this.d.log("warn", `Update check: the release page wasn't opened: ${error.message}`));
    return "newer";
  }

  dispose(): void {
    this.on = false;
    this.stop();
    for (const s of this.subs) s.dispose();
  }
}
