// A host for a test that runs extension code outside VS Code: a VsCodeHost over the stub (so a test sets its
// settings with stub.overrides), as activate makes one; its settings are settingsOf(host).

import type * as vscode from "vscode";
import { VsCodeHost } from "../src/vscodeHost";
import { settingNames } from "../src/legacySettings";
import * as fs from "node:fs";

const quiet = { info() {}, warn() {}, error() {} } as unknown as vscode.LogOutputChannel;

export const manifest = JSON.parse(fs.readFileSync("package.json", "utf8"));
export const host = new VsCodeHost(quiet, settingNames(manifest));
