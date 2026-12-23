import { normalizeTarget, targetPlatform, profileKey, externalTarget } from './target.js?v=1.1.2';

const form = document.querySelector('#search-form');
const input = document.querySelector('#query');
const platformInput = document.querySelector('#platform');
const searchPage = document.querySelector('#search-page');
const results = document.querySelector('#results');
const content = document.querySelector('#result-content');
const newSearch = document.querySelector('#new-search');
const searchError = document.querySelector('#search-error');
const dialog = document.querySelector('#post-dialog');
const postContent = document.querySelector('#post-content');
const followingButton = document.querySelector('#following-feed');
const themeButton = document.querySelector('#theme-toggle');
const notice = document.querySelector('#app-notice');
const experimentalPlatforms = document.querySelector('#experimental-platforms');
const enableX = document.querySelector('#enable-x');
const collections = new Map();
const posts = new Map();
let postQueue = Promise.resolve();
let pageRequest;
let postRequest;
let limit = 12;
let activeProfile;
let refreshGrid;

function updatePlatformLabel() {
  const name = platformInput.value === 'x' ? 'X' : 'Instagram';
  document.querySelector('#search-label').textContent = `Public ${name} viewer`;
  input.placeholder = `@username or ${name} link`;
}
platformInput.addEventListener('change', updatePlatformLabel);

function enableExperimentalX() {
  if (!platformInput.querySelector('option[value="x"]')) {
    platformInput.add(new Option('X (experimental)', 'x'));
  }
  platformInput.value = 'x';
  experimentalPlatforms.open = false;
  updatePlatformLabel();
  input.focus();
}
enableX.addEventListener('click', enableExperimentalX);

function collectionKey(data) { return profileKey(data.username, data.platform || targetPlatform(data.path)); }

function showNotice(message) {
  notice.textContent = message;
  notice.hidden = false;
}

function readPreference(key) {
  try { return localStorage.getItem(key); }
  catch (error) { showNotice(`Local preferences could not be read: ${error.message}`); return null; }
}

function savePreference(key, value) {
  try { localStorage.setItem(key, value); return true; }
  catch (error) { showNotice(`Local preferences could not be saved: ${error.message}`); return false; }
}

function readFollowing() {
  const saved = readPreference('quietly-following');
  if (saved === null) return new Set();
  try {
    const usernames = JSON.parse(saved);
    if (!Array.isArray(usernames) || usernames.some(username => {
      if (typeof username !== 'string') return true;
      if (username.startsWith('x:')) return !/^x:[a-zA-Z0-9_]{1,15}$/.test(username) || normalizeTarget(username) !== `x:/${username.slice(2)}/`;
      return !/^[a-zA-Z0-9._]{1,30}$/.test(username) || normalizeTarget(username) !== `/${username}/`;
    })) throw new Error('Invalid followed profile list.');
    return new Set(usernames.map(username => username.toLowerCase()));
  } catch (error) {
    showNotice(`Saved followed profiles could not be read: ${error.message}`);
    return new Set();
  }
}

let followed = readFollowing();
function updateFollowingButton() { followingButton.textContent = `Following (${followed.size})`; }
updateFollowingButton();

let savedTheme = readPreference('quietly-theme');
if (savedTheme !== null && !['light', 'dark'].includes(savedTheme)) {
  showNotice('The saved theme is invalid. Using your system preference.');
  savedTheme = null;
}
const systemTheme = matchMedia('(prefers-color-scheme: dark)');
function applyTheme(theme) {
  document.documentElement.dataset.theme = theme;
  themeButton.textContent = theme === 'dark' ? 'Light mode' : 'Dark mode';
  themeButton.setAttribute('aria-pressed', String(theme === 'dark'));
}
applyTheme(savedTheme || (systemTheme.matches ? 'dark' : 'light'));
systemTheme.addEventListener('change', () => {
  if (!savedTheme) applyTheme(systemTheme.matches ? 'dark' : 'light');
});
themeButton.addEventListener('click', () => {
  savedTheme = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
  applyTheme(savedTheme);
  savePreference('quietly-theme', savedTheme);
});

function changeFollowing(username, follow) {
  const next = new Set(followed);
  if (follow) next.add(username.toLowerCase()); else next.delete(username.toLowerCase());
  if (!savePreference('quietly-following', JSON.stringify([...next]))) return false;
  followed = next;
  updateFollowingButton();
  return true;
}

function followButton(username, platform = 'instagram') {
  const button = element('button', 'follow-profile');
  const key = profileKey(username, platform);
  const update = () => {
    const following = followed.has(key);
    button.textContent = following ? 'Unfollow' : 'Follow';
    button.setAttribute('aria-label', `${following ? 'Unfollow' : 'Follow'} @${username}${platform === 'x' ? ' on X' : ''}`);
    button.setAttribute('aria-pressed', String(following));
  };
  update();
  button.addEventListener('click', () => {
    if (changeFollowing(key, !followed.has(key))) update();
  });
  return button;
}

