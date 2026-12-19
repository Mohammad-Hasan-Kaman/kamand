# Changelog

All notable changes to Kamand are documented here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project
uses [Semantic Versioning](https://semver.org/).

## [6.2.36] - 2026-12-16

First public release. Internal builds 6.2.5–6.2.35 were never
published; their changes ship in this release. The entries below
record 6.2.34 and 6.2.35 by name; 6.2.5–6.2.30 are folded into this
release without separate entries.

- YouTube quality sizes are sane again: a client reporting
  bitrate in bit/s no longer renders a 601 GB row.
- A compressed page-scan file no longer sticks at 99%.
- An arXiv abstract page lists its PDF instead of offering
  a login for a public paper.
- Archive.org downloads ride the automatic route; its media
  host times out direct.
- An invalid YouTube id answers not-found after two routes
  instead of walking the whole ladder for minutes.

## [6.2.35] - 2026-12-16

- Internal build, not published: full unit suite green on Windows;
  resume file-extension fix.

## [6.2.34] - 2026-12-16

- Internal build, not published: About names the sanctions/filtering
  bypass; the "more than 1,700 sites" line restored after counting
  1,756 extractors in the bundled yt-dlp. The 1,169-entry / 869-domain
  catalogue of known sites is a separate, smaller number.

## [6.2.33] - 2026-12-16

- Telegram photo posts download again: the post's embed page
  is resolved for its photo (or album), instead of the card
  claiming the post has no video or photo.
- A dead Bilibili link answers at once instead of "checking"
  for minutes, and an invalid YouTube id no longer renders
  as a downloadable card.

## [6.2.32] - 2026-12-16

- YouTube cards show their quality picker again. A player
  client YouTube served no video formats could answer with
  metadata only and win the extraction race, leaving the card
  with no qualities at all; an empty list now retries the
  other clients until a real height lands.
- No more duplicate "Best quality" buttons with no height:
  height-less renditions (Instagram, TED, TikTok) no longer
  render next to the real heights.
- An Apple Music album link that names one song (?i=...) is
  read as that song, not as a playlist search, and a long
  playlist hit no longer outranks the chosen track.
- "Copy direct link" also lives on image cards (a Pinterest
  image pin had none), on pin pick-list rows and on Instagram
  slide rows.

## [6.2.31] - 2026-12-16

- "Copy direct link" works on the popular platforms again. On
  SoundCloud and Dailymotion the only direct address the site
  offers is an HLS playlist (.m3u8); the app used to reject it
  and report failure, and now copies it when no plain file
  exists. Resolver-mapped media (Aparat, Bilibili, Pinterest)
  shows the button too and copies the resolved address. The
  copy uses the same account choice and signed-in session as
  the download, writes through the main-process clipboard, no
  longer erases the clipboard on failure, and a login wall
  (Vimeo) says so plainly in every language.
- The app opens with every Home section visible: the window
  now sizes itself to the screen's work area and the popular
  tiles are compact, so the web-page files card no longer
  hides below the fold until fullscreen.
- Files picked from a web page land with their real
  extension. A pick named by its link text behind a script
  address (a course PDF, say) used to land extensionless and
  would not open; the extension now comes from the scan, the
  answer's own file name, its final address or content type,
  and the file's first bytes as the last witness.
- Page-file downloads show honest progress: speed measured
  over a window instead of per chunk, a remaining-time
  estimate, bytes with a moving bar while the total is
  unknown (never a fake 0%), and the finished row carries
  the real file size.
- New slogan in all seven languages, under the app name and
  on the About page, and a rewritten About text. The site
  count now matches the app's own catalogue: 1,169 entries
  across 869 domains, so Home says "800+ sites" instead of
  the old, unproven 1700. (Superseded in 6.2.34: the extractor
  count was measured at 1,756 and Home again says 1700+.)

## [6.2.4] - 2026-12-13

- Returning to Automatic simultaneous downloads now shows and
  applies Automatic's real number again. Choosing a manual number
  overwrote Automatic's pick (both lived in the same variable),
  so switching back read the stale manual number as the
  "Automatic" one in the Settings hint and in the queue cap
  until the next speed sample. Automatic's pick now lives apart,
  written only by the speed sampler, and is re-picked from the
  live sample the moment Automatic is re-selected. The
  speed-based choice itself is unchanged.

## [6.2.3] - 2026-12-13

- Downloads added beside a running Google Play bundle no longer
  sit in the queue until the bundle finishes. The queue pump
  awaited the bundle's engine promise, which resolves only at
  the end, and dropped every start request that arrived during
  it - so the effective limit behaved like one while Settings
  said three at a time. Downloads now spawn without blocking
  the queue, a start request that arrives mid-pass runs right
  after it, and the Automatic concurrency choice (decided from
  the measured connection speed) is exactly the number the
  queue applies; the Settings hint now says so. Queue start/hold
  decisions are recorded in queue.log next to the app data.

## [6.2.2] - 2026-12-12

- The GitHub card now also offers the source code as one zip,
  beside the release files: the default branch on a repository
  card, the release's own tag on a release card. A repository
  with no releases no longer stops at a message - its card
  opens on the source zip and says plainly that there are no
  release files yet. The card header also carries the
  repository's preview image now, like every other platform,
  with a clean letter tile behind it if the image cannot load.

## [6.2.1] - 2026-12-12

- The route ladder is now uniform for every platform, with no
  exception: the normal connection first, then a country exit,
  and only then the slower fallback chain. Streamable, Mixcloud
  and Audius used to start on the fallback chain; they now walk
  the same ladder as everyone else. A fetch that reaches the
  alternate-egress steps is given the time those steps need to
  come up instead of failing on the normal-route budget.

## [6.2.0] - 2026-12-12

- A GitHub repository link now works: pasting the repo page
  (not only a releases link) shows the latest release's files,
  ready to download. A direct release-file link works even
  without a known file extension, and a repository with no
  releases says so in plain words instead of the raw
  "Unsupported URL" error.
- Google Play split apps land as one bundle file (.apks)
  instead of a loose base APK plus config splits: the parts
  download as one item and are packed into a single file a
  split installer (SAI, APKMirror Installer) opens in one tap.
  Single-file apps are unchanged, and an OBB still lands beside
  the bundle.
- When a platform refuses the normal connection, the route
  ladder now tries a country exit before the slower fallback
  chain: the app's own connection can exit in another country
  (United Kingdom first, then Germany) at full speed. It starts
  only when needed, never by default, and the connection modes
  mean exactly what they meant before.
- A hang watchdog records main-process stalls and a frozen
  renderer to hang.log with timing and memory, so a momentary
  freeze leaves evidence. Core-update checksum verification no
  longer reads a whole engine asset on the main thread.

## [6.1.50] - 2026-12-12

- Aether core updated to v2.5.0 (official release binary,
  SHA-256 verified against the checksum the release
  publishes). The Psiphon chain and the bundled signed
  server list keep working through the new core; the
  in-app updater recognises the new version. Default
  routing is unchanged.
- "Only audio" / "Only picture" now cover all 16 curated
  popular platforms wherever the option means something:
  Spotify and Apple Music gained "Only picture" (the
  download is a matched YouTube video), SoundCloud keeps
  audio only (a track has no picture), and Google Play /
  GitHub have neither (an APK / release files are not
  media).

## [6.1.49] - 2026-12-12

- X downloads no longer die on the tunnel egress's 403. X
  refuses the WARP-IR exit on metadata ("Unable to download
  JSON metadata: HTTP Error 403") while the direct route
  serves the same tweet; the bare 403 used to be terminal in
  the route ladder, so the working route was never tried. An
  X 403 is now an egress refusal like Reddit's and earns the
  rest of the ladder (system proxy, direct, Psiphon).
- "Only audio" and "Only picture" on every popular video
  platform. The unified detail page carries both buttons for
  YouTube, Instagram, TikTok, Pinterest, X, LinkedIn,
  Facebook, Twitch, Aparat, Telegram and Reddit (pick-list
  cards and playlists included); a separate stream downloads
  when the platform serves one, and ffmpeg separates the
  track from the muxed file when it does not. Audio files
  land with an [audio] tag, silent pictures with a [video]
  tag, so neither can eat or impersonate the full download.

## [6.1.48] - 2026-12-12

- Audio-only downloads work for Pinterest videos (and Instagram
  video slides): the pin card was the one preview with no way to
  take just the sound. The video row now carries an "Audio only"
  button; the separate audio track downloads when the pin serves
  one, and ffmpeg extracts the track from the muxed file when it
  does not. Audio files land with an [audio] tag so extracting
  the sound can never eat a video file already on disk.
- A platform page takes only its own links. A Pinterest link
  pasted on the YouTube page (or any other platform's link on
  any platform or site page) is refused with a clear message in
  all seven languages instead of being fetched; the Home input
  stays the general one and accepts every supported link.
- One content detail page for every platform, shaped like the
  YouTube one: cover image, title, the specs the source carries,
  description, quality choice, audio-only, the save folder with
  open/change/reset, and the download button. Pick-list cards
  (Pinterest pin, Instagram post, playlist, GitHub release, page
  scan) keep their item list under the same head; a field a
  platform does not provide simply does not render.

## [6.1.47] - 2026-12-12

- "Open download folder" works for downloads saved to a
  per-platform folder. The finished job's folder was read from
  yt-dlp's console output, which can lose a whole non-ASCII
  path segment - a TikTok download into a Persian platform
  folder was recorded under a path that does not exist, so the
  job-row and history folder buttons did nothing. The done
  event now carries the verified file's real folder, opening a
  stored path repairs it by searching the download folders for
  the same content folder, the platform page and Settings gain
  their own open-folder buttons, and the Settings app-data
  button opens the app data folder.
- Pinterest video downloads land complete. The 10 MB HTTP chunk
  size corrupted Pinterest's byte-range HLS: every fragment
  request conflicted, each retry appended the same segment
  again, and the landed file carried every segment six times
  (a 24.7 s video at 45.9 MB that stopped playing at ~8 s).
  Chunked reads are now omitted for Pinterest and HLS formats,
  the format selector no longer fails once before every
  Pinterest download, a walled download earns the tunnel before
  a same-route downloader retry (a Pinterest image timed out
  twice on the dead direct route first), fragment recovery
  deduplicates repeated segments, and verification rejects a
  file whose segments were duplicated.

## [6.1.46] - 2026-12-12

- Choosing a per-platform download folder no longer changes
  the app-wide download folder. The folder dialog was shared
  between the Settings row and the per-platform row, and the
  shared handler always saved the pick as the global folder -
  so picking an Instagram folder silently moved the global
  default, resetting the platform folder did not move it back,
  and "Open download folder" then pointed outside the folder
  the app considered its own and did nothing. The global
  picker is now its own handler, the per-platform picker only
  returns the path, and opening a folder inside a
  per-platform folder works too.

## [6.1.45] - 2026-12-12

- Psiphon now starts with a bundled server list
  (`psiphon_servers`): Psiphon's signed server list ships inside
  the installer, is verified against Psiphon's signature (at
  least 50 entries) before use, and is handed to the Aether core
  with `--psiphon-server-entries`, so the first Psiphon
  connection no longer depends on downloading that list - first
  run, a cleared datastore, or a network that blocks the list
  fetch before any tunnel exists. A fetched list still merges on
  top, and with no usable list the flag is omitted and Psiphon
  fetches its own, as before.
- The list joins the in-app core updater as its own
  `psiphon_servers` row: freshness is the official list's
  Last-Modified time, the download is conditional
  (If-Modified-Since), the signature is verified before the swap,
  the previous list is backed up, and a broken download keeps
  the list in use. At startup a bundled list published later
  than the one in use takes its place.

## [6.1.44] - 2026-12-11

- A long video title no longer retries for ever: the title/id pin
  that caps the output path used to cover YouTube / direct /
  stream jobs only, so any other site rode the yt-dlp template
  raw - a 240-char Streamable title built a 484-char file path,
  past Windows' 260-char MAX_PATH, and yt-dlp died with
  [Errno 22] on every attempt (the Adebayor job cycled to retry
  70 with 0 bytes). The pin now covers every host (the URL slug
  is the last-resort video id), so base + folder + file stays
  under ~240 chars with the [id] intact. The same Adebayor job
  downloads on the next attempt.
- The pinned title never drops below 30 readable chars: a long-id
  host (Mixcloud slugs reach 75 chars) would otherwise crush the
  title to 10 chars and the folder turns anonymous; with the floor
  the worst realistic total is 255 chars, still under MAX_PATH.
- A local path failure is terminal now: "unable to open for
  writing" / [Errno 22] ends the job at once with its message
  instead of re-queueing it for ever - no retry, route or
  account can ever change the path.
- A row waiting out its retry backoff shows the last error now,
  not an empty row: the retry badge was there, but the reason
  was cleared on every re-queue, so a cycling job never said
  why it kept retrying.

## [6.1.43] - 2026-12-11

- In-app core updater (Settings, "به‌روزرسانی هسته‌ها"): yt-dlp,
  the Aether core, FFmpeg and aria2 can now be updated from inside
  the app, manually only - nothing is checked or downloaded until
  the user presses the button. A new release is verified before it
  touches vendor/ (SHA-256 against the release's own checksum file
  for yt-dlp and Aether; extracted-contents plus a run check for
  FFmpeg and aria2, which publish no checksum file), the current
  files are backed up first, and the new binaries are health-tested
  (version plus a real smoke run). If an update disrupts the
  program, the backup is restored and a clear message tells the
  user to download and install the latest version of the program.
- Streamable, Mixcloud and Audius now start on the Psiphon chain
  instead of the WARP egress: the WARP exit is 403-blocked by
  these hosts as a class, so every attempt used to burn its first
  run on a refusal before the ladder earned the alternate egress
  (the Adebayor job cycled to retry 34 that way while the engine
  downloaded the same video in 14 s on a fresh chain). The info
  fetch and the download now resolve the alternate egress first
  (verified live, respawned when dead) and start on it; the other
  routes stay as fallback.
- Rumble is still blocked: 11 datacenter exits tried (7 in the
  anti-bot probe, 4 fresh in this round), all HTTP 403 - an
  IP-based block no route in the app can bypass. A paid
  residential proxy or a logged-in session are the only remaining
  paths, neither attempted without the owner's explicit order.

## [6.1.42] - 2026-12-11

- Bandcamp downloads again: the tunnel egress is answered with a
  client challenge unless the request impersonates Firefox, so
  bandcamp.com now always runs yt-dlp with --impersonate firefox
  (a real FLAC, 59.9 MB, verified live). No route change.
- Mixcloud, Streamable and Audius download again: a bare HTTP 403
  on one of them is now read as an egress refusal, so the job
  earns the Psiphon chain (Romania exit) instead of failing at
  once. The WARP-IR exit is 403-blocked by these hosts as a class,
  whatever the impersonation. Audius audio jobs use the default
  format instead of bestaudio, which it does not serve.
- A direct image link no longer retries for ever: a single-format
  result (no formats array) whose file is an image is now shaped
  as an image, and a job already queued as video is normalized to
  image at download time. The complete file on disk now finishes
  the job instead of being deleted and re-downloaded each cycle
  (valid-xhtml10.png, attempt 16).
- The alternate egress is verified before it is handed out: a
  Psiphon chain whose process stayed up while its data path died
  used to be reused for ever, burning attempts on a dead port.
  A dead chain is now respawned fresh on the next need.
- Bandcamp's per-format fetches time out from Iranian egresses,
  so they fail fast (5 s socket timeout) instead of burning
  ~120 s of dead time past the info budget - the extraction now
  finishes with the format that does resolve.

## [6.1.41] - 2026-12-11

- A download that finished in an earlier attempt is no longer
  labelled "already downloaded": the skip flag is per-attempt,
  so a retry that finds the file its own job just wrote reports
  the row as done. A file that really was complete before the
  job started still skips.
- SoundCloud playlist rows show real track names: when the flat
  list has no title (the api-v2 URLs carry none), the list fills
  them in the background from a full fetch, and a job enqueued
  before the fill lands takes the name of the file it landed.
- An audio-only download no longer blocks the video download of
  the same video: a file with no video stream never answers as
  the video job's existing media, so the video downloads instead
  of skipping as "already downloaded" with the audio's size.
- A picked quality is really downloaded: when the picked format
  id does not resolve at download time, the selector used to fall
  back to bare best (a 288p pick landed as 720p, 30.9 MB). The
  fallback is now the height-capped best, so a failed pick
  degrades to the same height, never to best. Same fix in the
  copy-direct-link selector.

## [6.1.40] - 2026-12-11

- The "VPN separation" settings section is gone: it duplicated the
  Connection section (Automatic / My own connection / The app's own
  connection), and the owner found the two sections confusing. Only
  Connection remains. Separation now follows the connection mode:
  the app's own connection stands apart exactly while its tunnel is
  actually in use - always in "The app's own connection" mode,
  never in "My own connection" mode, and in Automatic mode while
  the tunnel is up. A stored separation value is ignored.
- The tunnel no longer probes the system VPN to decide: the
  decision reads only the connection mode and whether the tunnel
  is up, so a system VPN coming up can no longer stand the app's
  own tunnel down while it is in use.

## [6.1.39] - 2026-12-11

- Search back button now really returns to the platform page: it
  hid only the results grid before, leaving the search section
  visible with an empty grid, so the page never read as returned.
  Back now hides the whole search section; re-entering the platform
  shows it again.
- The search box stays visible on the results page: the 6.1.37
  results view hid the search box too, so the query could only be
  changed by leaving and re-entering. The box (and its result-count
  line) now stay in results mode - editing the query there and
  searching paints fresh results in place. The header, link box,
  connection/folder rows and login row stay hidden in results mode.
- VPN separation is two modes now, not three: «تشخیص خودکار» is
  gone - the combo offers only «جداسازی از اتصال سیستم» and
  «خاموش». The new default is separate, and a stored «auto»
  migrates to separate (that is what auto already did with the
  owner's system VPN on). The help text and the settings reset
  follow the new default.
- Download history is back: after the 6.1.37 folder change only the
  new folder's downloads showed - the real history (200 entries in
  E:\OneDrive\Videos) was stranded in the old app-data folder.
  The app now merges orphaned history files into the live store
  once (old downloads stay listed with their original paths; no
  files are moved), and the user-data pin that caused the
  stranding now runs before any settings read, so a future rename
  cannot strand settings or history again.

## [6.1.38] - 2026-12-11

- Internal rename, no behaviour change: `data-kemand-filled` is now
  `data-kamand-filled`, `KEMAND_X_API_BASE` is now `KAMAND_X_API_BASE`,
  and old changelog entries use the Kamand spelling. Install folder,
  repo, app ID and data folder are unchanged.

## [6.1.37] - 2026-12-11

- Display name is now Kamand (was Kemand): window title,
  installer file (Kamand-Setup-<version>.exe), About page and
  all user-visible strings in 7 languages. Install folder,
  repo, app ID and data folder are unchanged.
- Owner's initial test, two defects. Download folder: the default
  was E:\OneDrive\Videos (the OS videos folder is redirected into
  OneDrive on this machine) - the default is now E:\kamand downloads,
  a fixed internal drive with the most free space, outside OneDrive;
  the folder is created when missing, and a saved custom folder
  still wins. No previously downloaded files were moved.
- YouTube search results are now a page of their own: while results
  are shown, the platform page hides everything above them - header,
  link box, connection/folder rows, login row and the search box
  itself - with a back button to return (the query stays in the box).
  With few results the page is shorter than the viewport, so no
  amount of scrolling could push the header out of view; hiding it
  is the only fix that always holds. A failed or empty search leaves
  the box visible so it can be retried.

## [6.1.36] - 2026-12-11

- N25b retry freeze, second half (round 28): live on 6.1.35 the row
  still sat ~8 s at the held 44.6% during the ffmpeg-HLS retry -
  the fragment files the 6.1.35 ticker counts do not exist in a
  real ffmpeg retry (ffmpeg fetches the segments itself; the
  diagnostic read frags=0 with a flat disk), and ffmpeg prints no
  frame= line until the mux. The only signal before the mux is
  ffmpeg opening each HLS input (`[in#N @ ...] Opening '<url>'
  for reading`), so each newly opened input now steps the row a
  third of the way from the held pct to 99% (two inputs -> ~2/3,
  the remux clock carries the last third). Same monotonic guards
  as the remux clock. New unit test F3f (fails on the old code,
  passes on the fix).

## [6.1.35] - 2026-12-11

- N25b retry freeze (round 28): the ffmpeg-HLS retry downloads its
  fragments as `<dest>.part-Frag<N>.part` and only muxes them into
  the .part at the end, so the row froze ~16 s at the held pct
  (44.6% live, pin 498) while the fragments downloaded - the disk
  ticker never saw them (the folder scan excludes fragments) and
  ffmpeg prints no progress until the mux. The ticker now counts
  this run's fragment files (progress signal only, never resume
  state) and climbs on the disk DELTA since the row's last advance,
  so stale bytes from dead attempts can no longer jump the row to
  99% at the first fire. New unit test F3e (fails on the old code,
  passes on the fix).

