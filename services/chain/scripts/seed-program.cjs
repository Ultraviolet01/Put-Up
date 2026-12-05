'use strict';
// Creates the home-page markets through Put Up's program (programs/putup), so the program, not a wallet, is each market's authority.
// Records them in claims.json with resolver "program". The older wallet-resolved markets are listed in claims-wallet.json.
// Safe to re-run: claims already in claims.json are skipped. Usage: node scripts/seed-program.cjs
const fs = require('fs'); const path = require('path'); const { Connection, Keypair, ComputeBudgetProgram } = require('@solana/web3.js'); const { AnchorProvider, Wallet } = require('@anchor-lang/core');
const { signingClient, mint } = require('../src/chain.cjs'); const { DEVNET_RPC, assertDevnet } = require('../src/config.cjs'); const P = require('../src/putup.cjs'); const { randomU48 } = require('@pm-amm/sdk');
const CLAIMS = path.join(__dirname, '..', 'claims.json');
const SEEDS = [
  { text: 'Tether holds more than $120B in US Treasury bills.', source: 'tether.io attestation, Q4 2026', end: '2026-12-30', priceBps: 6200 },
  { text: 'Solana processed more than 100 million transactions in a single day in December 2026.', source: 'Solana Explorer daily stats', end: '2026-12-31', priceBps: 4500 },
  { text: 'Bitcoin closed above $90,000 on 31 Dec 2026.', source: 'CoinGecko daily close', end: '2026-12-31', priceBps: 4000 },
];
(async () => {
  const { normalizeClaim } = await import('../../resolver/src/claim.js');
  const kp = Keypair.fromSecretKey(Uint8Array.from(JSON.parse(fs.readFileSync(path.join(__dirname, '..', '.keys', 'authority.json')))));
  const provider = new AnchorProvider(new Connection(assertDevnet(process.env.PUTUP_RPC || DEVNET_RPC), 'confirmed'), new Wallet(kp), { commitment: 'confirmed' }); const client = signingClient(provider);
  const claims = fs.existsSync(CLAIMS) ? JSON.parse(fs.readFileSync(CLAIMS)) : {}; const save = () => fs.writeFileSync(CLAIMS, JSON.stringify(claims, null, 2));
  for (const s of SEEDS) {
    const c = normalizeClaim(s.text); if (!c.ok) throw new Error(s.text + ': ' + c.reason);
    if (claims[c.id]) { console.log('skip', c.id); continue; }
    const endTs = Math.floor(new Date(s.end + 'T23:59:00Z').getTime() / 1000);
    const r = await P.createMarket(provider, { marketId: randomU48(), endTs, claimId: c.id, text: c.text, source: s.source, initialPriceBps: s.priceBps, collateralMint: mint });
    const lq = await client.sendIxs([ComputeBudgetProgram.setComputeUnitLimit({ units: 1_000_000 }), await client.ix.depositLiquidity({ signer: kp.publicKey, market: r.market, amount: 100_000_000, collateralMint: mint })]);
    claims[c.id] = { text: c.text, source: s.source, marketPda: r.market.toBase58(), createTx: r.signature, liquidityTx: lq, resolver: 'program' }; save();
    console.log('created', c.id, r.market.toBase58());
  }
  // The market the program already settled from real judges (scripts/live-program.cjs), with the judges' signed answers.
  const run = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'program-run.json')));
  const short = (sig) => 'ed25519:' + sig.slice(0, 4) + '…' + sig.slice(-4);
  claims[run.claimId] = { text: run.claim, source: run.sourceUrl, marketPda: run.marketPda, createTx: run.txs.createMarket.signature, resolver: 'program', srcHash: run.ruling.sourceHash.slice(0, 14) + '…',
    srcHashFull: run.ruling.sourceHash, nonce: run.ruling.nonce, proposeTx: run.txs.proposeRuling.signature, finalizeTx: run.txs.finalize.signature, need: 2,
    judges: run.ruling.judges.map((j) => ({ name: j.model, provider: j.provider, v: j.answer, sig: short(j.signature), sigFull: j.signature, publicKey: j.publicKey, reason: j.reason })) };
  save(); console.log('claims:', Object.keys(claims).length);
})().catch((e) => { console.error('seed failed:', e.message, e.logs ? e.logs.slice(-4).join('\n') : ''); process.exit(1); });
