// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {IOpsVault} from "./interfaces/IOpsVault.sol";
import {IRidgelineProgressSeal} from "./interfaces/IRidgelineProgressSeal.sol";

/// @title OpsVault
/// @notice Phase-isolated dual-asset milestone escrow deployed as deterministic EIP-1167
///         clones via OpsVaultFactory on Base (8453).
contract OpsVault is IOpsVault, ReentrancyGuard {
    using SafeERC20 for IERC20;

    struct Phase {
        uint256 targetUsdc;
        uint256 targetToken;
        uint256 fundedUsdc;
        uint256 fundedToken;
        uint256 spentUsdc;
        uint256 spentToken;
        bytes32 phaseHash;
        bool exists;
        bool completed;
    }

    struct SettlementProposal {
        uint256 phaseId;
        uint256 milestoneId;
        bytes32 prCommitHash;
        address[] recipients;
        uint256[] usdcAmounts;
        uint256[] tokenAmounts;
        uint256 totalUsdc;
        uint256 totalToken;
        uint8 approvalCount;
        bool executed;
    }

    IERC20 public immutable USDC;
    IRidgelineProgressSeal public immutable PROGRESS_SEAL;

    uint256 public vaultId;
    address public factory;
    address public sponsor;
    address public projectToken;
    bool public isStealth;
    bytes32 public repoHash;
    bytes32 public manifestHash;
    uint8 public threshold;
    address[] private _council;

    bool private _initialized;
    bool public isShutdown;
    string public shutdownReason;

    uint256 public phaseCount;
    uint256 public proposalCount;

    mapping(address => bool) public isCouncilMember;
    mapping(uint256 => Phase) private _phases;
    mapping(uint256 => SettlementProposal) private _proposals;
    mapping(uint256 => mapping(address => bool)) public hasApprovedProposal;
    mapping(uint256 => mapping(address => bool)) public hasApprovedShutdown;
    uint8 public shutdownApprovalCount;

    event VaultInitialized(
        uint256 indexed vaultId,
        address indexed sponsor,
        address projectToken,
        bool isStealth,
        uint8 threshold,
        bytes32 repoHash,
        bytes32 manifestHash
    );
    event PhaseCreated(
        uint256 indexed phaseId,
        uint256 targetUsdc,
        uint256 targetToken,
        bytes32 phaseHash
    );
    event PhaseFunded(
        uint256 indexed phaseId,
        address indexed funder,
        uint256 usdcAdded,
        uint256 tokenAdded
    );
    event PhaseCompleted(
        uint256 indexed phaseId,
        uint256 targetUsdc,
        uint256 spentUsdc,
        uint256 targetToken,
        uint256 spentToken
    );
    event SurplusReclaimed(
        uint256 indexed phaseId,
        address indexed sponsor,
        uint256 usdcReclaimed,
        uint256 tokenReclaimed
    );
    event SettlementProposed(
        uint256 indexed proposalId,
        uint256 indexed phaseId,
        uint256 indexed milestoneId,
        bytes32 prCommitHash,
        uint256 totalUsdc,
        uint256 totalToken
    );
    event SettlementApproved(
        uint256 indexed proposalId,
        address indexed signer,
        uint8 approvalCount,
        uint8 threshold
    );
    event MilestoneSettled(
        uint256 indexed proposalId,
        uint256 indexed phaseId,
        uint256 indexed milestoneId,
        bytes32 prCommitHash,
        uint256 totalUsdc,
        uint256 totalToken
    );
    event ManifestAmended(bytes32 oldManifestHash, bytes32 newManifestHash, string reason);
    event PhaseBudgetAmended(
        uint256 indexed phaseId,
        uint256 newTargetUsdc,
        uint256 newTargetToken,
        bytes32 newPhaseHash
    );
    event ProjectShutdown(address indexed triggeredBy, string reason);
    event ShutdownClawback(address indexed sponsor, uint256 usdcReturned, uint256 tokenReturned);

    error AlreadyInitialized();
    error ZeroAddress();
    error NotSponsor();
    error NotCouncil();
    error NotSponsorOrCouncil();
    error VaultIsShutdown();
    error VaultNotShutdown();
    error PhaseNotFound(uint256 phaseId);
    error PhaseAlreadyCompleted(uint256 phaseId);
    error PhaseNotCompleted(uint256 phaseId);
    error NoProjectTokenConfigured();
    error InvalidAnchorHash();
    error InvalidBudget();
    error InvalidRecipients();
    error InsufficientPhaseFunds(uint256 available, uint256 required);
    error ProposalNotFound(uint256 proposalId);
    error ProposalAlreadyExecuted(uint256 proposalId);
    error AlreadyApproved();

    modifier onlySponsor() {
        if (msg.sender != sponsor) revert NotSponsor();
        _;
    }

    modifier onlyCouncil() {
        if (!isCouncilMember[msg.sender]) revert NotCouncil();
        _;
    }

    modifier notShutdown() {
        if (isShutdown) revert VaultIsShutdown();
        _;
    }

    constructor(address _usdc, address _progressSeal) {
        if (_usdc == address(0) || _progressSeal == address(0)) revert ZeroAddress();
        USDC = IERC20(_usdc);
        PROGRESS_SEAL = IRidgelineProgressSeal(_progressSeal);
        _initialized = true;
    }

    function initialize(InitParams calldata params) external override {
        if (_initialized) revert AlreadyInitialized();
        _initialized = true;

        vaultId = params.vaultId;
        factory = params.factory;
        sponsor = params.sponsor;
        projectToken = params.projectToken;
        isStealth = params.isStealth;
        repoHash = params.repoHash;
        manifestHash = params.manifestHash;
        threshold = params.threshold;

        for (uint256 i = 0; i < params.council.length; i++) {
            address member = params.council[i];
            _council.push(member);
            isCouncilMember[member] = true;
        }

        emit VaultInitialized(
            params.vaultId,
            params.sponsor,
            params.projectToken,
            params.isStealth,
            params.threshold,
            params.repoHash,
            params.manifestHash
        );
    }

    function createPhase(
        uint256 targetUsdc,
        uint256 targetToken,
        bytes32 phaseHash
    ) external onlySponsor notShutdown returns (uint256 phaseId) {
        if (phaseHash == bytes32(0)) revert InvalidAnchorHash();
        if (targetToken > 0 && projectToken == address(0)) revert NoProjectTokenConfigured();

        phaseId = ++phaseCount;
        _phases[phaseId] = Phase({
            targetUsdc: targetUsdc,
            targetToken: targetToken,
            fundedUsdc: 0,
            fundedToken: 0,
            spentUsdc: 0,
            spentToken: 0,
            phaseHash: phaseHash,
            exists: true,
            completed: false
        });

        emit PhaseCreated(phaseId, targetUsdc, targetToken, phaseHash);
    }

    /// @notice Deposits USDC and/or project tokens into a specific phase's isolated escrow.
    function fundPhase(
        uint256 phaseId,
        uint256 usdcAmount,
        uint256 tokenAmount
    ) external nonReentrant notShutdown {
        Phase storage p = _phases[phaseId];
        if (!p.exists) revert PhaseNotFound(phaseId);
        if (p.completed) revert PhaseAlreadyCompleted(phaseId);
        if (tokenAmount > 0 && projectToken == address(0)) revert NoProjectTokenConfigured();

        if (usdcAmount > 0) {
            p.fundedUsdc += usdcAmount;
            USDC.safeTransferFrom(msg.sender, address(this), usdcAmount);
        }
        if (tokenAmount > 0) {
            p.fundedToken += tokenAmount;
            IERC20(projectToken).safeTransferFrom(msg.sender, address(this), tokenAmount);
        }

        emit PhaseFunded(phaseId, msg.sender, usdcAmount, tokenAmount);
    }

    /// @notice Proposes a single or split milestone payout within a phase.
    ///         If called by a council member, their approval is recorded immediately.
    function proposeSettlement(
        uint256 phaseId,
        uint256 milestoneId,
        bytes32 prCommitHash,
        address[] calldata recipients,
        uint256[] calldata usdcAmounts,
        uint256[] calldata tokenAmounts
    ) external nonReentrant notShutdown returns (uint256 proposalId) {
        if (msg.sender != sponsor && !isCouncilMember[msg.sender]) {
            revert NotSponsorOrCouncil();
        }
        Phase storage p = _phases[phaseId];
        if (!p.exists) revert PhaseNotFound(phaseId);
        if (p.completed) revert PhaseAlreadyCompleted(phaseId);
        if (prCommitHash == bytes32(0)) revert InvalidAnchorHash();

        uint256 len = recipients.length;
        if (len == 0 || len != usdcAmounts.length || len != tokenAmounts.length) {
            revert InvalidRecipients();
        }

        uint256 totalUsdc;
        uint256 totalToken;
        for (uint256 i = 0; i < len; i++) {
            if (recipients[i] == address(0)) revert ZeroAddress();
            if (usdcAmounts[i] == 0 && tokenAmounts[i] == 0) revert InvalidBudget();
            totalUsdc += usdcAmounts[i];
            totalToken += tokenAmounts[i];
        }

        if (totalToken > 0 && projectToken == address(0)) revert NoProjectTokenConfigured();
        if (totalUsdc > p.fundedUsdc - p.spentUsdc) {
            revert InsufficientPhaseFunds(p.fundedUsdc - p.spentUsdc, totalUsdc);
        }
        if (totalToken > p.fundedToken - p.spentToken) {
            revert InsufficientPhaseFunds(p.fundedToken - p.spentToken, totalToken);
        }

        proposalId = ++proposalCount;
        SettlementProposal storage prop = _proposals[proposalId];
        prop.phaseId = phaseId;
        prop.milestoneId = milestoneId;
        prop.prCommitHash = prCommitHash;
        prop.recipients = recipients;
        prop.usdcAmounts = usdcAmounts;
        prop.tokenAmounts = tokenAmounts;
        prop.totalUsdc = totalUsdc;
        prop.totalToken = totalToken;

        emit SettlementProposed(
            proposalId,
            phaseId,
            milestoneId,
            prCommitHash,
            totalUsdc,
            totalToken
        );

        if (isCouncilMember[msg.sender]) {
            _recordApprovalAndMaybeExecute(proposalId, msg.sender);
        }
    }

    function approveSettlement(uint256 proposalId)
        external
        nonReentrant
        onlyCouncil
        notShutdown
    {
        if (proposalId == 0 || proposalId > proposalCount) revert ProposalNotFound(proposalId);
        _recordApprovalAndMaybeExecute(proposalId, msg.sender);
    }

    function _recordApprovalAndMaybeExecute(uint256 proposalId, address signer) internal {
        SettlementProposal storage prop = _proposals[proposalId];
        if (prop.executed) revert ProposalAlreadyExecuted(proposalId);
        if (hasApprovedProposal[proposalId][signer]) revert AlreadyApproved();

        hasApprovedProposal[proposalId][signer] = true;
        prop.approvalCount += 1;

        emit SettlementApproved(proposalId, signer, prop.approvalCount, threshold);

        if (prop.approvalCount >= threshold) {
            _executeSettlement(proposalId);
        }
    }

    function _executeSettlement(uint256 proposalId) internal {
        SettlementProposal storage prop = _proposals[proposalId];
        Phase storage p = _phases[prop.phaseId];
        if (p.completed) revert PhaseAlreadyCompleted(prop.phaseId);

        uint256 availUsdc = p.fundedUsdc - p.spentUsdc;
        uint256 availToken = p.fundedToken - p.spentToken;
        if (prop.totalUsdc > availUsdc) revert InsufficientPhaseFunds(availUsdc, prop.totalUsdc);
        if (prop.totalToken > availToken) revert InsufficientPhaseFunds(availToken, prop.totalToken);

        prop.executed = true;
        p.spentUsdc += prop.totalUsdc;
        p.spentToken += prop.totalToken;

        for (uint256 i = 0; i < prop.recipients.length; i++) {
            address recipient = prop.recipients[i];
            uint256 uAmt = prop.usdcAmounts[i];
            uint256 tAmt = prop.tokenAmounts[i];

            if (uAmt > 0) {
                USDC.safeTransfer(recipient, uAmt);
            }
            if (tAmt > 0) {
                IERC20(projectToken).safeTransfer(recipient, tAmt);
            }

            PROGRESS_SEAL.mintSeal(
                IRidgelineProgressSeal.MintParams({
                    vaultId: vaultId,
                    contributor: recipient,
                    phaseId: prop.phaseId,
                    milestoneId: prop.milestoneId,
                    usdcPaid: uAmt,
                    tokenPaid: tAmt,
                    prCommitHash: prop.prCommitHash
                })
            );
        }

        emit MilestoneSettled(
            proposalId,
            prop.phaseId,
            prop.milestoneId,
            prop.prCommitHash,
            prop.totalUsdc,
            prop.totalToken
        );
    }

    /// @notice Marks a phase completed (Green) so budget variance is locked in
    ///         and any unspent phase surplus can be reclaimed by the sponsor.
    function completePhase(uint256 phaseId) external onlySponsor notShutdown {
        Phase storage p = _phases[phaseId];
        if (!p.exists) revert PhaseNotFound(phaseId);
        if (p.completed) revert PhaseAlreadyCompleted(phaseId);

        p.completed = true;
        emit PhaseCompleted(phaseId, p.targetUsdc, p.spentUsdc, p.targetToken, p.spentToken);
    }

    /// @notice Returns unspent surplus from an under-budget completed phase to the sponsor.
    function reclaimCompletedPhaseSurplus(uint256 phaseId)
        external
        nonReentrant
        onlySponsor
        notShutdown
    {
        Phase storage p = _phases[phaseId];
        if (!p.exists) revert PhaseNotFound(phaseId);
        if (!p.completed) revert PhaseNotCompleted(phaseId);

        uint256 surplusUsdc = p.fundedUsdc - p.spentUsdc;
        uint256 surplusToken = p.fundedToken - p.spentToken;

        p.fundedUsdc = p.spentUsdc;
        p.fundedToken = p.spentToken;

        if (surplusUsdc > 0) {
            USDC.safeTransfer(sponsor, surplusUsdc);
        }
        if (surplusToken > 0 && projectToken != address(0)) {
            IERC20(projectToken).safeTransfer(sponsor, surplusToken);
        }

        emit SurplusReclaimed(phaseId, sponsor, surplusUsdc, surplusToken);
    }

    function amendManifest(bytes32 newManifestHash, string calldata reason)
        external
        onlySponsor
        notShutdown
    {
        if (newManifestHash == bytes32(0)) revert InvalidAnchorHash();
        bytes32 old = manifestHash;
        manifestHash = newManifestHash;
        emit ManifestAmended(old, newManifestHash, reason);
    }

    function amendPhaseBudget(
        uint256 phaseId,
        uint256 newTargetUsdc,
        uint256 newTargetToken,
        bytes32 newPhaseHash
    ) external onlySponsor notShutdown {
        Phase storage p = _phases[phaseId];
        if (!p.exists) revert PhaseNotFound(phaseId);
        if (p.completed) revert PhaseAlreadyCompleted(phaseId);
        if (newPhaseHash == bytes32(0)) revert InvalidAnchorHash();
        if (newTargetToken > 0 && projectToken == address(0)) revert NoProjectTokenConfigured();
        if (newTargetUsdc < p.spentUsdc || newTargetToken < p.spentToken) revert InvalidBudget();

        p.targetUsdc = newTargetUsdc;
        p.targetToken = newTargetToken;
        p.phaseHash = newPhaseHash;

        emit PhaseBudgetAmended(phaseId, newTargetUsdc, newTargetToken, newPhaseHash);
    }

    /// @notice Triggers the formal Project Shutdown halt gate.
    ///         Sponsor can trigger immediately; council can trigger at quorum threshold.
    function triggerShutdown(string calldata reason) external notShutdown {
        if (msg.sender == sponsor) {
            isShutdown = true;
            shutdownReason = reason;
            emit ProjectShutdown(msg.sender, reason);
            return;
        }
        if (!isCouncilMember[msg.sender]) revert NotSponsorOrCouncil();
        if (hasApprovedShutdown[0][msg.sender]) revert AlreadyApproved();

        hasApprovedShutdown[0][msg.sender] = true;
        shutdownApprovalCount += 1;

        if (shutdownApprovalCount >= threshold) {
            isShutdown = true;
            shutdownReason = reason;
            emit ProjectShutdown(msg.sender, reason);
        }
    }

    /// @notice Sweeps all unspent phase balances back to the sponsor after Project Shutdown.
    function clawbackShutdownFunds() external nonReentrant onlySponsor {
        if (!isShutdown) revert VaultNotShutdown();

        uint256 totalUsdcBack;
        uint256 totalTokenBack;

        for (uint256 i = 1; i <= phaseCount; i++) {
            Phase storage p = _phases[i];
            uint256 remUsdc = p.fundedUsdc - p.spentUsdc;
            uint256 remToken = p.fundedToken - p.spentToken;
            if (remUsdc > 0) {
                p.fundedUsdc = p.spentUsdc;
                totalUsdcBack += remUsdc;
            }
            if (remToken > 0) {
                p.fundedToken = p.spentToken;
                totalTokenBack += remToken;
            }
        }

        if (totalUsdcBack > 0) {
            USDC.safeTransfer(sponsor, totalUsdcBack);
        }
        if (totalTokenBack > 0 && projectToken != address(0)) {
            IERC20(projectToken).safeTransfer(sponsor, totalTokenBack);
        }

        emit ShutdownClawback(sponsor, totalUsdcBack, totalTokenBack);
    }

    function getPhase(uint256 phaseId) external view returns (Phase memory) {
        if (!_phases[phaseId].exists) revert PhaseNotFound(phaseId);
        return _phases[phaseId];
    }

    function getCouncil() external view returns (address[] memory) {
        return _council;
    }

    function getProposal(uint256 proposalId)
        external
        view
        returns (SettlementProposal memory)
    {
        if (proposalId == 0 || proposalId > proposalCount) revert ProposalNotFound(proposalId);
        return _proposals[proposalId];
    }
}
