// SPDX-License-Identifier: MIT
pragma solidity 0.8.29;

import {Script, console2} from "forge-std/Script.sol";
import {IPayable} from "@reactive/src/interfaces/IPayable.sol";
import {CometExitAgent} from "../contracts/base/CometExitAgent.sol";
import {MorphoBlueExitAgent} from "../contracts/base/MorphoBlueExitAgent.sol";
import {ExitAgentFactory} from "../contracts/base/ExitAgentFactory.sol";
import {FirstOutRouter} from "../contracts/base/FirstOutRouter.sol";
import {IExitAgentFactory} from "../contracts/base/interfaces/IFirstOut.sol";
import {FirstOutReactive} from "../contracts/reactive/FirstOutReactive.sol";

/// @notice MAINNET deployment of one more lending protocol (PROTOCOL=compound | morpho), same 4 steps as
///         DeployMainnet.s.sol: ProtoBase (Base) → ProtoReactive (Reactive) → ProtoRouter (Base) → ProtoWire (Reactive).
///         Writes deployments/<protocol>-base-mainnet.json and deployments/<protocol>-reactive-mainnet.json.
///         Uses MAINNET_DEPLOYER_PRIVATE_KEY. UNAUDITED: arm only small positions.
abstract contract ProtoScript is Script {
    address internal constant USDC = 0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913;
    address internal constant CALLBACK_PROXY = 0xCc780DdE33f56f55dE778D42c930959374a4a068;
    address internal constant SYSTEM = 0x8888888888888888888888888888888888888888;
    // Verified on-chain 2026-12-04.
    address internal constant COMET_USDC = 0xb125E6687d4313864e53df431d5425969c15Eb2F; // Compound V3 cUSDCv3, Base
    address internal constant MORPHO = 0xBBBBBbbBBb9cC5e90e3b3Af64bdAF62C37EEFFCb; // Morpho Blue, Base
    bytes32 internal constant MORPHO_WETH_USDC = 0x8793cf302b8ffd655ab97bd1c695dbd967807e8367a65cb2f4edaf1380ba1bda;

    struct P {
        string name;
        uint8 id;
        address pool;
        bytes32 market;
    }

    function _p() internal view returns (P memory) {
        string memory n = vm.envString("PROTOCOL");
        if (keccak256(bytes(n)) == keccak256("compound")) return P("compound", 1, COMET_USDC, bytes32(0));
        if (keccak256(bytes(n)) == keccak256("morpho")) return P("morpho", 2, MORPHO, MORPHO_WETH_USDC);
        revert("PROTOCOL must be compound or morpho");
    }

    function _baseJson(P memory p) internal pure returns (string memory) {
        return string.concat("deployments/", p.name, "-base-mainnet.json");
    }

    function _rcJson(P memory p) internal pure returns (string memory) {
        return string.concat("deployments/", p.name, "-reactive-mainnet.json");
    }

    function _pk() internal view returns (uint256) {
        return vm.envUint("MAINNET_DEPLOYER_PRIVATE_KEY");
    }
}

contract ProtoBase is ProtoScript {
    function run() external {
        require(block.chainid == 8453, "Base mainnet only");
        P memory p = _p();
        uint256 pk = _pk();
        vm.startBroadcast(pk);
        address impl = p.id == 1 ? address(new CometExitAgent()) : address(new MorphoBlueExitAgent());
        ExitAgentFactory factory = new ExitAgentFactory(impl, p.market);
        vm.stopBroadcast();

        string memory o = p.name;
        vm.serializeString(o, "protocol", p.name);
        vm.serializeUint(o, "chainId", block.chainid);
        vm.serializeUint(o, "deployBlock", block.number);
        vm.serializeAddress(o, "deployer", vm.addr(pk));
        vm.serializeAddress(o, "callbackProxy", CALLBACK_PROXY);
        vm.serializeAddress(o, "usdc", USDC);
        vm.serializeAddress(o, "pool", p.pool);
        vm.serializeBytes32(o, "market", p.market);
        vm.serializeAddress(o, "factory", address(factory));
        vm.serializeAddress(o, "exitAgentImplementation", impl);
        string memory json = vm.serializeAddress(o, "router", address(0));
        vm.writeJson(json, _baseJson(p));
        console2.log("factory", address(factory));
    }
}

contract ProtoReactive is ProtoScript {
    function run() external {
        require(block.chainid == 1597, "Reactive mainnet only");
        P memory p = _p();
        uint256 pk = _pk();
        address factory = vm.parseJsonAddress(vm.readFile(_baseJson(p)), ".factory");
        uint256 funding = vm.envUint("REACTIVE_FUNDING_WEI");

        vm.startBroadcast(pk);
        FirstOutReactive rc = new FirstOutReactive{value: funding}(8453, p.id, p.pool, USDC, p.market, factory);
        vm.stopBroadcast();

        string memory o = string.concat(p.name, "-rc");
        vm.serializeString(o, "protocol", p.name);
        vm.serializeUint(o, "chainId", block.chainid);
        vm.serializeUint(o, "deployBlock", block.number);
        vm.serializeAddress(o, "deployer", vm.addr(pk));
        vm.serializeString(o, "initialFunding", vm.toString(funding));
        string memory json = vm.serializeAddress(o, "firstOutReactive", address(rc));
        vm.writeJson(json, _rcJson(p));
        console2.log("firstOutReactive", address(rc));
    }
}

contract ProtoRouter is ProtoScript {
    function run() external {
        require(block.chainid == 8453, "Base mainnet only");
        P memory p = _p();
        address factory = vm.parseJsonAddress(vm.readFile(_baseJson(p)), ".factory");
        address rc = vm.parseJsonAddress(vm.readFile(_rcJson(p)), ".firstOutReactive");
        uint256 deposit = vm.envUint("ROUTER_DEPOSIT_WEI");

        vm.startBroadcast(_pk());
        FirstOutRouter router = new FirstOutRouter(IPayable(payable(CALLBACK_PROXY)), rc, IExitAgentFactory(factory));
        ExitAgentFactory(factory).setRouter(address(router));
        (bool ok,) = CALLBACK_PROXY.call{value: deposit}(abi.encodeWithSignature("depositTo(address)", address(router)));
        require(ok, "depositTo failed");
        vm.stopBroadcast();

        vm.writeJson(vm.toString(address(router)), _baseJson(p), ".router");
        console2.log("router", address(router));
    }
}

contract ProtoWire is ProtoScript {
    function run() external {
        require(block.chainid == 1597, "Reactive mainnet only");
        P memory p = _p();
        address router = vm.parseJsonAddress(vm.readFile(_baseJson(p)), ".router");
        FirstOutReactive rc =
            FirstOutReactive(payable(vm.parseJsonAddress(vm.readFile(_rcJson(p)), ".firstOutReactive")));
        vm.startBroadcast(_pk());
        rc.setRouter(router);
        vm.stopBroadcast();
        console2.log("router set on reactive", router);
    }
}
