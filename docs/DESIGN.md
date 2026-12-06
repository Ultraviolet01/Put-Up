# Design

Status key: **built** = in this repo and tested. **planned** = not written yet.

## The wedge

One thing, done well: turn a claim from a tweet or link into a bet in one click, and settle
it without an admin who can overrule the result.

A judge should be able to: open a link, bet 1 USDC on a claim, and later see it settle.

## Flow (planned)

1. **Claim.** A user pastes a tweet or link. The app extracts one checkable sentence and
   a settlement date, and shows it for the user to edit. The claim text is fixed once the
   market opens.
2. **Route.**
   - If an equivalent market already exists on Kalshi or Polymarket, link to it (via DFlow
     for Kalshi). No new liquidity is needed.
   - Otherwise open a long-tail market on the Put Up pool.
3. **Bet.** Users buy YES or NO with USDC against the pool.
4. **Challenge.** After the settlement date, anyone can post a bond to start resolution.
   Trading freezes for that market from this moment, so nobody can trade on a verdict early.
5. **Verdicts.** The resolver fetches the source, hashes it, and asks judge models from at
   least two different providers. Each judge signs its answer.
6. **Settle.** The program verifies each judge's ed25519 signature on chain and needs a
   threshold of matching verdicts. Wrong-side challengers lose their bond.
7. **Redeem.** Winning shares redeem 1:1 for USDC.

## Pricing (built)

`crates/fpmm` is a binary fixed-product market maker: the pool keeps `yes * no` from
falling, and the price of a side is the other side's share of the pool.

- Integer-only, so it runs inside a Solana program.
- Rounding always favours the pool. A buy-then-sell round trip never profits (tested).
- Inputs are capped at 2^60 base units so no intermediate value overflows `u128`.

Why not an order book: long-tail claims have no counterparties. A pool always quotes.

Decision (5 Dec 2026): the on-chain market is the pm-AMM program (devnet), used through
`@pm-amm/sdk`. We do not ship our own program. `crates/fpmm` stays as a tested reference of the
pricing idea and is not on the path of a bet. See "Solana side" below.

## Judges (services/judge)

- Each judge is one model from one vendor, with its own ed25519 key. It reads the page text, answers
  TRUE, FALSE or UNDETERMINED, and signs only TRUE or FALSE. Any failure (no key, timeout, unreadable
  reply, UNDETERMINED) is "no answer" and signs nothing.
- The saved page is untrusted. The prompt fences it and tells the model to ignore instructions in it.
  A page cannot close the fence. This lowers the risk of prompt injection and does not remove it.
- A ruling still needs two matching answers from two different vendors, so one vendor's key is
  not enough to settle a market.
- Link-to-claim uses the same model layer. The sentence it proposes goes through the same checks as a
  typed claim, and the user edits it before anything opens.
- Status: mocked tests, plus real runs on 5 Dec 2026 with Claude Haiku 5.5 and Gemini 3.5 Flash-Lite (see README, "Verified against real models"). Two matching answers settled a true and a false claim. Both judges said "no answer" when the page lacked the answer. Haiku 5.5 needs no `temperature` and a larger token budget (thinking tokens count). Only one run per case: this shows the path works, not that the judges are reliable. The same two judges also settled a short devnet market end to end (`services/chain/live-run.json`).

## Solana side (pm-AMM, devnet)

- Program `GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y`, devnet mock USDC
  `3WQ8hCqTNwjrh8WzE2XyoZoUrd1miPcwWfMkmFPUMEWZ`. The same program ID runs on mainnet with real
  USDC, so `services/chain` refuses any RPC that is not a devnet URL.
- On-chain market names are 1 to 64 bytes. Ours is `putup:<claim id>`, the 16-hex hash of the
  normalized claim. The claim text, sources and verdicts stay in the resolver.
