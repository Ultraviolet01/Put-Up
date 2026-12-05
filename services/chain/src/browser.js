// Browser entry. Bundled by scripts/build-web.cjs into app/live.bundle.js, which defines window.PutUpChain.
// Everything here is devnet. Wallets: Phantom or Solflare (injected), or a throwaway test wallet kept in localStorage.
import { Buffer } from 'buffer';
globalThis.Buffer = Buffer;
import { Connection, Keypair, PublicKey, LAMPORTS_PER_SOL } from '@solana/web3.js';
import { AnchorProvider, Program } from '@anchor-lang/core';
import putupIdl from './putup-idl.json';
import { getAssociatedTokenAddressSync } from '@solana/spl-token';
import { PmAmmClient } from '@pm-amm/sdk';
import claims from '../claims.json';
import { PROGRAM_ID, USDC_MINT, DEVNET_RPC, FAUCET_URL, assertDevnet } from './config.cjs';
import { quoteSwap, minOutput, marketState } from './quote.cjs';

const programId = new PublicKey(PROGRAM_ID), mint = new PublicKey(USDC_MINT);
const rpc = (new URLSearchParams(location.search).get('rpc')) || DEVNET_RPC;
const conn = new Connection(assertDevnet(rpc), 'confirmed');
const readClient = PmAmmClient.readOnly(conn, programId, mint);
// Put Up's own program (programs/putup): the authority of program markets; resolves only from judge signatures it checks.
const PUTUP = new PublicKey(putupIdl.address); const ppda = (...s) => PublicKey.findProgramAddressSync(s, PUTUP)[0];
const CONFIG = ppda(Buffer.from('config')), AUTHORITY = ppda(Buffer.from('authority')); const claimPda = (market) => ppda(Buffer.from('claim'), market.toBuffer());
const readProgram = new Program(putupIdl, { connection: conn }); let config = null;
const MICRO = 1_000_000, DAY = 86400;
const store = { get: (k) => { try { return JSON.parse(localStorage.getItem('putup.' + k)); } catch { return null; } }, set: (k, v) => localStorage.setItem('putup.' + k, JSON.stringify(v)) };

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
  const ids = Object.keys(claims), pdas = ids.map((i) => new PublicKey(claims[i].marketPda));
  const [accts, cls, cfg] = await Promise.all([readClient.program.account.market.fetchMultiple(pdas), readProgram.account.claim.fetchMultiple(pdas.map(claimPda)), readProgram.account.config.fetchNullable(CONFIG)]);
  if (cfg) config = { bondSol: Number(cfg.bondLamports) / LAMPORTS_PER_SOL, disputeSecs: Number(cfg.disputeSecs), judges: cfg.judges.length };
  const now = Math.floor(Date.now() / 1000);
  markets = ids.map((cid, i) => {
    const a = accts[i], c = claims[cid], cl = cls[i]; if (!a) return null;
    const endTs = Number(a.endTs), st = marketState(a, now), settled = !!a.resolved;
    const byProgram = !!cl && a.authority.equals(AUTHORITY), ps = cl ? Object.keys(cl.state)[0] : null;
    const prog = byProgram ? { state: ps, answer: cl.answer ? 'TRUE' : 'FALSE', firstAnswer: cl.firstAnswer ? 'TRUE' : 'FALSE', windowEnd: Number(cl.windowEnd), proposer: cl.proposer.toBase58(), disputer: cl.disputer.toBase58(), bondSol: Number(cl.bond) / LAMPORTS_PER_SOL } : null;
    let status = settled ? 'settled' : now >= endTs ? 'ended' : 'open';
    if (!settled && prog && (ps === 'proposed' || ps === 'reruled')) status = 'ruling';
    if (!settled && prog && ps === 'disputed') status = 'objected';
    return { id: i + 1, claimId: cid, pda: c.marketPda, account: a, claim: c.text, source: c.source, by: dateText(endTs), endTs,
      price: settled ? (a.winningSide === 1 ? 1 : 0) : st.price, status, result: settled ? (a.winningSide === 1 ? 'TRUE' : 'FALSE') : null,
      via: 'judges', judges: c.judges, srcHash: c.srcHash, vol: c.vol, traders: c.traders, history: c.history, resolver: byProgram ? 'program' : 'wallet', prog, finalizeTx: c.finalizeTx, proposeTx: c.proposeTx, nonce: c.nonce, srcHashFull: c.srcHashFull };
  }).filter(Boolean);
  return markets;
}
const programInfo = () => ({ program: PUTUP.toBase58(), authority: AUTHORITY.toBase58(), config });
const signer = () => { if (!wallet) throw Object.assign(new Error('Connect a wallet first.'), { code: 'no_wallet' }); return new Program(putupIdl, new AnchorProvider(conn, wallet, { commitment: 'confirmed' })); };
/** Object to a proposed ruling: posts the bond. The claim then needs every judge to sign again. */
async function dispute(m) {
  const sig = await signer().methods.dispute().accountsStrict({ disputer: wallet.publicKey, config: CONFIG, claim: claimPda(new PublicKey(m.pda)), systemProgram: new PublicKey('11111111111111111111111111111111') }).rpc();
  return { signature: sig };
}
/** Anyone can finish a ruling once its window has passed: the program signs pm-AMM's resolve. */
async function finalize(m) {
  const sig = await signer().methods.finalize().accountsStrict({ config: CONFIG, authority: AUTHORITY, claim: claimPda(new PublicKey(m.pda)), market: new PublicKey(m.pda),
    proposer: new PublicKey(m.prog.proposer), disputer: new PublicKey(m.prog.disputer), pmAmmProgram: programId }).rpc();
  return { signature: sig };
}

/** Exact quote for a TRUE/FALSE bet of `stakeUsd`. Raw units are 6-dp. */
function quote(m, side, stakeUsd) {
  const raw = Math.round(stakeUsd * MICRO), q = quoteSwap(m.account, side === 'YES' ? 'usdcToYes' : 'usdcToNo', raw);
  return { shares: q.out / MICRO, fee: q.fee / MICRO, avg: q.out > 0 ? stakeUsd / (q.out / MICRO) : 0, minOut: minOutput(q, 100), raw };
}
async function buy(m, side, stakeUsd) {
  if (!client) throw Object.assign(new Error('Connect a wallet first.'), { code: 'no_wallet' });
  const q = quote(m, side, stakeUsd);
  const sig = await client.send.swap(new PublicKey(m.pda), side === 'YES' ? 'usdcToYes' : 'usdcToNo', q.raw, q.minOut);
  const key = 'bets:' + wallet.publicKey.toBase58(), all = store.get(key) || [];
  all.push({ claimId: m.claimId, side, stake: stakeUsd, sig }); store.set(key, all);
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
      const tokens = amt(i * 2 + k), spent = hist.filter((h) => h.claimId === m.claimId && h.side === side).reduce((a, h) => a + h.stake, 0);
      if (tokens > 0 || red[m.claimId] && spent > 0 && (m.result === 'TRUE') === (side === 'YES')) out.push({ m: m.id, side, stake: spent || null, payout: tokens, redeemed: tokens === 0 && !!red[m.claimId] });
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
window.PutUpChain = { wallets, connect, reconnect, disconnect, balances, loadMarkets, quote, buy, redeem, positions, faucet, explorer, isRejected, dispute, finalize, programInfo, address: () => wallet && wallet.publicKey.toBase58(), isBurner: () => !!(wallet && wallet.burner) };
