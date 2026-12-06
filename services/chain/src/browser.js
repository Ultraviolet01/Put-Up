// Browser entry. Bundled by scripts/build-web.cjs into app/live.bundle.js, which defines window.PutUpChain.
// Everything here is devnet. Wallets: Phantom or Solflare (injected), or a throwaway test wallet kept in localStorage.
import { Buffer } from 'buffer';
globalThis.Buffer = Buffer;
import { Connection, Keypair, PublicKey, LAMPORTS_PER_SOL, SystemProgram, SYSVAR_RENT_PUBKEY, ComputeBudgetProgram } from '@solana/web3.js';
import { TOKEN_PROGRAM_ID } from '@solana/spl-token';
import { AnchorProvider, Program, BN } from '@anchor-lang/core';
import putupIdl from './putup-idl.json';
import rewardsIdl from './rewards-idl.json';
import { getAssociatedTokenAddressSync, createAssociatedTokenAccountIdempotentInstruction } from '@solana/spl-token';
import { PmAmmClient, PROTOCOL_DAO, deriveMarketPda, deriveYesMint, deriveNoMint, deriveMarketVault, deriveMetadataPda, METAPLEX_PROGRAM_ID } from '@pm-amm/sdk';
import { normalizeClaim } from './claimid.js';
import claims from '../claims.json';
import { PROGRAM_ID, USDC_MINT, DEVNET_RPC, FAUCET_URL, assertDevnet } from './config.cjs';
import { quoteSwap, minOutput, marketState } from './quote.cjs';

const programId = new PublicKey(PROGRAM_ID), mint = new PublicKey(USDC_MINT);
const rpc = (new URLSearchParams(location.search).get('rpc')) || DEVNET_RPC;
const conn = new Connection(assertDevnet(rpc), 'confirmed');
const readClient = PmAmmClient.readOnly(conn, programId, mint);
// Put Up's own program (programs/putup): the authority of program markets; resolves only from judge signatures it checks.
const PUTUP = new PublicKey(putupIdl.address); const ppda = (...s) => PublicKey.findProgramAddressSync(s, PUTUP)[0];
const CONFIG = ppda(Buffer.from('config')), AUTHORITY = ppda(Buffer.from('authority')); const claimPda = (market) => ppda(Buffer.from('claim'), market.toBuffer()); const textPda = (market) => ppda(Buffer.from('text'), market.toBuffer()); const mauthPda = (market) => ppda(Buffer.from('mauth'), market.toBuffer());
// The link reader (services/judge serve.js). Set with ?api=https://… or window.PUTUP_API.
const API = (new URLSearchParams(location.search).get('api') || globalThis.PUTUP_API || '').replace(/\/$/, '');
const readProgram = new Program(putupIdl, { connection: conn }); let config = null;
// Funder rewards (programs/rewards): 1% of each bet in the app goes to the people who funded that market's pool, 0.5% to Put Up.
const REWARDS = new PublicKey(rewardsIdl.address), rpda = (...s) => PublicKey.findProgramAddressSync(s, REWARDS)[0];
const RCONFIG = rpda(Buffer.from('config')), rpool = (market) => rpda(Buffer.from('pool2'), market.toBuffer()), rfunder = (market, owner) => rpda(Buffer.from('funder2'), market.toBuffer(), owner.toBuffer());
const readRewards = new Program(rewardsIdl, { connection: conn }); const FUNDER_BPS = 100, PLATFORM_BPS = 50, SCALE = 10n ** 18n;
const lpPda = (market, owner) => PublicKey.findProgramAddressSync([Buffer.from('lp'), market.toBuffer(), owner.toBuffer()], programId)[0];
const rewardsProgram = () => new Program(rewardsIdl, new AnchorProvider(conn, wallet, { commitment: 'confirmed' }));
const MICRO = 1_000_000, DAY = 86400, MIN_POOL_USD = 25; // $25 so a $10 bet moves the price by only a few points (measured on devnet)
const store = { get: (k) => { try { return JSON.parse(localStorage.getItem('putup.' + k)); } catch { return null; } }, set: (k, v) => localStorage.setItem('putup.' + k, JSON.stringify(v)) };

// The browser Buffer has no 'base64url' encoding, so judge keys are converted from base64 by hand (see toString calls).
let wallet = null, client = null, markets = [];
const short = (pk) => { const s = pk.toBase58(); return s.slice(0, 4) + '…' + s.slice(-4); };
const dateText = (ts) => new Date(ts * 1000).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
const injected = () => ({ Phantom: window.phantom?.solana || (window.solana?.isPhantom ? window.solana : null), Solflare: window.solflare?.isSolflare ? window.solflare : null });
const burner = () => { let s = store.get('burner'); if (!s) { s = [...Keypair.generate().secretKey]; store.set('burner', s); } return Keypair.fromSecretKey(Uint8Array.from(s)); };

