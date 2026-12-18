// A core that exits right as it ends its agent, for the tests (core/esbuild.mjs --tests bundles it as
// out/test/core-exits.js; acpProcess.test.ts runs it with node): it starts the fake agent (node FAKE with
// FAKE_ACP_SCENARIO, argv[2] and argv[3]), prints "started", disposes it (SIGTERM, SIGKILL a while on from a timer)
// and exits at once, as main.ts does: argv[4] "exit" with process.exit, "throw" by an exception nothing catches;
// argv[5] "wrapped": the fake started by a sh that waits for it (its own child, as npx runs an agent).

import { AcpProcess } from "../../src/agents/acp/process";

const [fake, scenarioFile, how, wrapped] = process.argv.slice(2);
const argv = wrapped === "wrapped" ? ["/bin/sh", "-c", '"$0" "$1"; exit $?', process.execPath, fake] : [process.execPath, fake];

void AcpProcess.start(
  { machine: { kind: "here" }, agentId: "fake", argv, env: { FAKE_ACP_SCENARIO: scenarioFile } },
  { update: () => undefined, permission: async () => ({ outcome: { outcome: "cancelled" } }), elicitation: async () => ({ action: "cancel" }) },
  { env: { PATH: process.env.PATH ?? "", HOME: process.env.HOME ?? "/" }, backendJson: async () => null, log: () => undefined },
).then((p) => {
  process.stdout.write("started\n", () => {
    p.dispose();
    if (how === "throw") throw new Error("The core stopped on an error");
    process.exit(0);
  });
});
