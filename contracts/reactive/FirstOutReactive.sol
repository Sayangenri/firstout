// SPDX-License-Identifier: MIT
pragma solidity 0.8.29;

import {ISystemContract} from "@reactive/src/interfaces/ISystemContract.sol";
import {IReactive} from "@reactive/src/interfaces/IReactive.sol";
import {AbstractReactive} from "@reactive/src/base/AbstractReactive.sol";

/// @title FirstOutReactive
/// @notice Watches one lending market's "cash came back" events (Aave V3 Repay/Supply, Compound V3 Supply,
///         or Morpho Blue Repay/Supply for one market id) and the ExitAgentFactory's registry events. On cash-in it selects eligible agents and
///         requests ONE callback: FirstOutRouter.execute(address(0), agents, originBlock, originTx).
/// @dev react() never reverts on data: unknown or malformed logs are ignored, duplicates are dropped,
///      and the callback request is wrapped in try/catch. A reverting react() is still billed.
contract FirstOutReactive is AbstractReactive {
    // ---- topic0 constants (Aave V3 + FirstOut factory) ----
    uint256 public constant REPAY_TOPIC0 = uint256(keccak256("Repay(address,address,address,uint256,bool)"));
    uint256 public constant SUPPLY_TOPIC0 = uint256(keccak256("Supply(address,address,address,uint256,uint16)"));
    uint256 public constant ARMED_TOPIC0 =
        uint256(keccak256("AgentArmed(address,address,address,address,uint256,uint64)"));
    uint256 public constant UPDATED_TOPIC0 = uint256(keccak256("AgentUpdated(address,uint256,uint64,bool)"));
    uint256 public constant DISARMED_TOPIC0 = uint256(keccak256("AgentDisarmed(address)"));
    // Compound V3 (Comet): a repayment is a Supply of the base asset. One base asset per Comet, so no topic filter.
    uint256 public constant COMET_SUPPLY_TOPIC0 = uint256(keccak256("Supply(address,address,uint256)"));
    // Morpho Blue: topic1 is the market id.
    uint256 public constant MORPHO_SUPPLY_TOPIC0 =
        uint256(keccak256("Supply(bytes32,address,address,uint256,uint256)"));
    uint256 public constant MORPHO_REPAY_TOPIC0 = uint256(keccak256("Repay(bytes32,address,address,uint256,uint256)"));

    uint8 public constant PROTOCOL_AAVE_V3 = 0;
    uint8 public constant PROTOCOL_COMPOUND_V3 = 1;
    uint8 public constant PROTOCOL_MORPHO_BLUE = 2;

    uint256 public constant MAX_BATCH_CAP = 20;
    uint64 public constant MIN_GAS_LIMIT = 200_000;
    /// @notice Bound on registry entries scanned per react() (Lasna reactive tx gas cap is 900k).
    uint256 public constant MAX_SCAN = 100;

    uint256 public immutable originChainId;
    uint8 public immutable protocol;
    address public immutable pool;
    /// @notice Aave: the reserve (asset) address. Compound V3: the base asset (not used as a filter).
    address public immutable reserve;
    /// @notice Morpho Blue: the market id. Zero otherwise.
    bytes32 public immutable marketId;
    address public immutable factory;

    struct Info {
        uint128 minChunk;
        uint64 expiry;
        bool active;
        bool known;
    }

    address public owner;
    address public router;
    uint256 public batchCap = 10;
    uint64 public callbackGasLimit = 1_500_000;
    bool public paused;

    mapping(address => Info) public agentInfo;
    address[] public agents;
    /// @notice Round-robin start index so no agent is permanently at the back of the batch.
    uint256 public cursor;
    mapping(bytes32 => bool) public seen;

    event Dispatched(uint256 indexed originTx, uint256 agentCount, uint256 amount, bool requested);
    event NoEligibleAgents(uint256 indexed originTx, uint256 amount);
    event RegistryUpdated(address indexed agent, uint256 minChunk, uint64 expiry, bool active);
    event Ignored(uint256 indexed topic0, uint256 indexed originTx, uint8 code);
    event ConfigUpdated(address router, uint256 batchCap, uint64 gasLimit, bool paused);

    error NotOwner();
    error InvalidConfig();

    modifier onlyOwner() {
        if (msg.sender != owner) revert NotOwner();
        _;
    }

    constructor(
        uint256 originChainId_,
        uint8 protocol_,
        address pool_,
        address reserve_,
        bytes32 marketId_,
        address factory_
    ) payable {
        if (protocol_ > PROTOCOL_MORPHO_BLUE) revert InvalidConfig();
        owner = msg.sender;
        originChainId = originChainId_;
        protocol = protocol_;
        pool = pool_;
        reserve = reserve_;
        marketId = marketId_;
        factory = factory_;

        // Cash returning to the watched market
        if (protocol_ == PROTOCOL_AAVE_V3) {
            uint256 reserveTopic = uint256(uint160(reserve_));
            SYSTEM.subscribe(originChainId_, pool_, REPAY_TOPIC0, reserveTopic, REACTIVE_IGNORE, REACTIVE_IGNORE);
            SYSTEM.subscribe(originChainId_, pool_, SUPPLY_TOPIC0, reserveTopic, REACTIVE_IGNORE, REACTIVE_IGNORE);
        } else if (protocol_ == PROTOCOL_COMPOUND_V3) {
            SYSTEM.subscribe(
                originChainId_, pool_, COMET_SUPPLY_TOPIC0, REACTIVE_IGNORE, REACTIVE_IGNORE, REACTIVE_IGNORE
            );
        } else {
            uint256 idTopic = uint256(marketId_);
            SYSTEM.subscribe(originChainId_, pool_, MORPHO_SUPPLY_TOPIC0, idTopic, REACTIVE_IGNORE, REACTIVE_IGNORE);
            SYSTEM.subscribe(originChainId_, pool_, MORPHO_REPAY_TOPIC0, idTopic, REACTIVE_IGNORE, REACTIVE_IGNORE);
        }
        // Registry (AgentArmed filtered to our pool: topic3)
        uint256 poolTopic = uint256(uint160(pool_));
        SYSTEM.subscribe(originChainId_, factory_, ARMED_TOPIC0, REACTIVE_IGNORE, REACTIVE_IGNORE, poolTopic);
        SYSTEM.subscribe(originChainId_, factory_, UPDATED_TOPIC0, REACTIVE_IGNORE, REACTIVE_IGNORE, REACTIVE_IGNORE);
        SYSTEM.subscribe(originChainId_, factory_, DISARMED_TOPIC0, REACTIVE_IGNORE, REACTIVE_IGNORE, REACTIVE_IGNORE);
    }

    // ------------------------------------------------------------------ owner

    function setRouter(address router_) external onlyOwner {
        router = router_;
        _emitConfig();
    }

    function setBatchCap(uint256 cap_) external onlyOwner {
        if (cap_ == 0 || cap_ > MAX_BATCH_CAP) revert InvalidConfig();
        batchCap = cap_;
        _emitConfig();
    }

    function setCallbackGasLimit(uint64 gasLimit_) external onlyOwner {
        if (gasLimit_ < MIN_GAS_LIMIT) revert InvalidConfig();
        callbackGasLimit = gasLimit_;
        _emitConfig();
    }

    function setPaused(bool paused_) external onlyOwner {
        paused = paused_;
        _emitConfig();
    }

    /// @notice Anyone may settle this contract's debt from its own balance.
    function coverDebt() external {
        _coverDebt();
    }

    /// @notice Recover unused operating funds (lREACT) held by this contract, e.g. when retiring a deployment.
    ///         Cannot touch reserves held by the system contract. Pause first to stop new reactions.
    function withdrawFunds(address payable to, uint256 amount) external onlyOwner {
        (bool ok,) = to.call{value: amount}("");
        if (!ok) revert InvalidConfig();
    }

    // ------------------------------------------------------------------ react

    /// @inheritdoc IReactive
    function react(LogRecord memory log_) external onlySystem {
        if (log_.chainId != originChainId) return _ignore(log_, 1);

        bytes32 key = keccak256(abi.encode(log_.txHash, log_.logIndex));
        if (seen[key]) return _ignore(log_, 2);
        seen[key] = true;

        if (log_.contractAddress == pool) {
            _onPoolEvent(log_);
        } else if (log_.contractAddress == factory) {
            _onFactoryEvent(log_);
        } else {
            _ignore(log_, 3);
        }
    }

    function _onPoolEvent(LogRecord memory log_) internal {
        (bool ok, uint256 amount) = _cashIn(log_);
        if (!ok) return _ignore(log_, 4);
        if (amount == 0) return _ignore(log_, 5);
        if (paused || router == address(0)) return _ignore(log_, 6);

        address[] memory selected = _select(amount);
        if (selected.length == 0) {
            emit NoEligibleAgents(log_.txHash, amount);
            return;
        }

        bytes memory payload = abi.encodeWithSignature(
            "execute(address,address[],uint256,bytes32)", address(0), selected, log_.blockNumber, bytes32(log_.txHash)
        );
        bool requested;
        try SYSTEM.requestCallbackV_1_0(
            ISystemContract.CallbackConfiguration_V_1_0({
                chainId: originChainId, recipient: router, gasLimit: callbackGasLimit, payload: payload
            })
        ) {
            requested = true;
        } catch {}
        emit Dispatched(log_.txHash, selected.length, amount, requested);
    }

    /// @dev Decode the cash that came back from one protocol event. Raw words only: abi.decode into
    ///      bool/address would revert on dirty bits, and react() must not revert.
    ///      Returns ok=false for logs that don't match the watched market's shape.
    function _cashIn(LogRecord memory log_) internal view returns (bool ok, uint256 amount) {
        uint8 p = protocol;
        if (p == PROTOCOL_AAVE_V3) {
            if (log_.opCode != 4 || log_.topic1 != uint256(uint160(reserve)) || log_.data.length != 64) {
                return (false, 0);
            }
            if (log_.topic0 == REPAY_TOPIC0) {
                (uint256 amt, uint256 useATokens) = abi.decode(log_.data, (uint256, uint256)); // (amount, useATokens)
                // Repaying with aTokens burns supply but brings no cash into the pool.
                return (true, useATokens == 0 ? amt : 0);
            }
            if (log_.topic0 == SUPPLY_TOPIC0) {
                (, amount) = abi.decode(log_.data, (uint256, uint256)); // (user, amount)
                return (true, amount);
            }
            return (false, 0);
        }
        if (p == PROTOCOL_COMPOUND_V3) {
            if (log_.opCode != 3 || log_.topic0 != COMET_SUPPLY_TOPIC0 || log_.data.length != 32) return (false, 0);
            return (true, abi.decode(log_.data, (uint256))); // (amount)
        }
        if (
            log_.opCode != 4 || log_.topic1 != uint256(marketId) || log_.data.length != 64
                || (log_.topic0 != MORPHO_SUPPLY_TOPIC0 && log_.topic0 != MORPHO_REPAY_TOPIC0)
        ) return (false, 0);
        (amount,) = abi.decode(log_.data, (uint256, uint256)); // (assets, shares)
        return (true, amount);
    }

    function _onFactoryEvent(LogRecord memory log_) internal {
        address agent = address(uint160(log_.topic1));
        if (log_.topic0 == ARMED_TOPIC0) {
            // topics: agent, owner, pool ; data: (asset, minChunk, expiry)
            if (log_.opCode != 4 || log_.data.length != 96 || log_.topic3 != uint256(uint160(pool))) {
                return _ignore(log_, 7);
            }
            (uint256 asset, uint256 minChunk, uint256 expiry) = abi.decode(log_.data, (uint256, uint256, uint256));
            if (asset != uint256(uint160(reserve))) return _ignore(log_, 8);
            _upsert(agent, minChunk, _toU64(expiry), true);
        } else if (log_.topic0 == UPDATED_TOPIC0) {
            // topics: agent ; data: (minChunk, expiry, active). Only for agents we already track.
            if (log_.opCode != 2 || log_.data.length != 96 || !agentInfo[agent].known) return _ignore(log_, 9);
            (uint256 minChunk, uint256 expiry, uint256 active) = abi.decode(log_.data, (uint256, uint256, uint256));
            _upsert(agent, minChunk, _toU64(expiry), active != 0);
        } else if (log_.topic0 == DISARMED_TOPIC0) {
            if (log_.opCode != 2 || !agentInfo[agent].known) return _ignore(log_, 10);
            Info storage info = agentInfo[agent];
            info.active = false;
            emit RegistryUpdated(agent, info.minChunk, info.expiry, false);
        } else {
            _ignore(log_, 11);
        }
    }

    // ------------------------------------------------------------------ registry

    function _upsert(address agent, uint256 minChunk, uint64 expiry, bool active) internal {
        Info storage info = agentInfo[agent];
        if (!info.known) {
            info.known = true;
            agents.push(agent);
        }
        info.minChunk = minChunk > type(uint128).max ? type(uint128).max : uint128(minChunk);
        info.expiry = expiry;
        info.active = active;
        emit RegistryUpdated(agent, minChunk, expiry, active);
    }

    /// @dev Active, unexpired agents with minChunk <= amount; at most batchCap; round-robin from `cursor`.
    function _select(uint256 amount) internal returns (address[] memory selected) {
        uint256 len = agents.length;
        uint256 cap = batchCap;
        selected = new address[](cap);
        uint256 n;
        uint256 scan = len < MAX_SCAN ? len : MAX_SCAN;
        uint256 start = len == 0 ? 0 : cursor % len;
        uint256 i;
        for (; i < scan && n < cap; ++i) {
            address a = agents[(start + i) % len];
            Info memory info = agentInfo[a];
            if (info.active && info.expiry > block.timestamp && info.minChunk <= amount) {
                selected[n++] = a;
            }
        }
        // Fairness: order inside a batch decides who reaches the refill first. If the whole registry fit in
        // this scan, rotate the start by one so a different agent leads the next batch; otherwise resume
        // right after the last agent scanned so agents beyond the cap get their turn.
        if (len != 0) cursor = i == len ? (start + 1) % len : (start + i) % len;
        assembly {
            mstore(selected, n)
        }
    }

    // ------------------------------------------------------------------ views

    function agentCount() external view returns (uint256) {
        return agents.length;
    }

    /// @notice Preview of which agents a cash-in of `amount` would select right now (ignores cursor rotation side effects).
    function previewSelection(uint256 amount) external view returns (address[] memory selected) {
        uint256 len = agents.length;
        selected = new address[](batchCap);
        uint256 n;
        uint256 start = len == 0 ? 0 : cursor % len;
        for (uint256 i; i < len && i < MAX_SCAN && n < batchCap; ++i) {
            address a = agents[(start + i) % len];
            Info memory info = agentInfo[a];
            if (info.active && info.expiry > block.timestamp && info.minChunk <= amount) selected[n++] = a;
        }
        assembly {
            mstore(selected, n)
        }
    }

    // ------------------------------------------------------------------ internal

    function _toU64(uint256 x) internal pure returns (uint64) {
        return x > type(uint64).max ? type(uint64).max : uint64(x);
    }

    function _ignore(LogRecord memory log_, uint8 code) internal {
        emit Ignored(log_.topic0, log_.txHash, code);
    }

    function _emitConfig() internal {
        emit ConfigUpdated(router, batchCap, callbackGasLimit, paused);
    }
}
