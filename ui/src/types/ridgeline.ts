export type ViewMode = 'intake' | 'ops' | 'seal';
export type VisibilityMode = 'public' | 'stealth';
export type RepoMode = 'existing' | 'spinup';
export type TokenSourceMode = 'timberline_auto' | 'timberline_grab' | 'byot';
export type PhaseLight = 'red' | 'amber' | 'green';
export type BudgetOutcome = 'Below Budget' | 'Targeted Budget' | 'Over Budget';
export type TaskStatus =
  | 'pending_gate1'
  | 'active'
  | 'pr_ready'
  | 'settled'
  | 'revoked_pending_rollover';

export interface BuildPhase {
  id: number;
  name: string;
  scope: string;
  usdc: number;
  tokens: number;
  status: PhaseLight;
  budgetOutcome: BudgetOutcome;
  overrunDelta: number;
  showScorecard: boolean;
}

export interface SubTaskItem {
  id: string;
  handle: string;
  wallet: string;
  usdc: number;
}

export interface BuildTask {
  id: string;
  phaseId: number;
  title: string;
  scope: string;
  usdc: number;
  tokens: number;
  mode: 'lead' | 'public';
  leadHandle: string;
  leadWallet: string;
  nftRevoked: boolean;
  status: TaskStatus;
  overrunFlag: boolean;
  overrunAmount: number;
  provenanceClean: boolean;
  provenanceNotes: string;
  subtasks: SubTaskItem[];
}

export interface ProvenBuilder {
  handle: string;
  wallet: string;
  receipts: number;
  vaults: number;
  revocations: number;
  tags: string;
  settledUsdc: number;
}

export interface AuditEvent {
  block: string;
  timestamp: string;
  event: string;
  actor: string;
  details: string;
}

export interface SavedQuoteSnapshot {
  quoteHash: string;
  company: string;
  project: string;
  summary: string;
  totalUsdc: number;
  totalTokens: number;
  ticker: string;
  tokenSource: TokenSourceMode;
  tokenAddr: string;
  visibility: VisibilityMode;
  targetMonth: string;
  targetDay: string;
  targetYear: string;
  phases: BuildPhase[];
  councilWallets: string[];
  repoMode: RepoMode;
  repoSlug: string;
  discordWebhook: string;
}
