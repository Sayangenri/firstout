# FirstOut: Architecture

This page describes what is deployed (v2). Addresses are in [`deployments/`](../deployments). The product view is in [FIRSTOUT_DOCS.md](FIRSTOUT_DOCS.md).

## 1. Components

| Contract | Chain | Role | Upgradeable / admin |
|---|---|---|---|
| `DemoUSDC` | Base Sepolia | 6-decimal demo stablecoin; `faucet()` gives 10,000 per address per hour | No / none |
| `DemoAToken` | Base Sepolia | Transferable receipt token. **Holds the underlying**, so `USDC.balanceOf(aToken)` = available cash (as in Aave) | No / the pool only |
| `DemoPool` | Base Sepolia | Single-reserve pool with **Aave V3 function and event signatures**. Borrowing is limited to `DEMO_BORROWER`, with no collateral and no interest | No / `DEFAULT_ADMIN_ROLE` grants `DEMO_BORROWER` |
| `ExitAgent` | Base Sepolia | Per-lender EIP-1167 clone. Pulls approved aUSDC and calls `pool.withdraw(asset, amt, owner)` | **No / none** |
| `ExitAgentFactory` | Base Sepolia | Deploys one agent per (owner, pool, asset); emits the registry events | No / one-time `setRouter` by the deployer |
| `FirstOutRouter` | Base Sepolia | The only callback receiver. Authenticates the proxy and the Reactive identity, then calls each agent in try/catch | No / none (sender and proxy are immutable) |
| `FirstOutReactive` | Reactive Lasna | Subscriptions, agent registry, agent selection, one callback per cash-in | No / owner: router, batch cap, gas limit, pause, `withdrawFunds` |

Off-chain, read-only except the demo actions:
- **`server/`** holds the `DEMO_BORROWER` key server-side for the demo buttons, and runs the read-only indexer (`/api/trace/:tx`).
- **`web/`** is the user interface. Users sign their own transactions.
- **`scripts/`** has health, seed and live-loop.

None of these sit in the exit path: an exit needs only the pool event, the Reactive network and the contracts.

## 2. Deployment order

The Router needs the Reactive address (an immutable callback sender), and the Reactive contract needs the Base addresses. So deployment has four steps (`script/Deploy.s.sol`):

1. **Base:** `DemoUSDC`, `DemoPool` (which deploys `DemoAToken`), `ExitAgentFactory` (which deploys the `ExitAgent` implementation).
2. **Lasna:** `FirstOutReactive(84532, pool, usdc, factory)`, funded with lREACT. Its constructor subscribes.
3. **Base:** `FirstOutRouter(proxy, reactive, factory)`; `factory.setRouter(router)`; `pool.grantRole(DEMO_BORROWER, demoBorrower)`; `proxy.depositTo(router)`.
4. **Lasna:** `reactive.setRouter(router)`; `SYSTEM.depositTo(reactive)` to fund reserves.

## 3. Subscriptions (all origin chain 84532)

Created in the `FirstOutReactive` constructor through `SYSTEM.subscribe(chainId, contract, t0, t1, t2, t3)`. `*` is `REACTIVE_IGNORE`.

| # | Contract | topic0 (event) | topic1 | topic2 | topic3 | Why |
|---|---|---|---|---|---|---|
| 1 | DemoPool | `0xa534c8db…4051` `Repay(address,address,address,uint256,bool)` | **USDC reserve** | * | * | Cash returns |
| 2 | DemoPool | `0x2b627736…ba61` `Supply(address,address,address,uint256,uint16)` | **USDC reserve** | * | * | Cash arrives |
| 3 | ExitAgentFactory | `0x510e3082…4a05` `AgentArmed(address,address,address,address,uint256,uint64)` | * | * | **pool** | Registry: new agent for our pool |
| 4 | ExitAgentFactory | `0x2fd1721c…0e07` `AgentUpdated(address,uint256,uint64,bool)` | * | * | * | Registry: rules or re-arm |
| 5 | ExitAgentFactory | `0x61fec72c…c10f` `AgentDisarmed(address)` | * | * | * | Registry: disarm |

