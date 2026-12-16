// An agent's Recent chats already open as its group first shows (kept open from before: the window shown, its page
// loaded anew): the agent asked for its own list as if the list had just been opened (askAgentChats with look), but only
// once the page is in sight and done starting (a check answered), and then once it's idle, so the window's start does
// no more for it. Folded meanwhile: nothing asked (opening it asks). Once a page for each group (lookOnce).

export interface LookWait {
  ready(): boolean; // the page in sight, a check answered
  watch(changed: () => void): () => void; // told when what ready reads changes; the stop
  idle(run: () => void): () => void; // run once the page is idle; the cancel
  still(): boolean; // its Recent chats still open
  ask(): void;
}

// The wait: ready, then idle, then asked if it's still open (hidden again meanwhile: waits again). The cancel
export function lookWhenSettled(w: LookWait): () => void {
  let stop: (() => void) | null = null;
  let over = false;
  const end = () => {
    over = true;
    stop?.();
    stop = null;
  };
  const wait = () => {
    if (over) return;
    if (!w.ready()) {
      stop = w.watch(() => {
        if (over || !w.ready()) return;
        stop?.();
        stop = null;
        wait();
      });
      return;
    }
    stop = w.idle(() => {
      stop = null;
      if (over) return;
      if (!w.still()) return end();
      if (!w.ready()) return wait();
      end();
      w.ask();
    });
  };
  wait();
  return end;
}

const looked = new Set<string>(); // (the groups waited for on this page, by their key)

// A group's wait, once a page (its key: groupKeyOf)
export function lookOnce(key: string, w: LookWait): void {
  if (looked.has(key)) return;
  looked.add(key);
  lookWhenSettled(w);
}
