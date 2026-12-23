import { test } from 'node:test';
import assert from 'node:assert/strict';
import puppeteer from 'puppeteer';
import { readFile } from 'node:fs/promises';
import { normalizeTarget, parsePage, parseProfileEmbed, server } from './server.js';
import { collectPublicPage } from './extension/collect.js';
import { collectPublicXPage } from './extension/collect-x.js';
import { externalTarget } from './public/target.js';

function playableAudioFixture() {
  const audio = Buffer.alloc(44 + 80000);
  audio.fill(128, 44);
  audio.write('RIFF', 0);
  audio.writeUInt32LE(audio.length - 8, 4);
  audio.write('WAVEfmt ', 8);
  audio.writeUInt32LE(16, 16);
  audio.writeUInt16LE(1, 20);
  audio.writeUInt16LE(1, 22);
  audio.writeUInt32LE(8000, 24);
  audio.writeUInt32LE(8000, 28);
  audio.writeUInt16LE(1, 32);
  audio.writeUInt16LE(8, 34);
  audio.write('data', 36);
  audio.writeUInt32LE(80000, 40);
  return audio;
}

test('normalizes X handles and direct links without confusing Instagram or permitting external URLs', () => {
  for (const value of ['@deerassociation', 'x:deerassociation', 'https://twitter.com/deerassociation', 'mobile.x.com/deerassociation']) {
    assert.equal(normalizeTarget(value, 'x'), 'x:/deerassociation/');
  }
  assert.equal(normalizeTarget('https://x.com/deerassociation/status/2062523845471318365/photo/1?ref=test'), 'x:/deerassociation/status/2062523845471318365/');
  assert.equal(externalTarget('x:/deerassociation/status/2062523845471318365/'), 'https://x.com/deerassociation/status/2062523845471318365/');
  assert.equal(normalizeTarget('https://instagram.com/nasa/', 'x'), '/nasa/');
  for (const value of ['https://x.com.evil.example/deerassociation', 'http://x.com/deerassociation', 'https://user@x.com/deerassociation', 'https://x.com:123/deerassociation', 'x:has.dots', 'x:home', 'x:/deerassociation/../../secret', 'https://x.com/deerassociation/status/99999999999999999999']) {
    assert.throws(() => normalizeTarget(value, 'x'), value);
  }
});

test('serialized X collector reads public text, media, dates and metadata without publishing protected media or request tokens', async () => {
  const browser = await puppeteer.launch();
  try {
    const page = await browser.newPage();
    await page.setRequestInterception(true);
    page.on('request', request => request.respond(request.url().includes('/graphql/')
      ? { contentType: 'application/json', headers: { 'Access-Control-Allow-Origin': '*' }, body: JSON.stringify({
        guest_token: 'must-not-be-published',
        tweets: [
          { __typename: 'Tweet', rest_id: '2054659538029072672', core: { user_results: { result: { privacy: { protected: false } } } }, media_entities2: [{
            media_url_https: 'https://pbs.twimg.com/amplify_video_thumb/2054659405904297984/poster.jpg',
            video_info: { variants: [
              { content_type: 'video/mp4', bitrate: 9999999, url: 'https://evil.example/video.mp4' },
              { content_type: 'video/mp4', bitrate: 2000, url: 'https://video.twimg.com/best.mp4' },
              { content_type: 'video/mp4', bitrate: 1000, url: 'https://video.twimg.com/low.mp4' }
            ] }
          }] },
          { __typename: 'Tweet', rest_id: '2062523845471318366', core: { user_results: { result: { privacy: { protected: true } } } }, media_entities2: [{ media_url_https: 'https://pbs.twimg.com/private.jpg' }] }
        ]
      }) }
      : request.resourceType() === 'image' || request.resourceType() === 'media'
        ? { status: 404, body: '' }
        : { contentType: 'text/html', body: `
          <meta property="og:url" content="https://x.com/deerassociation"><meta property="og:description" content="Public conservation bio">
          <meta property="og:image" content="https://pbs.twimg.com/profile_images/avatar.jpg">
          <h1>National Deer Association</h1><p>22.8K posts · 366 Following · 55.4K Followers</p>
          <a href="https://deerassociation.com/">deerassociation.com</a>
          <article><a href="/deerassociation/status/2062523845471318365">Jun 4</a><div dir="auto" class="whitespace-pre-wrap">Public text-only update</div><img src="https://evil.example/image.jpg">
            <div data-slot="embedded-tweet-frame" data-href="/quoteduser/status/2000717625869971869"><article><div dir="auto" class="whitespace-pre-wrap">Quoted public photos</div><img src="https://pbs.twimg.com/media/quote-one.jpg"><img src="https://pbs.twimg.com/media/quote-two.jpg"><a href="/wronguser/status/1833951636005552366"><time datetime="2024-09-11T12:00:00Z">Nested reference</time></a></article></div></article>
          <article><a href="/deerassociation/status/2054659538029072672">May 13</a><div data-testid="tweetText">Giving Day video</div><video poster="https://pbs.twimg.com/amplify_video_thumb/2054659405904297984/poster.jpg"></video><img src="https://pbs.twimg.com/amplify_video_thumb/2054659405904297984/poster.jpg"></article>
          <article><a href="/deerassociation/status/2000717625869971868"><time datetime="2025-12-16T12:00:00Z">Dec 16</time></a><div data-testid="tweetText">Two photos</div><img src="https://pbs.twimg.com/media/one.jpg"><img src="https://pbs.twimg.com/media/two.jpg"><div data-slot="embedded-tweet-frame" data-href="/privateuser/status/2062523845471318366"><article><div data-testid="tweetText">Private caption</div><img src="https://pbs.twimg.com/private.jpg"></article></div></article>
          <article><a href="/deerassociation/status/2062523845471318366">Jun 4</a><div data-testid="tweetText">Private caption</div></article>` }));
    await page.goto('https://x.com/deerassociation');
    await page.addScriptTag({ content: await readFile(new URL('./extension/x-media.js', import.meta.url), 'utf8') });
    await page.evaluate(() => fetch('https://x.com/graphql/fixture'));
    await page.waitForFunction(() => document.getElementById('quietly-x-media')?.textContent.includes('best.mp4'));
    const data = await page.evaluate(collectPublicXPage, { path: 'x:/deerassociation/', limit: 3 });
    assert.equal(data.items.length, 3);
    assert.equal(data.bio, 'Public conservation bio');
    assert.equal(data.countLabels.followers, '55.4K');
    assert.equal(data.links[0].url, 'https://deerassociation.com/');
    assert.equal(data.items[0].image, '');
    assert.equal(data.items[0].description, 'Public text-only update');
    assert.equal(data.items[0].hasPostDetails, true);
    assert.equal(data.items[0].publishedAt, '2026-06-04T13:16:19.257Z');
    assert.equal(data.items[0].quote.username, 'quoteduser');
    assert.equal(data.items[0].quote.description, 'Quoted public photos');
    assert.deepEqual(data.items[0].quote.media.map(item => item.image), ['https://pbs.twimg.com/media/quote-one.jpg', 'https://pbs.twimg.com/media/quote-two.jpg']);
    assert.notEqual(data.items[0].quote.publishedAt, '2024-09-11T12:00:00.000Z');
    assert.equal(data.items[1].video, 'https://video.twimg.com/best.mp4');
    assert.equal(data.items[1].media[0].video, 'https://video.twimg.com/best.mp4');
    assert.equal(data.items[1].publishedAt, '2026-05-13T20:26:22.251Z');
    assert.equal(data.items[2].kind, 'carousel');
    assert.equal(data.items[2].publishedAt, '2025-12-16T12:00:00.000Z');
    assert.deepEqual(data.items[2].quote, { unavailable: true });
    assert.ok(!JSON.stringify(data).includes('Private caption'));
    const post = await page.evaluate(collectPublicXPage, { path: 'x:/deerassociation/status/2054659538029072672/', limit: 3 });
    assert.equal(post.media.length, 1);
    assert.equal(post.mediaType, 'video');
    assert.equal(post.warning, undefined);
    const quotedPost = await page.evaluate(collectPublicXPage, { path: 'x:/deerassociation/status/2062523845471318365/', limit: 3 });
    assert.equal(quotedPost.image, '');
    assert.equal(quotedPost.quote.media.length, 2);
    const privatePost = await page.evaluate(collectPublicXPage, { path: 'x:/deerassociation/status/2062523845471318366/', limit: 3 });
    assert.match(privatePost.error, /protected/);
    assert.ok(!await page.$eval('#quietly-x-media', element => element.textContent.includes('must-not-be-published') || element.textContent.includes('private.jpg')));
    await page.evaluate(() => document.querySelectorAll('video').forEach(video => video.remove()));
    const wrongPost = await page.evaluate(collectPublicXPage, { path: 'x:/deerassociation/status/2062523845471318399/', limit: 3 });
    assert.match(wrongPost.error, /requested public post/);
  } finally { await browser.close(); }
});

