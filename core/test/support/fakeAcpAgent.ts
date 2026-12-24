// A coding agent for the tests: it speaks ACP on stdio (the SDK's agent side) and plays the scenario in the JSON file
// that FAKE_ACP_SCENARIO names. core/esbuild.mjs --tests bundles it as out/test/fake-acp-agent.js, which a test runs
// with node (process.execPath). As it starts it writes a SECRET line to stderr (and another as it crashes): text an
// agent's stderr may hold, which must never reach a log. A test imports only its types (`import type`), never the
// fake itself.

import { appendFileSync, closeSync, existsSync, readFileSync } from "node:fs";
import { Readable, Writable } from "node:stream";
import * as acp from "@agentclientprotocol/sdk";

export interface FakeScenario {
  banner?: string[]; // lines printed on stdout before any JSON
  noJson?: boolean; // never answers (prints banner only)
  exitCode?: number; // with noJson: exits with it right after the banner (an installer stub; unset: it stays); a crash step's (unset: 1)
  record?: string; // a file it appends JSON lines to: {pid, cwd, umask (octal)} as it starts, then {got} for each message it reads, as it came (no defaults filled in)
  recordEnv?: string[] | "all"; // these variables of its environment recorded as it starts ({pid, cwd, env: {name: value or null}}); "all": every one
  ignoreTerm?: boolean; // SIGTERM doesn't end it, nor its input's end: only SIGKILL does
  initDelayMs?: number;
  protocolVersion?: unknown; // what its initialize answers as its ACP version (unset: PROTOCOL_VERSION)
  authMethods?: { id: string; name: string; type?: string; args?: string[]; env?: Record<string, string>; vars?: { name: string }[] }[];
  needsAuth?: boolean; // session/new fails -32000 until authenticate
  authEnv?: string; // with needsAuth: signed in from its start when this variable of its environment is set (its key)
  authHangs?: boolean; // authenticate never answers
  crashOn?: string; // its process ends as this request comes (session/new, authenticate…)
  newDelayMs?: number; // how long session/new takes (whether it's signed in is read as it comes, before)
  sessionId?: string; // the id session/new answers with (unset: one of its own, distinct between processes)
  // updates session/new sends before it answers, in order: count steps (tool_call, each its own id) with a title of
  // chars characters, for session (unset: the one it answers with)
  early?: { session?: string; count: number; chars: number }[];
  // offers auth/status (agentCapabilities.auth.status): this state and these accounts once signed in, else
  // "unauthenticated" and none; sends auth/status_update as authenticate signs it in
  authStatus?: { state: string; accounts?: { label: string; email?: string; name?: string; active?: boolean }[] };
  logout?: boolean; // offers logout (agentCapabilities.auth.logout): not signed in after it
  // an elicitation without a session (scoped to the request), answer recorded as {answered}: authAsk as authenticate
  // runs (it signs in only when accepted), newAsk as session/new does. A url one is a link to open, else a form
  authAsk?: FakeRequestAsk;
  newAsk?: FakeRequestAsk;
  loadSession?: boolean;
  history?: FakeStep[]; // what session/load replays, as updates, before it answers
  loadDelayMs?: number; // how long session/load takes
  loadFails?: string; // session/load answers with this error (after loadDelayMs, its history and its ask): an open that fails, the agent still running
  loadUntil?: string; // session/load, its history and its ask sent, waits till the test writes this file
  loadEnds?: "never" | "crash"; // instead of an answer to session/load (after its history and its ask): none, or its process ends
  loadAnswer?: { modes?: unknown; configOptions?: unknown[]; models?: unknown }; // what session/load, and session/resume, answer with (unset: nothing in it)
  loadAsk?: { toolCallId: string; options: { optionId: string; name: string; kind: string }[] }; // a permission ask session/load sends before it answers (not waited for), its answer recorded as {answered}
  resume?: boolean;
  close?: boolean; // offers session/close
  titles?: string; // offers session/set_title: the title it answers ("" : an error; "*": as given, and said to be the chat's; "never": no answer)
  delete?: string; // offers session/delete; not empty: it answers with this error
  image?: boolean; // takes pictures (promptCapabilities.image)
  list?: { sessionId: string; cwd: string; title?: string; updatedAt?: string }[];
  listFails?: string; // session/list answers with this error (offered when list is)
  listDelayMs?: number; // how long session/list takes
  configOptions?: unknown[]; // returned by session/new; session/set_config_option sets one's currentValue
  configThen?: unknown[]; // session/set_config_option answers with these instead (the one set in them), as an agent that has read its settings by then
  setFails?: string; // session/set_mode, session/set_model and session/set_config_option answer with this error
  setSilent?: boolean; // session/set_config_option answers with nothing in it
  modes?: { currentModeId: string; availableModes: { id: string; name: string; description?: string }[] }; // returned by session/new
  models?: unknown; // returned by session/new, as Gemini CLI has them (session/set_model picks one)
  turns: FakeStep[][]; // one list of steps per prompt, the last repeats
}

