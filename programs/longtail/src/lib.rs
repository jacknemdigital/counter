//! Counter (crate name `longtail`): an experimental, fully collateralized peer-to-peer derivative with
//! perpetual-style (non-expiring) long/short exposure on long-tail tokens.
//!
//! Design summary (see docs/ARCHITECTURE.md):
//! * Every market is isolated: its own PDA, its own collateral vault, its own user accounts.
//! * Liquidity only comes from opposing traders. A position is always a matched pair
//!   (one long, one short) with EQUAL collateral C on each side. The pair's 2C is the
//!   only money that can ever be paid out for that position.
//! * Payout is bounded: long_payout = clamp(C + C*L*(P-P0)/P0, 0, 2C), short = 2C - long.
//!   This conserves collateral exactly, including rounding.
//! * Identified developer wallets (per-market list) may never take the short side.
//! * Prices come from a disclosed trusted updater (experimental oracle). Stale or paused
//!   prices block new exposure and ordinary settlement.

use anchor_lang::prelude::*;
use anchor_spl::token::{self, Mint, Token, TokenAccount, Transfer};

declare_id!("CShwrxef7YhBNt9fnxPFXSuqFwFcSawjgEoC3NA4GBLj");

pub const PRICE_SCALE: u64 = 1_000_000_000_000; // prices are USD * 1e12
pub const BPS: u64 = 10_000;
pub const MAX_LEVERAGE_BPS: u16 = 30_000; // 3x cap
pub const MAX_RESTRICTED: usize = 8;
pub const MAX_REFUND_AFTER_SECS: i64 = 30 * 86_400;
pub const MAX_COLLATERAL: u64 = 1_000_000_000_000_000; // 1e9 USDC at 6 decimals
/// A side can only be transferred while its equity is >= 25% of its collateral, which caps the
/// buyer's effective leverage (worst case ~7x at 1x market leverage). See model/accounting.ts.
pub const MIN_TRANSFER_EQUITY_BPS: u64 = 2_500;
pub const MAX_LOCK_SECS: i64 = 365 * 86_400;
pub const PAUSE_NONE: u8 = 0;
pub const PAUSE_ADMIN: u8 = 1;
pub const PAUSE_CIRCUIT_BREAKER: u8 = 2;

#[program]
pub mod longtail {
    use super::*;

    /// One-time protocol config, callable only by the program upgrade authority.
    /// Fixes the collateral mint for every market and names the market creator.
    pub fn initialize_config(ctx: Context<InitializeConfig>, market_creator: Pubkey) -> Result<()> {
        let c = &mut ctx.accounts.config;
        c.admin = ctx.accounts.authority.key();
        c.market_creator = market_creator;
        c.collateral_mint = ctx.accounts.collateral_mint.key();
        c.bump = ctx.bumps.config;
        Ok(())
    }

    pub fn set_market_creator(ctx: Context<AdminConfig>, market_creator: Pubkey) -> Result<()> {
        ctx.accounts.config.market_creator = market_creator;
        Ok(())
    }

    /// Market creation: signer must be the config admin or the delegated market creator
    /// (an automated, eligibility-checking service). The market is always administered by
    /// the config admin, never by the creator, so a creator key cannot later alter markets.
    /// Collateral mint is fixed by config; PDA seeds make one canonical market per token.
    /// `initial_restricted`: identified developer wallets from the creator's assessment. After
    /// creation only the admin can change the list (set_restricted), so a creator key can
    /// never later remove a developer.
    pub fn initialize_market(ctx: Context<InitializeMarket>, p: MarketParams, initial_restricted: Vec<Pubkey>) -> Result<()> {
        p.validate()?;
        require!(initial_restricted.len() <= MAX_RESTRICTED, ErrorCode::TooManyRestricted);
        let creator = ctx.accounts.authority.key();
        let cfg = &ctx.accounts.config;
        require!(creator == cfg.admin || creator == cfg.market_creator, ErrorCode::Unauthorized);
        let m = &mut ctx.accounts.market;
        m.authority = cfg.admin;
        m.token_mint = p.token_mint;
        m.collateral_mint = ctx.accounts.collateral_mint.key();
        m.vault = ctx.accounts.vault.key();
        m.oracle_authority = p.oracle_authority;
        m.bump = ctx.bumps.market;
        m.vault_bump = ctx.bumps.vault;
        m.apply_params(&p);
        m.paused = false;
        m.paused_at = 0;
        m.price = 0;
        m.last_price_ts = 0;
        m.long_open_interest = 0;
        m.short_open_interest = 0;
        m.position_count = 0;
        m.restricted = [Pubkey::default(); MAX_RESTRICTED];
        for (i, w) in initial_restricted.iter().enumerate() {
            require_keys_neq!(*w, Pubkey::default(), ErrorCode::InvalidParams);
            m.restricted[i] = *w;
        }
        m.restricted_count = initial_restricted.len() as u8;
        m.pause_reason = PAUSE_NONE;
        m.last_conf_bps = 0;
        m.last_sources = 0;
        m.matched_volume = 0;
        m.created_by = creator;
        emit!(MarketCreated { market: m.key(), token_mint: m.token_mint });
        Ok(())
    }

    pub fn update_market_params(ctx: Context<AdminMarket>, p: MarketParams) -> Result<()> {
        p.validate()?;
        let m = &mut ctx.accounts.market;
        require_keys_eq!(p.token_mint, m.token_mint, ErrorCode::InvalidParams);
        m.apply_params(&p);
        m.oracle_authority = p.oracle_authority;
        Ok(())
    }

    pub fn set_paused(ctx: Context<AdminMarket>, paused: bool) -> Result<()> {
        let m = &mut ctx.accounts.market;
        if paused && !m.paused {
            m.paused_at = Clock::get()?.unix_timestamp;
        }
        m.paused = paused;
        m.pause_reason = if paused { PAUSE_ADMIN } else { PAUSE_NONE };
        emit!(PauseChanged { market: ctx.accounts.market.key(), paused });
        Ok(())
    }

