'use strict';
// Funder rewards program, on LiteSVM with the real pm-AMM and Put Up's real program.
// Checks: fees split by pool share; claim any time; no fees to shares added outside a sync; withdrawing lowers what is credited;
// nobody can claim another's fees or pay out more than came in; adversarial accounts are refused; a random stress run keeps the books exact.
const test = require('node:test'); const assert = require('node:assert/strict'); const path = require('path');
const O = require('./ops.cjs'); const { h, setup, init, create, ok, errIs } = O; const { anchor, PublicKey, Keypair } = h; const BN = anchor.BN;
const ridl = require('../target/idl/putup_rewards.json'); const R = new PublicKey(ridl.address); const rp = new anchor.Program(ridl, { connection: {} });
const rpda = (...s) => PublicKey.findProgramAddressSync(s.map((x) => (typeof x === 'string' ? Buffer.from(x) : x.toBuffer())), R)[0];
const RCONFIG = rpda('config'), USDC = 1_000_000, SCALE = 10n ** 18n;
const poolPda = (m) => rpda('pool', m), funderPda = (m, o) => rpda('funder', m, o), lpPos = (m, o) => h.pm.deriveLpPosition(h.PM_AMM, m, o);

async function world() {
  const s = setup(); ok(await init(s, [s.A, s.G])); h.svmAdd = null;
  s.svm.addProgramFromFile(require('@solana/kit').address(R.toBase58()), path.join(__dirname, '../target/deploy/putup_rewards.so'));
  const { r, market } = await create(s, 'feedfeedfeedfeed', { endIn: 7200 }); ok(r);
  const ctx = h.pmCtx(s.mint), mauth = h.mauthPda(market), yes = h.pm.deriveYesMint(h.PM_AMM, market), no = h.pm.deriveNoMint(h.PM_AMM, market);
  ok(h.send(s.svm, s.admin, [await rp.methods.initialize(100, 50).accountsStrict({ admin: s.admin.publicKey, config: RCONFIG, mint: s.mint, systemProgram: h.SystemProgram.programId }).instruction()]));
  ok(h.send(s.svm, s.admin, [h.ataIx(s.admin.publicKey, s.mint, mauth), h.ataIx(s.admin.publicKey, s.mint, h.pm.PROTOCOL_DAO), h.ataIx(s.admin.publicKey, s.mint, RCONFIG), h.ataIx(s.admin.publicKey, s.mint, poolPda(market))]));
  const people = h.fund(s.svm, 8);
  for (const w of people) ok(h.send(s.svm, s.admin, [h.ataIx(s.admin.publicKey, s.mint, w.publicKey), h.ataIx(s.admin.publicKey, yes, w.publicKey), h.ataIx(s.admin.publicKey, no, w.publicKey), h.mintToIx(s.mint, h.ata(s.mint, w.publicKey), s.admin.publicKey, 100_000n * BigInt(USDC))]));
  const usdc = (o) => h.tokenAmount(s.svm, h.ata(s.mint, o.publicKey || o));
  const deposit = async (w, amt) => h.send(s.svm, w, [await h.pm.buildDepositLiquidity(ctx, { signer: w.publicKey, market, amount: amt, collateralMint: s.mint })]);
  const withdraw = async (w, shares) => h.send(s.svm, w, [await h.pm.buildWithdrawLiquidity(ctx, { signer: w.publicKey, market, sharesToBurn: shares, collateralMint: s.mint })]);
  const syncIx = (payer, owner, o = {}) => rp.methods.sync(owner).accountsStrict({ payer: payer.publicKey, market: o.market || market, pool: poolPda(o.market || market), funder: funderPda(o.market || market, owner), lpPosition: o.lp || lpPos(o.market || market, owner), systemProgram: h.SystemProgram.programId }).instruction();
  const sync = async (payer, owner, o) => h.send(s.svm, payer, [await syncIx(payer, owner, o)]);
  const feeIx = (w, stake, o = {}) => rp.methods.payFee(new BN(stake)).accountsStrict({ bettor: w.publicKey, config: RCONFIG, market: o.market || market, pool: poolPda(o.market || market), bettorToken: h.ata(s.mint, w.publicKey), vault: o.vault || h.ata(s.mint, poolPda(market)), treasury: o.treasury || h.ata(s.mint, RCONFIG), tokenProgram: h.TOKEN_PROGRAM_ID, systemProgram: h.SystemProgram.programId }).instruction();
  const bet = async (w, stake, dir = 'usdcToYes') => h.send(s.svm, w, [await feeIx(w, stake), await h.pm.buildSwap(ctx, { signer: w.publicKey, market, direction: dir, amountIn: stake, minOutput: 1, creatorAuthority: mauth, collateralMint: s.mint })]);
  const claimIx = (w, o = {}) => rp.methods.claim().accountsStrict({ owner: w.publicKey, config: RCONFIG, market, pool: poolPda(market), funder: funderPda(market, w.publicKey), lpPosition: o.lp || lpPos(market, w.publicKey), vault: o.vault || h.ata(s.mint, poolPda(market)), ownerToken: o.to || h.ata(s.mint, w.publicKey), tokenProgram: h.TOKEN_PROGRAM_ID, systemProgram: h.SystemProgram.programId }).instruction();
  const claim = async (w, o) => h.send(s.svm, w, [await claimIx(w, o)]);
  const pool = () => rp.coder.accounts.decode('pool', h.data(s.svm, poolPda(market)));
  const funder = (o) => { const a = s.svm.getAccount(require('@solana/kit').address(funderPda(market, o).toBase58())); return a.exists ? rp.coder.accounts.decode('funder', Buffer.from(a.data)) : null; };
  const lpShares = (o) => { const a = s.svm.getAccount(require('@solana/kit').address(lpPos(market, o).toBase58())); return a.exists ? BigInt(Buffer.from(a.data).readBigUInt64LE(72)) + (BigInt(Buffer.from(a.data).readBigUInt64LE(80)) << 64n) : 0n; };
  // What the dashboard shows: owed + earned since the last sync, at min(recorded, current) shares. Same math as the program.
  const pending = (o) => { const f = funder(o); if (!f) return 0n; const p = pool(); const eff = [BigInt(f.shares.toString()), lpShares(o) >> 32n].reduce((a, b) => (a < b ? a : b));
    return BigInt(f.owed.toString()) + eff * (BigInt(p.acc.toString()) - BigInt(f.lastAcc.toString())) / SCALE; };
  const vaultBal = () => h.tokenAmount(s.svm, h.ata(s.mint, poolPda(market)));
  const treasury = () => h.tokenAmount(s.svm, h.ata(s.mint, RCONFIG));
  return { s, market, people, usdc, deposit, withdraw, sync, syncIx, feeIx, bet, claim, claimIx, pool, funder, lpShares, pending, vaultBal, treasury, ctx };
}

