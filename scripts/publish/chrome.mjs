/**
 * Publish build/release/chrome-release.zip to the Chrome Web Store (API v2).
 *
 * Auth is keyless: GitHub Actions' OIDC token is exchanged, through Google
 * Workload Identity Federation, for a short-lived access token of a service
 * account that the Chrome Web Store dashboard trusts. There is no key file,
 * so nothing can leak or expire, and Google only accepts tokens from this
 * repository's `stores` environment on main (the provider's attribute
 * condition; see RELEASING.md). The job needs `id-token: write`.
 *
 * Safe to re-run: if the store already has this version, published or in
 * review, it does nothing.
 *
 * Env:
 *   CWS_WORKLOAD_IDENTITY_PROVIDER  projects/NUMBER/locations/global/workloadIdentityPools/POOL/providers/PROVIDER
 *   CWS_SERVICE_ACCOUNT             the service account's email address
 *   CWS_PUBLISHER_ID                from the Developer Dashboard
 *   CWS_EXTENSION_ID                the item's ID
 *   ACTIONS_ID_TOKEN_REQUEST_URL/TOKEN  set by GitHub when the job has id-token: write
 */
import { readFileSync } from 'node:fs';
import { manifestVersion, poll, request, storeEnv, zipPath } from './common.mjs';

const NAMES = [
  'CWS_WORKLOAD_IDENTITY_PROVIDER',
  'CWS_SERVICE_ACCOUNT',
  'CWS_PUBLISHER_ID',
  'CWS_EXTENSION_ID',
];
const API = 'https://chromewebstore.googleapis.com';

const env = storeEnv('Chrome Web Store', NAMES);
if (env) await publish(env);

/** Trade GitHub's OIDC token for a ten-minute Chrome Web Store token. */
async function accessToken(e) {
  const idUrl = process.env.ACTIONS_ID_TOKEN_REQUEST_URL;
  const idToken = process.env.ACTIONS_ID_TOKEN_REQUEST_TOKEN;
  if (!idUrl || !idToken) {
    throw new Error('No GitHub OIDC token: the publish-chrome job needs `permissions: id-token: write`.');
  }

  // 1. GitHub's signed statement of who is running (repo, environment, ref).
  const provider = `//iam.googleapis.com/${e.CWS_WORKLOAD_IDENTITY_PROVIDER}`;
  const oidcUrl = new URL(idUrl);
  oidcUrl.searchParams.set('audience', `https:${provider}`);
  const oidc = await request(oidcUrl.href, { headers: { Authorization: `Bearer ${idToken}` } }, 'GitHub OIDC token');
  const subjectToken = (await oidc.json()).value;

  // 2. Google STS checks it against the provider's attribute condition.
  const sts = await request(
    'https://sts.googleapis.com/v1/token',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        audience: provider,
        grantType: 'urn:ietf:params:oauth:grant-type:token-exchange',
        requestedTokenType: 'urn:ietf:params:oauth:token-type:access_token',
        scope: 'https://www.googleapis.com/auth/cloud-platform',
        subjectTokenType: 'urn:ietf:params:oauth:token-type:jwt',
        subjectToken,
      }),
    },
    'Google STS token exchange',
  );
  const federated = (await sts.json()).access_token;

  // 3. Act as the service account, with only the Chrome Web Store scope.
  const sa = await request(
    `https://iamcredentials.googleapis.com/v1/projects/-/serviceAccounts/${encodeURIComponent(e.CWS_SERVICE_ACCOUNT)}:generateAccessToken`,
    {
      method: 'POST',
      headers: { Authorization: `Bearer ${federated}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ scope: ['https://www.googleapis.com/auth/chromewebstore'], lifetime: '600s' }),
    },
    'Service account impersonation',
  );
  return (await sa.json()).accessToken;
}

/** Every crxVersion the store reports for the published and in-review revisions. */
function knownVersions(status) {
  const revisions = [status.publishedItemRevisionStatus, status.submittedItemRevisionStatus];
  return revisions
    .flatMap((r) => r?.distributionChannels ?? [])
    .map((c) => c.crxVersion)
    .filter(Boolean);
}

async function publish(e) {
  const version = manifestVersion();
  const token = await accessToken(e);
  const auth = { Authorization: `Bearer ${token}` };
  const item = `publishers/${e.CWS_PUBLISHER_ID}/items/${e.CWS_EXTENSION_ID}`;

  // Make re-runs harmless. The store rejects a version it has already seen,
  // so a manual re-run after a partial failure would otherwise fail here.
  const before = await request(`${API}/v2/${item}:fetchStatus`, { headers: auth }, 'Chrome status');
  if (knownVersions(await before.json()).includes(version)) {
    console.log(`The Chrome Web Store already has ${version}; nothing to do.`);
    return;
  }

  const upload = await request(
    `${API}/upload/v2/${item}:upload`,
    { method: 'POST', headers: { ...auth, 'Content-Type': 'application/zip' }, body: readFileSync(zipPath('chrome')) },
    'Chrome upload',
  );
  let state = (await upload.json()).uploadState;
  console.log(`Chrome upload state: ${state}`);
  // The v2 docs name both IN_PROGRESS and UPLOAD_IN_PROGRESS; accept either.
  if (state === 'UPLOAD_IN_PROGRESS' || state === 'IN_PROGRESS') {
    state = await poll('Chrome upload', async () => {
      const res = await request(`${API}/v2/${item}:fetchStatus`, { headers: auth }, 'Chrome status');
      const s = (await res.json()).lastAsyncUploadState;
      return s && s !== 'IN_PROGRESS' && s !== 'UPLOAD_IN_PROGRESS' ? s : undefined;
    });
  }
  if (state !== 'SUCCEEDED') throw new Error(`Chrome upload ended in state ${state}`);

  const pub = await request(
    `${API}/v2/${item}:publish`,
    {
      method: 'POST',
      headers: { ...auth, 'Content-Type': 'application/json' },
      body: JSON.stringify({ publishType: 'DEFAULT_PUBLISH' }),
    },
    'Chrome publish',
  );
  const result = await pub.json();
  console.log(`Chrome publish response: ${JSON.stringify(result)}`);
  if (result.state === 'REJECTED' || result.state === 'CANCELLED') {
    throw new Error(`Chrome submission ${result.state}`);
  }
  console.log(`Submitted ${version} to the Chrome Web Store. Google reviews it before it goes live.`);
}