    /// Replace the market's list of identified developer wallets.
    pub fn set_restricted(ctx: Context<AdminMarket>, wallets: Vec<Pubkey>) -> Result<()> {
        require!(wallets.len() <= MAX_RESTRICTED, ErrorCode::TooManyRestricted);
        let m = &mut ctx.accounts.market;
        m.restricted = [Pubkey::default(); MAX_RESTRICTED];
        for (i, w) in wallets.iter().enumerate() {
            require_keys_neq!(*w, Pubkey::default(), ErrorCode::InvalidParams);
            m.restricted[i] = *w;
        }
        m.restricted_count = wallets.len() as u8;
        Ok(())
    }

    /// Trusted, disclosed price updater. A jump larger than `max_price_move_bps`
    /// is recorded but pauses the market (no new exposure, no ordinary settlement)
    /// until the authority reviews it.
    /// `conf_bps`: max divergence among the aggregated pools; `sources`: independent pools used.
    /// Both are recorded for transparency (they come from the same trusted keeper).
    pub fn update_price(ctx: Context<UpdatePrice>, price: u64, conf_bps: u16, sources: u8) -> Result<()> {
        require!(price > 0, ErrorCode::InvalidPrice);
        let now = Clock::get()?.unix_timestamp;
        let m = &mut ctx.accounts.market;
        if m.price > 0 {
            let old = m.price as u128;
            let new = price as u128;
            let diff = if new > old { new - old } else { old - new };
            if diff * BPS as u128 > old * m.max_price_move_bps as u128 {
                if !m.paused {
                    m.paused_at = now;
                }
                m.paused = true;
                m.pause_reason = PAUSE_CIRCUIT_BREAKER;
                emit!(PauseChanged { market: m.key(), paused: true });
            }
        }
        m.price = price;
        m.last_price_ts = now;
        m.last_conf_bps = conf_bps;
        m.last_sources = sources;
        emit!(PriceUpdated { market: m.key(), price, ts: now, conf_bps, sources });
        Ok(())
    }

    pub fn deposit(ctx: Context<Deposit>, amount: u64) -> Result<()> {
        require!(amount > 0, ErrorCode::InvalidAmount);
        let u = &mut ctx.accounts.user;
        if u.owner == Pubkey::default() {
            u.owner = ctx.accounts.owner.key();
            u.market = ctx.accounts.market.key();
            u.bump = ctx.bumps.user;
        }
        token::transfer(
            CpiContext::new(
                ctx.accounts.token_program.key(),
                Transfer {
                    from: ctx.accounts.owner_token.to_account_info(),
                    to: ctx.accounts.vault.to_account_info(),
                    authority: ctx.accounts.owner.to_account_info(),
                },
            ),
            amount,
        )?;
        u.free = u.free.checked_add(amount).ok_or(ErrorCode::MathOverflow)?;
        Ok(())
    }

    pub fn withdraw(ctx: Context<Withdraw>, amount: u64) -> Result<()> {
        require!(amount > 0, ErrorCode::InvalidAmount);
        let u = &mut ctx.accounts.user;
        // Only FREE collateral can leave. Locked (orders/positions) cannot.
        u.free = u.free.checked_sub(amount).ok_or(ErrorCode::InsufficientFreeCollateral)?;
        let m = &ctx.accounts.market;
        let seeds: &[&[u8]] = &[b"market", m.token_mint.as_ref(), m.collateral_mint.as_ref(), &[m.bump]];
        token::transfer(
            CpiContext::new_with_signer(
                ctx.accounts.token_program.key(),
                Transfer {
                    from: ctx.accounts.vault.to_account_info(),
                    to: ctx.accounts.owner_token.to_account_info(),
                    authority: ctx.accounts.market.to_account_info(),
                },
                &[seeds],
            ),
            amount,
        )?;
        Ok(())
    }

    /// Place a resting order; its collateral moves free -> locked immediately.
    /// limit_price: long fills only if oracle <= limit; short only if oracle >= limit; 0 = any.
    pub fn place_order(ctx: Context<PlaceOrder>, nonce: u64, side: Side, collateral: u64, limit_price: u64) -> Result<()> {
        let m = &ctx.accounts.market;
        require!(!m.paused, ErrorCode::MarketPaused);
        require!(collateral >= m.min_collateral, ErrorCode::BelowMinimum);
        require!(collateral <= m.max_order_collateral, ErrorCode::AboveMaximum);
        let owner = ctx.accounts.owner.key();
        if side == Side::Short {
            require!(!m.is_restricted(&owner), ErrorCode::DeveloperShortForbidden);
        }
        let u = &mut ctx.accounts.user;
        u.free = u.free.checked_sub(collateral).ok_or(ErrorCode::InsufficientFreeCollateral)?;
        u.locked = u.locked.checked_add(collateral).ok_or(ErrorCode::MathOverflow)?;
        u.open_orders = u.open_orders.checked_add(1).ok_or(ErrorCode::MathOverflow)?;

        let o = &mut ctx.accounts.order;
        o.market = m.key();
        o.owner = owner;
        o.nonce = nonce;
        o.side = side;
        o.collateral = collateral;
        o.remaining = collateral;
        o.limit_price = limit_price;
        o.bump = ctx.bumps.order;
        emit!(OrderPlaced { market: m.key(), order: o.key(), owner, side, collateral });
        Ok(())
    }

    /// Maker cancels (or closes a fully filled order); remaining locked collateral returns to free.
    pub fn cancel_order(ctx: Context<CancelOrder>) -> Result<()> {
        let o = &ctx.accounts.order;
        let u = &mut ctx.accounts.user;
        u.locked = u.locked.checked_sub(o.remaining).ok_or(ErrorCode::AccountingViolation)?;
        u.free = u.free.checked_add(o.remaining).ok_or(ErrorCode::MathOverflow)?;
        if o.remaining > 0 {
            // fully filled orders were already removed from open_orders at fill time
            u.open_orders = u.open_orders.checked_sub(1).ok_or(ErrorCode::AccountingViolation)?;
        }
        emit!(OrderCancelled { order: o.key(), refunded: o.remaining });
        Ok(())
    }

