// A chat's name dragged onto VS Code's editor area names its chat as a resource (core/src/shared/chatDrag.ts), which
// the extension's custom editor reads back (vscode/src/chatEditor.ts): the same chat, and nothing else
import assert from "node:assert/strict";
import { test } from "node:test";
import { CHAT_SCHEME, chatOfResource, chatResource } from "../src/shared/chatDrag";

const ID = "b0000000-0000-4000-8000-000000000001";

test("a chat's resource names its chat, on this computer or a host, and reads back as it", () => {
  assert.equal(chatResource("", ID), `${CHAT_SCHEME}:/${ID}.talpychat`);
  assert.equal(chatResource("build server", ID), `${CHAT_SCHEME}:/build%20server/${ID}.talpychat`);
  // (VS Code's URI: its path decoded)
  assert.deepEqual(chatOfResource(`/${ID}.talpychat`), { host: "", id: ID });
  assert.deepEqual(chatOfResource(`/build server/${ID}.talpychat`), { host: "build server", id: ID });
});

test("what isn't a chat's resource names no chat; a chat with no id yet, or a host with a slash, has none", () => {
  for (const path of [`/${ID}`, `/${ID}.txt`, `/a/b/${ID}.talpychat`, "/not-an-id.talpychat", `/${ID.toUpperCase()}.talpychat`, "", "/"])
    assert.equal(chatOfResource(path), null, path);
  assert.equal(chatResource("", ""), null);
  assert.equal(chatResource("", "job-1234"), null);
  assert.equal(chatResource("a/b", ID), null);
});
