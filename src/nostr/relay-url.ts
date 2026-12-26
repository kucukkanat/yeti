/**
 * Relay addresses come from strangers' relay lists, so they are untrusted.
 * Returns a canonical wss:// URL or null. Plain ws:// and private hosts are only allowed for local testing.
 */
export function normalizeRelayUrl(input: string, allowLocal = false): string | null {
  let u: URL;
  try {
    const t = input.trim();
    u = new URL(/^[a-z]+:\/\//i.test(t) ? t : `wss://${t}`);
  } catch {
    return null;
  }
  const host = u.hostname.toLowerCase();
  const local = host === 'localhost' || host === '127.0.0.1';
  if (u.username || u.password) return null;
  if (local) {
    if (!allowLocal) return null;
  } else {
    if (u.protocol !== 'wss:') return null;
    if (!host.includes('.') || /\.(onion|local|internal|lan)$/.test(host) || host.startsWith('[')) return null;
    if (/^(0|10|127|169\.254|192\.168|172\.(1[6-9]|2\d|3[01])|100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7]))\./.test(host)) return null;
  }
  if (u.protocol !== 'wss:' && u.protocol !== 'ws:') return null;
  const path = u.pathname.replace(/\/+$/, '');
  return `${u.protocol}//${host}${u.port ? `:${u.port}` : ''}${path}${u.search}`;
}
