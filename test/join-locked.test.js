// TabbySync — Copyright (c) 2026 Ryan Gulliver. All rights reserved.
// Personal, non-commercial use only. No redistribution. See LICENSE.

// Saving the password lock used to overwrite the server copy with this
// computer's data even when the copy was locked and this computer had never
// read it. On a second computer joining a locked profile, that replaced
// every bookmark with an empty browser's, and the first computer then deleted
// its own to match. The browser side, with two real browsers on one server,
// is scripts/e2e-join-locked.mjs; this holds the rules in place.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (f) => readFileSync(new URL('../' + f, import.meta.url), 'utf8');
const js = read('options.js');
const apply = js.slice(js.indexOf('async function applyPassphrase('), js.indexOf('// Whether the server already holds a copy locked'));

test('the server copy is read before the password changes, and a copy nothing here opens is refused', () => {
  const readAt = apply.indexOf('await readLock(engine, newPass)');
  const refuseAt = apply.indexOf("e.lockRefused = newPass ? 'wrong' : 'off';");
  const setAt = apply.indexOf('await SL.setConfig({ passphrase: newPass');
  assert.ok(readAt > 0 && refuseAt > readAt && setAt > refuseAt, 'read, then refuse, then save the password');
  // Only this computer's own password opening it makes it a change.
  assert.match(apply, /if \(oldPass && oldPass !== newPass && await readLock\(engine, oldPass\) === 'opens'\)/);
  // Joining merges; nothing joined is ever overwritten.
  assert.match(apply, /const err = p\.join \? await syncEngine\(p\.engine\) : await overwriteEngine\(p\.engine\);/);
});

test('an overwrite only follows a sync that worked', () => {
  const syncAt = apply.indexOf('const err = await syncEngine(p.engine);');
  const stopAt = apply.indexOf("if (err) throw new Error(`Nothing was changed:");
  assert.ok(syncAt > 0 && stopAt > syncAt && stopAt < apply.indexOf('await SL.setConfig({ passphrase: newPass'));
});

test('a server that does not answer is never read as "nothing there"', () => {
  const rl = js.slice(js.indexOf('async function readLock('), js.indexOf('function lockEngines('));
  assert.match(rl, /if \(e && \(e\.needPass \|\| e\.badPass\)\) return 'locked';\s*if \(e && e\.plaintextRefused\) return 'plain';\s*throw e;/);
});

test('both engines say which way a locked copy failed', () => {
  const bm = read('bookmarks/lib/sync.js');
  assert.match(bm, /e\.needPass = true;/);
  assert.match(bm, /e\.badPass = true;/);
  assert.match(bm, /if \(err && err\.code === 'KDF_REFUSED'\) throw err;/);
  const tabs = read('tabs/storage.js');
  assert.match(tabs, /e1\.needPass = true;/);
  assert.match(tabs, /e2\.badPass = true;/);
});

test('a refused password says the locked copy is safe, and more each try', () => {
  const ui = js.slice(js.indexOf('function showLockRefused('), js.indexOf('// The switch is the visible state'));
  assert.match(ui, /the locked copy is still on \$\{where\}, safe, and opens whenever the right password is typed/);
  assert.match(ui, /if \(wrongTries === 2\)[\s\S]*?case-sensitive/);
  assert.match(ui, /else if \(wrongTries >= 3\)[\s\S]*?probably not the right password/);
  // Only a password that worked resets the count.
  assert.match(js, /savedPassphrase = p;\s*wrongTries = 0;/);
});

test('joining a locked copy needs no "type it again": the copy checks it', () => {
  assert.match(js, /\$\('enc-pass'\)\.value !== savedPassphrase && !serverLocked;/);
  assert.match(js, /if \(p !== savedPassphrase && !serverLocked && p !== \$\('enc-pass2'\)\.value\)/);
  // Guided setup waits for the check before showing the lock step.
  assert.match(js, /if \(!await waitForOutcome\('srv-status'\)\) return;[^\n]*\n\s*await lockCheck;/);
});

test('no bookmark count before the first sync', () => {
  assert.match(js, /: !bm\.lastSync \? 'not synced yet'/);
});
