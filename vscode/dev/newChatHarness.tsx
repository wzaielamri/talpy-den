// The app's New Chat dialog (webview/components/NewChatDialog.tsx, in the layer that draws it: DialogLayer.tsx) on its own,
// for the app's test/newChat.test.ts (and to look at: dev/newChatHarness.html, bundle first with node esbuild.mjs
// --harness). Its form is newChatForm.ts's, by this page's query. The page keeps what it saw in window.seen: what the
// layer posted (`posts`) and the keys that reached the page's own listener (`keys`); Choose a folder… picks
// CHOSEN_FOLDER, as the app's folder dialog would. window.showNewChat() shows it (again: a dialog of a new id);
// window.tellForm(query) tells the dialog shown a newer form, that query's (other agents found); "before" is the button
// whose focus it gives back.

import "../webview/styles.css";
import { render } from "preact";
import type { DialogPageMessage } from "../../core/src/shared/dialogs";
import { DialogLayer } from "../webview/components/DialogLayer";
import { chosenFor, newChatForm } from "./newChatForm";

// (window's own, apart from the other dev pages' window.seen)
const page = window as unknown as { seen: { posts: DialogPageMessage[]; keys: string[] }; showNewChat(): void; tellForm(query: string): void };
page.seen = { posts: [], keys: [] };
window.addEventListener("keydown", (e) => page.seen.keys.push(e.key));

let id = 0;
const post = (m: DialogPageMessage) => {
  page.seen.posts.push(m);
  if (m.type === "dialogChoose") setTimeout(() => window.postMessage({ type: "dialogUpdate", id: m.id, chosen: chosenFor(m.entry, new URLSearchParams(location.search)) }, "*"), 0);
};
page.showNewChat = () =>
  window.postMessage({ type: "dialog", dialog: { kind: "newChat", id: ++id, form: newChatForm(new URLSearchParams(location.search)) } }, "*");
page.tellForm = (query) => window.postMessage({ type: "dialogUpdate", id, form: newChatForm(new URLSearchParams(query)) }, "*");

document.body.className = /light/.test(document.documentElement.dataset.theme ?? "") ? "vscode-light" : "vscode-dark";
const before = document.createElement("button");
before.id = "before";
before.type = "button";
before.textContent = "before";
document.body.appendChild(before);
before.focus();
const layer = document.createElement("div");
document.body.appendChild(layer);
render(<DialogLayer post={post} />, layer);
page.showNewChat();