test('fees split by pool share, show at once, claim any time, and pay exactly', async () => {
  const w = await world(); const [lp1, lp2, lp3, bettor] = w.people;
  ok(await w.deposit(lp3, 3000 * USDC)); // lp3 funds the pool but never syncs: earns nothing
  ok(await w.bet(bettor, 10 * USDC)); // no recorded funders yet, so the whole fee goes to the treasury
  assert.equal(w.treasury(), 150_000n, 'with no funders recorded, the funder fee goes to the treasury too');
  ok(await w.deposit(lp1, 1000 * USDC)); ok(await w.deposit(lp2, 500 * USDC)); ok(await w.sync(lp1, lp1.publicKey)); ok(await w.sync(lp2, lp2.publicKey));
  const t0 = w.treasury(); const u0 = w.usdc(bettor);
  ok(await w.bet(bettor, 100 * USDC));
  assert.equal(w.usdc(bettor), u0 - 100n * BigInt(USDC) - 1_500_000n, 'the bettor paid the stake plus 1% to funders and 0.5% to Put Up');
  assert.equal(w.treasury() - t0, 500_000n, '0.5% to the treasury'); assert.equal(w.vaultBal(), 1_000_000n, '1% into the funders\' vault');
  const p1 = w.pending(lp1.publicKey), p2 = w.pending(lp2.publicKey);
  console.log(`# after one $100 bet: lp1 (1000 USDC) sees ${Number(p1) / USDC}, lp2 (500 USDC) sees ${Number(p2) / USDC}, lp3 (not synced) ${Number(w.pending(lp3.publicKey))}`);
  assert.ok(p1 + p2 <= 1_000_000n && p1 + p2 >= 999_990n, 'the two recorded funders share the whole 1 USDC (to within rounding dust)');
  assert.ok(Math.abs(Number(p1) / Number(p2) - 2) < 0.01, 'split 2:1 like their pool shares');
  const b1 = w.usdc(lp1); ok(await w.claim(lp1)); assert.equal(w.usdc(lp1) - b1, p1, 'claim pays exactly what the dashboard showed');
  errIs(await w.claim(lp1), 'NothingToClaim');
  ok(await w.bet(bettor, 50 * USDC, 'usdcToNo'));
  const b2 = w.usdc(lp2), want2 = w.pending(lp2.publicKey); ok(await w.claim(lp2)); assert.equal(w.usdc(lp2) - b2, want2, 'lp2 claims both bets\' fees in one go');
  assert.equal(w.pool().paid.toString(), String(p1 + want2), 'the pool records what it paid');
  assert.ok(w.vaultBal() >= w.pending(lp1.publicKey), 'what is still owed is in the vault');
});

