// What Talpy Den's own requests share (the app's update check, a model server's model list): fetch's shape, and a
// response's body read with a cap. No request is made here.

// fetch's shape (the app's session's, Node's, or a test's)
export type Fetch = (url: string, init: RequestInit) => Promise<Response>;

// A response's body as text, most bytes at most (more: an error, and the rest isn't read)
export async function readAtMost(response: Response, most: number): Promise<string> {
  if (!response.body) return "";
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > most) {
      await reader.cancel().catch(() => undefined);
      throw new Error(`the answer is over ${most} bytes`);
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks).toString("utf8");
}
