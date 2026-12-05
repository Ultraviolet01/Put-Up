import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { generateJudgeKey } from '../../resolver/src/verdict.js';

const here = dirname(fileURLToPath(import.meta.url));

/**
 * Judges come from JUDGES_CONFIG (a JSON array) or this default. Each judge is a different vendor.
 * Anthropic and Gemini have defaults (Haiku 5.5, Gemini 3.5 Flash-Lite: stable, low thinking, short JSON replies).
 * The default is two vendors: a ruling needs two matching answers from two different vendors. Add a third
 * (for example OpenAI, kind 'openai', with a model you choose) through JUDGES_CONFIG; we never guess a model name.
 */
export function loadJudges(env = process.env) {
  if (env.JUDGES_CONFIG) return JSON.parse(env.JUDGES_CONFIG);
  return [
    { id: 'judge-a', provider: 'Anthropic', kind: 'anthropic', model: env.JUDGE_ANTHROPIC_MODEL || 'claude-haiku-5-5', keyEnv: 'ANTHROPIC_API_KEY' },
    { id: 'judge-c', provider: 'Google', kind: 'gemini', model: env.JUDGE_GEMINI_MODEL || 'gemini-3.5-flash-lite', keyEnv: 'GEMINI_API_KEY' },
  ];
}

/** Each judge signs with its own ed25519 key. Made on first use and kept in .keys/ (git-ignored). */
export function loadJudgeKeys(judges, file = join(here, '..', '.keys', 'judges.json')) {
  const keys = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : {};
  let changed = false;
  for (const j of judges) if (!keys[j.id]) { keys[j.id] = generateJudgeKey(); changed = true; }
  if (changed) { mkdirSync(dirname(file), { recursive: true, mode: 0o700 }); writeFileSync(file, JSON.stringify(keys, null, 2), { mode: 0o600 }); }
  return keys;
}

/** The public half, in the form the resolver's registry wants. */
export const registryFor = (judges, keys) => judges.map((j) => ({ id: j.id, provider: j.provider, key: keys[j.id].publicKey }));
