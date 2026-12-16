'use strict';
/* 6.2.31: copy direct link, extensionless page files, honest
 * progress numbers, slogan/About/site count. */
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const files = require('../src/files');
const yt = require('../src/yt');
const i18n = require('../src/i18n');
const sitedata = require('../src/sitedata');
const services = require('../src/services');

test('extension from content type and disposition', () => {
  assert.equal(files.extFromContentType('application/pdf; charset=binary'), 'pdf');
  assert.equal(files.extFromContentType('audio/mpeg'), 'mp3');
  assert.equal(files.extFromContentType('text/html'), '');
  assert.equal(files.dispositionFileName('attachment; filename="lecture-1.pdf"'), 'lecture-1.pdf');
  assert.equal(
    files.dispositionFileName("attachment; filename*=UTF-8''%D8%AC%D8%B2%D9%88%D9%87.pdf"),
    'جزوه.pdf');
  assert.equal(files.dispositionFileName(''), '');
});

test('landing name gains its real extension', () => {
  assert.equal(files.fileNameWithExt('جزوه جلسه اول', 'pdf'), 'جزوه جلسه اول.pdf');
  assert.equal(files.fileNameWithExt('view.php', 'pdf'), 'view.pdf');
  assert.equal(files.fileNameWithExt('report.docx', 'zip'), 'report.docx');
  // A disposition-proven type beats a wrong existing extension.
  assert.equal(files.fileNameWithExt('report.docx', '', 'pdf'), 'report.pdf');
  assert.equal(files.knownExtOfName('a.tar.gz'), 'gz');
  assert.equal(files.knownExtOfName('x.php'), '');
  assert.equal(files.knownExtOfName('noext'), '');
});

test('magic bytes name the format', () => {
  assert.equal(yt.sniffFileExt(Buffer.from('%PDF-1.7')), 'pdf');
  assert.equal(yt.sniffFileExt(Buffer.from([0x50, 0x4b, 0x03, 0x04])), 'zip');
  assert.equal(yt.sniffFileExt(Buffer.from('ID3xx')), 'mp3');
  assert.equal(yt.sniffFileExt(Buffer.from([0, 0, 0, 24, 0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6f, 0x6d])), 'mp4');
  assert.equal(yt.sniffFileExt(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])), 'png');
  assert.equal(yt.sniffFileExt(Buffer.from('plain text here')), '');
});

test('extensionless landed file is renamed, known names untouched', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kamand6231-'));
  const bare = path.join(dir, 'جزوه جلسه اول');
  fs.writeFileSync(bare, '%PDF-1.7 body');
  const fixed = yt.fixExtensionlessFile(bare);
  assert.equal(path.basename(fixed), 'جزوه جلسه اول.pdf');
  assert.ok(fs.existsSync(fixed));
  const known = path.join(dir, 'report.docx');
  fs.writeFileSync(known, '%PDF-1.7 body');
  assert.equal(yt.fixExtensionlessFile(known), known);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('remaining time text', () => {
  assert.equal(yt.etaText(65), '1:05');
  assert.equal(yt.etaText(3661), '1:01:01');
  assert.equal(yt.etaText(0), '');
  assert.equal(yt.etaText(NaN), '');
});

test('directUrl keeps an HLS manifest when it is all there is', async () => {
  const svc = new yt.YtdlpService({ binDir: os.tmpdir() });
  const calls = [];
  svc._exec = async (args) => {
    calls.push(args[args.indexOf('-f') + 1]);
    return 'https://cdn.example/playlist.m3u8?sig=1\n';
  };
  svc._withTunnelFallback = async (run) => run('');
  const url = await svc.directUrl('https://soundcloud.com/x/y', '', null, 'best', 0);
  assert.equal(url, 'https://cdn.example/playlist.m3u8?sig=1');
  assert.ok(calls.length <= 2, `selector ladder stayed short: ${calls}`);
});

test('directUrl prefers a plain file over a manifest', async () => {
  const svc = new yt.YtdlpService({ binDir: os.tmpdir() });
  let n = 0;
  svc._exec = async () => (++n === 1
    ? 'https://cdn.example/manifest.m3u8\n'
    : 'https://cdn.example/video.mp4\n');
  svc._withTunnelFallback = async (run) => run('');
  const url = await svc.directUrl('https://example.com/v', '', null, '136', 720);
  assert.equal(url, 'https://cdn.example/video.mp4');
});

test('slogan, home count and About agree in all seven languages', () => {
  assert.deepEqual(i18n.langs, ['fa', 'en', 'de', 'ar', 'es', 'ru', 'zh']);
  for (const lang of i18n.langs) {
    const t = i18n.getI18n(lang);
    assert.equal(t.tagline, t.slogan, `${lang} tagline is the slogan`);
    assert.ok(/1700|۱۷۰۰|١٧٠٠/.test(t.homeTitle), `${lang} homeTitle says 1700+`);
    assert.ok(/1700|1,700|1.700|1 700|۱۷۰۰|١٧٠٠/.test(t.aboutText), `${lang} about says 1700+ sites`);
    assert.ok(t.aboutText.length > 500, `${lang} about is complete`);
    assert.ok(/تحریم|sanctions|Sanktionen|العقوبات|sanciones|санкции|制裁/.test(t.aboutText), `${lang} about names sanctions/filtering bypass`);
  }
  assert.equal(i18n.getI18n('fa').tagline, 'کمندت را بینداز، رسانه‌ات را بگیر');
});

test('site count matches the app catalogue', () => {
  const entries = Object.keys(sitedata.SITE_DOMAINS).length;
  const domains = new Set(Object.values(sitedata.SITE_DOMAINS)
    .flatMap((v) => (Array.isArray(v) ? v : [v])));
  assert.equal(entries, 1169);
  assert.equal(domains.size, 869);
  assert.ok(domains.size > 800);
  assert.equal(services.SERVICES.length, 21);
});
