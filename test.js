import { test } from 'node:test';
import assert from 'node:assert/strict';
import puppeteer from 'puppeteer';
import { normalizeTarget, parsePage, parseProfileEmbed, server } from './server.js';
import { collectPublicPage } from './extension/collect.js';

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
          link.append(img);
          document.querySelector('main').append(link);
        }
      };
      append();
      document.querySelector('button').addEventListener('click', append);
    });
    const data = await page.evaluate(collectPublicPage, { path: '/nasa/', limit: 36 });
    assert.equal(data.items.length, 36);
    assert.equal(new Set(data.items.map(item => item.path)).size, 36);
    assert.equal(data.username, 'nasa');
    assert.ok(data.items.every(item => item.preview?.startsWith('data:image/jpeg;base64,')));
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
  } finally {
    await new Promise(resolve => server.close(resolve));
  }
});

test('public profile embeds reject mismatched owners, absent data and unsafe thumbnails', () => {
  const html = context => `<script>{"contextJSON":${JSON.stringify(JSON.stringify({ context }))}}</script>`;
  const context = { username: 'deerassociation', graphql_media: [
    { shortcode_media: { shortcode: 'Safe', display_url: 'https://scontent.cdninstagram.com/safe.jpg' } },
    { shortcode_media: { shortcode: 'Bad', display_url: 'https://evil.example/image.jpg' } },
    { shortcode_media: { shortcode: '../Bad', display_url: 'https://scontent.cdninstagram.com/image.jpg' } }
  ] };
  const data = parseProfileEmbed(html(context), '/deerassociation/');
  assert.equal(data.items.length, 1);
  assert.equal(data.items[0].path, '/deerassociation/p/Safe/');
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
        caption: { text: `Caption ${batch}-${i}` }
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
    caption: { text: 'Actual video caption' }, user: { username: 'deerassociation' }
  };
  const html = value => `<meta property="og:title" content="Video">
    <script type="application/json">${JSON.stringify({ data: { xig_polaris_media: value } })}</script>`;
  const data = parsePage(html({ code: 'Video', if_not_gated_logged_out: media }), '/p/Video/');
  assert.equal(data.video, 'https://scontent.cdninstagram.com/video.mp4');
  assert.equal(data.mediaType, 'video');
  assert.equal(data.description, 'Actual video caption');
  assert.equal(data.username, 'deerassociation');
  const gated = parsePage(html({ code: 'Video', if_not_gated_logged_out: null, if_gated: media }), '/p/Video/');
  assert.equal(gated.video, '');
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
              { kind: 'post', path: '/deerassociation/p/First/', image: 'https://scontent.cdninstagram.com/expired.jpg' },
              { kind: 'post', path: '/deerassociation/p/Good/', image }
            ]
          };
          globalThis.lookupCount++;
          return {
            type: 'post', username: 'deerassociation', path: message.target, image,
            description: 'Caption from the individual public post',
            items: [{ kind: 'post', path: '/deerassociation/p/Related/', image }]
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
            items: [{ kind: 'post', path: '/deerassociation/p/Embed/', image, description: 'Returned public caption' }]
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

test('web load-more appends beyond 60 posts and reels fetch actual media instead of cached thumbnails', async () => {
  const browser = await puppeteer.launch();
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  try {
    const page = await browser.newPage();
    await page.setRequestInterception(true);
    page.on('request', request => {
      if (new URL(request.url()).hostname === 'scontent.cdninstagram.com') request.respond({ status: 404, body: '' });
      else request.continue();
    });
    await page.evaluateOnNewDocument(() => {
      const image = 'data:image/svg+xml,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="8" height="8"><rect width="8" height="8" fill="green"/></svg>');
      const originalFetch = globalThis.fetch.bind(globalThis);
      globalThis.videoLookups = 0;
      globalThis.fetch = async (input, options) => {
        const url = new URL(input, location.href);
        if (url.pathname !== '/api/view') return originalFetch(input, options);
        const target = url.searchParams.get('target');
        if (target === '/deerassociation/tagged/') return Response.json({ error: 'Instagram requires sign-in for tagged posts.' }, { status: 400 });
        if (target.includes('/p/')) {
          globalThis.videoLookups++;
          return Response.json({
            type: 'post', path: target, username: 'deerassociation', image,
            mediaType: 'video', video: 'https://scontent.cdninstagram.com/video.mp4',
            description: 'Actual fetched video caption', items: []
          });
        }
        const batch = Number(url.searchParams.get('cursor') || 0);
        if (globalThis.failFeedPage) return Response.json({ error: 'Instagram rate limited this page.' }, { status: 400 });
        return Response.json({
          type: 'profile', source: 'public-timeline', path: '/deerassociation/', username: 'deerassociation',
          description: 'National Deer Association', bio: 'Public conservation bio',
          links: [{ url: 'https://deerassociation.com/', title: 'Official website' }],
          pagination: batch < 6 ? 'more-may-be-available' : 'limited',
          nextCursor: batch < 6 ? String(batch + 1) : undefined,
          items: Array.from({ length: 12 }, (_, i) => ({
            kind: batch === 0 && i === 0 ? 'reel' : 'post',
            path: `/deerassociation/p/Post${batch}-${i}/`, image, description: 'Cached thumbnail caption'
          }))
        });
      };
    });
    await page.goto(`http://127.0.0.1:${server.address().port}/?target=%40deerassociation`);
    await page.waitForSelector('.load-more');
    for (let batch = 1; batch <= 6; batch++) {
      if (batch === 2) {
        await page.evaluate(() => { globalThis.failFeedPage = true; });
        await page.click('.load-more');
        await page.waitForFunction(() => document.querySelector('#result-content .error')?.textContent.includes('rate limited'));
        assert.equal(await page.$eval('.profile-bio', node => node.textContent), 'Public conservation bio');
        assert.equal(await page.$$('.post-card').then(items => items.length), 24);
        await page.evaluate(() => { globalThis.failFeedPage = false; });
      }
      await page.click('.load-more');
      await page.waitForFunction(count => document.querySelectorAll('.post-card').length === count, {}, (batch + 1) * 12);
    }
    assert.equal(await page.$$('.post-card').then(items => items.length), 84);
    assert.equal(await page.$('.load-more'), null);
    assert.equal(await page.$eval('.profile-bio', node => node.textContent), 'Public conservation bio');
    assert.equal(await page.$eval('.profile-links a', node => node.href), 'https://deerassociation.com/');
    await page.click('.post-card');
    await page.waitForSelector('.detail video');
    assert.equal(await page.evaluate(() => globalThis.videoLookups), 1);
    assert.equal(await page.$eval('.detail-description', node => node.textContent), 'Actual fetched video caption');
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
