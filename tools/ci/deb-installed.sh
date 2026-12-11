#!/bin/bash
# The app's deb as installed (app/: npm run deb), checked as a user would start it: CI's job "App's deb"
# (.github/workflows/tests.yml) runs it on Ubuntu's runners once `sudo apt-get install ./talpy-den_<version>_amd64.deb`
# installed it, as the runner's user (who has sudo). It checks:
# 1. the deb's files: /usr/bin/talpy-den leads to /opt/talpy-den/talpy-den, and chrome-sandbox isn't setuid (the
#    postinst makes it so only where user namespaces don't work at all);
# 2. (not with --no-apparmor: a container, which can't load a profile) AppArmor restricts unprivileged user
#    namespaces, turned on if it isn't (kernel.apparmor_restrict_unprivileged_userns=1), and it bites: an ordinary
#    program can't map itself root in a user namespace of its own; and the deb's profile, talpy-den, is loaded;
# 3. the core's socket turned on in the user's own systemd manager (lingering, as a desktop session's would run), as
#    the app's first start does: systemctl --user enable --now talpy-den-core.socket;
# 4. the app started as a user starts it (talpy-den, on a private X server: xvfb-run), with a home of its own: it
#    stays up, its pages run in Electron's sandbox (a renderer in a user namespace of its own, with seccomp's filter
#    on: Chromium's namespace sandbox, which the profile lets it make where the restriction is on; without the
#    profile Electron would abort with "No usable sandbox"), and it connects to the deb's core, which its connection
#    starts and which takes it (the core's journal: "Window #1 came", said only for a hello of its own build).
# Everything it started is stopped at its end (the app, the core's service and socket, the linger); the deb stays.
set -euo pipefail

apparmor=1
case "${1:-}" in
  "") ;;
  --no-apparmor) apparmor=0 ;;
  *) echo "usage: $0 [--no-apparmor]" >&2; exit 2 ;;
esac

APP=/opt/talpy-den/talpy-den
WAIT=90 # seconds the app has to come up (a cold start on a CI runner, its core started by its connection)
fail() { echo "FAIL: $*" >&2; exit 1; }
ok() { echo "ok: $*"; }

uid=$(id -u)
user=$(id -un)
[ "$uid" != 0 ] || fail "run it as the user who'd use the app, not as root"

# 1. the deb's files
[ -x "$APP" ] || fail "$APP isn't installed"
[ "$(readlink -f /usr/bin/talpy-den)" = "$APP" ] || fail "/usr/bin/talpy-den doesn't lead to $APP"
[ "$(stat -c %a /opt/talpy-den/chrome-sandbox)" = 755 ] || fail "chrome-sandbox is $(stat -c %a /opt/talpy-den/chrome-sandbox), not 755"
ok "the deb's files: talpy-den, chrome-sandbox not setuid"

# 2. AppArmor's restriction on, and the deb's profile loaded
if [ $apparmor = 1 ]; then
  sudo sysctl -q -w kernel.apparmor_restrict_unprivileged_userns=1
  [ "$(sysctl -n kernel.apparmor_restrict_unprivileged_userns)" = 1 ] || fail "AppArmor's restriction of user namespaces won't turn on"
  # (a copy of unshare, which no profile names (Ubuntu's own may name /usr/bin/unshare): it gets a user namespace
  # without capabilities, so it can't write its uid map)
  probe=$(mktemp -d)
  cp /usr/bin/unshare "$probe/unshare"
  if "$probe/unshare" --user --map-root-user true 2>/dev/null; then
    rm -rf "$probe"
    fail "an ordinary program still maps itself root in a user namespace of its own: the restriction doesn't bite"
  fi
  rm -rf "$probe"
  ok "AppArmor restricts unprivileged user namespaces, and it bites"
  sudo grep -E '^talpy-den \(' /sys/kernel/security/apparmor/profiles >/dev/null || fail "the deb's AppArmor profile talpy-den isn't loaded"
  ok "the deb's AppArmor profile is loaded: $(sudo grep -E '^talpy-den \(' /sys/kernel/security/apparmor/profiles)"
fi

# 3. the core's socket, in the user's own manager
lingered=0
if [ "$(loginctl show-user "$user" -p Linger --value 2>/dev/null || true)" != yes ]; then
  sudo loginctl enable-linger "$user"
  lingered=1
