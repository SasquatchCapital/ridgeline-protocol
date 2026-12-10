// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

interface IOpsVault {
    struct InitParams {
        uint256 vaultId;
        address factory;
        address sponsor;
        address projectToken;
        bool isStealth;
        bytes32 repoHash;
        bytes32 manifestHash;
        uint8 threshold;
        address[] council;
    }

    function initialize(InitParams calldata params) external;
}
