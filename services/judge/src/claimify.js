import { askModel } from './providers.js';
import { parseClaim } from './parse.js';
import { claimPrompt } from './prompt.js';
import { pageText } from './text.js';
import { normalizeClaim } from '../../resolver/src/claim.js';
import { fetchSource } from '../../resolver/src/source.js';

const coded = (code, message) => Object.assign(new Error(message || code), { code });
// Page headers carry what the body text loses: the headline, the summary and the publish date. Prepended for the claim reader only.
function metaLines(bytes) {
  const head = new TextDecoder('utf-8', { fatal: false }).decode(bytes.slice(0, 60_000)); if (!/<\s*(html|head)/i.test(head.slice(0, 2000))) return '';
  const pick = (re) => { const m = re.exec(head); return m ? m[1].replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;/g, "'").trim() : ''; };
  const meta = (n) => pick(new RegExp(`<meta[^>]+(?:property|name)=["']${n}["'][^>]*content=["']([^"']+)["']`, 'i')) || pick(new RegExp(`<meta[^>]+content=["']([^"']+)["'][^>]*(?:property|name)=["']${n}["']`, 'i'));
  const lines = [['Title', meta('og:title') || pick(/<title[^>]*>([^<]+)<\/title>/i)], ['Summary', meta('og:description') || meta('description')], ['Published', meta('article:published_time') || meta('date') || pick(/<time[^>]+datetime=["']([^"']+)["']/i)]];
  return lines.filter(([, v]) => v).map(([k, v]) => `${k}: ${v.slice(0, 300)}`).join('\n');
}
const isoDay = (d) => d.toISOString().slice(0, 10);

/**
 * Turn a pasted link into one checkable claim for the user to review. The page is untrusted, so the
 * model's sentence goes through the same checks as a typed claim, and the user edits it before anything opens.
 */
export async function claimFromUrl(url, { model, now = () => new Date(), fetcher = fetchSource, ask = askModel, askOpts } = {}) {
  const src = await fetcher(url);                      // https only, no private hosts, size and time limits
  const meta = metaLines(src.bytes), body = pageText(src.bytes), sourceText = meta ? meta + '\n\n' + body : body;
  if (body.length < 80) throw coded('page_empty', 'That page has no readable text.');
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