function wallets() {
  const found = injected(), list = Object.keys(found).map((name) => ({ name, available: !!found[name] }));
  list.push({ name: 'Test wallet (devnet)', available: true });
  return list;
}

async function connect(name, silent = false) {
  let w;
  if (name === 'Test wallet (devnet)') { const kp = burner(); w = { publicKey: kp.publicKey, signTransaction: async (t) => (t.partialSign ? t.partialSign(kp) : t.sign([kp]), t), signAllTransactions: async (ts) => ts.map((t) => (t.partialSign ? t.partialSign(kp) : t.sign([kp]), t)), burner: true }; }
  else {
    const p = injected()[name]; if (!p) throw Object.assign(new Error(`${name} is not installed in this browser.`), { code: 'no_wallet' });
    const r = await p.connect(silent ? { onlyIfTrusted: true } : undefined); const pk = new PublicKey((r && r.publicKey ? r.publicKey : p.publicKey).toString());
    w = { publicKey: pk, signTransaction: (t) => p.signTransaction(t), signAllTransactions: (ts) => p.signAllTransactions(ts), provider: p };
  }
  wallet = w; client = PmAmmClient.fromProvider(new AnchorProvider(conn, w, { commitment: 'confirmed' }), programId, mint);
  store.set('last', name);
  return { name, address: w.publicKey.toBase58(), short: short(w.publicKey), burner: !!w.burner };
}
/** Reconnect the wallet used last time, without a prompt. Returns null if it can't be done silently. */
async function reconnect() { const name = store.get('last'); if (!name) return null; try { return await connect(name, true); } catch { return null; } }
async function disconnect() { store.set('last', null); try { await wallet?.provider?.disconnect?.(); } catch {} wallet = null; client = null; }

async function balances() {
  if (!wallet) return null;
  const ata = getAssociatedTokenAddressSync(mint, wallet.publicKey);
  const [lam, tok] = await Promise.all([conn.getBalance(wallet.publicKey), conn.getTokenAccountBalance(ata).catch(() => null)]);
  return { sol: lam / LAMPORTS_PER_SOL, usdc: tok ? Number(tok.value.amount) / MICRO : 0 };
}

