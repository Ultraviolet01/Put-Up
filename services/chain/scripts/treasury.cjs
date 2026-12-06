'use strict';
// Put Up's treasury (the 0.5% platform fee in the funder rewards program): balance, admin, pending handover. No keys needed.
// Usage: node scripts/treasury.cjs
const { Connection, PublicKey } = require('@solana/web3.js'); const { Program } = require('@anchor-lang/core');
const { getAssociatedTokenAddressSync } = require('@solana/spl-token');
const { DEVNET_RPC, USDC_MINT, assertDevnet } = require('../src/config.cjs'); const idl = require('../src/rewards-idl.json');
(async () => {
  const conn = new Connection(assertDevnet(process.env.PUTUP_RPC || DEVNET_RPC), 'confirmed'); const p = new Program(idl, { connection: conn });
  const R = new PublicKey(idl.address), pda = (s) => PublicKey.findProgramAddressSync([Buffer.from(s)], R)[0], config = pda('config');
  const treasury = getAssociatedTokenAddressSync(new PublicKey(USDC_MINT), config, true);
  const c = await p.account.config.fetch(config), h = await p.account.handover.fetch(pda('handover')).catch(() => null), b = await conn.getTokenAccountBalance(treasury).catch(() => null);
  const pa = await conn.getParsedAccountInfo(R), pd = pa.value && pa.value.data.parsed && pa.value.data.parsed.info.programData, pdi = pd ? await conn.getParsedAccountInfo(new PublicKey(pd)) : null;
  const auth = pdi && pdi.value.data.parsed.info.authority;
  console.log(auth ? `program ${R.toBase58()} is UPGRADEABLE by ${auth}` : `program ${R.toBase58()} is immutable: no upgrade authority, its code can never change`);
  console.log(`treasury ${treasury.toBase58()}: ${b ? b.value.uiAmountString : 0} test USDC`);
  console.log(`admin ${c.admin.toBase58()} (only this key can collect it; funder vaults are out of its reach)`);
  console.log(h && !h.pending.equals(PublicKey.default) ? `handover pending to ${h.pending.toBase58()}, acceptable from ${new Date((Number(h.at) + 60) * 1000).toISOString()}` : 'no handover pending');
})().catch((e) => { console.error(e.message); process.exit(1); });
