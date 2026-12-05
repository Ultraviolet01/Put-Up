'use strict';
// Full lifecycle on a local chain with the real pm-AMM program. Each test states one property.
const test = require('node:test'); const assert = require('node:assert/strict');
const h = require('./helpers.cjs'); const { anchor, program, CONFIG, AUTHORITY } = h; const BN = anchor.BN;
const HASH = 'sha256:' + 'ab'.repeat(32);

function setup() {
  const svm = h.chain(); const [admin, stranger, disputer, runner] = h.fund(svm, 4);
  const A = h.judge('anthropic'), G = h.judge('google'), A2 = h.judge('anthropic');
  return { svm, admin, stranger, disputer, runner, A, G, A2, mint: h.makeMint(svm, admin) };
}
async function init(s, judges = [s.A, s.G, s.A2]) {
  const ix = await program.methods.initialize(judges.map((j) => j.arg), new BN(60), new BN(60), new BN(h.LAMPORTS_PER_SOL / 10))
    .accountsStrict({ admin: s.admin.publicKey, config: CONFIG, authority: AUTHORITY, systemProgram: h.SystemProgram.programId }).instruction();
  return h.send(s.svm, s.admin, [ix]);
}
const TEXT = 'Bitcoin closed above $90,000 on 31 Dec 2026.', SOURCE = 'https://www.coingecko.com/en/coins/bitcoin';
async function create(s, claimId, endIn = 600, signer = s.admin, text = TEXT) {
  const marketId = Math.floor(Math.random() * 2 ** 40); const acc = h.marketAccounts(marketId, s.mint);
  const ix = await program.methods.createMarket(new BN(marketId), new BN(h.now(s.svm) + endIn), claimId, 5000, new BN(h.LAMPORTS_PER_SOL / 20), text, SOURCE)
    .accountsStrict({ creator: signer.publicKey, config: CONFIG, authority: AUTHORITY, claim: h.claimPda(acc.market), claimText: h.textPda(acc.market), ...acc }).instruction();
  return { r: h.send(s.svm, signer, [ix]), market: acc.market };
}
async function propose(s, market, claimId, signers, { answer = true, nonce = '00112233aabbccdd', msgAnswer = answer, payer = s.runner } = {}) {
  const msg = h.verdictMessage(claimId, HASH, nonce, msgAnswer);
  const ix = await program.methods.proposeRuling(HASH, nonce, answer)
    .accountsStrict({ proposer: payer.publicKey, config: CONFIG, authority: AUTHORITY, claim: h.claimPda(market), market, instructions: h.SYSVAR_INSTRUCTIONS_PUBKEY }).instruction();
  return h.send(s.svm, payer, [...signers.map((j) => h.sigIx(j, msg)), ix]);
}
async function finalize(s, market, { proposer, disputer }) {
  const ix = await program.methods.finalize().accountsStrict({ config: CONFIG, authority: AUTHORITY, claim: h.claimPda(market), market, proposer, disputer, pmAmmProgram: h.PM_AMM }).instruction();
  return h.send(s.svm, s.runner, [ix]);
}
async function dispute(s, market) {
  const ix = await program.methods.dispute().accountsStrict({ disputer: s.disputer.publicKey, config: CONFIG, claim: h.claimPda(market), systemProgram: h.SystemProgram.programId }).instruction();
  return h.send(s.svm, s.disputer, [ix]);
}
const ok = (r) => assert.ok(!h.failed(r), h.logs(r).split('\n').slice(-6).join('\n'));
const errIs = (r, name) => assert.equal(h.errName(r), name, h.logs(r).split('\n').slice(-4).join('\n'));

