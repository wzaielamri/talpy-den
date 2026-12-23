"""A chat's own model and effort, picked in Talpy Chat (/model and /effort,
its picker), and its permission mode, picked from its mode tag (set_mode),
for pane.py --set-options: for that chat alone. Claude's own
/model and /effort save what you pick as your default for every new chat
(into your settings.json, whatever the chat was started with); this never
writes your settings:

- a background chat: what Claude wakes it with (its job's respawnFlags) gets
  the model and effort in place of its own. One open idle is stopped first
  and woken again at once, with no message (claude --bg --resume FULL-ID:
  live-checked on Claude Code 2.1.318, half a second, the same job, no
  "Switch model?"); one settled has them from its next message;
- a chat with no job of its own (it last ran in a terminal, closed now):
  kept for its next wake from here (talpy_den.keep_picked, go_on_with);
- not now: a chat at work or asking you something, or running commands in
  the background (claude stop would end them); and not here: one that runs
  in a terminal or VS Code's Claude (the front ends open /model there).

A module of its own (pane.py, run as a script, is compiled at every call).
Python 3.7+ and the standard library only (the SSH host backend too).
"""
import json
import os
import time

import talpy_den as td

MODEL_ALIASES = ("opus", "sonnet", "fable", "haiku")
DEFAULT_WORDS = ("", "default")  # (/model default: Claude's own)


def pick_value(value, known=None):
    """A picked model or effort as claude takes it: None (not changed), ""
    (Claude's default) or the name; ValueError for one that isn't."""
    if value is None:
        return None
    value = value.strip()
    if value.lower() in DEFAULT_WORDS:
        return ""
    if known is not None:
        if value.lower() not in known:
            raise ValueError(f"Not an effort level: {value} (one of {', '.join(known)})")
        return value.lower()
    if not td.MODEL_NAME.match(value):
        raise ValueError(f"Not a model: {value}")
    return value.lower() if value.lower() in MODEL_ALIASES else value


def label(model, effort):
    """"Sonnet · medium effort", as the answer says it."""
    words = []
    if model is not None:
        words.append(td.model_label(model) or (model.capitalize() if model.isalpha() else model) if model
                     else "Default model")
    if effort is not None:
        words.append("ultracode, with xhigh effort" if effort == td.ULTRACODE else f"{effort} effort" if effort
                     else "default effort" if words else "Default effort")
    return " · ".join(words)


def job_record(profile, chat_id):
    """Its own background job's record (jobs/<id8>/state.json), or None."""
    record = td.read_json(profile.path / "jobs" / chat_id[:8] / "state.json")
    return record if isinstance(record, dict) and record.get("sessionId") == chat_id else None


def options_now(home, profile, chat_id, ultracode=False, record=False, profiles=()):
    """What a chat uses now, for Talpy Chat's model and effort lists to mark
    (pane.py --conversation's "options"): {"model", "effort", "ultracode",
    "next"}. From what Claude wakes it with (its job's saved options; ""
    where they name none: Claude's default), else what you picked here for
    its next wake ("next"), else what it last ran on (its last reply's model,
    e.g. "claude-opus-5-5", and its status line's effort; None where that
    isn't known). An effort of "ultracode" is xhigh with ultracode on;
    otherwise ultracode is as the chat last noted it (talpy_den's peek).
    record: its job's record when read already (job_record). A chat on
    several accounts (of profiles) goes on as it last ran on any of them
    (talpy_den.ran_last), this one's older job or not."""
    record = job_record(profile, chat_id) if record is False else record
    ran = td.ran_last(home, profiles, chat_id, profile) if profiles else None
    if ran is None and record is not None and isinstance(record.get("respawnFlags"), list):
        saved = td.saved_flags(record["respawnFlags"])
        effort = saved.get("effort", "")
        return {"model": saved.get("model", ""), "effort": "xhigh" if effort == td.ULTRACODE else effort,
                "ultracode": effort == td.ULTRACODE or (ultracode and not effort), "next": False}
    picked = td.picked_options(home, chat_id)
    model, effort = (ran["model"], ran["effort"]) if ran else td.chat_model(home, profile, chat_id)
    model, effort = picked.get("model", model), picked.get("effort", effort)
    if effort == td.ULTRACODE:
        return {"model": model, "effort": "xhigh", "ultracode": True, "next": bool(picked)}
    return {"model": model, "effort": effort, "ultracode": bool(ultracode) and "effort" not in picked, "next": bool(picked)}


