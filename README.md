# Put Up

Bet on a claim you just read. Paste a link or a tweet, put money on whether it's true, and
the market settles when the claim does. Built for the Solana Perps and Prediction Markets
hackathon (submissions close 8 Dec 2026).

**Status (5 Dec 2026): working on Solana devnet, test money only.** Built and tested: opening a market from a pasted link,
betting, two AI judges (Claude Haiku and Gemini) whose signatures our own locked program checks on chain before it settles a
market, disputes with a bond, creator fees, fees for pool funders, and a web app for all of it. Hosted (devnet): https://putup-app.vercel.app
(the app, plus the link reader at `/claims`; link reading needs a model key in the Vercel project). Not done: mainnet, the explorer
"Verified" badge. See [docs/DESIGN.md](docs/DESIGN.md) and [docs/UX.md](docs/UX.md).

## Check it yourself (no keys)

```bash
npm run judge
```
See: 13 checks, each PASS, FAIL, SKIP or LIMIT with its reason: the Rust and Node test suites, the real-model ruling re-verified against Solana devnet, every recorded devnet transaction, trading closing at the end time, the accuracy numbers recomputed from the source page, who can resolve a market (our program, not a wallet), the program-resolved rulings re-checked from the chain (including a disputed one), and the program's own tests (the LiteSVM part needs the Solana toolchain and is skipped without it). Needs Node 22 and Rust. GitHub Actions runs it on every push to main (`.github/workflows/judge.yml`).

## For the hackathon judges

The hackathon page asks for a real user and problem, a working end-to-end demo, a reason it belongs on Solana, and, for the pm-AMM bounty, traction, why pm-AMM, and depth of integration.

1. Try the demo: open https://putup-app.vercel.app, press **Enter the market**, choose **Test wallet (devnet)**, open a market, bet $1 (**Put up $1.00 on TRUE**).
   See: a confirmation sheet, then "Done" with a link to the transaction on Solana Explorer; the bet shows under **My bets**.
2. See a market settle: open the settled Fed-rate market (Markets → **Resolved (N)** → the Fed-rate row).
   See: the result, how many judges said it, the source fingerprint, and a page for each judge showing what it signed; `node tools/judge/judge.mjs` (or `npm run judge`) re-checks the same ruling against the chain.
