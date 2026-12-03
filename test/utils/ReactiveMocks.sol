// SPDX-License-Identifier: MIT
pragma solidity 0.8.29;

import { Vm } from "forge-std/Vm.sol";
import { ISystemContract } from "@reactive/src/interfaces/ISystemContract.sol";
import { IReactive } from "@reactive/src/interfaces/IReactive.sol";

/// @notice Stand-in for the Omni system contract, etched at 0x8888…8888 in tests.
/// @dev `reactive-test-lib` targets the legacy API (ReactVM, `emit Callback`), so FirstOut ships its own mock.
contract MockSystem {
    struct Sub {
        address rc;
        uint256 chainId;
        address target;
        uint256 t0;
        uint256 t1;
        uint256 t2;
        uint256 t3;
    }

    Sub[] internal _subs;
    ISystemContract.CallbackConfiguration_V_1_0[] internal _cbs;
    bool public failRequests;

    receive() external payable { }

    function debt(address) external pure returns (uint256) {
        return 0;
    }

    function setFailRequests(bool f) external {
        failRequests = f;
    }

    function subscribe(uint256 c, address a, uint256 t0, uint256 t1, uint256 t2, uint256 t3) external {
        _subs.push(Sub(msg.sender, c, a, t0, t1, t2, t3));
    }

    function unsubscribe(uint256, address, uint256, uint256, uint256, uint256) external { }

    function requestCallbackV_1_0(ISystemContract.CallbackConfiguration_V_1_0 memory c) external {
        require(!failRequests, "MockSystem: request failed");
        _cbs.push(c);
    }

    function subCount() external view returns (uint256) {
        return _subs.length;
    }

    function sub(uint256 i) external view returns (Sub memory) {
        return _subs[i];
    }

    function cbCount() external view returns (uint256) {
        return _cbs.length;
    }

    function cb(uint256 i) external view returns (ISystemContract.CallbackConfiguration_V_1_0 memory) {
        return _cbs[i];
    }
}

/// @notice Helpers that mirror what Reactive Network does between chains.
library ReactiveSim {
    uint256 internal constant IGNORE = 0xa65f96fc951c35ead38878e0f0b7a3c744a6f5ccc1476b313353ce31712313ad;

    /// @dev Build a LogRecord from a recorded EVM log (as the network would deliver it).
    function toRecord(Vm.Log memory l, uint256 chainId, uint256 blockNumber, bytes32 txHash, uint256 logIndex)
        internal
        pure
        returns (IReactive.LogRecord memory r)
    {
        r.chainId = chainId;
        r.contractAddress = l.emitter;
        r.opCode = l.topics.length;
        if (l.topics.length > 0) r.topic0 = uint256(l.topics[0]);
        if (l.topics.length > 1) r.topic1 = uint256(l.topics[1]);
        if (l.topics.length > 2) r.topic2 = uint256(l.topics[2]);
        if (l.topics.length > 3) r.topic3 = uint256(l.topics[3]);
        r.data = l.data;
        r.blockNumber = blockNumber;
        r.txHash = uint256(txHash);
        r.logIndex = logIndex;
    }

    /// @dev The callback proxy overwrites the first ABI argument with the requesting reactive contract.
    function inject(bytes memory payload, address rvm) internal pure returns (bytes memory out) {
        out = bytes.concat(payload); // copy
        assembly {
            mstore(add(out, 36), rvm)
        }
    }
}
