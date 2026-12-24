#!/usr/bin/env python3
"""Share a Claude Code chat between your Claude profiles, so another account
can continue it (jump.py's --share, --continue and --unshare).

A shared chat is one transcript file hard-linked into each profile's
projects/<project>/ folder: every profile lists it with its own chats, and
whichever account continues it writes to that same file. The chat's folders
(projects/<project>/<id>/: subagents and tool results; file-history/<id>/:
undo checkpoints; tasks/<id>/: its task list; uploads/<id>/: files you gave
it) move to a store, and each profile gets a symlink to them, so Claude
cleaning up one profile never takes them from the others:

    ~/.local/share/claude-status/shared-chats/<project>/   ($XDG_DATA_HOME)
        <id>.jsonl           one more link to the transcript
        <id>/                the chat's folder
        <id>.file-history/   its undo checkpoints
        <id>.tasks/          its task list
        <id>.uploads/        the files you gave it

What the store keeps of a chat that's one account's again, or that no
account has any more, is taken out once a day (settle, and cleanup.py's
sweep_shared).

A chat shared this way by another tool, into a store of its own, is found
through the profiles' links and handled where it is. talpy_den.py tells
shared chats apart by the transcript's inode, whoever shared them.

Claude now and then writes a chat's transcript anew instead of adding to it
(it trims a long one after a compaction, say): the account it runs on then
has another file than the others, which stay behind. Such copies are joined
again (join_copies) before a chat is shared, moved or kept on one account.
The same goes for the chat's plan (bring_plan), which Claude writes anew at
each change.

A chat can be open in only one Claude session at a time (two would write the
same file): a chat a session has open isn't shared or unshared.
Nothing here starts Claude or sends anything anywhere.

On an SSH host, remote.py runs this file's main() (python3 with
talpy_den.py loaded first, remote.host_script), for the host's own
profiles:

    --share CHAT_ID [--profile PROFILE]   share it with every profile (from PROFILE's copy)
    --continue CHAT_ID --profile PROFILE  share it with PROFILE if needed; the command reopening it there
    --unshare CHAT_ID --profile PROFILE   keep it only on PROFILE
    --join CHAT_ID                        make the copies of it that came apart one again (join_copies)
    --who CHAT_ID                         the accounts that have it, "on" (who_has)
    --delete-chat CHAT_ID | --delete-plan SLUG [--profile PROFILE] | --delete-memory KEY [--describe]
                                          to the Trash (--describe: the question to ask first),
                                          with accounts.py loaded too (remote.delete)
    --move-plan SLUG [--profile PROFILE] [--into FOLDER | --back] [--no-setting] [--if-exists keep|replace]
                [--describe]              a plan into its project's plans folder, or back (move_plan)
    [--config-dir DIR]... [--remote]      extra Claude config dirs; the JSON after a marker line
"""

import contextlib
import ctypes
import errno
import fcntl
import json
import os
import re
import shutil
import subprocess
import sys
import time
from pathlib import Path

import talpy_den as td

# Claude's projects/<project> folder: the project's path with every other character as "-"
PROJECT_KEY = re.compile(r"^[A-Za-z0-9._-]+$")
TRANSCRIPT, FOLDER, CHECKPOINTS, TASKS, UPLOADS = "transcript", "folder", "checkpoints", "tasks", "uploads"
HISTORY = (FOLDER, CHECKPOINTS)  # (what the chat is, with its transcript: another chat's of the same id is left alone)
BESIDE = (TASKS, UPLOADS)  # (what goes with it: an account can have an older one of its own)
FOLDERS = HISTORY + BESIDE
IN_ACCOUNT = {CHECKPOINTS: "file-history", TASKS: "tasks", UPLOADS: "uploads"}  # (a profile's folder with one for each chat)
IN_STORE = {TRANSCRIPT: "%s.jsonl", FOLDER: "%s", CHECKPOINTS: "%s.file-history", TASKS: "%s.tasks", UPLOADS: "%s.uploads"}
STORED = re.compile(r"^([0-9a-fA-F]{8}(?:-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12})(?:\.(?:jsonl|file-history|tasks|uploads))?$")
SET_ASIDE = ".jsonl.superseded-"  # (<id>.jsonl.superseded-<time>: a transcript Claude Code put another in the place of)
GONE = "isn't there anymore"  # (how a delete says that there's no such thing)
TRASH_FAILS = (OSError, ValueError, subprocess.SubprocessError)  # what moving to the Trash can raise


store_root = td.shared_store  # (home): the store's folder


def why_failed(exc):
    """An error in words: "No space left on device", not Python's own line
    of it, with its number and paths."""
    return getattr(exc, "strerror", None) or str(exc)


@contextlib.contextmanager
def one_at_a_time(root):
    """One change of who has which chat at a time on this machine, whichever
    window asks: two at once could each take the copy the other keeps."""
    try:
        root.parent.mkdir(parents=True, exist_ok=True)
        lock = open(str(root.parent / "sharing.lock"), "a")
    except OSError:  # (no such folder can be made: nothing can be shared there either)
        yield
        return
    with lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        yield


def in_profile(profile, key, chat_id, part):
    """Where a part of the chat is in a profile (its real folder). key: the
    project folder, or project_keys' for each account its own."""
    if callable(key):
        key = key(profile)
    if part == TRANSCRIPT:
        return profile.real / "projects" / key / f"{chat_id}.jsonl"
    if part == FOLDER:
        return profile.real / "projects" / key / chat_id
    return profile.real / IN_ACCOUNT[part] / chat_id


def in_store(folder, chat_id, part):
    """Where a part of the chat is in a store folder (<store>/<project>)."""
    return folder / (IN_STORE[part] % chat_id)


def same(a, b):
    try:
        return os.path.samefile(str(a), str(b))
    except OSError:
        return False


def present(path):
    return path.exists() or path.is_symlink()


def target(link):
    """What a symlink points to, resolved (also when it's gone)."""
    return Path(os.path.realpath(str(link)))


def inside(path, folder):
    try:
        return os.path.commonpath([str(path), str(folder)]) == str(folder)
    except ValueError:
        return False


def links(path):
    try:
        return os.stat(str(path)).st_nlink
    except OSError:
        return 0


def entry(path):
    """The directory entry a path names, through linked folders: two profiles
    whose projects/ is one folder (a symlink, or a bind mount, which no path
    shows: hence its folder's device and inode) reach the same entry, which is
    one copy of the chat, not two."""
    real = os.path.realpath(str(path))
    try:
        folder = os.stat(os.path.dirname(real))
    except OSError:
        return real
    return folder.st_dev, folder.st_ino, os.path.basename(real)


def swap(a, b):
    """Exchange what two paths of one filesystem name, in one step: neither is
    ever missing. OSError where the system or the filesystem can't (NFS)."""
    libc = ctypes.CDLL(None, use_errno=True)
    try:
        if sys.platform == "darwin":
            failed = libc.renamex_np(os.fsencode(str(a)), os.fsencode(str(b)), 2)  # RENAME_SWAP
        else:
            failed = libc.renameat2(-100, os.fsencode(str(a)), -100, os.fsencode(str(b)), 2)  # AT_FDCWD, RENAME_EXCHANGE
    except AttributeError:  # (an older system's C library)
        raise OSError(errno.ENOSYS, os.strerror(errno.ENOSYS))
    if failed:
        raise OSError(ctypes.get_errno(), os.strerror(ctypes.get_errno()))


def on_its_way(path):
    """Where a file or folder is till it takes path's place: a name of its own
    beside it, always the same, so that one cut off there is found (mend)."""
    return path.with_name(f".{path.name}.new")


def move_folder(src, dst):
    """Move the folder src to dst, which isn't there; to another disk, whole
    or not at all (a full one is left as it was)."""
    try:
        os.rename(str(src), str(dst))
        return
    except OSError as exc:
        if exc.errno != errno.EXDEV:
            raise
    tmp = dst.with_name(f".{dst.name}.{os.getpid()}.tmp")
    try:
        shutil.copytree(str(src), str(tmp), symlinks=True)
        os.rename(str(tmp), str(dst))
    except OSError:
        shutil.rmtree(str(tmp), ignore_errors=True)
        raise
    shutil.rmtree(str(src))


def bring_back(here, was, running=False):
    """The folder was, in the store, is at here again, where a link to it is.
    running: a Claude may be writing in it, so in one step or not at all
    (False: it can't be here)."""
    try:
        swap(here, was)
    except OSError:
        if running:
            return False
        coming = on_its_way(here)
        move_folder(was, coming)
        os.unlink(str(here))
        os.rename(str(coming), str(here))
        return True
    with contextlib.suppress(OSError):  # (a link to itself now: settle takes one that stays)
        os.unlink(str(was))
    return True


def put_in_store(here, there, running=False):
    """bring_back undone: the folder here is there, in the store, and here is
    a link to it; in one step, or (running: not at all) in two."""
    there.parent.mkdir(parents=True, exist_ok=True)
    try:
        if not os.path.islink(str(there)):
            os.symlink(str(there), str(there))  # (what here becomes)
        swap(here, there)
    except OSError:
        if os.path.islink(str(there)):
            os.unlink(str(there))
        if not running:
            move_folder(here, there)
            os.symlink(str(there), str(here))


def mend(sharers, keys, chat_id, store, running=False):
    """A change of who has the chat that was cut off (killed, the computer
    off) is put right before the next one: a folder on its way to an account
    gets there, and one that's an account's own again while others still have
    a link to where it was in the store is there again, for all of them."""
    for path in [in_profile(p, keys, chat_id, TRANSCRIPT) for p in sharers] + [store[TRANSCRIPT]]:
        if os.path.isfile(str(on_its_way(path))):
            os.unlink(str(on_its_way(path)))  # (one more link to it: replace_link)
    for part in FOLDERS:
        there = store[part]
        heres = [in_profile(p, keys, chat_id, part) for p in sharers]
        for here in heres:
            coming = on_its_way(here)
            if not coming.is_dir():
                continue
            if os.path.islink(str(here)):
                os.unlink(str(here))
            if present(here):
                merge_into(coming, here)
            else:
                os.rename(str(coming), str(here))
        if os.path.isdir(str(there)) or not any(os.path.islink(str(h)) and target(h) == there for h in heres):
            continue
        own = [h for h in heres if os.path.isdir(str(h)) and not os.path.islink(str(h))]
        if own:
            put_in_store(max(own, key=changed_at), there, running)


def changed_at(folder):
    """When a folder, or a file right in it, changed last."""
    return max([td.mtime(folder) or 0] + [td.mtime(f) or 0 for f in folder.iterdir()])


def transcripts(profile, chat_id):
    """Every file of this id a profile has: Claude can leave one behind under
    another project folder when a chat moves."""
    return sorted(profile.real.glob(f"projects/*/{chat_id}.jsonl")) if td.valid_id(chat_id) else []


def older_files(profile, chat_id):
    """The transcripts of a chat Claude Code set aside in a profile (SET_ASIDE)."""
    return sorted(profile.real.glob(f"projects/*/{chat_id}{SET_ASIDE}*")) if td.valid_id(chat_id) else []


def merge_into(src, dst):
    """Move what's in the folder src into the folder dst (whatever dst
    doesn't have yet), then remove src if that emptied it."""
    for child in list(src.iterdir()):
        there = dst / child.name
        if not present(there):
            shutil.move(str(child), str(there))
        elif child.is_dir() and not child.is_symlink() and there.is_dir():
            merge_into(child, there)
    try:
        src.rmdir()
    except OSError:
        pass  # something both had: left where it was


def copies(profiles, chat_id):
    """The profiles that have this chat, grouped by file: [[(profile, transcript)]],
    the file most profiles link to first (then the newest)."""
    groups = []
    for p in profiles:
        path = td.transcript_path(p, chat_id)
        if path is None or path.is_symlink() or not path.is_file():
            continue
        for g in groups:
            if same(g[0][1], path):
                g.append((p, path))
                break
        else:
            groups.append([(p, path)])
    groups.sort(key=lambda g: (-len(g), -(td.mtime(g[0][1]) or 0)))
    return groups


LINE_UUID = re.compile(rb'"uuid":\s*"([0-9A-Za-z-]{8,64})"')
JOIN_READ = 1 << 20  # a transcript is read 1 MB at a time


