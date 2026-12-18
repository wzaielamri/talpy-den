// A first file for core/test/agentsSplit.test.ts whose agents' code (agent/lazy.ts) imports one name of a module of
// this file's and require()s that module for another, which nothing imports: the second file still gets both

import { imported } from "./shared";

export const first = (): number => imported;

export const lazy = (): number[] => (require("./agent/lazy") as typeof import("./agent/lazy")).both();
