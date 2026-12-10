# Ridgeline Protocol

Non-custodial, milestone-escrowed execution and verifiable Proof-of-Work protocol on **Base Mainnet (Chain ID 8453)**, built under **Sasquatch Capital**.

## Architecture

- **`contracts/`** — Foundry Solidity suite: `OpsVaultFactory`, EIP-1167 non-upgradeable `OpsVault` clones, `RidgelineProgressSeal` (ERC-5192 soulbound Proof-of-Work & Council/Task keys), and `RidgelineViewerPass` (ERC-5192 IVP passes).
- **`ui/`** — React + Vite + TypeScript + wagmi/viem web application (`https://ridgeline.sasquatchcapital.solutions`).
- **`worker/`** — GitHub App webhook service and Pull Audit Ledger responder handling `/ridgeline` slash commands and commit provenance checks.

## Base Mainnet (8453) Contracts

| Contract | Address |
| :--- | :--- |
| `usdc` | [`0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913`](https://basescan.org/address/0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913) |
| `timberlineProvenance` | [`0x63b7Cf817aeC8100A2E2F07bC7910e07e8ED8956`](https://basescan.org/address/0x63b7Cf817aeC8100A2E2F07bC7910e07e8ED8956) |
| `progressSeal` | [`0x875d4c31a4773dfb4201520f92a59854cb67d39c`](https://basescan.org/address/0x875d4c31a4773dfb4201520f92a59854cb67d39c) |
| `opsVaultImpl` | [`0x9dd0288004878beb7af051f7d73c3fd88d6e9f2e`](https://basescan.org/address/0x9dd0288004878beb7af051f7d73c3fd88d6e9f2e) |
| `opsVaultFactory` | [`0x6b25a1038516b15424bb8c5dc6f6230647fd3079`](https://basescan.org/address/0x6b25a1038516b15424bb8c5dc6f6230647fd3079) |
| `viewerPass` | [`0x50e8f0e0476af8f6eff5a7005b8bcd77c309c709`](https://basescan.org/address/0x50e8f0e0476af8f6eff5a7005b8bcd77c309c709) |

## Local Development

```bash
# Contracts (install OpenZeppelin / Forge stdlib into contracts/lib first)
cd contracts && forge build && forge test

# Frontend
cd ui && npm install && npm run dev

# GitHub App Worker
cd worker && cp .env.example .env && npm install && npm start
```
