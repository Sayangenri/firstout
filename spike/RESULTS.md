# Phase 0 spike results

Run on 2026-12-03 on Base Sepolia (84532) and Reactive Lasna (5318007).

| # | Status | Summary |
|---|---|---|
| S1 | ✅ **PASS** | The ping loop compiles with solc 0.8.29 + `reactive-lib-omni@3ade0dc`; 9/9 local tests pass; MCP `check_rc_source` OK |
| S2 | ✅ **PASS** | The proxy `0x476F44b11F5C942c58f4c8E3d0300E5710743585` is official (Omni table), has code on-chain and delivered all our callbacks |
| S3 | ✅ **PASS** | 0.035 ETH bought 3.5 lREACT. The Reactive contract and the callback receiver are both funded with **debt 0** |
| S4 | ✅ **PASS** | **10/10 live loops**; the first-argument overwrite was confirmed every time; sender checks revert as expected. Latency: **p50 1 s, max 2 s** by block timestamp (≈1.3 s by block count) |
| S5 | ✅ **PASS** | A `Repay` with topic1 = reserveA reacted; reserveB was **not carried** (`FILTER_MISMATCH`, proven by MCP) |
| S6 | ✅ **PASS** | Minimum 100k (requests below it are ignored). The real floor is ≈180k; 10 agents need ≈1.31M; **1.5M is confirmed live** |
| S7 | ✅ Decided: **NO-GO** | The real Aave USDC reserve is ~10% utilized with $64.6M of cash |

## Deployed spike contracts

