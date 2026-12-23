// Set Up Claude's Plan Usage Bars (and Remove Claude's Plan Usage Status-Line Snippet), on any host: VS Code's flow, word for
// word, its dialogs through HostServices. jq first (the snippet reads the status line's input with it; removing
// needs none), then what would change (statusline.ts plan), asked for in a modal message that lists each file and
// why: Apply, or Show Changes where the host can show them (VS Code: its diff editor, statuslinePreview.ts), which
// shows them and asks again. Apply plans again from the files as they are then, and changes them, each backed up.
// What it did comes back (the app's first start says it at its end, firstStart.ts): done; already (nothing to change);
// skipped (not applied); unavailable (no jq); failed (said in an error message).

import { runProcess } from "./agents/claudeCode/backend";
import type { HostServices } from "./host";
import { noLinks } from "./notify";
import { homeOf, type Settings } from "./settings";
import { apply, type Change, plan } from "./statusline";

export type UsageBarsResult = "done" | "already" | "skipped" | "unavailable" | "failed";

const YES = { title: "Yes" };
const NO = { title: "No", isCloseAffordance: true };

// snippet: statusline-snippet.sh's text, or how to read it (read once jq is there, as VS Code read the one it vendors);
// settings: the window's (the profiles' extra folders); remove: take the
// snippet out again; showChanges: each change shown before and after, where the host can (none: no Show Changes);
// yesNo: asked with Yes and No, No closing it in Cancel's place, as the app's setup asks its other questions
// (firstStart.ts), not with Apply and Cancel.
// The profiles, the wrapper and the ~ in what's listed are the window's (its environment's HOME, XDG_DATA_HOME,
// CLAUDE_CONFIG_DIR), not this process's: a core serves windows of other environments than its own
export async function setUpUsageBars(
  host: HostServices,
  snippet: string | (() => string),
  settings: Settings,
  o: { remove?: boolean; showChanges?: (changes: Change[]) => Promise<void>; yesNo?: boolean } = {},
): Promise<UsageBarsResult> {
  const remove = o.remove === true;
  const env = host.environment.variables;
  if (!remove) {
    const jq = await runProcess("jq", ["--version"], { timeoutMs: 10000, env });
    if (jq.spawnError) {
      void host.message(
        "error",
        "Plan usage bars require jq, which reads the status line's input. Install it (for example, sudo dnf install jq or sudo apt install jq), then try again.",
      );
      return "unavailable";
    }
  }
  const text = typeof snippet === "string" ? snippet : snippet();
  let result: ReturnType<typeof plan>;
  try {
    result = plan(text, remove, settings, env);
  } catch (e) {
    void host.message("error", noLinks(`Couldn't read the Claude Code settings: ${(e as Error).message}`));
    return "failed";
  }
  const { changes, notes } = result;
  if (!changes.length) {
    void host.message("info", noLinks((remove ? "Nothing to remove." : "Plan usage bars are already set up.") + (notes.length ? " " + notes.join(" ") : "")));
    return "already";
  }
  const detail =
    changes.map((c) => `• ${c.why}\n   ${c.file.replace(homeOf(env), "~")}`).join("\n") +
    (notes.length ? "\n\n" + notes.join("\n") : "") +
    "\n\nA backup of each changed file is saved next to it (.bak.<time>).";
  const actions: (string | { title: string; isCloseAffordance?: boolean })[] = o.yesNo ? [YES, NO] : o.showChanges ? ["Apply", "Show Changes"] : ["Apply"];
  for (;;) {
    const choice = await host.message(
      "info",
      remove ? "Remove the plan usage snippet from Claude Code's status line?" : "Add plan usage bars to Claude Code's status line?",
      { modal: true, detail },
      ...actions,
    );
    if (choice === "Show Changes" && o.showChanges) {
      await o.showChanges(changes);
      continue;
    }
    if (choice !== "Apply" && choice !== YES) return "skipped";
    break;
  }
  try {
    // planned again from the files as they are now: what Claude Code (or you)
    // changed in them while this asked is kept
    apply(plan(text, remove, settings, env).changes);
  } catch (e) {
    void host.message("error", noLinks(`Couldn't change the files: ${(e as Error).message}`));
    return "failed";
  }
  void host.message("info", remove ? "The plan usage snippet was removed. Usage bars no longer update." : "Plan usage bars are set up. They fill in after the next reply in each account's chats.");
  return "done";
}
