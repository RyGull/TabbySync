// TabbySync — Copyright (c) 2026 Ryan Gulliver. All rights reserved.
// Personal, non-commercial use only. No redistribution. See LICENSE.

// server-exposure.test.js — spotting a self-hosted folder that gives away its
// access code (an INSTALL.txt from a bundle before 1.6.19) or its data (a web
// server that ignores .htaccess). It must only ever report what it can prove:
// telling someone to rotate their token because their host answers every
// missing file with a 200 page would be its own kind of harm.

import test from 'node:test';
import assert from 'node:assert/strict';

globalThis.self = globalThis;
const notifications = [];
globalThis.chrome = {
  runtime: { getURL: (p) => 'chrome-extension://x/' + p, lastError: undefined },
  notifications: { create: (id, opts, cb) => { notifications.push(opts); if (cb) cb(); } },
};
let CFG = {};
globalThis.self.TabbySyncConfig = {
  getConfig: async () => CFG,
  sanitizeSyncName: (n) => n || '',
};
await import('../shared/server-exposure.js');
const X = globalThis.self.TabbySyncServerExposure;

const SERVER = 'https://example.com/tabbysync/tabbysync.php';
const TOKEN = 'f'.repeat(48);
const INSTALL_URL = 'https://example.com/tabbysync/INSTALL.txt';
const BM_URL = 'https://example.com/tabbysync/data/bookmarks-work.json';
const TABS_URL = 'https://example.com/tabbysync/data/tabs-work.json';

/** A fetch that answers per URL, and records what it was asked. */
function server(routes) {
  const calls = [];
  const fn = async (url, opts = {}) => {
    calls.push({ url, opts });
    const r = routes[url];
    if (r instanceof Error) throw r;
    if (!r) return { ok: false, status: 404, text: async () => 'Not found' };
    return { ok: r.status >= 200 && r.status < 300, status: r.status, text: async () => r.body };
  };
  return { fn, calls };
}

const OLD_INSTALL = `Your token (already baked into tabbysync.php):\n\n    ${TOKEN}\n`;
const TABS_FILE = JSON.stringify({ app: 'TabbySync', version: 1, groups: [] });
const TABS_ENC = JSON.stringify({ app: 'TabbySync', enc: 'v1', ct: 'abc' });
const BM_FILE = JSON.stringify({ id: 'root', type: 'folder', title: '', children: [] });
const BM_ENC = JSON.stringify({ enc: true, v: 1, salt: 's', iv: 'i', ct: 'c' });

test('probe URLs follow the generated bundle layout, next to the script', () => {
  assert.deepEqual(X.probeUrls(SERVER, 'work'), { install: INSTALL_URL, data: [BM_URL, TABS_URL] });
  assert.deepEqual(X.probeUrls('https://example.com/tabbysync.php?x=1', 'a.b'), {
    install: 'https://example.com/INSTALL.txt',
    data: ['https://example.com/data/bookmarks-a.b.json', 'https://example.com/data/tabs-a.b.json'],
  });
  assert.deepEqual(X.probeUrls(SERVER, '').data, [], 'no sync name, no data file to guess');
});

test('a server that is not the generated tabbysync.php is left alone', () => {
  assert.equal(X.probeUrls('https://example.com/api/sync', 'work'), null);
  assert.equal(X.probeUrls('not a url', 'work'), null);
  assert.equal(X.probeUrls('ftp://example.com/tabbysync.php', 'work'), null);
});

test('an old INSTALL.txt carrying the token is reported', async () => {
  const s = server({ [INSTALL_URL]: { status: 200, body: OLD_INSTALL } });
  const r = await X.checkServerExposure({ serverUrl: SERVER, token: TOKEN, syncName: 'work' }, s.fn);
  assert.deepEqual(r, { checked: true, installLeaksToken: true, readableData: [] });
  assert.match(X.describe(r, SERVER)[0], /access code is public: https:\/\/example\.com\/tabbysync\/INSTALL\.txt/);
});

test('an INSTALL.txt without the token, a 403, or a catch-all page is not a leak', async () => {
  for (const install of [
    { status: 200, body: 'Your access code (token) is already baked into tabbysync.php' },
    { status: 403, body: TOKEN },
    { status: 200, body: '<html>Welcome to my site</html>' },
  ]) {
    const s = server({ [INSTALL_URL]: install });
    const r = await X.checkServerExposure({ serverUrl: SERVER, token: TOKEN, syncName: 'work' }, s.fn);
    assert.equal(r.installLeaksToken, false, JSON.stringify(install));
    assert.deepEqual(X.describe(r, SERVER), []);
  }
});

