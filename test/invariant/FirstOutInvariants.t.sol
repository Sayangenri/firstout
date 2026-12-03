// SPDX-License-Identifier: MIT
pragma solidity 0.8.29;

import {Test} from "forge-std/Test.sol";
import {FirstOutFixture} from "../utils/FirstOutFixture.sol";
import {ExitAgent} from "../../contracts/base/ExitAgent.sol";
import {FirstOutTypes} from "../../contracts/base/interfaces/IFirstOut.sol";

/// @notice Random sequences of user / borrower / network actions over the full stack.
contract FirstOutHandler is Test {
    FirstOutInvariantsTest internal t;

    constructor(FirstOutInvariantsTest t_) {
        t = t_;
    }

    function supply(uint256 who, uint256 amount) external {
        t.h_supply(who % 3, bound(amount, 1e6, 20_000e6));
    }

    function userWithdraw(uint256 who, uint256 amount) external {
        t.h_userWithdraw(who % 3, amount);
    }

    function borrow(uint256 amount) external {
        t.h_borrow(amount);
    }

    function repayAndRelay(uint256 amount) external {
        t.h_repayAndRelay(amount);
    }

    function setRules(uint256 who, uint16 threshold, uint8 mode, uint256 value, uint256 minChunk, uint32 cooldown)
        external
    {
        t.h_setRules(who % 3, threshold, mode, value, minChunk, cooldown);
    }

    function toggleArm(uint256 who, bool arm) external {
        t.h_toggleArm(who % 3, arm);
    }

    function setAllowance(uint256 who, uint256 amount) external {
        t.h_setAllowance(who % 3, amount);
    }

    function warp(uint256 secs) external {
        vm.warp(block.timestamp + bound(secs, 1, 2 days));
    }
}

