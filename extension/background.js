import { normalizeTarget, targetPlatform, externalTarget } from '../public/target.js';
import { collectPublicPage } from './collect.js';
import { collectPublicXPage } from './collect-x.js';

const api = globalThis.browser || globalThis.chrome;
let busy = false;

api.action.onClicked.addListener(() => api.tabs.create({ url: api.runtime.getURL('public/index.html') }));
api.runtime.onInstalled.addListener(details => {
  if (details.reason === 'install') api.tabs.create({ url: api.runtime.getURL('public/index.html') });
});

async function waitForTab(tabId) {
  return new Promise((resolve, reject) => {
    const finish = error => {
      clearTimeout(timer);
      api.tabs.onUpdated.removeListener(updated);
      api.tabs.onRemoved.removeListener(removed);
      if (error) reject(error); else resolve();
    };
    const updated = (id, change) => { if (id === tabId && change.status === 'complete') finish(); };
    const removed = id => { if (id === tabId) finish(new Error('The collection tab was closed.')); };
    const timer = setTimeout(() => finish(new Error('The source took too long to load.')), 30000);
    api.tabs.onUpdated.addListener(updated);
    api.tabs.onRemoved.addListener(removed);
    api.tabs.get(tabId).then(tab => { if (tab.status === 'complete') finish(); }, finish);
  });
}

async function view(message) {
  const target = normalizeTarget(message.target);
  const isX = targetPlatform(target) === 'x';
  const limit = message.limit || 12;
  if (!Number.isInteger(limit) || limit < 12 || limit > 60) throw new Error('The post limit must be from 12 to 60.');
  if (busy) throw new Error('A social page is already loading. Please retry in a moment.');
  busy = true;
  let tabId;
  let temporary = false;
  try {
    const hosts = isX ? ['https://x.com/*', 'https://www.x.com/*', 'https://twitter.com/*', 'https://www.twitter.com/*', 'https://mobile.twitter.com/*', 'https://mobile.x.com/*'] : ['https://www.instagram.com/*', 'https://instagram.com/*'];
    const existing = isX ? undefined : (await api.tabs.query({ url: hosts })).find(tab => {
      if (!tab.url) return false;
      try { return normalizeTarget(tab.url) === target; } catch { return false; }
    });
    const tab = existing || await api.tabs.create({ url: externalTarget(target), active: false });
    temporary = !existing;
    tabId = tab.id;
    await waitForTab(tabId);
    const loaded = await api.tabs.get(tabId);
    const url = new URL(loaded.url);
    if (url.protocol !== 'https:' || !(isX ? ['x.com', 'www.x.com', 'twitter.com', 'www.twitter.com', 'mobile.twitter.com', 'mobile.x.com'] : ['instagram.com', 'www.instagram.com']).includes(url.hostname)) throw new Error('The source redirected outside the supported site.');
    if (/^\/(?:accounts|login|signup|i\/flow)\//.test(url.pathname)) throw new Error('The source requires sign-in for this page.');
    const [result] = await api.scripting.executeScript({ target: { tabId }, func: isX ? collectPublicXPage : collectPublicPage, args: [{ path: target, limit, metadataOnly: message.metadataOnly === true, includeDates: message.includeDates === true }] });
    if (!result?.result) throw new Error('No public content was collected.');
    if (result.result.error) throw new Error(result.result.error);
    return result.result;
  } finally {
    try {
      if (temporary && tabId !== undefined && await api.tabs.get(tabId).then(() => true, () => false)) await api.tabs.remove(tabId);
    } finally { busy = false; }
  }
}

api.runtime.onMessage.addListener((message, sender, respond) => {
  if (sender.id !== api.runtime.id || message?.type !== 'quietly-view') return false;
  view(message).then(respond, error => respond({ error: error.message }));
  return true;
});