/** Load every market listed in claims.json in one RPC call, plus each one's state in Put Up's program. Ids are stable: 1.. in file order. */
async function loadMarkets() {
  // claims.json first (stable ids), then every other market created through the program, with its text read from the chain.
  const all = { ...claims }; const known = new Set(Object.values(claims).map((c) => c.marketPda));
  const onChain = await readProgram.account.claimText.all().catch(() => []);
  onChain.sort((a, b) => a.account.market.toBase58().localeCompare(b.account.market.toBase58()));
  for (const { account: t } of onChain) {
    const pda = t.market.toBase58(); if (known.has(pda)) continue;
    const n = await normalizeClaim(t.text); all['chain:' + pda] = { text: t.text, source: t.source, marketPda: pda, resolver: 'program', creator: t.creator.toBase58(), textId: n.ok ? n.id : null };
  }
  const ids = Object.keys(all), pdas = ids.map((i) => new PublicKey(all[i].marketPda));
  const [accts, cls, cfg] = await Promise.all([readClient.program.account.market.fetchMultiple(pdas), readProgram.account.claim.fetchMultiple(pdas.map(claimPda)), readProgram.account.config.fetchNullable(CONFIG)]);
  if (cfg) config = { bondSol: Number(cfg.bondLamports) / LAMPORTS_PER_SOL, disputeSecs: Number(cfg.disputeSecs), judges: cfg.judges.length,
    judgeList: cfg.judges.map((j) => ({ key: Buffer.from(j.key).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''), vendor: Buffer.from(j.vendor).toString('utf8').replace(/\0+$/, '') })) };
  const now = Math.floor(Date.now() / 1000);
  markets = ids.map((cid0, i) => { let cid = cid0;
    const a = accts[i], c = all[cid], cl = cls[i]; if (!a) return null;
    const name = Buffer.from(a.name).toString('utf8').replace(/\0+$/, ''), nameId = (/^putup:([0-9a-f]{16})$/.exec(name) || [])[1] || null;
    if (cid.startsWith('chain:')) { if (!nameId) return null; cid = nameId; }
    const endTs = Number(a.endTs), st = marketState(a, now), settled = !!a.resolved;
    const byProgram = !!cl && (a.authority.equals(AUTHORITY) || a.authority.equals(mauthPda(new PublicKey(c.marketPda)))), ps = cl ? Object.keys(cl.state)[0] : null;
    const prog = byProgram ? { state: ps, answer: cl.answer ? 'TRUE' : 'FALSE', firstAnswer: cl.firstAnswer ? 'TRUE' : 'FALSE', windowEnd: Number(cl.windowEnd), proposer: cl.proposer.toBase58(), disputer: cl.disputer.toBase58(), bondSol: Number(cl.bond) / LAMPORTS_PER_SOL } : null;
    let status = settled ? 'settled' : now >= endTs ? 'ended' : 'open';
    if (!settled && prog && (ps === 'proposed' || ps === 'reruled')) status = 'ruling';
    if (!settled && prog && ps === 'disputed') status = 'objected';
    return { id: i + 1, claimId: cid, pda: c.marketPda, account: a, claim: c.text, source: c.source, by: dateText(endTs), endTs,
      price: settled ? (a.winningSide === 1 ? 1 : 0) : st.price, status, result: settled ? (a.winningSide === 1 ? 'TRUE' : 'FALSE') : null,
      textMatches: c.textId === undefined ? true : c.textId === nameId, creator: c.creator, via: 'judges', judges: c.judges, srcHash: c.srcHash, vol: c.vol, traders: c.traders, history: c.history, resolver: byProgram ? 'program' : 'wallet', prog, finalizeTx: c.finalizeTx, proposeTx: c.proposeTx, nonce: c.nonce, srcHashFull: c.srcHashFull };
  }).filter(Boolean);
  return markets;
}
/** The connected wallet's pool in a market (LP shares), or 0. */
// Shares are u128 and can exceed 2^53, so they stay a decimal string (a JS Number would turn into 1e+21, which the SDK rejects).
async function myPool(m) { if (!client) return '0'; const p = await readClient.fetchLpPosition(new PublicKey(m.pda), wallet.publicKey).catch(() => null); return p ? p.shares.toString() : '0'; }
/** Record the connected wallet's pool share with the funder rewards program (so the next bets' fees count it). */
const syncIx = (market, owner = wallet.publicKey) => rewardsProgram().methods.sync(owner).accountsStrict({ payer: wallet.publicKey, market, pool: rpool(market), funder: rfunder(market, owner), lpPosition: lpPda(market, owner), systemProgram: SystemProgram.programId }).instruction();
/** Put money into an existing market's pool (also turns betting back on for an empty one), and record the share for funder fees. */
async function fundMarket(m, usd) {
  if (!client) throw Object.assign(new Error('Connect a wallet first.'), { code: 'no_wallet' });
  if (!(usd >= 10 && usd <= 100_000)) throw Object.assign(new Error('Fund with $10 to $100,000.'), { code: 'bad_amount' });
  if (m.status !== 'open') throw new Error('Betting has closed on this market, so it cannot be funded.');
  const market = new PublicKey(m.pda);
  const sig = await client.sendIxs([ComputeBudgetProgram.setComputeUnitLimit({ units: 1_400_000 }), await client.ix.depositLiquidity({ signer: wallet.publicKey, market, amount: Math.round(usd * MICRO), collateralMint: mint }), await syncIx(market)]);
  return { signature: sig };
}
/** Start counting a pool share that was added outside the app (or before funder fees existed). */
async function syncFunder(m) { if (!client) throw Object.assign(new Error('Connect a wallet first.'), { code: 'no_wallet' }); return { signature: await client.sendIxs([await syncIx(new PublicKey(m.pda))]) }; }
/** Funder overview for the connected wallet: every market where it has a pool share or funder fees, with fees earned so far (same math as the program). */
async function funderOverview() {
  if (!wallet) return [];
  const me = wallet.publicKey, mk = markets.map((m) => new PublicKey(m.pda));
  const [lps, fs, ps] = await Promise.all([conn.getMultipleAccountsInfo(mk.map((x) => lpPda(x, me))).catch(() => mk.map(() => null)),
    readRewards.account.funder.fetchMultiple(mk.map((x) => rfunder(x, me))).catch(() => mk.map(() => null)), readRewards.account.pool.fetchMultiple(mk.map(rpool)).catch(() => mk.map(() => null))]);
  const out = [];
  for (let i = 0; i < markets.length; i++) {
    const m = markets[i], lp = lps[i], f = fs[i], p = ps[i]; if (!lp && !f) continue;
    // Same rule as the program: earnings since the last sync count only if the pm-AMM position is exactly as it was then.
    const d = lp && lp.data.length >= 136 ? Buffer.from(lp.data) : null, snap = d ? d.subarray(72, 136) : Buffer.alloc(64);
    const sharesRaw = d ? d.readBigUInt64LE(72) + (d.readBigUInt64LE(80) << 64n) : 0n, cur = sharesRaw >> 32n, rec = f ? BigInt(f.shares.toString()) : 0n;
    const same = !!f && Buffer.from(f.snap).equals(snap), eff = same ? (rec < cur ? rec : cur) : 0n;
    const earnedRaw = f && p ? BigInt(f.owed.toString()) + eff * (BigInt(p.acc.toString()) - BigInt(f.lastAcc.toString())) / SCALE : 0n;
    const total = BigInt(m.account.totalLpShares.toString()), mine = sharesRaw;
    out.push({ id: m.id, deposited: d ? Number(d.readBigUInt64LE(88)) / MICRO : 0, sharePct: total > 0n ? Number((mine * 10000n) / total) / 100 : 0,
      earned: Number(earnedRaw) / MICRO, claimed: f ? Number(f.claimed) / MICRO : 0, counted: !!f && rec > 0n, needsSync: cur > 0n && !same, marketFees: p ? Number(p.fees) / MICRO : 0 });
  }
  return out;
}
/** Put Up's treasury (the 0.5% platform fee): balance, admin, and any pending admin handover. Read-only, no wallet needed. */
const RHANDOVER = rpda(Buffer.from('handover')), TREASURY = getAssociatedTokenAddressSync(mint, RCONFIG, true);
async function treasuryInfo() {
  const [c, h, b] = await Promise.all([readRewards.account.config.fetch(RCONFIG), readRewards.account.handover.fetch(RHANDOVER).catch(() => null), conn.getTokenAccountBalance(TREASURY).catch(() => null)]);
  const pending = h && !h.pending.equals(PublicKey.default) ? { to: h.pending.toBase58(), at: Number(h.at) + 60 } : null;
  return { admin: c.admin.toBase58(), treasury: TREASURY.toBase58(), balance: b ? Number(b.value.amount) / MICRO : 0, pending, isAdmin: !!wallet && c.admin.equals(wallet.publicKey), isPending: !!wallet && !!pending && pending.to === wallet.publicKey.toBase58() };
}
/** Admin only: send the whole treasury to the admin's own USDC account. */
async function collectTreasury() {
  if (!client) throw Object.assign(new Error('Connect a wallet first.'), { code: 'no_wallet' });
  const amount = BigInt((await conn.getTokenAccountBalance(TREASURY)).value.amount); if (amount === 0n) throw new Error('The treasury is empty.');
  const dest = getAssociatedTokenAddressSync(mint, wallet.publicKey);
  const sig = await client.sendIxs([createAssociatedTokenAccountIdempotentInstruction(wallet.publicKey, dest, wallet.publicKey, mint),
    await rewardsProgram().methods.withdrawTreasury(new BN(amount.toString())).accountsStrict({ admin: wallet.publicKey, config: RCONFIG, treasury: TREASURY, destination: dest, tokenProgram: TOKEN_PROGRAM_ID }).instruction()]);
  return { signature: sig, amount: Number(amount) / MICRO };
}
/** The proposed admin takes over (after the 60-second wait). */
async function acceptAdmin() {
  if (!client) throw Object.assign(new Error('Connect a wallet first.'), { code: 'no_wallet' });
  return { signature: await client.sendIxs([await rewardsProgram().methods.acceptAdmin().accountsStrict({ newAdmin: wallet.publicKey, config: RCONFIG, handover: RHANDOVER }).instruction()]) };
}
/** Claim funder fees in one or more markets (up to 4 per transaction). */
async function claimFunderFees(ms) {
  if (!client) throw Object.assign(new Error('Connect a wallet first.'), { code: 'no_wallet' });
  const me = wallet.publicKey, dest = getAssociatedTokenAddressSync(mint, me), sigs = []; let ixs = [ComputeBudgetProgram.setComputeUnitLimit({ units: 1_400_000 }), createAssociatedTokenAccountIdempotentInstruction(me, dest, me, mint)];
  for (const m of ms) {
    const market = new PublicKey(m.pda), pool = rpool(market), vault = getAssociatedTokenAddressSync(mint, pool, true);
    ixs.push(await rewardsProgram().methods.claim().accountsStrict({ owner: me, config: RCONFIG, market, pool, funder: rfunder(market, me), lpPosition: lpPda(market, me), vault, ownerToken: dest, tokenProgram: TOKEN_PROGRAM_ID, systemProgram: SystemProgram.programId }).instruction());
    if (ixs.length === 6) { sigs.push(await client.sendIxs(ixs)); ixs = [ComputeBudgetProgram.setComputeUnitLimit({ units: 1_400_000 })]; }
  }
  if (ixs.length > 1) sigs.push(await client.sendIxs(ixs));
  return { signature: sigs[sigs.length - 1], signatures: sigs };
}
/** Take the connected wallet's pool back.
 * Before the end time: burn the LP shares (pm-AMM returns YES and NO tokens), then turn matched pairs back into USDC.
 * After the end time pm-AMM refuses withdrawals (MarketAlreadyResolved), so: collect residuals, then redeem the winning side. */