| Contract | Chain | Address |
|---|---|---|
| Pinger | Base Sepolia | [`0xeFdf94bd599fE0ECb04216fbfC0D6E010DDC083a`](https://sepolia.basescan.org/address/0xeFdf94bd599fE0ECb04216fbfC0D6E010DDC083a) |
| PingReactive | Lasna | [`0x16E1F7FD6C7e5bf8767c9D10855E22b0E933D28C`](https://lasna.reactscan.net/address/0x16E1F7FD6C7e5bf8767c9D10855E22b0E933D28C) |
| PongReceiver | Base Sepolia | [`0xeA167C34E1E448f9124FFCE90E789d6fd16044Fa`](https://sepolia.basescan.org/address/0xeA167C34E1E448f9124FFCE90E789d6fd16044Fa) |

Deployer: `0x4D43d4ABB2a45e8B0ec8eaaCA452E2a526Ef3e16` (testnet only).

---

## S1: Omni library and API

**Toolchain:** forge 1.8.1, solc 0.8.29 (`evm_version = cancun`, which deploys fine on Lasna), `reactive-lib-omni` tag `v0.1.0` = commit `3ade0dc`, OpenZeppelin v5.1.0.

**Confirmed API** (library source + official docs, then exercised live):
- System contract: `SYSTEM = 0x8888888888888888888888888888888888888888` (a constant in `AbstractReactive`).
- Subscribing: `SYSTEM.subscribe(chainId, contract, topic0, topic1, topic2, topic3)`, with wildcard `REACTIVE_IGNORE = 0xa65f…13ad`.
- `react(LogRecord memory log_) external onlySystem`. The `LogRecord` fields are `chainId, contractAddress, topic0..3, data, blockNumber, opCode (= topic count), blockHash, txHash (uint256), logIndex`.
- Requesting a callback: `SYSTEM.requestCallbackV_1_0(CallbackConfiguration_V_1_0{chainId, recipient, gasLimit, payload})`. `emit Callback` is deprecated.
- Destination base: `AbstractCallback(IPayable proxy, address callbackSender)`, guarded by both `onlyServiceProvider` and `onlyCallbackSender(firstArg)`.
- A contract can't be both reactive and callback (each has a single `_SERVICE_PROVIDER`).

**Local tests** ([test/SpikeLoop.t.sol](test/SpikeLoop.t.sol)) use a mock system contract etched at `0x8888…`, because `reactive-test-lib` only supports the legacy API. All 9 pass: subscriptions, the full ping→pong loop with first-argument injection, `onlySystem`, no revert on garbage logs, the two receiver guards, and gas for `burn(k)`.

**MCP `check_rc_source`:** `OK_SOURCE` for both contracts.

## S2: Callback proxy

- The official Omni testnet table lists Base Sepolia at `0x476F44b11F5C942c58f4c8E3d0300E5710743585`. The legacy proxy `0xa6eA…A5a6` is **not** used.
- Live fee parameters: `_gasPriceCoeffPer1000 = 1100`, `_extraGas = 80000`, `_maxChargeGas = 50000`.
- It's passed as a constructor argument, never hard-coded.

## S3: Funding

| Step | Tx |
|---|---|
| Faucet: 0.035 ETH → 3.5 lREACT via `request(address)` | [0xe6fd6f09…](https://sepolia.basescan.org/tx/0xe6fd6f09f2cc5aeac1e8ee9411545c6bfb37227cbbd7c4179a5ed3b1bf969aaa) |
| PingReactive deployed with 0.5 lREACT (payable constructor) | [0x4c7a8f59…](https://lasna.reactscan.net/tx/0x4c7a8f59477c18e75eca6f5bddc4128817f66fbf0b9382758f575300a045f80a) |
| `setReceiver` on PingReactive | [0x4a764f70…](https://lasna.reactscan.net/tx/0x4a764f70303008f4b5f0086b17c88dfde9bbe9aa1d54c83c746c997c81517529) |
| `proxy.depositTo(PongReceiver)` 0.001 ETH | [0x7d7ad556…](https://sepolia.basescan.org/tx/0x7d7ad556c19f5eba1503c66f805489d7c3aacc683201a35a4897f2ee1263bc43) |

- **How each side pays.** The Reactive contract pays from its own balance: the system contract calls `pay()`, which `AbstractPayer` implements. The receiver pays from reserves that the proxy holds for it, topped up with `depositTo`.
- **Debt.** It was 0 on both sides after setup and is still 0 after all the runs.
- **Observed costs.** Lasna gas price is 112 gwei, so about **0.012 lREACT per reaction**; 17 reactions cost 0.207 lREACT. Base callbacks cost about 1.5e-6 ETH each, including the 1.13M-gas batch.
- **MCP `get_rc_health` caveat.** It reported `LOW_RESERVES`, because it only counts reserves and ignores the contract's balance. Paying from the balance worked throughout. For the real deployment we'll also `depositTo` reserves so the health check stays green.

## S4: Live ping loop

Run with `scripts/ping-loop.sh`. The raw data is in [results/ping-runs.tsv](results/ping-runs.tsv).

| n | Origin (Base) | Reactive (Lasna) | Callback (Base) | Δ timestamp (s) | Δ blocks × 0.2 s | Wall (ms)* | rvm == RC |
|---|---|---|---|---|---|---|---|
| 1 | [0xe07ecf4d…](https://sepolia.basescan.org/tx/0xe07ecf4d5fd3688abac3ad761f16f4491a8fa61aea93c56b929762b6ed9f95ed) | [0x81503dd6…](https://lasna.reactscan.net/tx/0x81503dd622d3f7d6301dfa445fc9c6c4c0999c54afaa3b0e65d2074abca73b4d) | [0x6ff49969…](https://sepolia.basescan.org/tx/0x6ff4996973caf1c87f36e5bc2523965c5a9f8f386b046fa2dea571a3539ef519) | 1 | 1.0 | 2693 | yes |
| 2 | [0x9f6a54cb…](https://sepolia.basescan.org/tx/0x9f6a54cb72aef45899936bcba736af3930d067193d9603a6bedc3c7f544d96d0) | [0x94733917…](https://lasna.reactscan.net/tx/0x94733917b17653c08b9868e4ac00854f2c884e95f1d71de029b236f71060778f) | [0x9dbe8272…](https://sepolia.basescan.org/tx/0x9dbe8272f7adc1c13135de8f17f69e16bd1d1d95ad0b8e2d7e4e8dad096be0ce) | 2 | 1.6 | 2285 | yes |
| 3 | [0xaf63b7c5…](https://sepolia.basescan.org/tx/0xaf63b7c54ba29840a3129949d907206212c0a924db4189a154733e4236b936f7) | [0x32e6fe5f…](https://lasna.reactscan.net/tx/0x32e6fe5ff688ff34b9bf9f9af8e5b1328893f83f51041af8ec153fa555ec5995) | [0xd79f1136…](https://sepolia.basescan.org/tx/0xd79f1136a4bbcb5766d43112beb6a125e92f557ab25520b1984d818a2c1d47c6) | 1 | 0.8 | 2309 | yes |
| 4 | [0x0a89484f…](https://sepolia.basescan.org/tx/0x0a89484fb82846abac6b8989ee0e8917fcd20c29288faf6c2a8d41ccc8dfe6b3) | [0x3c58c130…](https://lasna.reactscan.net/tx/0x3c58c13055f34a9f7f802185ec0ad2fbd5f3dafb7a3f8ced29ea65df05f3623d) | [0xda6e8c8b…](https://sepolia.basescan.org/tx/0xda6e8c8b3bd808ab75d4fe594c12191082f0a349abb5aa4b8d0f2e22f7ee05e8) | 2 | 1.6 | 2911 | yes |
| 5 | [0xb74fb38f…](https://sepolia.basescan.org/tx/0xb74fb38f8fcdcd2eef6c6107e7b94c4dbaeb6f968981321dbc595740ad3e8861) | [0xe761078c…](https://lasna.reactscan.net/tx/0xe761078c14ce7659bfcce18a000b18426e891789f53fd0438bdfd90ca0b59206) | [0x6a34602b…](https://sepolia.basescan.org/tx/0x6a34602b62456d62195f395a8f0c9cf259001b5f65d1e2e7a8002e03f850800b) | 1 | 1.0 | 2446 | yes |
| 6 | [0x32dfc179…](https://sepolia.basescan.org/tx/0x32dfc1799dd2c412e1970b50b8c6eb4feec893cb10e179b2646904ad478a809c) | [0x05fa52e2…](https://lasna.reactscan.net/tx/0x05fa52e268cc20a313d1f12f7895274eff751dbe5c943ae1c6af6e3f71e65df8) | [0x8bf2a4c8…](https://sepolia.basescan.org/tx/0x8bf2a4c8af4325fc51ce715e0f8b6540afb6c5c72529c12727e64b83259fd83b) | 2 | 1.8 | 2576 | yes |
| 7 | [0xa762c179…](https://sepolia.basescan.org/tx/0xa762c1795b0b66c5a98008dd2b28734d08be1fc4c0f7e52f16d6494096985c79) | [0x508269c3…](https://lasna.reactscan.net/tx/0x508269c3b6f00889f20ddd80e3523cb4dfba3c34ff711856a7bf717d19795b4a) | [0x7ca8cfdf…](https://sepolia.basescan.org/tx/0x7ca8cfdf928604d6f3b69cac58565c61286f3cf49ac3cc023cb403258eca6488) | 1 | 1.2 | 2408 | yes |
| 8 | [0xfa0948b7…](https://sepolia.basescan.org/tx/0xfa0948b72ea9c900db74102f35bc15477738638c6920e38bedbcb40c7f4b40fc) | [0x5157f6a5…](https://lasna.reactscan.net/tx/0x5157f6a558e9afe57f6f2d20f7ba98d9c52059f9f3a88346c5e27639159e15c0) | [0xbf2e83ef…](https://sepolia.basescan.org/tx/0xbf2e83ef649f4aa501d24d3d373efedee0c92fc2751d541c0dd13a5212966eee) | 1 | 1.4 | 2424 | yes |
| 9 | [0x11e67d31…](https://sepolia.basescan.org/tx/0x11e67d31c076bfcc2597430de202b7496737b7807238a8a639c45b83266fdc1e) | [0xf66304ce…](https://lasna.reactscan.net/tx/0xf66304ced7431e420d077465a0af292575008fa8c04500572521dfead25391d3) | [0xd507e1a9…](https://sepolia.basescan.org/tx/0xd507e1a9b49e33dd2b6426df2d7524fb09b891ca34c9c69f0b1817ce6a26abdf) | 1 | 1.4 | 9891 | yes |
| 10 | [0x74ad7f5f…](https://sepolia.basescan.org/tx/0x74ad7f5f541c8d4be3cf31949039e41c1eb9c37b331f3c2c3c5b762caf057c14) | [0x38dedbf3…](https://lasna.reactscan.net/tx/0x38dedbf3e8457e714d3ba4a5c65314597023797d6e4d8dcc6dd5aa8ebdec9db7) | [0xc28d2d55…](https://sepolia.basescan.org/tx/0xc28d2d556665f9c4e1811863908d6ab338e9e06ef2865e491ad3e6c6ea42c7cb) | 1 | 1.0 | 2266 | yes |

**Latency over the full loop** (origin block → callback block, both on Base Sepolia):
- **By block timestamp:** p50 **1 s**, p95 **2 s**, max **2 s**.
- **By block count:** p50 **1.3 s**, max **1.8 s**. The callback landed 4–9 Base blocks after the origin, and Base Sepolia runs at 0.2 s per block (measured: 1000 blocks = 200 s).

\* Wall time runs from the moment the script got the origin receipt to the moment it saw the `Pong` log through RPC polling. It includes RPC round-trips, so it's an upper bound on what an observer sees; run 9 was an RPC hiccup. **Block timestamps are whole seconds even with 200 ms blocks**, so timestamp latency rounds to 1 s. Phase 2 will report both measures.

**Authentication checks (live, `eth_call` against the deployed receiver):**
- EOA calls `pong()` → reverts `NotAuthorized(0x4D43…, 0x476F…)` (selector `0xc55ddc97`).
- Proxy calls `pong()` with rvm `0x…dEaD` → reverts `CallbackNotAuthorized(0x…dEaD, PingReactive)` (selector `0x4e4cd248`).
- On all 10 delivered callbacks, `Pong.rvm == PingReactive`, which proves the first argument is overwritten with the Reactive contract's identity.

**MCP `trace_reactive_tx`** on run 1: `react()` succeeded (89,868 gas) and requested 1 callback. With a 300k limit, about 145k reached the target.

## S5: Topic filtering

The subscription is (84532, Pinger, `keccak("Repay(address,address,address,uint256,bool)")` = `0xa534c8db…4051`, topic1 = `0x…0A11CE`, *, *). MCP `validate_subscription` reports `OK_VALID`, and `list_subscriptions` shows it active.

| Origin tx | Reserve | Result (MCP `trace_origin_event`) |
|---|---|---|
| [0x953a8980…](https://sepolia.basescan.org/tx/0x953a89800d256a40a0d1ee0a80ea126fcfdee467a69841fcf4ce406d6da9fb9f) | A (`0x…A11CE`) | `SEQUENCED_CARRIED` → `REACTED`: Lasna tx [0x3f451879…](https://lasna.reactscan.net/tx/0x3f451879a73d56e8fa87415edf302c20db97068c66d4c8dfca475093156f079a), 74,768 gas, amount 111 decoded |
| [0x91f44d61…](https://sepolia.basescan.org/tx/0x91f44d618dd70e3807f1954d209c27f62cbac259591f6b1fc1c3e41d83b76f65) | B (`0x…0B0B`) | `SEQUENCED_NOT_CARRIED` / `FILTER_MISMATCH`: **no reactive tx, no cost** |

Filtering happens in the network, before `react()` is called, so non-matching reserves cost nothing.

## S6: Callback gas

| gasLimit | Payload | Result | Evidence |
|---|---|---|---|
| 99,999 | `pong` | Ignored, as documented (< 100k): nothing delivered | Lasna [0xd13bc276…](https://lasna.reactscan.net/tx/0xd13bc276ed87d669fe5858e8eab125271f039d772607f0538af4b68977ebecd5) |
| 100,000 | `pong` | Not delivered: below the proxy's 130k overhead (`InsufficientGas`) | Lasna [0xb84605c1…](https://lasna.reactscan.net/tx/0xb84605c1d1f3a147c8cad78e238fc107faf4088a9a179f34386f64ba5b2001d5) |
| 160,000 | `pong` (needs 25k) | Not delivered: 160k − 130k overhead − ~25k intrinsic is less than 25k | Lasna [0xdcd3ad17…](https://lasna.reactscan.net/tx/0xdcd3ad178a3a8d762d8e44a9778a0a39ad1a78c0d5d4131aa73ce25ef0f263cf) |
| 300,000 | `pong` | ✅ Delivered (all S4 runs) | above |
| 1,200,000 | `burn(10)` | ❌ `CallbackFailure`: out of gas inside the target, **and still billed** | Base [0xc2f5a7e4…](https://sepolia.basescan.org/tx/0xc2f5a7e44e5ca6e0d864888aceda2ec6bd2bb49ad75caab706f77b134440f1d3) |
| 1,500,000 | `burn(10)` | ✅ Delivered: **1,132,747 gas** used inside the receiver | Base [0x4c2c0ca6…](https://sepolia.basescan.org/tx/0x4c2c0ca6a5e6ea6a031078ee28719478253ef20d0f291ddd905204795e6f2279) |

Real gas with cold storage (`cast estimate` from the proxy against live state):

| Call | Gas |
|---|---|
| `pong` | 25,244 |
| `burn(1)` | 159,459 |
| `burn(5)` | 613,025 |
| `burn(10)` | 1,164,412 |

That's **~112k per agent**. The local Foundry numbers (~90k per agent) were low because the test ran on warm storage.

**Sizing rule:** `gasLimit ≥ target gas + 130k (proxy _extraGas + _maxChargeGas) + ~25k (intrinsic) + margin`.
- A tiny callback needs **≈180k or more**.
- A batch of 10 agents needs **≈1.32M**, so use **1.5M**.
- No upper bound was hit at 1.5M.
- The fee is charged on gas *used* (`fee = p · C · (g_used + K)`), so a generous limit costs nothing extra.

**What this means for FirstOut:** `FIRSTOUT_DOCS.md` says 500–800k. That only covers about 4–5 agents. Decision: keep **batch cap 10** with an owner-settable gas limit defaulting to **1.5M**. This will be re-measured with the real ExitAgent and DemoPool in Phase 1, and the docs updated to match.

**Indexer note:** `getCallbacks(reactiveTx)` on Lasna returns empty, because MCP reports no `CallbackPosted` events on this network. So delivery has to be correlated through our own destination events (`ExitAttempt` / `Exited` carry `originTx`). The spike script already does this.

## S7: Real Aave V3 on Base Sepolia (read-only)

Addresses come from `bgd-labs/aave-address-book` (`AaveV3BaseSepolia`):
- Pool: `0x8bAB6d1b75f19e9eD9fCe8b9BD338844fF79aE27` (matches the brief)
- USDC: `0xba50Cd2A20f6DA35D788639E581bca8d0B5d4D5f`
- aUSDC: `0x10F1A9D11CDf50041f3f8cB7191CBE2f31750ACC`
- vDebt USDC: `0xFB3e85601b7fEb3691bbb8779Ef0E1069E347204`

Read on 2026-12-03:
- available cash: 64,643,970 USDC;
- aUSDC supply: 71,812,305;
- variable debt: 7,206,475;
- utilization ≈ **10%**;
- no borrow or supply cap; reserve active, not frozen, not paused; LTV 82.5%.

**Decision: NO-GO.** Freezing the reserve means borrowing about $64.6M against roughly $78M of collateral, and testnet faucets can't provide that. The README will explain this and show that `ExitAgent` depends only on the Aave V3 interface.