test('X cursors are rejected before browser collection', async () => {
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  try {
    const response = await fetch(`http://127.0.0.1:${server.address().port}/api/view?target=x%3Adeerassociation&cursor=unsupported`);
    assert.equal(response.status, 400);
    assert.match((await response.json()).error, /X does not expose an anonymous cursor/);
  } finally { await new Promise(resolve => server.close(resolve)); }
});

test('website and extension show X text and carousels and keep same-name Instagram/X follows separate', async () => {
  const browser = await puppeteer.launch();
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  try {
    for (const extension of [false, true]) {
      const context = await browser.createBrowserContext();
      const page = await context.newPage();
      await page.setRequestInterception(true);
      page.on('request', request => {
        const url = new URL(request.url());
        if (url.pathname === '/target.js' && !url.search) request.respond({ contentType: 'text/javascript', body: 'export function normalizeTarget(value) { return value; }' });
        else request.continue();
      });
      await page.evaluateOnNewDocument(extension => {
        if (!localStorage.getItem('quietly-following')) localStorage.setItem('quietly-following', '["deerassociation"]');
        const image = 'data:image/svg+xml,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="8" height="8"><rect width="8" height="8" fill="green"/></svg>');
        globalThis.xText = 'Public text-only update\n' + 'Full conservation update. '.repeat(40) + 'https://example.com/' + 'long-url'.repeat(80);
        const lookup = target => {
          const x = target.startsWith('x:');
          if (target.includes('/status/')) return {
            type: 'post', platform: 'x', path: target, username: 'deerassociation',
            description: target.includes('2062523845471318365') ? 'Full public text-only post' : 'Full public carousel',
            media: target.includes('2062523845471318365') ? [] : [{ image }, { image: image.replace('green', 'blue') }],
            mediaType: target.includes('2062523845471318365') ? undefined : 'carousel', items: []
          };
          return {
            type: 'profile', platform: x ? 'x' : undefined, path: target, username: 'deerassociation',
            description: '', bio: x ? 'Public X bio' : 'Public Instagram bio', image: x ? image : undefined,
            displayName: x ? 'National Deer Association' : undefined, countLabels: x ? { followers: '55.4K' } : undefined,
            pagination: 'limited', warning: x ? 'X may not expose the latest or complete timeline.' : undefined,
            items: x ? [
              { platform: 'x', path: 'x:/deerassociation/status/2062523845471318365/', kind: 'post', description: globalThis.xText, publishedAt: '2026-06-04T13:16:19.257Z' },
              { platform: 'x', path: 'x:/deerassociation/status/2054659538029072672/', kind: 'carousel', image, description: 'Public carousel preview', publishedAt: '2026-05-13T20:26:22.251Z' }
            ] : [{ path: '/deerassociation/p/2062523845471318365/', kind: 'post', image, isSingleImage: true, description: 'Instagram post', publishedAt: '2026-06-05T12:00:00Z' }]
          };
        };
        if (extension) globalThis.browser = { runtime: { id: 'x-fixture-extension', sendMessage: message => Promise.resolve(lookup(message.target)) } };
        else {
          const originalFetch = globalThis.fetch.bind(globalThis);
          globalThis.fetch = async (input, options) => {
            const url = new URL(input, location.href);
            return url.pathname === '/api/view' ? Response.json(lookup(url.searchParams.get('target'))) : originalFetch(input, options);
          };
        }
      }, extension);
      await page.goto(`http://127.0.0.1:${server.address().port}/?target=x%3Adeerassociation`);
      await page.waitForSelector('.post-card');
      assert.equal(await page.$eval('#platform', node => node.value), 'x');
      assert.equal(await page.$eval('.profile-bio', node => node.textContent), 'Public X bio');
      assert.match(await page.$eval('.stats', node => node.textContent), /55.4K/);
      assert.equal(await page.$$('.tab').then(nodes => nodes.length), 3);
      assert.equal(await page.$('.post-card:first-child .post-media'), null);
      assert.equal(await page.$eval('.post-excerpt', node => node.textContent), await page.evaluate(() => globalThis.xText));
      assert.equal(await page.$eval('.post-header time', node => node.dateTime), '2026-06-04T13:16:19.257Z');
      assert.equal(await page.$eval('.post-grid', node => getComputedStyle(node).gridTemplateColumns.split(' ').length), 1);
      for (const width of [375, 1280]) {
        await page.setViewport({ width, height: 800 });
        await page.$eval('.post-card:nth-child(2) .post-media', image => image.decode());
        assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'The feed must not overflow the viewport.');
        assert.ok(await page.$eval('.post-excerpt', node => node.scrollHeight <= node.clientHeight + 1), 'Full X text must not be clipped.');
        assert.ok(await page.$eval('.post-card:nth-child(2)', node => node.querySelector('.post-excerpt').getBoundingClientRect().bottom <= node.querySelector('.post-media').getBoundingClientRect().top), 'Text must appear above the media.');
        assert.equal(await page.$eval('.x-post .post-media', node => getComputedStyle(node).objectFit), 'contain');
      }
      await page.click('.follow-profile');
      assert.deepEqual(await page.evaluate(() => JSON.parse(localStorage.getItem('quietly-following'))), ['deerassociation', 'x:deerassociation']);
      await page.click('.post-card:first-child');
      await page.waitForSelector('.detail.text-only');
      assert.equal(await page.$eval('.detail-description', node => node.textContent), 'Full public text-only post');
      assert.equal(await page.$eval('.detail-copy time', node => node.dateTime), '2026-06-04T13:16:19.257Z');
      assert.equal(await page.$('.detail-gallery'), null);
      assert.equal(await page.$eval('.detail .external-link', node => node.href), 'https://x.com/deerassociation/status/2062523845471318365/');
      await page.keyboard.press('Escape');
      await page.waitForFunction(() => !document.querySelector('#post-dialog').open);
      await page.locator('.post-card:nth-child(2)').click();
      await page.waitForSelector('.carousel-count');
      assert.equal(await page.$eval('.carousel-count', node => node.textContent), '1 / 2');
      const firstImage = await page.$eval('.carousel-frame img', node => node.src);
      await page.click('[aria-label="Next carousel item"]');
      assert.equal(await page.$eval('.carousel-count', node => node.textContent), '2 / 2');
      assert.notEqual(await page.$eval('.carousel-frame img', node => node.src), firstImage);
      await page.click('#close-post');
      await page.locator('#following-feed').click();
      await page.waitForFunction(() => document.querySelectorAll('.feed-label time').length === 3);
      assert.deepEqual(await page.$$eval('.feed-label time', nodes => nodes.map(node => node.dateTime)), ['2026-06-05T12:00:00Z', '2026-06-04T13:16:19.257Z', '2026-05-13T20:26:22.251Z']);
      assert.equal(await page.$$eval('.feed-label', nodes => nodes.filter(node => node.textContent.includes('· X')).length), 2);
      await page.reload();
      await page.waitForSelector('.feed-label');
      assert.equal(await page.$eval('#following-feed', node => node.textContent), 'Following (2)');
      await page.click('.followed-profile:first-child button');
      await page.waitForSelector('.profile-bio');
      assert.equal(await page.$eval('.profile-bio', node => node.textContent), 'Public Instagram bio');
      assert.equal(await page.$eval('#platform', node => node.value), 'instagram');
      assert.equal(await page.$eval('.follow-profile', node => node.textContent), 'Unfollow');
      await page.click('#new-search');
      await page.click('#experimental-platforms summary');
      await page.click('#enable-x');
      await page.locator('#query').fill('@deerassociation');
      await page.click('#search-form button');
      await page.waitForSelector('.platform-label');
      assert.equal(await page.$eval('.follow-profile', node => node.textContent), 'Unfollow');
      await context.close();
    }
  } finally {
    await browser.close();
    await new Promise(resolve => server.close(resolve));
  }
});