    /// Taker takes the opposite side of `amount` of a resting order at the current
    /// fresh oracle price. Creates a matched position with equal collateral per side.
    pub fn fill_order(ctx: Context<FillOrder>, amount: u64) -> Result<()> {
        let now = Clock::get()?.unix_timestamp;
        let m = &mut ctx.accounts.market;
        require!(!m.paused, ErrorCode::MarketPaused);
        m.require_fresh(now)?;
        require!(amount > 0 && amount >= m.min_collateral.min(ctx.accounts.order.remaining), ErrorCode::BelowMinimum);

        let o = &mut ctx.accounts.order;
        require!(amount <= o.remaining, ErrorCode::OrderOverfill);
        let taker = ctx.accounts.taker.key();
        require_keys_neq!(taker, o.owner, ErrorCode::SelfMatch);

        // Developer restriction applies to whoever ends up SHORT, on every path.
        let (long_owner, short_owner) = match o.side {
            Side::Long => (o.owner, taker),
            Side::Short => (taker, o.owner),
        };
        require!(!m.is_restricted(&short_owner), ErrorCode::DeveloperShortForbidden);

        if o.limit_price > 0 {
            match o.side {
                Side::Long => require!(m.price <= o.limit_price, ErrorCode::LimitPriceNotMet),
                Side::Short => require!(m.price >= o.limit_price, ErrorCode::LimitPriceNotMet),
            }
        }

        // Open-interest cap (each side holds `amount`).
        let new_oi = m.long_open_interest.checked_add(amount).ok_or(ErrorCode::MathOverflow)?;
        require!(new_oi <= m.max_open_interest, ErrorCode::OpenInterestCap);
        m.long_open_interest = new_oi;
        m.short_open_interest = m.short_open_interest.checked_add(amount).ok_or(ErrorCode::MathOverflow)?;
        m.matched_volume = m.matched_volume.checked_add(amount).ok_or(ErrorCode::MathOverflow)?;

        // Taker locks the same amount; maker's already-locked amount moves into the position.
        let t = &mut ctx.accounts.taker_user;
        t.free = t.free.checked_sub(amount).ok_or(ErrorCode::InsufficientFreeCollateral)?;
        t.locked = t.locked.checked_add(amount).ok_or(ErrorCode::MathOverflow)?;
        t.open_positions = t.open_positions.checked_add(1).ok_or(ErrorCode::MathOverflow)?;

        o.remaining -= amount;
        let mk = &mut ctx.accounts.maker_user;
        mk.open_positions = mk.open_positions.checked_add(1).ok_or(ErrorCode::MathOverflow)?;
        if o.remaining == 0 {
            mk.open_orders = mk.open_orders.checked_sub(1).ok_or(ErrorCode::AccountingViolation)?;
        }

        let p = &mut ctx.accounts.position;
        p.market = m.key();
        p.id = m.position_count;
        p.long_owner = long_owner;
        p.short_owner = short_owner;
        p.collateral_per_side = amount;
        p.entry_price = m.price;
        p.leverage_bps = m.leverage_bps;
        p.opened_ts = now;
        p.rent_payer = taker;
        p.lock_until = 0;
        p.bump = ctx.bumps.position;
        m.position_count += 1;

        emit!(PositionOpened {
            market: m.key(), position: p.key(), id: p.id,
            long_owner, short_owner, collateral_per_side: amount, entry_price: p.entry_price, ts: now,
        });
        Ok(())
    }

    /// Settle a matched position at the current fresh, unpaused oracle price.
    /// Callable by either counterparty at any time, or by anyone once one side's
    /// equity is exhausted (bounded-loss liquidation). Both sides settle together,
    /// so closing never leaves unbacked exposure.
    pub fn settle_position(ctx: Context<SettlePosition>) -> Result<()> {
        let now = Clock::get()?.unix_timestamp;
        let m = &mut ctx.accounts.market;
        require!(!m.paused, ErrorCode::MarketPaused);
        m.require_fresh(now)?;
        let p = &ctx.accounts.position;
        let (long_pay, short_pay) = compute_payouts(p.collateral_per_side, p.entry_price, m.price, p.leverage_bps)?;
        let caller = ctx.accounts.caller.key();
        let is_party = caller == p.long_owner || caller == p.short_owner;
        let exhausted = long_pay == 0 || short_pay == 0;
        require!(is_party || exhausted, ErrorCode::NotAuthorizedToSettle);
        // A voluntarily locked long cannot be closed early by its holder. The short
        // counterparty keeps its right to settle; exhausted positions stay permissionless.
        if caller == p.long_owner && p.lock_until > now && !exhausted {
            return err!(ErrorCode::LockActive);
        }
        finish_settlement(m, p, &mut ctx.accounts.long_user, &mut ctx.accounts.short_user, long_pay, short_pay, m.price)?;
        Ok(())
    }

    /// Escape hatch: if the oracle has been silent, or the market has been paused, for
    /// `refund_after_secs`, anyone may unwind a position returning each side its
    /// original collateral (no P&L). The authority therefore cannot freeze funds forever.
    pub fn refund_stale_position(ctx: Context<SettlePosition>) -> Result<()> {
        let now = Clock::get()?.unix_timestamp;
        let m = &mut ctx.accounts.market;
        let oracle_silent = now.saturating_sub(m.last_price_ts) > m.refund_after_secs;
        let long_paused = m.paused && now.saturating_sub(m.paused_at) > m.refund_after_secs;
        require!(oracle_silent || long_paused, ErrorCode::OracleNotAbandoned);
        let p = &ctx.accounts.position;
        let c = p.collateral_per_side;
        finish_settlement(m, p, &mut ctx.accounts.long_user, &mut ctx.accounts.short_user, c, c, p.entry_price)?;
        Ok(())
    }

    // ------------------------------------------------------------ V2: independent exits

