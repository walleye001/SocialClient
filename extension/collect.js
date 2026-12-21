export async function collectPublicPage(request) {
  try {
    const { path, limit } = request;
    const meta = name => document.querySelector(`meta[property="${name}"]`)?.content || '';
    const media = value => {
      try {
        const url = new URL(value);
        return url.protocol === 'https:' && (url.hostname.endsWith('.cdninstagram.com') || url.hostname.endsWith('.fbcdn.net')) ? url.href : '';
      } catch { return ''; }
    };
    const post = /\/(?:p|reel|tv)\//.test(path);
    const story = path.startsWith('/stories/');
    const selector = 'a[href*="/p/"],a[href*="/reel/"],a[href*="/tv/"]';
    const count = () => new Set([...document.querySelectorAll(selector)].map(el => el.getAttribute('href'))).size;
    const wait = async (predicate, timeout) => {
      const deadline = Date.now() + timeout;
      while (!predicate()) {
        if (Date.now() >= deadline) return false;
        await new Promise(resolve => setTimeout(resolve, 300));
      }
      return true;
    };
    await wait(() => post || story ? !!meta('og:image') : count() > 0, 12000);
    const close = document.querySelector('[role="dialog"] button[aria-label="Close"]');
    if (close) close.click();
    const loginGate = () => [...document.querySelectorAll('[role="dialog"]')].some(dialog =>
      !dialog.querySelector('button[aria-label="Close"]') &&
      /(?:log in|sign up)/i.test(dialog.textContent)
    );
    let pagination = post || story ? 'unavailable' : 'more-may-be-available';
    if (!post && !story) {
      for (let attempt = 0; attempt < 5 && count() < limit; attempt++) {
        const previous = count();
        const more = [...document.querySelectorAll('button')].find(button => /show more posts/i.test(button.textContent));
        if (more) more.click(); else window.scrollTo(0, document.body.scrollHeight);
        if (!await wait(() => count() > previous, 7000)) { pagination = loginGate() ? 'sign-in-required' : 'limited'; break; }
      }
    }
    const items = [];
    const seen = new Set();
    for (const anchor of document.querySelectorAll('a[href]')) {
      const url = new URL(anchor.getAttribute('href'), location.origin);
      if (url.origin !== location.origin) continue;
      const kind = /\/(?:p|tv)\//.test(url.pathname) ? 'post' : /\/reel\//.test(url.pathname) ? 'reel' : /^\/stories\/highlights\/\d+\//.test(url.pathname) ? 'highlight' : '';
      const img = anchor.querySelector('img');
      const image = media(img?.src);
      if (!kind || !image || seen.has(url.pathname)) continue;
      seen.add(url.pathname);
      items.push({ path: url.pathname, kind, image, label: anchor.getAttribute('aria-label') || img.alt || kind });
    }
    const title = meta('og:title') || document.title;
    if (!title || /^(login|log in|instagram)\s*[•|]/i.test(title)) throw new Error('Instagram did not provide a public preview.');
    const description = document.querySelector('meta[name="description"]')?.content || meta('og:description');
    const canonical = meta('og:url');
    const owner = canonical.match(/instagram\.com\/([a-zA-Z0-9._]+)\/(?:p|reel|tv)\//)?.[1] || description.match(/comments?\s*-\s*([a-zA-Z0-9._]+)\s+on\s/i)?.[1] || '';
    return {
      type: post ? 'post' : story ? 'story' : 'profile', path,
      username: post || story ? owner : path.split('/').filter(Boolean)[0],
      title, description, image: media(meta('og:image')),
      video: media(document.querySelector('video')?.currentSrc || meta('og:video') || meta('og:video:url')),
      items, source: 'browser-extension', pagination: loginGate() ? 'sign-in-required' : pagination,
      warning: loginGate() ? 'Instagram requires sign-in to load more. Showing the public posts already collected.' : undefined
    };
  } catch (error) {
    return { error: error.message };
  }
}
