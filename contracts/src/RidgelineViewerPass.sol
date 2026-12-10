// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {ERC721} from "@openzeppelin/contracts/token/ERC721/ERC721.sol";
import {Strings} from "@openzeppelin/contracts/utils/Strings.sol";
import {Base64} from "@openzeppelin/contracts/utils/Base64.sol";
import {IERC5192} from "./interfaces/IERC5192.sol";

interface IOpsVaultFactoryView {
    function vaultById(uint256 vaultId) external view returns (address);
    function isRegisteredVault(address vault) external view returns (bool);
}

interface IOpsVaultStealthView {
    function sponsor() external view returns (address);
    function isStealth() external view returns (bool);
}

/// @title RidgelineViewerPass
/// @notice Non-transferable ERC-5192 Investor Viewer Pass (IVP) minted by Stealth
///         OpsVault sponsors to grant and revoke on-chain read access on Base (8453).
contract RidgelineViewerPass is ERC721, IERC5192 {
    using Strings for uint256;

    struct PassRecord {
        uint256 vaultId;
        address vault;
        address viewer;
        uint64 issuedAt;
    }

    IOpsVaultFactoryView public immutable FACTORY;
    uint256 public totalPassesMinted;

    mapping(uint256 => PassRecord) private _passes;
    mapping(uint256 => mapping(address => uint256)) public activePassId;

    event ViewerPassMinted(
        uint256 indexed passId,
        uint256 indexed vaultId,
        address indexed viewer,
        address vault
    );
    event ViewerPassRevoked(
        uint256 indexed passId,
        uint256 indexed vaultId,
        address indexed viewer
    );

    error ZeroAddress();
    error VaultNotFound(uint256 vaultId);
    error NotStealthVault(uint256 vaultId);
    error NotVaultSponsor();
    error PassAlreadyActive(uint256 vaultId, address viewer);
    error NonexistentPass(uint256 passId);
    error SoulboundNonTransferable();

    constructor(address _factory) ERC721("Ridgeline Investor Viewer Pass", "RIVP") {
        if (_factory == address(0)) revert ZeroAddress();
        FACTORY = IOpsVaultFactoryView(_factory);
    }

    /// @notice Mints a Soulbound Investor Viewer Pass to `viewer` for a Stealth vault.
    function mintPass(uint256 vaultId, address viewer) external returns (uint256 passId) {
        if (viewer == address(0)) revert ZeroAddress();
        address vault = FACTORY.vaultById(vaultId);
        if (vault == address(0) || !FACTORY.isRegisteredVault(vault)) {
            revert VaultNotFound(vaultId);
        }
        if (msg.sender != IOpsVaultStealthView(vault).sponsor()) {
            revert NotVaultSponsor();
        }
        if (!IOpsVaultStealthView(vault).isStealth()) {
            revert NotStealthVault(vaultId);
        }
        if (activePassId[vaultId][viewer] != 0) {
            revert PassAlreadyActive(vaultId, viewer);
        }

        passId = ++totalPassesMinted;
        _passes[passId] = PassRecord({
            vaultId: vaultId,
            vault: vault,
            viewer: viewer,
            issuedAt: uint64(block.timestamp)
        });
        activePassId[vaultId][viewer] = passId;

        _safeMint(viewer, passId);
        emit Locked(passId);
        emit ViewerPassMinted(passId, vaultId, viewer, vault);
    }

    /// @notice Revokes and burns an active Investor Viewer Pass (callable strictly by vault sponsor).
    function revokePass(uint256 passId) external {
        if (_ownerOf(passId) == address(0)) revert NonexistentPass(passId);
        PassRecord memory rec = _passes[passId];
        if (msg.sender != IOpsVaultStealthView(rec.vault).sponsor()) {
            revert NotVaultSponsor();
        }

        delete activePassId[rec.vaultId][rec.viewer];
        delete _passes[passId];
        _burn(passId);

        emit ViewerPassRevoked(passId, rec.vaultId, rec.viewer);
    }

    function hasActivePass(uint256 vaultId, address viewer) external view returns (bool) {
        return activePassId[vaultId][viewer] != 0;
    }

    function getPass(uint256 passId) external view returns (PassRecord memory) {
        if (_ownerOf(passId) == address(0)) revert NonexistentPass(passId);
        return _passes[passId];
    }

    /// @inheritdoc IERC5192
    function locked(uint256 tokenId) external view override returns (bool) {
        if (_ownerOf(tokenId) == address(0)) revert NonexistentPass(tokenId);
        return true;
    }

    /// @notice Blocks all wallet-to-wallet transfers while permitting mint and sponsor burn.
    function _update(address to, uint256 tokenId, address auth)
        internal
        override
        returns (address)
    {
        address from = _ownerOf(tokenId);
        if (from != address(0) && to != address(0)) {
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

    function tokenURI(uint256 passId) public view override returns (string memory) {
        if (_ownerOf(passId) == address(0)) revert NonexistentPass(passId);
        PassRecord memory rec = _passes[passId];

        string memory json = string(
            abi.encodePacked(
                '{"name":"Ridgeline Investor Viewer Pass #',
                passId.toString(),
                '","description":"Soulbound ERC-5192 access credential for a Stealth OpsVault on Base (8453).",',
                '"attributes":[',
                '{"trait_type":"Vault ID","value":', rec.vaultId.toString(), "},",
                '{"trait_type":"Credential","value":"Investor Viewer Pass (IVP)"}',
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
