import { normalizeTarget } from './target.js';

const form = document.querySelector('#search-form');
const input = document.querySelector('#query');
const searchPage = document.querySelector('#search-page');
const results = document.querySelector('#results');
const content = document.querySelector('#result-content');
const newSearch = document.querySelector('#new-search');
const searchError = document.querySelector('#search-error');
const dialog = document.querySelector('#post-dialog');
const postContent = document.querySelector('#post-content');
const collections = new Map();
const posts = new Map();
let postQueue = Promise.resolve();
let pageRequest;
let postRequest;
let limit = 12;
let activeProfile;
let refreshGrid;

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
  return path.match(/\/(?:p|reel|tv)\/([^/]+)/)?.[1];
}

async function fetchPost(path, controller, refresh = false) {
  const code = postCode(path);
  if (!refresh && posts.has(code)) return posts.get(code);
  const request = postQueue.then(async () => {
    controller.signal.throwIfAborted();
    if (!refresh && posts.has(code)) return posts.get(code);
    const data = await fetchData(path, controller);
    if (data.type !== 'post') throw new Error('Instagram did not return this post.');
    posts.set(code, data);
    remember(data);
    return data;
  });
  postQueue = request.then(() => undefined, () => undefined);
  return request;
}

function externalLink(path, label = 'Instagram ↗') {
  const link = element('a', 'external-link', label);
  link.href = `https://www.instagram.com${path}`;
  link.target = '_blank';
  link.rel = 'noopener noreferrer';
  return link;
}

async function fetchData(target, controller, requestedLimit = 12, cursor) {
  target = normalizeTarget(target);
  const extension = globalThis.browser || globalThis.chrome;
  if (extension?.runtime?.id) {
    const data = await extension.runtime.sendMessage({ type: 'quietly-view', target, limit: requestedLimit });
    if (!data || data.error) throw new Error(data?.error || 'The extension could not collect this page.');
    return data;
  }
  const api = window.QUIETLY_API_BASE || '';
  if (!api && !['localhost', '127.0.0.1'].includes(location.hostname)) {
    throw new Error('The viewer backend is not configured.');
  }
  const timer = setTimeout(() => controller.abort(new Error('The backend timed out. It may be waking up; please retry.')), 110000);
  try {
    const response = await fetch(`${api}/api/view?target=${encodeURIComponent(target)}&limit=${requestedLimit}${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`, { signal: controller.signal });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || `Request failed (HTTP ${response.status}).`);
    return data;
  } finally { clearTimeout(timer); }
}

function remember(data) {
  if (!data.username) return;
  const key = data.username.toLowerCase();
  const items = collections.get(key) || new Map();
  const related = data.type === 'post'
    ? data.items.filter(item => item.path.split('/').filter(Boolean)[0]?.toLowerCase() === key)
    : data.items;
  const incoming = data.type === 'post' && (data.image || data.video)
    ? [{ path: data.path, image: data.image, preview: data.preview, kind: data.mediaType === 'video' || data.path.includes('/reel/') ? 'reel' : 'post', label: data.description || 'Post' }, ...related]
    : related;
  for (const item of incoming) {
    if (item.kind !== 'highlight') {
      const code = postCode(item.path);
      if (code && item.kind === 'post' && ['public-embed', 'public-timeline'].includes(data.source) && data.type === 'profile' && typeof item.description === 'string' && !posts.has(code)) posts.set(code, {
        type: 'post', path: item.path, username: item.username || data.username, title: data.title,
        description: item.description, image: item.image, video: '', items: [], source: data.source
      });
      const detail = posts.get(code);
      if (code) items.set(code, {
        ...items.get(code), ...item,
        ...(detail?.username?.toLowerCase() === key && detail.image
          ? { image: detail.image, preview: detail.preview, label: detail.description || item.label }
          : {})
      });
    }
  }
  collections.set(key, items);
}

