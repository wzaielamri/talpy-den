// What's on its way into the reply box (ChatView.tsx): a picture being saved or copied to the chat's host, a file being
// named. Each goes in where the caret was as you attached it, whichever comes first; those attached together stay in
// their order.

export interface Incoming { at: number; url: string }   // (url: a pasted picture's, to show; "": a file, or one by its path)

// The box with `words` put in at a place, a space before them where they'd follow a word; from, length: what went in
export function putIn(box: string, at: number, words: string): { text: string; from: number; length: number } {
  const from = Math.min(at, box.length);
  const piece = (from > 0 && box.charAt(from - 1).trim() ? " " : "") + words + " ";
  return { text: box.slice(0, from) + piece + box.slice(from), from, length: piece.length };
}

// One has come (id, its words put in): it's no longer awaited, and those that go after it (a later place, or the same
// one attached later: `coming` is in the order they were) move on by what went in
export function cameIn(coming: Map<string, Incoming>, id: string, put: { from: number; length: number }): void {
  const at = coming.get(id)?.at ?? Infinity;
  let later = false;
  for (const [other, p] of coming) {
    if (other === id) later = true;
    else if (p.at > at || (p.at === at && later)) p.at += put.length;
  }
  coming.delete(id);
}
