// TabbySync — Copyright (c) 2026 Ryan Gulliver. All rights reserved.
// Personal, non-commercial use only. No redistribution. See LICENSE.

// sync-errors.test.js — what someone sees when a sync can't happen.
//
// With the internet off, or on Wi-Fi that wants a sign-in first, the sync
// used to fail with the browser's own words ("Failed to fetch") or with
// "Unexpected token '<', "<!DOCTYPE "... is not valid JSON", and send that as
// a desktop notification. With the password lock on, the sign-in page was
// even reported as a possibly tampered synced copy. These pin down:
//
//   * both cases read in plain words, and name where the data lives;
//   * neither one sends a notification, since both fix themselves;
//   * a real error after one of them still does;
//   * a web page is never mistaken for an unencrypted synced copy.

import test from 'node:test';
import assert from 'node:assert/strict';

import { reply, installFetch } from './fake-fetch.js';

globalThis.self = globalThis;

function fakeStorageLocal() {
  const store = {};
  return {
    async get(keys) {
      if (keys == null) return Object.assign({}, store);
      if (typeof keys === 'string') return { [keys]: store[keys] };
      const out = {};
      for (const k of Array.isArray(keys) ? keys : Object.keys(keys)) {
        if (k in store) out[k] = store[k];
        else if (!Array.isArray(keys)) out[k] = keys[k];
      }
      return out;
    },
    async set(obj) { Object.assign(store, obj); },
  };
}
const notifications = [];
globalThis.chrome = {
  storage: { local: fakeStorageLocal() },
  runtime: { getURL: (p) => 'chrome-extension://abc/' + p, lastError: undefined },
  notifications: { create: (id, opts) => notifications.push(opts) },
  action: { setBadgeText() {}, setBadgeBackgroundColor() {} },
};

const CFG = {
  serverUrl: 'https://example.com/tabbysync.php', token: 'tok', syncName: 'work', provider: 'custom',
  passphrase: '', profileLabel: '', gistId: '', jsonbinTabsId: '', jsonbinBookmarksId: '',
  tabs: { enabled: true, intervalMin: 5, dedupe: '', restoreAsGroup: false, removeOnRestore: false,
    pinList: false, backupPass: '', notifyErrors: true },
};
globalThis.self.TabbySyncConfig = {
  getConfig: async () => CFG,
  setConfig: async () => {},
  sanitizeSyncName: (n) => n || '',
};

await import('../shared/providers.js');
await import('../shared/notify.js');
await import('../tabs/storage.js');
const P = globalThis.self.TabbySyncProviders;
const N = globalThis.self.TabbySyncNotify;
const TabbySync = globalThis.self.TabbySync;
const { getRemote } = await import('../bookmarks/lib/sync.js');

const CUSTOM = { provider: 'custom', baseUrl: 'https://example.com/tabbysync.php', token: 'tok', syncName: 'work' };
const GIST = { provider: 'gist', token: 't', gistId: 'g1' };
const JSONBIN = { provider: 'jsonbin', token: 't', jsonbinBookmarksId: 'b1' };
const FILE = 'bookmarks-work.json';
const SIGN_IN_PAGE = '<!DOCTYPE html><html><head><title>Sign in to Wi-Fi</title></head><body>…</body></html>';

async function withFetch(replies, fn) {
  const f = installFetch(replies);
  try { return await fn(f.calls); } finally { f.restore(); }
}
/** A fetch that fails the way the browser does with no connection. */
async function withNetworkDown(message, fn) {
  const prev = globalThis.fetch;
  globalThis.fetch = async () => { throw new TypeError(message); };
  try { return await fn(); } finally { globalThis.fetch = prev; }
}
function setOnline(value) {
  Object.defineProperty(globalThis, 'navigator', { value: { onLine: value }, configurable: true, writable: true });
}

// ---------------------------------------------------------------------------
// No connection
// ---------------------------------------------------------------------------

test('no connection reads in plain words, in Chrome and Firefox alike', async () => {
  setOnline(true);
  for (const browserSays of ['Failed to fetch', 'NetworkError when attempting to fetch resource.']) {
    await withNetworkDown(browserSays, async () => {
      for (const [cfg, place] of [[CUSTOM, 'your website'], [GIST, 'GitHub'], [JSONBIN, 'JSONBin']]) {
        const err = await P.get(cfg, FILE).then(() => null, (e) => e);
        assert.equal(err.code, 'OFFLINE', browserSays);
        assert.equal(err.transient, true);
        assert.equal(err.message, `Couldn't reach ${place}. Check your internet connection — TabbySync will try again by itself.`);
        const putErr = await P.put(cfg, FILE, '{}', '').then(() => null, (e) => e);
        assert.equal(putErr.code, 'OFFLINE');
      }
    });
  }
});

