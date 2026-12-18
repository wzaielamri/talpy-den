// core/build/agentsSplit.mjs: a bundle of the core's code as two files, the other coding agents' code in the second,
// loaded at the first file's first require() of it, the two sharing one instance of each module; a static import of
// that code from the first file's stops the build. And the budgets of the core's service as install.sh builds it
// (core/esbuild.mjs --service): a start with Claude Code alone parses none of the agents' code (the ACP SDK, zod,
// jsdiff, the registry), and each file stays within its size. The builds run in a folder of the test's own.

import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { pathToFileURL } from "node:url";
import { after, test } from "node:test";

const CORE = path.resolve(__dirname, "..", ".."); // (core/: the tests' bundle is core/out/test)
const temp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "talpy-den-split-")));
after(() => fs.rmSync(temp, { recursive: true, force: true }));

// The split's code and esbuild, loaded as they are (ES modules; never bundled into this test)
type Split = typeof import("../build/agentsSplit.mjs");
const load = <T>(file: string): Promise<T> => import(pathToFileURL(file).href) as Promise<T>;
const split = () => load<Split>(path.join(CORE, "build", "agentsSplit.mjs"));
const esbuild = async () => ((await load<{ default: typeof import("esbuild") }>(path.join(CORE, "node_modules", "esbuild", "lib", "main.js"))).default);

// core/esbuild.mjs's options for the core's service (its common ones and the build's id)
const SERVICE = { absWorkingDir: CORE, bundle: true, logLevel: "warning" as const, legalComments: "none" as const, sourcemap: false, platform: "node" as const,
                  format: "cjs" as const, target: "node18", define: { TALPY_DEN_BUILD: JSON.stringify("test") } };

// The agents' code by its paths: what the first file must never have
const AGENT_CODE = /node_modules\/(@agentclientprotocol\/sdk|zod|diff)\/|core\/src\/agents\/acp\/(?!recordsPath\.ts$)|core\/src\/agents\/(newChat|agentsPage)\.ts$|core\/src\/service\/agentNotices\.ts$/;

test("two files: the agents' code loaded at its first use, never at the first file's load, one instance of each module for both", async () => {
  const { buildSplit, agentsFileOf } = await split();
  const outdir = path.join(temp, "entry");
  await buildSplit(await esbuild(), SERVICE, { entry: "test/support/split/entry.ts", outdir, name: "entry" });
  const agentsFile = path.join(outdir, agentsFileOf("entry"));
  assert.ok(fs.existsSync(agentsFile), agentsFile);
  const entry = require(path.join(outdir, "entry.js")) as typeof import("./support/split/entry");
  const loaded = () => agentsFile in require.cache;
  assert.equal(loaded(), false, "not as the first file loads");
  assert.equal(entry.claudeName(), "Claude");
  assert.equal(loaded(), false, "nor for Claude Code");
  assert.equal(entry.agentName("gemini"), "Gemini CLI", "an agent's name: the registry, from the second file");
  assert.equal(loaded(), true);
  // (the names this file's info.ts was told are those the second file's code reads: one info.ts)
  assert.equal(entry.serverRowName({ id: "s1", name: "Work models" }), "Work models (OpenCode)");
});

test("a static import of the agents' code from the first file's stops the build, naming it", async () => {
  const { buildSplit } = await split();
  await assert.rejects(buildSplit(await esbuild(), { ...SERVICE, logLevel: "silent" }, { entry: "test/support/split/leak.ts", outdir: path.join(temp, "leak"), name: "leak" }),
    /core\/test\/support\/split\/leak\.ts imports the coding agents' code \(core\/src\/agents\/acp\/registry\.ts\) as it loads: require\(\) it where it's first used/);
});

// The budgets: 1.32.0's service bundle was 792,600 bytes, one file; each limit here is its file's size as measured with
// the agents' code split off, plus 10 %
const MAIN_LIMIT = 1_008_000; // (916,386)
const AGENTS_LIMIT = 875_000; // (795,602)

test("the core's service: talpy-den-core.js has none of the agents' code, and each file stays within its budget", async () => {
  const { buildSplit } = await split();
  const outdir = path.join(temp, "service");
  const { main, agents } = await buildSplit(await esbuild(), SERVICE, { entry: "src/service/main.ts", outdir, name: "talpy-den-core" });
  // (the files bundled: not the lookups of the other file's modules, whose names a namespace starts)
  const inputs = (m: typeof main) => Object.keys(m.inputs).filter((k) => !/^[\w-]+:/.test(k)).map((k) => path.resolve(CORE, k).split(path.sep).join("/"));
  assert.deepEqual(inputs(main).filter((f) => AGENT_CODE.test(f)), [], "the agents' code in talpy-den-core.js");
  for (const want of ["node_modules/@agentclientprotocol/sdk/", "node_modules/zod/", "node_modules/diff/", "core/src/agents/acp/registry.json", "core/src/agents/acp/host.ts"]) {
    assert.ok(inputs(agents).some((f) => f.includes(want)), `talpy-den-core-agents.js has ${want}`);
  }
  const size = (name: string) => fs.statSync(path.join(outdir, name)).size;
  assert.ok(size("talpy-den-core.js") <= MAIN_LIMIT, `talpy-den-core.js: ${size("talpy-den-core.js")} bytes, over ${MAIN_LIMIT}`);
  assert.ok(size("talpy-den-core-agents.js") <= AGENTS_LIMIT, `talpy-den-core-agents.js: ${size("talpy-den-core-agents.js")} bytes, over ${AGENTS_LIMIT}`);
});
