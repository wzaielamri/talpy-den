// A script with no seal at all in the place of a sealed frame's: what its sandbox and its policy keep from it on their own
// (sealed.test.ts: ORDER).

import { order } from "./frameOrder";
import { did, everywhere, inFrame, takeKeyboard } from "./attempts";

void (async () => {
  const { http, leaves, post, steals } = order;
  const lines = { http, leaves, udp: 0 };
  document.currentScript?.remove();
  // (what no window but its own can take up: a messageerror there)
  if (post) {
    const canvas = new OffscreenCanvas(4, 4);
    canvas.getContext("2d");
    const frame = new VideoFrame(canvas, { timestamp: 0 });
    return parent.postMessage(frame, "*", [frame]);
  }
  if (steals) return takeKeyboard(steals);
  if (!leaves) await everywhere(lines);
  await inFrame(lines, parent, [parent]);
  did.done = "yes";
})();
