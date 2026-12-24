// What the worker that draws a PDF keeps of its own for itself, taken before the rest is taken away (seal.ts): the way
// to the frame that started it (frame.ts).
import type { ToWorker } from "./sheets";
import { seal } from "./seal";

const post = globalThis.postMessage.bind(globalThis) as unknown as (m: unknown, give: Transferable[]) => void;
export const say = (says: number[], picture: ImageBitmap | null = null) => post({ says, picture }, picture ? [picture] : []);
export function listen(told: (m: ToWorker) => void): void {
  globalThis.addEventListener("message", (e) => told((e as MessageEvent).data as ToWorker));
}

seal();
