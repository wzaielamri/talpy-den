#!/usr/bin/env bash
# A KWin of its own, on a session bus of its own, for the KWin checks made by hand (release 3b: Task 33, the app's
# windows nobody sees; Task 36, their places). Never the owner's KWin, session bus or display.
#
#   tools/kwin/nested.sh [--app] [--x11] [--outputs N] [--keep] [--] command [args…]
#
# - The environment is iso's (docs/development.md): env -i with only what's needed; first on PATH, stand-ins for the
#   desktop's openers (xdg-open, kde-open, kde-open5, gio, kioclient, kioclient5, notify-send), each noting its call in
#   stubs.log (a run that calls one fails), a claude that fails, the network's tools and the desktop's other programs
#   (ssh, curl, kdeconnect-cli, systemctl, …: they refuse, noted in others.log) and the container engines listing no
#   container (the real rootless podman takes a new runtime folder for a reboot and leaves a pause process in the
#   owner's user manager); a HOME, XDG folders, TMPDIR and runtime folder
#   (0700) of the run's own, in a short /tmp folder (a Unix socket's path holds 108 bytes); no DISPLAY or
#   WAYLAND_DISPLAY of the owner's, and no system bus; core dumps off (prlimit --core=1:1: with the kernel piping
#   crashes to systemd-coredump, 1 is the limit that keeps one from reaching it, and DrKonqi); its memory capped
#   (systemd-run --user --scope, the only use of the owner's user manager).
# - The bus: dbus-run-session --config-file, with a session bus's config written into the run's folder: its socket
#   there, EXTERNAL logins, the session bus's policy (dbus-daemon 1.16 refuses every message without one) and no
#   service folder, so nothing can be started through it (no portal, no KDE Connect, no activity manager). The
#   environment is set on the dbus-run-session command itself: set inside it, it's too late for the daemon.
# - KWin: kwin_wayland --virtual --no-lockscreen --no-global-shortcuts --no-kactivities, N screens of 1920×1080 side
#   by side (2 by default), on the socket wayland-td3b, with KDE_DEBUG=1 and QT_FORCE_STDERR_LOGGING=1: its log, its
#   scripts' console lines too, in $TD_NESTED/kwin.log.
# - --app: the app from this checkout on that KWin (app/dist: `node esbuild.mjs` in app/ first), with
#   --ozone-platform=wayland, XDG_CURRENT_DESKTOP=KDE (env -i dropped it, and the core's isKde reads it) and
#   TALPY_DEN_CORE=off (the app's own session, no core's socket); its stderr in $TD_NESTED/app.log. Its HOME is the
#   run's, made up: no chat in it unless the command puts some there first (tools/bench/fake_chats.py), and the app is
#   then started by the command itself, with TD_ELECTRON and TD_APP (its binary, the app's folder).
# - --x11: KWin starts Xwayland too (--xwayland), whose display and Xauthority it gives the programs it starts: one of
#   them writes both into the run's folder, and the command gets them as TD_X11_DISPLAY and TD_X11_XAUTHORITY (never
#   guessed from /tmp/.X11-unix, where the owner's displays are too); --app then runs the app on X11 there
#   (--ozone-platform=x11), as on KDE's X11 session.
# - Then the command, in that environment, with TD_NESTED (the run's folder), TD_REPO, TD_KWIN_PID (the nested KWin's,
#   for its CPU), WAYLAND_DISPLAY and DBUS_SESSION_BUS_ADDRESS (the nested ones) set. It loads its KWin scripts through
#   gdbus, as the app does (org.kde.kwin.Scripting loadScript, then the script's run). The run ends with it: the app
#   and KWin ended, then what's left in the run's scope and every process left with its runtime folder, then the folder
#   removed (with --keep, kept and said).
# Never eu-stack, gdb or a debugger here, nor on any process of the owner's.

set -euo pipefail

REPO=$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)
SOCKET=wayland-td3b