test('when the browser knows it is offline, it says so', async () => {
  setOnline(false);
  try {
    await withNetworkDown('Failed to fetch', async () => {
      await assert.rejects(() => P.get(CUSTOM, FILE),
        { code: 'OFFLINE', message: "You're offline. TabbySync will sync again once you're back online." });
    });
  } finally { setOnline(true); }
});

test('a bug in the code is not dressed up as a connection problem', async () => {
  const prev = globalThis.fetch;
  globalThis.fetch = async () => { throw new TypeError("Cannot read properties of undefined (reading 'x')"); };
  try {
    const err = await P.get(CUSTOM, FILE).then(() => null, (e) => e);
    assert.equal(err.code, undefined);
    assert.match(err.message, /Cannot read properties/);
  } finally { globalThis.fetch = prev; }
});

// ---------------------------------------------------------------------------
// A web page instead of data
// ---------------------------------------------------------------------------

test('a web page instead of data is named for what it is, for every destination', async () => {
  const cases = [
    ['your website', CUSTOM, [reply({ body: SIGN_IN_PAGE })]],
    // The Wi-Fi intercepts the API call itself, so res.json() can't parse it.
    ['GitHub', GIST, [reply({ body: SIGN_IN_PAGE })]],
    ['JSONBin', JSONBIN, [reply({ body: SIGN_IN_PAGE })]],
  ];
  for (const [place, cfg, replies] of cases) {
    await withFetch(replies, async () => {
      const err = await P.get(cfg, FILE).then(() => null, (e) => e);
      assert.equal(err.code, 'NOT_DATA', place);
      assert.equal(err.transient, true);
      assert.match(err.message, /^Got a web page instead of your synced data\./);
      assert.ok(err.message.includes(`or ${place} is having problems`), err.message);
      assert.doesNotMatch(err.message, /DOCTYPE|Unexpected token|not valid JSON/);
    });
  }
});

test('only a JSON object counts as synced data', async () => {
  for (const body of ['hello', '[]', '"text"', '42', '{"cut off', '<?xml version="1.0"?><x/>']) {
    await withFetch([reply({ body })], async () => {
      await assert.rejects(() => P.get(CUSTOM, FILE), { code: 'NOT_DATA' }, body);
    });
  }
  for (const body of ['{}', '  {"groups":[]}\n', '﻿{"a":1}', '{"enc":"v1","ct":"x"}']) {
    await withFetch([reply({ body })], async () => {
      assert.equal((await P.get(CUSTOM, FILE)).text, body, JSON.stringify(body));
    });
  }
  await withFetch([reply({ body: '' })], async () => {
    assert.equal((await P.get(CUSTOM, FILE)).text, '', 'an empty file still means nothing stored yet');
  });
});

test('with the password lock on, a web page is not reported as tampering', async () => {
  for (const passphrase of ['', 'correct horse battery staple']) {
    await withFetch([reply({ body: SIGN_IN_PAGE })], async () => {
      const err = await getRemote({ ...CUSTOM, passphrase }).then(() => null, (e) => e);
      assert.equal(err.code, 'NOT_DATA', 'bookmarks, lock ' + (passphrase ? 'on' : 'off'));
      assert.equal(err.plaintextRefused, undefined);
    });
  }
  CFG.passphrase = 'correct horse battery staple';
  try {
    await withFetch([reply({ body: SIGN_IN_PAGE })], async () => {
      const err = await TabbySync.syncNow(true).then(() => null, (e) => e);
      assert.equal(err.code, 'NOT_DATA', 'tabs, lock on');
      assert.equal(err.plaintextRefused, undefined);
    });
  } finally { CFG.passphrase = ''; }
});

// ---------------------------------------------------------------------------
// Status codes
// ---------------------------------------------------------------------------

