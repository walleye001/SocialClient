import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { parseDocument } from 'htmlparser2';
import { findAll, getAttributeValue, textContent } from 'domutils';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { renderPublicPage } from './browser.js';
import { normalizeTarget, targetPlatform } from './public/target.js';
export { normalizeTarget } from './public/target.js';

const root = path.dirname(fileURLToPath(import.meta.url));
const origin = 'https://www.instagram.com';
const bootstraps = new WeakMap();
const feedPages = new Map();
const timelineQuery = 'PolarisLoggedOutDesktopWWWProfilePostsTabContentQuery_connection';

function mediaUrl(value) {
  try {
    const url = new URL(value);
    if (url.protocol === 'https:' && (url.hostname.endsWith('.cdninstagram.com') || url.hostname.endsWith('.fbcdn.net'))) return url.href;
  } catch { /* Missing or invalid media URLs are not displayed. */ }
  return '';
}

function publicationDate(value) {
  if (typeof value === 'number' && (!Number.isSafeInteger(value) || value <= 0)) return undefined;
  if (typeof value !== 'number' && (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}T/.test(value))) return undefined;
  const date = new Date(typeof value === 'number' ? value * 1000 : value);
  return Number.isFinite(date.getTime()) ? date.toISOString() : undefined;
}

function mediaPreview(value) {
  const images = Array.isArray(value?.image_versions2?.candidates) ? value.image_versions2.candidates : [];
  const videos = Array.isArray(value?.video_versions) ? value.video_versions : [];
  return {
    image: mediaUrl(value?.display_uri || value?.display_url) || images.map(image => mediaUrl(image?.url)).find(Boolean) || '',
    video: mediaUrl(value?.video_url) || videos.map(video => mediaUrl(video?.url)).find(Boolean) || ''
  };
}

function visitPublicData(html, visit) {
  const document = parseDocument(html);
  const walk = (value, depth = 0) => {
    if (!value || typeof value !== 'object' || depth > 40) return;
    visit(value);
    for (const child of Object.values(value)) walk(child, depth + 1);
  };
  for (const script of findAll(node => node.type === 'script' && getAttributeValue(node, 'type') === 'application/json', document.children)) {
    let data;
    try { data = JSON.parse(textContent(script)); }
    catch (error) { if (error instanceof SyntaxError) continue; throw error; }
    walk(data);
  }
}

function profileMetadata(user) {
  const counts = {};
  for (const [key, value] of [['posts', user.all_media_count ?? user.media_count], ['followers', user.follower_count], ['following', user.following_count]]) {
    if (Number.isSafeInteger(value) && value >= 0) counts[key] = value;
  }
  const links = [];
  const seen = new Set();
  const candidates = Array.isArray(user.bio_links) ? [...user.bio_links] : [];
  if (user.external_url) candidates.push({ url: user.external_url });
  for (const candidate of candidates) {
    let url;
    try { url = new URL(candidate?.url); } catch { continue; }
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.hostname === 'l.instagram.com' || seen.has(url.href)) continue;
    seen.add(url.href);
    links.push({ url: url.href, title: typeof candidate.title === 'string' && candidate.title ? candidate.title : url.hostname });
  }
  return {
    ...(typeof user.biography === 'string' ? { bio: user.biography } : {}),
    ...(typeof user.full_name === 'string' ? { displayName: user.full_name } : {}),
    ...(Object.keys(counts).length ? { counts } : {}), links
  };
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
    const time = findAll(node => node.type === 'tag' && node.name === 'time', el.children)[0];
    items.push({ path: dest, kind, image, publishedAt: publicationDate(attr(time, 'datetime')), label: getAttributeValue(el, 'aria-label') || getAttributeValue(img, 'alt') || kind });
  }
  const result = {
    type, path: target, username: type === 'profile' ? parts[0] : postOwner,
    title: meta('og:title') || (tags('title')[0] ? textContent(tags('title')[0]) : ''),
    description, image: mediaUrl(meta('og:image')),
    video: mediaUrl(meta('og:video') || meta('og:video:url') || meta('og:video:secure_url') || attr(tags('video')[0], 'src')),
    ...(isPost ? { publishedAt: publicationDate(attr(tags('time')[0], 'datetime') || meta('article:published_time')) } : {}),
    items
  };
  const code = target.match(/\/(?:p|reel|tv)\/([^/]+)/)?.[1];
  visitPublicData(html, value => {
    if (!isPost && typeof value.username === 'string' && value.username.toLowerCase() === parts[0]?.toLowerCase() && typeof value.biography === 'string') {
      Object.assign(result, profileMetadata(value));
    }
    const media = value.xig_polaris_media;
    if (isPost && media?.code === code && media.if_not_gated_logged_out) {
      const publicMedia = media.if_not_gated_logged_out;
      if (publicMedia.code !== code) return;
      const preview = mediaPreview(publicMedia);
      result.video = preview.video || result.video;
      result.image = preview.image || result.image;
      if (typeof publicMedia.caption?.text === 'string') result.description = publicMedia.caption.text;
      if (typeof publicMedia.user?.username === 'string') result.username = publicMedia.user.username;
      result.publishedAt = publicationDate(publicMedia.taken_at ?? publicMedia.taken_at_timestamp) || result.publishedAt;
      if (publicMedia.media_type === 2) result.mediaType = 'video';
      if (publicMedia.media_type === 8 || Array.isArray(publicMedia.carousel_media)) {
        result.mediaType = 'carousel';
        const children = Array.isArray(publicMedia.carousel_media) ? publicMedia.carousel_media : [];
        result.media = children.map(mediaPreview).filter(item => item.image || item.video);
        result.mediaCount = children.length;
        if (result.media.length < children.length) result.warning = 'Some carousel items did not have an available public media URL.';
      }
    }
  });
  return result;
}

