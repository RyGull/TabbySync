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
const EN = JSON.parse(read('_locales/en/messages.json'));
const en = (key) => EN[key].message;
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
  const stopAt = apply.indexOf("if (err) throw new Error(T(p.engine === 'bm' ? 'opt_lock_nothing_changed_bm' : 'opt_lock_nothing_changed_tab', err));");
  assert.match(en('opt_lock_nothing_changed_bm'), /^Nothing was changed:/);
  assert.match(en('opt_lock_nothing_changed_tab'), /^Nothing was changed:/);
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
  const ui = js.slice(js.indexOf('function showLockRefused('), js.indexOf('// ---- Start fresh'));
  assert.match(ui, /const safe = DEST\('still_safe_on', p\);/);
  for (const p of ['custom', 'gist', 'jsonbin']) {
    assert.match(en('opt_still_safe_on_' + p), /the locked copy is still on .+, safe, and opens whenever the right password is typed/);
  }
  assert.match(ui, /wrongTries === 2 \? ' ' \+ T\('opt_case_sensitive'\)/);
  assert.match(en('opt_case_sensitive'), /^Passwords are case-sensitive/);
  assert.match(ui, /if \(wrongTries >= 3\) \{[\s\S]*?T\('opt_n_tries', wrongTries\)[\s\S]*?\$\{elsewhere\}/);
  assert.match(en('opt_n_tries'), /probably not the right password/);
  // The way that loses nothing comes before Start fresh, every time it's offered.
  assert.match(ui, /const elsewhere = T\('opt_on_another_computer'\);/);
  assert.match(en('opt_on_another_computer'), /press Show to read the password, or save a new one there and type that here/);
  assert.equal((ui.match(/\$\{elsewhere\} \$\{T\('opt_can_start_fresh'\)\}/g) || []).length, 2);
  assert.equal(en('opt_can_start_fresh'), 'If no computer has it any more, you can start fresh instead.');
  // Before the third try there's nothing to offer.
  assert.match(ui, /\} else \{\s*offer = false;/);
  // Only a password that worked resets the count.
  assert.match(js, /savedPassphrase = p;\s*wrongTries = 0;/);
});

test('Start fresh: behind REPLACE and matching passwords, keeps the connection', () => {
  const html = read('options.html');
  const dlg = html.slice(html.indexOf('<dialog id="freshDialog"'), html.indexOf('</dialog>', html.indexOf('<dialog id="freshDialog"')));
  // The way that loses nothing first, then the backup advice, then the warning.
  const a = dlg.indexOf('Is another computer still syncing this profile?');
  const b = dlg.indexOf('save a backup there');
  const c = dlg.indexOf('There is no undo.');
  assert.ok(a > 0 && b > a && c > b);
  assert.match(dlg, /gone for good, even if you find the password later/);
  assert.match(dlg, /Your address, access code and profile name stay as they are\./);
  // On GitHub it says where the old copy can still be found, and that it stays locked.
  const open = js.slice(js.indexOf('async function openFresh('), js.indexOf('function closeFresh('));
  assert.match(open, /if \(c\.provider === 'gist'\) \{[\s\S]*?T\('opt_fresh_gist_history'\)/);
  assert.match(en('opt_fresh_gist_history'), /revision history on github\.com[\s\S]*?stays locked with the old password/);
  assert.match(open, /\} else \{\s*b\.textContent = T\('opt_fresh_no_undo'\);/);
  assert.equal(en('opt_fresh_no_undo'), 'There is no undo.');
  // Which only holds while the gist is edited in place, never deleted and remade.
  assert.match(read('shared/providers.js'), /fetch\(GIST_API \+ "\/gists\/" \+ gistId, \{\s*method: "PATCH"/);
  assert.match(dlg, /id="fresh-go" type="button" disabled[\s>]/);
  assert.match(js, /\$\('fresh-go'\)\.disabled = !\(match && \$\('fresh-confirm'\)\.value\.trim\(\)\.toUpperCase\(\) === 'REPLACE'\);/);
  // Only the password changes; the address, access code and profile name are never written.
  const fresh = js.slice(js.indexOf('async function startFresh('), js.indexOf("// What Start fresh leaves alone"));
  assert.match(fresh, /await SL\.setConfig\(\{ passphrase: newPass, provider: c\.provider \}\);/);
  assert.doesNotMatch(fresh, /token|syncName|serverUrl/);
});

test('joining a copy this computer could not read merges as a first sync: nothing deleted', () => {
  const forget = apply.indexOf("await send({ type: 'bmForgetBase' })");
  assert.ok(forget > 0 && forget < apply.indexOf('await SL.setConfig({ passphrase: newPass'), 'forgotten before the password is saved');
  assert.match(apply, /if \(newPass !== oldPass && plan\.some\(\(p\) => p\.join && p\.engine === 'bm'\)\)/);
  const bg = read('bookmarks/background-core.js');
  assert.match(bg, /msg\.type === 'bmForgetBase'\) \{\s*setState\(\{ cacheKey: '' \}\)/);
  // An empty cacheKey can never match, which is the engine's own first-sync case.
  assert.match(read('bookmarks/lib/engine.js'), /const staleBase = state\.cacheKey !== key;/);
});

test('joining a locked copy needs no "type it again": the copy checks it', () => {
  assert.match(js, /\$\('enc-pass'\)\.value !== savedPassphrase && !serverLocked;/);
  assert.match(js, /if \(p !== savedPassphrase && !serverLocked && p !== \$\('enc-pass2'\)\.value\)/);
  // Guided setup waits for the check before showing the lock step.
  assert.match(js, /if \(!await waitForOutcome\('srv-status'\)\) return;[^\n]*\n\s*await lockCheck;/);
});

test('no bookmark count before the first sync', () => {
  assert.match(js, /: !bm\.lastSync \? T\('opt_not_synced_yet'\)/);
  assert.equal(en('opt_not_synced_yet'), 'not synced yet');
});
