// SPDX-License-Identifier: MIT
pragma solidity 0.8.29;

import {ExitAgent} from "./ExitAgent.sol";
import {IComet} from "./interfaces/IProtocols.sol";

/// @title CometExitAgent (Compound V3 adapter)
/// @notice Same rules and guarantees as ExitAgent. The lender grants it Comet permission once
///         (`comet.allow(agent, true)`), and an exit calls `comet.withdrawFrom(owner, owner, base, amount)`,
///         so the base asset lands in the owner's wallet and nothing is ever held by the agent.
/// @dev Wiring from the factory: pool = Comet, asset = Comet.baseToken(), aToken = Comet (the position token).
///      An exit never exceeds the owner's supply balance, so it can never open a borrow.
contract CometExitAgent is ExitAgent {
    error NotBaseToken();

    function _initProtocol() internal view override {
        if (IComet(address(pool)).baseToken() != address(asset)) revert NotBaseToken();
    }

    function _comet() private view returns (IComet) {
        return IComet(address(pool));
    }

    /// @dev Comet reports utilization in 1e18; convert to bps.
    function utilizationBps() public view override returns (uint256) {
        return _comet().getUtilization() / 1e14;
    }

    function _cash() internal view override returns (uint256) {
        return asset.balanceOf(address(pool));
    }

    function _position() internal view override returns (uint256) {
        return _comet().balanceOf(owner);
    }

    function _approved() internal view override returns (uint256) {
        return _comet().isAllowed(owner, address(this)) ? type(uint256).max : 0;
    }

    function _withdrawToOwner(uint256 amount) internal override {
        uint256 before = asset.balanceOf(owner);
        // Withdrawing the whole position uses Comet's "max" sentinel, so interest accrued since the read
        // can't push the request above the balance (which would open a borrow).
        uint256 request = amount >= _comet().balanceOf(owner) ? type(uint256).max : amount;
        _comet().withdrawFrom(owner, owner, address(asset), request);
        uint256 received = asset.balanceOf(owner) - before;
        // Comet's present-value math can round by a unit either way.
        if (received + 2 < amount) revert WithdrawMismatch(amount, received);
    }
}
