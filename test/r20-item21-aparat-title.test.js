'use strict';
// Round 20, item 21 (hunt #21, file-name half): a fresh Aparat
// video DID get its own folder - but the file inside it landed
// as "Title [.mp4": the [id] was gone. Root cause, measured:
// --trim-filenames 200 cuts the whole path-minus-extension to
// 200 chars from the END, and the title rides the output
// template twice (folder + file), so a long title eats the
// file's [id] tail - the fbkpalt path-minus-extension measured
// exactly 200. The title pinned into --replace-in-metadata is
// now capped so folder + file + outDir fit under the trim with
// the [id] intact (same rule as contentFolderName: cut the
// title, never the identifier), and whitespace runs collapse
// first - Aparat titles carry double spaces, and the round-19
// folder fix only covers app-built names, not yt-dlp's template.
const { test } = require('node:test');
const assert = require('node:assert/strict');

const { YtdlpService } = require('../src/yt');

const svc = new YtdlpService('/nonexistent-vendor-dir');

const LONG_TITLE = 'آموزش بافت اسکاج گل قلاب‌بافی  اسکاج گل زیبا و کاربردی | Crochet Flower Scrubber';
const OUTDIR = 'E:\\OneDrive\\Videos\\Aparat';

function aparatJob(title) {
  return {
    kind: 'video', title, url: 'https://www.aparat.com/v/fbkpalt',
    sourceId: '74163291', formatId: 'aparat-144', outDir: OUTDIR,
    directMap: { 144: 'https://example.com/v-144p.mp4' },
  };
}

function replaceArgs(args) {
  const out = {};
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--replace-in-metadata') out[args[i + 1]] = args[i + 3];
  }
  return out;
}

test('item 21: a long Aparat title is capped so the file keeps its [id]', () => {
  const args = svc._downloadArgs(aparatJob(LONG_TITLE), '', false, 'https://example.com/v-144p.mp4', null, false, false, false, false, 0);
  const rep = replaceArgs(args);
  assert.equal(rep.id, '74163291', 'the pinned id must be the Aparat numeric id');
  assert.ok(!/  /.test(rep.title), 'whitespace runs must collapse to one space');
  // The output path the template builds, minus the extension:
  // outDir + folder(title [id]) + file(title [id]).
  const pathMinusExt = OUTDIR.length + 1 + (rep.title.length + 3 + 8) + 1 + (rep.title.length + 3 + 8);
  assert.ok(pathMinusExt <= 196, `the capped title must fit under the trim (path-minus-ext ${pathMinusExt})`);
  assert.ok(rep.title.length < LONG_TITLE.replace(/\s+/g, ' ').length, 'the long title must actually be cut');
});

test('item 21: a short title passes through untouched', () => {
  const args = svc._downloadArgs(aparatJob('Short Title'), '', false, 'https://example.com/v-144p.mp4', null, false, false, false, false, 0);
  const rep = replaceArgs(args);
  assert.equal(rep.title, 'Short Title');
  assert.equal(rep.id, '74163291');
});