export function parseProfileEmbed(html, target) {
  const match = html.match(/"contextJSON":("(?:[^"\\]|\\.)*")/);
  if (!match) throw new Error('Instagram did not return public profile embed data.');
  const context = JSON.parse(JSON.parse(match[1]))?.context;
  const username = target.split('/').filter(Boolean)[0];
  if (typeof context?.username !== 'string' || context.username.toLowerCase() !== username.toLowerCase() ||
      !Array.isArray(context.graphql_media)) throw new Error('Instagram returned an unexpected public profile embed.');
  const items = [];
  const seen = new Set();
  for (const entry of context.graphql_media) {
    const post = entry?.shortcode_media;
    if (!post || !/^[a-zA-Z0-9_-]{1,50}$/.test(post.shortcode)) continue;
    const image = mediaUrl(post.display_url);
    if (!image || seen.has(post.shortcode)) continue;
    seen.add(post.shortcode);
    const description = post.edge_media_to_caption?.edges?.[0]?.node?.text;
    items.push({
      path: `/${username}/p/${post.shortcode}/`, image, publishedAt: publicationDate(post.taken_at_timestamp),
      kind: post.__typename === 'GraphSidecar' || post.edge_sidecar_to_children ? 'carousel' : post.is_video ? 'reel' : 'post',
      isSingleImage: post.__typename === 'GraphImage',
      username: typeof post.owner?.username === 'string' && /^[a-zA-Z0-9._]{1,30}$/.test(post.owner.username) ? post.owner.username : username,
      description: typeof description === 'string' ? description : '',
      label: typeof description === 'string' && description ? description : 'Open post'
    });
  }
  if (!items.length) throw new Error('Instagram did not expose any posts in this public profile embed.');
  const counts = {};
  for (const [key, value] of [['posts', context.posts_count], ['followers', context.followers_count]]) {
    if (Number.isSafeInteger(value) && value >= 0) counts[key] = value;
  }
  return {
    type: 'profile', path: target, username, title: `@${username}`,
    description: typeof context.full_name === 'string' ? context.full_name : '',
    image: mediaUrl(context.profile_pic_url), video: '', counts, items,
    source: 'public-embed', pagination: 'limited',
    warning: `Showing ${items.length} posts from Instagram's public profile embed. The full feed, bio and following count were not returned.`
  };
}

export function parsePublicTimeline(html, username) {
  const candidates = [];
  const ids = new Set();
  let pk;
  visitPublicData(html, value => {
    if (typeof value.username === 'string' && value.username.toLowerCase() === username.toLowerCase()) {
      if (value.is_private === true) throw new Error('Instagram marks this profile as private.');
      if (typeof value.id === 'string' && /^[a-zA-Z0-9:_=-]{1,128}$/.test(value.id)) ids.add(value.id);
      if (typeof value.pk === 'string' && /^[0-9]{1,30}$/.test(value.pk)) pk = value.pk;
    }
    if (value.polaris_ordered_timeline_connection && typeof value.id === 'string') candidates.push(value);
  });
  const profile = candidates.find(candidate => ids.has(candidate.id));
  const id = profile?.id || ids.values().next().value;
  if (!id) return undefined;
  const timeline = profile?.polaris_ordered_timeline_connection;
  return {
    id, pk,
    ...(Array.isArray(timeline?.edges) && typeof timeline.page_info?.has_next_page === 'boolean'
      ? parseTimelinePage(timeline, username) : { items: [], after: undefined })
  };
}

