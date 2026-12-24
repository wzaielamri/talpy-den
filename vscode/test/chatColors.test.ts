// The running chats' colours on the page (webview/util/chatColors.ts), given as each state comes, whatever it shows
import assert from "node:assert/strict";
import { test } from "node:test";
import type { ChatMark, Session, ViewState } from "../../core/src/shared/types";
import { chatColors, colorOfChat, colorsOnState, hexOfChat } from "../webview/util/chatColors";

const chat = (id: string, over: Partial<Session> = {}) =>
  ({ key: `.claude/${id}`, sessionId: id, chatId: id, profileDir: ".claude", state: "idle", reason: "", since: 1, startedAt: 1, pid: 1, name: id, ...over }) as Session;
const group = (sessions: Session[]) => ({ id: "g", name: "work", title: "work", profiles: [], profileKeys: [], sessions, recent: [] });
function state(here: Session[], there: Session[], marks: ChatMark[] = [], settings = { showPet: true, chatPets: 2 }): ViewState {
  return { status: { groups: [group(here)], marks }, hosts: [{ name: "box", ok: true, result: { groups: [group(there)] } }], settings } as unknown as ViewState;
}

test("every machine's running chats have a color, with a Talpy or without, picked ones theirs; with no Talpys, only the picked ones", () => {
  const here = ["a", "b", "c", "d"].map((id) => chat(id)), there = [chat("a"), chat("e", { state: "waiting" })];
  const marks = [{ chat: "b", color: "purple" }, { chat: "a", host: "box", color: "white" }, { chat: "old", color: "red" }] as ChatMark[];
  const first = state(here, there, marks);
  colorsOnState(first);
  const given = chatColors();
  const seen = (s: ViewState, id: string, host?: string) => colorOfChat(s.status, chat(id), host);
  assert.equal(given.size, 6);
  assert.equal(new Set([...given.values()].map((g) => g.color)).size, 6);
  assert.deepEqual([seen(first, "b"), seen(first, "a", "box"), seen(first, "old"), seen(first, "older")],
    [{ color: "purple", picked: true }, { color: "gray", picked: true }, { color: "red", picked: true }, { color: null, picked: false }]);
  assert.deepEqual([seen(first, "c").picked, hexOfChat(first.status, chat("b"))], [false, "#7e57c2"]);
  colorsOnState(state([...here].reverse(), there, marks));
  assert.equal(chatColors(), given, "the same chats in another order: nothing changed");
  // (moved to the background under a new id: its own still)
  colorsOnState(state([chat("moved", { movedFrom: { id: "c", at: 1 } })], [], marks));
  assert.deepEqual([...chatColors().values()].map((g) => g.color), [given.get("|c")!.color]);
  for (const settings of [{ showPet: false, chatPets: 2 }, { showPet: true, chatPets: 0 }]) {
    const none = state(here, there, marks, settings);
    colorsOnState(none);
    assert.deepEqual(["a", "b", "c"].map((id) => seen(none, id).color), [null, "purple", null]);
  }
});
