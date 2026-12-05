import { verifyVerdict, tally, ANSWERS } from './verdict.js';

export const DEFAULT_POLICY = { threshold: 2, minProviders: 2, minBond: 1 };
const HASH = /^sha256:[0-9a-f]{64}$/;

/** open -> frozen (challenge opened) -> settled (ruling reached) or disputed (all judges answered, no ruling). Functions return a new market. */
export function createMarket({ id, text, settleBy }) {
  if (!Number.isFinite(settleBy)) throw coded('bad_settle_by');
  return { id, text, settleBy, status: 'open', challenge: null, ruling: null };
}

export function openChallenge(market, { challenger, bond, sourceHash, nonce }, now, policy = DEFAULT_POLICY) {
  if (market.status !== 'open') throw coded('not_open');
  if (now < market.settleBy) throw coded('too_early');
  if (!challenger || typeof challenger !== 'string') throw coded('bad_challenger');
  if (!(bond >= policy.minBond)) throw coded('bond_too_small');
  if (!HASH.test(sourceHash ?? '')) throw coded('bad_source_hash');
  if (!nonce || typeof nonce !== 'string' || nonce.length > 64) throw coded('bad_nonce');
  return { ...market, status: 'frozen', challenge: { challenger, bond, sourceHash, nonce, openedAt: now, verdicts: [] } };
}

export function addVerdict(market, { judgeId, answer, signature }, registry, policy = DEFAULT_POLICY) {
  if (market.status !== 'frozen') throw coded('not_frozen');
  if (!ANSWERS.includes(answer)) throw coded('bad_answer');
  const judge = registry.find((j) => j.id === judgeId);
  if (!judge) throw coded('unknown_judge');
  const c = market.challenge;
  if (c.verdicts.some((v) => v.judgeId === judgeId)) throw coded('already_answered');
  const ok = verifyVerdict({ publicKey: judge.key, marketId: market.id, sourceHash: c.sourceHash, nonce: c.nonce, answer, signature });
  if (!ok) throw coded('bad_signature');
  const verdicts = [...c.verdicts, { judgeId, answer, signature }];
  const result = tally(verdicts, registry, policy);
  const next = { ...market, challenge: { ...c, verdicts } };
  if (result.status === 'ruled') return { ...next, status: 'settled', ruling: result.answer };
  if (result.status === 'disputed') return { ...next, status: 'disputed' };
  return next;
}

/** Trading is only allowed while open. Freezing at challenge time stops bets on a verdict someone has already seen. */
export const canTrade = (market) => market.status === 'open';

function coded(code) { return Object.assign(new Error(code), { code }); }
