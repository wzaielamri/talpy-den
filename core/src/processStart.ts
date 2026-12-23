// When a process started, by which it's told from a later one with its number (Linux)

import * as fs from "node:fs";

/** A process's start time (/proc/PID/stat's 22nd field); null when there's none (gone, or a zombie), and where there's no /proc */
export function startOf(pid: number | "self"): string | null {
  let stat = "";
  try {
    stat = fs.readFileSync(`/proc/${pid}/stat`, "utf8").trim();
  } catch {
    return null;
  }
  const fields = stat.slice(stat.lastIndexOf(")") + 2).split(" ");
  return stat && fields[0] !== "Z" && fields[0] !== "X" && /^\d+$/.test(fields[19] ?? "") ? fields[19] : null;
}
