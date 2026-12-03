// SPDX-License-Identifier: MIT
pragma solidity 0.8.29;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {Clones} from "@openzeppelin/contracts/proxy/Clones.sol";
import {ReentrancyGuardTransient} from "@openzeppelin/contracts/utils/ReentrancyGuardTransient.sol";
import {FirstOutFixture} from "./utils/FirstOutFixture.sol";
import {ExitAgent} from "../contracts/base/ExitAgent.sol";
import {IPoolMinimal} from "../contracts/base/interfaces/IPoolMinimal.sol";
import {FirstOutTypes, IExitAgentFactory} from "../contracts/base/interfaces/IFirstOut.sol";
import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";

/// @dev Pool whose withdraw re-enters the agent (to prove the reentrancy guard).
contract ReentrantPool {
    ExitAgent public agent;
    bool public reenterSweep;

    function setAgent(ExitAgent a, bool sweep_) external {
        agent = a;
        reenterSweep = sweep_;
    }

    function withdraw(address asset, uint256, address) external returns (uint256) {
        if (reenterSweep) agent.sweep(IERC20(asset));
        else agent.exit(2, bytes32("reenter"));
        return 0;
    }
}

contract StrayToken is ERC20 {
    constructor() ERC20("Stray", "STR") {
        _mint(msg.sender, 1e24);
    }
}

