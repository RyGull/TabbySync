// TabbySync — Copyright (c) 2026 Ryan Gulliver. All rights reserved.
// Personal, non-commercial use only. No redistribution. See LICENSE.

// e2e-join-locked.mjs — a second computer joining a profile, through guided
// setup, with two real browsers sharing one (mock) server.
//
//   node scripts/e2e-join-locked.mjs
//
// It exists because saving the password lock on a new computer used to
// overwrite the server copy with that computer's own data, even when the copy
// was locked and it had never read it. A new browser has no bookmarks yet,
// so the server ended up empty, and the first computer then deleted its own
// bookmarks to match. Now the server copy is read before the lock changes:
//
//   locked copy  → the lock step says so; a wrong password is refused with
//                  nothing written, saying more each try; the right one joins
//                  (a normal merge, no overwrite)
//   lock off     → refused when this computer's password can't open the copy
//   real change  → still re-locks the copy, as before
//   plain copy   → turning the lock on still works, as before

import http from 'node:http';
import crypto from 'node:crypto';
import { chromium } from 'playwright';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const PORT = 8793;
const SERVER = `http://127.0.0.1:${PORT}/tabbysync.php`;
// One access code per computer, only so the log can say who wrote what.
const TOKENS = { 'token-a': 'A', 'token-b': 'B', 'token-c': 'C' };
const PASS = 'correct horse battery staple';

// A stand-in for tabbysync.php: bearer token, ETag, in memory.
const stored = new Map();
const requests = [];
const etag = (s) => '"' + crypto.createHash('md5').update(s).digest('hex') + '"';
http.createServer((req, res) => {
  const name = new URL(req.url, 'http://x').searchParams.get('name') || '';
  const who = TOKENS[(req.headers.authorization || '').replace(/^Bearer /, '')];
  if (!who) { res.writeHead(401).end('no'); return; }
  requests.push(who + ' ' + req.method + ' ' + name);
  if (req.method === 'GET') {
    if (!stored.has(name)) { res.writeHead(404).end('missing'); return; }
    const b = stored.get(name);
    res.writeHead(200, { 'Content-Type': 'application/json', ETag: etag(b) }).end(b);
  } else if (req.method === 'PUT') {
    let b = ''; req.on('data', (c) => { b += c; });
    req.on('end', () => { stored.set(name, b); res.writeHead(200, { ETag: etag(b) }).end('ok'); });
  } else res.writeHead(405).end();
}).listen(PORT, '127.0.0.1');

// A copy of the extension with the loopback origin granted up front.
const ext = fs.mkdtempSync(path.join(os.tmpdir(), 'tbs-join-ext-'));
fs.cpSync(ROOT, ext, { recursive: true, filter: (s) => !/\/(\.git|node_modules|docs|website|dist)$/.test(s) });
const mf = JSON.parse(fs.readFileSync(path.join(ext, 'manifest.json'), 'utf8'));
mf.host_permissions = ['http://127.0.0.1/*'];
fs.writeFileSync(path.join(ext, 'manifest.json'), JSON.stringify(mf));

let failed = 0;
const check = (ok, what) => { console.log((ok ? 'ok   ' : 'FAIL ') + what); if (!ok) failed++; };
const errs = [];
const open = [];

