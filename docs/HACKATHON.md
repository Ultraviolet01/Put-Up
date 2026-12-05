# Hackathon rules and links

Source: https://hackathons.solana.com/hackathons/perps-and-prediction-markets
Read on 5 Dec 2026. Re-read before submitting; the page can change.

## Deadlines

- Submissions close **Tue 8 Dec 2026, 4:00pm ET**.
- Judging runs through 15 Dec. Winners are announced on the hackathon page.
- Edits are allowed until submissions close.

## Prizes

- Main track, $50,000, awarded by the Solana Foundation across every submission:
  1st $9,900, 2nd $9,000, 3rd $8,500, 4th $8,000, 5th $7,500, 6th $7,100.
- Bounty, $1,000: best use of the pm-AMM by PREDICT (details below).
- Free infrastructure, not prizes: OrbitFlare and Helius developer plans (details below).

## Rules (as written on the page)

- Individuals and teams. One submission per team.
- New projects and new features on existing projects are welcome, as long as the work you
  submit was built during the hackathon.
- Open-source components are fine if you say so.
- If building on an existing project, say in the description what you added during the hackathon.
- Include at least one link: GitHub, live demo, or video.
- Invite teammates from the submit form.

## How the main track is judged

One question: could this be a real product that people will actually use? Judges look for a
real user and problem, a working end-to-end demo, a reason it belongs on Solana, and quality
of execution. Judging partners: World, Phoenix, Solflare.

## Not stated on the public page

Demo video length or whether one is required, repo visibility, whether a deployed program
address is required, KYC, payout method, region restrictions. The submit form is behind a
sign-in, so its fields are unknown. Check them once signed in, before 8 Dec.

## Bounty: best use of the pm-AMM ($1,000)

- The pm-AMM must be a core part of the product, not a side feature or a mock.
- Working code with a public repo and a short demo.
- Judged in this order of weight: traction (users, trades, volume and fees on the pm-AMM),
  why the pm-AMM, narrative, depth of integration, product today, standalone potential.
- The prize is a $1,000 investment in the winning project, not a grant, plus help raising up
  to $25,000 on Backable. If no entry meets the bar, no winner is picked.
- Conflict to resolve: the bounty page weighs real on-chain results, while the builder kit
  says a deployed devnet app is enough and judging is "at the jury's discretion". Ask in the
  Telegram thread before building for this bounty.

### What the pm-AMM already provides

- An Anchor program, program ID `GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y`, same ID on
  devnet and mainnet. MIT licensed. 2% swap fee on the USDC leg.
- A TypeScript SDK, `@pm-amm/sdk`.
- Devnet mock USDC mint `3WQ8hCqTNwjrh8WzE2XyoZoUrd1miPcwWfMkmFPUMEWZ` and a faucet.
- Stated limits: centralized resolution, a single upgrade key, no third-party audit.
- Warning from its kit: the same program ID runs on mainnet with real USDC. On devnet always
  use the devnet mock USDC mint and a devnet RPC.

## Links

| What | Link |
|---|---|
| Hackathon page | https://hackathons.solana.com/hackathons/perps-and-prediction-markets |
| Submit (needs sign-in) | https://hackathons.solana.com/hackathons/perps-and-prediction-markets/submit |
| Launch video | https://x.com/solana/status/2127781103926952198 |
| pm-AMM docs | https://predict-pm-amm.dev/ |
| pm-AMM builder kit | https://predict-pm-amm.dev/hackathon.md |
| pm-AMM llms.txt | https://predict-pm-amm.dev/llms.txt |
| pm-AMM repo | https://github.com/sparkfun-labs/pm-amm |
| pm-AMM SDK quickstart | https://github.com/sparkfun-labs/pm-amm/blob/main/packages/sdk/README.md |
| pm-AMM API reference | https://github.com/sparkfun-labs/pm-amm/blob/main/doc/api-reference.md |
| pm-AMM reference app (devnet) | https://pm-amm-devnet.vercel.app |
| pm-AMM paper | https://www.paradigm.xyz/writing/pm-amm |
| Bounty questions (Telegram) | https://t.me/sparkdotfun/4496 |
| Solana Playground | https://playground.solana.com/ |
| OrbitFlare | https://orbitflare.com/ |
| Helius sign-up | https://dashboard.helius.dev/signup |

## Free infrastructure

- **OrbitFlare:** Developer plan free for one week. Sign up at orbitflare.com, then open a
  ticket in their Discord (https://discord.gg/orbitflare) with your account email and the
  hackathon name. The public pricing page shows a free tier of 10 requests/s and 1
  transaction/s, so ask for the upgrade if you need more.
- **Helius:** Developer plan free for one month. Sign up, then message @bradyowen on Telegram
  with the sign-up email.
- Both ask you to mention them in the submission if they helped.

## Submission checklist

- [ ] Public GitHub repo, with open-source parts named (pm-AMM, SDKs, Playground templates)
- [ ] Description says what was built during the hackathon
- [ ] Working demo link anyone can open (devnet is fine for the main track)
- [ ] Short demo video
- [ ] Program address and example transaction links
- [ ] Mention OrbitFlare / Helius if used
- [ ] Submit form checked while signed in for any fields not listed above
- [ ] Submitted before Tue 8 Dec, 4:00pm ET
