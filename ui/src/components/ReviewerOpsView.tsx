import { useEffect, useState } from 'react';
import { useAccount, useChainId, useConnect, useReadContract, useSwitchChain } from 'wagmi';
import { base } from 'wagmi/chains';
import { zeroAddress, type Address } from 'viem';
import { ABIS, BASE_CHAIN_ID, CONTRACTS } from '../config/contracts';
import type { AuditEvent, BuildPhase, BuildTask } from '../types/ridgeline';

const LEDGER_API_BASE = 'https://ridgeline-hook.sasquatchcapital.solutions';

interface ReviewerOpsProps {
  company: string;
  ticker: string;
  repoSlug: string;
  targetDate: string;
  councilWallets: string[];
  phases: BuildPhase[];
  setPhases: React.Dispatch<React.SetStateAction<BuildPhase[]>>;
  tasks: BuildTask[];
  setTasks: React.Dispatch<React.SetStateAction<BuildTask[]>>;
  projectShutdown: boolean;
  onTriggerShutdown: () => void;
  onOpenAddPhase: () => void;
  onOpenDeadline: () => void;
  onOpenRoster: () => void;
  onRequireOverrunModal: (taskIdx: number) => void;
  appendAuditEvent: (ev: AuditEvent) => void;
  showToast: (msg: string) => void;
  totalVaults: number;
}

