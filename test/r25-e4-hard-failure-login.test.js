'use strict';
/**
 * Round 25, E4: definite login / age / region failures are
 * terminal - they must fail at once with their human message,
 * never re-queue for ever. Covers the whole E4 family in one
 * place (age gate, Vimeo login wall, region lock, members-only):
 *   ERROR: [youtube] ... Sign in to confirm your age
 *   ERROR: [vimeo] ... The web client only works when logged-in
 *   ERROR: [youtube] ... The uploader has not made this video
 *     available in your country
 *   ERROR: [youtube] ... Join this channel to get access to
 *     members-only content
 * The queue part runs against src/queue.js directly; the
 * renderer part is source-level (renderer/app.js needs a full
 * DOM), following test/fix-round.test.js.
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const Q = require('../src/queue');
const I18N = require('../src/i18n');

const job = (id, over) => ({ id, status: 'queued', priority: 0, seq: 0, ...over });

// The four wordings, verbatim as yt-dlp reports them (the geo and
// members wordings are the extractor's own sentences; the age and
// Vimeo ones are quoted in the round-25 hunt, E4).
const E4 = {
  age: 'ERROR: [youtube] abc123: Sign in to confirm your age. This video may be inappropriate for some users.',
  vimeo: 'ERROR: [vimeo] 76979871: The web client only works when logged-in',
  geo: 'ERROR: [youtube] abc123: The uploader has not made this video available in your country',
  geoShort: 'ERROR: [youtube] abc123: This video is not available in your country',
  members: 'ERROR: [youtube] abc123: Join this channel to get access to members-only content',
};

test('E4: every login / age / region wording is a hard failure, never retryable', () => {
  for (const [name, m] of Object.entries(E4)) {
    assert.equal(Q.isRetryableFailure(m), false, `${name}: ${m}`);
  }
  // The age gate must not be confused with the retryable bot wall:
  // "not a bot" stays hard too, but a plain transport cut still resumes.
  assert.equal(Q.isRetryableFailure("Sign in to confirm you're not a bot"), false);
  assert.equal(Q.isRetryableFailure('socket hang up'), true);
  assert.equal(Q.isRetryableFailure('HTTP 503'), true);
  assert.equal(Q.isRetryableFailure('HTTP 429'), true);
  assert.equal(Q.isRetryableFailure('fragment 12 failed'), true);
});

test('E4: retryPlanFor never re-queues these failures, at attempt 1 or 501', () => {
  for (const [name, m] of Object.entries(E4)) {
    const retryable = Q.isRetryableFailure(m);
    assert.deepEqual(Q.retryPlanFor(job('x'), retryable),
      { retry: false, attempt: 0, delayMs: 0 }, `${name} at attempt 1`);
    assert.equal(Q.retryPlanFor(job('x', { retryCount: 500 }), retryable).retry,
      false, `${name} at attempt 501 still does not retry`);
  }
});

test('E4: isGeoBlocked is the per-egress carve-out, not a second hard list', () => {
  assert.equal(Q.isGeoBlocked(E4.geo), true);
  assert.equal(Q.isGeoBlocked(E4.geoShort), true);
  assert.equal(Q.isGeoBlocked('ERROR: [youtube] abc123: This video is geo-restricted'), true);
  // A plain hard failure is not geo: it earns no route flip.
  assert.equal(Q.isGeoBlocked(E4.age), false);
  assert.equal(Q.isGeoBlocked(E4.vimeo), false);
  assert.equal(Q.isGeoBlocked(E4.members), false);
  assert.equal(Q.isGeoBlocked('ERROR: Video unavailable'), false);
  assert.equal(Q.isGeoBlocked('socket hang up'), false);
  assert.equal(Q.isGeoBlocked(''), false);
  assert.equal(typeof Q.isGeoBlocked, 'function');
});

const appJs = fs.readFileSync(path.join(__dirname, '..', 'renderer', 'app.js'), 'utf8');

function fnBody(signature) {
  const start = appJs.indexOf(signature);
  assert.notEqual(start, -1, `${signature} not found in renderer/app.js`);
  return appJs.slice(start, appJs.indexOf('\n}', start));
}

test('E4: terminalErrorText shows the human message for each family', () => {
  const body = fnBody('function terminalErrorText(');
  // Age gate gets its own message, ahead of the bot-check hint it
  // used to borrow ("Sign in to confirm" matches both).
  assert.match(body, /confirm your age\|age\[- \]restricted/);
  const ageAt = body.indexOf('confirm your age');
  assert.ok(body.indexOf('T.ageGateNeeded', ageAt) > ageAt,
    'the age gate must return T.ageGateNeeded');
  assert.ok(body.indexOf('T.ageGateNeeded') < body.indexOf('T.botCheckHint'),
    'the age branch must sit before the bot-check branch');
  // Region lock gets its own message, not the raw extractor text.
  assert.match(body, /not made this video available in your country\|not available in your \(country\|region\)/);
  const geoAt = body.indexOf('not made this video available in your country');
  assert.ok(body.indexOf('T.errGeoBlocked', geoAt) > geoAt,
    'the region lock must return T.errGeoBlocked');
  // Vimeo login wall and members-only reach the login hint.
  assert.match(body, /only works when logged-in\|members-only\|join this channel/);
  const loginAt = body.indexOf('only works when logged-in');
  assert.ok(body.indexOf('T.loginNeededHint', loginAt) > loginAt,
    'the login-wall wording must return T.loginNeededHint');
});

test('E4: a geo failure still earns its one direct-first route flip', () => {
  // The flip is per-egress: direct-first to the tunnel, then the
  // hard list ends the job. Without this the HARD_FAILURE change
  // would fail a geo-blocked direct-first job at once, never
  // trying the tunnel exit in another country.
  assert.match(appJs, /Q\.isGeoBlocked\(e\.message\)/,
    'the error handler must consult Q.isGeoBlocked');
  const flipAt = appJs.indexOf('Q.isGeoBlocked(e.message)');
  assert.ok(appJs.indexOf("j.routePolicy === 'direct-first'", flipAt - 400) > -1,
    'the geo flip allowance belongs to the direct-first branch');
  // The tunnel-to-direct flip for geo is untouched (it never
  // consulted isRetryableFailure).
  assert.match(appJs, /451\|Unavailable For Legal\|not available in your \(country\|region\)\|geo\/i\.test\(String\(e\.message/);
});

test('E4: the new strings exist in fa and en (both keys are in all 7 locales, per i18n key symmetry)', () => {
  const fa = I18N.getI18n('fa');
  assert.match(fa.ageGateNeeded, /محدودبه‌سن/);
  assert.match(fa.errGeoBlocked, /در کشور شما در دسترس نیست/);
  const en = I18N.getI18n('en');
  assert.match(en.ageGateNeeded, /age-restricted/);
  assert.match(en.errGeoBlocked, /not available in your country/);
});
