// What the agent actually did on each refill: not just "ARMED", but every stage per repayment.
import { useQuery } from "@tanstack/react-query";
import { explorer, fmtUsd, short } from "../config.ts";

type Stage = "done" | "no" | "pending";
type Row = {
  originTx: string;
  block: number;
  kind: string;
  amount: string;
  stages: { repayDetected: Stage; callbackSubmitted: Stage; callbackDelivered: Stage; exitAttempted: Stage };
  outcome: "withdrawn" | "skipped" | "failed" | "not-selected" | "no-callback" | "pending";
  withdrawn: string | null;
  reason: string | null;
  explanation: string;
  position: number | null;
  batchSize: number | null;
  cashBefore: string | null;
  takenBeforeYou: string | null;
  reactiveTx: string | null;
  callbackTx: string | null;
};
type Resp = {
  registry: { known: boolean; active: boolean; minChunk: string; expiry: number; registeredAgents: number; nextPosition: number | null } | null;
  rows: Row[];
};

const STAGES: [keyof Row["stages"], string][] = [
  ["repayDetected", "Repay detected"],
  ["callbackSubmitted", "Callback submitted"],
  ["callbackDelivered", "Callback delivered"],
  ["exitAttempted", "Exit attempted"],
];

function Mark({ s }: { s: Stage }) {
  return <span className={`stage ${s}`} aria-label={s}>{s === "done" ? "■" : s === "no" ? "×" : "·"}</span>;
}

function Outcome({ r }: { r: Row }) {
  if (r.outcome === "withdrawn") return <span className="tag exit">Withdrawal successful · {fmtUsd(r.withdrawn!)}</span>;
  if (r.outcome === "skipped") return <span className="tag amber">Exit skipped · {r.reason}</span>;
  if (r.outcome === "failed") return <span className="tag alarm">Exit reverted</span>;
  if (r.outcome === "not-selected") return <span className="tag ghost">Not in batch</span>;
  if (r.outcome === "no-callback") return <span className="tag ghost">No callback</span>;
  return <span className="tag ghost">In progress…</span>;
}

export function AgentActivity({ agent }: { agent: string }) {
  const q = useQuery<Resp>({
    queryKey: ["agent-activity", agent],
    queryFn: async () => {
      const r = await fetch(`/api/agent/${agent}/activity?limit=10`);
      if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error ?? `HTTP ${r.status}`);
      return r.json();
    },
    refetchInterval: 4_000,
  });
  const reg = q.data?.registry;
  const rows = q.data?.rows ?? [];
  const wins = rows.filter((r) => r.outcome === "withdrawn").length;

  return (
    <section className="panel activity">
      <div className="panel-head">
        <h2>Agent activity</h2>
        <span className="mono small muted">live · every refill into the pool</span>
      </div>
      <div className="panel-body">
        <dl className="kv">
          <dt>Registered on Lasna (Reactive)</dt>
          <dd className="text">
            {reg == null ? "—" : reg.known ? (reg.active ? <span className="tag exit">Listening</span> : <span className="tag amber">Registered · inactive</span>) : <span className="tag alarm">Not registered</span>}
          </dd>
          <dt>Position for the next refill</dt>
          <dd>{reg?.nextPosition ? `${ordinal(reg.nextPosition)} of ${reg.registeredAgents}` : "—"}</dd>
          <dt>Refills seen · withdrawals won</dt>
          <dd>{rows.length} · {wins}</dd>
        </dl>
        <p className="small muted" style={{ margin: "10px 0 0" }}>
          One callback serves every armed agent, in order. The first agent takes the cash, and the lead rotates each refill.
        </p>
      </div>

      {q.error && <div className="msg alarm small" style={{ margin: 16 }}>{(q.error as Error).message}</div>}
      {rows.length === 0 && !q.isLoading && <p className="muted small" style={{ padding: "0 16px 16px" }}>No refills seen yet.</p>}

      <ol className="activity-list">
        {rows.map((r) => (
          <li key={r.originTx} className={`outcome-${r.outcome}`}>
            <div className="activity-top">
              <div>
                <strong>{r.kind} {fmtUsd(r.amount)} dUSDC</strong>{" "}
                <a className="mono small" href={explorer.baseTx(r.originTx)} target="_blank" rel="noreferrer">block {r.block} ↗</a>
              </div>
              <Outcome r={r} />
            </div>
            <div className="stages">
              {STAGES.map(([k, label]) => (
                <span key={k} className="stage-item">
                  <Mark s={r.stages[k]} /> {label}
                  {k === "repayDetected" && r.reactiveTx && <a href={explorer.lasnaTx(r.reactiveTx)} target="_blank" rel="noreferrer" className="mono"> ↗</a>}
                  {k === "callbackDelivered" && r.callbackTx && <a href={explorer.baseTx(r.callbackTx)} target="_blank" rel="noreferrer" className="mono"> ↗</a>}
                  {k === "exitAttempted" && r.position && <span className="muted"> ({ordinal(r.position)} of {r.batchSize})</span>}
                </span>
              ))}
            </div>
            <div className="small">{r.explanation}</div>
            {r.cashBefore !== null && r.position !== null && (
              <div className="mono small muted">
                pool cash at callback {fmtUsd(r.cashBefore)} · taken before your agent {fmtUsd(r.takenBeforeYou ?? "0")}
              </div>
            )}
          </li>
        ))}
      </ol>
      {rows.length > 0 && (
        <p className="small muted" style={{ padding: "0 16px 14px", margin: 0 }}>
          Showing agent <span className="mono">{short(agent)}</span>. Skip reasons come from the agent's on-chain <code>Skipped</code> event.
        </p>
      )}
    </section>
  );
}

function ordinal(n: number) {
  const s = ["th", "st", "nd", "rd"];
  const v = n % 100;
  return n + (s[(v - 20) % 10] || s[v] || s[0]);
}
