// What an asar archive (the app's resources/app.asar, as electron-builder packs it) has, read from its header alone

import * as fs from "node:fs";

/** The files an asar archive has, each "/<path>": its header is a pickle of the JSON's size (bytes 4–7), then the
 * JSON string's length (bytes 12–15) and the JSON (from byte 16), a tree of { files: { <name>: <node> } } */
export function asarFiles(file: string): string[] {
  const data = fs.readFileSync(file);
  type Node = { files?: Record<string, Node> };
  const out: string[] = [];
  const walk = (node: Node, at: string) => {
    for (const [name, child] of Object.entries(node.files ?? {})) {
      if (child.files) walk(child, `${at}/${name}`);
      else out.push(`${at}/${name}`);
    }
  };
  walk(JSON.parse(data.toString("utf8", 16, 16 + data.readUInt32LE(12))) as Node, "");
  return out;
}
