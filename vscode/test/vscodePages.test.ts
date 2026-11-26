// VS Code's own webviews take VS Code's default stylesheet and its theme from VS Code: nothing the extension ships loads
// theme.css (the app's copy of them, for the pages VS Code doesn't show). 3a Task 7's deferred item, from the final
// review (4b): the app's pages.test.ts scans vscode/src alone, so an @import of theme.css in styles.css, which the
// extension bundles into dist/webview-style.css, would have passed. Here the stylesheet the extension bundles is followed
// through its imports, the webview entries are read, and the .vscodeignore whitelist is checked to ship no theme.css.

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import * as path from "node:path";
import { test } from "node:test";

const vscode = path.resolve(__dirname, "..", "..");
const web = path.join(vscode, "webview");

test("nothing VS Code's extension ships loads theme.css", () => {
  const seen = new Set<string>();
  const walk = (file: string) => {
    if (seen.has(file)) return;
    seen.add(file);
    for (const m of readFileSync(file, "utf8").matchAll(/@import\s+(?:url\()?\s*["']([^"']+)["']/g)) {
      const to = path.resolve(path.dirname(file), m[1]);
      assert.notEqual(path.basename(to), "theme.css", `${path.relative(vscode, file)} imports theme.css`);
      walk(to);
    }
  };
  walk(path.join(web, "styles.css"));
  assert.ok(seen.size >= 1);
  for (const entry of ["main.tsx", "chat.tsx", "doc.tsx"]) assert.doesNotMatch(readFileSync(path.join(web, entry), "utf8"), /theme\.css/, entry);
  const shipped = readFileSync(path.join(vscode, ".vscodeignore"), "utf8").split("\n").filter((l) => l.startsWith("!"));
  assert.deepEqual(shipped.filter((l) => /theme\.css|webview\/|\*\*\/\*\.css/.test(l)), [], "the whitelist ships none of the pages' sources");
});
