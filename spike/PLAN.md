# Phase 0 spike plan

The spike is throwaway code in `spike/`, a self-contained Foundry project. Results go in `spike/RESULTS.md`, with tx hashes and explorer links.
All [VERIFY] items from the brief are already checked against official sources. See the table in `PROGRESS.md`.

## Contracts (≈120 lines total)

| Contract | Chain | Purpose |
|---|---|---|
| `Pinger` | Base Sepolia | `ping()` emits `Ping(uint256 indexed n)`. `fakeRepay(reserve, amount)` emits an event with the **exact Aave `Repay` signature**, for the S5 topic-filter test |
| `PingReactive` | Lasna | `AbstractReactive`, payable constructor. Subscribes to `Ping` on Pinger, and to `Repay` with topic1 = `RESERVE_A`. `react()` requests a callback `pong(address(0), n, originBlock, originTx)` through `SYSTEM.requestCallbackV_1_0`. It emits `Reacted(kind, originTx)` and never reverts. Has an owner-only `setReceiver` and `setGasLimit`, and a public `coverDebt()` |
| `PongReceiver` | Base Sepolia | `AbstractCallback(proxy, reactive)`. `pong(address rvm, …)` is guarded by `onlyServiceProvider` and `onlyCallbackSender(rvm)`, and emits `Pong(n, rvm, originBlock, originTx, block.timestamp)`. `burn(address rvm, uint256 k)` runs k mock "agent exits" (ERC-20 transferFrom + burn + transfer) to size S6 gas |

The deployment order follows the official docs: Pinger → PingReactive (with the Pinger address) → PongReceiver (with the proxy and reactive addresses) → `setReceiver` → fund both.

## Prerequisite (needs you)

You need one **testnet-only** deployer key in `.env` (`DEPLOYER_PRIVATE_KEY`) holding **≥ 0.6 Base Sepolia ETH**: about 0.5 for the faucet (→ 50 lREACT) and 0.1 for gas and the callback deposit. Either fund a fresh wallet that I generate with `cast wallet new` (the key goes only into the git-ignored `.env`), or put your own testnet key into `.env` yourself.

## Exact commands

