'use strict';
/**
 * KamanTube - yt-dlp service (search / info / playlist / download queue).
 * Talks to the bundled yt-dlp.exe; every HTTP call optionally goes through
 * the local Aether SOCKS5 proxy.
 */
const path = require('path');
const fs = require('fs');
const { execFile, spawn } = require('child_process');
const { EventEmitter } = require('events');

class YtdlpService extends EventEmitter {
  constructor(vendorDir) {
    super();
    this.vendorDir = vendorDir;
    this._bin = null;
    this._ffmpeg = null;
    this._jobs = new Map(); // id -> child process
  }

  binPath() {
    if (this._bin && fs.existsSync(this._bin)) return this._bin;
    const candidates = [
      path.join(this.vendorDir, 'yt-dlp', 'yt-dlp.exe'),
      path.join(this.vendorDir, 'yt-dlp.exe'),
    ];
    for (const c of candidates) {
      if (fs.existsSync(c)) { this._bin = c; return c; }
    }
    return 'yt-dlp.exe'; // hope it is on PATH (dev runs)
  }

  ffmpegDir() {
    if (this._ffmpeg) return this._ffmpeg;
    const d = path.join(this.vendorDir, 'ffmpeg');
    if (fs.existsSync(path.join(d, 'ffmpeg.exe'))) { this._ffmpeg = d; return d; }
    return null;
  }

  _exec(args, timeoutMs) {
    return new Promise((resolve, reject) => {
      execFile(this.binPath(), args, {
        windowsHide: true,
        maxBuffer: 256 * 1024 * 1024,
        timeout: timeoutMs || 120000,
      }, (err, stdout, stderr) => {
        const out = String(stdout || '').trim();
        // yt-dlp prints a literal `null` on some failures
        if (err || !out || out === 'null' || out.toLowerCase().startsWith('error:')) {
          const msg = (out && out.startsWith('ERROR:') ? out : stderr || err?.message || 'yt-dlp failed').slice(0, 300);
          return reject(new Error(msg));
        }
        resolve(out);
      });
    });
  }

  _commonArgs(proxy, extra, opts) {
    return [
      '--no-warnings',
      '--no-playlist',
      '--skip-download',
      // Fail fast on a dead route: without these, yt-dlp retries stretch
      // one extraction toward the full _exec timeout (60-120 s) before
      // the route fallback in main ever gets its turn.
      '--socket-timeout', '15',
      '--retries', '2',
      '--extractor-retries', '1',
      ...(extra || []),
      ...(proxy ? ['--proxy', proxy] : []),
      // Optional, explicit user opt-in only: use the signed-in session from
      // the user's own browser or their own cookies.txt file (account
      // access). The app never asks for or stores a password; cookie
      // values are never logged.
      ...(opts && opts.cookiesFile ? ['--cookies', String(opts.cookiesFile)] : []),
      ...(opts && opts.cookiesBrowser ? ['--cookies-from-browser', String(opts.cookiesBrowser)] : []),
    ];
  }

  /* -------------------------------------------------------------- search */

  async search(query, proxy) {
    const args = this._commonArgs(proxy, [
      '--dump-json',
      '--flat-playlist',
      `ytsearch20:${query}`,
    ]);
    const stdout = await this._exec(args, 60000);
    return stdout.split('\n')
      .filter((l) => l.trim().startsWith('{'))
      .map((l) => {
        try { return JSON.parse(l); } catch (_) { return null; }
      })
      .filter((o) => o && (o.type === 'video' || o.type === 'playlist' || !o.type))
      .map((o) => {
        const isPlaylist = o.type === 'playlist';
        return {
          id: o.id,
          url: (o.url && o.url.startsWith('http')) ? o.url : `https://www.youtube.com/watch?v=${o.id}`,
          title: o.title || '',
          uploader: o.uploader || o.channel || '',
          duration: o.duration || 0,
          thumb: o.thumbnail || o.thumbnails?.[o.thumbnails?.length - 1]?.url || '',
          views: o.view_count || 0,
          type: isPlaylist ? 'playlist' : 'video',
          isPlaylist,
          count: isPlaylist ? o.playlist_count || o.n_entries || 0 : 0,
        };
      });
  }

