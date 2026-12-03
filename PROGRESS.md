# FirstOut: Progress

**Buildathon deadline:** submissions close **2026-12-05 20:00 UTC** (from the buildathon blog sidebar; confirm on DoraHacks).

## Done
- 2026-12-03: Created the repo with `.gitignore` and `.env.example`.
- 2026-12-03: Read the official Omni docs (`Reactive-Network/documentation`, docs/docs/*), the buildathon post, `reactive-lib-omni`, `reactive-test-lib` and `reactive-smart-contract-demos`. Verified the [VERIFY] items below.

- 2026-12-03: Added `docs/FIRSTOUT_DOCS.md` (provided by the owner).
- 2026-12-03: **S1 PASS** (9/9 local tests, MCP `check_rc_source` OK), **S2 PASS**, **S7 NO-GO**. S6 has local numbers. See `spike/RESULTS.md`.

## In progress
- Phase 0: S3–S6 live, waiting on funding.

## Blocked / needs owner
- The deployer wallet `0x4D43d4ABB2a45e8B0ec8eaaCA452E2a526Ef3e16` (generated 2026-12-03, testnet-only, key only in git-ignored `.env`) needs **≥ 0.6 Base Sepolia ETH** for S3 and S4. It holds 0.01 ETH as of S1.

## Open question
- Callback gas: a batch of 10 agents needs ≈ 1.15M gas (S6 local), but the docs suggest 500–800k. Either cap the batch at 5 or confirm the proxy accepts > 1M (S6 live).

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
- **D4: Timestamps, not block counts.** Base Sepolia has 200 ms blocks, so cooldowns and expiry use `block.timestamp`, per the buildathon rules.
