'use strict';
const SIDE = { TRUE: 'yes', FALSE: 'no' };

/**
 * Resolve the on-chain market from a ruling. pm-AMM lets only the market creator resolve, so this
 * is the one place Put Up holds a key. It is guarded: it only signs when the resolver service has
 * a settled ruling for this exact claim, and the chain says the market has ended and is unresolved.
 * It does not make resolution trustless. The ruling and judge signatures are public so anyone can
 * check that the key was used as the judges ruled.
 */
async function settleOnChain({ client, marketPda, claimId, resolverMarket, now = () => Math.floor(Date.now() / 1000) }) {
  const fail = (code, msg) => { throw Object.assign(new Error(msg), { code }); };
  if (!resolverMarket || resolverMarket.status !== 'settled') fail('not_settled', 'The resolver has no settled ruling for this market.');
  if (resolverMarket.id !== claimId) fail('claim_mismatch', 'The ruling is for a different claim.');
  const side = SIDE[resolverMarket.ruling];
  if (!side) fail('bad_ruling', `Unknown ruling ${resolverMarket.ruling}.`);
  const acct = await client.fetchMarket(marketPda);
  if (!acct) fail('no_market', 'No such market on chain.');
  const name = Buffer.from(acct.name).toString('utf8').replace(/\0+$/, '');
  if (name !== `putup:${claimId}`) fail('name_mismatch', `On-chain market is named ${name}, not putup:${claimId}.`);
  if (acct.resolved) fail('already_resolved', 'This market is already resolved on chain.');
  if (now() < Number(acct.endTs)) fail('not_ended', 'The market has not reached its end time on chain.');
  const signature = await client.send.resolveMarket(marketPda, side);
  return { signature, side, ruling: resolverMarket.ruling };
}

module.exports = { settleOnChain, SIDE };
