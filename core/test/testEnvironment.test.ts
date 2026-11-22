// The test environment (support/modes.ts testEnvironment) runs no real container engine: every session's dashboard
// lists this computer's containers as it starts (remote.py --hosts), and the owner's rootless podman, run with a test's
// own XDG_RUNTIME_DIR, took it for a reboot ("system refresh", a pause process left in the owner's user manager).

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";
import { test } from "node:test";
import { ENGINES, LISTINGS } from "./support/engines";
import { testEnvironment } from "./support/modes";

const environment = testEnvironment();
const linux = { skip: process.platform !== "linux" && "the backend's container listing is Linux's" };

test("podman, docker and nerdctl are the test environment's stand-ins, first on PATH", () => {
  for (const engine of ENGINES) {
    const found = spawnSync("sh", ["-c", `command -v ${engine}`], { encoding: "utf8" }).stdout.trim();
    assert.ok(found.startsWith(environment.root + path.sep), `${engine} is ${found || "not on PATH"}`);
  }
});

test("a dashboard's container listing (remote.py --hosts) asks only the stand-ins, which list nothing", linux, () => {
  const log = path.join(environment.root, "engines.log");
  fs.writeFileSync(log, "");
  const listed = spawnSync("python3", ["-I", path.join(__dirname, "code", "remote.py"), "--hosts", "--container-days", "7"], { encoding: "utf8", env: process.env });
  assert.equal(listed.status, 0, listed.stderr);
  const answer = JSON.parse(listed.stdout);
  assert.deepEqual([answer.containers, answer.notes], [[], []]);
  assert.deepEqual(fs.readFileSync(log, "utf8").split("\n").filter(Boolean).sort(), [...LISTINGS].sort());
});