def last_message(path):
    """The uuid of a transcript's newest entry that has one, read from its
    end; None if none has."""
    try:
        size = os.stat(str(path)).st_size
        nbytes = 65536
        with open(str(path), "rb") as f:
            while True:
                f.seek(max(0, size - nbytes))
                found = LINE_UUID.findall(f.read(min(size, nbytes)))
                if found:
                    return found[-1]
                if nbytes >= size:
                    return None
                nbytes *= 8
    except OSError:
        return None


def begins_with(path, start):
    """Whether the file path begins with all of the file start."""
    try:
        with open(str(path), "rb") as a, open(str(start), "rb") as b:
            while True:
                part = b.read(JOIN_READ)
                if not part:
                    return True
                if a.read(len(part)) != part:
                    return False
    except OSError:
        return False


def goes_on_from(path, older):
    """Whether the transcript path has the newest message of older: the same
    chat, which went on in path alone. (older may still hold earlier ones
    that path has no more: Claude trims a long transcript.)"""
    last = last_message(older)
    if last is None:
        return begins_with(path, older)
    want, rest = re.compile(rb'"uuid":\s*"' + re.escape(last) + rb'"'), b""
    try:
        with open(str(path), "rb") as f:
            while True:
                part = f.read(JOIN_READ)
                if not part:
                    return False
                if want.search(rest + part):
                    return True
                rest = part[-128:]
    except OSError:
        return False


def replace_link(path, file):
    """path is a link to file from now on, in one step: there's never a
    moment without it."""
    tmp = on_its_way(path)
    try:
        if os.path.lexists(str(tmp)):
            os.unlink(str(tmp))
        os.link(str(file), str(tmp))
        os.replace(str(tmp), str(path))
    finally:
        try:
            os.unlink(str(tmp))
        except OSError:
            pass


def set_aside(path, home):
    """The file path goes to the Trash while path stays, for what replaces it:
    under a name of its own (put back, it's no second chat of that id)."""
    import accounts
    aside = path.with_name(f"{path.stem} (older copy){path.suffix}")
    n = 2
    while os.path.lexists(str(aside)) and not same(aside, path):  # (this one, cut off here before)
        aside = path.with_name(f"{path.stem} (older copy {n}){path.suffix}")
        n += 1
    if not os.path.lexists(str(aside)):
        os.link(str(path), str(aside))
    try:
        why = accounts.trash_problem(aside, home)
        if why:
            raise OSError(why)
        accounts.move_to_trash(aside, home)
    finally:
        try:
            os.unlink(str(aside))
        except OSError:
            pass


def messages(path):
    """The uuids of a transcript's entries."""
    found, rest = set(), b""
    try:
        with open(str(path), "rb") as f:
            while True:
                part = f.read(JOIN_READ)
                if not part:
                    return found
                found.update(LINE_UUID.findall(rest + part))
                rest = part[-128:]
    except OSError:
        return found


def leading(groups):
    """Of the copies of a chat that came apart (copies' groups), the one that
    went on: the newest that has all another one had last. None: none does."""
    newest = sorted(groups, key=lambda g: -(td.mtime(g[0][1]) or 0))
    if len(newest) == 1:
        return newest[0]
    return next((g for g in newest if any(o is not g and goes_on_from(g[0][1], o[0][1]) for o in newest)), None)


def joins(lead, old):
    """Can the copy old be the one that went on (lead) from now on? It has
    nothing newer, and a hard link reaches it."""
    file = lead[0][1]
    return goes_on_from(file, old[0][1]) and all(device(path) == device(file) for _, path in old)


def stamp(path):
    """What tells that a file changed since."""
    try:
        st = os.stat(str(path))
        return st.st_ino, st.st_size, st.st_mtime_ns
    except OSError:
        return None


def join_copies(profiles, chat_id, root, home):
    """The copies of one chat that came apart (Claude wrote the transcript
    anew on the account it ran on) are one file again: the accounts whose
    copy stayed behind, and the store, get the one that went on
    (goes_on_from). What only the older one still holds isn't lost: that file
    goes to the Trash. Not copies that each went on by themselves, nor one a
    session has open. (ok, in words what was joined or why it failed; "" when
    there was nothing to join.) home: whose Trash; None: nothing is joined."""
    groups = copies(profiles, chat_id) if home is not None else []
    if not groups or any(odd_key(g) is not None for g in groups):
        return True, ""
    lead = leading(groups)
    if lead is None:
        return True, ""
    file, joined, trashed = lead[0][1], [], False
    busy = open_on(profiles, chat_id) if len(groups) > 1 else []
    try:
        for old in groups:
            was = old[0][1]
            before = stamp(was)
            if old is lead or any(p.label in busy for p, _ in old) or not joins(lead, old):
                continue
            stored = [t for t in store_files(old, chat_id, root) if same(t, was)]
            whole = begins_with(file, was)
            if stamp(was) != before:
                continue  # (written to as it was read: a Claude has it, by now)
            if not whole:
                set_aside(was, home)
                trashed = True
            for path in [path for _, path in old] + stored:
                replace_link(path, file)
            joined += [p.label for p, _ in old]
        # (the store's own link, when no account has that file any more)
        for t in store_files(lead, chat_id, root):
            if links(t) == 1 and not same(t, file) and device(t) == device(file) and goes_on_from(file, t):
                if not begins_with(file, t):
                    set_aside(t, home)
                    trashed = True
                replace_link(t, file)
    except TRASH_FAILS as exc:
        return False, f"Couldn't bring the copies of this chat together: {why_failed(exc)}"
    if not joined:
        return True, ""
    return True, (f"The older copy of this chat on {and_list(joined)} was replaced by the current one"
                  + ("; it's in the Trash." if trashed else "."))


def why_apart(profiles, chat_id):
    """Why accounts with different files of one chat can't be brought
    together (join_copies left them), in words."""
    groups = copies(profiles, chat_id)
    names = and_list(list(dict.fromkeys(p.label for g in groups for p, _ in g)))
    first = messages(groups[0][0][1]) if groups else set()
    if any(first & messages(g[0][1]) for g in groups[1:]):
        return f"This chat went on separately on {names}, each with messages the other doesn't have; left them as they are"
    return f"Different chats have this id on {names}; left everything as it is"


def join(profiles, chat_id, root, home):
    """Bring the copies of a chat that came apart together (join_copies),
    also while the account that went on has it open: (ok, message)."""
    with one_at_a_time(root):
        ok, message = join_copies(profiles, chat_id, root, home)
        if not ok or message:
            return ok, message
        if len(copies(profiles, chat_id)) < 2:
            return False, "There's only one copy of this chat"
        busy = open_on(profiles, chat_id)
        if busy:
            return False, exit_first(busy)
        return False, why_apart(profiles, chat_id)


def project_keys(chat, key):
    """Each account's project folder for the chat (in_profile's key): where
    its own copy is, else key. Claude moves a chat's transcript and folder to
    another project folder when the chat moves (into a worktree, say), and the
    file stays the one the other accounts link to: accounts that share a chat
    may each file it under a different project folder (seen 2026-12-06: Keep
    only on looked in the kept account's folder alone, found no other copy and
    left it shared)."""
    keys = {p.real: path.parent.name for p, path in chat}
    return lambda p: keys.get(p.real, key)


def odd_key(chat):
    """A project folder of the chat's copies that isn't one (None if all are)."""
    return next((path.parent.name for _, path in chat
                 if not PROJECT_KEY.match(path.parent.name) or path.parent.name in (".", "..")), None)


def store_paths(sharers, key, chat_id, root, keys=None):
    """{part: where it is in the store}. A chat shared before keeps its folders
    where the profiles' symlinks point (maybe another tool's store); the rest
    goes to <root>/<project> (key), beside them. keys: each sharer's project
    folder (project_keys)."""
    keys = keys or key
    ours = root / key
    paths = {part: in_store(ours, chat_id, part) for part in (TRANSCRIPT,) + FOLDERS}
    for part in FOLDERS:
        link = next((in_profile(p, keys, chat_id, part) for p in sharers
                     if in_profile(p, keys, chat_id, part).is_symlink()), None)
        if link is not None:
            paths[part] = target(link)
            if part == FOLDER:
                paths.update((rest, in_store(paths[part].parent, chat_id, rest)) for rest in BESIDE)
    # that store's own link to the transcript sits next to the chat's folder
    beside = paths[FOLDER].parent / f"{chat_id}.jsonl"
    if paths[FOLDER].parent != ours and beside.is_file() and same(beside, in_profile(sharers[0], keys, chat_id, TRANSCRIPT)):
        paths[TRANSCRIPT] = beside
    return paths


def store_files(chat, chat_id, root):
    """The store's own links to a transcript of this id: where the accounts
    of chat (copies' group) keep it, and beside the chat's folder there."""
    key = chat[0][1].parent.name
    store = store_paths([p for p, _ in chat], key, chat_id, root, project_keys(chat, key))
    found = dict.fromkeys((store[TRANSCRIPT], store[FOLDER].parent / f"{chat_id}.jsonl"))
    inside_profile = [p.real for p, _ in chat]
    return [t for t in found if t.is_file() and not t.is_symlink() and not any(inside(t, d) for d in inside_profile)]


def others_link(groups, chat, chat_id, folder):
    """Whether an account with a file of its own of this chat (another of
    copies' groups than chat) still links to the store's folder: it's that
    copy's too."""
    return any(link.is_symlink() and target(link) == target(folder) for g in groups if g is not chat for p, path in g
               for link in (in_profile(p, path.parent.name, chat_id, part) for part in FOLDERS))


def in_a_store(folder, chat_id, root):
    """Is what an account's link leads to in a store of shared chats (ours, or
    another tool's, which has the transcript beside it)? Not a folder you keep
    elsewhere yourself, with a link to it: that one stays where it is."""
    return inside(folder, target(root)) or (folder.parent / f"{chat_id}.jsonl").is_file()


def device(path):
    """The filesystem (st_dev) a path is on, or would be on: that of its
    nearest folder that exists."""
    for p in (path, *path.parents):
        try:
            return os.stat(str(p)).st_dev
        except OSError:
            continue
    return None


def elsewhere(path, places):
    """Labels of the places (label, path) on another filesystem than path:
    hard links can't cross filesystems (another disk, partition or btrfs
    subvolume)."""
    here = device(path)
    return [label for label, p in places if device(p) != here]


def link_into(link, stored):
    """A profile's hard link to the transcript, or symlink to a folder."""
    link.parent.mkdir(parents=True, exist_ok=True)
    if stored.is_dir():
        os.symlink(str(stored), str(link))
    else:
        os.link(str(stored), str(link))


def link_folders(sharers, keys, chat_id, store, parts=FOLDERS):
    """The chat's folders are in the store (the ones Claude makes later are
    made there then), and each of its accounts has a link to them."""
    for part in parts:
        there = store[part]
        if dangling(there):
            os.unlink(str(there))  # (what bring_back left, when it couldn't take it)
        heres = [in_profile(p, keys, chat_id, part) for p in sharers]
        linked = any(here.is_symlink() and target(here) == there for here in heres)
        # (first the accounts with a folder of their own that has something in it: it goes to the store, and the
        # others get a link to it. The task list is one: the one changed last)
        has = {here: here.is_dir() and not here.is_symlink() and any(here.iterdir()) for here in heres}
        heres.sort(key=lambda here: -(changed_at(here) if here.is_dir() and not here.is_symlink() else 0) if part == TASKS
                   else not has[here])
        for here in heres:
            if here.is_symlink():
                if target(here) == there and not there.exists():
                    there.mkdir(parents=True)  # its store folder went missing
            elif here.is_dir():
                if (has[here] or not linked) and there.is_dir() and not any(there.iterdir()):
                    there.rmdir()  # left over, empty (or made for a link while this one was left out)
                if not present(there):
                    there.parent.mkdir(parents=True, exist_ok=True)
                    move_folder(here, there)
                    os.symlink(str(there), str(here))
                    linked = True
                elif part == TASKS:
                    older = there if changed_at(here) > changed_at(there) else here
                    shutil.rmtree(str(older))  # (the chat's list as it was once: Claude keeps none of those either)
                    if older is there:
                        move_folder(here, there)
                    os.symlink(str(there), str(here))
                elif part == UPLOADS:
                    merge_into(here, there)
                    if not present(here):
                        os.symlink(str(there), str(here))
                # else: this profile keeps a folder of its own
            elif not present(here):
                there.mkdir(parents=True, exist_ok=True)
                link_into(here, there)
                linked = True


