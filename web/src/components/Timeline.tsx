// Flight-recorder view of one origin event: Repay (Base) → react (Lasna) → callback (Base) → funds received.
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
  const rel = (ts?: number) => (o && ts !== undefined ? `+${ts - o.ts}s` : "…");
  const mine = t?.exits.filter((e) => e.owner && address && e.owner.toLowerCase() === address.toLowerCase() && BigInt(e.amount) > 0n) ?? [];
  const total = t?.exits.reduce((a, e) => a + BigInt(e.amount), 0n) ?? 0n;
  const timedOut = !t?.complete && Date.now() - startedAt > 120_000;

  return (
    <div className="recorder">
      <div className="recorder-head">
        <strong>{label}</strong>
        <span>
          {t?.latencyS != null ? (
            <span className="tag exit">{t.latencyS}s end-to-end · {t.latencyBlocksS}s by blocks</span>
          ) : timedOut ? (
            <span className="tag alarm">no callback after 2 min</span>
          ) : (
            <span className="tag ghost">recording…</span>
          )}
        </span>
      </div>
      <table>
        <tbody>
          <Row t={o ? "T+0s" : "…"} chain="Base" done={!!o} ev={o ? `${o.kind} ${o.amount ? fmtUsd(o.amount) + " dUSDC" : ""} · cash returns` : "Origin transaction"} hash={originTx} href={explorer.baseTx(originTx)} />
          <Row
            t={t?.reactive ? rel(t.reactive.ts) : "…"}
            chain="Lasna"
            done={!!t?.reactive}
            ev={t?.reactive ? (t.reactive.dispatched ? `react() → one callback for ${t.reactive.agents} agent(s)` : "react() → no eligible agents") : "FirstOutReactive.react()"}
            hash={t?.reactive?.tx}
            href={t?.reactive ? explorer.lasnaTx(t.reactive.tx) : undefined}
          />
          <Row
            t={t?.callback ? rel(t.callback.ts) : "…"}
            chain="Base"
            done={!!t?.callback}
            ev={t?.callback ? `Router.execute · ${t.callback.gasUsed.toLocaleString()} gas` : t?.reactive && !t.reactive.dispatched ? "No callback needed" : "Router.execute (callback)"}
            hash={t?.callback?.tx}
            href={t?.callback ? explorer.baseTx(t.callback.tx) : undefined}
          />
          <Row
            t={t?.callback ? rel(t.callback.ts) : "…"}
            chain="Wallet"
            done={!!t?.callback && total > 0n}
            ev={
              t?.callback
                ? total > 0n
                  ? t.exits.filter((e) => BigInt(e.amount) > 0n).map((e) => `${fmtUsd(e.amount)} dUSDC → ${short(e.owner)}`).join(" · ")
                  : "No exit: agents skipped"
                : "dUSDC lands in the lender's wallet"
            }
            sub={t?.callback ? t.exits.filter((e) => BigInt(e.amount) === 0n).map((e) => `${short(e.agent)} skipped: ${e.skipped ?? (e.success ? "nothing left" : "failed")}`).join(" · ") : undefined}
          />
        </tbody>
      </table>
      {mine.length > 0 && (
        <div className="recorder-foot">You received {fmtUsd(mine.reduce((a, e) => a + BigInt(e.amount), 0n))} dUSDC in this exit.</div>
      )}
      {q.error && <div className="msg alarm small">{(q.error as Error).message}</div>}
    </div>
  );
}

function Row(p: { t: string; chain: string; done: boolean; ev: string; sub?: string; hash?: string; href?: string }) {
  return (
    <tr className={p.done ? "done" : "wait"}>
      <td className="t">{p.t}</td>
      <td className="chain"><span className={`tag ${p.done ? "" : "ghost"}`}>{p.chain}</span></td>
      <td>
        <div className="ev">{p.ev}</div>
        {p.sub && <div className="small muted">{p.sub}</div>}
      </td>
      <td className="tx">{p.hash && p.href ? <a href={p.href} target="_blank" rel="noreferrer">{short(p.hash)} ↗</a> : ""}</td>
    </tr>
  );
}
