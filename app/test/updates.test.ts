// The update check's request (src/main/updates.ts), on the Electron stub: a session of its own, in memory, made at the
// first request and not before, which lets GET LATEST alone through and says nothing about you. What real Electron
// sends through such a session (the headers, no cookie kept, a redirect refused, a request the filter cancels) was
// checked once against a local server: the commit that brought it says so.

import assert from "node:assert/strict";
import { test } from "node:test";
import { session } from "./electron-stub";
import { LATEST } from "../../core/src/app/updateCheck";
import { UPDATES_PARTITION, updateRequestAllowed, updatesFetch } from "../src/main/updates";

test("the update check's session: made at its first request, in memory, and it lets GET LATEST alone through", async () => {
  const fetch = updatesFetch();
  assert.equal(session.partitions.has(UPDATES_PARTITION), false, "nothing made while nothing asks (the check off)");
  const init: RequestInit = { method: "GET", headers: { "user-agent": "talpy-den" }, redirect: "error" };
  // (the stub has no https: the request fails there, after the session took it)
  await assert.rejects(fetch(LATEST, init), /no handler for https:/);
  const made = session.partitions.get(UPDATES_PARTITION);
  assert.ok(made, "made at the first request");
  assert.equal(UPDATES_PARTITION.startsWith("persist:"), false, "in memory: nothing written to the profile");
  assert.deepEqual(made.options, { cache: false });
  const ses = made.session;
  assert.deepEqual(ses.fetched, [{ url: LATEST, init }], "the request as the check asked it");
  assert.deepEqual(ses.userAgent, { agent: "talpy-den", languages: "" }, "no Electron, Chromium or system in its User-Agent, no Accept-Language");
  assert.equal(ses.spellChecker, false);
  assert.deepEqual(ses.spellCheckerLanguages, [], "no dictionary fetched");
  assert.ok(ses.permissionRequest && ses.permissionCheck, "its permissions answered");
  let granted: boolean | undefined;
  ses.permissionRequest(null, "notifications", (g) => void (granted = g), {});
  assert.equal(granted, false);
  assert.equal(ses.permissionCheck(null, "notifications", "https://api.github.com", {}), false);

  // the filter: GET LATEST, nothing else (another path, another host, a redirect's target, http:, another method)
  assert.equal(ses.allows(LATEST), true);
  for (const url of [
    "https://api.github.com/repos/wzaielamri/talpy-den/releases",
    "https://api.github.com/repos/wzaielamri/talpy-den/releases/latest?x=1",
    "https://api.github.com/repos/someone/else/releases/latest",
    "https://github.com/wzaielamri/talpy-den/releases/tag/v2.1.0",
    "http://api.github.com/repos/wzaielamri/talpy-den/releases/latest",
    "https://example.com/",
    "talpy://ui/dashboard.html",
  ]) assert.equal(ses.allows(url), false, url);
  assert.equal(ses.allows(LATEST, "POST"), false);
  assert.equal(updateRequestAllowed("HEAD", LATEST), false);

  // the same session for each request after
  await assert.rejects(fetch(LATEST, init));
  assert.equal(session.partitions.get(UPDATES_PARTITION)?.session, ses);
  assert.equal(ses.fetched.length, 2);
  // (the pages' session untouched: it still cancels everything off talpy:)
  assert.equal(session.defaultSession.userAgent, undefined);
});
