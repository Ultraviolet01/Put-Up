'use strict';
// Exact swap quotes for the pm-AMM program, fee included.
// Ported to JavaScript from pm-AMM's examples/helpers/pm-amm-helpers.ts (MIT, sparkfun-labs/pm-amm),
// which says to copy it into your project. Why it exists: stored reserves are as of the last accrual,
// and every swap first accrues, so quoting stored reserves overstates the output on a quiet market.
const { capitalPhi, i80f48ToNumber, phi } = require('@pm-amm/sdk/math');
const FEE_BPS = 200, Z_CLAMP = 5.9;
const nowSecs = () => Math.floor(Date.now() / 1000);

/** State of a market as the program would see it at `now`, after accrual. Reserves are raw 6-dp units. */
function marketState(m, now = nowSecs()) {
  const endTs = Number(m.endTs), lZero = i80f48ToNumber(m.lZero);
  const lEff = lZero * Math.sqrt(Math.max(endTs - now, 1));
  const lLast = lZero * Math.sqrt(Math.max(endTs - Number(m.lastAccrualTs), 1));
  const scale = lLast > 0 ? lEff / lLast : 0;
  const x = i80f48ToNumber(m.reserveYes) * scale, y = i80f48ToNumber(m.reserveNo) * scale;
  const winner = m.winningSide === 1 ? 'yes' : m.winningSide === 2 ? 'no' : null;
  const price = winner ? (winner === 'yes' ? 1 : 0) : lEff > 0 ? capitalPhi((y - x) / lEff) : 0.5;
  return { x, y, lEff, price, expired: now >= endTs, resolved: !!m.resolved, winner };
}

const base = (u) => u * capitalPhi(u) + phi(u);
function solveU(f, target, increasing) {
  let lo = -40, hi = 40;
  for (let i = 0; i < 200; i++) { const mid = (lo + hi) / 2, v = f(mid); if (increasing ? v < target : v > target) lo = mid; else hi = mid; }
  return (lo + hi) / 2;
}
const xFromY = (y, L) => y - L * solveU(base, y / L, true);
const yFromX = (x, L) => x + solveU((v) => base(v) - v, x / L, false) * L;

function curveOut(s, dir, dIn) {
  const { x, y, lEff: L } = s, clampZ = (z) => Math.max(-Z_CLAMP, Math.min(Z_CLAMP, z));
  switch (dir) {
    case 'usdcToYes': return dIn + (x - xFromY(y + dIn, L));
    case 'usdcToNo': return dIn + (y - yFromX(x + dIn, L));
    case 'yesToUsdc': return y - L * base(clampZ((y - x - dIn) / L));
    case 'noToUsdc': { const z = clampZ((y - x + dIn) / L); return x - L * (base(z) - z); }
    case 'yesToNo': return y - yFromX(x + dIn, L);
    case 'noToYes': return x - xFromY(y + dIn, L);
    default: throw new Error('unknown direction ' + dir);
  }
}

/** Quote `amountIn` raw 6-dp units. Returns what you receive, the fee, and the average price. */
function quoteSwap(m, direction, amountIn, now = nowSecs()) {
  const s = marketState(m, now);
  if (s.resolved || s.expired) throw Object.assign(new Error('market is resolved or ended: no swaps'), { code: 'closed' });
  const usdcIn = direction === 'usdcToYes' || direction === 'usdcToNo', usdcOut = direction === 'yesToUsdc' || direction === 'noToUsdc';
  const feeIn = usdcIn ? Math.floor((amountIn * FEE_BPS) / 10000) : 0;
  const gross = Math.max(Math.floor(curveOut(s, direction, amountIn - feeIn)), 0);
  const feeOut = usdcOut ? Math.floor((gross * FEE_BPS) / 10000) : 0;
  const out = gross - feeOut;
  return { out, fee: feeIn + feeOut, avgPrice: amountIn > 0 ? amountIn / out : 0, outPerIn: amountIn > 0 ? out / amountIn : 0 };
}
const minOutput = (q, slippageBps = 100) => Math.floor((q.out * (10000 - slippageBps)) / 10000);

module.exports = { marketState, quoteSwap, minOutput };
