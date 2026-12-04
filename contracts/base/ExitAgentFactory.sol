// SPDX-License-Identifier: MIT
pragma solidity 0.8.29;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {Clones} from "@openzeppelin/contracts/proxy/Clones.sol";
import {IPoolMinimal} from "./interfaces/IPoolMinimal.sol";
import {FirstOutTypes, IExitAgentFactory} from "./interfaces/IFirstOut.sol";
import {ExitAgent} from "./ExitAgent.sol";

/// @title ExitAgentFactory
/// @notice Deploys one ExitAgent clone per (owner, pool, asset) and emits the registry events that
///         FirstOutReactive subscribes to. It cannot touch existing agents.
/// @dev One factory per watched market. `implementation` is the protocol adapter (Aave V3 by default,
///      or CometExitAgent / MorphoBlueExitAgent); `market` is the protocol's market id where it has one
///      (Morpho Blue), else zero.
contract ExitAgentFactory is IExitAgentFactory {
    address public immutable implementation;
    bytes32 public immutable market;
    address public immutable deployer;
    address public router;

    mapping(address => bool) public isAgent;
    mapping(address owner => mapping(address pool => mapping(address asset => address))) public agentOf;

    error AgentExists(address agent);
    error NotAgent();
    error RouterAlreadySet();
    error RouterNotSet();
    error NotDeployer();

    /// @param implementation_ The adapter to clone; address(0) deploys the Aave V3 ExitAgent.
    /// @param market_ The protocol market id (Morpho Blue), or zero.
    constructor(address implementation_, bytes32 market_) {
        implementation = implementation_ == address(0) ? address(new ExitAgent()) : implementation_;
        market = market_;
        deployer = msg.sender;
    }

    /// @notice One-time wiring (the router needs this factory's address, so it is deployed after).
    function setRouter(address router_) external {
        if (msg.sender != deployer) revert NotDeployer();
        if (router != address(0)) revert RouterAlreadySet();
        router = router_;
    }

    function createAgent(address pool, address asset, address aToken, FirstOutTypes.Rules calldata rules)
        external
        returns (address agent)
    {
        address r = router;
        if (r == address(0)) revert RouterNotSet();
        address existing = agentOf[msg.sender][pool][asset];
        if (existing != address(0)) revert AgentExists(existing);

        agent = Clones.cloneDeterministic(implementation, _salt(msg.sender, pool, asset));
        isAgent[agent] = true;
        agentOf[msg.sender][pool][asset] = agent;
        ExitAgent(agent)
            .initialize(
                msg.sender,
                IPoolMinimal(pool),
                IERC20(asset),
                IERC20(aToken),
                r,
                IExitAgentFactory(address(this)),
                rules
            );
        emit AgentArmed(agent, msg.sender, pool, asset, rules.minChunk, rules.expiry);
    }

    function predictAgent(address owner, address pool, address asset) external view returns (address) {
        return Clones.predictDeterministicAddress(implementation, _salt(owner, pool, asset));
    }

    /// @inheritdoc IExitAgentFactory
    function notifyUpdated(uint256 minChunk, uint64 expiry, bool active) external {
        if (!isAgent[msg.sender]) revert NotAgent();
        emit AgentUpdated(msg.sender, minChunk, expiry, active);
    }

    /// @inheritdoc IExitAgentFactory
    function notifyDisarmed() external {
        if (!isAgent[msg.sender]) revert NotAgent();
        emit AgentDisarmed(msg.sender);
    }

    function _salt(address owner, address pool, address asset) internal pure returns (bytes32) {
        return keccak256(abi.encode(owner, pool, asset));
    }
}
