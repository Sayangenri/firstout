// SPDX-License-Identifier: MIT
pragma solidity 0.8.29;

import {IReactive} from "@reactive/src/interfaces/IReactive.sol";
import {FirstOutFixture} from "./utils/FirstOutFixture.sol";
import {DemoPool} from "../contracts/base/demo/DemoPool.sol";
import {FirstOutTypes} from "../contracts/base/interfaces/IFirstOut.sol";

/// @notice Small paths: debt settlement wrappers, selection preview, zero-amount guards.
contract MiscTest is FirstOutFixture {
    function test_coverDebt_isCallableAndNoOpWithoutDebt() public {
        vm.deal(address(rc), 1 ether);
        vm.deal(address(router), 1 ether);
        rc.coverDebt();
        router.coverDebt();
        assertEq(address(rc).balance, 1 ether);
        assertEq(address(router).balance, 1 ether);
    }

    function test_previewSelection_matchesDispatch() public {
        _fundAndSupply(alice, 1_000e6);
        _arm(alice, _rules(0, FirstOutTypes.MODE_ALL, 0, 10e6), type(uint256).max);
        _fundAndSupply(bob, 1_000e6);
        _arm(bob, _rules(0, FirstOutTypes.MODE_ALL, 0, 500e6), type(uint256).max);
        assertEq(rc.previewSelection(100e6).length, 1);
        assertEq(rc.previewSelection(500e6).length, 2);
        assertEq(rc.previewSelection(1).length, 0);
    }

    function test_demoPool_zeroAmountGuards() public {
        _fundAndSupply(alice, 1_000e6);
        vm.expectRevert(DemoPool.InvalidAmount.selector);
        pool.supply(address(usdc), 0, alice, 0);
        vm.prank(borrower);
        vm.expectRevert(DemoPool.InvalidAmount.selector);
        pool.borrow(address(usdc), 0, 2, 0, borrower);
        vm.prank(borrower);
        pool.borrow(address(usdc), 10e6, 2, 0, borrower);
        vm.expectRevert(DemoPool.InvalidAmount.selector);
        pool.repay(address(usdc), 0, 2, borrower);
    }
}
