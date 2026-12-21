const form = document.querySelector('#search-form');
const input = document.querySelector('#query');
const results = document.querySelector('#results');
const content = document.querySelector('#result-content');
const heading = document.querySelector('#result-heading');
const webSearch = document.querySelector('#web-search');
let currentRequest;
let currentProfile;

function element(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text) node.textContent = text;
  return node;
}

function updateWebSearch() {
  webSearch.href = `https://www.google.com/search?q=${encodeURIComponent(`site:instagram.com ${input.value.trim()}`)}`;
}

function image(src, alt, className) {
  const img = element('img', className);
  img.src = src;
  img.alt = alt;
  img.loading = 'lazy';
  img.referrerPolicy = 'no-referrer';
  return img;
}

function openExternal(path) {
  const link = element('a', 'external-link', 'Open on Instagram ↗');
  link.href = `https://www.instagram.com${path}`;
  link.target = '_blank';
  link.rel = 'noopener noreferrer';
  return link;
}

function showMessage(message, isError = false) {
  content.replaceChildren(element('div', isError ? 'message error' : 'message', message));
}

function renderItems(items, emptyMessage) {
  if (!items.length) return element('div', 'message', emptyMessage);
  const grid = element('div', 'post-grid');
  for (const item of items) {
    const button = element('button', 'post-card');
    button.type = 'button';
    button.setAttribute('aria-label', item.label);
    button.append(image(item.image, item.label));
    button.append(element('span', 'card-type', item.kind === 'reel' ? '▶ REEL' : item.kind === 'highlight' ? '✳ HIGHLIGHT' : '↗ POST'));
    button.addEventListener('click', () => navigate(item.path));
    grid.append(button);
  }
  return grid;
}

function renderProfile(data) {
  currentProfile = data.username;
  const profile = element('div', 'profile');
  if (data.image) profile.append(image(data.image, `${data.username} profile picture`, 'avatar'));
  const info = element('div', 'profile-info');
  info.append(element('div', 'profile-label', 'PUBLIC PROFILE'));
  info.append(element('h3', '', data.title.split(' • ')[0] || `@${data.username}`));
  info.append(element('p', '', data.description));
  info.append(openExternal(data.path));
  profile.append(info);
  content.append(profile);
  const tabs = element('div', 'tabs');
  const currentTab = data.path.toLowerCase().includes('/reels/') ? 'reels' : data.path.toLowerCase().includes('/tagged/') ? 'tagged' : 'posts';
  for (const [label, tab] of [['Posts', 'posts'], ['Reels', 'reels'], ['Highlights', 'highlights'], ['Tagged', 'tagged']]) {
    const button = element('button', tab === currentTab ? 'tab active' : 'tab', label);
    button.type = 'button';
    button.addEventListener('click', () => {
      if (tab === 'highlights') {
        tabs.querySelectorAll('button').forEach(el => el.classList.remove('active'));
        button.classList.add('active');
        list.replaceChildren(renderItems(data.items.filter(item => item.kind === 'highlight'), 'No public highlights were returned. Active stories may require sign-in.'));
      } else {
        navigate(`/${currentProfile}/${tab === 'posts' ? '' : `${tab}/`}`);
      }
    });
    tabs.append(button);
  }
  content.append(tabs);
  const list = element('div', 'item-list');
  list.append(renderItems(data.items.filter(item => item.kind !== 'highlight'), 'No public previews were returned for this tab. Instagram may require sign-in or limit this content.'));
  content.append(list);
  content.append(element('p', 'availability', 'Showing only previews returned by Instagram. This is not necessarily the complete feed.'));
}

function renderDetail(data) {
  const detail = element('div', 'detail');
  if (data.video) {
    const video = element('video', 'detail-media');
    video.controls = true;
    video.playsInline = true;
    video.preload = 'metadata';
    video.src = data.video;
    if (data.image) video.poster = data.image;
    detail.append(video);
  } else if (data.image) {
    detail.append(image(data.image, 'Instagram content preview', 'detail-media'));
  }
  const copy = element('div', 'detail-copy');
  copy.append(element('div', 'profile-label', data.type === 'story' ? 'STORY PREVIEW' : 'POST PREVIEW'));
  copy.append(element('h3', '', data.type === 'story' ? 'A closer look.' : 'A little closer.'));
  copy.append(element('p', 'detail-description', data.description || data.title));
  if (!data.video) copy.append(element('p', 'availability', 'Only the public preview is available. Video, carousel items, or story playback may not be provided.'));
  copy.append(openExternal(data.path));
  detail.append(copy);
  content.append(detail);
}

async function loadTarget(target) {
  currentRequest?.abort();
  const request = new AbortController();
  currentRequest = request;
  results.hidden = false;
  heading.textContent = 'The good stuff.';
  showMessage('Finding your little corner of Instagram…');
  try {
    const apiBase = window.QUIETLY_API_BASE;
    if (!apiBase && location.hostname !== 'localhost' && location.hostname !== '127.0.0.1') {
      throw new Error('The live viewer is not configured. Set the GitHub Pages API_BASE_URL variable and redeploy after hosting the backend.');
    }
    const response = await fetch(`${apiBase}/api/view?target=${encodeURIComponent(target)}`, { signal: request.signal });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || 'Unable to load this page.');
    content.replaceChildren();
    if (data.type === 'profile') renderProfile(data);
    else renderDetail(data);
  } catch (error) {
    if (error.name !== 'AbortError') showMessage(error.message || 'Unable to load this page.', true);
  }
}

function navigate(target) {
  history.pushState({ target }, '', `${location.pathname}?target=${encodeURIComponent(target)}`);
  loadTarget(target);
}

form.addEventListener('submit', event => {
  event.preventDefault();
  const query = input.value.trim();
  if (query) navigate(query);
});
document.querySelectorAll('.example').forEach(button => button.addEventListener('click', () => {
  input.value = button.dataset.query;
  updateWebSearch();
  navigate(input.value);
}));
document.querySelector('#clear').addEventListener('click', () => {
  currentRequest?.abort();
  results.hidden = true;
  content.replaceChildren();
  history.pushState({}, '', location.pathname);
});
input.addEventListener('input', updateWebSearch);
window.addEventListener('popstate', () => {
  const target = new URLSearchParams(location.search).get('target');
  if (target) { input.value = target; updateWebSearch(); loadTarget(target); }
  else { currentRequest?.abort(); results.hidden = true; content.replaceChildren(); }
});
updateWebSearch();
const initialTarget = new URLSearchParams(location.search).get('target');
if (initialTarget) { input.value = initialTarget; updateWebSearch(); loadTarget(initialTarget); }
