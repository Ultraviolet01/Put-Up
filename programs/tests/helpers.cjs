'use strict';
// Test helpers: a LiteSVM chain with the real pm-AMM and Metaplex programs (dumped from devnet), our program,
// judge keys, and the verdict message exactly as services/resolver signs it.
const path = require('path'); const crypto = require('crypto');
const { LiteSVM, FailedTransactionMetadata, Clock } = require('litesvm');
const { address, lamports, getTransactionDecoder } = require('@solana/kit');
const A = (pk) => address(pk.toBase58()); const decodeTx = getTransactionDecoder();
const { Keypair, PublicKey, Transaction, SystemProgram, Ed25519Program, ComputeBudgetProgram, SYSVAR_RENT_PUBKEY, SYSVAR_INSTRUCTIONS_PUBKEY, LAMPORTS_PER_SOL } = require('@solana/web3.js');
const { TOKEN_PROGRAM_ID, MINT_SIZE, createInitializeMint2Instruction, getAssociatedTokenAddressSync, createAssociatedTokenAccountIdempotentInstruction, createMintToInstruction } = require('@solana/spl-token');
const anchor = require('@anchor-lang/core');
const pm = require('../../services/chain/node_modules/@pm-amm/sdk');
const idl = require('../target/idl/putup.json');

const PM_AMM = new PublicKey('GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y'); const MPL = pm.METAPLEX_PROGRAM_ID; const PUTUP = new PublicKey(idl.address);
const pda = (...seeds) => PublicKey.findProgramAddressSync(seeds.map((s) => (typeof s === 'string' ? Buffer.from(s) : s)), PUTUP)[0];
const CONFIG = pda('config'), AUTHORITY = pda('authority');
const program = new anchor.Program(idl, { connection: {} });

function chain(putupSo = path.join(__dirname, '../target/deploy/putup.so')) {
  const svm = new LiteSVM();
  svm.addProgramFromFile(A(PUTUP), putupSo);
  svm.addProgramFromFile(A(PM_AMM), path.join(__dirname, 'fixtures/pm_amm.so'));
  svm.addProgramFromFile(A(MPL), path.join(__dirname, 'fixtures/mpl_token_metadata.so'));
  return svm;
}
function fund(svm, n = 1) { const ks = Array.from({ length: n }, () => Keypair.generate()); for (const k of ks) svm.airdrop(A(k.publicKey), lamports(BigInt(100 * LAMPORTS_PER_SOL))); return ks; }
function send(svm, payer, ixs, signers = []) {
  const tx = new Transaction(); tx.recentBlockhash = svm.latestBlockhash(); tx.feePayer = payer.publicKey;
  tx.add(ComputeBudgetProgram.setComputeUnitLimit({ units: 1_400_000 }), ...ixs); tx.sign(payer, ...signers);
  const r = svm.sendTransaction(decodeTx.decode(tx.serialize())); svm.expireBlockhash(); return r;
}
const failed = (r) => r instanceof FailedTransactionMetadata;
const logs = (r) => (failed(r) ? r.meta().logs() : r.logs()).join('\n');
const errName = (r) => (failed(r) ? (/Error Code: (\w+)/.exec(logs(r)) || [null, 'error: ' + r.toString().slice(0, 200)])[1] : null);
function setTime(svm, unix) { const c = svm.getClock(); svm.setClock(new Clock(c.slot, c.epochStartTimestamp, c.epoch, c.leaderScheduleEpoch, BigInt(unix))); }
const now = (svm) => Number(svm.getClock().unixTimestamp);

// Judges: raw ed25519 keys, as services/resolver/src/verdict.js makes them.
function judge(vendor) {
  const seed = crypto.randomBytes(32); const priv = crypto.createPrivateKey({ key: Buffer.concat([Buffer.from('302e020100300506032b657004220420', 'hex'), seed]), format: 'der', type: 'pkcs8' });
  const pub = Buffer.from(crypto.createPublicKey(priv).export({ format: 'jwk' }).x, 'base64url');
  return { vendor, pub, sign: (m) => crypto.sign(null, m, priv), arg: { key: [...pub], vendor: [...Buffer.concat([Buffer.from(vendor), Buffer.alloc(16)]).subarray(0, 16)] } };
}
const verdictMessage = (claimId, sourceHash, nonce, answer) => Buffer.from(`putup:v1|${claimId}|${sourceHash}|${nonce}|${answer ? 'TRUE' : 'FALSE'}`);
const sigIx = (j, msg) => Ed25519Program.createInstructionWithPublicKey({ publicKey: j.pub, message: msg, signature: j.sign(msg) });

