export async function collectPublicXPage(request) {
  try {
    const { path, limit } = request;
    const rawPath = path.slice(2);
    const requestedId = rawPath.match(/\/status\/([0-9]+)/)?.[1];
    const username = rawPath.split('/').filter(Boolean)[0];
    const hosts = ['x.com', 'www.x.com', 'mobile.x.com', 'twitter.com', 'www.twitter.com', 'mobile.twitter.com'];
    const mediaUrl = (value, video = false) => {
      try {
        const url = new URL(value);
        return url.protocol === 'https:' && url.hostname === (video ? 'video.twimg.com' : 'pbs.twimg.com') && !url.username && !url.password && !url.port ? url.href : '';
      } catch { return ''; }
    };
    const postLink = value => {
      try {
        const url = new URL(value, 'https://x.com');
        if (!hosts.includes(url.hostname) || url.protocol !== 'https:' || url.username || url.password || url.port) return undefined;
        const match = url.pathname.match(/^\/([a-zA-Z0-9_]{1,15})\/status\/([1-9][0-9]{9,19})\/?$/);
        return match && BigInt(match[2]) <= 9223372036854775807n ? match : undefined;
      } catch { return undefined; }
    };
    const publishedAt = (id, datetime) => {
      if (datetime && Number.isFinite(Date.parse(datetime))) return new Date(datetime).toISOString();
      if (!/^[1-9][0-9]{16,18}$/.test(id) || BigInt(id) > 9223372036854775807n) return undefined;
      // X Snowflake IDs encode their creation timestamp above the lower 22 bits.
      return new Date(Number(BigInt(id) >> 22n) + 1288834974657).toISOString();
    };
    const articles = () => [...document.querySelectorAll('article')].filter(article => !article.parentElement.closest('article'));
    const articleLink = article => {
      const time = [...article.querySelectorAll('time')].find(node => node.closest('article') === article);
      const frame = article.parentElement;
      const embeddedMatch = frame.matches('[data-slot="embedded-tweet-frame"]') && postLink(frame.getAttribute('data-href'));
      let anchor = time?.closest('a');
      if (!anchor || !postLink(anchor.getAttribute('href'))) anchor = [...article.querySelectorAll('a[href]')].find(node => node.closest('article') === article && postLink(node.getAttribute('href')));
      const match = embeddedMatch || (anchor && postLink(anchor.getAttribute('href')));
      const timeAnchor = time?.closest('a');
      return { time: timeAnchor && postLink(timeAnchor.getAttribute('href'))?.[2] !== match?.[2] ? undefined : time, match };
    };
    const wait = async (predicate, milliseconds) => {
      const deadline = Date.now() + milliseconds;
      while (!predicate()) {
        if (Date.now() >= deadline) return false;
        await new Promise(resolve => setTimeout(resolve, 250));
      }
      return true;
    };
    if (!await wait(() => articles().length > 0, request.loadTimeout || 12000)) throw new Error('X did not expose public posts. It may require sign-in or restrict this connection.');
    const metadata = () => {
      const value = document.getElementById('quietly-x-media')?.textContent;
      return value ? JSON.parse(value) : {};
    };
    const requestedArticle = requestedId && articles().find(article => articleLink(article).match?.[2] === requestedId);
    if (requestedArticle?.querySelector('video')) await wait(() => [...requestedArticle.querySelectorAll('video')].every(video => {
      const id = articleLink(video.closest('article')).match?.[2];
      return mediaUrl(video.currentSrc || video.src, true) || metadata()[id]?.media?.some(item => item.video) || metadata()[id]?.protected;
    }), 5000);
    const current = new URL(location.href);
    if (current.protocol !== 'https:' || !hosts.includes(current.hostname)) throw new Error('X redirected outside the supported site.');
    if (!requestedId && current.pathname.split('/').filter(Boolean)[0]?.toLowerCase() !== username.toLowerCase()) throw new Error('X returned a different profile.');
    let pagination = 'limited';
    if (!requestedId) {
      for (let attempt = 0; attempt < 3 && articles().length < limit; attempt++) {
        const previous = articles().length;
        window.scrollTo(0, document.body.scrollHeight);
        if (!await wait(() => articles().length > previous, 2500)) break;
      }
      if (articles().length >= limit) pagination = 'more-may-be-available';
    }
    const posts = [];
    const seen = new Set();
    const collectArticle = (article, depth = 0) => {
      const { time, match } = articleLink(article);
      if (!match) return undefined;
      const captured = metadata()[match[2]];
      if (captured?.protected) {
        if (requestedId === match[2]) throw new Error('This X account is protected. Private posts are not supported.');
        return depth ? { unavailable: true } : undefined;
      }
      const textNode = [...article.querySelectorAll('[data-testid="tweetText"],[data-post-text],[data-post-body]')].find(node => node.closest('article') === article) ||
        [...article.querySelectorAll('[dir="auto"]')].find(node => node.closest('article') === article && node.classList.contains('whitespace-pre-wrap') && !node.querySelector('a[href*="/status/"]'));
      const text = textNode?.textContent?.trim() || '';
      const videos = [...article.querySelectorAll('video')].filter(video => video.closest('article') === article).map(video => ({
        video: mediaUrl(video.currentSrc || video.src || video.querySelector('source')?.src, true), image: mediaUrl(video.poster)
      }));
      const media = (captured?.media || []).map(item => ({ image: mediaUrl(item.image), video: mediaUrl(item.video, true) })).filter(item => item.image || item.video);
      const images = new Set();
      for (const img of media.length ? [] : article.querySelectorAll('img')) {
        if (img.closest('article') !== article) continue;
        const image = mediaUrl(img.currentSrc || img.src);
        if (!image || /\/profile_(?:images|banners)\//.test(new URL(image).pathname)) continue;
        const key = new URL(image).pathname;
        if (images.has(key)) continue;
        images.add(key);
        const video = videos.find(video => video.image && new URL(video.image).pathname === key);
        media.push(video?.video ? video : { image, video: '' });
      }
      if (!captured?.media?.length) for (const video of videos) if (video.video && !media.some(item => item.video === video.video)) media.push(video);
      const unavailableVideo = videos.length > media.filter(item => item.video).length;
      const quotedArticle = depth < 2 && [...article.querySelectorAll('article')].find(node => node.parentElement.closest('article') === article);
      const quote = quotedArticle ? collectArticle(quotedArticle, depth + 1) || { unavailable: true } : undefined;
      return {
        type: 'post', platform: 'x', path: `x:/${match[1]}/status/${match[2]}/`, username: match[1],
        title: `@${match[1]}`, description: text, image: media[0]?.image || '', video: media[0]?.video || '',
        media, mediaType: media.length > 1 ? 'carousel' : videos.length || media.some(item => item.video) ? 'video' : undefined,
        publishedAt: publishedAt(match[2], time?.dateTime), quote, items: [], source: 'public-x-browser',
        warning: unavailableVideo ? 'X did not expose a playable video URL. Only its public thumbnail is available.' : undefined
      };
    };
    for (const article of articles()) {
      const post = collectArticle(article);
      if (!post) continue;
      const id = post.path.match(/\/status\/([0-9]+)/)[1];
      if (seen.has(id)) continue;
      seen.add(id);
      posts.push(post);
    }
    if (requestedId) {
      const post = posts.find(post => post.path.includes(`/status/${requestedId}/`));
      if (!post) throw new Error('X did not expose the requested public post.');
      return post;
    }
    if (!posts.length) throw new Error('X did not return usable public posts.');
    const meta = name => document.querySelector(`meta[property="${name}"]`)?.content || '';
    const canonical = meta('og:url');
    if (canonical && new URL(canonical).pathname.split('/').filter(Boolean)[0]?.toLowerCase() !== username.toLowerCase()) throw new Error('X returned a different public profile.');
    const bio = document.querySelector('[data-testid="UserDescription"]')?.textContent || meta('og:description') || '';
    const countLabels = {};
    const body = document.body.innerText;
    for (const [label, word] of [['posts', 'posts'], ['followers', 'Followers'], ['following', 'Following']]) {
      const count = body.match(new RegExp(`([0-9.,KMB]+)\\s+${word}\\b`, 'i'))?.[1];
      if (count) countLabels[label] = count;
    }
    const links = [];
    const linkUrls = new Set();
    for (const anchor of document.querySelectorAll('a[href]')) {
      if (anchor.closest('article')) continue;
      let url;
      try { url = new URL(/^https?:\/\//.test(anchor.title) ? anchor.title : anchor.href); } catch { continue; }
      if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || /(?:^|\.)(?:x|twitter|twimg)\.com$/.test(url.hostname) || linkUrls.has(url.href)) continue;
      if (!/^https?:\/\//.test(anchor.title) && anchor.getAttribute('data-testid') !== 'UserUrl' && !anchor.textContent.includes(url.hostname.replace(/^www\./, ''))) continue;
      linkUrls.add(url.href);
      links.push({ url: url.href, title: anchor.textContent.trim() || url.hostname });
    }
    return {
      type: 'profile', platform: 'x', path, username, title: meta('og:title') || document.title,
      displayName: document.querySelector('h1')?.textContent || username, description: bio, bio, links, countLabels,
      image: mediaUrl(meta('og:image')), video: '', source: 'public-x-browser', pagination,
      items: posts.slice(0, limit).map(post => ({
        platform: 'x', path: post.path, username: post.username, description: post.description, label: post.description || 'X post',
        image: post.image, video: post.video, publishedAt: post.publishedAt, quote: post.quote,
        kind: post.mediaType === 'carousel' ? 'carousel' : post.mediaType === 'video' ? 'reel' : 'post'
      })),
      warning: 'Showing posts exposed by X in this browser. This may not be the latest or complete timeline; X can require sign-in for more.'
    };
  } catch (error) { return { error: error.message }; }
}
