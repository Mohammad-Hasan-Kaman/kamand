'use strict';
/**
 * Kamand - Telegram photo-post resolver (pure parts).
 *
 * yt-dlp's Telegram extractor only knows video posts: a photo
 * post dies with no formats and the card said "this post has
 * no video or photo" while the photo sat in the post's own
 * embed page (measured live 2026-12-16, t.me/mohaka_programmer
 * /352 and /353 - both banner photo posts). The embed page
 * (t.me/<channel>/<id>?embed=1) carries the post's photo as a
 * tgme_widget_message_photo_wrap background-image on
 * cdn*.telesco.pe, and the caption as tgme_widget_message_text.
 * Pure functions only; the fetch lives in src/yt.js.
 */

function hostOf(url) {
  try { return new URL(String(url || '')).hostname.replace(/^www\./, '').toLowerCase(); }
  catch (_) { return ''; }
}

/** Channel + post id of a t.me post URL, or null. */
function telegramPostParts(url) {
  const h = hostOf(url);
  if (h !== 't.me' && h !== 'telegram.me' && h !== 'telegram.dog') return null;
  try {
    const m = /^\/(?:s\/)?([A-Za-z0-9_]{3,})\/(\d+)\/?$/.exec(new URL(String(url)).pathname);
    return m ? { channel: m[1], id: m[2] } : null;
  } catch (_) { return null; }
}

function isTelegramPostUrl(url) {
  return !!telegramPostParts(url);
}

/** The post's embed page - the one page that names only this post. */
function telegramEmbedUrl(url) {
  const p = telegramPostParts(url);
  return p ? `https://t.me/${p.channel}/${p.id}?embed=1` : '';
}

function decodeEntities(s) {
  return String(s || '')
    .replace(/&quot;/g, '"').replace(/&#0?39;/g, "'").replace(/&apos;/g, "'")
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&');
}

/**
 * Shape an embed page into the post's photo(s):
 * { id, channel, title, description, photos: [{url, thumb}] }
 * or null when the page carries no post photo (text-only post,
 * protected channel, wall). A grouped album carries several
 * photo wraps; every one is returned in page order.
 */
function parseTelegramEmbed(html, pageUrl) {
  const text = String(html || '');
  if (!text) return null;
  const parts = telegramPostParts(pageUrl);
  const photos = [];
  const seen = new Set();
  const re = /tgme_widget_message_photo_wrap[^>]*style="[^"]*background-image:url\('([^']+)'\)/g;
  let m;
  while ((m = re.exec(text))) {
    const u = decodeEntities(m[1]);
    if (!/^https:\/\/cdn\d*\.telesco\.pe\//.test(u) || seen.has(u)) continue;
    seen.add(u);
    photos.push({ url: u, thumb: u });
  }
  if (!photos.length) return null;
  let caption = '';
  const cm = /tgme_widget_message_text[^>]*>([\s\S]*?)<\/div>/.exec(text);
  if (cm) {
    caption = decodeEntities(cm[1].replace(/<br\s*\/?>/gi, '\n').replace(/<[^>]+>/g, ''))
      .replace(/[ \t]+/g, ' ').trim();
  }
  const title = caption.split('\n').map((l) => l.trim()).filter(Boolean)[0]
    || (parts ? `Telegram post ${parts.id}` : 'Telegram photo');
  return {
    id: parts ? `${parts.channel}-${parts.id}` : '',
    channel: parts ? parts.channel : '',
    title: title.slice(0, 200),
    description: caption.slice(0, 1200),
    photos,
  };
}

module.exports = {
  telegramPostParts, isTelegramPostUrl, telegramEmbedUrl, parseTelegramEmbed,
};
