import { useMemo, useState } from 'react';
import { useAccount, useChainId, useConnect, useReadContract, useSwitchChain, useWaitForTransactionReceipt, useWriteContract } from 'wagmi';
import { base } from 'wagmi/chains';
import { formatUnits, isAddress, zeroAddress, type Address } from 'viem';
import { ABIS, BASE_CHAIN_ID, CONTRACTS, ERC20_MINIMAL_ABI } from '../config/contracts';
import {
  buildHeadlessCalldata,
  computeCanonicalManifestHash,
  computeShortQuoteHash,
  loadQuoteSnapshot,
  normalizeAnchorHash,
  predictDeterministicVaultAddress,
  saveQuoteSnapshot,
} from '../lib/quoteCodec';
import type { BuildPhase, RepoMode, TokenSourceMode, VisibilityMode } from '../types/ridgeline';

interface IntakeWizardProps {
  company: string;
  setCompany: (v: string) => void;
  project: string;
  setProject: (v: string) => void;
  summary: string;
  setSummary: (v: string) => void;
  totalUsdc: number;
  setTotalUsdc: (v: number) => void;
  totalTokens: number;
  setTotalTokens: (v: number) => void;
  ticker: string;
  setTicker: (v: string) => void;
  tokenSource: TokenSourceMode;
  setTokenSource: (v: TokenSourceMode) => void;
  tokenAddr: string;
  setTokenAddr: (v: string) => void;
  visibility: VisibilityMode;
  setVisibility: (v: VisibilityMode) => void;
  targetMonth: string;
  setTargetMonth: (v: string) => void;
  targetDay: string;
  setTargetDay: (v: string) => void;
  targetYear: string;
  setTargetYear: (v: string) => void;
  phases: BuildPhase[];
  setPhases: React.Dispatch<React.SetStateAction<BuildPhase[]>>;
  councilWallets: string[];
  setCouncilWallets: React.Dispatch<React.SetStateAction<string[]>>;
  repoMode: RepoMode;
  setRepoMode: (v: RepoMode) => void;
  repoSlug: string;
  setRepoSlug: (v: string) => void;
  discordWebhook: string;
  setDiscordWebhook: (v: string) => void;
  totalVaults: number;
  onVaultLaunched: (txHash?: string) => void;
  showToast: (msg: string) => void;
}

const MONTHS = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
];
const YEARS = ['2026', '2027', '2028', '2029'];