fi
export XDG_RUNTIME_DIR=/run/user/$uid
for _ in $(seq 100); do [ -S "$XDG_RUNTIME_DIR/systemd/private" ] && break; sleep 0.2; done
[ -S "$XDG_RUNTIME_DIR/systemd/private" ] || fail "no systemd user manager for $user"
systemctl --user daemon-reload
[ "$(systemctl --user show -p FragmentPath --value talpy-den-core.socket)" = /usr/lib/systemd/user/talpy-den-core.socket ] \
  || fail "the user manager doesn't see the deb's talpy-den-core.socket"
systemctl --user enable --now talpy-den-core.socket
[ -S "$XDG_RUNTIME_DIR/talpy-den/core.sock" ] || fail "the core's socket doesn't listen at $XDG_RUNTIME_DIR/talpy-den/core.sock"
[ "$(systemctl --user is-active talpy-den-core.service || true)" != active ] || fail "the core's service runs before anything connected"
ok "the core's socket listens (the service not started yet)"

# 4. the app, started as a user starts it, with a home of its own
home=$(mktemp -d)
app_pid=
# The user's processes of the app's binary, each as "<pid> <its command line>": the app as started (talpy-den) and its
# Electron's children (/opt/talpy-den/talpy-den --type=…); not its core, whose command line reads talpy-den-core (it
# sets its process title as it starts: its first moments aside). By their command line, which anyone can read:
# the sandboxed ones aren't dumpable, so their /proc/<pid>/exe and ns are root's alone (and in a container not even
# root's, without CAP_SYS_PTRACE)
app_processes() {
  local p cmd
  for p in $(pgrep -u "$uid" || true); do
    cmd=$(tr '\0' ' ' 2>/dev/null <"/proc/$p/cmdline") || continue
    case "${cmd%% *}" in talpy-den | "$APP") echo "$p $cmd" ;; esac
  done
  return 0
}
# (the app first, SIGTERM: Electron quits as it would, then xvfb-run ends its X server; the core with its socket, in
# the user's manager; what's left after 10 s, SIGKILL; the home once nothing writes to it)
stop() {
  local p _
  for p in $(app_processes | awk '!/talpy-den-core/ { print $1 }'); do kill "$p" 2>/dev/null || true; done
  systemctl --user disable --now talpy-den-core.socket talpy-den-core.service >/dev/null 2>&1 || true
  for _ in $(seq 50); do
    [ -z "$(app_processes)" ] && { [ -z "$app_pid" ] || ! kill -0 "$app_pid" 2>/dev/null; } && break
    sleep 0.2
  done
  for p in $(app_processes | awk '{ print $1 }'); do kill -9 "$p" 2>/dev/null || true; done
  [ -n "$app_pid" ] && kill "$app_pid" 2>/dev/null || true
  [ $lingered = 1 ] && sudo loginctl disable-linger "$user" || true
  # (the app's container check runs podman with this home: what of it still runs, its pause process too, ended; then
  # its rootless storage removed in its own user namespace, where the user's sub-ids are its own. An overlay check of
  # its cut short leaves a work/work of mode 000 with files in it, which rm can't open: on ubuntu-24.04 that failed
  # the job after every check had passed)
  for p in $(pgrep -u "$uid" || true); do
    grep -qzxF "HOME=$home" "/proc/$p/environ" 2>/dev/null && kill -9 "$p" 2>/dev/null || true
  done
  if [ -d "$home/.local/share/containers" ] && command -v podman >/dev/null; then
    HOME=$home XDG_CONFIG_HOME=$home/.config XDG_DATA_HOME=$home/.local/share \
      podman unshare rm -rf "$home/.local/share/containers" 2>/dev/null || true
  fi
  chmod -R u+rwX "$home" 2>/dev/null || true
  rm -rf "$home" || echo "::warning::the app's home ($home) wasn't removed whole"
}
trap stop EXIT
log=$home/app.log
mkdir "$home/tmp"
# (xvfb-run waits for the app, and ends its X server once the app ends; its auth file and Chromium's scoped dirs in
# the home's tmp too)
HOME=$home XDG_CONFIG_HOME=$home/.config XDG_CACHE_HOME=$home/.cache XDG_DATA_HOME=$home/.local/share \
  XDG_STATE_HOME=$home/.local/state TMPDIR=$home/tmp xvfb-run -a -s "-screen 0 1920x1080x24" talpy-den >"$log" 2>&1 &