def write_flags(state_path, chat_id, model, effort, mode=None):
    """Its job's saved options with the model, effort and permission mode in
    place of its own (in one go, its file's mode kept): whether they're
    there now."""
    import shutil
    job = td.read_json(state_path)
    flags = job.get("respawnFlags") if isinstance(job, dict) and job.get("sessionId") == chat_id else None
    if not isinstance(flags, list) or not all(isinstance(f, str) for f in flags):
        return False
    tmp = state_path.with_name(f".{state_path.name}.{os.getpid()}.tmp")
    try:
        with open(tmp, "w", encoding="utf-8") as f:
            json.dump(dict(job, respawnFlags=td.replace_options(flags, model, effort, mode)), f)
        shutil.copymode(state_path, tmp)
        os.replace(tmp, state_path)
    except OSError:
        try:
            os.unlink(tmp)
        except OSError:
            pass
        return False
    return True


def ran_elsewhere(home, profiles, chat_id, profile):
    """What a chat on several accounts last ran with (talpy_den.ran_last), as
    write_flags takes it: None where that isn't known, or for any other chat."""
    ran = td.ran_last(home, profiles, chat_id, profile) or {}
    mode = "default" if ran.get("mode") == "manual" else ran.get("mode")
    return {"model": ran.get("model"), "effort": ran.get("effort"), "mode": mode if mode in td.GO_ON_MODES else None}


def let_go(profiles, runs_on, chat_id, job_id, wait):
    """Wait till no process has the chat open and Claude's background
    service no longer holds its job (claude --bg --resume would start a copy
    meanwhile): whether it let go."""
    held = lambda: any(e.get("sessionId") == chat_id for e, _, _ in td.live_entries_all(profiles)) \
        or td.daemon_holds([runs_on], sorted({job_id, chat_id[:8]}))
    deadline = time.time() + wait
    while held():
        if time.time() >= deadline:
            return False
        time.sleep(0.1)
    return True


def set_options(home, extra_dirs, profile_key, chat_id, model=None, effort=None, claude=None, prefix=(),
                wait=td.END_WAIT):
    """Set a chat's own model and effort (None: as it is; "" or "default":
    Claude's default): {"ok", "message", "how": "now" (it goes on with them
    at once) | "next" (from your next message) | "terminal" (not from here),
    "model", "effort"}. One wake of a chat at a time (talpy_den.wake_lock).
    A chat Claude moved to the background under a new id gets them there, as
    its go-on goes on there (talpy_den.continuation): never the old id, whose
    process may live on, idle, and would be stopped and woken again, a second
    copy of the conversation at work."""
    try:
        model = pick_value(model)
        effort = pick_value(effort, td.EFFORT_LEVELS + (td.ULTRACODE,))
    except ValueError as exc:
        return {"ok": False, "message": str(exc)}
    if model is None and effort is None:
        return {"ok": False, "message": "Pick a model or an effort level"}
    if not td.valid_id(chat_id):
        return {"ok": False, "message": f"Not a chat: {chat_id}"}
    profiles = td.discover_profiles(home, extra_dirs)
    profile = next((p for p in profiles if td.matches_profile(p, profile_key)), None)
    profile = td.account_of(home, profiles, chat_id, profile)  # (the account it was moved to since)
    if profile is None or td.transcript_path(profile, chat_id) is None:
        return {"ok": False, "message": "That chat isn't on this account anymore"}
    now_id = td.continuation(home, extra_dirs, profile.key, chat_id)
    if now_id != chat_id:
        chat_id = now_id
        profile = next((p for p in [profile] + profiles if td.transcript_path(p, chat_id) is not None), profile)
    with td.wake_lock(home, chat_id) as waited:
        if waited:
            td.wake_settle(home, extra_dirs, chat_id)
        answer = set_now(home, profiles, profile, chat_id, model, effort, claude, prefix, wait)
    return dict(answer, model=model, effort=effort)


