// Wallet picker. Lists every wallet the browser announces via EIP-6963 (MetaMask, OKX, Rabby, Coinbase, ...),
// so the user chooses explicitly instead of whichever extension grabbed window.ethereum first.
import { useEffect, useMemo, useState } from "react";
import { useAccount, useConnect, useDisconnect, useSwitchChain, type Connector } from "wagmi";
import { base, baseSepolia } from "wagmi/chains";
import { short } from "../config.ts";

function useWalletChoices() {
  const { connectors } = useConnect();
  return useMemo(() => {
    const discovered = connectors.filter((c) => c.id !== "injected");
    // The generic "injected" connector is only useful when no wallet announced itself via EIP-6963.
    const list = discovered.length > 0 ? discovered : connectors;
    const seen = new Set<string>();
    return list.filter((c) => (seen.has(c.name) ? false : (seen.add(c.name), true)));
  }, [connectors]);
}

export function ConnectButton({ size }: { size?: "big" }) {
  const { address, isConnected, chainId, connector } = useAccount();
  const { disconnect } = useDisconnect();
  const { switchChain } = useSwitchChain();
  const [open, setOpen] = useState(false);

  if (isConnected && chainId !== baseSepolia.id && chainId !== base.id) {
    return (
      <button className="btn alarm" onClick={() => switchChain({ chainId: baseSepolia.id })}>
        Switch to Base Sepolia
      </button>
    );
  }
  if (isConnected) {
    return (
      <div className="account">
        {connector?.icon && <img src={connector.icon} alt="" width={18} height={18} />}
        <span className="mono">{short(address)}</span>
        <span className={`tag ${chainId === base.id ? "alarm" : "ghost"}`}>{chainId === base.id ? "Base mainnet" : "Base Sepolia"}</span>
        <button className="link-btn" onClick={() => disconnect()}>Disconnect</button>
      </div>
    );
  }
  return (
    <>
      <button className={`btn dark ${size === "big" ? "big" : ""}`} onClick={() => setOpen(true)}>
        Connect wallet
      </button>
      {open && <WalletModal onClose={() => setOpen(false)} />}
    </>
  );
}

function WalletModal({ onClose }: { onClose: () => void }) {
  const choices = useWalletChoices();
  const { connect, isPending, variables, error, reset } = useConnect();
  const { isConnected } = useAccount();

  useEffect(() => {
    if (isConnected) onClose();
  }, [isConnected, onClose]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const pendingId = isPending ? (variables?.connector as Connector | undefined)?.uid : undefined;
  const hasRealWallets = choices.some((c) => c.id !== "injected");

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal" role="dialog" aria-modal="true" aria-labelledby="wallet-title" onClick={(e) => e.stopPropagation()}>
        <div className="modal-head">
          <h2 id="wallet-title">Choose a wallet</h2>
          <button className="link-btn" onClick={onClose} aria-label="Close">Close</button>
        </div>
        <p className="muted small">
          Wallets installed in this browser. FirstOut runs on <strong>Base Sepolia</strong> (testnet).
        </p>
        {choices.length === 0 || (!hasRealWallets && typeof window !== "undefined" && !(window as { ethereum?: unknown }).ethereum) ? (
          <div className="empty">
            No browser wallet found. Install <a href="https://metamask.io/download/" target="_blank" rel="noreferrer">MetaMask</a>, then reload.
          </div>
        ) : (
          <ul className="wallet-list">
            {choices.map((c) => (
              <li key={c.uid}>
                <button
                  className="wallet-row"
                  disabled={isPending}
                  onClick={() => {
                    reset();
                    connect({ connector: c, chainId: baseSepolia.id });
                  }}
                >
                  {c.icon ? <img src={c.icon} alt="" width={28} height={28} /> : <span className="wallet-fallback" aria-hidden>◼</span>}
                  <span className="wallet-name">{c.id === "injected" ? "Browser wallet" : c.name}</span>
                  <span className="wallet-state mono small">{pendingId === c.uid ? "Check your wallet…" : c.id === "injected" ? "default" : "detected"}</span>
                </button>
              </li>
            ))}
          </ul>
        )}
        {error && <div className="msg alarm small">{/rejected|denied/i.test(error.message) ? "Request rejected in the wallet." : error.message.split("\n")[0]}</div>}
      </div>
    </div>
  );
}
