'use strict';
// Devnet, real judges, resolved by Put Up's program (no wallet can resolve):
// create market through the program -> add liquidity -> bet -> wait for end -> ruleClaim (Haiku + Gemini)
// -> propose_ruling with the judges' ed25519 signatures (checked on chain) -> wait out the dispute window -> finalize -> claimWinnings.
// Usage: ANTHROPIC_API_KEY=... GEMINI_API_KEY=... node scripts/live-program.cjs "<claim>" https://<source>
// Writes public signatures and each judge's answer to program-run.json. Test money only.
const fs = require('fs'); const path = require('path'); const { Connection, Keypair, PublicKey } = require('@solana/web3.js'); const { AnchorProvider, Wallet } = require('@anchor-lang/core');
const { signingClient, viewMarket, mint } = require('../src/chain.cjs'); const { DEVNET_RPC, assertDevnet } = require('../src/config.cjs'); const P = require('../src/putup.cjs'); const { randomU48 } = require('@pm-amm/sdk');
const link = (s) => `https://explorer.solana.com/tx/${s}?cluster=devnet`; const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const FILE = path.join(__dirname, '..', 'program-run.json');
const kp = Keypair.fromSecretKey(Uint8Array.from(JSON.parse(fs.readFileSync(path.join(__dirname, '..', '.keys', 'authority.json')))));
(async () => {
  const [claimText, sourceUrl] = process.argv.slice(2); if (!claimText || !sourceUrl) throw new Error('usage: node scripts/live-program.cjs "<claim>" https://<source>');
  for (const k of ['ANTHROPIC_API_KEY', 'GEMINI_API_KEY']) if (!process.env[k]) throw new Error(`${k} is not set: a ruling needs two vendors`);
  const { normalizeClaim } = await import('../../resolver/src/claim.js'); const { ruleClaim } = await import('../../judge/src/rule.js'); const { loadJudges, loadJudgeKeys } = await import('../../judge/src/config.js');
  const claim = normalizeClaim(claimText); if (!claim.ok) throw new Error('claim: ' + claim.reason);
  const provider = new AnchorProvider(new Connection(assertDevnet(process.env.PUTUP_RPC || DEVNET_RPC), 'confirmed'), new Wallet(kp), { commitment: 'confirmed' });
  const client = signingClient(provider);
  const out = { claim: claim.text, claimId: claim.id, sourceUrl, program: P.PUTUP.toBase58(), marketAuthority: P.AUTHORITY.toBase58(), network: 'devnet', txs: {} };
  const save = () => fs.writeFileSync(FILE, JSON.stringify(out, null, 2)); const step = (k, s) => { out.txs[k] = { signature: s, explorer: link(s) }; save(); console.log(k.padEnd(16), link(s)); };

  const marketId = randomU48(); const endTs = Math.floor(Date.now() / 1000) + 330;
  const c = await P.createMarket(provider, { marketId, endTs, claimId: claim.id, text: claim.text, source: sourceUrl, collateralMint: mint }); out.marketPda = c.market.toBase58(); step('createMarket', c.signature);
  const m0 = await client.fetchMarket(c.market); out.onChainAuthority = m0.authority.toBase58();
  console.log('market authority', out.onChainAuthority, m0.authority.equals(P.AUTHORITY) ? '(the program, not a wallet)' : '(UNEXPECTED)');
  step('addLiquidity', await client.sendIxs([require('@solana/web3.js').ComputeBudgetProgram.setComputeUnitLimit({ units: 1_000_000 }), await client.ix.depositLiquidity({ signer: kp.publicKey, market: c.market, amount: 100_000_000, collateralMint: mint })]));
  step('bet', await client.send.swap(c.market, 'usdcToYes', 5_000_000, 1));
  console.log('market ends', new Date(endTs * 1000).toISOString(), '- waiting'); while (Math.floor(Date.now() / 1000) < endTs + 5) await sleep(10000);

  const r = await ruleClaim({ claim: claim.text, sourceUrl, challenger: kp.publicKey.toBase58(), ledger: path.join(__dirname, '..', '..', 'judge', 'runs', 'ledger.jsonl') });
  const pub = Object.fromEntries(Object.entries(loadJudgeKeys(loadJudges())).map(([id, k]) => [id, k.publicKey]));
  out.ruling = { status: r.market.status, ruling: r.market.ruling, sourceHash: r.sourceHash, nonce: r.nonce,
    judges: r.results.map(({ judgeId, provider: p, model, answer, reason, signature, error }) => ({ judgeId, provider: p, model, answer, reason, signature, error, publicKey: pub[judgeId] })) }; save();
  r.results.forEach((x) => console.log(x.provider.padEnd(10), (x.model || '-').padEnd(24), (x.answer || 'no answer').padEnd(10), (x.reason || '').slice(0, 90)));
  if (r.market.status !== 'settled') { console.log('no settled ruling:', r.market.status, '- nothing submitted on chain'); process.exit(2); }

  const verdicts = out.ruling.judges.filter((j) => j.answer === r.market.ruling);
  step('proposeRuling', await P.proposeRuling(provider, { market: c.market, claimId: claim.id, sourceHash: r.sourceHash, nonce: r.nonce, answer: r.market.ruling, verdicts }));
  const cl = await P.fetchClaim(provider, c.market); const windowEnd = Number(cl.windowEnd);
  console.log('dispute window until', new Date(windowEnd * 1000).toISOString()); while (Math.floor(Date.now() / 1000) < windowEnd + 5) await sleep(10000);
  step('finalize', await P.finalize(provider, { market: c.market, proposer: kp.publicKey, disputer: kp.publicKey }));
  step('claimWinnings', await client.send.claimWinnings(c.market));
  out.final = viewMarket(c.market, await client.fetchMarket(c.market)); save(); console.log('final', out.final.state, out.final.result);
})().catch((e) => { console.error('program run failed:', e.message, e.logs ? '\n' + e.logs.slice(-6).join('\n') : ''); process.exit(1); });
