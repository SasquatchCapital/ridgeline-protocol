// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {ERC721} from "@openzeppelin/contracts/token/ERC721/ERC721.sol";
import {Strings} from "@openzeppelin/contracts/utils/Strings.sol";
import {Base64} from "@openzeppelin/contracts/utils/Base64.sol";
import {IERC5192} from "./interfaces/IERC5192.sol";
import {IRidgelineProgressSeal} from "./interfaces/IRidgelineProgressSeal.sol";

interface IOpsVaultRegistry {
    function isRegisteredVault(address vault) external view returns (bool);
}

/// @title RidgelineProgressSeal
/// @notice Non-transferable ERC-5192 Soulbound proof-of-work receipts minted exclusively
///         by factory-verified OpsVaults upon milestone settlement on Base (8453).
contract RidgelineProgressSeal is ERC721, IERC5192, IRidgelineProgressSeal {
    using Strings for uint256;
    using Strings for address;

    struct SealRecord {
        uint256 vaultId;
        address vault;
        address contributor;
        uint256 phaseId;
        uint256 milestoneId;
        uint256 usdcPaid;
        uint256 tokenPaid;
        bytes32 prCommitHash;
        uint64 settledAt;
    }

    IOpsVaultRegistry public immutable FACTORY;
    uint256 public totalSealsMinted;

    mapping(uint256 => SealRecord) private _seals;
    mapping(address => uint256) public contributorSealCount;
    mapping(address => uint256) public contributorTotalUsdcEarned;

    event ProgressSealMinted(
        uint256 indexed sealId,
        uint256 indexed vaultId,
        address indexed contributor,
        address vault,
        uint256 phaseId,
        uint256 milestoneId,
        uint256 usdcPaid,
        uint256 tokenPaid,
        bytes32 prCommitHash
    );

    error ZeroAddress();
    error UnauthorizedVault(address caller);
    error SoulboundNonTransferable();
    error NonexistentSeal(uint256 sealId);

    constructor(address _factory) ERC721("Ridgeline Progress Seal", "RSEAL") {
        if (_factory == address(0)) revert ZeroAddress();
        FACTORY = IOpsVaultRegistry(_factory);
    }

    /// @notice Mints a permanent, non-transferable Progress Seal to a milestone contributor.
    /// @dev Callable strictly by verified OpsVault clones registered in OpsVaultFactory.
    function mintSeal(MintParams calldata params)
        external
        override
        returns (uint256 sealId)
    {
        if (!FACTORY.isRegisteredVault(msg.sender)) {
            revert UnauthorizedVault(msg.sender);
        }
        if (params.contributor == address(0)) revert ZeroAddress();

        sealId = ++totalSealsMinted;

        _seals[sealId] = SealRecord({
            vaultId: params.vaultId,
            vault: msg.sender,
            contributor: params.contributor,
            phaseId: params.phaseId,
            milestoneId: params.milestoneId,
            usdcPaid: params.usdcPaid,
            tokenPaid: params.tokenPaid,
            prCommitHash: params.prCommitHash,
            settledAt: uint64(block.timestamp)
        });

        contributorSealCount[params.contributor] += 1;
        contributorTotalUsdcEarned[params.contributor] += params.usdcPaid;

        _safeMint(params.contributor, sealId);
        emit Locked(sealId);

        emit ProgressSealMinted(
            sealId,
            params.vaultId,
            params.contributor,
            msg.sender,
            params.phaseId,
            params.milestoneId,
            params.usdcPaid,
            params.tokenPaid,
            params.prCommitHash
        );
    }

    function getSeal(uint256 sealId) external view returns (SealRecord memory) {
        if (_ownerOf(sealId) == address(0)) revert NonexistentSeal(sealId);
        return _seals[sealId];
    }

    /// @inheritdoc IERC5192
    function locked(uint256 tokenId) external view override returns (bool) {
        if (_ownerOf(tokenId) == address(0)) revert NonexistentSeal(tokenId);
        return true;
    }

    /// @notice Blocks all post-mint transfers and burns to enforce strict Soulbound permanence.
    function _update(address to, uint256 tokenId, address auth)
        internal
        override
        returns (address)
    {
        address from = _ownerOf(tokenId);
        if (from != address(0)) {
            revert SoulboundNonTransferable();
        }
        return super._update(to, tokenId, auth);
    }

    function approve(address, uint256) public pure override {
        revert SoulboundNonTransferable();
    }

    function setApprovalForAll(address, bool) public pure override {
        revert SoulboundNonTransferable();
    }

    function tokenURI(uint256 sealId) public view override returns (string memory) {
        if (_ownerOf(sealId) == address(0)) revert NonexistentSeal(sealId);
        SealRecord memory s = _seals[sealId];

        string memory json = string(
            abi.encodePacked(
                '{"name":"Ridgeline Progress Seal #',
                sealId.toString(),
                '","description":"Non-transferable ERC-5192 proof-of-work receipt settled on Base (8453).",',
                '"attributes":[',
                '{"trait_type":"Vault ID","value":', s.vaultId.toString(), "},",
                '{"trait_type":"Phase","value":', s.phaseId.toString(), "},",
                '{"trait_type":"Milestone","value":', s.milestoneId.toString(), "},",
                '{"trait_type":"USDC Settled (6 dec)","value":', s.usdcPaid.toString(), "},",
                '{"trait_type":"Vault","value":"', s.vault.toHexString(), '"},',
                '{"trait_type":"Commit Hash","value":"', Strings.toHexString(uint256(s.prCommitHash), 32), '"}',
                "]}"
            )
        );

        return string(
            abi.encodePacked("data:application/json;base64,", Base64.encode(bytes(json)))
        );
    }

    function supportsInterface(bytes4 interfaceId)
        public
        view
        override(ERC721)
        returns (bool)
    {
        return interfaceId == type(IERC5192).interfaceId || super.supportsInterface(interfaceId);
    }
}
