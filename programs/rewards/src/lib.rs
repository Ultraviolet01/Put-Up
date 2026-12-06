//! Put Up funder rewards: the people who fund a market's pm-AMM pool earn a USDC fee on every bet in that market.
//!
//! - A bet in the Put Up app adds `pay_fee`: the bettor pays `funder_bps` of the stake into the market's reward vault
//!   and `platform_bps` into Put Up's treasury, in USDC, in the same transaction as the bet.
//! - Fees are shared by pool share at the moment of each bet, with a running "fee per share" total (the standard
//!   reward-pool method), so a funder's earnings show the moment a bet lands and can be claimed at any time.
//! - Pool shares are read from the funder's own pm-AMM LpPosition account, never from what the caller says.
//!   `sync` records them with a fingerprint of the position (shares, amount deposited, pm-AMM's checkpoints); anyone may call
//!   it for anyone. Earnings since the last sync are credited only if the position is exactly as it was then. Any change made
//!   without a sync (a deposit, a withdrawal, closing and re-opening the position) earns nothing for that gap, so a funder
//!   cannot keep earning on money taken out of the pool. The app syncs in the same transaction as every deposit and withdrawal.
//! - The program can never pay out more than the fees paid into a market's vault.
//! - Fees not credited that way are not lost: they are shared out again with the next bet's fee.
//! - The admin can only move the treasury's platform fees. The admin cannot touch reward vaults.
//! - Admin handover: the admin proposes a new admin; the new admin accepts after a short public wait of 60 seconds (so it is seen
//!   coming, and the new key proves it can sign). The admin can cancel a pending handover.
use anchor_lang::prelude::*;
use anchor_lang::solana_program::instruction::{AccountMeta, Instruction};
use anchor_lang::solana_program::program::{invoke, invoke_signed};

declare_id!("6tQ7RNUtTnWMttPkNtH5BwibQETXvSPnZ4Ci3pq6Rrmq");

pub const PM_AMM: Pubkey = pubkey!("GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y");
const TOKEN_PROGRAM: Pubkey = pubkey!("TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA");
const MARKET_DISC: [u8; 8] = [219, 190, 213, 55, 0, 227, 198, 154];
const LP_DISC: [u8; 8] = [105, 241, 37, 200, 224, 2, 252, 90];
/// pm-AMM LP shares are very large numbers (about 1e20 per USDC); they are counted in units of 2^32 here so the
/// fee-per-share math keeps cents-level precision and stays far from u128 overflow.
const SHARE_SHIFT: u32 = 32;
const SCALE: u128 = 1_000_000_000_000_000_000; // 1e18
/// Largest stake one `pay_fee` accepts: 1,000,000 USDC (6 decimals).
const MAX_STAKE: u64 = 1_000_000_000_000;
/// Wait between proposing and accepting a new admin.
pub const HANDOVER_SECS: i64 = 60;
/// Seeds of the per-market pool and per-funder accounts ("v2": the position fingerprint was added on 5 Dec 2026).
pub const POOL_SEED: &[u8] = b"pool2"; pub const FUNDER_SEED: &[u8] = b"funder2";

#[program]
pub mod putup_rewards {
    use super::*;

    pub fn initialize(ctx: Context<Initialize>, funder_bps: u16, platform_bps: u16) -> Result<()> {
        require!(funder_bps <= 500 && platform_bps <= 200 && funder_bps > 0, RewardsError::BadSettings);
        let c = &mut ctx.accounts.config;
        c.admin = ctx.accounts.admin.key(); c.mint = ctx.accounts.mint.key(); c.funder_bps = funder_bps; c.platform_bps = platform_bps; c.bump = ctx.bumps.config;
        Ok(())
    }

