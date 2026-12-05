//! Put Up on Solana: a thin layer over the pm-AMM program.
//! Markets are created with a program-owned authority, so no person's key can resolve them.
//! A market resolves only from judge verdicts the chain itself checks: ed25519 signatures by
//! registered judges over "putup:v1|<claim>|<source hash>|<nonce>|<TRUE|FALSE>", from at least
//! two judges of two different vendors. Then a dispute window: anyone may post a bond, and a
//! disputed claim needs every registered judge to sign again on a fresh nonce.
//! Anyone can create a market: the claim text and its source are stored on chain with it.
//! The admin can only change the judge list, and only through a public timelock.
//! A dispute that the judges cannot re-rule times out: the first ruling stands.
//! There is no treasury and no withdraw.
use anchor_lang::prelude::*;
use anchor_lang::solana_program::instruction::{AccountMeta, Instruction};
use anchor_lang::solana_program::program::invoke_signed;
use solana_instructions_sysvar::load_instruction_at_checked;

pub mod rules;

declare_id!("BtmSVbce4oPi1NyXF8jbksDVmM6bNzDGpAgoTtRXyYsh");

pub const PM_AMM: Pubkey = pubkey!("GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y");
pub const MAX_JUDGES: usize = 6;
/// A disputed claim that every judge has not re-signed after this many dispute windows can be finalized with its first ruling.
pub const RERULE_WINDOWS: i64 = 12;
const MARKET_DISC: [u8; 8] = [219, 190, 213, 55, 0, 227, 198, 154];
const IX_INIT_MARKET: [u8; 8] = [35, 35, 189, 193, 155, 48, 170, 203];
const IX_RESOLVE: [u8; 8] = [155, 23, 80, 173, 46, 74, 23, 239];

#[program]
pub mod putup {
    use super::*;

    pub fn initialize(ctx: Context<Initialize>, judges: Vec<Judge>, timelock_secs: i64, dispute_secs: i64, bond_lamports: u64) -> Result<()> {
        check_judges(&judges)?;
        require!(timelock_secs >= 60 && dispute_secs >= 60 && bond_lamports > 0, PutUpError::BadSettings);
        let c = &mut ctx.accounts.config;
        c.admin = ctx.accounts.admin.key(); c.judges = judges; c.pending = vec![]; c.pending_at = 0;
        c.timelock_secs = timelock_secs; c.dispute_secs = dispute_secs; c.bond_lamports = bond_lamports;
        c.bump = ctx.bumps.config; c.authority_bump = ctx.bumps.authority;
        Ok(())
    }

    /// Start a judge-list change. It takes effect only after `timelock_secs`, so anyone can see it coming.
    pub fn propose_judges(ctx: Context<AdminOnly>, judges: Vec<Judge>) -> Result<()> {
        check_judges(&judges)?;
        let c = &mut ctx.accounts.config; c.pending = judges; c.pending_at = Clock::get()?.unix_timestamp;
        emit!(JudgesProposed { effective_at: c.pending_at + c.timelock_secs });
        Ok(())
    }

    /// Anyone can apply a pending judge list once its timelock has passed.
    pub fn apply_judges(ctx: Context<ApplyJudges>) -> Result<()> {
        let c = &mut ctx.accounts.config;
        require!(!c.pending.is_empty(), PutUpError::NothingPending);
        require!(Clock::get()?.unix_timestamp >= c.pending_at + c.timelock_secs, PutUpError::Timelocked);
        c.judges = std::mem::take(&mut c.pending); c.pending_at = 0;
        Ok(())
    }