    /// List one side of a position for transfer at the oracle mark. `min_proceeds` (0 = any)
    /// protects the seller. The listing never moves funds by itself.
    pub fn list_exit(ctx: Context<ListExit>, side: Side, min_proceeds: u64) -> Result<()> {
        let now = Clock::get()?.unix_timestamp;
        let p = &ctx.accounts.position;
        let seller = ctx.accounts.seller.key();
        require_keys_eq!(seller, p.owner_of(side), ErrorCode::NotSideOwner);
        if side == Side::Long {
            require!(p.lock_until <= now, ErrorCode::LockActive);
        }
        let l = &mut ctx.accounts.listing;
        l.market = p.market;
        l.position = p.key();
        l.side = side;
        l.seller = seller;
        l.min_proceeds = min_proceeds;
        l.created_ts = now;
        l.bump = ctx.bumps.listing;
        emit!(ExitListed { market: p.market, position: p.key(), side, seller, min_proceeds });
        Ok(())
    }

    /// Seller withdraws a listing (also works after the position was settled).
    pub fn cancel_exit(_ctx: Context<CancelExit>) -> Result<()> {
        Ok(())
    }

    /// Buyer takes over a listed side, paying the side's current equity E (at a fresh,
    /// unpaused oracle price) to the seller. The pair's escrow and the counterparty's
    /// terms are untouched: buyer.free -= E; buyer.locked += C; seller.locked -= C; seller.free += E.
    pub fn take_exit(ctx: Context<TakeExit>, max_cost: u64) -> Result<()> {
        let now = Clock::get()?.unix_timestamp;
        let m = &ctx.accounts.market;
        require!(!m.paused, ErrorCode::MarketPaused);
        m.require_fresh(now)?;
        let l = &ctx.accounts.listing;
        let side = l.side;
        let p = &mut ctx.accounts.position;
        let buyer = ctx.accounts.buyer.key();
        let seller = p.owner_of(side);
        require_keys_eq!(seller, l.seller, ErrorCode::NotSideOwner); // listing still valid
        let other = match side { Side::Long => p.short_owner, Side::Short => p.long_owner };
        require!(buyer != seller && buyer != other, ErrorCode::SelfMatch);
        if side == Side::Short {
            require!(!m.is_restricted(&buyer), ErrorCode::DeveloperShortForbidden);
        } else {
            require!(p.lock_until <= now, ErrorCode::LockActive);
        }
        let c = p.collateral_per_side;
        let (lp, sp) = compute_payouts(c, p.entry_price, m.price, p.leverage_bps)?;
        let e = match side { Side::Long => lp, Side::Short => sp };
        require!((e as u128) * (BPS as u128) >= (c as u128) * (MIN_TRANSFER_EQUITY_BPS as u128), ErrorCode::EquityTooLow);
        require!(e >= l.min_proceeds, ErrorCode::ProceedsBelowMinimum);
        require!(e <= max_cost, ErrorCode::CostAboveMaximum);

        let b = &mut ctx.accounts.buyer_user;
        b.free = b.free.checked_sub(e).ok_or(ErrorCode::InsufficientFreeCollateral)?;
        b.locked = b.locked.checked_add(c).ok_or(ErrorCode::MathOverflow)?;
        b.open_positions = b.open_positions.checked_add(1).ok_or(ErrorCode::MathOverflow)?;
        let s = &mut ctx.accounts.seller_user;
        s.locked = s.locked.checked_sub(c).ok_or(ErrorCode::AccountingViolation)?;
        s.free = s.free.checked_add(e).ok_or(ErrorCode::MathOverflow)?;
        s.open_positions = s.open_positions.checked_sub(1).ok_or(ErrorCode::AccountingViolation)?;
        match side { Side::Long => p.long_owner = buyer, Side::Short => p.short_owner = buyer }
        emit!(ExitTaken { market: m.key(), position: p.key(), side, seller, buyer, price: m.price, proceeds: e, collateral: c, ts: now });
        Ok(())
    }

    /// Split `amount` per side off a position into a new position with identical terms and
    /// owners (either owner may call). Economically neutral up to 1 micro-unit of rounding;
    /// enables partial exits (split, then list the new part). Ledger totals are unchanged.
    pub fn split_position(ctx: Context<SplitPosition>, amount: u64) -> Result<()> {
        let m = &mut ctx.accounts.market;
        let p = &mut ctx.accounts.position;
        let caller = ctx.accounts.caller.key();
        require!(caller == p.long_owner || caller == p.short_owner, ErrorCode::NotSideOwner);
        require!(amount >= m.min_collateral && p.collateral_per_side >= amount.checked_add(m.min_collateral).ok_or(ErrorCode::MathOverflow)?, ErrorCode::BelowMinimum);
        p.collateral_per_side -= amount;
        let n = &mut ctx.accounts.new_position;
        n.market = p.market;
        n.id = m.position_count;
        n.long_owner = p.long_owner;
        n.short_owner = p.short_owner;
        n.collateral_per_side = amount;
        n.entry_price = p.entry_price;
        n.leverage_bps = p.leverage_bps;
        n.opened_ts = p.opened_ts;
        n.rent_payer = caller;
        n.lock_until = p.lock_until;
        n.bump = ctx.bumps.new_position;
        m.position_count += 1;
        // each owner now holds one more position (same total locked)
        ctx.accounts.long_user.open_positions = ctx.accounts.long_user.open_positions.checked_add(1).ok_or(ErrorCode::MathOverflow)?;
        ctx.accounts.short_user.open_positions = ctx.accounts.short_user.open_positions.checked_add(1).ok_or(ErrorCode::MathOverflow)?;
        emit!(PositionSplit { market: m.key(), position: p.key(), new_position: n.key(), amount });
        Ok(())
    }

