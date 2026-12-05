import { createHash } from 'node:crypto';

const OPINION = /\b(best|worst|should|overrated|underrated|amazing|terrible|beautiful|better than)\b/i;

/**
 * Turn raw text into a claim that can be settled, or say why it cannot.
 * Heuristic only: a real claim has a number or a date in it. Pulling a claim out of a
 * link is not built yet.
 */
export function normalizeClaim(raw) {
  const text = String(raw ?? '').replace(/\s+/g, ' ').trim();
  if (text.length < 12) return { ok: false, reason: 'too_short' };
  if (text.length > 280) return { ok: false, reason: 'too_long' };
  if (OPINION.test(text)) return { ok: false, reason: 'opinion' };
  if (!/\d/.test(text)) return { ok: false, reason: 'no_number_or_date' };
  return { ok: true, text, id: claimId(text) };
}

/** Same claim, same id: case, spacing and punctuation do not matter. */
export function claimId(text) {
  const key = text.toLowerCase().replace(/[^\p{L}\p{N}$%.]+/gu, ' ').trim();
  return createHash('sha256').update(key).digest('hex').slice(0, 16);
}
