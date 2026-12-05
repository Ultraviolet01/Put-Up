//! Binary fixed-product market maker (FPMM) for Put Up.
//!
//! Integer-only (no floats), so the same code can run inside a Solana program.
//! Amounts are collateral base units (USDC has 6 decimals).
//!
//! The pool holds `yes` and `no` outcome-token reserves and keeps `yes * no`
//! from ever falling. The price of a side is the *other* side's share of the
//! pool. All rounding goes in the pool's favour.

/// Largest reserve or trade size accepted. Keeps every intermediate
/// product below `u128::MAX`.
pub const MAX_AMOUNT: u128 = 1 << 60;

/// Price scale: prices are returned in parts per million.
pub const PPM: u128 = 1_000_000;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Side {
    Yes,
    No,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Error {
    ZeroAmount,
    TooLarge,
    EmptyPool,
    /// The pool cannot pay out that much.
    InsufficientLiquidity,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Pool {
    pub yes: u128,
    pub no: u128,
}

impl Pool {
    /// A new pool seeded with `liquidity` of each outcome token (50% / 50%).
    pub fn new(liquidity: u128) -> Result<Pool, Error> {
        if liquidity == 0 {
            return Err(Error::ZeroAmount);
        }
        if liquidity > MAX_AMOUNT {
            return Err(Error::TooLarge);
        }
        Ok(Pool {
            yes: liquidity,
            no: liquidity,
        })
    }

    /// The invariant `yes * no`.
    pub fn k(&self) -> u128 {
        self.yes * self.no
    }

    fn split(&self, side: Side) -> (u128, u128) {
        match side {
            Side::Yes => (self.yes, self.no),
            Side::No => (self.no, self.yes),
        }
    }

    fn join(side: Side, mine: u128, other: u128) -> Pool {
        match side {
            Side::Yes => Pool {
                yes: mine,
                no: other,
            },
            Side::No => Pool {
                yes: other,
                no: mine,
            },
        }
    }

    /// Price of `side` in parts per million (rounded down).
    pub fn price_ppm(&self, side: Side) -> Result<u128, Error> {
        let total = self.yes + self.no;
        if total == 0 {
            return Err(Error::EmptyPool);
        }
        let (_, other) = self.split(side);
        Ok(other * PPM / total)
    }

    /// Spend `amount` collateral on `side`. Returns the shares received and the new pool.
    pub fn buy(&self, side: Side, amount: u128) -> Result<(u128, Pool), Error> {
        if amount == 0 {
            return Err(Error::ZeroAmount);
        }
        if amount > MAX_AMOUNT {
            return Err(Error::TooLarge);
        }
        let (mine, other) = self.split(side);
        if mine == 0 || other == 0 {
            return Err(Error::EmptyPool);
        }
        let new_other = other + amount;
        if new_other > MAX_AMOUNT {
            return Err(Error::TooLarge);
        }
        let new_mine = self.k().div_ceil(new_other);
        let shares = mine + amount - new_mine;
        Ok((shares, Pool::join(side, new_mine, new_other)))
    }

    /// Sell `shares` of `side` back to the pool. Returns the collateral paid out and the new pool.
    pub fn sell(&self, side: Side, shares: u128) -> Result<(u128, Pool), Error> {
        if shares == 0 {
            return Err(Error::ZeroAmount);
        }
        if shares > MAX_AMOUNT {
            return Err(Error::TooLarge);
        }
        let (mine, other) = self.split(side);
        if mine == 0 || other == 0 {
            return Err(Error::EmptyPool);
        }
        // Solve (mine + s - x) * (other - x) = k for the payout x:
        //   x = (S - sqrt(S^2 - 4*s*other)) / 2,  S = mine + s + other
        let s_total = mine + shares + other;
        let disc = s_total * s_total - 4 * shares * other;
        let root = isqrt_ceil(disc); // ceil, so the payout rounds down
        let amount = (s_total - root) / 2;
        if amount >= other {
            return Err(Error::InsufficientLiquidity);
        }
        Ok((
            amount,
            Pool::join(side, mine + shares - amount, other - amount),
        ))
    }
}

fn isqrt_floor(n: u128) -> u128 {
    if n < 2 {
        return n;
    }
    let mut x = n;
    let mut y = x.div_ceil(2);
    while y < x {
        x = y;
        y = (x + n / x) / 2;
    }
    x
}

fn isqrt_ceil(n: u128) -> u128 {
    let r = isqrt_floor(n);
    if r * r < n {
        r + 1
    } else {
        r
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn new_pool_is_fifty_fifty() {
        let p = Pool::new(1_000).unwrap();
        assert_eq!(p.price_ppm(Side::Yes).unwrap(), 500_000);
        assert_eq!(p.price_ppm(Side::No).unwrap(), 500_000);
    }

    #[test]
    fn buy_known_values() {
        // 1000/1000 pool, spend 100 on YES: other = 1100, mine = ceil(1_000_000/1100) = 910.
        let (shares, pool) = Pool::new(1_000).unwrap().buy(Side::Yes, 100).unwrap();
        assert_eq!(shares, 190);
        assert_eq!(
            pool,
            Pool {
                yes: 910,
                no: 1_100
            }
        );
    }

    #[test]
    fn buying_moves_price_towards_that_side() {
        let p = Pool::new(10_000).unwrap();
        let (_, after) = p.buy(Side::Yes, 2_000).unwrap();
        assert!(after.price_ppm(Side::Yes).unwrap() > 500_000);
        assert!(after.price_ppm(Side::No).unwrap() < 500_000);
    }

    #[test]
    fn prices_sum_to_one_within_rounding() {
        let (_, p) = Pool::new(7_777).unwrap().buy(Side::No, 1_234).unwrap();
        let sum = p.price_ppm(Side::Yes).unwrap() + p.price_ppm(Side::No).unwrap();
        assert!(sum == PPM || sum == PPM - 1);
    }

    #[test]
    fn round_trip_never_profits() {
        let p = Pool::new(50_000).unwrap();
        for amount in [1u128, 7, 100, 999, 25_000] {
            for side in [Side::Yes, Side::No] {
                let (shares, after_buy) = p.buy(side, amount).unwrap();
                let (back, _) = after_buy.sell(side, shares).unwrap();
                assert!(back <= amount, "profited: spent {amount}, got {back}");
            }
        }
    }

    #[test]
    fn rejects_zero_and_oversize() {
        let p = Pool::new(1_000).unwrap();
        assert_eq!(p.buy(Side::Yes, 0), Err(Error::ZeroAmount));
        assert_eq!(p.sell(Side::No, 0), Err(Error::ZeroAmount));
        assert_eq!(p.buy(Side::Yes, MAX_AMOUNT + 1), Err(Error::TooLarge));
        assert_eq!(Pool::new(0), Err(Error::ZeroAmount));
    }

    /// Random trades must never lower `k` and never leave a side empty.
    #[test]
    fn invariant_holds_under_random_trades() {
        let mut seed: u64 = 0x9E37_79B9_7F4A_7C15;
        let mut next = move || {
            seed ^= seed << 13;
            seed ^= seed >> 7;
            seed ^= seed << 17;
            seed
        };
        let mut pool = Pool::new(1_000_000).unwrap();
        let mut held_yes: u128 = 0;
        let mut held_no: u128 = 0;
        for _ in 0..20_000 {
            let k_before = pool.k();
            let side = if next() % 2 == 0 { Side::Yes } else { Side::No };
            let amount = (next() % 50_000) as u128 + 1;
            if next() % 3 == 0 {
                let held = match side {
                    Side::Yes => &mut held_yes,
                    Side::No => &mut held_no,
                };
                let sell = (*held).min(amount);
                if sell > 0 {
                    if let Ok((_, np)) = pool.sell(side, sell) {
                        *held -= sell;
                        pool = np;
                    }
                }
            } else if let Ok((shares, np)) = pool.buy(side, amount) {
                match side {
                    Side::Yes => held_yes += shares,
                    Side::No => held_no += shares,
                }
                pool = np;
            }
            assert!(pool.k() >= k_before, "k fell: {} -> {}", k_before, pool.k());
            assert!(pool.yes > 0 && pool.no > 0);
        }
    }

    #[test]
    fn isqrt_is_exact() {
        for n in [0u128, 1, 2, 3, 4, 15, 16, 17, 1 << 100, (1 << 100) + 1] {
            let f = isqrt_floor(n);
            assert!(f * f <= n && (f + 1) * (f + 1) > n);
            let c = isqrt_ceil(n);
            assert!(c * c >= n && (c == 0 || (c - 1) * (c - 1) < n));
        }
    }
}
