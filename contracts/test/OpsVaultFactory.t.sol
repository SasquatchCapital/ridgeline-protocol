// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {Test} from "forge-std/Test.sol";
import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";
import {OpsVaultFactory} from "../src/OpsVaultFactory.sol";
import {IOpsVault} from "../src/interfaces/IOpsVault.sol";

contract MockUSDC is ERC20 {
    constructor() ERC20("USD Coin", "USDC") {}
    function decimals() public pure override returns (uint8) { return 6; }
    function mint(address to, uint256 amount) external { _mint(to, amount); }
}

contract MockDummyToken is ERC20 {
    constructor() ERC20("Project Token", "PROJ") {}
}

contract MockProvenanceSeal {
    mapping(address => uint256) public launchIds;

    struct CertHead {
        uint256 launchId;
        address launchToken;
        string note;
    }

    function setLaunchId(address token, uint256 id) external {
        launchIds[token] = id;
    }

    function getLaunchCertificateByToken(address token) external view returns (CertHead memory) {
        uint256 id = launchIds[token];
        require(id != 0, "InvalidLaunchId");
        return CertHead({launchId: id, launchToken: token, note: "verified"});
    }
}

contract MockOpsVaultImpl is IOpsVault {
    uint256 public vaultId;
    address public sponsor;
    bool public initialized;

    function initialize(InitParams calldata params) external override {
        require(!initialized, "ALREADY_INIT");
        initialized = true;
        vaultId = params.vaultId;
        sponsor = params.sponsor;
    }
}

