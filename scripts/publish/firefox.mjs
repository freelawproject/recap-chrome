/**
 * Publish build/release/firefox-release.zip to addons.mozilla.org (AMO API
 * v5), listed channel, with the source zip attached for reviewers.
 *
 * Safe to re-run: if AMO already has this version, it does nothing.
 *
 * Env:
 *   AMO_JWT_ISSUER  "user:12345:67" from AMO's API key page
 *   AMO_JWT_SECRET  the matching secret
 *   SOURCE_ZIP      path to the source archive (CI makes it with git archive)
 */
import { createHmac, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { base64url, manifestVersion, poll, request, storeEnv, zipPath } from './common.mjs';

const API = 'https://addons.mozilla.org/api/v5';

const env = storeEnv('Firefox Add-ons', ['AMO_JWT_ISSUER', 'AMO_JWT_SECRET']);
if (env) await publish(env);

/** AMO wants a fresh JWT (HS256, at most five minutes) for each request. */
function jwt(issuer, secret) {
  const now = Math.floor(Date.now() / 1000);
  const header = base64url(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const claims = base64url(JSON.stringify({ iss: issuer, jti: randomUUID(), iat: now, exp: now + 240 }));
  const sig = createHmac('sha256', secret).update(`${header}.${claims}`).digest('base64url');
  return `${header}.${claims}.${sig}`;
}

async function publish(e) {
  const auth = () => ({ Authorization: `JWT ${jwt(e.AMO_JWT_ISSUER, e.AMO_JWT_SECRET)}` });
  const manifest = JSON.parse(readFileSync('src/manifest.json', 'utf8'));
  const addon = `${API}/addons/addon/${encodeURIComponent(manifest.browser_specific_settings.gecko.id)}`;
  const version = manifestVersion();

  // Make re-runs harmless: AMO rejects a version number it has already seen.
  const existing = await request(`${addon}/versions/?filter=all_with_unlisted`, { headers: auth() }, 'AMO versions');
  if ((await existing.json()).results.some((v) => v.version === version)) {
    console.log(`AMO already has ${version}; nothing to do.`);
    return;
  }

  const file = zipPath('firefox');
  const form = new FormData();
  form.append('upload', new Blob([readFileSync(file)], { type: 'application/zip' }), file.split('/').pop());
  form.append('channel', 'listed');
  const up = await request(`${API}/addons/upload/`, { method: 'POST', headers: auth(), body: form }, 'AMO upload');
  const { uuid } = await up.json();
  console.log(`AMO upload ${uuid}; waiting for validation...`);

  const result = await poll('AMO validation', async () => {
    const res = await request(`${API}/addons/upload/${uuid}/`, { headers: auth() }, 'AMO upload status');
    const body = await res.json();
    return body.processed ? body : undefined;
  });
  if (!result.valid) throw new Error(`AMO validation failed: ${JSON.stringify(result.validation)}`);

  const versionForm = new FormData();
  versionForm.append('upload', uuid);
  const source = process.env.SOURCE_ZIP;
  if (source) {
    versionForm.append('source', new Blob([readFileSync(source)], { type: 'application/zip' }), 'source.zip');
  } else {
    console.log('::warning::SOURCE_ZIP not set; AMO reviewers may ask for source code.');
  }
  const created = await request(`${addon}/versions/`, { method: 'POST', headers: auth(), body: versionForm }, 'AMO create version');
  const v = await created.json();
  console.log(`Submitted ${v.version} to AMO. Mozilla may review it before it goes live.`);
}
