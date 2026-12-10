// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {Test} from "forge-std/Test.sol";
import {RidgelineProgressSeal} from "../src/RidgelineProgressSeal.sol";
import {IRidgelineProgressSeal} from "../src/interfaces/IRidgelineProgressSeal.sol";
import {IERC5192} from "../src/interfaces/IERC5192.sol";

contract MockFactoryRegistry {
    mapping(address => bool) public isRegisteredVault;

    function setVault(address vault, bool allowed) external {
        isRegisteredVault[vault] = allowed;
    }
}

contract RidgelineProgressSealTest is Test {
    MockFactoryRegistry registry;
    RidgelineProgressSeal seal;

    address registeredVault = address(0x9001);
    address rogueCaller = address(0xBAD);
    address contributor = address(0xDE01);
    address recipient = address(0xDE02);

    function setUp() public {
        registry = new MockFactoryRegistry();
        registry.setVault(registeredVault, true);
        seal = new RidgelineProgressSeal(address(registry));
    }

    function test_ERC5192InterfaceAndLockedStatus() public {
        assertTrue(seal.supportsInterface(type(IERC5192).interfaceId));

        vm.prank(registeredVault);
        uint256 id = seal.mintSeal(
            IRidgelineProgressSeal.MintParams({
                vaultId: 1,
                contributor: contributor,
                phaseId: 1,
                milestoneId: 2,
                usdcPaid: 1_500e6,
                tokenPaid: 0,
                prCommitHash: keccak256("commit-abc123")
            })
        );

        assertEq(id, 1);
        assertEq(seal.ownerOf(1), contributor);
        assertTrue(seal.locked(1));
        assertEq(seal.contributorSealCount(contributor), 1);
        assertEq(seal.contributorTotalUsdcEarned(contributor), 1_500e6);

        RidgelineProgressSeal.SealRecord memory rec = seal.getSeal(1);
        assertEq(rec.vaultId, 1);
        assertEq(rec.milestoneId, 2);
        assertEq(rec.usdcPaid, 1_500e6);
    }

    function test_RevertOnUnauthorizedMint() public {
        vm.prank(rogueCaller);
        vm.expectRevert(
            abi.encodeWithSelector(RidgelineProgressSeal.UnauthorizedVault.selector, rogueCaller)
        );
        seal.mintSeal(
            IRidgelineProgressSeal.MintParams({
                vaultId: 1,
                contributor: contributor,
                phaseId: 1,
                milestoneId: 1,
                usdcPaid: 500e6,
                tokenPaid: 0,
                prCommitHash: keccak256("fake")
            })
        );
    }

    function test_StrictlySoulbound_BlocksTransferAndApprovals() public {
        vm.prank(registeredVault);
        seal.mintSeal(
            IRidgelineProgressSeal.MintParams({
                vaultId: 1,
                contributor: contributor,
                phaseId: 1,
                milestoneId: 1,
                usdcPaid: 750e6,
                tokenPaid: 0,
                prCommitHash: keccak256("commit-1")
            })
        );

        vm.startPrank(contributor);
        vm.expectRevert(RidgelineProgressSeal.SoulboundNonTransferable.selector);
        seal.transferFrom(contributor, recipient, 1);

        vm.expectRevert(RidgelineProgressSeal.SoulboundNonTransferable.selector);
        seal.approve(recipient, 1);

        vm.expectRevert(RidgelineProgressSeal.SoulboundNonTransferable.selector);
        seal.setApprovalForAll(recipient, true);
        vm.stopPrank();
    }

    function test_OnChainTokenURI_ReturnsBase64Json() public {
        vm.prank(registeredVault);
        seal.mintSeal(
            IRidgelineProgressSeal.MintParams({
                vaultId: 3,
                contributor: contributor,
                phaseId: 2,
                milestoneId: 4,
                usdcPaid: 2_250e6,
                tokenPaid: 10_000e18,
                prCommitHash: keccak256("commit-xyz")
            })
        );

        string memory uri = seal.tokenURI(1);
        assertTrue(bytes(uri).length > 80);
    }
}
