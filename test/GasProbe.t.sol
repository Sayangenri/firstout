// SPDX-License-Identifier: MIT
pragma solidity 0.8.29;

import {Vm} from "forge-std/Vm.sol";
import {IReactive} from "@reactive/src/interfaces/IReactive.sol";
import {ISystemContract} from "@reactive/src/interfaces/ISystemContract.sol";
import {FirstOutFixture} from "./utils/FirstOutFixture.sol";
import {ReactiveSim} from "./utils/ReactiveMocks.sol";
import {FirstOutTypes} from "../contracts/base/interfaces/IFirstOut.sol";

/// @notice Gas sizing for react() (Lasna, 900k cap) and Router.execute (Base callback) with cold storage.
contract GasProbeTest is FirstOutFixture {
    function _setupAgents(uint256 k) internal returns (address[] memory users) {
        users = new address[](k);
        for (uint256 i; i < k; ++i) {
            users[i] = makeAddr(string.concat("u", vm.toString(i)));
            _fundAndSupply(users[i], 1_000e6);
            _arm(users[i], _rules(9_000, FirstOutTypes.MODE_FIXED, 100e6, 1e6), type(uint256).max);
        }
        _fundAndSupply(bob, 200_000e6);
        _freeze();
    }

    function _probe(uint256 k) internal {
        address[] memory users = _setupAgents(k);
        vm.startPrank(borrower);
        usdc.approve(address(pool), 1_000e6);
        vm.recordLogs();
        pool.repay(address(usdc), 1_000e6, 2, borrower);
        vm.stopPrank();
        Vm.Log[] memory logs = vm.getRecordedLogs();
        IReactive.LogRecord memory rec =
            ReactiveSim.toRecord(logs[logs.length - 1], BASE, block.number, keccak256("o"), 0);

        vm.cool(address(rc));
        vm.prank(SYSTEM);
        uint256 g = gasleft();
        rc.react(rec);
        emit log_named_uint(string.concat("react() gas, agents=", vm.toString(k)), g - gasleft());

        ISystemContract.CallbackConfiguration_V_1_0 memory c = sys.cb(sys.cbCount() - 1);
        bytes memory payload = ReactiveSim.inject(c.payload, address(rc));
        vm.cool(address(router));
        vm.cool(address(factory));
        vm.cool(address(pool));
        vm.cool(address(aToken));
        vm.cool(address(usdc));
        for (uint256 i; i < k; ++i) {
            vm.cool(factory.agentOf(users[i], address(pool), address(usdc)));
        }
        vm.prank(PROXY);
        g = gasleft();
        (bool ok,) = address(router).call(payload);
        emit log_named_uint(string.concat("Router.execute gas (cold), agents=", vm.toString(k)), g - gasleft());
        assertTrue(ok);
        assertEq(usdc.balanceOf(users[0]), 9_100e6);
    }

    function test_gas_k1() public {
        _probe(1);
    }

    function test_gas_k5() public {
        _probe(5);
    }

    function test_gas_k10() public {
        _probe(10);
    }
}