    /// Voluntary commitment: the long holder gives up the right to close or transfer the
    /// long before `until`. Can only be extended. Not a guarantee against token manipulation.
    pub fn commit_lock(ctx: Context<CommitLock>, until: i64) -> Result<()> {
        let now = Clock::get()?.unix_timestamp;
        let p = &mut ctx.accounts.position;
        require_keys_eq!(ctx.accounts.owner.key(), p.long_owner, ErrorCode::NotSideOwner);
        require!(until > now && until <= now + MAX_LOCK_SECS && until > p.lock_until, ErrorCode::InvalidLock);
        p.lock_until = until;
        emit!(LockCommitted { market: p.market, position: p.key(), owner: p.long_owner, collateral: p.collateral_per_side, until });
        Ok(())
    }
}

/// Bounded payout. Returns (long, short) with long + short == 2*c exactly.
/// delta = c * L * |P - P0| / P0, capped at c; long = c +/- delta; short = 2c - long.
pub fn compute_payouts(c: u64, entry: u64, price: u64, leverage_bps: u16) -> Result<(u64, u64)> {
    require!(entry > 0 && price > 0, ErrorCode::InvalidPrice);
    require!(c <= MAX_COLLATERAL, ErrorCode::MathOverflow);
    let c128 = c as u128;
    let (diff, up) = if price >= entry { (price - entry, true) } else { (entry - price, false) };
    let mv = (leverage_bps as u128) * (diff as u128); // <= 3e4 * 1.8e19
    let denom = (entry as u128) * (BPS as u128); // <= 1.8e23
    // c <= 1e15 and mv < denom <= 1.85e23 => product < 3.4e38 (fits u128)
    let delta = if mv >= denom { c128 } else { c128 * mv / denom };
    let long = if up { c128 + delta } else { c128 - delta };
    let short = 2 * c128 - long;
    Ok((long as u64, short as u64))
}

fn finish_settlement<'info>(
    m: &mut Account<'info, Market>,
    p: &Account<'info, Position>,
    long_user: &mut Account<'info, UserAccount>,
    short_user: &mut Account<'info, UserAccount>,
    long_pay: u64,
    short_pay: u64,
    price: u64,
) -> Result<()> {
    let c = p.collateral_per_side;
    require!((long_pay as u128) + (short_pay as u128) == 2 * c as u128, ErrorCode::AccountingViolation);
    long_user.locked = long_user.locked.checked_sub(c).ok_or(ErrorCode::AccountingViolation)?;
    short_user.locked = short_user.locked.checked_sub(c).ok_or(ErrorCode::AccountingViolation)?;
    long_user.free = long_user.free.checked_add(long_pay).ok_or(ErrorCode::MathOverflow)?;
    short_user.free = short_user.free.checked_add(short_pay).ok_or(ErrorCode::MathOverflow)?;
    long_user.open_positions = long_user.open_positions.checked_sub(1).ok_or(ErrorCode::AccountingViolation)?;
    short_user.open_positions = short_user.open_positions.checked_sub(1).ok_or(ErrorCode::AccountingViolation)?;
    m.long_open_interest = m.long_open_interest.checked_sub(c).ok_or(ErrorCode::AccountingViolation)?;
    m.short_open_interest = m.short_open_interest.checked_sub(c).ok_or(ErrorCode::AccountingViolation)?;
    emit!(PositionSettled { market: m.key(), position: p.key(), id: p.id, price, long_payout: long_pay, short_payout: short_pay });
    Ok(())
}

// ---------------------------------------------------------------- state

#[derive(AnchorSerialize, AnchorDeserialize, Clone, Copy, PartialEq, Eq, InitSpace, Debug)]
pub enum Side {
    Long,
    Short,
}

#[derive(AnchorSerialize, AnchorDeserialize, Clone)]
pub struct MarketParams {
    pub token_mint: Pubkey,
    pub oracle_authority: Pubkey,
    pub leverage_bps: u16,
    pub min_collateral: u64,
    pub max_order_collateral: u64,
    pub max_open_interest: u64,
    pub max_staleness_secs: i64,
    pub max_price_move_bps: u16,
    pub refund_after_secs: i64,
}

impl MarketParams {
    fn validate(&self) -> Result<()> {
        require!(self.leverage_bps > 0 && self.leverage_bps <= MAX_LEVERAGE_BPS, ErrorCode::InvalidParams);
        require!(self.min_collateral > 0 && self.min_collateral <= self.max_order_collateral, ErrorCode::InvalidParams);
        require!(self.max_order_collateral <= self.max_open_interest, ErrorCode::InvalidParams);
        require!(self.max_open_interest <= MAX_COLLATERAL, ErrorCode::InvalidParams);
        require!(self.max_staleness_secs > 0, ErrorCode::InvalidParams);
        require!(self.max_price_move_bps > 0, ErrorCode::InvalidParams);
        require!(self.refund_after_secs > self.max_staleness_secs, ErrorCode::InvalidParams);
        require!(self.refund_after_secs <= MAX_REFUND_AFTER_SECS, ErrorCode::InvalidParams);
        require_keys_neq!(self.oracle_authority, Pubkey::default(), ErrorCode::InvalidParams);
        Ok(())
    }
}

#[account]
#[derive(InitSpace)]
pub struct Market {
    pub authority: Pubkey,
    pub token_mint: Pubkey, // reference token (identifier only; never transferred)
    pub collateral_mint: Pubkey,
    pub vault: Pubkey,
    pub oracle_authority: Pubkey,
    pub leverage_bps: u16,
    pub min_collateral: u64,
    pub max_order_collateral: u64,
    pub max_open_interest: u64,
    pub max_staleness_secs: i64,
    pub max_price_move_bps: u16,
    pub refund_after_secs: i64,
    pub paused: bool,
    pub paused_at: i64,
    pub price: u64,
    pub last_price_ts: i64,
    pub long_open_interest: u64,
    pub short_open_interest: u64,
    pub position_count: u64,
    pub restricted: [Pubkey; MAX_RESTRICTED],
    pub restricted_count: u8,
    pub bump: u8,
    pub vault_bump: u8,
    pub pause_reason: u8,
    pub last_conf_bps: u16,
    pub last_sources: u8,
    pub matched_volume: u64,
    pub created_by: Pubkey,
}

#[account]
#[derive(InitSpace)]
pub struct Config {
    pub admin: Pubkey,
    pub market_creator: Pubkey,
    pub collateral_mint: Pubkey,
    pub bump: u8,
}

