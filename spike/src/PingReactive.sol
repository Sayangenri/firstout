// SPDX-License-Identifier: MIT
pragma solidity 0.8.29;

import { ISystemContract } from "@reactive/src/interfaces/ISystemContract.sol";
import { IReactive } from "@reactive/src/interfaces/IReactive.sol";
import { AbstractReactive } from "@reactive/src/base/AbstractReactive.sol";

/// @title PingReactive (spike, Lasna)
/// @notice Ping on Base Sepolia -> react() -> callback to PongReceiver on Base Sepolia.
///         Also subscribes to Aave-signature `Repay` filtered by topic1 == reserveA (S5).
/// @dev react() never reverts: unknown logs are ignored, the callback request is wrapped in try/catch.
contract PingReactive is AbstractReactive {
    uint256 public constant PING_TOPIC0 = uint256(keccak256("Ping(uint256,address)"));
    uint256 public constant REPAY_TOPIC0 = uint256(keccak256("Repay(address,address,address,uint256,bool)"));

    uint256 public immutable originChainId;
    address public immutable pinger;
    address public immutable reserveA;

    address public owner;
    address public receiver;
    uint64 public gasLimit = 300_000;
    /// @notice 0 = call pong(); k > 0 = call burn(k) to size batched callback gas (S6).
    uint256 public burnK;

    event Reacted(uint8 indexed kind, uint256 indexed originTx, uint256 value, bool callbackRequested);
    event Ignored(uint256 indexed topic0, uint256 indexed originTx);

    error NotOwner();

    modifier onlyOwner() {
        if (msg.sender != owner) revert NotOwner();
        _;
    }

    constructor(uint256 originChainId_, address pinger_, address reserveA_) payable {
        owner = msg.sender;
        originChainId = originChainId_;
        pinger = pinger_;
        reserveA = reserveA_;

        SYSTEM.subscribe(originChainId_, pinger_, PING_TOPIC0, REACTIVE_IGNORE, REACTIVE_IGNORE, REACTIVE_IGNORE);
        SYSTEM.subscribe(
            originChainId_, pinger_, REPAY_TOPIC0, uint256(uint160(reserveA_)), REACTIVE_IGNORE, REACTIVE_IGNORE
        );
    }

    function setReceiver(address receiver_) external onlyOwner {
        receiver = receiver_;
    }

    function setGasLimit(uint64 gasLimit_) external onlyOwner {
        gasLimit = gasLimit_;
    }

    function setBurnK(uint256 k_) external onlyOwner {
        burnK = k_;
    }

    /// @notice Anyone may settle this contract's debt from its own balance.
    function coverDebt() external {
        _coverDebt();
    }

    /// @inheritdoc IReactive
    function react(LogRecord memory log_) external onlySystem {
        if (log_.chainId != originChainId || log_.contractAddress != pinger) {
            emit Ignored(log_.topic0, log_.txHash);
            return;
        }

        if (log_.topic0 == PING_TOPIC0 && log_.opCode == 3) {
            uint256 n = log_.topic1;
            bytes memory payload = burnK == 0
                ? abi.encodeWithSignature(
                    "pong(address,uint256,uint256,uint256)", address(0), n, log_.blockNumber, log_.txHash
                )
                : abi.encodeWithSignature(
                    "burn(address,uint256,uint256,uint256,uint256)",
                    address(0),
                    burnK,
                    n,
                    log_.blockNumber,
                    log_.txHash
                );
            emit Reacted(0, log_.txHash, n, _requestCallback(payload));
        } else if (log_.topic0 == REPAY_TOPIC0 && log_.opCode == 4 && log_.data.length == 64) {
            (uint256 amount,) = abi.decode(log_.data, (uint256, bool));
            emit Reacted(1, log_.txHash, amount, false);
        } else {
            emit Ignored(log_.topic0, log_.txHash);
        }
    }

    function _requestCallback(bytes memory payload_) internal returns (bool) {
        if (receiver == address(0)) return false;
        try SYSTEM.requestCallbackV_1_0(
            ISystemContract.CallbackConfiguration_V_1_0({
                chainId: originChainId, recipient: receiver, gasLimit: gasLimit, payload: payload_
            })
        ) {
            return true;
        } catch {
            return false;
        }
    }
}
