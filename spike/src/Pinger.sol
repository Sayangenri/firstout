// SPDX-License-Identifier: MIT
pragma solidity 0.8.29;

/// @title Pinger (spike, Base Sepolia origin)
/// @notice Emits `Ping` for the S4 live loop and an exact-signature Aave V3 `Repay` for the S5 topic-filter test.
contract Pinger {
    /// @notice LOG3: topic0 = sig, topic1 = n, topic2 = sender.
    event Ping(uint256 indexed n, address indexed sender);

    /// @notice Exact Aave V3 `Repay` signature (LOG4).
    event Repay(
        address indexed reserve, address indexed user, address indexed repayer, uint256 amount, bool useATokens
    );

    uint256 public count;

    function ping() external returns (uint256 n) {
        n = ++count;
        emit Ping(n, msg.sender);
    }

    function fakeRepay(address reserve, uint256 amount) external {
        emit Repay(reserve, msg.sender, msg.sender, amount, false);
    }
}
