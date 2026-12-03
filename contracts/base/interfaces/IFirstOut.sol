// SPDX-License-Identifier: MIT
pragma solidity 0.8.29;

/// @notice Shared FirstOut types and events.
library FirstOutTypes {
    uint8 internal constant MODE_ALL = 0;
    uint8 internal constant MODE_PERCENT = 1; // amountValue in bps of the owner's aToken balance when rules were set
    uint8 internal constant MODE_FIXED = 2; // amountValue = max total exited (token units) under these rules

    struct Rules {
        uint16 utilizationThresholdBps;
        uint8 amountMode;
        uint256 amountValue;
        uint256 minChunk;
        uint64 expiry;
        uint32 cooldown;
    }

    enum SkipReason {
        Disarmed,
        Expired,
        Cooldown,
        BelowThreshold,
        BelowMinChunk
    }
}

interface IExitAgent {
    function exit(uint256 originBlock, bytes32 originTx) external returns (uint256 exited);
}

interface IExitAgentFactory {
    event AgentArmed(
        address indexed agent,
        address indexed owner,
        address indexed pool,
        address asset,
        uint256 minChunk,
        uint64 expiry
    );
    event AgentUpdated(address indexed agent, uint256 minChunk, uint64 expiry, bool active);
    event AgentDisarmed(address indexed agent);

    function router() external view returns (address);
    function isAgent(address agent) external view returns (bool);
    function notifyUpdated(uint256 minChunk, uint64 expiry, bool active) external;
    function notifyDisarmed() external;
}