def set_now(home, profiles, profile, chat_id, model, effort, claude, prefix, wait):
    """set_options' change, under its lock."""
    said = label(model, effort)
    for entry, runs_on in td.open_chats(profiles, chat_id, profile):
        if entry.get("kind") != "bg" or not td.valid_id(entry.get("jobId") or "") or entry.get("parkedJobId"):
            return {"ok": False, "how": "terminal",
                    "message": "It runs in a terminal: change its model there (Claude saves it as your default for "
                               "new chats too)"}
        state = td.session_state(entry)
        if state == "waiting":
            return {"ok": False, "message": "It's asking you something: answer that first"}
        shell = entry.get("status") == "shell"  # (its turn over, a command it started running on)
        if state != "idle" and not shell:
            return {"ok": False, "message": "Claude is at work: pick it again once this turn ends"}
        commands = td.background_commands(entry, runs_on)
        if commands or shell:
            return {"ok": False, "message": "It runs " + (f"{len(commands)} commands" if len(commands) > 1 else "a command")
                    + " in the background" + (" (" + ", ".join(commands[:3]) + ")" if commands else "")
                    + ": changing its model stops it, and them. Pick it again once they're done"}
        job_id = entry["jobId"]
        state_path = runs_on.path / "jobs" / job_id / "state.json"
        record = td.read_json(state_path)
        if not (isinstance(record, dict) and record.get("sessionId") == chat_id):
            return {"ok": False, "message": "Its background job isn't one Talpy Den can change"}
        twice = td.open_twice(profiles, chat_id)
        if twice:
            return {"ok": False, "message": twice}
        claude = claude or td.find_claude(home, ask_shell=True)
        folder = entry.get("cwd") if isinstance(entry.get("cwd"), str) and os.path.isdir(entry["cwd"]) else \
            (td.chat_folder(td.transcript_path(profile, chat_id)) or str(home))
        why = td.background_unready(runs_on, folder, home, claude)   # (said before it's stopped: it wouldn't wake)
        if why:
            return {"ok": False, "message": why}
        ok, message = td.stop_background(runs_on, job_id, record, home, claude)
        if not ok:
            return {"ok": False, "message": message}
        if not let_go(profiles, runs_on, chat_id, job_id, wait):
            return {"ok": False, "message": "Its background job didn't let go of it in time: your next message wakes "
                                            "it, then pick it again"}
        if not write_flags(state_path, chat_id, model, effort):
            return {"ok": False, "message": "Couldn't change its saved options: your next message wakes it as it was"}
        ok, message, _job = td.start_background(runs_on, folder, None, home, claude, prefix=prefix, resume=chat_id)
        if not ok:
            return {"ok": True, "how": "next",
                    "message": f"{said} for this chat: it stopped and didn't wake again ({message}); your next "
                               "message wakes it with them"}
        return {"ok": True, "how": "now", "message": f"{said} for this chat from now on"}
    # not open: its own job's saved options, else kept for its next wake from here
    state_path = profile.path / "jobs" / chat_id[:8] / "state.json"
    record = td.read_json(state_path)
    if isinstance(record, dict) and record.get("sessionId") == chat_id:
        # (on several accounts, and it ran on another since: what you didn't pick is as it ran there)
        ran = ran_elsewhere(home, profiles, chat_id, profile)
        if not let_go(profiles, profile, chat_id, chat_id[:8], wait) or not write_flags(
                state_path, chat_id, ran["model"] if model is None else model, ran["effort"] if effort is None else effort,
                ran["mode"]):
            return {"ok": False, "message": "Couldn't change its saved options: try again in a moment"}
    else:
        td.keep_picked(home, chat_id, model, effort)
    return {"ok": True, "how": "next", "message": f"{said} for this chat, from your next message"}


