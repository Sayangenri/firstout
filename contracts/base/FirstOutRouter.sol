// SPDX-License-Identifier: MIT
pragma solidity 0.8.29;

import { IPayable } from "@reactive/src/interfaces/IPayable.sol";
import { AbstractCallback } from "@reactive/src/base/AbstractCallback.sol";
import { IExitAgent, IExitAgentFactory } from "./interfaces/IFirstOut.sol";

/// @title FirstOutRouter
/// @notice The single Reactive callback receiver on Base Sepolia. One callback per origin event fans out
///         to many ExitAgents; one failing agent never blocks the others.
/// @dev Guarded twice (as the Reactive docs require): `onlyServiceProvider` = the callback proxy, and
///      `onlyCallbackSender(rvmId)` = our FirstOutReactive contract on Lasna (injected by the network).
contract FirstOutRouter is AbstractCallback {
    IExitAgentFactory public immutable factory;

    event Batch(bytes32 indexed originTx, uint256 originBlock, uint256 agents);
    event ExitAttempt(address indexed agent, bool success, bytes reason, bytes32 indexed originTx, uint256 exited);

    error NotFactoryAgent();

    constructor(IPayable callbackProxy_, address reactive_, IExitAgentFactory factory_)
        payable
        AbstractCallback(callbackProxy_, reactive_)
    {
        factory = factory_;
    }

    function execute(address rvmId, address[] calldata agents, uint256 originBlock, bytes32 originTx)
        external
        onlyServiceProvider
        onlyCallbackSender(rvmId)
    {
        emit Batch(originTx, originBlock, agents.length);
        for (uint256 i; i < agents.length; ++i) {
            address agent = agents[i];
            if (!factory.isAgent(agent)) {
                emit ExitAttempt(agent, false, abi.encodeWithSelector(NotFactoryAgent.selector), originTx, 0);
                continue;
            }
            try IExitAgent(agent).exit(originBlock, originTx) returns (uint256 exited) {
                emit ExitAttempt(agent, true, "", originTx, exited);
            } catch (bytes memory reason) {
                emit ExitAttempt(agent, false, reason, originTx, 0);
            }
        }
    }

    /// @notice Anyone may settle the router's callback debt from its own balance.
    function coverDebt() external {
        _coverDebt();
    }
}
