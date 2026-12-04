// SPDX-License-Identifier: MIT
pragma solidity 0.8.29;

import {Script, console2} from "forge-std/Script.sol";
import {IPayable} from "@reactive/src/interfaces/IPayable.sol";
import {ExitAgentFactory} from "../contracts/base/ExitAgentFactory.sol";
import {FirstOutRouter} from "../contracts/base/FirstOutRouter.sol";
import {IExitAgentFactory} from "../contracts/base/interfaces/IFirstOut.sol";
import {FirstOutReactive} from "../contracts/reactive/FirstOutReactive.sol";

/// @notice MAINNET deployment against the real Aave V3 USDC market on Base, watched from Reactive mainnet.
///         No demo contracts. Same FirstOut code as Lasna (fork-tested in test/fork/AaveBaseFork.t.sol).
///   1. MainnetBase      (Base 8453):  ExitAgentFactory (+ExitAgent impl)
///   2. MainnetReactive  (Reactive 1597): FirstOutReactive(8453, Aave pool, USDC, factory), funded
///   3. MainnetRouter    (Base 8453):  FirstOutRouter(proxy, reactive, factory); factory.setRouter; router reserves
///   4. MainnetWire      (Reactive 1597): reactive.setRouter(router); reserves via SYSTEM.depositTo
/// Uses MAINNET_DEPLOYER_PRIVATE_KEY only, never the testnet key. Writes deployments/*-mainnet.json.
/// UNAUDITED: arm only small positions.
abstract contract MainnetScript is Script {
    string internal constant BASE_JSON = "deployments/base-mainnet.json";
    string internal constant REACTIVE_JSON = "deployments/reactive-mainnet.json";

    // Verified on-chain 2026-12-04.
    address internal constant AAVE_POOL = 0xA238Dd80C259a72e81d7e4664a9801593F98d1c5; // Aave V3 Pool, Base
    address internal constant USDC = 0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913; // native USDC, Base
    address internal constant AUSDC = 0x4e65fE4DbA92790696d040ac24Aa414708F5c0AB; // aBasUSDC (getReserveData)
    address internal constant CALLBACK_PROXY = 0xCc780DdE33f56f55dE778D42c930959374a4a068; // Reactive, Base
    address internal constant SYSTEM = 0x8888888888888888888888888888888888888888;
    uint256 internal constant BASE_CHAIN = 8453;
    uint256 internal constant REACTIVE_CHAIN = 1597;

    function _pk() internal view returns (uint256) {
        return vm.envUint("MAINNET_DEPLOYER_PRIVATE_KEY");
    }
}

contract MainnetBase is MainnetScript {
    function run() external {
        require(block.chainid == BASE_CHAIN, "Base mainnet only");
        uint256 pk = _pk();
        vm.startBroadcast(pk);
        ExitAgentFactory factory = new ExitAgentFactory(address(0), bytes32(0));
        vm.stopBroadcast();

        string memory o = "base";
        vm.serializeUint(o, "chainId", block.chainid);
        vm.serializeUint(o, "deployBlock", block.number);
        vm.serializeAddress(o, "deployer", vm.addr(pk));
        vm.serializeAddress(o, "callbackProxy", CALLBACK_PROXY);
        vm.serializeAddress(o, "usdc", USDC);
        vm.serializeAddress(o, "pool", AAVE_POOL);
        vm.serializeAddress(o, "aToken", AUSDC);
        vm.serializeAddress(o, "factory", address(factory));
        vm.serializeAddress(o, "exitAgentImplementation", factory.implementation());
        string memory json = vm.serializeAddress(o, "router", address(0));
        vm.writeJson(json, BASE_JSON);
        console2.log("factory", address(factory));
    }
}

contract MainnetReactive is MainnetScript {
    function run() external {
        require(block.chainid == REACTIVE_CHAIN, "Reactive mainnet only");
        uint256 pk = _pk();
        address factory = vm.parseJsonAddress(vm.readFile(BASE_JSON), ".factory");
        uint256 funding = vm.envOr("REACTIVE_FUNDING_WEI", uint256(2 ether));

        vm.startBroadcast(pk);
        FirstOutReactive rc = new FirstOutReactive{value: funding}(BASE_CHAIN, 0, AAVE_POOL, USDC, bytes32(0), factory);
        vm.stopBroadcast();

        string memory o = "reactive";
        vm.serializeUint(o, "chainId", block.chainid);
        vm.serializeUint(o, "deployBlock", block.number);
        vm.serializeAddress(o, "deployer", vm.addr(pk));
        vm.serializeAddress(o, "systemContract", SYSTEM);
        string memory json = vm.serializeAddress(o, "firstOutReactive", address(rc));
        vm.writeJson(json, REACTIVE_JSON);
        console2.log("firstOutReactive", address(rc));
    }
}

contract MainnetRouter is MainnetScript {
    function run() external {
        require(block.chainid == BASE_CHAIN, "Base mainnet only");
        uint256 pk = _pk();
        address factory = vm.parseJsonAddress(vm.readFile(BASE_JSON), ".factory");
        address rc = vm.parseJsonAddress(vm.readFile(REACTIVE_JSON), ".firstOutReactive");
        uint256 deposit = vm.envOr("ROUTER_DEPOSIT_WEI", uint256(0.0005 ether));

        vm.startBroadcast(pk);
        FirstOutRouter router = new FirstOutRouter(IPayable(payable(CALLBACK_PROXY)), rc, IExitAgentFactory(factory));
        ExitAgentFactory(factory).setRouter(address(router));
        (bool ok,) = CALLBACK_PROXY.call{value: deposit}(abi.encodeWithSignature("depositTo(address)", address(router)));
        require(ok, "depositTo failed");
        vm.stopBroadcast();

        vm.writeJson(vm.toString(address(router)), BASE_JSON, ".router");
        console2.log("router", address(router));
    }
}

contract MainnetWire is MainnetScript {
    function run() external {
        require(block.chainid == REACTIVE_CHAIN, "Reactive mainnet only");
        uint256 pk = _pk();
        address router = vm.parseJsonAddress(vm.readFile(BASE_JSON), ".router");
        FirstOutReactive rc =
            FirstOutReactive(payable(vm.parseJsonAddress(vm.readFile(REACTIVE_JSON), ".firstOutReactive")));
        uint256 reserves = vm.envOr("REACTIVE_RESERVES_WEI", uint256(0));

        vm.startBroadcast(pk);
        rc.setRouter(router);
        if (reserves > 0) {
            (bool ok,) = SYSTEM.call{value: reserves}(abi.encodeWithSignature("depositTo(address)", address(rc)));
            require(ok, "depositTo failed");
        }
        vm.stopBroadcast();
        console2.log("router set on reactive", router);
    }
}
