<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="brand/logo-dark.png">
    <img src="brand/logo-light.png" alt="FirstOut" width="420">
  </picture>
</p>

# FirstOut

[![CI](https://github.com/Sayangenri/firstout/actions/workflows/ci.yml/badge.svg)](https://github.com/Sayangenri/firstout/actions/workflows/ci.yml)
![Tests](https://img.shields.io/badge/forge%20tests-94%20%2B%2012%20fork%20passing-brightgreen)
![Coverage](https://img.shields.io/badge/line%20coverage-100%25-brightgreen)
![Mainnet](https://img.shields.io/badge/mainnet-Base%20%2B%20Reactive%20mainnet-blue)
![Testnet](https://img.shields.io/badge/testnet-Base%20Sepolia%20%2B%20Reactive%20Lasna-yellow)

**Get your deposit out of a frozen lending pool the second money comes back.** When an Aave, Compound or Morpho pool hits 100% utilization, a Reactive contract watches for returning cash and, about 1–2 seconds later, withdraws armed lenders' funds **straight to their own wallets**. No bot, no server in the path, never custodial.

*Reactive Omni Buildathon · track **Every Second Counts** · live on **Base mainnet + Reactive mainnet** and on **Base Sepolia + Reactive Lasna**.*

**▶ Live app: [firstout-chi.vercel.app](https://firstout-chi.vercel.app)** · Submission details (every address, full-loop hashes, latency method): **[Submission summary](#submission-summary)**

### Proof: one full testnet loop, three transactions

| ① Origin: borrower repays 363 dUSDC into the frozen pool | ② Reactive: `react()` requests one callback | ③ Callback: Router → ExitAgent → 363 dUSDC to the lender |
|---|---|---|
| Base Sepolia [`0x23458166…0823`](https://sepolia.basescan.org/tx/0x23458166ef26bc458a540ee4f4b7b83aed20440146c9be42a6d8cb10c8500823) | Reactive Lasna [`0x94c73591…f5cf`](https://lasna.reactscan.net/tx/0x94c7359105b062ad43a82685e4879b37cc879abbcb62a6827439c45b8924f5cf) | Base Sepolia [`0xe029e109…ad22`](https://sepolia.basescan.org/tx/0xe029e109bfb19cf64a82d2f1497720bbba3712a9454713adee95a9fb5957ad22) |

### Measured latency over the full loop (testnet: 46/46 live runs delivered; mainnet: see [Submission summary](#submission-summary))

| | p50 | p95 | max |
|---|---|---|---|
| Origin block → callback block, **block timestamps** | **1 s** | **2 s** | 3 s |
| Origin block → callback block, **block count × 0.2 s** | **1.0 s** | **2.4 s** | 2.6 s |

**How it's measured:** both ends are on Base Sepolia. Latency is the callback block's timestamp minus the origin `Repay` block's timestamp. Base timestamps are whole seconds but blocks come every 200 ms, so we also report block distance × 0.2 s. Runs are produced by `scripts/live-loop.ts` and recorded in [evidence/runs.jsonl](evidence/runs.jsonl).

Every run, with explorer links, is in **[EVIDENCE.md](EVIDENCE.md)**. **[▶ Try it](#run-it-locally)** (local), or verify a loop yourself in 2 minutes ([how](#verify-a-loop-yourself)).

---

## Submission summary

Everything a judge needs in one place. All figures are from on-chain data; every row links to an explorer.

| | |
|---|---|
| **Track** | Every Second Counts |
| **Live app** | https://firstout-chi.vercel.app (Analytics → Mainnet / Testnet demo lists every loop) |
| **Networks** | Reactive **mainnet** (1597) → Base mainnet (8453) · Reactive **Lasna** (5318007) → Base Sepolia (84532) |
| **Protocols on mainnet** | Aave V3 (USDC), Compound V3 (cUSDCv3), Morpho Blue (WETH/USDC) |
| **Fee model** | 0.10% of each exit, only when an agent gets a lender's money out (proposed; the deployed contracts pay 100% to the lender) |

### Deployed contracts: Reactive mainnet → Base mainnet

| Contract | Chain | Aave V3 · USDC | Compound V3 · cUSDCv3 | Morpho Blue · WETH/USDC |
|---|---|---|---|---|
| `FirstOutReactive` | Reactive mainnet | [`0x1Da9e2d7b9fb55b3419fAaEf3Ab55B11f95f405d`](https://reactscan.net/address/0x1Da9e2d7b9fb55b3419fAaEf3Ab55B11f95f405d) | [`0x82801a4928B67b8131F500434457E618AFfFDB66`](https://reactscan.net/address/0x82801a4928B67b8131F500434457E618AFfFDB66) | [`0xA85b9cdDc5a43e0739CC5aAAAf18926D83B0C72F`](https://reactscan.net/address/0xA85b9cdDc5a43e0739CC5aAAAf18926D83B0C72F) |
| `FirstOutRouter` (callback receiver) | Base | [`0x82801a4928B67b8131F500434457E618AFfFDB66`](https://basescan.org/address/0x82801a4928B67b8131F500434457E618AFfFDB66) | [`0x480134c80EED05bFEb7ab7aF5CcC213BcBCc73dc`](https://basescan.org/address/0x480134c80EED05bFEb7ab7aF5CcC213BcBCc73dc) | [`0x61fEbFeB04A98DD70f2DEE96443Fead0861c8119`](https://basescan.org/address/0x61fEbFeB04A98DD70f2DEE96443Fead0861c8119) |
| `ExitAgentFactory` | Base | [`0x1Da9e2d7b9fb55b3419fAaEf3Ab55B11f95f405d`](https://basescan.org/address/0x1Da9e2d7b9fb55b3419fAaEf3Ab55B11f95f405d) | [`0x41a9fAcd0f6353cE3ae28880CD5fD7e3FAbD623c`](https://basescan.org/address/0x41a9fAcd0f6353cE3ae28880CD5fD7e3FAbD623c) | [`0x48F74Ac2E27A588EDa2D4615b3A337cfFc287E79`](https://basescan.org/address/0x48F74Ac2E27A588EDa2D4615b3A337cfFc287E79) |
| Agent implementation | Base | [`0x79E832dc632F882CB97555e75678a0e42feCB84B`](https://basescan.org/address/0x79E832dc632F882CB97555e75678a0e42feCB84B) (`ExitAgent`) | [`0x2f4aaaC474C8c7bCAc7a40cDcFAa93eEA53cd0BC`](https://basescan.org/address/0x2f4aaaC474C8c7bCAc7a40cDcFAa93eEA53cd0BC) (`CometExitAgent`) | [`0xaE4F9d7c883065db88Fab6E4fb729ab17b45b68a`](https://basescan.org/address/0xaE4F9d7c883065db88Fab6E4fb729ab17b45b68a) (`MorphoBlueExitAgent`) |
| Listening agent | Base | [`0x6512Ac1d9eD923014a0889bAA9da00555709D280`](https://basescan.org/address/0x6512Ac1d9eD923014a0889bAA9da00555709D280) | [`0xf4dC10327Dc07219ecD57f0f8DFfEf24bcbFb44d`](https://basescan.org/address/0xf4dC10327Dc07219ecD57f0f8DFfEf24bcbFb44d) | [`0x2422ee790EDCe7D9Db742b936C77cd6580eE38D8`](https://basescan.org/address/0x2422ee790EDCe7D9Db742b936C77cd6580eE38D8) |
| Watched market (real, not ours) | Base | Pool [`0xA238Dd80C259a72e81d7e4664a9801593F98d1c5`](https://basescan.org/address/0xA238Dd80C259a72e81d7e4664a9801593F98d1c5) | Comet [`0xb125E6687d4313864e53df431d5425969c15Eb2F`](https://basescan.org/address/0xb125E6687d4313864e53df431d5425969c15Eb2F) | Morpho [`0xBBBBBbbBBb9cC5e90e3b3Af64bdAF62C37EEFFCb`](https://basescan.org/address/0xBBBBBbbBBb9cC5e90e3b3Af64bdAF62C37EEFFCb), market `0x8793cf302b8ffd655ab97bd1c695dbd967807e8367a65cb2f4edaf1380ba1bda` |

Shared: USDC [`0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913`](https://basescan.org/address/0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913) · aBasUSDC [`0x4e65fE4DbA92790696d040ac24Aa414708F5c0AB`](https://basescan.org/address/0x4e65fE4DbA92790696d040ac24Aa414708F5c0AB) · Reactive callback proxy (Base) [`0xCc780DdE33f56f55dE778D42c930959374a4a068`](https://basescan.org/address/0xCc780DdE33f56f55dE778D42c930959374a4a068) · system contract `0x8888888888888888888888888888888888888888` (Reactive). Deployer `0x02Df791F9be86f987402FF7BD94983D1Dd7d1E7F`.

### Deployed contracts: Reactive Lasna → Base Sepolia

| Contract | Chain | Address |
|---|---|---|
| `FirstOutReactive` | Reactive Lasna | [`0xBa0380bDfA30e980De4f58630DBAdF2C3f785eF4`](https://lasna.reactscan.net/address/0xBa0380bDfA30e980De4f58630DBAdF2C3f785eF4) |
| `FirstOutRouter` (callback receiver) | Base Sepolia | [`0xcA9117b4eEc3bd5104D1a316E628D15Bfa715117`](https://sepolia.basescan.org/address/0xcA9117b4eEc3bd5104D1a316E628D15Bfa715117) |
| `ExitAgentFactory` | Base Sepolia | [`0x20C32b1578f7b06540841F3D335A83e5Ab233Db6`](https://sepolia.basescan.org/address/0x20C32b1578f7b06540841F3D335A83e5Ab233Db6) |
| `ExitAgent` (implementation) | Base Sepolia | [`0xa555b0716B9332369498D169186a2E101e3599eE`](https://sepolia.basescan.org/address/0xa555b0716B9332369498D169186a2E101e3599eE) |
| `DemoPool` (Aave V3 signatures) · dUSDC · daUSDC | Base Sepolia | [`0x894Bf5099652c33e213EF7CD941a2E597C2c135c`](https://sepolia.basescan.org/address/0x894Bf5099652c33e213EF7CD941a2E597C2c135c) · [`0x7cE3f2041ee161505636d584C134879A22598041`](https://sepolia.basescan.org/address/0x7cE3f2041ee161505636d584C134879A22598041) · [`0xaa3D0318CC96266c9ecc56b862FF7C657dACFc5C`](https://sepolia.basescan.org/address/0xaa3D0318CC96266c9ecc56b862FF7C657dACFc5C) |
| Reactive callback proxy | Base Sepolia | [`0x476F44b11F5C942c58f4c8E3d0300E5710743585`](https://sepolia.basescan.org/address/0x476F44b11F5C942c58f4c8E3d0300E5710743585) |

### Full-loop transactions: origin event → `react()` → callback

**Mainnet, real exits (USDC paid to the lender's wallet in the callback; 6 so far, two per protocol, each triggered by someone else's refill):**

| Protocol | ① Origin event (Base) | ② `react()` (Reactive mainnet) | ③ Callback + exit (Base) | Latency | Exited |
|---|---|---|---|---|---|
| Aave V3 | [`0x4066a67979dbcbe09979f76417972aa2fe07e256ad4933261b99c5b1278efa36`](https://basescan.org/tx/0x4066a67979dbcbe09979f76417972aa2fe07e256ad4933261b99c5b1278efa36) | [`0x94efea38ead3c38df193bab6ebd123930f857bbefe254c662680b4aa23b056f6`](https://reactscan.net/tx/0x94efea38ead3c38df193bab6ebd123930f857bbefe254c662680b4aa23b056f6) | [`0xcb96b7320db2b5f7f96d91ba82680b1b17d2cc161823330199443ccc3cbc37e3`](https://basescan.org/tx/0xcb96b7320db2b5f7f96d91ba82680b1b17d2cc161823330199443ccc3cbc37e3) | 1.4 s | 0.999999 USDC |
| Compound V3 | [`0x36cf61e2a74ef3c072ba6c59a8e3285ae107cdf883ac69f9bdf4b528984a9d2c`](https://basescan.org/tx/0x36cf61e2a74ef3c072ba6c59a8e3285ae107cdf883ac69f9bdf4b528984a9d2c) | [`0x9e1288fccea190a27c711700382ec0a7c7b55425545925020402e4c0ee0bb8d1`](https://reactscan.net/tx/0x9e1288fccea190a27c711700382ec0a7c7b55425545925020402e4c0ee0bb8d1) | [`0x235dcd4d9af971a078d1a9c01c8aa7c8bf1ff26aa59b06fbdb138f56ab026b10`](https://basescan.org/tx/0x235dcd4d9af971a078d1a9c01c8aa7c8bf1ff26aa59b06fbdb138f56ab026b10) | 1.6 s | 1.000000 USDC |
| Morpho Blue | [`0xf3e32c1a7c327d35bdb069d98f90f9df2343c0e6419465865614795751537ffd`](https://basescan.org/tx/0xf3e32c1a7c327d35bdb069d98f90f9df2343c0e6419465865614795751537ffd) | [`0x710d83737f3268b9245fb088e63ff7cd896028aa89c6bbb5071c022f33057c1d`](https://reactscan.net/tx/0x710d83737f3268b9245fb088e63ff7cd896028aa89c6bbb5071c022f33057c1d) | [`0x3e2430c3e6d13f82137ae6fb131037efd2c5de11fa0cb5d7fa0246ffd03d995e`](https://basescan.org/tx/0x3e2430c3e6d13f82137ae6fb131037efd2c5de11fa0cb5d7fa0246ffd03d995e) | 2.0 s | 1.000000 USDC |
| Aave V3 (2nd) | [`0xe8f6a2e20208564ecdf5cd904bf8c5a7acbbb09bc875f19d1731062ba58a9bc5`](https://basescan.org/tx/0xe8f6a2e20208564ecdf5cd904bf8c5a7acbbb09bc875f19d1731062ba58a9bc5) | [`0xb67231d160e772e38b25c49afcf5fabe5c894cef0648edff83da2f81e4f72f43`](https://reactscan.net/tx/0xb67231d160e772e38b25c49afcf5fabe5c894cef0648edff83da2f81e4f72f43) | [`0x2e102c136eeb749372867252f83aa1d6c81f517bc2a6a383f02915c8c336b30e`](https://basescan.org/tx/0x2e102c136eeb749372867252f83aa1d6c81f517bc2a6a383f02915c8c336b30e) | 1.6 s | 0.999999 USDC |
| Compound V3 (2nd) | [`0xd5e25899fba9a5ba382086ec346304603b3aa4c52364b8b2811b859cb44a43ae`](https://basescan.org/tx/0xd5e25899fba9a5ba382086ec346304603b3aa4c52364b8b2811b859cb44a43ae) | [`0x29c98596c86ad13ee96c4570bf65d127ea5879ccb0c70fdc1cab473ba6f8bff9`](https://reactscan.net/tx/0x29c98596c86ad13ee96c4570bf65d127ea5879ccb0c70fdc1cab473ba6f8bff9) | [`0x1f565f5c974d67cb12a7523aded361deb33c0a6d4e50ff3912ed8971e2472e62`](https://basescan.org/tx/0x1f565f5c974d67cb12a7523aded361deb33c0a6d4e50ff3912ed8971e2472e62) | 1.6 s | 1.000000 USDC |
| Morpho Blue (2nd) | [`0x861ffd56ba9812cdc4c29c6d9a6d605b623419c4c21020ad6a342ecf617b9fef`](https://basescan.org/tx/0x861ffd56ba9812cdc4c29c6d9a6d605b623419c4c21020ad6a342ecf617b9fef) | [`0xb2b9114026b8cbdaa92c2713274e2e97c6dd787ddb1c9b5943c59b8fd7f5b11d`](https://reactscan.net/tx/0xb2b9114026b8cbdaa92c2713274e2e97c6dd787ddb1c9b5943c59b8fd7f5b11d) | [`0x7ed3dd978e6e510f997f3636860229a3ef3b8bf5e1af9da36b41c08d22d9077a`](https://basescan.org/tx/0x7ed3dd978e6e510f997f3636860229a3ef3b8bf5e1af9da36b41c08d22d9077a) | 1.4 s | 1.000000 USDC |

**Testnet (frozen pool, 363 dUSDC repaid → 363 dUSDC exited):**

| ① Repay (Base Sepolia) | ② `react()` (Lasna) | ③ Callback + exit (Base Sepolia) | Latency |
|---|---|---|---|
| [`0x23458166ef26bc458a540ee4f4b7b83aed20440146c9be42a6d8cb10c8500823`](https://sepolia.basescan.org/tx/0x23458166ef26bc458a540ee4f4b7b83aed20440146c9be42a6d8cb10c8500823) | [`0x94c7359105b062ad43a82685e4879b37cc879abbcb62a6827439c45b8924f5cf`](https://lasna.reactscan.net/tx/0x94c7359105b062ad43a82685e4879b37cc879abbcb62a6827439c45b8924f5cf) | [`0xe029e109bfb19cf64a82d2f1497720bbba3712a9454713adee95a9fb5957ad22`](https://sepolia.basescan.org/tx/0xe029e109bfb19cf64a82d2f1497720bbba3712a9454713adee95a9fb5957ad22) | 1.0 s |

All 46 testnet runs are in [EVIDENCE.md](EVIDENCE.md); all mainnet loops are listed live on the [Analytics → Mainnet](https://firstout-chi.vercel.app/analytics#mainnet) tab.

### Latency: what we measured and how

| Network | Loops | p50 | p95 |
|---|---|---|---|
| Mainnet (Base → Reactive mainnet → Base) | 284 full loops, 6 real exits (Dec 12) | **1.6 s** | **3.4 s** |
| Testnet (Base Sepolia → Lasna → Base Sepolia) | 46/46 runs delivered | **1.0 s** | **2.4 s** |

- **One clock.** The origin event and the callback are both on Base, so latency is measured on a single chain with no cross-chain clock skew.
- **Two numbers.** Base makes a block every 0.2 s but block timestamps are whole seconds, so the primary figure is *block distance × 0.2 s*; we also report the timestamp difference (testnet p50 1 s).
- **Matching.** Each callback carries the origin transaction hash, so every callback is tied to exactly one origin event and one `react()` transaction.
- **Sources.** Testnet runs: [`scripts/live-loop.ts`](scripts/live-loop.ts) → [`evidence/runs.jsonl`](evidence/runs.jsonl). Mainnet: indexed live from the Router's `Batch` events by [`server/src/mainnet.ts`](server/src/mainnet.ts).

### Fees earned at 0.10%

| Network | Exited by agents | Fee at 0.10% |
|---|---|---|
| Mainnet | 6.00 USDC in 6 real exits | $0.006 (not collected: the fee isn't in the deployed contracts yet) |
| Testnet | 27,030 dUSDC in 67 exits | 27.03 dUSDC |

## Contents

[Submission summary](#submission-summary) · [The problem](#the-problem) · [Previous incidents](#previous-incidents) · [What FirstOut does](#what-firstout-does) · [How it works](#how-it-works) · [Why Reactive](#why-reactive) · [Supported lending protocols](#supported-lending-protocols) · [How to use it](#how-to-use-it) · [Contracts and addresses](#contracts-and-addresses) · [User rules](#user-rules) · [Security model](#security-model) · [Honest limits](#honest-limits) · [Run it locally](#run-it-locally) · [Verify a loop yourself](#verify-a-loop-yourself) · [Tests](#tests) · [Repository layout](#repository-layout) · [Credits](#credits)

## The problem

When a lending pool reaches **100% utilization**, every dollar lenders deposited has been borrowed out, and lenders **can't withdraw**. Each time a borrower repays, a little cash returns, and the **fastest wallet takes it**, usually within seconds. Big players run private bots. Normal users refresh the app and lose.

**The pattern:** a pool freezes → small refills arrive → bots take them in seconds → retail is last.

## Previous incidents

Real freezes from the last 13 months, from public reporting. Figures differ between sources, so ranges are shown where they disagree.

| When | Incident | What lenders faced | Sources |
|---|---|---|---|
| **Nov 28–30, 2026** | **USD1 / Dolomite** | The USD1 pool hit ~100% utilization with **~$91–105M deposited and under $10 withdrawable**. World Liberty repaid $26M in ten payments, and nearly all of each was gone **within a minute**. One 2.1M refill was taken in **24 seconds**, and one wallet captured $23.2M. A large borrower could net its own debt against its own deposit (~$60M), but ordinary lenders couldn't. | [Bitquery](https://www.bitquery.io/investigations/usd1-dolomite-pool-stuck-lenders) · [Crypto Briefing](https://cryptobriefing.com/crypto-borrowers-cut-debt-world-liberty-pool/) · [Business Model Analyst](https://businessmodelanalyst.com/world-liberty-usd1-pool-lenders-stuck-netting/) |
| **Nov 2026** | **Sky stUSDS** | 100% utilization. **$161.6M of assets, about $60K withdrawable (99.96% unavailable)**, even at a ~25–30% yield. The practical exit was selling on Curve at a discount (~11% reported). | [Crypto Briefing](https://cryptobriefing.com/sky-stusds-yield-25-zero-liquidity/) · [Crypto Briefing (discount)](https://cryptobriefing.com/stusds-holders-11-discount-curve-sky/) · [edgeX](https://pro.edgex.exchange/en-US/news/article/sky-stusds-vault-99-96-assets-locked) |
| **Apr 18, 2026** | **Aave / KelpDAO rsETH exploit** | Unbacked rsETH was used to borrow WETH, followed by a bank run (~$5.4B left within hours). Aave V3 WETH liquidity on Ethereum Core fell **from $689M to $1.5M in two hours**, and WETH hit 100% utilization on several deployments, so withdrawals failed or were delayed. Aave's Guardian freeze blocked new supply and borrows but **did not unlock withdrawals**. | [Glassnode](https://insights.glassnode.com/anatomy-of-a-liquidity-freeze/) · [Bitcoin.com](https://news.bitcoin.com/defi-lender-aave-battles-withdrawal-crisis-after-kelpdao-rseth-exploit/) · [Coin Metrics](https://coinmetrics.substack.com/p/state-of-the-network-issue-365) |
| **Nov 2025** | **Stream Finance xUSD → Elixir deUSD** | A $93M loss and ~$285M of exposure across Euler, Morpho, Silo and Gearbox. Euler's TelosC USDT vault and dozens of other vaults hit **100% utilization**. Compound **paused** USDC/USDS/USDT withdrawals on Ethereum on Gauntlet's advice. | [Sentora](https://sentora.com/research/articles/defi-s-november-liquidity-crunch-causes-and-impacts) · [The Defiant](https://thedefiant.io/news/defi/how-stream-finance-s-collapse-exposed-defi-s-looping-yield-bubble) · [The Defiant (Compound)](https://thedefiant.io/news/defi/compound-resumes-withdrawals-from-usdc-usds-markets-after-gauntlet-proposal) · [The Block](https://www.theblock.co/post/377961/elixir-sunsets-deusd-synthetic-stablecoin-following-stream-finance-unwinding-aims-full-redemptions) |

### How FirstOut would have reduced the damage, and where it couldn't

FirstOut doesn't create cash. It changes **who gets the cash that comes back**: armed lenders are first in line about 1–2 s after each refill, automatically, with no bot of their own. In the incidents above:

| Incident | Did cash come back? | With FirstOut armed |
|---|---|---|
| USD1 / Dolomite | **Yes:** $26M of repayments in ten tranches, each drained within a minute by the fastest wallets | ✅ **Helps.** Each tranche's `Repay` event triggers armed agents in ~1–2 s. Small lenders compete at bot speed instead of refreshing the app, and the round-robin rotation spreads tranches across them (in our v2 evidence runs two equal lenders split refills 12/12). |
| Sky stUSDS | **Slowly**, as borrowers repay | ✅ **Helps.** Every repayment lands in a fully utilized pool, which is exactly FirstOut's trigger. The alternative was selling at a ~11% discount on Curve. |
| Aave / KelpDAO (WETH) | **Yes:** repays and fresh supply arrived as markets rebuilt (WETH liquidity was back to ~$620M by May) | ✅ **Helps.** Aave's withdrawals stayed open during the Guardian freeze, so `withdraw` works the moment cash returns. FirstOut depends only on Aave V3's interface. |
| Stream / Elixir, **Euler and Morpho vaults** at 100% | Partially | ✅ **Helps** wherever the pool exposes Aave-style `Repay`/`Supply` events and `withdraw`. Other vault designs would need an adapter. |
| Stream / Elixir, **Compound pause** | No: withdrawals were **paused by governance** | ❌ **Can't help.** When a protocol disables `withdraw`, nobody can exit, bots included. |
| **Netting** (Dolomite) and **bad debt** (KelpDAO) | No cash returns to the pool | ❌ **Can't help.** Netting and losses move no cash back into the pool, so there's nothing to race for. |

**In one line:** in every freeze where repayments trickle back (the common case), FirstOut turns "bots take it in seconds" into "armed lenders take it in about a second, fairly". It can't beat a governance pause, losses, or a bot in the same block as the refill.

## What FirstOut does

1. A lender keeps lending as usual and holds aUSDC **in their own wallet**.
2. They **arm FirstOut** once: they create their personal `ExitAgent` (a minimal clone), approve their aUSDC to it, and set a few rules.
3. When cash returns to the frozen pool (`Repay` or `Supply` on the watched reserve), **`FirstOutReactive` on Reactive Lasna** sees the event and sends **one callback** to `FirstOutRouter` on Base Sepolia.
4. The Router calls each armed agent. Each agent pulls the owner's approved aUSDC and calls `pool.withdraw(asset, amount, owner)`, so **the USDC lands in the lender's wallet in that same transaction**.

FirstOut never holds user funds (the "Option B" design). It's for **lenders only**.

## How it works

![FirstOut architecture: a refill on Base reaches FirstOutReactive on Reactive, which calls back the router and the lenders' ExitAgents on Base](docs/architecture.png)

The same flow as diagrams (source of the image above: [docs/architecture.html](docs/architecture.html)):

```mermaid
flowchart LR
  subgraph BASE[Base Sepolia]
    POOL[DemoPool<br/>Aave V3 interface]
    FAC[ExitAgentFactory]
    RT[FirstOutRouter<br/>callback receiver]
    AG[ExitAgent clones<br/>one per lender]
    PX[Reactive callback proxy]
  end
  subgraph LASNA[Reactive Lasna]
    RC[FirstOutReactive<br/>subscriptions · registry · react]
  end
  POOL -- Repay / Supply<br/>topic1 = USDC --> RC
  FAC -- AgentArmed / Updated / Disarmed --> RC
  RC -- requestCallbackV_1_0<br/>Router.execute(0, agents, block, tx) --> PX
  PX -- execute(rvmId = RC, …) --> RT
  RT -- exit(originBlock, originTx) --> AG
  AG -- transferFrom aUSDC, withdraw --> POOL
  POOL -- USDC --> U[Lender wallet]
```

```mermaid
sequenceDiagram
  participant B as Borrower
  participant P as DemoPool (Base)
  participant R as FirstOutReactive (Lasna)
  participant X as Callback proxy (Base)
  participant T as FirstOutRouter (Base)
  participant A as ExitAgent (Base)
  participant U as Lender wallet
  B->>P: repay(USDC, amount)
  P-->>R: Repay log (subscription, filtered by reserve)
  R->>R: react(): dedupe, pick active agents with minChunk ≤ amount (round-robin, cap 10)
  R->>X: requestCallbackV_1_0(Router.execute(address(0), agents, originBlock, originTx))
  X->>T: execute(RC address injected as first arg, …)
  T->>A: exit(originBlock, originTx) per agent (try/catch)
  A->>P: aUSDC.transferFrom(owner → agent), pool.withdraw(USDC, amt, owner)
  P->>U: USDC
```

Details, including the event and topic table, callback payload format and gas numbers, are in **[docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)**.

## Why Reactive

- **No keeper, bot or server in the execution path.** One on-chain contract on Reactive Lasna subscribes to the pool's events, keeps the registry of armed agents (built from the factory's events), and dispatches. Nobody has to run, fund or trust an off-chain bot.
- **About 1 s from event to action.** Measured over the *full* loop, from the origin block to the callback block on Base Sepolia: p50 1 s, p95 2 s by timestamp; 1.2 s / 2.6 s by block count over 36 runs ([evidence](EVIDENCE.md)).
- **One callback serves every armed lender.** The reactive contract batches agents into a single `Router.execute`. Only one contract on Base pays for callbacks, and only one contract checks the Reactive identity.
- **Filtering happens in the network.** Repays on other reserves never reach `react()`, so they cost nothing (proven with Reactive MCP `trace_origin_event`, [spike S5](spike/RESULTS.md#s5-topic-filtering)).

## Contracts and addresses

Source: [`deployments/base-sepolia.json`](deployments/base-sepolia.json), [`deployments/lasna.json`](deployments/lasna.json). The Base contracts are verified on Sourcify.

| Contract | Chain | Address |
|---|---|---|
| `DemoUSDC` (dUSDC, 6 decimals, faucet) | Base Sepolia | [`0x7cE3f2041ee161505636d584C134879A22598041`](https://sepolia.basescan.org/address/0x7cE3f2041ee161505636d584C134879A22598041) |
| `DemoPool` (Aave V3 signatures) | Base Sepolia | [`0x894Bf5099652c33e213EF7CD941a2E597C2c135c`](https://sepolia.basescan.org/address/0x894Bf5099652c33e213EF7CD941a2E597C2c135c) |
| `DemoAToken` (daUSDC, holds the cash) | Base Sepolia | [`0xaa3D0318CC96266c9ecc56b862FF7C657dACFc5C`](https://sepolia.basescan.org/address/0xaa3D0318CC96266c9ecc56b862FF7C657dACFc5C) |
| `ExitAgentFactory` | Base Sepolia | [`0x20C32b1578f7b06540841F3D335A83e5Ab233Db6`](https://sepolia.basescan.org/address/0x20C32b1578f7b06540841F3D335A83e5Ab233Db6) |
| `ExitAgent` (implementation) | Base Sepolia | [`0xa555b0716B9332369498D169186a2E101e3599eE`](https://sepolia.basescan.org/address/0xa555b0716B9332369498D169186a2E101e3599eE) |
| `FirstOutRouter` | Base Sepolia | [`0xcA9117b4eEc3bd5104D1a316E628D15Bfa715117`](https://sepolia.basescan.org/address/0xcA9117b4eEc3bd5104D1a316E628D15Bfa715117) |
| `FirstOutReactive` | Reactive Lasna | [`0xBa0380bDfA30e980De4f58630DBAdF2C3f785eF4`](https://lasna.reactscan.net/address/0xBa0380bDfA30e980De4f58630DBAdF2C3f785eF4) |
| Reactive callback proxy (official, Omni) | Base Sepolia | [`0x476F44b11F5C942c58f4c8E3d0300E5710743585`](https://sepolia.basescan.org/address/0x476F44b11F5C942c58f4c8E3d0300E5710743585) |
| Reactive system contract | Reactive Lasna | `0x8888888888888888888888888888888888888888` |

The first deployment (v1) is archived in [`deployments/v1/`](deployments/v1/). It's paused and its agents are disarmed. It revealed a fairness bug that was then fixed (see [EVIDENCE.md](EVIDENCE.md#fairness-between-lenders)).

### Mainnet: listening on real Aave V3, Compound V3 and Morpho Blue markets (unaudited)

The same FirstOut code also runs on **mainnet**, watching the real **Aave V3, Compound V3 and Morpho Blue** markets on Base from **Reactive mainnet**. The Aave stack is below; the others follow. No demo contracts are involved. Source: [`deployments/base-mainnet.json`](deployments/base-mainnet.json), [`deployments/reactive-mainnet.json`](deployments/reactive-mainnet.json), deployed with [`script/DeployMainnet.s.sol`](script/DeployMainnet.s.sol).

| Contract | Chain | Address |
|---|---|---|
| `FirstOutReactive` (subscribed to Aave `Repay`/`Supply` for USDC) | Reactive mainnet (1597) | [`0x1Da9e2d7b9fb55b3419fAaEf3Ab55B11f95f405d`](https://reactscan.net/address/0x1Da9e2d7b9fb55b3419fAaEf3Ab55B11f95f405d) |
| `ExitAgentFactory` | Base (8453) | [`0x1Da9e2d7b9fb55b3419fAaEf3Ab55B11f95f405d`](https://basescan.org/address/0x1Da9e2d7b9fb55b3419fAaEf3Ab55B11f95f405d) |
| `ExitAgent` (implementation) | Base | [`0x79E832dc632F882CB97555e75678a0e42feCB84B`](https://basescan.org/address/0x79E832dc632F882CB97555e75678a0e42feCB84B) |
| `FirstOutRouter` | Base | [`0x82801a4928B67b8131F500434457E618AFfFDB66`](https://basescan.org/address/0x82801a4928B67b8131F500434457E618AFfFDB66) |
| Listening `ExitAgent` (99% threshold, 10,000 USDC minimum refill, no position) | Base | [`0x6512Ac1d9eD923014a0889bAA9da00555709D280`](https://basescan.org/address/0x6512Ac1d9eD923014a0889bAA9da00555709D280) |
| Aave V3 Pool · USDC · aBasUSDC (real, not ours) | Base | `0xA238…d1c5` · `0x8335…2913` · `0x4e65…F0aB` |
| Reactive callback proxy (official) | Base | `0xCc780DdE33f56f55dE778D42c930959374a4a068` |

(The factory and the reactive contract share an address because each was the deployer's first transaction on its chain.)

**Compound V3 and Morpho Blue** ([`deployments/compound-*`](deployments/), [`deployments/morpho-*`](deployments/)):

| Contract | Compound V3 (cUSDCv3) | Morpho Blue (WETH/USDC market) |
|---|---|---|
| `FirstOutReactive` (Reactive mainnet) | [`0x82801a49…DB66`](https://reactscan.net/address/0x82801a4928B67b8131F500434457E618AFfFDB66) | [`0xA85b9cdD…C72F`](https://reactscan.net/address/0xA85b9cdDc5a43e0739CC5aAAAf18926D83B0C72F) |
| `ExitAgentFactory` (Base) | [`0x41a9fAcd…623c`](https://basescan.org/address/0x41a9fAcd0f6353cE3ae28880CD5fD7e3FAbD623c) | [`0x48F74Ac2…7E79`](https://basescan.org/address/0x48F74Ac2E27A588EDa2D4615b3A337cfFc287E79) |
| `FirstOutRouter` (Base) | [`0x480134c8…73dc`](https://basescan.org/address/0x480134c80EED05bFEb7ab7aF5CcC213BcBCc73dc) | [`0x61fEbFeB…8119`](https://basescan.org/address/0x61fEbFeB04A98DD70f2DEE96443Fead0861c8119) |
| Listening agent (99%, no position) | [`0xf4dC1032…b44d`](https://basescan.org/address/0xf4dC10327Dc07219ecD57f0f8DFfEf24bcbFb44d) | [`0x2422ee79…38D8`](https://basescan.org/address/0x2422ee790EDCe7D9Db742b936C77cd6580eE38D8) |
| Watched market (real, not ours) | Comet `0xb125…Eb2F` | Morpho Blue `0xBBBB…FFCb`, market `0x8793cf30…1bda` |

**What it shows.** Aave Base USDC sits around 90% utilization today, so it isn't frozen. The armed agent holds no position and has a 99% threshold. Each real refill of 10,000 USDC or more therefore runs the full loop on mainnet, and the agent correctly declines: real Aave `Repay`/`Supply` on Base → `react()` on Reactive mainnet → callback → `ExitAgent` emits `Skipped(BelowThreshold)`. No user money is involved.

**First mainnet loops** (all three transactions each, more in [EVIDENCE.md](EVIDENCE.md#mainnet-real-aave-v3-on-base--reactive-mainnet)):

| # | ① Real Aave `Supply` (Base) | Refill | ② `react()` (Reactive mainnet) | ③ Callback (Base) | Latency | Agent |
|---|---|---|---|---|---|---|
| 1 | [`0x6b1e4d95…69c8`](https://basescan.org/tx/0x6b1e4d9524b0e31c7cd575f83f335df6d5dbd8acf9a8e4176f43d61151ae69c8) | 13,151.88 USDC | [`0x40dff1eb…4e92`](https://reactscan.net/tx/0x40dff1eb43a37a34b1b9cceb6f17310a9b559af97147fb9269355c2a28ff4e92) | [`0xe57bbbd1…5d5d`](https://basescan.org/tx/0xe57bbbd121fe48b4b2fad83b946ea1da9d4e38fee11ec6e057db42ee0f255d5d) | 6 blocks = 1.2 s (1 s by timestamp) | `Skipped(BelowThreshold)` |
| 2 | [`0x39a85fd4…c3c9`](https://basescan.org/tx/0x39a85fd45ee79d353278801893dc87298774650d6c4121c891ffb228fab2c3c9) | 90,426.51 USDC | [`0x39b9ef04…52ce`](https://reactscan.net/tx/0x39b9ef040229579007142b19dbc0dfe266051bf383935708e5b09c9c934752ce) | [`0xb2a64e56…ca41`](https://basescan.org/tx/0xb2a64e564690ffb546d0f1794c5af400ebd0aaf2911b73585e3f16beeab4ca41) | 9 blocks = 1.8 s (2 s by timestamp) | `Skipped(BelowThreshold)` |

### Real exits on mainnet

To show the exit path, not just the listening path, each agent was given a **1 USDC position** and set to exit on the next refill (threshold 0%, minimum 0.9 USDC), then switched back to listening once it fired. The USDC goes straight to the owner's wallet in the callback transaction; the agent never holds it.

| Protocol | ① Real refill (Base) | ② `react()` (Reactive mainnet) | ③ Exit callback (Base) | Latency | Paid to owner |
|---|---|---|---|---|---|
| **Aave V3** | `Supply` 1.98 USDC · [`0x4066a679…fa36`](https://basescan.org/tx/0x4066a67979dbcbe09979f76417972aa2fe07e256ad4933261b99c5b1278efa36) | [`0x94efea38…56f6`](https://reactscan.net/tx/0x94efea38ead3c38df193bab6ebd123930f857bbefe254c662680b4aa23b056f6) | [`0xcb96b732…37e3`](https://basescan.org/tx/0xcb96b7320db2b5f7f96d91ba82680b1b17d2cc161823330199443ccc3cbc37e3) | 7 blocks = 1.4 s (1 s ts) | **0.999999 USDC** |
| **Morpho Blue** | `Repay` 300 USDC · [`0xf3e32c1a…7ffd`](https://basescan.org/tx/0xf3e32c1a7c327d35bdb069d98f90f9df2343c0e6419465865614795751537ffd) | [`0x710d8373…7c1d`](https://reactscan.net/tx/0x710d83737f3268b9245fb088e63ff7cd896028aa89c6bbb5071c022f33057c1d) | [`0x3e2430c3…995e`](https://basescan.org/tx/0x3e2430c3e6d13f82137ae6fb131037efd2c5de11fa0cb5d7fa0246ffd03d995e) | 10 blocks = 2.0 s (2 s ts) | **1.000000 USDC** |
| **Compound V3** | `Supply` 24.99 USDC · [`0x36cf61e2…9d2c`](https://basescan.org/tx/0x36cf61e2a74ef3c072ba6c59a8e3285ae107cdf883ac69f9bdf4b528984a9d2c) | [`0x9e1288fc…b8d1`](https://reactscan.net/tx/0x9e1288fccea190a27c711700382ec0a7c7b55425545925020402e4c0ee0bb8d1) | [`0x235dcd4d…6b10`](https://basescan.org/tx/0x235dcd4d9af971a078d1a9c01c8aa7c8bf1ff26aa59b06fbdb138f56ab026b10) | 8 blocks = 1.6 s (2 s ts) | **1.000000 USDC**, no borrow opened |

A second round on Dec 5 repeated this on all three protocols (Aave 1.6 s, Morpho 1.4 s, Compound 1.6 s), each triggered by a refill from someone else's wallet: 6 real mainnet exits in total. Hashes: [Submission summary](#submission-summary) and [EVIDENCE.md](EVIDENCE.md#real-exits-on-mainnet).

**Where the test money is now.** Every real exit paid its owner's wallet directly. After the second round all of that USDC (3.075967 USDC) was sent from the deployer and listener wallets back to the team's wallet ([`0x815440bb…884a`](https://basescan.org/tx/0x815440bb1d786bc729676f2b954d7fd8c14258ac537530d6c4c25fefdbd9884a), [`0x88901408…4bd8`](https://basescan.org/tx/0x8890140814fe6e3c79d4327d0957ce51bf5d95c9147f30ac95d8086d85434bd8)). The mainnet agents stay armed and keep logging every refill, but with no USDC behind them they record skips, not exits, until someone funds a position again. The six exits above stay on-chain as proof.

**Tested against real Aave.** [`test/fork/AaveBaseFork.t.sol`](test/fork/AaveBaseFork.t.sol) runs the agent against the forked Base market: full exit after interest accrues, repeated partial exits with odd amounts (aToken rounding), and a skip at today's utilization. Run it with `BASE_MAINNET_RPC=https://mainnet.base.org forge test --match-path "test/fork/*"`.

**Limits.** The contracts are **not audited**: don't arm a meaningful position. Every Aave USDC event (~110 per hour) costs the reactive contract a little REACT, so it listens only while funded. When the balance runs out it stops, and nothing else breaks.

## Supported lending protocols

FirstOut works with **three lending protocols**. Each is one *adapter*: an `ExitAgent` subclass that knows how to read the pool and withdraw for the owner, plus the matching event decoding in `FirstOutReactive`. The rules, the safety guarantees and the Router are shared.

| Protocol | Adapter | Lender authorizes the agent with | Exit call (paid straight to the owner) | "Cash came back" events | Mainnet (Base) |
|---|---|---|---|---|---|
| **Aave V3** | [`ExitAgent`](contracts/base/ExitAgent.sol) | `aToken.approve(agent, …)` | `pool.withdraw(asset, amount, owner)` | `Repay` (cash only, not `useATokens`), `Supply`, filtered to the reserve | USDC market · live |
| **Compound V3** | [`CometExitAgent`](contracts/base/CometExitAgent.sol) | `comet.allow(agent, true)` | `comet.withdrawFrom(owner, owner, base, amount)`, never more than the supply balance, so it can't open a borrow | `Supply` (repayments are supplies in Comet) | cUSDCv3 · live |
| **Morpho Blue** | [`MorphoBlueExitAgent`](contracts/base/MorphoBlueExitAgent.sol) | `morpho.setAuthorization(agent, true)` | `morpho.withdraw(market, assets, 0, owner, owner)`, or by shares for a full exit | `Supply`, `Repay`, filtered to one market id | WETH/USDC market · live |

**Tested against the real protocols.** [`test/fork/`](test/fork/) runs every adapter against the live Base mainnet markets (12 tests): full exits after interest accrues, partial and fixed-amount exits, no borrow ever opened, no exit without the lender's authorization, and a skip at today's utilization. [`test/Protocols.t.sol`](test/Protocols.t.sol) covers the reactive decoding for each protocol, including a fuzz test that `react()` never reverts on any log.

**Adding another market** of a supported protocol is a deployment, not a code change: [`script/DeployProtocols.s.sol`](script/DeployProtocols.s.sol) (one factory, router and reactive contract per market). A new protocol is one adapter plus its event shape.

## How to use it

**Testnet (free, about 5 minutes).** MetaMask on Base Sepolia with a little test ETH.
1. **Arm → Testnet demo:** Faucet (10,000 demo dUSDC) → Supply → Create agent → Approve.
2. **Try it:** Freeze the pool, then Repay, and watch your dUSDC land in your wallet about a second later (flight recorder, every tx linked).
3. **Position:** your agent's activity log (fired, exited, or the exact skip reason).

**Mainnet (real money, unaudited, small amounts only).** A wallet on Base mainnet with USDC supplied to Aave V3, Compound V3 or the Morpho Blue WETH/USDC market (supply on the protocol's own app; FirstOut never takes deposits).
1. **Arm → Mainnet:** pick the protocol, set your rules, **Create agent**.
2. **Authorize** your agent: `approve` aUSDC (Aave), `allow` (Compound) or `setAuthorization` (Morpho).
3. It's armed: when that market reaches your threshold and a refill of at least your minimum lands, your agent withdraws to your wallet. **Disarm** or **Revoke** any time.

Mainnet agents fire only while the protocol's reactive contract on Reactive mainnet is funded with REACT; the Arm page shows how much is left.

## User rules

| Rule | Meaning | Default in the UI |
|---|---|---|
| **Utilization threshold** | Act only while the pool is in crisis: utilization ≥ threshold, measured on Base **after** the refill lands | 90% |
| **Amount** | `ALL`, `PERCENT` of the position when the rules were set, or a `FIXED` total maximum | All |
| **Minimum chunk** | Ignore refills smaller than this. The Reactive contract also uses it to pick agents | 1 dUSDC |
| **Active for** | Arming expires automatically | 30 days |
| **Cooldown** | Minimum time between this agent's exits | 0 |

Fixed safety rules that users can't change:
- funds go only to the agent's `owner`;
- only the Router can call `exit()`;
- the Router only accepts the official proxy carrying our Reactive contract's identity;
- no upgradeability and no admin.

## Security model

Full threat table, invariants and limits: **[docs/SECURITY.md](docs/SECURITY.md)**. In short:

- **Non-custodial.** aUSDC stays in the lender's wallet. The agent pulls exactly `min(cash, balance, allowance, rule remaining)` and withdraws **to the owner**, in the same transaction.
- **Two-step authentication on the callback.** `onlyServiceProvider` checks that the caller is the official callback proxy. `onlyCallbackSender(rvmId)` checks that the network-injected address is our `FirstOutReactive`. The Router also only calls agents created by our factory.
- **Never revert for policy.** Agents emit `Skipped(reason)` and return. `react()` never reverts: it ignores unknown, duplicate and malformed logs, decodes raw words, and wraps the callback request in try/catch.
- **Tested:** 94 Foundry tests, plus 12 mainnet-fork tests (unit, fuzz at 1k–5k runs, and 4 invariants including "value only reaches the owner" and "agent holds nothing"). Line coverage is 100%.

## Honest limits

- **It's a race.** FirstOut doesn't create liquidity. It gives small lenders the speed whales already have. Many armed agents compete for the same refill, and a bot in the *same block* as the repay can still win. [Race mode](#run-it-locally) shows both outcomes.
- **Demo pool simplifications.** `DemoPool` has Aave V3's exact function and event signatures (a parity test checks them against selectors and topics read from the live Aave V3 pool on Base Sepolia). But **borrowing has no collateral** (only a `DEMO_BORROWER` role may borrow) and there's **no interest**. `ExitAgent` and `FirstOutReactive` depend only on the Aave V3 interface.
- **No real-Aave run.** The real Aave V3 USDC reserve on Base Sepolia holds ~$64.6M of cash at ~10% utilization, with no borrow cap. Freezing it would take about $78M of collateral, which faucets can't provide ([spike S7](spike/RESULTS.md#s7-real-aave-v3-on-base-sepolia-read-only)). `ExitAgent` computes utilization as `1 − underlying.balanceOf(aToken) / aToken.totalSupply()` and calls only `IPool.withdraw`, so it works unchanged on real Aave.
- **Threshold timing.** Utilization is checked after the refill arrives. A refill that's large relative to the pool can drop utilization below a high threshold, and then agents skip. That's intended: if the pool isn't in crisis, lenders can withdraw themselves.
- **Lenders only.** aTokens used as collateral can't be moved, so borrowers can't use FirstOut.
- **Testnet only.** Base Sepolia and Reactive Lasna. Demo tokens have no value.

## Run it locally

Requirements: [Foundry](https://getfoundry.sh), Node ≥ 22, pnpm.

```bash
git clone --recurse-submodules https://github.com/Sayangenri/firstout && cd firstout
pnpm install
forge test                       # 94 tests: unit, fuzz, invariants, local end-to-end
```

Run the web app and demo server against the **already deployed** testnet contracts:

```bash
cp .env.example .env             # set DEMO_BORROWER_PRIVATE_KEY (a testnet key holding the DEMO_BORROWER role)
pnpm --dir web build
pnpm server                      # http://localhost:8787 (web app + API)
```

Open http://localhost:8787 with MetaMask on **Base Sepolia**:
1. **Try it** → *Get 10,000 dUSDC* → *Supply*.
2. **Arm** → create your agent → approve → set rules.
3. **Try it** → *Freeze* → *Withdraw everything*: it fails (MetaMask predicts this before you sign).
4. *Repay $X*: watch the live timeline, Base → Lasna → Base, with the dUSDC landing in your wallet about 1–2 s later.
5. *Race mode*: a manual withdraw after N ms competes with FirstOut.

To deploy your own copy, use `script/Deploy.s.sol` (DeployBase → DeployReactive → DeployRouter → WireReactive), then run `pnpm seed`, `pnpm live-loop 20` and `pnpm health`. See [PROGRESS.md](PROGRESS.md) for the exact sequence.

> Server-side keys never reach the browser. `scripts/check-bundle.sh` greps the built bundle for every key in `.env` and for secret variable names, and CI runs it on every push.

## Deploy on Vercel

Live: **https://firstout-chi.vercel.app**

```bash
node scripts/build-vercel.mjs          # web build + secret scan + API bundled as one Vercel function
npx vercel deploy --prebuilt --prod
```

The web app is served as static files and the API (`server/src/vercel.ts`) runs as one function. Serverless
instances don't keep background loops, so each indexer refreshes on demand when its route is read: the first
request on a cold instance scans the chain, later ones scan only new blocks. To keep that first scan short, the
build pre-indexes mainnet (`scripts/mainnet-snapshot.ts`) and ships the result with the function, so a cold
instance only scans the blocks since the last deploy. Redeploy every few days to keep that gap small: after about
a week without a deploy, the first `/api/mainnet` request can run past Vercel's 60 s limit. The testnet demo
buttons (Freeze, Repay, Race) need `DEMO_BORROWER_PRIVATE_KEY` in the Vercel project's environment variables;
without it they answer that demo actions are off and everything else works.

## Verify a loop yourself

1. Open any run in [EVIDENCE.md](EVIDENCE.md), e.g. run #4.
2. **Origin** ([Base tx](https://sepolia.basescan.org/tx/0x23458166ef26bc458a540ee4f4b7b83aed20440146c9be42a6d8cb10c8500823)), Logs tab: `DemoPool` emitted `Repay(reserve = dUSDC, …, amount = 363000000)`. Note the block number and timestamp.
3. **Reactive** ([Lasna tx](https://lasna.reactscan.net/tx/0x94c7359105b062ad43a82685e4879b37cc879abbcb62a6827439c45b8924f5cf)): `FirstOutReactive` emitted `Dispatched(originTx = <the origin hash>, agentCount = 2, amount = 363000000, requested = true)`.
4. **Callback** ([Base tx](https://sepolia.basescan.org/tx/0xe029e109bfb19cf64a82d2f1497720bbba3712a9454713adee95a9fb5957ad22)): sent through the callback proxy `0x476F…3585`. It emits `Batch(originTx)`, `ExitAttempt(agent, success = true, …)`, `ExitAgent.Exited(owner, 363000000, originBlock, originTx, …)`, and a dUSDC `Transfer` from the aToken to the **owner**.
5. Latency = callback block timestamp − origin block timestamp.

Or ask the [Reactive MCP](https://mcp.rnk.dev/mcp): `trace_origin_event(originChainId = 84532, txHash = <origin>, rc = 0xBa0380bD…5eF4, network = lasna)`.

## Tests

| Suite | What it covers |
|---|---|
| `test/DemoPool.t.sol` (20) | Supply/withdraw/borrow/repay; withdraw reverts at 100%; `DEMO_BORROWER` only; **Aave V3 selector and topic parity**; fuzzed accounting |
| `test/ExitAgent.t.sol` (25) | Every `Skipped` reason; ALL/PERCENT/FIXED; caps by cash, balance, allowance and rule; funds only to owner; router-only; sweep; reentrancy; fuzz "amount = min of caps" |
| `test/RouterFactory.t.sol` (12) | Wrong sender and wrong rvmId rejected; non-factory agents skipped; a failing agent doesn't block others; one agent per (owner, pool, asset) |
| `test/FirstOutReactive.t.sol` (19) | Subscriptions; registry; payload; minChunk/expiry selection; batch cap; **round-robin rotation**; dedupe; pause; 3 "never revert" fuzzers |
| `test/invariant/` (4 invariants) | Value only to owner · exited ≤ deposits · agents hold nothing · pool accounting |
| `test/E2E.t.sol`, `test/GasProbe.t.sol`, `test/Misc.t.sol` (9) | Local origin → `react()` → router → agent → USDC to owner; cold-storage gas at 1/5/10 agents |
| `server/src/*.test.ts`, `scripts/lib/*.test.ts` | Rate limiter, mutex, latency statistics |

CI ([workflow](.github/workflows/ci.yml)) runs fmt, build, `forge test` (5,000 fuzz runs), coverage, TS typecheck and tests, the web build and the bundle secret check.

## Repository layout

```
contracts/base/          DemoUSDC, DemoAToken, DemoPool, ExitAgent, ExitAgentFactory, FirstOutRouter, interfaces
contracts/reactive/      FirstOutReactive (Lasna)
test/                    Foundry unit, fuzz, invariant, E2E and gas tests (+ Omni mock system contract)
script/Deploy.s.sol      Deployment steps for Base Sepolia and Lasna
scripts/                 health.ts, seed-demo.ts, live-loop.ts, check-bundle.sh
server/                  Demo server (borrower actions, rate limits, read-only indexer API)
web/                     Web app (Vite + React + wagmi/viem)
shared/abi.ts            ABIs shared by scripts, server and web
deployments/             Addresses (v2 current, v1 archived)
evidence/                Raw live-run data (runs.jsonl)
spike/                   Phase 0 feasibility spike and its results
docs/                    FIRSTOUT_DOCS.md, ARCHITECTURE.md, SECURITY.md
```

## Credits

Built during the Reactive Omni Buildathon. These libraries are used as dependencies only:

- [reactive-lib-omni](https://github.com/Reactive-Network/reactive-lib-omni) `v0.1.0` (`3ade0dc`): `AbstractReactive`, `AbstractCallback`, `ISystemContract`
- [OpenZeppelin Contracts](https://github.com/OpenZeppelin/openzeppelin-contracts) `v5.1.0`: ERC20, SafeERC20, AccessControl, Clones, ReentrancyGuardTransient
- [forge-std](https://github.com/foundry-rs/forge-std) `v1.9.7`; [Foundry](https://getfoundry.sh)
- [viem](https://viem.sh), [wagmi](https://wagmi.sh), [TanStack Query](https://tanstack.com/query), [React](https://react.dev), [React Router](https://reactrouter.com), [Vite](https://vite.dev), [Hono](https://hono.dev), [tsx](https://tsx.is)
- Aave V3 event and function signatures from [aave-v3-core](https://github.com/aave/aave-v3-core). Base Sepolia addresses from [bgd-labs/aave-address-book](https://github.com/bgd-labs/aave-address-book).
- Reactive docs, the [Reactive MCP](https://mcp.rnk.dev/mcp) (`check_rc_source`, `trace_origin_event`, `get_rc_health`), and patterns from [reactive-smart-contract-demos](https://github.com/Reactive-Network/reactive-smart-contract-demos), ported to Omni.

## License

[MIT](LICENSE)
