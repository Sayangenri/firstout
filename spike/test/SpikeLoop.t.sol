// SPDX-License-Identifier: MIT
pragma solidity 0.8.29;

import { Test, Vm } from "forge-std/Test.sol";
import { IReactive } from "@reactive/src/interfaces/IReactive.sol";
import { ISystemContract } from "@reactive/src/interfaces/ISystemContract.sol";
import { IPayable } from "@reactive/src/interfaces/IPayable.sol";
import { AbstractPayer } from "@reactive/src/base/AbstractPayer.sol";
import { AbstractCallback } from "@reactive/src/base/AbstractCallback.sol";
import { Pinger } from "../src/Pinger.sol";
import { PingReactive } from "../src/PingReactive.sol";
import { PongReceiver } from "../src/PongReceiver.sol";

/// @notice Minimal stand-in for the Omni system contract (etched at 0x8888…). Records subscriptions and callback requests.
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

    Sub[] public subs;
    ISystemContract.CallbackConfiguration_V_1_0[] internal _cbs;

    receive() external payable { }

    function debt(address) external pure returns (uint256) {
        return 0;
    }

    function subscribe(uint256 c, address a, uint256 t0, uint256 t1, uint256 t2, uint256 t3) external {
        subs.push(Sub(msg.sender, c, a, t0, t1, t2, t3));
    }

    function unsubscribe(uint256, address, uint256, uint256, uint256, uint256) external { }

    function requestCallbackV_1_0(ISystemContract.CallbackConfiguration_V_1_0 memory c) external {
        _cbs.push(c);
    }

    function subCount() external view returns (uint256) {
        return subs.length;
    }

    function cbCount() external view returns (uint256) {
        return _cbs.length;
    }

    function cb(uint256 i) external view returns (ISystemContract.CallbackConfiguration_V_1_0 memory) {
        return _cbs[i];
    }
}

