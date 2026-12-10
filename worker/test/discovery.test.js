import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { computeManifestHash } from '../src/ledger.js';
import { handleWebhookEvent } from '../src/server.js';

const testRepo = 'acme-labs/autodiscover-vault';
const cacheFiles = [
  path.resolve('data/acme-labs__autodiscover-vault.manifest.json'),
  path.resolve('data/acme-labs__autodiscover-vault.ledger.json'),
];
for (const f of cacheFiles) if (fs.existsSync(f)) fs.unlinkSync(f);

const validManifest = {
  chainId: 8453,
  vaultAddress: '0x1111111111111111111111111111111111111111',
  tokenDecimals: 18,
  councilHandles: ['alice'],
  delegates: [],
  contributors: { bob: '0x2222222222222222222222222222222222222222' },
};
const expectedHash = computeManifestHash(validManifest);

// 1. Reject tampered manifest whose hash mismatches on-chain OpsVault.manifestHash()
const badRes = await handleWebhookEvent(
  'issue_comment',
  {
    action: 'created',
    repository: { full_name: testRepo, default_branch: 'main' },
    issue: { number: 1, pull_request: {}, user: { login: 'bob' } },
    comment: { user: { login: 'alice' }, body: '/ridgeline approve' },
  },
  {
    fetchManifest: async () => validManifest,
    readManifestHash: async () => '0x' + 'f'.repeat(64),
  }
);
assert.equal(badRes.status, 400);
assert.match(badRes.body.error, /does not match/);

// 2. Accept verified manifest matching on-chain OpsVault.manifestHash() and execute command
const goodRes = await handleWebhookEvent(
  'issue_comment',
  {
    action: 'created',
    repository: { full_name: testRepo, default_branch: 'main' },
    issue: { number: 1, pull_request: {}, user: { login: 'bob' } },
    comment: { user: { login: 'alice' }, body: '/ridgeline approve' },
  },
  {
    fetchManifest: async () => validManifest,
    readManifestHash: async () => expectedHash,
    skipReply: true,
  }
);
assert.equal(goodRes.status, 200);
assert.equal(goodRes.body.handled, true);
assert.equal(goodRes.body.entry.command, 'approve');

for (const f of cacheFiles) if (fs.existsSync(f)) fs.unlinkSync(f);
console.log('AUTO_DISCOVERY_TESTS_PASSED (Hash:', expectedHash, ')');
