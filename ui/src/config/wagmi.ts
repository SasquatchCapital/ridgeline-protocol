import { createConfig, http } from 'wagmi';
import { base } from 'wagmi/chains';
import { coinbaseWallet, injected } from 'wagmi/connectors';

const baseRpcUrl = import.meta.env.VITE_BASE_RPC_URL || 'https://mainnet.base.org';

export const wagmiConfig = createConfig({
  chains: [base],
  connectors: [
    injected(),
    coinbaseWallet({
      appName: 'Ridgeline Protocol • Sasquatch Capital',
      appLogoUrl: '/ridgeline-icon.svg',
      preference: { options: 'all' },
    }),
  ],
  transports: {
    [base.id]: http(baseRpcUrl),
  },
});
