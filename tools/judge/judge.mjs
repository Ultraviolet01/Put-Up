#!/usr/bin/env node
// One command, no secrets: checks what the README claims, from the code and from Solana devnet.
// Usage (repo root): node tools/judge/judge.mjs [--json report.json]
// Each check prints PASS, FAIL, SKIP (with the reason) or LIMIT (a known weakness, measured, not hidden).
import { spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';

const ROOT = new URL('../..', import.meta.url).pathname; const at = (...p) => join(ROOT, ...p);
const require = createRequire(at('services/chain/package.json'));
const results = []; const t0 = Date.now();
const record = (n, name, status, detail) => { results.push({ n, name, status, detail }); console.log(`${status.padEnd(5)} ${n}. ${name}: ${detail}`); };
const run = (cmd, args, cwd, timeout = 600_000) => spawnSync(cmd, args, { cwd, encoding: 'utf8', timeout });
const tap = (out) => { const g = (k) => +(new RegExp(`^# ${k} (\\d+)`, 'm').exec(out)?.[1] ?? NaN); return { tests: g('tests'), pass: g('pass'), fail: g('fail') }; };
async function check(n, name, fn) { try { const r = await fn(); record(n, name, r[0], r[1]); } catch (e) { record(n, name, 'FAIL', e.message.slice(0, 300)); } }

// 1. Pricing math (Rust): reference market maker, including a 20,000-trade invariant run.
await check(1, 'pricing math (crates/fpmm)', () => {
  if (run('cargo', ['--version'], ROOT).status !== 0) return ['SKIP', 'cargo not installed'];
  const r = run('cargo', ['test', '-q', '-p', 'putup-fpmm'], ROOT); const m = [...(r.stdout + r.stderr).matchAll(/test result: (\w+)\. (\d+) passed; (\d+) failed/g)];
  const p = m.reduce((a, x) => a + +x[2], 0), f = m.reduce((a, x) => a + +x[3], 0);
  return [r.status === 0 && f === 0 && p > 0 ? 'PASS' : 'FAIL', `${p} passed, ${f} failed`];
});
// 2-4. Unit suites, offline, mocked models.
for (const [n, dir] of [[2, 'services/judge'], [3, 'services/resolver'], [4, 'services/chain']]) {
  await check(n, `unit suite ${dir}`, () => {
    if (dir.endsWith('chain') && !existsSync(at(dir, 'node_modules'))) { const i = run('npm', ['ci', '--no-audit', '--no-fund'], at(dir)); if (i.status) return ['SKIP', 'npm ci failed: ' + i.stderr.slice(-200)]; }
    const r = run('npm', ['test', '--silent'], at(dir)); const t = tap(r.stdout + r.stderr);
    return [r.status === 0 && t.fail === 0 ? 'PASS' : 'FAIL', `${t.pass}/${t.tests} pass`];
  });
}
// 5. The real-model ruling: signatures valid, two vendors agree, and the devnet market resolved that way.
await check(5, 'real-model ruling matches the chain (live-run.json)', () => {
  const r = run('node', ['scripts/verify.cjs'], at('services/chain'), 120_000); const oks = (r.stdout.match(/^ok /gm) || []).length;
  return [r.status === 0 ? 'PASS' : 'FAIL', `${oks} checks ok` + (r.status ? ': ' + (r.stdout + r.stderr).split('\n').filter((l) => /FAIL|failed/.test(l)).join(' | ').slice(0, 250) : '; Haiku 5.5 and Gemini signed TRUE, market settled TRUE on devnet')];
});
// 6. Every recorded transaction exists on devnet and succeeded.
await check(6, 'recorded devnet transactions exist and succeeded', async () => {
  const { Connection } = require('@solana/web3.js'); const c = new Connection('https://api.devnet.solana.com', 'confirmed');
  const sigs = [];
  for (const f of ['live-run.json', 'demo-run.json']) { const j = JSON.parse(readFileSync(at('services/chain', f), 'utf8')); for (const [k, v] of Object.entries(j.txs)) sigs.push([`${f}:${k}`, v.signature]); }
  const pe = JSON.parse(readFileSync(at('services/chain/post-end-swap.json'), 'utf8')); sigs.push(['post-end-swap:create', pe.createTx], ['post-end-swap:swap before end', pe.swapBeforeEnd.signature]);
  const st = (await c.getSignatureStatuses(sigs.map((s) => s[1]), { searchTransactionHistory: true })).value;
  const bad = sigs.filter((s, i) => !st[i] || st[i].err); return [bad.length ? 'FAIL' : 'PASS', bad.length ? 'missing or failed: ' + bad.map((b) => b[0]).join(', ') : `${sigs.length} of ${sigs.length} found, none failed`];
});
// 7. Trading closes at the end time (front-running window).
await check(7, 'trading closes at the market end time', async () => {
  const { Connection, PublicKey } = require('@solana/web3.js'); const { readClient } = require('./src/chain.cjs'); const c = new Connection('https://api.devnet.solana.com', 'confirmed');
  const pe = JSON.parse(readFileSync(at('services/chain/post-end-swap.json'), 'utf8')); const m = await readClient().fetchMarket(new PublicKey(pe.market)); const end = Number(m.endTs);
  const tx = await c.getTransaction(pe.swapBeforeEnd.signature, { maxSupportedTransactionVersion: 0 }); const refused = (pe.swapAfterEnd.logs || []).some((l) => /MarketExpired/.test(l));
  const ok = tx.blockTime < end && !pe.swapAfterEnd.ok && refused;
  return [ok ? 'PASS' : 'FAIL', `swap at ${new Date(tx.blockTime * 1000).toISOString()} (before end ${new Date(end * 1000).toISOString()}) succeeded on chain; the later swap was refused with MarketExpired (recorded simulation log, not re-run here)`];
});
// 8. The accuracy numbers: truth labels recomputed by code from the live Fed page, summary recomputed from the saved answers.
await check(8, 'judge accuracy numbers (code-computed truth)', async () => {
  const { fetchSource } = await import(at('services/resolver/src/source.js')); const { pageText } = await import(at('services/judge/src/text.js')); const { parseRows, makeCases } = await import(at('services/judge/src/eval-cases.js'));
  const e = JSON.parse(readFileSync(at('services/judge/runs/eval-fed-table-2026-12-05.json'), 'utf8'));
  const fresh = new Map(makeCases(parseRows(pageText((await fetchSource(e.summary.source)).bytes)), 40).map((c) => [c.claim, c.truth]));
  const mismatch = e.cases.filter((c) => fresh.has(c.claim) && fresh.get(c.claim) !== c.truth), unseen = e.cases.filter((c) => !fresh.has(c.claim));
  let right = 0, wrong = 0, none = 0; for (const c of e.cases) { const a = Object.values(c.answers || {}).filter(Boolean); if (a.length >= 2 && a.every((x) => x === a[0])) a[0] === c.truth ? right++ : wrong++; else none++; }
  const same = right === e.summary.ruling.right && wrong === e.summary.ruling.wrong && none === e.summary.ruling.noAnswer;
  return [!mismatch.length && same ? 'PASS' : 'FAIL', `${e.cases.length} claims, ${mismatch.length} truth labels differ from a fresh parse of the page${unseen.length ? `, ${unseen.length} no longer on it` : ''}; recomputed rulings ${right} right, ${wrong} wrong, ${none} none (file says ${e.summary.ruling.right}/${e.summary.ruling.wrong}/${e.summary.ruling.noAnswer})`];
});
// 9. Known limit, measured: who can resolve Put Up's markets.
await check(9, 'who can resolve a Put Up market', async () => {
  const { PublicKey } = require('@solana/web3.js'); const { readClient } = require('./src/chain.cjs'); const run_ = JSON.parse(readFileSync(at('services/chain/live-run.json'), 'utf8'));
  const m = await readClient().fetchMarket(new PublicKey(run_.marketPda)); const a = m.authority.toBase58();
  const pda = !PublicKey.isOnCurve(m.authority.toBytes());
  return [pda ? 'PASS' : 'LIMIT', pda ? `resolved by program address ${a}` : `one wallet key resolves (${a}); the chain does not check the judges' signatures. Fix in progress: programs/putup`];
});

const sum = (s) => results.filter((r) => r.status === s).length;
console.log(`\n${results.length} checks: ${sum('PASS')} PASS, ${sum('FAIL')} FAIL, ${sum('SKIP')} SKIP, ${sum('LIMIT')} LIMIT in ${((Date.now() - t0) / 1000).toFixed(0)} s`);
const i = process.argv.indexOf('--json'); if (i > 0) writeFileSync(process.argv[i + 1], JSON.stringify({ at: new Date().toISOString(), results }, null, 2));
process.exit(sum('FAIL') ? 1 : 0);
