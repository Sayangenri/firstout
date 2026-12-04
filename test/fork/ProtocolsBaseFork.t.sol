// SPDX-License-Identifier: MIT
pragma solidity 0.8.29;

import {Test, Vm} from "forge-std/Test.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {IPayable} from "@reactive/src/interfaces/IPayable.sol";
import {ExitAgent} from "../../contracts/base/ExitAgent.sol";
import {CometExitAgent} from "../../contracts/base/CometExitAgent.sol";
import {MorphoBlueExitAgent} from "../../contracts/base/MorphoBlueExitAgent.sol";
import {ExitAgentFactory} from "../../contracts/base/ExitAgentFactory.sol";
import {FirstOutRouter} from "../../contracts/base/FirstOutRouter.sol";
import {FirstOutTypes, IExitAgentFactory} from "../../contracts/base/interfaces/IFirstOut.sol";
import {IComet, IMorphoBlue} from "../../contracts/base/interfaces/IProtocols.sol";

/// @notice The Compound V3 and Morpho Blue adapters against the REAL markets on Base mainnet (forked).
///         Run with: BASE_MAINNET_RPC=https://mainnet.base.org forge test --match-path "test/fork/*"
abstract contract ForkBase is Test {
    address constant USDC = 0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913;
    address constant PROXY = 0xCc780DdE33f56f55dE778D42c930959374a4a068;
    address constant RVM = address(0xBEEF);

    ExitAgentFactory factory;
    FirstOutRouter router;
    address alice = makeAddr("alice");
    uint256 nonce;

    function _fork() internal returns (bool) {
        string memory rpc = vm.envOr("BASE_MAINNET_RPC", string(""));
        if (bytes(rpc).length == 0) {
            vm.skip(true);
            return false;
        }
        vm.createSelectFork(rpc);
        return true;
    }

    function _wire(address impl, bytes32 market) internal {
        factory = new ExitAgentFactory(impl, market);
        router = new FirstOutRouter(IPayable(payable(PROXY)), RVM, IExitAgentFactory(address(factory)));
        factory.setRouter(address(router));
    }

    function _rules(uint16 threshold, uint8 mode, uint256 value) internal view returns (FirstOutTypes.Rules memory) {
        return FirstOutTypes.Rules({
            utilizationThresholdBps: threshold,
            amountMode: mode,
            amountValue: value,
            minChunk: 1,
            expiry: uint64(block.timestamp + 30 days),
            cooldown: 0
        });
    }

    /// @dev Fire the router exactly as the Reactive callback proxy would, and return the agent's result.
    function _fire(address agent) internal returns (bool ok, uint256 exited) {
        address[] memory list = new address[](1);
        list[0] = agent;
        vm.recordLogs();
        vm.prank(PROXY);
        router.execute(RVM, list, block.number, bytes32(++nonce));
        bytes32 sig = keccak256("ExitAttempt(address,bool,bytes,bytes32,uint256)");
        Vm.Log[] memory logs = vm.getRecordedLogs();
        for (uint256 i = logs.length; i > 0; --i) {
            if (logs[i - 1].topics[0] == sig) {
                (bool s,, uint256 e) = abi.decode(logs[i - 1].data, (bool, bytes, uint256));
                return (s, e);
            }
        }
    }
}

contract CompoundV3BaseForkTest is ForkBase {
    IComet constant COMET = IComet(0xb125E6687d4313864e53df431d5425969c15Eb2F); // cUSDCv3 on Base

    function setUp() public {
        if (!_fork()) return;
        _wire(address(new CometExitAgent()), bytes32(0));
    }

    function _supplyAndArm(uint256 amount, FirstOutTypes.Rules memory r) internal returns (CometExitAgent agent) {
        deal(USDC, alice, amount);
        vm.startPrank(alice);
        IERC20(USDC).approve(address(COMET), amount);
        COMET.supply(USDC, amount);
        agent = CometExitAgent(factory.createAgent(address(COMET), USDC, address(COMET), r));
        COMET.allow(address(agent), true);
        vm.stopPrank();
    }

    function test_fork_comet_exitAll_afterInterest() public {
        CometExitAgent agent = _supplyAndArm(1_234_567_891, _rules(0, FirstOutTypes.MODE_ALL, 0));
        vm.warp(block.timestamp + 3 days);
        uint256 position = COMET.balanceOf(alice);
        uint256 before = IERC20(USDC).balanceOf(alice);
        (bool ok, uint256 exited) = _fire(address(agent));
        assertTrue(ok, "exit reverted on real Compound V3");
        assertGt(exited, 1_234_000_000);
        assertApproxEqAbs(IERC20(USDC).balanceOf(alice) - before, position, 2, "whole position paid to owner");
        assertEq(COMET.balanceOf(alice), 0, "no supply left");
        assertEq(IERC20(USDC).balanceOf(address(agent)), 0, "agent holds nothing");
    }

    function test_fork_comet_partialRounds_neverBorrow() public {
        CometExitAgent agent = _supplyAndArm(777_777_777, _rules(0, FirstOutTypes.MODE_PERCENT, 3_333));
        for (uint256 i; i < 3; ++i) {
            vm.warp(block.timestamp + 1 days + i * 977);
            uint256 before = IERC20(USDC).balanceOf(alice);
            (bool ok, uint256 exited) = _fire(address(agent));
            assertTrue(ok, "partial exit reverted");
            assertApproxEqAbs(IERC20(USDC).balanceOf(alice) - before, exited, 2);
        }
        (bool s, bytes memory ret) =
            address(COMET).staticcall(abi.encodeWithSignature("borrowBalanceOf(address)", alice));
        assertTrue(s);
        assertEq(abi.decode(ret, (uint256)), 0, "an exit must never open a borrow");
    }

    function test_fork_comet_noPermission_noExit() public {
        deal(USDC, alice, 100e6);
        vm.startPrank(alice);
        IERC20(USDC).approve(address(COMET), 100e6);
        COMET.supply(USDC, 100e6);
        CometExitAgent agent = CometExitAgent(
            factory.createAgent(address(COMET), USDC, address(COMET), _rules(0, FirstOutTypes.MODE_ALL, 0))
        );
        vm.stopPrank();
        (bool ok, uint256 exited) = _fire(address(agent));
        assertTrue(ok);
        assertEq(exited, 0, "without allow() the agent can't move anything");
    }

    function test_fork_comet_thresholdSkipsAtTodaysUtilization() public {
        CometExitAgent agent = _supplyAndArm(100e6, _rules(9_990, FirstOutTypes.MODE_ALL, 0));
        assertLt(agent.utilizationBps(), 9_990, "Compound USDC isn't frozen today");
        uint256 before = IERC20(USDC).balanceOf(alice);
        (bool ok, uint256 exited) = _fire(address(agent));
        assertTrue(ok);
        assertEq(exited, 0);
        assertEq(IERC20(USDC).balanceOf(alice), before);
    }
}

