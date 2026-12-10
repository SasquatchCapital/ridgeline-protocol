import { createPublicClient, http, parseAbi } from 'viem';
import { base } from 'viem/chains';
import { computeManifestHash, validateManifest } from './ledger.js';
import { getGithubAuthToken } from './githubAuth.js';

const OPS_VAULT_ABI = parseAbi([
  'function manifestHash() view returns (bytes32)',
]);

export async function fetchRepoManifest(repoFullName, ref = 'main', options = {}) {
  if (options.fetchManifest) {
    return options.fetchManifest(repoFullName, ref);
  }
  const token = await getGithubAuthToken(repoFullName, options);
  const headers = {
    Accept: 'application/vnd.github.raw+json',
    'User-Agent': 'ridgeline-worker',
  };
  if (token) headers.Authorization = `Bearer ${token}`;

  const apiUrl = `https://api.github.com/repos/${repoFullName}/contents/.ridgeline.json?ref=${encodeURIComponent(ref)}`;
  const res = await fetch(apiUrl, { headers });
  if (res.ok) {
    return JSON.parse(await res.text());
  }
  if (!token) {
    const rawUrl = `https://raw.githubusercontent.com/${repoFullName}/${encodeURIComponent(ref)}/.ridgeline.json`;
    const rawRes = await fetch(rawUrl, { headers: { 'User-Agent': 'ridgeline-worker' } });
    if (rawRes.ok) return JSON.parse(await rawRes.text());
  }
  throw new Error(`Unable to fetch .ridgeline.json from ${repoFullName}@${ref} (HTTP ${res.status})`);
}

export async function verifyManifestOnChain(manifest, options = {}) {
  const localHash = computeManifestHash(manifest).toLowerCase();
  let onChainHash;
  if (options.readManifestHash) {
    onChainHash = await options.readManifestHash(manifest.vaultAddress);
  } else {
    const rpcUrl = options.rpcUrl || process.env.BASE_RPC_URL || 'https://mainnet.base.org';
    const client = createPublicClient({ chain: base, transport: http(rpcUrl) });
    onChainHash = await client.readContract({
      address: manifest.vaultAddress,
      abi: OPS_VAULT_ABI,
      functionName: 'manifestHash',
    });
  }
  const normalizedOnChain = String(onChainHash || '').toLowerCase();
  if (normalizedOnChain !== localHash) {
    return {
      verified: false,
      error: `On-chain OpsVault.manifestHash() (${normalizedOnChain}) does not match .ridgeline.json (${localHash})`,
    };
  }
  return { verified: true, manifestHash: localHash };
}

export async function discoverVerifiedManifest(repoFullName, ref = 'main', options = {}) {
  const manifest = await fetchRepoManifest(repoFullName, ref, options);
  const schemaCheck = validateManifest(manifest);
  if (!schemaCheck.valid) {
    return { ok: false, error: `Invalid .ridgeline.json: ${schemaCheck.errors.join('; ')}` };
  }
  const chainCheck = await verifyManifestOnChain(manifest, options);
  if (!chainCheck.verified) {
    return { ok: false, error: chainCheck.error };
  }
  return { ok: true, manifest, manifestHash: chainCheck.manifestHash };
}
