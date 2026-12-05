# UX

Status: designed and audited. A clickable prototype with mock data is in `app/index.html`.
It talks to no backend yet.

## Who it is for

Someone who just read a claim online and thinks it's wrong (or right), and wants to back
that with a small amount of money. They have a wallet app but have never used a prediction
market. They are on a phone when they first see the claim and often on a laptop when they
come back to check a ruling, so both are designed, not one adapted from the other.

## One rule

Pasting a link to placing a bet takes three screens and no forms beyond one amount.

## The object: a slip

Every market is shown as a bet slip: the claim in a serif face, the settle-by date, two
prices, and your stake. Numbers are monospace. One accent colour per side. No gradients,
no mascots, no emoji.

## Screens

| # | Screen | Job | Primary action |
|---|---|---|---|
| 1 | Home | Paste a link or a claim. Below it, claims people are betting on now. | Paste, then Continue |
| 2 | Draft | Show the one checkable sentence pulled from the link. User can edit it and the settle-by date. Shows the route: "Already trading on Kalshi" or "New market". | Open it |
| 3 | Market | The slip. Price of YES and NO, stake box, what you win if right. | Put up |
| 4 | Resolving | Trading is frozen. Shows the challenge, the source hash, each judge's verdict and signature, and how many of the needed verdicts are in. | none (read only) |
| 5 | Settled | Result, who was right, your payout. | Redeem |

## Flow

```
Home -> Draft -> Market -> (settle-by date passes) -> Resolving -> Settled -> Redeem
              \-> existing Kalshi / Polymarket market (link out, no new pool)
```

## Wallet

- No wall before browsing. Connect only when pressing Put up.
- Demo mode: a "Try with a test wallet" button funds a throwaway devnet wallet so a judge
  can bet in one tap. A banner says "Devnet. Test money." on every screen while on devnet.

## Rules for the bet slip

- Show the payout before the user commits: "Put up $5 on YES, win $8.06 if true."
- Show the price the user will actually get, not just the quoted price.
- If the price moves more than 2% between quote and sign, ask again. Do not fail silently.
- Fees are one line, in dollars, not a percentage buried in a tooltip.

## Copy rules

- Plain words. "Put up $5" not "Take a position".
- A claim is "true" or "false", never "resolves YES".
- Say what is unknown: "2 of 3 judges have answered."

## Edge cases to design for

| Case | What the user sees |
|---|---|
| Link has no checkable claim (opinion) | "This reads as an opinion. Try a claim with a date or a number." Edit box stays open. |
| Same claim already has a market | Go straight to that market. No duplicate. |
| Link cannot be fetched | Paste the text instead. |
| Market is frozen | Bet box replaced with the Resolving panel. Existing positions stay visible. |
| Judges disagree | Show each verdict. Say "No ruling yet. A challenge costs more to reopen." |
| Settle-by passed, nobody challenged | Anyone can open a challenge. A button says so. |
| Wallet on wrong network | One banner, one button to switch. |

## Accessibility

Contrast at least 4.5:1. YES and NO are never told apart by colour alone: each has a word
and a shape. Tap targets at least 44px. Works at 320px wide.

## Audit (5 Dec 2026)

Checked in a 390px and a 320px browser with scripted tests. Fixed in the prototype:

| Problem found | Fix |
|---|---|
| Typing an amount and tapping "Put up" lost the first tap, because the page re-rendered on blur | The page renders once. Only the numbers update, live, while typing. |
| Keyboard focus dropped to the page after pressing a stake or side button | Same fix. Focus stays on the control. |
| Logo 23px, back link 15px, quick-amount buttons 40px tall, date field 21px | All at least 44px |
| Market screens had no heading, and the page title never changed | The claim is the `h1`. The title follows the screen. |
| The bar said YES/NO while the buttons said TRUE/FALSE | TRUE/FALSE everywhere |
| Fee was shown but not taken out of the payout | Payout is computed after the fee, and profit is shown |
| Frozen screen promised "your position" but did not show it | Position block added |
| Claim check ran only on load | Runs as you type. "Open it" stays disabled until the claim can be settled. |
| Chip borders 1.3:1 against the page | 3.1:1 |
| 12px text | 13px minimum |

Measured and passing: all text at least 4.9:1, no horizontal scroll at 320px, one `h1` per screen.

## Full screen inventory

Every screen below is in the prototype (`app/index.html`). Controls in the "Prototype controls"
panel at the bottom of the page trigger the states that depend on something going wrong.

