import { askModel } from './providers.js';
import { parseClaim } from './parse.js';
import { claimPrompt } from './prompt.js';
import { pageText } from './text.js';
import { normalizeClaim } from '../../resolver/src/claim.js';
import { fetchSource } from '../../resolver/src/source.js';

const coded = (code, message) => Object.assign(new Error(message || code), { code });
const isoDay = (d) => d.toISOString().slice(0, 10);

/**
 * Turn a pasted link into one checkable claim for the user to review. The page is untrusted, so the
 * model's sentence goes through the same checks as a typed claim, and the user edits it before anything opens.
 */
export async function claimFromUrl(url, { model, now = () => new Date(), fetcher = fetchSource, ask = askModel, askOpts } = {}) {
  const src = await fetcher(url);                      // https only, no private hosts, size and time limits
  const sourceText = pageText(src.bytes);
  if (sourceText.length < 80) throw coded('page_empty', 'That page has no readable text.');
  const today = isoDay(now());
  let reply;
  try { reply = await ask(model, claimPrompt({ url: src.url, today, sourceText }), askOpts); }
  catch (e) { throw coded('model_failed', e.message); }
  const p = parseClaim(reply);
  if (!p.ok) throw coded('no_claim', p.reason);
  const c = normalizeClaim(p.claim);
  if (!c.ok) throw coded('claim_rejected', `The page gave "${p.claim}", but it can't be settled: ${c.reason}.`);
  const settleOn = p.settleOn && p.settleOn >= today ? p.settleOn : null;
  return { text: c.text, id: c.id, settleOn, sourceUrl: src.url, sourceHash: src.hash, note: p.reason };
}
