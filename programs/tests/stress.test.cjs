'use strict';
// Random lifecycles checked against a reference model. Every action's success or exact error, the claim state, the market's
// resolution and every bond payment must match what the model predicts. Runs: STRESS_RUNS (default 25). Seeded: STRESS_SEED.
const test = require('node:test'); const assert = require('node:assert/strict');
const O = require('./ops.cjs'); const { h, setup, init, create, propose, finalize, dispute } = O;
const RUNS = +(process.env.STRESS_RUNS || 25), STEPS = +(process.env.STRESS_STEPS || 40), WINDOW = 60, RERULE = 12;
let seed = +(process.env.STRESS_SEED || 20261205); const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648); const pick = (a) => a[Math.floor(rnd() * a.length)];
const hex = (n) => Array.from({ length: n }, () => '0123456789abcdef'[Math.floor(rnd() * 16)]).join('');

test(`${RUNS} random lifecycles x ${STEPS} steps match the model`, { timeout: 3_600_000 }, async () => {
  const tally = {};
  for (let run = 0; run < RUNS; run++) {
    const s = setup(); assert.ok(!h.failed(await init(s, [s.A, s.G, s.A2], { window: WINDOW })));
    const X = h.judge('google'); // a key nobody registered
    const reg = new Map([[s.A, 'anthropic'], [s.G, 'google'], [s.A2, 'anthropic']]);
    const ms = [];
    for (let i = 0; i < 3; i++) { const id = hex(16); const c = await create(s, id, { endIn: 310 + Math.floor(rnd() * 390) }); assert.ok(!h.failed(c.r), h.logs(c.r).split("\n").slice(-4).join("\n")); ms.push({ id, market: c.market, st: 'open', end: h.readMarket(s.svm, c.market).endTs }); }
    for (let step = 0; step < STEPS; step++) {
      const m = pick(ms), now = h.now(s.svm), act = pick(['time', 'time', 'propose', 'propose', 'dispute', 'finalize']);
      let r, want; // want: null = success, or the error name
      if (act === 'time') { h.setTime(s.svm, now + pick([1, 30, 59, 61, 120, 400, WINDOW * RERULE + 1])); continue; }
      if (act === 'propose') {
        const signers = Array.from({ length: 1 + Math.floor(rnd() * 3) }, () => pick([s.A, s.G, s.A2, X])); /* at most 3: more cannot fit in one transaction */ const answer = rnd() < 0.5, msgAnswer = rnd() < 0.85 ? answer : !answer;
        const nonce = m.st === 'disputed' && rnd() < 0.3 ? m.nonce : hex(16);
        const good = msgAnswer === answer ? [...new Set(signers.filter((j) => reg.has(j)))] : []; const vendors = new Set(good.map((j) => reg.get(j))).size;
        if (now < m.end) want = 'MarketNotEnded'; else if (m.st === 'final') want = 'AlreadyResolved';
        else if (m.st === 'open') want = good.length >= 2 && vendors >= 2 ? null : 'NotEnoughJudges';
        else if (m.st === 'disputed') want = nonce === m.nonce ? 'NonceReused' : good.length === 3 && vendors >= 2 ? null : 'NotEnoughJudges';
        else want = 'WrongState';
        r = await propose(s, m.market, m.id, signers, { answer, nonce, msgAnswer });
        if (want === null) { if (m.st === 'open') Object.assign(m, { st: 'proposed', answer, first: answer, nonce, windowEnd: now + WINDOW, proposer: s.runner.publicKey }); else Object.assign(m, { st: 'reruled', answer }); }
      } else if (act === 'dispute') {
        want = m.st !== 'proposed' ? 'WrongState' : now >= m.windowEnd ? 'WindowClosed' : null;
        r = await dispute(s, m.market); if (want === null) Object.assign(m, { st: 'disputed', disputer: s.disputer.publicKey });
      } else {
        const wrong = h.Keypair.generate().publicKey, proposer = rnd() < 0.8 ? s.runner.publicKey : wrong, disputer = rnd() < 0.8 ? s.disputer.publicKey : wrong;
        let payee = null;
        if (m.st === 'proposed') want = now >= m.windowEnd ? null : 'WindowOpen';
        else if (m.st === 'disputed') want = now < m.windowEnd + RERULE * WINDOW ? 'WindowOpen' : proposer.equals(m.proposer) ? null : 'WrongPayee', payee = want === null ? proposer : null;
        else if (m.st === 'reruled') { const flipped = m.answer !== m.first, to = flipped ? disputer : proposer; want = to.equals(flipped ? m.disputer : m.proposer) ? null : 'WrongPayee'; payee = want === null ? to : null; }
        else want = 'WrongState';
        const before = payee ? h.balance(s.svm, payee) : 0n;
        r = await finalize(s, m.market, { proposer, disputer, payer: s.stranger }); // a third wallet pays the fee, so bond payments are measured exactly
        if (want === null) {
          if (m.st === 'disputed') m.answer = m.first; m.st = 'final';
          if (payee) assert.equal(h.balance(s.svm, payee) - before, BigInt(h.LAMPORTS_PER_SOL / 10), `run ${run} step ${step}: the bond went to the right account`);
        }
      }
      const got = h.failed(r) ? h.errName(r) : null; tally[`${act}:${got || 'ok'}`] = (tally[`${act}:${got || 'ok'}`] || 0) + 1;
      assert.equal(got, want, `run ${run} step ${step} ${act} on ${m.st}: expected ${want || 'success'}, got ${got || 'success'}\n${h.logs(r).split('\n').slice(-3).join('\n')}`);
      // Invariants after every step, for every market.
      for (const x of ms) {
        const c = h.readClaim(s.svm, x.market), mk = h.readMarket(s.svm, x.market), st = Object.keys(c.state)[0];
        assert.equal(st, x.st === 'open' ? 'open' : x.st, `claim state of ${x.id}`);
        assert.equal(mk.resolved, x.st === 'final', 'the market is resolved exactly when the claim is final');
        if (x.st === 'final') { assert.equal(mk.winningSide, x.answer ? 1 : 2, 'resolved the way the ruling said'); assert.equal(Number(c.bond), 0, 'no bond left behind'); }
        if (x.st === 'disputed' || x.st === 'reruled') assert.equal(Number(c.bond), h.LAMPORTS_PER_SOL / 10, 'the bond is held while disputed');
      }
    }
  }
  console.log('# outcomes', JSON.stringify(tally));
});