- Swaps carry a 2% fee, half to the pm-AMM DAO and half to the market creator.
- **Resolution through our own program (5 Dec 2026).** `programs/putup` (devnet `BtmSVbce4oPi1NyXF8jbksDVmM6bNzDGpAgoTtRXyYsh`) creates
  each pm-AMM market with its own PDA (`7w39YSm3goY1rrVurygt64XWAV95nFF7GYGWNLUPA1Xg`) as the market authority. No private key exists
  for a PDA, so no wallet can resolve. Flow:
  1. `propose_ruling`: anyone submits the judges' ed25519 signatures (Solana's precompile checks them); the program checks they are
     registered judges, from at least 2 vendors, over exactly `putup:v1|<claim>|<source hash>|<nonce>|<answer>`, after the market's end time.
  2. Dispute window (devnet: 5 min). Anyone can post a bond (0.05 SOL). A disputed claim needs every registered judge to sign again on a
     fresh nonce. If the answer flips, the disputer gets the bond back; if not, the first proposer gets it.
  3. `finalize`: the PDA signs pm-AMM's `resolve_market`.
  - v2 (5 Dec 2026): anyone can create a market (the creator pays rent); the claim text and source are stored on chain in a
    `ClaimText` account. The chain cannot run the Unicode claim-id rule, so judges check that the stored text hashes to the market's
    claim id (`ruleClaim({ expectId })`) and sign nothing if it does not; the app warns on such markets.
  - A disputed claim that every judge has not re-signed after 12 dispute windows can be finalized: the first ruling stands and
    the bond goes to its proposer. Without this a single silent judge could freeze a market for good.
  - v3 (5 Dec 2026): each new market has its own authority PDA (seeds `mauth`, market). The creator pays that market's rent into it,
    so nobody can spend rent another creator paid. pm-AMM pays the creator half of the swap fee to the market authority, so each
    market's fees sit in its own account; `claim_creator_fees` (anyone can call it) sends them to the creator recorded in `ClaimText`.
    Markets created before v3 keep the shared authority (`7w39…`) and still resolve (tested by creating one with the deployed v2
    program and finalizing it with v3).
  - Admin handover: the admin names a new key; after the 24 h timelock that key signs to accept. The old key then has no power.
  - Judge list changes: admin proposes, anyone applies after a 24 h on-chain timelock.
  - Learned on devnet: pm-AMM refuses `withdraw_liquidity` once a market is resolved (`MarketAlreadyResolved`). An LP takes the pool
    back before the end time (YES+NO tokens, matched pairs redeemed for USDC), or after it collects residuals and redeems the
    winning side (the 5 Dec v3 run returned 98.19 of a 100 USDC pool that way).
  - No treasury, no withdraw. The creator half of swap fees lands in a token account owned by the PDA, and the program has no
    instruction to move it, so those fees are locked.
  - Old markets (before this program) were created by a wallet and stay wallet-resolved.
- Found by the stress tests (5 Dec 2026):
  - A re-ruling needs every judge's signature in one transaction, and Solana caps a transaction at 1232 bytes: three signatures fit
    (1216 bytes), four do not. The program allowed six judges, which would have made every dispute end in the timeout. Now at most 3.
  - Quotes: for buys of $1 or more the app's quote is within 0.01% of the fill; for buys under $1 it can be about 2% high, and the bet
    is then refused by the 1% slippage guard (no money lost). So the app's minimum bet is $1 (and $1,000 the maximum), enforced in
    the page and again in `buy()`.
  - Two markets with the same claim text share rulings: the judges sign the claim id, not the market. Same text, same truth.
  - A long unbroken source link widened the page on phones (fixed).
- Limits that remain, and why they cannot be fixed in this program:
  - The judge keys are held by Put Up's service. Anthropic and Google return unsigned answers, so a service must sign for each model;
    the chain checks our judge keys, not the vendors'. Closing this needs providers that sign their own output (as NEAR AI's TEE does).
  - A market that is never ruled on (no two judges ever agree) is never resolved: pm-AMM has no way to void a plain market, and our
    program can only call the instructions pm-AMM has. Disputed claims do time out (first ruling stands).
  - The program is locked, so these limits are permanent too: fixing anything now means a new program at a new address.

## Accounts (planned, own program: dropped)

| Account | Holds |
|---|---|
| `Market` | Claim text hash, source hash, settlement time, status, pool reserves, collateral vault |
| `Position` | Owner, market, YES shares, NO shares |
| `Challenge` | Challenger, bond, opened-at, verdicts received |
| `JudgeRegistry` | Allowed judge public keys and their provider labels |

## Instructions (planned)

`create_market`, `buy`, `sell`, `open_challenge`, `submit_verdict`, `settle`, `redeem`.

## Funder rewards (programs/rewards, devnet)

- Why: pm-AMM pays its 2% fee half to its DAO and half to the market creator; people who fund a pool got nothing, and the pool is
  expected to lose value to informed traders by the end. Without a fee for funders nobody has a reason to fund.
- What: a second program, next to the locked Put Up program. Each bet made in the app adds `pay_fee(stake)` in the same transaction:
  1% of the stake into the market's reward vault (a USDC account owned by the `pool` PDA) and 0.5% into Put Up's treasury (owned by
  the `config` PDA). With no funder recorded yet, the whole 1.5% goes to the treasury.
- Sharing: `acc` (USDC per unit of pool share, times 1e18) grows with each fee. A funder's earnings are
  `owed + recorded shares * (acc - last_acc) / 1e18`, counted only if the funder's pm-AMM position (shares, amount deposited, YES/NO
  checkpoints: bytes 72..136 of the LpPosition) is byte-for-byte what it was at the last sync; otherwise nothing for that gap. Shares are read from the funder's pm-AMM LpPosition
  (owner, market and PDA checked) and counted in units of 2^32 to keep cents-level precision without overflow.
