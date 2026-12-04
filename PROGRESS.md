# FirstOut: Progress

**Buildathon deadline:** submissions close **2026-12-05 20:00 UTC** (from the buildathon blog sidebar; confirm on DoraHacks).

## Done
- 2026-12-03: Created the repo with `.gitignore` and `.env.example`.
- 2026-12-03: Read the official Omni docs (`Reactive-Network/documentation`, docs/docs/*), the buildathon post, `reactive-lib-omni`, `reactive-test-lib` and `reactive-smart-contract-demos`. Verified the [VERIFY] items below.

- 2026-12-03: Added `docs/FIRSTOUT_DOCS.md` (provided by the owner).
- 2026-12-03: **S1 PASS** (9/9 local tests, MCP `check_rc_source` OK), **S2 PASS**, **S7 NO-GO**. S6 has local numbers. See `spike/RESULTS.md`.

- 2026-12-03: **Phase 0 gate: S1–S6 PASS, S7 NO-GO.** Ran 10 live loops (latency p50 1 s / max 2 s by timestamp, ≈1.3 s by block count) and proved topic filtering. Callback gas is sized at 1.5M for 10 agents. See `spike/RESULTS.md`.

- 2026-12-03: Owner approved the Phase 0 gate.
- 2026-12-03: **Phase 1 contracts written and compiling** (solc 0.8.29, a single compiler version, so no split): DemoUSDC, DemoAToken, DemoPool, IPoolMinimal, ExitAgent, ExitAgentFactory, FirstOutRouter, FirstOutReactive.
  - Aave V3 parity was verified against the real Base Sepolia pool: its implementation bytecode contains the 4 selectors, and its logs contain the 4 event topics.
  - Local end-to-end smoke tests pass (3), and the gas probes pass (3).
  - MCP `check_rc_source` is OK for both the Router and the Reactive contract.

- 2026-12-03: **Phase 2 test suite: 84 tests passing locally.**
  - Unit tests: DemoPool 20, ExitAgent 25, Router 6, Factory 6, FirstOutReactive 18, Misc 3.
  - End-to-end: 3 tests. Gas probes: 3.
  - Fuzz: 8 fuzz tests at 1,000 runs locally and 5,000 in the CI profile.
  - Invariants: 4 invariants over 256 runs × 64 depth (16,384 calls, 0 reverts). A throwaway canary invariant confirmed that exits really happen during the campaign, so the invariants are not vacuous.
  - **Coverage: 100% of lines, 98.9% of statements, 93.8% of branches, 100% of functions.**
  - **Bug found by fuzzing and fixed:** `react()` could revert on right-length logs with dirty words, because `abi.decode` into bool/address/uint64 reverts. It now decodes raw uint256 words. The regression test `testFuzz_dirtyWordsNeverRevert` fails on the old code and passes on the new.
  - CI workflow (`.github/workflows/ci.yml`) is written: fmt check, build with sizes, tests in the ci profile, and a coverage summary plus lcov artifact.

## Earlier gate notes
- Phase 2 gate, remaining items:
  - (a) ✅ The public repo https://github.com/Sayangenri/firstout was created 2026-12-03. The first CI run passed every step: fmt, build, tests with 5,000 fuzz runs and invariants, and coverage (run 47105128995).
  - (b) ✅ Live-loop evidence: 24 runs on v2, all delivered (see below and EVIDENCE.md).
- 2026-12-03: **Phase 3: deployed, funded, healthy.**
  - **v1** (archived in `deployments/v1/`, `evidence/v1/`):
    - 24/24 live loops delivered, p50 1 s / p95 2 s.
    - It revealed a **fairness bug**: when every agent fit in one batch, the round-robin cursor never advanced, so lender 1 took 24/24 refills.
    - Retired: the Reactive contract is paused, and both agents are disarmed with approvals revoked.
    - About 0.43 lREACT is stranded in the v1 Reactive contract, which has no withdraw function. **v2 adds an owner-only `withdrawFunds`.**
  - **v2** (current, `deployments/*.json`):
    - It reuses DemoUSDC, DemoPool and DemoAToken, and redeploys the Factory, Router and Reactive contract.
    - Base contracts are verified on Sourcify.
    - **24/24 live loops delivered. Latency p50 1 s / p95 2 s / max 2 s by timestamp; p50 1.0 s / p95 1.4 s by block count. 9,724 dUSDC exited, split 12/12 between the two lenders.**
  - `pnpm health`: both sides at debt 0, Reactive MCP `get_rc_health` = HEALTHY, 5/5 subscriptions active.
  - The demo borrower `0xc21F7F7EBa110656d135DEa4BAD1D50bF89239b3` holds DEMO_BORROWER (a separate key from the deployer). Lender 2 is `0x9aD071596934960ffCeFfAa98cf3d410CAfe4A50`.
  - Scripts:
    - `script/Deploy.s.sol` (DeployBase, DeployReactive, DeployRouter, WireReactive, DeployFactoryOnly);
    - `scripts/health.ts`, `scripts/seed-demo.ts`, `scripts/live-loop.ts`;
    - `scripts/lib/{config,stats}.ts`, with node:test unit tests.
  - CI now also runs a TypeScript job (typecheck + unit tests).
- 2026-12-03: **Phase 4: web app + demo server built and checked in the browser.**
  - **Web** (`web/`, Vite + React + wagmi/viem, Base Sepolia, injected wallet):
    - pages: Home (problem, solution, how it works, honest limits), My position (live gauge, ≥95% badge), Arm (3-step wizard: create → approve with a limit → set rules; disarm, rearm, revoke), Demo control room (8 actions plus a live per-exit timeline), Evidence (stats, histogram, runs, contracts, non-custodial rules);
    - every write shows "You will sign" (contract, function, args) before the wallet prompt;
    - the testnet banner is on every page, the "Lenders only" note is on Arm, and the layout is mobile friendly.
  - **Demo server** (`server/`, Hono):
    - write endpoints: `/api/freeze`, `/api/repay?amount=`, `/api/race?amount=&delayMs=`, `/api/reset`;
    - read-only endpoints: `/api/pool`, `/api/trace/:tx` (indexer: Base → Lasna → Base, with latency, exits and skip reasons), `/api/recent`, `/api/evidence`, `/api/health`;
    - rate limit: 1 action per 20 s per IP, a 5 s global cooldown, and a mutex on the borrower nonce;
    - the DEMO_BORROWER key is server-side only;
    - it serves `web/dist`.
  - **Bugs caught by tests:**
    - the global cooldown started at t=0, which blocked the first action after a restart;
    - sepolia.base.org caps `eth_getLogs` at 200 blocks, so the indexer now searches origin+199.
  - **Browser checks** (built-in browser, no wallet extension):
    - Repay 300 from the UI gave a live timeline: Base origin → Lasna react (+0 s) → callback (+2 s, 204,971 gas) → 300 dUSDC to a lender.
    - Race mode: the manual withdraw 3 s after the repay **failed on-chain**, because FirstOut had already taken the cash.
    - Evidence page OK; 0 console errors; mobile layout OK.
    - **Not checkable here:** wallet-signed flows (faucet, supply, arm wizard, normal withdraw), because the built-in browser has no injected wallet. The same contract calls are exercised on-chain by `scripts/seed-demo.ts`, and the owner should click through them once with MetaMask.
  - `scripts/check-bundle.sh` PASSED: none of the 3 private keys and no secret env names are in `web/dist`, and `web/src` uses no `VITE_`/`NEXT_PUBLIC_`. CI runs it, plus the server tests and the web build.
- 2026-12-03: **Phase 5: documentation.**
  - README: pitch, 3-tx proof row, p50/p95 table, CI and test badges, problem and sources, Mermaid diagrams, why Reactive, addresses, user rules, security summary, honest limits, run locally, verify a loop yourself, tests, layout, credits.
  - `docs/ARCHITECTURE.md`: components, deployment order, subscriptions, full event and topic table, `react()` logic, callback payload, gas numbers, timing.
  - `docs/SECURITY.md`: 18 threats with defences and tests, invariants, privileged roles, known limits.
  - `docs/FIRSTOUT_DOCS.md` synced with "As built" notes: threshold timing, callback gas 1.5M, round-robin, raw decoding, race mode, real-Aave no-go, Vite + Hono, registry spam.

## Definition of done (brief §9)
- [x] Phase 0 spike results recorded and reported (S1–S7): `spike/RESULTS.md`
- [x] DemoUSDC, DemoAToken and DemoPool with an Aave V3-identical interface; the parity test passes against selectors and topics from the live Aave pool
- [x] ExitAgent, ExitAgentFactory, FirstOutRouter (Base Sepolia) and FirstOutReactive (Lasna) deployed and funded (v2); `pnpm health` reports HEALTHY
- [x] Unit, fuzz, invariant and local end-to-end tests pass in CI (86 Foundry tests, 100% line coverage)
- [x] 24 live loops with origin, reactive and callback hashes, and p50/p95 latency, in EVIDENCE.md
- [x] Web app with arm wizard, rules, position page, demo room, live timeline and evidence page, working end to end. **The owner tested it with MetaMask on 2026-12-03.** Wallet `0xdA17…3FCe` is a MetaMask EIP-7702 smart account, and MetaMask's relayer paid its gas.
  - Steps done: faucet, then supply of 1,000 (tx `0x9e08…3184`), then create agent `0xB4d0…Ef28` (tx `0x9db8…7c09`), approve, and rules (90%, All, min 1).
  - Repay 300: origin `0xfc3d…52cf`, Lasna `0x5342…ebb1`, callback `0x1b67…ba0c`. The callback paid **300 dUSDC to the owner** in 1 s by timestamps (1.2 s by blocks). The other 2 agents skipped with BelowMinChunk. Verified against the raw receipts.
  - Balances reconcile: 9,300 dUSDC, 700 daUSDC, agent holds 0.
  - Step 05 (normal withdraw) was blocked by MetaMask's pre-sign simulation ("likely to fail"), which is the expected outcome; it wasn't mined.
- [x] Demo server with server-only keys and rate limits; bundle checked for secrets (CI)
- [x] README, ARCHITECTURE, SECURITY, EVIDENCE, PROGRESS and LICENSE written; FIRSTOUT_DOCS synced
- [x] Honest-limits section present (race, demo simplifications, testnet, lenders only)

## Remaining before submission (owner)
- Top up lREACT (~0.03 Base Sepolia ETH → faucet) before recording, because the Reactive contract has ~20 reactions left.
- Record the < 3-minute demo video.
- Submit on DoraHacks: the repo link, addresses (README), the 3-tx proof row and the video. Deadline: 2026-12-05 20:00 UTC.
- Optional: deploy the web app and demo server publicly (only on your go-ahead).

- 2026-12-04: **Debugged the owner's "no withdrawal" report** (repays at Base blocks 67,071,047 and 67,071,230). **No fault found.**
  - Subscriptions: 5/5 active on the right DemoPool (MCP `list_subscriptions`).
  - Both repays were detected on Lasna (`Dispatched`, 3 agents). Both callbacks were delivered by the official proxy (`0xd0f7…` and `0xc884…`).
  - The Router called agent `0xB4d0…` both times, at positions 3/3 and 2/3. Pool cash before each callback was 300, and the earlier agents in the batch took all of it, so the agent emitted `Skipped(BelowMinChunk)` with exitable 0. That's correct round-robin behaviour.
  - The agent is armed, cooldown 0, expiry 2027-01, unlimited allowance, 700 daUSDC, and it leads the next refill.
  - **Added an "Agent activity" log** on Position and Arm. Per refill it shows: repay detected, callback submitted, callback delivered, exit attempted, then withdrawn or skipped with the exact reason, the batch position and the pool cash at callback time. Backed by a cash-in poller and `/api/agent/:agent/activity`.
  - ABI lookups now use named events (`shared/abi.ts` `events`) instead of array indexes.
- 2026-12-04: **Analytics page** (`/analytics`, `GET /api/analytics`). It shows:
  - agents created, registered and armed;
  - lifetime pool flows (supplied, borrowed, repaid, withdrawn, and withdrawn via FirstOut);
  - per-agent attempts, wins, exits and skip reasons;
  - the FirstOut pipeline (refills → callbacks → attempts → exits/skips/reverts) and latency;
  - funding, and the latest activity.

  Reconciled three ways: router exits = pool withdrawals by agents = the on-chain `exitedTotal` sum = 32 exits / 12,824 dUSDC.

  **Bug found and fixed:** the load-balanced public RPC omitted the newest logs on one backend, so the poller skipped 3 withdrawals (900 dUSDC). Both pollers now re-scan a 600-block overlap and de-duplicate by (tx, logIndex).
- 2026-12-04: **Three more independent lenders** (each its own testnet wallet, funded from the owner's 0.03 Base Sepolia ETH; `scripts/add-lenders.ts`). Each supplied and created its own agent with different rules:
  - lender3 (`0x54C5…874B`): 95% threshold, ALL;
  - lender4 (`0x9BE4…5F87`): 90%, 50% of position;
  - lender5 (`0x99B3…795E`): 85%, fixed max 500, minimum chunk 50.

  The Reactive contract was topped up with 2.2 lREACT (≈75 reactions left).

  Live results:
  - 12 more evidence loops (36 total, all delivered). With 6 agents the p95 is 2.6 s by block count.
  - Rules are visible on-chain: lender5's 500 cap split refills 500+102 and 400+254.
  - Two races: with a 3 s delay FirstOut won; with a 0 ms delay the manual withdraw won (honest "it's a race").

  Analytics now shows 6 agents / 6 armed / 6 on Lasna and 7 lenders. It reconciles at 47 exits / 18,409 dUSDC. Skip reasons now include BelowThreshold (12): the lenders' large supplies pushed utilization under their thresholds.
- **Budget after Phase 3:**
  - Deployer: ~0.06 lREACT and ~0.0019 Base ETH.
  - v2 Reactive contract: ~0.5 lREACT reserves plus 0.15 balance, about 20–40 reactions.
  - **More lREACT is needed for the Phase 4 demo and video:** ~0.03 Base Sepolia ETH buys 3 lREACT, about 180 reactions.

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
- **D8: The utilization threshold is checked *after* the refill lands, at execution time on Base.** This follows the brief and FIRSTOUT_DOCS ("utilization ≥ threshold at the moment cash returns"). Consequence: a refill that is large relative to the pool (e.g. 10% of supply) drops utilization below a 95% threshold, and agents skip. In real freezes, refills are small relative to the pool (USD1: 2.1M vs 105M, about 2%). The demo pool will be sized so a "Repay $X" leaves it above 95%, and the UI will default the threshold to 90%.
- **D9: Real gas with the actual contracts (cold storage, `vm.cool`).**
  - `Router.execute`: 151k for 1 agent, 545k for 5, 1.03M for 10, after packing ExitAgent storage (it was 1.26M for 10 before).
  - Callback default stays at the **1.5M proven live in S6**, which leaves ~0.31M headroom over 1.03M + 155k proxy/intrinsic.
  - `react()` was 302k–550k in tests, but those numbers are inflated: the mock system contract writes the callback payload to storage, while the real one only emits an event. Even so, everything stays under Lasna's 900k cap.
  - `MAX_SCAN` was lowered to 100 registry entries per `react()`.
- **D10: Registry spam is a known limit.** Anyone can create agents (one per owner/pool/asset), and each AgentArmed event costs the Reactive contract one reaction (~0.012 lREACT). Mitigations: AgentArmed is filtered to our pool via topic3; selection is round-robin, so no agent is starved; and `MAX_SCAN` bounds the cost per reaction. This will be documented in SECURITY.md.
- **D11: Event fields beyond the brief.**
  - `ExitAttempt` also carries `originTx` and `exited`, and `Skipped` carries `originTx`, so the indexer can correlate them (D6).
  - The Router also emits `Batch(originTx, originBlock, n)`.
  - `sweep()` can be called by anyone, because the destination is fixed to the owner.
- **D12: No top testnet banner (owner request, 2026-12-03).** The owner asked to remove the "Testnet only… / Demo tokens have no value" bar, which overrides the brief's "testnet banner everywhere" rule. The owner later asked to remove the footer note too. Testnet status and honest limits remain in the Home "What it isn't" section, the Demo page note, the wallet picker ("Base Sepolia (testnet)") and the README.
- **D4: Timestamps, not block counts.** Base Sepolia has 200 ms blocks, so cooldowns and expiry use `block.timestamp`, per the buildathon rules.
