// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {Clones} from "@openzeppelin/contracts/proxy/Clones.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";
import {Ownable2Step} from "@openzeppelin/contracts/access/Ownable2Step.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {IOpsVault} from "./interfaces/IOpsVault.sol";

/// @title OpsVaultFactory
/// @notice Deterministic zero-salt EIP-1167 factory for Ridgeline OpsVaults on Base (8453).
/// @dev Enforces #1-#50 Genesis pricing, maxFeeUsdc slippage protection, and on-chain
///      repeat-sponsor / Timberline Provenance Seal loyalty rebates.
contract OpsVaultFactory is Ownable2Step, ReentrancyGuard {
    using SafeERC20 for IERC20;

    uint256 public constant GENESIS_CAP = 50;
    uint256 public constant GENESIS_PUBLIC_FEE = 50e6;
    uint256 public constant GENESIS_STEALTH_FEE = 150e6;
    uint256 public constant STANDARD_PUBLIC_FEE = 100e6;
    uint256 public constant STANDARD_STEALTH_FEE = 350e6;
    uint256 public constant LOYALTY_REBATE = 50e6;

    bytes4 private constant PROVENANCE_SELECTOR =
        bytes4(keccak256("getLaunchCertificateByToken(address)"));

    IERC20 public immutable USDC;
    address public immutable VAULT_IMPLEMENTATION;
    address public immutable PROVENANCE_SEAL;

    address public treasury;
    uint256 public totalVaultsDeployed;

    mapping(uint256 => address) public vaultById;
    mapping(address => uint256) public sponsorVaultCount;
    mapping(address => bool) public isRegisteredVault;

    struct DeployParams {
        address projectToken;
        bool isStealth;
        bytes32 repoHash;
        bytes32 manifestHash;
        uint8 threshold;
        address[] council;
        uint256 maxFeeUsdc;
    }

    event VaultDeployed(
        uint256 indexed vaultId,
        address indexed vault,
        address indexed sponsor,
        address projectToken,
        bool isStealth,
        uint256 feePaidUsdc,
        bool isGenesis,
        bool hasLoyaltyRebate,
        bytes32 repoHash,
        bytes32 manifestHash
    );

    event TreasuryUpdated(address indexed oldTreasury, address indexed newTreasury);

    error ZeroAddress();
    error InvalidAnchorHash();
    error InvalidCouncilConfig();
    error DuplicateCouncilSigner(address signer);
    error FeeExceedsMax(uint256 requiredFee, uint256 maxFeeUsdc);

    constructor(
        address _usdc,
        address _vaultImplementation,
        address _provenanceSeal,
        address _treasury,
        address _initialOwner
    ) Ownable(_initialOwner) {
        if (
            _usdc == address(0) ||
            _vaultImplementation == address(0) ||
            _provenanceSeal == address(0) ||
            _treasury == address(0) ||
            _initialOwner == address(0)
        ) revert ZeroAddress();

        USDC = IERC20(_usdc);
        VAULT_IMPLEMENTATION = _vaultImplementation;
        PROVENANCE_SEAL = _provenanceSeal;
        treasury = _treasury;
    }

    /// @notice Trustlessly checks whether `token` has a valid launch certificate
    ///         on TimberlineProvenance without reverting for non-Timberline ERC-20s.
    function isTimberlineToken(address token) public view returns (bool) {
        if (token == address(0) || token.code.length == 0 || PROVENANCE_SEAL.code.length == 0) {
            return false;
        }
        (bool ok, bytes memory data) = PROVENANCE_SEAL.staticcall(
            abi.encodeWithSelector(PROVENANCE_SELECTOR, token)
        );
        if (!ok || data.length < 64) {
            return false;
        }
        uint256 offset;
        uint256 launchId;
        assembly {
            offset := mload(add(data, 32))
            launchId := mload(add(data, 64))
        }
        return offset == 32 && launchId > 0;
    }

    /// @notice Returns the exact USDC setup fee and cohort metadata for a prospective deployment.
    function quoteFee(address sponsor, address projectToken, bool isStealth)
        public
        view
        returns (
            uint256 feeUsdc,
            uint256 nextVaultId,
            bool isGenesis,
            bool hasLoyaltyRebate
        )
    {
        nextVaultId = totalVaultsDeployed + 1;
        isGenesis = nextVaultId <= GENESIS_CAP;
        hasLoyaltyRebate = (sponsorVaultCount[sponsor] > 0) || isTimberlineToken(projectToken);

        if (isGenesis) {
            feeUsdc = isStealth ? GENESIS_STEALTH_FEE : GENESIS_PUBLIC_FEE;
        } else {
            uint256 standardFee = isStealth ? STANDARD_STEALTH_FEE : STANDARD_PUBLIC_FEE;
            feeUsdc = hasLoyaltyRebate ? standardFee - LOYALTY_REBATE : standardFee;
        }
    }

    /// @notice Deploys and initializes a deterministic OpsVault clone keyed off `totalVaultsDeployed`.
    function deployVault(DeployParams calldata params)
        external
        nonReentrant
        returns (uint256 vaultId, address vault)
    {
        if (params.repoHash == bytes32(0) || params.manifestHash == bytes32(0)) {
            revert InvalidAnchorHash();
        }
        _validateCouncil(params.threshold, params.council);

        (uint256 feeUsdc, uint256 nextId, bool isGenesis, bool hasLoyaltyRebate) = quoteFee(
            msg.sender,
            params.projectToken,
            params.isStealth
        );
        if (feeUsdc > params.maxFeeUsdc) {
            revert FeeExceedsMax(feeUsdc, params.maxFeeUsdc);
        }

        vaultId = nextId;
        totalVaultsDeployed = vaultId;
        sponsorVaultCount[msg.sender] += 1;

        vault = Clones.cloneDeterministic(VAULT_IMPLEMENTATION, bytes32(vaultId));
        vaultById[vaultId] = vault;
        isRegisteredVault[vault] = true;

        USDC.safeTransferFrom(msg.sender, treasury, feeUsdc);

        IOpsVault(vault).initialize(
            IOpsVault.InitParams({
                vaultId: vaultId,
                factory: address(this),
                sponsor: msg.sender,
                projectToken: params.projectToken,
                isStealth: params.isStealth,
                repoHash: params.repoHash,
                manifestHash: params.manifestHash,
                threshold: params.threshold,
                council: params.council
            })
        );

        emit VaultDeployed(
            vaultId,
            vault,
            msg.sender,
            params.projectToken,
            params.isStealth,
            feeUsdc,
            isGenesis,
            hasLoyaltyRebate,
            params.repoHash,
            params.manifestHash
        );
    }

    function setTreasury(address newTreasury) external onlyOwner {
        if (newTreasury == address(0)) revert ZeroAddress();
        address old = treasury;
        treasury = newTreasury;
        emit TreasuryUpdated(old, newTreasury);
    }

    function _validateCouncil(uint8 threshold, address[] calldata council) internal pure {
        bool validShape = (threshold == 1 && council.length == 1) ||
            (threshold == 2 && council.length == 3);
        if (!validShape) revert InvalidCouncilConfig();

        for (uint256 i = 0; i < council.length; i++) {
            address signer = council[i];
            if (signer == address(0)) revert ZeroAddress();
            for (uint256 j = 0; j < i; j++) {
                if (council[j] == signer) revert DuplicateCouncilSigner(signer);
            }
        }
    }
}