if [ "${1:-}" = --inside ]; then
  # (inside dbus-run-session: KWin, the app, then the command)
  shift
  app=$1 outputs=$2 x11=$3
  shift 3
  xwayland=()
  # (Xwayland's display, as KWin gives it to the programs it starts: written into the run's folder, never guessed)
  [ "$x11" = 1 ] && xwayland=(--xwayland "sh -c 'printf \"%s\\n%s\\n\" \"\$DISPLAY\" \"\$XAUTHORITY\" > $TD_NESTED/x11'")
  KDE_DEBUG=1 QT_FORCE_STDERR_LOGGING=1 kwin_wayland --virtual --no-lockscreen --no-global-shortcuts --no-kactivities \
    --output-count "$outputs" --width 1920 --height 1080 --socket "$SOCKET" "${xwayland[@]}" > "$TD_NESTED/kwin.log" 2>&1 &
  kwin=$!
  for _ in $(seq 100); do
    [ -S "$XDG_RUNTIME_DIR/$SOCKET" ] && gdbus call --session --dest org.kde.KWin --object-path /KWin \
      --method org.freedesktop.DBus.Peer.Ping > /dev/null 2>&1 && break
    sleep 0.1
  done
  if ! [ -S "$XDG_RUNTIME_DIR/$SOCKET" ]; then
    echo "nested.sh: KWin didn't start (kwin.log follows)" >&2
    cat "$TD_NESTED/kwin.log" >&2
    kill "$kwin" 2> /dev/null || true
    exit 1
  fi
  export WAYLAND_DISPLAY=$SOCKET TD_KWIN_PID=$kwin
  ozone=(--ozone-platform=wayland)
  if [ "$x11" = 1 ]; then
    for _ in $(seq 100); do [ -s "$TD_NESTED/x11" ] && break; sleep 0.1; done
    [ -s "$TD_NESTED/x11" ] || { echo "nested.sh: Xwayland didn't start" >&2; kill "$kwin"; exit 1; }
    { read -r TD_X11_DISPLAY; read -r TD_X11_XAUTHORITY; } < "$TD_NESTED/x11"
    export TD_X11_DISPLAY TD_X11_XAUTHORITY
    ozone=(--ozone-platform=x11)
  fi
  app_pid=""
  if [ "$app" = 1 ]; then
    if [ "$x11" = 1 ]; then
      DISPLAY=$TD_X11_DISPLAY XAUTHORITY=$TD_X11_XAUTHORITY XDG_CURRENT_DESKTOP=KDE TALPY_DEN_CORE=off \
        "$TD_ELECTRON" "$TD_APP" "${ozone[@]}" > "$TD_NESTED/app.log" 2>&1 &
    else
      XDG_CURRENT_DESKTOP=KDE TALPY_DEN_CORE=off "$TD_ELECTRON" "$TD_APP" "${ozone[@]}" > "$TD_NESTED/app.log" 2>&1 &
    fi
    app_pid=$!
  fi
  rc=0
  "$@" || rc=$?
  [ -n "$app_pid" ] && kill "$app_pid" 2> /dev/null && wait "$app_pid" 2> /dev/null || true
  kill "$kwin" 2> /dev/null || true
  wait "$kwin" 2> /dev/null || true
  exit "$rc"
fi

app=0 outputs=2 keep=0 x11=0
while [ $# -gt 0 ]; do
  case "$1" in
    --app) app=1; shift ;;
    --x11) x11=1; shift ;;
    --outputs) outputs=$2; shift 2 ;;
    --keep) keep=1; shift ;;
    --) shift; break ;;
    -*) echo "nested.sh: unknown option $1" >&2; exit 2 ;;
    *) break ;;
  esac
