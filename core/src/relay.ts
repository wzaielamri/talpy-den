// Answer Claude's Permission Prompts from Talpy Den…: the widget's hook
// (pane.py --relay on|off) in each Claude profile's settings.json, here and
// on the SSH hosts shown. With it, a chat that asks for a permission shows
// Allow Once, Always Allow and Deny in its row, in Talpy Chat and in its notification;
// Claude still asks in the chat too, and the first answer counts. Chats in
// tmux can be answered without it (with their dialog's keys).

import type { Backend } from "./agents/claudeCode/backend";
import type { Dashboard } from "./dashboard";
import type { HostServices, PickItem } from "./host";
import { noLinks } from "./notify";
import { settingsOf } from "./settings";
import { hostLabel, hostWhere } from "./shared/model";

export async function answerPermissionsHere(host: HostServices, backend: Backend, dash: Dashboard): Promise<void> {
  const status = await backend.pane(["--relay", "status", ...settingsOf(host).configDirArgs()], 30000);
  const on = !!status.on;
  const hosts = dash.shownHosts();
  const where = hosts.length ? ` (and ${hosts.map(hostWhere).join(", ")})` : "";
  const items: (PickItem & { on: boolean })[] = [
    {
      label: `${on ? "$(check) " : ""}Answer them from Talpy Den too`,
      description: on ? "on now" : "",
      detail: `Adds a hook to each Claude profile's settings.json${where}: a chat that asks for a permission shows Allow Once, Always Allow and Deny in its row, in Talpy Chat and in its notification, and Claude's questions show their options there to answer. Claude still asks in the chat; the first answer counts.`,
      on: true,
    },
    {
      label: `${!on ? "$(check) " : ""}Only in the chats`,
      description: !on ? "on now" : "",
      detail: `Takes the hook out again${where}. Chats in tmux can still be answered from here, with their dialog's keys.`,
      on: false,
    },
  ];
  const pick = await host.pick(items, { title: "Claude's Permission Prompts", placeHolder: "Where can you answer them?" });
  if (!pick) return;
  const flag = pick.on ? "on" : "off";
  // (chats Talpy Chat started answer their prompts here with a hook of their own: asked whether they keep it)
  const hooked = typeof status.hooked === "number" ? status.hooked : 0;
  let keep: string[] = [];
  if (!pick.on && hooked > 0) {
    const them = "Yes, for Them Too", mine = "No, Keep It for Them";
    const answer = await host.message("warning",
      hooked === 1 ? "1 chat started from Talpy Chat answers its prompts here with it. Turn it off for it too?"
        : `${hooked} chats started from Talpy Chat answer their prompts here with it. Turn it off for them too?`,
      { modal: true, detail: "Yes: they ask in their own prompt (Talpy Chat shows Answer It in a Terminal). No: off for every other chat; they still answer their prompts in Talpy Chat." },
      them, mine);
    if (!answer) return;
    if (answer === mine) keep = ["--keep-copy"];
  }
  const results: Record<string, any>[] = await Promise.all([
    backend.pane(["--relay", flag, ...keep, ...settingsOf(host).configDirArgs()], 30000),
    ...hosts.map((h) => backend.pane(["--relay", flag, "--host", h], 90000).then((r) => ({ ...r, host: h }))),
  ]);
  const failed = results.filter((r) => !r.ok);
  if (failed.length)
    void host.message("error",
      noLinks(`Talpy Den: ${failed.map((r) => `${r.host ? `${hostLabel(r.host)}: ` : ""}${String(r.message ?? "no answer")}`).join("; ")}`),
    );
  else void host.message("info", noLinks(`Talpy Den: ${String(results[0].message ?? "")}${where}.`));
}

// Live Mode for Claude's Chats…: the widget's live hook (pane.py --live on|off) in each Claude
// profile's settings.json, here. With it, each step of each chat shows as it
// happens (its row, its tab, the line under the big Talpy), and the checks
// in between are rarer.
export async function liveModeHere(host: HostServices, backend: Backend, dash: Dashboard): Promise<void> {
  const status = await backend.pane(["--live", "status", ...settingsOf(host).configDirArgs()], 30000);
  const on = !!status.on;
  const items: (PickItem & { on: boolean })[] = [
    {
      label: `${on ? "$(check) " : ""}Show each step as it happens`,
      description: on ? "on now" : "",
      detail: "Adds a hook to each Claude profile's settings.json that notes each step of each chat (Claude doesn't wait for it): rows, Talpy Chat and the line under the big Talpy follow every tool call at once.",
      on: true,
    },
    {
      label: `${!on ? "$(check) " : ""}At each check`,
      description: !on ? "on now" : "",
      detail: "Takes the hook out again. A chat that starts, waits or finishes still shows at once; its steps show at each check.",
      on: false,
    },
  ];
  const pick = await host.pick(items, { title: "Live Mode for Claude's Chats", placeHolder: "When do their steps show? Any other agent's always show as they happen." });
  if (!pick) return;
  const result: Record<string, any> = await backend.pane(["--live", pick.on ? "on" : "off", ...settingsOf(host).configDirArgs()], 30000);
  if (!result.ok) void host.message("error", noLinks(`Talpy Den: ${String(result.message ?? "no answer")}`));
  else void host.message("info", noLinks(`Talpy Den: ${String(result.message ?? "")}.`));
  void dash.refresh();
}
