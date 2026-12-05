'use strict';
// Devnet only. The same program ID also runs on mainnet with real USDC, so every
// constant here is the devnet one and connect() refuses any other cluster.
const PROGRAM_ID = 'GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y';
const USDC_MINT = '3WQ8hCqTNwjrh8WzE2XyoZoUrd1miPcwWfMkmFPUMEWZ'; // devnet mock USDC, 6 decimals
const DEVNET_RPC = 'https://api.devnet.solana.com';
const FAUCET_URL = 'https://pm-amm-devnet.vercel.app/api/faucet';

/** Refuse anything that is not a devnet endpoint. Real USDC lives on the same program ID. */
function assertDevnet(rpcUrl) {
  const u = new URL(rpcUrl);
  if (!/devnet/i.test(u.hostname + u.pathname + u.search)) {
    throw Object.assign(new Error(`Refusing ${u.hostname}: Put Up only talks to devnet. Set PUTUP_RPC to a devnet URL.`), { code: 'not_devnet' });
  }
  return rpcUrl;
}

module.exports = { PROGRAM_ID, USDC_MINT, DEVNET_RPC, FAUCET_URL, assertDevnet };
