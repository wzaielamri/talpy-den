// The build id a window and the core compare in the hello (core/src/protocol/hello.ts): "<version>+<hash>", the
// version from vscode/package.json (one shared version for every artifact) and the first 12 hex of a sha256 over
// what the core runs: core/src/**/*.ts, package/contents/code/*.py and package/contents/ui/*.mjs. Over each
// file's path from root (with "/") and its bytes, in the order of the paths, and nothing else (no times), so the
// same files give the same id on any computer, and any change in them another.

import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

// The files of the folder dir (from root, with "/") whose names end in ext, in its folders too if deep
function files(root, dir, ext, deep) {
  return readdirSync(join(root, dir), { withFileTypes: true }).flatMap((entry) => {
    const rel = `${dir}/${entry.name}`;
    if (entry.isDirectory()) return deep ? files(root, rel, ext, deep) : [];
    return entry.isFile() && entry.name.endsWith(ext) ? [rel] : [];
  });
}

export function buildId(root) {
  const { version } = JSON.parse(readFileSync(join(root, "vscode", "package.json"), "utf8"));
  const paths = [
    ...files(root, "core/src", ".ts", true),
    ...files(root, "package/contents/code", ".py", false),
    ...files(root, "package/contents/ui", ".mjs", false),
  ].sort();
  const hash = createHash("sha256");
  for (const rel of paths) {
    const bytes = readFileSync(join(root, rel));
    hash.update(`${rel}\0${bytes.length}\0`); // (so where a path or a file ends is never in doubt)
    hash.update(bytes);
  }
  return `${version}+${hash.digest("hex").slice(0, 12)}`;
}
