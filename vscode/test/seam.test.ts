// The extension reaches the core only through a window's session and its ports (core/src/session.ts,
// ports.ts), and a few plain helpers: never the dashboard, the actions, the accounts, the relay or dictation,
// which are the session's. So whatever runs the session (this process, or the core as a service of its own)
// runs all of it, and VS Code keeps only its own parts.

import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as path from "node:path";
import { test } from "node:test";

// What vscode/src may import from core/src, by module ("shared/*": any in that folder): any of its names, or
// only those listed (client/*: joining the core, the app's too;
// statusline, usageBars: Set Up Claude's Plan Usage Bars on any host, VS Code showing the changes in its diff editor)
const ALLOWED: Record<string, "any" | readonly string[]> = {
  events: "any",
  host: "any",
  ports: "any",
  session: "any",
  settings: "any",
  comparisons: "any",
  terminal: "any",
  statusline: "any",
  usageBars: "any",
  "shared/*": "any",
  "agents/claudeCode/remoteHost": "any",
  "agents/claudeCode/claudePanel": "any",
  "agents/claudeCode/profiles": "any",
  "agents/claudeCode/sshControl": "any",
  "agents/claudeCode/backend": ["runProcess", "attachCommandLine"],
  "agents/claudeCode/worker": ["WorkerPool"],
  // (the window's own coding agents, when it runs the core itself: made at their first use, ended with it)
  "agents/agentHost": ["AcpHost", "agentHostOf"],
  notify: ["noLinks"],
  chatPanes: ["picturesDir", "videosDir"],
  // (a widget's link to a plan or a run: whether it's one of Talpy Den's, in the window's runs folder)
  agentRun: ["markdownLinkFile", "agentRunsRoot"],
  // (a file of the cache read as a plain, small one: a comparison's)
  cacheFile: ["readPlain"],
  // (the commands the session runs, one table for VS Code's commands and the app's command menu)
  "app/commands": ["SESSION_COMMANDS", "USAGE_PAGE"],
  // (what opens outside: the app's one rule for a web link, VS Code's openExternal by it too)
  "app/links": ["safeExternal"],
  // (the dialogs a page draws, New Chat…: the app's own)
  "app/dialogs": ["Dialogs", "DialogTarget"],
  "platform/linux/*": "any",
  "remote/*": "any",
  "protocol/*": "any",
  "client/*": "any",
};

// Each import of core/src in a file: the module (its path in core/src) and the names it takes (null: all of it,
// `import * as`, a default import, require or import())
interface CoreImport { file: string; module: string; names: string[] | null }

const FROM = String.raw`["'](?:\.\.\/)+core\/src\/([^"']+)["']`;
// (a clause holds no quote or semicolon: it never reaches back into the import before it)
const STATIC = new RegExp(String.raw`(?:import|export)\s+(?:type\s+)?([^;"'\x60]*?)\s+from\s+` + FROM, "g");
const BARE = new RegExp(String.raw`(?:import\s*\(\s*|require\s*\(\s*|import\s+)` + FROM, "g");

function coreImports(file: string, text: string): CoreImport[] {
  const found: CoreImport[] = [];
  for (const m of text.matchAll(STATIC)) {
    const clause = m[1].trim();
    const named = /^\{([\s\S]*)\}$/.exec(clause);
    const names = named
      ? named[1].split(",").map((n) => n.trim().replace(/^type\s+/, "").split(/\s+as\s+/)[0]).filter(Boolean)
      : null;
    found.push({ file, module: m[2], names });
  }
  for (const m of text.matchAll(BARE)) found.push({ file, module: m[1], names: null });
  return found;
}

function tsFiles(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? tsFiles(path.join(dir, e.name)) : e.name.endsWith(".ts") ? [path.join(dir, e.name)] : []);
}

function allowed(imp: CoreImport): boolean {
  const rule = ALLOWED[imp.module] ?? ALLOWED[`${path.posix.dirname(imp.module)}/*`];
  if (!rule) return false;
  return rule === "any" || (imp.names !== null && imp.names.every((n) => rule.includes(n)));
}

test("the extension reaches the core only through the session and ports", () => {
  // (the forms an import takes are all read)
  assert.deepEqual(coreImports("x.ts", [
    'import * as vscode from "vscode";',
    'import { a, type B, c as d } from "../../core/src/notify";',
    'import type { E } from "../../core/src/ports";',
    'import * as all from "../../core/src/dashboard";',
    'export { f } from "../../core/src/shared/model";',
    'const g = require("../../core/src/actions");',
    'import "../../core/src/relay";',
  ].join("\n")).map((i) => [i.module, i.names]), [
    ["notify", ["a", "B", "c"]], ["ports", ["E"]], ["dashboard", null], ["shared/model", ["f"]], ["actions", null], ["relay", null],
  ]);

  const imports = tsFiles("src").flatMap((file) => coreImports(file, fs.readFileSync(file, "utf8")));
  assert.ok(imports.some((i) => i.file === path.join("src", "extension.ts") && i.module === "session"), "extension.ts starts a session");
  assert.deepEqual(imports.filter((i) => !allowed(i)).map((i) => `${i.file}: ${i.module} ${i.names?.join(", ") ?? "(all)"}`), []);
  // (in particular: the session's own parts)
  for (const own of ["dashboard", "dashboardPages", "actions", "accounts", "accountSwitch", "relay", "dictation", "windowView", "openRequests"])
    assert.ok(!imports.some((i) => i.module === own), `${own} is the session's`);
});
