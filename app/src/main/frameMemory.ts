// How much memory the sealed frames of a window's page take, which draw a PDF or an SVG anyone may have made
// (vscode/webview/sealed/make.ts). Chromium gives them a process of their own, one for all of a page's, and no limit but
// one meant for whole pages: up to most of what the computer has. So the app looks, every LOOK_MS while there is one
// (where a look costs more than Linux's /proc does, only while the page says one is at work, else every IDLE_MS), and ends
// that process past MEMORY_MAX: the frames are gone, and the page is told, which says so in their place (framesEnded).
// - MEMORY_MAX: the heaviest honest ones tried took up to 0.9 GB: pages scanned at 600 dpi, a chart of 200,000 dots. Two
//   of them may be drawn at once.
// - Between two looks it can take more: made to take all it can, some 0.5 GB.

import { readFileSync } from "node:fs";
import { app, BrowserWindow, type WebContents, type WebFrameMain } from "electron";

export const MEMORY_MAX = 3 << 29;
const LINUX = process.platform === "linux";
const LOOK_MS = 200;
const IDLE_MS = LINUX ? LOOK_MS : 1000;

// Whether a process may be past it: a look at all the app's (getAppMetrics) takes 6 ms of the processor, this 0.1 ms
function mayBeOver(pid: number): boolean {
  if (!LINUX) return true;
  try {
    return Number(/^VmRSS:\s+(\d+) kB$/m.exec(readFileSync(`/proc/${pid}/status`, "utf8"))?.[1]) * 1024 > MEMORY_MAX;
  } catch {
    return false;   // (gone)
  }
}

// (asked of a page that crashed, or of a window that's closed, Electron throws: a look goes on past it, or it'd be the last)
function there<T>(of: () => T): T | undefined {
  try {
    return of();
  } catch {
    return undefined;
  }
}
const processOf = (frame: WebFrameMain | undefined): number => there(() => frame?.osProcessId) ?? 0;

export class FrameMemory {
  private atWork = false;
  private timer: NodeJS.Timeout | undefined;

  constructor(private readonly contents: WebContents, private readonly ended: () => void, private readonly log: (m: string) => void) {
    contents.on("frame-created", (_event, { frame }) => {
      if (frame && frame !== contents.mainFrame) this.next();
    });
    contents.once("destroyed", () => clearTimeout(this.timer));
  }

  // Whether any of them is at work, as the page says
  draws(on: boolean): void {
    this.atWork = on;
    if (on) this.look();
  }

  private next(): void {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.look(), this.atWork ? LOOK_MS : IDLE_MS);
  }

  // (the processes of its frames that aren't any page's own)
  private processes(): Set<number> {
    const pids = new Set((there(() => this.contents.mainFrame.framesInSubtree) ?? []).map(processOf));
    for (const { webContents: page } of BrowserWindow.getAllWindows()) pids.delete(processOf(there(() => page.mainFrame)));
    pids.delete(0);
    return pids;
  }

  private look(): void {
    clearTimeout(this.timer);
    const pids = this.processes();
    if (!pids.size && !this.atWork) return;
    for (const { pid, type, memory } of [...pids].some(mayBeOver) ? app.getAppMetrics() : []) {
      const bytes = memory.workingSetSize * 1024;
      if (type !== "Tab" || !pids.has(pid) || bytes <= MEMORY_MAX) continue;
      try {
        process.kill(pid, "SIGKILL");
      } catch {
        // (gone already)
      }
      this.log(`What draws PDFs and SVGs in a chat took ${Math.round(bytes / (1 << 20))} MB, more than it may: ended`);
      this.ended();
    }
    this.next();
  }
}
