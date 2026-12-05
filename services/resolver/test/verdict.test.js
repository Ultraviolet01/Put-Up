import test from 'node:test';
import assert from 'node:assert/strict';
import { generateJudgeKey, signVerdict, verifyVerdict, tally } from '../src/verdict.js';

const base = { marketId: 'm1', sourceHash: 'sha256:' + 'a'.repeat(64), nonce: 'n1' };

test('a signature verifies, and fails if any signed field changes', () => {
  const k = generateJudgeKey();
  const sig = signVerdict(k.privateKey, { ...base, answer: 'TRUE' });
  assert.equal(verifyVerdict({ publicKey: k.publicKey, ...base, answer: 'TRUE', signature: sig }), true);
  for (const change of [{ answer: 'FALSE' }, { marketId: 'm2' }, { nonce: 'n2' }, { sourceHash: 'sha256:' + 'b'.repeat(64) }]) {
    assert.equal(verifyVerdict({ publicKey: k.publicKey, ...base, answer: 'TRUE', signature: sig, ...change }), false, JSON.stringify(change));
  }
});

test('a signature from another key, or garbage, does not verify', () => {
  const a = generateJudgeKey(), b = generateJudgeKey();
  const sig = signVerdict(a.privateKey, { ...base, answer: 'TRUE' });
  assert.equal(verifyVerdict({ publicKey: b.publicKey, ...base, answer: 'TRUE', signature: sig }), false);
  assert.equal(verifyVerdict({ publicKey: a.publicKey, ...base, answer: 'TRUE', signature: '!!!' }), false);
  assert.equal(verifyVerdict({ publicKey: 'nope', ...base, answer: 'TRUE', signature: sig }), false);
});

const reg = [{ id: 'a', provider: 'p1' }, { id: 'b', provider: 'p1' }, { id: 'c', provider: 'p2' }];
const policy = { threshold: 2, minProviders: 2 };
const v = (judgeId, answer) => ({ judgeId, answer });

test('two matching verdicts from one provider do not rule', () => {
  assert.equal(tally([v('a', 'TRUE'), v('b', 'TRUE')], reg, policy).status, 'pending');
});

test('two matching verdicts from two providers rule', () => {
  assert.deepEqual(tally([v('a', 'TRUE'), v('c', 'TRUE')], reg, policy), { status: 'ruled', answer: 'TRUE', counts: { TRUE: 2, FALSE: 0 } });
});

test('all judges answered without a qualifying majority is disputed', () => {
  assert.equal(tally([v('a', 'TRUE'), v('b', 'TRUE'), v('c', 'FALSE')], reg, policy).status, 'disputed');
});

test('verdicts from unregistered judges are ignored', () => {
  assert.equal(tally([v('x', 'TRUE'), v('y', 'TRUE')], reg, policy).status, 'pending');
});
