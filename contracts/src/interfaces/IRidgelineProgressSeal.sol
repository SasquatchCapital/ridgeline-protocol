// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

interface IRidgelineProgressSeal {
    struct MintParams {
        uint256 vaultId;
        address contributor;
        uint256 phaseId;
        uint256 milestoneId;
        uint256 usdcPaid;
        uint256 tokenPaid;
        bytes32 prCommitHash;
    }

    function mintSeal(MintParams calldata params) external returns (uint256 sealId);
}