test('web and extension retain quoted X photos, filter quoted videos and stop playback when closing', async () => {
  const browser = await puppeteer.launch();
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  try {
    for (const extension of [false, true]) {
      const context = await browser.createBrowserContext();
      const page = await context.newPage();
      await page.setRequestInterception(true);
      page.on('request', request => request.url() === 'https://video.twimg.com/quote.mp4'
        ? request.respond({ contentType: 'audio/wav', headers: { 'Access-Control-Allow-Origin': '*' }, body: playableAudioFixture() })
        : request.continue());
      await page.evaluateOnNewDocument(extension => {
        const image = 'data:image/svg+xml,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="8" height="8"><rect width="8" height="8" fill="green"/></svg>');
        const quoted = { path: 'x:/original/status/2000717625869971868/', username: 'original', description: 'Original quoted content', publishedAt: '2026-06-01T12:00:00Z', media: [{ image }, { image }] };
        const items = [
          { path: 'x:/jack/status/2062523845471318365/', description: 'A quote', quote: quoted },
          { path: 'x:/jack/status/2054659538029072672/', description: 'A quoted video', quote: { ...quoted, mediaType: 'video', media: [{ image, video: 'https://video.twimg.com/quote.mp4' }] } },
          { path: 'x:/jack/status/2000717625869971868/', description: 'An unavailable quote', quote: { unavailable: true } }
        ].map(item => ({ ...item, type: 'post', hasPostDetails: true, media: [], items: [], username: 'jack', platform: 'x', kind: 'post', publishedAt: '2026-06-04T12:00:00Z' }));
        globalThis.quoteDetailLookups = 0;
        const lookup = target => {
          if (target.includes('/status/')) {
            globalThis.quoteDetailLookups++;
            return items.find(item => item.path === target);
          }
          return { type: 'profile', platform: 'x', source: 'public-x-browser', path: 'x:/jack/', username: 'jack', description: '', bio: '', pagination: 'limited', items };
        };
        if (extension) globalThis.browser = { runtime: { id: 'quote-fixture-extension', sendMessage: message => Promise.resolve(lookup(message.target)) } };
        else {
          const originalFetch = globalThis.fetch.bind(globalThis);
          globalThis.fetch = async (input, options) => {
            const url = new URL(input, location.href);
            return url.pathname === '/api/view' ? Response.json(lookup(url.searchParams.get('target'))) : originalFetch(input, options);
          };
        }
      }, extension);
      await page.goto(`http://127.0.0.1:${server.address().port}/?target=x%3Ajack`);
      await page.waitForFunction(() => document.querySelector('.post-quote') || document.querySelector('#result-content > .message.error'));
      assert.ok(await page.$('.post-quote'), await page.$eval('body', node => node.innerText));
      assert.equal(await page.$eval('.quote-header strong', node => node.textContent), '@original');
      assert.equal(await page.$eval('.quote-header time', node => node.dateTime), '2026-06-01T12:00:00Z');
      assert.equal((await page.$$('.post-card:first-child .quote-media img')).length, 2);
      assert.match(await page.$eval('.post-card:last-child', node => node.textContent), /unavailable or protected/);
      assert.equal(await page.$('.post-card video'), null);
      for (const width of [375, 1280]) {
        await page.setViewport({ width, height: 800 });
        assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'Quoted media must not overflow the feed.');
        await page.$$eval('.post-card:first-child .quote-media img', nodes => Promise.all(nodes.map(node => node.decode())));
      }
      await page.click('.post-card:first-child');
      await page.waitForSelector('.detail .post-quote');
      assert.equal((await page.$$('.detail .quote-media img')).length, 2);
      await page.keyboard.press('Escape');
      await page.$$eval('.tab', nodes => nodes.find(node => node.textContent === 'Media').click());
      await page.waitForFunction(() => document.querySelectorAll('.post-card').length === 2);
      await page.$$eval('.tab', nodes => nodes.find(node => node.textContent === 'Videos').click());
      await page.waitForFunction(() => document.querySelectorAll('.post-card').length === 1);
      for (const method of ['background', 'escape', 'button']) {
        await page.click('.post-card');
        await page.waitForSelector('.detail .post-quote video');
        await page.$eval('.detail video', async video => { video.muted = true; await video.play(); });
        await page.waitForFunction(() => document.querySelector('.detail video').currentTime > 0.05);
        await page.evaluate(() => { globalThis.closedQuoteVideo = document.querySelector('.detail video'); });
        if (method === 'background') await page.mouse.click(5, 5);
        else if (method === 'escape') await page.keyboard.press('Escape');
        else await page.click('#close-post');
        await page.waitForFunction(() => !document.querySelector('#post-dialog').open);
        assert.ok(await page.evaluate(() => closedQuoteVideo.paused && !closedQuoteVideo.hasAttribute('src')));
        assert.equal(await page.$('#post-content video'), null);
      }
      assert.equal(await page.evaluate(() => globalThis.quoteDetailLookups), 0, 'Returned public X post details must open without another source lookup.');
      await context.close();
    }
  } finally {
    await browser.close();
    await new Promise(resolve => server.close(resolve));
  }
});

test('web and extension recover visible Instagram dates without replacing cached media and report unavailable dates', async () => {
  const browser = await puppeteer.launch();
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  try {
    for (const extension of [false, true]) {
      const context = await browser.createBrowserContext();
      const page = await context.newPage();
      await page.setViewport({ width: 1280, height: 1200 });
      await page.evaluateOnNewDocument(extension => {
        const image = 'data:image/svg+xml,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="8" height="8"><rect width="8" height="8" fill="green"/></svg>');
        globalThis.dateLookups = [];
        const lookup = (target, metadataOnly) => {
          if (target === '/deerassociation/') return {
            type: 'profile', source: 'public-embed', username: 'deerassociation', path: target, description: 'Public profile',
            items: ['Known', 'Recover', 'Missing', 'Failed'].map(code => ({
              path: `/deerassociation/p/${code}/`, kind: 'post', isSingleImage: ['Known', 'Recover'].includes(code), image,
              description: 'Original cached caption', publishedAt: code === 'Known' ? '2026-06-01T12:00:00Z' : undefined
            }))
          };
          const code = target.match(/\/p\/([^/]+)/)[1];
          if (metadataOnly) {
            globalThis.dateLookups.push(code);
            if (code === 'Failed') return { error: 'Date lookup rate limited.' };
            return { type: 'post', username: 'deerassociation', path: target, metadataOnly: true,
              description: 'Metadata must not replace the cached caption',
              publishedAt: code === 'Recover' ? '2026-06-02T12:00:00Z' : undefined,
              items: [{ path: '/deerassociation/p/Unrelated/', kind: 'post', image }]
            };
          }
          return { type: 'post', username: 'deerassociation', path: target, image, description: 'Fresh caption',
            publishedAt: '2026-06-08T12:00:00Z', items: [] };
        };
        if (extension) globalThis.browser = { runtime: { id: 'date-fixture', sendMessage: message => Promise.resolve(lookup(message.target, message.metadataOnly)) } };
        else {
          const originalFetch = globalThis.fetch.bind(globalThis);
          globalThis.fetch = async (input, options) => {
            const url = new URL(input, location.href);
            if (url.pathname !== '/api/view') return originalFetch(input, options);
            const data = lookup(url.searchParams.get('target'), url.searchParams.get('metadataOnly') === 'true');
            return Response.json(data, { status: data.error ? 400 : 200 });
          };
        }
      }, extension);
      await page.goto(`http://127.0.0.1:${server.address().port}/?target=deerassociation`);
      await page.waitForFunction(() => document.querySelectorAll('.post-card time').length === 4 &&
        [...document.querySelectorAll('.post-card time')].every(time => !time.textContent.includes('Loading')));
      assert.equal(await page.$$('.post-card').then(nodes => nodes.length), 4, 'Date lookups must not import related previews.');
      assert.equal(await page.$eval('.post-card:first-child time', node => node.dateTime), '2026-06-01T12:00:00Z');
      assert.equal(await page.$eval('.post-card:nth-child(2) time', node => node.dateTime), '2026-06-02T12:00:00Z');
      assert.equal(await page.$eval('.post-card:nth-child(3) time', node => node.textContent), 'Date unavailable');
      assert.match(await page.$eval('.post-card:nth-child(4) time', node => node.title), /rate limited/);
      assert.deepEqual(await page.evaluate(() => globalThis.dateLookups), ['Recover', 'Missing', 'Failed']);
      const originalImage = await page.$eval('.post-card:nth-child(2) img', node => node.src);
      await page.locator('.post-card:nth-child(2)').click();
      await page.waitForSelector('.detail-media');
      assert.equal(await page.$eval('.detail-media', node => node.src), originalImage);
      assert.equal(await page.$eval('.detail-description', node => node.textContent), 'Original cached caption');
      assert.equal(await page.$eval('.detail-copy time', node => node.dateTime), '2026-06-02T12:00:00Z');
      await page.click('#close-post');
      await page.locator('.post-card:nth-child(4)').click();
      await page.waitForFunction(() => document.querySelector('.detail-copy time')?.dateTime === '2026-06-08T12:00:00Z');
      await page.click('#close-post');
      await page.waitForFunction(() => document.querySelector('.post-card:nth-child(4) time')?.dateTime === '2026-06-08T12:00:00Z');
      assert.deepEqual(await page.evaluate(() => globalThis.dateLookups), ['Recover', 'Missing', 'Failed']);
      await context.close();
    }
  } finally {
    await browser.close();
    await new Promise(resolve => server.close(resolve));
  }
});

