// SPDX-License-Identifier: MIT
pragma solidity 0.8.29;

import {Vm} from "forge-std/Vm.sol";
import {AbstractPayer} from "@reactive/src/base/AbstractPayer.sol";
import {AbstractCallback} from "@reactive/src/base/AbstractCallback.sol";
import {FirstOutFixture} from "./utils/FirstOutFixture.sol";
import {ExitAgent} from "../contracts/base/ExitAgent.sol";
import {ExitAgentFactory} from "../contracts/base/ExitAgentFactory.sol";
import {FirstOutRouter} from "../contracts/base/FirstOutRouter.sol";
import {FirstOutTypes, IExitAgentFactory} from "../contracts/base/interfaces/IFirstOut.sol";

/// @dev Pool whose withdraw always reverts: an agent pointed at it fails inside exit().
contract BrokenPool {
    function withdraw(address, uint256, address) external pure returns (uint256) {
        revert("broken pool");
    }
}

contract RouterTest is FirstOutFixture {
    bytes32 constant OTX = bytes32("originTx");

    function setUp() public override {
        super.setUp();
        _fundAndSupply(alice, 5_000e6);
        _fundAndSupply(bob, 5_000e6);
    }

    function _one(address a) internal pure returns (address[] memory arr) {
        arr = new address[](1);
        arr[0] = a;
    }

    function test_rejectsWrongSender() public {
        vm.expectRevert(abi.encodeWithSelector(AbstractPayer.NotAuthorized.selector, address(this), PROXY));
        router.execute(address(rc), new address[](0), 1, OTX);
    }

    function test_rejectsWrongRvmId() public {
        vm.prank(PROXY);
        vm.expectRevert(
            abi.encodeWithSelector(AbstractCallback.CallbackNotAuthorized.selector, address(0xBAD), address(rc))
        );
        router.execute(address(0xBAD), new address[](0), 1, OTX);
    }

    function test_rejectsNonFactoryAgent_butContinues() public {
        ExitAgent good = _arm(alice, _rules(0, FirstOutTypes.MODE_FIXED, 10e6, 0), type(uint256).max);
        address[] memory list = new address[](2);
        list[0] = address(0xF00D); // not a factory agent
        list[1] = address(good);

        vm.expectEmit(true, true, false, true, address(router));
        emit FirstOutRouter.ExitAttempt(
            address(0xF00D), false, abi.encodeWithSelector(FirstOutRouter.NotFactoryAgent.selector), OTX, 0
        );
        vm.expectEmit(true, true, false, true, address(router));
        emit FirstOutRouter.ExitAttempt(address(good), true, "", OTX, 10e6);
        vm.prank(PROXY);
        router.execute(address(rc), list, 1, OTX);
        assertEq(good.exitedTotal(), 10e6);
    }

    function test_oneFailingAgentDoesNotBlockOthers() public {
        BrokenPool broken = new BrokenPool();
        // A real factory agent, but pointed at a pool whose withdraw reverts.
        vm.prank(bob);
        ExitAgent bad = ExitAgent(
            factory.createAgent(
                address(broken), address(usdc), address(aToken), _rules(0, FirstOutTypes.MODE_ALL, 0, 0)
            )
        );
        vm.prank(bob);
        aToken.approve(address(bad), type(uint256).max);
        ExitAgent good = _arm(alice, _rules(0, FirstOutTypes.MODE_FIXED, 25e6, 0), type(uint256).max);

        address[] memory list = new address[](2);
        list[0] = address(bad);
        list[1] = address(good);
        vm.recordLogs();
        vm.prank(PROXY);
        router.execute(address(rc), list, 7, OTX);

        Vm.Log[] memory logs = vm.getRecordedLogs();
        uint256 attempts;
        for (uint256 i; i < logs.length; ++i) {
            if (logs[i].emitter != address(router) || logs[i].topics[0] != FirstOutRouter.ExitAttempt.selector) {
                continue;
            }
            (bool success,,) = abi.decode(logs[i].data, (bool, bytes, uint256));
            address agent = address(uint160(uint256(logs[i].topics[1])));
            if (agent == address(bad)) assertFalse(success);
            if (agent == address(good)) assertTrue(success);
            attempts++;
        }
        assertEq(attempts, 2);
        assertEq(good.exitedTotal(), 25e6);
        assertEq(bad.exitedTotal(), 0, "failed exit rolled back");
        assertEq(aToken.balanceOf(bob), 5_000e6, "bob's aTokens untouched");
    }

    function test_emitsBatch() public {
        vm.expectEmit(true, false, false, true, address(router));
        emit FirstOutRouter.Batch(OTX, 42, 0);
        vm.prank(PROXY);
        router.execute(address(rc), new address[](0), 42, OTX);
    }

    function test_immutableWiring() public view {
        assertEq(router._CALLBACK_SENDER(), address(rc));
        assertEq(address(router._SERVICE_PROVIDER()), PROXY);
        assertEq(address(router.factory()), address(factory));
    }
}

