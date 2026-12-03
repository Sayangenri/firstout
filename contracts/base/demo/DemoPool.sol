// SPDX-License-Identifier: MIT
pragma solidity 0.8.29;

import { IERC20 } from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import { SafeERC20 } from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import { AccessControl } from "@openzeppelin/contracts/access/AccessControl.sol";
import { IPoolMinimal } from "../interfaces/IPoolMinimal.sol";
import { DemoAToken } from "./DemoAToken.sol";

/// @title DemoPool
/// @notice Single-reserve lending pool with Aave V3-identical function and event signatures.
/// @dev DEMO SIMPLIFICATIONS (documented in README): `borrow` has no collateral checks and is restricted to
///      DEMO_BORROWER; there is no interest accrual, so aToken supply == cash + debt at all times.
contract DemoPool is IPoolMinimal, AccessControl {
    using SafeERC20 for IERC20;

    bytes32 public constant DEMO_BORROWER = keccak256("DEMO_BORROWER");

    IERC20 public immutable ASSET;
    DemoAToken public immutable ATOKEN;

    uint256 internal _totalDebt;
    mapping(address => uint256) public debtOf;

    error UnsupportedAsset(address asset);
    error InsufficientLiquidity(uint256 requested, uint256 available);
    error InvalidAmount();
    error NoDebt();

    constructor(IERC20 asset_, address admin_) {
        ASSET = asset_;
        ATOKEN = new DemoAToken(address(this), address(asset_));
        _grantRole(DEFAULT_ADMIN_ROLE, admin_);
    }

    modifier onlyReserve(address asset) {
        if (asset != address(ASSET)) revert UnsupportedAsset(asset);
        _;
    }

    // ------------------------------------------------------------------ Aave V3 interface

    /// @inheritdoc IPoolMinimal
    function supply(address asset, uint256 amount, address onBehalfOf, uint16 referralCode)
        external
        onlyReserve(asset)
    {
        if (amount == 0) revert InvalidAmount();
        ASSET.safeTransferFrom(msg.sender, address(ATOKEN), amount);
        ATOKEN.mint(onBehalfOf, amount);
        emit Supply(asset, msg.sender, onBehalfOf, amount, referralCode);
    }

    /// @inheritdoc IPoolMinimal
    /// @dev Reverts when available cash < amount, as Aave does at 100% utilization. type(uint256).max = all.
    function withdraw(address asset, uint256 amount, address to) external onlyReserve(asset) returns (uint256) {
        uint256 amt = amount == type(uint256).max ? ATOKEN.balanceOf(msg.sender) : amount;
        if (amt == 0) revert InvalidAmount();
        uint256 cash = ASSET.balanceOf(address(ATOKEN));
        if (cash < amt) revert InsufficientLiquidity(amt, cash);
        ATOKEN.burn(msg.sender, amt);
        ATOKEN.transferUnderlying(to, amt);
        emit Withdraw(asset, msg.sender, to, amt);
        return amt;
    }

    /// @inheritdoc IPoolMinimal
    /// @dev DEMO: no collateral checks; DEMO_BORROWER only. Funds go to msg.sender, debt to onBehalfOf (as Aave).
    function borrow(
        address asset,
        uint256 amount,
        uint256 interestRateMode,
        uint16 referralCode,
        address onBehalfOf
    ) external onlyReserve(asset) onlyRole(DEMO_BORROWER) {
        if (amount == 0) revert InvalidAmount();
        uint256 cash = ASSET.balanceOf(address(ATOKEN));
        if (cash < amount) revert InsufficientLiquidity(amount, cash);
        debtOf[onBehalfOf] += amount;
        _totalDebt += amount;
        ATOKEN.transferUnderlying(msg.sender, amount);
        // forge-lint: disable-next-line(unsafe-typecast)
        emit Borrow(asset, msg.sender, onBehalfOf, amount, uint8(interestRateMode), 0, referralCode);
    }

    /// @inheritdoc IPoolMinimal
    /// @dev type(uint256).max = repay all of onBehalfOf's debt. Anyone may repay for anyone (as Aave).
    function repay(address asset, uint256 amount, uint256, address onBehalfOf)
        external
        onlyReserve(asset)
        returns (uint256)
    {
        uint256 debt = debtOf[onBehalfOf];
        if (debt == 0) revert NoDebt();
        uint256 payback = amount < debt ? amount : debt;
        if (payback == 0) revert InvalidAmount();
        debtOf[onBehalfOf] = debt - payback;
        _totalDebt -= payback;
        ASSET.safeTransferFrom(msg.sender, address(ATOKEN), payback);
        emit Repay(asset, onBehalfOf, msg.sender, payback, false);
        return payback;
    }

    // ------------------------------------------------------------------ views

    function availableLiquidity(address asset) public view onlyReserve(asset) returns (uint256) {
        return ASSET.balanceOf(address(ATOKEN));
    }

    function totalDebt(address asset) public view onlyReserve(asset) returns (uint256) {
        return _totalDebt;
    }

    /// @notice debt / (cash + debt), in basis points.
    function utilizationBps(address asset) external view onlyReserve(asset) returns (uint256) {
        uint256 debt = _totalDebt;
        uint256 total = debt + ASSET.balanceOf(address(ATOKEN));
        return total == 0 ? 0 : (debt * 10_000) / total;
    }
}