test('shares added outside a sync earn nothing extra; a withdrawal lowers what is credited', async () => {
  const w = await world(); const [lp1, lp2, , bettor] = w.people;
  ok(await w.deposit(lp1, 1000 * USDC)); ok(await w.sync(lp1, lp1.publicKey)); ok(await w.deposit(lp2, 1000 * USDC)); ok(await w.sync(lp2, lp2.publicKey));
  ok(await w.deposit(lp1, 9000 * USDC)); // lp1 adds 9x more without syncing
  ok(await w.bet(bettor, 100 * USDC));
  const a = w.pending(lp1.publicKey), b = w.pending(lp2.publicKey);
  assert.ok(Math.abs(Number(a) - Number(b)) <= 2, `unsynced extra shares earned nothing: ${a} vs ${b}`);
  ok(await w.sync(lp1, lp1.publicKey)); ok(await w.bet(bettor, 100 * USDC));
  const a2 = w.pending(lp1.publicKey) - a, b2 = w.pending(lp2.publicKey) - b; assert.ok(Math.abs(Number(a2) / Number(b2) - 10) < 0.05, 'after syncing, the new shares count (10:1)');
  // lp2 withdraws everything the way the app does it (sync, then the pm-AMM withdrawal, in one transaction); then a bet lands.
  const sh = w.lpShares(lp2.publicKey), before = w.pending(lp2.publicKey);
  ok(h.send(w.s.svm, lp2, [await w.syncIx(lp2, lp2.publicKey), await h.pm.buildWithdrawLiquidity(w.ctx, { signer: lp2.publicKey, market: w.market, sharesToBurn: sh.toString(), collateralMint: w.s.mint })]));
  assert.equal(w.pending(lp2.publicKey), before, 'withdrawing through the app keeps what was earned');
  ok(await w.bet(bettor, 100 * USDC)); assert.equal(w.pending(lp2.publicKey), before, 'no fees on shares that are gone');
  const c = w.usdc(lp2); ok(await w.claim(lp2)); assert.equal(w.usdc(lp2) - c, before, 'what lp2 earned while in is still claimable after leaving');
});

