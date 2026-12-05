'use strict';
const test = require('node:test'); const assert = require('node:assert/strict');
test('the browser claim id matches the resolver for every kind of input', async () => {
  const B = await import('../src/claimid.js'); const R = await import('../../resolver/src/claim.js');
  const cases = ['Bitcoin closed above $90,000 on 31 Dec 2026.', '  BITCOIN   closed above $90,000 on 31 dec 2026!! ', 'Ünïcödé café grew 12.5% in 2026 — über €3bn.', 'short 1',
    'The best coin in 2026', 'No number here at all, sorry', 'x'.repeat(281) + '1', 'Tether holds more than $120B in US Treasury bills.'];
  for (const c of cases) assert.deepEqual(await B.normalizeClaim(c), R.normalizeClaim(c), c);
});