// (requestId: the id it names instead of its request's: another request's)
export interface FakeRequestAsk { message: string; url?: string; properties?: Record<string, unknown>; requestId?: number | string }

export type FakeStep =
  | { say: string }
  | { you: string } // a chunk of your message (a replayed history's)
  | { think: string }
  | { plan: { content: string; status: string }[] }
  | { tool: { id: string; title: string; kind?: string; diff?: { path: string; oldText?: string; newText: string }; output?: string; status?: string } }
  | { ask: { toolCallId: string; options: { optionId: string; name: string; kind: string }[]; toolCall?: Partial<acp.ToolCallUpdate> } } // waits for the answer (toolCall: what else the ask says of its step)
  | { askLate: { toolCallId: string; options: { optionId: string; name: string; kind: string }[] } } // doesn't wait: its answer recorded as {answered} when it comes
  | { usage: { used: number; size: number } }
  | { commands: { name: string; description: string }[] }
  | { update: acp.SessionUpdate } // an update as it is (what no other step says: a step's _meta, its rawOutput)
  | { raw: string } // a line on stdout as it is, not a message (a debug line)
  | { hugeLine: number } // a JSON line of this many bytes on stdout (past the SDK's limit, it closes the connection)
  | { closeStdout: true } // its stdout closed, and it stays (only a signal ends it)
  | { elicit: { message: string; properties: Record<string, unknown>; required?: string[] } } // a form (elicitation/create); waits for the answer, recorded as {answered}
  | { openUrl: { message: string; url: string } } // a link to open (elicitation/create, url mode); waits for the answer, recorded as {answered}
  | { title: string }
  | { mode: string } // the session's mode changed by the agent (current_mode_update)
  | { waitCancel: true }
  | { untilCancel: true } // waits for session/cancel, then goes on with the turn's steps
  | { untilFile: string } // waits till the test writes this file (a reply held back while the test does something first)
  | { askWhen: { file: string; toolCallId: string; options: { optionId: string; name: string; kind: string }[]; until?: string } } // doesn't wait: once the test writes file, a permission ask (the turn over by then: none in flight), its answer recorded as {answered}; taken back ($/cancel_request) once it writes until
  | { works: { id: string; every: number; until: string } } // doesn't wait: this step again every so many ms, the turn over meanwhile, till the test writes until
  | { crash: true }
  | { fail: string } // the prompt answered with an error (a turn that failed)
  | { stop: string }; // (one of ACP's stop reasons, or anything else an agent may answer with)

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
  const env = scenario.recordEnv === "all" ? { ...process.env } : scenario.recordEnv && Object.fromEntries(scenario.recordEnv.map((k) => [k, process.env[k] ?? null]));
  const umask = /^Umask:\s*([0-7]+)$/m.exec(readFileSync("/proc/self/status", "utf8"))?.[1];
  record({ pid: process.pid, cwd: process.cwd(), umask, ...(env ? { env } : {}) });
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
  let signedIn = !scenario.needsAuth || (!!scenario.authEnv && !!process.env[scenario.authEnv]);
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
          promptCapabilities: { image: !!scenario.image },
          sessionCapabilities: {
            ...(scenario.resume ? { resume: {} } : {}),
            ...(scenario.list ? { list: {} } : {}),
            ...(scenario.close ? { close: {} } : {}),
            ...(scenario.titles !== undefined ? { title: {} } : {}),
            ...(scenario.delete !== undefined ? { delete: {} } : {}),
          },
          ...(scenario.authStatus || scenario.logout ? { auth: { ...(scenario.authStatus ? { status: {} } : {}), ...(scenario.logout ? { logout: {} } : {}) } } : {}),
        },
        authMethods: (scenario.authMethods ?? []) as acp.AuthMethod[],
        agentInfo: { name: "fake", version: "1.0.0" },
      };
    })
    .onRequest(acp.methods.agent.authenticate, async ({ client, requestId }) => {
      if (scenario.authHangs) await new Promise(() => undefined);
      if (scenario.authAsk) {
        const answer = await requestAsk(client, requestId, scenario.authAsk);
        record({ answered: answer });
        if (answer.action !== "accept") throw acp.RequestError.authRequired();
      }
      signedIn = true;
      if (scenario.authStatus) await client.notify(acp.methods.client.auth.statusUpdate, statusOf());
      return {};
    })
    .onRequest(acp.methods.agent.auth.status, () => statusOf())
    .onRequest(acp.methods.agent.logout, () => {
      signedIn = false;
      return {};
    })
    .onRequest(acp.methods.agent.session.new, async ({ client, requestId }) => {
      const was = signedIn;
      if (scenario.newAsk) record({ answered: await requestAsk(client, requestId, scenario.newAsk) });
      await new Promise((done) => setTimeout(done, scenario.newDelayMs ?? 0));
      if (!was) throw acp.RequestError.authRequired();
      const sessionId = scenario.sessionId ?? `fake-session-${process.pid}-${++made}`; // (distinct between processes too)
      open(sessionId);
      let step = 0;
      for (const e of scenario.early ?? []) {
        const title = "e".repeat(e.chars);
        for (let i = 0; i < e.count; i++) {
          const update: acp.SessionUpdate = { sessionUpdate: "tool_call", toolCallId: `early-${++step}`, title, kind: "other", status: "completed" };
          await client.notify(acp.methods.client.session.update, { sessionId: e.session ?? sessionId, update });
        }
      }
      return { sessionId, configOptions: (scenario.configOptions ?? []) as acp.SessionConfigOption[], ...(scenario.modes ? { modes: scenario.modes } : {}), ...(scenario.models ? { models: scenario.models } : {}) };
    })
    .onRequest(acp.methods.agent.session.setConfigOption, ({ params }) => {
      if (scenario.setFails) throw new acp.RequestError(-32603, scenario.setFails);
      const options = (scenario.configThen ?? scenario.configOptions ?? []) as { id: string; currentValue: unknown }[];
      for (const o of options) if (o.id === params.configId) o.currentValue = params.value;
      if (scenario.setSilent) return {} as acp.SetSessionConfigOptionResponse;
      return { configOptions: options as acp.SessionConfigOption[] };
    })
    .onRequest(acp.methods.agent.session.setMode, () => {
      if (scenario.setFails) throw new acp.RequestError(-32603, scenario.setFails);
      return {};
    })
    .onRequest("session/set_model", (params) => params, () => {
      if (scenario.setFails) throw new acp.RequestError(-32603, scenario.setFails);
      return {};
    })
    .onRequest(acp.methods.agent.session.prompt, ({ params, client }) => play(open(params.sessionId), params.sessionId, client))
    .onNotification(acp.methods.agent.session.cancel, ({ params }) => {
      const s = sessions.get(params.sessionId);
      if (!s) return;
      s.cancelled = true;
      s.wake?.();
    });
  if (scenario.loadSession)
    app.onRequest(acp.methods.agent.session.load, async ({ params, client }) => {
      await new Promise((done) => setTimeout(done, scenario.loadDelayMs ?? 0));
      open(params.sessionId);
      for (const step of scenario.history ?? []) {
        const u = updateOf(step);
        if (u) await client.notify(acp.methods.client.session.update, { sessionId: params.sessionId, update: u });
      }
      if (scenario.loadAsk) {
        const { toolCallId, options } = scenario.loadAsk;
        void client.request(acp.methods.client.session.requestPermission, { sessionId: params.sessionId, toolCall: { toolCallId }, options: options as acp.PermissionOption[] })
          .then((r) => record({ answered: r.outcome }));
      }
      while (scenario.loadUntil && !existsSync(scenario.loadUntil)) await new Promise((done) => setTimeout(done, 20));
      if (scenario.loadFails) throw new acp.RequestError(-32603, scenario.loadFails);
      if (scenario.loadEnds === "crash") setTimeout(() => process.exit(1), 50); // (what it sent, on its way out)
      if (scenario.loadEnds) await new Promise(() => undefined);
      return (scenario.loadAnswer ?? {}) as acp.LoadSessionResponse;
    });
  if (scenario.close) app.onRequest(acp.methods.agent.session.close, () => ({}));
  if (scenario.titles !== undefined) app.onRequest(acp.methods.agent.session.setTitle, async ({ params, client }) => {
    if (!scenario.titles) throw new acp.RequestError(-32602, "No");
    if (scenario.titles === "never") await new Promise(() => undefined);
    if (scenario.titles !== "*") return { title: scenario.titles };
    const title = params.title.replace(/!+$/, "");
    await client.notify(acp.methods.client.session.update, { sessionId: params.sessionId, update: { sessionUpdate: "session_info_update", title } });
    return { title };
  });
  if (scenario.delete !== undefined) app.onRequest(acp.methods.agent.session.delete, () => {
    if (scenario.delete) throw new acp.RequestError(-32603, scenario.delete);
    return {};
  });
  if (scenario.resume) app.onRequest(acp.methods.agent.session.resume, ({ params }) => (open(params.sessionId), (scenario.loadAnswer ?? {}) as acp.ResumeSessionResponse));
  if (scenario.list) app.onRequest(acp.methods.agent.session.list, async () => {
    await new Promise((done) => setTimeout(done, scenario.listDelayMs ?? 0));
    if (scenario.listFails) throw new acp.RequestError(-32603, scenario.listFails);
    return { sessions: scenario.list ?? [] };
  });

  // What auth/status says: the scenario's state and accounts once signed in
  function statusOf(): acp.AuthStatusResponse {
    const status = scenario.authStatus ?? { state: "unknown" };
    return signedIn ? { state: status.state, accounts: status.accounts ?? [] } : { state: "unauthenticated", accounts: [] };
  }

  const input = Readable.toWeb(process.stdin) as unknown as ReadableStream<Uint8Array>;
  const output = Writable.toWeb(process.stdout) as unknown as WritableStream<Uint8Array>;
  app.connect(acp.ndJsonStream(output, scenario.record ? recorded(input, (what) => {
    record(what);
    if (scenario.crashOn && (what as { got?: { method?: string } }).got?.method === scenario.crashOn) process.exit(1);
  }) : input));

  // One prompt's turn: its steps (the turns' next list, the last one again once they're used up), as updates, asks,
  // waits and an end
  async function play(s: FakeSession, sessionId: string, client: acp.AgentContext): Promise<acp.PromptResponse> {
    s.cancelled = false;
    const steps = scenario.turns[Math.min(s.prompts++, scenario.turns.length - 1)] ?? [];
    const update = (u: acp.SessionUpdate) => client.notify(acp.methods.client.session.update, { sessionId, update: u });
    for (const step of steps) {
      const u = updateOf(step);
      if (u) await update(u);
      else if ("ask" in step) {
        const options = step.ask.options as acp.PermissionOption[];
        const r = await client.request(acp.methods.client.session.requestPermission, { sessionId, toolCall: { ...step.ask.toolCall, toolCallId: step.ask.toolCallId }, options });
        if (r.outcome.outcome === "cancelled") return { stopReason: "cancelled" };
      } else if ("askLate" in step) {
        const options = step.askLate.options as acp.PermissionOption[];
        void client.request(acp.methods.client.session.requestPermission, { sessionId, toolCall: { toolCallId: step.askLate.toolCallId }, options }).then((r) => record({ answered: r.outcome }));
      } else if ("raw" in step) process.stdout.write(step.raw + "\n");
      else if ("hugeLine" in step) process.stdout.write(`{"pad":"${"x".repeat(Math.max(0, step.hugeLine - 11))}"}\n`);
      else if ("closeStdout" in step) {
        closeSync(1);
        await new Promise(() => setInterval(() => undefined, 60000));
      }
      else if ("elicit" in step) {
        const requestedSchema = { type: "object", properties: step.elicit.properties, ...(step.elicit.required ? { required: step.elicit.required } : {}) } as acp.ElicitationSchema;
        record({ answered: await client.request(acp.methods.client.elicitation.create, { mode: "form", sessionId, message: step.elicit.message, requestedSchema }) });
      } else if ("openUrl" in step) {
        const { message, url } = step.openUrl;
        record({ answered: await client.request(acp.methods.client.elicitation.create, { mode: "url", sessionId, message, url, elicitationId: "e1" }) });
      } else if ("waitCancel" in step || "untilCancel" in step) {
        await new Promise<void>((done) => (s.cancelled ? done() : (s.wake = done)));
        s.wake = undefined;
        if ("waitCancel" in step) return { stopReason: "cancelled" };
      } else if ("askWhen" in step) {
        const { file, toolCallId, options, until } = step.askWhen;
        const taken = new AbortController();
        const written = async (name: string) => {
          while (!existsSync(name)) await new Promise((done) => setTimeout(done, 20));
        };
        void written(file)
          .then(() => {
            if (until) void written(until).then(() => taken.abort());
            return client.request(acp.methods.client.session.requestPermission, { sessionId, toolCall: { toolCallId }, options: options as acp.PermissionOption[] }, { cancellationSignal: taken.signal });
          })
          .then((r) => record({ answered: r.outcome }));
      } else if ("works" in step) {
        const { id, every, until } = step.works;
        const timer = setInterval(() => {
          if (existsSync(until)) clearInterval(timer);
          else void update({ sessionUpdate: "tool_call_update", toolCallId: id, status: "in_progress" });
        }, every);
      } else if ("untilFile" in step) {
        while (!existsSync(step.untilFile)) await new Promise((done) => setTimeout(done, 20));
      } else if ("crash" in step) {
        process.stderr.write("fake agent: SECRET as it crashes\n");
        process.exit(scenario.exitCode ?? 1);
      } else if ("fail" in step) throw new acp.RequestError(-32603, step.fail);
      else if ("stop" in step) return { stopReason: step.stop as acp.StopReason };
    }
    return { stopReason: "end_turn" };
  }
}

