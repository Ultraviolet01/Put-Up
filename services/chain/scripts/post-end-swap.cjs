'use strict';
// Checks on devnet that pm-AMM refuses a swap after the market's end time (front-running window).
// Creates a 330 s test market, waits past the end, tries a swap, records the chain's answer in post-end-swap.json.
const fs = require('fs'); const path = require('path'); const { Connection, Keypair, PublicKey } = require('@solana/web3.js'); const { AnchorProvider, Wallet } = require('@anchor-lang/core');
const { signingClient, marketNameFor } = require('../src/chain.cjs'); const { DEVNET_RPC, assertDevnet } = require('../src/config.cjs');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const kp = Keypair.fromSecretKey(Uint8Array.from(JSON.parse(fs.readFileSync(path.join(__dirname, '..', '.keys', 'authority.json')))));
(async () => {
  const { normalizeClaim } = await import('../../resolver/src/claim.js');
  const claim = normalizeClaim('The Put Up post-end swap check market closed on 5 Dec 2026 and refused later trades.'); if (!claim.ok) throw new Error(claim.reason);
  const client = signingClient(new AnchorProvider(new Connection(assertDevnet(process.env.PUTUP_RPC || DEVNET_RPC), 'confirmed'), new Wallet(kp), { commitment: 'confirmed' }));
  const c = await client.send.createMarket({ name: marketNameFor(claim.id), durationSecs: 330, initialPriceBps: 5000, depositUsdc: 10 });
  const market = new PublicKey(c.marketPda); const endTs = Number((await client.fetchMarket(market)).endTs);
  const out = { market: c.marketPda, createTx: c.signature, endsAt: new Date(endTs * 1000).toISOString() };
  const before = await client.send.swap(market, 'usdcToYes', 1_000_000, 1).then((s) => ({ ok: true, signature: s }), (e) => ({ ok: false, error: e.message.slice(0, 200) }));
  out.swapBeforeEnd = before; console.log('before end', before.ok ? 'swap accepted' : before.error);
  while (Math.floor(Date.now() / 1000) < endTs + 5) await sleep(10000);
  const after = await client.send.swap(market, 'usdcToYes', 1_000_000, 1).then((s) => ({ ok: true, signature: s }), (e) => ({ ok: false, error: e.message.slice(0, 300), logs: (e.logs || []).slice(-4) }));
  out.swapAfterEnd = after; console.log('after end ', after.ok ? 'swap ACCEPTED (front-running window open)' : 'refused: ' + after.error);
  fs.writeFileSync(path.join(__dirname, '..', 'post-end-swap.json'), JSON.stringify(out, null, 2));
})().catch((e) => { console.error('failed:', e.message); process.exit(1); });
