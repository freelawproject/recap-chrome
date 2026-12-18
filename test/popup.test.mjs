import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';

// The browser loads these as ES modules while this repo defaults to CommonJS.
async function browserModule(path) {
  const source = await readFile(new URL(path, import.meta.url), 'utf8');
  return import('data:text/javascript,' + encodeURIComponent(source));
}

test('receipt cookie lookup ignores non-PACER tabs and handles withheld host permission', async () => {
  const { readPacerReceiptPreference } = await browserModule('../src/utils/url_and_cookie_helpers.js');
  const calls = [];
  const runtime = {};
  globalThis.chrome = {
    runtime,
    cookies: { get(options, callback) { calls.push(options); callback({ value: 'receipt=N' }); } },
  };
  try {
    for (const url of [undefined, 'https://chatgpt.com/', 'chrome://extensions/',
      'https://ecf.dcd.uscourts.gov.example.org/', 'https://ca1-showdoc.azurewebsites.us/']) {
      readPacerReceiptPreference(url, (value) => assert.equal(value, null));
    }
    assert.deepEqual(calls, []);
    const url = 'https://ecf.dcd.uscourts.gov/';
    readPacerReceiptPreference(url, (value) => assert.equal(value.value, 'receipt=N'));
    assert.deepEqual(calls, [{ url, name: 'PacerPref' }]);
    runtime.lastError = { message: 'No host permissions' };
    readPacerReceiptPreference(url, (value) => assert.equal(value, null));
  } finally {
    delete globalThis.chrome;
  }
});

test('popup preserves Archive, Settings, and Donate in that order', async () => {
  const html = await readFile(new URL('../src/options.html', import.meta.url), 'utf8');
  const tabList = html.match(/<nav class="popup-tabs".*?<\/nav>/s)[0];
  assert.deepEqual([...tabList.matchAll(/aria-controls="([^"]*)"/g)].map((m) => m[1]),
    ['nav-recap', 'nav-settings', 'nav-donate']);
  for (const panel of ['nav-recap', 'nav-settings', 'nav-donate'])
    assert.match(html, new RegExp('id="' + panel + '"[^>]*aria-labelledby="' + panel + '-tab"'));
  assert.equal([...html.matchAll(/id="nav-recap-tab"/g)].length, 1);
});
