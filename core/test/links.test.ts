// The one rule for what the app opens in the browser (core/src/app/links.ts): AppHost.openExternal goes by it, and
// the app's shell does too before shell.openExternal (a link clicked on a page, a window a page asks for).

import assert from "node:assert/strict";
import { test } from "node:test";
import { safeExternal } from "../src/app/links";

test("safeExternal takes http and https only", () => {
  for (const url of ["javascript:alert(1)", "file:///etc/passwd", "vscode://x", "data:text/html,x", "talpy://ui/x", "/rel", "http:/x", "https://"])
    assert.equal(safeExternal(url), null, url);
  assert.equal(safeExternal("HTTPS://Example.com/a"), "https://example.com/a", "as new URL gives it");
  assert.equal(safeExternal("http://localhost:3000/x?y=1#z"), "http://localhost:3000/x?y=1#z");
  // (a scheme's slashes as the parser would forgive them, or none: not a link with a host as written)
  for (const url of ["https:\\\\evil.example/x", "https:evil.example", " https://example.com", "", "https:///x"])
    assert.equal(safeExternal(url), null, JSON.stringify(url));
});
