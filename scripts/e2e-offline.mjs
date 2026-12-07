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
// a real error afterwards still does; and the popup shows the message across
// the card, amber or red, with a "Got it" that lasts until something new.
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
let githubAnswer = 'html'; // 'html' | 'ok' | an HTTP status
await ctx.route('https://api.github.com/**', (route) => {
  if (githubAnswer === 'html') return route.fulfill({ status: 200, contentType: 'text/html', body: SIGN_IN_PAGE });
  if (githubAnswer === 'ok') return route.fulfill({ status: 200, contentType: 'application/json', body: '{"id":"abc123","files":{}}' });
  return route.fulfill({ status: githubAnswer, contentType: 'application/json', body: '{"message":"Server Error"}' });
});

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

// 6. The popup: the message across the card, amber for "will retry"
githubAnswer = 'html';
await syncTabs();
await page.setViewportSize({ width: 380, height: 640 });
const notice = () => page.evaluate(() => {
  const row = document.getElementById('tabErrRow');
  return { shown: !row.hidden, wait: row.classList.contains('wait'),
    title: document.getElementById('tabErrTitle').textContent, text: document.getElementById('tabErr').textContent,
    width: row.getBoundingClientRect().width, card: document.getElementById('tabCard').clientWidth,
    last: document.getElementById('tabLast').textContent };
});
const reopen = async () => { await page.reload(); await page.waitForTimeout(700); return notice(); };
let n = await reopen();
check(n.shown && /^Got a web page instead of your synced data\./.test(n.text), 'popup shows the message');
check(n.wait && n.title === 'Will retry.', 'in amber, as something that fixes itself');
check(n.width >= n.card - 20, `across the card's width (${Math.round(n.width)} of ${n.card}px)`);
check(n.last === 'never', `"Last sync" is the last one that worked, not the last attempt (${n.last})`);
await page.screenshot({ path: path.join(os.tmpdir(), 'tbs-offline-popup.png') });

// 7. "Got it" lasts through retries of the same problem
await page.click('#tabErrOk');
check(!(await notice()).shown, '"Got it" hides it');
await syncTabs();
check(!(await reopen()).shown, 'still hidden after another failed retry and reopening the popup');

// 8. A different problem shows again, in red
githubAnswer = 503;
await syncTabs();
n = await reopen();
check(n.shown && !n.wait && n.title === 'Sync problem.' && /\(error 503\)/.test(n.text), `a new problem shows again, in red (${n.title})`);
await page.click('#tabErrOk');

// 9. After a sync that works, the same problem shows again
githubAnswer = 'ok';
await syncTabs();
n = await reopen();
check(!n.shown && n.last !== 'never', `nothing shown after a good sync (last sync: ${n.last})`);
githubAnswer = 503;
await syncTabs();
check((await reopen()).shown, 'the same problem later on is shown again');

// 10. Never taller than the browser allows (600px in Chrome and Firefox):
// both cards with a long message, and the Windows app card on top.
await sw.evaluate(() => chrome.storage.local.set({
  'sl.bm.enabled': true, 'sl.bm.lastStatus': 'error', 'sl.bm.lastErrorSince': 5, 'sl.bm.lastErrorTransient': false,
  'sl.bm.lastError': 'Sync stopped: this would have deleted 412 of your 430 bookmarks, leaving 18. Nothing was changed. ' +
    'Open Options to keep your bookmarks or accept the deletion.',
  'sl.popup.dismissedErrors': {},
}));
await page.setViewportSize({ width: 380, height: 1000 });
await reopen();
const fit = await page.evaluate(() => {
  document.getElementById('deskOpen').hidden = false; // as on Windows
  fitPopup();
  const vis = (id) => { const e = document.getElementById(id); return !!e.offsetParent || getComputedStyle(e).display !== 'none' && !e.closest('[hidden]') && e.getClientRects().length > 0; };
  return { h: Math.ceil(document.documentElement.getBoundingClientRect().height),
    buttons: ['bmSync', 'stashAllTabs', 'tabOpen', 'tabSync', 'bmErrOk', 'tabErrOk'].every(vis) };
});
check(fit.h <= 600, `two messages and the Windows card still fit with no scrolling (${fit.h}px)`);
check(fit.buttons, 'every button is on screen without hovering');

await ctx.close();
fs.rmSync(dir, { recursive: true, force: true });
console.log(failed ? `\n${failed} check(s) failed` : '\nall checks passed');
process.exit(failed ? 1 : 0);
