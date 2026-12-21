import puppeteer, { TimeoutError } from 'puppeteer';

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
    page.setDefaultTimeout(12000);
    await page.setViewport({ width: 1280, height: 900 });
    await page.setRequestInterception(true);
    page.on('request', request => {
      const url = new URL(request.url());
      const allowed = url.protocol === 'https:' && (
        url.hostname === 'instagram.com' || url.hostname.endsWith('.instagram.com') ||
        url.hostname.endsWith('.cdninstagram.com') || url.hostname.endsWith('.fbcdn.net')
      );
      if (!allowed || ['image', 'media', 'font'].includes(request.resourceType())) request.abort();
      else request.continue();
    });
    const response = await page.goto(`https://www.instagram.com${target}`, { waitUntil: 'domcontentloaded', timeout: 30000 });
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
