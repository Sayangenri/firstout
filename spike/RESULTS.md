# Phase 0 spike results

| # | Status | Summary |
|---|---|---|
| S1 | ✅ **PASS** | The minimal ping loop compiles with solc 0.8.29 against `reactive-lib-omni@3ade0dc`, and 9/9 local tests pass |
| S2 | ✅ **PASS** | The proxy `0x476F44b11F5C942c58f4c8E3d0300E5710743585` is the official Omni testnet entry, and it has code on Base Sepolia |
| S3 | ⏳ Waiting | The deployer `0x4D43d4ABB2a45e8B0ec8eaaCA452E2a526Ef3e16` needs ≥ 0.6 Base Sepolia ETH |
| S4 | ⏳ Waiting on S3 | |
| S5 | ⏳ Waiting on S3 | |
| S6 | 🟡 Local only | ~90k gas per extra agent, so a batch of 10 needs ~1.1M or more (see below); still to confirm live |
| S7 | ✅ Decided: **NO-GO** | The real Aave USDC reserve is ~10% utilized with $64.6M cash |

---

## S1: Omni library and API

**Toolchain:** forge 1.8.1, solc 0.8.29 (`evm_version = cancun`), `reactive-lib-omni` tag `v0.1.0` = commit `3ade0dc`, OpenZeppelin v5.1.0.

**Confirmed API (from the library source plus the official docs):**
- System contract: `SYSTEM = 0x8888888888888888888888888888888888888888` (a constant in `AbstractReactive`).
- Subscribing: `SYSTEM.subscribe(chainId, contract, topic0, topic1, topic2, topic3)`, with wildcard `REACTIVE_IGNORE = 0xa65f…13ad`.
- `react(LogRecord memory log_) external onlySystem`. The `LogRecord` fields are `chainId, contractAddress, topic0..3, data, blockNumber, opCode (= topic count), blockHash, txHash (uint256), logIndex`.
- Requesting a callback: `SYSTEM.requestCallbackV_1_0(CallbackConfiguration_V_1_0{chainId, recipient, gasLimit, payload})`. `emit Callback` is deprecated.
- Destination base: `AbstractCallback(IPayable proxy, address callbackSender)`, guarded by both `onlyServiceProvider` and `onlyCallbackSender(firstArg)`.
- A contract can't be both reactive and callback, because each has a single `_SERVICE_PROVIDER`.

**Spike contracts:** [src/Pinger.sol](src/Pinger.sol), [src/PingReactive.sol](src/PingReactive.sol), [src/PongReceiver.sol](src/PongReceiver.sol).

**Local tests** ([test/SpikeLoop.t.sol](test/SpikeLoop.t.sol)) use a mock system contract etched at `0x8888…`, since `reactive-test-lib` only supports the legacy API:

| Test | Proves |
|---|---|
| `test_constructorSubscribes` | Two subscriptions are registered; the Repay one has topic1 = reserveA and the Ping one has topic1 = wildcard |
| `test_fullLoop_pingToPong` | Ping log → `react()` → `requestCallbackV_1_0` with recipient, chain and gas ≥ 100k, and a **zero first-argument placeholder** → proxy injects the RC address → `Pong(rvm == RC)` |
| `test_react_onlySystem` | A non-system caller gets `NotAuthorized` |
| `test_react_neverRevertsOnGarbage` | Wrong chain, wrong data length and unknown topics are ignored with no revert and no callback |
| `test_receiver_rejectsDirectCaller` | An EOA calling `pong()` gets `NotAuthorized(sender, proxy)` |
| `test_receiver_rejectsWrongRvm` | Through the proxy with the wrong RVM: `CallbackNotAuthorized` |

```
Ran 9 tests for test/SpikeLoop.t.sol:SpikeLoopTest
Suite result: ok. 9 passed; 0 failed; 0 skipped
```

**Reactive MCP `check_rc_source`:** `OK_SOURCE` for both `PingReactive.sol` (reactive) and `PongReceiver.sol` (callback). This is a text-pattern check, not a proof.

## S2: Callback proxy

- The official Omni testnet table (`documentation/src/components/origins-destinations-testnet-omni.js`) lists Base Sepolia 84532 at `0x476F44b11F5C942c58f4c8E3d0300E5710743585`.
- On-chain, the address has code. Live fee parameters: `_gasPriceCoeffPer1000 = 1100`, `_extraGas = 80000`, `_maxChargeGas = 50000`.
- The legacy, pre-Omni proxy is `0xa6eA49Ed671B8a4dfCDd34E36b7a75Ac79B8A5a6`. **Do not use it.**
- It's passed as a constructor argument (`PongReceiver(IPayable callbackProxy_, …)`), never hard-coded.

## S6: Callback gas (local half)

The docs set a minimum callback gas limit of **100,000** (lower requests are ignored). The proxy withholds `_extraGas` + `_maxChargeGas` = **130,000** before calling the recipient. The reactive-tx gas cap is 900,000; that applies to `react()`, not the callback.

The `burn(k)` mock runs k approximate exits, each with rule reads, a balance read, three token balance moves and two storage writes:

| k agents | Gas in recipient |
|---|---|
| 1 | 152,234 |
| 5 | 512,178 |
| 10 | 962,108 |

That's ~90k per extra agent. Sizing rule: `gasLimit ≈ 130k proxy overhead + 60k base + 95k × k`, which gives **≈ 1.15M for k = 10**. That's above the 500–800k in `FIRSTOUT_DOCS.md`. Two ways out: a lower batch cap (k = 5 needs ≈ 0.7M), or raising the limit, if the proxy accepts more than 1M. **The live check will confirm the upper bound.** It will be re-measured against the real ExitAgent in Phase 1.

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

**Decision: NO-GO.** Pushing to 100% means borrowing about $64.6M, which needs roughly $78M of collateral. Testnet faucets mint thousands of dollars, not tens of millions. Instead, the README will explain this and show that `ExitAgent` depends only on the Aave V3 interface (`IPool.withdraw`, aToken ERC-20, `underlying.balanceOf(aToken)`).