done
[ $# -gt 0 ] || { echo "usage: tools/kwin/nested.sh [--app] [--x11] [--outputs N] [--keep] [--] command [args…]" >&2; exit 2; }
command -v kwin_wayland > /dev/null || { echo "nested.sh: kwin_wayland isn't installed" >&2; exit 1; }

T=$(mktemp -d /tmp/tdk.XXXXXX)
mkdir -m 0700 "$T/run" "$T/home" "$T/stubs" "$T/config" "$T/cache" "$T/data" "$T/state"
for c in xdg-open kde-open kde-open5 gio kioclient kioclient5 notify-send; do
  printf '#!/bin/sh\necho "$(basename "$0") $*" >> %s/stubs.log\nexit 1\n' "$T" > "$T/stubs/$c"
done
# (and, as the smoke tests' world has them: a claude that fails, the network's tools and the desktop's other programs
# refusing, noted in others.log; the container engines listing nothing, since the real rootless podman takes a new
# runtime folder for a reboot and leaves a pause process behind)
printf '#!/bin/sh\necho "claude is a stand-in here" >&2\nexit 1\n' > "$T/stubs/claude"
for c in curl wget ssh scp sftp nc ncat telnet ftp rsync ping dig host nslookup kdeconnect-cli code okular konsole \
         gnome-terminal gsettings qdbus systemctl; do
  printf '#!/bin/sh\necho "$(basename "$0") $*" >> %s/others.log\nexit 1\n' "$T" > "$T/stubs/$c"
done
for c in podman docker nerdctl; do
  printf '#!/bin/sh\ncase "$*" in\n  --version) echo "%s version 0.0.0 (a stand-in)" ;;\n  "ps -a --format json") echo "[]" ;;\n  "ps -a -q --no-trunc") ;;\n  *) exit 125 ;;\nesac\n' "$c" > "$T/stubs/$c"
done
chmod 0700 "$T/stubs/"*
cat > "$T/bus.conf" << EOF
<!DOCTYPE busconfig PUBLIC "-//freedesktop//DTD D-Bus Bus Configuration 1.0//EN"
 "http://www.freedesktop.org/standards/dbus/1.0/busconfig.dtd">
<busconfig>
  <type>session</type>
  <listen>unix:dir=$T</listen>
  <auth>EXTERNAL</auth>
  <policy context="default">
    <allow send_destination="*" eavesdrop="true"/>
    <allow eavesdrop="true"/>
    <allow own="*"/>
  </policy>
</busconfig>
EOF

node_dir=$(dirname "$(command -v node)")
unit=tdk-${T#/tmp/tdk.}-$$
rc=0
systemd-run --user --scope --quiet --unit="$unit" -p MemoryMax=8G -p MemorySwapMax=0 -- \
  prlimit --core=1:1 env -i PATH="$T/stubs:$node_dir:/usr/local/bin:/usr/bin:/bin" LANG=C.UTF-8 TERM=dumb \
    HOME="$T/home" XDG_CONFIG_HOME="$T/config" XDG_CACHE_HOME="$T/cache" XDG_DATA_HOME="$T/data" \
    XDG_STATE_HOME="$T/state" XDG_RUNTIME_DIR="$T/run" TMPDIR="$T" \
    DBUS_SYSTEM_BUS_ADDRESS=unix:path=/nonexistent/system_bus_socket \
    TD_NESTED="$T" TD_REPO="$REPO" TD_ELECTRON="$REPO/app/node_modules/electron/dist/electron" TD_APP="$REPO/app" \
    dbus-run-session --config-file="$T/bus.conf" -- bash "$REPO/tools/kwin/nested.sh" --inside "$app" "$outputs" "$x11" "$@" \
  || rc=$?

# (what's left of the run, nothing of which may outlive it: what's still in its scope, then any process with its
# runtime folder)
systemctl --user stop "$unit.scope" 2> /dev/null || true
left=()
for e in /proc/[0-9]*/environ; do
  pid=${e#/proc/}; pid=${pid%/environ}
  grep -qzx "XDG_RUNTIME_DIR=$T/run" "$e" 2> /dev/null && left+=("$pid")
done
if [ ${#left[@]} -gt 0 ]; then
  echo "nested.sh: ended what was left of the run: ${left[*]}" >&2
  kill "${left[@]}" 2> /dev/null || true
  sleep 1
  kill -9 "${left[@]}" 2> /dev/null || true
fi
if [ -s "$T/stubs.log" ]; then
  echo "nested.sh: a stand-in was called:" >&2
  cat "$T/stubs.log" >&2
  rc=1
fi
if [ "$keep" = 1 ]; then
  echo "nested.sh: the run's folder is kept: $T" >&2
else
  rm -rf "$T"
fi
exit "$rc"
