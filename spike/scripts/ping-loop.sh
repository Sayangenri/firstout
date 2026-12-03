#!/usr/bin/env bash
# Spike S4: live Ping (Base Sepolia) -> react (Lasna) -> Pong callback (Base Sepolia) loop.
# Usage: scripts/ping-loop.sh <runs>   (run from spike/, needs ../.env and deployments.json)
# Output: one TSV line per run to stdout and results/ping-runs.tsv
set -euo pipefail
cd "$(dirname "$0")/.."
set -a; . ../.env; set +a
RUNS=${1:-5}
PINGER=$(jq -r .pinger deployments.json)
RC=$(jq -r .pingReactive deployments.json)
RCV=$(jq -r .pongReceiver deployments.json)
PONG_T0=$(cast keccak "Pong(uint256,address,uint256,uint256,uint256)")
REACTED_T0=$(cast keccak "Reacted(uint8,uint256,uint256,bool)")
now_ms() { node -e 'process.stdout.write(String(Date.now()))'; }
mkdir -p results
OUT=results/ping-runs.tsv
[ -f "$OUT" ] || printf 'n\torigin_tx\torigin_block\torigin_ts\tlasna_tx\tlasna_block\tlasna_ts\tcallback_tx\tcallback_block\tcallback_ts\tlatency_s\twall_ms\trvm_ok\n' > "$OUT"

for _ in $(seq 1 "$RUNS"); do
  LASNA_FROM=$(cast block-number --rpc-url "$LASNA_RPC")
  T0=$(now_ms)
  R=$(cast send "$PINGER" "ping()" --rpc-url "$BASE_SEPOLIA_RPC" --private-key "$DEPLOYER_PRIVATE_KEY" --json)
  T_INCL=$(now_ms)
  OTX=$(echo "$R" | jq -r .transactionHash)
  OBLK=$(cast to-dec "$(echo "$R" | jq -r .blockNumber)")
  N=$(cast call "$PINGER" "count()(uint256)" --rpc-url "$BASE_SEPOLIA_RPC" | awk '{print $1}')
  OTS=$(cast block "$OBLK" -f timestamp --rpc-url "$BASE_SEPOLIA_RPC")
  NTOPIC=$(printf '0x%064x' "$N")

  # Wait for the Pong callback on Base Sepolia (topic1 = n)
  CB=""
  for _i in $(seq 1 240); do
    CB=$(cast logs --from-block "$OBLK" --address "$RCV" "$PONG_T0" "$NTOPIC" --rpc-url "$BASE_SEPOLIA_RPC" --json 2>/dev/null | jq -c '.[0] // empty')
    [ -n "$CB" ] && break
    sleep 0.25
  done
  T1=$(now_ms)
  if [ -z "$CB" ]; then echo "run n=$N: NO CALLBACK within 60s (origin $OTX)"; continue; fi
  CTX=$(echo "$CB" | jq -r .transactionHash)
  CBLK=$(cast to-dec "$(echo "$CB" | jq -r .blockNumber)")
  CTS=$(cast block "$CBLK" -f timestamp --rpc-url "$BASE_SEPOLIA_RPC")
  RVM="0x$(echo "$CB" | jq -r '.topics[2]' | tail -c 41)"
  RVM_OK=$([ "$(echo "$RVM" | tr A-F a-f)" = "$(echo "$RC" | tr A-F a-f)" ] && echo yes || echo NO)

  # Find the Lasna reactive tx (Reacted kind=0, originTx = topic2)
  LTX=""; LBLK=""; LTS=""
  for _i in $(seq 1 40); do
    L=$(cast logs --from-block "$LASNA_FROM" --address "$RC" "$REACTED_T0" "$(printf '0x%064x' 0)" "$OTX" --rpc-url "$LASNA_RPC" --json 2>/dev/null | jq -c '.[0] // empty')
    if [ -n "$L" ]; then
      LTX=$(echo "$L" | jq -r .transactionHash); LBLK=$(cast to-dec "$(echo "$L" | jq -r .blockNumber)")
      LTS=$(cast block "$LBLK" -f timestamp --rpc-url "$LASNA_RPC"); break
    fi
    sleep 0.5
  done

  LAT=$((CTS - OTS))
  WALL=$((T1 - T_INCL))
  LINE=$(printf '%s\t%s\t%s\t%s\t%s\t%s\t%s\t%s\t%s\t%s\t%s\t%s\t%s' "$N" "$OTX" "$OBLK" "$OTS" "$LTX" "$LBLK" "$LTS" "$CTX" "$CBLK" "$CTS" "$LAT" "$WALL" "$RVM_OK")
  echo "$LINE" | tee -a "$OUT"
  sleep 2
done