test('the market is created on pm-AMM with our program as its authority, so no wallet can resolve it', async () => {
  const s = setup(); ok(await init(s));
  const { r, market } = await create(s, '3ce9317f31388d3e'); ok(r);
  const m = h.readMarket(s.svm, market); assert.ok(m.authority.equals(AUTHORITY)); assert.equal(m.resolved, false);
  h.setTime(s.svm, m.endTs + 1);
  // The admin's own key tries pm-AMM's resolve directly: refused, because the authority is the program.
  const direct = await h.pm.buildResolveMarket({ program: new anchor.Program(require('../../services/chain/node_modules/@pm-amm/sdk/src/idl/pm_amm.json'), { connection: {} }) }, { signer: s.admin.publicKey, market, side: 'yes' });
  const rr = h.send(s.svm, s.admin, [direct]); assert.ok(h.failed(rr), 'the admin key must not resolve'); assert.match(h.logs(rr), /GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y failed/);
  assert.equal(h.readMarket(s.svm, market).resolved, false);
});

test('anyone can create a market; its text and source are stored on chain; bad input is refused', async () => {
  const s = setup(); ok(await init(s));
  const { r, market } = await create(s, '3ce9317f31388d3e', 600, s.stranger); ok(r);
  const t = h.readText(s.svm, market); assert.equal(t.text, TEXT); assert.equal(t.source, SOURCE); assert.ok(t.creator.equals(s.stranger.publicKey));
  assert.ok(h.readMarket(s.svm, market).authority.equals(AUTHORITY));                       // still the program, not the creator
  errIs((await create(s, 'not-hex-at-all!!')).r, 'BadClaimId');
  errIs((await create(s, '3ce9317f31388d3f', 600, s.admin, 'too short')).r, 'BadClaimText');
  errIs((await create(s, '3ce9317f31388d40', 600, s.admin, 'x'.repeat(281))).r, 'BadClaimText');
  errIs((await create(s, '3ce9317f31388d41', -10)).r, 'BadClaimText');                      // end time already passed
});

test('a ruling needs 2 registered judges from 2 vendors, signing this exact verdict, after the end time', async () => {
  const s = setup(); ok(await init(s)); const id = '1111222233334444'; const { r, market } = await create(s, id); ok(r);
  errIs(await propose(s, market, id, [s.A, s.G]), 'MarketNotEnded');
  h.setTime(s.svm, h.readMarket(s.svm, market).endTs + 1);
  errIs(await propose(s, market, id, [s.A]), 'NotEnoughJudges');                                  // one judge
  errIs(await propose(s, market, id, [s.A, s.A2]), 'NotEnoughJudges');                            // two judges, one vendor
  errIs(await propose(s, market, id, [s.A, s.G], { msgAnswer: false }), 'NotEnoughJudges');      // they signed FALSE, ruling says TRUE
  errIs(await propose(s, market, id, [s.A, h.judge('google')]), 'NotEnoughJudges');              // an unregistered key
  errIs(await propose(s, market, '2222222233334444', [s.A, s.G]), 'NotEnoughJudges');            // signed for another claim
  ok(await propose(s, market, id, [s.A, s.G]));
  const c = h.readClaim(s.svm, market); assert.ok('proposed' in c.state); assert.equal(c.answer, true);
});

test('undisputed: finalize waits for the window, then resolves YES on pm-AMM', async () => {
  const s = setup(); ok(await init(s)); const id = 'aaaabbbbccccdddd'; const { market } = await create(s, id);
  h.setTime(s.svm, h.readMarket(s.svm, market).endTs + 1); ok(await propose(s, market, id, [s.A, s.G]));
  const who = { proposer: s.runner.publicKey, disputer: s.runner.publicKey };
  errIs(await finalize(s, market, who), 'WindowOpen');
  h.setTime(s.svm, h.now(s.svm) + 61); ok(await finalize(s, market, who));
  const m = h.readMarket(s.svm, market); assert.equal(m.resolved, true); assert.equal(m.winningSide, 1); // pm-AMM stores 1 = Yes, 2 = No
  errIs(await finalize(s, market, who), 'WrongState'); errIs(await dispute(s, market), 'WrongState');
});

