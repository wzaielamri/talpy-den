// No page drags anything for VS Code's workbench to take (a chat's name onto the editor area, 1.28.0): a drag that
// starts in a webview never reaches the workbench of its window. Chromium refuses same-page cross-site drags
// (WebContentsViewDragSecurityInfo::IsValidDragTarget, crbug.com/666858) and a webview is a frame of another site
// (vscode-webview://) in the workbench's page, so the editor area shows no drop overlay and opens nothing, whatever
// the drag carries: checked with a real pointer in VS Code 1.149.1 (CDP's Input.dispatchDragEvent skips that check, so
// a check by it passes). A chat opens in an editor tab from its menu, Open in ▸ Editor Tab. Drags within one page (a
// plan's name onto another project, the app's rows into its chat area) are the page's own and stay.
import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import * as path from "node:path";
import { test } from "node:test";

const webview = path.resolve(__dirname, "..", "..", "webview");

function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((f) => {
    const p = path.join(dir, f);
    return statSync(p).isDirectory() ? sources(p) : /\.tsx?$/.test(f) ? [p] : [];
  });
}

test("no page puts in a drag what VS Code's editor area opens (a webview's drag never reaches it)", () => {
  const files = sources(webview);
  assert.ok(files.some((f) => f.endsWith(path.join("components", "SessionRow.tsx"))), "the pages' sources are read");
  const workbenchKinds = /\bsetData\(\s*["'`](ResourceURLs|CodeEditors|CodeFiles|text\/uri-list|application\/vnd\.code\.[\w.-]+)["'`]/i;
  const found = files.filter((f) => workbenchKinds.test(readFileSync(f, "utf8"))).map((f) => path.relative(webview, f));
  assert.deepEqual(found, []);
});

test("a chat's name on the dashboard isn't a drag source (its row and its Recent line)", () => {
  for (const file of ["components/SessionRow.tsx", "components/RecentLine.tsx"]) {
    const src = readFileSync(path.join(webview, file), "utf8");
    const name = /class="link (session|recent)-name"[\s\S]*?>\n/.exec(src);
    assert.ok(name, `${file}: its name's button`);
    assert.doesNotMatch(name[0], /draggable|onDragStart|\{\.\.\./, file);
  }
});
