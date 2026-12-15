// A coding agent for the tests: it speaks ACP on stdio (the SDK's agent side) and plays the scenario in the JSON file
// that FAKE_ACP_SCENARIO names. core/esbuild.mjs --tests bundles it as out/test/fake-acp-agent.js, which a test runs
// with node (process.execPath). As it starts it writes a SECRET line to stderr (and another as it crashes): text an
// agent's stderr may hold, which must never reach a log. A test imports only its types (`import type`), never the
// fake itself.

import { appendFileSync, readFileSync } from "node:fs";
import { Readable, Writable } from "node:stream";
import * as acp from "@agentclientprotocol/sdk";

export interface FakeScenario {
  banner?: string[]; // lines printed on stdout before any JSON
  noJson?: boolean; // never answers (prints banner only)
  exitCode?: number; // with noJson: exits with it right after the banner (an installer stub; unset: it stays); a crash step's (unset: 1)
  record?: string; // a file it appends JSON lines to: {pid} as it starts, then {got} for each message it reads, as it came (no defaults filled in)
  ignoreTerm?: boolean; // SIGTERM doesn't end it, nor its input's end: only SIGKILL does
  initDelayMs?: number;
  protocolVersion?: unknown; // what its initialize answers as its ACP version (unset: PROTOCOL_VERSION)
  authMethods?: { id: string; name: string; type?: "agent" | "terminal"; args?: string[] }[];
  needsAuth?: boolean; // session/new fails -32000 until authenticate
  loadSession?: boolean;
  resume?: boolean;
  list?: { sessionId: string; cwd: string; title?: string; updatedAt?: string }[];
  configOptions?: unknown[]; // returned by session/new
  turns: FakeStep[][]; // one list of steps per prompt, the last repeats
}

export type FakeStep =
  | { say: string }
  | { think: string }
  | { plan: { content: string; status: string }[] }
  | { tool: { id: string; title: string; kind?: string; diff?: { path: string; oldText?: string; newText: string }; output?: string; status?: string } }
  | { ask: { toolCallId: string; options: { optionId: string; name: string; kind: string }[] } } // waits for the answer
  | { usage: { used: number; size: number } }
  | { commands: { name: string; description: string }[] }
  | { raw: string } // a line on stdout as it is, not a message (a debug line)
  | { elicit: { message: string; properties: Record<string, unknown> } } // a form (elicitation/create); waits for the answer, recorded as {answered}
  | { title: string }
  | { waitCancel: true }
  | { crash: true }
  | { stop: "end_turn" | "refusal" | "max_tokens" };

interface FakeSession {
  prompts: number; // prompts it was sent
  cancelled: boolean; // session/cancel came during this turn
  wake?: () => void; // a waitCancel step waiting
}