## [6.1.34] - 2026-12-11

Round 28, continued: the 6.1.33 probe still froze the Pinterest row
for ~18 s at 23% - the remux clock only covered the retry path, and
this run had no retry. The freeze has two phases, both fixed here.

### Fixed

- Pinterest download freeze (N25b): the row froze while the video
  leg grew because yt-dlp re-prints the same HLS progress line
  (new speed/total, same pct) for seconds, and each re-print
  refreshed the send clock so the disk ticker - the only honest
  signal, bytes on disk - never fired. Proven live: the row sat at
  23% / 300 KB for 18 s while .part grew 17.9 -> 19.36 MB, and a
  direct capture of the vendor yt-dlp shows the per-leg HLS lines
  with growing estimated totals behind it. The ticker's gate is
  now the ROW's stall (no pct/downloaded advance for 5 s), not
  the send silence, so disk bytes lift the row while the printed
  lines lie. The remaining pure stall (no bytes, no lines) still
  shows the near-full bar, as every downloader does while
  finishing.

## [6.1.33] - 2026-12-11

Round 28, continued: two more live-measured fixes on 6.1.32,
probed on the owner's PC the same night.

### Fixed

- Pinterest download freeze (N25b): the 6.1.32 hold stopped the
  row dropping to 0%, but it still sat frozen at the held pct for
  ~22 s while ffmpeg remuxed. The retry is not silent at the child
  level after all: ffmpeg prints `frame=... time=HH:MM:SS.xx ...`
  progress to stderr (and its input `Duration:` lines first),
  which yt-dlp forwards - proven with a direct probe of the vendor
  yt-dlp on the pin (remux at 22-27x, `time=` 14.07s then 20.69s
  against `Duration: 00:00:20.53`). The retry's row now walks from
  the held pct to 99% on the remux clock instead of freezing.
- Psiphon (P1): the chain's `--psiphon-bind` listener binds before
  Psiphon is ready, so a verify the moment the port opens burns its
  whole 15 s on a chain that cannot answer yet - the watch run saw
  the chain take 52 s to become ready and the attempt nearly died
  on slow tries first (5 x 15 s = 75 s). The attempt now waits for
  aether's own "psiphon is ready" line before the first verify,
  with a 30 s grace so a missing line never blocks it outright;
  slow tries are only spent on a chain that claims to be ready.

## [6.1.32] - 2026-12-10

Round 28, zero-bug round: three live-measured fixes on 6.1.31, all
verified on the owner's PC the same evening.

### Fixed

- Psiphon (P0): the chain died at once and TikTok kept 451ing.
  `runPsiphonAttempt` allocated the egress port with `freePort()`,
  then `_spawnPsiphonAttempt` allocated the inner WARP port with
  `freePort()` again, and nothing bound the egress port in between,
  so both calls returned the same first-free port (1819 with no
  tunnel up, 1820 with the live tunnel on 1819). Aether exited at
  once - the psiphon socks5 listener cannot use 127.0.0.1:`<port>`
  (os error 10048), `--bind` colliding with `--psiphon-bind` - and
  the attempt burned its 5 slow tries on the psiphon-only fallback,
  whose direct meek endpoints all time out on this network. Proven
  with a plain-Node repro of the app's own `TunnelManager`
  (`ensurePsiphon` returned `''` in 85 s; the child's stderr shows
  the 10048 exit at once). Fix: `freePort()` takes an exclusion
  list and the inner WARP port is allocated with the egress port
  excluded. The manual chain with distinct ports had already
  proven the egress itself works (exit 68.183.195.4, CA).
- Pinterest download freeze (N25b): the ffmpeg-HLS retry reset the
  row to 0% although the video bytes were already on disk and the
  retry reuses them - the live probe watched the row sit at 0% for
  11.3 s while `.part` stayed flat at 19,365,288 B (disk grew only
  786 KB in that span). The retry reset now holds the last shown
  pct / downloaded bytes with phase `ffmpeg`, and the disk ticker
  never moves the row backwards while its sum sits below the held
  numbers.
- Detail page (owner's order): the `لغو بررسی` button now sits in
  line with the `در حال بررسی اطلاعات` bar instead of in its own
  row above it.

## [6.1.31] - 2026-12-10

Round 27, continued: the live Psiphon test of 6.1.30 failed - the
chain never came up, so TikTok kept 451ing. The root cause was in
the Psiphon spawn itself, measured on the owner's PC with manual
Aether probes the same morning.

### Fixed

- Psiphon (P0): the `--psiphon` spawn passed no protocol flag, so
  Aether 2.4.0 stopped at its interactive "Choose [1-9]" protocol
  prompt and waited on stdin forever - the `--bind` port listened
  but served no traffic, and the attempt timed out after 120 s.
  The chain's inner tunnel is now MASQUE over HTTP/2 with the
  first server name of the WARP rotation (`chatgpt.com` on IPv4),
  the same recipe the WARP ladder uses. Second half of the same
  fix: with `--psiphon` the chained egress is served on
  `--psiphon-bind`, not on `--bind` (which serves the inner WARP
  leg) - the old code polled and verified `--bind`, so even a
  working chain would have been verified as WARP. The spawn now
  allocates a second port for `--bind` and points
  `--psiphon-bind` at the egress port, and closes stdin so a
  future prompt reads EOF and takes its default instead of
  hanging the attempt. Proven live before the fix: a manual probe
  with the same flags brought the chain up in ~60 s, `--bind`
  serving the WARP egress 104.28.214.161 (IR) and
  `--psiphon-bind` serving the Psiphon egress 146.59.46.9 (PL).
- Psiphon (P0): `adoptExisting` now also skips the chain's inner
  WARP leg port, so a second app instance never adopts either
  half of a live Psiphon chain as "the tunnel".

## [6.1.30] - 2026-12-10

Round 27, the live fixes P0-1 to P1-2 plus the three MUST patches
the 6.1.29 rebase held back, and the 23.7 MB / 18.4 MiB skipped-row
discrepancy from the round-26 human test.

### Fixed

- TikTok (B1): in 'auto' mode a fetch pinned to the tunnel used to
  end without a direct leg - TikTok answers the tunnel egress with
  HTTP 451 while the same video works direct. The ladder now tries
  the direct route after the system proxy and before the Psiphon
  leg (cheap before expensive), except in 'tunnel' mode and while
  separated from the system VPN, where the mode's explicit choice
  is honoured.
- Installer (MAJOR-1): vendor binaries are pinned by tag and hash
  (`scripts/vendor-pins.json` - Aether v2.4.0, yt-dlp 2026.12.06,
  ffmpeg 9.1, aria2 release-1.37.0) with checksum verification
  before unpack; the fetch writes `vendor/vendor-manifest.json`
  and the vendor guard refuses a missing manifest or a swapped
  binary.
- Status (P0-1): `tunnel:get` now reports `psiphonUp`,
  `psiphonPort` and `psiphonExitIp` alongside the tunnel state, so
  the status line can say whether the alternate egress is up and
  where it exits.
- Progress (P0-2): the disk ticker that keeps a silent ffmpeg-HLS
  retry alive now also scans the run folder for this run's variant
  files - a Destination line that arrives late or names a path
  ffmpeg never writes no longer blinds it - and logs the watch
  set (`partDests`, run-folder files, disk bytes, growth) when a
  silent phase's ticker cannot see growth.
- TikTok (B3): a 451 diagnosed on a proxied route no longer turns
  into a generic info-timeout when the fresh tunnel draw eats the
  budget - the recorded cause is re-thrown at the three
  budget-exhaustion sites. A 451 on the direct route with the
  tunnel still untried keeps the timeout, as do transport and
  exec-timeout first errors.
- TikTok (P1-1): the alternate egress now earns a try on a timeout
  too, not only on a refusal - when every route timed out and the
  host has an egress-block history (a refusal seen in this session,
  or a known egress-refusing host: TikTok, documented 451). Once
  per call, fallback-only, in the info ladder and in the download
  close handler alike. A timeout on any other host keeps the old
  behaviour.
- Progress (P1-2): when an audio part joins late, the bar no longer
  drops off its peak (pin 498 fell 47% -> 8%) - it holds the
  pre-join peak with phase 'audio' until the honest pct catches
  up, then releases it. The downloaded/total numbers stay honest
  in every event, and a real restart still drops through once.
- Skipped rows: a skip now reports the file matching the asked
  quality - yt-dlp's found file when it carries the asked tag
  (pin 498: the run folder's 18.4 MiB [1152p] file, not the 23.7 MB
  the row showed off a 24.8 MB copy in another folder), the
  probe's file otherwise (the round-22 N10 shape, where yt-dlp
  found the 2160p base while the asked 240p file sits elsewhere).

## [6.1.29] - 2026-12-09

Round 26, rebased onto the real 6.1.28 base (PC build - Psiphon
for all platforms, VPN separation, timer in the status line): 31
of the 36 round-25 fix patches applied (16 MUST + 15
INCLUDE-IF-CLEAN). The Reddit manifest ladder was already in the
base. 4 patches were held for a follow-up merge: their hunks
anchor on lines the round-25 merges already changed (Psiphon leg
in the route ladder, `errRedditBlocked` in the message table, the
Psiphon chain in the binary fetcher) - see `r26-rebase-report.md`
in the round-26 build folder.

### Fixed

- Aparat: channel picks now carry the video id (skip/variant work
  from a channel page), signed links refresh before their ~5 h
  expiry, channel fetches stay inside the 60 s budget.
- Downloads: a verify rejection no longer deletes the file and
  re-downloads it for ever; a lying quality tag no longer fakes a
  skip of the real file; dead resume fragments are not counted;
  subtitle refetch no longer spawns a full yt-dlp run when the
  subtitle file is already on disk.
- Downloads: age, region and login failures are terminal now
  (no endless retry); an expired Instagram CDN link is reported
  plainly instead of curl's raw 403; the same video pasted in
  different URL shapes queues once.
- Queue: consolidation groups by the real video id, one corrupt
  queue entry no longer kills boot, library thumbnails are capped
  with a negative cache, pin history merges are time-capped.
- Settings reset now really logs out (sessions die with the
  passwords) and no longer wipes the live download queue.
- Vimeo: the `webLogin` flag reaches the download, and Vimeo is no
  longer pinned to the direct route it fails on.
- Tunnel: Instagram API errors surface instead of burning two 60 s
  timeouts, and post cards show views/comments.
- Pinterest: batch adds carry `sourceId`/`requestedHeight`, and
  video thumbnails fall through the proxy ladder.
- Progress: SOCKS (curl) downloads show a real percent, resume
  no longer inflates speed, tunnel requeues reset their counters.
- Search: batch opening no longer blocks behind the first link.
- UI: pin/photo descriptions clamp to three lines; X multi-photo
  cards no longer repeat the tweet text.
- YouTube: skip compares fps as well as height, so 1080p30 no
  longer answers a 1080p60 request as already downloaded.
- Installer: the installer ships the AGPL/GPL license files with
  a license page.

## [6.1.28] - 2026-12-09

Round 25 follow-up: the live human test (H4pin2) found the pin-498
1152p row freezing at 8% / 3.1 MB / 36.7 MB for 16.4 s while the file
kept growing, with pct falling 38 -> 26 -> 8 along the way.

### Fixed

- Installer licenses (MAJOR-2, round 25): `LICENSE`, `NOTICE` and
  `THIRD_PARTY_NOTICES.md` are now shipped in the installer - inside
  the packaged app and as loose files in the install folder's
  `resources` directory, next to the bundled AGPL/GPL binaries - and
  the NSIS installer shows a license page (`installer-license.txt`).
  `THIRD_PARTY_NOTICES.md` no longer claims the full license texts
  are reproduced in it; it states they are summaries with links to
  the complete texts.
- N25b (frozen row on the ffmpeg-HLS retry): the native HLS attempt
  fails on every fragment with "Conflicting range", so the job retries
  once with ffmpeg as the HLS downloader - and ffmpeg prints no
  progress lines at all while it works. Entering that retry now resets
  the row to the new attempt's honest zero (rescaled, phase 'ffmpeg'),
  and a 3 s disk ticker keeps it moving off the bytes actually on disk
  (the ffmpeg output file itself, plus its .part sibling; fragment
  files are not counted - a retry orphans them). Disk growth also
  refreshes the stall watchdog, so a long silent ffmpeg phase is not
  mistaken for a stall.
- N25b (N/A progress lines dropped): yt-dlp prints "at N/A/s ETA
  -1:56:12" while HLS fragments retry (383 of 912 lines in the repro);
  the progress regex demanded a numeric speed and dropped them all.
  N/A speed now reads as 0 and a negative ETA as none - the lines
  still carry pct and total. The same-family "Unknown B/s" speed and
  "ETA Unknown" (yt-dlp's spellings when it has neither) read as
  0 / none too.
- N25b (pct falling on HLS wobble): the line's pct x latest estimate
  goes up and down, and the rescale read each dip as a restart.
  Aggregate downloaded bytes are now monotonic within a run unless a
  restart was actually observed (a Destination re-printed for a seen
  path, or an "[download] Unable to resume" line); a real restart
  still drops through once.

- VPN separation (the system VPN no longer steers the app's own
  connection): a new Settings row with three modes - auto
  (default), separate, off. While separated, the own tunnel is
  needed even when the VPN-egress country is not a blocked one,
  the ladder never falls back onto the system proxy, and every
  tunnel status records the system VPN as seen. Detection is
  read-only (Get-NetAdapter); the user's VPN is never touched.
- Fetch timer: the running clock now ticks inside the status line
  itself ("در حال بررسی اطلاعات · 0:00"); the separate elapsed span
  beside the cancel button is gone.
- Psiphon egress fallback, per platform, on refusal only: after
  the WARP tunnel (and the system proxy), a fetch or download
  refused by an egress - HTTP 451 anywhere, HTTP 403 on Reddit or
  with a location marker - retries once through a second Aether
  process chaining Psiphon in the tunnel. Psiphon is never the
  default and is never pinned per platform; a healthy first route
  never spawns it. A Reddit 403 no route could serve is now
  reported as its own error instead of a login error.
- Stale HLS fragments in verify: leftover .part-FragN.part files
  condemn a landed file only when they hold materially more bytes
  than it does (1.5x) - a complete ffmpeg retry duplicates the
  dead native attempt's fragments instead of being retried.

## [6.1.27] - 2026-12-09

Round 24 follow-up 2: the live human test (H3c) found the N7
consolidation still blind to two shapes on the real disk.

### Fixed

- N7 (single-folder triplets): the planner skipped a video
  with only one folder outright, so the BBB [240p] three -
  all in the one canonical folder ("Short Fi") after the H3b
  merge - were never examined. A single-folder video has
  nothing to move, but its same-folder content duplicates are
  now planned (same tag + size, different names), still
  confirm-gated and hash-verified. The content-duplicate
  computation is now one shared helper for both branches.
- N7 (single-folder pair): the Aparat mp4 pair vanished from
  the plan once the H3b move left the video with one folder;
  it is a deleteGroup again under the same rule.

## [6.1.26] - 2026-12-09

Round 24 follow-up: the live human test (H3b) found the N7
consolidation still left two triplet shapes behind.

### Fixed

- N7 (same-folder triplets): the content-duplicate check
  required the group to span two folders, so the BBB [240p]
  three - all in "Short Film" under three truncated title
  prefixes - were never flagged. The folder guard is gone;
  resume and merge debris (.part, .temp, .f<id>) is excluded
  from the grouping instead, so a .part and its .resume-bak
  can never be flagged as a duplicate pair. Deletion is still
  confirm-gated and hash-verified.
- N7 (truncated filename): a file whose name was cut before
  its [id] bracket ("...Mario Kart 64 P [144p].mp4") could not
  be attributed to any video, so its triplet never formed. The
  planner now falls back to the folder name, which always
  carries the [id].

### Changed

- Detail view (user order 2026-12-09): the detail card now
  shows the same fields on every platform - thumbnail, title,
  channel/uploader, duration, views, likes, publish date,
  short description, available qualities - whatever each
  platform actually provides, and nothing it does not. The
  engine passes likes through from yt-dlp (like_count), the
  FxTwitter resolver (likes, views, created date), Aparat
  (like_cnt, Persian sdate) and the Instagram API (like_count,
  taken_at, video duration, full caption); Pinterest image
  pins take their description from the page's og:description.
  The card renders only the fields that exist: a platform
  with no view or like counts (Pinterest, Reddit's bare MPD
  manifest) simply shows no such row, and a long description
  is clamped to three lines. New strings: likes, published
  (all 7 locales).

## [6.1.25] - 2026-12-09

Round 24: the round-23 human test's open items (N17, N18, N11, N25,
N28, N7).

### Fixed

- N17 (150 s silent stall on a direct download): the hang
  watchdog measured any stdout activity, so re-printed identical
  progress lines and retry lines refreshed it forever and the
  90 s stall message never fired. It now measures change in the
  (downloaded, total) pair only: the stdout handler counts
  activity only before the first progress event, the merger
  branch still arms it, a new Destination path still counts,
  and a re-printed line does not. The stall message and the
  renderer's direct-first-to-tunnel flip are unchanged.
- N25 (Pinterest pin freezing at 99% for ~5 s): the download
  total stabilizer's 2x anchor mistook the HLS video part's
  first fragment-scale estimate (~21 KB) for the whole file and
  pinned the denominator at ~21 KB until the audio part joined.
  A confirmed plateau over 10x the current ceiling (3 repeats
  within 10%) now re-anchors the stabilizer, and progress
  events are suppressed while the total is ramping. The 2x
  anchor and the r16/r17/r19 ratchet behaviour are unchanged.
- N28 (resumed-progress inflation): the resume-state scan
  counted every .part of the video in every folder - 707 MB of
  orphans from older title caps read as "674.6 MB resumed"
  (51-54% on a fresh Mario 720p row) and masked the N17 stall.
  Resume state is now scoped to the run's own folder and its
  own variant tag (untagged stem for a variant-0 run); a missing
  folder means no resume display. The --http-chunk-size decision
  still uses the unscoped scan, so resume reliability is
  unchanged.
- N11 (2160p file landing untagged): per-format part files
  ([2160p].f315.webm) and merge temps ([2160p].temp.mp4) answered
  the existing-media probe as a 2160p file, so a fresh 2160p run
  took variant 0 and overwrote the untagged file. Intermediates
  are now excluded from every probe (_findExistingMedia,
  _findByVideoId, _findNewestByVideoId). A done-path backstop
  tags the landed file when it probes at the asked height and
  another file of the video probes at a different height.
- N7 (split folders and surviving triplets): the consolidation
  canonical folder is now the pin-cap folder when a group folder
  wears exactly that name (most-files fallback otherwise), so a
  fresh download's folder and the consolidation target agree.
  The planner also finds content duplicates (same video +
  quality + size, different names, different folders) and the
  confirm now offers to delete them: only after the user's
  confirm and a SHA-256 hash match, keeping the canonical copy.
  The consolidation also creates a missing destination folder.

### Closed as genuine

- N18 (Mario Kart 64 capping at 1080p): the source video is
  1080p60 - no higher format exists on any client. No code
  change; re-verified on the live PC in the human test.

## [6.1.24] - 2026-12-09

Round 23, UI timer fix (owner order 2026-12-09 ~07:11, corrected
~07:12): the fetch bar's elapsed counter is NOT removed - only its
place was wrong. The first order said "remove the counter"; the
correction, a minute later, says it stays, inside the same bar,
before the cancel button, never behind it.

### Fixed

- The fetch bar text is now exactly «در حال بررسی اطلاعات»
  (was «در حال دریافت اطلاعات…»), with the natural "checking
  info" wording in the other 6 locales (en «Checking info…»,
  de «Info wird geprüft…», ar «جارٍ التحقق من المعلومات…»,
  es «Comprobando datos…», ru «Проверка данных…»,
  zh «正在检查信息…»). The fa phrase carries no trailing
  ellipsis because the user dictated it verbatim; the other
  locales keep the trailing … of the old text.
- The ticking mm:ss counter stays, in the cancel row's
  `#detail-elapsed` span, in the DOM before the cancel button.
  The round-19 status-line ticker that appended the time to the
  status text ("… 0:01" after/below the cancel button) is
  removed, so no timer text appears after the cancel button.
  The cancel button itself is unchanged and still cancels the
  fetch. Fetch logic, dedup, the 60 s timeout, the routes and
  the N27 direct-timeout hint are untouched.

## [6.1.23] - 2026-12-09