    /// Anyone can create a pm-AMM market whose authority is this program's PDA. The creator pays the
    /// rent into the PDA first; the PDA then pays pm-AMM and signs as the market's authority.
    /// The claim text and its source are stored on chain (ClaimText). Judges check off chain that the
    /// text hashes to `claim_id` (services/resolver/src/claim.js) and refuse to sign if it does not.
    pub fn create_market(ctx: Context<CreateMarket>, market_id: u64, end_ts: i64, claim_id: String, initial_price_bps: u16, rent_lamports: u64, text: String, source: String) -> Result<()> {
        require!(rules::is_hex(&claim_id, 16), PutUpError::BadClaimId);
        require!(text.len() >= 12 && text.len() <= 280 && source.len() <= 200, PutUpError::BadClaimText);
        require!(end_ts > Clock::get()?.unix_timestamp, PutUpError::BadClaimText);
        let a = &ctx.accounts;
        anchor_lang::system_program::transfer(CpiContext::new(a.system_program.key(), anchor_lang::system_program::Transfer { from: a.creator.to_account_info(), to: a.authority.to_account_info() }), rent_lamports)?;
        let name = format!("putup:{}", claim_id);
        let mut data = IX_INIT_MARKET.to_vec();
        data.extend(market_id.to_le_bytes()); data.extend(end_ts.to_le_bytes());
        data.extend((name.len() as u32).to_le_bytes()); data.extend(name.as_bytes()); data.extend(initial_price_bps.to_le_bytes());
        let metas = vec![
            AccountMeta::new(a.authority.key(), true), AccountMeta::new(a.market.key(), false), AccountMeta::new_readonly(a.collateral_mint.key(), false),
            AccountMeta::new(a.yes_mint.key(), false), AccountMeta::new(a.no_mint.key(), false), AccountMeta::new(a.vault.key(), false),
            AccountMeta::new(a.yes_metadata.key(), false), AccountMeta::new(a.no_metadata.key(), false), AccountMeta::new_readonly(a.token_metadata_program.key(), false),
            AccountMeta::new_readonly(a.system_program.key(), false), AccountMeta::new_readonly(a.token_program.key(), false), AccountMeta::new_readonly(a.rent.key(), false),
        ];
        let infos = [a.authority.to_account_info(), a.market.to_account_info(), a.collateral_mint.to_account_info(), a.yes_mint.to_account_info(), a.no_mint.to_account_info(),
            a.vault.to_account_info(), a.yes_metadata.to_account_info(), a.no_metadata.to_account_info(), a.token_metadata_program.to_account_info(),
            a.system_program.to_account_info(), a.token_program.to_account_info(), a.rent.to_account_info(), a.pm_amm_program.to_account_info()];
        invoke_signed(&Instruction { program_id: PM_AMM, accounts: metas, data }, &infos, &[&[b"authority", &[a.config.authority_bump]]])?;
        let (market, creator) = (a.market.key(), a.creator.key());
        let t = &mut ctx.accounts.claim_text; t.market = market; t.creator = creator; t.text = text; t.source = source; t.bump = ctx.bumps.claim_text;
        let cl = &mut ctx.accounts.claim;
        cl.market = market; cl.claim_id = claim_id.as_bytes().try_into().unwrap(); cl.state = State::Open; cl.bump = ctx.bumps.claim;
        Ok(())
    }

    /// Anyone may submit a ruling. The transaction must carry ed25519 precompile instructions with
    /// the judges' signatures over the verdict message; this checks they are registered judges.
    pub fn propose_ruling(ctx: Context<ProposeRuling>, source_hash: String, nonce: String, answer: bool) -> Result<()> {
        require!(rules::source_hash_ok(&source_hash) && rules::is_hex(&nonce, 16), PutUpError::BadVerdictFields);
        let now = Clock::get()?.unix_timestamp;
        let (ended, resolved) = market_state(&ctx.accounts.market, &ctx.accounts.authority.key())?;
        require!(now >= ended, PutUpError::MarketNotEnded); require!(!resolved, PutUpError::AlreadyResolved);
        let proposer = ctx.accounts.proposer.key(); let ixs = ctx.accounts.instructions.to_account_info();
        let cfg = ctx.accounts.config.clone(); let cl = &mut ctx.accounts.claim;
        let claim_id = std::str::from_utf8(&cl.claim_id).map_err(|_| PutUpError::BadClaimId)?.to_string();
        let msg = rules::verdict_message(&claim_id, &source_hash, &nonce, answer);
        let mut signed = Vec::new();
        let mut i = 0usize;
        while let Ok(ix) = load_instruction_at_checked(i, &ixs) {
            if ix.program_id.to_bytes() == rules::ED25519_PROGRAM_ID { signed.extend(rules::ed25519_entries(&ix.data).map_err(|_| PutUpError::BadSignatureInstruction)?); }
            i += 1;
        }
        let reg: Vec<([u8; 32], [u8; 16])> = cfg.judges.iter().map(|j| (j.key, j.vendor)).collect();
        let (n, vendors) = rules::tally(&reg, &signed, &msg);
        match cl.state {
            State::Open => {
                require!(rules::enough(reg.len(), n, vendors, false), PutUpError::NotEnoughJudges);
                cl.state = State::Proposed; cl.answer = answer; cl.first_answer = answer; cl.first_nonce = nonce.as_bytes().try_into().unwrap();
                cl.window_end = now + cfg.dispute_secs; cl.proposer = proposer;
            }
            State::Disputed => {
                require!(nonce.as_bytes() != cl.first_nonce, PutUpError::NonceReused);
                require!(rules::enough(reg.len(), n, vendors, true), PutUpError::NotEnoughJudges);
                cl.state = State::Reruled; cl.answer = answer;
            }
            _ => return err!(PutUpError::WrongState),
        }
        emit!(RulingProposed { market: cl.market, answer, judges: n as u8, vendors: vendors as u8, disputed: cl.state == State::Reruled });
        Ok(())
    }

