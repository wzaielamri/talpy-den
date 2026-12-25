// /proc's word on this process, as if it were a Claude that Ctrl+Z suspended in its terminal while on() says so: the
// shell there has the keys.

import nodeFs from "node:fs";
import type { TestContext } from "node:test";

export function suspended(t: TestContext, on: () => boolean): void {
  const read = nodeFs.readFileSync;
  t.mock.method(nodeFs, "readFileSync", ((file: never, options: never) =>
    on() && String(file) === `/proc/${process.pid}/stat` ? `${process.pid} (claude) T 1 ${process.pid} 7 34816 7 4194304 0` : read(file, options)) as never);
}
