// The packaged Electron against npm's (node_modules/electron/dist), which its install.js checked against the npm
// package's own checksums: the packages' files (rpm.test.ts, deb.test.ts) are those, but for the binary's fuses

import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as path from "node:path";

// An Electron binary's fuse wire (@electron/fuses: after its sentinel, the wire's version, 1, its length, then a byte a
// fuse, "1" on, "0" off, "r" removed): where its fuses start and end in it
const SENTINEL = "dL7pKGdnNz796PbbjQWNKmHXBZaB9tsX";
function wireAt(data: Buffer, binary: string): [number, number] {
  const at = data.indexOf(SENTINEL);
  assert.ok(at >= 0 && data.indexOf(SENTINEL, at + 1) < 0, `${binary} has one fuse wire`);
  const wire = at + SENTINEL.length;
  assert.equal(data[wire], 1, "fuse wire version 1");
  return [wire + 2, wire + 2 + data[wire + 1]];
}

/** The fuses of an Electron binary, a character each */
export function fuseWire(binary: string): string {
  const data = fs.readFileSync(binary);
  return data.subarray(...wireAt(data, binary)).toString("latin1");
}

/** What in a packaged app's folder isn't npm's Electron's (dist) nor the app's own, or isn't as npm's Electron has it, a
 * line each: none for a package that has all of it, byte for byte, but the fuses of its binary (executable) */
export function notNpmsElectron(app: string, dist: string, executable: string): string[] {
  const files = (dir: string) => fs.readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((e) => !e.isDirectory()).map((e) => path.relative(dir, path.join(e.parentPath, e.name)));
  // (names electron-builder gives them, and what the app adds: electron-builder.yml, the AppArmor profile)
  const named: Record<string, string> = { electron: executable, LICENSE: "LICENSE.electron.txt" };
  const own = /^resources\/(app\.asar$|apparmor-profile$|core\/|licenses\/)/;
  const theirs = new Map(files(dist).map((f) => [named[f] ?? f, f]));
  const found: string[] = [];
  for (const file of files(app)) if (!own.test(file) && !theirs.has(file)) found.push(`${file}: not Electron's`);
  for (const [file, from] of theirs) {
    const packaged = path.join(app, file), stock = path.join(dist, from);
    if (!fs.lstatSync(packaged, { throwIfNoEntry: false })?.isFile()) {
      found.push(`${file}: not there`);
      continue;
    }
    const [a, b] = [fs.readFileSync(packaged), fs.readFileSync(stock)];
    if (from === "electron") for (const data of [a, b]) data.fill(0, ...wireAt(data, file));
    if (!a.equals(b)) found.push(`${file}: changed`);
  }
  return found.sort();
}
