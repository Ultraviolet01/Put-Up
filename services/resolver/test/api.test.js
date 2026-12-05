import test from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../src/server.js';
import { generateJudgeKey, signVerdict } from '../src/verdict.js';

const keys = { a: generateJudgeKey(), b: generateJudgeKey(), c: generateJudgeKey() };
const registry = [
  { id: 'a', provider: 'p1', key: keys.a.publicKey },
  { id: 'b', provider: 'p1', key: keys.b.publicKey },
  { id: 'c', provider: 'p2', key: keys.c.publicKey },
];
const HASH = 'sha256:' + 'c'.repeat(64);

async function boot(clock, extra = {}) {
  const server = createApp({ registry, now: () => clock.t, ...extra });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const call = async (method, path, body) => {
    const res = await fetch(base + path, { method, headers: { 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
    return { status: res.status, body: await res.json() };
  };
  return { call, close: () => server.close() };
}

test('claim to settled payout, end to end', async () => {
  const clock = { t: 1_000 };
  const { call, close } = await boot(clock);
  try {
    const text = 'Tether holds more than $120B in US Treasury bills.';
    assert.equal((await call('POST', '/claims', { text })).body.existing, false);
    const made = await call('POST', '/markets', { text, settleBy: new Date(5_000).toISOString() });
    assert.equal(made.status, 201);
    assert.equal(made.body.canTrade, true);
    const id = made.body.id;

    assert.equal((await call('POST', '/markets', { text: text.toUpperCase(), settleBy: new Date(5_000).toISOString() })).status, 200); // same claim, same market
    assert.equal((await call('POST', `/markets/${id}/challenge`, { challenger: 'w1', bond: 5, sourceHash: HASH, nonce: 'n1' })).body.error, 'too_early');

    clock.t = 6_000;
    const ch = await call('POST', `/markets/${id}/challenge`, { challenger: 'w1', bond: 5, sourceHash: HASH, nonce: 'n1' });
    assert.equal(ch.status, 201);
    assert.equal(ch.body.status, 'frozen');
    assert.equal(ch.body.canTrade, false);

    const answer = (j, a) => ({ judgeId: j, answer: a, signature: signVerdict(keys[j].privateKey, { marketId: id, sourceHash: HASH, nonce: 'n1', answer: a }) });

    assert.equal((await call('POST', `/markets/${id}/verdicts`, { ...answer('a', 'TRUE'), answer: 'FALSE' })).body.error, 'bad_signature');
    assert.equal((await call('POST', `/markets/${id}/verdicts`, answer('a', 'TRUE'))).body.status, 'frozen');
    assert.equal((await call('POST', `/markets/${id}/verdicts`, answer('a', 'TRUE'))).body.error, 'already_answered');
    assert.equal((await call('POST', `/markets/${id}/verdicts`, answer('b', 'TRUE'))).body.status, 'frozen'); // same provider, not enough
    const done = await call('POST', `/markets/${id}/verdicts`, answer('c', 'TRUE'));
    assert.equal(done.body.status, 'settled');
    assert.equal(done.body.ruling, 'TRUE');
    assert.equal((await call('POST', `/markets/${id}/verdicts`, answer('c', 'TRUE'))).body.error, 'not_frozen');
  } finally { close(); }
});

test('bad input gets a clear error, not a crash', async () => {
  const { call, close } = await boot({ t: 0 });
  try {
    assert.equal((await call('POST', '/claims', { text: 'I like cats' })).status, 422);
    assert.equal((await call('POST', '/claims', { url: 'https://example.com' })).body.error, 'url_extraction_unavailable');
    assert.equal((await call('POST', '/markets', { text: 'BTC above $81,000 by 9 Dec', settleBy: 'soon' })).body.error, 'bad_settle_by');
    assert.equal((await call('GET', '/markets/nope')).status, 404);
    assert.equal((await call('GET', '/health')).body.ok, true);
  } finally { close(); }
});

test('a link is turned into a claim by the extractor, and its failures are explained', async () => {
  const extractClaim = async (url) => {
    if (url.includes('down')) throw Object.assign(new Error('model unreachable'), { code: 'model_failed' });
    if (url.includes('opinion')) throw Object.assign(new Error('no checkable claim'), { code: 'no_claim' });
    return { text: 'Tether holds more than $120B in US Treasury bills.', id: '0123456789abcdef', settleOn: '2026-12-30', sourceUrl: url };
  };
  const { call, close } = await boot({ t: 0 }, { extractClaim });
  try {
    const ok = await call('POST', '/claims', { url: 'https://example.com/a' });
    assert.equal(ok.status, 200); assert.equal(ok.body.settleOn, '2026-12-30'); assert.equal(ok.body.existing, false);
    assert.deepEqual([(await call('POST', '/claims', { url: 'https://example.com/opinion' })).status, (await call('POST', '/claims', { url: 'https://example.com/down' })).status], [422, 502]);
  } finally { close(); }
});
test('browsers can call it: preflight answers with CORS, and link reads are limited per address', async () => {
  const extractClaim = async (url) => ({ text: 'Tether holds more than $120B in US Treasury bills.', id: '0123456789abcdef', settleOn: '2026-12-30', sourceUrl: url });
  const clock = { t: 0 }; const server = createApp({ registry: [], now: () => clock.t, extractClaim, linkLimit: 2 });
  await new Promise((r) => server.listen(0, '127.0.0.1', r)); const base = `http://127.0.0.1:${server.address().port}`;
  try {
    const pre = await fetch(base + '/claims', { method: 'OPTIONS', headers: { origin: 'https://app.example', 'access-control-request-method': 'POST', 'access-control-request-headers': 'content-type' } });
    assert.equal(pre.status, 204); assert.equal(pre.headers.get('access-control-allow-origin'), '*'); assert.match(pre.headers.get('access-control-allow-headers'), /content-type/);
    const post = (h = {}) => fetch(base + '/claims', { method: 'POST', headers: { 'content-type': 'application/json', ...h }, body: JSON.stringify({ url: 'https://example.com/a' }) }).then((r) => r.status);
    assert.deepEqual([await post(), await post(), await post()], [200, 200, 429]);
    assert.equal(await post({ 'x-forwarded-for': '9.9.9.9' }), 429, 'a forged forwarding header does not reset the limit');
    clock.t += 3_600_001; assert.equal(await post(), 200, 'the limit resets after an hour');
    assert.equal((await (await fetch(base + '/claims', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ text: 'Bitcoin closed above $90,000 on 31 Dec 2026.' }) })).json()).id.length, 16, 'typed claims are not limited');
  } finally { server.close(); }
});
