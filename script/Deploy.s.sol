// SPDX-License-Identifier: MIT
pragma solidity 0.8.29;

import {Script, console2} from "forge-std/Script.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {IPayable} from "@reactive/src/interfaces/IPayable.sol";
import {DemoUSDC} from "../contracts/base/demo/DemoUSDC.sol";
import {DemoPool} from "../contracts/base/demo/DemoPool.sol";
import {ExitAgentFactory} from "../contracts/base/ExitAgentFactory.sol";
import {FirstOutRouter} from "../contracts/base/FirstOutRouter.sol";
import {IExitAgentFactory} from "../contracts/base/interfaces/IFirstOut.sol";
import {FirstOutReactive} from "../contracts/reactive/FirstOutReactive.sol";

/// @notice Deployment in four steps (the Router needs the Reactive address, which needs the Base addresses):
///   1. DeployBase      (Base Sepolia): DemoUSDC, DemoPool (+DemoAToken), ExitAgentFactory (+ExitAgent impl)
///   2. DeployReactive  (Lasna):        FirstOutReactive(84532, pool, usdc, factory), funded
///   3. DeployRouter    (Base Sepolia): FirstOutRouter(proxy, reactive, factory); factory.setRouter;
///                                      grant DEMO_BORROWER; fund the router's callback reserves at the proxy
///   4. WireReactive    (Lasna):        reactive.setRouter(router); top up reserves via SYSTEM.depositTo
/// Addresses are written to deployments/base-sepolia.json and deployments/lasna.json.
abstract contract DeployBaseScript is Script {
    string internal constant BASE_JSON = "deployments/base-sepolia.json";
    string internal constant LASNA_JSON = "deployments/lasna.json";

    function _deployer() internal view returns (uint256 pk, address addr) {
        pk = vm.envUint("DEPLOYER_PRIVATE_KEY");
        addr = vm.addr(pk);
    }
}

contract DeployBase is DeployBaseScript {
    function run() external {
        require(block.chainid == 84532, "Base Sepolia only");
        (uint256 pk, address me) = _deployer();
        vm.startBroadcast(pk);
        DemoUSDC usdc = new DemoUSDC();
        DemoPool pool = new DemoPool(IERC20(address(usdc)), me);
        ExitAgentFactory factory = new ExitAgentFactory(address(0), bytes32(0));
        vm.stopBroadcast();

        string memory o = "base";
        vm.serializeUint(o, "chainId", block.chainid);
        vm.serializeUint(o, "deployBlock", block.number);
        vm.serializeAddress(o, "deployer", me);
        vm.serializeAddress(o, "callbackProxy", vm.envAddress("BASE_SEPOLIA_CALLBACK_PROXY"));
        vm.serializeAddress(o, "usdc", address(usdc));
        vm.serializeAddress(o, "pool", address(pool));
        vm.serializeAddress(o, "aToken", address(pool.ATOKEN()));
        vm.serializeAddress(o, "factory", address(factory));
        vm.serializeAddress(o, "exitAgentImplementation", factory.implementation());
        vm.serializeAddress(o, "demoBorrower", address(0));
        string memory json = vm.serializeAddress(o, "router", address(0));
        vm.writeJson(json, BASE_JSON);
        console2.log("pool", address(pool));
        console2.log("factory", address(factory));
    }
}

contract DeployReactive is DeployBaseScript {
    function run() external {
        require(block.chainid == 5318007, "Lasna only");
        (uint256 pk, address me) = _deployer();
        string memory base = vm.readFile(BASE_JSON);
        address pool = vm.parseJsonAddress(base, ".pool");
        address usdc = vm.parseJsonAddress(base, ".usdc");
        address factory = vm.parseJsonAddress(base, ".factory");
        uint256 funding = vm.envOr("REACTIVE_FUNDING_WEI", uint256(1 ether));

        vm.startBroadcast(pk);
        FirstOutReactive rc = new FirstOutReactive{value: funding}(84532, 0, pool, usdc, bytes32(0), factory);
        vm.stopBroadcast();

        string memory o = "lasna";
        vm.serializeUint(o, "chainId", block.chainid);
        vm.serializeUint(o, "deployBlock", block.number);
        vm.serializeAddress(o, "deployer", me);
        vm.serializeAddress(o, "systemContract", 0x8888888888888888888888888888888888888888);
        string memory json = vm.serializeAddress(o, "firstOutReactive", address(rc));
        vm.writeJson(json, LASNA_JSON);
        console2.log("FirstOutReactive", address(rc));
    }
}

