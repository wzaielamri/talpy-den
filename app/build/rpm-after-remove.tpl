#!/bin/bash
# The rpm's after-remove script (electron-builder.yml: rpm.afterRemove): electron-builder's own, as 26.18.0 has it
# (node_modules/app-builder-lib/templates/linux/after-remove.tpl, below the guard), run only when the package is
# erased. rpm gives it the number of talpy-den packages left: 0 on an erase; 1 on an upgrade or a reinstall, where it
# runs after the new package's after-install has registered /usr/bin/talpy-den again, which electron-builder's would
# then remove. test/rpm.test.ts checks the built rpm's postuninstall starts with this guard.
if [ "$1" != 0 ]; then
    exit 0
fi

# Delete the link to the binary
# update-alternatives --remove <name> <path>: 'path' must be the registered alternative binary,
# not the generic symlink — see https://man7.org/linux/man-pages/man1/update-alternatives.1.html
if type update-alternatives >/dev/null 2>&1; then
    update-alternatives --remove '${executable}' '/opt/${sanitizedProductName}/${executable}'
else
    rm -f '/usr/bin/${executable}'
fi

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
