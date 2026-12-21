import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { parseDocument } from 'htmlparser2';
import { findAll, getAttributeValue, textContent } from 'domutils';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { renderPublicPage } from './browser.js';
import { normalizeTarget } from './public/target.js';
export { normalizeTarget } from './public/target.js';

const root = path.dirname(fileURLToPath(import.meta.url));
const origin = 'https://www.instagram.com';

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
  const canonical = meta('og:url');
  let postOwner = '';
  try {
    const canonicalPath = normalizeTarget(canonical);
    const match = canonicalPath.match(/^\/([a-zA-Z0-9._]+)\/(?:p|reel|tv)\//);
    postOwner = match?.[1] || '';
  } catch { /* Canonical metadata is optional. */ }
  if (!postOwner && isPost) postOwner = description.match(/comments?\s*-\s*([a-zA-Z0-9._]+)\s+on\s/i)?.[1] || '';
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
    type, path: target, username: type === 'profile' ? parts[0] : postOwner,
    title: meta('og:title') || (tags('title')[0] ? textContent(tags('title')[0]) : ''),
    description, image: mediaUrl(meta('og:image')),
    video: mediaUrl(meta('og:video') || meta('og:video:url') || meta('og:video:secure_url') || attr(tags('video')[0], 'src')),
    items
  };
}

async function fetchPublicHtml(target) {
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

    async function fetchPage(target, limit) {
      let plain;
      let plainError;
      try { plain = await fetchPublicHtml(target); }
      catch (error) { plainError = error; }
      const profile = !/(?:^|\/)(p|reel|tv|stories)\//.test(target);
      if (plain && (!profile || plain.items.filter(item => item.kind !== 'highlight').length >= limit)) {
        return { ...plain, source: 'public-html', pagination: profile ? 'more-may-be-available' : 'unavailable' };
      }
      if (!profile) throw plainError;
      try {
        const rendered = await renderPublicPage(target, limit);
        const result = parsePage(rendered.html, target);
        if (!result.title || /^(login|log in|instagram)\s*[•|]/i.test(result.title)) throw new Error('Instagram did not expose a public profile.');
        return { ...result, source: 'public-browser', pagination: rendered.pagination };
      } catch (error) {
        if (plain) return { ...plain, source: 'public-html', pagination: 'limited', warning: `More posts could not be collected: ${error.message}` };
        throw new Error(`${plainError?.message || 'Public profile unavailable.'} Browser attempt: ${error.message}`);
      }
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
      const limit = Number(url.searchParams.get('limit') || 12);
      if (!Number.isInteger(limit) || limit < 12 || limit > 60) throw new Error('The post limit must be an integer from 12 to 60.');
      const result = await fetchPage(target, limit);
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
