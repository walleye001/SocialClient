import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { parseDocument } from 'htmlparser2';
import { findAll, getAttributeValue, textContent } from 'domutils';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = path.dirname(fileURLToPath(import.meta.url));
const origin = 'https://www.instagram.com';
const reserved = new Set(['accounts', 'about', 'api', 'explore', 'reels', 'stories', 'p', 'reel', 'tv', 'direct', 'developer', 'legal', 'web']);

export function normalizeTarget(input) {
  let value = String(input || '').trim();
  if (!value || value.length > 500) throw new Error('Enter an Instagram username or link.');
  if (/(?:^|\/)(?:\.|%2e){1,2}(?:\/|$|[?#])/i.test(value)) throw new Error('Enter a valid Instagram username or link.');
  if (/^@?[a-zA-Z0-9._]{1,30}$/.test(value)) value = `/${value.replace(/^@/, '')}/`;
  let url;
  try {
    url = new URL(value, origin);
  } catch {
    throw new Error('Enter a valid Instagram username or link.');
  }
  if (url.protocol !== 'https:' || !['instagram.com', 'www.instagram.com'].includes(url.hostname) || url.username || url.password || url.port) {
    throw new Error('Only Instagram links are supported.');
  }
  const parts = url.pathname.split('/').filter(Boolean);
  const user = '[a-zA-Z0-9._]{1,30}';
  const code = '[a-zA-Z0-9_-]{1,50}';
  const p = '/' + parts.join('/') + '/';
  const valid = new RegExp(`^/(?:${user}/(?:reels/|tagged/)?|(?:${user}/)?(?:p|reel|tv)/${code}/|stories/(?:${user}/${code}|highlights/[0-9]+)/)$`, 'i').test(p);
  if (!valid || (parts.length === 1 && reserved.has(parts[0].toLowerCase()))) {
    throw new Error('Use a profile, post, reel, or story link.');
  }
  return p;
}

function mediaUrl(value) {
  try {
    const url = new URL(value);
    if (url.protocol === 'https:' && (url.hostname.endsWith('.cdninstagram.com') || url.hostname.endsWith('.fbcdn.net'))) return url.href;
  } catch { /* Missing or invalid media URLs are not displayed. */ }
  return '';
}

export function parsePage(html, target) {
  const document = parseDocument(html);
  const tags = name => findAll(node => node.type === 'tag' && node.name === name, document.children);
  const attr = (node, name) => node ? getAttributeValue(node, name) : '';
  const metas = tags('meta');
  const meta = name => attr(metas.find(node => attr(node, 'property') === name), 'content') || '';
  const description = attr(metas.find(node => attr(node, 'name') === 'description'), 'content') || meta('og:description');
  const parts = target.split('/').filter(Boolean);
  const isPost = parts.some(p => ['p', 'reel', 'tv'].includes(p));
  const isStory = parts[0] === 'stories';
  const type = isPost ? 'post' : isStory ? 'story' : 'profile';
  const items = [];
  const seen = new Set();
  for (const el of tags('a')) {
    const href = getAttributeValue(el, 'href');
    if (!href) continue;
    let dest;
    try { dest = normalizeTarget(href); } catch { continue; }
    if (seen.has(dest)) continue;
    const segment = dest.split('/').filter(Boolean);
    const kind = segment[0] === 'stories' && segment[1] === 'highlights' ? 'highlight'
      : segment.includes('p') ? 'post' : segment.includes('reel') ? 'reel' : '';
    if (!kind) continue;
    const img = findAll(node => node.type === 'tag' && node.name === 'img', el.children)[0];
    const image = mediaUrl(img && getAttributeValue(img, 'src'));
    if (!image) continue;
    seen.add(dest);
    items.push({ path: dest, kind, image, label: getAttributeValue(el, 'aria-label') || getAttributeValue(img, 'alt') || kind });
  }
  return {
    type, path: target, username: type === 'profile' ? parts[0] : '',
    title: meta('og:title') || (tags('title')[0] ? textContent(tags('title')[0]) : ''),
    description, image: mediaUrl(meta('og:image')),
    video: mediaUrl(meta('og:video') || meta('og:video:url') || meta('og:video:secure_url')),
    items
  };
}

async function fetchPage(target) {
  let url = new URL(target, origin);
  for (let count = 0; count < 4; count++) {
    const response = await fetch(url, {
      headers: { 'user-agent': 'Googlebot', accept: 'text/html' },
      redirect: 'manual',
      signal: AbortSignal.timeout(20000)
    });
    if (response.status >= 300 && response.status < 400) {
      const location = response.headers.get('location');
      if (!location) throw new Error('Instagram returned an invalid redirect.');
      url = new URL(location, url);
      if (url.protocol !== 'https:' || !['instagram.com', 'www.instagram.com'].includes(url.hostname) || url.port || url.username || url.password) throw new Error('Instagram redirected to an unsupported address.');
      if (url.pathname.startsWith('/accounts/login')) throw new Error('Instagram requires sign-in for this content, so it is unavailable here.');
      continue;
    }
    if (response.status === 404) throw new Error('This Instagram page was not found or is unavailable.');
    if (!response.ok) throw new Error(`Instagram returned HTTP ${response.status}. Please try again later.`);
    const length = Number(response.headers.get('content-length'));
    if (length > 5_000_000) throw new Error('Instagram returned an unexpectedly large page.');
    const reader = response.body.getReader();
    const chunks = [];
    let size = 0;
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.length;
      if (size > 5_000_000) { await reader.cancel(); throw new Error('Instagram returned an unexpectedly large page.'); }
      chunks.push(value);
    }
    const html = Buffer.concat(chunks).toString('utf8');
    const result = parsePage(html, target);
    if (!result.title || /^(login|log in|instagram)\s*[•|]/i.test(result.title)) throw new Error('Instagram did not provide a public preview for this page.');
    return result;
  }
  throw new Error('Instagram redirected too many times.');
}

const files = {
  '/': ['public/index.html', 'text/html; charset=utf-8'],
  '/app.js': ['public/app.js', 'text/javascript; charset=utf-8'],
  '/config.js': ['public/config.js', 'text/javascript; charset=utf-8'],
  '/style.css': ['public/style.css', 'text/css; charset=utf-8']
};

export const server = http.createServer(async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Content-Security-Policy', "default-src 'self'; img-src 'self' https://*.cdninstagram.com https://*.fbcdn.net; media-src https://*.cdninstagram.com https://*.fbcdn.net; style-src 'self'; script-src 'self'; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'");
  if (req.method !== 'GET') { res.writeHead(405).end(); return; }
  const url = new URL(req.url, 'http://localhost');
  if (url.pathname === '/api/view') {
    const allowedOrigin = process.env.ALLOWED_ORIGIN || 'https://walleye001.github.io';
    if (allowedOrigin && req.headers.origin === allowedOrigin) {
      res.setHeader('Access-Control-Allow-Origin', allowedOrigin);
      res.setHeader('Vary', 'Origin');
    }
    try {
      const target = normalizeTarget(url.searchParams.get('target'));
      const result = await fetchPage(target);
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' }).end(JSON.stringify(result));
    } catch (error) {
      res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' }).end(JSON.stringify({ error: error.message || 'Unable to load Instagram content.' }));
    }
    return;
  }
  const file = files[url.pathname];
  if (!file) { res.writeHead(404).end('Not found'); return; }
  try {
    const data = await readFile(path.join(root, file[0]));
    res.writeHead(200, { 'Content-Type': file[1] }).end(data);
  } catch {
    res.writeHead(500).end('Unable to load application.');
  }
});

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const port = Number(process.env.PORT || 3000);
  const host = process.env.HOST || (process.env.RENDER === 'true' ? '0.0.0.0' : '127.0.0.1');
  server.listen(port, host, () => console.log(`Quietly is listening on ${host}:${server.address().port}`));
}
