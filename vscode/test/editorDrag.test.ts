// A chat's name on VS Code's dashboard drags onto the editor area (webview/util/chat.ts editorDrag): the drag names its
// chat as the resource the extension's editor opens, in the one kind VS Code's editor area takes (ResourceURLs), with
// VS Code's label; a chat with no id yet doesn't drag
import assert from "node:assert/strict";
import { test } from "node:test";
import { chatOfResource } from "../../core/src/shared/chatDrag";
import type { ChatRef } from "../../core/src/shared/types";
import { editorDrag, editorDragHint } from "../webview/util/chat";

const ID = "b0000000-0000-4000-8000-000000000001";

test("a chat's name drags its chat onto the editor area, as a resource, with VS Code's label", () => {
  const chat = { host: "build-server", key: "k", sessionId: ID, chatId: ID, profileDir: ".claude", name: "Fix the parser" } as ChatRef;
  const drag = editorDrag(chat);
  assert.equal(drag.draggable, true);
  const data = new Map<string, string>();
  const image: { label?: { className: string; textContent: string; removed: boolean }; x?: number; y?: number } = {};
  const dataTransfer = {
    effectAllowed: "",
    setData: (kind: string, value: string) => void data.set(kind, value),
    setDragImage: (label: never, x: number, y: number) => Object.assign(image, { label, x, y }),
  };
  const body: unknown[] = [];
  const g = globalThis as { document?: unknown };
  g.document = {
    createElement: () => ({ className: "", textContent: "", removed: false, remove() { this.removed = true; } }),
    body: { appendChild: (el: unknown) => void body.push(el) },
  };
  try {
    drag.onDragStart!({ dataTransfer } as unknown as DragEvent);
  } finally {
    delete g.document;
  }
  assert.deepEqual([...data.keys()], ["ResourceURLs"], "not text/uri-list: a text editor would take it as text");
  const [resource] = JSON.parse(data.get("ResourceURLs")!) as string[];
  assert.deepEqual(chatOfResource(decodeURIComponent(resource.slice("talpychat:".length))), { host: "build-server", id: ID });
  assert.equal(dataTransfer.effectAllowed, "copyMove");
  assert.deepEqual([image.label?.className, image.label?.textContent, image.x, image.y], ["area-drag-label", "Fix the parser", -10, -10]);
  assert.equal(body.length, 1);
  assert.match(editorDragHint(chat), /Drag it to the editor area/);

  const fresh = { key: "new", sessionId: "", profileDir: ".claude", name: "New chat" } as ChatRef;
  assert.deepEqual([editorDrag(fresh), editorDragHint(fresh)], [{}, ""], "a chat with no id yet");
});
