// SPDX-License-Identifier: MIT
pragma solidity 0.8.29;

import {IAccessControl} from "@openzeppelin/contracts/access/IAccessControl.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {FirstOutFixture} from "./utils/FirstOutFixture.sol";
import {IPoolMinimal} from "../contracts/base/interfaces/IPoolMinimal.sol";
import {DemoPool} from "../contracts/base/demo/DemoPool.sol";
import {DemoAToken} from "../contracts/base/demo/DemoAToken.sol";
import {DemoUSDC} from "../contracts/base/demo/DemoUSDC.sol";

contract DemoPoolTest is FirstOutFixture {
    // ---------------------------------------------------------------- interface parity with Aave V3
    // Constants taken from the live Aave V3 Pool on Base Sepolia (see IPoolMinimal natspec).
    bytes4 constant AAVE_SUPPLY = 0x617ba037;
    bytes4 constant AAVE_WITHDRAW = 0x69328dec;
    bytes4 constant AAVE_BORROW = 0xa415bcad;
    bytes4 constant AAVE_REPAY = 0x573ade81;
    bytes32 constant AAVE_SUPPLY_T0 = 0x2b627736bca15cd5381dcf80b0bf11fd197d01a037c52b927a881a10fb73ba61;
    bytes32 constant AAVE_WITHDRAW_T0 = 0x3115d1449a7b732c986cba18244e897a450f61e1bb8d589cd2e69e6c8924f9f7;
    bytes32 constant AAVE_BORROW_T0 = 0xb3d084820fb1a9decffb176436bd02558d15fac9b0ddfed8c465bc7359d7dce0;
    bytes32 constant AAVE_REPAY_T0 = 0xa534c8dbe71f871f9f3530e97a74601fea17b426cae02e1c5aee42c96c784051;

    function test_parity_functionSelectors() public pure {
        assertEq(IPoolMinimal.supply.selector, AAVE_SUPPLY);
        assertEq(IPoolMinimal.withdraw.selector, AAVE_WITHDRAW);
        assertEq(IPoolMinimal.borrow.selector, AAVE_BORROW);
        assertEq(IPoolMinimal.repay.selector, AAVE_REPAY);
        assertEq(DemoPool.supply.selector, AAVE_SUPPLY);
        assertEq(DemoPool.withdraw.selector, AAVE_WITHDRAW);
        assertEq(DemoPool.borrow.selector, AAVE_BORROW);
        assertEq(DemoPool.repay.selector, AAVE_REPAY);
    }

    function test_parity_eventTopics() public pure {
        assertEq(IPoolMinimal.Supply.selector, AAVE_SUPPLY_T0);
        assertEq(IPoolMinimal.Withdraw.selector, AAVE_WITHDRAW_T0);
        assertEq(IPoolMinimal.Borrow.selector, AAVE_BORROW_T0);
        assertEq(IPoolMinimal.Repay.selector, AAVE_REPAY_T0);
        assertEq(keccak256("Repay(address,address,address,uint256,bool)"), AAVE_REPAY_T0);
        assertEq(keccak256("Supply(address,address,address,uint256,uint16)"), AAVE_SUPPLY_T0);
    }

    /// @dev Runtime check: the pool's bytecode dispatches every Aave selector (no fallback exists, so a
    ///      missing selector would revert with empty data rather than a typed error).
    function test_parity_runtimeDispatch() public {
        _fundAndSupply(alice, 1_000e6);
        (bool ok,) = address(pool).call(abi.encodeWithSelector(AAVE_WITHDRAW, address(usdc), 1e6, alice));
        assertFalse(ok, "alice has no allowance issue but caller is test contract with no aTokens");
        vm.prank(alice);
        (ok,) = address(pool).call(abi.encodeWithSelector(AAVE_WITHDRAW, address(usdc), 1e6, alice));
        assertTrue(ok);
    }

    // ---------------------------------------------------------------- supply / withdraw

    function test_supply_mintsATokensAndEmitsAaveEvent() public {
        vm.startPrank(alice);
        usdc.faucet();
        usdc.approve(address(pool), 1_000e6);
        vm.expectEmit(true, true, true, true, address(pool));
        emit IPoolMinimal.Supply(address(usdc), alice, bob, 1_000e6, 7);
        pool.supply(address(usdc), 1_000e6, bob, 7);
        vm.stopPrank();
        assertEq(aToken.balanceOf(bob), 1_000e6);
        assertEq(usdc.balanceOf(address(aToken)), 1_000e6);
        assertEq(pool.availableLiquidity(address(usdc)), 1_000e6);
    }

    function test_withdraw_happyPathAndMax() public {
        _fundAndSupply(alice, 1_000e6);
        vm.prank(alice);
        vm.expectEmit(true, true, true, true, address(pool));
        emit IPoolMinimal.Withdraw(address(usdc), alice, bob, 400e6);
        assertEq(pool.withdraw(address(usdc), 400e6, bob), 400e6);
        assertEq(usdc.balanceOf(bob), 400e6);
        vm.prank(alice);
        assertEq(pool.withdraw(address(usdc), type(uint256).max, alice), 600e6);
        assertEq(aToken.balanceOf(alice), 0);
    }

    function test_withdraw_revertsAt100PercentUtilization() public {
        _fundAndSupply(alice, 1_000e6);
        _freeze();
        assertEq(pool.utilizationBps(address(usdc)), 10_000);
        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(DemoPool.InsufficientLiquidity.selector, 1e6, 0));
        pool.withdraw(address(usdc), 1e6, alice);
    }

    function test_withdraw_revertsWhenCashBelowAmount() public {
        _fundAndSupply(alice, 1_000e6);
        vm.prank(borrower);
        pool.borrow(address(usdc), 900e6, 2, 0, borrower);
        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(DemoPool.InsufficientLiquidity.selector, 101e6, 100e6));
        pool.withdraw(address(usdc), 101e6, alice);
    }

    function test_withdraw_zeroAndNoBalance() public {
        vm.expectRevert(DemoPool.InvalidAmount.selector);
        pool.withdraw(address(usdc), type(uint256).max, alice);
    }

    // ---------------------------------------------------------------- borrow / repay

    function test_borrow_happyPathAndEvent() public {
        _fundAndSupply(alice, 1_000e6);
        vm.prank(borrower);
        vm.expectEmit(true, true, true, true, address(pool));
        emit IPoolMinimal.Borrow(address(usdc), borrower, borrower, 250e6, 2, 0, 0);
        pool.borrow(address(usdc), 250e6, 2, 0, borrower);
        assertEq(usdc.balanceOf(borrower), 250e6);
        assertEq(pool.totalDebt(address(usdc)), 250e6);
        assertEq(pool.utilizationBps(address(usdc)), 2_500);
    }

    function test_borrow_onlyDemoBorrower() public {
        _fundAndSupply(alice, 1_000e6);
        bytes32 role = pool.DEMO_BORROWER();
        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(IAccessControl.AccessControlUnauthorizedAccount.selector, alice, role));
        pool.borrow(address(usdc), 1e6, 2, 0, alice);
    }

    function test_borrow_revertsBeyondCash() public {
        _fundAndSupply(alice, 1_000e6);
        vm.prank(borrower);
        vm.expectRevert(abi.encodeWithSelector(DemoPool.InsufficientLiquidity.selector, 1_001e6, 1_000e6));
        pool.borrow(address(usdc), 1_001e6, 2, 0, borrower);
    }

    function test_repay_happyPathEventAndMax() public {
        _fundAndSupply(alice, 1_000e6);
        _freeze();
        vm.startPrank(borrower);
        usdc.approve(address(pool), type(uint256).max);
        vm.expectEmit(true, true, true, true, address(pool));
        emit IPoolMinimal.Repay(address(usdc), borrower, borrower, 300e6, false);
        assertEq(pool.repay(address(usdc), 300e6, 2, borrower), 300e6);
        assertEq(pool.repay(address(usdc), type(uint256).max, 2, borrower), 700e6);
        vm.stopPrank();
        assertEq(pool.totalDebt(address(usdc)), 0);
        assertEq(pool.availableLiquidity(address(usdc)), 1_000e6);
        assertEq(pool.utilizationBps(address(usdc)), 0);
    }

    function test_repay_noDebtReverts() public {
        vm.expectRevert(DemoPool.NoDebt.selector);
        pool.repay(address(usdc), 1, 2, alice);
    }

    function test_unsupportedAssetReverts() public {
        address other = address(0xDEAD);
        vm.expectRevert(abi.encodeWithSelector(DemoPool.UnsupportedAsset.selector, other));
        pool.supply(other, 1, alice, 0);
        vm.expectRevert(abi.encodeWithSelector(DemoPool.UnsupportedAsset.selector, other));
        pool.utilizationBps(other);
    }

    function test_utilization_emptyPoolIsZero() public view {
        assertEq(pool.utilizationBps(address(usdc)), 0);
    }

    // ---------------------------------------------------------------- tokens

    function test_aToken_onlyPool() public {
        vm.expectRevert(DemoAToken.OnlyPool.selector);
        aToken.mint(alice, 1);
        vm.expectRevert(DemoAToken.OnlyPool.selector);
        aToken.burn(alice, 1);
        vm.expectRevert(DemoAToken.OnlyPool.selector);
        aToken.transferUnderlying(alice, 1);
        assertEq(aToken.decimals(), 6);
        assertEq(aToken.UNDERLYING_ASSET_ADDRESS(), address(usdc));
        assertEq(aToken.POOL(), address(pool));
    }

    function test_aToken_isTransferable() public {
        _fundAndSupply(alice, 100e6);
        vm.prank(alice);
        IERC20(address(aToken)).transfer(bob, 40e6);
        assertEq(aToken.balanceOf(bob), 40e6);
    }

    function test_usdc_faucetCooldown() public {
        assertEq(usdc.decimals(), 6);
        vm.startPrank(alice);
        usdc.faucet();
        assertEq(usdc.balanceOf(alice), 10_000e6);
        vm.expectRevert(abi.encodeWithSelector(DemoUSDC.FaucetCooldown.selector, block.timestamp + 1 hours));
        usdc.faucet();
        vm.warp(block.timestamp + 1 hours);
        usdc.faucet();
        vm.stopPrank();
        assertEq(usdc.balanceOf(alice), 20_000e6);
    }

    // ---------------------------------------------------------------- fuzz

    /// @dev Accounting identity (no interest): aToken supply == cash + debt; utilization matches.
    function testFuzz_accountingIdentity(uint96 supplied, uint96 borrowed, uint96 repaid) public {
        uint256 s = bound(supplied, 1, 1e12);
        uint256 b = bound(borrowed, 0, s);
        _fundAndSupply(alice, s);
        if (b > 0) {
            vm.prank(borrower);
            pool.borrow(address(usdc), b, 2, 0, borrower);
        }
        uint256 r = b == 0 ? 0 : bound(repaid, 0, b);
        if (r > 0) {
            vm.startPrank(borrower);
            usdc.approve(address(pool), r);
            pool.repay(address(usdc), r, 2, borrower);
            vm.stopPrank();
        }
        uint256 cash = pool.availableLiquidity(address(usdc));
        uint256 debt = pool.totalDebt(address(usdc));
        assertEq(aToken.totalSupply(), cash + debt);
        assertEq(pool.utilizationBps(address(usdc)), (debt * 10_000) / (cash + debt));
    }

    function testFuzz_withdrawNeverExceedsCash(uint96 supplied, uint96 borrowed, uint96 req) public {
        uint256 s = bound(supplied, 1, 1e12);
        uint256 b = bound(borrowed, 0, s);
        _fundAndSupply(alice, s);
        if (b > 0) {
            vm.prank(borrower);
            pool.borrow(address(usdc), b, 2, 0, borrower);
        }
        uint256 w = bound(req, 1, s);
        uint256 cash = s - b;
        vm.prank(alice);
        if (w > cash) {
            vm.expectRevert(abi.encodeWithSelector(DemoPool.InsufficientLiquidity.selector, w, cash));
            pool.withdraw(address(usdc), w, alice);
        } else {
            pool.withdraw(address(usdc), w, alice);
            assertEq(aToken.balanceOf(alice), s - w);
        }
    }
}