async function withdrawPool(m) {
  if (!client) throw Object.assign(new Error('Connect a wallet first.'), { code: 'no_wallet' });
  const market = new PublicKey(m.pda), shares = await myPool(m); const sigs = []; const before = (await balances()).usdc;
  if (m.status === 'open') {
    // Sync first (same transaction) so the funder fees earned up to now stay claimable after the shares are gone.
    if (shares !== '0') sigs.push(await client.sendIxs([ComputeBudgetProgram.setComputeUnitLimit({ units: 1_400_000 }), await syncIx(market), await client.ix.withdrawLiquidity({ signer: wallet.publicKey, market, sharesToBurn: shares, collateralMint: mint }), await syncIx(market)]));
    const bal = async (mt) => BigInt((await conn.getTokenAccountBalance(getAssociatedTokenAddressSync(mt, wallet.publicKey)).catch(() => ({ value: { amount: '0' } }))).value.amount);
    const [y, n] = await Promise.all([bal(m.account.yesMint), bal(m.account.noMint)]); const pair = y < n ? y : n;
    if (pair > 0n) sigs.push(await client.send.redeemPair(market, Number(pair)));
  } else {
    sigs.push(await client.send.claimLpResiduals(market)); if (m.status === 'settled') sigs.push(await client.send.claimWinnings(market));
  }
  if (!sigs.length) throw new Error('You have no pool in this market.');
  const after = (await balances()).usdc;
  // What did not come back as USDC is now held as shares on one side; each pays $1 if that side wins.
  const tok = async (mt) => Number((await conn.getTokenAccountBalance(getAssociatedTokenAddressSync(mt, wallet.publicKey)).catch(() => ({ value: { amount: '0' } }))).value.amount) / MICRO;
  const [y, n] = m.status === 'open' ? await Promise.all([tok(m.account.yesMint), tok(m.account.noMint)]) : [0, 0];
  return { signature: sigs[sigs.length - 1], signatures: sigs, usdcBack: Math.max(0, after - before), leftover: y > n ? { side: 'YES', shares: y - n } : n > y ? { side: 'NO', shares: n - y } : null };
}
/** What the connected wallet put into a market's pool and its share of the pool now (facts the chain holds; not a valuation). */
async function poolInfo(m) {
  if (!client) return null; const p = await readClient.fetchLpPosition(new PublicKey(m.pda), wallet.publicKey).catch(() => null); if (!p || p.shares.isZero()) return null;
  const total = BigInt(m.account.totalLpShares.toString()), mine = BigInt(p.shares.toString());
  return { deposited: Number(p.collateralDeposited) / MICRO, sharePct: total > 0n ? Number((mine * 10000n) / total) / 100 : 0 };
}
/** The evidence behind a proposed ruling, read from the chain: which registered judges signed, what they signed, and the transaction. */
async function rulingEvidence(m) {
  const sigs = await conn.getSignaturesForAddress(claimPda(new PublicKey(m.pda)), { limit: 25 });
  for (const s of sigs) {
    const tx = await conn.getTransaction(s.signature, { maxSupportedTransactionVersion: 0 }); if (!tx || tx.meta.err) continue;
    if (!(tx.meta.logMessages || []).some((l) => l.includes('Instruction: ProposeRuling'))) continue;
    const keys = tx.transaction.message.staticAccountKeys, ED = 'Ed25519SigVerify111111111111111111111111111', judges = []; let msg = null;
    for (const ix of tx.transaction.message.compiledInstructions) {
      if (keys[ix.programIdIndex].toBase58() !== ED) continue; const d = Buffer.from(ix.data);
      for (let i = 0; i < d[0]; i++) { const o = 2 + i * 14, pk = d.readUInt16LE(o + 4), mo = d.readUInt16LE(o + 8), ml = d.readUInt16LE(o + 10);
        const key = d.subarray(pk, pk + 32).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''); msg = d.subarray(mo, mo + ml).toString('utf8');
        const reg = (config?.judgeList || []).find((j) => j.key === key); judges.push({ key, vendor: reg ? reg.vendor : 'not registered' }); }
    }
    const [, claimId, sourceHash, nonce, answer] = (msg || '').split('|');
    return { tx: s.signature, judges, claimId, sourceHash, nonce, answer, message: msg };
  }
  return null;
}
/** Creator fees waiting in a v3 market's own account, in USDC (0 for older markets). */
async function feesWaiting(m) {
  const mauth = mauthPda(new PublicKey(m.pda)); if (!m.account.authority.equals(mauth)) return 0;
  const r = await conn.getTokenAccountBalance(getAssociatedTokenAddressSync(mint, mauth, true)).catch(() => null); return r ? Number(r.value.amount) / MICRO : 0;
}
/** For the connected wallet: markets it created (with fees waiting) and markets where it has a pool. */
async function myMarkets() {
  if (!wallet) return [];
  const me = wallet.publicKey.toBase58(), out = [];
  const owners = markets.map((m) => readClient.lpPosition(new PublicKey(m.pda), wallet.publicKey));
  const lps = owners.length ? await readClient.program.account.lpPosition.fetchMultiple(owners).catch(() => owners.map(() => null)) : [];
  for (let i = 0; i < markets.length; i++) {
    const m = markets[i], created = m.creator === me, pool = lps[i] ? lps[i].shares.toString() : '0';
    if (!created && pool === '0') continue;
    out.push({ id: m.id, created, pool, fees: created ? await feesWaiting(m) : 0, feesClaimable: created && m.account.authority.equals(mauthPda(new PublicKey(m.pda))) });
  }
  return out;
}
/** Send a market's creator fees to its creator (anyone can press it). Only for markets with their own authority (v3). */
async function claimFees(m) {
  if (!client) throw Object.assign(new Error('Connect a wallet first.'), { code: 'no_wallet' });
  const market = new PublicKey(m.pda), mauth = mauthPda(market); if (!m.account.authority.equals(mauth) || !m.creator) throw new Error('This market has no separate creator fees.');
  const creator = new PublicKey(m.creator), fee = getAssociatedTokenAddressSync(mint, mauth, true), dest = getAssociatedTokenAddressSync(mint, creator, true);
  const sig = await signer().methods.claimCreatorFees().accountsStrict({ market, claimText: textPda(market), authority: mauth, feeAccount: fee, creatorAccount: dest, tokenProgram: TOKEN_PROGRAM_ID })
    .preInstructions([createAssociatedTokenAccountIdempotentInstruction(wallet.publicKey, fee, mauth, mint), createAssociatedTokenAccountIdempotentInstruction(wallet.publicKey, dest, creator, mint)]).rpc();
  return { signature: sig };
}
const programInfo = () => ({ program: PUTUP.toBase58(), authority: AUTHORITY.toBase58(), config, api: API });

