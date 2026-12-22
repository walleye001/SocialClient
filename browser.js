import puppeteer, { TimeoutError } from 'puppeteer';
import { readFile } from 'node:fs/promises';
import { collectPublicXPage } from './extension/collect-x.js';
import { externalTarget, targetPlatform } from './public/target.js';

let busy = false;
const postSelector = 'a[href*="/p/"], a[href*="/reel/"], a[href*="/tv/"]';

export async function renderPublicPage(target, limit) {
  if (busy) throw new Error('The profile browser is busy. Please retry in a moment.');
  busy = true;
  let browser;
  try {
    browser = await puppeteer.launch({
      headless: true,
      args: ['--disable-dev-shm-usage']
    });
    const page = await browser.newPage();
    const isX = targetPlatform(target) === 'x';
    const sourceFailures = new Set();
    if (isX) {
      await page.setUserAgent('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36');
      await page.evaluateOnNewDocument(await readFile(new URL('./extension/x-media.js', import.meta.url), 'utf8'));
      page.on('response', response => {
        if (response.status() >= 400 && ['script', 'fetch', 'xhr'].includes(response.request().resourceType())) {
          const url = new URL(response.url());
          if (['x.com', 'twitter.com', 'twimg.com'].some(host => url.hostname === host || url.hostname.endsWith(`.${host}`))) sourceFailures.add(`${response.status()} ${url.hostname}${url.pathname}`);
        }
      });
    }
    page.setDefaultTimeout(12000);
    await page.setViewport({ width: 1280, height: 900 });
    await page.setRequestInterception(true);
    page.on('request', request => {
      const url = new URL(request.url());
      const allowed = url.protocol === 'https:' && (
        isX ? ['x.com', 'twitter.com', 'twimg.com'].some(host => url.hostname === host || url.hostname.endsWith(`.${host}`)) :
          url.hostname === 'instagram.com' || url.hostname.endsWith('.instagram.com') ||
          url.hostname.endsWith('.cdninstagram.com') || url.hostname.endsWith('.fbcdn.net')
      );
      if (!allowed || ['image', 'media', 'font'].includes(request.resourceType())) request.abort();
      else request.continue();
    });
    const response = await page.goto(externalTarget(target), { waitUntil: 'domcontentloaded', timeout: 30000 });
    if (isX) {
      if (!response?.ok()) throw new Error(`X public browser returned HTTP ${response?.status() || 'unknown'}. It may restrict this connection.`);
      const data = await page.evaluate(collectPublicXPage, { path: target, limit, loadTimeout: 45000 });
      if (data.error) {
        const state = await page.evaluate(() => ({
          title: document.title.slice(0, 100),
          scripts: document.scripts.length,
          bodyLength: document.body.innerText.length,
          notice: document.body.innerText.match(/JavaScript[^\n]*|Something went wrong[^\n]*|Rate limit exceeded|These posts are protected|This account doesn.t exist|Log in to X|Verify you are human|Access Denied/i)?.[0]?.slice(0, 150)
        }));
        throw new Error(`${data.error} ${state.notice || state.title} (HTTP ${response.status()}, ${state.scripts} scripts, ${state.bodyLength} visible characters)${sourceFailures.size ? `. Source requests failed: ${[...sourceFailures].slice(0, 3).join('; ')}` : ''}`);
      }
      return { data };
    }
    if (new URL(page.url()).pathname.startsWith('/accounts/')) throw new Error('Instagram redirected the profile browser to sign-in.');
    if (!response?.ok()) throw new Error(`Instagram profile browser returned HTTP ${response?.status() || 'unknown'}.`);
    const profile = !/(?:^|\/)(p|reel|tv|stories)\//.test(target);
    let pagination = 'unavailable';
    if (profile) {
      try {
        await page.waitForSelector(postSelector, { timeout: 12000 });
      } catch (error) {
        if (!(error instanceof TimeoutError)) throw error;
        return { html: await page.content(), pagination };
      }
      const closeButtons = await page.$$('button[aria-label="Close"]');
      for (const button of closeButtons) await button.click();
      for (let step = 0; step < 5; step++) {
        const count = await page.$$eval(postSelector, nodes => new Set(nodes.map(node => node.getAttribute('href'))).size);
        if (count >= limit) { pagination = 'more-may-be-available'; break; }
        const more = await page.evaluateHandle(() => [...document.querySelectorAll('button')].find(button => /show more posts/i.test(button.textContent)));
        const button = more.asElement();
        if (button) await button.click();
        else await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
        await more.dispose();
        try {
          await page.waitForFunction((selector, previous) => new Set([...document.querySelectorAll(selector)].map(node => node.getAttribute('href'))).size > previous, { timeout: 7000 }, postSelector, count);
        } catch (error) {
          if (!(error instanceof TimeoutError)) throw error;
          pagination = 'limited';
          break;
        }
        pagination = 'more-may-be-available';
      }
    }
    return { html: await page.content(), pagination };
  } finally {
    try { if (browser) await browser.close(); }
    finally { busy = false; }
  }
}
