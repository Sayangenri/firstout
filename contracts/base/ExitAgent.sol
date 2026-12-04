// SPDX-License-Identifier: MIT
pragma solidity 0.8.29;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {ReentrancyGuardTransient} from "@openzeppelin/contracts/utils/ReentrancyGuardTransient.sol";
import {IPoolMinimal} from "./interfaces/IPoolMinimal.sol";
import {FirstOutTypes, IExitAgent, IExitAgentFactory} from "./interfaces/IFirstOut.sol";

/// @title ExitAgent (Aave V3 adapter, and the base for other protocols)
/// @notice A lender's personal exit agent (EIP-1167 clone). Non-upgradeable, no admin.
///         It can only ever send value to `owner`: it pulls approved aTokens from the owner and calls
///         `pool.withdraw(asset, amount, owner)` so the underlying lands in the owner's wallet in the same tx.
/// @dev Depends only on the Aave V3 interface: IPool.withdraw, aToken ERC-20, underlying.balanceOf(aToken).
contract ExitAgent is IExitAgent, ReentrancyGuardTransient {
    using SafeERC20 for IERC20;

    // ---- set once in initialize(), never changed afterwards ----
    address public owner;
    IPoolMinimal public pool;
    IERC20 public asset;
    IERC20 public aToken;
    address public router;
    IExitAgentFactory public factory;
    // packed into the factory slot: 20 + 1 + 1 + 8 bytes
    bool private _initialized;
    bool public armed;
    uint64 public lastExit;

    // ---- user-controlled state ----
    FirstOutTypes.Rules internal _rules;
    /// @notice Owner's aToken balance when the current rules were set (base for PERCENT mode).
    uint256 public baseline;
    /// @notice Amount exited under the current rules (reset by setRules / rearm). Packed with exitedTotal.
    uint128 public exitedUnderRules;
    /// @notice Lifetime amount exited (never reset).
    uint128 public exitedTotal;

    event Exited(
        address indexed owner,
        uint256 amount,
        uint256 originBlock,
        bytes32 indexed originTx,
        uint256 blockNumber,
        uint256 timestamp
    );
    event Skipped(FirstOutTypes.SkipReason indexed reason, bytes32 indexed originTx);
    event RulesSet(FirstOutTypes.Rules rules, uint256 baseline);
    event Swept(address indexed token, uint256 amount);

    error AlreadyInitialized();
    error NotRouter();
    error NotOwner();
    error InvalidRules();
    error WithdrawMismatch(uint256 requested, uint256 withdrawn);

    modifier onlyOwner() {
        if (msg.sender != owner) revert NotOwner();
        _;
    }

    /// @dev Lock the implementation contract.
    constructor() {
        _initialized = true;
    }

    function initialize(
        address owner_,
        IPoolMinimal pool_,
        IERC20 asset_,
        IERC20 aToken_,
        address router_,
        IExitAgentFactory factory_,
        FirstOutTypes.Rules calldata rules_
    ) external {
        if (_initialized) revert AlreadyInitialized();
        _initialized = true;
        owner = owner_;
        pool = pool_;
        asset = asset_;
        aToken = aToken_;
        router = router_;
        factory = factory_;
        _initProtocol();
        _applyRules(rules_);
        armed = true;
    }

    // ------------------------------------------------------------------ exit (router only)

    /// @inheritdoc IExitAgent
    /// @dev Never reverts for policy reasons: emits Skipped(reason) and returns 0 instead.
    function exit(uint256 originBlock, bytes32 originTx) external nonReentrant returns (uint256) {
        if (msg.sender != router) revert NotRouter();

        FirstOutTypes.Rules memory r = _rules;
        if (!armed) return _skip(FirstOutTypes.SkipReason.Disarmed, originTx);
        if (block.timestamp >= r.expiry) return _skip(FirstOutTypes.SkipReason.Expired, originTx);
        if (lastExit != 0 && block.timestamp < uint256(lastExit) + r.cooldown) {
            return _skip(FirstOutTypes.SkipReason.Cooldown, originTx);
        }
        if (utilizationBps() < r.utilizationThresholdBps) {
            return _skip(FirstOutTypes.SkipReason.BelowThreshold, originTx);
        }

        uint256 amount = exitableAmount();
        if (amount == 0 || amount < r.minChunk) return _skip(FirstOutTypes.SkipReason.BelowMinChunk, originTx);

        // effects
        lastExit = uint64(block.timestamp);
        // amount <= owner's aToken balance, so it always fits in 128 bits
        exitedUnderRules += uint128(amount);
        exitedTotal += uint128(amount);

        // interactions: protocol-specific withdrawal that pays the owner directly
        _withdrawToOwner(amount);

        emit Exited(owner, amount, originBlock, originTx, block.number, block.timestamp);
        return amount;
    }

    // ------------------------------------------------------------------ owner controls

    function setRules(FirstOutTypes.Rules calldata rules_) external onlyOwner {
        _applyRules(rules_);
        armed = true;
        factory.notifyUpdated(rules_.minChunk, rules_.expiry, true);
    }

    function disarm() external onlyOwner {
        armed = false;
        factory.notifyDisarmed();
    }

    /// @notice Re-arm with the current rules; resets the per-rules exit counter and PERCENT baseline.
    function rearm() external onlyOwner {
        FirstOutTypes.Rules memory r = _rules;
        if (r.expiry <= block.timestamp) revert InvalidRules();
        armed = true;
        baseline = _position();
        exitedUnderRules = 0;
        factory.notifyUpdated(r.minChunk, r.expiry, true);
    }

    /// @notice Send any balance of `token` held by this agent to the owner. Callable by anyone: the
    ///         destination is fixed to `owner`, so there is nothing to gain by calling it for someone else.
    function sweep(IERC20 token) external nonReentrant {
        uint256 bal = token.balanceOf(address(this));
        if (bal > 0) token.safeTransfer(owner, bal);
        emit Swept(address(token), bal);
    }

    // ------------------------------------------------------------------ views

    function rules() external view returns (FirstOutTypes.Rules memory) {
        return _rules;
    }

    /// @notice 1 - cash / aToken.totalSupply, in bps. Works for DemoPool and real Aave.
    function utilizationBps() public view virtual returns (uint256) {
        uint256 supply = aToken.totalSupply();
        if (supply == 0) return 0;
        uint256 cash = asset.balanceOf(address(aToken));
        if (cash >= supply) return 0;
        return ((supply - cash) * 10_000) / supply;
    }

    /// @notice min(available cash, owner aToken balance, allowance to this agent, remaining under rules).
    function exitableAmount() public view returns (uint256 amount) {
        amount = _cash();
        amount = _min(amount, _position());
        amount = _min(amount, _approved());
        amount = _min(amount, remainingUnderRules());
    }

    function remainingUnderRules() public view returns (uint256) {
        FirstOutTypes.Rules memory r = _rules;
        if (r.amountMode == FirstOutTypes.MODE_ALL) return type(uint256).max;
        uint256 cap = r.amountMode == FirstOutTypes.MODE_FIXED ? r.amountValue : (baseline * r.amountValue) / 10_000;
        return cap > exitedUnderRules ? cap - exitedUnderRules : 0;
    }

    // ------------------------------------------------------------------ internal

    function _applyRules(FirstOutTypes.Rules calldata r) internal {
        if (
            r.utilizationThresholdBps > 10_000 || r.amountMode > FirstOutTypes.MODE_FIXED
                || (r.amountMode == FirstOutTypes.MODE_PERCENT && (r.amountValue == 0 || r.amountValue > 10_000))
                || (r.amountMode == FirstOutTypes.MODE_FIXED && r.amountValue == 0) || r.expiry <= block.timestamp
        ) revert InvalidRules();
        _rules = r;
        baseline = _position();
        exitedUnderRules = 0;
        emit RulesSet(r, baseline);
    }

    // ------------------------------------------------------------------ protocol hooks (Aave V3 defaults)

    /// @dev Called once in initialize(), before the rules are applied.
    function _initProtocol() internal virtual {}

    /// @dev Cash the pool can pay out right now.
    function _cash() internal view virtual returns (uint256) {
        return asset.balanceOf(address(aToken));
    }

    /// @dev The owner's withdrawable position, in underlying units.
    function _position() internal view virtual returns (uint256) {
        return aToken.balanceOf(owner);
    }

    /// @dev How much the owner has allowed this agent to move.
    function _approved() internal view virtual returns (uint256) {
        return aToken.allowance(owner, address(this));
    }

    /// @dev Withdraw `amount` of the underlying to the owner. Must revert if it can't.
    function _withdrawToOwner(uint256 amount) internal virtual {
        aToken.safeTransferFrom(owner, address(this), amount);
        uint256 withdrawn = pool.withdraw(address(asset), amount, owner);
        if (withdrawn != amount) revert WithdrawMismatch(amount, withdrawn);
    }

    function _skip(FirstOutTypes.SkipReason reason, bytes32 originTx) internal returns (uint256) {
        emit Skipped(reason, originTx);
        return 0;
    }

    function _min(uint256 a, uint256 b) internal pure returns (uint256) {
        return a < b ? a : b;
    }
}