test('normalizes supported usernames and Instagram links', () => {
  assert.equal(normalizeTarget('@nasa'), '/nasa/');
  assert.equal(normalizeTarget('https://instagram.com/nasa/p/Ab_12/?x=1'), '/nasa/p/Ab_12/');
  assert.equal(normalizeTarget('/stories/highlights/123/'), '/stories/highlights/123/');
  assert.equal(normalizeTarget(' www.instagram.com/deerassociation/?igsh=test '), '/deerassociation/');
  assert.equal(normalizeTarget('instagram.com/p/Ab_12/?igsh=test'), '/p/Ab_12/');
});

test('deployment health responds within five seconds without contacting Instagram', async t => {
  const originalFetch = globalThis.fetch;
  t.mock.method(globalThis, 'fetch', () => { throw new Error('Health checks must not contact an upstream service.'); });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  try {
    const started = performance.now();
    const response = await originalFetch(`http://127.0.0.1:${server.address().port}/health`);
    assert.equal(response.status, 200);
    assert.equal((await response.json()).status, 'ok');
    assert.ok(performance.now() - started < 5000);
  } finally { await new Promise(resolve => server.close(resolve)); }
});

test('the extension collects more than 24 posts using public load-more actions', async () => {
  const browser = await puppeteer.launch();
  try {
    const page = await browser.newPage();
    await page.setRequestInterception(true);
    page.on('request', request => request.respond(request.resourceType() === 'image'
      ? { contentType: 'image/svg+xml', headers: { 'Access-Control-Allow-Origin': '*' }, body: '<svg xmlns="http://www.w3.org/2000/svg" width="8" height="8"><rect width="8" height="8" fill="green"/></svg>' }
      : { contentType: 'text/html', body: '<meta property="og:title" content="NASA (@nasa)"><main></main><button>Show more posts from nasa</button>' }));
    await page.goto('https://www.instagram.com/nasa/');
    await page.evaluate(() => {
      let index = 0;
      const append = () => {
        for (let i = 0; i < 12; i++) {
          const link = document.createElement('a');
          link.href = `/nasa/p/Test${index++}/`;
          const img = document.createElement('img');
          img.crossOrigin = 'anonymous';
          img.src = `https://scontent.cdninstagram.com/${index}.jpg`;
          const time = document.createElement('time');
          time.dateTime = '2024-01-01T00:00:00Z';
          link.append(img, time);
          document.querySelector('main').append(link);
        }
      };
      append();
      document.querySelector('button').addEventListener('click', append);
      const metadata = document.createElement('script');
      metadata.type = 'application/json';
      metadata.textContent = JSON.stringify({ data: { node: { polaris_ordered_timeline_connection: {
        edges: [{ node: { code: 'Test0', taken_at: 1704153600, media_type: 2 } }, { node: { code: 'Test1', media_type: 8 } }]
      } } } });
      document.body.append(metadata);
    });
    const data = await page.evaluate(collectPublicPage, { path: '/nasa/', limit: 36 });
    assert.equal(data.items.length, 36);
    assert.equal(new Set(data.items.map(item => item.path)).size, 36);
    assert.equal(data.username, 'nasa');
    assert.ok(data.items.every(item => item.preview?.startsWith('data:image/jpeg;base64,')));
    assert.equal(data.items[0].publishedAt, '2024-01-02T00:00:00.000Z');
    assert.equal(data.items[0].kind, 'reel');
    assert.equal(data.items[1].publishedAt, '2024-01-01T00:00:00.000Z');
    assert.equal(data.items[1].kind, 'carousel');
    const latest = await page.evaluate(collectPublicPage, { path: '/nasa/', limit: 12, includeDates: true });
    assert.equal(latest.items.length, 12);
    await page.setContent('<main></main>');
    await page.evaluate(items => {
      for (const item of items) {
        const img = document.createElement('img');
        img.src = item.preview;
        document.querySelector('main').append(img);
      }
    }, data.items);
    await page.waitForFunction(() => [...document.images].every(img => img.complete && img.naturalWidth > 0));
    assert.equal(await page.evaluate(() => document.images.length), 36);
    for (const gated of [false, true]) {
      await page.setContent(`<meta property="og:title" content="Public video"><meta property="og:image" content="https://scontent.cdninstagram.com/poster.jpg">
        <script type="application/json">${JSON.stringify({ data: { xig_polaris_media: {
          code: 'Video', [gated ? 'if_gated' : 'if_not_gated_logged_out']: {
            code: 'Video', taken_at: 1704153600, media_type: 8, video_versions: [{ url: 'https://scontent.cdninstagram.com/video.mp4' }],
            carousel_media: [{ display_uri: 'https://scontent.cdninstagram.com/first.jpg' }, { video_versions: [{ url: 'https://scontent.cdninstagram.com/second.mp4' }] }]
          }
        } } })}</script>`);
      const post = await page.evaluate(collectPublicPage, { path: '/p/Video/', limit: 12 });
      assert.equal(post.video, gated ? '' : 'https://scontent.cdninstagram.com/video.mp4');
      assert.equal(post.publishedAt, gated ? undefined : '2024-01-02T00:00:00.000Z');
      assert.equal(post.media?.length, gated ? undefined : 2);
      if (!gated) {
        assert.ok(post.media[0].preview.startsWith('data:image/jpeg;base64,'));
        const metadata = await page.evaluate(collectPublicPage, { path: '/p/Video/', limit: 12, metadataOnly: true });
        assert.equal(metadata.publishedAt, post.publishedAt);
        assert.equal(metadata.items.length, 0);
        assert.equal(metadata.preview, undefined);
        assert.equal(metadata.media[0].preview, undefined);
      }
    }
  } finally { await browser.close(); }
});

