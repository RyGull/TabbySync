// TabbySync — Copyright (c) 2026 Ryan Gulliver. All rights reserved.
// Personal, non-commercial use only. No redistribution. See LICENSE.

// restore-urls.test.js — what a synced tab list can make the browser do.
//
// A list comes from the sync destination, so whoever can write there chooses
// its URLs and favicons. Restoring opens the URLs; showing the page loads the
// favicons. Neither should run script or inline documents written by someone
// else, or make the browser fetch arbitrary non-https addresses.

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { webcrypto } from 'node:crypto';

globalThis.self = globalThis;
if (!globalThis.crypto) globalThis.crypto = webcrypto;
globalThis.chrome = { storage: { local: { get: async () => ({}), set: async () => {} } } };
globalThis.self.TabbySyncConfig = { getConfig: async () => ({ tabs: {} }), setConfig: async () => {}, sanitizeSyncName: (n) => n || '' };
await import('../shared/providers.js');
await import('../tabs/storage.js');
const { openableUrl, displayableFavicon } = globalThis.self.TabbySync;

const js = readFileSync(new URL('../tabs/tablist.js', import.meta.url), 'utf8');

test('pages a tab can really hold are still restored', () => {
  for (const url of ['https://example.com/a?b#c', 'http://localhost:8080/', 'file:///C:/notes/today.pdf',
    'chrome://settings/', 'about:config', 'chrome-extension://abc/page.html', 'moz-extension://abc/x.html',
    'ftp://example.com/pub/']) {
    assert.equal(openableUrl(url), true, url);
  }
});

test('script and inline-document URLs are never opened, however they are spelled', () => {
  for (const url of ['javascript:alert(1)', 'JavaScript:alert(1)', ' javascript:alert(1)', 'java\tscript:alert(1)',
    'java\nscript:alert(1)', 'data:text/html,<script>alert(1)</script>', 'DATA:text/html;base64,PHNjcmlwdD4=',
    'vbscript:msgbox(1)', 'blob:https://example.com/0b1c', 'not a url', '', null, undefined, 42]) {
    assert.equal(openableUrl(url), false, JSON.stringify(url));
  }
});

test('favicons: https and inline images load; anything else falls back', () => {
  const png = 'data:image/png;base64,iVBORw0KGgo=';
  assert.equal(displayableFavicon('https://example.com/favicon.ico'), 'https://example.com/favicon.ico');
  assert.equal(displayableFavicon(png), png);
  assert.equal(displayableFavicon('data:image/svg+xml,<svg/>'), 'data:image/svg+xml,<svg/>');
  for (const url of ['http://192.168.1.1/x.png', 'file:///etc/passwd', 'chrome://favicon/https://a',
    'data:text/html,<b>x</b>', 'javascript:1', 'ftp://example.com/i.ico', 'nonsense', '', undefined, {}]) {
    assert.equal(displayableFavicon(url), '', JSON.stringify(url));
  }
});

test('every way the tab-list page opens a tab goes through the check', () => {
  // The three primitives everything else calls...
  const body = (name) => js.slice(js.indexOf(`function ${name}(`), js.indexOf(`function ${name}(`) + 400);
  assert.match(body('createInBatches'), /urls = urls\.filter\(TabbySync\.openableUrl\);/);
  assert.match(body('openTabs'), /urls\.filter\(TabbySync\.openableUrl\)\.forEach/);
  assert.match(body('openBackground'), /if \(!TabbySync\.openableUrl\(url\)\) return;/);
  // ...and nothing creates a tab around them.
  assert.equal((js.match(/chrome\.tabs\.create\(/g) || []).length, 3,
    'a new chrome.tabs.create() call must go through openableUrl too');
  // A refused row gets no href, so a ctrl/middle-click can't bypass it.
  assert.match(js, /if \(TabbySync\.openableUrl\(tab\.url\)\) \{\s*a\.href = tab\.url;/);
  assert.doesNotMatch(js, /^ {4}a\.href = tab\.url;/m);
  // Single-tab restore doesn't count a refused link as restored.
  assert.match(body('restoreTab'), /if \(!TabbySync\.openableUrl\(tab\.url\)\) return;/);
  // Favicons are filtered before they're loaded.
  assert.match(js, /fav\.src = TabbySync\.displayableFavicon\(tab\.favIconUrl\) \|\| faviconFallback\(\);/);
});

test('favicons are fetched without a Referer, and only for rows on screen', () => {
  const block = js.slice(js.indexOf('var fav = el("img", "fav");'), js.indexOf('li.appendChild(fav);'));
  const src = block.indexOf('fav.src =');
  for (const line of ['fav.referrerPolicy = "no-referrer";', 'fav.loading = "lazy";']) {
    const at = block.indexOf(line);
    assert.ok(at > 0 && at < src, `${line} must be set before src, or the first request goes out without it`);
  }
});
