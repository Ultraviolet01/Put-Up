'use strict';
// Devnet, real judges, v3 program, with a dispute. Phases are driven by this script plus a person (or a browser) using the app:
//   create (own authority PDA) -> liquidity -> bet -> end -> judges read the text FROM THE CHAIN -> proposeRuling
//   -> [app: someone presses Object] -> judges re-rule on a fresh nonce (every judge) -> proposeRuling again
//   -> [app: someone presses Settle] -> claimWinnings -> withdraw pool -> creator fees to the creator.
// Usage: ANTHROPIC_API_KEY=... GEMINI_API_KEY=... node scripts/live-v3.cjs "<claim>" https://<source>
// Writes v3-run.json (public signatures and each judge's answer). If nobody objects within the window it finalizes itself.
const fs = require('fs'); const path = require('path'); const { Connection, Keypair, PublicKey, ComputeBudgetProgram } = require('@solana/web3.js'); const { AnchorProvider, Wallet } = require('@anchor-lang/core');
const { getAssociatedTokenAddressSync } = require('@solana/spl-token');
const { signingClient, viewMarket, mint } = require('../src/chain.cjs'); const { DEVNET_RPC, assertDevnet } = require('../src/config.cjs'); const P = require('../src/putup.cjs'); const { randomU48 } = require('@pm-amm/sdk');
const link = (s) => `https://explorer.solana.com/tx/${s}?cluster=devnet`; const sleep = (ms) => new Promise((r) => setTimeout(r, ms)); const now = () => Math.floor(Date.now() / 1000);
const FILE = path.join(__dirname, '..', 'v3-run.json');
const kp = Keypair.fromSecretKey(Uint8Array.from(JSON.parse(fs.readFileSync(path.join(__dirname, '..', '.keys', 'authority.json')))));
(async () => {
  const [claimText, sourceUrl] = process.argv.slice(2); for (const k of ['ANTHROPIC_API_KEY', 'GEMINI_API_KEY']) if (!process.env[k]) throw new Error(`${k} is not set`);
  const { normalizeClaim } = await import('../../resolver/src/claim.js'); const { ruleClaim } = await import('../../judge/src/rule.js'); const { loadJudges, loadJudgeKeys } = await import('../../judge/src/config.js');
  const claim = normalizeClaim(claimText); if (!claim.ok) throw new Error('claim: ' + claim.reason);
  const provider = new AnchorProvider(new Connection(assertDevnet(process.env.PUTUP_RPC || DEVNET_RPC), 'confirmed'), new Wallet(kp), { commitment: 'confirmed' }); const client = signingClient(provider);
  const pub = Object.fromEntries(Object.entries(loadJudgeKeys(loadJudges())).map(([id, k]) => [id, k.publicKey]));
  const out = { claim: claim.text, claimId: claim.id, sourceUrl, program: P.PUTUP.toBase58(), network: 'devnet', txs: {}, rulings: [] };
  const save = () => fs.writeFileSync(FILE, JSON.stringify(out, null, 2)); const step = (k, s) => { out.txs[k] = { signature: s, explorer: link(s) }; save(); console.log(k.padEnd(18), link(s)); };
  const phase = (p) => { out.phase = p; save(); console.log('PHASE', p); };

  const endTs = now() + 330; const c = await P.createMarket(provider, { marketId: randomU48(), endTs, claimId: claim.id, text: claim.text, source: sourceUrl, collateralMint: mint });
  const market = c.market; out.marketPda = market.toBase58(); step('createMarket', c.signature);
  const auth = await P.authorityOf(provider.connection, market); out.marketAuthority = auth.toBase58();
  console.log('authority', out.marketAuthority, auth.equals(P.mauthPda(market)) ? '(this market\'s own PDA)' : '(UNEXPECTED)');
  step('addLiquidity', await client.sendIxs([ComputeBudgetProgram.setComputeUnitLimit({ units: 1_000_000 }), await client.ix.depositLiquidity({ signer: kp.publicKey, market, amount: 100_000_000, collateralMint: mint })]));
  step('betYes', await client.send.swap(market, 'usdcToYes', 5_000_000, 1)); phase('open');
  while (now() < endTs + 5) await sleep(10000);

  const rule = async (label) => {
    const t = await P.fetchClaimText(provider, market); // the judges read the claim from the chain, and check it hashes to the market's id
    const r = await ruleClaim({ claim: t.text, sourceUrl: t.source, expectId: claim.id, challenger: kp.publicKey.toBase58(), ledger: label === 'first' ? path.join(__dirname, '..', '..', 'judge', 'runs', 'ledger.jsonl') : undefined });
    const rec = { label, status: r.market.status, ruling: r.market.ruling, sourceHash: r.sourceHash, nonce: r.nonce,
      judges: r.results.map(({ judgeId, provider: p, model, answer, reason, signature, error }) => ({ judgeId, provider: p, model, answer, reason, signature, error, publicKey: pub[judgeId] })) };
    out.rulings.push(rec); save(); r.results.forEach((x) => console.log(' ', x.provider.padEnd(10), (x.answer || 'no answer').padEnd(10), (x.reason || '').slice(0, 90)));
    if (r.market.status !== 'settled') throw new Error(`${label} ruling did not settle: ${r.market.status}`);
    return P.proposeRuling(provider, { market, claimId: claim.id, sourceHash: r.sourceHash, nonce: r.nonce, answer: r.market.ruling, verdicts: rec.judges.filter((j) => j.answer === r.market.ruling) });
  };
  step('proposeRuling', await rule('first')); phase('ruling');
  let cl = await P.fetchClaim(provider, market); const windowEnd = Number(cl.windowEnd); console.log('window until', new Date(windowEnd * 1000).toISOString(), '- waiting for an objection in the app');
  while (now() < windowEnd + 5) { cl = await P.fetchClaim(provider, market); if ('disputed' in cl.state) break; await sleep(5000); }
  if ('disputed' in cl.state) {
    out.disputer = cl.disputer.toBase58(); phase('objected'); console.log('objected by', out.disputer, 'bond', Number(cl.bond) / 1e9, 'SOL');
    step('reRuling', await rule('after objection')); phase('reruled');
    console.log('waiting for someone to press Settle in the app (or 3 min, then the script settles)'); const t0 = now();
    while (now() < t0 + 180) { cl = await P.fetchClaim(provider, market); if ('final' in cl.state) break; await sleep(5000); }
  }
  cl = await P.fetchClaim(provider, market);
  if (!('final' in cl.state)) step('finalize (script)', await P.finalize(provider, { market, proposer: cl.proposer, disputer: cl.disputer }));
  else { out.settledFromApp = true; console.log('settled from the app'); }
  phase('final');
  step('claimWinnings', await client.send.claimWinnings(market));
  const lp = await client.fetchLpPosition(market, kp.publicKey); if (lp && !lp.shares.isZero()) step('withdrawPool', await client.send.withdrawLiquidity(market, lp.shares.toString()));
  step('claimLpResiduals', await client.send.claimLpResiduals(market)); step('claimWinnings2', await client.send.claimWinnings(market));
  const feeAcct = getAssociatedTokenAddressSync(mint, P.mauthPda(market), true); const feeBefore = Number((await provider.connection.getTokenAccountBalance(feeAcct).catch(() => ({ value: { amount: 0 } }))).value.amount);
  step('creatorFees', await P.claimCreatorFees(provider, { market, collateralMint: mint, creator: kp.publicKey })); out.creatorFeesPaid = feeBefore / 1e6;
  out.final = viewMarket(market, await client.fetchMarket(market)); phase('done'); console.log('final', out.final.state, out.final.result, '| creator fees paid', out.creatorFeesPaid, 'USDC');
})().catch((e) => { console.error('v3 run failed:', e.message, e.logs ? '\n' + e.logs.slice(-6).join('\n') : ''); process.exit(1); });
