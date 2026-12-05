'use strict';
// Compares quoteSwap with what the program actually pays, for a $2 TRUE bet on the first seeded market.
const fs = require('fs'); const path = require('path'); const { Connection, Keypair, PublicKey } = require('@solana/web3.js'); const { AnchorProvider, Wallet } = require('@anchor-lang/core');
const { getAssociatedTokenAddressSync } = require('@solana/spl-token'); const { signingClient } = require('../src/chain.cjs'); const { quoteSwap, marketState } = require('../src/quote.cjs'); const { DEVNET_RPC } = require('../src/config.cjs');
const kp = Keypair.fromSecretKey(Uint8Array.from(JSON.parse(fs.readFileSync(path.join(__dirname, '..', '.keys', 'authority.json')))));
(async () => {
  const conn = new Connection(process.env.PUTUP_RPC || DEVNET_RPC, 'confirmed'); const client = signingClient(new AnchorProvider(conn, new Wallet(kp), { commitment: 'confirmed' }));
  const claims = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'claims.json'))); const pda = new PublicKey(Object.values(claims)[0].marketPda);
  const m = await client.fetchMarket(pda); const yesAta = getAssociatedTokenAddressSync(m.yesMint, kp.publicKey);
  const bal = async () => Number((await conn.getTokenAccountBalance(yesAta).catch(() => ({ value: { amount: '0' } }))).value.amount);
  const before = await bal(), q = quoteSwap(m, 'usdcToYes', 2_000_000); const st = marketState(m);
  const sig = await client.send.swap(pda, 'usdcToYes', 2_000_000, 1); const got = (await bal()) - before;
  console.log(JSON.stringify({ priceBefore: +st.price.toFixed(4), quotedOut: q.out, actualOut: got, diffPct: +(((q.out - got) / got) * 100).toFixed(3), sig }));
})().catch((e) => { console.error('failed:', e.message, e.logs ? e.logs.slice(-3).join('\n') : ''); process.exit(1); });