test('HTTP lookups handle usernames, profile tags and URLs end to end', async t => {
  const originalFetch = globalThis.fetch;
  t.mock.method(globalThis, 'fetch', (input, options) => {
    const url = new URL(input);
    if (url.hostname !== 'www.instagram.com') return originalFetch(input, options);
    if (url.pathname === '/deerassociation/') return Promise.resolve(new Response(null, {
      status: 302, headers: { location: '/accounts/login/' }
    }));
    if (url.pathname === '/deerassociation/embed/') {
      const context = {
        username: 'deerassociation', full_name: 'National Deer Association',
        followers_count: 141616, posts_count: 2368,
        graphql_media: Array.from({ length: 6 }, (_, i) => ({ shortcode_media: {
          shortcode: `Public${i}`, display_url: `https://scontent.cdninstagram.com/${i}.jpg`,
          is_video: i === 0, edge_media_to_caption: { edges: [{ node: { text: `Caption ${i}` } }] }
        } }))
      };
      return Promise.resolve(new Response(`<script>{"contextJSON":${JSON.stringify(JSON.stringify({ context }))}}</script>`));
    }
    if (url.pathname === '/deerassociation/p/Public1/') return Promise.resolve(new Response(`
      <meta property="og:title" content="Public post">
      <a href="/deerassociation/reel/Public0/"><img src="https://scontent.cdninstagram.com/duplicate.jpg"></a>
      <a href="/deerassociation/p/Extra/"><img src="https://scontent.cdninstagram.com/extra.jpg"></a>
      <a href="/anotheruser/p/Other/"><img src="https://scontent.cdninstagram.com/other.jpg"></a>`));
    const post = url.pathname.includes('/p/');
    const links = Array.from({ length: 12 }, (_, i) => `<a href="/nasa/p/Test${i}/"><img src="https://scontent.cdninstagram.com/${i}.jpg"></a>`).join('');
    return Promise.resolve(new Response(`<meta property="og:title" content="NASA (@nasa)">
      <meta property="og:url" content="https://www.instagram.com${post ? '/nasa/p/Test0/' : '/nasa/'}">
      <meta property="og:image" content="https://scontent.cdninstagram.com/main.jpg">${post ? '' : links}`));
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  try {
    const base = `http://127.0.0.1:${server.address().port}`;
    for (const input of ['nasa', '@nasa', 'https://www.instagram.com/nasa/?igsh=test', 'instagram.com/nasa/']) {
      const response = await originalFetch(`${base}/api/view?target=${encodeURIComponent(input)}`);
      const data = await response.json();
      assert.equal(response.status, 200, `${input}: ${JSON.stringify(data)}`);
      assert.equal(data.path, '/nasa/');
      assert.equal(data.username, 'nasa');
      const fallback = await originalFetch(`${base}/api/view?target=%40deerassociation`);
      const embed = await fallback.json();
      assert.equal(fallback.status, 200, JSON.stringify(embed));
      assert.equal(embed.source, 'public-embed');
      assert.equal(embed.username, 'deerassociation');
      assert.equal(embed.items.length, 7);
      assert.equal(embed.items[0].description, 'Caption 0');
      assert.equal(embed.items[6].path, '/deerassociation/p/Extra/');
      assert.deepEqual(embed.counts, { posts: 2368, followers: 141616 });
      assert.equal(embed.pagination, 'limited');
      assert.equal(data.items.length, 12);
    }
    const response = await originalFetch(`${base}/api/view?target=${encodeURIComponent('www.instagram.com/p/Test0/?igsh=test')}`);
    const data = await response.json();
    assert.equal(response.status, 200, JSON.stringify(data));
    assert.equal(data.type, 'post');
    assert.equal(data.path, '/p/Test0/');
    assert.equal(data.username, 'nasa');
    const metadataResponse = await originalFetch(`${base}/api/view?target=%2Fp%2FTest0%2F&metadataOnly=true`);
    const metadata = await metadataResponse.json();
    assert.equal(metadataResponse.status, 200);
    assert.equal(metadata.metadataOnly, true);
    assert.deepEqual(metadata.items, []);
    assert.equal(metadata.image, undefined);
  } finally {
    await new Promise(resolve => server.close(resolve));
  }
});

test('public profile embeds reject mismatched owners, absent data and unsafe thumbnails', () => {
  const html = context => `<script>{"contextJSON":${JSON.stringify(JSON.stringify({ context }))}}</script>`;
  const context = { username: 'deerassociation', graphql_media: [
    { shortcode_media: { shortcode: 'Safe', __typename: 'GraphImage', display_url: 'https://scontent.cdninstagram.com/safe.jpg', taken_at_timestamp: 1704153600 } },
    { shortcode_media: { shortcode: 'Bad', display_url: 'https://evil.example/image.jpg' } },
    { shortcode_media: { shortcode: '../Bad', display_url: 'https://scontent.cdninstagram.com/image.jpg' } }
  ] };
  const data = parseProfileEmbed(html(context), '/deerassociation/');
  assert.equal(data.items.length, 1);
  assert.equal(data.items[0].path, '/deerassociation/p/Safe/');
  assert.equal(data.items[0].publishedAt, '2024-01-02T00:00:00.000Z');
  assert.equal(data.items[0].isSingleImage, true);
  assert.throws(() => parseProfileEmbed(html(context), '/anotheruser/'), /unexpected/);
  assert.throws(() => parseProfileEmbed('<h1>Embed unavailable</h1>', '/deerassociation/'), /did not return/);
  assert.throws(() => parseProfileEmbed(html({ ...context, graphql_media: [] }), '/deerassociation/'), /did not expose/);
});

test('anonymous feed cursors paginate beyond the preview and preserve profile metadata', async t => {
  const originalFetch = globalThis.fetch;
  let rejectTimeline = false;
  let timelineRequests = 0;
  t.mock.method(globalThis, 'fetch', (input, options) => {
    const url = new URL(input);
    if (url.hostname !== 'www.instagram.com') return originalFetch(input, options);
    if (url.pathname === '/deerassociation/') return Promise.resolve(new Response(null, {
      status: 302, headers: { location: '/accounts/login/' }
    }));
    if (url.pathname === '/deerassociation/embed/') return Promise.resolve(new Response(
      `<script>{"contextJSON":${JSON.stringify(JSON.stringify({ context: {
        username: 'deerassociation', full_name: 'National Deer Association',
        graphql_media: [{ shortcode_media: { shortcode: 'Seed', display_url: 'https://scontent.cdninstagram.com/seed.jpg' } }]
      } }))}}</script>`
    ));
    if (url.pathname === '/deerassociation/p/Seed/') return Promise.resolve(new Response(`
      <meta property="og:title" content="Public seed"><meta property="og:url" content="https://www.instagram.com/deerassociation/p/Seed/">
      <script type="application/json">{"require":[["LSD",[],{"token":"fresh-lsd"}]],"data":{"user":{"username":"deerassociation","id":"public-relay-id","pk":"12345"}}}</script>`,
    { headers: { 'Set-Cookie': 'csrftoken=fresh-csrf; Path=/; Secure' } }));
    assert.equal(url.pathname, '/api/graphql');
    assert.equal(options.method, 'POST');
    assert.equal(options.headers.cookie, 'csrftoken=fresh-csrf');
    assert.equal(options.headers['x-fb-lsd'], 'fresh-lsd');
    assert.equal(options.headers.authorization, undefined);
    const form = options.body;
    const variables = JSON.parse(form.get('variables'));
    if (form.get('doc_id') === '28036671149327607') {
      assert.equal(variables.id, '12345');
      return Promise.resolve(Response.json({ data: { user: {
        username: 'deerassociation', full_name: 'National Deer Association', biography: 'Real public bio',
        media_count: 2368, follower_count: 141616, following_count: 443,
        bio_links: [{ url: 'https://deerassociation.com/', title: 'Official website' }]
      } } }));
    }
    timelineRequests++;
    if (rejectTimeline) return Promise.resolve(Response.json({ require_login: true }));
    assert.equal(variables.id, 'public-relay-id');
    const batch = variables.after === null ? 0 : variables.after === 'after12' ? 1 : 2;
    return Promise.resolve(Response.json({ data: { node: { polaris_ordered_timeline_connection: {
      edges: Array.from({ length: 12 }, (_, i) => ({ node: {
        code: `Batch${batch}Post${i}`, display_uri: `https://scontent.cdninstagram.com/${batch}-${i}.jpg`,
        caption: { text: `Caption ${batch}-${i}` }, taken_at: i === 0 ? 1704153600 : i === 1 ? -1 : 1e20
      } })),
      page_info: { has_next_page: batch < 2, end_cursor: batch === 0 ? 'after12' : 'after24' }
    } } } }));
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  try {
    const base = `http://127.0.0.1:${server.address().port}/api/view?target=%40deerassociation`;
    const all = new Set();
    let cursor;
    let firstCursor;
    for (let batch = 0; batch < 3; batch++) {
      const response = await originalFetch(base + (cursor ? `&cursor=${cursor}` : ''));
      const data = await response.json();
      assert.equal(response.status, 200, JSON.stringify(data));
      assert.equal(data.source, 'public-timeline');
      assert.equal(data.items.length, 12);
      assert.equal(data.bio, 'Real public bio');
      assert.equal(data.links[0].url, 'https://deerassociation.com/');
      assert.equal(data.counts.following, 443);
      assert.equal(data.items[0].publishedAt, '2024-01-02T00:00:00.000Z');
      assert.equal(data.items[1].publishedAt, undefined);
      assert.equal(data.items[2].publishedAt, undefined);
      assert.ok(!JSON.stringify(data).includes('fresh-lsd'));
      assert.ok(!JSON.stringify(data).includes('fresh-csrf'));
      for (const item of data.items) all.add(item.path);
      cursor = data.nextCursor;
      firstCursor ||= cursor;
    }
    assert.equal(all.size, 36);
    assert.equal(cursor, undefined);
    assert.equal(timelineRequests, 3);
    const mismatch = await originalFetch(`http://127.0.0.1:${server.address().port}/api/view?target=nasa&cursor=${firstCursor}`);
    assert.equal(mismatch.status, 400);
    assert.equal(timelineRequests, 3);
    const invalid = await originalFetch(base + '&cursor=invalid');
    assert.equal(invalid.status, 400);
    rejectTimeline = true;
    const rejected = await originalFetch(base + `&cursor=${firstCursor}`);
    assert.equal(rejected.status, 400);
    assert.match((await rejected.json()).error, /sign-in required/);
  } finally { await new Promise(resolve => server.close(resolve)); }
});

test('public structured post data supplies playable video without reading gated media', () => {
  const media = {
    code: 'Video', media_type: 2, display_uri: 'https://scontent.cdninstagram.com/poster.jpg',
    video_versions: [{ url: 'https://evil.example/video.mp4' }, { url: 'https://scontent.cdninstagram.com/video.mp4' }],
    caption: { text: 'Actual video caption' }, user: { username: 'deerassociation' }, taken_at: 1704153600
  };
  const html = value => `<meta property="og:title" content="Video">
    <script type="application/json">${JSON.stringify({ data: { xig_polaris_media: value } })}</script>`;
  const data = parsePage(html({ code: 'Video', if_not_gated_logged_out: media }), '/p/Video/');
  assert.equal(data.video, 'https://scontent.cdninstagram.com/video.mp4');
  assert.equal(data.mediaType, 'video');
  assert.equal(data.description, 'Actual video caption');
  assert.equal(data.username, 'deerassociation');
  assert.equal(data.publishedAt, '2024-01-02T00:00:00.000Z');
  const gated = parsePage(html({ code: 'Video', if_not_gated_logged_out: null, if_gated: media }), '/p/Video/');
  assert.equal(gated.video, '');
  assert.equal(gated.publishedAt, undefined);
  const carousel = parsePage(html({ code: 'Video', if_not_gated_logged_out: {
    ...media, media_type: 8, carousel_media: [
      { display_uri: 'https://scontent.cdninstagram.com/first.jpg' },
      { video_versions: [{ url: 'https://scontent.cdninstagram.com/second.mp4' }] },
      { display_uri: 'https://evil.example/third.jpg' }
    ]
  } }), '/p/Video/');
  assert.equal(carousel.mediaType, 'carousel');
  assert.equal(carousel.mediaCount, 3);
  assert.deepEqual(carousel.media, [
    { image: 'https://scontent.cdninstagram.com/first.jpg', video: '' },
    { image: '', video: 'https://scontent.cdninstagram.com/second.mp4' }
  ]);
  assert.match(carousel.warning, /Some carousel items/);
});

test('profile parsing keeps public bio and direct links but excludes unsafe links', () => {
  const html = `<meta property="og:title" content="Profile"><script type="application/json">${JSON.stringify({
    data: { user: { username: 'deerassociation', biography: 'Public conservation bio', full_name: 'National Deer Association',
      bio_links: [{ url: 'https://deerassociation.com/', title: 'Official website' }, { url: 'javascript:alert(1)' },
        { url: 'https://l.instagram.com/?u=https://example.com/' }, { url: 'https://user:password@example.com/' }]
    } }
  })}</script>`;
  const data = parsePage(html, '/deerassociation/');
  assert.equal(data.bio, 'Public conservation bio');
  assert.equal(data.displayName, 'National Deer Association');
  assert.deepEqual(data.links, [{ url: 'https://deerassociation.com/', title: 'Official website' }]);
});

test('failed grid thumbnails rebuild from individual posts without losing recovered media', async () => {
  const browser = await puppeteer.launch();
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  try {
    const page = await browser.newPage();
    await page.setRequestInterception(true);
    page.on('request', request => {
      if (new URL(request.url()).hostname === 'scontent.cdninstagram.com') request.respond({ status: 403, body: 'Expired thumbnail' });
      else request.continue();
    });
    await page.evaluateOnNewDocument(() => {
      const image = 'data:image/svg+xml,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="8" height="8"><rect width="8" height="8" fill="green"/></svg>');
      globalThis.lookupCount = 0;
      globalThis.browser = { runtime: {
        id: 'test-extension',
        async sendMessage(message) {
          if (message.target === '/deerassociation/') return {
            type: 'profile', username: 'deerassociation', path: message.target, description: 'A public profile', items: [
              { kind: 'post', path: '/deerassociation/p/First/', image: 'https://scontent.cdninstagram.com/expired.jpg', publishedAt: '2026-06-04T00:00:00Z' },
              { kind: 'post', path: '/deerassociation/p/Good/', image, publishedAt: '2026-06-04T00:00:00Z' }
            ]
          };
          globalThis.lookupCount++;
          return {
            type: 'post', username: 'deerassociation', path: message.target, image,
            description: 'Caption from the individual public post',
            items: [{ kind: 'post', path: '/deerassociation/p/Related/', image, publishedAt: '2026-06-04T00:00:00Z' }]
          };
        }
      } };
    });
    await page.goto(`http://127.0.0.1:${server.address().port}/?target=%40deerassociation`);
    await page.waitForFunction(() => document.querySelectorAll('.post-card').length === 3 &&
      [...document.querySelectorAll('.post-card img')].every(img => img.complete && img.naturalWidth > 0));
    assert.equal(await page.evaluate(() => globalThis.lookupCount), 1);
    await page.click('.post-card');
    await page.waitForFunction(() => document.querySelector('.detail-description')?.textContent === 'Caption from the individual public post');
    assert.equal(await page.evaluate(() => globalThis.lookupCount), 1);
    await page.click('#close-post');
    await page.waitForFunction(() => [...document.querySelectorAll('.post-card img')].every(img => img.complete && img.naturalWidth > 0));
    assert.equal(await page.$eval('.post-card img', img => img.src.startsWith('data:image/')), true);
    assert.equal(await page.$$('.media-error').then(items => items.length), 0);
  } finally {
    await browser.close();
    await new Promise(resolve => server.close(resolve));
  }
});

test('embed profile cards open their returned captions without another Instagram lookup', async () => {
  const browser = await puppeteer.launch();
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  try {
    const page = await browser.newPage();
    await page.evaluateOnNewDocument(() => {
      const image = 'data:image/svg+xml,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="8" height="8"><rect width="8" height="8" fill="green"/></svg>');
      globalThis.lookupCount = 0;
      globalThis.browser = { runtime: {
        id: 'test-extension',
        async sendMessage(message) {
          if (message.target !== '/deerassociation/') {
            globalThis.lookupCount++;
            throw new Error('The individual Instagram lookup is blocked.');
          }
          return {
            type: 'profile', source: 'public-embed', username: 'deerassociation',
            path: message.target, title: '@deerassociation', description: 'National Deer Association',
            counts: { posts: 2368, followers: 141616 }, pagination: 'limited',
            items: [{ kind: 'post', isSingleImage: true, path: '/deerassociation/p/Embed/', image, description: 'Returned public caption', publishedAt: '2026-06-04T00:00:00Z' }]
          };
        }
      } };
    });
    await page.goto(`http://127.0.0.1:${server.address().port}/?target=%40deerassociation`);
    await page.waitForSelector('.post-card');
    assert.match(await page.$eval('.stats', node => node.textContent), /141,616 followers/);
    await page.click('.post-card');
    await page.waitForFunction(() => document.querySelector('.detail-description')?.textContent === 'Returned public caption');
    await page.$eval('.detail-media', img => img.decode());
    assert.equal(await page.evaluate(() => globalThis.lookupCount), 0);
  } finally {
    await browser.close();
    await new Promise(resolve => server.close(resolve));
  }
});

test('web load-more preserves position beyond 60 posts and all dialog close paths stop playing media', async () => {
  const browser = await puppeteer.launch();
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  try {
    const page = await browser.newPage();
    const audio = playableAudioFixture();
    await page.setRequestInterception(true);
    page.on('request', request => {
      if (request.url() === 'https://scontent.cdninstagram.com/video.mp4') request.respond({
        status: 200, contentType: 'audio/wav', headers: { 'Access-Control-Allow-Origin': '*' }, body: audio
      });
      else if (new URL(request.url()).hostname === 'scontent.cdninstagram.com') request.respond({ status: 404, body: '' });
      else request.continue();
    });
    await page.evaluateOnNewDocument(() => {
      const image = 'data:image/svg+xml,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="8" height="8"><rect width="8" height="8" fill="green"/></svg>');
      const originalFetch = globalThis.fetch.bind(globalThis);
      globalThis.videoLookups = 0;
      globalThis.carouselLookups = 0;
      globalThis.fetch = async (input, options) => {
        const url = new URL(input, location.href);
        if (url.pathname !== '/api/view') return originalFetch(input, options);
        const target = url.searchParams.get('target');
        if (target === '/deerassociation/tagged/') return Response.json({ error: 'Instagram requires sign-in for tagged posts.' }, { status: 400 });
        if (target.includes('/p/')) {
          if (target.includes('Post0-1')) {
            globalThis.carouselLookups++;
            return Response.json({
              type: 'post', path: target, username: 'deerassociation', mediaType: 'carousel', image,
              description: 'Actual carousel caption', items: [], media: [
                { image }, { image, video: 'https://scontent.cdninstagram.com/video.mp4' },
                { image: image.replace('green', 'blue') }
              ]
            });
          }
          globalThis.videoLookups++;
          return Response.json({
            type: 'post', path: target, username: 'deerassociation', image,
            mediaType: 'video', video: 'https://scontent.cdninstagram.com/video.mp4',
            description: 'Actual fetched video caption', items: []
          });
        }
        const batch = Number(url.searchParams.get('cursor') || 0);
        if (globalThis.holdFeedPage) await new Promise(resolve => { globalThis.releaseFeedPage = resolve; });
        if (globalThis.failFeedPage) return Response.json({ error: 'Instagram rate limited this page.' }, { status: 400 });
        return Response.json({
          type: 'profile', source: 'public-timeline', path: '/deerassociation/', username: 'deerassociation',
          description: 'National Deer Association', bio: 'Public conservation bio',
          links: [{ url: 'https://deerassociation.com/', title: 'Official website' }],
          pagination: batch < 6 ? 'more-may-be-available' : 'limited',
          nextCursor: batch < 6 ? String(batch + 1) : undefined,
          items: Array.from({ length: 12 }, (_, i) => ({
            kind: 'post',
            path: `/deerassociation/p/Post${batch}-${i}/`, image, description: 'Cached thumbnail caption', publishedAt: '2026-06-04T00:00:00Z'
          }))
        });
      };
    });
    await page.goto(`http://127.0.0.1:${server.address().port}/?target=%40deerassociation`);
    await page.waitForSelector('.load-more');
    for (let batch = 1; batch <= 6; batch++) {
      await page.$eval('.load-more', button => button.scrollIntoView({ block: 'center' }));
      const position = await page.evaluate(() => window.scrollY);
      if (batch === 2) {
        await page.evaluate(() => { globalThis.failFeedPage = true; });
        await page.click('.load-more');
        await page.waitForFunction(() => document.querySelector('#result-content .error')?.textContent.includes('rate limited'));
        assert.equal(await page.$eval('.profile-bio', node => node.textContent), 'Public conservation bio');
        assert.equal(await page.$$('.post-card').then(items => items.length), 24);
        await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
        assert.ok(Math.abs(await page.evaluate(() => window.scrollY) - position) <= 5, 'A failed request must preserve scroll position.');
        await page.evaluate(() => { globalThis.failFeedPage = false; });
      }
      if (batch === 1) await page.evaluate(() => { globalThis.holdFeedPage = true; });
      await page.click('.load-more');
      if (batch === 1) {
        await page.waitForFunction(() => typeof globalThis.releaseFeedPage === 'function');
        assert.equal(await page.$$('.post-card').then(items => items.length), 12);
        assert.ok(Math.abs(await page.evaluate(() => window.scrollY) - position) <= 5, 'The pending request must not collapse the existing feed.');
        await page.evaluate(() => { globalThis.holdFeedPage = false; globalThis.releaseFeedPage(); });
      }
      await page.waitForFunction(count => document.querySelectorAll('.post-card').length === count, {}, (batch + 1) * 12);
      await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
      assert.ok(Math.abs(await page.evaluate(() => window.scrollY) - position) <= 5, 'Appending a page must preserve scroll position.');
    }
    assert.equal(await page.$$('.post-card').then(items => items.length), 84);
    assert.equal(await page.$('.load-more'), null);
    assert.equal(await page.$eval('.profile-bio', node => node.textContent), 'Public conservation bio');
    assert.equal(await page.$eval('.profile-links a', node => node.href), 'https://deerassociation.com/');
    await page.click('.post-card');
    await page.waitForSelector('.detail video');
    assert.equal(await page.evaluate(() => globalThis.videoLookups), 1);
    assert.equal(await page.$eval('.detail-description', node => node.textContent), 'Actual fetched video caption');
    for (const method of ['background', 'close button', 'Escape']) {
      if (method !== 'background') { await page.locator('.post-card:first-child').click(); await page.waitForSelector('.detail video'); }
      await page.$eval('.detail video', async video => { video.muted = true; await video.play(); });
      await page.waitForFunction(() => document.querySelector('.detail video').currentTime > 0.05);
      await page.evaluate(() => { globalThis.closedVideo = document.querySelector('.detail video'); });
      await page.click('.detail-description');
      assert.equal(await page.$eval('#post-dialog', node => node.open), true);
      assert.equal(await page.evaluate(() => globalThis.closedVideo.paused), false);
      if (method === 'background') await page.mouse.click(5, 5);
      else if (method === 'close button') await page.click('#close-post');
      else await page.keyboard.press('Escape');
      await page.waitForFunction(() => !document.querySelector('#post-dialog').open);
      assert.equal(await page.evaluate(() => globalThis.closedVideo.paused), true, `${method} must stop playback.`);
      assert.equal(await page.evaluate(() => globalThis.closedVideo.getAttribute('src')), null, `${method} must release the media source.`);
      assert.equal(await page.$('#post-content video'), null);
    }
    await page.locator('.post-card:nth-child(2)').click();
    await page.waitForSelector('.carousel-controls');
    assert.equal(await page.evaluate(() => globalThis.carouselLookups), 1);
    assert.equal(await page.$eval('.carousel-count', node => node.textContent), '1 / 3');
    assert.equal(await page.$eval('[aria-label="Previous carousel item"]', node => node.disabled), true);
    const firstImage = await page.$eval('.carousel-frame img', node => node.src);
    await page.click('[aria-label="Next carousel item"]');
    await page.$eval('.carousel-frame video', async video => { video.muted = true; await video.play(); });
    await page.waitForFunction(() => document.querySelector('.carousel-frame video').currentTime > 0.05);
    await page.evaluate(() => { globalThis.carouselVideo = document.querySelector('.carousel-frame video'); });
    await page.click('[aria-label="Next carousel item"]');
    assert.equal(await page.evaluate(() => globalThis.carouselVideo.paused), true);
    assert.equal(await page.evaluate(() => globalThis.carouselVideo.getAttribute('src')), null);
    assert.notEqual(await page.$eval('.carousel-frame img', node => node.src), firstImage);
    assert.equal(await page.$eval('.carousel-count', node => node.textContent), '3 / 3');
    assert.equal(await page.$eval('[aria-label="Next carousel item"]', node => node.disabled), true);
    await page.click('[aria-label="Previous carousel item"]');
    assert.equal(await page.$eval('.carousel-frame video', node => node.paused), true);
    await page.click('[aria-label="Previous carousel item"]');
    assert.equal(await page.$eval('.carousel-frame img', node => node.src), firstImage);
    await page.click('#close-post');
    await page.locator('.tab:nth-child(3)').click();
    await page.waitForFunction(() => document.querySelector('#result-content .error')?.textContent.includes('sign-in for tagged'));
    assert.equal(await page.$eval('.profile-bio', node => node.textContent), 'Public conservation bio');
    await page.locator('.tab:first-child').click();
    assert.equal(await page.$$('.post-card').then(items => items.length), 84);
  } finally {
    await browser.close();
    await new Promise(resolve => server.close(resolve));
  }
});

test('website and extension persist dark mode and followed profiles and merge a dated following feed', async () => {
  const browser = await puppeteer.launch();
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  try {
    for (const extension of [false, true]) {
      const context = await browser.createBrowserContext();
      const page = await context.newPage();
      await page.emulateMediaFeatures([{ name: 'prefers-color-scheme', value: 'light' }]);
      await page.evaluateOnNewDocument(extension => {
        const image = 'data:image/svg+xml,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="8" height="8"><rect width="8" height="8" fill="green"/></svg>');
        globalThis.metadataRequests = [];
        const lookup = async (target, metadataOnly) => {
          const username = target.split('/').filter(Boolean)[0];
          if (globalThis.failedUser === username) return { error: 'This public profile is unavailable.' };
          if (target.includes('/p/')) {
            const code = target.match(/\/p\/([^/]+)/)[1];
            globalThis.metadataRequests.push({ code, metadataOnly });
            return { type: 'post', path: target, username, image, items: [], metadataOnly,
              publishedAt: code === 'Newest' ? '2024-01-04T00:00:00Z' : undefined };
          }
          const entries = username === 'deerassociation'
            ? [['Older', '2024-01-01T00:00:00Z'], ['Shared', '2024-01-03T00:00:00Z'], ['Undated', undefined], ['Invalid', '12']]
            : [['Newest', undefined], ['Middle', '2024-01-02T00:00:00Z'], ['Shared', '2024-01-03T00:00:00Z']];
          return {
            type: 'profile', source: 'public-timeline', username, path: `/${username}/`, description: '',
            items: entries.map(([code, publishedAt]) => ({
              path: `/${username}/p/${code}/`, kind: 'post', image, description: code, publishedAt
            }))
          };
        };
        if (extension) globalThis.browser = { runtime: { id: 'fixture-extension', sendMessage: message => lookup(message.target, message.metadataOnly) } };
        else {
          const originalFetch = globalThis.fetch.bind(globalThis);
          globalThis.fetch = async (input, options) => {
            const url = new URL(input, location.href);
            if (url.pathname !== '/api/view') return originalFetch(input, options);
            const data = await lookup(url.searchParams.get('target'));
            return Response.json(data, { status: data.error ? 400 : 200 });
          };
        }
      }, extension);
      await page.goto(`http://127.0.0.1:${server.address().port}/?target=deerassociation`);
      await page.waitForSelector('.follow-profile');
      await page.click('.follow-profile');
      await page.click('#theme-toggle');
      assert.equal(await page.evaluate(() => document.documentElement.dataset.theme), 'dark');
      assert.equal(await page.evaluate(() => getComputedStyle(document.documentElement).backgroundColor), 'rgb(17, 22, 16)');
      await page.click('#new-search');
      await page.locator('#query').fill('@nasa');
      await page.click('#search-form button');
      await page.waitForFunction(() => document.querySelector('.profile h1')?.textContent === '@nasa');
      await page.click('.follow-profile');
      await page.reload();
      await page.waitForSelector('.follow-profile');
      assert.equal(await page.evaluate(() => document.documentElement.dataset.theme), 'dark');
      assert.equal(await page.$eval('.follow-profile', node => node.textContent), 'Unfollow');
      assert.deepEqual(await page.evaluate(() => JSON.parse(localStorage.getItem('quietly-following'))), ['deerassociation', 'nasa']);
      await page.click('#following-feed');
      await page.waitForFunction(() => document.querySelectorAll('.feed-label time').length === 4);
      assert.deepEqual(await page.$$eval('.feed-label time', nodes => nodes.map(node => node.dateTime)), [
        '2024-01-04T00:00:00Z', '2024-01-03T00:00:00Z', '2024-01-02T00:00:00Z', '2024-01-01T00:00:00Z'
      ]);
      assert.match(await page.$eval('#result-content', node => node.textContent), /2 posts had no publication date and were omitted/);
      assert.ok(await page.evaluate(() => globalThis.metadataRequests.some(request => request.code === 'Newest')));
      if (extension) assert.ok(await page.evaluate(() => globalThis.metadataRequests.every(request => request.metadataOnly === true)));
      await page.evaluate(() => { globalThis.failedUser = 'nasa'; });
      await page.locator('.feed-heading button').click();
      await page.waitForFunction(() => document.querySelectorAll('.post-card').length === 2);
      assert.match(await page.$eval('#result-content', node => node.textContent), /@nasa: This public profile is unavailable/);
      await page.evaluate(() => { globalThis.failedUser = undefined; });
      await page.locator('.feed-heading button').click();
      await page.waitForFunction(() => document.querySelectorAll('.post-card').length === 4);
      await page.locator('[aria-label="Unfollow @deerassociation"]').click();
      await page.waitForFunction(() => document.querySelectorAll('.post-card').length === 3);
      await page.reload();
      await page.waitForSelector('.feed-label');
      assert.equal(await page.$eval('#following-feed', node => node.textContent), 'Following (1)');
      assert.equal(await page.evaluate(() => document.documentElement.dataset.theme), 'dark');
      assert.deepEqual(await page.evaluate(() => JSON.parse(localStorage.getItem('quietly-following'))), ['nasa']);
      await page.evaluate(() => localStorage.setItem('quietly-following', 'broken-json'));
      await page.reload();
      await page.waitForSelector('#app-notice:not([hidden])');
      assert.match(await page.$eval('#app-notice', node => node.textContent), /Saved followed profiles could not be read/);
      await page.click('#new-search');
      await page.locator('#query').fill('@nasa');
      await page.click('#search-form button');
      await page.waitForSelector('.follow-profile');
      await page.evaluate(() => { Storage.prototype.setItem = () => { throw new DOMException('Storage is blocked.', 'SecurityError'); }; });
      await page.click('.follow-profile');
      assert.equal(await page.$eval('.follow-profile', node => node.textContent), 'Follow');
      assert.match(await page.$eval('#app-notice', node => node.textContent), /Local preferences could not be saved/);
      await context.close();
    }
  } finally {
    await browser.close();
    await new Promise(resolve => server.close(resolve));
  }
});