def cant_write(paths):
    """The first of the folders of these paths (the nearest that exists) that
    can't be written in, or None."""
    for path in paths:
        folder = next((d for d in path.parents if d.is_dir()), None)
        if folder is not None and not os.access(str(folder), os.W_OK | os.X_OK):
            return folder
    return None


def dangling(link):
    """A link to nothing: what it was to is gone."""
    return os.path.islink(str(link)) and not os.path.exists(str(link))


def share(profiles, chat_id, into, root, source=None, check=False):
    """Share a chat into the profiles `into`: from `source`'s copy, else the one
    most profiles have. check: say only whether it could be. (ok, message)."""
    groups = copies(profiles, chat_id)
    if not groups:
        return False, "That chat has no transcript on this computer"
    chat = next((g for g in groups if source is not None and any(p.real == source.real for p, _ in g)), None)
    if chat is None:
        if len(groups) > 1 and len(groups[1]) == len(groups[0]):
            return False, why_apart(profiles, chat_id)
        chat = groups[0]
    path = chat[0][1]
    key = path.parent.name
    odd = odd_key(chat)
    if odd is not None:
        return False, f"Unexpected project folder {odd}; left the chat as it is"
    keys = project_keys(chat, key)
    sharers = [p for p, _ in chat]
    have = {p.real for p in sharers}
    store = store_paths(sharers, key, chat_id, root, keys)
    # Checked first, so nothing is left half-done
    apart = elsewhere(path, [("the shared-chat folder", store[TRANSCRIPT])] +
                      [(q.label, in_profile(q, keys, chat_id, TRANSCRIPT)) for q in into if q.real not in have])
    if apart:
        return False, (f"Can't share it: {', '.join(apart)} {'is' if len(apart) == 1 else 'are'} on another disk or "
                       f"partition than this chat, and a shared chat is one file linked into each account. "
                       f"Keep the Claude folders and {store[TRANSCRIPT].parent.parent} on one filesystem")
    # (check: an older file of it is replaced before it's shared, join_copies)
    if present(store[TRANSCRIPT]) and not same(store[TRANSCRIPT], path) \
            and not (check and source is not None and goes_on_from(path, store[TRANSCRIPT])):
        return False, f"{store[TRANSCRIPT]} is a different chat with the same id; left everything as it is"
    news = [q for q in into if q.real not in have]
    # (the transcript last: an account has the chat once it has all of it, and a share cut off before is one to do again)
    ways = {q.real: [(in_profile(q, keys, chat_id, part), path if part == TRANSCRIPT else store[part])
                     for part in HISTORY + (TRANSCRIPT,)] for q in news}
    shut = cant_write([link for q in news for link, _ in ways[q.real]] + list(store.values()) +
                      [here for p in sharers for part in FOLDERS for here in [in_profile(p, keys, chat_id, part)] if present(here)])
    if shut is not None:
        return False, f"Can't share it: {shut} can't be written to; left everything as it is"
    # (a chat of its own with this id there)
    taken = [q for q in news if transcripts(q, chat_id)]
    if news and len(taken) == len(news):
        return False, f"Not shared: {', '.join(q.label for q in taken)} already has a different chat with the same id"
    for part in HISTORY:  # also checked before anything changes
        there = store[part]
        heres = [in_profile(p, keys, chat_id, part) for p in sharers]
        linked = any(here.is_symlink() and target(here) == there for here in heres)
        stray = there.is_dir() and any(there.iterdir()) or present(there) and not there.is_dir()
        if not linked and stray and any(here.is_dir() and not here.is_symlink() for here in heres):
            return False, f"{there} is already there; left the chat as it is"
    if check:
        return True, ""
    fresh = links(path) == 1 and not any(in_profile(p, keys, chat_id, part).is_symlink() for p in sharers for part in FOLDERS)
    old_umask = os.umask(0o077)  # the store holds chats: only you can read it
    try:
        mend(sharers, keys, chat_id, store)
        if not present(store[TRANSCRIPT]):
            store[TRANSCRIPT].parent.mkdir(parents=True, exist_ok=True)
            os.link(str(path), str(store[TRANSCRIPT]))
        link_folders(sharers, keys, chat_id, store, HISTORY)
        added, skipped = [], [q.label for q in taken]
        for q in news:
            if q in taken:
                continue
            for link, stored in ways[q.real]:
                if dangling(link):
                    os.unlink(str(link))
                elif stored.is_dir() and link.is_dir() and not same(link, stored):
                    merge_into(link, stored)  # (what it still had of the chat, from when it had it)
                if not present(link):
                    link_into(link, stored)
            have.add(q.real)
            added.append(q)
        link_folders(sharers + added, keys, chat_id, store, BESIDE)
    except OSError as exc:
        # (as it was: nothing of it stays on an account it didn't get to, nor in the store)
        for q in news:
            for part in (TRANSCRIPT,) + FOLDERS if q not in taken else ():
                link = in_profile(q, keys, chat_id, part)
                if os.path.islink(str(link)) and target(link) == store[part] or part == TRANSCRIPT and same(link, path):
                    with contextlib.suppress(OSError):
                        os.unlink(str(link))
        if fresh:
            keep_only(profiles, chat_id, sharers[0], root)
        return False, f"Couldn't share the chat: {why_failed(exc)}"
    finally:
        os.umask(old_umask)
    on = [p.label for p in profiles if p.real in have]
    if added:
        message = f"Chat shared: it's now on {', '.join(on)}."
    else:
        message = f"This chat is already shared with {', '.join(on)}."
    if skipped:
        message += f" Not added to {', '.join(skipped)}: it has a different chat with the same id."
    return True, message


def keep_only(profiles, chat_id, keep, root, running=False):
    """Make a shared chat a normal chat of `keep` again: it keeps the
    transcript and gets the chat's folders back; the other profiles lose it.
    running: keep's Claude has it open, and may write in them: each comes back
    in one step (swap), or, where that can't be, stays in the store with
    keep's link to it until the chat has ended (settle). (ok, message)."""
    groups = copies(profiles, chat_id)
    mine = next((g for g in groups if any(p.real == keep.real for p, _ in g)), None)
    if mine is None and len(groups) > 1:
        return False, f"Several profiles have different chats with this id; {keep.label} has none of them"
    chat = mine or (groups[0] if groups else None)
    if chat is None:
        return False, "That chat has no transcript on this computer"
    path = chat[0][1]
    key = path.parent.name
    odd = odd_key(chat)
    if odd is not None:
        return False, f"Unexpected project folder {odd}; left the chat as it is"
    keys = project_keys(chat, key)
    own = [p for g in groups if g is not chat for p, _ in g]  # (accounts with a file of their own of it: not touched)
    sharers = sorted((p for p, _ in chat), key=lambda p: p.real != keep.real)  # keep's own links first
    entries = {entry(t) for _, t in chat}
    store = store_paths(sharers, key, chat_id, root, keys)
    try:
        mend(sharers, keys, chat_id, store, running)
    except OSError as exc:
        return False, f"Couldn't finish what was cut off before: {why_failed(exc)}"
    shared = len(entries) > 1 or links(path) > 1 or any(present(store[part]) for part in FOLDERS) or any(
        in_profile(p, keys, chat_id, part).is_symlink() for p in sharers for part in FOLDERS)
    if not shared:
        if any(len({entry(t) for _, t in g}) > 1 for g in groups):
            return False, f"{keep.label} has its own, different copy of this chat; left everything as it is"
        return False, "This chat isn't shared"
    kept = in_profile(keep, keys, chat_id, TRANSCRIPT)
    if not present(kept) and elsewhere(path, [(keep.label, kept)]):
        return False, (f"Can't keep it only on {keep.label}: its folder is on another disk or partition than this "
                       f"chat, and the chat would have to be copied there. Left everything as it is")
    own_dirs = [p.real for p in profiles]
    moved, waits = {}, False  # part: where its folder was; whether one waits for the chat to end
    removed, alike = [], []  # (alike: accounts whose projects folder is keep's, by a link)
    old_umask = os.umask(0o077)
    try:
        if all(p.real != keep.real for p in sharers):
            if not present(kept):
                link_into(kept, path)  # (first: cut off after it, the next change finds what's left to do: mend)
            link_folders(sharers, keys, chat_id, store)  # (an account's own folders go where the chat goes)
        # keep gets the chat's folders back
        for part in FOLDERS:
            here = in_profile(keep, keys, chat_id, part)
            if own and others_link(groups, chat, chat_id, target(here) if here.is_symlink() else store[part]):
                if not present(here) and store[part].is_dir():
                    link_into(here, store[part])
                continue  # (another copy of the chat has it too: it stays in the store)
            if here.is_symlink():
                was = target(here)
                if was.is_dir() and not in_a_store(was, chat_id, root):
                    continue
                if not was.is_dir():
                    os.unlink(str(here))
                elif not bring_back(here, was, running):
                    waits = True
                    continue
                moved[part] = was
            elif not present(here) and store[part].is_dir():
                here.parent.mkdir(parents=True, exist_ok=True)
                move_folder(store[part], here)
                moved[part] = store[part]
            elif here.is_dir() and store[part].is_dir() and entry(store[part]) != entry(here):
                # A folder of its own stays; what the others kept in the store
                # (their subagents, checkpoints of this chat) joins it. (Not a
                # task list: the one changed last is the list)
                if part == TASKS:
                    newer = not running and changed_at(store[part]) > changed_at(here)
                    shutil.rmtree(str(here if newer else store[part]))
                    if newer:
                        move_folder(store[part], here)
                else:
                    merge_into(store[part], here)
                moved[part] = store[part]
            if part in BESIDE and not running and here.is_dir() and not any(here.iterdir()):
                here.rmdir()  # (made for the link alone: the chat has none)
        if not present(kept):
            link_into(kept, path)
        # the others lose it (not keep's own entry, seen through a linked folder)
        for q in profiles:
            if q.real == keep.real or any(q.real == p.real for p in own):
                continue
            if any(entry(t) == entry(kept) for t in transcripts(q, chat_id)):
                alike.append(q.label)
                continue
            gone = False
            for t in transcripts(q, chat_id):
                # (never the last one: the kept account's is there, a file of two names or more)
                if not t.is_symlink() and t.is_file() and same(t, kept) and entry(t) != entry(kept) and links(t) > 1:
                    os.unlink(str(t))
                    gone = True
            for t in older_files(q, chat_id) if gone else ():  # (what the chat was: it goes where the chat is)
                there = kept.with_name(t.name)
                if not present(there) and device(t) == device(kept.parent):
                    os.rename(str(t), str(there))
            for part in FOLDERS:
                link = in_profile(q, keys, chat_id, part)
                if link.is_symlink() and target(link) in (moved.get(part), store[part]):
                    os.unlink(str(link))
                    gone = True
            if gone:
                removed.append(q.label)
            if transcripts(q, chat_id) and not same(td.transcript_path(q, chat_id), kept):
                own.append(q)  # (an older file of it, under another project folder)
        # and so does the store
        stored = store[TRANSCRIPT]
        if (entry(stored) != entry(kept) and not any(inside(stored, d) for d in own_dirs) and stored.is_file()
                and same(stored, kept)):
            os.unlink(str(stored))
        for folder in {stored.parent, *(m.parent for m in moved.values())}:
            if not any(inside(folder, d) for d in own_dirs):
                try:
                    folder.rmdir()  # only if it's empty now
                except OSError:
                    pass
    except OSError as exc:
        return False, f"Couldn't finish unsharing the chat: {why_failed(exc)}"
    finally:
        os.umask(old_umask)
    message = f"This chat is now a normal chat of {keep.label} again."
    if removed:
        message += f" Removed from {', '.join(removed)}."
    if alike:
        message += f" {and_list(alike)} still {'shows' if len(alike) == 1 else 'show'} it: the projects folder is the same."
    if own:
        message += f" {and_list([p.label for p in own])} still {'has' if len(own) == 1 else 'have'} a different copy of it."
    if waits:
        message += (" Its subagents and checkpoints stay in the shared-chat folder while it runs; "
                    "Talpy Den moves them back once it has ended.")
    elif links(kept) > 1:   # (an account Talpy Den doesn't read, a hidden one, another tool's copy)
        message += " Its transcript is still linked from a folder Talpy Den doesn't read, which keeps it there."
    return True, message


