// Copilot CLI's chats that VS Code started (agents/acp/vscodeCopilot.ts): where Copilot's store and VS Code's user data
// folders are, and whether a chat VS Code started is open to VS Code now (its marker there, and an agent host entry whose
// pid runs). Everything here is in a temp folder of the test's own, named by HOME, COPILOT_HOME and XDG_CONFIG_HOME.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { copilotHome, startedInOpenVsCode, vsCodeDataFolders } from "../src/agents/acp/vscodeCopilot";

const root = mkdtempSync(join(tmpdir(), "talpy-den-acp-vscode-"));
after(() => rmSync(root, { recursive: true, force: true }));

const ENTRIES = join("agent-host", "local-endpoint", "entries");

test("Copilot's store and VS Code's user data folders: where their variables say, else under home", () => {
  assert.equal(copilotHome({ HOME: "/home/u" }), "/home/u/.copilot");
  assert.equal(copilotHome({ HOME: "/home/u", COPILOT_HOME: "/data/copilot" }), "/data/copilot");
  assert.equal(copilotHome({ HOME: "/home/u", COPILOT_HOME: "copilot" }), "/home/u/.copilot", "a relative one isn't taken");
  assert.deepEqual(vsCodeDataFolders({ HOME: "/home/u" }), [
    "/home/u/.config/Code", "/home/u/.config/Code - Insiders", "/home/u/.config/VSCodium", "/home/u/.config/Code - OSS",
    "/home/u/.var/app/com.visualstudio.code/config/Code", "/home/u/.var/app/com.visualstudio.code.insiders/config/Code - Insiders",
    "/home/u/.var/app/com.vscodium.codium/config/VSCodium", "/home/u/.var/app/com.visualstudio.code-oss/config/Code - OSS",
  ]);
  assert.equal(vsCodeDataFolders({ HOME: "/home/u", XDG_CONFIG_HOME: "/cfg" })[0], "/cfg/Code");
});

test("a Copilot CLI chat VS Code started is open to VS Code: its marker there, and an agent host entry whose pid runs", async () => {
  const home = join(root, "home");
  const env = { HOME: home, XDG_CONFIG_HOME: join(home, ".config") };
  const marker = (store: string, id: string) => {
    mkdirSync(join(store, "session-state", id), { recursive: true });
    writeFileSync(join(store, "session-state", id, "vscode.metadata.json"), "{}");
  };
  const entry = (folder: string, name: string, body: unknown) => {
    mkdirSync(join(folder, ENTRIES), { recursive: true });
    writeFileSync(join(folder, ENTRIES, name), typeof body === "string" ? body : JSON.stringify(body));
  };
  const ended = spawnSync(process.execPath, ["-e", ""]).pid; // (a process that ran and ended)
  const code = join(home, ".config", "Code");

  // no marker: not VS Code's, whatever runs
  entry(code, "live.json", { pid: process.pid, connectionToken: "example-token" });
  assert.equal(await startedInOpenVsCode("vs-1", env), false);
  marker(join(home, ".copilot"), "vs-1");
  assert.equal(await startedInOpenVsCode("vs-1", env), true);
  rmSync(join(code, ENTRIES, "live.json"));
  // its entries: none that runs
  assert.equal(await startedInOpenVsCode("vs-1", env), false, "no entry");
  entry(code, "ended.json", { pid: ended });
  entry(code, "nested.json", { host: { pid: process.pid } });
  entry(code, "text.json", { pid: String(process.pid) });
  entry(code, "one.json", { pid: 1 });
  entry(code, "broken.json", "{ pid: ");
  entry(code, "notes.txt", JSON.stringify({ pid: process.pid }));
  entry(code, "big.json", JSON.stringify({ pid: process.pid, pad: "x".repeat(70 * 1024) }));
  assert.equal(await startedInOpenVsCode("vs-1", env), false, "an ended pid, one not at the top, not a number, 1, broken, not .json, too big");
  // a Flatpak's that runs
  entry(join(home, ".var", "app", "com.vscodium.codium", "config", "VSCodium"), "live.json", { pid: process.pid });
  assert.equal(await startedInOpenVsCode("vs-1", env), true);
  // Copilot's store where COPILOT_HOME says: the chat's marker there, not in ~/.copilot
  const own = join(root, "copilot-home");
  assert.equal(await startedInOpenVsCode("vs-1", { ...env, COPILOT_HOME: own }), false);
  marker(own, "vs-2");
  assert.equal(await startedInOpenVsCode("vs-2", { ...env, COPILOT_HOME: own }), true);
  // an id that isn't one folder's name: never looked for
  writeFileSync(join(home, ".copilot", "vscode.metadata.json"), "{}");
  for (const id of ["", ".", "..", "../vs-1", "vs-1/..", "a\\b", "a\0b", "x".repeat(256)])
    assert.equal(await startedInOpenVsCode(id, env), false, JSON.stringify(id));
});
