// What a comparison (a chat's changed files, before and now) is, and whether a
// file is inside a folder; no VS Code in it.

import * as fs from "node:fs";
import * as path from "node:path";

export interface ComparisonItem {
  label: string;
  path: string; // the file now
  original: string; // a copy of it from before
  created: boolean; // it didn't exist before
  deleted: boolean; // it's gone now
}

// host: an SSH host's or a container's chat (pane.py --compare made it there): its paths, the files and the copies,
// are there, opened in a VS Code window connected to it
export interface Comparison {
  title: string;
  folder: string;
  items: ComparisonItem[];
  host?: string;
}

export function isComparison(x: unknown): x is Comparison {
  const c = x as Comparison;
  return (
    !!c &&
    typeof c.title === "string" &&
    (c.host === undefined || (typeof c.host === "string" && !!c.host)) &&
    Array.isArray(c.items) &&
    c.items.every(
      (i) => !!i && typeof i.path === "string" && i.path.startsWith("/") && typeof i.original === "string" && typeof i.label === "string",
    )
  );
}

// A comparison's copy as a host makes it (talpy_den.py remote_copy): absolute, under a talpy-den/changes folder, no ..
export function remoteCopy(file: string): boolean {
  return file.startsWith("/") && !file.split("/").includes("..") && file.includes("/talpy-den/changes/");
}

// Is file (followed through links) inside folder?
export function inside(file: string, folder: string): boolean {
  try {
    const real = fs.realpathSync(file);
    const base = fs.realpathSync(folder);
    return real.startsWith(base + path.sep);
  } catch {
    return false;
  }
}