```bash
# --- setup ---
cd "/Users/sayangenri/Desktop/first out/spike"
forge init --no-git --force .
forge install --no-git Reactive-Network/reactive-lib-omni@3ade0dc
forge install --no-git OpenZeppelin/openzeppelin-contracts@v5.1.0
echo '@reactive/=lib/reactive-lib-omni/' > remappings.txt
echo '@openzeppelin/=lib/openzeppelin-contracts/' >> remappings.txt
# foundry.toml: solc = "0.8.29", evm_version = "cancun"
set -a; source ../.env; set +a
DEPLOYER=$(cast wallet address --private-key $DEPLOYER_PRIVATE_KEY)

# --- S1: compile + static check ---
forge build
# + the Reactive MCP check_rc_source on PingReactive.sol / PongReceiver.sol (via curl JSON-RPC)

# --- S2: proxy sanity (already confirmed in docs; record on-chain proof) ---
cast code $BASE_SEPOLIA_CALLBACK_PROXY --rpc-url $BASE_SEPOLIA_RPC | head -c 20
for f in _gasPriceCoeffPer1000 _extraGas _maxChargeGas; do cast call $BASE_SEPOLIA_CALLBACK_PROXY "$f()(uint256)" --rpc-url $BASE_SEPOLIA_RPC; done

# --- S3: funding ---
cast send $LASNA_FAUCET_ON_BASE_SEPOLIA "request(address)" $DEPLOYER --value 0.5ether --rpc-url $BASE_SEPOLIA_RPC --private-key $DEPLOYER_PRIVATE_KEY
cast balance $DEPLOYER --rpc-url $LASNA_RPC --ether          # expect ~50 lREACT

# --- S4: deploy + live ping loop ---
PINGER=$(forge create src/Pinger.sol:Pinger --broadcast --rpc-url $BASE_SEPOLIA_RPC --private-key $DEPLOYER_PRIVATE_KEY --json | jq -r .deployedTo)
RC=$(forge create src/PingReactive.sol:PingReactive --broadcast --rpc-url $LASNA_RPC --private-key $DEPLOYER_PRIVATE_KEY --value 2ether \
      --constructor-args 84532 $PINGER $RESERVE_A --json | jq -r .deployedTo)
RCV=$(forge create src/PongReceiver.sol:PongReceiver --broadcast --rpc-url $BASE_SEPOLIA_RPC --private-key $DEPLOYER_PRIVATE_KEY \
      --constructor-args $BASE_SEPOLIA_CALLBACK_PROXY $RC --json | jq -r .deployedTo)
cast send $RC "setReceiver(address)" $RCV --rpc-url $LASNA_RPC --private-key $DEPLOYER_PRIVATE_KEY
cast send $BASE_SEPOLIA_CALLBACK_PROXY "depositTo(address)" $RCV --value 0.02ether --rpc-url $BASE_SEPOLIA_RPC --private-key $DEPLOYER_PRIVATE_KEY
cast call $SYSTEM_CONTRACT "debt(address)(uint256)" $RC --rpc-url $LASNA_RPC                        # S3 pass: 0
cast call $BASE_SEPOLIA_CALLBACK_PROXY "debt(address)(uint256)" $RCV --rpc-url $BASE_SEPOLIA_RPC    # S3 pass: 0
node scripts/ping-loop.mjs 5    # sends ping() x5; per ping finds: origin tx → Lasna tx (Reacted log) → Base tx (Pong log)
# For each run, record the 3 hashes plus latency = callbackBlock.timestamp − originBlock.timestamp,
# and also wall-clock ms from polling (Base Sepolia has 200 ms blocks, but timestamp granularity may be 1 s; recorded as a finding).
# Negative test: call pong() directly from the EOA → expect NotAuthorized. A second reactive contract → CallbackNotAuthorized.
# Confirm Pong.rvm == RC (first argument overwritten).
# Explain one Lasna tx with MCP trace_reactive_tx, and record debt status with get_rc_health.

# --- S5: topic filtering ---
# MCP validate_subscription for (84532, PINGER, keccak("Repay(address,address,address,uint256,bool)"), RESERVE_A, *, *)
cast send $PINGER "fakeRepay(address,uint256)" $RESERVE_A 100 --rpc-url $BASE_SEPOLIA_RPC --private-key $DEPLOYER_PRIVATE_KEY   # should react
cast send $PINGER "fakeRepay(address,uint256)" $RESERVE_B 100 --rpc-url $BASE_SEPOLIA_RPC --private-key $DEPLOYER_PRIVATE_KEY   # should NOT
# Check each with MCP trace_origin_event (one react for A, no react for B)

# --- S6: callback gas ---
forge test --gas-report                       # burn(k) for k = 1, 5, 10 → gas/agent
# live: setGasLimit 99_999 (expect ignored), 100_000 (expect InsufficientGas, since the proxy withholds 80k+50k),
#       then sized limit → burn(10) succeeds. Read results from getCallbacks(reactiveTx) on the system contract.

# --- S7: real Aave (read-only; done) ---
cast call 0xba50Cd2A20f6DA35D788639E581bca8d0B5d4D5f "balanceOf(address)(uint256)" 0x10F1A9D11CDf50041f3f8cB7191CBE2f31750ACC --rpc-url $BASE_SEPOLIA_RPC
```

## Already answered by reading (to be re-recorded in RESULTS.md)
- **S7 is no-go**: ~64.6M USDC cash, ~10% utilization, no borrow cap. Freezing it would take about $78M of collateral.
- **S6 floor**: the minimum is 100,000 per the docs, and the proxy withholds 130,000 (80k + 50k), so a tiny callback needs at least ~150k. The batched number will come from the measurement.

## Gate
S1–S6 pass, and you've read `spike/RESULTS.md`. If S4 fails, I stop and report.
