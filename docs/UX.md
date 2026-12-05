# UX

Status: designed and audited. A clickable prototype with mock data is in `app/index.html`.
It talks to no backend yet.

## Who it is for

Someone who just read a claim online and thinks it's wrong (or right), and wants to back
that with a small amount of money. Phone first. They have a wallet app but have never
used a prediction market.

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

## Not designed yet

These are in the rules above but not in the prototype. Each needs a screen before launch.

- Wallet connected state, and the header button for it
- Transaction pending, confirmed and failed
- Price moved more than 2% between quote and signing
- Empty home list, loading, and "link could not be fetched"
- The challenge form, and the "open a challenge" button after the settle date
- Disputed outcome ("no ruling yet")
- Dark mode
