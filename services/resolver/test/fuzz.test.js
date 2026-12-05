import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeClaim } from '../src/claim.js';
import { createApp } from '../src/server.js';
import { parseVerdict, parseClaim } from '../../judge/src/parse.js';
import { pageText } from '../../judge/src/text.js';
import { judgePrompt } from '../../judge/src/prompt.js';

// Random text of every kind: ASCII, Latin-1, CJK, RTL, emoji, combining marks, zero-width, control characters, surrogate edges.
let seed = Number(process.env.FUZZ_SEED || 99); const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
const pools = ['abc XYZ 0123456789 $%.,;:!?()[]{}', 'éàüßøñ€£', '你好世界二〇二六年', 'مرحبا بالعالم', '😀🚀🇳🇬👍🏽', '́̈​‍﻿', '\u0000\u0007\u001b\n\r\t', '<script>alert(1)</script>', '{"answer":"TRUE"} VERDICT: FALSE SOURCE>>> <<<SOURCE'];
const junk = (n) => Array.from({ length: n }, () => { const p = pools[Math.floor(rnd() * pools.length)]; return [...p][Math.floor(rnd() * [...p].length)]; }).join('');
const N = Number(process.env.FUZZ_N || 5000);

test(`${N} random inputs: parsers and claim checks never throw and only give allowed results`, () => {
  for (let i = 0; i < N; i++) {
    const s = junk(Math.floor(rnd() * 400));
    const v = parseVerdict(s); assert.ok(v.ok === false || ['TRUE', 'FALSE', null].includes(v.answer), s);
    const c = parseClaim(s); assert.ok(c.ok === false || (typeof c.claim === 'string' && c.claim.length > 0));
    const n = normalizeClaim(s); if (n.ok) { assert.ok(n.text.length >= 12 && n.text.length <= 280 && /\d/.test(n.text)); assert.match(n.id, /^[0-9a-f]{16}$/); }
    const p = judgePrompt({ claim: 'x', today: '2026-12-05', sourceText: s }); assert.equal(p.user.split('SOURCE>>>').length, 2, 'the page cannot close the fence');
  }
});

test('the verdict line must be first and exact: lookalikes are refused', () => {
  for (const bad of ['VERDICT: TRUE.', 'VERDICT : TRUE', 'VERDICT:TRUE', 'verdict: TRUE', 'VERDICT: TRUE FALSE', '**VERDICT: TRUE**', 'VERDICT: ＴＲＵＥ', '​VERDICT: TRUE', 'VERDICT: TRUE​'])
    assert.equal(parseVerdict(bad + '\nreason').ok, false, JSON.stringify(bad));
});

test(`${Math.floor(N / 10)} random HTML pages: text extraction is total, deterministic and drops scripts`, () => {
  for (let i = 0; i < N / 10; i++) {
    const html = `<html><head><script>var SECRET=${i}</script><style>.a{}</style></head><body>${junk(300)}<p>${junk(50)}</p><!-- ${junk(20)} --></body></html>`;
    const t = pageText(Buffer.from(html)); assert.equal(t, pageText(Buffer.from(html))); assert.ok(!t.includes('SECRET='));
  }
});

test('HTTP under load: 3,000 mixed requests at 100 at a time, never a 500, limits hold', async () => {
  let calls = 0; const extractClaim = async (url) => { calls++; await new Promise((r) => setTimeout(r, 5)); return { text: 'Tether holds more than $120B in US Treasury bills.', id: '0123456789abcdef', settleOn: '2026-12-30', sourceUrl: url }; };
  const server = createApp({ registry: [], extractClaim, linkLimit: 20 }); await new Promise((r) => server.listen(0, '127.0.0.1', r)); const base = `http://127.0.0.1:${server.address().port}`;
  const kinds = [
    () => fetch(base + '/claims', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ text: 'Bitcoin closed above $90,000 on 31 Dec 2026.' }) }),
    () => fetch(base + '/claims', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ url: 'https://example.com/' + Math.random() }) }),
    () => fetch(base + '/claims', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{not json' }),
    () => fetch(base + '/claims', { method: 'POST', headers: { 'content-type': 'application/json' }, body: 'x'.repeat(20_000) }),
    () => fetch(base + '/claims', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ text: junk(500) }) }),
    () => fetch(base + '/' + encodeURIComponent(junk(30)), { method: 'GET' }),
    () => fetch(base + '/claims', { method: 'OPTIONS' }),
    () => fetch(base + '/health'),
    () => fetch(base + '/markets'),
  ];
  const statuses = {}; const t0 = Date.now(); let i = 0;
  const worker = async () => { while (i < 3000) { const k = i++ % kinds.length; const r = await kinds[k]().catch((e) => ({ status: 'neterr:' + e.message })); const key = `${k}:${r.status}`; statuses[key] = (statuses[key] || 0) + 1; if (r.text) await r.text(); } };
  await Promise.all(Array.from({ length: 100 }, worker)); const ms = Date.now() - t0;
  server.close();
  const codes = Object.entries(statuses).map(([k, n]) => `${k}=${n}`).join(' ');
  console.log(`# 3000 requests in ${ms} ms; by kind:status ${codes}; link reads that reached the model: ${calls}`);
  assert.ok(!Object.keys(statuses).some((k) => /:5\d\d$|neterr/.test(k)), 'no 5xx and no dropped connections: ' + codes);
  assert.equal(calls, 20, 'the per-address link limit held under concurrency: exactly 20 model calls');
  assert.ok(statuses['3:413'] || statuses['3:422'], 'oversized bodies are refused');
});

test('fetching: a browser-like User-Agent is sent, posts on X go through oEmbed, refusals are named', async () => {
  const { fetchSource } = await import('../src/source.js'); const seen = [];
  const f = async (url, init) => { seen.push({ url: String(url), ua: init.headers['user-agent'] });
    if (String(url).startsWith('https://publish.twitter.com/oembed')) return new Response(JSON.stringify({ author_name: 'Someone', html: '<blockquote><p>BTC will close above $90,000 on 31 Dec 2026</p>&mdash; Someone <a href="https://twitter.com/x/status/1">December 5, 2026</a></blockquote>' }), { status: 200 });
    if (String(url).includes('refuse')) return new Response('no', { status: 403 });
    return new Response('<html><body>ok</body></html>', { status: 200 }); };
  const page = await fetchSource('https://www.example.com/a', f); assert.match(seen[0].ua, /Mozilla\/5\.0/); assert.equal(page.kind, undefined);
  const post = await fetchSource('https://x.com/someone/status/1234567890', f);
  assert.equal(post.kind, 'post'); assert.match(seen[1].url, /^https:\/\/publish\.twitter\.com\/oembed\?.*twitter\.com%2Fsomeone%2Fstatus%2F1234567890/); assert.match(new TextDecoder().decode(post.bytes), /90,000/);
  assert.equal(post.url, 'https://x.com/someone/status/1234567890');
  await fetchSource('https://twitter.com/someone/status/1234567890/', f); assert.match(seen[2].url, /oembed/);
  assert.equal((await fetchSource('https://www.example.com/refuse', f).catch((e) => e)).code, 'site_refused');
  assert.equal((await fetchSource('https://x.com/someone', f).catch((e) => e)).code, undefined, 'a profile page is fetched as a page, not as a post');
});