function element(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text) node.textContent = text;
  return node;
}

function image(src, alt, className, recover) {
  const img = element('img', className);
  img.alt = alt;
  img.loading = 'lazy';
  img.crossOrigin = 'anonymous';
  img.referrerPolicy = 'no-referrer';
  img.addEventListener('error', async () => {
    const status = element('span', 'media-error', recover ? 'Refreshing public preview...' : 'Preview unavailable');
    img.insertAdjacentElement('afterend', status);
    if (!recover) return;
    try {
      const replacement = await recover();
      if (!img.isConnected) return;
      if (!replacement) throw new Error('The post did not return an image.');
      img.addEventListener('load', () => status.remove(), { once: true });
      img.addEventListener('error', () => { status.textContent = 'The refreshed image is unavailable. Open the post to retry.'; }, { once: true });
      img.src = replacement;
    } catch (error) {
      if (img.isConnected) status.textContent = error.message;
    }
  }, { once: true });
  img.src = src;
  return img;
}

function postCode(path) {
  if (targetPlatform(path) === 'x') return path.match(/\/status\/([0-9]+)/)?.[1] ? `x:${path.match(/\/status\/([0-9]+)/)[1]}` : undefined;
  return path.match(/\/(?:p|reel|tv)\/([^/]+)/)?.[1];
}

function hasPublicationDate(value) {
  return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}T/.test(value) && Number.isFinite(Date.parse(value));
}

const dateTargets = new WeakMap();
const dateQueue = [];
const dateFailures = new Map();
let loadingDates = false;
const dateObserver = new IntersectionObserver(entries => {
  for (const entry of entries) {
    const job = dateTargets.get(entry.target);
    if (!job || job.controller?.signal.aborted || !entry.target.isConnected) { dateObserver.unobserve(entry.target); continue; }
    if (entry.isIntersecting) {
      dateObserver.unobserve(entry.target);
      dateQueue.push(job);
    }
  }
  loadDates();
}, { rootMargin: '200px' });

function setPublicationTime(time, value) {
  time.dateTime = value;
  time.textContent = new Date(value).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });
  time.title = new Date(value).toLocaleString();
}

function publicationTime(item, recover = true) {
  const time = element('time', 'post-date');
  const code = postCode(item.path);
  const collectedDate = item.username && collections.get(collectionKey(item))?.get(code)?.publishedAt;
  const value = [item.publishedAt, posts.get(code)?.publishedAt, collectedDate].find(hasPublicationDate);
  if (hasPublicationDate(value)) setPublicationTime(time, value);
  else if (recover && code && pageRequest && !dateFailures.has(code)) {
    time.textContent = 'Loading date...';
    dateTargets.set(time, { time, path: item.path, code, controller: pageRequest });
    dateObserver.observe(time);
  } else {
    time.textContent = 'Date unavailable';
    time.title = dateFailures.get(code) || 'The source did not provide a publication date.';
  }
  return time;
}

async function loadDates() {
  if (loadingDates || dialog.open) return;
  loadingDates = true;
  try {
    while (dateQueue.length && !dialog.open) {
      const { time, path, code, controller } = dateQueue.shift();
      if (!time.isConnected || controller.signal.aborted) continue;
      try {
        let value = posts.get(code)?.publishedAt;
        if (!hasPublicationDate(value) && dateFailures.has(code)) throw new Error(dateFailures.get(code));
        if (!hasPublicationDate(value)) value = (await fetchPost(path, controller, { refresh: true, metadataOnly: true })).publishedAt;
        if (!hasPublicationDate(value)) throw new Error('The source did not provide a publication date.');
        if (time.isConnected && !controller.signal.aborted) setPublicationTime(time, value);
      } catch (error) {
        if (controller.signal.aborted) continue;
        dateFailures.set(code, error.message);
        if (time.isConnected) { time.textContent = 'Date unavailable'; time.title = error.message; }
      }
    }
  } finally { loadingDates = false; }
}

async function fetchPost(path, controller, { refresh = false, metadataOnly = false } = {}) {
  const code = postCode(path);
  if (!refresh && posts.has(code) && (!posts.get(code).metadataOnly || metadataOnly)) return posts.get(code);
  const request = postQueue.then(async () => {
    controller.signal.throwIfAborted();
    if (!refresh && posts.has(code) && (!posts.get(code).metadataOnly || metadataOnly)) return posts.get(code);
    const data = await fetchData(path, controller, 12, undefined, { metadataOnly });
    if (data.type !== 'post') throw new Error('The source did not return this post.');
    const previous = posts.get(code);
    if (metadataOnly && previous && !previous.metadataOnly) {
      if (hasPublicationDate(data.publishedAt)) previous.publishedAt = data.publishedAt;
    } else posts.set(code, data);
    if (metadataOnly) {
      const items = data.username && collections.get(collectionKey(data));
      const item = items?.get(code);
      if (item && hasPublicationDate(data.publishedAt)) items.set(code, { ...item, publishedAt: data.publishedAt });
    } else remember(data);
    return data;
  });
  postQueue = request.then(() => undefined, () => undefined);
  return request;
}