contract DeployRouter is DeployBaseScript {
    function run() external {
        require(block.chainid == 84532, "Base Sepolia only");
        (uint256 pk,) = _deployer();
        string memory base = vm.readFile(BASE_JSON);
        address proxy = vm.parseJsonAddress(base, ".callbackProxy");
        address factory = vm.parseJsonAddress(base, ".factory");
        DemoPool pool = DemoPool(vm.parseJsonAddress(base, ".pool"));
        address rc = vm.parseJsonAddress(vm.readFile(LASNA_JSON), ".firstOutReactive");
        address demoBorrower = vm.addr(vm.envUint("DEMO_BORROWER_PRIVATE_KEY"));
        uint256 deposit = vm.envOr("ROUTER_DEPOSIT_WEI", uint256(0.0005 ether));

        vm.startBroadcast(pk);
        FirstOutRouter router = new FirstOutRouter(IPayable(payable(proxy)), rc, IExitAgentFactory(factory));
        ExitAgentFactory(factory).setRouter(address(router));
        pool.grantRole(pool.DEMO_BORROWER(), demoBorrower);
        (bool ok,) = proxy.call{value: deposit}(abi.encodeWithSignature("depositTo(address)", address(router)));
        require(ok, "depositTo failed");
        vm.stopBroadcast();

        vm.writeJson(vm.toString(address(router)), BASE_JSON, ".router");
        vm.writeJson(vm.toString(demoBorrower), BASE_JSON, ".demoBorrower");
        console2.log("router", address(router));
    }
}

contract WireReactive is DeployBaseScript {
    function run() external {
        require(block.chainid == 5318007, "Lasna only");
        (uint256 pk,) = _deployer();
        address router = vm.parseJsonAddress(vm.readFile(BASE_JSON), ".router");
        FirstOutReactive rc =
            FirstOutReactive(payable(vm.parseJsonAddress(vm.readFile(LASNA_JSON), ".firstOutReactive")));
        uint256 reserves = vm.envOr("REACTIVE_RESERVES_WEI", uint256(0.3 ether));

        vm.startBroadcast(pk);
        rc.setRouter(router);
        (bool ok,) = address(0x8888888888888888888888888888888888888888).call{value: reserves}(
            abi.encodeWithSignature("depositTo(address)", address(rc))
        );
        require(ok, "depositTo failed");
        vm.stopBroadcast();
        console2.log("router set on reactive", router);
    }
}

/// @notice Redeploy only the FirstOut core (factory) against the existing DemoUSDC/DemoPool, then run
///         DeployReactive → DeployRouter → WireReactive as usual. Used for v2 after the fairness fix.
contract DeployFactoryOnly is DeployBaseScript {
    function run() external {
        require(block.chainid == 84532, "Base Sepolia only");
        (uint256 pk,) = _deployer();
        vm.startBroadcast(pk);
        ExitAgentFactory factory = new ExitAgentFactory(address(0), bytes32(0));
        vm.stopBroadcast();
        vm.writeJson(vm.toString(address(factory)), BASE_JSON, ".factory");
        vm.writeJson(vm.toString(factory.implementation()), BASE_JSON, ".exitAgentImplementation");
        vm.writeJson(vm.toString(address(0)), BASE_JSON, ".router");
        vm.writeJson(vm.toString(block.number), BASE_JSON, ".deployBlock");
        console2.log("factory", address(factory));
    }
}