test('rejects external, misleading and unsupported targets', () => {
  for (const value of ['https://instagram.com.evil.example/nasa/', 'http://instagram.com/nasa/', 'https://instagram.com@evil.example/nasa/', '/accounts/login/', '/nasa/../../secret/', '']) {
    assert.throws(() => normalizeTarget(value), value);
  }
});

test('extracts public media and excludes untrusted image hosts', () => {
  const html = `<meta property="og:title" content="NASA"><meta property="og:image" content="https://scontent.cdninstagram.com/a.jpg">
    <a href="/nasa/p/abc/"><img src="https://scontent.cdninstagram.com/b.jpg" alt="Photo"></a>
    <a href="/nasa/p/abc/"><img src="https://scontent.cdninstagram.com/b.jpg"></a>
    <a href="/nasa/reel/def/"><img src="https://evil.example/x.jpg"></a>`;
  const result = parsePage(html, '/nasa/');
  assert.equal(result.title, 'NASA');
  assert.equal(result.items.length, 1);
  assert.equal(result.items[0].path, '/nasa/p/abc/');
  assert.equal(result.items[0].kind, 'post');
});

test('identifies the owner of a direct post using public metadata', () => {
  const html = `<meta property="og:url" content="https://www.instagram.com/nasa/p/Abc/">
    <meta property="og:video" content="https://scontent.cdninstagram.com/video.mp4">`;
  const result = parsePage(html, '/p/Abc/');
  assert.equal(result.username, 'nasa');
  assert.equal(result.video, 'https://scontent.cdninstagram.com/video.mp4');
  const fallback = parsePage('<meta name="description" content="10 likes, 2 comments - nasa on December 7, 2026: caption">', '/p/Abc/');
  assert.equal(fallback.username, 'nasa');
});

