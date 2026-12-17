# Third-Party Notices

Kamand bundles or references the following open-source projects. The
license terms that apply to each component are summarised below, and the
unmodified source for each project is available at the linked repository. No source code of these projects was
modified; the distributed executables are the official release binaries.

---

## Simple Icons — simple-icons/simple-icons
- **License:** CC0 1.0 Universal (public domain dedication)
- **Repository:** https://github.com/simple-icons/simple-icons
- **Used for:** the six platform brand marks bundled as local SVG files in
  `renderer/assets/platforms/` (YouTube, Pinterest, Instagram, TikTok, X,
  Google Play), drawn in each brand's colour. Only the icon path data is
  used; no other assets.

---

## Aurora Store device profiles — whyorean/AuroraStore
- **License:** GNU General Public License v3.0 (GPL-3.0)
- **Repository:** https://github.com/whyorean/AuroraStore
- **Used for:** the device-profile data in `src/playprofiles.js` - factual
  device property sets (model, build fingerprint, locales, carriers) in the
  shape Aurora Store's open-source auth dispenser expects. Only data values
  are reproduced, no Aurora Store code. Kamand's Google Play protocol
  client (`src/gplayapi.js`) is an independent implementation; its wire
  format was cross-checked against the published behaviour of gplaydl
  (https://github.com/mitchfizz05/gplaydl). Play sessions are anonymous
  accounts issued by Aurora's public dispenser; no user credentials are
  involved.

---

## Aether — CluvexStudio/Aether
- **Version:** v2.5.0 (official release binary, SHA-256 verified against
  the checksum file the release publishes)
- **License:** GNU Affero General Public License v3.0 (AGPL-3.0)
- **Repository:** https://github.com/CluvexStudio/Aether
- **Used for:** censorship-circumvention tunnel core (automatic WARP route).
- **Modifications:** none (official release binary is used and executed as an
  external process).

### GNU AFFERO GENERAL PUBLIC LICENSE v3.0
Copyright (C) 2007 Free Software Foundation, Inc. <https://fsf.org/>

This program is free software: you can redistribute it and/or modify it under
the terms of the GNU Affero General Public License as published by the Free
Software Foundation, either version 3 of the License, or (at your option) any
later version.

This program is distributed in the hope that it will be useful, but WITHOUT
ANY WARRANTY; without even the implied warranty of MERCHANTABILITY or FITNESS
FOR A PARTICULAR PURPOSE. See the GNU Affero General Public License for more
details.

You should have received a copy of the GNU Affero General Public License
along with this program. If not, see <https://www.gnu.org/licenses/>.

**Corresponding source:** https://github.com/CluvexStudio/Aether
(A written offer for the Corresponding Source, as required by AGPL-3.0 §13,
is satisfied by this permanent link to the unmodified upstream repository.)

---

## Psiphon Tunnel Core, Psiphon Inc. (via CluvexStudio/Aether)
- **License:** GNU General Public License v3.0 (GPL-3.0)
- **Repository:** https://github.com/Psiphon-Inc/psiphon-tunnel-core
- **Distributed via:** the official Aether release zip (https://github.com/CluvexStudio/Aether/releases) as `vendor/aether/pt/psiphon-tunnel-core.exe`, with its license texts in `vendor/aether/LICENSES/`.
- **Used for:** alternate tunnel egress, chained inside the Aether core (`--psiphon`): when a platform refuses the normal WARP egress (TikTok 451, Reddit 403), the app spawns a second Aether process with the Psiphon chain and retries that platform there. Fallback only - never the default route, never for all traffic.
- **Modifications:** none (official release binary, executed as an external process by the Aether core).

**Corresponding source:** https://github.com/Psiphon-Inc/psiphon-tunnel-core

### Psiphon server list (`psiphon_servers`)
- **What ships:** Psiphon's signed, compressed server list
  (`vendor/psiphon_servers.dat` + `vendor/psiphon_servers.stamp`),
  fetched unmodified from Psiphon's official list URL
  (https://s3.amazonaws.com/psiphon/web/mjr4-p23r-puwl/server_list_compressed)
  at packaging time and updatable in-app from the same URL. The
  list is verified against Psiphon's RSA signature before every
  use and handed to the Aether core as plain server entries
  (`--psiphon-server-entries`) so the first Psiphon connection
  does not depend on downloading it.
- **Terms note:** the list itself carries no separate licence
  text. Psiphon's Terms of Service
  (https://www.psiphon3.com/terms.html) reserve network access
  to Psiphon's own client applications and state that
  connections from modified or third-party clients may be
  blocked; that restriction concerns access to the Psiphon
  network, not the open-source licences of the Psiphon software
  above. The bundled list does not change that position - it is
  the same list the tunnel core would download for itself.

---

## PattN — patterniha/PattN
- **License:** GNU General Public License v3.0 (GPL-3.0)
- **Repository:** https://github.com/patterniha/PattN
- **Used for:** reference architecture only. PattN (a v2rayN fork for
  Windows/Linux/macOS) integrates the Aether core to build WARP configs
  on the desktop; Kamand follows the same pattern by orchestrating
  the Aether core binary directly. The bundled `psiphon_servers`
  mechanism (6.1.45) likewise follows the approach PattN uses -
  ship the signed list, verify it, hand the entries to Aether -
  reimplemented independently from Psiphon's published list
  format. No PattN code is copied or bundled, and PattN is not a
  runtime dependency.
- **Modifications:** none.

### GNU GENERAL PUBLIC LICENSE v3.0
Copyright (C) 2007 Free Software Foundation, Inc. <https://fsf.org/>

This program is free software: you can redistribute it and/or modify it under
the terms of the GNU General Public License as published by the Free Software
Foundation, either version 3 of the License, or (at your option) any later
version.

This program is distributed in the hope that it will be useful, but WITHOUT
ANY WARRANTY; without even the implied warranty of MERCHANTABILITY or FITNESS
FOR A PARTICULAR PURPOSE. See the GNU General Public License for more
details.

You should have received a copy of the GNU General Public License along with
this program. If not, see <https://www.gnu.org/licenses/>.

**Corresponding source:** https://github.com/patterniha/PattN

---

## yt-dlp — yt-dlp/yt-dlp
- **License:** The Unlicense (public domain dedication)
- **Repository:** https://github.com/yt-dlp/yt-dlp
- **Used for:** video metadata extraction and downloading.

### The Unlicense
This is free and unencumbered software released into the public domain.

Anyone is free to copy, modify, publish, use, compile, sell, or distribute
this software, either in source code form or as a compiled binary, for any
purpose, commercial or non-commercial, and by any means.

For more information, please refer to <https://unlicense.org>.

---

## FFmpeg
- **License:** GNU Lesser General Public License v2.1+ or GPL v2+ (build-dependent)
- **Repository:** https://ffmpeg.org
- **Used for:** merging video/audio streams and embedding subtitles/thumbnails.
- Distribution of the binary build used by Kamand is governed by the
  license of that build (GyanD/codexffmpeg essentials build — GPL). Source:
  https://github.com/GyanD/codexffmpeg

---

## aria2 — aria2/aria2
- **License:** GNU General Public License v2.0 (GPL-2.0)
- **Repository:** https://github.com/aria2/aria2
- **Used for:** multi-connection download acceleration on the direct route
  (as yt-dlp's external downloader) and direct file downloads.
- **Modifications:** none (official 1.37.0 win-64bit release binary is used
  and executed as an external process).

---

## Electron / Chromium / Node.js
- **License:** MIT (Electron), BSD-3-Clause (Chromium/Node components)
- **Repository:** https://github.com/electron/electron
- Used as the application runtime.

---

---

## Vazirmatn font — rastikerdar/vazirmatn
- **License:** SIL Open Font License 1.1 (OFL-1.1)
- **Repository:** https://github.com/rastikerdar/vazirmatn
- **Used for:** the bundled interface font in
  `renderer/assets/fonts/` (Vazirmatn and Vazirmatn Field, regular
  and bold, woff2). The font is distributed unmodified.

---

## Site favicons — `renderer/assets/site-icons/`
- **What ships:** 826 small favicon files, one per known site domain,
  harvested from each site's own published icon (see
  `scripts/harvest-icons.js`).
- **Terms note:** each icon remains the trademark/property of its
  site owner. They are bundled solely to identify that site in the
  interface (nominative use) and are not covered by Kamand's
  GPL-3.0 license or by any license above.

---

## TubeGrab — lilawmir09/TubeGrab
- **License:** MIT (its `pot/` PO-token part is GPL-3.0-only; that part is
  not used or bundled)
- **Repository:** https://github.com/lilawmir09/TubeGrab
- **Used for:** reference only. TubeGrab is the downloader Kamand is measured
  against, and Kamand's popular-platform list was completed from TubeGrab's
  platform list (the Vimeo, Dailymotion, Bilibili, TED and Archive.org tiles
  were added from it). No TubeGrab code is copied or bundled, and TubeGrab
  is not a runtime dependency.
- **Modifications:** none.

---

## gplaydl and APKPure (Google Play card)
- **gplaydl** (https://github.com/mitchfizz05/gplaydl, mitchfizz05): Kamand's
  Google Play protocol client is an independent implementation; its wire
  format was cross-checked against gplaydl's published behaviour. No code
  copied or bundled.
- **APKPure** (https://apkpure.com): the mirror the Google Play card
  downloads APK files from, named on the card itself. Files are not served
  by Google.

---

## Full license texts
The complete license texts referenced above (AGPL-3.0, GPL-3.0, GPL-2.0,
LGPL-2.1, MIT, BSD-3-Clause, Unlicense, CC0-1.0, OFL-1.1) are NOT reproduced in this file;
the excerpts above are summaries only. The complete texts are available at:
https://www.gnu.org/licenses/ and https://opensource.org/licenses/
