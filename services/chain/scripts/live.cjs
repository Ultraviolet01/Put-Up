'use strict';
// Devnet loop with REAL judges: create market -> bet -> wait for end -> ruleClaim (real models) -> settleOnChain -> claimWinnings.
// Usage: ANTHROPIC_API_KEY=... GEMINI_API_KEY=... node scripts/live.cjs "<claim>" https://<source page>
// Test money only. Writes public signatures and each judge's answer to live-run.json (no keys are written).
const fs = require('fs'); const path = require('path'); const { Connection, Keypair, PublicKey } = require('@solana/web3.js'); const { AnchorProvider, Wallet } = require('@anchor-lang/core');
const { signingClient, marketNameFor, viewMarket } = require('../src/chain.cjs'); const { settleOnChain } = require('../src/settle.cjs'); const { DEVNET_RPC, assertDevnet } = require('../src/config.cjs');
const link = (s) => `https://explorer.solana.com/tx/${s}?cluster=devnet`; const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const FILE = path.join(__dirname, '..', 'live-run.json');
const kp = Keypair.fromSecretKey(Uint8Array.from(JSON.parse(fs.readFileSync(path.join(__dirname, '..', '.keys', 'authority.json')))));
(async () => {
  const [claimText, sourceUrl] = [process.argv[2], process.argv[3]]; if (!claimText || !sourceUrl) throw new Error('usage: node scripts/live.cjs "<claim>" https://<source>');
  for (const k of ['ANTHROPIC_API_KEY', 'GEMINI_API_KEY']) if (!process.env[k]) throw new Error(`${k} is not set: a ruling needs two vendors`);
  const { normalizeClaim } = await import('../../resolver/src/claim.js'); const { ruleClaim } = await import('../../judge/src/rule.js'); const { loadJudges, loadJudgeKeys } = await import('../../judge/src/config.js');
  const claim = normalizeClaim(claimText); if (!claim.ok) throw new Error('claim: ' + claim.reason);
  const conn = new Connection(assertDevnet(process.env.PUTUP_RPC || DEVNET_RPC), 'confirmed');
  const client = signingClient(new AnchorProvider(conn, new Wallet(kp), { commitment: 'confirmed' }));
  let out = { claim: claim.text, claimId: claim.id, sourceUrl, authority: kp.publicKey.toBase58(), network: 'devnet', note: 'Judges are real models (see ruling).', txs: {} };
  const save = () => fs.writeFileSync(FILE, JSON.stringify(out, null, 2));
  const step = (k, s) => { out.txs[k] = { signature: s, explorer: link(s) }; save(); console.log(k.padEnd(14), link(s)); };
  const prev = fs.existsSync(FILE) ? JSON.parse(fs.readFileSync(FILE)) : null; let market;
  if (prev && prev.marketPda && prev.claimId === claim.id) { out = prev; market = new PublicKey(prev.marketPda); console.log('resuming', prev.marketPda); }
  else { const c = await client.send.createMarket({ name: marketNameFor(claim.id), durationSecs: 330, initialPriceBps: 5000, depositUsdc: 100 }); market = new PublicKey(c.marketPda); out.marketPda = c.marketPda; step('createMarket', c.signature); }
  if (!out.txs.bet) step('bet', await client.send.swap(market, 'usdcToYes', 5_000_000, 1));
  const endTs = Number((await client.fetchMarket(market)).endTs); console.log('market ends', new Date(endTs * 1000).toISOString(), '- waiting');
  while (Math.floor(Date.now() / 1000) < endTs + 5) await sleep(10000);

  const r = await ruleClaim({ claim: claim.text, sourceUrl, challenger: kp.publicKey.toBase58(), ledger: path.join(__dirname, '..', '..', 'judge', 'runs', 'ledger.jsonl') });
  const pub = Object.fromEntries(Object.entries(loadJudgeKeys(loadJudges())).map(([id, k]) => [id, k.publicKey])); // public halves only
  out.ruling = { status: r.market.status, ruling: r.market.ruling, sourceUrl: r.sourceUrl, sourceHash: r.sourceHash, nonce: r.nonce,
    judges: r.results.map(({ judgeId, provider, model, answer, reason, signature, error }) => ({ judgeId, provider, model, answer, reason, signature, error, publicKey: pub[judgeId] })) };
  save(); r.results.forEach((x) => console.log(x.provider.padEnd(10), (x.model || '-').padEnd(24), (x.answer || 'no answer').padEnd(10), (x.reason || '').slice(0, 100)));
  if (r.market.status !== 'settled') { console.log('ruling:', r.market.status, '- not settling on chain'); process.exit(2); }

  const s = await settleOnChain({ client, marketPda: market, claimId: claim.id, resolverMarket: r.market }); step('resolve ' + s.side, s.signature);
  step('claimWinnings', await client.send.claimWinnings(market));
  out.final = viewMarket(market, await client.fetchMarket(market)); save(); console.log('final', out.final.state, out.final.result);
})().catch((e) => { console.error('live run failed:', e.message, e.logs ? '\n' + e.logs.slice(-6).join('\n') : ''); process.exit(1); });
