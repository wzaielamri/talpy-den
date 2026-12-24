// What each agent last said its chats can start with, kept for New Chat and Settings → Agents (acp/options.ts): a model
// server's models whole and once for every machine, the file written only for a change

import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { after, test } from "node:test";
import type { AcpAgentId } from "../src/agents";
import { configOptionsOf, MODELS_MAX } from "../src/agents/acp/chat";
import { KeptOptions, modelValue, OPTIONS_FILE, ownModels } from "../src/agents/acp/options";

const root = fs.mkdtempSync(path.join(os.tmpdir(), "talpy-den-acp-options-"));
after(() => fs.rmSync(root, { recursive: true, force: true }));

const SERVER = `acp:server-${"5".repeat(64)}` as AcpAgentId;
const names = (n: number) => Array.from({ length: n }, (_, i) => `vendor/model-${i}`);
// (what OpenCode says a server's chat has, its models as it names them)
const said = (models: string[], ...more: unknown[]) => configOptionsOf([
  { id: "model", name: "Model", category: "model", type: "select", currentValue: modelValue(SERVER, models[0]), options: models.map((m) => ({ value: modelValue(SERVER, m), name: m })) }, ...more]);
const EFFORT = { id: "effort", name: "Effort", category: "thought_level", type: "select", currentValue: "high", options: [{ value: "high", name: "High" }] };

test("a server's long model list: all of it, up to 1,000, as its list is read and as a chat says it; other lists stay at 200", () => {
  const dir = path.join(root, "long");
  const kept = new KeptOptions(dir);
  kept.noteModels(SERVER, names(1200));
  assert.equal(MODELS_MAX, 1000);
  const models = () => kept.of("", SERVER).models.map((c) => [c.value, c.label]);
  assert.deepEqual([models().length, models()[0], models().at(-1)], [1001, ["", "Default model"], ["vendor/model-999", "vendor/model-999"]]);
  assert.ok(fs.statSync(path.join(dir, OPTIONS_FILE)).size < 80_000, "small: read and written as chats start");
  kept.note("", SERVER, said(names(343), { ...EFFORT, options: names(300).map((value) => ({ value, name: value })), currentValue: "vendor/model-0" }), true);
  assert.deepEqual([models().length, models().at(-1)?.[0], kept.of("", SERVER).efforts.length], [344, "vendor/model-342", 201]);
});

test("a server's models are the newest said, on whatever machine; its efforts and modes each machine's own", () => {
  let now = 1_800_000_000_000;
  const kept = new KeptOptions(path.join(root, "machines"), undefined, () => now++);
  kept.note("lab", SERVER, said(["old-1", "old-2"], EFFORT), true);
  kept.noteModels(SERVER, ["old-1", "new-3"]);
  for (const m of ["", "lab", "box"]) assert.deepEqual(kept.of(m, SERVER).models.map((c) => c.value), ["", "old-1", "new-3"], m);
  assert.deepEqual(["", "lab"].map((m) => kept.of(m, SERVER).efforts.length), [0, 2]);
  assert.deepEqual(kept.of("lab", "acp:gemini").models, [], "another agent's: each machine's own");
});

test("the file is written only when what an agent offers changed, whichever process said it before", () => {
  const dir = path.join(root, "same");
  const file = path.join(dir, OPTIONS_FILE);
  new KeptOptions(dir).note("lab", SERVER, said(["a", "b"], EFFORT), true);
  const stamp = () => fs.statSync(file, { bigint: true }).ino;
  const was = stamp();
  const later = new KeptOptions(dir);
  later.note("lab", SERVER, said(["a", "b"], EFFORT), true);
  later.noteModels(SERVER, ["a", "b"]);
  assert.equal(stamp(), was, "said again: not written");
  later.noteModels(SERVER, ["a", "c"]);
  assert.notEqual(stamp(), was);
  assert.deepEqual(later.of("lab", SERVER).models.map((c) => c.value), ["", "a", "c"]);
});

test("an agent removed, or a host taken off the list: its entries go; said again after that, kept again", () => {
  const dir = path.join(root, "forget");
  const [kept, other] = [new KeptOptions(dir), new KeptOptions(dir)]; // (the app's, and VS Code's)
  const GOOSE = "acp:goose" as AcpAgentId;
  const goose = configOptionsOf([EFFORT]);
  const entries = () => Object.keys(JSON.parse(fs.readFileSync(path.join(dir, OPTIONS_FILE), "utf8"))).sort();
  for (const m of ["", "lab", "docker:web@lab"]) kept.note(m, GOOSE, goose, true);
  kept.note("lab", SERVER, said(["m"], EFFORT), true);
  const server = SERVER.slice("acp:".length);
  assert.deepEqual(entries(), ["goose\t", "goose\tdocker:web@lab", "goose\tlab", `${server}\t`, `${server}\tlab`]);
  other.forgetMachine("lab");
  assert.deepEqual(entries(), ["goose\t", "goose\tdocker:web@lab", `${server}\t`]);
  other.forget([SERVER]);
  assert.deepEqual(entries(), ["goose\t", "goose\tdocker:web@lab"]);
  kept.note("lab", GOOSE, goose, true);
  assert.deepEqual(kept.of("lab", GOOSE).efforts.map((c) => c.value), ["", "high"], "the host is back: its next chat says it anew");
  const none = new KeptOptions(path.join(root, "nothing"));
  none.forget([GOOSE]);
  assert.equal(fs.existsSync(path.join(root, "nothing")), false, "nothing kept: nothing written");
});

test("a server's agent's models: the server's alone; one it's set to stays while none of them is listed yet; other agents' as they are", () => {
  const list = (value: string, ...values: string[]) => configOptionsOf([
    { id: "model", name: "Model", category: "model", type: "select", currentValue: value, options: values.map((v) => ({ value: v, name: v })) }, EFFORT]);
  const [one, two] = ["a", "b"].map((m) => modelValue(SERVER, m));
  const shown = (agent: AcpAgentId, config: ReturnType<typeof list>) => ownModels(agent, config).map((o) => [o.id, o.value, o.options?.map((c) => c.value)]);
  const effort = ["effort", "high", ["high"]];
  assert.deepEqual(shown(SERVER, list(one, "opencode/x", one, two)), [["model", one, [one, two]], effort]);
  assert.deepEqual(shown(SERVER, list(two, "opencode/x", "opencode/y")), [["model", two, []], effort], "not listed yet");
  assert.deepEqual(shown(SERVER, list("opencode/x", "opencode/x")), [["model", "", []], effort]);
  assert.deepEqual(shown("acp:opencode" as AcpAgentId, list("opencode/x", "opencode/x")), [["model", "opencode/x", ["opencode/x"]], effort]);
});
