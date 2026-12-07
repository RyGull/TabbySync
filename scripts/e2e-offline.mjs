// TabbySync — Copyright (c) 2026 Ryan Gulliver. All rights reserved.
// Personal, non-commercial use only. No redistribution. See LICENSE.

// e2e-offline.mjs — what a sync failure looks like when the internet is off,
// or when Wi-Fi answers with its sign-in page instead of passing the request on.
//
//   node scripts/e2e-offline.mjs
//
// Covers, in a real browser: the browser's own offline error becomes plain
// words; a web page instead of data says so (with the password lock on too,
// where it used to read as tampering); neither sends a desktop notification;
// a real error afterwards still does; and the popup shows the plain message.
// test/sync-errors.test.js covers the same rules without a browser.

import { chromium } from 'playwright';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// Lets context.route() see the service worker's own requests.
process.env.PW_EXPERIMENTAL_SERVICE_WORKER_NETWORK_EVENTS = '1';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tbs-offline-'));
const ctx = await chromium.launchPersistentContext(dir, {
  headless: false, viewport: { width: 1000, height: 800 },
  args: [`--disable-extensions-except=${ROOT}`, `--load-extension=${ROOT}`,
    '--no-first-run', '--no-default-browser-check'],
});
let [sw] = ctx.serviceWorkers(); if (!sw) sw = await ctx.waitForEvent('serviceworker', { timeout: 30000 });
const id = new URL(sw.url()).host;
for (const pg of ctx.pages()) if (pg.url().includes('options.html')) await pg.close(); // first-run setup tab

let failed = 0;
const check = (ok, what) => { console.log((ok ? 'ok   ' : 'FAIL ') + what); if (!ok) failed++; };

const SIGN_IN_PAGE = '<!DOCTYPE html><html><head><title>Sign in to Wi-Fi</title></head><body>Welcome</body></html>';
let githubAnswer = 'html'; // 'html' | 500
await ctx.route('https://api.github.com/**', (route) => githubAnswer === 'html'
  ? route.fulfill({ status: 200, contentType: 'text/html', body: SIGN_IN_PAGE })
  : route.fulfill({ status: githubAnswer, contentType: 'application/json', body: '{"message":"Server Error"}' }));

// Gist destination, tabs sync on, notifications on.
await sw.evaluate(async () => {
  await chrome.storage.local.set({
    'sl.provider': 'gist', 'sl.gist.token': 'github_pat_e2e', 'sl.gist.syncName': 'work', 'sl.gist.id': 'abc123',
    'sl.tab.enabled': true, 'sl.tab.notifyErrors': true, 'sl.bm.notifyErrors': true,
  });
  self.__shown = [];
  const create = chrome.notifications.create.bind(chrome.notifications);
  chrome.notifications.create = (nid, opts, cb) => { self.__shown.push(opts); return create(nid, opts, cb); };
});
const syncTabs = () => sw.evaluate(() => self.TabbySync.syncNow(true).then(() => null, (e) => ({
  message: e.message, code: e.code || '', transient: !!e.transient, plaintextRefused: !!e.plaintextRefused })));
const shown = () => sw.evaluate(() => self.__shown.slice());
const status = () => sw.evaluate(() => self.TabbySync.getSyncStatus());

// 1. Wi-Fi sign-in page, lock off
let err = await syncTabs();
check(err && err.code === 'NOT_DATA', `sign-in page is recognised (${err && err.message})`);
check(err && !/DOCTYPE|Unexpected token|not valid JSON/.test(err.message), 'no parser jargon in the message');
check((await shown()).length === 0, 'no notification for it');
check((await status()).transient === true, 'status is kept, marked as fixing itself');

// 2. Same, with the password lock on: must not read as tampering
await sw.evaluate(() => chrome.storage.local.set({ 'sl.gist.passphrase': 'correct horse battery staple' }));
err = await syncTabs();
check(err && err.code === 'NOT_DATA' && !err.plaintextRefused, 'with the lock on, still "web page", not "tampered"');
await sw.evaluate(() => chrome.storage.local.set({ 'sl.gist.passphrase': '' }));

// 3. The browser offline
const page = await ctx.newPage();
await page.goto(`chrome-extension://${id}/popup.html`);
await ctx.setOffline(true);
const offline = await page.evaluate(() => self.TabbySyncProviders
  .get({ provider: 'custom', baseUrl: 'https://example.com/tabbysync.php', token: 't', syncName: 'work' }, 'tabs-work.json')
  .then(() => null, (e) => ({ message: e.message, code: e.code })));
check(offline && offline.code === 'OFFLINE', `offline is recognised (${offline && offline.message})`);
check(offline && offline.message.startsWith("You're offline."), 'and the browser knowing it is offline says so');
await ctx.setOffline(false);

// 4. Online, but the destination can't be reached at all
const unreachable = await page.evaluate(() => self.TabbySyncProviders
  .get({ provider: 'custom', baseUrl: 'https://tabbysync-e2e.invalid/tabbysync.php', token: 't', syncName: 'work' }, 'tabs-work.json')
  .then(() => null, (e) => ({ message: e.message, code: e.code })));
check(unreachable && unreachable.code === 'OFFLINE' && unreachable.message.startsWith("Couldn't reach your website."),
  `unreachable website reads plainly (${unreachable && unreachable.message})`);

// 5. A real error after that still notifies, once
githubAnswer = 500;
err = await syncTabs();
check(err && /^GitHub had a problem on its end while reading your synced data \(error 500\)/.test(err.message), `server error wording (${err && err.message})`);
await syncTabs();
const after = await shown();
check(after.length === 1 && after[0].title === 'TabbySync — Tabs sync failed', `exactly one notification for the real error (${after.length})`);

// 6. The popup shows the plain message
githubAnswer = 'html';
await syncTabs();
await page.reload();
await page.waitForTimeout(800);
const shownInPopup = await page.evaluate(() => {
  const row = document.getElementById('tabErrRow');
  return row && !row.hidden ? document.getElementById('tabErr').textContent : '';
});
check(/^Got a web page back instead of your synced data\./.test(shownInPopup), `popup shows it (${shownInPopup.slice(0, 60)}…)`);
await page.screenshot({ path: path.join(dir, '..', 'tbs-offline-popup.png') }).catch(() => {});

await ctx.close();
fs.rmSync(dir, { recursive: true, force: true });
console.log(failed ? `\n${failed} check(s) failed` : '\nall checks passed');
process.exit(failed ? 1 : 0);
