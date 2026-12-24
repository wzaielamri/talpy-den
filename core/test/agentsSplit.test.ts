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
const AGENT_CODE = /node_modules\/(@agentclientprotocol\/sdk|zod|diff)\/|core\/src\/agents\/acp\/(?!recordsPath\.ts$)|core\/src\/agents\/(newChat|agentsPage)\.ts$|core\/src\/(service\/agentNotices|shared\/demo)\.ts$/;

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

// (the fixture's agents' code: test/support/split/both/agent/, as well as the core's)
test("the agents' code that require()s a module of the first file's gets every name of it, not only those it imports", async () => {
  const { buildSplit, isAgentCode } = await split();
  const outdir = path.join(temp, "both");
  const isAgent = (file: string) => isAgentCode(file) || file.split(path.sep).join("/").includes("/test/support/split/both/agent/");
  await buildSplit(await esbuild(), SERVICE, { entry: "test/support/split/both/entry.ts", outdir, name: "both", isAgent });
  const entry = require(path.join(outdir, "both.js")) as typeof import("./support/split/both/entry");
  assert.equal(entry.first(), 1);
  assert.deepEqual(entry.lazy(), [1, 2]);
});

// A core still running as a newer install puts its files in place: its first file finds the newer second file, which
// refuses it (a throw, as a file that can't be loaded, of its own code: New Chat… says to quit and reopen Talpy Den),
// at every require of the agents' code, then and later; one with no second file at all the same, its own error
test("the second file of another build refuses to load, every time", async () => {
  const { buildSplit, agentsFileOf, OTHER_BUILD } = await split();
  const built = async (build: string) => {
    const outdir = path.join(temp, `build-${build}`);
    await buildSplit(await esbuild(), { ...SERVICE, define: { TALPY_DEN_BUILD: JSON.stringify(build) } }, { entry: "test/support/split/entry.ts", outdir, name: "entry" });
    return outdir;
  };
  const [older, newer] = [await built("older"), await built("newer")];
  fs.copyFileSync(path.join(newer, agentsFileOf("entry")), path.join(older, agentsFileOf("entry")));
  const entry = require(path.join(older, "entry.js")) as typeof import("./support/split/entry");
  assert.equal(entry.claudeName(), "Claude", "Claude Code's code goes on");
  assert.equal(OTHER_BUILD, (await import("../src/actions")).OTHER_BUILD, "the code New Chat… knows");
  const refused = { code: OTHER_BUILD, message: /entry-agents\.js is of another build \(newer\) than entry\.js \(older\)/ };
  assert.throws(() => entry.agentName("gemini"), refused);
  assert.throws(() => entry.agentName("gemini"), refused, "again, not an empty module");
  assert.throws(() => entry.serverRowName({ id: "a".repeat(64), name: "Lab" }), refused, "another of its modules");
  assert.equal(entry.claudeName(), "Claude");
  // (none there: its require's own error, each time)
  const lone = await built("lone");
  fs.rmSync(path.join(lone, agentsFileOf("entry")));
  const gone = require(path.join(lone, "entry.js")) as typeof import("./support/split/entry");
  assert.throws(() => gone.agentName("gemini"), { code: "MODULE_NOT_FOUND" });
  assert.throws(() => gone.agentName("gemini"), { code: "MODULE_NOT_FOUND" });
});

test("a static import of the agents' code from the first file's stops the build, naming it", async () => {
  const { buildSplit } = await split();
  await assert.rejects(buildSplit(await esbuild(), { ...SERVICE, logLevel: "silent" }, { entry: "test/support/split/leak.ts", outdir: path.join(temp, "leak"), name: "leak" }),
    /core\/test\/support\/split\/leak\.ts imports the coding agents' code \(core\/src\/agents\/acp\/registry\.ts\) as it loads: require\(\) it where it's first used/);
});

// The budgets: 1.32.0's service bundle was 792,600 bytes, one file; each limit here is its file's size as measured with
// the agents' code split off, plus 3 % for talpy-den-core.js (every start with Claude Code alone loads it), plus 10 %
// for the agents' file
const MAIN_LIMIT = 1_014_000; // (984,435)
const AGENTS_LIMIT = 1_198_500; // (1,089,416)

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
  // (its modules run as it loads, as one file's do: none wrapped in a function run later, which esbuild makes of a module
  // a require() reaches and of all it imports, and which reads each of them twice)
  const first = fs.readFileSync(path.join(outdir, "talpy-den-core.js"), "utf8");
  assert.deepEqual(first.match(/\bvar init_[\w$]+ = __esm\b/g) ?? [], [], "modules of talpy-den-core.js wrapped to run later");
  const size = (name: string) => fs.statSync(path.join(outdir, name)).size;
  assert.ok(size("talpy-den-core.js") <= MAIN_LIMIT, `talpy-den-core.js: ${size("talpy-den-core.js")} bytes, over ${MAIN_LIMIT}`);
  assert.ok(size("talpy-den-core-agents.js") <= AGENTS_LIMIT, `talpy-den-core-agents.js: ${size("talpy-den-core-agents.js")} bytes, over ${AGENTS_LIMIT}`);
});
