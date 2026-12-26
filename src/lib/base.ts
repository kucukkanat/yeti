/** The folder the app is served from, without the slash at the end. Addresses inside the app never contain it. */
const BASE = import.meta.env.BASE_URL.replace(/\/$/, '');

/** An in-app address as the browser knows it: '/discover' becomes '/yeti/discover'. */
export const href = (path: string, base = BASE) => base + path;
/** The other way round. */
export const fromHref = (pathname: string, base = BASE) => (base && (pathname === base || pathname.startsWith(`${base}/`)) ? pathname.slice(base.length) || '/' : pathname);
/** A complete link to share. */
export const shareUrl = (path: string) => location.origin + href(path);
