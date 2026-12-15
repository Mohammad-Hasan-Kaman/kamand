'use strict';
const test=require('node:test');
const assert=require('node:assert');
const fs=require('fs');
const path=require('path');
const li=require('../src/linkedin');
const root=path.join(__dirname,'..');
const read=(f)=>fs.readFileSync(path.join(root,f),'utf8').replace(/\r\n/g,'\n');
const pad='x'.repeat(1200);
const page=(og)=>`<html><head><title>T | A | LinkedIn</title>${og}</head><body>${pad}</body></html>`;

test('6.2.22: short-link hidden resolve can reassign finalUrl (const bug)',()=>{
 const main=read('main.js');
 assert.ok(main.includes('let finalUrl = await new Promise'));
 assert.ok(!main.includes('const finalUrl = await new Promise'));
});
test('6.2.22: every post shape is a LinkedIn post URL',()=>{
 for(const u of [
  'https://www.linkedin.com/posts/a-share-7538192161553534976-Cvhy/',
  'https://www.linkedin.com/feed/update/urn:li:activity:7530668810178166784/',
  'https://www.linkedin.com/feed/update/urn:li:ugcPost:7530668810178166784/',
  'https://www.linkedin.com/embed/feed/update/urn:li:share:7538192161553534976',
  'https://www.linkedin.com/company/nasa/posts/x-activity-7530668810178166784-y/',
  'https://www.linkedin.com/pulse/some-article-author/',
  'https://www.linkedin.com/video/live/urn:li:ugcPost:7530668810178166784/',
  'https://www.linkedin.com/events/1234567890/',
 ]) assert.equal(li.isLinkedInPostUrl(u),true,u);
 assert.equal(li.isLinkedInPostUrl('https://www.linkedin.com/in/someone/'),false);
});
test('6.2.22: image kinds beyond feedshare are detected',()=>{
 for(const kind of ['feedshare-shrink_800','image-shrink_800','article-cover_image-shrink_600','document-cover_image-shrink_480']){
  const img=`https://media.licdn.com/dms/image/v2/D4E22AQ/x/${kind}/0/123?e=1`;
  const p=li.parseLinkedInPost(page(`<meta property="og:image" content="${img}">`),'https://www.linkedin.com/posts/x/');
  assert.equal(p && p.kind,'image',kind);
 }
});
test('6.2.22: avatar/logo og:image is not post media, later feedshare wins',()=>{
 const avatar='https://media.licdn.com/dms/image/v2/D4E03AQ/x/profile-displayphoto-shrink_200_200/0/123';
 const photo='https://media.licdn.com/dms/image/v2/D4E22AQ/x/feedshare-shrink_800/0/456';
 const p=li.parseLinkedInPost(page(`<meta property="og:image" content="${avatar}"><meta property="og:image" content="${photo}">`),'https://www.linkedin.com/posts/x/');
 assert.equal(p && p.kind,'image');
 assert.equal(p.imageUrl,photo);
 const none=li.parseLinkedInPost(page(`<meta property="og:image" content="${avatar}">`),'https://www.linkedin.com/posts/x/');
 assert.equal(none,null);
});
test('6.2.22: og:video:secure_url video post detected',()=>{
 const cover='https://media.licdn.com/dms/image/v2/D4E05AQ/x/videocover-high/0/123';
 const vid='https://dms.licdn.com/playlist/vid/v2/D4E05AQ/abc/mp4-720p-30fp-crf28/0/123?e=1';
 const p=li.parseLinkedInPost(page(`<meta property="og:image" content="${cover}"><meta property="og:video:secure_url" content="${vid}">`),'https://www.linkedin.com/posts/x/');
 assert.equal(p && p.kind,'video');
 assert.equal(p.videos[0].height,720);
});