async function browser() {
  const ctx = await chromium.launchPersistentContext(fs.mkdtempSync(path.join(os.tmpdir(), 'tbs-join-')), {
    headless: false, viewport: { width: 1100, height: 1000 },
    args: [`--disable-extensions-except=${ext}`, `--load-extension=${ext}`, '--no-first-run'],
  });
  open.push(ctx);
  let [sw] = ctx.serviceWorkers(); if (!sw) sw = await ctx.waitForEvent('serviceworker');
  const id = new URL(sw.url()).host;
  for (const pg of ctx.pages()) if (pg.url().includes('options.html')) await pg.close();
  return {
    ctx, id,
    async page(hash = '') {
      const p = await ctx.newPage();
      p.on('pageerror', (e) => errs.push(e.message));
      p.on('dialog', (d) => d.accept());
      await p.goto(`chrome-extension://${id}/options.html${hash}`);
      return p;
    },
  };
}
const countBm = (p) => p.evaluate(async () => {
  let n = 0;
  (function walk(x) { if (x.url) n++; (x.children || []).forEach(walk); })((await chrome.bookmarks.getTree())[0]);
  return n;
});
const send = (p, m) => p.evaluate((m) => new Promise((r) => chrome.runtime.sendMessage(m, r)), m);
// Done once the status is marked ok or bad; "Saving…" and "Checking…" are neither.
const settled = (p) => p.waitForFunction(() => /\b(ok|bad)\b/.test(document.getElementById('enc-status').className),
  null, { timeout: 30000 });
async function savePassword(p, pw) {
  await p.fill('#enc-pass', pw);
  if (await p.isVisible('#enc-pass2')) await p.fill('#enc-pass2', pw);
  await p.click('#enc-save');
  await settled(p);
  return p.textContent('#enc-status');
}

// Computer A: three bookmarks, synced to profile "home".
async function firstComputer(locked) {
  const A = await browser();
  const pa = await A.page();
  await pa.evaluate(async ({ SERVER, locked, PASS }) => {
    const bar = (await chrome.bookmarks.getTree())[0].children[0];
    for (const [t, u] of [['MDN', 'https://developer.mozilla.org/'], ['GitHub', 'https://github.com/'], ['News', 'https://news.example/']]) {
      await chrome.bookmarks.create({ parentId: bar.id, title: t, url: u });
    }
    await self.TabbySyncConfig.setConfig({ provider: 'custom', serverUrl: SERVER, token: 'token-a', syncName: 'home',
      bookmarks: { enabled: true }, tabs: { enabled: false } });
    if (locked) await self.TabbySyncConfig.setConfig({ passphrase: PASS, provider: 'custom' });
  }, { SERVER, locked, PASS });
  await pa.waitForTimeout(500);
  const r = await send(pa, { type: 'syncNow' });
  check(r.ok && await countBm(pa) === 3, `computer A synced its 3 bookmarks (${locked ? 'locked' : 'not locked'})`);
  return { A, pa };
}

// Computer B: new, joins through guided setup up to the lock step.
async function joinThroughSetup() {
  const B = await browser();
  const p = await B.page('?wizard=1');
  await p.addInitScript(() => { if (self.chrome && chrome.permissions) chrome.permissions.request = () => Promise.resolve(true); });
  check(await countBm(p) === 0, 'computer B starts with no bookmarks');
  await p.click('#hostYes');
  await p.click('#wizardNext');
  await p.click('#gen-skip');
  await p.fill('#srv-url', SERVER);
  await p.fill('#srv-token', 'token-b');
  await p.fill('#srv-name', 'home');
  await p.click('#wizardNext');
  await p.waitForSelector('#encCard:not([hidden])');
  await p.waitForTimeout(1500);
  return { B, p };
}

