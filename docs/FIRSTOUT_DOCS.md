# FirstOut: Documentation

> **Get your deposit out of a frozen lending pool the second money comes back.**
> Built on Reactive Network (Omni) for the Reactive Omni Buildathon, track *Every Second Counts*.

> **As built (v2, Dec 2026):** live on Base Sepolia + Reactive Lasna. 24/24 live loops delivered, latency p50 1 s / p95 2 s (block timestamps). Addresses: [`deployments/`](../deployments). Evidence: [EVIDENCE.md](../EVIDENCE.md). Internals: [ARCHITECTURE.md](ARCHITECTURE.md). Threats: [SECURITY.md](SECURITY.md). Notes marked *As built* below record where the implementation refines this document.

---

## 1. Summary

When a lending pool (Aave-style) reaches **100% utilization**, every dollar lenders deposited has been borrowed out. Lenders **cannot withdraw**. Each time a borrower repays, a little cash returns to the pool, and the **fastest wallet takes it**, usually within seconds. Big players run private bots and win. Normal users refresh the app and lose.

**FirstOut gives normal lenders the same speed.**
- The user keeps lending on Aave as usual.
- They arm FirstOut once, with one approval and a few rules.
- When cash returns to a frozen pool, a **Reactive contract** sees the event in about 1 second and triggers the user's personal **ExitAgent**, which withdraws their money **straight to their own wallet**.

No bot. No server in the execution path. Non-custodial.

---

## 2. The problem (real, recent incidents)

| Incident | What happened | Source |
|---|---|---|
| **USD1 / Dolomite, 28 Nov 2026** | USD1 depegged. Dolomite's USD1 pool was drained of available cash. Bitquery counted **$105.41M** of lender deposits against **$0.60** available (30 Nov). World Liberty repaid $26M in ten payments, and nearly all of each was gone within a minute. One refill of 2.1M USD1 was taken in **24 seconds**. One wallet (labelled as Gate) captured $23.2M. | Bitquery investigation: https://www.bitquery.io/investigations/usd1-dolomite-pool-stuck-lenders |
| **Aave / KelpDAO exploit, 18 Apr 2026** | Unbacked rsETH was used to borrow WETH. Aave WETH reserves on Ethereum, Arbitrum, Base, Linea and Mantle hit **100% utilization**. Billions in stablecoins and WETH were reported trapped. | e.g. https://stablecoinbeat.com/insights/kelp-dao-aave-bad-debt-stablecoin-liquidity/ |
| **Stream Finance xUSD, Nov 2025** | A $93M loss and ~$285M exposure across Morpho/Euler/Silo vaults. Depositors with strong monitoring got out early; others found liquidity depleted. | https://thedefiant.io/news/defi/how-stream-finance-s-collapse-exposed-defi-s-looping-yield-bubble |

**Pattern:** a pool freezes → small refills arrive → bots take them in seconds → retail is last.

**Who suffers:** retail lenders and small funds in Aave-style pools and vaults. It happens several times a year.

**Today's workaround:** private bots or exchange-run monitoring for whales. Nothing for normal users.

---

## 3. The solution

**Simple analogy:** Aave is the bank. FirstOut is an emergency-exit service attached to your bank account. It never holds your money; it only acts when the bank's doors jam.

**What FirstOut does:**
1. Watches the lending pool's events with a **Reactive contract** on Reactive Network (Lasna testnet).
2. When cash returns (`Repay` or `Supply` on the watched reserve), `react()` decides which armed users should act.
3. It sends **one callback** to the FirstOut Router on Base Sepolia.
4. The Router calls each user's **ExitAgent**, which:
   - pulls the user's approved aTokens,
   - calls `pool.withdraw(asset, amount, owner)`,
   - and the **USDC lands in the user's wallet in the same transaction**.

**What FirstOut is NOT:**
- Not a lending app. Users lend and borrow on Aave itself.
- Not for borrowers: aTokens used as collateral can't be moved freely. FirstOut is **for lenders**.
- It doesn't create liquidity. It's a race, and FirstOut makes small users as fast as whales. We say this openly.

---

## 4. User flow (Option B: no deposit into FirstOut)

