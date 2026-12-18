// A bundle of the core's code built as two files, so a start that uses only Claude Code doesn't parse the other coding
// agents' code: <name>.js, everything but that code, and <name>-agents.js beside it (AGENTS_FILE), the agents' code
// (core/src/agents/acp/**, agents/newChat.ts and agents/agentsPage.ts, service/agentNotices.ts, and the packages only
// they use: the ACP SDK, zod, diff). The first file loads the second the first time its code require()s one of those
// modules (each such require is already where an agent is first used), never at its own load: a static import of one
// from the first file's code stops the build.
//
// The second file is a function of the first file's modules: its code imports theirs (shared/model.ts, settings.ts …)
// through it, so both files share one instance of each (one Map of names, one class for instanceof), not copies.
// What only the agents' code imports is in the second file alone.
//
// Three esbuild passes: the first file as it will be, to learn its modules and which agents' modules it requires; the
// second file, its imports of the first file's modules turned into lookups of the function's argument; the first
// file again, with the loader that hands those modules over. core/esbuild.mjs, app/esbuild.mjs and vscode/esbuild.mjs
// build with it; core/test/agentsSplit.test.ts checks what goes into each file.

import { dirname, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
const SRC = join(ROOT, "core", "src");

/** The second file's name beside the first, <name>.js: <name>-agents.js */
export const agentsFileOf = (name) => `${name}-agents.js`;

/** Whether a module (an absolute path) is the coding agents' code, which goes into the second file */
export function isAgentCode(file) {
  const path = file.split(sep).join("/");
  if (/\/node_modules\/(@agentclientprotocol\/sdk|zod|diff)\//.test(path)) return true;
  const rel = relative(SRC, file).split(sep).join("/");
  if (rel.startsWith("..")) return false;
  // (recordsPath.ts: where the records are, which the dashboard looks for without the agents' code)
  if (rel.startsWith("agents/acp/")) return rel !== "agents/acp/recordsPath.ts";
  return ["agents/newChat.ts", "agents/agentsPage.ts", "service/agentNotices.ts"].includes(rel);
}

// A module's key in both files: its path from the repository's root, with "/"
const keyOf = (file) => relative(ROOT, file).split(sep).join("/");

// An import as esbuild would resolve it without this plugin (undefined: not a file, e.g. a Node module)
async function resolved(build, args) {
  if (args.pluginData?.agentsSplit || args.kind === "entry-point" || args.namespace !== "file") return undefined;
  const r = await build.resolve(args.path, { kind: args.kind, importer: args.importer, resolveDir: args.resolveDir, pluginData: { agentsSplit: true } });
  return r.errors.length || r.external || r.namespace !== "file" ? undefined : r.path;
}

// The first file: an agents' module it requires is a lookup in what the loader got from the second file; shared:
// the modules it hands the second file, each with the names it uses of it or ALL (none in the first pass)
function cut(refs, shared, agentsFile) {
  return {
    name: "agents-split-cut",
    setup(build) {
      build.onResolve({ filter: /.*/ }, async (args) => {
        const file = await resolved(build, args);
        if (!file || !isAgentCode(file)) return undefined;
        if (args.kind !== "require-call") {
          return { errors: [{ text: `${keyOf(args.importer)} imports the coding agents' code (${keyOf(file)}) as it loads: require() it where it's first used` }] };
        }
        refs.add(file);
        return { path: keyOf(file), namespace: "agents-split-ref" };
      });
      build.onLoad({ filter: /.*/, namespace: "agents-split-ref" }, (args) => ({
        contents: `module.exports = require("agents-split:loader")[${JSON.stringify(args.path)}];`, loader: "js", resolveDir: SRC,
      }));
      build.onResolve({ filter: /^agents-split:(loader|link)$/ }, (args) => ({ path: args.path, namespace: "agents-split" }));
      build.onLoad({ filter: /^agents-split:loader$/, namespace: "agents-split" }, () => ({
        contents: `const { modules } = require("agents-split:link");\n`
          + `module.exports = require(require("node:path").join(__dirname, ${JSON.stringify(agentsFile)}))(modules).modules;\n`,
        loader: "js", resolveDir: SRC,
      }));
      build.onLoad({ filter: /^agents-split:link$/, namespace: "agents-split" }, () => {
        // (only the names the second file uses, each a getter, as an import is live: a whole module's namespace would
        // keep every export of it in this file, the pages' code of shared/pane.ts and shared/model.ts too)
        const files = [...shared.keys()].sort();
        const lines = files.map((f, i) => {
          const names = shared.get(f);
          if (names === ALL) return { head: `import * as m${i} from ${JSON.stringify(f)};\n`, value: `m${i}` };
          const list = [...names].sort();
          return {
            head: `import { ${list.map((n, j) => `${n} as m${i}_${j}`).join(", ")} } from ${JSON.stringify(f)};\n`,
            value: `{ ${list.map((n, j) => `get ${JSON.stringify(n)}() { return m${i}_${j}; }`).join(", ")} }`,
          };
        });
        return {
          contents: lines.map((l) => l.head).join("")
            + `export const modules = {${files.map((f, i) => `${JSON.stringify(keyOf(f))}: ${lines[i].value}`).join(", ")}};\n`,
          loader: "js", resolveDir: SRC,
        };
      });
    },
  };
}

// A module the second file uses all of (a require() of it, or its namespace)
const ALL = "*";

// The second file: an import of a module the first file has is a lookup in the function's argument (shared: those
// modules); anything else is bundled. external: the lookups are left as imports of the module's key instead, for an
// ES module build whose imports say which names the second file uses of each (namesUsed)
function link(main, shared, external = false) {
  return {
    name: "agents-split-link",
    setup(build) {
      build.onResolve({ filter: /.*/ }, async (args) => {
        const file = await resolved(build, args);
        if (!file || isAgentCode(file) || !main.has(file)) return undefined;
        shared.add(file);
        return external ? { path: keyOf(file), external: true } : { path: keyOf(file), namespace: "agents-split-shared" };
      });
      build.onLoad({ filter: /.*/, namespace: "agents-split-shared" }, (args) => ({
        contents: `module.exports = __talpyDenCore[${JSON.stringify(args.path)}];`, loader: "js",
      }));
    },
  };
}

// The names an ES module bundle (minified) imports of each external, by key: its imports' names, ALL for a namespace,
// a default with a namespace, or a require()
function namesUsed(code) {
  const used = new Map();
  const add = (key, names) => {
    const had = used.get(key) ?? new Set();
    used.set(key, had === ALL || names === ALL ? ALL : new Set([...had, ...names]));
  };
  for (const m of code.matchAll(/import\s*([^"';]*?)\s*from\s*"([^"]+)"/g)) {
    const [, clause, key] = m;
    const named = /\{([^}]*)\}/.exec(clause);
    if (/\*\s*as\s/.test(clause)) add(key, ALL);
    if (/^[\w$]+\s*(,|$)/.test(clause)) add(key, ["default"]);
    if (named) add(key, named[1].split(",").map((n) => n.trim().split(/\s+as\s+/)[0]).filter(Boolean));
  }
  // (esbuild's __require too)
  for (const m of code.matchAll(/require\("([^"]+)"\)/g)) add(m[1], ALL);
  return used;
}

// The modules a metafile's bundle has, by absolute path (absWorkingDir: the build's)
const inputsOf = (metafile, absWorkingDir) => new Set(Object.keys(metafile.inputs).filter((k) => !k.includes(":") && k !== "<stdin>").map((k) => resolve(absWorkingDir, k)));

/**
 * Builds entry (a path from options.absWorkingDir) as outdir/<name>.js and outdir/<name>-agents.js (see above), with
 * esbuild's options (CommonJS; its own plugins kept); their metafiles, { main, agents }, each an input of the other's
 * at most as a lookup
 */
export async function buildSplit(esbuild, options, { entry, outdir, name }) {
  const agentsFile = agentsFileOf(name);
  const cwd = options.absWorkingDir ?? process.cwd();
  const plugins = options.plugins ?? [];
  const base = { ...options, bundle: true, format: "cjs", metafile: true, outdir: undefined, outfile: undefined, entryPoints: undefined };
  // 1: the first file's modules, and the agents' modules it requires
  const refs = new Set();
  const quiet = { logLevel: options.logLevel === "info" ? "warning" : options.logLevel };
  const first = await esbuild.build({ ...base, ...quiet, write: false, outfile: join(outdir, `${name}.js`), entryPoints: [entry], plugins: [...plugins, cut(refs, new Map(), agentsFile)] });
  const main = inputsOf(first.metafile, cwd);
  // 2: the second file, a function of the first file's modules, after an ES module build of it that says which names
  // of each module it uses
  const listed = [...refs].sort();
  const stdin = {
    contents: listed.map((f, i) => `import * as a${i} from ${JSON.stringify(f)};\n`).join("")
      + `export const modules = {${listed.map((f, i) => `${JSON.stringify(keyOf(f))}: a${i}`).join(", ")}};\n`,
    resolveDir: SRC, sourcefile: "agents-split-entry.js", loader: "js",
  };
  const esm = await esbuild.build({
    ...base, ...quiet, format: "esm", minify: true, write: false, stdin, outfile: join(outdir, agentsFile), plugins: [...plugins, link(main, new Set(), true)],
  });
  const used = namesUsed(esm.outputFiles.find((f) => f.path.endsWith(".js")).text);
  const shared = new Set();
  const agents = await esbuild.build({
    ...base,
    stdin,
    outfile: join(outdir, agentsFile),
    banner: { js: "module.exports = function (__talpyDenCore) {\nconst module = { exports: {} };" },
    footer: { js: "return module.exports;\n};" },
    plugins: [...plugins, link(main, shared)],
  });
  const names = new Map([...shared].map((f) => [f, used.get(keyOf(f)) ?? ALL]));
  // 3: the first file, handing over the modules the second one uses
  const built = await esbuild.build({ ...base, outfile: join(outdir, `${name}.js`), entryPoints: [entry], plugins: [...plugins, cut(new Set(), names, agentsFile)] });
  const leaked = [...inputsOf(built.metafile, cwd)].filter(isAgentCode);
  if (leaked.length) throw new Error(`${name}.js has the coding agents' code: ${leaked.map(keyOf).join(", ")}`);
  return { main: built.metafile, agents: agents.metafile };
}
