import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeClaim, claimId } from '../src/claim.js';
import { assertFetchable, hashSource } from '../src/source.js';

test('accepts a claim with a number or date', () => {
  const c = normalizeClaim('  Tether holds more than $120B in US Treasury bills. ');
  assert.equal(c.ok, true);
  assert.equal(c.text, 'Tether holds more than $120B in US Treasury bills.');
});

test('rejects opinions, short text and claims with no number or date', () => {
  assert.equal(normalizeClaim('Solana is the best chain, period 2026').reason, 'opinion');
  assert.equal(normalizeClaim('too short').reason, 'too_short');
  assert.equal(normalizeClaim('Bitcoin will go up at some point').reason, 'no_number_or_date');
  assert.equal(normalizeClaim('x'.repeat(300)).reason, 'too_long');
  assert.equal(normalizeClaim(undefined).reason, 'too_short');
});

test('same claim gets the same id regardless of case, spacing and punctuation', () => {
  assert.equal(claimId('BTC above $81,000 by 9 Dec'), claimId('btc  above $81 000 by 9 dec!'));
  assert.notEqual(claimId('BTC above $81,000 by 9 Dec'), claimId('BTC above $82,000 by 9 Dec'));
});

test('source fetching refuses non-https and private addresses', () => {
  for (const bad of ['http://example.com', 'https://localhost/x', 'https://127.0.0.1/', 'https://10.0.0.5/', 'https://192.168.1.2/',
    'https://169.254.169.254/latest', 'https://[::1]/', 'https://foo.internal/', 'not a url']) {
    assert.throws(() => assertFetchable(bad), (e) => typeof e.code === 'string', bad);
  }
  assert.equal(assertFetchable('https://example.com/a').hostname, 'example.com');
});

test('source hash is stable and prefixed', () => {
  assert.equal(hashSource(Buffer.from('abc')), 'sha256:ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
});