test('adversarial: other people\'s positions, fake vaults, someone else\'s fees, non-markets, the treasury', async () => {
  const w = await world(); const [lp1, thief, , bettor] = w.people; const { s } = w;
  ok(await w.deposit(lp1, 1000 * USDC)); ok(await w.sync(lp1, lp1.publicKey)); ok(await w.bet(bettor, 100 * USDC));
  errIs(await w.sync(thief, thief.publicKey, { lp: lpPos(w.market, lp1.publicKey) }), 'WrongLpPosition'); // claim lp1's shares as yours
  errIs(await w.claim(thief, { lp: lpPos(w.market, lp1.publicKey) }), 'WrongLpPosition');
  errIs(await w.claim(lp1, { to: h.ata(s.mint, thief.publicKey) }), 'WrongTokenAccount'); // pay to an account lp1 doesn't own
  const fake = Keypair.generate(); ok(h.send(s.svm, s.admin, [h.ataIx(s.admin.publicKey, s.mint, fake.publicKey)]));
  errIs(await w.claim(lp1, { vault: h.ata(s.mint, fake.publicKey) }), 'WrongTokenAccount'); // a vault that isn't the pool's
  errIs(h.send(s.svm, bettor, [await w.feeIx(bettor, 100 * USDC, { vault: h.ata(s.mint, thief.publicKey) })]), 'WrongTokenAccount'); // fee into a thief's account
  errIs(h.send(s.svm, bettor, [await w.feeIx(bettor, 100 * USDC, { treasury: h.ata(s.mint, thief.publicKey) })]), 'WrongTokenAccount');
  errIs(h.send(s.svm, bettor, [await w.feeIx(bettor, 0)]), 'BadAmount');
  const notMarket = h.ata(s.mint, bettor.publicKey);
  assert.ok(h.failed(h.send(s.svm, bettor, [await w.feeIx(bettor, USDC, { market: notMarket })])), 'a token account is not a market');
  errIs(h.send(s.svm, thief, [await rp.methods.withdrawTreasury(new BN(1)).accountsStrict({ admin: thief.publicKey, config: RCONFIG, treasury: h.ata(s.mint, RCONFIG), destination: h.ata(s.mint, thief.publicKey), tokenProgram: h.TOKEN_PROGRAM_ID }).instruction()]), 'ConstraintHasOne');
  const t = w.treasury();
  ok(h.send(s.svm, s.admin, [h.ataIx(s.admin.publicKey, s.mint, s.admin.publicKey)]));
  ok(h.send(s.svm, s.admin, [await rp.methods.withdrawTreasury(new BN(t.toString())).accountsStrict({ admin: s.admin.publicKey, config: RCONFIG, treasury: h.ata(s.mint, RCONFIG), destination: h.ata(s.mint, s.admin.publicKey), tokenProgram: h.TOKEN_PROGRAM_ID }).instruction()]));
  assert.equal(w.treasury(), 0n, 'the admin moved the platform fees');
  assert.equal(w.vaultBal(), 1_000_000n, 'the admin cannot touch the funders\' vault (no instruction for it)');
  assert.ok(h.failed(h.send(s.svm, thief, [await rp.methods.initialize(500, 200).accountsStrict({ admin: thief.publicKey, config: RCONFIG, mint: s.mint, systemProgram: h.SystemProgram.programId }).instruction()])), 'nobody can re-initialize the config');
});