function externalLink(path, label) {
  const link = element('a', 'external-link', label || `${targetPlatform(path) === 'x' ? 'X' : 'Instagram'} ↗`);
  link.href = externalTarget(path);
  link.target = '_blank';
  link.rel = 'noopener noreferrer';
  return link;
}

async function fetchData(target, controller, requestedLimit = 12, cursor, { metadataOnly = false, includeDates = false } = {}) {
  target = normalizeTarget(target);
  const extension = globalThis.browser || globalThis.chrome;
  if (extension?.runtime?.id) {
    const data = await extension.runtime.sendMessage({ type: 'quietly-view', target, limit: requestedLimit, metadataOnly, includeDates });
    if (!data || data.error) throw new Error(data?.error || 'The extension could not collect this page.');
    return data;
  }
  const api = window.QUIETLY_API_BASE || '';
  if (!api && !['localhost', '127.0.0.1'].includes(location.hostname)) {
    throw new Error('The viewer backend is not configured.');
  }
  const timer = setTimeout(() => controller.abort(new Error('The backend timed out. It may be waking up; please retry.')), 110000);
  try {
    const response = await fetch(`${api}/api/view?target=${encodeURIComponent(target)}&limit=${requestedLimit}${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}${metadataOnly ? '&metadataOnly=true' : ''}`, { signal: controller.signal });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || `Request failed (HTTP ${response.status}).`);
    return data;
  } finally { clearTimeout(timer); }
}

function remember(data) {
  if (!data.username) return;
  const key = collectionKey(data);
  const items = collections.get(key) || new Map();
  const related = data.type === 'post'
    ? data.items.filter(item => targetPlatform(data.path) === 'x' ? item.path.toLowerCase().startsWith(`x:/${data.username.toLowerCase()}/`) : item.path.split('/').filter(Boolean)[0]?.toLowerCase() === key)
    : data.items;
  const incoming = data.type === 'post' && (data.image || data.video || data.platform === 'x')
    ? [{ platform: data.platform, path: data.path, image: data.image, preview: data.preview, description: data.description, quote: data.quote, ...(data.publishedAt ? { publishedAt: data.publishedAt } : {}), kind: data.mediaType === 'carousel' ? 'carousel' : data.mediaType === 'video' || data.path.includes('/reel/') ? 'reel' : 'post', label: data.description || 'Post' }, ...related]
    : related;
  for (const item of incoming) {
    if (item.kind !== 'highlight') {
      const code = postCode(item.path);
      if (code && data.type === 'profile' && data.platform === 'x' && data.source === 'public-x-browser' && item.hasPostDetails === true && item.type === 'post' && Array.isArray(item.media) && (!posts.has(code) || posts.get(code).metadataOnly)) posts.set(code, { ...item, items: [] });
      if (code && item.kind === 'post' && item.isSingleImage === true && ['public-embed', 'public-timeline'].includes(data.source) && data.type === 'profile' && typeof item.description === 'string' && !posts.has(code)) posts.set(code, {
        type: 'post', path: item.path, username: item.username || data.username, title: data.title,
        description: item.description, image: item.image, video: '', publishedAt: item.publishedAt, items: [], source: data.source
      });
      const detail = posts.get(code);
      if (code) items.set(code, {
        ...items.get(code), ...item,
        ...(data.type === 'profile' && data.platform === 'x' && item.username?.toLowerCase() === data.username.toLowerCase()
          ? { avatar: data.image, displayName: data.displayName } : {}),
        ...(hasPublicationDate(detail?.publishedAt) ? { publishedAt: detail.publishedAt } : {}),
        ...(detail?.username && collectionKey(detail) === key && detail.image
          ? { image: detail.image, preview: detail.preview, label: detail.description || item.label }
          : {})
      });
    }
  }
  collections.set(key, items);
}

function renderQuote(quote, playable = false) {
  const box = element('span', 'post-quote');
  if (quote.unavailable) {
    box.append(element('span', 'message error', 'Quoted post unavailable or protected.'));
    return box;
  }
  const header = element('span', 'quote-header');
  header.append(element('strong', '', `@${quote.username}`), publicationTime(quote, false));
  box.append(header, element('span', 'post-excerpt', quote.description));
  const media = element('span', 'quote-media');
  for (const item of quote.media || []) {
    if (playable && item.video) {
      const video = element('video', 'post-media');
      video.controls = true;
      video.playsInline = true;
      video.preload = 'metadata';
      video.crossOrigin = 'anonymous';
      video.src = item.video;
      if (item.image) video.poster = item.image;
      video.addEventListener('error', () => video.insertAdjacentElement('afterend', element('p', 'message error', 'Quoted video playback is unavailable.')), { once: true });
      media.append(video);
    } else if (item.image) media.append(image(item.image, `Quoted post by ${quote.username}`, 'post-media'));
  }
  if (media.childElementCount) box.append(media);
  if (!playable && (quote.mediaType === 'video' || quote.media?.some(item => item.video))) box.append(element('span', 'availability', 'Quoted video - open post to play'));
  if (quote.warning) box.append(element('span', 'message error', quote.warning));
  if (quote.quote) box.append(renderQuote(quote.quote, playable));
  return box;
}

