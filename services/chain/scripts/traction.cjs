'use strict';
// On-chain activity of Put Up's markets on Solana devnet, counted from the chain (no keys): markets, wallets that traded,
// swaps (bets and sells) on pm-AMM, volume in test USDC, and the fees those swaps paid. Usage: node scripts/traction.cjs
const { Connection, PublicKey } = require('@solana/web3.js'); const { BorshInstructionCoder } = require('@anchor-lang/core');
const pmIdl = require('../node_modules/@pm-amm/sdk/src/idl/pm_amm.json'); const { DEVNET_RPC, PROGRAM_ID, assertDevnet } = require('../src/config.cjs');
(async () => {
  const conn = new Connection(assertDevnet(process.env.PUTUP_RPC || DEVNET_RPC), 'confirmed'); const coder = new BorshInstructionCoder(pmIdl); const PM = new PublicKey(PROGRAM_ID);
  const { Program } = require('@anchor-lang/core'); const idl = require('../src/putup-idl.json');
  const claims = await new Program(idl, { connection: conn }).account.claim.all();   // every market Put Up's program controls
  const pdas = [...new Set([...claims.map((c) => c.account.market.toBase58()), ...Object.values(require('../claims.json')).map((c) => c.marketPda).filter(Boolean)])];
  const wallets = new Set(), perMarket = []; let swaps = 0, volume = 0, deposits = 0;
  for (const pda of pdas) {
    let sigs = [], before; for (;;) { const r = await conn.getSignaturesForAddress(new PublicKey(pda), { limit: 1000, before }); sigs.push(...r); if (r.length < 1000) break; before = r[r.length - 1].signature; }
    let ms = 0, mv = 0;
    for (const s of sigs.filter((x) => !x.err)) {
      const tx = await conn.getTransaction(s.signature, { maxSupportedTransactionVersion: 0 }).catch(() => null); if (!tx) continue;
      const keys = tx.transaction.message.staticAccountKeys || tx.transaction.message.accountKeys;
      for (const ix of tx.transaction.message.compiledInstructions || tx.transaction.message.instructions) {
        if (!keys[ix.programIdIndex].equals(PM)) continue; let d; try { d = coder.decode(Buffer.from(ix.data)); } catch { continue; } if (!d) continue;
        if (d.name === 'swap') { ms++; wallets.add(keys[0].toBase58()); const dir = JSON.stringify(d.data.direction || d.data.swapDirection || ''); if (/usdcTo|usdc_to/i.test(dir)) mv += Number(d.data.amountIn || d.data.amount_in) / 1e6; }
        if (d.name === 'depositLiquidity' || d.name === 'deposit_liquidity') { deposits++; wallets.add(keys[0].toBase58()); }
      }
    }
    swaps += ms; volume += mv; perMarket.push({ pda, swaps: ms, bought: +mv.toFixed(2) });
  }
  console.log(`Put Up on Solana devnet (test USDC), counted from the chain`);
  console.log(`markets: ${pdas.length} | wallets that traded or funded: ${wallets.size} | swaps (bets and sells): ${swaps} | pool deposits: ${deposits}`);
  console.log(`volume bought: ${volume.toFixed(2)} test USDC | pm-AMM fees on it (2%): ${(volume * 0.02).toFixed(2)} | Put Up's own fee layer in the app (1.5%): ${(volume * 0.015).toFixed(2)} (app bets only)`);
  perMarket.forEach((m) => console.log(`  ${m.pda.slice(0, 8)}…  swaps ${m.swaps}  bought ${m.bought}`));
})().catch((e) => { console.error('failed:', e.message); process.exit(1); });
