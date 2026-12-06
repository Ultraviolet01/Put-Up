import { createHash } from 'node:crypto';
import net from 'node:net';

export const MAX_SOURCE_BYTES = 5_000_000; // the text a model reads is capped separately (judge/src/text.js)
// Many sites refuse a request with no browser-like User-Agent. Generic on purpose: no project or personal details.
const HEADERS = { 'user-agent': 'Mozilla/5.0 (compatible; LinkReader/1.0)', accept: 'text/html,application/xhtml+xml,application/json;q=0.9,*/*;q=0.8', 'accept-language': 'en' };
const MAX_REDIRECTS = 4;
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
 * Fetch a page and fingerprint it. Limits: https only (http links are upgraded), first 5 MB, 10 s per request, up to 4 redirects, each one checked.
 * A post on X (x.com or twitter.com) needs JavaScript and a login to show its text, so it is read through X's public
 * oEmbed endpoint, which returns the post's text and date; the bytes fingerprinted are that response.
 * Known gap: a hostname that resolves to a private address is not caught (DNS rebinding).
 */
export async function fetchSource(rawUrl, fetchImpl = fetch) {
  const u = assertFetchable(/^http:\/\//i.test(String(rawUrl).trim()) ? String(rawUrl).trim().replace(/^http:/i, 'https:') : rawUrl);   // a pasted http:// link is read over https
  const host = u.hostname.toLowerCase().replace(/^(www|mobile)\./, ''), tw = TWEET.exec(u.pathname);
  if ((host === 'x.com' || host === 'twitter.com') && tw) {
    const api = 'https://publish.twitter.com/oembed?omit_script=1&dnt=true&url=' + encodeURIComponent(`https://twitter.com/${tw[1]}/status/${tw[2]}`);
    const r = await fetchImpl(api, { headers: HEADERS, signal: AbortSignal.timeout(10_000) });
    if (!r.ok) throw coded(r.status === 404 ? 'post_not_found' : 'fetch_failed');
    const j = await r.json().catch(() => null); if (!j || typeof j.html !== 'string') throw coded('fetch_failed');
    const buf = new TextEncoder().encode(`<html><body><p>Post on X by ${j.author_name || tw[1]}</p>${j.html}</body></html>`);
    return { url: u.href, bytes: buf, hash: hashSource(buf), kind: 'post' };
  }
  // Follow up to 4 redirects by hand so every hop is checked like the first link (https only, no private hosts).
  let cur = u, res;
  for (let hop = 0; ; hop++) {
    res = await fetchImpl(cur, { redirect: 'manual', headers: HEADERS, signal: AbortSignal.timeout(10_000) });
    if (res.status < 300 || res.status >= 400) break;
    const loc = res.headers.get('location'); if (!loc || hop >= MAX_REDIRECTS) throw coded('redirect_not_followed');
    let next; try { next = new URL(loc, cur); } catch { throw coded('redirect_not_followed'); }
    if (next.protocol === 'http:') next.protocol = 'https:';   // a hop that drops back to http is upgraded, never fetched in clear
    cur = assertFetchable(next.href);
  }
  if (!res.ok) throw coded(res.status === 401 || res.status === 403 ? 'site_refused' : res.status === 404 ? 'not_found' : 'fetch_failed');
  // Read at most MAX_SOURCE_BYTES: a very large page is cut at the limit (the model reads only the first part anyway),
  // and the fingerprint covers exactly the bytes that were read.
  const buf = await readCapped(res, MAX_SOURCE_BYTES);
  if (/application\/pdf/i.test(res.headers.get('content-type') || '') || (buf[0] === 0x25 && buf[1] === 0x50 && buf[2] === 0x44 && buf[3] === 0x46)) throw coded('pdf_unsupported');
  return { url: cur.href, bytes: buf, hash: hashSource(buf) };
}

async function readCapped(res, max) {
  if (!res.body) { const b = new Uint8Array(await res.arrayBuffer()); return b.length > max ? b.slice(0, max) : b; }
  const parts = []; let n = 0;
  for await (const chunk of res.body) { parts.push(chunk); n += chunk.length; if (n >= max) break; }
  const out = new Uint8Array(Math.min(n, max)); let o = 0;
  for (const c of parts) { const take = Math.min(c.length, out.length - o); out.set(c.subarray(0, take), o); o += take; if (o >= out.length) break; }
  return out;
}

function coded(code) { return Object.assign(new Error(code), { code }); }
