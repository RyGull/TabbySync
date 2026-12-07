// TabbySync — Copyright (c) 2026 Ryan Gulliver. All rights reserved.
// Personal, non-commercial use only. No redistribution. See LICENSE.

// e2e-tab-backup.mjs — loads the extension and checks that the tab list's
// "Save a backup…" saves a real file, and "Restore from a backup…" opens one.
//
//   node scripts/e2e-tab-backup.mjs
//
// Covers: every list as plain JSON, every list locked with the passphrase,
// one list on its own, and restoring each of those files into an empty
// profile. Runs a real browser in a throwaway profile; test/tab-backup.test.js
// is the fast guard that keeps the wiring in place.

import { chromium } from 'playwright';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tbs-backup-'));
const out = fs.mkdtempSync(path.join(os.tmpdir(), 'tbs-backup-files-'));
const ctx = await chromium.launchPersistentContext(dir, {
  headless: false, acceptDownloads: true, viewport: { width: 1100, height: 900 },
  args: [`--disable-extensions-except=${ROOT}`, `--load-extension=${ROOT}`,
    '--no-first-run', '--no-default-browser-check'],
});
let [sw] = ctx.serviceWorkers(); if (!sw) sw = await ctx.waitForEvent('serviceworker', { timeout: 30000 });
const id = new URL(sw.url()).host;
const p = await ctx.newPage();
const errors = [];
p.on('pageerror', (e) => errors.push(e.message));
await p.goto(`chrome-extension://${id}/tabs/tablist.html`);

let failed = 0;
const check = (ok, what) => { console.log((ok ? 'ok   ' : 'FAIL ') + what); if (!ok) failed++; };

const now = Date.now();
const group = (gid, name, urls) => ({ id: gid, createdAt: now, updatedAt: now, name, locked: false, pinned: false,
  tabs: urls.map((u) => ({ url: u, title: u, favIconUrl: '' })) });
const seed = (groups, passphrase = '') => p.evaluate(async ({ groups, passphrase }) => {
  await chrome.storage.local.set({
    'sl.tab.enabled': true, 'sl.syncName': 'work', 'sl.passphrase': passphrase,
    'sl.tab.state': { version: 1, updatedAt: Date.now(), deleted: {}, trash: [], trashDeleted: {}, groups },
  });
}, { groups, passphrase });
const urlsNow = () => p.evaluate(async () => {
  const s = (await chrome.storage.local.get('sl.tab.state'))['sl.tab.state'];
  return s.groups.flatMap((g) => g.tabs.map((t) => t.url)).sort();
});
const reload = async () => { await p.reload(); await p.waitForSelector('#list'); await p.waitForTimeout(600); };

async function saveFromDialog() {
  const [dl] = await Promise.all([p.waitForEvent('download'), p.click('#modal-primary')]);
  const file = path.join(out, dl.suggestedFilename());
  await dl.saveAs(file);
  await p.click('#modal-close');
  return { name: dl.suggestedFilename(), file, json: JSON.parse(fs.readFileSync(file, 'utf8')) };
}
async function restoreFile(file) {
  await p.click('#more-menu summary');
  await p.click('#import');
  const [chooser] = await Promise.all([p.waitForEvent('filechooser'), p.click('#modal-primary')]);
  await chooser.setFiles(file);
  await p.waitForFunction(() => !document.getElementById('overlay').classList.contains('show'), null, { timeout: 15000 })
    .catch(() => {});
  return p.textContent('#modal-help');
}

const A = ['https://a.example/1', 'https://a.example/2'];
const B = ['https://b.example/1'];
const ALL = [...A, ...B].sort();

// 1. every list, plain
await seed([group('ga', 'Reading', A), group('gb', 'Work', B)]);
await reload();
await p.click('#more-menu summary');
await p.click('#export');
check(await p.textContent('#modal-primary') === 'Save file', 'export dialog leads with "Save file"');
let saved = await saveFromDialog();
check(/^tabbysync-tabs-work-\d{4}-\d{2}-\d{2}\.json$/.test(saved.name), `file name: ${saved.name}`);
check(saved.json.app === 'TabbySync' && saved.json.groups.length === 2, 'file holds both lists');
const plainFile = saved.file;

// 2. every list, locked with the passphrase
await seed([group('ga', 'Reading', A), group('gb', 'Work', B)], 'correct horse battery staple');
await reload();
await p.click('#more-menu summary');
await p.click('#export');
check(await p.isChecked('#modal-encrypt'), 'a full backup is locked by default when a passphrase is set');
saved = await saveFromDialog(); // clicked straight away: must wait for the envelope, not save "Encrypting…"
check(/\.enc\.json$/.test(saved.name), `locked file name: ${saved.name}`);
check(saved.json.enc === 'v1' && typeof saved.json.ct === 'string' && !JSON.stringify(saved.json).includes('a.example'),
  'locked file is an encrypted envelope with no URLs in the clear');
const lockedFile = saved.file;

// 3. one list on its own
await reload();
await p.click('.group .gmenu summary');
await p.click('.group .gmenu-body .menu-item:has-text("Save a backup of this list")');
saved = await saveFromDialog();
check(/^tabbysync-list-(reading|work)-\d{4}-\d{2}-\d{2}\.json$/.test(saved.name), `single-list file name: ${saved.name}`);
check(saved.json.groups.length === 1, 'single-list file holds one list');

// 4. restore each into an empty profile
await seed([]);
await reload();
await restoreFile(plainFile);
check(JSON.stringify(await urlsNow()) === JSON.stringify(ALL), 'plain file restores every link');

await seed([], 'correct horse battery staple');
await reload();
await restoreFile(lockedFile);
check(JSON.stringify(await urlsNow()) === JSON.stringify(ALL), 'locked file restores with the same passphrase');

await seed([], 'a different passphrase entirely');
await reload();
const msg = await restoreFile(lockedFile);
check(/Could not restore: Wrong passphrase/.test(msg) && (await urlsNow()).length === 0,
  `wrong passphrase is reported, nothing added ("${msg.trim()}")`);

// 5. paste still works
await p.click('#modal-close').catch(() => {});
await seed([]);
await reload();
await p.click('#more-menu summary');
await p.click('#import');
await p.fill('#modal-text', 'https://pasted.example/x | Pasted');
await p.click('#modal-secondary');
await p.waitForTimeout(500);
check(JSON.stringify(await urlsNow()) === JSON.stringify(['https://pasted.example/x']), 'pasted text still restores');

check(errors.length === 0, `no page errors${errors.length ? ': ' + errors.join(' | ') : ''}`);
await ctx.close();
fs.rmSync(dir, { recursive: true, force: true });
fs.rmSync(out, { recursive: true, force: true });
console.log(failed ? `\n${failed} check(s) failed` : '\nall checks passed');
process.exit(failed ? 1 : 0);