  /* ------------------------------------------------------ video info ---- */

  async info(url, proxy, opts) {
    // Short-lived cache + in-flight dedupe: the preview, the quality
    // picker and the detail view all ask for the same URL within seconds
    // of each other, and a full extraction is the slowest call in the app.
    if (!this._infoCache) this._infoCache = new Map();
    const key = `${url}|${proxy || ''}|${(opts && opts.cookiesFile) || ''}|${(opts && opts.cookiesBrowser) || ''}`;
    const hit = this._infoCache.get(key);
    if (hit && Date.now() - hit.t < 300000) return hit.p;
    const p = (async () => {
      const args = this._commonArgs(proxy, ['--dump-single-json', url], opts);
      const stdout = await this._exec(args, 90000);
      const o = JSON.parse(stdout);
      if (o._type === 'playlist' && o.entries) {
        return this._playlistShape(o);
      }
      return this._videoShape(o, url);
    })();
    this._infoCache.set(key, { t: Date.now(), p });
    p.catch(() => {
      const c = this._infoCache.get(key);
      if (c && c.p === p) this._infoCache.delete(key);
    });
    return p;
  }

  /** Every extractor the bundled yt-dlp ships - its supported-sites list. */
  async extractors() {
    if (this._extractorsCache) return this._extractorsCache;
    const stdout = await this._exec(['--list-extractors'], 30000);
    const names = stdout.split('\n').map((s) => s.trim()).filter(Boolean);
    this._extractorsCache = names;
    return names;
  }

  async playlist(url, proxy, opts) {
    const args = this._commonArgs(proxy, ['--dump-single-json', '--flat-playlist', url], opts);
    const stdout = await this._exec(args, 120000);
    const o = JSON.parse(stdout);
    return this._playlistShape(o);
  }

  _playlistShape(o) {
    return {
      type: 'playlist',
      title: o.title || '',
      url: o.webpage_url || o.original_url || '',
      uploader: o.uploader || o.channel || '',
      entries: (o.entries || []).filter(Boolean).map((e, i) => ({
        idx: i,
        id: e.id,
        url: e.url && e.url.startsWith('http') ? e.url : `https://www.youtube.com/watch?v=${e.id}`,
        title: e.title || '',
        uploader: e.uploader || e.channel || o.uploader || '',
        duration: e.duration || 0,
        thumb: e.thumbnail || e.thumbnails?.[e.thumbnails?.length - 1]?.url || '',
        views: e.view_count || 0,
      })),
    };
  }

  /** Normalise a yt-dlp subtitle map ({ lang: [tracks] }) to [{lang, name}]. */
  _subList(map) {
    return Object.entries(map || {})
      .filter(([, tracks]) => Array.isArray(tracks) && tracks.length)
      .map(([lang]) => {
        try {
          const r = new Intl.DisplayNames(['fa'], { type: 'language' });
          return { lang, name: r.of(lang) || lang };
        } catch (_) { return { lang, name: lang }; }
      });
  }

  /**
   * Subtitle arguments for a download job. Subtitles are always a
   * separate .srt file next to the video - embedding was removed in
   * v3.2, and a legacy 'embedded' mode value behaves exactly like
   * 'separate'. A requested language the video only has as an
   * auto-generated caption (listed in job.subAutoLangs and not in
   * job.subLangs) is fetched with --write-auto-subs. A job carrying no
   * language lists at all is treated as manual, exactly as before.
   */
  _subArgs(job, subsMode) {
    if (job.kind === 'image' || !job.subLang || subsMode === 'disabled') return [];
    const manual = Array.isArray(job.subLangs) && job.subLangs.includes(job.subLang);
    const autoOnly = !manual
      && Array.isArray(job.subAutoLangs) && job.subAutoLangs.includes(job.subLang);
    const out = ['--sub-langs', job.subLang, '--convert-subs', 'srt'];
    if (autoOnly) {
      out.unshift('--write-auto-subs');
      return out;
    }
    out.unshift('--write-sub');
    return out;
  }

