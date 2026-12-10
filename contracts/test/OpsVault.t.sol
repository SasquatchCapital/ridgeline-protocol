// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {Test} from "forge-std/Test.sol";
import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";
import {OpsVaultFactory} from "../src/OpsVaultFactory.sol";
import {OpsVault} from "../src/OpsVault.sol";
import {RidgelineProgressSeal} from "../src/RidgelineProgressSeal.sol";

contract TestUSDC is ERC20 {
    constructor() ERC20("USD Coin", "USDC") {}
    function decimals() public pure override returns (uint8) { return 6; }
    function mint(address to, uint256 amount) external { _mint(to, amount); }
}

contract TestProjectToken is ERC20 {
    constructor() ERC20("Timberline Project", "TPROJ") {}
    function mint(address to, uint256 amount) external { _mint(to, amount); }
}

contract DummySealReader {}

contract OpsVaultEndToEndTest is Test {
    TestUSDC usdc;
    TestProjectToken proj;
    DummySealReader sealReader;
    OpsVaultFactory factory;
    OpsVault vaultImpl;
    RidgelineProgressSeal progressSeal;

    address owner = address(0xA11CE);
    address treasury = address(0xFEE);
    address sponsor = address(0x5555);
    address c1 = address(0xC01);
    address c2 = address(0xC02);
    address c3 = address(0xC03);
    address devA = address(0xDE01);
    address devB = address(0xDE02);

    function setUp() public {
        usdc = new TestUSDC();
        proj = new TestProjectToken();
        sealReader = new DummySealReader();

        // Precompute factory address to break circular constructor dependency cleanly
        uint64 nonce = vm.getNonce(address(this));
        address predictedFactory = vm.computeCreateAddress(address(this), nonce + 2);

        progressSeal = new RidgelineProgressSeal(predictedFactory);
        vaultImpl = new OpsVault(address(usdc), address(progressSeal));
        factory = new OpsVaultFactory(
            address(usdc),
            address(vaultImpl),
            address(sealReader),
            treasury,
            owner
        );
        assertEq(address(factory), predictedFactory);

        usdc.mint(sponsor, 100_000e6);
        proj.mint(sponsor, 1_000_000e18);

        vm.startPrank(sponsor);
        usdc.approve(address(factory), type(uint256).max);
        vm.stopPrank();
    }

    function _deploy2of3Vault() internal returns (OpsVault vault) {
        address[] memory council = new address[](3);
        council[0] = c1;
        council[1] = c2;
        council[2] = c3;

        vm.prank(sponsor);
        (, address vaultAddr) = factory.deployVault(
            OpsVaultFactory.DeployParams({
                projectToken: address(proj),
                isStealth: false,
                repoHash: keccak256("sasquatch/ridgeline"),
                manifestHash: keccak256("manifest-v1"),
                threshold: 2,
                council: council,
                maxFeeUsdc: 50e6
            })
        );
        vault = OpsVault(vaultAddr);
    }

    function test_EndToEnd_PhaseIsolation_SplitPayout_AndSurplusReclaim() public {
        OpsVault vault = _deploy2of3Vault();
        assertEq(usdc.balanceOf(treasury), 50e6);

        // Sponsor creates Phase 1 ($5,000 USDC + 10,000 TPROJ) and Phase 2 ($4,000 USDC)
        vm.startPrank(sponsor);
        uint256 p1 = vault.createPhase(5_000e6, 10_000e18, keccak256("phase-1"));
        uint256 p2 = vault.createPhase(4_000e6, 0, keccak256("phase-2"));

        usdc.approve(address(vault), type(uint256).max);
        proj.approve(address(vault), type(uint256).max);

        // Fund ONLY Phase 1
        vault.fundPhase(p1, 5_000e6, 10_000e18);
        vm.stopPrank();

        // Phase 2 has 0 funds; proposing payout in Phase 2 must revert (strict phase isolation)
        address[] memory solo = new address[](1);
        solo[0] = devA;
        uint256[] memory uSolo = new uint256[](1);
        uSolo[0] = 1_000e6;
        uint256[] memory tSolo = new uint256[](1);
        tSolo[0] = 0;

        vm.prank(c1);
        vm.expectRevert(
            abi.encodeWithSelector(OpsVault.InsufficientPhaseFunds.selector, 0, 1_000e6)
        );
        vault.proposeSettlement(p2, 1, keccak256("pr-p2"), solo, uSolo, tSolo);

        // Propose a /ridgeline split payout in Phase 1 ($3,750 USDC + 6,000 TPROJ split 2500/1250)
        address[] memory splitDevs = new address[](2);
        splitDevs[0] = devA;
        splitDevs[1] = devB;
        uint256[] memory splitUsdc = new uint256[](2);
        splitUsdc[0] = 2_500e6;
        splitUsdc[1] = 1_250e6;
        uint256[] memory splitTok = new uint256[](2);
        splitTok[0] = 4_000e18;
        splitTok[1] = 2_000e18;

        // c1 proposes -> 1/2 approvals recorded, nothing paid yet
        vm.prank(c1);
        uint256 propId = vault.proposeSettlement(
            p1,
            101,
            keccak256("commit-split-101"),
            splitDevs,
            splitUsdc,
            splitTok
        );
        assertEq(usdc.balanceOf(devA), 0);
        assertEq(progressSeal.totalSealsMinted(), 0);

        // c2 co-signs -> 2/3 threshold reached -> atomic USDC + TPROJ payout + 2 Soulbound Seals
        vm.prank(c2);
        vault.approveSettlement(propId);

        assertEq(usdc.balanceOf(devA), 2_500e6);
        assertEq(usdc.balanceOf(devB), 1_250e6);
        assertEq(proj.balanceOf(devA), 4_000e18);
        assertEq(proj.balanceOf(devB), 2_000e18);
        assertEq(progressSeal.totalSealsMinted(), 2);
        assertEq(progressSeal.ownerOf(1), devA);
        assertEq(progressSeal.ownerOf(2), devB);
        assertTrue(progressSeal.locked(1));
        assertTrue(progressSeal.locked(2));

        // Complete Phase 1 under budget ($3,750 spent of $5,000) and reclaim $1,250 USDC + 4,000 TPROJ
        uint256 sponsorUsdcBefore = usdc.balanceOf(sponsor);
        uint256 sponsorProjBefore = proj.balanceOf(sponsor);

        vm.startPrank(sponsor);
        vault.completePhase(p1);
        vault.reclaimCompletedPhaseSurplus(p1);
        vm.stopPrank();

        assertEq(usdc.balanceOf(sponsor) - sponsorUsdcBefore, 1_250e6);
        assertEq(proj.balanceOf(sponsor) - sponsorProjBefore, 4_000e18);
    }

    function test_ShutdownGate_HaltsSettlementAndClawsBackRemainingFunds() public {
        OpsVault vault = _deploy2of3Vault();

        vm.startPrank(sponsor);
        uint256 p1 = vault.createPhase(3_000e6, 0, keccak256("phase-1"));
        usdc.approve(address(vault), type(uint256).max);
        vault.fundPhase(p1, 3_000e6, 0);
        vm.stopPrank();

        // Council initiates 2/3 shutdown
        vm.prank(c1);
        vault.triggerShutdown("Scope abandoned");
        assertFalse(vault.isShutdown());

        vm.prank(c3);
        vault.triggerShutdown("Scope abandoned");
        assertTrue(vault.isShutdown());

        // Any subsequent settlement proposal reverts immediately
        address[] memory devs = new address[](1);
        devs[0] = devA;
        uint256[] memory u = new uint256[](1);
        u[0] = 500e6;
        uint256[] memory t = new uint256[](1);
        t[0] = 0;

        vm.prank(c1);
        vm.expectRevert(OpsVault.VaultIsShutdown.selector);
        vault.proposeSettlement(p1, 1, keccak256("late-pr"), devs, u, t);

        // Sponsor claws back the full $3,000 USDC
        uint256 sponsorBefore = usdc.balanceOf(sponsor);
        vm.prank(sponsor);
        vault.clawbackShutdownFunds();
        assertEq(usdc.balanceOf(sponsor) - sponsorBefore, 3_000e6);
    }
}
