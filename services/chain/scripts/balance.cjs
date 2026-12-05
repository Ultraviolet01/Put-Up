'use strict';
const fs = require('fs'); const path = require('path'); const { Connection, Keypair, LAMPORTS_PER_SOL } = require('@solana/web3.js');
const { getAssociatedTokenAddressSync } = require('@solana/spl-token'); const { mint, readClient } = require('../src/chain.cjs'); const { DEVNET_RPC, assertDevnet } = require('../src/config.cjs');
const kp = Keypair.fromSecretKey(Uint8Array.from(JSON.parse(fs.readFileSync(path.join(__dirname, '..', '.keys', 'authority.json')))));
(async () => {
  const c = new Connection(assertDevnet(process.env.PUTUP_RPC || DEVNET_RPC), 'confirmed');
  const sol = (await c.getBalance(kp.publicKey)) / LAMPORTS_PER_SOL;
  const ata = getAssociatedTokenAddressSync(mint, kp.publicKey); const t = await c.getTokenAccountBalance(ata).catch(() => null);
  console.log(kp.publicKey.toBase58(), 'SOL', sol, 'mUSDC', t ? t.value.uiAmountString : 0);
  if (process.argv[2] === 'airdrop') { const sig = await c.requestAirdrop(kp.publicKey, 1 * LAMPORTS_PER_SOL); await c.confirmTransaction(sig, 'confirmed'); console.log('airdrop ok', sig); }
})().catch((e) => { console.error('failed:', e.message.slice(0, 300)); process.exit(1); });
