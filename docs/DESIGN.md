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

Stretch goal: swap in the pm-AMM for the PREDICT bounty. The market maker is isolated in
its own crate so this is a contained change. The bounty weighs on-chain traction most, so
it only pays off if real users trade.

## Accounts (planned)

| Account | Holds |
|---|---|
| `Market` | Claim text hash, source hash, settlement time, status, pool reserves, collateral vault |
| `Position` | Owner, market, YES shares, NO shares |
| `Challenge` | Challenger, bond, opened-at, verdicts received |
| `JudgeRegistry` | Allowed judge public keys and their provider labels |

## Instructions (planned)

`create_market`, `buy`, `sell`, `open_challenge`, `submit_verdict`, `settle`, `redeem`.

## Trust model (planned)

Weaknesses seen in comparable AI-judged markets, and what Put Up does about each:

| Problem | Put Up |
|---|---|
| Admin can overrule a ruling or withdraw treasury funds | No admin path in `settle`. Program upgrades go through a multisig with a timelock. |
| Judge keys registered by hand and not checked on chain | Verdict signatures verified on chain with Solana's ed25519 program |
| All judges from one provider | Threshold needs verdicts from at least two providers |
| Trading open while a claim is judged | Trading freezes when a challenge opens |
| A relayer can re-ask a model and keep the answer it likes | Verdict is bound to the source hash and a nonce, one verdict per judge per challenge |
| Accuracy measured by an AI | Accuracy is measured against outcomes that settled on Kalshi or Polymarket |

Known limits, stated up front: judge keys are still chosen by whoever runs the registry,
and a model can be wrong. The design reduces what one party can do. It does not remove trust.

## Build plan to 8 Dec 4pm ET

| Day | Goal | Done when |
|---|---|---|
| 5 Dec | Scaffold and pricing math | `cargo test` passes (done) |
| 6 Dec | Program: `create_market`, `buy`, `sell`, `redeem` on devnet | A bet and a redeem appear in an explorer |
| 7 Dec | Challenge, verdicts, `settle`. Link-to-bet page. | One claim goes from link to settled payout |
| 8 Dec | Demo video, README check, submit | Submitted before 4pm ET |

## Credits

The AI-judged claims idea comes from Priced In (NEAR Hackathon, Nov 2026). Its published
trust notes shaped the table above. No code is reused.
