import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

// The repository root, from where the test bundles sit (core/out/test/*.test.js), whatever the cwd.
export function repoPath(...parts: string[]): string {
  return path.join(path.resolve(__dirname, "../../.."), ...parts);
}

let extension: string | undefined;

// A folder shaped as Backend(extensionPath, …) expects, vendor/code being a copy of the Python backend
// (removed at process exit). Until Backend takes the code folder itself.
export function extensionFolder(): string {
  if (extension) return extension;
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), "talpy-den-code-"));
  fs.cpSync(repoPath("package", "contents", "code"), path.join(folder, "vendor", "code"), {
    recursive: true,
    filter: (src) => path.basename(src) !== "__pycache__",
  });
  process.on("exit", () => fs.rmSync(folder, { recursive: true, force: true }));
  return (extension = folder);
}