def stored_chats(root):
    """{(its folder in the store, chat id): the paths the store has of it}."""
    found = {}
    for d in sorted(root.iterdir()) if root.is_dir() else ():
        if d.is_dir() and not d.is_symlink():
            for path in sorted(d.iterdir()):
                m = STORED.match(path.name)
                if m:
                    found.setdefault((d, m.group(1)), []).append(path)
    return found


def settle(profiles, root):
    """What the store has of a chat only one account has goes back to that
    account: one kept there as it ran (keep_only: running), one the other
    accounts' Claude cleaned up, or one a share that was cut off left. How
    many chats that was, and what went wrong."""
    done, problems = 0, []
    for (d, chat_id), paths in stored_chats(root).items():
        with one_at_a_time(root):
            for path in paths:  # (a link to nothing: a folder that's back, cut off before the link went)
                if dangling(path):
                    os.unlink(str(path))
            groups = copies(profiles, chat_id)
            stored = in_store(d, chat_id, TRANSCRIPT)
            for chat in groups:  # (one that's still shared: what a cut-off change left)
                if len(chat) > 1 and odd_key(chat) is None:
                    key, sharers = chat[0][1].parent.name, [p for p, _ in chat]
                    keys = project_keys(chat, key)
                    store, busy = store_paths(sharers, key, chat_id, root, keys), open_on(profiles, chat_id)
                    try:
                        mend(sharers, keys, chat_id, store, running=bool(busy))
                        if not busy and len({entry(t) for _, t in chat}) > 1:
                            link_folders(sharers, keys, chat_id, store)  # (a share cut off before its last ones)
                    except OSError as exc:
                        problems.append(f"shared chat {chat_id[:8]}: {why_failed(exc)}")
            if len(groups) != 1 or len({entry(t) for _, t in groups[0]}) != 1:
                continue
            keep, path = groups[0][0]
            if links(path) > 1 + same(stored, path):
                continue  # (shared with an account Talpy Den doesn't read)
            busy = open_on(profiles, chat_id)
            ok, message = keep_only(profiles, chat_id, keep, root, running=bool(busy))
            if ok:
                done += 1
            else:
                problems.append(f"shared chat {chat_id[:8]}: {message}")
    return done, problems


# ---------------------------------------------------------------- plans
#
# A plan (<cfg>/plans/<slug>.md, what a chat in plan mode writes) is shared
# the same way: one file hard-linked into each profile's plans/ folder, so a
# chat continued on another account finds its plan there. Claude writes a plan
# anew at each change: the account it runs on has a file of its own from then
# on, and the others stay behind. Sharing or moving a chat brings its plan
# along each time (bring_plan), the newest one.


def plan_copies(profiles, slug):
    """[(profile, path)] of the profiles that have the plan called slug."""
    out = []
    for p in profiles:
        path = td.plan_path(p, slug)
        if path is not None and path.is_file() and not path.is_symlink():
            out.append((p, path))
    return out


def project_copy(profiles, slug, home, have, owner=None):
    """(path, project folder) of the plan called slug in a project's plans
    folder when it's the one that counts over the accounts' copies (have;
    owner's only, given one): there are none, or it's newer
    (td.project_wins: two files of one name are one plan, the one its line
    shows); else (None, None)."""
    path, folder = td.find_project_plan(profiles, slug, home) if home is not None else (None, None)
    mine = [c for p, c in have if owner is None or p.real == owner.real]
    if path is not None and all(td.project_wins(path, c) for c in mine):
        return path, folder
    return None, None


def one_plan(profiles, slug, a, b, home):
    """Whether two accounts' files of one name are the same plan, written
    anew on one of them (a, b: (profile, path)): they have one title, or both
    accounts have the chat noted as its own."""
    title = td.plan_title(a[1])
    if title and title == td.plan_title(b[1]):
        return True
    chat = (td.load_plan_projects(td.cache_dir(home)).get(slug) or {}).get("chat") if home is not None else ""
    return bool(chat) and all(transcripts(p, chat) for p, _ in (a, b))


def share_plan(profiles, slug, into, source=None, home=None):
    """Link the plan called slug into the profiles `into`, from source's copy
    (else the newest one): (ok, message). One that has an older version of it
    (one_plan) gets this one, and the older goes to the Trash (home: whose;
    None: it stays)."""
    have = plan_copies(profiles, slug)
    if not have:
        return False, "That plan isn't there anymore"
    mine = next(((p, path) for p, path in have if source is not None and p.real == source.real), None)
    if mine is None:
        mine = max(have, key=lambda c: td.mtime(c[1]) or 0)
    src, added, older, newer, skipped, apart = mine[1], [], [], [], [], []
    old_umask = os.umask(0o077)
    try:
        for q in into:
            dest = td.plan_path(q, slug)
            if same(dest, src):
                continue
            if present(dest):
                if dest.is_symlink() or not dest.is_file() or device(dest) != device(src):
                    skipped.append(q.label)
                elif begins_with(src, dest) and os.stat(str(src)).st_size == os.stat(str(dest)).st_size:
                    replace_link(dest, src)
                    added.append(q.label)
                elif home is None or not one_plan(profiles, slug, mine, (q, dest), home):
                    skipped.append(q.label)  # a plan of its own with that name
                elif (td.mtime(dest) or 0) > (td.mtime(src) or 0):
                    newer.append(q.label)
                else:
                    set_aside(dest, home)
                    replace_link(dest, src)
                    added.append(q.label)
                    older.append(q.label)
                continue
            if device(dest) != device(src):
                apart.append(q.label)
                continue
            dest.parent.mkdir(parents=True, exist_ok=True)
            os.link(str(src), str(dest))
            added.append(q.label)
    except TRASH_FAILS as exc:
        return False, f"Couldn't share the plan: {why_failed(exc)}"
    finally:
        os.umask(old_umask)
    on = [p.label for p in profiles if same(td.plan_path(p, slug), src)]
    if not added and (skipped or apart or newer):
        why = (f"{', '.join(skipped)} already {'has' if len(skipped) == 1 else 'have'} another plan of that name"
               if skipped else f"{', '.join(newer)} {'has' if len(newer) == 1 else 'have'} a newer version of this plan"
               if newer else f"{', '.join(apart)} {'is' if len(apart) == 1 else 'are'} on another disk or partition")
        return False, f"Not shared: {why}"
    message = f"Plan shared: it's on {', '.join(on)} now." if added else f"This plan is on {', '.join(on)} already."
    if older:
        message += f" The older one on {and_list(older)} is in the Trash."
    if newer:
        message += f" Not on {', '.join(newer)}: there's a newer version of it there."
    if skipped:
        message += f" Not on {', '.join(skipped)}: there's another plan of that name there."
    if apart:
        message += f" Not on {', '.join(apart)}: another disk or partition."
    return True, message


def keep_plan_only(profiles, slug, keep):
    """The plan called slug stays on keep only; the other profiles' links to
    it go (a plan of their own with that name stays): (ok, message)."""
    have = plan_copies(profiles, slug)
    kept = next((path for p, path in have if p.real == keep.real), None)
    if kept is None:
        return False, f"{keep.label} doesn't have this plan"
    removed = []
    try:
        for q, path in have:
            if q.real != keep.real and same(path, kept) and entry(path) != entry(kept):
                os.unlink(str(path))
                removed.append(q.label)
    except OSError as exc:
        return False, f"Couldn't finish: {why_failed(exc)}"
    if not removed:
        return False, "This plan isn't shared"
    return True, f"The plan is only on {keep.label} now. Removed from {', '.join(removed)}."


def chat_plan(chat):
    """The slug of the plan a chat (copies' group) made, or None."""
    try:
        return td.transcript_slug(chat[0][1], chat[0][1].stat().st_size) if chat else None
    except OSError:
        return None


def bring_plan(profiles, chat_id, into, home=None):
    """With a chat, its plan: each profile of `into` gets the newest one of the
    accounts that have the chat, linked as share_plan does. An older one there
    goes to the Trash (home: whose; None: it stays), a newer one stays, and
    one in its project's folder is every account's already. In words, what
    there is to say of it, else ""."""
    chat = next(iter(copies(profiles, chat_id)), None)
    slug = chat_plan(chat)
    sharers = {p.real for p, _ in chat or ()}
    have = [(p, path) for p, path in plan_copies(profiles, slug) if p.real in sharers] if slug else []
    if not have or project_copy(profiles, slug, home, have)[0] is not None:
        return ""
    src = max(have, key=lambda c: td.mtime(c[1]) or 0)[1]
    older, left, failed = [], [], ""
    old_umask = os.umask(0o077)
    try:
        for q in into:
            dest = td.plan_path(q, slug)
            if same(dest, src):
                continue
            if device(dest) != device(src):
                left.append(f"{q.label} is on another disk or partition")
            elif not present(dest):
                dest.parent.mkdir(parents=True, exist_ok=True)
                os.link(str(src), str(dest))
            elif dest.is_symlink() or not dest.is_file():
                left.append(f"{q.label} has something else of that name")
            elif begins_with(src, dest) and os.stat(str(src)).st_size == os.stat(str(dest)).st_size:
                replace_link(dest, src)
            elif (td.mtime(dest) or 0) < (td.mtime(src) or 0):
                if home is None:
                    left.append(f"{q.label} has an older one of that name")
                    continue
                set_aside(dest, home)
                replace_link(dest, src)
                older.append(q.label)
    except TRASH_FAILS as exc:
        failed = why_failed(exc)
    finally:
        os.umask(old_umask)
    if failed or left:
        return f"Its plan didn't come along: {failed or and_list(left)}."
    return f"Its plan came along; the older one on {and_list(older)} is in the Trash." if older else ""


# ---------------------------------------------------------------- moving a plan into its project
#
# Move to Project (jump.py --move-plan; on an SSH host remote.py runs this
# file there) puts an account's plan into a project's own plans folder: the
# folder the project's plansDirectory names for the plan's account (as
# Claude reads it), else <project>/.claude/plans, under the same name, so
# the chat that made it finds it there by its slug once the project names
# that folder. When it names none, the move can add "plansDirectory":
# ".claude/plans" to the project's .claude/settings.local.json (the one
# Claude reads for it; its other keys stay; .claude/settings.json is never
# touched). Move back puts a plan of a project's folder into an account's
# plans/. Never over another file of that name: keep both (the one that
# moves gets a free name) or replace (the other goes to the Trash). Every
# account's link to it goes with it (a plan in a project's folder is every
# account's); its noted project, the chat that made it and whether it's
# hidden follow it; stars are the asking computer's (jump.py, remote.py).

IF_EXISTS = ("keep", "replace")
MOVE_CHOICES = 40  # the projects offered, newest first


def free_slug(folder, slug, src):
    """A name for the plan src in folder that no file there has: slug-2,
    slug-3, … (or that this plan has there already: a move that was cut off)."""
    n = 2
    while True:
        name = f"{slug[:120]}-{n}"
        path = os.path.join(folder, name + ".md")
        if not os.path.lexists(path) or same(path, src):
            return name
        n += 1


def git_shows(folder, path):
    """Would path show up in git in folder's repository (not ignored)? None
    when folder isn't in one (or there's no git)."""
    top = td.git_root(os.path.realpath(folder))
    code = td.git(top, "check-ignore", "-q", "--", path, timeout=15, literal=False)[0] if top else None
    return {0: False, 1: True}.get(code)


def local_settings(path):
    """What a project's settings.local.json says ({}: it isn't there);
    ValueError when it isn't a JSON object (then it's left as it is)."""
    data, there = {}, os.path.isfile(path)
    if there:
        raw = td.read_plain(path, td.SETTINGS_MAX)  # (the repository's file: read as one, at most that much)
        try:
            text = raw.decode("utf-8") if raw is not None else None
            data = None if text is None else json.loads(text) if text.strip() else {}
        except (ValueError, RecursionError):
            data = None
        if not isinstance(data, dict):
            raise ValueError(f"{os.path.basename(path)} isn't a JSON object: left it as it is")
    return data


