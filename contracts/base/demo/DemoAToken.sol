// SPDX-License-Identifier: MIT
pragma solidity 0.8.29;

import { ERC20 } from "@openzeppelin/contracts/token/ERC20/ERC20.sol";
import { IERC20 } from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import { SafeERC20 } from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";

/// @title DemoAToken
/// @notice Transferable receipt token (6 decimals). Like an Aave aToken it HOLDS the underlying, so
///         `underlying.balanceOf(aToken)` is the pool's available cash.
contract DemoAToken is ERC20 {
    using SafeERC20 for IERC20;

    address public immutable POOL;
    address public immutable UNDERLYING_ASSET_ADDRESS;

    error OnlyPool();

    modifier onlyPool() {
        if (msg.sender != POOL) revert OnlyPool();
        _;
    }

    constructor(address pool_, address underlying_) ERC20("FirstOut Demo aUSDC", "daUSDC") {
        POOL = pool_;
        UNDERLYING_ASSET_ADDRESS = underlying_;
    }

    function decimals() public pure override returns (uint8) {
        return 6;
    }

    function mint(address to, uint256 amount) external onlyPool {
        _mint(to, amount);
    }

    function burn(address from, uint256 amount) external onlyPool {
        _burn(from, amount);
    }

    function transferUnderlying(address to, uint256 amount) external onlyPool {
        IERC20(UNDERLYING_ASSET_ADDRESS).safeTransfer(to, amount);
    }
}
