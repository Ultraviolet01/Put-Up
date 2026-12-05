#!/bin/sh
# Rebuild programs/putup from this checkout and compare it byte for byte with the program on devnet.
# Needs the Solana CLI that ships cargo-build-sbf 4.5.0 (platform-tools v1.57, Solana Rust 1.95.0): the toolchain the deployed build used.
# The 5 Dec 2026 rebuild from a clean checkout gave sha256 a41f82b2f2b0d2129ebb1d33e80bc20e1977c262d038cc925f07f008348df8c0, the same as on chain.
set -e; cd "$(dirname "$0")"
cargo-build-sbf --version
cargo-build-sbf --manifest-path putup/Cargo.toml
sha256sum target/deploy/putup.so
cd ../services/chain && node scripts/verify-onchain.cjs ../../programs/target/deploy/putup.so
