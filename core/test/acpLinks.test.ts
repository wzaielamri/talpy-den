// The files a message to an agent names, as the links it goes with (agents/acp/links.ts)

import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { test } from "node:test";
import { fileLinks, LINK_BYTES, LINKS_MAX } from "../src/agents/acp/links";
import { withoutLinks } from "../src/agents/acp/linksBack";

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
    // (one an agent could fill the chat's context with goes by its name alone)
    fs.writeFileSync(path.join(cwd, "server.log"), "x".repeat(LINK_BYTES + 1));
    fs.writeFileSync(path.join(cwd, "data.csv"), "x".repeat(LINK_BYTES));
    assert.deepEqual(await named("Why does @server.log show timeouts, not @data.csv?"), [["data.csv", "data.csv"]]);
    // on another machine: the files its folder is known to have
    assert.deepEqual(await fileLinks("See @lib/x.py and @README.md", "/srv/app", "lab", ["lib/x.py"]), [{ uri: "file:///srv/app/lib/x.py", name: "x.py" }]);
    assert.deepEqual(await fileLinks("See @lib/x.py", "", ""), []);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// The links as agents give them back with a message they repeat or replay, in the text each makes of them: as the core
// writes an address (parentheses and brackets as they are, the rest encoded), none of it is added to your words
const READ = "\n--- Content from referenced files ---";
const BACK: Record<string, (links: { uri: string; name: string }[], cwd: string) => string[]> = {
  "Codex, a part each": (links) => links.map((l) => `[@${l.name}](${l.uri})`),
  "one part": (links) => [links.map((l) => `[@${l.name}](${l.uri})`).join("")],
  "Kimi Code": (links) => links.map((l) => decodeURIComponent(l.uri.slice(7))),
  goose: (links) => links.map((l) => `\n\n# ${decodeURIComponent(l.uri.slice(7))}\n\`\`\`\n# /x\n\`\`\`\nits text\n\n\`\`\``),
  pi: (links) => [links.map((l) => `\n[Context] ${l.uri}`).join("")],
  "Gemini CLI, not read": (links) => [links.map((l) => ` @${l.uri.slice(7)}`).join("")],
  "Gemini CLI": (links) => [links.map((l) => ` @${l.uri.slice(7)}`).join("") + READ + links.map((l) => `\nContent from @${l.uri.slice(7)}:\nits text${READ}\nContent from @/w/x:\n`).join("")],
};

test("the links a message went with, given back as text: your words alone, in a part of their own or in one with them", async () => {
  const cwd = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "talpy-den-links-")));
  try {
    const names = ["src/app.ts", "app/(auth)/page.tsx", "app/[id].tsx", "notes (1).md", "é/50%20#1.ts"];
    for (const f of names) (fs.mkdirSync(path.dirname(path.join(cwd, f)), { recursive: true }), fs.writeFileSync(path.join(cwd, f), "x"));
    const messages = [...names, names.join('" and @"')].map((f) => `Explain @"${f}", please`);
    messages.push("Explain @app/[id].tsx (or @app/(auth)/page.tsx)", `Compare @src/app.ts with @${cwd}/src/app.ts`, `Is @src/app.ts like @/not/there.ts`, `Say [@app.ts](file:///other/app.ts) to @src/app.ts`);
    for (const words of messages) {
      const links = await fileLinks(words, cwd, "");
      assert.ok(links.length, words);
      for (const [who, back] of Object.entries(BACK)) {
        const parts = back(links, cwd);
        assert.deepEqual(parts.map((p) => withoutLinks(p, words, cwd)), parts.map(() => ""), `${who}: ${words}`);
        if (!/^(Kimi|goose)/.test(who)) assert.equal(withoutLinks(words + parts.join(""), "", cwd), words, `${who}, in one: ${words}`);
      }
    }
  } finally {
    fs.rmSync(cwd, { recursive: true, force: true });
  }
});

test("what looks like a link given back but isn't one of your message's stays, as you typed it", () => {
  for (const typed of ["[@b.ts](file:///w/b.ts)", "[@c.ts](file:///w/a.ts)", "See /w/a.ts", "/w/b.ts", "@/w/b.ts", "# /w/a.ts\n```\nx", "\n[Context] file:///w/b.ts", "See @/w/a.ts", "Fix @a.ts [Context] file:///w/a.ts",
                       `Fix @a.ts${READ}\nContent from @b.ts:\nx`, `What does "${READ}" mean?`, "Read @a.ts [@a.ts](https://example.org/a.ts) ", "file:///w/%zz @/w/%zz", " \n"])
    assert.equal(withoutLinks(typed, "", "/w"), typed);
  for (const typed of ["[@b.ts](file:///w/b.ts)", "and @/w/b.ts", "/w/b.ts", "/w/a.ts is it"]) assert.equal(withoutLinks(typed, "See @a.ts", "/w"), typed);
  // (all a message can go with; a name that leads elsewhere in the folder first)
  const names = Array.from({ length: LINKS_MAX }, (_, i) => `f${i}.ts`), many = `See ${names.map((n) => `@./lib/../${n}`).join(" ")}`;
  assert.equal(withoutLinks(many + names.map((n) => ` @/w/${n}`).join(""), "", "/w"), many);
  // (one named in the terminal, where the agent adds no link)
  assert.equal(withoutLinks(`Fix @a.ts now${READ}\nContent from @a.ts:\nx`, "", "/w"), "Fix @a.ts now");
});

// An agent's text can be made to take long: each of these took seconds, or grew with the square of its length
test("however odd a message is, its links are read in a moment", () => {
  const odd = [`@${".".repeat(65000)}x`, "@x ".repeat(21600), "[@a](file:///w/a)".repeat(3800), "](file://".repeat(7000) + ")", " @/w/a(1)".repeat(7000), `${READ}\nContent from @`.repeat(1200), " ".repeat(65000) + "@/"];
  const start = performance.now();
  for (const text of odd) {
    withoutLinks(text, "see @a", "/w");
    for (let i = 0; i < 200; i++) withoutLinks("[@y](file:///w/y)", text, "/w");
  }
  assert.ok(performance.now() - start < 1000, `${performance.now() - start} ms`);
});
