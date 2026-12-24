// A script with no seal at all in the place of a PDF's worker or of its frame: what their sandbox and their policy keep
// from it on their own (sealed.test.ts: ORDER).

import { order } from "./frameOrder";
import { did, everywhere, inFrame, takeKeyboard } from "./attempts";

const inWorker = typeof document === "undefined";
void (async () => {
  const { http, leaves, post, steals } = Object.keys(order).length ? order : await new Promise<any>((r) => { onmessage = (e) => { onmessage = null; const t = new TextDecoder().decode(e.data.pdf); r(JSON.parse(t.slice(t.indexOf("\n") + 1))); }; });
  const lines = { http, leaves, udp: 0 };
  if (!inWorker) document.currentScript?.remove();
  // (what no window but its own can take up: a messageerror there)
  if (post) {
    const canvas = new OffscreenCanvas(4, 4);
    canvas.getContext("2d");
    const frame = new VideoFrame(canvas, { timestamp: 0 });
    return parent.postMessage(frame, "*", [frame]);
  }
  if (steals) return takeKeyboard(steals);
  if (!leaves) await everywhere(lines);
  if (!inWorker) await inFrame(lines, parent, [parent]);
  did.done = "yes";
})();
