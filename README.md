![Kamand — Cast Your Lasso. Claim Your Media.](assets/kamand-banner.jpg)

### 🌐 Telegram: [@mohaka_programmer](https://t.me/mohaka_programmer)
[![Telegram](https://img.shields.io/badge/Telegram-%40mohaka__programmer-2CA5E0?logo=telegram&logoColor=white)](https://t.me/mohaka_programmer)

# Kamand — Universal Media Downloader

**Cast Your Lasso. Claim Your Media.**

> کمندت را بینداز، رسانه‌ات را بگیر — Cast Your Lasso. Claim Your Media.

**Video tutorial (Persian):** [Watch on YouTube](https://youtu.be/ewXRPnT6Hh8) · **Persian tutorial on Telegram:** [channel post](https://t.me/mohaka_programmer/384)

Kamand is a desktop downloader for Windows. 21 popular platforms — YouTube,
Pinterest, TikTok, X, Instagram and more — have their own section inside the
app, and the download engine reaches more than 1,700 sites (1,756
extractors in the bundled yt-dlp, counted 2026-12-16). That is a
different number from the app's own catalogue of known sites — 1,169
entries across 869 domains — the catalogue the app uses to recognise
known hosts by link (there is no site directory to scroll through).
Paste a link and the platform is detected automatically; any other site
supported by [yt-dlp](https://github.com/yt-dlp/yt-dlp) works through a
generic fallback.

Kamand is a media downloader, **not a VPN**: it does not change your
system connection or route other apps' traffic. For its own downloads it
bypasses sanctions and filtering by itself: on restricted networks
(Iranian IPs) it routes its own traffic through the
[Aether](https://github.com/CluvexStudio/Aether) WARP core automatically, so
no separate VPN or filter-breaker is needed for downloads. Direct connections
stay direct, and the choice is made per site, not just per country.

```text
Platforms   21 popular platforms in-app · more than 1,700 sites in total
Interface   5 main pages (Home, Queue, Library, Settings, About) · 7 languages · dark / light / system themes
Releases    Windows installer only (Kamand-Setup-<version>.exe)
License     GPL-3.0 (third-party components keep their own licenses)
```

## Features

- **One queue for every platform** — pause and resume (resumes from the
  partial `.part` file), cancel and retry, always at full speed.
  Simultaneous downloads default to **Automatic** in Settings — the app
  picks how many run at once from the connection speed it measures —
  or a fixed number from 1 to 6. A download that fails for a
  network-class reason re-queues itself with a growing pause and keeps
  retrying until it finishes or you cancel it (the attempt shows on
  its row; cancelled downloads never retry, and hard failures — a
  removed video, a login wall — end at once instead of looping). The queue and the history survive restarts,
  and adding the same link and quality twice is refused instead of
  duplicated. Pasting several links at once enqueues all of them — the
  first opens, the rest queue, and a link that fails becomes a failed
  queue row instead of vanishing.
- **Real quality lists** — the qualities shown for a video are the formats
  the site actually offers for that video, every one with a size: the
  real filesize, the extractor's approximation, or a bitrate-based
  estimate marked with `~`. The detail page can also copy the selected
  format's direct stream link (signed, and it expires).
- **Google Play links** — a Play Store app link opens an app card with
  a Download APK action. The files are the very ones Google serves for
  that app — the base APK, its split APKs and any OBB / asset-pack
  files, each with the size and SHA-256 Play declares; split APKs are
  bundled into one `.apks` file. No mirror is involved. Paid apps the
  anonymous session has not acquired cannot be downloaded.
- **GitHub release links** — a link to a GitHub release lists its
  assets (names and sizes) from the public API, each downloadable as
  a file. Private repositories read as "not found" to anonymous
  calls, and the app says that.
- **Subtitles and thumbnails, next to the video** — subtitles in the
  languages the video itself provides, saved next to the video as a
  separate `.srt`; the thumbnail likewise as an image file, or both
  skipped. The picker shows real language names (in your UI language),
  manual tracks and auto-generated captions in separate groups.
  Subtitles are fetched as their own step after the video lands, so a
  rate-limited captions endpoint (the classic HTTP 429) can no longer
  fail a finished download. Subtitles are chosen per download in the
  preview — there is no subtitle default in Settings. The thumbnail
  has a global default in Settings (off unless you turn it on), and
  the per-download choice always wins over it. Every video downloads into its
  own folder, so the video and its companion files stay together.
- **Playlists, channels, profiles and boards** — inside each platform's
  own page: load a whole listing, review the entries, pick the quality
  for that listing when you queue it, and queue all of them or just a
  selection. Quality is chosen per download, never per platform.
- **In-app YouTube search** — search without leaving the app (20 results,
  videos and playlists), inside the YouTube platform page. The other
  platforms offer no public search for the download core to read, so
  their pages carry a link box and a listing loader instead of
  pretending otherwise.
- **A detail page for every result** — clicking a search result opens that
  content's own page: preview, the real qualities the site offers (the
  "best" option names its actual resolution) and the download options.
- **Faster transfers** — on a direct connection, downloads run through
  the bundled aria2c with 16 connections per file (as yt-dlp's external
  downloader, with an automatic fallback to the native downloader);
  tunnel transfers stay native and use 16 concurrent stream fragments.
- **Spotify and Apple Music links** — neither service allows a direct
  download, so the app reads the track from public metadata, finds the
  same track on YouTube, and downloads that (the preview says so).
- **Aparat** — yt-dlp's Aparat extractor is broken upstream, so Aparat
  links are resolved through Aparat's own API, with its real quality
  ladder.
- **Direct file links** — a link that names a file (.zip, .pdf, .apk,
  .torrent, installers, fonts, documents) downloads the file itself
  into the downloads folder and the library, no quality picker.
- **Popular services on Home, every supported site by link** — the
  home page shows one grid of 21 popular services: the six platforms
  with dedicated pages (YouTube, Instagram, TikTok, Pinterest, X,
  Google Play) plus GitHub, Spotify, Apple Music, LinkedIn, Facebook,
  Twitch, SoundCloud, Aparat, Telegram, Reddit, Vimeo, Dailymotion,
  Bilibili, TED and Archive.org. Each tile opens
  that service's own page (its link box and listing loader; in-app
  search exists on the YouTube page only, and a sign-in row appears
  on the seven platforms that offer an in-app login — Instagram,
  YouTube, TikTok, X, Pinterest, Reddit and Vimeo). There is no giant site
  directory to scroll through — but support is just as wide as
  before: paste a link from any site the engine knows and it opens
  that site's own page for the download. A link from a site the app
  does not support yet gets a plain answer saying so, with a button
  to message the developer about adding it.
- **Page scan** — give the app the address of any web page and it
  lists the downloadable files on it: videos, audio, streams and
  documents linked or embedded in the page. Download one, a
  selection, or all of them at once into a folder named after the
  page — a page with a hundred videos queues all hundred. The scan
  waits through the "transferring to the website" pages some sites
  serve first, runs against one bounded time budget with a working
  cancel, and when a page needs a sign-in before its files show, it
  offers an in-app login on the site itself — or on the sister site
  where the sign-in actually lives, a route the app remembers for
  later scans. A sign-in can also be remembered (the password is
  kept only as an OS-encrypted value), and then later scans sign
  in by themselves; only a site's human-verification challenge
  still asks for the user's own click. Scan downloads go
  through the app's own browser session first, so a file the
  signed-in page can see is the file that lands on disk.
- **Media library** — browse, open and delete the files in your downloads
  folder from inside the app, with each file's thumbnail, and convert a
  downloaded video to an animated GIF where it sits.
- **Connection state and component versions** — each platform and
  site page (and Home) shows quietly which connection that service's
  downloads use, and Settings shows the app, yt-dlp, ffmpeg and
  Aether versions plus a manual core updater for the bundled engines
  (yt-dlp, Aether, ffmpeg, aria2). There is no diagnostics page.

## Platforms

| Platform | What works |
|---|---|
| YouTube | In-app search, videos, playlists, channels, subtitles, all real qualities, audio extraction (M4A) |
| Pinterest | Video pins with real qualities, image pins, boards, profiles |
| Instagram | Posts, reels, stories and profile pictures via Instagram's own API: photo posts and full carousels (every slide), not just the first video; most content needs your own account session (see below) |
| TikTok | Public videos and profiles, quality selection, audio extraction, images |
| X | Video and image posts, profile media, quality selection, audio extraction |
| Aparat | Watch links resolved through Aparat's own API (yt-dlp's extractor is broken upstream): title, poster, real quality ladder |
| Spotify / Apple Music | Track links matched to the same track on YouTube via public metadata, then downloaded from there |
| Google Play | App card with a Download APK action; the base APK, split APKs and any OBB / asset-pack files come from Google's own delivery, splits bundled as one `.apks` |
| GitHub | Release links list their assets; each asset downloads as a file |
| LinkedIn | Video and image posts, including signed-in media |
| Facebook | Video posts and reels |
| Twitch | VODs and clips |
| SoundCloud | Tracks, with audio download |
| Telegram | Public post media (video and photos) |
| Reddit | Video posts, with the audio track merged back in; in-app sign-in where a post needs it |
| Vimeo | Videos with real qualities; in-app sign-in where a video needs it |
| Dailymotion | Videos with real qualities |
| Bilibili | Videos resolved through Bilibili's own API |
| TED | Talks with real qualities |
| Archive.org | Items and their media files |
| Other sites | Paste a link from any site the engine knows and it opens that site's own page; unsupported sites get a plain "not supported yet" answer with a contact-the-developer button |

## Smart routing (Aether)

Kamand orchestrates the official Aether core binary — unmodified, as a
separate process — following the same pattern as
[PattN](https://github.com/patterniha/PattN) (see Credits). You never
configure anything:

1. The app detects your public IP and country to decide whether the
   internal route is needed at all.
2. Routing defaults to automatic: the tunnel is started **only when
   your IP is Iranian**, and on an unrestricted network it never
   starts. Settings offers three connection modes — **Automatic**,
   **My own connection** (direct), and **The app's own connection**
   (the separate tunnel, used for the app's traffic only). One
   exception applies in every mode: Iranian sites (every `.ir` host,
   plus Aparat) connect direct first, with the app's separate
   connection only as the fallback when direct fails.
3. Protocol order is fixed: **MASQUE over HTTP/3 first**, then WireGuard
   over MASQUE (gool), then WireGuard, and MASQUE over HTTP/2 last as a
   fallback. An attempt only
   counts when real traffic verifiably flows through the local SOCKS5
   proxy.
4. **Per-site fallback:** the best route depends on the destination.
   YouTube from Iran needs the tunnel (a direct connection hits a bot
   check), while TikTok geo-blocks the tunnel exit (HTTP 451) and works
   direct. Extraction tries the preferred route first and falls back to
   the other; a download that fails with a geo-block error is retried
   once on the direct route.
5. **Per-platform routes are the app's own decision** inside the
   chosen mode: the dedicated platforms follow the automatic
   behaviour above, while Iranian sites — every `.ir` host, plus
   Aparat — go direct first in every connection mode, with the
   separate connection only as fallback. A site's page
   shows quietly which route that site is using.
6. **Psiphon is the last resort, never the default.** When a
   platform refuses the normal tunnel exit (for example TikTok's
   HTTP 451 or Reddit's 403), the app retries that platform through
   a second Aether process chained into Psiphon. It is a fallback
   for that platform only, never the route for all traffic.
7. The **WARP identity is created automatically** by Aether on first run,
   kept in the app data folder, and reused while it works. A fresh
   identity is registered only when the stored one is refused. The last
   working protocol/endpoint recipe is cached for a quick reconnect, the
   tunnel is health-checked in the background, and a dropped tunnel is
   reconnected without blocking the UI. Credentials are never logged.

## Account access (optional)

Some sites — Instagram most often, YouTube under bot checks — refuse
anonymous extraction. Kamand's answer is an in-app sign-in on the
platform's own page, and it is the only account mechanism there is:
there is no account setting anywhere in the app.

Exactly seven platforms offer an in-app sign-in — Instagram,
YouTube, TikTok, X, Pinterest, Reddit and Vimeo. Each of their pages
carries one slim sign-in row: the sign-in state and a Log in button. The button opens the platform's real login page
in a window inside the app, in that platform's own private session.
You type your password on the platform's own page; the app never
sees, receives or stores it. When the sign-in lands, the window
closes itself, and the session it captured is what that platform's
downloads use from then on:

- Instagram's session feeds the app's Instagram api/v1 reads directly:
  posts, reels, stories and profile pictures, including full
  carousels. Highlights are not supported; the reference
  implementation this mirrors does not resolve them either.
- For YouTube, TikTok, X, Pinterest, Reddit and Vimeo, the session
  is converted into
  a cookies file in the app's own data folder and fed to yt-dlp —
  the same session material a browser holds after signing in.

Page scan offers the same sign-in for any login-gated page (see Page
scan above). Signing out from the same row clears that platform's
session. No other platform or site gets account access of its own
(the page-scan sign-in below is the only other case).

For the platform sign-ins above, the app **never asks for, stores,
or logs a password** — sign-in happens on the platform's own page,
inside its own session. The page-scan sign-in further down is the
single exception, and only in the way described there: a completed
scan sign-in can be remembered so the next one is automatic, and
the password is then kept solely as an OS-encrypted value on this
machine — never in plaintext, never logged, and not remembered at
all when OS encryption is unavailable. If extraction fails with a
login or bot-check error, the app says so and points at the
platform page's Log in button instead of failing silently.

## Site blocking

Kamand ships with a built-in blocklist of adult sites (129 domains,
subdomains included) that is **always on**; downloads, previews and
playlist loads from those hosts are refused. There is no setting for it:
the filter cannot be switched off or edited from inside the app.
Enforcement happens in the main process, so no screen in the app can
bypass it.

## Languages and themes

- **7 languages, switchable live with no restart** from the language
  selector in the top bar (it is not a Settings row): فارسی (fa), English,
  Deutsch, العربية (ar), Español, Русский, 中文 (zh). Persian and Arabic
  render fully right-to-left; the layout direction flips with the language.
- **Themes:** dark, light, and follow-system. The light theme (warm paper)
  is designed independently, not inverted from the dark one (ink).

## System requirements

- **Operating system:** Windows 10 or Windows 11, 64-bit.
- **Processor:** dual-core, 2 GHz or faster.
- **Memory:** 4 GB RAM minimum; 8 GB recommended.
- **Disk space:** about 1 GB free for the installation (the installer
  itself is about 210 MB), plus space for the files you download.
- **Internet connection** for downloading.

Kamand is a media downloader, not a VPN, and no separate VPN is needed
for its downloads (see Smart routing above).

## Install

Download `Kamand-Setup-<version>.exe` from the
[Releases](https://github.com/Mohammad-Hasan-Kaman/kamand/releases)
page and run it. Releases are **installer-only** — there is no portable or
raw executable — and each release's notes publish the installer's
SHA-256 checksum.

- **Windows 10/11, x64.** The installer is per-user by default, offers a
  Start Menu shortcut and an optional desktop shortcut, and includes an
  uninstaller.
- **SmartScreen:** builds are currently **not code-signed**, so Windows
  SmartScreen shows an "unknown publisher" warning on first run. That is
  expected; verify the SHA-256 checksum against the release notes if you
  want to be sure of the file.
- **License:** the installer shows a license page before installing.
  The license files (`LICENSE`, `NOTICE`, `THIRD_PARTY_NOTICES.md`) are
  installed with the app, in the install folder's `resources` directory.
- Everything the app needs is bundled: the Aether core (with the
  Psiphon tunnel core it chains to), yt-dlp, ffmpeg and aria2 ship
  inside the installer. No separate downloads, no setup steps.

## Known limitations

- **Instagram without a session is limited.** Instagram's API refuses
  most anonymous reads (HTTP 401/429); the app then shows an
  account-needed message pointing at the Instagram page's sign-in
  row. Signing in there, with your own account, is the fix (account
  access above). Story highlights are not supported.
- **YouTube bot walls happen.** When YouTube demands a bot check, the
  app retries through other player clients (tv, ios, web_safari)
  automatically; signing in on the YouTube page (account access
  above) remains the stronger answer, and disables the rotation.
- **TikTok profile listing** can time out on slow or filtered networks.
- Subtitles come from the subtitle tracks the video itself carries; the
  app lists exactly those languages and no others.
- Speed through the tunnel is bounded by the WARP route; direct downloads
  are as fast as your connection and the source site allow.

## Build from source

Requirements: Node.js 20+ and npm, on Windows (the packaged app targets
Windows; the pure-logic unit tests run anywhere).

```bat
git clone https://github.com/Mohammad-Hasan-Kaman/kamand.git
cd kamand
build.bat
```

`build.bat` fetches the runtime binaries into `vendor\` (Aether with
Psiphon, yt-dlp, ffmpeg and aria2; see `scripts/fetch-binaries.js`).
The engines are pinned to fixed upstream release tags in
`scripts/vendor-pins.json` and every download is SHA-256-verified; a
`vendor/vendor-manifest.json` records the exact engine versions
shipped in the installer. It then installs dependencies and builds
the installer into the output folder set in `package.json`
(`build.directories.output`). The steps individually:

```bat
npm install
npm run fetch:binaries
npm run dist
```

Run in development (uses the binaries in `vendor\`):

```powershell
$env:KAMANTUBE_DEV = "1"
npm start
```

Run the unit tests (Node's built-in test runner, no extra dependencies):

```bat
npm test
```

## Project layout

```text
main.js            Electron main process: window, IPC, blocklist enforcement
preload.js         context-isolated bridge (no Node access in the renderer)
src/providers.js   provider registry: URL detection, capabilities, blocklist
src/routing.js     SmartRoutingManager (facade over the tunnel manager)
src/tunnel.js      Aether orchestration: detection, protocols, health checks
src/yt.js          yt-dlp service: search, info, playlists, downloads
src/i18n.js        all UI strings for the 7 languages + RTL rules
src/state.js       persistent settings (JSON in the user data folder)
renderer/          the interface (5 main pages, vanilla JS + CSS)
scripts/           binary fetching, release upload, CDP smoke/e2e checks
test/              unit tests (node:test)
vendor/            runtime binaries, fetched — not in git
```

## Privacy

Kamand collects nothing and has no server of its own: no accounts, no
analytics, no telemetry. Your public IP and country are fetched only
to decide whether the internal route is needed. Settings, queue and history
are stored locally in the app's data folder. A sign-in session, when you
make one, is captured in the app's own login window and stored locally
in the app's data folder — see above.

## Credits and licenses

| Component | License | How it is used |
|---|---|---|
| [Aether](https://github.com/CluvexStudio/Aether) (CluvexStudio) | AGPL-3.0 | Tunnel core. Official binary, unmodified, run as an external process; Kamand never links or modifies its code. |
| [PattN](https://github.com/patterniha/PattN) (patterniha) | GPL-3.0 | Architecture reference only: PattN — a fork of [v2rayN](https://github.com/2dust/v2rayN) — integrates the Aether core into a desktop client the same way. No PattN code is copied or bundled. |
| [TubeGrab](https://github.com/lilawmir09/TubeGrab) (lilawmir09) | MIT (its `pot/` part GPL-3.0-only) | Reference downloader Kamand is measured against; the popular-platform list was completed from TubeGrab's list. No TubeGrab code is copied or bundled. |
| [yt-dlp](https://github.com/yt-dlp/yt-dlp) | Unlicense | Search, extraction and downloading. Bundled binary. |
| [Psiphon Tunnel Core](https://github.com/Psiphon-Inc/psiphon-tunnel-core) | GPL-3.0 | Fallback tunnel egress, chained inside Aether; official binary, unmodified. |
| [aria2](https://github.com/aria2/aria2) | GPL-2.0 | Multi-connection downloads on the direct route. Bundled binary. |
| [Aurora Store](https://github.com/whyorean/AuroraStore) device profiles | GPL-3.0 | Device-profile data values for the Google Play client; no code bundled. |
| [gplaydl](https://github.com/mitchfizz05/gplaydl) (mitchfizz05) | — | The Google Play client's wire protocol was implemented from the flow gplaydl documents; reimplemented independently, no code copied. |
| [Simple Icons](https://github.com/simple-icons/simple-icons) | CC0-1.0 | The six dedicated-platform brand marks in `renderer/assets/platforms/`. |
| [Vazirmatn](https://github.com/rastikerdar/vazirmatn) | OFL-1.1 | Bundled interface font (`renderer/assets/fonts/`). |
| [FFmpeg](https://ffmpeg.org) (GyanD/codexffmpeg essentials build) | GPL | Merging streams and audio extraction. Bundled binary. |
| [Electron](https://www.electronjs.org/) / Chromium / Node.js | MIT / BSD-3-Clause | Application runtime. |

Full attributions and license texts: [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

## Contributing and security

See [CONTRIBUTING.md](CONTRIBUTING.md) for development setup and the rules
that keep feature claims honest, [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md)
for community standards, and [SECURITY.md](SECURITY.md) for reporting a
vulnerability.

## License

GNU General Public License v3.0 — see [LICENSE](LICENSE). Copyright (c) 2026 Mohammad Hasan Kaman.
The GPL-3.0 license covers Kamand's own code only; bundled components remain
under their own licenses as listed above.
