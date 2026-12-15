// Signing in to a coding agent: what its initialize answer offers (authMethods), as the actions Talpy Den shows on the
// agent's group. Talpy Den never stores an agent's login: each agent keeps its own, as it would in a terminal.

// agent: the agent signs in itself (authenticate {methodId}: it opens the browser); terminal: its command with the
// method's arguments, run in a terminal on the machine, then the agent starts again; env: a variable to set first
// ("Set GEMINI_API_KEY and start again": Talpy Den never stores it)
export type AuthAction =
  | { kind: "agent"; methodId: string; label: string }
  | { kind: "terminal"; methodId: string; label: string; argv: string[]; env: Record<string, string>; shown: string }
  | { kind: "env"; methodId: string; label: string; vars: string[] };
