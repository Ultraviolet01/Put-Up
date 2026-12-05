# Put Up

Bet on a claim you just read. Paste a link or a tweet, put money on whether it's true, and
the market settles when the claim does. Built for the Solana Perps and Prediction Markets
hackathon (submissions close 8 Dec 2026).

**Status: early.** Built and tested: the pricing math, the resolver service, and a clickable UI
prototype with mock data. Not built: the Solana program, a real front end, any deployment.
See [docs/DESIGN.md](docs/DESIGN.md) and [docs/UX.md](docs/UX.md).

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
   See: 13 tests pass, including a claim-to-settled run through the HTTP API with real
   ed25519 signatures.

3. Start the resolver:
   ```bash
   cd services/resolver && npm start
   curl localhost:8787/health
   ```
   See: `{"ok":true}`. Judges are read from the `JUDGE_REGISTRY` environment variable.

4. Open the UI prototype: open `app/index.html` in a browser. It has a phone layout (under 760px), a two-column layout (760px and up) and tables (1024px and up); resize the window to see each.
   See: every screen in `docs/UX.md` with mock data. Open "Prototype controls" at the bottom to
   trigger failed transactions, a price move, the wrong network, and empty or failed lists.

5. Run the linter:
   ```bash
   cargo clippy --all-targets
   ```
   See: no warnings.

## What is here

| Path | What | State |
|---|---|---|
| `crates/fpmm` | Integer-only binary market maker (buy, sell, price) | Built, tested |
| `programs/putup` | Solana program: markets, bets, challenges, settlement | Not started |
| `services/resolver` | Claim checks, challenge state machine, judge signature checks, HTTP API (in memory) | Built, tested |
| `app` | Clickable UI prototype of every screen, mock data, no backend calls | Prototype |
| `docs/DESIGN.md` | Flow, accounts, trust model, build plan | Written |
| `docs/UX.md` | Screens, rules, edge cases, audit | Written |
| `docs/HACKATHON.md` | Hackathon rules, links, submission checklist | Written |

## Built during the hackathon

Everything in this repository was started on 5 Dec 2026, inside the hackathon window.
Ideas are credited in [docs/DESIGN.md](docs/DESIGN.md). No code is copied from another project.

## License

MIT. See [LICENSE](LICENSE).
