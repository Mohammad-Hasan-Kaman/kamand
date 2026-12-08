'use strict';
// Round 19, item 7: an active download had no findable cancel.
// The hunt's probe of a BBB 720p download (9%, 15.3 / 156.4 MB)
// found only "retry", "open download folder" and "remove" on the
// row - a text search for cancel found nothing, and clicking
// "cancel" returned null. The code DID have a cancel: an icon-only
// "x" button (mk('x', () => cancelJob(j), T.cancel)) that no user
// could recognise without hovering for its tooltip.
// Active jobs now get a labelled text button ("Cancel" in the
// user's language) instead of the bare icon. Pause is untouched -
// its icon button stays, and the pause behaviour is unchanged.
// The cancel path itself is verified at the engine level below:
// yt.cancel kills the running child and emits 'canceled', which
// is what cancelJob relies on for downloading/merging jobs.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const i18n = require('../src/i18n');
const { YtdlpService } = require('../src/yt');

const appSrc = fs.readFileSync(path.join(__dirname, '..', 'renderer', 'app.js'), 'utf8');

test('item 7: an active job gets a labelled text cancel button, not an icon-only x', () => {
  assert.ok(appSrc.includes("if (['queued', 'downloading', 'merging', 'paused'].includes(j.status)) mkText(T.cancel, () => cancelJob(j), T.cancel);"),
    'paintJob must offer a labelled cancel button for every active status');
  assert.ok(appSrc.includes("b.className = 'btn btn-small'; b.textContent = label;"),
    'the labelled button must show its text, not an icon');
  assert.ok(!appSrc.includes("mk('x', () => cancelJob(j), T.cancel)"),
    'no icon-only cancel button may remain');
});

test('item 7: pause keeps its icon button and its behaviour', () => {
  assert.ok(appSrc.includes("if (j.status === 'downloading' || j.status === 'merging') mk('pause', () => pauseJob(j), T.pause);"),
    'the pause icon button is unchanged');
});

test('item 7: cancel is labelled in every language', () => {
  for (const lang of i18n.langs) {
    const dict = i18n.getI18n(lang);
    assert.equal(typeof dict.cancel, 'string', `${lang}.cancel missing`);
    assert.ok(dict.cancel.trim().length > 0, `${lang}.cancel empty`);
  }
  assert.equal(i18n.getI18n('fa').cancel, 'لغو');
  assert.equal(i18n.getI18n('en').cancel, 'Cancel');
});

test('item 7: cancelJob still reaches the engine cancel for a running job', () => {
  assert.ok(appSrc.includes("if (was === 'downloading' || was === 'merging') await K.cancel(j.id);"),
    'cancelJob must call K.cancel for downloading/merging jobs');
});

test('item 7: the engine cancel kills the running child and reports canceled', () => {
  const svc = new YtdlpService('/nonexistent-vendor-dir', { jsRuntime: '' });
  let killed = false;
  let event = null;
  svc._jobs.set('j1', { kill: () => { killed = true; } });
  svc.on('event', (e) => { event = e; });
  svc.cancel('j1');
  assert.equal(killed, true, 'cancel must kill the running download child');
  assert.equal(svc._jobs.size, 0, 'the cancelled job leaves the active set');
  assert.deepEqual(event, { id: 'j1', type: 'canceled' }, 'cancel must emit the canceled event the row relies on');
  // A cancel for an unknown id stays silent - no phantom event.
  event = null;
  svc.cancel('no-such-job');
  assert.equal(event, null, 'cancelling an unknown id must not emit');
});