/** Ask the link reader for one checkable claim on a page: { text, id, settleOn, sourceUrl, note }. */
async function readLink(url) {
  if (!API) throw Object.assign(new Error('Link reading is not connected in this build. Paste the claim as text.'), { code: 'no_api' });
  const r = await fetch(API + '/claims', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ url }) }).catch(() => null);
  if (!r) throw Object.assign(new Error('The link reader did not answer.'), { code: 'fetch_failed' });
  const j = await r.json().catch(() => ({})); if (!r.ok) throw Object.assign(new Error(j.message || j.error || 'The link reader said no.'), { code: j.error || 'http_' + r.status });
  return j;
}
/** Open a market through Put Up's program with the connected wallet, then seed its pool. Returns the market id in the app. */
async function openMarket({ text, source, endDate, liquidityUsd }) {
  if (!(liquidityUsd >= MIN_POOL_USD && liquidityUsd <= 1000)) throw Object.assign(new Error(`The starting pool must be $${MIN_POOL_USD} to $1,000.`), { code: 'bad_pool' });
  if (!client) throw Object.assign(new Error('Connect a wallet first.'), { code: 'no_wallet' });
  const n = await normalizeClaim(text); if (!n.ok) throw Object.assign(new Error('That claim cannot be settled: ' + n.reason.replace(/_/g, ' ') + '.'), { code: n.reason });
  const dup = markets.find((m) => m.claimId === n.id && m.status !== 'settled'); if (dup) return { existing: dup.id };
  const endTs = Math.floor(new Date(endDate + 'T23:59:00Z').getTime() / 1000); if (!(endTs > Date.now() / 1000 + 600)) throw new Error('Pick a settle date in the future.');
  const marketId = new DataView(crypto.getRandomValues(new Uint8Array(8)).buffer).getUint32(0) * 65536 + Math.floor(Math.random() * 65536);
  const market = deriveMarketPda(programId, marketId), yesMint = deriveYesMint(programId, market), noMint = deriveNoMint(programId, market);
  const sig = await signer().methods.createMarket(new BN(marketId), new BN(endTs), n.id, 5000, new BN(60_000_000), n.text, String(source || '').slice(0, 200))
    .accountsStrict({ creator: wallet.publicKey, config: CONFIG, authority: mauthPda(market), claim: claimPda(market), claimText: textPda(market), market, collateralMint: mint, yesMint, noMint,
      vault: deriveMarketVault(programId, market), yesMetadata: deriveMetadataPda(yesMint, METAPLEX_PROGRAM_ID), noMetadata: deriveMetadataPda(noMint, METAPLEX_PROGRAM_ID),
      tokenMetadataProgram: METAPLEX_PROGRAM_ID, systemProgram: SystemProgram.programId, tokenProgram: TOKEN_PROGRAM_ID, rent: SYSVAR_RENT_PUBKEY, pmAmmProgram: programId })
    .preInstructions([ComputeBudgetProgram.setComputeUnitLimit({ units: 400_000 })]).rpc();
  // The market is already on chain. If the pool deposit fails (network, wallet), say so: the market has no liquidity until someone funds it.
  let lq = null, poolError = null;
  try { lq = await client.sendIxs([ComputeBudgetProgram.setComputeUnitLimit({ units: 1_400_000 }), await client.ix.depositLiquidity({ signer: wallet.publicKey, market, amount: Math.round(liquidityUsd * MICRO), collateralMint: mint }), await syncIx(market)]); } catch (e) { poolError = e; }
  await loadMarkets(); const m = markets.find((x) => x.pda === market.toBase58());
  return { signature: sig, liquiditySignature: lq, id: m && m.id, poolFailed: !!poolError, poolError: poolError ? String(poolError.message || poolError).slice(0, 160) : null };
}
const signer = () => { if (!wallet) throw Object.assign(new Error('Connect a wallet first.'), { code: 'no_wallet' }); return new Program(putupIdl, new AnchorProvider(conn, wallet, { commitment: 'confirmed' })); };
/** Object to a proposed ruling: posts the bond. The claim then needs every judge to sign again. */
async function dispute(m) {
  const sig = await signer().methods.dispute().accountsStrict({ disputer: wallet.publicKey, config: CONFIG, claim: claimPda(new PublicKey(m.pda)), systemProgram: new PublicKey('11111111111111111111111111111111') }).rpc();
  return { signature: sig };
}
/** Anyone can finish a ruling once its window has passed: the program signs pm-AMM's resolve. */
async function finalize(m) {
  const sig = await signer().methods.finalize().accountsStrict({ config: CONFIG, authority: m.account.authority, claim: claimPda(new PublicKey(m.pda)), market: new PublicKey(m.pda),
    proposer: new PublicKey(m.prog.proposer), disputer: new PublicKey(m.prog.disputer), pmAmmProgram: programId }).rpc();
  return { signature: sig };
}