#[account]
#[derive(InitSpace)]
pub struct ExitListing {
    pub market: Pubkey,
    pub position: Pubkey,
    pub side: Side,
    pub seller: Pubkey,
    pub min_proceeds: u64,
    pub created_ts: i64,
    pub bump: u8,
}

impl Market {
    fn apply_params(&mut self, p: &MarketParams) {
        self.leverage_bps = p.leverage_bps;
        self.min_collateral = p.min_collateral;
        self.max_order_collateral = p.max_order_collateral;
        self.max_open_interest = p.max_open_interest;
        self.max_staleness_secs = p.max_staleness_secs;
        self.max_price_move_bps = p.max_price_move_bps;
        self.refund_after_secs = p.refund_after_secs;
    }
    pub fn is_restricted(&self, k: &Pubkey) -> bool {
        self.restricted[..self.restricted_count as usize].contains(k)
    }
    fn require_fresh(&self, now: i64) -> Result<()> {
        require!(self.price > 0, ErrorCode::InvalidPrice);
        require!(now.saturating_sub(self.last_price_ts) <= self.max_staleness_secs, ErrorCode::StalePrice);
        Ok(())
    }
}

#[account]
#[derive(InitSpace)]
pub struct UserAccount {
    pub owner: Pubkey,
    pub market: Pubkey,
    pub free: u64,
    pub locked: u64,
    pub open_orders: u32,
    pub open_positions: u32,
    pub bump: u8,
}

#[account]
#[derive(InitSpace)]
pub struct Order {
    pub market: Pubkey,
    pub owner: Pubkey,
    pub nonce: u64,
    pub side: Side,
    pub collateral: u64,
    pub remaining: u64,
    pub limit_price: u64,
    pub bump: u8,
}

#[account]
#[derive(InitSpace)]
pub struct Position {
    pub market: Pubkey,
    pub id: u64,
    pub long_owner: Pubkey,
    pub short_owner: Pubkey,
    pub collateral_per_side: u64,
    pub entry_price: u64,
    pub leverage_bps: u16,
    pub opened_ts: i64,
    pub rent_payer: Pubkey,
    pub lock_until: i64,
    pub bump: u8,
}

impl Position {
    pub fn owner_of(&self, side: Side) -> Pubkey {
        match side { Side::Long => self.long_owner, Side::Short => self.short_owner }
    }
}

impl Side {
    pub fn seed(&self) -> [u8; 1] {
        match self { Side::Long => [0], Side::Short => [1] }
    }
}

// ---------------------------------------------------------------- accounts

#[derive(Accounts)]
#[instruction(p: MarketParams)]
pub struct InitializeMarket<'info> {
    #[account(mut)]
    pub authority: Signer<'info>,
    #[account(
        init, payer = authority, space = 8 + Market::INIT_SPACE,
        seeds = [b"market", p.token_mint.as_ref(), collateral_mint.key().as_ref()], bump
    )]
    pub market: Account<'info, Market>,
    pub collateral_mint: Account<'info, Mint>,
    #[account(
        init, payer = authority, seeds = [b"vault", market.key().as_ref()], bump,
        token::mint = collateral_mint, token::authority = market
    )]
    pub vault: Account<'info, TokenAccount>,
    /// Creator authorization + fixed collateral mint come from config (see initialize_market).
    #[account(seeds = [b"config"], bump = config.bump, has_one = collateral_mint @ ErrorCode::InvalidParams)]
    pub config: Account<'info, Config>,
    pub token_program: Program<'info, Token>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct InitializeConfig<'info> {
    #[account(mut)]
    pub authority: Signer<'info>,
    #[account(init, payer = authority, space = 8 + Config::INIT_SPACE, seeds = [b"config"], bump)]
    pub config: Account<'info, Config>,
    pub collateral_mint: Account<'info, Mint>,
    /// Only the program upgrade authority can create the config (prevents squatting).
    #[account(constraint = program.programdata_address()? == Some(program_data.key()) @ ErrorCode::Unauthorized)]
    pub program: Program<'info, crate::program::Longtail>,
    #[account(constraint = program_data.upgrade_authority_address == Some(authority.key()) @ ErrorCode::Unauthorized)]
    pub program_data: Account<'info, ProgramData>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct AdminConfig<'info> {
    pub admin: Signer<'info>,
    #[account(mut, seeds = [b"config"], bump = config.bump, has_one = admin @ ErrorCode::Unauthorized)]
    pub config: Account<'info, Config>,
}

#[derive(Accounts)]
#[instruction(side: Side)]
pub struct ListExit<'info> {
    #[account(mut)]
    pub seller: Signer<'info>,
    pub position: Account<'info, Position>,
    #[account(
        init, payer = seller, space = 8 + ExitListing::INIT_SPACE,
        seeds = [b"exit", position.key().as_ref(), side.seed().as_ref()], bump
    )]
    pub listing: Account<'info, ExitListing>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct CancelExit<'info> {
    #[account(mut)]
    pub seller: Signer<'info>,
    #[account(mut, has_one = seller @ ErrorCode::Unauthorized, close = seller)]
    pub listing: Account<'info, ExitListing>,
}

#[derive(Accounts)]
pub struct TakeExit<'info> {
    pub buyer: Signer<'info>,
    pub market: Account<'info, Market>,
    #[account(mut, has_one = market)]
    pub position: Account<'info, Position>,
    #[account(
        mut, close = seller_wallet,
        seeds = [b"exit", position.key().as_ref(), listing.side.seed().as_ref()], bump = listing.bump,
        has_one = position, has_one = market
    )]
    pub listing: Account<'info, ExitListing>,
    /// CHECK: receives the listing rent; must be the listing's seller.
    #[account(mut, address = listing.seller @ ErrorCode::Unauthorized)]
    pub seller_wallet: UncheckedAccount<'info>,
    #[account(
        mut, seeds = [b"user", market.key().as_ref(), listing.seller.as_ref()], bump = seller_user.bump,
        has_one = market
    )]
    pub seller_user: Account<'info, UserAccount>,
    #[account(
        mut, seeds = [b"user", market.key().as_ref(), buyer.key().as_ref()], bump = buyer_user.bump,
        has_one = market
    )]
    pub buyer_user: Account<'info, UserAccount>,
}

