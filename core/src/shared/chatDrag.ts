// A chat as VS Code's editor area takes a drag of it: a row's name on the dashboard dragged there (VS Code opens the
// resources a drag carries, its ResourceURLs, in the editor registered for them: vscode/src/chatEditor.ts, Talpy Chat
// in that tab). Its address: the chat's id as the file's name, after its SSH host's or container's name, if it has one
// (talpychat:/lab/<id>.talpychat)

export const CHAT_SCHEME = "talpychat";
const SUFFIX = ".talpychat";
const CHAT_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

// (none for a chat that has no id yet, or a host whose name can't be one part of a path)
export function chatResource(host: string, id: string): string | null {
  if (!CHAT_ID.test(id) || host.includes("/")) return null;
  return `${CHAT_SCHEME}:/${host ? `${encodeURIComponent(host)}/` : ""}${id}${SUFFIX}`;
}

// What an address names (its path, as VS Code's Uri gives it: decoded), or null
export function chatOfResource(path: string): { host: string; id: string } | null {
  const parts = path.split("/").filter(Boolean);
  const file = parts.at(-1) ?? "";
  if (parts.length > 2 || !file.endsWith(SUFFIX)) return null;
  const id = file.slice(0, -SUFFIX.length);
  return CHAT_ID.test(id) ? { host: parts.length === 2 ? parts[0] : "", id } : null;
}
