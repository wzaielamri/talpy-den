// The files a message to an agent names, as the links it goes with (agents/acp/links.ts)

import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { test } from "node:test";
import { fileLinks } from "../src/agents/acp/links";

test("a file named with @ in the chat's folder is a link, once; another word, a folder, a file outside it: none", async () => {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "talpy-den-links-")));
  const cwd = path.join(root, "app");
  try {
    fs.mkdirSync(path.join(cwd, "src"), { recursive: true });
    for (const f of ["src/app.ts", "src/my notes.md", "README.md", "Makefile", "../secret.txt"]) fs.writeFileSync(path.join(cwd, f), "x");
    fs.symlinkSync(path.join(root, "secret.txt"), path.join(cwd, "out.txt"));
    const named = async (text: string) => (await fileLinks(text, cwd, "")).map((l) => [l.name, l.uri.replace(`file://${cwd}/`, "")]);
    assert.deepEqual(await named('Compare @src/app.ts, (@README.md) and @"src/my notes.md". Then @src/app.ts again.'),
                     [["app.ts", "src/app.ts"], ["README.md", "README.md"], ["my notes.md", "src/my%20notes.md"]]);
    assert.deepEqual(await named(`Ask @someone about @src, @types/node, me@Makefile, @../secret.txt, @${root}/secret.txt and @out.txt`), []);
    assert.deepEqual(await named(`See @${cwd}/README.md`), [["README.md", "README.md"]]);
    // on another machine: the files its folder is known to have
    assert.deepEqual(await fileLinks("See @lib/x.py and @README.md", "/srv/app", "lab", ["lib/x.py"]), [{ uri: "file:///srv/app/lib/x.py", name: "x.py" }]);
    assert.deepEqual(await fileLinks("See @lib/x.py", "", ""), []);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