  _videoShape(o, url) {
    const allFormats = o.formats || [];
    const formats = allFormats.filter((f) => f.vcodec && f.vcodec !== 'none' && f.height);

    // Image-only media (e.g. a Pinterest image pin): no video streams,
    // but a downloadable image format exists.
    if (!formats.length) {
      const img = allFormats.find((f) => (!f.vcodec || f.vcodec === 'none')
        && (!f.acodec || f.acodec === 'none')
        && /^(jpe?g|png|webp|gif|avif)$/i.test(f.ext || ''));
      if (img) {
        return {
          type: 'image',
          id: o.id,
          url: o.webpage_url || o.original_url || '',
          title: o.title || '',
          uploader: o.uploader || o.channel || '',
          views: o.view_count || 0,
          duration: 0,
          thumb: o.thumbnail || img.url || '',
          uploadDate: o.upload_date || '',
          description: (o.description || '').slice(0, 1200),
          subtitles: [],
          autoSubtitles: [],
          qualities: [],
          audio: null,
          image: {
            formatId: img.format_id, ext: img.ext || 'jpg',
            width: img.width || 0, height: img.height || 0,
            size: img.filesize || img.filesize_approx || 0,
          },
        };
      }
    }

    // best variant per height: prefer muxed (has audio), then highest bitrate
    const byHeight = {};
    for (const f of formats) {
      const h = f.height;
      const muxed = f.acodec && f.acodec !== 'none';
      const score = (muxed ? 1e6 : 0) + (f.tbr || f.fps || 0);
      const cur = byHeight[h];
      if (!cur || score > cur._s) { f._s = score; byHeight[h] = f; }
    }
    const heights = Object.keys(byHeight).map(Number).sort((a, b) => b - a);
    const qualities = heights.slice(0, 8).map((h) => {
      const f = byHeight[h];
      return {
        formatId: f.format_id,
        height: h,
        fps: f.fps || 30,
        ext: f.video_ext || 'mp4',
        size: f.filesize || f.filesize_approx || 0,
        hdr: (f.dynamic_range || 'SDR') !== 'SDR',
      };
    });

    const audioFormats = (o.formats || []).filter((f) => f.acodec && f.acodec !== 'none'
      && (!f.vcodec || f.vcodec === 'none'));
    let bestAudio = null;
    for (const f of audioFormats) {
      const score = (f.abr || f.tbr || 0) + (f.filesize ? -1 : 0);
      if (!bestAudio || score > bestAudio._s) { f._s = score; bestAudio = f; }
    }

    // Real available subtitles (language + human name). Manual tracks and
    // auto-generated captions are separate lists; a language present in
    // both stays manual-only, because the manual track is the real one.
    const subtitles = this._subList(o.subtitles);
    const manualLangs = new Set(subtitles.map((s) => s.lang));
    const autoSubtitles = this._subList(o.automatic_captions)
      .filter((s) => !manualLangs.has(s.lang));

    return {
      type: 'video',
      id: o.id,
      url: o.webpage_url || o.original_url || url,
      title: o.title || '',
      uploader: o.uploader || o.channel || '',
      views: o.view_count || 0,
      duration: o.duration || 0,
      thumb: o.thumbnail || o.thumbnails?.[o.thumbnails?.length - 1]?.url || '',
      uploadDate: o.upload_date || '',
      description: (o.description || '').slice(0, 1200),
      subtitles,
      autoSubtitles,
      qualities,
      audio: bestAudio && {
        formatId: bestAudio.format_id,
        abr: bestAudio.abr || Math.round(bestAudio.tbr || 0),
        ext: bestAudio.ext || 'm4a',
        size: bestAudio.filesize || bestAudio.filesize_approx || 0,
      },
    };
  }

  /* ------------------------------------------------------------ download */

