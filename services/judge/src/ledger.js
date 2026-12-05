import { appendFileSync, existsSync, readFileSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';

/** Append-only log of every ruling attempt, including ones that froze. The first settled attempt for a claim binds. */
export const readLedger = (file) => (existsSync(file) ? readFileSync(file, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)) : []);
export const firstSettled = (file, claimId) => readLedger(file).find((a) => a.claimId === claimId && a.status === 'settled');
export function appendAttempt(file, a) { mkdirSync(dirname(file), { recursive: true }); appendFileSync(file, JSON.stringify(a) + '\n'); }
