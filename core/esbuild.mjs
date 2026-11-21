// Builds the core. --tests bundles test/*.test.ts into out/test for
// `node --test`; --service (the core as a process) comes with the service.
import * as esbuild from "esbuild";
import { readdirSync, rmSync } from "node:fs";
import { fileURLToPath } from "node:url";

// Paths below hold from any cwd
process.chdir(fileURLToPath(new URL(".", import.meta.url)));

if (!process.argv.includes("--tests")) {
  console.error("core/esbuild.mjs: nothing to build yet; use --tests");
  process.exit(1);
}

// The tests build starts clean: a moved or deleted test's old bundle would keep running.
rmSync("out/test", { recursive: true, force: true });
await esbuild.build({
  absWorkingDir: process.cwd(),   // (esbuild reads the cwd when it loads, before the chdir above)
  bundle: true,
  logLevel: "info",
  legalComments: "none",
  sourcemap: false,
  entryPoints: readdirSync("test").filter((f) => f.endsWith(".test.ts")).map((f) => ({ in: `test/${f}`, out: f.replace(/\.ts$/, "") })),
  outdir: "out/test",
  platform: "node",
  format: "cjs",
  target: "node18",
});
