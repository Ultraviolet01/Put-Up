'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { settleOnChain } = require('../src/settle.cjs');
const { marketNameFor, claimIdFromName } = require('../src/chain.cjs');
const { assertDevnet } = require('../src/config.cjs');

const ID = 'a1b2c3d4e5f60718';
const acct = (over = {}) => ({ name: [...Buffer.from(`putup:${ID}`)], endTs: 1000, resolved: false, ...over });
const fake = (a, log = []) => ({ fetchMarket: async () => a, send: { resolveMarket: async (m, s) => { log.push([m, s]); return 'SIG'; } } });
const base = (client, over = {}) => ({ client, marketPda: 'PDA', claimId: ID, resolverMarket: { id: ID, status: 'settled', ruling: 'TRUE' }, now: () => 2000, ...over });
const code = async (p) => p.then(() => null, (e) => e.code);

test('a settled TRUE ruling resolves the chain market to yes', async () => {
  const log = []; const r = await settleOnChain(base(fake(acct(), log)));
  assert.deepEqual(log, [['PDA', 'yes']]); assert.equal(r.signature, 'SIG');
});
test('FALSE maps to no', async () => {
  const log = []; await settleOnChain(base(fake(acct(), log), { resolverMarket: { id: ID, status: 'settled', ruling: 'FALSE' } }));
  assert.equal(log[0][1], 'no');
});
for (const status of ['open', 'frozen', 'disputed']) test(`does not sign while the resolver says ${status}`, async () => {
  const log = []; assert.equal(await code(settleOnChain(base(fake(acct(), log), { resolverMarket: { id: ID, status, ruling: null } }))), 'not_settled'); assert.equal(log.length, 0);
});
test('does not sign a ruling for a different claim', async () => {
  assert.equal(await code(settleOnChain(base(fake(acct()), { resolverMarket: { id: 'ffffffffffffffff', status: 'settled', ruling: 'TRUE' } }))), 'claim_mismatch');
});
test('does not sign when the on-chain market has another name', async () => {
  assert.equal(await code(settleOnChain(base(fake(acct({ name: [...Buffer.from('putup:0000000000000000')] }))))), 'name_mismatch');
});
test('does not sign before the chain end time', async () => { assert.equal(await code(settleOnChain(base(fake(acct()), { now: () => 999 }))), 'not_ended'); });
test('does not sign twice', async () => { assert.equal(await code(settleOnChain(base(fake(acct({ resolved: true }))))), 'already_resolved'); });
test('market names carry the claim id and round-trip', () => {
  assert.equal(marketNameFor(ID), `putup:${ID}`); assert.equal(claimIdFromName(`putup:${ID}`), ID); assert.equal(claimIdFromName('other'), null);
  assert.throws(() => marketNameFor('nope'), { code: 'bad_claim_id' });
});
test('only devnet endpoints are accepted', () => {
  assert.ok(assertDevnet('https://api.devnet.solana.com')); assert.throws(() => assertDevnet('https://api.mainnet-beta.solana.com'), { code: 'not_devnet' });
});