contract ExitAgentTest is FirstOutFixture {
    bytes32 constant OTX = bytes32("originTx");

    function setUp() public override {
        super.setUp();
        _fundAndSupply(alice, 5_000e6);
        _fundAndSupply(bob, 95_000e6); // pool = 100k
    }

    function _exit(ExitAgent agent) internal returns (uint256) {
        vm.prank(address(router));
        return agent.exit(1, OTX);
    }

    /// @dev Freeze the pool, then return `cash` to it via a repay (without relaying to react()).
    function _freezeThenCash(uint256 cash) internal {
        _freeze();
        if (cash == 0) return;
        vm.startPrank(borrower);
        usdc.approve(address(pool), cash);
        pool.repay(address(usdc), cash, 2, borrower);
        vm.stopPrank();
    }

    function _expectSkip(ExitAgent agent, FirstOutTypes.SkipReason reason) internal {
        vm.expectEmit(true, true, false, false, address(agent));
        emit ExitAgent.Skipped(reason, OTX);
        assertEq(_exit(agent), 0);
    }

    // ---------------------------------------------------------------- skip reasons

    function test_skip_disarmed() public {
        ExitAgent a = _arm(alice, _rules(0, FirstOutTypes.MODE_ALL, 0, 0), type(uint256).max);
        vm.prank(alice);
        a.disarm();
        _expectSkip(a, FirstOutTypes.SkipReason.Disarmed);
    }

    function test_skip_expired() public {
        ExitAgent a = _arm(alice, _rules(0, FirstOutTypes.MODE_ALL, 0, 0), type(uint256).max);
        vm.warp(block.timestamp + 31 days);
        _expectSkip(a, FirstOutTypes.SkipReason.Expired);
    }

    function test_skip_cooldown_thenExitsAfterCooldown() public {
        FirstOutTypes.Rules memory r = _rules(0, FirstOutTypes.MODE_FIXED, 3_000e6, 0);
        r.cooldown = 1 hours;
        ExitAgent a = _arm(alice, r, type(uint256).max);
        _freezeThenCash(1_000e6);
        assertEq(_exit(a), 1_000e6);
        _repay(1_000e6);
        _expectSkip(a, FirstOutTypes.SkipReason.Cooldown);
        vm.warp(block.timestamp + 1 hours);
        assertEq(_exit(a), 1_000e6);
    }

    function test_skip_belowThreshold() public {
        ExitAgent a = _arm(alice, _rules(9_500, FirstOutTypes.MODE_ALL, 0, 0), type(uint256).max);
        // healthy pool: utilization 0
        _expectSkip(a, FirstOutTypes.SkipReason.BelowThreshold);
        // frozen pool, then a refill that leaves utilization at exactly 95% -> eligible
        _freezeThenCash(5_000e6);
        assertEq(a.utilizationBps(), 9_500);
        assertEq(_exit(a), 5_000e6);
    }

    function test_skip_belowMinChunk() public {
        ExitAgent a = _arm(alice, _rules(0, FirstOutTypes.MODE_ALL, 0, 50e6), type(uint256).max);
        _freezeThenCash(49e6);
        _expectSkip(a, FirstOutTypes.SkipReason.BelowMinChunk);
    }

    function test_skip_nothingExitable() public {
        ExitAgent a = _arm(alice, _rules(0, FirstOutTypes.MODE_ALL, 0, 0), 0); // no allowance
        _expectSkip(a, FirstOutTypes.SkipReason.BelowMinChunk);
    }

    // ---------------------------------------------------------------- amount modes

    function test_mode_all() public {
        ExitAgent a = _arm(alice, _rules(0, FirstOutTypes.MODE_ALL, 0, 0), type(uint256).max);
        assertEq(_exit(a), 5_000e6);
        assertEq(aToken.balanceOf(alice), 0);
    }

    function test_mode_percent() public {
        ExitAgent a = _arm(alice, _rules(0, FirstOutTypes.MODE_PERCENT, 4_000, 0), type(uint256).max); // 40%
        assertEq(a.baseline(), 5_000e6);
        assertEq(_exit(a), 2_000e6);
        assertEq(a.remainingUnderRules(), 0);
        _expectSkip(a, FirstOutTypes.SkipReason.BelowMinChunk);
    }

    function test_mode_fixed_acrossExits() public {
        ExitAgent a = _arm(alice, _rules(0, FirstOutTypes.MODE_FIXED, 1_200e6, 0), type(uint256).max);
        _freezeThenCash(1_000e6);
        assertEq(_exit(a), 1_000e6);
        _repay(1_000e6);
        assertEq(_exit(a), 200e6);
        assertEq(a.exitedTotal(), 1_200e6);
        _expectSkip(a, FirstOutTypes.SkipReason.BelowMinChunk);
    }

    // ---------------------------------------------------------------- amount caps

    function test_cap_byAvailableCash() public {
        ExitAgent a = _arm(alice, _rules(0, FirstOutTypes.MODE_ALL, 0, 0), type(uint256).max);
        _freezeThenCash(300e6);
        assertEq(_exit(a), 300e6);
    }

    function test_cap_byBalance() public {
        ExitAgent a = _arm(alice, _rules(0, FirstOutTypes.MODE_ALL, 0, 0), type(uint256).max);
        assertEq(a.exitableAmount(), 5_000e6);
        assertEq(_exit(a), 5_000e6);
    }

    function test_cap_byAllowance() public {
        ExitAgent a = _arm(alice, _rules(0, FirstOutTypes.MODE_ALL, 0, 0), 700e6);
        assertEq(_exit(a), 700e6);
        assertEq(aToken.allowance(alice, address(a)), 0);
    }

    function test_cap_byRule() public {
        ExitAgent a = _arm(alice, _rules(0, FirstOutTypes.MODE_FIXED, 250e6, 0), type(uint256).max);
        assertEq(_exit(a), 250e6);
    }

    // ---------------------------------------------------------------- safety

    function test_fundsGoOnlyToOwner() public {
        ExitAgent a = _arm(alice, _rules(0, FirstOutTypes.MODE_ALL, 0, 0), type(uint256).max);
        uint256 bobBefore = usdc.balanceOf(bob);
        uint256 routerBefore = usdc.balanceOf(address(router));
        uint256 aliceBefore = usdc.balanceOf(alice);
        uint256 got = _exit(a);
        assertEq(usdc.balanceOf(alice) - aliceBefore, got);
        assertEq(usdc.balanceOf(bob), bobBefore);
        assertEq(usdc.balanceOf(address(router)), routerBefore);
        assertEq(usdc.balanceOf(address(a)), 0);
        assertEq(aToken.balanceOf(address(a)), 0);
    }

    function test_exit_emitsExited() public {
        ExitAgent a = _arm(alice, _rules(0, FirstOutTypes.MODE_FIXED, 10e6, 0), type(uint256).max);
        vm.expectEmit(true, true, false, true, address(a));
        emit ExitAgent.Exited(alice, 10e6, 1, OTX, block.number, block.timestamp);
        _exit(a);
    }

    function test_exit_onlyRouter() public {
        ExitAgent a = _arm(alice, _rules(0, FirstOutTypes.MODE_ALL, 0, 0), type(uint256).max);
        vm.expectRevert(ExitAgent.NotRouter.selector);
        a.exit(1, OTX);
        vm.prank(alice);
        vm.expectRevert(ExitAgent.NotRouter.selector);
        a.exit(1, OTX);
    }

    function test_sweep_sendsToOwnerOnly() public {
        ExitAgent a = _arm(alice, _rules(0, FirstOutTypes.MODE_ALL, 0, 0), type(uint256).max);
        StrayToken stray = new StrayToken();
        stray.transfer(address(a), 123);
        vm.prank(bob);
        aToken.transfer(address(a), 77e6);
        vm.prank(bob); // anyone may call; destination is fixed
        a.sweep(IERC20(address(stray)));
        a.sweep(IERC20(address(aToken)));
        assertEq(stray.balanceOf(alice), 123);
        assertEq(aToken.balanceOf(alice), 5_077e6);
        assertEq(stray.balanceOf(bob), 0);
    }

    function test_reentrancy_blocked() public {
        ReentrantPool evil = new ReentrantPool();
        ExitAgent a = ExitAgent(Clones.clone(factory.implementation()));
        // router == evil pool so the re-entrant call passes the router check and must hit the guard
        a.initialize(
            alice,
            IPoolMinimal(address(evil)),
            IERC20(address(usdc)),
            IERC20(address(aToken)),
            address(evil),
            IExitAgentFactory(address(factory)),
            _rules(0, FirstOutTypes.MODE_ALL, 0, 0)
        );
        evil.setAgent(a, false);
        vm.prank(alice);
        aToken.approve(address(a), type(uint256).max);
        vm.prank(address(evil));
        vm.expectRevert(ReentrancyGuardTransient.ReentrancyGuardReentrantCall.selector);
        a.exit(1, OTX);

        evil.setAgent(a, true); // re-enter through sweep
        vm.prank(address(evil));
        vm.expectRevert(ReentrancyGuardTransient.ReentrancyGuardReentrantCall.selector);
        a.exit(1, OTX);
    }

    function test_initialize_onlyOnce_andImplementationLocked() public {
        ExitAgent a = _arm(alice, _rules(0, FirstOutTypes.MODE_ALL, 0, 0), type(uint256).max);
        FirstOutTypes.Rules memory r = _rules(0, FirstOutTypes.MODE_ALL, 0, 0);
        vm.expectRevert(ExitAgent.AlreadyInitialized.selector);
        a.initialize(bob, pool, IERC20(address(usdc)), IERC20(address(aToken)), bob, factory, r);
        ExitAgent impl = ExitAgent(factory.implementation());
        vm.expectRevert(ExitAgent.AlreadyInitialized.selector);
        impl.initialize(bob, pool, IERC20(address(usdc)), IERC20(address(aToken)), bob, factory, r);
    }

    // ---------------------------------------------------------------- owner controls

    function test_ownerControls_emitRegistryEvents() public {
        ExitAgent a = _arm(alice, _rules(0, FirstOutTypes.MODE_ALL, 0, 0), type(uint256).max);
        FirstOutTypes.Rules memory r = _rules(9_000, FirstOutTypes.MODE_FIXED, 100e6, 20e6);

        vm.expectEmit(true, false, false, true, address(factory));
        emit IExitAgentFactory.AgentUpdated(address(a), 20e6, r.expiry, true);
        vm.prank(alice);
        a.setRules(r);
        assertEq(a.rules().minChunk, 20e6);

        vm.expectEmit(true, false, false, false, address(factory));
        emit IExitAgentFactory.AgentDisarmed(address(a));
        vm.prank(alice);
        a.disarm();
        assertFalse(a.armed());

        vm.expectEmit(true, false, false, true, address(factory));
        emit IExitAgentFactory.AgentUpdated(address(a), 20e6, r.expiry, true);
        vm.prank(alice);
        a.rearm();
        assertTrue(a.armed());
    }

    function test_ownerControls_onlyOwner() public {
        ExitAgent a = _arm(alice, _rules(0, FirstOutTypes.MODE_ALL, 0, 0), type(uint256).max);
        FirstOutTypes.Rules memory r = _rules(0, FirstOutTypes.MODE_ALL, 0, 0);
        vm.startPrank(bob);
        vm.expectRevert(ExitAgent.NotOwner.selector);
        a.setRules(r);
        vm.expectRevert(ExitAgent.NotOwner.selector);
        a.disarm();
        vm.expectRevert(ExitAgent.NotOwner.selector);
        a.rearm();
        vm.stopPrank();
    }

    function test_rules_validation() public {
        ExitAgent a = _arm(alice, _rules(0, FirstOutTypes.MODE_ALL, 0, 0), type(uint256).max);
        FirstOutTypes.Rules[] memory bad = new FirstOutTypes.Rules[](6);
        bad[0] = _rules(10_001, FirstOutTypes.MODE_ALL, 0, 0);
        bad[1] = _rules(0, 3, 0, 0);
        bad[2] = _rules(0, FirstOutTypes.MODE_PERCENT, 0, 0);
        bad[3] = _rules(0, FirstOutTypes.MODE_PERCENT, 10_001, 0);
        bad[4] = _rules(0, FirstOutTypes.MODE_FIXED, 0, 0);
        bad[5] = _rules(0, FirstOutTypes.MODE_ALL, 0, 0);
        bad[5].expiry = uint64(block.timestamp);
        for (uint256 i; i < bad.length; ++i) {
            vm.prank(alice);
            vm.expectRevert(ExitAgent.InvalidRules.selector);
            a.setRules(bad[i]);
        }
    }

    function test_rearm_afterExpiryReverts() public {
        ExitAgent a = _arm(alice, _rules(0, FirstOutTypes.MODE_ALL, 0, 0), type(uint256).max);
        vm.warp(block.timestamp + 31 days);
        vm.prank(alice);
        vm.expectRevert(ExitAgent.InvalidRules.selector);
        a.rearm();
    }

    function test_utilization_matchesPoolView() public {
        ExitAgent a = _arm(alice, _rules(0, FirstOutTypes.MODE_ALL, 0, 0), type(uint256).max);
        _freezeThenCash(2_345e6);
        assertEq(a.utilizationBps(), pool.utilizationBps(address(usdc)));
    }

    // ---------------------------------------------------------------- fuzz

    function testFuzz_exitAmountIsMinOfCaps(uint64 cashIn, uint64 allowance, uint8 modeSeed, uint64 value) public {
        uint8 mode = uint8(bound(modeSeed, 0, 2));
        uint256 v = mode == FirstOutTypes.MODE_PERCENT
            ? bound(value, 1, 10_000)
            : (mode == FirstOutTypes.MODE_FIXED ? bound(value, 1, 10_000e6) : 0);
        uint256 cash = bound(cashIn, 0, 100_000e6);
        uint256 allow = bound(allowance, 0, 10_000e6);

        ExitAgent a = _arm(alice, _rules(0, mode, v, 0), allow);
        _freezeThenCash(cash);

        uint256 ruleCap = mode == FirstOutTypes.MODE_ALL
            ? type(uint256).max
            : (mode == FirstOutTypes.MODE_FIXED ? v : (5_000e6 * v) / 10_000);
        uint256 expected = _min(_min(cash, 5_000e6), _min(allow, ruleCap));

        uint256 aliceBefore = usdc.balanceOf(alice);
        uint256 got = _exit(a);
        assertEq(got, expected);
        assertEq(usdc.balanceOf(alice) - aliceBefore, got, "owner receives exactly the exited amount");
        assertEq(usdc.balanceOf(address(a)), 0);
        assertEq(aToken.balanceOf(address(a)), 0);
        assertLe(got, 5_000e6);
    }

    // ---------------------------------------------------------------- helpers

    function _repay(uint256 amount) internal {
        vm.startPrank(borrower);
        usdc.approve(address(pool), amount);
        pool.repay(address(usdc), amount, 2, borrower);
        vm.stopPrank();
    }

    function _min(uint256 x, uint256 y) internal pure returns (uint256) {
        return x < y ? x : y;
    }
}
