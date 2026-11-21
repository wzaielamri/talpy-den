// The frames a window and the core send each other: one JSON object per line, UTF-8, "\n" after it.

import type { Hello, Refused, Welcome } from "./hello";

// The most bytes a frame may have (its "\n" aside). Pictures up to jump.py's IMAGE_MAX of 20 MiB are legal, about
// 27 MB as base64 or a data: URL
export const MAX_FRAME = 40 * 1024 * 1024;

// The hello and its answer (hello.ts); a request, its reply (by the request's id) and an event (by method)
export type Frame = Hello | Welcome | Refused
  | { t: "req"; id: number; m: string; p?: unknown }
  | { t: "res"; id: number; ok: true; v?: unknown } | { t: "res"; id: number; ok: false; e: string }
  | { t: "ev"; m: string; p?: unknown };

// A frame's line (JSON escapes a "\n" in a string, so the only one is the last)
export function frame(f: Frame): string {
  return `${JSON.stringify(f)}\n`;
}

// Why max is too small for a frame
export const overLimit = (max: number) => `a frame over the limit of ${max} bytes`;

// A value the other end sent (a method's name, a build), as a log line or an error's reason shows it: cut to max
// characters (60; a refusal's reason, a sentence of such values, 200), since the other end chose its length
export function shown(value: unknown, max = 60): string {
  const text = typeof value === "string" ? value : JSON.stringify(value) ?? String(value);
  return text.length > max ? `${text.slice(0, max)}…` : text;
}

const KEEP_MAX = 64 * 1024; // (a line's buffer bigger than this is let go once the line is read)

// Reads the frames out of the bytes as they come, in chunks cut anywhere (in a line, in a character). Each line is
// decoded once whole: a "\n" byte is never part of another character in UTF-8. onError gets why the bytes can't be
// frames (a line over max bytes, found before its end comes; a line that isn't a JSON object; an unknown t; a
// frame without what its t needs), never what the line holds, and nothing is read after it.
export class FrameReader {
  // The line not ended yet: its first size bytes, in one buffer that doubles as it fills (a Buffer kept per piece
  // cost ~500 bytes for each byte of a line that came a byte at a time); one past KEEP_MAX isn't kept once read
  private buf = Buffer.alloc(0);
  private size = 0;
  private failed = false;

  constructor(
    private readonly onFrame: (f: Frame) => void,
    private readonly onError: (why: string) => void,
    private readonly max = MAX_FRAME,
  ) {}

  push(chunk: Buffer): void {
    let start = 0;
    while (!this.failed) {
      const end = chunk.indexOf(0x0a, start);
      const piece = chunk.subarray(start, end < 0 ? chunk.length : end);
      if (this.size + piece.length > this.max) return this.fail(overLimit(this.max));
      if (end < 0) {
        if (piece.length) this.keep(piece);
        return;
      }
      let line = piece;
      if (this.size) {
        this.keep(piece);
        line = this.buf.subarray(0, this.size);
      }
      this.size = 0;
      start = end + 1;
      this.line(line); // (decoded before anything is kept again: line may be a view of buf)
      if (this.buf.length > KEEP_MAX) this.buf = Buffer.alloc(0);
    }
  }

  private keep(piece: Buffer): void {
    const need = this.size + piece.length;
    if (need > this.buf.length) {
      const grown = Buffer.allocUnsafe(Math.min(this.max, Math.max(need, 2 * this.buf.length, 256)));
      this.buf.copy(grown, 0, 0, this.size);
      this.buf = grown;
    }
    piece.copy(this.buf, this.size);
    this.size = need;
  }

  private line(bytes: Buffer): void {
    let value: unknown;
    try {
      value = JSON.parse(bytes.toString("utf8"));
    } catch {
      return this.fail("a line that isn't a JSON object"); // (JSON.parse's message quotes the line)
    }
    if (typeof value !== "object" || value === null || Array.isArray(value)) return this.fail("a line that isn't a JSON object");
    const f = value as Record<string, unknown>;
    const id = Number.isSafeInteger(f.id);
    const known: Record<string, boolean> = {
      hello: true, welcome: true, refused: true, // (hello.ts looks at what they hold)
      req: id && typeof f.m === "string",
      res: id && (f.ok === true || (f.ok === false && typeof f.e === "string")),
      ev: typeof f.m === "string",
    };
    if (typeof f.t !== "string" || !Object.hasOwn(known, f.t)) {
      return this.fail(typeof f.t === "string" && /^[\w.-]{1,40}$/.test(f.t) ? `a frame of unknown type "${f.t}"` : "a frame of unknown type");
    }
    if (!known[f.t]) return this.fail(`a malformed ${f.t} frame`);
    this.onFrame(value as Frame);
  }

  private fail(why: string): void {
    this.failed = true;
    this.buf = Buffer.alloc(0);
    this.size = 0;
    this.onError(why);
  }
}