def set_mode(home, extra_dirs, profile_key, chat_id, mode, wait=td.END_WAIT):
    """Set a chat's permission mode (its mode tag's pick): {"ok", "message",
    "how": "now" (it has it now) | "next" (from your next message) |
    "terminal" (not from here), "mode"}. Never your settings:
    - a background chat that runs: Shift+Tab pressed in it till Claude says
      the mode (talpy_den.mode_live), also while it works; not while it asks
      you something;
    - one at rest with a background job of its own: what Claude wakes it with
      (its job's respawnFlags) gets the mode;
    - one with no job (it last ran in a terminal, closed now): kept for its
      next wake from here (talpy_den.keep_picked, go_on_with);
    - not here: one open in a terminal or VS Code's Claude panel, where
      Shift+Tab changes it.
    One wake of a chat at a time (talpy_den.wake_lock); a chat Claude moved to
    the background under a new id gets it there (as set_options)."""
    mode = "default" if mode == "manual" else (mode or "").strip()
    if mode not in td.PERMISSION_MODES:
        return {"ok": False, "message": f"Not a permission mode: {mode or '(none)'}"}
    if not td.valid_id(chat_id):
        return {"ok": False, "message": f"Not a chat: {chat_id}"}
    profiles = td.discover_profiles(home, extra_dirs)
    profile = next((p for p in profiles if td.matches_profile(p, profile_key)), None)
    profile = td.account_of(home, profiles, chat_id, profile)  # (the account it was moved to since)
    if profile is None or td.transcript_path(profile, chat_id) is None:
        return {"ok": False, "message": "That chat isn't on this account anymore"}
    now_id = td.continuation(home, extra_dirs, profile.key, chat_id)
    if now_id != chat_id:
        chat_id = now_id
        profile = next((p for p in [profile] + profiles if td.transcript_path(p, chat_id) is not None), profile)
    with td.wake_lock(home, chat_id) as waited:
        if waited:
            td.wake_settle(home, extra_dirs, chat_id)
        answer = set_mode_now(home, profiles, profile, chat_id, mode, wait)
    return dict(answer, mode=mode)


def set_mode_now(home, profiles, profile, chat_id, mode, wait):
    """set_mode's change, under its lock."""
    title = td.MODE_TITLES[mode]
    for entry, runs_on in td.open_chats(profiles, chat_id, profile):
        if entry.get("kind") != "bg" or not td.valid_id(entry.get("jobId") or "") or entry.get("parkedJobId"):
            where = "VS Code's Claude panel" if entry.get("entrypoint") == "claude-vscode" else "a terminal"
            return {"ok": False, "how": "terminal", "message": f"It runs in {where}: Shift+Tab there changes its mode"}
        ok, message = td.mode_live(entry, runs_on, mode)
        return {"ok": ok, "how": "now" if ok else "", "message": message}
    if mode not in td.GO_ON_MODES:   # (bypass permissions: Claude starts a background chat in it only when allowed)
        return {"ok": False, "message": "Claude wakes a background chat in bypass permissions only when it was started "
                                        "with it: start it in a terminal (claude --dangerously-skip-permissions)"}
    # at rest: its own job's saved options, else kept for its next wake from here
    state_path = profile.path / "jobs" / chat_id[:8] / "state.json"
    record = td.read_json(state_path)
    if isinstance(record, dict) and record.get("sessionId") == chat_id:
        ran = ran_elsewhere(home, profiles, chat_id, profile)   # (as set_now)
        if not let_go(profiles, profile, chat_id, chat_id[:8], wait) \
                or not write_flags(state_path, chat_id, ran["model"], ran["effort"], mode):
            return {"ok": False, "message": "Couldn't change its saved options: try again in a moment"}
    else:
        td.keep_picked(home, chat_id, mode=mode)
    return {"ok": True, "how": "next", "message": f"Switches to {title.lower()} with its next message"}