    /// Pay the funder fee and the platform fee for a bet of `stake` (USDC, 6 decimals). Signed by the bettor.
    /// If nobody has a recorded share of this market's pool yet, the funder fee goes to the treasury too.
    pub fn pay_fee(ctx: Context<PayFee>, stake: u64) -> Result<()> {
        require!(stake > 0 && stake <= MAX_STAKE, RewardsError::BadAmount);
        let c = &ctx.accounts.config;
        check_market(&ctx.accounts.market, &c.mint)?;
        let pool_key = ctx.accounts.pool.key();
        check_token(&ctx.accounts.vault, &c.mint, &pool_key)?;
        check_token(&ctx.accounts.treasury, &c.mint, &ctx.accounts.config.key())?;
        let p = &mut ctx.accounts.pool;
        if p.market == Pubkey::default() { p.market = ctx.accounts.market.key(); p.bump = ctx.bumps.pool; }
        let funder = (stake as u128 * c.funder_bps as u128 / 10_000) as u64;
        let platform = (stake as u128 * c.platform_bps as u128 / 10_000) as u64;
        let (to_vault, to_treasury) = if p.total == 0 { (0, funder + platform) } else { (funder, platform) };
        if to_vault > 0 {
            // Fees forfeited by funders who withdrew (see `settle`) are shared out again with this bet's fee.
            let share = to_vault as u128 + p.unassigned as u128; p.unassigned = 0;
            p.acc = p.acc.checked_add(share.checked_mul(SCALE).ok_or(RewardsError::Overflow)? / p.total).ok_or(RewardsError::Overflow)?;
            p.fees = p.fees.checked_add(to_vault).ok_or(RewardsError::Overflow)?;
            transfer(&ctx.accounts.bettor_token, &ctx.accounts.vault, &ctx.accounts.bettor.to_account_info(), &ctx.accounts.token_program, to_vault, None)?;
        }
        if to_treasury > 0 { transfer(&ctx.accounts.bettor_token, &ctx.accounts.treasury, &ctx.accounts.bettor.to_account_info(), &ctx.accounts.token_program, to_treasury, None)?; }
        emit!(FeePaid { market: p.market, stake, to_funders: to_vault, to_treasury });
        Ok(())
    }

    /// Record `owner`'s current pool share in this market, crediting what they earned since their last sync. Anyone may call it.
    pub fn sync(ctx: Context<Sync>, owner: Pubkey) -> Result<()> {
        let (cur, snap) = lp_shares(&ctx.accounts.lp_position, &ctx.accounts.market.key(), &owner)?;
        let (fb, pb) = (ctx.bumps.funder, ctx.bumps.pool);
        settle(&mut ctx.accounts.pool, &mut ctx.accounts.funder, ctx.accounts.market.key(), owner, cur, snap, fb, pb)
    }

    /// Sync, then send everything this funder has earned in this market to a USDC account they own (nothing, if nothing is owed).
    pub fn claim(ctx: Context<Claim>) -> Result<()> {
        let owner = ctx.accounts.owner.key(); let mk = ctx.accounts.market.key();
        let (cur, snap) = lp_shares(&ctx.accounts.lp_position, &mk, &owner)?;
        let (fb, pb) = (ctx.bumps.funder, ctx.bumps.pool);
        settle(&mut ctx.accounts.pool, &mut ctx.accounts.funder, mk, owner, cur, snap, fb, pb)?;
        let c = &ctx.accounts.config;
        check_token(&ctx.accounts.vault, &c.mint, &ctx.accounts.pool.key())?;
        check_token(&ctx.accounts.owner_token, &c.mint, &owner)?;
        let f = &mut ctx.accounts.funder; let amount = f.owed;
        if amount == 0 { return Ok(()); } // still synced above: a claim with nothing owed records the position and pays nothing
        f.owed = 0; f.claimed = f.claimed.checked_add(amount).ok_or(RewardsError::Overflow)?;
        ctx.accounts.pool.paid = ctx.accounts.pool.paid.checked_add(amount).ok_or(RewardsError::Overflow)?;
        let bump = ctx.accounts.pool.bump;
        transfer(&ctx.accounts.vault, &ctx.accounts.owner_token, &ctx.accounts.pool.to_account_info(), &ctx.accounts.token_program, amount, Some(&[POOL_SEED, mk.as_ref(), &[bump]]))?;
        emit!(Claimed { market: mk, owner, amount });
        Ok(())
    }

    /// Admin only: propose a new admin. It can accept after HANDOVER_SECS.
    pub fn propose_admin(ctx: Context<ProposeAdmin>, new_admin: Pubkey) -> Result<()> {
        require_keys_neq!(new_admin, Pubkey::default(), RewardsError::BadSettings);
        let h = &mut ctx.accounts.handover; h.pending = new_admin; h.at = Clock::get()?.unix_timestamp; h.bump = ctx.bumps.handover;
        emit!(AdminProposed { new_admin, effective_at: h.at + HANDOVER_SECS });
        Ok(())
    }
    /// Admin only: cancel a pending handover.
    pub fn cancel_admin(ctx: Context<CancelAdmin>) -> Result<()> { let h = &mut ctx.accounts.handover; h.pending = Pubkey::default(); h.at = 0; Ok(()) }
    /// The proposed admin takes over, once the wait has passed.
    pub fn accept_admin(ctx: Context<AcceptAdmin>) -> Result<()> {
        let h = &mut ctx.accounts.handover;
        require_keys_eq!(h.pending, ctx.accounts.new_admin.key(), RewardsError::NotPending);
        require!(Clock::get()?.unix_timestamp >= h.at + HANDOVER_SECS, RewardsError::Timelocked);
        let old = ctx.accounts.config.admin; ctx.accounts.config.admin = h.pending; h.pending = Pubkey::default(); h.at = 0;
        emit!(AdminChanged { old, new: ctx.accounts.config.admin });
        Ok(())
    }