test('only allows the configured Pages origin to read API responses', async () => {
  const previous = process.env.ALLOWED_ORIGIN;
  process.env.ALLOWED_ORIGIN = 'https://example.github.io';
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  try {
    const url = `http://127.0.0.1:${server.address().port}/api/view?target=`;
    const allowed = await fetch(url, { headers: { Origin: 'https://example.github.io' } });
    const denied = await fetch(url, { headers: { Origin: 'https://other.example' } });
    assert.equal(allowed.headers.get('access-control-allow-origin'), 'https://example.github.io');
    assert.equal(denied.headers.get('access-control-allow-origin'), null);
    assert.equal(allowed.status, 400);
    delete process.env.ALLOWED_ORIGIN;
    const defaultOrigin = await fetch(url, { headers: { Origin: 'https://walleye001.github.io' } });
    const otherOrigin = await fetch(url, { headers: { Origin: 'https://other.example' } });
    assert.equal(defaultOrigin.headers.get('access-control-allow-origin'), 'https://walleye001.github.io');
    assert.equal(otherOrigin.headers.get('access-control-allow-origin'), null);
  } finally {
    await new Promise(resolve => server.close(resolve));
    if (previous === undefined) delete process.env.ALLOWED_ORIGIN;
    else process.env.ALLOWED_ORIGIN = previous;
  }
});