contract MorphoBlueBaseForkTest is ForkBase {
    IMorphoBlue constant MORPHO = IMorphoBlue(0xBBBBBbbBBb9cC5e90e3b3Af64bdAF62C37EEFFCb);
    bytes32 constant WETH_USDC = 0x8793cf302b8ffd655ab97bd1c695dbd967807e8367a65cb2f4edaf1380ba1bda;

    function setUp() public {
        if (!_fork()) return;
        _wire(address(new MorphoBlueExitAgent()), WETH_USDC);
    }

    function _params() internal view returns (IMorphoBlue.MarketParams memory p) {
        (p.loanToken, p.collateralToken, p.oracle, p.irm, p.lltv) = MORPHO.idToMarketParams(WETH_USDC);
    }

    function _supplyAndArm(uint256 amount, FirstOutTypes.Rules memory r) internal returns (MorphoBlueExitAgent agent) {
        deal(USDC, alice, amount);
        vm.startPrank(alice);
        IERC20(USDC).approve(address(MORPHO), amount);
        MORPHO.supply(_params(), amount, 0, alice, "");
        agent = MorphoBlueExitAgent(factory.createAgent(address(MORPHO), USDC, address(MORPHO), r));
        MORPHO.setAuthorization(address(agent), true);
        vm.stopPrank();
    }

    function test_fork_morpho_exitAll_afterInterest() public {
        MorphoBlueExitAgent agent = _supplyAndArm(1_234_567_891, _rules(0, FirstOutTypes.MODE_ALL, 0));
        assertEq(agent.marketId(), WETH_USDC);
        vm.warp(block.timestamp + 3 days);
        uint256 before = IERC20(USDC).balanceOf(alice);
        (bool ok, uint256 exited) = _fire(address(agent));
        assertTrue(ok, "exit reverted on real Morpho Blue");
        assertGt(IERC20(USDC).balanceOf(alice) - before, 1_234_567_890, "principal plus interest paid out");
        assertGe(IERC20(USDC).balanceOf(alice) - before + 2, exited);
        (uint256 shares,,) = MORPHO.position(WETH_USDC, alice);
        assertEq(shares, 0, "fully exited by shares");
    }

    function test_fork_morpho_fixedAmount() public {
        MorphoBlueExitAgent agent = _supplyAndArm(900e6, _rules(0, FirstOutTypes.MODE_FIXED, 123_456_789));
        vm.warp(block.timestamp + 1 days);
        uint256 before = IERC20(USDC).balanceOf(alice);
        (bool ok, uint256 exited) = _fire(address(agent));
        assertTrue(ok, "fixed exit reverted");
        assertEq(exited, 123_456_789);
        assertApproxEqAbs(IERC20(USDC).balanceOf(alice) - before, 123_456_789, 2);
        // the cap is reached: the next refill pays nothing more
        (, uint256 again) = _fire(address(agent));
        assertEq(again, 0);
    }

    function test_fork_morpho_noAuthorization_noExit() public {
        deal(USDC, alice, 100e6);
        vm.startPrank(alice);
        IERC20(USDC).approve(address(MORPHO), 100e6);
        MORPHO.supply(_params(), 100e6, 0, alice, "");
        MorphoBlueExitAgent agent = MorphoBlueExitAgent(
            factory.createAgent(address(MORPHO), USDC, address(MORPHO), _rules(0, FirstOutTypes.MODE_ALL, 0))
        );
        vm.stopPrank();
        (bool ok, uint256 exited) = _fire(address(agent));
        assertTrue(ok);
        assertEq(exited, 0, "without setAuthorization the agent can't move anything");
    }

    function test_fork_morpho_thresholdSkipsAtTodaysUtilization() public {
        MorphoBlueExitAgent agent = _supplyAndArm(100e6, _rules(9_990, FirstOutTypes.MODE_ALL, 0));
        assertLt(agent.utilizationBps(), 9_990);
        (bool ok, uint256 exited) = _fire(address(agent));
        assertTrue(ok);
        assertEq(exited, 0);
    }

    function test_fork_morpho_rejectsWrongLoanToken() public {
        vm.expectRevert(MorphoBlueExitAgent.WrongLoanToken.selector);
        vm.prank(alice);
        factory.createAgent(
            address(MORPHO), address(0x4200000000000000000000000000000000000006), address(MORPHO), _rules(0, 0, 0)
        );
    }
}
