import { useState } from 'react';
import { useAccount, useChainId, useConnect, useReadContract, useSwitchChain } from 'wagmi';
import { base } from 'wagmi/chains';
import { zeroAddress, type Address } from 'viem';
import { ABIS, BASE_CHAIN_ID, CONTRACTS } from '../config/contracts';
import type { BuildPhase, BuildTask, VisibilityMode } from '../types/ridgeline';

interface ProgressSealProps {
  company: string;
  project: string;
  ticker: string;
  repoSlug: string;
  visibility: VisibilityMode;
  amendedPlan: boolean;
  phases: BuildPhase[];
  tasks: BuildTask[];
  totalVaults: number;
  onOpenAudit: () => void;
}

export function ProgressSealView(props: ProgressSealProps) {
  const {
    company, project, ticker, repoSlug, visibility,
    amendedPlan, phases, tasks, totalVaults, onOpenAudit,
  } = props;

  const { address, isConnected } = useAccount();
  const chainId = useChainId();
  const { connectors, connect } = useConnect();
  const { switchChain } = useSwitchChain();

  const [selectedVaultId, setSelectedVaultId] = useState<number>(1);
  const effectiveVaultId = totalVaults > 0 ? Math.min(Math.max(1, selectedVaultId), totalVaults) : 0;

  const { data: vaultAddrData } = useReadContract({
    address: CONTRACTS.opsVaultFactory,
    abi: ABIS.opsVaultFactory,
    functionName: 'vaultById',
    args: [BigInt(effectiveVaultId || 1)],
    chainId: BASE_CHAIN_ID,
    query: { enabled: effectiveVaultId > 0 },
  });
  const onChainVaultAddr = (vaultAddrData as Address | undefined) ?? zeroAddress;
  const hasResolvedVault = onChainVaultAddr !== zeroAddress;

  const { data: onChainStealthData } = useReadContract({
    address: onChainVaultAddr,
    abi: ABIS.opsVault,
    functionName: 'isStealth',
    chainId: BASE_CHAIN_ID,
    query: { enabled: hasResolvedVault },
  });

  const { data: isShutdownData } = useReadContract({
    address: onChainVaultAddr,
    abi: ABIS.opsVault,
    functionName: 'isShutdown',
    chainId: BASE_CHAIN_ID,
    query: { enabled: hasResolvedVault },
  });

  const { data: isCouncilData } = useReadContract({
    address: onChainVaultAddr,
    abi: ABIS.opsVault,
    functionName: 'isCouncilMember',
    args: [address ?? zeroAddress],
    chainId: BASE_CHAIN_ID,
    query: { enabled: hasResolvedVault && Boolean(address) },
  });

  const { data: sponsorData } = useReadContract({
    address: onChainVaultAddr,
    abi: ABIS.opsVault,
    functionName: 'sponsor',
    chainId: BASE_CHAIN_ID,
    query: { enabled: hasResolvedVault },
  });

  const { data: hasActivePassData } = useReadContract({
    address: CONTRACTS.viewerPass,
    abi: ABIS.viewerPass,
    functionName: 'hasActivePass',
    args: [BigInt(effectiveVaultId || 1), address ?? zeroAddress],
    chainId: BASE_CHAIN_ID,
    query: { enabled: effectiveVaultId > 0 && Boolean(address) },
  });

  const { data: sealBalData } = useReadContract({
    address: CONTRACTS.progressSeal,
    abi: ABIS.progressSeal,
    functionName: 'balanceOf',
    args: [address ?? zeroAddress],
    chainId: BASE_CHAIN_ID,
    query: { enabled: Boolean(address) },
  });

  const { data: totalSealsData } = useReadContract({
    address: CONTRACTS.progressSeal,
    abi: ABIS.progressSeal,
    functionName: 'totalSealsMinted',
    chainId: BASE_CHAIN_ID,
  });

  const hasIvpPass = Boolean(hasActivePassData);
  const hasSealReceipt = ((sealBalData as bigint | undefined) ?? 0n) > 0n;
  const isCouncil = Boolean(isCouncilData);
  const isSponsor = Boolean(address && sponsorData && (sponsorData as Address).toLowerCase() === address.toLowerCase());
  const isAuthorized =
    isConnected &&
    chainId === BASE_CHAIN_ID &&
    hasResolvedVault &&
    (hasIvpPass || hasSealReceipt || isCouncil || isSponsor);

  if (!isAuthorized) {
    return (
      <main className="container">
        <div className="card" style={{ textAlign: 'center', padding: '44px 24px', maxWidth: 680, margin: '0 auto' }}>
          <div className="badge badge-amber" style={{ marginBottom: 12 }}>
            TOKEN-GATED // SOULBOUND ERC-5192 CREDENTIAL REQUIRED
          </div>
          <h2 style={{ fontSize: 18, marginBottom: 8 }}>Ridgeline Progress Seal Locked</h2>
          <p className="text-xs" style={{ maxWidth: 520, margin: '0 auto 16px' }}>
            Viewing the canonical Progress Seal requires a connected Base Mainnet (<span className="mono">8453</span>) wallet holding an active{' '}
            <strong>Soulbound IVP Pass</strong> (<span className="mono">RidgelineViewerPass</span>),{' '}
            <strong>Proof-of-Work Seal</strong> (<span className="mono">RidgelineProgressSeal</span>),{' '}
            <strong>Council Key</strong>, or <strong>Sponsor</strong> authority on a deployed OpsVault.
          </p>

          {totalVaults > 0 && (
            <div className="flex-gap" style={{ justifyContent: 'center', marginBottom: 16 }}>
              <label className="text-xs mono">Target Vault ID (1–{totalVaults}):</label>
              <input
                type="number"
                min={1}
                max={totalVaults}
                value={effectiveVaultId}
                onChange={(e) => setSelectedVaultId(Number(e.target.value || 1))}
                style={{ width: 90, textAlign: 'center' }}
                className="mono"
              />
            </div>
          )}

          {!isConnected ? (
            connectors.slice(0, 1).map((c) => (
              <button key={c.uid} type="button" className="btn btn-primary" onClick={() => connect({ connector: c })}>
                Connect Base Wallet
              </button>
            ))
          ) : chainId !== BASE_CHAIN_ID ? (
            <button type="button" className="btn btn-amber" onClick={() => switchChain({ chainId: base.id })}>
              Switch to Base Mainnet (8453)
            </button>
          ) : totalVaults === 0 ? (
            <div className="callout callout-amber" style={{ maxWidth: 480, margin: '0 auto' }}>
              No OpsVaults are deployed on Base Mainnet (8453) yet. Initialize Block 0 in the Sponsor Intake Wizard first.
            </div>
          ) : (
            <div className="callout callout-red" style={{ maxWidth: 520, margin: '0 auto' }}>
              Wallet <span className="mono">{address}</span> holds no active IVP Pass, Progress Seal, Council Key, or Sponsor role for Vault #{effectiveVaultId} (<span className="mono">{onChainVaultAddr}</span>).
            </div>
          )}
        </div>
      </main>
    );
  }

  const displayTicker = ticker.trim() || 'TOKEN';
  const isStealth = hasResolvedVault ? Boolean(onChainStealthData) : visibility === 'stealth';
  const isShutdown = Boolean(isShutdownData);
  const totalNetworkSeals = Number((totalSealsData as bigint | undefined) ?? 0n);

  const declaredUsdc = phases.reduce((a, p) => a + p.usdc, 0);
  const declaredTok = phases.reduce((a, p) => a + p.tokens, 0);
  const seededPhases = phases.filter((p) => p.status === 'amber' || p.status === 'green');
  const activeSeededUsdc = seededPhases.reduce((a, p) => a + p.usdc, 0);
  const activeSeededTok = seededPhases.reduce((a, p) => a + p.tokens, 0);
  const settledTasks = tasks.filter((t) => t.status === 'settled');
  const settledUsdc = settledTasks.reduce((a, t) => a + t.usdc, 0);
  const settledTok = settledTasks.reduce((a, t) => a + t.tokens, 0);

  return (
    <main className="container">
      <div className="card">
        <div className="card-header">
          <div>
            <div className="flex-gap">
              <span className="badge badge-green">CANONICAL RIDGELINE PROGRESS SEAL</span>
              <span className="badge mono">Vault #{effectiveVaultId}</span>
              <span className="badge mono">
                {isShutdown ? 'VOIDED / SHUTDOWN' : amendedPlan ? 'Amended Plan (Block 0 + Amendments)' : 'Original Block 0 Plan'}
              </span>
              <span className="badge mono">
                {isStealth ? 'Stealth Mode (ERC-5192 Verified)' : 'Public Mode (Token Verified)'}
              </span>
            </div>
            <h2 style={{ fontSize: 19, marginTop: 8 }}>
              {company && project
                ? `${company} — ${project}`
                : company || project || `OpsVault #${effectiveVaultId} (${onChainVaultAddr.slice(0, 10)}…${onChainVaultAddr.slice(-6)})`}
            </h2>
          </div>

          <div className="flex-gap">
            {totalVaults > 1 && (
              <select
                value={effectiveVaultId}
                onChange={(e) => setSelectedVaultId(Number(e.target.value))}
                style={{ padding: '5px 8px', fontSize: 11 }}
                className="mono"
              >
                {Array.from({ length: totalVaults }, (_, i) => i + 1).map((id) => (
                  <option key={id} value={id}>Vault #{id}</option>
                ))}
              </select>
            )}
            <button type="button" className="btn btn-sm" onClick={onOpenAudit}>
              Inspect Pull Audit Ledger
            </button>
          </div>
        </div>

        <div className="form-grid-3">
          <div className="vault-metric top">
            <span className="vm-label">Settled Proof-of-Work Payouts</span>
            <span className="vm-val">
              ${settledUsdc.toLocaleString()} USDC · {settledTok.toLocaleString()} {displayTicker}
            </span>
          </div>
          <div className="vault-metric mid">
            <span className="vm-label">Active Escrow Seeded</span>
            <span className="vm-val">
              ${Math.max(0, activeSeededUsdc - settledUsdc).toLocaleString()} USDC ·{' '}
              {Math.max(0, activeSeededTok - settledTok).toLocaleString()} {displayTicker}
            </span>
          </div>
          <div className="vault-metric bot">
            <span className="vm-label">Total Declared Budget</span>
            <span className="vm-val">
              ${declaredUsdc.toLocaleString()} USDC · {declaredTok.toLocaleString()} {displayTicker}
            </span>
          </div>
        </div>

        <div className="section-subhead">Phase Execution &amp; Budget Scorecards</div>
        <div className="form-grid">
          {phases.map((p) => {
            const lightClass =
              p.status === 'green' ? 'light-green' : p.status === 'amber' ? 'light-amber' : 'light-red';
            return (
              <div key={p.id} className="callout" style={{ marginTop: 0 }}>
                <div className="flex-between">
                  <strong>Phase {p.id}{p.name ? `: ${p.name}` : ''}</strong>
                  <div className="flex-gap">
                    {p.status === 'green' && <span className="scorecard-pill">{p.budgetOutcome}</span>}
                    <span className={`traffic-light ${lightClass}`} />
                  </div>
                </div>
                <div className="text-xs mt-8">{p.scope || 'No phase scope declared in current session'}</div>
                <div className="text-xs mono mt-8">
                  Budget: ${p.usdc.toLocaleString()} USDC + {p.tokens.toLocaleString()} {displayTicker}
                </div>
              </div>
            );
          })}
        </div>

        <div className="section-subhead">Cryptographic Anchors &amp; Verified ERC-5192 Receipts</div>
        <div className="callout mono" style={{ fontSize: 11.5, lineHeight: 1.7 }}>
          <div>
            <strong>Chain:</strong> Base Mainnet (8453) · <strong>OpsVault Clone:</strong> {onChainVaultAddr}
          </div>
          <div>
            <strong>GitHub Block 0 Anchor:</strong> {repoSlug || 'Anchored on-chain via repoHash'}
          </div>
          <div>
            <strong>Commit Provenance Guard:</strong> ALWAYS ON (GPG/SSH Signatures Enforced)
          </div>
          <div>
            <strong>Network ERC-5192 Proof-of-Work Seals Minted:</strong> {totalNetworkSeals}
          </div>
        </div>
      </div>
    </main>
  );
}
