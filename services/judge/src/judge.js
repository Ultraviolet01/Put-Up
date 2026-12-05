import { signVerdict } from '../../resolver/src/verdict.js';
import { askModel } from './providers.js';
import { parseVerdict } from './parse.js';
import { judgePrompt } from './prompt.js';

/**
 * Ask every judge about one claim and one saved copy of the source, in parallel.
 * A judge that cannot answer (no key, timeout, unreadable reply, UNDETERMINED) is recorded with answer null and signs nothing.
 * `signed` entries are exactly what the resolver's addVerdict wants: { judgeId, answer, signature }.
 */
export async function runJudges({ claim, settleOn, today, sourceText, sourceHash, marketId, nonce, judges, keys, ask = askModel, askOpts }) {
  const prompt = judgePrompt({ claim, settleOn, today, sourceText });
  const results = await Promise.all(judges.map(async (j) => {
    const base = { judgeId: j.id, provider: j.provider, model: j.model };
    try {
      const v = parseVerdict(await ask(j, prompt, askOpts));
      if (!v.ok) return { ...base, answer: null, reason: v.reason };
      if (!v.answer) return { ...base, answer: null, reason: v.reason || 'not enough in the source to decide', undetermined: true };
      const signature = signVerdict(keys[j.id].privateKey, { marketId, sourceHash, nonce, answer: v.answer });
      return { ...base, answer: v.answer, reason: v.reason, signature };
    } catch (e) { return { ...base, answer: null, reason: e.message, error: e.code || 'error' }; }
  }));
  return { results, signed: results.filter((r) => r.answer).map(({ judgeId, answer, signature }) => ({ judgeId, answer, signature })) };
}
