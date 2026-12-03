import { NavLink, Outlet } from "react-router-dom";
import { useAccount, useConnect, useDisconnect, useSwitchChain } from "wagmi";
import { baseSepolia } from "wagmi/chains";
import { short } from "../config.ts";

export function ConnectButton() {
  const { address, isConnected, chainId } = useAccount();
  const { connect, connectors, isPending, error } = useConnect();
  const { disconnect } = useDisconnect();
  const { switchChain } = useSwitchChain();

  if (!isConnected) {
    const injected = connectors[0];
    return (
      <div className="connect">
        <button className="btn primary" disabled={isPending || !injected} onClick={() => injected && connect({ connector: injected, chainId: baseSepolia.id })}>
          {isPending ? "Connecting…" : "Connect wallet"}
        </button>
        {error && <span className="err small">{error.message.split("\n")[0]}</span>}
      </div>
    );
  }
  if (chainId !== baseSepolia.id) {
    return (
      <button className="btn warn" onClick={() => switchChain({ chainId: baseSepolia.id })}>
        Switch to Base Sepolia
      </button>
    );
  }
  return (
    <div className="connect">
      <span className="pill mono">{short(address)}</span>
      <button className="btn ghost" onClick={() => disconnect()}>Disconnect</button>
    </div>
  );
}

export function Layout() {
  return (
    <>
      <div className="testnet-banner">
        TESTNET ONLY · Base Sepolia + Reactive Lasna · demo tokens have no value
      </div>
      <header className="topbar">
        <NavLink to="/" className="brand">🚪 FirstOut</NavLink>
        <nav>
          <NavLink to="/position">My position</NavLink>
          <NavLink to="/arm">Arm</NavLink>
          <NavLink to="/demo">Demo</NavLink>
          <NavLink to="/evidence">Evidence</NavLink>
        </nav>
        <ConnectButton />
      </header>
      <main>
        <Outlet />
      </main>
      <footer>
        <span>FirstOut is a race: it doesn't create liquidity, it gives small lenders the same speed as bots.</span>
        <a href="https://github.com/Sayangenri/firstout" target="_blank" rel="noreferrer">Source on GitHub</a>
      </footer>
    </>
  );
}
