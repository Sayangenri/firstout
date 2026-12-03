#!/usr/bin/env bash
# Spike S6: probe live callback gas limits. Usage: scripts/gas-probe.sh <gasLimit> <burnK>
# Sets gasLimit + burnK on PingReactive, pings once, reports what arrived on Base Sepolia.
set -euo pipefail
cd "$(dirname "$0")/.."
set -a; . ../.env; set +a
GL=$1; K=$2
PINGER=$(jq -r .pinger deployments.json); RC=$(jq -r .pingReactive deployments.json); RCV=$(jq -r .pongReceiver deployments.json)
cast send "$RC" "setGasLimit(uint64)" "$GL" --rpc-url "$LASNA_RPC" --private-key "$DEPLOYER_PRIVATE_KEY" >/dev/null
cast send "$RC" "setBurnK(uint256)" "$K" --rpc-url "$LASNA_RPC" --private-key "$DEPLOYER_PRIVATE_KEY" >/dev/null
LF=$(cast block-number --rpc-url "$LASNA_RPC")
R=$(cast send "$PINGER" "ping()" --rpc-url "$BASE_SEPOLIA_RPC" --private-key "$DEPLOYER_PRIVATE_KEY" --json)
OTX=$(echo "$R" | jq -r .transactionHash); OBLK=$(cast to-dec "$(echo "$R" | jq -r .blockNumber)")
sleep 20
RT=$(cast keccak "Reacted(uint8,uint256,uint256,bool)")
REACT=$(cast logs --from-block "$LF" --address "$RC" "$RT" "$(printf '0x%064x' 0)" "$OTX" --rpc-url "$LASNA_RPC" --json | jq -c '.[0] // empty')
LTX=$(echo "$REACT" | jq -r '.transactionHash // "none"')
REQ=$(echo "$REACT" | jq -r '.data // "" ' | tail -c 2)
RCV_PAD=$(printf '0x%064s' "${RCV#0x}" | tr ' ' 0 | tr A-F a-f)
CB=$(cast logs --from-block "$OBLK" --address "$RCV" --rpc-url "$BASE_SEPOLIA_RPC" --json | jq -c '[.[] | {tx: .transactionHash, t0: .topics[0], data: .data}]')
PX=$(cast logs --from-block "$OBLK" --address "$BASE_SEPOLIA_CALLBACK_PROXY" --rpc-url "$BASE_SEPOLIA_RPC" --json | jq -c --arg r "$RCV_PAD" --arg r2 "${RCV_PAD:26}" '[.[] | select((.topics|index($r)) or (.data|ascii_downcase|contains($r2))) | {tx: .transactionHash, t0: .topics[0], data: (.data[0:202])}]')
echo "gasLimit=$GL k=$K originTx=$OTX lasnaTx=$LTX callbackRequested=$REQ"
echo "receiver logs: $CB"
echo "proxy logs mentioning receiver: $PX"