def add_plans_setting(path):
    """Put "plansDirectory": ".claude/plans" into a project's
    settings.local.json (made if it isn't there), its other keys as they
    were (local_settings). path: the real one (td.own_settings)."""
    data = local_settings(path)
    data[td.PLANS_SETTING] = td.PROJECT_PLANS_DIR
    folder, name = os.path.split(path)
    # (in your project: as your other programs make files there)
    with td.your_umask(), td.real_folder(folder, make=True) as at:
        td.write_atomic(name, td.settings_json(data), folder=at)


def place(src, name, folder):
    """src's file as name in an open folder too (name mustn't be there:
    FileExistsError), as a link, or a copy on another disk."""
    try:
        os.link(str(src), name, dst_dir_fd=folder, follow_symlinks=False)
        return
    except FileExistsError:
        raise
    except OSError:
        pass
    with open(str(src), "rb") as f:
        st = os.fstat(f.fileno())
        data = f.read()
    td.write_atomic(name, data, st.st_mode & 0o7777, (st.st_atime_ns, st.st_mtime_ns), new=True, folder=folder)


def move_ctx(profiles, home):
    root = td.cache_dir(home)
    return td.Context(home=home, profiles=profiles, plan_dirs=td.PlanDirs(root / "plan-dirs.json", save=False),
                      plan_projects=td.PlanProjects(root, save=False))


def plan_origin(profiles, ctx, slug):
    """{"project": the folder the chat that made a plan started in, "cwd",
    "chat", "profile"} as noted (td.PlanProjects), else from that chat
    (the newest with its slug); {} when there's none."""
    noted = ctx.plan_projects.get(slug)
    if noted:
        return dict(noted, project=noted.get("project") or noted.get("cwd") or "")
    p, transcript = td.plan_chat(profiles, slug)
    if transcript is None:
        return {}
    start = td.first_cwd(transcript)
    return {"project": start, "cwd": start, "chat": transcript.stem, "profile": p.key}


def moved_there(home, slug, folder, back):
    """A move of the plan slug (into folder, None: any; or back) that was
    done already, as note_move noted it: (its name there, its file), or None."""
    done = [(td.number(e.get("at")) or 0, new_slug, e["moved"]["to"]) for new_slug, e in td.load_plan_projects(td.cache_dir(home)).items()
            if isinstance(e.get("moved"), dict) and (e["moved"].get("slug"), e["moved"].get("back")) == (slug, back)
            and (back or not folder or e.get("project") == os.path.normpath(folder))
            and isinstance(e["moved"].get("to"), str) and os.path.isfile(e["moved"]["to"])
            and isinstance(e["moved"].get("from"), str) and not os.path.lexists(e["moved"]["from"])]
    return max(done)[1:] if done else None


def move_question(goes):
    """What Move asks, of what it would do (move_plan's answer; a host's: remote.move_plan asks it here of the host's facts)."""
    if goes["back"]:
        question = f"Move “{goes['title']}” back to {goes['account']}?"
        if goes["lost"]:
            question += f" Claude's chats in {goes['projectShort']} look for plans in its folder: they won't find it there."
    elif not goes["project"]:
        return f"Move “{goes['title']}” to which project?"
    else:
        question = f"Move “{goes['title']}” to {goes['projectShort']}? It goes to {goes['targetShort']}."
        if goes["git"]:
            question += " It would show up in git there."
        if not goes["setting"]:
            question += (f" With “Keep this project's new plans there too”, {goes['settingsFile']} names that folder;"
                         " without it, Claude's chats there won't find the plan by its name.")
    if goes["exists"]:
        question += f" There's another plan called {goes['slug']} there: keep both ({goes['free']}), or replace it?"
    return question


def move_plan(profiles, home, slug, name, folder=None, back=False, setting=True, if_exists=None, describe=False,
              again=False):
    """Move a plan of the profile name (else the only one) into the project
    folder's plans folder (folder None: the chat's own), or (back) a plan of
    a project's folder into the account name's plans/; or (describe) say
    what that would do. {"ok", "message", "question", "title", "slug" (its
    name once moved), "back", "project", "projectShort", "target",
    "targetShort", "setting" (where the project's plansDirectory comes
    from: "local", "project", "user"; "": none, so the move can add one,
    setting: it does), "settingsFile", "git" (it would show up in git
    there; None: no repository), "exists" (another plan of that name is
    there: if_exists says keep both or replace), "free" (keep both's name),
    "account", "lost" (back: the project's chats look for it in the
    project's folder), "choices" [{"path", "short"}] and "default" (the
    projects to pick from)}. again: asked before, with the answer lost on
    the way (main): one that's done says so."""
    out = {"ok": False, "message": "", "question": "", "title": "", "slug": slug, "back": back, "project": "",
           "projectShort": "", "target": "", "targetShort": "", "setting": "", "settingsFile": "", "git": None,
           "exists": False, "free": "", "account": "", "lost": False, "choices": [], "default": ""}
    if not td.PLAN_SLUG.match(slug or ""):
        return dict(out, message=f"Not a plan name: {slug}")
    owner = named(profiles, name) if name else None
    if name and owner is None:
        return dict(out, message=f"No Claude profile called {name}")
    if if_exists is not None and if_exists not in IF_EXISTS:
        return dict(out, message=f"Keep both or replace, not {if_exists}")
    ctx = move_ctx(profiles, home)
    short = lambda p: td.short_folder(str(p), home)  # noqa: E731
    done = moved_there(home, slug, folder, back) if again else None
    if done:
        to = f"back to {owner.label}" if back and owner is not None else f"to {short(os.path.dirname(done[1]))}"
        return dict(out, ok=True, slug=done[0], target=done[1], targetShort=short(done[1]), message=f"Moved the plan {to}")
    accounts = set()
    for p in profiles:
        try:
            st = os.stat(str(p.real / "plans"))
            accounts.add((st.st_dev, st.st_ino))
        except OSError:
            pass
    in_project = None   # (moving one of a project's folder to another project: that project)
    if back:
        src, project = td.project_plan_of(ctx, slug)
        if src is None:
            return dict(out, message="That plan isn't in a project's folder anymore")
        if owner is None:
            key = td.project_plan_owner(ctx, slug, project)
            owner = next((p for p in profiles if p.key == key), profiles[0])
        dest_dir = str(owner.path / "plans")
        where, value = td.project_settings(ctx, project, owner)
        out["lost"] = bool(value is not None and td.plans_dir_in(project, value))
        folder = project
    else:
        have = plan_copies(profiles, slug)
        src, in_project = td.project_plan_of(ctx, slug)  # (one in a project's folder, to another project)
        if src is not None and not all(td.project_wins(src, path) for p, path in have
                                       if owner is None or p.real == owner.real):
            src, in_project = None, None   # (an account's newer one of that name is the plan)
        if src is None:
            src = next((path for p, path in have if owner is not None and p.real == owner.real), None) \
                if owner is not None else (have[0][1] if have and all(same(path, have[0][1]) for _, path in have) else None)
        if src is None:
            if not have:
                return dict(out, message="That plan isn't there anymore")
            return dict(out, message=(f"{owner.label} doesn't have this plan" if owner is not None else
                                      "Several accounts have a different plan of that name: say which account's goes"))
        if owner is None:
            key = td.project_plan_owner(ctx, slug, in_project) if in_project else None
            owner = next((p for p in profiles if p.key == key), None) if key else \
                next(p for p, path in have if same(path, src))
            owner = owner or profiles[0]
        starts, at_home = td.start_folders(ctx), os.path.normpath(str(home))
        # (not the home folder: its .claude is ~/.claude, an account's own)
        choices = sorted((f for f in starts if os.path.isdir(f) and os.path.normpath(f) != at_home),
                         key=lambda f: -starts[f][0])[:MOVE_CHOICES]
        default = plan_origin(profiles, ctx, slug).get("project") or ""
        default = default if default and os.path.isdir(default) and default != in_project \
            and os.path.normpath(default) != at_home else ""
        if default:  # (the chat's own first)
            choices = [default] + [f for f in choices if f != default]
        out["choices"] = [{"path": f, "short": short(f)} for f in choices]
        out["default"] = default
        folder = folder or default
        out["title"], out["account"] = td.plan_title(src) or slug, owner.label
        if not folder:
            return dict(out, ok=bool(describe), message="" if describe else "Pick the project it goes to", question=move_question(out))
        folder = os.path.normpath(folder)
        if not os.path.isabs(folder) or not os.path.isdir(folder):
            return dict(out, message=f"{short(folder)} isn't a folder here")
        if folder == at_home:
            return dict(out, message=f"{short(os.path.join(folder, td.PROJECT_PLANS_DIR))} is an account's own plans folder")
        where, value = td.project_settings(ctx, folder, owner)
        named_dir = td.plans_dir_in(folder, value) if value is not None else None
        dest_dir = named_dir or os.path.join(folder, td.PROJECT_PLANS_DIR)
        out["setting"] = where if named_dir else ""
        out["settingsFile"] = short(td.local_settings_file(ctx, folder))
    dest = os.path.join(dest_dir, slug + ".md")
    try:
        st = os.stat(dest_dir)
        if not back and (st.st_dev, st.st_ino) in accounts:
            return dict(out, message=f"{short(dest_dir)} is an account's own plans folder")
    except OSError:
        pass
    adds = False
    real_dir = os.path.realpath(dest_dir)
    try:  # (a repo can ship them as links: to ~/.claude/rules, to an account's settings.json)
        of = project if back else in_project
        if of:
            src = Path(td.real_way(str(src), of, home))
        if not back:
            if os.path.islink(folder):  # (a project's folder is noted by its real path: what's there came later)
                raise td.NotFollowed(folder, dest_dir, home)
            real_dir = td.real_way(dest_dir, folder, home)
            adds = not out["setting"] and setting
            if adds:
                project_of = os.path.dirname(os.path.dirname(td.local_settings_file(ctx, folder)))
                settings = td.own_settings(project_of, home, "change a setting")
    except td.NotFollowed as exc:
        return dict(out, message=f"{exc.strerror}: Talpy Den doesn't move a plan through a link. Open the folder it leads to and move it there{exc.there}")
    except (OSError, ValueError) as exc:
        return dict(out, message=f"Couldn't move it: {why_failed(exc)}" if isinstance(exc, OSError) else str(exc))
    if os.path.lexists(dest_dir) and not os.path.isdir(dest_dir):
        return dict(out, message=f"{short(dest_dir)} is a file, not a folder: a plan can't go there")
    out.update(title=td.plan_title(src) or slug, account=owner.label, project=folder, projectShort=short(folder),
               target=dest, targetShort=short(dest))
    there = same(dest, src)  # (one file under both names: a move that was cut off, to finish)
    if there and entry(dest) == entry(src):
        return dict(out, ok=again, message="It's there already")
    out["exists"] = os.path.lexists(dest) and not there
    out["free"] = free_slug(dest_dir, slug, src) if out["exists"] else ""
    if not back:
        out["git"] = git_shows(folder, dest)
    out["question"] = move_question(out)
    if describe:
        return dict(out, ok=True, message=out["question"])
    if out["exists"] and if_exists is None:
        return dict(out, message=f"There's another plan called {slug} there: keep both, or replace it?")
    new_slug = out["free"] if out["exists"] and if_exists == "keep" else slug
    dest = os.path.join(dest_dir, new_slug + ".md")
    # (every account's link to it goes once it's there: it's in one place then)
    links = [src] if back or in_project else [path for _p, path in plan_copies(profiles, slug) if same(path, src)]
    unset = ""
    try:
        if adds:
            local_settings(settings)  # (one that can't be changed is said before anything moves)
        # (a folder of your project's; by its real path: a link put there since isn't followed)
        with td.your_umask(), td.real_folder(real_dir, make=True) as at:
            if out["exists"] and if_exists == "replace":
                ok, why = to_trash([Path(dest)], home)
                if not ok:
                    return dict(out, message=why)
            try:
                if not same(dest, src):
                    place(src, new_slug + ".md", at)
            except FileExistsError:
                return dict(out, message=f"Another plan called {new_slug} came there meanwhile: nothing moved")
    except (OSError, ValueError) as exc:
        return dict(out, message=f"Couldn't move it: {why_failed(exc)}")
    if adds:  # (once the plan is there: a move that fails changes no setting)
        try:
            add_plans_setting(settings)
        except (OSError, ValueError) as exc:
            unset = why_failed(exc)
    note_move(ctx, home, slug, new_slug, folder, owner, {"slug": slug, "back": back, "from": str(src), "to": dest})
    try:
        for path in links:
            os.unlink(str(path))
    except OSError as exc:
        return dict(out, ok=True, slug=new_slug, message=f"Moved it, but a copy stayed: {why_failed(exc)}")
    message = (f"Moved the plan back to {owner.label}" if back else
               f"Moved the plan to {short(dest_dir)}" + (
                   "" if not adds else f"; {out['settingsFile']} keeps the project's new plans there" if not unset else
                   f", but {out['settingsFile']} couldn't be changed ({unset}): Claude's chats there won't find it by its name"))
    return dict(out, ok=True, slug=new_slug, target=dest, targetShort=short(dest), message=message)