#[derive(Accounts)]
pub struct SplitPosition<'info> {
    #[account(mut)]
    pub caller: Signer<'info>,
    #[account(mut)]
    pub market: Account<'info, Market>,
    #[account(mut, has_one = market)]
    pub position: Account<'info, Position>,
    #[account(
        init, payer = caller, space = 8 + Position::INIT_SPACE,
        seeds = [b"position", market.key().as_ref(), &market.position_count.to_le_bytes()], bump
    )]
    pub new_position: Account<'info, Position>,
    #[account(
        mut, seeds = [b"user", market.key().as_ref(), position.long_owner.as_ref()], bump = long_user.bump,
        has_one = market
    )]
    pub long_user: Account<'info, UserAccount>,
    #[account(
        mut, seeds = [b"user", market.key().as_ref(), position.short_owner.as_ref()], bump = short_user.bump,
        has_one = market
    )]
    pub short_user: Account<'info, UserAccount>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct CommitLock<'info> {
    pub owner: Signer<'info>,
    #[account(mut)]
    pub position: Account<'info, Position>,
}

#[derive(Accounts)]
pub struct AdminMarket<'info> {
    pub authority: Signer<'info>,
    #[account(mut, has_one = authority @ ErrorCode::Unauthorized)]
    pub market: Account<'info, Market>,
}

#[derive(Accounts)]
pub struct UpdatePrice<'info> {
    pub oracle_authority: Signer<'info>,
    #[account(mut, has_one = oracle_authority @ ErrorCode::Unauthorized)]
    pub market: Account<'info, Market>,
}

#[derive(Accounts)]
pub struct Deposit<'info> {
    #[account(mut)]
    pub owner: Signer<'info>,
    #[account(has_one = vault)]
    pub market: Account<'info, Market>,
    #[account(
        init_if_needed, payer = owner, space = 8 + UserAccount::INIT_SPACE,
        seeds = [b"user", market.key().as_ref(), owner.key().as_ref()], bump
    )]
    pub user: Account<'info, UserAccount>,
    #[account(mut, token::mint = market.collateral_mint, token::authority = owner)]
    pub owner_token: Account<'info, TokenAccount>,
    #[account(mut)]
    pub vault: Account<'info, TokenAccount>,
    pub token_program: Program<'info, Token>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct Withdraw<'info> {
    pub owner: Signer<'info>,
    #[account(has_one = vault)]
    pub market: Account<'info, Market>,
    #[account(
        mut, seeds = [b"user", market.key().as_ref(), owner.key().as_ref()], bump = user.bump,
        has_one = owner, has_one = market
    )]
    pub user: Account<'info, UserAccount>,
    #[account(mut, token::mint = market.collateral_mint)]
    pub owner_token: Account<'info, TokenAccount>,
    #[account(mut)]
    pub vault: Account<'info, TokenAccount>,
    pub token_program: Program<'info, Token>,
}

#[derive(Accounts)]
#[instruction(nonce: u64)]
pub struct PlaceOrder<'info> {
    #[account(mut)]
    pub owner: Signer<'info>,
    pub market: Account<'info, Market>,
    #[account(
        mut, seeds = [b"user", market.key().as_ref(), owner.key().as_ref()], bump = user.bump,
        has_one = owner, has_one = market
    )]
    pub user: Account<'info, UserAccount>,
    #[account(
        init, payer = owner, space = 8 + Order::INIT_SPACE,
        seeds = [b"order", market.key().as_ref(), owner.key().as_ref(), &nonce.to_le_bytes()], bump
    )]
    pub order: Account<'info, Order>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct CancelOrder<'info> {
    #[account(mut)]
    pub owner: Signer<'info>,
    pub market: Account<'info, Market>,
    #[account(
        mut, seeds = [b"user", market.key().as_ref(), owner.key().as_ref()], bump = user.bump,
        has_one = owner, has_one = market
    )]
    pub user: Account<'info, UserAccount>,
    #[account(mut, close = owner, has_one = owner, has_one = market)]
    pub order: Account<'info, Order>,
}

#[derive(Accounts)]
pub struct FillOrder<'info> {
    #[account(mut)]
    pub taker: Signer<'info>,
    #[account(mut)]
    pub market: Account<'info, Market>,
    #[account(mut, has_one = market)]
    pub order: Account<'info, Order>,
    #[account(
        mut, seeds = [b"user", market.key().as_ref(), order.owner.as_ref()], bump = maker_user.bump,
        has_one = market
    )]
    pub maker_user: Account<'info, UserAccount>,
    #[account(
        mut, seeds = [b"user", market.key().as_ref(), taker.key().as_ref()], bump = taker_user.bump,
        has_one = market
    )]
    pub taker_user: Account<'info, UserAccount>,
    #[account(
        init, payer = taker, space = 8 + Position::INIT_SPACE,
        seeds = [b"position", market.key().as_ref(), &market.position_count.to_le_bytes()], bump
    )]
    pub position: Account<'info, Position>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct SettlePosition<'info> {
    #[account(mut)]
    pub caller: Signer<'info>,
    #[account(mut)]
    pub market: Account<'info, Market>,
    /// Closed on settlement; rent returns to whoever paid it (the taker).
    #[account(mut, has_one = market, close = rent_receiver)]
    pub position: Account<'info, Position>,
    #[account(
        mut, seeds = [b"user", market.key().as_ref(), position.long_owner.as_ref()], bump = long_user.bump,
        has_one = market
    )]
    pub long_user: Account<'info, UserAccount>,
    #[account(
        mut, seeds = [b"user", market.key().as_ref(), position.short_owner.as_ref()], bump = short_user.bump,
        has_one = market
    )]
    pub short_user: Account<'info, UserAccount>,
    /// CHECK: must equal position.rent_payer; only receives lamports.
    #[account(mut, address = position.rent_payer @ ErrorCode::Unauthorized)]
    pub rent_receiver: UncheckedAccount<'info>,
}

