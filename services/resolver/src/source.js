import { createHash } from 'node:crypto';
import net from 'node:net';

export const MAX_SOURCE_BYTES = 5_000_000; // the text a model reads is capped separately (judge/src/text.js)
// Many sites refuse a request with no browser-like User-Agent. Generic on purpose: no project or personal details.
const HEADERS = { 'user-agent': 'Mozilla/5.0 (compatible; LinkReader/1.0)', accept: 'text/html,application/xhtml+xml,application/json;q=0.9,*/*;q=0.8', 'accept-language': 'en' };
const TWEET = /^\/([A-Za-z0-9_]{1,15})\/status\/(\d{5,25})\/?$/;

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
 * Fetch a page and fingerprint it. Limits: https only, 5 MB, 10 s, no redirects to other hosts.
 * A post on X (x.com or twitter.com) needs JavaScript and a login to show its text, so it is read through X's public
 * oEmbed endpoint, which returns the post's text and date; the bytes fingerprinted are that response.
 * Known gap: a hostname that resolves to a private address is not caught (DNS rebinding).
 */
export async function fetchSource(rawUrl, fetchImpl = fetch) {
  const u = assertFetchable(rawUrl);
  const host = u.hostname.toLowerCase().replace(/^(www|mobile)\./, ''), tw = TWEET.exec(u.pathname);
  if ((host === 'x.com' || host === 'twitter.com') && tw) {
    const api = 'https://publish.twitter.com/oembed?omit_script=1&dnt=true&url=' + encodeURIComponent(`https://twitter.com/${tw[1]}/status/${tw[2]}`);
    const r = await fetchImpl(api, { headers: HEADERS, signal: AbortSignal.timeout(10_000) });
    if (!r.ok) throw coded(r.status === 404 ? 'post_not_found' : 'fetch_failed');
    const j = await r.json().catch(() => null); if (!j || typeof j.html !== 'string') throw coded('fetch_failed');
    const buf = new TextEncoder().encode(`<html><body><p>Post on X by ${j.author_name || tw[1]}</p>${j.html}</body></html>`);
    return { url: u.href, bytes: buf, hash: hashSource(buf), kind: 'post' };
  }
  const res = await fetchImpl(u, { redirect: 'manual', headers: HEADERS, signal: AbortSignal.timeout(10_000) });
  if (res.status >= 300 && res.status < 400) throw coded('redirect_not_followed');
  if (!res.ok) throw coded(res.status === 401 || res.status === 403 ? 'site_refused' : res.status === 404 ? 'not_found' : 'fetch_failed');
  const buf = new Uint8Array(await res.arrayBuffer());
  if (buf.length > MAX_SOURCE_BYTES) throw coded('too_large');
  return { url: u.href, bytes: buf, hash: hashSource(buf) };
}

function coded(code) { return Object.assign(new Error(code), { code }); }