  async download(job, proxy) {
    const outDir = job.outDir || process.env.USERPROFILE;
    if (!fs.existsSync(outDir)) fs.mkdirSync(outDir, { recursive: true });

    const isAudio = job.kind === 'audio';
    // Subtitle / thumbnail placement: 'separate' | 'disabled'. Embedding
    // was removed in v3.2 (owner's call: muxing subs or the thumbnail into
    // the media file proved unreliable) - subs and the thumbnail are
    // separate files next to the video. A legacy 'embedded' value, or the
    // old embed flags, therefore mean 'separate'.
    const normMode = (m, legacyOff) => (m === 'disabled' || legacyOff ? 'disabled' : 'separate');
    const subsMode = normMode(job.subsMode, !job.subsMode && job.embedSubs === false);
    const thumbMode = normMode(job.thumbMode, !job.thumbMode && job.embedThumb === false);
    const args = [
      '--no-warnings',
      '--newline',
      '--no-playlist',
      '--continue',
      // Bounded retries: a dead route must fail in bounded time so the
      // job errors out (and frees its queue slot) instead of churning
      // silently at 0% with no total deadline.
      '--socket-timeout', '20',
      '--retries', '3',
      '--fragment-retries', '3',
      '--extractor-retries', '3',
      '--merge-output-format', 'mp4',
      '--trim-filenames', '110',
      // One folder per video inside the downloads dir (v3.2, owner's
      // call): the video, its subtitle files and its thumbnail stay
      // together instead of mixing with every other download.
      '-o', path.join(outDir, '%(title)s [%(id)s]', '%(title)s [%(id)s].%(ext)s'),
      ...(this.ffmpegDir() ? ['--ffmpeg-location', this.ffmpegDir()] : []),
      ...(proxy ? ['--proxy', proxy] : []),
      ...(job.rateLimitKb && job.rateLimitKb > 0 ? ['--limit-rate', `${job.rateLimitKb}K`] : []),
      ...(job.cookiesFile ? ['--cookies', String(job.cookiesFile)] : []),
      ...(job.cookiesBrowser ? ['--cookies-from-browser', String(job.cookiesBrowser)] : []),
    ];

    if (job.kind === 'image') {
      args.push('-f', job.formatId && job.formatId !== 'best' ? String(job.formatId) : 'best');
    } else if (isAudio) {
      args.push('-f', 'bestaudio[ext=m4a]/bestaudio/best',
        '--extract-audio', '--audio-format', 'm4a',
        '--audio-quality', '0', '-x');
    } else if (job.formatId && job.formatId !== 'best') {
      // download selected video+top audio and merge
      args.push('-f', `${job.formatId}+bestaudio[ext=m4a]/${job.formatId}+bestaudio/best`);
    } else if (job.maxHeight) {
      // Batch downloads (playlists/profiles) carry no per-entry format
      // ids - the picker there caps the height instead (v3.2).
      const h = parseInt(job.maxHeight, 10);
      args.push('-f', `bestvideo[height<=${h}][ext=mp4]+bestaudio[ext=m4a]/bestvideo[height<=${h}]+bestaudio/best[height<=${h}]/best`);
    } else {
      args.push('-f', 'bestvideo[ext=mp4]+bestaudio[ext=m4a]/best');
    }

    // Subtitles are NOT part of the main run (v3.3): they are fetched as
    // their own step after the media lands (see the close handler). A
    // subtitle failure - classically YouTube's HTTP 429 on the captions
    // endpoint - used to fail the whole download with it.
    const subArgs = this._subArgs(job, subsMode);
    // Thumbnail: a separate image file next to the video (embedding was
    // removed in v3.2 - see the mode normalisation in download()).
    if (job.kind === 'image') {
      // the file IS the image - no thumbnail handling
    } else if (thumbMode === 'separate') {
      args.push('--write-thumbnail');
    }
    args.push(job.url);

    const id = job.id || `j${Date.now()}${Math.random().toString(36).slice(2, 6)}`;
    // Never run the same job twice at once: the renderer's pump can be
    // re-entered while a spawn is in flight, and two yt-dlp processes on
    // one output file interleave their progress lines (the bar jumped
    // back and forth) and corrupt each other's .part files.
    if (this._jobs.has(id)) return id;
    const child = spawn(this.binPath(), args, { windowsHide: true });
    this._jobs.set(id, child);
    let settled = false;
    // Stall watchdog measures PROGRESS, not output: yt-dlp retry warnings
    // on stderr used to reset the old activity timer forever, so a job on
    // a dead route sat at 0% indefinitely and held its queue slot.
    let lastProgress = Date.now();
    const hangWatch = setInterval(() => {
      if (Date.now() - lastProgress > 180000) {
        clearInterval(hangWatch);
        this._jobs.delete(id);
        settled = true;
        const { spawn: sp } = require('child_process');
        try { sp('taskkill', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true }); } catch (_) { child.kill('SIGTERM'); }
        send({ type: 'error', message: 'download stalled (no progress for 3 min) - tunnel reconnecting' });
      }
    }, 30000);
    child.once('exit', () => clearInterval(hangWatch));

