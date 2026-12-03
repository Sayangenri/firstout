# FirstOut: Security

**Scope:** the contracts in `contracts/` as deployed in v2 (see [`deployments/`](../deployments)), the demo server and the web app. **Testnet only. Not audited.**

## 1. Trust model in one paragraph

A lender keeps aUSDC in their own wallet and approves only **their own `ExitAgent`**. The agent has **no admin and no upgrade path**, and it can only send value to its `owner`, which is fixed when it's created. Only `FirstOutRouter` can call `exit()`. The Router only executes calls that arrive through the **official Reactive callback proxy** *and* carry **our `FirstOutReactive` address**, which the network injects as the first argument. It only calls agents created by our factory. Off-chain components (demo server, indexer, web app) are **not in the exit path**.

## 2. Threats and defences

| # | Threat | Defence | Where / test |
|---|---|---|---|
| T1 | Someone calls `exit()` directly to move a lender's funds | `exit()` reverts `NotRouter` for anyone but the Router. Even when it's called correctly, the only destination is `pool.withdraw(asset, amt, owner)`. The worst case is withdrawing the lender's money to the lender | `ExitAgent.exit`; `test_exit_onlyRouter`, `test_fundsGoOnlyToOwner`, invariant `valueOnlyToOwner` |
| T2 | Forged Reactive callback | `onlyServiceProvider` (msg.sender is the official proxy `0x476F…3585`, immutable) **and** `onlyCallbackSender(rvmId)` (the network-injected address is our `FirstOutReactive`, immutable) | `FirstOutRouter.execute`; `test_rejectsWrongSender`, `test_rejectsWrongRvmId`; verified live in spike S4 (`NotAuthorized`, `CallbackNotAuthorized`) |
| T3 | Another Reactive contract drives our Router through the real proxy | The injected address must equal our `FirstOutReactive` (`CallbackNotAuthorized`) | same as T2 |
| T4 | A fake "agent" in the callback list (e.g. a contract that reenters or burns gas) | Router calls only `factory.isAgent(agent)`; others get `ExitAttempt(false, NotFactoryAgent)` and are skipped | `test_rejectsNonFactoryAgent_butContinues` |
| T5 | One agent reverts and blocks everyone | Each agent runs in `try/catch` with its own `ExitAttempt`. A failed exit rolls back only that agent | `test_oneFailingAgentDoesNotBlockOthers` |
| T6 | Agent takes more than intended | `amount = min(available cash, owner aToken balance, allowance to agent, remaining under rules)`. Users can set a limited allowance or a FIXED/PERCENT cap | `testFuzz_exitAmountIsMinOfCaps`, `test_cap_*`, invariant `exitedBoundedByDeposits` |
| T7 | Funds stranded in the agent | Effects first, then `transferFrom(owner → agent)`, then `withdraw(..., owner)`. `withdrawn != amount` reverts the whole exit. `sweep(token)` can only send to the owner | invariant `agentsHoldNothing`, `test_sweep_sendsToOwnerOnly` |
| T8 | Reentrancy through a malicious pool or token | `nonReentrant` (OZ `ReentrancyGuardTransient`) on `exit` and `sweep` | `test_reentrancy_blocked` (reentering through both `exit` and `sweep`) |
| T9 | Takeover of an agent or of the implementation | Clones initialise once (`AlreadyInitialized`). The implementation is locked in its constructor. No `delegatecall`, no admin | `test_initialize_onlyOnce_andImplementationLocked` |
| T10 | Factory or deployer changes existing agents | The factory has no function that touches agents. Its only privileged call is a one-time `setRouter` (`RouterAlreadySet`) | `test_setRouter_onceAndOnlyDeployer` |
| T11 | Exiting outside a crisis, repeated triggering, gas griefing | Utilization threshold, `minChunk`, per-agent `cooldown`, `expiry`, and a batch cap of 10. Policy failures emit `Skipped(reason)` instead of reverting | `test_skip_*` |
| T12 | A malformed or hostile log makes `react()` revert (billed) or corrupts the registry | Strict checks on chain, emitter, `opCode`, topic1/topic3 and data length; raw-word decoding (no `abi.decode` into `bool`/`address`/`uint64`); dedupe by `(txHash, logIndex)`; try/catch on the callback request | `testFuzz_reactNeverReverts`, `testFuzz_dirtyWordsNeverRevert` (it **found** a real revert in an earlier version), `test_dedupe_*` |
| T13 | Unfair ordering: one agent always first | Round-robin cursor that also rotates when every agent fits in one batch | `test_select_rotatesLeadWhenAllAgentsFit` (a regression for a bug found live in v1; v2 live split 12/12) |
| T14 | Agent registered for another pool or asset | AgentArmed is filtered by `topic3 == pool` and `asset == reserve`. Updates are accepted only for known agents | `test_registry_ignoresOtherPoolOtherAssetAndUnknownAgents` |
| T15 | Funding exhaustion: the Reactive contract or Router goes into debt and stops | `pnpm health` checks debt, reserves and balance on both sides, plus MCP `get_rc_health`. `coverDebt()` is public. The owner can `withdrawFunds` when retiring a deployment | `scripts/health.ts` |
| T16 | Demo borrower key leaks to the browser | The key lives only in `server/` (from `.env`, never logged or returned). The web app imports only public JSON and ABIs. `scripts/check-bundle.sh` greps `web/dist` for every key value and secret variable name, and CI runs it | CI "Bundle secret check" |
| T17 | Demo server abuse | 1 action per 20 s per IP, a 5 s global cooldown, a nonce mutex, amount bounds (1–5,000), and only the `DEMO_BORROWER` role on a demo pool | `server/src/rateLimit.test.ts` |
| T18 | Borrower collateral moved by FirstOut | On real Aave, aTokens backing debt can't be transferred if that would break health. FirstOut is documented and shown in the UI as **lenders only** | UI "Lenders only" notice |

