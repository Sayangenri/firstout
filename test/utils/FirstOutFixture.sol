// SPDX-License-Identifier: MIT
pragma solidity 0.8.29;

import {Test, Vm} from "forge-std/Test.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {IPayable} from "@reactive/src/interfaces/IPayable.sol";
import {IReactive} from "@reactive/src/interfaces/IReactive.sol";
import {ISystemContract} from "@reactive/src/interfaces/ISystemContract.sol";
import {DemoUSDC} from "../../contracts/base/demo/DemoUSDC.sol";
import {DemoAToken} from "../../contracts/base/demo/DemoAToken.sol";
import {DemoPool} from "../../contracts/base/demo/DemoPool.sol";
import {ExitAgent} from "../../contracts/base/ExitAgent.sol";
import {ExitAgentFactory} from "../../contracts/base/ExitAgentFactory.sol";
import {FirstOutRouter} from "../../contracts/base/FirstOutRouter.sol";
import {FirstOutTypes, IExitAgentFactory} from "../../contracts/base/interfaces/IFirstOut.sol";
import {FirstOutReactive} from "../../contracts/reactive/FirstOutReactive.sol";
import {MockSystem, ReactiveSim} from "./ReactiveMocks.sol";

/// @notice Deploys the full FirstOut stack on one EVM, with a mocked system contract and callback proxy.
abstract contract FirstOutFixture is Test {
    address internal constant SYSTEM = 0x8888888888888888888888888888888888888888;
    uint256 internal constant BASE = 84532;
    address internal constant PROXY = address(0xC0FFEE);

    address internal admin = makeAddr("admin");
    address internal borrower = makeAddr("borrower");
    address internal alice = makeAddr("alice");
    address internal bob = makeAddr("bob");

    MockSystem internal sys;
    DemoUSDC internal usdc;
    DemoPool internal pool;
    DemoAToken internal aToken;
    ExitAgentFactory internal factory;
    FirstOutRouter internal router;
    FirstOutReactive internal rc;

    uint256 internal _txNonce;

    function setUp() public virtual {
        vm.warp(1_800_000_000);
        vm.etch(SYSTEM, address(new MockSystem()).code);
        sys = MockSystem(payable(SYSTEM));
        // The callback proxy implements the same IPayable surface (debt/receive) as the system contract.
        vm.etch(PROXY, address(new MockSystem()).code);

        usdc = new DemoUSDC();
        pool = new DemoPool(IERC20(address(usdc)), admin);
        aToken = pool.ATOKEN();
        bytes32 borrowerRole = pool.DEMO_BORROWER();
        vm.prank(admin);
        pool.grantRole(borrowerRole, borrower);

        factory = new ExitAgentFactory(address(0), bytes32(0));
        rc = new FirstOutReactive(BASE, 0, address(pool), address(usdc), bytes32(0), address(factory));
        router = new FirstOutRouter(IPayable(payable(PROXY)), address(rc), IExitAgentFactory(address(factory)));
        factory.setRouter(address(router));
        rc.setRouter(address(router));
    }

    // ------------------------------------------------------------------ user helpers

    function _fundAndSupply(address user, uint256 amount) internal {
        vm.startPrank(user);
        while (usdc.balanceOf(user) < amount) {
            vm.warp(block.timestamp + usdc.FAUCET_COOLDOWN());
            usdc.faucet();
        }
        usdc.approve(address(pool), amount);
        pool.supply(address(usdc), amount, user, 0);
        vm.stopPrank();
    }

    function _rules(uint16 thresholdBps, uint8 mode, uint256 value, uint256 minChunk)
        internal
        view
        returns (FirstOutTypes.Rules memory)
    {
        return FirstOutTypes.Rules({
            utilizationThresholdBps: thresholdBps,
            amountMode: mode,
            amountValue: value,
            minChunk: minChunk,
            expiry: uint64(block.timestamp + 30 days),
            cooldown: 0
        });
    }

    /// @dev Arms an agent and relays the AgentArmed log into the reactive contract.
    function _arm(address user, FirstOutTypes.Rules memory r, uint256 allowance) internal returns (ExitAgent agent) {
        vm.recordLogs();
        vm.prank(user);
        agent = ExitAgent(factory.createAgent(address(pool), address(usdc), address(aToken), r));
        _relayAll();
        vm.prank(user);
        aToken.approve(address(agent), allowance);
    }

    function _freeze() internal {
        uint256 cash = pool.availableLiquidity(address(usdc));
        vm.prank(borrower);
        pool.borrow(address(usdc), cash, 2, 0, borrower);
    }

    /// @dev Borrower repays `amount`, relays the Repay log into react(), then delivers the callback via the proxy.
    function _repayAndRelay(uint256 amount) internal returns (bool delivered) {
        vm.startPrank(borrower);
        usdc.approve(address(pool), amount);
        vm.recordLogs();
        pool.repay(address(usdc), amount, 2, borrower);
        vm.stopPrank();
        uint256 before = sys.cbCount();
        _relayAll();
        if (sys.cbCount() > before) {
            _deliver(sys.cbCount() - 1);
            return true;
        }
        return false;
    }

    // ------------------------------------------------------------------ network simulation

    /// @dev Relay every recorded log from the pool or factory into react(), as the network would.
    function _relayAll() internal {
        Vm.Log[] memory logs = vm.getRecordedLogs();
        bytes32 txHash = keccak256(abi.encode("tx", ++_txNonce));
        for (uint256 i; i < logs.length; ++i) {
            if (logs[i].emitter != address(pool) && logs[i].emitter != address(factory)) continue;
            IReactive.LogRecord memory rec = ReactiveSim.toRecord(logs[i], BASE, block.number, txHash, i);
            vm.prank(SYSTEM);
            rc.react(rec);
        }
    }

    function _deliver(uint256 idx) internal {
        ISystemContract.CallbackConfiguration_V_1_0 memory c = sys.cb(idx);
        bytes memory payload = ReactiveSim.inject(c.payload, address(rc));
        vm.prank(PROXY);
        (bool ok, bytes memory ret) = c.recipient.call{gas: c.gasLimit}(payload);
        if (!ok) {
            assembly {
                revert(add(ret, 32), mload(ret))
            }
        }
    }
}