test('disputed: a bond reopens it, every judge must re-sign on a fresh nonce, and a flipped ruling refunds the disputer', async () => {
  const s = setup(); ok(await init(s)); const id = 'deadbeefdeadbeef'; const { market } = await create(s, id);
  h.setTime(s.svm, h.readMarket(s.svm, market).endTs + 1); ok(await propose(s, market, id, [s.A, s.G], { answer: true }));
  const before = h.balance(s.svm, s.disputer.publicKey);
  ok(await dispute(s, market));
  errIs(await propose(s, market, id, [s.A, s.G], { answer: false, nonce: 'ffffeeeeddddcccc' }), 'NotEnoughJudges');   // 2 of 3 not enough now
  errIs(await propose(s, market, id, [s.A, s.G, s.A2], { answer: false }), 'NonceReused');
  ok(await propose(s, market, id, [s.A, s.G, s.A2], { answer: false, nonce: 'ffffeeeeddddcccc' }));
  errIs(await finalize(s, market, { proposer: s.runner.publicKey, disputer: s.runner.publicKey }), 'WrongPayee');
  ok(await finalize(s, market, { proposer: s.runner.publicKey, disputer: s.disputer.publicKey }));
  const m = h.readMarket(s.svm, market); assert.equal(m.resolved, true); assert.equal(m.winningSide, 2);
  const after = h.balance(s.svm, s.disputer.publicKey); assert.ok(before - after < 10_000n, `disputer got the bond back (lost only fees: ${before - after})`);
});

test('a dispute the judges cannot re-rule times out: the first ruling stands and the bond goes to the proposer', async () => {
  const s = setup(); ok(await init(s)); const id = 'abcdabcdabcdabcd'; const { market } = await create(s, id);
  h.setTime(s.svm, h.readMarket(s.svm, market).endTs + 1); ok(await propose(s, market, id, [s.A, s.G], { answer: true }));
  ok(await dispute(s, market)); const before = h.balance(s.svm, s.runner.publicKey);
  const who = { proposer: s.runner.publicKey, disputer: s.disputer.publicKey };
  h.setTime(s.svm, h.now(s.svm) + 60 * 11); errIs(await finalize(s, market, who), 'WindowOpen');          // not yet: 12 windows after the first closes
  h.setTime(s.svm, h.now(s.svm) + 60 * 3);
  errIs(await finalize(s, market, { proposer: s.disputer.publicKey, disputer: s.disputer.publicKey }), 'WrongPayee');
  ok(await finalize(s, market, who));
  const m = h.readMarket(s.svm, market); assert.equal(m.resolved, true); assert.equal(m.winningSide, 1);   // TRUE, the first ruling
  assert.ok(h.balance(s.svm, s.runner.publicKey) > before, 'the proposer received the bond');
});

test('a dispute after the window is refused', async () => {
  const s = setup(); ok(await init(s)); const id = '0000111122223333'; const { market } = await create(s, id);
  h.setTime(s.svm, h.readMarket(s.svm, market).endTs + 1); ok(await propose(s, market, id, [s.A, s.G]));
  h.setTime(s.svm, h.now(s.svm) + 61); errIs(await dispute(s, market), 'WindowClosed');
});

test('judge changes: admin only, and they wait out the public timelock', async () => {
  const s = setup(); ok(await init(s)); const N = [h.judge('anthropic'), h.judge('openai')];
  const prop = (who) => program.methods.proposeJudges(N.map((j) => j.arg)).accountsStrict({ admin: who.publicKey, config: CONFIG }).instruction();
  const apply = () => program.methods.applyJudges().accountsStrict({ config: CONFIG }).instruction();
  errIs(h.send(s.svm, s.stranger, [await prop(s.stranger)], []), 'ConstraintHasOne');
  ok(h.send(s.svm, s.admin, [await prop(s.admin)]));
  errIs(h.send(s.svm, s.runner, [await apply()]), 'Timelocked');
  h.setTime(s.svm, h.now(s.svm) + 61); ok(h.send(s.svm, s.runner, [await apply()]));
  const cfg = program.coder.accounts.decode('config', h.data(s.svm, CONFIG)); assert.equal(cfg.judges.length, 2);
  assert.deepEqual(Buffer.from(cfg.judges[1].key), N[1].pub);
});

test('the judge list must have 2+ vendors and distinct keys', async () => {
  const s = setup(); errIs(await init(s, [s.A, s.A2]), 'BadJudges');
  const s2 = setup(); errIs(await init(s2, [s2.A, s2.A]), 'BadJudges');
});
