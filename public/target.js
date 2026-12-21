const origin = 'https://www.instagram.com';
const reserved = new Set(['accounts', 'about', 'api', 'explore', 'reels', 'stories', 'p', 'reel', 'tv', 'share', 'direct', 'developer', 'legal', 'web']);

export function normalizeTarget(input) {
  let value = String(input || '').trim();
  if (!value || value.length > 500) throw new Error('Enter an Instagram username or link.');
  if (/^(?:www\.)?instagram\.com(?:\/|$)/i.test(value)) value = `https://${value}`;
  if (/(?:^|\/)(?:\.|%2e){1,2}(?:\/|$|[?#])/i.test(value)) throw new Error('Enter a valid Instagram username or link.');
  if (/^@?[a-zA-Z0-9._]{1,30}$/.test(value)) value = `/${value.replace(/^@/, '')}/`;
  let url;
  try { url = new URL(value, origin); }
  catch { throw new Error('Enter a valid Instagram username or link.'); }
  if (url.protocol !== 'https:' || !['instagram.com', 'www.instagram.com'].includes(url.hostname) || url.username || url.password || url.port) {
    throw new Error('Only Instagram links are supported.');
  }
  const parts = url.pathname.split('/').filter(Boolean);
  const user = '[a-zA-Z0-9._]{1,30}';
  const code = '[a-zA-Z0-9_-]{1,50}';
  const p = '/' + parts.join('/') + '/';
  const valid = new RegExp(`^/(?:${user}/(?:reels/|tagged/)?|(?:${user}/)?(?:p|reel|tv)/${code}/|stories/(?:${user}/${code}|highlights/[0-9]+)/)$`, 'i').test(p);
  if (!valid || (parts.length === 1 && reserved.has(parts[0].toLowerCase()))) throw new Error('Use a profile, post, reel, or story link.');
  return p;
}