export function IntakeWizardView(props: IntakeWizardProps) {
  const {
    company, setCompany, project, setProject, summary, setSummary,
    totalUsdc, setTotalUsdc, totalTokens, setTotalTokens, ticker, setTicker,
    tokenSource, setTokenSource, tokenAddr, setTokenAddr,
    visibility, setVisibility, targetMonth, setTargetMonth,
    targetDay, setTargetDay, targetYear, setTargetYear,
    phases, setPhases, councilWallets, setCouncilWallets,
    repoMode, setRepoMode, repoSlug, setRepoSlug,
    discordWebhook, setDiscordWebhook, totalVaults,
    onVaultLaunched, showToast,
  } = props;

  const { address, isConnected } = useAccount();
  const chainId = useChainId();
  const { connectors, connect } = useConnect();
  const { switchChain } = useSwitchChain();

  const [currentStep, setCurrentStep] = useState<1 | 2 | 3 | 4>(1);
  const [verifiedSteps, setVerifiedSteps] = useState<Record<1 | 2 | 3 | 4, boolean>>({
    1: false, 2: false, 3: false, 4: false,
  });
  const [specRevealed, setSpecRevealed] = useState(false);
  const [resumeQuoteInput, setResumeQuoteInput] = useState('');
  const [headlessOpen, setHeadlessOpen] = useState(false);
  const [allowTierBuffer, setAllowTierBuffer] = useState(false);

  const parsedTokenAddr: Address = isAddress(tokenAddr.trim()) ? (tokenAddr.trim() as Address) : zeroAddress;
  const isStealth = visibility === 'stealth';
  const threshold: 1 | 2 = councilWallets.length === 1 ? 1 : 2;

  const { data: isTimberlineOnChain } = useReadContract({
    address: CONTRACTS.opsVaultFactory,
    abi: ABIS.opsVaultFactory,
    functionName: 'isTimberlineToken',
    args: [parsedTokenAddr],
    chainId: BASE_CHAIN_ID,
    query: { enabled: parsedTokenAddr !== zeroAddress },
  });

  const { data: quoteData } = useReadContract({
    address: CONTRACTS.opsVaultFactory,
    abi: ABIS.opsVaultFactory,
    functionName: 'quoteFee',
    args: [address ?? zeroAddress, parsedTokenAddr, isStealth],
    chainId: BASE_CHAIN_ID,
  });

  const qTuple = quoteData as readonly [bigint, bigint, boolean, boolean] | undefined;
  const nextVaultId = qTuple ? Number(qTuple[1]) : totalVaults + 1;
  const isGenesis = qTuple ? qTuple[2] : nextVaultId <= 50;
  const hasTimberlineRebate =
    tokenSource === 'timberline_auto' ||
    tokenSource === 'timberline_grab' ||
    Boolean(isTimberlineOnChain) ||
    Boolean(qTuple?.[3]);

  const protocolFeeUsd = useMemo(() => {
    if (isGenesis) return isStealth ? 150 : 50;
    const baseFee = isStealth ? 350 : 100;
    return hasTimberlineRebate ? baseFee - 50 : baseFee;
  }, [isGenesis, isStealth, hasTimberlineRebate]);

  const quotedFeeUnits = qTuple ? qTuple[0] : BigInt(protocolFeeUsd) * 1_000_000n;
  const maxFeeUnits = allowTierBuffer
    ? BigInt(isStealth ? 350 : 100) * 1_000_000n
    : quotedFeeUnits;

  const predictedVaultAddr = useMemo(() => predictDeterministicVaultAddress(nextVaultId), [nextVaultId]);
  const repoSlugClean = repoSlug.trim().replace(/^https?:\/\/github\.com\//i, '').replace(/\.git$/, '');
  const repoHash = useMemo(() => normalizeAnchorHash(repoSlugClean), [repoSlugClean]);

  const validCouncilAddresses: Address[] = useMemo(() => {
    return councilWallets.map((w) => (isAddress(w.trim()) ? (w.trim() as Address) : zeroAddress));
  }, [councilWallets]);

  const hasDuplicateWallets = useMemo(() => {
    const lower = councilWallets.map((w) => w.trim().toLowerCase()).filter(Boolean);
    return new Set(lower).size !== lower.length;
  }, [councilWallets]);

  const councilValid = useMemo(() => {
    if (hasDuplicateWallets) return false;
    if (validCouncilAddresses.some((a) => a === zeroAddress)) return false;
    return threshold === 1 ? validCouncilAddresses.length === 1 : validCouncilAddresses.length === 3;
  }, [hasDuplicateWallets, validCouncilAddresses, threshold]);

  const generatedManifest = useMemo(() => {
    return {
      chainId: 8453,
      vaultAddress: predictedVaultAddr,
      companyName: company.trim(),
      projectName: project.trim(),
      summary: summary.trim(),
      tokenDecimals: 18,
      councilHandles: [],
      delegates: [],
      contributors: {},
      phases: phases.map((p) => ({
        phaseId: p.id,
        title: p.name.trim(),
        scope: p.scope.trim(),
        targetUsdc: String(p.usdc),
        targetToken: String(p.tokens),
        phaseHash: normalizeAnchorHash(`${repoSlugClean}#phase-${p.id}:${p.name.trim()}`),
      })),
    };
  }, [predictedVaultAddr, company, project, summary, phases, repoSlugClean]);

  const manifestHash = useMemo(() => computeCanonicalManifestHash(generatedManifest), [generatedManifest]);

  const quoteHash = useMemo(() => {
    return computeShortQuoteHash(
      [company, project, totalUsdc, totalTokens, visibility, phases.map((p) => p.usdc).join(',')].join('|')
    );
  }, [company, project, totalUsdc, totalTokens, visibility, phases]);

  const { data: usdcBalData, refetch: refetchBal } = useReadContract({
    address: CONTRACTS.usdc,
    abi: ERC20_MINIMAL_ABI,
    functionName: 'balanceOf',
    args: [address ?? zeroAddress],
    chainId: BASE_CHAIN_ID,
    query: { enabled: Boolean(address) },
  });
  const usdcBal = (usdcBalData as bigint | undefined) ?? 0n;

  const { data: allowData, refetch: refetchAllow } = useReadContract({
    address: CONTRACTS.usdc,
    abi: ERC20_MINIMAL_ABI,
    functionName: 'allowance',
    args: [address ?? zeroAddress, CONTRACTS.opsVaultFactory],
    chainId: BASE_CHAIN_ID,
    query: { enabled: Boolean(address) },
  });
  const usdcAllow = (allowData as bigint | undefined) ?? 0n;

  const { writeContract, data: txHash, isPending: isWriting, error: writeError } = useWriteContract();
  const { isLoading: isConfirming } = useWaitForTransactionReceipt({ hash: txHash });

  const wrongNet = isConnected && chainId !== BASE_CHAIN_ID;
  const needsApproval = isConnected && usdcAllow < quotedFeeUnits;
  const sumUsdc = phases.reduce((a, b) => a + Number(b.usdc || 0), 0);
  const sumTok = phases.reduce((a, b) => a + Number(b.tokens || 0), 0);
  const phasesMatched = totalUsdc >= 500 && sumUsdc === totalUsdc && sumTok === totalTokens;
  const p1 = phases[0] || { usdc: 0, tokens: 0 };
  const targetDate = `${targetMonth} ${targetDay}, ${targetYear}`;
  const verifiedCount = Object.values(verifiedSteps).filter(Boolean).length;
  const displayTicker = ticker.trim() || 'TOKEN';

  const isStep1Valid =
    Boolean(company.trim()) &&
    Boolean(project.trim()) &&
    totalUsdc >= 500 &&
    (tokenSource !== 'byot' || parsedTokenAddr !== zeroAddress);
  const isStep2Valid =
    phases.every((p) => Boolean(p.name.trim())) &&
    (phases[0]?.usdc ?? 0) >= 500 &&
    phasesMatched;
  const isStep3Valid = councilValid && repoSlugClean.includes('/');

  const headlessBundle = useMemo(
    () =>
      buildHeadlessCalldata({
        projectToken: parsedTokenAddr,
        isStealth,
        repoHash,
        manifestHash,
        threshold,
        council: validCouncilAddresses,
        maxFeeUsdc: maxFeeUnits,
      }),
    [parsedTokenAddr, isStealth, repoHash, manifestHash, threshold, validCouncilAddresses, maxFeeUnits]
  );

  const invalidateFrom = (stepNum: 1 | 2 | 3) => {
    setSpecRevealed(false);
    setVerifiedSteps((prev) => ({
      1: stepNum <= 1 ? false : prev[1],
      2: stepNum <= 2 ? false : prev[2],
      3: stepNum <= 3 ? false : prev[3],
      4: false,
    }));
  };

  const approveAndNext = (stepNum: 1 | 2 | 3 | 4) => {
    if (stepNum === 1) {
      if (!company.trim() || !project.trim()) {
        showToast('Enter both Company / Organization Name and Project Title.');
        return;
      }
      if (totalUsdc < 500) {
        showToast('Total USDC must be at least $500 to proceed.');
        return;
      }
      if (tokenSource === 'byot' && parsedTokenAddr === zeroAddress) {
        showToast('Enter a valid Base 8453 ERC-20 contract address for BYOT.');
        return;
      }
    }
    if (stepNum === 2) {
      if (phases.some((p) => !p.name.trim())) {
        showToast('Enter a title for every declared build phase.');
        return;
      }
      if ((phases[0]?.usdc ?? 0) < 500) {
        showToast('Phase 1 allocation must be at least $500 USDC.');
        return;
      }
      if (!phasesMatched) {
        showToast('Phase USDC and token allocations must equal the declared Build Budget.');
        return;
      }
    }
    if (stepNum === 3) {
      if (!councilValid) {
        showToast('Enter valid, unique Base (8453) wallet addresses for every Council slot.');
        return;
      }
      if (!repoSlugClean.includes('/')) {
        showToast('Enter a valid GitHub repository slug (owner/repo).');
        return;
      }
    }
    if (stepNum === 4 && (!isStep1Valid || !isStep2Valid || !isStep3Valid)) {
      showToast('Complete and verify Steps 1–3 before sealing Block 0.');
      return;
    }
    setVerifiedSteps((prev) => ({ ...prev, [stepNum]: true }));
    if (stepNum < 4) setCurrentStep((stepNum + 1) as 1 | 2 | 3 | 4);
  };

  const handlePhaseCountChange = (count: number) => {
    invalidateFrom(2);
    setPhases((prev) => {
      const copy = [...prev];
      while (copy.length < count) {
        const nextId = copy.length + 1;
        copy.push({
          id: nextId,
          name: '',
          scope: '',
          usdc: 0,
          tokens: 0,
          status: 'red',
          budgetOutcome: 'Targeted Budget',
          overrunDelta: 0,
          showScorecard: false,
        });
      }
      return copy.slice(0, count);
    });
  };

  const handleCouncilModeChange = (count: 1 | 3) => {
    invalidateFrom(3);
    setCouncilWallets((prev) => Array.from({ length: count }, (_, i) => prev[i] ?? ''));
  };

  const handleGenerateQuote = () => {
    if (!isStep1Valid || !isStep2Valid || !isStep3Valid) {
      showToast('Complete Steps 1–3 before generating a Quote #.');
      return;
    }
    saveQuoteSnapshot({
      quoteHash, company, project, summary, totalUsdc, totalTokens, ticker,
      tokenSource, tokenAddr, visibility, targetMonth, targetDay, targetYear,
      phases, councilWallets, repoMode, repoSlug, discordWebhook,
    });
    setResumeQuoteInput(quoteHash);
    navigator.clipboard?.writeText(quoteHash);
    showToast(`Quote ${quoteHash} generated & copied! Returning sponsors can enter it anytime to jump straight to Launch.`);
  };

  const handleResumeFromQuote = () => {
    const val = resumeQuoteInput.trim().toUpperCase();
    if (!val.startsWith('RL-Q-')) {
      showToast('Enter a valid Quote # starting with RL-Q-.');
      return;
    }
    const saved = loadQuoteSnapshot(val);
    if (!saved) {
      showToast(`No saved quote found locally for ${val}.`);
      return;
    }
    setCompany(saved.company);
    setProject(saved.project);
    setSummary(saved.summary);
    setTotalUsdc(saved.totalUsdc);
    setTotalTokens(saved.totalTokens);
    setTicker(saved.ticker);
    setTokenSource(saved.tokenSource);
    setTokenAddr(saved.tokenAddr);
    setVisibility(saved.visibility);
    setTargetMonth(saved.targetMonth);
    setTargetDay(saved.targetDay);
    setTargetYear(saved.targetYear);
    setPhases(saved.phases);
    setCouncilWallets(saved.councilWallets);
    setRepoMode(saved.repoMode);
    setRepoSlug(saved.repoSlug);
    setDiscordWebhook(saved.discordWebhook);
    setVerifiedSteps({ 1: true, 2: true, 3: true, 4: true });
    setCurrentStep(4);
    setSpecRevealed(true);
    showToast(`Quote ${val} verified — jumped directly to Step 4/4 Launch Screen.`);
  };

  const handleDownloadManifest = () => {
    const blob = new Blob([JSON.stringify(generatedManifest, null, 2) + '\n'], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = '.ridgeline.json';
    a.click();
    URL.revokeObjectURL(url);
    showToast('Downloaded .ridgeline.json — commit to your repository root.');
  };

  const handleLaunchVault = () => {
    if (!isConnected) {
      showToast('Connect a Base Mainnet (8453) wallet first.');
      return;
    }
    if (wrongNet) {
      switchChain({ chainId: base.id });
      return;
    }
    if (!isStep1Valid || !isStep2Valid || !isStep3Valid) {
      showToast('Complete Steps 1–3 before deploying the OpsVault.');
      return;
    }
    if (usdcBal < quotedFeeUnits) {
      showToast(`Insufficient Base USDC balance (${formatUnits(usdcBal, 6)} USDC available; ${protocolFeeUsd} USDC required).`);
      return;
    }
    writeContract(
      {
        address: CONTRACTS.opsVaultFactory,
        abi: ABIS.opsVaultFactory,
        functionName: 'deployVault',
        args: [
          {
            projectToken: parsedTokenAddr,
            isStealth,
            repoHash,
            manifestHash,
            threshold,
            council: validCouncilAddresses,
            maxFeeUsdc: maxFeeUnits,
          },
        ],
      },
      {
        onSuccess: (hash) => {
          setTimeout(() => {
            refetchBal();
            refetchAllow();
            onVaultLaunched(hash);
          }, 2500);
        },
      }
    );
  };

  return (
    <main className="container">
      <div className="wizard-top">
        <span className="badge mono">Paced Intake · Step {currentStep} of 4</span>

        <div className="quote-jump">
          <span className="text-xs mono">Quote #:</span>
          <input
            type="text"
            value={resumeQuoteInput}
            onChange={(e) => setResumeQuoteInput(e.target.value)}
            placeholder="RL-Q-XXXXXX"
          />
          <button type="button" className="btn btn-sm" onClick={handleResumeFromQuote}>
            Jump to Launch
          </button>
        </div>
      </div>

      <div className="workspace-grid">
        <div>
          {currentStep === 1 && (
            <div className="card">
              <div className="card-header">
                <div className="card-title">Step 1/4 — Project Declaration, Build Budget &amp; Visibility</div>
                <span className="badge">Block 0 Genesis Input · Slot #{nextVaultId}</span>
              </div>

              <div className="form-grid">
                <div className="field">
                  <label>Company / Organization Name (Auto-names Vault)</label>
                  <input
                    type="text"
                    value={company}
                    onChange={(e) => { invalidateFrom(1); setCompany(e.target.value); }}
                    placeholder="Enter company or organization name"
                  />
                </div>
                <div className="field">
                  <label>Project Title</label>
                  <input
                    type="text"
                    value={project}
                    onChange={(e) => { invalidateFrom(1); setProject(e.target.value); }}
                    placeholder="Enter project title"
                  />
                </div>
                <div className="field full">
                  <label>Mission &amp; Scope Summary</label>
                  <input
                    type="text"
                    value={summary}
                    onChange={(e) => { invalidateFrom(1); setSummary(e.target.value); }}
                    placeholder="Enter one-line build scope and deliverable summary"
                  />
                </div>
              </div>

              <div className="section-subhead">Build Budget</div>
              <div className="form-grid-3">
                <div className="field">
                  <label>Total USDC (required · $500 min)</label>
                  <input
                    type="number"
                    value={totalUsdc || ''}
                    min={500}
                    step={100}
                    placeholder="500"
                    onChange={(e) => { invalidateFrom(1); setTotalUsdc(Number(e.target.value || 0)); }}
                  />
                </div>
                <div className="field">
                  <label>Total Token Budget (Optional)</label>
                  <input
                    type="number"
                    value={totalTokens || ''}
                    min={0}
                    step={1000}
                    placeholder="0"
                    onChange={(e) => { invalidateFrom(1); setTotalTokens(Number(e.target.value || 0)); }}
                  />
                </div>
                <div className="field">
                  <label>Token Ticker (Optional)</label>
                  <input
                    type="text"
                    value={ticker}
                    maxLength={10}
                    placeholder="USDC-ONLY"
                    onChange={(e) => setTicker(e.target.value.toUpperCase())}
                  />
                </div>
              </div>

              {totalUsdc > 0 && totalUsdc < 500 && (
                <div className="callout callout-amber">
                  <strong>Minimum Floor Enforced:</strong> Total USDC must be at least <strong>$500 USDC</strong> to initialize a Ridgeline OpsVault.
                </div>
              )}

              <div className="form-grid mt-12">
                <div className="field">
                  <label>Token Source (Timberline Rebate Check)</label>
                  <select
                    value={tokenSource}
                    onChange={(e) => {
                      invalidateFrom(1);
                      setTokenSource(e.target.value as TokenSourceMode);
                      setTokenAddr('');
                    }}
                  >
                    <option value="timberline_auto">#1 Auto-filled from Timberline (-$50 Rebate)</option>
                    <option value="timberline_grab">#2 Grab a token from Timberline (-$50 Rebate)</option>
                    <option value="byot">#3 BYOT — Bring Your Own ERC-20 Token</option>
                  </select>
                </div>

                <div className="field">
                  <label>
                    {tokenSource === 'byot'
                      ? 'BYOT ERC-20 Contract Address (Base 8453)'
                      : 'Verified Timberline Token Address (Optional)'}
                  </label>
                  <div className="flex-gap">
                    <input
                      type="text"
                      className="mono"
                      style={{ flex: 1 }}
                      value={tokenAddr}
                      onChange={(e) => { invalidateFrom(1); setTokenAddr(e.target.value); }}
                      placeholder="0x... (leave blank for USDC-only)"
                    />
                    {tokenSource === 'byot' && (
                      <button
                        type="button"
                        className="btn btn-sm"
                        onClick={() => {
                          if (!isAddress(tokenAddr.trim())) {
                            showToast('Enter a valid Base 8453 ERC-20 contract address.');
                            return;
                          }
                          showToast(
                            isTimberlineOnChain
                              ? 'Timberline Provenance Seal verified on Base Mainnet (8453)!'
                              : 'Standard ERC-20 address validated.'
                          );
                        }}
                      >
                        Lookup
                      </button>
                    )}
                  </div>
                </div>
              </div>

              <div className="section-subhead">Visibility &amp; Seal Access Tier</div>
              <div className="radio-grid">
                <div
                  className={`radio-card ${visibility === 'public' ? 'selected' : ''}`}
                  onClick={() => { invalidateFrom(1); setVisibility('public'); }}
                >
                  <div className="radio-card-title">
                    <span>Public Mode</span>
                    <span className="badge badge-green">
                      {isGenesis ? '$50 Genesis' : hasTimberlineRebate ? '$50 Flat (w/ Rebate)' : '$100 Flat'}
                    </span>
                  </div>
                  <div className="radio-card-desc">
                    Open Ridgeline Progress Seal &amp; public Pull Audit Ledger.{' '}
                    {isGenesis ? 'Genesis Cohort #1–#50 flat rate.' : 'Base fee $100 flat (-$50 Timberline rebate).'}
                  </div>
                </div>

                <div
                  className={`radio-card ${visibility === 'stealth' ? 'selected' : ''}`}
                  onClick={() => { invalidateFrom(1); setVisibility('stealth'); }}
                >
                  <div className="radio-card-title">
                    <span>Stealth / Verified Mode</span>
                    <span className="badge">
                      {isGenesis ? '$150 Genesis' : hasTimberlineRebate ? '$300 Flat (w/ Rebate)' : '$350 Flat'}
                    </span>
                  </div>
                  <div className="radio-card-desc">
                    Seal &amp; audit log gated strictly to Soulbound IVP (ERC-5192) holders. Unlimited IVP mints included.
                  </div>
                </div>
              </div>

              <div className="flex-between mt-16">
                <span className="text-xs">Approve Step 1/4 in the verification sidecar or continue below.</span>
                <button type="button" className="btn btn-primary" onClick={() => approveAndNext(1)}>
                  Verify &amp; Continue to Step 2/4 →
                </button>
              </div>
            </div>
          )}

          {currentStep === 2 && (
            <div className="card">
              <div className="card-header">
                <div className="card-title">Step 2/4 — Target Completion Date &amp; Phase Schedule</div>
                <span className="badge">Phase 1 Seeded at Block 0</span>
              </div>

              <div className="form-grid-3">
                <div className="field">
                  <label>Target Completion Month</label>
                  <select value={targetMonth} onChange={(e) => { invalidateFrom(2); setTargetMonth(e.target.value); }}>
                    {MONTHS.map((m) => <option key={m} value={m}>{m}</option>)}
                  </select>
                </div>
                <div className="field">
                  <label>Target Day</label>
                  <select value={targetDay} onChange={(e) => { invalidateFrom(2); setTargetDay(e.target.value); }}>
                    {Array.from({ length: 31 }, (_, i) => String(i + 1)).map((d) => (
                      <option key={d} value={d}>{d}</option>
                    ))}
                  </select>
                </div>
                <div className="field">
                  <label>Target Year</label>
                  <select value={targetYear} onChange={(e) => { invalidateFrom(2); setTargetYear(e.target.value); }}>
                    {YEARS.map((y) => <option key={y} value={y}>{y}</option>)}
                  </select>
                </div>
              </div>

              <div className="form-grid mt-12">
                <div className="field">
                  <label>Number of Build Phases (1–6)</label>
                  <select value={phases.length} onChange={(e) => handlePhaseCountChange(Number(e.target.value))}>
                    <option value={1}>1 Phase (Single Full-Seed Build)</option>
                    <option value={2}>2 Phases</option>
                    <option value={3}>3 Phases</option>
                    <option value={4}>4 Phases</option>
                    <option value={5}>5 Phases</option>
                    <option value={6}>6 Phases</option>
                  </select>
                </div>
                <div className="field">
                  <label>Phase Allocation Balance Check</label>
                  <div
                    className={`callout ${phasesMatched ? 'callout-teal' : 'callout-amber'}`}
                    style={{ marginTop: 0, padding: '8px 12px' }}
                  >
                    {phasesMatched
                      ? `Matched: $${sumUsdc.toLocaleString()} USDC / ${sumTok.toLocaleString()} ${displayTicker}`
                      : `Phase Sum ($${sumUsdc.toLocaleString()} / ${sumTok.toLocaleString()} ${displayTicker}) ≠ Build Budget ($${totalUsdc.toLocaleString()} / ${totalTokens.toLocaleString()} ${displayTicker})`}
                  </div>
                </div>
              </div>

              <div className="mt-12">
                {phases.map((p, i) => (
                  <div key={p.id} className="callout" style={{ marginBottom: 10 }}>
                    <div className="flex-between">
                      <strong>
                        Phase {p.id} {i === 0 ? '(Seeded at Block 0 · $500 Min)' : '(Seeded Later)'}
                      </strong>
                      <span className="badge mono">{i === 0 ? 'Block 0 Seed' : 'Roadmap Locked'}</span>
                    </div>
                    <div className="form-grid mt-8">
                      <div className="field">
                        <label>Phase Name</label>
                        <input
                          type="text"
                          value={p.name}
                          placeholder={`Phase ${p.id} milestone title`}
                          onChange={(e) => {
                            invalidateFrom(2);
                            setPhases((prev) => prev.map((item, idx) => (idx === i ? { ...item, name: e.target.value } : item)));
                          }}
                        />
                      </div>
                      <div className="field">
                        <label>Scope / Deliverables</label>
                        <input
                          type="text"
                          value={p.scope}
                          placeholder="Deliverables and acceptance criteria"
                          onChange={(e) => {
                            invalidateFrom(2);
                            setPhases((prev) => prev.map((item, idx) => (idx === i ? { ...item, scope: e.target.value } : item)));
                          }}
                        />
                      </div>
                      <div className="field">
                        <label>Phase USDC Allocation</label>
                        <input
                          type="number"
                          value={p.usdc || ''}
                          min={i === 0 ? 500 : 0}
                          step={100}
                          placeholder={i === 0 ? '500' : '0'}
                          onChange={(e) => {
                            invalidateFrom(2);
                            setPhases((prev) =>
                              prev.map((item, idx) => (idx === i ? { ...item, usdc: Number(e.target.value || 0) } : item))
                            );
                          }}
                        />
                      </div>
                      <div className="field">
                        <label>Phase Token Allocation</label>
                        <input
                          type="number"
                          value={p.tokens || ''}
                          min={0}
                          step={1000}
                          placeholder="0"
                          onChange={(e) => {
                            invalidateFrom(2);
                            setPhases((prev) =>
                              prev.map((item, idx) => (idx === i ? { ...item, tokens: Number(e.target.value || 0) } : item))
                            );
                          }}
                        />
                      </div>
                    </div>
                  </div>
                ))}
              </div>

              <div className="flex-between mt-16">
                <button type="button" className="btn" onClick={() => setCurrentStep(1)}>← Back</button>
                <button type="button" className="btn btn-primary" onClick={() => approveAndNext(2)}>
                  Verify &amp; Continue to Step 3/4 →
                </button>
              </div>
            </div>
          )}

          {currentStep === 3 && (
            <div className="card">
              <div className="card-header">
                <div className="card-title">Step 3/4 — Reviewer Council &amp; Block 0 Technical Anchors</div>
                <span className="badge badge-green">Commit Provenance Guard: Always On</span>
              </div>

              <div className="form-grid">
                <div className="field">
                  <label>Reviewer Council Quorum</label>
                  <select
                    value={councilWallets.length === 1 ? '1' : '3'}
                    onChange={(e) => handleCouncilModeChange(Number(e.target.value) as 1 | 3)}
                  >
                    <option value="3">3-Wallet Council (2/3 Quorum Required)</option>
                    <option value="1">1-Wallet Solo Reviewer (1/1 + 24h Revocation Timelock)</option>
                  </select>
                </div>
                <div className="field">
                  <label>Commit Provenance Guard</label>
                  <input type="text" value="ALWAYS ON — GPG/SSH Sig, Author & Cadence Enforced" readOnly />
                </div>
              </div>

              <div className="section-subhead">Soulbound Council Key NFT Recipients (ERC-5192)</div>
              <div className="form-grid">
                {councilWallets.map((w, i) => (
                  <div key={i} className={`field ${councilWallets.length === 1 ? 'full' : ''}`}>
                    <label>Reviewer #{i + 1} Base Wallet (0x...)</label>
                    <input
                      type="text"
                      className="mono"
                      value={w}
                      placeholder="0x..."
                      onChange={(e) => {
                        invalidateFrom(3);
                        setCouncilWallets((prev) => prev.map((item, idx) => (idx === i ? e.target.value : item)));
                      }}
                    />
                  </div>
                ))}
              </div>

              {hasDuplicateWallets && (
                <div className="callout callout-amber">
                  <strong>Duplicate Wallet Blocked:</strong> Each Council Key NFT must be minted to a unique Base address.
                </div>
              )}

              <div className="section-subhead">Block 0 Repository &amp; Comms Anchors</div>
              <div className="radio-grid">
                <div
                  className={`radio-card ${repoMode === 'existing' ? 'selected' : ''}`}
                  onClick={() => { invalidateFrom(3); setRepoMode('existing'); }}
                >
                  <div className="radio-card-title">
                    <span>Link Existing Repo (GitHub App OAuth)</span>
                    <span className="badge">Repo ID Locked</span>
                  </div>
                  <div className="radio-card-desc">
                    Binds immutable GitHub repo + commits <span className="mono">.ridgeline.json</span> at Block 0.
                  </div>
                </div>

                <div
                  className={`radio-card ${repoMode === 'spinup' ? 'selected' : ''}`}
                  onClick={() => { invalidateFrom(3); setRepoMode('spinup'); }}
                >
                  <div className="radio-card-title">
                    <span>1-Click Spin Up Repo in My Org</span>
                    <span className="badge badge-green">Auto-Configured</span>
                  </div>
                  <div className="radio-card-desc">
                    Creates fresh repo in your GitHub org with branch protection &amp; <span className="mono">.ridgeline.json</span> pre-installed.
                  </div>
                </div>
              </div>

              <div className="form-grid mt-12">
                <div className="field">
                  <label>GitHub Repository Slug (owner/repo)</label>
                  <input
                    type="text"
                    className="mono"
                    value={repoSlug}
                    placeholder="owner/repo"
                    onChange={(e) => { invalidateFrom(3); setRepoSlug(e.target.value); }}
                  />
                </div>
                <div className="field">
                  <label>Discord Alert Webhook URL (Optional)</label>
                  <input
                    type="text"
                    value={discordWebhook}
                    onChange={(e) => setDiscordWebhook(e.target.value)}
                    placeholder="https://discord.com/api/webhooks/..."
                  />
                </div>
              </div>

              <div className="flex-between mt-16">
                <button type="button" className="btn" onClick={() => setCurrentStep(2)}>← Back</button>
                <button type="button" className="btn btn-primary" onClick={() => approveAndNext(3)}>
                  Verify &amp; Continue to Step 4/4 →
                </button>
              </div>
            </div>
          )}
          {currentStep === 4 && (
            <div className="card">
              <div className="card-header">
                <div className="card-title">Step 4/4 — Seal Genesis Block 0 &amp; Mint Non-Custodial Vault</div>
                <span className="badge">Immutable Declaration</span>
              </div>

              {!specRevealed ? (
                <div>
                  <div className="callout callout-teal" style={{ fontSize: 13.5, lineHeight: 1.6, padding: 18 }}>
                    "All Day-0 declarations freeze immutably into <strong>Block 0</strong> of the{' '}
                    <strong>Pull Audit Ledger</strong>. Once deposited, phase funds can never be withdrawn off-task except via a formal{' '}
                    <strong>Project Shutdown</strong> that voids the project."
                  </div>
                  <div className="flex-between mt-16">
                    <button type="button" className="btn" onClick={() => setCurrentStep(3)}>← Back</button>
                    <button
                      type="button"
                      className="btn btn-primary"
                      onClick={() => {
                        if (!isStep1Valid || !isStep2Valid || !isStep3Valid) {
                          showToast('Complete and verify Steps 1–3 before reviewing to launch.');
                          return;
                        }
                        setSpecRevealed(true);
                        setVerifiedSteps((prev) => ({ ...prev, 4: true }));
                      }}
                    >
                      Review to Launch
                    </button>
                  </div>
                </div>
              ) : (
                <div>
                  <div className="flex-between">
                    <span className="section-subhead" style={{ margin: 0 }}>
                      Full Build Specification (Block 0 Genesis Snapshot)
                    </span>
                    <span className="badge badge-green">Raw JSON Anchored Under the Hood</span>
                  </div>

                  <table className="spec-table">
                    <tbody>
                      <tr>
                        <td>Company &amp; Auto-Named Vault</td>
                        <td>
                          <strong>{company || '—'}</strong> →{' '}
                          <span className="mono">{company ? `${company} Vault` : '—'}</span>
                        </td>
                      </tr>
                      <tr>
                        <td>Project Name</td>
                        <td>{project || '—'}</td>
                      </tr>
                      <tr>
                        <td>Visibility Tier</td>
                        <td>
                          {visibility === 'public'
                            ? 'Public Mode (Open Seal)'
                            : 'Stealth / Verified Mode (Soulbound IVP Required)'}
                        </td>
                      </tr>
                      <tr>
                        <td>Total Declared Budget</td>
                        <td className="mono">
                          ${totalUsdc.toLocaleString()} USDC + {totalTokens.toLocaleString()} {displayTicker}
                        </td>
                      </tr>
                      <tr>
                        <td>Target Completion Date</td>
                        <td>{targetDate}</td>
                      </tr>
                      <tr>
                        <td>Phase 1 Block 0 Seed</td>
                        <td className="mono">
                          ${p1.usdc.toLocaleString()} USDC + {p1.tokens.toLocaleString()} {displayTicker}
                        </td>
                      </tr>
                      <tr>
                        <td>Reviewer Council</td>
                        <td className="mono">
                          {councilWallets.length === 1 ? '1/1 Solo (+24h Timelock)' : '2/3 Quorum'} (
                          {councilWallets.length} Council Key NFT{councilWallets.length === 1 ? '' : 's'})
                        </td>
                      </tr>
                      <tr>
                        <td>GitHub Block 0 Anchor</td>
                        <td className="mono">{repoSlugClean || '—'}</td>
                      </tr>
                      <tr>
                        <td>Predicted OpsVault Clone</td>
                        <td className="mono">{predictedVaultAddr}</td>
                      </tr>
                      <tr>
                        <td>Commit Provenance Guard</td>
                        <td><span className="badge badge-green">ALWAYS ON (Immutable)</span></td>
                      </tr>
                    </tbody>
                  </table>

                  <div className="callout mt-12 flex-between">
                    <div>
                      <strong>GitHub Root Anchor (<span className="mono">.ridgeline.json</span>):</strong> Commit to{' '}
                      <span className="mono">{repoSlugClean || 'your repo'}</span> upon Base <span className="mono">8453</span> deployment.
                    </div>
                    <button type="button" className="btn btn-sm" onClick={handleDownloadManifest}>
                      Download .ridgeline.json
                    </button>
                  </div>

                  <div className="flex-between mt-16">
                    <button type="button" className="btn" onClick={() => setSpecRevealed(false)}>← Collapse Spec</button>
                    <span className="text-xs">Complete funding &amp; launch in the settlement sidecar →</span>
                  </div>
                </div>
              )}
            </div>
          )}
        </div>

        <aside className="card">
          <div className="card-header">
            <div className="card-title">Build Declaration &amp; Verification</div>
            <span className="badge badge-green">Verified: {verifiedCount}/4</span>
          </div>

          <div className="vault-metric-stack">
            <div className="vault-metric bot">
              <span className="vm-label">1/4 Vault &amp; Budget</span>
              <span className="vm-val" style={{ fontSize: 12 }}>
                {company || 'Not declared'} · ${totalUsdc.toLocaleString()}
              </span>
            </div>
            <div className="vault-metric bot">
              <span className="vm-label">2/4 Phases &amp; Target</span>
              <span className="vm-val" style={{ fontSize: 12 }}>
                {phases.length} Phase{phases.length === 1 ? '' : 's'} · {targetDate}
              </span>
            </div>
            <div className="vault-metric bot">
              <span className="vm-label">3/4 Council &amp; Repo</span>
              <span className="vm-val" style={{ fontSize: 12 }}>
                {councilWallets.length === 1 ? '1/1 Solo' : '2/3 Quorum'} · Guard ON
              </span>
            </div>
            <div className="vault-metric bot">
              <span className="vm-label">4/4 Visibility &amp; Fee</span>
              <span className="vm-val" style={{ fontSize: 12 }}>
                {visibility === 'public' ? 'Public' : 'Stealth'} · ${protocolFeeUsd} Flat
              </span>
            </div>
          </div>

          <button
            type="button"
            className="btn btn-primary"
            style={{ width: '100%' }}
            onClick={() => approveAndNext(currentStep)}
          >
            {verifiedSteps[currentStep] ? `✓ Step ${currentStep}/4 Verified` : `Approve Step ${currentStep}/4`}
          </button>

          {specRevealed && isStep1Valid && isStep2Valid && isStep3Valid && (
            <div className="mt-16" style={{ borderTop: '1px solid var(--border-subtle)', paddingTop: 14 }}>
              <div className="flex-between">
                <span className="section-subhead" style={{ margin: 0 }}>Total Due at Minting</span>
                <span className="badge badge-green mono">{quoteHash}</span>
              </div>

              <div className="vault-metric-stack mt-8">
                <div className="vault-metric mid">
                  <span className="vm-label">Phase 1 Escrow Seed (Post-Mint)</span>
                  <span className="vm-val" style={{ fontSize: 12 }}>
                    ${p1.usdc.toLocaleString()} USDC + {p1.tokens.toLocaleString()} {displayTicker}
                  </span>
                </div>
                <div className="vault-metric bot">
                  <span className="vm-label">Protocol Setup Fee ({visibility === 'public' ? 'Public' : 'Stealth'})</span>
                  <span className="vm-val">${protocolFeeUsd} USDC</span>
                </div>
                <div className="vault-metric top">
                  <span className="vm-label">Block 0 Setup Due Now (+ Gas)</span>
                  <span className="vm-val">${protocolFeeUsd} USDC</span>
                </div>
              </div>

              <div className="flex-gap mt-8">
                <button type="button" className="btn" style={{ flex: 1 }} onClick={handleGenerateQuote}>
                  Generate Quote #
                </button>
                {!isConnected ? (
                  <button
                    type="button"
                    className="btn"
                    style={{ flex: 1 }}
                    onClick={() => connectors[0] && connect({ connector: connectors[0] })}
                  >
                    Connect Seeding Wallet
                  </button>
                ) : wrongNet ? (
                  <button
                    type="button"
                    className="btn btn-amber"
                    style={{ flex: 1 }}
                    onClick={() => switchChain({ chainId: base.id })}
                  >
                    Switch to Base 8453
                  </button>
                ) : (
                  <button type="button" className="btn" style={{ flex: 1 }} onClick={() => setHeadlessOpen((p) => !p)}>
                    {headlessOpen ? 'Hide CLI / Multisig' : 'CLI / Multisig'}
                  </button>
                )}
              </div>

              <div
                className="text-xs mono mt-8"
                style={{ color: isConnected && !wrongNet ? 'var(--accent-emerald)' : 'var(--warn-amber)' }}
              >
                {isConnected && !wrongNet
                  ? `Connected: ${address?.slice(0, 10)}...${address?.slice(-6)} · ${Number(formatUnits(usdcBal, 6)).toLocaleString()} USDC (Base 8453)`
                  : 'Seeding Wallet: Not Connected (Base 8453 required)'}
              </div>

              {headlessOpen && (
                <div className="callout mt-8" style={{ fontSize: 11 }}>
                  <div className="flex-between">
                    <strong>Multisig Fee Buffer (maxFeeUsdc)</strong>
                    <button type="button" className="btn btn-sm" onClick={() => setAllowTierBuffer((p) => !p)}>
                      {allowTierBuffer ? 'Cap: Standard Tier' : 'Cap: Exact Quote'}
                    </button>
                  </div>
                  <pre className="mono mt-8" style={{ whiteSpace: 'pre-wrap', wordBreak: 'break-all', fontSize: 10 }}>
                    {JSON.stringify(headlessBundle, null, 2)}
                  </pre>
                </div>
              )}

              {isConnected && !wrongNet && needsApproval && (
                <button
                  type="button"
                  className="btn btn-amber mt-12"
                  style={{ width: '100%', padding: 10 }}
                  disabled={isWriting || isConfirming}
                  onClick={() =>
                    writeContract(
                      {
                        address: CONTRACTS.usdc,
                        abi: ERC20_MINIMAL_ABI,
                        functionName: 'approve',
                        args: [CONTRACTS.opsVaultFactory, maxFeeUnits],
                      },
                      { onSuccess: () => setTimeout(() => refetchAllow(), 2500) }
                    )
                  }
                >
                  {isWriting || isConfirming ? 'Approving Base USDC…' : `1. Approve ${protocolFeeUsd} USDC Setup Fee`}
                </button>
              )}

              <button
                type="button"
                className="btn btn-primary mt-12"
                style={{ width: '100%', padding: 11, fontSize: 13 }}
                disabled={!isConnected || wrongNet || needsApproval || isWriting || isConfirming}
                onClick={handleLaunchVault}
              >
                {isWriting || isConfirming ? 'MINTING OPSVAULT ON BASE 8453…' : `LAUNCH & SEED OPSVAULT (#${nextVaultId})`}
              </button>

              {writeError && (
                <div className="text-xs mt-8" style={{ color: '#fca5a5' }}>
                  {writeError.message.split('\n')[0]}
                </div>
              )}
            </div>
          )}
        </aside>
      </div>
    </main>
  );
}
