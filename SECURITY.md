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

### If the key changes

If the key is ever replaced or revoked, a security advisory on this repository says why and which releases are
affected, and the new key's file and fingerprint are published here, in the README, in
[Installing](docs/install.md#checking-a-download) and on the next release's page. Import the new key from
`packaging/keys`, check its fingerprint against those places, and don't trust a download whose only signature is from a
revoked key.
