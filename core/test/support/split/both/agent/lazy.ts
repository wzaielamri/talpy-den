// The agents' code of core/test/agentsSplit.test.ts's fixture: one name of the first file's module imported, another
// read through a require() of it

import { imported } from "../shared";

export function both(): number[] {
  const shared = require("../shared") as typeof import("../shared");
  return [imported, shared.required];
}
