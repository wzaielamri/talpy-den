import { PassThrough, Writable } from "node:stream";
import { Connection } from "../../src/protocol/connection";

// One way of a connection: what's written to output comes out of input a turn later (setImmediate), as bytes
// across the socket do, never within the write. (A PassThrough alone delivers in the write itself: what an end
// does as it sends, before anything arrives, couldn't be told from what the other end's answer did.)
function oneWay(): { input: PassThrough; output: Writable } {
  const input = new PassThrough();
  const output = new Writable({
    write(chunk: Buffer, _encoding, done) {
      setImmediate(() => {
        input.write(chunk);
        done();
      });
    },
    final(done) {
      setImmediate(() => {
        input.end();
        done();
      });
    },
  });
  return { input, output };
}

// Two ends of one connection, as a window and the core are over the socket: what one writes the other reads, a
// turn later
export function connectionPair(): [Connection, Connection] {
  const oneToTwo = oneWay();
  const twoToOne = oneWay();
  return [new Connection(twoToOne.input, oneToTwo.output), new Connection(oneToTwo.input, twoToOne.output)];
}

// A connection pair whose window doesn't hear the core while held: what the core writes waits, in order, and arrives
// once it's let go. The window then answers nothing either, and both ends stay open, as an app that hangs with its
// socket open (a frozen main process reads nothing)
export function holdablePair(): { win: Connection; core: Connection; hold(on: boolean): void } {
  const toWindow = new PassThrough();
  let held: Buffer[] | undefined;
  const coreOut = new Writable({
    write(chunk: Buffer, _encoding, done) {
      setImmediate(() => {
        if (held) held.push(chunk);
        else toWindow.write(chunk);
        done();
      });
    },
    final(done) {
      setImmediate(() => {
        toWindow.end();
        done();
      });
    },
  });
  const twoToOne = oneWay();
  const win = new Connection(toWindow, twoToOne.output);
  const core = new Connection(twoToOne.input, coreOut);
  const hold = (on: boolean) => {
    if (on) {
      held ??= [];
      return;
    }
    const waiting = held ?? [];
    held = undefined;
    for (const chunk of waiting) toWindow.write(chunk);
  };
  return { win, core, hold };
}
