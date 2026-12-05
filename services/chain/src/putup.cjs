'use strict';
// Client for Put Up's own program (programs/putup), which sits on top of pm-AMM.
// The program is the authority of every market it creates; it resolves only from judge
// signatures it checks on chain. See programs/putup/src/lib.rs.
const { PublicKey, SystemProgram, SYSVAR_RENT_PUBKEY, SYSVAR_INSTRUCTIONS_PUBKEY, Ed25519Program, ComputeBudgetProgram } = require('@solana/web3.js');
const { TOKEN_PROGRAM_ID, getAssociatedTokenAddressSync, createAssociatedTokenAccountIdempotentInstruction } = require('@solana/spl-token');
const anchor = require('@anchor-lang/core'); const pm = require('@pm-amm/sdk');
const idl = require('./putup-idl.json'); const { programId: PM_AMM } = require('./chain.cjs');

const PUTUP = new PublicKey(idl.address);
const pda = (...s) => PublicKey.findProgramAddressSync(s.map((x) => (typeof x === 'string' ? Buffer.from(x) : x)), PUTUP)[0];
const CONFIG = pda('config'), AUTHORITY = pda('authority'); const claimPda = (market) => pda('claim', market.toBuffer()); const textPda = (market) => pda('text', market.toBuffer()); const mauthPda = (market) => pda('mauth', market.toBuffer());
/** The market's authority as the chain holds it: its own PDA (v3) or the shared one (earlier markets). */
const authorityOf = async (connection, market) => new PublicKey((await connection.getAccountInfo(market)).data.subarray(8, 40));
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
/** Anyone can create. `text` is the claim exactly as normalizeClaim returns it; `claimId` must be its id. */
async function createMarket(provider, { marketId, endTs, claimId, text, source = '', initialPriceBps = 5000, collateralMint, rentLamports = 60_000_000 }) {
  const acc = marketAccounts(marketId, collateralMint);
  const sig = await program(provider).methods.createMarket(new anchor.BN(marketId), new anchor.BN(endTs), claimId, initialPriceBps, new anchor.BN(rentLamports), text, source)
    .accountsStrict({ creator: provider.wallet.publicKey, config: CONFIG, authority: mauthPda(acc.market), claim: claimPda(acc.market), claimText: textPda(acc.market), ...acc }).preInstructions([cu()]).rpc();
  return { signature: sig, market: acc.market };
}
/** verdicts: [{ publicKey (base64url raw), signature (base64url) }] all over the same message. */
async function proposeRuling(provider, { market, claimId, sourceHash, nonce, answer, verdicts }) {
  const msg = verdictMessage(claimId, sourceHash, nonce, answer);
  const sigs = verdicts.map((v) => Ed25519Program.createInstructionWithPublicKey({ publicKey: Buffer.from(v.publicKey, 'base64url'), message: msg, signature: Buffer.from(v.signature, 'base64url') }));
  return program(provider).methods.proposeRuling(sourceHash, nonce, answer === 'TRUE')
    .accountsStrict({ proposer: provider.wallet.publicKey, config: CONFIG, authority: await authorityOf(provider.connection, market), claim: claimPda(market), market, instructions: SYSVAR_INSTRUCTIONS_PUBKEY }).preInstructions(sigs).rpc();
}
async function finalize(provider, { market, proposer, disputer }) {
  return program(provider).methods.finalize().accountsStrict({ config: CONFIG, authority: await authorityOf(provider.connection, market), claim: claimPda(market), market, proposer, disputer, pmAmmProgram: PM_AMM }).preInstructions([cu()]).rpc();
}
/** Send a v3 market's creator fees to its creator. Anyone can send this; only the creator receives. */
async function claimCreatorFees(provider, { market, collateralMint, creator }) {
  const mauth = mauthPda(market), fee = getAssociatedTokenAddressSync(collateralMint, mauth, true), dest = getAssociatedTokenAddressSync(collateralMint, creator, true), me = provider.wallet.publicKey;
  return program(provider).methods.claimCreatorFees().accountsStrict({ market, claimText: textPda(market), authority: mauth, feeAccount: fee, creatorAccount: dest, tokenProgram: TOKEN_PROGRAM_ID })
    .preInstructions([createAssociatedTokenAccountIdempotentInstruction(me, fee, mauth, collateralMint), createAssociatedTokenAccountIdempotentInstruction(me, dest, creator, collateralMint)]).rpc();
}
const fetchConfig = (provider) => program(provider).account.config.fetchNullable(CONFIG);
const fetchClaim = (provider, market) => program(provider).account.claim.fetchNullable(claimPda(market));
const fetchClaimText = (provider, market) => program(provider).account.claimText.fetchNullable(textPda(market));
/** Every market created through the program since texts were stored on chain: [{ market, creator, text, source }]. */
async function listMarkets(provider) { return (await program(provider).account.claimText.all()).map(({ account: a }) => ({ market: a.market, creator: a.creator, text: a.text, source: a.source })); }

module.exports = { PUTUP, CONFIG, AUTHORITY, claimPda, textPda, mauthPda, authorityOf, claimCreatorFees, fetchClaimText, listMarkets, verdictMessage, marketAccounts, initialize, createMarket, proposeRuling, finalize, fetchConfig, fetchClaim, judgeArg };
