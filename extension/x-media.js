(function capturePublicXMedia() {
  const posts = new Map();
  const allowedUrl = (value, host) => {
    try {
      const url = new URL(value);
      return url.protocol === 'https:' && url.hostname === host && !url.username && !url.password && !url.port ? url.href : '';
    } catch { return ''; }
  };
  const publish = () => {
    let element = document.getElementById('quietly-x-media');
    if (!element) {
      element = document.createElement('script');
      element.type = 'application/json';
      element.id = 'quietly-x-media';
      document.documentElement.append(element);
    }
    element.textContent = JSON.stringify(Object.fromEntries(posts));
  };
  const visit = node => {
    if (!node || typeof node !== 'object') return;
    if (node.__typename === 'Tweet' && /^[1-9][0-9]{9,18}$/.test(node.rest_id || '')) {
      const author = node.core?.user_results?.result;
      const protectedAccount = author?.privacy?.protected ?? author?.legacy?.protected;
      if (protectedAccount === true) posts.set(node.rest_id, { protected: true });
      if (protectedAccount === false) {
        const media = (node.media_entities2 || node.legacy?.extended_entities?.media || []).map(item => {
          if (item.ext_media_availability?.status && item.ext_media_availability.status !== 'Available') return undefined;
          const variants = (item.video_info?.variants || []).filter(variant => variant.content_type === 'video/mp4' && allowedUrl(variant.url, 'video.twimg.com'));
          variants.sort((a, b) => (b.bitrate || 0) - (a.bitrate || 0));
          const image = allowedUrl(item.media_url_https, 'pbs.twimg.com');
          const video = variants[0] ? allowedUrl(variants[0].url, 'video.twimg.com') : '';
          return image || video ? { image, video } : undefined;
        }).filter(Boolean);
        if (media.length) posts.set(node.rest_id, { media });
      }
      while (posts.size > 60) posts.delete(posts.keys().next().value);
    }
    for (const value of Object.values(node)) visit(value);
  };
  const originalFetch = window.fetch;
  window.fetch = async function (...args) {
    const response = await originalFetch.apply(this, args);
    const url = new URL(response.url || location.href);
    if (response.ok && url.protocol === 'https:' && ['x.com', 'api.x.com'].includes(url.hostname) && url.pathname.includes('/graphql/') && response.headers.get('content-type')?.includes('json')) {
      response.clone().json().then(data => { visit(data); publish(); })
        .catch(error => console.warn('Quietly could not read public X media metadata:', error.message));
    }
    return response;
  };
})();