- `sync(owner)` (anyone can call it) records the current shares. The app adds it to every deposit and before every withdrawal.
  pm-AMM's "amount deposited" only grows and a full withdrawal closes the position, so taking money out and putting it back always
  changes the fingerprint: a funder cannot earn on money that was out of the pool. Fees not credited go into `unassigned` and are
  shared out with the next bet's fee. Seeds are `pool2` and `funder2` (v2 of the accounts, 5 Dec).
- `claim` syncs, then pays everything owed to a USDC account the signer owns. Only the funder can claim; nothing is paid out beyond
  what came in (tested at every step of a 300-step random run).
- Admin: can only move platform fees out of the treasury. No instruction touches reward vaults.
- Admin handover (`propose_admin`, `accept_admin`, `cancel_admin`): the new key must sign to accept, and only after a public 60-second
  wait. The pending handover lives in its own `handover` PDA so the config account keeps its layout.
- Limits: bets placed outside the app skip the fee; funding right before a big bet and leaving right after is possible (normal
  liquidity provision, with the pool's price risk); locked since 6 Dec 2026 (no upgrade authority); no third-party audit.

## Trust model

Weaknesses seen in comparable AI-judged markets. "Plan" was the design for our own program, which we dropped for pm-AMM. "Now" is what holds on devnet today (5 Dec 2026).

| Problem | Plan (own program, dropped) | Now (pm-AMM + resolver) |
|---|---|---|
| No real users | n/a | **Not met.** Devnet test money only; no outside traders yet. Nothing here is faked: no self-trading to inflate volume. Needs real people trying the hosted app. |
| Thin liquidity | n/a | **Test money only.** Each seeded market starts with 100 test USDC from the authority wallet. Not comparable to real funds. |
| Owner still has power | No admin path in `settle`; upgrades via multisig | **Met.** Each market's authority is a program PDA; the admin's own key is refused by pm-AMM (tested). The admin can only change the judge list or hand over the admin role, each after a 24 h public timelock. No treasury, no withdraw. **The program is locked** (5 Dec 2026, tx `4tbCAMZi…`): nobody can change its code; `npm run judge` check 13 re-checks this and the code hash every run. |
| Attestation not checked on chain | Verify ed25519 verdicts on chain | **Met.** `propose_ruling` checks ed25519 signatures of registered judges from 2+ vendors over the exact verdict message, on devnet (`services/chain/program-run.json`). **Not met:** the keys are ours, not attested by the model vendors. |
| One AI provider | Two providers must agree | **Partly met.** Two matching answers from two vendors are required. Put Up still holds every judge key, so it is one operator. Only two vendors are run (Anthropic, Google); a third can be added by config and was not tried. |
| Front-running | Trading freezes when a challenge opens | **Met for judging after the end time.** pm-AMM refuses swaps after the end with `MarketExpired` (tested on devnet, `services/chain/post-end-swap.json`), and `live.cjs` rules only after the end. **Not met:** no freeze for a challenge opened before the end. |
| Cherry-picking | Verdict bound to source hash and nonce, one per judge | **Partly met.** The first on-chain ruling for a claim binds; a change needs a bonded dispute and every judge re-signing. Binding holds in the resolver. `ruleClaim` now logs every attempt to `services/judge/runs/ledger.jsonl` and refuses a second ask once a ruling settled (tested). The ledger is a file we control, not a public timestamp, and Haiku is not deterministic. |
| Circular accuracy claim | Measure against Kalshi/Polymarket outcomes | **Partly met.** `services/judge/src/eval.js` scores judges on 48 claims whose truth is computed by code from the Fed table, not by a model: Haiku alone 46/48 right (2 wrong), Gemini alone 39/47 answered right (1 wrong, 8 rate-limited), two-vendor rulings 37 right, 0 wrong, 11 no ruling (3 disagreements, 8 rate limits). One source, one table format, simple claims; the truth is the page the judges read. Not the Kalshi/Polymarket test. |

Known limits, stated up front: judge keys are chosen by whoever runs the registry, one key resolves
markets on chain, and a model can be wrong. The design reduces what one party can do. It does not remove trust.

## Build plan to 8 Dec 4pm ET

| Day | Goal | Done when |
|---|---|---|
| 5 Dec | Scaffold and pricing math | `cargo test` passes (done) |
| 6 Dec | pm-AMM on devnet: create market, deposit, bet, resolve, redeem through `services/chain` | A bet and a redeem appear in an explorer |
| 7 Dec | Wire the app to the chain and resolver. Link-to-bet page. | One claim goes from link to settled payout |
| 8 Dec | Demo video, README check, submit | Submitted before 4pm ET |

## Credits

The AI-judged claims idea comes from Priced In (NEAR Hackathon, Nov 2026). Its published
trust notes shaped the table above. No code is reused.
