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
- **Trust change.** pm-AMM lets only the market creator resolve a market. So Put Up's settler key is
  the creator, and one key can resolve. What limits it: `settleOnChain` signs only when the resolver
  holds a settled ruling for that exact claim and the chain says the market ended and is unresolved
  (tested). The judge signatures and source fingerprint are public, so a wrong resolution is
  provable. The chain does not enforce it. This is weaker than the original plan of verifying judge
  signatures inside our own program, and is a stated limit of the pm-AMM.

## Accounts (planned, own program: dropped)

| Account | Holds |
|---|---|
| `Market` | Claim text hash, source hash, settlement time, status, pool reserves, collateral vault |
| `Position` | Owner, market, YES shares, NO shares |
| `Challenge` | Challenger, bond, opened-at, verdicts received |
| `JudgeRegistry` | Allowed judge public keys and their provider labels |

## Instructions (planned)

`create_market`, `buy`, `sell`, `open_challenge`, `submit_verdict`, `settle`, `redeem`.

## Trust model

Weaknesses seen in comparable AI-judged markets. "Plan" was the design for our own program, which we dropped for pm-AMM. "Now" is what holds on devnet today (5 Dec 2026).

| Problem | Plan (own program, dropped) | Now (pm-AMM + resolver) |
|---|---|---|
| No real users | n/a | **Not met.** Devnet test money only; no outside traders yet. Nothing here is faked: no self-trading to inflate volume. Needs real people trying the hosted app. |
| Thin liquidity | n/a | **Test money only.** Each seeded market starts with 100 test USDC from the authority wallet. Not comparable to real funds. |
| Owner still has power | No admin path in `settle`; upgrades via multisig | **Not met.** One settler key is the market creator and can resolve any market it created. The "settled ruling exists" check is off-chain. Swap fee is 2% (pm-AMM), half to the creator. Mitigation: `services/chain/scripts/verify.cjs` lets anyone check a resolution against the signed verdicts, so a wrong one is provable. It does not prevent it. |
| Attestation not checked on chain | Verify ed25519 verdicts on chain | **Not met on chain.** Verified in the resolver, and publicly re-checkable with `verify.cjs` (signatures, 2-provider policy, chain result). A tampered answer fails it (tried). |
| One AI provider | Two providers must agree | **Partly met.** Two matching answers from two vendors are required. Put Up still holds every judge key, so it is one operator. Only two vendors are run (Anthropic, Google); a third can be added by config and was not tried. |
| Front-running | Trading freezes when a challenge opens | **Met for judging after the end time.** pm-AMM refuses swaps after the end with `MarketExpired` (tested on devnet, `services/chain/post-end-swap.json`), and `live.cjs` rules only after the end. **Not met:** no freeze for a challenge opened before the end. |
| Cherry-picking | Verdict bound to source hash and nonce, one per judge | **Partly met.** Binding holds in the resolver. `ruleClaim` now logs every attempt to `services/judge/runs/ledger.jsonl` and refuses a second ask once a ruling settled (tested). The ledger is a file we control, not a public timestamp, and Haiku is not deterministic. |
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
