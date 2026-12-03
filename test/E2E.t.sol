// SPDX-License-Identifier: MIT
pragma solidity 0.8.29;

import { FirstOutFixture } from "./utils/FirstOutFixture.sol";
import { ExitAgent } from "../contracts/base/ExitAgent.sol";
import { FirstOutTypes } from "../contracts/base/interfaces/IFirstOut.sol";

/// @notice Local end-to-end: origin event -> react() -> router -> agent -> USDC to owner.
contract E2ETest is FirstOutFixture {
    function test_e2e_repayTriggersExitToOwner() public {
        _fundAndSupply(alice, 5_000e6);
        _fundAndSupply(bob, 45_000e6); // pool = 50k, so a 1k refill leaves utilization at 98%
        ExitAgent agent = _arm(alice, _rules(9_500, FirstOutTypes.MODE_ALL, 0, 50e6), type(uint256).max);
        assertEq(rc.agentCount(), 1);

        _freeze();
        assertEq(pool.utilizationBps(address(usdc)), 10_000);

        // Alice's own withdraw fails at 100% utilization
        vm.prank(alice);
        vm.expectRevert();
        pool.withdraw(address(usdc), 1e6, alice);

        uint256 before = usdc.balanceOf(alice);
        assertTrue(_repayAndRelay(1_000e6), "callback requested");

        assertEq(usdc.balanceOf(alice) - before, 1_000e6, "alice got the repaid cash");
        assertEq(aToken.balanceOf(alice), 4_000e6);
        assertEq(agent.exitedTotal(), 1_000e6);
        assertEq(aToken.balanceOf(address(agent)), 0, "agent holds nothing");
        assertEq(usdc.balanceOf(address(agent)), 0, "agent holds nothing");
    }

    function test_e2e_belowMinChunk_noCallback() public {
        _fundAndSupply(alice, 5_000e6);
        _arm(alice, _rules(9_500, FirstOutTypes.MODE_ALL, 0, 500e6), type(uint256).max);
        _freeze();
        assertFalse(_repayAndRelay(100e6), "no eligible agents -> no callback");
    }

    function test_e2e_gas_batchOf10() public {
        address[] memory users = new address[](10);
        for (uint256 i; i < 10; ++i) {
            users[i] = makeAddr(string.concat("user", vm.toString(i)));
            _fundAndSupply(users[i], 1_000e6);
            _arm(users[i], _rules(9_500, FirstOutTypes.MODE_FIXED, 100e6, 1e6), type(uint256).max);
        }
        _fundAndSupply(bob, 90_000e6); // pool = 100k
        uint256[] memory before = new uint256[](10);
        for (uint256 i; i < 10; ++i) {
            before[i] = usdc.balanceOf(users[i]);
        }
        _freeze();
        uint256 g = gasleft();
        assertTrue(_repayAndRelay(1_000e6));
        emit log_named_uint("repay + react + callback(10 agents), warm-ish", g - gasleft());
        for (uint256 i; i < 10; ++i) {
            assertEq(usdc.balanceOf(users[i]) - before[i], 100e6);
        }
    }
}
