#!/bin/sh
# Dumps the real pm-AMM and Metaplex programs from devnet for the local tests (needs the Solana CLI).
set -e; cd "$(dirname "$0")"; mkdir -p fixtures
solana program dump -u devnet GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y fixtures/pm_amm.so
solana program dump -u devnet metaqbxxUerdq28cj1RbAWkYQm3ybzjb6a8bt518x1s fixtures/mpl_token_metadata.so
