// Show Changes of the plan usage bars (src/statuslinePreview.ts), on the vscode stub: VS Code keeps a document it has
// asked a provider for, under its address, and asks again only when the provider says it changed.

import { test } from "node:test";
import * as assert from "node:assert/strict";
import type * as vscode from "vscode";
import * as stub from "./vscode-stub";
import { registerPreview, showChanges } from "../src/statuslinePreview";

test("Show Changes a second time has the diff show the change asked about now, also where the first one is still open", async (t) => {
  let provider: vscode.TextDocumentContentProvider | undefined;
  t.mock.method(stub.workspace, "registerTextDocumentContentProvider", ((_scheme: string, p: vscode.TextDocumentContentProvider) => {
    provider = p;
    return { dispose: () => undefined };
  }) as never);
  registerPreview();
  // the documents as VS Code has them, by address
  const open = new Map<string, string>();
  const read = (uri: vscode.Uri) => void open.set(uri.toString(), provider!.provideTextDocumentContent(uri, undefined as never) as string);
  provider!.onDidChange?.((uri) => {
    if (open.has(uri.toString())) read(uri);
  });
  const shown = async (before: string, after: string): Promise<(string | undefined)[]> => {
    stub.calls.length = 0;
    await showChanges([{ file: "/home/x/.claude/statusline.sh", before, after, why: "the plan usage bars" }]);
    const [, left, right] = stub.calls.find((c) => c.method === "executeCommand")!.args as [string, vscode.Uri, vscode.Uri];
    for (const uri of [left, right]) if (!open.has(uri.toString())) read(uri);
    return [open.get(left.toString()), open.get(right.toString())];
  };
  assert.deepEqual(await shown("echo hi\n", "snippet\necho hi\n"), ["echo hi\n", "snippet\necho hi\n"]);
  assert.deepEqual(await shown("snippet\necho hi\n", "echo hi\n"), ["snippet\necho hi\n", "echo hi\n"], "Remove's, not Set Up's again");
});
