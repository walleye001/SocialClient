import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import puppeteer from 'puppeteer';
import { normalizeTarget, parsePage, server } from './server.js';

test('normalizes supported usernames and Instagram links', () => {
  assert.equal(normalizeTarget('@nasa'), '/nasa/');
  assert.equal(normalizeTarget('https://instagram.com/nasa/p/Ab_12/?x=1'), '/nasa/p/Ab_12/');
  assert.equal(normalizeTarget('/stories/highlights/123/'), '/stories/highlights/123/');
});

test('the extension collects more than 24 posts using public load-more actions', async () => {
  const browser = await puppeteer.launch();
  try {
    const page = await browser.newPage();
    await page.setRequestInterception(true);
    page.on('request', request => request.respond({ contentType: 'text/html', body: '<meta property="og:title" content="NASA (@nasa)"><main></main><button>Show more posts from nasa</button>' }));
    await page.goto('https://www.instagram.com/nasa/');
    await page.evaluate(() => {
      let index = 0;
      const append = () => {
        for (let i = 0; i < 12; i++) {
          const link = document.createElement('a');
          link.href = `/nasa/p/Test${index++}/`;
          const img = document.createElement('img');
          img.src = `https://scontent.cdninstagram.com/${index}.jpg`;
          link.append(img);
          document.querySelector('main').append(link);
        }
      };
      append();
      document.querySelector('button').addEventListener('click', append);
      globalThis.quietlyRequest = { path: '/nasa/', limit: 36 };
    });
    const data = await page.evaluate(await readFile(new URL('./extension/collect.js', import.meta.url), 'utf8'));
    assert.equal(data.items.length, 36);
    assert.equal(new Set(data.items.map(item => item.path)).size, 36);
    assert.equal(data.username, 'nasa');
  } finally { await browser.close(); }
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