// ---------------------------------------------------------------- events & errors

#[event]
pub struct MarketCreated { pub market: Pubkey, pub token_mint: Pubkey }
#[event]
pub struct PauseChanged { pub market: Pubkey, pub paused: bool }
#[event]
pub struct PriceUpdated { pub market: Pubkey, pub price: u64, pub ts: i64, pub conf_bps: u16, pub sources: u8 }
#[event]
pub struct OrderPlaced { pub market: Pubkey, pub order: Pubkey, pub owner: Pubkey, pub side: Side, pub collateral: u64 }
#[event]
pub struct OrderCancelled { pub order: Pubkey, pub refunded: u64 }
#[event]
pub struct PositionOpened {
    pub market: Pubkey, pub position: Pubkey, pub id: u64, pub long_owner: Pubkey,
    pub short_owner: Pubkey, pub collateral_per_side: u64, pub entry_price: u64, pub ts: i64,
}
#[event]
pub struct ExitListed { pub market: Pubkey, pub position: Pubkey, pub side: Side, pub seller: Pubkey, pub min_proceeds: u64 }
#[event]
pub struct ExitTaken {
    pub market: Pubkey, pub position: Pubkey, pub side: Side, pub seller: Pubkey, pub buyer: Pubkey,
    pub price: u64, pub proceeds: u64, pub collateral: u64, pub ts: i64,
}
#[event]
pub struct PositionSplit { pub market: Pubkey, pub position: Pubkey, pub new_position: Pubkey, pub amount: u64 }
#[event]
pub struct LockCommitted { pub market: Pubkey, pub position: Pubkey, pub owner: Pubkey, pub collateral: u64, pub until: i64 }
#[event]
pub struct PositionSettled {
    pub market: Pubkey, pub position: Pubkey, pub id: u64, pub price: u64,
    pub long_payout: u64, pub short_payout: u64,
}

#[error_code]
pub enum ErrorCode {
    #[msg("Invalid market parameters")] InvalidParams,
    #[msg("Unauthorized")] Unauthorized,
    #[msg("Invalid amount")] InvalidAmount,
    #[msg("Invalid price")] InvalidPrice,
    #[msg("Oracle price is stale")] StalePrice,
    #[msg("Market is paused")] MarketPaused,
    #[msg("Insufficient free collateral")] InsufficientFreeCollateral,
    #[msg("Below minimum order size")] BelowMinimum,
    #[msg("Above maximum order size")] AboveMaximum,
    #[msg("Identified developer wallets cannot take short exposure on their own token")] DeveloperShortForbidden,
    #[msg("Fill exceeds remaining order size")] OrderOverfill,
    #[msg("Cannot fill your own order")] SelfMatch,
    #[msg("Limit price not met")] LimitPriceNotMet,
    #[msg("Open interest cap reached")] OpenInterestCap,
    #[msg("Only a counterparty may settle a position that is not exhausted")] NotAuthorizedToSettle,
    #[msg("Oracle silent / market paused not long enough for a refund")] OracleNotAbandoned,
    #[msg("Too many restricted wallets")] TooManyRestricted,
    #[msg("Math overflow")] MathOverflow,
    #[msg("Accounting invariant violated")] AccountingViolation,
    #[msg("Signer does not hold that side of the position")] NotSideOwner,
    #[msg("Long is under a voluntary commitment lock")] LockActive,
    #[msg("Side equity below the transfer minimum (25% of collateral)")] EquityTooLow,
    #[msg("Exit proceeds below the seller's minimum")] ProceedsBelowMinimum,
    #[msg("Exit cost above the buyer's maximum")] CostAboveMaximum,
    #[msg("Invalid lock time")] InvalidLock,
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn spec_example() {
        // 100 USDC per side, 1x, -60% / +60%
        let c = 100_000_000;
        assert_eq!(compute_payouts(c, 1_000_000, 400_000, 10_000).unwrap(), (40_000_000, 160_000_000));
        assert_eq!(compute_payouts(c, 1_000_000, 1_600_000, 10_000).unwrap(), (160_000_000, 40_000_000));
    }
    #[test]
    fn bounded_and_conserving() {
        let c = 123_456_789u64;
        for &lev in &[1u16, 5_000, 10_000, 20_000, 30_000] {
            for &(e, p) in &[(1u64, u64::MAX), (u64::MAX, 1), (7, 3), (3, 7), (1_000, 1_000), (999_999, 1)] {
                let (l, s) = compute_payouts(c, e, p, lev).unwrap();
                assert_eq!(l as u128 + s as u128, 2 * c as u128);
                assert!(l <= 2 * c && s <= 2 * c);
            }
        }
        // 3x, -40% => long fully exhausted
        assert_eq!(compute_payouts(100, 100, 60, 30_000).unwrap(), (0, 200));
    }
    #[test]
    fn stress_scenarios() {
        let c = 100_000_000u64; // 100 test-USDC per side
        let p0 = 1_000_000_000u64;
        // (price multiplier in permille, leverage bps, expected long payout)
        let cases = [
            (100, 10_000, 10_000_000),   // -90% at 1x: long keeps 10
            (100, 20_000, 0),            // -90% at 2x: long exhausted
            (2_000, 10_000, 200_000_000), // +100% at 1x: long capped at 2C
            (6_000, 10_000, 200_000_000), // +500% at 1x: capped, short exhausted
            (6_000, 30_000, 200_000_000), // +500% at 3x
            (1_100, 30_000, 130_000_000), // +10% at 3x
        ];
        for (mult, lev, want) in cases {
            let price = p0 / 1_000 * mult;
            let (l, s) = compute_payouts(c, p0, price, lev).unwrap();
            assert_eq!(l, want, "mult={mult} lev={lev}");
            assert_eq!(l + s, 2 * c);
        }
    }
}
