'use strict';
// Shared steps for the adversarial and stress tests (same calls as lifecycle.test.cjs).
const assert = require('node:assert/strict'); const h = require('./helpers.cjs'); const { anchor, program, CONFIG, AUTHORITY } = h; const BN = anchor.BN;
const HASH = 'sha256:' + 'ab'.repeat(32), TEXT = 'Bitcoin closed above $90,000 on 31 Dec 2026.', SOURCE = 'https://www.coingecko.com/en/coins/bitcoin';
function setup(nJudgesExtra = 1) {
  const svm = h.chain(); const [admin, stranger, disputer, runner] = h.fund(svm, 4);
  const A = h.judge('anthropic'), G = h.judge('google'), A2 = h.judge('anthropic');
  return { svm, admin, stranger, disputer, runner, A, G, A2, mint: h.makeMint(svm, admin) };
}
async function init(s, judges = [s.A, s.G, s.A2], { timelock = 60, window = 60, bond = h.LAMPORTS_PER_SOL / 10 } = {}) {
  return h.send(s.svm, s.admin, [await program.methods.initialize(judges.map((j) => j.arg), new BN(timelock), new BN(window), new BN(bond))
    .accountsStrict({ admin: s.admin.publicKey, config: CONFIG, authority: AUTHORITY, systemProgram: h.SystemProgram.programId }).instruction()]);
}
async function createIx(s, claimId, { endIn = 600, signer = s.admin, text = TEXT, source = SOURCE, rent = h.LAMPORTS_PER_SOL / 20, marketId = Math.floor(Math.random() * 2 ** 40) } = {}) {
  const acc = h.marketAccounts(marketId, s.mint);
  const ix = await program.methods.createMarket(new BN(marketId), new BN(h.now(s.svm) + endIn), claimId, 5000, new BN(rent), text, source)
    .accountsStrict({ creator: signer.publicKey, config: CONFIG, authority: h.mauthPda(acc.market), claim: h.claimPda(acc.market), claimText: h.textPda(acc.market), ...acc }).instruction();
  return { ix, market: acc.market, marketId, signer };
}
async function create(s, claimId, o = {}) { const c = await createIx(s, claimId, o); return { r: h.send(s.svm, c.signer, [c.ix]), market: c.market, marketId: c.marketId }; }
async function proposeIx(s, market, { answer = true, nonce = '00112233aabbccdd', hash = HASH, payer = s.runner, claim = h.claimPda(market) } = {}) {
  return program.methods.proposeRuling(hash, nonce, answer).accountsStrict({ proposer: payer.publicKey, config: CONFIG, authority: h.mauthPda(market), claim, market, instructions: h.SYSVAR_INSTRUCTIONS_PUBKEY }).instruction();
}
async function propose(s, market, claimId, signers, o = {}) {
  const { answer = true, nonce = '00112233aabbccdd', msgAnswer = answer, payer = s.runner } = o;
  const msg = h.verdictMessage(claimId, o.hash || HASH, nonce, msgAnswer);
  return h.send(s.svm, payer, [...signers.map((j) => h.sigIx(j, msg)), await proposeIx(s, market, { ...o, answer, nonce, payer })]);
}
async function finalize(s, market, { proposer, disputer, authority = h.mauthPda(market), payer = s.runner }) {
  return h.send(s.svm, payer, [await program.methods.finalize().accountsStrict({ config: CONFIG, authority, claim: h.claimPda(market), market, proposer, disputer, pmAmmProgram: h.PM_AMM }).instruction()]);
}
async function dispute(s, market, who = s.disputer) {
  return h.send(s.svm, who, [await program.methods.dispute().accountsStrict({ disputer: who.publicKey, config: CONFIG, claim: h.claimPda(market), systemProgram: h.SystemProgram.programId }).instruction()]);
}
const ok = (r) => assert.ok(!h.failed(r), h.logs(r).split('\n').slice(-6).join('\n'));
const errIs = (r, name) => assert.equal(h.errName(r), name, h.logs(r).split('\n').slice(-4).join('\n'));
const fails = (r) => assert.ok(h.failed(r), 'expected the transaction to fail');
module.exports = { h, BN, HASH, TEXT, SOURCE, setup, init, create, createIx, propose, proposeIx, finalize, dispute, ok, errIs, fails };