    const send = (e) => this.emit('event', { id, ...e, url: job.url, title: job.title });

    // One subtitle-only pass: same output template, same route and
    // account options as the main run, media skipped.
    const fetchSubsOnce = () => new Promise((resolve) => {
      const sArgs = [
        '--no-warnings', '--skip-download', '--no-playlist',
        '--socket-timeout', '20', '--trim-filenames', '110',
        '-o', path.join(outDir, '%(title)s [%(id)s]', '%(title)s [%(id)s].%(ext)s'),
        ...(proxy ? ['--proxy', proxy] : []),
        ...(job.cookiesFile ? ['--cookies', String(job.cookiesFile)] : []),
        ...(job.cookiesBrowser ? ['--cookies-from-browser', String(job.cookiesBrowser)] : []),
        ...subArgs,
        job.url,
      ];
      let errText = '';
      let sChild;
      try { sChild = spawn(this.binPath(), sArgs, { windowsHide: true }); } catch (_) {
        resolve({ ok: false, rateLimited: false });
        return;
      }
      if (sChild.stderr) sChild.stderr.on('data', (c) => { errText += c.toString(); });
      sChild.on('error', () => resolve({ ok: false, rateLimited: false }));
      sChild.on('close', (c) => resolve({
        ok: c === 0,
        rateLimited: /429|Too Many Requests/i.test(errText),
      }));
    });

    send({ type: 'start' });

    // Progress is aggregated across every file of the job (video, audio,
    // thumbnail...): yt-dlp reports a per-file percentage, so the raw
    // number restarts at 0 when the audio part begins and the bar visibly
    // ran backwards (owner's report). Parts are weighted by their totals
    // and the reported percentage never decreases within a run.
    const parts = []; // { totalKb, downKb } per Destination file
    let curPart = -1;
    let shownPct = 0;
    let lastSentBucket = -1;
    let lastDest = '';
    const ensurePart = () => {
      if (curPart < 0) { curPart = 0; parts.push({ totalKb: 0, downKb: 0 }); }
      return parts[curPart];
    };
    const pushProgress = (speedKb, eta) => {
      let tot = 0;
      let down = 0;
      for (const p of parts) { tot += p.totalKb || 0; down += p.downKb || 0; }
      if (!tot) return;
      shownPct = Math.min(99, Math.max(shownPct, (down / tot) * 100));
      lastProgress = Date.now();
      const bucket = Math.floor(shownPct * 10);
      if (bucket === lastSentBucket) return;
      lastSentBucket = bucket;
      send({ type: 'progress', pct: shownPct, downloaded: down, total: tot, speed: speedKb || 0, eta: eta || '' });
    };
    child.stdout.on('data', (chunk) => {
      for (const line of chunk.toString().split('\n')) {
        const dest = /\[download\] Destination: (.+)$/.exec(line);
        if (dest) {
          curPart = parts.length;
          parts.push({ totalKb: 0, downKb: 0 });
          lastDest = dest[1].trim();
          continue;
        }
        if (/\[download\] .+ has already been downloaded/.test(line)) {
          const p = ensurePart();
          if (!p.totalKb) { p.totalKb = 1; p.downKb = 1; }
          continue;
        }
        const m = /\[download\]\s+([\d.]+)% of\s+~?\s*([\d.]+)(KiB|MiB|GiB) at\s+([\d.]+)(KiB|MiB|GiB)\/s ETA (\d+):(\d+)/.exec(line)
          || /\[download\]\s+([\d.]+)% of\s+~?\s*([\d.]+)(KiB|MiB|GiB) at\s+([\d.]+)(KiB|MiB|GiB)\/s/.exec(line);
        if (m) {
          const units = { KiB: 1, MiB: 1024, GiB: 1024 * 1024 };
          const p = ensurePart();
          const totalKb = (parseFloat(m[2]) || 0) * units[m[3]];
          if (totalKb > p.totalKb) p.totalKb = totalKb;
          p.downKb = Math.max(p.downKb, (p.totalKb || totalKb) * (parseFloat(m[1]) / 100));
          pushProgress((parseFloat(m[4]) || 0) * units[m[5]], m[6] ? `${m[6]}:${m[7]}` : '');
        } else if (line.includes('[Merger]') || line.includes('[ExtractAudio]')) {
          lastProgress = Date.now();
          send({ type: 'merging', message: 'merging' });
        }
      }
    });

