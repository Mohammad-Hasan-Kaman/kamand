'use strict';
// Round 19, item 9: raw engine errors reached the user. The hunt
// found zombie rows reading "Error invoking remote method
// 'yt:download': Error: tunnel-unavailable", a Pinterest pin's raw
// yt-dlp text telling the user to open a yt-dlp GitHub issue, and
// TikTok's raw 451 text. Known engine failures now map to short
// human words in the user's language, on both surfaces that show
// them: terminalErrorText (queue rows, and the pump's own invoke
// rejection) and friendlyError (the detail page). The raw text is
// never the main message any more - unknown errors still keep
// their (capped) raw wording, since there is nothing better to say.
// The two mappers are pure functions over (T, message), so they
// are extracted from the renderer source and run here for real,
// with the fa dictionary, instead of only asserting on source text.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const i18n = require('../src/i18n');

const appSrc = fs.readFileSync(path.join(__dirname, '..', 'renderer', 'app.js'), 'utf8')
  // The tree ships CRLF; normalize so the '\n}\n' terminator in extract() matches on either ending.
  .replace(/\r\n/g, '\n');

// Both mappers end with a closing brace at column 0; the first
// such brace after the function start is the function's end.
function extract(name) {
  const start = appSrc.indexOf(`function ${name}(`);
  assert.ok(start >= 0, `${name} not found in renderer/app.js`);
  const end = appSrc.indexOf('\n}\n', start);
  assert.ok(end > start, `${name} has no column-0 closing brace`);
  return appSrc.slice(start, end + 3);
}

const T = i18n.getI18n('fa');
const factory = new Function('T', 'accountOpts',
  `${extract('terminalErrorText')}\n${extract('friendlyError')}\nreturn { terminalErrorText, friendlyError };`);
const { terminalErrorText, friendlyError } = factory(T, () => null);

const ZOMBIE = "Error invoking remote method 'yt:download': Error: tunnel-unavailable";
const PIN_NO_FORMATS = 'ERROR: [Pinterest] 244812929739519212: No video formats found!; please report this issue on https://github.com/yt-dlp/yt-dlp/issues?q= , filling out the appropriate issue template. Please make sure you are using the latest version.';
const TIKTOK_451 = 'ERROR: [TikTok] 7610531417658871070: Unable to download webpage: HTTP Error 451: Unavailable For Legal Reasons';

test('item 9: the new error strings exist in every language and carry no raw text', () => {
  for (const lang of i18n.langs) {
    const dict = i18n.getI18n(lang);
    for (const key of ['errTunnelNotReady', 'errTikTokBlocked', 'errNoVideoFormats', 'errFetchTimeout']) {
      assert.equal(typeof dict[key], 'string', `${lang}.${key} missing`);
      assert.ok(dict[key].trim().length > 0, `${lang}.${key} empty`);
      assert.ok(!/tunnel-unavailable|github\.com|Error invoking|No video formats found/.test(dict[key]),
        `${lang}.${key} must not contain raw engine wording`);
    }
  }
  assert.equal(T.errTunnelNotReady, 'مسیر جایگزین هنوز آماده نیست. چند ثانیه صبر کنید و دوباره تلاش کنید.');
  assert.equal(T.errNoVideoFormats, 'این پین ویدیو ندارد.');
});

test('item 9: the zombie tunnel row maps to human words, prefix and code gone', () => {
  const out = terminalErrorText({ platform: 'youtube' }, ZOMBIE);
  assert.equal(out, T.errTunnelNotReady);
  assert.ok(!/Error invoking|tunnel-unavailable/.test(out), 'no raw IPC/engine text remains');
});

test('item 9: the Pinterest no-formats error maps to the pin wording, never the GitHub ask', () => {
  const out = terminalErrorText({ platform: 'pinterest' }, PIN_NO_FORMATS);
  assert.equal(out, T.errNoVideoFormats);
  assert.ok(!/github\.com|report this issue/.test(out), 'the user is never asked to file a yt-dlp issue');
  // The same words on another host do not borrow the pin wording:
  // YouTube answers "No video formats found" while rotating clients.
  assert.equal(
    terminalErrorText({ platform: 'youtube' }, 'ERROR: [youtube] x: No video formats found!'),
    T.noMediaFound);
});

test('item 9: the TikTok 451 maps to the blocked-route wording, gated on TikTok', () => {
  assert.equal(terminalErrorText({ platform: 'tiktok' }, TIKTOK_451), T.errTikTokBlocked);
  assert.ok(!/451|Unavailable For Legal/.test(terminalErrorText({ platform: 'tiktok' }, TIKTOK_451)),
    'no raw HTTP code remains in the TikTok message');
  assert.notEqual(
    terminalErrorText({ platform: 'youtube' }, 'HTTP Error 451: Unavailable For Legal Reasons'),
    T.errTikTokBlocked,
    'another site\'s 451 must not borrow the TikTok wording');
});

test('item 9: a timeout maps to the slow-fetch wording', () => {
  assert.equal(
    terminalErrorText({ platform: 'youtube' }, 'ERROR: [youtube] x: timed out after 30s'),
    T.errFetchTimeout);
});

test('item 9: an unknown error maps to plain words (6.2.28)', () => {
  const out = terminalErrorText({ platform: 'youtube' }, 'ERROR: something nobody mapped ' + 'x'.repeat(500));
  assert.equal(out, T.downloadFailed, 'raw engine text never stays the answer');
  assert.equal(
    terminalErrorText({ platform: 'dailymotion' }, 'ERROR: [dailymotion] xbt11zm: Not found.'),
    T.errNotFound);
});

test('item 9: the detail page maps the same failures', () => {
  assert.equal(friendlyError(ZOMBIE), T.errTunnelNotReady);
  assert.equal(friendlyError(TIKTOK_451, 'https://www.tiktok.com/@x/video/1'), T.errTikTokBlocked);
  const pin = friendlyError(PIN_NO_FORMATS, 'https://www.pinterest.com/pin/244812929739519212/');
  assert.equal(pin, T.errNoVideoFormats);
  assert.ok(!/github\.com/.test(pin), 'no GitHub ask on the detail page either');
  assert.equal(friendlyError('ERROR: timed out'), T.errFetchTimeout);
  // 6.2.28: unknown errors are plain words, no raw tail.
  assert.equal(friendlyError('ERROR: something odd'), T.fetchFailed);
  assert.equal(
    friendlyError('ERROR: [dailymotion] xbt11zm: Not found.', 'https://www.dailymotion.com/video/xbt11zm'),
    T.errNotFound);
});

test('item 9: the pump invoke rejection goes through the same mapping', () => {
  assert.ok(appSrc.includes('j.error = terminalErrorText(j, String(e && e.message || e));'),
    'the pump catch must map its rejection instead of storing it raw');
  assert.ok(!appSrc.includes("j.error = String(e && e.message || e).slice(0, 240);"),
    'no raw invoke rejection may land on a row');
});