function main(): void {
  const scenario = JSON.parse(readFileSync(process.env.FAKE_ACP_SCENARIO ?? "", "utf8")) as FakeScenario;
  const record = (what: unknown): void => {
    if (scenario.record) appendFileSync(scenario.record, JSON.stringify(what) + "\n");
  };
  record({ pid: process.pid });
  if (scenario.ignoreTerm) {
    process.on("SIGTERM", () => undefined);
    setInterval(() => undefined, 60000);
  }
  process.stderr.write("fake agent: SECRET from its stderr\n");
  for (const line of scenario.banner ?? []) process.stdout.write(line + "\n");
  if (scenario.noJson) {
    if (scenario.exitCode !== undefined) process.exit(scenario.exitCode); // (stdout to a pipe is written at once on Linux)
    setInterval(() => undefined, 60000); // (stays, says nothing, until it's ended)
    return;
  }

  const sessions = new Map<string, FakeSession>();
  let made = 0;
  let signedIn = !scenario.needsAuth;
  const open = (sessionId: string): FakeSession => {
    let s = sessions.get(sessionId);
    if (!s) sessions.set(sessionId, (s = { prompts: 0, cancelled: false }));
    return s;
  };

  const app = acp
    .agent({ name: "fake" })
    .onRequest(acp.methods.agent.initialize, async () => {
      await new Promise((done) => setTimeout(done, scenario.initDelayMs ?? 0));
      return {
        protocolVersion: ("protocolVersion" in scenario ? scenario.protocolVersion : acp.PROTOCOL_VERSION) as acp.ProtocolVersion,
        agentCapabilities: {
          loadSession: !!scenario.loadSession,
          sessionCapabilities: { ...(scenario.resume ? { resume: {} } : {}), ...(scenario.list ? { list: {} } : {}) },
        },
        authMethods: (scenario.authMethods ?? []) as acp.AuthMethod[],
        agentInfo: { name: "fake", version: "1.0.0" },
      };
    })
    .onRequest(acp.methods.agent.authenticate, () => {
      signedIn = true;
      return {};
    })
    .onRequest(acp.methods.agent.session.new, () => {
      if (!signedIn) throw acp.RequestError.authRequired();
      const sessionId = `fake-session-${++made}`;
      open(sessionId);
      return { sessionId, configOptions: (scenario.configOptions ?? []) as acp.SessionConfigOption[] };
    })
    .onRequest(acp.methods.agent.session.prompt, ({ params, client }) => play(open(params.sessionId), params.sessionId, client))
    .onNotification(acp.methods.agent.session.cancel, ({ params }) => {
      const s = sessions.get(params.sessionId);
      if (!s) return;
      s.cancelled = true;
      s.wake?.();
    });
  if (scenario.loadSession) app.onRequest(acp.methods.agent.session.load, ({ params }) => void open(params.sessionId));
  if (scenario.resume) app.onRequest(acp.methods.agent.session.resume, ({ params }) => (open(params.sessionId), {}));
  if (scenario.list) app.onRequest(acp.methods.agent.session.list, () => ({ sessions: scenario.list ?? [] }));

  const input = Readable.toWeb(process.stdin) as unknown as ReadableStream<Uint8Array>;
  const output = Writable.toWeb(process.stdout) as unknown as WritableStream<Uint8Array>;
  app.connect(acp.ndJsonStream(output, scenario.record ? recorded(input, record) : input));

  // One prompt's turn: its steps (the turns' next list, the last one again once they're used up), as updates, asks,
  // waits and an end
  async function play(s: FakeSession, sessionId: string, client: acp.AgentContext): Promise<acp.PromptResponse> {
    s.cancelled = false;
    const steps = scenario.turns[Math.min(s.prompts++, scenario.turns.length - 1)] ?? [];
    const update = (u: acp.SessionUpdate) => client.notify(acp.methods.client.session.update, { sessionId, update: u });
    for (const step of steps) {
      if ("say" in step) await update({ sessionUpdate: "agent_message_chunk", content: { type: "text", text: step.say } });
      else if ("think" in step) await update({ sessionUpdate: "agent_thought_chunk", content: { type: "text", text: step.think } });
      else if ("plan" in step)
        await update({
          sessionUpdate: "plan",
          entries: step.plan.map((e) => ({ content: e.content, status: e.status as acp.PlanEntryStatus, priority: "medium" })),
        });
      else if ("tool" in step) {
        const t = step.tool;
        const content: acp.ToolCallContent[] = [];
        if (t.diff) content.push({ type: "diff", ...t.diff });
        if (t.output !== undefined) content.push({ type: "content", content: { type: "text", text: t.output } });
        await update({
          sessionUpdate: "tool_call",
          toolCallId: t.id,
          title: t.title,
          kind: (t.kind ?? "other") as acp.ToolKind,
          status: (t.status ?? "completed") as acp.ToolCallStatus,
          content,
        });
      } else if ("ask" in step) {
        const options = step.ask.options as acp.PermissionOption[];
        const r = await client.request(acp.methods.client.session.requestPermission, { sessionId, toolCall: { toolCallId: step.ask.toolCallId }, options });
        if (r.outcome.outcome === "cancelled") return { stopReason: "cancelled" };
      } else if ("usage" in step) await update({ sessionUpdate: "usage_update", used: step.usage.used, size: step.usage.size });
      else if ("commands" in step) await update({ sessionUpdate: "available_commands_update", availableCommands: step.commands });
      else if ("title" in step) await update({ sessionUpdate: "session_info_update", title: step.title });
      else if ("raw" in step) process.stdout.write(step.raw + "\n");
      else if ("elicit" in step) {
        const requestedSchema = { type: "object", properties: step.elicit.properties } as acp.ElicitationSchema;
        record({ answered: await client.request(acp.methods.client.elicitation.create, { mode: "form", sessionId, message: step.elicit.message, requestedSchema }) });
      }
      else if ("waitCancel" in step) {
        await new Promise<void>((done) => (s.cancelled ? done() : (s.wake = done)));
        s.wake = undefined;
        return { stopReason: "cancelled" };
      } else if ("crash" in step) {
        process.stderr.write("fake agent: SECRET as it crashes\n");
        process.exit(scenario.exitCode ?? 1);
      } else if ("stop" in step) return { stopReason: step.stop };
    }
    return { stopReason: "end_turn" };
  }
}

// input as it is, each JSON line in it recorded as it came ({got: message})
function recorded(input: ReadableStream<Uint8Array>, record: (what: unknown) => void): ReadableStream<Uint8Array> {
  const decoder = new TextDecoder();
  let text = "";
  return input.pipeThrough(
    new TransformStream<Uint8Array, Uint8Array>({
      transform(chunk, controller) {
        text += decoder.decode(chunk, { stream: true });
        for (let nl = text.indexOf("\n"); nl >= 0; nl = text.indexOf("\n")) {
          const line = text.slice(0, nl).trim();
          text = text.slice(nl + 1);
          if (line) record({ got: JSON.parse(line) });
        }
        controller.enqueue(chunk);
      },
    }),
  );
}

if (require.main === module) main();