def note_move(ctx, home, slug, new_slug, folder, owner, moved):
    """The moved plan keeps its project and its chat; a hidden one stays
    hidden under its new name. moved: the move itself (moved_there)."""
    root = td.cache_dir(home)
    noted = plan_origin(ctx.profiles, ctx, slug)
    entry = {"cwd": noted.get("cwd") or folder, "project": folder, "chat": noted.get("chat") or "",
             "profile": noted.get("profile") or owner.key, "at": int(time.time() * 1000), "moved": moved}
    try:
        td.change_plan_projects(root, put={new_slug: entry})
        if new_slug != slug and slug in td.load_hidden(root)["plans"]:
            td.change_hidden(root, "plans", add=new_slug)
    except OSError:
        pass


# ---------------------------------------------------------------- what the buttons do


def sessions_of(profiles, chat_id):
    """The profile of each Claude that has this chat open now: running
    sessions, those just starting, else the one its lock names; one that may
    run (td.may_run) counts."""
    on = [runs_on for _, runs_on in td.open_chats(profiles, chat_id, unsure=True)]
    on += td.starting_chats(profiles).get(chat_id, [])
    if on:
        return on
    label = td.shared_holder(chat_id, profiles, unsure=True)
    return [p for p in profiles if p.label == label]


def open_on(profiles, chat_id):
    """Labels of the profiles where a Claude has this chat open: Claude can
    have it open on two accounts at once."""
    return list(dict.fromkeys(p.label for p in sessions_of(profiles, chat_id)))


def exit_first(labels):
    return f"It's open on {and_list(labels)}. Exit it there first."


def named(profiles, name):
    """The profile called name (a folder name like .claude-NAME, or a path), or None."""
    return next((p for p in profiles if name and td.matches_profile(p, name)), None)


def goes_on_on(profiles, chat_id, profile, home, ran=None):
    """A chat is profile's from now on (moved to it, or kept only on it): it's
    listed there, its next message goes there, and so do what's queued for it
    and that it keeps going (td.note_moved_account, td.chat_changed_account),
    in the mode and on the model and effort it ran with (ran: td.ran_with)."""
    try:
        cache = td.cache_dir(home)
        td.note_moved_account(cache, chat_id, profile.key, ran=ran)
        if ran:  # (a background job it had there before wakes it as it was then)
            td.saved_options(profile.path / "jobs" / chat_id[:8] / "state.json", chat_id, ran["mode"], ran["model"],
                             ran["effort"], over=True)
        td.chat_changed_account(cache, chat_id, profile.key, td.account_title(profiles, profile),
                                moved_ms=int(time.time() * 1000))
    except OSError:
        pass  # (it moved all the same: listed there once it's used there)


def give_to(profiles, chat_id, name, root, end_first=False, home=None, said=None):
    """Give the profile `name` a chat, shared if it doesn't have it yet, to go
    on there: (its profile, its transcript of the chat), or (None, why not).
    With end_first, a session that has it open idle (e.g. stopped by a usage
    limit) is ended first (talpy_den.end_for_handover). home: whose machine
    this is; without it nothing is noted, and no older copy of the chat or
    its plan is replaced. said: a list that gets what else there is to say."""
    with one_at_a_time(root):
        return give_to_locked(profiles, chat_id, name, root, end_first, home, [] if said is None else said)


def could_give(profiles, chat_id, name, root):
    """Whether a chat could go on on the profile `name` once an idle Claude
    that has it open is ended (give_to with end_first), with nothing done yet:
    (ok, why not)."""
    to = named(profiles, name)
    if to is None:
        return False, f"No Claude profile called {name}"
    running = sessions_of(profiles, chat_id)
    why = open_in_all(running) if len(running) > 1 else why_not_there(profiles, chat_id, to, root)
    return not why, why


def open_in_all(running):
    on = and_list(dict.fromkeys(p.label for p in running))
    return f"It's open in {len(running)} places, on {on}. Exit it in all but one first."


def why_not_there(profiles, chat_id, to, root):
    """Why a chat couldn't be given to the profile `to`, or "": asked before
    the Claude that has it open is ended for it."""
    groups = copies(profiles, chat_id)
    if not groups:
        return "That chat has no transcript on this computer"
    lead = leading(groups)
    joined = lead is not None and all(g is lead or joins(lead, g) for g in groups)
    mine = next((g for g in groups if any(p.real == to.real for p, _ in g)), None)
    if mine is None:
        ok, why = share(profiles, chat_id, [to], root, lead[0][0] if joined else None, check=True)
        return "" if ok else why
    if joined or len(groups) == 1:
        return ""
    first = messages(mine[0][1])
    return (why_apart(profiles, chat_id) if any(first & messages(g[0][1]) for g in groups if g is not mine) else
            f"{to.label} has a different chat with the same id; left everything as it is")


def give_to_locked(profiles, chat_id, name, root, end_first, home, said):
    target = named(profiles, name)
    if target is None:
        return None, f"No Claude profile called {name}"
    running = sessions_of(profiles, chat_id)
    if end_first and len(running) == 1:
        # (whatever would refuse it comes first: a move that can't be leaves the Claude that has it open alone)
        why = why_not_there(profiles, chat_id, target, root)
        ok, message = (False, why) if why else td.end_for_handover(home or Path.home(), profiles, chat_id)
        if not ok:
            return None, message
        running = sessions_of(profiles, chat_id)
    if running:
        if len(running) > 1:
            return None, open_in_all(running)
        return None, f"It's open on {running[0].label}. A chat can be open in one place at a time: exit it there first."
    paths = [path for p in profiles for path in [td.transcript_path(p, chat_id)] if path]
    if not paths:
        return None, "That chat has no transcript on this computer"
    ran = ran_before(profiles, chat_id, home)
    ok, joined = join_copies(profiles, chat_id, root, home)
    if not ok:
        return None, joined
    there = td.transcript_path(target, chat_id)
    if there is None:
        ok, message = share(profiles, chat_id, [target], root)
        if not ok:
            return None, message
        there = td.transcript_path(target, chat_id)
        if there is None:
            return None, f"It wasn't added to {target.label}: {message}"
    elif any(not os.path.samefile(there, other) for other in paths):
        return None, (f"{target.label} has a different chat with the same id; left everything as it is"
                      if not messages(there) & messages(next(o for o in paths if not same(there, o)))
                      else why_apart(profiles, chat_id))
    said += [words for words in (joined, bring_beside(profiles, chat_id, root),
                                 bring_plan(profiles, chat_id, [target], home)) if words]
    if home is not None:
        goes_on_on(profiles, chat_id, target, home, ran)
    return target, there


def ran_before(profiles, chat_id, home):
    """What a chat about to change accounts ran with (td.ran_with), on the
    account it ran on last."""
    src = td.ran_on(home, profiles, chat_id) if home is not None else None
    return td.ran_with(home, src, chat_id, settings=True) if src is not None else None


def moved_options(profile, chat_id, home):
    """claude's options that reopen a chat just moved to profile as it ran."""
    ran = td.ran_with(home, profile, chat_id)
    return td.go_on_options(ran["mode"], ran["model"], ran["effort"])


def bring_beside(profiles, chat_id, root):
    """What goes with a shared chat's transcript is on each of its accounts:
    its folders (a share that was cut off left one without some), its task
    list and the files you gave it (one shared before they were has a list of
    its own on each). In words, why they aren't, else ""."""
    chat = next((g for g in copies(profiles, chat_id) if len(g) > 1), None)
    if chat is None:
        return ""
    key, sharers = chat[0][1].parent.name, [p for p, _ in chat]
    keys = project_keys(chat, key)
    old_umask = os.umask(0o077)
    try:
        store = store_paths(sharers, key, chat_id, root, keys)
        mend(sharers, keys, chat_id, store)
        link_folders(sharers, keys, chat_id, store)
    except OSError as exc:
        return f"Not all of its subagents, checkpoints, task list and uploads came along: {why_failed(exc)}."
    finally:
        os.umask(old_umask)
    return ""


def with_more(message, said):
    """A message, and what else there is to say (give_to's said)."""
    return " ".join([message + ".", *said]) if said else message


def continue_command(profiles, chat_id, name, root, home, claude, end_first=False):
    """Continue a chat on the profile `name`: share it with that profile if
    needed, and hand back the shell command that reopens it there (claude:
    how to run claude): (ok, message, command or None)."""
    said = []
    target, there = give_to(profiles, chat_id, name, root, end_first, home, said)
    if target is None:
        return False, there, None
    folder = td.chat_folder(there)
    command = td.in_folder(folder, td.resume_command(target, chat_id, home, folder, claude, moved_options(target, chat_id, home)))
    return True, with_more(f"Continuing it on {target.label}", said), command


def shown_of(profiles, home):
    """profiles without the accounts you hid: what's shared with every account isn't shared with those."""
    return td.shown_profiles(profiles, td.cache_dir(home)) if home is not None else profiles


def who_has(profiles, chat_id, home):
    """The accounts that have a chat, as [{"profile": key, "name", "hidden",
    "copy", "joins", "plan"}]: hidden, one you hid; copy, which file (0, 1…:
    more than one where its copies came apart, or are different chats of one
    id); joins, that file is one chat with the others' that join before the
    chat is moved or kept on one account (join_copies); plan, it has the plan
    the chat made too."""
    groups = copies(profiles, chat_id)
    slug = chat_plan(groups[0]) if groups else None
    planned = {p.real for p, _ in plan_copies(profiles, slug)} if slug else ()
    shown = {p.key for p in shown_of(profiles, home)}
    lead = leading(groups) if len(groups) > 1 else None
    one = [lead is not None and (g is lead or joins(lead, g)) for g in groups]
    return [{"profile": p.key, "name": p.label, "hidden": p.key not in shown, "copy": n, "joins": one[n], "plan": p.real in planned}
            for n, g in enumerate(groups) for p, _ in g]


def share_with_all(profiles, chat_id, root, name=None, home=None):
    """Share a chat with every profile but those of the accounts you hid (from
    the copy of the profile `name`, if given)."""
    into = shown_of(profiles, home)
    with one_at_a_time(root):
        busy = open_on(profiles, chat_id)
        if busy:
            return False, exit_first(busy)
        ok, joined = join_copies(profiles, chat_id, root, home)
        if not ok:
            return False, joined
        ok, message = share(profiles, chat_id, into, root, named(profiles, name))
        if ok:
            message = " ".join(words for words in (message, joined, bring_plan(profiles, chat_id, into, home)) if words)
        return ok, message


def keep_only_on(profiles, chat_id, name, root, home=None):
    """Make a shared chat a normal chat of the profile `name` again; the others lose it."""
    keep = named(profiles, name)
    if keep is None:
        return False, f"No Claude profile called {name}"
    with one_at_a_time(root):
        # (open on keep itself: it goes on there with the same file; on another account, that one would lose it)
        busy = open_on(profiles, chat_id)
        if any(on != keep.label for on in busy):
            return False, exit_first([on for on in busy if on != keep.label])
        ok, joined = join_copies(profiles, chat_id, root, home)
        if not ok:
            return False, joined
        ran = None if busy else ran_before(profiles, chat_id, home)  # (running there: it has them)
        # (what goes with it: its plan as it is now, and, shared by an earlier version, its task list and uploads)
        apart = len({entry(t) for g in copies(profiles, chat_id) for _, t in g}) > 1  # (not one account's, seen through a link)
        plan = bring_plan(profiles, chat_id, [keep], home) if apart else ""
        beside = bring_beside(profiles, chat_id, root) if apart and not busy else ""
        ok, message = keep_only(profiles, chat_id, keep, root, running=bool(busy))
        if ok and home is not None:
            goes_on_on(profiles, chat_id, keep, home, ran)
        return ok, " ".join(words for words in (message, *((joined, plan, beside) if ok else ())) if words)


