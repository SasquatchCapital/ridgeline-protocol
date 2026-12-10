import { useState } from 'react';
import { useAccount, useChainId, useConnect, useDisconnect, useReadContract, useSwitchChain } from 'wagmi';
import { base } from 'wagmi/chains';
import { zeroAddress, type Address } from 'viem';
import { ABIS, BASE_CHAIN_ID, CONTRACTS } from './config/contracts';
import { IntakeWizardView } from './components/IntakeWizardView';
import { ReviewerOpsView } from './components/ReviewerOpsView';
import { ProgressSealView } from './components/ProgressSealView';
import type {
  AuditEvent, BuildPhase, BuildTask,
  RepoMode, TokenSourceMode, ViewMode, VisibilityMode,
} from './types/ridgeline';
import './App.css';

const shortAddr = (a?: string) => (a ? `${a.slice(0, 6)}…${a.slice(-4)}` : '—');

export default function App() {
  const { address, isConnected } = useAccount();
  const chainId = useChainId();
  const { connectors, connect } = useConnect();
  const { disconnect } = useDisconnect();
  const { switchChain } = useSwitchChain();

  const [currentView, setCurrentView] = useState<ViewMode>('intake');
  const [toastMsg, setToastMsg] = useState<string | null>(null);

  // Clean, placeholder-free state
  const [company, setCompany] = useState('');
  const [project, setProject] = useState('');
  const [summary, setSummary] = useState('');
  const [totalUsdc, setTotalUsdc] = useState<number>(0);
  const [totalTokens, setTotalTokens] = useState<number>(0);
  const [ticker, setTicker] = useState('');
  const [tokenSource, setTokenSource] = useState<TokenSourceMode>('timberline_auto');
  const [tokenAddr, setTokenAddr] = useState('');
  const [visibility, setVisibility] = useState<VisibilityMode>('public');
  const [targetMonth, setTargetMonth] = useState('January');
  const [targetDay, setTargetDay] = useState('1');
  const [targetYear, setTargetYear] = useState('2027');
  const [repoMode, setRepoMode] = useState<RepoMode>('existing');
  const [repoSlug, setRepoSlug] = useState('');
  const [discordWebhook, setDiscordWebhook] = useState('');

  const [phases, setPhases] = useState<BuildPhase[]>([
    {
      id: 1, name: '', scope: '', usdc: 0, tokens: 0, status: 'red',
      budgetOutcome: 'Targeted Budget', overrunDelta: 0, showScorecard: false,
    },
  ]);

  const [councilWallets, setCouncilWallets] = useState<string[]>(['', '', '']);
  const [ivpHolders, setIvpHolders] = useState<string[]>([]);
  const [tasks, setTasks] = useState<BuildTask[]>([]);
  const [projectShutdown, setProjectShutdown] = useState(false);
  const [amendedPlan, setAmendedPlan] = useState(false);
  const [auditLog, setAuditLog] = useState<AuditEvent[]>([]);

  // Modals & clean modal form inputs
  const [activeModal, setActiveModal] = useState<null | 'roster' | 'overrun' | 'addPhase' | 'deadline' | 'audit'>(null);
  const [pendingOverrunTaskIdx, setPendingOverrunTaskIdx] = useState<number | null>(null);

  const [orReason, setOrReason] = useState('');
  const [orSource, setOrSource] = useState('Founder Treasury Injection');
  const [orWallet, setOrWallet] = useState('');

  const [apName, setApName] = useState('');
  const [apSource, setApSource] = useState('Founder Treasury Injection');
  const [apScope, setApScope] = useState('');
  const [apUsdc, setApUsdc] = useState<number>(0);
  const [apWallet, setApWallet] = useState('');
  const [apReason, setApReason] = useState('');

  const [dlReason, setDlReason] = useState('');
  const [dlNextDate, setDlNextDate] = useState('');
  const [dlOverdraft, setDlOverdraft] = useState<'no' | 'yes'>('no');
  const [dlExtraUsdc, setDlExtraUsdc] = useState<number>(0);
  const [dlSource, setDlSource] = useState('');
  const [newIvpWallet, setNewIvpWallet] = useState('');

  // On-Chain Base Mainnet (8453) Telemetry & Token-Gate Checks
  const { data: vaultsData, refetch: refetchVaults } = useReadContract({
    address: CONTRACTS.opsVaultFactory,
    abi: ABIS.opsVaultFactory,
    functionName: 'totalVaultsDeployed',
    chainId: BASE_CHAIN_ID,
  });
  const totalVaults = Number((vaultsData as bigint | undefined) ?? 0n);

  const { data: vault1AddrData } = useReadContract({
    address: CONTRACTS.opsVaultFactory,
    abi: ABIS.opsVaultFactory,
    functionName: 'vaultById',
    args: [1n],
    chainId: BASE_CHAIN_ID,
    query: { enabled: totalVaults > 0 },
  });
  const vault1Addr = (vault1AddrData as Address | undefined) ?? zeroAddress;
  const hasVault1 = vault1Addr !== zeroAddress;

  const { data: isCouncilData } = useReadContract({
    address: vault1Addr,
    abi: ABIS.opsVault,
    functionName: 'isCouncilMember',
    args: [address ?? zeroAddress],
    chainId: BASE_CHAIN_ID,
    query: { enabled: hasVault1 && Boolean(address) },
  });

  const { data: sponsorData } = useReadContract({
    address: vault1Addr,
    abi: ABIS.opsVault,
    functionName: 'sponsor',
    chainId: BASE_CHAIN_ID,
    query: { enabled: hasVault1 },
  });

  const { data: hasPassData } = useReadContract({
    address: CONTRACTS.viewerPass,
    abi: ABIS.viewerPass,
    functionName: 'hasActivePass',
    args: [1n, address ?? zeroAddress],
    chainId: BASE_CHAIN_ID,
    query: { enabled: hasVault1 && Boolean(address) },
  });

  const { data: sealBalData } = useReadContract({
    address: CONTRACTS.progressSeal,
    abi: ABIS.progressSeal,
    functionName: 'balanceOf',
    args: [address ?? zeroAddress],
    chainId: BASE_CHAIN_ID,
    query: { enabled: Boolean(address) },
  });

  const wrongNetwork = isConnected && chainId !== BASE_CHAIN_ID;
  const hasCredential =
    isConnected &&
    !wrongNetwork &&
    hasVault1 &&
    (Boolean(isCouncilData) ||
      Boolean(address && sponsorData && (sponsorData as Address).toLowerCase() === address.toLowerCase()) ||
      Boolean(hasPassData) ||
      ((sealBalData as bigint | undefined) ?? 0n) > 0n);

  const targetDate = `${targetMonth} ${targetDay}, ${targetYear}`;

  const showToast = (msg: string) => {
    setToastMsg(msg);
    setTimeout(() => setToastMsg((curr) => (curr === msg ? null : curr)), 3800);
  };

  const appendAuditEvent = (ev: AuditEvent) => setAuditLog((prev) => [ev, ...prev]);

  const handleOpenAuditModal = () => {
    if (!hasCredential) {
      showToast('Connect an authorized Base (8453) wallet holding an IVP Pass, Progress Seal, or Council Key.');
      return;
    }
    setActiveModal('audit');
  };

  const handleDownloadAuditJson = () => {
    if (!hasCredential) return;
    const slug = (company || 'vault').toLowerCase().replace(/[^a-z0-9]+/g, '-');
    const payload = { protocol: 'Ridgeline', chainId: 8453, company, project, visibility, phases, tasks, auditLedger: auditLog };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `ridgeline-pull-audit-ledger-${slug}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div>
      <header className="topbar">
        <div className="brand-cluster">
          <div className="brand-mark">RL</div>
          <div className="brand-title">
            RIDGELINE{' '}
            <span
              className="live-pill"
              style={{
                color: 'var(--warn-amber)',
                borderColor: 'rgba(245, 158, 11, 0.45)',
                background: 'var(--warn-amber-dim)',
              }}
            >
              TESTING
            </span>
          </div>
          <span className="net-pill">Base Mainnet · 8453 · {totalVaults}/50 Genesis</span>
        </div>

        <div className="demo-switcher">
          <span className="demo-label">Workspace</span>
          <button type="button" className={`view-tab ${currentView === 'intake' ? 'active' : ''}`} onClick={() => setCurrentView('intake')}>
            1. Intake Wizard (Sponsor)
          </button>
          <button type="button" className={`view-tab ${currentView === 'ops' ? 'active' : ''}`} onClick={() => setCurrentView('ops')}>
            2. Core Reviewer Operations {hasCredential ? '' : '🔒'}
          </button>
          <button type="button" className={`view-tab ${currentView === 'seal' ? 'active' : ''}`} onClick={() => setCurrentView('seal')}>
            3. Ridgeline Progress Seal {hasCredential ? '' : '🔒'}
          </button>
        </div>

        <div className="top-actions">
          <button type="button" className="btn btn-sm" onClick={handleOpenAuditModal}>
            Pull Audit Ledger (.json) {hasCredential ? '' : '🔒'}
          </button>
          {!isConnected ? (
            connectors.slice(0, 1).map((c) => (
              <button key={c.uid} type="button" className="btn btn-sm btn-primary" onClick={() => connect({ connector: c })}>
                Connect Wallet
              </button>
            ))
          ) : wrongNetwork ? (
            <button type="button" className="btn btn-sm btn-amber" onClick={() => switchChain({ chainId: base.id })}>
              Switch to Base 8453
            </button>
          ) : (
            <button type="button" className="btn btn-sm" onClick={() => disconnect()}>
              {shortAddr(address)}
            </button>
          )}
        </div>
      </header>

      <section className="hero">
        <div className="hero-box">
          <div>
            <h1>RIDGELINE: <span>VERIFIABLE EXECUTION. A CLEAR PATH FORWARD.</span></h1>
            <p>
              Paired with <strong>Timberline ("Honest Birth")</strong> under <strong>Sasquatch Capital</strong>, Ridgeline enforces glass-box execution: zero custody of funds, upfront budget truth, phase-locked dual-asset escrow, and soulbound <span className="mono">ERC-5192</span> Proof-of-Work receipts.
            </p>
          </div>
          <div className="hero-badges">
            <span className="spec-badge">Non-Custodial · EIP-1167</span>
            <span className="spec-badge">Commit Guard: Always On</span>
            <span className="spec-badge">Zero Arbitration</span>
          </div>
        </div>

        {currentView === 'intake' && (
          <div className="intake-primer">
            <strong style={{ color: 'var(--text-primary)' }}>Quick Start Flow:</strong>
            <div className="primer-steps">
              <span className="primer-step"><span className="primer-num">1</span> Declare company, scope &amp; roadmap phases</span>
              <span className="primer-step"><span className="primer-num">2</span> Set council signers &amp; GitHub repo anchor</span>
              <span className="primer-step"><span className="primer-num">3</span> Seal Block 0 on Base 8453 &amp; commit <span className="mono">.ridgeline.json</span></span>
            </div>
            <a href="https://github.com/apps/ridgeline-protocol" target="_blank" rel="noreferrer" className="btn btn-sm" style={{ textDecoration: 'none' }}>
              GitHub App ↗
            </a>
          </div>
        )}
      </section>

      {currentView === 'intake' && (
        <IntakeWizardView
          company={company} setCompany={setCompany} project={project} setProject={setProject}
          summary={summary} setSummary={setSummary} totalUsdc={totalUsdc} setTotalUsdc={setTotalUsdc}
          totalTokens={totalTokens} setTotalTokens={setTotalTokens} ticker={ticker} setTicker={setTicker}
          tokenSource={tokenSource} setTokenSource={setTokenSource} tokenAddr={tokenAddr} setTokenAddr={setTokenAddr}
          visibility={visibility} setVisibility={setVisibility} targetMonth={targetMonth} setTargetMonth={setTargetMonth}
          targetDay={targetDay} setTargetDay={setTargetDay} targetYear={targetYear} setTargetYear={setTargetYear}
          phases={phases} setPhases={setPhases} councilWallets={councilWallets} setCouncilWallets={setCouncilWallets}
          repoMode={repoMode} setRepoMode={setRepoMode} repoSlug={repoSlug} setRepoSlug={setRepoSlug}
          discordWebhook={discordWebhook} setDiscordWebhook={setDiscordWebhook} totalVaults={totalVaults}
          onVaultLaunched={(tx) => {
            refetchVaults();
            appendAuditEvent({
              block: tx ? `Base Tx ${shortAddr(tx)}` : 'Block 0 (Sealed)',
              timestamp: new Date().toISOString(),
              event: 'OPSVAULT_MINTED_AND_BLOCK0_SEALED',
              actor: address || 'Sponsor Wallet',
              details: `Deployed ${company} Vault on Base 8453 and bound .ridgeline.json to ${repoSlug}.`,
            });
            showToast(`Block 0 Sealed! ${company} Vault deployed on Base Mainnet (8453).`);
            setCurrentView('ops');
          }}
          showToast={showToast}
        />
      )}

      {currentView === 'ops' && (
        <ReviewerOpsView
          company={company} ticker={ticker} repoSlug={repoSlug} targetDate={targetDate}
          councilWallets={councilWallets} phases={phases} setPhases={setPhases}
          tasks={tasks} setTasks={setTasks} projectShutdown={projectShutdown}
          onTriggerShutdown={() => {
            setProjectShutdown(true);
            appendAuditEvent({
              block: 'Base Mainnet (8453)', timestamp: new Date().toISOString(),
              event: 'FORMAL_PROJECT_SHUTDOWN_VOIDED', actor: address || 'Reviewer Council',
              details: 'Project formally voided. Uncompleted tasks halted (FUNDING REMOVED — HALT WORK). Settled Gate 2 payouts preserved; unspent escrow returned.',
            });
            showToast('FORMAL PROJECT SHUTDOWN: Uncompleted tasks halted; unspent escrow returned.');
          }}
          onOpenAddPhase={() => setActiveModal('addPhase')}
          onOpenDeadline={() => setActiveModal('deadline')}
          onOpenRoster={() => setActiveModal('roster')}
          onRequireOverrunModal={(idx) => { setPendingOverrunTaskIdx(idx); setActiveModal('overrun'); }}
          appendAuditEvent={appendAuditEvent}
          showToast={showToast}
          totalVaults={totalVaults}
        />
      )}

      {currentView === 'seal' && (
        <ProgressSealView
          company={company} project={project} ticker={ticker} repoSlug={repoSlug}
          visibility={visibility} amendedPlan={amendedPlan} phases={phases} tasks={tasks}
          totalVaults={totalVaults} onOpenAudit={handleOpenAuditModal}
        />
      )}

      {activeModal === 'roster' && (
        <div className="modal-backdrop">
          <div className="modal-card">
            <div className="card-header">
              <div className="card-title">Roster &amp; Soulbound Keys (ERC-5192)</div>
              <button type="button" className="btn btn-sm" onClick={() => setActiveModal(null)}>Close</button>
            </div>
            <div className="section-subhead" style={{ marginTop: 0 }}>Reviewer Council (Block 0 Signers)</div>
            {councilWallets.filter(Boolean).length === 0 ? (
              <div className="text-xs">No council wallets configured in current session.</div>
            ) : (
              councilWallets.filter(Boolean).map((w, i) => (
                <div key={i} className="vault-metric" style={{ marginBottom: 6 }}>
                  <span className="mono" style={{ fontSize: 12 }}>Council #{i + 1}: {w}</span>
                  <span className="badge badge-green">Council Key NFT (ERC-5192)</span>
                </div>
              ))
            )}
            <div className="section-subhead">Active Builders (Task Key NFTs — Step 1 of Two-Step Revocation)</div>
            {tasks.filter((t) => t.status !== 'settled' && t.mode === 'lead').length === 0 ? (
              <div className="text-xs">No active Designated Lead Task Key NFTs.</div>
            ) : (
              tasks.filter((t) => t.status !== 'settled' && t.mode === 'lead').map((t) => {
                const realIdx = tasks.indexOf(t);
                const quorumLabel = councilWallets.length === 1 ? 'Revoke NFT (1/1 + 24h Timelock)' : 'Revoke NFT (3/3 Unanimous)';
                return (
                  <div key={t.id} className="vault-metric" style={{ marginBottom: 6 }}>
                    <div>
                      <strong className="mono" style={{ fontSize: 12 }}>{t.leadHandle}</strong> · <span className="badge">{t.id}</span>
                      <div className="text-xs mono">{t.leadWallet}</div>
                    </div>
                    {t.nftRevoked ? (
                      <span className="badge badge-red">NFT Revoked · Rollover Ready</span>
                    ) : (
                      <button
                        type="button" className="btn btn-sm btn-danger"
                        onClick={() => {
                          setTasks((prev) => prev.map((item, i) => (i === realIdx ? { ...item, nftRevoked: true, status: 'revoked_pending_rollover' } : item)));
                          appendAuditEvent({
                            block: 'Base Mainnet (8453)', timestamp: new Date().toISOString(), event: 'TASK_KEY_NFT_REVOKED',
                            actor: address || 'Reviewer Council',
                            details: `Revoked Task Key NFT for ${t.leadHandle} on ${t.id}. Funds ($${t.usdc} USDC) locked for mandatory task rollover.`,
                          });
                          showToast(`Step 1 Complete: ${t.leadHandle}'s Task Key NFT revoked.`);
                        }}
                      >
                        {quorumLabel}
                      </button>
                    )}
                  </div>
                );
              })
            )}
            <div className="section-subhead">Stealth Observers (Soulbound IVP Passes)</div>
            <div className="flex-gap">
              <input type="text" className="mono" style={{ flex: 1 }} value={newIvpWallet} onChange={(e) => setNewIvpWallet(e.target.value)} placeholder="0xInvestorBaseWallet..." />
              <button
                type="button" className="btn btn-sm btn-primary"
                onClick={() => {
                  if (!newIvpWallet.trim().startsWith('0x') || newIvpWallet.trim().length < 10) {
                    showToast('Enter a valid Base 8453 investor wallet address.');
                    return;
                  }
                  setIvpHolders((prev) => [...prev, newIvpWallet.trim()]);
                  setNewIvpWallet('');
                  showToast('Investor wallet queued for Soulbound IVP Pass mint.');
                }}
              >
                Queue IVP Pass
              </button>
            </div>
            <div className="mt-8">
              {ivpHolders.map((w) => (
                <div key={w} className="vault-metric" style={{ marginBottom: 6 }}>
                  <span className="mono" style={{ fontSize: 12 }}>{w}</span>
                  <span className="badge">Soulbound IVP (ERC-5192)</span>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {activeModal === 'overrun' && pendingOverrunTaskIdx !== null && (
        <div className="modal-backdrop">
          <div className="modal-card">
            <div className="card-header">
              <div className="card-title" style={{ color: 'var(--warn-amber)' }}>Mandatory Budget Overrun Accountability Disclosure</div>
              <button type="button" className="btn btn-sm" onClick={() => setActiveModal(null)}>Cancel</button>
            </div>
            <div className="callout callout-amber" style={{ marginTop: 0 }}>
              <strong>Phase Isolation Firewall:</strong> An over-budget phase <strong>cannot</strong> pull funds reserved for later Block 0 phases. External top-up capital is required and will be logged immutably to the <strong>Pull Audit Ledger</strong>.
            </div>
            <div className="field mt-12">
              <label>Overrun Justification</label>
              <textarea rows={2} value={orReason} onChange={(e) => setOrReason(e.target.value)} placeholder="Explain why this phase exceeded its Block 0 estimate..." />
            </div>
            <div className="form-grid mt-12">
              <div className="field">
                <label>External Funding Source</label>
                <select value={orSource} onChange={(e) => setOrSource(e.target.value)}>
                  <option>Founder Treasury Injection</option>
                  <option>External Ecosystem Grant</option>
                  <option>Bridge Reserve Multisig</option>
                </select>
              </div>
              <div className="field">
                <label>Top-Up Seeding Wallet (0x...)</label>
                <input type="text" className="mono" value={orWallet} onChange={(e) => setOrWallet(e.target.value)} placeholder="0x..." />
              </div>
            </div>
            <div className="flex-between mt-16">
              <span className="text-xs">Requires Council Quorum · Flags Phase Scorecard "Over Budget"</span>
              <button
                type="button" className="btn btn-primary"
                onClick={() => {
                  if (!orReason.trim() || !orWallet.trim().startsWith('0x')) {
                    showToast('Enter both a written justification and a valid top-up wallet.');
                    return;
                  }
                  const t = tasks[pendingOverrunTaskIdx];
                  if (t) {
                    setPhases((prev) => prev.map((p) => (p.id === t.phaseId ? { ...p, usdc: p.usdc + t.overrunAmount, budgetOutcome: 'Over Budget', overrunDelta: p.overrunDelta + t.overrunAmount } : p)));
                    setTasks((prev) => prev.map((item, i) => (i === pendingOverrunTaskIdx ? { ...item, overrunFlag: false, status: 'active', provenanceNotes: 'Overrun Top-Up Seeded · GitHub Issue Opened' } : item)));
                    appendAuditEvent({
                      block: 'Base Mainnet (8453)', timestamp: new Date().toISOString(), event: 'PHASE_OVERRUN_APPROVED_EXTERNAL_TOPUP', actor: address || 'Reviewer Council',
                      details: `Phase ${t.phaseId} topped up by +$${t.overrunAmount} USDC from ${orSource} (${orWallet.trim()}). Reason: "${orReason.trim()}".`,
                    });
                    showToast(`Overrun top-up logged to Pull Audit Ledger & ${t.id} activated.`);
                  }
                  setOrReason('');
                  setActiveModal(null);
                }}
              >
                Approve Top-Up &amp; Log to Ledger
              </button>
            </div>
          </div>
        </div>
      )}

      {activeModal === 'addPhase' && (
        <div className="modal-backdrop">
          <div className="modal-card">
            <div className="card-header">
              <div className="card-title">Mid-Build Roadmap Amendment (+ Add Phase)</div>
              <button type="button" className="btn btn-sm" onClick={() => setActiveModal(null)}>Cancel</button>
            </div>
            <div className="form-grid">
              <div className="field">
                <label>New Phase Name</label>
                <input type="text" value={apName} onChange={(e) => setApName(e.target.value)} placeholder="Enter new phase title" />
              </div>
              <div className="field">
                <label>External Funding Source</label>
                <select value={apSource} onChange={(e) => setApSource(e.target.value)}>
                  <option>Founder Treasury Injection</option>
                  <option>Strategic Partner Co-Seed</option>
                  <option>Grant Expansion Tranche</option>
                </select>
              </div>
              <div className="field full">
                <label>Scope &amp; Deliverables</label>
                <input type="text" value={apScope} onChange={(e) => setApScope(e.target.value)} placeholder="Enter phase deliverables and acceptance criteria" />
              </div>
              <div className="field">
                <label>New Phase USDC Allocation</label>
                <input type="number" value={apUsdc || ''} min={100} placeholder="0" onChange={(e) => setApUsdc(Number(e.target.value || 0))} />
              </div>
              <div className="field">
                <label>Injecting Wallet Address (0x...)</label>
                <input type="text" className="mono" value={apWallet} onChange={(e) => setApWallet(e.target.value)} placeholder="0x..." />
              </div>
              <div className="field full">
                <label>Written Justification (Logged Permanently to Pull Audit Ledger)</label>
                <textarea rows={2} value={apReason} onChange={(e) => setApReason(e.target.value)} placeholder="Explain why this phase is being added mid-build..." />
              </div>
            </div>
            <div className="flex-between mt-16">
              <span className="text-xs">Stamps Seal with "Amended Plan" while preserving Block 0 baseline.</span>
              <button
                type="button" className="btn btn-primary"
                onClick={() => {
                  if (!apName.trim() || !apReason.trim() || !apWallet.trim().startsWith('0x')) {
                    showToast('Phase Name, Injecting Wallet, and Written Justification are required.');
                    return;
                  }
                  const nextId = phases.length + 1;
                  setPhases((prev) => [...prev, { id: nextId, name: apName.trim(), scope: apScope.trim(), usdc: apUsdc, tokens: 0, status: 'amber', budgetOutcome: 'Targeted Budget', overrunDelta: 0, showScorecard: false }]);
                  setAmendedPlan(true);
                  appendAuditEvent({
                    block: 'Base Mainnet (8453)', timestamp: new Date().toISOString(), event: 'MID_BUILD_PHASE_ADDED', actor: address || 'Reviewer Council',
                    details: `Added ${apName.trim()} (+$${apUsdc} USDC) funded externally via ${apSource} (${apWallet.trim()}). Justification: "${apReason.trim()}".`,
                  });
                  setApName(''); setApScope(''); setApReason(''); setApUsdc(0); setActiveModal(null);
                  showToast(`${apName.trim()} appended & logged to Pull Audit Ledger.`);
                }}
              >
                Approve &amp; Append Phase
              </button>
            </div>
          </div>
        </div>
      )}

      {activeModal === 'deadline' && (
        <div className="modal-backdrop">
          <div className="modal-card">
            <div className="card-header">
              <div className="card-title" style={{ color: 'var(--warn-amber)' }}>Target Completion Date Extension Disclosure</div>
              <button type="button" className="btn btn-sm" onClick={() => setActiveModal(null)}>Cancel</button>
            </div>
            <div className="field">
              <label>Reason for Schedule Extension</label>
              <textarea rows={2} value={dlReason} onChange={(e) => setDlReason(e.target.value)} placeholder="Explain why build phases remain open past the declared Target Date..." />
            </div>
            <div className="form-grid mt-12">
              <div className="field">
                <label>Next Target Completion Date</label>
                <input type="text" value={dlNextDate} onChange={(e) => setDlNextDate(e.target.value)} placeholder="Month Day, Year" />
              </div>
              <div className="field">
                <label>Will Extra Runtime Overdraft the Budget?</label>
                <select value={dlOverdraft} onChange={(e) => setDlOverdraft(e.target.value as 'no' | 'yes')}>
                  <option value="no">No — Existing Seeded Escrow Covers Remaining Work</option>
                  <option value="yes">Yes — Requires External Budget Top-Up</option>
                </select>
              </div>
            </div>
            {dlOverdraft === 'yes' && (
              <div className="form-grid mt-12">
                <div className="field">
                  <label>Additional External USDC Top-Up</label>
                  <input type="number" value={dlExtraUsdc || ''} min={100} placeholder="0" onChange={(e) => setDlExtraUsdc(Number(e.target.value || 0))} />
                </div>
                <div className="field">
                  <label>External Funding Source &amp; Wallet</label>
                  <input type="text" value={dlSource} onChange={(e) => setDlSource(e.target.value)} placeholder="Source & 0x wallet" />
                </div>
              </div>
            )}
            <div className="flex-between mt-16">
              <span className="text-xs">Requires Council Review · Logged permanently to Pull Audit Ledger</span>
              <button
                type="button" className="btn btn-primary"
                onClick={() => {
                  if (!dlReason.trim() || !dlNextDate.trim()) { showToast('Enter both a delay explanation and a new Target Completion Date.'); return; }
                  let extraNote = 'No budget overdraft.';
                  if (dlOverdraft === 'yes') {
                    setPhases((prev) => prev.map((p, i) => (i === 0 ? { ...p, usdc: p.usdc + dlExtraUsdc, budgetOutcome: 'Over Budget', overrunDelta: p.overrunDelta + dlExtraUsdc } : p)));
                    extraNote = `Budget overdraft +$${dlExtraUsdc} USDC funded via ${dlSource}.`;
                  }
                  setAmendedPlan(true);
                  appendAuditEvent({
                    block: 'Base Mainnet (8453)', timestamp: new Date().toISOString(), event: 'TARGET_DATE_OVERRUN_AMENDED', actor: address || 'Reviewer Council',
                    details: `Extended Target Date to ${dlNextDate.trim()}. Reason: "${dlReason.trim()}". ${extraNote}`,
                  });
                  setDlReason(''); setDlNextDate(''); setActiveModal(null);
                  showToast('Target Date amendment approved & permanently logged.');
                }}
              >
                Approve Extension &amp; Log
              </button>
            </div>
          </div>
        </div>
      )}

      {activeModal === 'audit' && hasCredential && (
        <div className="modal-backdrop">
          <div className="modal-card" style={{ maxWidth: 780 }}>
            <div className="card-header">
              <div className="card-title">Pull Audit Ledger — Immutable Event Log</div>
              <div className="flex-gap">
                <button type="button" className="btn btn-sm btn-primary" onClick={handleDownloadAuditJson}>Download .json</button>
                <button type="button" className="btn btn-sm" onClick={() => setActiveModal(null)}>Close</button>
              </div>
            </div>
            {auditLog.length === 0 ? (
              <div className="text-xs">No audit events recorded in current session.</div>
            ) : (
              auditLog.map((e, idx) => (
                <div key={idx} className="callout" style={{ marginBottom: 8 }}>
                  <div className="flex-between">
                    <strong className="mono" style={{ color: 'var(--accent-teal)' }}>{e.event}</strong>
                    <span className="badge mono">{e.block}</span>
                  </div>
                  <div className="text-xs mt-8">{e.details}</div>
                  <div className="text-xs mono mt-8" style={{ color: 'var(--text-muted)' }}>{e.timestamp} · Actor: {e.actor}</div>
                </div>
              ))
            )}
          </div>
        </div>
      )}

      {toastMsg && <div className="toast">{toastMsg}</div>}

      <footer className="contract-footer">
        <a href={`https://basescan.org/address/${CONTRACTS.opsVaultFactory}`} target="_blank" rel="noreferrer">OpsVaultFactory: {shortAddr(CONTRACTS.opsVaultFactory)} ↗</a>
        <a href={`https://basescan.org/address/${CONTRACTS.opsVaultImpl}`} target="_blank" rel="noreferrer">OpsVault Impl: {shortAddr(CONTRACTS.opsVaultImpl)} ↗</a>
        <a href={`https://basescan.org/address/${CONTRACTS.progressSeal}`} target="_blank" rel="noreferrer">ProgressSeal (ERC-5192): {shortAddr(CONTRACTS.progressSeal)} ↗</a>
        <a href={`https://basescan.org/address/${CONTRACTS.viewerPass}`} target="_blank" rel="noreferrer">ViewerPass (IVP): {shortAddr(CONTRACTS.viewerPass)} ↗</a>
      </footer>
    </div>
  );
}