function parseTimelinePage(timeline, username) {
  if (!Array.isArray(timeline?.edges) || typeof timeline.page_info?.has_next_page !== 'boolean') {
    throw new Error('Instagram returned an incomplete public timeline.');
  }
  const items = [];
  const seen = new Set();
  for (const edge of timeline.edges) {
    const node = edge?.node;
    if (typeof node?.code !== 'string' || !/^[a-zA-Z0-9_-]{1,50}$/.test(node.code) || seen.has(node.code)) continue;
    const candidates = Array.isArray(node.image_versions2?.candidates) ? node.image_versions2.candidates : [];
    const image = mediaUrl(node.display_uri || node.display_url) ||
      candidates.map(candidate => mediaUrl(candidate?.url)).find(Boolean);
    if (!image) continue;
    seen.add(node.code);
    const description = typeof node.caption?.text === 'string' ? node.caption.text : '';
    items.push({
      path: `/${username}/p/${node.code}/`, image, description, publishedAt: publicationDate(node.taken_at ?? node.taken_at_timestamp),
      kind: node.media_type === 8 || node.__typename === 'XIGPolarisCarouselMedia' ? 'carousel' : node.media_type === 2 || node.__typename === 'XIGPolarisVideoMedia' ? 'reel' : 'post',
      isSingleImage: node.media_type === 1 || node.__typename === 'XIGPolarisImageMedia',
      username: typeof node.user?.username === 'string' ? node.user.username : username,
      label: description || node.accessibility_caption || 'Open post'
    });
  }
  const after = timeline.page_info.end_cursor;
  if (timeline.page_info.has_next_page &&
      (typeof after !== 'string' || !after.length || after.length > 2048 || /[\0\r\n]/.test(after))) {
    throw new Error('Instagram returned an invalid public timeline cursor.');
  }
  if (timeline.page_info.has_next_page && !items.length) throw new Error('Instagram did not return posts for the next public page.');
  return { items, after: timeline.page_info.has_next_page ? after : undefined };
}

async function readPublicBody(response) {
  if (Number(response.headers.get('content-length')) > 5_000_000) throw new Error('Instagram returned an unexpectedly large response.');
  const reader = response.body.getReader();
  const chunks = [];
  let size = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > 5_000_000) { await reader.cancel(); throw new Error('Instagram returned an unexpectedly large response.'); }
    chunks.push(value);
  }
  return Buffer.concat(chunks).toString('utf8');
}

function saveFeedPage(profile, bootstrap, after) {
  const now = Date.now();
  for (const [key, page] of feedPages) if (page.expires <= now) feedPages.delete(key);
  if (feedPages.size >= 100) feedPages.delete(feedPages.keys().next().value);
  const token = randomUUID();
  feedPages.set(token, { profile, bootstrap, after, expires: now + 10 * 60 * 1000 });
  return token;
}

async function fetchPublicQuery(profile, bootstrap, docId, name, variables) {
  if (!bootstrap?.id || !bootstrap.lsd) throw new Error('Instagram did not provide an anonymous timeline bootstrap.');
  const headers = {
    'user-agent': 'Googlebot', accept: 'application/json',
    'content-type': 'application/x-www-form-urlencoded',
    origin, referer: `${origin}/${profile.username}/`,
    'x-ig-app-id': '936619743392459', 'x-fb-friendly-name': name, 'x-fb-lsd': bootstrap.lsd
  };
  if (bootstrap.csrf) {
    headers['x-csrftoken'] = bootstrap.csrf;
    headers.cookie = `csrftoken=${bootstrap.csrf}`;
  }
  const response = await fetch(`${origin}/api/graphql`, {
    method: 'POST', headers, redirect: 'error', signal: AbortSignal.timeout(20000),
    body: new URLSearchParams({
      av: '0', doc_id: docId, fb_api_caller_class: 'RelayModern',
      fb_api_req_friendly_name: name, lsd: bootstrap.lsd, server_timestamps: 'true',
      variables: JSON.stringify(variables)
    })
  });
  if (!response.ok) throw new Error(`Instagram public query returned HTTP ${response.status}.`);
  const text = await readPublicBody(response);
  const data = JSON.parse(text.trim().replace(/^for \(;;\);/, ''));
  if (data.require_login || data.errors?.length || data.error) {
    throw new Error(`Instagram rejected the public query: ${data.errors?.[0]?.message || data.error || 'sign-in required'}`);
  }
  return data.data;
}

