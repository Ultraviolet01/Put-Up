'use strict';
// Read-only, no keys: checks Put Up's program and everything it owns on Solana devnet.
//   1. the program: who can upgrade it (or that nobody can), and its code hash
//   2. the config: admin, judges (and that they are the public halves of our judge keys, if those are on this machine), timelock, window, bond
//   3. nothing pending: no judge-list change and no admin handover waiting
//   4. every market the program created: authority is the program, the claim text hashes to the market's claim id, claim state vs market state
// Usage: node scripts/verify-onchain.cjs [path/to/putup.so to compare]
const fs = require('fs'); const path = require('path'); const crypto = require('crypto');
const { Connection, PublicKey } = require('@solana/web3.js'); const { AnchorProvider } = require('@anchor-lang/core');
const P = require('../src/putup.cjs'); const { readClient, viewMarket } = require('../src/chain.cjs'); const { DEVNET_RPC } = require('../src/config.cjs');
const LOADER = new PublicKey('BPFLoaderUpgradeab1e11111111111111111111111');
let bad = 0; const ok = (m) => console.log('ok  ', m); const no = (m) => { bad++; console.log('FAIL', m); }; const note = (m) => console.log('note', m);
(async () => {
  const conn = new Connection(process.env.PUTUP_RPC || DEVNET_RPC, 'confirmed'); const provider = new AnchorProvider(conn, { publicKey: PublicKey.default }, {});
  const { normalizeClaim } = await import('../../resolver/src/claim.js');
  // 1. Program
  const prog = await conn.getAccountInfo(P.PUTUP); if (!prog || !prog.executable) { no('program account missing or not executable'); return finish(); }
  const dataAddr = new PublicKey(prog.data.subarray(4, 36)); const pd = await conn.getAccountInfo(dataAddr);
  const hasAuth = pd.data[12] === 1; const upgrader = hasAuth ? new PublicKey(pd.data.subarray(13, 45)).toBase58() : null; const code = pd.data.subarray(45);
  if (upgrader) note(`program ${P.PUTUP.toBase58()} can still be upgraded by ${upgrader}`); else ok(`program ${P.PUTUP.toBase58()} is immutable: no upgrade authority`);
  const so = process.argv[2]; if (so && fs.existsSync(so)) { const local = fs.readFileSync(so); const same = code.subarray(0, local.length).equals(local) && !code.subarray(local.length).some((b) => b !== 0);
    (same ? ok : no)(`deployed code ${same ? 'is byte-identical to' : 'DIFFERS from'} ${so} (sha256 ${crypto.createHash('sha256').update(local).digest('hex').slice(0, 16)}…)`); }
  // 2. Config
  const cfg = await P.fetchConfig(provider); if (!cfg) { no('no config account'); return finish(); }
  const judges = cfg.judges.map((j) => ({ key: Buffer.from(j.key).toString('base64url'), vendor: Buffer.from(j.vendor).toString('utf8').replace(/\0+$/, '') }));
  ok(`admin ${cfg.admin.toBase58()}; judges: ${judges.map((j) => j.vendor).join(', ')}; timelock ${Number(cfg.timelockSecs)} s; dispute window ${Number(cfg.disputeSecs)} s; bond ${Number(cfg.bondLamports) / 1e9} SOL`);
  (judges.length >= 2 && judges.length <= 3 && new Set(judges.map((j) => j.vendor)).size >= 2 ? ok : no)(`${judges.length} judges from ${new Set(judges.map((j) => j.vendor)).size} vendors (2 or 3 judges, 2+ vendors)`);
  const kf = path.join(__dirname, '..', '..', 'judge', '.keys', 'judges.json');
  if (fs.existsSync(kf)) { const keys = JSON.parse(fs.readFileSync(kf)); const mine = new Set(Object.values(keys).map((k) => k.publicKey)); (judges.every((j) => mine.has(j.key)) ? ok : no)('every registered judge key is one of our judge keys (public halves)'); }
  else note('judge keys are not on this machine, so the registered keys were not matched to them');
  // 3. Nothing pending
  (cfg.pending.length === 0 ? ok : no)(`no judge-list change pending${cfg.pending.length ? ` (${cfg.pending.length} judges, from ${new Date(Number(cfg.pendingAt) * 1000).toISOString()})` : ''}`);
  const changePda = PublicKey.findProgramAddressSync([Buffer.from('admin_change')], P.PUTUP)[0]; const ch = await conn.getAccountInfo(changePda);
  if (!ch) ok('no admin handover has ever been proposed'); else { const nw = new PublicKey(ch.data.subarray(8, 40)); (nw.equals(PublicKey.default) ? ok : no)(`admin handover: ${nw.equals(PublicKey.default) ? 'none pending' : 'PENDING to ' + nw.toBase58()}`); }
  // 4. Markets
  const rc = readClient(); const all = (await rc.fetchAllMarkets()).filter(({ account: a }) => a.authority.equals(P.AUTHORITY) || a.authority.equals(P.mauthPda(new PublicKey(0)) ) || true);
  const texts = new Map((await (new (require('@anchor-lang/core').Program)(require('../src/putup-idl.json'), provider)).account.claimText.all()).map(({ account: t }) => [t.market.toBase58(), t]));
  let n = 0;
  for (const { publicKey: pk, account: a } of all) {
    const own = a.authority.equals(P.mauthPda(pk)), shared = a.authority.equals(P.AUTHORITY); if (!own && !shared) continue; n++;
    const v = viewMarket(pk, a), cl = await P.fetchClaim(provider, pk), st = cl ? Object.keys(cl.state)[0] : 'none', t = texts.get(pk.toBase58());
    const problems = [];
    if (!cl) problems.push('no claim account');
    if (v.state === 'settled' && st !== 'final') problems.push(`market settled but claim is ${st}`);
    if (st === 'final' && v.state !== 'settled') problems.push('claim final but market not settled');
    if (st === 'final' && cl && (cl.answer ? 'TRUE' : 'FALSE') !== v.result) problems.push(`settled ${v.result} but the ruling was ${cl.answer ? 'TRUE' : 'FALSE'}`);
    if (t) { const c = normalizeClaim(t.text); if (!c.ok || c.id !== v.claimId) problems.push(`stored text hashes to ${c.id || c.reason}, not ${v.claimId}`); }
    (problems.length ? no : ok)(`${pk.toBase58().slice(0, 6)}… ${own ? 'own authority' : 'shared authority'}, ${t ? 'text on chain' : 'text off chain (before v2)'}, ${v.state}${v.result ? ' ' + v.result : ''}, claim ${st}${problems.length ? ': ' + problems.join('; ') : ''}`);
  }
  ok(`${n} markets are controlled by the program`); finish();
  function finish() { console.log(bad ? `\n${bad} check(s) failed` : '\nall checks passed'); process.exit(bad ? 1 : 0); }
})().catch((e) => { console.error('verify failed:', e.message); process.exit(1); });
