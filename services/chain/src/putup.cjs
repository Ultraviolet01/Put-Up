'use strict';
// Client for Put Up's own program (programs/putup), which sits on top of pm-AMM.
// The program is the authority of every market it creates; it resolves only from judge
// signatures it checks on chain. See programs/putup/src/lib.rs.
const { PublicKey, SystemProgram, SYSVAR_RENT_PUBKEY, SYSVAR_INSTRUCTIONS_PUBKEY, Ed25519Program, ComputeBudgetProgram } = require('@solana/web3.js');
const { TOKEN_PROGRAM_ID } = require('@solana/spl-token');
const anchor = require('@anchor-lang/core'); const pm = require('@pm-amm/sdk');
const idl = require('./putup-idl.json'); const { programId: PM_AMM } = require('./chain.cjs');

const PUTUP = new PublicKey(idl.address);
const pda = (...s) => PublicKey.findProgramAddressSync(s.map((x) => (typeof x === 'string' ? Buffer.from(x) : x)), PUTUP)[0];
const CONFIG = pda('config'), AUTHORITY = pda('authority'); const claimPda = (market) => pda('claim', market.toBuffer());
const vendorBytes = (v) => [...Buffer.concat([Buffer.from(v), Buffer.alloc(16)]).subarray(0, 16)];
const judgeArg = ({ publicKey, vendor }) => ({ key: [...Buffer.from(publicKey, 'base64url')], vendor: vendorBytes(vendor) });
const verdictMessage = (claimId, sourceHash, nonce, answer) => Buffer.from(`putup:v1|${claimId}|${sourceHash}|${nonce}|${answer}`, 'utf8');
const program = (provider) => new anchor.Program(idl, provider);
const cu = () => ComputeBudgetProgram.setComputeUnitLimit({ units: 400_000 });

function marketAccounts(marketId, collateralMint) {
  const market = pm.deriveMarketPda(PM_AMM, marketId); const yesMint = pm.deriveYesMint(PM_AMM, market), noMint = pm.deriveNoMint(PM_AMM, market);
  return { market, collateralMint, yesMint, noMint, vault: pm.deriveMarketVault(PM_AMM, market), yesMetadata: pm.deriveMetadataPda(yesMint), noMetadata: pm.deriveMetadataPda(noMint),
    tokenMetadataProgram: pm.METAPLEX_PROGRAM_ID, systemProgram: SystemProgram.programId, tokenProgram: TOKEN_PROGRAM_ID, rent: SYSVAR_RENT_PUBKEY, pmAmmProgram: PM_AMM };
}

async function initialize(provider, { judges, timelockSecs, disputeSecs, bondLamports }) {
  return program(provider).methods.initialize(judges.map(judgeArg), new anchor.BN(timelockSecs), new anchor.BN(disputeSecs), new anchor.BN(bondLamports))
    .accountsStrict({ admin: provider.wallet.publicKey, config: CONFIG, authority: AUTHORITY, systemProgram: SystemProgram.programId }).rpc();
}
async function createMarket(provider, { marketId, endTs, claimId, initialPriceBps = 5000, collateralMint, rentLamports = 60_000_000 }) {
  const acc = marketAccounts(marketId, collateralMint);
  const sig = await program(provider).methods.createMarket(new anchor.BN(marketId), new anchor.BN(endTs), claimId, initialPriceBps, new anchor.BN(rentLamports))
    .accountsStrict({ admin: provider.wallet.publicKey, config: CONFIG, authority: AUTHORITY, claim: claimPda(acc.market), ...acc }).preInstructions([cu()]).rpc();
  return { signature: sig, market: acc.market };
}
/** verdicts: [{ publicKey (base64url raw), signature (base64url) }] all over the same message. */
async function proposeRuling(provider, { market, claimId, sourceHash, nonce, answer, verdicts }) {
  const msg = verdictMessage(claimId, sourceHash, nonce, answer);
  const sigs = verdicts.map((v) => Ed25519Program.createInstructionWithPublicKey({ publicKey: Buffer.from(v.publicKey, 'base64url'), message: msg, signature: Buffer.from(v.signature, 'base64url') }));
  return program(provider).methods.proposeRuling(sourceHash, nonce, answer === 'TRUE')
    .accountsStrict({ proposer: provider.wallet.publicKey, config: CONFIG, authority: AUTHORITY, claim: claimPda(market), market, instructions: SYSVAR_INSTRUCTIONS_PUBKEY }).preInstructions(sigs).rpc();
}
async function finalize(provider, { market, proposer, disputer }) {
  return program(provider).methods.finalize().accountsStrict({ config: CONFIG, authority: AUTHORITY, claim: claimPda(market), market, proposer, disputer, pmAmmProgram: PM_AMM }).preInstructions([cu()]).rpc();
}
const fetchConfig = (provider) => program(provider).account.config.fetchNullable(CONFIG);
const fetchClaim = (provider, market) => program(provider).account.claim.fetchNullable(claimPda(market));

module.exports = { PUTUP, CONFIG, AUTHORITY, claimPda, verdictMessage, marketAccounts, initialize, createMarket, proposeRuling, finalize, fetchConfig, fetchClaim, judgeArg };
