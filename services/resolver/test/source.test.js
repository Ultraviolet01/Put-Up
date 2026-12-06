import test from 'node:test';
import assert from 'node:assert/strict';
import { fetchSource, MAX_SOURCE_BYTES } from '../src/source.js';

const html = (b) => new Response(`<html><body>${b}</body></html>`, { status: 200, headers: { 'content-type': 'text/html' } });
const redir = (to, status = 301) => new Response(null, { status, headers: { location: to } });

test('redirects are followed, and every hop is checked', async () => {
  const seen = [];
  const f = async (url) => { seen.push(String(url));
    if (String(url) === 'https://short.example/a') return redir('https://www.example.com/story');
    if (String(url) === 'https://www.example.com/story') return redir('/story/final');
    return html('final page'); };
  const page = await fetchSource('https://short.example/a', f);
  assert.equal(page.url, 'https://www.example.com/story/final');
  assert.equal(seen.length, 3);
  // a hop to a private host is refused, not fetched
  const bad = async () => redir('https://127.0.0.1/admin');
  assert.equal((await fetchSource('https://short.example/b', bad).catch((e) => e)).code, 'private_host');
  // a hop that drops to http is read over https
  const down = async (url) => String(url) === 'https://a.example/' ? redir('http://b.example/x') : html('ok');
  assert.equal((await fetchSource('https://a.example/', down)).url, 'https://b.example/x');
  // a loop stops
  const loop = async () => redir('https://loop.example/');
  assert.equal((await fetchSource('https://loop.example/', loop).catch((e) => e)).code, 'redirect_not_followed');
});

test('a pasted http link is read over https', async () => {
  const seen = []; const f = async (u) => { seen.push(String(u)); return html('x'); };
  await fetchSource('http://www.example.com/a', f); assert.equal(seen[0], 'https://www.example.com/a');
});

test('a very large page is cut at the limit, and the fingerprint covers the bytes read', async () => {
  const big = new Response('a'.repeat(MAX_SOURCE_BYTES + 5000), { status: 200, headers: { 'content-type': 'text/html' } });
  const page = await fetchSource('https://big.example/', async () => big);
  assert.equal(page.bytes.length, MAX_SOURCE_BYTES); assert.match(page.hash, /^sha256:[0-9a-f]{64}$/);
});

test('a PDF is named, not read as text', async () => {
  const pdf = async () => new Response(new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31]), { status: 200, headers: { 'content-type': 'application/pdf' } });
  assert.equal((await fetchSource('https://e.example/a.pdf', pdf).catch((e) => e)).code, 'pdf_unsupported');
});
