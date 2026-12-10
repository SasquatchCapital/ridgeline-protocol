// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {Script, console2} from "forge-std/Script.sol";
import {OpsVaultFactory} from "../src/OpsVaultFactory.sol";
import {OpsVault} from "../src/OpsVault.sol";
import {RidgelineProgressSeal} from "../src/RidgelineProgressSeal.sol";
import {RidgelineViewerPass} from "../src/RidgelineViewerPass.sol";

contract DeployRidgeline is Script {
    address constant BASE_USDC = 0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913;
    address constant TIMBERLINE_PROVENANCE = 0x63b7Cf817aeC8100A2E2F07bC7910e07e8ED8956;

    function run() external {
        uint256 deployerKey = vm.envUint("DEPLOYER_PRIVATE_KEY");
        address deployer = vm.addr(deployerKey);
        address treasury = vm.envAddress("TREASURY_ADDRESS");

        console2.log("=== Ridgeline Protocol Base Mainnet (8453) Deployment ===");
        console2.log("Deployer:              ", deployer);
        console2.log("Deployer ETH (wei):    ", deployer.balance);
        console2.log("Treasury:              ", treasury);

        uint64 nonce = vm.getNonce(deployer);
        address predictedFactory = vm.computeCreateAddress(deployer, nonce + 2);

        vm.startBroadcast(deployerKey);

        RidgelineProgressSeal progressSeal = new RidgelineProgressSeal(predictedFactory);
        OpsVault vaultImpl = new OpsVault(BASE_USDC, address(progressSeal));
        OpsVaultFactory factory = new OpsVaultFactory(
            BASE_USDC,
            address(vaultImpl),
            TIMBERLINE_PROVENANCE,
            treasury,
            deployer
        );
        RidgelineViewerPass viewerPass = new RidgelineViewerPass(address(factory));

        vm.stopBroadcast();

        require(address(factory) == predictedFactory, "FACTORY_ADDR_MISMATCH");

        console2.log("RidgelineProgressSeal: ", address(progressSeal));
        console2.log("OpsVault (Impl):       ", address(vaultImpl));
        console2.log("OpsVaultFactory:       ", address(factory));
        console2.log("RidgelineViewerPass:   ", address(viewerPass));
    }
}
