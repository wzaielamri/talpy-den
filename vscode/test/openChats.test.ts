// Which rows are chats Talpy Chat has open, and which is the one you're in (webview/util/openChats.ts)
import assert from "node:assert/strict";
import { test } from "node:test";
import type { OpenChat, Session } from "../../core/src/shared/types";
import { openMarkOf } from "../webview/util/openChats";

const chat = (id: string, over: Partial<Session> = {}) => ({ key: id, sessionId: id, chatId: id, profileDir: ".claude", ...over }) as Session;
const opened = (chatId: string, host = "", profileDir = ".claude") => ({ host, chatId, profileDir, key: `${profileDir}/${chatId}/open`, name: chatId, cwd: "", cwdShort: "" }) as OpenChat;

test("a row is marked when Talpy Chat has its chat open, on its machine, and as the one you're in", () => {
  const open = [opened("a"), opened("b", "box"), opened("c", "", "acp:gemini"), opened("d")];
  const mark = (inChat: string | null, s: Session, host?: string) => openMarkOf(open, inChat, s, host);
  assert.deepEqual([mark(null, chat("a")), mark("|a", chat("a")), mark("|d", chat("a"))], ["open", "in", "open"]);
  assert.deepEqual([mark("box|b", chat("b"), "box"), mark("box|b", chat("b")), mark("|a", chat("a"), "box")], ["in", null, null], "the same id on another machine");
  const gemini = chat("c", { profileDir: "acp:gemini", agent: "acp:gemini" });
  assert.deepEqual([mark("|acp:gemini|c", gemini), mark("|acp:gemini|c", chat("c"))], ["in", null], "another agent's, not a Claude chat of its id");
  // (moved to the background: its Talpy Chat has the id it had, for a moment)
  assert.equal(mark("|d", chat("d2", { movedFrom: { id: "d", at: 1 } })), "in");
  assert.equal(openMarkOf(undefined, "|a", chat("a")), null);
});