Round 23: the ten items from the round-23 hunt (e14) on the 6.1.22
install, fixed in the VM tree. Nothing is published or released; the
public flip still needs the user's fresh explicit order.

### Fixed

- N17: a download stuck on a dead direct route no longer sits silent
  for 150 s - the stall watchdog now fails it visibly after 90 s of
  no progress (checked every 15 s) and the queue retries it with
  backoff. A route change back to the tunnel no longer fails the row
  ("alternative route not ready yet"): the download spawn waits up
  to 30 s for an in-flight tunnel bring-up, and a spawn that still
  meets a not-ready tunnel re-queues instead of failing. A resumed
  run also shows its resumed bytes at once (e.g. "16% | 219 MB /
  1.29 GB") instead of 0% while extraction runs silently.
- N18: the 1080p cap is no longer a race the user loses. A capped
  win now earns a retry with the OTHER player clients, whichever
  client won (round 22 only retried tv/ios wins - the default
  client's capped list earned no retry at all), unioned by format
  id and stopping as soon as the list tops out above 1080p. A
  capped YouTube result is also cached for 120 s instead of
  300 s, so a later fetch re-extracts instead of serving the stale
  cap. A video that genuinely tops out at 1080p pays the extra
  extractions and keeps its list.
- N11: the variant tag is applied to the landed file at finalise,
  so a completed 2160p download no longer lands as an untagged
  file. The rename never overwrites an existing tagged file, and
  skip runs leave the disk untouched.
- N7: the Library gains a "Merge folders" button that plans (and,
  after a confirm, performs) a consolidation of one video's files
  spread over several folders. Only moves whose name is free at
  the destination are performed; same-name duplicates and size
  conflicts are listed and never moved or deleted - for the hunt's
  exact shapes (byte-identical files in three folders) the plan
  honestly reports 0 moves and the duplicates, because merging
  them would mean deleting user files.
- N21: cleanup retention is by the resumable row's exact .part
  path now, not by video id - a cancelled Rick row no longer
  locks both Rick .part files, and a "done" row locks nothing.
  Rows that never reported paths fall back to their video ids.
- N22: re-adding the same quality when a row exists no longer
  creates a second row - a cancelled/failed row resumes, a
  finished row answers "already in queue". (Trade-off: a finished
  file whose disk copy was deleted can only be re-downloaded
  after deleting its row first.)
- N24: a codec-less format that declares a height it never
  delivers (Pinterest's V_720P: declared 1920, downloads as
  720x1280) no longer offers a phantom "1920p" quality - its
  height is capped at the tallest codec-bearing track, so the
  re-add skips instead of duplicating a [1920p] pair. The
  Pinterest selected-download path is covered by the N22
  duplicate check too.
- N25: a thumbnail progress line can no longer rewrite a media
  part's totals (the "99% | 21 KB / 21 KB" freeze), and a part
  joining late re-anchors the total ceiling on the joined
  aggregate (1.25x) instead of resetting it to 2x the already
  ballooned estimate (the 45.7 MB denominator for a 23.7 MB
  file).
- N26: .resume-bak files are deleted on verified success,
  including ones left by a run before a relaunch (984,847,756 B
  survived Mario 720p's completion). Only the backups matching
  the job's variant go, so a concurrent different-quality row's
  snapshot is preserved.
- N27: a fetch for a URL that is already fetching no longer
  starts a second 60 s budget (the hunt's Rick-on-direct fetch
  took 120,324 ms: two sequential budgets). A fetch that times
  out on the direct route now names the route and the fix
  (switch to the tunnel) instead of the bare timeout text. What
  is environment and what is code: the PC's direct route to
  YouTube is dead at the egress (the VM reaches YouTube direct
  in ~1 s; the same fetch on the tunnel returns in ~10 s), not
  a fetch-path code bug - one fetch is bounded at 60 s by code,
  and in auto mode the app already tries the tunnel first.

### Not fixed (recorded, not attempted)

- N23: refuted by the hunt itself - no hang; the 336/304 s
  numbers were measurement artefacts (pin 498 arrived in 6.1 s).
- N3: passed for a fresh pair - one history entry. Nothing to fix.

## [6.1.22] - 2026-12-09

Round 22: the eight items from the round-21 phase-3 human test on
the 6.1.21 install, plus the ten items from the parallel e13 hunt
on the same install, fixed in the VM tree. Nothing is published or
released; the public flip still needs the user's fresh explicit
order.

### Fixed

- N12: a failed GIF conversion no longer leaves a 0-byte .gif
  behind with no explanation. ffmpeg creates its output before
  reading the input, so a dying run left the corpse; a failed run
  now deletes its output and returns ffmpeg's own last line (shown
  in the failure toast), an empty output counts as a failure, and
  one path converts at a time.
- N13: "copy direct link" no longer always returns the 360p
  (itag 18) URL. 'best' used to mean yt-dlp's best single file
  with video and audio (at most 720p progressive, often only 18);
  it now resolves bestvideo+bestaudio and returns the video line.
  An explicit quality resolves like the download (itag+bestaudio),
  and an HLS itag's manifest answer - or an itag this extraction
  does not know - falls back to the best https video at the chosen
  height. A failed copy clears the clipboard instead of leaving
  the stale link, and the button says it is fetching while the
  signed URL resolves.
- N14: a 480p re-add over a different-quality base skips instead
  of downloading untagged over it (the hunt's 243 MB base was
  destroyed this way). Locked by a regression test on the exact
  shape: same-quality re-add skips, reports the [480p] size, and
  leaves the base byte-identical.
- N15: queue # numbers now follow a manual priority move. The DOM
  reordered but the labels were painted only per job on status
  changes, so rows wore their old numbers after a bump.
- N16: queued rows and history rows now delete in one click. A
  queued row used to need cancel-then-delete, and a history row
  could only go with "clear all". Row deletion never touches the
  disk.
- N17: a connection-mode change no longer leaves running downloads
  silent on a dead route. A running job's yt-dlp child kept the old
  route's proxy, so flipping tunnel->direct sat 60 s with no error
  until the 180 s watchdog; running jobs now restart on the new
  route at once (resuming from their .part). And a mid-run restart
  from 0 no longer wears the old pct: when the downloaded bytes
  drop, the pinned pct resets to the honest value (flagged
  rescaled, so the bar may fall with it).
- N18: the quality list no longer depends on which player client
  wins the info race. The rotation is a first-success-wins race,
  and a capping client (tv/ios serve at most 1080p) winning it
  capped the list at 1080p while the same video offers 2160p. A
  capped win now earns one retry with the default client and the
  format lists merge; a video that genuinely tops at 1080p keeps
  its list.
- N21: stale .part files can now be cleaned up from the Library.
  The scan lists orphaned .part files only (no resumable row owns
  them - a failed row retries from its .part too, so it protects
  its file); the delete runs after a confirm showing the count and
  size, and never touches a complete file or a live row's resume
  state.

### Not fixed (investigated, honestly reported)

- N19: @BlenderFoundation 404s because the handle does not exist
  (the channel's real handle is @BlenderOfficial, which resolves
  fine; /c/ and /channel/ forms work too). The 404 is YouTube's
  correct answer, surfaced clearly. Search is video-only by
  design (ytsearch).
- N20: Psiphon has no visible control because it is not in Kemend
  at all - the tunnel recipes are MASQUE-only (masque-h2/masque-h3/
  gool). A toggle would be a fake control.
- N7: the title pin no longer changes the download folder. The
  cap reserved the current run's variant tail, so the same video's
  qualities landed in differently-truncated folders ("Short Fil"
  vs "Short Film"), orphaning old .part files and hiding old
  complete files from the skip. The cap now reserves the
  worst-case variant tail on every run, and the subtitle pass
  carries the same pin, so all qualities share one folder.
- N8: a resume no longer restarts from byte 0. When yt-dlp
  reports "[download] Unable to resume" (a tunnel egress
  refusing byte ranges), the job's .part/.ytdl files are snapshotted
  before each run and restored before the next run and before any
  terminal failure, so the next attempt resumes from the pre-wipe
  size; a run with a .part to resume also drops --http-chunk-size,
  whose exact chunk-end demand a range-refusing server can never
  meet. The resume loss is logged.
- N10: a skip now reports the asked file's size. The thumbnail
  check reads the probed file's own folder and stem (it used to
  answer for the first folder's file), a skipped run reports the
  probed file's size instead of the file yt-dlp found, and the
  exact-tag match wins globally across folders - a BBB 240p
  re-add no longer reports the 2160p file's 1.40 GB.
- N11: a higher-quality download no longer overwrites the lower
  file. Any re-download at a different quality - higher or lower -
  lands as its own [Np]-tagged file in the same folder; the
  force-overwrite flag, the downgrade-only variant, and the
  preserve move are all replaced by the one unified decision.
  The file on disk is never touched.
- N3: one pin, one history entry, however far apart its two jobs
  finish. Video/image entries for the same URL now merge
  regardless of time (pin 498's video finished ~7 minutes after
  its image skipped); same-kind pairs keep the 120 s window, so
  a genuine re-download minutes later stays its own entry.
- Pinterest 498: the 99% stall and the return to queue. A
  progress line with no Destination line before it is a sidecar,
  not media - the thumbnail's 21 KB no longer becomes the whole
  download total; and the HLS fragment recovery now runs on the
  error path too, so an exit-1 range-conflict run rebuilds the
  complete file from its fragments instead of bouncing back to
  the queue.
- Pin 244: a pin-page fetch honours the remaining budget instead
  of a fixed 20 s per attempt, so the ladder stays inside its
  45 s deadline on a slow egress (the 162.3 s fetch).
- B5: main-process crashes are now persisted to main-errors.log
  (instrumentation only - the one-off crash was never
  reproduced, so no fix is claimed for it).

## [6.1.21] - 2026-12-08

Round 21: the five carried-forward candidates from the round-20
human test, fixed in the VM tree. Nothing is published or
released; the public flip still needs the user's fresh explicit
order.

### Fixed

- A long regular-YouTube title can no longer eat the file's
  [id]. The title rides the output template twice (folder +
  file) and --trim-filenames 200 cuts the path-minus-extension
  from the end; Aparat was pinned in round 20 but plain
  YouTube was not. A YouTube job now pins its own title
  (capped so folder + file + outDir fit under the trim, never
  the identifier) and its video id (sourceId first, else the
  id in the watch/shorts/live/embed/youtu.be URL). A job
  with no title pins nothing - its natural title IS the video
  title - and a job with no id never falls back to the
  direct-file stand-ins. Direct/stream jobs keep the old
  'video' fallback pin.
- A finished thumbnail no longer becomes the whole progress
  denominator. The 21 KB thumbnail part was summed into the
  progress total, so while the media part had no total yet
  the Pinterest video row sat at "99% | 21 KB / 21 KB" for
  ~18 s mid-flight. Thumbnail parts are excluded from the
  progress total (and from the verifier's merged-size sum)
  for non-image jobs; an image job's own file is its media
  and is never excluded. With only the thumbnail done, no
  denominator exists and no progress event fires instead of
  a fake 99%.
- A canceled row now survives a relaunch. persistQueue()
  dropped 'canceled' jobs, so the row vanished and the
  .part it left behind could only be resumed by pasting the
  link again. Canceled jobs persist like failed ones; the
  restored row sits idle with its retry button, and retry
  re-queues it onto the same .part via --continue.
- Folder-picker buttons (#pf-dir-pick, #s-dir-pick): re-decided
  and NOT moved. They confirm no typed text - they open the
  native folder dialog next to a read-only path label - so
  the owner's input-button rule does not cover them, and the
  natural RTL flow already puts them on the left (the
  DOM-last button in a plain flex row). The reasoning is
  recorded in the stylesheet comment and locked by test.
- The 99% stall in the YouTube audio/merge phase is gone
  (fresh hunt finding N1: BBB 240p sat at "99% | 10.0 MB /
  39.4 MB" ~18 s, Mario 144p the same shape at 46.3/104.0 MB
  ~19 s - the denominator was the video part alone until the
  audio joined, and the monotonic pct pinned at 99% while
  the audio downloaded). When the button knew the exact
  sizes, the engine now floors the denominator on the full
  expected total (video+audio, muxed-aware) from the first
  progress line, so pct climbs smoothly across both parts.
  When the sizes were unknown or guessed, a late-joining
  part re-anchors the stabilizer's ceiling and rescales pct
  honestly instead of wearing 99%, and the row names the
  phase ("Fetching audio…") while pct sits below its old
  peak. The video phase's own "99% | 10.0/10.0" is the honest
  end of the known scope, not a stall.
- One Pinterest pin no longer writes two history entries
  (fresh hunt finding N3: the Dyson pin showed as "skipped"
  21:52:51 and "done" 21:52:58). A pin enqueues a video job
  and an image job with the same URL, and each terminal
  event wrote its own entry. Entries for the same URL inside
  120 s now merge into one, with 'done' outranking a later
  'skipped'; a genuine re-download minutes later stays its
  own entry.
- Icon-only queue-row buttons (priority up/down, open folder)
  now carry an aria-label from the same title their tooltip
  already had (fresh hunt finding N6: the row read ["", "",
  "لغو", ""] by text). The history-row and library file-row
  icon buttons got the same treatment.

### Investigated, not a bug

- navHistory "dead" (fresh hunt finding N5) is a hunt-script
  artifact, not an app bug. navHistory is only the i18n key
  of the Library page's history segment button, not a nav
  item - the real nav is home/queue/library/settings/about.
  The script collected every [data-i18n^="nav"] in the
  document and clicked that button while Queue was active, so
  the tab switch ran inside the hidden Library panel and the
  visible page stayed Queue. The real history tab works (the
  hunt itself confirmed it via Library -> History). Locked
  by a structural test.

### Investigated, not a bug

- Big Buck Bunny 240p/144p buttons bigger than 360p (240p
  39.4 MiB, 144p 34.6 MiB vs 360p 28.7 MiB) is the faithful
  display of the format list yt-dlp returned, not a
  miscalculation. The list behind the live numbers carries
  muxed format 18 (360p, low-bitrate audio inside, 28.7 MiB
  total) plus video-only 144p/240p merged with the 30.7 MB
  opus 258 track (abr 387.9 x 634 s), so the low-height
  downloads genuinely land bigger files than the muxed 360p
  one. A fresh complete-list fetch on the VM (yt-dlp -J,
  2026-12-08) has no muxed format and no 258 - best audio
  is the 10.3 MB m4a 140 - and the buttons are monotonic
  there (144p 15.0 < 240p 19.8 < 360p 34.2 MiB). Both lists
  are locked by test. Shrinking the low-height files would
  mean capping the merged audio quality, a product decision
  for the owner, not a bug fix.

## [6.1.20] - 2026-12-08

Round 20: the round-19 human test's four FAILs and the fresh
follow-ups, hunted on the installed 6.1.19 and fixed here.
Decision #8 (owner, 2026-12-08): when the requested quality
exactly matches a file on disk, the download skips and says
"already downloaded" - the skip is back. Item 14 was resolved
by measurement, not a fix: the paired yt-dlp processes are the
PyInstaller one-file bootloader plus its inner process (the
child's ParentProcessId is the first process; the child does
the work), one download, two OS processes - process counting
must use parentage, not raw count. Item 13 was reclassified:
the Pinterest re-download to the plain name is the correct
upgrade path (best asks 1920p, the disk holds 1280p), and the
".jpg re-fetch" is the video job's thumbnail sidecar on a
forced-overwrite run; the picture job itself already skipped
through yt-dlp.

### Fixed

- The exact-quality skip is back (decision #8). The probe
  used to return the largest media file in the folder, so the
  732 MB [360p] orphan (av1 2160p content) hijacked every
  decision: a 1080p request against the true 1080p base file
  read as a downgrade and really downloaded, and a 720p
  request spawned yt-dlp only for it to skip on its own. The
  probe now takes the variant tagged with the asked quality
  first - a re-request at a quality that already exists as a
  file must see that file, or the skip never fires - then the
  plain base file, then the largest file; an audio-only file
  sharing the plain stem never answers a video probe. A tag
  that lies about its content (the orphan's [360p] tag on
  2160p content) never answers for its tag: the base decides.
  (Phase-3 correction: the first version of this fix preferred
  the base first, and a Rick 360p re-add read the 2160p base
  as a downgrade and spawned a full yt-dlp run, which then
  skipped on its own. A re-add at the exact quality now skips
  in the app with no yt-dlp spawn at all.)
- A frozen download now says so at once. The 99% freeze
  (Big Buck Bunny 1080p: 12 s on "99% | 269.1/298.5 |
  2.5 MB/s | ETA 03:49") is shorter than the 15 s no-event
  staleness, so it never fired - the engine suppressed
  identical progress lines, so the renderer never saw a
  line at all. The engine now detects repeated unchanged
  displayed values itself: identical for 5 s earns one
  frozen progress event, the renderer hides the speed and
  ETA at once, and a changed value re-arms it. A healthy
  download whose values move never earns one.
- The overall progress no longer shows a phantom 100%.
  Active rows with no total were dropped from the
  denominator, so a starting row plus a 21 KB row at 99%
  read as 100%. The counted set now includes every active
  and done row; an active row with an unknown total counts
  as 0% (it holds the bar back and adds no phantom bytes),
  and the bar caps at 99% while any row is downloading,
  merging, queued, or paused.
- The quality buttons now show the size of the file the
  user will get. They showed the video-only size, but the
  download merges the best audio track too - at low heights
  the audio dwarfs the video (Big Buck Bunny 144p: 5.2 MB
  video, 30.6 MB audio, 36.6 MB file - the button read
  0.14x the file). The button now shows video plus audio
  for video-only rows and as-is for muxed rows (a muxed
  format already holds its audio: YouTube format 18, the
  360p row). With the fix the labels land within 1% of the
  real files at every Big Buck Bunny height (144p 36.2/36.6,
  480p 71.8/72.2, 720p 190.8/191.1, 1080p 313.0/313.3,
  1440p 552.7/553.2 MB). The size the ceiling uses stays
  video-only, so the audio is never counted twice.
- A finished row now shows the real file size. The row's
  total was the last progress estimate, and it ended below
  the file (Golden Berry best: row 201.9/210.1 MB, file
  215.9 MB; the Pinterest video row ended on its 21 KB
  thumbnail-part total). The done event now carries the
  landed file's verified size, and the renderer sets
  downloaded and total to it when the job finishes or is
  skipped.
- A pin's cover picture no longer re-downloads on every
  re-run. The video skip shortcut is video-only, so the
  image job always spawned yt-dlp and rewrote the same
  bytes (the .jpg kept its 251,109 bytes and only its mtime
  moved). An image already on disk at the plain name now
  skips the same way, with no spawn. A thumbnail .webp
  never stands for the photo, and one photo of a
  multi-photo post never stands for another.
- Cancelling a download on Linux no longer crashes the
  process. The tree-kill spawned taskkill unguarded, and a
  spawn of a missing binary does not throw - it emits an
  async 'error' event with no listener, which kills the
  whole process with an unhandled 'error'. The VM suite
  caught it live (the item-6 test hung for 20 minutes).
  Tree-kill is Windows-only now, with an error listener
  and a SIGTERM fallback; everywhere else the child gets a
  plain SIGTERM.
- A canceled or failed row gets a labelled "try again"
  button, and a paused row a labelled "resume" button. The
  icon-only play button on queue rows is gone - after "لغو
  شد" there was no discoverable way to continue.
- A fresh Aparat video gets its own folder, but the file
  inside it lost its [id]: it landed as "Title [.mp4".
  (Phase-3 follow-up, same item: the finished row for a fresh
  Aparat 240p download showed the old 144p file's 18.7 MB
  instead of the fresh 40.4 MB. The run's own Destination path
  could not be read back - a non-ASCII title mangles in yt-dlp's
  console-codepage stdout - so the verifier fell back to the
  first folder carrying the id, and the video owns two (the
  title fix moved later downloads to a single-space folder).
  The verifier's fallback now takes the newest file across
  every matching folder: the file a run just landed has the
  freshest mtime. Every other caller keeps the old lookup.)
  --trim-filenames 200 cuts the whole path-minus-extension
  to 200 chars from the end, and the title rides the output
  template twice (folder + file), so a long title eats the
  file's [id] tail - the fbkpalt path-minus-extension
  measured exactly 200. The title pinned into
  --replace-in-metadata is now capped so folder + file +
  outDir fit under the trim with the [id] intact (cut the
  title, never the identifier), and whitespace runs collapse
  first - Aparat titles carry double spaces, and the round-19
  folder fix only covers app-built names, not yt-dlp's
  template.
- Every button that confirms a link or text typed into an
  input box sits on the LEFT in RTL (owner's direct order,
  2026-12-08, generalized the same evening: «برو» was only
  the example). Round 12 had put them on the right via
  row-reverse; that rule is gone and an explicit
  flex-direction: row rule records the natural flow for all
  three input-row classes (.paste-box, .search-row,
  .scan-login-other) - 8 buttons in total: the Home «برو»,
  Scan, Platform and Site fetch buttons, the platform search
  button, the dynamic YouTube site-search button, the library
  refresh button, and the scan "other site" login button.
  The folder-picker buttons are not covered: they sit next to
  a read-only path label, not a text input. LTR is untouched
  (input left, button right).

## [6.1.19] - 2026-12-08

Round 19: the round-18 human test's four follow-ups - the
boot pump spawning restored jobs before the tunnel settled,
the download total's first estimate showing unconfirmed, a
slow info fetch that looked identical to a video with no
1080p, and TikTok still closed on the tunnel (evaluated, no
change - see below).

### Fixed

- The boot no longer starts restored jobs before the tunnel
  settles. The boot pump fired while the proxy was still '',
  so in tunnel mode every restored job spawned with route ''
  and failed at once with tunnel-unavailable - one zombie
  failed row per launch (round 18 human test: 6 rows = 6
  launches). A pure helper, shouldHoldBootPump, now holds the
  boot pump only when the mode needs the tunnel, it has not
  settled yet (still 'checking'), and a queued job exists: a
  mode that never uses the tunnel, a tunnel already up, a
  settled failure ('offline'/'error'), or an empty queue all
  pump at once. When the tunnel comes up, the tunnel-status
  handler pumps on its own; a bounded 45 s fallback pumps
  anyway, so a tunnel that never settles cannot strand the
  queue - those jobs then fail honestly, with retry buttons.
  In 'auto' mode the hold never applies: an unsettled tunnel
  there falls back to direct instead of throwing.
- The download total's ceiling now also applies to the first
  estimate. The first value used to show at once, so a loose
  first line displayed unconfirmed: round 18, Rick Astley
  720p, the feed was 43.7 MB against a real 30.0 MB file
  (1.53x), and the 43.7 showed before the settled 30.5 ever
  arrived. The first value now needs the same evidence a dip
  or a big rise needs - three repeats inside ±10% - before it
  shows: the 43.7 spike never repeats (31.1 follows) and never
  shows, and the settled 30.5 locks on instead (1.02x real).
  The total appears a couple of progress lines late; a
  download that ends before then simply completes without
  ever showing one.
- A slow info fetch now shows it is still loading on the
  status line itself. The line used to stay frozen on the
  static "fetching info" text while the engine call ran, so
  "still loading" read the same as a stuck page - the elapsed
  clock lives in the small cancel row, not on the line the
  user and the tests read. The line now ticks the elapsed time
  in the same m:ss format as the cancel-row clock, and the
  ticker is cleared on every fetch exit and never writes for
  a stale fetch.
- A merging download no longer wears frozen download numbers.
  Big Buck Bunny [360p] sat at "99% | 35.9 MB / 35.9 MB |
  4.2 MB/s | time left: 02:00" for 40+ s with no new progress
  line, and Rick 480p kept download numbers next to "building
  final file". While merging the row now shows no pct, sizes,
  speed or ETA (the bar keeps its position), and a downloading
  job that sends no progress line for 15 s drops its speed and
  ETA too - the counts stay, they are the last known facts; the
  rates go, they imply motion. A 5 s ticker repaints
  downloading rows so the staleness takes effect between lines.
- Cancel is now a labelled button on every active row. It used
  to be an icon-only "x" the human test could not find - a text
  search for cancel found nothing on a live download. Active
  jobs (queued, downloading, merging, paused) now get a "Cancel"
  text button; pause keeps its icon button and its behaviour.
  The cancel path itself is unchanged and verified: cancelJob
  calls the engine cancel for running jobs, and the engine kill
  was confirmed to kill the running child and emit 'canceled'.
- Raw engine errors no longer reach the user as the main
  message. The zombie "Error invoking remote method
  'yt:download': Error: tunnel-unavailable" now reads as the
  tunnel-not-ready wording, TikTok's 451 as the blocked-route
  wording, a Pinterest pin's "No video formats found" as "this
  pin has no video" (without the yt-dlp GitHub-issue ask), and
  a timeout as a slow fetch. The mappings live on both surfaces
  (queue rows and the detail page), the TikTok and Pinterest
  wordings are gated on their platform so another host never
  borrows them, the pump's own invoke rejection goes through the
  same mapping instead of landing raw, and unknown errors still
  keep their capped raw wording. Five new strings in all seven
  languages.
- A download's first seconds no longer read as a bare "0%".
  Rick 480p showed only "0%" for ~6 s and BBB 360p for ~6 s
  before the first numbers arrived. A downloading job with no
  bytes and no total yet now reads "starting download" with the
  elapsed time since the pump started the attempt.
- "Overall progress" is now byte-based and honest. One skipped
  row alone used to read "overall 100%" with zero bytes moved,
  and a skipped row plus a 61% download read 80% - the old bar
  averaged per-row pct and counted skipped as 100%. The bar now
  sums real bytes over jobs with a known total (a finished job
  counts its whole total, its downloaded counter is video bytes
  only), skipped rows are not counted at all, and the line hides
  when nothing measurable is running instead of claiming a
  percentage.
- Download intermediates no longer list in the library as
  finished videos. After killed downloads the library showed
  "[720p].f311.mp4 | video | 159.9 MB" for a 167,627,944-byte
  yt-dlp fragment stream, while the matching ".f258.m4a.part"
  audio was already hidden. The library walk now drops
  fragment streams (".f<digits>.<ext>"), every ".part" form
  (including ".part-FragN") and ".ytdl" through one shared
  helper in src/files.js. The files themselves are NOT deleted
  at boot: they are resume state for an interrupted job (the
  boot pump restarts it), so deleting them would destroy
  resumable progress - they are hidden from the listing, not
  removed.
- Vimeo's "Log in on the site" button now opens Vimeo's real
  sign-in page. It used to open the video page itself
  (https://vimeo.com/76979871) while its label promised the
  site's login; the window now opens https://vimeo.com/log_in
  (the address the in-app web login already uses). The
  sign-in watch still keys off the video URL's host, so the
  completed sign-in is detected the same way. Other sites
  keep opening the target page or their learned sign-in host.
- Settings no longer carries a second language control, and
  the nav buttons have names. The settings page duplicated
  the header's language select (#s-lang beside #lang-select,
  same 7 options, same value) - the settings row is gone and
  the header's select is the one control. The five nav buttons
  were icon-only with no aria-label and no title; each now
  carries the same i18n key as its visible label as both a
  title and an aria-label (a new data-i18n-aria hook in
  applyStrings).
- Aparat folder names no longer keep the source title's double
  spaces. The live API title "توسط  میمون" (two spaces) made
  a folder with two spaces; content folder names now collapse
  runs of whitespace to one space. The title itself is not
  rewritten.
- A skipped download no longer touches the disk. Re-downloading
  Pinterest pin 498140408800084351 ended "skipped" in 4.7 s,
  but the skip path had already renamed the old base file to
  [1280p].mp4, re-fetched the .jpg sidecar, and left a 0-byte
  .mp4.part behind. The chain: the job asked for a higher
  quality than the file on disk, so the base was preserved
  aside before the run, and the run then ended skipped with
  the file still aside. A run that ends skipped (or fails
  terminally) now puts the preserved base back at its own
  name and drops the empty .part it opened; the thumbnail
  check also matches a preserved file by its plain stem, so
  the sidecar is not re-fetched for a file the run never
  downloads. A run that lands media keeps the preserved file
  aside as before.
- An info fetch now ends inside 60 s instead of 180 s. A
  fetch that finds nothing in 90 s is already lost - the
  slowest successful cold fetch in the hunt was 38.3 s - and
  the 180 s budget left the page frozen on one line for a
  minute and a half past that. The whole fetch (every route
  the ladder tries) now rejects with the plain 'info-timeout'
  inside a minute; the main process still spends no second
  budget after it. Trade-off: a slow failure that used to
  surface its own error past 60 s (TikTok's 451 at 69.1 s)
  now surfaces as a timeout instead. The ladder's fallback
  timer is also unref'd, so it no longer keeps a test process
  alive for the whole budget after the race already settled.
- One download no longer spawns two identical yt-dlp
  processes. Golden Berry 240p ran with two PIDs on the same
  command line: the guard checked _jobs only, but _jobs is
  filled inside run(), after the async skip check - so two
  download() calls for one id, overlapping in that check,
  both passed it. The in-flight marker is now set
  synchronously at the guard and cleared when run() takes the
  job over (or the skip shortcut returns instead); a later
  call for the same id still runs once the first finishes.
  The paired spawns on TikTok info fetches are the rotation
  race running every client at once, by design, and are
  unchanged.
- Quality buttons no longer show bitrate guesses up to ~2x
  real. The row pick scored on tbr alone, so it took a
  bitrate-only rendition (Rick 2160p: format 625, tbr 19117,
  no size; Golden Berry 240p: format 604) while a sized
  rendition of the same height existed - the button then
  showed the tbr x duration guess (Rick 2160p ~485 MB
  against a real 243.8 MB file). The pick now prefers a
  format whose size is known at the same height (verified
  live with yt-dlp -j: Rick 2160p takes 313 at 358,608,461
  bytes exact, 1080p takes 137 at 80,911,999, Golden Berry
  240p takes 133 at 3,790,699), so the button shows an exact
  size - and it is the size of the format the button
  downloads. With no sized rendition the old tbr pick stands,
  still marked with '~'. The same change tightens the
  download-total ceiling, which is anchored to these sizes:
  Rick 480p's cap falls from 25.3 MB to 17.5 MB.
- The download total no longer double-counts a restarted
  file. yt-dlp re-prints a Destination line when it restarts
  a file inside one run, so the same destination could hold
  two part slots - and the progress total summed both (the
  verifier already deduped destinations the same way). The
  total now counts one slot per destination, latest wins.
  This bounds the Rick 480p remainder spike (30.9 MB, 1.84x
  real): with the tighter cap above, the worst shown total
  for that feed is 21.9 MB, 1.24x real.
- An image-only Pinterest pin no longer dies on the first
  route's page fetch. Pin 244812929739519212 failed with
  yt-dlp's raw "No video formats found!" in 30.2 s, although
  the pin is image-only and the resolver extracts the picture
  from the page. The page fetch used to run on the first route
  only; it now rides the route ladder (tunnel, system proxy,
  fresh draw, 45 s bound), so a dead tunnel egress is not the
  end of the pin. A page no route serves still returns null,
  and the caller rethrows the original extractor error.

### Unchanged (evaluated)

- TikTok through the tunnel is still closed, and the ladder
  still has no way in: a fresh tunnel draw changes the exit
  IP but stays inside the blocked 104.28/16 block, and the
  app gets HTTP 451, never 403. The only routes around it
  would break the round-17 contract (no fallback to direct
  in tunnel mode) or need an exit outside that block, which
  the app cannot choose - so no change was made. The user
  can still check TikTok through his own VPN, which is the
  one exit the app cannot provide.
- The Aparat "144p" label still names the profile, not the
  stream's real 148 px height. The live API
  (/etc/api/video/videohash/j96oqjv, checked 2026-12-08)
  carries no real dimensions: each file_link_all item has
  only text/size/profile/urls, so 144 is the only height the
  app can know without probing the stream itself. Fixing the
  label would mean ffprobe-probing each rendition URL at info
  time, a fetch-flow change, not a label fix - so no change
  was made. The folder-name half of the same item is fixed
  above.
- A per-part audio clamp for the Rick 480p total spike is not
  in this round. The hunt's suggestion - clamp the audio
  part's total to info.audio.size x 1.25 - needs the audio
  size on the job, and the job carries only the video+audio
  size sum as sizeCap, never the audio size on its own;
  plumbing it through the renderer is outside the engine.
  The two engine-side bounds above (one slot per destination,
  and the sized-row cap) already hold that feed to 21.9 MB
  worst case, 1.24x real. A per-part clamp stays a round-20
  candidate.
- The trigger behind the Pinterest 498 skip is not
  reproduced. The same steps on the VM with live yt-dlp
  (1280p base, preserve aside, 1920p upgrade) succeed: the
  fresh 1920p file lands at the base name (4,147,791 bytes)
  in ~5 s. The PC run ended skipped in 4.7 s with a 0-byte
  .part instead, so the trigger is tunnel- or
  version-specific (bundled yt-dlp 2026.11.23 vs 2026.12.06
  here). The skip itself is now harmless (see the fix
  above); finding the trigger needs a PC-side capture of the
  run's yt-dlp output, a round-20 human-test item.
- An image-only Pinterest pin still needs its page fetch to
  work. Pin 244812929739519212 is image-only (verified live:
  yt-dlp fails "No video formats found!", the page carries
  no video markers, and the resolver extracts the picture).
  The resolver already worked on live page HTML; the in-app
  failure was the page fetch on the first route (30.2 s fits
  the extractor failing plus one 20 s curl timeout), so the
  fetch now rides the route ladder (tunnel, system proxy,
  fresh draw, 45 s bound). Whether the ladder actually
  reaches the page on the PC's tunnel is unverified here -
  it needs a human test on the PC.

## [6.1.18] - 2026-12-08

Round 18: the round-17 human test's five follow-ups - the base
file lost on a quality upgrade, the total's ceiling anchored
to an overshooting yt-dlp estimate, a tunnel bring-up that
once stuck past 34 s after a mode toggle, TikTok still closed
on the tunnel, and a slow info fetch that looked identical to
a video with no 1080p.

### Fixed

- A quality upgrade no longer destroys the only lower-quality
  copy. The owner's coexistence decision (2026-12-08) said a
  lower-quality file is never deleted when a higher quality is
  asked for, but round 12's force-overwrite only protected
  variant files: the BASE file was rewritten in place, so the
  only 144p copy of Rick Astley died when 1080p was asked for
  (round 17, human test). Before the run, the old base now
  moves aside to its own variant name - `Title [id] [144p].mp4`,
  the same tag the downgrade path uses - and the fresh download
  takes the plain base name, with no --force-overwrites flag
  needed anymore. The move is skipped on every doubt: no probe,
  no real upgrade, a file that already wears a quality tag, a
  variant of that quality already on disk, or a rename failure
  all keep the old force-overwrite behaviour. Only the media
  file moves; the sidecar thumbnail is refreshed for the new
  file, as before.
- The download total's ceiling is no longer only as tight as
  yt-dlp's own estimate. On the PC (round 17, Rick Astley
  1080p) the formats summed to ~122.3 MB against a real 84.5 MB
  file, so the cap x 1.25 ceiling let the shown total peak at
  152.9 MB (1.81x real). A rise of more than 25% over the shown
  total now needs the same evidence a dip needs - three repeats
  inside ±10% - before it shows: the one-off 152.9 spike never
  confirms, and the same sequence now peaks at 107.3 MB (1.27x
  real). Small rises still apply at once, and a genuine big
  join (audio landing late on a small video) confirms after
  three repeats of the new total. A downloaded-bytes anchor was
  considered and rejected: yt-dlp's percentage is computed from
  the same estimate, so downloaded / pct just reproduces the
  estimate instead of bounding it.
- A tunnel bring-up after a mode toggle can no longer sit in
  'checking' past the search waiter's 30 s on a stale listener.
  Toggling to direct leaves an adopted Aether running (stop()
  never kills a process that is not ours to manage), and the
  adopt scan used to verify each such port with the full 30 s
  proxy budget, port after port - a listener whose WARP session
  died while unused answers TCP but passes no traffic, so the
  scan burned 30 s before any fresh attempt started. The scan
  now has one total budget of 15 s and each port gets at most
  10 s of it; a healthy route verifies on its first try in
  ~1-4 s, so the margin stays 2.5-10x. A failed port logs its
  elapsed time, so the next stall leaves a trace instead of a
  silent 'checking'.
- The info page now says outright when a video has no 1080p.
  The human test polled the page for a 1080p button that could
  never appear ('Me at the zoo'), and a 62.3 s fetch that
  succeeded looked identical to a missing quality while it
  ran. When the extractor's top height is below 1080p, a plain
  line under the quality list states the ceiling
  ("The highest quality for this video is 144p", in all seven
  UI languages). The loading side already had its signal - the
  detail page's elapsed clock ticks while the fetch runs - so
  nothing was added there.

### Evaluated, not changed

- TikTok in tunnel mode is still fully closed, and no
  in-app fix remains without breaking the tunnel contract.
  A fresh draw changes the exit IP (104.28.214.161 to
  104.28.246.167 in the round-17 human test) but stays inside
  the same 104.28.0.0/16 block TikTok refuses, and the egress
  block is a property of the WARP exit pool, not something the
  app selects. The only route that opens TikTok is a different
  egress (direct works in ~4 s, the 10808 proxy in ~3.6 s),
  and falling back to direct for TikTok in tunnel mode would
  violate the explicit round-17 contract that tunnel mode
  never falls back to direct - so it was evaluated and NOT
  applied. The human test to run is the user's own VPN: if
  TikTok opens through it in ~4 s, the egress block is
  confirmed and the fix, if any, is egress diversity outside
  this app, not a fallback inside it.

### Added

- Round-18 tests: the base-preserve move (unit cases plus a
  full 144p -> 1080p upgrade run against a stand-in yt-dlp),
  the total anchor (the Rick Astley sequence, a genuine big
  join, a one-off spike), the adopt-scan budgets (healthy
  adopt, per-port cap, total budget, timed failure log), and
  the max-quality note (all seven languages, the render gate,
  the loading clock). Two round-17 stabilizer tests were
  updated with a reason in their comments: a big rise now
  waits for confirmation, so the 10 -> 19 jump lands on its
  third repeat and the unconfirmed spike never shows at all.

## [6.1.17] - 2026-12-08

Round 17: the TikTok fetch failure, end to end - a too-early
info fetch, a fresh tunnel draw that was never tried, the
download total's spike, and the raw error text cut mid-word.

### Fixed

- An info fetch fired while the tunnel is still coming up no
  longer fails at once in 'tunnel' mode: the route list is
  empty while the tunnel is down, so the call threw 'request
  failed' without spawning yt-dlp once. The main process now
  waits up to 30 s for an in-flight bring-up to settle before
  resolving the route again, in both the info and playlist
  handlers. A tunnel that is down with nothing in flight still
  fails at once, as before.
- The fresh tunnel draw is now actually tried, and actually
  fresh. The rebuild rebinds the same local port, so the drawn
  URL equalled an already-tried route and the tried set
  discarded it in both the info ladder and the download
  ladder - the ladder paid for a rebuild and then threw the
  draw away, so the 451 on the old egress looked like a dead
  end. A same-URL draw is now attempted as the new egress it
  is, and the main process verifies the exit IP changed after
  the rebuild, with one extra rebuild when it did not. The
  WARP identity is never archived for this: that could trade a
  tunnel that fails one host for no tunnel at all. In 'tunnel'
  mode the ladder still never falls back to direct.
- The TikTok-only HTTP 403 rule from round 16 is removed. Its
  hypothesis was wrong: the live check showed the app getting
  a 451, not a 403, on the tunnel egress, while the same video
  worked direct (5.0 s) and through the 10808 tunnel proxy
  (4.1 s). No egress has ever answered a TikTok 403, and the
  rule only burned the whole ladder on a genuinely private
  video. The 451 rule is the observed egress refusal.
- The download total no longer spikes to 7.4x the real size.
  The 3-repeat gate could not hold a spike because an inflated
  estimate repeats on consecutive progress lines too (observed:
  74.6, 109.0, 246.7, 341.3 MB for a 46.0 MB file). The
  stabilizer now has a ceiling: the selected formats' size sum
  x 1.25 when the renderer knew it, else 2x the first estimate.
  A joining part inside the ceiling still applies at once;
  same-part inflation above it is clamped. The repeat band
  widened from 1% to 10%, because real estimates wobble about
  10% line to line and the old band never locked onto the
  settled total.
- The raw error text on a failed fetch is no longer cut
  mid-word: the Electron IPC prefix is stripped first and the
  cap is 500 chars, not 160.

### Added

- Unit and integration tests for the search retry branch (the
  tunnel settle waiter, run against a fake tunnel snapshot)
  and for the info-timeout display path, plus the exact live
  scenarios for phase 3 in the test headers.

## [6.1.16] - 2026-12-08

Round 16: TikTok fetch diagnosis, the skipped row's full shortcut, a
stable download total, tunnel-flake search retry, and cancel through
the Pinterest/X resolvers.

### Fixed

- A failed detail fetch now shows what actually failed: both probes
  used to swallow their errors and the page showed only the bare
  "fetch failed" line, hiding the extractor's own message (a TikTok
  403, a removed video, a dead route all read the same). The kept info
  error is now shown through friendlyError instead.
- The 180 s info budget now bounds the tunnel bring-up between
  routes too: a slow tunnel start could previously push the call past
  the budget without ever producing the bright info-timeout message.
- A TikTok HTTP 403 is now retryable across the route ladder, like
  the 451 before it: the ladder tries the next route instead of
  stopping after the first one. Gated to the TikTok host only, so a
  403 elsewhere still fails fast. Engineered guess, not a confirmed
  diagnosis: the raw extractor error text has not been seen yet, so
  confirm the 403 in live testing before trusting this rule. A truly
  private TikTok video now burns the whole ladder (bounded by the
  180 s budget) instead of failing at once.
- A re-download of a file already on disk at the asked quality no
  longer spawns yt-dlp at all: the on-disk file is verified with the
  same checks as a finished run (readable media, duration, no HLS
  leftovers) and the subtitle step runs only when its .srt is missing.
  Thumbnail and quality-variant rules are unchanged.
- The queue row's "downloaded / total" no longer jumps mid-download:
  the total keeps the largest estimate until a lower one repeats three
  times running, then locks onto it; the final value is unchanged.
- A search fired while the tunnel is still coming up waits for it to
  settle and retries once instead of failing at once.
- Cancelling a detail check now reaches the Pinterest/X resolver
  fetches too (they previously ran on for seconds after "cancelled").

### Diagnosed (environmental)

- TikTok serves its video pages fine from a non-blocked egress (200 in
  ~3.7 s with full video data), so the ~20 s fetch failure is the
  egress/IP, not the page: yt-dlp's own 15 s socket timeout fires and
  the ladder stops after the first route on a non-retryable extractor
  error. Test with your own VPN and record the verbatim error text
  (now visible) to confirm.

## [6.1.15] - 2026-12-08

Round 15: five items from the owner's live test of 6.1.14 on his own
machine - a cancelled TikTok check that left the detail row frozen
on "fetching info", a TikTok timeout that arrived at ~90 s with the
generic error instead of the bright timeout message, a repeat
lower-quality re-download that rewrote the [144p] thumbnail, and
four small cleanups (queue sizes, About concurrency, noisy speed,
duplicate keys, the skipped row's slow verdict).

### Fixed

- Cancelling the detail-page check now ends the check and says so:
  the button stays on the detail page and paints the new
  "cancelled" state in all seven languages (distinct from the
  scan-cancelled and queue-row cancelled texts), stops the elapsed
  clock, clears the skeleton, and stops the engine call itself
  through a new yt:info-cancel channel (the rotation's yt-dlp
  processes are aborted, including the playlist probe). Before,
  the button only left the page while the status line kept its
  frozen "fetching info" text and the engine call ran on for up
  to 180 s with no way to stop it.
- A real info timeout now surfaces the bright `info-timeout`
  message. Root cause: the 90 s kill is Node-side, not a yt-dlp
  line - execFile's timeout reports only "Command failed: ..."
  with killed=true, so no retryable pattern matched it and the
  route ladder stopped after the first route at ~90 s, while the
  main process spent a second call whose ladder failed fast on
  the remaining routes and the renderer swallowed the result as
  generic "fetch failed". The timeout kill is now named
  `exec-timeout` at its source, retryable so the ladder tries
  the next route inside the 180 s budget, and a ladder exhausted
  on timeouts reports `info-timeout`.
- A repeat lower-quality re-download no longer rewrites its
  thumbnail: the thumbnail probe matched the sidecar against
  the largest media file's stem (usually the 1080p file), while
  a variant's thumbnail wears the variant tag
  (`Title [id] [144p].webp`), so the [144p] sidecar was rewritten
  on every repeat run. The probe now matches the variant file
  itself for variant runs; a fresh variant still fetches its
  thumbnail.
- The queue row's "X / X" sizes now count video + audio: progress
  was only sent per 10% bucket, and the audio part joins after
  the video is done, so the total moved ~10.7 MB to ~11.5 MB
  inside one bucket and the row never learned the audio exists.
  A total that moved by more than 2% earns a send too.
- About no longer says "up to 3 at once": the code truth is
  default 3, Automatic 2-5 by measured solo speed, manual 1-6
  in Settings, and About now says so in all seven languages.
- The row speed is an exponential moving average instead of one
  raw per-line sample, so a quiet line no longer reads "17 KB/s"
  next to a ~450 KB/s average for the same file. The Automatic
  concurrency sampler still reads the raw sample.
- The duplicate `searchFailed` keys in the de/ar/es/ru/zh blocks
  are gone (ru keeps the winning second value, so behaviour is
  unchanged).
- A video re-download now probes the file on disk once, not
  twice: one shared ffprobe spawn feeds both the overwrite and
  the variant checks. The rest of the skipped row's wait is the
  extraction, merge and verification the engine still runs, so
  skipping yt-dlp entirely was left alone - it would bypass the
  verifier's duration and track checks.

### Tests

- 32 new tests (r15-item1 to r15-item5); no behaviour change for
  quality coexistence, pinned by tests: a 144p request over a
  1080p file lands in its own [144p] file with the 1080p file
  byte- and mtime-identical, and a 1080p request with both files
  present returns the original file with the [144p] file untouched.

## [6.1.14] - 2026-12-07

Round 14: three items from the owner's live test of 6.1.13 on his own
machine - a skipped re-download still reading "done" in its queue
row, a lower-quality re-download that silently fetched nothing, and
a TikTok info fetch that hung past 2:53 with no error at all.

### Fixed

- A skipped re-download now says so in its queue row too, not just
  in the toast (round 13 fixed the toast only): the job takes the
  terminal status `skipped`, the row reads the new `statusSkipped`
  string in all seven languages ("already downloaded", Persian
  "از قبل دانلود شده"), the overall progress bar and the playlist
  progress count it as finished work, the history row shows the
  same text in the finished colour, and the row can be cleared or
  removed like any finished job. A fresh download still reads
  "done".
- Asking for a lower quality than the file already on disk no
  longer fetches nothing: the download lands in a distinct file
  in the same folder, tagged with the asked quality only for this
  case (`Title [id] [144p].mp4`), so the better file is never
  touched. The round-12 law is untouched - a same-quality
  re-download still skips with 0 bytes, and a higher-quality one
  still overwrites the old file - and the tag stays out of every
  other download, so the normal filename keeps the round-12
  one-video-one-file naming. The variant is a fresh file, so its
  thumbnail is fetched with it instead of being dropped as a
  skipped run's would be.
- An info fetch can no longer hang without an answer: the whole
  fetch - every route the ladder tries - ends inside a 180 s
  budget with the plain `info-timeout` error, shown in the UI as
  "fetching info took too long" in all seven languages. Two full
  routes still get their chance (a single route's rotation race
  is capped at 90 s, a cold tunnel fetch measured about 45 s),
  and the main process no longer spends a second budget on the
  other route once the first timed out; the detail page does not
  probe the other endpoint after a timeout either, so a dead
  route ends the fetch instead of doubling the wait. Cancelling
  the check works exactly as before.

## [6.1.13] - 2026-12-07

Round 13: three items from the owner's live test of 6.1.12 on his own
machine - the missing Vimeo login entry point, a misleading
"download finished" toast for a skipped re-download, and clipped
tile labels at a 1008px window.

### Fixed

- Pasting a Vimeo link no longer ends in a bare "fetch failed" with
  nowhere to go: when the info call meets a login wall, the detail
  page shows the login offer - the site's own hint plus the "log in
  on the site" button that opens the same in-app login window the
  scan page uses. A completed sign-in re-runs the fetch on the scan
  session's cookies, so the second attempt meets the logged-in site
  instead of the same wall. The scan page offers its login row on a
  login-wall failure too, and Vimeo's sign-in path (/log_in, with
  an underscore) is recognised as a login link, so a Vimeo scan
  offers the login as well. The same offer applies to any other
  platform whose failure says login is required (Reddit included);
  the bot wall ("Sign in to confirm you're not a bot") never earns
  it, because that is a challenge, not an account to sign into.
  The actual sign-in stays the user's own step, in the site's real
  page.
- A same-quality re-download that moves 0 bytes no longer toasts
  "download finished": the engine reports the run as skipped and
  the toast says the file was already downloaded. The check counts
  real media bytes only - a merged run that skips the video part
  but freshly fetches the audio part is not a skip, and a
  re-fetched thumbnail alone does not clear it. The thumbnail's
  mtime no longer moves on a skipped re-download either: verified
  against the vendored yt-dlp, --write-thumbnail deletes and
  rewrites the thumbnail on every run even when the media is
  skipped, so the flag is now dropped when the media and its
  sidecar thumbnail are both already on disk (a missing sidecar
  still fetches, and a forced overwrite refreshes the thumbnail
  with the media).
- Popular-platform tile labels no longer clip at a 1008px window:
  the grid's minimum column grows from 168px to 200px, so the
  same width holds four columns instead of five and every service
  name ("Google Play", "Apple Music", "SoundCloud") fits whole.

## [6.1.12] - 2026-12-07

Round 12: four items from the owner's live test of 6.1.11 on his own
machine - the Go button's side in Persian, a re-download at a higher
quality keeping the old file, a Pinterest status line that never
cleared, and a rough 1080p size estimate.

### Fixed

- Go button in Persian sits on the right now, at the reading start
  of the link row, instead of the left edge (Home, Scan, Site paste
  boxes and the platform search / library toolbar rows). This
  reverses the 2026-11-19 call that put it on the left; the old
  comment in the stylesheet is updated so the two decisions cannot
  contradict each other. Left-to-right languages are untouched.
- Re-downloading a video at a higher quality really re-downloads
  it: when the file already on disk probes lower than the quality
  the download asked for, the engine passes --force-overwrites, so
  yt-dlp no longer answers "has already been downloaded" with 0
  bytes. Same-quality (or higher) re-downloads still skip, and a
  file that cannot be probed keeps the old behaviour. The picked
  height rides the job as `requestedHeight` (the quality picker's
  row, or 'best' = the tallest height offered; the playlist cap
  still feeds the check through `maxHeight`). A quality tag in the
  filename was considered and rejected: it would have renamed every
  download, broken the round-10 one-folder-per-content naming, and
  split one video across several files.
- The detail page's "fetching info" status line no longer lingers
  after a card completes: every path that hides the line also
  clears its text, so a finished Pinterest pin card leaves no
  stale "fetching" text in the DOM. (The line itself was already
  hidden on success; only its text survived, which is what the
  live test's probes read for 150 s.)

### Not changed

- The 1080p size estimate (545.5 MB shown for Big Buck Bunny
  against a real 299 MB file) comes from yt-dlp's own declared
  bitrate (~7206 kbps x 635 s), not from the app's arithmetic -
  the app reproduces that product exactly and already marks it
  with '~' as an estimate. The real file's average bitrate is
  ~3950 kbps, so the declared bitrate overstates this content by
  ~1.8x. Nothing in the app invents the number, so nothing here
  was changed.

## [6.1.11] - 2026-12-07

Round 11: the default MASQUE server name (www.cloudflare.com) is now
blocked for MASQUE handshakes on IPv4, so the tunnel starts at
chatgpt.com instead and rotates over the other names that still pass
if the first handshake is blocked. IPv6 is untouched (any name works
there). The rotation is bounded at three names per protocol attempt,
so a dead network still gives up in bounded time, and the first name
keeps the full attempt budget that was tuned on real measurements.

### Fixed

- MASQUE over HTTP/2 connects again on IPv4: the handshake server
  name is now chatgpt.com by default (Aether `--masque-sni`), with
  scopus.com and sourceforge.net as the next names if the first one
  fails, then the same rotation on MASQUE over HTTP/3 and WireGuard
  over MASQUE. Plain WireGuard has no MASQUE handshake and takes no
  name flag. The full healthy list (chatgpt.com, scopus.com,
  sourceforge.net, speedtest.net, npmjs.com, tandfonline.com,
  speedtest.org, qaraati.ir, iranva.ir, yahoo.com) is kept in the
  source, and the per-attempt cap is one named constant.

## [6.1.10] - 2026-12-05

Round 10: the owner installed 6.1.9 and tested the real app — six new
issues, all addressed. Downloads are one folder per content (no loose
files), the thumbnail option is called "thumbnail" in all 7 languages,
the queue row stops saying "downloading" once the file is finalised,
the remaining time no longer reads 0 mid-download, and a YouTube
search shows only the search area. The reported slowness measured as
the backup sharing his connection, not the app: the line itself ran
at ~0.2 MB/s with the backup taking most of it, and the app
downloaded at raw line speed (bare curl, no app code: 0.18 MB/s).

### Fixed

- Every download lands inside one folder named after the
  program/content: stream URLs used a flat template and Play bundles
  without a subDir landed loose — or, from the queue, finished
  instantly with zero files because the pump dropped `parts`/`pkg`.
  The engine now always uses the title folder, Play bundles default
  to their own "<title> [pkg]" folder, and the pump passes `parts`,
  `pkg`, `directManifest` and `sourceUrl` through; pasted multi-link
  playlists get their playlist folder too. Verified in the real app
  with zero loose files.
- Thumbnail option renamed to "thumbnail" in all 7 languages
  (Persian "تامبنیل"), global setting and per-content toggle alike —
  the owner was right, it was labelled "cover picture".
- A finished download no longer sits at "downloading": the engine
  now reports "merging" while the file is verified, probed or
  repaired, so the row shows "building the final file" instead of a
  frozen "downloading" next to a finished file on disk. The
  silent-audio repair (up to 300 s with no progress events) reports
  the same way.
- Remaining time no longer reads 0 mid-download: a zero ETA from
  yt-dlp/aria2c is stored as no ETA, and the merging phase clears
  the stale ETA and speed.
- A YouTube search scrolls the search area into view, so only the
  search box and results are visible — the header, link box,
  connection, folder and login rows above move out of view.

### Known limitations

- The "still downloading after finish" report was not reproduced on
  three real paths (all flipped to done); the fix targets the two
  shapes that match it (the silent tail and the silent-audio repair).
  The verify-phase part is now proven live: a real Aparat download
  reported start, progress, `merging` (verifying), done, with the
  file on disk. The YouTube 99%-tail re-proof is still pending while
  YouTube is walled.
- Live checks on the owner's own installed build are still pending:
  Instagram card with a logged-in session, full TikTok flow in the
  app UI, Reddit/Vimeo sign-in inside the app.

## [6.1.9] - 2026-12-05

Round 9: X photo/text posts work, plus the bug-hunt sweep — one real
defect found and fixed (SoundCloud multi-track pages). Everything else
the sweep touched verified working, transient, or login-walled by
design (YouTube, Pinterest, TikTok, Aparat, Telegram, Facebook,
Twitch, SoundCloud tracks, Reddit MPD, Google Play, GitHub, Spotify
and Apple Music via stream-match).

### Added

- X (Twitter) photo posts now download: a photo post resolves through
  the post's own media (FxTwitter API, with the post page as fallback)
  and mounts as an image card (one photo) or a pick-list (several
  photos), with the same per-item download UI as other platforms.
  Proven live: NASA photo post (500,979 bytes), a 4-photo post (all
  four files, 31,599–306,140 bytes each), a 2-photo post, and the
  video-post regression (20,381,130 bytes).
- A text-only X post shows the specific message "This post has no
  video or photo." instead of the generic fetch error.

### Fixed

- SoundCloud user profiles and sets no longer fail entirely: the info
  call fully extracted every entry before answering, so a 356-track
  profile ground for minutes and then died on DRM tracks (and sets
  died on per-track 403s). Profiles and sets are now recognised as
  playlist-shaped, so the flat playlist endpoint is tried first
  (profile: 304 entries in ~7 s; set: 12 entries in ~3 s) with info
  as the fallback.

## [6.1.8] - 2026-12-05

Round 8: fix every problem the owner reported, no known limitations
accepted — the four round-7 limitations (Google Play real download,
Reddit and Vimeo sign-in paths, Aparat channel URLs) plus SoundCloud
inflated progress, queue persistence of failed rows, and
re-verification of the round-7 half-complete items.

### Added

- Reddit sign-in path in the app (in-app login window) plus an
  anonymous MPD alternative for public posts, proven with a real
  12,578,022-byte download.
- Vimeo sign-in path in the app (in-app login window).
- Aparat channel URLs are supported: a channel lists its videos
  (50-video list verified, 2 full downloads).

### Fixed

- Google Play real download works: the dispenser accepts on the
  live routes (Firefox APK 71,192,322 bytes downloaded on 3 routes).
- SoundCloud progress no longer inflates: emitted totals follow the
  latest HLS estimate and downloaded bytes never exceed the total.
- Failed queue rows are persisted: `enqueueFailedRow` now calls
  `persistQueue()`, so failed jobs survive an app restart.
- A dead tunnel (refused connection / SSL errors) no longer kills
  the ladder: `isTransportError` recognises the SSL patterns and
  the ladder moves on.
- GitHub rate-limit errors reach the user as themselves instead of
  a generic fetch failure (`github-rate-limited` is a terminal
  error in `startFetch` and maps to the rate-limit message).

### Known limitations

- X photo/text posts cannot be info-fetched via yt-dlp (needs the
  owner's decision); X video posts are unaffected.
- Live checks on the owner's own installed build are still pending:
  Instagram card with a logged-in session, full TikTok flow in the
  app UI, Reddit/Vimeo sign-in inside the app.

## [6.1.7] - 2026-12-04

Round 7: the owner tested 6.1.6 end to end and reported ~35 issues the
engine-only verification of rounds 4-6 had missed. This release fixes
the whole list and re-verifies through the real app UI (headless
Electron on the owner PC, CDP-driven).

### Added

- Thumbnails are now optional everywhere (per content + a global
  setting, default off) instead of silently downloading with every
  video; audio covers/banners follow the same rule.
- Downloads land in `Platform/Content [id]/` folders (playlist items
  in `Platform/Playlist [id]/Item [id]/`); "open folder" opens the
  exact content folder.
- Per-item selection and per-item progress for playlists; SoundCloud
  items are labelled track/playlist with title and duration.
- A per-platform connection line and per-queue-row route label show
  which connection a download uses (v6.1.5).

### Fixed

- Instagram videos that landed silent are re-downloaded with audio;
  Instagram and Pinterest info pages now show details and downloadable
  items like YouTube.
- TikTok info in the app UI: the system-proxy probe (8 s cap, 5-minute
  caching of failures) skipped the one working route; the probe is now
  15 s and failures are not cached.
- A dead tunnel no longer kills downloads: refused connections are
  recognised as transport errors and the ladder moves on.
- Pinterest downloads no longer accept a 2-second stub for a 15-second
  video: verification fails on leftover HLS fragments and recovery
  requires the rebuild to carry most of the fragments bytes.
- Detection: GitHub, Spotify, Apple Music, LinkedIn (incl. lnkd.in),
  Facebook, Twitch, SoundCloud, Aparat, Telegram and Reddit are now
  recognised by name instead of "other sites"; GitHub info retries
  per route (tunnel rate-limit no longer ends it); streamscharts clip
  links resolve to the real Twitch clip; LinkedIn posts download.
- Google Play downloads as ONE bundle job (base + splits + OBB, in
  order) instead of two files at once.
- Subtitle and subtitle-mode are one option; the download timer clears
  on completion; X queue thumbnails no longer render as black boxes;
  the details-page icon background is white like Home.
- "Open site" is replaced by account sign-in where that helps
  (YouTube, Instagram, TikTok, X, Pinterest) and removed elsewhere.
- Spotify/Apple Music: when no YouTube match exists the app says so
  plainly with a next step instead of a dead end.
- SoundCloud downloads are seekable (audio path, faststart moov); the
  Downloads section now finds files in Platform/Content folders.
- YouTube search results no longer render between the search box and
  the link box.

### Known limitations

- Google Play end to end is still blocked upstream (the dispenser
  refuses on every route); the bundle logic is verified with stand-in
  files only.
- Reddit needs a signed-in account and the app has no Reddit sign-in
  yet; Vimeo needs sign-in too; Aparat channel URLs are unsupported
  (only /v/ video links); Instagram anonymous api/v1 answers 401.

## [6.1.6] - 2026-12-04

TikTok would not download from the owner's PC at all: the direct
route is dead there and the tunnel egress times out for TikTok,
while his VPN proxy answers in ~2 s - but the app never tried
that route. The route ladder now includes the user's own OS proxy
(their VPN) as a real route: after the tunnel, before the fresh
tunnel draw, for info and download calls alike. The proxy is
resolved from the OS setting for the destination and probed live
first, so a dead proxy is never offered - the NO_PROXY hardening
that protects the direct route still stands. In 'tunnel' mode the
system proxy is never used. A job that moves onto it shows the
'own connection' label in its queue row, like the direct route.

### Fixed

- **TikTok downloads via the system proxy.** The route ladder
  (info, playlist, direct URL, download) tries the live OS proxy
  after the tunnel and before the fresh tunnel draw.
- **HTTP 451 no longer stops the ladder.** TikTok answers 451
  (Unavailable For Legal Reasons) on the tunnel egress while the
  system proxy serves the same video; the 451 is a route problem,
  not a video problem, so the ladder now keeps going to the next
  route instead of failing at once.
- **urllib timeout wording recognised.** The YouTube API page
  fails with "Connection to www.youtube.com timed out.
  (connect timeout=15.0)" - the same dead route as curl's
  "Connection timed out after N milliseconds", but in words the
  old patterns missed, so the ladder stopped before trying the
  tunnel. Both wordings now count as a transport error.

## [6.1.5] - 2026-12-04

The six issues the owner reported in a voice note after installing
6.1.4 and testing it himself. The app now shows which connection a
download uses - one line on every platform page (the app's helper
route or the user's own connection) and the route name in each queue
row, following the job when a fallback moves it mid-download. A
YouTube "Requested format is not available" answer is now treated
as a throttled egress, not a dead video: the info ladder draws a
fresh connection for it, and a call that already started on the
tunnel draws a fresh egress instead of dying at once (the same
fresh draw covers TikTok/Instagram connection timeouts that start
on the tunnel). A Pinterest video pin opens as a pick-list - the
video with its quality choice, and the pin's own picture - instead
of silently taking the video alone. Instagram items offer every
version the API lists, largest first, so a slide downloads at the
size the user picks. And the platform tag of a pasted link no
longer survives a page switch: it is hidden with the input box.

### Added

- **Per-platform connection line.** Every platform page carries one
  quiet row naming the connection its downloads will use, and every
  queue row names the connection its job runs on.
- **Pinterest pin pick-list.** A video pin offers its video (with
  quality choice) and its picture as separate picks.
- **Instagram quality picker.** Each item offers every version the
  API lists, largest first.

### Fixed

- **YouTube "no formats" now retries on a fresh egress.** A
  throttled exit IP that extracts zero formats no longer ends the
  call; the info ladder tries another connection.
- **Tunnel-first timeouts now draw a fresh egress.** An info call
  that started on the tunnel and timed out (TikTok, Instagram)
  retries once on a fresh connection instead of failing at once.
- **Platform tag no longer leaks across pages.** Switching from
  Pinterest to YouTube clears the Pinterest tag with the input.

## [6.1.4] - 2026-12-04

The four remaining items from the 6.1.3 verification round. Pinterest
video pins whose HLS byte-ranges are shifted (every fragment rejected
with "Conflicting range") now complete: the app rebuilds the file from
the fragments the failed run left on disk instead of reporting the
first two seconds as done - and the verifier that let that two-second
file through now checks the probed duration against the source for
every download, not only for merged or already-downloaded files.
Google Play works end to end over the tunnel (session, details,
purchase, delivery, and the APK itself, SHA-256-verified against what
Play declares); the direct route's dispenser is Cloudflare-403'd, so
a per-route service refusal now tries the next route instead of
failing the card at once. The About text no longer promises an
APKPure mirror that does not exist. And a broken MASQUE-H2 tunnel
route stops burning 25 seconds per verification - the fallback to
H3 now happens after about 78 seconds instead of 136, while a
slow-but-working route keeps all five of its chances.

### Fixed

- **Pinterest video pins with shifted HLS byte-ranges now complete.**
  When a run leaves its HLS fragments on disk while the landed file
  is short or empty, the app rebuilds the complete file from them
  (per-track concat, ffmpeg stream-copy merge, duration-verified
  before it takes the failed file's name) instead of reporting the
  first two seconds as done. Proven on the PIN1 leftovers: 18
  fragments -> 11,538,368 bytes, 15.02 s.
- **The download verifier now checks duration for every file.**
  The duration check used to apply only to already-downloaded or
  merged files, so the ffmpeg-HLS retry's 2-second file for a
  15-second video passed as "done". It now applies whenever the
  source duration is known; the 0.85 threshold comes from
  measurements (every known-good file probes within 0.4% of its
  expected duration).
- **Google Play resolves and downloads over the tunnel.** Session,
  details, purchase and delivery all answer 200, and the base APK
  downloads (71,192,322 bytes, SHA-256 matches Play's declaration)
  - the round-3 failure was the verification script's missing
  session cache, not the app. A per-route service refusal (the
  direct dispenser is Cloudflare-403'd) now tries the next route
  instead of failing the card at once.
- **The About text no longer promises an APKPure mirror.** The
  mirror route is gone; the text now says the APK comes straight
  from Google Play, in all seven languages.
- **Tunnel cold start with a broken MASQUE-H2 route is faster.**
  One proxy verification is now capped at 15 s instead of 25 s (a
  working route verifies in ~1-4 s), so the fallback to H3 happens
  after about 78 s instead of about 136 s. The five-try patience
  is unchanged: MASQUE-H3 once needed ~5 verifies before it
  started passing traffic.

## [6.1.3] - 2026-12-02

Anonymous YouTube downloads work again. YouTube had started walling
the app's direct route ("Sign in to confirm you're not a bot") for
every player client, and the tunnel route it fell back to was walled
on some of its egress IPs too. The app now brings the tunnel up on
demand when a YouTube call is walled, restarts it once for a fresh
egress IP when that one is walled as well, and treats YouTube's
other soft blocks the same way: the media-download 403, "the page
needs to be reloaded", "No video formats found!", and transient
transport glitches all rotate to the next player client instead of
failing the job. The bundled yt-dlp is now 2026.11.23, and the app
passes it a JavaScript runtime (Node 22+) when one is available,
which yt-dlp has needed for full YouTube support since 2025.11.12.
Two follow-up fixes from the PC verification runs: the ladder now
remembers a wall seen anywhere in a run (a mid-download wall used
to end masked as "Requested format is not available" and never
trigger the tunnel fallback), and direct yt-dlp calls now run with
NO_PROXY=* so a dead Windows system proxy can no longer break even
direct downloads - the tunnel route keeps its explicit proxy.
Two more fixes from the next verification runs: "Video unavailable"
is now treated as the wall in another form on YouTube (the same
public video flipped between it and working across two tunnel
connections minutes apart), and the merge verifier no longer
rejects a complete file when yt-dlp's reported totals overshoot
the real bytes - a DASH manifest overstated a 155 MB merge by
~18% (margin 85% to 75%, and a part reported twice under one
destination counts once).

### Fixed

- **Anonymous YouTube downloads through the tunnel fallback.**
  A bot-walled YouTube call now retries through the tunnel
  automatically, with no user action; when the tunnel's egress IP
  is walled too, the tunnel restarts once for a fresh egress.
  The media 403, the page-reload error, the no-formats error and
  transport glitches all rotate clients the same way the bot wall
  always did. Verified end to end on a clean network: "Me at the
  zoo" downloads and plays (av1 + aac, 19 s).
- **Bundled yt-dlp updated to 2026.11.23** (was 2026.10.26).
- **YouTube extraction gets a JavaScript runtime.** The app now
  passes `--js-runtimes node` when Node 22+ is available (Deno
  needs no flag, it is yt-dlp's default); without a runtime some
  formats go missing.
- **Non-ASCII titles no longer fail the verdict.** yt-dlp on Windows
  prints non-ASCII in the console codepage, so a title like "I've"
  came back with its apostrophe as U+FFFD and the parsed Destination
  path matched no file on disk, while the real file sat there
  (TikTok and SoundCloud). A probe showed neither
  `PYTHONIOENCODING=utf-8` nor `PYTHONUTF8=1` changes the bytes the
  exe emits, so the engine now decodes yt-dlp's console output in
  the console codepage (windows-1252) instead of UTF-8, and a
  parts-loop file that still cannot be found no longer fails the job
  outright: the folder scan is the fallback, and when even the folder
  name is mangled past recovery the folder is found by the video id
  it always carries in brackets. Filenames also keep their full
  titles now - the filename trim is 200 characters instead of 110
  (at 110 a real title squeezed to a few characters, "Major L.m4a").
- **Aparat downloads resolve their direct link again.** The stock
  extractor is broken against Aparat's current pages ("Unable to
  extract og:title"), so a download needs the direct-URL ladder
  from Aparat's own API. A job that reached the download without
  the resolved map fell back to the broken extractor; the main
  process now resolves the ladder at the download boundary, and
  the engine resolves it as well, so no caller can reach the
  broken extractor for an Aparat URL.
- **Pinterest videos download.** The default format selector pins
  mp4 video + m4a audio, but Pinterest serves its only audio track
  as mp4, so the pinned selector matched nothing ("Requested format
  is not available") while the relaxed selector resolves fine - a
  download that fails this way now retries once with the relaxed
  selector. The completion check also judges a part against the
  last progress estimate instead of the biggest one seen: HLS
  totals balloon mid-download (one Pinterest total ran 12 -> 47 MiB
  for a 5.64 MiB file), so a complete file no longer fails the
  size check. One pin's HLS stream reports fragment byte-ranges
  off by one (start = end + 1 on every fragment), so yt-dlp's
  native HLS downloader rejects every fragment ("Conflicting
  range") and the merge ends empty - a run that hits the range
  error now retries once with ffmpeg as the HLS downloader, which
  fetches the stream without byte-range fragment requests.
- **YouTube info is much faster.** The player-client rotation for
  info used to run one client after another, burning ~26 s on a
  walled direct route before the tunnel fallback even started (a
  cold info fetch measured 45 s, a warm one on the tunnel 12 s).
  All client attempts now run at once; the first success wins and
  the rest are aborted.
- **The main window no longer appears before the app is loaded.**
  First paint is an empty shell - the window used to show as soon
  as it painted, before the interface had finished loading. The
  window now stays behind the loading splash until the interface
  signals that its startup is done (with the same 15-second safety
  net as before).

## [6.1.2] - 2026-12-02

Pinterest image pins now download. A video pin already worked; an
image pin failed with `No video formats found!` because yt-dlp finds
no formats for image pins and the app had no image resolver of its
own. The app now reads the pin page itself, takes the original image,
and downloads it as an image job.

### Fixed

- **Pinterest image pins download.** The pin page is fetched and the
  original image (`i.pinimg.com/originals`) is extracted from the
  page's structured data, falling back to the most common image on the
  page. The job is queued as an image with the pin's own id, so the
  file is named after the pin, not after another service.
- **Image jobs keep their resolved link through the queue.** The
  image preview and the multi-link image row dropped the resolved
  link and the pin id when queuing, the same class of bug fixed for
  Aparat in 6.1.1. Both now survive.

## [6.1.1] - 2026-12-02

A small fix release: the Aparat download that never finished, and
download folders that landed in the wrong place on Linux and macOS.

### Fixed

- **Aparat downloads now complete.** The detail page already resolved
  the video's direct link, but the link was dropped when the job was
  queued, so the download fell back to the page address, failed, and
  retried at 0% forever. The resolved link now survives queuing.
- **Download subfolders on Linux and macOS.** Folder paths were
  always joined with a backslash, which created one folder literally
  named `Videos\Aparat` instead of a nested folder. The join now
  follows the base path's own separator.

## [6.1.0] - 2026-11-25

The honesty release. The owner tested v6.0.0 himself and caught
the worst kind of bug: a 2 GB file that stopped at 200 MB and
was still reported complete, and a second download whose parts
all arrived but whose merged package was incomplete. Every
completion path in this release now proves the file before it
may call a job done. On top of that: the course scan finds the
files the real academy pages still hid, Iranian sites connect
directly first with the tunnel only as a fallback, each service
can keep its own download folder, the number of downloads
running at once can be set (with an Automatic default the app
picks from the connection's measured speed), and the YouTube
page is radically simpler.

### Added

- **A downloads-at-the-same-time control in Settings.** One
  plain choice in all seven languages: Automatic, or a fixed
  number from 1 to 6. In Automatic the app measures the speed
  of a download running on its own and picks from that (a fast
  line runs fewer jobs at once, a slow line more, always
  between 1 and 6); the hint under the control names the number
  currently in effect. Changing the setting acts at once:
  raising it starts waiting downloads, lowering it never cuts
  one that is running.
- **A folder for every platform and site.** Every platform
  download now lands in a subfolder named after the platform
  (YouTube, Instagram, TikTok, Pinterest, X, Google Play), and
  every download belonging to a known site in a subfolder named
  after that site - inside whichever folder applies, the
  general one or the service's own folder above. A scan page's
  own folder, an uploader's folder and a store package's folder
  nest inside it. A bare link with no platform and no known
  site keeps landing in the chosen folder itself, as before.
- **A download folder per service.** A service page can name
  its own folder; downloads from that service, including
  page-scan downloads, land there. Services without one keep
  using the general folder, and a folder picked for one scan or
  one download still wins over both. The row sits quietly under
  the link box and is written plainly in all seven languages.

### Pinned by regression tests

- **Program installers and archives offered on a page are
  files like any other.** A page linking a program installer
  (.exe, .msi) or an archive (.rar, beside .zip and .7z) lists
  them in a scan, a pasted direct link takes the file flow, and
  the download lands under the same exact-size verification as
  every other file. The classification itself is older; this
  release verifies the whole chain end to end and pins it with
  tests so it cannot silently fall out.

### Changed

- **Iranian sites connect directly first.** .ir addresses and
  the catalogue's Iranian services (Aparat) now start on the
  user's own connection in every mode, with no tunnel in
  between, for speed. Only when the direct attempt actually
  fails does the app try its separate connection as a fallback;
  a failure on an Iranian address is never hidden by a silent
  reroute, and the fallback is a visible retry like any other.
  One leak the live check caught and this version closes:
  plain file downloads used to start through the app's web
  session even for these hosts, and the session's connection
  follows the tunnel - an Iranian file could sit at 0% on the
  tunnel while its direct route was wide open. A download
  whose route is pinned (these hosts, or the user's
  own-connection mode) now starts on the plain downloaders,
  direct.
- **The YouTube page is radically simpler.** The duplicate
  Search and Playlists buttons are gone (search stays, above
  the link box, and a playlist link still opens its list through
  the normal preview), along with the status lines that belonged
  to them. What remains, in order: the service head, search
  (YouTube only), the link box, the service's folder row, and
  the sign-in row. The other service pages were checked against
  the same standard.

### Fixed

- **A download can no longer be reported complete when it is
  not.** Four separate holes let that happen, and all four are
  closed. The session download (the path signed-in course files
  take) never compared what arrived against the size the server
  announced, and never checked where a resumed answer actually
  started: a connection that closed early produced a short file
  wearing a complete badge, and an answer starting at the wrong
  byte would have been stitched onto the partial. It now checks
  the start of every resumed answer and the exact final size,
  and anything short stays resumable and resumes. The yt-dlp
  engine trusted the exit code alone: it also exits 0 when it
  finds a file already sitting at the destination, even a
  truncated one from an earlier cut, and when a merge produces
  a short or track-less output. A run's output is now verified
  before completion: every part against the size the run itself
  reported, a merged file against its parts and, with the
  bundled ffprobe, for real streams, a plausible duration, and
  the sound track its parts promised; a file the run merely
  found is deleted when it fails, so the retry downloads it
  fresh instead of finding it again. The plain fallback
  downloader counted progress in rounded kilobytes with no
  final check and no handling for a cut stream; it counts exact
  bytes now and checks them at the end. A failed check is an
  ordinary retryable error everywhere: the job resumes, it
  never completes.
- **The academy scan still missed files on the real pages.**
  The fixture said 22 of 22; the owner's real laboratory page
  showed 20. Four remaining miss classes are fixed. Files
  served through token or webservice pluginfile addresses
  (their paths do not start with the plain pluginfile segment)
  were dropped when their extension was unlisted. Activities
  living on the academy's second site were never followed,
  because followed links had to stay on the page's own host;
  followed addresses are now checked against the built-in
  filter before fetching and again where they land. A resource
  activity whose own page names no file (the file is served at
  the activity address itself) now contributes the activity,
  named by its link text, instead of vanishing. And the follow
  phase itself could run out of time: follows ran one by one
  under a flat per-attempt cap, so later activities on a long
  course page were never reached; they now run four at a time,
  the follow list holds 80, and the last connection attempt may
  spend the scan's whole remaining budget. A 22-file course
  page mixing every one of these classes scans to exactly 22
  as a regression test.

## [6.0.0] - 2026-11-23

The measured release. The app's site list now carries the verdict
of the full test of 2026-11-22 (1711 extractors, 3573 public test
URLs, plus the logged retest of the 316 download failures), and
that same evidence now drives how every link connects: sites
proven on the user's own connection never take the tunnel detour
again. On top of the measured catalogue and routing, downloads
resume instead of restarting when a connection drops, a course
folder scan bug that hid most of a folder's files is fixed, and
Settings gains one plain connection choice: automatic, my own
connection, or the app's own separate connection.

### Added

- **A connection choice in Settings.** One control, three plain
  options, in all seven languages: Automatic (the app decides,
  as before), My own connection (everything runs on the user's
  own connection; the app's separate connection is never used),
  and The app's own connection (everything the app does -
  downloads, page scans, sign-in windows - travels the app's
  own separate route, and never falls back to the user's
  connection when that route is down). The mode now also drives
  the page-scan session, which it never did before, and the
  forced mode actually forces: the engine compared the stored
  setting against a value the settings channel never writes,
  so picking the app's connection used to behave like Automatic
  on an unfiltered network.
- **Measured routing.** The full test recorded how each proven
  download actually travelled; that record is now part of the
  app's site data (463 sites direct, 5 tunnel-only). A site
  proven on the user's own connection is pinned direct - no
  tunnel detour, no tunnel wait. Iranian hosts (.ir) are direct
  by rule. A site that only downloaded through the app's
  separate connection is pinned to it. The five platforms and
  Google Play keep their existing smart route (their routing is
  part of their account and bot-wall handling), and unmeasured
  sites keep the smart default.

### Changed

- **The site list is now measured, not listed.** Each site
  carries one of seven measured tiers (proven, fetch-verified,
  login-required, geo-locked, dead content, broken, untested),
  generated from the full-test truth table. The site page opens
  only for the proven, fetch-verified and login-required tiers
  (662 sites); measured-broken, dead-content, geo-locked and
  untested sites (491) leave the catalogue. The site page now
  says plainly, in all seven languages, whether downloads from
  that site were tested and work, whether the site only reads
  fine, or whether a sign-in is needed. Sites the app resolves
  itself (Aparat's own API) show no measured claim.
- **The download engine never forces the worst format.** The
  logged retest showed 87 of the 316 download failures were the
  test forcing `-f worst`: 97 of the 99 cases that now download
  do so only with the app's normal format selection. Nothing
  changes in the app here - this release records the finding
  with a regression test so the forced-worst mistake cannot
  come back.

### Fixed

- **Four adult extractors had slipped into the measured data.**
  The full test's case list accidentally included FourTube,
  RedGifsSearch and RedGifsUser (plus the RedGifs site itself);
  the catalogue generator now drops every key the app's own
  adult blocklists cover, so no adult site can enter the site
  list through measured data. The app itself always refused
  these sites; only the generated table could have shown them.

- **A course folder showed 8 of its 22 files.** Two separate
  mechanisms ate the rest. On the folder page itself, the scan
  only kept files whose extensions it already knew; a Moodle
  pluginfile address is a file by construction, so an unknown
  extension there (the lab's .pcap captures, .ova images, .log
  files) is now kept as a plain file instead of dropped. On
  listing pages, the activity-follow list was capped twice -
  12 in the parser, then sliced to 8 by the caller; the caps
  are now one honest 40, and page and assignment activities
  are followed alongside resource and folder ones. A fixture
  of the owner's folder (22 files: 8 known types, 14 lab
  types) is a regression test.
- **A dropped connection restarted course downloads from
  zero - and a second drop killed them.** The web-session
  download (the path signed-in course files take) retried once
  and deleted the partial first. Now every download path keeps
  its partial and resumes from the exact byte it stopped at,
  and a network cut is retried without an attempt cap - with
  a growing pause - until the file lands or the user cancels:
  a 2 GB file cut five times finishes; a file that is gone
  (404/410) or a refused sign-in still fails at once, with its
  message. The engines' own retries were raised to match
  (yt-dlp retries 5, fragment retries 10, curl retries 5,
  aria2 8 tries), the queue re-queues network-failed jobs the
  same uncapped way, and an interrupted download's record now
  survives closing the app: reopen it and the job is back in
  the queue, resuming the partial on disk.
- **Downloads run at the link's full speed more often.**
  Measured-direct sites skip the tunnel entirely (above);
  HLS/DASH downloads fetch 16 fragments at once (was 12);
  plain HTTP downloads read in 10 MB chunks; aria2 keeps its
  16 connections on the direct route.

### Not changed (verified, not assumed)

- **The WinError 2 / .part live cluster is a test-harness
  artifact, not an app bug.** The harness ran the bundled
  yt-dlp.exe directly, without `--ffmpeg-location`, so HLS
  live downloads failed with "ffmpeg could not be found" and
  then "[WinError 2] ... .part". The app always passes
  `--ffmpeg-location` when the bundled ffmpeg exists (its one
  download spawn, verified at runtime), and the packaged build
  carries ffmpeg (gated by the predist vendor check). The same
  live URL was run both ways on the PC: without the flag it
  fails with the exact cluster error; with the flag it downloads
  (27 MB in 45 seconds). No code change, and a regression test
  pins the flag.
- **No `--geo-bypass`.** The geo deep-dive proved it fixes 0 of
  52 geo-locked links: sites check the real exit IP, not the
  header. Geo-locked sites simply leave the catalogue.
- **No nightly yt-dlp.** It rescued only 8 of 1711 extractors
  in the full test. The bundled 2026.10.26 stays.

## [5.0.4] - 2026-11-20

The team-review release: after 5.0.3 passed the suite, six
independent reviewers went through the whole app territory by
territory (download engines and queue, page scan and sign-in,
providers/routing/tunnel, renderer and languages, main process
and IPC, packaging and tests). No critical (P0) findings; ten
major (P1) findings and dozens of smaller ones - all fixed here,
each with regression tests. (5.0.3 was built internally and
folded into this release before anything shipped.)

### Fixed

- **Cancelling a download is final.** The yt-dlp retry ladder
  could respawn a cancelled job (it finished and showed as
  "done"), and every cancel was followed by a spurious failure
  state. All engines now stay silent after a cancel, and the
  subtitle pass - previously an untracked child that could wedge
  a queue slot forever and survive quitting the app - is tracked,
  time-bounded, drained and killed with its job.
- **Three adult sites in the app's own catalogue were not
  blocked** (RedGIFs, 4Tube, Fux). The blocklist is 128 domains,
  and downloads/scan renders now re-check the address after
  redirects as well as before them.
- **The scan no longer dies on shield pages.** A 401/403/503 or
  non-HTML answer (login walls, anti-bot shields) used to fail
  the scan outright; it now falls through to the rendered scan
  those pages were the reason for. And a page the network cannot
  reach at all is reported as a failed scan, not as "no files
  here": the browser's own error page no longer poses as the
  scanned page. The interface's own blocklist check could also
  be fooled by a trailing dot (pornhub.com.) even though the app
  itself always refused the site: a same-named helper in a
  sibling script silently replaced the blocklist's host parser
  inside the page - the helpers now carry private names, with a
  regression test replaying the page's real script order.
  An empty link field in a right-to-left language now shows
  its placeholder on the right like every other field; the
  field itself still turns left-to-right the moment a link
  is typed or pasted into it.
- **A disk error mid-download cannot crash the app.** The web
  download loop now watches its write stream from the first
  byte; a full disk ends the job with an error instead of an
  uncaught exception in the main process.
- **Sign-in automation respects more kinds of human checks.**
  Text/image captchas (including the "security code" fields
  common on local LMS sites) now count as challenges: the app
  fills the remembered pair but never submits past one.
- **A slow preview cannot overwrite a newer one.** The detail
  fetch has the same sequence guard the scan already had, plus
  the elapsed clock and cancel button the scan page got in 5.0.
- **Closing the app with the scan sign-in window open quits
  fully** - no ghost process holding the tunnel and downloads.
- **The Instagram session is encrypted at rest** with the OS
  key store (like the remembered scan passwords), and credential
  material no longer crosses the generic settings channel at
  all: the renderer gets host names and booleans, never values.
- **Path handlers are confined to the downloads folder** with a
  real boundary check (a sibling folder sharing the name prefix
  no longer passes), and "open" never launches an executable.
- **A build cannot silently ship without its engines.** A
  vendor guard runs before every packaging: yt-dlp, ffmpeg,
  ffprobe, aria2 and the tunnel core must be present, plausibly
  sized and real executables; the binary fetcher verifies
  yt-dlp against its published checksums and fails on HTTP
  errors instead of saving error pages as executables.
- **The packaged app icon actually applies** to the window and
  splash (it was loaded from a path outside the shipped file
  set and silently came up empty).
- **Renderer correctness pass:** failed searches clear their
  skeleton cards; "reset settings" says what it did and the UI
  actually restarts on the defaults; a live language switch
  repaints the platform header and keeps the site page's own
  title; empty "download selected" clicks answer instead of
  going dead; duplicate adds say "already in queue" once;
  repeated toasts coalesce (a 100-file download no longer stacks
  100 toasts); the batch-paste failure hint describes what the
  app really does, in all 7 languages; GitHub and Spotify tiles
  have bundled icons; Pinterest lookalike domains no longer
  receive the saved Pinterest sign-in.
- **Engine hardening:** stall watchdogs no longer kill healthy
  long post-processing; aria2 downloads stage to a partial file
  and resume; curl resumes and reports progress; the tunnel's
  identity-retry can no longer orphan its replacement process;
  queue "move up" really swaps.

## [5.0.3] - 2026-11-20

The fix release from the v5.0.1 stress campaign: a bot-walled
YouTube video's preview could spin indefinitely, an adversarial
fuzz pass found eighteen real defects, and the owner reported
three interface faults. (5.0.2 was built internally and folded
into this release before anything shipped.)

### Fixed

- **Video info fetches are time-bounded.** The player-client
  rotation behind a preview now runs against a 150-second total
  budget (each attempt gets the remaining time, capped at 90 s),
  a second network route is no longer tried after a bot-wall
  answer, and the bot wall itself - with its "sign in to confirm"
  guidance - reaches the user instead of a bare failure after a
  long spinner. The playlist probe no longer runs after a
  bot-walled info fetch either.
- **The brand mark IS the app icon.** The sidebar and About
  pages show the packaged icon image itself, not a redrawn
  lookalike.
- **The Reddit tile's icon loads.** The bundled icon was keyed
  by the extractor's canonical domain (redditmedia.com) while
  lookups ask for the public host (reddit.com); the lookup now
  resolves the alias from the site audit table before falling
  back to the network.
- **Toasts sit on the right.** They were anchored with a logical
  inline-end offset, which put them on the left in right-to-left
  languages; they now anchor to the physical right everywhere.
- **The adult blocklist cannot be walked past with a trailing
  dot.** pornhub.com. is the same host as pornhub.com to every
  resolver; host normalization now strips the dot before the
  blocklist (and provider) matching.
- **A scalar settings file no longer bricks the app.** A
  settings.json holding valid JSON that is not an object (null,
  a number, a string, an array) resets to defaults instead of
  throwing on every read, and writes to it are no longer
  silently lost.
- **File names are Windows-legal.** Reserved device names
  (CON, PRN, AUX, NUL, COM1-9, LPT1-9) are prefixed, trailing
  dots and spaces are trimmed, control characters are replaced,
  and names are capped at 255 characters with the extension
  kept.
- **Same-name downloads no longer overwrite each other.** A
  direct download whose name is already taken by a complete
  file lands as "name (2)", "name (3)"...; a lone partial file
  still resumes under its own name.
- **Credentials no longer leak through scans.** Addresses with
  embedded user:password@ are stripped in scan results, in
  relative-link resolution, and in the "sign in via another
  site" address.
- **Persian punctuation no longer glues to pasted links.** A
  Persian comma, semicolon or question mark at the end of a
  pasted URL is treated as sentence punctuation, not as part
  of the address.
- **A scanned file's display name cannot carry a path.** An
  encoded ../ segment in a file name renders as inert text,
  never as separators.

## [5.0.1] - 2026-11-20

The app is renamed, and the site-download path is rebuilt around the
app's own browser session. This round came out of the owner's test of
v4.9.0: downloads from sites - above all from his logged-in academy
(LMS) account - mostly failed, the platform pages and their settings
were cluttered, and quality was a per-platform setting instead of a
per-download choice. Settings, sign-ins and the download folder carry
over from earlier versions unchanged.

### Changed

- **The app is called Kamand now**, with a new icon. The name shows
  everywhere the product presents itself: window, installer, About.
- **Site downloads ride the in-app browser session first.** A file a
  page scan found is fetched through the same signed-in browser
  session that scanned the page, and only falls back to the plain
  download engines when that cannot serve it - a page the app can
  see no longer downloads as the site's challenge HTML.
- **Quality is chosen per download, not per platform.** The
  per-platform quality cap and its memory are gone; every download
  preview and every playlist picker asks for that content's quality
  and starts at the best.
- **Platform pages are radically simpler.** The connection/account
  card is deleted; what remains is one slim sign-in row on the
  platforms that offer an in-app login, showing the sign-in state
  and one button.

### Added

- **Page scan waits through protection transfer pages.** Some sites
  first serve a JavaScript "transferring to the website" page and
  only then the real page; the scan used to read the transfer page
  and report nothing. It now waits for the real page to arrive.
- **One bounded budget for a whole scan** (120 s, shared by every
  route the scan tries), a visible elapsed clock, and a Cancel
  button that actually stops the scan - a scan can no longer look
  like a hang for minutes.
- **The site login window closes itself.** When a scan or a
  platform page offers "Log in on the site", the login window now
  notices on its own that the sign-in landed and closes; after a
  scan's login, the rescan follows automatically instead of waiting
  for the user to close the window by hand.
- **Sign-in can live on another site.** Some sites take their files
  behind a login that only exists on a sister site (an academy's
  course player behind its LMS portal, for example). The scan's
  login offer now has a "Sign-in happens on another site?" route:
  name the sign-in site once and the login window opens there; the
  app waits through the handoff back to the scanned site before it
  closes the window, and remembers the pairing, so later scans open
  the sign-in site directly.
- **Remembered sign-ins.** A successful manual sign-in is
  remembered for that sign-in site - the password only as an
  OS-encrypted value - and later scans sign in by themselves: the
  window opens, the form fills and submits on its own, and the
  scan continues. A saved sign-in can be forgotten from the same
  login offer. If a site shows a
  human-verification challenge, the app fills the form but does
  not submit; the user passes the challenge and the app finishes
  the sign-in alone.

### Fixed

- **A login page's own images no longer suppress the login offer.**
  A signed-out LMS front page was scanned, its logo counted as the
  page's one downloadable file, and the in-app login was never
  offered. A login page whose only finds are its own images now
  offers the login.
- **Scan results drop site-chrome images** (favicons, theme and
  modal artwork) and **LMS activity items are named by the title
  the course page itself gives them**, instead of six identical
  `view.php` rows.
- **A single activity page no longer drags in its neighbours.**
  Scanning one LMS activity used to follow the page's own
  navigation links into every sibling activity and list their
  files too; a leaf activity page now returns only its own files.
  Course and folder pages still expand into their activities.
- **The app quits cleanly.** A stale reference left by the
  clipboard-catcher removal made the quit handler throw before it
  cleaned up, orphaning download processes and the tunnel core on
  every exit.
- **Legacy download engines have timeouts.** The curl engine gained
  a connect timeout and a total cap, aria2 gained connect and
  session timeouts, and a session download that trickles below a
  minimum rate is aborted instead of hanging forever. A file whose
  final rename fails is reported as failed, not "Done".

### Removed

- **The clipboard link catcher** - the watcher that polled the
  clipboard and offered copied links in a toast, its Settings
  toggle and its messages. Pasting links into the app's own input
  field, including several at once, is unchanged.

## [4.8.0] - 2026-11-19

- Tagged build (v4.8.0); no separate notes were kept at the time.

## [4.7.0] - 2026-11-18

- Tagged build (v4.7.0); no separate notes were kept at the time.
  Home grid pruned to genuinely mainstream services.

## [4.6.0] - 2026-11-16

From the owner's test of v4.5.0: Home should open on the services
people actually use instead of a thousand-tile directory, the
download manager's useful parts belong in the core rather than in
Settings, and a web page's files should be downloadable the way
IDM grabs them.

### Added

- **Page scan.** Paste the address of any web page and the app
  lists the downloadable files on it - videos, audio, streams and
  documents, whether linked, embedded in media tags or referenced
  from the page's scripts. Any one file, a selection, or all of
  them at once can be queued; a bulk grab lands in one folder named
  after the page.
- **Popular services.** Home now shows one curated grid of 24
  services: the six dedicated platforms (YouTube, Instagram,
  TikTok, Pinterest, X, Google Play) plus GitHub, Spotify, Apple
  Music, LinkedIn, Facebook, Vimeo, Twitch, SoundCloud, Aparat,
  Telegram, Reddit, Dailymotion, Bilibili, VK, Internet Archive,
  Bandcamp, Rumble and Streamable. Every tile opens that service's
  own section.
- **A plain answer for unsupported links.** A pasted link from a
  site the engine does not know now says so directly, with a
  button to message the developer about adding the service -
  instead of a generic failure.

### Changed

- **The sites directory is gone from Home (visually only).** Link
  support is exactly as wide as before: a link from any site the
  engine knows still opens that site's own page for the download.
  Only the thousand-tile grid is removed.
- **Download management lives in the core now.** Up to 3 downloads
  run at once, always at full speed, and a failed download retries
  itself up to 2 times - fixed policy, no knobs.

### Removed

- **The download scheduler** and the Settings fields for
  concurrency, speed limit and auto-retry. They were settings for
  their own sake; the behaviour above replaces them.

## [4.5.0] - 2026-11-11

From the owner's test of v4.4.0: directory icons still missing for
half the sites, History empty again, Settings personalization
unwanted, the per-site pages cramped and bare, and the clipboard
toast's button floating far from its text.

### Fixed

- **Directory icons, at the root.** The directory was built from
  yt-dlp extractor names and each site's domain was guessed from
  its name (name + ".com") - half the guesses pointed at parked or
  nonexistent hosts, so no icon could ever load for them. Every
  entry now carries its REAL domain, extracted from the matching
  extractor's own URL patterns and test URLs (audit of the full
  extractor set, with hand-checked overrides for brand hosts), and
  the packaging harvest bundles icons for those real domains.
- **History can no longer be wiped by settings.** History lived
  inside settings.json; a configuration reset (or a torn write of
  that whole file) took it with everything else. It now lives in
  its own store (`history.json`, atomic writes, legacy data
  migrated on first read), and the settings store itself writes
  atomically too, so a crash mid-write cannot silently reset the
  whole configuration anymore.
- **Clipboard toast button** hugs its label again (the label no
  longer stretches the toast and pushes the button to the far end).

### Removed

- **Settings personalization** (accent presets, density, start
  page, Home section toggles, list thumbnail size) - removed at
  the owner's order; the app keeps its built-in accent and rhythm
  and always starts on Home.
- **45 directory entries that are not sites**: yt-dlp-internal
  test extractors, embed/player technology and B2B platforms with
  no public destination site. Downloads through their URLs still
  work via the generic extractor; the directory now lists 1,167
  real sites, every one with a verified domain.

### Changed

- **Connection cards rebuilt roomy.** The cramped fieldset on
  platform pages is now a spaced card with a header row; site
  pages (which had nothing but the link box) get the same card.
- **The live route is stated plainly on every connection card**:
  a badge and a sentence say whether the app is currently going
  through your own connection or through Aether.
- **Site pages show the site's real address** and carry an
  "Open site" button that opens it in the browser.
- **Settings shows the app data location** (read-only, with an
  open-folder button) - visible, never editable.

## [4.4.0] - 2026-11-11

From the owner's test of v4.3.0: platform connection was still
confusing, the global subtitle/thumbnail settings did not belong
in Settings, and Library/History rows and directory icons still
did not show images in real use.

### Changed

- **Platform connection is two states now.** Each platform page
  shows exactly «Normal» (no account, no session) and «With my
  account» (the in-app login), plus one plain status line about
  the current connection. The route choice (auto/direct/tunnel)
  and the VPN notice are gone - routing is the app's own decision
  again (built-in defaults: the app decides; Aparat direct). The
  older browser-session / cookies-file methods remain available
  inside a collapsed «Advanced methods» block, and a setup stored
  by an earlier version keeps working.
- **No global subtitle/thumbnail settings.** The Settings section
  is removed. Subtitle language and placement are chosen in the
  download preview, and only when the content actually offers
  subtitles; the thumbnail file is always written next to the
  video. Stored global values are ignored.

### Fixed

- **Library and History thumbnails in real use.** Rows only had
  an image when a same-stem thumbnail file happened to sit next
  to the media. Now a video without one gets a frame grabbed from
  the video itself with the bundled ffmpeg (cached), so every
  local video shows a real image. The History folder lookup also
  stopped requiring the image stem to equal the folder name
  exactly - yt-dlp truncates file stems, which silently broke it
  (the owner's own downloads included).
- **Directory icons offline.** A subdomain without a bundled icon
  now falls back to its parent domain's bundled icon before any
  network fetch is attempted.

## [4.3.0] - 2026-11-10

Two changes, both ordered by the owner: Google Play downloads had
to actually work, and every site in the directory had to show its
real logo.

### Fixed

- **Google Play downloads never worked from the owner's network.**
  The v4.1 card pointed at APKPure's mirror, which refuses every
  exit available there (diagnosed byte-identically in v4.1). The
  mirror path is gone. The app now speaks the real Google Play
  protocol itself: an anonymous session is minted on demand (the
  Aurora Store project's public dispenser; no account, no
  credentials), then details, purchase and delivery run over
  Google's own FDFE endpoints, and the files Play serves - the
  base APK plus split APKs and OBB / asset packs when the app has
  them - download through the app's normal engine and routing.
  Every landed file is verified against the checksum Play
  declares for it; a mismatch deletes the file and says so.
  Paid apps, removed apps and apps Play will not serve to this
  kind of device each get their own plain-language answer in all
  7 languages, and multi-part apps land together in one folder.

### Added

- **Bundled site icons for the whole directory.** The site's own
  icon used to be fetched live per tile, so on a filtered or slow
  connection the directory was a wall of letter marks. Icons are
  now harvested once at packaging time (the site's own files,
  then Google's favicon service, then DuckDuckGo), validated as
  real images - favicon services' generic globe placeholders are
  detected and rejected - downscaled, and bundled with the app:
  629 of the 1,212 directory sites ship with their real logo
  (3.2 MB total). Most of the rest are extractor variant names
  whose derived host is a parked domain or no real service at
  all - a letter mark is the honest icon for those. Tiles without
  a harvested icon keep the live chain, and the letter mark
  remains only as the last resort.

## [4.2.0] - 2026-11-10

From the owner's hands-on test of v4.1.0, under one design directive:
the app absorbs all connection technicality itself - the user is
assumed to be able to do nothing technical. Defaults work with zero
configuration, technical options survive only as demoted advanced
paths, and primary-flow copy avoids jargon in all 7 languages.

### Fixed

- **History thumbnails disappeared again (regression).** The chain
  was byte-identical to v4.0.0; the failure was fragility, not new
  code. A history row's local-folder thumbnail swap was one-way: if
  the local file failed to load, the error handler deleted the img
  and discarded the working remote thumbnail with it, and a remote
  thumbnail that failed before the tunnel came up was likewise
  deleted permanently. The swap is now a fallback chain - the remote
  URL stays on the img as a fallback source and is tried once before
  giving up - and history re-renders once when the tunnel comes up.
- **Account rows for other modes showed through** on platform pages:
  `.field`'s `display:grid` silently overrode the `hidden`
  attribute. `[hidden]` now always wins.

### Added

- **Instagram in-app login.** The Instagram page's account card
  leads with "Log in in the app": a dedicated app window opens
  Instagram's own login page in its own persistent session; the user
  types the password there (the app never sees or stores it), and
  afterwards the app reads the session cookies from that window -
  the same plumbing the cookies-file session feeds. Logged-in /
  logged-out states and a Logout that clears the window's session
  are on the card; a verification step from Instagram is surfaced in
  plain words with the window left open to finish it. The cookies
  file remains as a demoted "advanced" alternative.
- **In-app login on every restricted platform.** The same login
  leads the account card on YouTube, TikTok, X and Pinterest too -
  each with its own window on the platform's own login page and its
  own persistent session. For these, the app turns the window's
  session into the cookies the download engine reads, regenerated
  automatically when the session changes, so downloads, listings
  and search run signed-in with no file to prepare by hand. The
  cookies file remains the demoted advanced alternative everywhere.
- **Google Play platform page.** Play joins the registry as a real
  platform: a tile in Home's "Popular platforms" strip and its own
  page carrying the existing APK card flow, with per-platform
  routing under the `play` id. Pasting a Play link on Home works as
  before. (The APKPure mirror itself is unchanged.)
- **Personalization (Settings > Appearance).** Accent colour presets
  driving the design system's accent variables, interface density
  (comfortable / compact), default start page, list thumbnail size
  (small / medium / large), and Home section toggles for the
  platforms strip and the sites directory - all persisted and
  applied live.
- **Library note** explaining the page only lists files currently
  present in the downloads folder.
- **Bundled platform logos.** The six platform marks are local SVG
  assets (Simple Icons, CC0) - the Home strip and platform headers
  no longer depend on the network for logos.

### Changed

- **Settings redesigned** into designed, aligned sections: General,
  Downloads, Subtitles & Thumbnail, Appearance & Personalization,
  About. (The only pre-v4.1 control not present is the global
  account card - removed deliberately in v4.1; accounts are
  per-platform.)
- **The Home merged box's button says "Go"** (it doubles as search
  and fetch now); platform and site fetch buttons are unchanged.
- **Platform pages redesigned:** the header carries the platform's
  bundled logo; YouTube search sits at the top of its page; the
  stray "Explore platforms" block at the bottom of platform pages is
  removed - exploration belongs to Home's directory.
- **Inputs follow the UI direction:** in RTL languages every text
  input is right-to-left with a right-aligned placeholder, from one
  central rule (monospace, link, time and number fields keep LTR).
- **The routing option "Automatic" is framed as "the app decides"**
  in all 7 languages, and the Instagram sign-in message names the
  Login button instead of any file.

### Removed

- **All global connection UI** (owner's order): the topbar
  connection chip, the Diagnostics page, and the Settings network
  card. Connection now lives only in each platform page's Connection
  card, which gains a live state line - the effective route for that
  platform right now (direct, or the helper route and whether it is
  up). The tunnel engine itself is unchanged.

## [4.1.0] - 2026-11-09

A second pass over the v4.0 layout, from the owner's hands-on test:
the sidebar loses two entries, Home gets one input and a row of real
platform logos, Settings rows align, and both account access and the
connection route become per-platform settings with no global layer.

### Changed

- **Home has ONE input.** The link box and the separate sites search
  box are merged: URL-looking text fetches as before (a bare domain
  works too), anything else live-filters the sites grid, and URL text
  never re-renders the grid. Pasting several links opens the first
  and enqueues the rest (see Added).
- **The sidebar is shorter.** The Search & Explore entry is gone -
  YouTube search (and the explore cards) now live inside the YouTube
  platform page. The Platforms group is gone too: the five platforms
  are large tiles with their real logos in a "Popular platforms"
  strip on Home, above the directory.
- **Account access is per platform, only.** The Settings account
  card and the 'inherit' mode are removed; every platform page keeps
  its own card (off / browser session / cookies.txt, default off),
  and directory sites get no account options at all. Stored v4.0
  'inherit' entries resolve to 'off'; the old global account setting
  is no longer read.
- **Settings rows align.** Every settings-style field is one grid
  row - a fixed label column and a flexible control column - so
  labels sit next to their controls in RTL and LTR alike, the
  downloads-folder path truncates on its row, and the clipboard
  option's checkbox and description sit with their label.

### Added

- **Per-platform connection route.** Each platform page has a
  Connection card: Automatic (the long-standing geo behaviour),
  Direct (never the tunnel) or Always via tunnel. Aparat defaults to
  Direct - it is an Iranian service and the tunnel is a detour for
  it. A platform pinned to the tunnel never takes the geo-block
  direct retry.
- **VPN heads-up.** When a platform's route is Direct but a system
  proxy/VPN is detected (checked once per platform per session, in
  the main process), the platform page shows a quiet inline notice
  that turning it off gives a faster, cleaner connection. It is
  never a modal and dismisses for the session.
- **Google Play links download the APK.** Pasting a
  play.google.com app link opens an app card (name and icon from the
  store page) with a Download APK action. The APK is served by
  APKPure's mirror - the card says so, plainly: latest version only,
  one merged APK, not a file from Google.
- **Instagram through its private API.** Posts, reels, stories and
  profile pictures are read through Instagram's api/v1 (the method
  the reference Telegram bot uses), so photo posts and FULL
  carousels - every slide, images and videos - download, into the
  post's own folder. The session comes from the Instagram platform's
  account (cookies file); without one, Instagram's refusal is shown
  as an account-needed message, not a generic failure. Highlights
  are not covered - the reference bot does not resolve them either.
- **GitHub release picker.** A github.com release link (a tagged
  release or the latest) lists its assets with names and sizes via
  the public API; each asset downloads as a file. Private
  repositories answer anonymously with "not found", and the app
  says exactly that.
- **Multi-link paste.** Pasting several links into the Home input
  opens the first and enqueues the rest with the default format
  settings - playlists expand, direct files download as files, and
  a link that fails becomes a failed queue row with its error
  instead of vanishing.
- **A size on every quality.** Format rows now always show a size:
  the real filesize when the extractor reports one, its
  approximation when it doesn't, else a bitrate x duration estimate
  prefixed with '~'.
- **YouTube bot-wall rotation.** When YouTube answers with its
  "sign in to confirm you're not a bot" wall, the fetch or download
  retries through the tv, ios and web_safari player clients before
  giving up. Account cookies disable rotation - they take
  precedence over client tricks.
- **Copy direct link.** The detail page can copy the signed stream
  URL of the selected format to the clipboard; the confirmation
  notes the link is signed and expires.
- **Download scheduler.** Settings > Downloads can hold the queue
  until a chosen time ("Start downloads at"); jobs stay queued, the
  Queue header counts down, and downloads start on their own when
  the time comes. A time that already passed today means tomorrow.
- **Auto-retry.** Settings > Downloads sets how many times (0-3) a
  failed download re-queues itself, with a short growing pause and
  the attempt number on the queue row. Cancelled downloads never
  retry.

### Fixed

- **Loaded favicons replace the letter mark.** A site tile whose
  real favicon had loaded kept the big site letters behind it, and
  transparent favicons showed both at once. The letters now hide the
  moment the icon lands, on directory tiles, the site page header
  and the Home platform strip alike.

## [4.0.0] - 2026-11-09

A restructure from the owner's hands-on test of v3.3.0, plus a
download-speed pass and the feature layer the big Telegram downloader
bots advertise: platforms move into the sidebar, account access
becomes per-platform, downloads accelerate through aria2c, and
Spotify, Apple Music, Aparat and direct file links all work.

### Changed

- **Platforms live in the sidebar now.** The Platforms overview page
  is gone; YouTube, Pinterest, Instagram, TikTok and X are direct
  sidebar entries, each opening its own page as before.
- **Home is the directory, only the directory.** The Recent section
  no longer sits on Home (a long history could bury the sites grid);
  a small History button links to the History page instead.
- **Account access is per platform.** Every platform page carries its
  own account card (inherit the global default, off, browser session
  or cookies.txt), because the right choice differs per site. The
  Settings card remains as the global default.
- **Theme buttons are icons now.** Sun, moon and monitor glyphs
  replace the three look-alike circle characters, so the system
  theme no longer looks identical to dark.
- **Site icons come from the sites themselves.** Tiles try the
  site's own favicon.ico first and DuckDuckGo's icon service second;
  the old order showed DDG's generic placeholder disc for sites it
  does not know, and its error page painted an ugly white box.

### Added

- **aria2c acceleration.** On the direct route, transfers run through
  the bundled aria2c (16 connections per file) as yt-dlp's external
  downloader, with an automatic one-time fallback to the native
  downloader if an aria2c run fails. Proxied (tunnel) transfers stay
  native, because aria2c has no SOCKS support, and gain
  `--concurrent-fragments 12` for DASH/HLS streams.
- **Spotify and Apple Music links.** Both services are DRM-locked
  with no direct download; the app reads the track title and artist
  from public metadata, finds the same track on YouTube, and offers
  it for download (audio included).
- **Aparat works again.** yt-dlp's Aparat extractor is broken against
  Aparat's current pages, so Aparat watch links are resolved through
  Aparat's own JSON API: real title, poster and quality ladder of
  direct files.
- **Direct file links.** A link that names a non-media file (.zip,
  .pdf, .apk, .torrent, .exe, fonts, documents and more) downloads
  as a plain file into the downloads folder and shows in the library,
  instead of failing as an unsupported media page.
- **Clipboard link catcher (opt-in, off by default).** When enabled
  in Settings, copying a link shows a toast with a Fetch button.
  Nothing is fetched or downloaded without the click.
- **Convert to GIF.** A library action turns a downloaded video into
  an animated GIF (first 15 seconds, 480 px wide) with the bundled
  ffmpeg, next to the original.

### Fixed

- **Library thumbnails.** Library rows rendered no thumbnails at all;
  they now show the same-stem image stored next to each file, and the
  file kinds cover direct downloads too.
- **History thumbnails went blank over time.** Rows now prefer the
  thumbnail file inside the video's own folder and keep the stored
  remote URL only as a fallback (signed CDN links expire).
- **Local thumbnail URLs are built correctly.** File URLs are encoded
  per path segment (download folders contain spaces and [id]
  brackets), and the page CSP allows local thumbnails.

## [3.3.0] - 2026-11-07

A third revision from the owner's hands-on test: the sites directory
shows main sites only with their real icons and no adult entries, the
standalone New Download and Playlists pages are folded into each
platform's own page, and subtitles stop being able to kill a download.

### Changed

- **The Home sites directory lists main sites only.** yt-dlp's raw
  extractor list (1,755 entries) folds every "site:variant" entry into
  its main site and drops the entries yt-dlp itself marks broken:
  1,212 main sites remain. Tiles now carry the site's real favicon
  (letter mark as fallback). Recent downloads moved above the
  directory, so history is visible without scrolling past it.
- **No more New Download or Playlists & Profiles pages.** Everything
  they did now lives where it belongs: pasting a link on Home, on a
  platform page or on a site page opens the detail page directly, and
  each platform page carries its own listing loader for playlists,
  channels, profiles and boards.
- **The subtitle picker speaks plainly.** Languages are shown by their
  real names in the current UI language (the engine's list was baked
  in Persian), manual tracks and auto-generated captions sit in
  separate labelled groups, each sorted by name.

### Fixed

- **Adult sites in the directory.** The raw extractor list includes
  adult services; they are now filtered out of the directory entirely
  (exact names, sub-extractors and whole families), and the audit also
  added their hosts (cam4.com, rule34video.com, pornbox.com and more)
  to the always-on download blocklist.
- **A subtitle 429 no longer fails the download.** Subtitles are
  fetched as their own step after the media lands; a rate-limited
  pass is retried once after a pause, and any remaining failure only
  warns - the finished video is never marked failed over captions.

## [3.2.0] - 2026-11-07

A second revision from the owner's hands-on test of 3.1.0: the queue and
the progress bar are rebuilt to behave the way a download manager
should, the home page becomes the full sites directory, and downloads
are organised one folder per video.

### Fixed

- **The queue never formed.** The renderer's pump could be re-entered
  while a spawn was in flight and hand the same jobs out again, so the
  concurrency cap leaked and everything started at once. The pump is
  now guarded and marks its whole batch before the first await; the
  engine also refuses to run one job id twice at the same time. Queued
  rows show their place in line, and Pause all / Resume all sit next to
  Clear completed.
- **The progress bar ran backwards.** yt-dlp reports a per-file
  percentage, so the bar restarted when the audio part of a download
  began. Progress is now aggregated across all of a job's files,
  weighted by their sizes, and never decreases within a run.
- **Top bar and narrow-window layout.** The network chip is a one-line
  pill (the IP moved to its tooltip and the Diagnostics page), the
  seven-button language segment is a compact select, and the collapsed
  sidebar rail no longer leaks its brand text and group labels into
  the topbar corner.

### Changed

- **Home is the sites directory.** Every supported site (1,700+, read
  live from yt-dlp) is a searchable icon tile on the home page; a tile
  opens the site's own page with a paste box (in-app search for
  YouTube, and a link to the dedicated section for the five main
  platforms). The separate Sites page is gone.
- **One folder per video.** Each download lands in its own folder
  inside the downloads directory, so the video, its subtitle files and
  its thumbnail stay together. The media library already reads one
  level deep, and open-folder actions point at the video's folder.
- **No more embedding.** Subtitle and thumbnail embedding is removed
  everywhere; both are separate files next to the video. A stored
  'embedded' setting migrates to 'separate'. The Persian UI calls the
  thumbnail "Thumbnail" now.
- **Batch quality picker.** Playlist and profile downloads can cap the
  height (1080p/720p/480p/360p) instead of always taking the best.

## [3.1.0] - 2026-11-07

A revision driven by the first hands-on test of 3.0.0 by the owner: two
download-path bugs, a faster preview, and a set of interface changes he
asked for by name.

### Fixed

- **Queued downloads that never started.** Jobs restored from the saved
  queue at launch were never pumped, so they sat in the queue forever;
  restored 'queued' jobs now start at boot. Downloads also no longer lock
  onto the renderer's stale route snapshot: the main process decides the
  route at spawn time and waits for the tunnel to settle first. The stall
  watchdog measures real download progress instead of yt-dlp's retry
  chatter (which used to reset it forever), downloads carry bounded
  network retries, and a failed spawn now reports an error instead of
  leaking its queue slot silently.
- **Slow previews.** The preview flow paid up to two full extractions in
  series (plus a second route's timeout) before showing anything. It now
  asks the endpoint that matches the URL shape first, extraction calls
  fail fast on dead routes (`--socket-timeout` / bounded retries), info
  results are cached for five minutes with in-flight de-duplication, and
  a missing `await` in the tunnel's free-port probe (which made every
  attempt reuse the same port) is fixed.

### Added

- **Detail page for search results.** Clicking a result opens that
  content's own page — preview, qualities and download — instead of the
  card carrying inline Download / Quality buttons.
- **Platforms page and a section per platform.** Every platform now has
  its own space: its link box, capability chips and shortcuts (search
  for YouTube, listings for the others).
- **Supported Sites directory.** Every site the bundled yt-dlp can
  download from — over 1,700 — listed and searchable, read live from
  `yt-dlp --list-extractors`.
- **New app icon**: an amber play/download mark on charcoal.

### Changed

- **Adult-site filtering is built in and always on.** The Settings →
  Safety section is gone; the built-in list grew from 20 to 100+
  domains and can no longer be switched off or edited in the app.
- **The "best quality" option names its resolution** (e.g. "Best quality
  (1080p)"), taken from the formats the site actually offers.
- **Responsive layout and a topbar/settings redesign**: the topbar wraps
  instead of squeezing (64 px, roomier network chip and switchers),
  settings cards get pill titles that no longer render half-clipped and
  a two-column grid, the sidebar collapses to an icon rail under
  1020 px, and the window can shrink to 860 px.
- Persian wording: "تصویر پیش‌نمایش" (preview image) replaces the
  "بندانگشتی" calque for thumbnails.

## [3.0.0] - 2026-11-06

A ground-up rewrite of the v2 line: from a YouTube downloader with a tunnel
to a universal media downloader with a provider architecture. The user
interface was designed and built from zero; the v2 tunnel and yt-dlp logic
that had been validated on real networks was kept and extended.

### Added

- **Universal Download Engine.** A shared provider registry
  (`src/providers.js`) with one contract for every platform — URL
  detection, capabilities, listing kind — covering YouTube, Pinterest,
  Instagram, TikTok and X, plus a generic fallback for any other site
  yt-dlp supports. Capabilities are only claimed where the underlying
  extractor really provides them (e.g. in-app search exists only for
  YouTube, because the other platforms offer no public search).
- **Playlists & Profiles page** for YouTube playlists and channels,
  Pinterest boards and profiles, and TikTok / Instagram / X profiles,
  with the detected listing kind shown before loading.
- **Pinterest image pins**: image-only pins are recognised and can be
  downloaded as images.
- **Explore section** on the Search page, routing to each platform's
  listing page and stating plainly why search is YouTube-only.
- **SmartRoutingManager** (`src/routing.js`): the v2 tunnel manager under
  its architectural name — IP/country detection, tunnel only for Iranian
  IPs in Auto mode, MASQUE over HTTP/2 first, automatic WARP identity,
  cached working recipe, background health checks and reconnects.
- **Per-site route fallback**: extraction tries the preferred route first
  and falls back to the other (YouTube needs the tunnel from Iran, TikTok
  geo-blocks the tunnel exit); a download that fails with a geo-block
  error is retried once on the direct route, and real yt-dlp error lines
  are surfaced instead of bare exit codes.
- **Account access** (Settings → Account): Off / browser session /
  cookies.txt file, all explicit opt-in. The app never asks for or stores
  a password; cookie values are never logged. Account use can be dropped
  per download, and login/bot-check failures produce a localised hint
  pointing at the setting.
- **Site blocking**: a built-in adult-site blocklist (20 domains,
  subdomains included) that ships ON, plus user-defined extra domains,
  enforced in the main process for info, playlist and download calls.
- **Seven languages**: Persian, English, German, Arabic, Spanish, Russian
  and Chinese — 210 keys each — switched live with no reload and no
  restart. Persian and Arabic are fully RTL; direction comes from the
  i18n module, and dynamic titles use `dir=auto` to stay readable in
  mixed-direction text.
- **Diagnostics page**: public IP, country, routing mode, active protocol,
  component versions and a live connection log.
- **Media Library page**: browse, open, reveal and delete downloaded
  files (deletion is restricted to the downloads folder).
- **Automatic captions**: auto-generated caption languages are listed
  in the download preview next to the manual subtitle tracks, labelled
  as automatic, and are fetched with yt-dlp's `--write-auto-subs`. A
  language that has a real manual track keeps using it.
- **Queue priority**: pending downloads can be raised or lowered with
  the arrow buttons on their queue row. When a slot frees, the
  highest-priority job starts next (insertion order breaks ties);
  priority is saved with the queue and survives a restart. With no
  reordering, the queue behaves exactly as the previous FIFO.
- **Unit tests** (`test/`, Node's built-in runner): provider URL
  detection, blocklist matching, i18n key symmetry and placeholder
  parity across all seven languages, RTL set, the yt-dlp info-shape
  mapping, subtitle argument construction (manual vs auto-generated
  captions), and queue priority selection.
- Full documentation set: README rewrite, CONTRIBUTING,
  CODE_OF_CONDUCT, SECURITY, NOTICE.

### Changed

- **Interface rebuilt from zero** — 10 pages (Home, YouTube Search,
  New Download, Playlists & Profiles, Download Queue, Download History,
  Media Library, Settings, Diagnostics, About), a precision-tool design
  with one accent colour, skeleton loading states, and respect for
  `prefers-reduced-motion`. The light theme (warm paper) is designed
  independently of the dark theme (ink); System follows the OS.
- **Download queue**: pause/resume through yt-dlp partial files
  (`--continue`), configurable concurrency (1–5, default 2), an optional
  global speed limit (`--limit-rate`), duplicate prevention per link and
  quality, queue and history persisted across restarts, and targeted
  per-job UI updates (progress no longer rebuilds the list).
- **Subtitles and thumbnails** are per-download modes — embedded,
  separate file, or disabled — replacing the v2 checkboxes, with defaults
  in Settings.
- **Language switching no longer reloads the window** (v2 reloaded the
  whole UI); strings and layout direction update in place.
- Installer artifact name is stable: `KamanTube-Setup-<version>.exe`.
- Third-party notices corrected: the architecture reference is spelled
  **PattN** (an earlier draft of the notices misspelled it).

### Fixed

- Download progress math: downloaded bytes are now derived from the
  reported total size and percentage (previously the total was reported
  as the downloaded amount).
- Pinterest short links (`pin.it`) are detected as Pinterest. They
  previously fell through to the generic web provider, because the
  provider's host pattern shadowed its own host list.
- Video info results no longer throw when an extractor omits both the
  webpage and original URL; the requested URL is used as the fallback.

## [2.2.0] - 2026-10-31

- Tunnel protocol order fixed: MASQUE over HTTP/2 is always tried first.
- Auto-reconnect loop for a dropped tunnel.
- Full language reload on switch; redesigned light theme.
- Subtitle/thumbnail options restored in the download preview; playlist
  badges; route fallback for proxied requests.

## [2.1.0] - 2026-10-29

- Settings page and theme switcher.
- Embedded subtitles and thumbnails; tunnel watchdog; session proxy so
  thumbnails load through the tunnel; in-place queue updates; open-folder
  action; third-party license notices.
- Releases became installer-only.

## [2.0.0] - 2026-10-28

- First release of the Electron rewrite under the KamanTube name, with
  the automatic Aether tunnel. Supersedes the v1 "TubeX" PyQt app.

[3.0.0]: https://github.com/Mohammad-Hasan-Kaman/youtube-downloader/releases/tag/v3.0.0
[2.2.0]: https://github.com/Mohammad-Hasan-Kaman/youtube-downloader/releases/tag/v2.2.0
[2.1.0]: https://github.com/Mohammad-Hasan-Kaman/youtube-downloader/releases/tag/v2.1.0
[2.0.0]: https://github.com/Mohammad-Hasan-Kaman/youtube-downloader/releases/tag/v2.0.0

## [1.0.0] - 2026-07-03

- First tagged version (v1.0.0).
