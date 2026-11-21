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
