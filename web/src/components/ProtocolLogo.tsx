import { useState } from "react";

export type ProtocolId = "aave" | "compound" | "morpho";

export const PROTOCOLS: { id: ProtocolId; name: string; site: string }[] = [
  { id: "aave", name: "Aave V3", site: "https://aave.com" },
  { id: "compound", name: "Compound V3", site: "https://compound.finance" },
  { id: "morpho", name: "Morpho Blue", site: "https://morpho.org" },
];

const MONO: Record<ProtocolId, string> = { aave: "A", compound: "C", morpho: "M" };

/** The protocol's logo from /protocols/<id>.svg, falling back to a plain monogram tile if it's missing. */
export function ProtocolLogo({ id, size = 28 }: { id: ProtocolId; size?: number }) {
  const [failed, setFailed] = useState(false);
  const name = PROTOCOLS.find((p) => p.id === id)?.name ?? id;
  if (failed) {
    return (
      <span className="proto-mono" style={{ width: size, height: size, fontSize: size * 0.5 }} aria-label={name}>
        {MONO[id]}
      </span>
    );
  }
  return <img className="proto-logo" src={`/protocols/${id}.svg`} width={size} height={size} alt={name} onError={() => setFailed(true)} />;
}

/** One row of supported protocols, for the home page. */
export function ProtocolStrip() {
  return (
    <div className="proto-strip" aria-label="Supported lending protocols">
      {PROTOCOLS.map((p) => (
        <a key={p.id} className="proto-chip" href={p.site} target="_blank" rel="noreferrer">
          <ProtocolLogo id={p.id} size={26} />
          <span>{p.name}</span>
        </a>
      ))}
    </div>
  );
}
