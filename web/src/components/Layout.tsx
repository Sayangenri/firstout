import { Link, NavLink, Outlet } from "react-router-dom";
import { ConnectButton } from "./WalletPicker.tsx";

export { ConnectButton };

export function ExitMark({ size = 22 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true">
      <path d="M4 3h9v18H4z" fill="none" stroke="#fff" strokeWidth="2" />
      <path d="M10 12h11M17 8l4 4-4 4" fill="none" stroke="#fff" strokeWidth="2" strokeLinecap="square" />
    </svg>
  );
}

export function Layout() {
  return (
    <>
      <div className="hazard" />
      <div className="testnet">
        <span>Testnet only · Base Sepolia × Reactive Lasna</span>
        <span>Demo tokens have no value</span>
      </div>
      <header className="masthead">
        <div className="masthead-in">
          <Link to="/" className="logo" aria-label="FirstOut home">
            <span className="logo-mark"><ExitMark /></span>
            <span className="logo-word">FirstOut</span>
          </Link>
          <nav className="nav">
            <NavLink to="/demo">Demo</NavLink>
            <NavLink to="/position">Position</NavLink>
            <NavLink to="/arm">Arm</NavLink>
            <NavLink to="/evidence">Evidence</NavLink>
          </nav>
          <div className="masthead-right">
            <ConnectButton />
          </div>
        </div>
      </header>
      <main>
        <Outlet />
      </main>
      <footer className="foot">
        <div className="foot-in">
          <span>FirstOut doesn't create liquidity. It gives small lenders the same speed as bots.</span>
          <span>
            <a href="https://github.com/Sayangenri/firstout" target="_blank" rel="noreferrer">Source</a> ·{" "}
            <a href="https://dev.reactive.network" target="_blank" rel="noreferrer">Reactive Network</a>
          </span>
        </div>
      </footer>
    </>
  );
}