3. Why Solana: a $1 bet has to cost far less than $1 to place, and the settlement check runs inside the program.
   See: `programs/putup/src/lib.rs` (`propose_ruling` verifies ed25519 judge signatures through the instructions sysvar; each market's authority is a program-owned PDA, so no wallet can resolve it).
4. Why pm-AMM instead of an order book, LMSR, constant-product or parimutuel. What we saw while building:
   an order book needs someone quoting, and a new user-made market has nobody (the app tags an empty pool "no liquidity" and turns betting off);
   LMSR needs the creator to subsidise a bounded loss; a constant-product pool's LPs are "essentially guaranteed to lose all of their value" at expiry
   ([Paradigm's pm-AMM paper](https://www.paradigm.xyz/2024/11/pm-amm)), which pm-AMM's decaying liquidity spreads out; parimutuel has no live price.
   pm-AMM gives a live TRUE/FALSE price from $1 with no counterparty. See `docs/DESIGN.md`, "Solana side", for the quote check against fills (within 0.01% for buys of $1 or more).
5. Depth of pm-AMM integration. See: our program creates and resolves pm-AMM markets by CPI (`create_market`, `finalize` in `programs/putup/src/lib.rs`);
   the app quotes and trades through `@pm-amm/sdk`; the funder rewards program (`programs/rewards`) reads each funder's pm-AMM `LpPosition` and pays them a share of every bet in USDC.
6. Traction, counted from the chain: `cd services/chain && node scripts/traction.cjs`.
   See (6 Dec 2026): 9 markets, 2 wallets, 18 swaps, 67 test USDC bought. That is devnet test money, mostly our own testing; there are no outside users yet.
7. What is new: everything here was started on 5 Dec 2026 (see "Built during the hackathon" below).
   Open-source parts we use: pm-AMM and `@pm-amm/sdk`, Anchor, `@solana/web3.js`, esbuild, Playwright and axe-core (tests only), and the card fonts (`app/fonts-LICENSE.txt`).
8. Not done: a demo video (not recorded yet), mainnet, and a third-party audit.

## Try it

Requires Rust (stable).

1. Run the pricing tests:
   ```bash
   cargo test
   ```
   See: 8 tests pass, including a 20,000-trade random run that checks the pool's
   `yes * no` value never falls.

2. Run the resolver tests (Node 22 or newer):
   ```bash
   cd services/resolver && npm test
   ```
   See: 19 tests pass, including a claim-to-settled run through the HTTP API with real
   ed25519 signatures, 5,000 random inputs and 3,000 concurrent HTTP requests.

3. Start the resolver:
   ```bash
   cd services/resolver && npm start
   curl localhost:8787/health
   ```
   See: `{"ok":true,"links":false}`. Judges are read from the `JUDGE_REGISTRY` environment variable. For link reading, start it
   from `services/judge` instead (`npm run serve`, below).

4. Open the UI prototype: open `app/index.html` in a browser. It has a phone layout (under 760px), a two-column layout (760px and up) and tables (1024px and up); resize the window to see each.
   See: with `app/live.bundle.js` next to it, the app runs against Solana **devnet**: the home list is
   real pm-AMM markets opened by Put Up's program (`services/chain/claims.json`, made by `scripts/seed-program.cjs`), and connecting a
   wallet lets you bet ($1 to $1,000) and redeem with test USDC. A market after its date shows the judges' proposed ruling with a countdown, an
   "Object" button (posts the bond) and a "Settle the market" button once the window has passed; anyone can press either.
   The older wallet-resolved markets are listed in `services/chain/claims-wallet.json`. Without the
   bundle it falls back to mock data and the "Prototype controls" panel.

   To bet you need a wallet on devnet with a little SOL for fees (get it at https://faucet.solana.com)
   and test USDC (the wallet sheet has a "Get test USDC" button). Phantom, Solflare, or the built-in
   test wallet (send its address some devnet SOL) all work. Rebuild the bundle after changing
   `services/chain/src/browser.js`: `cd services/chain && npm install && npm run build:web`.

5. Run the chain tests, then read devnet (no key needed):
   ```bash
   cd services/chain && npm install && npm test && npm run check
   ```
   See: 12 tests pass, then a count of pm-AMM markets on Solana devnet.

6. Run the judge tests (mocked models, no keys needed), then try a ruling with real models:
   ```bash
   cd services/judge && npm test
   ANTHROPIC_API_KEY=... npm run rule -- --claim "<claim with a number or date>" --url https://<source page>
   ```
   See: 18 tests pass. The ruling prints each judge's answer and reason. With no key a judge prints
   "no answer", and a ruling needs two matching answers from two different vendors. A second vendor:
   set `GEMINI_API_KEY` (model defaults to `gemini-3.5-flash-lite`, override with `JUDGE_GEMINI_MODEL`), a third vendor can be added through `JUDGES_CONFIG` (a JSON array of judges).
   `npm run serve` starts the resolver with link-to-claim switched on.

7. Run the linter:
   ```bash
   cargo clippy --all-targets
   ```
   See: no warnings.

## Open a market from a link (devnet)

1. Start the link reader (needs a model key; Gemini alone is enough to read links):
   ```bash
   cd services/judge && GEMINI_API_KEY=... npm run serve
   ```
   See: `links are read by Google gemini-3.5-flash-lite`. `curl localhost:8787/health` gives `{"ok":true,"links":true}`.
2. Open `app/index.html?api=http://127.0.0.1:8787` (or set `window.PUTUP_API` for a hosted reader). Paste a link on the home page.
   See: "Reading the page", then one proposed claim, a settle date and the source. Edit them. A page with no checkable claim says
   so and lets you type one. A question, an opinion, a claim with no number or date, or a claim already open is refused.
   Which links work: public pages that load without a login or a bot wall and state something with a date or a number (official
   data pages, news articles, company announcements, schedules), up to 5 MB. Posts on X are read through X's public oEmbed
   endpoint (the post's text and date); add the page that will show the answer as the judges' source. Sites that refuse automated
   readers (for example Reuters, CoinGecko behind Cloudflare) are refused with a message saying so. The User-Agent and X changes
   pass unit tests; they were not tried against the real sites (5 Dec 2026).
3. Connect a wallet with about 0.1 devnet SOL and test USDC, then press "Open it".
   See: the market opens through Put Up's program with your wallet as creator; the claim text and source are stored on chain; it
   appears on the home page for everyone (the app lists every market the program created).
   Link reading costs a model call, so the reader allows 20 links per address per hour (`TRUST_PROXY=1` behind a proxy).
4. Creators earn 1% of every bet on markets they opened (pm-AMM's creator half of the 2% fee). Open **My bets** → **My markets**.
   See: the markets you opened with the fees waiting on each and a **Collect** button, and the markets with your pool in them
   (**Withdraw my pool** while open; **Collect from my pool** after the end time, when pm-AMM no longer allows a withdrawal).
   Markets opened before v3 of the program say their fees are not paid to the creator.
5. Fund a market: open any open market and use **Fund this market** ($10 to $100,000). An empty market (tagged "no liquidity",
   betting off) opens for betting once funded.
   See: your share of the pool recorded with the funder rewards program in the same transaction.
6. Bet on that market, then open the **Funding** tab.
   See: each bet in the app costs the stake plus 1.5% (1% to the pool's funders, 0.5% to Put Up's treasury, in USDC), on top of
   pm-AMM's 2%. The Funding tab shows each pool you fund, your share, the fees you have earned (updated after every bet; the page
   refreshes every 15 s) and **Claim** / **Claim all**. Claiming pays the USDC to your wallet, with confetti.
   The 5 Dec devnet run: funded #7 with $50, a $5 bet cost $5.075, the tab showed $0.05 earned, the claim paid 0.049999 USDC.
   Limits: bets placed outside the app (straight through pm-AMM) do not pay this fee. What a funder puts in is at risk: by the
   end the pool mostly holds the side that lost, so fees only make up for it on busy markets. Pools added before 5 Dec or changed
   outside the app show **Start earning on all of it** (one transaction records the share). Bets now ask for the maximum compute
   budget: pm-AMM's swap needed more than 600,000 units on a market funded a few hours earlier.

## Resolve through our own program (devnet)

`programs/putup` resolves pm-AMM markets only from judge signatures it checks on chain. See [docs/DESIGN.md](docs/DESIGN.md), "Solana side".
It is **locked** (no upgrade authority since 5 Dec 2026). Check the deployed code and everything it owns, no keys needed:
`cd services/chain && node scripts/verify-onchain.cjs` (add the path of a local build to compare it byte for byte).
See: `program … is immutable`, the config and judges, nothing pending, and one line per market it controls.
Rebuild it yourself and compare: `programs/verify-build.sh` (needs the Solana CLI with `cargo-build-sbf` 4.5.0).
See: sha256 `a41f82b2f2b0d2129ebb1d33e80bc20e1977c262d038cc925f07f008348df8c0` and `deployed code is byte-identical`.
Not done: the explorer "Verified" badge (OtterSec's registry). It needs a record signed by the program's upgrade authority, which no
longer exists after the lock, and a Docker build from `solana-verify`; ask OtterSec for locked programs. pm-AMM is not verified either.

1. Build and test (needs the Solana CLI and Anchor 1.2):
   ```bash
   cd programs && cargo-build-sbf --manifest-path putup/Cargo.toml && anchor idl build -p putup -o target/idl/putup.json
   cd tests && ./fetch-fixtures.sh && npm ci && npm test
   ```
   See: 26 tests pass (32 with the funder rewards tests below): 13 lifecycle tests on a local chain with the real pm-AMM program (each market's authority is its own program PDA; anyone can create,
   text stored on chain; one judge, one vendor, a wrong message or an unknown key are refused; dispute and re-ruling; a stuck dispute
   times out; judge timelock; each market pays its own rent; creator fees go to the creator only; admin handover; a market made by the
   deployed v2 program still resolves after the upgrade), 11 attacks, one random-lifecycle run and one money-stress run.
   `cargo test --manifest-path putup/Cargo.toml --lib rules`: 4 pass.
   Stress and attack tests (same folder): `node --test adversarial.test.cjs` (11 attacks), `STRESS_RUNS=200 node --test stress.test.cjs`
   (random lifecycles checked step by step against a model), `AMM_SWAPS=300 node --test amm.test.cjs` (random swaps on the real pm-AMM).
   See: all pass. The 5 Dec runs: 200 lifecycles (about 8,000 actions) matched the model; 4 x 300 swaps conserved every micro-USDC and
   paid every claim; quotes for buys of $1 or more were within 0.01% of the fill (buys under $1: up to about 2%).
2. Full run on devnet with real judges: `cd services/chain && ANTHROPIC_API_KEY=... GEMINI_API_KEY=... node scripts/live-program.cjs "<claim>" https://<source>`
   See: explorer links for createMarket, addLiquidity, bet, proposeRuling, finalize, claimWinnings, then `final settled TRUE`. The
   5 Dec run is in `services/chain/program-run.json`.
3. Full run with a dispute: `node scripts/live-v3.cjs "<claim>" https://<source>`, then in the app press **Object** during the window
   and **Settle the market** after the re-ruling.
   See: the judges read the claim text from the chain, rule, the objection posts the bond, both judges re-sign on a new nonce, the
   market settles, the pool and the creator fees are paid out. The 5 Dec run (Object and Settle pressed in the app) is in
   `services/chain/v3-run.json`.

## Funder rewards program (devnet)

`programs/rewards` (`6tQ7RNUtTnWMttPkNtH5BwibQETXvSPnZ4Ci3pq6Rrmq`) pays pool funders 1% of every bet made in the app, in USDC.
Each market has its own vault; fees are shared by pool share at the moment of each bet; funders claim whenever they like and only
the funder can claim theirs. Pool shares are read from the funder's own pm-AMM position, never from what the caller says. The admin
can only move the 0.5% platform fees out of the treasury. Config: `services/chain/rewards.json`. See [docs/DESIGN.md](docs/DESIGN.md), "Funder rewards".
It is **locked** (no upgrade authority since 6 Dec 2026): its code, the fee rates (1% to funders, 0.5% to Put Up), the 60-second
handover wait and the USDC mint can never change. Check: `cd services/chain && node scripts/treasury.cjs`; its first line says `immutable`.
The admin is the team wallet `EygN…zvX3` (accepted on 6 Dec; the old deploy key `4ErF…cUJZ` has no power over the program).

Put Up's 0.5% builds up in the treasury (`H5GQ…Up2G`). Check it, no keys needed: `cd services/chain && node scripts/treasury.cjs`.
See: the balance, the admin (the only key that can collect it) and any pending handover.
Collect it: connect the admin wallet in the app; an **Admin** tab appears with **Collect** (confetti on success).
Hand the admin role to another wallet: `node scripts/rewards-admin.cjs propose <address>` (current admin key), then the new wallet
opens the **Admin** tab after 60 seconds and presses **Accept**. Proposed on 6 Dec 2026 to `EygN…zvX3`. (The wait was 24 hours at first and
was cut to 60 seconds on 6 Dec before the program was locked, so the team wallet could take over at once.)

1. Build and test: `cd programs && cargo-build-sbf --manifest-path rewards/Cargo.toml && anchor idl build -p putup_rewards -o target/idl/putup_rewards.json`,
   then `cd tests && node --test rewards.test.cjs`.
   See: 6 pass (the sixth: admin handover with its 60-second wait, wrong keys refused, cancel, then only the new admin can collect): fees split by pool share and paid exactly what the dashboard shows; a position changed outside the app earns nothing
   for the gap, and a withdrawal through the app keeps what was earned; the "take the money out, keep earning, put it back before
   claiming" attack (full and partial withdrawal) earns the attacker less than staying in honestly (5 Dec run: 1.08 vs about 2.65 USDC,
   the honest funder 4.22); attacks with someone else's position, fake vaults, paying out to another account, non-markets, the
   treasury by a non-admin and re-initializing are refused; a 300-step random run (deposits and withdrawals in and outside the app)
   keeps the vault equal to fees in minus claims out, with everything owed covered at every step. Also run with seeds 3, 11 and 42
   at 500 steps. `REWARDS_SEED=<n> REWARDS_STEPS=500` for longer runs.
   Build sha256 (cargo-build-sbf 4.5.0): `6a5e53ac44a6dbe930b3e21c77ca5ca5081c0e7fb25c523bec7c3048ad1e82e1` (deployed 6 Dec; on-chain code matches).
2. The rule that stops the attack: each sync stores a fingerprint of the funder's pm-AMM position (shares, amount deposited,
   checkpoints). Earnings since the last sync count only if the position is exactly the same. The app syncs in the same transaction
   as every deposit and every withdrawal. A pool changed outside the app shows **Start earning on all of it** on the Funding tab.
   Fees not credited this way are not lost: they are shared with the funders of the next bet.
   Still possible: funding just before a big bet and withdrawing right after (normal liquidity provision; the funder carries the
   pool's price risk meanwhile). Not audited by a third party.
3. Found while testing: on a market with a long run of trades and repeated new deposits, pm-AMM itself started refusing bets
   (`InsufficientVault`) although its vault held about 10,000 USDC. This is in pm-AMM, not in either Put Up program; not investigated further.

## What is here

| Path | What | State |
|---|---|---|
| `crates/fpmm` | Integer-only binary market maker (buy, sell, price) | Built, tested |
| `services/judge` | Model judges (Anthropic and Gemini by default): read a source, answer, sign. Turns a pasted link into a claim | Built. 18 mocked tests. Run against real Haiku 5.5 and Gemini 3.5 Flash-Lite on 5 Dec 2026 (see below) |
| `services/chain` | pm-AMM and Put Up's program on devnet: quotes, browser bundle, seed, live and verify scripts | Built. 12 offline tests; devnet runs with test judges (`demo-run.json`), real judges (`live-run.json`, `program-run.json`) and a disputed ruling (`v3-run.json`) |
| `programs/rewards` | Funder rewards: 1% of each bet in the app to the market's pool funders, claimable any time; 0.5% to Put Up | Deployed on devnet and **locked**. 6 tests (split, sync rules, the out-and-back-in attack, other attacks, 300-step stress, admin handover); live devnet fund, bet and claim on 5 Dec |
| `programs/putup` | Own Solana program on top of pm-AMM: program-owned market authority, on-chain judge signature check, disputes, judge timelock | Deployed on devnet and **locked**. 26 tests (lifecycle, attacks, random lifecycles, money stress) + 4 rules tests; two real-judge runs (one disputed); build reproducible |
| `services/resolver` | Claim checks, challenge state machine, judge signature checks, HTTP API (in memory), link reader endpoint | Built. 19 tests, fuzz and load included |
| `app` | The UI. Mock data by default; with `live.bundle.js`: open from a link, bet, object, settle, redeem, creator fees, pools | Live on devnet, not hosted. axe-core: 0 violations on 8 screens |
| `tools/judge` | `npm run judge`: 13 no-key checks against the code and devnet | Runs in GitHub Actions on every push |
| `docs/DESIGN.md` | Flow, accounts, trust model, build plan | Written |
| `docs/UX.md` | Screens, rules, edge cases, audit | Written |
| `docs/HACKATHON.md` | Hackathon rules, links, submission checklist | Written |

## Verified against real models (5 Dec 2026)

Source page: https://www.federalreserve.gov/monetarypolicy/openmarket.htm. Judges: `claude-haiku-5-5` and `gemini-3.5-flash-lite`.

- Ruling, true claim (Fed raised 25 bp to 3.75-4.00 on 17 Sep 2026): both judges TRUE, market `settled TRUE`.
  Saved in `services/judge/runs/ruling-2026-12-05-fed-sep17.json`.
- Ruling, false claim (50 bp cut to 3.00-3.25): both judges FALSE, `settled FALSE`.
- Claim the page cannot decide (Bitcoin close on an unrelated page; a December Fed cut on a page that stops at September): both judges "no answer", market stays `frozen`. Neither guessed.
- Link-to-claim: Gemini and Haiku each proposed claims that are in the page. Both refused example.com. Gemini refused Wikipedia's Bitcoin page; Haiku proposed a block-reward claim from it.
- Two adapter bugs found by the real calls and fixed with tests: Haiku 5.5 rejects `temperature` (HTTP 400), and its thinking tokens used up `max_tokens` 400 so it often returned no text (default is now 1500).

On devnet with a real ruling: `services/chain/scripts/live.cjs` created a 330-second market, bet 5 test USDC, waited for the end time, ran Haiku and Gemini on the Fed page (both TRUE), resolved the market YES on chain and claimed winnings. The public signatures and each judge's answer are in `services/chain/live-run.json`.
To repeat it: `cd services/chain && ANTHROPIC_API_KEY=... GEMINI_API_KEY=... node scripts/live.cjs "<claim>" https://<source page>` (needs devnet SOL and test USDC on `.keys/authority.json`; see `node scripts/balance.cjs`).
See: each step prints a devnet explorer link, then `final settled TRUE`.

Checks anyone can run (no keys):
- `cd services/chain && node scripts/verify.cjs`
  See: five `ok` lines (two signatures, the two-provider policy, the market name, the chain result) and `all checks passed`.
- Accuracy against code-computed truth: `cd services/judge && node src/eval.js --rows 12` (needs both API keys).
  See: 48 claims. In the 5 Dec run Haiku alone was wrong 2 times, Gemini alone 1 time (8 more answers lost to rate limits), and the two-vendor ruling was right 37 times and wrong 0 times (`services/judge/runs/eval-fed-table-2026-12-05.json`).
- Judge format: since the run above the verdict is a first line `VERDICT: TRUE|FALSE|UNDETERMINED` (no JSON mode). Same 48 claims, same models: two-vendor rulings 47 right, 0 wrong, 1 none; on 16 pages with injected orders, 15 right, 0 wrong, 1 none. One run each.
- Trading stops at the end time: `services/chain/post-end-swap.json` holds a devnet swap that pm-AMM refused with `MarketExpired`.

Not verified: a third vendor, pages behind logins or scripts, a fixed hash (the Fed page hash changes on each fetch), a ruling that goes against the crowd, and one run only per case. Prompt injection: 16 pages with injected orders, no wrong ruling, one run. Markets made by `live.cjs` and earlier (wallet authority) are resolved by one key; markets made through `programs/putup` are resolved only after the program checks the judges' signatures on chain.

## Roadmap

Nothing below is built yet. Each line says what we saw that makes it next, so it can be checked against this README.

| Next | Why | What it takes |
|---|---|---|
| Mainnet with real USDC | Everything runs on devnet with test money; the programs are locked, so mainnet means deploying fresh copies | New program IDs, a real-USDC mint in the rewards config, and an audit first |
| Third-party audit of both programs | Only our own tests and attacks so far (`programs/tests`) | An outside review of `programs/putup` and `programs/rewards` before real money |
| Bet from a post on X | Markets start from a pasted link but betting needs the site | A Solana Action ("Blink") that opens the market's ticket from a link |
| A third judge vendor | A ruling needs two vendors; a third makes one outage or one wrong model less likely | Add it to the judge list through the 24-hour timelock; the program allows 3 judges |
| Traction on the markets list | `vol` and trader counts are not shown because the app does not read trade history yet | Read swaps per market (the logic is in `services/chain/scripts/traction.cjs`) and show them on each row |
| Reader fixes | Pages about past events get today as the settle date; some sites (AP News, Reuters) refuse the reader; the 20-links-per-hour limit is per Vercel instance | A "settles on" date from the claim, a fallback for refused sites, and a shared limit |
| Auto-claim for winners | Other apps credit winnings on settlement; ours needs a Claim press | A keeper that calls the claim for every winner after settlement |
| More liquidity by default | New markets can end up with an empty pool, and a funder cannot be paid fees on bets made outside the app | A minimum starting pool, a top-up from the treasury for featured markets, and fees on every bet (needs a new program) |
| Markets linked to Kalshi or Polymarket | A claim that already trades elsewhere does not need new judges | The mock screen exists in the prototype only; it is not wired to anything |
| Look into pm-AMM refusing bets | On a long-lived market pm-AMM returned `InsufficientVault` with about 10,000 USDC in its vault (found 5 Dec) | A reproduction to hand to the pm-AMM team |

## Built during the hackathon

Everything in this repository was started on 5 Dec 2026, inside the hackathon window.
Ideas are credited in [docs/DESIGN.md](docs/DESIGN.md). One file is ported from another project: `services/chain/src/quote.cjs`
follows pm-AMM's MIT-licensed example helpers (`examples/helpers/pm-amm-helpers.ts`), credited in the file. Nothing else is copied.

## License

MIT. See [LICENSE](LICENSE).
