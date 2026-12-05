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
  for (const f of ['live-run.json', 'demo-run.json', 'program-run.json', 'v3-run.json'].filter((x) => existsSync(at('services/chain', x)))) { const j = JSON.parse(readFileSync(at('services/chain', f), 'utf8')); for (const [k, v] of Object.entries(j.txs)) sigs.push([`${f}:${k}`, v.signature]); }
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
// 9. Who can resolve a Put Up market: the program-resolved run if there is one, else the older wallet-resolved one.
await check(9, 'who can resolve a Put Up market', async () => {
  const { PublicKey } = require('@solana/web3.js'); const { readClient } = require('./src/chain.cjs');
  const f = existsSync(at('services/chain/program-run.json')) ? 'program-run.json' : 'live-run.json'; const r = JSON.parse(readFileSync(at('services/chain', f), 'utf8'));
  const m = await readClient().fetchMarket(new PublicKey(r.marketPda)); const a = m.authority;
  if (PublicKey.isOnCurve(a.toBytes())) return ['LIMIT', `${f}: one wallet key resolves (${a.toBase58()}); the chain does not check the judges`];
  const P = require(at('services/chain/src/putup.cjs'));
  return [a.equals(P.AUTHORITY) ? 'PASS' : 'FAIL', `${f}: market ${r.marketPda} has authority ${a.toBase58()}, the PDA of program ${P.PUTUP.toBase58()}; no private key exists for it, so only the program can resolve`];
});
// 10. The program-resolved run, re-checked from the chain: judge signatures valid, claim final, market resolved the judges' way.
await check(10, 'program-resolved ruling matches the chain (program-run.json)', async () => {
  if (!existsSync(at('services/chain/program-run.json'))) return ['SKIP', 'no program run recorded yet'];
  const { PublicKey, Connection } = require('@solana/web3.js'); const { AnchorProvider } = require('@anchor-lang/core'); const { readClient, viewMarket } = require('./src/chain.cjs');
  const P = require(at('services/chain/src/putup.cjs')); const { verifyVerdict } = await import(at('services/resolver/src/verdict.js'));
  const r = JSON.parse(readFileSync(at('services/chain/program-run.json'), 'utf8')); const R = r.ruling; if (!R || !r.final) return ['FAIL', 'the run did not finish: ' + JSON.stringify(Object.keys(r.txs))];
  const signed = R.judges.filter((j) => j.answer); const valid = signed.filter((j) => verifyVerdict({ publicKey: j.publicKey, marketId: r.claimId, sourceHash: R.sourceHash, nonce: R.nonce, answer: j.answer, signature: j.signature }));
  const conn = new Connection('https://api.devnet.solana.com', 'confirmed'); const provider = new AnchorProvider(conn, { publicKey: PublicKey.default }, {});
  const cfg = await P.fetchConfig(provider); const cl = await P.fetchClaim(provider, new PublicKey(r.marketPda)); const v = viewMarket(new PublicKey(r.marketPda), await readClient().fetchMarket(new PublicKey(r.marketPda)));
  const registered = valid.filter((j) => cfg.judges.some((k) => Buffer.from(k.key).toString('base64url') === j.publicKey));
  const ok = valid.length === signed.length && registered.length >= 2 && 'final' in cl.state && v.result === R.ruling && (cl.answer ? 'TRUE' : 'FALSE') === R.ruling;
  return [ok ? 'PASS' : 'FAIL', `${valid.length}/${signed.length} judge signatures valid, ${registered.length} of them registered in the program's config; claim state ${Object.keys(cl.state)[0]}, answer ${cl.answer ? 'TRUE' : 'FALSE'}; market ${v.state} ${v.result}; judges ruled ${R.ruling}`];
});
// 12. The v3 run with a dispute (v3-run.json), re-checked from the chain: own authority PDA, two rulings with valid registered signatures, objected, final.
await check(12, 'v3 run: dispute, re-ruling and settlement match the chain (v3-run.json)', async () => {
  if (!existsSync(at('services/chain/v3-run.json'))) return ['SKIP', 'no v3 run recorded yet'];
  const { PublicKey, Connection } = require('@solana/web3.js'); const { AnchorProvider } = require('@anchor-lang/core'); const { readClient, viewMarket } = require('./src/chain.cjs');
  const P = require(at('services/chain/src/putup.cjs')); const { verifyVerdict } = await import(at('services/resolver/src/verdict.js'));
  const r = JSON.parse(readFileSync(at('services/chain/v3-run.json'), 'utf8')); const market = new PublicKey(r.marketPda);
  const provider = new AnchorProvider(new Connection('https://api.devnet.solana.com', 'confirmed'), { publicKey: PublicKey.default }, {});
  const [cfg, cl, t, acct] = await Promise.all([P.fetchConfig(provider), P.fetchClaim(provider, market), P.fetchClaimText(provider, market), readClient().fetchMarket(market)]);
  const reg = new Set(cfg.judges.map((k) => Buffer.from(k.key).toString('base64url')));
  const sigs = r.rulings.map((x) => x.judges.filter((j) => j.answer).filter((j) => reg.has(j.publicKey) && verifyVerdict({ publicKey: j.publicKey, marketId: r.claimId, sourceHash: x.sourceHash, nonce: x.nonce, answer: j.answer, signature: j.signature })).length);
  const v = viewMarket(market, acct); const ownAuth = acct.authority.equals(P.mauthPda(market));
  const ok = ownAuth && r.rulings.length === 2 && sigs.every((n) => n >= 2) && r.rulings[0].nonce !== r.rulings[1].nonce && cl.disputer.toBase58() === r.disputer && 'final' in cl.state && v.result === r.rulings[1].ruling && t.text === r.claim;
  return [ok ? 'PASS' : 'FAIL', `authority is the market's own PDA: ${ownAuth}; text on chain matches: ${t.text === r.claim}; rulings ${r.rulings.length} with ${sigs.join(' and ')} valid registered signatures on different nonces; objected by ${cl.disputer.toBase58().slice(0, 4)}…; claim ${Object.keys(cl.state)[0]}; market ${v.state} ${v.result}; creator fees paid ${r.creatorFeesPaid} USDC`];
});
// 13. The program is locked (nobody can change its code) and its code is the build recorded in program.json.
await check(13, 'program is locked and its code matches the recorded build', async () => {
  const { Connection, PublicKey } = require('@solana/web3.js'); const crypto = await import('node:crypto');
  const rec = JSON.parse(readFileSync(at('services/chain/program.json'), 'utf8')); const c = new Connection('https://api.devnet.solana.com', 'confirmed');
  const prog = await c.getAccountInfo(new PublicKey(rec.program)); const pd = await c.getAccountInfo(new PublicKey(prog.data.subarray(4, 36)));
  const locked = pd.data[12] === 0, code = pd.data.subarray(45, 45 + rec.codeBytes), hash = crypto.createHash('sha256').update(code).digest('hex');
  const tail = pd.data.subarray(45 + rec.codeBytes).some((x) => x !== 0);
  return [locked && hash === rec.codeSha256 && !tail ? 'PASS' : 'FAIL', `${locked ? 'no upgrade authority (lock tx ' + rec.lockTx.slice(0, 8) + '…)' : 'STILL UPGRADEABLE'}; on-chain code sha256 ${hash.slice(0, 16)}… ${hash === rec.codeSha256 ? 'matches' : 'DOES NOT MATCH'} the recorded build`];
});
// 11. The program's own tests: pure rules natively, and the full lifecycle against the real pm-AMM in LiteSVM.
await check(11, 'program tests (programs/putup)', () => {
  const rules = run('cargo', ['test', '-q', '--manifest-path', 'programs/putup/Cargo.toml', '--lib', 'rules'], ROOT, 900_000);
  const rm = /test result: \w+\. (\d+) passed; (\d+) failed/.exec(rules.stdout + rules.stderr); const rp = rm ? `rules ${rm[1]} passed, ${rm[2]} failed` : 'rules: did not run';
  const so = at('programs/target/deploy/putup.so'), fx = at('programs/tests/fixtures/pm_amm.so');
  if (!existsSync(so) || !existsSync(fx)) return [rules.status === 0 ? 'SKIP' : 'FAIL', `${rp}; lifecycle tests skipped: needs cargo-build-sbf for programs/target/deploy/putup.so and programs/tests/fetch-fixtures.sh`];
  if (!existsSync(at('programs/tests/node_modules'))) run('npm', ['ci', '--no-audit', '--no-fund'], at('programs/tests'));
  const l = run('npm', ['test', '--silent'], at('programs/tests')); const t = tap(l.stdout + l.stderr);
  return [rules.status === 0 && l.status === 0 && t.fail === 0 ? 'PASS' : 'FAIL', `${rp}; lifecycle ${t.pass}/${t.tests} pass on a local chain with the real pm-AMM`];
});

const sum = (s) => results.filter((r) => r.status === s).length;
console.log(`\n${results.length} checks: ${sum('PASS')} PASS, ${sum('FAIL')} FAIL, ${sum('SKIP')} SKIP, ${sum('LIMIT')} LIMIT in ${((Date.now() - t0) / 1000).toFixed(0)} s`);
const i = process.argv.indexOf('--json'); if (i > 0) writeFileSync(process.argv[i + 1], JSON.stringify({ at: new Date().toISOString(), results }, null, 2));
process.exit(sum('FAIL') ? 1 : 0);
