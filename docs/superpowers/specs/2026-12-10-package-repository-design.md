# Talpy Den's package repositories (design)

Date: 2026-12-10. Size: a project. Status: designed, nothing built. Replaces the sketch in the memory note
"signed-repo plan" (2026-12-06) where the two differ.

## Goal

People who install the rpm or the deb get every later version through their system's updates (`dnf upgrade`,
`apt upgrade`, GNOME Software, Discover, Ubuntu's Software Updater), signed by Talpy Den's own key, with no step
to redo by hand: not after a key change, not after an Ubuntu release upgrade, not when GitHub or a CDN hiccups.

The bar (the owner, 2026-12-10): "the highest standards; no issues with users later". In practice:

- **Nothing to redo by hand, ever.** The package carries the keys and the repository entry, and brings them up to
  date itself. A key change needs no action from users, because the next key is already in their keyrings.
- **No silent stop.** If updates can't come, the user is told, in the app, with the one command that fixes it.
- **No warning on any target.** `apt update` and `dnf makecache` print nothing but their usual lines, today and under
  every cut-off apt and rpm have announced.
- **Nothing a stranger can push.** Signing happens only after the owner's approval of a tagged release, on a runner
  that ran no third-party code, with a key that exists nowhere else but an offline standby.
- **Verifiable.** Fingerprints published in four places; provenance attestations for every file; the published
  files checked from the public URLs after each release.

Targets: Ubuntu 24.04 LTS and 26.04 LTS (amd64), Fedora 44 and 45 (x86_64). Fedora 43 reached its end of life on
2026-12-02 and is dropped.

## What users get

- **Ubuntu:** `sudo apt install ./talpy-den_<v>_amd64.deb` (as today). In a terminal it asks once, "Add the Talpy
  Den repository so updates come with your system updates? [Yes]"; installs that ask nothing (GNOME Software,
  App Center, `DEBIAN_FRONTEND=noninteractive`) take Yes. From then on, Software Updater and `apt upgrade` update it.
  `apt purge talpy-den` removes the repository and its key.
- **Fedora:** `sudo dnf install ./talpy-den-<v>.x86_64.rpm` (as today). Fedora packages can't ask questions, so
  the repository comes with the package, like Chrome's; GNOME Software lists it under its repositories, where it
  can be switched off, as can `sudo dnf config-manager setopt talpy-den.enabled=0`. Removing the package removes it.
- **Or the repository first**, without downloading a file: two copy-paste commands in `docs/install.md`, which add
  the same files the package would, then `apt install talpy-den` / `dnf install talpy-den`.
