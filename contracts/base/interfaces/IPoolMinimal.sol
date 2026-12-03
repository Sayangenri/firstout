// SPDX-License-Identifier: MIT
pragma solidity 0.8.29;

/// @title IPoolMinimal
/// @notice The subset of Aave V3 `IPool` that FirstOut touches, with signatures copied from Aave V3.
/// @dev Verified 2026-12-03 against the live Aave V3 Pool on Base Sepolia (0x8bAB6d1b75f19e9eD9fCe8b9BD338844fF79aE27):
///      selectors 0x617ba037 / 0x69328dec / 0xa415bcad / 0x573ade81 are present in its implementation bytecode
///      and the four event topic0 hashes below appear in its logs.
interface IPoolMinimal {
    /// topic0 0x2b627736bca15cd5381dcf80b0bf11fd197d01a037c52b927a881a10fb73ba61
    event Supply(
        address indexed reserve,
        address user,
        address indexed onBehalfOf,
        uint256 amount,
        uint16 indexed referralCode
    );

    /// topic0 0x3115d1449a7b732c986cba18244e897a450f61e1bb8d589cd2e69e6c8924f9f7
    event Withdraw(address indexed reserve, address indexed user, address indexed to, uint256 amount);

    /// topic0 0xb3d084820fb1a9decffb176436bd02558d15fac9b0ddfed8c465bc7359d7dce0
    event Borrow(
        address indexed reserve,
        address user,
        address indexed onBehalfOf,
        uint256 amount,
        uint8 interestRateMode,
        uint256 borrowRate,
        uint16 indexed referralCode
    );

    /// topic0 0xa534c8dbe71f871f9f3530e97a74601fea17b426cae02e1c5aee42c96c784051
    event Repay(
        address indexed reserve, address indexed user, address indexed repayer, uint256 amount, bool useATokens
    );

    /// selector 0x617ba037
    function supply(address asset, uint256 amount, address onBehalfOf, uint16 referralCode) external;

    /// selector 0x69328dec
    function withdraw(address asset, uint256 amount, address to) external returns (uint256);

    /// selector 0xa415bcad
    function borrow(
        address asset,
        uint256 amount,
        uint256 interestRateMode,
        uint16 referralCode,
        address onBehalfOf
    ) external;

    /// selector 0x573ade81
    function repay(address asset, uint256 amount, uint256 interestRateMode, address onBehalfOf)
        external
        returns (uint256);
}
