'use strict';
// Admin of the funder rewards program (devnet): hand the admin role to another wallet, or cancel that.
// The new admin accepts in the app (Admin tab) after 60 seconds. Uses .keys/authority.json (the current admin; never printed).
// Usage: node scripts/rewards-admin.cjs propose <new admin public address> | cancel
const fs = require('fs'); const path = require('path'); const { Connection, Keypair, PublicKey, SystemProgram } = require('@solana/web3.js');
const { AnchorProvider, Wallet, Program } = require('@anchor-lang/core'); const { DEVNET_RPC, assertDevnet } = require('../src/config.cjs'); const idl = require('../src/rewards-idl.json');
const [cmd, to] = process.argv.slice(2);
(async () => {
  const kp = Keypair.fromSecretKey(Uint8Array.from(JSON.parse(fs.readFileSync(path.join(__dirname, '..', '.keys', 'authority.json')))));
  const p = new Program(idl, new AnchorProvider(new Connection(assertDevnet(process.env.PUTUP_RPC || DEVNET_RPC), 'confirmed'), new Wallet(kp), { commitment: 'confirmed' }));
  const R = new PublicKey(idl.address), pda = (s) => PublicKey.findProgramAddressSync([Buffer.from(s)], R)[0];
  if (cmd === 'propose' && to) { const sig = await p.methods.proposeAdmin(new PublicKey(to)).accountsStrict({ admin: kp.publicKey, config: pda('config'), handover: pda('handover'), systemProgram: SystemProgram.programId }).rpc();
    console.log(`proposed ${to} as admin. It can accept in the app's Admin tab after 60 seconds. tx ${sig}`); }
  else if (cmd === 'cancel') console.log('cancelled. tx', await p.methods.cancelAdmin().accountsStrict({ admin: kp.publicKey, config: pda('config'), handover: pda('handover') }).rpc());
  else { console.error('usage: node scripts/rewards-admin.cjs propose <address> | cancel'); process.exit(2); }
})().catch((e) => { console.error('failed:', e.message, e.logs ? '\n' + e.logs.slice(-4).join('\n') : ''); process.exit(1); });
