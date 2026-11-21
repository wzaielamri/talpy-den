import { PassThrough } from "node:stream";
import { Connection } from "../../src/protocol/connection";

// Two ends of one connection over PassThrough streams, as a window and the core are over the socket: what one
// writes the other reads
export function connectionPair(): [Connection, Connection] {
  const oneToTwo = new PassThrough();
  const twoToOne = new PassThrough();
  return [new Connection(twoToOne, oneToTwo), new Connection(oneToTwo, twoToOne)];
}