1. **On Aave (or the demo pool):** the user supplies USDC and receives aUSDC in **their own wallet**.
2. **On FirstOut:**
   - The user connects their wallet. FirstOut shows their aUSDC position and the pool's utilization.
   - They click **Arm FirstOut**:
     - deploys their personal ExitAgent (a minimal clone),
     - they approve aUSDC to their ExitAgent,
     - they set their rules (section 5).
3. **Life goes on.** Money stays on Aave earning interest.
4. **Crisis:** the pool hits 100%. The user's own `withdraw` would fail.
5. **A borrower repays.** FirstOut fires within about 1–2 seconds, and USDC arrives in the user's wallet.
6. **The user can disarm anytime**, or revoke the approval in their wallet.

---

## 5. User rules

### Rules the user sets (hackathon UI: these 4)
| Rule | Meaning | Example |
|---|---|---|
| **Utilization threshold** | Act only while the pool is in crisis (utilization ≥ threshold at the moment cash returns). In healthy times the user can withdraw themselves, so FirstOut stays idle. | ≥ 95% |
| **Amount** | Exit all, a percentage, or a fixed maximum | "up to 1,000 USDC" |
| **Minimum chunk** | Don't act for tiny refills (saves gas) | ≥ 50 USDC |
| **Active for** | Arming expires automatically | 30 days |
| **Cooldown** (also in the UI) | Minimum time between this agent's exits | 0 min |

*As built:* the threshold is checked on Base **after** the refill lands, using `1 − underlying.balanceOf(aToken) / aToken.totalSupply()`. A refill that's large relative to the pool can drop utilization below a high threshold, and then agents skip (the pool is no longer frozen). The UI defaults to 90%. PERCENT means a percentage of the aToken balance **when the rules were set**. FIXED is a **total** maximum under the current rules. `setRules` and `rearm` reset that counter.

### Fixed safety rules (users can't change these)
- Funds can **only** go to the agent's `owner`, set at deploy and immutable.
- Only the FirstOut Router can call `exit()`, and the Router only accepts calls from the **Reactive callback proxy** carrying **our Reactive contract's identity**.
- A **cooldown** between exits per agent.
- **No upgradeability** in ExitAgent. What the user approved is what runs.

### Next features (roadmap, not in the hackathon build)
- "Frozen for more than X hours" trigger (CRON-based)
- A stablecoin depeg trigger (price below $0.98)
- A sister-chain freeze trigger (the KelpDAO multi-chain pattern)
- An alert-only mode

---

## 6. Architecture

### 6.1 System overview

```mermaid
flowchart TB
  subgraph OFF[Off-chain, read-only]
    WEB[Web app: arm, rules, dashboard, demo controls]
    IDX[Indexer + API: events, latency, history]
  end
  subgraph BASE[Base Sepolia]
    POOL[Lending pool: DemoPool with Aave V3 interface, or real Aave V3]
    AT[aUSDC token]
    FAC[ExitAgentFactory]
    AG[ExitAgent: one per user, minimal clone]
    RT[FirstOutRouter: callback receiver]
    KIT[Stress kit: demo borrower]
  end
  subgraph LASNA[Reactive Lasna]
    RC[FirstOutReactive: subscriptions, registry, react]
  end
  POOL -- Repay / Supply events --> RC
  FAC -- AgentArmed / AgentUpdated / AgentDisarmed --> RC
  RC -- one callback per event --> RT
  RT -- exit --> AG
  AG -- transferFrom aUSDC, then withdraw --> POOL
  POOL -- USDC to owner --> USER[User wallet]
  WEB --> FAC
  WEB --> KIT
  IDX -. reads .-> BASE
  IDX -. reads .-> LASNA
```

### 6.2 The exit loop (sequence)