function renderItems(items, emptyMessage) {
  if (!items.length) return element('div', 'message', emptyMessage);
  const grid = element('div', 'post-grid');
  for (const item of items) {
    const button = element('button', 'post-card');
    button.type = 'button';
    button.setAttribute('aria-label', item.label || 'Open post');
    if (item.preview || item.image) {
      const controller = pageRequest;
      button.append(image(item.preview || item.image, item.label || 'Post preview', '', item.kind === 'highlight' ? undefined : async () => {
        const data = await fetchPost(item.path, controller, true);
        if (!controller.signal.aborted && controller === pageRequest && data.username?.toLowerCase() === activeProfile?.username?.toLowerCase()) refreshGrid?.();
        return data.preview || data.image;
      }));
    }
    else button.append(element('span', '', 'No thumbnail available'));
    if (item.kind !== 'post') button.append(element('span', 'card-type', item.kind === 'reel' ? '▶' : 'Highlight'));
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

function renderCollected(username, warning) {
  activeProfile = { type: 'collected', username, warning };
  content.replaceChildren();
  content.append(element('h1', '', `@${username}`));
  content.append(element('p', 'availability', 'Reconstructed from individual public post previews. Profile metadata and the complete feed have not been loaded.'));
  if (warning) content.append(element('div', 'message error', warning));
  const count = element('p', 'count');
  const list = element('div');
  refreshGrid = () => {
    const items = [...(collections.get(username.toLowerCase())?.values() || [])];
    count.textContent = `${items.length} collected posts`;
    list.replaceChildren(renderItems(items, 'Paste a public post link below to start reconstructing this profile.'));
  };
  content.append(count, list);
  refreshGrid();
  content.append(renderImport(username));
}

function renderProfile(data) {
  activeProfile = data;
  remember(data);
  const profile = element('div', 'profile');
  if (data.preview || data.image) profile.append(image(data.preview || data.image, `${data.username} profile picture`, 'avatar'));
  const info = element('div', 'profile-info');
  info.append(element('h1', '', `@${data.username}`));
  const stats = data.description.match(/^([\d.,KMB]+)\s+Followers,\s*([\d.,KMB]+)\s+Following,\s*([\d.,KMB]+)\s+Posts/i);
  if (stats || data.counts) {
    const row = element('div', 'stats');
    const values = stats ? [[stats[3], 'posts'], [stats[1], 'followers'], [stats[2], 'following']] : [];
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
  info.append(externalLink(data.path));
  profile.append(info);
  content.append(profile);
  if (data.warning) content.append(element('div', 'message error', data.warning));
  const list = element('div');
  const availability = element('p', 'availability');
  let selectedKind = 'all';
  refreshGrid = () => {
    if (selectedKind === 'tagged') return;
    const available = [...(collections.get(data.username.toLowerCase())?.values() || []), ...data.items.filter(item => item.kind === 'highlight')];
    const items = available.filter(item => selectedKind === 'all' ? item.kind !== 'highlight' : item.kind === selectedKind);
    list.replaceChildren(renderItems(items, 'Instagram did not return public previews for this tab.'));
    availability.textContent = `${available.filter(item => item.kind !== 'highlight').length} public previews. ${data.pagination === 'limited' || data.pagination === 'sign-in-required' ? 'Instagram stopped returning additional posts.' : 'This is not necessarily the complete feed.'}`;
  };
  const tabs = element('div', 'tabs');
  for (const [label, kind] of [['Posts', 'all'], ['Reels', 'reel'], ['Tagged', 'tagged'], ['Highlights', 'highlight']]) {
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
      loadTarget(data.path, data.nextCursor);
    });
    content.append(more);
  }
  content.append(renderImport(data.username));
}

function renderDetail(data) {
  const detail = element('div', 'detail');
  if (data.video) {
    const video = element('video', 'detail-media');
    video.controls = true;
    video.playsInline = true;
    video.preload = 'metadata';
    video.crossOrigin = 'anonymous';
    video.src = data.video;
    if (data.image) video.poster = data.image;
    video.addEventListener('error', () => video.insertAdjacentElement('afterend', element('p', 'message error', 'Video playback is unavailable.')), { once: true });
    detail.append(video);
  } else if (data.preview || data.image) detail.append(image(data.preview || data.image, 'Instagram post', 'detail-media'));
  const copy = element('div', 'detail-copy');
  if (data.username) copy.append(element('h1', '', `@${data.username}`));
  copy.append(element('p', 'detail-description', data.description || data.title));
  if (!data.video) copy.append(element('p', 'availability', data.mediaType === 'video'
    ? 'Instagram did not return a playable video. Showing its thumbnail only.'
    : 'Public preview only. Additional carousel items may not be provided.'));
  copy.append(externalLink(data.path, 'Original post ↗'));
  detail.append(copy);
  postContent.replaceChildren(detail);
}

async function openPost(path) {
  postRequest?.abort();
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

async function loadTarget(target, cursor) {
  const previousProfile = activeProfile;
  pageRequest?.abort();
  postRequest?.abort();
  activeProfile = null;
  refreshGrid = undefined;
  dialog.close();
  const controller = new AbortController();
  pageRequest = controller;
  searchPage.hidden = true;
  results.hidden = false;
  newSearch.hidden = false;
  content.replaceChildren(element('div', 'message', 'Loading public profile…'));
  let path;
  try {
    path = normalizeTarget(target);
    const data = await fetchData(path, controller, limit, cursor);
    if (controller.signal.aborted) return;
    content.replaceChildren();
    if (data.type === 'profile') renderProfile(data);
    else {
      if (data.type === 'post') posts.set(postCode(data.path), data);
      remember(data);
      if (data.username) renderCollected(data.username);
      else content.append(element('h1', '', 'Public post'));
      renderDetail(data);
      dialog.showModal();
    }
  } catch (error) {
    if (controller.signal.aborted && error.name === 'AbortError') return;
    if (cursor && previousProfile?.type === 'profile' && previousProfile.path === path) {
      content.replaceChildren();
      renderProfile({ ...previousProfile, nextCursor: cursor, warning: error.message });
      return;
    }
    const username = path?.match(/^\/([a-zA-Z0-9._]{1,30})\/$/)?.[1];
    if (username && collections.get(username.toLowerCase())?.size) renderCollected(username, error.message);
    else {
      content.replaceChildren(element('div', 'message error', error.message));
      if (username) {
        content.append(externalLink(path, 'Open public profile on Instagram ↗'));
        content.append(renderImport(username));
      }
    }
  }
}

function navigate(target) {
  let path;
  try { path = normalizeTarget(target); }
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
  dialog.close();
  searchPage.hidden = false;
  results.hidden = true;
  newSearch.hidden = true;
  searchError.hidden = true;
  content.replaceChildren();
  input.focus();
}

form.addEventListener('submit', event => { event.preventDefault(); if (input.value.trim()) navigate(input.value.trim()); });
newSearch.addEventListener('click', () => { history.pushState({}, '', location.pathname); home(); });
document.querySelector('#close-post').addEventListener('click', () => dialog.close());
dialog.addEventListener('close', () => {
  postRequest?.abort();
  if (!activeProfile) return;
  if (activeProfile.type === 'collected') renderCollected(activeProfile.username, activeProfile.warning);
  else {
    content.replaceChildren();
    renderProfile(activeProfile);
  }
});
window.addEventListener('popstate', () => {
  limit = 12;
  const target = new URLSearchParams(location.search).get('target');
  if (target) loadTarget(target); else home();
});
const initial = new URLSearchParams(location.search).get('target');
if (initial) { input.value = initial; loadTarget(initial); }
