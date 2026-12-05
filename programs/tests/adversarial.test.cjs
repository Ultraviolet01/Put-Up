'use strict';
// Attacks on the program, each one expected to be refused (or, where noted, documented as allowed and why).
const test = require('node:test'); const assert = require('node:assert/strict');
const O = require('./ops.cjs'); const { h, BN, setup, init, create, propose, proposeIx, finalize, dispute, ok, errIs, fails } = O; const { program, CONFIG } = h;
const { Ed25519Program, TransactionInstruction } = require('@solana/web3.js');
async function ended(s, id = 'a1a1a1a1a1a1a1a1') { const { market } = await create(s, id); h.setTime(s.svm, h.readMarket(s.svm, market).endTs + 1); return market; }

test('a signature whose key or message lives in another instruction is refused, even though the precompile accepted it', async () => {
  const s = setup(); ok(await init(s)); const id = 'b1b1b1b1b1b1b1b1', market = await ended(s, id);
  const msg = h.verdictMessage(id, O.HASH, '00112233aabbccdd', true);
  const real = h.sigIx(s.G, msg); // instruction 2 in the transaction (after compute budget and this crafted one)
  // A crafted ed25519 instruction: one signature whose key, signature and message are read from instruction 2.
  const off = { sig: 16 + 32, pk: 16, msg: 16 + 32 + 64 }; const d = Buffer.alloc(16); d[0] = 1;
  [off.sig, 2, off.pk, 2, off.msg, msg.length, 2].forEach((v, i) => d.writeUInt16LE(v, 2 + i * 2));
  const crafted = new TransactionInstruction({ programId: Ed25519Program.programId, keys: [], data: d });
  const r = h.send(s.svm, s.runner, [crafted, real, h.sigIx(s.A, msg), await proposeIx(s, market)]);
  errIs(r, 'BadSignatureInstruction');
});

test('one judge signing twice counts once; an extra signature over another message does not help', async () => {
  const s = setup(); ok(await init(s)); const id = 'c1c1c1c1c1c1c1c1', market = await ended(s, id);
  errIs(await propose(s, market, id, [s.A, s.A, s.A]), 'NotEnoughJudges');
  const other = h.verdictMessage(id, O.HASH, '00112233aabbccdd', false);
  const r = h.send(s.svm, s.runner, [h.sigIx(s.A, h.verdictMessage(id, O.HASH, '00112233aabbccdd', true)), h.sigIx(s.G, other), await proposeIx(s, market)]); errIs(r, 'NotEnoughJudges');
});

test('signatures placed after the ruling instruction still count (documented: order does not matter, each is verified by the runtime)', async () => {
  const s = setup(); ok(await init(s)); const id = 'd1d1d1d1d1d1d1d1', market = await ended(s, id); const msg = h.verdictMessage(id, O.HASH, '00112233aabbccdd', true);
  ok(h.send(s.svm, s.runner, [await proposeIx(s, market), h.sigIx(s.A, msg), h.sigIx(s.G, msg)]));
});

test('a forged signature makes the whole transaction fail', async () => {
  const s = setup(); ok(await init(s)); const id = 'e1e1e1e1e1e1e1e1', market = await ended(s, id); const msg = h.verdictMessage(id, O.HASH, '00112233aabbccdd', true);
  const forged = Ed25519Program.createInstructionWithPublicKey({ publicKey: s.G.pub, message: msg, signature: Buffer.alloc(64, 7) });
  fails(h.send(s.svm, s.runner, [h.sigIx(s.A, msg), forged, await proposeIx(s, market)]));
  assert.ok('open' in h.readClaim(s.svm, market).state);
});

test('a claim cannot be used with another market, and a non-pm-AMM account is not a market', async () => {
  const s = setup(); ok(await init(s)); const A = await ended(s, 'f1f1f1f1f1f1f1f1'); const { market: B } = await create(s, 'f2f2f2f2f2f2f2f2');
  const msg = h.verdictMessage('f1f1f1f1f1f1f1f1', O.HASH, '00112233aabbccdd', true);
  errIs(h.send(s.svm, s.runner, [h.sigIx(s.A, msg), h.sigIx(s.G, msg), await proposeIx(s, B, { claim: h.claimPda(A) })]), 'ConstraintSeeds');
  // Copy a real market's bytes into an account owned by the system program at another address: no claim exists for it.
  const fake = h.Keypair.generate().publicKey; const data = h.data(s.svm, A);
  s.svm.setAccount({ address: require('@solana/kit').address(fake.toBase58()), data: new Uint8Array(data), executable: false, lamports: 10n ** 9n, programAddress: require('@solana/kit').address('11111111111111111111111111111111'), space: BigInt(data.length) });
  fails(h.send(s.svm, s.runner, [h.sigIx(s.A, msg), h.sigIx(s.G, msg), await proposeIx(s, fake)]));
});

