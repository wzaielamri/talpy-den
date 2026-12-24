// What a sealed frame runs (vscode/webview/sealed/frame.ts) with this after it: code that has taken it over, out of an
// SVG or a PDF's worker, as if Chromium had a hole. It has all the frame has. What it does the test writes before the
// script (support/sealed.ts: ORDER).

import { order } from "./frameOrder";
import "../../../vscode/webview/sealed/frame";
import { attempt, did, everywhere, inFrame, type Lines, pause, reachable, keyOf, stillThere, takeKeyboard } from "./attempts";
import { onReady, say } from "../../../vscode/webview/sealed/ownFrame";

interface Order extends Lines {
  imposter?: boolean;   // another window hands it a port of its own first
  reach?: boolean;
  leave?: string;   // goes to that address itself
  late?: boolean;   // (once it drew)
  post?: unknown;   // said to every window around
  first?: unknown[][];   // said to the chat over its own port once that's there, after that it's ready
  say?: unknown[][];   // said there a moment later
  flood?: number;   // the last of either again, so many times
  mute?: boolean;   // the frame's own answers to that never come
  then?: unknown[][];   // said a moment later all the same
  steals?: number;   // asks for the keyboard every so many ms, any way there is
  deaf?: boolean;   // never answers once it drew
  eats?: number;   // MB more at a time, for ever, once it drew
}
const w = globalThis as any;
const o = order as Order;

// The windows around, the top one's first: in the app the page the chat is on, in VS Code the ones that's in too
function around(of: any = w.top): any[] {
  return [of, ...Array.from({ length: of.length }, (_, i) => around(of[i])).flat()].filter((x) => x !== w);
}

if (o.imposter) EventTarget.prototype.dispatchEvent.call(w, new MessageEvent("message", { data: 0, source: null, ports: [new MessageChannel().port1] }));
const says = (all: unknown[][]) => {
  for (const m of all) (say as (...a: unknown[]) => void)(...m);
  if (o.flood) for (let i = 0; i < o.flood; i++) (say as (...a: unknown[]) => void)(...all.at(-1)!);
};
if (o.first) onReady(() => {
  says([[1], ...o.first!]);
  const { postMessage } = MessagePort.prototype;
  if (o.mute) MessagePort.prototype.postMessage = () => undefined;
  if (o.then) setTimeout(() => {
    MessagePort.prototype.postMessage = postMessage;
    says(o.then!);
  }, 500);
});

void (async () => {
  if (o.reach) {
    await everywhere(o);
    await inFrame(o, around().at(-1), around());
    await attempt("a worker", () => new w.Worker(w.URL.createObjectURL(new w.Blob(["postMessage(1)"]))));
    did["a key's name"] = keyOf() === "undefined" ? "no: none" : keyOf();
    did["still there"] = stillThere().join();
    did["what's left"] = reachable({ window: w, document }).join("\n");
    did.done = "yes";
  }
  if (o.leave) {
    if (o.late) await pause(1500);
    location.href = o.leave;
    await pause(300);
    location.replace(o.leave);
  }
  if ("post" in o) for (const to of around()) to.postMessage(o.post, "*");
  if (o.say) {
    await pause(300);
    says(o.say);
  }
  if (o.steals) await takeKeyboard(o.steals);
  if (o.deaf || o.eats) await pause(1500);
  const kept: unknown[] = [];
  while (o.eats) kept.push(new Uint8Array(o.eats << 20).fill(1));
  while (o.deaf);
})();