test('a refused request says who refused it, and keeps the code', async () => {
  await withFetch([reply({ status: 503 })], async () => {
    await assert.rejects(() => P.get(CUSTOM, FILE), { message:
      'Your website had a problem on its end while reading your synced data (error 503). TabbySync will try again by itself.' });
  });
  await withFetch([reply({ status: 502 })], async () => {
    await assert.rejects(() => P.put(GIST, FILE, '{}'), { message: /^GitHub had a problem on its end while saving your synced data \(error 502\)/ });
  });
  await withFetch([reply({ status: 429 })], async () => {
    await assert.rejects(() => P.get(GIST, FILE), { message: /^GitHub says TabbySync is syncing too often \(error 429\)/ });
  });
  await withFetch([reply({ status: 413 })], async () => {
    await assert.rejects(() => P.put(CUSTOM, FILE, '{}', ''), { message: /^Your synced data is too big for your website to accept \(error 413\)\.$/ });
  });
  await withFetch([reply({ status: 400, body: { message: 'Bin cannot be blank' } })], async () => {
    await assert.rejects(() => P.put(JSONBIN, FILE, '{}'),
      { message: 'JSONBin turned down the request while saving your synced data (error 400). JSONBin said: Bin cannot be blank' });
  });
  await withFetch([reply({ status: 401 })], async () => {
    await assert.rejects(() => P.get(CUSTOM, FILE), /access code in Options matches the one inside tabbysync\.php/);
  });
  // Status errors aren't transient: a broken server or a wrong code needs
  // someone to look at it.
  await withFetch([reply({ status: 500 })], async () => {
    const err = await P.get(CUSTOM, FILE).then(() => null, (e) => e);
    assert.equal(err.transient, undefined);
  });
});

