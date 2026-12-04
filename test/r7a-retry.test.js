'use strict';
/**
 * r7a retry tests (round 7, item 39): a refused route is a
 * transport error, so the ladders retry it on the next route
 * instead of failing the job with the dead route's error.
 * A genuinely terminal answer stays terminal.
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');

const { isTransportError, isInfoRetryable } = require('../src/yt');

test('isTransportError: a refused SOCKS connection is retryable', () => {
  assert.equal(isTransportError("ERROR: [facebook] 1: Unable to download webpage: SocksHTTPSConnection(host='www.facebook.com', port=443): Failed to establish a new connection: [WinError 10061] No connection could be made because the target machine actively refused it"), true);
  assert.equal(isTransportError('ERROR: [TikTok] 1: Unable to download webpage: Failed to perform, curl: (7) Failed to connect to www.tiktok.com:443 over proxy 127.0.0.1 after 0 ms: Could not connect to server.'), true);
  assert.equal(isInfoRetryable("Failed to establish a new connection: [WinError 10061] actively refused", false), true);
});

test('isTransportError: the old wordings still match, terminal errors still do not', () => {
  assert.equal(isTransportError('Connection to api.x.com timed out. (connect timeout=15.0)'), true);
  assert.equal(isTransportError('EOFError: 4 bytes missing'), true);
  assert.equal(isTransportError('ERROR: [youtube] dQw4w9WgXcQ: Private video. Sign in if you have been granted access to this video'), false);
  assert.equal(isInfoRetryable('ERROR: [youtube] dQw4w9WgXcQ: Private video', false), false);
  assert.equal(isInfoRetryable('Video unavailable', false), false);
});
