# Security

## Reporting a vulnerability

Please report a security problem privately: on the repository's **Security** tab, choose **Report a vulnerability**.
Don't open a public issue for it. Once a fix is released, the advisory is published with credit to you, unless you'd
rather not be named.

## Release signing key

Releases are signed with the Talpy Den Packages key:

| | |
|---|---|
| User ID | `Talpy Den Packages 2026-A` |
| Fingerprint | `245D 9247 9A0F D743 393A 78D4 8AEE AA67 1A9C 91A1` |
| Algorithm | RSA 4096, signing only |
| Created | 2026-12-10 |
| Expires | 2031-12-31 |
| File | [`packaging/keys/talpy-den-2026-A.asc`](packaging/keys/talpy-den-2026-A.asc) |

It signs each release's `SHA256SUMS` (as `SHA256SUMS.asc`) and its rpm, for every release after 1.30.0. Each file of
those releases also has a GitHub attestation: a signed record that the repository's release workflow built it from the
release's tag. How to check a download: [Checking a download](docs/install.md#checking-a-download).

The same fingerprint is in the [README](README.md), in [Installing](docs/install.md#checking-a-download) and on each
release page. Trust the key only if its fingerprint matches.

### How the key is kept

- The secret key exists in one place only: a secret of the repository's `packages` environment on GitHub. The release
  workflow's sign job can read it, and only after the maintainer approves that run; no other job, branch or pull
  request can.
- It was made in memory (`/dev/shm`), never written to a disk, and has no passphrase: a passphrase would have to be a
  second secret beside it, protected by the same approval.
- The sign job runs in a Fedora container pinned by its digest, runs no code from the repository, and imports the key
  into a temporary folder in memory that is removed, with its agent stopped, when the signing ends. Before signing, it
  checks that the files are the ones the build made, and that the secret is exactly the key with the fingerprint above.
- The signed files are checked as a user checks them, on Ubuntu and on Fedora 44 and 45, and the release is published
  as a draft first: only when its files, as GitHub keeps them, match the signed ones is it published.
- Release tags (`v*`) can be created only by the maintainer, and a published release's files can't be changed
  afterwards (GitHub's immutable releases).
- The key's revocation certificate is kept offline, apart from the key.

### If the key leaks or is lost

The maintainer:

1. Deletes the secret: `gh secret delete PACKAGES_SIGNING_KEY --env packages --repo wzaielamri/talpy-den`.
2. If it may have leaked, revokes it. The revocation certificate's armour line starts with a `:` that guards it
   against an accidental import; without it, it's imported into a temporary keyring with the public key, and the
   revoked public key replaces `packaging/keys/talpy-den-2026-A.asc`:
   ```sh
   export GNUPGHOME="$(mktemp -d -p /dev/shm)"
   gpg --import packaging/keys/talpy-den-2026-A.asc
   sed 's/^:-----BEGIN/-----BEGIN/' talpy-den-2026-A.rev | gpg --import
   gpg --armor --export-options export-minimal --export 245D92479A0FD743393A78D48AEEAA671A9C91A1 \
       > packaging/keys/talpy-den-2026-A.asc
   rm -rf "$GNUPGHOME"; unset GNUPGHOME
   ```
   gpg, gpgv and rpm then refuse its signatures once a user has the revoked key.
3. Publishes a security advisory that says which releases may be affected.
4. Makes a new key the same way, with the next name (`Talpy Den Packages 2026-B`), and signs the next release with it.
   Its fingerprint replaces the old one here, in the README, in [Installing](docs/install.md#checking-a-download) and
   in the release workflow (`SIGNING_KEY_FPR`).

A key that's only lost is not revoked: releases it signed stay valid, and the next release is signed with the new key.
