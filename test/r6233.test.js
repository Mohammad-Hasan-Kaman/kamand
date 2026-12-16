'use strict';
/* 6.2.33: Telegram photo posts resolve through the embed page. */
const { test } = require('node:test');
const assert = require('node:assert');
const telegram = require('../src/telegram');

const EMBED = `<div class="tgme_widget_message">
<a class="tgme_widget_message_photo_wrap 123 456" href="https://t.me/chan/352" style="width:800px;background-image:url('https://cdn4.telesco.pe/file/AAA')"></a>
<div class="tgme_widget_message_text js-message_text" dir="auto">عنوان پست<br>خط دوم &amp; ادامه</div>
</div>`;

test('telegram post parts and embed url', () => {
  assert.deepEqual(telegram.telegramPostParts('https://t.me/mohaka_programmer/352'),
    { channel: 'mohaka_programmer', id: '352' });
  assert.equal(telegram.telegramEmbedUrl('https://t.me/mohaka_programmer/352'),
    'https://t.me/mohaka_programmer/352?embed=1');
  assert.equal(telegram.isTelegramPostUrl('https://t.me/mohaka_programmer'), false);
  assert.equal(telegram.isTelegramPostUrl('https://example.com/a/1'), false);
});

test('embed page shapes the photo and caption', () => {
  const p = telegram.parseTelegramEmbed(EMBED, 'https://t.me/chan/352');
  assert.equal(p.photos.length, 1);
  assert.equal(p.photos[0].url, 'https://cdn4.telesco.pe/file/AAA');
  assert.equal(p.title, 'عنوان پست');
  assert.match(p.description, /خط دوم & ادامه/);
});

test('album photos keep order, duplicates and avatars stay out', () => {
  const html = EMBED + EMBED.replace('AAA', 'BBB') + EMBED;
  const p = telegram.parseTelegramEmbed(html, 'https://t.me/chan/352');
  assert.deepEqual(p.photos.map((x) => x.url),
    ['https://cdn4.telesco.pe/file/AAA', 'https://cdn4.telesco.pe/file/BBB']);
  assert.equal(telegram.parseTelegramEmbed('<div>text only</div>', 'https://t.me/chan/1'), null);
});
