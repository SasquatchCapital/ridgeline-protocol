import fs from 'node:fs';
import { encodeFunctionData, isAddress, parseUnits } from 'viem';
import { appendLedgerEntry, checkActorAuthorization, computeManifestHash, computePrCommitHash } from './ledger.js';

const OPS_VAULT_ABI = JSON.parse(fs.readFileSync('/home/behemoth/ridgeline-contracts/abi/OpsVault.json', 'utf8'));

export const SUPPORTED_COMMANDS = [
  'status', 'quote', 'assign', 'split', 'opt-out', 'approve', 'hold', 'release', 'seal', 'amend-manifest', 'shutdown',
];

export function parseSlashCommand(body = '') {
  const line = body.split(/\r?\n/).map((l) => l.trim()).find((l) => /^\/ridgeline(?:\s|$)/i.test(l));
  if (!line) return null;
  const tokens = line.split(/\s+/).slice(1);
  return { raw: line, cmd: (tokens[0] || 'status').toLowerCase(), args: tokens.slice(1) };
}

function resolveRecipients(manifest, prState, tokenDecimals = 18) {
  const contributors = manifest.contributors || {};
  const entries = prState.splits?.length ? prState.splits : [{ handle: prState.author, bps: 10000 }];
  const active = entries.filter((e) => !prState.optOuts?.includes(e.handle));
  if (!active.length) return { recipients: [], usdcAmounts: [], tokenAmounts: [], missingWallets: [] };

  const totalBps = active.reduce((s, e) => s + e.bps, 0);
  const totalUsdc = parseUnits(String(prState.usdc || '0'), 6);
  const totalTok = parseUnits(String(prState.token || '0'), tokenDecimals);
  const recipients = [], usdcAmounts = [], tokenAmounts = [], missingWallets = [];
  let remUsdc = totalUsdc, remTok = totalTok;

  active.forEach((item, idx) => {
    const wallet = contributors[item.handle];
    if (!wallet || !isAddress(wallet)) { missingWallets.push(item.handle); return; }
    const last = idx === active.length - 1;
    const uShare = last ? remUsdc : (totalUsdc * BigInt(item.bps)) / BigInt(totalBps);
    const tShare = last ? remTok : (totalTok * BigInt(item.bps)) / BigInt(totalBps);
    remUsdc -= uShare;
    remTok -= tShare;
    recipients.push(wallet);
    usdcAmounts.push(uShare);
    tokenAmounts.push(tShare);
  });
  return { recipients, usdcAmounts, tokenAmounts, missingWallets };
}