/** Exact quote for a TRUE/FALSE bet of `stakeUsd`. Raw units are 6-dp. */
function quote(m, side, stakeUsd) {
  const raw = Math.round(stakeUsd * MICRO), q = quoteSwap(m.account, side === 'YES' ? 'usdcToYes' : 'usdcToNo', raw);
  const funderFee = Math.floor(raw * FUNDER_BPS / 10_000) / MICRO, platformFee = Math.floor(raw * PLATFORM_BPS / 10_000) / MICRO;
  return { shares: q.out / MICRO, fee: q.fee / MICRO, funderFee, platformFee, total: stakeUsd + funderFee + platformFee, avg: q.out > 0 ? stakeUsd / (q.out / MICRO) : 0, minOut: minOutput(q, 100), raw };
}
async function buy(m, side, stakeUsd) {
  if (!(stakeUsd >= 1 && stakeUsd <= 1000)) throw Object.assign(new Error('Bets are $1 to $1,000.'), { code: 'bad_stake' });
  if (!client) throw Object.assign(new Error('Connect a wallet first.'), { code: 'no_wallet' });
  const q = quote(m, side, stakeUsd);
  // An empty pool quotes 0 shares; refuse instead of sending USDC for nothing.
  if (!(q.shares > 0) || !(q.minOut > 0)) throw Object.assign(new Error('This market has no liquidity, so a bet would buy nothing.'), { code: 'no_liquidity' });
  // One transaction: the funders' and Put Up's fee (funder rewards program), then the bet itself (pm-AMM swap).
  const market = new PublicKey(m.pda), pool = rpool(market), vault = getAssociatedTokenAddressSync(mint, pool, true);
  const feeIx = await rewardsProgram().methods.payFee(new BN(q.raw)).accountsStrict({ bettor: wallet.publicKey, config: RCONFIG, market, pool, bettorToken: getAssociatedTokenAddressSync(mint, wallet.publicKey),
    vault, treasury: getAssociatedTokenAddressSync(mint, RCONFIG, true), tokenProgram: TOKEN_PROGRAM_ID, systemProgram: SystemProgram.programId }).instruction();
  const swapIx = await client.ix.swap({ signer: wallet.publicKey, market, direction: side === 'YES' ? 'usdcToYes' : 'usdcToNo', amountIn: q.raw, minOutput: q.minOut, creatorAuthority: m.account.authority, collateralMint: mint });
  // The wallet's YES and NO token accounts must exist before pm-AMM's swap: create them if needed (no-op when they exist).
  const yesMint = m.account.yesMint, noMint = m.account.noMint, me = wallet.publicKey;
  const ata = (mt, owner) => createAssociatedTokenAccountIdempotentInstruction(me, getAssociatedTokenAddressSync(mt, owner, true), owner, mt);
  // Also the fee receivers' USDC accounts (the market's creator authority and pm-AMM's DAO), which a brand-new market may not have yet.
  const ataIxs = [ata(yesMint, me), ata(noMint, me), ata(mint, m.account.authority), ata(mint, PROTOCOL_DAO)];
  const sig = await client.sendIxs([ComputeBudgetProgram.setComputeUnitLimit({ units: 1_400_000 }), createAssociatedTokenAccountIdempotentInstruction(me, vault, pool, mint), ...ataIxs, feeIx, swapIx]);
  const key = 'bets:' + wallet.publicKey.toBase58(), all = store.get(key) || [];
  all.push({ claimId: m.claimId, side, stake: stakeUsd, shares: q.shares, sig }); store.set(key, all); // shares: for the entry price on the share card
  return { signature: sig, shares: q.shares };
}
async function redeem(m) {
  if (!client) throw Object.assign(new Error('Connect a wallet first.'), { code: 'no_wallet' });
  const sig = await client.send.claimWinnings(new PublicKey(m.pda));
  const key = 'redeemed:' + wallet.publicKey.toBase58(), r = store.get(key) || {}; r[m.claimId] = sig; store.set(key, r);
  return { signature: sig };
}

