import { createPublicKey, createPrivateKey, sign, verify, generateKeyPairSync } from 'node:crypto';

export const ANSWERS = ['TRUE', 'FALSE'];

/** The exact bytes a judge signs. The prefix stops a signature being reused anywhere else. */
export function verdictMessage({ marketId, sourceHash, nonce, answer }) {
  return Buffer.from(`putup:v1|${marketId}|${sourceHash}|${nonce}|${answer}`, 'utf8');
}

/** Registry keys are raw 32-byte ed25519 public keys, base64url: the same form Solana uses. */
function publicKeyFromRaw(x) {
  return createPublicKey({ key: { kty: 'OKP', crv: 'Ed25519', x }, format: 'jwk' });
}

export function verifyVerdict({ publicKey, marketId, sourceHash, nonce, answer, signature }) {
  if (!ANSWERS.includes(answer)) return false;
  try {
    return verify(null, verdictMessage({ marketId, sourceHash, nonce, answer }), publicKeyFromRaw(publicKey), Buffer.from(signature, 'base64url'));
  } catch {
    return false;
  }
}

/**
 * Count valid verdicts. `policy.threshold` matching answers are needed, and they must come from
 * at least `policy.minProviders` different providers. If every judge has answered and nobody
 * reached the bar, the challenge is disputed.
 */
export function tally(verdicts, registry, policy) {
  const byAnswer = { TRUE: [], FALSE: [] };
  for (const v of verdicts) {
    const judge = registry.find((j) => j.id === v.judgeId);
    if (judge) byAnswer[v.answer].push(judge);
  }
  const reached = ANSWERS.filter((a) => byAnswer[a].length >= policy.threshold && new Set(byAnswer[a].map((j) => j.provider)).size >= policy.minProviders);
  if (reached.length === 1) return { status: 'ruled', answer: reached[0], counts: counts(byAnswer) };
  if (reached.length > 1 || verdicts.length >= registry.length) return { status: 'disputed', counts: counts(byAnswer) };
  return { status: 'pending', counts: counts(byAnswer) };
}

const counts = (b) => ({ TRUE: b.TRUE.length, FALSE: b.FALSE.length });

/** Test helper: a judge keypair, with the public key in registry form. */
export function generateJudgeKey() {
  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  return { publicKey: publicKey.export({ format: 'jwk' }).x, privateKey: privateKey.export({ format: 'pem', type: 'pkcs8' }) };
}

export function signVerdict(privateKeyPem, fields) {
  return sign(null, verdictMessage(fields), createPrivateKey(privateKeyPem)).toString('base64url');
}
