import { useQuery } from "@tanstack/react-query";
import { useAccount, useReadContracts } from "wagmi";
import { baseSepolia } from "wagmi/chains";
import { abi, addresses, ZERO } from "./config.ts";
import type { Address } from "viem";

export type PoolStatus = { cash: string; debt: string; supply: string; utilizationBps: number; registeredAgents: number | null };

/** Pool state straight from the chain (works without the demo server). */
export function usePool() {
  const q = useReadContracts({
    contracts: [
      { chainId: baseSepolia.id, address: addresses.pool, abi: abi.pool, functionName: "availableLiquidity", args: [addresses.usdc] },
      { chainId: baseSepolia.id, address: addresses.pool, abi: abi.pool, functionName: "totalDebt", args: [addresses.usdc] },
      { chainId: baseSepolia.id, address: addresses.pool, abi: abi.pool, functionName: "utilizationBps", args: [addresses.usdc] },
      { chainId: baseSepolia.id, address: addresses.aToken, abi: abi.erc20, functionName: "totalSupply" },
    ],
    query: { refetchInterval: 2_000 },
  });
  const [cash, debt, util, supply] = q.data ?? [];
  return {
    cash: cash?.result as bigint | undefined,
    debt: debt?.result as bigint | undefined,
    utilizationBps: util?.result === undefined ? undefined : Number(util.result),
    supply: supply?.result as bigint | undefined,
    refetch: q.refetch,
  };
}

/** The connected user's balances and ExitAgent. */
export function useMe() {
  const { address } = useAccount();
  const me = (address ?? ZERO) as Address;
  const base = useReadContracts({
    contracts: [
      { chainId: baseSepolia.id, address: addresses.usdc, abi: abi.erc20, functionName: "balanceOf", args: [me] },
      { chainId: baseSepolia.id, address: addresses.aToken, abi: abi.erc20, functionName: "balanceOf", args: [me] },
      { chainId: baseSepolia.id, address: addresses.factory, abi: abi.factory, functionName: "agentOf", args: [me, addresses.pool, addresses.usdc] },
      { chainId: baseSepolia.id, address: addresses.usdc, abi: abi.erc20, functionName: "lastFaucet", args: [me] },
    ],
    query: { enabled: !!address, refetchInterval: 3_000 },
  });
  const agent = base.data?.[2]?.result as Address | undefined;
  const hasAgent = !!agent && agent !== ZERO;
  const a = hasAgent ? agent : (ZERO as Address);
  const agentQ = useReadContracts({
    contracts: [
      { chainId: baseSepolia.id, address: a, abi: abi.agent, functionName: "armed" },
      { chainId: baseSepolia.id, address: a, abi: abi.agent, functionName: "rules" },
      { chainId: baseSepolia.id, address: a, abi: abi.agent, functionName: "exitedTotal" },
      { chainId: baseSepolia.id, address: addresses.aToken, abi: abi.erc20, functionName: "allowance", args: [me, a] },
      { chainId: baseSepolia.id, address: a, abi: abi.agent, functionName: "exitableAmount" },
    ],
    query: { enabled: hasAgent, refetchInterval: 3_000 },
  });
  const r = agentQ.data;
  return {
    address,
    usdc: base.data?.[0]?.result as bigint | undefined,
    aUsdc: base.data?.[1]?.result as bigint | undefined,
    lastFaucet: base.data?.[3]?.result as bigint | undefined,
    agent: hasAgent ? agent : undefined,
    armed: r?.[0]?.result as boolean | undefined,
    rules: r?.[1]?.result as
      | { utilizationThresholdBps: number; amountMode: number; amountValue: bigint; minChunk: bigint; expiry: bigint; cooldown: number }
      | undefined,
    exitedTotal: r?.[2]?.result as bigint | undefined,
    allowance: r?.[3]?.result as bigint | undefined,
    exitable: r?.[4]?.result as bigint | undefined,
    refetch: () => {
      base.refetch();
      agentQ.refetch();
    },
  };
}

export function useApi<T>(path: string, refetchMs?: number) {
  return useQuery<T>({
    queryKey: [path],
    queryFn: async () => {
      const r = await fetch(path);
      if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error ?? `HTTP ${r.status}`);
      return r.json();
    },
    refetchInterval: refetchMs,
  });
}
