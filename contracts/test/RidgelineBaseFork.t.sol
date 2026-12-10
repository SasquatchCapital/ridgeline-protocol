// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {Test, console2} from "forge-std/Test.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {OpsVaultFactory} from "../src/OpsVaultFactory.sol";
import {OpsVault} from "../src/OpsVault.sol";
import {RidgelineProgressSeal} from "../src/RidgelineProgressSeal.sol";
import {RidgelineViewerPass} from "../src/RidgelineViewerPass.sol";

contract RidgelineBaseForkTest is Test {
    address constant BASE_USDC = 0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913;
    address constant BASE_WETH = 0x4200000000000000000000000000000000000006;
    address constant TIMBERLINE_PROVENANCE = 0x63b7Cf817aeC8100A2E2F07bC7910e07e8ED8956;

    OpsVaultFactory factory;
    OpsVault vaultImpl;
    RidgelineProgressSeal progressSeal;
    RidgelineViewerPass viewerPass;

    address owner = address(0xA11CE);
    address treasury = address(0xFEE);
    address sponsor = address(0x5555);
    address investor = address(0x7777);
    address c1 = address(0xC01);
    address c2 = address(0xC02);
    address c3 = address(0xC03);
    address dev1 = address(0xDE01);

    function setUp() public {
        uint64 nonce = vm.getNonce(address(this));
        address predictedFactory = vm.computeCreateAddress(address(this), nonce + 2);

        progressSeal = new RidgelineProgressSeal(predictedFactory);
        vaultImpl = new OpsVault(BASE_USDC, address(progressSeal));
        factory = new OpsVaultFactory(
            BASE_USDC,
            address(vaultImpl),
            TIMBERLINE_PROVENANCE,
            treasury,
            owner
        );
        viewerPass = new RidgelineViewerPass(address(factory));

        assertEq(address(factory), predictedFactory);
        deal(BASE_USDC, sponsor, 25_000e6);
    }

    function testFork_LiveTimberlineProvenanceCheck() public view {
        assertFalse(factory.isTimberlineToken(BASE_USDC));
        assertFalse(factory.isTimberlineToken(BASE_WETH));
        assertFalse(factory.isTimberlineToken(address(0)));

        // Read Launch #1 directly from live TimberlineProvenance on Base Mainnet
        (bool ok, bytes memory data) = TIMBERLINE_PROVENANCE.staticcall(
            abi.encodeWithSignature("getLaunchCertificate(uint256)", 1)
        );
        assertTrue(ok && data.length >= 96, "Provenance Launch #1 read failed");

        uint256 launchId;
        address launchToken;
        assembly {
            launchId := mload(add(data, 64))
            launchToken := mload(add(data, 96))
        }

        console2.log("Verified live Timberline Launch ID:", launchId);
        console2.log("Verified live Timberline Launch #1 token:", launchToken);
        assertEq(launchId, 1);
        assertTrue(launchToken != address(0));
        assertTrue(factory.isTimberlineToken(launchToken));

        (,,, bool hasLoyaltyRebate) = factory.quoteFee(sponsor, launchToken, true);
        assertTrue(hasLoyaltyRebate);
    }

    function testFork_FullBaseMainnetLifecycleWithRealUSDC() public {
        address[] memory council = new address[](3);
        council[0] = c1;
        council[1] = c2;
        council[2] = c3;

        vm.startPrank(sponsor);
        IERC20(BASE_USDC).approve(address(factory), type(uint256).max);

        (uint256 vaultId, address vaultAddr) = factory.deployVault(
            OpsVaultFactory.DeployParams({
                projectToken: address(0),
                isStealth: true,
                repoHash: keccak256("sasquatch/ridgeline-core"),
                manifestHash: keccak256("manifest-v3"),
                threshold: 2,
                council: council,
                maxFeeUsdc: 150e6
            })
        );
        assertEq(vaultId, 1);
        assertEq(IERC20(BASE_USDC).balanceOf(treasury), 150e6);

        // Mint Soulbound Investor Viewer Pass (IVP) for Stealth Vault #1
        uint256 passId = viewerPass.mintPass(vaultId, investor);
        assertEq(passId, 1);
        assertTrue(viewerPass.hasActivePass(vaultId, investor));
        assertTrue(viewerPass.locked(passId));

        // Create & fund Phase 1 with real Base USDC
        OpsVault vault = OpsVault(vaultAddr);
        uint256 p1 = vault.createPhase(2_000e6, 0, keccak256("phase-1-core"));
        IERC20(BASE_USDC).approve(vaultAddr, type(uint256).max);
        vault.fundPhase(p1, 2_000e6, 0);
        vm.stopPrank();

        // 2/3 Council settlement -> real Base USDC payout + ERC-5192 Progress Seal
        address[] memory devs = new address[](1);
        devs[0] = dev1;
        uint256[] memory amounts = new uint256[](1);
        amounts[0] = 2_000e6;
        uint256[] memory tokAmounts = new uint256[](1);
        tokAmounts[0] = 0;

        vm.prank(c1);
        uint256 propId = vault.proposeSettlement(
            p1,
            1,
            keccak256("pr-1-merged"),
            devs,
            amounts,
            tokAmounts
        );

        vm.prank(c2);
        vault.approveSettlement(propId);

        assertEq(IERC20(BASE_USDC).balanceOf(dev1), 2_000e6);
        assertEq(progressSeal.ownerOf(1), dev1);
        assertTrue(progressSeal.locked(1));
    }
}
