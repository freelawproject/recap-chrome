#!/usr/bin/env node
/**
 * Prepare a release: bump the version and roll the changelog.
 *
 *   node scripts/bump-version.mjs patch|minor|major
 *
 * - Sets the new version in src/manifest.json and package.json.
 * - Moves the entries under "## Upcoming" in CHANGES.md into a new
 *   "### X.Y.Z (YYYY-MM-DD)" section and resets "Upcoming" to its template.
 * - Prints the new version on stdout, and writes `version=X.Y.Z` to
 *   $GITHUB_OUTPUT when run in GitHub Actions.
 *
 * Fails if the changelog has no unreleased entries, since a release with no
 * notes is almost always a mistake.
 *
 * Uses only Node built-ins, so CI can run it without `npm ci`.
 */
import { appendFileSync, readFileSync, writeFileSync } from 'node:fs';

const UPCOMING_TEMPLATE = `## Upcoming

The following changes are not yet released, but are code complete:

Features:
 - None yet

Changes:
 - None yet

Fixes:
 - None yet

For developers:
 - Nothing yet
`;

const PLACEHOLDER = /^\s*-\s+(None|Nothing) yet\s*$/;

function bump(version, part) {
  const m = version.match(/^(\d+)\.(\d+)\.(\d+)$/);
  if (!m) throw new Error(`Can't parse version "${version}"`);
  let [major, minor, patch] = m.slice(1).map(Number);
  if (part === 'major') [major, minor, patch] = [major + 1, 0, 0];
  else if (part === 'minor') [minor, patch] = [minor + 1, 0];
  else if (part === 'patch') patch += 1;
  else throw new Error(`Usage: bump-version.mjs patch|minor|major (got "${part}")`);
  return `${major}.${minor}.${patch}`;
}

/**
 * Replace the first top-level `"version": "..."` in a JSON file, leaving the
 * rest of the file byte-for-byte alone (manifest.json is hand-formatted, so
 * re-serializing it would churn unrelated lines).
 */
function setJsonVersion(path, from, to) {
  const text = readFileSync(path, 'utf8');
  const needle = `"version": "${from}"`;
  if (!text.includes(needle)) throw new Error(`${path} doesn't contain ${needle}`);
  writeFileSync(path, text.replace(needle, `"version": "${to}"`));
}

/**
 * Turn the "Upcoming" section's body into release notes: drop the intro line
 * and every category whose only entry is a "None yet" placeholder.
 */
function releaseNotes(upcomingBody) {
  const blocks = upcomingBody
    .replace(/^The following changes are not yet released.*$/m, '')
    .trim()
    .split(/\n\s*\n/);
  return blocks
    .map((block) => block.split('\n').filter((line) => !PLACEHOLDER.test(line)))
    // A block that is only a "Features:"-style heading has no entries left.
    .filter((lines) => lines.length > 1 || (lines.length === 1 && !/:\s*$/.test(lines[0])))
    .map((lines) => lines.join('\n'))
    .join('\n\n');
}

function rollChangelog(path, version, date) {
  const text = readFileSync(path, 'utf8');
  const start = text.indexOf('## Upcoming');
  if (start === -1) throw new Error(`${path} has no "## Upcoming" section`);
  // The Upcoming section ends at the next release heading ("## " or "### ").
  const rest = text.slice(start + '## Upcoming'.length);
  const endMatch = rest.match(/\n#{2,3} /);
  const body = endMatch ? rest.slice(0, endMatch.index) : rest;
  const after = endMatch ? rest.slice(endMatch.index + 1) : '';

  const notes = releaseNotes(body);
  if (!notes) {
    throw new Error(`${path} has no unreleased entries under "## Upcoming". Add them before releasing.`);
  }
  const rolled =
    text.slice(0, start) + UPCOMING_TEMPLATE + `\n### ${version} (${date})\n\n${notes}\n\n` + after;
  writeFileSync(path, rolled);
}

const part = process.argv[2];
const manifest = JSON.parse(readFileSync('src/manifest.json', 'utf8'));
const pkg = JSON.parse(readFileSync('package.json', 'utf8'));
if (manifest.version !== pkg.version) {
  throw new Error(`src/manifest.json (${manifest.version}) and package.json (${pkg.version}) disagree`);
}
const next = bump(manifest.version, part);
const today = new Date().toISOString().slice(0, 10);

rollChangelog('CHANGES.md', next, today);
setJsonVersion('src/manifest.json', manifest.version, next);
setJsonVersion('package.json', pkg.version, next);

console.log(next);
if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `version=${next}\n`);
