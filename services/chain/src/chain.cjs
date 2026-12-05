'use strict';
const { Connection, PublicKey } = require('@solana/web3.js');
const { PmAmmClient } = require('@pm-amm/sdk');
const { PROGRAM_ID, USDC_MINT, DEVNET_RPC, assertDevnet } = require('./config.cjs');

const programId = new PublicKey(PROGRAM_ID);
const mint = new PublicKey(USDC_MINT);

/** On-chain names are 1..64 bytes, so the name carries the claim id and the text stays in the resolver. */
const marketNameFor = (claimId) => {
  if (!/^[0-9a-f]{16}$/.test(claimId)) throw Object.assign(new Error('claim id must be 16 hex characters'), { code: 'bad_claim_id' });
  return `putup:${claimId}`;
};

const nameOf = (account) => Buffer.from(account.name).toString('utf8').replace(/\0+$/, '');
const claimIdFromName = (name) => (/^putup:([0-9a-f]{16})$/.exec(name) || [])[1] || null;

function readClient(rpcUrl = process.env.PUTUP_RPC || DEVNET_RPC) {
  return PmAmmClient.readOnly(new Connection(assertDevnet(rpcUrl), 'confirmed'), programId, mint);
}
function signingClient(provider) {
  assertDevnet(provider.connection.rpcEndpoint);
  return PmAmmClient.fromProvider(provider, programId, mint);
}

/** Plain view of an on-chain market. `trueCents` is the TRUE share price; NO is the rest. */
function viewMarket(publicKey, a, nowSecs = Math.floor(Date.now() / 1000)) {
  const endTs = Number(a.endTs);
  const state = a.resolved ? 'settled' : nowSecs >= endTs ? 'ended' : 'open';
  return { pda: publicKey.toBase58(), name: nameOf(a), claimId: claimIdFromName(nameOf(a)), authority: a.authority.toBase58(), endTs, state,
    result: a.resolved ? (a.winningSide === 1 ? 'TRUE' : 'FALSE') : null };
}

module.exports = { programId, mint, marketNameFor, claimIdFromName, nameOf, readClient, signingClient, viewMarket };
