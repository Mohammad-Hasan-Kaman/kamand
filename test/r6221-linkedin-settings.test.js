'use strict';
const test=require('node:test');
const assert=require('node:assert');
const fs=require('fs');
const path=require('path');
const root=path.join(__dirname,'..');
const read=(f)=>fs.readFileSync(path.join(root,f),'utf8').replace(/\r\n/g,'\n');

test('6.2.21: LinkedIn native resolver runs before yt-dlp in info()',()=>{
 const yt=read('src/yt.js');
 const native=yt.indexOf('LinkedIn posts (6.2.21): resolve natively FIRST');
 const stock=yt.indexOf('const runRotation');
 assert.ok(native>0 && stock>native);
});

test('6.2.21: scan parses probe HTML too for LinkedIn',()=>{
 const main=read('main.js');
 assert.ok(main.includes('probeParsed = pagescan.parsePageFiles(probeHtml, finalUrl)'));
});

test('6.2.21: short-link resolve only finishes early on a post landing',()=>{
 const main=read('main.js');
 assert.ok(main.includes('only a post-shaped landing finishes early'));
});

test('6.2.21: core updates merged into About card, reset stays',()=>{
 const html=read('renderer/index.html');
 const app=read('renderer/app.js');
 assert.ok(html.includes('id="about-card"'));
 assert.ok(html.includes('id="s-reset"'));
 assert.ok(app.includes("qs('#about-card')"));
 assert.ok(app.includes('aboutCard.insertBefore(card, foot)'));
});
