// Browser-safe copy of services/resolver/src/claim.js (normalizeClaim and claimId), using WebCrypto.
// test/claimid.test.cjs checks it gives the same answers as the resolver.
const OPINION = /\b(best|worst|should|overrated|underrated|amazing|terrible|beautiful|better than)\b/i;

export async function claimId(text) {
  const key = text.toLowerCase().replace(/[^\p{L}\p{N}$%.]+/gu, ' ').trim();
  const d = await globalThis.crypto.subtle.digest('SHA-256', new TextEncoder().encode(key));
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, '0')).join('').slice(0, 16);
}

export async function normalizeClaim(raw) {
  const text = String(raw ?? '').replace(/\s+/g, ' ').trim();
  if (text.length < 12) return { ok: false, reason: 'too_short' };
  if (text.length > 280) return { ok: false, reason: 'too_long' };
  if (OPINION.test(text)) return { ok: false, reason: 'opinion' };
  if (!/\d/.test(text)) return { ok: false, reason: 'no_number_or_date' };
  return { ok: true, text, id: await claimId(text) };
}
