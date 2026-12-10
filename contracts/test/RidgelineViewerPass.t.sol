// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {Test} from "forge-std/Test.sol";
import {RidgelineViewerPass} from "../src/RidgelineViewerPass.sol";
import {IERC5192} from "../src/interfaces/IERC5192.sol";

contract MockVaultForIVP {
    address public sponsor;
    bool public isStealth;

    constructor(address _sponsor, bool _isStealth) {
        sponsor = _sponsor;
        isStealth = _isStealth;
    }
}

contract MockFactoryForIVP {
    mapping(uint256 => address) public vaultById;
    mapping(address => bool) public isRegisteredVault;

    function register(uint256 id, address vault) external {
        vaultById[id] = vault;
        isRegisteredVault[vault] = true;
    }
}

contract RidgelineViewerPassTest is Test {
    MockFactoryForIVP factory;
    MockVaultForIVP stealthVault;
    MockVaultForIVP publicVault;
    RidgelineViewerPass ivp;

    address sponsor = address(0x5555);
    address stranger = address(0x9999);
    address investor = address(0x1111);
    address otherWallet = address(0x2222);

    function setUp() public {
        factory = new MockFactoryForIVP();
        stealthVault = new MockVaultForIVP(sponsor, true);
        publicVault = new MockVaultForIVP(sponsor, false);

        factory.register(1, address(stealthVault));
        factory.register(2, address(publicVault));

        ivp = new RidgelineViewerPass(address(factory));
    }

    function test_MintSoulboundPass_AndSponsorRevoke() public {
        assertTrue(ivp.supportsInterface(type(IERC5192).interfaceId));

        vm.prank(sponsor);
        uint256 passId = ivp.mintPass(1, investor);

        assertEq(passId, 1);
        assertEq(ivp.ownerOf(1), investor);
        assertTrue(ivp.locked(1));
        assertTrue(ivp.hasActivePass(1, investor));

        // Investor cannot transfer or approve the pass
        vm.startPrank(investor);
        vm.expectRevert(RidgelineViewerPass.SoulboundNonTransferable.selector);
        ivp.transferFrom(investor, otherWallet, 1);

        vm.expectRevert(RidgelineViewerPass.SoulboundNonTransferable.selector);
        ivp.approve(otherWallet, 1);
        vm.stopPrank();

        // Stranger cannot revoke
        vm.prank(stranger);
        vm.expectRevert(RidgelineViewerPass.NotVaultSponsor.selector);
        ivp.revokePass(1);

        // Sponsor revokes -> pass burned & access immediately false
        vm.prank(sponsor);
        ivp.revokePass(1);
        assertFalse(ivp.hasActivePass(1, investor));
    }

    function test_RejectsNonSponsorAndPublicVault() public {
        vm.prank(stranger);
        vm.expectRevert(RidgelineViewerPass.NotVaultSponsor.selector);
        ivp.mintPass(1, investor);

        vm.prank(sponsor);
        vm.expectRevert(abi.encodeWithSelector(RidgelineViewerPass.NotStealthVault.selector, 2));
        ivp.mintPass(2, investor);
    }
}
