import http from 'node:http';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import 'dotenv/config';
import { createEmptyLedger, validateManifest, verifyLedgerChain } from './ledger.js';
import { executeCommand } from './commands.js';
import { discoverVerifiedManifest } from './discovery.js';
import { getGithubAuthToken, isGithubAppConfigured } from './githubAuth.js';

const PORT = Number(process.env.PORT || 8787);
const WEBHOOK_SECRET = process.env.GITHUB_WEBHOOK_SECRET || '';
const DATA_DIR = path.resolve('data');
fs.mkdirSync(DATA_DIR, { recursive: true });

export function verifyGithubSignature(rawBody, sigHeader, secret = WEBHOOK_SECRET) {
  if (!secret) return true;
  if (!sigHeader || !sigHeader.startsWith('sha256=')) return false;
  const expected = 'sha256=' + crypto.createHmac('sha256', secret).update(rawBody).digest('hex');
  const a = Buffer.from(sigHeader, 'utf8');
  const b = Buffer.from(expected, 'utf8');
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

function repoSlugKey(fullName) {
  return fullName.toLowerCase().replace(/[^a-z0-9_.-]+/g, '__');
}

async function loadOrDiscoverRepo(repoFullName, defaultBranch = 'main', options = {}) {
  if (!repoFullName) return { error: 'Missing repository.full_name in webhook payload' };
  const key = repoSlugKey(repoFullName);
  const mPath = path.join(DATA_DIR, `${key}.manifest.json`);
  const lPath = path.join(DATA_DIR, `${key}.ledger.json`);

  let manifest;
  if (!options.forceRefresh && fs.existsSync(mPath)) {
    manifest = JSON.parse(fs.readFileSync(mPath, 'utf8'));
  } else {
    try {
      const discovered = await discoverVerifiedManifest(repoFullName, defaultBranch, options);
      if (!discovered.ok) return { error: discovered.error };
      manifest = discovered.manifest;
      fs.writeFileSync(mPath, JSON.stringify(manifest, null, 2));
    } catch (err) {
      return { error: err.message };
    }
  }

  const check = validateManifest(manifest);
  if (!check.valid) return { error: `Invalid manifest: ${check.errors.join('; ')}` };

  const ledger = fs.existsSync(lPath)
    ? JSON.parse(fs.readFileSync(lPath, 'utf8'))
    : createEmptyLedger(manifest.vaultAddress);
  const chain = verifyLedgerChain(ledger);
  if (!chain.valid) return { error: `Ledger tamper detected at seq #${chain.brokenAtSeq}: ${chain.reason}` };

  return { manifest, ledger, lPath, mPath };
}

async function postGithubReply(repoFullName, prNumber, result, options = {}) {
  if (!result.handled || options.skipReply) return;
  const token = await getGithubAuthToken(repoFullName, options);
  if (!token) return;
  const lines = [`**Ridgeline Protocol:** ${result.message}`];
  if (result.tx) {
    lines.push('', '```json', JSON.stringify({ chainId: 8453, ...result.tx }, null, 2), '```');
  }
  await fetch(`https://api.github.com/repos/${repoFullName}/issues/${prNumber}/comments`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: 'application/vnd.github+json',
      'User-Agent': 'ridgeline-worker',
    },
    body: JSON.stringify({ body: lines.join('\n') }),
  });
}

