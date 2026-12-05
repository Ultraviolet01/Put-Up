import { randomBytes } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { fetchSource } from '../../resolver/src/source.js';
import { normalizeClaim } from '../../resolver/src/claim.js';
import { createMarket, openChallenge, addVerdict } from '../../resolver/src/market.js';
import { loadJudges, loadJudgeKeys, registryFor } from './config.js';
import { pageText } from './text.js';
import { runJudges } from './judge.js';
import { appendAttempt, firstSettled } from './ledger.js';

/**
 * Fetch the source once, hash it, ask every judge, and feed the signed verdicts through the resolver's
 * state machine. Returns the resolver's market (status 'settled' with a ruling, 'disputed', or still 'frozen')
 * plus each judge's answer and reason. Nothing here talks to the chain.
 */
export async function ruleClaim({ claim, sourceUrl, settleOn, challenger = 'cli', bond = 5, env = process.env, today = new Date().toISOString().slice(0, 10), fetcher = fetchSource, judges = loadJudges(env), keys, ask, ledger, expectId }) {
  const c = normalizeClaim(claim); if (!c.ok) throw Object.assign(new Error(c.reason), { code: 'bad_claim' });
  // For a market read from the chain: the stored text must hash to the market's claim id, or the judges sign nothing.
  if (expectId && c.id !== expectId) throw Object.assign(new Error(`The text hashes to ${c.id}, not to the market's claim id ${expectId}.`), { code: 'claim_mismatch' });
  const prior = ledger && firstSettled(ledger, c.id);   // the first settled ruling binds: no re-asking until the answer is the one we like
  if (prior) throw Object.assign(new Error(`This claim was already ruled ${prior.ruling} at ${prior.at}. The first settled ruling binds.`), { code: 'already_ruled', prior });
  const src = await fetcher(sourceUrl);
  keys = keys || loadJudgeKeys(judges); const registry = registryFor(judges, keys), nonce = randomBytes(8).toString('hex');
  let market = openChallenge(createMarket({ id: c.id, text: c.text, settleBy: 0 }), { challenger, bond, sourceHash: src.hash, nonce }, 1);
  const { results, signed } = await runJudges({ claim: c.text, settleOn, today, sourceText: pageText(src.bytes), sourceHash: src.hash, marketId: c.id, nonce, judges, keys, ask });
  for (const v of signed) market = addVerdict(market, v, registry);
  if (ledger) appendAttempt(ledger, { at: new Date().toISOString(), claimId: c.id, sourceUrl: src.url, sourceHash: src.hash, nonce, status: market.status, ruling: market.ruling || null, answers: results.map((r) => ({ provider: r.provider, model: r.model, answer: r.answer })) });
  return { claimId: c.id, claim: c.text, sourceUrl: src.url, sourceHash: src.hash, nonce, market, results };
}

const line = (r) => `${r.provider.padEnd(10)} ${r.model || '(no model set)'}`.padEnd(40) + (r.answer || 'no answer').padEnd(10) + (r.reason || '').slice(0, 110);

if (import.meta.url === `file://${process.argv[1]}`) {
  const arg = (n) => { const i = process.argv.indexOf('--' + n); return i > 0 ? process.argv[i + 1] : undefined; };
  const [claim, sourceUrl] = [arg('claim'), arg('url')];
  if (!claim || !sourceUrl) { console.error('usage: node src/rule.js --claim "<claim>" --url https://<source> [--settle-on YYYY-MM-DD] [--out result.json]'); process.exit(64); }
  ruleClaim({ claim, sourceUrl, settleOn: arg('settle-on'), ledger: new URL('../runs/ledger.jsonl', import.meta.url).pathname }).then((r) => {
    console.log(`claim   ${r.claim}\nsource  ${r.sourceUrl}  ${r.sourceHash.slice(0, 19)}…\n`); r.results.forEach((x) => console.log(line(x)));
    console.log(`\nresult  ${r.market.status}${r.market.ruling ? ' ' + r.market.ruling : ''}`);
    if (arg('out')) writeFileSync(arg('out'), JSON.stringify({ ...r, market: undefined, status: r.market.status, ruling: r.market.ruling, verdicts: r.market.challenge.verdicts }, null, 2));
    process.exit(r.market.status === 'settled' ? 0 : 2);
  }).catch((e) => { console.error('failed:', e.code || '', e.message); process.exit(1); });
}