| Screen | Route | States covered |
|---|---|---|
| Home | `#home` | loaded, loading, empty, failed to load |
| Check the claim | `#check` | good claim, opinion or too short, link cannot be opened, page has no claim, claim already has a market, matching Kalshi market (no new pool) |
| Market (open) | `#market-1` | quote, balance too low, wrong network, no wallet |
| Betting closed | `#market-4` | nobody has asked for a ruling yet |
| Ask for a ruling | `#challenge-4` | form checks, bond, wrong network, no wallet |
| Frozen, judges answering | `#market-2` | your position, judge rows |
| Judge detail | `#judge-2-0` | signed message, signature, how to check it |
| No ruling yet | `#market-5` | judges split or same provider, ask again with a bigger bond |
| Settled | `#market-3`, `#market-6` | settled from Kalshi, settled by judges, won, lost, redeemed |
| My bets | `#bets` | no wallet, no bets, ready to redeem, waiting, open, finished |
| Share | `#share-1` | card preview, copy link, copy as text, copy blocked |
| How it works | `#how` | steps, who decides, what can go wrong, money |
| Not found | any bad route | |
| Wallet sheet | dialog | connect, connecting, connected, disconnect |
| Transaction sheet | dialog | price moved, sign in wallet, sending, done, rejected, failed |

## Layout and theme

Three layouts, one markup. Breakpoints are 760px and 1024px.

| Width | Layout |
|---|---|
| Under 760px (phone) | One column. Logo and wallet on the first row, nav on the second. |
| 760px and up (small laptop, side pane) | Nav sits inline in the header with the current page underlined. Every screen except Not found and "Already open" is two columns: the claim on the left, the thing to do (bet slip, judge list, form) on the right. Bet slip and claim form stay in view while scrolling. Home gets a hero beside a "How a bet works" panel. |
| 1024px and up (desktop) | Market lists on Home and My bets become tables (Claim, Price, Status, Settles; Claim, Status, Your bet, Pays, action). The market page adds a 30-day price chart and an "About this market" table. How it works gets a contents list on the left. |

- The chart uses sample data in the prototype and says so on the page.
- Hover and press states exist for buttons, rows, cards, nav and the side pickers.
- Light and dark follow the system setting. In dark mode every text pair is at least 5.8:1 and
  borders at least 3.1:1.

## Audit of the full set (5 Dec 2026)

Scripted checks at 320, 390, 760, 1024 and 1440px, in light and dark: every route has one `h1`,
nothing scrolls sideways, every tap target is at least 44px. 39 scripted flow checks pass,
covering connect, bet, price moved, rejected, failed, wrong network, low balance, redeem,
challenge, re-challenge, share, each pasted-link case and each list state.

## Desktop audit (5 Dec 2026)

The first full set was checked for structure, tap targets and contrast, and at desktop width only
for Home and Market. Looking at every screen at 1440px showed the rest were phone columns in an
empty window.

| Problem found | Fix |
|---|---|
| 16 of 18 routes were a 560px column centred in a wide window | Every route except two has a two-column layout from 760px |
| Two-column layout started at 900px, so a 760px side pane got the phone layout | Starts at 760px |
| Header kept the phone arrangement: nav under the logo, badge far right | Nav inline in the header, current page underlined and marked `aria-current` |
| Home list was cards stacked two across, with nothing to scan | Table at 1024px: claim, price bar, status, date |
| My bets was a list of cards | Summary figures, then a table per group with Redeem in its own column |
| Market page was a bar and a bet box | Adds a price chart and an About table |
| How it works was a long column with no way to jump | Contents list on the left, sections focus when chosen |
| No hover or press feedback anywhere | Added for buttons, rows, cards, nav, pickers |
| Table values broke mid-word at 760px | Wrap at word boundaries; labels do not wrap |

Checked by script at 760, 800, 1024 and 1440px: two columns on ten routes, table layouts at
1024px and up, nav inline with the current page marked, contents list scrolls and moves focus,
no sideways scroll, no table cell overflow, and a hover state on market rows.

## Live mode (devnet)

With `app/live.bundle.js` present the same screens run on Solana devnet.

| Screen | Live behaviour |
|---|---|
| Home, Market | Markets listed in `services/chain/claims.json`, read from the pm-AMM program in one RPC call. Price and payout come from an exact quote (checked against a real swap: within 0.0002%). |
| Wallet | Phantom, Solflare or a throwaway test wallet. Shows test USDC and SOL, "Get test USDC", copy address. Warns when the wallet has no SOL for fees. |
| Bet | Real transaction, 1% slippage limit, explorer link on the Done sheet. A price move fails with a plain message. |
| My bets | Winning tokens held on chain. The stake is the amount recorded in this browser when the bet was placed, else "unknown". |
| Settled, Redeem | Result read from the market account. Redeem sends `claim_winnings`. |
| Not live yet | Opening a market from a pasted link, asking for a ruling, the price chart. These say so on the page. |

Market ids in live mode are the order of `claims.json`: `#market-1` to `#market-4`.

## Still not designed

- Real wallet adapters (this is a mock sheet)
- Notifications when a ruling arrives
- A page for creating a market on someone else's behalf, and for moderation or reporting a claim
- Language and number formats other than US English and dollars
- A screen-reader pass with a real screen reader (structure is checked by script only)
