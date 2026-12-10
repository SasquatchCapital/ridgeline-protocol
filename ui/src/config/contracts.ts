import OpsVaultFactoryAbi from '../abi/OpsVaultFactory.json';
import OpsVaultAbi from '../abi/OpsVault.json';
import RidgelineProgressSealAbi from '../abi/RidgelineProgressSeal.json';
import RidgelineViewerPassAbi from '../abi/RidgelineViewerPass.json';

export const BASE_CHAIN_ID = 8453;

export const CONTRACTS = {
  usdc: '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913' as const,
  timberlineProvenance: '0x63b7Cf817aeC8100A2E2F07bC7910e07e8ED8956' as const,
  progressSeal: '0x875d4c31a4773dfb4201520f92a59854cb67d39c' as const,
  opsVaultImpl: '0x9dd0288004878beb7af051f7d73c3fd88d6e9f2e' as const,
  opsVaultFactory: '0x6b25a1038516b15424bb8c5dc6f6230647fd3079' as const,
  viewerPass: '0x50e8f0e0476af8f6eff5a7005b8bcd77c309c709' as const,
} as const;

export const ABIS = {
  opsVaultFactory: OpsVaultFactoryAbi,
  opsVault: OpsVaultAbi,
  progressSeal: RidgelineProgressSealAbi,
  viewerPass: RidgelineViewerPassAbi,
} as const;

export const ERC20_MINIMAL_ABI = [
  {
    type: 'function',
    name: 'symbol',
    stateMutability: 'view',
    inputs: [],
    outputs: [{ name: '', type: 'string' }],
  },
  {
    type: 'function',
    name: 'decimals',
    stateMutability: 'view',
    inputs: [],
    outputs: [{ name: '', type: 'uint8' }],
  },
  {
    type: 'function',
    name: 'balanceOf',
    stateMutability: 'view',
    inputs: [{ name: 'account', type: 'address' }],
    outputs: [{ name: '', type: 'uint256' }],
  },
  {
    type: 'function',
    name: 'allowance',
    stateMutability: 'view',
    inputs: [
      { name: 'owner', type: 'address' },
      { name: 'spender', type: 'address' },
    ],
    outputs: [{ name: '', type: 'uint256' }],
  },
  {
    type: 'function',
    name: 'approve',
    stateMutability: 'nonpayable',
    inputs: [
      { name: 'spender', type: 'address' },
      { name: 'amount', type: 'uint256' },
    ],
    outputs: [{ name: '', type: 'bool' }],
  },
] as const;