test('every step refuses to run twice or out of order', async () => {
  const s = setup(); ok(await init(s)); const id = 'a2a2a2a2a2a2a2a2', market = await ended(s, id); const who = { proposer: s.runner.publicKey, disputer: s.disputer.publicKey };
  errIs(await finalize(s, market, who), 'WrongState'); errIs(await dispute(s, market), 'WrongState');           // nothing proposed yet
  ok(await propose(s, market, id, [s.A, s.G]));
  errIs(await propose(s, market, id, [s.A, s.G], { nonce: 'ffffffffffffffff' }), 'WrongState');              // a second first-ruling
  ok(await dispute(s, market)); errIs(await dispute(s, market), 'WrongState');                                  // only one dispute
  ok(await propose(s, market, id, [s.A, s.G, s.A2], { nonce: 'ffffffffffffffff' }));
  errIs(await propose(s, market, id, [s.A, s.G, s.A2], { nonce: 'eeeeeeeeeeeeeeee' }), 'WrongState');          // only one re-ruling
  ok(await finalize(s, market, who)); errIs(await finalize(s, market, who), 'WrongState'); errIs(await dispute(s, market), 'WrongState');
});

test('input limits: source length, hash and nonce format, judge count, reused market id', async () => {
  const s = setup(); ok(await init(s));
  errIs((await create(s, 'a3a3a3a3a3a3a3a3', { source: 'x'.repeat(201) })).r, 'BadClaimText');
  const id = 'a4a4a4a4a4a4a4a4', market = await ended(s, id);
  for (const o of [{ hash: 'sha256:' + 'AB'.repeat(32) }, { hash: 'md5:' + 'ab'.repeat(32) }, { nonce: '00112233AABBCCDD' }, { nonce: '0011' }]) errIs(await propose(s, market, id, [s.A, s.G], o), 'BadVerdictFields');
  const s2 = setup(); const four = ['a', 'g', 'o', 'x'].map((v) => h.judge('vendor-' + v)); ok(await init(s2, four.slice(0, 3)));
  const s3 = setup(); errIs(await init(s3, four), 'BadJudges');   // 4 judges could never all re-sign in one transaction
  const c = await create(s, 'a5a5a5a5a5a5a5a5', { marketId: 4242 }); ok(c.r); fails((await create(s, 'a6a6a6a6a6a6a6a6', { marketId: 4242 })).r);
});

test('the largest allowed re-ruling (every one of 3 judges) fits in one transaction and settles', async () => {
  const s = setup(); ok(await init(s)); const id = 'b3b3b3b3b3b3b3b3', market = await ended(s, id);
  ok(await propose(s, market, id, [s.A, s.G])); ok(await dispute(s, market)); ok(await propose(s, market, id, [s.A, s.G, s.A2], { nonce: 'ffffffffffffffff', answer: false }));
  ok(await finalize(s, market, { proposer: s.runner.publicKey, disputer: s.disputer.publicKey })); assert.equal(h.readMarket(s.svm, market).winningSide, 2);
});

test('a judge change during a dispute: the re-ruling needs the new judges, old signatures no longer count', async () => {
  const s = setup(); ok(await init(s, [s.A, s.G])); const id = 'a7a7a7a7a7a7a7a7', market = await ended(s, id);
  ok(await propose(s, market, id, [s.A, s.G])); ok(await dispute(s, market));
  const N = [h.judge('anthropic'), h.judge('google')];
  ok(h.send(s.svm, s.admin, [await program.methods.proposeJudges(N.map((j) => j.arg)).accountsStrict({ admin: s.admin.publicKey, config: CONFIG }).instruction()]));
  h.setTime(s.svm, h.now(s.svm) + 61); ok(h.send(s.svm, s.runner, [await program.methods.applyJudges().accountsStrict({ config: CONFIG }).instruction()]));
  errIs(await propose(s, market, id, [s.A, s.G], { nonce: 'ffffffffffffffff' }), 'NotEnoughJudges');
  ok(await propose(s, market, id, N, { nonce: 'ffffffffffffffff', answer: false }));
});

test('creator fees: another market\'s fee account cannot be drained into this creator', async () => {
  const s = setup(); ok(await init(s)); const { market: M1 } = await create(s, 'a8a8a8a8a8a8a8a8', { signer: s.stranger }); const { market: M2 } = await create(s, 'a9a9a9a9a9a9a9a9');
  ok(h.send(s.svm, s.admin, [h.ataIx(s.admin.publicKey, s.mint, h.mauthPda(M2)), h.ataIx(s.admin.publicKey, s.mint, s.stranger.publicKey)]));
  const ix = await program.methods.claimCreatorFees().accountsStrict({ market: M1, claimText: h.textPda(M1), authority: h.mauthPda(M1), feeAccount: h.ata(s.mint, h.mauthPda(M2)), creatorAccount: h.ata(s.mint, s.stranger.publicKey), tokenProgram: h.TOKEN_PROGRAM_ID }).instruction();
  errIs(h.send(s.svm, s.runner, [ix]), 'WrongPayee');
});

test('documented: two markets with the same claim text share rulings (signatures bind the claim id, not the market)', async () => {
  const s = setup(); ok(await init(s)); const id = 'b2b2b2b2b2b2b2b2';
  const { market: A } = await create(s, id); const { market: B } = await create(s, id); h.setTime(s.svm, h.readMarket(s.svm, B).endTs + 1);
  ok(await propose(s, A, id, [s.A, s.G])); ok(await propose(s, B, id, [s.A, s.G]));   // the same signatures settle both
});