    /// Admin only: move platform fees out of the treasury.
    pub fn withdraw_treasury(ctx: Context<WithdrawTreasury>, amount: u64) -> Result<()> {
        let c = &ctx.accounts.config;
        check_token(&ctx.accounts.treasury, &c.mint, &c.key())?;
        check_token_mint(&ctx.accounts.destination, &c.mint)?;
        transfer(&ctx.accounts.treasury, &ctx.accounts.destination, &c.to_account_info(), &ctx.accounts.token_program, amount, Some(&[b"config", &[c.bump]]))
    }
}

/// Credit earnings since the last sync, on the recorded shares, only if the position is unchanged since then; then record it again.
fn settle(p: &mut Account<Pool>, f: &mut Account<Funder>, market: Pubkey, owner: Pubkey, cur: u128, snap: [u8; 64], fbump: u8, pbump: u8) -> Result<()> {
    if p.market == Pubkey::default() { p.market = market; p.bump = pbump; }
    if f.owner == Pubkey::default() { f.owner = owner; f.market = market; f.bump = fbump; f.last_acc = p.acc; }
    let eff = if f.snap == snap { f.shares.min(cur) } else { 0 }; let d = p.acc - f.last_acc;
    let earned = eff.checked_mul(d).ok_or(RewardsError::Overflow)? / SCALE;
    // Shares recorded but no longer held earned fees nobody can claim: keep them for the next bet's funders.
    let forfeit = (f.shares - eff).checked_mul(d).ok_or(RewardsError::Overflow)? / SCALE;
    p.unassigned = p.unassigned.checked_add(u64::try_from(forfeit).map_err(|_| RewardsError::Overflow)?).ok_or(RewardsError::Overflow)?;
    f.owed = f.owed.checked_add(u64::try_from(earned).map_err(|_| RewardsError::Overflow)?).ok_or(RewardsError::Overflow)?;
    f.last_acc = p.acc;
    p.total = p.total.checked_sub(f.shares).ok_or(RewardsError::Overflow)?.checked_add(cur).ok_or(RewardsError::Overflow)?;
    f.shares = cur; f.snap = snap;
    Ok(())
}

/// The owner's pm-AMM pool shares in `market`, in units of 2^32, read from their LpPosition PDA, and a fingerprint of the
/// position: its shares, amount deposited and YES/NO checkpoints, as stored (bytes 72..136). A missing account is (0, zeros).
fn lp_shares(ai: &AccountInfo, market: &Pubkey, owner: &Pubkey) -> Result<(u128, [u8; 64])> {
    let (want, _) = Pubkey::find_program_address(&[b"lp", market.as_ref(), owner.as_ref()], &PM_AMM);
    require_keys_eq!(ai.key(), want, RewardsError::WrongLpPosition);
    if ai.data_is_empty() { return Ok((0, [0u8; 64])); }
    require_keys_eq!(*ai.owner, PM_AMM, RewardsError::WrongLpPosition);
    let d = ai.try_borrow_data()?;
    require!(d.len() >= 136 && d[..8] == LP_DISC && d[8..40] == owner.to_bytes() && d[40..72] == market.to_bytes(), RewardsError::WrongLpPosition);
    Ok((u128::from_le_bytes(d[72..88].try_into().unwrap()) >> SHARE_SHIFT, d[72..136].try_into().unwrap()))
}

