'use strict';
// Makes a devnet-only authority key at services/chain/.keys/authority.json (git-ignored). Never reuse a mainnet key.
const fs = require('fs'); const path = require('path'); const { Keypair } = require('@solana/web3.js');
const dir = path.join(__dirname, '..', '.keys'); const file = path.join(dir, 'authority.json');
if (fs.existsSync(file)) { console.log('exists:', Keypair.fromSecretKey(Uint8Array.from(JSON.parse(fs.readFileSync(file)))).publicKey.toBase58()); process.exit(0); }
fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
const kp = Keypair.generate(); fs.writeFileSync(file, JSON.stringify([...kp.secretKey]), { mode: 0o600 });
console.log('created:', kp.publicKey.toBase58());
