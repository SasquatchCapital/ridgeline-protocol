import crypto from 'node:crypto';
import { isAddress, isHex, keccak256, stringToHex } from 'viem';

export const GENESIS_HASH = '0x' + '0'.repeat(64);

export function sha256Hex(input) {
  return '0x' + crypto.createHash('sha256').update(input).digest('hex');
}

export function canonicalJson(obj) {
  if (obj === null || typeof obj !== 'object') return JSON.stringify(obj);
  if (Array.isArray(obj)) return '[' + obj.map(canonicalJson).join(',') + ']';
  const keys = Object.keys(obj).sort();
  return '{' + keys.map((k) => JSON.stringify(k) + ':' + canonicalJson(obj[k])).join(',') + '}';
}

export function computeManifestHash(manifest) {
  return keccak256(stringToHex(canonicalJson(manifest)));
}

export function computePrCommitHash(repoFullName, prNumber, commitSha) {
  return keccak256(stringToHex(`${repoFullName.toLowerCase()}#pr-${prNumber}@${commitSha.toLowerCase()}`));
}

export function validateManifest(manifest) {
  const errors = [];
  if (!manifest || typeof manifest !== 'object') return { valid: false, errors: ['Missing manifest object'] };
  if (manifest.chainId !== 8453) errors.push('chainId must be 8453 (Base Mainnet)');
  if (!isAddress(manifest.vaultAddress || '')) errors.push('Invalid vaultAddress');
  if (!Array.isArray(manifest.councilHandles) || manifest.councilHandles.length === 0) {
    errors.push('councilHandles must be a non-empty array');
  }
  const contributors = manifest.contributors || {};
  for (const [handle, wallet] of Object.entries(contributors)) {
    if (!isAddress(wallet)) errors.push(`Invalid wallet for @${handle}: ${wallet}`);
  }
  return { valid: errors.length === 0, errors };
}

export function checkActorAuthorization(manifest, actorHandle, changedFiles = [], phaseId = null) {
  const actor = actorHandle.replace(/^@/, '').toLowerCase();
  const council = (manifest.councilHandles || []).map((h) => h.replace(/^@/, '').toLowerCase());
  if (council.includes(actor)) {
    return { authorized: true, role: 'council' };
  }
  const delegates = manifest.delegates || [];
  for (const d of delegates) {
    if (d.handle.replace(/^@/, '').toLowerCase() !== actor) continue;
    if (phaseId !== null && d.maxPhaseId && Number(phaseId) > Number(d.maxPhaseId)) continue;
    if (d.pathPrefix && changedFiles.length > 0) {
      const allInScope = changedFiles.every((f) => f.startsWith(d.pathPrefix));
      if (!allInScope) continue;
    }
    return { authorized: true, role: `delegate(${d.pathPrefix || '*'})` };
  }
  return { authorized: false, role: 'contributor' };
}

export function createEmptyLedger(vaultAddress) {
  return {
    version: 1,
    vaultAddress,
    headHash: GENESIS_HASH,
    entries: [],
    prs: {},
  };
}

export function appendLedgerEntry(ledger, { actor, command, prNumber, commitSha, payload }) {
  const seq = ledger.entries.length + 1;
  const prevHash = ledger.headHash || GENESIS_HASH;
  const base = {
    seq,
    timestamp: new Date().toISOString(),
    actor: actor.replace(/^@/, '').toLowerCase(),
    command,
    prNumber: Number(prNumber),
    commitSha: commitSha || 'HEAD',
    payload,
    prevHash,
  };
  const entryHash = sha256Hex(canonicalJson(base));
  const entry = { ...base, entryHash };
  ledger.entries.push(entry);
  ledger.headHash = entryHash;
  return entry;
}

export function verifyLedgerChain(ledger) {
  let expectedPrev = GENESIS_HASH;
  for (const entry of ledger.entries) {
    if (entry.prevHash !== expectedPrev) {
      return { valid: false, brokenAtSeq: entry.seq, reason: 'prevHash mismatch' };
    }
    const { entryHash, ...rest } = entry;
    const recomputed = sha256Hex(canonicalJson(rest));
    if (!isHex(entryHash) || recomputed !== entryHash) {
      return { valid: false, brokenAtSeq: entry.seq, reason: 'entryHash tamper detected' };
    }
    expectedPrev = entryHash;
  }
  if (ledger.headHash !== expectedPrev) {
    return { valid: false, brokenAtSeq: ledger.entries.length, reason: 'headHash mismatch' };
  }
  return { valid: true, count: ledger.entries.length, headHash: ledger.headHash };
}