/** The wallet's bets: tokens held on chain (what a bet pays), plus the stake we recorded when it was placed here. */
async function positions() {
  if (!wallet) return [];
  const owner = wallet.publicKey, atas = [];
  for (const m of markets) atas.push(getAssociatedTokenAddressSync(m.account.yesMint, owner), getAssociatedTokenAddressSync(m.account.noMint, owner));
  const infos = atas.length ? await conn.getMultipleAccountsInfo(atas) : [];
  const amt = (i) => (infos[i] ? Number(Buffer.from(infos[i].data).readBigUInt64LE(64)) / MICRO : 0);
  const hist = store.get('bets:' + owner.toBase58()) || [], red = store.get('redeemed:' + owner.toBase58()) || {}, out = [];
  markets.forEach((m, i) => {
    for (const [k, side] of [[0, 'YES'], [1, 'NO']]) {
      const mine = hist.filter((h) => h.claimId === m.claimId && h.side === side), tokens = amt(i * 2 + k), spent = mine.reduce((a, h) => a + h.stake, 0);
      const bought = mine.every((h) => h.shares > 0) ? mine.reduce((a, h) => a + h.shares, 0) : 0; // average price paid per share, if every bet here recorded its shares
      // entry: shown only if this browser recorded (nearly) every share held, so the price is not mixed with bets placed elsewhere
      if (tokens > 0 || red[m.claimId] && spent > 0 && (m.result === 'TRUE') === (side === 'YES')) out.push({ m: m.id, side, stake: spent || null, entry: bought > 0 && Math.abs(bought - tokens) <= tokens * 0.02 ? spent / bought : null, payout: tokens, redeemed: tokens === 0 && !!red[m.claimId] });
    }
  });
  return out;
}