test('stress: random deposits, withdrawals, syncs, bets and claims keep the books exact', { timeout: 900_000 }, async () => {
  const w = await world(); const lps = w.people.slice(0, 5), bettors = w.people.slice(5); let seed = +(process.env.REWARDS_SEED || 7);
  const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648); const pick = (a) => a[Math.floor(rnd() * a.length)];
  const N = +(process.env.REWARDS_STEPS || 300); const counts = {}; let feesIn = 0n, claimedOut = 0n;
  ok(await w.deposit(lps[0], 5000 * USDC)); ok(await w.sync(lps[0], lps[0].publicKey)); const errs = {};
  for (let i = 0; i < N; i++) {
    const k = rnd(), lp = pick(lps); let r, kind;
    if (k < 0.15) { kind = 'deposit'; r = await w.deposit(lp, Math.floor(1 + rnd() * 2000) * USDC); }
    else if (k < 0.25) { const sh = w.lpShares(lp.publicKey); if (sh === 0n || lp === lps[0]) continue; const burn = (sh * BigInt(Math.floor(1 + rnd() * 100)) / 100n).toString();
      if (rnd() < 0.5) { kind = 'withdraw-in-app'; r = h.send(w.s.svm, lp, [await w.syncIx(lp, lp.publicKey), await h.pm.buildWithdrawLiquidity(w.ctx, { signer: lp.publicKey, market: w.market, sharesToBurn: burn, collateralMint: w.s.mint })]); }
      else { kind = 'withdraw-outside'; r = await w.withdraw(lp, burn); } }
    else if (k < 0.45) { kind = 'sync'; r = await w.sync(pick(w.people), lp.publicKey); }
    else if (k < 0.85) { kind = 'bet'; const stake = Math.floor(1 + rnd() * 40) * USDC, v0 = w.vaultBal(); r = await w.bet(pick(bettors), stake, rnd() < 0.5 ? 'usdcToYes' : 'usdcToNo'); if (!h.failed(r)) feesIn += w.vaultBal() - v0; }
    else { kind = 'claim'; const u = w.usdc(lp.publicKey), want = w.pending(lp.publicKey); r = await w.claim(lp); if (!h.failed(r)) { const got = w.usdc(lp.publicKey) - u; assert.equal(got, want, `step ${i}: claim paid what the dashboard showed`); claimedOut += got; } else if (want > 0n) assert.fail(`step ${i}: claim failed with ${want} pending: ${h.errName(r)}`); }
    if (process.env.TRACE) console.log('# step', i, kind, h.failed(r) ? h.errName(r) : 'ok', 'pool L', (()=>{ const m = h.pmCtx(w.s.mint).program.coder.accounts.decode('market', h.data(w.s.svm, w.market)); return m.totalLpShares.toString().slice(0,6) + 'e' + (m.totalLpShares.toString().length-1) + ' resY ' + m.reserveYes.toString().length + ' resN ' + m.reserveNo.toString().length + ' vault ' + h.tokenAmount(w.s.svm, h.pm.deriveMarketVault(h.PM_AMM, w.market)); })());
    if (h.failed(r)) { const e = kind + ':' + (h.errName(r) || 'other'); errs[e] = (errs[e] || 0) + 1; }
    counts[kind + (h.failed(r) ? ':refused' : '')] = (counts[kind + (h.failed(r) ? ':refused' : '')] || 0) + 1;
    const p = w.pool(); const owedAll = lps.reduce((a, o) => a + w.pending(o.publicKey), 0n);
    assert.equal(BigInt(p.fees.toString()), feesIn, `step ${i}: pool counts every fee`); assert.equal(BigInt(p.paid.toString()), claimedOut, `step ${i}: pool counts every payout`);
    assert.equal(w.vaultBal(), feesIn - claimedOut, `step ${i}: vault = fees in - claims out`);
    assert.ok(owedAll + BigInt(p.unassigned.toString()) <= w.vaultBal(), `step ${i}: everything owed (${owedAll}) plus forfeited fees is covered by the vault (${w.vaultBal()})`);
  }
  for (const lp of lps) ok(await w.sync(lp, lp.publicKey));
  if (w.pool().total.toString() !== '0') { const v0 = w.vaultBal(); const rb = await w.bet(bettors[0], USDC); if (!h.failed(rb)) feesIn += w.vaultBal() - v0; } // shares out forfeited fees
  for (const lp of lps) { const want = w.pending(lp.publicKey); if (want > 0n) { const u = w.usdc(lp.publicKey); ok(await w.claim(lp)); claimedOut += w.usdc(lp.publicKey) - u; } }
  const un = BigInt(w.pool().unassigned.toString());
  console.log(`# ${N} steps ${JSON.stringify(counts)}; fees in ${Number(feesIn) / USDC} USDC, claimed ${Number(claimedOut) / USDC} USDC, left in vault ${Number(w.vaultBal())} micro-USDC (unassigned ${un}); refusals ${JSON.stringify(errs)}`);
  assert.equal(w.vaultBal(), feesIn - claimedOut); assert.ok(w.vaultBal() - un < 1000n, 'after everyone syncs and claims, under 0.001 USDC of rounding dust is left');
});
