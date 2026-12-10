#!/bin/bash
# The deb's postrm (electron-builder.yml: deb.afterRemove): electron-builder's after-remove, as 26.18.0 has it
# (node_modules/app-builder-lib/templates/linux/after-remove.tpl), in its two parts, each word for word between its
# markers (test/deb.test.ts checks them), and each run only when it should. dpkg runs it with what happened: "remove"
# (the package's files are gone), "purge" (after a remove: its configuration goes too), or "upgrade" for the old
# package on an upgrade or a reinstall (before the new one's postinst, which registers /usr/bin/talpy-den and the
# profile again), "failed-upgrade", "abort-install", "abort-upgrade" or "disappear", where it does nothing, as the
# rpm's does nothing but on an erase (build/rpm-after-remove.tpl).
# - remove: /usr/bin/talpy-den goes (its link part), and the core stops in each running user manager (unless
#   policy-rc.d says no, as the restart in build/deb-after-install.tpl).
# - purge: the AppArmor profile build/deb-after-install.tpl put in /etc/apparmor.d is unloaded (outside a chroot) and
#   deleted (its profile part), with the compiled copy of it that apparmor_parser --write-cache kept. Until then it's
#   kept as dpkg keeps a package's configuration after a remove: it names only /opt/talpy-den/talpy-den, which went
#   with the package, and a reinstall loads it again. What an administrator added for it (/etc/apparmor.d/local/
#   talpy-den, which the profile includes if it exists) is theirs, and stays.
if [ "$1" = remove ]; then
# --- electron-builder's after-remove.tpl: its link part ---

# Delete the link to the binary
# update-alternatives --remove <name> <path>: 'path' must be the registered alternative binary,
# not the generic symlink — see https://man7.org/linux/man-pages/man1/update-alternatives.1.html
if type update-alternatives >/dev/null 2>&1; then
    update-alternatives --remove '${executable}' '/opt/${sanitizedProductName}/${executable}'
else
    rm -f '/usr/bin/${executable}'
fi
# --- end of its link part ---
# The core's socket and service stopped in every running user manager, and each manager reloaded: the units' files are
# gone, but a manager keeps them loaded ("not-found active") till the user logs out, its socket listening for a
# service that can't start any more. Not disabled: the user's link in sockets.target.wants stays (dangling, said
# nowhere), so a reinstall starts the core again at the next login. Each call waits 15 s at most, as the restart's.
policy=0
if [ -x /usr/sbin/policy-rc.d ]; then /usr/sbin/policy-rc.d talpy-den-core.service stop >/dev/null 2>&1 || policy=$?; fi
if [ "$policy" != 101 ] && [ -z "${DPKG_ROOT:-}" ] && [ -d /run/systemd/system ]; then
    export SYSTEMD_BUS_TIMEOUT=15s
    for unit in $(systemctl list-units --no-legend --plain 'user@*.service' 2>/dev/null); do
        [[ $unit =~ ^user@([0-9]+)\.service$ ]] || continue
        uid=${BASH_REMATCH[1]}
        systemctl --quiet --user --machine "$uid@" stop talpy-den-core.socket talpy-den-core.service >/dev/null 2>&1 || true
        systemctl --quiet --user --machine "$uid@" daemon-reload >/dev/null 2>&1 || true
    done
fi
fi

if [ "$1" = purge ]; then
# --- electron-builder's after-remove.tpl: its profile part ---

APPARMOR_PROFILE_DEST='/etc/apparmor.d/${executable}'

# Remove and unload apparmor profile.
if [ -f "$APPARMOR_PROFILE_DEST" ]; then
  # Unload the profile from the running kernel before deleting the file so the
  # policy is not left enforced until the next reboot.  Mirror the chroot guard
  # used in the after-install script — live AppArmor operations are not
  # meaningful inside a chroot.
  # https://wiki.debian.org/AppArmor/HowToUse
  if apparmor_status --enabled > /dev/null 2>&1; then
    if ! { [ -x '/usr/bin/ischroot' ] && /usr/bin/ischroot; } && hash apparmor_parser 2>/dev/null; then
      apparmor_parser --remove "$APPARMOR_PROFILE_DEST" || true
    fi
  fi
  rm -f "$APPARMOR_PROFILE_DEST"
fi
# --- end of its profile part ---
    rm -f /var/cache/apparmor/*/'${executable}'
fi
exit 0