    let lastError = '';
    child.stderr.on('data', (chunk) => {
      const t = chunk.toString();
      for (const line of t.split('\n')) {
        if (/ERROR/i.test(line)) lastError = line.trim().slice(0, 240);
      }
      if (t.trim()) send({ type: 'log', message: t.trim().slice(0, 300) });
    });

    child.on('error', (err) => {
      // Spawn itself failed (missing/corrupt binary): without this handler
      // no terminal event ever reaches the renderer, the job stays
      // 'downloading' forever and its queue slot leaks.
      clearInterval(hangWatch);
      this._jobs.delete(id);
      if (!settled) {
        settled = true;
        send({ type: 'error', message: `failed to start yt-dlp: ${(err && err.message) || err}` });
      }
    });

    child.on('close', (code) => {
      this._jobs.delete(id);
      if (settled) return;
      settled = true;
      if (code !== 0) {
        send({ type: 'error', message: lastError || `exited with code ${code}` });
        return;
      }
      const doneEv = { type: 'done', title: job.title, dir: lastDest ? path.dirname(lastDest) : outDir };
      if (!subArgs.length) { send(doneEv); return; }
      // The media is complete; subtitles follow as their own step. A
      // rate-limited (429) pass is retried once after a pause; any other
      // failure only warns - it never fails the finished download.
      send({ type: 'merging', message: 'subtitles' });
      (async () => {
        let r = await fetchSubsOnce();
        if (!r.ok && r.rateLimited) {
          await new Promise((res) => setTimeout(res, 8000));
          r = await fetchSubsOnce();
        }
        if (!r.ok) send({ type: 'warning', message: 'subtitles-failed' });
        send(doneEv);
      })();
    });

    return id;
  }

  /** yt-dlp version string for Diagnostics / Settings, or null. */
  version() {
    return new Promise((resolve) => {
      execFile(this.binPath(), ['--version'], { windowsHide: true, timeout: 15000 },
        (err, stdout) => resolve(err ? null : String(stdout || '').trim() || null));
    });
  }

  /** Whether the bundled ffmpeg is available (merge / embed steps). */
  hasFfmpeg() { return !!this.ffmpegDir(); }

  cancel(id) {
    const c = this._jobs.get(id);
    if (c) {
      const { spawn: sp } = require('child_process');
      try { sp('taskkill', ['/PID', String(c.pid), '/T', '/F'], { windowsHide: true }); } catch (_) { c.kill('SIGTERM'); }
      this._jobs.delete(id);
      this.emit('event', { id, type: 'canceled' });
    }
  }
}

module.exports = { YtdlpService };
