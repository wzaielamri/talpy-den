// Builds the core. --tests bundles test/*.test.ts into out/test for `node --test`, and the core as a process
// (src/service/main.ts) beside them as out/test/talpy-den-core.js, which the service's tests run, and the fake coding
// agent (test/support/fakeAcpAgent.ts) as out/test/fake-acp-agent.js, which the ACP tests run (with a core that exits
// right as it ends one, test/support/coreExits.ts, as out/test/core-exits.js); --service
// bundles that process alone as dist/talpy-den-core.js, what install.sh installs. Either puts the Python backend
// (package/contents/code/*.py, never a __pycache__) in code/ beside the core's bundle: the core finds it there
// (service/main.ts: __dirname/code); and Talpy's poses for the app's desktop notifications
// (package/contents/pets/notify-*.svg) in pets/ beside it.
import * as esbuild from "esbuild";
import { copyFileSync, mkdirSync, readdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { buildSplit } from "./build/agentsSplit.mjs";
import { buildId } from "./build/buildId.mjs";

// Paths below hold from any cwd
process.chdir(fileURLToPath(new URL(".", import.meta.url)));

const tests = process.argv.includes("--tests");
const service = process.argv.includes("--service");
if (!tests && !service) {
  console.error("core/esbuild.mjs: say what to build: --tests, --service");
  process.exit(1);
}

// The build a bundle is (src/protocol/version.ts's BUILD, which the hello compares): "test" for the tests (their
// core too); the service's is buildId("..") (build/buildId.mjs), its version and a hash of its sources.
const buildDefine = (build) => ({ TALPY_DEN_BUILD: JSON.stringify(build) });

const common = {
  absWorkingDir: process.cwd(),   // (esbuild reads the cwd when it loads, before the chdir above)
  bundle: true,
  logLevel: "info",
  legalComments: "none",
  sourcemap: false,
  platform: "node",
  format: "cjs",
  target: "node18",
};

// The core as a process, as outdir/talpy-den-core.js and the other coding agents' code beside it in
// outdir/talpy-den-core-agents.js (build/agentsSplit.mjs: loaded when a window first uses an agent), with the backend
// beside them in outdir/code (made anew: a script removed from the backend doesn't stay)
async function buildCore(outdir, build) {
  await buildSplit(esbuild, { ...common, define: buildDefine(build) }, { entry: "src/service/main.ts", outdir, name: "talpy-den-core" });
  const code = join(outdir, "code");
  rmSync(code, { recursive: true, force: true });
  mkdirSync(code, { recursive: true });
  const backend = join("..", "package", "contents", "code");
  for (const entry of readdirSync(backend, { withFileTypes: true })) {
    if (entry.isFile() && entry.name.endsWith(".py")) copyFileSync(join(backend, entry.name), join(code, entry.name));
  }
  poses(outdir);
}

// Talpy's poses for the app's desktop notifications (package/contents/pets/notify-*.svg) in outdir/pets, made anew: the
// core finds them beside its code (notify.ts poseIcon: codeDir/../pets)
function poses(outdir) {
  const pets = join(outdir, "pets");
  rmSync(pets, { recursive: true, force: true });
  mkdirSync(pets, { recursive: true });
  const from = join("..", "package", "contents", "pets");
  for (const name of readdirSync(from).filter((f) => /^notify-[a-z]+\.svg$/.test(f))) copyFileSync(join(from, name), join(pets, name));
}

if (tests) {
  // The tests build starts clean: a moved or deleted test's old bundle would keep running.
  rmSync("out/test", { recursive: true, force: true });
  await esbuild.build({
    ...common,
    define: buildDefine("test"),
    entryPoints: readdirSync("test").filter((f) => f.endsWith(".test.ts")).map((f) => ({ in: `test/${f}`, out: f.replace(/\.ts$/, "") })),
    outdir: "out/test",
  });
  // The fake coding agent the ACP tests run (node out/test/fake-acp-agent.js), a core that exits right as it ends
  // one (out/test/core-exits.js), and one that writes down agents left while another does (out/test/left-writer.js)
  await esbuild.build({
    ...common,
    define: buildDefine("test"),
    entryPoints: { "fake-acp-agent": "test/support/fakeAcpAgent.ts", "core-exits": "test/support/coreExits.ts", "left-writer": "test/support/leftWriter.ts" },
    outdir: "out/test",
  });
  await buildCore("out/test", "test");
}

if (service) await buildCore("dist", buildId(".."));