test('deleting synced data gets the same plain words', async () => {
  await withNetworkDown('Failed to fetch', async () => {
    await assert.rejects(() => P.deleteProviderData({ gistId: 'g1', gistToken: 't' }, 'gist'),
      { code: 'OFFLINE', message: /^Couldn't reach GitHub\./ });
  });
});

// ---------------------------------------------------------------------------
// Notifications
// ---------------------------------------------------------------------------

test('the notification rule', () => {
  //                  was error, was transient, is transient
  assert.equal(N.shouldNotify(false, false, false), true, 'first real error notifies');
  assert.equal(N.shouldNotify(true, false, false), false, 'a real error still failing does not repeat');
  assert.equal(N.shouldNotify(false, false, true), false, 'offline never notifies');
  assert.equal(N.shouldNotify(true, true, true), false, 'still offline never notifies');
  assert.equal(N.shouldNotify(true, true, false), true, 'a real error after being offline still notifies');
  assert.equal(N.shouldNotify(true, false, true), false, 'going offline after a real error adds nothing');
});

test('tabs: offline sends no notification, a real error afterwards does', async () => {
  notifications.length = 0;
  await chrome.storage.local.set({ 'sl.tab.status': undefined });
  await withNetworkDown('Failed to fetch', async () => {
    await assert.rejects(() => TabbySync.syncNow(true), { code: 'OFFLINE' });
    await assert.rejects(() => TabbySync.syncNow(true), { code: 'OFFLINE' });
  });
  assert.equal(notifications.length, 0, 'no notification for being offline');
  const st = await TabbySync.getSyncStatus();
  assert.equal(st.status, 'error', 'the popup still says why nothing synced');
  assert.equal(st.transient, true);

  await withFetch([reply({ status: 500 })], async () => {
    await assert.rejects(() => TabbySync.syncNow(true), /error 500/);
  });
  assert.equal(notifications.length, 1, 'a real error after being offline is still reported');
  assert.equal(notifications[0].title, 'TabbySync — Tabs sync failed');
  assert.match(notifications[0].message, /^Your website had a problem on its end/);
});

test('bookmarks: the engine keeps the flag the notification rule reads', async () => {
  const engine = (await import('node:fs')).readFileSync(new URL('../bookmarks/lib/engine.js', import.meta.url), 'utf8');
  assert.match(engine, /const transient = !!\(e && e\.transient\);\s*await setState\(\{\s*lastStatus: 'error', lastError: e\.message \|\| String\(e\), lastErrorTransient: transient,\s*lastErrorSince: errorSince\(await getState\(\)\),\s*\}\);\s*return \{ ok: false, status: 'error', message: e\.message \|\| String\(e\), transient \};/);
  assert.match(engine, /lastErrorSince: errorSince\(state\),/, 'the deletion brake keeps the run start too');
  assert.match(engine, /lastErrorTransient: false,\s*lastErrorSince: 0,/, 'a good sync clears it');
  assert.equal((engine.match(/lastErrorTransient: false/g) || []).length, 2, 'cleared on success and on the deletion brake');
  const bg = (await import('node:fs')).readFileSync(new URL('../bookmarks/background-core.js', import.meta.url), 'utf8');
  assert.match(bg, /self\.TabbySyncNotify\.shouldNotify\(prev\.lastStatus === 'error', prev\.lastErrorTransient, res && res\.transient\)/);
});

// ---------------------------------------------------------------------------
// What the popup reads
// ---------------------------------------------------------------------------

test('tabs: a run of failures keeps its start time, and the last good sync is kept apart', async () => {
  await chrome.storage.local.set({ 'sl.tab.status': undefined });
  await withNetworkDown('Failed to fetch', async () => {
    await TabbySync.syncNow(true).catch(() => {});
    const first = await TabbySync.getSyncStatus();
    await new Promise((r) => setTimeout(r, 5));
    await TabbySync.syncNow(true).catch(() => {});
    const second = await TabbySync.getSyncStatus();
    assert.ok(first.since > 0);
    assert.equal(second.since, first.since, 'retries of the same failure keep "since", so a hidden message stays hidden');
    assert.ok(second.at > first.at, 'the attempt time still moves');
    assert.equal(second.okAt, 0, 'no sync has worked yet');
  });
  await withFetch([reply({ body: '' }), reply({ status: 200, etag: '"x"' })], async () => {
    await TabbySync.syncNow(true);
  });
  const ok = await TabbySync.getSyncStatus();
  assert.equal(ok.status, 'ok');
  assert.equal(ok.since, 0);
  assert.ok(ok.okAt > 0);
  await withNetworkDown('Failed to fetch', async () => { await TabbySync.syncNow(true).catch(() => {}); });
  const again = await TabbySync.getSyncStatus();
  assert.equal(again.okAt, ok.okAt, 'a failure keeps the last good sync time');
  assert.ok(again.since > ok.okAt - 1, 'a failure after a good sync starts a new run');
});

test('the popup: buttons always shown, a message per card, never taller than the browser allows', async () => {
  const fs = await import('node:fs');
  // The markup's translation keys (data-i18n…) aren't part of the layout under test.
  const html = fs.readFileSync(new URL('../popup.html', import.meta.url), 'utf8').replace(/ data-i18n(?:-[a-z-]+)?="[^"]*"/g, '');
  const js = fs.readFileSync(new URL('../popup.js', import.meta.url), 'utf8');
  for (const k of ['bm', 'tab']) {
    const card = html.slice(html.indexOf(`id="${k}Card"`), html.indexOf('</section>', html.indexOf(`id="${k}Card"`)));
    // The switch is in the header, the buttons are plain content: nothing
    // needs a hover to appear.
    assert.match(card, new RegExp(`<span class="dot" id="${k}Dot"></span>\\s*<label class="sw"[^>]*>\\s*<input type="checkbox" id="${k}Enable" aria-label="`));
    assert.match(card, new RegExp(`<div class="notice" id="${k}ErrRow" role="status" hidden>\\s*<button class="noticeOk" id="${k}ErrOk" type="button" title="Hide this message" aria-label="Hide this [a-z]+ message">×</button>\\s*<p class="noticeText" id="${k}ErrText">[\\s\\S]*?</p>\\s*</div>\\s*<div class="acts">`));
    assert.match(card, new RegExp(`<div class="kv savedRow"><span>Saved</span><span class="v" id="${k}Count">`));
    assert.match(js, new RegExp(`await setMessage\\("${k}", s, `));
  }
  assert.doesNotMatch(html, /cardReveal|cardTop|:hover \.cardBody/);
  assert.match(js, /key: String\(s\.lastErrorSince \|\| 0\) \+ "\|" \+ s\.lastError/);
  assert.match(js, /row\.classList\.toggle\("wait", m\.transient\);/);
  assert.match(js, /var same = engine === "tab" && visible\.bm && visible\.bm\.text === m\.text;/);
  assert.match(js, /fmtStamp\(s\.lastOkAt \|\| \(s\.lastStatus === "ok" \? s\.lastAt : 0\)\)/);
  // Both browsers cap a popup at 600px and scroll past it.
  assert.match(js, /var POPUP_MAX = 590;/);
  assert.match(html, /body\.squeezed \.cpPromo \{ display:none; \}/);
  assert.match(html, /body\.tight \.card\.hasNotice \.savedRow, body\.tight \.card\.hasNotice \.card-h small \{ display:none; \}/);
  assert.match(html, /body\.bare #footEl \{ display:none; \}/);
  assert.match(html, /\.noticeText\.clamped \{ max-height:calc\(var\(--lines, 4\) \* 17px\); overflow:hidden;/);
  // Order: advert, then card details, then profile row, then message text.
  const fit = js.slice(js.indexOf('function fitPopup()'), js.indexOf('\n}\n', js.indexOf('function fitPopup()')));
  const order = ['add("squeezed")', 'add("tight")', 'add("bare")', 'lines >= 1'].map((t) => fit.indexOf(t));
  assert.ok(order.every((v, i) => v > 0 && (i === 0 || v > order[i - 1])), String(order));
});