app_pid=$!

# Electron's processes of the app: the browser (no --type, and not the core: talpy-den-core), a renderer
browser=
renderer=
came=0
deadline=$((SECONDS + WAIT))
while :; do
  kill -0 "$app_pid" 2>/dev/null || { cat "$log"; fail "the app ended"; }
  processes=$(app_processes)
  # (the browser is dumpable: its exe says it's the deb's binary)
  [ -n "$browser" ] || browser=$(awk '!/--type=|talpy-den-core/ { print $1; exit }' <<<"$processes")
  if [ -n "$browser" ] && [ "$(readlink "/proc/$browser/exe" 2>/dev/null)" != "$APP" ]; then
    fail "the app runs $(readlink "/proc/$browser/exe" 2>/dev/null), not $APP"
  fi
  [ -n "$renderer" ] || renderer=$(awk '/--type=renderer/ { print $1; exit }' <<<"$processes")
  grep -q "Window #1 came" <<<"$(sudo journalctl --no-pager -q _UID="$uid" _SYSTEMD_USER_UNIT=talpy-den-core.service 2>/dev/null || true)" && came=1
  [ -n "$browser" ] && [ -n "$renderer" ] && [ $came = 1 ] && break
  if [ $SECONDS -ge $deadline ]; then
    echo "--- the app's processes"; app_processes | cut -c1-200
    echo "--- the app's output"; cat "$log"
    echo "--- the core's journal"; sudo journalctl --no-pager _UID="$uid" _SYSTEMD_USER_UNIT=talpy-den-core.service || true
    fail "within ${WAIT}s: browser '${browser}', renderer '${renderer}', the core took the app: $came"
  fi
  sleep 1
done
ok "the app is up (browser $browser, renderer $renderer)"

# its renderer in Electron's sandbox, as anyone can read it: seccomp's filter on, no new privileges, and Chromium's
# namespace sandbox: a user namespace of its own (its uid map isn't the browser's) and a PID namespace of its own (one
# more level of pids in its NSpid than the browser has)
[ "$(awk '/^Seccomp:/ { print $2 }' "/proc/$renderer/status")" = 2 ] || fail "the renderer runs without seccomp's filter"
[ "$(awk '/^NoNewPrivs:/ { print $2 }' "/proc/$renderer/status")" = 1 ] || fail "the renderer could gain privileges (NoNewPrivs isn't set)"
[ "$(cat "/proc/$renderer/uid_map")" != "$(cat "/proc/$browser/uid_map")" ] \
  || fail "the renderer is in the browser's user namespace: Chromium's namespace sandbox isn't on"
levels() { awk '/^NSpid:/ { print NF - 1 }' "/proc/$1/status"; }
[ "$(levels "$renderer")" -gt "$(levels "$browser")" ] || fail "the renderer is in the browser's PID namespace: Chromium's namespace sandbox isn't on"
! grep -q "No usable sandbox" "$log" || { cat "$log"; fail "Electron's sandbox complained"; }
ok "its renderer is sandboxed: seccomp filter, no new privileges, user and PID namespaces of its own"

# the deb's core, started by the app's connection, took it (a hello of its own build)
[ "$(systemctl --user is-active talpy-den-core.service)" = active ] || fail "the core's service isn't running"
# (its command line and process name read talpy-den-core, which the core sets: what its process runs is its exe and its
# unit's command)
core=$(systemctl --user show -p MainPID --value talpy-den-core.service)
ran=$(systemctl --user show -p ExecStart --value talpy-den-core.service)
[ "$(readlink "/proc/$core/exe")" = "$APP" ] && grep -qF "argv[]=$APP /opt/talpy-den/resources/core/talpy-den-core.js ;" <<<"$ran" \
  || fail "the core's service runs $(readlink "/proc/$core/exe") ($ran), not the app's Electron on its core"
[ "$(cat "/proc/$core/comm")" = talpy-den-core ] || fail "the core's process is named $(cat "/proc/$core/comm"), not talpy-den-core"
ok "the app connected to the deb's core (its Electron as Node, pid $core, named talpy-den-core), which took it"
echo "--- the core's journal"
sudo journalctl --no-pager -o cat _UID="$uid" _SYSTEMD_USER_UNIT=talpy-den-core.service || true