def plan_sharing(profiles, slug, name, share_it, to=None, home=None):
    """--share-plan (from the profile name's copy, with every profile but those of the accounts you hid, or only
    to) and --unshare-plan (keep it on name only): (ok, message). A plan in
    a project's folder (with home: looked for) isn't shared: every account
    reads it there."""
    if not td.PLAN_SLUG.match(slug or ""):
        return False, f"Not a plan name: {slug}"
    if project_copy(profiles, slug, home, plan_copies(profiles, slug))[0] is not None:
        return False, "This plan is in its project's folder: every account has it there"
    source = named(profiles, name) if name else None
    if name and source is None:
        return False, f"No Claude profile called {name}"
    if not share_it:
        return keep_plan_only(profiles, slug, source)
    into = shown_of(profiles, home)
    if to:
        target = named(profiles, to)
        if target is None:
            return False, f"No Claude profile called {to}"
        into = [target]
    return share_plan(profiles, slug, into, source, home)


# ---------------------------------------------------------------- deleting
#
# A chat, a plan or a memory can be deleted (jump.py --delete-chat,
# --delete-plan, --delete-memory; on an SSH host remote.py runs this file's
# main() there): it goes to the Trash (accounts.move_to_trash; the host's
# Trash on a host), from every account that has it, after a question the
# front ends ask with describe's words. Nothing is unlinked: another
# account's link (a shared chat's transcript and folders, a plan) goes to the
# Trash too. A chat a session has open isn't deleted.

DELETE_KINDS = ("chat", "plan", "memory")
MEMORY_KEY = re.compile(r"^(.+)/([A-Za-z0-9._-]+)/([^/]+)/memory$")  # <profile>/<project>/<name>/memory


def spot(path):
    """The directory entry path names, not followed if it's a link (entry()
    follows it): (its folder's device and inode, its name)."""
    folder = os.path.realpath(os.path.dirname(str(path)))
    try:
        st = os.stat(folder)
    except OSError:
        return folder, os.path.basename(str(path))
    return st.st_dev, st.st_ino, os.path.basename(str(path))


def and_list(names):
    names = list(names)
    return ", ".join(names[:-1]) + " and " + names[-1] if len(names) > 1 else "".join(names)


def gather(pairs):
    """[(profile, path)] → (the profiles' labels, the paths once each, as entries)."""
    labels, paths, seen = [], [], set()
    for p, path in pairs:
        if p is not None and p.label not in labels:
            labels.append(p.label)
        if present(path) and spot(path) not in seen:
            seen.add(spot(path))
            paths.append(path)
    return labels, paths


def chat_jobs(profiles, chat_id):
    """The background-job folders of a chat: [(profile, jobs/<id>, its
    state.json)] of each job that ran it (its sessionId) or took it over
    (its resumeSessionId)."""
    found = []
    for p in profiles:
        for d in td.job_dirs(p):
            job = td.read_json(d / "state.json")
            if not isinstance(job, dict):
                continue
            if chat_id in (job.get("sessionId"), job.get("resumeSessionId")) \
                    or (d.name == chat_id[:8] and not td.valid_id(job.get("sessionId"))):
                found.append((p, d, job))
    return found


def job_at_work(profiles, jobs):
    """The label of the profile where one of these jobs (chat_jobs) isn't
    finished, or has a process, or None."""
    live = {e.get("jobId") for e, _, _ in td.live_entries_all(profiles, unsure=True)}
    return next((p.label for p, d, job in jobs if d.name in live or not td.job_finished(job)), None)


def chat_to_delete(profiles, chat_id, name, root):
    """The copy of a chat that goes (the one the profile name has, else the
    only one), from every profile that shares it, with those that came apart
    from it (else the older one is listed in its place): (its accounts, the
    paths to move to the Trash, its transcript), or (None, why not, None)."""
    if not td.valid_id(chat_id):
        return None, f"Not a chat: {chat_id}", None
    groups = copies(profiles, chat_id)
    if not groups:
        return None, "That chat isn't there anymore", None
    lead = leading(groups)
    one = [g for g in groups if lead is not None and (g is lead or joins(lead, g))]
    if name:
        owner = named(profiles, name)
        if owner is None:
            return None, f"No Claude profile called {name}", None
        chat = next((g for g in groups if any(p.real == owner.real for p, _ in g)), None)
        if chat is None:
            return None, f"{owner.label} doesn't have this chat", None
    elif len(one) < len(groups):
        return None, "Several accounts have different chats with this id: say which account's goes", None
    else:
        chat = lead
    chats = one if chat in one else [chat]
    last = len(chats) == len(groups)  # (no account has it after this: nor a finished background job's record of it)
    odd = next((odd for g in chats for odd in [odd_key(g)] if odd is not None), None)
    if odd is not None:
        return None, f"Unexpected project folder {odd}; left the chat as it is", None
    others = [g for g in groups if g not in chats]
    labels, paths = gather([pair for g in chats for pair in chat_files(others + [g], g, chat_id, root)])
    paths += [d for _, d, _ in chat_jobs(profiles, chat_id) if d not in paths] if last else []
    return labels, paths, chats[0][0][1] if len(chats) == 1 else lead[0][1]


def chat_files(groups, chat, chat_id, root):
    """What a copy of a chat (one of copies' groups) is made of: [(its profile
    or None, path)]. groups: it, and those that stay."""
    path = chat[0][1]
    key = path.parent.name
    keys = project_keys(chat, key)
    sharers = [p for p, _ in chat]
    pairs = list(chat) + [(p, in_profile(p, keys, chat_id, part)) for p in sharers for part in FOLDERS]
    # (its other files there: under a project folder it was in before, and those Claude Code set aside)
    pairs += [(p, t) for p in sharers for t in
              [*transcripts(p, chat_id), *older_files(p, chat_id), *sorted(p.real.glob(f"projects/*/{chat_id}"))]]
    # (its finished background chat's folder too: else its record stays listed, with nothing to show)
    pairs += [(None, d) for _, d, _ in chat_jobs(sharers, chat_id)]
    store = store_paths(sharers, key, chat_id, root, keys)
    # (the store's own link to it, or an older file of it that no account has any more)
    pairs += [(None, t) for t in store_files(chat, chat_id, root) if same(t, path) or links(t) == 1]
    for part in FOLDERS:  # (what the profiles' links point to; not what another account's own copy still links to)
        if any(in_profile(p, keys, chat_id, part).is_symlink() for p in sharers) and store[part].is_dir() \
                and in_a_store(store[part], chat_id, root) \
                and not others_link(groups, chat, chat_id, store[part]):
            pairs.append((None, store[part]))
    return pairs


def moved_before(profiles, src, name, root, home):
    """What a chat Claude moved to the background under a new id (src: its
    transcript) was before, which goes with it: [(the id it had, its
    accounts, its paths)] (chat_to_delete), each chat it moved from
    (LinkCache.moved_from), newest first; not one open or at work (that one
    is listed by itself), nor one that went on itself (td.went_on) or that
    an account has without the copy: that's a chat still in use."""
    links, found, seen = td.LinkCache(td.cache_dir(home) / "links.json"), [], {src.stem}
    old = links.moved_from(src)
    while old and old not in seen:
        seen.add(old)
        labels, paths, path = chat_to_delete(profiles, old, name, root)
        if labels is None or open_on(profiles, old) or job_at_work(profiles, chat_jobs(profiles, old)):
            break
        there = [(p, t) for p in profiles for t in [td.transcript_path(p, old)] if t is not None]
        if any(td.transcript_path(p, src.stem) is None or td.went_on(links, t, src) for p, t in there):
            break
        found.append((old, labels, paths))
        old = links.moved_from(path)
    return found


def plan_to_delete(profiles, slug, name, home=None):
    """A plan that goes (the profile name's, else the only one), from every
    profile it's linked into: (its accounts, its paths, the file), or (None,
    why not, None). With home, one in a project's plans folder too, when
    the profile name (else any) has none of that name or an older one
    (project_copy): ([], [its path, the accounts' older ones], it); and an
    account's takes the projects' older ones along: two files of one name
    are one plan, and the older would show again."""
    if not td.PLAN_SLUG.match(slug or ""):
        return None, f"Not a plan name: {slug}", None
    have = plan_copies(profiles, slug)
    owner = named(profiles, name) if name else None
    path, _folder = project_copy(profiles, slug, home, have, owner)
    if path is not None:
        _labels, older = gather((p, c) for p, c in have if td.project_wins(path, c))
        return [], [path] + older, path
    if not have:
        return None, "That plan isn't there anymore", None
    if name:
        owner = named(profiles, name)
        if owner is None:
            return None, f"No Claude profile called {name}", None
        src = next((path for p, path in have if p.real == owner.real), None)
        if src is None:
            return None, f"{owner.label} doesn't have this plan", None
    else:
        src = have[0][1]
        if not all(same(path, src) for _, path in have):
            return None, "Several accounts have a different plan of that name: say which account's goes", None
    labels, paths = gather((p, path) for p, path in have if same(path, src))
    paths += [f for f, _folder in td.find_project_plan(profiles, slug, home, every=True) if not td.project_wins(f, src)]
    return labels, paths, src


def memory_to_delete(profiles, key):
    """A memory file, by the key the status lists it with: (its profile, its
    path), or (None, why not). An account's CLAUDE.md isn't one."""
    if (key or "").endswith("/CLAUDE.md/memory"):
        return None, "CLAUDE.md, your instructions for every chat on the account, isn't deleted from here"
    m = MEMORY_KEY.match(key or "")
    if not m or m.group(2) in (".", "..") or m.group(3) in (".", "..", "MEMORY"):
        return None, f"Not a memory: {key}"
    p = next((q for q in profiles if q.key == m.group(1)), None)
    if p is None:
        return None, f"No Claude profile called {m.group(1)}"
    path = p.path / "projects" / m.group(2) / "memory" / (m.group(3) + ".md")
    if not path.is_file():
        return None, "That memory isn't there anymore"
    return p, path


def unindex_memory(path):
    """Take the lines of the memory folder's MEMORY.md that link path's file
    out (Claude reads that index in each new chat); every other byte stays.
    Whether it changed."""
    index = os.path.realpath(str(path.parent / "MEMORY.md"))
    try:
        with open(index, "rb") as f:
            data = f.read()
    except FileNotFoundError:
        return False
    link = re.compile(rb"\]\(\s*<?(?:\./)?" + re.escape(path.name.encode("utf-8")) + rb">?(?:\s+\"[^\"]*\")?\s*\)")
    lines = data.splitlines(keepends=True)
    kept = [line for line in lines if not link.search(line)]
    if len(kept) == len(lines):
        return False
    return td.write_atomic(index, b"".join(kept))


def recap_reads(home, profiles):
    """The Recap reads what the transcripts added before one goes (week.py's
    cache keeps what it read: the Recap keeps the chat's numbers)."""
    try:
        import week  # (not on an SSH host: there it reads them when the Recap asks)
    except ImportError:
        return
    try:
        cache_root = td.cache_dir(home)
        if week.cache_path(cache_root).is_file():
            import time
            week.updated_cache(cache_root, profiles, int(time.time() * 1000))
    except Exception:  # (the Recap is no reason not to delete)
        pass