The network filters before `react()` runs, so a `Repay` on another reserve is never delivered and costs nothing. This was proven live with MCP `trace_origin_event` (`FILTER_MISMATCH`, [spike S5](../spike/RESULTS.md#s5-topic-filtering)).

## 4. Event and topic reference

| Contract | Event | topic0 | Indexed | Data |
|---|---|---|---|---|
| DemoPool | `Supply` | `0x2b627736bca15cd5381dcf80b0bf11fd197d01a037c52b927a881a10fb73ba61` | reserve, onBehalfOf, referralCode | user, amount |
| DemoPool | `Withdraw` | `0x3115d1449a7b732c986cba18244e897a450f61e1bb8d589cd2e69e6c8924f9f7` | reserve, user, to | amount |
| DemoPool | `Borrow` | `0xb3d084820fb1a9decffb176436bd02558d15fac9b0ddfed8c465bc7359d7dce0` | reserve, onBehalfOf, referralCode | user, amount, interestRateMode, borrowRate |
| DemoPool | `Repay` | `0xa534c8dbe71f871f9f3530e97a74601fea17b426cae02e1c5aee42c96c784051` | reserve, user, repayer | amount, useATokens |
| ExitAgentFactory | `AgentArmed` | `0x510e3082086e5421de94f7deb35cc0b595892c1489a4b526ad7b5d0d19384a05` | agent, owner, pool | asset, minChunk, expiry |
| ExitAgentFactory | `AgentUpdated` | `0x2fd1721c5724eb89745f54e8b224aec7fec91d166ee3d08fc60a51628fd60e07` | agent | minChunk, expiry, active |
| ExitAgentFactory | `AgentDisarmed` | `0x61fec72c98594cfe91ffcd4f897597067747fbcb7dc85da06dc3ce2d2773c10f` | agent | none |
| FirstOutReactive | `Dispatched` | `0x6208d942a074789fd39fa910e30f5575d88a57e8ec4a02f30e8d94228cc07835` | originTx (uint256) | agentCount, amount, requested |
| FirstOutReactive | `NoEligibleAgents` | `0x9621d133c4a7f3900218b32ec85b7ee567c77c77d6952b1cf3ed48787e847545` | originTx | amount |
| FirstOutReactive | `RegistryUpdated` | `0xf4be4bf0b7e4d730e007ad753abbc2390efb8c1ca78c7d22083bf74885498c33` | agent | minChunk, expiry, active |
| FirstOutRouter | `Batch` | `0x50f0cdfcd1bb017df93b76a2d8c133de9e783f06a83734033b69bc716c68ea06` | originTx | originBlock, agents |
| FirstOutRouter | `ExitAttempt` | `0x4d9c5c848b73933fc544d18b24cd4e660eadfa55caa191f539fb4c466716db82` | agent, originTx | success, reason, exited |
| ExitAgent | `Exited` | `0x299369705bdf4a30c0b31d452b549b9733f7e49c21726e969cf7f30b54e41589` | owner, originTx | amount, originBlock, blockNumber, timestamp |
| ExitAgent | `Skipped` | `0x50e81a2b467156b7c9044ac9ac481055cb0283b3334996af1ca2ab3522eaff60` | reason (0 Disarmed, 1 Expired, 2 Cooldown, 3 BelowThreshold, 4 BelowMinChunk), originTx | none |

DemoPool's four topics and four function selectors (`supply 0x617ba037`, `withdraw 0x69328dec`, `borrow 0xa415bcad`, `repay 0x573ade81`) were checked against the **live Aave V3 Pool on Base Sepolia**: the selectors appear in its implementation bytecode and the topics appear in its logs. They're pinned by `test_parity_*` in `test/DemoPool.t.sol`.

**Correlation key.** `originTx` (the hash of the Base origin transaction) travels through every hop: `Dispatched` (Lasna) → `Batch` / `ExitAttempt` (Router) → `Exited` / `Skipped` (agent). The indexer (`server/src/indexer.ts`) and `scripts/live-loop.ts` follow one refill by that key. Reactive's `getCallbacks(reactiveTx)` returned empty on Lasna during testing, so we don't rely on it.

## 5. `react()` logic

```
react(LogRecord log)                                   // onlySystem
  if log.chainId != 84532                → Ignored(1), return
  key = keccak(txHash, logIndex); if seen → Ignored(2), return; seen[key] = true
  if emitter == pool:
     require opCode == 4, topic1 == USDC, data.length == 64        else Ignored
     amount = Repay ? data[0:32] : Supply ? data[32:64]            (raw words, never abi.decode into bool/address)
     if paused or router == 0            → Ignored(6), return
     agents = select(amount)             // active && expiry > now && minChunk <= amount; ≤ batchCap; ≤ MAX_SCAN=100 scanned
     if none                             → NoEligibleAgents(originTx, amount), return
     try SYSTEM.requestCallbackV_1_0({84532, router, callbackGasLimit, execute(address(0), agents, blockNumber, txHash)})
     Dispatched(originTx, n, amount, requested)
  elif emitter == factory:
     AgentArmed (opCode 4, topic3 == pool, asset == USDC) → upsert(agent, minChunk, expiry, active = true)
     AgentUpdated (known agents only)                      → upsert(...)
     AgentDisarmed (known agents only)                     → active = false
  else Ignored
```

**Fairness (round-robin).** Selection starts at `cursor`. If the whole registry fit in the scan, the cursor moves by **one**, so a different agent leads the next batch. Otherwise it resumes right after the last agent scanned. Order inside a batch decides who reaches the refill first.

v1 lacked the "+1 when everything fits" rule, and live runs showed one lender taking 24/24 refills. The fix is covered by `test_select_rotatesLeadWhenAllAgentsFit`. Live v2 runs split 12/12.

**Never revert.** A reverting `react()` is still billed. All decoding uses raw `uint256` words. `abi.decode` into `bool`, `address` or `uint64` reverts on dirty bits, a case the fuzz test `testFuzz_dirtyWordsNeverRevert` caught. The callback request is wrapped in try/catch, and unknown logs fall through.

## 6. Callback payload

```
selector  execute(address,address[],uint256,bytes32) = 0xcec6dbe5
args      (address rvmId, address[] agents, uint256 originBlock, bytes32 originTx)
```

- The Reactive contract encodes `rvmId = address(0)`. The network **overwrites the first 160 bits of the first argument** with the requesting contract's address (`FirstOutReactive`).
- `FirstOutRouter.execute` is guarded by `onlyServiceProvider` (`msg.sender == 0x476F…3585`, the official Omni callback proxy for Base Sepolia) and `onlyCallbackSender(rvmId)` (`rvmId == FirstOutReactive`). Both are immutable.
- Configuration: `CallbackConfiguration_V_1_0 { chainId: 84532, recipient: router, gasLimit: 1_500_000, payload }`.

## 7. Gas numbers

| What | Gas | Source |
|---|---|---|
| Minimum callback gas limit (lower requests are ignored) | 100,000 | Reactive docs; confirmed live (99,999 was ignored) |
| Proxy overhead withheld before the target runs | 130,000 (`_extraGas` 80k + `_maxChargeGas` 50k) + ~25k intrinsic | `cast call` on the proxy; MCP `trace_reactive_tx` |
| `Router.execute`, cold storage (`vm.cool`), 1 / 5 / 10 agents | 151k / 545k / **1.03M** | `test/GasProbe.t.sol` (after packing ExitAgent storage; 1.26M before) |
| Live `Router.execute` callbacks (2 agents, 1 exits, 1 skips) | 204,947 – 238,921 gas used | [EVIDENCE.md](../EVIDENCE.md) |
| **Callback gas limit (default, owner-settable)** | **1,500,000**: covers 10 agents (≈1.03M + 0.155M) with ~0.3M headroom; 1.5M was confirmed accepted live | spike S6 |
| Reactive tx gas cap (Lasna) | 900,000 | Reactive docs. `react()` measures 302k–550k in tests, inflated by the mock writing the payload to storage; the real system contract emits an event |
| Live reactive tx (Repay, 2 agents, 1 callback requested) | ~120.6k gas used (whole tx) | `cast receipt` on Lasna, runs #4 and #12 |

**Costs observed on testnet.** About 0.016–0.025 lREACT per reaction on Lasna. The fee is `price × (gas used + 100k _extraGas)`; MCP `estimate_cost` reports ~0.016. About 1.5e-6 ETH per callback on Base Sepolia. Callback fees are charged on gas **used**, so a generous limit costs nothing extra.

## 8. Timing

Base Sepolia makes a block every **200 ms** (measured: 1,000 blocks in 200 s), but block **timestamps are whole seconds**. So latency is reported two ways:
- `callback.timestamp − origin.timestamp`: p50 1 s, p95 2 s;
- `(callback.block − origin.block) × 0.2 s`: p50 1.0 s, p95 1.4 s.

Following the buildathon guidance, cooldowns and expiry use `block.timestamp`, not block counts.

## 9. Off-chain pieces

| Piece | Path | Notes |
|---|---|---|
| Demo server | `server/src/index.ts` | `POST /api/{freeze,repay,race,reset}` with 1 action per 20 s per IP, a 5 s global cooldown, and a nonce mutex. `GET /api/{pool,trace/:tx,recent,evidence,health}`. Serves `web/dist` |
| Agent activity | `server/src/indexer.ts` | A background poller records every pool `Repay`/`Supply` since deployment. `GET /api/agent/:agent/activity` follows one agent through each refill (repay detected → callback submitted → callback delivered → exit attempted → withdrawn or skipped with its on-chain reason, plus its position in the batch and the pool cash at callback time) and reads its Lasna registry entry and its position for the next refill. `/position?agent=0x…` shows it for any agent |
| Analytics | `server/src/analytics.ts` | Read-only indexer of every pool (Supply/Withdraw/Borrow/Repay), factory (AgentArmed/Updated/Disarmed), router (Batch/ExitAttempt) and agent (Skipped) event since the pool was created. It re-scans a 600-block overlap with (tx, logIndex) dedupe, because the load-balanced public RPC can omit the newest logs. `GET /api/analytics` powers the **Analytics** page: agents created and armed, lifetime supplied/borrowed/repaid/withdrawn (and how much via FirstOut), per-agent wins, exits and skip reasons, the pipeline, latency, and funding |
| Indexer | `server/src/indexer.ts` | Base receipt → Router `Batch` by `originTx` (within 200 blocks, the sepolia.base.org `eth_getLogs` cap) and Lasna `Dispatched` / `NoEligibleAgents` by `originTx`; decodes `ExitAttempt`, `Exited` and `Skipped` |
| Web | `web/` | Vite, React and wagmi with the injected connector. Imports only `deployments/*.json` and `shared/abi.ts` |
| Health | `scripts/health.ts` | Debt, reserves and balance on both sides; MCP `get_rc_health` |
| Evidence | `scripts/live-loop.ts` | N × (freeze → repay → exit); writes `evidence/runs.jsonl` and `EVIDENCE.md` |
