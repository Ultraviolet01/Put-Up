import { createHash } from 'node:crypto';
import net from 'node:net';

export const MAX_SOURCE_BYTES = 1_000_000;

export function hashSource(bytes) {
  return 'sha256:' + createHash('sha256').update(bytes).digest('hex');
}

/** Only public https URLs. Throws an Error with a code if the URL is not allowed. */
export function assertFetchable(rawUrl) {
  let u;
  try { u = new URL(rawUrl); } catch { throw coded('bad_url'); }
  if (u.protocol !== 'https:') throw coded('https_only');
  const host = u.hostname.replace(/^\[|\]$/g, '').toLowerCase();
  if (host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.internal') || host.endsWith('.local')) throw coded('private_host');
  if (net.isIP(host) && isPrivateIp(host)) throw coded('private_host');
  return u;
}

function isPrivateIp(ip) {
  if (net.isIPv6(ip)) {
    const v = ip.toLowerCase();
    return v === '::1' || v === '::' || v.startsWith('fc') || v.startsWith('fd') || v.startsWith('fe80') || v.startsWith('::ffff:');
  }
  const [a, b] = ip.split('.').map(Number);
  return a === 10 || a === 127 || a === 0 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168);
}

/**
 * Fetch a page and fingerprint it. Limits: https only, 1 MB, 10 s, no redirects to other hosts.
 * Known gap: a hostname that resolves to a private address is not caught (DNS rebinding).
 */
export async function fetchSource(rawUrl, fetchImpl = fetch) {
  const u = assertFetchable(rawUrl);
  const res = await fetchImpl(u, { redirect: 'manual', signal: AbortSignal.timeout(10_000) });
  if (res.status >= 300 && res.status < 400) throw coded('redirect_not_followed');
  if (!res.ok) throw coded('fetch_failed');
  const buf = new Uint8Array(await res.arrayBuffer());
  if (buf.length > MAX_SOURCE_BYTES) throw coded('too_large');
  return { url: u.href, bytes: buf, hash: hashSource(buf) };
}

function coded(code) { return Object.assign(new Error(code), { code }); }
