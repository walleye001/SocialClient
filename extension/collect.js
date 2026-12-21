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
    const publicationDate = value => {
      if (typeof value === 'number' && (!Number.isSafeInteger(value) || value <= 0)) return undefined;
      if (typeof value !== 'number' && (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}T/.test(value))) return undefined;
      const date = new Date(typeof value === 'number' ? value * 1000 : value);
      return Number.isFinite(date.getTime()) ? date.toISOString() : undefined;
    };
    const mediaPreview = value => {
      const images = Array.isArray(value?.image_versions2?.candidates) ? value.image_versions2.candidates : [];
      const videos = Array.isArray(value?.video_versions) ? value.video_versions : [];
      return {
        image: media(value?.display_uri || value?.display_url) || images.map(image => media(image?.url)).find(Boolean) || '',
        video: media(value?.video_url) || videos.map(video => media(video?.url)).find(Boolean) || ''
      };
    };
    const preview = async (url, existing) => {
      if (!url) return {};
      try {
        let img = existing;
        if (!img?.complete || !img.naturalWidth) {
          img = new Image();
          img.crossOrigin = 'anonymous';
          await new Promise((resolve, reject) => {
            const timer = setTimeout(() => reject(new Error('The public thumbnail timed out.')), 8000);
            img.onload = () => { clearTimeout(timer); resolve(); };
            img.onerror = () => { clearTimeout(timer); reject(new Error('Instagram did not return the public thumbnail.')); };
            img.src = url;
          });
        }
        const canvas = document.createElement('canvas');
        const scale = Math.min(1, 640 / Math.max(img.naturalWidth, img.naturalHeight));
        canvas.width = Math.max(1, Math.round(img.naturalWidth * scale));
        canvas.height = Math.max(1, Math.round(img.naturalHeight * scale));
        canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
        return { preview: canvas.toDataURL('image/jpeg', 0.85) };
      } catch (error) {
        return { previewError: error.message };
      }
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
      items.push({ path: url.pathname, kind, image, publishedAt: publicationDate(anchor.querySelector('time[datetime]')?.dateTime), label: anchor.getAttribute('aria-label') || img.alt || kind });
    }
    const datedMedia = new Map();
    let publicPost;
    const code = path.match(/\/(?:p|reel|tv)\/([^/]+)/)?.[1];
    const walk = (value, depth = 0) => {
      if (!value || typeof value !== 'object' || depth > 40) return;
      const timeline = value.polaris_ordered_timeline_connection;
      if (Array.isArray(timeline?.edges)) {
        for (const edge of timeline.edges) {
          const node = edge?.node;
          if (typeof node?.code === 'string') datedMedia.set(node.code, node);
        }
      }
      const exposed = value.xig_polaris_media;
      if (code && exposed?.code === code && exposed.if_not_gated_logged_out?.code === code) publicPost = exposed.if_not_gated_logged_out;
      for (const [key, child] of Object.entries(value)) if (key !== 'if_gated') walk(child, depth + 1);
    };
    for (const script of document.querySelectorAll('script[type="application/json"]')) {
      let data;
      try { data = JSON.parse(script.textContent); }
      catch (error) { if (error instanceof SyntaxError) continue; throw error; }
      walk(data);
    }
    for (const item of items) {
      const node = datedMedia.get(item.path.match(/\/(?:p|reel|tv)\/([^/]+)/)?.[1]);
      if (!node) continue;
      item.publishedAt = publicationDate(node.taken_at ?? node.taken_at_timestamp) || item.publishedAt;
      if (node.media_type === 2 || node.__typename === 'XIGPolarisVideoMedia') item.kind = 'reel';
      if (node.media_type === 8 || node.__typename === 'XIGPolarisCarouselMedia') item.kind = 'carousel';
    }
    if (request.includeDates && !post && !story) items.splice(limit);
    if (request.metadataOnly) items.length = 0;
    const title = meta('og:title') || document.title;
    if (!title || /^(login|log in|instagram)\s*[•|]/i.test(title)) throw new Error('Instagram did not provide a public preview.');
    const description = document.querySelector('meta[name="description"]')?.content || meta('og:description');
    const canonical = meta('og:url');
    const owner = canonical.match(/instagram\.com\/([a-zA-Z0-9._]+)\/(?:p|reel|tv)\//)?.[1] || description.match(/comments?\s*-\s*([a-zA-Z0-9._]+)\s+on\s/i)?.[1] || '';
    for (let index = 0; index < items.length; index += 2) {
      await Promise.all(items.slice(index, index + 2).map(async item => {
        const img = [...document.images].find(img => img.src === item.image);
        Object.assign(item, await preview(item.image, img));
      }));
    }
    const image = media(meta('og:image'));
    const copied = request.metadataOnly ? {} : await preview(image, [...document.images].find(img => img.src === image));
    const children = Array.isArray(publicPost?.carousel_media) ? publicPost.carousel_media : [];
    const carousel = children.map(mediaPreview).filter(item => item.image || item.video);
    if (!request.metadataOnly) {
      for (let index = 0; index < carousel.length; index += 2) {
        await Promise.all(carousel.slice(index, index + 2).map(async item => { Object.assign(item, await preview(item.image)); }));
      }
    }
    return {
      type: post ? 'post' : story ? 'story' : 'profile', path, metadataOnly: request.metadataOnly === true,
      username: post || story ? owner : path.split('/').filter(Boolean)[0],
      title, description, image, ...copied,
      publishedAt: publicationDate(publicPost?.taken_at ?? publicPost?.taken_at_timestamp) || publicationDate(document.querySelector('time[datetime]')?.dateTime),
      video: publicPost?.video_versions?.map(video => media(video?.url)).find(Boolean) || media(document.querySelector('video')?.currentSrc || meta('og:video') || meta('og:video:url')),
      ...(publicPost?.media_type === 8 || children.length ? { mediaType: 'carousel', media: carousel, mediaCount: children.length } : publicPost?.media_type === 2 ? { mediaType: 'video' } : {}),
      items, source: 'browser-extension', pagination: loginGate() ? 'sign-in-required' : pagination,
      warning: [loginGate() ? 'Instagram requires sign-in to load more. Showing the public posts already collected.' : '', carousel.length < children.length ? 'Some carousel items did not have an available public media URL.' : ''].filter(Boolean).join(' ') || undefined
    };
  } catch (error) {
    return { error: error.message };
  }
}