## 3. Invariants (Foundry invariant suite, `test/invariant/`)

A handler randomly mixes supply, self-withdraw, borrow, repay + relay through `react()` + callback delivery, setRules, disarm/rearm, allowance changes and time warps. Settings: 256 runs × depth 64, 16,384 calls, 0 reverts. A throwaway canary invariant confirmed that real exits happen during the campaign.

1. **Value only to owner:** during any exit, no non-owner party gains USDC, and each owner's gain equals their agent's `exitedTotal` increase.
2. **Exited ≤ deposits:** `agent.exitedTotal ≤ owner's aToken balance at arm time + supplied later`.
3. **Agents hold nothing:** after any exit, and at rest, each agent's USDC and aToken balances are 0.
4. **Pool accounting:** `aToken.totalSupply == cash + totalDebt` (no interest in the demo pool).

## 4. Privileged roles

| Role | Holder | Power | Can it touch user funds? |
|---|---|---|---|
| `FirstOutReactive.owner` | Deployer | Set router, batch cap (1–20) and callback gas (≥200k); pause; `withdrawFunds` of lREACT | **No.** At worst it can stop dispatching (pause) or point callbacks at another router. The real Router still rejects them unless they come from this exact Reactive contract. A new router can only call agents' `exit()` if the agents' immutable `router` matches, and agents send only to owners |
| `ExitAgentFactory.deployer` | Deployer | One-time `setRouter` (already used) | No |
| `DemoPool` `DEFAULT_ADMIN_ROLE` | Deployer | Grant `DEMO_BORROWER` | Demo-only: a demo borrower can borrow pool cash with no collateral (the documented simplification) |
| `DEMO_BORROWER` | Demo server wallet `0xc21F…39b3` | Borrow/repay on the demo pool | Demo-only, as above |

## 5. Known limits

- **It's a race.** FirstOut makes small lenders as fast as bots, not faster than a bot in the same block as the refill. It doesn't create liquidity.
- **Demo pool simplifications:** borrowing without collateral (restricted role) and no interest. FirstOut's own contracts depend only on the Aave V3 interface.
- **Registry spam.** Anyone can create agents (one per owner/pool/asset), and each `AgentArmed`/`AgentUpdated`/`AgentDisarmed` costs the Reactive contract one reaction (~0.016–0.025 lREACT). Mitigations: AgentArmed is filtered to our pool; at most 100 entries are scanned per reaction; round-robin selection. Not mitigated: an attacker with many funded EOAs can drain the Reactive contract's budget. Production options: a small arming fee to the reactive budget, or a minimum aToken stake per agent.
- **Threshold after refill.** Utilization is measured on Base after the refill lands. A refill that's large relative to the pool can drop it below a high threshold, and then agents skip (by design: the pool is no longer frozen).
- **Timestamp granularity.** Base timestamps are whole seconds. Expiry and cooldown use `block.timestamp`, and the Reactive contract's expiry check uses Lasna time; the agent re-checks on Base.
- **No real-Aave exit.** The real Aave V3 USDC reserve on Base Sepolia couldn't be frozen with faucet collateral (~$64.6M of cash). ExitAgent reads only `underlying.balanceOf(aToken)`, `aToken.totalSupply/balanceOf/allowance/transferFrom` and calls `IPool.withdraw`. On real Aave, `withdraw` returns the exact amount, but aToken interest rounding could leave dust that `sweep` returns to the owner.
- **Stranded v1 funds.** About 0.43 lREACT remains in the paused v1 Reactive contract, which had no withdraw function. v2 adds `withdrawFunds`.
- **Not audited.** Testnet only.

## 6. Reporting

This is a buildathon project. Please open a GitHub issue for anything you find.
