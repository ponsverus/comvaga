const RESERVED_PATHS = {
  instagram: new Set(['accounts', 'explore', 'p', 'reel', 'reels', 'stories', 'direct', 'challenge',
    'oauth', 'api', 'graphql', 'legal', 'privacy', 'terms', 'settings', 'notifications', 'login', 'web', 'emails', 'about']),
  facebook: new Set(['home', 'home.php', 'login', 'login.php', 'share', 'sharer', 'sharer.php',
    'watch', 'groups', 'events', 'marketplace', 'help', 'l.php', 'flx', 'dialog', 'plugins',
    'privacy', 'terms', 'settings', 'notifications', 'pages', 'people', 'profile.php', 'reel', 'reels', 'stories']),
};

// Return a canonical profile URL, never an arbitrary destination or redirect endpoint.
export function normalizeSocialProfileUrl(value, platform) {
  if (!['instagram', 'facebook'].includes(platform) || typeof value !== 'string') return null;
  const raw = value.replace(/^[ \t\r\n\f\v]+|[ \t\r\n\f\v]+$/g, '');
  if (!raw || (/[\s\\]/u.test(raw) || Array.from(raw).some(char => char.charCodeAt(0) < 32 || char.charCodeAt(0) === 127))) return null;
  const domain = `${platform}.com`;
  let path;
  let query = '';
  const isUrl = /^https?:\/\//i.test(raw)
    || /^(?:(?:www|m|web|mbasic)\.)?(?:instagram|facebook)\.com(?:[/?#]|$)/i.test(raw);
  if (isUrl) {
    const match = (/^https?:\/\//i.test(raw) ? raw : `https://${raw}`)
      .match(/^https?:\/\/([^/?#]+)(\/[^?#]*)?(?:\?([^#]*))?(?:#.*)?$/i);
    if (!match) return null;
    const hosts = [domain, `www.${domain}`, ...(platform === 'facebook' ? [`m.${domain}`, `web.${domain}`, `mbasic.${domain}`] : [])];
    if (!hosts.includes(match[1].toLowerCase())) return null;
    path = match[2] || '/';
    query = match[3] || '';
  } else {
    path = `/${raw.replace(/^@/, '')}`;
  }

  if (platform === 'facebook') {
    if (path === '/profile.php' || path === '/profile.php/') {
      const ids = query.split('&').filter(part => part.split('=')[0] === 'id');
      return ids.length === 1 && /^id=[0-9]{1,30}$/.test(ids[0])
        ? `https://${domain}/profile.php?${ids[0]}` : null;
    }
    const legacy = path.match(/^\/(?:people|pages)\/[^/?#]+\/([0-9]{1,30})\/?$/);
    if (legacy) return `https://${domain}/profile.php?id=${legacy[1]}`;
  }

  const match = path.match(/^\/([^/]+)\/?$/);
  if (!match || RESERVED_PATHS[platform].has(match[1].toLowerCase())) return null;
  const handle = match[1];
  const valid = platform === 'instagram'
    ? /^[a-zA-Z0-9_](?:[a-zA-Z0-9._]{0,28}[a-zA-Z0-9_])?$/.test(handle) && !handle.includes('..')
    : /^[a-zA-Z0-9](?:[a-zA-Z0-9.]{0,98}[a-zA-Z0-9])?$/.test(handle);
  return valid ? `https://${domain}/${handle}` : null;
}
