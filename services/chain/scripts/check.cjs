'use strict';
// Read-only. Needs no key. Lists pm-AMM markets on devnet and shows the ones Put Up made.
const { readClient, viewMarket } = require('../src/chain.cjs');
(async () => {
  const client = readClient();
  const all = await client.fetchAllMarkets();
  const views = all.map(({ publicKey, account }) => viewMarket(publicKey, account));
  const ours = views.filter((v) => v.claimId);
  console.log(`devnet pm-AMM markets: ${views.length}, made by Put Up: ${ours.length}`);
  for (const v of (ours.length ? ours : views.slice(0, 3))) console.log(' ', v.state.padEnd(7), v.pda, JSON.stringify(v.name), v.result || '');
})().catch((e) => { console.error('check failed:', e.message); process.exit(1); });
