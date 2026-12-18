// Types for agentsSplit.mjs, for the tests (TypeScript)

import type * as esbuild from "esbuild";

export function agentsFileOf(name: string): string;
export const OTHER_BUILD: string;
export function isAgentCode(file: string): boolean;
export function buildSplit(esbuild: typeof import("esbuild"), options: esbuild.BuildOptions, where: { entry: string; outdir: string; name: string; isAgent?: (file: string) => boolean }): Promise<{ main: esbuild.Metafile; agents: esbuild.Metafile }>;
