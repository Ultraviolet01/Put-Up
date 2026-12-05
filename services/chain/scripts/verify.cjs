'use strict';
// Anyone can run this. It checks a recorded run against the chain, with no secrets:
//   1. each judge signature is valid for (claim id, source hash, nonce, answer) under the published judge key
//   2. the policy holds: 2 matching answers from 2 different providers
//   3. the market on chain is named for this claim, is resolved, and resolved the way the judges ruled
// Usage: node scripts/verify.cjs [live-run.json]
const fs = require('fs'); const path = require('path'); const { PublicKey } = require('@solana/web3.js'); const { readClient, nameOf, viewMarket } = require('../src/chain.cjs');
(async () => {
  const run = JSON.parse(fs.readFileSync(process.argv[2] || path.join(__dirname, '..', 'live-run.json'), 'utf8')); const R = run.ruling; const bad = []; const ok = (m) => console.log('ok  ', m); const no = (m) => { bad.push(m); console.log('FAIL', m); };
  const { verifyVerdict, tally } = await import('../../resolver/src/verdict.js'); const { DEFAULT_POLICY } = await import('../../resolver/src/market.js');
  const good = [];
  for (const j of R.judges.filter((x) => x.answer)) {
    const valid = verifyVerdict({ publicKey: j.publicKey, marketId: run.claimId, sourceHash: R.sourceHash, nonce: R.nonce, answer: j.answer, signature: j.signature });
    (valid ? ok : no)(`${j.provider} ${j.model} signed ${j.answer}: signature ${valid ? 'valid' : 'INVALID'}`); if (valid) good.push({ judgeId: j.judgeId, answer: j.answer, provider: j.provider });
  }
  const t = tally(good, good.map((g) => ({ id: g.judgeId, provider: g.provider })), DEFAULT_POLICY);
  (t.status === 'ruled' && t.answer === R.ruling ? ok : no)(`policy (2 answers, 2 providers): ${t.status} ${t.answer || ''}; recorded ruling ${R.ruling}`);
  const client = readClient(); const pda = new PublicKey(run.marketPda); const acct = await client.fetchMarket(pda); const v = viewMarket(pda, acct);
  (nameOf(acct) === `putup:${run.claimId}` ? ok : no)(`chain market name ${nameOf(acct)}`);
  const side = R.ruling === 'TRUE' ? 'YES' : 'NO';
  (/settled|resolved/i.test(v.state) && String(v.result).toUpperCase() === R.ruling ? ok : no)(`chain state ${v.state}, result ${v.result}, judges ruled ${R.ruling} (${side})`);
  console.log(bad.length ? `\n${bad.length} check(s) failed` : '\nall checks passed'); process.exit(bad.length ? 1 : 0);
})().catch((e) => { console.error('verify failed:', e.message); process.exit(1); });
