// SPDX-License-Identifier: MIT
pragma solidity 0.8.29;

/// @notice The subset of Compound V3 (Comet) that FirstOut touches. Signatures copied from Comet.
/// @dev Verified 2026-12-04 against cUSDCv3 on Base (0xb125E6687d4313864e53df431d5425969c15Eb2F):
///      baseToken() = USDC; Supply(address,address,uint256) topic0 0xd1cf3d15…424e appears in its logs.
interface IComet {
    /// topic0 0xd1cf3d156d5f8f0d50f6c122ed609cec09d35c9b9fb3fff6ea0959134dae424e (repayments are Supply too)
    event Supply(address indexed from, address indexed dst, uint256 amount);

    function baseToken() external view returns (address);
    function balanceOf(address account) external view returns (uint256);
    function getUtilization() external view returns (uint256); // 1e18 = 100%
    function isAllowed(address owner, address manager) external view returns (bool);
    function allow(address manager, bool isAllowed) external;
    function supply(address asset, uint256 amount) external;
    function withdrawFrom(address src, address to, address asset, uint256 amount) external;
}

/// @notice The subset of Morpho Blue that FirstOut touches. Signatures copied from Morpho Blue.
/// @dev Verified 2026-12-04 against Morpho Blue on Base (0xBBBBBbbBBb9cC5e90e3b3Af64bdAF62C37EEFFCb):
///      the Supply/Repay topic0 hashes below appear in its logs, with the market id as topic1.
interface IMorphoBlue {
    struct MarketParams {
        address loanToken;
        address collateralToken;
        address oracle;
        address irm;
        uint256 lltv;
    }

    /// topic0 = keccak256("Supply(bytes32,address,address,uint256,uint256)")
    event Supply(bytes32 indexed id, address indexed caller, address indexed onBehalf, uint256 assets, uint256 shares);
    /// topic0 = keccak256("Repay(bytes32,address,address,uint256,uint256)")
    event Repay(bytes32 indexed id, address indexed caller, address indexed onBehalf, uint256 assets, uint256 shares);

    function idToMarketParams(bytes32 id)
        external
        view
        returns (address loanToken, address collateralToken, address oracle, address irm, uint256 lltv);
    function market(bytes32 id)
        external
        view
        returns (
            uint128 totalSupplyAssets,
            uint128 totalSupplyShares,
            uint128 totalBorrowAssets,
            uint128 totalBorrowShares,
            uint128 lastUpdate,
            uint128 fee
        );
    function position(bytes32 id, address user)
        external
        view
        returns (uint256 supplyShares, uint128 borrowShares, uint128 collateral);
    function isAuthorized(address authorizer, address authorized) external view returns (bool);
    function setAuthorization(address authorized, bool newIsAuthorized) external;
    function supply(
        MarketParams memory marketParams,
        uint256 assets,
        uint256 shares,
        address onBehalf,
        bytes memory data
    ) external returns (uint256, uint256);
    function withdraw(
        MarketParams memory marketParams,
        uint256 assets,
        uint256 shares,
        address onBehalf,
        address receiver
    ) external returns (uint256, uint256);
}

/// @notice Read the market id a factory was deployed for (Morpho Blue).
interface IMarketFactory {
    function market() external view returns (bytes32);
}