async function faucet() {
  if (!wallet) throw new Error('Connect a wallet first.');
  const r = await fetch(FAUCET_URL, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ wallet: wallet.publicKey.toBase58() }) });
  const j = await r.json().catch(() => ({})); if (!r.ok || j.error) throw new Error(j.error || 'The faucet said no (' + r.status + ').');
  return j;
}

const explorer = (sig) => `https://explorer.solana.com/tx/${sig}?cluster=devnet`;
const isRejected = (e) => e && (e.code === 4001 || /reject|denied|cancel/i.test(String(e.message || e)));
window.PutUpChain = { minPoolUsd: MIN_POOL_USD, wallets, connect, reconnect, disconnect, balances, loadMarkets, quote, buy, redeem, positions, faucet, explorer, isRejected, dispute, finalize, programInfo, readLink, openMarket, normalizeClaim, myPool, withdrawPool, claimFees, feesWaiting, myMarkets, poolInfo, rulingEvidence, fundMarket, funderOverview, syncFunder, treasuryInfo, collectTreasury, acceptAdmin, claimFunderFees, rewardsInfo: () => ({ program: REWARDS.toBase58(), config: RCONFIG.toBase58(), funderPct: FUNDER_BPS / 100, platformPct: PLATFORM_BPS / 100 }), address: () => wallet && wallet.publicKey.toBase58(), isBurner: () => !!(wallet && wallet.burner) };
