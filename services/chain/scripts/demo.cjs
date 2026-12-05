'use strict';
// Full loop on devnet, test money only: create market -> bet -> end -> judges rule -> settle on chain -> redeem.
// The three judges here are local test keys (two "providers"), not real models. Writes public signatures to demo-run.json.
const fs = require('fs'); const path = require('path'); const { Connection, Keypair, PublicKey } = require('@solana/web3.js'); const { AnchorProvider, Wallet } = require('@anchor-lang/core');
const { signingClient, marketNameFor, viewMarket } = require('../src/chain.cjs'); const { settleOnChain } = require('../src/settle.cjs'); const { DEVNET_RPC, assertDevnet } = require('../src/config.cjs');
const link = (s) => `https://explorer.solana.com/tx/${s}?cluster=devnet`; const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const kp = Keypair.fromSecretKey(Uint8Array.from(JSON.parse(fs.readFileSync(path.join(__dirname, '..', '.keys', 'authority.json')))));
(async () => {
  const R = path.join(__dirname, '..', '..', 'resolver', 'src');
  const { normalizeClaim } = await import(R + '/claim.js'); const M = await import(R + '/market.js'); const V = await import(R + '/verdict.js'); const S = await import(R + '/source.js');
  const claim = normalizeClaim(process.argv[2] || 'The Put Up devnet test market ran 5 minutes with 1 bet on 5 Dec 2026.'); if (!claim.ok) throw new Error('claim: ' + claim.reason);
  const conn = new Connection(assertDevnet(process.env.PUTUP_RPC || DEVNET_RPC), 'confirmed');
  const client = signingClient(new AnchorProvider(conn, new Wallet(kp), { commitment: 'confirmed' }));
  const out = { claim: claim.text, claimId: claim.id, authority: kp.publicKey.toBase58(), network: 'devnet', note: 'Judges are local test keys.', txs: {} };
  const save = () => fs.writeFileSync(path.join(__dirname, '..', 'demo-run.json'), JSON.stringify(out, null, 2));
  const step = (k, s) => { out.txs[k] = { signature: s, explorer: link(s) }; save(); console.log(k.padEnd(14), link(s)); };

  const prev = fs.existsSync(path.join(__dirname, '..', 'demo-run.json')) ? JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'demo-run.json'))) : null;
  let market;
  if (prev && prev.marketPda && prev.claimId === claim.id) { Object.assign(out, prev); market = new PublicKey(prev.marketPda); console.log('resuming', prev.marketPda); }
  else {
    const created = await client.send.createMarket({ name: marketNameFor(claim.id), durationSecs: 330, initialPriceBps: 5000, depositUsdc: 100 });
    market = new PublicKey(created.marketPda); out.marketPda = created.marketPda; step('createMarket', created.signature);
  }
  if (!out.txs.bet) step('bet', await client.send.swap(market, 'usdcToYes', 5_000_000, 1));

  // Wait for the on-chain end time.
  const acct = await client.fetchMarket(market); const endTs = Number(acct.endTs);
  console.log('market ends', new Date(endTs * 1000).toISOString(), '- waiting'); while (Math.floor(Date.now() / 1000) < endTs + 5) await sleep(10000);

  // Resolver: challenge, three signed verdicts, two matching from different providers.
  const keys = ['a', 'b', 'c'].map(() => V.generateJudgeKey()); const prov = ['Provider 1', 'Provider 2', 'Provider 3'];
  const registry = keys.map((k, i) => ({ id: 'judge-' + 'abc'[i], provider: prov[i], key: k.publicKey }));
  const sourceHash = S.hashSource ? S.hashSource(Buffer.from('demo source page')) : 'sha256:demo'; const nonce = 'n1';
  let m = M.createMarket({ id: claim.id, text: claim.text, settleBy: endTs });
  m = M.openChallenge(m, { challenger: kp.publicKey.toBase58(), bond: 5, sourceHash, nonce }, endTs + 10);
  for (let i = 0; i < 2; i++) { const f = { marketId: claim.id, sourceHash, nonce, answer: 'TRUE' }; m = M.addVerdict(m, { judgeId: registry[i].id, answer: 'TRUE', signature: V.signVerdict(keys[i].privateKey, f) }, registry); }
  console.log('resolver status:', m.status, m.ruling); out.resolver = { status: m.status, ruling: m.ruling, verdicts: m.challenge.verdicts };

  const r = await settleOnChain({ client, marketPda: market, claimId: claim.id, resolverMarket: m }); step('resolve ' + r.side, r.signature);
  step('claimWinnings', await client.send.claimWinnings(market));
  const fin = await client.fetchMarket(market); out.final = viewMarket(market, fin); save(); console.log('final', out.final.state, out.final.result);
})().catch((e) => { console.error('demo failed:', e.message, e.logs ? '\n' + e.logs.slice(-6).join('\n') : ''); process.exit(1); });