export function ReviewerOpsView(props: ReviewerOpsProps) {
  const {
    company, ticker, repoSlug, targetDate, councilWallets,
    phases, setPhases, tasks, setTasks,
    projectShutdown, onTriggerShutdown, onOpenAddPhase,
    onOpenDeadline, onOpenRoster, onRequireOverrunModal,
    appendAuditEvent, showToast, totalVaults,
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

  const { data: onChainCouncilData } = useReadContract({
    address: onChainVaultAddr,
    abi: ABIS.opsVault,
    functionName: 'getCouncil',
    chainId: BASE_CHAIN_ID,
    query: { enabled: hasResolvedVault },
  });

  const isCouncil = Boolean(isCouncilData);
  const isSponsor = Boolean(address && sponsorData && (sponsorData as Address).toLowerCase() === address.toLowerCase());
  const isAuthorized = isConnected && chainId === BASE_CHAIN_ID && hasResolvedVault && (isCouncil || isSponsor);
  const onChainCouncil = (onChainCouncilData as Address[] | undefined) ?? [];

  const [tcTitle, setTcTitle] = useState('');
  const [tcPhaseId, setTcPhaseId] = useState<number>(phases[0]?.id ?? 1);
  const [tcScope, setTcScope] = useState('');
  const [tcUsdc, setTcUsdc] = useState<number>(0);
  const [tcTokens, setTcTokens] = useState<number>(0);
  const [overrunCommitted, setOverrunCommitted] = useState(false);

  const [recipientMode, setRecipientMode] = useState<'lead' | 'public'>('lead');
  const [hasSecondLead, setHasSecondLead] = useState(false);
  const [lead1Wallet, setLead1Wallet] = useState('');
  const [lead1Gh, setLead1Gh] = useState('');
  const [lead1Split, setLead1Split] = useState(100);
  const [lead2Wallet, setLead2Wallet] = useState('');
  const [lead2Gh, setLead2Gh] = useState('');
  const [lead2Split, setLead2Split] = useState(50);

  const [rolloverLocked, setRolloverLocked] = useState(false);
  const [openDrawers, setOpenDrawers] = useState<Record<number, boolean>>({});
  const [liveLedgerCount, setLiveLedgerCount] = useState<number | null>(null);

  useEffect(() => {
    const clean = repoSlug.trim().replace(/^https?:\/\/github\.com\//i, '').replace(/\.git$/, '');
    const parts = clean.split('/');
    if (parts.length !== 2) return;
    fetch(`${LEDGER_API_BASE}/ledger/${encodeURIComponent(parts[0])}/${encodeURIComponent(parts[1])}`)
      .then((r) => r.json())
      .then((j) => {
        if (j?.ok && Array.isArray(j.ledger?.entries)) {
          setLiveLedgerCount(j.ledger.entries.length);
        }
      })
      .catch(() => {});
  }, [repoSlug]);

  if (!isAuthorized) {
    return (
      <main className="container">
        <div className="card" style={{ textAlign: 'center', padding: '44px 24px', maxWidth: 680, margin: '0 auto' }}>
          <div className="badge badge-amber" style={{ marginBottom: 12 }}>
            RESTRICTED // SOULBOUND COUNCIL KEY OR SPONSOR WALLET REQUIRED
          </div>
          <h2 style={{ fontSize: 18, marginBottom: 8 }}>Core Reviewer Operations Locked</h2>
          <p className="text-xs" style={{ maxWidth: 520, margin: '0 auto 16px' }}>
            Access to the Reviewer Console is restricted on-chain to wallets holding a{' '}
            <strong>Soulbound Council Key</strong> (<span className="mono">isCouncilMember</span>) or{' '}
            <strong>Sponsor</strong> authority on a deployed Base Mainnet (<span className="mono">8453</span>) OpsVault.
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
                Connect Authorized Base Wallet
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
            <div className="callout callout-red" style={{ maxWidth: 500, margin: '0 auto' }}>
              Connected wallet <span className="mono">{address}</span> is not a Council Key holder or Sponsor on Vault #{effectiveVaultId} (<span className="mono">{onChainVaultAddr}</span>).
            </div>
          )}
        </div>
      </main>
    );
  }

  const displayTicker = ticker.trim() || 'TOKEN';
  const activeCouncil = onChainCouncil.length > 0 ? onChainCouncil : councilWallets;
  const declaredUsdc = phases.reduce((a, p) => a + p.usdc, 0);
  const declaredTok = phases.reduce((a, p) => a + p.tokens, 0);
  const seededPhases = phases.filter((p) => p.status === 'amber' || p.status === 'green');
  const activeSeededUsdc = seededPhases.reduce((a, p) => a + p.usdc, 0);
  const activeSeededTok = seededPhases.reduce((a, p) => a + p.tokens, 0);
  const settledTasks = tasks.filter((t) => t.status === 'settled');
  const settledUsdc = settledTasks.reduce((a, t) => a + t.usdc, 0);
  const settledTok = settledTasks.reduce((a, t) => a + t.tokens, 0);

  const getAvailablePhaseEscrow = (phaseId: number) => {
    const phase = phases.find((p) => p.id === phaseId);
    if (!phase || phase.status === 'red') return 0;
    const committed = tasks
      .filter((t) => t.phaseId === phaseId && t.status !== 'settled')
      .reduce((a, t) => a + t.usdc, 0);
    return Math.max(0, phase.usdc - committed);
  };

  const availEscrow = getAvailablePhaseEscrow(tcPhaseId);
  const overrunDelta = tcUsdc > availEscrow && !rolloverLocked ? tcUsdc - availEscrow : 0;

  const handleSeedPhase = (idx: number) => {
    const p = phases[idx];
    if (!p) return;
    setPhases((prev) => prev.map((item, i) => (i === idx ? { ...item, status: 'amber' } : item)));
    appendAuditEvent({
      block: 'Base Mainnet (8453)',
      timestamp: new Date().toISOString(),
      event: 'PHASE_ESCROW_SEEDED',
      actor: address || 'Sponsor Wallet',
      details: `Seeded ${p.name || `Phase ${p.id}`} with $${p.usdc.toLocaleString()} USDC + ${p.tokens.toLocaleString()} ${displayTicker}.`,
    });
    showToast(`Phase ${p.id} funded and active (Amber Light).`);
  };

  const handleProposeTask = () => {
    if (projectShutdown) {
      showToast('Project is shut down. Task creation disabled.');
      return;
    }
    if (!tcTitle.trim() || !tcScope.trim() || tcUsdc <= 0) {
      showToast('Enter Task Title, Deliverable Scope, and a USDC bounty.');
      return;
    }
    const isOverrun = overrunDelta > 0;
    if (isOverrun && !overrunCommitted) {
      showToast('Click "Yes, Commit Overrun" on the warning banner before staging this task.');
      return;
    }
    if (recipientMode === 'lead' && (!lead1Wallet.trim().startsWith('0x') || !lead1Gh.trim())) {
      showToast('Enter Lead #1 Base wallet address and GitHub handle.');
      return;
    }

    const nextIdx = tasks.length + 1;
    const isPublic = recipientMode === 'public';

    if (!isPublic && hasSecondLead) {
      const s1 = lead1Split / 100;
      const slice1 = Math.round(tcUsdc * s1);
      const tok1 = Math.round(tcTokens * s1);
      setTasks((prev) => [
        ...prev,
        {
          id: `#${nextIdx}A`, phaseId: tcPhaseId, title: `${tcTitle.trim()} (Co-Lead A)`,
          scope: tcScope.trim(), usdc: slice1, tokens: tok1, mode: 'lead',
          leadHandle: lead1Gh.trim(), leadWallet: lead1Wallet.trim(),
          nftRevoked: false, status: 'pending_gate1', overrunFlag: isOverrun,
          overrunAmount: isOverrun ? overrunDelta : 0, provenanceClean: true,
          provenanceNotes: 'Awaiting Gate 1 Key Mint & PR', subtasks: [],
        },
        {
          id: `#${nextIdx}B`, phaseId: tcPhaseId, title: `${tcTitle.trim()} (Co-Lead B)`,
          scope: tcScope.trim(), usdc: tcUsdc - slice1, tokens: tcTokens - tok1, mode: 'lead',
          leadHandle: lead2Gh.trim(), leadWallet: lead2Wallet.trim(),
          nftRevoked: false, status: 'pending_gate1', overrunFlag: false,
          overrunAmount: 0, provenanceClean: true,
          provenanceNotes: 'Awaiting Gate 1 Key Mint & PR', subtasks: [],
        },
      ]);
    } else {
      setTasks((prev) => [
        ...prev,
        {
          id: `#${nextIdx}`, phaseId: tcPhaseId, title: tcTitle.trim(), scope: tcScope.trim(),
          usdc: tcUsdc, tokens: tcTokens, mode: isPublic ? 'public' : 'lead',
          leadHandle: isPublic ? 'OPEN BOUNTY (Unclaimed)' : lead1Gh.trim(),
          leadWallet: isPublic ? 'Permissionless /ridgeline claim' : lead1Wallet.trim(),
          nftRevoked: false, status: 'pending_gate1', overrunFlag: isOverrun,
          overrunAmount: isOverrun ? overrunDelta : 0, provenanceClean: true,
          provenanceNotes: 'Awaiting Gate 1 Key Mint & PR', subtasks: [],
        },
      ]);
    }

    setRolloverLocked(false);
    setTcTitle('');
    setTcScope('');
    setTcUsdc(0);
    setTcTokens(0);
    setOverrunCommitted(false);
    showToast('Task staged for Council Gate 1 approval.');
  };

  const handleApproveGate1 = (idx: number) => {
    const t = tasks[idx];
    if (!t) return;
    if (t.overrunFlag) {
      onRequireOverrunModal(idx);
      return;
    }
    setTasks((prev) =>
      prev.map((item, i) =>
        i === idx ? { ...item, status: 'active', provenanceNotes: 'GitHub Issue Opened · Task Key NFT Minted' } : item
      )
    );
    appendAuditEvent({
      block: 'Base Mainnet (8453)',
      timestamp: new Date().toISOString(),
      event: 'TASK_GATE1_APPROVED_KEY_MINTED',
      actor: address || 'Reviewer Council',
      details: `Approved ${t.id} ($${t.usdc} USDC), minted Task Key NFT to ${t.leadHandle}, and opened linked GitHub Issue.`,
    });
    showToast(`Gate 1 Approved for ${t.id}.`);
  };

  const handleApproveGate2Settle = (idx: number) => {
    const t = tasks[idx];
    if (!t) return;
    const updatedTasks = tasks.map((item, i) =>
      i === idx
        ? { ...item, status: 'settled' as const, provenanceNotes: 'Gate 2 Settled · 100% Bounty Paid · Converted to ERC-5192 Receipt' }
        : item
    );
    setTasks(updatedTasks);

    const phaseTasks = updatedTasks.filter((x) => x.phaseId === t.phaseId);
    if (phaseTasks.length > 0 && phaseTasks.every((x) => x.status === 'settled')) {
      setPhases((prev) => prev.map((p) => (p.id === t.phaseId ? { ...p, status: 'green', showScorecard: true } : p)));
    }

    appendAuditEvent({
      block: 'Base Mainnet (8453)',
      timestamp: new Date().toISOString(),
      event: 'GATE2_PROOF_OF_WORK_SETTLED',
      actor: address || 'Reviewer Council',
      details: `Released 100% bounty ($${t.usdc} USDC + ${t.tokens} ${displayTicker}) on ${t.id} to ${t.leadHandle} and sealed ERC-5192 receipt.`,
    });
    showToast('Gate 2 Settled! 100% bounty released & Phase Scorecard updated.');
  };

  const handleRolloverRevokedTask = (idx: number) => {
    const t = tasks[idx];
    if (!t) return;
    setRolloverLocked(true);
    setTcPhaseId(t.phaseId);
    setTcTitle(`${t.title} (Replacement)`);
    setTcScope(t.scope);
    setTcUsdc(t.usdc);
    setTcTokens(t.tokens);
    setTasks((prev) => prev.filter((_, i) => i !== idx));
    showToast('Locked bounty & scope loaded into Task Creator. Assign a new recipient.');
  };

  return (
    <main className="container">
      <div className="card" style={{ padding: '14px 18px' }}>
        <div className="flex-between">
          <div className="flex-gap">
            <strong style={{ fontSize: 15 }}>{company ? `${company} Vault` : `Vault #${effectiveVaultId}`}</strong>
            <span className="badge mono">{onChainVaultAddr.slice(0, 10)}…{onChainVaultAddr.slice(-6)}</span>
            {repoSlug && <span className="badge mono">GitHub: {repoSlug}</span>}
            <span className="badge badge-green">
              {activeCouncil.length === 1 ? '1/1 Solo (+24h Timelock)' : '2/3 Council Quorum'}
            </span>
            <span className="badge">Target: {targetDate}</span>
            {liveLedgerCount !== null && (
              <span className="badge badge-green mono">Hook Ledger: {liveLedgerCount} entries</span>
            )}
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
            <button type="button" className="btn btn-sm btn-amber" onClick={onOpenDeadline}>
              Deadline Extension
            </button>
            <button type="button" className="btn btn-sm" onClick={onOpenRoster}>
              Roster &amp; Keys
            </button>
          </div>
        </div>
      </div>

      <div className="workspace-grid">
        <div>
          <div className="card">
            <div className="card-header">
              <div className="card-title">Create Task &amp; Mint Task Key NFT (Gate 1)</div>
              <span className="badge badge-green mono">Available Phase Escrow: ${availEscrow.toLocaleString()} USDC</span>
            </div>

            {rolloverLocked && (
              <div className="callout callout-amber" style={{ marginTop: 0, marginBottom: 12 }}>
                <strong>Revocation Rollover Active:</strong> Scope and Bounty are locked from the revoked task. Assign a new recipient and submit for Council approval.
              </div>
            )}

            <div className="form-grid">
              <div className="field">
                <label>Task Title</label>
                <input
                  type="text"
                  value={tcTitle}
                  readOnly={rolloverLocked}
                  onChange={(e) => setTcTitle(e.target.value)}
                  placeholder="Enter milestone task title"
                />
              </div>
              <div className="field">
                <label>Target Phase</label>
                <select value={tcPhaseId} onChange={(e) => { setTcPhaseId(Number(e.target.value)); setOverrunCommitted(false); }}>
                  {phases.map((p) => (
                    <option key={p.id} value={p.id}>
                      Phase {p.id}{p.name ? `: ${p.name}` : ''} ({p.status === 'red' ? 'Unfunded' : 'Seeded'})
                    </option>
                  ))}
                </select>
              </div>
              <div className="field full">
                <label>Deliverable Scope &amp; Acceptance Criteria</label>
                <input
                  type="text"
                  value={tcScope}
                  readOnly={rolloverLocked}
                  onChange={(e) => setTcScope(e.target.value)}
                  placeholder="Specify technical deliverables and acceptance criteria"
                />
              </div>
              <div className="field">
                <label>Task Bounty — USDC</label>
                <input
                  type="number"
                  value={tcUsdc || ''}
                  min={1}
                  step={50}
                  readOnly={rolloverLocked}
                  placeholder="0"
                  onChange={(e) => { setTcUsdc(Number(e.target.value || 0)); setOverrunCommitted(false); }}
                />
              </div>
              <div className="field">
                <label>Task Bounty — Project Tokens ({displayTicker})</label>
                <input
                  type="number"
                  value={tcTokens || ''}
                  min={0}
                  step={1000}
                  readOnly={rolloverLocked}
                  placeholder="0"
                  onChange={(e) => setTcTokens(Number(e.target.value || 0))}
                />
              </div>
            </div>

            {overrunDelta > 0 && (
              <div className="callout callout-amber">
                <div className="flex-between">
                  <div>
                    <strong>Budget Overrun Warning:</strong> This task exceeds Available Phase Escrow by{' '}
                    <strong>${overrunDelta.toLocaleString()} USDC</strong> and will push the Phase over its declared budget. Do you wish to commit?
                  </div>
                  <button
                    type="button"
                    className="btn btn-sm btn-amber"
                    onClick={() => {
                      setOverrunCommitted(true);
                      showToast('Overrun warning pinned. Co-Reviewers will see this alert before signing.');
                    }}
                  >
                    {overrunCommitted ? '✓ Overrun Flag Pinned' : 'Yes, Commit Overrun'}
                  </button>
                </div>
              </div>
            )}

            <div className="section-subhead">Recipient Assignment Track</div>
            <div className="flex-between">
              <div className="flex-gap">
                <button type="button" className={`btn btn-sm ${recipientMode === 'lead' ? 'btn-primary' : ''}`} onClick={() => setRecipientMode('lead')}>
                  Designated Lead(s)
                </button>
                <button type="button" className={`btn btn-sm ${recipientMode === 'public' ? 'btn-primary' : ''}`} onClick={() => setRecipientMode('public')}>
                  Public Open Bounty
                </button>
              </div>
              {recipientMode === 'lead' && (
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={() => {
                    const next = !hasSecondLead;
                    setHasSecondLead(next);
                    setLead1Split(next ? 50 : 100);
                    setLead2Split(50);
                  }}
                >
                  {hasSecondLead ? '− Remove Co-Lead' : '+ Add Co-Lead (Max 2)'}
                </button>
              )}
            </div>

            {recipientMode === 'lead' ? (
              <div className="mt-12">
                <div className="form-grid-3">
                  <div className="field">
                    <label>Lead #1 Base Wallet (0x...)</label>
                    <input type="text" className="mono" value={lead1Wallet} placeholder="0x..." onChange={(e) => setLead1Wallet(e.target.value)} />
                  </div>
                  <div className="field">
                    <label>Lead #1 GitHub Handle</label>
                    <input type="text" className="mono" value={lead1Gh} placeholder="@github_user" onChange={(e) => setLead1Gh(e.target.value)} />
                  </div>
                  <div className="field">
                    <label>Lead #1 Split %</label>
                    <input type="number" value={lead1Split} readOnly />
                  </div>
                </div>

                {hasSecondLead && (
                  <div className="form-grid-3 mt-8">
                    <div className="field">
                      <label>Co-Lead #2 Base Wallet (0x...)</label>
                      <input type="text" className="mono" value={lead2Wallet} onChange={(e) => setLead2Wallet(e.target.value)} placeholder="0x..." />
                    </div>
                    <div className="field">
                      <label>Co-Lead #2 GitHub Handle</label>
                      <input type="text" className="mono" value={lead2Gh} onChange={(e) => setLead2Gh(e.target.value)} placeholder="@github_user" />
                    </div>
                    <div className="field">
                      <label>Co-Lead #2 Split %</label>
                      <input
                        type="number"
                        value={lead2Split}
                        onChange={(e) => {
                          const s2 = Math.min(90, Math.max(10, Number(e.target.value || 50)));
                          setLead2Split(s2);
                          setLead1Split(100 - s2);
                        }}
                      />
                    </div>
                  </div>
                )}
              </div>
            ) : (
              <div className="callout callout-teal mt-12">
                <strong>Public Open Bounty Mode:</strong> Once approved by the Council, any contributor can claim permissionlessly via{' '}
                <span className="mono">/ridgeline claim &lt;0xWallet&gt;</span> on GitHub.
              </div>
            )}

            <div className="flex-between mt-16">
              {rolloverLocked ? (
                <button type="button" className="btn btn-sm" onClick={() => setRolloverLocked(false)}>Cancel Rollover</button>
              ) : (
                <span />
              )}
              <button type="button" className="btn btn-primary" onClick={handleProposeTask}>
                Stage Task for Council Approval
              </button>
            </div>
          </div>

          <div className="card">
            <div className="card-header">
              <div className="card-title">Live Task Tree &amp; Embedded GitHub Provenance (Gate 2)</div>
              <span className="badge mono">{tasks.length} Task{tasks.length === 1 ? '' : 's'}</span>
            </div>

            {tasks.length === 0 ? (
              <div className="text-xs">No tasks staged yet. Create a task above to mint its Task Key NFT.</div>
            ) : (
              tasks.map((t, idx) => {
                const halted = projectShutdown && t.status !== 'settled';
                return (
                  <div key={t.id} className={`task-item ${halted ? 'halted' : ''}`}>
                    {t.overrunFlag && t.status === 'pending_gate1' && (
                      <div className="callout callout-amber" style={{ marginTop: 0, marginBottom: 10 }}>
                        <strong>CO-REVIEWER OVERRUN ALERT:</strong> Proposer committed a <strong>${t.overrunAmount.toLocaleString()} USDC</strong> budget overrun on Phase {t.phaseId}. Approving requires an external funding disclosure.
                      </div>
                    )}

                    <div className="task-top">
                      <div>
                        <div className="task-badges">
                          <strong className="mono">{t.id}</strong>
                          <span className="badge">Phase {t.phaseId}</span>
                          {halted ? (
                            <span className="badge badge-red">FUNDING REMOVED — HALT WORK</span>
                          ) : t.status === 'pending_gate1' ? (
                            <span className="badge badge-amber">Pending Gate 1 Approval</span>
                          ) : t.status === 'active' ? (
                            <span className="badge">Active · Task Key NFT Minted</span>
                          ) : t.status === 'pr_ready' ? (
                            <span className="badge badge-amber">PR Ready · Gate 2 Review</span>
                          ) : t.status === 'settled' ? (
                            <span className="badge badge-green">Settled · ERC-5192 Receipt</span>
                          ) : (
                            <span className="badge badge-red">NFT Revoked · Ready for Rollover</span>
                          )}
                        </div>
                        <div style={{ fontWeight: 700, fontSize: 13.5, marginTop: 6 }}>{t.title}</div>
                        <div className="text-xs">{t.scope}</div>
                      </div>

                      <div style={{ textAlign: 'right' }}>
                        <div className="mono" style={{ fontWeight: 700, fontSize: 13 }}>${t.usdc.toLocaleString()} USDC</div>
                        <div className="text-xs mono">{t.tokens.toLocaleString()} {displayTicker}</div>
                      </div>
                    </div>

                    <div className="flex-between text-xs mono" style={{ paddingTop: 6, borderTop: '1px solid var(--border-subtle)' }}>
                      <span>Recipient: <strong>{t.leadHandle}</strong> ({t.leadWallet.slice(0, 14)}...)</span>
                      <div className="flex-gap">
                        {!halted && t.status === 'pending_gate1' && (
                          <button type="button" className="btn btn-sm btn-primary" onClick={() => handleApproveGate1(idx)}>
                            Approve Gate 1 &amp; Mint Key
                          </button>
                        )}
                        {!halted && t.status === 'pr_ready' && (
                          <>
                            <button
                              type="button"
                              className="btn btn-sm btn-amber"
                              onClick={() => {
                                setTasks((prev) => prev.map((item, i) => (i === idx ? { ...item, status: 'active', provenanceNotes: 'Changes Requested by Council (Posted to GitHub PR · Key Retained)' } : item)));
                                showToast(`Posted "Changes Requested" feedback to GitHub PR for ${t.id}.`);
                              }}
                            >
                              Request Changes
                            </button>
                            <button type="button" className="btn btn-sm btn-primary" onClick={() => handleApproveGate2Settle(idx)}>
                              Approve Gate 2 &amp; Settle
                            </button>
                          </>
                        )}
                        {!halted && t.status === 'revoked_pending_rollover' && (
                          <button type="button" className="btn btn-sm btn-amber" onClick={() => handleRolloverRevokedTask(idx)}>
                            Roll Over Locked Bounty
                          </button>
                        )}
                      </div>
                    </div>

                    <div className="provenance-box flex-between">
                      <span>Commit Provenance: <strong style={{ color: t.provenanceClean ? 'var(--accent-emerald)' : 'var(--warn-amber)' }}>{t.provenanceNotes}</strong></span>
                      <span className="mono">ERC-5192</span>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </div>

        <aside className="card">
          <div className="card-header">
            <div className="card-title">{company ? `${company} Vault` : `Vault #${effectiveVaultId}`}</div>
            <button type="button" className="btn btn-sm" onClick={onOpenAddPhase}>+ Add Phase</button>
          </div>

          <div className="vault-metric-stack">
            <div className="vault-metric top">
              <span className="vm-label">Settled Proof-of-Work Payouts</span>
              <span className="vm-val">${settledUsdc.toLocaleString()} USDC · {settledTok.toLocaleString()} {displayTicker}</span>
            </div>
            <div className="vault-metric mid">
              <span className="vm-label">Active Escrow Seeded</span>
              <span className="vm-val">${Math.max(0, activeSeededUsdc - settledUsdc).toLocaleString()} USDC · {Math.max(0, activeSeededTok - settledTok).toLocaleString()} {displayTicker}</span>
            </div>
            <div className="vault-metric bot">
              <span className="vm-label">Total Declared Budget</span>
              <span className="vm-val">${declaredUsdc.toLocaleString()} USDC · {declaredTok.toLocaleString()} {displayTicker}</span>
            </div>
          </div>

          <div className="flex-between">
            <span className="section-subhead" style={{ margin: 0 }}>Build Phases (3-State Activity Lights)</span>
            <span className="text-xs">🔴 Unfunded · 🟡 Active · 🟢 Paid</span>
          </div>

          <div className="mt-8">
            {phases.map((p, idx) => {
              const lightClass = p.status === 'green' ? 'light-green' : p.status === 'amber' ? 'light-amber' : 'light-red';
              const lightTitle = p.status === 'green' ? 'Fully Paid Out & Completed' : p.status === 'amber' ? 'Funded · In Progress' : 'Not Funded · Not Completed';

              return (
                <div key={p.id} className="phase-row">
                  <div className="phase-row-head">
                    <div className="phase-left">
                      <button type="button" className="expand-btn" onClick={() => setOpenDrawers((prev) => ({ ...prev, [idx]: !prev[idx] }))}>
                        {openDrawers[idx] ? '▾' : '▸'}
                      </button>
                      <strong style={{ fontSize: 12.5 }}>Phase {p.id}</strong>
                    </div>

                    <div className="phase-right">
                      {p.status === 'red' && !projectShutdown && (
                        <button type="button" className="btn btn-sm" onClick={() => handleSeedPhase(idx)}>Seed Phase</button>
                      )}
                      {p.status === 'green' && (
                        <button type="button" className="scorecard-pill" onClick={() => setPhases((prev) => prev.map((item, i) => (i === idx ? { ...item, showScorecard: !item.showScorecard } : item)))}>
                          Scorecard
                        </button>
                      )}
                      <span className={`traffic-light ${lightClass}`} title={lightTitle} />
                    </div>
                  </div>

                  {p.status === 'green' && p.showScorecard && (
                    <div className="scorecard-readout">
                      <span>Budget Status:</span>
                      <strong style={{ color: p.budgetOutcome === 'Over Budget' ? 'var(--warn-amber)' : 'var(--accent-emerald)' }}>
                        {p.budgetOutcome} {p.overrunDelta > 0 ? `(+$${p.overrunDelta} External Top-Up)` : ''}
                      </strong>
                    </div>
                  )}

                  {openDrawers[idx] && (
                    <div className="phase-drawer">
                      <div><strong>{p.name || `Phase ${p.id}`}</strong></div>
                      <div className="mt-8">Scope: {p.scope || '—'}</div>
                      <div className="mt-8 mono">Allocation: ${p.usdc.toLocaleString()} USDC + {p.tokens.toLocaleString()} {displayTicker}</div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>

          <div style={{ borderTop: '1px solid var(--border-subtle)', marginTop: 16, paddingTop: 14 }}>
            <button type="button" className="btn btn-danger" style={{ width: '100%' }} disabled={projectShutdown} onClick={onTriggerShutdown}>
              {projectShutdown ? 'Project Formally Voided (Shutdown Active)' : 'Formal Project Shutdown (Void & Halt)'}
            </button>
          </div>
        </aside>
      </div>
    </main>
  );
}
