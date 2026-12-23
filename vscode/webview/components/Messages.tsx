import type { ViewState } from "../../../core/src/shared/types";
import { post } from "../env";
import { IconButton } from "./IconButton";
import { I } from "../util/icons";

// What the last action came to: under the header on every tab (a plan is deleted on Projects, a rule revoked on
// Permissions), where it stays while the page scrolls
export function ActionLines({ state }: { state: ViewState }) {
  return state.actionError || state.actionInfo ? (
    <div class="action-lines">
      {state.actionError ? (
        <div class="msg error" role="alert">
          {state.actionError}
        </div>
      ) : null}
      {state.actionInfo ? (
        <div class="msg info" role="status">
          {state.actionInfo}
        </div>
      ) : null}
    </div>
  ) : null;
}

// What went wrong outside the list: the status itself, the platform; and a
// reminder when the data is made up.
export function Messages({ state }: { state: ViewState }) {
  return (
    <>
      {state.demo ? (
        <div class="msg banner" role="note">
          Demo data — run “Talpy Den: Toggle Demo Data” to go back
        </div>
      ) : null}
      {state.errorText ? (
        <div class="msg error" role="alert">
          {state.errorText}
        </div>
      ) : null}
      {state.platformNote ? <div class="msg muted">{state.platformNote}</div> : null}
      {state.digest ? (
        // What happened while you were away (away.ts)
        <div class="msg digest" role="status">
          <div class="digest-head">
            <strong class="digest-title">{state.digest.title}</strong>
            <IconButton icon={I.close} label="Close" title="Close This Summary" onClick={() => post({ type: "dismissDigest" })} />
          </div>
          {state.digest.lines.map((line, i) => (
            <div key={i} class="digest-line">
              {line}
            </div>
          ))}
          {state.digest.first ? (
            <button type="button" class="link" onClick={() => post({ type: "open", chat: state.digest!.first! })}>
              Open {state.digest.first.name}
            </button>
          ) : null}
        </div>
      ) : null}
    </>
  );
}
