import * as path from "node:path";

// The repository root, from where the test bundles sit (core/out/test/*.test.js), whatever the cwd.
export function repoPath(...parts: string[]): string {
  return path.join(path.resolve(__dirname, "../../.."), ...parts);
}