contract SpikeLoopTest is Test {
    address constant SYSTEM = 0x8888888888888888888888888888888888888888;
    uint256 constant ORIGIN = 84532;
    uint256 constant IGNORE = 0xa65f96fc951c35ead38878e0f0b7a3c744a6f5ccc1476b313353ce31712313ad;
    address constant PROXY = address(0xBEEF);
    address constant RESERVE_A = address(0xA11CE);

    MockSystem sys;
    Pinger pinger;
    PingReactive rc;
    PongReceiver rcv;

    function setUp() public {
        vm.etch(SYSTEM, address(new MockSystem()).code);
        sys = MockSystem(payable(SYSTEM));
        vm.chainId(ORIGIN);
        pinger = new Pinger();
        rc = new PingReactive(ORIGIN, address(pinger), RESERVE_A);
        rcv = new PongReceiver(IPayable(payable(PROXY)), address(rc));
        rc.setReceiver(address(rcv));
    }

    // ---------- helpers ----------
    function _lastLogAsRecord(address emitter) internal returns (IReactive.LogRecord memory r) {
        Vm.Log[] memory logs = vm.getRecordedLogs();
        for (uint256 i = logs.length; i > 0; --i) {
            Vm.Log memory l = logs[i - 1];
            if (l.emitter != emitter) continue;
            r.chainId = ORIGIN;
            r.contractAddress = emitter;
            r.opCode = l.topics.length;
            if (l.topics.length > 0) r.topic0 = uint256(l.topics[0]);
            if (l.topics.length > 1) r.topic1 = uint256(l.topics[1]);
            if (l.topics.length > 2) r.topic2 = uint256(l.topics[2]);
            if (l.topics.length > 3) r.topic3 = uint256(l.topics[3]);
            r.data = l.data;
            r.blockNumber = block.number;
            r.txHash = uint256(keccak256("origin-tx"));
            r.logIndex = 0;
            return r;
        }
        revert("no log");
    }

    /// @dev What the real proxy does: overwrite the first argument (bytes 4..36) with the requesting RC.
    function _inject(bytes memory payload, address rvm) internal pure returns (bytes memory) {
        assembly {
            mstore(add(payload, 36), rvm)
        }
        return payload;
    }

    // ---------- S1 checks ----------
    function test_constructorSubscribes() public view {
        assertEq(sys.subCount(), 2);
        (address who, uint256 c, address t, uint256 t0, uint256 t1,,) = sys.subs(1);
        assertEq(who, address(rc));
        assertEq(c, ORIGIN);
        assertEq(t, address(pinger));
        assertEq(t0, uint256(keccak256("Repay(address,address,address,uint256,bool)")));
        assertEq(t1, uint256(uint160(RESERVE_A)));
        (,,,, uint256 t1Ping,,) = sys.subs(0);
        assertEq(t1Ping, IGNORE);
    }

    function test_fullLoop_pingToPong() public {
        vm.recordLogs();
        pinger.ping();
        IReactive.LogRecord memory rec = _lastLogAsRecord(address(pinger));

        vm.prank(SYSTEM);
        rc.react(rec);

        assertEq(sys.cbCount(), 1);
        ISystemContract.CallbackConfiguration_V_1_0 memory c = sys.cb(0);
        assertEq(c.chainId, ORIGIN);
        assertEq(c.recipient, address(rcv));
        assertGe(c.gasLimit, 100_000);
        // first arg placeholder is zero before injection
        (address placeholder,,,) = abi.decode(_slice(c.payload, 4), (address, uint256, uint256, uint256));
        assertEq(placeholder, address(0));

        bytes memory injected = _inject(c.payload, address(rc));
        vm.expectEmit(true, true, true, true, address(rcv));
        emit PongReceiver.Pong(1, address(rc), block.number, rec.txHash, block.timestamp);
        vm.prank(PROXY);
        (bool ok,) = address(rcv).call(injected);
        assertTrue(ok);
    }

    function test_react_onlySystem() public {
        IReactive.LogRecord memory rec;
        vm.expectRevert(abi.encodeWithSelector(AbstractPayer.NotAuthorized.selector, address(this), SYSTEM));
        rc.react(rec);
    }

    function test_react_neverRevertsOnGarbage() public {
        IReactive.LogRecord memory rec;
        rec.chainId = 999;
        rec.data = hex"deadbeef";
        vm.prank(SYSTEM);
        rc.react(rec); // ignored
        rec.chainId = ORIGIN;
        rec.contractAddress = address(pinger);
        rec.topic0 = rc.REPAY_TOPIC0();
        rec.opCode = 4; // but bad data length
        vm.prank(SYSTEM);
        rc.react(rec);
        assertEq(sys.cbCount(), 0);
    }

    function test_receiver_rejectsDirectCaller() public {
        vm.expectRevert(abi.encodeWithSelector(AbstractPayer.NotAuthorized.selector, address(this), PROXY));
        rcv.pong(address(rc), 1, 1, 1);
    }

    function test_receiver_rejectsWrongRvm() public {
        vm.prank(PROXY);
        vm.expectRevert(
            abi.encodeWithSelector(AbstractCallback.CallbackNotAuthorized.selector, address(0xBAD), address(rc))
        );
        rcv.pong(address(0xBAD), 1, 1, 1);
    }

    // ---------- S6: gas per mock agent ----------
    function test_gas_burn_k1() public {
        _burn(1);
    }

    function test_gas_burn_k5() public {
        _burn(5);
    }

    function test_gas_burn_k10() public {
        _burn(10);
    }

    function _burn(uint256 k) internal {
        rcv.setupAgents(k);
        vm.prank(PROXY);
        uint256 g = gasleft();
        rcv.burn(address(rc), k, 1, 1, 1);
        emit log_named_uint(string.concat("burn gas, k=", vm.toString(k)), g - gasleft());
    }

    function _slice(bytes memory b, uint256 from) internal pure returns (bytes memory out) {
        out = new bytes(b.length - from);
        for (uint256 i; i < out.length; ++i) {
            out[i] = b[from + i];
        }
    }
}
