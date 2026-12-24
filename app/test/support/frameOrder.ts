// (what the test wrote before the script: read before anything of it is sealed)
export const order = { ...(globalThis as any).ORDER };
// The frame's page hidden after so many ms, as only it hears of it
if (order.hides) {
  const event = new Event("visibilitychange"), say = EventTarget.prototype.dispatchEvent;
  let hidden = false;
  Object.defineProperty(Document.prototype, "hidden", { get: () => hidden, configurable: true });
  setTimeout(() => {
    hidden = true;
    Reflect.apply(say, document, [event]);
  }, order.hides);
}
// Its timers so slow that they never come
if (order.slow) (globalThis as any).setTimeout = () => 0;
