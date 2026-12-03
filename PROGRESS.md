# FirstOut: Progress

**Buildathon deadline:** submissions close **2026-12-05 20:00 UTC** (from the buildathon blog sidebar; confirm on DoraHacks).

## Done
- 2026-12-03: Created the repo with `.gitignore` and `.env.example`.
- 2026-12-03: Read the official Omni docs (`Reactive-Network/documentation`, docs/docs/*), the buildathon post, `reactive-lib-omni`, `reactive-test-lib` and `reactive-smart-contract-demos`. Verified the [VERIFY] items below.

- 2026-12-03: Added `docs/FIRSTOUT_DOCS.md` (provided by the owner).
- 2026-12-03: **S1 PASS** (9/9 local tests, MCP `check_rc_source` OK), **S2 PASS**, **S7 NO-GO**. S6 has local numbers. See `spike/RESULTS.md`.

- 2026-12-03: **Phase 0 gate: S1–S6 PASS, S7 NO-GO.** Ran 10 live loops (latency p50 1 s / max 2 s by timestamp, ≈1.3 s by block count) and proved topic filtering. Callback gas is sized at 1.5M for 10 agents. See `spike/RESULTS.md`.

## In progress
- Waiting for the owner's review of `spike/RESULTS.md` (phase gate) before Phase 1.

## Budget
- Deployer `0x4D43d4ABB2a45e8B0ec8eaaCA452E2a526Ef3e16` (testnet-only, key only in git-ignored `.env`).
- After the spike: ~0.004 Base Sepolia ETH and 2.88 lREACT in the wallet; the spike Reactive contract holds 0.29 lREACT.
- Measured costs: ~0.012 lREACT per reaction; Base callbacks ≈ 1.5e-6 ETH each.

## Verified facts (source → value)
| Item | Brief said | Verified | Source |
|---|---|---|---|
| reactive-lib-omni | v0.1.0 / `3ade0dc` | ✅ The only release: tag `v0.1.0` = commit `3ade0dc` ("Initial implementation") | GitHub repo |
| System contract | `0x8888…8888` | ✅ The same on Lasna and mainnet | docs `reactive-mainnet.mdx`, `AbstractReactive.sol` |
| subscribe shape | n/a | `SYSTEM.subscribe(chainId, contract, t0, t1, t2, t3)`, wildcard `REACTIVE_IGNORE`, equality only, ≥1 specific criterion | docs `reactive-contracts.mdx` |
| react signature | `react(LogRecord) onlySystem` | ✅ `react(LogRecord memory log_) external onlySystem`. LogRecord fields are camelCase (`chainId, contractAddress, topic0..3, data, blockNumber, opCode, blockHash, txHash, logIndex`), and `txHash` is `uint256` | `IReactive.sol` |
| Callback request | `requestCallbackV_1_0` | ✅ `SYSTEM.requestCallbackV_1_0(CallbackConfiguration_V_1_0{chainId, recipient, gasLimit, payload})`. `emit Callback` is deprecated | `ISystemContract.sol`, docs |
| Destination base | n/a | `AbstractCallback(IPayable proxy, address callbackSender)` + `onlyServiceProvider` + `onlyCallbackSender(firstArg)` | `AbstractCallback.sol` |
| solc | 0.8.29 | ✅ The library pins `^0.8.29` | lib sources |
| Base Sepolia callback proxy | `0x476F…3585` | ✅ This is the Omni testnet table entry. The legacy proxy is `0xa6eA…A5a6`, so don't use that one. It has code on-chain | docs `origins-destinations-testnet-omni.js` |
| Proxy fee params (live) | n/a | `_gasPriceCoeffPer1000=1100`, `_extraGas=80000`, `_maxChargeGas=50000` | `cast call` on the proxy |
| Faucet | `0x2afa…5967`, 1 ETH→100 lREACT, ≤5 ETH/tx | ✅ The same. `request(address)` is also available | docs `reactive-mainnet.mdx` |
| Lasna | chain 5318007 | ✅ RPC `https://lasna-rpc.rnk.dev/`, explorer `https://lasna.reactscan.net` | docs + `cast chain-id` |
| Min callback gas | <100k ignored | ✅ Minimum 100,000. The proxy withholds `_extraGas + _maxChargeGas` before forwarding. Reactive tx gas cap is 900,000 | docs `economy.mdx` |
| MCP | `https://mcp.rnk.dev/mcp` | ✅ Live (reactive-mcp 0.1.0). Tools include `validate_subscription`, `trace_reactive_tx`, `trace_origin_event`, `get_rc_health`, `decode_callback`, `estimate_cost`, `check_rc_source` | JSON-RPC probe |
| Unichain Sepolia proxy | two candidates | ✅ Omni = `0x775c9B99…66C1`. `0x9299…7FC4` is the **legacy** proxy | docs testnet tables |
| Aave V3 Pool (Base Sepolia) | `0x8bAB…aE27` | ✅ The address book `AaveV3BaseSepolia.POOL`. USDC `0xba50…4D5f`, aUSDC `0x10F1…0ACC` | bgd-labs/aave-address-book |
| reactive-test-lib Omni support | ? | ❌ Legacy only (ReactVM, `emit Callback`, old LogRecord) | repo source |

## Decisions
- **D1: Own mock system contract for tests.** `reactive-test-lib` targets the legacy API. Phase 2 will etch a small mock at `0x8888…` that records `subscribe`/`requestCallbackV_1_0` and calls `react()` as the system contract.
- **D2: Real Aave bonus (S7) is no-go (provisional).** The live USDC reserve has ~64.6M USDC cash, 71.8M supplied and ~10% utilization, with no borrow cap. Freezing it would need roughly $78M of collateral at 82.5% LTV, which faucets can't provide. We'll show that ExitAgent depends only on the Aave interface instead.
- **D3: Router gets two guards.** `onlyServiceProvider` (proxy) plus `onlyCallbackSender(rvmId)`, as the docs require.
- **D5: Callback gas limit defaults to 1.5M with batch cap 10 (both owner-settable).** Live measurement shows ~112k per agent cold, plus 130k proxy overhead and ~25k intrinsic. The fee is charged on gas used, so a generous limit is free. The docs' 500–800k only covers about 5 agents; FIRSTOUT_DOCS will be synced.
- **D6: The indexer correlates callbacks through our own destination events** (`originTx` in `ExitAttempt`/`Exited`). On Lasna, `getCallbacks()` returns empty.
- **D7: Latency is reported two ways.** Block-timestamp delta (whole seconds, as the brief asks) plus block-count × 0.2 s for sub-second resolution.
- **D4: Timestamps, not block counts.** Base Sepolia has 200 ms blocks, so cooldowns and expiry use `block.timestamp`, per the buildathon rules.