// ---------------------------------------------------------------------------
console.log('--- the server copy is locked ---');
{
  const { A, pa } = await firstComputer(true);
  const { p } = await joinThroughSetup();

  check(/already a copy on your own website locked with a password/.test(await p.textContent('#enc-recommend')) &&
    await p.isVisible('#enc-recommend'), 'the lock step says the server copy is locked');
  check(await p.isChecked('#enc-switch'), 'the lock switch is on');
  await p.fill('#enc-pass', 'x');
  check(!await p.isVisible('#enc-pass2'), 'no "type it again" box: the locked copy checks it');

  requests.length = 0;
  const m1 = await savePassword(p, 'wrong one');
  check(/doesn't open the copy already on your own website/.test(m1) && /still on your own website, safe/.test(m1),
    'wrong password: refused, and says the locked copy is safe');
  const m2 = await savePassword(p, 'wrong two');
  check(/case-sensitive, so check Caps Lock/.test(m2), 'second wrong try: check Caps Lock');
  const m3 = await savePassword(p, 'wrong three');
  check(/That's 3 tries, so this is probably not the right password/.test(m3) && /press Show to read the password, or save a new one there/.test(m3) &&
    await p.isVisible('#fresh-open'), 'third: probably the wrong password, read or change it on another computer, or start fresh');
  check(!requests.some((r) => r.startsWith('B PUT')), 'nothing written to the server by the wrong tries');
  check((await p.evaluate(() => self.TabbySyncConfig.getConfig())).passphrase === '', 'no wrong password saved');

  let asked = '';
  p.removeAllListeners('dialog');
  p.once('dialog', (d) => { asked = d.message(); d.dismiss(); });
  await p.fill('#enc-pass', '');
  await p.click('#wizardNext');
  await p.waitForTimeout(300);
  check(/locked, so this computer can't sync/.test(asked), 'Next without the password asks first');
  p.on('dialog', (d) => d.accept());

  const m4 = await savePassword(p, PASS);
  check(/That opens it/.test(m4), 'the right password joins: ' + m4);
  await p.waitForTimeout(1000);
  check(await countBm(p) === 3, 'computer B now has the 3 bookmarks');
  const ra = await send(pa, { type: 'syncNow' });
  check(ra.ok && await countBm(pa) === 3, 'computer A still has its 3 after syncing');

  // Computer C has a password that no longer opens the copy, and turns the lock off.
  const C = await browser();
  const pc = await C.page();
  await pc.evaluate(async (SERVER) => self.TabbySyncConfig.setConfig({ provider: 'custom', serverUrl: SERVER,
    token: 'token-c', syncName: 'home', passphrase: 'stale old one' }), SERVER);
  await pc.reload();
  await pc.waitForTimeout(2000);
  requests.length = 0;
  await pc.click('#enc-clear');
  await settled(pc);
  const off = await pc.textContent('#enc-status');
  check(/would replace it with this browser's data/.test(off) && !requests.some((r) => r.startsWith('C PUT')),
    'turning the lock off with a password that doesn\'t open the copy: refused, nothing written');
  check(await pc.isVisible('#fresh-open'), 'and Start fresh is offered there too');
  check((await pc.evaluate(() => self.TabbySyncConfig.getConfig())).passphrase === 'stale old one' &&
    await pc.inputValue('#enc-pass') === 'stale old one', 'computer C keeps its password');

  // A real change, on a computer whose password opens the copy.
  const pa2 = await A.page('#sync');
  await pa2.waitForTimeout(2000);
  const changed = await savePassword(pa2, 'brand new password');
  check(/Password lock is on/.test(changed), 'changing the password on computer A still works');
  const rb = await send(p, { type: 'syncNow' });
  check(!rb.ok && /Wrong password/.test(rb.message) && await countBm(p) === 3,
    'computer B, still on the old password, refuses to sync and keeps its bookmarks');
}

for (const c of open.splice(0)) await c.close();
stored.clear();

console.log('\n--- nobody has the password: start fresh ---');
{
  const { A, pa } = await firstComputer(true);
  const { B, p } = await joinThroughSetup();
  // B has one bookmark of its own, which the fresh copy starts from.
  await p.evaluate(async () => {
    const bar = (await chrome.bookmarks.getTree())[0].children[0];
    await chrome.bookmarks.create({ parentId: bar.id, title: 'Mine', url: 'https://mine.example/' });
  });
  for (const pw of ['nope 1', 'nope 2']) await savePassword(p, pw);
  check(!await p.isVisible('#fresh-open'), 'Start fresh is not offered before the third try');
  await savePassword(p, 'nope 3');
  await p.click('#fresh-open');
  await p.waitForSelector('#freshDialog[open]');
  const text = await p.textContent('#freshDialog');
  check(/Is another computer still syncing this profile\?/.test(text) && /save a backup there/.test(text) &&
    /There is no undo\./.test(text), 'the dialog: the way that loses nothing, a backup, then the warning');
  check(/replaces the bookmarks and tab lists stored on your own website for the profile “home” with this browser's/.test(text.replace(/\s+/g, ' ')),
    'it names what, where and which profile');
  const disabled = () => p.isDisabled('#fresh-go');
  const NEW = 'a brand new start';
  await p.fill('#fresh-pass', NEW); await p.fill('#fresh-pass2', NEW + 'x');
  await p.fill('#fresh-confirm', 'REPLACE');
  check(await disabled(), 'not with passwords that don\'t match');
  await p.fill('#fresh-pass2', NEW); await p.fill('#fresh-confirm', 'replac');
  check(await disabled(), 'not until REPLACE is typed');
  requests.length = 0;
  await p.click('#fresh-cancel');
  check(!await p.isVisible('#freshDialog') && !requests.some((r) => r.startsWith('B PUT')), 'Keep the locked copy closes it, nothing written');

  await p.click('#fresh-open');
  await p.fill('#fresh-pass', NEW); await p.fill('#fresh-pass2', NEW); await p.fill('#fresh-confirm', 'REPLACE');
  check(!await disabled(), 'REPLACE and matching passwords switch it on');
  await p.click('#fresh-go');
  await p.waitForFunction(() => /Started fresh/.test(document.getElementById('enc-status').textContent), null, { timeout: 30000 });
  const cfgB = await p.evaluate(() => self.TabbySyncConfig.getConfig());
  check(cfgB.passphrase === NEW && cfgB.serverUrl === SERVER && cfgB.token === 'token-b' && cfgB.syncName === 'home',
    'started fresh: new password, same address, access code and profile name');
  check(/"enc":true/.test(stored.get('bookmarks-home.json')), 'the server copy is locked with the new password');

  // Computer A, still on the old password: stops, keeps its bookmarks.
  const ra = await send(pa, { type: 'syncNow' });
  check(!ra.ok && /Wrong password/.test(ra.message) && await countBm(pa) === 3, 'computer A refuses the new copy and keeps its 3');

  // A types the new password: its 3 are added to the fresh copy, nothing deleted.
  const pa2 = await A.page('#sync');
  await pa2.waitForTimeout(2000);
  check(/already a copy on your own website locked/.test(await pa2.textContent('#enc-recommend')), 'computer A is told the copy is locked');
  const joined = await savePassword(pa2, NEW);
  check(/That opens it/.test(joined), 'computer A joins with the new password');
  await pa2.waitForTimeout(800);
  check(await countBm(pa2) === 4, 'computer A has its 3 plus the new copy\'s 1 — nothing deleted');
  const rb = await send(p, { type: 'syncNow' });
  check(rb.ok && await countBm(p) === 4, 'computer B gets all 4');
}

for (const c of open.splice(0)) await c.close();
stored.clear();

console.log('\n--- the server copy is not locked ---');
{
  await firstComputer(false);
  const { p } = await joinThroughSetup();
  check(await countBm(p) === 3, 'computer B pulled the 3 bookmarks without a password');
  check(!await p.isVisible('#enc-recommend') || !/already a copy/.test(await p.textContent('#enc-recommend')),
    'no "already locked" note');
  const on = await savePassword(p, PASS);
  check(/Password lock is on/.test(on) && /"enc":true/.test(stored.get('bookmarks-home.json')), 'turning the lock on locks the server copy');
  await p.waitForTimeout(500);
  check(await countBm(p) === 3, 'computer B kept the 3');
}

check(errs.length === 0, 'no page errors ' + errs.join(' | '));
for (const c of open) await c.close();
console.log(failed ? `\n${failed} check(s) failed` : '\nall checks passed');
process.exit(failed ? 1 : 0);