    /// Anyone can object during the window by posting the bond. The claim then needs every judge again.
    pub fn dispute(ctx: Context<Dispute>) -> Result<()> {
        let cl = &mut ctx.accounts.claim;
        require!(cl.state == State::Proposed, PutUpError::WrongState);
        require!(Clock::get()?.unix_timestamp < cl.window_end, PutUpError::WindowClosed);
        let bond = ctx.accounts.config.bond_lamports;
        anchor_lang::system_program::transfer(CpiContext::new(ctx.accounts.system_program.key(), anchor_lang::system_program::Transfer { from: ctx.accounts.disputer.to_account_info(), to: cl.to_account_info() }), bond)?;
        cl.state = State::Disputed; cl.disputer = ctx.accounts.disputer.key(); cl.bond = bond;
        emit!(Disputed { market: cl.market, disputer: cl.disputer, bond });
        Ok(())
    }

    /// Anyone can finalize: after an undisputed window, or after a re-ruling. The PDA signs pm-AMM's
    /// resolve. The bond goes back to the disputer if the ruling changed, else to the first proposer.
    pub fn finalize(ctx: Context<Finalize>) -> Result<()> {
        let now = Clock::get()?.unix_timestamp;
        let (disputer, proposer) = (ctx.accounts.disputer.to_account_info(), ctx.accounts.proposer.to_account_info());
        let (auth, market, pm, bump, dispute_secs) = (ctx.accounts.authority.to_account_info(), ctx.accounts.market.to_account_info(), ctx.accounts.pm_amm_program.to_account_info(), ctx.accounts.config.authority_bump, ctx.accounts.config.dispute_secs);
        let cl = &mut ctx.accounts.claim;
        match cl.state {
            State::Proposed => require!(now >= cl.window_end, PutUpError::WindowOpen),
            State::Disputed => {
                // The judges could not all re-sign in time: the first ruling stands and the bond goes to its proposer.
                require!(now >= cl.window_end + RERULE_WINDOWS * dispute_secs, PutUpError::WindowOpen);
                require_keys_eq!(proposer.key(), cl.proposer, PutUpError::WrongPayee);
                cl.answer = cl.first_answer;
                **cl.to_account_info().try_borrow_mut_lamports()? -= cl.bond; **proposer.try_borrow_mut_lamports()? += cl.bond; cl.bond = 0;
            }
            State::Reruled => {
                let flipped = cl.answer != cl.first_answer;
                let to = if flipped { &disputer } else { &proposer };
                require_keys_eq!(to.key(), if flipped { cl.disputer } else { cl.proposer }, PutUpError::WrongPayee);
                **cl.to_account_info().try_borrow_mut_lamports()? -= cl.bond; **to.try_borrow_mut_lamports()? += cl.bond; cl.bond = 0;
            }
            _ => return err!(PutUpError::WrongState),
        }
        let side: u8 = if cl.answer { 0 } else { 1 }; // pm-AMM Side: Yes = 0, No = 1
        let mut data = IX_RESOLVE.to_vec(); data.push(side);
        invoke_signed(&Instruction { program_id: PM_AMM, accounts: vec![AccountMeta::new_readonly(auth.key(), true), AccountMeta::new(market.key(), false)], data },
            &[auth, market, pm], &[&[b"authority", &[bump]]])?;
        cl.state = State::Final;
        emit!(Finalized { market: cl.market, answer: cl.answer });
        Ok(())
    }
}

fn check_judges(j: &[Judge]) -> Result<()> {
    require!(j.len() >= 2 && j.len() <= MAX_JUDGES, PutUpError::BadJudges);
    let mut v: Vec<[u8; 16]> = j.iter().map(|x| x.vendor).collect(); v.sort(); v.dedup();
    let mut k: Vec<[u8; 32]> = j.iter().map(|x| x.key).collect(); k.sort(); k.dedup();
    require!(v.len() >= 2 && k.len() == j.len(), PutUpError::BadJudges);
    Ok(())
}