def as_one_accounts(profiles, chats, name, root, home, paths):
    """The paths to delete of chats, each one account's first (the profile
    name's, else one that has it): a shared one's files go to the Trash once,
    and one put back from there is a chat of that account again, with its
    folders. paths: theirs now, which stay so when that can't be. (Under
    one_at_a_time, which delete holds until they're in the Trash.)"""
    import accounts
    if any(accounts.trash_problem(path, home) for path in paths):
        return paths  # (to_trash says why nothing goes)
    for chat_id in chats:
        join_copies(profiles, chat_id, root, home)
        groups = copies(profiles, chat_id)
        owner = named(profiles, name) if name else None
        chat = next((g for g in groups if owner is None or any(p.real == owner.real for p, _ in g)), None)
        if chat is not None:
            keep_only(profiles, chat_id, owner or chat[0][0], root)  # (False for one that isn't shared)
    found = [chat_to_delete(profiles, chat_id, name, root) for chat_id in chats]
    if any(labels is None for labels, _, _ in found):
        return paths
    return list(dict.fromkeys(path for _, more, _ in found for path in more))


def to_trash(paths, home):
    """Move the paths to the Trash, links first (a link to a folder that went
    already would be one to nothing), a chat's transcript last (cut off before
    it, the chat is still listed, and deleting it again takes the rest): (ok,
    message)."""
    import accounts
    for path in paths:
        why = accounts.trash_problem(path, home)
        if why:
            return False, f"Nothing was deleted: {why}"
    done = 0
    try:
        for path in sorted(paths, key=lambda path: (not path.is_symlink(), path.suffix == ".jsonl")):
            accounts.move_to_trash(path, home)
            done += 1
    except (OSError, ValueError, accounts.subprocess.SubprocessError) as exc:
        return False, f"Couldn't finish: {why_failed(exc)}" + (f" ({done} of {len(paths)} moved to the Trash)" if done else "")
    return True, "Moved to the Trash"


def in_use_since(profiles, chats, began, home):
    """Why chats aren't deleted after all, looked at right before they go:
    one was opened, set to work or moved since began (ms); else ""."""
    moved = td.load_moved_accounts(td.cache_dir(home))
    for chat_id in chats:
        busy = open_on(profiles, chat_id)
        if busy:
            return exit_first(busy)
        at_work = job_at_work(profiles, chat_jobs(profiles, chat_id))
        if at_work:
            return f"It runs in the background on {at_work}. Stop it first."
        if (moved.get(chat_id) or {}).get("at", 0) >= began:
            return "It was just moved to another account. Delete it there."
    return ""


def delete_question(kind, goes):
    """What Delete asks, of what would go (delete's answer; a host's: remote.delete asks it here of the host's facts)."""
    title, on, older = goes["name"], and_list(goes["accounts"]), goes["older"]
    if kind == "memory":
        return (f"Delete the memory “{title}”? It goes to the Trash, and Claude stops reading it in new "
                f"chats in {goes['folder']}.")
    if kind == "plan":
        return (f"Delete the plan “{title}” on {on}? It goes to the Trash." if goes["accounts"] else
                f"Delete the plan “{title}” from {goes['folder']}? It goes to the Trash.") \
            + (f" So does its older copy in {and_list(older)}." if older else "")
    return (f"Delete “{title}”{on and f' on {on}'}? It goes to the Trash with its subagents and checkpoints"
            + (", and its older copy from before Claude moved it to the background" if older else "") + "; the Recap keeps its numbers.")


def delete(profiles, kind, item, name, root, home, describe=False):
    """Delete a chat, a plan or a memory (kind chat, plan, memory; name: the
    profile whose copy), or (describe) say what would go: {"ok", "message",
    and with describe "question", "name", "accounts", "open", "folder", "older"}. The question
    is the one to ask (delete_question); "open" names the account a session has the chat open
    on (it isn't deleted then: ok is false, the message says why), as does
    a background job of the chat that isn't finished; "folder": a project's plans folder the
    plan is in, or the folder whose chats read the memory; "older": where an older copy of
    a plan goes from too, or what the chat was before Claude moved it."""
    at_work, before, older, where, began = None, [], [], "", time.time() * 1000
    if kind == "memory":
        p, path = memory_to_delete(profiles, item)
        if p is None:
            return {"ok": False, "message": path}
        title = td.memory_head(path).get("name") or path.stem
        where = td.short_path(td.memory_folder(path.parent.parent)[0], home)
        labels, paths, busy = [p.label], [path], None
    elif kind == "plan":
        labels, paths, src = plan_to_delete(profiles, item, name, home)
        if labels is None:
            return {"ok": False, "message": paths}
        title, busy = td.plan_title(src) or item, None
        where = "" if labels else td.short_folder(str(src.parent), home)
        # (an older file of that name elsewhere: plan_to_delete)
        older = list(dict.fromkeys(td.short_folder(str(c.parent), home) for c in paths if not same(c, src)))
    else:
        labels, paths, src = chat_to_delete(profiles, item, name, root)
        if labels is None:
            return {"ok": False, "message": paths}
        try:
            title = td.read_chat_info(src, src.stat().st_size)[0] or item[:8]
        except OSError:
            title = item[:8]
        busy = open_on(profiles, item)
        at_work = None if busy else job_at_work(profiles, chat_jobs(profiles, item))
        # (else what it was before Claude moved it to the background comes back as a chat of its own)
        before = moved_before(profiles, src, name, root, home)
        for old, more, theirs in before:
            labels += [label for label in more if label not in labels]
            paths += [path for path in theirs if path not in paths]
            older.append(old)
    why = exit_first(busy) if busy else ""
    if at_work:
        why = f"It runs in the background on {at_work}. Stop it first."
    if describe:
        goes = {"name": title, "accounts": labels, "open": busy[0] if busy else "", "folder": where, "older": older}
        question = delete_question(kind, goes)
        if kind == "plan":
            question += td.plan_tasks_go(td.queued_for_plan(td.cache_dir(home), item))
        return {"ok": not why, "message": why or question, "question": question, **goes}
    if why:
        return {"ok": False, "message": why}
    chats = [item] + [old for old, _, _ in before] if kind == "chat" else []
    if chats:
        recap_reads(home, profiles)
    with one_at_a_time(root):
        if chats:
            why = in_use_since(profiles, chats, began, home)
            if why:
                return {"ok": False, "message": why}
            paths = as_one_accounts(profiles, chats, name, root, home, paths)
        ok, message = to_trash(paths, home)
    # (one another account has a copy of that went on: what's kept of it by its id is that one's too)
    stays = {i for i in chats if any(td.transcript_path(p, i) is not None for p in profiles)}
    if ok and kind == "memory":
        try:
            unindex_memory(path)
        except OSError as exc:
            message += f", but MEMORY.md still names it ({exc.strerror or exc})"
    if ok:
        try:
            for i in [i for i in [item] + [old for old, _, _ in before] if i not in stays]:
                td.forget_deleted(td.cache_dir(home), kind + "s" if kind != "memory" else "memories", i)
        except OSError:
            pass
    return {"ok": ok, "message": message, **({"stays": True} if ok and item in stays else {})}


USAGE = ("usage: sharing.py (--share CHAT_ID | --who CHAT_ID | --continue CHAT_ID [--end-first] | --unshare CHAT_ID) [--profile PROFILE]\n"
         "       sharing.py --join CHAT_ID\n"
         "       sharing.py (--share-plan SLUG [--to PROFILE] | --unshare-plan SLUG) [--profile PROFILE]\n"
         "       sharing.py (--delete-chat CHAT_ID | --delete-plan SLUG) [--profile PROFILE] [--describe]\n"
         "       sharing.py --delete-memory KEY [--describe]\n"
         "       sharing.py --move-plan SLUG [--profile PROFILE] [--into FOLDER | --back] [--no-setting]\n"
         "                  [--if-exists keep|replace] [--describe]\n"
         "                  [--config-dir DIR]... [--remote]   (--continue, --unshare and --unshare-plan need --profile)")


def main(argv=None):
    """On an SSH host (remote.py): prints {"ok", "message"} and, for
    --continue, "command"; for it and --unshare "profile" and "account", the
    account the chat is on now. --again: asked before, with the answer lost
    on the way (remote.sharing_answer): --unshare of a chat (or a plan) only
    that account has is done then, a --join that finds one copy on several
    accounts, a --delete of what's gone, and a --move-plan of one that's
    there. --continue with --describe: only whether it
    could be."""
    args = sys.argv[1:] if argv is None else list(argv)
    action, chat_id, name, extra, remote, end_first, to = None, None, None, [], False, False, None
    describe, into, back, setting, if_exists, again = False, None, False, True, None, False
    while args:
        arg = args.pop(0)
        if arg in ("--share", "--continue", "--unshare", "--join", "--who", "--share-plan", "--unshare-plan", "--delete-chat",
                   "--delete-plan", "--delete-memory", "--move-plan") and args and action is None:
            action, chat_id = arg, args.pop(0)
        elif arg == "--describe":
            describe = True
        elif arg == "--into" and args:
            into = args.pop(0)
        elif arg == "--back":
            back = True
        elif arg == "--no-setting":
            setting = False
        elif arg == "--if-exists" and args:
            if_exists = args.pop(0)
        elif arg == "--profile" and args:
            name = args.pop(0)
        elif arg == "--to" and args:
            to = args.pop(0)
        elif arg == "--end-first":
            end_first = True
        elif arg == "--again":
            again = True
        elif arg == "--config-dir" and args:
            extra.append(args.pop(0))
        elif arg == "--remote":
            remote = True
        else:
            sys.exit(USAGE)
    deleting = action is not None and action.startswith("--delete-")
    moving = action == "--move-plan"
    if action is None or (action not in ("--share", "--join", "--who", "--share-plan") and not deleting and not moving and not name) \
            or (describe and not deleting and not moving and action != "--continue") \
            or ((into is not None or back or not setting or if_exists is not None) and not moving) or (into and back):
        sys.exit(USAGE)
    home, command, more = Path.home(), None, {}
    try:
        profiles, root = td.discover_profiles(home, extra), store_root(home)
        if action == "--share":
            ok, message = share_with_all(profiles, chat_id, root, name, home)
        elif action == "--join":
            ok, message = join(profiles, chat_id, root, home)
            if not ok and again and [len(g) > 1 for g in copies(profiles, chat_id)] == [True]:
                ok, message = True, "The copies of this chat are one now."
        elif action == "--who":
            ok, message, more = True, "", {"on": who_has(profiles, chat_id, home)}
        elif action == "--unshare":
            ok, message = keep_only_on(profiles, chat_id, name, root, home)
            keep = named(profiles, name)
            if not ok and again and keep is not None and [w["profile"] for w in who_has(profiles, chat_id, home)] == [keep.key]:
                ok, message = True, f"This chat is only on {keep.label} now."
        elif action in ("--share-plan", "--unshare-plan"):
            with one_at_a_time(root):  # (asked again: once the first is over)
                ok, message = plan_sharing(profiles, chat_id, name, action == "--share-plan", to, home)
            keep = named(profiles, name) if name else None
            if not ok and again and action == "--unshare-plan" and [p for p, _ in plan_copies(profiles, chat_id)] == [keep]:
                ok, message = True, f"The plan is only on {keep.label} now."
        elif deleting:
            more = delete(profiles, action[len("--delete-"):], chat_id, name, root, home, describe)
            ok, message = more.pop("ok"), more.pop("message")
            if again and not ok and message.endswith(GONE):
                ok, message = True, "Moved to the Trash"
        elif moving:
            with contextlib.nullcontext() if describe else one_at_a_time(root):
                more = move_plan(profiles, home, chat_id, name, into, back, setting, if_exists, describe, again)
            ok, message = more.pop("ok"), more.pop("message")
        elif describe:
            ok, message = could_give(profiles, chat_id, name, root)
        else:
            # A click: the login shell may be asked where claude is
            ok, message, command = continue_command(profiles, chat_id, name, root, home,
                                                    td.find_claude(home, ask_shell=True), end_first)
        if ok and action in ("--continue", "--unshare") and not describe:
            # (for the asking computer: the account what it keeps going and has queued goes on with)
            profile = named(profiles, name)
            more = {"profile": profile.key, "account": td.account_title(profiles, profile)}
    except Exception as exc:  # report, don't crash: the widget shows the message
        ok, message = False, f"{type(exc).__name__}: {exc}"
    if remote:
        # Login scripts on the host may print things first: the JSON follows a marker
        sys.stdout.write("\n" + td.REMOTE_MARK + " ")
    # ASCII: a lone surrogate in a name can't break the answer
    json.dump({"ok": ok, "message": message, **more, **({"command": command} if command else {})}, sys.stdout)
    sys.stdout.write("\n")


if __name__ == "__main__":
    main()