export function executeCommand({ manifest, ledger, repoFullName, prNumber, prAuthor, commitSha, changedFiles = [], actor, commentBody }) {
  const parsed = parseSlashCommand(commentBody);
  if (!parsed) return { handled: false };
  if (!SUPPORTED_COMMANDS.includes(parsed.cmd)) {
    return { handled: true, ok: false, message: `Unknown command \`/ridgeline ${parsed.cmd}\`. Valid: ${SUPPORTED_COMMANDS.join(', ')}` };
  }

  const prKey = String(prNumber);
  const actorClean = actor.replace(/^@/, '').toLowerCase();
  const authorClean = (prAuthor || actorClean).replace(/^@/, '').toLowerCase();
  const pr = ledger.prs[prKey] || {
    prNumber: Number(prNumber), author: authorClean, phaseId: 1, milestoneId: Number(prNumber),
    usdc: '0', token: '0', splits: null, optOuts: [], held: false, holdReason: '', approvals: [],
  };
  ledger.prs[prKey] = pr;

  const auth = checkActorAuthorization(manifest, actorClean, changedFiles, pr.phaseId);
  const isAuthor = actorClean === pr.author;

  if (parsed.cmd === 'status') {
    return { handled: true, ok: true, message: `PR #${prNumber} | Phase ${pr.phaseId} M-${pr.milestoneId} | ${pr.usdc} USDC | Held: ${pr.held} | OptOuts: ${pr.optOuts.join(',') || 'none'} | Ledger: \`${ledger.headHash.slice(0, 12)}…\`` };
  }

  if (parsed.cmd === 'opt-out') {
    if (!pr.optOuts.includes(actorClean)) pr.optOuts.push(actorClean);
    const entry = appendLedgerEntry(ledger, { actor: actorClean, command: 'opt-out', prNumber, commitSha, payload: { handle: actorClean } });
    return { handled: true, ok: true, entry, message: `@${actorClean} opted out of payout for PR #${prNumber}.` };
  }

  if (parsed.cmd === 'assign') {
    if (!auth.authorized && !isAuthor) return { handled: true, ok: false, message: `Unauthorized: @${actorClean} cannot assign PR #${prNumber}.` };
    const [phaseArg, msArg, usdcArg, tokArg = '0'] = parsed.args;
    if (!phaseArg || !msArg || !usdcArg) return { handled: true, ok: false, message: 'Usage: `/ridgeline assign <phaseId> <milestoneId> <usdc> [token]`' };
    pr.phaseId = Number(phaseArg);
    pr.milestoneId = Number(msArg);
    pr.usdc = String(usdcArg);
    pr.token = String(tokArg);
    const entry = appendLedgerEntry(ledger, { actor: actorClean, command: 'assign', prNumber, commitSha, payload: { phaseId: pr.phaseId, milestoneId: pr.milestoneId, usdc: pr.usdc, token: pr.token } });
    return { handled: true, ok: true, entry, message: `Assigned PR #${prNumber} → Phase #${pr.phaseId}, Milestone #${pr.milestoneId} (${pr.usdc} USDC).` };
  }

  if (parsed.cmd === 'split') {
    if (!auth.authorized && !isAuthor) return { handled: true, ok: false, message: `Unauthorized: @${actorClean} cannot split PR #${prNumber}.` };
    const splits = parsed.args.map((t) => {
      const [h, pct] = t.split(':');
      return { handle: h.replace(/^@/, '').toLowerCase(), bps: Math.round(Number(pct) * 100) };
    });
    if (!splits.length || splits.reduce((s, x) => s + x.bps, 0) !== 10000) {
      return { handled: true, ok: false, message: 'Split percentages must sum to 100 (e.g. `@alice:60 @bob:40`).' };
    }
    pr.splits = splits;
    const entry = appendLedgerEntry(ledger, { actor: actorClean, command: 'split', prNumber, commitSha, payload: { splits } });
    return { handled: true, ok: true, entry, message: `Updated split for PR #${prNumber}: ${splits.map((s) => `@${s.handle} (${s.bps / 100}%)`).join(', ')}.` };
  }

  if (parsed.cmd === 'hold' || parsed.cmd === 'release') {
    if (!auth.authorized) return { handled: true, ok: false, message: `Council or scoped delegate required for \`${parsed.cmd}\`.` };
    pr.held = parsed.cmd === 'hold';
    pr.holdReason = pr.held ? parsed.args.join(' ') || 'Manual council hold' : '';
    const entry = appendLedgerEntry(ledger, { actor: actorClean, command: parsed.cmd, prNumber, commitSha, payload: { held: pr.held, reason: pr.holdReason } });
    return { handled: true, ok: true, entry, message: pr.held ? `Settlement HELD on PR #${prNumber}: ${pr.holdReason}` : `Hold RELEASED on PR #${prNumber}.` };
  }

  if (parsed.cmd === 'quote' || parsed.cmd === 'approve') {
    if (parsed.cmd === 'approve' && !auth.authorized) return { handled: true, ok: false, message: `Council or scoped delegate required to approve PR #${prNumber}.` };
    if (pr.held) return { handled: true, ok: false, message: `PR #${prNumber} is currently HELD (${pr.holdReason}). Run \`/ridgeline release\` first.` };
    const { recipients, usdcAmounts, tokenAmounts, missingWallets } = resolveRecipients(manifest, pr, manifest.tokenDecimals ?? 18);
    if (missingWallets.length) return { handled: true, ok: false, message: `Missing Base wallet in .ridgeline.json for: ${missingWallets.map((w) => '@' + w).join(', ')}` };
    const prCommitHash = computePrCommitHash(repoFullName, prNumber, commitSha);
    const calldata = recipients.length
      ? encodeFunctionData({
          abi: OPS_VAULT_ABI,
          functionName: 'proposeSettlement',
          args: [BigInt(pr.phaseId), BigInt(pr.milestoneId), prCommitHash, recipients, usdcAmounts, tokenAmounts],
        })
      : null;

    if (parsed.cmd === 'approve') {
      if (!pr.approvals.includes(actorClean)) pr.approvals.push(actorClean);
      const entry = appendLedgerEntry(ledger, { actor: actorClean, command: 'approve', prNumber, commitSha, payload: { role: auth.role, prCommitHash, recipients } });
      return { handled: true, ok: true, entry, tx: calldata ? { to: manifest.vaultAddress, data: calldata, value: '0' } : null, message: `Approved PR #${prNumber} (${auth.role}). Ready for OpsVault council execution.` };
    }
    return { handled: true, ok: true, tx: calldata ? { to: manifest.vaultAddress, data: calldata, value: '0' } : null, message: `Quote ready for PR #${prNumber} (${recipients.length} recipient(s), ${pr.usdc} USDC).` };
  }

  if (parsed.cmd === 'seal') {
    if (auth.role !== 'council') return { handled: true, ok: false, message: 'Council role required for `/ridgeline seal <proposalId>`.' };
    const propId = parsed.args[0];
    if (!propId) return { handled: true, ok: false, message: 'Usage: `/ridgeline seal <proposalId>`' };
    const calldata = encodeFunctionData({ abi: OPS_VAULT_ABI, functionName: 'approveSettlement', args: [BigInt(propId)] });
    const entry = appendLedgerEntry(ledger, { actor: actorClean, command: 'seal', prNumber, commitSha, payload: { proposalId: Number(propId) } });
    return { handled: true, ok: true, entry, tx: { to: manifest.vaultAddress, data: calldata, value: '0' }, message: `Generated \`approveSettlement(${propId})\` calldata for OpsVault ${manifest.vaultAddress}.` };
  }

  if (parsed.cmd === 'amend-manifest') {
    if (auth.role !== 'council') return { handled: true, ok: false, message: 'Council role required for `/ridgeline amend-manifest`.' };
    const reason = parsed.args.join(' ') || `PR #${prNumber} manifest update`;
    const newHash = computeManifestHash(manifest);
    const calldata = encodeFunctionData({ abi: OPS_VAULT_ABI, functionName: 'amendManifest', args: [newHash, reason] });
    const entry = appendLedgerEntry(ledger, { actor: actorClean, command: 'amend-manifest', prNumber, commitSha, payload: { newHash, reason } });
    return { handled: true, ok: true, entry, tx: { to: manifest.vaultAddress, data: calldata, value: '0' }, message: `New manifestHash \`${newHash}\` encoded for sponsor \`amendManifest\`.` };
  }

  if (parsed.cmd === 'shutdown') {
    if (auth.role !== 'council') return { handled: true, ok: false, message: 'Council role required for `/ridgeline shutdown <reason>`.' };
    const reason = parsed.args.join(' ') || `Emergency shutdown via PR #${prNumber}`;
    const calldata = encodeFunctionData({ abi: OPS_VAULT_ABI, functionName: 'triggerShutdown', args: [reason] });
    const entry = appendLedgerEntry(ledger, { actor: actorClean, command: 'shutdown', prNumber, commitSha, payload: { reason } });
    return { handled: true, ok: true, entry, tx: { to: manifest.vaultAddress, data: calldata, value: '0' }, message: `Emergency \`triggerShutdown\` calldata generated for council multisig.` };
  }

  return { handled: false };
}