fn check_market(ai: &AccountInfo, mint: &Pubkey) -> Result<()> {
    require_keys_eq!(*ai.owner, PM_AMM, RewardsError::NotAMarket);
    let d = ai.try_borrow_data()?;
    require!(d.len() >= 80 && d[..8] == MARKET_DISC && d[48..80] == mint.to_bytes(), RewardsError::NotAMarket);
    Ok(())
}
fn check_token_mint(ai: &AccountInfo, mint: &Pubkey) -> Result<()> {
    require_keys_eq!(*ai.owner, TOKEN_PROGRAM, RewardsError::WrongTokenAccount);
    let d = ai.try_borrow_data()?;
    require!(d.len() == 165 && d[0..32] == mint.to_bytes(), RewardsError::WrongTokenAccount);
    Ok(())
}
fn check_token(ai: &AccountInfo, mint: &Pubkey, owner: &Pubkey) -> Result<()> {
    check_token_mint(ai, mint)?;
    require!(ai.try_borrow_data()?[32..64] == owner.to_bytes(), RewardsError::WrongTokenAccount);
    Ok(())
}
fn transfer<'a>(from: &AccountInfo<'a>, to: &AccountInfo<'a>, auth: &AccountInfo<'a>, tp: &AccountInfo<'a>, amount: u64, seeds: Option<&[&[u8]]>) -> Result<()> {
    let mut data = vec![3u8]; data.extend_from_slice(&amount.to_le_bytes());
    let ix = Instruction { program_id: TOKEN_PROGRAM, accounts: vec![AccountMeta::new(from.key(), false), AccountMeta::new(to.key(), false), AccountMeta::new_readonly(auth.key(), true)], data };
    let infos = [from.clone(), to.clone(), auth.clone(), tp.clone()];
    match seeds { Some(s) => invoke_signed(&ix, &infos, &[s])?, None => invoke(&ix, &infos)? }
    Ok(())
}

#[account] #[derive(InitSpace)]
pub struct Config { pub admin: Pubkey, pub mint: Pubkey, pub funder_bps: u16, pub platform_bps: u16, pub bump: u8 }
/// One per market. `acc` = USDC fee per unit of pool share, ever, times 1e18. `total` = recorded shares of all funders.
/// `unassigned` = fees forfeited by shares that were withdrawn; added to the next bet's funder fee.
#[account] #[derive(InitSpace)]
pub struct Pool { pub market: Pubkey, pub acc: u128, pub total: u128, pub fees: u64, pub paid: u64, pub unassigned: u64, pub bump: u8 }
/// One per funder per market. `owed` = earned and not yet claimed (USDC, 6 decimals). `snap` = position fingerprint at the last sync.
#[account] #[derive(InitSpace)]
pub struct Funder { pub owner: Pubkey, pub market: Pubkey, pub shares: u128, pub last_acc: u128, pub owed: u64, pub claimed: u64, pub snap: [u8; 64], pub bump: u8 }

#[derive(Accounts)]
pub struct Initialize<'info> {
    #[account(mut)] pub admin: Signer<'info>,
    #[account(init, payer = admin, space = 8 + Config::INIT_SPACE, seeds = [b"config"], bump)] pub config: Account<'info, Config>,
    /// CHECK: the USDC mint every fee is paid in
    pub mint: UncheckedAccount<'info>,
    pub system_program: Program<'info, System>,
}
#[derive(Accounts)]
pub struct PayFee<'info> {
    #[account(mut)] pub bettor: Signer<'info>,
    #[account(seeds = [b"config"], bump = config.bump)] pub config: Account<'info, Config>,
    /// CHECK: checked in the handler: a pm-AMM market in the configured USDC
    pub market: UncheckedAccount<'info>,
    #[account(init_if_needed, payer = bettor, space = 8 + Pool::INIT_SPACE, seeds = [POOL_SEED, market.key().as_ref()], bump)] pub pool: Account<'info, Pool>,
    /// CHECK: the bettor's USDC account (the token program checks the bettor owns it)
    #[account(mut)] pub bettor_token: UncheckedAccount<'info>,
    /// CHECK: checked in the handler: USDC account owned by the pool PDA
    #[account(mut)] pub vault: UncheckedAccount<'info>,
    /// CHECK: checked in the handler: USDC account owned by the config PDA
    #[account(mut)] pub treasury: UncheckedAccount<'info>,
    /// CHECK: the SPL token program
    #[account(address = TOKEN_PROGRAM)] pub token_program: UncheckedAccount<'info>,
    pub system_program: Program<'info, System>,
}
#[derive(Accounts)]
#[instruction(owner: Pubkey)]
pub struct Sync<'info> {
    #[account(mut)] pub payer: Signer<'info>,
    /// CHECK: any pm-AMM market; a pool with no fees is harmless
    #[account(owner = PM_AMM)] pub market: UncheckedAccount<'info>,
    #[account(init_if_needed, payer = payer, space = 8 + Pool::INIT_SPACE, seeds = [POOL_SEED, market.key().as_ref()], bump)] pub pool: Account<'info, Pool>,
    #[account(init_if_needed, payer = payer, space = 8 + Funder::INIT_SPACE, seeds = [FUNDER_SEED, market.key().as_ref(), owner.as_ref()], bump)] pub funder: Account<'info, Funder>,
    /// CHECK: checked in the handler: the owner's pm-AMM LpPosition PDA for this market (may not exist)
    pub lp_position: UncheckedAccount<'info>,
    pub system_program: Program<'info, System>,
}
#[derive(Accounts)]
pub struct Claim<'info> {
    #[account(mut)] pub owner: Signer<'info>,
    #[account(seeds = [b"config"], bump = config.bump)] pub config: Account<'info, Config>,
    /// CHECK: any pm-AMM market
    #[account(owner = PM_AMM)] pub market: UncheckedAccount<'info>,
    #[account(init_if_needed, payer = owner, space = 8 + Pool::INIT_SPACE, seeds = [POOL_SEED, market.key().as_ref()], bump)] pub pool: Account<'info, Pool>,
    #[account(init_if_needed, payer = owner, space = 8 + Funder::INIT_SPACE, seeds = [FUNDER_SEED, market.key().as_ref(), owner.key().as_ref()], bump)] pub funder: Account<'info, Funder>,
    /// CHECK: checked in the handler
    pub lp_position: UncheckedAccount<'info>,
    /// CHECK: checked in the handler: USDC account owned by the pool PDA
    #[account(mut)] pub vault: UncheckedAccount<'info>,
    /// CHECK: checked in the handler: a USDC account owned by the signer
    #[account(mut)] pub owner_token: UncheckedAccount<'info>,
    /// CHECK: the SPL token program
    #[account(address = TOKEN_PROGRAM)] pub token_program: UncheckedAccount<'info>,
    pub system_program: Program<'info, System>,
}
/// A pending admin handover (its own account, so Config keeps its layout).
#[account] #[derive(InitSpace)]
pub struct Handover { pub pending: Pubkey, pub at: i64, pub bump: u8 }

