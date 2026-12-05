// Usage: ANTHROPIC_API_KEY=... GEMINI_API_KEY=... node src/eval.js [--rows 12] [--out runs/eval.json]
// Asks the real judges about claims whose truth was computed from the Fed table by code (see eval-cases.js).
import { writeFileSync } from 'node:fs';
import { fetchSource } from '../../resolver/src/source.js';
import { normalizeClaim } from '../../resolver/src/claim.js';
import { loadJudges, loadJudgeKeys } from './config.js';
import { pageText } from './text.js';
import { runJudges } from './judge.js';
import { parseRows, makeCases } from './eval-cases.js';

const arg = (n, d) => { const i = process.argv.indexOf('--' + n); return i > 0 ? process.argv[i + 1] : d; };
const URL_ = 'https://www.federalreserve.gov/monetarypolicy/openmarket.htm';
const judges = loadJudges().filter((j) => j.model && process.env[j.keyEnv]); const keys = loadJudgeKeys(judges);
const src = await fetchSource(URL_); const sourceText = pageText(src.bytes); const rows = parseRows(sourceText);
const cases = makeCases(rows, +arg('rows', 12)); console.log(`${rows.length} rows parsed, ${cases.length} claims, judges: ${judges.map((j) => j.model).join(', ')}`);
const today = new Date().toISOString().slice(0, 10), out = [];
let next = 0;
await Promise.all(Array.from({ length: 2 }, async () => { while (next < cases.length) {
  const c = cases[next++], n = normalizeClaim(c.claim); if (!n.ok) { out.push({ ...c, skipped: n.reason }); continue; }
  const { results } = await runJudges({ claim: n.text, today, sourceText, sourceHash: src.hash, marketId: n.id, nonce: 'eval', judges, keys });
  out.push({ ...c, answers: Object.fromEntries(results.map((r) => [r.provider, r.answer])), errors: results.filter((r) => r.error).map((r) => r.error) });
} }));

const scored = out.filter((o) => o.answers);
const tally = (f) => { const t = scored.map(f).filter((x) => x); return { right: t.filter((x) => x === 'right').length, wrong: t.filter((x) => x === 'wrong').length, noAnswer: t.filter((x) => x === 'none').length }; };
const summary = { source: src.url, sourceHash: src.hash, claims: scored.length, truthTrue: scored.filter((o) => o.truth === 'TRUE').length, truthFalse: scored.filter((o) => o.truth === 'FALSE').length,
  perJudge: Object.fromEntries(judges.map((j) => [j.provider + ' ' + j.model, tally((o) => o.answers[j.provider] == null ? 'none' : o.answers[j.provider] === o.truth ? 'right' : 'wrong')])),
  // A ruling needs both vendors to give the same answer. Disagreement or silence leaves the market frozen.
  ruling: tally((o) => { const a = Object.values(o.answers).filter(Boolean); return a.length >= 2 && a.every((x) => x === a[0]) ? (a[0] === o.truth ? 'right' : 'wrong') : 'none'; }) };
console.log(JSON.stringify(summary, null, 2));
if (arg('out')) writeFileSync(arg('out'), JSON.stringify({ summary, cases: out }, null, 2));
