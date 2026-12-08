// About Talpy Den: the app's About, as VS Code's Help → About is VS Code's. The … menu has it after Command Palette...,
// and the command menu as "Talpy Den: About Talpy Den". A modal message names the app and lists its version (this
// build's, BUILD: "<version>+<hash>", the hash over what the core runs) and what it runs on, in VS Code's words;
// Copy puts those lines on the clipboard (for a bug report), OK closes it.

import type { HostServices } from "../host";
import { BUILD } from "../protocol/version";

// What the app runs on (the main process's process.versions, os): any it lacks left out
export interface AboutFacts { electron?: string; chromium?: string; node?: string; os: string }

// About's lines, one fact each: "Version: 1.27.0", "Build: 0123456789ab", Electron, Chromium, Node.js, OS
export function aboutDetail(build: string, facts: AboutFacts): string {
  const [version, hash] = build.split("+", 2);
  const line = (name: string, value: string | undefined) => (value ? [`${name}: ${value}`] : []);
  return [...line("Version", version), ...line("Build", hash), ...line("Electron", facts.electron),
    ...line("Chromium", facts.chromium), ...line("Node.js", facts.node), ...line("OS", facts.os)].join("\n");
}

export async function showAbout(host: Pick<HostServices, "message" | "clipboard">, facts: AboutFacts, build = BUILD): Promise<void> {
  const detail = aboutDetail(build, facts);
  const copy = { title: "Copy" };
  const ok = { title: "OK", isCloseAffordance: true };
  if ((await host.message("info", "Talpy Den", { modal: true, detail }, copy, ok)) === copy) await host.clipboard.write(detail);
}
