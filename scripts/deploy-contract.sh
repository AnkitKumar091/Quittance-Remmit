#!/usr/bin/env bash
# Builds and deploys invoice_settlement to Stellar testnet with the Stellar CLI.
# Usage: ./scripts/deploy-contract.sh [identity-name]
set -euo pipefail

IDENTITY="${1:-quittance-deployer}"
NETWORK="testnet"
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
WASM="$ROOT/contracts/target/wasm32v1-none/release/invoice_settlement.wasm"

command -v stellar >/dev/null || { echo "Stellar CLI not found: https://developers.stellar.org/docs/tools/cli/install-cli" >&2; exit 1; }

if ! stellar keys address "$IDENTITY" >/dev/null 2>&1; then
  echo "Creating and funding testnet identity '$IDENTITY'…"
  stellar keys generate "$IDENTITY" --network "$NETWORK" --fund
fi

echo "Building contract…"
cargo build --manifest-path "$ROOT/contracts/Cargo.toml" --target wasm32v1-none --release
stellar contract optimize --wasm "$WASM" >/dev/null 2>&1 && WASM="${WASM%.wasm}.optimized.wasm" || true

echo "Deploying $WASM…"
CONTRACT_ID="$(stellar contract deploy --wasm "$WASM" --source-account "$IDENTITY" --network "$NETWORK")"

echo
echo "Deployed invoice_settlement: $CONTRACT_ID"
echo "Set this in apps/api/.env:"
echo "  SETTLEMENT_CONTRACT_ID=$CONTRACT_ID"
echo "Explorer: https://stellar.expert/explorer/testnet/contract/$CONTRACT_ID"
