'use strict';
// One-time, devnet: register the judges with Put Up's program. Public keys only; private keys stay in services/judge/.keys.
// Judge changes after this wait out the timelock on chain. Usage: node scripts/program-init.cjs
const fs = require('fs'); const path = require('path'); const { Connection, Keypair } = require('@solana/web3.js'); const { AnchorProvider, Wallet } = require('@anchor-lang/core');
const { DEVNET_RPC, assertDevnet } = require('../src/config.cjs'); const P = require('../src/putup.cjs');
const kp = Keypair.fromSecretKey(Uint8Array.from(JSON.parse(fs.readFileSync(path.join(__dirname, '..', '.keys', 'authority.json')))));
const keys = JSON.parse(fs.readFileSync(path.join(__dirname, '..', '..', 'judge', '.keys', 'judges.json')));
const SETTINGS = { timelockSecs: 24 * 3600, disputeSecs: 300, bondLamports: 50_000_000 }; // 24 h for judge changes, 5 min to dispute, 0.05 SOL bond
(async () => {
  const provider = new AnchorProvider(new Connection(assertDevnet(process.env.PUTUP_RPC || DEVNET_RPC), 'confirmed'), new Wallet(kp), { commitment: 'confirmed' });
  const existing = await P.fetchConfig(provider); if (existing) { console.log('already initialized:', existing.judges.length, 'judges'); return; }
  const judges = [{ publicKey: keys['judge-a'].publicKey, vendor: 'anthropic' }, { publicKey: keys['judge-c'].publicKey, vendor: 'google' }];
  const sig = await P.initialize(provider, { judges, ...SETTINGS });
  const out = { program: P.PUTUP.toBase58(), config: P.CONFIG.toBase58(), authority: P.AUTHORITY.toBase58(), judges, ...SETTINGS, initializeTx: sig };
  fs.writeFileSync(path.join(__dirname, '..', 'program.json'), JSON.stringify(out, null, 2)); console.log(JSON.stringify(out, null, 2));
})().catch((e) => { console.error('init failed:', e.message, e.logs ? '\n' + e.logs.slice(-5).join('\n') : ''); process.exit(1); });
