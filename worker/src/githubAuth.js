import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const tokenCache = new Map();

export function isGithubAppConfigured() {
  const appId = process.env.GITHUB_APP_ID || '';
  const keyPath = process.env.GITHUB_PRIVATE_KEY_PATH || './github-app.pem';
  return Boolean(appId && fs.existsSync(path.resolve(keyPath)));
}

export function createAppJwt(appId = process.env.GITHUB_APP_ID, pemOverride = null) {
  const keyPath = process.env.GITHUB_PRIVATE_KEY_PATH || './github-app.pem';
  const privateKeyPem = pemOverride || fs.readFileSync(path.resolve(keyPath), 'utf8');
  const now = Math.floor(Date.now() / 1000);
  const header = Buffer.from(JSON.stringify({ alg: 'RS256', typ: 'JWT' })).toString('base64url');
  const payload = Buffer.from(
    JSON.stringify({ iat: now - 60, exp: now + 540, iss: String(appId) })
  ).toString('base64url');
  const unsigned = `${header}.${payload}`;
  const signature = crypto
    .createSign('RSA-SHA256')
    .update(unsigned)
    .end()
    .sign(privateKeyPem, 'base64url');
  return `${unsigned}.${signature}`;
}

export async function getGithubAuthToken(repoFullName, options = {}) {
  if (options.githubToken) return options.githubToken;

  if (repoFullName && isGithubAppConfigured()) {
    const cacheKey = repoFullName.toLowerCase();
    const cached = tokenCache.get(cacheKey);
    if (cached && Date.now() < cached.expiresAtMs - 120_000) {
      return cached.token;
    }

    const jwt = createAppJwt();
    const ghHeaders = {
      Authorization: `Bearer ${jwt}`,
      Accept: 'application/vnd.github+json',
      'User-Agent': 'ridgeline-worker',
    };

    let installationId = options.installationId;
    if (!installationId) {
      const instRes = await fetch(
        `https://api.github.com/repos/${repoFullName}/installation`,
        { headers: ghHeaders }
      );
      if (!instRes.ok) {
        throw new Error(
          `Ridgeline GitHub App is not installed on ${repoFullName} (HTTP ${instRes.status})`
        );
      }
      const instData = await instRes.json();
      installationId = instData.id;
    }

    const tokRes = await fetch(
      `https://api.github.com/app/installations/${installationId}/access_tokens`,
      { method: 'POST', headers: ghHeaders }
    );
    if (!tokRes.ok) {
      throw new Error(
        `Failed to mint GitHub App installation token for ${repoFullName} (HTTP ${tokRes.status})`
      );
    }
    const tokData = await tokRes.json();
    tokenCache.set(cacheKey, {
      token: tokData.token,
      expiresAtMs: Date.parse(tokData.expires_at),
    });
    return tokData.token;
  }

  return process.env.GITHUB_TOKEN || '';
}
