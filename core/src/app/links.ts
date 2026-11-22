// The one rule for what the app opens in the browser: AppHost.openExternal goes by it, and so does the app's shell
// before Electron's shell.openExternal (a link clicked on a page, a window a page asks for). Never a string from a
// page, a chat or a setting without it.

// written as http:// or https:// and a host (not a slash, a backslash or an end)
const WEB = /^https?:\/\/[^/\\?#]/i;

// An http: or https: URL with a host, as new URL gives it; else null. Only as written: a scheme's slashes the
// parser would forgive ("http:/x", "https:\\x") or leading spaces aren't a link of the web here
export function safeExternal(url: string): string | null {
  if (typeof url !== "string" || !WEB.test(url)) return null;
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return null;
  }
  if ((parsed.protocol !== "http:" && parsed.protocol !== "https:") || !parsed.hostname) return null;
  return parsed.href;
}
