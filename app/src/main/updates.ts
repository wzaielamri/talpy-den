// The update check's request (core/src/app/updateCheck.ts): Electron's own (the system's proxy and certificates), in a
// session of its own made at its first request, never while the check is off. The session is in memory (no cache, no
// cookie, nothing written to the profile), asks for no permission, says "talpy-den" as its User-Agent and no
// Accept-Language, and lets through one request alone, GET LATEST: any other, a redirect's too, is cancelled. GitHub
// learns nothing about you or this computer but the address it's asked from. The pages' session (security.ts
// hardenSession) still cancels everything off talpy:.

import { type Session, session as sessions } from "electron";
import { type Fetch, LATEST } from "../../../core/src/app/updateCheck";

export const UPDATES_PARTITION = "talpy-den-updates"; // (no persist: prefix: in memory)

// Whether the update session lets a request through: GET LATEST alone
export const updateRequestAllowed = (method: string, url: string): boolean => method === "GET" && url === LATEST;

function updatesSession(): Session {
  const ses = sessions.fromPartition(UPDATES_PARTITION, { cache: false });
  ses.setUserAgent("talpy-den", "");
  ses.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
  ses.setPermissionCheckHandler(() => false);
  ses.setSpellCheckerLanguages([]); // (its dictionaries not fetched: security.ts hardenSession)
  ses.setSpellCheckerEnabled(false);
  ses.webRequest.onBeforeRequest((details, callback) => callback({ cancel: !updateRequestAllowed(details.method, details.url) }));
  return ses;
}

// fetch through that session (made at the first call: after the app is ready)
export function updatesFetch(): Fetch {
  let ses: Session | undefined;
  return (url, init) => (ses ??= updatesSession()).fetch(url, init);
}
