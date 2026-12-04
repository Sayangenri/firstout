// SPDX-License-Identifier: MIT
pragma solidity 0.8.29;

import {Test, Vm} from "forge-std/Test.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {IPayable} from "@reactive/src/interfaces/IPayable.sol";
import {ExitAgent} from "../../contracts/base/ExitAgent.sol";
import {ExitAgentFactory} from "../../contracts/base/ExitAgentFactory.sol";
import {FirstOutRouter} from "../../contracts/base/FirstOutRouter.sol";
import {FirstOutTypes, IExitAgentFactory} from "../../contracts/base/interfaces/IFirstOut.sol";
import {IPoolMinimal} from "../../contracts/base/interfaces/IPoolMinimal.sol";

/// @notice FirstOut's Base contracts against the REAL Aave V3 USDC market on Base mainnet (forked).
///         Run with: BASE_MAINNET_RPC=https://mainnet.base.org forge test --match-path test/fork/*
///         Skipped when BASE_MAINNET_RPC is unset, so CI and the normal suite stay offline.
contract AaveBaseForkTest is Test {
    address constant POOL = 0xA238Dd80C259a72e81d7e4664a9801593F98d1c5;
    address constant USDC = 0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913;
    address constant AUSDC = 0x4e65fE4DbA92790696d040ac24Aa414708F5c0AB;
    address constant PROXY = 0xCc780DdE33f56f55dE778D42c930959374a4a068; // Reactive callback proxy, Base mainnet
    address constant RVM = address(0xBEEF); // stands in for FirstOutReactive's address

    ExitAgentFactory factory;
    FirstOutRouter router;
    address alice = makeAddr("alice");
    uint256 nonce;

    function setUp() public {
        string memory rpc = vm.envOr("BASE_MAINNET_RPC", string(""));
        if (bytes(rpc).length == 0) {
            vm.skip(true);
            return;
        }
        vm.createSelectFork(rpc);
        factory = new ExitAgentFactory(address(0), bytes32(0));
        router = new FirstOutRouter(IPayable(payable(PROXY)), RVM, IExitAgentFactory(address(factory)));
        factory.setRouter(address(router));
    }

    function _supply(address who, uint256 amount) internal {
        deal(USDC, who, amount);
        vm.startPrank(who);
        IERC20(USDC).approve(POOL, amount);
        IPoolMinimal(POOL).supply(USDC, amount, who, 0);
        vm.stopPrank();
    }

    function _arm(address who, uint8 mode, uint256 value, uint256 minChunk) internal returns (ExitAgent agent) {
        FirstOutTypes.Rules memory r = FirstOutTypes.Rules({
            utilizationThresholdBps: 0, // real Base USDC sits near 90%; 0 forces an exit attempt
            amountMode: mode,
            amountValue: value,
            minChunk: minChunk,
            expiry: uint64(block.timestamp + 30 days),
            cooldown: 0
        });
        vm.startPrank(who);
        agent = ExitAgent(factory.createAgent(POOL, USDC, AUSDC, r));
        IERC20(AUSDC).approve(address(agent), type(uint256).max);
        vm.stopPrank();
    }

    function _fire(address agent) internal {
        address[] memory list = new address[](1);
        list[0] = agent;
        vm.recordLogs();
        vm.prank(PROXY);
        router.execute(RVM, list, block.number, bytes32(++nonce));
    }

    function _lastAttemptOk() internal returns (bool ok, uint256 exited) {
        bytes32 sig = keccak256("ExitAttempt(address,bool,bytes,bytes32,uint256)");
        Vm.Log[] memory logs = vm.getRecordedLogs();
        for (uint256 i = logs.length; i > 0; --i) {
            if (logs[i - 1].topics[0] == sig) {
                (bool s,, uint256 e) = abi.decode(logs[i - 1].data, (bool, bytes, uint256));
                return (s, e);
            }
        }
    }

    function test_fork_realAave_exitAll_afterInterest() public {
        _supply(alice, 1_234_567_891); // 1234.567891 USDC, odd on purpose (rounding)
        ExitAgent agent = _arm(alice, FirstOutTypes.MODE_ALL, 0, 1);
        vm.warp(block.timestamp + 3 days); // interest accrues, aToken index moves
        uint256 aBefore = IERC20(AUSDC).balanceOf(alice);
        uint256 uBefore = IERC20(USDC).balanceOf(alice);
        _fire(address(agent));
        (bool ok, uint256 exited) = _lastAttemptOk();
        assertTrue(ok, "exit reverted on real Aave");
        assertGt(exited, 0);
        assertEq(IERC20(USDC).balanceOf(alice) - uBefore, exited, "USDC must land in the owner's wallet");
        assertLe(IERC20(AUSDC).balanceOf(alice), aBefore - exited + 1);
        assertLe(IERC20(AUSDC).balanceOf(address(agent)), 2, "agent keeps at most dust");
    }

    function test_fork_realAave_partialModes_manyRounds() public {
        _supply(alice, 777_777_777);
        ExitAgent agent = _arm(alice, FirstOutTypes.MODE_PERCENT, 3_333, 1);
        for (uint256 i; i < 3; ++i) {
            vm.warp(block.timestamp + 1 days + i * 977);
            uint256 uBefore = IERC20(USDC).balanceOf(alice);
            _fire(address(agent));
            (bool ok, uint256 exited) = _lastAttemptOk();
            assertTrue(ok, "percent exit reverted");
            assertEq(IERC20(USDC).balanceOf(alice) - uBefore, exited);
        }
        vm.prank(alice);
        agent.setRules(
            FirstOutTypes.Rules({
                utilizationThresholdBps: 0,
                amountMode: FirstOutTypes.MODE_FIXED,
                amountValue: 123_456_789,
                minChunk: 1,
                expiry: uint64(block.timestamp + 1 days),
                cooldown: 0
            })
        );
        vm.warp(block.timestamp + 12 hours);
        _fire(address(agent));
        (bool ok2, uint256 exited2) = _lastAttemptOk();
        assertTrue(ok2, "fixed exit reverted");
        assertApproxEqAbs(exited2, 123_456_789, 2);
    }

    function test_fork_realAave_thresholdSkipsAtTodaysUtilization() public {
        _supply(alice, 100_000_000);
        FirstOutTypes.Rules memory r = FirstOutTypes.Rules({
            utilizationThresholdBps: 9_990,
            amountMode: FirstOutTypes.MODE_ALL,
            amountValue: 0,
            minChunk: 1,
            expiry: uint64(block.timestamp + 1 days),
            cooldown: 0
        });
        vm.startPrank(alice);
        ExitAgent agent = ExitAgent(factory.createAgent(POOL, USDC, AUSDC, r));
        IERC20(AUSDC).approve(address(agent), type(uint256).max);
        vm.stopPrank();
        assertLt(agent.utilizationBps(), 9_990, "the real market is not frozen today");
        uint256 uBefore = IERC20(USDC).balanceOf(alice);
        _fire(address(agent));
        (bool ok, uint256 exited) = _lastAttemptOk();
        assertTrue(ok);
        assertEq(exited, 0, "a healthy market must not trigger an exit");
        assertEq(IERC20(USDC).balanceOf(alice), uBefore);
    }
}