export async function handleWebhookEvent(event, payload, options = {}) {
  const repoFullName = payload.repository?.full_name;
  const defaultBranch = payload.repository?.default_branch || 'main';
  const mergedOptions = { installationId: payload.installation?.id, ...options };

  if (event === 'push') {
    const pushedBranch = (payload.ref || '').replace(/^refs\/heads\//, '');
    const commits = payload.commits || [];
    const touchedManifest = commits.some((c) =>
      [...(c.added || []), ...(c.modified || [])].includes('.ridgeline.json')
    );
    if (pushedBranch === defaultBranch && touchedManifest) {
      const refreshed = await loadOrDiscoverRepo(repoFullName, defaultBranch, {
        ...mergedOptions,
        forceRefresh: true,
      });
      if (refreshed.error) return { status: 400, body: { ok: false, error: refreshed.error } };
      return { status: 200, body: { ok: true, refreshedManifest: true, vaultAddress: refreshed.manifest.vaultAddress } };
    }
    return { status: 200, body: { ignored: true } };
  }

  const isPrComment = event === 'issue_comment' && payload.action === 'created' && payload.issue?.pull_request;
  const isPrReview = event === 'pull_request_review' && payload.action === 'submitted' && payload.review?.body;
  if (!isPrComment && !isPrReview) return { status: 200, body: { ignored: true } };

  const prNumber = isPrComment ? payload.issue.number : payload.pull_request.number;
  const prAuthor = isPrComment ? payload.issue.user?.login : payload.pull_request.user?.login;
  const actor = isPrComment ? payload.comment?.user?.login : payload.review?.user?.login;
  const commentBody = isPrComment ? payload.comment?.body : payload.review?.body;
  const commitSha = payload.pull_request?.head?.sha || 'HEAD';

  const loaded = await loadOrDiscoverRepo(repoFullName, defaultBranch, mergedOptions);
  if (loaded.error) return { status: 400, body: { ok: false, error: loaded.error } };

  const result = executeCommand({
    manifest: loaded.manifest,
    ledger: loaded.ledger,
    repoFullName,
    prNumber,
    prAuthor,
    commitSha,
    actor,
    commentBody,
  });
  if (result.entry) fs.writeFileSync(loaded.lPath, JSON.stringify(loaded.ledger, null, 2));
  await postGithubReply(repoFullName, prNumber, result, mergedOptions);
  return { status: 200, body: result };
}

const isMain = [process.argv[1], process.env.pm_exec_path]
  .filter(Boolean)
  .some((p) => path.resolve(p) === fileURLToPath(import.meta.url));

if (isMain) {
  http.createServer((req, res) => {
    res.setHeader('Access-Control-Allow-Origin', '*');
    if (req.method === 'OPTIONS') {
      res.writeHead(204).end();
      return;
    }
    if (req.method === 'GET' && req.url === '/health') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      return res.end(
        JSON.stringify({
          ok: true,
          service: 'ridgeline-worker',
          chainId: 8453,
          autoDiscovery: true,
          githubAppConfigured: isGithubAppConfigured(),
        })
      );
    }
    const ledgerMatch = req.method === 'GET' && req.url.match(/^\/ledger\/([a-zA-Z0-9_.-]+)\/([a-zA-Z0-9_.-]+)$/);
    if (ledgerMatch) {
      const slug = repoSlugKey(`${ledgerMatch[1]}/${ledgerMatch[2]}`);
      const lPath = path.join(DATA_DIR, `${slug}.ledger.json`);
      if (!fs.existsSync(lPath)) {
        res.writeHead(404, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({ ok: false, error: 'Ledger not found for repository' }));
      }
      const ledger = JSON.parse(fs.readFileSync(lPath, 'utf8'));
      const chain = verifyLedgerChain(ledger);
      res.writeHead(200, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ ok: true, chainValid: chain.valid, ledger }));
    }
    if (req.method !== 'POST' || req.url !== '/webhook/github') {
      res.writeHead(404).end();
      return;
    }
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', async () => {
      const raw = Buffer.concat(chunks);
      if (!verifyGithubSignature(raw, req.headers['x-hub-signature-256'])) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({ ok: false, error: 'Invalid webhook signature' }));
      }
      const out = await handleWebhookEvent(req.headers['x-github-event'], JSON.parse(raw.toString('utf8')));
      res.writeHead(out.status, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(out.body));
    });
  }).listen(PORT, '127.0.0.1', () => console.log(`ridgeline-worker listening on 127.0.0.1:${PORT}`));
}