// An elicitation scoped to the request (no session): a link to open, else a form
function requestAsk(client: acp.AgentContext, ownId: acp.RequestId, ask: FakeRequestAsk): Promise<acp.CreateElicitationResponse> {
  const requestId = ask.requestId ?? ownId;
  if (ask.url !== undefined) return client.request(acp.methods.client.elicitation.create, { mode: "url", requestId, message: ask.message, url: ask.url, elicitationId: "auth" });
  const requestedSchema = { type: "object", properties: ask.properties ?? {} } as acp.ElicitationSchema;
  return client.request(acp.methods.client.elicitation.create, { mode: "form", requestId, message: ask.message, requestedSchema });
}

// A step that is only an update, as that update (null: a step of another kind)
function updateOf(step: FakeStep): acp.SessionUpdate | null {
  if ("update" in step) return step.update;
  if ("say" in step) return { sessionUpdate: "agent_message_chunk", content: { type: "text", text: step.say } };
  if ("you" in step) return { sessionUpdate: "user_message_chunk", content: { type: "text", text: step.you } };
  if ("think" in step) return { sessionUpdate: "agent_thought_chunk", content: { type: "text", text: step.think } };
  if ("plan" in step)
    return { sessionUpdate: "plan", entries: step.plan.map((e) => ({ content: e.content, status: e.status as acp.PlanEntryStatus, priority: "medium" })) };
  if ("tool" in step) {
    const t = step.tool;
    const content: acp.ToolCallContent[] = [];
    if (t.diff) content.push({ type: "diff", ...t.diff });
    if (t.output !== undefined) content.push({ type: "content", content: { type: "text", text: t.output } });
    return { sessionUpdate: "tool_call", toolCallId: t.id, title: t.title, kind: (t.kind ?? "other") as acp.ToolKind, status: (t.status ?? "completed") as acp.ToolCallStatus, content };
  }
  if ("usage" in step) return { sessionUpdate: "usage_update", used: step.usage.used, size: step.usage.size };
  if ("commands" in step) return { sessionUpdate: "available_commands_update", availableCommands: step.commands };
  if ("title" in step) return { sessionUpdate: "session_info_update", title: step.title };
  if ("mode" in step) return { sessionUpdate: "current_mode_update", currentModeId: step.mode };
  return null;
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