#[derive(Accounts)]
pub struct ProposeAdmin<'info> {
    #[account(mut)] pub admin: Signer<'info>,
    #[account(seeds = [b"config"], bump = config.bump, has_one = admin)] pub config: Account<'info, Config>,
    #[account(init_if_needed, payer = admin, space = 8 + Handover::INIT_SPACE, seeds = [b"handover"], bump)] pub handover: Account<'info, Handover>,
    pub system_program: Program<'info, System>,
}
#[derive(Accounts)]
pub struct CancelAdmin<'info> {
    pub admin: Signer<'info>,
    #[account(seeds = [b"config"], bump = config.bump, has_one = admin)] pub config: Account<'info, Config>,
    #[account(mut, seeds = [b"handover"], bump = handover.bump)] pub handover: Account<'info, Handover>,
}
#[derive(Accounts)]
pub struct AcceptAdmin<'info> {
    pub new_admin: Signer<'info>,
    #[account(mut, seeds = [b"config"], bump = config.bump)] pub config: Account<'info, Config>,
    #[account(mut, seeds = [b"handover"], bump = handover.bump)] pub handover: Account<'info, Handover>,
}
#[derive(Accounts)]
pub struct WithdrawTreasury<'info> {
    pub admin: Signer<'info>,
    #[account(seeds = [b"config"], bump = config.bump, has_one = admin)] pub config: Account<'info, Config>,
    /// CHECK: checked in the handler
    #[account(mut)] pub treasury: UncheckedAccount<'info>,
    /// CHECK: checked in the handler: any USDC account
    #[account(mut)] pub destination: UncheckedAccount<'info>,
    /// CHECK: the SPL token program
    #[account(address = TOKEN_PROGRAM)] pub token_program: UncheckedAccount<'info>,
}

#[event] pub struct FeePaid { pub market: Pubkey, pub stake: u64, pub to_funders: u64, pub to_treasury: u64 }
#[event] pub struct AdminProposed { pub new_admin: Pubkey, pub effective_at: i64 }
#[event] pub struct AdminChanged { pub old: Pubkey, pub new: Pubkey }
#[event] pub struct Claimed { pub market: Pubkey, pub owner: Pubkey, pub amount: u64 }

#[error_code]
pub enum RewardsError {
    #[msg("Fees must be at most 5% to funders and 2% to Put Up")] BadSettings,
    #[msg("Stake must be between 1 unit and 1,000,000 USDC")] BadAmount,
    #[msg("Not a pm-AMM market in the configured USDC")] NotAMarket,
    #[msg("That is not this owner's pm-AMM pool position for this market")] WrongLpPosition,
    #[msg("Wrong token account")] WrongTokenAccount,
    #[msg("Nothing to claim yet")] NothingToClaim,
    #[msg("Number too large")] Overflow,
    #[msg("That key is not the proposed admin")] NotPending,
    #[msg("The handover wait (60 seconds) has not passed")] Timelocked,
}
