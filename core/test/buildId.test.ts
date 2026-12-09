// core/build/buildId.mjs: the build id a window and the core compare in the hello, "<version>+<12 hex>", from
// vscode/package.json's version and a hash of what the core runs (core/src/**/*.ts, package/contents/code/*.py,
// package/contents/ui/*.mjs). Tried on a tree of the test's own in a temp folder, and once on the repository.

import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { test } from "node:test";
import { buildCommit, buildId } from "../build/buildId.mjs";
import { repoPath } from "./support/repo";

test("the build id changes when a core source or a Python file changes, and not otherwise", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "talpy-den-build-"));
  try {
    const files: Record<string, string> = {
      "vscode/package.json": JSON.stringify({ name: "talpy-den", version: "9.8.7" }),
      "core/src/session.ts": "export const session = 1;\n",
      "core/src/protocol/frames.ts": "export const MAX = 2;\n",
      "package/contents/code/talpy_den.py": "print('den')\n",
      "package/contents/code/worker.py": "print('worker')\n",
      "package/contents/ui/ansi.mjs": "export const ansi = 3;\n",
      // not counted: the core's tests and notes, compiled Python, the widget's QML, the extension's own sources
      "core/test/session.test.ts": "test\n",
      "core/src/README.md": "notes\n",
      "package/contents/code/__pycache__/talpy_den.cpython-312.pyc": "compiled\n",
      "package/contents/ui/main.qml": "Item {}\n",
      "vscode/src/extension.ts": "export {};\n",
    };
    const write = (rel: string, text: string) => {
      fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
      fs.writeFileSync(path.join(root, rel), text);
    };
    for (const [rel, text] of Object.entries(files)) write(rel, text);
    const first = buildId(root);
    assert.match(first, /^9\.8\.7\+[0-9a-f]{12}$/);
    assert.equal(buildId(root), first);

    // The same after: a file's time changed, files that aren't counted changed or added
    const later = new Date(Date.now() + 3600_000);
    fs.utimesSync(path.join(root, "core/src/session.ts"), later, later);
    for (const rel of ["core/test/session.test.ts", "core/src/README.md", "package/contents/code/__pycache__/talpy_den.cpython-312.pyc",
      "package/contents/ui/main.qml", "vscode/src/extension.ts"]) {
      write(rel, "changed\n");
    }
    write("core/src/notes.js", "not TypeScript\n");
    assert.equal(buildId(root), first);

    // Another id after each counted change, and the first again once it's undone
    const changes: [string, () => void, () => void][] = [
      ["a core source", () => write("core/src/protocol/frames.ts", "export const MAX = 3;\n"), () => write("core/src/protocol/frames.ts", files["core/src/protocol/frames.ts"])],
      ["a Python file", () => write("package/contents/code/worker.py", "print('worker!')\n"), () => write("package/contents/code/worker.py", files["package/contents/code/worker.py"])],
      ["a page module", () => write("package/contents/ui/ansi.mjs", "export const ansi = 4;\n"), () => write("package/contents/ui/ansi.mjs", files["package/contents/ui/ansi.mjs"])],
      ["a new core source", () => write("core/src/added.ts", ""), () => fs.rmSync(path.join(root, "core/src/added.ts"))],
      ["a new Python file", () => write("package/contents/code/added.py", ""), () => fs.rmSync(path.join(root, "package/contents/code/added.py"))],
      ["a renamed core source", () => fs.renameSync(path.join(root, "core/src/session.ts"), path.join(root, "core/src/session2.ts")),
        () => fs.renameSync(path.join(root, "core/src/session2.ts"), path.join(root, "core/src/session.ts"))],
      ["the version", () => write("vscode/package.json", JSON.stringify({ name: "talpy-den", version: "9.8.8" })), () => write("vscode/package.json", files["vscode/package.json"])],
    ];
    const seen = new Set([first]);
    for (const [what, change, undo] of changes) {
      change();
      const id = buildId(root);
      assert.ok(!seen.has(id), `${what}: ${id}`);
      seen.add(id);
      undo();
      assert.equal(buildId(root), first, `${what} undone`);
    }
    // (moving content from one file to the next is a change too)
    write("core/src/protocol/frames.ts", "export const MAX = 2;\nexport const session = 1;\n");
    write("core/src/session.ts", "");
    assert.ok(!seen.has(buildId(root)));
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }

  // The repository's: its version
  const version = (JSON.parse(fs.readFileSync(repoPath("vscode", "package.json"), "utf8")) as { version: string }).version;
  assert.match(buildId(repoPath()), new RegExp(`^${version.replace(/\./g, "\\.")}\\+[0-9a-f]{12}$`));
});

// About's Commit: the checkout's commit, 12 hex (it tells two builds of the app apart, its pages too, which the build id
// leaves out); none for a tree that isn't a checkout
test("the build's commit is the checkout's, and none outside one", () => {
  assert.match(buildCommit(repoPath()), /^[0-9a-f]{12}$/);
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "talpy-den-commit-"));
  try {
    assert.equal(buildCommit(root), "");
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
