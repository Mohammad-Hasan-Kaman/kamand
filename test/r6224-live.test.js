'use strict';
/**
 * 6.2.24: live download "does not start" (owner report 2026-12-15).
 *
 * Root causes pinned here:
 *  1. yt-dlp hands a live HLS stream to ffmpeg, and ffmpeg never
 *     receives the --proxy (it cannot speak SOCKS at all). On a
 *     tunnel route the live download left direct, bypassing the
 *     tunnel - proven live: ffmpeg connected from the LAN address
 *     to the Twitch CDN and trickled ~42 KB/s while the row read
 *     "starting download" for 7+ minutes. Any proxied run now
 *     prefers the native HLS downloader, which rides yt-dlp's
 *     own proxy (proven: 1,310,720 bytes / 36 s of 160p live
 *     through the tunnel in a 35 s test).
 *  2. A live download prints no [download] % lines, so no
 *     progress event ever reached the row - 427 MB recorded
 *     behind a "starting download" label. ffmpeg's stats lines
 *     are parsed into progress (downloaded + speed, phase
 *     'live', total unknown) and the row names the recording in
 *     all 7 languages.
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const { hlsDownloaderArgs, parseFfmpegStats } = require('../src/yt');
const I18N = require('../src/i18n');

const root = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8').replace(/\r\n/g, '\n');

test('r6224: proxied runs use native HLS, direct keeps default, retry forces ffmpeg', () => {
  assert.deepEqual(hlsDownloaderArgs('socks5h://127.0.0.1:1819', false), ['--hls-prefer-native']);
  assert.deepEqual(hlsDownloaderArgs('http://127.0.0.1:8080', false), ['--hls-prefer-native']);
  assert.deepEqual(hlsDownloaderArgs('', false), []);
  assert.deepEqual(hlsDownloaderArgs(null, false), []);
  assert.deepEqual(hlsDownloaderArgs('socks5h://127.0.0.1:1819', true), ['--hls-prefer-ffmpeg']);
  assert.deepEqual(hlsDownloaderArgs('', true), ['--hls-prefer-ffmpeg']);
});

test('r6224: download args wire the HLS downloader choice', () => {
  const yt = read('src/yt.js');
  assert.match(yt, /args\.push\(\.\.\.hlsDownloaderArgs\(proxy, preferFfmpegHls\)\)/);
});

test('r6224: ffmpeg stats parse into live progress numbers', () => {
  const st = parseFfmpegStats('frame=26381 fps= 56 q=-1.0 size= 427264KiB time=00:07:19.59 bitrate=7962.2kbits/s speed=0.932x elapsed=0:07:52.48');
  assert.equal(st.sizeKb, 427264);
  assert.ok(Math.abs(st.timeSec - 439.59) < 0.01);
  assert.ok(Math.abs(st.speedKb - 995.275) < 0.01);
  const st2 = parseFfmpegStats('frame= 1080 fps= 38 q=-1.0 size=    1280KiB time=00:00:36.01 bitrate= 291.2kbits/s speed=1.27x');
  assert.equal(st2.sizeKb, 1280);
  assert.equal(parseFfmpegStats('[download] 50.0% of 10.00MiB at 1.00MiB/s ETA 00:05'), null);
  assert.equal(parseFfmpegStats(''), null);
  assert.equal(parseFfmpegStats(null), null);
});

test('r6224: live stats emit progress only while no total is known', () => {
  const yt = read('src/yt.js');
  assert.match(yt, /if \(!ffmpegHls && lastTotalKb === 0\)/);
  assert.match(yt, /phase: 'live'/);
});

test('r6224: live row label exists in all 7 languages', () => {
  const langs = I18N.langs;
  assert.equal(langs.length, 7, langs.join(','));
  for (const lang of langs) {
    const dict = I18N.getI18n(lang);
    assert.ok(dict.downloadingLive && dict.downloadingLive.length > 3, lang);
  }
  const app = read('renderer/app.js');
  assert.match(app, /j\.phase === 'live'/);
  assert.match(app, /T\.downloadingLive/);
});

const net = require('node:net');
const { parseSocksProxy, ffmpegProxyArgs, startHttpSocksBridge } = require('../src/http-socks-bridge');

test('r6224: ffmpeg proxy args - bridge on SOCKS, itself on HTTP, none direct', () => {
  assert.deepEqual(ffmpegProxyArgs('socks5h://127.0.0.1:1819', 'http://127.0.0.1:51371'),
    ['--external-downloader-args', 'ffmpeg_i:-http_proxy http://127.0.0.1:51371']);
  assert.deepEqual(ffmpegProxyArgs('http://127.0.0.1:8080', ''),
    ['--external-downloader-args', 'ffmpeg_i:-http_proxy http://127.0.0.1:8080']);
  assert.deepEqual(ffmpegProxyArgs('', ''), []);
  assert.deepEqual(ffmpegProxyArgs('socks5h://127.0.0.1:1819', ''), []);
  assert.equal(parseSocksProxy('socks5h://127.0.0.1:1819').port, 1819);
  assert.equal(parseSocksProxy('http://127.0.0.1:8080'), null);
  assert.equal(parseSocksProxy(''), null);
});

test('r6224: bridge forwards CONNECT through SOCKS to the target', async () => {
  // Fake target echo server.
  const echo = net.createServer((c) => c.pipe(c));
  await new Promise((r) => echo.listen(0, '127.0.0.1', r));
  const echoPort = echo.address().port;
  // Fake SOCKS5 server: no-auth, connect to the requested host:port.
  const socks = net.createServer((c) => {
    let stage = 0; let buf = Buffer.alloc(0);
    c.on('data', (d) => {
      if (stage === 2) return; // piped by then
      buf = Buffer.concat([buf, d]);
      if (stage === 0) {
        if (buf.length < 2) return;
        buf = buf.slice(2 + buf[1]);
        c.write(Buffer.from([5, 0]));
        stage = 1;
        if (!buf.length) return;
      }
      if (stage === 1) {
        if (buf.length < 5) return;
        const hostLen = buf[4];
        if (buf.length < 5 + hostLen + 2) return;
        const host = buf.slice(5, 5 + hostLen).toString();
        const port = buf.readUInt16BE(5 + hostLen);
        const rest = buf.slice(5 + hostLen + 2);
        stage = 2;
        const up = net.connect(port, host, () => {
          c.write(Buffer.from([5, 0, 0, 1, 127, 0, 0, 1, 0, 0]));
          if (rest.length) up.write(rest);
          up.pipe(c); c.pipe(up);
        });
        up.on('error', () => c.destroy());
      }
    });
    c.on('error', () => {});
  });
  await new Promise((r) => socks.listen(0, '127.0.0.1', r));
  const bridge = await startHttpSocksBridge(`socks5h://127.0.0.1:${socks.address().port}`);
  try {
    assert.match(bridge.url, /^http:\/\/127\.0\.0\.1:\d+$/);
    const reply = await new Promise((resolve, reject) => {
      const c = net.connect(parseInt(bridge.url.split(':')[2], 10), '127.0.0.1', () => {
        c.write(`CONNECT 127.0.0.1:${echoPort} HTTP/1.1\r\nHost: 127.0.0.1:${echoPort}\r\n\r\n`);
      });
      let data = '';
      c.on('data', (d) => {
        data += d.toString('latin1');
        if (data.includes('200 Connection Established') && !data.includes('ping')) c.write('ping');
        else if (data.includes('ping')) { c.end(); resolve(data); }
      });
      c.on('error', reject);
      setTimeout(() => reject(new Error('bridge timeout: ' + data)), 5000);
    });
    assert.match(reply, /200 Connection Established/);
    assert.match(reply, /ping/);
  } finally {
    bridge.close();
    socks.close();
    echo.close();
  }
  assert.equal(await startHttpSocksBridge('http://127.0.0.1:8080'), null);
  assert.equal(await startHttpSocksBridge(''), null);
});