contract FactoryTest is FirstOutFixture {
    function test_createAgent_emitsAndRegisters() public {
        FirstOutTypes.Rules memory r = _rules(9_000, FirstOutTypes.MODE_ALL, 0, 50e6);
        address predicted = factory.predictAgent(alice, address(pool), address(usdc));
        vm.expectEmit(true, true, true, true, address(factory));
        emit IExitAgentFactory.AgentArmed(predicted, alice, address(pool), address(usdc), 50e6, r.expiry);
        vm.prank(alice);
        address agent = factory.createAgent(address(pool), address(usdc), address(aToken), r);
        assertEq(agent, predicted);
        assertTrue(factory.isAgent(agent));
        assertEq(factory.agentOf(alice, address(pool), address(usdc)), agent);
        ExitAgent a = ExitAgent(agent);
        assertEq(a.owner(), alice);
        assertEq(a.router(), address(router));
        assertEq(address(a.factory()), address(factory));
        assertTrue(a.armed());
    }

    function test_onePerOwnerPoolAsset() public {
        FirstOutTypes.Rules memory r = _rules(0, FirstOutTypes.MODE_ALL, 0, 0);
        vm.startPrank(alice);
        address first = factory.createAgent(address(pool), address(usdc), address(aToken), r);
        vm.expectRevert(abi.encodeWithSelector(ExitAgentFactory.AgentExists.selector, first));
        factory.createAgent(address(pool), address(usdc), address(aToken), r);
        // a different pool is a different key
        address other = factory.createAgent(address(0xB0B), address(usdc), address(aToken), r);
        vm.stopPrank();
        assertTrue(other != first);
        // a different owner is a different key
        vm.prank(bob);
        factory.createAgent(address(pool), address(usdc), address(aToken), r);
    }

    function test_setRouter_onceAndOnlyDeployer() public {
        ExitAgentFactory f = new ExitAgentFactory(address(0), bytes32(0));
        vm.prank(alice);
        vm.expectRevert(ExitAgentFactory.NotDeployer.selector);
        f.setRouter(address(1));
        f.setRouter(address(1));
        vm.expectRevert(ExitAgentFactory.RouterAlreadySet.selector);
        f.setRouter(address(2));
    }

    function test_createBeforeRouterReverts() public {
        ExitAgentFactory f = new ExitAgentFactory(address(0), bytes32(0));
        FirstOutTypes.Rules memory r = _rules(0, FirstOutTypes.MODE_ALL, 0, 0);
        vm.expectRevert(ExitAgentFactory.RouterNotSet.selector);
        f.createAgent(address(pool), address(usdc), address(aToken), r);
    }

    function test_notify_onlyAgents() public {
        vm.expectRevert(ExitAgentFactory.NotAgent.selector);
        factory.notifyUpdated(1, 1, true);
        vm.expectRevert(ExitAgentFactory.NotAgent.selector);
        factory.notifyDisarmed();
    }

    function test_invalidRulesRevertAtCreate() public {
        FirstOutTypes.Rules memory r = _rules(0, FirstOutTypes.MODE_FIXED, 0, 0);
        vm.prank(alice);
        vm.expectRevert(ExitAgent.InvalidRules.selector);
        factory.createAgent(address(pool), address(usdc), address(aToken), r);
    }
}
