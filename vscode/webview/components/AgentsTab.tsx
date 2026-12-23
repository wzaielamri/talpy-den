// VS Code's Agents page (Agents…, Add Agent…): the app's Settings → Agents (AgentsPage.tsx) in an editor tab of its own,
// drawn as there. Its window (vscode/src/view.ts) says when it's asked for, and on which machine to add an agent
// (showAgents); the machines are searched again each time the tab comes back into sight.

import { useEffect, useRef, useState } from "preact/hooks";
import type { HostMessage, WebviewMessage } from "../../../core/src/shared/types";
import { createStore, useStore } from "../util/store";
import { hostVisible } from "../util/stores";
import { AgentsPage } from "./AgentsPage";

// (Add Agent… as it was last asked for: on a machine, a new one each time)
const adding = createStore<{ host: string; at: number } | null>(null);
export function gotShowAgents(m: Extract<HostMessage, { type: "showAgents" }>): void {
  if (typeof m.add === "string") adding.set({ host: m.add, at: (adding.get()?.at ?? 0) + 1 });
}

export function AgentsTab({ post }: { post: (m: WebviewMessage) => void }) {
  const add = useStore(adding);
  const visible = useStore(hostVisible);
  const [shown, setShown] = useState({ at: 1 });
  const was = useRef(visible);
  useEffect(() => {
    if (visible && !was.current) setShown((s) => ({ at: s.at + 1 }));
    was.current = visible;
  }, [visible]);
  return (
    <main class="settings-page agents-tab">
      <AgentsPage shown={shown} adding={add} post={post} />
    </main>
  );
}