- **The app's own update check** (the first start's "Check for new versions") is no longer offered where the
  package came from the repository, and turns itself off when the repository is there and enabled, as the app's
  design says ("Once the rpm and deb come from the repositories, they update through the system's updates and
  check nothing by themselves").

## Decisions for the owner

Each has a recommendation; the rest of this document assumes it.

1. **Hosting: an own domain + Cloudflare R2 (recommended), or GitHub only.**
   - *Own domain + R2* (~€10–15 a year for the domain; R2's free tier: 10 GB stored, no egress fee): a standard
     apt repository (pool/dists, by-hash, several versions so a downgrade works, AppStream data later) and the dnf
     repository, both at one address we control (`https://packages.<domain>/apt`, `…/rpm`). The address never has
     to change, whoever hosts it later. R2 asks for a payment card on the Cloudflare account even on the free tier.
   - *GitHub only* (free): dnf works well (repodata on GitHub Pages, each rpm fetched from its release, checked on
     Fedora 45). apt does not: a deb (103 MB) is over the 100 MB a Pages file may be, and apt can't fetch package
     files from another address, so apt would be a "flat" repository read from `releases/latest/download`, which
     GitHub caches for about a minute at its edge: right after each release some users get "Hash Sum mismatch"
     for a minute or two, only the newest version is there, and there's no by-hash. That's below the bar.
   - Either way the domain's registrar account gets 2FA and a registrar lock, and DNSSEC is on.
2. **A standby key (recommended: yes).** Two keys from day one: **A** signs (its secret only in GitHub), **B** waits
   (its secret offline only: on paper with `paperkey`, or an encrypted USB stick in a drawer; never on the
   laptop's disk). Every package carries both public keys. If A is lost or leaks, the next release is signed with
   B and users do nothing. The earlier plan ("no backup; if lost, users re-run setup") is the one that broke
   GitHub CLI's users twice (2024, 2026): in practice nobody re-runs setup and updates stop silently (Fedora skips
   a failing repository and says nothing).
3. **Key expiry (recommended: 5 years, never extended).** A key that expires stops a leaked or forgotten key one
   day by itself. Each key gets about 5 years; a new standby is made and shipped at least 12 months before the active
   key ends, and the old standby becomes the active one. CI refuses a release when a shipped key has under 13 months
   left. (No expiry, as Microsoft, Signal and Docker do, is acceptable too; it only loses that dead-man switch.)
4. **After an Ubuntu release upgrade (recommended: the app tells the user).** `do-release-upgrade` (24.04 → 26.04)
   turns third-party sources off (`Enabled: no`), and nothing turns them on again, so updates stop. Chrome fixes
   that with a root job; that conflicts with "the app never gets root". Recommended: the app notices the entry is
   off on a newer Ubuntu and shows a notice with the one command (`sudo sed -i 's/^Enabled: no/Enabled: yes/'
   /etc/apt/sources.list.d/talpy-den.sources`), and Settings has the same as a button that opens a terminal with
   it. The alternative is a root systemd timer shipped in the deb.
5. **The deb's default answer (recommended: Yes),** as VS Code's. A No is kept on upgrades.
6. **Fedora's metadata signature check (`repo_gpgcheck`): off at first, on after a hand check.** The rpms are always
   signed and checked (`gpgcheck=1`), and the repository's metadata is signed from day one, but dnf's check of that
   signature has traps: non-interactive runs silently drop the repository unless dnf5's `auto_import_local_keys` is
   set, and GNOME Software's path for it isn't verified. It's switched on in a later release, once GNOME Software
   and Discover are checked with it on Fedora 44 and 45.

## The design

### Keys

- **RSA-4096, OpenPGP v4, SHA-512 signatures**, made with GnuPG 2.4.
  - The algorithm: every target verifies it without a warning, and it's above every cut-off apt and rpm have
    announced. apt's NEWS cuts NIST P-256 on 2027-03-15 and says further 256-bit curves may follow, so no Ed25519.
    Never a v5 or v6 key, which Ubuntu's `gpgv` can't read: if `sq` is ever used, `--profile rfc4880`.
  - The structure: one primary key per generation, sign-only, no subkeys. A key change adds a new primary key
    instead of a subkey, because rpm has been seen to skip new subkeys of a key it already knows.
  - Post-quantum: when every target verifies RFC 9980 (ML-DSA) signatures, add such a key beside RSA and sign with
    both. No Ubuntu LTS does today.
- **Two keys, A and B**, made by the owner in RAM (`/dev/shm`), never on disk:
  ```sh
  export GNUPGHOME="$(mktemp -d -p /dev/shm)"; chmod 700 "$GNUPGHOME"
  gpg --batch --pinentry-mode loopback --passphrase '' --cert-digest-algo SHA512 \
      --quick-gen-key 'Talpy Den Packages 2026-A' rsa4096 sign 2031-12-31
  FPR=$(gpg --with-colons --list-secret-keys | awk -F: '/^fpr:/{print $10; exit}')
  gpg --armor --export-options export-minimal --export "$FPR" > talpy-den-2026-A.asc  # public: goes in the repo
  gpg --armor --export-secret-keys "$FPR" | base64 -w0   # pasted into the GitHub secret, then the terminal cleared
  # its revocation certificate, $GNUPGHOME/openpgp-revocs.d/$FPR.rev: printed, or onto the offline stick
  # the same for 2026-B, whose secret goes only onto paper (paperkey) or the offline stick; then:
  rm -rf "$GNUPGHOME"
  ```
  The key's user id names no person and no email address (the repo's public-identities rule).
- **Where they live:** A's secret only in the GitHub secret `PACKAGES_SIGNING_KEY` of the environment `packages`;
  B's only offline; both revocation certificates offline; both public keys in the repository
  (`packaging/keys/`), in every package, and their fingerprints in the README, `docs/install.md`, `SECURITY.md` and
  each release's notes.
- **Key change (planned):** at least 12 months before A ends, the owner makes C (a new standby) and ships it in every
  package; then releases are signed with B, and A leaves the keyrings one release later.
- **Key leak or loss (unplanned):** the next release is signed with B and drops A from the keyrings; the owner then
  makes a new standby. A runbook in `SECURITY.md` has the exact steps.

### The apt repository

- **Layout:** a standard archive, not a flat one: `dists/stable/{InRelease,Release,Release.gpg}`,
  `dists/stable/main/binary-amd64/{Packages,Packages.xz,by-hash/SHA256/…}`, `pool/main/t/talpy-den/*.deb`.
- **Release fields**, chosen once, never changed (a change makes apt stop until the user confirms it):
  `Origin: Talpy Den`, `Label: Talpy Den`, `Suite: stable`, `Codename: stable`, `Architectures: amd64`,
  `Components: main`, `Acquire-By-Hash: yes`. SHA256 and SHA512 only (`apt-ftparchive` with MD5 and SHA1 off).
  Both `InRelease` and `Release.gpg`. No `Valid-Until` (an expired one is a hard error for every user the day a
  scheduled re-sign stops, and GitHub disables schedules in a repository without activity for 60 days); `Date`
  only ever moves forward, which CI checks against the live file.
- **Versions kept:** the last 10, so a downgrade works; the index is built from them in each run, with two older
  generations kept under `by-hash`.
- **Publish order:** packages and `by-hash` first, `InRelease`/`Release`/`Release.gpg` last; metadata with a short
  cache time (≤ 5 minutes), packages as immutable.
- **The entry the deb writes**, `/etc/apt/sources.list.d/talpy-den.sources`, with both keys inline (as apt-secure(8)
  recommends: one file, nothing left behind after a removal, brought up to date on every upgrade):
  ```
  ## Talpy Den's repository, managed by the talpy-den package. To stop updates from it, set "Enabled: no"
  ## (upgrades keep that). apt purge talpy-den removes this file.
  Types: deb
  URIs: https://packages.<domain>/apt
  Suites: stable
  Components: main
  Architectures: amd64
  Enabled: yes
  Signed-By:
   -----BEGIN PGP PUBLIC KEY BLOCK-----
   .
   <keys A and B>
   -----END PGP PUBLIC KEY BLOCK-----
  ```
  (If an inline block with two keys turns out not to work on 24.04's apt 2.8 in the tests, the keys go in a binary
  keyring `/usr/share/keyrings/talpy-den-archive-keyring.pgp`, mode 0644: at 0600 apt says only NO_PUBKEY.)
- **A pin** (`/etc/apt/preferences.d/talpy-den.pref`) so this repository can only ever supply the `talpy-den`
  package (priority 1 for everything else from it): a compromised repository can't replace system packages.

### The dnf repository

- **The repository file**, owned by the rpm at `/usr/share/dnf5/repos.d/talpy-den.repo` (Fedora 45's place for
  repository files that packages bring; dnf5 on 44 reads it too):
  ```
  [talpy-den]
  name=Talpy Den
  baseurl=https://packages.<domain>/rpm/$basearch/
  enabled=1
  type=rpm-md
  gpgcheck=1
  repo_gpgcheck=0
  gpgkey=file:///usr/share/pki/rpm-gpg/RPM-GPG-KEY-talpy-den
  auto_import_local_keys=1
  ```
  `repo_gpgcheck=1` in a later release (decision 6). No `$releasever` in the address, or `dnf system-upgrade` breaks.
- **The key file** `/usr/share/pki/rpm-gpg/RPM-GPG-KEY-talpy-den` (A and B), owned by the rpm. Never
  `rpm --import` in a script: the rpm database is locked while the package installs.
- **Signed rpms** (`rpmsign`, SHA-512, in a pinned `fedora:45` container; package format 4 as today). This matters
  now: Fedora 45 enforces signatures (`%_pkgverify_level all`), so `rpm -i` of today's unsigned rpm fails there.
- **The index:** `createrepo_c` over the last 10 rpms, `--retain-old-md 4` (a client with yesterday's
  `repomd.xml` still finds its files), `repomd.xml.asc` signed.
- **Turning it off:** GNOME Software's switch or `dnf config-manager setopt talpy-den.enabled=0`; both survive
  upgrades. (GNOME Software's "Remove repository" uninstalls the package that brought it: said in `install.md`.)

### In the packages

- **deb:** a debconf question `talpy-den/add-repo` (boolean, default true, priority high), asked only on the first
  install and only on a terminal; `Depends: debconf | debconf-2.0`. The postinst, on configure:
  - writes nothing if another file in `/etc/apt/sources.list.d` already names our address (a second entry with
    another `Signed-By` makes every `apt update` fail);
  - else writes the file above atomically, only if it's absent or still has our header, keeping its `Enabled:`;
  - a No (or `dpkg-reconfigure` answered No) removes our file.
  The postrm does nothing on remove or upgrade, and on purge removes the file, the pin and the debconf answer.
  Every name is Talpy Den's own (VS Code's forks deleted VS Code's file by copying its postrm).
- **rpm:** owns the repository file and the key file; nothing to ask, nothing in scripts.
- **Both:** an AppStream file, `/usr/share/metainfo/org.wzaielamri.talpyden.app.metainfo.xml` (name, summary,
  description, the desktop file as launchable, releases, screenshots, links, content rating), checked in CI with
  `appstreamcli validate --pedantic --no-net`, so GNOME Software and Discover show Talpy Den properly. AppStream data
  in the repositories themselves (so they show it without the package installed) comes later, as an extra.

### In the app

- Where the repository is there and enabled, the update check is off and not offered.
- Where the deb's entry is there but `Enabled: no` on a newer Ubuntu than the package was installed on (a release
  upgrade turned it off), a notice: "Updates for Talpy Den are turned off since the upgrade to Ubuntu 26.04", with
  the command and a button that opens a terminal with it (decision 4).
- Nothing in the app needs root or writes system files.

### The release pipeline (`.github/workflows/release.yml`)

- **build** (as today: no secrets, `contents: read`): the vsix, rpm, deb; their digests handed on as job outputs.
- **sign** (new; environment `packages`: deployment only from `v*` tags, the owner as required reviewer, admin
  bypass off; its secret isn't readable until approved): checks the digests, signs the rpm (pinned `fedora:45`
  container), builds and signs both indexes (`apt-ftparchive`/`gpg` on the runner, `createrepo_c` in the container),
  signs `SHA256SUMS` (`SHA256SUMS.asc`), and attests every final file (`actions/attest`, after signing: rpmsign
  changes the rpm's bytes). Only distro tools and SHA-pinned `actions/*` run here: no npm, no code from the
  repository but one reviewed script. `GNUPGHOME` on tmpfs, gpg-agent ended at its end.
- **publish:** a draft release with every file, then the repositories' new files (packages first, metadata last),
  then the release published.
- **verify** (fresh runners, no secrets): from the public addresses only: checksums against the build's digests,
  `gh attestation verify`, then a clean install and an upgrade from the previous version on Ubuntu 24.04, 26.04,
  Fedora 44 and 45. A failure opens an issue.
- **Repository settings:** immutable releases on (a published release's files can't be swapped), a tag ruleset so
  only the owner creates `v*` tags, full-SHA pinning required for actions (already the practice).
- **A monthly check:** a key with under 15 months left opens an issue; the live `InRelease` and `repomd.xml.asc`
  still verify.

## Steps, in order

Each step is a working state; the owner's steps are marked **(owner)**.

1. **(owner) Decisions 1–6** above.
2. **(owner) The domain and Cloudflare** (only with decision 1's recommendation): register the domain (2FA, lock,
   DNSSEC), create the R2 bucket `talpy-den-packages` with a public custom domain `packages.<domain>`, and an R2
   API token scoped to that bucket only. The token goes in the `packages` environment's secrets.
3. **(owner) The key ceremony** (about 15 minutes, commands above): keys A and B, A's secret into
   `PACKAGES_SIGNING_KEY`, B's and both revocation certificates offline, both public keys handed to me.
4. **(owner) GitHub settings:** the `packages` environment (required reviewer: you; admin bypass off; deployment
   tags `v*`), immutable releases, the tag ruleset. I give the exact clicks.
5. **Signed releases** (me): the sign job, `SHA256SUMS.asc`, attestations; the rpm signed. The release page and
   `install.md` gain the fingerprints and how to check a download. Released on its own, before any repository.
   **Built 2026-12-10** (key A only; B waits for the repositories): as above, with two changes. The signed files
   are checked before anything is published (jobs `verify` and `verify-rpm`, on the signed artifact), and the publish
   job checks the draft's files as GitHub keeps them, then the public ones. Found while testing: Fedora 45's rpm
   6.1 refuses an unsigned rpm in `rpm -K` and `rpm -i` (dnf still installs it, skipping the check); Ubuntu 24.04's
   rpm 4.18 can't sign out of the box (it can't find gpg), so signing stays in the Fedora container; `gpgv` reads
   only a dearmored keyring.
6. **The packages** (me): the AppStream file; the deb's question, postinst and postrm; the rpm's repository and key
   files; the pin. Tested in containers against a local test repository with a throwaway key (step 8's matrix).
   **The AppStream file was built 2026-12-10**, ahead of the rest: `app/build/metainfo.xml`, filled in by every
   build (the latest releases from `CHANGELOG.md`), in both packages, checked in CI's deb job with `appstreamcli`.
7. **The repositories** (me): the publish and verify jobs, the index builder, the monthly check, then a first
   publish of the current version to the real address, checked from outside.
8. **The tests** (me; in CI on every change of the packaging):
   - for each of Ubuntu 24.04, 26.04, Fedora 44, 45: install the previous version, then upgrade through the
     repository; `apt-get update` / `dnf makecache` must print no warning (CI fails on any `W:`/`E:`/`N:` line;
     26.04 also with `--audit`); purge or erase leaves nothing;
   - the deb asked Yes, No, and not asked (noninteractive); an existing entry of our address written by hand;
   - key drills: a repository signed with B only, keyrings A+B → works; keyrings A only → must fail (proves the
     test can fail); time moved past A's end with `faketime` → the expected error; a `Date` that goes backwards
     → the newer index kept;
   - the rpm: `rpm -K` passes; `dnf5 makecache --refresh --repo talpy-den </dev/null` with no prompt; once in a
     non-English locale.
9. **The app's part** (me): the update check off where the repository is on; the release-upgrade notice.
10. **(owner) A hand check in VMs:** GNOME Software (Fedora 44 and 45, Ubuntu 26.04), Discover (Fedora KDE), Ubuntu's
    Software Updater: the update shows and installs; the repository switch works.
11. **Docs** (me): `install.md` rewritten (the repository first, then the files), `SECURITY.md` (fingerprints, the
    key policy, the leak runbook, how to report a problem), the README's install lines.
12. **`repo_gpgcheck=1`** in the release after step 10 passes with it on.

## Not in this design

- Other architectures (arm64): only once someone asks; the layout takes them without a change.
- Debian, openSUSE, Arch: the deb may work on Debian 13 (its apt checks with Sequoia's stricter policy, which RSA-4096
  and SHA-512 meet), but it isn't a target.
- Flathub, COPR, a PPA: weighed in the research (Flathub needs a source build and a sandbox exception; COPR and PPAs
  hold the key themselves and can't build Electron from a prebuilt binary).

## Open questions (checked during steps 6–10)

1. Two keys inline in one `Signed-By` block on Ubuntu 24.04's apt 2.8 (else the binary keyring).
2. GNOME Software's dnf5 path with `repo_gpgcheck=1` and `auto_import_local_keys`.
3. Whether GNOME Software or Discover installs a downloaded rpm on Fedora 45 (signature enforcement).
4. Passing debconf templates through electron-builder's fpm options.

## Sources

The research of 2026-12-10, with each claim's source; the notes are kept with that job, the main ones here:
apt-secure(8); the Debian wiki's DebianRepository/Format and UseThirdParty; apt's NEWS and changelog (salsa.debian.org
apt-team/apt); Fedora's change "Enforcing signature checking by default" and RelocateRpmRepoConfigsToUsr; dnf5 issue
2923 and RHBZ 2463519 (`repo_gpgcheck` traps); GitHub's docs on environments, immutable releases, Pages limits and
releases; GitHub CLI issues 9569, 13118 and 14368 (key expiry and rotation broke users); VS Code issues 189274,
308593, 255581 and 349612 (duplicate entries, postrm, rotation, rpm); Microsoft's linux-package-repositories issue 47
(SHA-1 key bindings). Checked by hand in containers (Ubuntu 24.04 and 26.04, Fedora 43 and 45) with a throwaway key:
the signing commands, apt's verifier on each Ubuntu (`gpgv`, not Sequoia's `sqv`), keyring modes, Fedora 45's
signature enforcement, dnf5's repository folder and `auto_import_local_keys`.