function renderItems(items, emptyMessage, showDates = false) {
  if (!items.length) return element('div', 'message', emptyMessage);
  const grid = element('div', items.every(item => targetPlatform(item.path) === 'x') ? 'post-grid x-feed' : 'post-grid');
  for (const item of items) {
    const isX = targetPlatform(item.path) === 'x';
    const button = element('button', isX ? 'post-card x-post' : 'post-card');
    button.type = 'button';
    const owner = item.username || item.feedUsername || activeProfile?.username || item.path.match(/^(?:x:)?\/([^/]+)\/(?:status|p|reel)\//)?.[1];
    button.setAttribute('aria-label', showDates ? `@${owner}: ${item.label || 'Open post'}` : item.label || 'Open post');
    if (isX) {
      const header = element('span', 'feed-label post-header');
      const profile = activeProfile?.username?.toLowerCase() === owner?.toLowerCase() ? activeProfile : item;
      const avatar = item.avatar || (profile === activeProfile ? profile.image : undefined);
      if (avatar) header.append(image(avatar, `${owner} profile picture`, 'post-avatar'));
      const identity = element('span', 'post-identity');
      if (profile.displayName) identity.append(element('strong', 'post-author', profile.displayName));
      identity.append(element('span', 'post-handle', `@${owner || 'unknown'} · X`));
      header.append(identity, publicationTime(item));
      button.append(header, element('span', 'post-excerpt', item.description || item.label || 'X post'));
    }
    const detail = posts.get(postCode(item.path));
    const src = detail?.preview || item.preview || detail?.image || item.image;
    if (src) {
      const controller = pageRequest;
      button.append(image(src, item.label || 'Post preview', 'post-media', item.kind === 'highlight' ? undefined : async () => {
        const data = await fetchPost(item.path, controller, { refresh: true });
        if (!controller.signal.aborted && controller === pageRequest && data.username?.toLowerCase() === activeProfile?.username?.toLowerCase()) refreshGrid?.();
        return data.preview || data.image;
      }));
    }
    else if (targetPlatform(item.path) !== 'x') button.append(element('span', '', 'No thumbnail available'));
    if (isX && (detail?.quote || item.quote)) button.append(renderQuote(detail?.quote || item.quote));
    if (item.kind !== 'post') button.append(element('span', 'card-type', item.kind === 'reel' ? isX ? 'Video' : '▶' : item.kind === 'carousel' ? 'Photos' : 'Highlight'));
    if (!isX && item.kind !== 'highlight') {
      const label = element('span', showDates ? 'feed-label' : 'post-date-label', showDates ? `@${owner}` : undefined);
      label.append(publicationTime(item));
      button.append(label);
    }
    button.addEventListener('click', () => openPost(item.path));
    grid.append(button);
  }
  return grid;
}

function renderImport(username) {
  const details = element('details', 'import');
  details.append(element('summary', '', 'Add links copied from the public profile'));
  details.append(element('p', '', 'Paste post or reel URLs, one per line. They load individually; this does not unlock the full feed. Links are collected only in this page session.'));
  const importForm = element('form');
  const textarea = element('textarea');
  textarea.setAttribute('aria-label', 'Post and reel links');
  textarea.placeholder = 'https://www.instagram.com/p/.../';
  textarea.required = true;
  const button = element('button', '', 'Add posts');
  button.type = 'submit';
  const feedback = element('p', 'import-feedback');
  importForm.append(textarea, button, feedback);
  importForm.addEventListener('submit', async event => {
    event.preventDefault();
    const links = textarea.value.trim().split(/\s+/);
    if (links.length > 24) { feedback.textContent = 'Add at most 24 links at a time.'; return; }
    button.disabled = true;
    const controller = pageRequest;
    const failures = [];
    let added = 0;
    try {
      for (const link of links) {
        try {
          const data = await fetchData(link, controller);
          if (data.type !== 'post') throw new Error('Use a post or reel link.');
          if (!data.image && !data.video) throw new Error('No media preview was returned.');
          if (!data.username || data.username.toLowerCase() !== username.toLowerCase()) throw new Error('The post owner does not match this profile.');
          remember(data);
          added++;
        } catch (error) {
          if (controller.signal.aborted) return;
          failures.push(`${link}: ${error.message}`);
        }
      }
      if (controller.signal.aborted) return;
      if (added) renderCollected(username);
      if (failures.length) {
        const message = element('div', 'message error', `Some links could not be added:\n${failures.join('\n')}`);
        if (added) content.append(message);
        else feedback.replaceChildren(message);
      } else if (!added) feedback.textContent = 'No posts were added.';
    } finally { button.disabled = false; }
  });
  details.append(importForm);
  return details;
}

function renderCollected(username, warning, platform = 'instagram') {
  activeProfile = { type: 'collected', username, warning, platform };
  content.replaceChildren();
  content.append(element('h1', '', `@${username}`));
  content.append(followButton(username, platform));
  content.append(element('p', 'availability', 'Reconstructed from individual public post previews. Profile metadata and the complete feed have not been loaded.'));
  if (warning) content.append(element('div', 'message error', warning));
  const count = element('p', 'count');
  const list = element('div');
  refreshGrid = () => {
    const items = [...(collections.get(profileKey(username, platform))?.values() || [])];
    count.textContent = `${items.length} collected posts`;
    list.replaceChildren(renderItems(items, 'Paste a public post link below to start reconstructing this profile.'));
  };
  content.append(count, list);
  refreshGrid();
  if (platform !== 'x') content.append(renderImport(username));
}

function renderProfile(data) {
  const platform = data.platform || targetPlatform(data.path);
  activeProfile = data;
  remember(data);
  const profile = element('div', 'profile');
  if (data.preview || data.image) profile.append(image(data.preview || data.image, `${data.username} profile picture`, 'avatar'));
  const info = element('div', 'profile-info');
  info.append(element('h1', '', `@${data.username}`));
  if (platform === 'x') info.append(element('span', 'platform-label', 'X'));
  const stats = data.description.match(/^([\d.,KMB]+)\s+Followers,\s*([\d.,KMB]+)\s+Following,\s*([\d.,KMB]+)\s+Posts/i);
  if (stats || data.counts || data.countLabels) {
    const row = element('div', 'stats');
    const values = stats ? [[stats[3], 'posts'], [stats[1], 'followers'], [stats[2], 'following']] : Object.entries(data.countLabels || {}).map(([label, value]) => [value, label]);
    for (const [label, value] of Object.entries(data.counts || {})) {
      const existing = values.find(stat => stat[1] === label);
      const formatted = new Intl.NumberFormat().format(value);
      if (existing) existing[0] = formatted; else values.push([formatted, label]);
    }
    for (const [value, label] of values) {
      const stat = element('span');
      stat.append(element('strong', '', value), document.createTextNode(` ${label}`));
      row.append(stat);
    }
    info.append(row);
  }
  const bio = data.bio ?? data.description.match(/on Instagram:\s*"([\s\S]*)"\s*$/)?.[1];
  if (data.displayName) info.append(element('strong', 'display-name', data.displayName));
  info.append(element('p', 'profile-bio', bio ?? data.description));
  const links = element('div', 'profile-links');
  for (const item of data.links || []) {
    const link = element('a', 'external-link', item.title);
    link.href = item.url;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    links.append(link);
  }
  info.append(links);
  const actions = element('div', 'profile-actions');
  actions.append(followButton(data.username, platform), externalLink(data.path));
  info.append(actions);
  profile.append(info);
  content.append(profile);
  if (data.warning) content.append(element('div', 'message error', data.warning));
  const list = element('div');
  const availability = element('p', 'availability');
  let selectedKind = 'all';
  refreshGrid = () => {
    if (selectedKind === 'tagged') return;
    const available = [...(collections.get(collectionKey(data))?.values() || []), ...data.items.filter(item => item.kind === 'highlight')];
    const items = available.filter(item => selectedKind === 'all' ? item.kind !== 'highlight' : selectedKind === 'media' ? !!(item.image || item.video || item.quote?.media?.length) : item.kind === selectedKind || (selectedKind === 'reel' && (item.quote?.mediaType === 'video' || item.quote?.media?.some(media => media.video))));
    list.replaceChildren(renderItems(items, 'The source did not return public posts for this tab.'));
    availability.textContent = `${available.filter(item => item.kind !== 'highlight').length} public previews. ${data.pagination === 'limited' || data.pagination === 'sign-in-required' ? 'The source stopped returning additional posts.' : 'This is not necessarily the complete feed.'}`;
  };
  const tabs = element('div', 'tabs');
  for (const [label, kind] of platform === 'x' ? [['Posts', 'all'], ['Media', 'media'], ['Videos', 'reel']] : [['Posts', 'all'], ['Reels', 'reel'], ['Tagged', 'tagged'], ['Highlights', 'highlight']]) {
    const button = element('button', kind === 'all' ? 'tab active' : 'tab', label);
    button.type = 'button';
    button.addEventListener('click', async () => {
      tabs.querySelectorAll('button').forEach(tab => tab.classList.remove('active'));
      button.classList.add('active');
      selectedKind = kind;
      if (kind === 'tagged') {
        list.replaceChildren(element('div', 'message', 'Loading tagged posts...'));
        const controller = pageRequest;
        try {
          const tagged = await fetchData(`/${data.username}/tagged/`, controller);
          if (controller.signal.aborted || selectedKind !== 'tagged') return;
          list.replaceChildren(renderItems(tagged.items, 'No public tagged posts were returned.'));
          if (tagged.warning) list.prepend(element('div', 'message error', tagged.warning));
        } catch (error) {
          if (controller.signal.aborted || selectedKind !== 'tagged') return;
          list.replaceChildren(element('div', 'message error', error.message), externalLink(`/${data.username}/tagged/`, 'Original tagged page'));
        }
        return;
      }
      refreshGrid();
    });
    tabs.append(button);
  }
  content.append(tabs, list);
  refreshGrid();
  content.append(availability);
  if (data.nextCursor || (data.pagination === 'more-may-be-available' && limit < 60)) {
    const more = element('button', 'load-more', 'Load more posts');
    more.addEventListener('click', () => {
      if (!data.nextCursor) limit += 12;
      loadTarget(data.path, data.nextCursor, true);
    });
    content.append(more);
  }
  if (platform !== 'x') content.append(renderImport(data.username));
}

async function loadFollowing() {
  pageRequest?.abort();
  postRequest?.abort();
  activeProfile = null;
  refreshGrid = undefined;
  closePost();
  const controller = new AbortController();
  pageRequest = controller;
  searchPage.hidden = true;
  results.hidden = false;
  newSearch.hidden = false;
  content.replaceChildren();
  const heading = element('div', 'feed-heading');
  const refresh = element('button', '', 'Refresh feed');
  refresh.disabled = followed.size > 0;
  refresh.addEventListener('click', loadFollowing);
  heading.append(element('h1', '', 'Following'), refresh);
  content.append(heading, element('p', 'availability', 'Your list is saved only in this browser. Fetching the available public batch per profile, newest dated posts first.'));
  const profiles = element('div', 'followed-profiles');
  for (const key of followed) {
    const platform = targetPlatform(key);
    const username = platform === 'x' ? key.slice(2) : key;
    const group = element('span', 'followed-profile');
    const open = element('button', '', `@${username}${platform === 'x' ? ' · X' : ''}`);
    open.addEventListener('click', () => navigate(key, platform));
    const remove = element('button', '', 'Unfollow');
    remove.setAttribute('aria-label', `Unfollow @${username}${platform === 'x' ? ' on X' : ''}`);
    remove.addEventListener('click', () => { if (changeFollowing(key, false)) loadFollowing(); });
    group.append(open, remove);
    profiles.append(group);
  }
  content.append(profiles);
  if (!followed.size) {
    content.append(element('div', 'message', 'Follow profiles from their profile page to build your following feed.'));
    return;
  }
  const status = element('p', 'availability');
  const warnings = element('div');
  const list = element('div');
  content.append(status, warnings, list);
  const feed = { type: 'following', items: [] };
  activeProfile = feed;
  refreshGrid = () => list.replaceChildren(renderItems(feed.items, 'No dated public posts were returned.', true));
  const items = new Map();
  let loaded = 0;
  for (const key of [...followed]) {
    const platform = targetPlatform(key);
    const username = platform === 'x' ? key.slice(2) : key;
    status.textContent = `Loading @${username} (${++loaded}/${followed.size})...`;
    try {
      const data = await fetchData(normalizeTarget(key), controller, 12, undefined, { includeDates: true });
      if (controller.signal.aborted) return;
      if (data.type !== 'profile' || data.username?.toLowerCase() !== username || (data.platform || targetPlatform(data.path)) !== platform) throw new Error('The source did not return the requested profile.');
      remember(data);
      if (data.warning) warnings.append(element('div', 'message error', `@${username}: ${data.warning}`));
      let undated = 0;
      let dateError;
      for (const item of data.items) {
        if (item.kind === 'highlight') continue;
        const code = postCode(item.path);
        if (!code) throw new Error('The source returned an invalid post link.');
        let publishedAt = hasPublicationDate(item.publishedAt) ? item.publishedAt : posts.get(code)?.publishedAt;
        if (!hasPublicationDate(publishedAt)) {
          status.textContent = `Checking post dates for @${username} (${data.items.indexOf(item) + 1}/${data.items.length})...`;
          try {
            const post = await fetchPost(item.path, controller, { refresh: true, metadataOnly: true });
            publishedAt = post.publishedAt;
          } catch (error) {
            if (controller.signal.aborted) throw error;
            dateError = error.message;
          }
        }
        if (!hasPublicationDate(publishedAt)) { undated++; continue; }
        if (!items.has(code)) items.set(code, {
          ...item, publishedAt, feedUsername: username,
          ...(platform === 'x' && item.username?.toLowerCase() === username ? { avatar: data.image, displayName: data.displayName } : {})
        });
      }
      if (undated) warnings.append(element('div', 'message error', `@${username}: ${undated} posts had no publication date and were omitted rather than guessed.${dateError ? ` Post lookup: ${dateError}` : ''}`));
    } catch (error) {
      if (pageRequest !== controller || (controller.signal.aborted && error.name === 'AbortError')) return;
      warnings.append(element('div', 'message error', `@${username}: ${error.message}`));
      if (controller.signal.aborted) {
        warnings.append(element('div', 'message error', 'The feed refresh timed out before all profiles could be loaded. Refresh to retry.'));
        break;
      }
    }
  }
  feed.items = [...items.values()].sort((a, b) => Date.parse(b.publishedAt) - Date.parse(a.publishedAt) || a.path.localeCompare(b.path));
  status.textContent = `${feed.items.length} dated public posts from ${followed.size} followed profiles. Refresh to check for new posts.`;
  refresh.disabled = false;
  refreshGrid();
}

function clearMedia(container) {
  for (const video of container.querySelectorAll('video')) {
    video.pause();
    video.removeAttribute('src');
    video.load();
  }
  container.replaceChildren();
}

function clearPost() { clearMedia(postContent); }

function closePost() {
  postRequest?.abort();
  clearPost();
  dialog.close();
}

function renderDetail(data) {
  clearPost();
  const detail = element('div', 'detail');
  const gallery = element('div', 'detail-gallery');
  const frame = element('div', 'carousel-frame');
  const media = Array.isArray(data.media) && data.media.length ? data.media : [{ image: data.preview || data.image, video: data.video }].filter(item => item.image || item.video);
  let index = 0;
  const show = () => {
    clearMedia(frame);
    const item = media[index];
    if (item?.video) {
      const video = element('video', 'detail-media');
      video.controls = true;
      video.playsInline = true;
      video.preload = 'metadata';
      video.crossOrigin = 'anonymous';
      video.src = item.video;
      if (item.image) video.poster = item.image;
      video.addEventListener('error', () => video.insertAdjacentElement('afterend', element('p', 'message error', 'Video playback is unavailable.')), { once: true });
      frame.append(video);
    } else if (item?.preview || item?.image) frame.append(image(item.preview || item.image, `${data.platform === 'x' ? 'X' : 'Instagram'} post, item ${index + 1} of ${media.length}`, 'detail-media'));
  };
  show();
  gallery.append(frame);
  if (media.length > 1) {
    const controls = element('div', 'carousel-controls');
    const previous = element('button', '', 'Previous');
    const next = element('button', '', 'Next');
    previous.setAttribute('aria-label', 'Previous carousel item');
    next.setAttribute('aria-label', 'Next carousel item');
    const count = element('span', 'carousel-count');
    count.setAttribute('aria-live', 'polite');
    const update = () => {
      count.textContent = `${index + 1} / ${media.length}`;
      previous.disabled = index === 0;
      next.disabled = index === media.length - 1;
    };
    previous.addEventListener('click', () => { if (index > 0) { index--; show(); update(); } });
    next.addEventListener('click', () => { if (index < media.length - 1) { index++; show(); update(); } });
    update();
    controls.append(previous, count, next);
    gallery.append(controls);
  }
  if (media.length) detail.append(gallery);
  else detail.classList.add('text-only');
  const copy = element('div', 'detail-copy');
  if (data.username) copy.append(element('h1', '', `@${data.username}`));
  copy.append(publicationTime(data, false));
  copy.append(element('p', 'detail-description', data.description || data.title));
  if (data.quote) copy.append(renderQuote(data.quote, true));
  if (data.warning) copy.append(element('p', 'message error', data.warning));
  if (data.mediaType === 'carousel' && !data.media?.length) copy.append(element('p', 'availability', 'The source did not return the carousel items. Showing its cover only.'));
  else if (media.length <= 1 && !data.video) copy.append(element('p', 'availability', data.mediaType === 'video'
    ? 'The source did not return a playable video. Showing its thumbnail only.'
    : data.platform === 'x' ? 'Public X post.' : 'Public preview only. Additional carousel items may not be provided.'));
  copy.append(externalLink(data.path, 'Original post ↗'));
  detail.append(copy);
  postContent.replaceChildren(detail);
}

async function openPost(path) {
  postRequest?.abort();
  clearPost();
  const controller = new AbortController();
  postRequest = controller;
  postContent.replaceChildren(element('div', 'post-status', 'Loading post…'));
  if (!dialog.open) dialog.showModal();
  try {
    const data = await fetchPost(path, controller);
    if (controller.signal.aborted) return;
    remember(data);
    renderDetail(data);
  } catch (error) {
    if (controller.signal.aborted && error.name === 'AbortError') return;
    postContent.replaceChildren(element('div', 'post-status error', error.message));
  }
}

async function loadTarget(target, cursor, append = false) {
  const previousProfile = activeProfile;
  const position = append ? { x: window.scrollX, y: window.scrollY } : null;
  const more = append ? content.querySelector('.load-more') : null;
  if (more) { more.disabled = true; more.textContent = 'Loading more posts...'; }
  pageRequest?.abort();
  postRequest?.abort();
  if (!append) { activeProfile = null; refreshGrid = undefined; }
  closePost();
  const controller = new AbortController();
  pageRequest = controller;
  searchPage.hidden = true;
  results.hidden = false;
  newSearch.hidden = false;
  if (!append) content.replaceChildren(element('div', 'message', 'Loading public profile…'));
  let path;
  try {
    path = normalizeTarget(target);
    if (targetPlatform(path) === 'x') {
      if (!platformInput.querySelector('option[value="x"]')) platformInput.add(new Option('X (experimental)', 'x'));
    }
    platformInput.value = targetPlatform(path);
    updatePlatformLabel();
    const data = await fetchData(path, controller, limit, cursor);
    if (controller.signal.aborted) return;
    content.replaceChildren();
    if (data.type === 'profile') renderProfile(data);
    else {
      if (data.type === 'post') posts.set(postCode(data.path), data);
      remember(data);
      if (data.username) renderCollected(data.username, undefined, data.platform || targetPlatform(data.path));
      else content.append(element('h1', '', 'Public post'));
      renderDetail(data);
      dialog.showModal();
    }
  } catch (error) {
    if (controller.signal.aborted && error.name === 'AbortError') return;
    if (append && previousProfile?.type === 'profile' && previousProfile.path === path) {
      content.replaceChildren();
      renderProfile({ ...previousProfile, nextCursor: cursor || previousProfile.nextCursor, warning: error.message });
      return;
    }
    const platform = targetPlatform(path);
    const username = path?.match(/^(?:x:)?\/([a-zA-Z0-9._]{1,30})\/$/)?.[1];
    if (username && collections.get(profileKey(username, platform))?.size) renderCollected(username, error.message, platform);
    else {
      content.replaceChildren(element('div', 'message error', error.message));
      if (username) {
        content.append(externalLink(path, 'Open original public profile ↗'));
        if (platform !== 'x') content.append(renderImport(username));
      }
    }
  } finally {
    if (position) requestAnimationFrame(() => {
      if (pageRequest === controller && activeProfile?.path === path) window.scrollTo(position.x, position.y);
    });
  }
}

function navigate(target, platform = platformInput.value) {
  let path;
  try { path = normalizeTarget(target, platform); }
  catch (error) {
    searchError.hidden = false;
    searchError.textContent = error.message;
    return;
  }
  searchError.hidden = true;
  limit = 12;
  history.pushState({}, '', `${location.pathname}?target=${encodeURIComponent(path)}`);
  loadTarget(path);
}

function home() {
  pageRequest?.abort();
  postRequest?.abort();
  activeProfile = null;
  refreshGrid = undefined;
  closePost();
  searchPage.hidden = false;
  results.hidden = true;
  newSearch.hidden = true;
  searchError.hidden = true;
  content.replaceChildren();
  input.focus();
}

form.addEventListener('submit', event => { event.preventDefault(); if (input.value.trim()) navigate(input.value.trim()); });
newSearch.addEventListener('click', () => { history.pushState({}, '', location.pathname); home(); });
followingButton.addEventListener('click', () => {
  history.pushState({}, '', `${location.pathname}?feed=following`);
  loadFollowing();
});
document.querySelector('#close-post').addEventListener('click', closePost);
let backdropDown = false;
function outsideDialog(event) {
  const rect = dialog.getBoundingClientRect();
  return event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom;
}
dialog.addEventListener('pointerdown', event => { backdropDown = event.target === dialog && outsideDialog(event); });
dialog.addEventListener('click', event => {
  if (backdropDown && event.target === dialog && outsideDialog(event)) closePost();
  backdropDown = false;
});
dialog.addEventListener('cancel', event => { event.preventDefault(); closePost(); });
dialog.addEventListener('close', () => {
  if (dialog.open) return;
  postRequest?.abort();
  clearPost();
  refreshGrid?.();
  loadDates();
});
window.addEventListener('popstate', () => {
  limit = 12;
  const target = new URLSearchParams(location.search).get('target');
  if (new URLSearchParams(location.search).get('feed') === 'following') loadFollowing();
  else if (target) loadTarget(target); else home();
});
const initial = new URLSearchParams(location.search).get('target');
if (new URLSearchParams(location.search).get('feed') === 'following') loadFollowing();
else if (initial) { input.value = initial; loadTarget(initial); }