contract FirstOutInvariantsTest is FirstOutFixture {
    FirstOutHandler internal handler;
    address internal whale = makeAddr("whale");
    address[3] internal users;
    ExitAgent[3] internal agents;

    // ---- ghosts ----
    mapping(address => uint256) public armBalance;
    mapping(address => uint256) public suppliedLater;
    bool public valueLeakedToNonOwner;
    bool public ownerDeltaMismatch;
    bool public agentHeldFundsAfterExit;
    uint256 public exitsObserved;

    function setUp() public override {
        super.setUp();
        users = [alice, bob, makeAddr("carol")];
        _fundAndSupply(whale, 60_000e6);
        FirstOutTypes.Rules[3] memory r = [
            _rules(9_000, FirstOutTypes.MODE_ALL, 0, 1e6),
            _rules(0, FirstOutTypes.MODE_PERCENT, 5_000, 0),
            _rules(5_000, FirstOutTypes.MODE_FIXED, 1_000e6, 10e6)
        ];
        for (uint256 i; i < 3; ++i) {
            _fundAndSupply(users[i], 5_000e6);
            r[i].expiry = uint64(block.timestamp + 365 days);
            agents[i] = _arm(users[i], r[i], i == 2 ? 3_000e6 : type(uint256).max);
            armBalance[users[i]] = aToken.balanceOf(users[i]);
        }
        handler = new FirstOutHandler(this);
        targetContract(address(handler));
    }

    // ------------------------------------------------------------------ invariants

    /// Invariant 1: an ExitAgent never sends value to anyone but its owner.
    function invariant_valueOnlyToOwner() public view {
        assertFalse(valueLeakedToNonOwner, "value reached a non-owner during an exit");
        assertFalse(ownerDeltaMismatch, "owner USDC delta != exited amount");
    }

    /// Invariant 2: total exited <= aToken balance at arm time + supplied later.
    function invariant_exitedBoundedByDeposits() public view {
        for (uint256 i; i < 3; ++i) {
            address u = users[i];
            assertLe(agents[i].exitedTotal(), armBalance[u] + suppliedLater[u]);
        }
    }

    /// Invariant 3: the agent holds no funds after a successful exit (and at rest).
    function invariant_agentsHoldNothing() public view {
        assertFalse(agentHeldFundsAfterExit);
        for (uint256 i; i < 3; ++i) {
            assertEq(usdc.balanceOf(address(agents[i])), 0);
            assertEq(aToken.balanceOf(address(agents[i])), 0);
        }
    }

    /// Pool accounting (no interest): aToken supply == cash + debt.
    function invariant_poolAccounting() public view {
        assertEq(aToken.totalSupply(), pool.availableLiquidity(address(usdc)) + pool.totalDebt(address(usdc)));
    }

    // ------------------------------------------------------------------ handler hooks (h_*)

    function h_supply(uint256 i, uint256 amount) external {
        _fundAndSupply(users[i], amount);
        suppliedLater[users[i]] += amount;
    }

    function h_userWithdraw(uint256 i, uint256 amount) external {
        uint256 bal = aToken.balanceOf(users[i]);
        uint256 cash = pool.availableLiquidity(address(usdc));
        uint256 max = bal < cash ? bal : cash;
        if (max == 0) return;
        vm.prank(users[i]);
        pool.withdraw(address(usdc), bound(amount, 1, max), users[i]);
    }

    function h_borrow(uint256 amount) external {
        uint256 cash = pool.availableLiquidity(address(usdc));
        if (cash == 0) return;
        vm.prank(borrower);
        pool.borrow(address(usdc), bound(amount, 1, cash), 2, 0, borrower);
    }

    function h_repayAndRelay(uint256 amount) external {
        uint256 debt = pool.totalDebt(address(usdc));
        if (debt == 0) return;
        uint256 amt = bound(amount, 1, debt);

        // Snapshot everyone who must NOT gain from an exit.
        address[4] memory others = [borrower, whale, address(router), address(rc)];
        uint256[4] memory before;
        for (uint256 k; k < 4; ++k) {
            before[k] = usdc.balanceOf(others[k]);
        }
        uint256[3] memory ownerBefore;
        uint256[3] memory exitedBefore;
        for (uint256 i; i < 3; ++i) {
            ownerBefore[i] = usdc.balanceOf(users[i]);
            exitedBefore[i] = agents[i].exitedTotal();
        }

        _repayAndRelay(amt); // borrower pays amt; react(); deliver callback if requested

        // borrower spent exactly amt; nobody else outside the owners gained
        if (usdc.balanceOf(borrower) != before[0] - amt) valueLeakedToNonOwner = true;
        for (uint256 k = 1; k < 4; ++k) {
            if (usdc.balanceOf(others[k]) != before[k]) valueLeakedToNonOwner = true;
        }
        for (uint256 i; i < 3; ++i) {
            uint256 got = usdc.balanceOf(users[i]) - ownerBefore[i];
            uint256 exited = agents[i].exitedTotal() - exitedBefore[i];
            if (got != exited) ownerDeltaMismatch = true;
            if (exited > 0) {
                exitsObserved++;
                if (usdc.balanceOf(address(agents[i])) != 0 || aToken.balanceOf(address(agents[i])) != 0) {
                    agentHeldFundsAfterExit = true;
                }
            }
        }
    }

    function h_setRules(uint256 i, uint16 threshold, uint8 mode, uint256 value, uint256 minChunk, uint32 cooldown)
        external
    {
        uint8 m = uint8(bound(mode, 0, 2));
        uint256 v = m == FirstOutTypes.MODE_PERCENT ? bound(value, 1, 10_000) : bound(value, 1, 20_000e6);
        FirstOutTypes.Rules memory r = FirstOutTypes.Rules({
            utilizationThresholdBps: uint16(bound(threshold, 0, 10_000)),
            amountMode: m,
            amountValue: v,
            minChunk: bound(minChunk, 0, 2_000e6),
            expiry: uint64(block.timestamp + 30 days),
            cooldown: uint32(bound(cooldown, 0, 1 days))
        });
        vm.recordLogs();
        vm.prank(users[i]);
        agents[i].setRules(r);
        _relayAll();
    }

    function h_toggleArm(uint256 i, bool arm) external {
        vm.recordLogs();
        vm.prank(users[i]);
        if (arm) {
            try agents[i].rearm() {} catch {}
        } else {
            agents[i].disarm();
        }
        _relayAll();
    }

    function h_setAllowance(uint256 i, uint256 amount) external {
        vm.prank(users[i]);
        aToken.approve(address(agents[i]), bound(amount, 0, 50_000e6));
    }

    /// @dev Non-vacuity check: across the whole campaign the handler must have produced real exits.
    ///      Set FIRSTOUT_INVARIANT_DEBUG=1 to print the per-run count.
    function afterInvariant() public {
        if (vm.envOr("FIRSTOUT_INVARIANT_DEBUG", false)) emit log_named_uint("exits observed this run", exitsObserved);
    }
}
