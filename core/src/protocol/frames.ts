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

// Reads the frames out of the bytes as they come, in chunks cut anywhere (in a line, in a character). Each line is
// decoded once whole: a "\n" byte is never part of another character in UTF-8. onError gets why the bytes can't be
// frames (a line over max bytes, found before its end comes; a line that isn't a JSON object; an unknown t; a
// frame without what its t needs), never what the line holds, and nothing is read after it.
export class FrameReader {
  private pieces: Buffer[] = []; // (of the line not ended yet)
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
        if (piece.length) {
          this.pieces.push(piece);
          this.size += piece.length;
        }
        return;
      }
      const line = this.size ? Buffer.concat([...this.pieces, piece], this.size + piece.length) : piece;
      this.pieces = [];
      this.size = 0;
      start = end + 1;
      this.line(line);
    }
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
    this.pieces = [];
    this.size = 0;
    this.onError(why);
  }
}
