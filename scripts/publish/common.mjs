/**
 * Shared helpers for the release scripts.
 *
 * SECURITY: the publish scripts handle store credentials. They MUST use only
 * Node built-ins (no npm packages), and CI runs them without `npm ci`, so no
 * third-party code ever runs in a process that can see a store secret.
 */
import { readFileSync } from 'node:fs';

/**
 * Read a store's required env vars.
 *
 * Returns null, with a warning, when none of them are set: that store isn't
 * configured yet, so the caller should skip it. Throws when only some are
 * set, because that's a configuration mistake worth failing loudly on.
 */
export function storeEnv(store, names) {
  const values = Object.fromEntries(names.map((n) => [n, process.env[n] ?? '']));
  const missing = names.filter((n) => !values[n]);
  if (missing.length === names.length) {
    // GitHub Actions shows this as a yellow warning on the run.
    console.log(`::warning::${store}: no credentials configured, skipping. See RELEASING.md.`);
    return null;
  }
  if (missing.length) {
    throw new Error(`${store}: missing ${missing.join(', ')}. See RELEASING.md.`);
  }
  return values;
}

/** The extension's version, from src/manifest.json. */
export function manifestVersion() {
  return JSON.parse(readFileSync('src/manifest.json', 'utf8')).version;
}

/** Path of a browser's release zip, as scripts/build.sh names it. */
export function zipPath(browser) {
  return `build/release/${browser}-release.zip`;
}

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Fetch, and fail loudly with the response body on any non-2xx status. */
export async function request(url, init, what) {
  const res = await fetch(url, init);
  if (!res.ok) {
    throw new Error(`${what} failed: HTTP ${res.status} ${await res.text()}`);
  }
  return res;
}

/**
 * Call `check` every `intervalMs` until it returns something other than
 * undefined, and return that. Throws after `timeoutMs`.
 */
export async function poll(what, check, intervalMs = 5000, timeoutMs = 600_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const result = await check();
    if (result !== undefined) return result;
    await sleep(intervalMs);
  }
  throw new Error(`${what}: timed out after ${timeoutMs / 1000}s`);
}

export const base64url = (data) => Buffer.from(data).toString('base64url');
