// SPDX-License-Identifier: MIT
pragma solidity 0.8.29;

import {Test} from "forge-std/Test.sol";
import {IReactive} from "@reactive/src/interfaces/IReactive.sol";
import {FirstOutReactive} from "../contracts/reactive/FirstOutReactive.sol";
import {MockSystem} from "./utils/ReactiveMocks.sol";

/// @notice FirstOutReactive decoding for each supported protocol: what counts as cash coming back.
contract ProtocolsReactiveTest is Test {
    address constant SYSTEM = 0x8888888888888888888888888888888888888888;
    uint256 constant CHAIN = 8453;
    address constant POOL = address(0xB00);
    address constant USDC = address(0x05DC);
    address constant FACTORY = address(0xFAC);
    address constant ROUTER = address(0x2007);
    address constant AGENT = address(0xA6E);
    bytes32 constant MARKET = keccak256("WETH/USDC");
    uint256 constant IGNORE = 0xa65f96fc951c35ead38878e0f0b7a3c744a6f5ccc1476b313353ce31712313ad;

    MockSystem sys;
    uint256 idx;

    event Dispatched(uint256 indexed originTx, uint256 agentCount, uint256 amount, bool requested);
    event Ignored(uint256 indexed topic0, uint256 indexed originTx, uint8 code);

    function setUp() public {
        vm.etch(SYSTEM, address(new MockSystem()).code);
        sys = MockSystem(payable(SYSTEM));
    }

    function _deploy(uint8 protocol, bytes32 market) internal returns (FirstOutReactive rc) {
        rc = new FirstOutReactive(CHAIN, protocol, POOL, USDC, market, FACTORY);
        rc.setRouter(ROUTER);
        // register one agent with a 1-unit minimum
        _react(
            rc,
            _rec(
                FACTORY,
                4,
                rc.ARMED_TOPIC0(),
                uint256(uint160(AGENT)),
                1,
                uint256(uint160(POOL)),
                abi.encode(USDC, 1, uint64(block.timestamp + 1 days))
            )
        );
    }

    function _rec(address emitter, uint256 op, uint256 t0, uint256 t1, uint256 t2, uint256 t3, bytes memory data)
        internal
        returns (IReactive.LogRecord memory r)
    {
        r.chainId = CHAIN;
        r.contractAddress = emitter;
        r.opCode = op;
        r.topic0 = t0;
        r.topic1 = t1;
        r.topic2 = t2;
        r.topic3 = t3;
        r.data = data;
        r.blockNumber = 100;
        r.txHash = uint256(keccak256(abi.encode(++idx)));
        r.logIndex = idx;
    }

    function _react(FirstOutReactive rc, IReactive.LogRecord memory r) internal {
        vm.prank(SYSTEM);
        rc.react(r);
    }

    // ---------------------------------------------------------------- subscriptions

    function test_subscriptions_perProtocol() public {
        uint256 before = sys.subCount();
        FirstOutReactive comet = new FirstOutReactive(CHAIN, 1, POOL, USDC, bytes32(0), FACTORY);
        assertEq(sys.subCount() - before, 4, "comet: 1 pool topic + 3 registry");
        assertEq(sys.sub(before).t0, comet.COMET_SUPPLY_TOPIC0());
        assertEq(sys.sub(before).t1, IGNORE);

        before = sys.subCount();
        FirstOutReactive morpho = new FirstOutReactive(CHAIN, 2, POOL, USDC, MARKET, FACTORY);
        assertEq(sys.subCount() - before, 5, "morpho: supply + repay + 3 registry");
        assertEq(sys.sub(before).t0, morpho.MORPHO_SUPPLY_TOPIC0());
        assertEq(sys.sub(before).t1, uint256(MARKET));
        assertEq(sys.sub(before + 1).t0, morpho.MORPHO_REPAY_TOPIC0());
    }

    function test_rejectsUnknownProtocol() public {
        vm.expectRevert(FirstOutReactive.InvalidConfig.selector);
        new FirstOutReactive(CHAIN, 3, POOL, USDC, bytes32(0), FACTORY);
    }

    // ---------------------------------------------------------------- Compound V3

    function test_comet_supplyDispatches() public {
        FirstOutReactive rc = _deploy(1, bytes32(0));
        IReactive.LogRecord memory r = _rec(POOL, 3, rc.COMET_SUPPLY_TOPIC0(), 1, 2, 0, abi.encode(uint256(5_000e6)));
        vm.expectEmit(address(rc));
        emit Dispatched(r.txHash, 1, 5_000e6, true);
        _react(rc, r);
        assertEq(sys.cbCount(), 1);
        assertEq(sys.cb(0).recipient, ROUTER);
    }

    function test_comet_wrongShapeIgnored() public {
        FirstOutReactive rc = _deploy(1, bytes32(0));
        // Aave-shaped data (64 bytes) or wrong opcode must not be read as a Comet refill
        IReactive.LogRecord memory r =
            _rec(POOL, 3, rc.COMET_SUPPLY_TOPIC0(), 1, 2, 0, abi.encode(uint256(1), uint256(2)));
        vm.expectEmit(address(rc));
        emit Ignored(r.topic0, r.txHash, 4);
        _react(rc, r);
        r = _rec(POOL, 4, rc.COMET_SUPPLY_TOPIC0(), 1, 2, 3, abi.encode(uint256(5)));
        _react(rc, r);
        assertEq(sys.cbCount(), 0);
    }

    // ---------------------------------------------------------------- Morpho Blue

    function test_morpho_supplyAndRepayDispatch() public {
        FirstOutReactive rc = _deploy(2, MARKET);
        IReactive.LogRecord memory r =
            _rec(POOL, 4, rc.MORPHO_REPAY_TOPIC0(), uint256(MARKET), 1, 2, abi.encode(uint256(7_000e6), uint256(123)));
        vm.expectEmit(address(rc));
        emit Dispatched(r.txHash, 1, 7_000e6, true);
        _react(rc, r);
        r = _rec(POOL, 4, rc.MORPHO_SUPPLY_TOPIC0(), uint256(MARKET), 1, 2, abi.encode(uint256(9e6), uint256(1)));
        _react(rc, r);
        assertEq(sys.cbCount(), 2);
    }

    function test_morpho_otherMarketIgnored() public {
        FirstOutReactive rc = _deploy(2, MARKET);
        IReactive.LogRecord memory r = _rec(
            POOL,
            4,
            rc.MORPHO_REPAY_TOPIC0(),
            uint256(keccak256("other")),
            1,
            2,
            abi.encode(uint256(7_000e6), uint256(1))
        );
        vm.expectEmit(address(rc));
        emit Ignored(r.topic0, r.txHash, 4);
        _react(rc, r);
        assertEq(sys.cbCount(), 0);
    }

    // ---------------------------------------------------------------- Aave V3

    function test_aave_repayWithATokensBringsNoCash() public {
        FirstOutReactive rc = _deploy(0, bytes32(0));
        IReactive.LogRecord memory r =
            _rec(POOL, 4, rc.REPAY_TOPIC0(), uint256(uint160(USDC)), 1, 2, abi.encode(uint256(1_000e6), true));
        vm.expectEmit(address(rc));
        emit Ignored(r.topic0, r.txHash, 5);
        _react(rc, r);
        assertEq(sys.cbCount(), 0);
    }

    function testFuzz_neverRevertsOnAnyLog(uint8 protocol, uint256 op, uint256 t0, uint256 t1, bytes memory data)
        public
    {
        FirstOutReactive rc = _deploy(protocol % 3, MARKET);
        _react(rc, _rec(POOL, op % 6, t0, t1, 0, 0, data));
    }
}
