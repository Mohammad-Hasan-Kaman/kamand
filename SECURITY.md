# Security Policy

## Supported versions

Only the latest release of Kamand receives security fixes. If you are
running an older version, update first — the installer is published on
the [Releases](https://github.com/Mohammad-Hasan-Kaman/youtube-downloader/releases)
page, and the release notes carry its SHA-256 checksum for
verification.

## Reporting a vulnerability

Report security issues privately by email to
**mohammadhasankaman@gmail.com**. Do not open a public issue for a
vulnerability, and do not include exploit details in public discussions.

Please include:

- the Kamand version and Windows version,
- a description of the issue and its impact,
- steps to reproduce, if you have them.

Kamand is maintained by one person; reports are read and answered on
a best-effort basis. Coordinated disclosure is appreciated: please give
the maintainer a reasonable chance to ship a fix before publishing
details.

## Security model — what to know

Kamand is a local desktop app. It runs no server, has no user
accounts, and collects no telemetry. Points that matter for a security
review:

- **Renderer isolation.** The interface runs with context isolation and
  no Node integration; all privileged operations go through the explicit
  preload bridge, and security-relevant checks (site blocking, library
  deletion) are enforced again in the main process.
- **Account access is opt-in and narrow.** There is no account
  setting and no browser-cookie or cookies.txt import. Signing in
  happens only inside the app, on the platform's own login page, in
  that platform's private session; the app never sees, asks for, or
  logs the password, and the captured session stays in the app's
  data folder on this machine. The single exception is page scan: a
  completed scan sign-in can be remembered so the next one is
  automatic, and then the password is kept solely as an
  OS-encrypted value — never in plaintext, never logged, and not
  remembered at all when OS encryption is unavailable. Session
  material is a credential — never share the app's data folder.
- **Tunnel credentials.** The WARP identity that Aether creates lives in
  the app's data folder and is never logged or transmitted anywhere
  except to Cloudflare's registration endpoints by the Aether core
  itself. The Aether binary ships unmodified (AGPL-3.0; see
  THIRD_PARTY_NOTICES.md).
- **Unsigned builds.** Release installers are not code-signed yet, so
  Windows SmartScreen warns about an unknown publisher. Verify the
  SHA-256 checksum published with each release, and only download
  Kamand from this repository's Releases page.
- **Site blocking is always on.** The built-in adult-site blocklist
  (128 domains, subdomains included) has no setting: it cannot be
  switched off or edited from inside the app, and it is enforced in
  the main process so no screen can bypass it.

## Out of scope

- Vulnerabilities in upstream components (Aether, yt-dlp, ffmpeg,
  Electron/Chromium) belong to those projects; report them upstream.
  If Kamand's *packaging or use* of a component creates the issue,
  that is in scope here.
- Issues that require an attacker to already control the user's machine
  or the user's own cookies file.
- Platform restrictions themselves (for example a site refusing
  anonymous extraction) are limitations, not vulnerabilities.