```mermaid
sequenceDiagram
  participant B as Borrower
  participant P as Pool (Base Sepolia)
  participant R as FirstOutReactive (Lasna)
  participant X as Callback proxy (Base Sepolia)
  participant T as FirstOutRouter
  participant A as ExitAgent
  participant U as User wallet
  B->>P: repay(USDC, amount)
  P-->>R: Repay event (subscription)
  R->>R: react(): filter reserve, select eligible agents
  R->>X: requestCallback(Router.execute(rvm, agents, originBlock, originTx))
  X->>T: execute(...)
  T->>A: exit(originBlock, originTx) for each agent (try/catch)
  A->>P: aUSDC.transferFrom(owner, agent, amt); pool.withdraw(USDC, amt, owner)
  P->>U: USDC
  A-->>A: emit Exited(amount, originBlock, originTx)
```

### 6.3 Why one Router instead of a callback to each agent
- Only **one** contract has to be funded for callback gas through the proxy, instead of one per user.
- Only **one** contract has to verify the Reactive caller identity. Agents trust only the Router.
- **One callback per event** serves many agents (batched with try/catch), so a single agent failing doesn't block others.

---

## 7. Contracts

### 7.1 Base Sepolia

**`DemoUSDC`**, the demo stablecoin
- ERC-20, 6 decimals.
- Public `faucet()`: mints a capped amount per call per address, with a cooldown.

**`DemoAToken`**, the receipt token
- ERC-20, transferable (like Aave aTokens).
- **Holds the underlying USDC**, just as Aave aTokens do, so `USDC.balanceOf(aToken)` = the pool's available cash. ExitAgent's logic is then identical for the demo pool and real Aave.
- Only the pool can `mint`/`burn` and move the underlying out.

**`DemoPool`**, a mini lending pool with Aave V3-identical signatures and events
- `supply(asset, amount, onBehalfOf, referralCode)`
- `withdraw(asset, amount, to) returns (uint256)`: **reverts when cash is insufficient**, as Aave does at 100% utilization. Supports `type(uint256).max` = all.
- `borrow(asset, amount, interestRateMode, referralCode, onBehalfOf)`: **demo simplification**: no collateral checks, restricted to a `DEMO_BORROWER` role. Documented openly.
- `repay(asset, amount, interestRateMode, onBehalfOf) returns (uint256)`
- Events, with the same signatures as Aave V3:
  - `Supply(address indexed reserve, address user, address indexed onBehalfOf, uint256 amount, uint16 indexed referralCode)`
  - `Withdraw(address indexed reserve, address indexed user, address indexed to, uint256 amount)`
  - `Borrow(address indexed reserve, address user, address indexed onBehalfOf, uint256 amount, uint8 interestRateMode, uint256 borrowRate, uint16 indexed referralCode)`
  - `Repay(address indexed reserve, address indexed user, address indexed repayer, uint256 amount, bool useATokens)`
- Views: `availableLiquidity(asset)`, `totalDebt(asset)`, `utilizationBps(asset)`.
- No interest accrual (keeps amounts exact for the demo). Documented.

**`ExitAgentFactory`**
- `createAgent(pool, asset, aToken, Rules rules) returns (agent)`: deploys an EIP-1167 clone of `ExitAgent` with `owner = msg.sender`. One agent per (owner, pool, asset).
- Emits `AgentArmed(agent, owner, pool, asset, minChunk, expiry)`, `AgentUpdated(...)` and `AgentDisarmed(agent)`. The Reactive contract keeps its registry from these.

