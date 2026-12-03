// Live timeline for one origin event: Repay (Base) → react (Lasna) → callback (Base) → USDC received.
import { useQuery } from "@tanstack/react-query";
import { useAccount } from "wagmi";
import { explorer, fmtUsd, short } from "../config.ts";

export type Trace = {
  originTx: string;
  origin: { block: number; ts: number; kind: string; amount: string | null } | null;
  reactive: { tx: string; block: number; ts: number; agents: number; dispatched: boolean } | null;
  callback: { tx: string; block: number; ts: number; gasUsed: number } | null;
  exits: { agent: string; owner?: string; amount: string; success: boolean; skipped?: string }[];
  latencyS: number | null;
  latencyBlocksS: number | null;
  complete: boolean;
};

export function Timeline({ originTx, label, startedAt }: { originTx: string; label: string; startedAt: number }) {
  const { address } = useAccount();
  const q = useQuery<Trace>({
    queryKey: ["trace", originTx],
    queryFn: async () => {
      const r = await fetch(`/api/trace/${originTx}`);
      if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error ?? `HTTP ${r.status}`);
      return r.json();
    },
    refetchInterval: (query) => (query.state.data?.complete || Date.now() - startedAt > 120_000 ? false : 1_000),
  });
  const t = q.data;
  const o = t?.origin;
  const rel = (ts?: number) => (o && ts !== undefined ? `+${ts - o.ts}s` : "");
  const mine = t?.exits.filter((e) => e.owner && address && e.owner.toLowerCase() === address.toLowerCase() && BigInt(e.amount) > 0n) ?? [];
  const totalExited = t?.exits.reduce((a, e) => a + BigInt(e.amount), 0n) ?? 0n;
  const timedOut = !t?.complete && Date.now() - startedAt > 120_000;

  return (
    <div className="timeline card">
      <div className="tl-head">
        <strong>{label}</strong>
        {t?.latencyS != null && (
          <span className="pill ok">
            {t.latencyS}s end-to-end · {t.latencyBlocksS}s by blocks
          </span>
        )}
        {timedOut && <span className="pill warn">no callback seen after 2 min</span>}
      </div>
      <ol className="tl">
        <Step
          done={!!o}
          chain="Base"
          title={o ? `${o.kind} ${o.amount ? fmtUsd(o.amount) + " dUSDC" : ""}` : "Origin tx"}
          sub={o ? `block ${o.block}` : "waiting for Base…"}
          link={explorer.baseTx(originTx)}
          hash={originTx}
          time={o ? new Date(o.ts * 1000).toLocaleTimeString() : ""}
        />
        <Step
          done={!!t?.reactive}
          chain="Lasna"
          title={t?.reactive ? (t.reactive.dispatched ? `react() → 1 callback for ${t.reactive.agents} agent(s)` : "react(): no eligible agents") : "FirstOutReactive.react()"}
          sub={t?.reactive ? `block ${t.reactive.block} · ${rel(t.reactive.ts)}` : "waiting for Reactive…"}
          link={t?.reactive ? explorer.lasnaTx(t.reactive.tx) : undefined}
          hash={t?.reactive?.tx}
        />
        <Step
          done={!!t?.callback}
          chain="Base"
          title="Router.execute (callback)"
          sub={t?.callback ? `block ${t.callback.block} · ${rel(t.callback.ts)} · ${t.callback.gasUsed.toLocaleString()} gas` : t?.reactive && !t.reactive.dispatched ? "not needed" : "waiting for callback…"}
          link={t?.callback ? explorer.baseTx(t.callback.tx) : undefined}
          hash={t?.callback?.tx}
        />
        <Step
          done={!!t?.callback && totalExited > 0n}
          chain="Wallet"
          title={t?.callback ? (totalExited > 0n ? `${fmtUsd(totalExited)} dUSDC withdrawn to lenders` : "No exit (agents skipped)") : "USDC received"}
          sub={
            t?.callback
              ? t.exits
                  .map((e) => (BigInt(e.amount) > 0n ? `${fmtUsd(e.amount)} → ${short(e.owner)}` : `${short(e.agent)}: ${e.skipped ?? (e.success ? "0" : "failed")}`))
                  .join(" · ")
              : ""
          }
        />
      </ol>
      {mine.length > 0 && <div className="notice ok">🎉 You received {fmtUsd(mine.reduce((a, e) => a + BigInt(e.amount), 0n))} dUSDC in this exit.</div>}
      {q.error && <div className="err small">{(q.error as Error).message}</div>}
    </div>
  );
}

function Step(p: { done: boolean; chain: string; title: string; sub: string; link?: string; hash?: string; time?: string }) {
  return (
    <li className={p.done ? "done" : "wait"}>
      <span className={`chain ${p.chain.toLowerCase()}`}>{p.chain}</span>
      <div>
        <div>
          {p.title} {p.time && <span className="muted small">{p.time}</span>}
        </div>
        <div className="muted small">
          {p.sub}{" "}
          {p.link && p.hash && (
            <a href={p.link} target="_blank" rel="noreferrer" className="mono">
              {short(p.hash)} ↗
            </a>
          )}
        </div>
      </div>
    </li>
  );
}
