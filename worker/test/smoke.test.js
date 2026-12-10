import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { createEmptyLedger, validateManifest, verifyLedgerChain } from '../src/ledger.js';
import { executeCommand } from '../src/commands.js';
import { verifyGithubSignature } from '../src/server.js';

const manifest = {
  chainId: 8453,
  vaultAddress: '0x9dd0288004878beb7af051f7d73c3fd88d6e9f2e',
  tokenDecimals: 18,
  councilHandles: ['sasquatch-lead'],
  delegates: [{ handle: 'contracts-lead', pathPrefix: 'contracts/', maxPhaseId: 2 }],
  contributors: {
    alice: '0x1111111111111111111111111111111111111111',
    bob: '0x2222222222222222222222222222222222222222',
    'contracts-lead': '0x3333333333333333333333333333333333333333',
  },
};

assert.equal(validateManifest(manifest).valid, true);
const ledger = createEmptyLedger(manifest.vaultAddress);

// 1. Webhook HMAC check
const raw = Buffer.from('{"test":true}');
const sig = 'sha256=' + crypto.createHmac('sha256', 'sec123').update(raw).digest('hex');
assert.equal(verifyGithubSignature(raw, sig, 'sec123'), true);
assert.equal(verifyGithubSignature(raw, 'sha256=deadbeef', 'sec123'), false);

// 2. Assign + Split + Opt-Out + Hold/Release + Scoped Delegate Approve
const ctx = { manifest, ledger, repoFullName: 'sasquatch/ridgeline', prNumber: 42, prAuthor: 'alice', commitSha: 'abc1234', changedFiles: ['contracts/OpsVault.sol'] };
assert.equal(executeCommand({ ...ctx, actor: 'alice', commentBody: '/ridgeline assign 1 42 2000 500' }).ok, true);
assert.equal(executeCommand({ ...ctx, actor: 'alice', commentBody: '/ridgeline split @alice:50 @bob:30 @contracts-lead:20' }).ok, true);
assert.equal(executeCommand({ ...ctx, actor: 'bob', commentBody: '/ridgeline opt-out' }).ok, true);
assert.equal(executeCommand({ ...ctx, actor: 'sasquatch-lead', commentBody: '/ridgeline hold Needs audit fix' }).ok, true);
assert.equal(executeCommand({ ...ctx, actor: 'contracts-lead', commentBody: '/ridgeline approve' }).ok, false);
assert.equal(executeCommand({ ...ctx, actor: 'sasquatch-lead', commentBody: '/ridgeline release' }).ok, true);

const approved = executeCommand({ ...ctx, actor: 'contracts-lead', commentBody: '/ridgeline approve' });
assert.equal(approved.ok, true);
assert.equal(approved.tx.to, manifest.vaultAddress);
assert.ok(approved.tx.data.startsWith('0x'));

// 3. Council Seal, Amend-Manifest, Shutdown & Tamper Check
assert.equal(executeCommand({ ...ctx, actor: 'sasquatch-lead', commentBody: '/ridgeline seal 1' }).tx.data.length, 74);
assert.equal(executeCommand({ ...ctx, actor: 'sasquatch-lead', commentBody: '/ridgeline amend-manifest Phase 2 scope' }).ok, true);
assert.equal(executeCommand({ ...ctx, actor: 'sasquatch-lead', commentBody: '/ridgeline shutdown Pivot' }).ok, true);
assert.equal(verifyLedgerChain(ledger).valid, true);

ledger.entries[0].payload.usdc = '999999';
assert.equal(verifyLedgerChain(ledger).valid, false);
console.log('ALL_WORKER_SMOKE_TESTS_PASSED (Entries verified:', ledger.entries.length, ')');
