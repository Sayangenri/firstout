// SPDX-License-Identifier: MIT
pragma solidity 0.8.29;

import { IPayable } from "@reactive/src/interfaces/IPayable.sol";
import { AbstractCallback } from "@reactive/src/base/AbstractCallback.sol";

/// @notice Minimal token with open moves (spike only) to approximate ExitAgent storage writes.
contract SpikeToken {
    mapping(address => uint256) public balanceOf;

    function mint(address to, uint256 amount) external {
        balanceOf[to] += amount;
    }

    function move(address from, address to, uint256 amount) external {
        balanceOf[from] -= amount;
        balanceOf[to] += amount;
    }
}

/// @notice Approximates one ExitAgent.exit(): rule reads, balance read, pull aToken, burn, send underlying.
contract SpikeAgent {
    SpikeToken public immutable aToken;
    SpikeToken public immutable usdc;
    address public immutable owner;
    address public immutable vault;
    uint256 public threshold = 9_500;
    uint256 public minChunk = 1;
    uint256 public lastExit;
    uint256 public exitedTotal;

    event Exited(address indexed owner, uint256 amount);

    constructor(SpikeToken aToken_, SpikeToken usdc_, address owner_, address vault_) {
        aToken = aToken_;
        usdc = usdc_;
        owner = owner_;
        vault = vault_;
    }

    function exit() external {
        if (threshold == 0 || minChunk == 0) return;
        uint256 amount = aToken.balanceOf(owner);
        if (amount == 0) return;
        amount = amount > 1e6 ? 1e6 : amount;
        lastExit = block.timestamp;
        exitedTotal += amount;
        aToken.move(owner, address(this), amount); // transferFrom
        aToken.move(address(this), vault, amount); // burn
        usdc.move(vault, owner, amount); // underlying out
        emit Exited(owner, amount);
    }
}

/// @title PongReceiver (spike, Base Sepolia destination)
contract PongReceiver is AbstractCallback {
    event Pong(uint256 indexed n, address indexed rvm, uint256 originBlock, uint256 indexed originTx, uint256 ts);
    event Burned(uint256 indexed n, uint256 k, uint256 gasUsed, uint256 indexed originTx);

    SpikeToken public immutable aToken;
    SpikeToken public immutable usdc;
    SpikeAgent[] public agents;

    constructor(IPayable callbackProxy_, address callbackSender_)
        payable
        AbstractCallback(callbackProxy_, callbackSender_)
    {
        aToken = new SpikeToken();
        usdc = new SpikeToken();
    }

    /// @notice Deploy k mock agents with funded owners (spike setup, anyone may call).
    function setupAgents(uint256 k) external {
        for (uint256 i; i < k; ++i) {
            address owner_ = address(uint160(uint256(keccak256(abi.encode(agents.length, i)))));
            SpikeAgent a = new SpikeAgent(aToken, usdc, owner_, address(this));
            aToken.mint(owner_, 1_000e6);
            usdc.mint(address(this), 1_000e6);
            agents.push(a);
        }
    }

    function agentCount() external view returns (uint256) {
        return agents.length;
    }

    function pong(address rvm, uint256 n, uint256 originBlock, uint256 originTx)
        external
        onlyServiceProvider
        onlyCallbackSender(rvm)
    {
        emit Pong(n, rvm, originBlock, originTx, block.timestamp);
    }

    function burn(address rvm, uint256 k, uint256 n, uint256, uint256 originTx)
        external
        onlyServiceProvider
        onlyCallbackSender(rvm)
    {
        uint256 g = gasleft();
        uint256 len = agents.length;
        if (k > len) k = len;
        for (uint256 i; i < k; ++i) {
            try agents[i].exit() { } catch { }
        }
        emit Burned(n, k, g - gasleft(), originTx);
    }

    function coverDebt() external {
        _coverDebt();
    }
}
