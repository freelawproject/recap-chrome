#!/usr/bin/env node
/**
 * Print the CHANGES.md notes for one version, for the GitHub release body.
 *
 *   node scripts/release-notes.mjs 2.8.10
 *
 * Prints everything under the "### 2.8.10 (...)" (or "## 2.8.10") heading,
 * up to the next release heading. Fails if the version has no section, so a
 * release can't go out with a changelog that wasn't rolled.
 */
import { readFileSync } from 'node:fs';

const version = process.argv[2];
if (!version) throw new Error('Usage: release-notes.mjs VERSION');

const lines = readFileSync('CHANGES.md', 'utf8').split('\n');
const escaped = version.replace(/\./g, '\\.');
const start = lines.findIndex((l) => new RegExp(`^#{2,3} ${escaped}(\\s|$)`).test(l));
if (start === -1) throw new Error(`CHANGES.md has no section for ${version}`);
let end = lines.findIndex((l, i) => i > start && /^#{2,3} /.test(l));
if (end === -1) end = lines.length;

console.log(lines.slice(start + 1, end).join('\n').trim());