test('data files readable without the token are reported, plain or encrypted', async () => {
  for (const [bm, tabs] of [[BM_FILE, TABS_FILE], [BM_ENC, TABS_ENC]]) {
    const s = server({ [BM_URL]: { status: 200, body: bm }, [TABS_URL]: { status: 200, body: tabs } });
    const r = await X.checkServerExposure({ serverUrl: SERVER, token: TOKEN, syncName: 'work' }, s.fn);
    assert.deepEqual(r.readableData, [BM_URL, TABS_URL]);
    assert.match(X.describe(r, SERVER)[0], /can be read without the access code/);
  }
});

test('a 200 that is not one of our files is not reported as readable data', async () => {
  const s = server({
    [BM_URL]: { status: 200, body: '<!doctype html><title>Home</title>' },
    [TABS_URL]: { status: 200, body: '{"error":"not found"}' },
  });
  const r = await X.checkServerExposure({ serverUrl: SERVER, token: TOKEN, syncName: 'work' }, s.fn);
  assert.deepEqual(r.readableData, []);
});

test('network errors count as "cannot tell", not as exposure, and do not throw', async () => {
  const s = server({ [INSTALL_URL]: new TypeError('Failed to fetch'), [BM_URL]: new TypeError('Failed to fetch') });
  const r = await X.checkServerExposure({ serverUrl: SERVER, token: TOKEN, syncName: 'work' }, s.fn);
  assert.deepEqual(r, { checked: true, installLeaksToken: false, readableData: [] });
});

test('the probes ask the way a stranger would: no token, no cookies, only the configured server', async () => {
  const s = server({});
  await X.checkServerExposure({ serverUrl: SERVER, token: TOKEN, syncName: 'work' }, s.fn);
  assert.deepEqual(s.calls.map((c) => c.url).sort(), [BM_URL, INSTALL_URL, TABS_URL].sort());
  for (const { opts } of s.calls) {
    assert.equal(opts.method, 'GET');
    assert.equal(opts.credentials, 'omit');
    assert.equal(opts.headers, undefined, 'no Authorization header on a probe');
  }
});

test('after an update: a leaking self-hosted server raises a notification', async () => {
  notifications.length = 0;
  CFG = { provider: 'custom', serverUrl: SERVER, customToken: TOKEN, customSyncName: 'work' };
  const s = server({ [INSTALL_URL]: { status: 200, body: OLD_INSTALL } });
  const warn = console.warn; console.warn = () => {};
  try {
    const r = await X.checkConfiguredServer(s.fn);
    assert.equal(r.installLeaksToken, true);
  } finally { console.warn = warn; }
  assert.equal(notifications.length, 1);
  assert.equal(notifications[0].title, 'TabbySync — your access code is public');
});

test('after an update: nothing is fetched for Gist, JSONBin or an unconfigured server', async () => {
  notifications.length = 0;
  for (const cfg of [
    { provider: 'gist', serverUrl: SERVER, customToken: TOKEN, customSyncName: 'work' },
    { provider: 'jsonbin', serverUrl: SERVER, customToken: TOKEN, customSyncName: 'work' },
    { provider: 'custom', serverUrl: '', customToken: TOKEN, customSyncName: 'work' },
    { provider: 'custom', serverUrl: SERVER, customToken: '', customSyncName: 'work' },
  ]) {
    CFG = cfg;
    const s = server({});
    assert.equal(await X.checkConfiguredServer(s.fn), null);
    assert.equal(s.calls.length, 0, JSON.stringify(cfg));
  }
  assert.equal(notifications.length, 0);
});

test('the worker runs the check on update only, and options.html loads the module', async () => {
  const { readFile } = await import('node:fs/promises');
  const bg = await readFile(new URL('../background.js', import.meta.url), 'utf8');
  assert.match(bg, /import '\.\/shared\/server-exposure\.js';/);
  assert.match(bg, /details\.reason === 'update'[\s\S]*checkConfiguredServer\(\)/);
  const html = await readFile(new URL('../options.html', import.meta.url), 'utf8');
  assert.match(html, /<script src="shared\/server-exposure\.js"><\/script>/);
});