contract OpsVaultFactoryTest is Test {
    MockUSDC usdc;
    MockProvenanceSeal seal;
    MockOpsVaultImpl impl;
    OpsVaultFactory factory;

    address owner = address(0xA11CE);
    address treasury = address(0xFEE);
    address sponsor1 = address(0x1111);
    address sponsor2 = address(0x2222);

    function setUp() public {
        usdc = new MockUSDC();
        seal = new MockProvenanceSeal();
        impl = new MockOpsVaultImpl();
        factory = new OpsVaultFactory(
            address(usdc),
            address(impl),
            address(seal),
            treasury,
            owner
        );

        usdc.mint(sponsor1, 50_000e6);
        usdc.mint(sponsor2, 50_000e6);

        vm.prank(sponsor1);
        usdc.approve(address(factory), type(uint256).max);

        vm.prank(sponsor2);
        usdc.approve(address(factory), type(uint256).max);
    }

    function _council1() internal pure returns (address[] memory c) {
        c = new address[](1);
        c[0] = address(0xC01);
    }

    function _council3() internal pure returns (address[] memory c) {
        c = new address[](3);
        c[0] = address(0xC01);
        c[1] = address(0xC02);
        c[2] = address(0xC03);
    }

    function test_GenesisCohortPricing_PublicAndStealth() public {
        vm.startPrank(sponsor1);
        (uint256 id1, address v1) = factory.deployVault(
            OpsVaultFactory.DeployParams({
                projectToken: address(0),
                isStealth: false,
                repoHash: keccak256("org/repo-1"),
                manifestHash: keccak256("manifest-1"),
                threshold: 1,
                council: _council1(),
                maxFeeUsdc: 50e6
            })
        );
        assertEq(id1, 1);
        assertEq(usdc.balanceOf(treasury), 50e6);
        assertEq(MockOpsVaultImpl(v1).vaultId(), 1);
        assertEq(MockOpsVaultImpl(v1).sponsor(), sponsor1);

        (uint256 id2,) = factory.deployVault(
            OpsVaultFactory.DeployParams({
                projectToken: address(0),
                isStealth: true,
                repoHash: keccak256("org/repo-2"),
                manifestHash: keccak256("manifest-2"),
                threshold: 2,
                council: _council3(),
                maxFeeUsdc: 150e6
            })
        );
        assertEq(id2, 2);
        assertEq(usdc.balanceOf(treasury), 200e6);
        vm.stopPrank();
    }

    function test_Cutoff50To51_SlippageGuardAndStandardRates() public {
        // Fill Genesis slots #1..#49 using sponsor1
        vm.startPrank(sponsor1);
        for (uint256 i = 0; i < 49; i++) {
            factory.deployVault(
                OpsVaultFactory.DeployParams({
                    projectToken: address(0),
                    isStealth: false,
                    repoHash: keccak256(abi.encodePacked("repo", i)),
                    manifestHash: keccak256(abi.encodePacked("manifest", i)),
                    threshold: 1,
                    council: _council1(),
                    maxFeeUsdc: 50e6
                })
            );
        }
        vm.stopPrank();
        assertEq(factory.totalVaultsDeployed(), 49);

        // Sponsor1 snags slot #50 at $50 Genesis rate
        vm.prank(sponsor1);
        (uint256 id50,) = factory.deployVault(
            OpsVaultFactory.DeployParams({
                projectToken: address(0),
                isStealth: false,
                repoHash: keccak256("repo50"),
                manifestHash: keccak256("manifest50"),
                threshold: 1,
                council: _council1(),
                maxFeeUsdc: 50e6
            })
        );
        assertEq(id50, 50);

        // Sponsor2 (first-time) tried to quote $50 for #50, now at #51 -> reverts cleanly
        vm.prank(sponsor2);
        vm.expectRevert(abi.encodeWithSelector(OpsVaultFactory.FeeExceedsMax.selector, 100e6, 50e6));
        factory.deployVault(
            OpsVaultFactory.DeployParams({
                projectToken: address(0),
                isStealth: false,
                repoHash: keccak256("repo51"),
                manifestHash: keccak256("manifest51"),
                threshold: 1,
                council: _council1(),
                maxFeeUsdc: 50e6
            })
        );

        // Sponsor2 deploys #51 at Standard Public ($100) and #52 at Loyalty Stealth ($300)
        uint256 treasuryBefore = usdc.balanceOf(treasury);
        vm.startPrank(sponsor2);
        factory.deployVault(
            OpsVaultFactory.DeployParams({
                projectToken: address(0),
                isStealth: false,
                repoHash: keccak256("repo51"),
                manifestHash: keccak256("manifest51"),
                threshold: 1,
                council: _council1(),
                maxFeeUsdc: 100e6
            })
        );
        assertEq(usdc.balanceOf(treasury) - treasuryBefore, 100e6);

        // Repeat sponsor loyalty automatically lowers Stealth from $350 -> $300
        factory.deployVault(
            OpsVaultFactory.DeployParams({
                projectToken: address(0),
                isStealth: true,
                repoHash: keccak256("repo52"),
                manifestHash: keccak256("manifest52"),
                threshold: 2,
                council: _council3(),
                maxFeeUsdc: 300e6
            })
        );
        assertEq(usdc.balanceOf(treasury) - treasuryBefore, 400e6);
        vm.stopPrank();
    }

    function test_TimberlineProvenanceRebate_Unspoofable() public {
        // Burn through Genesis #1..#50
        vm.startPrank(sponsor1);
        for (uint256 i = 0; i < 50; i++) {
            factory.deployVault(
                OpsVaultFactory.DeployParams({
                    projectToken: address(0),
                    isStealth: false,
                    repoHash: keccak256(abi.encodePacked("r", i)),
                    manifestHash: keccak256(abi.encodePacked("m", i)),
                    threshold: 1,
                    council: _council1(),
                    maxFeeUsdc: 50e6
                })
            );
        }
        vm.stopPrank();

        MockDummyToken fakeToken = new MockDummyToken();
        MockDummyToken timberlineToken = new MockDummyToken();
        seal.setLaunchId(address(timberlineToken), 7);

        // Brand-new sponsor3 with fake token gets Standard $350 Stealth (no revert, no discount)
        address sponsor3 = address(0x3333);
        usdc.mint(sponsor3, 1_000e6);
        vm.startPrank(sponsor3);
        usdc.approve(address(factory), type(uint256).max);
        (uint256 feeFake,,, bool loyaltyFake) = factory.quoteFee(sponsor3, address(fakeToken), true);
        assertEq(feeFake, 350e6);
        assertFalse(loyaltyFake);

        // Brand-new sponsor3 with verified Timberline token gets $50 Public / $300 Stealth
        (uint256 feeVerified,,, bool loyaltyVerified) = factory.quoteFee(sponsor3, address(timberlineToken), true);
        assertEq(feeVerified, 300e6);
        assertTrue(loyaltyVerified);

        uint256 beforeBal = usdc.balanceOf(treasury);
        factory.deployVault(
            OpsVaultFactory.DeployParams({
                projectToken: address(timberlineToken),
                isStealth: true,
                repoHash: keccak256("tl/repo"),
                manifestHash: keccak256("tl/manifest"),
                threshold: 2,
                council: _council3(),
                maxFeeUsdc: 300e6
            })
        );
        assertEq(usdc.balanceOf(treasury) - beforeBal, 300e6);
        vm.stopPrank();
    }

    function test_RejectsInvalidCouncil() public {
        address[] memory dupCouncil = new address[](3);
        dupCouncil[0] = address(0xC01);
        dupCouncil[1] = address(0xC02);
        dupCouncil[2] = address(0xC01);

        vm.prank(sponsor1);
        vm.expectRevert(abi.encodeWithSelector(OpsVaultFactory.DuplicateCouncilSigner.selector, address(0xC01)));
        factory.deployVault(
            OpsVaultFactory.DeployParams({
                projectToken: address(0),
                isStealth: false,
                repoHash: keccak256("org/repo"),
                manifestHash: keccak256("manifest"),
                threshold: 2,
                council: dupCouncil,
                maxFeeUsdc: 50e6
            })
        );
    }
}
