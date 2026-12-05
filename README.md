# Put Up

Bet on a claim you just read. Paste a link or a tweet, put money on whether it's true, and
the market settles when the claim does. Built for the Solana Perps and Prediction Markets
hackathon (submissions close 8 Dec 2026).

**Status: scaffold.** Only the pricing math is built and tested. Everything else is planned
in [docs/DESIGN.md](docs/DESIGN.md). Nothing is deployed yet.

## Try it

Requires Rust (stable).

1. Run the pricing tests:
   ```bash
   cargo test
   ```
   See: 8 tests pass, including a 20,000-trade random run that checks the pool's
   `yes * no` value never falls.

2. Run the linter:
   ```bash
   cargo clippy --all-targets
   ```
   See: no warnings.

## What is here

| Path | What | State |
|---|---|---|
| `crates/fpmm` | Integer-only binary market maker (buy, sell, price) | Built, tested |
| `programs/putup` | Solana program: markets, bets, challenges, settlement | Not started |
| `services/resolver` | Fetches the source for a claim and collects signed judge verdicts | Not started |
| `app` | Web app and shareable bet links | Not started |
| `docs/DESIGN.md` | Flow, accounts, trust model, build plan | Written |

## Built during the hackathon

Everything in this repository was started on 5 Dec 2026, inside the hackathon window.
Ideas are credited in [docs/DESIGN.md](docs/DESIGN.md). No code is copied from another project.

## License

MIT. See [LICENSE](LICENSE).