async function fetchProfileMetadata(profile, bootstrap) {
  if (!bootstrap.pk) throw new Error('Instagram did not expose the public profile lookup ID.');
  const data = await fetchPublicQuery(profile, bootstrap, '28036671149327607', 'PolarisProfilePageContentQuery', {
    enable_integrity_filters: true, id: bootstrap.pk, render_surface: 'PROFILE',
    __relay_internal__pv__PolarisCannesGuardianExperienceEnabledrelayprovider: true,
    __relay_internal__pv__PolarisCASB976ProfileEnabledrelayprovider: false,
    __relay_internal__pv__PolarisWebSchoolsEnabledrelayprovider: false,
    __relay_internal__pv__PolarisRepostsConsumptionEnabledrelayprovider: false,
    __relay_internal__pv__PolarisShortDramaEnabledrelayprovider: false
  });
  const user = data?.user;
  if (typeof user?.username !== 'string' || user.username.toLowerCase() !== profile.username.toLowerCase() || user.is_private === true) {
    throw new Error('Instagram did not return the requested public profile metadata.');
  }
  return profileMetadata(user);
}

async function fetchTimeline(profile, bootstrap, after = null) {
  const data = await fetchPublicQuery(profile, bootstrap, '28904005159232689', timelineQuery, {
    id: bootstrap.id, after, before: null, first: 12, last: null,
    __relay_internal__pv__PolarisSEOIsCrawlerrelayprovider: false
  });
  const page = parseTimelinePage(data?.node?.polaris_ordered_timeline_connection, profile.username);
  if (page.after === after) throw new Error('Instagram did not advance the public timeline cursor.');
  return {
    ...profile, items: page.items, source: 'public-timeline',
    pagination: page.after ? 'more-may-be-available' : 'limited',
    warning: profile.metadataWarning, nextCursor: page.after ? saveFeedPage(profile, bootstrap, page.after) : undefined
  };
}

async function fetchPublicHtml(target, embed = false) {
  let url = new URL(embed ? `${target}embed/` : target, origin);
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
    const html = await readPublicBody(response);
    const result = embed ? parseProfileEmbed(html, target) : parsePage(html, target);
    if (!result.title || /^(login|log in|instagram)\s*[•|]/i.test(result.title)) throw new Error('Instagram did not provide a public preview for this page.');
    if (!embed && result.username) {
      const timeline = parsePublicTimeline(html, result.username);
      if (timeline) {
        const lsd = html.match(/"LSD"\s*,\s*\[\s*\]\s*,\s*\{[^{}]*"token"\s*:\s*"([a-zA-Z0-9_-]{1,512})"/)?.[1];
        const csrf = response.headers.getSetCookie().find(cookie => cookie.startsWith('csrftoken='))?.split(';')[0].slice(10);
        bootstraps.set(result, { ...timeline, lsd, csrf: /^[a-zA-Z0-9_-]{1,512}$/.test(csrf || '') ? csrf : undefined });
      }
    }
    return result;
  }
  throw new Error('Instagram redirected too many times.');
}

