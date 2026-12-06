# Put Up

**Paste a link. It becomes a prediction market. Two AI judges settle it, and a locked Solana program checks their signatures.**

Live demo: **https://putup-app.vercel.app** · Solana devnet, test money only · Built for the [Solana Perps and Prediction Markets hackathon](https://hackathons.solana.com/hackathons/perps-and-prediction-markets)

![Put Up: paste a link, the claim is pulled out, then a $1 bet on devnet](docs/demo.gif)

*Paste a link, the AI pulls out a checkable claim, then a real $1 bet on Solana devnet (live recording, 6 Dec 2026).*

> **Status (6 Dec 2026):** works end to end on devnet. Not audited. No outside users yet (2 wallets, 18 swaps, 67 test USDC). No demo video yet.

## What it does

1. **Make a market:** paste a news page, a data page or a post on X. A model pulls out one claim a date or number can settle.
2. **Bet:** TRUE or FALSE, from $1. The price is the crowd's odds. A winning share pays $1.
3. **Settle:** on the settle date two judges from different companies (Claude Haiku, Gemini) read the source and sign a verdict. The on-chain program accepts a ruling only if it checks both signatures. Anyone can object by posting a bond.

## Try it in 60 seconds

1. Open the live demo and press **Enter the market**, then choose **Test wallet (devnet)**.
   See: you're in, with 1,000 test USDC available from **+ Test USDC**.
2. Open a market and press **Put up $1.00 on TRUE**.
   See: a confirmation, then a link to your transaction on Solana Explorer.
3. Open **Resolved** on the Markets page, then the Fed-rate market.
   See: the result, both judges' verdicts and the source fingerprint.

## What the judges asked for, and where to look

| Asked for | Where |
|---|---|
| A real user and problem | Anyone who doubts a claim can bet on it, and no admin can overrule the result. No outside users yet. |
| A working end-to-end demo | "Try it in 60 seconds" above, and the live demo |
| A reason it belongs on Solana | $1 bets stay cheap, and the program checks the judges' signatures on chain: `programs/putup/src/lib.rs` |
| Quality of execution | The evidence table below: 13 checks, 32 program tests, both programs locked |

## Architecture

![Architecture: the web app, link reader and two judges off chain; the Put Up program, pm-AMM and the rewards program on Solana devnet](docs/architecture.svg)

On the settle date both judges must sign the same answer, or nothing settles. Objecting with a bond forces a re-ruling that needs every judge to sign again.

| Part | What it is | Where |
|---|---|---|
| Put Up program | Creates and resolves markets. Verifies judge signatures. Locked: no upgrade authority. `BtmS…Ysh` | `programs/putup` |
| Rewards program | Pays pool funders 1% of every bet in USDC; 0.5% to Put Up's treasury. Locked. `6tQ7…Rrmq` | `programs/rewards` |
| pm-AMM | The market maker (prices, pools, redemption). Not ours. `GV1F…16y` | [Paradigm paper](https://www.paradigm.xyz/2024/11/pm-amm) |
| Judges | Claude Haiku 5.5 and Gemini 3.5 Flash-Lite. Each signs with its own key | `services/judge` |
| Link reader | Turns a page into a claim. Runs as a Vercel function | `api/reader.js`, `services/resolver` |
| App | One HTML page plus a bundled chain client | `app/`, `services/chain` |

Stack: Solana (devnet), Anchor 1.2, pm-AMM and `@pm-amm/sdk`, `@solana/web3.js`, esbuild, Vercel. Tests: LiteSVM, Playwright, axe-core.

## Evidence: re-check any claim yourself (no keys needed)

| Claim | How to check |
|---|---|
| The 13 core checks pass | `npm run judge`. See: 13 PASS lines (runs in GitHub Actions on every push) |
| Put Up's program is locked and matches the source | `cd services/chain && node scripts/verify-onchain.cjs`. See: `immutable`, code sha256 `a41f82b2…` |
| The rewards program is locked | `cd services/chain && node scripts/treasury.cjs`. See: `immutable`, the treasury balance, the admin |
| 32 program tests (attacks and stress included) pass | `cd programs/tests && npm ci && npm test` |
| Real models ruled a real claim, settled on chain | `services/chain/program-run.json`, `v3-run.json` (a disputed ruling) |
| What the chain shows about activity | `cd services/chain && node scripts/traction.cjs` |

Every run step and recorded result is in [docs/DETAILS.md](docs/DETAILS.md).

## How it compares

As of 6 Dec 2026, from public docs and reports (partial research; "not documented" means our sources did not say). Sources: [Jupiter Predict docs](https://docs.jup.ag/user-docs/trade/predict/faq), [Polymarket resolution docs](https://docs.polymarket.com/developers/resolution/UMA), [Kalshi on Solana](https://news.kalshi.com/p/kalshi-solana-tokenized-predictions), [The Block on Drift](https://www.theblock.co/post/396361).

| | Who decides the outcome | Verified on Solana | Anyone can create | Fees | Minimum |
|---|---|---|---|---|---|
| **Put Up** | Two AI judges from different companies | Both signatures checked by a locked program | Yes, from a link | 2% pm-AMM (half to the creator); +1% to pool funders and +0.5% to Put Up on bets made in the app | $1 |
| Jupiter Predict | The market source (mainly Polymarket) | Some results recorded on chain, others settled by the integration | No | Polymarket's fee plus a 2% Jupiter builder fee | $5 |
| Kalshi on Solana (DFlow) | Kalshi, off chain | Tokens redeem after settlement; the decision is off chain | No (Kalshi-listed) | Not documented | Not documented |
| Polymarket (reference) | UMA optimistic oracle, token-holder vote if disputed | On Polygon, not Solana | No (curated) | Taker fees | Not documented |

We found no other live system that combines chain-verified signatures with judges from several vendors. The search was partial, so read that as "we found none", not "none exists".

## What "verified on chain" does and does not prove

It proves the verdict bytes were signed by the registered judge keys, and that nobody swapped the outcome afterwards. It does **not** prove the verdict is true. You still trust the two judge keys, the model vendors, and the page the judges read. Two models from different companies can make the same mistake (studies of other models measured 0.53 to 0.69 error correlation), so agreement is weaker evidence than it looks. The admin can change the judge list, but only through a public 24-hour wait. Programs are not audited.

## Roadmap

Nothing below is built yet.

| Next | Why |
|---|---|
| Mainnet with real USDC | Everything runs on devnet with test money; the programs are locked, so mainnet means fresh deployments |
| Third-party audit of both programs | Only our own tests and attacks so far |
| Bet from a post on X | A Solana Action ("Blink") that opens the ticket from a link |
| A third judge company | One outage or one wrong model matters less; the program allows 3 judges |
| Volume and trader counts on each market | The app does not read trade history yet (the logic is in `scripts/traction.cjs`) |
| More liquidity by default | Fees on every bet need a new program; a $25 minimum starting pool is done |

## More

[docs/DETAILS.md](docs/DETAILS.md) (all run steps and results) · [docs/DESIGN.md](docs/DESIGN.md) (flow, accounts, trust model) · [docs/UX.md](docs/UX.md) (screens and audit) · Built entirely inside the hackathon window, from 5 Dec 2026. One file follows pm-AMM's MIT-licensed example helpers (`services/chain/src/quote.cjs`).

MIT. See [LICENSE](LICENSE).
