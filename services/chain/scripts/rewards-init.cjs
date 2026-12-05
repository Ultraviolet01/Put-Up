'use strict';
// One-time, devnet: set up the funder rewards program (1% of each bet to the market's pool funders, 0.5% to Put Up's treasury)
// and create the treasury's USDC account. Usage: node scripts/rewards-init.cjs
const fs = require('fs'); const path = require('path');
const { Connection, Keypair, PublicKey, Transaction, SystemProgram, sendAndConfirmTransaction } = require('@solana/web3.js');
const { AnchorProvider, Wallet, Program } = require('@anchor-lang/core');
const { getAssociatedTokenAddressSync, createAssociatedTokenAccountIdempotentInstruction } = require('@solana/spl-token');
const { DEVNET_RPC, USDC_MINT, assertDevnet } = require('../src/config.cjs'); const idl = require('../src/rewards-idl.json');
const kp = Keypair.fromSecretKey(Uint8Array.from(JSON.parse(fs.readFileSync(path.join(__dirname, '..', '.keys', 'authority.json')))));
const FUNDER_BPS = 100, PLATFORM_BPS = 50;
(async () => {
  const conn = new Connection(assertDevnet(process.env.PUTUP_RPC || DEVNET_RPC), 'confirmed');
  const program = new Program(idl, new AnchorProvider(conn, new Wallet(kp), { commitment: 'confirmed' }));
  const R = new PublicKey(idl.address), mint = new PublicKey(USDC_MINT), config = PublicKey.findProgramAddressSync([Buffer.from('config')], R)[0];
  const treasury = getAssociatedTokenAddressSync(mint, config, true);
  let initializeTx = null;
  if (!(await conn.getAccountInfo(config))) initializeTx = await program.methods.initialize(FUNDER_BPS, PLATFORM_BPS).accountsStrict({ admin: kp.publicKey, config, mint, systemProgram: SystemProgram.programId }).rpc();
  const treasuryTx = await sendAndConfirmTransaction(conn, new Transaction().add(createAssociatedTokenAccountIdempotentInstruction(kp.publicKey, treasury, config, mint)), [kp]);
  const c = await program.account.config.fetch(config);
  const out = { program: R.toBase58(), config: config.toBase58(), treasury: treasury.toBase58(), admin: c.admin.toBase58(), mint: c.mint.toBase58(), funderBps: c.funderBps, platformBps: c.platformBps, initializeTx, treasuryTx };
  fs.writeFileSync(path.join(__dirname, '..', 'rewards.json'), JSON.stringify(out, null, 2)); console.log(JSON.stringify(out, null, 2));
})().catch((e) => { console.error('init failed:', e.message, e.logs ? '\n' + e.logs.slice(-5).join('\n') : ''); process.exit(1); });
