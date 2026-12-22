// The chat menu's ⋯ (webview/components/ChatMenu.tsx) on a page of its own, for the app's test/contextMenu.test.ts (and
// to look at: dev/chatMenuHarness.html, bundle first with node esbuild.mjs --harness). One chat listed twice, as a
// starred chat on the Recent page shown is (its line under Recent chats and its line under ★ Starred chats: the same
// chat by two keys), each line's ⋯ made. The page keeps what it saw in window.chatMenu: how often a ⋯ was drawn
// (`renders`, by Preact's options.diffed) and the acts posted with their ids (`posted`); its answer(id, ok) is the
// core's chatActDone for an act, its setFacts(patch) the status coming in with a change, its dropLine(id) a line gone
// (its chat moved to another list, a filter hiding it).

import "../webview/styles.css";
import { options, render, type VNode } from "preact";
import { useState } from "preact/hooks";
import type { ChatAct, ChatMenuFacts } from "../../core/src/shared/chatMenu";
import { ChatMenuButton } from "../webview/components/ChatMenu";

interface Seen { renders: number; posted: { act: ChatAct; id: number }[]; answer(id: number, ok: boolean): void; setFacts(patch: Partial<ChatMenuFacts>): void;
                dropLine(id: string): void }
const seen: Seen = { renders: 0, posted: [], answer: (id, ok) => window.postMessage({ type: "chatActDone", id, ok }, "*"), setFacts: () => undefined,
                     dropLine: () => undefined };
(window as unknown as { chatMenu: Seen }).chatMenu = seen;
const diffed = options.diffed;
options.diffed = (vnode: VNode) => {
  if (vnode.type === ChatMenuButton) seen.renders++;
  diffed?.(vnode);
};

const facts = (key: string, patch: Partial<ChatMenuFacts>): ChatMenuFacts => ({
  ref: { key, sessionId: "c1", chatId: "c1", profileDir: ".claude", name: "Fix the parser", kind: "chat", pid: null },
  fresh: false, color: null, notify: true, starred: true, keep: "none", kept: null, goOnAt: null,
  place: "Reopen this chat in a terminal (claude --resume)", go: [{ act: "terminal", title: "Reopen this chat in a terminal (claude --resume)" }], clicks: "talpyChat", rename: true, continueWith: "", share: false, moveAccount: false, moveToClaudeCode: false,
  remote: null, remoteCan: false, stop: null, working: false, hide: false, remove: true, ...patch,
});

function Harness() {
  const [patch, setPatch] = useState<Partial<ChatMenuFacts>>({});
  const [gone, setGone] = useState<string[]>([]);
  seen.setFacts = setPatch;
  seen.dropLine = (id) => setGone((was) => [...was, id]);
  const post = (act: ChatAct, id: number) => void seen.posted.push({ act, id });
  return (
    <div>
      <ul>{gone.includes("recent") ? null : <li id="recent">Fix the parser <ChatMenuButton facts={facts(".claude/c1/recent", patch)} where="row" post={post} /></li>}</ul>
      <ul>{gone.includes("starred") ? null : <li id="starred">Fix the parser <ChatMenuButton facts={facts(".claude/c1/starred", patch)} where="row" post={post} /></li>}</ul>
    </div>
  );
}

render(<Harness />, document.getElementById("root")!);