async function fetchPage(target, limit, cursor) {
  if (cursor) {
    const page = feedPages.get(cursor);
    if (!page || page.expires <= Date.now()) throw new Error('This feed session expired. Reload the profile to continue.');
    if (page.profile.path !== target) throw new Error('The feed cursor does not match this profile.');
    return fetchTimeline(page.profile, page.bootstrap, page.after);
  }
  let plain;
  let plainError;
  try { plain = await fetchPublicHtml(target); }
  catch (error) { plainError = error; }
  const profile = !/(?:^|\/)(p|reel|tv|stories)\//.test(target);
  const bootstrap = plain && bootstraps.get(plain);
  if (profile && bootstrap?.lsd && bootstrap.items.length) {
    return {
      ...plain, items: bootstrap.items, source: 'public-timeline',
      pagination: bootstrap.after ? 'more-may-be-available' : 'limited',
      nextCursor: bootstrap.after ? saveFeedPage(plain, bootstrap, bootstrap.after) : undefined
    };
  }
  if (plain && (!profile || plain.items.filter(item => item.kind !== 'highlight').length >= limit)) {
    return { ...plain, source: 'public-html', pagination: profile ? 'more-may-be-available' : 'unavailable' };
  }
  if (!profile) throw plainError;
  if (target.endsWith('/tagged/') && plainError) throw plainError;
  let embedError;
  if (/^\/[a-zA-Z0-9._]{1,30}\/$/.test(target) &&
      (!plain || !plain.items.some(item => item.kind !== 'highlight'))) {
    try {
      const embedded = await fetchPublicHtml(target, true);
      const seed = embedded.items.find(item => item.kind === 'post') || embedded.items[0];
      let paginationError;
      try {
        const post = await fetchPublicHtml(seed.path);
        const bootstrap = bootstraps.get(post);
        if (bootstrap?.lsd && post.username.toLowerCase() === embedded.username.toLowerCase()) {
          try { Object.assign(embedded, await fetchProfileMetadata(embedded, bootstrap)); }
          catch (error) { embedded.metadataWarning = `Profile metadata could not be loaded: ${error.message}`; }
          try { return await fetchTimeline(embedded, bootstrap); }
          catch (error) { paginationError = error; }
        }
        const items = new Map(embedded.items.map(item => [item.path.match(/\/(?:p|reel|tv)\/([^/]+)/)[1], item]));
        for (const item of post.items) {
          if (!item.path.toLowerCase().startsWith(`/${embedded.username.toLowerCase()}/`) || item.kind === 'highlight') continue;
          const code = item.path.match(/\/(?:p|reel|tv)\/([^/]+)/)?.[1];
          if (code && !items.has(code)) items.set(code, item);
        }
        return {
          ...embedded, items: [...items.values()],
          warning: `Showing ${items.size} posts exposed by Instagram's public embed and linked post. The remaining feed was not returned.${paginationError ? ` Public pagination is unavailable: ${paginationError.message}` : ''}${embedded.metadataWarning ? ` ${embedded.metadataWarning}` : ''}`
        };
      } catch (error) {
        return { ...embedded, warning: `${embedded.warning} Additional public post links could not be collected: ${error.message}` };
      }
    }
    catch (error) { embedError = error; }
  }
  try {
    const rendered = await renderPublicPage(target, limit);
    const result = parsePage(rendered.html, target);
    if (!result.title || /^(login|log in|instagram)\s*[•|]/i.test(result.title)) throw new Error('Instagram did not expose a public profile.');
    return { ...result, source: 'public-browser', pagination: rendered.pagination };
  } catch (error) {
    if (plain) return { ...plain, source: 'public-html', pagination: 'limited', warning: `More posts could not be collected: ${error.message}` };
    throw new Error(`${plainError?.message || 'Public profile unavailable.'}${embedError ? ` Public embed attempt: ${embedError.message}` : ''} Browser attempt: ${error.message}`);
  }
}

const files = {
  '/': ['public/index.html', 'text/html; charset=utf-8'],
  '/app.js': ['public/app.js', 'text/javascript; charset=utf-8'],
  '/config.js': ['public/config.js', 'text/javascript; charset=utf-8'],
  '/target.js': ['public/target.js', 'text/javascript; charset=utf-8'],
  '/style.css': ['public/style.css', 'text/css; charset=utf-8']
};

export const server = http.createServer(async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Content-Security-Policy', "default-src 'self'; img-src 'self' data: https://*.cdninstagram.com https://*.fbcdn.net https://pbs.twimg.com; media-src https://*.cdninstagram.com https://*.fbcdn.net https://video.twimg.com; style-src 'self'; script-src 'self'; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'");
  if (req.method !== 'GET') { res.writeHead(405).end(); return; }
  const url = new URL(req.url, 'http://localhost');
  if (url.pathname === '/health') {
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' })
      .end(JSON.stringify({ status: 'ok', revision: process.env.RENDER_GIT_COMMIT }));
    return;
  }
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
      const cursor = url.searchParams.get('cursor');
      if (targetPlatform(target) === 'x' && cursor !== null) throw new Error('X does not expose an anonymous cursor through this public source.');
      if (cursor !== null && !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(cursor)) throw new Error('The feed cursor is invalid.');
      let result = targetPlatform(target) === 'x' ? (await renderPublicPage(target, limit)).data : await fetchPage(target, limit, cursor);
      if (url.searchParams.get('metadataOnly') === 'true' && result.type === 'post') {
        const { type, platform, path, username, title, description, publishedAt, warning, source } = result;
        result = { type, platform, path, username, title, description, publishedAt, warning, source, metadataOnly: true, items: [] };
      }
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' }).end(JSON.stringify(result));
    } catch (error) {
      res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' }).end(JSON.stringify({ error: error.message || 'Unable to load public content.' }));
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