/// Read a pm-AMM market: (end_ts, resolved). Refuses anything that is not a pm-AMM market owned by our PDA.
fn market_state(m: &AccountInfo, authority: &Pubkey) -> Result<(i64, bool)> {
    require_keys_eq!(*m.owner, PM_AMM, PutUpError::NotOurMarket);
    let d = m.try_borrow_data()?;
    require!(d.len() > 313 && d[..8] == MARKET_DISC && d[8..40] == authority.to_bytes(), PutUpError::NotOurMarket);
    Ok((i64::from_le_bytes(d[184..192].try_into().unwrap()), d[312] != 0))
}

#[derive(AnchorSerialize, AnchorDeserialize, Clone, PartialEq, Eq, InitSpace)]
pub struct Judge { pub key: [u8; 32], pub vendor: [u8; 16] }

#[derive(AnchorSerialize, AnchorDeserialize, Clone, Copy, PartialEq, Eq, InitSpace)]
pub enum State { Open, Proposed, Disputed, Reruled, Final }

#[account]
#[derive(InitSpace)]
pub struct Config {
    pub admin: Pubkey,
    #[max_len(6)] pub judges: Vec<Judge>,
    #[max_len(6)] pub pending: Vec<Judge>,
    pub pending_at: i64, pub timelock_secs: i64, pub dispute_secs: i64, pub bond_lamports: u64,
    pub bump: u8, pub authority_bump: u8,
}

#[account]
#[derive(InitSpace)]
pub struct Claim {
    pub market: Pubkey, pub claim_id: [u8; 16], pub state: State,
    pub answer: bool, pub first_answer: bool, pub first_nonce: [u8; 16], pub window_end: i64,
    pub proposer: Pubkey, pub disputer: Pubkey, pub bond: u64, pub bump: u8,
}

/// The claim as written, stored with the market so nobody has to trust an off-chain copy. Separate from
/// Claim so markets created before this account existed keep their layout.
#[account]
#[derive(InitSpace)]
pub struct ClaimText {
    pub market: Pubkey, pub creator: Pubkey,
    #[max_len(280)] pub text: String,
    #[max_len(200)] pub source: String,
    pub bump: u8,
}

#[derive(Accounts)]
pub struct Initialize<'info> {
    #[account(mut)] pub admin: Signer<'info>,
    #[account(init, payer = admin, space = 8 + Config::INIT_SPACE, seeds = [b"config"], bump)] pub config: Account<'info, Config>,
    /// CHECK: the market authority PDA; holds only lamports for rent
    #[account(seeds = [b"authority"], bump)] pub authority: UncheckedAccount<'info>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct AdminOnly<'info> {
    pub admin: Signer<'info>,
    #[account(mut, seeds = [b"config"], bump = config.bump, has_one = admin)] pub config: Account<'info, Config>,
}

#[derive(Accounts)]
pub struct ApplyJudges<'info> { #[account(mut, seeds = [b"config"], bump = config.bump)] pub config: Account<'info, Config> }

#[derive(Accounts)]
pub struct CreateMarket<'info> {
    #[account(mut)] pub creator: Signer<'info>,
    #[account(seeds = [b"config"], bump = config.bump)] pub config: Account<'info, Config>,
    /// CHECK: PDA, signs pm-AMM's initialize_market as authority and pays its rent
    #[account(mut, seeds = [b"authority"], bump = config.authority_bump)] pub authority: UncheckedAccount<'info>,
    #[account(init, payer = creator, space = 8 + Claim::INIT_SPACE, seeds = [b"claim", market.key().as_ref()], bump)] pub claim: Account<'info, Claim>,
    #[account(init, payer = creator, space = 8 + ClaimText::INIT_SPACE, seeds = [b"text", market.key().as_ref()], bump)] pub claim_text: Account<'info, ClaimText>,
    /// CHECK: created by pm-AMM in this instruction
    #[account(mut)] pub market: UncheckedAccount<'info>,
    /// CHECK: checked by pm-AMM
    pub collateral_mint: UncheckedAccount<'info>,
    /// CHECK: created by pm-AMM
    #[account(mut)] pub yes_mint: UncheckedAccount<'info>,
    /// CHECK: created by pm-AMM
    #[account(mut)] pub no_mint: UncheckedAccount<'info>,
    /// CHECK: created by pm-AMM
    #[account(mut)] pub vault: UncheckedAccount<'info>,
    /// CHECK: created by pm-AMM
    #[account(mut)] pub yes_metadata: UncheckedAccount<'info>,
    /// CHECK: created by pm-AMM
    #[account(mut)] pub no_metadata: UncheckedAccount<'info>,
    /// CHECK: checked by pm-AMM
    pub token_metadata_program: UncheckedAccount<'info>,
    pub system_program: Program<'info, System>,
    /// CHECK: checked by pm-AMM
    pub token_program: UncheckedAccount<'info>,
    /// CHECK: checked by pm-AMM
    pub rent: UncheckedAccount<'info>,
    /// CHECK: fixed address
    #[account(address = PM_AMM)] pub pm_amm_program: UncheckedAccount<'info>,
}

