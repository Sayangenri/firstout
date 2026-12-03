// SPDX-License-Identifier: MIT
pragma solidity 0.8.29;

import {IReactive} from "@reactive/src/interfaces/IReactive.sol";
import {ISystemContract} from "@reactive/src/interfaces/ISystemContract.sol";
import {AbstractPayer} from "@reactive/src/base/AbstractPayer.sol";
import {FirstOutFixture} from "./utils/FirstOutFixture.sol";
import {MockSystem, ReactiveSim} from "./utils/ReactiveMocks.sol";
import {FirstOutRouter} from "../contracts/base/FirstOutRouter.sol";
import {FirstOutReactive} from "../contracts/reactive/FirstOutReactive.sol";

contract FirstOutReactiveTest is FirstOutFixture {
    uint256 internal _logIdx;

    // ---------------------------------------------------------------- crafted logs

    function _rec(address emitter, uint256 op, uint256 t0, uint256 t1, uint256 t2, uint256 t3, bytes memory data)
        internal
        returns (IReactive.LogRecord memory r)
    {
        r.chainId = BASE;
        r.contractAddress = emitter;
        r.opCode = op;
        r.topic0 = t0;
        r.topic1 = t1;
        r.topic2 = t2;
        r.topic3 = t3;
        r.data = data;
        r.blockNumber = 1234;
        r.txHash = uint256(keccak256(abi.encode("tx", ++_logIdx)));
        r.logIndex = _logIdx;
    }

    function _armed(address agent, uint256 minChunk, uint64 expiry) internal returns (IReactive.LogRecord memory) {
        return _rec(
            address(factory),
            4,
            rc.ARMED_TOPIC0(),
            uint256(uint160(agent)),
            uint256(uint160(alice)),
            uint256(uint160(address(pool))),
            abi.encode(address(usdc), minChunk, expiry)
        );
    }

    function _repayLog(uint256 amount) internal returns (IReactive.LogRecord memory) {
        return _rec(
            address(pool),
            4,
            rc.REPAY_TOPIC0(),
            uint256(uint160(address(usdc))),
            uint256(uint160(borrower)),
            uint256(uint160(borrower)),
            abi.encode(amount, false)
        );
    }

    function _supplyLog(uint256 amount) internal returns (IReactive.LogRecord memory) {
        return _rec(
            address(pool),
            4,
            rc.SUPPLY_TOPIC0(),
            uint256(uint160(address(usdc))),
            uint256(uint160(bob)),
            0,
            abi.encode(bob, amount)
        );
    }

    function _react(IReactive.LogRecord memory r) internal {
        vm.prank(SYSTEM);
        rc.react(r);
    }

    function _register(uint256 n, uint256 minChunk) internal returns (address[] memory list) {
        list = new address[](n);
        for (uint256 i; i < n; ++i) {
            list[i] = address(uint160(0xA000 + i));
            _react(_armed(list[i], minChunk, uint64(block.timestamp + 1 days)));
        }
    }

    function _lastCallbackAgents() internal view returns (address[] memory agents, uint256 blk, bytes32 otx) {
        ISystemContract.CallbackConfiguration_V_1_0 memory c = sys.cb(sys.cbCount() - 1);
        bytes memory p = c.payload;
        bytes memory args = new bytes(p.length - 4);
        for (uint256 i; i < args.length; ++i) {
            args[i] = p[i + 4];
        }
        (, agents, blk, otx) = abi.decode(args, (address, address[], uint256, bytes32));
    }

    // ---------------------------------------------------------------- constructor / config

    function test_constructorSubscriptions() public view {
        assertEq(sys.subCount(), 5);
        MockSystem.Sub memory s0 = sys.sub(0);
        assertEq(s0.rc, address(rc));
        assertEq(s0.chainId, BASE);
        assertEq(s0.target, address(pool));
        assertEq(s0.t0, uint256(keccak256("Repay(address,address,address,uint256,bool)")));
        assertEq(s0.t1, uint256(uint160(address(usdc))));
        assertEq(s0.t2, ReactiveSim.IGNORE);
        MockSystem.Sub memory s1 = sys.sub(1);
        assertEq(s1.t0, uint256(keccak256("Supply(address,address,address,uint256,uint16)")));
        assertEq(s1.t1, uint256(uint160(address(usdc))));
        MockSystem.Sub memory s2 = sys.sub(2);
        assertEq(s2.target, address(factory));
        assertEq(s2.t0, uint256(keccak256("AgentArmed(address,address,address,address,uint256,uint64)")));
        assertEq(s2.t3, uint256(uint160(address(pool))), "AgentArmed filtered to our pool");
        assertEq(sys.sub(3).t0, uint256(keccak256("AgentUpdated(address,uint256,uint64,bool)")));
        assertEq(sys.sub(4).t0, uint256(keccak256("AgentDisarmed(address)")));
    }

    function test_ownerConfig_boundsAndAccess() public {
        vm.prank(alice);
        vm.expectRevert(FirstOutReactive.NotOwner.selector);
        rc.setBatchCap(5);
        vm.expectRevert(FirstOutReactive.InvalidConfig.selector);
        rc.setBatchCap(0);
        vm.expectRevert(FirstOutReactive.InvalidConfig.selector);
        rc.setBatchCap(21);
        vm.expectRevert(FirstOutReactive.InvalidConfig.selector);
        rc.setCallbackGasLimit(199_999);
        rc.setBatchCap(3);
        rc.setCallbackGasLimit(900_000);
        assertEq(rc.batchCap(), 3);
        assertEq(rc.callbackGasLimit(), 900_000);
    }

    function test_react_onlySystem() public {
        IReactive.LogRecord memory r = _repayLog(1);
        vm.expectRevert(abi.encodeWithSelector(AbstractPayer.NotAuthorized.selector, address(this), SYSTEM));
        rc.react(r);
    }

    // ---------------------------------------------------------------- registry

    function test_registry_armedUpdatedDisarmed() public {
        address a = address(0xA1);
        _react(_armed(a, 50e6, uint64(block.timestamp + 1 days)));
        (uint128 minChunk, uint64 expiry, bool active, bool known) = rc.agentInfo(a);
        assertEq(minChunk, 50e6);
        assertEq(expiry, block.timestamp + 1 days);
        assertTrue(active && known);
        assertEq(rc.agentCount(), 1);

        _react(
            _rec(
                address(factory),
                2,
                rc.UPDATED_TOPIC0(),
                uint256(uint160(a)),
                0,
                0,
                abi.encode(uint256(80e6), uint64(block.timestamp + 2 days), true)
            )
        );
        (minChunk,,,) = rc.agentInfo(a);
        assertEq(minChunk, 80e6);
        assertEq(rc.agentCount(), 1, "no duplicate entry");

        _react(_rec(address(factory), 2, rc.DISARMED_TOPIC0(), uint256(uint160(a)), 0, 0, ""));
        (,, active,) = rc.agentInfo(a);
        assertFalse(active);
    }

    function test_registry_ignoresOtherPoolOtherAssetAndUnknownAgents() public {
        // AgentArmed for another pool (topic3)
        IReactive.LogRecord memory r = _armed(address(0xA1), 0, uint64(block.timestamp + 1 days));
        r.topic3 = uint256(uint160(address(0xBEEF)));
        _react(r);
        // AgentArmed for another asset
        r = _armed(address(0xA2), 0, uint64(block.timestamp + 1 days));
        r.data = abi.encode(address(0xCAFE), uint256(0), uint64(block.timestamp + 1 days));
        _react(r);
        // Updated / Disarmed for an agent we never saw armed
        _react(_rec(address(factory), 2, rc.UPDATED_TOPIC0(), 0xA3, 0, 0, abi.encode(uint256(1), uint64(1), true)));
        _react(_rec(address(factory), 2, rc.DISARMED_TOPIC0(), 0xA3, 0, 0, ""));
        assertEq(rc.agentCount(), 0);
    }

    // ---------------------------------------------------------------- dispatch

    function test_dispatch_payloadIsCorrect() public {
        address[] memory list = _register(2, 0);
        IReactive.LogRecord memory r = _repayLog(500e6);
        vm.expectEmit(true, false, false, true, address(rc));
        emit FirstOutReactive.Dispatched(r.txHash, 2, 500e6, true);
        _react(r);

        assertEq(sys.cbCount(), 1);
        ISystemContract.CallbackConfiguration_V_1_0 memory c = sys.cb(0);
        assertEq(c.chainId, BASE);
        assertEq(c.recipient, address(router));
        assertEq(c.gasLimit, 1_500_000);
        bytes4 sel;
        bytes memory p = c.payload;
        assembly {
            sel := mload(add(p, 32))
        }
        assertEq(sel, FirstOutRouter.execute.selector);
        (address[] memory agents, uint256 blk, bytes32 otx) = _lastCallbackAgents();
        assertEq(agents.length, 2);
        assertEq(agents[0], list[0]);
        assertEq(agents[1], list[1]);
        assertEq(blk, 1234);
        assertEq(otx, bytes32(r.txHash));
        // first ABI argument is the address(0) placeholder the network overwrites
        address placeholder;
        assembly {
            placeholder := mload(add(p, 36))
        }
        assertEq(placeholder, address(0));
    }

    function test_dispatch_supplyAlsoTriggers() public {
        _register(1, 0);
        _react(_supplyLog(10e6));
        assertEq(sys.cbCount(), 1);
    }

    function test_select_byMinChunkAndExpiry() public {
        _react(_armed(address(0xA1), 100e6, uint64(block.timestamp + 1 days))); // min too high
        _react(_armed(address(0xA2), 10e6, uint64(block.timestamp + 1 days))); // eligible
        _react(_armed(address(0xA3), 0, uint64(block.timestamp + 10))); // will expire
        vm.warp(block.timestamp + 11);
        _react(_repayLog(50e6));
        (address[] memory agents,,) = _lastCallbackAgents();
        assertEq(agents.length, 1);
        assertEq(agents[0], address(0xA2));
    }

    function test_select_respectsBatchCap_andRoundRobin() public {
        address[] memory list = _register(5, 0);
        rc.setBatchCap(2);
        _react(_repayLog(1e6));
        (address[] memory a1,,) = _lastCallbackAgents();
        _react(_repayLog(1e6));
        (address[] memory a2,,) = _lastCallbackAgents();
        _react(_repayLog(1e6));
        (address[] memory a3,,) = _lastCallbackAgents();
        assertEq(a1.length, 2);
        assertEq(a1[0], list[0]);
        assertEq(a1[1], list[1]);
        assertEq(a2[0], list[2]);
        assertEq(a2[1], list[3]);
        assertEq(a3[0], list[4]);
        assertEq(a3[1], list[0], "wraps around");
    }

    /// @dev Regression (found live, v1 deployment): when every agent fits in one batch the cursor never moved,
    ///      so the same agent always led the batch and took every refill. The lead must rotate.
    function test_select_rotatesLeadWhenAllAgentsFit() public {
        address[] memory list = _register(3, 0); // batchCap 10 > 3 agents
        _react(_repayLog(1e6));
        (address[] memory b1,,) = _lastCallbackAgents();
        _react(_repayLog(1e6));
        (address[] memory b2,,) = _lastCallbackAgents();
        _react(_repayLog(1e6));
        (address[] memory b3,,) = _lastCallbackAgents();
        _react(_repayLog(1e6));
        (address[] memory b4,,) = _lastCallbackAgents();
        assertEq(b1.length, 3);
        assertEq(b1[0], list[0]);
        assertEq(b2[0], list[1]);
        assertEq(b3[0], list[2]);
        assertEq(b4[0], list[0]);
        assertEq(b2[2], list[0], "everyone still in the batch");
    }

    function test_withdrawFunds_onlyOwner() public {
        vm.deal(address(rc), 2 ether);
        vm.prank(alice);
        vm.expectRevert(FirstOutReactive.NotOwner.selector);
        rc.withdrawFunds(payable(alice), 1 ether);
        address payable to = payable(makeAddr("treasury"));
        rc.withdrawFunds(to, 1.5 ether);
        assertEq(to.balance, 1.5 ether);
        assertEq(address(rc).balance, 0.5 ether);
    }

    function test_noEligible_noCallback() public {
        _register(2, 100e6);
        IReactive.LogRecord memory r = _repayLog(10e6);
        vm.expectEmit(true, false, false, true, address(rc));
        emit FirstOutReactive.NoEligibleAgents(r.txHash, 10e6);
        _react(r);
        assertEq(sys.cbCount(), 0);
    }

    function test_dedupe_sameTxAndLogIndex() public {
        _register(1, 0);
        IReactive.LogRecord memory r = _repayLog(10e6);
        _react(r);
        _react(r);
        assertEq(sys.cbCount(), 1);
        r.logIndex += 1; // same tx, different log -> new event
        _react(r);
        assertEq(sys.cbCount(), 2);
    }

    function test_paused_and_noRouter_noCallback() public {
        _register(1, 0);
        rc.setPaused(true);
        _react(_repayLog(10e6));
        rc.setPaused(false);
        rc.setRouter(address(0));
        _react(_repayLog(10e6));
        assertEq(sys.cbCount(), 0);
    }

    function test_callbackRequestFailure_doesNotRevert() public {
        _register(1, 0);
        sys.setFailRequests(true);
        IReactive.LogRecord memory r = _repayLog(10e6);
        vm.expectEmit(true, false, false, true, address(rc));
        emit FirstOutReactive.Dispatched(r.txHash, 1, 10e6, false);
        _react(r);
    }

    function test_ignores_wrongChain_wrongReserve_wrongEmitter_badData() public {
        _register(1, 0);
        IReactive.LogRecord memory r = _repayLog(10e6);
        r.chainId = 1;
        _react(r);
        r = _repayLog(10e6);
        r.topic1 = uint256(uint160(address(0xDEAD)));
        _react(r);
        r = _repayLog(10e6);
        r.contractAddress = address(0xDEAD);
        _react(r);
        r = _repayLog(10e6);
        r.data = hex"00";
        _react(r);
        r = _repayLog(10e6);
        r.opCode = 3;
        _react(r);
        r = _repayLog(10e6);
        r.topic0 = 0x1234;
        _react(r);
        assertEq(sys.cbCount(), 0);
    }

    // ---------------------------------------------------------------- fuzz: never revert

    function testFuzz_reactNeverReverts(
        uint8 emitterSeed,
        uint8 opCode,
        uint8 topicSeed,
        uint256 t1,
        uint256 t2,
        uint256 t3,
        bytes calldata data,
        uint256 chainSeed
    ) public {
        _register(3, 0);
        address[4] memory emitters = [address(pool), address(factory), address(rc), address(0xDEAD)];
        uint256[6] memory t0s = [
            rc.REPAY_TOPIC0(),
            rc.SUPPLY_TOPIC0(),
            rc.ARMED_TOPIC0(),
            rc.UPDATED_TOPIC0(),
            rc.DISARMED_TOPIC0(),
            uint256(keccak256(data))
        ];
        IReactive.LogRecord memory r;
        r.chainId = chainSeed % 4 == 0 ? chainSeed : BASE;
        r.contractAddress = emitters[emitterSeed % 4];
        r.opCode = opCode;
        r.topic0 = t0s[topicSeed % 6];
        r.topic1 = t1;
        r.topic2 = t2;
        r.topic3 = t3;
        r.data = data;
        r.txHash = uint256(keccak256(abi.encode(t1, t2, t3)));
        vm.prank(SYSTEM);
        rc.react(r); // must not revert
    }

    /// @dev Right-length logs with arbitrary (dirty) words on every decoding path must never revert.
    function testFuzz_dirtyWordsNeverRevert(bytes32 w0, bytes32 w1, bytes32 w2) public {
        address known = _register(1, 0)[0];
        bytes memory d64 = abi.encodePacked(w0, w1);
        bytes memory d96 = abi.encodePacked(w0, w1, w2);
        uint256 usdcT = uint256(uint160(address(usdc)));
        _react(_rec(address(pool), 4, rc.REPAY_TOPIC0(), usdcT, 0, 0, d64));
        _react(_rec(address(pool), 4, rc.SUPPLY_TOPIC0(), usdcT, 0, 0, d64));
        _react(_rec(address(factory), 4, rc.ARMED_TOPIC0(), uint256(w2), 0, uint256(uint160(address(pool))), d96));
        _react(_rec(address(factory), 2, rc.UPDATED_TOPIC0(), uint256(uint160(known)), 0, 0, d96));
        _react(_rec(address(factory), 2, rc.DISARMED_TOPIC0(), uint256(uint160(known)), 0, 0, d96));
    }

    /// @dev Well-formed factory logs with arbitrary values must never revert (e.g. huge minChunk).
    function testFuzz_armedWithArbitraryValues(address agent, uint256 minChunk, uint64 expiry) public {
        IReactive.LogRecord memory r = _armed(agent, minChunk, expiry);
        _react(r);
        (uint128 m,,,) = rc.agentInfo(agent);
        assertEq(m, minChunk > type(uint128).max ? type(uint128).max : minChunk);
    }
}
