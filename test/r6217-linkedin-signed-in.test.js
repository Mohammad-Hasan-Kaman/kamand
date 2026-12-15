// 6.2.17: signed in to LinkedIn, yet the app still said sign-in
// was needed. A short link resolved onto a /login?session_redirect=
// page handed yt-dlp the login page (403 = "sign in first"), and
// a refusal that arrived while the session already held the auth
// cookie still earned the login offer in detail, scan and queue.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const psc = require('../src/pagescan');

test('linkedinRedirectTarget unwraps the post a login redirect carries', () => {
  assert.equal(
    psc.linkedinRedirectTarget('https://www.linkedin.com/login?session_redirect=https%3A%2F%2Fwww.linkedin.com%2Fposts%2Fx-activity-1'),
    'https://www.linkedin.com/posts/x-activity-1');
  assert.equal(
    psc.linkedinRedirectTarget('https://www.linkedin.com/uas/login?session_redirect=%2Fposts%2Fy'),
    'https://www.linkedin.com/posts/y');
  assert.equal(psc.linkedinRedirectTarget('https://www.linkedin.com/login?session_redirect=https://evil.example/x'), '');
  assert.equal(psc.linkedinRedirectTarget('https://www.linkedin.com/posts/x'), '');
  assert.equal(psc.linkedinRedirectTarget('https://lnkd.in/p/dVvxDWjJ'), '');
  assert.equal(psc.linkedinRedirectTarget(''), '');
  assert.equal(psc.linkedinRedirectTarget(null), '');
});

test('a signed-in refusal never earns the login offer', () => {
  assert.equal(psc.isLoginRequiredError('linkedin-signed-in-refused', 'https://lnkd.in/p/dVvxDWjJ'), false);
  // The anonymous wall still does.
  assert.equal(psc.isLoginRequiredError('HTTP Error 403: Forbidden', 'https://lnkd.in/p/dVvxDWjJ'), true);
});

test('main tags signed-in refusals and suppresses scan needsLogin', () => {
  const main = fs.readFileSync(path.join(__dirname, '..', 'main.js'), 'utf8');
  assert.ok(main.includes('async function linkedinSignedIn()'));
  assert.ok((main.match(/linkedin-signed-in-refused/g) || []).length >= 2);
  assert.ok(main.includes('pagescan.linkedinRedirectTarget(finalUrl)'));
  assert.ok(main.includes('needsLogin = false'));
  const app = fs.readFileSync(path.join(__dirname, '..', 'renderer', 'app.js'), 'utf8');
  assert.ok((app.match(/linkedin-signed-in-refused/g) || []).length >= 2,
    'detail and queue wording both map the tag to the plain answer');
});