#[derive(Accounts)]
pub struct ProposeRuling<'info> {
    pub proposer: Signer<'info>,
    #[account(seeds = [b"config"], bump = config.bump)] pub config: Account<'info, Config>,
    /// CHECK: PDA, compared with the market's authority
    #[account(seeds = [b"authority"], bump = config.authority_bump)] pub authority: UncheckedAccount<'info>,
    #[account(mut, seeds = [b"claim", market.key().as_ref()], bump = claim.bump)] pub claim: Account<'info, Claim>,
    /// CHECK: read in market_state (owner, discriminator, authority)
    pub market: UncheckedAccount<'info>,
    /// CHECK: the instructions sysvar
    #[account(address = solana_instructions_sysvar::ID)] pub instructions: UncheckedAccount<'info>,
}

#[derive(Accounts)]
pub struct Dispute<'info> {
    #[account(mut)] pub disputer: Signer<'info>,
    #[account(seeds = [b"config"], bump = config.bump)] pub config: Account<'info, Config>,
    #[account(mut, seeds = [b"claim", claim.market.as_ref()], bump = claim.bump)] pub claim: Account<'info, Claim>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct Finalize<'info> {
    #[account(seeds = [b"config"], bump = config.bump)] pub config: Account<'info, Config>,
    /// CHECK: PDA signer for pm-AMM's resolve_market
    #[account(seeds = [b"authority"], bump = config.authority_bump)] pub authority: UncheckedAccount<'info>,
    #[account(mut, seeds = [b"claim", market.key().as_ref()], bump = claim.bump)] pub claim: Account<'info, Claim>,
    /// CHECK: pm-AMM checks it; the claim's seeds tie it to this market
    #[account(mut)] pub market: UncheckedAccount<'info>,
    /// CHECK: must be the claim's proposer (checked when paid)
    #[account(mut)] pub proposer: UncheckedAccount<'info>,
    /// CHECK: must be the claim's disputer (checked when paid)
    #[account(mut)] pub disputer: UncheckedAccount<'info>,
    /// CHECK: fixed address
    #[account(address = PM_AMM)] pub pm_amm_program: UncheckedAccount<'info>,
}

#[event] pub struct JudgesProposed { pub effective_at: i64 }
#[event] pub struct RulingProposed { pub market: Pubkey, pub answer: bool, pub judges: u8, pub vendors: u8, pub disputed: bool }
#[event] pub struct Disputed { pub market: Pubkey, pub disputer: Pubkey, pub bond: u64 }
#[event] pub struct Finalized { pub market: Pubkey, pub answer: bool }

#[error_code]
pub enum PutUpError {
    #[msg("Need 2 to 6 judges, distinct keys, from at least 2 vendors")] BadJudges,
    #[msg("Timelock and dispute window must be at least 60 s, bond above 0")] BadSettings,
    #[msg("No judge change is pending")] NothingPending,
    #[msg("The judge change is still timelocked")] Timelocked,
    #[msg("Claim id must be 16 lowercase hex characters")] BadClaimId,
    #[msg("Claim text 12 to 280 bytes, source up to 200, end time in the future")] BadClaimText,
    #[msg("Source hash must be sha256:<64 hex>, nonce 16 hex")] BadVerdictFields,
    #[msg("The market has not reached its end time")] MarketNotEnded,
    #[msg("The market is already resolved")] AlreadyResolved,
    #[msg("Not a pm-AMM market created by Put Up")] NotOurMarket,
    #[msg("Bad ed25519 signature instruction")] BadSignatureInstruction,
    #[msg("Not enough matching judge signatures from enough vendors")] NotEnoughJudges,
    #[msg("A re-ruling needs a fresh nonce")] NonceReused,
    #[msg("Wrong claim state for this step")] WrongState,
    #[msg("The dispute window is closed")] WindowClosed,
    #[msg("The dispute window is still open")] WindowOpen,
    #[msg("The bond can only go to the claim's proposer or disputer")] WrongPayee,
}
