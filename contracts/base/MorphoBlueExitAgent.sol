// SPDX-License-Identifier: MIT
pragma solidity 0.8.29;

import {ExitAgent} from "./ExitAgent.sol";
import {IMarketFactory, IMorphoBlue} from "./interfaces/IProtocols.sol";

/// @title MorphoBlueExitAgent (Morpho Blue adapter)
/// @notice Same rules and guarantees as ExitAgent, for one Morpho Blue market. The lender authorizes it once
///         (`morpho.setAuthorization(agent, true)`), and an exit calls
///         `morpho.withdraw(market, assets, 0, owner, owner)`, so the loan token lands in the owner's wallet.
/// @dev Wiring from the factory: pool = Morpho Blue, asset = the market's loan token, aToken = Morpho Blue
///      (unused), and the market id comes from the factory (one factory per market).
contract MorphoBlueExitAgent is ExitAgent {
    bytes32 public marketId;
    IMorphoBlue.MarketParams internal _params;

    error WrongLoanToken();

    function _initProtocol() internal override {
        bytes32 id = IMarketFactory(address(factory)).market();
        (address loan, address coll, address oracle, address irm, uint256 lltv) = _morpho().idToMarketParams(id);
        if (loan != address(asset)) revert WrongLoanToken();
        marketId = id;
        _params = IMorphoBlue.MarketParams(loan, coll, oracle, irm, lltv);
    }

    function marketParams() external view returns (IMorphoBlue.MarketParams memory) {
        return _params;
    }

    function _morpho() private view returns (IMorphoBlue) {
        return IMorphoBlue(address(pool));
    }

    function _totals() private view returns (uint256 supplyAssets, uint256 supplyShares, uint256 borrowAssets) {
        (uint128 sa, uint128 ss, uint128 ba,,,) = _morpho().market(marketId);
        return (sa, ss, ba);
    }

    /// @dev Borrowed / supplied, in bps (from the last accrual; interest moves both sides together).
    function utilizationBps() public view override returns (uint256) {
        (uint256 sa,, uint256 ba) = _totals();
        if (sa == 0) return 0;
        return ba >= sa ? 10_000 : (ba * 10_000) / sa;
    }

    function _cash() internal view override returns (uint256) {
        (uint256 sa,, uint256 ba) = _totals();
        return sa > ba ? sa - ba : 0;
    }

    /// @dev The owner's supply in assets, rounded down (a lower bound until the next accrual).
    function _position() internal view override returns (uint256) {
        (uint256 sa, uint256 ss,) = _totals();
        if (ss == 0) return 0;
        (uint256 shares,,) = _morpho().position(marketId, owner);
        return (shares * sa) / ss;
    }

    function _approved() internal view override returns (uint256) {
        return _morpho().isAuthorized(owner, address(this)) ? type(uint256).max : 0;
    }

    function _withdrawToOwner(uint256 amount) internal override {
        uint256 before = asset.balanceOf(owner);
        if (amount >= _position()) {
            // Full exit: withdraw by shares so rounding can never leave dust or over-ask.
            (uint256 shares,,) = _morpho().position(marketId, owner);
            _morpho().withdraw(_params, 0, shares, owner, owner);
        } else {
            _morpho().withdraw(_params, amount, 0, owner, owner);
        }
        uint256 received = asset.balanceOf(owner) - before;
        if (received + 2 < amount) revert WithdrawMismatch(amount, received);
    }
}
