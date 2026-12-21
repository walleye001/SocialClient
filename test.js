import { test } from 'node:test';
import assert from 'node:assert/strict';
import { normalizeTarget, parsePage, server } from './server.js';

test('normalizes supported usernames and Instagram links', () => {
  assert.equal(normalizeTarget('@nasa'), '/nasa/');
  assert.equal(normalizeTarget('https://instagram.com/nasa/p/Ab_12/?x=1'), '/nasa/p/Ab_12/');
  assert.equal(normalizeTarget('/stories/highlights/123/'), '/stories/highlights/123/');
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
