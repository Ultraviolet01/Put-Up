'use strict';
// Creates the demo markets on devnet from our authority wallet and records their claim text in claims.json.
// Each market starts with 100 test USDC of liquidity. Safe to re-run: claims already in claims.json are skipped.
const fs = require('fs'); const path = require('path'); const { Connection, Keypair } = require('@solana/web3.js'); const { AnchorProvider, Wallet } = require('@anchor-lang/core');
const { signingClient, marketNameFor } = require('../src/chain.cjs'); const { DEVNET_RPC, assertDevnet } = require('../src/config.cjs');
const CLAIMS = path.join(__dirname, '..', 'claims-wallet.json'); // older, wallet-resolved markets; the app lists claims.json (scripts/seed-program.cjs)
const SEEDS = [
  { text: 'Tether holds more than $120B in US Treasury bills.', source: 'tether.io attestation, Q4 2026', end: '2026-12-30', priceBps: 6200 },
  { text: 'Solana processed more than 100 million transactions in a single day in December 2026.', source: 'Solana Explorer daily stats', end: '2026-12-31', priceBps: 4500 },
  { text: 'Bitcoin closed above $90,000 on 31 Dec 2026.', source: 'CoinGecko daily close', end: '2026-12-31', priceBps: 4000 },
];
(async () => {
  const R = path.join(__dirname, '..', '..', 'resolver', 'src'); const { normalizeClaim } = await import(R + '/claim.js');
  const kp = Keypair.fromSecretKey(Uint8Array.from(JSON.parse(fs.readFileSync(path.join(__dirname, '..', '.keys', 'authority.json')))));
  const client = signingClient(new AnchorProvider(new Connection(assertDevnet(process.env.PUTUP_RPC || DEVNET_RPC), 'confirmed'), new Wallet(kp), { commitment: 'confirmed' }));
  const claims = fs.existsSync(CLAIMS) ? JSON.parse(fs.readFileSync(CLAIMS)) : {};
  for (const s of SEEDS) {
    const c = normalizeClaim(s.text); if (!c.ok) throw new Error(s.text + ': ' + c.reason);
    if (claims[c.id]) { console.log('skip', c.id); continue; }
    const endTs = Math.floor(new Date(s.end + 'T23:59:00Z').getTime() / 1000);
    const r = await client.send.createMarket({ name: marketNameFor(c.id), durationSecs: endTs - Math.floor(Date.now() / 1000), initialPriceBps: s.priceBps, depositUsdc: 100 });
    claims[c.id] = { text: c.text, source: s.source, marketPda: r.marketPda, createTx: r.signature };
    fs.writeFileSync(CLAIMS, JSON.stringify(claims, null, 2)); console.log('created', c.id, r.marketPda);
  }
  // The settled demo market keeps the signed verdicts from scripts/demo.cjs so the app can show them.
  const demo = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'demo-run.json'))); const { hashSource } = await import(R + '/source.js');
  const short = (sig) => 'ed25519:' + sig.slice(0, 4) + '…' + sig.slice(-4);
  claims[demo.claimId] = { text: demo.claim, source: 'Put Up test judges (local keys)', marketPda: demo.marketPda, createTx: demo.txs.createMarket.signature, srcHash: hashSource(Buffer.from('demo source page')).slice(0, 14) + '…',
    judges: demo.resolver.verdicts.map((v, i) => ({ name: 'Judge ' + 'ABC'[i], provider: 'Provider ' + (i + 1), v: v.answer, sig: short(v.signature) })), need: 2 };
  fs.writeFileSync(CLAIMS, JSON.stringify(claims, null, 2));
  console.log('claims:', Object.keys(claims).length);
})().catch((e) => { console.error('seed failed:', e.message, e.logs ? e.logs.slice(-4).join('\n') : ''); process.exit(1); });