**`ExitAgent`** (per user, non-upgradeable)
- Set once in `initialize()` (clones can't use Solidity immutables) and never changeable: `owner`, `pool`, `asset`, `aToken`, `router`, `factory`.
- `Rules`: `utilizationThresholdBps`, `amountMode` (ALL / PERCENT / FIXED), `amountValue`, `minChunk`, `expiry`, `cooldown`.
- `exit(uint256 originBlock, bytes32 originTx)`, **only callable by the router**:
  1. If disarmed, expired, in cooldown, or utilization < threshold → emit `Skipped(reason)` and **return (don't revert)**.
  2. `available = IERC20(asset).balanceOf(aToken)`
  3. `amount = min(available, aToken.balanceOf(owner), aToken.allowance(owner, this), ruleRemaining)`
  4. If `amount < minChunk` → `Skipped(BelowMinChunk)`, return.
  5. `aToken.transferFrom(owner, this, amount)`, then `pool.withdraw(asset, amount, owner)`.
  6. Update the exited total and the last-exit timestamp; emit `Exited(owner, amount, originBlock, originTx, block.number, block.timestamp)`.
- Owner functions: `setRules`, `disarm`, `rearm`. Each emits an event through the factory so the Reactive registry updates.
- Rescue: `sweep(token)` returns any stray balance held by the agent **to the owner only**. Anyone may call it, since the destination is fixed.
- *As built:* `exit` returns the exited amount. `Skipped(reason, originTx)` also carries the origin tx so the indexer can correlate it. Reasons: Disarmed, Expired, Cooldown, BelowThreshold, BelowMinChunk. The guard is `ReentrancyGuardTransient`. Storage is packed to cut callback gas (1.26M → 1.03M for 10 agents).

**`FirstOutRouter`** (callback receiver)
- `execute(address rvmId, address[] agents, uint256 originBlock, bytes32 originTx)`:
  - Requires `msg.sender == callbackProxy` and `rvmId == authorizedReactive` (via the Reactive library's callback base contract if available).
  - Only agents created by the factory are called (`factory.isAgent`); others get `ExitAttempt(false, NotFactoryAgent)`.
  - Loops agents with `try/catch` and emits `ExitAttempt(agent, success, reason, originTx, exited)`, after one `Batch(originTx, originBlock, n)`.
- It is funded for callback gas through the proxy's deposit mechanism.

### 7.2 Reactive Lasna

**`FirstOutReactive`**
- **Subscriptions** (in the constructor, via the Omni system contract):
  - `Repay` and `Supply` from the pool on Base Sepolia, filtered so topic1 = the USDC reserve.
  - `AgentArmed`, `AgentUpdated` and `AgentDisarmed` from the factory on Base Sepolia.
- **Registry:** for each armed agent, stores `minChunk`, `expiry` and `active`.
- **`react(LogRecord)`:**
  - **Factory events:** update the registry.
  - **Pool `Repay`/`Supply` on the watched reserve:**
    - select agents that are active, not expired, and whose `minChunk ≤ event amount`; cap the batch (e.g. 10);
    - request **one** callback to `FirstOutRouter.execute(address(0), agents, log.block_number, log.tx_hash)`. The first address argument is replaced by the network with the Reactive contract identity;
    - emit `Dispatched(originTx, agentCount)` for the dashboard.
  - **Never revert** inside `react()`. Ignore unknown logs and dedupe by (tx hash, log index).
- *As built:* the callback gas limit is **1,500,000** by default (owner-settable, minimum 200k).
  - Measured: `Router.execute` for 10 cold agents uses ≈1.03M, and the proxy withholds ≈155k before calling the target. The 500k–800k estimate above only fits about 4–5 agents.
  - Fees are charged on gas used, so the generous limit costs nothing extra. Requests under 100k are ignored.
- *As built:* agents are selected **round-robin**, so a different agent leads each batch. The cursor also rotates when every agent fits in one batch: v1 lacked this, and one lender took 24/24 refills; v2 split 12/12. At most 100 registry entries are scanned per reaction (Lasna's reactive gas cap is 900k).
- *As built:* logs are decoded from raw 32-byte words, because `abi.decode` into `bool`/`address` reverts on dirty bits and a fuzz test caught exactly that. Owner functions: `setRouter`, `setBatchCap` (1–20), `setCallbackGasLimit`, `setPaused`, `withdrawFunds`. `coverDebt()` is public.

---

## 8. Security model

| Threat | Defence |
|---|---|
| Someone calls `exit()` to steal funds | `exit()` only from the Router. Funds can only go to `owner`. The worst case is that the user is withdrawn to themselves. |
| Fake Reactive callback | Router checks `msg.sender == callbackProxy` **and** the Reactive identity argument equals our Reactive contract. |
| Agent drains more than intended | `min(available, balance, allowance, rule remaining)`. The user can set a limited allowance. |
| Repeated triggering / gas griefing | Cooldown per agent, `minChunk`, batch cap, and `Skipped` returns instead of reverts. |
| Upgrade or admin backdoor | ExitAgent is immutable with no admin. The factory can't touch existing agents. |
| User wants out of FirstOut | `disarm()`, or revoke the aToken approval: instant and complete. |
| Borrower collateral | Aave blocks moving aTokens used as collateral. The UI states "for lenders". |
| Stray funds stuck in an agent | `sweep()` to the owner only. |

**Honest limits:**
- It's a race. FirstOut doesn't create liquidity, and many armed agents compete for the same refill.
- The demo pool simplifies borrowing and doesn't accrue interest. The ExitAgent and Reactive logic depend only on the Aave V3 interface.
- Testnet only for the hackathon.
- *As built:* anyone can create agents, and each registry event costs the Reactive contract one reaction. A spammer with many wallets could drain its lREACT budget. Production fix: an arming fee or a minimum stake (see [SECURITY.md](SECURITY.md)).

---

## 9. Demo

**Controls (web app, backed by a server holding the demo borrower key):**

| Button | Action |
|---|---|
| Get test USDC | `DemoUSDC.faucet()` |
| Supply | `DemoPool.supply`, which gives the user aUSDC |
| Arm FirstOut | Create agent, approve aUSDC, set rules |
| Freeze pool | Demo borrower borrows all available cash → 100% utilization |
| Try normal withdraw | The user's direct `withdraw` fails, and the failed tx is shown |
| Repay $X | Demo borrower repays → the full FirstOut loop runs |
| Race mode | After the repay, a manual lender (the demo server wallet, which also has daUSDC supplied) tries a normal withdraw of the same amount after N ms (default 3,000). Its transaction uses a fixed gas limit, so a loss is mined and visible |
| Reset | Repay everything; the pool is back to normal |

**Live timeline per exit:** Repay tx (Base) → `react()` tx (Lasna) → Router callback tx (Base) → USDC received. Each step has a timestamp and explorer link.

**Latency:** `callback block timestamp − origin block timestamp`, reported as p50/p95 over 20+ runs.

*As built:* Base Sepolia blocks are 200 ms but timestamps are whole seconds, so EVIDENCE.md also reports block count × 0.2 s. Result over 24 runs: **p50 1 s / p95 2 s** (timestamps) and **p50 1.0 s / p95 1.4 s** (blocks).

**Bonus:** one exit against the **real Aave V3 pool on Base Sepolia**, if its USDC reserve can be pushed to 100% with faucet collateral.

*As built: no-go.* The reserve holds ~$64.6M of cash at ~10% utilization with no borrow cap. Freezing it would need about $78M of collateral, which faucets can't provide (spike S7). ExitAgent depends only on the Aave V3 interface, and DemoPool's selectors and topics are checked against the live Aave pool.

---

## 10. Tech stack

- **Contracts:** Solidity, Foundry. Reactive contracts use `reactive-lib-omni` and solc 0.8.29; Base contracts can share 0.8.29.
- **Networks:**
  - Reactive Lasna (chain ID 5318007)
  - Base Sepolia (84532)
  - optional Unichain Sepolia (1301)
- **Off-chain:** a TypeScript indexer/API (viem) and demo server (Hono) in `server/`, and a **Vite** + React web app with wagmi/viem in `web/`.
- **Debugging:** Reactive MCP (`get_rc_health`, `trace_reactive_tx`, `validate_subscription`).

---

## 11. Business model (after the hackathon)

- **B2C:** a small fee per successful exit (e.g. 0.1%, capped), or a flat monthly fee per armed position.
- **B2B:** "exit insurance" infrastructure for vault curators, yield products and exchanges that hold lender positions for users.
- **Grants:** the Reactive Circuit program (10–30% REACT bonus on prizes won at other events with real integrations), and ecosystem grants.

---

## 12. Glossary

- **Utilization:** borrowed ÷ total deposited. At 100%, there is no cash to withdraw.
- **aToken (aUSDC):** the receipt token Aave gives lenders; it is redeemable for USDC.
- **Reactive contract:** a contract on Reactive Network that subscribes to events on other chains and sends callbacks.
- **Callback proxy:** the Reactive Network contract on each destination chain that delivers callbacks.
- **ExitAgent:** the user's own tiny contract that can only withdraw their money to them.
