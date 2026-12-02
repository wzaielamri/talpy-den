// The XDG base directories as the desktop's own programs search them (the user's folder first, then the system's): the
// config folders ($XDG_CONFIG_HOME, then $XDG_CONFIG_DIRS, /etc/xdg) and the data folders ($XDG_DATA_HOME, then
// $XDG_DATA_DIRS, /usr/local/share and /usr/share). A relative path in them is passed over, as the spec says.

import * as path from "node:path";

type Env = Readonly<NodeJS.ProcessEnv>;

const home = (env: Env) => env.HOME ?? "";
const listed = (value: string | undefined, fallback: string) => (value && value.trim() ? value : fallback).split(":").filter((d) => path.isAbsolute(d));
const own = (value: string | undefined, fallback: string) => (value && path.isAbsolute(value) ? value : fallback);

export function configDirs(env: Env): string[] {
  return [own(env.XDG_CONFIG_HOME, path.join(home(env), ".config")), ...listed(env.XDG_CONFIG_DIRS, "/etc/xdg")];
}

export function dataDirs(env: Env): string[] {
  return [own(env.XDG_DATA_HOME, path.join(home(env), ".local", "share")), ...listed(env.XDG_DATA_DIRS, "/usr/local/share:/usr/share")];
}