function marketAccounts(marketId, collateralMint) {
  const market = pm.deriveMarketPda(PM_AMM, marketId); const yesMint = pm.deriveYesMint(PM_AMM, market), noMint = pm.deriveNoMint(PM_AMM, market);
  return { market, collateralMint, yesMint, noMint, vault: pm.deriveMarketVault(PM_AMM, market), yesMetadata: pm.deriveMetadataPda(yesMint, MPL), noMetadata: pm.deriveMetadataPda(noMint, MPL),
    tokenMetadataProgram: MPL, systemProgram: SystemProgram.programId, tokenProgram: TOKEN_PROGRAM_ID, rent: SYSVAR_RENT_PUBKEY, pmAmmProgram: PM_AMM };
}
function makeMint(svm, payer) {
  const mint = Keypair.generate();
  const r = send(svm, payer, [SystemProgram.createAccount({ fromPubkey: payer.publicKey, newAccountPubkey: mint.publicKey, lamports: LAMPORTS_PER_SOL / 10, space: MINT_SIZE, programId: TOKEN_PROGRAM_ID }),
    createInitializeMint2Instruction(mint.publicKey, 6, payer.publicKey, null)], [mint]);
  if (failed(r)) throw new Error('mint: ' + logs(r)); return mint.publicKey;
}
const data = (svm, pk) => { const a = svm.getAccount(A(pk)); if (!a.exists) throw new Error('no account ' + pk.toBase58()); return Buffer.from(a.data); };
const balance = (svm, pk) => BigInt(svm.getAccount(A(pk)).lamports);
// Tokens and pm-AMM calls for the fee test.
const pmIdl = require('../../services/chain/node_modules/@pm-amm/sdk/src/idl/pm_amm.json');
const pmCtx = (mint) => ({ program: new anchor.Program(pmIdl, { connection: {} }), programId: PM_AMM, collateralMint: mint, metaplexProgramId: MPL });
const ata = (mint, owner) => getAssociatedTokenAddressSync(mint, owner, true);
const ataIx = (payer, mint, owner) => createAssociatedTokenAccountIdempotentInstruction(payer, ata(mint, owner), owner, mint);
const mintToIx = (mint, dest, authority, amount) => createMintToInstruction(mint, dest, authority, amount);
const tokenAmount = (svm, acct) => data(svm, acct).readBigUInt64LE(64);
function readMarket(svm, market) { const d = data(svm, market); return { authority: new PublicKey(d.subarray(8, 40)), endTs: Number(d.readBigInt64LE(184)), resolved: d[312] !== 0, winningSide: d[313] }; }
const mauthPda = (market) => pda('mauth', market.toBuffer());
const claimPda = (market) => pda('claim', market.toBuffer()); const textPda = (market) => pda('text', market.toBuffer());
const readClaim = (svm, market) => program.coder.accounts.decode('claim', data(svm, claimPda(market)));
const readText = (svm, market) => program.coder.accounts.decode('claimText', data(svm, textPda(market)));

module.exports = { anchor, program, pm, PM_AMM, PUTUP, CONFIG, AUTHORITY, SYSVAR_INSTRUCTIONS_PUBKEY, SystemProgram, LAMPORTS_PER_SOL, Keypair, PublicKey,
  TOKEN_PROGRAM_ID, chain, fund, send, data, balance, pmCtx, ata, ataIx, mintToIx, tokenAmount, mauthPda, failed, logs, errName, setTime, now, judge, verdictMessage, sigIx, marketAccounts, makeMint, readMarket, claimPda, textPda, readClaim, readText };
