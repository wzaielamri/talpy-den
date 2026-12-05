#!/bin/bash
# The deb's postinst (electron-builder.yml: deb.afterInstall): electron-builder's after-install, as 26.18.0 has it
# (node_modules/app-builder-lib/templates/linux/after-install.tpl, between the markers: test/deb.test.ts checks it's
# that file word for word), as the rpm's is (build/rpm-after-install.tpl), then what an upgrade needs.
# electron-builder's part: /usr/bin/talpy-den (update-alternatives), chrome-sandbox's mode, the desktop database, and
# the AppArmor profile Ubuntu 24.04 and later need for Electron's sandbox: with unprivileged user namespaces
# restricted (kernel.apparmor_restrict_unprivileged_userns), Electron aborts ("No usable sandbox") unless a profile
# lets /opt/talpy-den/talpy-den use them, as Chrome's and VS Code's packages do; the app never runs with --no-sandbox.
# The profile (resources/apparmor-profile, electron-builder's apparmor-profile.tpl) is copied to
# /etc/apparmor.d/talpy-den and loaded only where AppArmor is on and its parser takes it (AppArmor 4's abi): Ubuntu
# 22.04's and Debian 12's AppArmor 3 neither need it nor take it, and are never left with a profile their boot can't
# load. build/deb-after-remove.tpl unloads and deletes it on a purge.
# dpkg runs it with "configure" and, on an upgrade or a reinstall, the version that was configured before. Then each
# running user manager reads the new units (daemon-reload) and restarts the core's service where it runs (try-restart:
# where it doesn't run, nothing starts), as the rpm marks it for a restart: an old core would run the new build's
# Python. Ubuntu has no systemd-update-helper, the rpm's way, and not deb-systemd-invoke --user restart: in
# init-system-helpers 1.66 to 1.69 (Ubuntu 24.04 to 26.04) a unit it restarts in one user's manager stays on its list
# for the managers after it, so it would start the core of every user after one whose core runs, even of a user who
# never used the app. So the managers are listed here as deb-systemd-invoke lists them, and a /usr/sbin/policy-rc.d that
# answers 101 (no service may be restarted now, as while an image is built) is obeyed as it obeys it. Nothing for
# another root's install (DPKG_ROOT). Where no user manager runs, quit the app from the tray and start it again after
# the upgrade (docs/development.md).
# --- electron-builder's after-install.tpl ---

if type update-alternatives >/dev/null 2>&1; then
    # Remove previous link if it doesn't use update-alternatives
    if [ -L '/usr/bin/${executable}' -a -e '/usr/bin/${executable}' -a "`readlink '/usr/bin/${executable}'`" != '/etc/alternatives/${executable}' ]; then
        rm -f '/usr/bin/${executable}'
    fi
    update-alternatives --install '/usr/bin/${executable}' '${executable}' '/opt/${sanitizedProductName}/${executable}' 100 || ln -sf '/opt/${sanitizedProductName}/${executable}' '/usr/bin/${executable}'
else
    ln -sf '/opt/${sanitizedProductName}/${executable}' '/usr/bin/${executable}'
fi

# Check if user namespaces are supported by the kernel and working with a quick test:
if ! { [[ -L /proc/self/ns/user ]] && unshare --user true; }; then
    # Use SUID chrome-sandbox only on systems without user namespaces:
    chmod 4755 '/opt/${sanitizedProductName}/chrome-sandbox' || true
else
    chmod 0755 '/opt/${sanitizedProductName}/chrome-sandbox' || true
fi

if hash update-mime-database 2>/dev/null; then
    update-mime-database /usr/share/mime || true
fi

if hash update-desktop-database 2>/dev/null; then
    update-desktop-database /usr/share/applications || true
fi

# Install apparmor profile. (Ubuntu 24+)
# First check if the version of AppArmor running on the device supports our profile.
# This is in order to keep backwards compatibility with Ubuntu 22.04 which does not support abi/4.0.
# In that case, we just skip installing the profile since the app runs fine without it on 22.04.
#
# Those apparmor_parser flags are akin to performing a dry run of loading a profile.
# https://wiki.debian.org/AppArmor/HowToUse#Dumping_profiles
#
# Unfortunately, at the moment AppArmor doesn't have a good story for backwards compatibility.
# https://askubuntu.com/questions/1517272/writing-a-backwards-compatible-apparmor-profile
if apparmor_status --enabled > /dev/null 2>&1; then
  APPARMOR_PROFILE_SOURCE='/opt/${sanitizedProductName}/resources/apparmor-profile'
  APPARMOR_PROFILE_TARGET='/etc/apparmor.d/${executable}'
  if apparmor_parser --skip-kernel-load --debug "$APPARMOR_PROFILE_SOURCE" > /dev/null 2>&1; then
    cp -f "$APPARMOR_PROFILE_SOURCE" "$APPARMOR_PROFILE_TARGET"

    # Updating the current AppArmor profile is not possible and probably not meaningful in a chroot'ed environment.
    # Use cases are for example environments where images for clients are maintained.
    # There, AppArmor might correctly be installed, but live updating makes no sense.
    if ! { [ -x '/usr/bin/ischroot' ] && /usr/bin/ischroot; } && hash apparmor_parser 2>/dev/null; then
      # Extra flags taken from dh_apparmor:
      # > By using '-W -T' we ensure that any abstraction updates are also pulled in.
      # https://wiki.debian.org/AppArmor/Contribute/FirstTimeProfileImport
      apparmor_parser --replace --write-cache --skip-read-cache "$APPARMOR_PROFILE_TARGET"
    fi
  else
    echo "Skipping the installation of the AppArmor profile as this version of AppArmor does not seem to support the bundled profile"
  fi
fi
# --- end of electron-builder's after-install.tpl ---

if [ "$1" = configure ] && [ -n "$2" ] && [ -z "${DPKG_ROOT:-}" ] && [ -d /run/systemd/system ]; then
    # (each call waits 15 s at most for an answer, as Fedora's systemd-update-helper's: a user manager that hangs
    # doesn't hold dpkg for D-Bus's default timeout, one user after another)
    export SYSTEMD_BUS_TIMEOUT=15s
    policy=0
    if [ -x /usr/sbin/policy-rc.d ]; then /usr/sbin/policy-rc.d talpy-den-core.service restart >/dev/null 2>&1 || policy=$?; fi
    for unit in $(systemctl list-units --no-legend --plain 'user@*.service' 2>/dev/null); do
        [[ $unit =~ ^user@([0-9]+)\.service$ ]] || continue
        uid=${BASH_REMATCH[1]}
        systemctl --quiet --user --machine "$uid@" daemon-reload >/dev/null 2>&1 || true
        [ "$policy" = 101 ] || systemctl --quiet --user --machine "$uid@" try-restart talpy-den-core.service >/dev/null 2>&1 || true
    done
fi
# (a profile that doesn't load says so above, as apparmor_parser's message, and leaves no half-configured package)
exit 0
