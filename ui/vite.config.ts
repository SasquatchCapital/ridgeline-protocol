import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  build: {
    rolldownOptions: {
      output: {
        codeSplitting: {
          groups: [
            {
              name: 'web3',
              test: /node_modules[\\/](?:viem|wagmi|@coinbase|ox|abitype)/,
            },
            {
              name: 'react',
              test: /node_modules[\\/](?:react|react-dom|@tanstack)/,
            },
          ],
        },
      },
    },
  },
});
