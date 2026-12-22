const origin = 'https://www.instagram.com';
const reserved = new Set(['accounts', 'about', 'api', 'explore', 'reels', 'stories', 'p', 'reel', 'tv', 'share', 'direct', 'developer', 'legal', 'web']);

export function targetPlatform(target) { return String(target).startsWith('x:') ? 'x' : 'instagram'; }

export function profileKey(username, platform = 'instagram') {
  return `${platform === 'x' ? 'x:' : ''}${username.toLowerCase()}`;
}

export function externalTarget(target) {
  const path = normalizeTarget(target);
  return targetPlatform(path) === 'x' ? `https://x.com${path.slice(2)}` : `${origin}${path}`;
}

function normalizeXTarget(input) {
  let value = String(input || '').trim();
  if (!value || value.length > 500) throw new Error('Enter an X username or post link.');
  if (/^(?:(?:www|mobile)\.)?(?:x|twitter)\.com(?:\/|$)/i.test(value)) value = `https://${value}`;
  if (/(?:^|\/)(?:\.|%2e){1,2}(?:\/|$|[?#])/i.test(value)) throw new Error('Enter a valid X username or post link.');
  if (/^@?[a-zA-Z0-9_]{1,15}$/.test(value)) value = `/${value.replace(/^@/, '')}/`;
  let url;
  try { url = new URL(value, 'https://x.com'); } catch { throw new Error('Enter a valid X username or post link.'); }
  if (url.protocol !== 'https:' || !['x.com', 'www.x.com', 'mobile.x.com', 'twitter.com', 'www.twitter.com', 'mobile.twitter.com'].includes(url.hostname) || url.username || url.password || url.port) {
    throw new Error('Only X or Twitter links are supported for X.');
  }
  const path = url.pathname.replace(/\/+$/, '') || '/';
  const user = path.match(/^\/([a-zA-Z0-9_]{1,15})$/)?.[1];
  if (user && !['home', 'i', 'explore', 'settings', 'messages', 'search', 'intent', 'login', 'signup', 'share', 'hashtag'].includes(user.toLowerCase())) return `x:/${user}/`;
  const post = path.match(/^\/([a-zA-Z0-9_]{1,15})\/(?:web\/)?status\/([1-9][0-9]{9,19})(?:\/(?:photo|video)\/[1-9][0-9]*)?$/);
  if (post && BigInt(post[2]) <= 9223372036854775807n) return `x:/${post[1]}/status/${post[2]}/`;
  throw new Error('Use an X profile or direct post link.');
}

export function normalizeTarget(input, platform = 'instagram') {
  let value = String(input || '').trim();
  if (!['instagram', 'x'].includes(platform)) throw new Error('Choose Instagram or X.');
  if (value.startsWith('x:')) return normalizeXTarget(value.slice(2));
  if ((platform === 'x' && !/^(?:https?:\/\/)?(?:www\.)?instagram\.com(?:\/|$)/i.test(value)) || /^(?:https:\/\/)?(?:(?:www|mobile)\.)?(?:x|twitter)\.com(?:\/|$)/i.test(value)) return normalizeXTarget(value);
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
